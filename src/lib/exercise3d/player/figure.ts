/**
 * One body with its equipment in the scene. The player has one, or two when
 * the wrong and the right form are shown side by side.
 *
 * Adapted from TalktoFit 3D Exercises v2.0.2 (commit bb23e63),
 * Copyright (c) 2026 Mustafa Cihat Aykaş, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import * as THREE from "three";
import type { Asset, ClipHeader, Header, RigHeader } from "./asset";
import { equipmentOf } from "./asset";
import { paintMuscles, paintSpot } from "./paint";
import { Skin, type Weights } from "./skin";

const STEEL = [0xd4dcde, 0xbac1c2];

export interface Paint { primary: THREE.Color; secondary: THREE.Color; wrong: THREE.Color; right: THREE.Color }
interface Model { geometry: THREE.BufferGeometry; materials: THREE.Material[] }

/** Equipment on the graphics card, shared by both figures and kept while the next exercise uses it too. */
export class GearShelf {
  private readonly models = new Map<string, Model>();

  mesh(name: string, asset: Asset<Header>): THREE.Mesh {
    let m = this.models.get(name);
    if (!m) this.models.set(name, (m = equipment(asset)));
    return new THREE.Mesh(m.geometry, m.materials);
  }

  keep(names: Set<string>) {
    for (const [name, m] of this.models) {
      if (names.has(name)) continue;
      m.geometry.dispose();
      m.materials.forEach((x) => x.dispose());
      this.models.delete(name);
    }
  }
}

export class Figure {
  readonly skin: Skin;
  readonly group = new THREE.Group();
  private readonly gear = new THREE.Group();
  private readonly body = new THREE.BufferGeometry();
  private readonly props: [joint: number | null, object: THREE.Object3D][] = [];
  private readonly parts: THREE.Mesh[] = [];
  private readonly rigid: THREE.Mesh[] = [];
  /** Made for this figure alone, so disposed with it. */
  private readonly own: { dispose(): void }[] = [];
  private readonly tints = { paint_a: { value: new THREE.Color() }, paint_b: { value: new THREE.Color() }, paint_most: { value: 0.85 } };

  constructor(clip: Asset<ClipHeader>, rig: Asset<RigHeader>, gear: Map<string, Asset>, shelf: GearShelf, texture: THREE.Texture) {
    const skin = (this.skin = new Skin(clip, rig));
    const h = clip.header;
    const { body, group } = this;
    const count = skin.weld.length;
    for (const [name, size] of [["position", 3], ["normal", 3], ["paint", 2]] as const) {
      const a = new THREE.BufferAttribute(new Float32Array(count * size), size);
      if (name !== "paint") a.setUsage(THREE.DynamicDrawUsage);
      body.setAttribute(name, a);
    }
    body.setAttribute("uv", new THREE.BufferAttribute(rig.array("uv", Uint16Array), 2, true));
    body.setIndex(new THREE.BufferAttribute(skin.indices, 1));
    const material = this.skinMaterial(texture);
    this.own.push(body, material);
    const figure = new THREE.Mesh(body, material);
    figure.frustumCulled = false;
    group.add(figure, this.gear);

    const mesh = (name: string) => shelf.mesh(name, gear.get(name)!);
    if (h.stationary) this.gear.add(mesh(h.stationary));
    if (h.prop) {
      for (const joint of skin.propJoints.length ? skin.propJoints : [null]) {
        const m = mesh(h.prop);
        this.props.push([joint, m]);
        this.gear.add(m);
      }
    }
    for (const part of h.parts ?? []) {
      const m = primitive(part);
      this.own.push(m.geometry, m.material as THREE.Material);
      this.gear.add(m);
      if (part.length === 4) this.parts.push(m);
      else stretch(m, part, 4);
    }
    for (const piece of h.pieces ?? []) {
      const m = mesh(piece[0]);
      place(m, piece.slice(1) as number[], 0);
      this.gear.add(m);
    }
    for (const name of h.rigid ?? []) {
      const m = mesh(name);
      this.rigid.push(m);
      this.gear.add(m);
    }
    if (h.water) group.add(this.surface(h.water));
    else if (h.shadows) group.add(this.floor(h.shadows));
  }

  static gearOf = equipmentOf;

  set showGear(on: boolean) {
    this.gear.visible = on;
  }

  pose(frame: number, weights: Weights) {
    const { skin, body } = this;
    skin.pose(frame, weights);
    const position = body.getAttribute("position").array as Float32Array;
    const normal = body.getAttribute("normal").array as Float32Array;
    const { weld, points, normals } = skin;
    for (let i = 0, o = 0; i < weld.length; i++) {
      const k = 3 * weld[i];
      for (let c = 0; c < 3; c++, o++) {
        position[o] = points[k + c];
        normal[o] = normals[k + c];
      }
    }
    body.getAttribute("position").needsUpdate = true;
    body.getAttribute("normal").needsUpdate = true;
    for (const [joint, object] of this.props) {
      if (joint === null) object.position.copy(skin.bar);
      else skin.hold(joint, object.position, object.quaternion);
    }
    this.parts.forEach((part, i) => stretch(part, skin.ends, 6 * i));
    this.rigid.forEach((part, i) => place(part, skin.places, 7 * i));
  }

