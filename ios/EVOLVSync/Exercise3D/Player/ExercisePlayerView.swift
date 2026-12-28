#if os(iOS)
// Adapted from TalktoFit 3D Exercises v2.0.2 (commit bb23e63),
// Copyright (c) 2026 Mustafa Cihat Aykaş, MIT License. See THIRD_PARTY_NOTICES.md.
// EVOLV changes are listed in docs/3d-exercises/UPDATING_UPSTREAM.md.
import UIKit
import RealityKit
import EVOLVSyncKit

// Form changes run on their own timeline so pausing a rep doesn't freeze
// the comparison. Retarget from the last displayed mix on a second tap.
struct ExerciseFormBlend {
  private(set) var weights: [String: Float] = ["good": 1]
  private var move: (from: [String: Float], to: String, last: CFTimeInterval)?
  private var elapsed: CFTimeInterval = 0
  var active: Bool { move != nil }

  mutating func select(_ mode: String, at time: CFTimeInterval, animated: Bool) {
    if !animated || weights[mode] == 1 {
      move = nil
      weights = [mode: 1]
    } else {
      elapsed = 0
      move = (weights, mode, time)
    }
  }

  mutating func advance(to time: CFTimeInterval) {
    guard let move else { return }
    // A slow render or a return from background must not skip the lift.
    elapsed += min(1.0 / 12, max(0, time - move.last))
    self.move?.last = max(move.last, time)
    let t = Float(elapsed / 0.6)
    if t >= 1 {
      weights = [move.to: 1]
      self.move = nil
      return
    }
    let amount = t*t*(3-2*t)
    weights = move.from.mapValues { $0 * (1 - amount) }
    weights[move.to, default: 0] += amount
  }
}

/// Plays one exercise. Drag to turn, pinch to zoom, tap a muscle to show only that one.
@available(iOS 18, *)
final class ExercisePlayerView: UIView, UIGestureRecognizerDelegate {
  enum Preset: String, CaseIterable { case auto, front, back, left, right, threeQuarter = "three-quarter" }

  var onReady: (() -> Void)?
  var onError: ((any Error) -> Void)?
  /// The frame on screen and the number of frames.
  var onFrame: ((Int, Int) -> Void)?
  /// The movement ended without a loop.
  var onEnd: (() -> Void)?
  /// 1 is the first muscle of the exercise, 0 is all of them.
  var onMuscle: ((Int) -> Void)?

  var playing = true { didSet { if playing != oldValue { if playing, !loops, position >= Double(frameCount - 1) { position = 0 }; updateClock() } } }
  var speed = 1.0
  var loops = true
  var autoRotate = false { didSet { if autoRotate != oldValue { updateClock() } } }
  var reducesMotion = false
  var savesPower = false { didSet { if savesPower != oldValue { restartClock() } } }
  var showsMuscles = true { didSet { if showsMuscles != oldValue { paintMuscles() } } }
  var showsEquipment = true { didSet { if showsEquipment != oldValue { applyEquipment() } } }
  /// The mistake to look at. The camera goes to its place, or back to the whole body with nil.
  var mistake: Exercise3D.Mistake? { didSet { if oldValue != mistake { selectGuide(previous: oldValue); showForm() } } }
  /// False shows the good form at the place of the `mistake`.
  var wrong = true { didSet { showForm() } }
  var preset: Preset = .auto { didSet { if preset != oldValue { resetCamera() } } }

  private var still: Bool { reducesMotion || UIAccessibility.isReduceMotionEnabled }
  private func showForm() { mode = wrong ? mistake?.id ?? "good" : "good" }
  private var form = ExerciseFormBlend()
  private var mode = "good" {
    didSet {
      guard oldValue != mode else { return }
      let animate = clip != nil && window != nil && !still
      form.select(mode, at: CACurrentMediaTime(), animated: animate)
      if animate { updateSurface() } else { renderPose() }
      updateClock()
    }
  }
  var frameCount: Int { clip?.depth.count ?? 0 }
  var currentFrame: Int { Int(position) }

