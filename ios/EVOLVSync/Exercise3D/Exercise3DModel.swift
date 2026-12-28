import Foundation
import Network
import SwiftUI
import EVOLVSyncKit

/// Preferences for the 3D demonstrations. On this iPhone only, like on the website.
struct Exercise3DPrefs: Codable, Equatable {
    static let speeds: [Double] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]
    static let cameras = [("auto", "Best view"), ("front", "Front"), ("back", "Back"), ("left", "Left"), ("right", "Right"), ("three-quarter", "Three-quarter")]

    var body = ExerciseBody.male
    var speed = 1.0
    var camera = "auto"
    var highlight = true
    var equipment = true
    var autoplay = true
    var loop = true
    var autoRotate = false
    var batterySaver = false
    var reducedMotion = false
    var wifiOnly = false
    var bothBodies = false
    /// "exercise:body" of everything downloaded on purpose.
    var downloads: [String] = []

    init() {}
    // A value that is missing or no longer valid falls back to its default instead of losing the rest.
    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func get<T: Decodable>(_ k: CodingKeys, _ d: T) -> T { (try? c.decode(T.self, forKey: k)) ?? d }
        body = get(.body, .male)
        speed = Self.speeds.contains(get(.speed, 1)) ? get(.speed, 1) : 1
        camera = Self.cameras.contains { $0.0 == get(.camera, "auto") } ? get(.camera, "auto") : "auto"
        highlight = get(.highlight, true)
        equipment = get(.equipment, true)
        autoplay = get(.autoplay, true)
        loop = get(.loop, true)
        autoRotate = get(.autoRotate, false)
        batterySaver = get(.batterySaver, false)
        reducedMotion = get(.reducedMotion, false)
        wifiOnly = get(.wifiOnly, false)
        bothBodies = get(.bothBodies, false)
        downloads = get(.downloads, [])
    }
}

struct Exercise3DPersonal: Codable, Equatable {
    var favorites: [String] = []
    var recent: [String] = []
}

/// Catalog, preferences, favourites and downloads of the 3D demonstrations.
/// The app works without any of it: if the catalog cannot be read, the
/// buttons that lead here are simply not shown.
@MainActor
@Observable
final class Exercise3DModel {
    static let shared = Exercise3DModel(website: AppEnvironment.shared.config?.websiteURL)
    static let key = "evolv-3d"

    let catalog: Exercise3DCatalog?
    let store: Exercise3DStore?
    var prefs: Exercise3DPrefs { didSet { if prefs != oldValue { save(prefs, Self.key) } } }
    private(set) var personal = Exercise3DPersonal()
    private(set) var storedBytes: Int?
    struct Job: Equatable { var label: String; var progress: Double }
    private(set) var job: Job?
    private(set) var failure: (message: String, label: String, items: [(Exercise3D, ExerciseBody)])?
    private var task: Task<Void, Never>?
    private var user: String?
    private let defaults: UserDefaults
    private let network = NWPathMonitor()

