import AVKit
import SwiftUI

struct FinishView: View {
    let project: Project
    @Environment(\.dismiss) private var dismiss
    @State private var progress = 0.0
    @State private var player: AVPlayer?
    @State private var problem: String?
    @State private var saving = false
    @State private var saved = false
    @State private var attempt = 0

    private var url: URL { Exporter.outputURL(for: project.id) }

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                if let player {
                    VideoPlayer(player: player).clipShape(RoundedRectangle(cornerRadius: 18))
                    if let problem { Text(problem).font(.footnote).foregroundStyle(.red) }
                    Button(action: save) {
                        Label(saved ? "Saved to Photos" : saving ? "Saving" : "Save to Photos",
                              systemImage: saved ? "checkmark" : "square.and.arrow.down")
                    }
                    .buttonStyle(PillStyle(filled: true, wide: true))
                    .disabled(saving || saved)
                    ShareLink(item: url) { Label("Share or AirDrop", systemImage: "square.and.arrow.up") }
                        .buttonStyle(PillStyle(filled: false, wide: true))
                } else if let problem {
                    ContentUnavailableView {
                        Label("The video wasn't made", systemImage: "exclamationmark.triangle")
                    } description: { Text(problem) } actions: {
                        Button("Try again") { attempt += 1 }.buttonStyle(PillStyle(filled: true))
                    }
                } else {
                    Spacer()
                    Text("Making your video").font(.system(.title2, design: .serif))
                    ProgressView(value: progress).padding(.horizontal, 40)
                    Text("Keep the app open until this finishes.").font(.footnote).foregroundStyle(.secondary)
                    Spacer()
                }
            }
            .padding()
            .navigationTitle(project.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(player == nil ? "Cancel" : "Done") { dismiss() } } }
        }
        .interactiveDismissDisabled(player == nil && problem == nil)
        .task(id: attempt) { await make() }
        .onDisappear { player?.pause() }
    }

    private func make() async {
        problem = nil
        progress = 0
        do {
            try await Exporter.export(project.clips, to: url) { progress = $0 }
            try? AVAudioSession.sharedInstance().setCategory(.playback)
            player = AVPlayer(url: url)
        } catch is CancellationError {
        } catch {
            problem = error.localizedDescription
        }
    }

    private func save() {
        saving = true
        problem = nil
        Task {
            do {
                try await Exporter.saveToPhotos(url)
                saved = true
            } catch {
                problem = error.localizedDescription
            }
            saving = false
        }
    }
}
