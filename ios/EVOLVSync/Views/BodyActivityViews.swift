import SwiftUI
import Charts
import EVOLVSyncKit

// MARK: - Body

struct BodyView: View {
    @Environment(DataStore.self) private var store
    @State private var weightSheet: WeightEditorTarget?
    @State private var measurementSheet: MeasurementTarget?

    var body: some View {
        CoreScreen(call: "screen.body", args: ["date": Day.today], key: Day.today) { (b: BodyScreen) in
            List {
                Section {
                    HStack {
                        StatTile(label: "Latest", value: Fmt.n(b.latest?.weightKg, 1, unit: "kg"), caption: b.latest.map { Day.relative($0.date) })
                        StatTile(label: "7-day avg", value: Fmt.n(b.movingAverage.last?.average, 1, unit: "kg"))
                        StatTile(label: "Trend", value: b.trend.map { Fmt.n($0.kgPerWeek, 2, unit: "kg/wk", signed: true) } ?? "—")
                    }
                    if b.daily.count >= 2 {
                        Chart {
                            ForEach(b.daily.suffix(90), id: \.date) { p in
                                PointMark(x: .value("Day", Day.date(p.date)), y: .value("kg", p.weightKg)).foregroundStyle(Theme.body.opacity(0.5)).symbolSize(14)
                            }
                            ForEach(b.movingAverage.suffix(90), id: \.date) { p in
                                LineMark(x: .value("Day", Day.date(p.date)), y: .value("kg", p.average)).foregroundStyle(Theme.body)
                            }
                            if let t = b.targetWeightKg {
                                RuleMark(y: .value("Target", t)).foregroundStyle(Theme.good.opacity(0.7)).lineStyle(StrokeStyle(dash: [4, 4]))
                            }
                        }
                        .chartYScale(domain: .automatic(includesZero: false))
                        .frame(height: 180)
                        Text("Dots are daily weigh-ins; the line is the 7-day average\(b.targetWeightKg != nil ? "; dashed is your target" : "").").font(.caption).foregroundStyle(Theme.faint)
                    }
                    HStack {
                        StatTile(label: "BMI", value: Fmt.n(b.bmi, 1), caption: b.bmiCategory.map { "WHO: \($0.who) · Asian-Indian: \($0.asianIndian)" } ?? (b.heightCm == nil ? "Add your height in Profile" : nil))
                        if let c = b.weekChange { StatTile(label: "Week vs last", value: Fmt.n(c.change, 2, unit: "kg", signed: true)) }
                        if let f = b.first, let l = b.latest { StatTile(label: "Since \(Day.format(f.date, "d MMM yy"))", value: Fmt.n(l.weightKg - f.weightKg, 1, unit: "kg", signed: true)) }
                    }
                } header: { Text("Weight") }
                .evolvRow()

                Section {
                    if b.weights.isEmpty { Text("No weigh-ins yet.").foregroundStyle(Theme.muted) }
                    ForEach(b.weights.prefix(60)) { w in
                        Button { if w.readOnly != true { weightSheet = .edit(w) } } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(Day.format(w.date, "EEE, d MMM yyyy")).font(.subheadline).foregroundStyle(Theme.text)
                                    Text([w.time.map(Day.time12), w.note].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.faint)
                                }
                                Spacer()
                                if w.source != "manual" { SourceBadge(source: w.source) }
                                Text(Fmt.n(w.weightKg, 1, unit: "kg")).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.text)
                            }
                        }
                        .swipeActions {
                            if w.readOnly != true {
                                Button(role: .destructive) { Task { await store.save("weight.delete", ["id": w.id], success: "Weigh-in deleted") } } label: { Label("Delete", systemImage: "trash") }
                            }
                        }
                    }
                } header: { Text("Weigh-ins") } footer: {
                    Text("Apple Health weigh-ins appear on days without an EVOLV entry and are read-only here.")
                }
                .evolvRow()

                Section {
                    ForEach(b.measurementChanges.filter { $0.count > 0 }) { c in
                        HStack {
                            Text(c.key.title).foregroundStyle(Theme.text)
                            Spacer()
                            Text(Fmt.n(c.latest?.value, 1, unit: c.key.unit)).monospacedDigit().foregroundStyle(Theme.text)
                            if let ch = c.change, c.count > 1 {
                                Text(Fmt.n(ch, 1, signed: true)).font(.caption.monospacedDigit()).foregroundStyle(Theme.muted).frame(width: 52, alignment: .trailing)
                            }
                        }
                        .font(.subheadline)
                    }
                    if let w = b.targetWaistCm { LabeledContent("Waist target", value: Fmt.n(w, 1, unit: "cm")) }
                    ForEach(b.measurements.prefix(30)) { m in
                        Button { if m.readOnly != true { measurementSheet = .edit(m) } } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(Day.format(m.date, "EEE, d MMM yyyy")).font(.subheadline).foregroundStyle(Theme.text)
                                Text(MeasurementKey.allCases.compactMap { k in m[k].map { "\(k.title) \(Fmt.n($0, 1))\(k.unit)" } }.joined(separator: " · "))
                                    .font(.caption).foregroundStyle(Theme.muted)
                            }
                        }
                        .swipeActions {
                            if m.readOnly != true {
                                Button(role: .destructive) { Task { await store.save("measurement.delete", ["id": m.id], success: "Measurement deleted") } } label: { Label("Delete", systemImage: "trash") }
                            }
                        }
                    }
                    if b.measurements.isEmpty { Text("No measurements yet.").foregroundStyle(Theme.muted) }
                } header: { Text("Measurements") }
                .evolvRow()
            }
            .evolvList()
            .refreshable { store.refresh() }
        }
        .navigationTitle("Body")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button { weightSheet = .new(date: Day.today) } label: { Label("Weigh-in", systemImage: "scalemass") }
                    Button { measurementSheet = .new } label: { Label("Measurements", systemImage: "ruler") }
                } label: { Image(systemName: "plus.circle.fill").font(.title3) }
            }
        }
        .sheet(item: $weightSheet) { WeightEditorView(target: $0) }
        .sheet(item: $measurementSheet) { MeasurementEditorView(target: $0) }
    }
}

