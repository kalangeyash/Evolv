import SwiftUI
import Charts
import EVOLVSyncKit

struct TrainingView: View {
    @Environment(DataStore.self) private var store
    @State private var tab = 0
    @State private var creating = false

    var body: some View {
        CoreScreen(call: "screen.training") { (t: TrainingScreen) in
            List {
                Section {
                    Picker("View", selection: $tab) {
                        Text("Sessions").tag(0)
                        Text("Records").tag(1)
                        Text("Summary").tag(2)
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
                if tab == 0, Exercise3DModel.shared.catalog != nil {
                    Section {
                        NavigationLink { ExerciseDemoLibraryView() } label: { Label { Text("Exercise guides in 3D").foregroundStyle(Theme.text) } icon: { Image(systemName: "cube.transparent").foregroundStyle(Theme.accent) } }
                    }
                    .evolvRow()
                }
                switch tab {
                case 0: sessions(t)
                case 1: records(t)
                default: summary(t)
                }
            }
            .evolvList()
            .refreshable { store.refresh() }
        }
        .navigationTitle("Training")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { creating = true } label: { Image(systemName: "plus.circle.fill").font(.title3) }
                    .accessibilityLabel("Log a workout")
            }
            ToolbarItem(placement: .secondaryAction) {
                NavigationLink { ExerciseLibraryView() } label: { Label("Exercise library", systemImage: "books.vertical") }
            }
        }
        .sheet(isPresented: $creating) { WorkoutEditorView(session: nil, date: store.selectedDate) }
    }

    @ViewBuilder
    private func sessions(_ t: TrainingScreen) -> some View {
        if t.sessions.isEmpty {
            Section { EmptyState(symbol: "dumbbell", title: "No workouts yet", text: "Log one with +, import a report, or connect Apple Health.") }.evolvRow()
        }
        let byMonth = Dictionary(grouping: t.sessions) { String($0.date.prefix(7)) }
        ForEach(byMonth.keys.sorted(by: >), id: \.self) { month in
            Section(Day.format(month + "-01", "MMMM yyyy")) {
                ForEach(byMonth[month] ?? []) { s in
                    NavigationLink { WorkoutDetailView(session: s) } label: { SessionRow(session: s, showDate: true) }
                }
            }
            .evolvRow()
        }
    }

    @ViewBuilder
    private func records(_ t: TrainingScreen) -> some View {
        Section {
            if t.records.isEmpty { EmptyState(symbol: "trophy", title: "No strength sets yet", text: "Records appear once you log sets with weight and reps.") }
            ForEach(t.records) { r in
                NavigationLink { ExerciseProgressView(record: r, formula: t.e1rmFormula) } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(r.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                        HStack(spacing: 14) {
                            if let m = r.maxWeight { Text("Top \(Fmt.n(m.weightKg, 1)) kg × \(m.reps.map(String.init) ?? "—")").font(.caption.monospacedDigit()).foregroundStyle(Theme.strength) }
                            if let e = r.bestE1RM { Text("e1RM \(Fmt.n(e.value, 1)) kg").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted) }
                            Text("\(r.sessions) session\(r.sessions == 1 ? "" : "s")").font(.caption).foregroundStyle(Theme.faint)
                        }
                    }
                }
            }
        } header: { Text("Personal records") } footer: { Text(t.e1rmFormula) }
        .evolvRow()
    }

    @ViewBuilder
    private func summary(_ t: TrainingScreen) -> some View {
        Section("Sessions per week") {
            if t.weekly.isEmpty { Text("No sessions yet.").foregroundStyle(Theme.muted) } else {
                Chart(t.weekly) { w in
                    BarMark(x: .value("Week", Day.date(w.week), unit: .weekOfYear), y: .value("Sessions", w.sessions)).foregroundStyle(Theme.strength)
                }
                .frame(height: 160)
            }
        }
        .evolvRow()
        Section("Sets by muscle group") {
            if t.muscleGroups.isEmpty { Text("No sets logged yet.").foregroundStyle(Theme.muted) }
            let maxSets = t.muscleGroups.map(\.sets).max() ?? 1
            ForEach(t.muscleGroups) { g in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(g.group).font(.subheadline).foregroundStyle(Theme.text)
                        Spacer()
                        Text("\(g.sets) sets").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                    }
                    ProgressBar(ratio: Double(g.sets) / Double(max(maxSets, 1)), color: Theme.strength, height: 6)
                }
            }
        }
        .evolvRow()
    }
}

