import Foundation
#if canImport(JavaScriptCore)
import JavaScriptCore

/// A failure reported by EVOLV Core, already in plain language (the same
/// messages the website shows). `name` is the website's error class.
public struct CoreFailure: Error, LocalizedError, Equatable, Sendable {
    public let name: String
    public let message: String
    public let code: String?

    public init(name: String, message: String, code: String? = nil) {
        self.name = name
        self.message = message
        self.code = code
    }

    public var errorDescription: String? { message }
    /// The session ended: the app must ask the user to sign in again.
    public var isAuthenticationRequired: Bool { name == "AuthRequiredError" }
    /// Another device changed the record since it was read.
    public var isConflict: Bool { name == "ConflictError" }
    public var isValidation: Bool { name == "ValidationError" || name == "ImportBlockedError" }
}

/// Runs EVOLV Core (Resources/evolv-core.js: the website's repositories,
/// importer and analytics, bundled by scripts/build-ios-core.mjs) in
/// JavaScriptCore, and gives it what a bare JS engine lacks: authenticated
/// HTTP to Supabase, timers, secure UUIDs and logging.
///
/// All JavaScript runs on one serial queue, so the context is never entered
/// concurrently. Database requests run on Swift concurrency and resolve their
/// JS promises back on that queue.
public final class CoreEngine: @unchecked Sendable {
    private let queue = DispatchQueue(label: "evolv.core.js")
    private let context: JSContext
    private let entry: JSValue
    private let http: CoreHTTP
    private let userLock = NSLock()
    private var currentUserID: String?

    /// The names of every call the bundled core answers.
    public let handlerNames: [String]

    public init(script: String, http: CoreHTTP) throws {
        self.http = http
        guard let vm = JSVirtualMachine(), let ctx = JSContext(virtualMachine: vm) else {
            throw CoreFailure(name: "CoreError", message: "JavaScriptCore is not available.")
        }
        context = ctx
        ctx.name = "EVOLV Core"
        var thrown: String?
        ctx.exceptionHandler = { _, exception in
            thrown = exception?.toString()
            #if DEBUG
            print("[EVOLV Core] uncaught: \(exception?.toString() ?? "?")")
            #endif
        }

        let host = JSValue(newObjectIn: ctx)!
        // Installed before the script runs: its polyfills read them at load time.
        ctx.setObject(host, forKeyedSubscript: "__evolvHost" as NSString)
        ctx.evaluateScript(script, withSourceURL: URL(string: "evolv-core.js"))
        if let thrown { throw CoreFailure(name: "CoreError", message: "EVOLV Core failed to load: \(thrown)") }
        guard let core = ctx.objectForKeyedSubscript("EVOLVCore"), let call = core.objectForKeyedSubscript("call"), call.isObject else {
            throw CoreFailure(name: "CoreError", message: "EVOLV Core is missing from the app bundle.")
        }
        entry = call
        handlerNames = core.objectForKeyedSubscript("HANDLER_NAMES")?.toArray() as? [String] ?? []
        installHost(host)
    }

    /// The core bundled with EVOLVSyncKit.
    public static func bundledScript() throws -> String {
        guard let url = Bundle.module.url(forResource: "evolv-core", withExtension: "js") else {
            throw CoreFailure(name: "CoreError", message: "evolv-core.js is missing from the app bundle. Run `pnpm build:ios-core`.")
        }
        return try String(contentsOf: url, encoding: .utf8)
    }

    /// Recorded in backups as their owner; never sent with ordinary requests.
    public func setUserID(_ id: String?) {
        userLock.lock()
        currentUserID = id
        userLock.unlock()
    }

    // MARK: Calling the core

