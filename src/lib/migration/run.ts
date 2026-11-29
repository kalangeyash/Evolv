/**
 * Upload a migration plan and prove it arrived intact.
 *
 * Upload is chunked and idempotent: each chunk is an upsert by id with the
 * original timestamps preserved, so a migration interrupted halfway can be
 * re-run and simply finishes the job — it never creates duplicates.
 *
 * Verification reads everything back from the cloud and checks, per table,
 * that every record is present with identical values, that every reference
 * points at an existing record, and that each day's nutrition totals match.
 */
import { NUTRIENT_KEYS } from "@/lib/db/types";
import { selectAll } from "@/lib/cloud/read";
import { toRow } from "@/lib/cloud/mapper";
import { Tx } from "@/lib/cloud/tx";
import { INSERT_ORDER, TABLES, TABLE_NAMES, type TableName } from "@/lib/cloud/tables";
import { foodSignature, naturalKeyOf, type CloudDayContext, type CloudSnapshot, type MigrationPlan } from "./plan";

type Rec = Record<string, unknown>;

/** How to recognise rows that "Start fresh" created (see isUntouchedDefault). */
const SEED_MARKER: Partial<Record<TableName, { field: string; test: (r: Rec) => boolean }>> = {
  userProfiles: { field: "primaryGoal", test: () => true },
  applicationSettings: { field: "theme", test: () => true },
  goalVersions: { field: "source", test: (r) => r.source === "profile" },
  exerciseLibrary: { field: "builtIn", test: (r) => r.builtIn === true },
};

/** Ids, last-edit times and natural keys of what the account already holds. */
export async function fetchCloudSnapshot(tables: readonly TableName[] = TABLE_NAMES): Promise<CloudSnapshot> {
  const snap: CloudSnapshot = {};
  for (const t of tables) {
    const keyFields = TABLES[t].naturalKey?.keys ?? [];
    const seedField = SEED_MARKER[t];
    const rows = await selectAll<Rec>(t, { fields: seedField ? [...keyFields, seedField.field] : keyFields });
    snap[t] = rows.map((r) => ({
      id: String(r.id),
      updatedAt: (r.updatedAt as string) ?? null,
      createdAt: (r.createdAt as string) ?? null,
      key: naturalKeyOf(t, r),
      seeded: seedField ? seedField.test(r) : false,
    }));
  }
  return snap;
}

/** Days that already have a report or meals in the account (see CloudDayContext). */
export async function fetchCloudDays(): Promise<CloudDayContext> {
  const [imports, food] = await Promise.all([
    selectAll<Rec>("dailyImports", { fields: ["date", "status"], where: (q) => q.eq("status", "active") }),
    selectAll<Rec>("foodEntries", { fields: ["date", "time", "mealName", "calories"] }),
  ]);
  return {
    activeImportByDate: new Map(imports.map((i) => [String(i.date), String(i.id)])),
    foodSignatures: new Set(food.map(foodSignature)),
  };
}

export interface UploadProgress {
  table: TableName;
  done: number;
  total: number;
}

const MAX_CHUNK_ROWS = 400;
const MAX_CHUNK_BYTES = 900_000;