struct SessionRow: View {
    let session: WorkoutSession
    var showDate = false

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: session.type.symbol).foregroundStyle(session.source == "apple_health" ? Theme.move : Theme.strength).frame(width: 28)
            VStack(alignment: .leading, spacing: 3) {
                Text(session.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                Text([showDate ? Day.format(session.date, "EEE d MMM") : nil, session.startTime.map(Day.time12), session.durationMin.map(Fmt.minutes), session.setCount.flatMap { $0 > 0 ? "\($0) sets" : nil }, session.volumeKg.map { "\(Fmt.n($0)) kg volume" }, session.calories.map { "\(Fmt.n($0)) kcal" }].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(Theme.muted)
                if session.source == "apple_health" || session.appleHealth != nil {
                    Label(session.source == "apple_health" ? "Apple Health" : "Matched with Apple Health", systemImage: "heart.fill").font(.caption2).foregroundStyle(Theme.move)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct WorkoutDetailView: View {
    let session: WorkoutSession
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var editing = false
    @State private var confirmDelete = false

    var body: some View {
        List {
            Section {
                LabeledContent("Date", value: Day.format(session.date, "EEE, d MMM yyyy"))
                if let t = session.startTime { LabeledContent("Start", value: Day.time12(t)) }
                LabeledContent("Type", value: session.type.title)
                if let d = session.durationMin { LabeledContent("Duration", value: Fmt.minutes(d)) }
                if let d = session.distanceKm { LabeledContent("Distance", value: Fmt.n(d, 1, unit: "km")) }
                if let c = session.calories { LabeledContent("Calories", value: Fmt.n(c, unit: "kcal")) }
                if let h = session.avgHeartRate { LabeledContent("Average heart rate", value: Fmt.n(h, unit: "bpm")) }
                if let v = session.volumeKg { LabeledContent("Volume", value: Fmt.n(v, unit: "kg")) }
                HStack { Text("Source"); Spacer(); SourceBadge(source: session.source) }
            }
            .evolvRow()
            if let h = session.appleHealth {
                Section("Apple Watch recorded") {
                    if let d = h.durationMin { LabeledContent("Duration", value: Fmt.minutes(d)) }
                    if let c = h.calories { LabeledContent("Active energy", value: Fmt.n(c, unit: "kcal")) }
                    if let hr = h.avgHeartRate { LabeledContent("Average heart rate", value: Fmt.n(hr, unit: "bpm")) }
                    if let s = h.sourceName { LabeledContent("Recorded by", value: s) }
                }
                .evolvRow()
            }
            let demos = session.exercises.compactMap { Exercise3DModel.shared.catalog?.resolve(name: $0.name) }
            if !demos.isEmpty, Exercise3DModel.isSupported {
                Section { ExerciseDownloadButton(label: session.name, list: Array(Set(demos))) }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            ForEach(session.exercises) { ex in
                Section {
                    ForEach(ex.sets) { s in
                        HStack {
                            Text("Set \(s.setNumber)").foregroundStyle(Theme.muted)
                            Spacer()
                            Text("\(Fmt.n(s.weightKg, 1)) kg × \(s.reps.map(String.init) ?? "—")").monospacedDigit().foregroundStyle(Theme.text)
                        }
                        .font(.subheadline)
                    }
                    if let n = ex.notes { Text(n).font(.caption).foregroundStyle(Theme.muted) }
                } header: {
                    HStack {
                        Text([ex.name, ex.muscleGroup].compactMap { $0 }.joined(separator: " · "))
                        Spacer()
                        ExerciseDemoButton(name: ex.name)
                    }
                }
                .evolvRow()
            }
            if let n = session.notes {
                Section("Notes") { Text(n).font(.subheadline).foregroundStyle(Theme.text) }.evolvRow()
            }
            if session.source != "apple_health" {
                Section {
                    Button("Delete workout", role: .destructive) { confirmDelete = true }
                }
                .evolvRow()
            } else {
                Section { Text("Apple Health workouts are read-only in EVOLV. Log it here with sets and it is shown once, with the watch data attached.").font(.footnote).foregroundStyle(Theme.muted) }.evolvRow()
            }
        }
        .evolvList()
        .navigationTitle(session.name)
        .inlineNavigationTitle()
        .toolbar {
            if session.source != "apple_health" {
                ToolbarItem(placement: .primaryAction) { Button("Edit") { editing = true } }
            }
        }
        .sheet(isPresented: $editing) { WorkoutEditorView(session: session, date: session.date, onSaved: { dismiss() }) }
        .confirmationDialog("Delete this workout?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task { if await store.save("workout.delete", ["id": session.id], success: "Workout deleted") { dismiss() } }
            }
        }
    }
}

// MARK: - Editor

struct SetDraft: Identifiable, Equatable {
    let id = UUID()
    var reps = ""
    var weight = ""
}

struct ExerciseDraft: Identifiable, Equatable {
    let id = UUID()
    var exerciseId: String?
    var name = ""
    var muscleGroup: String?
    var notes = ""
    var sets: [SetDraft] = [SetDraft()]
}

struct WorkoutEditorView: View {
    let session: WorkoutSession?
    var date: String
    /// Exercises to begin a new workout with.
    var start: [ExerciseDraft] = []
    var onSaved: () -> Void = {}
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var type: WorkoutType = .strength
    @State private var day = Day.today
    @State private var startTime: String? = Day.nowTime()
    @State private var duration = ""
    @State private var distance = ""
    @State private var calories = ""
    @State private var heartRate = ""
    @State private var notes = ""
    @State private var exercises: [ExerciseDraft] = []
    @State private var picking: UUID?
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name (e.g. Push day, 5 km run)", text: $name).plainTextEntry()
                    Picker("Type", selection: $type) { ForEach(WorkoutType.allCases) { Label($0.title, systemImage: $0.symbol).tag($0) } }
                    DayPicker(label: "Date", date: $day)
                    TimeField(label: "Start time", time: $startTime)
                }
                .evolvRow()
                Section("Stats") {
                    NumberField(label: "Duration", text: $duration, unit: "min")
                    if type != .strength { NumberField(label: "Distance", text: $distance, unit: "km") }
                    NumberField(label: "Calories", text: $calories, unit: "kcal", decimals: false)
                    NumberField(label: "Avg heart rate", text: $heartRate, unit: "bpm", decimals: false)
                }
                .evolvRow()
                ForEach($exercises) { $ex in
                    Section {
                        HStack {
                            TextField("Exercise", text: $ex.name)
                            ExerciseDemoButton(name: ex.name)
                            Button { picking = ex.id } label: { Image(systemName: "books.vertical") }.buttonStyle(.borderless).accessibilityLabel("Choose from library")
                        }
                        ForEach($ex.sets) { $set in
                            HStack {
                                Text("Set \((ex.sets.firstIndex(of: set) ?? 0) + 1)").foregroundStyle(Theme.muted).frame(width: 52, alignment: .leading)
                                TextField("kg", text: $set.weight).numericKeyboard().multilineTextAlignment(.trailing)
                                Text("kg ×").foregroundStyle(Theme.faint)
                                TextField("reps", text: $set.reps).numericKeyboard(decimals: false).multilineTextAlignment(.trailing).frame(width: 52)
                            }
                        }
                        .onDelete { ex.sets.remove(atOffsets: $0) }
                        HStack {
                            Button {
                                ex.sets.append(SetDraft(reps: ex.sets.last?.reps ?? "", weight: ex.sets.last?.weight ?? ""))
                            } label: { Label("Add set", systemImage: "plus") }
                            Spacer()
                            Button(role: .destructive) { exercises.removeAll { $0.id == ex.id } } label: { Label("Remove", systemImage: "trash") }
                        }
                        .buttonStyle(.borderless)
                    } header: { Text(ex.muscleGroup ?? "Exercise") }
                    .evolvRow()
                }
                Section {
                    Button { exercises.append(ExerciseDraft()) } label: { Label("Add exercise", systemImage: "plus.circle") }
                    TextField("Notes", text: $notes, axis: .vertical)
                }
                .evolvRow()
            }
            .evolvList()
            .navigationTitle(session == nil ? "Log workout" : "Edit workout")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } }.disabled(!valid || store.saving) }
            }
            .sheet(item: Binding(get: { picking.map { IdentifiedUUID(id: $0) } }, set: { picking = $0?.id })) { p in
                ExercisePicker { def in
                    if let i = exercises.firstIndex(where: { $0.id == p.id }) {
                        exercises[i].name = def.name
                        exercises[i].exerciseId = def.id
                        exercises[i].muscleGroup = def.muscleGroup
                    }
                }
            }
            .onAppear(perform: load)
        }
        .preferredColorScheme(.dark)
    }

    private var valid: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty
            && [duration, distance, calories, heartRate].allSatisfy { Fmt.parse($0) != nil }
            && exercises.allSatisfy { ex in !ex.name.trimmingCharacters(in: .whitespaces).isEmpty && ex.sets.allSatisfy { Fmt.parse($0.weight) != nil && Fmt.parse($0.reps) != nil } }
    }

    private func load() {
        guard !loaded else { return }
        loaded = true
        day = date
        if date != Day.today { startTime = nil }
        guard let s = session else {
            exercises = start
            return
        }
        name = s.name
        type = s.type
        day = s.date
        startTime = s.startTime
        duration = Fmt.input(s.durationMin)
        distance = Fmt.input(s.distanceKm)
        calories = Fmt.input(s.calories)
        heartRate = Fmt.input(s.avgHeartRate)
        notes = s.notes ?? ""
        exercises = s.exercises.map { ex in
            ExerciseDraft(exerciseId: ex.exerciseId, name: ex.name, muscleGroup: ex.muscleGroup, notes: ex.notes ?? "", sets: ex.sets.map { SetDraft(reps: $0.reps.map(String.init) ?? "", weight: Fmt.input($0.weightKg)) })
        }
    }

    private func num(_ s: String) -> Double? { Fmt.parse(s) ?? nil }

    private func save() async {
        let d = num(duration)
        let km = type == .strength ? nil : num(distance)
        let draft: [String: Any?] = [
            "date": day,
            "startTime": startTime,
            "name": name.trimmingCharacters(in: .whitespaces),
            "type": type.rawValue,
            "durationMin": d,
            "distanceKm": km,
            "calories": num(calories),
            "avgHeartRate": num(heartRate),
            "avgSpeedKmh": (d != nil && km != nil && d! > 0) ? ((km! / (d! / 60)) * 10).rounded() / 10 : nil,
            "notes": notes.nilIfBlank,
            "exercises": exercises.map { ex -> [String: Any?] in
                [
                    "exerciseId": ex.exerciseId,
                    "name": ex.name.trimmingCharacters(in: .whitespaces),
                    "muscleGroup": ex.muscleGroup,
                    "notes": ex.notes.nilIfBlank,
                    "sets": ex.sets.map { s -> [String: Any?] in ["reps": num(s.reps), "weightKg": num(s.weight), "restSec": nil, "notes": nil] },
                ]
            },
        ]
        var args: [String: Any] = ["draft": draft]
        if let s = session {
            args["id"] = s.id
            args["expectUpdatedAt"] = s.updatedAt
        }
        if await store.save("workout.save", args, success: session == nil ? "Workout logged" : "Workout saved") {
            dismiss()
            onSaved()
        }
    }
}

