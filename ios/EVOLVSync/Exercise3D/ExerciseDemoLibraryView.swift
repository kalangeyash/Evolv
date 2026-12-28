import SwiftUI
import EVOLVSyncKit

/// Still picture for lists; no 3D view is created for a list.
struct ExercisePreview: View {
    let id: String
    var body: some View {
        AsyncImage(url: Exercise3DModel.shared.store?.previewURL(id)) { image in
            image.resizable().scaledToFit()
        } placeholder: { Color.clear }
        .frame(width: 48, height: 48)
        .background(Theme.surface3, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityHidden(true)
    }
}

/// Every movement with a 3D demonstration, and EVOLV's written guides without one.
struct ExerciseDemoLibraryView: View {
    enum Show: String, CaseIterable, Identifiable {
        case all = "All", with3D = "With 3D", favorites = "Favourites", recent = "Recently viewed", downloaded = "Downloaded"
        var id: Self { self }
    }
    private struct Row: Identifiable {
        let topic: ExerciseTopic
        let group: String
        let equipment: [String]
        let movement: String
        var id: String { topic.id }
    }

    @State private var model = Exercise3DModel.shared
    @State private var query = ""
    @State private var show = Show.all
    @State private var group = ""
    @State private var equipment = ""
    @State private var movement = ""
    @State private var rows: [Row] = []

    var body: some View {
        let list = filtered
        let siblings = list.compactMap(\.topic.exercise)
        List {
            Section {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        filter("Show", $show, Show.allCases.map { ($0, $0.rawValue) }, active: show != .all)
                        filter("Muscle group", $group, options("All muscles", rows.map(\.group)), active: !group.isEmpty)
                        filter("Equipment", $equipment, options("Any equipment", rows.flatMap(\.equipment)), active: !equipment.isEmpty)
                        filter("Movement", $movement, options("Any movement", rows.map(\.movement)), active: !movement.isEmpty)
                    }
                }
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
            }
            Section {
                if list.isEmpty { EmptyState(symbol: "magnifyingglass", title: "No exercises match", text: show == .all ? "Try another name or fewer filters." : nil) }
                ForEach(list) { r in
                    NavigationLink { ExerciseDemonstrationView(topic: r.topic, siblings: siblings) } label: { row(r) }
                }
            } header: { Text("\(list.count) exercise\(list.count == 1 ? "" : "s")") }
            .evolvRow()
        }
        .evolvList()
        #if os(iOS)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Name, muscle or equipment")
        #endif
        .navigationTitle("Exercise guides")
        .inlineNavigationTitle()
        .onAppear(perform: load)
    }

    private func load() {
        guard rows.isEmpty, let c = model.catalog else { return }
        let with = c.exercises.map { e in
            Row(topic: ExerciseTopic(e, c), group: c.guide(for: e)?.group ?? c.group(e), equipment: c.guide(for: e)?.equipment ?? e.equipment, movement: e.movement)
        }
        let without = c.guides.filter { c.demonstration(of: $0) == nil }.compactMap { g in
            ExerciseTopic(name: g.name, c).map { Row(topic: $0, group: g.group, equipment: g.equipment, movement: "") }
        }
        rows = (with + without).sorted { $0.topic.name.localizedCaseInsensitiveCompare($1.topic.name) == .orderedAscending }
    }

    private var filtered: [Row] {
        var list = rows
        switch show {
        case .all: break
        case .with3D: list = list.filter { $0.topic.exercise != nil }
        case .favorites: list = list.filter { r in r.topic.exercise.map(model.isFavorite) ?? false }
        case .downloaded:
            let ids = Set(model.downloadedExercises.map(\.id))
            list = list.filter { r in r.topic.exercise.map { ids.contains($0.id) } ?? false }
        case .recent:
            let order = Dictionary(uniqueKeysWithValues: model.personal.recent.enumerated().map { ($1, $0) })
            list = list.filter { r in r.topic.exercise.map { order[$0.id] != nil } ?? false }
                .sorted { order[$0.topic.exercise?.id ?? ""] ?? 0 < order[$1.topic.exercise?.id ?? ""] ?? 0 }
        }
        let q = query.trimmingCharacters(in: .whitespaces)
        return list.filter { r in
            (group.isEmpty || r.group == group) && (equipment.isEmpty || r.equipment.contains(equipment)) && (movement.isEmpty || r.movement == movement)
                && (q.isEmpty || r.topic.name.localizedCaseInsensitiveContains(q)
                    || r.topic.guide?.aliases.contains { $0.localizedCaseInsensitiveContains(q) } ?? false
                    || r.topic.exercise.map { model.catalog?.matches($0, query: q) ?? false } ?? false)
        }
    }

    private func options(_ all: String, _ values: [String]) -> [(String, String)] {
        [("", all)] + Set(values).filter { !$0.isEmpty }.sorted().map { ($0, $0.capitalizedFirst) }
    }

    private func filter<T: Hashable>(_ title: String, _ value: Binding<T>, _ options: [(T, String)], active: Bool) -> some View {
        Menu {
            Picker(title, selection: value) { ForEach(options, id: \.0) { Text($0.1).tag($0.0) } }
        } label: {
            HStack(spacing: 4) {
                Text(active ? options.first { $0.0 == value.wrappedValue }?.1 ?? title : title)
                Image(systemName: "chevron.down").font(.caption2)
            }
            .font(.footnote.weight(.medium)).foregroundStyle(active ? Theme.accent : Theme.text)
            .padding(.horizontal, 12).frame(minHeight: 40).background(Theme.surface3, in: Capsule())
        }
        .accessibilityLabel(title)
    }

    private func row(_ r: Row) -> some View {
        HStack(spacing: 12) {
            if let e = r.topic.exercise { ExercisePreview(id: e.id) } else {
                Image(systemName: "text.book.closed").foregroundStyle(Theme.faint).frame(width: 48, height: 48).background(Theme.surface3, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(r.topic.name).font(.subheadline.weight(.medium)).foregroundStyle(Theme.text)
                Text([r.group, r.equipment.isEmpty ? "No equipment" : r.equipment.joined(separator: ", ").capitalizedFirst].joined(separator: " · ")).font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 0)
            if let e = r.topic.exercise {
                if model.isFavorite(e) { Image(systemName: "star.fill").font(.caption).foregroundStyle(Theme.accent).accessibilityLabel("Favourite") }
                if model.isDownloaded(e) { Image(systemName: "arrow.down.circle.fill").font(.caption).foregroundStyle(Theme.good).accessibilityLabel("Available offline") }
                Text("3D").font(.caption2.weight(.bold)).foregroundStyle(Theme.muted).accessibilityLabel("Has a 3D demonstration")
            }
        }
        .accessibilityElement(children: .combine)
    }
}
