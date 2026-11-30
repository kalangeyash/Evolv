import Foundation

/// Errors from EVOLV's servers, in terms the sync engine acts on.
public enum EVOLVError: Error, LocalizedError, Equatable, Sendable {
    /// The session is gone (signed out elsewhere, password changed, refresh token expired).
    case authenticationRequired
    /// Wrong email or password, unconfirmed email, … (message from Supabase Auth).
    case signInFailed(String)
    /// No connection, a timeout, or a temporary server problem: retry later.
    case network(String)
    /// This iPhone was disconnected from the EVOLV website (EV403).
    case disconnected
    /// The integration does not exist for this account (EV404).
    case notRegistered
    /// Imported records were deleted on the website; local anchors are stale (EV410).
    case resetRequired
    /// Any other server error. `code` is the PostgreSQL / PostgREST code.
    case server(code: String, message: String)
    case invalidResponse

    public var errorDescription: String? {
        switch self {
        case .authenticationRequired: return "Your EVOLV session has ended. Sign in again."
        case .signInFailed(let m): return m
        case .network(let m): return "Could not reach EVOLV: \(m)"
        case .disconnected: return "Apple Health was disconnected from EVOLV on the website."
        case .notRegistered: return "This iPhone is not connected to your EVOLV account."
        case .resetRequired: return "Your imported Apple Health records were deleted in EVOLV. A fresh import is needed."
        case .server(_, let m): return m
        case .invalidResponse: return "EVOLV sent a response the app could not read."
        }
    }

    public var isRetryable: Bool {
        switch self {
        case .network: return true
        case .server(let code, _): return code.hasPrefix("5") || code == "57014" || code == "40001" || code == "40P01"
        default: return false
        }
    }
}

/// Sends HTTP requests (URLSession in the app; a fake in tests).
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionTransport: HTTPTransport {
    let session: URLSession

    public init(session: URLSession? = nil) {
        if let session {
            self.session = session
        } else {
            let c = URLSessionConfiguration.ephemeral // no on-disk cache of health payloads
            c.timeoutIntervalForRequest = 30
            c.timeoutIntervalForResource = 120
            c.waitsForConnectivity = false
            c.httpAdditionalHeaders = ["X-Client-Info": "evolv-sync-ios"]
            self.session = URLSession(configuration: c)
        }
    }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw EVOLVError.invalidResponse }
            return (data, http)
        } catch let e as EVOLVError {
            throw e
        } catch let e as URLError {
            throw EVOLVError.network(e.localizedDescription)
        } catch {
            throw EVOLVError.network(error.localizedDescription)
        }
    }
}

enum JSON {
    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .custom { date, encoder in
            var c = encoder.singleValueContainer()
            try c.encode(iso.string(from: date))
        }
        e.outputFormatting = [.sortedKeys]
        return e
    }()

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .custom { decoder in
            let s = try decoder.singleValueContainer().decode(String.self)
            if let date = iso.date(from: s) ?? isoNoFraction.date(from: s) ?? parsePostgres(s) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Bad date \(s)"))
        }
        return d
    }()

    nonisolated(unsafe) static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    nonisolated(unsafe) static let isoNoFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    /// PostgREST returns "2026-11-30T10:00:00.123456+00:00" (microseconds).
    static func parsePostgres(_ s: String) -> Date? {
        guard let dot = s.firstIndex(of: ".") else { return nil }
        let tzStart = s[dot...].firstIndex(where: { $0 == "+" || $0 == "-" || $0 == "Z" }) ?? s.endIndex
        let fraction = s[s.index(after: dot)..<tzStart].prefix(3)
        return iso.date(from: String(s[..<dot]) + "." + fraction.padding(toLength: 3, withPad: "0", startingAt: 0) + String(s[tzStart...]))
    }
}

/// PostgREST / Postgres error body.
struct PostgrestErrorBody: Decodable {
    let code: String?
    let message: String?
}

func mapPostgrestError(status: Int, data: Data) -> EVOLVError {
    let body = try? JSONDecoder().decode(PostgrestErrorBody.self, from: data)
    let code = body?.code ?? ""
    let message = body?.message ?? HTTPURLResponse.localizedString(forStatusCode: status)
    switch code {
    case "EV403": return .disconnected
    case "EV404": return .notRegistered
    case "EV410": return .resetRequired
    case "28000", "PGRST301", "PGRST302", "PGRST303": return .authenticationRequired
    default: break
    }
    if status == 401 { return .authenticationRequired }
    if status == 0 || status == 408 || status == 429 || status >= 500 { return .network(message) }
    return .server(code: code, message: message)
}
