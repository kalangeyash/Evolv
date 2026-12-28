// Pre-build check of the public Supabase settings that get inlined into the
// static bundle. Fails the build when:
//  - a SECRET / service_role key was supplied (it would bypass Row Level Security);
//  - running in CI (GitHub Actions) without the URL and publishable key, which
//    would otherwise deploy a site that cannot reach its database.
import { existsSync, readFileSync } from "node:fs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const ci = !!process.env.CI;

function fail(msg) {
  console.error(`check-env: ${msg}`);
  process.exit(1);
}

if (key.startsWith("sb_secret_")) fail("a Supabase SECRET key was supplied as the public key. Use the publishable key (sb_publishable_…).");
const parts = key.split(".");
if (parts.length === 3) {
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (payload.role && payload.role !== "anon") fail(`a "${payload.role}" JWT was supplied as the public key. Only the anon/publishable key may be used.`);
  } catch {
    /* not a JWT */
  }
}
if (url && !/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url)) {
  fail("NEXT_PUBLIC_SUPABASE_URL must use https:// (http is allowed only for a local stack).");
}
if (!url || !key) {
  if (ci) fail("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY) must be set. Add them as GitHub Actions secrets.");
  console.warn("check-env: Supabase settings are not set; the build will show a 'not connected' screen.");
} else {
  console.log(`check-env: Supabase project ${new URL(url).host}, public key type ${key.startsWith("sb_publishable_") ? "publishable" : "anon (legacy)"}.`);
}

// The 3D exercise files are not in Git (scripts/3d/sync.mjs downloads the
// pinned release). Without them the site works but shows no demonstrations.
const pin = JSON.parse(readFileSync(new URL("./3d/upstream.json", import.meta.url), "utf8"));
const files = new URL(`../public/exercise3d/${pin.version}-${pin.commit.slice(0, 7)}/manifest.json`, import.meta.url);
if (!existsSync(files)) {
  if (ci) fail("the 3D exercise files are missing. Run `pnpm 3d:sync` before the build.");
  console.warn("check-env: the 3D exercise files are missing, so demonstrations will not load. Run `pnpm 3d:sync`.");
}
