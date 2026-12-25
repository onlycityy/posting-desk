import Foundation
import Observation

@MainActor @Observable
final class Store {
    private(set) var projects: [Project] = []
    var saveProblem: String?
    @ObservationIgnored private var pendingSave: Task<Void, Never>?

    init() { load() }

    func project(_ id: UUID) -> Project? { projects.first { $0.id == id } }

    func scene(_ sceneID: UUID, in projectID: UUID) -> SceneItem? {
        project(projectID)?.scenes.first { $0.id == sceneID }
    }

    func add(_ project: Project) {
        projects.insert(project, at: 0)
        saveNow()
    }

    func update(_ id: UUID, _ change: (inout Project) -> Void) {
        guard let index = projects.firstIndex(where: { $0.id == id }) else { return }
        change(&projects[index])
        projects[index].updatedAt = Date()
        saveSoon()
    }

    func updateScene(_ sceneID: UUID, in projectID: UUID, _ change: (inout SceneItem) -> Void) {
        update(projectID) { project in
            guard let index = project.scenes.firstIndex(where: { $0.id == sceneID }) else { return }
            change(&project.scenes[index])
        }
    }

    func updateTake(_ takeID: UUID, scene sceneID: UUID, in projectID: UUID, _ change: (inout Take) -> Void) {
        updateScene(sceneID, in: projectID) { scene in
            guard let index = scene.takes.firstIndex(where: { $0.id == takeID }) else { return }
            change(&scene.takes[index])
        }
    }

    /// Saves the take first and finds the silence second, so a recording is never lost.
    func addTake(fileURL: URL, scene sceneID: UUID, in projectID: UUID) async {
        let duration = await AudioReader.duration(of: fileURL)
        let whole = Span(start: 0, end: duration)
        let take = Take(fileName: fileURL.lastPathComponent, duration: duration, keep: whole, suggested: whole)
        updateScene(sceneID, in: projectID) {
            $0.takes.append(take)
            $0.chosenTakeID = take.id
        }
        saveNow()

        guard let levels = await AudioReader.levels(of: fileURL) else { return }
        let found = SilenceDetector.analyze(levels: levels, duration: duration)
        updateTake(take.id, scene: sceneID, in: projectID) {
            // Keep any trim made by hand while the sound was being checked.
            if $0.keep == whole { $0.keep = found.keep }
            $0.suggested = found.keep
            $0.pauses = found.pauses
            $0.waveform = AudioReader.waveform(levels, duration: duration)
        }
        saveNow()
    }

    func deleteTake(_ takeID: UUID, scene sceneID: UUID, in projectID: UUID) {
        guard let take = scene(sceneID, in: projectID)?.takes.first(where: { $0.id == takeID }) else { return }
        updateScene(sceneID, in: projectID) {
            $0.takes.removeAll { $0.id == takeID }
            if $0.chosenTakeID == takeID { $0.chosenTakeID = $0.takes.last?.id }
        }
        saveNow()
        remove([take])
    }

    func deleteScene(_ sceneID: UUID, in projectID: UUID) {
        guard let scene = scene(sceneID, in: projectID) else { return }
        update(projectID) { $0.scenes.removeAll { $0.id == sceneID } }
        saveNow()
        remove(scene.takes)
    }

    func deleteProject(_ id: UUID) {
        guard let project = project(id) else { return }
        projects.removeAll { $0.id == id }
        saveNow()
        remove(project.scenes.flatMap(\.takes))
        try? FileManager.default.removeItem(at: Exporter.outputURL(for: id))
    }

    /// Replaces a scene's words. Blank lines turn the rest into new scenes after it.
    func setText(_ text: String, scene sceneID: UUID, in projectID: UUID) {
        let blocks = ScriptSplitter.blocks(from: text)
        guard let first = blocks.first else { return }
        update(projectID) { project in
            guard let index = project.scenes.firstIndex(where: { $0.id == sceneID }) else { return }
            project.scenes[index].text = first
            project.scenes.insert(contentsOf: blocks.dropFirst().map { SceneItem(text: $0) }, at: index + 1)
        }
    }

    private func remove(_ takes: [Take]) {
        for take in takes { try? FileManager.default.removeItem(at: take.url) }
    }

    // MARK: Saving

    private func load() {
        guard FileManager.default.fileExists(atPath: Storage.library.path) else { return }
        do {
            projects = try JSONDecoder().decode([Project].self, from: Data(contentsOf: Storage.library))
        } catch {
            // Set the unreadable file aside instead of writing over it.
            let stamp = Int(Date().timeIntervalSince1970)
            let backup = Storage.documents.appendingPathComponent("projects-unreadable-\(stamp).json")
            try? FileManager.default.moveItem(at: Storage.library, to: backup)
            saveProblem = "Your project list couldn't be opened. Your recordings are still in the Takes folder in the Files app."
        }
    }

    private func saveSoon() {
        pendingSave?.cancel()
        pendingSave = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled else { return }
            self?.saveNow()
        }
    }

    func saveNow() {
        pendingSave?.cancel()
        do {
            try JSONEncoder().encode(projects).write(to: Storage.library, options: .atomic)
        } catch {
            saveProblem = "Your changes couldn't be saved. Your phone may be out of space."
        }
    }
}