function chunk(rows: Rec[], table: TableName): Rec[][] {
  const out: Rec[][] = [];
  let cur: Rec[] = [];
  let bytes = 0;
  for (const r of rows) {
    const size = JSON.stringify(toRow(table, r)).length;
    if (cur.length && (cur.length >= MAX_CHUNK_ROWS || bytes + size > MAX_CHUNK_BYTES)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(r);
    bytes += size;
  }
  if (cur.length) out.push(cur);
  return out;
}

export async function uploadPlan(plan: MigrationPlan, onProgress?: (p: UploadProgress) => void): Promise<void> {
  const total = INSERT_ORDER.reduce((n, t) => n + plan.data[t].length, 0);
  let done = 0;
  for (const table of INSERT_ORDER) {
    const rows = plan.data[table];
    // An import can point at the import that replaced it; write that link
    // after all imports exist, so chunk order never matters.
    const firstPass = table === "dailyImports" ? rows.map((r) => ({ ...r, replacedById: null })) : rows;
    for (const part of chunk(firstPass, table)) {
      await new Tx().upsert(table, part).commit({ preserveTimestamps: true });
      done += part.length;
      onProgress?.({ table, done, total });
    }
    if (table === "dailyImports") {
      const links = rows.filter((r) => r.replacedById);
      for (let i = 0; i < links.length; i += 150) {
        const tx = new Tx();
        for (const r of links.slice(i, i + 150)) tx.update("dailyImports", r.id as string, { replacedById: r.replacedById, updatedAt: r.updatedAt });
        await tx.commit({ preserveTimestamps: true });
      }
    }
  }
}

export interface TableVerification {
  table: TableName;
  source: number;
  planned: number;
  keptCloud: number;
  found: number;
  missing: string[];
  mismatched: { id: string; fields: string[] }[];
}

export interface MigrationReport {
  ok: boolean;
  checkedAt: string;
  tables: TableVerification[];
  relationships: { checked: number; broken: { table: TableName; id: string; field: string }[] };
  nutrition: { days: number; mismatchedDays: { date: string; nutrient: string; expected: number; actual: number }[] };
  danglingRefs: MigrationPlan["danglingRefs"];
  orphansDropped: MigrationPlan["orphansDropped"];
  supersededImports: number;
  alreadyInAccount: MigrationPlan["alreadyInAccount"];
  conflicts: MigrationPlan["conflicts"];
}

/** Deep equality that ignores object key order (jsonb re-orders keys) and treats undefined as null. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" && typeof b === "number") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
    for (const k of keys) if (!sameValue(ao[k], bo[k])) return false;
    return true;
  }
  return false;
}

function diffFields(table: TableName, expected: Rec, actual: Rec): string[] {
  const e = toRow(table, expected);
  const a = toRow(table, actual);
  const fields: string[] = [];
  for (const k of Object.keys(e)) {
    if (k === "created_at" || k === "updated_at") {
      const et = e[k] ? new Date(e[k] as string).getTime() : null;
      const at = a[k] ? new Date(a[k] as string).getTime() : null;
      if (et !== null && et !== at) fields.push(k);
      continue;
    }
    if (!sameValue(e[k], a[k])) fields.push(k);
  }
  return fields;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export async function verifyPlan(plan: MigrationPlan): Promise<MigrationReport> {
  const cloud = {} as Record<TableName, Map<string, Rec>>;
  for (const t of TABLE_NAMES) {
    const rows = await selectAll<Rec>(t);
    cloud[t] = new Map(rows.map((r) => [String(r.id), r]));
  }

  const tables: TableVerification[] = [];
  for (const t of TABLE_NAMES) {
    const v: TableVerification = {
      table: t,
      source: plan.sourceCounts[t],
      planned: plan.data[t].length,
      keptCloud: plan.keptCloud[t].length,
      found: 0,
      missing: [],
      mismatched: [],
    };
    for (const rec of plan.data[t]) {
      const got = cloud[t].get(String(rec.id));
      if (!got) {
        v.missing.push(String(rec.id));
        continue;
      }
      v.found++;
      const fields = diffFields(t, rec, got);
      if (fields.length) v.mismatched.push({ id: String(rec.id), fields });
    }
    for (const id of plan.keptCloud[t]) if (!cloud[t].has(id)) v.missing.push(id);
    tables.push(v);
  }

  const broken: MigrationReport["relationships"]["broken"] = [];
  let checked = 0;
  for (const t of TABLE_NAMES) {
    const refs = TABLES[t].refs ?? {};
    for (const rec of plan.data[t]) {
      for (const [field, target] of Object.entries(refs) as [string, TableName][]) {
        const v = rec[field];
        if (v === null || v === undefined) continue;
        checked++;
        const got = cloud[t].get(String(rec.id));
        if (!cloud[target].has(String(v)) || (got && got[field] !== v)) broken.push({ table: t, id: String(rec.id), field });
      }
    }
  }

  // Nutrition totals per day: what the source said vs what the cloud holds
  // for the same records.
  const sum = (rows: Rec[]) => {
    const by = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const d = String(r.date);
      const acc = by.get(d) ?? Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, 0]));
      for (const k of NUTRIENT_KEYS) acc[k] += typeof r[k] === "number" ? (r[k] as number) : 0;
      by.set(d, acc);
    }
    return by;
  };
  const plannedFood = plan.data.foodEntries;
  const expected = sum(plannedFood);
  const actual = sum(plannedFood.map((f) => cloud.foodEntries.get(String(f.id))).filter((r): r is Rec => !!r));
  const mismatchedDays: MigrationReport["nutrition"]["mismatchedDays"] = [];
  for (const [date, exp] of expected) {
    const act = actual.get(date) ?? Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, 0]));
    for (const k of NUTRIENT_KEYS) {
      if (round(exp[k]) !== round(act[k])) mismatchedDays.push({ date, nutrient: k, expected: round(exp[k]), actual: round(act[k]) });
    }
  }

  const ok = tables.every((t) => !t.missing.length && !t.mismatched.length) && !broken.length && !mismatchedDays.length;
  return {
    ok,
    checkedAt: new Date().toISOString(),
    tables,
    relationships: { checked, broken },
    nutrition: { days: expected.size, mismatchedDays },
    danglingRefs: plan.danglingRefs,
    orphansDropped: plan.orphansDropped,
    supersededImports: plan.supersededImports,
    alreadyInAccount: plan.alreadyInAccount,
    conflicts: plan.conflicts,
  };
}
