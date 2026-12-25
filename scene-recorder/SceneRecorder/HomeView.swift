import SwiftUI

struct HomeView: View {
    @Environment(Store.self) private var store
    @State private var path: [UUID] = []
    @State private var writing = false
    @State private var deleting: Project?

    var body: some View {
        @Bindable var store = store
        NavigationStack(path: $path) {
            List {
                ForEach(store.projects) { project in
                    NavigationLink(value: project.id) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(project.title).font(.system(.title3, design: .serif))
                            Text("\(project.recordedCount) of \(project.scenes.count) scenes recorded")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 6)
                    }
                    .swipeActions {
                        Button("Delete", role: .destructive) { deleting = project }.tint(.red)
                    }
                }
            }
            .listStyle(.plain)
            .overlay {
                if store.projects.isEmpty {
                    ContentUnavailableView {
                        Label("No scripts yet", systemImage: "text.quote")
                    } description: {
                        Text("Paste a script and record it one scene at a time.")
                    } actions: {
                        Button("New script") { writing = true }.buttonStyle(PillStyle(filled: true))
                    }
                }
            }
            .navigationTitle("Scripts")
            .toolbar {
                Button { writing = true } label: { Image(systemName: "plus") }
                    .accessibilityLabel("New script")
            }
            .navigationDestination(for: UUID.self) { ProjectView(projectID: $0) }
        }
        .sheet(isPresented: $writing) {
            NewScriptView { project in
                store.add(project)
                path = [project.id]
            }
        }
        .alert("Delete this script and its recordings?", isPresented: .init(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { project in
            Button("Delete", role: .destructive) { store.deleteProject(project.id) }
            Button("Keep", role: .cancel) {}
        } message: { _ in
            Text("Videos you already saved to Photos stay there.")
        }
        .alert("Something went wrong", isPresented: .init(get: { store.saveProblem != nil }, set: { if !$0 { store.saveProblem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(store.saveProblem ?? "") }
        #if DEBUG
        .task { if let id = await SelfCheck.run(store) { path = [id] } }
        #endif
    }
}

struct NewScriptView: View {
    let onCreate: (Project) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var script = ""
    @FocusState private var typing: Bool

    private var scenes: [String] { ScriptSplitter.scenes(from: script) }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                TextField("Title (optional)", text: $title)
                    .font(.system(.title2, design: .serif))
                Divider()
                TextEditor(text: $script)
                    .font(.body)
                    .focused($typing)
                    .overlay(alignment: .topLeading) {
                        if script.isEmpty {
                            Text("Paste your script here.\n\nLeave a blank line wherever you want a new scene.")
                                .foregroundStyle(.tertiary)
                                .padding(.top, 8).padding(.leading, 5)
                                .allowsHitTesting(false)
                        }
                    }
                Text(scenes.isEmpty ? " " : scenes.count == 1 ? "1 scene" : "\(scenes.count) scenes")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            .padding()
            .navigationTitle("New script")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create", action: create).disabled(scenes.isEmpty)
                }
            }
            .onAppear { typing = true }
            .interactiveDismissDisabled(!script.isEmpty)
        }
    }

    private func create() {
        let typed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallback = scenes[0].split(separator: " ").prefix(6).joined(separator: " ")
        onCreate(Project(title: typed.isEmpty ? fallback : typed, scenes: scenes.map { SceneItem(text: $0) }))
        dismiss()
    }
}
