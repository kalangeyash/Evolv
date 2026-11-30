import Foundation

// MARK: - Records sent to EVOLV (JSON keys match supabase/migrations/20261201000000_apple_health.sql)

/// A HealthKit sample, normalized. `value` is in the type's EVOLV unit.
public struct SampleRecord: Codable, Sendable, Equatable {
    public var externalID: String
    public var sampleType: String
    public var date: LocalDay
    public var startAt: Date
    public var endAt: Date
    public var value: Double?
    public var unit: String?
    public var categoryValue: String?
    public var sourceName: String?
    public var sourceBundleID: String?
    public var device: [String: String]?
    public var metadata: [String: JSONValue]?

    public init(externalID: String, sampleType: String, date: LocalDay, startAt: Date, endAt: Date, value: Double?, unit: String?, categoryValue: String? = nil, sourceName: String? = nil, sourceBundleID: String? = nil, device: [String: String]? = nil, metadata: [String: JSONValue]? = nil) {
        self.externalID = externalID
        self.sampleType = sampleType
        self.date = date
        self.startAt = startAt
        self.endAt = endAt
        self.value = value
        self.unit = unit
        self.categoryValue = categoryValue
        self.sourceName = sourceName
        self.sourceBundleID = sourceBundleID
        self.device = device
        self.metadata = metadata
    }

    enum CodingKeys: String, CodingKey {
        case externalID = "external_id", sampleType = "sample_type", date, startAt = "start_at", endAt = "end_at", value, unit
        case categoryValue = "category_value", sourceName = "source_name", sourceBundleID = "source_bundle_id", device, metadata
    }
}

/// An HKWorkout with its statistics. Sets and reps are never invented: HealthKit does not record them.
public struct WorkoutRecord: Codable, Sendable, Equatable {
    public var externalID: String
    public var activityType: String
    public var workoutType: String
    public var name: String
    public var date: LocalDay
    public var startAt: Date
    public var endAt: Date
    public var durationSec: Double?
    public var activeEnergyKcal: Double?
    public var basalEnergyKcal: Double?
    /// active + basal, only when HealthKit provides both. Never active added to a total.
    public var totalEnergyKcal: Double?
    public var distanceKm: Double?
    public var avgHeartRate: Double?
    public var maxHeartRate: Double?
    public var indoor: Bool?
    public var sourceName: String?
    public var sourceBundleID: String?
    public var device: [String: String]?
    public var metadata: [String: JSONValue]?

    public init(externalID: String, activityType: String, workoutType: String, name: String, date: LocalDay, startAt: Date, endAt: Date, durationSec: Double?, activeEnergyKcal: Double?, basalEnergyKcal: Double?, distanceKm: Double?, avgHeartRate: Double?, maxHeartRate: Double?, indoor: Bool?, sourceName: String?, sourceBundleID: String?, device: [String: String]? = nil, metadata: [String: JSONValue]? = nil) {
        self.externalID = externalID
        self.activityType = activityType
        self.workoutType = workoutType
        self.name = name
        self.date = date
        self.startAt = startAt
        self.endAt = endAt
        self.durationSec = durationSec
        self.activeEnergyKcal = activeEnergyKcal
        self.basalEnergyKcal = basalEnergyKcal
        if let a = activeEnergyKcal, let b = basalEnergyKcal { self.totalEnergyKcal = a + b } else { self.totalEnergyKcal = nil }
        self.distanceKm = distanceKm
        self.avgHeartRate = avgHeartRate
        self.maxHeartRate = maxHeartRate
        self.indoor = indoor
        self.sourceName = sourceName
        self.sourceBundleID = sourceBundleID
        self.device = device
        self.metadata = metadata
    }

    enum CodingKeys: String, CodingKey {
        case externalID = "external_id", activityType = "activity_type", workoutType = "workout_type", name, date
        case startAt = "start_at", endAt = "end_at", durationSec = "duration_sec", activeEnergyKcal = "active_energy_kcal"
        case basalEnergyKcal = "basal_energy_kcal", totalEnergyKcal = "total_energy_kcal", distanceKm = "distance_km"
        case avgHeartRate = "avg_heart_rate", maxHeartRate = "max_heart_rate", indoor
        case sourceName = "source_name", sourceBundleID = "source_bundle_id", device, metadata
    }
}

