import { beforeEach, describe, expect, it } from "vitest";
import { addRecent, MAX_RECENT, parsePersonal, personalKey, toggleFavorite } from "./personal";
import { bytesFor, exercise3d, filesFor, gearFromText, groupFor, guideNamed, loadCatalog, matchesQuery, muscleRoles, resolveGuide, resolveName, variantsOf, type Catalog3D } from "./catalog";
import { fitted, viewFor } from "./player/camera";
import { Clock } from "./player/clock";
import { Asset, Library, readClip } from "./player/asset";
import { EXERCISE_LIBRARY, exerciseById } from "@/lib/training/library";
import { planWorkouts } from "@/lib/training/planner";
import { addToLiveDraft } from "@/lib/training/live-draft";
import { draftKey, reduce, restoreDraft, serializeDraft } from "@/lib/training/live";
import { accountKeys } from "@/lib/offline/local-data";
import { DEFAULT_EXERCISES } from "@/lib/db/seed";
import { normalizeText } from "@/lib/nutrition/search";
import { cleanPrefs, DEFAULT_PREFS, useExercise3D } from "@/stores/exercise3d-store";

const c: Catalog3D = await loadCatalog();
const demo = (name: string, equipment?: string) => resolveName(c, name, equipment)?.exercise.id ?? null;

describe("mapping", () => {
  // The distinctions that must never blur: one name, one movement.
  it.each([
    ["Bench press", "barbell-bench-press"], ["Dumbbell bench press", "dumbbell-bench-press"], ["Incline bench press", "barbell-incline-bench-press"],
    ["Incline dumbbell press", "dumbbell-incline-bench-press"], ["Front squat", "front-squat"], ["Hammer curl", "dumbbell-hammer-curl"],
    ["Wide grip pulldown", "wide-grip-lat-pulldown"], ["Close grip pulldown", "narrow-pulldown"], ["Close-grip bench press", "barbell-close-grip-bench-press"], ["Sumo deadlift", "sumo-deadlift"],
  ])("%s shows %s", (name, id) => expect(demo(name)).toBe(id));

  it("keeps related movements apart", () => {
    for (const [a, b] of [["Deadlift", "Romanian deadlift"], ["Front squat", "Back squat"], ["Hammer curl", "Dumbbell curl"], ["Bench press", "Incline bench press"], ["Wide grip pulldown", "Close grip pulldown"], ["Landmine press", "Two-Arm Landmine Press"]]) {
      expect(demo(a), a).not.toBeNull();
      expect(demo(b), b).not.toBeNull();
      expect(demo(a)).not.toBe(demo(b));
    }
  });

  it("never guesses from a typo, a partial name or an unknown name", () => {
    for (const n of ["bnch press", "bench pres", "press", "my own machine thing", "", "   ", "constructor", "__proto__"]) expect(demo(n), n).toBeNull();
  });

  it("ignores case, punctuation and spacing only", () => {
    expect(demo("  BENCH-press ")).toBe("barbell-bench-press");
  });

  it("shows nothing for exercises reviewed as having no matching animation", () => {
    for (const n of ["Resistance band row", "Band row", "Close-grip push-up", "Brisk walk"]) expect(demo(n), n).toBeNull();
  });

  it("gives written instructions only for exactly that exercise", () => {
    expect(guideNamed("Flat bench")?.id).toBe("bench-press");
    for (const n of ["Front squat", "Bnch press", "", "Wide-Grip Pull-Up"]) expect(guideNamed(n), n).toBeNull();
  });

  it("does not show equipment that contradicts what the user recorded", () => {
    expect(demo("Bench press", "Barbell")).toBe("barbell-bench-press");
    expect(demo("Bench press", "Dumbbells")).toBe("dumbbell-bench-press");
    expect(demo("Front squat", "Cable")).toBeNull();
    expect(gearFromText("Barbell or dumbbells")).toBeNull();
  });

  it("covers every library exercise with a decision, and points only at real animations", () => {
    for (const g of EXERCISE_LIBRARY) {
      const r = resolveGuide(c, g.id);
      if (r) expect(r.guide?.id).toBe(g.id);
      for (const v of variantsOf(c, g.id).slice(1)) expect(g.equipment).toContain(v.gear);
      // The guide's own name leads to the same animation, or to none.
      expect(demo(g.name), g.name).toBe(r?.exercise.id ?? null);
    }
    expect(Object.keys(c.guides)).toHaveLength(46);
  });

  it("has a demonstration for every exercise a new account starts with", () => {
    for (const e of DEFAULT_EXERCISES) expect(demo(e.name, e.equipment ?? undefined), e.name).not.toBeNull();
  });

  it("has unique ids and names, and every exercise can be opened by its name", () => {
    expect(c.exercises).toHaveLength(680);
    expect(new Set(c.exercises.map((e) => e.id)).size).toBe(680);
    expect(new Set(c.exercises.map((e) => normalizeText(e.name))).size).toBe(680);
    for (const e of c.exercises) expect(demo(e.name), e.name).toBe(e.id);
  });

  it("does not change what the planner can choose", () => {
    const library = new Set(EXERCISE_LIBRARY.map((e) => e.id));
    const plan = planWorkouts({ experience: "intermediate", daysPerWeek: 4, sessionMinutes: 60, equipment: ["barbell", "dumbbells", "machines", "cables"], focus: "hypertrophy", limitations: [] } as Parameters<typeof planWorkouts>[0]);
    const ids = plan.days.flatMap((d) => d.exercises.map((e) => e.exerciseId));
    expect(ids.length).toBeGreaterThan(8);
    for (const id of ids) expect(library.has(id)).toBe(true);
  });
});

