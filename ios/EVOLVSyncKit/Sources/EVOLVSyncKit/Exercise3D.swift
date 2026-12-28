import CryptoKit
import Foundation

/// The 3D exercise catalog in the app. It mirrors src/lib/exercise3d/catalog.ts
/// and reads the same generated data, so the website and the app always open
/// the same demonstration for a name. Nothing here guesses: a name is in the
/// reviewed table or it has no demonstration.
public enum ExerciseBody: String, CaseIterable, Codable, Sendable {
    case male, female
}

public struct Exercise3D: Decodable, Identifiable, Hashable, Sendable {
    public struct Muscle: Decodable, Hashable, Sendable {
        public let name: String
        /// Illustrative: the hardest working muscle has about 1. Not a measurement.
        public let share: Double
    }
    public struct Mistake: Decodable, Hashable, Identifiable, Sendable {
        public let id: String
        public let region: String
        public let label: String
    }
    struct Files: Decodable, Hashable, Sendable {
        let rig: String
        let gear: [String]
        let bytes: Int
    }

    public let id: String
    public let name: String
    public let frames: Int
    public let fps: Int
    public let movement: String
    public let equipment: [String]
    public let muscles: [Muscle]
    public let mistakes: [Mistake]
    public let hasEquipment: Bool
    let male: Files
    let female: Files

    func files(_ body: ExerciseBody) -> Files { body == .male ? male : female }

    public static func == (a: Exercise3D, b: Exercise3D) -> Bool { a.id == b.id }
    public func hash(into h: inout Hasher) { h.combine(id) }
}

/// EVOLV's written guide of an exercise (src/lib/training/library.ts).
public struct ExerciseGuide: Decodable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let aliases: [String]
    public let primary: [String]
    public let secondary: [String]
    public let equipment: [String]
    public let difficulty: String
    public let kind: String
    public let group: String
    public let setup: [String]
    public let steps: [String]
    public let breathing: String
    public let rom: String
    public let mistakes: [String]
    public let safety: [String]
    public let alternatives: [String]
}

public struct Exercise3DLicense: Decodable, Identifiable, Sendable {
    public var id: String { name }
    public let name: String
    public let source: String
    public let use: String
    public let url: String
    public let text: String
}

public struct Exercise3DCatalog: Sendable {
    struct Mapping: Decodable, Sendable {
        let animation: String
        let variants: [String: String]?
    }
    private struct Raw: Decodable {
        let version: String
        let manifestSha256: String
        let skins: [String: Int]
        let rigs: [String: Int]
        let equipment: [String: Int]
        let guides: [String: Mapping]
        let guideOf: [String: String]
        let names: [String: String]
        let exercises: [Exercise3D]
    }
    private struct App: Decodable {
        struct Muscle: Decodable { let muscle: String?; let group: String }
        let muscles: [String: Muscle]
        let guides: [ExerciseGuide]
        let vectors: [[String]]
    }

    public let version: String
    public let exercises: [Exercise3D]
    public let guides: [ExerciseGuide]
    let manifestSha256: String
    let mapping: [String: Mapping]
    let guideOf: [String: String]
    let names: [String: String]
    /// [name, equipment, demonstration the website opens or ""]
    let vectors: [[String]]
    private let sizes: (skins: [String: Int], rigs: [String: Int], equipment: [String: Int])
    private let evolvMuscle: [String: String]
    private let groups: [String: String]
    private let byID: [String: Exercise3D]
    private let guideByID: [String: ExerciseGuide]

    static func resource(_ name: String) throws -> Data {
        guard let url = Bundle.module.url(forResource: name, withExtension: "json") else {
            throw Exercise3DError.missing
        }
        return try Data(contentsOf: url)
    }

    public static func bundled() throws -> Exercise3DCatalog {
        try Exercise3DCatalog(catalog: resource("exercise3d-catalog"), app: resource("exercise3d-app"))
    }

    public static func licenses() -> [Exercise3DLicense] {
        (try? JSONDecoder().decode([Exercise3DLicense].self, from: resource("exercise3d-licenses"))) ?? []
    }

