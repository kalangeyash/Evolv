import { describe, expect, it } from "vitest";
import { parseReport, validateReport } from ".";
import { extractJsonReports, looksLikeJsonReport } from "./json";

/** The owner's first real export (no meals logged that day). */
const EMPTY_DAY = `{
  "schema": "evolv.v1",
  "report_type": "end_of_day_report",
  "date": "2026-11-24",
  "time": "23:59",
  "timezone": "Asia/Kolkata",
  "goal": "Body Recomposition (Fat Loss + Muscle Gain)",
  "height_cm": 182.9,

  "entries": [],

  "day_totals": {
    "entries_count": 0,
    "consumed": { "calories": 0, "protein": 0.0, "carbs": 0.0, "fat": 0.0, "fiber": 0.0 },
    "targets": { "calories": 2250, "protein": 155.0, "carbs": 220.0, "fat": 70.0, "fiber": 32.0 }
  },

  "weight": null,

  "body_measurements": {
    "waist_cm": null,
    "chest_cm": null,
    "arm_cm": null,
    "thigh_cm": null,
    "hip_cm": null,
    "body_fat_pct": null
  },

  "activity": null,

  "workouts": [],

  "energy_balance": {
    "estimated_tdee_kcal": null,
    "net_kcal": null,
    "text": null
  },

  "hydration_ml": null,
  "sleep": null,
  "wellness": null,
  "supplements": [],

  "notes": ["No meals, weigh-in, or activity logged for Tuesday, Nov 24, 2026"],
  "next_steps": [],
  "uncertainties": ["Tracking started on Thursday, Nov 26, 2026"],
  "clarification_question": null
}`;

const FULL = {
  schema: "evolv.v1",
  report_type: "meal_log",
  date: "2026-11-29",
  time: "13:45",
  timezone: "Asia/Kolkata",
  goal: "Body Recomposition (Fat Loss + Muscle Gain)",
  height_cm: 182.9,
  entries: [
    {
      entry_number: 3,
      time: "13:30",
      meal_category: "lunch",
      meal_label: "Lunch",
      meal_name: "Paneer bhurji with 2 rotis",
      description: "Paneer bhurji (150 g), 2 whole-wheat rotis, cucumber salad",
      quantity: "1 plate (~350 g)",
      brand: null,
      calories: 620,
      protein: 32.5,
      carbs: 48,
      fat: 31,
      fiber: 7.5,
      approximate: ["calories", "fat"],
      food_score: 8,
      items: [{ name: "Paneer bhurji", brand: "Amul", portion: "150 g", weight_g: 150, calories: 380, protein: 24, carbs: 8, fat: 28, fiber: 1 }],
      assumptions: ["Assumed 1 tsp oil for the bhurji"],
    },
  ],
  day_totals: {
    entries_count: 3,
    consumed: { calories: 1450, protein: 98, carbs: 140, fat: 52, fiber: 22 },
    targets: { calories: 2200, protein: 160, carbs: 220, fat: 65, fiber: 35 },
  },
  weight: { weight_kg: 88.0, time: "07:10", measured_today: true },
  body_measurements: { waist_cm: 92, chest_cm: null, arm_cm: null, thigh_cm: null, hip_cm: null, body_fat_pct: null },
  activity: { move_kcal: 640, move_goal: 600, exercise_min: 52, exercise_goal: 30, stand_hours: 10, stand_goal: 12, steps: 11240, distance_km: 8.3 },
  workouts: [
    {
      name: "Push Day",
      type: "strength",
      start_time: "18:30",
      duration_min: 55,
      distance_km: null,
      calories: 310,
      avg_heart_rate: 118,
      exercises: [{ name: "Barbell Bench Press", muscle_group: "chest", sets: [{ reps: 8, weight_kg: 60 }, { reps: 6, weight_kg: 62.5 }] }],
    },
  ],
  energy_balance: { estimated_tdee_kcal: 2650, net_kcal: -420, text: "Estimated deficit of about 350–490 kcal" },
  hydration_ml: 2500,
  sleep: { start: "23:40", end: "07:05", duration_min: null, quality_1_to_5: 4 },
  wellness: { energy: 4, mood: 4, stress: 2, soreness: 3 },
  supplements: [{ name: "Creatine monohydrate", dose: "5 g", time: "08:00" }],
  notes: ["Protein on track"],
  next_steps: ["Dinner: aim for ~45 g protein"],
  uncertainties: ["Oil quantity is an estimate"],
  clarification_question: null,
};

const json = (o: unknown) => JSON.stringify(o, null, 2);

