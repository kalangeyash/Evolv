/**
 * One-time move of the v1 IndexedDB database to the signed-in cloud account.
 *
 *   prepare → (user reviews counts and conflicts) → run → verify → (user
 *   confirms) → delete local copy
 *
 * Safe to retry at any point: uploads are idempotent upserts, and nothing is
 * deleted locally until the cloud copy has been verified and the user says so.
 */
import { getSupabase } from "@/lib/supabase/client";
import { initialGoals, initialProfile, initialSettings } from "@/lib/db/seed";
import { selectFirst } from "@/lib/cloud/read";
import { Tx } from "@/lib/cloud/tx";
import { updateSettings } from "@/lib/db/repos";
import { nowIso } from "@/lib/utils/ids";
import { TABLE_NAMES } from "@/lib/cloud/tables";
import { buildPlan, type ConflictPolicy, type Dataset, type MigrationPlan } from "./plan";
import { fetchCloudDays, fetchCloudSnapshot, uploadPlan, verifyPlan, type MigrationReport, type UploadProgress } from "./run";
import { readLegacyDatabase, readMarker, writeMarker } from "./legacy-indexeddb";

export async function currentUserId(): Promise<string> {
  const { data } = await getSupabase().auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error("Sign in before migrating.");
  return id;
}

export interface PreparedMigration {
  dataset: Dataset;
  plan: MigrationPlan;
  /** Records already in the cloud account before migrating. */
  cloudRecords: number;
}

export async function prepareMigration(dataset: Dataset, policy: ConflictPolicy, opts: { remapAll?: boolean } = {}): Promise<PreparedMigration> {
  const userId = await currentUserId();
  const [snapshot, days] = await Promise.all([fetchCloudSnapshot(), fetchCloudDays()]);
  const marker = readMarker();
  // Data from this browser already moved into a DIFFERENT account keeps its
  // original ids there; give it account-specific ids here instead.
  const remapAll = opts.remapAll ?? (!!marker && marker.userId !== userId);
  const plan = await buildPlan(dataset, snapshot, { userId, policy, remapAll }, days);
  const cloudRecords = Object.values(snapshot).reduce((n, rows) => n + (rows?.length ?? 0), 0);
  return { dataset, plan, cloudRecords };
}

export async function prepareLegacyMigration(policy: ConflictPolicy): Promise<PreparedMigration | null> {
  const dataset = await readLegacyDatabase();
  if (!dataset) return null;
  return prepareMigration(dataset, policy);
}

/** Make sure the account has a profile, settings and at least one target set. */
async function ensureEssentials() {
  const now = nowIso();
  const [profile, settings, goal] = await Promise.all([
    selectFirst("userProfiles", { fields: [] }),
    selectFirst("applicationSettings", { fields: [] }),
    selectFirst("goalVersions", { fields: [] }),
  ]);
  const tx = new Tx();
  if (!profile) tx.insertIgnore("userProfiles", [initialProfile(now) as unknown as Record<string, unknown>]);
  if (!settings) tx.insertIgnore("applicationSettings", [initialSettings(now) as unknown as Record<string, unknown>]);
  if (!goal) tx.insertIgnore("goalVersions", [initialGoals(now) as unknown as Record<string, unknown>]);
  await tx.commit();
}

export async function runMigration(prepared: PreparedMigration, onProgress?: (p: UploadProgress) => void): Promise<MigrationReport> {
  await uploadPlan(prepared.plan, onProgress);
  await ensureEssentials();
  const report = await verifyPlan(prepared.plan);
  if (report.ok) {
    const counts = Object.fromEntries(TABLE_NAMES.map((t) => [t, prepared.plan.sourceCounts[t]]).filter(([, n]) => (n as number) > 0));
    await updateSettings({
      legacyMigration: {
        migratedAt: nowIso(),
        verified: true,
        counts,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 200) : null,
      },
    });
    writeMarker({ userId: prepared.plan.userId, migratedAt: nowIso(), verified: true, deleted: false });
  }
  return report;
}

/** Human-readable migration report for download. Contains counts and ids only, never record contents. */
export function reportToText(report: MigrationReport): string {
  const lines = [
    `EVOLV migration report — ${report.checkedAt}`,
    `Result: ${report.ok ? "VERIFIED" : "PROBLEMS FOUND"}`,
    "",
    "Table                      source  written  kept-cloud  found  missing  mismatched",
    ...report.tables
      .filter((t) => t.source || t.planned || t.keptCloud)
      .map((t) => `${t.table.padEnd(26)} ${String(t.source).padStart(6)} ${String(t.planned).padStart(8)} ${String(t.keptCloud).padStart(11)} ${String(t.found).padStart(6)} ${String(t.missing.length).padStart(8)} ${String(t.mismatched.length).padStart(11)}`),
    "",
    `Relationships checked: ${report.relationships.checked}, broken: ${report.relationships.broken.length}`,
    `Days with food checked: ${report.nutrition.days}, totals mismatched: ${report.nutrition.mismatchedDays.length}`,
  ];
  for (const d of report.danglingRefs) lines.push(`Cleared ${d.count} reference(s) in ${d.table}.${d.field} to records missing from the source.`);
  for (const o of report.orphansDropped) lines.push(`Skipped ${o.count} ${o.table} row(s) whose workout was not migrated.`);
  if (report.supersededImports) lines.push(`${report.supersededImports} day(s) were already imported in your account: the old report text was kept (marked replaced) and its records were not added again.`);
  for (const a of report.alreadyInAccount) lines.push(`Not added again (already in your account): ${a.count} ${a.table}.`);
  const kept = report.conflicts.filter((c) => c.winner === "cloud").length;
  const replaced = report.conflicts.filter((c) => c.winner === "incoming").length;
  if (report.conflicts.length) lines.push(`Conflicts: ${replaced} resolved in favour of this device, ${kept} in favour of the cloud copy.`);
  for (const t of report.tables) {
    for (const m of t.mismatched.slice(0, 20)) lines.push(`MISMATCH ${t.table} ${m.id}: ${m.fields.join(", ")}`);
    for (const id of t.missing.slice(0, 20)) lines.push(`MISSING ${t.table} ${id}`);
  }
  for (const b of report.relationships.broken.slice(0, 20)) lines.push(`BROKEN LINK ${b.table} ${b.id}.${b.field}`);
  for (const d of report.nutrition.mismatchedDays.slice(0, 20)) lines.push(`TOTALS ${d.date} ${d.nutrient}: expected ${d.expected}, cloud ${d.actual}`);
  return lines.join("\n") + "\n";
}