struct IdentifiedUUID: Identifiable { let id: UUID }

struct ExercisePicker: View {
    var pick: (ExerciseDefinition) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        NavigationStack {
            CoreScreen(call: "screen.training") { (t: TrainingScreen) in
                let list = t.library.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) || $0.muscleGroup.localizedCaseInsensitiveContains(query) }
                let groups = Dictionary(grouping: list, by: \.muscleGroup)
                List {
                    ForEach(groups.keys.sorted(), id: \.self) { g in
                        Section(g) {
                            ForEach(groups[g] ?? []) { def in
                                HStack {
                                    Button {
                                        pick(def)
                                        dismiss()
                                    } label: {
                                        HStack {
                                            Text(def.name).foregroundStyle(Theme.text)
                                            Spacer()
                                            if let e = def.equipment { Text(e).font(.caption).foregroundStyle(Theme.faint) }
                                        }
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.borderless)
                                    ExerciseDemoButton(name: def.name, equipment: def.equipment)
                                }
                            }
                        }
                        .evolvRow()
                    }
                }
                .evolvList()
                .searchable(text: $query)
            }
            .navigationTitle("Exercise library")
            .inlineNavigationTitle()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .preferredColorScheme(.dark)
    }
}

struct ExerciseLibraryView: View {
    @Environment(DataStore.self) private var store
    @State private var editing: ExerciseDefinition?
    @State private var creating = false

