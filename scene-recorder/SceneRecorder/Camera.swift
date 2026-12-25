import AVFoundation
import AVKit
import SwiftUI

enum Quality: String, CaseIterable, Identifiable {
    case fourK = "4K", hd = "HD"
    var id: String { rawValue }
    var preset: AVCaptureSession.Preset { self == .fourK ? .hd4K3840x2160 : .hd1920x1080 }
}

final class Camera: NSObject, ObservableObject, AVCaptureFileOutputRecordingDelegate {
    enum State: Equatable { case starting, ready, denied, unavailable }

    @Published private(set) var state = State.starting
    @Published private(set) var isRecording = false
    @Published private(set) var elapsed = 0.0
    @Published private(set) var microphone = ""
    /// The quality in use. It can be lower than asked for if this camera has no 4K.
    @Published private(set) var activeQuality = Quality.fourK

    let session = AVCaptureSession()
    /// Called on the main thread with the finished file, or nil if nothing usable was recorded.
    var onFinish: ((URL?) -> Void)?

    // Only touched on `queue`.
    private let queue = DispatchQueue(label: "camera")
    private let output = AVCaptureMovieFileOutput()
    private var videoInput: AVCaptureDeviceInput?
    private var hasAudio = false

    private var timer: Timer?
    private var routeObserver: NSObjectProtocol?

    func start(front: Bool, quality: Quality) async {
        let video = await AVCaptureDevice.requestAccess(for: .video)
        let audio = await AVCaptureDevice.requestAccess(for: .audio)
        guard video && audio else {
            await MainActor.run { state = .denied }
            return
        }
        await MainActor.run {
            if routeObserver == nil {
                routeObserver = NotificationCenter.default.addObserver(
                    forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
                ) { [weak self] _ in self?.readMicrophone() }
            }
        }
        configure(front: front, quality: quality)
    }

    func configure(front: Bool, quality: Quality) {
        queue.async { [self] in
            guard !output.isRecording else { return }
            guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back),
                  let input = try? AVCaptureDeviceInput(device: device) else {
                DispatchQueue.main.async { self.state = .unavailable }
                return
            }
            session.beginConfiguration()
            if let videoInput { session.removeInput(videoInput) }
            // A preset the next camera lacks would stop it from being added.
            session.sessionPreset = .high
            if session.canAddInput(input) {
                session.addInput(input)
                videoInput = input
            }
            if !hasAudio, let mic = AVCaptureDevice.default(for: .audio),
               let micInput = try? AVCaptureDeviceInput(device: mic), session.canAddInput(micInput) {
                session.addInput(micInput)
                hasAudio = true
            }
            if !session.outputs.contains(output), session.canAddOutput(output) {
                session.addOutput(output)
            }
            let used: Quality = quality == .fourK && session.canSetSessionPreset(Quality.fourK.preset) ? .fourK : .hd
            if session.canSetSessionPreset(used.preset) { session.sessionPreset = used.preset }

            if let connection = output.connection(with: .video) {
                if connection.isVideoRotationAngleSupported(90) { connection.videoRotationAngle = 90 }
                if connection.isVideoMirroringSupported {
                    // The preview acts like a mirror, but words in the saved video must read correctly.
                    connection.automaticallyAdjustsVideoMirroring = false
                    connection.isVideoMirrored = false
                }
                if connection.isVideoStabilizationSupported { connection.preferredVideoStabilizationMode = .auto }
                if output.availableVideoCodecTypes.contains(.hevc) {
                    output.setOutputSettings([AVVideoCodecKey: AVVideoCodecType.hevc], for: connection)
                }
            }
            session.commitConfiguration()

            if let range = device.activeFormat.videoSupportedFrameRateRanges.first(where: { $0.minFrameRate <= 30 && $0.maxFrameRate >= 30 }),
               range.maxFrameRate >= 30, (try? device.lockForConfiguration()) != nil {
                device.activeVideoMinFrameDuration = CMTime(value: 1, timescale: 30)
                device.activeVideoMaxFrameDuration = CMTime(value: 1, timescale: 30)
                device.unlockForConfiguration()
            }
            if !session.isRunning { session.startRunning() }
            let working = videoInput === input && session.isRunning
            DispatchQueue.main.async {
                self.activeQuality = used
                self.state = working ? .ready : .unavailable
                self.readMicrophone()
            }
        }
    }

    func stop() {
        queue.async { [self] in
            if output.isRecording { output.stopRecording() }
            if session.isRunning { session.stopRunning() }
        }
    }

    func startRecording() {
        queue.async { [self] in
            guard session.isRunning, !output.isRecording,
                  output.connection(with: .video)?.isActive == true else {
                DispatchQueue.main.async { self.onFinish?(nil) }
                return
            }
            let url = Storage.takes.appendingPathComponent("\(UUID().uuidString).mov")
            output.startRecording(to: url, recordingDelegate: self)
        }
    }

    func stopRecording() {
        queue.async { [self] in
            if output.isRecording { output.stopRecording() }
        }
    }

    private func readMicrophone() {
        microphone = AVAudioSession.sharedInstance().currentRoute.inputs.first?.portName ?? ""
    }

    // MARK: Recording events

    func fileOutput(_ output: AVCaptureFileOutput, didStartRecordingTo fileURL: URL, from connections: [AVCaptureConnection]) {
        DispatchQueue.main.async { [self] in
            isRecording = true
            elapsed = 0
            let began = Date()
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
                self?.elapsed = Date().timeIntervalSince(began)
            }
        }
    }

    func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo outputFileURL: URL, from connections: [AVCaptureConnection], error: Error?) {
        // A phone call or a full phone ends a recording with an error, but the file is often still good.
        let usable = error == nil
            || ((error as NSError?)?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool ?? false)
        if !usable { try? FileManager.default.removeItem(at: outputFileURL) }
        DispatchQueue.main.async { [self] in
            timer?.invalidate()
            timer = nil
            isRecording = false
            onFinish?(usable ? outputFileURL : nil)
        }
    }
}

struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession
    /// Runs when a volume button or a Bluetooth camera remote is pressed.
    let onShutter: () -> Void

    final class PreviewView: UIView {
        var onShutter: () -> Void = {}
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> PreviewView {
        let view = PreviewView()
        view.preview.session = session
        view.preview.videoGravity = .resizeAspectFill
        view.onShutter = onShutter
        if #available(iOS 17.2, *) {
            view.addInteraction(AVCaptureEventInteraction { [weak view] event in
                if event.phase == .ended { view?.onShutter() }
            })
        }
        return view
    }

    func updateUIView(_ view: PreviewView, context: Context) {
        view.onShutter = onShutter
        if let connection = view.preview.connection, connection.isVideoRotationAngleSupported(90) {
            connection.videoRotationAngle = 90
        }
    }
}
