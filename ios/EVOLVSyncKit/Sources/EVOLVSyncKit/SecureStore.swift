import Foundation
import Security

/// Small secrets (the session tokens, the installation id) in the Keychain.
public protocol SecureStore: Sendable {
    func data(for key: String) throws -> Data?
    func set(_ data: Data?, for key: String) throws
}

public struct KeychainError: Error, LocalizedError, Equatable {
    public let status: OSStatus
    public var errorDescription: String? { "Keychain error \(status)" }
}

/// Generic-password Keychain items for this app.
///
/// Accessibility is "after first unlock, this device only": HealthKit
/// background delivery can wake the app while the phone is locked (after it
/// was unlocked once since restart), and the session must be readable then.
/// "This device only" keeps tokens out of backups and off other devices.
public struct KeychainStore: SecureStore {
    public let service: String

    public init(service: String = "com.evolv.sync") {
        self.service = service
    }

    private func base(_ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
    }

    public func data(for key: String) throws -> Data? {
        var q = base(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
        return out as? Data
    }

    public func set(_ data: Data?, for key: String) throws {
        let q = base(key)
        guard let data else {
            let status = SecItemDelete(q as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError(status: status) }
            return
        }
        let attrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(q as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            var add = q
            add.merge(attrs) { $1 }
            status = SecItemAdd(add as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }
}

/// For tests and previews.
public final class MemorySecureStore: SecureStore, @unchecked Sendable {
    private var items: [String: Data] = [:]
    private let lock = NSLock()

    public init() {}

    public func data(for key: String) throws -> Data? {
        lock.lock(); defer { lock.unlock() }
        return items[key]
    }

    public func set(_ data: Data?, for key: String) throws {
        lock.lock(); defer { lock.unlock() }
        items[key] = data
    }
}

public extension SecureStore {
    /// A random id for this installation, created once and kept in the Keychain.
    /// It identifies this iPhone's connection (health_integrations.installation_id).
    func installationID() throws -> String {
        if let d = try data(for: "installation-id"), let s = String(data: d, encoding: .utf8), !s.isEmpty { return s }
        let id = UUID().uuidString.lowercased()
        try set(Data(id.utf8), for: "installation-id")
        return id
    }
}
