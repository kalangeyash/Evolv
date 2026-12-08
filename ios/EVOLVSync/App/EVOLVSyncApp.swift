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
                .environment(model.data)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
                .task { await model.bootstrap() }
                // evolv://sync (the website's "Open EVOLV on iPhone" button) runs an Apple Health sync;
                // evolv://import opens the report importer.
                .onOpenURL { url in
                    guard url.scheme == "evolv" else { return }
                    Task {
                        if model.screen == .loading { await model.bootstrap() }
                        guard model.screen == .main else { return }
                        switch url.host {
                        case "sync": if model.healthConnected { await model.syncNow() }
                        case "import": NotificationCenter.default.post(name: .evolvOpenTab, object: MainTab.importReport)
                        default: break
                        }
                    }
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { Task { await model.becameActive() } }
                }
        }
    }
}

extension Notification.Name {
    static let evolvOpenTab = Notification.Name("evolvOpenTab")
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(DataStore.self) private var store

    var body: some View {
        Group {
            switch model.screen {
            case .loading, .preparing:
                VStack(spacing: 16) {
                    EvolvMark(size: 56)
                    ProgressView().tint(Theme.accent)
                    if model.screen == .preparing {
                        Text("Opening your EVOLV account").font(.footnote).foregroundStyle(Theme.faint)
                    }
                }
            case .configurationError(let message):
                VStack(spacing: 16) {
                    EvolvMark(size: 56)
                    Text("EVOLV is not configured").font(.title3.weight(.bold)).foregroundStyle(Theme.text)
                    Text(message).font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                }
                .padding(32)
            case .accountError(let message):
                VStack(spacing: 16) {
                    EvolvMark(size: 56)
                    Text("Could not open your account").font(.title3.weight(.bold)).foregroundStyle(Theme.text)
                    Text(message).font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                    Button("Try again") { Task { await model.enterApp() } }.buttonStyle(PrimaryButtonStyle()).frame(maxWidth: 240)
                    Button("Sign out") { Task { await model.signOut() } }.foregroundStyle(Theme.muted)
                }
                .padding(32)
            case .welcome, .signIn, .signUp, .forgotPassword:
                NavigationStack {
                    Group {
                        switch model.screen {
                        case .signIn: SignInView()
                        case .signUp: SignUpView()
                        case .forgotPassword: ForgotPasswordView()
                        default: WelcomeView()
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.bg.ignoresSafeArea())
                }
            case .main:
                MainTabView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bg.ignoresSafeArea())
        .animation(.easeOut(duration: 0.25), value: model.screen)
        .overlay(alignment: .top) {
            if let t = store.toast {
                ToastView(toast: t)
                    .padding(.top, 8)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .onTapGesture { store.toast = nil }
            }
        }
        .animation(.spring(duration: 0.3), value: store.toast)
    }
}

enum MainTab: Hashable {
    case today, journal, importReport, training, more
}

/// The app: Today, Food Journal, Import (Gemini reports), Training, and More
/// for everything else the website offers.
struct MainTabView: View {
    @State private var tab: MainTab = .today

    var body: some View {
        TabView(selection: $tab) {
            NavigationStack { TodayView(openTab: { tab = $0 }) }
                .tabItem { Label("Today", systemImage: "square.grid.2x2") }
                .tag(MainTab.today)
            NavigationStack { JournalView() }
                .tabItem { Label("Journal", systemImage: "book.closed") }
                .tag(MainTab.journal)
            NavigationStack { ImportReportView(done: { tab = .journal }) }
                .tabItem { Label("Import", systemImage: "doc.on.clipboard") }
                .tag(MainTab.importReport)
            NavigationStack { TrainingView() }
                .tabItem { Label("Training", systemImage: "dumbbell") }
                .tag(MainTab.training)
            NavigationStack { MoreView() }
                .tabItem { Label("More", systemImage: "ellipsis.circle") }
                .tag(MainTab.more)
        }
        .tint(Theme.accent)
        .onReceive(NotificationCenter.default.publisher(for: .evolvOpenTab)) { n in
            if let t = n.object as? MainTab { tab = t }
        }
    }
}