  /** Muscles in two colours, `selected` 0 for all of them. */
  paintMuscles(colors: Paint, primary: number[], secondary: number[], selected: number) {
    this.tints.paint_a.value.copy(colors.primary);
    this.tints.paint_b.value.copy(colors.secondary);
    this.apply(paintMuscles(this.skin, primary, selected), paintMuscles(this.skin, secondary, selected));
  }

  /** The place of a mistake. False when this clip has no such place. */
  paintSpot(colors: Paint, region: string, radius: number, wrong: boolean): boolean {
    const spot = paintSpot(this.skin, region, radius);
    if (!spot) return false;
    this.tints.paint_a.value.copy(wrong ? colors.wrong : colors.right);
    this.apply(spot.map((v) => 1.2 * v), null);
    return true;
  }

  private apply(a: Float32Array, b: Float32Array | null) {
    const paint = this.body.getAttribute("paint") as THREE.BufferAttribute;
    this.skin.weld.forEach((id, i) => paint.setXY(i, a[id], b ? b[id] : 0));
    paint.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.own.forEach((x) => x.dispose());
    this.own.length = 0;
  }

  private skinMaterial(map: THREE.Texture) {
    const material = new THREE.MeshStandardMaterial({ map, color: 0xcad5e1, roughness: 0.6, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.tints);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec2 paint;\nvarying vec2 vPaint;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPaint = paint;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vPaint;\nuniform vec3 paint_a, paint_b;\nuniform float paint_most;")
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          vec2 mark = smoothstep(0.0, 1.0, clamp(vPaint, 0.0, 1.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, paint_b, paint_most * mark.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, paint_a, paint_most * mark.x);`,
        );
    };
    return material;
  }

  /** The surface of a pool: see-through, so the body stays visible above and below it. */
  private surface(height: number) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 3.3),
      new THREE.MeshStandardMaterial({ color: 0x4aa3d8, roughness: 0.15, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.own.push(mesh.geometry, mesh.material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = height;
    mesh.renderOrder = 5;
    return mesh;
  }

  /** Soft contact shadows, drawn once. */
  private floor(spots: [number, number, number, number][]) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    for (const [x, z, radius, opacity] of spots) {
      const [cx, cy, r] = [(x + 1.25) * 102.4, (z + 1.25) * 102.4, radius * 102.4];
      const fade = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      fade.addColorStop(0, `rgba(0, 0, 0, ${opacity})`);
      fade.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, 256, 256);
    }
    const map = new THREE.CanvasTexture(canvas);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.5), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
    this.own.push(map, mesh.geometry, mesh.material);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }
}

function equipment(asset: Asset<Header>): Model {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(asset.floats("positions"), 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(asset.floats("normals"), 3));
  geometry.setIndex(new THREE.BufferAttribute(asset.array("indices", Uint16Array), 1));
  let start = 0;
  const materials = asset.header.colors.map((color, i) => {
    geometry.addGroup(start, asset.header.counts[i], i);
    start += asset.header.counts[i];
    return new THREE.MeshStandardMaterial({ color, roughness: 0.6, side: THREE.DoubleSide });
  });
  return { geometry, materials };
}

/** Benches, bands and machines are made of cylinders, boxes and balls. */
function primitive([shape, width, depth, color]: number[]) {
  const geometry = shape === 0 ? new THREE.CylinderGeometry(0.5, 0.5, 1, 20) : shape === 1 ? new THREE.BoxGeometry() : new THREE.SphereGeometry(0.5, 20, 14);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: STEEL.includes(color) ? 0.35 : 0.72 }));
  mesh.scale.set(width, 1, depth);
  return mesh;
}

const up = new THREE.Vector3(0, 1, 0);
const head = new THREE.Vector3();
const tail = new THREE.Vector3();

function stretch(mesh: THREE.Mesh, ends: ArrayLike<number>, at: number) {
  tail.set(ends[at], ends[at + 1], ends[at + 2]);
  head.set(ends[at + 3], ends[at + 4], ends[at + 5]);
  const length = tail.distanceTo(head);
  mesh.visible = length > 0.0001;
  if (!mesh.visible) return;
  mesh.position.lerpVectors(tail, head, 0.5);
  mesh.scale.y = length;
  mesh.quaternion.setFromUnitVectors(up, head.sub(tail).divideScalar(length));
}

function place(mesh: THREE.Mesh, at: ArrayLike<number>, i: number) {
  mesh.position.set(at[i], at[i + 1], at[i + 2]);
  mesh.quaternion.set(at[i + 3], at[i + 4], at[i + 5], at[i + 6]).normalize();
}
