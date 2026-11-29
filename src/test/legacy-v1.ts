/**
 * The EXACT v1 IndexedDB schema (EVOLV 1.0.x, Dexie), kept only so tests can
 * build a realistic legacy database to migrate from. Dexie is a dev
 * dependency now; the app reads legacy data with the raw IndexedDB API.
 */
import Dexie from "dexie";

export function openV1Database(name = "evolv") {
  const db = new Dexie(name);
  db.version(1).stores({
    userProfiles: "id",
    goalVersions: "id, effectiveFrom",
    dailyImports: "id, date, contentHash, fingerprint, status",
    dailyNutritionSummaries: "id, &date",
    foodEntries: "id, date, [date+order], mealCategory, importId, mealName",
    activityEntries: "id, &date, importId",
    workoutSessions: "id, date, type, importId",
    workoutExercises: "id, sessionId, exerciseId, name",
    workoutSets: "id, sessionId, workoutExerciseId",
    weightEntries: "id, date, importId",
    bodyMeasurements: "id, date",
    exerciseLibrary: "id, &name, muscleGroup",
    applicationSettings: "id",
  });
  return db;
}

const u = () => crypto.randomUUID();
const ts = (d: string, h = 8) => new Date(`${d}T0${h}:15:30.123Z`).toISOString();

/**
 * A realistic v1 dataset: two days of imports (one replaced), corrected and
 * manual food, activity, a strength workout with sets, weights, measurements,
 * two target versions, the library, and one food entry whose import was
 * deleted in v1 (a dangling reference v1 allowed).
 */