enum WeightEditorTarget: Identifiable {
    case new(date: String)
    case edit(WeightEntry)
    var id: String { if case .edit(let w) = self { return w.id } else { return "new" } }
}

struct WeightEditorView: View {
    let target: WeightEditorTarget
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var date = Day.today
    @State private var time: String? = Day.nowTime()
    @State private var weight = ""
    @State private var note = ""
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    NumberField(label: "Weight", text: $weight, unit: "kg")
                    DayPicker(label: "Date", date: $date)
                    TimeField(label: "Time", time: $time)
                    TextField("Note", text: $note)
                } footer: { Text("Weigh in at the same time each day (ideally on waking) for the cleanest trend.") }
                .evolvRow()
            }
            .evolvList()
            .navigationTitle(existing == nil ? "Weigh-in" : "Edit weigh-in")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } }.disabled((Fmt.parse(weight) ?? nil) == nil || store.saving) }
            }
            .onAppear {
                guard !loaded else { return }
                loaded = true
                switch target {
                case .new(let d):
                    date = d
                    if d != Day.today { time = nil }
                case .edit(let w):
                    date = w.date
                    time = w.time
                    weight = Fmt.input(w.weightKg)
                    note = w.note ?? ""
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    private var existing: WeightEntry? { if case .edit(let w) = target { return w } else { return nil } }

    private func save() async {
        guard let kg = Fmt.parse(weight) ?? nil else { return }
        if let w = existing {
            if await store.save("weight.update", ["id": w.id, "patch": ["date": date, "time": time as Any, "weightKg": kg, "note": note.nilIfBlank as Any], "expectUpdatedAt": w.updatedAt as Any], success: "Weigh-in saved") { dismiss() }
        } else {
            if await store.save("weight.add", ["date": date, "weightKg": kg, "note": note.nilIfBlank as Any, "time": time as Any], success: "Logged \(Fmt.n(kg, 1)) kg") { dismiss() }
        }
    }
}

enum MeasurementTarget: Identifiable {
    case new
    case edit(BodyMeasurement)
    var id: String { if case .edit(let m) = self { return m.id } else { return "new" } }
}

struct MeasurementEditorView: View {
    let target: MeasurementTarget
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var date = Day.today
    @State private var values: [MeasurementKey: String] = [:]
    @State private var note = ""
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    DayPicker(label: "Date", date: $date)
                    ForEach(MeasurementKey.allCases) { k in
                        NumberField(label: k.title, text: Binding(get: { values[k] ?? "" }, set: { values[k] = $0 }), unit: k.unit)
                    }
                    TextField("Note", text: $note)
                } footer: { Text("Fill in only what you measured. Measure at the same spot each time, relaxed, tape level.") }
                .evolvRow()
            }
            .evolvList()
            .navigationTitle("Measurements")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .disabled(!MeasurementKey.allCases.allSatisfy { Fmt.parse(values[$0] ?? "") != nil } || store.saving)
                }
            }
            .onAppear {
                guard !loaded else { return }
                loaded = true
                if case .edit(let m) = target {
                    date = m.date
                    note = m.note ?? ""
                    for k in MeasurementKey.allCases { values[k] = Fmt.input(m[k]) }
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    private func save() async {
        var input: [String: Any] = ["date": date, "note": note.nilIfBlank as Any]
        for k in MeasurementKey.allCases { input[k.rawValue] = (Fmt.parse(values[k] ?? "") ?? nil) as Any }
        if case .edit(let m) = target {
            if await store.save("measurement.update", ["id": m.id, "patch": input, "expectUpdatedAt": m.updatedAt as Any], success: "Measurements saved") { dismiss() }
        } else {
            if await store.save("measurement.add", ["input": input], success: "Measurements saved") { dismiss() }
        }
    }
}

// MARK: - Activity

struct ActivityView: View {
    @Environment(DataStore.self) private var store
    @State private var days = 30
    @State private var editing: String?

    var body: some View {
        @Bindable var store = store
        CoreScreen(call: "screen.activity", args: ["date": store.selectedDate, "days": days], key: "\(store.selectedDate)-\(days)") { (a: ActivityScreen) in
            Screen {
                DateSwitcher(date: $store.selectedDate)
                ActivityCard(activity: a.today, goals: a.series.last?.goals, edit: { editing = a.date })
                if a.energy.active != nil || a.energy.basal != nil {
                    Card {
                        CardHeader(title: "Energy burned", subtitle: "Apple Health")
                        HStack {
                            StatTile(label: "Active", value: Fmt.n(a.energy.active, unit: "kcal"))
                            StatTile(label: "Resting", value: Fmt.n(a.energy.basal, unit: "kcal"))
                            StatTile(label: "Total", value: Fmt.n(a.energy.total, unit: "kcal"))
                        }
                    }
                }
                Picker("Range", selection: $days) {
                    Text("7 days").tag(7)
                    Text("30 days").tag(30)
                    Text("90 days").tag(90)
                }
                .pickerStyle(.segmented)
                Card {
                    CardHeader(title: "Steps", subtitle: "\(a.summary.daysWithData) of \(a.summary.days) days have activity data")
                    Chart(a.series) { d in
                        BarMark(x: .value("Day", Day.date(d.date), unit: .day), y: .value("Steps", d.entry?.steps ?? 0))
                            .foregroundStyle(goalMet(d.entry?.steps, d.goals.steps) ? Theme.good : Theme.stand)
                    }
                    .frame(height: 160)
                    HStack {
                        StatTile(label: "Avg steps", value: Fmt.n(a.summary.avgSteps))
                        StatTile(label: "Avg move", value: Fmt.n(a.summary.avgMove, unit: "kcal"))
                        StatTile(label: "Distance", value: Fmt.n(a.summary.totalDistanceKm, 1, unit: "km"))
                    }
                }
                Card {
                    CardHeader(title: "Goals met")
                    metRow("Move", a.summary.moveGoalMet, Theme.move)
                    metRow("Exercise", a.summary.exerciseGoalMet, Theme.exercise)
                    metRow("Stand", a.summary.standGoalMet, Theme.stand)
                    metRow("Steps", a.summary.stepGoalMet, Theme.accent)
                }
                if !a.sessions.isEmpty {
                    Card {
                        CardHeader(title: "Workouts on this day")
                        ForEach(a.sessions) { s in NavigationLink { WorkoutDetailView(session: s) } label: { SessionRow(session: s) } }
                    }
                }
                if !a.appleHealthConnected { AppleHealthPrompt() }
            }
            .refreshable { store.refresh() }
        }
        .navigationTitle("Activity")
        .inlineNavigationTitle()
        .sheet(item: Binding(get: { editing.map { IdentifiedString(id: $0) } }, set: { editing = $0?.id })) { ActivityEditorView(date: $0.id) }
    }

    private func goalMet(_ v: Double?, _ g: Double?) -> Bool { if let v, let g, g > 0 { return v >= g } else { return false } }

    private func metRow(_ label: String, _ m: MetCount, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(label).font(.subheadline).foregroundStyle(Theme.text)
                Spacer()
                Text(m.of > 0 ? "\(m.met) of \(m.of) days" : "No goal data").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
            }
            ProgressBar(ratio: m.of > 0 ? Double(m.met) / Double(m.of) : nil, color: color, height: 6)
        }
    }
}

