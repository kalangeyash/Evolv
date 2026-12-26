import SwiftUI
import EVOLVSyncKit

// MARK: - Days and numbers

/// EVOLV days are local calendar days, "yyyy-MM-dd", weeks starting Monday
/// (src/lib/utils/dates.ts).
enum Day {
    static var calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.firstWeekday = 2
        c.timeZone = .current
        return c
    }()

    private static let iso: DateFormatter = {
        let f = DateFormatter()
        f.calendar = calendar
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static var today: String { string(Date()) }
    static func string(_ d: Date) -> String { iso.string(from: d) }
    static func date(_ s: String) -> Date { iso.date(from: s) ?? Date() }
    static func shift(_ s: String, _ days: Int) -> String { string(calendar.date(byAdding: .day, value: days, to: date(s)) ?? date(s)) }
    static func shiftMonth(_ s: String, _ months: Int) -> String { string(calendar.date(byAdding: .month, value: months, to: date(s)) ?? date(s)) }

    static func format(_ s: String, _ pattern: String = "EEE, d MMM") -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_IN")
        f.dateFormat = pattern
        return f.string(from: date(s))
    }

    /// "Today", "Yesterday", "Tomorrow" or "Tue, 8 Dec".
    static func relative(_ s: String) -> String {
        switch s {
        case today: return "Today"
        case shift(today, -1): return "Yesterday"
        case shift(today, 1): return "Tomorrow"
        default: return format(s, date(s).formatted(.dateTime.year()) == Date().formatted(.dateTime.year()) ? "EEE, d MMM" : "d MMM yyyy")
        }
    }

    /// "HH:mm" → "8:30 am".
    static func time12(_ t: String?) -> String {
        guard let t, t.count >= 4 else { return "—" }
        let p = t.split(separator: ":").compactMap { Int($0) }
        guard p.count >= 2 else { return t }
        let hh = p[0] % 12 == 0 ? 12 : p[0] % 12
        return "\(hh):\(String(format: "%02d", p[1])) \(p[0] >= 12 ? "pm" : "am")"
    }

    static func nowTime() -> String {
        let c = calendar.dateComponents([.hour, .minute], from: Date())
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }

    /// ISO instant ("2026-12-08T10:00:00.000Z") → local "8 Dec, 3:30 pm".
    static func instant(_ s: String?) -> String {
        guard let s else { return "—" }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let d = f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
        return d?.formatted(date: .abbreviated, time: .shortened) ?? s
    }
}

/// Missing values render as an em dash, never 0 (src/lib/utils/format.ts).
enum Fmt {
    private static let int: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "en_IN")
        f.numberStyle = .decimal
        f.maximumFractionDigits = 0
        return f
    }()

    private static let one: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "en_IN")
        f.numberStyle = .decimal
        f.maximumFractionDigits = 1
        return f
    }()

    static func n(_ v: Double?, _ decimals: Int = 0, unit: String? = nil, signed: Bool = false) -> String {
        guard let v, v.isFinite else { return "—" }
        let base = (decimals == 0 ? int : one).string(from: NSNumber(value: decimals == 0 ? v.rounded() : v)) ?? "\(v)"
        let s = (signed && v > 0 ? "+" : "") + base
        return unit.map { "\(s) \($0)" } ?? s
    }

    static func nutrient(_ v: Double?, _ n: Nutrient) -> String { self.n(v, n == .calories ? 0 : 1, unit: n.unit) }

    static func minutes(_ m: Double?) -> String {
        guard let m, m.isFinite else { return "—" }
        let total = Int(m.rounded())
        return total >= 60 ? "\(total / 60)h \(total % 60)m" : "\(total)m"
    }

    /// Text field → number (nil when blank; rejects garbage).
    static func parse(_ s: String) -> Double?? {
        let t = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "")
        if t.isEmpty { return .some(nil) }
        guard let v = Double(t), v.isFinite else { return nil }
        return .some(v)
    }

    static func input(_ v: Double?) -> String {
        guard let v else { return "" }
        return v == v.rounded() ? String(Int(v)) : String(v)
    }
}

// MARK: - Loading a screen

