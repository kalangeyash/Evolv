# EVOLV — project status

_Last updated: 2026-11-29 (v2.0.0, cloud migration)_

"Complete" means implemented **and** verified by the test or check named next to it.

## Interactive 3D exercises — 2026-12-28

On the branch `feat/interactive-3d-exercises`; not deployed. Website, PWA and iPhone app. Automated checks pass, including the iPhone app in the iOS 27 Simulator. **Not yet seen on a physical phone or on iOS 17.** Results, limitations and the manual checks that are left: [docs/3d-exercises/FINAL_AUDIT.md](docs/3d-exercises/FINAL_AUDIT.md).

## EVOLV for iPhone: full native app — 2026-12-08

The iOS app is no longer only an Apple Health uploader: it covers the website's features natively (ios/README.md, "What the app does"). "Done" means implemented and verified by the named check; "needs device" means not yet run on an iPhone or in Xcode.

| Part | Status | Verified by |
|---|---|---|
| EVOLV Core bundle (website domain layer for JavaScriptCore) | Done | `src/native/core.bundle.test.ts` (7, runs the bundle in a bare JS context against a fake PostgREST); `pnpm build:ios-core --check` |
| JavaScriptCore bridge, auth headers, errors, screen decoding, JSON import from Swift | Done | `swift run evolv-sync-checks` (9 new checks, 45 total) |
| SwiftUI app (Today, Journal, Import, Training, More: Nutrition, Activity, Body, Sleep, Insights, History, Goals, Profile, Apple Health, Account, Data, Settings) | Code complete; **needs Xcode build + device** | `ios/scripts/typecheck-app.sh` (macOS SDK); CI builds for the iOS Simulator |
| Sign up, password reset email, change password, sign out everywhere | Code complete; **needs device** | Type-checked; same Supabase Auth endpoints as the website |
| Physical iPhone testing of the new screens | **Not done** | ios/README.md §7, rows 23–34 |

## Apple Health integration (EVOLV Sync) — 2026-11-30

"Done" means implemented and verified by the named test; "needs device" means implemented but not yet run on an iPhone. See APPLE_HEALTH.md and ios/README.md.

| Phase | Status | Verified by |
|---|---|---|
| 1. Audit + plan | Done | APPLE_HEALTH.md §1 |
| 2. Supabase foundation (6 tables, RLS, 6 RPCs, provenance) | Done locally; **apply to production** | `health.cloud.test.ts` (17), full cloud suite (186) |
| 3. iOS foundation (app, auth, Keychain, HealthKit config, onboarding) | Code complete; **needs Xcode build + device** | Core compiles on macOS incl. HealthKit; views type-check; auth checks |
| 4. Historical import (ranges, paging, normalization, dedup, progress) | Code complete; **needs device** | Engine checks with fake HealthKit; server contract tests |
| 5. Automatic sync (observers, background delivery, anchors, deletions, retry) | Code complete; **needs device** for real background delivery | Engine checks (anchors, deletions, recovery, backoff, overlap) |
| 6. Manual sync + history | Code complete; **needs device** | Engine checks; run history cloud tests |
| 7. Website (Integrations / Sync Center, Sleep, Overview, Activity, Body, Training, Nutrition) | Done | Unit, e2e on 4 browser profiles, screenshots reviewed |
| 8. Reliability + security | Done (server and engine) | Cross-account and anonymous tests, idempotency, failure-recovery checks |
| 9. Physical iPhone testing | **Not done** | Test plan: ios/README.md §7 |
| 10. Documentation | Done | APPLE_HEALTH.md, ios/README.md, this file, TESTING, DEPLOYMENT, DATABASE_SCHEMA, CHANGELOG |

### Owner actions for Apple Health
- Add the `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF` and `SUPABASE_DB_PASSWORD` repository secrets; merging into `main` then applies `20261201000000_apple_health.sql` before the website deploys.
- Install Xcode, fill `ios/Config/Local.xcconfig`, build to your iPhone, and work through the device test plan.
- For TestFlight / App Store: Apple Developer Program membership, App Store Connect record, privacy policy URL.

## v2.0.0 — Supabase cloud migration

