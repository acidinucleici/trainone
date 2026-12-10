import SwiftUI
import UniformTypeIdentifiers

struct EditorView: View {
    @EnvironmentObject var store: ConfigStore
    @Environment(\.dismiss) private var dismiss

    @State private var text = ""
    @State private var error: String?
    @State private var importing = false
    @State private var askURL = false
    @State private var urlText = ""
    @State private var confirmReset = false
    @State private var exportURL: URL?

    private let columns = [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    TextEditor(text: $text)
                        .font(.system(size: 13, design: .monospaced))
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .scrollContentBackground(.hidden)
                        .padding(8)
                        .frame(height: 380)
                        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.card))

                    if let error {
                        Text(error)
                            .font(.subheadline)
                            .foregroundColor(Color(red: 0.97, green: 0.44, blue: 0.44))
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 10).fill(Color.red.opacity(0.12)))
                    }

                    LazyVGrid(columns: columns, spacing: 10) {
                        Button("Salva") { save() }
                            .buttonStyle(BigButtonStyle(primary: true))
                        Button("Incolla") {
                            if let s = UIPasteboard.general.string { text = s }
                        }
                        .buttonStyle(BigButtonStyle())
                        Button("Importa file") { importing = true }
                            .buttonStyle(BigButtonStyle())
                        Button("Da URL") { askURL = true }
                            .buttonStyle(BigButtonStyle())
                        if let exportURL {
                            ShareLink(item: exportURL) { Text("Esporta") }
                                .buttonStyle(BigButtonStyle())
                        }
                        Button("Ripristina esempio") { confirmReset = true }
                            .buttonStyle(BigButtonStyle(color: Color(red: 0.97, green: 0.44, blue: 0.44)))
                    }

                    DisclosureGroup("Formato del JSON") {
                        Text(Self.help)
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundColor(Theme.muted)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.top, 8)
                    }
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Theme.card))
                }
                .padding(16)
            }
            .background(Theme.bg.ignoresSafeArea())
            .navigationTitle("Configurazione JSON")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Chiudi") { dismiss() }
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.json, .plainText, .text]) { result in
                switch result {
                case .success(let url): load(url)
                case .failure(let e): error = e.localizedDescription
                }
            }
            .alert("Carica da URL", isPresented: $askURL) {
                TextField("https://…", text: $urlText)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Carica") {
                    if let url = URL(string: urlText.trimmingCharacters(in: .whitespaces)) { load(url) }
                }
                Button("Annulla", role: .cancel) {}
            }
            .confirmationDialog("Sostituire la configurazione con l'esempio?", isPresented: $confirmReset, titleVisibility: .visible) {
                Button("Ripristina", role: .destructive) {
                    text = ConfigStore.exampleText
                    save()
                }
            }
            .onAppear {
                text = store.rawText
                exportURL = store.exportFileURL()
            }
        }
    }

    private func save() {
        do {
            try store.save(text)
            error = nil
            store.banner = "Configurazione salvata ✓"
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func load(_ url: URL) {
        Task {
            do {
                try await store.load(from: url)
                store.banner = "Configurazione caricata ✓"
                dismiss()
            } catch {
                self.error = "Impossibile caricare: \(error.localizedDescription)"
            }
        }
    }

    static let help = """
    {
      "settings": {
        "autoAdvance": true,   // a fine recupero passa da solo
        "beeps": true,         // bip ultimi 3 secondi
        "defaultRest": 60      // recupero di default (s)
      },
      "sessions": [
        {
          "id": "upper",
          "name": "Upper body",
          "description": "Testo libero",
          "defaultRest": 60,
          "exercises": [
            {
              "name": "Push-up",
              "description": "Come eseguirlo",
              "sets": 3,
              "reps": 12,        // numero o testo
              "weight": "20 kg", // opzionale
              "rest": 60,        // tra le serie (s)
              "restAfter": 90    // dopo l'ultima serie
            },
            { "name": "Plank", "sets": 3,
              "duration": 45, "rest": 30 },
            { "type": "rest", "name": "Pausa",
              "duration": 120 }
          ]
        }
      ]
    }

    I commenti // sono solo spiegazioni:
    non vanno scritti nel JSON.

    Puoi aprire un file .json da File, Mail
    o WhatsApp con "Apri in TrainOne", oppure
    usare un link trainone://load?url=https://…
    """
}
