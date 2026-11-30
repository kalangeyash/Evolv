import { describe, expect, it } from "vitest";
import type { ActivityEntry, BodyMeasurement, WeightEntry, WorkoutSession } from "@/lib/db/types";
import type { HealthDailyMetric, HealthSample, HealthWorkout } from "./types";
import {
  dailySampleAverage,
  healthNutritionForDay,
  healthWorkoutAsSession,
  reconcileActivity,
  reconcileMeasurements,
  reconcileWeights,
  reconcileWorkouts,
} from "./reconcile";
import { sleepConsistency, summarizeSleep } from "./sleep";
import { localDate, localTime } from "./time";
import { fromHealthRow } from "./read";

const TZ = "Asia/Kolkata";
const T = "2026-11-30T00:00:00.000Z";

function activity(p: Partial<ActivityEntry> & { date: string }): ActivityEntry {
  return {
    id: `a-${p.date}`,
    moveCalories: null,
    moveGoal: null,
    exerciseMinutes: null,
    exerciseGoal: null,
    standHours: null,
    standGoal: null,
    steps: null,
    distanceKm: null,
    source: "import",
    importId: null,
    corrected: false,
    correctedFields: [],
    notes: null,
    createdAt: T,
    updatedAt: T,
    ...p,
  };
}

function metric(date: string, m: string, value: number, sources = ["Yash's Apple Watch"]): HealthDailyMetric {
  return { id: `${date}-${m}`, integrationId: "i", date, metric: m, value, unit: "", sources, computedAt: T, updatedAt: T };
}

function sample(p: Partial<HealthSample> & { sampleType: string; startAt: string }): HealthSample {
  return {
    id: p.externalId ?? `${p.sampleType}-${p.startAt}-${p.categoryValue ?? ""}-${p.sourceBundleId ?? ""}`,
    integrationId: "i",
    externalId: `x-${Math.random()}`,
    date: localDate(p.startAt, TZ),
    endAt: p.startAt,
    value: null,
    unit: null,
    categoryValue: null,
    sourceName: "Apple Watch",
    sourceBundleId: "com.apple.health.watch",
    device: null,
    metadata: null,
    importedAt: T,
    deletedAt: null,
    updatedAt: T,
    ...p,
  };
}

describe("time helpers", () => {
  it("convert UTC instants to local days and times in the profile timezone", () => {
    // 20:00 UTC on 29 Nov is 01:30 on 30 Nov in Kolkata.
    expect(localDate("2026-11-29T20:00:00Z", TZ)).toBe("2026-11-30");
    expect(localTime("2026-11-29T20:00:00Z", TZ)).toBe("01:30");
    expect(localDate("2026-11-29T20:00:00Z", "America/New_York")).toBe("2026-11-29");
  });
});

describe("reconcileActivity", () => {
  it("uses Apple Health over a report import, but never over a manual or corrected value", () => {
    const entries = [
      activity({ date: "2026-11-28", steps: 6000, moveCalories: 400, source: "import" }),
      activity({ date: "2026-11-29", steps: 9000, moveCalories: 500, source: "manual" }),
      activity({ date: "2026-11-30", steps: 7000, moveCalories: 450, source: "import", corrected: true, correctedFields: ["steps"] }),
    ];
    const metrics = [
      metric("2026-11-28", "steps", 10509),
      metric("2026-11-28", "active_energy_kcal", 730),
      metric("2026-11-29", "steps", 12000),
      metric("2026-11-30", "steps", 12345),
      metric("2026-11-30", "active_energy_kcal", 610),
      metric("2026-12-01", "steps", 4321),
      metric("2026-12-01", "heart_rate_avg_bpm", 70), // not an activity field: ignored
    ];
    const out = reconcileActivity(entries, metrics);
    const by = Object.fromEntries(out.map((r) => [r.date, r]));
    expect(by["2026-11-28"].steps).toBe(10509);
    expect(by["2026-11-28"].moveCalories).toBe(730);
    expect(by["2026-11-28"].origin.steps).toBe("apple_health");
    expect(by["2026-11-29"].steps).toBe(9000); // manual wins
    expect(by["2026-11-29"].origin.steps).toBe("manual");
    expect(by["2026-11-30"].steps).toBe(7000); // corrected field wins
    expect(by["2026-11-30"].moveCalories).toBe(610); // uncorrected imported field yields to Apple Health
    expect(by["2026-12-01"].source).toBe("apple_health");
    expect(by["2026-12-01"].stored).toBeNull();
    expect(by["2026-12-01"].moveCalories).toBeNull(); // missing stays missing, never 0
    expect(out).toHaveLength(4);
  });

  it("fills gaps in a manual record from Apple Health without replacing what was entered", () => {
    const out = reconcileActivity([activity({ date: "2026-11-30", source: "manual", steps: 5000 })], [metric("2026-11-30", "exercise_min", 42), metric("2026-11-30", "steps", 8000)]);
    expect(out[0].steps).toBe(5000);
    expect(out[0].exerciseMinutes).toBe(42);
    expect(out[0].healthFields).toEqual(["exerciseMinutes"]);
    expect(out[0].source).toBe("manual");
  });
});

