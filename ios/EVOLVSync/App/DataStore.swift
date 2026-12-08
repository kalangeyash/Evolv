import Foundation
import Observation
import EVOLVSyncKit

/// The app's gateway to EVOLV Core (the website's domain layer). Screens
/// load their models through it; every save goes through `save`, which
/// reports the result in plain language and bumps `revision` so every open
/// screen reloads. Nothing is cached on the device: like the website, the
/// cloud database is the only copy.
@MainActor
@Observable
final class DataStore {
    /// The day the Today and Journal screens show.
    var selectedDate: String = Day.today
    /// Incremented after every successful write (and on foreground / sync).
    private(set) var revision = 0
    var toast: Toast?
    /// True while a save is in flight (disables Save buttons).
    private(set) var saving = false

    private let core: CoreEngine?
    /// Called when the session ended (the app returns to Sign in).
    var onSessionEnded: () -> Void = {}

    init(core: CoreEngine?) {
        self.core = core
    }

    func refresh() { revision &+= 1 }

    func load<T: Decodable & Sendable>(_ name: String, _ args: [String: Any] = [:]) async throws -> T {
        guard let core else { throw CoreFailure(name: "ConfigError", message: "EVOLV is not configured.") }
        do {
            return try await core.call(name, args)
        } catch let e as CoreFailure where e.isAuthenticationRequired {
            onSessionEnded()
            throw e
        }
    }

    /// Runs a write. On success shows `success` (if any) and refreshes every
    /// screen; on failure shows the reason (which always says nothing was saved).
    @discardableResult
    func save(_ name: String, _ args: [String: Any] = [:], success: String? = nil) async -> Bool {
        (try? await saveReturning(name, args, success: success) as AnyJSON?) != nil
    }

    func saveReturning<T: Decodable & Sendable>(_ name: String, _ args: [String: Any] = [:], success: String? = nil) async throws -> T {
        saving = true
        defer { saving = false }
        do {
            let v: T = try await load(name, args)
            refresh()
            if let success { show(.success, success) }
            return v
        } catch {
            show(.error, error.localizedDescription)
            throw error
        }
    }

    func show(_ kind: Toast.Kind, _ message: String) {
        let t = Toast(kind: kind, message: message)
        toast = t
        Task {
            try? await Task.sleep(for: .seconds(kind == .error ? 5 : 2.5))
            if toast?.id == t.id { toast = nil }
        }
    }

    func reset() {
        selectedDate = Day.today
        toast = nil
        refresh()
    }
}
