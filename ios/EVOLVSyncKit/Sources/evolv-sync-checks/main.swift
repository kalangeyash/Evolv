import Foundation
import EVOLVSyncKitChecks

// Runs EVOLVSyncKit's checks without XCTest: `swift run evolv-sync-checks`.
let ok = await runAllChecks()
exit(ok ? 0 : 1)
