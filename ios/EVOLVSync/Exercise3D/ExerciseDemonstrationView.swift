import SwiftUI
import EVOLVSyncKit

/// What to open: a demonstration, a written guide, or both.
struct ExerciseTopic: Identifiable, Hashable {
    let id: String
    let name: String
    let exercise: Exercise3D?
    let guide: ExerciseGuide?

    init(_ e: Exercise3D, _ c: Exercise3DCatalog) { (id, name, exercise, guide) = (e.id, e.name, e, c.guide(for: e)) }
    /// A logged or saved exercise, by its exact name. Nil when EVOLV knows nothing about it.
    init?(name: String, equipment: String? = nil, _ c: Exercise3DCatalog?) {
        guard let c else { return nil }
        let e = c.resolve(name: name, equipment: equipment)
        let g = c.guide(named: name) ?? e.flatMap { c.guide(for: $0) }
        guard e != nil || g != nil else { return nil }
        (id, self.name, exercise, guide) = (name, name, e, g)
    }
    static func == (a: Self, b: Self) -> Bool { a.id == b.id }
    func hash(into h: inout Hasher) { h.combine(id) }
}

/// "See how to do it", next to an exercise name. Shows nothing when there is nothing to see.
struct ExerciseDemoButton: View {
    let name: String
    var equipment: String?
    @State private var open: ExerciseTopic?

    var body: some View {
        if let topic = ExerciseTopic(name: name, equipment: equipment, Exercise3DModel.shared.catalog) {
            Button { open = topic } label: {
                Image(systemName: topic.exercise == nil ? "info.circle" : "cube.transparent").font(.body).foregroundStyle(Theme.accent).frame(minWidth: 44, minHeight: 36)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("How to do \(name)")
            .sheet(item: $open) { t in ExerciseDemonstrationSheet(topic: t) }
        }
    }
}

struct ExerciseDemonstrationSheet: View {
    let topic: ExerciseTopic
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ExerciseDemonstrationView(topic: topic)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .preferredColorScheme(.dark)
    }
}

