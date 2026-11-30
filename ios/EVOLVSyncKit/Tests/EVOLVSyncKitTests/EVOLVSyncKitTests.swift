import XCTest
import EVOLVSyncKitChecks

/// Runs the same checks as `swift run evolv-sync-checks` under XCTest (Xcode / CI).
final class EVOLVSyncKitTests: XCTestCase {
    func testAllChecks() async {
        let ok = await runAllChecks()
        XCTAssertTrue(ok, "See the printed check failures above.")
    }
}
