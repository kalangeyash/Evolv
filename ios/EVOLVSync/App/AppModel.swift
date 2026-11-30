import Foundation
import Observation
import EVOLVSyncKit

/// UI state for EVOLV Sync. All work happens in EVOLVSyncKit's SyncEngine;
/// this model drives the screens and never shows success before the server
/// confirmed it (SyncReport.serverConfirmed).
@MainActor
@Observable
final class AppModel {
    enum Screen: Equatable {
        case loading
        case configurationError(String)
        case welcome
        case signIn
        case connectHealth
        case chooseHistory
        case importing
        case dashboard
    }

    /// What the dashboard shows as the current state.
    enum Status: Equatable {
        case ready
        case working(SyncProgress)
        case finished(SyncOutcome)
    }

    var screen: Screen = .loading
    var session: AuthSession?
    var state = PersistedSyncState()
    var isSyncing = false
    var progress: SyncProgress?
    var lastReport: SyncReport?
    var errorMessage: String?
    var enabledCategories: Set<HealthCategory> = Set(HealthCategory.allCases)
    var selectedRange: HistoryRange = .days90
    var isOnline = true

    private let env: AppEnvironment
    private var observer: NSObjectProtocol?

    init() {
        env = AppEnvironment.shared
    }

    var status: Status {
        if isSyncing, let p = progress { return .working(p) }
        if let o = lastReport?.outcome ?? state.lastOutcome { return .finished(o) }
        return .ready
    }

    var websiteURL: URL? { env.config?.websiteURL }

    // MARK: Launch

    func bootstrap() async {
        if let error = env.configError {
            screen = .configurationError(error)
            return
        }
        guard let engine = env.engine, let auth = env.auth else { return }
        await engine.setProgressHandler { [weak self] p in
            Task { @MainActor in self?.progress = p }
        }
        observer = NotificationCenter.default.addObserver(forName: .evolvSyncRunFinished, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in await self?.reload() }
        }
        session = await auth.session
        await reload()
        if session == nil {
            screen = .welcome
        } else if state.integrationID == nil {
            screen = .connectHealth
        } else if !state.initialImportCompleted && state.history.isEmpty {
            screen = .chooseHistory
        } else {
            screen = .dashboard
        }
    }

    func reload() async {
        state = await env.store.current
        lastReport = state.history.first
        isOnline = env.network.isOnline
        if !state.enabledTypes.isEmpty {
            enabledCategories = Set(state.enabledTypes.map(\.category))
        }
        if let range = state.historyRange { selectedRange = range }
    }

    /// When the app comes to the foreground: catch up if it has been a while
    /// or a retry is due (e.g. after days without opening the app).
    func becameActive() async {
        guard screen == .dashboard, let engine = env.engine, !isSyncing else { return }
        await reload()
        let stale = state.lastAttemptAt.map { Date().timeIntervalSince($0) > 15 * 60 } ?? true
        if await engine.isRetryDue() || stale {
            await run(.foreground)
        }
    }

    // MARK: Account

    func signIn(email: String, password: String) async {
        guard let auth = env.auth, let engine = env.engine else { return }
        errorMessage = nil
        do {
            let s = try await auth.signIn(email: email, password: password)
            try await engine.prepare(forUser: s.userID)
            session = s
            await reload()
            screen = state.integrationID == nil ? .connectHealth : .dashboard
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Signing out also disconnects this iPhone: syncing needs a session, and
    /// the website should not show a connection that can no longer upload.
    func signOut() async {
        await disconnect()
        await env.auth?.signOut()
        session = nil
        screen = .welcome
    }

    // MARK: Connecting

    var selectedTypes: [SyncTypeID] {
        SyncTypeID.allCases.filter { enabledCategories.contains($0.category) }
    }

    func requestHealthAccess() async {
        errorMessage = nil
        guard env.source.isAvailable else {
            errorMessage = HealthSourceError.unavailable.localizedDescription
            return
        }
        do {
            // Apple's sheet appears only for types not asked about before.
            try await env.source.requestAuthorization(for: selectedTypes)
            screen = state.integrationID == nil || !state.initialImportCompleted ? .chooseHistory : .dashboard
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func startImport() async {
        guard let engine = env.engine else { return }
        errorMessage = nil
        do {
            try await engine.connect(range: selectedRange, enabledTypes: selectedTypes, installationID: env.installationID, deviceName: Platform.deviceName, deviceModel: Platform.deviceModel, osVersion: Platform.osVersion, appVersion: Platform.appVersion)
        } catch {
            errorMessage = error.localizedDescription
            return
        }
        await reload()
        env.startObservers(types: state.enabledTypes)
        screen = .importing
        await run(.initial)
        screen = .dashboard
    }

    /// Imports a longer history after the fact (e.g. from 30 days to a year).
    func extendHistory(to range: HistoryRange) async {
        selectedRange = range
        await startImport()
    }

    func updateCategories(_ categories: Set<HealthCategory>) async {
        guard let engine = env.engine else { return }
        let before = enabledCategories
        enabledCategories = categories
        let types = selectedTypes
        do {
            if !categories.subtracting(before).isEmpty {
                try await env.source.requestAuthorization(for: types)
            }
            try await engine.setEnabledTypes(types, installationID: env.installationID, deviceName: Platform.deviceName, deviceModel: Platform.deviceModel, osVersion: Platform.osVersion, appVersion: Platform.appVersion)
            env.startObservers(types: types)
            await reload()
            if !categories.subtracting(before).isEmpty { await run(.backfill) }
        } catch {
            enabledCategories = before
            errorMessage = error.localizedDescription
        }
    }

    func disconnect() async {
        await env.stopObservers()
        await env.engine?.disconnect()
        await reload()
        if session != nil { screen = .connectHealth }
    }

    // MARK: Syncing

    func syncNow() async { await run(.manual) }

    func retryFailed() async {
        let types = Set(state.pendingTypes)
        await run(.manual, types: types.isEmpty ? nil : types)
    }

    private func run(_ trigger: SyncTrigger, types: Set<SyncTypeID>? = nil) async {
        guard let engine = env.engine, !isSyncing else { return }
        isSyncing = true
        progress = SyncProgress(phase: .checkingAccount)
        let token = Platform.beginBackgroundWork()
        let report = await engine.sync(trigger: trigger, types: types)
        Platform.endBackgroundWork(token)
        isSyncing = false
        progress = nil
        lastReport = report
        await reload()
        switch report.outcome {
        case .authenticationRequired:
            session = nil
            screen = .signIn
            errorMessage = report.message
        case .disconnectedRemotely:
            await env.stopObservers()
            screen = .connectHealth
            errorMessage = report.message
        default:
            break
        }
        #if os(iOS)
        await BackgroundRefresh.schedule()
        #endif
    }
}
