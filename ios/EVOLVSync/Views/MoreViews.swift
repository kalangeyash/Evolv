import SwiftUI
import EVOLVSyncKit

struct MoreView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            Section("Track") {
                link("Nutrition", "chart.pie", Theme.carbs) { NutritionView() }
                link("Activity", "figure.walk", Theme.stand) { ActivityView() }
                link("Body", "scalemass", Theme.body) { BodyView() }
                link("Sleep & Recovery", "moon.stars", Theme.body) { SleepView() }
            }
            .evolvRow()
            Section("Understand") {
                link("Insights & energy balance", "chart.line.uptrend.xyaxis", Theme.accent) { InsightsView() }
                link("History & calendar", "calendar", Theme.accent) { CalendarView() }
                link("Import history", "doc.text", Theme.muted) { ImportHistoryView() }
            }
            .evolvRow()
            Section("You") {
                link("Goals & targets", "target", Theme.good) { GoalsView() }
                link("Profile", "person.crop.circle", Theme.muted) { ProfileView() }
                link("Apple Health", "heart.text.square", Theme.move, detail: model.healthConnected ? "Connected" : "Not connected") { AppleHealthView() }
            }
            .evolvRow()
            Section("App") {
                link("Account", "key", Theme.muted, detail: model.session?.email) { AccountView() }
                link("Data & export", "externaldrive", Theme.muted) { DataView() }
                link("Settings", "gearshape", Theme.muted) { AppSettingsView() }
                if Exercise3DModel.shared.catalog != nil { link("3D demonstrations", "cube.transparent", Theme.muted) { Exercise3DSettingsView() } }
                if let site = model.websiteURL {
                    Button { Platform.open(site) } label: { Label("Open EVOLV on the web", systemImage: "safari") }.foregroundStyle(Theme.accent)
                }
            }
            .evolvRow()
        }
        .evolvList()
        .navigationTitle("More")
    }

    private func link<D: View>(_ title: String, _ symbol: String, _ color: Color, detail: String? = nil, @ViewBuilder _ dest: @escaping () -> D) -> some View {
        NavigationLink {
            dest()
        } label: {
            HStack {
                Label { Text(title).foregroundStyle(Theme.text) } icon: { Image(systemName: symbol).foregroundStyle(color) }
                Spacer()
                if let detail { Text(detail).font(.caption).foregroundStyle(Theme.faint).lineLimit(1) }
            }
        }
    }
}

// MARK: - Goals

struct GoalsView: View {
    @Environment(DataStore.self) private var store
    @State private var form: [String: String] = [:]
    @State private var from = Day.today
    @State private var note = ""
    @State private var loadedFor: String?
    @State private var confirmDelete: GoalVersion?

    static let fields: [(key: String, label: String, unit: String, group: String, required: Bool)] = [
        ("calories", "Calories", "kcal", "Nutrition", true), ("protein", "Protein", "g", "Nutrition", true),
        ("carbs", "Carbs", "g", "Nutrition", true), ("fat", "Fat", "g", "Nutrition", true), ("fiber", "Fiber", "g", "Nutrition", true),
        ("steps", "Steps", "", "Activity", false), ("moveCalories", "Move", "kcal", "Activity", false),
        ("exerciseMinutes", "Exercise", "min", "Activity", false), ("standHours", "Stand", "h", "Activity", false),
        ("targetWeightKg", "Target weight", "kg", "Body", false), ("targetWaistCm", "Target waist", "cm", "Body", false),
    ]

