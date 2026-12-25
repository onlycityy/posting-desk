import AVFoundation
import SwiftUI

struct SceneCard: View {
    let projectID: UUID
    let scene: SceneItem
    let number: Int
    let count: Int
    let shortenPauses: Bool
    let onRecord: () -> Void
    let onEdit: () -> Void
    let onPlay: (Take) -> Void

    @Environment(Store.self) private var store
    @State private var askDeleteScene = false
    @State private var askDeleteTake = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Scene \(number)").font(.system(.headline, design: .serif))
                Spacer()
                menu
            }
            HStack(alignment: .top, spacing: 12) {
                if let take = scene.chosenTake { Thumbnail(take: take) }
                Text(scene.text).font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let take = scene.chosenTake {
                if take.fileExists { recorded(take) } else { missing }
            } else {
                Button(action: onRecord) { Label("Record", systemImage: "video.fill") }
                    .buttonStyle(PillStyle(filled: false))
            }
        }
        .padding(16)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20))
        .confirmationDialog("Delete this scene and its takes?", isPresented: $askDeleteScene, titleVisibility: .visible) {
            Button("Delete scene", role: .destructive) { store.deleteScene(scene.id, in: projectID) }
        }
        .confirmationDialog("Delete this take?", isPresented: $askDeleteTake, titleVisibility: .visible) {
            Button("Delete take", role: .destructive) {
                if let take = scene.chosenTake { store.deleteTake(take.id, scene: scene.id, in: projectID) }
            }
        }
    }

    @ViewBuilder
    private func recorded(_ take: Take) -> some View {
        let kept = take.parts(shorteningPauses: shortenPauses).reduce(0) { $0 + $1.length }
        if scene.takes.count > 1 {
            Picker("Take", selection: .init(get: { take.id }, set: { id in
                store.updateScene(scene.id, in: projectID) { $0.chosenTakeID = id }
            })) {
                ForEach(Array(scene.takes.enumerated()), id: \.element.id) { index, item in
                    Text("Take \(index + 1)").tag(item.id)
                }
            }
            .pickerStyle(.menu)
            .labelsHidden()
            .padding(.leading, -12)
        }
        TrimBar(take: take, showPauses: shortenPauses) { keep in
            store.updateTake(take.id, scene: scene.id, in: projectID) { $0.keep = keep }
        }
        .id(take.id)
        HStack {
            Text("Keeps \(kept.seconds) of \(take.duration.seconds)")
                .font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
            Spacer()
            if take.keep != take.suggested {
                Button("Reset trim") {
                    store.updateTake(take.id, scene: scene.id, in: projectID) { $0.keep = $0.suggested }
                }
                .font(.footnote.weight(.semibold))
            }
        }
        HStack(spacing: 10) {
            Button { onPlay(take) } label: { Label("Play part", systemImage: "play.fill") }
                .buttonStyle(PillStyle(filled: false))
            Button(action: onRecord) { Label("Record again", systemImage: "video.fill") }
                .buttonStyle(PillStyle(filled: false))
        }
    }

    private var missing: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("This recording is no longer on your phone.").font(.footnote).foregroundStyle(.secondary)
            Button(action: onRecord) { Label("Record again", systemImage: "video.fill") }
                .buttonStyle(PillStyle(filled: false))
        }
    }

    private var menu: some View {
        Menu {
            Button("Edit words", systemImage: "pencil", action: onEdit)
            if number > 1 { Button("Move up", systemImage: "arrow.up") { move(-1) } }
            if number < count { Button("Move down", systemImage: "arrow.down") { move(1) } }
            if scene.chosenTake != nil {
                Button("Delete this take", systemImage: "trash", role: .destructive) { askDeleteTake = true }
            }
            Button("Delete scene", systemImage: "trash", role: .destructive) { askDeleteScene = true }
        } label: {
            Image(systemName: "ellipsis").frame(width: 44, height: 32)
        }
        .accessibilityLabel("Scene \(number) options")
    }

    private func move(_ offset: Int) {
        store.update(projectID) { project in
            guard let from = project.scenes.firstIndex(where: { $0.id == scene.id }),
                  project.scenes.indices.contains(from + offset) else { return }
            project.scenes.swapAt(from, from + offset)
        }
    }
}

struct Thumbnail: View {
    let take: Take
    @State private var image: UIImage?

