#if os(iOS)
// Adapted from TalktoFit 3D Exercises v2.0.2 (commit bb23e63),
// Copyright (c) 2026 Mustafa Cihat Aykaş, MIT License. See THIRD_PARTY_NOTICES.md.
// EVOLV changes are listed in docs/3d-exercises/UPDATING_UPSTREAM.md.
import UIKit
import RealityKit

/// EVOLV's dark surfaces and data colours (Views/Theme.swift).
@available(iOS 18, *)
@MainActor
struct Studio {
  static let primary = 0xE76624, secondary = 0x9887EF
  static let right = UIColor(red: 0x8C / 255, green: 0xC6 / 255, blue: 0x3F / 255, alpha: 1)
  static let wrong = UIColor(red: 0xEF / 255, green: 0x7A / 255, blue: 0x69 / 255, alpha: 1)
  private let tones = (edge: 0x121413, halo: 0x2B2F2D, middle: 0x1C1F1D, rim: 0xffffff, body: 0xcad5e1)

  private func color(_ rgb: Int) -> UIColor {
    UIColor(red: CGFloat(rgb >> 16)/255, green: CGFloat(rgb >> 8 & 255)/255,
            blue: CGFloat(rgb & 255)/255, alpha: 1)
  }
  var base: UIColor { color(tones.edge) }
  var rim: UIColor { color(tones.rim) }

  func skin(_ texture: MaterialParameters.Texture?) -> PhysicallyBasedMaterial {
    var m = PhysicallyBasedMaterial()
    m.faceCulling = .none
    m.roughness = 0.49
    m.baseColor = .init(tint: color(tones.body), texture: texture)
    m.emissiveColor = .init(color: color(tones.body), texture: texture)
    m.emissiveIntensity = 0.07
    return m
  }

  private func plane(width: Float, height: Float, image: UIImage) throws -> ModelEntity {
    guard let cg = image.cgImage else { throw ExerciseAsset.Failure.invalidAsset }
    let texture = try TextureResource(image: cg, options: .init(semantic: .color))
    var material = UnlitMaterial(applyPostProcessToneMap: false)
    material.color = .init(tint: .white, texture: .init(texture))
    return ModelEntity(mesh: .generatePlane(width: width, height: height), materials: [material])
  }

  /// One camera-relative quad, sized to the six degree vertical field of view.
  /// No overlapping lights, blur passes or per-frame texture uploads.
  func backdrop() throws -> ModelEntity {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let image = UIGraphicsImageRenderer(size: CGSize(width: 512, height: 768), format: format).image { renderer in
      let ctx = renderer.cgContext
      ctx.setFillColor(base.cgColor)
      ctx.fill(CGRect(x: 0, y: 0, width: 512, height: 768))
      let colors = [color(tones.halo), color(tones.middle), base]
      guard let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
        colors: colors.map(\.cgColor) as CFArray, locations: [0, 0.62, 1]) else { return }
      let center = CGPoint(x: 256, y: 368)
      ctx.scaleBy(x: 1.24, y: 1)
      let point = CGPoint(x: center.x / 1.24, y: center.y)
      ctx.drawRadialGradient(g, startCenter: point, startRadius: 0, endCenter: point, endRadius: 365, options: [])
    }
    let panel = try plane(width: 1, height: 1, image: image)
    panel.position.z = -90
    return panel
  }
}
#endif
