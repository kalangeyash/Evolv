import SwiftUI
import EVOLVSyncKit

/// The Food Journal: the selected day's meals with full detail, editing,
/// the day's report imports, and the day's totals.
struct JournalView: View {
    @Environment(DataStore.self) private var store
    @State private var editing: FoodEditorTarget?
    @State private var showFrequent = false

    var body: some View {
        @Bindable var store = store
        CoreScreen(call: "screen.day", args: ["date": store.selectedDate], key: store.selectedDate) { (day: DayScreen) in
            List {
                Section {
                    DateSwitcher(date: $store.selectedDate)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
                Section {
                    DayTotalsRow(nutrition: day.nutrition)
                    if let o = day.override {
                        VStack(alignment: .leading, spacing: 6) {
                            Label("Showing the report's own totals for this day", systemImage: "doc.text").font(.footnote.weight(.semibold)).foregroundStyle(Theme.warn)
                            Text("They differ from the sum of the entries below. Use the entries' sum instead?").font(.caption).foregroundStyle(Theme.muted)
                            Button("Use the sum of entries") { Task { await store.save("totals.clear", ["date": day.date], success: "Totals now follow the entries") } }
                                .font(.caption.weight(.semibold)).foregroundStyle(Theme.accent)
                        }
                        .id(o.id)
                    }
                } header: { Text("Day totals") }
                .evolvRow()

                if day.food.isEmpty {
                    Section {
                        EmptyState(symbol: "fork.knife", title: "Nothing logged", text: "Add a meal, or paste Gemini's reply on the Import tab.")
                    }
                    .evolvRow()
                }
                ForEach(day.meals) { group in
                    Section {
                        ForEach(group.entries) { e in
                            Button { editing = .edit(e) } label: { FoodRow(entry: e) }
                                .swipeActions(edge: .trailing) {
                                    Button(role: .destructive) {
                                        Task { await store.save("food.delete", ["id": e.id], success: "Deleted \(e.mealName)") }
                                    } label: { Label("Delete", systemImage: "trash") }
                                }
                                .swipeActions(edge: .leading) {
                                    Button { editing = .copy(e, to: Day.today) } label: { Label("Log again", systemImage: "plus.square.on.square") }.tint(Theme.accent)
                                }
                        }
                    } header: {
                        HStack {
                            Label(group.category.title, systemImage: group.category.symbol)
                            Spacer()
                            Text(Fmt.n(group.entries.compactMap(\.calories).reduce(0, +), unit: "kcal")).monospacedDigit()
                        }
                    }
                    .evolvRow()
                }
                if !day.imports.isEmpty {
                    Section("Reports imported for this day") {
                        ForEach(day.imports) { imp in
                            NavigationLink { ImportDetailView(id: imp.id) } label: { ImportRow(imp: imp) }
                        }
                    }
                    .evolvRow()
                }
                if let h = day.appleHealthNutrition, h.calories != nil {
                    Section {
                        LabeledContent("Calories (Apple Health)", value: Fmt.n(h.calories, unit: "kcal"))
                        LabeledContent("Protein", value: Fmt.n(h.protein, 1, unit: "g"))
                        if let w = h.waterMl { LabeledContent("Water", value: Fmt.n(w, unit: "ml")) }
                    } header: { Text("Logged in other apps") } footer: {
                        Text("Shown for reference from \((h.sources ?? []).joined(separator: ", ")). Not added to EVOLV's totals.")
                    }
                    .evolvRow()
                }
            }
            .evolvList()
            .refreshable { store.refresh() }
        }
        .navigationTitle("Food Journal")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button { editing = .new(date: store.selectedDate) } label: { Label("Add food", systemImage: "plus") }
                    Button { showFrequent = true } label: { Label("Log a frequent food", systemImage: "clock.arrow.circlepath") }
                } label: { Image(systemName: "plus.circle.fill").font(.title3) }
                .accessibilityLabel("Add food")
            }
        }
        .sheet(item: $editing) { FoodEditorView(target: $0) }
        .sheet(isPresented: $showFrequent) { FrequentFoodsSheet { editing = $0 } }
    }
}

struct DayTotalsRow: View {
    let nutrition: DayNutrition

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Nutrient.allCases) { n in
                VStack(spacing: 2) {
                    Text(Fmt.n(nutrition.totals[n], n == .calories ? 0 : 1)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.text)
                    Text(n == .calories ? "kcal" : n.title).font(.caption2).foregroundStyle(Theme.color(for: n))
                }
                .frame(maxWidth: .infinity)
            }
        }
        if let missing = nutrition.missing?.filter({ $0.value > 0 }), !missing.isEmpty, nutrition.entryCount > 0 {
            Text("Partial: \(missing.map { "\($0.value) entr\($0.value == 1 ? "y lacks" : "ies lack") \($0.key)" }.sorted().joined(separator: ", ")).")
                .font(.caption).foregroundStyle(Theme.faint)
        }
    }
}

