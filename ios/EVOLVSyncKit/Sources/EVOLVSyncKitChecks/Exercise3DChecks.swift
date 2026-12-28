import Foundation
@testable import EVOLVSyncKit

/// The website with a few small stand-in files for one exercise.
private final class FakeSite: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _files: [String: Data] = [:]
    private var _requests: [String] = []
    private var _offline = false
    var files: [String: Data] { get { lock.withLock { _files } } set { lock.withLock { _files = newValue } } }
    var requests: [String] { get { lock.withLock { _requests } } set { lock.withLock { _requests = newValue } } }
    var offline: Bool { get { lock.withLock { _offline } } set { lock.withLock { _offline = newValue } } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let path = request.url!.path.components(separatedBy: "/exercise3d/").last!.split(separator: "/").dropFirst().joined(separator: "/")
        lock.withLock { _requests.append(path) }
        try await Task.sleep(nanoseconds: 2_000_000)
        if offline { throw URLError(.notConnectedToInternet) }
        let data = files[path]
        return (data ?? Data("nope".utf8), HTTPURLResponse(url: request.url!, statusCode: data == nil ? 404 : 200, httpVersion: nil, headerFields: nil)!)
    }
}

private final class Seen: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [Double] = []
    func add(_ v: Double) { lock.withLock { values.append(v) } }
    var all: [Double] { lock.withLock { values } }
}

