import SwiftUI
import EVOLVSyncKit

/// EVOLV's design tokens (src/app/globals.css, dark theme): near-black
/// charcoal surfaces, one electric-lime accent, status always paired with an
/// icon and words, never colour alone.
enum Theme {
    static let bg = Color(hex: 0x0B0C0B)
    static let surface = Color(hex: 0x121413)
    static let surface2 = Color(hex: 0x181A19)
    static let surface3 = Color(hex: 0x202321)
    static let line = Color(hex: 0x242826)
    static let text = Color(hex: 0xECEEE6)
    static let muted = Color(hex: 0xA0A79C)
    static let faint = Color(hex: 0x737A71)
    static let accent = Color(hex: 0xC5F05A)
    static let accentInk = Color(hex: 0x141A05)
    static let good = Color(hex: 0x8CC63F)
    static let warn = Color(hex: 0xE0A526)
    static let bad = Color(hex: 0xEF7A69)
    static let radius: CGFloat = 16

    // Data colours (src/app/globals.css, dark theme). Always paired with a label.
    static let calories = Color(hex: 0xE6E2D5)
    static let protein = Color(hex: 0x6A9F22)
    static let carbs = Color(hex: 0x338CED)
    static let fat = Color(hex: 0xE24D8B)
    static let fiber = Color(hex: 0xCA9310)
    static let move = Color(hex: 0xE24D8B)
    static let exercise = Color(hex: 0x6A9F22)
    static let stand = Color(hex: 0x26B0CC)
    static let body = Color(hex: 0x9887EF)
    static let strength = Color(hex: 0xE76624)
    static let grid = Color(hex: 0x1D201E)

    static func color(for n: Nutrient) -> Color {
        switch n {
        case .calories: return calories
        case .protein: return protein
        case .carbs: return carbs
        case .fat: return fat
        case .fiber: return fiber
        }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

/// The EVOLV mark: a lime tile with a V of rising strata (src/components/layout/brand.tsx).
struct EvolvMark: View {
    var size: CGFloat = 44

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 9 / 32, style: .continuous).fill(Theme.accent)
            Canvas { ctx, sz in
                let s = sz.width / 32
                var v = Path()
                v.move(to: CGPoint(x: 8.5 * s, y: 9.5 * s))
                v.addLine(to: CGPoint(x: 16 * s, y: 23 * s))
                v.addLine(to: CGPoint(x: 23.5 * s, y: 9.5 * s))
                ctx.stroke(v, with: .color(Theme.accentInk), style: StrokeStyle(lineWidth: 3 * s, lineCap: .round, lineJoin: .round))
                var bar = Path()
                bar.move(to: CGPoint(x: 12.6 * s, y: 9.5 * s))
                bar.addLine(to: CGPoint(x: 19.4 * s, y: 9.5 * s))
                ctx.stroke(bar, with: .color(Theme.accentInk.opacity(0.45)), style: StrokeStyle(lineWidth: 3 * s, lineCap: .round))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct Card<Content: View>: View {
    var padding: CGFloat = 16
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) { content }
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).stroke(Theme.line, lineWidth: 1))
    }
}

struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Theme.accentInk)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(Theme.accent.opacity(enabled ? (configuration.isPressed ? 0.85 : 1) : 0.4), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Theme.text)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Theme.surface3.opacity(configuration.isPressed ? 0.7 : 1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// Status chip: icon + words (+ colour), never colour alone.
struct StatusPill: View {
    let text: String
    let symbol: String
    let color: Color

    var body: some View {
        Label(text, systemImage: symbol)
            .font(.caption.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(color.opacity(0.14), in: Capsule())
    }
}

struct SectionTitle: View {
    let text: String
    var body: some View {
        Text(text.uppercased())
            .font(.caption.weight(.semibold))
            .tracking(0.8)
            .foregroundStyle(Theme.faint)
    }
}

struct Bullet: View {
    let symbol: String
    let title: String
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.body.weight(.semibold))
                .foregroundStyle(Theme.accent)
                .frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                Text(text).font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

extension SyncOutcome {
    var symbol: String {
        switch self {
        case .completed: return "checkmark.circle.fill"
        case .completedWithWarnings, .deviceLocked: return "exclamationmark.triangle.fill"
        case .noNewData: return "checkmark.circle"
        case .failed, .healthUnavailable: return "xmark.octagon.fill"
        case .authenticationRequired: return "person.crop.circle.badge.exclamationmark"
        case .notConnected, .disconnectedRemotely: return "link.badge.plus"
        case .offline: return "wifi.slash"
        }
    }

    var color: Color {
        switch self {
        case .completed, .noNewData: return Theme.good
        case .completedWithWarnings, .offline, .deviceLocked, .notConnected: return Theme.warn
        case .failed, .authenticationRequired, .disconnectedRemotely, .healthUnavailable: return Theme.bad
        }
    }
}

extension SyncTrigger {
    var title: String {
        switch self {
        case .manual: return "Sync Now"
        case .background: return "Background"
        case .foreground: return "On opening"
        case .initial: return "First import"
        case .backfill: return "History import"
        case .retry: return "Automatic retry"
        }
    }
}

enum Format {
    static func relative(_ date: Date?) -> String {
        guard let date else { return "Never" }
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .full
        return f.localizedString(for: date, relativeTo: Date())
    }

    static func absolute(_ date: Date?) -> String {
        guard let date else { return "—" }
        return date.formatted(date: .abbreviated, time: .shortened)
    }

    static func duration(_ seconds: TimeInterval) -> String {
        seconds < 1 ? "under 1 s" : seconds < 60 ? "\(Int(seconds.rounded())) s" : "\(Int(seconds / 60)) min \(Int(seconds.truncatingRemainder(dividingBy: 60))) s"
    }
}
