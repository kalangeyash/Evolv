import SwiftUI
import EVOLVSyncKit

struct Exercise3DSettingsView: View {
    @State private var model = Exercise3DModel.shared
    @State private var confirmClear = false
    @State private var confirmAll = false

    var body: some View {
        Form {
            Section("Demonstration") {
                Picker("Body", selection: $model.prefs.body) { Text("Male").tag(ExerciseBody.male); Text("Female").tag(ExerciseBody.female) }
                Picker("Speed", selection: $model.prefs.speed) { ForEach(Exercise3DPrefs.speeds, id: \.self) { Text("\($0.formatted())×").tag($0) } }
                Picker("Camera", selection: $model.prefs.camera) { ForEach(Exercise3DPrefs.cameras, id: \.0) { Text($0.1).tag($0.0) } }
                Toggle("Highlight muscles", isOn: $model.prefs.highlight)
                Toggle("Play automatically", isOn: $model.prefs.autoplay)
                Toggle("Loop", isOn: $model.prefs.loop)
                Toggle("Turn automatically", isOn: $model.prefs.autoRotate)
            }
            .evolvRow()
            Section {
                Toggle("Battery saver (30 frames a second)", isOn: $model.prefs.batterySaver)
                Toggle("Reduced motion", isOn: $model.prefs.reducedMotion)
            } footer: { Text("Reduce Motion and Low Power Mode in iOS Settings are always respected.") }
            .evolvRow()
            Section {
                LabeledContent("Used on this iPhone", value: model.storedBytes.map(Exercise3DModel.size) ?? "…")
                LabeledContent("Downloaded exercises", value: "\(model.downloadedExercises.count)")
                Toggle("Wi-Fi only downloads", isOn: $model.prefs.wifiOnly)
                Toggle("Download both bodies", isOn: $model.prefs.bothBodies)
                if let job = model.job {
                    HStack {
                        ProgressView(value: job.progress) { Text("Downloading \(job.label)").font(.footnote) }.tint(Theme.accent)
                        Button("Cancel") { model.cancelDownload() }.buttonStyle(.borderless).foregroundStyle(Theme.accent)
                    }
                } else if let c = model.catalog {
                    let favorites = model.personal.favorites.compactMap(c.exercise)
                    if !favorites.isEmpty { Button("Download favourites (\(Exercise3DModel.size(c.bytes(favorites, model.bodies))))") { model.download(model.items(favorites), label: "favourites") } }
                    Button("Download all (\(Exercise3DModel.size(c.bytes(c.exercises, model.bodies))))") { confirmAll = true }
                }
                DownloadFailure()
                Button("Clear downloaded demonstrations", role: .destructive) { confirmClear = true }.disabled((model.storedBytes ?? 0) == 0)
            } header: { Text("Offline") } footer: { Text("Demonstrations you open are kept for a while; downloaded ones stay until you remove them. They are not included in iPhone backups.") }
            .evolvRow()
            Section {
                NavigationLink("Third-party licences") { LicensesView() }
                Button("Reset demonstration settings") { model.resetPrefs() }
            }
            .evolvRow()
        }
        .evolvList()
        .tint(Theme.accent)
        .navigationTitle("3D demonstrations")
        .inlineNavigationTitle()
        .task { await model.refreshStorage() }
        .confirmationDialog("Clear downloaded demonstrations?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Clear", role: .destructive) { Task { await model.clearStorage() } }
        } message: { Text("Your workouts, favourites and settings are not affected.") }
        .confirmationDialog("Download every demonstration?", isPresented: $confirmAll, titleVisibility: .visible) {
            Button("Download") { if let c = model.catalog { model.download(model.items(c.exercises), label: "all demonstrations") } }
        } message: { Text(model.catalog.map { "About \(Exercise3DModel.size($0.bytes($0.exercises, model.bodies))) of data and storage." } ?? "") }
    }
}

struct LicensesView: View {
    private let licenses = Exercise3DCatalog.licenses()
    var body: some View {
        List {
            ForEach(licenses) { l in
                Section {
                    DisclosureGroup("Licence text") { Text(l.text).font(.caption2.monospaced()).foregroundStyle(Theme.muted).textSelection(.enabled) }
                } header: { Text(l.name) } footer: { Text("\(l.use) \(l.source)") }
                .evolvRow()
            }
        }
        .evolvList()
        .navigationTitle("Third-party licences")
        .inlineNavigationTitle()
    }
}