describe("detecting JSON reports", () => {
  it("recognises the schema id, bare or inside Gemini's reply", () => {
    expect(looksLikeJsonReport(EMPTY_DAY)).toBe(true);
    expect(looksLikeJsonReport(`Nice lunch! Here's the log.\n\n\`\`\`json\n${json(FULL)}\n\`\`\`\nAnything else?`)).toBe(true);
    expect(looksLikeJsonReport("### Entry 1 — 8:10 AM | Breakfast\nCalories: 300 kcal")).toBe(false);
  });

  it("reads the block out of surrounding prose", () => {
    const r = parseReport(`Great choice.\n\n\`\`\`json\n${json(FULL)}\n\`\`\`\n\nKeep it up!`);
    expect(r.format).toBe("json");
    expect(r.entries).toHaveLength(1);
    expect(r.issues.filter((i) => i.level === "error")).toEqual([]);
  });

  it("tolerates trailing commas and smart quotes", () => {
    const sloppy = json(FULL).replace(/"notes": \[/, "“notes”: [").replace(/"Protein on track"/, '"Protein on track",');
    const { blocks, errors } = extractJsonReports(sloppy);
    expect(errors).toEqual([]);
    expect(blocks).toHaveLength(1);
  });

  it("reports broken JSON instead of guessing", () => {
    const r = parseReport('```json\n{ "schema": "evolv.v1", "date": "2026-11-29", "entries": [ \n```');
    expect(r.format).toBe("json");
    expect(validateReport(r).errors.some((e) => /could not be read/.test(e.message))).toBe(true);
  });
});

describe("the owner's empty-day export", () => {
  const r = parseReport(EMPTY_DAY);
  const v = validateReport(r);

  it("reads metadata", () => {
    expect(r.metadata).toMatchObject({ date: "2026-11-24", dayOfWeek: "Tuesday", timezone: "Asia/Kolkata", heightCm: 182.9, weightKg: null, reportType: "end_of_day_report" });
    expect(r.reportType).toBe("end_of_day_report");
  });

  it("treats 0 kcal from 0 entries as nothing logged, not as zero eaten", () => {
    expect(r.reportedTotals).toEqual({ calories: null, protein: null, carbs: null, fat: null, fiber: null });
    expect(r.reportedTargets).toEqual({ calories: 2250, protein: 155, carbs: 220, fat: 70, fiber: 32 });
  });

  it("keeps notes and is importable with a warning", () => {
    expect(r.notes).toEqual(["No meals, weigh-in, or activity logged for Tuesday, Nov 24, 2026"]);
    expect(r.uncertainties).toEqual(["Tracking started on Thursday, Nov 26, 2026"]);
    expect(r.activity).toBeNull();
    expect(r.extras).toMatchObject({ bodyMeasurements: null, hydrationMl: null, sleep: null, wellness: null, supplements: [] });
    expect(v.canImport).toBe(true);
    expect(v.warnings.some((w) => /Only its notes/.test(w.message))).toBe(true);
  });
});

describe("a full meal_log", () => {
  const r = parseReport(json(FULL));
  const e = r.entries[0];

  it("maps the entry", () => {
    expect(e).toMatchObject({
      entryNumber: 3,
      time: "13:30",
      mealCategory: "lunch",
      mealLabel: "Lunch",
      mealName: "Paneer bhurji with 2 rotis",
      quantity: "1 plate (~350 g)",
      brand: "Amul",
      calories: 620,
      protein: 32.5,
      carbs: 48,
      fat: 31,
      fiber: 7.5,
      approximateFields: ["calories", "fat"],
      foodScore: 8,
      foodScoreScale: 10,
    });
    expect(e.notes).toContain("Items: Paneer bhurji (Amul, 150 g): 380 kcal, P 24 g, C 8 g, F 28 g, Fiber 1 g");
    expect(e.notes).toContain("Assumptions: Assumed 1 tsp oil for the bhurji");
  });

  it("maps activity, workouts with sets, weight and energy", () => {
    expect(r.activity).toEqual({ moveCalories: 640, moveGoal: 600, exerciseMinutes: 52, exerciseGoal: 30, standHours: 10, standGoal: 12, steps: 11240, distanceKm: 8.3 });
    expect(r.workouts[0]).toMatchObject({ name: "Push Day", type: "strength", startTime: "18:30", durationMin: 55, calories: 310, avgHeartRate: 118 });
    expect(r.workouts[0].exercises).toEqual([{ name: "Barbell Bench Press", muscleGroup: "chest", sets: [{ reps: 8, weightKg: 60 }, { reps: 6, weightKg: 62.5 }] }]);
    expect(r.metadata.weightKg).toBe(88);
    expect(r.extras?.weightTime).toBe("07:10");
    expect(r.energyBalanceKcal).toBe(-420);
    expect(r.notes).toEqual(["Protein on track", "Next: Dinner: aim for ~45 g protein"]);
  });

  it("maps the extras, placing last night's sleep before the report date", () => {
    expect(r.extras?.hydrationMl).toBe(2500);
    expect(r.extras?.bodyMeasurements?.waistCm).toBe(92);
    expect(r.extras?.wellness).toEqual({ energy: 4, mood: 4, stress: 2, soreness: 3 });
    expect(r.extras?.supplements).toEqual([{ name: "Creatine monohydrate", dose: "5 g", time: "08:00" }]);
    expect(r.extras?.sleep).toEqual({ startAt: "2026-11-28T18:10:00.000Z", endAt: "2026-11-29T01:35:00.000Z", durationMin: 445, quality: 4 });
  });

  it("does not flag running totals against this message's single entry", () => {
    const v = validateReport(r);
    expect(v.canImport).toBe(true);
    expect(v.warnings.filter((w) => /running total|add up/.test(w.message))).toEqual([]);
  });

  it("checks the running total against the day once the day is known", () => {
    const earlier = [{ calories: 500, protein: 40, carbs: 50, fat: 12, fiber: 8 }, { calories: 330, protein: 25.5, carbs: 42, fat: 9, fiber: 6.5 }];
    const ok = validateReport(r, { dayEntries: [...earlier, e] });
    expect(ok.comparisons.find((c) => c.key === "calories")).toMatchObject({ calculated: 1450, reported: 1450, status: "match" });
    const missing = validateReport(r, { dayEntries: [e] });
    expect(missing.warnings.some((w) => /Gemini's running total is 1450/.test(w.message))).toBe(true);
  });
});

describe("lenient values", () => {
  const variant = (patch: Record<string, unknown>, entry: Record<string, unknown> = {}) =>
    parseReport(json({ ...FULL, ...patch, entries: [{ ...FULL.entries[0], ...entry }] }));

  it("reads strings such as '~620 kcal' and ranges, marking them approximate", () => {
    const r = variant({}, { calories: "~620 kcal", protein: "30–35 g", approximate: [] });
    expect(r.entries[0].calories).toBe(620);
    expect(r.entries[0].protein).toBe(32.5);
    expect(r.entries[0].approximateFields).toEqual(["calories", "protein"]);
  });

  it("maps Gemini's own meal slots and workout words onto EVOLV's", () => {
    const r = variant({ workouts: [{ name: "Evening jog", type: "jogging", duration_min: 30 }] }, { meal_category: "Evening Snack", time: "17:30" });
    expect(r.entries[0].mealCategory).toBe("evening_snack");
    expect(r.workouts[0].type).toBe("running");
  });

  it("falls back to the report time and accepts 12-hour times", () => {
    expect(variant({ time: "1:45 PM" }, { time: null }).entries[0].time).toBe("13:45");
  });

  it("ignores a weight Gemini says was not measured today", () => {
    const r = variant({ weight: { weight_kg: 88, time: null, measured_today: false } });
    expect(r.metadata.weightKg).toBeNull();
  });

  it("rejects out-of-range scores instead of storing them", () => {
    const r = variant({ wellness: { energy: 9, mood: 3, stress: null, soreness: null } });
    expect(r.extras?.wellness).toEqual({ energy: null, mood: 3, stress: null, soreness: null });
    expect(r.issues.some((i) => /energy/.test(i.message))).toBe(true);
  });

  it("requires a meal name and some nutrition", () => {
    const r = variant({}, { meal_name: null, meal_label: null, items: [], calories: null, protein: null, carbs: null, fat: null, fiber: null });
    const v = validateReport(r);
    expect(v.canImport).toBe(false);
  });

  it("surfaces a pending clarification question", () => {
    const r = variant({ clarification_question: "Was the roti made with ghee?" });
    expect(r.uncertainties).toContain("Gemini asked: Was the roti made with ghee?");
    expect(validateReport(r).warnings.some((w) => /waiting for an answer/.test(w.message))).toBe(true);
  });

  it("lists unknown top-level fields as not imported", () => {
    expect(variant({ awards: ["Move streak"] }).ignored[0]).toMatch(/awards/);
  });
});

describe("several replies pasted together", () => {
  const breakfast = { ...FULL, report_type: "meal_log", entries: [{ ...FULL.entries[0], entry_number: 1, meal_name: "Poha", calories: 300, protein: 8, carbs: 50, fat: 8, fiber: 3 }], activity: { steps: 3000 } };
  const correction = { ...FULL, report_type: "meal_update", entries: [{ ...FULL.entries[0], entry_number: 1, meal_name: "Poha with peanuts", calories: 360, protein: 10, carbs: 52, fat: 12, fiber: 4 }], activity: { steps: 7000 } };

  it("combines them, later replies winning", () => {
    const r = parseReport(`\`\`\`json\n${json(breakfast)}\n\`\`\`\nsome chat\n\`\`\`json\n${json(correction)}\n\`\`\`\n\`\`\`json\n${json(FULL)}\n\`\`\``);
    expect(r.entries.map((e) => [e.entryNumber, e.mealName])).toEqual([
      [1, "Poha with peanuts"],
      [3, "Paneer bhurji with 2 rotis"],
    ]);
    expect(r.activity?.steps).toBe(11240);
    expect(r.reportType).toBe("meal_log");
  });

  it("refuses replies from different dates", () => {
    const r = parseReport(`\`\`\`json\n${json(breakfast)}\n\`\`\`\n\`\`\`json\n${json({ ...FULL, date: "2026-11-30" })}\n\`\`\``);
    expect(validateReport(r).errors.some((e) => /several dates/.test(e.message))).toBe(true);
  });
});
