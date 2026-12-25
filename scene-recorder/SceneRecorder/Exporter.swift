import AVFoundation
import Photos
import UIKit

struct Problem: LocalizedError {
    var errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

/// The joined video, ready to be played or exported.
struct Joined {
    var composition: AVMutableComposition
    var video: AVMutableVideoComposition
    var audio: AVMutableAudioMix

    func playerItem() -> AVPlayerItem {
        let item = AVPlayerItem(asset: composition)
        item.videoComposition = video
        item.audioMix = audio
        return item
    }
}

enum Exporter {
    static func outputURL(for projectID: UUID) -> URL {
        Storage.videos.appendingPathComponent("\(projectID.uuidString).mp4")
    }

    static func join(_ clips: [Clip]) async throws -> Joined {
        let composition = AVMutableComposition()
        guard let video = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
              let audio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
        else { throw Problem("The video couldn't be put together.") }

        struct Piece { var range: CMTimeRange; var natural: CGSize; var transform: CGAffineTransform; var shown: CGSize }
        var pieces: [Piece] = []
        var cursor = CMTime.zero
        var fastest: Float = 30

        for clip in clips {
            let asset = AVURLAsset(url: clip.url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
            guard let source = try await asset.loadTracks(withMediaType: .video).first else { continue }
            let sound = try await asset.loadTracks(withMediaType: .audio).first
            let (natural, transform, available, rate) = try await source.load(.naturalSize, .preferredTransform, .timeRange, .nominalFrameRate)
            let soundRange = try await sound?.load(.timeRange)
            let box = CGRect(origin: .zero, size: natural).applying(transform)
            fastest = max(fastest, rate.rounded())

            for part in clip.parts {
                let wanted = CMTimeRange(start: CMTime(seconds: part.start, preferredTimescale: 600),
                                         end: CMTime(seconds: part.end, preferredTimescale: 600))
                let range = wanted.intersection(available)
                guard range.duration.seconds > 0.03 else { continue }
                try video.insertTimeRange(range, of: source, at: cursor)
                if let sound, let soundRange {
                    let heard = range.intersection(soundRange)
                    if heard.duration > .zero {
                        try audio.insertTimeRange(heard, of: sound, at: cursor + (heard.start - range.start))
                    }
                }
                pieces.append(Piece(range: CMTimeRange(start: cursor, duration: range.duration),
                                    natural: natural, transform: transform,
                                    shown: CGSize(width: abs(box.width), height: abs(box.height))))
                cursor = cursor + range.duration
            }
        }
        guard let largest = pieces.map(\.shown).max(by: { $0.width * $0.height < $1.width * $1.height }) else {
            throw Problem("There are no recordings to put together yet.")
        }

        // Every take fills the same frame, even if one came from a different camera or quality.
        let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: video)
        for piece in pieces {
            let box = CGRect(origin: .zero, size: piece.natural).applying(piece.transform)
            let scale = max(largest.width / piece.shown.width, largest.height / piece.shown.height)
            let placed = piece.transform
                .concatenating(CGAffineTransform(translationX: -box.minX, y: -box.minY))
                .concatenating(CGAffineTransform(scaleX: scale, y: scale))
                .concatenating(CGAffineTransform(translationX: (largest.width - piece.shown.width * scale) / 2,
                                                 y: (largest.height - piece.shown.height * scale) / 2))
            layer.setTransform(placed, at: piece.range.start)
        }
        let instruction = AVMutableVideoCompositionInstruction()
        instruction.timeRange = CMTimeRange(start: .zero, duration: cursor)
        instruction.layerInstructions = [layer]
        let frames = AVMutableVideoComposition()
        frames.renderSize = largest
        frames.frameDuration = CMTime(value: 1, timescale: CMTimeScale(fastest))
        frames.instructions = [instruction]

        // A very short fade at each join stops the sound from clicking.
        let fade = CMTime(value: 1, timescale: 60)
        let levels = AVMutableAudioMixInputParameters(track: audio)
        for piece in pieces where piece.range.duration.seconds > 0.1 {
            levels.setVolumeRamp(fromStartVolume: 0, toEndVolume: 1, timeRange: CMTimeRange(start: piece.range.start, duration: fade))
            levels.setVolumeRamp(fromStartVolume: 1, toEndVolume: 0, timeRange: CMTimeRange(start: piece.range.end - fade, duration: fade))
        }
        let mix = AVMutableAudioMix()
        mix.inputParameters = [levels]
        if audio.segments.isEmpty { composition.removeTrack(audio) }
        return Joined(composition: composition, video: frames, audio: mix)
    }

    @MainActor
    static func export(_ clips: [Clip], to url: URL, progress: @escaping @MainActor (Double) -> Void) async throws {
        let joined = try await join(clips)
        guard let session = AVAssetExportSession(asset: joined.composition, presetName: AVAssetExportPresetHEVCHighestQuality)
                ?? AVAssetExportSession(asset: joined.composition, presetName: AVAssetExportPresetHighestQuality)
        else { throw Problem("This phone couldn't start making the video.") }
        // Write beside the last version and swap at the end, so a failed try leaves it alone.
        let working = Storage.videos.appendingPathComponent("working-\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: working) }
        session.outputURL = working
        session.outputFileType = .mp4
        session.videoComposition = joined.video
        session.audioMix = joined.audio
        session.shouldOptimizeForNetworkUse = true

        let background = UIApplication.shared.beginBackgroundTask()
        UIApplication.shared.isIdleTimerDisabled = true
        defer {
            UIApplication.shared.isIdleTimerDisabled = false
            UIApplication.shared.endBackgroundTask(background)
        }
        let watcher = Task { @MainActor in
            while !Task.isCancelled {
                progress(Double(session.progress))
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
        defer { watcher.cancel() }
        await withTaskCancellationHandler {
            await session.export()
        } onCancel: {
            session.cancelExport()
        }
        if session.status == .cancelled { throw CancellationError() }
        guard session.status == .completed else {
            throw Problem("The video couldn't be made. \(session.error?.localizedDescription ?? "")")
        }
        try? FileManager.default.removeItem(at: url)
        try FileManager.default.moveItem(at: working, to: url)
    }

    static func saveToPhotos(_ url: URL) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else {
            throw Problem("Scene Recorder isn't allowed to add to Photos. You can turn that on in Settings, under Apps, Scene Recorder.")
        }
        try await PHPhotoLibrary.shared().performChanges {
            PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
        }
    }
}
