/**
 * Draws a small still picture of every exercise for the library list, on the
 * processor: no browser, no graphics card, the same result on every machine.
 * Uses the app's own skinning code, so a preview is a real frame.
 */
import { existsSync, mkdirSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { PUBLIC_DIR, importTs, readBuffer, readJson } from "./common.mjs";

const SIZE = 176; // drawn; stored at half the size, which smooths the edges
export const PREVIEW = SIZE / 2;

/** Draws missing previews (all with `force`). Returns how many were drawn. */
export async function drawPreviews(force = false) {
  const dir = join(PUBLIC_DIR, "previews");
  mkdirSync(dir, { recursive: true });
  const ids = readJson(join(PUBLIC_DIR, "catalog.json")).map((e) => e.id).filter((id) => force || !existsSync(join(dir, `${id}.webp`)));
  if (!ids.length) return 0;
  const n = Math.min(ids.length, Math.max(1, Math.min(4, cpus().length - 2)));
  await Promise.all(
    Array.from({ length: n }, (_, k) => new Promise((ok, fail) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: ids.filter((_, i) => i % n === k) });
      w.on("error", fail);
      w.on("exit", (code) => (code ? fail(new Error(`Preview worker stopped with ${code}`)) : ok()));
    })),
  );
  return ids.length;
}

async function work(ids) {
  const { default: sharp } = await import("sharp");
  sharp.concurrency(1);
  const { readClip, Asset, equipmentOf } = await importTs("src/lib/exercise3d/player/asset.ts");
  const { Skin } = await importTs("src/lib/exercise3d/player/skin.ts");
  const { paintMuscles } = await importTs("src/lib/exercise3d/player/paint.ts");
  const { Quaternion, Vector3 } = await import("three");
  const catalog = new Map(readJson(join(PUBLIC_DIR, "catalog.json")).map((e) => [e.id, e]));
  const cache = new Map();
  const pair = (path) => {
    if (!cache.has(path)) cache.set(path, new Asset(readJson(join(PUBLIC_DIR, `${path}.json`)), readBuffer(join(PUBLIC_DIR, `${path}.bin`))));
    return cache.get(path);
  };
  const box = boxMesh();
  for (const id of ids) {
    const e = catalog.get(id);
    const clip = readClip(readBuffer(join(PUBLIC_DIR, `clips/${id}-male.bin`)));
    const h = clip.header;
    const skin = new Skin(clip, pair(`rigs/${h.rig}`));
    // The frame furthest from the starting position shows most about the movement.
    skin.pose(0);
    const start = skin.points.slice();
    let frame = 0, most = -1;
    for (let k = 1; k < 6; k++) {
      const f = Math.round((k * skin.frames) / 6);
      skin.pose(f);
      let far = 0;
      for (let i = 0; i < start.length; i += 30) far += Math.abs(skin.points[i] - start[i]) + Math.abs(skin.points[i + 1] - start[i + 1]) + Math.abs(skin.points[i + 2] - start[i + 2]);
      if (far > most) { most = far; frame = f; }
    }
    skin.pose(frame);
    const c = new Canvas(h.camera);
    const paint = paintMuscles(skin, e.muscles.map((m) => 0.8 * m.share));
    const body = [0xb6, 0xbc, 0xb4], hot = [0xe7, 0x66, 0x24];
    c.mesh(skin.points, skin.triangles, (a, b, d) => {
      const t = Math.min(1, (paint[a] + paint[b] + paint[d]) / 3 * 1.3);
      return body.map((v, i) => v + (hot[i] - v) * t);
    });
    const solid = (asset, place) => {
      const src = asset.floats("positions");
      const pts = new Float32Array(src.length);
      const v = new Vector3();
      const q = new Quaternion(place[3], place[4], place[5], place[6]).normalize();
      for (let i = 0; i < src.length; i += 3) {
        v.fromArray(src, i).applyQuaternion(q);
        pts[i] = v.x + place[0]; pts[i + 1] = v.y + place[1]; pts[i + 2] = v.z + place[2];
      }
      let at = 0;
      const idx = asset.array("indices", Uint16Array);
      asset.header.counts.forEach((n, g) => {
        const rgb = hex(asset.header.colors[g]);
        c.mesh(pts, idx.subarray(at, at + n), () => rgb);
        at += n;
      });
    };
    for (const name of equipmentOf(h)) pair(`equipment/${name}`);
    const still = [0, 0, 0, 0, 0, 0, 1];
    if (h.stationary) solid(pair(`equipment/${h.stationary}`), still);
    if (h.prop) {
      if (skin.propJoints.length) {
        for (const j of skin.propJoints) {
          const p = new Vector3(), q = new Quaternion();
          skin.hold(j, p, q);
          solid(pair(`equipment/${h.prop}`), [p.x, p.y, p.z, q.x, q.y, q.z, q.w]);
        }
      } else solid(pair(`equipment/${h.prop}`), [skin.bar.x, skin.bar.y, skin.bar.z, 0, 0, 0, 1]);
    }
    for (const p of h.pieces ?? []) solid(pair(`equipment/${p[0]}`), p.slice(1));
    (h.rigid ?? []).forEach((name, i) => solid(pair(`equipment/${name}`), [...skin.places.subarray(7 * i, 7 * i + 7)]));
    let moving = 0;
    for (const part of h.parts ?? []) {
      const ends = part.length === 4 ? skin.ends.subarray(6 * moving, 6 * moving++ + 6) : part.slice(4);
      c.mesh(box(part, ends), box.faces, () => hex(part[3]));
    }
    await sharp(c.pixels, { raw: { width: SIZE, height: SIZE, channels: 4 } }).resize(PREVIEW, PREVIEW).webp({ quality: 72, alphaQuality: 70 }).toFile(join(PUBLIC_DIR, `previews/${id}.webp`));
  }
  function boxMesh() {
    const unit = [];
    for (const y of [-0.5, 0.5]) for (let i = 0; i < 8; i++) unit.push([Math.cos((i * Math.PI) / 4) / 2, y, Math.sin((i * Math.PI) / 4) / 2]);
    const faces = [];
    for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; faces.push(i, j, i + 8, j, j + 8, i + 8); if (i > 1) faces.push(0, i - 1, i, 8, i + 7, i + 8); }
    const up = new Vector3(0, 1, 0);
    const f = ([, w, d], e) => {
      const a = new Vector3(e[0], e[1], e[2]), b = new Vector3(e[3], e[4], e[5]);
      const len = a.distanceTo(b), mid = a.clone().add(b).multiplyScalar(0.5);
      const q = new Quaternion().setFromUnitVectors(up, len ? b.sub(a).divideScalar(len) : up);
      const out = new Float32Array(48), v = new Vector3();
      unit.forEach(([x, y, z], i) => { v.set(x * w, y * len, z * d).applyQuaternion(q).add(mid); out.set([v.x, v.y, v.z], 3 * i); });
      return out;
    };
    f.faces = Uint16Array.from(faces);
    return f;
  }
}