func exercise3DChecks(_ r: CheckRunner) async {
    print("3D exercises")

    await r.check("a name opens the same demonstration as on the website") {
        let c = try Exercise3DCatalog.bundled()
        r.equal(c.exercises.count, 680)
        r.expect(c.vectors.count > 200, "has the website's answers")
        for v in c.vectors {
            let id = c.resolve(name: v[0], equipment: v[1].isEmpty ? nil : v[1])?.id ?? ""
            if id != v[2] { r.expect(false, "\"\(v[0])\" (\(v[1])): expected \"\(v[2])\", got \"\(id)\"") }
        }
        for e in c.exercises where c.resolve(name: e.name) != e { r.expect(false, "\(e.id) cannot be opened by its own name") }
    }

    await r.check("guides, muscles and groups follow EVOLV's own classification") {
        let c = try Exercise3DCatalog.bundled()
        let bench = c.resolve(name: "Bench press")!
        r.equal(c.guide(for: bench)?.id, "bench-press")
        r.equal(c.group(bench), "Chest")
        let primary = zip(bench.muscles, c.primaryMuscles(bench)).filter(\.1).map(\.0.name)
        r.equal(primary, ["Chest"])
        for e in c.exercises where !c.primaryMuscles(e).contains(true) { r.expect(false, "\(e.id) has no primary muscle") }
        r.expect(c.guide(named: "Front squat") == nil, "no instructions of another movement")
        r.expect(c.matches(bench, query: "flat bench") && !c.matches(bench, query: "squat"), "search")
        r.expect(Exercise3DCatalog.licenses().contains { $0.text.contains("Mustafa Cihat Aykaş") }, "licences are in the app")
    }

    func rig() async throws -> (Exercise3DCatalog, FakeSite, URL, Exercise3D, Exercise3D) {
        let real = try Exercise3DCatalog.bundled()
        let a = real.resolve(name: "Goblet squat")!, b = real.resolve(name: "Bench press")!
        let site = FakeSite()
        var entries: [String] = []
        for f in Set(real.files(a, .male) + real.files(b, .male)).sorted() {
            let data = Data("content of \(f)".utf8)
            site.files[f] = data
            entries.append("\"\(f)\":[\(data.count),\"\(Exercise3DStore.sha256(data))\"]")
        }
        let manifest = Data("{\"version\":\"t\",\"files\":{\(entries.joined(separator: ","))}}".utf8)
        site.files["manifest.json"] = manifest
        // The bundled catalog, expecting this manifest.
        let raw = String(decoding: try Exercise3DCatalog.resource("exercise3d-catalog"), as: UTF8.self).replacingOccurrences(of: real.manifestSha256, with: Exercise3DStore.sha256(manifest))
        let c = try Exercise3DCatalog(catalog: Data(raw.utf8), app: Exercise3DCatalog.resource("exercise3d-app"))
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("evolv3d-\(UUID().uuidString)")
        return (c, site, root, a, b)
    }
    let web = URL(string: "https://example.github.io/Evolv/")!
    func problem(_ body: () async throws -> Void) async -> Exercise3DError? {
        do { try await body(); return nil } catch { return error as? Exercise3DError }
    }

    await r.check("downloads are checked, shared, reused and work offline") {
        let (c, site, root, a, _) = try await rig()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = Exercise3DStore(catalog: c, website: web, root: root, transport: site)
        let seen = Seen()
        try await store.prepare(a, .male) { seen.add($0) }
        r.equal(seen.all.last, 1)
        r.equal(seen.all, seen.all.sorted(), "progress only goes up")
        let has = await store.has(a, .male)
        r.expect(has, "all files are there")
        r.expect((try? root.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup) == true, "left out of backups")
        site.offline = true
        // A new launch without a connection.
        let later = Exercise3DStore(catalog: c, website: web, root: root, transport: site)
        try await later.prepare(a, .male)
        site.offline = false
        site.requests = []
        let fresh = Exercise3DStore(catalog: c, website: web, root: root.appendingPathComponent("two"), transport: site)
        async let one: Void = fresh.prepare(a, .male)
        async let two: Void = fresh.prepare(a, .male)
        _ = try await (one, two)
        r.equal(site.requests.filter { $0.hasPrefix("skins/") }.count, 1, "one download for two requests")
    }

    await r.check("damaged, missing and offline files are reported plainly and never kept") {
        let (c, site, root, a, b) = try await rig()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = Exercise3DStore(catalog: c, website: web, root: root, transport: site)
        try await store.prepare(a, .male)
        // Damage on the device: found at the next launch and replaced.
        let clip = store.folder.appendingPathComponent("clips/\(a.id)-male.bin")
        try Data("damaged".utf8).write(to: clip)
        try await Exercise3DStore(catalog: c, website: web, root: root, transport: site).prepare(a, .male)
        r.equal(try Data(contentsOf: clip), site.files["clips/\(a.id)-male.bin"]!)

        let path = "clips/\(b.id)-male.bin", good = site.files[path]!
        site.files[path] = Data("tampered".utf8)
        r.equal(await problem { try await store.prepare(b, .male) }, .corrupt)
        r.expect(!FileManager.default.fileExists(atPath: store.folder.appendingPathComponent(path).path), "a wrong file is not kept")
        site.files[path] = nil
        r.equal(await problem { try await store.prepare(b, .male) }, .missing)
        site.offline = true
        r.equal(await problem { try await store.prepare(b, .male) }, .offline)
        site.offline = false
        site.files[path] = good
        try await store.prepare(b, .male)
        r.equal(Exercise3DError.message(for: URLError(.badURL)), "3D preview is currently unavailable.")
    }

    await r.check("storage: full, cancelled, trimmed, old versions and cleared") {
        let (c, site, root, a, b) = try await rig()
        defer { try? FileManager.default.removeItem(at: root) }
        let full = Exercise3DStore(catalog: c, website: web, root: root, transport: site, freeSpace: { _ in 1000 })
        r.equal(await problem { try await full.prepare(a, .male) }, .storage)

        let store = Exercise3DStore(catalog: c, website: web, root: root, transport: site)
        let task = Task { try await store.download([(a, .male), (b, .male)]) }
        try await Task.sleep(nanoseconds: 5_000_000)
        task.cancel()
        _ = await task.result
        try await store.download([(a, .male), (b, .male)])
        let removed = await store.trim(keeping: [(a, .male)], limit: 0)
        r.expect(removed > 0, "browsed files go")
        let kept = await store.has(a, .male), gone = await store.has(b, .male)
        r.expect(kept && !gone, "downloads stay")
        try FileManager.default.createDirectory(at: root.appendingPathComponent("1.0.0-old"), withIntermediateDirectories: true)
        r.equal(await store.dropOldVersions(), 1)
        await store.clear()
        r.equal(await store.storedBytes(), 0)
    }
}
