/**
 * Row Level Security, verified against a real Supabase stack with two real
 * accounts and an unauthenticated client. Every table is checked
 * individually: User B must not be able to read, change, delete, adopt or
 * reference anything User A owns.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { actAs, deleteTestUsers, newUser, publicClient, type TestUser } from "@/test/cloud";
import { sampleRecords } from "@/test/sample-records";
import { INSERT_ORDER, TABLES, type TableName } from "./tables";
import { toRow } from "./mapper";
import { Tx } from "./tx";

let A: TestUser;
let B: TestUser;
let aRecords: Record<TableName, Record<string, unknown>>;
const anon: SupabaseClient = publicClient();

const sql = (t: TableName) => TABLES[t].sql;

beforeAll(async () => {
  A = await newUser("rls-a");
  B = await newUser("rls-b");
  aRecords = sampleRecords();
  actAs(A);
  const tx = new Tx();
  for (const t of INSERT_ORDER) tx.insert(t, aRecords[t]);
  await tx.commit();
  // B owns its own data too, so "B sees only B" is a meaningful check.
  actAs(B);
  const bRecords = sampleRecords();
  const txB = new Tx();
  for (const t of INSERT_ORDER) txB.insert(t, bRecords[t]);
  await txB.commit();
  actAs(null);
});

afterAll(async () => {
  actAs(null);
  await deleteTestUsers();
});

describe.each(INSERT_ORDER)("RLS on %s", (t) => {
  it("A can read its own row; B and anonymous users cannot", async () => {
    const id = aRecords[t].id as string;
    const own = await A.client.from(sql(t)).select("id,user_id").eq("id", id);
    expect(own.error).toBeNull();
    expect(own.data).toEqual([{ id, user_id: A.id }]);

    const asB = await B.client.from(sql(t)).select("id").eq("id", id);
    expect(asB.error).toBeNull();
    expect(asB.data).toEqual([]);

    const allB = await B.client.from(sql(t)).select("user_id");
    expect(allB.data!.every((r) => r.user_id === B.id)).toBe(true);
    expect(allB.data!.length).toBeGreaterThan(0);

    const asAnon = await anon.from(sql(t)).select("id");
    expect(asAnon.data ?? []).toEqual([]);
    expect(asAnon.error?.code).toBe("42501"); // anon has no grant at all
  });

  it("B cannot update A's row (API and evolv_apply)", async () => {
    const id = aRecords[t].id as string;
    const before = await A.client.from(sql(t)).select("updated_at").eq("id", id).single();
    const direct = await B.client.from(sql(t)).update({ created_at: "2000-01-01T00:00:00Z" }).eq("id", id).select("id");
    expect(direct.data ?? []).toEqual([]);

    actAs(B);
    await expect(new Tx().update(t, id, { id }).commit()).resolves.toBeDefined(); // no writable keys → no-op
    const patchKey = TABLES[t].cols.find((c) => c.kind === "text" && !["source", "status", "mode", "mealCategory", "category", "type", "theme", "sex"].includes(c.key) && !c.key.endsWith("Id") && !["time", "startTime", "contentHash", "fingerprint", "parserVersion"].includes(c.key))?.key ?? "id";
    if (patchKey !== "id") {
      await expect(new Tx().update(t, id, { [patchKey]: "hijacked" }).commit()).rejects.toMatchObject({ name: "NotFoundError" });
    }
    actAs(null);
    const after = await A.client.from(sql(t)).select("updated_at").eq("id", id).single();
    expect(after.data!.updated_at).toBe(before.data!.updated_at);
  });

  it("B cannot delete A's row", async () => {
    const id = aRecords[t].id as string;
    const direct = await B.client.from(sql(t)).delete().eq("id", id).select("id");
    expect(direct.data ?? []).toEqual([]);
    actAs(B);
    const res = await new Tx().delete(t, id).commit();
    expect(res[0].count).toBe(0);
    actAs(null);
    const still = await A.client.from(sql(t)).select("id").eq("id", id);
    expect(still.data).toHaveLength(1);
  });

  it("B cannot insert a row owned by A, nor overwrite A's row by id", async () => {
    const row = toRow(t, { ...sampleRecords()[t], id: crypto.randomUUID() });
    const forged = await B.client.from(sql(t)).insert({ ...row, user_id: A.id });
    expect(forged.error?.code).toBe("42501");

    // evolv_apply ignores any user_id in the payload and always uses the caller.
    actAs(B);
    const upsertA = new Tx().upsert(t, [{ ...aRecords[t] }]);
    await expect(upsertA.commit()).rejects.toThrow();
    actAs(null);
    const aRow = await A.client.from(sql(t)).select("user_id").eq("id", aRecords[t].id as string).single();
    expect(aRow.data!.user_id).toBe(A.id);
  });

  it("A cannot give its row away by changing user_id", async () => {
    const id = aRecords[t].id as string;
    const res = await A.client.from(sql(t)).update({ user_id: B.id }).eq("id", id).select("id");
    expect(res.error).not.toBeNull();
    const still = await A.client.from(sql(t)).select("user_id").eq("id", id).single();
    expect(still.data!.user_id).toBe(A.id);
  });

  it("anonymous users cannot write", async () => {
    const row = toRow(t, { ...sampleRecords()[t], id: crypto.randomUUID() });
    const res = await anon.from(sql(t)).insert({ ...row, user_id: A.id });
    expect(res.error?.code).toBe("42501");
  });
});

describe("cross-account references and RPCs", () => {
  it("B cannot attach its food entry to A's import (composite foreign key)", async () => {
    actAs(B);
    const food = { ...sampleRecords().foodEntries, importId: aRecords.dailyImports.id };
    await expect(new Tx().insert("foodEntries", food).commit()).rejects.toMatchObject({ code: "23503" });
    actAs(null);
  });

  it("B cannot add a set to A's workout", async () => {
    actAs(B);
    const set = { ...sampleRecords().workoutSets, sessionId: aRecords.workoutSessions.id, workoutExerciseId: aRecords.workoutExercises.id };
    await expect(new Tx().insert("workoutSets", set).commit()).rejects.toMatchObject({ code: "23503" });
    actAs(null);
  });

  it("delete_all only removes the caller's rows", async () => {
    const C = await newUser("rls-c");
    actAs(C);
    await new Tx().insert("weightEntries", sampleRecords().weightEntries).commit();
    await new Tx().deleteAll("weightEntries").commit();
    actAs(null);
    const aStill = await A.client.from("weight_entries").select("id");
    expect(aStill.data).toHaveLength(1);
  });

  it("anonymous users cannot call any EVOLV function", async () => {
    for (const fn of ["evolv_apply", "evolv_usage", "evolv_changes_since", "evolv_day_counts"]) {
      const args = fn === "evolv_apply" ? { ops: [] } : fn === "evolv_day_counts" ? { d: "2026-11-25" } : {};
      const res = await anon.rpc(fn, args);
      expect(res.error, fn).not.toBeNull();
    }
  });

  it("usage and day counts only count the caller's rows", async () => {
    const usageB = await B.client.rpc("evolv_usage");
    expect(usageB.data.counts.food_entries).toBe(1);
    const dayB = await B.client.rpc("evolv_day_counts", { d: "2026-11-25" });
    expect(dayB.data).toEqual({ food: 1, weight: 1, activity: 1, workouts: 1 });
  });

  it("sync_state is private and cannot be written by users", async () => {
    const mine = await B.client.from("sync_state").select("user_id");
    expect(mine.data).toEqual([{ user_id: B.id }]);
    const write = await B.client.from("sync_state").update({ revision: 0 }).eq("user_id", B.id).select("id");
    expect(write.error?.code).toBe("42501");
    const anonRead = await anon.from("sync_state").select("user_id");
    expect(anonRead.data ?? []).toEqual([]);
  });

  it("idempotency keys are per user (B cannot replay A's request id)", async () => {
    const ids = await A.client.from("applied_requests").select("id").limit(1);
    const rid = ids.data?.[0]?.id;
    expect(rid).toBeTruthy();
    const res = await B.client.rpc("evolv_apply", { ops: [], request_id: rid });
    // Not A's cached result: B gets an empty result for its own empty batch.
    expect(res.data).toEqual([]);
  });

  it("service-role keys are rejected by the browser client", async () => {
    const { assertPublicKey } = await import("@/lib/supabase/client");
    expect(() => assertPublicKey("sb_secret_abc")).toThrow(/SECRET/);
    const fakeServiceJwt = `x.${btoa(JSON.stringify({ role: "service_role" }))}.y`;
    expect(() => assertPublicKey(fakeServiceJwt)).toThrow(/service_role/);
    const anonJwt = `x.${btoa(JSON.stringify({ role: "anon" }))}.y`;
    expect(() => assertPublicKey(anonJwt)).not.toThrow();
    expect(() => assertPublicKey("sb_publishable_abc")).not.toThrow();
  });
});
