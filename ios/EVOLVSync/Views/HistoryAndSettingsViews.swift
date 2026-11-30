import SwiftUI
import EVOLVSyncKit

/// Synchronization history (this iPhone's last 100 runs; the website shows the account's).
struct HistoryView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            if model.state.history.isEmpty {
                Text("No syncs yet.").foregroundStyle(Theme.muted)
            }
            ForEach(model.state.history) { r in
                NavigationLink {
                    RunDetailView(report: r)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Label(r.outcome.title, systemImage: r.outcome.symbol).foregroundStyle(r.outcome.color)
                            Spacer()
                            Text(r.trigger.title).font(.caption).foregroundStyle(Theme.faint)
                        }
                        .font(.subheadline.weight(.semibold))
                        Text("\(Format.absolute(r.finishedAt)) · +\(r.totals.inserted) new · \(r.totals.updated) updated · \(r.totals.deleted) deleted\(r.failed > 0 ? " · \(r.failed) failed" : "")")
                            .font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                    }
                    .padding(.vertical, 4)
                }
                .listRowBackground(Theme.surface)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .navigationTitle("Sync history")
        .inlineNavigationTitle()
    }
}

struct RunDetailView: View {
    let report: SyncReport

    var body: some View {
        List {
            Section {
                LabeledContent("Result", value: report.outcome.title)
                LabeledContent("Started by", value: report.trigger.title)
                LabeledContent("Finished", value: Format.absolute(report.finishedAt))
                LabeledContent("Duration", value: Format.duration(report.duration))
                LabeledContent("Confirmed by EVOLV", value: report.serverConfirmed ? "Yes" : "No")
                if let m = report.message { Text(m).font(.footnote).foregroundStyle(Theme.muted) }
            }
            .listRowBackground(Theme.surface)
            Section("Data types") {
                ForEach(report.types, id: \.type) { t in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack {
                            Text(t.type.title).foregroundStyle(Theme.text)
                            Spacer()
                            Text(t.status == .ok ? "OK" : t.status == .failed ? "Failed" : "Pending")
                                .foregroundStyle(t.status == .ok ? Theme.good : t.status == .failed ? Theme.bad : Theme.warn)
                        }
                        Text("+\(t.result.inserted) · \(t.result.updated) updated · \(t.result.deleted) deleted · \(t.result.skipped) unchanged")
                            .font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                        if let e = t.error { Text(e).font(.caption).foregroundStyle(Theme.warn) }
                    }
                }
            }
            .listRowBackground(Theme.surface)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .navigationTitle("Sync details")
        .inlineNavigationTitle()
    }
}