    var body: some View {
        CoreScreen(call: "screen.goals", args: ["date": Day.today], key: Day.today) { (g: GoalsScreen) in
            Form {
                ForEach(["Nutrition", "Activity", "Body"], id: \.self) { group in
                    Section(group) {
                        ForEach(Self.fields.filter { $0.group == group }, id: \.key) { f in
                            NumberField(label: f.label + (f.required ? "" : " (optional)"), text: Binding(get: { form[f.key] ?? "" }, set: { form[f.key] = $0 }), unit: f.unit.isEmpty ? nil : f.unit, decimals: f.key != "calories" && f.key != "steps")
                        }
                        if group == "Nutrition", let mc = consistency {
                            Text(mc)
                                .font(.caption).foregroundStyle(Theme.warn)
                        }
                    }
                    .evolvRow()
                }
                Section {
                    DayPicker(label: "Effective from", date: $from)
                    TextField("Note (why you changed it)", text: $note)
                    Button("Save targets") { Task { await save() } }
                        .disabled(!valid || store.saving)
                        .foregroundStyle(Theme.accent)
                } footer: {
                    Text("Targets apply from this date until the next change. Earlier days keep the targets that applied then, so history is never rewritten.")
                }
                .evolvRow()
                Section("History") {
                    ForEach(g.versions) { v in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(v.effectiveFrom == "1970-01-01" ? "From the start" : "From \(Day.format(v.effectiveFrom, "d MMM yyyy"))").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                            Text("\(Fmt.n(v.calories)) kcal · P \(Fmt.n(v.protein)) · C \(Fmt.n(v.carbs)) · F \(Fmt.n(v.fat)) · Fib \(Fmt.n(v.fiber))").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                            if let n = v.note { Text(n).font(.caption).foregroundStyle(Theme.faint) }
                        }
                        .swipeActions {
                            if g.versions.count > 1 {
                                Button(role: .destructive) { confirmDelete = v } label: { Label("Delete", systemImage: "trash") }
                            }
                        }
                    }
                }
                .evolvRow()
            }
            .evolvList()
            .onAppear { fill(g.current) }
            .onChange(of: g.current?.id) { _, _ in fill(g.current) }
        }
        .navigationTitle("Goals & targets")
        .inlineNavigationTitle()
        .confirmationDialog("Delete this set of targets?", isPresented: Binding(get: { confirmDelete != nil }, set: { if !$0 { confirmDelete = nil } }), titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                if let v = confirmDelete { Task { await store.save("goals.delete", ["id": v.id], success: "Targets deleted") } }
            }
        } message: { Text("Days it covered will use the previous targets.") }
    }

    private func fill(_ g: GoalVersion?) {
        guard let g, loadedFor != g.id else { return }
        loadedFor = g.id
        let m = Mirror(reflecting: g)
        for c in m.children {
            guard let l = c.label else { continue }
            if let v = c.value as? Double { form[l] = Fmt.input(v) } else if let v = c.value as? Double? { form[l] = Fmt.input(v) }
        }
    }

    private func num(_ k: String) -> Double? { Fmt.parse(form[k] ?? "") ?? nil }

    private var valid: Bool {
        Self.fields.allSatisfy { f in
            guard let parsed = Fmt.parse(form[f.key] ?? "") else { return false }
            return !f.required || (parsed ?? 0) > 0
        }
    }

    /// The website's check: macros (4/4/9 kcal per g) should add up to the calorie target.
    private var consistency: String? {
        guard let c = num("calories"), let p = num("protein"), let cb = num("carbs"), let f = num("fat"), c > 0 else { return nil }
        let derived = p * 4 + cb * 4 + f * 9
        let pct = (derived - c) / c * 100
        guard abs(pct) > 10 else { return nil }
        return "Your macros add up to about \(Fmt.n(derived)) kcal, \(Fmt.n(abs(pct)))% \(pct > 0 ? "above" : "below") the calorie target."
    }

    private func save() async {
        var targets: [String: Any] = [:]
        for f in Self.fields { targets[f.key] = num(f.key) as Any }
        if await store.save("goals.save", ["targets": targets, "effectiveFrom": from, "note": note.nilIfBlank as Any], success: "Targets saved, effective \(Day.format(from, "d MMM yyyy"))") {
            note = ""
            loadedFor = nil
        }
    }
}

// MARK: - Profile

struct ProfileView: View {
    @Environment(DataStore.self) private var store
    @State private var p: UserProfile?
    @State private var height = ""
    @State private var age = ""
    @State private var maintenance = ""
    @State private var hasDOB = false
    @State private var dob = Day.shift(Day.today, -365 * 30)

    static let activityLevels = [("sedentary", "Sedentary"), ("light", "Lightly active"), ("moderate", "Moderately active"), ("very", "Very active"), ("extra", "Extra active")]
    static let experience = [("beginner", "Beginner"), ("intermediate", "Intermediate"), ("advanced", "Advanced")]