    var body: some View {
        CoreScreen(call: "screen.training") { (t: TrainingScreen) in
            let groups = Dictionary(grouping: t.library, by: \.muscleGroup)
            List {
                ForEach(groups.keys.sorted(), id: \.self) { g in
                    Section(g) {
                        ForEach(groups[g] ?? []) { def in
                            HStack {
                                Button { editing = def } label: {
                                    HStack {
                                        Text(def.name).foregroundStyle(Theme.text)
                                        Spacer()
                                        Text([def.equipment, def.category].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.faint)
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.borderless)
                                ExerciseDemoButton(name: def.name, equipment: def.equipment)
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    Task { await store.save("exercise.delete", ["id": def.id], success: "Removed \(def.name)") }
                                } label: { Label("Delete", systemImage: "trash") }
                            }
                        }
                    }
                    .evolvRow()
                }
            }
            .evolvList()
        }
        .navigationTitle("Exercise library")
        .inlineNavigationTitle()
        .toolbar { ToolbarItem(placement: .primaryAction) { Button { creating = true } label: { Image(systemName: "plus") } } }
        .sheet(item: $editing) { ExerciseDefinitionEditor(existing: $0) }
        .sheet(isPresented: $creating) { ExerciseDefinitionEditor(existing: nil) }
    }
}

