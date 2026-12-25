import SwiftUI

struct PillStyle: ButtonStyle {
    var filled: Bool
    var wide = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.colorScheme) private var scheme

    func makeBody(configuration: Configuration) -> some View {
        let ink: Color = scheme == .dark ? .black : .white
        configuration.label
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .padding(.horizontal, 18)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: wide ? 52 : 44)
            // `Color.primary` turns grey on top of a blurred bar, so the plain label color is used.
            .foregroundStyle(filled ? ink : Color(.label))
            .background(filled ? AnyShapeStyle(Color(.label)) : AnyShapeStyle(.thinMaterial), in: Capsule())
            .overlay(Capsule().stroke(Color.primary.opacity(filled ? 0 : 0.15)))
            .opacity(enabled ? (configuration.isPressed ? 0.6 : 1) : 0.35)
    }
}