  private let view = ARView(frame: .zero, cameraMode: .nonAR, automaticallyConfigureSession: false)
  private let root = AnchorEntity(world: .zero)
  private var studioBackdrop: ModelEntity?
  private var lights = [DirectionalLight]()
  private var contents = Entity()
  /// Machines, bars and shadows: everything that is not the body.
  private var gear = Entity()
  private let camera = PerspectiveCamera()
  private var clip: ExerciseClip?
  private var paint: [(rgb: Int, opacity: [Float])] = []
  private var props: [ModelEntity] = []
  private var machines: [ModelEntity] = []
  private var clock: CADisplayLink?
  private var lastTime: CFTimeInterval?
  private var position = 0.0
  private var muscle = 0
  private var loading: Task<Void, Never>?
  private var loadID = 0
  private var inBackground = false
  private struct Angle {
    var center: SIMD3<Float>
    var yaw, pitch, height, width: Float
    var zoom: Float = 1

    init(_ camera: ExerciseAsset.Camera) {
      center = camera.center
      yaw = atan2(camera.from.x, camera.from.z)
      pitch = atan2(camera.from.y, hypot(camera.from.x, camera.from.z))
      height = camera.height
      width = camera.width
    }

    func toward(_ target: Angle, by t: Float) -> Angle {
      var result = self
      result.center += (target.center - center) * t
      let difference = target.yaw - yaw
      result.yaw += atan2(sin(difference), cos(difference)) * t
      result.pitch += (target.pitch - pitch) * t
      result.height += (target.height - height) * t
      result.width += (target.width - width) * t
      result.zoom += (target.zoom - zoom) * t
      return result
    }
  }