describe("catalog", () => {
  const bench = exercise3d(c, "barbell-bench-press")!;

  it("lists each muscle once and gives it a role", () => {
    for (const e of c.exercises) {
      expect(new Set(e.muscles.map((m) => m.name)).size, e.id).toBe(e.muscles.length);
      const guide = c.guideOf[e.id] ? exerciseById(c.guideOf[e.id]) : null;
      expect(muscleRoles(e, guide), e.id).toContain("primary");
      expect(groupFor(e)).toBeTruthy();
    }
    // EVOLV's own classification wins over the illustrative shares.
    const roles = Object.fromEntries(muscleRoles(bench, exerciseById("bench-press")).map((r, i) => [bench.muscles[i].name, r]));
    expect(roles).toMatchObject({ Chest: "primary", Triceps: "secondary" });
  });

  it("names every file of an exercise and counts shared ones once", () => {
    const files = filesFor(c, bench, "male");
    expect(files).toContain("clips/barbell-bench-press-male.bin");
    expect(files).toContain("skins/male.jpg");
    expect(files.filter((f) => f.startsWith("rigs/"))).toHaveLength(2);
    const other = c.exercises.find((e) => e.id !== bench.id && e.male.rig === bench.male.rig)!;
    expect(bytesFor(c, [bench, other], ["male"])).toBeLessThan(bytesFor(c, [bench], ["male"]) + bytesFor(c, [other], ["male"]));
    expect(bytesFor(c, [bench, bench], ["male"])).toBe(bytesFor(c, [bench], ["male"]) + bench.male.bytes);
  });

  it("finds exercises by name, alias, muscle and equipment", () => {
    const g = exerciseById("bench-press")!;
    for (const q of ["bench", "flat bench", "chest", "barbell", "press bench"]) expect(matchesQuery(bench, g, q), q).toBe(true);
    expect(matchesQuery(bench, g, "squat")).toBe(false);
  });
});

describe("playback", () => {
  it("runs at the chosen speed, loops, and stops at the end without a loop", () => {
    const k = new Clock();
    k.frames = 60; k.fps = 30;
    k.advance(1); expect(k.frame).toBe(30);
    k.speed = 0.5; k.advance(1); expect(k.frame).toBe(45);
    k.speed = 2; k.advance(0.5); expect(k.frame).toBe(15);
    k.loop = false; expect(k.advance(5)).toBe(true);
    expect(k.frame).toBe(59); expect(k.running).toBe(false);
    k.play(); expect(k.frame).toBe(0);
  });
  it("steps over both ends and ignores time while paused", () => {
    const k = new Clock();
    k.frames = 10; k.running = false;
    k.seek(-1); expect(k.frame).toBe(9);
    k.seek(10); expect(k.frame).toBe(0);
    k.advance(1); expect(k.frame).toBe(0);
  });
  it("keeps the whole space in view from every side and in every shape of window", () => {
    const bounds: Parameters<typeof fitted>[0] = [[-1, 0, -0.5], [1.2, 1.9, 0.7]];
    for (const preset of ["front", "back", "left", "right", "three-quarter"] as const) for (const aspect of [0.45, 1, 2.2]) {
      const v = viewFor(preset, { center: [0, 1, 0], from: [0, 0, 1], height: 2, width: 2 }, bounds, aspect);
      const reach = Math.tan((3 * Math.PI) / 180);
      // Rough outer bound: the box's tallest side must fit the view's height.
      expect(2 * v.distance * reach).toBeGreaterThan(1.9);
      expect(2 * v.distance * reach * aspect).toBeGreaterThan(preset === "left" || preset === "right" ? 1.2 : 2.2);
      expect(Math.hypot(...v.from)).toBeCloseTo(1);
    }
  });
});