struct FoodRow: View {
    let entry: FoodEntry

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text(Day.time12(entry.time)).font(.caption.monospacedDigit()).foregroundStyle(Theme.faint).frame(width: 58, alignment: .leading)
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.mealName).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).multilineTextAlignment(.leading)
                if let q = entry.quantity ?? entry.description { Text(q).font(.caption).foregroundStyle(Theme.muted).lineLimit(2) }
                HStack(spacing: 8) {
                    macro("P", entry.protein, Theme.protein)
                    macro("C", entry.carbs, Theme.carbs)
                    macro("F", entry.fat, Theme.fat)
                    macro("Fib", entry.fiber, Theme.fiber)
                }
                if entry.source != "manual" || entry.corrected == true {
                    SourceBadge(source: entry.source, corrected: entry.corrected == true)
                }
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 2) {
                Text(Fmt.n(entry.calories)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.text)
                Text(entry.isApproximate(.calories) ? "≈ kcal" : "kcal").font(.caption2).foregroundStyle(Theme.faint)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private func macro(_ l: String, _ v: Double?, _ c: Color) -> some View {
        HStack(spacing: 2) {
            Circle().fill(c).frame(width: 6, height: 6)
            Text("\(l) \(Fmt.n(v, 1))").font(.caption2.monospacedDigit()).foregroundStyle(Theme.muted)
        }
    }
}

// MARK: - Editor

enum FoodEditorTarget: Identifiable {
    case new(date: String)
    case edit(FoodEntry)
    case copy(FoodEntry, to: String)

    var id: String {
        switch self {
        case .new(let d): return "new-\(d)"
        case .edit(let e): return e.id
        case .copy(let e, let d): return "copy-\(e.id)-\(d)"
        }
    }
}

struct FoodEditorView: View {
    let target: FoodEditorTarget
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var date = Day.today
    @State private var time: String? = Day.nowTime()
    @State private var category: MealCategory = .forTime(Day.calendar.component(.hour, from: Date()))
    @State private var name = ""
    @State private var quantity = ""
    @State private var brand = ""
    @State private var description = ""
    @State private var notes = ""
    @State private var values: [Nutrient: String] = [:]
    @State private var confirmDelete = false
    @State private var loaded = false

    private var existing: FoodEntry? { if case .edit(let e) = target { return e } else { return nil } }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("What did you eat?", text: $name, axis: .vertical).plainTextEntry()
                    TextField("Quantity (e.g. 1 bowl, 200 g)", text: $quantity)
                    Picker("Meal", selection: $category) {
                        ForEach(MealCategory.allCases) { Text($0.title).tag($0) }
                    }
                    DayPicker(label: "Date", date: $date)
                    TimeField(label: "Time", time: $time)
                }
                .evolvRow()
                Section {
                    ForEach(Nutrient.allCases) { n in
                        NumberField(label: n.title, text: Binding(get: { values[n] ?? "" }, set: { values[n] = $0 }), unit: n.unit, decimals: n != .calories)
                    }
                } header: { Text("Nutrition") } footer: {
                    Text("Leave a value blank when you don't know it. Blank is never counted as zero.")
                }
                .evolvRow()
                Section("More") {
                    TextField("Brand", text: $brand)
                    TextField("Description", text: $description, axis: .vertical)
                    TextField("Notes", text: $notes, axis: .vertical)
                }
                .evolvRow()
                if let e = existing {
                    ProvenanceSection(entry: e)
                    Section {
                        Button("Delete entry", role: .destructive) { confirmDelete = true }
                    }
                    .evolvRow()
                }
            }
            .evolvList()
            .navigationTitle(existing == nil ? "Add food" : "Edit food")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .disabled(!valid || store.saving)
                }
            }
            .confirmationDialog("Delete this entry?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) {
                    Task {
                        if let e = existing, await store.save("food.delete", ["id": e.id], success: "Deleted \(e.mealName)") { dismiss() }
                    }
                }
            }
            .onAppear(perform: load)
        }
        .preferredColorScheme(.dark)
    }

    private var valid: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && Nutrient.allCases.allSatisfy { Fmt.parse(values[$0] ?? "") != nil }
    }

    private func load() {
        guard !loaded else { return }
        loaded = true
        switch target {
        case .new(let d):
            date = d
            if d != Day.today { time = nil }
        case .edit(let e), .copy(let e, _):
            name = e.mealName
            quantity = e.quantity ?? ""
            brand = e.brand ?? ""
            description = e.description ?? ""
            notes = e.notes ?? ""
            category = e.mealCategory
            for n in Nutrient.allCases { values[n] = Fmt.input(e.nutrients[n]) }
            if case .copy(_, let d) = target {
                date = d
                time = d == Day.today ? Day.nowTime() : e.time
            } else {
                date = e.date
                time = e.time
            }
        }
    }

    private func save() async {
        var input: [String: Any?] = [
            "date": date,
            "time": time,
            "mealCategory": category.rawValue,
            "mealName": name.trimmingCharacters(in: .whitespacesAndNewlines),
            "quantity": quantity.nilIfBlank,
            "brand": brand.nilIfBlank,
            "description": description.nilIfBlank,
            "notes": notes.nilIfBlank,
        ]
        for n in Nutrient.allCases { input[n.rawValue] = (Fmt.parse(values[n] ?? "") ?? nil) }
        if let e = existing {
            if await store.save("food.update", ["id": e.id, "patch": input, "expectUpdatedAt": e.updatedAt as Any], success: "Saved") { dismiss() }
        } else {
            input["mealLabel"] = nil
            input["foodScore"] = nil
            input["foodScoreScale"] = nil
            if await store.save("food.add", ["input": input], success: "Added \(name.trimmingCharacters(in: .whitespacesAndNewlines))") { dismiss() }
        }
    }
}