  private var guides = [String: ExerciseAsset.Camera]()
  private var angle, overview: Angle?
  private var limits: [SIMD3<Float>]?
  private var initial: Angle?
  private var transition: (start: Angle, end: Angle, time: CFTimeInterval)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    clipsToBounds = true
    view.renderOptions = [.disableMotionBlur, .disableDepthOfField, .disableHDR,
      .disableCameraGrain, .disablePersonOcclusion, .disableFaceMesh, .disableAREnvironmentLighting]
    view.isUserInteractionEnabled = false
    addSubview(view)
    root.addChild(camera)
    camera.camera.fieldOfViewInDegrees = 6
    for (intensity,position) in [(Float(1640),SIMD3<Float>(-2.5,5,3.5)),(1450,[2,2,-3]),(410,[1,0,2])] {
      let light = DirectionalLight()
      light.light.intensity = intensity
      light.look(at: .zero, from: position, relativeTo: nil)
      lights.append(light)
      root.addChild(light)
    }
    view.scene.addAnchor(root)
    let studio = Studio()
    view.environment.background = .color(studio.base)
    if let panel = try? studio.backdrop() {
      camera.addChild(panel)
      studioBackdrop = panel
    }
    let pan = UIPanGestureRecognizer(target: self, action: #selector(orbit(_:)))
    pan.delegate = self
    pan.maximumNumberOfTouches = 1
    addGestureRecognizer(pan)
    addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(pinch(_:))))
    addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tap(_:))))
    // Nothing is posed or drawn while the app is not on screen.
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(leave), name: UIApplication.didEnterBackgroundNotification, object: nil)
    center.addObserver(self, selector: #selector(enter), name: UIApplication.willEnterForegroundNotification, object: nil)
  }
  required init?(coder: NSCoder) { nil }

  @objc private func leave() { inBackground = true; updateClock() }
  @objc private func enter() { inBackground = false; updateClock() }

  /// Stops everything and gives the scene back. The view is not used afterwards.
  func tearDown() {
    loading?.cancel()
    loadID += 1
    clock?.invalidate()
    clock = nil
    clip = nil
    contents.removeFromParent()
    view.scene.removeAnchor(root)
    onReady = nil; onError = nil; onFrame = nil; onEnd = nil; onMuscle = nil
  }

  // A sideways drag turns the body. Up and down scrolls the page, unless the
  // view is not inside one (full screen).
  override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
    guard let pan = gesture as? UIPanGestureRecognizer, insideScrollView else { return true }
    let v = pan.velocity(in: self)
    return abs(v.x) > abs(v.y)
  }
  private var insideScrollView: Bool {
    sequence(first: superview, next: { $0?.superview }).contains { $0 is UIScrollView }
  }
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    other.view is UIScrollView
  }

  // A single transparent plane gives the equipment and feet contact shadows
  // without a real-time shadow pass or an AR plane detection session.
  private func floorShadow(_ spots: [[Float]]) throws -> ModelEntity? {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let image = UIGraphicsImageRenderer(size: CGSize(width: 512, height: 512), format: format).image { renderer in
      let context = renderer.cgContext
      for values in spots where values.count == 4 {
        let colors = [UIColor.black.withAlphaComponent(CGFloat(values[3])).cgColor, UIColor.clear.cgColor] as CFArray
        guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: nil) else { continue }
        let center = CGPoint(x: (CGFloat(values[0]) + 1.25)*204.8, y: (CGFloat(values[1]) + 1.25)*204.8)
        context.drawRadialGradient(gradient, startCenter: center, startRadius: 0,
                                   endCenter: center, endRadius: CGFloat(values[2])*204.8, options: [])
      }
    }
    guard let cg = image.cgImage else { return nil }
    let texture = try TextureResource(image: cg, options: .init(semantic: .color))
    var material = UnlitMaterial()
    material.color = .init(tint: .white, texture: .init(texture))
    material.blending = .transparent(opacity: .init(floatLiteral: 1))
    return ModelEntity(mesh: .generatePlane(width: 2.5, depth: 2.5), materials: [material])
  }

  /// The surface of a pool: see-through, so the body stays visible above and below it.
  private func water(at height: Float) -> ModelEntity {
    var material = PhysicallyBasedMaterial()
    material.baseColor = .init(tint: UIColor(red: 0.29, green: 0.64, blue: 0.85, alpha: 1))
    material.roughness = 0.15
    material.blending = .transparent(opacity: 0.32)
    material.faceCulling = .none
    let entity = ModelEntity(mesh: .generatePlane(width: 1.6, depth: 3.3), materials: [material])
    entity.position.y = height
    return entity
  }

  /// Loads an exercise from the device. A second call replaces the first.
  /// With `keep` (the same exercise on the other body) the position in the
  /// movement, the camera, the chosen muscle and the form stay.
  func load(_ exercise: Exercise3D, _ body: ExerciseBody, primary: [Bool], from folder: URL, keep: Bool) {
    loadID += 1
    let id = loadID
    loading?.cancel()
    let id3 = exercise.id
    let layers = [true, false].map { role in
      (rgb: role ? Studio.primary : Studio.secondary, opacity: zip(exercise.muscles, primary).map { $1 == role ? 0.8 * Float($0.share) : 0 })
    }
    loading = Task { @MainActor [weak self] in
      do {
        let assets = try await Task.detached(priority: .userInitiated) { try ExerciseAsset.load(id3, body, from: folder) }.value
        let texture = try await TextureResource(contentsOf: folder.appending(path: "skins/\(body.rawValue).jpg"), options: .init(semantic: .color))
        guard let self, self.loadID == id else { return }
        try self.show(assets, texture, layers, keep: keep)
        // Keep the loading cover visible through RealityKit's first draw.
        try? await Task.sleep(nanoseconds: 120_000_000)
        guard self.loadID == id else { return }
        self.onReady?()
      } catch {
        if let self, self.loadID == id { self.onError?(error) }
      }
    }
  }

  private func show(_ assets: ExerciseAsset.Set, _ texture: TextureResource, _ layers: [(rgb: Int, opacity: [Float])], keep: Bool) throws {
    let h = assets.clip.header
    guard let framing = h.camera else { throw ExerciseAsset.Failure.invalidAsset }
    // Everything that can fail happens before the scene on screen is taken away.
    let clip = try ExerciseClip(assets.clip, rig: assets.rig, shading: texture, studio: Studio())
    func equipment(_ name: String) throws -> ModelEntity? { try assets.equipment[name].map { try ExerciseMesh(equipment: $0).entity } }
    let gear = Entity()
    var props: [ModelEntity] = []
    clip.installEquipment(on: gear)
    if let entity = try h.prop.flatMap(equipment) {
      props.append(entity)
      if clip.propIndices.count == 2 { props.append(entity.clone(recursive: false)) }
    }
    if let entity = try h.stationary.flatMap(equipment) { gear.addChild(entity) }
    for piece in h.pieces ?? [] {
      guard let entity = try equipment(piece.name) else { continue }
      entity.transform = Transform(place: piece.place)
      gear.addChild(entity)
    }
    let machines = try (h.rigid ?? []).compactMap(equipment)
    (machines + props).forEach { gear.addChild($0) }

    let previousCount = frameCount
    let kept = keep ? angle : nil
    contents.removeFromParent()
    contents = Entity()
    root.addChild(contents)
    contents.addChild(gear)
    if let height = h.water { contents.addChild(water(at: height)) }
    else if let spots = h.shadows, let shadow = try? floorShadow(spots) { contents.addChild(shadow) }
    contents.addChild(clip.body.entity)
    self.gear = gear
    self.props = props
    self.machines = machines
    self.clip = clip
    paint = layers
    guides = h.guides ?? [:]
    limits = h.bounds
    transition = nil
    initial = Angle(framing)
    overview = presetAngle()
    angle = kept ?? overview
    let count = clip.depth.count
    if !keep || previousCount == 0 { position = 0 }
    else if count != previousCount { position = position / Double(previousCount) * Double(count) }
    if !keep { muscle = 0 }
    renderPose() // the paint is measured on the posed skin
    paintMuscles()
    clip.highlight(muscle)
    if mistake != nil {
      selectGuide(previous: mistake)
      if keep { transition = nil; angle = kept ?? angle }
    }
    applyEquipment()
    placeCamera()
    restartClock()
  }

  private func paintMuscles() { clip?.setMusclePaint(showsMuscles ? paint : []) }
  private func applyEquipment() {
    gear.isEnabled = showsEquipment
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    view.frame = bounds
    placeCamera()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    updateClock()
  }

  private func restartClock() {
    clock?.invalidate()
    clock = nil
    updateClock()
  }

  private var turns: Bool { autoRotate && mistake == nil && !still }

  private func updateClock() {
    guard playing || transition != nil || form.active || turns, clip != nil, window != nil, !inBackground else {
      clock?.invalidate()
      clock = nil
      lastTime = nil
      return
    }
    guard clock == nil else { return }
    let clock = CADisplayLink(target: ClockTarget(self), selector: #selector(ClockTarget.tick(_:)))
    let rate: Float = savesPower || ProcessInfo.processInfo.isLowPowerModeEnabled ? 30 : 60
    clock.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: rate, preferred: rate)
    clock.add(to: .main, forMode: .common)
    self.clock = clock
  }

  /// A display link keeps its target alive; this one lets the view go.
  private final class ClockTarget {
    weak var view: ExercisePlayerView?
    init(_ view: ExercisePlayerView) { self.view = view }
    @MainActor @objc func tick(_ link: CADisplayLink) {
      if let view { view.tick(link) } else { link.invalidate() }
    }
  }

  private func tick(_ link: CADisplayLink) {
    guard let clip else { return }
    // A return from the background must not jump ahead.
    let dt = min(1.0 / 12, max(0, link.timestamp - (lastTime ?? link.timestamp)))
    lastTime = link.timestamp
    if let move = transition {
      let t = Float(min(1, max(0, (link.timestamp - move.time) / 0.44)))
      angle = move.start.toward(move.end, by: t*t*(3-2*t))
      if t == 1 { transition = nil }
      placeCamera()
    } else if turns {
      angle?.yaw += Float(dt) * 2 * .pi / 40
      placeCamera()
    }
    var needsPose = form.active
    if form.active { form.advance(to: link.timestamp) }
    if playing {
      // Ramp tempo continuously without jumping to a different rep.
      let cadence = clip.acceleratesTempo ? Double(form.weights["tempo"] ?? 0) : 0
      let next = position + dt * Double(clip.fps) * speed * (1 + cadence)
      if next < Double(frameCount) { position = next }
      else if loops { position = next.truncatingRemainder(dividingBy: Double(frameCount)) }
      else {
        position = Double(frameCount - 1)
        playing = false
        onEnd?()
      }
      needsPose = true
    }
    if needsPose { renderPose() }
    if !playing && transition == nil && !form.active && !turns { updateClock() }
  }

  /// Goes to a frame, wrapping around both ends.
  func seek(_ frame: Int) {
    guard frameCount > 0 else { return }
    position = Double(((frame % frameCount) + frameCount) % frameCount)
    renderPose()
  }

  func restart() { seek(0) }

  private func renderPose() {
    guard let clip else { return }
    // A movement without a loop must not blend its last frame into the first.
    let bar = clip.pose(loops ? position : min(position, Double(frameCount - 1)).rounded(.down), weights: form.weights)
    if clip.propIndices.isEmpty {
      props.first?.position = bar
    } else {
      for (entity, joint) in zip(props, clip.propIndices) { entity.transform = clip.propTransform(at: joint) }
    }
    for (i, part) in machines.enumerated() { part.transform = clip.machineTransform(at: i) }
    updateSurface()
    if mistake != nil && transition == nil { revealGuide() }
    onFrame?(currentFrame, frameCount)
  }

  private func revealGuide() {
    let center = mistake.flatMap { guides[$0.id]?.center }
    clip?.revealGuide(center: center, direction: camera.orientation.act([0,0,1]))
  }

  private func updateSurface() {
    guard mistake != nil, let clip else { return }
    let phase = Float(position) / Float(clip.depth.count) * 8 * Float.pi
    clip.updateGuide(correct: mode == "good", pulse: still ? 0.55 : 0.5 + 0.5 * sin(phase))
  }

  // Frame once on selection. Changing form keeps the same comparison angle.
  private func selectGuide(previous: Exercise3D.Mistake?) {
    guard let clip, let start = angle else { return }
    let guide = mistake.flatMap { guides[$0.id] }
    clip.guide(mistake?.region ?? "", radius: guide?.radius ?? 0.08, muscle: muscle)
    updateSurface()
    go(from: start, to: guide.map(Angle.init) ?? presetAngle())
  }

  private func go(from start: Angle, to target: Angle?) {
    guard let target else { return }
    if still || window == nil {
      transition = nil
      angle = target
      placeCamera()
    } else {
      transition = (start, target, CACurrentMediaTime())
    }
    updateClock()
  }

  /// The authored view, or the chosen side of the body at the authored distance; `placeCamera` widens it to fit.
  private func presetAngle() -> Angle? {
    guard var a = initial else { return nil }
    // The body looks towards positive z; its left hand is on the side of positive x.
    switch preset {
    case .auto: return a
    case .front: a.yaw = 0
    case .back: a.yaw = .pi
    case .left: a.yaw = .pi / 2
    case .right: a.yaw = -.pi / 2
    case .threeQuarter: a.yaw = -.pi / 4
    }
    a.pitch = preset == .threeQuarter ? 0.29 : 0.12
    return a
  }

  func resetCamera() {
    guard let angle else { return }
    go(from: angle, to: mistake.flatMap { guides[$0.id] }.map(Angle.init) ?? presetAngle())
  }

  func zoom(by factor: Float) {
    guard var target = transition?.end ?? angle, let angle else { return }
    target.zoom = min(4, max(0.4, target.zoom * factor))
    go(from: angle, to: target)
  }

  /// Turns the body by degrees, for VoiceOver's adjustable action.
  func turn(by degrees: Float) {
    guard var target = transition?.end ?? angle, let angle else { return }
    target.yaw += degrees * .pi / 180
    go(from: angle, to: target)
  }

  private func placeCamera() {
    guard let angle, bounds.width > 0, bounds.height > 0 else { return }
    var center = angle.center
    let yaw = angle.yaw, pitch = angle.pitch
    let direction = SIMD3<Float>(sin(yaw)*cos(pitch),sin(pitch),cos(yaw)*cos(pitch))
    let ratio = Float(bounds.height / bounds.width)
    if let panel = studioBackdrop {
      let h = 2 * abs(panel.position.z) * tan(Float.pi/60) * 1.01
      panel.scale = [h / ratio, h, 1]
    }
    var height = max(angle.height, angle.width * ratio)
    // The authored framing applies at the starting angle. On orbit,
    // project the complete station and swept volume into the new axes.
    // Explicit guide close-ups and the user's pinch scale remain independent.
    if mistake == nil, let limits, limits.count == 2, let initial {
      let right = SIMD3<Float>(cos(yaw), 0, -sin(yaw))
      let up = simd_cross(direction,right)
      let delta = limits[1] - limits[0]
      let fit = max(simd_dot(simd_abs(right),delta)*ratio,simd_dot(simd_abs(up),delta))
      let turn = min(1, 3 * hypot(sin((yaw-initial.yaw)/2), sin((pitch-initial.pitch)/2)))
      let blend = turn * turn * (3 - 2 * turn)
      center += ((limits[0]+limits[1])*0.5 - center)*blend
      height += max(0,fit + 0.18 - height)*blend
    }
    let distance = height / (2 * tan(Float.pi / 60) * angle.zoom)
    camera.look(at: center, from: center + direction * distance, relativeTo: nil)
    if transition == nil { revealGuide() }
  }

  @objc private func orbit(_ pan: UIPanGestureRecognizer) {
    guard var angle else { return }
    let d = pan.translation(in: self)
    pan.setTranslation(.zero, in: self)
    transition = nil
    angle.yaw -= Float(d.x) * 0.013
    // Not from below the floor.
    angle.pitch = min(1.5, max(-0.19, angle.pitch + Float(d.y) * 0.013))
    self.angle = angle
    updateClock()
    placeCamera()
  }

  @objc private func pinch(_ pinch: UIPinchGestureRecognizer) {
    guard var angle else { return }
    transition = nil
    angle.zoom = min(4, max(0.40, angle.zoom * Float(pinch.scale)))
    pinch.scale = 1
    self.angle = angle
    updateClock()
    placeCamera()
  }

  /// Shows one muscle, or all of them with 0.
  func select(muscle index: Int) {
    guard muscle != index else { return }
    muscle = index
    clip?.highlight(index)
  }

  @objc private func tap(_ tap: UITapGestureRecognizer) {
    guard mistake == nil, let clip, let ray = view.ray(through: tap.location(in: view)) else { return }
    let hit = clip.hit(origin: ray.origin, direction: ray.direction)
    muscle = muscle == hit ? 0 : hit
    clip.highlight(muscle)
    onMuscle?(muscle)
  }

  #if DEBUG
  /// For the automated rendering check: what is on screen now.
  func snapshot() async -> UIImage? {
    await withCheckedContinuation { done in view.snapshot(saveToHDR: false) { done.resume(returning: $0) } }
  }
  var yaw: Float { angle?.yaw ?? 0 }
  #endif
}
#endif
