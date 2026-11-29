/**
 * Read-only access to the v1 IndexedDB database ("evolv"), used once to move
 * existing records to the cloud. Uses the raw IndexedDB API: Dexie is no
 * longer part of the app. Nothing here ever writes health records; the only
 * destructive call is deleteLegacyDatabase(), which runs after the user
 * confirms a verified migration.
 */
import { LEGACY_TABLE_NAMES, type TableName } from "@/lib/cloud/tables";
import type { Dataset } from "./plan";

export const LEGACY_DB_NAME = "evolv";
const MARKER_KEY = "evolv-legacy-migration";

function idb(): IDBFactory | null {
  return typeof indexedDB === "undefined" ? null : indexedDB;
}

/** Open the legacy database without ever creating it. Resolves null if absent. */
function openExisting(): Promise<IDBDatabase | null> {
  const factory = idb();
  if (!factory) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    let created = false;
    const req = factory.open(LEGACY_DB_NAME);
    req.onupgradeneeded = () => {
      // No version given: an upgrade only happens when the database did not
      // exist. Abort so we do not leave an empty database behind.
      created = true;
      req.transaction?.abort();
    };
    req.onsuccess = () => {
      if (created) {
        req.result.close();
        resolve(null);
      } else resolve(req.result);
    };
    req.onerror = () => (created ? resolve(null) : reject(req.error));
    req.onblocked = () => reject(new Error("The old EVOLV database is open in another tab. Close other EVOLV tabs and try again."));
  });
}

export async function legacyDatabaseExists(): Promise<boolean> {
  const factory = idb();
  if (!factory) return false;
  if (typeof factory.databases === "function") {
    try {
      const list = await factory.databases();
      if (!list.some((d) => d.name === LEGACY_DB_NAME)) return false;
    } catch {
      /* fall through to a careful open */
    }
  }
  const db = await openExisting();
  if (!db) return false;
  const has = LEGACY_TABLE_NAMES.some((t) => db.objectStoreNames.contains(t));
  db.close();
  return has;
}

function readAll(db: IDBDatabase, store: string): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result as Record<string, unknown>[]);
    req.onerror = () => reject(req.error);
  });
}

/** Every record from every v1 table, exactly as stored. Null if there is no v1 database. */
export async function readLegacyDatabase(): Promise<Dataset | null> {
  const db = await openExisting();
  if (!db) return null;
  try {
    const out: Dataset = {};
    for (const t of LEGACY_TABLE_NAMES) {
      out[t as TableName] = db.objectStoreNames.contains(t) ? await readAll(db, t) : [];
    }
    return out;
  } finally {
    db.close();
  }
}

export function countDataset(ds: Dataset): number {
  return Object.values(ds).reduce((n, rows) => n + (rows?.length ?? 0), 0);
}

/** True if the legacy database holds anything beyond the v1 first-run defaults. */
export function hasUserData(ds: Dataset): boolean {
  const userTables: TableName[] = ["dailyImports", "foodEntries", "activityEntries", "workoutSessions", "bodyMeasurements"];
  if (userTables.some((t) => (ds[t]?.length ?? 0) > 0)) return true;
  if ((ds.weightEntries ?? []).some((w) => w.source !== "profile")) return true;
  if ((ds.goalVersions?.length ?? 0) > 1) return true;
  const edited = (rows: Record<string, unknown>[] | undefined) => (rows ?? []).some((r) => r.createdAt !== r.updatedAt);
  return edited(ds.userProfiles) || edited(ds.goalVersions) || edited(ds.applicationSettings);
}

export function deleteLegacyDatabase(): Promise<void> {
  const factory = idb();
  if (!factory) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const req = factory.deleteDatabase(LEGACY_DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("The old EVOLV database is open in another tab. Close other EVOLV tabs and try again."));
  });
}

/* A small, non-health marker so this browser knows its old data was moved. */
export interface LegacyMarker {
  userId: string;
  migratedAt: string;
  verified: boolean;
  deleted: boolean;
}

export function readMarker(): LegacyMarker | null {
  try {
    const raw = localStorage.getItem(MARKER_KEY);
    return raw ? (JSON.parse(raw) as LegacyMarker) : null;
  } catch {
    return null;
  }
}

export function writeMarker(m: LegacyMarker) {
  try {
    localStorage.setItem(MARKER_KEY, JSON.stringify(m));
  } catch {
    /* storage blocked: the cloud record of the migration still exists */
  }
}
