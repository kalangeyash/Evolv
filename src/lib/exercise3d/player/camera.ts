/** Camera positions. Pure geometry, no three.js, so the tests can check that everything stays in view. */
import type { Framing, Vec3 } from "./asset";

export const FOV = 6;
export type CameraPreset = "auto" | "front" | "back" | "left" | "right" | "three-quarter";
export type Quality = "auto" | "high" | "low";

export interface View {
  target: Vec3;
  /** From the target to the camera, one unit long. */
  from: Vec3;
  distance: number;
}

const DIRECTIONS: Record<Exclude<CameraPreset, "auto">, Vec3> = {
  // The body looks towards positive z; its left hand is on the side of positive x.
  front: [0, 0.12, 1], back: [0, 0.12, -1], left: [1, 0.12, 0], right: [-1, 0.12, 0], "three-quarter": [-0.72, 0.3, 0.72],
};
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const reach = Math.tan((FOV * Math.PI) / 360);

/** The view an exercise (or a mistake) was authored with. */
export function framed(f: Framing, aspect: number): View {
  return { target: f.center, from: unit(f.from), distance: Math.max(f.height, f.width / aspect) / (2 * reach) };
}

/** Looks from `from` at the whole space the exercise needs: body, equipment and everything that moves. */
export function fitted(bounds: [Vec3, Vec3], from: Vec3, aspect: number): View {
  const f = unit(from);
  const right = unit(cross([0, 1, 0], f));
  const up = cross(f, right);
  const target: Vec3 = [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2, (bounds[0][2] + bounds[1][2]) / 2];
  let distance = 0;
  for (let i = 0; i < 8; i++) {
    const p: Vec3 = [bounds[i & 1][0] - target[0], bounds[(i >> 1) & 1][1] - target[1], bounds[(i >> 2) & 1][2] - target[2]];
    // A corner towards the camera needs more room than one at the back.
    distance = Math.max(distance, Math.abs(dot(p, up)) / reach + dot(p, f), Math.abs(dot(p, right)) / (reach * aspect) + dot(p, f));
  }
  return { target, from: f, distance: distance * 1.06 };
}

export function viewFor(preset: CameraPreset, camera: Framing, bounds: [Vec3, Vec3] | undefined, aspect: number): View {
  if (preset === "auto") return framed(camera, aspect);
  const box = bounds ?? [[-1, 0, -1], [1, 2, 1]];
  return fitted(box, DIRECTIONS[preset], aspect);
}
