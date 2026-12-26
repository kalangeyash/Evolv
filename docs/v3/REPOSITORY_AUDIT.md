# EVOLV V3 — Repository audit

_Started 2026-12-26 on branch `feature/v3-platform-evolution`, created from `feature/ios-full-app` at `3388480`. The two uncommitted Xcode project edits that were in the working tree (`ios/EVOLVSync.xcodeproj/project.pbxproj`, `…/EVOLVSync.xcscheme`) were carried over untouched. They are not part of any V3 commit._

Every finding below was checked against the source. "Reproduced" means a test failed against the V2 code for the stated reason before the fix. Findings that could not be reproduced in this environment say so.

## 1. What exists

| Area | State at V2 (`3388480`) |
|---|---|
| Web app | Next.js 16.4 static export, React 19.3, Tailwind 4, Recharts 3, TanStack Query, Zustand. 24 routes, every one static. |
| Cloud | Supabase (Postgres 17). 19 EVOLV tables + 6 `health_*` tables. RLS on all of them, composite owner FKs, `evolv_apply` atomic batches with idempotent request ids and optimistic `expect_updated_at`. |
| Auth | Supabase email + password, PKCE. `AuthProvider` clears the in-memory query cache whenever the signed-in user id changes. |
| Sync | Realtime on a per-user `sync_state` row that carries table names only, plus revision checks on focus, reconnect and every 5 minutes. |
| Offline | Service worker caches the app shell only. No health data on the device, by design (V2 decision). Writes fail fast while offline. |
| Import | Deterministic text and Gemini JSON parser (`src/lib/parser`), pure merge planner (`src/lib/import/plan.ts`), one-transaction persistence (`persist.ts`). Duplicate checks by content hash and fingerprint. |
| Analytics | Pure functions in `src/lib/analytics`: nutrition, goals, energy (Mifflin–St Jeor, trend maintenance), body (moving average, OLS trend), activity, workouts (Epley e1RM), insights (10 rules). |
| Apple Health | Native iOS app (`ios/`) with HealthKit anchors committed atomically with data, soft deletes, run history. Reconciliation on read on the web. |
| iOS app | SwiftUI full app. Runs the website's `src/lib` in JavaScriptCore through the committed `evolv-core.js` bundle. CI fails if the bundle is stale. |
| Backup | JSON format 2 (v1 still restores), CSV, atomic restore. |
| Tests | 187 unit tests pass and 8 skip (private-fixture suite); cloud suite (needs Docker); Playwright e2e on 4 profiles (needs Docker); 45 Swift checks. |

## 2. Findings

Severity: **Critical**: data loss or cross-account exposure. **High**: wrong numbers shown as fact. **Medium**: wrong in edge cases, or a broken product promise. **Low**: cosmetic or misleading. **Enhancement**: a missing capability.

| ID | Severity | Title | Status |
|---|---|---|---|
| BUG-001 | High | Floating-point goal boundaries: `targetMet` and `progressState` disagree at exact limits | Reproduced → fixed |
| BUG-002 | High | Calorie insight compares historical intake with today's target | Reproduced → fixed |
| BUG-003 | High | Partial nutrient days counted as complete in averages, extremes, adherence and streaks | Reproduced → fixed |
| BUG-004 | Medium | Reported daily totals: two different completeness policies | Reproduced → fixed |
| BUG-005 | Medium | Exercise "sessions" counts exercise blocks, not sessions | Reproduced → fixed |
| BUG-006 | Medium | Morning and evening sessions merged into one progression point | Reproduced → fixed |
| BUG-007 | Medium | Future-dated records leak into insights | Reproduced → fixed |
| BUG-008 | Medium | Concurrent identical imports can both commit | Found by reading → fixed; verified by the cloud race test `persist.cloud.test.ts` ("two identical commits racing… save the day once") |
| BUG-009 | Medium | "Today" is the browser's day, not the profile timezone's day | Reproduced → fixed |
| BUG-010 | Low | Sync and account isolation | Investigated: no defect found. Verified by `sync.cloud.test.ts` and `security.cloud.test.ts` against the local stack |
| BUG-011 | Medium | New accounts inherit the owner's personal height and targets | Found by reading → fixed |
| BUG-012 | Low | JSON sleep instants are only computed for Asia/Kolkata | Found by reading → fixed |
| BUG-013 | Low | Insight text cites today's target as evidence for a 14-day window | Found by reading → fixed with BUG-002 |

