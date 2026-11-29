import { TABLES, type ColKind, type TableName } from "./tables";

/**
 * Convert between EVOLV's camelCase domain records and snake_case database
 * rows. Every table spec lists its columns, so there is one mapping routine
 * for all tables and nothing is converted by hand.
 */

type Rec = Record<string, unknown>;

function getPath(obj: Rec, path: string): unknown {
  if (!path.includes(".")) return obj[path];
  let cur: unknown = obj;
  for (const p of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Rec)[p];
  }
  return cur;
}

function setPath(obj: Rec, path: string, value: unknown) {
  if (!path.includes(".")) {
    obj[path] = value;
    return;
  }
  const parts = path.split(".");
  let cur = obj;
  for (const p of parts.slice(0, -1)) {
    if (typeof cur[p] !== "object" || cur[p] === null) cur[p] = {};
    cur = cur[p] as Rec;
  }
  cur[parts[parts.length - 1]] = value;
}

function hasPath(obj: Rec, path: string): boolean {
  if (!path.includes(".")) return path in obj;
  const [head] = path.split(".");
  return head in obj;
}

/** Normalise any timestamp representation to a JS ISO string (ms precision). */
export function toIsoTs(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const d = new Date(v as string);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function fromDb(kind: ColKind, v: unknown): unknown {
  if (v === null || v === undefined) return kind === "arr" ? [] : null;
  switch (kind) {
    case "num":
    case "int": {
      const n = typeof v === "number" ? v : Number(v);
      return Number.isFinite(n) ? n : null;
    }
    case "ts":
      return toIsoTs(v);
    case "date":
      return String(v).slice(0, 10);
    case "arr":
      return Array.isArray(v) ? v : [];
    default:
      return v;
  }
}

function toDb(kind: ColKind, v: unknown): unknown {
  if (v === undefined || v === null) return kind === "arr" ? [] : kind === "bool" ? false : null;
  switch (kind) {
    case "num":
    case "int":
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    case "arr":
      return Array.isArray(v) ? v.map(String) : [];
    case "bool":
      return Boolean(v);
    default:
      return v;
  }
}

/** Database row → domain record. */
export function fromRow<T>(table: TableName, row: Rec): T {
  const spec = TABLES[table];
  const out: Rec = {
    id: row.id,
    createdAt: toIsoTs(row.created_at),
    updatedAt: toIsoTs(row.updated_at),
  };
  for (const col of spec.cols) {
    if (col.col in row) setPath(out, col.key, fromDb(col.kind, row[col.col]));
  }
  return out as T;
}

/** Full domain record → database row (all columns; missing fields become null). */
export function toRow(table: TableName, rec: Rec): Rec {
  const spec = TABLES[table];
  const row: Rec = {
    id: rec.id,
    created_at: rec.createdAt ?? null,
    updated_at: rec.updatedAt ?? null,
  };
  for (const col of spec.cols) {
    let v = getPath(rec, col.key);
    if (v === null || v === undefined) {
      if (spec.defaults && col.key in spec.defaults) v = spec.defaults[col.key];
      else if (col.kind === "bool") v = false;
    }
    row[col.col] = toDb(col.kind, v);
  }
  return row;
}

/** Partial domain record → partial row containing only the fields present. */
export function toPatch(table: TableName, patch: Rec): Rec {
  const spec = TABLES[table];
  const row: Rec = {};
  for (const col of spec.cols) {
    if (hasPath(patch, col.key)) row[col.col] = toDb(col.kind, getPath(patch, col.key));
  }
  return row;
}

/** Map a domain field name to its column, for filters and ordering. */
export function colOf(table: TableName, key: string): string {
  if (key === "id") return "id";
  if (key === "createdAt") return "created_at";
  if (key === "updatedAt") return "updated_at";
  const col = TABLES[table].cols.find((c) => c.key === key);
  if (!col) throw new Error(`Unknown field ${table}.${key}`);
  return col.col;
}
