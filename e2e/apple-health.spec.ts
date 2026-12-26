/**
 * Apple Health on the website, end to end: the records are uploaded exactly
 * as EVOLV Sync uploads them from an iPhone (same RPCs, same payloads, signed
 * in as the user with the public key), then the real website must show them,
 * update live when more arrive, reconcile them with EVOLV's own records, and
 * delete them on request. HealthKit itself is NOT exercised here: that needs a
 * physical iPhone (see ios/README.md, "Physical-device test plan").
 */
import { expect, test, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createUser, signIn } from "./auth";

const DAY = "2026-11-28";

function env() {
  const out = execSync("pnpm exec supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const e: Record<string, string> = {};
  for (const line of out.split("\n")) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) e[m[1]] = m[2];
  }
  return { url: e.API_URL, key: e.PUBLISHABLE_KEY || e.ANON_KEY };
}

/** A stand-in for EVOLV Sync: the user's own session and the public key, nothing else. */
async function iPhone(user: { email: string; password: string }) {
  const { url, key } = env();
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const { error } = await sb.auth.signInWithPassword(user);
  if (error) throw error;
  const reg = await sb.rpc("evolv_health_register", {
    installation_id: `e2e-${Date.now()}`,
    device_name: "iPhone",
    device_model: "iPhone16,2",
    os_version: "26.1",
    app_version: "1.0.0",
    history_start: "2026-11-01",
    enabled_types: ["step_count", "active_energy", "basal_energy", "sleep_analysis", "resting_heart_rate", "body_mass", "workouts"],
  });
  if (reg.error) throw reg.error;
  return { sb, integration: reg.data as { id: string; reset_generation: number } };
}

async function ingest(sb: SupabaseClient, integration: { id: string; reset_generation: number }, payload: Record<string, unknown>) {
  const { error } = await sb.rpc("evolv_health_ingest", { payload: { request_id: crypto.randomUUID(), integration_id: integration.id, reset_generation: integration.reset_generation, ...payload } });
  if (error) throw error;
}

const stage = (id: string, v: string, s: string, e: string) => ({
  external_id: id, sample_type: "sleep_analysis", date: DAY, start_at: s, end_at: e,
  value: (Date.parse(e) - Date.parse(s)) / 60000, unit: "min", category_value: v,
  source_name: "Apple Watch", source_bundle_id: "com.apple.health", device: null, metadata: null,
});

async function seed(user: { email: string; password: string }) {
  const phone = await iPhone(user);
  await ingest(phone.sb, phone.integration, {
    samples: [
      // Night of 27→28 Nov, 23:00–07:00 IST.
      stage("S1", "asleep_core", "2026-11-27T17:30:00Z", "2026-11-27T20:30:00Z"),
      stage("S2", "asleep_deep", "2026-11-27T20:30:00Z", "2026-11-27T21:30:00Z"),
      stage("S3", "asleep_rem", "2026-11-27T21:30:00Z", "2026-11-27T23:00:00Z"),
      stage("S4", "asleep_core", "2026-11-27T23:00:00Z", "2026-11-28T01:30:00Z"),
      { external_id: "RHR1", sample_type: "resting_heart_rate", date: DAY, start_at: "2026-11-28T10:00:00Z", end_at: "2026-11-28T10:00:00Z", value: 57, unit: "bpm", category_value: null, source_name: "Apple Watch", source_bundle_id: "com.apple.health", device: null, metadata: null },
      { external_id: "W1", sample_type: "body_mass", date: DAY, start_at: "2026-11-28T01:40:00Z", end_at: "2026-11-28T01:40:00Z", value: 87.6, unit: "kg", category_value: null, source_name: "Smart Scale", source_bundle_id: "com.example.scale", device: null, metadata: null },
    ],
    workouts: [
      { external_id: "WO1", activity_type: "traditional_strength_training", workout_type: "strength", name: "Traditional Strength Training", date: DAY, start_at: "2026-11-28T12:30:00Z", end_at: "2026-11-28T13:25:00Z", duration_sec: 3300, active_energy_kcal: 310, basal_energy_kcal: 90, total_energy_kcal: 400, distance_km: null, avg_heart_rate: 118, max_heart_rate: 151, indoor: true, source_name: "Apple Watch", source_bundle_id: "com.apple.health", device: null, metadata: null },
    ],
    daily_metrics: [
      { date: DAY, metric: "steps", value: 12345, unit: "count", sources: ["Apple Watch", "iPhone"] },
      { date: DAY, metric: "active_energy_kcal", value: 640, unit: "kcal", sources: ["Apple Watch"] },
      { date: DAY, metric: "move_goal_kcal", value: 600, unit: "kcal", sources: ["Apple Watch"] },
      { date: DAY, metric: "basal_energy_kcal", value: 1850, unit: "kcal", sources: ["Apple Watch"] },
    ],
  });
  await phone.sb.rpc("evolv_health_record_run", {
    run: { id: crypto.randomUUID(), integration_id: phone.integration.id, trigger: "initial", status: "success", started_at: new Date(Date.now() - 4000).toISOString(), finished_at: new Date().toISOString(), duration_ms: 4000, inserted: 11, updated: 0, deleted: 0, skipped: 0, failed: 0, error: null, details: { types: [], pendingTypes: [] }, types: [] },
  });
  return phone;
}

