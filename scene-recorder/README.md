# Scene Recorder

An iPhone app for recording a script one scene at a time. Paste a script, read each scene from the screen,
redo any take, and save one trimmed video to Photos. It has no accounts, ads or servers, and nothing leaves the phone.

- Needs an iPhone on iOS 17 or later, and Xcode 26 or later to install it.
- `SceneRecorder/Logic.swift` splits scripts and finds silence. `checks/main.swift` tests it:
  `swiftc SceneRecorder/Logic.swift checks/main.swift -o /tmp/checks && /tmp/checks`
- `Camera.swift` records, `Exporter.swift` joins the takes, and the other files are the screens.
