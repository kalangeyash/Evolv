import XCTest

/// Drives the installed app (scripts/ui-tests.sh) against the LOCAL Supabase
/// and a local copy of the website. Rendering is judged by the pixels on
/// screen, not by whether a view exists.
final class Exercise3DTests: XCTestCase {
    private var app: XCUIApplication!
    private let env = ProcessInfo.processInfo.environment

    override func setUp() async throws { continueAfterFailure = false }

    // MARK: Helpers

    @MainActor private func start() throws {
        let email = try XCTUnwrap(env["EVOLV_EMAIL"], "Run ios/scripts/ui-tests.sh"), password = try XCTUnwrap(env["EVOLV_PASSWORD"])
        app = XCUIApplication(bundleIdentifier: try XCTUnwrap(env["EVOLV_APP"]))
        app.launch()
        let training = app.buttons["Training"].firstMatch
        let signIn = app.buttons["Sign in"].firstMatch
        XCTAssertTrue(wait(20) { training.exists || signIn.exists })
        if signIn.exists {
            signIn.tap()
            let field = app.textFields["Email"]
            XCTAssertTrue(field.waitForExistence(timeout: 10))
            field.tap(); field.typeText(email)
            app.secureTextFields["Password"].tap(); app.secureTextFields["Password"].typeText(password)
            app.buttons["Sign in"].firstMatch.tap()
        }
        XCTAssertTrue(training.waitForExistence(timeout: 30))
        let later = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Not Now"]
        if later.waitForExistence(timeout: 3) { later.tap() }
        training.tap()
    }

    private func wait(_ seconds: Double, _ condition: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end { if condition() { return true }; usleep(200_000) }
        return condition()
    }

    @MainActor private var scene: XCUIElement { app.descendants(matching: .any)["exercise3d-scene"].firstMatch }