async function freshAccount(page: Page) {
  const user = await createUser();
  await signIn(page, user);
  await page.getByRole("button", { name: /Start fresh/ }).click();
  await expect(page.getByText("Account ready")).toBeVisible();
  return user;
}

test("Apple Health records from EVOLV Sync appear across EVOLV, update live, and can be deleted", async ({ page }) => {
  const user = await freshAccount(page);
  const phone = await seed(user);

  await page.goto("integrations/");
  await expect(page.getByRole("heading", { name: "Integrations" })).toBeVisible();
  await expect(page.getByText(/^Connected/).first()).toBeVisible();
  await expect(page.getByText("EVOLV app on 1 iPhone")).toBeVisible();
  await expect(page.getByText("First import").first()).toBeVisible();

  // Activity: Apple Health steps and energy, labelled with their source.
  await page.goto(`activity/?date=${DAY}`);
  await expect(page.getByText("12,345").first()).toBeVisible();
  await expect(page.getByText(/From Apple Health/).first()).toBeVisible();
  await expect(page.getByText("Total (Apple estimate)")).toBeVisible();
  await expect(page.getByText("2,490 kcal")).toBeVisible(); // 640 active + 1,850 resting

  // A new upload from the iPhone shows up without reloading (Realtime / focus refresh).
  await ingest(phone.sb, phone.integration, { daily_metrics: [{ date: DAY, metric: "steps", value: 15001, unit: "count", sources: ["Apple Watch"] }] });
  await expect(page.getByText("15,001").first()).toBeVisible({ timeout: 15_000 });

  // A manual EVOLV value for the same day wins over Apple Health.
  await page.getByRole("button", { name: /^(Edit|Override)$/ }).first().click();
  await page.getByRole("textbox", { name: "Steps", exact: true }).fill("9000");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByText("9,000").first()).toBeVisible();

  // Sleep & Recovery: one night, stages counted once, resting heart rate.
  await page.goto(`sleep/?date=${DAY}`);
  await expect(page.getByText("8 h 00 min").first()).toBeVisible();
  await expect(page.getByText(/Night ending/)).toBeVisible();

  // Body: the smart-scale weigh-in fills a day without an EVOLV weigh-in.
  await page.goto("body/");
  await expect(page.getByText("87.6 kg").first()).toBeVisible();

  // Training: the Apple Watch workout, without invented sets.
  await page.goto("workouts/");
  await expect(page.getByText("Traditional Strength Training").first()).toBeVisible();
  await expect(page.getByText(/No sets or reps: Apple Health does not record them/).first()).toBeVisible();

  // Website "Sync Now" refreshes cloud data and reports the real last upload.
  await page.goto("integrations/");
  await page.getByRole("button", { name: "Sync Now" }).first().click();
  await expect(page.getByText(/Refreshed\. The EVOLV iPhone app last uploaded Apple Health data/)).toBeVisible();

  // Delete imported records (explicit confirmation); EVOLV's own entry stays.
  await page.getByRole("button", { name: "Delete imported records" }).click();
  const confirm = page.getByRole("button", { name: "Delete permanently" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await confirm.click();
  await expect(page.getByText(/Deleted \d+ imported Apple Health records/)).toBeVisible();
  await page.goto(`activity/?date=${DAY}`);
  await expect(page.getByText("9,000").first()).toBeVisible();
  await expect(page.getByText("15,001")).toHaveCount(0);
});

test("without EVOLV Sync, the website explains how to connect and never pretends to read Apple Health", async ({ page }) => {
  await freshAccount(page);
  await page.goto("integrations/");
  await expect(page.getByText("Not set up")).toBeVisible();
  await expect(page.getByText("No iPhone connected yet")).toBeVisible();
  await page.getByRole("button", { name: "Open EVOLV on iPhone" }).click();
  await expect(page.getByRole("dialog")).toContainText(/Install the EVOLV app/);
  await page.keyboard.press("Escape");
  await page.goto(`sleep/?date=${DAY}`);
  await expect(page.getByText("No sleep or recovery data in this range")).toBeVisible();
});