const hex = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];

/** A tiny software renderer: orthographic, depth buffer, one light. */
class Canvas {
  constructor({ center, from, height, width }) {
    this.pixels = Buffer.alloc(SIZE * SIZE * 4);
    this.depth = new Float32Array(SIZE * SIZE).fill(-Infinity);
    const l = Math.hypot(...from);
    this.f = from.map((v) => v / l);
    const r = [this.f[2], 0, -this.f[0]];
    const rl = Math.hypot(...r) || 1;
    this.r = r.map((v) => v / rl);
    this.u = [this.f[1] * this.r[2] - this.f[2] * this.r[1], this.f[2] * this.r[0] - this.f[0] * this.r[2], this.f[0] * this.r[1] - this.f[1] * this.r[0]];
    this.c = center;
    this.s = SIZE / Math.max(height, width);
  }
  mesh(p, faces, colour) {
    const n = p.length / 3, q = new Float32Array(p.length);
    const dot = (a, i) => a[0] * (p[i] - this.c[0]) + a[1] * (p[i + 1] - this.c[1]) + a[2] * (p[i + 2] - this.c[2]);
    for (let i = 0; i < n; i++) {
      q[3 * i] = SIZE / 2 + dot(this.r, 3 * i) * this.s;
      q[3 * i + 1] = SIZE / 2 - dot(this.u, 3 * i) * this.s;
      q[3 * i + 2] = dot(this.f, 3 * i);
    }
    for (let t = 0; t < faces.length; t += 3) {
      const [a, b, c] = [3 * faces[t], 3 * faces[t + 1], 3 * faces[t + 2]];
      const area = (q[b] - q[a]) * (q[c + 1] - q[a + 1]) - (q[c] - q[a]) * (q[b + 1] - q[a + 1]);
      if (!area) continue;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz) || 1;
      const light = 0.42 + 0.3 * Math.abs((nx * this.f[0] + ny * this.f[1] + nz * this.f[2]) / nl) + 0.34 * Math.max(0, (ny + 0.4 * nx) / nl);
      const rgb = colour(faces[t], faces[t + 1], faces[t + 2]);
      const x0 = Math.max(0, Math.ceil(Math.min(q[a], q[b], q[c]) - 0.5)), x1 = Math.min(SIZE - 1, Math.floor(Math.max(q[a], q[b], q[c]) - 0.5));
      const y0 = Math.max(0, Math.ceil(Math.min(q[a + 1], q[b + 1], q[c + 1]) - 0.5)), y1 = Math.min(SIZE - 1, Math.floor(Math.max(q[a + 1], q[b + 1], q[c + 1]) - 0.5));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const wb = ((px - q[a]) * (q[c + 1] - q[a + 1]) - (q[c] - q[a]) * (py - q[a + 1])) / area;
        const wc = ((q[b] - q[a]) * (py - q[a + 1]) - (px - q[a]) * (q[b + 1] - q[a + 1])) / area;
        if (wb < 0 || wc < 0 || wb + wc > 1) continue;
        const z = q[a + 2] + wb * (q[b + 2] - q[a + 2]) + wc * (q[c + 2] - q[a + 2]);
        const k = y * SIZE + x;
        if (z <= this.depth[k]) continue;
        this.depth[k] = z;
        for (let i = 0; i < 3; i++) this.pixels[4 * k + i] = Math.min(255, rgb[i] * light);
        this.pixels[4 * k + 3] = 255;
      }
    }
  }
}

if (!isMainThread) {
  await work(workerData);
  parentPort.close();
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`${await drawPreviews(process.argv.includes("--force"))} previews drawn.`);
}
