import type { TableName } from "@/lib/cloud/tables";

/** One valid record per table, sharing ids so relationships hold. */
export function sampleRecords(): Record<TableName, Record<string, unknown>> {
  const id = () => crypto.randomUUID();
  const importId = id();
  const sessionId = id();
  const exerciseDefId = id();
  const workoutExerciseId = id();
  const recipeId = id();
  const habitId = id();
  const nutrients = { calories: 500, protein: 30.5, carbs: 50, fat: 12.25, fiber: 7 };
  return {
    userProfiles: { id: id(), displayName: "Test", heightCm: 182.9, primaryGoal: "Body recomposition", secondaryGoals: ["Fat loss"], timezone: "Asia/Kolkata", currency: "INR" },
    applicationSettings: { id: id(), theme: "dark", dashboardWidgets: [{ id: "nutrition", visible: true }], dashboardRangeDays: 7, backupReminderDays: 7, calorieTolerancePct: 5 },
    goalVersions: { id: id(), effectiveFrom: "1970-01-01", ...nutrients, steps: 10000, source: "profile", note: null },
    exerciseLibrary: { id: exerciseDefId, name: "Bench press", muscleGroup: "Chest", equipment: "Barbell", category: "compound", builtIn: true },
    dailyImports: {
      id: importId, date: "2026-11-25", rawText: "raw report", contentHash: "h", fingerprint: "f", parserVersion: "1", metadata: { date: "2026-11-25" },
      reportedTotals: nutrients, reportedTargets: {}, calculatedTotals: nutrients, notes: [], uncertainties: [], warnings: [], status: "active", replacedById: null, mode: "new",
    },
    dailyNutritionSummaries: { id: id(), date: "2026-11-25", mode: "reported", totals: nutrients, importId },
    foodEntries: {
      id: id(), date: "2026-11-25", time: "08:30", order: 0, mealCategory: "breakfast", mealName: "Oats", ...nutrients, approximateFields: ["fat"],
      source: "import", importId, corrected: false, correctedFields: [], original: null,
    },
    activityEntries: { id: id(), date: "2026-11-25", moveCalories: 600, steps: 10284, standHours: 12, source: "import", importId, correctedFields: [] },
    workoutSessions: { id: sessionId, date: "2026-11-25", name: "Push", type: "strength", durationMin: 55, source: "manual", importId: null },
    workoutExercises: { id: workoutExerciseId, sessionId, exerciseId: exerciseDefId, name: "Bench press", muscleGroup: "Chest", order: 0 },
    workoutSets: { id: id(), sessionId, workoutExerciseId, setNumber: 1, reps: 8, weightKg: 60 },
    weightEntries: { id: id(), date: "2026-11-25", weightKg: 89.4, source: "manual", importId: null },
    bodyMeasurements: { id: id(), date: "2026-11-25", waistCm: 96, source: "manual" },
    hydrationEntries: { id: id(), date: "2026-11-25", amountMl: 500, source: "manual" },
    sleepEntries: { id: id(), date: "2026-11-25", durationMin: 420, quality: 4, source: "manual" },
    wellnessEntries: { id: id(), date: "2026-11-25", energy: 4, mood: 4 },
    supplementEntries: { id: id(), date: "2026-11-25", name: "Creatine", dose: "5 g" },
    foodLibrary: { id: id(), name: "Greek yogurt", brand: "Epigamia", serving: "100 g", ...nutrients },
    dailyNotes: { id: id(), date: "2026-11-25", note: "Felt good" },
    fitnessGoals: {
      id: id(), type: "strength", startDate: "2026-11-01",
      revisions: [{ at: "2026-11-01T00:00:00.000Z", effectiveFrom: "2026-11-01", status: "active", title: "Bench 100 kg", priority: "primary", metric: { kind: "exercise-e1rm", exercise: "Bench press", unit: "kg" }, target: { min: 100, max: 100 }, targetDate: null, note: null }],
    },
    recipes: { id: recipeId, name: "Dal tadka", currentVersion: 1, archived: false, timesPrepared: 2 },
    recipeVersions: {
      id: id(), recipeId, version: 1,
      data: { version: 1, createdAt: "2026-11-01T00:00:00.000Z", ingredients: [{ name: "Lentils", grams: 100, per100g: { calories: 352 } }], method: "boiled", rawWeightG: 100, cookedWeightG: 300, servings: 2, note: null },
    },
    mealTemplates: { id: id(), name: "Usual breakfast", mealCategory: "breakfast", items: [{ name: "Oats", foodId: null, grams: 40, nutrients: { calories: 150 } }] },
    habits: { id: habitId, name: "Walk after dinner", schedule: { kind: "daily" }, target: null, startDate: "2026-11-01", archivedAt: null, order: 0 },
    habitLogs: { id: id(), habitId, date: "2026-11-25", done: true, rest: false, value: null },
    challenges: { id: id(), kind: "steps", name: "December steps", startDate: "2026-12-01", endDate: "2026-12-31", target: 300000, unit: "steps", competitors: [{ name: "Friend", total: 0 }], notes: null },
    insightFeedback: { id: id(), insightKey: "weekend-intake", fingerprint: "x", kind: "snoozed", until: "2026-12-01" },
    simulationScenarios: { id: id(), name: "10k steps", inputs: { label: "10k steps", steps: 10000, weeks: 12 } },
    workoutPlans: { id: id(), name: "PPL", split: "push-pull-legs", active: true, days: [{ label: "Push", weekday: 1, exercises: [], estimatedMinutes: 8, trimmed: [] }], inputs: {} },
  };
}
