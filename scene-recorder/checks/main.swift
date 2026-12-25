import Foundation

var failures = 0
func check(_ name: String, _ passed: Bool, _ detail: Any = "") {
    print(passed ? "ok   \(name)" : "FAIL \(name) \(detail)")
    if !passed { failures += 1 }
}
func levels(_ parts: [(Double, Float)]) -> [Float] {
    parts.flatMap { seconds, level in [Float](repeating: level, count: Int((seconds / SilenceDetector.step).rounded())) }
}
func near(_ a: Double, _ b: Double) -> Bool { abs(a - b) < 0.05 }

// Splitting a script
check("blank lines make scenes", ScriptSplitter.scenes(from: "One.\nStill one.\n\n\nTwo.\r\n\r\nThree.") == ["One. Still one.", "Two.", "Three."])
check("single lines make scenes", ScriptSplitter.scenes(from: "One.\nTwo.") == ["One.", "Two."])
check("labels are dropped", ScriptSplitter.scenes(from: "Scene 1\nHello.\n\nScene 2: Bye.") == ["Hello.", "Bye."], ScriptSplitter.scenes(from: "Scene 1\nHello.\n\nScene 2: Bye."))
check("words like scene stay", ScriptSplitter.scenes(from: "Scenes matter.\n\nScene stealers win.") == ["Scenes matter.", "Scene stealers win."])
check("empty script", ScriptSplitter.scenes(from: " \n\n ").isEmpty)
let long = Array(repeating: "This sentence has exactly seven words here.", count: 9).joined(separator: " ")
let grouped = ScriptSplitter.scenes(from: long)
check("paragraph splits at sentences", grouped.count == 3 && grouped.allSatisfy { $0.hasSuffix("here.") }, grouped)
check("editing splits at blank lines", ScriptSplitter.blocks(from: "a\nb\n\nc") == ["a\nb", "c"])

// Finding silence
let simple = SilenceDetector.analyze(levels: levels([(1, -60), (3, -20), (1.5, -60)]), duration: 5.5)
check("trims the ends", near(simple.keep.start, 0.8) && near(simple.keep.end, 4.3), simple)
let short = SilenceDetector.analyze(levels: levels([(0.5, -60), (2, -20), (0.8, -60), (2, -20), (0.5, -60)]), duration: 5.8)
check("natural pauses stay", short.pauses.isEmpty, short)
let pause = SilenceDetector.analyze(levels: levels([(0.5, -60), (2, -20), (2, -60), (2, -20), (0.5, -60)]), duration: 7)
check("a long pause is shortened to half a second", pause.pauses.count == 1 && near(pause.pauses[0].length, 1.5), pause)
let tap = SilenceDetector.analyze(levels: levels([(0.2, -60), (0.04, -15), (1, -60), (3, -20), (1, -60), (0.04, -15), (0.1, -60)]), duration: 5.38)
check("taps on the phone are ignored", near(tap.keep.start, 1.04) && near(tap.keep.end, 4.54), tap)
check("steady noise is left alone", SilenceDetector.analyze(levels: levels([(4, -30)]), duration: 4).keep == Span(start: 0, end: 4))
check("no sound is left alone", SilenceDetector.analyze(levels: [], duration: 4).keep == Span(start: 0, end: 4))

// Choosing the parts to keep
let parts = SilenceDetector.parts(keep: Span(start: 1, end: 9), pauses: [Span(start: 3, end: 4), Span(start: 8.5, end: 12), Span(start: 0, end: 0.5)])
check("parts leave out pauses", parts == [Span(start: 1, end: 3), Span(start: 4, end: 8.5)], parts)

exit(failures == 0 ? 0 : 1)
