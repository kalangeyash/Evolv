import Foundation
@testable import EVOLVSyncKit

/// A tiny test harness so the same checks run with only the Command Line Tools
/// (`swift run evolv-sync-checks`) and under XCTest in Xcode (`swift test`).
final class CheckRunner: @unchecked Sendable {
    private(set) var passed = 0
    private(set) var failures: [String] = []
    private var current = ""

    func expect(_ condition: Bool, _ message: String, line: Int = #line) {
        if !condition { failures.append("\(current): \(message) (line \(line))") }
    }

    func equal<T: Equatable>(_ a: T, _ b: T, _ message: String = "", line: Int = #line) {
        if a != b { failures.append("\(current): \(message) expected \(b), got \(a) (line \(line))") }
    }

    func check(_ name: String, _ body: () async throws -> Void) async {
        current = name
        let before = failures.count
        do { try await body() } catch { failures.append("\(name): threw \(error)") }
        if failures.count == before {
            passed += 1
            print("  ✓ \(name)")
        } else {
            print("  ✗ \(name)")
        }
    }
}

let IST = DayCalendar(identifier: "Asia/Kolkata")
let user = "user-a"

func date(_ s: String) -> Date { JSON.isoNoFraction.date(from: s)! }

struct Rig {
    let health = FakeHealthStore()
    let server = FakeServer()
    let store = SyncStore(directory: nil)
    let reach = FakeReachability()
    let clock = Clock(date("2026-11-30T12:00:00Z"))
    var engine: SyncEngine!

    init(user: String? = "user-a", limits: SyncEngine.Limits = SyncEngine.Limits()) {
        let clock = self.clock
        engine = SyncEngine(source: health, api: server, store: store, session: FakeSession(user: user), reachability: reach, limits: limits, now: { clock.now }, pause: { _ in })
    }

    func connect(_ types: [SyncTypeID], range: HistoryRange = .days30) async throws {
        try await engine.connect(range: range, enabledTypes: types, installationID: "install-1", deviceName: "iPhone", deviceModel: "iPhone16,2", osVersion: "26.1", appVersion: "1.0.0")
    }
}

func smallPages() -> SyncEngine.Limits {
    var l = SyncEngine.Limits()
    l.samplesPerPage = 2
    l.workoutsPerPage = 2
    l.statisticSamplesPerPage = 2
    return l
}

