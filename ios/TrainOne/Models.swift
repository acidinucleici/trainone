import Foundation

// MARK: - Modello

struct AppSettings: Equatable {
    var autoAdvance = true
    var beeps = true
    var defaultRest: Double = 60
}

struct Exercise: Identifiable, Equatable {
    let id = UUID()
    var isRest: Bool
    var name: String
    var description: String
    var sets: Int
    var reps: String
    var duration: Double?
    var weight: String
    var notes: String
    var image: String
    var rest: Double
    var restAfter: Double
}

struct WorkoutSession: Identifiable, Equatable, Hashable {
    var id: String
    var name: String
    var description: String
    var exercises: [Exercise]

    static func == (a: WorkoutSession, b: WorkoutSession) -> Bool { a.id == b.id && a.exercises == b.exercises }
    func hash(into h: inout Hasher) { h.combine(id) }

    var exerciseCount: Int { exercises.filter { !$0.isRest }.count }
    var totalSets: Int { exercises.filter { !$0.isRest }.reduce(0) { $0 + $1.sets } }
}

struct TrainConfig: Equatable {
    var settings: AppSettings
    var sessions: [WorkoutSession]
}

// MARK: - Step del player

enum Step: Equatable {
    case exercise(Exercise, set: Int)
    case rest(duration: Double, title: String, description: String)

    var isRest: Bool { if case .rest = self { return true } else { return false } }

    /// durata del timer associato (recupero o esercizio a tempo)
    var timerDuration: Double? {
        switch self {
        case .rest(let d, _, _): return d
        case .exercise(let e, _): return e.duration
        }
    }
}

func buildSteps(_ session: WorkoutSession) -> [Step] {
    var steps: [Step] = []
    let ex = session.exercises
    for (i, e) in ex.enumerated() {
        if e.isRest {
            steps.append(.rest(duration: e.duration ?? 0, title: e.name, description: e.description))
            continue
        }
        for s in 1...e.sets {
            steps.append(.exercise(e, set: s))
            let lastSet = s == e.sets
            let lastExercise = i == ex.count - 1
            let nextIsRest = i + 1 < ex.count && ex[i + 1].isRest
            let d = lastSet ? e.restAfter : e.rest
            if d > 0 && !(lastSet && (lastExercise || nextIsRest)) {
                steps.append(.rest(duration: d, title: "Recupero", description: ""))
            }
        }
    }
    while let last = steps.last, last.isRest { steps.removeLast() }
    return steps
}

func estimateSeconds(_ steps: [Step]) -> Double {
    steps.reduce(0) { t, s in
        switch s {
        case .rest(let d, _, _): return t + d
        case .exercise(let e, _): return t + (e.duration ?? 40)
        }
    }
}

func fmtTime(_ sec: Double) -> String {
    let s = max(0, Int(sec.rounded(.up)))
    return String(format: "%d:%02d", s / 60, s % 60)
}

func fmtDuration(_ sec: Double) -> String {
    let m = Int((sec / 60).rounded())
    return m < 60 ? "\(m) min" : "\(m / 60) h \(m % 60) min"
}

func exerciseSummary(_ e: Exercise) -> String {
    var parts: [String] = []
    if e.sets > 1 { parts.append("\(e.sets) serie") }
    if let d = e.duration { parts.append(fmtTime(d)) } else if !e.reps.isEmpty { parts.append("\(e.reps) rip.") }
    if !e.weight.isEmpty { parts.append(e.weight) }
    if e.sets > 1 && e.rest > 0 { parts.append("rec. \(Int(e.rest))s") }
    return parts.joined(separator: " · ")
}

// MARK: - Parsing e validazione JSON

struct ConfigError: LocalizedError {
    let message: String
    init(_ m: String) { message = m }
    var errorDescription: String? { message }
}

private enum Num { case missing, invalid, value(Double) }

private func readNum(_ v: Any?) -> Num {
    guard let v = v, !(v is NSNull) else { return .missing }
    if let n = v as? NSNumber {
        if CFGetTypeID(n) == CFBooleanGetTypeID() { return .invalid }
        return .value(n.doubleValue)
    }
    if let s = v as? String {
        let t = s.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return .missing }
        if let d = Double(t.replacingOccurrences(of: ",", with: ".")) { return .value(d) }
        return .invalid
    }
    return .invalid
}

/// legge un numero opzionale; `valid` verifica il valore
private func number(_ v: Any?, default def: Double?, valid: (Double) -> Bool, _ err: String) throws -> Double? {
    switch readNum(v) {
    case .missing: return def
    case .invalid: throw ConfigError(err)
    case .value(let d):
        guard d.isFinite, valid(d) else { throw ConfigError(err) }
        return d
    }
}

private func text(_ v: Any?) -> String {
    guard let v = v, !(v is NSNull) else { return "" }
    if let s = v as? String { return s }
    if let n = v as? NSNumber {
        if CFGetTypeID(n) == CFBooleanGetTypeID() { return n.boolValue ? "true" : "false" }
        let d = n.doubleValue
        return d == d.rounded() && abs(d) < 1e15 ? String(Int(d)) : String(d)
    }
    return "\(v)"
}