/// Loads a screen model from EVOLV Core, reloads it after any save (the
/// store's revision) and on pull-to-refresh, and shows loading and error
/// states. `nil` from the loader never reaches the content.
struct CoreScreen<T: Decodable & Sendable, Content: View>: View {
    @Environment(DataStore.self) private var store
    let call: String
    var args: [String: Any] = [:]
    /// Changes when the arguments change (dates, ranges).
    var key: String = ""
    @ViewBuilder var content: (T) -> Content

    @State private var value: T?
    @State private var error: String?
    /// The arguments `value` was loaded for; while they differ, the old
    /// content stays dimmed instead of flashing a spinner.
    @State private var loadedKey: String?

    var body: some View {
        Group {
            if let value {
                content(value)
                    .opacity(loadedKey == key ? 1 : 0.55)
                    .animation(.easeOut(duration: 0.15), value: loadedKey == key)
            } else if let error {
                ErrorState(message: error) { Task { await load() } }
            } else {
                LoadingState()
            }
        }
        .task(id: "\(call)|\(key)|\(store.revision)") { await load() }
    }

    private func load() async {
        do {
            let v: T = try await store.load(call, args)
            value = v
            loadedKey = key
            error = nil
        } catch is CancellationError {
        } catch {
            if value == nil { self.error = error.localizedDescription } else {
                loadedKey = key
                store.show(.error, error.localizedDescription)
            }
        }
    }
}

struct LoadingState: View {
    var label = "Loading"
    var body: some View {
        VStack(spacing: 10) {
            ProgressView().tint(Theme.accent)
            Text(label).font(.footnote).foregroundStyle(Theme.faint)
        }
        .frame(maxWidth: .infinity, minHeight: 240)
    }
}

struct ErrorState: View {
    let message: String
    var retry: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "exclamationmark.triangle").font(.title).foregroundStyle(Theme.warn)
            Text(message).font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
            Button("Try again", action: retry).buttonStyle(SecondaryButtonStyle()).frame(maxWidth: 200)
        }
        .padding(32)
        .frame(maxWidth: .infinity, minHeight: 240)
    }
}

struct EmptyState: View {
    let symbol: String
    let title: String
    var text: String? = nil

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: symbol).font(.title2).foregroundStyle(Theme.faint)
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
            if let text { Text(text).font(.footnote).foregroundStyle(Theme.muted).multilineTextAlignment(.center) }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 20)
    }
}

// MARK: - Layout

/// A scrolling screen on EVOLV's background.
struct Screen<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) { content }
                .padding(16)
                .padding(.bottom, 24)
        }
        .background(Theme.bg.ignoresSafeArea())
    }
}

struct CardHeader: View {
    let title: String
    var subtitle: String? = nil
    var trailing: AnyView? = nil

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline).foregroundStyle(Theme.text)
                if let subtitle { Text(subtitle).font(.caption).foregroundStyle(Theme.muted) }
            }
            Spacer()
            if let trailing { trailing }
        }
    }
}

/// Label above a large number, with an optional caption.
struct StatTile: View {
    let label: String
    let value: String
    var caption: String? = nil
    var color: Color = Theme.text

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.7)
            if let caption { Text(caption).font(.caption2).foregroundStyle(Theme.faint).lineLimit(2) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Where a value came from, in words (provenance badges on the website).
struct SourceBadge: View {
    let source: String
    var corrected = false

    var body: some View {
        let (text, symbol, color): (String, String, Color) = {
            if corrected { return ("Corrected", "pencil", Theme.warn) }
            switch source {
            case "import": return ("Imported", "doc.text", Theme.muted)
            case "apple_health": return ("Apple Health", "heart.fill", Theme.move)
            case "backup": return ("Restored", "arrow.counterclockwise", Theme.muted)
            case "profile": return ("Profile", "person", Theme.muted)
            default: return ("Manual", "hand.point.up", Theme.muted)
            }
        }()
        Label(text, systemImage: symbol)
            .font(.caption2.weight(.medium))
            .foregroundStyle(color)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(color.opacity(0.12), in: Capsule())
    }
}

// MARK: - Progress

struct ProgressBar: View {
    let ratio: Double?
    var color: Color = Theme.accent
    var height: CGFloat = 8

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.surface3)
                Capsule().fill(color).frame(width: geo.size.width * min(max(ratio ?? 0, 0), 1))
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}