    var body: some View {
        CoreScreen(call: "screen.profile") { (s: ProfileScreen) in
            Form {
                if p != nil {
                    Section("About you") {
                        TextField("Name", text: binding(\.displayName))
                        Picker("Sex", selection: binding(\.sex)) {
                            Text("Not set").tag("")
                            Text("Male").tag("male")
                            Text("Female").tag("female")
                            Text("Other").tag("other")
                        }
                        Toggle("Date of birth", isOn: $hasDOB).tint(Theme.accent)
                        if hasDOB { DayPicker(label: "Born", date: $dob) } else { NumberField(label: "Age", text: $age, unit: "years", decimals: false) }
                        NumberField(label: "Height", text: $height, unit: "cm")
                    }
                    .evolvRow()
                    Section("Training and goal") {
                        TextField("Primary goal", text: binding(\.primaryGoal))
                        Picker("Activity level", selection: binding(\.activityLevel)) {
                            Text("Not set").tag("")
                            ForEach(Self.activityLevels, id: \.0) { Text($0.1).tag($0.0) }
                        }
                        Picker("Experience", selection: binding(\.fitnessExperience)) {
                            Text("Not set").tag("")
                            ForEach(Self.experience, id: \.0) { Text($0.1).tag($0.0) }
                        }
                        TextField("Workout preferences", text: binding(\.workoutPreferences), axis: .vertical)
                        TextField("Target timeline", text: binding(\.targetTimeline))
                    }
                    .evolvRow()
                    Section("Food") {
                        TextField("Dietary preferences", text: binding(\.dietaryPreferences), axis: .vertical)
                        TextField("Allergies", text: binding(\.foodAllergies), axis: .vertical)
                        TextField("Restrictions", text: binding(\.foodRestrictions), axis: .vertical)
                    }
                    .evolvRow()
                    Section {
                        NumberField(label: "Your maintenance", text: $maintenance, unit: "kcal", decimals: false)
                        if let m = s.maintenance {
                            LabeledContent("Formula estimate", value: Fmt.n(m.kcal, unit: "kcal"))
                            Text(m.method).font(.caption).foregroundStyle(Theme.faint)
                            if !m.missingInputs.isEmpty { Text("Needs: \(m.missingInputs.joined(separator: ", "))").font(.caption).foregroundStyle(Theme.warn) }
                        }
                    } header: { Text("Energy") } footer: { Text("Leave blank to let EVOLV estimate maintenance from your weight trend and intake, or from Mifflin–St Jeor.") }
                    .evolvRow()
                    Section("Region") {
                        TextField("Country", text: binding(\.country))
                        TextField("Time zone", text: binding(\.timezone))
                        TextField("Activity device", text: binding(\.activityDevice))
                    }
                    .evolvRow()
                    Section {
                        Button("Save profile") { Task { await save() } }.disabled(!valid || store.saving).foregroundStyle(Theme.accent)
                    }
                    .evolvRow()
                }
            }
            .evolvList()
            .onAppear { load(s.profile) }
        }
        .navigationTitle("Profile")
        .inlineNavigationTitle()
    }

    private func load(_ profile: UserProfile?) {
        guard p == nil, let profile else { return }
        p = profile
        height = Fmt.input(profile.heightCm)
        age = Fmt.input(profile.ageYears)
        maintenance = Fmt.input(profile.maintenanceCaloriesOverride)
        hasDOB = profile.dateOfBirth != nil
        if let d = profile.dateOfBirth { dob = d }
    }

    private func binding(_ kp: WritableKeyPath<UserProfile, String?>) -> Binding<String> {
        Binding(get: { p?[keyPath: kp] ?? "" }, set: { p?[keyPath: kp] = $0.isEmpty ? nil : $0 })
    }

    private var valid: Bool { [height, age, maintenance].allSatisfy { Fmt.parse($0) != nil } }

    private func save() async {
        guard let p else { return }
        let patch: [String: Any?] = [
            "displayName": p.displayName?.nilIfBlank,
            "sex": p.sex,
            "dateOfBirth": hasDOB ? dob : nil,
            "ageYears": hasDOB ? nil : (Fmt.parse(age) ?? nil),
            "heightCm": Fmt.parse(height) ?? nil,
            "primaryGoal": p.primaryGoal?.trimmingCharacters(in: .whitespaces) ?? "",
            "activityLevel": p.activityLevel,
            "fitnessExperience": p.fitnessExperience,
            "workoutPreferences": p.workoutPreferences?.nilIfBlank,
            "targetTimeline": p.targetTimeline?.nilIfBlank,
            "dietaryPreferences": p.dietaryPreferences?.nilIfBlank,
            "foodAllergies": p.foodAllergies?.nilIfBlank,
            "foodRestrictions": p.foodRestrictions?.nilIfBlank,
            "maintenanceCaloriesOverride": Fmt.parse(maintenance) ?? nil,
            "country": p.country?.nilIfBlank,
            "timezone": p.timezone?.nilIfBlank ?? "Asia/Kolkata",
            "activityDevice": p.activityDevice?.nilIfBlank,
        ]
        if await store.save("profile.update", ["patch": patch], success: "Profile saved") { self.p = nil }
    }
}

