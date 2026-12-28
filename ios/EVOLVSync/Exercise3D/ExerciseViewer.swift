import SwiftUI
import EVOLVSyncKit
#if os(iOS)
import UIKit
#endif

/// What one viewer shows, shared between the page and full screen.
@MainActor
@Observable
final class ExerciseViewerState {
    enum Phase: Equatable { case loading(Double), ready, failed(String) }
    var phase = Phase.loading(0)
    var playing = true
    var frame = 0
    var frames = 0
    /// 1 is the first muscle of the exercise, 0 all of them.
    var muscle = 0
    var mistake: Exercise3D.Mistake?
    var wrong = true
    var slow = false
    var fullScreen = false
    var attempt = 0

    enum Command: Equatable { case seek(Int), restart, reset, zoom(Float), turn(Float) }
    var command: (id: Int, what: Command)?
    func send(_ c: Command) { command = ((command?.id ?? 0) + 1, c) }

    func show(_ e: Exercise3D, autoplay: Bool) {
        muscle = 0
        mistake = nil
        wrong = true
        slow = false
        playing = autoplay
        frame = 0
        frames = e.frames
    }
}

/// The 3D view with its controls. On iOS 17 it says why there is none.
struct ExerciseViewer: View {
    let exercise: Exercise3D
    @Bindable var state: ExerciseViewerState
    var full = false
    var onPrevious: (() -> Void)?
    var onNext: (() -> Void)?
    @State private var model = Exercise3DModel.shared
    @Environment(\.verticalSizeClass) private var height

    var body: some View {
        VStack(spacing: 10) {
            ZStack {
                scene
                if state.phase != .ready { cover }
            }
            .frame(maxWidth: .infinity)
            .frame(height: full ? nil : 340)
            .frame(maxHeight: full ? .infinity : nil)
            .background(Color(hex: 0x121413))
            .clipShape(RoundedRectangle(cornerRadius: full ? 0 : Theme.radius, style: .continuous))
            .overlay(alignment: .topLeading) { tag.padding(10) }
            .overlay(alignment: .topTrailing) { cameraButtons.padding(8) }
            if Exercise3DModel.isSupported { controls }
        }
    }