struct ExerciseDemonstrationView: View {
    /// The list the exercise was opened from, for previous and next.
    var siblings: [Exercise3D] = []
    @State private var topic: ExerciseTopic
    @State private var state = ExerciseViewerState()
    @State private var model = Exercise3DModel.shared
    @State private var training: TrainingScreen?
    @State private var logging = false
    @Environment(DataStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(topic: ExerciseTopic, siblings: [Exercise3D] = []) {
        _topic = State(initialValue: topic)
        self.siblings = siblings
    }

    var body: some View {
        Screen {
            if let e = topic.exercise {
                ExerciseViewer(exercise: e, state: state, onPrevious: step(-1), onNext: step(1))
                muscles(e)
                if Exercise3DModel.isSupported { form(e) } else { mistakes(e.mistakes.map(\.label)) }
            } else {
                Card { EmptyState(symbol: "cube.transparent", title: "This exercise has no 3D demonstration yet.", text: "The written guide below has everything you need.") }
            }
            overview
            if let g = topic.guide { guide(g) }
            alternatives
            progress
            actions
        }
        .navigationTitle(topic.name)
        .inlineNavigationTitle()
        .toolbar {
            if let e = topic.exercise {
                ToolbarItem(placement: .primaryAction) {
                    Button { model.toggleFavorite(e) } label: { Image(systemName: model.isFavorite(e) ? "star.fill" : "star") }
                        .accessibilityLabel(model.isFavorite(e) ? "Remove from favourites" : "Add to favourites")
                }
            }
        }
        .onAppear { open(topic) }
        .task { training = try? await store.load("screen.training") }
        .modifier(FullScreenViewer(topic: topic, state: state, onPrevious: step(-1), onNext: step(1)))
        .sheet(isPresented: $logging) {
            WorkoutEditorView(session: nil, date: store.selectedDate, start: [ExerciseDraft(exerciseId: definition?.id, name: definition?.name ?? topic.name, muscleGroup: definition?.muscleGroup ?? topic.guide?.group ?? topic.exercise.flatMap { model.catalog?.group($0) })])
        }
    }

    private func open(_ t: ExerciseTopic) {
        topic = t
        if let e = t.exercise {
            state.show(e, autoplay: model.prefs.autoplay && !model.prefs.reducedMotion && !reduceMotion)
            model.viewed(e)
        }
    }

    private func step(_ by: Int) -> (() -> Void)? {
        guard let e = topic.exercise, let i = siblings.firstIndex(of: e), siblings.indices.contains(i + by), let c = model.catalog else { return nil }
        return { open(ExerciseTopic(siblings[i + by], c)) }
    }

    // MARK: Muscles

    private func muscles(_ e: Exercise3D) -> some View {
        let roles = model.catalog?.primaryMuscles(e) ?? []
        return Card {
            CardHeader(title: "Muscles worked")
            ForEach([true, false], id: \.self) { role in
                let items = Array(zip(e.muscles, roles).enumerated()).filter { $0.element.1 == role }
                if !items.isEmpty {
                    Label { Text(role ? "Primary" : "Secondary").font(.caption).foregroundStyle(Theme.muted) } icon: { Circle().fill(role ? Theme.strength : Theme.body).frame(width: 10, height: 10) }
                    FlowLayout {
                        ForEach(items, id: \.offset) { i, m in
                            ChoiceChip(text: m.0.name, on: state.muscle == i + 1) {
                                model.prefs.highlight = true
                                state.muscle = state.muscle == i + 1 ? 0 : i + 1
                            }
                            .disabled(state.mistake != nil || !Exercise3DModel.isSupported)
                        }
                    }
                }
            }
            if state.muscle != 0 { Button("Show all muscles") { state.muscle = 0 }.font(.subheadline.weight(.medium)).foregroundStyle(Theme.accent) }
            Text("The colours show which muscles work, not how much: they are illustrative, not measurements.").font(.caption).foregroundStyle(Theme.faint)
        }
    }

    // MARK: Proper form

    @ViewBuilder private func form(_ e: Exercise3D) -> some View {
        if !e.mistakes.isEmpty {
            Card {
                CardHeader(title: "Learn proper form", subtitle: "Choose a common mistake to compare it with the correct form.")
                FlowLayout {
                    ForEach(e.mistakes) { m in
                        ChoiceChip(text: m.label, on: state.mistake == m, color: Theme.bad) {
                            state.muscle = 0
                            state.wrong = true
                            state.mistake = state.mistake == m ? nil : m
                        }
                    }
                }
                if let m = state.mistake { FormComparison(mistake: m, state: state) }
            }
        }
    }

    private func mistakes(_ list: [String]) -> some View {
        Card {
            CardHeader(title: "Common mistakes")
            ForEach(list, id: \.self) { line($0, "xmark", Theme.bad) }
        }
    }

    // MARK: Written guide

    private var overview: some View {
        Card {
            CardHeader(title: "Overview")
            let e = topic.exercise
            let equipment = topic.guide?.equipment ?? e?.equipment ?? []
            LabeledContent("Equipment", value: equipment.isEmpty ? "None" : equipment.joined(separator: ", ").capitalizedFirst)
            if let group = topic.guide?.group ?? e.flatMap({ model.catalog?.group($0) }) { LabeledContent("Muscle group", value: group) }
            if let m = e?.movement, !m.isEmpty { LabeledContent("Movement", value: m.capitalizedFirst) }
            if let d = topic.guide?.difficulty { LabeledContent("Difficulty", value: d.capitalizedFirst) }
            if topic.guide == nil { Text("EVOLV has no written guide for this exercise yet. The demonstration shows the movement and its common mistakes.").font(.footnote).foregroundStyle(Theme.muted) }
        }
        .font(.subheadline)
    }

    @ViewBuilder private func guide(_ g: ExerciseGuide) -> some View {
        Card {
            CardHeader(title: "How to perform")
            if !g.setup.isEmpty {
                Text("Starting position").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                ForEach(g.setup, id: \.self) { line($0, "circle.fill", Theme.faint) }
            }
            Text("Movement").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
            ForEach(Array(g.steps.enumerated()), id: \.offset) { i, s in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text("\(i + 1)").font(.footnote.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.accent).frame(width: 16)
                    Text(s).font(.subheadline).foregroundStyle(Theme.text)
                }
            }
            if !g.breathing.isEmpty { note("Breathing", g.breathing) }
            if !g.rom.isEmpty { note("Range of motion", g.rom) }
            ForEach(g.safety, id: \.self) { line($0, "exclamationmark.triangle", Theme.warn) }
        }
        if !g.mistakes.isEmpty { mistakes(g.mistakes) }
    }