struct IdentifiedString: Identifiable { let id: String }

/// The day's activity record (manual entry or correction of an imported one).
struct ActivityEditorView: View {
    let date: String
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var stored: ActivityStored?
    @State private var health: ActivityRecord?
    @State private var fields: [String: String] = [:]
    @State private var notes = ""
    @State private var loaded = false

    static let rows: [(String, String, String, Bool)] = [
        ("moveCalories", "Move", "kcal", false), ("moveGoal", "Move goal", "kcal", false),
        ("exerciseMinutes", "Exercise", "min", false), ("exerciseGoal", "Exercise goal", "min", false),
        ("standHours", "Stand", "h", false), ("standGoal", "Stand goal", "h", false),
        ("steps", "Steps", "", false), ("distanceKm", "Distance", "km", true),
    ]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(Self.rows, id: \.0) { r in
                        NumberField(label: r.1, text: Binding(get: { fields[r.0] ?? "" }, set: { fields[r.0] = $0 }), unit: r.2.isEmpty ? nil : r.2, decimals: r.3)
                    }
                    TextField("Notes", text: $notes, axis: .vertical)
                } header: { Text(Day.format(date, "EEEE, d MMM yyyy")) } footer: {
                    Text(health?.healthFields?.isEmpty == false
                         ? "Apple Health supplies \(health!.healthFields!.joined(separator: ", ")) for this day. A value entered here takes precedence for that field."
                         : "Values from Apple Watch screenshots or your rings. Leave blank what you don't know.")
                }
                .evolvRow()
                if let s = stored {
                    Section {
                        Button("Delete this day's activity record", role: .destructive) {
                            Task { if await store.save("activity.delete", ["id": s.id], success: "Activity record deleted") { dismiss() } }
                        }
                    }
                    .evolvRow()
                }
            }
            .evolvList()
            .navigationTitle("Activity")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }.disabled(!fields.values.allSatisfy { Fmt.parse($0) != nil } || store.saving)
                }
            }
            .task {
                guard !loaded else { return }
                loaded = true
                if let a: ActivityScreen = try? await store.load("screen.activity", ["date": date, "days": 1]) {
                    stored = a.stored
                    health = a.today
                    if let s = a.stored {
                        let m = Mirror(reflecting: s)
                        for c in m.children { if let l = c.label, let v = c.value as? Double? { fields[l] = Fmt.input(v) } }
                        notes = s.notes ?? ""
                    }
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    private func save() async {
        var input: [String: Any] = ["notes": notes.nilIfBlank as Any]
        for r in Self.rows { input[r.0] = (Fmt.parse(fields[r.0] ?? "") ?? nil) as Any }
        if await store.save("activity.save", ["date": date, "input": input, "expectUpdatedAt": stored?.updatedAt as Any], success: "Activity saved") { dismiss() }
    }
}