/// Failed and pending data types, with a manual retry.
struct IssuesView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            Section {
                if model.state.pendingTypes.isEmpty {
                    Label("Nothing is waiting. Every enabled type synced on the last run.", systemImage: "checkmark.circle").foregroundStyle(Theme.good)
                } else {
                    ForEach(Array(Set(model.state.pendingTypes)).sorted(), id: \.self) { t in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(t.title).foregroundStyle(Theme.text)
                            if let e = model.lastReport?.types.first(where: { $0.type == t })?.error {
                                Text(e).font(.caption).foregroundStyle(Theme.warn)
                            }
                        }
                    }
                }
            } header: {
                Text("Waiting to sync")
            } footer: {
                Text("Nothing is lost while a type waits: EVOLV Sync only marks Apple Health data as synced after EVOLV confirms it, so the next run sends it again.")
            }
            .listRowBackground(Theme.surface)

            Section("Automatic retries") {
                LabeledContent("Attempts so far", value: "\(model.state.retry.attempts) of \(RetryPolicy.maxAutomaticAttempts)")
                LabeledContent("Earliest next retry", value: Format.absolute(model.state.retry.nextAttemptAt))
                if let e = model.state.retry.lastError { Text(e).font(.caption).foregroundStyle(Theme.muted) }
                Text("iOS decides when background retries actually run. After \(RetryPolicy.maxAutomaticAttempts) failed attempts EVOLV Sync waits for new Health data, for you to open the app, or for Sync Now.")
                    .font(.caption).foregroundStyle(Theme.faint)
            }
            .listRowBackground(Theme.surface)

            Section {
                Button {
                    Task { await model.retryFailed() }
                } label: {
                    Label(model.isSyncing ? "Retrying…" : "Retry now", systemImage: "arrow.clockwise")
                }
                .disabled(model.isSyncing)
                .foregroundStyle(Theme.accent)
            }
            .listRowBackground(Theme.surface)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .navigationTitle("Failed syncs")
        .inlineNavigationTitle()
    }
}

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var confirmDisconnect = false
    @State private var confirmSignOut = false
    @State private var categories: Set<HealthCategory> = []
    @State private var extendTo: HistoryRange?

    var body: some View {
        List {
            Section("Account") {
                LabeledContent("Signed in as", value: model.session?.email ?? "—")
                Button("Sign out", role: .destructive) { confirmSignOut = true }
            }
            .listRowBackground(Theme.surface)

            Section {
                ForEach(HealthCategory.allCases) { c in
                    Toggle(isOn: Binding(get: { categories.contains(c) }, set: { on in if on { categories.insert(c) } else { categories.remove(c) } })) {
                        Label(c.title, systemImage: c.symbol)
                    }
                    .tint(Theme.accent)
                }
                if categories != model.enabledCategories {
                    Button("Save changes") { Task { await model.updateCategories(categories) } }
                        .foregroundStyle(Theme.accent)
                        .disabled(categories.isEmpty || model.isSyncing)
                }
            } header: {
                Text("Data synced to EVOLV")
            } footer: {
                Text("Turning a category off stops new uploads for it; records already in EVOLV stay until you delete them on the website.")
            }
            .listRowBackground(Theme.surface)

            Section {
                LabeledContent("Imported from", value: model.state.historyStart?.description ?? "All available history")
                Menu("Import more history") {
                    ForEach(HistoryRange.allCases.filter { longer($0) }) { r in
                        Button(r.title) { extendTo = r }
                    }
                }
                .foregroundStyle(Theme.accent)
                .disabled(model.isSyncing || HistoryRange.allCases.filter { longer($0) }.isEmpty)
            } header: {
                Text("History")
            }
            .listRowBackground(Theme.surface)

            Section {
                Text("Review or change what EVOLV Sync may read in Settings → Health → Data Access & Devices → EVOLV Sync, or in the Health app under Sharing → Apps.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                if let url = Platform.healthAppURL {
                    Button("Open the Health app") { Platform.open(url) }.foregroundStyle(Theme.accent)
                }
                if let url = Platform.settingsURL {
                    Button("Open Settings") { Platform.open(url) }.foregroundStyle(Theme.accent)
                }
            } header: {
                Text("Apple Health permissions")
            }
            .listRowBackground(Theme.surface)

            Section {
                if let site = model.websiteURL {
                    Button("Open EVOLV") { Platform.open(site) }.foregroundStyle(Theme.accent)
                    Button("Sync Center on the website") { Platform.open(site.appendingPathComponent("integrations/")) }.foregroundStyle(Theme.accent)
                }
                Text("Records are sent over HTTPS to your EVOLV account and protected so only your account can read them. EVOLV Sync keeps no copy of your health data on this iPhone: only its sync position and a summary of recent runs. No analytics, no advertising.")
                    .font(.footnote).foregroundStyle(Theme.muted)
            } header: {
                Text("EVOLV and privacy")
            }
            .listRowBackground(Theme.surface)

            Section {
                Button("Disconnect Apple Health", role: .destructive) { confirmDisconnect = true }
            } footer: {
                Text("Stops observers, background delivery and uploads from this iPhone. Records already in EVOLV are kept; delete them from the website's Sync Center if you want them gone.")
            }
            .listRowBackground(Theme.surface)

            Section {
                LabeledContent("Version", value: Platform.appVersion)
            }
            .listRowBackground(Theme.surface)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .navigationTitle("Settings")
        .inlineNavigationTitle()
        .onAppear { categories = model.enabledCategories }
        .confirmationDialog("Disconnect Apple Health from EVOLV?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) { Task { await model.disconnect() } }
        } message: {
            Text("Nothing more will be uploaded from this iPhone. Your existing EVOLV records are not deleted.")
        }
        .confirmationDialog("Sign out of EVOLV Sync?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { await model.signOut() } }
        } message: {
            Text("Signing out also disconnects Apple Health on this iPhone. Your EVOLV records are kept.")
        }
        .confirmationDialog("Import more history?", isPresented: Binding(get: { extendTo != nil }, set: { if !$0 { extendTo = nil } }), titleVisibility: .visible) {
            Button("Import \(extendTo?.title.lowercased() ?? "")") {
                if let r = extendTo { Task { await model.extendHistory(to: r) } }
            }
        } message: {
            Text("EVOLV Sync reads your Apple Health history again from the new start date. Records already in EVOLV are not duplicated.")
        }
    }

    private func longer(_ r: HistoryRange) -> Bool {
        guard let current = model.state.historyRange else { return true }
        switch (current.days, r.days) {
        case (nil, _): return false
        case (_, nil): return true
        case let (c?, n?): return n > c
        }
    }
}