### BUG-001: floating-point goal comparison
- **Files:** `src/lib/analytics/goals.ts`, `targetMet`, `progressState`.
- **Current behaviour:** `1900 / 2000 = 0.95`, but `Math.abs(0.95 − 1) × 100 = 5.000000000000004`, so `targetMet("calories", 1900, 2000, 5)` returned `false` while `progressState` returned `"within"`. The same happened at +5% (2100) and at the ±10% carbs/fat limit (220 / 200).
- **Expected behaviour:** limits are inclusive, and both functions use one comparison.
- **Reproduction:** `v3-regressions.test.ts › BUG-001` (12 boundary cases, plus zero, NaN, negative and infinite inputs).
- **Root cause:** ratio arithmetic in binary floating point; two independent implementations of the same rule.
- **Impact:** a day exactly on the limit showed "within target" on the progress bar and counted as "missed" in adherence.
- **Fix:** `goalBand()` gives each nutrient's band once. `compareToTarget()` compares `consumed` against `target × (1 ± band)`, with a relative epsilon of 1e-9 so exact limits are inclusive. Both public functions derive from it. Non-finite or negative values now return "unknown".

### BUG-002: historical goal accuracy
- **Files:** `src/lib/analytics/insights.ts`, rule 3 (`calories-vs-target`), and the evidence lines of rules 1, 2 and 12.
- **Current behaviour:** the 14-day average intake was compared with `goalsForDate(goals, today)`. Days 1–7 at 2500/2500 and days 8–14 at 2000/2000 averaged 2250 against today's 2000: a reported "12–13% above target" although every day was on target.
- **Fix:** each day's deviation is computed against the target in force on that day; the insight reports the mean of those daily percentages, plus the target range when targets changed inside the window.
- **Regression tests:** `BUG-002` (no false surplus; a real +15% still reported).

### BUG-003: partial nutrition records
- **Files:** `src/lib/analytics/nutrition.ts`, `periodNutrition`, `consecutiveBelowTarget`; `insights.ts`.
- **Current behaviour:** a day where one entry lacked protein still had a protein total (a lower bound), and that day was averaged, ranked as the lowest day, judged "missed" and counted in below-target streaks.
- **Fix:** `DayNutrition` gains `complete: Record<NutrientKey, boolean>`, and `periodNutrition` gains `coverage` (complete / partial / missing days per nutrient). Averages, extremes, adherence and streaks use complete days only. A partial day ends a streak as "unknown", because it is not evidence of a miss. The day total is still shown, marked partial.

### BUG-004: reported nutrition totals
- **Files:** `nutrition.ts` `dayNutrition`, `energy.ts` `trendMaintenance` / `energyBalance`, `insights.ts`.
- **Current behaviour:** `energyBalance` accepted a reported total even when entries lacked calories, but `trendMaintenance` and the calorie insight rejected the same day (`missing.calories > 0`). The same day was "complete" in one place and "partial" in another.
- **Fix:** completeness is decided once, in `dayNutrition`. A reported total is complete for every nutrient the report states and missing for those it leaves null. `missing` (entry-level counts) is kept for display. All consumers read `complete`.

### BUG-005 and BUG-006: workout session counting and same-day sessions
- **File:** `src/lib/analytics/workouts.ts`, `exerciseRecords`.
- **Current behaviour:** `sessions` was the number of `workout_exercises` rows with the name, so two blocks of Bench Press in one session counted as 2 sessions. Progression was keyed by date, so a 07:00 and a 19:00 session merged.
- **Fix:** `sessions` counts distinct session ids, and `blocks` keeps the block count. `sessionProgression` gives one point per session, ordered by date and start time. `progression` (per day) is kept for existing charts and is documented as a daily aggregate.

### BUG-007: future-dated records
- **File:** `insights.ts`.
- **Current behaviour:** the fiber streak in `generateInsights` used the whole series. Strength progression had a lower date bound but no upper one. Waist change used all measurements.
- **Fix:** `generateInsights` clips every input to `≤ today` once, at the top. Planning mode, when it arrives, will pass its own horizon explicitly.

