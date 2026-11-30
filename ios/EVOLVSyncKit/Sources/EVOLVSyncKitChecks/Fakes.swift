import Foundation
@testable import EVOLVSyncKit

/// An in-memory stand-in for HealthKit with real anchored-query semantics:
/// every change (add or delete) gets an increasing sequence number, and an
/// anchor is the sequence number a reader has seen up to.
final class FakeHealthStore: HealthDataSource, @unchecked Sendable {
    struct Object {
        var seq: Int
        var uuid: String
        var type: SyncTypeID
        var start: Date
        var end: Date
        var value: Double
        var category: String?
        var source: String
        var deleted: Bool
    }

    private let lock = NSLock()
    private var objects: [Object] = []
    private var seq = 0
    var available = true
    var lockedDatabase = false
    var authorizationRequests: [[SyncTypeID]] = []
    var changeCalls = 0

    var isAvailable: Bool { available }

    func requestAuthorization(for types: [SyncTypeID]) async throws {
        lock.lock(); authorizationRequests.append(types); lock.unlock()
    }

    @discardableResult
    func add(_ type: SyncTypeID, start: Date, minutes: Double = 0, value: Double, category: String? = nil, source: String = "Apple Watch", uuid: String = UUID().uuidString) -> String {
        lock.lock(); defer { lock.unlock() }
        seq += 1
        objects.append(Object(seq: seq, uuid: uuid, type: type, start: start, end: start.addingTimeInterval(minutes * 60), value: value, category: category, source: source, deleted: false))
        return uuid
    }

    func delete(_ uuid: String) {
        lock.lock(); defer { lock.unlock() }
        guard let i = objects.firstIndex(where: { $0.uuid == uuid && !$0.deleted }) else { return }
        seq += 1
        objects[i].deleted = true
        objects[i].seq = seq
    }

    func changes(for type: SyncTypeID, anchor: Data?, start: Date?, end: Date?, limit: Int, calendar: DayCalendar) async throws -> ChangePage {
        lock.lock(); defer { lock.unlock() }
        changeCalls += 1
        if lockedDatabase { throw HealthSourceError.databaseLocked }
        var from = 0
        if let anchor {
            guard let s = String(data: anchor, encoding: .utf8), let n = Int(s) else { throw HealthSourceError.invalidAnchor }
            from = n
        }
        let relevant = objects
            .filter { $0.type == type && $0.seq > from }
            .filter { o in o.deleted || ((start.map { o.start >= $0 } ?? true) && (end.map { o.start < $0 } ?? true)) }
            .sorted { $0.seq < $1.seq }
        let pageObjects = Array(relevant.prefix(limit))
        let newSeq = pageObjects.last?.seq ?? max(from, objects.filter { $0.type == type }.map(\.seq).max() ?? from)
        var page = ChangePage(anchor: Data(String(newSeq).utf8), hasMore: relevant.count > limit)
        let live = pageObjects.filter { !$0.deleted }
        page.deletedIDs = pageObjects.filter(\.deleted).map(\.uuid)
        switch type.kind {
        case .samples:
            page.samples = live.map {
                SampleRecord(externalID: $0.uuid, sampleType: type.sampleType, date: calendar.day(for: $0.start), startAt: $0.start, endAt: $0.end, value: $0.value, unit: type.sampleUnit, categoryValue: $0.category, sourceName: $0.source, sourceBundleID: "com.apple.health")
            }
        case .workouts:
            page.workouts = live.map {
                WorkoutRecord(externalID: $0.uuid, activityType: "walking", workoutType: "walking", name: "Outdoor Walk", date: calendar.day(for: $0.start), startAt: $0.start, endAt: $0.end, durationSec: $0.end.timeIntervalSince($0.start), activeEnergyKcal: $0.value, basalEnergyKcal: 20, distanceKm: 1, avgHeartRate: 100, maxHeartRate: 120, indoor: false, sourceName: $0.source, sourceBundleID: "com.apple.health")
            }
        case .dailyStatistics:
            page.touchedDays = Set(live.flatMap { calendar.days(touching: $0.start, $0.end) })
        }
        return page
    }

    /// Sums live samples per day, like HKStatisticsCollectionQuery's cumulative sum.
    func dailyMetrics(for type: SyncTypeID, days: [LocalDay], calendar: DayCalendar) async throws -> [DailyMetricRecord] {
        lock.lock(); defer { lock.unlock() }
        guard let out = type.outputs.first(where: { $0.statistic == .sum }) else { return [] }
        let wanted = Set(days)
        var sums: [LocalDay: Double] = [:]
        for o in objects where o.type == type && !o.deleted {
            let d = calendar.day(for: o.start)
            if wanted.contains(d) { sums[d, default: 0] += o.value }
        }
        return sums.map { DailyMetricRecord(date: $0.key, metric: out.metric, value: $0.value, unit: out.unit, sources: ["Apple Watch"]) }.sorted { $0.date < $1.date }
    }
}