| Phase | Status | Verified by |
|---|---|---|
| 1. Audit + schema | Done | Schema applied locally, in CI and to the production project; DATABASE_SCHEMA.md |
| 2. Auth + RLS | Done | `security.cloud.test.ts` (122 tests, all tables, two accounts + anonymous). On production: RLS on all 21 tables, 4 owner policies on each of the 19 data tables, zero anon grants, API refuses anonymous reads and RPCs (checked directly). |
| 3. Cloud repositories + migration | Done | `persist`, `migration` cloud suites; idempotent retry, verification report |
| 4. Persistence replaced throughout | Done | No Dexie or IndexedDB in app code (Dexie is a dev dependency for the v1 test fixture only); e2e on every page |
| 5. Cross-device sync | Done | `sync.cloud.test.ts` (two signed-in clients, Realtime), e2e with two browser contexts |
| 6. Backup and restore | Done | `backup.cloud.test.ts` (v1 and v2 files, cross-account, atomic) |
| 7. IndexedDB runtime removed | Done | Only the read-only legacy reader remains, used for migration |
| 8. Deployment + regression | Done locally and in CI; live checks pending | Production build with your project, 44/44 e2e across 4 browsers; GitHub Actions secrets set. Manual checks of login, logout, refresh and password reset on the live site are still needed (email delivery). |
| 9. Security audit | Done | Secret-key guard (build + client), bundle scanned for secrets, CSP, SW never caches API, no trackers, no record contents in errors |

### Owner actions still needed
- Supabase → Authentication → URL Configuration: Site URL `https://kalangeyash.github.io/Evolv/`, redirect `https://kalangeyash.github.io/Evolv/**` (and `http://localhost:3000/**`).
- After confirming your account works: turn off new sign-ups in Supabase and set repo variable `NEXT_PUBLIC_EVOLV_ALLOW_SIGNUP=false`.
- Reset the database password (it was shared in a chat session).
- Open the deployed site in each browser that holds EVOLV 1.x data and run "Move my data from this browser".
- Record the 90.0 kg starting weigh-in on its real date (no report states the date).

### Known limitations
- Viewing and saving data needs an internet connection (by design: no health data is stored on the device).
- Free Plan: the project pauses after about a week without use; there are no restorable provider backups (use JSON backups).
- Password reset links work only in the browser that requested them (PKCE).
- Hydration, sleep, wellness, supplements, food library and daily notes are stored and backed up, but have no screens yet.

## v1.0.1 validation tasks (history)

| Task | Status | What was done and verified |
|---|---|---|
| 1. Real Gemini report validation | **Blocked on source text** | The full text of the 25 Nov 2026 report has still not been supplied, only its summary figures. Inventing six entries to match those totals would fabricate data, so it was not done. Instead, `real-report.test.ts` checks the real report against every supplied figure (date, 6 entries, 1,757 kcal / 80.5 P / 224.6 C / 57.5 F / 16.5 fiber, move 730/500, exercise 80/60, stand 12/12, 10,509 steps, 8.32 km, Outdoor Walk 1.24 km, energy-balance text, persistence, duplicates). It runs as soon as the text is saved to `src/test/fixtures/private/report-2026-11-25.md` (git-ignored, so personal data stays out of the public repo). Real-world fixes from reports you tested were made and are covered by tests: inline scores, steps in many layouts, and `Est. Net Balance` lines. |
| 2. Safari and iOS | **Partially verified** | Verified in WebKit (Playwright desktop Safari and iPhone 14 profiles): all pages render and survive refresh, import, persistence, duplicates, manual entry, weight logging, offline navigation through the service worker (desktop WebKit), and no mobile overflow. Added: safe-area padding for installed iOS apps, install guidance, and a Safari 7-day storage-eviction warning. **Not verified on a real iPhone/iPad:** Home Screen install, standalone mode, iOS storage eviction, notch safe areas, notification permission. |
| 3. Light theme audit | Done | All 14 pages screenshotted in light mode on desktop and mobile and reviewed. Fixed: calendar heatmap levels were nearly invisible on white. Text, cards, charts, progress bars, dialogs, tables, navigation and toasts read correctly. |
| 4. Chart accessibility | Done | Every chart has a Chart/Table toggle with a captioned table, an accessible name, and an empty-state message. The weight sparkline has a text label; the meal chart sits next to an equivalent table. Values never depend on colour or hover alone. Verified by e2e (table view on Overview). |
| 5. Backup reminders | Done | Persistent banner on Overview and Data while a backup is due; only when records changed since the last backup; re-checks when the app returns to the foreground; "Remind me tomorrow" snooze; "Back up now" exports directly. Optional system notification, opt-in and permission-gated, at most once a day, and only while EVOLV is open (stated in the UI; unsupported browsers are told so). Logic unit-tested (5 tests). Notifications were not tested on a real device. |
| 6. Regression audit | Done | See test status below. Two regressions caught and fixed before release: chart wrapper widening the populated Overview on mobile, and weigh-in pluralisation. |
| 7. Documentation | Done | This file, CHANGELOG, TESTING, IMPORT_FORMAT, DEPLOYMENT updated. |