/// One nutrient against its target: consumed / target, state in words.
struct NutrientRow: View {
    let progress: NutrientProgress

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(progress.key.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                Spacer()
                Text("\(Fmt.n(progress.consumed, progress.key == .calories ? 0 : 1)) / \(Fmt.nutrient(progress.target, progress.key))")
                    .font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted)
            }
            ProgressBar(ratio: progress.ratio, color: Theme.color(for: progress.key))
            HStack {
                Text(stateText).font(.caption).foregroundStyle(stateColor)
                Spacer()
                if let r = progress.remaining, progress.consumed != nil {
                    Text(r >= 0 ? "\(Fmt.nutrient(r, progress.key)) left" : "\(Fmt.nutrient(-r, progress.key)) over")
                        .font(.caption.monospacedDigit()).foregroundStyle(Theme.faint)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var stateText: String {
        switch progress.state {
        case "within": return progress.key == .calories ? "Within target" : "Target met"
        case "above": return progress.key == .calories ? "Above target" : "Above target"
        case "below": return "Below target"
        default: return progress.consumed == nil ? "Not logged" : "No target"
        }
    }

    private var stateColor: Color {
        switch progress.state {
        case "within": return Theme.good
        case "above": return progress.key == .calories || progress.key == .fat ? Theme.warn : Theme.good
        case "below": return progress.key == .calories ? Theme.muted : Theme.warn
        default: return Theme.faint
        }
    }
}

/// Concentric activity rings (move, exercise, stand).
struct ActivityRings: View {
    let move: Double?
    let exercise: Double?
    let stand: Double?
    var size: CGFloat = 96

    var body: some View {
        ZStack {
            ring(move, Theme.move, 0)
            ring(exercise, Theme.exercise, 1)
            ring(stand, Theme.stand, 2)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private func ring(_ ratio: Double?, _ color: Color, _ i: Int) -> some View {
        let w = size * 0.11
        let inset = CGFloat(i) * (w + 3)
        return ZStack {
            Circle().stroke(color.opacity(0.18), lineWidth: w)
            Circle().trim(from: 0, to: min(ratio ?? 0, 1)).stroke(color, style: StrokeStyle(lineWidth: w, lineCap: .round)).rotationEffect(.degrees(-90))
        }
        .padding(inset + w / 2)
    }
}

/// A single large ring with a value in the middle.
struct ValueRing: View {
    let ratio: Double?
    let color: Color
    let value: String
    let caption: String
    var size: CGFloat = 132

    var body: some View {
        ZStack {
            Circle().stroke(Theme.surface3, lineWidth: 12)
            Circle().trim(from: 0, to: min(max(ratio ?? 0, 0), 1)).stroke(color, style: StrokeStyle(lineWidth: 12, lineCap: .round)).rotationEffect(.degrees(-90))
            if (ratio ?? 0) > 1 {
                Circle().trim(from: 0, to: min((ratio ?? 0) - 1, 1)).stroke(Theme.warn, style: StrokeStyle(lineWidth: 12, lineCap: .round)).rotationEffect(.degrees(-90))
            }
            VStack(spacing: 0) {
                Text(value).font(.title2.weight(.bold).monospacedDigit()).foregroundStyle(Theme.text).minimumScaleFactor(0.6).lineLimit(1)
                Text(caption).font(.caption2).foregroundStyle(Theme.muted)
            }
            .padding(18)
        }
        .frame(width: size, height: size)
    }
}

// MARK: - Inputs

/// Previous / next day with the date in words; tapping the date opens a picker.
struct DateSwitcher: View {
    @Binding var date: String
    @State private var picking = false

    var body: some View {
        HStack(spacing: 6) {
            Button { date = Day.shift(date, -1) } label: { Image(systemName: "chevron.left").frame(width: 36, height: 36) }
                .accessibilityLabel("Previous day")
            Button { picking = true } label: {
                VStack(spacing: 0) {
                    Text(Day.relative(date)).font(.headline).foregroundStyle(Theme.text)
                    if date == Day.today || date == Day.shift(Day.today, -1) {
                        Text(Day.format(date, "EEE, d MMM")).font(.caption2).foregroundStyle(Theme.faint)
                    }
                }
                .frame(maxWidth: .infinity)
            }
            .accessibilityLabel("Choose date, \(Day.format(date, "EEEE d MMMM yyyy"))")
            Button { date = Day.shift(date, 1) } label: { Image(systemName: "chevron.right").frame(width: 36, height: 36) }
                .accessibilityLabel("Next day")
            if date != Day.today {
                Button("Today") { date = Day.today }.font(.caption.weight(.semibold)).padding(.horizontal, 8)
            }
        }
        .foregroundStyle(Theme.accent)
        .padding(6)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.line, lineWidth: 1))
        .sheet(isPresented: $picking) {
            NavigationStack {
                DatePicker("Date", selection: Binding(get: { Day.date(date) }, set: { date = Day.string($0) }), displayedComponents: .date)
                    .datePickerStyle(.graphical)
                    .tint(Theme.accent)
                    .padding()
                    .navigationTitle("Go to date")
                    .inlineNavigationTitle()
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { picking = false } } }
                Spacer()
            }
            .presentationDetents([.medium, .large])
            .preferredColorScheme(.dark)
        }
    }
}