public func runAllChecks() async -> Bool {
    let r = CheckRunner()
    print("EVOLVSyncKit checks")

    // MARK: Days and timezones

    await r.check("local days follow the profile timezone, not UTC") {
        r.equal(IST.day(for: date("2026-11-29T20:00:00Z")).description, "2026-11-30")
        r.equal(DayCalendar(identifier: "America/New_York").day(for: date("2026-11-29T20:00:00Z")).description, "2026-11-29")
        r.equal(IST.time(of: date("2026-11-29T20:00:00Z")), "01:30")
        r.equal(IST.days(touching: date("2026-11-29T17:30:00Z"), date("2026-11-29T19:30:00Z")).map(\.description), ["2026-11-29", "2026-11-30"])
        r.equal(IST.days(touching: date("2026-11-29T18:30:00Z"), date("2026-11-29T18:30:00Z")).map(\.description), ["2026-11-30"], "instant at local midnight")
        let runs = IST.contiguousRuns([LocalDay("2026-11-03")!, LocalDay("2026-11-01")!, LocalDay("2026-11-02")!, LocalDay("2026-11-07")!])
        r.equal(runs.map { "\($0.lowerBound)…\($0.upperBound)" }, ["2026-11-01…2026-11-03", "2026-11-07…2026-11-07"])
        r.equal(IST.days(from: LocalDay("2026-12-30")!, through: LocalDay("2027-01-02")!).count, 4)
        r.equal(HistoryRange.days7.startDay(today: LocalDay("2026-11-30")!, calendar: IST)?.description, "2026-11-24")
        r.expect(HistoryRange.all.startDay(today: LocalDay("2026-11-30")!, calendar: IST) == nil, "all history has no start")
    }

    // MARK: Configuration

    await r.check("only public keys are accepted") {
        r.expect((try? EVOLVConfiguration.assertPublicKey("sb_publishable_abc")) != nil, "publishable ok")
        r.expect((try? EVOLVConfiguration.assertPublicKey("sb_secret_abc")) == nil, "secret refused")
        let service = "x." + Data(#"{"role":"service_role"}"#.utf8).base64EncodedString() + ".y"
        r.expect((try? EVOLVConfiguration.assertPublicKey(service)) == nil, "service role JWT refused")
        let anon = "x." + Data(#"{"role":"anon"}"#.utf8).base64EncodedString() + ".y"
        r.expect((try? EVOLVConfiguration.assertPublicKey(anon)) != nil, "anon JWT ok")
    }

    // MARK: Wire format

    await r.check("ingest payload uses the server's column names and formats") {
        var b = IngestBatch(integrationID: UUID(), resetGeneration: 2, dataType: "body_mass", anchor: nil)
        b.samples = [SampleRecord(externalID: "A", sampleType: "body_mass", date: LocalDay("2026-11-30")!, startAt: date("2026-11-30T01:40:00Z"), endAt: date("2026-11-30T01:40:00Z"), value: 88.2, unit: "kg", sourceName: "Scale", sourceBundleID: "com.scale", device: ["model": "S1"], metadata: ["was_user_entered": .bool(false)])]
        b.workouts = [WorkoutRecord(externalID: "W", activityType: "walking", workoutType: "walking", name: "Outdoor Walk", date: LocalDay("2026-11-25")!, startAt: date("2026-11-25T13:00:00Z"), endAt: date("2026-11-25T13:30:00Z"), durationSec: 1800, activeEnergyKcal: 120, basalEnergyKcal: 40, distanceKm: 1.24, avgHeartRate: 110, maxHeartRate: 131, indoor: false, sourceName: "Watch", sourceBundleID: "com.apple")]
        b.dailyMetrics = [DailyMetricRecord(date: LocalDay("2026-11-30")!, metric: "steps", value: 10509, unit: "count", sources: ["Watch"])]
        b.deleteDailyMetrics = [MetricKey(date: LocalDay("2026-11-29")!, metric: "steps")]
        b.deleted = ["X"]
        let json = try JSONSerialization.jsonObject(with: JSON.encoder.encode(b)) as! [String: Any]
        r.equal(Set(json.keys), ["request_id", "integration_id", "reset_generation", "data_type", "anchor", "samples", "workouts", "deleted", "daily_metrics", "delete_daily_metrics"])
        r.expect(json["anchor"] is NSNull, "explicit null anchor with a data type")
        let s = (json["samples"] as! [[String: Any]])[0]
        r.equal(Set(s.keys), ["external_id", "sample_type", "date", "start_at", "end_at", "value", "unit", "source_name", "source_bundle_id", "device", "metadata"])
        r.equal(s["date"] as? String, "2026-11-30")
        r.equal(s["start_at"] as? String, "2026-11-30T01:40:00.000Z")
        let w = (json["workouts"] as! [[String: Any]])[0]
        r.equal(w["total_energy_kcal"] as? Double, 160, "total = active + basal")
        r.expect(w["sets"] == nil && w["reps"] == nil, "no invented sets")
        let m = (json["daily_metrics"] as! [[String: Any]])[0]
        r.equal(Set(m.keys), ["date", "metric", "value", "unit", "sources"])
        let noType = try JSONSerialization.jsonObject(with: JSON.encoder.encode(IngestBatch(integrationID: UUID(), resetGeneration: 0, dataType: nil, anchor: nil))) as! [String: Any]
        r.expect(noType["anchor"] == nil && noType["data_type"] == nil, "no anchor key without a data type")
    }

    await r.check("workout energy total is only active + basal when both exist") {
        let w = WorkoutRecord(externalID: "W", activityType: "x", workoutType: "other", name: "W", date: LocalDay("2026-11-25")!, startAt: Date(), endAt: Date(), durationSec: 60, activeEnergyKcal: 100, basalEnergyKcal: nil, distanceKm: nil, avgHeartRate: nil, maxHeartRate: nil, indoor: nil, sourceName: nil, sourceBundleID: nil)
        r.expect(w.totalEnergyKcal == nil, "no total from active alone")
    }

    await r.check("run records carry counts and per-type status only") {
        let rep = SyncReport(trigger: .manual, startedAt: date("2026-11-30T10:00:00Z"), finishedAt: date("2026-11-30T10:00:03Z"), outcome: .completedWithWarnings, totals: IngestResult(inserted: 3, updated: 1, deleted: 0, skipped: 2), failed: 1, types: [TypeOutcome(type: .bodyMass, status: .ok, result: IngestResult(inserted: 3)), TypeOutcome(type: .stepCount, status: .failed, error: "boom")], message: "1 failed")
        let rec = SyncRunRecord(report: rep, integrationID: UUID())!
        let json = try JSONSerialization.jsonObject(with: JSON.encoder.encode(rec)) as! [String: Any]
        r.equal(json["status"] as? String, "warning")
        r.equal(json["duration_ms"] as? Int, 3000)
        r.equal((json["types"] as! [[String: Any]]).map { $0["data_type"] as! String }, ["body_mass", "step_count"])
        r.expect(SyncRunRecord(report: SyncReport(trigger: .manual, startedAt: Date(), finishedAt: Date(), outcome: .notConnected), integrationID: UUID()) == nil, "not-connected runs are not recorded")
    }

    await r.check("server timestamps with microseconds are parsed") {
        r.expect(JSON.parsePostgres("2026-11-30T10:00:00.123456+00:00") != nil, "microseconds")
        r.expect(JSON.parsePostgres("2026-11-30T10:00:00.1+05:30") != nil, "one digit")
    }

    // MARK: Engine: import

    await r.check("first import pages through history and moves the anchor only with confirmed uploads") {
        let rig = Rig(limits: smallPages())
        for i in 0..<5 { rig.health.add(.bodyMass, start: date("2026-11-2\(i)T01:00:00Z"), value: 88 - Double(i) / 10) }
        try await rig.connect([.bodyMass])
        let rep = await rig.engine.sync(trigger: .initial)
        r.equal(rep.outcome, .completed)
        r.equal(rep.totals.inserted, 5)
        r.expect(rep.serverConfirmed, "server confirmed")
        r.equal(await rig.server.ingestCalls, 3, "3 pages of ≤2")
        r.equal(await rig.server.liveSamples.count, 5)
        let local = await rig.store.anchor(for: .bodyMass).flatMap { String(data: $0, encoding: .utf8) }
        r.equal(local, "5")
        r.equal(await rig.server.anchors["body_mass"].flatMap { Data(base64Encoded: $0) }.flatMap { String(data: $0, encoding: .utf8) }, "5", "server anchor stored with data")
        r.expect(await rig.store.current.initialImportCompleted, "initial import completed")
        r.equal(await rig.server.runs.count, 1, "run recorded on the server")
        r.equal(rig.health.authorizationRequests.count, 0, "engine never asks for permission itself")
    }

    await r.check("a second Sync Now with nothing new uploads nothing and creates no duplicates") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88)
        try await rig.connect([.bodyMass, .stepCount])
        _ = await rig.engine.sync(trigger: .initial)
        let calls = await rig.server.ingestCalls
        let rep = await rig.engine.sync(trigger: .manual)
        r.equal(rep.outcome, .noNewData)
        r.equal(await rig.server.ingestCalls, calls, "no upload")
        r.equal(await rig.server.liveSamples.count, 1)
    }

    await r.check("samples are dated in the EVOLV profile timezone") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T20:00:00Z"), value: 88) // 01:30 IST on 30 Nov
        try await rig.connect([.bodyMass])
        _ = await rig.engine.sync(trigger: .initial)
        r.equal(await rig.server.liveSamples.first?.date.description, "2026-11-30")
    }

    // MARK: Engine: failures and recovery

    await r.check("a failed upload keeps the anchor; the next run resends and loses nothing") {
        let rig = Rig(limits: smallPages())
        for i in 0..<4 { rig.health.add(.bodyMass, start: date("2026-11-2\(i)T01:00:00Z"), value: 80 + Double(i)) }
        try await rig.connect([.bodyMass])
        await rig.server.setFailures(0)
        // First page succeeds, then the connection drops for every retry of page 2.
        let first = await rig.engine.sync(trigger: .initial)
        r.equal(first.outcome, .completed)
        rig.health.add(.bodyMass, start: date("2026-11-28T01:00:00Z"), value: 90)
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 91)
        await rig.server.setFailures(3) // more than the 2 in-run retries
        let failed = await rig.engine.sync(trigger: .manual)
        r.equal(failed.outcome, .offline)
        r.expect(!failed.serverConfirmed, "not confirmed")
        r.equal(await rig.store.anchor(for: .bodyMass).flatMap { String(data: $0, encoding: .utf8) }, "4", "anchor unchanged")
        let st = await rig.store.current
        r.equal(st.pendingTypes, [.bodyMass])
        r.expect(st.retry.nextAttemptAt != nil && st.retry.attempts == 1, "retry scheduled")
        r.equal(st.outbox.count, 0, "failed run still recorded once online")
        await rig.server.setFailures(0)
        let ok = await rig.engine.sync(trigger: .retry)
        r.equal(ok.outcome, .completed)
        r.equal(await rig.server.liveSamples.count, 6, "nothing lost")
        r.equal(await rig.store.current.retry, RetryState(), "retry state cleared")
    }

    await r.check("a response lost after the server committed is not applied twice") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88)
        try await rig.connect([.bodyMass])
        await rig.server.setFailures(1, afterCommit: true)
        let rep = await rig.engine.sync(trigger: .initial)
        r.equal(rep.outcome, .completed)
        r.equal(rep.totals.inserted, 1, "counted once")
        r.equal(await rig.server.liveSamples.count, 1)
    }

    await r.check("a corrupt anchor restarts the type without duplicates") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88)
        try await rig.connect([.bodyMass])
        _ = await rig.engine.sync(trigger: .initial)
        try await rig.store.setAnchor(Data([0xFF, 0x00]), for: .bodyMass)
        let rep = await rig.engine.sync(trigger: .manual)
        r.expect(rep.outcome == .noNewData || rep.outcome == .completed, "recovered: \(rep.outcome)")
        r.equal(rep.totals.inserted, 0, "re-read, nothing new")
        r.equal(await rig.server.liveSamples.count, 1)
        r.equal(await rig.store.anchor(for: .bodyMass).flatMap { String(data: $0, encoding: .utf8) }, "1")
    }

    await r.check("offline: nothing is attempted, a retry is scheduled, and the run is reported later") {
        let rig = Rig()
        try await rig.connect([.bodyMass])
        rig.reach.isOnline = false
        let rep = await rig.engine.sync(trigger: .background)
        r.equal(rep.outcome, .offline)
        r.equal(await rig.server.ingestCalls, 0)
        r.equal(await rig.store.current.outbox.count, 1)
        r.expect(await rig.store.current.retry.nextAttemptAt != nil, "retry scheduled")
        rig.reach.isOnline = true
        r.expect(await rig.engine.isRetryDue(), "outbox makes a retry due")
        _ = await rig.engine.sync(trigger: .retry)
        r.equal(await rig.store.current.outbox.count, 0, "outbox flushed")
        r.equal(await rig.server.runs.count, 2)
    }

    await r.check("the locked-iPhone case waits instead of failing") {
        let rig = Rig()
        try await rig.connect([.bodyMass])
        rig.health.lockedDatabase = true
        let rep = await rig.engine.sync(trigger: .background)
        r.equal(rep.outcome, .deviceLocked)
        r.equal(await rig.store.current.pendingTypes, [.bodyMass])
    }

    await r.check("signed out: authentication required, nothing uploaded") {
        let rig = Rig(user: nil)
        let rep = await rig.engine.sync(trigger: .manual)
        r.equal(rep.outcome, .authenticationRequired)
        r.equal(await rig.server.ingestCalls, 0)
    }

    await r.check("server errors that are not transient fail the type, not the whole run") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88)
        rig.health.add(.restingHeartRate, start: date("2026-11-29T01:00:00Z"), value: 58)
        try await rig.connect([.bodyMass, .restingHeartRate])
        await rig.server.setFailures(1, error: .server(code: "23514", message: "check constraint"))
        let rep = await rig.engine.sync(trigger: .initial)
        r.equal(rep.outcome, .completedWithWarnings)
        r.equal(rep.failed, 1)
        r.equal(await rig.server.liveSamples.count, 1)
        r.expect(!rep.serverConfirmed, "not fully confirmed")
        r.expect(!(await rig.store.current.initialImportCompleted), "initial import not complete yet")
    }

    // MARK: Engine: deletions, updates, statistics

    await r.check("deletions in Apple Health are sent; EVOLV marks only those records deleted") {
        let rig = Rig()
        let a = rig.health.add(.bodyMass, start: date("2026-11-28T01:00:00Z"), value: 88)
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 87.5)
        try await rig.connect([.bodyMass])
        _ = await rig.engine.sync(trigger: .initial)
        rig.health.delete(a)
        let rep = await rig.engine.sync(trigger: .background)
        r.equal(rep.totals.deleted, 1)
        r.equal(await rig.server.liveSamples.map(\.value), [87.5])
    }

    await r.check("daily statistics: touched days are recomputed, a deletion recomputes the window") {
        let rig = Rig()
        rig.health.add(.stepCount, start: date("2026-11-29T04:00:00Z"), minutes: 10, value: 4000)
        let late = rig.health.add(.stepCount, start: date("2026-11-30T04:00:00Z"), minutes: 10, value: 2500)
        rig.health.add(.stepCount, start: date("2026-11-30T06:00:00Z"), minutes: 10, value: 500)
        try await rig.connect([.stepCount], range: .days7)
        _ = await rig.engine.sync(trigger: .initial)
        r.equal(await rig.server.metrics[MetricKey(date: LocalDay("2026-11-30")!, metric: "steps")], 3000)
        r.equal(await rig.server.metrics[MetricKey(date: LocalDay("2026-11-29")!, metric: "steps")], 4000)
        rig.health.add(.stepCount, start: date("2026-11-30T08:00:00Z"), minutes: 10, value: 1000)
        _ = await rig.engine.sync(trigger: .background)
        r.equal(await rig.server.metrics[MetricKey(date: LocalDay("2026-11-30")!, metric: "steps")], 4000, "today updated")
        rig.health.delete(late)
        let rep = await rig.engine.sync(trigger: .background)
        r.equal(await rig.server.metrics[MetricKey(date: LocalDay("2026-11-30")!, metric: "steps")], 1500, "deletion reflected")
        r.equal(await rig.server.metrics.count, 2, "no values invented for empty days")
        r.expect(rep.outcome == .completed, "completed")
    }

    await r.check("a day whose data disappears loses its derived value instead of showing zero") {
        let rig = Rig()
        let only = rig.health.add(.stepCount, start: date("2026-11-27T04:00:00Z"), value: 1234)
        try await rig.connect([.stepCount], range: .days7)
        _ = await rig.engine.sync(trigger: .initial)
        rig.health.delete(only)
        _ = await rig.engine.sync(trigger: .background)
        r.expect(await rig.server.metrics[MetricKey(date: LocalDay("2026-11-27")!, metric: "steps")] == nil, "removed, not 0")
    }

    await r.check("updated samples are re-sent and counted as updates") {
        let rig = Rig()
        let id = UUID().uuidString
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88, uuid: id)
        try await rig.connect([.bodyMass])
        _ = await rig.engine.sync(trigger: .initial)
        rig.health.delete(id)
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88.4, uuid: id) // HealthKit edit = new version, same UUID
        let rep = await rig.engine.sync(trigger: .manual)
        r.equal(await rig.server.liveSamples.map(\.value), [88.4])
        r.expect(rep.totals.updated + rep.totals.inserted >= 1, "update counted")
    }

    await r.check("workouts sync with statistics and never with invented sets") {
        let rig = Rig()
        rig.health.add(.workouts, start: date("2026-11-25T13:00:00Z"), minutes: 30, value: 120)
        try await rig.connect([.workouts])
        let rep = await rig.engine.sync(trigger: .initial)
        r.equal(rep.totals.inserted, 1)
        let w = await rig.server.workouts.values.first
        r.equal(w?.totalEnergyKcal, 140)
        r.equal(w?.date.description, "2026-11-25")
    }

    // MARK: Engine: account and connection state

    await r.check("the website's disconnect stops uploads and clears local sync state") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88)
        try await rig.connect([.bodyMass])
        await rig.server.set(connected: false)
        let rep = await rig.engine.sync(trigger: .background)
        r.equal(rep.outcome, .disconnectedRemotely)
        r.equal(await rig.server.ingestCalls, 0)
        r.expect(await rig.store.current.integrationID == nil, "local connection cleared")
        let again = await rig.engine.sync(trigger: .background)
        r.equal(again.outcome, .notConnected)
    }

    await r.check("deleting imported records on the website triggers a clean re-import") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88)
        try await rig.connect([.bodyMass])
        _ = await rig.engine.sync(trigger: .initial)
        await rig.server.set(generation: 1)
        let rep = await rig.engine.sync(trigger: .background)
        r.equal(await rig.store.current.resetGeneration, 1)
        r.equal(rep.totals.inserted + rep.totals.skipped + rep.totals.updated, 1, "history read again")
        r.expect(rep.message?.contains("imported again") == true, "explained")
    }

    await r.check("a different account on the same iPhone never inherits the connection") {
        let rig = Rig()
        try await rig.connect([.bodyMass])
        try await rig.store.setAnchor(Data("9".utf8), for: .bodyMass)
        try await rig.engine.prepare(forUser: "user-b")
        let s = await rig.store.current
        r.expect(s.integrationID == nil && s.anchors.isEmpty && s.ownerUserID == "user-b", "wiped for user-b")
        let rigB = Rig(user: "user-b")
        try await rigB.store.update { $0.integrationID = UUID(); $0.ownerUserID = "user-a"; $0.enabledTypes = [.bodyMass] }
        let rep = await rigB.engine.sync(trigger: .manual)
        r.equal(rep.outcome, .notConnected, "state owned by another user is not used")
    }

    await r.check("disconnecting offline is remembered and sent later") {
        let rig = Rig()
        try await rig.connect([.bodyMass])
        await rig.server.set(offline: true)
        await rig.engine.disconnect()
        r.expect(await rig.store.current.pendingDisconnect != nil, "pending")
        r.expect(await rig.store.current.integrationID == nil, "stopped locally")
        await rig.server.set(offline: false)
        _ = await rig.engine.sync(trigger: .foreground)
        r.equal(await rig.server.disconnectCalls, 1)
        r.expect(await rig.store.current.pendingDisconnect == nil, "sent")
    }

    await r.check("reinstall: server anchors are reused only if they cover the chosen history") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88)
        try await rig.connect([.bodyMass], range: .days30)
        _ = await rig.engine.sync(trigger: .initial)
        // Simulate a reinstall: local state gone, Keychain installation id kept.
        try await rig.store.resetConnection(keepHistory: false)
        try await rig.connect([.bodyMass], range: .days7)
        r.expect(await rig.store.anchor(for: .bodyMass) != nil, "30-day anchors cover a 7-day choice")
        try await rig.store.resetConnection(keepHistory: false)
        try await rig.connect([.bodyMass], range: .year1)
        r.expect(await rig.store.anchor(for: .bodyMass) == nil, "a longer history is read again")
        r.expect(SyncEngine.covers(previous: nil, requested: nil), "all covers all")
        r.expect(!SyncEngine.covers(previous: LocalDay("2026-01-01"), requested: nil), "a range does not cover all")
    }

    // MARK: Engine: scheduling

    await r.check("background time limits leave types pending and the next run continues them first") {
        let rig = Rig()
        rig.health.add(.bodyMass, start: date("2026-11-29T01:00:00Z"), value: 88)
        rig.health.add(.restingHeartRate, start: date("2026-11-29T01:00:00Z"), value: 58)
        try await rig.connect([.bodyMass, .restingHeartRate])
        let rep = await rig.engine.sync(trigger: .background, deadline: rig.clock.now) // already out of time
        r.equal(Set(rep.pendingTypes), [.bodyMass, .restingHeartRate])
        r.expect(await rig.engine.isRetryDue(), "continuation due")
        let next = await rig.engine.sync(trigger: .retry)
        r.equal(next.totals.inserted, 2)
        r.equal(await rig.store.current.pendingTypes, [])
    }

    await r.check("runs never overlap") {
        let rig = Rig()
        for i in 0..<6 { rig.health.add(.bodyMass, start: date("2026-11-2\(i)T01:00:00Z"), value: 80) }
        try await rig.connect([.bodyMass, .restingHeartRate, .stepCount])
        async let a = rig.engine.sync(trigger: .manual)
        async let b = rig.engine.sync(trigger: .background)
        async let c = rig.engine.sync(trigger: .foreground)
        let reps = await [a, b, c]
        r.equal(await rig.server.maxConcurrent, 1)
        r.equal(reps.map(\.totals.inserted).reduce(0, +), 6, "each sample uploaded exactly once")
    }

    await r.check("oversized batches are split and only the last part moves the anchor") {
        var limits = SyncEngine.Limits()
        limits.metricsPerUpload = 2
        limits.deletesPerUpload = 2
        let engine = SyncEngine(source: FakeHealthStore(), api: FakeServer(), store: SyncStore(directory: nil), session: FakeSession(user: user), limits: limits)
        var b = IngestBatch(integrationID: UUID(), resetGeneration: 0, dataType: "step_count", anchor: "QQ==")
        b.dailyMetrics = (1...5).map { DailyMetricRecord(date: LocalDay(year: 2026, month: 11, day: $0), metric: "steps", value: 1, unit: "count") }
        b.deleteDailyMetrics = (6...8).map { MetricKey(date: LocalDay(year: 2026, month: 11, day: $0), metric: "steps") }
        let parts = await engine.split(b)
        r.equal(parts.count, 3)
        r.equal(parts.map { $0.dataType ?? "-" }, ["-", "-", "step_count"])
        r.equal(parts.last?.anchor, "QQ==")
        r.equal(parts.map(\.dailyMetrics.count).reduce(0, +), 5)
        r.equal(parts.map(\.deleteDailyMetrics.count).reduce(0, +), 3)
        r.equal(Set(parts.map(\.requestID)).count, 3, "each part its own request id")
    }

    await r.check("retry backoff grows and is capped") {
        r.equal(RetryPolicy.delay(afterAttempt: 1, jitter: 0), 60)
        r.equal(RetryPolicy.delay(afterAttempt: 4, jitter: 0), 480)
        r.equal(RetryPolicy.delay(afterAttempt: 20, jitter: 0), 6 * 3600)
    }

    await r.check("state survives a relaunch (file store)") {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("evolv-sync-check-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let a = SyncStore(directory: dir)
        try await a.update { $0.integrationID = UUID(); $0.enabledTypes = [.bodyMass]; $0.historyStart = LocalDay("2026-11-01") }
        try await a.setAnchor(Data("42".utf8), for: .bodyMass)
        let b = SyncStore(directory: dir)
        r.equal(await b.anchor(for: .bodyMass), Data("42".utf8))
        r.equal(await b.current.historyStart?.description, "2026-11-01")
        let raw = try String(contentsOf: dir.appendingPathComponent("evolv-sync-state.json"), encoding: .utf8)
        r.expect(raw.contains("\"body_mass\""), "readable keys")
    }

    // MARK: Auth and REST client

    let config = try! EVOLVConfiguration(supabaseURL: URL(string: "https://example.supabase.co")!, publishableKey: "sb_publishable_test", websiteURL: nil)
    let token = { (a: String, r: String) in #"{"access_token":"\#(a)","refresh_token":"\#(r)","expires_in":3600,"user":{"id":"user-a","email":"me@example.com"}}"# }

    await r.check("sign in stores the session in the secure store; wrong passwords are explained") {
        let t = FakeTransport { req in
            let body = String(data: req.httpBody ?? Data(), encoding: .utf8) ?? ""
            return body.contains("wrong") ? (400, #"{"error":"invalid_grant","error_description":"Invalid login credentials"}"#) : (200, token("A1", "R1"))
        }
        let keychain = MemorySecureStore()
        let auth = AuthClient(config: config, transport: t, store: keychain)
        do {
            _ = try await auth.signIn(email: "me@example.com", password: "wrong")
            r.expect(false, "should fail")
        } catch EVOLVError.signInFailed(let m) {
            r.equal(m, "The email or password is incorrect.")
        }
        let s = try await auth.signIn(email: " me@example.com ", password: "right")
        r.equal(s.userID, "user-a")
        r.expect(try keychain.data(for: "auth-session") != nil, "persisted")
        r.equal(t.requests.last?.value(forHTTPHeaderField: "apikey"), "sb_publishable_test")
        let reloaded = AuthClient(config: config, transport: t, store: keychain)
        r.equal(await reloaded.session?.accessToken, "A1", "session survives relaunch")
        await reloaded.signOut()
        r.expect(try keychain.data(for: "auth-session") == nil, "cleared on sign out")
    }

    await r.check("an expired access token is refreshed once and the request retried") {
        var refreshed = 0
        let t = FakeTransport { req in
            let url = req.url!.absoluteString
            if url.contains("grant_type=refresh_token") {
                refreshed += 1
                return (200, token("A2", "R2"))
            }
            if url.contains("rpc/evolv_health_disconnect") {
                return req.value(forHTTPHeaderField: "Authorization") == "Bearer A2" ? (200, "1") : (401, #"{"code":"PGRST301","message":"JWT expired"}"#)
            }
            return (404, "{}")
        }
        let keychain = MemorySecureStore()
        try keychain.set(try JSON.encoder.encode(AuthSession(accessToken: "A1", refreshToken: "R1", expiresAt: Date().addingTimeInterval(3000), userID: "user-a", email: nil)), for: "auth-session")
        let auth = AuthClient(config: config, transport: t, store: keychain)
        let api = SupabaseSyncAPI(config: config, transport: t, auth: auth)
        try await api.disconnect(integrationID: UUID())
        r.equal(refreshed, 1)
        r.equal(await auth.session?.refreshToken, "R2", "rotated refresh token stored")
    }

    await r.check("a rejected refresh token ends the session") {
        let t = FakeTransport { _ in (400, #"{"error":"invalid_grant","error_description":"Refresh Token Not Found"}"#) }
        let keychain = MemorySecureStore()
        try keychain.set(try JSON.encoder.encode(AuthSession(accessToken: "A1", refreshToken: "R1", expiresAt: Date().addingTimeInterval(-10), userID: "user-a", email: nil)), for: "auth-session")
        let auth = AuthClient(config: config, transport: t, store: keychain)
        do {
            _ = try await auth.accessToken()
            r.expect(false, "should throw")
        } catch EVOLVError.authenticationRequired {}
        r.expect(await auth.session == nil, "session cleared")
    }

    await r.check("server error codes map to sync decisions") {
        r.equal(mapPostgrestError(status: 400, data: Data(#"{"code":"EV403","message":"x"}"#.utf8)), .disconnected)
        r.equal(mapPostgrestError(status: 400, data: Data(#"{"code":"EV404","message":"x"}"#.utf8)), .notRegistered)
        r.equal(mapPostgrestError(status: 400, data: Data(#"{"code":"EV410","message":"x"}"#.utf8)), .resetRequired)
        r.equal(mapPostgrestError(status: 401, data: Data()), .authenticationRequired)
        r.expect(mapPostgrestError(status: 503, data: Data()).isRetryable, "503 retryable")
        r.expect(!mapPostgrestError(status: 400, data: Data(#"{"code":"23514","message":"x"}"#.utf8)).isRetryable, "constraint not retryable")
    }

    await r.check("REST requests carry the user's token and never a user id") {
        let t = FakeTransport { req in
            req.url!.path.contains("evolv_health_ingest") ? (200, #"{"inserted":1,"updated":0,"deleted":0,"skipped":0}"#) : (404, "{}")
        }
        let keychain = MemorySecureStore()
        try keychain.set(try JSON.encoder.encode(AuthSession(accessToken: "A1", refreshToken: "R1", expiresAt: Date().addingTimeInterval(3000), userID: "user-a", email: nil)), for: "auth-session")
        let api = SupabaseSyncAPI(config: config, transport: t, auth: AuthClient(config: config, transport: t, store: keychain))
        var b = IngestBatch(integrationID: UUID(), resetGeneration: 0, dataType: nil, anchor: nil)
        b.samples = [SampleRecord(externalID: "A", sampleType: "body_mass", date: LocalDay("2026-11-30")!, startAt: Date(), endAt: Date(), value: 1, unit: "kg")]
        let res = try await api.ingest(b)
        r.equal(res.inserted, 1)
        let req = t.requests.last!
        r.equal(req.value(forHTTPHeaderField: "Authorization"), "Bearer A1")
        r.expect(req.url!.scheme == "https", "https only")
        let body = String(data: req.httpBody!, encoding: .utf8)!
        r.expect(!body.contains("user_id") && !body.contains("user-a"), "no user id in the payload")
    }

    // MARK: EVOLV Core (the website's domain layer in JavaScriptCore)

    await exercise3DChecks(r)
    await runCoreChecks(r)

    print("\(r.passed) passed, \(r.failures.count) failed")
    for f in r.failures { print("  FAIL \(f)") }
    return r.failures.isEmpty
}
