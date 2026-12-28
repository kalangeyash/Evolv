# Changelog

## Unreleased

- **Interactive 3D exercise demonstrations** on the website, the PWA and the iPhone app: 680 movements on a male and a female body with speed, frame step, camera views, zoom, full screen, working muscles, and common mistakes next to the correct form. They open from the exercise library, live workout, planner, routines, history and the workout log without disturbing what is open. 46 of EVOLV's 51 library exercises have one; 626 further movements can be browsed and logged, and are never chosen by the planner. Downloads for offline use, favourites, recently viewed and preferences stay on the device. The files are self-hosted with the website; no new service and no database change. On iOS 17 the iPhone app shows the written guide instead. See docs/3d-exercises/ and THIRD_PARTY_NOTICES.md.
- **EVOLV for iPhone is now a full app, not a companion.** The native app in `ios/` does what the website does: Today (calories ring, macro targets, intake through the day, activity rings, weight trend, the day's workouts and observations), Food Journal (add, edit, correct, delete, log again from frequent foods, report provenance and food breakdown), **Import** of Gemini JSON and text reports (same preview, duplicate detection, add-to-day / replace choice, entry toggles, total checks, weigh-in handling and import history with delete), Training (sessions with exercises and sets, exercise library, personal records, estimated 1RM progression, weekly frequency, muscle groups), Nutrition (day / week / month averages, targets met, daily chart, by meal, most logged), Activity (reconciled with Apple Health, manual rings), Body (weigh-ins, measurements, 7-day average, trend, BMI), Sleep & Recovery, Insights with energy balance, History calendar, Goals (versioned targets), Profile, Account (sign up, password reset, change password, sign out everywhere), Data export (JSON backup and CSVs) and Settings. Apple Health is one section of the app (More → Apple Health) instead of the whole app. The home-screen name is now **EVOLV**.
- **EVOLV Core:** the app runs the website's own domain layer (validation, import parser and merge rules, analytics, Apple Health reconciliation) in JavaScriptCore, from `src/lib` bundled by `pnpm build:ios-core` into `ios/EVOLVSyncKit/Sources/EVOLVSyncKit/Resources/evolv-core.js`. Database requests go through the app's signed-in client (Keychain session, publishable key, Row Level Security), so the app and the website can never disagree about a total, a target or a merge rule. CI fails if the committed bundle is out of date.
- **Website:** copy now refers to the EVOLV iPhone app instead of the "EVOLV Sync companion".
- **Apple Health (EVOLV Sync):** a native iPhone companion app (`ios/`) reads Apple Health and syncs it to your EVOLV account: activity, ring goals, heart and vitals, sleep stages, body measurements, workouts, nutrition and water. It covers the first import (7 days to all history), Sync Now, background sync when iOS allows, deletions, retries and run history. Read only; sign in with your EVOLV account; Keychain sessions. See APPLE_HEALTH.md and ios/README.md. Not yet tested on a physical iPhone.
- **Integrations / Sync Center** (`/integrations/`, linked from Settings): connection status, real last sync, records by category, per-type status, sync history, disconnect, and delete imported records. Website "Sync Now" refreshes cloud data and opens EVOLV Sync on an iPhone (`evolv://sync`), never claiming to read Apple Health itself.
- **Sleep & Recovery** (`/sleep/`): sleep duration and stages without double-counting, consistency, resting heart rate, HRV, vitals, VO2 max. No invented recovery score.
- **Apple Health across EVOLV:** reconciled Activity (your entries win, then Apple Health, then reports) with resting and total energy; Apple Health weigh-ins and body composition in Body Analytics; Apple Watch workouts in Training, matched to logged sessions so they count once; an Apple Health card on the Overview; Apple Health dietary data shown for reference in Nutrition, never added to intake. Every value shows its source. Activity and Sleep accept `?date=` links.
- **Database:** migration `20261201000000_apple_health.sql` adds six `health_*` tables and the `evolv_health_*` functions. Applied automatically on merge to `main`, before the deploy.
- **CI:** the deploy workflow applies pending Supabase migrations to production on pushes to `main` (after tests and build, before the Pages deploy) and previews them as a dry run on pull requests. The manual migration workflow now targets the remote project explicitly (`--remote`), as Supabase CLI 3 requires.

- **Gemini JSON import:** the Import page reads Gemini's structured JSON (schema `evolv.v2`; `evolv.v1` still reads; see IMPORT_FORMAT.md and GEMINI_INSTRUCTIONS.md) alongside text reports. One reply per message builds the day: re-sent entry numbers update their entry (your corrections are kept), Gemini's running day total is checked against EVOLV's, and strength sets, body measurements, water, sleep, wellness and supplements are saved. Several replies can be pasted at once.
- **Food breakdown:** each imported entry keeps its items (portion, weight, macros), protein-rich flag, fiber level and assumptions. Shown in the import preview, as chips in the Food Journal and in full when an entry is opened.
- **Gemini's analysis:** weigh-in comparison, BMR/TDEE/net ranges, target variance, the day's meal table, Apple Watch awards, strengths, watch-outs and next steps are stored with the import and shown in the preview and in import history. Meals in the day table that were never imported are filled in.
- **Database:** migration `20261130000000_report_details.sql` adds nullable `details` jsonb to `food_entries` and `daily_imports`. Apply it before deploying; until then imports work without saving those details.

## 2.0.0 — 2026-11-29

EVOLV moves from browser-only storage to a private cloud database, so the same data appears on every device you sign in on.

- **Cloud database (Supabase PostgreSQL):** 19 normalized tables; exact `NUMERIC` nutrients and measurements; `DATE` days; composite foreign keys; constraints for ranges, enumerations and natural keys. IndexedDB/Dexie is no longer used for data.
- **Accounts:** sign in, registration, password reset by email, sessions that survive reloads, protected pages, an Account page (change password, sign out here or everywhere), and optional single-owner mode.
- **Security:** Row Level Security on every table, so each account can only ever touch its own rows; ownership cannot be changed; no anonymous access. The build refuses secret keys, a Content-Security-Policy limits connections to your Supabase project, and the service worker never caches data.
- **Sync across devices:** saves appear on your other devices within moments (Realtime), with a check whenever EVOLV regains focus or reconnects. Edits made from a stale screen are rejected rather than overwriting newer data.
- **Reliability:** every multi-record save (report import, workout, restore) is one database transaction, and a retried save after a dropped connection is never applied twice.
- **Moving your data:** the first sign-in in a browser that holds EVOLV 1.x data offers to move it. It is verified (every record, link and day's nutrition totals) before the old copy can be removed, and days already in your account are not duplicated.
- **Backups:** format 2 includes every table and the owner account; EVOLV 1.x backup files still restore; restores are all-or-nothing.
- **Offline:** a clear connection indicator; nothing is ever "saved" while offline; a reload without a connection explains that data needs one, and continues automatically.
- **Settings:** a cloud database card with connection status, your record counts, database size against the Free Plan limit, and plain notes on Free Plan pausing and backups.
- **Fixes:** "Start fresh" no longer records an invented 90 kg weigh-in dated the setup day. Report headers like `Morning Weigh-In: 88.0 kg (…)` are now read (the weight is today's, not the previous or starting weight mentioned on the same line).
- **UI redesign (in progress):** grouped navigation, command palette, quick add and new UI primitives. See V2_PLAN.md.

## 1.0.1 — 2026-11-25

Validation and reliability release. No database migration; existing data is untouched.

- **Import:** steps and Apple Watch metrics are read in more layouts (dash or no colon, value-first, `8.4k`, one-line summaries, lines after the last meal without a heading). Energy-balance lines such as `Est. Net Balance: ~50–100 kcal slight deficit` are recognised. Inline `— Score: 7/10` fragments fill the score field.
- **Real-report harness:** `src/lib/parser/real-report.test.ts` checks the actual 25 Nov 2026 report against its source figures once the text is placed in the git-ignored `src/test/fixtures/private/`.
- **Safari / iOS:** WebKit added to the e2e suite (desktop Safari and iPhone 14 profiles). Safe-area padding for installed iOS apps. Settings explains installation (Add to Home Screen on iOS, install button on Chromium) and warns that Safari deletes data after 7 days without use unless EVOLV is installed.
- **Light theme:** every page reviewed on desktop and mobile; the calendar heatmap uses a deeper green in light mode so all levels are distinguishable.
- **Charts:** every chart has a Chart/Table toggle, an accessible name, and an explicit empty state.
- **Backup reminders:** a persistent banner (Overview and Data) replaces the one-off toast, appears only when records changed since the last backup, re-checks when the app returns to the foreground, and can be snoozed for a day. Optional system notification (permission-gated, at most daily, only while EVOLV is open).
- **Fixes:** a chart could widen the populated Overview on mobile; "1 weigh-ins" wording.

## 1.0.0 — 2026-11-25

First release of EVOLV.

- Static Next.js 16 app, deployable to GitHub Pages, with an installable PWA and offline support.
- IndexedDB storage (Dexie) with a versioned schema, seed profile and targets, provenance on every record.
- Gemini daily report import: tolerant deterministic parser, editable preview, totals reconciliation, duplicate detection with merge/replace, transactional save, import history with original text.
- Overview with intake-through-the-day chart, nutrition targets, activity rings, weight summary, meal timeline, data-driven observations, and customisable widgets.
- Food Journal (day view by meal, search and filters, frequent foods, meal analytics), with correction tracking.
- Nutrition analytics (daily, weekly, monthly; protein, fiber and calorie intelligence; macro distribution).
- Activity analytics from Apple Watch data, with manual entry and correction.
- Workouts: strength and cardio logging, exercise library, personal records, Epley 1RM estimates, volume, frequency, muscle-group distribution.
- Body analytics: weight with 7-day moving average and weekly/monthly averages, measurements, BMI with caveats.
- Progress: recomposition indicators, insights with evidence, energy balance with confidence labels.
- Calendar heatmap, printable weekly/monthly reports, versioned goals with a macro consistency check.
- Data management: JSON backup and validated atomic restore, CSV exports, erase-all, backup reminders.
