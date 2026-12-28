#if os(iOS)
import BackgroundTasks
import UIKit
import EVOLVSyncKit

/// Launch-time setup that must happen before `didFinishLaunching` returns:
/// HealthKit observers (HealthKit relaunches the app in the background to
/// deliver new data and calls them right after) and the background refresh
/// task handler (iOS requires it to be registered during launch).
final class AppDelegate: NSObject, UIApplicationDelegate {
    /// EVOLV is portrait, except while a 3D demonstration fills the screen.
    private static var landscape = false

    static func allowLandscape(_ on: Bool) {
        landscape = on
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            if !on { scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) }
            for window in scene.windows {
                var top = window.rootViewController
                while let c = top { c.setNeedsUpdateOfSupportedInterfaceOrientations(); top = c.presentedViewController }
            }
        }
    }

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        Self.landscape ? .allButUpsideDown : .portrait
    }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let env = AppEnvironment.shared
        _ = BGTaskScheduler.shared.register(forTaskWithIdentifier: AppEnvironment.refreshTaskID, using: nil) { task in
            guard let task = task as? BGAppRefreshTask else { return }
            Task { @MainActor in BackgroundRefresh.handle(task) }
        }
        env.startObserversIfConnected()
        env.observers?.onRunFinished = { _ in
            Task { @MainActor in
                await BackgroundRefresh.schedule()
                NotificationCenter.default.post(name: .evolvSyncRunFinished, object: nil)
            }
        }
        return true
    }
}

/// BGAppRefreshTask: retries failed uploads with backoff, finishes runs that
/// ran out of background time, and is a periodic safety net in case HealthKit
/// background delivery is delayed. iOS decides when (and whether) it runs.
@MainActor
enum BackgroundRefresh {
    /// Without pending work, still check back a few times a day.
    static let safetyNetInterval: TimeInterval = 6 * 3600

    static func schedule() async {
        guard let engine = AppEnvironment.shared.engine else { return }
        let state = await AppEnvironment.shared.store.current
        guard state.integrationID != nil || state.pendingDisconnect != nil else {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: AppEnvironment.refreshTaskID)
            return
        }
        let retry = await engine.nextRetryDate()
        let earliest = max(Date().addingTimeInterval(15 * 60), retry ?? Date().addingTimeInterval(safetyNetInterval))
        let request = BGAppRefreshTaskRequest(identifier: AppEnvironment.refreshTaskID)
        request.earliestBeginDate = earliest
        try? BGTaskScheduler.shared.submit(request)
    }

    static func handle(_ task: BGAppRefreshTask) {
        guard let engine = AppEnvironment.shared.engine else {
            task.setTaskCompleted(success: true)
            return
        }
        let work = Task {
            let state = await AppEnvironment.shared.store.current
            var success = true
            if state.integrationID != nil || state.pendingDisconnect != nil {
                let trigger: SyncTrigger = await engine.isRetryDue() ? .retry : .background
                let report = await engine.sync(trigger: trigger, deadline: Date().addingTimeInterval(25))
                success = report.outcome != .failed
            } else {
                await engine.flushOutbox()
            }
            await schedule()
            NotificationCenter.default.post(name: .evolvSyncRunFinished, object: nil)
            task.setTaskCompleted(success: success)
        }
        task.expirationHandler = { work.cancel() }
    }
}
#endif

import Foundation

extension Notification.Name {
    static let evolvSyncRunFinished = Notification.Name("evolvSyncRunFinished")
}
