import SwiftUI

@main
struct SceneRecorderApp: App {
    @State private var store = Store()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environment(store)
                .tint(.primary)
                .onChange(of: phase) { _, new in
                    if new != .active { store.saveNow() }
                }
        }
    }
}