describe("damaged files", () => {
  it("refuses anything that is not a whole clip", () => {
    expect(() => readClip(new ArrayBuffer(4))).toThrow();
    expect(() => readClip(new TextEncoder().encode("<!doctype html><html>not found</html>").buffer as ArrayBuffer)).toThrow();
    const cut = new ArrayBuffer(32);
    new DataView(cut).setUint32(0, 0x54544631);
    new DataView(cut).setUint32(4, 4096, true);
    expect(() => readClip(cut)).toThrow();
    expect(() => new Asset({ layout: { a: [0, 64] }, counts: [], colors: [] }, new ArrayBuffer(8)).floats("a")).toThrow(/Damaged/);
    expect(() => new Asset({ layout: {}, counts: [], colors: [] }, new ArrayBuffer(8)).floats("a")).toThrow(/Missing/);
  });
  it("loads shared parts once, and tries again after a failure", async () => {
    let calls = 0, fail = true;
    const lib = new Library(async (p) => {
      calls++;
      if (fail) throw new Error("no network");
      return new TextEncoder().encode(p.endsWith(".json") ? '{"layout":{},"counts":[],"colors":[]}' : "").buffer as ArrayBuffer;
    });
    await expect(lib.equipment("bar")).rejects.toThrow();
    fail = false; calls = 0;
    await Promise.all([lib.equipment("bar"), lib.equipment("bar")]);
    await lib.equipment("bar");
    expect(calls).toBe(2);
  });
});

describe("preferences and personal lists", () => {
  beforeEach(() => localStorage.clear());

  it("keeps valid values and replaces damaged ones", () => {
    expect(cleanPrefs({ speed: 0.25, body: "female", camera: "back" })).toMatchObject({ speed: 0.25, body: "female", camera: "back" });
    expect(cleanPrefs({ speed: 3, body: "robot", loop: "yes" } as never)).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS.speed).toBe(1);
  });
  it("stores preferences on the device, and a reset keeps downloads", () => {
    useExercise3D.getState().set({ speed: 0.5 });
    useExercise3D.getState().addDownloads("v1", ["a:male", "a:male", "b:male"]);
    expect(JSON.parse(localStorage.getItem("evolv-3d")!).state).toMatchObject({ speed: 0.5, downloads: ["a:male", "b:male"] });
    useExercise3D.getState().reset();
    expect(useExercise3D.getState()).toMatchObject({ speed: 1, downloads: ["a:male", "b:male"] });
    // Files of another version are not the ones on the list any more.
    useExercise3D.getState().addDownloads("v2", ["c:male"]);
    expect(useExercise3D.getState().downloads).toEqual(["c:male"]);
  });
  it("keeps favourites per account, removed with the account's other local data", () => {
    let p = parsePersonal(null);
    p = toggleFavorite(p, "x"); p = toggleFavorite(p, "y"); p = toggleFavorite(p, "x");
    expect(p.favorites).toEqual(["y"]);
    for (let i = 0; i < 20; i++) p = addRecent(p, `e${i}`);
    p = addRecent(p, "e10");
    expect(p.recent).toHaveLength(MAX_RECENT);
    expect(p.recent.slice(0, 2)).toEqual(["e10", "e19"]);
    expect(parsePersonal("{broken").favorites).toEqual([]);
    localStorage.setItem(personalKey("alice"), JSON.stringify(p));
    localStorage.setItem(personalKey("bob"), "{}");
    expect(accountKeys("alice", localStorage)).toEqual([personalKey("alice")]);
  });
});

describe("adding to the live workout", () => {
  beforeEach(() => localStorage.clear());
  it("starts one, then adds to it without touching logged sets", () => {
    const now = 1_700_000_000_000;
    expect(addToLiveDraft("u1", { name: "Goblet Squat", muscleGroup: "Legs" }, now)).toBe("started");
    let w = restoreDraft(localStorage.getItem(draftKey("u1")), "u1")!;
    w = reduce(w, { type: "add-set", exercise: w.exercises[0].uid, uid: "s1" }, now + 1);
    w = reduce(w, { type: "update-set", exercise: w.exercises[0].uid, set: "s1", patch: { reps: 8, weightKg: 24 } }, now + 2);
    w = reduce(w, { type: "complete-set", exercise: w.exercises[0].uid, set: "s1", restSec: 90 }, now + 3);
    localStorage.setItem(draftKey("u1"), serializeDraft(w));
    expect(addToLiveDraft("u1", { name: "Bench press", muscleGroup: "Chest" }, now + 4)).toBe("added");
    const after = restoreDraft(localStorage.getItem(draftKey("u1")), "u1")!;
    expect(after.exercises.map((e) => e.name)).toEqual(["Goblet Squat", "Bench press"]);
    expect(after.exercises[0].sets).toEqual(w.exercises[0].sets);
    expect(after).toMatchObject({ id: w.id, startedAt: w.startedAt, restEndsAt: w.restEndsAt });
    expect(localStorage.getItem(draftKey("u2"))).toBeNull();
  });
});