describe("reconcileWeights", () => {
  it("adds Apple Health weigh-ins only on days without an EVOLV weigh-in", () => {
    const weights: WeightEntry[] = [{ id: "w1", date: "2026-11-29", time: "07:10", weightKg: 88, source: "manual", importId: null, note: null, createdAt: T, updatedAt: T }];
    const samples = [
      sample({ sampleType: "body_mass", startAt: "2026-11-29T01:40:00Z", value: 88.05, sourceName: "Smart Scale" }), // same day: skipped
      sample({ sampleType: "body_mass", startAt: "2026-11-30T01:40:00Z", value: 87.8, sourceName: "Smart Scale" }),
      sample({ sampleType: "body_mass", startAt: "2026-12-01T01:40:00Z", value: 87.6, deletedAt: T }),
    ];
    const out = reconcileWeights(weights, samples, TZ);
    expect(out.map((w) => [w.date, w.weightKg, w.source])).toEqual([
      ["2026-11-29", 88, "manual"],
      ["2026-11-30", 87.8, "apple_health"],
    ]);
    expect(out[1].readOnly).toBe(true);
    expect(out[1].time).toBe("07:10");
  });
});

describe("reconcileMeasurements", () => {
  it("adds Apple Health body fat and waist only where EVOLV has no value that day", () => {
    const rows: BodyMeasurement[] = [{ id: "m1", date: "2026-11-30", waistCm: 92, chestCm: null, armCm: null, thighCm: null, hipCm: null, bodyFatPct: null, source: "manual", note: null, createdAt: T, updatedAt: T }];
    const out = reconcileMeasurements(rows, [
      sample({ sampleType: "waist_circumference", startAt: "2026-11-30T03:00:00Z", value: 91 }), // EVOLV has waist: skipped
      sample({ sampleType: "body_fat_pct", startAt: "2026-11-30T03:00:00Z", value: 22.4 }),
    ]);
    expect(out).toHaveLength(2);
    const ah = out.find((r) => r.source === "apple_health")!;
    expect(ah.bodyFatPct).toBe(22.4);
    expect(ah.waistCm).toBeNull();
  });
});

function hw(p: Partial<HealthWorkout> & { startAt: string }): HealthWorkout {
  return {
    id: `hw-${p.startAt}`,
    integrationId: "i",
    externalId: `x-${p.startAt}`,
    activityType: "walking",
    workoutType: "walking",
    name: "Outdoor Walk",
    date: localDate(p.startAt, TZ),
    endAt: p.startAt,
    durationSec: 1800,
    activeEnergyKcal: 120,
    basalEnergyKcal: 40,
    totalEnergyKcal: 160,
    distanceKm: 1.24,
    avgHeartRate: 110,
    maxHeartRate: 130,
    indoor: false,
    sourceName: "Apple Watch",
    sourceBundleId: "com.apple.health",
    device: null,
    metadata: null,
    importedAt: T,
    deletedAt: null,
    updatedAt: T,
    ...p,
  };
}

function session(p: Partial<WorkoutSession> & { id: string; date: string }): WorkoutSession {
  return { name: "Walk", type: "walking", startTime: null, durationMin: null, distanceKm: null, calories: null, avgHeartRate: null, avgSpeedKmh: null, notes: null, source: "import", importId: null, createdAt: T, updatedAt: T, ...p };
}

