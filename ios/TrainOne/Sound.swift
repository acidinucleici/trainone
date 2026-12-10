import AVFoundation
import UIKit

/// Bip sintetizzati: suonano anche con l'interruttore silenzioso e insieme alla musica.
final class Sound {
    static let shared = Sound()

    private var players: [String: AVAudioPlayer] = [:]

    private init() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, options: [.mixWithOthers])
    }

    func activate() {
        try? AVAudioSession.sharedInstance().setActive(true)
    }

    private func player(freq: Double, dur: Double) -> AVAudioPlayer? {
        let key = "\(freq)-\(dur)"
        if let p = players[key] { return p }
        guard let p = try? AVAudioPlayer(data: Self.wav(freq: freq, dur: dur)) else { return nil }
        p.prepareToPlay()
        players[key] = p
        return p
    }

    func tick() {
        play(freq: 660, dur: 0.12)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }

    func finish(sound: Bool) {
        if sound {
            play(freq: 988, dur: 0.25)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.26) { self.play(freq: 1319, dur: 0.5) }
        }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }

    private func play(freq: Double, dur: Double) {
        guard let p = player(freq: freq, dur: dur) else { return }
        p.currentTime = 0
        p.play()
    }

    /// Genera un WAV PCM 16 bit mono con un'onda sinusoidale e dissolvenza.
    private static func wav(freq: Double, dur: Double) -> Data {
        let rate = 44100
        let n = Int(Double(rate) * dur)
        var samples = Data(capacity: n * 2)
        for i in 0..<n {
            let t = Double(i) / Double(rate)
            let attack = min(1, t / 0.005)
            let env = attack * exp(-4 * t / dur)
            let v = Int16(max(-1, min(1, sin(2 * .pi * freq * t) * env * 0.6)) * Double(Int16.max))
            withUnsafeBytes(of: v.littleEndian) { samples.append(contentsOf: $0) }
        }
        var d = Data()
        func u32(_ x: UInt32) { withUnsafeBytes(of: x.littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ x: UInt16) { withUnsafeBytes(of: x.littleEndian) { d.append(contentsOf: $0) } }
        d.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + samples.count))
        d.append(contentsOf: Array("WAVE".utf8))
        d.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1)
        u32(UInt32(rate)); u32(UInt32(rate * 2)); u16(2); u16(16)
        d.append(contentsOf: Array("data".utf8)); u32(UInt32(samples.count))
        d.append(samples)
        return d
    }
}
