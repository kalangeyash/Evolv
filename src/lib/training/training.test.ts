import { describe, expect, it } from "vitest";
import type { WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import { EXERCISE_LIBRARY, availableWith, exerciseById, matchExercise, stressesFromLimitations } from "./library";
import { roundToIncrement, suggestNext, type ExerciseSessionLog, type LoggedSet, type Prescription } from "./overload";
import { chooseSplit, estimateMinutes, placeDays, planWorkouts } from "./planner";
import { elapsedMs, draftKey, reduce, restRemainingSec, restoreDraft, serializeDraft, startWorkout, toRecords } from "./live";
import { deloadSignal, personalRecords, plannedVersusCompleted, pushPullBalance, weeklySetsByMuscle } from "./analytics";
import { idSequence } from "@/lib/utils/ids";

describe("exercise library", () => {
  it("has complete, internally consistent guidance", () => {
    const ids = new Set(EXERCISE_LIBRARY.map((e) => e.id));
    expect(ids.size).toBe(EXERCISE_LIBRARY.length);
    for (const e of EXERCISE_LIBRARY) {
      expect(e.steps.length, e.id).toBeGreaterThan(0);
      expect(e.safety.length, e.id).toBeGreaterThan(0);
      expect(e.primary.length, e.id).toBeGreaterThan(0);
      // Alternatives and progressions that look like ids must exist.
      for (const a of [...e.alternatives, ...e.progressions, ...e.regressions]) if (/^[a-z-]+$/.test(a)) expect(ids.has(a), `${e.id} → ${a}`).toBe(true);
    }
    const groups = new Set(EXERCISE_LIBRARY.flatMap((e) => e.primary));
    for (const m of ["chest", "lats", "front-delts", "side-delts", "rear-delts", "biceps", "triceps", "forearms", "quads", "hamstrings", "glutes", "calves", "core", "cardio", "mobility"]) expect(groups.has(m as never), m).toBe(true);
  });
  it("matches record names, aliases and typos", () => {
    expect(matchExercise("Bench press")?.id).toBe("bench-press");
    expect(matchExercise("Squat")?.id).toBe("back-squat");
    expect(matchExercise("Tricep pushdown")?.id).toBe("triceps-pushdown");
    expect(matchExercise("Lat pulldwn")?.id).toBe("lat-pulldown");
    expect(matchExercise("Underwater basket weaving")).toBeNull();
  });
  it("filters by equipment, including all-of needs", () => {
    const home = availableWith(["dumbbells"]).map((e) => e.id);
    expect(home).toContain("dumbbell-shoulder-press");
    expect(home).toContain("push-up");
    expect(home).not.toContain("bench-press"); // needs barbell + bench
    expect(home).not.toContain("incline-dumbbell-press"); // needs a bench
    expect(availableWith(["barbell"]).map((e) => e.id)).not.toContain("back-squat"); // needs a rack
  });
  it("maps limitations and reports what it cannot interpret", () => {
    expect(stressesFromLimitations(["Left shoulder impingement", "bad knees", "I hate burpees"])).toEqual({ avoid: ["overhead", "deep-knee"], unrecognised: ["I hate burpees"] });
  });
});

const rx: Prescription = { sets: 3, repMin: 8, repMax: 12, incrementKg: 2.5 };
const set = (reps: number | null, weightKg: number | null, extra: Partial<LoggedSet> = {}): LoggedSet => ({ kind: "working", reps, weightKg, rpe: null, rir: null, completed: true, ...extra });
const log = (date: string, sets: LoggedSet[], discomfort = false): ExerciseSessionLog => ({ date, sets, discomfort });

describe("progressive overload (double progression)", () => {
  it("rounds to available increments without float noise", () => {
    expect(roundToIncrement(61.3, 2.5)).toBe(62.5);
    expect(roundToIncrement(0.1 + 0.2, 0.1)).toBe(0.3);
    expect(roundToIncrement(22.9, 2)).toBe(22);
  });
  it("asks for a starting load with no history", () => {
    expect(suggestNext([], rx, "2026-03-01").action).toBe("start");
  });
  it("adds reps inside the range, adds load only when every set hits the top", () => {
    expect(suggestNext([log("2026-03-01", [set(12, 60), set(10, 60), set(9, 60)])], rx, "2026-03-03")).toMatchObject({ action: "add-reps", weightKg: 60, targetReps: [12, 11, 10] });
    const up = suggestNext([log("2026-03-01", [set(12, 60, { rpe: 8 }), set(12, 60, { rpe: 8.5 }), set(12, 60, { rpe: 9 })])], rx, "2026-03-03");
    expect(up).toMatchObject({ action: "increase-load", weightKg: 62.5, targetReps: [8, 8, 8], confidence: "high" });
  });
  it("does not add load just because the workout was completed", () => {
    // Completed every set, but only 2 of 3 prescribed sets were done.
    expect(suggestNext([log("2026-03-01", [set(12, 60), set(12, 60)])], rx, "2026-03-03").action).toBe("hold");
    // Top of range but at RPE 10.
    expect(suggestNext([log("2026-03-01", [set(12, 60, { rpe: 10 }), set(12, 60, { rpe: 10 }), set(12, 60, { rpe: 10 })])], rx, "2026-03-03").action).toBe("hold");
    // RIR 0 counts as RPE 10.
    expect(suggestNext([log("2026-03-01", [set(12, 60, { rir: 0 }), set(12, 60, { rir: 0 }), set(12, 60, { rir: 0 })])], rx, "2026-03-03").action).toBe("hold");
  });
  it("holds on discomfort, reduces after repeated misses or a long gap", () => {
    expect(suggestNext([log("2026-03-01", [set(12, 60), set(12, 60), set(12, 60)], true)], rx, "2026-03-03").action).toBe("hold");
    const missed = [log("2026-03-01", [set(8, 60), set(6, 60), set(5, 60)]), log("2026-03-04", [set(7, 60), set(6, 60), set(5, 60)])];
    expect(suggestNext(missed, rx, "2026-03-06")).toMatchObject({ action: "reduce", weightKg: 55 });
    expect(suggestNext(missed.slice(0, 1), rx, "2026-03-03").action).toBe("hold");
    expect(suggestNext([log("2026-01-01", [set(10, 60), set(10, 60), set(10, 60)])], rx, "2026-03-01")).toMatchObject({ action: "reduce", weightKg: 55 });
  });
  it("suggests a deload when strength falls at near-maximal effort", () => {
    const h = [
      log("2026-03-01", [set(10, 60, { rpe: 9.5 }), set(10, 60), set(10, 60)]),
      log("2026-03-04", [set(9, 60, { rpe: 10 }), set(9, 60), set(9, 60)]),
      log("2026-03-07", [set(8, 60, { rpe: 10 }), set(8, 60), set(8, 60)]),
    ];
    expect(suggestNext(h, rx, "2026-03-09")).toMatchObject({ action: "deload", weightKg: 50 });
  });
  it("ignores warm-up sets and future logs", () => {
    const s = suggestNext([log("2026-03-01", [set(5, 20, { kind: "warm-up" }), set(12, 60), set(12, 60), set(12, 60)]), log("2026-04-01", [set(1, 200)])], rx, "2026-03-03");
    expect(s).toMatchObject({ action: "increase-load", weightKg: 62.5, confidence: "medium" });
  });
});

describe("planner", () => {
  it("chooses splits deterministically", () => {
    expect(chooseSplit(3, "beginner")).toBe("full-body");
    expect(chooseSplit(4, "intermediate")).toBe("upper-lower");
    expect(chooseSplit(6, "advanced")).toBe("push-pull-legs");
    expect(placeDays(3)).toEqual([1, 3, 5]);
    expect(placeDays(2, [6, 2, 4])).toEqual([2, 4]);
  });
  it("respects equipment, experience, limitations and duration", () => {
    const input = { experience: "beginner" as const, daysPerWeek: 3, sessionMinutes: 45, equipment: ["dumbbells" as const], focus: "hypertrophy" as const, limitations: ["shoulder pain"] };
    const plan = planWorkouts(input);
    expect(plan).toEqual(planWorkouts(input)); // deterministic
    const all = plan.days.flatMap((d) => d.exercises.map((e) => exerciseById(e.exerciseId)!));
    expect(all.every((e) => e.difficulty === "beginner")).toBe(true);
    expect(all.every((e) => !e.stresses.includes("overhead"))).toBe(true);
    expect(all.every((e) => e.equipment.some((q) => q === "dumbbells" || q === "bodyweight"))).toBe(true);
    for (const d of plan.days) expect(d.estimatedMinutes).toBeLessThanOrEqual(45);
    expect(plan.warnings.join(" ")).toMatch(/overhead press/i);
    expect(plan.weeklySets.chest).toBeGreaterThan(0);
  });
  it("estimates session time from sets and rest", () => {
    expect(estimateMinutes([{ exerciseId: "x", name: "x", sets: 3, repMin: 8, repMax: 12, restSec: 80, reason: "" }])).toBe(14);
  });
});

describe("live workout", () => {
  const t0 = 1_000_000;
  const base = () => {
    let w = startWorkout({ id: "w1", userId: "u1", name: "Push", date: "2026-03-01", now: t0, defaultRestSec: 90 });
    w = reduce(w, { type: "add-exercise", uid: "e1", name: "Bench press", exerciseId: "bench-press", muscleGroup: "Chest" }, t0);
    w = reduce(w, { type: "add-set", exercise: "e1", uid: "s1", kind: "warm-up" }, t0);
    w = reduce(w, { type: "update-set", exercise: "e1", set: "s1", patch: { reps: 10, weightKg: 20 } }, t0);
    w = reduce(w, { type: "complete-set", exercise: "e1", set: "s1" }, t0 + 30_000);
    w = reduce(w, { type: "add-set", exercise: "e1", uid: "s2", kind: "working", copyPrevious: true }, t0 + 31_000);
    return w;
  };
  it("starts rest timers, copies previous sets, pauses and resumes", () => {
    let w = base();
    expect(w.exercises[0].sets[1]).toMatchObject({ reps: 10, weightKg: 20, kind: "working" });
    expect(restRemainingSec(w, t0 + 60_000)).toBe(60);
    w = reduce(w, { type: "pause" }, t0 + 60_000);
    expect(w.restEndsAt).toBeNull();
    w = reduce(w, { type: "resume" }, t0 + 180_000);
    expect(elapsedMs(w, t0 + 240_000)).toBe(120_000);
    w = reduce(w, { type: "update-set", exercise: "e1", set: "s2", patch: { weightKg: 60, reps: 8, rpe: 14 } }, t0 + 240_000);
    expect(w.exercises[0].sets[1].rpe).toBe(10); // clamped
    w = reduce(w, { type: "complete-set", exercise: "e1", set: "s2" }, t0 + 250_000);
    w = reduce(w, { type: "finish" }, t0 + 300_000);
    expect(elapsedMs(w, t0 + 999_999)).toBe(180_000);
    expect(() => reduce(w, { type: "pause" }, t0)).toThrow(/finished/);
  });
  it("rests only after the last exercise of a superset", () => {
    let w = startWorkout({ id: "w", userId: "u", name: "Arms", date: "2026-03-01", now: 0 });
    w = reduce(w, { type: "add-exercise", uid: "a", name: "Curl", supersetGroup: "A" }, 0);
    w = reduce(w, { type: "add-exercise", uid: "b", name: "Pushdown", supersetGroup: "A" }, 0);
    w = reduce(w, { type: "add-set", exercise: "a", uid: "a1" }, 0);
    w = reduce(w, { type: "add-set", exercise: "b", uid: "b1" }, 0);
    w = reduce(w, { type: "complete-set", exercise: "a", set: "a1" }, 1000);
    expect(w.restEndsAt).toBeNull();
    w = reduce(w, { type: "complete-set", exercise: "b", set: "b1" }, 2000);
    expect(w.restEndsAt).toBe(2000 + 90_000);
  });
  it("restores drafts for the same account only and rejects corruption", () => {
    const w = base();
    expect(restoreDraft(serializeDraft(w), "u1")).toEqual(w);
    expect(restoreDraft(serializeDraft(w), "u2")).toBeNull();
    expect(restoreDraft("{not json", "u1")).toBeNull();
    expect(restoreDraft(JSON.stringify({ ...w, version: 99 }), "u1")).toBeNull();
    expect(draftKey("u1")).not.toBe(draftKey("u2"));
  });
  it("converts to records keeping only completed sets and noting substitutions", () => {
    let w = base();
    w = reduce(w, { type: "substitute", exercise: "e1", name: "Dumbbell bench press", exerciseId: "dumbbell-bench-press" }, t0 + 40_000);
    w = reduce(w, { type: "finish" }, t0 + 600_000);
    const r = toRecords(w, idSequence("test"), "07:00");
    expect(r.session).toMatchObject({ id: "w1", durationMin: 10, type: "strength", startTime: "07:00" });
    expect(r.exercises).toHaveLength(1);
    expect(r.exercises[0].notes).toMatch(/Substituted for Bench press/);
    expect(r.sets).toHaveLength(1);
    expect(r.sets[0]).toMatchObject({ kind: "warm-up", reps: 10, weightKg: 20, setNumber: 1 });
  });
});

describe("training analytics", () => {
  const T = "2026-01-01T00:00:00Z";
  const sess = (id: string, date: string): WorkoutSession => ({ id, date, startTime: null, name: "W", type: "strength", durationMin: 60, distanceKm: null, calories: null, avgHeartRate: null, avgSpeedKmh: null, notes: null, source: "manual", importId: null, createdAt: T, updatedAt: T });
  const ex = (id: string, sessionId: string, name: string): WorkoutExercise => ({ id, sessionId, exerciseId: null, name, muscleGroup: null, order: 1, notes: null, createdAt: T, updatedAt: T });
  const st = (id: string, sessionId: string, workoutExerciseId: string, reps: number, weightKg: number): WorkoutSet => ({ id, sessionId, workoutExerciseId, setNumber: 1, reps, weightKg, restSec: null, notes: null, createdAt: T, updatedAt: T });

  const sessions = [sess("a", "2026-03-02"), sess("b", "2026-03-05"), sess("c", "2026-03-09")];
  const exercises = [ex("ea", "a", "Bench press"), ex("eb", "b", "Barbell row"), ex("ec", "c", "Bench press"), ex("ed", "c", "Mystery move")];
  const sets = [st("1", "a", "ea", 8, 60), st("2", "a", "ea", 8, 60), st("3", "b", "eb", 10, 50), st("4", "c", "ec", 10, 60), st("5", "c", "ec", 5, 70), st("6", "c", "ed", 10, 10)];

  it("counts weekly sets per muscle with half credit for secondary", () => {
    const w = weeklySetsByMuscle(sessions, exercises, sets);
    expect(w.map((x) => x.week)).toEqual(["2026-03-02", "2026-03-09"]);
    expect(w[0].sets.chest).toBe(2);
    expect(w[0].sets.triceps).toBe(1);
    expect(w[0].sets["upper-back"]).toBe(1);
    expect(w[1].unmapped).toEqual({ Unknown: 1 });
  });
  it("balances push and pull", () => {
    expect(pushPullBalance(exercises, sets)).toMatchObject({ push: 4, pull: 1, ratio: 4 });
  });
  it("records PRs in order", () => {
    const pr = personalRecords("bench", sessions, exercises, sets);
    expect(pr.map((p) => `${p.date} ${p.kind} ${p.value}`)).toEqual([
      "2026-03-02 e1rm 76",
      "2026-03-02 weight 60",
      "2026-03-09 e1rm 81.7",
      "2026-03-09 weight 70",
      "2026-03-09 reps-at-weight 10",
    ]);
  });
  it("compares planned and completed sessions", () => {
    expect(plannedVersusCompleted([1, 3, 5], sessions, "2026-03-02", "2026-03-08")).toEqual({ planned: 3, completed: 2, rate: 67 });
  });
  it("only suggests a deload after a long streak without progress", () => {
    expect(deloadSignal(sessions, exercises, sets, "2026-03-10").suggest).toBe(false);
    const weeksS = Array.from({ length: 7 }, (_, i) => sess(`w${i}`, new Date(Date.UTC(2026, 0, 5 + i * 7)).toISOString().slice(0, 10)));
    const exs = weeksS.map((s) => ex(`x${s.id}`, s.id, "Squat"));
    const flat = weeksS.map((s, i) => st(`t${i}`, s.id, `x${s.id}`, 5, 100));
    expect(deloadSignal(weeksS, exs, flat, "2026-02-17")).toMatchObject({ suggest: true, weeksTrained: 7 });
    const rising = weeksS.map((s, i) => st(`t${i}`, s.id, `x${s.id}`, 5, 100 + i * 2.5));
    expect(deloadSignal(weeksS, exs, rising, "2026-02-17").suggest).toBe(false);
  });
});
