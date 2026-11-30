import SwiftUI
import EVOLVSyncKit

@main
struct EVOLVSyncApp: App {
    #if os(iOS)
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    #endif
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
                .task { await model.bootstrap() }
                // evolv://sync (from the website's "Open EVOLV Sync" button) runs a sync.
                .onOpenURL { url in
                    guard url.scheme == "evolv" else { return }
                    Task {
                        if model.screen == .loading { await model.bootstrap() }
                        if url.host == "sync", model.screen == .dashboard { await model.syncNow() }
                    }
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { Task { await model.becameActive() } }
                }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationStack {
            Group {
                switch model.screen {
                case .loading:
                    ProgressView().tint(Theme.accent)
                case .configurationError(let message):
                    VStack(spacing: 16) {
                        EvolvMark(size: 56)
                        Text("EVOLV Sync is not configured").font(.title3.weight(.bold)).foregroundStyle(Theme.text)
                        Text(message).font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                    }
                    .padding(32)
                case .welcome: WelcomeView()
                case .signIn: SignInView()
                case .connectHealth: ConnectHealthView()
                case .chooseHistory: ChooseHistoryView()
                case .importing: ImportingView()
                case .dashboard: DashboardView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.bg.ignoresSafeArea())
            .animation(.easeOut(duration: 0.25), value: model.screen)
        }
    }
}
