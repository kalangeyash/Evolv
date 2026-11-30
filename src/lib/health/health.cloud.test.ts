/**
 * Apple Health sync contract, verified against a real Supabase stack. These
 * calls use exactly the RPCs and payload shapes EVOLV Sync (the iOS app)
 * sends, so they double as the server half of the app's contract tests.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { actAs, deleteTestUsers, newUser, publicClient, type TestUser } from "@/test/cloud";
import { addWeight } from "@/lib/db/repos";
import { deleteImportedHealthData, disconnectIntegration, getHealthSummary, listDailyMetrics, listIntegrations, listSamples, listSyncRuns, listSyncStates, listWorkouts } from "./read";

let A: TestUser;
let B: TestUser;
const anon: SupabaseClient = publicClient();
const uuid = () => crypto.randomUUID();

async function register(u: TestUser, installation = `inst-${uuid()}`) {
  const { data, error } = await u.client.rpc("evolv_health_register", {
    installation_id: installation,
    device_name: "iPhone",
    device_model: "iPhone16,2",
    os_version: "26.1",
    app_version: "1.0.0",
    history_start: "2026-11-01",
    enabled_types: ["step_count", "body_mass", "sleep_analysis", "workouts"],
  });
  if (error) throw error;
  return { ...(data as { id: string; reset_generation: number; connection_status: string }), installation };
}

const weigh = (id: string, value: number, start = "2026-11-30T01:40:00Z") => ({
  external_id: id,
  sample_type: "body_mass",
  date: "2026-11-30",
  start_at: start,
  end_at: start,
  value,
  unit: "kg",
  category_value: null,
  source_name: "Smart Scale",
  source_bundle_id: "com.example.scale",
  device: { name: "Scale", manufacturer: "Example" },
  metadata: { was_user_entered: false },
});

const sleepStage = (id: string, stage: string, s: string, e: string) => ({
  external_id: id,
  sample_type: "sleep_analysis",
  date: "2026-11-30",
  start_at: s,
  end_at: e,
  value: (Date.parse(e) - Date.parse(s)) / 60000,
  unit: "min",
  category_value: stage,
  source_name: "Apple Watch",
  source_bundle_id: "com.apple.health",
  device: null,
  metadata: null,
});

const walk = (id: string) => ({
  external_id: id,
  activity_type: "walking",
  workout_type: "walking",
  name: "Outdoor Walk",
  date: "2026-11-25",
  start_at: "2026-11-25T13:00:00Z",
  end_at: "2026-11-25T13:30:00Z",
  duration_sec: 1800,
  active_energy_kcal: 120,
  basal_energy_kcal: 40,
  total_energy_kcal: 160,
  distance_km: 1.24,
  avg_heart_rate: 110,
  max_heart_rate: 131,
  indoor: false,
  source_name: "Apple Watch",
  source_bundle_id: "com.apple.health",
  device: { model: "Watch" },
  metadata: null,
});

async function ingest(u: TestUser, payload: Record<string, unknown>) {
  return u.client.rpc("evolv_health_ingest", { payload: { request_id: uuid(), ...payload } });
}

beforeAll(async () => {
  A = await newUser("health-a");
  B = await newUser("health-b");
});

afterAll(async () => {
  actAs(null);
  await deleteTestUsers();
});

describe("registration", () => {
  it("connects an iPhone once per installation and reconnects the same row", async () => {
    const r1 = await register(A, "inst-a-phone-0001");
    const r2 = await register(A, "inst-a-phone-0001");
    expect(r2.id).toBe(r1.id);
    expect(r1.connection_status).toBe("connected");
    actAs(A);
    expect(await listIntegrations()).toHaveLength(1);
    actAs(null);
  });
});

describe("ingest", () => {
  let integ: { id: string; reset_generation: number };
  beforeAll(async () => {
    integ = await register(A);
  });

  it("stores samples, workouts and daily metrics with the anchor in one transaction", async () => {
    const { data, error } = await ingest(A, {
      integration_id: integ.id,
      reset_generation: integ.reset_generation,
      data_type: "body_mass",
      anchor: "YW5jaG9yLTE=",
      samples: [weigh("HK-W-1", 88.2), sleepStage("HK-S-1", "asleep_core", "2026-11-29T18:00:00Z", "2026-11-29T20:00:00Z")],
      workouts: [walk("HK-WO-1")],
      daily_metrics: [
        { date: "2026-11-30", metric: "steps", value: 10509, unit: "count", sources: ["Apple Watch", "iPhone"] },
        { date: "2026-11-30", metric: "active_energy_kcal", value: 730, unit: "kcal", sources: ["Apple Watch"] },
      ],
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ inserted: 5, updated: 0, deleted: 0, skipped: 0 });

    actAs(A);
    const samples = await listSamples(["body_mass", "sleep_analysis"]);
    expect(samples.map((s) => [s.externalId, s.value, s.sourceName])).toEqual([
      ["HK-S-1", 120, "Apple Watch"],
      ["HK-W-1", 88.2, "Smart Scale"],
    ]);
    expect(samples[1].device).toEqual({ name: "Scale", manufacturer: "Example" });
    const metrics = await listDailyMetrics("2026-11-30", "2026-11-30");
    expect(metrics.find((m) => m.metric === "steps")).toMatchObject({ value: 10509, sources: ["Apple Watch", "iPhone"] });
    const workouts = await listWorkouts();
    expect(workouts[0]).toMatchObject({ externalId: "HK-WO-1", workoutType: "walking", totalEnergyKcal: 160, distanceKm: 1.24 });
    const state = (await listSyncStates()).find((s) => s.dataType === "body_mass")!;
    expect(state.syncStatus).toBe("ok");
    expect(state.lastSuccessfulSyncAt).not.toBeNull();
    actAs(null);
    const anchor = await A.client.from("health_sync_state").select("anchor_data").eq("data_type", "body_mass").single();
    expect(anchor.data!.anchor_data).toBe("YW5jaG9yLTE=");
  });

  it("re-sending the same records creates no duplicates (manual Sync Now twice)", async () => {
    const { data } = await ingest(A, {
      integration_id: integ.id,
      reset_generation: integ.reset_generation,
      samples: [weigh("HK-W-1", 88.2)],
      workouts: [walk("HK-WO-1")],
      daily_metrics: [{ date: "2026-11-30", metric: "steps", value: 10509, unit: "count", sources: ["Apple Watch", "iPhone"] }],
    });
    expect(data).toMatchObject({ inserted: 0, updated: 0, skipped: 3 });
    const count = await A.client.from("health_samples").select("id", { count: "exact", head: true }).eq("external_id", "HK-W-1");
    expect(count.count).toBe(1);
  });

  it("a retried request (same request id) returns the first result and applies once", async () => {
    const payload = { request_id: uuid(), integration_id: integ.id, reset_generation: integ.reset_generation, samples: [weigh("HK-W-2", 87.9, "2026-11-30T02:00:00Z")] };
    const first = await A.client.rpc("evolv_health_ingest", { payload });
    const retry = await A.client.rpc("evolv_health_ingest", { payload });
    expect(first.data).toMatchObject({ inserted: 1 });
    expect(retry.data).toEqual(first.data);
  });

  it("updates changed records and keeps one copy when a batch repeats an id", async () => {
    const { data, error } = await ingest(A, {
      integration_id: integ.id,
      reset_generation: integ.reset_generation,
      samples: [weigh("HK-W-1", 88.0), weigh("HK-W-1", 88.1)],
      daily_metrics: [{ date: "2026-11-30", metric: "steps", value: 12000, unit: "count", sources: ["Apple Watch"] }],
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ inserted: 0, updated: 2 });
    const row = await A.client.from("health_samples").select("value").eq("external_id", "HK-W-1").single();
    expect(Number(row.data!.value)).toBe(88.1); // the last copy in the batch wins
  });

  it("deletions soft-delete Apple Health rows and never touch EVOLV's own records", async () => {
    actAs(A);
    await addWeight("2026-11-30", 88.4, "typed in EVOLV");
    actAs(null);
    const { data } = await ingest(A, {
      integration_id: integ.id,
      reset_generation: integ.reset_generation,
      deleted: ["HK-W-1", "HK-WO-1", "does-not-exist"],
      delete_daily_metrics: [{ date: "2026-11-30", metric: "active_energy_kcal" }],
    });
    expect(data).toMatchObject({ deleted: 3 });
    const s = await A.client.from("health_samples").select("deleted_at").eq("external_id", "HK-W-1").single();
    expect(s.data!.deleted_at).not.toBeNull();
    actAs(A);
    expect((await listSamples(["body_mass"])).map((x) => x.externalId)).toEqual(["HK-W-2"]);
    expect(await listWorkouts()).toHaveLength(0);
    expect((await listDailyMetrics("2026-11-30", "2026-11-30")).map((m) => m.metric)).toEqual(["steps"]);
    actAs(null);
    const evolv = await A.client.from("weight_entries").select("weight_kg,source");
    expect(evolv.data).toEqual([{ weight_kg: 88.4, source: "manual" }]);
  });

  it("a sample that reappears in HealthKit is restored", async () => {
    const { data } = await ingest(A, { integration_id: integ.id, reset_generation: integ.reset_generation, samples: [weigh("HK-W-1", 88.1)] });
    expect(data).toMatchObject({ updated: 1 });
    const s = await A.client.from("health_samples").select("deleted_at").eq("external_id", "HK-W-1").single();
    expect(s.data!.deleted_at).toBeNull();
  });

  it("a failing batch stores nothing and does not move the anchor", async () => {
    const bad = { ...weigh("HK-BAD", 80), end_at: "2026-11-29T00:00:00Z" }; // ends before it starts
    const { error } = await ingest(A, {
      integration_id: integ.id,
      reset_generation: integ.reset_generation,
      data_type: "body_mass",
      anchor: "YW5jaG9yLTI=",
      samples: [weigh("HK-OK-IN-BAD-BATCH", 80), bad],
    });
    expect(error?.code).toBe("23514");
    const none = await A.client.from("health_samples").select("id").eq("external_id", "HK-OK-IN-BAD-BATCH");
    expect(none.data).toEqual([]);
    const anchor = await A.client.from("health_sync_state").select("anchor_data").eq("data_type", "body_mass").single();
    expect(anchor.data!.anchor_data).toBe("YW5jaG9yLTE=");
  });

  it("rejects oversized batches", async () => {
    const samples = Array.from({ length: 2001 }, (_, i) => weigh(`HK-MANY-${i}`, 80));
    const { error } = await ingest(A, { integration_id: integ.id, reset_generation: integ.reset_generation, samples });
    expect(error?.code).toBe("54000");
  });

  it("announces health table changes on the account's sync_state (for Realtime refresh)", async () => {
    await ingest(A, { integration_id: integ.id, reset_generation: integ.reset_generation, daily_metrics: [{ date: "2026-11-29", metric: "steps", value: 4000, unit: "count", sources: [] }] });
    const st = await A.client.from("sync_state").select("changed_tables").single();
    expect(st.data!.changed_tables).toContain("health_daily_metrics");
  });
});

describe("run history and status", () => {
  it("records runs once, updates the integration, and never moves status backwards", async () => {
    const integ = await register(A, "inst-a-runs-0001");
    const run = (id: string, status: string, finished: string, error: string | null = null) => ({
      id,
      integration_id: integ.id,
      trigger: "manual",
      status,
      started_at: new Date(Date.parse(finished) - 3000).toISOString(),
      finished_at: finished,
      duration_ms: 3000,
      inserted: 4,
      updated: 1,
      deleted: 0,
      skipped: 2,
      failed: status === "failed" ? 1 : 0,
      error,
      details: { types: [{ dataType: "step_count", status: "ok" }] },
      types: [{ data_type: "step_count", status: status === "failed" ? "failed" : "ok", error }],
    });
    const r1 = run(uuid(), "success", "2026-11-30T10:00:00Z");
    expect((await A.client.rpc("evolv_health_record_run", { run: r1 })).data).toEqual({ recorded: true });
    expect((await A.client.rpc("evolv_health_record_run", { run: r1 })).data).toEqual({ recorded: false });
    // An older failed run arriving later (offline outbox) must not overwrite the newer success.
    await A.client.rpc("evolv_health_record_run", { run: run(uuid(), "failed", "2026-11-30T09:00:00Z", "The network connection was lost.") });
    actAs(A);
    const i = (await listIntegrations()).find((x) => x.id === integ.id)!;
    expect(i.lastStatus).toBe("success");
    expect(i.lastSyncAt).toBe("2026-11-30T10:00:00.000Z");
    expect(i.lastError).toBeNull();
    const runs = (await listSyncRuns()).filter((r) => r.integrationId === integ.id);
    expect(runs.map((r) => r.status)).toEqual(["success", "failed"]);
    actAs(null);
    // A newer failure does show.
    await A.client.rpc("evolv_health_record_run", { run: run(uuid(), "failed", "2026-11-30T11:00:00Z", "Session expired") });
    actAs(A);
    const j = (await listIntegrations()).find((x) => x.id === integ.id)!;
    expect(j).toMatchObject({ lastStatus: "failed", lastError: "Session expired", lastSyncAt: "2026-11-30T10:00:00.000Z" });
    const st = (await listSyncStates()).find((s) => s.integrationId === integ.id && s.dataType === "step_count")!;
    expect(st).toMatchObject({ syncStatus: "failed", lastError: "Session expired" });
    actAs(null);
  });
});

describe("disconnect and delete", () => {
  it("a disconnected iPhone cannot upload until it reconnects", async () => {
    const integ = await register(A, "inst-a-disc-0001");
    actAs(A);
    expect(await disconnectIntegration(integ.id)).toBe(1);
    actAs(null);
    const { error } = await ingest(A, { integration_id: integ.id, reset_generation: 0, samples: [weigh(`HK-${uuid()}`, 80)] });
    expect(error?.code).toBe("EV403");
    const again = await register(A, "inst-a-disc-0001");
    expect(again.connection_status).toBe("connected");
    const ok = await ingest(A, { integration_id: integ.id, reset_generation: again.reset_generation, samples: [weigh(`HK-${uuid()}`, 80)] });
    expect(ok.error).toBeNull();
  });

  it("deleting imported records keeps EVOLV data, resets anchors and forces a fresh import", async () => {
    const integ = await register(A, "inst-a-del-0001");
    await ingest(A, { integration_id: integ.id, reset_generation: integ.reset_generation, data_type: "step_count", anchor: "eA==", daily_metrics: [{ date: "2026-11-28", metric: "steps", value: 5, unit: "count", sources: [] }] });
    actAs(A);
    const before = await getHealthSummary();
    expect(before.metrics.steps.count).toBeGreaterThan(0);
    const r = await deleteImportedHealthData(false);
    expect(r.samples).toBeGreaterThan(0);
    const after = await getHealthSummary();
    expect(after.samples).toEqual({});
    expect(after.workouts.count).toBe(0);
    expect(await listSyncStates()).toEqual([]);
    const i = (await listIntegrations()).find((x) => x.id === integ.id)!;
    expect(i.resetGeneration).toBe(integ.reset_generation + 1);
    expect(i.connectionStatus).toBe("connected");
    actAs(null);
    // The app still holding the old generation is told to start over.
    const stale = await ingest(A, { integration_id: integ.id, reset_generation: integ.reset_generation, samples: [weigh(`HK-${uuid()}`, 80)] });
    expect(stale.error?.code).toBe("EV410");
    const evolv = await A.client.from("weight_entries").select("id");
    expect(evolv.data).toHaveLength(1);
  });
});

describe("isolation", () => {
  it("B cannot read A's Apple Health data or upload into A's integration", async () => {
    const aInteg = await register(A, "inst-a-iso-0001");
    await ingest(A, { integration_id: aInteg.id, reset_generation: aInteg.reset_generation, samples: [weigh("HK-A-ONLY", 81)] });
    for (const t of ["health_integrations", "health_sync_state", "health_samples", "health_daily_metrics", "health_workouts", "health_sync_runs"]) {
      const r = await B.client.from(t).select("id");
      expect(r.error, t).toBeNull();
      expect(r.data, t).toEqual([]);
    }
    const hijack = await ingest(B, { integration_id: aInteg.id, reset_generation: 0, samples: [weigh("HK-B-INTO-A", 1)] });
    expect(hijack.error?.code).toBe("EV404");
    const run = await B.client.rpc("evolv_health_record_run", {
      run: { id: uuid(), integration_id: aInteg.id, trigger: "manual", status: "success", started_at: "2026-11-30T00:00:00Z", finished_at: "2026-11-30T00:00:01Z" },
    });
    expect(run.error?.code).toBe("EV404");
    // B's disconnect and delete affect only B.
    await B.client.rpc("evolv_health_disconnect", { p_integration: aInteg.id });
    await B.client.rpc("evolv_health_delete_data", { also_disconnect: true });
    const aStill = await A.client.from("health_integrations").select("connection_status").eq("id", aInteg.id).single();
    expect(aStill.data!.connection_status).toBe("connected");
    const aSample = await A.client.from("health_samples").select("id").eq("external_id", "HK-A-ONLY");
    expect(aSample.data).toHaveLength(1);
  });

  it("B's sample with A's external id is B's own row, and user_id in a payload is ignored", async () => {
    const bInteg = await register(B);
    const { error } = await ingest(B, { integration_id: bInteg.id, reset_generation: bInteg.reset_generation, samples: [{ ...weigh("HK-A-ONLY", 70), user_id: A.id }] });
    expect(error).toBeNull();
    const aRow = await A.client.from("health_samples").select("value").eq("external_id", "HK-A-ONLY").single();
    expect(Number(aRow.data!.value)).toBe(81);
    const bRow = await B.client.from("health_samples").select("user_id,value").eq("external_id", "HK-A-ONLY").single();
    expect(bRow.data).toMatchObject({ user_id: B.id });
  });

  it("A cannot write a health row owned by B directly", async () => {
    const res = await A.client.from("health_daily_metrics").insert({ user_id: B.id, date: "2026-11-30", metric: "steps", value: 1, unit: "count" });
    expect(res.error?.code).toBe("42501");
  });

  it("anonymous users can neither read nor call the sync functions", async () => {
    const r = await anon.from("health_samples").select("id");
    expect(r.error?.code).toBe("42501");
    for (const [fn, args] of [
      ["evolv_health_register", { installation_id: "anon-install-1" }],
      ["evolv_health_ingest", { payload: {} }],
      ["evolv_health_record_run", { run: {} }],
      ["evolv_health_disconnect", {}],
      ["evolv_health_delete_data", {}],
      ["evolv_health_summary", {}],
    ] as const) {
      const res = await anon.rpc(fn, args);
      expect(res.error, fn).not.toBeNull();
    }
  });
});