describe("reconcileWorkouts", () => {
  it("matches the same workout once and keeps unmatched Apple Health workouts", () => {
    const sessions = [
      session({ id: "s1", date: "2026-11-25", startTime: "18:35", type: "walking" }),
      session({ id: "s2", date: "2026-11-25", startTime: "07:00", type: "strength", name: "Push Day" }),
    ];
    const workouts = [
      hw({ startAt: "2026-11-25T13:00:00Z" }), // 18:30 IST walk → s1
      hw({ startAt: "2026-11-25T01:00:00Z", activityType: "traditional_strength_training", workoutType: "strength", name: "Strength" }), // 06:30 IST → 30 min off: no match
      hw({ startAt: "2026-11-26T13:00:00Z" }),
    ];
    const r = reconcileWorkouts(sessions, workouts, TZ);
    expect(r.matched.get("s1")?.startAt).toBe("2026-11-25T13:00:00Z");
    expect(r.matched.has("s2")).toBe(false);
    expect(r.healthOnly.map((w) => w.startAt)).toEqual(["2026-11-25T01:00:00Z", "2026-11-26T13:00:00Z"]);
  });

  it("matches on duration when EVOLV has no start time, and refuses ambiguous weak matches", () => {
    const r1 = reconcileWorkouts([session({ id: "s", date: "2026-11-25", durationMin: 32 })], [hw({ startAt: "2026-11-25T13:00:00Z", durationSec: 1800 })], TZ);
    expect(r1.matched.size).toBe(1);
    const r2 = reconcileWorkouts([session({ id: "s", date: "2026-11-25" })], [hw({ startAt: "2026-11-25T03:00:00Z" }), hw({ startAt: "2026-11-25T13:00:00Z" })], TZ);
    expect(r2.matched.size).toBe(0);
    expect(r2.healthOnly).toHaveLength(2);
  });

  it("exposes Apple Health workouts in EVOLV's session shape without inventing sets", () => {
    const s = healthWorkoutAsSession(hw({ startAt: "2026-11-25T13:00:00Z" }), TZ);
    expect(s).toMatchObject({ date: "2026-11-25", startTime: "18:30", durationMin: 30, calories: 120, source: "apple_health", avgSpeedKmh: 2.5 });
  });
});

describe("healthNutritionForDay", () => {
  it("returns reference values only when Apple Health has dietary data", () => {
    expect(healthNutritionForDay([], "2026-11-30")).toBeNull();
    const n = healthNutritionForDay([metric("2026-11-30", "dietary_energy_kcal", 1800, ["MyFitnessPal"]), metric("2026-11-30", "water_ml", 1500, ["WaterMinder"])], "2026-11-30")!;
    expect(n.calories).toBe(1800);
    expect(n.protein).toBeNull();
    expect(n.waterMl).toBe(1500);
    expect(n.sources.sort()).toEqual(["MyFitnessPal", "WaterMinder"]);
  });
});

describe("dailySampleAverage", () => {
  it("averages per day and skips deleted samples", () => {
    const m = dailySampleAverage(
      [
        sample({ sampleType: "resting_heart_rate", startAt: "2026-11-30T02:00:00Z", value: 60 }),
        sample({ sampleType: "resting_heart_rate", startAt: "2026-11-30T10:00:00Z", value: 64 }),
        sample({ sampleType: "resting_heart_rate", startAt: "2026-11-30T11:00:00Z", value: 99, deletedAt: T }),
      ],
      "resting_heart_rate",
    );
    expect(m.get("2026-11-30")).toEqual({ value: 62, count: 2 });
  });
});

/* ------------------------------------------------------------------- sleep */

const sl = (stage: string, startUtc: string, endUtc: string, src = "com.apple.health.watch", name = "Apple Watch") =>
  sample({ sampleType: "sleep_analysis", categoryValue: stage, startAt: startUtc, endAt: endUtc, sourceBundleId: src, sourceName: name, value: (Date.parse(endUtc) - Date.parse(startUtc)) / 60000 });

