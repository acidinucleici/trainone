import SwiftUI

struct PlayerView: View {
    @ObservedObject var player: PlayerModel
    var onClose: () -> Void

    @State private var confirmQuit = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            if player.finished {
                doneView
            } else {
                playerContent
            }
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active { player.tick() }
        }
        .confirmationDialog("Interrompere l'allenamento?", isPresented: $confirmQuit, titleVisibility: .visible) {
            Button("Interrompi", role: .destructive) { onClose() }
            Button("Continua", role: .cancel) {}
        }
    }

    // MARK: - Player

    private var playerContent: some View {
        VStack(spacing: 0) {
            topBar
            GeometryReader { geo in
                ScrollView(showsIndicators: false) {
                    stepView
                        .frame(maxWidth: .infinity, minHeight: geo.size.height)
                        .padding(.horizontal, 20)
                }
                .id(player.index)
                .transition(.asymmetric(
                    insertion: .move(edge: player.direction > 0 ? .trailing : .leading).combined(with: .opacity),
                    removal: .opacity))
            }
            .clipped()
            .simultaneousGesture(
                DragGesture(minimumDistance: 30).onEnded { v in
                    let w = v.translation.width, h = v.translation.height
                    if abs(w) > 70 && abs(w) > abs(h) * 1.5 { move(w < 0 ? 1 : -1) }
                }
            )
            nextUp
            HStack(spacing: 12) {
                Button("‹ Indietro") { move(-1) }
                    .buttonStyle(BigButtonStyle())
                    .disabled(player.index == 0)
                    .opacity(player.index == 0 ? 0.35 : 1)
                Button(nextLabel) { move(1) }
                    .buttonStyle(BigButtonStyle(primary: true))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
    }

    private var nextLabel: String {
        if player.isLast { return "Fine ✓" }
        return player.step.isRest ? "Salta ›" : "Avanti ›"
    }

    private func move(_ d: Int) {
        withAnimation(.easeOut(duration: 0.22)) { player.go(d) }
    }

    private var topBar: some View {
        HStack(spacing: 12) {
            Button { confirmQuit = true } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 16, weight: .bold))
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(Theme.card))
                    .foregroundColor(.white)
            }
            VStack(spacing: 4) {
                ProgressView(value: player.progress).tint(Theme.accent)
                Text("\(player.index + 1) / \(player.steps.count)")
                    .font(.caption).foregroundColor(Theme.muted).monospacedDigit()
            }
            Text(fmtTime(player.elapsed))
                .font(.caption).foregroundColor(Theme.muted).monospacedDigit()
                .frame(minWidth: 40, alignment: .trailing)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private var stepView: some View {
        switch player.step {
        case .rest(_, let title, let description):
            VStack(spacing: 16) {
                tag(title, color: Theme.rest)
                ring(color: Theme.rest)
                HStack(spacing: 10) {
                    Button("−15s") { player.adjust(-15) }.buttonStyle(SmallButtonStyle())
                    Button(player.timerRunning ? "Pausa" : "Riprendi") { player.togglePause() }
                        .buttonStyle(SmallButtonStyle())
                    Button("+15s") { player.adjust(15) }.buttonStyle(SmallButtonStyle())
                }
                if !description.isEmpty {
                    Text(description).font(.body).foregroundColor(Theme.muted).multilineTextAlignment(.center)
                }
            }
            .padding(.vertical, 12)

        case .exercise(let e, let set):
            VStack(alignment: .leading, spacing: 10) {
                tag(e.sets > 1 ? "Serie \(set) di \(e.sets)" : "Esercizio", color: Theme.accent)
                Text(e.name)
                    .font(.system(size: 34, weight: .heavy))
                    .fixedSize(horizontal: false, vertical: true)
                if e.duration == nil && !e.reps.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(e.reps).font(.system(size: 44, weight: .heavy)).foregroundColor(Theme.accent)
                        Text("ripetizioni").font(.system(size: 20, weight: .semibold)).foregroundColor(Theme.muted)
                    }
                }
                let extra = [e.weight.isEmpty ? nil : "Carico: \(e.weight)", e.notes.isEmpty ? nil : e.notes]
                    .compactMap { $0 }.joined(separator: " · ")
                if !extra.isEmpty {
                    Text(extra).foregroundColor(Theme.muted)
                }
                if e.duration != nil {
                    VStack(spacing: 14) {
                        ring(color: Theme.accent)
                        HStack(spacing: 10) {
                            Button { player.resetTimer() } label: { Image(systemName: "arrow.counterclockwise") }
                                .buttonStyle(SmallButtonStyle())
                            Button(workTimerLabel) { player.togglePause() }
                                .buttonStyle(SmallButtonStyle(primary: true))
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                }
                if !e.description.isEmpty {
                    Text(e.description)
                        .font(.system(size: 17))
                        .foregroundColor(Color.white.opacity(0.85))
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 4)
                }
                if let url = URL(string: e.image), !e.image.isEmpty {
                    AsyncImage(url: url) { img in
                        img.resizable().scaledToFit()
                    } placeholder: { EmptyView() }
                    .frame(maxHeight: 240)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 12)
        }
    }

    private var workTimerLabel: String {
        if player.timerDone { return "Ripeti" }
        if player.timerRunning { return "Pausa" }
        return player.timerNotStarted ? "Avvia" : "Riprendi"
    }

    private func tag(_ text: String, color: Color) -> some View {
        Text(text.uppercased())
            .font(.system(size: 13, weight: .bold))
            .tracking(0.8)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(Capsule().fill(color.opacity(0.15)))
            .foregroundColor(color)
    }

    private func ring(color: Color) -> some View {
        let total = player.timer?.total ?? 1
        let rem = player.remaining
        let fraction = total > 0 ? rem / total : 0
        let ending = player.timerRunning && rem <= 3
        return ZStack {
            Circle().stroke(Theme.card2, lineWidth: 12)
            Circle()
                .trim(from: 0, to: CGFloat(max(0, min(1, fraction))))
                .stroke(ending ? Theme.warn : color, style: StrokeStyle(lineWidth: 12, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(.linear(duration: 0.2), value: fraction)
            Text(fmtTime(rem))
                .font(.system(size: 64, weight: .heavy, design: .rounded))
                .monospacedDigit()
        }
        .frame(width: 250, height: 250)
    }

    private var nextUp: some View {
        Group {
            if let n = player.nextExercise() {
                (Text("Prossimo: ").foregroundColor(Theme.muted)
                 + Text(n.0.name).bold()
                 + Text(n.0.sets > 1 ? " (serie \(n.1)/\(n.0.sets))" : "").foregroundColor(Theme.muted))
            } else if player.isLast {
                Text("Ultimo step 💪").foregroundColor(Theme.muted)
            } else {
                Text(" ")
            }
        }
        .font(.subheadline)
        .lineLimit(1)
        .padding(.horizontal, 20)
        .padding(.top, 4)
    }

    // MARK: - Fine

    private var doneView: some View {
        VStack(spacing: 14) {
            Spacer()
            Text("🏁").font(.system(size: 72))
            Text("Allenamento completato!").font(.title2.bold())
            Text("\(player.session.name) · \(player.steps.filter { !$0.isRest }.count) serie · \(fmtTime(player.elapsed))")
                .foregroundColor(Theme.muted)
                .multilineTextAlignment(.center)
            Spacer()
            Button("Torna alla home") { onClose() }
                .buttonStyle(BigButtonStyle(primary: true))
                .padding(16)
        }
        .padding(.horizontal, 24)
    }
}