// MARK: - Account

struct AccountView: View {
    @Environment(AppModel.self) private var model
    @State private var password = ""
    @State private var confirm = ""
    @State private var message: (String, Bool)?
    @State private var busy = false
    @State private var confirmSignOut = false
    @State private var confirmEverywhere = false

    var body: some View {
        Form {
            Section("Signed in") {
                LabeledContent("Email", value: model.session?.email ?? "—")
                Button("Sign out") { confirmSignOut = true }
            }
            .evolvRow()
            Section {
                SecureField("New password", text: $password).newPasswordField()
                SecureField("Confirm new password", text: $confirm).newPasswordField()
                if let p = password.isEmpty ? nil : AuthClient.passwordProblem(password) { Text(p).font(.caption).foregroundStyle(Theme.warn) }
                if let (m, ok) = message { Text(m).font(.caption).foregroundStyle(ok ? Theme.good : Theme.bad) }
                Button(busy ? "Changing…" : "Change password") {
                    Task {
                        busy = true
                        if let err = await model.changePassword(password) { message = (err, false) } else {
                            message = ("Password changed. Other devices stay signed in until they next refresh.", true)
                            password = ""
                            confirm = ""
                        }
                        busy = false
                    }
                }
                .disabled(busy || AuthClient.passwordProblem(password) != nil || password != confirm)
                .foregroundStyle(Theme.accent)
            } header: { Text("Password") }
            .evolvRow()
            Section {
                Button("Sign out on every device", role: .destructive) { confirmEverywhere = true }
            } footer: { Text("Ends every EVOLV session for this account: this iPhone, the website and any other device.") }
            .evolvRow()
        }
        .evolvList()
        .navigationTitle("Account")
        .inlineNavigationTitle()
        .confirmationDialog("Sign out of EVOLV on this iPhone?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { await model.signOut() } }
        } message: { Text(model.healthConnected ? "Apple Health sync on this iPhone stops too. Your EVOLV data is kept." : "Your EVOLV data is kept in your account.") }
        .confirmationDialog("Sign out everywhere?", isPresented: $confirmEverywhere, titleVisibility: .visible) {
            Button("Sign out everywhere", role: .destructive) { Task { await model.signOut(everywhere: true) } }
        }
    }
}

// MARK: - Data

struct DataView: View {
    @Environment(DataStore.self) private var store
    @State private var exporting: String?
    @State private var file: ExportFile?

    struct ExportFile: Identifiable {
        let url: URL
        var id: String { url.path }
    }

    var body: some View {
        CoreScreen(call: "usage") { (u: UsageInfo) in
            Form {
                Section {
                    ForEach((u.counts ?? [:]).filter { $0.value > 0 }.sorted { $0.key < $1.key }, id: \.key) { k, v in
                        LabeledContent(k.replacingOccurrences(of: "_", with: " ").capitalizedFirst, value: "\(v)")
                    }
                    if let b = u.database_bytes { LabeledContent("Account data size", value: ByteCountFormatter.string(fromByteCount: Int64(b), countStyle: .file)) }
                } header: { Text("In your account") }
                .evolvRow()
                Section {
                    exportButton("Full backup (JSON)", "data.backup", [:], "evolv-backup-\(Day.today).json")
                    exportButton("Food (CSV)", "data.csv", ["kind": "food"], "evolv-food-\(Day.today).csv")
                    exportButton("Weight (CSV)", "data.csv", ["kind": "weight"], "evolv-weight-\(Day.today).csv")
                    exportButton("Measurements (CSV)", "data.csv", ["kind": "measurements"], "evolv-measurements-\(Day.today).csv")
                    exportButton("Activity (CSV)", "data.csv", ["kind": "activity"], "evolv-activity-\(Day.today).csv")
                    exportButton("Workouts (CSV)", "data.csv", ["kind": "workouts"], "evolv-workouts-\(Day.today).csv")
                } header: { Text("Export") } footer: {
                    Text("The JSON backup is your own complete copy and can be restored on the website (Data Management). Apple Health records are not included; Apple Health keeps them.")
                }
                .evolvRow()
            }
            .evolvList()
        }
        .navigationTitle("Data & export")
        .inlineNavigationTitle()
        .sheet(item: $file) { f in ShareSheet(url: f.url) }
    }