    @MainActor private func openLibrary() {
        app.buttons["Exercise guides in 3D"].firstMatch.tap()
        XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 10))
    }

    @MainActor private func open(_ name: String) {
        let search = app.searchFields.firstMatch
        if !search.isHittable { app.swipeDown() }
        search.tap(); search.typeText(name)
        let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] %@", name)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        ready()
    }

    /// The loading cover is gone and the body is drawn.
    @MainActor private func ready(file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(app.buttons["Reset camera"].waitForExistence(timeout: 40), "the demonstration did not load", file: file, line: line)
        XCTAssertTrue(wait(10) { (try? pixels())?.count { $0.r > 90 && $0.g > 70 } ?? 0 > 200 }, "nothing was drawn", file: file, line: line)
    }

    private struct RGB { let r, g, b: Int }

    /// The middle of the scene, away from the buttons on its right.
    @MainActor private func pixels() throws -> [RGB] {
        let cg = try XCTUnwrap(scene.screenshot().image.cgImage)
        let (w, h) = (120, 120)
        var data = [UInt8](repeating: 0, count: w * h * 4)
        let context = try XCTUnwrap(CGContext(data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.interpolationQuality = .none
        context.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        return stride(from: 0, to: data.count, by: 4).compactMap { i in
            (i / 4) % w < 95 ? RGB(r: Int(data[i]), g: Int(data[i + 1]), b: Int(data[i + 2])) : nil
        }
    }
    private func changed(_ a: [RGB], _ b: [RGB]) -> Int { zip(a, b).count { abs($0.r - $1.r) + abs($0.g - $1.g) + abs($0.b - $1.b) > 45 } }
    private func orange(_ p: [RGB]) -> Int { p.count { $0.r > 120 && $0.r > $0.g + 50 && $0.g > $0.b } }

    @MainActor private func moves() throws -> Bool {
        let a = try pixels()
        return wait(6) { (try? pixels()).map { changed(a, $0) > 60 } ?? false }
    }
    @MainActor private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a)
    }
    @MainActor private func reveal(_ e: XCUIElement) {
        for _ in 0..<8 where !(e.exists && e.isHittable) { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(e.isHittable, "\(e) is not on screen")
    }

    // MARK: Tests

    @MainActor func testDemonstrationMovesAndFollowsItsControls() throws {
        try start()
        openLibrary()
        shot("library")
        open("Barbell bench press")
        shot("bench press")
        // Preferences are remembered; start from the same ones every time.
        app.buttons["Body and display options"].tap()
        app.buttons["Male"].firstMatch.tap()
        app.buttons["Camera view"].firstMatch.tap()
        app.buttons["Best view"].firstMatch.tap()
        ready()
        XCTAssertTrue(try moves(), "the body does not move")
        XCTAssertGreaterThan(orange(try pixels()), 15, "no muscle is highlighted")

        app.buttons["Pause"].tap()
        sleep(1)
        let still = try pixels()
        sleep(1)
        XCTAssertLessThan(changed(still, try pixels()), 25, "it moves while paused")

        app.buttons["One frame forward"].tap()
        let slider = app.sliders["Position in the movement"]
        slider.adjust(toNormalizedSliderPosition: 0)
        sleep(1)
        let first = try pixels(), start = slider.value as? String ?? ""
        slider.adjust(toNormalizedSliderPosition: 0.5)
        let scrubbed = wait(5) { (try? pixels()).map { changed(first, $0) > 100 } ?? false }
        XCTAssertTrue(scrubbed, "scrubbing changes nothing: from \(start) to \(slider.value as? String ?? "")")

        // Another body keeps the exercise, the place in the movement and the camera.
        sleep(1)
        let at = slider.value as? String
        let male = try pixels()
        app.buttons["Body and display options"].tap()
        app.buttons["Female"].firstMatch.tap()
        XCTAssertTrue(wait(30) { app.buttons["Reset camera"].exists && scene.label.contains("female") })
        XCTAssertTrue(wait(10) { (try? pixels()).map { changed(male, $0) > 60 } ?? false }, "the body did not change")
        XCTAssertEqual(slider.value as? String, at)
        XCTAssertTrue(app.buttons["Play"].exists, "the pause was lost")
        shot("female body")

        // Camera. Each body has its own best view, so start from this one's.
        app.buttons["Reset camera"].tap()
        sleep(1)
        let before = try pixels()
        let middle = scene.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.5))
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: -120, dy: 0)))
        shot("after dragging")
        XCTAssertTrue(wait(3) { (try? pixels()).map { changed(before, $0) > 100 } ?? false }, "dragging does not turn the body")
        app.buttons["Reset camera"].tap()
        let returned = wait(5) { (try? pixels()).map { changed(before, $0) < 60 } ?? false }
        shot("after reset")
        XCTAssertTrue(returned, "the camera did not return")
        app.buttons["Zoom in"].tap()
        XCTAssertTrue(wait(5) { (try? pixels()).map { changed(before, $0) > 200 } ?? false }, "zoom does nothing")
        app.buttons["Reset camera"].tap()
        app.buttons["Camera view"].firstMatch.tap()
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(wait(5) { (try? pixels()).map { changed(before, $0) > 200 } ?? false }, "the back view looks the same")
        shot("back view")
    }

    @MainActor func testPinchTurningMusclesEquipmentAndLoop() throws {
        try start()
        openLibrary()
        open("Barbell Bench Press")
        app.buttons["Pause"].tap()
        app.sliders["Position in the movement"].adjust(toNormalizedSliderPosition: 0)
        sleep(1)
        let all = try pixels()
        func differs(_ from: [RGB], _ by: Int) -> Bool { wait(5) { (try? pixels()).map { changed(from, $0) > by } ?? false } }
        func option(_ name: String) {
            app.buttons["Body and display options"].tap()
            let item = app.buttons[name].firstMatch
            XCTAssertTrue(item.waitForExistence(timeout: 5), name)
            item.tap()
            sleep(1)
        }

        scene.pinch(withScale: 2, velocity: 1)
        XCTAssertTrue(differs(all, 200), "pinching does not zoom")
        app.buttons["Reset camera"].tap()
        sleep(1)

        option("Equipment")
        XCTAssertTrue(differs(all, 200), "the equipment is still there")
        shot("without equipment")
        option("Equipment")

        // One muscle alone, then none.
        let triceps = app.buttons["Triceps"]
        reveal(triceps)
        triceps.tap()
        app.swipeDown(); app.swipeDown()
        XCTAssertTrue(wait(5) { (try? pixels()).map { orange($0) < orange(all) / 3 } ?? false }, "the chest is still coloured")
        shot("triceps only")
        let every = app.buttons["Show all muscles"]
        reveal(every)
        every.tap()
        app.swipeDown(); app.swipeDown()
        XCTAssertTrue(wait(5) { (try? pixels()).map { orange($0) > orange(all) / 2 } ?? false }, "the colours did not come back")
        option("Muscles")
        XCTAssertTrue(wait(5) { (try? pixels()).map { orange($0) < orange(all) / 3 } ?? false }, "the body is not neutral")
        option("Muscles")

        app.buttons["Turn automatically"].tap()
        XCTAssertTrue(differs(all, 200), "the body does not turn")
        app.buttons["Turn automatically"].tap()

        option("Loop")
        app.buttons["Play"].tap()
        XCTAssertTrue(wait(15) { app.buttons["Play"].exists }, "it does not stop at the end")
        XCTAssertEqual(app.sliders["Position in the movement"].value as? String, "Frame 108 of 108")
        option("Loop")
    }

    @MainActor func testMusclesAndProperForm() throws {
        try start()
        openLibrary()
        open("Barbell Squat")
        app.buttons["Pause"].tap()
        let all = orange(try pixels())
        let form = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'knee'")).firstMatch
        reveal(form)
        form.tap()
        app.swipeDown(); app.swipeDown()
        XCTAssertTrue(wait(5) { app.staticTexts["Mistake"].exists })
        sleep(1)
        let wrong = try pixels()
        shot("mistake")
        let correct = app.buttons["Correct form"]
        reveal(correct)
        correct.tap()
        app.swipeDown(); app.swipeDown()
        XCTAssertTrue(wait(5) { scene.label.contains("correct form") })
        sleep(1)
        XCTAssertGreaterThan(changed(wrong, try pixels()), 20, "both forms look the same")
        shot("correct form")
        XCTAssertGreaterThan(all, 0)
    }

    @MainActor func testFullScreenRotationBackgroundAndRepeatedOpening() throws {
        try start()
        openLibrary()
        open("Barbell Deadlift")
        app.buttons["Full screen"].tap()
        XCTAssertTrue(app.buttons["Close full screen"].waitForExistence(timeout: 10))
        ready()
        shot("full screen")
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(wait(8) { app.windows.firstMatch.frame.width > app.windows.firstMatch.frame.height }, "full screen does not rotate")
        ready()
        XCTAssertTrue(try moves())
        shot("landscape")
        app.buttons["Close full screen"].tap()
        XCTAssertTrue(wait(8) { app.windows.firstMatch.frame.width < app.windows.firstMatch.frame.height }, "the app stayed in landscape")
        XCUIDevice.shared.orientation = .portrait
        ready()

        XCUIDevice.shared.press(.home)
        sleep(2)
        app.activate()
        ready()
        XCTAssertTrue(try moves(), "it does not move after coming back")

        for _ in 0..<4 {
            app.navigationBars.buttons.firstMatch.tap()
            let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] 'Barbell Deadlift'")).firstMatch
            XCTAssertTrue(row.waitForExistence(timeout: 10))
            row.tap()
            ready()
        }
        XCTAssertTrue(try moves(), "it does not move after opening it again")
        // Going through exercises quickly ends on the last one, moving.
        for _ in 0..<4 where app.buttons["Next exercise"].isEnabled { app.buttons["Next exercise"].tap() }
        ready()
        XCTAssertTrue(try moves())
    }

    @MainActor func testWorkoutEditorKeepsWhatWasTyped() throws {
        try start()
        app.buttons["Log a workout"].tap()
        let name = app.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 10))
        name.tap(); name.typeText("Push day")
        reveal(app.buttons["Add exercise"])
        app.buttons["Add exercise"].tap()
        let exercise = app.textFields["Exercise"]
        reveal(exercise)
        exercise.tap(); exercise.typeText("Bench press")
        let kg = app.textFields["kg"]
        reveal(kg)
        kg.tap(); kg.typeText("62.5")
        let demo = app.buttons["How to do Bench press"]
        reveal(demo)
        demo.tap()
        ready()
        shot("demonstration from the editor")
        app.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(kg.waitForExistence(timeout: 10))
        XCTAssertEqual(kg.value as? String, "62.5")
        XCTAssertEqual(exercise.value as? String, "Bench press")
        app.buttons["Save"].tap()
        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Push day'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the workout was not saved")
        row.tap()
        XCTAssertTrue(app.buttons["How to do Bench press"].waitForExistence(timeout: 10))
        shot("workout detail")
    }

    @MainActor func testDownloadsFavouritesAndLicences() throws {
        try start()
        openLibrary()
        open("Front Plank on Elbows")
        app.buttons["Add to favourites"].tap()
        XCTAssertTrue(app.buttons["Remove from favourites"].waitForExistence(timeout: 5))
        let download = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Download for offline'")).firstMatch
        reveal(download)
        download.tap()
        XCTAssertTrue(app.buttons["Available offline · Remove"].waitForExistence(timeout: 30))
        shot("downloaded")

        // Kept after the app is closed.
        app.terminate(); app.launch()
        XCTAssertTrue(app.buttons["More"].firstMatch.waitForExistence(timeout: 30))
        app.buttons["More"].firstMatch.tap()
        let settings = app.buttons["3D demonstrations"].firstMatch
        reveal(settings)
        settings.tap()
        XCTAssertTrue(app.staticTexts["Demonstration"].waitForExistence(timeout: 10) || app.switches.firstMatch.exists)
        shot("settings")
        let clear = app.buttons["Clear downloaded demonstrations"]
        reveal(clear)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Download favourites'")).firstMatch.exists, "the favourite was lost")
        clear.tap()
        app.buttons["Clear"].firstMatch.tap()
        XCTAssertTrue(wait(10) { !clear.isEnabled }, "the files are still there")
        reveal(app.buttons["Third-party licences"])
        app.buttons["Third-party licences"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'TalktoFit'")).firstMatch.waitForExistence(timeout: 10))
        shot("licences")
    }
}
