import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadFixture } from "@/test/fixtures";
import { actAs, deleteTestUsers, newUser } from "@/test/cloud";
import { parseReport } from "@/lib/parser";
import { checkDuplicates, commitImport, deleteImport, getImport, getImportRawText, ImportBlockedError } from "./persist";
import { addFoodEntry, updateFoodEntry, deleteFoodEntry } from "@/lib/db/repos";
import { dayNutrition } from "@/lib/analytics/nutrition";
import { startFresh } from "@/lib/account/bootstrap";
import { PLACEHOLDER_GOAL_NOTE } from "@/lib/db/seed";
import { countRows, selectAll, selectById, selectFirst } from "@/lib/cloud/read";
import { Tx } from "@/lib/cloud/tx";
import type {
  ActivityEntry,
  DailyImport,
  DailyNutritionSummary,
  FoodEntry,
  GoalVersion,
  HydrationEntry,
  SleepEntry,
  UserProfile,
  WeightEntry,
  WellnessEntry,
  WorkoutSet,
} from "@/lib/db/types";

const RAW = loadFixture("report-2026-11-25.md");
const parse = (t = RAW) => parseReport(t, { referenceYear: 2026 });
const foodOn = (date: string) => selectAll<FoodEntry>("foodEntries", { where: (q) => q.eq("date", date), order: [["order", "asc"]] });

beforeEach(async () => {
  actAs(await newUser("persist"));
  await startFresh();
});

afterAll(async () => {
  actAs(null);
  await deleteTestUsers();
});

describe("account bootstrap", () => {
  it("seeds profile, targets, settings and library once, even if run twice", async () => {
    await startFresh();
    await startFresh(); // second device racing: no duplicates
    const profile = await selectFirst<UserProfile>("userProfiles");
    expect(profile).toMatchObject({ heightCm: null, primaryGoal: "", secondaryGoals: [], sex: null, dateOfBirth: null });
    const goals = await selectAll<GoalVersion>("goalVersions");
    expect(goals).toHaveLength(1);
    expect(goals[0]).toMatchObject({ calories: 2000, protein: 100, carbs: 250, fat: 67, fiber: 28, effectiveFrom: "1970-01-01", note: PLACEHOLDER_GOAL_NOTE });
    expect(await countRows("exerciseLibrary")).toBe(12);
    expect(await countRows("applicationSettings")).toBe(1);
    expect(await countRows("userProfiles")).toBe(1);
    // No invented weigh-in: weights come only from the user or a report.
    expect(await countRows("weightEntries")).toBe(0);
  });

  it("a report's weigh-in is recorded on a freshly set-up account", async () => {
    const r = await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: true });
    expect(r.added.weight).toBe(true);
  });
});

