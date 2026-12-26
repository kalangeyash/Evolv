import SwiftUI
import EVOLVSyncKit

struct WelcomeView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 14) {
                    EvolvMark(size: 56)
                    Text("EVOLV").font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
                    Text("Your body. Your data. Your evolution.").font(.title3).foregroundStyle(Theme.muted)
                }
                .padding(.top, 32)
                VStack(alignment: .leading, spacing: 18) {
                    Bullet(symbol: "fork.knife", title: "Log food your way", text: "Add meals by hand, or paste Gemini's reply and EVOLV imports every entry, total and weigh-in.")
                    Bullet(symbol: "dumbbell", title: "Training, body and activity", text: "Workouts with sets and personal records, weight and measurements, and your Apple Watch rings.")
                    Bullet(symbol: "heart.text.square", title: "Apple Health built in", text: "Steps, workouts, sleep, weight and heart data flow in automatically when you connect Apple Health.")
                    Bullet(symbol: "arrow.triangle.2.circlepath", title: "One account everywhere", text: "The same EVOLV account as the website: everything you log here appears there, and the other way round.")
                }
            }
            .padding(24)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                Button("Sign in") { model.screen = .signIn }
                    .buttonStyle(PrimaryButtonStyle())
                Button("Create an account") { model.screen = .signUp }
                    .buttonStyle(SecondaryButtonStyle())
            }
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
                    Text("Use your EVOLV account: the same email and password as the website.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
                if let notice = model.notice {
                    Label(notice, systemImage: "info.circle").font(.footnote).foregroundStyle(Theme.warn)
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
                }
                Button {
                    Task { await submit() }
                } label: {
                    if busy { ProgressView().tint(Theme.accentInk) } else { Text("Sign in") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy || email.isEmpty || password.isEmpty)
                HStack {
                    Button("Forgot password?") { model.errorMessage = nil; model.screen = .forgotPassword }
                    Spacer()
                    Button("Create an account") { model.errorMessage = nil; model.screen = .signUp }
                }
                .font(.footnote.weight(.semibold)).foregroundStyle(Theme.accent)
                Text("Your session is stored in this iPhone's Keychain and never leaves it except to talk to EVOLV.")
                    .font(.caption).foregroundStyle(Theme.faint)
            }
            .padding(24)
        }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Back") { model.errorMessage = nil; model.screen = .welcome }.foregroundStyle(Theme.muted)
            }
        }
    }

    private func submit() async {
        guard !busy, !email.isEmpty, !password.isEmpty else { return }
        busy = true
        await model.signIn(email: email, password: password)
        busy = false
    }
}

struct SignUpView: View {
    @Environment(AppModel.self) private var model
    @State private var email = ""
    @State private var password = ""
    @State private var confirm = ""
    @State private var busy = false
    @State private var sent: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                EvolvMark(size: 44).padding(.top, 24)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Create your account").font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
                    Text("One account holds all your EVOLV data and keeps the app and the website in sync.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
                if let sent {
                    Card {
                        Label("Check your email", systemImage: "envelope.badge").font(.headline).foregroundStyle(Theme.good)
                        Text(sent).font(.subheadline).foregroundStyle(Theme.muted)
                        Button("Go to sign in") { model.screen = .signIn }.buttonStyle(PrimaryButtonStyle())
                    }
                } else {
                    VStack(alignment: .leading, spacing: 12) {
                        TextField("Email", text: $email).emailField().fieldStyle()
                        SecureField("Password", text: $password).newPasswordField().fieldStyle()
                        if let p = problem { Text(p).font(.caption).foregroundStyle(Theme.warn) } else {
                            Text("At least \(AuthClient.minPasswordLength) characters, letters and numbers").font(.caption).foregroundStyle(Theme.faint)
                        }
                        SecureField("Confirm password", text: $confirm).newPasswordField().fieldStyle()
                        if !confirm.isEmpty && confirm != password { Text("The passwords do not match.").font(.caption).foregroundStyle(Theme.warn) }
                    }
                    if let error = model.errorMessage {
                        Label(error, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Theme.bad)
                    }
                    Button {
                        Task {
                            busy = true
                            sent = await model.signUp(email: email, password: password)
                            busy = false
                        }
                    } label: {
                        if busy { ProgressView().tint(Theme.accentInk) } else { Text("Create account") }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(busy || email.isEmpty || problem != nil || password.isEmpty || confirm != password)
                    Button("Already have an account? Sign in") { model.errorMessage = nil; model.screen = .signIn }
                        .font(.footnote.weight(.semibold)).foregroundStyle(Theme.accent)
                }
            }
            .padding(24)
        }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Back") { model.errorMessage = nil; model.screen = .welcome }.foregroundStyle(Theme.muted)
            }
        }
    }

    private var problem: String? { password.isEmpty ? nil : AuthClient.passwordProblem(password) }
}

struct ForgotPasswordView: View {
    @Environment(AppModel.self) private var model
    @State private var email = ""
    @State private var busy = false
    @State private var sent = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                EvolvMark(size: 44).padding(.top, 24)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Reset your password").font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
                    Text("Enter your account email. If it has an EVOLV account, a reset link arrives shortly. The link opens EVOLV on the web, where you choose the new password.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
                if sent {
                    Label("If \(email) has an EVOLV account, the reset link is on its way.", systemImage: "envelope.badge")
                        .font(.subheadline).foregroundStyle(Theme.good)
                    Button("Back to sign in") { model.screen = .signIn }.buttonStyle(PrimaryButtonStyle())
                } else {
                    TextField("Email", text: $email).emailField().fieldStyle()
                    if let error = model.errorMessage {
                        Label(error, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Theme.bad)
                    }
                    Button {
                        Task {
                            busy = true
                            sent = await model.sendPasswordReset(email: email)
                            busy = false
                        }
                    } label: {
                        if busy { ProgressView().tint(Theme.accentInk) } else { Text("Send reset link") }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(busy || !email.contains("@"))
                }
            }
            .padding(24)
        }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Back") { model.errorMessage = nil; model.screen = .signIn }.foregroundStyle(Theme.muted)
            }
        }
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
