#!/usr/bin/env node
/**
 * Puts the pinned upstream 3D exercise files in public/exercise3d/<version>/.
 *
 *   pnpm 3d:sync                 download the pinned commit, check every file, copy, draw previews
 *   pnpm 3d:sync --update-lock   accept the files of a newly pinned commit (docs/3d-exercises/UPDATING_UPSTREAM.md)
 *   EVOLV_3D_SOURCE=/path        use a local checkout or mirror of the upstream repository instead
 *
 * Every file must match its SHA-256 in assets.lock.json, whatever the
 * source, so a changed or tampered upstream can never reach the website.
 * The files are git-ignored: about 290 MB that anyone can download again.
 */
import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { CACHE_DIR, LOCK_FILE, PIN, PUBLIC_DIR, ROOT, VERSION, readJson, sha256, walk } from "./common.mjs";
import { drawPreviews } from "./previews.mjs";

const updateLock = process.argv.includes("--update-lock");
const wanted = (p) => /^(catalog\.json|clips\/[\w-]+\.bin|rigs\/[\w-]+\.(bin|json)|skins\/(male|female)\.jpg|equipment\/([\w-]+\.(bin|json)|gym3d-LICENSE\.txt))$/.test(p);

async function source() {
  if (process.env.EVOLV_3D_SOURCE) return process.env.EVOLV_3D_SOURCE;
  const dir = join(CACHE_DIR, PIN.commit);
  if (existsSync(join(dir, "data/catalog.json"))) return dir;
  mkdirSync(CACHE_DIR, { recursive: true });
  const tmp = mkdtempSync(join(CACHE_DIR, "download-"));
  try {
    const url = `${PIN.repository.replace("https://github.com/", "https://codeload.github.com/")}/tar.gz/${PIN.commit}`;
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} for ${url}. If the upstream repository is gone, point EVOLV_3D_SOURCE at a mirror.`);
    const tar = join(tmp, "source.tar.gz");
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tar));
    execFileSync("tar", ["-xzf", tar, "-C", tmp, "--strip-components=1"]);
    rmSync(tar);
    renameSync(tmp, dir);
    return dir;
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

const from = join(await source(), "data");
const files = walk(from).filter(wanted);
const seen = {};
for (const f of files) {
  const b = readFileSync(join(from, f));
  seen[f] = [b.length, sha256(b)];
}
if (updateLock) {
  writeFileSync(LOCK_FILE, `{\n"commit": ${JSON.stringify(PIN.commit)},\n"files": {\n${Object.entries(seen).map(([f, v]) => `${JSON.stringify(f)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n}\n`);
  console.log(`Locked ${files.length} files.`);
}
const lock = readJson(LOCK_FILE);
if (lock.commit !== PIN.commit) throw new Error("assets.lock.json is for another commit. Run `pnpm 3d:sync --update-lock` and review the change.");
const wrong = [...new Set([...Object.keys(lock.files), ...files])].filter((f) => !lock.files[f] || !seen[f] || lock.files[f][1] !== seen[f][1]);
if (wrong.length) throw new Error(`${wrong.length} files do not match assets.lock.json, for example ${wrong.slice(0, 3).join(", ")}. Nothing was copied.`);

// Only this folder's own generated content is replaced; other versions stay until removed by hand.
let copied = 0;
for (const f of files) {
  const to = join(PUBLIC_DIR, f);
  if (existsSync(to) && sha256(readFileSync(to)) === lock.files[f][1]) continue;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(from, f), to);
  copied++;
}
copyFileSync(join(ROOT, "THIRD_PARTY_NOTICES.md"), join(PUBLIC_DIR, "LICENSES.md"));
const previews = await drawPreviews();
// What the app checks downloads against. Its own hash is compiled into the app (data/catalog.json).
writeFileSync(join(PUBLIC_DIR, "manifest.json"), JSON.stringify({ version: VERSION, files: lock.files }));
const bytes = Object.values(lock.files).reduce((a, [n]) => a + n, 0);
console.log(`3D exercises ${VERSION}: ${files.length} files (${(bytes / 1e6).toFixed(0)} MB) verified, ${copied} copied, ${previews} previews drawn.`);
