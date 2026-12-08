import SwiftUI
import EVOLVSyncKit

/// Paste Gemini's reply (or a text report), review exactly what will be
/// saved, then import it. Parsing, duplicate detection, merge rules and total
/// checks are the website's own (src/lib/parser, src/lib/import).
struct ImportReportView: View {
    var done: () -> Void
    @Environment(DataStore.self) private var store
    @State private var text = ""
    @State private var preview: ImportPreview?
    @State private var excluded: Set<String> = []
    @State private var mode: String?
    @State private var totalsChoice = "calculated"
    @State private var recordWeight = true
    @State private var busy = false
    @State private var result: ImportResult?
    @State private var confirmReplace = false
    @State private var error: String?

    var body: some View {
        Screen {
            if let result {
                ImportResultCard(result: result, openJournal: {
                    store.selectedDate = result.date
                    self.result = nil
                    done()
                }, another: { self.result = nil })
            } else if let p = preview {
                previewContent(p)
            } else {
                pasteContent
            }
        }
        .navigationTitle("Import report")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                NavigationLink { ImportHistoryView() } label: { Image(systemName: "clock.arrow.circlepath") }
                    .accessibilityLabel("Import history")
            }
            if preview != nil {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { reset() }
                }
            }
        }
        .confirmationDialog("Replace this day's imported data?", isPresented: $confirmReplace, titleVisibility: .visible) {
            Button("Replace and import", role: .destructive) { Task { await commit() } }
        } message: {
            Text("Everything earlier reports added for this date is removed first (their text is kept in Import history). Entries you added by hand are never removed.")
        }
    }

    // MARK: Paste

    private var pasteContent: some View {
        Group {
            Card {
                CardHeader(title: "Paste a report", subtitle: "Gemini's reply with its ```json block, or a daily text report")
                TextEditor(text: $text)
                    .scrollContentBackground(.hidden)
                    .font(.footnote.monospaced())
                    .foregroundStyle(Theme.text)
                    .frame(minHeight: 180)
                    .padding(8)
                    .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty {
                            Text("Paste here…").font(.footnote).foregroundStyle(Theme.faint).padding(14).allowsHitTesting(false)
                        }
                    }
                HStack(spacing: 10) {
                    Button {
                        if let t = Platform.paste(), !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            text = t
                            Task { await runPreview() }
                        } else {
                            store.show(.error, "The clipboard is empty. Copy Gemini's whole reply first.")
                        }
                    } label: { Label("Paste & preview", systemImage: "doc.on.clipboard") }
                    .buttonStyle(PrimaryButtonStyle())
                    Button("Preview") { Task { await runPreview() } }
                        .buttonStyle(SecondaryButtonStyle())
                        .frame(maxWidth: 120)
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                }
                if busy { ProgressView().tint(Theme.accent).frame(maxWidth: .infinity) }
                if let error { Label(error, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Theme.bad) }
            }
            Card {
                SectionTitle(text: "How it works")
                Bullet(symbol: "eye", title: "Nothing is saved until you import", text: "The preview shows every entry, the day's totals and any problems first.")
                Bullet(symbol: "square.on.square", title: "One reply at a time", text: "Gemini sends a meal at a time. New entries are added to the day; an entry Gemini re-sends with the same number is updated, unless you corrected it here.")
                Bullet(symbol: "lock", title: "Kept for audit", text: "The original text is stored with the import and can be removed with everything it created.")
            }
        }
    }

    // MARK: Preview

    @ViewBuilder
    private func previewContent(_ p: ImportPreview) -> some View {
        let r = p.report
        Card {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text(r.metadata.date.map { Day.format($0, "EEEE, d MMM yyyy") } ?? "No date found").font(.headline).foregroundStyle(Theme.text)
                    Text([r.format == "json" ? "Gemini JSON" : "Text report", r.reportType?.replacingOccurrences(of: "_", with: " "), "parser \(r.parserVersion)"].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(Theme.muted)
                }
                Spacer()
            }
            issues(p.validation.errors, Theme.bad, "xmark.octagon.fill")
            issues(p.validation.warnings, Theme.warn, "exclamationmark.triangle.fill")
            issues(p.validation.infos, Theme.muted, "info.circle")
        }

        if let d = p.duplicates, !d.sameDate.isEmpty || d.identical {
            Card {
                CardHeader(title: d.identical ? "This exact report was already imported" : r.format == "json" ? "Adding to a day with \(d.sameDate.count) earlier import\(d.sameDate.count == 1 ? "" : "s")" : d.sameContent ? "This day's entries were already imported" : "A report for this date already exists",
                           subtitle: "\(d.existingFoodCount) food entries are stored for this date.")
                ForEach(modeOptions(json: r.format == "json"), id: \.0) { option in
                    Button {
                        mode = option.0
                        Task { await refreshPreview() }
                    } label: {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: mode == option.0 ? "largecircle.fill.circle" : "circle").foregroundStyle(mode == option.0 ? Theme.accent : Theme.faint)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(option.1).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                                Text(option.2).font(.caption).foregroundStyle(Theme.muted).multilineTextAlignment(.leading)
                            }
                            Spacer()
                        }
                        .padding(12)
                        .background(Theme.surface2.opacity(mode == option.0 ? 1 : 0), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                }
            }
        }

        Card {
            CardHeader(title: "Food", subtitle: "\(p.validation.includedEntries) of \(r.entries.count) entries included")
            if r.entries.isEmpty { Text("No food entries in this report.").font(.footnote).foregroundStyle(Theme.muted) }
            ForEach(r.entries) { e in
                Toggle(isOn: Binding(get: { !excluded.contains(e.key) }, set: { on in
                    if on { excluded.remove(e.key) } else { excluded.insert(e.key) }
                    Task { await refreshPreview() }
                })) {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            if let n = e.entryNumber { Text("#\(n)").font(.caption.monospacedDigit()).foregroundStyle(Theme.faint) }
                            Text(e.mealName).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                        }
                        Text("\(Day.time12(e.time)) · \(e.mealCategory.title) · \(Fmt.n(e.calories)) kcal · P \(Fmt.n(e.protein, 1)) C \(Fmt.n(e.carbs, 1)) F \(Fmt.n(e.fat, 1)) Fib \(Fmt.n(e.fiber, 1))")
                            .font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                        if let s = p.planStatus[e.key], let t = planText(s) {
                            Text(t.0).font(.caption2.weight(.semibold)).foregroundStyle(t.1)
                        }
                        ForEach(e.issues ?? [], id: \.message) { Text($0.message).font(.caption2).foregroundStyle(Theme.warn) }
                    }
                }
                .tint(Theme.accent)
            }
        }

        if !r.workouts.isEmpty {
            Card {
                CardHeader(title: "Workouts")
                ForEach(r.workouts) { w in
                    Toggle(isOn: Binding(get: { !excluded.contains(w.key) }, set: { on in
                        if on { excluded.remove(w.key) } else { excluded.insert(w.key) }
                        Task { await refreshPreview() }
                    })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(w.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                            Text([w.type.title, w.durationMin.map { Fmt.minutes($0) }, w.distanceKm.map { "\(Fmt.n($0, 1)) km" }, w.calories.map { "\(Fmt.n($0)) kcal" }, w.exercises.map { "\($0.count) exercises" }].compactMap { $0 }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(Theme.muted)
                        }
                    }
                    .tint(Theme.accent)
                }
            }
        }

        if let a = r.activity {
            Card {
                CardHeader(title: "Activity")
                HStack {
                    StatTile(label: "Move", value: Fmt.n(a.moveCalories, unit: "kcal"))
                    StatTile(label: "Exercise", value: Fmt.n(a.exerciseMinutes, unit: "min"))
                    StatTile(label: "Steps", value: Fmt.n(a.steps))
                }
            }
        }

        Card {
            CardHeader(title: "Day totals", subtitle: r.totalsScope == "day" ? "Checked against the whole day after this import" : "Sum of entries vs the report's totals")
            Grid(alignment: .trailing, horizontalSpacing: 12, verticalSpacing: 6) {
                GridRow {
                    Text("").gridColumnAlignment(.leading)
                    Text("Entries").font(.caption).foregroundStyle(Theme.faint)
                    Text("Report").font(.caption).foregroundStyle(Theme.faint)
                    Text("").font(.caption)
                }
                ForEach(p.validation.comparisons) { c in
                    GridRow {
                        Text(c.key.title).font(.subheadline).foregroundStyle(Theme.text).gridColumnAlignment(.leading)
                        Text(Fmt.n(c.calculated, c.key == .calories ? 0 : 1)).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.text)
                        Text(Fmt.n(c.reported, c.key == .calories ? 0 : 1)).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted)
                        Image(systemName: c.status == "mismatch" ? "exclamationmark.triangle.fill" : c.status == "match" || c.status == "rounding" ? "checkmark" : "minus")
                            .foregroundStyle(c.status == "mismatch" ? Theme.warn : Theme.good)
                            .accessibilityLabel(c.status)
                    }
                }
            }
            if p.validation.hasDiscrepancy {
                Picker("Day totals", selection: $totalsChoice) {
                    Text("Sum of entries").tag("calculated")
                    Text("Report's totals").tag("reported")
                }
                .pickerStyle(.segmented)
                Text("The sum of entries is recommended: it updates when you edit an entry.").font(.caption).foregroundStyle(Theme.faint)
            }
        }

        if let w = r.metadata.weightKg {
            Card {
                Toggle(isOn: $recordWeight) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Record weigh-in: \(Fmt.n(w, 1)) kg").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                        if let h = p.weightHint { Text(h).font(.caption).foregroundStyle(Theme.muted) }
                    }
                }
                .tint(Theme.accent)
            }
        }

        if !p.extras.isEmpty {
            Card {
                CardHeader(title: "Also saved")
                Text(p.extras.joined(separator: ", ").capitalizedFirst).font(.subheadline).foregroundStyle(Theme.muted)
            }
        }

        Button {
            if mode == "replace" { confirmReplace = true } else { Task { await commit() } }
        } label: {
            if busy { ProgressView().tint(Theme.accentInk) } else { Text(importTitle(p)) }
        }
        .buttonStyle(PrimaryButtonStyle())
        .disabled(busy || !p.validation.canImport || mode == nil)
        if p.needsChoice && mode == nil {
            Text("Choose how to handle the earlier import above.").font(.caption).foregroundStyle(Theme.warn).frame(maxWidth: .infinity)
        }
    }

    private func issues(_ list: [ImportIssue], _ color: Color, _ symbol: String) -> some View {
        ForEach(Array(list.enumerated()), id: \.offset) { _, i in
            Label(i.message, systemImage: symbol).font(.caption).foregroundStyle(color)
        }
    }

    private func modeOptions(json: Bool) -> [(String, String, String)] {
        json
            ? [("merge", "Add to the day", "Add new entries. Entries Gemini re-sent with the same number are updated, unless you corrected them here."),
               ("replace", "Replace the day", "Remove everything earlier imports added for this date, then import only this reply.")]
            : [("merge", "Merge", "Keep everything and add only entries that are not already there."),
               ("replace", "Replace", "Remove what the earlier import added for this date, then import this report.")]
    }

    private func planText(_ s: String) -> (String, Color)? {
        switch s {
        case "update": return ("Updates the stored entry", Theme.accent)
        case "same": return ("Already stored, unchanged", Theme.faint)
        case "keep-corrected": return ("You corrected this entry; your version is kept", Theme.warn)
        case "duplicate": return ("Already in the day; skipped", Theme.faint)
        case "in-day": return ("From the day table; already logged", Theme.faint)
        default: return nil
        }
    }

    private func importTitle(_ p: ImportPreview) -> String {
        let n = p.validation.includedEntries
        return "Import \(n) entr\(n == 1 ? "y" : "ies")" + (mode == "replace" ? " (replace)" : mode == "merge" && p.needsChoice ? " (add to day)" : "")
    }

    // MARK: Actions

    private func runPreview() async {
        error = nil
        busy = true
        defer { busy = false }
        do {
            excluded = []
            let p: ImportPreview = try await store.load("import.preview", ["text": text])
            preview = p
            mode = p.mode
            totalsChoice = "calculated"
            recordWeight = p.recordWeightDefault
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func refreshPreview() async {
        guard let p = preview else { return }
        do {
            var args: [String: Any] = ["session": p.session, "excluded": Array(excluded)]
            if let mode { args["mode"] = mode }
            let next: ImportPreview = try await store.load("import.preview", args)
            preview = next
        } catch {
            store.show(.error, error.localizedDescription)
        }
    }

    private func commit() async {
        guard let p = preview, let mode else { return }
        busy = true
        defer { busy = false }
        do {
            let r: ImportResult = try await store.saveReturning("import.commit", ["session": p.session, "mode": mode, "excluded": Array(excluded), "totalsChoice": totalsChoice, "recordWeight": recordWeight])
            Platform.haptic()
            result = r
            text = ""
            preview = nil
        } catch {}
    }

    private func reset() {
        preview = nil
        excluded = []
        mode = nil
        Task { try? await store.load("import.cancel") as AnyJSON? }
    }
}

struct ImportResultCard: View {
    let result: ImportResult
    var openJournal: () -> Void
    var another: () -> Void

    var body: some View {
        Card {
            Label("Report imported", systemImage: "checkmark.circle.fill").font(.headline).foregroundStyle(Theme.good)
            Text(Day.format(result.date, "EEEE, d MMM yyyy")).font(.subheadline).foregroundStyle(Theme.muted)
            VStack(alignment: .leading, spacing: 4) {
                line("Food entries added", result.added.food)
                if result.updated.food > 0 { line("Food entries updated", result.updated.food) }
                if result.skipped.food > 0 { line("Already stored, skipped", result.skipped.food) }
                if result.skipped.correctedFood > 0 { line("Kept your corrections", result.skipped.correctedFood) }
                if result.added.workouts > 0 { line("Workouts added", result.added.workouts) }
                if result.removedFood > 0 { line("Replaced entries removed", result.removedFood) }
                if result.added.activity || result.updated.activity { Text("Activity saved").font(.subheadline).foregroundStyle(Theme.text) }
                if result.added.weight || result.updated.weight { Text("Weigh-in recorded").font(.subheadline).foregroundStyle(Theme.text) }
                if !result.extras.isEmpty { Text("Also saved: \(result.extras.joined(separator: ", "))").font(.subheadline).foregroundStyle(Theme.text) }
            }
            Button("Open the day in the Journal", action: openJournal).buttonStyle(PrimaryButtonStyle())
            Button("Import another", action: another).buttonStyle(SecondaryButtonStyle())
        }
    }

    private func line(_ label: String, _ n: Int) -> some View {
        HStack {
            Text(label).font(.subheadline).foregroundStyle(Theme.text)
            Spacer()
            Text("\(n)").font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted)
        }
    }
}

