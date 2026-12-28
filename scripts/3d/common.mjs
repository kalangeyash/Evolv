/** Shared by the 3D exercise scripts: paths, the upstream pin, hashing, and loading the app's TypeScript. */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const PIN = JSON.parse(readFileSync(join(ROOT, "scripts/3d/upstream.json"), "utf8"));
/** Folder name on the website, so a new upstream version never mixes with cached files of the old one. */
export const VERSION = `${PIN.version}-${PIN.commit.slice(0, 7)}`;
export const LOCK_FILE = join(ROOT, "scripts/3d/assets.lock.json");
export const PUBLIC_DIR = join(ROOT, "public/exercise3d", VERSION);
export const CACHE_DIR = join(ROOT, "node_modules/.cache/exercise3d");
export const DATA_DIR = join(ROOT, "src/lib/exercise3d/data");

export const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));

/** Every file below `dir`, as sorted "a/b.c" paths. */
export function walk(dir) {
  const out = [];
  (function go(d) {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) go(p);
      else out.push(relative(dir, p).split(sep).join("/"));
    }
  })(dir);
  return out.sort();
}

export const readBuffer = (file) => {
  const b = readFileSync(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

/** Import a TypeScript module of the app, with its "@/" alias. */
export async function importTs(path) {
  const { runnerImport } = await import("vite");
  const { module } = await runnerImport(join(ROOT, path), {
    configFile: false,
    root: ROOT,
    logLevel: "error",
    resolve: { alias: [{ find: /^@\//, replacement: `${ROOT}/src/` }] },
  });
  return module;
}

export function requireAssets() {
  if (!existsSync(join(PUBLIC_DIR, "catalog.json"))) {
    console.error("The 3D exercise files are missing. Run `pnpm 3d:sync` first.");
    process.exit(1);
  }
  return PUBLIC_DIR;
}