describe("commitImport", () => {
  it("saves entries, activity, workout, weight and the raw report", async () => {
    const r = await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: true });
    expect(r.added).toEqual({ food: 6, workouts: 1, activity: true, weight: true });
    const food = await foodOn("2026-11-25");
    expect(food).toHaveLength(6);
    expect(food.every((f) => f.source === "import" && f.importId === r.importId)).toBe(true);
    expect(await getImportRawText(r.importId)).toBe(RAW);
    const imp = await selectById<DailyImport>("dailyImports", r.importId);
    expect(imp?.reportedTotals.calories).toBe(1757);
    const act = await selectFirst<ActivityEntry>("activityEntries", { where: (q) => q.eq("date", "2026-11-25") });
    expect(act).toMatchObject({ steps: 10284, moveCalories: 642, moveGoal: 600, source: "import" });
    const day = dayNutrition("2026-11-25", food, null);
    expect(day.totals).toEqual({ calories: 1757, protein: 126.5, carbs: 178, fat: 59.5, fiber: 31 });
  });

  it("detects identical and same-date duplicates", async () => {
    await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: false });
    const dup = await checkDuplicates(parse(), RAW);
    expect(dup.identical).not.toBeNull();
    expect(dup.sameDate).toHaveLength(1);
    const reformatted = RAW.replace(/\*\*/g, "");
    const dup2 = await checkDuplicates(parse(reformatted), reformatted);
    expect(dup2.identical).toBeNull();
    expect(dup2.sameContent).not.toBeNull();
  });

  it("two identical commits racing (two devices, or a repeated tap) save the day once (BUG-008)", async () => {
    // No activity: activity_entries is unique per day, which would abort the
    // second batch by accident. Food-only replies (one meal per message) have
    // no such guard, so the test uses one.
    const report = { ...parse(), activity: null };
    const opts = { report, rawText: RAW, mode: "new" as const, totalsChoice: "calculated" as const, recordWeight: true };
    const [a, b] = await Promise.allSettled([commitImport(opts), commitImport(opts)]);
    const ok = [a, b].filter((x): x is PromiseFulfilledResult<Awaited<ReturnType<typeof commitImport>>> => x.status === "fulfilled").map((x) => x.value);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(await foodOn("2026-11-25")).toHaveLength(6);
    expect(await countRows("dailyImports")).toBe(1);
    expect(await countRows("weightEntries")).toBe(1);
    if (ok.length === 2) expect(ok.filter((r) => r.alreadySaved)).toHaveLength(1);
  });

  it("refuses a second 'new' import for the same date without confirmation", async () => {
    await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: false });
    await expect(commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: false })).rejects.toBeInstanceOf(ImportBlockedError);
    expect(await countRows("foodEntries")).toBe(6);
  });

  it("merge adds only new entries and never duplicates", async () => {
    await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: false });
    const extra = RAW.replace("## 📊 Daily Totals", "### Entry 7 — 10:30 PM | Late-night snack\n**Meal:** Banana\n- **Calories:** 105 kcal\n\n## 📊 Daily Totals");
    const r = await commitImport({ report: parse(extra), rawText: extra, mode: "merge", totalsChoice: "calculated", recordWeight: false });
    expect(r.added.food).toBe(1);
    expect(r.skipped.food).toBe(6);
    expect(r.skipped.workouts).toBe(1);
    expect(await countRows("foodEntries")).toBe(7);
  });

  it("replace retires the old import, keeps its raw text, and preserves manual entries", async () => {
    const first = await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: true });
    await addFoodEntry({
      date: "2026-11-25", time: "23:00", mealCategory: "other", mealLabel: null, mealName: "Green tea", description: null,
      quantity: null, brand: null, foodScore: null, foodScoreScale: null, notes: null,
      calories: 2, protein: 0, carbs: 0, fat: 0, fiber: 0,
    });
    const edited = RAW.replace("- **Calories:** 337 kcal", "- **Calories:** 400 kcal");
    const r = await commitImport({ report: parse(edited), rawText: edited, mode: "replace", totalsChoice: "calculated", recordWeight: true });
    expect(r.replacedImports).toBe(1);
    expect(r.removedFood).toBe(6);
    const old = await selectById<DailyImport>("dailyImports", first.importId);
    expect(old).toMatchObject({ status: "replaced", replacedById: r.importId, rawText: RAW });
    const food = await foodOn("2026-11-25");
    expect(food).toHaveLength(7);
    expect(food.find((f) => f.mealName === "Green tea")?.source).toBe("manual");
    expect(food.find((f) => f.entryNumber === 6)?.calories).toBe(400);
    expect(await countRows("activityEntries")).toBe(1);
    expect(await countRows("workoutSessions")).toBe(1);
    expect((await selectAll<WeightEntry>("weightEntries", { where: (q) => q.eq("date", "2026-11-25") })).length).toBe(1);
  });

  it("stores reported totals when chosen, without altering entries", async () => {
    const plain = loadFixture("report-plain.txt");
    await commitImport({ report: parse(plain), rawText: plain, mode: "new", totalsChoice: "reported", recordWeight: false });
    const sum = await selectFirst<DailyNutritionSummary>("dailyNutritionSummaries", { where: (q) => q.eq("date", "2026-11-26") });
    expect(sum?.totals.calories).toBe(1410);
    const food = await foodOn("2026-11-26");
    expect(dayNutrition("2026-11-26", food, sum).totals.calories).toBe(1410);
    expect(dayNutrition("2026-11-26", food, null).totals.calories).toBe(1430);
  });

  it("is atomic: a failing operation rolls back every earlier write in the batch", async () => {
    const before = await countRows("foodEntries");
    const tx = new Tx();
    tx.insert("foodEntries", {
      id: crypto.randomUUID(), date: "2026-11-25", time: null, order: 0, entryNumber: null, mealCategory: "other", mealLabel: null,
      mealName: "Should vanish", description: null, quantity: null, brand: null, calories: 10, protein: null, carbs: null, fat: null, fiber: null,
      foodScore: null, foodScoreScale: null, approximateFields: [], source: "manual", importId: null, corrected: false, correctedFields: [], original: null, notes: null,
    });
    // Violates a CHECK constraint (negative weight) → whole batch must fail.
    tx.insert("weightEntries", { id: crypto.randomUUID(), date: "2026-11-25", time: null, weightKg: -5, source: "manual", importId: null, note: null });
    await expect(tx.commit()).rejects.toThrow();
    expect(await countRows("foodEntries")).toBe(before);
    expect(await countRows("weightEntries")).toBe(0);
  });

  it("blocks reports that fail validation", async () => {
    const r = parse("### Breakfast — 8 AM\nMeal: Poha\nCalories: 300 kcal\n");
    await expect(commitImport({ report: r, rawText: "x", mode: "new", totalsChoice: "calculated", recordWeight: false })).rejects.toBeInstanceOf(ImportBlockedError);
  });

  it("deleteImport removes everything it created", async () => {
    const r = await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: true });
    await deleteImport(r.importId);
    expect(await countRows("foodEntries")).toBe(0);
    expect(await countRows("activityEntries")).toBe(0);
    expect(await countRows("workoutSessions")).toBe(0);
    expect(await countRows("dailyImports")).toBe(0);
    expect(await countRows("weightEntries")).toBe(0);
  });
});