    /// Calls a handler with JSON arguments and returns the JSON of its value.
    public func callJSON(_ name: String, argsJSON: String = "{}") async throws -> Data {
        let raw: String = await withCheckedContinuation { cont in
            queue.async { [self] in
                let done: @convention(block) (JSValue) -> Void = { v in cont.resume(returning: v.toString() ?? "") }
                let fail: @convention(block) (JSValue) -> Void = { v in
                    cont.resume(returning: #"{"ok":false,"error":{"name":"CoreError","message":"\#(v.toString() ?? "EVOLV Core failed")"}}"#)
                }
                guard let promise = entry.call(withArguments: [name, argsJSON]), promise.isObject, promise.hasProperty("then") else {
                    cont.resume(returning: #"{"ok":false,"error":{"name":"CoreError","message":"EVOLV Core did not answer."}}"#)
                    return
                }
                promise.invokeMethod("then", withArguments: [
                    JSValue(object: done, in: context) as Any,
                    JSValue(object: fail, in: context) as Any,
                ])
            }
        }
        return try Self.unwrap(Data(raw.utf8))
    }

    /// Calls a handler and decodes its value.
    public func call<T: Decodable>(_ name: String, _ args: [String: Any] = [:], as type: T.Type = T.self) async throws -> T {
        let json = try JSONSerialization.data(withJSONObject: Self.sanitize(args))
        let data = try await callJSON(name, argsJSON: String(decoding: json, as: UTF8.self))
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw CoreFailure(name: "DecodeError", message: "EVOLV could not read the answer to \(name): \(error)")
        }
    }

    /// Calls a handler whose value is not needed.
    public func perform(_ name: String, _ args: [String: Any] = [:]) async throws {
        let json = try JSONSerialization.data(withJSONObject: Self.sanitize(args))
        _ = try await callJSON(name, argsJSON: String(decoding: json, as: UTF8.self))
    }

    /// `{ ok, value | error }` → value JSON, or a thrown CoreFailure.
    static func unwrap(_ data: Data) throws -> Data {
        guard let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as? [String: Any] else {
            throw CoreFailure(name: "CoreError", message: "EVOLV Core sent an unreadable answer.")
        }
        if obj["ok"] as? Bool == true {
            return try JSONSerialization.data(withJSONObject: obj["value"] ?? NSNull(), options: [.fragmentsAllowed])
        }
        let e = obj["error"] as? [String: Any] ?? [:]
        throw CoreFailure(name: e["name"] as? String ?? "Error", message: e["message"] as? String ?? "Something went wrong.", code: e["code"] as? String)
    }

    /// Optionals become JSON null; nested dictionaries and arrays are cleaned too.
    static func sanitize(_ v: Any) -> Any {
        if let d = v as? [String: Any] { return d.mapValues { sanitize($0) } }
        if let a = v as? [Any] { return a.map { sanitize($0) } }
        let m = Mirror(reflecting: v)
        if m.displayStyle == .optional { return m.children.first.map { sanitize($0.value) } ?? NSNull() }
        return v
    }

    // MARK: Host functions

    private func installHost(_ host: JSValue) {
        let ctx = context
        let request: @convention(block) (String) -> JSValue = { [unowned self] json in
            JSValue(newPromiseIn: ctx) { resolve, _ in
                let box = JSBox(resolve)
                Task {
                    let response = await self.http.perform(json)
                    self.queue.async { box.value?.call(withArguments: [response]) }
                }
            }
        }
        let uuid: @convention(block) () -> String = { UUID().uuidString.lowercased() }
        let setTimeout: @convention(block) (JSValue, Double) -> Void = { [unowned self] fn, ms in
            let box = JSBox(fn)
            queue.asyncAfter(deadline: .now() + max(0, ms) / 1000) { box.value?.call(withArguments: []) }
        }
        let log: @convention(block) (String, String) -> Void = { level, message in
            #if DEBUG
            print("[EVOLV Core] \(level): \(message)")
            #endif
        }
        let userID: @convention(block) () -> Any = { [unowned self] in
            userLock.lock()
            defer { userLock.unlock() }
            return currentUserID ?? NSNull()
        }
        host.setObject(request, forKeyedSubscript: "request" as NSString)
        host.setObject(uuid, forKeyedSubscript: "uuid" as NSString)
        host.setObject(setTimeout, forKeyedSubscript: "setTimeout" as NSString)
        host.setObject(log, forKeyedSubscript: "log" as NSString)
        host.setObject(userID, forKeyedSubscript: "userId" as NSString)
    }
}

/// Carries a JSValue to the JS queue (it is only ever touched there).
private final class JSBox: @unchecked Sendable {
    let value: JSValue?
    init(_ value: JSValue?) { self.value = value }
}
#endif

/// Performs EVOLV Core's database requests: PostgREST paths relative to the
/// Supabase URL, sent with the publishable key and the user's access token
/// (refreshed once on a 401). Answers in the shape src/native/host.ts expects.
public struct CoreHTTP: Sendable {
    let config: EVOLVConfiguration
    let transport: HTTPTransport
    let auth: AuthClient

    public init(config: EVOLVConfiguration, transport: HTTPTransport, auth: AuthClient) {
        self.config = config
        self.transport = transport
        self.auth = auth
    }

    struct Request: Decodable {
        let method: String
        let path: String
        let body: String?
        let headers: [String: String]?
    }

    struct Response: Encodable {
        let status: Int
        let body: String
        var contentRange: String?
        var networkError: String?
    }

    public func perform(_ json: String) async -> String {
        let res = await send(json)
        return (try? String(decoding: JSONEncoder().encode(res), as: UTF8.self)) ?? #"{"status":0,"body":"","networkError":"encoding"}"#
    }

    func send(_ json: String) async -> Response {
        guard let req = try? JSONDecoder().decode(Request.self, from: Data(json.utf8)) else {
            return Response(status: 400, body: #"{"message":"Malformed request from EVOLV Core"}"#)
        }
        let base = config.supabaseURL.absoluteString.hasSuffix("/") ? String(config.supabaseURL.absoluteString.dropLast()) : config.supabaseURL.absoluteString
        guard req.path.hasPrefix("rest/v1/"), let url = URL(string: "\(base)/\(req.path)") else {
            return Response(status: 400, body: #"{"message":"EVOLV Core may only call the database API"}"#)
        }
        var refreshed = false
        while true {
            let token: String
            do {
                token = try await auth.accessToken()
            } catch EVOLVError.network(let m) {
                return Response(status: 0, body: "", networkError: m)
            } catch {
                return Response(status: 401, body: #"{"code":"28000","message":"Your session has ended. Sign in again."}"#)
            }
            var r = URLRequest(url: url)
            r.httpMethod = req.method
            if let b = req.body { r.httpBody = Data(b.utf8) }
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.setValue("application/json", forHTTPHeaderField: "Accept")
            r.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
            r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            for (k, v) in req.headers ?? [:] { r.setValue(v, forHTTPHeaderField: k) }
            do {
                let (data, http) = try await transport.send(r)
                if http.statusCode == 401, !refreshed {
                    refreshed = true
                    do { try await auth.refresh() } catch { return Response(status: 401, body: #"{"code":"28000","message":"Your session has ended. Sign in again."}"#) }
                    continue
                }
                return Response(status: http.statusCode, body: String(decoding: data, as: UTF8.self), contentRange: http.value(forHTTPHeaderField: "Content-Range"))
            } catch let EVOLVError.network(m) {
                return Response(status: 0, body: "", networkError: m)
            } catch {
                return Response(status: 0, body: "", networkError: error.localizedDescription)
            }
        }
    }
}