/// An in-memory EVOLV server with the same semantics as the SQL functions:
/// unique external ids per account, idempotent request ids, anchors stored in
/// the same "transaction" as data, disconnect and reset generation checks.
actor FakeServer: SyncAPI {
    var samples: [String: SampleRecord] = [:]
    var deletedIDs: Set<String> = []
    var workouts: [String: WorkoutRecord] = [:]
    var metrics: [MetricKey: Double] = [:]
    var anchors: [String: String] = [:]
    var runs: [UUID: SyncRunRecord] = [:]
    var applied: [UUID: IngestResult] = [:]
    var connected = true
    var generation = 0
    var integrationID = UUID()
    var timeZone: String? = "Asia/Kolkata"
    var ingestCalls = 0
    var concurrent = 0
    var maxConcurrent = 0
    var registrations: [RegistrationRequest] = []
    var disconnectCalls = 0
    var existed = false
    var previousHistoryStart: LocalDay?
    var historyStart: LocalDay?

    /// Fails the next n ingest calls before (or, with `afterCommit`, after) applying them.
    var failNextIngests = 0
    var failAfterCommit = false
    var failure: EVOLVError = .network("The network connection was lost.")
    var offline = false

    func setFailures(_ n: Int, afterCommit: Bool = false, error: EVOLVError = .network("The network connection was lost.")) {
        failNextIngests = n
        failAfterCommit = afterCommit
        failure = error
    }

    func set(connected: Bool? = nil, generation: Int? = nil, offline: Bool? = nil, timeZone: String?? = nil) {
        if let connected { self.connected = connected }
        if let generation { self.generation = generation }
        if let offline { self.offline = offline }
        if let timeZone { self.timeZone = timeZone }
    }

    func register(_ request: RegistrationRequest) async throws -> IntegrationInfo {
        if offline { throw EVOLVError.network("offline") }
        registrations.append(request)
        let info = IntegrationInfo(id: integrationID, connectionStatus: "connected", resetGeneration: generation, historyStart: request.historyStart, existed: existed, previousHistoryStart: previousHistoryStart)
        existed = true
        previousHistoryStart = request.historyStart
        historyStart = request.historyStart
        connected = true
        return info
    }

    func integration(id: UUID) async throws -> IntegrationInfo? {
        if offline { throw EVOLVError.network("offline") }
        guard id == integrationID else { return nil }
        return IntegrationInfo(id: id, connectionStatus: connected ? "connected" : "disconnected", resetGeneration: generation, historyStart: historyStart)
    }

    func profileTimeZone() async throws -> String? {
        if offline { throw EVOLVError.network("offline") }
        return timeZone
    }

    func serverAnchors(integrationID: UUID) async throws -> [SyncTypeID: Data] {
        var out: [SyncTypeID: Data] = [:]
        for (k, v) in anchors { if let t = SyncTypeID(rawValue: k), let d = Data(base64Encoded: v) { out[t] = d } }
        return out
    }

    func ingest(_ batch: IngestBatch) async throws -> IngestResult {
        ingestCalls += 1
        concurrent += 1
        maxConcurrent = max(maxConcurrent, concurrent)
        defer { concurrent -= 1 }
        await Task.yield()
        if offline { throw EVOLVError.network("offline") }
        if let prior = applied[batch.requestID] { return prior }
        if failNextIngests > 0, !failAfterCommit {
            failNextIngests -= 1
            throw failure
        }
        guard batch.integrationID == integrationID else { throw EVOLVError.notRegistered }
        guard connected else { throw EVOLVError.disconnected }
        guard batch.resetGeneration == generation else { throw EVOLVError.resetRequired }
        var r = IngestResult()
        for s in batch.samples {
            if let old = samples[s.externalID], !deletedIDs.contains(s.externalID) {
                if old == s { r.skipped += 1 } else { r.updated += 1 }
            } else if samples[s.externalID] != nil {
                r.updated += 1
            } else {
                r.inserted += 1
            }
            samples[s.externalID] = s
            deletedIDs.remove(s.externalID)
        }
        for w in batch.workouts {
            if let old = workouts[w.externalID] { if old == w { r.skipped += 1 } else { r.updated += 1 } } else { r.inserted += 1 }
            workouts[w.externalID] = w
        }
        for id in batch.deleted where (samples[id] != nil || workouts[id] != nil) && !deletedIDs.contains(id) {
            deletedIDs.insert(id)
            r.deleted += 1
        }
        for m in batch.dailyMetrics {
            let k = MetricKey(date: m.date, metric: m.metric)
            if let old = metrics[k] { if old == m.value { r.skipped += 1 } else { r.updated += 1 } } else { r.inserted += 1 }
            metrics[k] = m.value
        }
        for k in batch.deleteDailyMetrics where metrics.removeValue(forKey: k) != nil { r.deleted += 1 }
        if let t = batch.dataType { anchors[t] = batch.anchor }
        applied[batch.requestID] = r
        if failNextIngests > 0, failAfterCommit {
            failNextIngests -= 1
            throw failure // committed, but the response never arrived
        }
        return r
    }

    func recordRun(_ run: SyncRunRecord) async throws {
        if offline { throw EVOLVError.network("offline") }
        runs[run.id] = run
    }

    func disconnect(integrationID: UUID) async throws {
        if offline { throw EVOLVError.network("offline") }
        disconnectCalls += 1
        connected = false
    }

    var liveSamples: [SampleRecord] { samples.values.filter { !deletedIDs.contains($0.externalID) } }
}

struct FakeSession: SessionProvider {
    let user: String?
    func currentUserID() async -> String? { user }
}

final class FakeReachability: Reachability, @unchecked Sendable {
    var isOnline = true
}

final class Clock: @unchecked Sendable {
    var now: Date
    init(_ now: Date) { self.now = now }
}

/// Scripted HTTP responses for the auth and REST clients.
final class FakeTransport: HTTPTransport, @unchecked Sendable {
    var requests: [URLRequest] = []
    var handler: (URLRequest) -> (Int, String)

    init(handler: @escaping (URLRequest) -> (Int, String)) {
        self.handler = handler
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        requests.append(request)
        let (status, body) = handler(request)
        if status == 0 { throw EVOLVError.network("offline") }
        return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
    }
}
