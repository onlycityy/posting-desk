#if DEBUG
import Foundation

/// Used only by the automatic check, which runs the app in a simulator with sample takes.
/// It does nothing unless the app is started with "-selfcheck".
enum SelfCheck {
    private static let arguments = ProcessInfo.processInfo.arguments

    static func wants(_ screen: String) -> Bool {
        arguments.contains("-selfcheck") && arguments.contains(screen)
    }

    @MainActor
    static func run(_ store: Store) async -> UUID? {
        guard arguments.contains("-selfcheck") else { return nil }
        if let existing = store.projects.first { return existing.id }

        let samples = (try? FileManager.default.contentsOfDirectory(at: Storage.documents, includingPropertiesForKeys: nil)) ?? []
        let movies = samples.filter { $0.pathExtension == "mov" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
        let script = """
        Before you plan next year, look at how you spent this one.

        Pick one thing you kept putting off, and write down why.

        Then do the smallest part of it today.
        """
        let project = Project(title: "One small thing", scenes: ScriptSplitter.scenes(from: script).map { SceneItem(text: $0) })
        store.add(project)
        for (scene, movie) in zip(project.scenes, movies) {
            let copy = Storage.takes.appendingPathComponent(movie.lastPathComponent)
            try? FileManager.default.copyItem(at: movie, to: copy)
            await store.addTake(fileURL: copy, scene: scene.id, in: project.id)
        }
        return project.id
    }
}
#endif
