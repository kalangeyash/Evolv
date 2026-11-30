import Foundation

/// Build-time configuration (ios/Config/EVOLVSync.xcconfig → Info.plist).
///
/// Only the Supabase URL and its PUBLIC publishable (or legacy anon) key ship
/// in the app, exactly like the website. Every table is protected by Row Level
/// Security, and the user signs in with their own EVOLV account. A secret /
/// service-role key would bypass RLS, so it is refused here.
public struct EVOLVConfiguration: Sendable, Equatable {
    public let supabaseURL: URL
    public let publishableKey: String
    public let websiteURL: URL?

    public enum ConfigError: Error, LocalizedError, Equatable {
        case missing(String)
        case secretKey

        public var errorDescription: String? {
            switch self {
            case .missing(let k): return "EVOLV Sync was built without \(k). Set it in ios/Config/Local.xcconfig and rebuild."
            case .secretKey: return "EVOLV Sync was built with a Supabase secret key. Only the publishable key may be used in the app."
            }
        }
    }

    public init(supabaseURL: URL, publishableKey: String, websiteURL: URL?) throws {
        try Self.assertPublicKey(publishableKey)
        self.supabaseURL = supabaseURL
        self.publishableKey = publishableKey
        self.websiteURL = websiteURL
    }

    /// Reads EVOLVSupabaseURL, EVOLVSupabasePublishableKey and EVOLVWebsiteURL from Info.plist.
    public static func fromBundle(_ bundle: Bundle = .main) throws -> EVOLVConfiguration {
        func value(_ key: String) -> String? {
            guard let s = bundle.object(forInfoDictionaryKey: key) as? String else { return nil }
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            return t.isEmpty || t.hasPrefix("$(") ? nil : t
        }
        guard let urlString = value("EVOLVSupabaseURL"), let url = URL(string: urlString) else { throw ConfigError.missing("EVOLV_SUPABASE_URL") }
        guard let key = value("EVOLVSupabasePublishableKey") else { throw ConfigError.missing("EVOLV_SUPABASE_PUBLISHABLE_KEY") }
        return try EVOLVConfiguration(supabaseURL: url, publishableKey: key, websiteURL: value("EVOLVWebsiteURL").flatMap(URL.init(string:)))
    }

    /// Throws if a key would grant more than public, RLS-limited access.
    public static func assertPublicKey(_ key: String) throws {
        if key.isEmpty { throw ConfigError.missing("EVOLV_SUPABASE_PUBLISHABLE_KEY") }
        if key.hasPrefix("sb_secret_") { throw ConfigError.secretKey }
        let parts = key.split(separator: ".")
        if parts.count == 3 {
            var b64 = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            while b64.count % 4 != 0 { b64 += "=" }
            if let data = Data(base64Encoded: b64),
               let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let role = payload["role"] as? String, role != "anon" {
                throw ConfigError.secretKey
            }
        }
    }
}
