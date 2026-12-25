import SwiftUI

struct ProjectView: View {
    let projectID: UUID
    @Environment(Store.self) private var store
    @State private var recording: SceneItem?
    @State private var editing: SceneItem?
    @State private var playing: PlayRequest?
    @State private var finishing = false
    @State private var renaming = false
    @State private var newTitle = ""

    var body: some View {
        if let project = store.project(projectID) {
            content(project)
        } else {
            ContentUnavailableView("This script was deleted", systemImage: "trash")
        }
    }

    private func content(_ project: Project) -> some View {
        ScrollView {
            LazyVStack(spacing: 14) {
                ForEach(Array(project.scenes.enumerated()), id: \.element.id) { index, scene in
                    SceneCard(projectID: projectID, scene: scene, number: index + 1, count: project.scenes.count,
                              shortenPauses: project.shortenPauses,
                              onRecord: { recording = scene },
                              onEdit: { editing = scene },
                              onPlay: { take in
                                  playing = PlayRequest(title: "Scene \(index + 1)",
                                                        clips: [Clip(url: take.url, parts: take.parts(shorteningPauses: project.shortenPauses))])
                              })
                }
                Button { addScene() } label: { Label("Add a scene", systemImage: "plus") }
                    .buttonStyle(PillStyle(filled: false))
                Toggle(isOn: .init(get: { project.shortenPauses },
                                   set: { on in store.update(projectID) { $0.shortenPauses = on } })) {
                    Text("Shorten long pauses")
                    Text("Only pauses over \(SilenceDetector.longPause.seconds) are tightened. Turn this off to keep every pause.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .tint(.green)
                .padding(16)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(project.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            Button { newTitle = project.title; renaming = true } label: { Image(systemName: "pencil") }
                .accessibilityLabel("Rename")
        }
        .safeAreaInset(edge: .bottom) { bottomBar(project) }
        .fullScreenCover(item: $recording) { RecordView(projectID: projectID, sceneID: $0.id) }
        .sheet(item: $editing) { SceneTextView(projectID: projectID, scene: $0) }
        .sheet(item: $playing) { PlayerSheet(request: $0) }
        .sheet(isPresented: $finishing) { FinishView(project: project) }
        .alert("Rename", isPresented: $renaming) {
            TextField("Title", text: $newTitle)
            Button("Save") {
                let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                if !title.isEmpty { store.update(projectID) { $0.title = title } }
            }
            Button("Cancel", role: .cancel) {}
        }
        #if DEBUG
        .task {
            if SelfCheck.wants("record") { recording = project.scenes.first }
            if SelfCheck.wants("finish") { finishing = true }
        }
        #endif
    }

    private func bottomBar(_ project: Project) -> some View {
        let next = project.scenes.first { $0.chosenTake == nil }
        let missing = project.scenes.count - project.recordedCount
        return VStack(spacing: 8) {
            if project.recordedCount > 0 {
                Text(missing == 0 ? "All scenes recorded · \(project.length.clock)"
                     : "\(missing) not recorded yet · \(project.length.clock) so far")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            HStack(spacing: 10) {
                if let next {
                    Button { recording = next } label: {
                        Label(project.recordedCount == 0 ? "Start recording" : "Keep recording", systemImage: "video.fill")
                    }
                    .buttonStyle(PillStyle(filled: true, wide: true))
                }
                if project.recordedCount > 0 {
                    Button { finishing = true } label: { Text("Make my video") }
                        .buttonStyle(PillStyle(filled: next == nil, wide: true))
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private func addScene() {
        let scene = SceneItem(text: "")
        store.update(projectID) { $0.scenes.append(scene) }
        editing = scene
    }
}

struct SceneTextView: View {
    let projectID: UUID
    let scene: SceneItem
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @FocusState private var typing: Bool

    private var blank: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading) {
                TextEditor(text: $text).focused($typing)
                Text("Add a blank line to split this into two scenes.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            .padding()
            .navigationTitle("Edit scene")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        store.setText(text, scene: scene.id, in: projectID)
                        dismiss()
                    }
                    .disabled(blank)
                }
            }
        }
        .onAppear { text = scene.text; typing = true }
        .onDisappear {
            // A new scene that was never filled in is dropped.
            if let now = store.scene(scene.id, in: projectID), now.text.isEmpty, now.takes.isEmpty {
                store.deleteScene(scene.id, in: projectID)
            }
        }
    }
}
