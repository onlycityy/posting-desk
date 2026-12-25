import AVKit
import SwiftUI

struct PlayRequest: Identifiable {
    let id = UUID()
    var title: String
    var clips: [Clip]
}

/// Plays clips exactly as they will be joined in the finished video.
struct PlayerSheet: View {
    let request: PlayRequest
    @Environment(\.dismiss) private var dismiss
    @State private var player = AVPlayer()
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            Group {
                if let problem {
                    ContentUnavailableView("Can't play this", systemImage: "play.slash", description: Text(problem))
                } else {
                    VideoPlayer(player: player)
                }
            }
            .navigationTitle(request.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .task {
            do {
                let item = try await Exporter.join(request.clips).playerItem()
                // Plays out loud even with the phone on silent.
                try? AVAudioSession.sharedInstance().setCategory(.playback)
                try? AVAudioSession.sharedInstance().setActive(true)
                player.replaceCurrentItem(with: item)
                player.play()
            } catch {
                problem = error.localizedDescription
            }
        }
        .onDisappear { player.pause() }
    }
}