    var body: some View {
        Color(.tertiarySystemFill)
            .overlay { if let image { Image(uiImage: image).resizable().scaledToFill() } }
            .frame(width: 64, height: 96)
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .accessibilityHidden(true)
            .task(id: take.id) {
                image = nil
                let maker = AVAssetImageGenerator(asset: AVURLAsset(url: take.url))
                maker.appliesPreferredTrackTransform = true
                maker.maximumSize = CGSize(width: 400, height: 400)
                let time = CMTime(seconds: min(take.duration / 2, take.keep.start + 0.5), preferredTimescale: 600)
                if let frame = try? await maker.image(at: time).image { image = UIImage(cgImage: frame) }
            }
    }
}

/// The sound of a take, with a handle at each end of the part to keep.
struct TrimBar: View {
    let take: Take
    let showPauses: Bool
    let onChange: (Span) -> Void
    @State private var grabbed: Span?

    private let shortest = 0.3
    private let handle = 14.0

    var body: some View {
        VStack(spacing: 6) {
            GeometryReader { geo in
                let width = max(1, geo.size.width - handle * 2)
                let scale = width / max(take.duration, 0.01)
                let left = handle + take.keep.start * scale
                let right = handle + take.keep.end * scale
                ZStack(alignment: .leading) {
                    bars.padding(.horizontal, handle)
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(Color.primary, lineWidth: 2)
                        .frame(width: max(0, right - left) + handle * 2)
                        .offset(x: left - handle)
                    grip.offset(x: left - handle)
                        .gesture(drag(scale) { span, shift in
                            Span(start: min(max(0, span.start + shift), span.end - shortest), end: span.end)
                        })
                    grip.offset(x: right)
                        .gesture(drag(scale) { span, shift in
                            Span(start: span.start, end: max(min(take.duration, span.end + shift), span.start + shortest))
                        })
                }
            }
            .frame(height: 54)
            HStack {
                nudge("Start", take.keep.start) { change($0, 0) }
                Spacer()
                nudge("End", take.keep.end) { change(0, $0) }
            }
        }
        .disabled(take.duration <= shortest)
    }

    private var bars: some View {
        let shape = take.waveform.isEmpty ? [Float](repeating: 0.15, count: 70) : take.waveform
        return Canvas { context, size in
            let slot = size.width / Double(shape.count)
            for (index, value) in shape.enumerated() {
                let time = (Double(index) + 0.5) / Double(shape.count) * take.duration
                let cut = time < take.keep.start || time > take.keep.end
                    || (showPauses && take.pauses.contains { time > $0.start && time < $0.end })
                let height = max(3, size.height * 0.75 * Double(value))
                let bar = CGRect(x: Double(index) * slot + slot * 0.2, y: (size.height - height) / 2, width: slot * 0.6, height: height)
                context.fill(Path(roundedRect: bar, cornerRadius: 1), with: .color(.primary.opacity(cut ? 0.18 : 0.75)))
            }
        }
        .accessibilityHidden(true)
    }

    private var grip: some View {
        RoundedRectangle(cornerRadius: 6)
            .fill(Color.primary)
            .overlay(Capsule().fill(Color(.systemBackground)).frame(width: 3, height: 18))
            .frame(width: handle)
            // Easier to grab than it looks.
            .contentShape(Rectangle().inset(by: -14))
            .accessibilityHidden(true)
    }

    private func drag(_ scale: Double, _ apply: @escaping (Span, Double) -> Span) -> some Gesture {
        DragGesture(minimumDistance: 1, coordinateSpace: .global)
            .onChanged { value in
                let from = grabbed ?? take.keep
                if grabbed == nil { grabbed = from }
                onChange(apply(from, value.translation.width / scale))
            }
            .onEnded { _ in grabbed = nil }
    }

    private func change(_ start: Double, _ end: Double) {
        var keep = take.keep
        keep.start = max(0, min(keep.start + start, keep.end - shortest))
        keep.end = min(take.duration, max(keep.end + end, keep.start + shortest))
        onChange(keep)
    }

    private func nudge(_ name: String, _ value: Double, _ act: @escaping (Double) -> Void) -> some View {
        HStack(spacing: 2) {
            Button { act(-0.1) } label: { Image(systemName: "minus").frame(width: 36, height: 36) }
                .accessibilityLabel("\(name) earlier")
            Text("\(name) \(value.seconds)").font(.footnote.monospacedDigit())
            Button { act(0.1) } label: { Image(systemName: "plus").frame(width: 36, height: 36) }
                .accessibilityLabel("\(name) later")
        }
        .buttonStyle(.plain)
    }
}
