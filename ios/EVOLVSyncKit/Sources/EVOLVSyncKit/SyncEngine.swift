import Foundation

/// Who is signed in (AuthClient in the app).
public protocol SessionProvider: Sendable {
    func currentUserID() async -> String?
}

extension AuthClient: SessionProvider {
    public func currentUserID() async -> String? { session?.userID }
}

/// The synchronization engine shared by Sync Now, the first import, HealthKit
/// background delivery and retries.
///
/// Reliability rules
/// - HealthKit is the durable queue. Changes are read with anchored queries;
///   an anchor is advanced only after the server confirmed the batch it
///   covers, and the server stores that anchor in the same transaction as the
///   data. A crash, a lost connection or a failed upload therefore loses
///   nothing: the next run reads the same changes again.
/// - Uploads are idempotent: HealthKit UUIDs are unique per account on the
///   server, and every batch has a request id, so re-sending is harmless.
/// - Runs never overlap. A request that arrives during a run waits for it,
///   then runs again, so changes that arrived meanwhile are not missed.
/// - Health data is never written to the iPhone by EVOLV Sync: only anchors,
///   settings and run counts are persisted.
public actor SyncEngine {
    public struct Limits: Sendable {
        public var samplesPerPage = 1000
        public var workoutsPerPage = 50
        public var statisticSamplesPerPage = 5000
        public var samplesPerUpload = 2000
        public var workoutsPerUpload = 500
        public var metricsPerUpload = 5000
        public var deletesPerUpload = 5000
        /// Days recomputed after a deletion when "all history" was chosen.
        public var allHistoryRecomputeDays = 3650
        public var uploadRetries = 2
        public init() {}
    }

    let source: HealthDataSource
    let api: SyncAPI
    let store: SyncStore
    let session: SessionProvider
    let reachability: Reachability
    let limits: Limits
    let now: @Sendable () -> Date
    let pause: @Sendable (TimeInterval) async -> Void

    private var running: Task<SyncReport, Never>?
    private var progressHandler: (@Sendable (SyncProgress) -> Void)?

    public init(
        source: HealthDataSource,
        api: SyncAPI,
        store: SyncStore,
        session: SessionProvider,
        reachability: Reachability = AlwaysOnline(),
        limits: Limits = Limits(),
        now: @escaping @Sendable () -> Date = { Date() },
        pause: @escaping @Sendable (TimeInterval) async -> Void = { try? await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) }
    ) {
        self.source = source
        self.api = api
        self.store = store
        self.session = session
        self.reachability = reachability
        self.limits = limits
        self.now = now
        self.pause = pause
    }

    public func setProgressHandler(_ handler: (@Sendable (SyncProgress) -> Void)?) {
        progressHandler = handler
    }

    public var isRunning: Bool { running != nil }

    private func report(_ p: SyncProgress) {
        progressHandler?(p)
    }

    // MARK: - Connecting

    /// Connects this iPhone to the signed-in account (or reconnects it).
    /// Call after Apple Health authorization and the history-range choice.
    public func connect(range: HistoryRange, enabledTypes: [SyncTypeID], installationID: String, deviceName: String?, deviceModel: String?, osVersion: String?, appVersion: String?) async throws {
        guard let userID = await session.currentUserID() else { throw EVOLVError.authenticationRequired }
        try await prepare(forUser: userID)
        let tz = try? await api.profileTimeZone()
        let storedTZ = await store.current.timeZoneID
        let calendar = DayCalendar(identifier: tz ?? storedTZ)
        let start = range.startDay(today: calendar.day(for: now()), calendar: calendar)
        let info = try await api.register(RegistrationRequest(installationID: installationID, deviceName: deviceName, deviceModel: deviceModel, osVersion: osVersion, appVersion: appVersion, historyStart: start, enabledTypes: enabledTypes))
        let previous = await store.current
        // Anchors stored on the server can be reused after a reinstall of the
        // same installation, but only if they were built for a history that
        // reaches at least as far back as the one now chosen.
        var anchors: [SyncTypeID: Data] = [:]
        if previous.integrationID == info.id, previous.resetGeneration == info.resetGeneration {
            anchors = previous.anchors
        } else if info.existed == true, Self.covers(previous: info.previousHistoryStart, requested: start) {
            anchors = (try? await api.serverAnchors(integrationID: info.id)) ?? [:]
        }
        if previous.integrationID == info.id, !Self.covers(previous: previous.historyStart, requested: start) {
            anchors = [:] // the user asked for more history than was imported: read it all again (idempotent)
        }
        try await store.update {
            $0.ownerUserID = userID
            $0.integrationID = info.id
            $0.resetGeneration = info.resetGeneration
            $0.historyRange = range
            $0.historyStart = start
            $0.enabledTypes = enabledTypes
            $0.timeZoneID = tz ?? $0.timeZoneID
            $0.anchors = anchors
            $0.pendingDisconnect = nil
            $0.retry = RetryState()
            if anchors.isEmpty { $0.initialImportCompleted = false }
        }
    }

    /// True when history imported from `previous` already includes `requested`.
    static func covers(previous: LocalDay?, requested: LocalDay?) -> Bool {
        switch (previous, requested) {
        case (nil, _): return true // everything was imported
        case (.some, nil): return false
        case let (p?, r?): return p <= r
        }
    }

    /// Wipes local state that belongs to a different account, so a second
    /// person signing in on this iPhone never uploads into the first account.
    public func prepare(forUser userID: String) async throws {
        let s = await store.current
        if let owner = s.ownerUserID, owner != userID {
            try await store.resetConnection(keepHistory: false)
        }
        try await store.update { $0.ownerUserID = userID }
    }

    /// Stops syncing from this iPhone. Imported records stay in EVOLV.
    /// Works offline: the server is told as soon as the app is online again.
    public func disconnect() async {
        let s = await store.current
        guard let id = s.integrationID ?? s.pendingDisconnect else { return }
        var pending: UUID? = nil
        do {
            try await api.disconnect(integrationID: id)
        } catch EVOLVError.notRegistered {
        } catch {
            pending = id
        }
        try? await store.update {
            let history = $0.history
            let owner = $0.ownerUserID
            let outbox = $0.outbox
            $0 = PersistedSyncState()
            $0.history = history
            $0.ownerUserID = owner
            $0.outbox = outbox
            $0.pendingDisconnect = pending
        }
    }

    /// Changes the categories this iPhone syncs (and tells the server, for the Sync Center).
    public func setEnabledTypes(_ types: [SyncTypeID], installationID: String, deviceName: String?, deviceModel: String?, osVersion: String?, appVersion: String?) async throws {
        let s = await store.current
        guard s.integrationID != nil, let range = s.historyRange else { return }
        _ = try await api.register(RegistrationRequest(installationID: installationID, deviceName: deviceName, deviceModel: deviceModel, osVersion: osVersion, appVersion: appVersion, historyStart: s.historyStart, enabledTypes: types))
        let added = Set(types).subtracting(s.enabledTypes)
        try await store.update {
            $0.enabledTypes = types
            for t in added { $0.anchors[t] = nil } // newly enabled: import its history
            $0.historyRange = range
        }
    }

    // MARK: - Running

    /// Runs one synchronization. `types` limits it (background delivery for
    /// one type); `deadline` bounds background runs, leaving the rest pending.
    public func sync(trigger: SyncTrigger, types: Set<SyncTypeID>? = nil, deadline: Date? = nil) async -> SyncReport {
        while let r = running { _ = await r.value }
        let task = Task { () -> SyncReport in
            let r = await self.perform(trigger: trigger, only: types, deadline: deadline)
            self.running = nil
            return r
        }
        running = task
        return await task.value
    }

    /// Whether an automatic retry or continuation is due now.
    public func isRetryDue() async -> Bool {
        let s = await store.current
        guard s.integrationID != nil || s.pendingDisconnect != nil else { return false }
        if s.pendingDisconnect != nil || !s.outbox.isEmpty || !s.pendingTypes.isEmpty { return true }
        guard let next = s.retry.nextAttemptAt else { return false }
        return next <= now() && s.retry.attempts <= RetryPolicy.maxAutomaticAttempts
    }

    /// When the next automatic attempt should happen (for BGAppRefreshTask).
    public func nextRetryDate() async -> Date? {
        let s = await store.current
        if !s.pendingTypes.isEmpty || !s.outbox.isEmpty || s.pendingDisconnect != nil { return now().addingTimeInterval(15 * 60) }
        guard s.retry.attempts <= RetryPolicy.maxAutomaticAttempts else { return nil }
        return s.retry.nextAttemptAt
    }

    private struct Context {
        let integrationID: UUID
        let generation: Int
        let calendar: DayCalendar
        let start: Date?
        let historyStart: LocalDay?
        let deadline: Date?
        let typeCount: Int
    }

    private func perform(trigger: SyncTrigger, only: Set<SyncTypeID>?, deadline: Date?) async -> SyncReport {
        let started = now()
        report(SyncProgress(phase: .checkingAccount))

        guard let userID = await session.currentUserID() else {
            return await finish(SyncReport(trigger: trigger, startedAt: started, finishedAt: now(), outcome: .authenticationRequired, message: "Sign in to EVOLV to sync."), integrationID: nil)
        }
        var st = await store.current
        if let pending = st.pendingDisconnect, reachability.isOnline {
            if (try? await api.disconnect(integrationID: pending)) != nil { try? await store.update { $0.pendingDisconnect = nil } }
        }
        guard let integrationID = st.integrationID, st.ownerUserID == userID else {
            return await finish(SyncReport(trigger: trigger, startedAt: started, finishedAt: now(), outcome: .notConnected, message: "Connect Apple Health to start syncing."), integrationID: nil)
        }
        guard source.isAvailable else {
            return await finish(SyncReport(trigger: trigger, startedAt: started, finishedAt: now(), outcome: .healthUnavailable, message: HealthSourceError.unavailable.localizedDescription), integrationID: nil)
        }
        guard reachability.isOnline else {
            return await finish(SyncReport(trigger: trigger, startedAt: started, finishedAt: now(), outcome: .offline, message: "No internet connection. Your Apple Health data stays on this iPhone until EVOLV Sync can upload it."), integrationID: integrationID)
        }

        // The website may have disconnected this iPhone or deleted the imported records.
        var note: String? = nil
        do {
            guard let info = try await api.integration(id: integrationID) else { throw EVOLVError.notRegistered }
            guard info.isConnected else { throw EVOLVError.disconnected }
            if info.resetGeneration != st.resetGeneration {
                try await store.update {
                    $0.anchors = [:]
                    $0.resetGeneration = info.resetGeneration
                    $0.initialImportCompleted = false
                }
                note = "Your Apple Health records were deleted in EVOLV, so they are being imported again."
            }
            if let tz = try? await api.profileTimeZone(), TimeZone(identifier: tz) != nil {
                try await store.update { $0.timeZoneID = tz }
            }
        } catch {
            let (outcome, message) = Self.classify(error)
            if outcome == .disconnectedRemotely { await markDisconnectedRemotely() }
            return await finish(SyncReport(trigger: trigger, startedAt: started, finishedAt: now(), outcome: outcome, message: message), integrationID: integrationID)
        }

        st = await store.current
        let calendar = DayCalendar(identifier: st.timeZoneID)
        var types = SyncTypeID.syncOrder.filter { st.enabledTypes.contains($0) }
        if let only { types = types.filter { only.contains($0) } }
        // Unfinished types from the last run go first.
        let pending = Set(st.pendingTypes)
        types = types.filter { pending.contains($0) } + types.filter { !pending.contains($0) }

        let ctx = Context(integrationID: integrationID, generation: st.resetGeneration, calendar: calendar, start: st.historyStart.map(calendar.start(of:)), historyStart: st.historyStart, deadline: deadline, typeCount: types.count)
        report(SyncProgress(phase: .checkingPermissions, typeCount: types.count))

        var outcomes: [TypeOutcome] = []
        var abort: (SyncOutcome, String)? = nil
        var uploaded = 0
        for (i, type) in types.enumerated() {
            if abort != nil {
                outcomes.append(TypeOutcome(type: type, status: .pending))
                continue
            }
            if let deadline, now() >= deadline {
                outcomes.append(TypeOutcome(type: type, status: .pending, error: "Continuing later (time limit)"))
                continue
            }
            do {
                let o = try await syncType(type, index: i, uploadedSoFar: uploaded, ctx: ctx)
                uploaded += o.result.inserted + o.result.updated + o.result.deleted
                outcomes.append(o)
            } catch {
                let (outcome, message) = Self.classify(error)
                switch outcome {
                case .authenticationRequired, .disconnectedRemotely, .offline, .deviceLocked:
                    abort = (outcome, message)
                    outcomes.append(TypeOutcome(type: type, status: .pending, error: message))
                default:
                    if case EVOLVError.resetRequired = error {
                        abort = (.failed, message)
                        outcomes.append(TypeOutcome(type: type, status: .pending, error: message))
                    } else {
                        outcomes.append(TypeOutcome(type: type, status: .failed, error: message))
                    }
                }
            }
        }

        report(SyncProgress(phase: .finishing, typeIndex: types.count, typeCount: types.count, recordsUploaded: uploaded))
        let totals = outcomes.reduce(IngestResult()) { $0 + $1.result }
        let failed = outcomes.filter { $0.status == .failed }
        let pendingTypes = outcomes.filter { $0.status == .pending }
        let outcome: SyncOutcome
        var message: String? = note
        if let (o, m) = abort {
            outcome = o
            message = m
            if o == .disconnectedRemotely { await markDisconnectedRemotely() }
        } else if !failed.isEmpty {
            outcome = failed.count == outcomes.count ? .failed : .completedWithWarnings
            message = "\(failed.count) of \(outcomes.count) data types could not be synced: " + failed.map { "\($0.type.title) (\($0.error ?? "error"))" }.joined(separator: "; ")
        } else if !pendingTypes.isEmpty {
            outcome = totals.inserted + totals.updated + totals.deleted > 0 ? .completed : .noNewData
            message = "\(pendingTypes.count) data types will continue automatically."
        } else if totals.inserted + totals.updated + totals.deleted == 0 {
            outcome = .noNewData
        } else {
            outcome = .completed
        }
        let rep = SyncReport(trigger: trigger, startedAt: started, finishedAt: now(), outcome: outcome, totals: totals, failed: failed.count, types: outcomes, message: message, serverConfirmed: abort == nil && failed.isEmpty)
        return await finish(rep, integrationID: integrationID)
    }

    private func markDisconnectedRemotely() async {
        try? await store.update {
            let history = $0.history
            let owner = $0.ownerUserID
            $0 = PersistedSyncState()
            $0.history = history
            $0.ownerUserID = owner
        }
    }

    static func classify(_ error: Error) -> (SyncOutcome, String) {
        switch error {
        case let e as EVOLVError:
            switch e {
            case .authenticationRequired: return (.authenticationRequired, e.localizedDescription)
            case .disconnected, .notRegistered: return (.disconnectedRemotely, e.localizedDescription)
            case .network: return (.offline, e.localizedDescription)
            default: return (.failed, e.localizedDescription)
            }
        case HealthSourceError.databaseLocked:
            return (.deviceLocked, HealthSourceError.databaseLocked.localizedDescription)
        case HealthSourceError.unavailable:
            return (.healthUnavailable, HealthSourceError.unavailable.localizedDescription)
        default:
            return (.failed, error.localizedDescription)
        }
    }

    // MARK: - One data type

    private func pageLimit(_ type: SyncTypeID) -> Int {
        switch type.kind {
        case .samples: return limits.samplesPerPage
        case .workouts: return limits.workoutsPerPage
        case .dailyStatistics: return limits.statisticSamplesPerPage
        }
    }

    private func syncType(_ type: SyncTypeID, index: Int, uploadedSoFar: Int, ctx: Context) async throws -> TypeOutcome {
        var total = IngestResult()
        var anchor = await store.anchor(for: type)
        var anchorReset = false
        var recomputedAll = false
        while true {
            if let d = ctx.deadline, now() >= d {
                return TypeOutcome(type: type, status: .pending, result: total, error: "Continuing later (time limit)")
            }
            report(SyncProgress(phase: .fetching, type: type, typeIndex: index, typeCount: ctx.typeCount, recordsUploaded: uploadedSoFar + total.inserted + total.updated))
            let page: ChangePage
            do {
                page = try await source.changes(for: type, anchor: anchor, start: ctx.start, end: nil, limit: pageLimit(type), calendar: ctx.calendar)
            } catch HealthSourceError.invalidAnchor where !anchorReset {
                // A corrupt or rejected anchor: start this type over. Uploads are
                // idempotent, so re-reading history creates no duplicates.
                anchorReset = true
                anchor = nil
                try await store.setAnchor(nil, for: type)
                continue
            } catch HealthSourceError.unsupportedType {
                return TypeOutcome(type: type, status: .ok, error: "Not available on this iOS version")
            }

            if page.isEmpty {
                // Nothing to upload, so nothing can be lost by moving on locally.
                try await store.setAnchor(page.anchor ?? anchor, for: type)
                return TypeOutcome(type: type, status: .ok, result: total)
            }

            var batch = IngestBatch(integrationID: ctx.integrationID, resetGeneration: ctx.generation, dataType: type.rawValue, anchor: page.anchor?.base64EncodedString())
            switch type.kind {
            case .samples:
                // An anchored query returns only objects that still exist, so an
                // id that is both "added" and "deleted" in one page is live.
                let live = Set(page.samples.map(\.externalID))
                batch.samples = page.samples
                batch.deleted = page.deletedIDs.filter { !live.contains($0) }
            case .workouts:
                let live = Set(page.workouts.map(\.externalID))
                batch.workouts = page.workouts
                batch.deleted = page.deletedIDs.filter { !live.contains($0) }
            case .dailyStatistics:
                var days = page.touchedDays
                if !page.deletedIDs.isEmpty, !recomputedAll {
                    // HealthKit reports only the UUID of a deleted sample, not its
                    // day, so every day in the imported window is recomputed once.
                    days.formUnion(windowDays(ctx))
                    recomputedAll = true
                }
                let sorted = days.sorted()
                let metrics = sorted.isEmpty ? [] : try await source.dailyMetrics(for: type, days: sorted, calendar: ctx.calendar)
                let produced = Set(metrics.map { MetricKey(date: $0.date, metric: $0.metric) })
                batch.dailyMetrics = metrics.filter { days.contains($0.date) }
                // A day that no longer has data in HealthKit: remove its derived value.
                batch.deleteDailyMetrics = sorted.flatMap { d in type.outputs.map { MetricKey(date: d, metric: $0.metric) } }.filter { !produced.contains($0) }
            }

            report(SyncProgress(phase: .uploading, type: type, typeIndex: index, typeCount: ctx.typeCount, recordsUploaded: uploadedSoFar + total.inserted + total.updated))
            let result = try await upload(batch)
            // Only now, with the server's confirmation, does the position move.
            try await store.setAnchor(page.anchor, for: type)
            anchor = page.anchor
            total = total + result
            if !page.hasMore { return TypeOutcome(type: type, status: .ok, result: total) }
        }
    }

    private func windowDays(_ ctx: Context) -> [LocalDay] {
        let today = ctx.calendar.day(for: now())
        let first = ctx.historyStart ?? ctx.calendar.adding(-(limits.allHistoryRecomputeDays - 1), to: today)
        return ctx.calendar.days(from: first, through: today)
    }

    /// Splits an oversized batch; only the last part carries the data type and
    /// anchor, so the anchor moves only when every part is stored.
    func split(_ batch: IngestBatch) -> [IngestBatch] {
        var parts: [IngestBatch] = []
        var rest = batch
        func fits(_ b: IngestBatch) -> Bool {
            b.samples.count <= limits.samplesPerUpload && b.workouts.count <= limits.workoutsPerUpload && b.deleted.count <= limits.deletesPerUpload
                && b.dailyMetrics.count <= limits.metricsPerUpload && b.deleteDailyMetrics.count <= limits.deletesPerUpload
        }
        while !fits(rest) {
            var part = IngestBatch(integrationID: batch.integrationID, resetGeneration: batch.resetGeneration, dataType: nil, anchor: nil)
            part.samples = Array(rest.samples.prefix(limits.samplesPerUpload))
            rest.samples.removeFirst(part.samples.count)
            part.workouts = Array(rest.workouts.prefix(limits.workoutsPerUpload))
            rest.workouts.removeFirst(part.workouts.count)
            part.deleted = Array(rest.deleted.prefix(limits.deletesPerUpload))
            rest.deleted.removeFirst(part.deleted.count)
            part.dailyMetrics = Array(rest.dailyMetrics.prefix(limits.metricsPerUpload))
            rest.dailyMetrics.removeFirst(part.dailyMetrics.count)
            part.deleteDailyMetrics = Array(rest.deleteDailyMetrics.prefix(limits.deletesPerUpload))
            rest.deleteDailyMetrics.removeFirst(part.deleteDailyMetrics.count)
            parts.append(part)
        }
        parts.append(rest)
        return parts
    }

    private func upload(_ batch: IngestBatch) async throws -> IngestResult {
        var total = IngestResult()
        for part in split(batch) {
            var attempt = 0
            while true {
                do {
                    total = total + (try await api.ingest(part))
                    break
                } catch let e as EVOLVError where e.isRetryable && attempt < limits.uploadRetries {
                    // Same request id: if the first try reached the server, the
                    // retry returns its result instead of applying it twice.
                    attempt += 1
                    await pause(attempt == 1 ? 1 : 3)
                }
            }
        }
        return total
    }

    // MARK: - Finishing

    private func finish(_ rep: SyncReport, integrationID: UUID?) async -> SyncReport {
        let success = [.completed, .completedWithWarnings, .noNewData].contains(rep.outcome)
        try? await store.update { s in
            s.lastAttemptAt = rep.finishedAt
            s.lastOutcome = rep.outcome
            if success { s.lastSuccessfulSyncAt = rep.finishedAt }
            s.pendingTypes = rep.pendingTypes + rep.failedTypes.map(\.type)
            if rep.trigger == .initial, success, rep.pendingTypes.isEmpty, rep.failedTypes.isEmpty { s.initialImportCompleted = true }
            if rep.outcome == .completed || rep.outcome == .noNewData {
                s.retry = RetryState()
            } else if rep.outcome.isRetryable {
                let n = (rep.trigger == .manual ? 0 : s.retry.attempts) + 1
                s.retry = RetryState(attempts: n, nextAttemptAt: rep.finishedAt.addingTimeInterval(RetryPolicy.delay(afterAttempt: n)), lastError: rep.message)
            } else {
                s.retry = RetryState(attempts: 0, nextAttemptAt: nil, lastError: rep.message)
            }
            if let integrationID, let record = SyncRunRecord(report: rep, integrationID: integrationID) {
                s.outbox.append(record)
                if s.outbox.count > 200 { s.outbox.removeFirst(s.outbox.count - 200) }
            }
        }
        try? await store.appendHistory(rep)
        await flushOutbox()
        return rep
    }

    /// Sends run records that could not be sent earlier (offline). Idempotent on the run id.
    public func flushOutbox() async {
        guard reachability.isOnline, await session.currentUserID() != nil else { return }
        for record in await store.current.outbox {
            do {
                try await api.recordRun(record)
            } catch EVOLVError.notRegistered, EVOLVError.server {
                // The integration is gone or the record is invalid: it can never be stored.
            } catch {
                return // offline or signed out: keep the rest for later
            }
            try? await store.update { $0.outbox.removeAll { $0.id == record.id } }
        }
    }
}
