// swift-tools-version:5.10
import PackageDescription

// EVOLV Sync's platform-independent core: Supabase auth and API client,
// HealthKit reader, sync engine, persistence. The iOS app target
// (ios/EVOLVSync) is a thin SwiftUI layer on top of it.
//
// macOS is listed so the core (including the HealthKit code, which compiles
// against the macOS SDK) can be built and checked without an iPhone:
//   swift run evolv-sync-checks        (Command Line Tools are enough)
//   swift test                         (needs Xcode, runs the same checks)
let package = Package(
    name: "EVOLVSyncKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "EVOLVSyncKit", targets: ["EVOLVSyncKit"]),
    ],
    targets: [
        // Resources/evolv-core.js: the website's domain layer (scripts/build-ios-core.mjs).
        .target(name: "EVOLVSyncKit", resources: [.copy("Resources/evolv-core.js")]),
        .target(name: "EVOLVSyncKitChecks", dependencies: ["EVOLVSyncKit"]),
        .executableTarget(name: "evolv-sync-checks", dependencies: ["EVOLVSyncKitChecks"]),
        .testTarget(name: "EVOLVSyncKitTests", dependencies: ["EVOLVSyncKitChecks"]),
    ],
    swiftLanguageVersions: [.v5]
)