### BUG-008: import duplication under concurrency
- **Files:** `src/lib/import/persist.ts`, `commitImport`.
- **Current behaviour:** two devices (or a double-submit after a lost response with a new request id) that commit the same report for a date both read "no active import" and both insert, because every id is random. `evolv_apply` skips only rows whose **id** already exists.
- **Already correct (verified by reading and existing tests):** identical text is detected by content hash and differently formatted copies by fingerprint. JSON entry numbers update in place. User corrections are kept. Merge skips exact time + name + calories matches. Replace keeps manual records. A failed batch writes nothing.
- **Fix:** an import's ids are now derived deterministically from (user, date, content hash, mode, ids of the imports already on that date) with RFC 4122 v5. Two commits of the same report against the same starting state produce the same ids, so the second one's inserts are skipped by the database and it is reported as already imported. Different reports, or the same report after the day changed, still get distinct ids. The user id is part of the name, so two accounts never compete for an id.
- **Verification:** unit tests for id stability and separation (`import-ids.test.ts`). The two-client race, `persist.cloud.test.ts` "two identical commits racing (two devices, or a repeated tap) save the day once (BUG-008)", passes against the local Supabase stack. In the first version of that test, the `activity_entries` per-day unique constraint aborted the second batch by accident and hid the duplicate. d2949ed changed it to a food-only report. It now fails on the V2 code (12 entries) and passes on V3 (6).

### BUG-009: date and timezone consistency
- **Files:** `src/lib/utils/dates.ts` `todayISO`; all 22 call sites in views.
- **Current behaviour:** "today" came from the browser clock's timezone, while the stored days belong to the profile timezone (`Asia/Kolkata` by default). A browser set to UTC showed yesterday's day between 00:00 and 05:30 IST. Travelling with a laptop moved "today" away from the journal's days.
- **Fix:** `todayISO(tz?)` now uses `Intl` with the profile timezone. The app sets the profile timezone once (`setAppTimeZone`), and call sites keep their signature. DST, month, year and leap-day boundaries are tested in `dates.test.ts`. Days are calendar strings throughout, so DST cannot shift them.

### BUG-010: data synchronisation
Investigated `auth-provider.tsx`, `sync-manager.tsx`, `tx.ts` and `errors.ts`. On sign-out or an account change, `qc.clear()` runs whenever the user id changes, and nothing health-related is in local storage (only the theme and sidebar state). Expired sessions surface as "sign in required" (also a Swift check). Retries use the same request id. Stale edits are rejected with `EV409`. Apple Health deletions are soft deletes and EVOLV records are never touched. **No defect found.** The two-client tests (`sync.cloud.test.ts`, including "another account never receives this account's sync events") pass against the local stack. V3's offline queue (Phase 13) must keep these guarantees: see OFFLINE_SYNC.md.

### BUG-011: personal defaults for every account
- **File:** `src/lib/db/seed.ts`.
- **Current behaviour:** "Start fresh" gave every new account the owner's height (182.9 cm) and targets (2250 kcal, 155 P, 220 C, 70 F, 32 fiber), plus a "Body recomposition" goal with six secondary goals.
- **Fix:** new profiles start with no height, no goals and no secondary goals. The first goal version is a neutral 2000 kcal reference version, marked `Placeholder, set your own targets`, because the schema requires positive targets. Today and Goals prompt the user to set their own. Existing accounts are unchanged.

### BUG-012: sleep instants outside Asia/Kolkata
- **File:** `src/lib/parser/json.ts`, `readSleep`.
- **Current behaviour:** for any other timezone, start and end times were dropped silently.
- **Fix:** instants are computed for any valid IANA zone with `zonedInstant()` (DST-aware). An unknown zone keeps the duration, drops the instants and records an info issue.

## 3. Other observations (no defect)

- **Performance:** `useWorkoutData` reads every session, exercise and set. At 5 sets × 6 exercises × 5 sessions a week, 10 years is about 78,000 sets, around 80 paginated requests. Measured in PERFORMANCE.md.
- **N+1 queries:** none found. Reads are by table, paginated by 1,000.
- **`movingAverage`** is O(n²) (a filter per point). At 3,650 daily weights that is about 13 M comparisons: fine, but replaced by a two-pointer window in V3.
- **Accessibility:** the V1/V2 audit (chart tables, focus rings, skip link) holds. New V3 screens follow the same primitives.
- **Technical debt:** `insights.ts` mixed rule evaluation, text and data preparation. V3 adds `src/lib/intelligence` with a typed insight model and keeps `generateInsights` as a compatible facade.
- **Secrets:** `.env.local` exists locally and is git-ignored, and holds publishable values only. `scripts/check-env.mjs` refuses secret keys.

## 4. Environment limits during this audit

| Check | Result |
|---|---|
| `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` | Run |
| `pnpm build:ios-core --check`, `swift run evolv-sync-checks` | Run |
| `pnpm test:cloud`, `pnpm test:e2e` | **Blocked at audit time:** the Docker daemon was not running. Docker was started later in the session; both suites have since run (see TESTING.md and FINAL_AUDIT.md) |
| Xcode build, Simulator, physical iPhone | **Blocked:** only Command Line Tools installed, and no device |
