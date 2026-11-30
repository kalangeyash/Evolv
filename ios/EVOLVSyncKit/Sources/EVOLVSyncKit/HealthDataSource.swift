import Foundation

/// One page of changes from an anchored query.
public struct ChangePage: Sendable {
    /// For `.samples` types.
    public var samples: [SampleRecord]
    /// For `.workouts`.
    public var workouts: [WorkoutRecord]
    /// For `.dailyStatistics` types: local days whose totals may have changed.
    public var touchedDays: Set<LocalDay>
    /// HealthKit UUIDs of deleted samples / workouts.
    public var deletedIDs: [String]
    /// The archived anchor after this page.
    public var anchor: Data?
    /// More changes are waiting (the page was full).
    public var hasMore: Bool

    public init(samples: [SampleRecord] = [], workouts: [WorkoutRecord] = [], touchedDays: Set<LocalDay> = [], deletedIDs: [String] = [], anchor: Data?, hasMore: Bool) {
        self.samples = samples
        self.workouts = workouts
        self.touchedDays = touchedDays
        self.deletedIDs = deletedIDs
        self.anchor = anchor
        self.hasMore = hasMore
    }

    public var isEmpty: Bool { samples.isEmpty && workouts.isEmpty && touchedDays.isEmpty && deletedIDs.isEmpty }
}

public enum HealthSourceError: Error, LocalizedError, Equatable, Sendable {
    /// Health data is not available on this device (iPad without Health, Mac).
    case unavailable
    /// The stored anchor could not be decoded or was refused by HealthKit.
    case invalidAnchor
    /// The device is locked: HealthKit's store is encrypted until unlock.
    case databaseLocked
    /// The data type does not exist on this iOS version.
    case unsupportedType
    case failed(String)

    public var errorDescription: String? {
        switch self {
        case .unavailable: return "Apple Health is not available on this device."
        case .invalidAnchor: return "The saved sync position could not be used."
        case .databaseLocked: return "Apple Health data is protected while your iPhone is locked."
        case .unsupportedType: return "This data type is not supported on this version of iOS."
        case .failed(let m): return m
        }
    }
}

/// Reads Apple Health. Implemented with HealthKit on iPhone; faked in tests.
public protocol HealthDataSource: Sendable {
    var isAvailable: Bool { get }

    /// Shows Apple's permission sheet for these types (read only). HealthKit
    /// never reveals whether reading was allowed; denied types simply return
    /// no data, so the app cannot (and does not) claim access was granted.
    func requestAuthorization(for types: [SyncTypeID]) async throws

    /// Changes since `anchor` (nil = everything), limited to samples starting
    /// in [start, end) when given, at most `limit` objects per page.
    func changes(for type: SyncTypeID, anchor: Data?, start: Date?, end: Date?, limit: Int, calendar: DayCalendar) async throws -> ChangePage

    /// HealthKit's daily statistics for these days (only days that have data are returned).
    func dailyMetrics(for type: SyncTypeID, days: [LocalDay], calendar: DayCalendar) async throws -> [DailyMetricRecord]
}

/// Whether the network is reachable (NWPathMonitor in the app).
public protocol Reachability: Sendable {
    var isOnline: Bool { get }
}

public struct AlwaysOnline: Reachability {
    public init() {}
    public var isOnline: Bool { true }
}