/// One day's value of one metric, as computed by HealthKit.
public struct DailyMetricRecord: Codable, Sendable, Equatable, Hashable {
    public var date: LocalDay
    public var metric: String
    public var value: Double
    public var unit: String
    public var sources: [String]

    public init(date: LocalDay, metric: String, value: Double, unit: String, sources: [String] = []) {
        self.date = date
        self.metric = metric
        self.value = value
        self.unit = unit
        self.sources = sources
    }
}

public struct MetricKey: Codable, Sendable, Hashable {
    public var date: LocalDay
    public var metric: String
    public init(date: LocalDay, metric: String) {
        self.date = date
        self.metric = metric
    }
}

/// One atomic upload (evolv_health_ingest). The anchor is stored by the
/// server in the same transaction as the records it covers.
public struct IngestBatch: Encodable, Sendable {
    public var requestID: UUID = UUID()
    public var integrationID: UUID
    public var resetGeneration: Int
    public var dataType: String?
    public var anchor: String?
    public var samples: [SampleRecord] = []
    public var workouts: [WorkoutRecord] = []
    public var deleted: [String] = []
    public var dailyMetrics: [DailyMetricRecord] = []
    public var deleteDailyMetrics: [MetricKey] = []

    public init(integrationID: UUID, resetGeneration: Int, dataType: String?, anchor: String?) {
        self.integrationID = integrationID
        self.resetGeneration = resetGeneration
        self.dataType = dataType
        self.anchor = anchor
    }

    public var recordCount: Int { samples.count + workouts.count + deleted.count + dailyMetrics.count + deleteDailyMetrics.count }

    enum CodingKeys: String, CodingKey {
        case requestID = "request_id", integrationID = "integration_id", resetGeneration = "reset_generation"
        case dataType = "data_type", anchor, samples, workouts, deleted
        case dailyMetrics = "daily_metrics", deleteDailyMetrics = "delete_daily_metrics"
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(requestID, forKey: .requestID)
        try c.encode(integrationID, forKey: .integrationID)
        try c.encode(resetGeneration, forKey: .resetGeneration)
        try c.encodeIfPresent(dataType, forKey: .dataType)
        // The anchor key is sent only with a data type; an explicit null clears it.
        if dataType != nil { try c.encode(anchor, forKey: .anchor) }
        try c.encode(samples, forKey: .samples)
        try c.encode(workouts, forKey: .workouts)
        try c.encode(deleted, forKey: .deleted)
        try c.encode(dailyMetrics, forKey: .dailyMetrics)
        try c.encode(deleteDailyMetrics, forKey: .deleteDailyMetrics)
    }
}

public struct IngestResult: Codable, Sendable, Equatable {
    public var inserted: Int
    public var updated: Int
    public var deleted: Int
    public var skipped: Int

    public init(inserted: Int = 0, updated: Int = 0, deleted: Int = 0, skipped: Int = 0) {
        self.inserted = inserted
        self.updated = updated
        self.deleted = deleted
        self.skipped = skipped
    }

    public static func + (a: IngestResult, b: IngestResult) -> IngestResult {
        IngestResult(inserted: a.inserted + b.inserted, updated: a.updated + b.updated, deleted: a.deleted + b.deleted, skipped: a.skipped + b.skipped)
    }
}

/// Minimal JSON value for metadata.
public enum JSONValue: Codable, Sendable, Equatable {
    case string(String), number(Double), bool(Bool)

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let b = try? c.decode(Bool.self) { self = .bool(b) } else if let n = try? c.decode(Double.self) { self = .number(n) } else { self = .string(try c.decode(String.self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        }
    }
}

// MARK: - Integration

public struct IntegrationInfo: Codable, Sendable, Equatable {
    public var id: UUID
    public var connectionStatus: String
    public var resetGeneration: Int
    public var historyStart: LocalDay?
    /// Registration only: the row existed before (a reconnect or reinstall).
    public var existed: Bool?
    /// Registration only: the history start the server's anchors were built for.
    public var previousHistoryStart: LocalDay?

