/**
 * Plays one exercise at a time in a canvas, with one graphics context also
 * when two forms are compared side by side.
 *
 * Adapted from TalktoFit 3D Exercises v2.0.2 (commit bb23e63),
 * Copyright (c) 2026 Mustafa Cihat Aykaş, MIT License. See THIRD_PARTY_NOTICES.md.
 * EVOLV changes are listed in docs/3d-exercises/UPDATING_UPSTREAM.md.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { equipmentOf, Library, type Asset, type ClipHeader, type Loader, type Sex } from "./asset";
import { FOV, framed, viewFor, type CameraPreset, type Quality, type View as Place } from "./camera";
import { Clock } from "./clock";
import { Figure, GearShelf, type Paint } from "./figure";
import type { Weights } from "./skin";

export interface Mistake { id: string; region: string }
export interface MuscleInput { share: number; primary: boolean }
/** `one` shows one form at a time, `split` the mistake on the left and the good form on the right. */
export type Layout = "one" | "split";

export interface PlayerOptions {
  load: Loader;
  colors: Record<keyof Paint, string>;
  onFrame?: (frame: number, frames: number) => void;
  /** A click on the body: 1 is the first muscle, 0 is none. */
  onMuscle?: (muscle: number) => void;
  onEnd?: () => void;
  onContext?: (state: "lost" | "restored") => void;
}

const ease = (t: number) => t * t * (3 - 2 * t);
interface View { target: THREE.Vector3; from: THREE.Vector3; distance: number }
interface Loaded { clip: Asset<ClipHeader>; id: string; sex: Sex; make: () => Figure }

export class ExercisePlayer {
  readonly canvas: HTMLCanvasElement;
  readonly library: Library;
  readonly clock = new Clock();
  private readonly options: PlayerOptions;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
  private readonly controls: OrbitControls;
  private readonly size: ResizeObserver;
  private readonly colors: Paint;
  private readonly shelf = new GearShelf();
  private readonly skins = new Map<Sex, Promise<THREE.Texture>>();
  private readonly listeners = new AbortController();
  private loaded: Loaded | null = null;
  /** The figure for `weights`; in split layout the mistake. */
  private main: Figure | null = null;
  /** Split layout only: the good form. */
  private twin: Figure | null = null;
  private request: AbortController | null = null;
  private raf = 0;
  private last = 0;
  private weights: Weights = { good: 1 };
  private change: { from: Weights; to: string; time: number } | null = null;
  private move: { from: View; to: View; time: number } | null = null;
  private home: View | null = null;
  private preset: CameraPreset = "auto";
  private muscles: MuscleInput[] = [];
  private muscle = 0;
  private mistake: Mistake | null = null;
  private wrong = false;
  private layoutMode: Layout = "one";
  private highlighted = true;
  private gear = true;
  private active = true;
  private dead = false;
  private quality: Quality = "auto";
  private ratio = 1;
  /** Milliseconds between frames at least; 0 draws on every screen refresh. */
  private frameEvery = 0;
  private slow = { frames: 0, time: 0 };
  reducedMotion = false;

