/**
 * Cross-device synchronisation against a real Supabase stack: two separately
 * signed-in clients on the same account stand in for iPhone and Mac.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { actAs, deleteTestUsers, newUser, sameUserOnAnotherDevice, type TestUser } from "@/test/cloud";
import { loadFixture } from "@/test/fixtures";
import { parseReport } from "@/lib/parser";
import { commitImport } from "@/lib/import/persist";
import { startFresh } from "@/lib/account/bootstrap";
import { addFoodEntry, updateFoodEntry } from "@/lib/db/repos";
import { selectAll, selectById } from "@/lib/cloud/read";
import { dayNutrition } from "@/lib/analytics/nutrition";
import type { FoodEntry } from "@/lib/db/types";

let iphone: TestUser;
let mac: TestUser;
const RAW = loadFixture("report-2026-11-25.md");

beforeAll(async () => {
  iphone = await newUser("sync");
  mac = await sameUserOnAnotherDevice(iphone);
  actAs(iphone);
  await startFresh();
});

afterAll(async () => {
  actAs(null);
  await deleteTestUsers();
});

interface SyncEvent {
  revision: number;
  changed_tables: string[];
}

/** Subscribe like SyncManager does and collect sync_state events. */
async function listen(client: SupabaseClient, userId: string, filter = true) {
  const events: SyncEvent[] = [];
  const channel: RealtimeChannel = client
    .channel(`test-${Math.random()}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "sync_state", ...(filter ? { filter: `user_id=eq.${userId}` } : {}) }, (p) => {
      events.push(p.new as SyncEvent);
    });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Realtime did not subscribe")), 15_000);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(t);
        resolve();
      }
    });
  });
  // The subscription becomes effective a moment after SUBSCRIBED.
  await new Promise((r) => setTimeout(r, 1000));
  return { events, close: () => client.removeChannel(channel) };
}

async function waitFor<T>(fn: () => T | undefined, ms = 10_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe("cross-device", () => {
  it("a report imported on the iPhone appears on the Mac with the same meals and totals", async () => {
    actAs(iphone);
    await commitImport({ report: parseReport(RAW, { referenceYear: 2026 }), rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: true });
    actAs(mac);
    const food = await selectAll<FoodEntry>("foodEntries", { where: (q) => q.eq("date", "2026-11-25") });
    expect(food).toHaveLength(6);
    expect(dayNutrition("2026-11-25", food, null).totals.calories).toBe(1757);
  });

  it("an edit on the Mac is what the iPhone reads next", async () => {
    actAs(mac);
    const [entry] = await selectAll<FoodEntry>("foodEntries", { where: (q) => q.eq("date", "2026-11-25"), order: [["order", "asc"]] });
    await updateFoodEntry(entry.id, { calories: 401 });
    actAs(iphone);
    expect((await selectById<FoodEntry>("foodEntries", entry.id))!.calories).toBe(401);
  });

  it("Realtime tells the other device which tables changed (and carries no health data)", async () => {
    const sub = await listen(mac.client, mac.id);
    try {
      actAs(iphone);
      // A freshly started Realtime server creates its replication slot on
      // first use, and writes made before that are not replayed. (EVOLV does
      // not depend on Realtime: the revision check on focus covers any gap.)
      // So keep saving until delivery is established, with a time limit.
      let ev: SyncEvent | undefined;
      const deadline = Date.now() + 60_000;
      for (let i = 0; !ev && Date.now() < deadline; i++) {
        await addFoodEntry({
          date: "2026-11-26", time: "09:00", mealCategory: "breakfast", mealLabel: null, mealName: `Idli ${i}`, description: null,
          quantity: null, brand: null, foodScore: null, foodScoreScale: null, notes: null, calories: 180, protein: 6, carbs: 36, fat: 1, fiber: 2,
        });
        ev = await waitFor(() => sub.events.find((e) => e.changed_tables?.includes("food_entries")), 4_000).catch(() => undefined);
      }
      expect(ev, "no Realtime event within 60 s").toBeDefined();
      expect(Object.keys(ev!).sort()).toEqual(["changed_tables", "created_at", "id", "origin", "revision", "txid", "updated_at", "user_id"].sort());
      expect(JSON.stringify(ev)).not.toContain("Idli");
    } finally {
      await sub.close();
    }
  }, 90_000);

  it("another account never receives this account's sync events", async () => {
    const stranger = await newUser("sync-stranger");
    // Even without a filter, RLS on sync_state limits events to the subscriber's own row.
    const sub = await listen(stranger.client, stranger.id, false);
    try {
      actAs(iphone);
      await addFoodEntry({
        date: "2026-11-27", time: null, mealCategory: "other", mealLabel: null, mealName: "Apple", description: null,
        quantity: null, brand: null, foodScore: null, foodScoreScale: null, notes: null, calories: 95, protein: null, carbs: null, fat: null, fiber: null,
      });
      await new Promise((r) => setTimeout(r, 2500));
      expect(sub.events).toEqual([]);
    } finally {
      await sub.close();
    }
  });

  it("a stale edit from one device is rejected instead of silently overwriting the other", async () => {
    actAs(iphone);
    const [entry] = await selectAll<FoodEntry>("foodEntries", { where: (q) => q.eq("date", "2026-11-25"), order: [["order", "asc"]] });
    const seenOnIphone = entry.updatedAt;
    actAs(mac);
    await updateFoodEntry(entry.id, { protein: 30 });
    actAs(iphone);
    await expect(updateFoodEntry(entry.id, { protein: 25 }, seenOnIphone)).rejects.toMatchObject({ name: "ConflictError" });
    expect((await selectById<FoodEntry>("foodEntries", entry.id))!.protein).toBe(30);
  });

  it("a retried request after a dropped response is applied once", async () => {
    actAs(iphone);
    const { Tx } = await import("@/lib/cloud/tx");
    const tx = new Tx().insert("weightEntries", { id: crypto.randomUUID(), date: "2026-11-28", time: null, weightKg: 88.9, source: "manual", importId: null, note: null });
    await tx.commit();
    // Same request id again, as the automatic retry would send it.
    await tx.commit();
    expect((await selectAll("weightEntries", { where: (q) => q.eq("date", "2026-11-28") })).length).toBe(1);
  });
});