describe("food entry editing", () => {
  it("marks imported entries as corrected and keeps the original values", async () => {
    await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: false });
    const entry = (await foodOn("2026-11-25")).find((f) => f.entryNumber === 1)!;
    await updateFoodEntry(entry.id, { calories: 360, mealCategory: "breakfast" });
    const after = await selectById<FoodEntry>("foodEntries", entry.id);
    expect(after).toMatchObject({ calories: 360, corrected: true, correctedFields: ["calories"] });
    expect(after?.original?.calories).toBe(345);
    expect(after?.approximateFields).toEqual([]);
    expect(dayNutrition("2026-11-25", await foodOn("2026-11-25"), null).totals.calories).toBe(1772);
    await deleteFoodEntry(entry.id);
    expect(await countRows("foodEntries")).toBe(5);
  });

  it("rejects an edit based on a stale version (changed on another device)", async () => {
    await commitImport({ report: parse(), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: false });
    const entry = (await foodOn("2026-11-25"))[0];
    await updateFoodEntry(entry.id, { calories: 300 });
    await expect(updateFoodEntry(entry.id, { calories: 310 }, entry.updatedAt)).rejects.toMatchObject({ name: "ConflictError" });
    expect((await selectById<FoodEntry>("foodEntries", entry.id))?.calories).toBe(300);
  });

  it("rejects invalid manual values", async () => {
    await expect(
      addFoodEntry({
        date: "2026-11-25", time: "8am", mealCategory: "other", mealLabel: null, mealName: "Tea", description: null,
        quantity: null, brand: null, foodScore: null, foodScoreScale: null, notes: null,
        calories: 10, protein: null, carbs: null, fat: null, fiber: null,
      }),
    ).rejects.toThrow(/HH:mm/);
  });
});

