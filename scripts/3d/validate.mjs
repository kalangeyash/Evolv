#!/usr/bin/env node
/**
 * Plays every 3D exercise, for both bodies, in the correct form and in every
 * mistake, with the app's own player code. Existence of a file proves
 * nothing, so this checks what comes out of it.
 *
 *   pnpm 3d:validate             everything
 *   pnpm 3d:validate squat       only ids that contain "squat"
 *
 * Exits with 1 and lists the problems when anything is wrong.
 */
import { availableParallelism } from "node:os";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { DATA_DIR, LOCK_FILE, PUBLIC_DIR, importTs, readBuffer, readJson, requireAssets, sha256, walk } from "./common.mjs";

if (isMainThread) await main();
else await work();

async function main() {
  requireAssets();
  const started = Date.now();
  const only = process.argv[2];
  const catalog = readJson(join(DATA_DIR, "catalog.json"));
  const lock = readJson(LOCK_FILE);
  const problems = [];
  const bad = (x) => problems.push(x);

  /* Files: complete, unchanged, and the ones the app was built for. */
  const manifest = readFileSync(join(PUBLIC_DIR, "manifest.json"));
  if (sha256(manifest) !== catalog.manifestSha256) bad("manifest.json is not the one the catalog was generated for (run pnpm 3d:generate)");
  const onDisk = new Set(walk(PUBLIC_DIR));
  for (const [f, [size, hash]] of Object.entries(lock.files)) {
    if (!onDisk.has(f)) { bad(`${f}: missing`); continue; }
    const b = readFileSync(join(PUBLIC_DIR, f));
    if (b.length !== size || sha256(b) !== hash) bad(`${f}: damaged`);
  }

  /* Mapping: every reference leads to an exercise, and every exercise can be found. */
  const { EXERCISE_LIBRARY, exerciseById } = await importTs("src/lib/training/library.ts");
  const ids = new Set(catalog.exercises.map((e) => e.id));
  if (ids.size !== catalog.exercises.length) bad("the catalog lists an exercise twice");
  for (const [g, m] of Object.entries(catalog.guides)) {
    if (!exerciseById(g)) bad(`mapping: EVOLV has no exercise "${g}"`);
    for (const id of [m.animation, ...Object.values(m.variants ?? {})]) if (!ids.has(id)) bad(`mapping: ${g} points to "${id}"`);
  }
  for (const [name, id] of Object.entries(catalog.names)) if (id && !ids.has(id)) bad(`mapping: the name "${name}" points to "${id}"`);
  const unmapped = EXERCISE_LIBRARY.filter((e) => !catalog.guides[e.id]).map((e) => e.id);
  const reachable = new Set(Object.values(catalog.names));
  for (const id of ids) if (!reachable.has(id)) bad(`${id}: no name leads to it`);
  if (new Set(catalog.exercises.map((e) => e.name)).size !== ids.size) bad("two exercises share a name");
  for (const e of catalog.exercises) {
    if (!existsSync(join(PUBLIC_DIR, "previews", `${e.id}.webp`))) bad(`${e.id}: no preview`);
    if (!e.equipment.length || !e.movement || !e.muscles.length) bad(`${e.id}: incomplete metadata`);
    if (e.muscles.some((m) => !(m.share > 0 && m.share <= 1))) bad(`${e.id}: muscle share out of range`);
    for (const m of e.mistakes) if (!m.label) bad(`${e.id}: mistake ${m.id} has no label`);
  }

  /* Playback, split over a few workers. */
  const list = [...ids].filter((id) => !only || id.includes(only));
  const n = Math.max(1, Math.min(4, availableParallelism() - 2));
  const totals = { clips: 0, poses: 0, mistakes: 0 };
  await Promise.all(Array.from({ length: n }, (_, i) => new Promise((ok, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: list.filter((_, k) => k % n === i) });
    w.on("message", (m) => { problems.push(...m.problems); for (const k of Object.keys(totals)) totals[k] += m.totals[k]; });
    w.on("error", fail);
    w.on("exit", (code) => (code ? fail(new Error(`worker ended with ${code}`)) : ok()));
  })));

  if (problems.length) {
    console.error(problems.slice(0, 100).join("\n"));
    console.error(`\n${problems.length} problems.`);
    process.exit(1);
  }
  console.log(`${Object.keys(lock.files).length} files match their hashes.`);
  console.log(`${list.length} exercises: ${totals.clips} clips and ${totals.mistakes} mistakes played (${totals.poses} poses), no problems.`);
  console.log(`Mapping: ${Object.keys(catalog.guides).length} of ${EXERCISE_LIBRARY.length} EVOLV exercises; without a demonstration: ${unmapped.join(", ") || "none"}.`);
  console.log(`${((Date.now() - started) / 1000).toFixed(1)} s`);
}

