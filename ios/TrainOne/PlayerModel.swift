import Foundation
import SwiftUI
import UIKit
import UserNotifications

/// Stato di una sessione di allenamento in corso.
@MainActor
final class PlayerModel: ObservableObject, Identifiable {
    struct TimerState: Codable, Equatable {
        var total: Double
        var endsAt: Date?      // valorizzato quando il timer sta andando
        var paused: Double?    // secondi rimanenti quando è fermo
        var done = false
        var lastBeep: Int?
    }

    struct Snapshot: Codable {
        var sessionId: String
        var index: Int
        var startedAt: Date
        var timer: TimerState?
    }

    let id = UUID()
    let session: WorkoutSession
    let steps: [Step]
    let settings: AppSettings
    let startedAt: Date

    @Published private(set) var index = 0
    @Published private(set) var timer: TimerState?
    @Published private(set) var now = Date()
    @Published private(set) var finished = false
    @Published private(set) var direction = 1

    private var finishedAt: Date?
    private var ticker: Timer?
    private static let snapshotKey = "trainone.snapshot.v1"
    private static let notificationId = "trainone.timer"

    init(session: WorkoutSession, settings: AppSettings, snapshot: Snapshot?) {
        self.session = session
        self.steps = buildSteps(session)
        self.settings = settings
        if let snap = snapshot, snap.index < steps.count {
            self.startedAt = snap.startedAt
            self.index = snap.index
            self.timer = snap.timer
        } else {
            self.startedAt = Date()
        }
        if timer == nil { enterStep() }

        Sound.shared.activate()
        UIApplication.shared.isIdleTimerDisabled = true
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }

        let t = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
        RunLoop.main.add(t, forMode: .common)
        ticker = t
        scheduleNotification()
        tick()
    }

    // MARK: - Proprietà derivate

    var step: Step { steps[index] }
    var progress: Double { finished ? 1 : Double(index) / Double(max(1, steps.count)) }
    var elapsed: Double { (finishedAt ?? now).timeIntervalSince(startedAt) }
    var isLast: Bool { index == steps.count - 1 }

    var remaining: Double {
        guard let t = timer else { return 0 }
        if let p = t.paused { return p }
        guard let end = t.endsAt else { return t.total }
        return max(0, end.timeIntervalSince(now))
    }

    var timerRunning: Bool { timer.map { $0.paused == nil && $0.endsAt != nil && !$0.done } ?? false }
    var timerDone: Bool { timer?.done ?? false }
    var timerNotStarted: Bool { timer.map { $0.endsAt == nil && $0.paused == $0.total && !$0.done } ?? false }

    func nextExercise() -> (Exercise, Int)? {
        guard index + 1 < steps.count else { return nil }
        for s in steps[(index + 1)...] {
            if case .exercise(let e, let set) = s { return (e, set) }
        }
        return nil
    }

    // MARK: - Navigazione

    func go(_ delta: Int) {
        let next = index + delta
        guard next >= 0 else { return }
        if next >= steps.count { finish(); return }
        direction = delta >= 0 ? 1 : -1
        index = next
        enterStep()
        scheduleNotification()
        tick()
    }

    private func enterStep() {
        switch step {
        case .rest(let d, _, _):
            // il recupero parte da solo
            timer = TimerState(total: d, endsAt: Date().addingTimeInterval(d), paused: nil)
        case .exercise(let e, _):
            if let d = e.duration {
                timer = TimerState(total: d, endsAt: nil, paused: d)   // si avvia col pulsante
            } else {
                timer = nil
            }
        }
        saveSnapshot()
    }

    func finish() {
        finished = true
        finishedAt = Date()
        stop()
        Sound.shared.finish(sound: settings.beeps)
    }

    /// Ferma tutto (chiusura o fine sessione).
    func stop() {
        ticker?.invalidate()
        ticker = nil
        UIApplication.shared.isIdleTimerDisabled = false
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.notificationId])
        Self.clearSnapshot()
    }

    // MARK: - Timer

    func togglePause() {
        guard var t = timer else { return }
        if t.done {
            t = TimerState(total: t.total, endsAt: Date().addingTimeInterval(t.total), paused: nil)
        } else if let p = t.paused {
            t.endsAt = Date().addingTimeInterval(p)
            t.paused = nil
        } else {
            t.paused = remaining
        }
        timer = t
        afterTimerChange()
    }

    func resetTimer() {
        guard let t = timer else { return }
        timer = TimerState(total: t.total, endsAt: nil, paused: t.total)
        afterTimerChange()
    }

    func adjust(_ delta: Double) {
        guard var t = timer, !t.done else { return }
        let nr = max(1, remaining + delta)
        t.total = max(t.total, nr)
        if t.paused != nil { t.paused = nr } else { t.endsAt = Date().addingTimeInterval(nr) }
        t.lastBeep = nil
        timer = t
        afterTimerChange()
    }

    private func afterTimerChange() {
        saveSnapshot()
        scheduleNotification()
        tick()
    }

    func tick() {
        now = Date()
        guard var t = timer, t.paused == nil, !t.done, let end = t.endsAt else { return }
        let rem = end.timeIntervalSince(now)
        let secs = Int(rem.rounded(.up))

        if secs >= 1 && secs <= 3 && t.lastBeep != secs {
            t.lastBeep = secs
            timer = t
            if settings.beeps { Sound.shared.tick() }
        }

        guard rem <= 0 else { return }
        t.done = true
        timer = t
        saveSnapshot()
        // se il timer è scaduto mentre l'app era in background la notifica ha già suonato
        if rem > -2 { Sound.shared.finish(sound: settings.beeps) }

        guard settings.autoAdvance else { return }
        if step.isRest {
            go(1)
        } else {
            let current = index
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { [weak self] in
                guard let self, !self.finished, self.index == current else { return }
                self.go(1)
            }
        }
    }

    // MARK: - Notifica locale (per quando lo schermo è bloccato)

    private func scheduleNotification() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [Self.notificationId])
        guard timerRunning, let end = timer?.endsAt else { return }
        let interval = end.timeIntervalSinceNow
        guard interval > 1 else { return }

        let content = UNMutableNotificationContent()
        if step.isRest {
            content.title = "Recupero finito"
            if let n = nextExercise() {
                content.body = n.0.sets > 1 ? "Ora: \(n.0.name) – serie \(n.1) di \(n.0.sets)" : "Ora: \(n.0.name)"
            }
        } else {
            content.title = "Tempo scaduto"
            if case .exercise(let e, _) = step { content.body = e.name }
        }
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
        center.add(UNNotificationRequest(identifier: Self.notificationId, content: content, trigger: trigger))
    }

    // MARK: - Ripresa sessione

    private func saveSnapshot() {
        guard !finished else { return }
        let snap = Snapshot(sessionId: session.id, index: index, startedAt: startedAt, timer: timer)
        if let data = try? JSONEncoder().encode(snap) {
            UserDefaults.standard.set(data, forKey: Self.snapshotKey)
        }
    }

    static func loadSnapshot() -> Snapshot? {
        guard let data = UserDefaults.standard.data(forKey: snapshotKey) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: data)
    }

    static func clearSnapshot() {
        UserDefaults.standard.removeObject(forKey: snapshotKey)
    }
}