    private func note(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption).foregroundStyle(Theme.muted)
            Text(text).font(.subheadline).foregroundStyle(Theme.text)
        }
    }

    private func line(_ text: String, _ symbol: String, _ color: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol).font(.system(size: symbol == "circle.fill" ? 5 : 11, weight: .semibold)).foregroundStyle(color).frame(width: 16).accessibilityHidden(true)
            Text(text).font(.subheadline).foregroundStyle(Theme.text)
        }
    }

    // MARK: Alternatives, progress, actions

    @ViewBuilder private var alternatives: some View {
        let list = (topic.guide?.alternatives ?? []).compactMap { model.catalog?.guide($0) }
        if !list.isEmpty {
            Card {
                CardHeader(title: "Alternatives")
                ForEach(list) { g in
                    Button { if let t = ExerciseTopic(name: g.name, model.catalog) { open(t) } } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(g.name).font(.subheadline.weight(.medium)).foregroundStyle(Theme.text)
                                Text(g.equipment.isEmpty ? "No equipment" : g.equipment.joined(separator: ", ").capitalizedFirst).font(.caption).foregroundStyle(Theme.muted)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.faint)
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    /// Every name this movement may have been logged under.
    private func isThis(_ name: String, _ equipment: String? = nil) -> Bool {
        if name.localizedCaseInsensitiveCompare(topic.name) == .orderedSame { return true }
        guard let e = topic.exercise else { return topic.guide.map { model.catalog?.guide(named: name)?.id == $0.id } ?? false }
        return model.catalog?.resolve(name: name, equipment: equipment) == e
    }
    private var definition: ExerciseDefinition? { training?.library.first { isThis($0.name, $0.equipment) } }

    @ViewBuilder private var progress: some View {
        if let t = training {
            let records = t.records.filter { isThis($0.name) }
            if !records.isEmpty {
                Card {
                    CardHeader(title: "My progress")
                    ForEach(records) { r in
                        NavigationLink { ExerciseProgressView(record: r, formula: t.e1rmFormula) } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(r.name).font(.subheadline.weight(.medium)).foregroundStyle(Theme.text)
                                    Text([r.maxWeight.map { "Best \(Fmt.n($0.weightKg, 1)) kg × \($0.reps.map(String.init) ?? "—")" }, r.progression.last.map { "last \(Day.format($0.date, "d MMM"))" }, "\(r.sessions) session\(r.sessions == 1 ? "" : "s")"].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.muted)
                                }
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.faint)
                            }
                            .frame(minHeight: 44)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    @ViewBuilder private var actions: some View {
        VStack(spacing: 10) {
            Button { logging = true } label: { Label("Log a workout with this", systemImage: "plus") }.buttonStyle(PrimaryButtonStyle())
            if let e = topic.exercise, Exercise3DModel.isSupported { ExerciseDownloadButton(label: e.name, list: [e]) }
        }
    }
}

/// Mistake or correct form, from the same angle.
struct FormComparison: View {
    let mistake: Exercise3D.Mistake
    @Bindable var state: ExerciseViewerState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("Form shown", selection: $state.wrong) {
                Text("Mistake").tag(true)
                Text("Correct form").tag(false)
            }
            .pickerStyle(.segmented)
            Toggle("Slow motion", isOn: $state.slow).font(.subheadline).tint(Theme.accent)
            Text(state.wrong ? "Showing the mistake: \(mistake.label). The marked area (\(mistake.region)) is where to look." : "Showing the correct form from the same angle.")
                .font(.footnote).foregroundStyle(Theme.muted)
            Button("Close comparison") { state.mistake = nil }.font(.subheadline.weight(.medium)).foregroundStyle(Theme.accent)
        }
    }
}

/// The same viewer over the whole screen. Rotates with the phone.
private struct FullScreenViewer: ViewModifier {
    let topic: ExerciseTopic
    @Bindable var state: ExerciseViewerState
    var onPrevious: (() -> Void)?
    var onNext: (() -> Void)?

    func body(content: Content) -> some View {
        #if os(iOS)
        content.fullScreenCover(isPresented: $state.fullScreen) {
            cover
                .onAppear { AppDelegate.allowLandscape(true) }
                .onDisappear { AppDelegate.allowLandscape(false) }
        }
        #else
        content
        #endif
    }

    @ViewBuilder private var cover: some View {
        if let e = topic.exercise {
            GeometryReader { g in
                let wide = g.size.width > g.size.height
                let layout = wide ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(spacing: 10))
                layout {
                    ExerciseViewer(exercise: e, state: state, full: true, onPrevious: onPrevious, onNext: onNext)
                    VStack(alignment: .leading, spacing: 8) {
                        if !wide { Text(e.name).font(.headline).foregroundStyle(Theme.text) }
                        if let m = state.mistake { FormComparison(mistake: m, state: state) }
                    }
                    .frame(maxWidth: wide ? (state.mistake == nil ? 0 : 280) : .infinity, alignment: .leading)
                }
                .padding(.horizontal, 12)
            }
            .background(Theme.bg.ignoresSafeArea())
            .preferredColorScheme(.dark)
        }
    }
}

/// Downloads one exercise or a whole workout for use without a connection.
struct ExerciseDownloadButton: View {
    let label: String
    let list: [Exercise3D]
    @State private var model = Exercise3DModel.shared
    @State private var confirmCellular = false

    var body: some View {
        if let catalog = model.catalog, !list.isEmpty {
            VStack(spacing: 6) {
                if let job = model.job, job.label == label {
                    Button { model.cancelDownload() } label: { Label("\(Int(job.progress * 100))% · Cancel", systemImage: "xmark") }
                } else if list.allSatisfy(model.isDownloaded) {
                    if list.count == 1 { Button { model.removeDownload(list[0]) } label: { Label("Available offline · Remove", systemImage: "checkmark.circle") } }
                    else { Label("3D demonstrations available offline", systemImage: "checkmark.circle").font(.footnote).foregroundStyle(Theme.good) }
                } else {
                    Button { model.download(model.items(list), label: label) } label: { Label("Download for offline (\(Exercise3DModel.size(catalog.bytes(list, model.bodies))))", systemImage: "arrow.down.circle") }
                        .disabled(model.job != nil)
                }
                DownloadFailure(label: label)
            }
            .buttonStyle(SecondaryButtonStyle())
        }
    }
}

struct DownloadFailure: View {
    var label: String?
    @State private var model = Exercise3DModel.shared

    var body: some View {
        if let f = model.failure, label == nil || f.label == label {
            VStack(alignment: .leading, spacing: 6) {
                Label(f.message, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(Theme.warn)
                Button(model.prefs.wifiOnly ? "Download now anyway" : "Try again") { model.download(f.items, label: f.label, onCellular: true) }
                    .buttonStyle(.borderless).font(.footnote.weight(.semibold)).foregroundStyle(Theme.accent)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct ChoiceChip: View {
    let text: String
    let on: Bool
    var color = Theme.accent
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(text).font(.footnote.weight(.medium)).multilineTextAlignment(.leading)
                .foregroundStyle(on ? color : Theme.text)
                .padding(.horizontal, 12).padding(.vertical, 8).frame(minHeight: 40)
                .background(on ? color.opacity(0.14) : Theme.surface2, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(on ? color : Theme.line))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// Chips that wrap to the next line.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    private func rows(_ width: CGFloat, _ subviews: Subviews) -> (frames: [CGRect], height: CGFloat) {
        var frames: [CGRect] = [], x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0, x + s.width > width { x = 0; y += line + spacing; line = 0 }
            frames.append(CGRect(x: x, y: y, width: min(s.width, width), height: s.height))
            x += s.width + spacing
            line = max(line, s.height)
        }
        return (frames, y + line)
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        return CGSize(width: width, height: rows(width, subviews).height)
    }
    func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (v, f) in zip(subviews, rows(b.width, subviews).frames) {
            v.place(at: CGPoint(x: b.minX + f.minX, y: b.minY + f.minY), proposal: ProposedViewSize(f.size))
        }
    }
}
