import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The one Supabase client used by the browser.
 *
 * Only the public publishable key (or legacy anon key) may ever reach this
 * file. It is safe to ship because every table is protected by Row Level
 * Security; a secret / service_role key would bypass RLS and is refused.
 *
 * NEXT_PUBLIC_* values are inlined by Next.js at build time, so they must be
 * referenced literally (no dynamic process.env lookups).
 */
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

export const AUTH_STORAGE_KEY = "evolv-auth";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** Throws if a key would grant more than public, RLS-limited access. */
export function assertPublicKey(key: string): void {
  if (!key) throw new ConfigError("Supabase key is missing.");
  if (key.startsWith("sb_secret_")) {
    throw new ConfigError("A Supabase SECRET key was supplied to the browser build. Use the publishable key instead.");
  }
  const parts = key.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (payload?.role && payload.role !== "anon") {
        throw new ConfigError(`A Supabase "${payload.role}" key was supplied to the browser build. Only the anon/publishable key is allowed.`);
      }
    } catch (e) {
      if (e instanceof ConfigError) throw e;
    }
  }
}

export function supabaseConfig(): { url: string; key: string } | null {
  if (!URL || !KEY) return null;
  return { url: URL, key: KEY };
}

export function isSupabaseConfigured(): boolean {
  return supabaseConfig() !== null;
}

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (client) return client;
  const cfg = supabaseConfig();
  if (!cfg) {
    throw new ConfigError("EVOLV is not connected to a database. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY at build time.");
  }
  assertPublicKey(cfg.key);
  client = createClient(cfg.url, cfg.key, {
    auth: {
      flowType: "pkce",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: AUTH_STORAGE_KEY,
    },
    global: { headers: { "x-client-info": "evolv-web" } },
  });
  return client;
}

/** Tests (and only tests) point the repositories at a client of their choosing. */
export function setSupabaseClient(c: SupabaseClient | null) {
  client = c;
}
