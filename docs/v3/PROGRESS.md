# V3 progress tracker

Branch: `feature/v3-platform-evolution`. Statuses: NOT STARTED · INVESTIGATING · IN PROGRESS · IMPLEMENTED (code + unit tests, not verified end-to-end) · VERIFIED (verified by the stated check) · BLOCKED · DEFERRED.

"Verified" names the check. Unit-level verification of pure logic is stated as such. Cloud, e2e and device verification are listed separately, because they could not be run in this environment (see TEST_BASELINE.md).

## Phase 0 — Investigation and baseline

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P0-01 | Read docs, config, migrations, CI | VERIFIED | REPOSITORY_AUDIT.md §1 |
| P0-02 | Feature branch, preserve uncommitted changes | VERIFIED | `feature/v3-platform-evolution`; the Xcode edits are left unstaged |
| P0-03 | Baseline of every available check | VERIFIED | TEST_BASELINE.md |
| P0-04 | Audit, inventory, plan, progress documents | VERIFIED | docs/v3/* |

## Phase 1 — Bug fixes

| ID | Status | Tests | Files |
|---|---|---|---|
| BUG-001 | VERIFIED (unit) | `v3-regressions.test.ts` (15 boundary and invalid-input cases) | `analytics/goals.ts` |
| BUG-002 | VERIFIED (unit) | `v3-regressions.test.ts` (no false surplus; real +15% kept) | `analytics/insights.ts` |
| BUG-003 | VERIFIED (unit) | `v3-regressions.test.ts` (averages, extremes, adherence, coverage, streak) | `analytics/nutrition.ts`, views |
| BUG-004 | VERIFIED (unit) | `v3-regressions.test.ts` (reported completeness; trend maintenance) | `analytics/nutrition.ts`, `analytics/energy.ts` |
| BUG-005 | VERIFIED (unit) | `v3-regressions.test.ts` | `analytics/workouts.ts` |
| BUG-006 | VERIFIED (unit) | `v3-regressions.test.ts` (`sessionProgression`) | `analytics/workouts.ts` |
| BUG-007 | VERIFIED (unit) | `v3-regressions.test.ts` (fiber streak, strength) | `analytics/insights.ts` (`clipToToday`) |
| BUG-008 | IMPLEMENTED: unit VERIFIED; race test written, cloud run **BLOCKED** (no Docker) | `import-ids.test.ts` (8); `persist.cloud.test.ts` race test | `import/persist.ts`, `utils/ids.ts`, `cloud/session.ts`, import view |
| BUG-009 | VERIFIED (unit, device TZ = Asia/Kolkata and America/New_York) | `utils/dates.test.ts` (9) | `utils/dates.ts`, `auth/app-frame.tsx` |
| BUG-010 | INVESTIGATED: no defect in code; cloud verification **BLOCKED** | existing `sync.cloud.test.ts` | — |
| BUG-011 | VERIFIED (unit + Swift core checks) | `core.bundle.test.ts`, `CoreChecks.swift`, `persist.cloud.test.ts` (cloud blocked) | `db/seed.ts`, goals view, `MoreViews.swift` |
| BUG-012 | VERIFIED (unit) | `json.test.ts` (New York sleep, unknown zone) | `parser/json.ts`, `utils/dates.ts` |
| BUG-013 | VERIFIED (unit) | covered by BUG-002 tests | `analytics/insights.ts` (`targetLabel`) |

Phase 1 checks: `pnpm typecheck` clean · `pnpm lint` clean · `pnpm test` 232 passed / 8 skipped · `pnpm build:ios-core` regenerated · `swift run evolv-sync-checks` 45 / 45 · `ios/scripts/typecheck-app.sh` OK. The Swift rig fix: the core check rig now sets the user id, as `AppModel.enterApp` does in the app.

## Phases 2–20

| ID | Requirement | Status |
|---|---|---|
| P2-01 | Extended fitness profile (equipment, availability, schedule, diet type, exclusions, budget, meals, units, limitations) | NOT STARTED |
| P2-02 | Multiple fitness goals with lifecycle and history | NOT STARTED |
| P3-01 | Reference food database (sourced) | NOT STARTED |
| P3-02 | User foods, aliases, portions with source and uncertainty | NOT STARTED |
| P3-03 | Fuzzy search, typo tolerance, multilingual aliases | NOT STARTED |
| P3-04 | Recipe builder with yield and versioning | NOT STARTED |
| P3-05 | Extended nutrient tracking with coverage | NOT STARTED |
| P3-06 | Smart logging (recent, favourites, repeat yesterday, copy meal, templates) | NOT STARTED |
| P3-07 | Deterministic natural-language food parser with review | NOT STARTED |
| P3-08 | Constraint-based meal optimizer | NOT STARTED |
| P3-09 | Barcode scanning and label OCR | NOT STARTED |
| P4-01 | BMR, maintenance (formula, user, observed) | NOT STARTED |
| P4-02 | EWMA and robust trend, periods 7 d to 1 year and custom | NOT STARTED |
| P4-03 | Adaptive maintenance with confidence and confirmation | NOT STARTED |
| P4-04 | Plateau detection | NOT STARTED |
| P4-05 | Extended body measurements, left / right, custom | NOT STARTED |
| P4-06 | Local-only progress photos | NOT STARTED |
| P4-07 | Goal forecasting with ranges | NOT STARTED |
| P5-01 | Exercise library with guidance | NOT STARTED |
| P5-02 | Workout planner | NOT STARTED |
| P5-03 | Live workout mode | NOT STARTED |
| P5-04 | Progressive overload engine | NOT STARTED |
| P5-05 | Training analytics (volume, balance, deload, planned vs done) | NOT STARTED |
| P6-01 | Apple Health audit and extension | NOT STARTED |
| P6-02 | Recovery indicator | NOT STARTED |
| P6-03 | Sleep intelligence | NOT STARTED |
| P7-01 | Intelligence engine with feedback | NOT STARTED |
| P8-01 | Pattern discovery | NOT STARTED |
| P9-01 | Fitness simulator | NOT STARTED |
| P10-01 | Deterministic assistant | NOT STARTED |
| P11-01 | Today, morning / evening summaries | NOT STARTED |
| P11-02 | Weekly, monthly, yearly reviews | NOT STARTED |
| P12-01 | Habits, streaks, rest days | NOT STARTED |
| P12-02 | Challenges, step calculator | NOT STARTED |
| P13-01 | Offline outbox and cache | NOT STARTED |
| P14-01 | Navigation and UI | NOT STARTED |
| P15-01 | Reports and backups | NOT STARTED |
| P16-01 | Database migration for V3 | NOT STARTED |
| P17-01 | Privacy and security review, account deletion | NOT STARTED |
| P18-01 | Performance measurement | NOT STARTED |
| P19-01 | Regression testing | NOT STARTED |
| P20-01 | Documentation and final audit | NOT STARTED |