    init(catalog: Data, app: Data) throws {
        let raw = try JSONDecoder().decode(Raw.self, from: catalog)
        let extra = try JSONDecoder().decode(App.self, from: app)
        version = raw.version
        manifestSha256 = raw.manifestSha256
        exercises = raw.exercises
        guides = extra.guides
        mapping = raw.guides
        guideOf = raw.guideOf
        names = raw.names
        vectors = extra.vectors
        sizes = (raw.skins, raw.rigs, raw.equipment)
        evolvMuscle = extra.muscles.compactMapValues(\.muscle)
        groups = extra.muscles.mapValues(\.group)
        byID = Dictionary(raw.exercises.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        guideByID = Dictionary(extra.guides.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }

    // MARK: Lookup

    public func exercise(_ id: String?) -> Exercise3D? { id.flatMap { byID[$0] } }
    public func guide(_ id: String?) -> ExerciseGuide? { id.flatMap { guideByID[$0] } }
    public func guide(for exercise: Exercise3D) -> ExerciseGuide? { guide(guideOf[exercise.id]) }
    public func demonstration(of guide: ExerciseGuide) -> Exercise3D? { exercise(mapping[guide.id]?.animation) }

    /// The same normalisation as `normalizeText` on the website.
    public static func normalize(_ s: String) -> String {
        var out = ""
        var gap = false
        for u in s.decomposedStringWithCompatibilityMapping.lowercased().replacingOccurrences(of: "&", with: " and ").unicodeScalars {
            if (0x300...0x36F).contains(u.value) { continue }
            let keep = (97...122).contains(u.value) || (48...57).contains(u.value) || (0x900...0x97F).contains(u.value)
            if keep {
                if gap, !out.isEmpty { out.append(" ") }
                gap = false
                out.unicodeScalars.append(u)
            } else {
                gap = true
            }
        }
        return out
    }

    private static let gearWords: [(words: Set<String>, gear: String)] = [
        (["barbell", "ez", "bb"], "barbell"), (["dumbbell", "dumbbells", "db"], "dumbbells"), (["kettlebell", "kettlebells"], "kettlebell"), (["cable", "cables"], "cables"),
        (["band", "bands"], "resistance-bands"), (["machine", "machines", "smith"], "machines"), (["bodyweight"], "bodyweight"),
    ]
    private static let gearName = ["barbell": "barbell", "dumbbells": "dumbbell", "kettlebell": "kettlebell", "cables": "cable", "resistance-bands": "band", "machines": "machine", "bodyweight": "bodyweight"]
    private static let loads: Set<String> = ["barbell", "dumbbells", "kettlebell", "cables", "machines", "resistance-bands"]

    /// The equipment a free-text field names, if it names exactly one kind.
    static func gear(from text: String?) -> String? {
        guard let text else { return nil }
        let words = Set(normalize(text).replacingOccurrences(of: "body weight", with: "bodyweight").split(separator: " ").map(String.init))
        let hits = gearWords.filter { !$0.words.isDisjoint(with: words) }
        return hits.count == 1 ? hits[0].gear : nil
    }

    private func uses(_ e: Exercise3D, _ gear: String) -> Bool {
        e.equipment.contains(gear) || (gear == "bodyweight" && Self.loads.isDisjoint(with: e.equipment))
    }

    /// The demonstration for a name from a workout or the personal library.
    /// `equipment` is what the user recorded: if it contradicts the
    /// demonstration, one with the right equipment is used, or none.
    public func resolve(name: String, equipment: String? = nil) -> Exercise3D? {
        let key = Self.normalize(name)
        guard !key.isEmpty, let e = exercise(names[key]) else { return nil }
        guard let gear = Self.gear(from: equipment), !uses(e, gear) else { return e }
        let id = guideOf[e.id].flatMap { mapping[$0]?.variants?[gear] } ?? Self.gearName[gear].flatMap { names["\($0) \(key)"] }
        guard let other = exercise(id), uses(other, gear) else { return nil }
        return other
    }

    /// The written guide whose name or alias is exactly this.
    public func guide(named name: String) -> ExerciseGuide? {
        let key = Self.normalize(name)
        guard !key.isEmpty else { return nil }
        return guides.first { g in ([g.name] + g.aliases).contains { Self.normalize($0) == key } }
    }

    // MARK: Muscles

    /// For each muscle, whether it is primary: EVOLV's own classification where there is a guide, otherwise the hardest working ones.
    public func primaryMuscles(_ e: Exercise3D) -> [Bool] {
        let most = e.muscles.map(\.share).max() ?? 1
        let byShare = e.muscles.map { $0.share >= 0.8 * most }
        guard let guide = guide(for: e) else { return byShare }
        let roles = e.muscles.map { evolvMuscle[$0.name].map(guide.primary.contains) ?? false }
        return roles.contains(true) ? roles : byShare
    }

    /// The muscle group a workout logs it under.
    public func group(_ e: Exercise3D) -> String {
        if let g = guide(for: e) { return g.group }
        return e.movement == "Cardio" ? "Cardio" : groups[e.muscles.first?.name ?? ""] ?? "Other"
    }

    /// Every word has to appear in the name, an alias, a muscle or the equipment.
    public func matches(_ e: Exercise3D, query: String) -> Bool {
        let words = Self.normalize(query).split(separator: " ")
        guard !words.isEmpty else { return true }
        let g = guide(for: e)
        let text = ([e.name, g?.name ?? ""] + (g?.aliases ?? []) + e.muscles.map(\.name) + e.equipment).map(Self.normalize).joined(separator: " | ")
        return words.allSatisfy { text.contains($0) }
    }

    // MARK: Files

    public func files(_ e: Exercise3D, _ body: ExerciseBody) -> [String] {
        let f = e.files(body)
        return ["clips/\(e.id)-\(body.rawValue).bin", "skins/\(body.rawValue).jpg"] + (["rigs/\(f.rig)"] + f.gear.map { "equipment/\($0)" }).flatMap { ["\($0).json", "\($0).bin"] }
    }

    /// Download size, with parts that exercises share counted once.
    public func bytes(_ list: [Exercise3D], _ bodies: [ExerciseBody]) -> Int {
        var shared: [String: Int] = [:]
        var total = 0
        for e in list {
            for body in bodies {
                let f = e.files(body)
                total += f.bytes
                shared["s\(body.rawValue)"] = sizes.skins[body.rawValue]
                shared["r\(f.rig)"] = sizes.rigs[f.rig]
                for g in f.gear { shared["e\(g)"] = sizes.equipment[g] }
            }
        }
        return total + shared.values.reduce(0, +)
    }
}

// MARK: - Files on the device

public enum Exercise3DError: Error, Equatable, Sendable {
    case offline, network, missing, corrupt, storage, unavailable

    /// What the user is told: never a URL, a status code or a system message.
    public var message: String {
        switch self {
        case .offline: return "Connect to the internet to download this exercise."
        case .storage: return "There is not enough free storage on this iPhone. Remove some downloaded exercises and try again."
        case .unavailable: return "3D preview is currently unavailable."
        case .network, .missing, .corrupt: return "Unable to load the demonstration. Please try again."
        }
    }

    public static func message(for error: any Error) -> String { ((error as? Exercise3DError) ?? .unavailable).message }
}

/// Downloads the 3D files from the EVOLV website, checks each against its
/// SHA-256 and keeps them in the folder layout the player expects. They can
/// be downloaded again at any time, so they are left out of iCloud backups.
/// Nothing personal is stored or sent.
public actor Exercise3DStore {
    /// Files kept from browsing, beyond what the user downloaded on purpose.
    public static let browseLimit = 120_000_000

    private struct Manifest: Decodable {
        struct File: Decodable {
            let size: Int
            let hash: String
            init(from decoder: any Decoder) throws {
                var c = try decoder.unkeyedContainer()
                size = try c.decode(Int.self)
                hash = try c.decode(String.self)
            }
        }
        let files: [String: File]
    }

    /// The folder of this version, for the player.
    public nonisolated let folder: URL
    private nonisolated let root: URL
    private nonisolated let remote: URL?
    private let catalog: Exercise3DCatalog
    private let transport: any HTTPTransport
    private let freeSpace: @Sendable (URL) -> Int64?
    private var manifest: Manifest?
    private var running: [String: Task<Void, any Error>] = [:]
    /// Checked since the app started; a file on disk is hashed once per launch.
    private var checked: Set<String> = []

    public static func defaultRoot() throws -> URL {
        try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("Exercise3D", isDirectory: true)
    }

    public init(catalog: Exercise3DCatalog, website: URL?, root: URL, transport: any HTTPTransport = URLSessionTransport(),
                freeSpace: @escaping @Sendable (URL) -> Int64? = { try? $0.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage }) {
        self.catalog = catalog
        self.root = root
        self.transport = transport
        self.freeSpace = freeSpace
        folder = root.appendingPathComponent(catalog.version, isDirectory: true)
        remote = website?.appendingPathComponent("exercise3d/\(catalog.version)", isDirectory: true)
    }

    public nonisolated func previewURL(_ id: String) -> URL? {
        let local = folder.appendingPathComponent("previews/\(id).webp")
        return FileManager.default.fileExists(atPath: local.path) ? local : remote?.appendingPathComponent("previews/\(id).webp")
    }

    /// Makes sure everything one demonstration needs is here and undamaged.
    public func prepare(_ e: Exercise3D, _ body: ExerciseBody, progress: (@Sendable (Double) -> Void)? = nil) async throws {
        try await download([(e, body)], progress: progress)
    }

    /// Finished files stay when this is cancelled or fails, so trying again continues.
    public func download(_ items: [(Exercise3D, ExerciseBody)], progress: (@Sendable (Double) -> Void)? = nil) async throws {
        let m = try await loadManifest()
        var files: [String] = []
        var seen: Set<String> = []
        for (e, body) in items { for f in catalog.files(e, body) where seen.insert(f).inserted { files.append(f) } }
        let total = try files.reduce(0) { sum, f in
            guard let x = m.files[f] else { throw Exercise3DError.missing }
            return sum + x.size
        }
        let todo = files.filter { !isReady($0, m) }
        var done = total - todo.reduce(0) { $0 + m.files[$1]!.size }
        if let free = freeSpace(root), !todo.isEmpty, Int64(total - done) + 20_000_000 > free { throw Exercise3DError.storage }
        progress?(total == 0 ? 1 : Double(done) / Double(total))
        try await withThrowingTaskGroup(of: String.self) { group in
            var queue = todo.makeIterator()
            for _ in 0..<4 { if let f = queue.next() { group.addTask { try await self.fetch(f); return f } } }
            while let f = try await group.next() {
                done += m.files[f]!.size
                progress?(Double(done) / Double(total))
                if let next = queue.next() { group.addTask { try await self.fetch(next); return next } }
            }
        }
        // Small list pictures, so the library looks right offline. Not essential.
        for (e, _) in items where !FileManager.default.fileExists(atPath: folder.appendingPathComponent("previews/\(e.id).webp").path) {
            guard !Task.isCancelled, let remote, let data = try? await get(remote.appendingPathComponent("previews/\(e.id).webp")) else { continue }
            try? write(data, "previews/\(e.id).webp")
        }
    }

    public func has(_ e: Exercise3D, _ body: ExerciseBody) -> Bool {
        catalog.files(e, body).allSatisfy { FileManager.default.fileExists(atPath: folder.appendingPathComponent($0).path) }
    }

    private func isReady(_ path: String, _ m: Manifest) -> Bool {
        let file = folder.appendingPathComponent(path)
        guard let expected = m.files[path], FileManager.default.fileExists(atPath: file.path) else { return false }
        if checked.contains(path) { return true }
        guard let data = try? Data(contentsOf: file, options: .mappedIfSafe), data.count == expected.size, Self.sha256(data) == expected.hash else {
            try? FileManager.default.removeItem(at: file)
            return false
        }
        checked.insert(path)
        return true
    }

    /// One download per file, however many ask for it.
    private func fetch(_ path: String) async throws {
        let task: Task<Void, any Error>
        if let running = running[path] {
            task = running
        } else {
            task = Task { try await self.load(path) }
            running[path] = task
        }
        defer { running[path] = nil }
        try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
    }

    private func load(_ path: String) async throws {
        guard let remote else { throw Exercise3DError.unavailable }
        let m = try await loadManifest()
        guard let expected = m.files[path] else { throw Exercise3DError.missing }
        for attempt in 0..<3 {
            do {
                let data = try await get(remote.appendingPathComponent(path))
                guard data.count == expected.size, Self.sha256(data) == expected.hash else { throw Exercise3DError.corrupt }
                try write(data, path)
                checked.insert(path)
                return
            } catch let e as Exercise3DError where (e == .network || e == .corrupt) && attempt < 2 {
                try await Task.sleep(nanoseconds: 300_000_000 << UInt64(attempt))
            }
        }
    }

    private func get(_ url: URL) async throws -> Data {
        // The transport's session is ephemeral: no cookies and no second copy in a web cache.
        let request = URLRequest(url: url)
        do {
            let (data, response) = try await transport.send(request)
            guard response.statusCode == 200 else { throw response.statusCode == 404 ? Exercise3DError.missing : .network }
            return data
        } catch let e as Exercise3DError {
            throw e
        } catch {
            if error is CancellationError || Task.isCancelled || (error as? URLError)?.code == .cancelled { throw CancellationError() }
            let code = (error as? URLError)?.code
            throw code == .notConnectedToInternet || code == .dataNotAllowed || code == .networkConnectionLost ? Exercise3DError.offline : .network
        }
    }

    private func write(_ data: Data, _ path: String) throws {
        let file = folder.appendingPathComponent(path)
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            var r = root
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? r.setResourceValues(values)
            try data.write(to: file, options: .atomic) // a file is whole or not there, also after a crash
        } catch {
            throw Exercise3DError.storage
        }
    }

    /// The list of files and hashes; its own hash is compiled into the app.
    private func loadManifest() async throws -> Manifest {
        if let manifest { return manifest }
        let file = folder.appendingPathComponent("manifest.json")
        var data = try? Data(contentsOf: file)
        if data.map(Self.sha256) != catalog.manifestSha256 {
            guard let remote else { throw Exercise3DError.unavailable }
            let fresh = try await get(remote.appendingPathComponent("manifest.json"))
            guard Self.sha256(fresh) == catalog.manifestSha256 else { throw Exercise3DError.corrupt }
            try write(fresh, "manifest.json")
            data = fresh
        }
        guard let data, let m = try? JSONDecoder().decode(Manifest.self, from: data) else { throw Exercise3DError.corrupt }
        manifest = m
        return m
    }

    static func sha256(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }

    // MARK: Storage

    private func stored() -> [(path: String, size: Int, used: Date)] {
        let keys: [URLResourceKey] = [.fileSizeKey, .contentAccessDateKey, .contentModificationDateKey, .isRegularFileKey]
        let base = folder.resolvingSymlinksInPath().path + "/"
        guard let all = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: keys) else { return [] }
        return all.compactMap { item in
            guard let url = item as? URL, let v = try? url.resourceValues(forKeys: Set(keys)), v.isRegularFile == true else { return nil }
            let path = url.resolvingSymlinksInPath().path
            guard path.hasPrefix(base) else { return nil }
            return (String(path.dropFirst(base.count)), v.fileSize ?? 0, max(v.contentAccessDate ?? .distantPast, v.contentModificationDate ?? .distantPast))
        }
    }

