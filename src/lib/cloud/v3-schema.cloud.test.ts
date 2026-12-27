/**
 * V3 schema rules, against the local Supabase stack with synthetic users:
 * append-only goal history, immutable recipe versions, owner isolation of
 * the new tables, V2-backup compatibility and account deletion.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actAs, deleteTestUsers, newUser, type TestUser } from "@/test/cloud";
import { sampleRecords } from "@/test/sample-records";
import { startFresh } from "@/lib/account/bootstrap";
import { countRows, selectAll } from "@/lib/cloud/read";
import { Tx } from "@/lib/cloud/tx";
import { V2_TABLE_NAMES, TABLE_NAMES } from "@/lib/cloud/tables";
import { createBackup, restoreBackup, validateBackupText, type BackupFile } from "@/lib/backup/backup";
import type { FitnessGoalRecord, RecipeVersionRecord } from "@/lib/db/types";

const V3 = TABLE_NAMES.filter((t) => !V2_TABLE_NAMES.includes(t));
let a: TestUser;
let b: TestUser;

beforeAll(async () => {
  a = await newUser("v3a");
  b = await newUser("v3b");
  actAs(a);
  await startFresh();
});

afterAll(async () => {
  actAs(null);
  await deleteTestUsers();
});

async function seedV3() {
  const s = sampleRecords();
  const tx = new Tx();
  for (const t of V3) tx.insert(t, s[t]);
  await tx.commit();
  return s;
}

describe("V3 schema", () => {
  it("stores every V3 table and keeps it private to its owner", async () => {
    actAs(a);
    const s = await seedV3();
    for (const t of V3) expect(await countRows(t), t).toBe(1);
    actAs(b);
    for (const t of V3) expect(await countRows(t), t).toBe(0);
    // Another user cannot write into a's rows: the update matches nothing under RLS.
    const tx = new Tx().update("habits", s.habits.id as string, { name: "hijacked" });
    await expect(tx.commit()).rejects.toThrow();
    actAs(a);
    expect((await selectAll<{ name: string }>("habits"))[0].name).toBe("Walk after dinner");
  });

  it("only lets a goal's history grow", async () => {
    actAs(a);
    const [g] = await selectAll<FitnessGoalRecord>("fitnessGoals");
    const added = [...g.revisions, { ...g.revisions[0], at: "2026-12-01T00:00:00.000Z", effectiveFrom: "2026-12-01", status: "paused" as const }];
    await new Tx().update("fitnessGoals", g.id, { revisions: added }).commit();
    expect((await selectAll<FitnessGoalRecord>("fitnessGoals"))[0].revisions).toHaveLength(2);
    const rewritten = [{ ...g.revisions[0], title: "Something else" }, added[1]];
    await expect(new Tx().update("fitnessGoals", g.id, { revisions: rewritten }).commit()).rejects.toThrow(/history cannot be changed/);
    await expect(new Tx().update("fitnessGoals", g.id, { revisions: [g.revisions[0]] }).commit()).rejects.toThrow(/history cannot be changed/);
  });

  it("never edits a saved recipe version", async () => {
    actAs(a);
    const [v] = await selectAll<RecipeVersionRecord>("recipeVersions");
    await expect(new Tx().update("recipeVersions", v.id, { data: { ...v.data, servings: 4 } }).commit()).rejects.toThrow(/cannot be edited/);
  });

  it("round-trips V3 data through a backup (restore may write whole histories)", async () => {
    actAs(a);
    const backup = await createBackup();
    expect(backup.counts.fitnessGoals).toBe(1);
    const v = validateBackupText(JSON.stringify(backup));
    expect(v.ok, v.errors.join("; ")).toBe(true);
    await restoreBackup(v.backup!);
    const [g] = await selectAll<FitnessGoalRecord>("fitnessGoals");
    expect(g.revisions).toHaveLength(2);
    expect(await countRows("habitLogs")).toBe(1);
  });

  it("still restores a V2 (format 2) backup that has no V3 sections", async () => {
    actAs(a);
    const backup = await createBackup();
    const v2: BackupFile = { ...backup, formatVersion: 2, schemaVersion: 2, data: Object.fromEntries(V2_TABLE_NAMES.map((t) => [t, backup.data[t]!])), counts: Object.fromEntries(V2_TABLE_NAMES.map((t) => [t, backup.counts[t]!])) };
    const v = validateBackupText(JSON.stringify(v2));
    expect(v.ok, v.errors.join("; ")).toBe(true);
    await restoreBackup(v.backup!);
    for (const t of V3) expect(await countRows(t), t).toBe(0);
    expect(await countRows("goalVersions")).toBeGreaterThan(0);
  });

  it("deletes an account and all of its rows only with the exact confirmation", async () => {
    const c = await newUser("v3c");
    actAs(c);
    await startFresh();
    await seedV3();
    const wrong = await c.client.rpc("evolv_delete_account", { confirm: "yes" });
    expect(wrong.error?.message).toMatch(/DELETE MY ACCOUNT/);
    expect(await countRows("habits")).toBe(1);
    const ok = await c.client.rpc("evolv_delete_account", { confirm: "DELETE MY ACCOUNT" });
    expect(ok.error, JSON.stringify(ok.error)).toBeNull();
    // The session's user no longer exists; a fresh read as b still sees only b's rows.
    actAs(b);
    expect(await countRows("habits")).toBe(0);
  });
});