    @ViewBuilder private var scene: some View {
        #if os(iOS)
        if #available(iOS 18, *) {
            // Only one scene at a time: the page gives its own up while full screen is open.
            if state.fullScreen == full {
                ExerciseScene(exercise: exercise, state: state, prefs: model.prefs)
                    .id(state.attempt)
                    .accessibilityElement()
                    .accessibilityLabel(label)
                    .accessibilityHint("Swipe up or down to turn the body")
                    .accessibilityAdjustableAction { state.send(.turn($0 == .increment ? 30 : -30)) }
                    .accessibilityIdentifier("exercise3d-scene")
            }
        } else {
            Color.clear.onAppear { state.phase = .failed("3D demonstrations need iOS 18 or later. The written guide has everything you need.") }
        }
        #endif
    }

    private var label: String {
        let muscles = exercise.muscles.map(\.name).joined(separator: ", ")
        let form = state.mistake == nil ? "" : state.wrong ? " Showing a common mistake." : " Showing the correct form."
        return "3D demonstration of \(exercise.name), \(model.prefs.body.rawValue) body. Working muscles: \(muscles).\(form)"
    }

    @ViewBuilder private var cover: some View {
        switch state.phase {
        case .loading(let p):
            VStack(spacing: 10) {
                ProgressView(value: p).tint(Theme.accent).frame(width: 160)
                Text("Loading demonstration…").font(.caption).foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(hex: 0x121413))
        case .failed(let message):
            VStack(spacing: 12) {
                Image(systemName: "cube.transparent").font(.largeTitle).foregroundStyle(Theme.faint)
                Text(message).font(.subheadline).foregroundStyle(Theme.text).multilineTextAlignment(.center)
                if Exercise3DModel.isSupported {
                    Button("Try again") { state.phase = .loading(0); state.attempt += 1 }.buttonStyle(SecondaryButtonStyle()).frame(width: 150)
                }
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(hex: 0x121413))
        case .ready: EmptyView()
        }
    }

    @ViewBuilder private var tag: some View {
        if state.phase == .ready, state.mistake != nil {
            StatusPill(text: state.wrong ? "Mistake" : "Correct form", symbol: state.wrong ? "xmark" : "checkmark", color: state.wrong ? Theme.bad : Theme.good)
        }
    }

    private var cameraButtons: some View {
        VStack(spacing: 6) {
            if Exercise3DModel.isSupported {
                round(full ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right", full ? "Close full screen" : "Full screen") { state.fullScreen.toggle() }
                if state.phase == .ready {
                    round("viewfinder", "Reset camera") { state.send(.reset) }
                    round("plus", "Zoom in") { state.send(.zoom(1.3)) }
                    round("minus", "Zoom out") { state.send(.zoom(1 / 1.3)) }
                }
            }
        }
    }

    private func round(_ symbol: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted)
                .frame(width: 44, height: 44)
                .background(Theme.surface.opacity(0.9), in: Circle())
                .overlay(Circle().stroke(Theme.line))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var controls: some View {
        VStack(spacing: 6) {
            HStack {
                Slider(value: Binding(get: { Double(state.frame) }, set: { state.playing = false; state.send(.seek(Int($0))) }), in: 0...Double(max(1, exercise.frames - 1)), step: 1)
                    .tint(Theme.accent)
                    .accessibilityLabel("Position in the movement")
                    .accessibilityValue("Frame \(state.frame + 1) of \(exercise.frames)")
                Text("\(state.frame + 1) / \(exercise.frames)").font(.caption2.monospacedDigit()).foregroundStyle(Theme.faint).frame(width: 64, alignment: .trailing)
            }
            // On its side the phone is low: one row leaves more room for the body.
            let rows = height == .compact ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(spacing: 6))
            rows {
                HStack(spacing: 2) {
                    if let onPrevious { control("backward.end", "Previous exercise", onPrevious) }
                    control("arrow.counterclockwise", "Restart") { state.send(.restart); state.playing = true }
                    control("chevron.left", "One frame back") { state.playing = false; state.send(.seek(state.frame - 1)) }
                    Button { state.playing.toggle() } label: {
                        Image(systemName: state.playing ? "pause.fill" : "play.fill").font(.title3).foregroundStyle(Theme.accentInk).frame(width: 52, height: 52).background(Theme.accent, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(state.playing ? "Pause" : "Play")
                    control("chevron.right", "One frame forward") { state.playing = false; state.send(.seek(state.frame + 1)) }
                    control("rotate.3d", "Turn automatically", on: model.prefs.autoRotate) { model.prefs.autoRotate.toggle() }
                    if let onNext { control("forward.end", "Next exercise", onNext) }
                }
                .disabled(state.phase != .ready)
                HStack(spacing: 8) {
                    Menu {
                        Picker("Playback speed", selection: $model.prefs.speed) { ForEach(Exercise3DPrefs.speeds, id: \.self) { Text("\($0.formatted())×").tag($0) } }
                    } label: { chip("\(model.prefs.speed.formatted())×", "speedometer") }
                    .accessibilityLabel("Playback speed, \(model.prefs.speed.formatted()) times")
                    Menu {
                        Picker("Camera view", selection: $model.prefs.camera) { ForEach(Exercise3DPrefs.cameras, id: \.0) { Text($0.1).tag($0.0) } }
                    } label: { chip(Exercise3DPrefs.cameras.first { $0.0 == model.prefs.camera }?.1 ?? "Best view", "video") }
                    .accessibilityLabel("Camera view")
                    Menu {
                        Picker("Body", selection: $model.prefs.body) { Text("Male").tag(ExerciseBody.male); Text("Female").tag(ExerciseBody.female) }
                        Toggle("Loop", isOn: $model.prefs.loop)
                        Toggle("Muscles", isOn: $model.prefs.highlight)
                        if exercise.hasEquipment { Toggle("Equipment", isOn: $model.prefs.equipment) }
                    } label: { chip(model.prefs.body == .male ? "Male" : "Female", "figure.stand") }
                    .accessibilityLabel("Body and display options")
                }
            }
        }
    }

    private func chip(_ text: String, _ symbol: String) -> some View {
        Label(text, systemImage: symbol).font(.footnote.weight(.medium)).foregroundStyle(Theme.text)
            .padding(.horizontal, 12).frame(minHeight: 40).background(Theme.surface3, in: Capsule())
    }

    private func control(_ symbol: String, _ label: String, on: Bool = false, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.body.weight(.medium)).foregroundStyle(on ? Theme.accent : Theme.text).frame(width: 44, height: 48).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

#if os(iOS)
/// Bridges the RealityKit player: files first, then the scene.
@available(iOS 18, *)
struct ExerciseScene: UIViewRepresentable {
    let exercise: Exercise3D
    let state: ExerciseViewerState
    let prefs: Exercise3DPrefs

    @MainActor final class Coordinator {
        var shown: String?
        var exercise: String?
        var command = 0
        var task: Task<Void, Never>?
        var lastFrame = 0
    }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> ExercisePlayerView {
        let v = ExercisePlayerView()
        let (state, c) = (state, context.coordinator)
        c.command = state.command?.id ?? 0
        v.onReady = { state.phase = .ready }
        v.onError = { _ in state.phase = .failed(Exercise3DError.unavailable.message) }
        v.onFrame = { frame, frames in if state.frame != frame { state.frame = frame }; if state.frames != frames { state.frames = frames } }
        v.onEnd = { state.playing = false }
        v.onMuscle = { state.muscle = $0 }
        return v
    }

    func updateUIView(_ v: ExercisePlayerView, context: Context) {
        let c = context.coordinator
        v.speed = state.slow && state.mistake != nil ? 0.5 : prefs.speed
        v.loops = prefs.loop
        v.autoRotate = prefs.autoRotate
        v.reducesMotion = prefs.reducedMotion
        v.savesPower = prefs.batterySaver
        v.showsMuscles = prefs.highlight
        v.showsEquipment = prefs.equipment
        v.preset = .init(rawValue: prefs.camera) ?? .auto
        v.wrong = state.wrong
        v.mistake = state.mistake
        v.playing = state.playing
        v.select(muscle: state.muscle)
        if let command = state.command, command.id != c.command {
            c.command = command.id
            switch command.what {
            case .seek(let f): v.seek(f)
            case .restart: v.restart()
            case .reset: v.resetCamera()
            case .zoom(let f): v.zoom(by: f)
            case .turn(let d): v.turn(by: d)
            }
        }
        let wanted = "\(exercise.id):\(prefs.body.rawValue)"
        guard c.shown != wanted else { return }
        let keep = c.exercise == exercise.id
        c.shown = wanted
        c.exercise = exercise.id
        c.task?.cancel()
        let (exercise, body, state) = (exercise, prefs.body, state)
        let resume = keep ? 0 : state.frame // full screen continues where the page was
        c.task = Task { @MainActor in
            let model = Exercise3DModel.shared
            guard let store = model.store, let catalog = model.catalog else { state.phase = .failed(Exercise3DError.unavailable.message); return }
            state.phase = .loading(0)
            do {
                try await store.prepare(exercise, body) { p in Task { @MainActor in if case .loading = state.phase { state.phase = .loading(p) } } }
                guard !Task.isCancelled else { return }
                let ready = v.onReady
                v.onReady = { if resume > 0 { v.seek(resume) }; v.onReady = ready; ready?() }
                v.load(exercise, body, primary: catalog.primaryMuscles(exercise), from: store.folder, keep: keep)
                await model.trim()
            } catch {
                if !Task.isCancelled, !(error is CancellationError) { state.phase = .failed(Exercise3DError.message(for: error)) }
            }
        }
    }

    static func dismantleUIView(_ v: ExercisePlayerView, coordinator: Coordinator) {
        coordinator.task?.cancel()
        v.tearDown()
    }
}
#endif
