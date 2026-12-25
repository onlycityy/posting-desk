import Foundation

struct Take: Codable, Identifiable, Equatable {
    var id = UUID()
    var fileName: String
    var duration: Double
    var keep: Span
    var suggested: Span
    var pauses: [Span] = []
    var waveform: [Float] = []

    var url: URL { Storage.takes.appendingPathComponent(fileName) }
    var fileExists: Bool { FileManager.default.fileExists(atPath: url.path) }

    func parts(shorteningPauses: Bool) -> [Span] {
        SilenceDetector.parts(keep: keep, pauses: shorteningPauses ? pauses : [])
    }
}

struct SceneItem: Codable, Identifiable, Equatable {
    var id = UUID()
    var text: String
    var takes: [Take] = []
    var chosenTakeID: UUID?

    var chosenTake: Take? {
        takes.first { $0.id == chosenTakeID } ?? takes.last
    }
}

struct Project: Codable, Identifiable, Equatable {
    var id = UUID()
    var title: String
    var scenes: [SceneItem]
    var updatedAt = Date()
    var shortenPauses = true

    var recordedCount: Int { scenes.filter { $0.chosenTake != nil }.count }
    var clips: [Clip] {
        scenes.compactMap { scene in
            guard let take = scene.chosenTake, take.fileExists else { return nil }
            return Clip(url: take.url, parts: take.parts(shorteningPauses: shortenPauses))
        }
    }
    var length: Double {
        clips.flatMap(\.parts).reduce(0) { $0 + $1.length }
    }
}

struct Clip {
    var url: URL
    var parts: [Span]
}

enum Storage {
    static let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    static let takes = folder("Takes")
    static let videos = folder("Videos")
    static let library = documents.appendingPathComponent("projects.json")

    private static func folder(_ name: String) -> URL {
        let url = documents.appendingPathComponent(name, isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
}

extension Double {
    var clock: String {
        let total = Int(self.rounded(.down))
        return String(format: "%d:%02d", total / 60, total % 60)
    }
    var seconds: String { String(format: "%.1fs", self) }
}