    init(defaults: UserDefaults = .standard, website: URL? = nil, transport: any HTTPTransport = URLSessionTransport()) {
        self.defaults = defaults
        prefs = defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(Exercise3DPrefs.self, from: $0) } ?? Exercise3DPrefs()
        let catalog = try? Exercise3DCatalog.bundled()
        self.catalog = catalog
        if let catalog, let root = try? Exercise3DStore.defaultRoot() {
            store = Exercise3DStore(catalog: catalog, website: website, root: root, transport: transport)
        } else {
            store = nil
        }
        let store = store
        let version = catalog?.version
        if let version, defaults.string(forKey: Self.key + "-version") != version {
            // Another version of the 3D files: earlier downloads belong to files that are no longer used.
            prefs.downloads = []
            defaults.set(version, forKey: Self.key + "-version")
        }
        network.start(queue: .global(qos: .utility))
        Task { await store?.dropOldVersions() }
    }

    private func save<T: Encodable>(_ value: T, _ key: String) { defaults.set(try? JSONEncoder().encode(value), forKey: key) }

    /// RealityKit's low-level meshes, which move the body, need iOS 18.
    static var isSupported: Bool {
        if #available(iOS 18, macOS 15, *) { return true }
        return false
    }

    // MARK: Favourites and recently viewed, per account

    func use(user id: String?) {
        guard id != user else { return }
        user = id
        personal = id.flatMap { defaults.data(forKey: "\(Self.key)-personal-\($0)") }.flatMap { try? JSONDecoder().decode(Exercise3DPersonal.self, from: $0) } ?? Exercise3DPersonal()
    }
    private func savePersonal() { if let user { save(personal, "\(Self.key)-personal-\(user)") } }
    func isFavorite(_ e: Exercise3D) -> Bool { personal.favorites.contains(e.id) }
    func toggleFavorite(_ e: Exercise3D) {
        if let i = personal.favorites.firstIndex(of: e.id) { personal.favorites.remove(at: i) } else { personal.favorites.append(e.id) }
        savePersonal()
    }
    func viewed(_ e: Exercise3D) {
        guard personal.recent.first != e.id else { return }
        personal.recent = Array(([e.id] + personal.recent.filter { $0 != e.id }).prefix(12))
        savePersonal()
    }

    // MARK: Downloads

    var bodies: [ExerciseBody] { prefs.bothBodies ? ExerciseBody.allCases : [prefs.body] }
    func items(_ list: [Exercise3D]) -> [(Exercise3D, ExerciseBody)] { list.flatMap { e in bodies.map { (e, $0) } } }
    private func key(_ i: (Exercise3D, ExerciseBody)) -> String { "\(i.0.id):\(i.1.rawValue)" }
    func isDownloaded(_ e: Exercise3D) -> Bool { bodies.allSatisfy { prefs.downloads.contains(key((e, $0))) } }
    var downloadedExercises: [Exercise3D] {
        var seen = Set<String>()
        return prefs.downloads.compactMap { $0.split(separator: ":").first.map(String.init) }.filter { seen.insert($0).inserted }.compactMap { catalog?.exercise($0) }
    }
    private var pinned: [(Exercise3D, ExerciseBody)] {
        prefs.downloads.compactMap { d in
            let p = d.split(separator: ":").map(String.init)
            guard p.count == 2, let e = catalog?.exercise(p[0]), let b = ExerciseBody(rawValue: p[1]) else { return nil }
            return (e, b)
        }
    }

    /// One download at a time. It goes on while the user moves through the app.
    func download(_ items: [(Exercise3D, ExerciseBody)], label: String, onCellular: Bool = false) {
        guard let store, job == nil, !items.isEmpty else { return }
        failure = nil
        if prefs.wifiOnly, !onCellular, network.currentPath.isExpensive {
            failure = ("Downloads are set to Wi-Fi only.", label, items)
            return
        }
        job = Job(label: label, progress: 0)
        task = Task {
            do {
                try await store.download(items) { p in Task { @MainActor in if self.job?.label == label { self.job?.progress = p } } }
                prefs.downloads += items.map(key).filter { !prefs.downloads.contains($0) }
            } catch is CancellationError {
                // Finished files are kept; downloading again continues.
            } catch {
                if !Task.isCancelled { failure = (Exercise3DError.message(for: error), label, items) }
            }
            job = nil
            await refreshStorage()
        }
    }
    func cancelDownload() { task?.cancel() }
    func removeDownload(_ e: Exercise3D) {
        prefs.downloads.removeAll { $0.hasPrefix("\(e.id):") }
        Task { await trim() }
    }
    func trim() async { await store?.trim(keeping: pinned); await refreshStorage() }
    func clearStorage() async {
        await store?.clear()
        prefs.downloads = []
        await refreshStorage()
    }
    func refreshStorage() async { storedBytes = await store?.storedBytes() }
    func resetPrefs() {
        var fresh = Exercise3DPrefs()
        fresh.downloads = prefs.downloads
        prefs = fresh
    }

    static func size(_ bytes: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }
}
