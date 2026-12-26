import Foundation
@testable import EVOLVSyncKit

#if canImport(JavaScriptCore)
/// A minimal Supabase stand-in for EVOLV Core: GETs return the rows stored
/// for a table (filtered by eq. on simple columns), evolv_apply inserts,
/// updates and deletes rows in memory.
final class FakeSupabase: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    var tables: [String: [[String: Any]]] = [:]
    var requests: [URLRequest] = []
    var status401 = false

    func rows(_ t: String) -> [[String: Any]] { withLock { tables[t] ?? [] } }

    private func withLock<T>(_ f: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return f()
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (status, body) = withLock { () -> (Int, String) in
            requests.append(request)
            if status401 { return (401, #"{"code":"PGRST301","message":"JWT expired"}"#) }
            let url = request.url!
            let parts = url.path.split(separator: "/").map(String.init) // rest, v1, table | rpc, fn
            if url.path.contains("/auth/v1/token") { return (400, #"{"error_description":"Invalid Refresh Token"}"#) }
            if parts.count >= 4, parts[2] == "rpc" { return rpc(parts[3], body: request.httpBody ?? Data()) }
            let table = parts[2]
            if table.hasPrefix("health_") { return (404, #"{"code":"PGRST205","message":"missing"}"#) }
            var out = tables[table] ?? []
            for item in URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? [] {
                guard let v = item.value, v.hasPrefix("eq.") else { continue }
                let want = String(v.dropFirst(3))
                out = out.filter { "\($0[item.name] ?? "<nil>")" == want }
            }
            if request.httpMethod == "HEAD" { return (200, "") }
            let data = try! JSONSerialization.data(withJSONObject: out)
            return (200, String(decoding: data, as: UTF8.self))
        }
        return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Range": "*/0"])!)
    }

    private func rpc(_ fn: String, body: Data) -> (Int, String) {
        guard fn == "evolv_apply" else { return (200, "null") }
        let args = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        var results: [[String: Any]] = []
        for op in args["ops"] as? [[String: Any]] ?? [] {
            let t = op["table"] as! String
            var rows = tables[t] ?? []
            var count = 0
            let now = ISO8601DateFormatter().string(from: Date())
            switch op["op"] as? String {
            case "insert", "insert_ignore", "upsert":
                for var r in op["rows"] as? [[String: Any]] ?? [] where !rows.contains(where: { "\($0["id"]!)" == "\(r["id"]!)" }) {
                    r["created_at"] = now
                    r["updated_at"] = now
                    rows.append(r)
                    count += 1
                }
            case "update":
                if let i = rows.firstIndex(where: { "\($0["id"]!)" == "\(op["id"]!)" }) {
                    for (k, v) in op["patch"] as? [String: Any] ?? [:] { rows[i][k] = v }
                    rows[i]["updated_at"] = now
                    count = 1
                }
            case "delete":
                let ids = Set(op["ids"] as? [String] ?? [])
                count = rows.filter { ids.contains("\($0["id"]!)") }.count
                rows.removeAll { ids.contains("\($0["id"]!)") }
            default:
                break
            }
            tables[t] = rows
            results.append(["op": op["op"]!, "table": t, "count": count])
        }
        return (200, String(decoding: try! JSONSerialization.data(withJSONObject: results), as: UTF8.self))
    }
}

func coreRig(signedIn: Bool = true) throws -> (CoreEngine, FakeSupabase, AuthClient) {
    let config = try EVOLVConfiguration(supabaseURL: URL(string: "https://example.supabase.co")!, publishableKey: "sb_publishable_test", websiteURL: nil)
    let server = FakeSupabase()
    let keychain = MemorySecureStore()
    if signedIn {
        try keychain.set(try JSON.encoder.encode(AuthSession(accessToken: "A1", refreshToken: "R1", expiresAt: Date().addingTimeInterval(3000), userID: "user-a", email: "a@example.com")), for: "auth-session")
    }
    let auth = AuthClient(config: config, transport: server, store: keychain)
    let engine = try CoreEngine(script: CoreEngine.bundledScript(), http: CoreHTTP(config: config, transport: server, auth: auth))
    // As AppModel.enterApp does for every signed-in session.
    if signedIn { engine.setUserID("user-a") }
    return (engine, server, auth)
}

struct StatusValue: Decodable { let initialized: Bool }

func runCoreChecks(_ r: CheckRunner) async {
    await r.check("EVOLV Core loads in JavaScriptCore with the website's handlers") {
        let (core, _, _) = try coreRig()
        r.expect(core.handlerNames.contains("screen.day"), "screen.day")
        r.expect(core.handlerNames.contains("import.commit"), "import.commit")
        r.expect(core.handlerNames.contains("workout.save"), "workout.save")
    }

    await r.check("core database reads carry the user's token and only reach the REST API") {
        let (core, server, _) = try coreRig()
        let s: StatusValue = try await core.call("account.status")
        r.equal(s.initialized, false)
        let req = server.requests.last!
        r.equal(req.value(forHTTPHeaderField: "Authorization"), "Bearer A1")
        r.equal(req.value(forHTTPHeaderField: "apikey"), "sb_publishable_test")
        r.expect(req.url!.absoluteString.hasPrefix("https://example.supabase.co/rest/v1/profiles?"), "PostgREST path: \(req.url!)")
    }

    await r.check("a new account is set up atomically with the website's defaults") {
        let (core, server, _) = try coreRig()
        let s: StatusValue = try await core.call("account.startFresh")
        r.expect(s.initialized, "initialized")
        let applies = server.requests.filter { $0.url!.path.hasSuffix("/rpc/evolv_apply") }
        r.equal(applies.count, 1, "one transaction")
        r.equal(server.rows("goal_versions").first?["calories"] as? Double, 2000)
        r.expect(server.rows("exercise_library").count > 5, "exercise library seeded")
    }

    await r.check("food written through the core reads back into the Today screen") {
        let (core, _, _) = try coreRig()
        _ = try await core.call("account.startFresh", as: StatusValue.self)
        let input: [String: Any?] = ["date": "2026-12-08", "time": "08:30", "mealCategory": "breakfast", "mealLabel": nil, "mealName": "Oats", "description": nil, "quantity": "1 bowl", "brand": nil, "foodScore": nil, "foodScoreScale": nil, "notes": nil, "calories": 400, "protein": 30, "carbs": 50, "fat": 8, "fiber": 6]
        let id: String = try await core.call("food.add", ["input": input])
        r.expect(!id.isEmpty, "id returned")
        let day: DayScreen = try await core.call("screen.day", ["date": "2026-12-08"])
        r.equal(day.food.map(\.mealName), ["Oats"])
        r.equal(day.nutrition.totals.calories, 400)
        r.equal(day.goals?.calories, 2000)
        r.equal(day.nutrition.progress?.first(where: { $0.key == .calories })?.remaining, 1600)
    }

    await r.check("validation errors arrive with the website's wording") {
        let (core, _, _) = try coreRig()
        do {
            try await core.perform("weight.add", ["date": "2026-12-08", "weightKg": 900])
            r.expect(false, "should throw")
        } catch let e as CoreFailure {
            r.expect(e.isValidation, "validation")
            r.equal(e.message, "Weight must be between 25 and 350 kg.")
        }
    }

    await r.check("an ended session surfaces as sign-in required, with nothing saved") {
        let (core, server, _) = try coreRig()
        server.status401 = true
        do {
            let _: StatusValue = try await core.call("account.status")
            r.expect(false, "should throw")
        } catch let e as CoreFailure {
            r.expect(e.isAuthenticationRequired, "auth required, got \(e.name)")
        }
    }

    await r.check("signed out: the core never sends a request without a token") {
        let (core, server, _) = try coreRig(signedIn: false)
        do {
            let _: StatusValue = try await core.call("account.status")
            r.expect(false, "should throw")
        } catch let e as CoreFailure {
            r.expect(e.isAuthenticationRequired, "auth required")
        }
        r.equal(server.requests.count, 0)
    }

    await r.check("every screen decodes on an empty account") {
        let (core, _, _) = try coreRig()
        _ = try await core.call("account.startFresh", as: StatusValue.self)
        _ = try await core.call("screen.day", ["date": "2026-12-08"], as: DayScreen.self)
        _ = try await core.call("screen.nutrition", ["mode": "week", "anchor": "2026-12-08"], as: NutritionScreen.self)
        _ = try await core.call("screen.activity", ["date": "2026-12-08", "days": 30], as: ActivityScreen.self)
        _ = try await core.call("screen.body", ["date": "2026-12-08"], as: BodyScreen.self)
        _ = try await core.call("screen.sleep", ["date": "2026-12-08", "days": 30], as: SleepScreen.self)
        _ = try await core.call("screen.training", as: TrainingScreen.self)
        _ = try await core.call("screen.insights", ["date": "2026-12-08"], as: InsightsScreen.self)
        _ = try await core.call("screen.calendar", ["month": "2026-12-08"], as: CalendarScreen.self)
        _ = try await core.call("screen.goals", ["date": "2026-12-08"], as: GoalsScreen.self)
        _ = try await core.call("screen.profile", as: ProfileScreen.self)
        _ = try await core.call("screen.health", as: HealthScreen.self)
    }

    await r.check("a Gemini JSON reply previews and imports through the core") {
        let (core, _, _) = try coreRig()
        _ = try await core.call("account.startFresh", as: StatusValue.self)
        let text = """
        Logged your lunch.
        ```json
        {"schema":"evolv.v2","report_type":"meal_log","date":"2026-12-08","time":"13:10","timezone":"Asia/Kolkata",
         "entries":[{"entry_number":1,"time":"13:00","meal_category":"lunch","meal_name":"Paneer wrap","nutrition":{"calories":480,"protein":28,"carbs":45,"fat":20,"fiber":6},"approximate":["calories"]}],
         "day_totals":{"entries_count":1,"consumed":{"calories":480,"protein":28,"carbs":45,"fat":20,"fiber":6},"targets":{"calories":2250,"protein":155,"carbs":220,"fat":70,"fiber":32}}}
        ```
        """
        let preview: ImportPreview = try await core.call("import.preview", ["text": text])
        r.equal(preview.mode, "new")
        r.expect(preview.canImport, "can import")
        r.equal(preview.report.entries.first?.mealName, "Paneer wrap")
        let result: ImportResult = try await core.call("import.commit", ["session": preview.session, "mode": "new", "totalsChoice": "calculated", "recordWeight": true])
        r.equal(result.added.food, 1)
        let day: DayScreen = try await core.call("screen.day", ["date": "2026-12-08"])
        r.equal(day.food.first?.source, "import")
        r.expect(day.food.first?.isApproximate(.calories) == true, "approximate flag kept")
    }
}
#else
func runCoreChecks(_ r: CheckRunner) async {}
#endif