## Test status (last run 2026-11-25)

- Unit/integration (Vitest): **96 passed, 9 skipped** (the real-report suite, pending the private fixture)
- End-to-end on the production export: **28 passed, 4 skipped by design** across desktop Chrome, Pixel 7, desktop Safari (WebKit), iPhone 14 (WebKit)
- Typecheck and lint: **clean**
- Production build with `BASE_PATH=/Evolv`: **succeeds**; service worker precaches 144 URLs

## Phase summary (v1.0.0)

| Phase | Status | Verified by |
|---|---|---|
| 1. Foundation | Done | Unit tests, e2e (all 14 routes render and refresh) |
| 2. Import engine | Done | Parser tests (layouts, edge cases, steps, energy lines, inline fields), persistence tests, e2e |
| 3. Food journal | Done | Persistence tests, e2e manual entry |
| 4. Dashboard | Done | Analytics tests, e2e, screenshots (dark + light, desktop + mobile) |
| 5. Body analytics | Done | Analytics tests, e2e weight logging |
| 6. Activity and workouts | Done | Analytics tests, backup tests |
| 7. Advanced analytics | Done | Analytics and insight tests, screenshots |
| 8. Data and deployment | Done | Backup tests incl. corrupted/failed restores, e2e offline, live deployment |
| 9. Final audit | Done | Full regression above |

## Technical decisions

- Static export (`output: "export"`, `trailingSlash: true`, `BASE_PATH`), no server.
- Derived analytics; the only stored aggregate is the optional "use reported totals" override.
- Versioned goals preserve historical targets; `null` means missing everywhere.
- pnpm (npm 11.4 crashed resolving the tree).
- `react-hooks/set-state-in-effect` lint rule off: dialogs re-seed forms from live records on open.
- New settings fields in 1.0.1 (`backupSnoozedUntil`, `backupNotifications`, `lastBackupNotifiedAt`) are optional and unindexed, so **no schema migration** was needed; older records and backups remain valid.
- Real reports used for testing live in a git-ignored folder so personal data is never published.

## Remaining limitations

- **Real 25 Nov report text not yet provided** (Task 1 blocker; see above).
- No real-device iOS testing. WebKit emulation only.
- Safari (not installed) may delete local data after 7 days without use; EVOLV warns about this and recommends installing plus backups.
- System notifications cannot fire while EVOLV is closed (no server, by design).
- Overview widgets reorder with up/down buttons, not drag and drop.
- Strength sets are entered manually; reports provide workout summaries only.

## Known bugs

None open. Fixed in 1.0.0 and 1.0.1:

- Mobile focus-zoom pushed dialogs off-screen.
- A card header's range selector widened the Body page on mobile.
- A chart wrapper widened the populated Overview on mobile.
- Inline `— Score: 7/10` stayed inside food names.
- Steps in several common layouts were missed or absorbed into the last meal.
- `Est. Net Balance` lines were left unrecognised.
- Calendar heatmap levels were indistinguishable in light mode.

## Deployment status

**Live:** https://kalangeyash.github.io/Evolv/ serves `main` (v1.0.0 plus the steps fix). The repository was made public so the free plan can serve Pages. v1.0.1 is on the `development` branch and deploys when merged into `main`.
