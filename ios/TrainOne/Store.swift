import Foundation
import SwiftUI

/// Gestisce la configurazione JSON (salvata nei Documenti dell'app).
@MainActor
final class ConfigStore: ObservableObject {
    @Published private(set) var config = TrainConfig(settings: AppSettings(), sessions: [])
    @Published private(set) var rawText = ""
    @Published var player: PlayerModel?
    @Published var banner: String?

    private var fileURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("config.json")
    }

    init() {
        if let saved = try? String(contentsOf: fileURL, encoding: .utf8), (try? apply(saved)) != nil {
            return
        }
        try? apply(Self.exampleText)
    }

    static var exampleText: String {
        guard let url = Bundle.main.url(forResource: "esempio", withExtension: "json"),
              let s = try? String(contentsOf: url, encoding: .utf8) else { return "{\n  \"sessions\": []\n}" }
        return s
    }

    /// Valida e salva. Lancia ConfigError se il JSON non è valido.
    func apply(_ text: String) throws {
        let c = try parseConfig(text)
        config = c
        rawText = text
        try? text.write(to: fileURL, atomically: true, encoding: .utf8)
    }

    /// Salva dall'editor: azzera un'eventuale sessione da riprendere.
    func save(_ text: String) throws {
        try apply(text)
        PlayerModel.clearSnapshot()
        objectWillChange.send()
    }

    func load(from url: URL) async throws {
        let text: String
        if url.isFileURL {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            text = try String(contentsOf: url, encoding: .utf8)
        } else {
            var req = URLRequest(url: url)
            req.cachePolicy = .reloadIgnoringLocalCacheData
            let (data, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                throw ConfigError("HTTP \(http.statusCode)")
            }
            guard let s = String(data: data, encoding: .utf8) else { throw ConfigError("Il file non è testo UTF-8.") }
            text = s
        }
        try save(text)
    }

    /// Gestisce trainone://load?url=https://… e l'apertura di file .json
    func handle(url: URL) {
        Task {
            do {
                if url.isFileURL {
                    try await load(from: url)
                } else if url.scheme == "trainone",
                          let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
                          let remote = comps.queryItems?.first(where: { $0.name == "url" || $0.name == "config" })?.value,
                          let remoteURL = URL(string: remote) {
                    try await load(from: remoteURL)
                } else {
                    return
                }
                banner = "Configurazione caricata ✓"
            } catch {
                banner = "Errore: \(error.localizedDescription)"
            }
        }
    }

    func exportFileURL() -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("trainone.json")
        try? rawText.write(to: url, atomically: true, encoding: .utf8)
        return url
    }

    // MARK: player

    func start(_ session: WorkoutSession) {
        PlayerModel.clearSnapshot()
        player = PlayerModel(session: session, settings: config.settings, snapshot: nil)
    }

    var resumable: (WorkoutSession, PlayerModel.Snapshot)? {
        guard let snap = PlayerModel.loadSnapshot(),
              let s = config.sessions.first(where: { $0.id == snap.sessionId }),
              snap.index < buildSteps(s).count else { return nil }
        return (s, snap)
    }

    func resume() {
        guard let r = resumable else { return }
        player = PlayerModel(session: r.0, settings: config.settings, snapshot: r.1)
    }
}
