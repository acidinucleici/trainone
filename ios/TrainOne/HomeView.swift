import SwiftUI

struct HomeView: View {
    @EnvironmentObject var store: ConfigStore
    @State private var showEditor = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    if let r = store.resumable {
                        Button { store.resume() } label: {
                            card(title: "Riprendi: \(r.0.name)", subtitle: "Step \(r.1.index + 1) · tocca per continuare",
                                 meta: nil, border: true)
                        }
                        .buttonStyle(.plain)
                    }

                    if store.config.sessions.isEmpty {
                        Text("Nessuna sessione. Tocca { } per inserire il JSON.")
                            .foregroundColor(Theme.muted)
                            .padding(.top, 40)
                    }

                    ForEach(store.config.sessions) { s in
                        NavigationLink(value: s) {
                            card(title: s.name, subtitle: s.description,
                                 meta: "\(s.exerciseCount) esercizi · ~\(fmtDuration(estimateSeconds(buildSteps(s))))",
                                 border: false)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(16)
            }
            .background(Theme.bg.ignoresSafeArea())
            .navigationTitle("TrainOne")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button { showEditor = true } label: {
                        Text("{ }").font(.system(size: 17, weight: .bold, design: .monospaced))
                    }
                }
            }
            .navigationDestination(for: WorkoutSession.self) { DetailView(session: $0) }
        }
        .sheet(isPresented: $showEditor) { EditorView().environmentObject(store) }
        .fullScreenCover(item: $store.player) { p in
            PlayerView(player: p) {
                p.stop()
                store.player = nil
            }
        }
        .overlay(alignment: .bottom) {
            if let b = store.banner {
                Text(b)
                    .font(.subheadline)
                    .padding(.horizontal, 18).padding(.vertical, 10)
                    .background(Capsule().fill(Theme.card2))
                    .padding(.bottom, 40)
                    .transition(.opacity)
                    .task {
                        try? await Task.sleep(nanoseconds: 2_500_000_000)
                        withAnimation { store.banner = nil }
                    }
            }
        }
    }

    private func card(title: String, subtitle: String, meta: String?, border: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 19, weight: .bold)).foregroundColor(.white)
            if !subtitle.isEmpty {
                Text(subtitle).font(.subheadline).foregroundColor(Theme.muted).multilineTextAlignment(.leading)
            }
            if let meta {
                Text(meta).font(.footnote).foregroundColor(Theme.accent).padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.card))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous)
            .stroke(border ? Theme.accent : .clear, lineWidth: 1))
        .contentShape(Rectangle())
    }
}

struct DetailView: View {
    @EnvironmentObject var store: ConfigStore
    let session: WorkoutSession

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if !session.description.isEmpty {
                    Text(session.description).foregroundColor(Theme.muted)
                }
                HStack(spacing: 8) {
                    stat("\(session.exerciseCount)", "esercizi")
                    stat("\(session.totalSets)", "serie")
                    stat("~\(fmtDuration(estimateSeconds(buildSteps(session))))", "durata")
                }
                ForEach(Array(session.exercises.enumerated()), id: \.offset) { _, e in
                    if e.isRest {
                        HStack {
                            Text("⏸ \(e.name)").bold()
                            Spacer()
                            Text(fmtTime(e.duration ?? 0)).monospacedDigit()
                        }
                        .foregroundColor(Theme.rest)
                        .padding(14)
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [4])).foregroundColor(Theme.card2))
                    } else {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(e.name).bold()
                            Text(exerciseSummary(e)).font(.footnote).foregroundColor(Theme.muted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.card))
                    }
                }
            }
            .padding(16)
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle(session.name)
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            Button("Inizia allenamento") { store.start(session) }
                .buttonStyle(BigButtonStyle(primary: true))
                .padding(16)
                .background(Theme.bg)
        }
    }

    private func stat(_ value: String, _ label: String) -> some View {
        VStack(spacing: 2) {
            Text(value).font(.system(size: 20, weight: .bold))
            Text(label).font(.caption).foregroundColor(Theme.muted)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.card))
    }
}
