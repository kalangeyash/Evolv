import { getSupabase } from "@/lib/supabase/client";
import { newId } from "@/lib/utils/ids";
import { CLIENT_ID, emitTablesChanged } from "./events";
import { OfflineError, isNetworkError, toCloudError } from "./errors";
import { toPatch, toRow } from "./mapper";
import { TABLES, type TableName } from "./tables";

/**
 * An atomic batch of writes, sent to the database as ONE call to
 * public.evolv_apply(). The database runs every operation in a single
 * transaction under the caller's Row Level Security: either everything is
 * saved or nothing is.
 *
 * Safety properties
 * - Ids are generated on the client, and inserts skip ids that already exist,
 *   so a batch can be re-sent safely.
 * - Each batch carries a request id. If the connection drops after the server
 *   committed, the automatic retry returns the original result instead of
 *   applying the batch twice.
 * - Updates can carry the `updatedAt` the user saw; if another device changed
 *   the record since, the batch is rejected with a ConflictError.
 */

type Rec = Record<string, unknown>;
type Op = Rec & { op: string; table: string };

export interface CommitOptions {
  /** Keep createdAt/updatedAt from the records (migration and restore only). */
  preserveTimestamps?: boolean;
  /** Automatic re-sends of the same request after a network failure. */
  retries?: number;
}

export interface OpResult {
  op: string;
  table: string;
  count: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export interface QueuedBatch {
  requestId: string;
  ops: Op[];
  tables: TableName[];
}

/**
 * Send a batch queued while offline. The request id is the one recorded when
 * the batch was made, so a batch the server already applied is not applied
 * again: evolv_apply returns the first result.
 */
export async function sendQueued(batch: QueuedBatch): Promise<OpResult[]> {
  if (isOffline()) throw new OfflineError();
  const { data, error, status } = await getSupabase().rpc("evolv_apply", {
    ops: batch.ops,
    request_id: batch.requestId,
    preserve_timestamps: false,
    client_id: CLIENT_ID,
  });
  if (error) throw toCloudError(error, status);
  emitTablesChanged(new Set(batch.tables));
  return (data ?? []) as OpResult[];
}

/**
 * Optional offline outbox (web, opt-in per account). When set, a batch that
 * cannot reach the server is handed to it instead of failing; it is sent
 * later with the same request id, so it is never applied twice. Restores and
 * migrations (preserveTimestamps) are never queued. Unset on iOS.
 */
export type OfflineSink = (batch: QueuedBatch) => Promise<void>;
let offlineSink: OfflineSink | null = null;
export function setOfflineSink(sink: OfflineSink | null) {
  offlineSink = sink;
}

export class Tx {
  readonly ops: Op[] = [];
  readonly touched = new Set<TableName>();
  readonly requestId = newId();

  private add(table: TableName, op: Rec) {
    this.touched.add(table);
    this.ops.push({ ...op, table: TABLES[table].sql } as Op);
    return this;
  }

  /** Insert full records. A row whose id already exists is skipped. */
  insert(table: TableName, records: Rec[] | Rec) {
    const list = Array.isArray(records) ? records : [records];
    if (!list.length) return this;
    return this.add(table, { op: "insert", rows: list.map((r) => toRow(table, r)) });
  }

  /** Insert, silently skipping rows that clash with any unique constraint. */
  insertIgnore(table: TableName, records: Rec[]) {
    if (!records.length) return this;
    return this.add(table, { op: "insert_ignore", rows: records.map((r) => toRow(table, r)) });
  }

  /** Insert or overwrite by id. */
  upsert(table: TableName, records: Rec[]) {
    if (!records.length) return this;
    return this.add(table, { op: "upsert", rows: records.map((r) => toRow(table, r)) });
  }

  update(table: TableName, id: string, patch: Rec, expectUpdatedAt?: string | null) {
    const op: Rec = { op: "update", id, patch: toPatch(table, patch) };
    if (expectUpdatedAt) op.expect_updated_at = expectUpdatedAt;
    return this.add(table, op);
  }

  delete(table: TableName, ids: string[] | string, expectUpdatedAt?: string | null) {
    const list = Array.isArray(ids) ? ids : [ids];
    if (!list.length) return this;
    const op: Rec = { op: "delete", ids: list };
    if (expectUpdatedAt && list.length === 1) op.expect_updated_at = expectUpdatedAt;
    return this.add(table, op);
  }

  /** Delete rows whose fields equal the given values (domain field names). */
  deleteWhere(table: TableName, match: Rec) {
    return this.add(table, { op: "delete_where", match: toPatch(table, match) });
  }

  /** Delete every row the signed-in user owns in a table. */
  deleteAll(table: TableName) {
    return this.add(table, { op: "delete_all" });
  }

  get size() {
    return this.ops.length;
  }

  /** Queued for later: no rows are reported as affected yet. */
  private async queue(sink: OfflineSink): Promise<OpResult[]> {
    await sink(this.snapshot());
    return [];
  }

  /** A serialisable copy for the offline outbox; replaying it keeps the same request id. */
  snapshot(): QueuedBatch {
    return { requestId: this.requestId, ops: structuredClone(this.ops), tables: [...this.touched] };
  }

  async commit(opts: CommitOptions = {}): Promise<OpResult[]> {
    if (!this.ops.length) return [];
    const queue = !opts.preserveTimestamps ? offlineSink : null;
    if (isOffline()) {
      if (queue) return this.queue(queue);
      throw new OfflineError();
    }
    const retries = opts.retries ?? 3;
    const args = {
      ops: this.ops,
      request_id: this.requestId,
      preserve_timestamps: !!opts.preserveTimestamps,
      client_id: CLIENT_ID,
    };
    let attempt = 0;
    for (;;) {
      try {
        const { data, error, status } = await getSupabase().rpc("evolv_apply", args);
        if (error) throw toCloudError(error, status);
        emitTablesChanged(this.touched);
        return (data ?? []) as OpResult[];
      } catch (err) {
        const raw = err instanceof TypeError ? toCloudError({ message: err.message }) : err;
        if (!isNetworkError(raw)) throw raw;
        if (attempt >= retries) {
          if (queue) return this.queue(queue);
          throw raw;
        }
        attempt++;
        await sleep(400 * 3 ** (attempt - 1));
        if (isOffline()) {
          if (queue) return this.queue(queue);
          throw new OfflineError();
        }
      }
    }
  }
}

/** Count of rows affected by the operations on one table. */
export function affected(results: OpResult[], table: TableName, op?: string): number {
  const sql = TABLES[table].sql;
  return results.filter((r) => r.table === sql && (!op || r.op === op)).reduce((n, r) => n + r.count, 0);
}
