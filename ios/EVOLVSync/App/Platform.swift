import Foundation
import SwiftUI

#if os(iOS)
import UIKit

/// iOS specifics, kept in one place.
@MainActor
enum Platform {
    static var deviceName: String { UIDevice.current.model } // "iPhone" (iOS no longer exposes the user's device name)
    static var osVersion: String { UIDevice.current.systemVersion }
    static var appVersion: String { (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "1.0" }

    /// Hardware identifier such as "iPhone16,2".
    static var deviceModel: String {
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { buf in
            String(decoding: buf.prefix { $0 != 0 }, as: UTF8.self)
        }
    }

    static func open(_ url: URL) {
        UIApplication.shared.open(url)
    }

    static var settingsURL: URL? { URL(string: UIApplication.openSettingsURLString) }
    /// Opens the Health app (Sharing → Apps → EVOLV Sync to review access).
    static var healthAppURL: URL? { URL(string: "x-apple-health://") }

    /// Lets a manual sync finish if the user switches apps mid-upload.
    static func beginBackgroundWork() -> UIBackgroundTaskIdentifier {
        UIApplication.shared.beginBackgroundTask(withName: "EVOLV Sync")
    }

    static func endBackgroundWork(_ id: UIBackgroundTaskIdentifier) {
        if id != .invalid { UIApplication.shared.endBackgroundTask(id) }
    }
}

extension View {
    func emailField() -> some View {
        textInputAutocapitalization(.never).keyboardType(.emailAddress).textContentType(.username).autocorrectionDisabled()
    }

    func passwordField() -> some View {
        textContentType(.password)
    }

    func inlineNavigationTitle() -> some View {
        navigationBarTitleDisplayMode(.inline)
    }
}
#else
// macOS stubs so the app's views can be type-checked without the iOS SDK.
@MainActor
enum Platform {
    static var deviceName: String { "Mac" }
    static var osVersion: String { ProcessInfo.processInfo.operatingSystemVersionString }
    static var appVersion: String { "dev" }
    static var deviceModel: String { "Mac" }
    static func open(_ url: URL) {}
    static var settingsURL: URL? { nil }
    static var healthAppURL: URL? { nil }
    static func beginBackgroundWork() -> Int { 0 }
    static func endBackgroundWork(_ id: Int) {}
}

extension View {
    func emailField() -> some View { self }
    func passwordField() -> some View { self }
    func inlineNavigationTitle() -> some View { self }
}
#endif