async function work() {
  const { readClip, equipmentOf, Library } = await importTs("src/lib/exercise3d/player/asset.ts");
  const { Skin } = await importTs("src/lib/exercise3d/player/skin.ts");
  const { paintMuscles, paintSpot } = await importTs("src/lib/exercise3d/player/paint.ts");
  const catalog = readJson(join(DATA_DIR, "catalog.json"));
  const byId = new Map(catalog.exercises.map((e) => [e.id, e]));
  const library = new Library(async (p) => readBuffer(join(PUBLIC_DIR, p)));
  const rigHash = new Map();
  const problems = [];
  const totals = { clips: 0, poses: 0, mistakes: 0 };
  for (const id of workerData) for (const body of ["male", "female"]) {
    const e = byId.get(id);
    try {
      const clip = readClip(readBuffer(join(PUBLIC_DIR, `clips/${id}-${body}.bin`)));
      const h = clip.header;
      const need = (ok, what) => { if (!ok) throw new Error(what); };
      need(h.rig === e[body].rig, `uses rig ${h.rig}, the catalog says ${e[body].rig}`);
      if (!rigHash.has(h.rig)) rigHash.set(h.rig, sha256(readFileSync(join(PUBLIC_DIR, `rigs/${h.rig}.bin`))));
      need(rigHash.get(h.rig) === h.rigHash, "was made for another rig");
      // Section 0 is the plain body. A muscle upstream lists twice has an empty section at the end.
      need(h.counts.length > e.muscles.length && h.counts.slice(e.muscles.length + 1).every((c) => c === 0), "has other muscles than the catalog");
      const gear = equipmentOf(h);
      need(gear.length === e[body].gear.length && gear.every((g) => e[body].gear.includes(g)), "needs other equipment than the catalog says");
      for (const g of gear) {
        const p = (await library.equipment(g)).floats("positions");
        need(p.length > 0 && p.length % 3 === 0 && p.every(Number.isFinite), `equipment ${g} has no usable shape`);
      }
      const skin = new Skin(clip, await library.rig(h.rig));
      need(skin.frames === e.frames && h.fps === e.fps, "has another length than the catalog");
      need([...h.camera.center, ...h.camera.from, h.camera.height].every(Number.isFinite), "has no camera");

      const frames = Array.from({ length: 6 }, (_, i) => Math.floor((i * skin.frames) / 6));
      const play = (mode) => frames.map((f) => {
        skin.pose(f, { [mode]: 1 });
        totals.poses++;
        // Finite, and within a room around the origin: a broken joint sends vertices far away.
        need(skin.points.every((v) => Math.abs(v) < 6) && skin.normals.every(Number.isFinite), `falls apart in "${mode}" at frame ${f}`);
        return skin.points.slice();
      });
      const apart = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i])); return d; };
      const good = play("good");
      // Something has to move: the body, or the equipment it holds. Holds such as planks are allowed to be nearly still.
      need(Math.max(...good.map((p) => apart(p, good[0]))) > 0.0005, "does not move");
      need(paintMuscles(skin, e.muscles.map((m) => m.share)).some((v) => v > 0), "highlights no muscle");
      for (let m = 1; m <= e.muscles.length; m++) need(paintMuscles(skin, e.muscles.map(() => 1), m).some((v) => v > 0), `cannot highlight ${e.muscles[m - 1].name}`);
      for (const { id: mistake, region } of e.mistakes) {
        need(skin.modes.includes(mistake), `cannot show ${mistake}`);
        const guide = h.guides?.[mistake];
        need(guide, `has no camera for ${mistake}`);
        const wrong = play(mistake);
        // "tempo" is the same movement at another speed; every other mistake must look different.
        if (mistake !== "tempo") need(Math.max(...wrong.map((p, i) => apart(p, good[i]))) > 0.002, `shows no difference in ${mistake}`);
        if (guide.radius) {
          skin.pose(frames[3], { [mistake]: 1 });
          const spot = paintSpot(skin, region, guide.radius);
          need(!spot || spot.some((v) => v > 0), `marks nothing for ${mistake}`);
        }
        totals.mistakes++;
      }
      totals.clips++;
    } catch (error) {
      problems.push(`${id} (${body}): ${error.message}`);
    }
    library.release(new Set());
  }
  parentPort.postMessage({ problems, totals });
}