    public func storedBytes() -> Int { stored().reduce(0) { $0 + $1.size } }

    /// Removes the longest-unused browsed files until they fit in `limit`. Files of `keep` always stay.
    @discardableResult
    public func trim(keeping keep: [(Exercise3D, ExerciseBody)], limit: Int = browseLimit) -> Int {
        let pinned = Set(keep.flatMap { catalog.files($0.0, $0.1) })
        let loose = stored().filter { !pinned.contains($0.path) && !$0.path.hasPrefix("previews/") && $0.path != "manifest.json" }.sorted { $0.used < $1.used }
        var bytes = loose.reduce(0) { $0 + $1.size }
        var removed = 0
        for f in loose where bytes > limit {
            guard (try? FileManager.default.removeItem(at: folder.appendingPathComponent(f.path))) != nil else { continue }
            checked.remove(f.path)
            bytes -= f.size
            removed += 1
        }
        return removed
    }

    /// Files of earlier app versions.
    @discardableResult
    public func dropOldVersions() -> Int {
        let old = ((try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []).filter { $0.lastPathComponent != catalog.version }
        old.forEach { try? FileManager.default.removeItem(at: $0) }
        return old.count
    }

    public func clear() {
        try? FileManager.default.removeItem(at: folder)
        checked = []
        manifest = nil
    }
}
