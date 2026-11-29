import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadFixture } from "@/test/fixtures";
import { actAs, deleteTestUsers, newUser } from "@/test/cloud";
import { parseReport } from "@/lib/parser";
import { checkDuplicates, commitImport, deleteImport, getImportRawText, ImportBlockedError } from "./persist";
import { addFoodEntry, updateFoodEntry, deleteFoodEntry } from "@/lib/db/repos";
import { dayNutrition } from "@/lib/analytics/nutrition";
import { startFresh } from "@/lib/account/bootstrap";
import { countRows, selectAll, selectById, selectFirst } from "@/lib/cloud/read";
import { Tx } from "@/lib/cloud/tx";
import type { ActivityEntry, DailyImport, DailyNutritionSummary, FoodEntry, GoalVersion, UserProfile, WeightEntry } from "@/lib/db/types";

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
    expect(profile).toMatchObject({ heightCm: 182.9, primaryGoal: "Body recomposition", timezone: "Asia/Kolkata", sex: null, dateOfBirth: null });
    const goals = await selectAll<GoalVersion>("goalVersions");
    expect(goals).toHaveLength(1);
    expect(goals[0]).toMatchObject({ calories: 2250, protein: 155, carbs: 220, fat: 70, fiber: 32, effectiveFrom: "1970-01-01" });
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
