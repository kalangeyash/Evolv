import SwiftUI
import EVOLVSyncKit

struct WelcomeView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 14) {
                    EvolvMark(size: 56)
                    Text("EVOLV Sync").font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
                    Text("Connect Apple Health with EVOLV.").font(.title3).foregroundStyle(Theme.muted)
                }
                .padding(.top, 32)
                VStack(alignment: .leading, spacing: 18) {
                    Bullet(symbol: "arrow.triangle.2.circlepath", title: "Your Apple Health data in EVOLV", text: "Steps, workouts, sleep, weight and heart data appear on the EVOLV website, on any device.")
                    Bullet(symbol: "eye", title: "Read only", text: "EVOLV Sync reads from Apple Health. It never writes or changes anything there.")
                    Bullet(symbol: "lock", title: "Private to your account", text: "Records are uploaded over HTTPS to your own EVOLV account. Nobody else can read them, and nothing is used for advertising.")
                    Bullet(symbol: "rectangle.on.rectangle", title: "The website stays the main app", text: "EVOLV Sync only keeps Apple Health in sync. Use EVOLV in Safari or on your computer as before.")
                }
            }
            .padding(24)
        }
        .safeAreaInset(edge: .bottom) {
            Button("Sign in with your EVOLV account") { model.screen = .signIn }
                .buttonStyle(PrimaryButtonStyle())
                .padding(24)
                .background(Theme.bg)
        }
    }
}

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @State private var email = ""
    @State private var password = ""
    @State private var busy = false
    @FocusState private var focus: Field?

    enum Field { case email, password }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                EvolvMark(size: 44).padding(.top, 24)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Sign in").font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
                    Text("Use the same email and password as the EVOLV website. There is no separate account for EVOLV Sync.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
                VStack(spacing: 12) {
                    TextField("Email", text: $email)
                        .emailField()
                        .focused($focus, equals: .email)
                        .submitLabel(.next)
                        .onSubmit { focus = .password }
                        .fieldStyle()
                    SecureField("Password", text: $password)
                        .passwordField()
                        .focused($focus, equals: .password)
                        .submitLabel(.go)
                        .onSubmit { Task { await submit() } }
                        .fieldStyle()
                }
                if let error = model.errorMessage {
                    Label(error, systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote).foregroundStyle(Theme.bad)
                        .accessibilityAddTraits(.isStaticText)
                }
                Button {
                    Task { await submit() }
                } label: {
                    if busy { ProgressView().tint(Theme.accentInk) } else { Text("Sign in") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy || email.isEmpty || password.isEmpty)
                if let site = model.websiteURL {
                    Button("Forgot your password? Reset it on the EVOLV website") {
                        Platform.open(site.appendingPathComponent("forgot-password/"))
                    }
                    .font(.footnote).foregroundStyle(Theme.accent)
                }
                Text("Your session is stored in this iPhone's Keychain and never leaves it except to talk to EVOLV.")
                    .font(.caption).foregroundStyle(Theme.faint)
            }
            .padding(24)
        }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Back") { model.screen = .welcome }.foregroundStyle(Theme.muted)
            }
        }
    }

    private func submit() async {
        guard !busy else { return }
        busy = true
        await model.signIn(email: email, password: password)
        busy = false
    }
}

extension View {
    func fieldStyle() -> some View {
        padding(.horizontal, 14)
            .frame(minHeight: 50)
            .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.line, lineWidth: 1))
            .foregroundStyle(Theme.text)
    }
}

/// Explains what EVOLV reads, why, where it goes and how to stop it, before
/// Apple's own permission sheet appears.
struct ConnectHealthView: View {
    @Environment(AppModel.self) private var model
    @State private var busy = false

