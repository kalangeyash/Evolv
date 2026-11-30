import SwiftUI
import EVOLVSyncKit

/// The synchronization dashboard: status, Sync Now, and the last result.
struct DashboardView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                StatusCard()
                SyncNowCard()
                if let r = model.lastReport { LastRunCard(report: r) }
                if !model.state.pendingTypes.isEmpty || (model.lastReport?.failed ?? 0) > 0 {
                    NavigationLink {
                        IssuesView()
                    } label: {
                        HStack {
                            Label("\(Set(model.state.pendingTypes).count) data types need attention", systemImage: "exclamationmark.triangle.fill")
                                .foregroundStyle(Theme.warn)
                            Spacer()
                            Image(systemName: "chevron.right").foregroundStyle(Theme.faint)
                        }
                        .font(.subheadline.weight(.semibold))
                        .padding(16)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
                    }
                }
                CategoriesCard()
                Text("iOS decides when EVOLV Sync may run in the background. New Apple Health data usually reaches EVOLV within about an hour, sometimes later, and immediately when you tap Sync Now.")
                    .font(.footnote).foregroundStyle(Theme.faint)
                    .padding(.horizontal, 4)
            }
            .padding(16)
        }
        .refreshable { await model.syncNow() }
        .navigationTitle("EVOLV Sync")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    NavigationLink { HistoryView() } label: { Label("Sync history", systemImage: "clock.arrow.circlepath") }
                    NavigationLink { IssuesView() } label: { Label("Failed syncs and retry", systemImage: "exclamationmark.arrow.circlepath") }
                    NavigationLink { SettingsView() } label: { Label("Settings", systemImage: "gearshape") }
                } label: {
                    Image(systemName: "ellipsis.circle").foregroundStyle(Theme.accent)
                }
                .accessibilityLabel("More")
            }
        }
    }
}

struct StatusCard: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Card {
            HStack(spacing: 12) {
                EvolvMark(size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Apple Health → EVOLV").font(.headline).foregroundStyle(Theme.text)
                    Text(model.session?.email ?? "Signed in").font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
                }
                Spacer()
                StatusPill(text: "Connected", symbol: "link", color: Theme.good)
            }
            Divider().overlay(Theme.line)
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 8) {
                GridRow {
                    Text("Last successful sync").foregroundStyle(Theme.muted)
                    Text(Format.relative(model.state.lastSuccessfulSyncAt)).foregroundStyle(Theme.text)
                }
                GridRow {
                    Text("Last attempt").foregroundStyle(Theme.muted)
                    Text(Format.relative(model.state.lastAttemptAt)).foregroundStyle(Theme.text)
                }
                GridRow {
                    Text("History imported from").foregroundStyle(Theme.muted)
                    Text(model.state.historyStart?.description ?? "All available").foregroundStyle(Theme.text)
                }
                if !model.isOnline {
                    GridRow {
                        Text("Network").foregroundStyle(Theme.muted)
                        Label("Offline", systemImage: "wifi.slash").foregroundStyle(Theme.warn)
                    }
                }
            }
            .font(.subheadline)
        }
    }
}

struct SyncNowCard: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Card {
            switch model.status {
            case .working(let p):
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        ProgressView().tint(Theme.accent)
                        Text(Self.phaseTitle(p.phase)).font(.headline).foregroundStyle(Theme.text)
                    }
                    ProgressView(value: p.fraction).tint(Theme.accent)
                    Text(p.label).font(.footnote).foregroundStyle(Theme.muted)
                }
            case .finished(let outcome):
                HStack {
                    Label(outcome.title, systemImage: outcome.symbol).font(.headline).foregroundStyle(outcome.color)
                    Spacer()
                }
                if let m = model.lastReport?.message ?? model.state.retry.lastError, outcome != .completed, outcome != .noNewData {
                    Text(m).font(.footnote).foregroundStyle(Theme.muted)
                }
            case .ready:
                Label("Ready", systemImage: "checkmark.circle").font(.headline).foregroundStyle(Theme.text)
            }
            Button {
                Task { await model.syncNow() }
            } label: {
                Label(model.isSyncing ? "Syncing…" : "Sync Now", systemImage: "arrow.triangle.2.circlepath")
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(model.isSyncing)
        }
    }

    static func phaseTitle(_ p: SyncProgress.Phase) -> String {
        switch p {
        case .checkingAccount: return "Checking your account"
        case .checkingPermissions: return "Checking permissions"
        case .fetching: return "Fetching health data"
        case .uploading: return "Uploading"
        case .finishing: return "Finishing"
        }
    }
}

struct LastRunCard: View {
    let report: SyncReport

    var body: some View {
        Card {
            HStack {
                SectionTitle(text: "Last sync")
                Spacer()
                Text(Format.absolute(report.finishedAt)).font(.caption).foregroundStyle(Theme.faint)
            }
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 14) {
                Metric(label: "Imported", value: report.totals.inserted)
                Metric(label: "Updated", value: report.totals.updated)
                Metric(label: "Deleted", value: report.totals.deleted)
                Metric(label: "Unchanged", value: report.totals.skipped)
                Metric(label: "Failed", value: report.failed, warn: report.failed > 0)
                VStack(alignment: .leading, spacing: 2) {
                    Text(Format.duration(report.duration)).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.text)
                    Text("Duration").font(.caption).foregroundStyle(Theme.muted)
                }
            }
            HStack(spacing: 6) {
                Image(systemName: report.serverConfirmed ? "checkmark.seal.fill" : "exclamationmark.circle")
                Text(report.serverConfirmed ? "Every upload confirmed by EVOLV" : "Not every upload was confirmed; unconfirmed data is sent again automatically")
            }
            .font(.caption)
            .foregroundStyle(report.serverConfirmed ? Theme.good : Theme.warn)
        }
    }
}

struct Metric: View {
    let label: String
    let value: Int
    var warn = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value.formatted()).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(warn ? Theme.warn : Theme.text)
            Text(label).font(.caption).foregroundStyle(Theme.muted)
        }
    }
}

struct CategoriesCard: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Card {
            SectionTitle(text: "Syncing")
            ForEach(HealthCategory.allCases) { c in
                let on = model.enabledCategories.contains(c)
                HStack {
                    Label(c.title, systemImage: c.symbol).foregroundStyle(on ? Theme.text : Theme.faint)
                    Spacer()
                    Text(on ? "On" : "Off").foregroundStyle(on ? Theme.good : Theme.faint)
                }
                .font(.subheadline)
            }
            Text("Availability depends on your devices, iOS version and the apps that write to Apple Health. Types with no data simply stay empty.")
                .font(.caption).foregroundStyle(Theme.faint)
        }
    }
}
