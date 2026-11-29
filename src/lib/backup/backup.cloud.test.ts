import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadFixture } from "@/test/fixtures";
import { actAs, deleteTestUsers, newUser, type TestUser } from "@/test/cloud";
import { legacyDataset } from "@/test/legacy-v1";
import { parseReport } from "@/lib/parser";
import { commitImport } from "@/lib/import/persist";
import { addMeasurement, saveWorkoutSession } from "@/lib/db/repos";
import { startFresh } from "@/lib/account/bootstrap";
import { countRows, selectAll } from "@/lib/cloud/read";
import { TABLE_NAMES } from "@/lib/cloud/tables";
import type { DailyImport } from "@/lib/db/types";
import { clearAllData, createBackup, foodCsv, restoreBackup, toCsv, validateBackupText, workoutCsv, type BackupFile } from "./backup";

const RAW = loadFixture("report-2026-11-25.md");
let user: TestUser;

async function seed() {
  await commitImport({ report: parseReport(RAW, { referenceYear: 2026 }), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: true });
  await addMeasurement({ date: "2026-11-25", waistCm: 96, chestCm: null, armCm: 36, thighCm: null, hipCm: null, bodyFatPct: null, note: null });
  await saveWorkoutSession({
    date: "2026-11-24", startTime: null, name: "Push", type: "strength", durationMin: 55, distanceKm: null, calories: null, avgHeartRate: null, avgSpeedKmh: null, notes: null,
    exercises: [{ exerciseId: null, name: "Bench press", muscleGroup: "Chest", notes: null, sets: [{ reps: 8, weightKg: 60, restSec: null, notes: null }, { reps: 6, weightKg: 65, restSec: null, notes: null }] }],
  });
}

const strip = (b: BackupFile) => Object.fromEntries(TABLE_NAMES.map((t) => [t, b.data[t]]));

beforeEach(async () => {
  user = await newUser("backup");
  actAs(user);
  await startFresh();
});

afterAll(async () => {
  actAs(null);
  await deleteTestUsers();
});

describe("backup round trip", () => {
  it("exports every table and restores it exactly, ids and timestamps included", async () => {
    await seed();
    const backup = await createBackup();
    expect(backup.formatVersion).toBe(2);
    expect(backup.ownerId).toBe(user.id);
    expect(backup.counts.foodEntries).toBe(6);
    expect((backup.data.dailyImports![0] as unknown as DailyImport).rawText).toBe(RAW);
    const text = JSON.stringify(backup);

    await clearAllData();
    expect(await countRows("foodEntries")).toBe(0);
    expect(await countRows("goalVersions")).toBe(1);

    const v = validateBackupText(text);
    expect(v.ok, v.errors.join("; ")).toBe(true);
    const r = await restoreBackup(v.backup!);
    expect(r.idsReissued).toBe(false);
    const again = await createBackup();
    expect(strip(again)).toEqual(strip(backup));
  });

  it("restoring the same backup twice never duplicates anything", async () => {
    await seed();
    const backup = await createBackup();
    await restoreBackup(backup);
    await restoreBackup(backup);
    expect(await countRows("foodEntries")).toBe(6);
    expect(await countRows("workoutSets")).toBe(2);
  });

  it("restores another account's backup with fresh ids, leaving that account untouched", async () => {
    await seed();
    const backup = await createBackup();
    const other = await newUser("backup-other");
    actAs(other);
    const r = await restoreBackup(validateBackupText(JSON.stringify(backup)).backup!);
    expect(r.idsReissued).toBe(true);
    expect(await countRows("foodEntries")).toBe(6);
    const ids = new Set((await selectAll<{ id: string }>("foodEntries")).map((f) => f.id));
    expect(backup.data.foodEntries!.some((f) => ids.has(f.id as string))).toBe(false);
    actAs(user);
    expect(await countRows("foodEntries")).toBe(6);
  });

  it("restores a v1 (IndexedDB era) backup file", async () => {
    const data = legacyDataset();
    const v1: BackupFile = {
      format: "evolv-backup", formatVersion: 1, schemaVersion: 1, appVersion: "1.0.1", exportedAt: new Date().toISOString(),
      counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])), data,
    };
    const v = validateBackupText(JSON.stringify(v1));
    expect(v.ok, v.errors.join("; ")).toBe(true);
    expect(v.warnings.join(" ")).toMatch(/1 food entry refers to an import/);
    const r = await restoreBackup(v.backup!);
    expect(r.linksCleared).toBe(1);
    expect(await countRows("foodEntries")).toBe(data.foodEntries.length);
    expect(await countRows("goalVersions")).toBe(2);
    expect(await countRows("workoutSets")).toBe(3);
  });

  it("rejects corrupted JSON without touching data", async () => {
    await seed();
    const text = JSON.stringify(await createBackup());
    const v = validateBackupText(text.slice(0, text.length - 40));
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toMatch(/not valid JSON/);
    expect(await countRows("foodEntries")).toBe(6);
  });

  it("rejects backups with invalid records, count mismatches or broken links", async () => {
    await seed();
    const b = await createBackup();
    const bad = structuredClone(b);
    (bad.data.foodEntries![0] as Record<string, unknown>).date = "25/11/2026";
    expect(validateBackupText(JSON.stringify(bad)).errors.join(" ")).toMatch(/foodEntries row 1: date/);
    const truncated = structuredClone(b);
    truncated.data.foodEntries!.pop();
    expect(validateBackupText(JSON.stringify(truncated)).errors.join(" ")).toMatch(/header says 6/);
    const orphan = structuredClone(b);
    orphan.data.workoutExercises = [];
    orphan.counts.workoutExercises = 0;
    expect(validateBackupText(JSON.stringify(orphan)).errors.join(" ")).toMatch(/missing exercise/);
    const newer = structuredClone(b);
    newer.schemaVersion = 99;
    expect(validateBackupText(JSON.stringify(newer)).errors.join(" ")).toMatch(/newer than this app/);
    expect(validateBackupText('{"hello":1}').errors[0]).toMatch(/not an EVOLV backup/);
  });

  it("leaves existing data intact when a restore fails part-way (one transaction)", async () => {
    await seed();
    const good = await createBackup();
    const broken = structuredClone(good);
    // A value the database rejects, in the LAST table written: everything before it must roll back.
    (broken.data.weightEntries![0] as Record<string, unknown>).weightKg = 5000;
    await expect(restoreBackup(broken)).rejects.toThrow();
    expect(await countRows("foodEntries")).toBe(6);
    expect(await countRows("workoutSets")).toBe(2);
    expect(await countRows("dailyImports")).toBe(1);
  });
});

describe("CSV", () => {
  it("escapes quotes, commas, newlines and formula prefixes", () => {
    const csv = toCsv(["a", "b"], [['He said "hi", ok', "=SUM(A1)"], ["line\nbreak", -5]]);
    expect(csv).toBe('a,b\r\n"He said ""hi"", ok",\'=SUM(A1)\r\n"line\nbreak",-5\r\n');
  });

  it("exports food and workouts", async () => {
    await seed();
    const food = await foodCsv();
    expect(food.split("\r\n")).toHaveLength(8);
    expect(food).toContain("Masala Oats with Boiled Eggs");
    const w = await workoutCsv();
    expect(w).toContain("Bench press,Chest,1,8,60,480");
    expect(w).toContain("Outdoor Walk,walking");
  });
});