    private func exportButton(_ title: String, _ call: String, _ args: [String: Any], _ name: String) -> some View {
        Button {
            Task {
                exporting = name
                defer { exporting = nil }
                do {
                    let text: String = try await store.load(call, args)
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
                    try text.write(to: url, atomically: true, encoding: .utf8)
                    if call == "data.backup" { store.refresh() }
                    file = ExportFile(url: url)
                } catch {
                    store.show(.error, error.localizedDescription)
                }
            }
        } label: {
            HStack {
                Label(title, systemImage: "square.and.arrow.up")
                Spacer()
                if exporting == name { ProgressView().tint(Theme.accent) }
            }
        }
        .disabled(exporting != nil)
        .foregroundStyle(Theme.accent)
    }
}

/// Hands a file to the system share sheet (Save to Files, AirDrop, Mail…).
struct ShareSheet: View {
    let url: URL
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 18) {
                Image(systemName: "doc.badge.arrow.up").font(.system(size: 44)).foregroundStyle(Theme.accent)
                Text(url.lastPathComponent).font(.headline).foregroundStyle(Theme.text)
                ShareLink(item: url) { Label("Share or save", systemImage: "square.and.arrow.up") }
                    .buttonStyle(PrimaryButtonStyle())
                Text("Choose Save to Files to keep a copy on this iPhone or in iCloud Drive.").font(.footnote).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.bg.ignoresSafeArea())
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium])
        .preferredColorScheme(.dark)
    }
}

// MARK: - Settings

struct AppSettingsView: View {
    @Environment(DataStore.self) private var store
    @State private var tolerance = 5.0
    @State private var loaded = false

    var body: some View {
        CoreScreen(call: "screen.profile") { (s: ProfileScreen) in
            Form {
                Section {
                    Stepper("Calories within ±\(Int(tolerance))%", value: $tolerance, in: 1...20, step: 1)
                    Button("Save") { Task { await store.save("settings.update", ["patch": ["calorieTolerancePct": tolerance]], success: "Settings saved") } }
                        .foregroundStyle(Theme.accent)
                        .disabled(tolerance == (s.settings?.calorieTolerancePct ?? 5))
                } header: { Text("Targets") } footer: { Text("A day counts as on target for calories when it is within this band either side of the target. Shared with the website.") }
                .evolvRow()
                Section("Backups") {
                    LabeledContent("Last backup", value: s.settings?.lastBackupAt.map { Day.instant($0) } ?? "Never")
                    NavigationLink("Back up now") { DataView() }
                }
                .evolvRow()
                Section("About") {
                    LabeledContent("Version", value: Platform.appVersion)
                    NavigationLink("Third-party licences") { LicensesView() }
                    Text("EVOLV stores your records only in your EVOLV account. This iPhone keeps your sign-in (in the Keychain) and Apple Health sync position, plus your 3D demonstration settings, favourites and downloads; no analytics, no advertising.")
                        .font(.footnote).foregroundStyle(Theme.muted)
                }
                .evolvRow()
            }
            .evolvList()
            .onAppear {
                if !loaded { tolerance = s.settings?.calorieTolerancePct ?? 5; loaded = true }
            }
        }
        .navigationTitle("Settings")
        .inlineNavigationTitle()
    }
}

// MARK: - Apple Health

/// Apple Health inside EVOLV: connect, choose history, import, then the sync dashboard.
struct AppleHealthView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            switch model.healthStep {
            case .connect: ConnectHealthView()
            case .chooseHistory: ChooseHistoryView()
            case .importing: ImportingView()
            case .dashboard: HealthDashboardView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle("Apple Health")
        .inlineNavigationTitle()
        .animation(.easeOut(duration: 0.2), value: model.healthStep)
    }
}