describe("summarizeSleep", () => {
  it("counts stages once, attributes the night to the wake-up day, and keeps in-bed separate", () => {
    // Night of 29→30 Nov in Kolkata (UTC+5:30): 23:00–07:00 IST = 17:30–01:30 UTC.
    const samples = [
      sl("in_bed", "2026-11-29T17:20:00Z", "2026-11-30T01:40:00Z", "com.apple.iphone", "iPhone"),
      sl("asleep_core", "2026-11-29T17:30:00Z", "2026-11-29T19:30:00Z"),
      sl("asleep_deep", "2026-11-29T19:30:00Z", "2026-11-29T20:30:00Z"),
      sl("awake", "2026-11-29T20:30:00Z", "2026-11-29T20:40:00Z"),
      sl("asleep_rem", "2026-11-29T20:40:00Z", "2026-11-29T22:00:00Z"),
      sl("asleep_core", "2026-11-29T22:00:00Z", "2026-11-30T01:30:00Z"),
      // A second source recording the same night must not add to it.
      sl("asleep_unspecified", "2026-11-29T17:45:00Z", "2026-11-30T01:20:00Z", "com.thirdparty.sleep", "Sleep Tracker"),
    ];
    const days = summarizeSleep(samples, TZ);
    expect(days).toHaveLength(1);
    const d = days[0];
    expect(d.date).toBe("2026-11-30");
    expect(d.main.source).toBe("Apple Watch");
    expect(d.main.staged).toBe(true);
    expect(d.main.coreMin).toBe(120 + 210);
    expect(d.main.deepMin).toBe(60);
    expect(d.main.remMin).toBe(80);
    expect(d.main.awakeMin).toBe(10);
    expect(d.asleepMin).toBe(470);
    expect(d.inBedMin).toBe(500);
    expect(d.main.sources.sort()).toEqual(["Apple Watch", "Sleep Tracker", "iPhone"]);
  });

  it("does not double-count overlapping samples from one source", () => {
    const days = summarizeSleep(
      [
        sl("asleep_core", "2026-11-29T18:00:00Z", "2026-11-29T22:00:00Z"),
        sl("asleep_core", "2026-11-29T21:00:00Z", "2026-11-30T01:00:00Z"),
        sl("asleep_deep", "2026-11-29T20:00:00Z", "2026-11-29T21:00:00Z"),
      ],
      TZ,
    );
    expect(days[0].asleepMin).toBe(7 * 60);
    expect(days[0].main.deepMin).toBe(60);
    expect(days[0].main.coreMin).toBe(6 * 60);
    expect(days[0].inBedMin).toBeNull(); // never inferred
  });

  it("keeps a nap as its own session and has no record for nights without samples", () => {
    const days = summarizeSleep(
      [
        sl("asleep_unspecified", "2026-11-29T18:00:00Z", "2026-11-30T00:30:00Z"),
        sl("asleep_unspecified", "2026-11-30T09:00:00Z", "2026-11-30T09:40:00Z"), // 14:30 IST nap
      ],
      TZ,
    );
    expect(days).toHaveLength(1);
    expect(days[0].sessions).toHaveLength(2);
    expect(days[0].main.asleepMin).toBe(390);
    expect(days[0].asleepMin).toBe(430);
    expect(summarizeSleep([], TZ)).toEqual([]);
  });

  it("measures bedtime consistency across midnight", () => {
    const night = (d: string, bedUtc: string, wakeUtc: string) => sl("asleep_core", `${d}T${bedUtc}Z`, wakeUtc);
    const days = summarizeSleep(
      [
        night("2026-11-26", "17:30:00", "2026-11-27T01:30:00Z"), // 23:00 IST
        night("2026-11-27", "18:30:00", "2026-11-28T01:30:00Z"), // 00:00 IST
        night("2026-11-28", "17:30:00", "2026-11-29T01:30:00Z"),
        night("2026-11-29", "18:30:00", "2026-11-30T01:30:00Z"),
      ],
      TZ,
    );
    const c = sleepConsistency(days, TZ)!;
    expect(c.nights).toBe(4);
    expect(c.bedtimeSdMin).toBe(30);
    expect(c.wakeSdMin).toBe(0);
  });
});

describe("fromHealthRow", () => {
  it("maps rows to camelCase with numbers, ISO instants and plain dates", () => {
    const r = fromHealthRow<Record<string, unknown>>({ id: "x", user_id: "u", date: "2026-11-30", value: "12.5", start_at: "2026-11-30 01:00:00+00", source_name: "Watch", deleted_at: null });
    expect(r).toEqual({ id: "x", date: "2026-11-30", value: 12.5, startAt: "2026-11-30T01:00:00.000Z", sourceName: "Watch", deletedAt: null });
  });
});