struct ExerciseDefinitionEditor: View {
    let existing: ExerciseDefinition?
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var muscle = "Chest"
    @State private var equipment = ""
    @State private var category = "compound"

    static let muscles = ["Chest", "Back", "Shoulders", "Biceps", "Triceps", "Legs", "Glutes", "Core", "Full body", "Cardio", "Other"]

    var body: some View {
        NavigationStack {
            Form {
                TextField("Name", text: $name)
                Picker("Muscle group", selection: $muscle) {
                    ForEach(Array(Set(Self.muscles + [muscle])).sorted(), id: \.self) { Text($0).tag($0) }
                }
                TextField("Equipment", text: $equipment)
                Picker("Category", selection: $category) {
                    ForEach(["compound", "isolation", "bodyweight", "cardio", "other"], id: \.self) { Text($0.capitalizedFirst).tag($0) }
                }
            }
            .evolvList()
            .navigationTitle(existing == nil ? "New exercise" : "Edit exercise")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            var args: [String: Any] = ["def": ["name": name, "muscleGroup": muscle, "equipment": equipment.nilIfBlank as Any, "category": category]]
                            if let e = existing { args["id"] = e.id }
                            if await store.save("exercise.save", args, success: "Saved \(name)") { dismiss() }
                        }
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear {
                if let e = existing {
                    name = e.name
                    muscle = e.muscleGroup
                    equipment = e.equipment ?? ""
                    category = e.category
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}

struct ExerciseProgressView: View {
    let record: ExerciseRecord
    let formula: String

    var body: some View {
        Screen {
            Card {
                HStack {
                    StatTile(label: "Heaviest", value: record.maxWeight.map { "\(Fmt.n($0.weightKg, 1)) kg" } ?? "—", caption: record.maxWeight.map { "\($0.reps.map { "× \($0)" } ?? "") · \(Day.format($0.date, "d MMM"))" })
                    StatTile(label: "Best e1RM", value: Fmt.n(record.bestE1RM?.value, 1, unit: "kg"), caption: record.bestE1RM.map { "\(Fmt.n($0.weightKg, 1)) × \($0.reps)" })
                    StatTile(label: "Sets", value: "\(record.totalSets)", caption: "\(record.sessions) sessions")
                }
            }
            if record.progression.count >= 2 {
                Card {
                    CardHeader(title: "Progression", subtitle: "Top set and estimated 1RM per session")
                    Chart {
                        ForEach(record.progression, id: \.date) { p in
                            if let w = p.topWeight {
                                LineMark(x: .value("Date", Day.date(p.date)), y: .value("kg", w), series: .value("Series", "Top set")).foregroundStyle(Theme.strength)
                            }
                            if let e = p.bestE1RM {
                                LineMark(x: .value("Date", Day.date(p.date)), y: .value("kg", e), series: .value("Series", "e1RM")).foregroundStyle(Theme.muted).lineStyle(StrokeStyle(dash: [4, 3]))
                            }
                        }
                    }
                    .chartYScale(domain: .automatic(includesZero: false))
                    .frame(height: 200)
                    Text(formula).font(.caption).foregroundStyle(Theme.faint)
                }
            }
            Card {
                CardHeader(title: "Sessions")
                ForEach(record.progression.reversed(), id: \.date) { p in
                    HStack {
                        Text(Day.format(p.date, "EEE d MMM yyyy")).font(.subheadline).foregroundStyle(Theme.text)
                        Spacer()
                        Text("\(Fmt.n(p.topWeight, 1)) kg · \(Fmt.n(p.volume)) kg vol").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                    }
                }
            }
        }
        .toolbar { ToolbarItem(placement: .primaryAction) { ExerciseDemoButton(name: record.name) } }
        .navigationTitle(record.name)
        .inlineNavigationTitle()
    }
}
