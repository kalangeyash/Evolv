import Foundation

/// Retry bookkeeping for failed runs (exponential backoff, bounded).
public struct RetryState: Codable, Sendable, Equatable {
    public var attempts: Int = 0
    public var nextAttemptAt: Date?
    public var lastError: String?

    public init(attempts: Int = 0, nextAttemptAt: Date? = nil, lastError: String? = nil) {
        self.attempts = attempts
        self.nextAttemptAt = nextAttemptAt
        self.lastError = lastError
    }
}

public enum RetryPolicy {
    /// Automatic attempts before EVOLV Sync waits for new Health data, the app
    /// being opened, or a manual Sync Now. Keeps background retries bounded.
    public static let maxAutomaticAttempts = 8
    public static let base: TimeInterval = 60
    public static let cap: TimeInterval = 6 * 3600

    /// 1 min, 2, 4, 8 … capped at 6 h, with ±20 % jitter so retries spread out.
    public static func delay(afterAttempt n: Int, jitter: Double = Double.random(in: -0.2...0.2)) -> TimeInterval {
        let raw = min(cap, base * pow(2, Double(max(0, n - 1))))
        return raw * (1 + jitter)
    }
}

/// Everything EVOLV Sync remembers between launches. No health values are
/// stored here: only positions (anchors), settings, run summaries (counts)
/// and an outbox of run records to report to the server.
public struct PersistedSyncState: Codable, Sendable, Equatable {
    /// The EVOLV account this state belongs to. A different account signing in
    /// on this iPhone starts from scratch, so nothing crosses accounts.
    public var ownerUserID: String?
    public var integrationID: UUID?
    public var resetGeneration: Int = 0
    public var historyStart: LocalDay?
    public var historyRange: HistoryRange?
    public var enabledTypes: [SyncTypeID] = []
    public var timeZoneID: String?
    /// Archived HKQueryAnchor per type. Advanced only after the server
    /// confirmed the data it covers.
    public var anchors: [SyncTypeID: Data] = [:]
    public var initialImportCompleted = false
    public var lastSuccessfulSyncAt: Date?
    public var lastAttemptAt: Date?
    public var lastOutcome: SyncOutcome?
    public var retry = RetryState()
    /// Types left unfinished by the last run (time budget, failure).
    public var pendingTypes: [SyncTypeID] = []
    /// Run records not yet stored on the server (offline).
    public var outbox: [SyncRunRecord] = []
    /// Most recent runs, newest first (bounded).
    public var history: [SyncReport] = []
    /// Disconnect requested while offline; sent when back online.
    public var pendingDisconnect: UUID?

    public init() {}

    public var isConnected: Bool { integrationID != nil }
}

/// Persists PersistedSyncState as one JSON file in Application Support,
/// written atomically, protected until first unlock (background delivery
/// can run while locked), and excluded from iCloud/iTunes backups.
public actor SyncStore {
    private let url: URL?
    private var state: PersistedSyncState
    public static let historyLimit = 100
    /// The state as loaded at launch, readable synchronously so HealthKit
    /// observers can be registered before app launch finishes.
    public nonisolated let initialState: PersistedSyncState

    /// `directory` nil keeps state in memory only (tests, previews).
    public init(directory: URL?) {
        if let directory {
            let url = directory.appendingPathComponent("evolv-sync-state.json")
            self.url = url
            if let data = try? Data(contentsOf: url), let s = try? JSON.decoder.decode(PersistedSyncState.self, from: data) {
                state = s
            } else {
                state = PersistedSyncState()
            }
        } else {
            url = nil
            state = PersistedSyncState()
        }
        initialState = state
    }

    public static func defaultDirectory() throws -> URL {
        let fm = FileManager.default
        var dir = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("EVOLVSync", isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        return dir
    }

    public var current: PersistedSyncState { state }

    public func update(_ change: (inout PersistedSyncState) -> Void) throws {
        var next = state
        change(&next)
        guard next != state else { return }
        try write(next)
        state = next
    }

    private func write(_ s: PersistedSyncState) throws {
        guard let url else { return }
        let data = try JSON.encoder.encode(s)
        #if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: url, options: [.atomic])
        #endif
    }

    // MARK: Convenience

    public func anchor(for type: SyncTypeID) -> Data? { state.anchors[type] }

    public func setAnchor(_ data: Data?, for type: SyncTypeID) throws {
        try update { $0.anchors[type] = data }
    }

    public func appendHistory(_ report: SyncReport) throws {
        try update {
            $0.history.insert(report, at: 0)
            if $0.history.count > Self.historyLimit { $0.history.removeLast($0.history.count - Self.historyLimit) }
        }
    }

    /// Forget everything about the current connection (keeps nothing but the history).
    public func resetConnection(keepHistory: Bool = true) throws {
        try update {
            let history = keepHistory ? $0.history : []
            $0 = PersistedSyncState()
            $0.history = history
        }
    }
}
