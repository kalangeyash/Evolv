import Foundation
import HealthKit
import EVOLVSyncKit

/// The app's composition root: one instance of every long-lived service,
/// created at launch (before HealthKit delivers background updates): the
/// Supabase session, EVOLV Core for everything the app shows and saves, and
/// the Apple Health sync engine.
@MainActor
final class AppEnvironment {
    static let shared = AppEnvironment()

    /// Identifier of the BGAppRefreshTask (also in Info.plist).
    static let refreshTaskID = "com.evolv.sync.refresh"

    let config: EVOLVConfiguration?
    let configError: String?
    let keychain: KeychainStore
    let healthStore = HKHealthStore()
    let source: HealthKitDataSource
    let store: SyncStore
    let network = NetworkMonitor()
    let auth: AuthClient?
    let api: SupabaseSyncAPI?
    let engine: SyncEngine?
    /// EVOLV Core: the website's repositories, importer and analytics in JavaScriptCore.
    let core: CoreEngine?
    #if os(iOS)
    let observers: HealthObserverCenter?
    #endif

    private init() {
        keychain = KeychainStore(service: (Bundle.main.bundleIdentifier ?? "com.evolv.sync") + ".auth")
        source = HealthKitDataSource(healthStore: healthStore)
        store = SyncStore(directory: try? SyncStore.defaultDirectory())
        var cfg: EVOLVConfiguration?
        var cfgError: String?
        do {
            cfg = try EVOLVConfiguration.fromBundle()
        } catch {
            cfgError = error.localizedDescription
        }
        config = cfg
        if let cfg {
            let transport = URLSessionTransport()
            let auth = AuthClient(config: cfg, transport: transport, store: keychain)
            let api = SupabaseSyncAPI(config: cfg, transport: transport, auth: auth)
            let engine = SyncEngine(source: source, api: api, store: store, session: auth, reachability: network)
            self.auth = auth
            self.api = api
            self.engine = engine
            do {
                core = try CoreEngine(script: CoreEngine.bundledScript(), http: CoreHTTP(config: cfg, transport: transport, auth: auth))
            } catch {
                core = nil
                cfgError = error.localizedDescription
            }
            #if os(iOS)
            observers = HealthObserverCenter(healthStore: healthStore, engine: engine)
            #endif
        } else {
            auth = nil
            api = nil
            engine = nil
            core = nil
            #if os(iOS)
            observers = nil
            #endif
        }
        configError = cfgError
    }

    /// Registers HealthKit observers for the enabled types, if this iPhone is
    /// connected. Must run on every launch: observers do not survive termination.
    func startObserversIfConnected() {
        #if os(iOS)
        let s = store.initialState
        guard s.integrationID != nil, !s.enabledTypes.isEmpty else { return }
        observers?.start(types: s.enabledTypes)
        #endif
    }

    func startObservers(types: [SyncTypeID]) {
        #if os(iOS)
        observers?.start(types: types)
        #endif
    }

    func stopObservers() async {
        #if os(iOS)
        await observers?.stop()
        #endif
    }

    var installationID: String {
        (try? keychain.installationID()) ?? UUID().uuidString.lowercased()
    }
}
