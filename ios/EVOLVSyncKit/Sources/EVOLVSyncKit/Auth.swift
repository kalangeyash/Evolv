import Foundation

/// An EVOLV (Supabase Auth) session.
public struct AuthSession: Codable, Sendable, Equatable {
    public var accessToken: String
    public var refreshToken: String
    public var expiresAt: Date
    public var userID: String
    public var email: String?

    public init(accessToken: String, refreshToken: String, expiresAt: Date, userID: String, email: String?) {
        self.accessToken = accessToken
        self.refreshToken = refreshToken
        self.expiresAt = expiresAt
        self.userID = userID
        self.email = email
    }
}

/// Signs in to the SAME EVOLV account as the website (Supabase Auth, email
/// and password) and keeps the session in the Keychain. There is no second
/// account system and no API key or token for the user to copy.
///
/// Refresh tokens rotate on every refresh, so refreshes are serialized: only
/// one request is ever in flight, and the new tokens are stored before use.
public actor AuthClient {
    private let config: EVOLVConfiguration
    private let transport: HTTPTransport
    private let store: SecureStore
    private var cached: AuthSession?
    private var loaded = false
    private var refreshing: Task<AuthSession, Error>?
    private let now: @Sendable () -> Date

    static let keychainKey = "auth-session"

    public init(config: EVOLVConfiguration, transport: HTTPTransport, store: SecureStore, now: @escaping @Sendable () -> Date = { Date() }) {
        self.config = config
        self.transport = transport
        self.store = store
        self.now = now
    }

    public var session: AuthSession? {
        if !loaded {
            loaded = true
            if let d = try? store.data(for: Self.keychainKey) { cached = try? JSON.decoder.decode(AuthSession.self, from: d) }
        }
        return cached
    }

    public func signIn(email: String, password: String) async throws -> AuthSession {
        let body = try JSONSerialization.data(withJSONObject: ["email": email.trimmingCharacters(in: .whitespacesAndNewlines), "password": password])
        let s = try await tokenRequest(grant: "password", body: body)
        try save(s)
        return s
    }

    /// A valid access token, refreshed if it expires within a minute.
    public func accessToken() async throws -> String {
        guard let s = session else { throw EVOLVError.authenticationRequired }
        if s.expiresAt.timeIntervalSince(now()) > 60 { return s.accessToken }
        return try await refresh().accessToken
    }

    /// Forces a refresh (after a 401 from the API).
    @discardableResult
    public func refresh() async throws -> AuthSession {
        if let t = refreshing { return try await t.value }
        guard let s = session else { throw EVOLVError.authenticationRequired }
        let task = Task { () throws -> AuthSession in
            let body = try JSONSerialization.data(withJSONObject: ["refresh_token": s.refreshToken])
            return try await self.tokenRequest(grant: "refresh_token", body: body)
        }
        refreshing = task
        defer { refreshing = nil }
        do {
            let fresh = try await task.value
            try save(fresh)
            return fresh
        } catch EVOLVError.signInFailed {
            // The refresh token was rejected: the session is over.
            try? save(nil)
            throw EVOLVError.authenticationRequired
        }
    }

    /// The outcome of creating an account.
    public enum SignUpResult: Sendable, Equatable {
        /// Signed in straight away (email confirmation is off for the project).
        case signedIn(AuthSession)
        /// Supabase sent a confirmation email; sign in after following its link.
        case confirmationSent
    }

    /// Creates an EVOLV account (the same account system as the website).
    /// `redirectTo` is where the confirmation link lands (the website's sign-in page).
    public func signUp(email: String, password: String, redirectTo: URL?) async throws -> SignUpResult {
        var url = config.supabaseURL.appendingPathComponent("auth/v1/signup")
        if let redirectTo { url = url.appending(queryItems: [URLQueryItem(name: "redirect_to", value: redirectTo.absoluteString)]) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.httpBody = try JSONSerialization.data(withJSONObject: ["email": email.trimmingCharacters(in: .whitespacesAndNewlines), "password": password])
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
        let (data, http) = try await transport.send(req)
        guard (200..<300).contains(http.statusCode) else { throw Self.authError(status: http.statusCode, data: data) }
        if let t = try? JSONDecoder().decode(TokenResponse.self, from: data) {
            let s = session(from: t)
            try save(s)
            return .signedIn(s)
        }
        return .confirmationSent
    }

    /// Emails a password-reset link. Succeeds whether or not the address has an
    /// account (no account enumeration); rate limits and network errors throw.
    public func sendPasswordReset(email: String, redirectTo: URL?) async throws {
        var url = config.supabaseURL.appendingPathComponent("auth/v1/recover")
        if let redirectTo { url = url.appending(queryItems: [URLQueryItem(name: "redirect_to", value: redirectTo.absoluteString)]) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.httpBody = try JSONSerialization.data(withJSONObject: ["email": email.trimmingCharacters(in: .whitespacesAndNewlines)])
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
        let (data, http) = try await transport.send(req)
        if http.statusCode == 429 || http.statusCode >= 500 { throw Self.authError(status: http.statusCode, data: data) }
    }

    /// Changes the signed-in user's password.
    public func updatePassword(_ password: String) async throws {
        let token = try await accessToken()
        var req = URLRequest(url: config.supabaseURL.appendingPathComponent("auth/v1/user"))
        req.httpMethod = "PUT"
        req.httpBody = try JSONSerialization.data(withJSONObject: ["password": password])
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, http) = try await transport.send(req)
        guard (200..<300).contains(http.statusCode) else { throw Self.authError(status: http.statusCode, data: data) }
    }

    /// The website's password rule (src/components/auth/auth-provider.tsx).
    public static let minPasswordLength = 10
    public static func passwordProblem(_ pw: String) -> String? {
        if pw.count < minPasswordLength { return "Use at least \(minPasswordLength) characters." }
        if pw.rangeOfCharacter(from: .letters) == nil || pw.rangeOfCharacter(from: .decimalDigits) == nil { return "Use both letters and numbers." }
        if pw.count > 72 { return "Use at most 72 characters." }
        return nil
    }

    /// Ends this device's session (other devices stay signed in), or every
    /// session of the account with `everywhere`.
    public func signOut(everywhere: Bool = false) async {
        if let s = session {
            var req = URLRequest(url: config.supabaseURL.appendingPathComponent("auth/v1/logout").appending(queryItems: [URLQueryItem(name: "scope", value: everywhere ? "global" : "local")]))
            req.httpMethod = "POST"
            req.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
            req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
            _ = try? await transport.send(req)
        }
        try? save(nil)
    }

    private func save(_ s: AuthSession?) throws {
        cached = s
        loaded = true
        try store.set(s.map { try JSON.encoder.encode($0) } ?? nil, for: Self.keychainKey)
    }

    private struct TokenResponse: Decodable {
        let access_token: String
        let refresh_token: String
        let expires_in: Double?
        let expires_at: Double?
        let user: User
        struct User: Decodable {
            let id: String
            let email: String?
        }
    }

    private struct AuthErrorBody: Decodable {
        let error_description: String?
        let msg: String?
        let message: String?
        let error: String?
    }

    private func tokenRequest(grant: String, body: Data) async throws -> AuthSession {
        var req = URLRequest(url: config.supabaseURL.appendingPathComponent("auth/v1/token").appending(queryItems: [URLQueryItem(name: "grant_type", value: grant)]))
        req.httpMethod = "POST"
        req.httpBody = body
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
        let (data, http) = try await transport.send(req)
        if http.statusCode == 200 {
            guard let t = try? JSONDecoder().decode(TokenResponse.self, from: data) else { throw EVOLVError.invalidResponse }
            return session(from: t)
        }
        // Temporary: never end a session because of a rate limit or an outage.
        if http.statusCode >= 500 || http.statusCode == 429 { throw EVOLVError.network("Sign-in service unavailable (\(http.statusCode))") }
        throw Self.authError(status: http.statusCode, data: data)
    }

    private func session(from t: TokenResponse) -> AuthSession {
        let expires = t.expires_at.map { Date(timeIntervalSince1970: $0) } ?? now().addingTimeInterval(t.expires_in ?? 3600)
        return AuthSession(accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: expires, userID: t.user.id, email: t.user.email)
    }

    /// Supabase Auth error → the website's wording (describeAuthError).
    static func authError(status: Int, data: Data) -> EVOLVError {
        if status == 429 { return .signInFailed("Too many attempts. Wait a minute and try again.") }
        if status >= 500 { return .network("Sign-in service unavailable (\(status))") }
        let e = try? JSONDecoder().decode(AuthErrorBody.self, from: data)
        let raw = e?.error_description ?? e?.msg ?? e?.message ?? e?.error ?? "Sign-in failed"
        let l = raw.lowercased()
        if l.contains("invalid login") { return .signInFailed("The email or password is incorrect.") }
        if l.contains("email not confirmed") { return .signInFailed("Confirm your email first: open the link EVOLV sent you, then sign in.") }
        if l.contains("already registered") || l.contains("already been registered") { return .signInFailed("An account with this email already exists. Sign in instead.") }
        if l.contains("signups not allowed") || l.contains("signup is disabled") { return .signInFailed("New accounts are not open. Ask the owner for an invitation.") }
        if l.contains("same password") || l.contains("different from the old") { return .signInFailed("Choose a password different from your current one.") }
        if l.contains("weak") || l.contains("password should") { return .signInFailed("That password is too weak. Use at least 10 characters with letters and numbers.") }
        return .signInFailed(raw)
    }
}