struct ImportRow: View {
    let imp: ImportSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(Day.format(imp.date, "EEE, d MMM yyyy")).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                Spacer()
                Text(imp.status == "active" ? (imp.isJSON ? "JSON" : "Text") : "Replaced")
                    .font(.caption2.weight(.semibold)).foregroundStyle(imp.status == "active" ? Theme.muted : Theme.faint)
            }
            Text("\(Fmt.n(imp.calculatedTotals?.calories)) kcal · \(imp.reportType?.replacingOccurrences(of: "_", with: " ") ?? "daily report")\(imp.mode.map { $0 != "new" ? " · \($0)" : "" } ?? "") · \(Day.instant(imp.createdAt))")
                .font(.caption).foregroundStyle(Theme.muted)
        }
    }
}

struct ImportHistoryView: View {
    struct Imports: Decodable, Sendable { let imports: [ImportSummary] }

    var body: some View {
        CoreScreen(call: "screen.imports") { (data: Imports) in
            List {
                if data.imports.isEmpty { EmptyState(symbol: "doc.text", title: "No reports imported yet").evolvRow() }
                ForEach(data.imports) { imp in
                    NavigationLink { ImportDetailView(id: imp.id) } label: { ImportRow(imp: imp) }.evolvRow()
                }
            }
            .evolvList()
        }
        .navigationTitle("Import history")
        .inlineNavigationTitle()
    }
}