    public init(id: UUID, connectionStatus: String, resetGeneration: Int, historyStart: LocalDay?, existed: Bool? = nil, previousHistoryStart: LocalDay? = nil) {
        self.id = id
        self.connectionStatus = connectionStatus
        self.resetGeneration = resetGeneration
        self.historyStart = historyStart
        self.existed = existed
        self.previousHistoryStart = previousHistoryStart
    }

    public var isConnected: Bool { connectionStatus == "connected" }

    enum CodingKeys: String, CodingKey {
        case id, connectionStatus = "connection_status", resetGeneration = "reset_generation", historyStart = "history_start"
        case existed, previousHistoryStart = "previous_history_start"
    }
}

public struct RegistrationRequest: Sendable {
    public var installationID: String
    public var deviceName: String?
    public var deviceModel: String?
    public var osVersion: String?
    public var appVersion: String?
    public var historyStart: LocalDay?
    public var enabledTypes: [SyncTypeID]

    public init(installationID: String, deviceName: String?, deviceModel: String?, osVersion: String?, appVersion: String?, historyStart: LocalDay?, enabledTypes: [SyncTypeID]) {
        self.installationID = installationID
        self.deviceName = deviceName
        self.deviceModel = deviceModel
        self.osVersion = osVersion
        self.appVersion = appVersion
        self.historyStart = historyStart
        self.enabledTypes = enabledTypes
    }
}

// MARK: - Runs and reports

public enum SyncTrigger: String, Codable, Sendable {
    case manual, background, foreground, initial, backfill, retry
}

/// The status stored on the server (health_sync_runs.status).
public enum RunStatus: String, Codable, Sendable {
    case success, warning, failed
    case noChanges = "no_changes"
}

/// What the user sees after a run.
public enum SyncOutcome: String, Codable, Sendable {
    case completed
    case completedWithWarnings
    case noNewData
    case failed
    case authenticationRequired
    case notConnected
    case disconnectedRemotely
    case offline
    case healthUnavailable
    /// The iPhone was locked: HealthKit data is encrypted until it is unlocked.
    case deviceLocked

    public var title: String {
        switch self {
        case .completed: return "Completed"
        case .completedWithWarnings: return "Completed with warnings"
        case .noNewData: return "No new data"
        case .failed: return "Failed"
        case .authenticationRequired: return "Sign in required"
        case .notConnected: return "Not connected"
        case .disconnectedRemotely: return "Disconnected from EVOLV"
        case .offline: return "Offline"
        case .healthUnavailable: return "Apple Health unavailable"
        case .deviceLocked: return "Waiting for unlock"
        }
    }

    public var runStatus: RunStatus? {
        switch self {
        case .completed: return .success
        case .completedWithWarnings, .deviceLocked: return .warning
        case .noNewData: return .noChanges
        case .failed, .authenticationRequired, .offline: return .failed
        case .notConnected, .disconnectedRemotely, .healthUnavailable: return nil
        }
    }

    /// Worth retrying automatically later.
    public var isRetryable: Bool {
        switch self {
        case .failed, .offline, .completedWithWarnings, .deviceLocked: return true
        default: return false
        }
    }
}

public enum TypeStatus: String, Codable, Sendable {
    case ok, failed, pending
}

public struct TypeOutcome: Codable, Sendable, Equatable {
    public var type: SyncTypeID
    public var status: TypeStatus
    public var result: IngestResult
    public var error: String?

    public init(type: SyncTypeID, status: TypeStatus, result: IngestResult = IngestResult(), error: String? = nil) {
        self.type = type
        self.status = status
        self.result = result
        self.error = error
    }
}

public struct SyncReport: Codable, Sendable, Identifiable, Equatable {
    public var id: UUID
    public var trigger: SyncTrigger
    public var startedAt: Date
    public var finishedAt: Date
    public var outcome: SyncOutcome
    public var totals: IngestResult
    public var failed: Int
    public var types: [TypeOutcome]
    public var message: String?
    /// True only when the server confirmed every upload in this run.
    public var serverConfirmed: Bool

    public init(id: UUID = UUID(), trigger: SyncTrigger, startedAt: Date, finishedAt: Date, outcome: SyncOutcome, totals: IngestResult = IngestResult(), failed: Int = 0, types: [TypeOutcome] = [], message: String? = nil, serverConfirmed: Bool = false) {
        self.id = id
        self.trigger = trigger
        self.startedAt = startedAt
        self.finishedAt = finishedAt
        self.outcome = outcome
        self.totals = totals
        self.failed = failed
        self.types = types
        self.message = message
        self.serverConfirmed = serverConfirmed
    }

