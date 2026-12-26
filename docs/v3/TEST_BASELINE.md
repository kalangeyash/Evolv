# V3 test baseline

Recorded 2026-12-26 on `feature/v3-platform-evolution` at `3388480`, before any V3 change. Machine: macOS 27.2 (arm64), Node 23.9.0, pnpm 10.13.1, Swift 6.4.2 (Command Line Tools).

| Check | Command | Result |
|---|---|---|
| Install | `pnpm install` (already installed, lockfile unchanged) | OK |
| Types | `pnpm typecheck` | **Clean** (exit 0) |
| Lint | `pnpm lint` | **Clean** (exit 0) |
| Unit + component | `pnpm test` | **187 passed, 8 skipped** (13 files). The 8 skipped are `real-report.test.ts`, which waits for a private, git-ignored fixture. |
| Production build | `BASE_PATH=/Evolv pnpm build` | **OK**: 24 static routes; the service worker precaches 193 URLs; `out/_next/static` is 2.9 MB |
| iOS core bundle | `node scripts/build-ios-core.mjs --check` | **Current** (`a2fab3d05a4a`, 536 KB) |
| Swift checks | `cd ios/EVOLVSyncKit && swift run evolv-sync-checks` | **45 passed, 0 failed** |
| Cloud integration | `pnpm test:cloud` | **Not run:** Docker daemon not running, so no local Supabase stack |
| End-to-end | `pnpm test:e2e` | **Not run:** needs the local stack and a build against it |
| Migration check | `pnpm db:reset` | **Not run:** needs Docker |
| Xcode / Simulator / device | — | **Not available:** Command Line Tools only, and no iPhone attached |

## Last recorded results from earlier sessions (not re-run here)

From TESTING.md (2026-11-30): cloud 186 passed / 1 skipped; e2e 52 passed / 4 skipped by design.

## Reproduction tests added before fixes

`src/lib/analytics/v3-regressions.test.ts`, run against the unmodified V2 code: **19 failed, 7 passed** (26). Each failure matched the defect described in REPOSITORY_AUDIT.md. The 7 that passed were boundary cases that V2 already handled (for example, values clearly outside the band).

## Final results on the V3 branch (for comparison)

Docker was started later in the session, so the cloud and e2e suites that were blocked at baseline have now run.

| Check | Baseline (`3388480`) | V3 (`HEAD`) |
|---|---|---|
| Unit + component | 187 passed, 8 skipped | 385 passed, 9 skipped |
| Cloud | not run | 253 passed, 1 skipped (upgrade path, and a fresh stack) |
| e2e | not run | 223 passed, 9 skipped by design (8 projects) |
| Swift checks | 45/45 | 45/45 |
| iOS core bundle | current | current (rebuilt) |
| `out/_next/static` | 2.9 MB | 3.8 MB |