/// One import: the report's analysis, its warnings, the original text, and removal.
struct ImportDetailView: View {
    let id: String
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var confirmDelete = false
    @State private var showRaw = false

    var body: some View {
        CoreScreen(call: "import.detail", args: ["id": id], key: id) { (imp: ImportSummary?) in
            if let imp {
                List {
                    Section {
                        LabeledContent("Date", value: Day.format(imp.date, "EEE, d MMM yyyy"))
                        LabeledContent("Imported", value: Day.instant(imp.createdAt))
                        LabeledContent("Status", value: imp.status == "active" ? "Active" : "Replaced by a later import")
                        LabeledContent("How", value: imp.mode ?? "new")
                        LabeledContent("Calories (entries)", value: Fmt.n(imp.calculatedTotals?.calories, unit: "kcal"))
                        if imp.reportedTotals?.calories != nil { LabeledContent("Calories (report)", value: Fmt.n(imp.reportedTotals?.calories, unit: "kcal")) }
                        if let e = imp.energyBalanceText { LabeledContent("Energy balance", value: e) }
                    }
                    .evolvRow()
                    if let d = imp.details {
                        let insights = d["insights"]
                        listSection("Strengths", insights?["strengths"]?.strings ?? [])
                        listSection("Watch-outs", insights?["watchouts"]?.strings ?? [])
                        listSection("Next steps", insights?["nextSteps"]?.strings ?? [])
                        listSection("Awards", d["awards"]?.strings ?? [])
                        if let q = d["clarificationQuestion"]?.string { listSection("Gemini asked", [q]) }
                    }
                    listSection("Notes", imp.notes ?? [])
                    listSection("Uncertainties", imp.uncertainties ?? [])
                    listSection("Warnings at import", imp.warnings ?? [])
                    Section {
                        DisclosureGroup("Original text", isExpanded: $showRaw) {
                            Text(imp.rawText ?? "").font(.caption.monospaced()).foregroundStyle(Theme.muted).textSelection(.enabled)
                        }
                    }
                    .evolvRow()
                    Section {
                        Button("Delete this import and what it added", role: .destructive) { confirmDelete = true }
                    } footer: {
                        Text("Removes the food, workouts, activity, weigh-in and other records this report created. Entries you added by hand stay.")
                    }
                    .evolvRow()
                }
                .evolvList()
            } else {
                EmptyState(symbol: "doc.text", title: "This import no longer exists")
            }
        }
        .navigationTitle("Import")
        .inlineNavigationTitle()
        .confirmationDialog("Delete this import?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task { if await store.save("import.delete", ["id": id], success: "Import deleted") { dismiss() } }
            }
        }
    }

    @ViewBuilder
    private func listSection(_ title: String, _ items: [String]) -> some View {
        if !items.isEmpty {
            Section(title) {
                ForEach(items, id: \.self) { Text($0).font(.subheadline).foregroundStyle(Theme.text) }
            }
            .evolvRow()
        }
    }
}

extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
