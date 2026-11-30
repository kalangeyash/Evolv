import Foundation
import Network

/// NWPathMonitor-backed reachability. Unknown counts as online: a request made
/// while actually offline fails fast and is classified as "offline" anyway.
public final class NetworkMonitor: Reachability, @unchecked Sendable {
    private let monitor = NWPathMonitor()
    private let lock = NSLock()
    private var satisfied = true

    public init() {
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            self.lock.lock()
            self.satisfied = path.status == .satisfied
            self.lock.unlock()
        }
        monitor.start(queue: DispatchQueue(label: "evolv.sync.network"))
    }

    deinit { monitor.cancel() }

    public var isOnline: Bool {
        lock.lock(); defer { lock.unlock() }
        return satisfied
    }
}

#if canImport(HealthKit) && os(iOS)
import HealthKit

/// HealthKit background delivery.
///
/// One HKObserverQuery per enabled type is registered at every launch
/// (HealthKit relaunches the app in the background to deliver updates, and
/// observers do not survive termination). Background delivery is enabled per
/// type. iOS decides when to wake the app; nothing here is instant or
/// guaranteed, and some types (such as steps) are delivered at most hourly.
///
/// Updates that arrive together are batched into one sync run, and every
/// observer completion handler is called after that run finishes. A run that
/// fails is retried by EVOLV Sync's own bounded backoff, not by withholding
/// the completion handler.
public final class HealthObserverCenter: @unchecked Sendable {
    private let healthStore: HKHealthStore
    private let engine: SyncEngine
    private let lock = NSLock()
    private var queries: [HKObserverQuery] = []
    private var pendingTypes: Set<SyncTypeID> = []
    private var pendingCompletions: [HKObserverQueryCompletionHandler] = []
    private var flushScheduled = false
    /// Background time is short; leave a margin before iOS suspends the app.
    public var backgroundBudget: TimeInterval = 25
    public var onRunFinished: (@Sendable (SyncReport) -> Void)?

    public init(healthStore: HKHealthStore, engine: SyncEngine) {
        self.healthStore = healthStore
        self.engine = engine
    }

    /// Registers observers and enables background delivery. Call during app launch.
    public func start(types: [SyncTypeID]) {
        stopQueries()
        for type in types {
            guard let sampleType = HealthKitDataSource.sampleType(for: type) else { continue }
            let query = HKObserverQuery(sampleType: sampleType, predicate: nil) { [weak self] _, completion, error in
                guard let self, error == nil else {
                    completion()
                    return
                }
                self.enqueue(type, completion)
            }
            lock.lock(); queries.append(query); lock.unlock()
            healthStore.execute(query)
            let frequency: HKUpdateFrequency
            switch type.backgroundFrequency {
            case .immediate: frequency = .immediate
            case .hourly: frequency = .hourly
            case .daily: frequency = .daily
            }
            healthStore.enableBackgroundDelivery(for: sampleType, frequency: frequency) { _, _ in }
        }
    }

    /// Stops observers and background delivery (disconnect, sign out).
    public func stop() async {
        stopQueries()
        try? await healthStore.disableAllBackgroundDelivery()
    }

    private func stopQueries() {
        lock.lock()
        let qs = queries
        queries = []
        lock.unlock()
        qs.forEach(healthStore.stop)
    }

    private func enqueue(_ type: SyncTypeID, _ completion: @escaping HKObserverQueryCompletionHandler) {
        lock.lock()
        pendingTypes.insert(type)
        pendingCompletions.append(completion)
        let schedule = !flushScheduled
        flushScheduled = true
        lock.unlock()
        guard schedule else { return }
        // A short pause lets updates for several types arrive and share one run.
        Task.detached { [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            await self?.flush()
        }
    }

    /// Takes everything queued so far. Synchronous so the lock is never held
    /// across (or taken directly inside) an async context.
    private func drainPending() -> (Set<SyncTypeID>, [HKObserverQueryCompletionHandler]) {
        lock.lock()
        defer { lock.unlock() }
        let drained = (pendingTypes, pendingCompletions)
        pendingTypes = []
        pendingCompletions = []
        flushScheduled = false
        return drained
    }

    private func flush() async {
        let (types, completions) = drainPending()
        let report = await engine.sync(trigger: .background, types: types, deadline: Date().addingTimeInterval(backgroundBudget))
        completions.forEach { $0() }
        onRunFinished?(report)
    }
}
#endif
