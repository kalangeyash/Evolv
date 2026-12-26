# EVOLV V3: Testing

Baseline before V3: [TEST_BASELINE.md](TEST_BASELINE.md). Every number below comes from commands run on this branch. Final results with commit hashes are in [FINAL_AUDIT.md](FINAL_AUDIT.md).

## Suites

| Suite | Command | Runs against | What it covers |
|---|---|---|---|
| Types | `pnpm typecheck` | — | Strict TypeScript across `src`, `e2e`, scripts |
| Lint | `pnpm lint` | — | ESLint with `eslint-config-next` core-web-vitals and TypeScript rules (includes React hooks and basic jsx-a11y rules) |
| Unit and component | `pnpm test` | jsdom | Domain logic, regressions, primitives |
| Cloud integration | `pnpm test:cloud` | Local Supabase stack (Docker) with synthetic accounts | RLS, `evolv_apply`, idempotency, sync, migrations, backups, imports, health ingest, V3 schema |
| End-to-end | `pnpm test:e2e` | A production build served from `out/` at `/Evolv`, against the local stack | Every route, the lifecycle flows, auth, offline, layout, accessibility of chart tables |
| Performance | `pnpm perf` | jsdom, synthetic 30 days to 10 years | Timings of every engine (PERFORMANCE.md) |
| iOS core bundle | `pnpm build:ios-core --check` | — | `evolv-core.js` matches `src/lib` |
| Swift | `cd ios/EVOLVSyncKit && swift run evolv-sync-checks` | macOS, Command Line Tools | Sync engine with fakes, the JS core through JavaScriptCore |

### Running e2e locally

```sh
pnpm db:start
eval "$(pnpm exec supabase status -o env | grep -E '^(API_URL|PUBLISHABLE_KEY)=')"
NEXT_PUBLIC_SUPABASE_URL=$API_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$PUBLISHABLE_KEY BASE_PATH=/Evolv pnpm build
pnpm exec playwright install chromium webkit firefox   # once
pnpm test:e2e
```

### Browser projects (`playwright.config.ts`)

| Project | Device | Engine |
|---|---|---|
| desktop | Desktop Chrome 1440×960 | Chromium |
| mobile | Pixel 7 | Chromium |
| webkit-desktop | Desktop Safari 1440×960 | WebKit |
| firefox | Desktop Firefox 1280×900 | Gecko |
| tablet | iPad (gen 7) | WebKit |
| iphone-small | iPhone SE (3rd gen), 375 px | WebKit |
| iphone-320 | iPhone SE (1st gen), 320 px | WebKit |
| iphone | iPhone 14 (large) | WebKit |

The WebKit projects use **emulation**. They approximate Safari on iOS but are not real devices. **No physical device was tested.**

Skips by design:

- The service-worker offline test runs only on desktop Chromium and desktop WebKit.
- The horizontal-overflow test runs only on the five mobile and tablet projects.

## Test-driven defect fixes

`src/lib/analytics/v3-regressions.test.ts` was written **before** the fixes and run against unmodified V2 code: **19 failed, 7 passed**, and each failure matched the defect described. After the fixes, all 26 pass. Every BUG-0xx in REPOSITORY_AUDIT.md lists its test.

## Lifecycle scenarios (spec §22)

| Scenario | Where | Status |
|---|---|---|
| A. New account → profile → goals → food → workout → dashboard → weekly review | e2e: fitness goals, preferences, type-a-meal, live workout, Today; unit: `coach.test.ts` | Covered across several tests, not as one script |
| B. Gemini report → preview → corrections → import → reimport → analytics → export | e2e: "paste, preview, import; …duplicates are detected"; cloud: `persist.cloud.test.ts`, `real-report.cloud.test.ts` | Covered (V2 tests, still passing) |
| C. Manual food → recipe → meal planning → historical recipe change | unit: recipe immutability; cloud: `recipe_version_immutable`; e2e: type a meal, quick log | Covered. Recipe UI flow tested at the unit level, not in e2e |
| D. Workout plan → live workout → interruption → recovery → completion → progression | e2e: "a live workout survives a reload…", "trainer progress shows records"; unit: overload branches | Covered |
| E. Apple Health sync → duplicate → corrected → deleted → resync | cloud: `health.cloud.test.ts`; e2e: `apple-health.spec.ts`; Swift checks | Covered with fakes. **No real HealthKit** |
| F. Offline edits → reconnect → conflicts → final state | unit: `outbox.test.ts`; e2e: "offline saving…" | Covered; the conflict path at the unit level |
| G. Backup → clean account → restore → compare | e2e: "backup from one account restores into a clean account…"; cloud: `backup.cloud.test.ts`, `v3-schema.cloud.test.ts` | Covered |
| H. Historical target change → reports → insights → correct achievement | unit: `v3-regressions.test.ts` (BUG-002), `engine.test.ts` | Covered |
| I. Sign-out → other account → isolation and cache cleanup | e2e: "signing out removes this account's workout draft"; unit: outbox partitioning, `accountKeys`; cloud: `security.cloud.test.ts` | Covered |
| J. Existing V2 user → V3 | cloud: `migration.cloud.test.ts` (V1→V2), `v3-schema.cloud.test.ts` (a V2-format backup restores into V3); the V3 migration applied to a local database that already held V2 data | Covered |

## Coverage of the edge cases in spec §22

| Edge case | Tests |
|---|---|
| Empty accounts | e2e (every route) |
| Missing, partial and zero values | `v3-regressions`, nutrition |
| Negative or invalid input | profile, recipe and goal validators |
| Decimals | goals boundaries |
| Duplicates | import ids, persist cloud tests |
| Historical goal changes | BUG-002 |
| Timezones and DST | `dates.test.ts`, health |
| Multiple devices | `sync.cloud.test.ts`, e2e two-context test |
| Interrupted sync | outbox, Swift checks |
| Failed saves | outbox, Tx |
| Concurrent changes | EV409 cloud tests, import race |
| Large imports | perf, health paging |
| Corrupted backups | `backup.cloud.test.ts` |
| Expired sessions | Swift check |
| Unsupported browser capabilities | `offlineSupported()`; the chart table fallback |

**Not tested:** permission changes on a real iPhone, and real Safari on iOS.

## CI

`.github/workflows/deploy.yml` runs these on every pull request and push:

- typecheck, lint and unit tests
- the iOS core check
- cloud tests on a throwaway Supabase stack
- the build

`ios.yml` runs the iOS core check, the native unit tests and the Swift checks.

**e2e and perf are not in CI.** Final local run: 223 passed, 9 skipped by design (232). They run locally. Adding Playwright to CI would need the local stack and a build in the same job, roughly 10 minutes of runner time.
