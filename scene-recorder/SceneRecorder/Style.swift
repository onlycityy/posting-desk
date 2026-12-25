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
            .foregroundStyle(filled ? ink : Color.primary)
            .background(filled ? AnyShapeStyle(Color.primary) : AnyShapeStyle(.thinMaterial), in: Capsule())
            .overlay(Capsule().stroke(Color.primary.opacity(filled ? 0 : 0.15)))
            .opacity(enabled ? (configuration.isPressed ? 0.6 : 1) : 0.35)
    }
}
