import Foundation

/// The EVOLV server operations the sync engine needs. All of them run as the
/// signed-in user under Row Level Security; the server derives ownership from
/// the session and ignores any user id a client might send.
public protocol SyncAPI: Sendable {
    func register(_ request: RegistrationRequest) async throws -> IntegrationInfo
    func integration(id: UUID) async throws -> IntegrationInfo?
    func profileTimeZone() async throws -> String?
    /// Anchors the server stored with data it holds (used after a reinstall).
    func serverAnchors(integrationID: UUID) async throws -> [SyncTypeID: Data]
    func ingest(_ batch: IngestBatch) async throws -> IngestResult
    func recordRun(_ run: SyncRunRecord) async throws
    func disconnect(integrationID: UUID) async throws
}

/// SyncAPI over Supabase's REST endpoints (PostgREST RPCs and selects).
public struct SupabaseSyncAPI: SyncAPI {
    let config: EVOLVConfiguration
    let transport: HTTPTransport
    let auth: AuthClient

    public init(config: EVOLVConfiguration, transport: HTTPTransport, auth: AuthClient) {
        self.config = config
        self.transport = transport
        self.auth = auth
    }

    // MARK: Requests

    private func request(_ path: String, method: String, query: [URLQueryItem] = [], body: Data? = nil) async throws -> Data {
        var attempt = 0
        while true {
            let token = try await auth.accessToken()
            var url = config.supabaseURL.appendingPathComponent("rest/v1/\(path)")
            if !query.isEmpty { url = url.appending(queryItems: query) }
            var req = URLRequest(url: url)
            req.httpMethod = method
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            req.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            let (data, http) = try await transport.send(req)
            if (200..<300).contains(http.statusCode) { return data }
            let err = mapPostgrestError(status: http.statusCode, data: data)
            // An expired access token: refresh once and retry the same request.
            if err == .authenticationRequired, attempt == 0 {
                attempt += 1
                try await auth.refresh()
                continue
            }
            throw err
        }
    }

    private func rpc(_ fn: String, _ args: [String: Any]) async throws -> Data {
        try await request("rpc/\(fn)", method: "POST", body: try JSONSerialization.data(withJSONObject: args))
    }

    // MARK: SyncAPI

    public func register(_ r: RegistrationRequest) async throws -> IntegrationInfo {
        var args: [String: Any] = [
            "installation_id": r.installationID,
            "enabled_types": r.enabledTypes.map(\.rawValue),
        ]
        args["device_name"] = r.deviceName ?? NSNull()
        args["device_model"] = r.deviceModel ?? NSNull()
        args["os_version"] = r.osVersion ?? NSNull()
        args["app_version"] = r.appVersion ?? NSNull()
        args["history_start"] = r.historyStart?.description ?? NSNull()
        let data = try await rpc("evolv_health_register", args)
        guard let info = try? JSON.decoder.decode(IntegrationInfo.self, from: data) else { throw EVOLVError.invalidResponse }
        return info
    }

    public func integration(id: UUID) async throws -> IntegrationInfo? {
        let data = try await request("health_integrations", method: "GET", query: [
            URLQueryItem(name: "id", value: "eq.\(id.uuidString.lowercased())"),
            URLQueryItem(name: "select", value: "id,connection_status,reset_generation,history_start"),
        ])
        guard let rows = try? JSON.decoder.decode([IntegrationInfo].self, from: data) else { throw EVOLVError.invalidResponse }
        return rows.first
    }

    public func profileTimeZone() async throws -> String? {
        struct Row: Decodable { let timezone: String? }
        let data = try await request("profiles", method: "GET", query: [URLQueryItem(name: "select", value: "timezone"), URLQueryItem(name: "limit", value: "1")])
        return (try? JSONDecoder().decode([Row].self, from: data))?.first?.timezone
    }

    public func serverAnchors(integrationID: UUID) async throws -> [SyncTypeID: Data] {
        struct Row: Decodable { let data_type: String; let anchor_data: String? }
        let data = try await request("health_sync_state", method: "GET", query: [
            URLQueryItem(name: "integration_id", value: "eq.\(integrationID.uuidString.lowercased())"),
            URLQueryItem(name: "select", value: "data_type,anchor_data"),
        ])
        let rows = (try? JSONDecoder().decode([Row].self, from: data)) ?? []
        var out: [SyncTypeID: Data] = [:]
        for r in rows {
            if let t = SyncTypeID(rawValue: r.data_type), let a = r.anchor_data, let d = Data(base64Encoded: a) { out[t] = d }
        }
        return out
    }

    public func ingest(_ batch: IngestBatch) async throws -> IngestResult {
        let payload = try JSONSerialization.jsonObject(with: JSON.encoder.encode(batch))
        let data = try await rpc("evolv_health_ingest", ["payload": payload])
        guard let r = try? JSONDecoder().decode(IngestResult.self, from: data) else { throw EVOLVError.invalidResponse }
        return r
    }

    public func recordRun(_ run: SyncRunRecord) async throws {
        let payload = try JSONSerialization.jsonObject(with: JSON.encoder.encode(run))
        _ = try await rpc("evolv_health_record_run", ["run": payload])
    }

    public func disconnect(integrationID: UUID) async throws {
        _ = try await rpc("evolv_health_disconnect", ["p_integration": integrationID.uuidString.lowercased()])
    }
}
