/**
 * Helpers for tests that run against a REAL Supabase stack (never mocks).
 *
 * By default they use the local stack started with `pnpm db:start`
 * (Postgres + Auth + PostgREST + Realtime in Docker). To run against a
 * dedicated cloud TEST project instead, set SUPABASE_TEST_URL,
 * SUPABASE_TEST_PUBLISHABLE_KEY and SUPABASE_TEST_SERVICE_KEY. Never point
 * these at the production project: tests create and delete users.
 *
 * The service key is used only here, in Node, to create and remove test
 * users. It never appears in application code or in the browser bundle.
 */
import { execSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { setSupabaseClient } from "@/lib/supabase/client";

interface TestEnv {
  url: string;
  publishableKey: string;
  serviceKey: string;
}

let cached: TestEnv | null = null;

export function testEnv(): TestEnv {
  if (cached) return cached;
  if (process.env.SUPABASE_TEST_URL) {
    cached = {
      url: process.env.SUPABASE_TEST_URL,
      publishableKey: process.env.SUPABASE_TEST_PUBLISHABLE_KEY ?? "",
      serviceKey: process.env.SUPABASE_TEST_SERVICE_KEY ?? "",
    };
    return cached;
  }
  const out = execSync("pnpm exec supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const env: Record<string, string> = {};
  for (const line of out.split("\n")) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) env[m[1]] = m[2];
  }
  cached = {
    url: env.API_URL,
    publishableKey: env.PUBLISHABLE_KEY || env.ANON_KEY,
    serviceKey: env.SECRET_KEY || env.SERVICE_ROLE_KEY,
  };
  if (!cached.url || !cached.publishableKey || !cached.serviceKey) {
    throw new Error("Local Supabase is not running. Start it with `pnpm db:start`.");
  }
  return cached;
}

export function isStackAvailable(): boolean {
  try {
    testEnv();
    return true;
  } catch {
    return false;
  }
}

/** A client exactly like the browser's: publishable key, RLS applies. */
export function publicClient(): SupabaseClient {
  const e = testEnv();
  return createClient(e.url, e.publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

let admin: SupabaseClient | null = null;
function adminClient(): SupabaseClient {
  if (admin) return admin;
  const e = testEnv();
  admin = createClient(e.url, e.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  client: SupabaseClient;
}

const created: string[] = [];

/** Create a confirmed user and return a signed-in client for it. */
export async function newUser(label = "user"): Promise<TestUser> {
  const email = `evolv-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const password = `Test-${Math.random().toString(36).slice(2)}-9x`;
  const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  created.push(data.user.id);
  const client = publicClient();
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;
  return { id: data.user.id, email, password, client };
}

/** A second "device" signed in to the same account. */
export async function sameUserOnAnotherDevice(u: TestUser): Promise<TestUser> {
  const client = publicClient();
  const { error } = await client.auth.signInWithPassword({ email: u.email, password: u.password });
  if (error) throw error;
  return { ...u, client };
}

/** Route the app's repositories through this user's client. */
export function actAs(u: TestUser | null) {
  setSupabaseClient(u ? u.client : null);
}

export async function deleteTestUsers() {
  while (created.length) {
    const id = created.pop()!;
    await adminClient().auth.admin.deleteUser(id);
  }
}