private func slug(_ s: String) -> String {
    let base = s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).lowercased()
    var out = ""
    var dash = false
    for ch in base {
        if ch.isASCII && (ch.isLetter || ch.isNumber) { out.append(ch); dash = false }
        else if !dash && !out.isEmpty { out.append("-"); dash = true }
    }
    while out.hasSuffix("-") { out.removeLast() }
    return out.isEmpty ? "sessione" : out
}

func parseConfig(_ textValue: String) throws -> TrainConfig {
    guard let data = textValue.data(using: .utf8) else { throw ConfigError("Testo non valido.") }
    let root: Any
    do {
        root = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
    } catch {
        let ns = error as NSError
        let detail = (ns.userInfo["NSDebugDescription"] as? String) ?? ns.localizedDescription
        throw ConfigError("JSON non valido: \(detail)")
    }

    let sessionsRaw: [Any]
    var settingsRaw: [String: Any] = [:]
    if let arr = root as? [Any] {
        sessionsRaw = arr
    } else if let obj = root as? [String: Any] {
        guard let arr = obj["sessions"] as? [Any] else { throw ConfigError("Manca l'array \"sessions\" (almeno una sessione).") }
        sessionsRaw = arr
        settingsRaw = obj["settings"] as? [String: Any] ?? [:]
    } else {
        throw ConfigError("Il JSON deve essere un oggetto.")
    }
    if sessionsRaw.isEmpty { throw ConfigError("Manca l'array \"sessions\" (almeno una sessione).") }

    var settings = AppSettings()
    if let b = settingsRaw["autoAdvance"] as? Bool { settings.autoAdvance = b }
    if let b = settingsRaw["beeps"] as? Bool { settings.beeps = b }
    settings.defaultRest = try number(settingsRaw["defaultRest"], default: 60, valid: { $0 >= 0 },
                                      "settings.defaultRest deve essere un numero ≥ 0.")!

    var usedIds = Set<String>()
    var sessions: [WorkoutSession] = []

    for (i, sAny) in sessionsRaw.enumerated() {
        let where_ = "Sessione #\(i + 1)"
        guard let s = sAny as? [String: Any] else { throw ConfigError("\(where_): deve essere un oggetto.") }
        let sName = text(s["name"])
        if sName.isEmpty { throw ConfigError("\(where_): manca \"name\".") }
        guard let exRaw = s["exercises"] as? [Any], !exRaw.isEmpty else {
            throw ConfigError("\(where_) (\"\(sName)\"): manca l'array \"exercises\".")
        }
        let sessionRest = try number(s["defaultRest"], default: settings.defaultRest, valid: { $0 >= 0 },
                                     "\(where_): \"defaultRest\" non valido.")!

        var exercises: [Exercise] = []
        for (j, eAny) in exRaw.enumerated() {
            let w = "\"\(sName)\", esercizio #\(j + 1)"
            guard let e = eAny as? [String: Any] else { throw ConfigError("\(w): deve essere un oggetto.") }

            if text(e["type"]) == "rest" {
                guard let d = try number(e["duration"], default: nil, valid: { $0 > 0 },
                                         "\(w): un recupero deve avere \"duration\" > 0 (secondi).") else {
                    throw ConfigError("\(w): un recupero deve avere \"duration\" > 0 (secondi).")
                }
                let n = text(e["name"])
                exercises.append(Exercise(isRest: true, name: n.isEmpty ? "Recupero" : n,
                                          description: text(e["description"]), sets: 1, reps: "",
                                          duration: d, weight: "", notes: "", image: "", rest: 0, restAfter: 0))
                continue
            }

            let name = text(e["name"])
            if name.isEmpty { throw ConfigError("\(w): manca \"name\".") }
            let wn = "\(w) (\"\(name)\")"
            let sets = try number(e["sets"], default: 1, valid: { $0 >= 1 && $0 == $0.rounded() },
                                  "\(wn): \"sets\" deve essere un intero ≥ 1.")!
            let duration = try number(e["duration"], default: nil, valid: { $0 > 0 }, "\(wn): \"duration\" deve essere > 0.")
            let rest = try number(e["rest"], default: sessionRest, valid: { $0 >= 0 }, "\(wn): \"rest\" non valido.")!
            let restAfter = try number(e["restAfter"], default: rest, valid: { $0 >= 0 }, "\(wn): \"restAfter\" non valido.")!

            exercises.append(Exercise(isRest: false, name: name, description: text(e["description"]),
                                      sets: Int(sets), reps: text(e["reps"]), duration: duration,
                                      weight: text(e["weight"]), notes: text(e["notes"]), image: text(e["image"]),
                                      rest: rest, restAfter: restAfter))
        }

        var id = text(s["id"])
        if id.isEmpty { id = slug(sName) }
        while usedIds.contains(id) { id += "-\(i + 1)" }
        usedIds.insert(id)
        sessions.append(WorkoutSession(id: id, name: sName, description: text(s["description"]), exercises: exercises))
    }

    return TrainConfig(settings: settings, sessions: sessions)
}
