/**
 * Legacy IndexedDB → Supabase migration, against a real Supabase stack.
 * The source is a genuine v1 Dexie database (fake-indexeddb in Node).
 */
import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { actAs, deleteTestUsers, newUser, sameUserOnAnotherDevice, type TestUser } from "@/test/cloud";
import { legacyDataset, writeLegacyDatabase } from "@/test/legacy-v1";
import { countRows, selectAll, selectById, selectFirst } from "@/lib/cloud/read";
import { TABLE_NAMES, type TableName } from "@/lib/cloud/tables";
import { Tx } from "@/lib/cloud/tx";
import type { AppSettings, DailyImport, FoodEntry, UserProfile, WorkoutExercise } from "@/lib/db/types";
import { startFresh } from "@/lib/account/bootstrap";
import { updateFoodEntry } from "@/lib/db/repos";
import { deleteLegacyDatabase, legacyDatabaseExists, readLegacyDatabase } from "./legacy-indexeddb";
import { embeddedUuid } from "./plan";
import { prepareLegacyMigration, prepareMigration, runMigration } from "./migrate";
import { uploadPlan } from "./run";

let user: TestUser;
let legacy: ReturnType<typeof legacyDataset>;

beforeEach(async () => {
  await deleteLegacyDatabase();
  legacy = legacyDataset();
  await writeLegacyDatabase(legacy);
  user = await newUser("migrate");
  actAs(user);
});

afterAll(async () => {
  actAs(null);
  await deleteLegacyDatabase();
  await deleteTestUsers();
});

const allCounts = async () => Object.fromEntries(await Promise.all(TABLE_NAMES.map(async (t) => [t, await countRows(t)] as const)));

describe("legacy reader", () => {
  it("reads every v1 table exactly as stored, and never creates a database", async () => {
    const ds = await readLegacyDatabase();
    expect(ds!.foodEntries).toHaveLength(legacy.foodEntries.length);
    expect(ds!.userProfiles![0]).toEqual(legacy.userProfiles[0]);
    await deleteLegacyDatabase();
    expect(await legacyDatabaseExists()).toBe(false);
    expect(await readLegacyDatabase()).toBeNull();
    expect(await legacyDatabaseExists()).toBe(false); // reading did not create it
  });
});

