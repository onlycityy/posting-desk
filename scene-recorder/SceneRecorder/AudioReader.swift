import AVFoundation

enum AudioReader {
    private static let sampleRate = 16_000.0

    static func duration(of url: URL) async -> Double {
        let time = try? await AVURLAsset(url: url).load(.duration)
        return time.map { $0.seconds.isFinite ? $0.seconds : 0 } ?? 0
    }

    /// Reads the sound of a video as one loudness value in decibels per step.
    static func levels(of url: URL) async -> [Float]? {
        let asset = AVURLAsset(url: url)
        guard let track = try? await asset.loadTracks(withMediaType: .audio).first,
              let reader = try? AVAssetReader(asset: asset) else { return nil }
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: sampleRate,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false
        ])
        guard reader.canAdd(output) else { return nil }
        reader.add(output)
        guard reader.startReading() else { return nil }

        let window = Int(sampleRate * SilenceDetector.step)
        var levels: [Float] = []
        var sum: Float = 0
        var count = 0
        while let buffer = output.copyNextSampleBuffer() {
            if levels.isEmpty && count == 0 {
                // Sound can start slightly after the picture. Count that time as silence.
                let late = CMSampleBufferGetPresentationTimeStamp(buffer).seconds
                if late.isFinite && late > 0 { levels = Array(repeating: -100, count: Int(late / SilenceDetector.step)) }
            }
            guard let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
            let length = CMBlockBufferGetDataLength(block)
            var samples = [Float](repeating: 0, count: length / MemoryLayout<Float>.size)
            let bytes = samples.count * MemoryLayout<Float>.size
            guard bytes > 0 else { continue }
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: bytes, destination: &samples)
            for sample in samples {
                sum += sample * sample
                count += 1
                if count == window {
                    levels.append(10 * log10(max(sum / Float(window), 1e-10)))
                    sum = 0
                    count = 0
                }
            }
        }
        return reader.status == .completed ? levels : nil
    }

    /// Squeezes the readings into bars from 0 to 1, spread over the whole take.
    /// The sound can be shorter than the picture, so missing readings count as silence.
    static func waveform(_ readings: [Float], duration: Double, bars: Int = 70) -> [Float] {
        let wanted = max(bars, Int((duration / SilenceDetector.step).rounded()))
        let levels = readings.prefix(wanted) + [Float](repeating: -100, count: max(0, wanted - readings.count))
        guard let top = levels.max(), top > -100 else { return [] }
        return (0..<bars).map { bar in
            let from = bar * levels.count / bars
            let to = max(from + 1, (bar + 1) * levels.count / bars)
            let peak = levels[from..<to].max() ?? -100
            return min(1, max(0.06, (peak - (top - 45)) / 45))
        }
    }
}