    public var duration: TimeInterval { finishedAt.timeIntervalSince(startedAt) }
    public var pendingTypes: [SyncTypeID] { types.filter { $0.status == .pending }.map(\.type) }
    public var failedTypes: [TypeOutcome] { types.filter { $0.status == .failed } }
}

/// A run as recorded on the server (evolv_health_record_run).
public struct SyncRunRecord: Codable, Sendable, Equatable {
    public struct TypeRow: Codable, Sendable, Equatable {
        public var dataType: String
        public var status: String
        public var error: String?
        enum CodingKeys: String, CodingKey { case dataType = "data_type", status, error }
    }

    public struct Detail: Codable, Sendable, Equatable {
        public var dataType: String
        public var status: String
        public var inserted: Int
        public var updated: Int
        public var deleted: Int
        public var skipped: Int
        public var error: String?
    }

    public struct Details: Codable, Sendable, Equatable {
        public var types: [Detail]
        public var pendingTypes: [String]
    }

    public var id: UUID
    public var integrationID: UUID
    public var trigger: String
    public var status: String
    public var startedAt: Date
    public var finishedAt: Date
    public var durationMs: Int
    public var inserted: Int
    public var updated: Int
    public var deleted: Int
    public var skipped: Int
    public var failed: Int
    public var error: String?
    public var details: Details
    public var types: [TypeRow]

    enum CodingKeys: String, CodingKey {
        case id, integrationID = "integration_id", trigger, status, startedAt = "started_at", finishedAt = "finished_at"
        case durationMs = "duration_ms", inserted, updated, deleted, skipped, failed, error, details, types
    }

    public init?(report: SyncReport, integrationID: UUID) {
        guard let status = report.outcome.runStatus else { return nil }
        self.id = report.id
        self.integrationID = integrationID
        self.trigger = report.trigger.rawValue
        self.status = status.rawValue
        self.startedAt = report.startedAt
        self.finishedAt = report.finishedAt
        self.durationMs = max(0, Int(report.duration * 1000))
        self.inserted = report.totals.inserted
        self.updated = report.totals.updated
        self.deleted = report.totals.deleted
        self.skipped = report.totals.skipped
        self.failed = report.failed
        self.error = report.message.map { String($0.prefix(2000)) }
        self.details = Details(
            types: report.types.map { Detail(dataType: $0.type.rawValue, status: $0.status.rawValue, inserted: $0.result.inserted, updated: $0.result.updated, deleted: $0.result.deleted, skipped: $0.result.skipped, error: $0.error) },
            pendingTypes: report.pendingTypes.map(\.rawValue)
        )
        self.types = report.types.map { TypeRow(dataType: $0.type.rawValue, status: $0.status.rawValue, error: $0.error) }
    }
}

// MARK: - Progress

public struct SyncProgress: Sendable, Equatable {
    public enum Phase: String, Sendable {
        case checkingAccount, checkingPermissions, fetching, uploading, finishing
    }

    public var phase: Phase
    public var type: SyncTypeID?
    public var typeIndex: Int
    public var typeCount: Int
    public var recordsUploaded: Int

    public init(phase: Phase, type: SyncTypeID? = nil, typeIndex: Int = 0, typeCount: Int = 0, recordsUploaded: Int = 0) {
        self.phase = phase
        self.type = type
        self.typeIndex = typeIndex
        self.typeCount = typeCount
        self.recordsUploaded = recordsUploaded
    }

    public var fraction: Double {
        guard typeCount > 0 else { return 0 }
        return min(1, Double(typeIndex) / Double(typeCount))
    }

    public var label: String {
        switch phase {
        case .checkingAccount: return "Checking your EVOLV account"
        case .checkingPermissions: return "Checking Apple Health access"
        case .fetching: return "Reading \(type?.title.lowercased() ?? "health data")"
        case .uploading: return "Uploading \(type?.title.lowercased() ?? "records")"
        case .finishing: return "Finishing"
        }
    }
}