describe("migration", () => {
  it("moves every record, preserving ids, timestamps, reports, corrections, goals and relationships", async () => {
    const prepared = await prepareLegacyMigration("newer");
    const report = await runMigration(prepared!);
    expect(report.ok, JSON.stringify(report, null, 1)).toBe(true);

    // Counts per table (one dangling-import food entry keeps its row, link cleared).
    const counts = await allCounts();
    for (const t of Object.keys(legacy) as TableName[]) {
      expect(counts[t], t).toBe((legacy as Record<string, unknown[]>)[t].length);
    }
    expect(report.danglingRefs).toEqual([{ table: "foodEntries", field: "importId", count: 1 }]);

    // Original UUIDs and timestamps.
    const corrected = legacy.foodEntries[1];
    const cloudFood = await selectById<FoodEntry>("foodEntries", embeddedUuid(corrected.id)!);
    expect(cloudFood).toMatchObject({
      mealName: corrected.mealName, calories: 360, corrected: true, correctedFields: ["calories"],
      original: { calories: 337, mealName: corrected.mealName }, createdAt: corrected.createdAt, updatedAt: corrected.updatedAt,
      fat: 15.25,
    });
    // Exact numeric round trip (no float drift in NUMERIC columns).
    const paneer = await selectById<FoodEntry>("foodEntries", embeddedUuid(legacy.foodEntries[4].id)!);
    expect(paneer!.calories).toBe(0.1 + 0.2);

    // Raw report text, replaced-import chain.
    const [replaced, active] = legacy.dailyImports;
    const old = await selectById<DailyImport>("dailyImports", embeddedUuid(replaced.id)!);
    expect(old).toMatchObject({ status: "replaced", replacedById: embeddedUuid(active.id), rawText: replaced.rawText, createdAt: replaced.createdAt });

    // Singletons get a cloud id but keep their values.
    const profile = await selectFirst<UserProfile>("userProfiles");
    expect(profile).toMatchObject({ displayName: "Yash", sex: "male", maintenanceCaloriesOverride: 2600, secondaryGoals: ["Fat loss", "Muscle gain"] });
    const settings = await selectFirst<AppSettings>("applicationSettings");
    expect(settings).toMatchObject({ theme: "light", dashboardRangeDays: 14 });
    expect(settings!.legacyMigration).toMatchObject({ verified: true });

    // Goal history kept.
    expect(await countRows("goalVersions")).toBe(2);

    // Workout chain intact.
    const ex = await selectAll<WorkoutExercise>("workoutExercises");
    expect(ex[0]).toMatchObject({ sessionId: embeddedUuid(legacy.workoutSessions[0].id), exerciseId: embeddedUuid(legacy.exerciseLibrary[0].id) });
    expect(report.nutrition.days).toBe(3);
    expect(report.relationships.broken).toEqual([]);
  });

  it("is safe to retry after failing midway, without creating duplicates", async () => {
    const prepared = await prepareLegacyMigration("newer");
    // Simulate the connection dropping right after food entries were uploaded.
    await expect(
      uploadPlan(prepared!.plan, (p) => {
        if (p.table === "foodEntries") throw new Error("network lost");
      }),
    ).rejects.toThrow("network lost");
    expect(await countRows("workoutSets")).toBe(0);
    expect(await countRows("foodEntries")).toBeGreaterThan(0);

    const retry = await prepareLegacyMigration("newer");
    const report = await runMigration(retry!);
    expect(report.ok).toBe(true);
    expect(await countRows("foodEntries")).toBe(legacy.foodEntries.length);
    expect(await countRows("workoutSets")).toBe(3);

    // And a third run after success changes nothing.
    const again = await prepareLegacyMigration("newer");
    const before = await allCounts();
    const r3 = await runMigration(again!);
    expect(r3.ok).toBe(true);
    expect(await allCounts()).toEqual({ ...before });
  });

  it("never overwrites a newer edit made on another device after migrating", async () => {
    await runMigration((await prepareLegacyMigration("newer"))!);
    const phone = await sameUserOnAnotherDevice(user);
    actAs(phone);
    const id = embeddedUuid(legacy.foodEntries[0].id)!;
    await updateFoodEntry(id, { calories: 999 });
    actAs(user);
    const r = await runMigration((await prepareLegacyMigration("newer"))!);
    expect(r.ok).toBe(true);
    expect((await selectById<FoodEntry>("foodEntries", id))!.calories).toBe(999);
  });

  it("merges into an account that was started fresh, mapping onto existing defaults", async () => {
    await startFresh();
    const prepared = await prepareLegacyMigration("incoming");
    const conflictsByTable = new Set(prepared!.plan.conflicts.map((c) => c.table));
    expect(conflictsByTable).toEqual(new Set(["userProfiles", "applicationSettings", "goalVersions", "exerciseLibrary"]));
    const report = await runMigration(prepared!);
    expect(report.ok, JSON.stringify(report.tables.filter((t) => t.missing.length || t.mismatched.length))).toBe(true);
    expect(await countRows("userProfiles")).toBe(1);
    expect(await countRows("goalVersions")).toBe(2);
    // 12 defaults; "Bench press" and "Squat" matched existing names, "Cable fly" was added.
    expect(await countRows("exerciseLibrary")).toBe(13);
    expect((await selectFirst<UserProfile>("userProfiles"))!.displayName).toBe("Yash");
    // The workout now points at the account's existing "Bench press".
    const bench = (await selectAll<{ id: string; name: string }>("exerciseLibrary")).find((e) => e.name === "Bench press")!;
    expect((await selectAll<WorkoutExercise>("workoutExercises"))[0].exerciseId).toBe(bench.id);
  });

  it("with the default policy, real data still replaces untouched 'Start fresh' defaults", async () => {
    await startFresh();
    const report = await runMigration((await prepareLegacyMigration("newer"))!);
    expect(report.ok).toBe(true);
    expect(await selectFirst<UserProfile>("userProfiles")).toMatchObject({ displayName: "Yash", maintenanceCaloriesOverride: 2600 });
    expect(await selectFirst<AppSettings>("applicationSettings")).toMatchObject({ theme: "light", dashboardRangeDays: 14 });
    const initial = (await selectAll<{ effectiveFrom: string; note: string }>("goalVersions")).find((g) => g.effectiveFrom === "1970-01-01");
    expect(initial!.note).toBe("Initial");
  });

  it("but an edited cloud profile is kept when it is newer", async () => {
    await startFresh();
    const { updateProfile } = await import("@/lib/db/repos");
    await updateProfile({ displayName: "Edited on phone" });
    const report = await runMigration((await prepareLegacyMigration("newer"))!);
    expect(report.ok).toBe(true);
    expect((await selectFirst<UserProfile>("userProfiles"))!.displayName).toBe("Edited on phone");
  });

  it("does not duplicate a day whose report was already imported in the account", async () => {
    await startFresh();
    const { commitImport } = await import("@/lib/import/persist");
    const { parseReport } = await import("@/lib/parser");
    const { loadFixture } = await import("@/test/fixtures");
    const RAW = loadFixture("report-2026-11-25.md");
    const cloudImport = await commitImport({ report: parseReport(RAW, { referenceYear: 2026 }), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: false });
    // The same day re-entered by hand in v1 *and* in the cloud.
    const legacyTea = legacy.foodEntries[2]; // manual "Green tea" on 24 Nov
    const { addFoodEntry } = await import("@/lib/db/repos");
    await addFoodEntry({ date: legacyTea.date, time: legacyTea.time, mealCategory: "lunch", mealLabel: null, mealName: legacyTea.mealName, description: null, quantity: null, brand: null, foodScore: null, foodScoreScale: null, notes: null, calories: 2, protein: 0, carbs: 0, fat: 0, fiber: 0 });

    const prepared = await prepareLegacyMigration("newer");
    expect(prepared!.plan.supersededImports).toBe(1);
    const report = await runMigration(prepared!);
    expect(report.ok).toBe(true);
    // 25 Nov: the account's 6 imported meals only; the old import's 2 meals are not added.
    expect(await countRows("foodEntries", (q) => q.eq("date", "2026-11-25"))).toBe(6);
    // The old 25 Nov report text is preserved, marked as replaced by the account's import.
    const old = await selectById<DailyImport>("dailyImports", embeddedUuid(legacy.dailyImports[2].id)!);
    expect(old).toMatchObject({ status: "replaced", replacedById: cloudImport.importId, rawText: legacy.dailyImports[2].rawText });
    // The manual green tea is not duplicated.
    expect(await countRows("foodEntries", (q) => q.eq("date", "2026-11-24").eq("meal_name", "Green tea"))).toBe(1);
    // Days not in the account still arrive.
    expect(await countRows("foodEntries", (q) => q.eq("date", "2026-11-23"))).toBe(1);
  });

  it("gives account-specific ids when the same data goes into a second account", async () => {
    await runMigration((await prepareLegacyMigration("newer"))!);
    const other = await newUser("migrate-other");
    actAs(other);
    const ds = await readLegacyDatabase();
    const prepared = await prepareMigration(ds!, "newer", { remapAll: true });
    const report = await runMigration(prepared);
    expect(report.ok).toBe(true);
    expect(await countRows("foodEntries")).toBe(legacy.foodEntries.length);
    // First account untouched.
    actAs(user);
    expect(await countRows("foodEntries")).toBe(legacy.foodEntries.length);
  });

  it("refuses to write a record whose values the database rejects, leaving the chunk untouched", async () => {
    const prepared = await prepareLegacyMigration("newer");
    prepared!.plan.data.weightEntries[0].weightKg = -1;
    await expect(uploadPlan(prepared!.plan)).rejects.toThrow();
    expect(await countRows("weightEntries")).toBe(0);
    // Earlier tables were written; a corrected retry completes the job.
    const fixed = await prepareLegacyMigration("newer");
    expect((await runMigration(fixed!)).ok).toBe(true);
  });

  it("writes nothing when there is no legacy database", async () => {
    await deleteLegacyDatabase();
    expect(await prepareLegacyMigration("newer")).toBeNull();
    await new Tx().commit();
    expect(await countRows("foodEntries")).toBe(0);
  });
});