  constructor(canvas: HTMLCanvasElement, options: PlayerOptions) {
    this.canvas = canvas;
    this.options = options;
    this.library = new Library(options.load);
    const c = options.colors;
    this.colors = { primary: new THREE.Color(c.primary), secondary: new THREE.Color(c.secondary), wrong: new THREE.Color(c.wrong), right: new THREE.Color(c.right) };
    // Throws without WebGL 2; the viewer then shows the written guide.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    this.setQuality("auto");
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c3cf, 1.5));
    for (const [strength, x, y, z] of [[2.1, -2.5, 5, 3.5], [0.9, 2, 2, -3], [0.5, 1, 0, 2]]) {
      const light = new THREE.DirectionalLight(0xffffff, strength);
      light.position.set(x, y, z);
      this.scene.add(light);
    }
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.autoRotateSpeed = 1.5;
    // Never from below the floor, never exactly from above (the view would flip).
    this.controls.minPolarAngle = 0.05;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.addEventListener("start", () => (this.move = null));
    this.controls.addEventListener("change", () => this.wake());
    this.size = new ResizeObserver(() => this.resize());
    this.size.observe(canvas);
    const on = { signal: this.listeners.signal };
    let down = [0, 0];
    canvas.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]), on);
    canvas.addEventListener("pointerup", (e) => { if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.pick(e); }, on);
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.stop(); options.onContext?.("lost"); }, on);
    canvas.addEventListener("webglcontextrestored", () => { options.onContext?.("restored"); this.repaint(); this.wake(); }, on);
    document.addEventListener("visibilitychange", () => (document.hidden ? this.stop() : this.wake()), on);
  }

  get frames() { return this.clock.frames; }
  get frame() { return Math.floor(this.clock.frame); }
  get playing() { return this.clock.running; }
  /** What is on the graphics card, for the leak checks. */
  get memory() { return { ...this.renderer.info.memory }; }

  /**
   * Shows an exercise. With `keep` (the same exercise on the other body) the
   * position in the movement, camera, chosen muscle and form stay as they are.
   * Resolves to false when a later call replaced this one.
   */
  async load(id: string, sex: Sex, muscles: MuscleInput[], keep = false): Promise<boolean> {
    this.request?.abort();
    const request = (this.request = new AbortController());
    const { signal } = request;
    const wait = <T,>(p: Promise<T>) => new Promise<T>((ok, fail) => {
      signal.addEventListener("abort", () => fail(new DOMException("Aborted", "AbortError")), { once: true });
      p.then(ok, fail);
    });
    const clip = await this.library.clip(id, sex, signal);
    const names = equipmentOf(clip.header);
    const [rig, texture, ...assets] = await wait(Promise.all([this.library.rig(clip.header.rig), this.texture(sex), ...names.map((n) => this.library.equipment(n))] as const));
    if (signal.aborted || this.dead) return false;
    const gear = new Map(names.map((n, i) => [n, assets[i] as Asset]));
    const make = () => new Figure(clip, rig, gear, this.shelf, texture);
    const figure = make(); // Throws on damaged data, before anything on screen is taken away.
    const part = this.frames ? this.clock.frame / this.frames : 0;
    this.clear();
    this.shelf.keep(new Set(names));
    this.library.release(new Set(names));
    this.loaded = { clip, id, sex, make };
    this.main = figure;
    this.scene.add(figure.group);
    this.muscles = muscles;
    this.clock.frames = figure.skin.frames;
    this.clock.fps = clip.header.fps;
    this.last = 0;
    if (keep) {
      this.clock.frame = part * this.frames;
      this.home = this.view(viewFor(this.preset, clip.header.camera, clip.header.bounds, this.aspect));
      this.limitZoom();
    } else {
      this.clock.frame = 0;
      this.weights = { good: 1 };
      this.change = this.move = this.mistake = null;
      this.wrong = false;
      this.muscle = 0;
      this.home = this.view(viewFor(this.preset, clip.header.camera, clip.header.bounds, this.aspect));
      this.look(this.home);
    }
    this.arrange();
    this.wake();
    return true;
  }

  play() { this.clock.play(); this.wake(); }
  pause() { this.clock.running = false; this.wake(); }
  restart() { this.clock.frame = 0; this.clock.running = true; this.draw(); this.wake(); }
  seek(frame: number) { this.clock.seek(frame); this.draw(); this.wake(); }

  set speed(v: number) { this.clock.speed = v; }
  set loop(v: boolean) { this.clock.loop = v; }

  /** Show one muscle, or all of them with 0. */
  select(muscle: number) { this.muscle = muscle; this.repaint(); this.wake(); }
  highlight(on: boolean) { this.highlighted = on; this.repaint(); this.wake(); }

  showEquipment(on: boolean) {
    this.gear = on;
    if (this.main) this.main.showGear = on;
    if (this.twin) this.twin.showGear = on;
    this.wake();
  }

  /** Move to a mistake and mark its place. `wrong` picks the mistake or the good form. */
  compare(mistake: Mistake | null, wrong = true, layout: Layout = "one") {
    if (!this.loaded) return;
    const place = mistake?.id !== this.mistake?.id;
    const relayout = layout !== this.layoutMode;
    this.mistake = mistake;
    this.wrong = Boolean(mistake) && (wrong || layout === "split");
    this.layoutMode = mistake ? layout : "one";
    const to = this.wrong ? mistake!.id : "good";
    if (this.reducedMotion || relayout) {
      this.change = null;
      this.weights = { [to]: 1 };
    } else if (this.weights[to] !== 1) this.change = { from: { ...this.weights }, to, time: 0 };
    else this.change = null;
    this.arrange();
    if (place || relayout) {
      const v = this.wanted();
      if (v) this.go(v);
    }
    this.wake();
  }

  setCamera(preset: CameraPreset) {
    this.preset = preset;
    if (!this.loaded) return;
    const h = this.loaded.clip.header;
    this.home = this.view(viewFor(preset, h.camera, h.bounds, this.aspect));
    this.go(this.home);
    this.wake();
  }

  resetCamera() { const v = this.wanted(); if (v) this.go(v); this.wake(); }

  zoom(factor: number) {
    const at = this.current();
    this.go({ ...at, distance: THREE.MathUtils.clamp(at.distance / factor, this.controls.minDistance, this.controls.maxDistance) });
    this.wake();
  }

  /** Turns the camera around the body, in degrees. For the keyboard. */
  orbit(yaw: number, pitch: number) {
    const at = this.current();
    const s = new THREE.Spherical().setFromVector3(at.from);
    s.theta += THREE.MathUtils.degToRad(yaw);
    s.phi = THREE.MathUtils.clamp(s.phi + THREE.MathUtils.degToRad(pitch), this.controls.minPolarAngle, this.controls.maxPolarAngle);
    this.move = null;
    this.look({ ...at, from: new THREE.Vector3().setFromSpherical(s) });
    this.wake();
  }

  set autoRotate(on: boolean) { this.controls.autoRotate = on; this.wake(); }

  /** `page`: vertical swipes scroll the page. `all`: every drag turns the body (full screen). */
  set touch(mode: "page" | "all") { this.canvas.style.touchAction = mode === "page" ? "pan-y" : "none"; }

  setQuality(q: Quality) {
    this.quality = q;
    this.frameEvery = q === "low" ? 1000 / 30 : 0;
    this.slow = { frames: 0, time: 0 };
    this.setRatio(Math.min(q === "low" ? 1 : 2, devicePixelRatio || 1));
  }

  setColors(c: PlayerOptions["colors"]) {
    for (const k of Object.keys(c) as (keyof Paint)[]) this.colors[k].set(c[k]);
    this.repaint();
    this.wake();
  }

  /** Off while the viewer is scrolled out of view: nothing is posed or drawn. */
  setActive(on: boolean) {
    this.active = on;
    if (on) this.wake();
    else this.stop();
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.request?.abort();
    this.stop();
    this.listeners.abort();
    this.size.disconnect();
    this.controls.dispose();
    this.clear();
    this.shelf.keep(new Set());
    this.library.release(new Set());
    for (const skin of this.skins.values()) void skin.then((t) => { t.dispose(); (t.image as ImageBitmap | undefined)?.close?.(); }, () => {});
    this.renderer.dispose();
    // Browsers allow only a few graphics contexts; give this one back now rather than at garbage collection.
    this.renderer.forceContextLoss();
  }

  /* ---------------------------------------------------------- inside */

  private get aspect() { return this.layoutMode === "split" ? this.camera.aspect : this.fullAspect; }
  private get fullAspect() { return (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1); }

  private clear() {
    this.main?.dispose();
    this.twin?.dispose();
    this.main = this.twin = null;
    this.loaded = null;
  }

  /** Makes or removes the second figure, and paints both. */
  private arrange() {
    const split = this.layoutMode === "split" && !!this.mistake;
    if (split && !this.twin && this.loaded) {
      this.twin = this.loaded.make();
      this.scene.add(this.twin.group);
    } else if (!split && this.twin) {
      this.twin.dispose();
      this.twin = null;
    }
    this.camera.aspect = split ? this.fullAspect / 2 : this.fullAspect;
    this.camera.updateProjectionMatrix();
    this.showEquipment(this.gear);
    // Posed first: the place of a mistake is measured along the skin of the current pose.
    this.draw();
    this.repaint();
  }

  private wanted(): View | null {
    if (!this.loaded) return null;
    const h = this.loaded.clip.header;
    const guide = this.mistake && h.guides?.[this.mistake.id];
    return guide ? this.view(framed(guide, this.aspect)) : (this.home = this.view(viewFor(this.preset, h.camera, h.bounds, this.aspect)));
  }

  private texture(sex: Sex) {
    let skin = this.skins.get(sex);
    if (!skin) {
      skin = this.library.skin(sex).then((bytes) => createImageBitmap(new Blob([bytes], { type: "image/jpeg" }))).then((image) => {
        const t = new THREE.Texture(image);
        t.colorSpace = THREE.SRGBColorSpace;
        // The rigs count v from the top of the picture.
        t.flipY = false;
        t.anisotropy = 4;
        t.needsUpdate = true;
        if (this.dead) { t.dispose(); image.close(); }
        return t;
      });
      skin.catch(() => this.skins.delete(sex));
      this.skins.set(sex, skin);
    }
    return skin;
  }

  private repaint() {
    for (const figure of [this.main, this.twin]) {
      if (!figure || !this.loaded) continue;
      const radius = this.mistake && this.loaded.clip.header.guides?.[this.mistake.id]?.radius;
      if (this.mistake && radius && figure.paintSpot(this.colors, this.mistake.region, radius, this.wrong && figure === this.main)) continue;
      const level = (primary: boolean) => this.muscles.map((m) => (this.highlighted && m.primary === primary ? 0.8 * m.share : 0));
      figure.paintMuscles(this.colors, level(true), level(false), this.muscle);
    }
  }

  private draw() {
    if (!this.main) return;
    this.main.pose(this.clock.frame, this.weights);
    this.twin?.pose(this.clock.frame, { good: 1 });
    this.options.onFrame?.(this.frame, this.frames);
  }

  private render() {
    const { renderer, camera, scene, main, twin } = this;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!twin || !main) {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, w, h);
      renderer.render(scene, camera);
      return;
    }
    renderer.setScissorTest(true);
    [main, twin].forEach((figure, i) => {
      main.group.visible = figure === main;
      twin.group.visible = figure === twin;
      renderer.setViewport((i * w) / 2, 0, w / 2, h);
      renderer.setScissor((i * w) / 2, 0, w / 2, h);
      renderer.render(scene, camera);
    });
    main.group.visible = twin.group.visible = true;
  }

  private stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0;
  }

  private wake() {
    if (this.dead || !this.active || document.hidden) return;
    this.raf ||= requestAnimationFrame((time) => this.tick(time));
  }

  private tick(time: number) {
    this.raf = 0;
    if (this.last && time - this.last < this.frameEvery - 4) { this.wake(); return; }
    const gap = this.last ? time - this.last : 0;
    // A tab in the background must not jump ahead when it comes back.
    const dt = Math.min(1 / 12, gap / 1000);
    this.last = time;
    if (this.loaded && this.main) {
      let stale = false;
      if (this.change) {
        const change = this.change;
        change.time += dt;
        const t = Math.min(1, change.time / 0.6);
        this.weights = Object.fromEntries(Object.entries(change.from).map(([k, w]) => [k, w * (1 - ease(t))]));
        this.weights[change.to] = (this.weights[change.to] ?? 0) + ease(t);
        if (t === 1) { this.weights = { [change.to]: 1 }; this.change = null; }
        stale = true;
      }
      if (this.move) {
        const move = this.move;
        move.time += dt;
        const t = ease(Math.min(1, move.time / 0.44));
        this.look({
          target: move.from.target.clone().lerp(move.to.target, t),
          from: turn(move.from.from, move.to.from, t),
          distance: move.from.distance + (move.to.distance - move.from.distance) * t,
        });
        if (t === 1) this.move = null;
      }
      if (this.playing) {
        const ended = this.clock.advance(dt, this.main.skin.rushes ? (this.weights.tempo ?? 0) : 0);
        stale = true;
        if (ended) { this.draw(); this.options.onEnd?.(); }
      }
      if (stale) this.draw();
      if (this.controls.autoRotate && !this.mistake && !this.move && !this.reducedMotion) this.controls.update(dt);
    }
    this.render();
    if (this.playing && this.loaded) this.adapt(gap);
    if (this.loaded && (this.playing || this.change || this.move || (this.controls.autoRotate && !this.mistake && !this.reducedMotion))) this.wake();
    else this.last = 0;
  }

  /** Automatic quality: a device that cannot keep up gets fewer pixels first, then fewer frames. */
  private adapt(gap: number) {
    // A gap of a second is a sleeping tab, not a slow device.
    if (this.quality !== "auto" || !gap || gap > 1000) return;
    const s = this.slow;
    s.frames++;
    s.time += gap;
    if (s.frames < 45 && s.time < 1500) return;
    const average = s.time / s.frames;
    this.slow = { frames: 0, time: 0 };
    if (average < 26) return;
    // Straight to the bottom when it is hopeless, for example without a graphics card.
    if (average > 80) { this.frameEvery = 1000 / 30; this.setRatio(Math.min(this.ratio, 0.75)); }
    else if (this.ratio > 1) this.setRatio(this.ratio > 1.5 ? 1.5 : 1);
    else this.frameEvery = 1000 / 30;
  }

  private setRatio(r: number) {
    this.ratio = r;
    this.renderer.setPixelRatio(r);
    this.wake();
  }

  private view(p: Place): View {
    return { target: new THREE.Vector3(...p.target), from: new THREE.Vector3(...p.from), distance: p.distance };
  }

  private current(): View {
    const from = this.camera.position.clone().sub(this.controls.target);
    const distance = from.length() || 1;
    return this.move?.to ?? { target: this.controls.target.clone(), from: from.divideScalar(distance), distance };
  }

  private limitZoom() {
    if (!this.home) return;
    this.controls.minDistance = this.home.distance * 0.12;
    this.controls.maxDistance = this.home.distance * 2;
  }

  private look({ target, from, distance }: View) {
    this.limitZoom();
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(from, distance);
    this.camera.lookAt(target);
  }

  private go(to: View) {
    if (this.reducedMotion) { this.move = null; return this.look(to); }
    const from = this.camera.position.clone().sub(this.controls.target);
    const distance = from.length();
    this.move = { from: { target: this.controls.target.clone(), from: from.normalize(), distance }, to, time: 0 };
  }

  private resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight || this.dead) return;
    const before = this.home;
    const at = this.current();
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.camera.aspect = this.twin ? this.fullAspect / 2 : this.fullAspect;
    this.camera.updateProjectionMatrix();
    if (this.loaded) {
      this.move = null;
      const to = this.wanted()!;
      // Turning the phone or going full screen keeps the direction and zoom the user chose.
      this.look(before && !this.mistake ? { ...at, distance: (at.distance / before.distance) * to.distance } : to);
    }
    this.render();
    this.wake();
  }

  private pick(event: PointerEvent) {
    if (!this.main || !this.options.onMuscle || this.mistake || !this.highlighted) return;
    const box = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
    const { points, triangles, clip } = this.main.skin;
    const [a, b, c, hit] = [0, 0, 0, 0].map(() => new THREE.Vector3());
    let nearest = Infinity, muscle = 0, start = 0;
    clip.header.counts.forEach((size, group) => {
      for (let i = start; i < start + size; i += 3) {
        a.fromArray(points, 3 * triangles[i]);
        b.fromArray(points, 3 * triangles[i + 1]);
        c.fromArray(points, 3 * triangles[i + 2]);
        if (!ray.ray.intersectTriangle(a, b, c, false, hit)) continue;
        const distance = hit.distanceTo(ray.ray.origin);
        if (distance < nearest) { nearest = distance; muscle = group; }
      }
      start += size;
    });
    this.options.onMuscle(muscle);
  }
}

/** Swings the camera around the body. A straight line from front to back would pass through it. */
function turn(a: THREE.Vector3, b: THREE.Vector3, t: number) {
  const from = new THREE.Spherical().setFromVector3(a);
  const to = new THREE.Spherical().setFromVector3(b);
  const by = Math.atan2(Math.sin(to.theta - from.theta), Math.cos(to.theta - from.theta));
  return new THREE.Vector3().setFromSpherical(new THREE.Spherical(1, from.phi + (to.phi - from.phi) * t, from.theta + by * t));
}
