import Foundation

// Everything here is plain logic with no camera or screen code, so it can be checked on its own.

struct Span: Codable, Equatable {
    var start: Double
    var end: Double
    var length: Double { max(0, end - start) }
}

enum ScriptSplitter {
    /// A blank line starts a new scene. With no blank lines, each line is a scene.
    /// A single paragraph is grouped into scenes of whole sentences.
    static func scenes(from raw: String) -> [String] {
        let text = raw
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .replacingOccurrences(of: "\u{2028}", with: "\n")
        let lines = text.components(separatedBy: "\n").map { cleaned($0) }

        let blocks = lines.split(whereSeparator: { $0.isEmpty })
            .map { $0.joined(separator: " ") }
        if blocks.count > 1 { return blocks }

        let filled = lines.filter { !$0.isEmpty }
        if filled.count > 1 { return filled }
        guard let only = filled.first else { return [] }
        return groupSentences(only, maxWords: 25)
    }

    /// Splits only at blank lines. Used when an existing scene is edited.
    static func blocks(from raw: String) -> [String] {
        raw.components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .split(whereSeparator: { $0.isEmpty })
            .map { $0.joined(separator: "\n") }
    }

    /// Drops labels such as "Scene 3:" so they are not read aloud.
    private static func cleaned(_ line: String) -> String {
        line.trimmingCharacters(in: .whitespaces)
            .replacingOccurrences(of: #"^scene\s*\d+\s*([:.\-–—]\s*|$)"#,
                                  with: "",
                                  options: [.regularExpression, .caseInsensitive])
    }

    static func groupSentences(_ text: String, maxWords: Int) -> [String] {
        var sentences: [String] = []
        text.enumerateSubstrings(in: text.startIndex..., options: .bySentences) { part, _, _, _ in
            let s = (part ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !s.isEmpty { sentences.append(s) }
        }
        var result: [String] = []
        var current = ""
        for sentence in sentences {
            let joined = current.isEmpty ? sentence : current + " " + sentence
            if !current.isEmpty && joined.split(separator: " ").count > maxWords {
                result.append(current)
                current = sentence
            } else {
                current = joined
            }
        }
        if !current.isEmpty { result.append(current) }
        return result
    }
}

struct SpeechAnalysis: Equatable {
    var keep: Span
    var pauses: [Span]
}

enum SilenceDetector {
    /// Seconds covered by each loudness reading.
    static let step = 0.02
    /// Only pauses longer than this are shortened, so speech still sounds natural.
    static let longPause = 0.9

    private static let leadIn = 0.2
    private static let tail = 0.3
    private static let shortestSound = 0.1

    /// `levels` holds one loudness reading in decibels per `step`.
    static func analyze(levels: [Float], duration: Double) -> SpeechAnalysis {
        let everything = SpeechAnalysis(keep: Span(start: 0, end: duration), pauses: [])
        guard levels.count > 10 else { return everything }

        let sorted = levels.sorted()
        let quiet = sorted[sorted.count / 20]
        let loud = sorted[sorted.count * 95 / 100]
        // With little difference between quiet and loud there is no clear silence to cut.
        guard loud - quiet > 10 else { return everything }
        // The floor is capped so that digital silence does not make faint room noise count as speech.
        let floor = max(quiet, loud - 45)
        let threshold = floor + max(6, (loud - floor) * 0.3)

        var runs: [Span] = []
        var index = 0
        while index < levels.count {
            guard levels[index] > threshold else { index += 1; continue }
            let first = index
            while index < levels.count && levels[index] > threshold { index += 1 }
            let run = Span(start: Double(first) * step, end: Double(index) * step)
            if let last = runs.last, run.start - last.end < 0.15 {
                runs[runs.count - 1].end = run.end
            } else {
                runs.append(run)
            }
        }
        // Very short sounds are usually taps on the phone, not words.
        runs = runs.filter { $0.length >= shortestSound }
        guard let first = runs.first, let last = runs.last else { return everything }

        let keep = Span(start: max(0, first.start - leadIn), end: min(duration, last.end + tail))
        var pauses: [Span] = []
        for (a, b) in zip(runs, runs.dropFirst()) where b.start - a.end > longPause {
            pauses.append(Span(start: a.end + tail, end: b.start - leadIn))
        }
        return SpeechAnalysis(keep: keep, pauses: pauses)
    }

    /// The parts of a take that end up in the video.
    static func parts(keep: Span, pauses: [Span]) -> [Span] {
        var result: [Span] = []
        var cursor = keep.start
        for pause in pauses.sorted(by: { $0.start < $1.start }) {
            let start = max(pause.start, keep.start)
            let end = min(pause.end, keep.end)
            guard end > start, start >= cursor else { continue }
            if start - cursor > 0.05 { result.append(Span(start: cursor, end: start)) }
            cursor = end
        }
        if keep.end - cursor > 0.05 { result.append(Span(start: cursor, end: keep.end)) }
        return result
    }
}