export function legacyDataset() {
  const imp1 = `imp_${u()}`;
  const imp1b = `imp_${u()}`;
  const imp2 = `imp_${u()}`;
  const benchDef = `ex_${u()}`;
  const ws = `ws_${u()}`;
  const we = `we_${u()}`;
  const nutr = (c: number, p: number, cb: number, f: number, fi: number) => ({ calories: c, protein: p, carbs: cb, fat: f, fiber: fi });
  const food = (date: string, order: number, name: string, n: ReturnType<typeof nutr>, extra: Record<string, unknown> = {}) => ({
    id: `food_${u()}`, date, time: `0${8 + order}:00`.slice(-5), order, entryNumber: order + 1, mealCategory: "lunch", mealLabel: null, mealName: name,
    description: null, quantity: null, brand: null, ...n, foodScore: 7, foodScoreScale: 10, approximateFields: [], source: "import", importId: imp1b,
    corrected: false, correctedFields: [], original: null, notes: null, createdAt: ts(date), updatedAt: ts(date), ...extra,
  });
  const report = (id: string, date: string, status: "active" | "replaced", replacedById: string | null) => ({
    id, date, rawText: `## Report ${date}\n**Meal:** Oats — 345 kcal\n${"x".repeat(50)}`, contentHash: `hash-${id}`, fingerprint: `fp-${date}`, parserVersion: "1.3.0",
    metadata: { date, dayOfWeek: "Tuesday", timezone: "Asia/Kolkata", goal: "Recomposition", weightKg: 90, heightCm: 182.9 },
    reportedTotals: nutr(1757, 80.5, 224.6, 57.5, 16.5), reportedTargets: nutr(2250, 155, 220, 70, 32), calculatedTotals: nutr(1757, 80.5, 224.6, 57.5, 16.5),
    energyBalanceText: "Est. Net Balance: −493 kcal", energyBalanceKcal: -493, notes: ["note"], uncertainties: [], warnings: [], status, replacedById, mode: status === "replaced" ? "new" : "replace",
    createdAt: ts(date, 9), updatedAt: ts(date, 9),
  });
  return {
    userProfiles: [{
      id: "primary", displayName: "Yash", dateOfBirth: null, ageYears: 28, sex: "male", heightCm: 182.9, primaryGoal: "Body recomposition",
      secondaryGoals: ["Fat loss", "Muscle gain"], activityDevice: "Apple Watch", country: "India", timezone: "Asia/Kolkata", currency: "INR",
      fitnessExperience: "intermediate", activityLevel: "moderate", dietaryPreferences: null, foodAllergies: null, foodRestrictions: null,
      workoutPreferences: null, targetTimeline: null, maintenanceCaloriesOverride: 2600, createdAt: ts("2026-11-01"), updatedAt: ts("2026-11-20"),
    }],
    goalVersions: [
      { id: `goal_${u()}`, effectiveFrom: "1970-01-01", ...nutr(2250, 155, 220, 70, 32), steps: null, moveCalories: null, exerciseMinutes: null, standHours: null, targetWeightKg: null, targetWaistCm: null, note: "Initial", source: "profile", createdAt: ts("2026-11-01"), updatedAt: ts("2026-11-01") },
      { id: `goal_${u()}`, effectiveFrom: "2026-11-20", ...nutr(2100, 160, 200, 65, 32), steps: 10000, moveCalories: 600, exerciseMinutes: 60, standHours: 12, targetWeightKg: 82, targetWaistCm: 86, note: "Cut", source: "manual", createdAt: ts("2026-11-20"), updatedAt: ts("2026-11-20") },
    ],
    dailyImports: [report(imp1, "2026-11-24", "replaced", imp1b), report(imp1b, "2026-11-24", "active", null), report(imp2, "2026-11-25", "active", null)],
    dailyNutritionSummaries: [{ id: `sum_${u()}`, date: "2026-11-24", mode: "reported", totals: nutr(1757, 80.5, 224.6, 57.5, 16.5), importId: imp1b, createdAt: ts("2026-11-24"), updatedAt: ts("2026-11-24") }],
    foodEntries: [
      food("2026-11-24", 0, "Masala Oats with Boiled Eggs", nutr(345, 21.5, 38, 11.5, 6), { approximateFields: ["fat"] }),
      food("2026-11-24", 1, "Chicken Tikka with Mixed Veg Sabzi", nutr(360, 42, 12, 15.25, 4), {
        corrected: true, correctedFields: ["calories"], original: { calories: 337, mealName: "Chicken Tikka with Mixed Veg Sabzi" }, updatedAt: ts("2026-11-26"),
      }),
      food("2026-11-24", 2, "Green tea", nutr(2, 0, 0, 0, 0), { source: "manual", importId: null }),
      food("2026-11-25", 0, "Poha", nutr(250, 6, 45, 6, 3), { importId: imp2 }),
      food("2026-11-25", 1, "Paneer bhurji", nutr(0.1 + 0.2, 18.75, 6, 20, 1), { importId: imp2 }),
      // Its import was deleted in v1; v1 kept the entry.
      food("2026-11-23", 0, "Banana", nutr(105, 1.3, 27, 0.4, 3.1), { importId: `imp_${u()}` }),
    ],
    activityEntries: [{ id: `act_${u()}`, date: "2026-11-24", moveCalories: 730, moveGoal: 500, exerciseMinutes: 80, exerciseGoal: 60, standHours: 12, standGoal: 12, steps: 10509, distanceKm: 8.32, source: "import", importId: imp1b, corrected: true, correctedFields: ["steps"], notes: null, createdAt: ts("2026-11-24"), updatedAt: ts("2026-11-25") }],
    workoutSessions: [{ id: ws, date: "2026-11-24", startTime: "18:30", name: "Push day", type: "strength", durationMin: 55, distanceKm: null, calories: 320, avgHeartRate: 128, avgSpeedKmh: null, notes: null, source: "manual", importId: null, createdAt: ts("2026-11-24"), updatedAt: ts("2026-11-24") }],
    workoutExercises: [{ id: we, sessionId: ws, exerciseId: benchDef, name: "Bench press", muscleGroup: "Chest", order: 0, notes: null, createdAt: ts("2026-11-24"), updatedAt: ts("2026-11-24") }],
    workoutSets: [1, 2, 3].map((n) => ({ id: `set_${u()}`, sessionId: ws, workoutExerciseId: we, setNumber: n, reps: 8, weightKg: 60 + n * 2.5, restSec: 90, notes: null, createdAt: ts("2026-11-24"), updatedAt: ts("2026-11-24") })),
    weightEntries: [
      { id: `w_${u()}`, date: "2026-11-01", time: null, weightKg: 90, source: "profile", importId: null, note: "Starting weight from profile setup", createdAt: ts("2026-11-01"), updatedAt: ts("2026-11-01") },
      { id: `w_${u()}`, date: "2026-11-24", time: "07:10", weightKg: 89.35, source: "import", importId: imp1b, note: null, createdAt: ts("2026-11-24"), updatedAt: ts("2026-11-24") },
    ],
    bodyMeasurements: [{ id: `m_${u()}`, date: "2026-11-24", waistCm: 96.5, chestCm: 104, armCm: 36, thighCm: null, hipCm: null, bodyFatPct: 22.4, source: "manual", note: null, createdAt: ts("2026-11-24"), updatedAt: ts("2026-11-24") }],
    exerciseLibrary: [
      { id: benchDef, name: "Bench press", muscleGroup: "Chest", equipment: "Barbell", category: "compound", builtIn: true, createdAt: ts("2026-11-01"), updatedAt: ts("2026-11-01") },
      { id: `ex_${u()}`, name: "Squat", muscleGroup: "Legs", equipment: "Barbell", category: "compound", builtIn: true, createdAt: ts("2026-11-01"), updatedAt: ts("2026-11-01") },
      { id: `ex_${u()}`, name: "Cable fly", muscleGroup: "Chest", equipment: "Cable", category: "isolation", builtIn: false, createdAt: ts("2026-11-10"), updatedAt: ts("2026-11-10") },
    ],
    applicationSettings: [{ id: "app", theme: "light", dashboardWidgets: [{ id: "nutrition", visible: true }, { id: "weight", visible: false }], dashboardRangeDays: 14, lastBackupAt: ts("2026-11-22"), backupReminderDays: 7, calorieTolerancePct: 5, createdAt: ts("2026-11-01"), updatedAt: ts("2026-11-22") }],
  };
}

export async function writeLegacyDatabase(data: ReturnType<typeof legacyDataset>, name = "evolv") {
  const db = openV1Database(name);
  await db.open();
  await db.transaction("rw", db.tables, async () => {
    for (const [table, rows] of Object.entries(data)) await db.table(table).bulkAdd(rows);
  });
  db.close();
}
