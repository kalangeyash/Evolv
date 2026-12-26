import { describe, expect, it } from "vitest";
import { ConflictError, OfflineError, ValidationError } from "@/lib/cloud/errors";
import type { QueuedBatch } from "@/lib/cloud/tx";
import { backoff, MemoryOutboxStore, Outbox } from "./outbox";

const batch = (id: string, expect?: string): QueuedBatch => ({
  requestId: id,
  ops: [{ op: "update", table: "food_entries", id: "f1", patch: { calories: 500 }, ...(expect ? { expect_updated_at: expect } : {}) }],
  tables: ["foodEntries"],
});

function rig(behaviour: (b: QueuedBatch, n: number) => void) {
  const store = new MemoryOutboxStore();
  const sent: string[] = [];
  const applied = new Set<string>();
  let calls = 0;
  const outbox = new Outbox(store, async (b) => {
    behaviour(b, ++calls);
    sent.push(b.requestId);
    // The server is idempotent by request id.
    if (applied.has(b.requestId)) return [];
    applied.add(b.requestId);
    return [{ op: "update", table: "food_entries", count: 1 }];
  });
  return { store, outbox, sent, applied };
}

describe("offline outbox", () => {
  it("sends queued batches in order and empties the queue", async () => {
    const { outbox, sent } = rig(() => {});
    await outbox.enqueue("u1", batch("b"), "Edit", 2);
    await outbox.enqueue("u1", batch("a"), "Edit", 1);
    expect(await outbox.flush("u1", 10)).toEqual({ sent: 2, remaining: 0, stoppedBy: null });
    expect(sent).toEqual(["a", "b"]);
    expect(await outbox.pending("u1")).toEqual([]);
  });

  it("stops at a network failure, backs off, and keeps later entries behind it", async () => {
    let online = false;
    const { outbox, sent } = rig(() => { if (!online) throw new OfflineError(); });
    await outbox.enqueue("u1", batch("a"), "Edit", 1);
    await outbox.enqueue("u1", batch("b"), "Edit", 2);
    expect(await outbox.flush("u1", 100)).toMatchObject({ sent: 0, stoppedBy: "offline" });
    const [a] = await outbox.pending("u1");
    expect(a).toMatchObject({ attempts: 1, nextAttemptAt: 100 + backoff(1) });
    expect((await outbox.flush("u1", 101)).stoppedBy).toBe("backoff");
    online = true;
    expect(await outbox.flush("u1", 100 + backoff(1))).toEqual({ sent: 2, remaining: 0, stoppedBy: null });
    expect(sent).toEqual(["a", "b"]);
  });

  it("is idempotent when a send succeeded but the reply was lost", async () => {
    let first = true;
    const { outbox, applied, store } = rig(() => {});
    const orig = (outbox as unknown as { send: (b: QueuedBatch) => Promise<unknown> }).send;
    (outbox as unknown as { send: (b: QueuedBatch) => Promise<unknown> }).send = async (b) => {
      await orig(b);
      if (first) { first = false; throw new OfflineError(); }
      return [];
    };
    await outbox.enqueue("u1", batch("a"), "Edit", 1);
    await outbox.flush("u1", 1);
    expect(applied.size).toBe(1);
    expect((await store.list("u1")).length).toBe(1);
    await outbox.flush("u1", 1 + backoff(1));
    expect(applied.size).toBe(1); // replay with the same request id did not apply twice
    expect(await outbox.pending("u1")).toEqual([]);
  });

  it("stops on a conflict until the user resolves it", async () => {
    const { outbox, sent } = rig((b) => { if (b.ops.some((o) => o.expect_updated_at)) throw new ConflictError(); });
    await outbox.enqueue("u1", batch("a", "2026-01-01T00:00:00Z"), "Edit", 1);
    await outbox.enqueue("u1", batch("b"), "Edit", 2);
    expect((await outbox.flush("u1", 5)).stoppedBy).toBe("conflict");
    expect(sent).toEqual([]);
    await outbox.resolve("u1", "a", "keep-mine", 6);
    expect(await outbox.flush("u1", 6)).toMatchObject({ sent: 2, stoppedBy: null });
  });

  it("marks validation failures and lets the user discard them", async () => {
    const { outbox } = rig(() => { throw new ValidationError("Calories must be a number."); });
    await outbox.enqueue("u1", batch("a"), "Edit", 1);
    expect((await outbox.flush("u1", 1)).stoppedBy).toBe("failed");
    expect((await outbox.pending("u1"))[0]).toMatchObject({ status: "failed", lastError: "Calories must be a number." });
    await outbox.resolve("u1", "a", "discard", 2);
    expect(await outbox.pending("u1")).toEqual([]);
  });

  it("partitions by account and purges on sign-out", async () => {
    const { outbox, sent } = rig(() => {});
    await outbox.enqueue("u1", batch("a"), "Edit", 1);
    await outbox.enqueue("u2", batch("b"), "Edit", 1);
    expect((await outbox.pending("u2")).map((e) => e.requestId)).toEqual(["b"]);
    await outbox.flush("u2", 5);
    expect(sent).toEqual(["b"]);
    expect(await outbox.purge("u1")).toBe(1);
    expect(await outbox.pending("u1")).toEqual([]);
  });

  it("caps the backoff", () => {
    expect(backoff(1)).toBe(2000);
    expect(backoff(4)).toBe(16000);
    expect(backoff(50)).toBe(5 * 60_000);
  });
});

describe("Tx offline sink", () => {
  it("queues a batch while offline (same request id), never queues restores, and fails without a sink", async () => {
    const { Tx, setOfflineSink } = await import("@/lib/cloud/tx");
    const online = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine")!;
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      const queued: QueuedBatch[] = [];
      setOfflineSink(async (b) => { queued.push(b); });
      const tx = new Tx().update("habitLogs", "h1", { done: true });
      const id = tx.snapshot().requestId;
      expect(await tx.commit()).toEqual([]);
      expect(queued.map((b) => b.requestId)).toEqual([id]);
      expect(queued[0].tables).toEqual(["habitLogs"]);
      await expect(new Tx().update("habitLogs", "h1", { done: true }).commit({ preserveTimestamps: true })).rejects.toBeInstanceOf(OfflineError);
      expect(queued).toHaveLength(1);
      setOfflineSink(null);
      await expect(new Tx().update("habitLogs", "h1", { done: true }).commit()).rejects.toBeInstanceOf(OfflineError);
    } finally {
      setOfflineSink(null);
      Object.defineProperty(navigator, "onLine", online);
      delete (navigator as unknown as Record<string, unknown>).onLine;
    }
  });
});