/// A labelled number field. Shows a hint when the text is not a number.
struct NumberField: View {
    let label: String
    @Binding var text: String
    var unit: String? = nil
    var decimals = true

    var body: some View {
        HStack {
            Text(label).foregroundStyle(Theme.text)
            Spacer()
            TextField("—", text: $text)
                .multilineTextAlignment(.trailing)
                .numericKeyboard(decimals: decimals)
                .frame(maxWidth: 120)
                .foregroundStyle(Fmt.parse(text) == nil ? Theme.bad : Theme.text)
            if let unit { Text(unit).foregroundStyle(Theme.faint).frame(minWidth: 28, alignment: .leading) }
        }
    }
}

/// An optional date ("yyyy-MM-dd") edited with a DatePicker.
struct DayPicker: View {
    let label: String
    @Binding var date: String

    var body: some View {
        DatePicker(label, selection: Binding(get: { Day.date(date) }, set: { date = Day.string($0) }), displayedComponents: .date)
            .tint(Theme.accent)
    }
}

/// An optional "HH:mm" edited with a time picker, with a switch to leave it blank.
struct TimeField: View {
    let label: String
    @Binding var time: String?

    var body: some View {
        Toggle(label, isOn: Binding(get: { time != nil }, set: { time = $0 ? Day.nowTime() : nil })).tint(Theme.accent)
        if let t = time {
            DatePicker("Time", selection: Binding(get: {
                let p = t.split(separator: ":").compactMap { Int($0) }
                return Day.calendar.date(bySettingHour: p.first ?? 0, minute: p.count > 1 ? p[1] : 0, second: 0, of: Date()) ?? Date()
            }, set: { d in
                let c = Day.calendar.dateComponents([.hour, .minute], from: d)
                time = String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
            }), displayedComponents: .hourAndMinute)
            .tint(Theme.accent)
        }
    }
}

extension View {
    /// EVOLV's list look: dark rows on the app background.
    func evolvList() -> some View {
        scrollContentBackground(.hidden).background(Theme.bg.ignoresSafeArea())
    }

    func evolvRow() -> some View { listRowBackground(Theme.surface) }
}

// MARK: - Toasts

struct Toast: Equatable, Identifiable {
    enum Kind { case success, error, info }
    let id = UUID()
    let kind: Kind
    let message: String
}

struct ToastView: View {
    let toast: Toast

    var body: some View {
        let (symbol, color): (String, Color) = {
            switch toast.kind {
            case .success: return ("checkmark.circle.fill", Theme.good)
            case .error: return ("exclamationmark.triangle.fill", Theme.bad)
            case .info: return ("info.circle.fill", Theme.accent)
            }
        }()
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol).foregroundStyle(color)
            Text(toast.message).font(.subheadline).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(14)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(color.opacity(0.4), lineWidth: 1))
        .shadow(color: .black.opacity(0.4), radius: 16, y: 8)
        .padding(.horizontal, 16)
        .accessibilityElement(children: .combine)
    }
}
