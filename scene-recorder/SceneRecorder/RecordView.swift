import SwiftUI

struct RecordView: View {
    let projectID: UUID
    @State var sceneID: UUID

    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @StateObject private var camera = Camera()

    @AppStorage("frontCamera") private var front = true
    @AppStorage("quality") private var quality = Quality.fourK
    @AppStorage("countdown") private var useCountdown = true
    @AppStorage("scriptSize") private var scriptSize = 24.0

    @State private var countdown: Int?
    @State private var countdownTask: Task<Void, Never>?
    @State private var waitingToStart = false
    @State private var recordingScene: UUID?
    @State private var justRecorded = false
    @State private var playing: PlayRequest?
    @State private var problem: String?

    private var scenes: [SceneItem] { store.project(projectID)?.scenes ?? [] }
    private var index: Int { scenes.firstIndex { $0.id == sceneID } ?? 0 }
    private var scene: SceneItem? { scenes.first { $0.id == sceneID } }
    private var busy: Bool { camera.isRecording || countdown != nil || waitingToStart }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            CameraPreview(session: camera.session, onShutter: shutter)
                .ignoresSafeArea()
            if camera.state == .denied || camera.state == .unavailable { cameraMessage }

            if let countdown {
                Text("\(countdown)")
                    .font(.system(size: 130, weight: .semibold, design: .rounded))
                    .foregroundStyle(.white)
                    .shadow(radius: 12)
            }
            VStack(spacing: 0) {
                scriptPanel
                Spacer()
                if justRecorded && !busy { takeBar }
                if !busy { settingsBar }
                recordButton
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 10)
        }
        .environment(\.colorScheme, .dark)
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
        .task {
            camera.onFinish = finished
            await camera.start(front: front, quality: quality)
        }
        .onChange(of: front) { camera.configure(front: front, quality: quality) }
        .onChange(of: quality) { camera.configure(front: front, quality: quality) }
        .onChange(of: camera.isRecording) { _, recording in
            if recording { waitingToStart = false }
        }
        .onChange(of: busy) { UIApplication.shared.isIdleTimerDisabled = busy }
        .onChange(of: phase) { _, new in
            if new == .background { cancelCountdown(); camera.stop() }
            // While permission is still being asked, `start` sets the camera up itself.
            if new == .active && playing == nil && camera.state != .starting && camera.state != .denied {
                camera.configure(front: front, quality: quality)
            }
        }
        .onDisappear {
            cancelCountdown()
            camera.stop()
            UIApplication.shared.isIdleTimerDisabled = false
        }
        .sheet(item: $playing, onDismiss: { camera.configure(front: front, quality: quality) }) { PlayerSheet(request: $0) }
        .alert("Recording problem", isPresented: .init(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(problem ?? "") }
    }

    // MARK: Script

    private var scriptPanel: some View {
        VStack(spacing: 6) {
            HStack {
                arrow("chevron.left", "Previous scene", to: index - 1)
                Spacer()
                VStack(spacing: 1) {
                    Text("Scene \(index + 1) of \(scenes.count)").font(.headline)
                    if let count = scene?.takes.count, count > 0 {
                        Text(count == 1 ? "1 take" : "\(count) takes").font(.caption).foregroundStyle(.white.opacity(0.7))
                    }
                }
                Spacer()
                arrow("chevron.right", "Next scene", to: index + 1)
            }
            ScrollView {
                Text(scene?.text ?? "")
                    .font(.system(size: scriptSize, weight: .medium))
                    .lineSpacing(3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 6)
            }
            .id(sceneID)
            .scrollBounceBehavior(.basedOnSize)
            .frame(maxHeight: 230)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(12)
        .foregroundStyle(.white)
        .background(.black.opacity(0.62), in: RoundedRectangle(cornerRadius: 22))
    }

    private func arrow(_ icon: String, _ label: String, to target: Int) -> some View {
        Button { go(to: target) } label: {
            Image(systemName: icon).font(.title3.weight(.semibold)).frame(width: 44, height: 44)
        }
        .disabled(busy || !scenes.indices.contains(target))
        .opacity(busy || !scenes.indices.contains(target) ? 0.25 : 1)
        .accessibilityLabel(label)
    }

    private func go(to target: Int) {
        guard scenes.indices.contains(target) else { return }
        sceneID = scenes[target].id
        justRecorded = false
    }

    // MARK: Controls

    private var takeBar: some View {
        HStack(spacing: 10) {
            Button { playLatest() } label: { Label("Play take", systemImage: "play.fill") }
                .buttonStyle(PillStyle(filled: false))
            if index + 1 < scenes.count {
                Button { go(to: index + 1) } label: { Label("Next scene", systemImage: "arrow.right") }
                    .buttonStyle(PillStyle(filled: true))
            } else {
                Button { dismiss() } label: { Label("Review", systemImage: "checkmark") }
                    .buttonStyle(PillStyle(filled: true))
            }
        }
        .padding(.bottom, 12)
    }

    private var settingsBar: some View {
        HStack(spacing: 0) {
            tool("xmark", "Close") { dismiss() }
            tool("arrow.triangle.2.circlepath.camera", "Switch camera") { front.toggle() }
            Button { quality = camera.activeQuality == .fourK ? .hd : .fourK } label: {
                Text(camera.activeQuality.rawValue).font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 44)
            }
            .accessibilityLabel("Video quality, \(camera.activeQuality.rawValue)")
            tool(useCountdown ? "timer" : "timer.circle", useCountdown ? "Countdown on" : "Countdown off", dim: !useCountdown) {
                useCountdown.toggle()
            }
            tool("textformat.size.smaller", "Smaller words") { scriptSize = max(18, scriptSize - 2) }
            tool("textformat.size.larger", "Bigger words") { scriptSize = min(40, scriptSize + 2) }
        }
        .foregroundStyle(.white)
        .background(.black.opacity(0.5), in: Capsule())
        .overlay(alignment: .top) {
            if !camera.microphone.isEmpty {
                Label(camera.microphone, systemImage: "mic.fill")
                    .font(.caption).foregroundStyle(.white)
                    .shadow(radius: 3)
                    .offset(y: -22)
                    .opacity(justRecorded ? 0 : 1)
            }
        }
        .padding(.bottom, 14)
    }

    private func tool(_ icon: String, _ label: String, dim: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.body.weight(.medium)).opacity(dim ? 0.4 : 1)
                .frame(maxWidth: .infinity, minHeight: 44)
        }
        .accessibilityLabel(label)
    }

    private var recordButton: some View {
        Button(action: shutter) {
            ZStack {
                Circle().stroke(.white, lineWidth: 4).frame(width: 78, height: 78)
                RoundedRectangle(cornerRadius: busy ? 10 : 33)
                    .fill(.red)
                    .frame(width: busy ? 46 : 66, height: busy ? 46 : 66)
                if camera.isRecording {
                    Text(camera.elapsed.clock).font(.footnote.bold().monospacedDigit()).foregroundStyle(.white)
                }
            }
            .animation(.snappy(duration: 0.2), value: busy)
        }
        .disabled(camera.state != .ready || waitingToStart)
        .opacity(camera.state == .ready ? 1 : 0.4)
        .accessibilityLabel(camera.isRecording ? "Stop recording" : "Record")
    }

    private var cameraMessage: some View {
        VStack(spacing: 14) {
            Text(camera.state == .denied
                 ? "Scene Recorder needs your camera and microphone."
                 : "The camera isn't available right now.")
                .multilineTextAlignment(.center)
            if camera.state == .denied {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
                .buttonStyle(PillStyle(filled: true))
            }
        }
        .foregroundStyle(.white)
        .padding(30)
    }

    // MARK: Recording

    private func shutter() {
        guard camera.state == .ready, playing == nil else { return }
        if camera.isRecording { camera.stopRecording(); return }
        if countdown != nil { cancelCountdown(); return }
        guard !waitingToStart else { return }
        justRecorded = false
        guard useCountdown else { begin(); return }
        countdown = 3
        countdownTask = Task { @MainActor in
            for number in [3, 2, 1] {
                countdown = number
                try? await Task.sleep(for: .seconds(1))
                if Task.isCancelled { return }
            }
            countdown = nil
            begin()
        }
    }

    private func begin() {
        waitingToStart = true
        recordingScene = sceneID
        camera.startRecording()
    }

    private func cancelCountdown() {
        countdownTask?.cancel()
        countdownTask = nil
        countdown = nil
    }

    private func finished(_ url: URL?) {
        waitingToStart = false
        guard let target = recordingScene else { return }
        recordingScene = nil
        guard let url else {
            problem = "That take couldn't be saved. Check that your phone has free space, then try again."
            return
        }
        justRecorded = true
        Task { await store.addTake(fileURL: url, scene: target, in: projectID) }
    }

    private func playLatest() {
        guard let take = scene?.chosenTake else { return }
        camera.stop()
        let pauses = store.project(projectID)?.shortenPauses ?? true
        playing = PlayRequest(title: "Scene \(index + 1)", clips: [Clip(url: take.url, parts: take.parts(shorteningPauses: pauses))])
    }
}