/// Where an entry came from, what was corrected, and the report's food breakdown.
struct ProvenanceSection: View {
    let entry: FoodEntry

    var body: some View {
        Section {
            HStack {
                Text("Source")
                Spacer()
                SourceBadge(source: entry.source, corrected: entry.corrected == true)
            }
            if let n = entry.entryNumber { LabeledContent("Report entry", value: "#\(n)") }
            if let f = entry.correctedFields, !f.isEmpty { LabeledContent("Corrected", value: f.joined(separator: ", ")) }
            if let a = entry.approximateFields, !a.isEmpty { LabeledContent("Estimated in the report", value: a.joined(separator: ", ")) }
            if let s = entry.foodScore, let scale = entry.foodScoreScale { LabeledContent("Food score", value: "\(Fmt.n(s, 1)) / \(Fmt.n(scale))") }
            if let items = entry.details?.items, !items.isEmpty {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(item.name).font(.subheadline).foregroundStyle(Theme.text)
                            Spacer()
                            Text(Fmt.n(item.calories, unit: "kcal")).font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                        }
                        Text([item.portion, item.weightG.map { "\(Fmt.n($0)) g" }, item.protein.map { "P \(Fmt.n($0, 1))" }].compactMap { $0 }.joined(separator: " · "))
                            .font(.caption).foregroundStyle(Theme.faint)
                    }
                }
            }
            if let a = entry.details?.assumptions, !a.isEmpty {
                ForEach(a, id: \.self) { Text("• \($0)").font(.caption).foregroundStyle(Theme.muted) }
            }
        } header: { Text("Provenance") } footer: {
            if entry.source == "import" { Text("Editing an imported entry keeps a snapshot of the report's original values and marks it corrected, so later reports never overwrite your fix.") }
        }
        .evolvRow()
    }
}

/// Foods logged most in the last 60 days, to log again in one tap.
struct FrequentFoodsSheet: View {
    var pick: (FoodEditorTarget) -> Void
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            CoreScreen(call: "food.recent", args: ["date": store.selectedDate], key: store.selectedDate) { (foods: [FrequentFood]) in
                List {
                    if foods.isEmpty { EmptyState(symbol: "clock", title: "No frequent foods yet").evolvRow() }
                    ForEach(foods) { f in
                        Button {
                            Task {
                                if let e: FoodEntry? = try? await store.load("food.template", ["key": f.key, "date": store.selectedDate]), let e {
                                    dismiss()
                                    pick(.copy(e, to: store.selectedDate))
                                }
                            }
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(f.name).foregroundStyle(Theme.text)
                                    Text("\(f.count)× · last \(Day.relative(f.lastDate))").font(.caption).foregroundStyle(Theme.faint)
                                }
                                Spacer()
                                Text(Fmt.n(f.avgCalories, unit: "kcal")).font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                            }
                        }
                        .evolvRow()
                    }
                }
                .evolvList()
            }
            .navigationTitle("Log again")
            .inlineNavigationTitle()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .preferredColorScheme(.dark)
    }
}

extension String {
    var nilIfBlank: String? {
        let t = trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
}
