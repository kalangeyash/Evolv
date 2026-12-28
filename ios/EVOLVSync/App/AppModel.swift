import Foundation
import Observation
import EVOLVSyncKit

/// App-level state: which top-level screen shows (account flows or the app),
/// and the Apple Health connection, which is now one feature of EVOLV rather
/// than the whole app. Everything the user logs or reads goes through
/// `DataStore` (EVOLV Core); Apple Health sync work happens in EVOLVSyncKit's
/// SyncEngine, and its UI never shows success before the server confirmed it.
@MainActor
@Observable
final class AppModel {
    enum Screen: Equatable {
        case loading
        case configurationError(String)
        case welcome
        case signIn
        case signUp
        case forgotPassword
        /// Signed in, account being set up or checked.
        case preparing
        case accountError(String)
        case main
    }

    /// Steps of the Apple Health section (More → Apple Health).
    enum HealthStep: Equatable {
        case connect
        case chooseHistory
        case importing
        case dashboard
    }

    /// What the sync dashboard shows as the current state.
    enum Status: Equatable {
        case ready
        case working(SyncProgress)
        case finished(SyncOutcome)
    }

    var screen: Screen = .loading
    var session: AuthSession? { didSet { Exercise3DModel.shared.use(user: session?.userID) } }
    var errorMessage: String?
    /// Shown on Sign in after the session ended elsewhere.
    var notice: String?

    // Apple Health
    var healthStep: HealthStep = .connect
    var state = PersistedSyncState()
    var isSyncing = false
    var progress: SyncProgress?
    var lastReport: SyncReport?
    var enabledCategories: Set<HealthCategory> = Set(HealthCategory.allCases)
    var selectedRange: HistoryRange = .days90
    var isOnline = true

    let data: DataStore
    private let env: AppEnvironment
    private var observer: NSObjectProtocol?

    init() {
        env = AppEnvironment.shared
        data = DataStore(core: AppEnvironment.shared.core)
        data.onSessionEnded = { [weak self] in
            Task { @MainActor in self?.sessionEnded() }
        }
    }

    var status: Status {
        if isSyncing, let p = progress { return .working(p) }
        if let o = lastReport?.outcome ?? state.lastOutcome { return .finished(o) }
        return .ready
    }

    var websiteURL: URL? { env.config?.websiteURL }
    var healthConnected: Bool { state.integrationID != nil }
    var healthAvailable: Bool { env.source.isAvailable }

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
        if observer == nil {
            observer = NotificationCenter.default.addObserver(forName: .evolvSyncRunFinished, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    await self?.reload()
                    self?.data.refresh()
                }
            }
        }
        session = await auth.session
        await reload()
        if session == nil {
            screen = .welcome
        } else {
            await enterApp()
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
        if !isSyncing || healthStep != .importing {
            healthStep = state.integrationID == nil ? (healthStep == .chooseHistory ? .chooseHistory : .connect) : .dashboard
        }
    }

    /// Coming back to the foreground: refresh what is on screen, and catch up
    /// on Apple Health if it has been a while or a retry is due.
    func becameActive() async {
        guard screen == .main else { return }
        if Day.today != data.selectedDate, data.selectedDate == Day.shift(Day.today, -1) {
            // The app was left open overnight on "today": follow the calendar.
            data.selectedDate = Day.today
        }
        data.refresh()
        guard healthConnected, let engine = env.engine, !isSyncing else { return }
        await reload()
        let stale = state.lastAttemptAt.map { Date().timeIntervalSince($0) > 15 * 60 } ?? true
        if await engine.isRetryDue() || stale {
            await run(.foreground)
        }
    }

    // MARK: Account

    /// Signed in: make sure the account has its profile, targets and
    /// settings (a new account gets the website's defaults), then open the app.
    func enterApp() async {
        guard let core = env.core, let s = session else { return }
        core.setUserID(s.userID)
        screen = .preparing
        do {
            struct Status: Decodable { let initialized: Bool }
            let status: Status = try await core.call("account.status")
            if !status.initialized {
                let _: Status = try await core.call("account.startFresh")
            }
            data.reset()
            screen = .main
        } catch let e as CoreFailure where e.isAuthenticationRequired {
            sessionEnded()
        } catch {
            screen = .accountError(error.localizedDescription)
        }
    }

    func signIn(email: String, password: String) async {
        guard let auth = env.auth, let engine = env.engine else { return }
        errorMessage = nil
        do {
            let s = try await auth.signIn(email: email, password: password)
            try await engine.prepare(forUser: s.userID)
            session = s
            notice = nil
            await reload()
            await enterApp()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// Returns a message to show when the account needs email confirmation.
    func signUp(email: String, password: String) async -> String? {
        guard let auth = env.auth, let engine = env.engine else { return nil }
        errorMessage = nil
        do {
            switch try await auth.signUp(email: email, password: password, redirectTo: websiteURL?.appendingPathComponent("login/")) {
            case .signedIn(let s):
                try await engine.prepare(forUser: s.userID)
                session = s
                await reload()
                await enterApp()
                return nil
            case .confirmationSent:
                return "Check \(email) for a confirmation link from EVOLV, open it, then sign in here."
            }
        } catch {
            errorMessage = error.localizedDescription
            return nil
        }
    }

    func sendPasswordReset(email: String) async -> Bool {
        guard let auth = env.auth else { return false }
        errorMessage = nil
        do {
            try await auth.sendPasswordReset(email: email, redirectTo: websiteURL?.appendingPathComponent("reset-password/"))
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }

    func changePassword(_ password: String) async -> String? {
        do {
            try await env.auth?.updatePassword(password)
            return nil
        } catch EVOLVError.authenticationRequired {
            sessionEnded()
            return "Your session has ended. Sign in again."
        } catch {
            return error.localizedDescription
        }
    }

    /// Signing out also disconnects Apple Health on this iPhone: syncing
    /// needs a session, and the website should not show a connection that
    /// can no longer upload.
    func signOut(everywhere: Bool = false) async {
        if healthConnected { await disconnect() }
        await env.auth?.signOut(everywhere: everywhere)
        env.core?.setUserID(nil)
        session = nil
        data.reset()
        screen = .welcome
    }

    /// The session ended elsewhere (password changed, signed out everywhere, expired).
    func sessionEnded() {
        guard screen != .signIn, screen != .welcome else { return }
        session = nil
        env.core?.setUserID(nil)
        notice = "Your session has ended. Sign in again; nothing you had saved is lost."
        screen = .signIn
    }

    // MARK: Apple Health: connecting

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
            healthStep = state.integrationID == nil || !state.initialImportCompleted ? .chooseHistory : .dashboard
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
        healthStep = .importing
        await run(.initial)
        healthStep = state.integrationID == nil ? .connect : .dashboard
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
        healthStep = .connect
        data.refresh()
    }

    // MARK: Apple Health: syncing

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
            sessionEnded()
        case .disconnectedRemotely:
            await env.stopObservers()
            healthStep = .connect
            errorMessage = report.message
        default:
            break
        }
        // Freshly uploaded Health data feeds Activity, Sleep, Body and Training.
        data.refresh()
        #if os(iOS)
        await BackgroundRefresh.schedule()
        #endif
    }
}