describe("Gemini JSON reports (evolv.v1)", () => {
  const DATE = "2026-11-29";
  const entry = (n: number, over: Record<string, unknown> = {}) => ({
    entry_number: n, time: "08:00", meal_category: "breakfast", meal_label: "Breakfast", meal_name: "Poha",
    description: null, quantity: "1 plate", brand: null, calories: 300, protein: 8, carbs: 50, fat: 8, fiber: 3,
    approximate: ["calories"], food_score: 6, items: [], assumptions: [], ...over,
  });
  const reply = (over: Record<string, unknown>) =>
    "Logged!\n```json\n" +
    JSON.stringify({
      schema: "evolv.v1", report_type: "meal_log", date: DATE, time: "08:10", timezone: "Asia/Kolkata", goal: null, height_cm: 182.9,
      entries: [], day_totals: { entries_count: null, consumed: {}, targets: {} }, weight: null, body_measurements: null,
      activity: null, workouts: [], energy_balance: null, hydration_ml: null, sleep: null, wellness: null, supplements: [],
      notes: [], next_steps: [], uncertainties: [], clarification_question: null, ...over,
    }) +
    "\n```";
  const importJson = async (text: string, mode: "new" | "merge" | "replace" = "merge") => {
    const report = parse(text);
    const dup = await checkDuplicates(report, text);
    return commitImport({ report, rawText: text, mode: dup.sameDate.length ? mode : "new", totalsChoice: "calculated", recordWeight: true });
  };

  it("builds a day from one reply per message, updating re-sent entries", async () => {
    const r1 = await importJson(
      reply({
        entries: [entry(1)],
        weight: { weight_kg: 88.2, time: "07:05", measured_today: true },
        sleep: { start: "23:40", end: "07:00", duration_min: null, quality_1_to_5: 4 },
        wellness: { energy: 4, mood: null, stress: null, soreness: null },
        activity: { steps: 900 },
      }),
    );
    expect(r1.added).toMatchObject({ food: 1, weight: true, activity: true });
    expect(r1.extras).toEqual(["sleep", "wellness"]);

    // Lunch, plus a correction to breakfast in the same day.
    const r2 = await importJson(
      reply({
        report_type: "meal_update",
        entries: [entry(1, { meal_name: "Poha with peanuts", calories: 380, fat: 14 }), entry(2, { time: "13:30", meal_category: "lunch", meal_name: "Dal rice", calories: 520, protein: 18, carbs: 80, fat: 12, fiber: 8 })],
        day_totals: { entries_count: 2, consumed: { calories: 900 }, targets: {} },
        activity: { steps: 6400, move_kcal: 310 },
        hydration_ml: 1500,
        wellness: { energy: 3, mood: 4, stress: null, soreness: null },
      }),
    );
    expect(r2.added.food).toBe(1);
    expect(r2.updated).toMatchObject({ food: 1, activity: true });
    const food = await foodOn(DATE);
    expect(food.map((f) => [f.entryNumber, f.mealName, f.calories])).toEqual([
      [1, "Poha with peanuts", 380],
      [2, "Dal rice", 520],
    ]);
    expect(food[0].importId).toBe(r2.importId);
    const imp2 = await selectById<DailyImport>("dailyImports", r2.importId);
    expect(imp2?.calculatedTotals.calories).toBe(900); // the whole day, matching Gemini's running total
    expect(imp2?.warnings).toEqual([]);
    expect(imp2?.metadata).toMatchObject({ format: "json", reportType: "meal_update" });

    const act = await selectFirst<ActivityEntry>("activityEntries", { where: (q) => q.eq("date", DATE) });
    expect(act).toMatchObject({ steps: 6400, moveCalories: 310 });
    const wel = await selectAll<WellnessEntry>("wellnessEntries", { where: (q) => q.eq("date", DATE) });
    expect(wel).toHaveLength(1);
    expect(wel[0]).toMatchObject({ energy: 3, mood: 4 });
    const sleep = await selectAll<SleepEntry>("sleepEntries", { where: (q) => q.eq("date", DATE) });
    expect(sleep[0]).toMatchObject({ durationMin: 440, quality: 4 });

    // Water is a running total: the later reading replaces the earlier one.
    await importJson(reply({ hydration_ml: 2600 }));
    const water = await selectAll<HydrationEntry>("hydrationEntries", { where: (q) => q.eq("date", DATE) });
    expect(water.map((w) => w.amountMl)).toEqual([2600]);
  });

  it("keeps entries the user corrected in EVOLV", async () => {
    await importJson(reply({ entries: [entry(1)] }));
    const [stored] = await foodOn(DATE);
    await updateFoodEntry(stored.id, { calories: 333 });
    const r = await importJson(reply({ report_type: "meal_update", entries: [entry(1, { calories: 400 })] }));
    expect(r.skipped.correctedFood).toBe(1);
    expect((await foodOn(DATE))[0].calories).toBe(333);
  });

  it("stores strength exercises with their sets and does not duplicate the workout", async () => {
    const workout = { name: "Push Day", type: "strength", start_time: "18:30", duration_min: 55, distance_km: null, calories: 310, avg_heart_rate: 118, exercises: [{ name: "Bench Press", muscle_group: "chest", sets: [{ reps: 8, weight_kg: 60 }, { reps: 6, weight_kg: 62.5 }] }] };
    const r = await importJson(reply({ workouts: [workout] }));
    expect(r.added.workouts).toBe(1);
    const sets = await selectAll<WorkoutSet>("workoutSets", { order: [["setNumber", "asc"]] });
    expect(sets.map((s) => [s.setNumber, s.reps, s.weightKg])).toEqual([[1, 8, 60], [2, 6, 62.5]]);
    const again = await importJson(reply({ workouts: [workout], activity: { steps: 9000 } }));
    expect(again.skipped.workouts).toBe(1);
    expect(await countRows("workoutSessions")).toBe(1);
  });

  it("imports the owner's empty-day export (notes only)", async () => {
    const text = JSON.stringify({ schema: "evolv.v1", report_type: "end_of_day_report", date: "2026-11-24", time: "23:59", entries: [], day_totals: { entries_count: 0, consumed: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }, targets: { calories: 2250 } }, weight: null, activity: null, workouts: [], notes: ["No meals logged"], uncertainties: [] });
    const r = await importJson(text);
    expect(r.added).toEqual({ food: 0, workouts: 0, activity: false, weight: false });
    const imp = await selectById<DailyImport>("dailyImports", r.importId);
    expect(imp).toMatchObject({ notes: ["No meals logged"], reportedTotals: { calories: null }, reportedTargets: { calories: 2250 } });
  });

  it("saves the food breakdown and Gemini's analysis", async () => {
    const items = [
      { name: "Poha", brand: null, portion: "1 plate", weight_g: 200, calories: 250, protein: 5, carbs: 45, fat: 5, fiber: 2 },
      { name: "Peanuts", brand: null, portion: "1 tbsp", weight_g: 10, calories: 60, protein: 3, carbs: 2, fat: 5, fiber: 1 },
    ];
    const r = await importJson(
      reply({
        schema: "evolv.v2",
        entries: [entry(1, { calories: 310, protein: 8, carbs: 47, fat: 10, fiber: 3, is_protein_rich: false, fiber_level: "Low", items, assumptions: ["1 tbsp peanuts"] })],
        insights: { strengths: ["Light breakfast"], watchouts: [], next_steps: ["Add eggs"] },
        energy_balance: { bmr_kcal: { min: 1850, max: 1900 }, tdee_kcal: null, net_kcal: null, balance_type: null },
      }),
    );
    const [food] = await foodOn(DATE);
    expect(food.details).toEqual({
      items: [
        { name: "Poha", brand: null, portion: "1 plate", weightG: 200, calories: 250, protein: 5, carbs: 45, fat: 5, fiber: 2 },
        { name: "Peanuts", brand: null, portion: "1 tbsp", weightG: 10, calories: 60, protein: 3, carbs: 2, fat: 5, fiber: 1 },
      ],
      proteinRich: false,
      fiberLevel: "low",
      assumptions: ["1 tbsp peanuts"],
    });
    const imp = await getImport(r.importId);
    expect(imp?.details).toMatchObject({ insights: { strengths: ["Light breakfast"], nextSteps: ["Add eggs"] }, energy: { bmrKcal: { min: 1850, max: 1900 } } });
    // Re-sending the same reply changes nothing, even though jsonb reorders keys.
    const again = await importJson(reply({ schema: "evolv.v2", entries: [entry(1, { calories: 310, protein: 8, carbs: 47, fat: 10, fiber: 3, is_protein_rich: false, fiber_level: "Low", items, assumptions: ["1 tbsp peanuts"] })] }));
    expect(again.updated.food).toBe(0);
    expect(again.skipped.food).toBe(1);
  });

  it("an end-of-day report fills meals whose replies were never imported, without duplicating the rest", async () => {
    await importJson(reply({ entries: [entry(1)] }));
    const r = await importJson(
      reply({
        schema: "evolv.v2",
        report_type: "end_of_day_report",
        entries: [entry(3, { time: "20:30", meal_category: "dinner", meal_name: "Grilled chicken salad", calories: 450, protein: 45, carbs: 15, fat: 22, fiber: 6 })],
        day_totals: {
          entries_count: 3,
          consumed: { calories: 1270, protein: 71, carbs: 145, fat: 42, fiber: 17 },
          targets: {},
          meal_rows: [
            { entry_number: 1, meal_category: "breakfast", meal_name: "Poha", time: "08:00", calories: 300, protein: 8, carbs: 50, fat: 8, fiber: 3 },
            { entry_number: 2, meal_category: "lunch", meal_name: "Dal rice", time: "13:30", calories: 520, protein: 18, carbs: 80, fat: 12, fiber: 8 },
            { entry_number: 3, meal_category: "dinner", meal_name: "Grilled chicken salad", time: "20:30", calories: 450, protein: 45, carbs: 15, fat: 22, fiber: 6 },
          ],
        },
      }),
    );
    expect(r.added.food).toBe(2); // dinner (detailed) + lunch (from the day table)
    expect(r.skipped.food).toBe(1); // breakfast already saved
    const food = await foodOn(DATE);
    expect(food.map((f) => [f.entryNumber, f.mealName, f.mealCategory])).toEqual([
      [1, "Poha", "breakfast"],
      [3, "Grilled chicken salad", "dinner"],
      [2, "Dal rice", "lunch"],
    ]);
    const imp = await selectById<DailyImport>("dailyImports", r.importId);
    expect(imp?.calculatedTotals.calories).toBe(1270);
    expect(imp?.warnings).toEqual([]);
  });

  it("deleteImport removes the extras it created", async () => {
    const r = await importJson(reply({ hydration_ml: 2000, sleep: { start: "23:00", end: "06:30", duration_min: null, quality_1_to_5: 3 }, supplements: [{ name: "Creatine", dose: "5 g", time: "08:00" }], body_measurements: { waist_cm: 92 } }));
    expect(r.extras).toEqual(["body measurements", "water", "sleep", "1 supplement"]);
    await deleteImport(r.importId);
    for (const t of ["hydrationEntries", "sleepEntries", "supplementEntries", "bodyMeasurements", "dailyImports"] as const) {
      expect(await countRows(t)).toBe(0);
    }
  });
});
