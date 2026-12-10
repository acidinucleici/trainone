import SwiftUI

@main
struct TrainOneApp: App {
    @StateObject private var store = ConfigStore()

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environmentObject(store)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
                .onOpenURL { store.handle(url: $0) }
        }
    }
}

enum Theme {
    static let bg = Color(red: 0.055, green: 0.059, blue: 0.075)
    static let card = Color(red: 0.102, green: 0.110, blue: 0.137)
    static let card2 = Color(red: 0.137, green: 0.149, blue: 0.184)
    static let muted = Color(red: 0.604, green: 0.627, blue: 0.671)
    static let accent = Color(red: 0.204, green: 0.827, blue: 0.600)
    static let rest = Color(red: 0.376, green: 0.647, blue: 0.980)
    static let warn = Color(red: 0.984, green: 0.749, blue: 0.141)
    static let onAccent = Color(red: 0.02, green: 0.15, blue: 0.106)
}

/// Pulsante grande con stile dell'app
struct BigButtonStyle: ButtonStyle {
    var primary = false
    var color: Color? = nil
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 18, weight: .semibold))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 18)
            .background(primary ? Theme.accent : Theme.card2)
            .foregroundColor(color ?? (primary ? Theme.onAccent : .white))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}

struct SmallButtonStyle: ButtonStyle {
    var primary = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .semibold))
            .frame(minWidth: 72)
            .padding(.vertical, 12)
            .padding(.horizontal, 12)
            .background(primary ? Theme.accent : Theme.card2)
            .foregroundColor(primary ? Theme.onAccent : .white)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}