    var body: some View {
        @Bindable var model = model
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    Image(systemName: "heart.text.square.fill").font(.system(size: 40)).foregroundStyle(Theme.accent)
                    Text("Connect Apple Health").font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
                    Text("Choose what EVOLV may read. Apple will then ask you to confirm each type.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
                .padding(.top, 16)

                VStack(spacing: 10) {
                    ForEach(HealthCategory.allCases) { c in
                        CategoryToggle(category: c, isOn: Binding(
                            get: { model.enabledCategories.contains(c) },
                            set: { on in if on { model.enabledCategories.insert(c) } else { model.enabledCategories.remove(c) } }
                        ))
                    }
                }

                Card {
                    SectionTitle(text: "How it works")
                    Bullet(symbol: "eye", title: "Read only", text: "EVOLV Sync asks only to read. It does not request permission to write to Apple Health.")
                    Bullet(symbol: "icloud.and.arrow.up", title: "Synchronized to your EVOLV account", text: "New records are uploaded over HTTPS when you tap Sync Now, when you open the app, and in the background when iOS allows it.")
                    Bullet(symbol: "externaldrive", title: "Stored in EVOLV's database", text: "Records are stored in your EVOLV account (Supabase), protected so only your account can read them, and shown on the EVOLV website.")
                    Bullet(symbol: "hand.raised", title: "You stay in control", text: "Change access any time in Settings → Health → Data Access & Devices → EVOLV Sync. Disconnect in EVOLV Sync or on the website, and delete imported records from the website's Sync Center.")
                }

                Text("Apple does not tell apps which types you allowed. If you turn some off on the next screen, EVOLV simply receives no data for them; it will not show them as connected.")
                    .font(.footnote).foregroundStyle(Theme.faint)

                if let error = model.errorMessage {
                    Label(error, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Theme.bad)
                }
            }
            .padding(24)
        }
        .safeAreaInset(edge: .bottom) {
            Button {
                Task {
                    busy = true
                    await model.requestHealthAccess()
                    busy = false
                }
            } label: {
                if busy { ProgressView().tint(Theme.accentInk) } else { Text("Continue to Apple Health") }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(busy || model.enabledCategories.isEmpty)
            .padding(24)
            .background(Theme.bg)
        }
    }
}

struct CategoryToggle: View {
    let category: HealthCategory
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: category.symbol).foregroundStyle(Theme.accent).frame(width: 26)
                VStack(alignment: .leading, spacing: 3) {
                    Text(category.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                    Text(category.purpose).font(.caption).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .tint(Theme.accent)
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.line, lineWidth: 1))
    }
}

struct ChooseHistoryView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Import history").font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
                    Text("How far back should EVOLV import your Apple Health data? You can import more later in Settings.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
                .padding(.top, 16)
                VStack(spacing: 8) {
                    ForEach(HistoryRange.allCases) { r in
                        Button {
                            model.selectedRange = r
                        } label: {
                            HStack {
                                Text(r.title).foregroundStyle(Theme.text)
                                Spacer()
                                Image(systemName: model.selectedRange == r ? "largecircle.fill.circle" : "circle")
                                    .foregroundStyle(model.selectedRange == r ? Theme.accent : Theme.faint)
                            }
                            .padding(16)
                            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(model.selectedRange == r ? Theme.accent.opacity(0.6) : Theme.line, lineWidth: 1))
                        }
                        .accessibilityAddTraits(model.selectedRange == r ? .isSelected : [])
                    }
                }
                Text("Longer ranges take longer and use more mobile data. The import runs in pages: if iOS pauses it, nothing is lost and it continues the next time EVOLV Sync runs.")
                    .font(.footnote).foregroundStyle(Theme.faint)
                if let error = model.errorMessage {
                    Label(error, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Theme.bad)
                }
            }
            .padding(24)
        }
        .safeAreaInset(edge: .bottom) {
            Button("Start import") { Task { await model.startImport() } }
                .buttonStyle(PrimaryButtonStyle())
                .padding(24)
                .background(Theme.bg)
        }
    }
}

struct ImportingView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 24) {
            Spacer()
            EvolvMark(size: 64)
            Text("Importing your history").font(.title2.weight(.bold)).foregroundStyle(Theme.text)
            if let p = model.progress {
                VStack(spacing: 10) {
                    ProgressView(value: p.fraction).tint(Theme.accent)
                    Text(p.label).font(.subheadline).foregroundStyle(Theme.muted)
                    Text("\(p.recordsUploaded.formatted()) records confirmed by EVOLV")
                        .font(.footnote.monospacedDigit()).foregroundStyle(Theme.faint)
                }
                .padding(.horizontal, 32)
                .animation(.easeOut(duration: 0.2), value: p)
            } else {
                ProgressView().tint(Theme.accent)
            }
            Text("Keep EVOLV Sync open for the fastest import. If you leave, it continues later where it stopped.")
                .font(.footnote).foregroundStyle(Theme.faint).multilineTextAlignment(.center).padding(.horizontal, 32)
            Spacer()
        }
    }
}
