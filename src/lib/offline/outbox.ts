/**
 * Offline outbox (V3, Phase 13).
 *
 * Writes made while offline are queued as complete evolv_apply batches,
 * each with the request id it was created with. Replaying a batch the
 * server already applied returns the first result, so retries are
 * idempotent. Supabase stays the source of truth.
 *
 * - Partitioned by account: every entry carries its user id; another
 *   account's entries are never listed or sent, and sign-out purges them.
 * - Ordered: entries are sent oldest first, one at a time, and a flush
 *   stops at the first entry that cannot be sent, so later edits never
 *   overtake earlier ones.
 * - Conflicts (EV409: the record changed on another device) stop the flush
 *   and wait for the user: keep this device's version (resend without the
 *   version check) or discard it.
 */
import type { OpResult, QueuedBatch } from "@/lib/cloud/tx";
import { AuthRequiredError, ConflictError, isNetworkError, OfflineError } from "@/lib/cloud/errors";

export type EntryStatus = "pending" | "conflict" | "failed";

export interface OutboxEntry extends QueuedBatch {
  userId: string;
  label: string;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: EntryStatus;
  lastError: string | null;
}

export interface OutboxStore {
  list(userId: string): Promise<OutboxEntry[]>;
  put(entry: OutboxEntry): Promise<void>;
  remove(requestId: string): Promise<void>;
  clearUser(userId: string): Promise<number>;
}

export class MemoryOutboxStore implements OutboxStore {
  private rows = new Map<string, OutboxEntry>();
  async list(userId: string) {
    return [...this.rows.values()].filter((r) => r.userId === userId).map((r) => structuredClone(r));
  }
  async put(e: OutboxEntry) {
    this.rows.set(e.requestId, structuredClone(e));
  }
  async remove(id: string) {
    this.rows.delete(id);
  }
  async clearUser(userId: string) {
    let n = 0;
    for (const [k, v] of this.rows) if (v.userId === userId) { this.rows.delete(k); n++; }
    return n;
  }
}

export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_MAX_MS = 5 * 60_000;
export const backoff = (attempts: number) => Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));

export interface FlushResult {
  sent: number;
  remaining: number;
  stoppedBy: "offline" | "conflict" | "failed" | "auth" | "backoff" | null;
}

export type Sender = (batch: QueuedBatch) => Promise<OpResult[]>;

export class Outbox {
  private flushing: Promise<FlushResult> | null = null;
  constructor(private store: OutboxStore, private send: Sender) {}

  async enqueue(userId: string, batch: QueuedBatch, label: string, now: number): Promise<OutboxEntry> {
    const entry: OutboxEntry = { ...batch, userId, label, createdAt: now, attempts: 0, nextAttemptAt: now, status: "pending", lastError: null };
    await this.store.put(entry);
    return entry;
  }

  async pending(userId: string): Promise<OutboxEntry[]> {
    return (await this.store.list(userId)).sort((a, b) => a.createdAt - b.createdAt || a.requestId.localeCompare(b.requestId));
  }

  /** Send queued entries for this user in order. Concurrent calls share one flush. */
  flush(userId: string, now: number): Promise<FlushResult> {
    if (!this.flushing) this.flushing = this.doFlush(userId, now).finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async doFlush(userId: string, now: number): Promise<FlushResult> {
    const entries = await this.pending(userId);
    let sent = 0;
    for (const e of entries) {
      if (e.userId !== userId) continue;
      if (e.status !== "pending") return { sent, remaining: entries.length - sent, stoppedBy: e.status === "conflict" ? "conflict" : "failed" };
      if (e.nextAttemptAt > now) return { sent, remaining: entries.length - sent, stoppedBy: "backoff" };
      try {
        await this.send(e);
        await this.store.remove(e.requestId);
        sent++;
      } catch (err) {
        const attempts = e.attempts + 1;
        if (err instanceof OfflineError || isNetworkError(err)) {
          await this.store.put({ ...e, attempts, nextAttemptAt: now + backoff(attempts), lastError: "No connection" });
          return { sent, remaining: entries.length - sent, stoppedBy: "offline" };
        }
        if (err instanceof AuthRequiredError) {
          await this.store.put({ ...e, lastError: "Sign in again to sync" });
          return { sent, remaining: entries.length - sent, stoppedBy: "auth" };
        }
        if (err instanceof ConflictError) {
          await this.store.put({ ...e, attempts, status: "conflict", lastError: "Changed on another device" });
          return { sent, remaining: entries.length - sent, stoppedBy: "conflict" };
        }
        await this.store.put({ ...e, attempts, status: "failed", lastError: err instanceof Error ? err.message : "Could not save" });
        return { sent, remaining: entries.length - sent, stoppedBy: "failed" };
      }
    }
    return { sent, remaining: 0, stoppedBy: null };
  }

  /**
   * Resolve a stopped entry. "keep-mine" resends without the version checks
   * (this device's edit wins); "retry" re-queues a failed entry unchanged;
   * "discard" drops it.
   */
  async resolve(userId: string, requestId: string, choice: "keep-mine" | "retry" | "discard", now: number): Promise<void> {
    const e = (await this.store.list(userId)).find((x) => x.requestId === requestId);
    if (!e) return;
    if (choice === "discard") return this.store.remove(requestId);
    const ops = choice === "keep-mine" ? e.ops.map((o) => { const { expect_updated_at: _drop, ...rest } = o; void _drop; return rest as typeof o; }) : e.ops;
    await this.store.put({ ...e, ops, status: "pending", nextAttemptAt: now, lastError: null });
  }

  /** Sign-out / account switch: remove this account's queued data from the device. */
  purge(userId: string): Promise<number> {
    return this.store.clearUser(userId);
  }
}

/* --------------------------------------------------- IndexedDB adapter */

const DB = "evolv-offline";
const STORE = "outbox";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: "requestId" });
      s.createIndex("userId", "userId");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = f(t.objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    t.oncomplete = () => db.close();
  }));
}

/** Browser storage. Only available where IndexedDB exists; callers fall back to online-only. */
export class IndexedDbOutboxStore implements OutboxStore {
  static supported() {
    return typeof indexedDB !== "undefined";
  }
  list(userId: string) {
    return tx<OutboxEntry[]>("readonly", (s) => s.index("userId").getAll(userId));
  }
  async put(e: OutboxEntry) {
    await tx("readwrite", (s) => s.put(e));
  }
  async remove(id: string) {
    await tx("readwrite", (s) => s.delete(id));
  }
  async clearUser(userId: string) {
    const rows = await this.list(userId);
    for (const r of rows) await this.remove(r.requestId);
    return rows.length;
  }
}
