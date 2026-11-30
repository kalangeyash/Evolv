# Apple Health integration (EVOLV Sync)

EVOLV is a website. Websites, including Safari and the installed PWA, **cannot read Apple Health**: HealthKit is available only to native apps on the iPhone. EVOLV therefore has a small companion app, **EVOLV Sync**, whose only job is to read Apple Health and upload it to the same EVOLV account. The website stays the main product and shows the data on any device.

```
Apple Health / Apple Watch
        │  HealthKit (read only)
        ▼
EVOLV Sync (iOS, Swift/SwiftUI)  ── anchored queries, statistics, observers, background delivery
        │  HTTPS, signed in as the user (Supabase Auth), publishable key only
        ▼
Supabase PostgreSQL  ── evolv_health_* RPCs, RLS on every table
        │  RLS-protected reads + Realtime "tables changed" signal
        ▼
EVOLV website (GitHub Pages)  ── Integrations / Sync Center, Activity, Sleep, Body, Training, Overview
```

No new server, no second database and no second account system were added. Setup, building and device testing of the app: [ios/README.md](ios/README.md).

## 1. Audit summary (before the work)

| Area | Finding | Consequence |
|---|---|---|
| Architecture | Next.js 16 static export on GitHub Pages; no server or API routes; the browser talks to Supabase directly under RLS | Uploads go through Postgres functions (RPCs), not a new backend |
| Auth | Supabase Auth, email + password, PKCE, one account per person | The app signs in to the same account with the same credentials |
| Writes | Atomic batches through `evolv_apply` (19 allow-listed tables), idempotency keys in `applied_requests` | Health ingest is a separate RPC with the same idempotency pattern |
| Sync | Per-user `sync_state` row bumped by a statement trigger; only it is in the Realtime publication | New health tables get the same trigger, so the website refreshes when the iPhone uploads |
| Activity | `activity_entries`: one row per day (Gemini import or manual) | Apple Health is reconciled with it per field, not written into it |
| Body | `weight_entries` (several per day), `body_measurements` | Apple Health weigh-ins fill days without an EVOLV weigh-in |
| Workouts | `workout_sessions` + exercises + sets | Apple Health workouts are shown alongside, matched to avoid double-counting |
| Sleep, hydration | Tables exist, no screens | New Sleep & Recovery page from Apple Health |
| Backup | JSON backup/restore over `TABLE_NAMES`; restore replaces the account's EVOLV data | Health tables are deliberately not in backups (Apple Health is their source of truth) |
| iOS | No iOS project or wrapper existed | New `ios/` folder |

## 2. Data model

Migration: `supabase/migrations/20261201000000_apple_health.sql`. Every table has RLS with the four owner policies, `enforce_owner`, `set_timestamps` and `bump_sync_state` triggers, exactly like EVOLV's other tables.

| Table | Holds | Uniqueness |
|---|---|---|
| `health_integrations` | One row per EVOLV Sync installation: device model, iOS and app version, connection status, chosen history start, enabled types, last sync / attempt / status / error, `reset_generation` | `(user_id, provider, installation_id)` |
| `health_sync_state` | Per installation and data type: the archived HealthKit anchor (base64), last success / attempt, status, last error | `(user_id, integration_id, data_type)` |
| `health_samples` | Individual measurements: weight, body fat, lean mass, BMI, height, waist, resting / walking HR, HRV, VO2 max, respiratory rate, SpO₂, blood pressure, HR recovery, walking steadiness, sleep stages, mindful sessions. UTC start/end, local `date`, value + unit, category, source app and bundle id, device, allow-listed metadata, `deleted_at` | `(user_id, external_id)` (HealthKit UUID) |
| `health_daily_metrics` | One value per day and metric, computed by HealthKit statistics: steps, distances, active / resting energy, flights, exercise, stand, ring goals, heart-rate avg/min/max, walking and running metrics, sound level, dietary energy and macros, water | `(user_id, date, metric)` |
| `health_workouts` | Workouts: HealthKit activity type, EVOLV type, times, duration, active / resting / total energy, distance, avg / max HR, indoor, source, device | `(user_id, external_id)` |
| `health_sync_runs` | Sync history: trigger, status, counts (inserted / updated / deleted / skipped / failed), duration, error, per-type details (no health values). Newest 500 kept | `id` (client-generated) |

**Why two kinds of storage.** Cumulative quantities (steps, energy, distance, nutrition) are recorded by several sources at once (iPhone and Apple Watch both count steps). Summing raw samples double-counts. HealthKit's statistics queries merge sources using the user's own data-source priority, so EVOLV stores those daily totals rather than raw samples. Raw samples are kept only where each measurement matters on its own and volume is low. Raw heart rate, which can run to thousands of samples a day, is stored only as daily average, minimum and maximum.

**Units.** Values are stored in EVOLV's units with the unit string alongside: kg, cm, %, bpm, ms, mL/kg·min, breaths/min, mmHg, km, m, kcal, g, mg, ml, min, dBA. HealthKit quantities are unit-independent; the app converts with `HKUnit`. Percentages are stored as 0–100.

**Dates and time zones.** Instants are UTC `timestamptz`. `date` is the local calendar day in the profile's timezone (Asia/Kolkata by default), computed on the iPhone, so a 01:30 IST weigh-in belongs to that IST day. Daily statistics are bucketed at local midnight in the same zone. Sleep belongs to the day you woke up.

### Functions (all `security invoker`: RLS applies; owner is always `auth.uid()`)

| Function | Purpose |
|---|---|
| `evolv_health_register(installation_id, …)` | Connect or reconnect an iPhone; returns its integration id, `reset_generation`, and the previous history start (for anchor reuse after a reinstall) |
| `evolv_health_ingest(payload)` | One atomic batch: upserts samples, workouts and daily metrics (insert / update / skip-if-identical), soft-deletes HealthKit deletions, removes daily values that no longer exist, and stores the batch's anchor **in the same transaction**. Rejects disconnected integrations (`EV403`), unknown ones (`EV404`), stale generations after a website delete (`EV410`) and oversized batches. A `request_id` makes retries return the first result |
| `evolv_health_record_run(run)` | Stores a run (idempotent on its id), per-type status, and the integration's last status, never moving it backwards when offline runs arrive late |
| `evolv_health_disconnect(id?)` | Website or app: stop uploads from one or all iPhones; records are kept |
| `evolv_health_delete_data(also_disconnect)` | Permanently delete imported Apple Health records (only `health_*` rows), clear anchors, bump `reset_generation` |
| `evolv_health_summary()` | Record counts and date ranges per category, for the Sync Center |

## 3. Synchronization engine (EVOLV Sync)

Implemented in `ios/EVOLVSyncKit/Sources/EVOLVSyncKit/SyncEngine.swift`; the same engine serves the first import, Sync Now, opening the app, background delivery and retries.

1. **Checks:** signed in, this iPhone connected for *this* account, Apple Health available, network reachable, and the server still says "connected". If the website deleted the records, local anchors are dropped and history is re-imported.
2. **Per data type:** `HKAnchoredObjectQuery` from the stored anchor, in pages (1,000 samples, 50 workouts, 5,000 statistic samples). Samples and workouts are normalized and uploaded with their deletions. For daily-statistics types, the days the page touched are recomputed with `HKStatisticsCollectionQuery` (and `HKActivitySummaryQuery` for ring goals and stand hours). A deletion triggers one recompute of the whole imported window, because HealthKit reports only the deleted sample's UUID, not its day.
3. **Upload:** `evolv_health_ingest` with the page's anchor. Oversized batches are split; only the last part carries the anchor. Transient failures are retried twice in-run with the same request id.
4. **Anchor:** saved locally only after the server confirmed the batch. The server stored it in the same transaction as the data.
5. **Finish:** run summary saved locally (last 100) and sent to the server (an outbox keeps it while offline); retry state updated.

**Why nothing can be lost.** HealthKit itself is the durable queue. Until the server confirms a batch, the anchor does not move, so a crash, a dropped connection, a terminated app or a failed upload simply means the next run reads the same changes again. Uploads are idempotent (unique HealthKit UUIDs, request ids), so reading them again creates no duplicates. EVOLV Sync stores no health values on the iPhone, only anchors, settings and run counts.

**Recovery.** A corrupt or rejected anchor restarts that type from scratch, which is safe because uploads are idempotent. "Device locked" (HealthKit data is encrypted until first unlock) waits instead of failing. Failed runs back off exponentially: 1 min, 2, 4 … capped at 6 h with jitter, at most 8 automatic attempts, then it waits for new Health data, app launch or Sync Now. Types left unfinished by a background time limit go first next time. Runs never overlap.

**Background.** One `HKObserverQuery` per enabled type is registered at every launch, with `enableBackgroundDelivery` (immediate for samples and workouts, hourly for statistics; iOS may deliver less often and caps some types). Updates that arrive together share one run with a 25-second budget, then every observer completion handler is called. A `BGAppRefreshTask` retries failures and acts as a safety net about every 6 hours. **iOS decides when any of this runs**; nothing is instant or guaranteed.

**Disconnect, sign out, other accounts.** Disconnecting stops observers and background delivery, clears local anchors, and tells the server (later, if offline); the server then refuses uploads from that installation. Signing out also disconnects. If a different person signs in on the same iPhone, all local sync state is wiped first, so data can never be uploaded into the wrong account.

## 4. Reconciliation and provenance (website)

Apple Health records and EVOLV's own records are stored separately and never overwrite each other; `src/lib/health/reconcile.ts` decides what a screen shows (unit-tested).

| Data | Rule |
|---|---|
| Activity (per day, per field) | 1. value entered or corrected in EVOLV → 2. Apple Health → 3. Gemini report import (a transcription of a watch screenshot, often mid-day). Editing an Apple Health day in EVOLV creates a manual override for the fields you fill in. |
| Steps, energy, distance | HealthKit's own source-merged daily totals; never summed across sources |
| Energy | Active (Move) energy is never used as total expenditure. "Total (Apple estimate)" = active + resting, shown only when both are measured; workouts store active, resting and total separately |
| Weight, waist, body fat | EVOLV entries for a day win; Apple Health fills days or fields EVOLV lacks; the two are never averaged together. Body composition is shown only when measured, never estimated from weight |
| Workouts | An Apple Health workout matching an EVOLV session (same day, compatible type, start within 20 min, or similar duration if EVOLV has no start time; ambiguous weak matches are refused) is shown once, as the EVOLV session annotated with the watch data, and counted once. Unmatched ones are shown on their own, without invented sets |
| Nutrition | Intake comes only from EVOLV food entries and Gemini imports. Apple Health dietary data (from other apps) is shown in a separate "Also in Apple Health" card and never added |
| Sleep | Sessions split on gaps over 90 min; one source per session (the one with stages, else the most sleep), as the Health app does; overlapping slices counted once by stage priority; in-bed is the union of "in bed" samples or missing; a night without samples has no record (never 0 h) |
| Deletions | A HealthKit deletion soft-deletes only the matching `health_*` row. EVOLV records are in different tables, so the sync cannot touch them |

Provenance is visible everywhere: an "Apple Health" badge on rows and cards, source app names (for example "Apple Watch, iPhone" or "Smart Scale"), and a line under the activity rings saying which fields came from where. Apple Health items are read-only in EVOLV (edit them in the Health app).

## 5. Website

- **Integrations / Sync Center** (`/integrations/`, also linked from Settings): connection and companion status, last successful and last attempted sync (real timestamps from the server), record counts by category, per-type status and errors, waiting/failed types, sync history (50 runs), iPhones with Disconnect, Disconnect all, Delete imported records (type DELETE; option to also disconnect), setup steps and the reconciliation rules. There is no next-sync countdown, because iOS decides.
- **Sync Now (website):** refetches all Apple Health data from the database, reports the real time of the last upload, and on an iPhone opens EVOLV Sync with `evolv://sync` (which then syncs). If the app does not open, installation instructions appear. It never claims to have queried Apple Health.
- **Overview:** new Apple Health widget (sleep, resting HR, HR average, HRV, resting energy, water, unmatched watch workouts, sync status, Sync Now); the Activity widget and observations use reconciled activity. Existing dashboards get the widget automatically.
- **Activity:** reconciled daily records with per-row sources; active, resting and total energy.
- **Sleep & Recovery** (`/sleep/`, new): last night with stages, averages vs the previous period, bedtime/wake consistency, stage chart, resting HR and HRV trends, vitals, VO2 max, mindful minutes. No proprietary recovery score.
- **Body Analytics:** Apple Health weigh-ins in trends and the list (read-only), body fat / waist in measurements, latest lean mass / BMI / body fat card.
- **Training:** Apple Health workouts in the log and frequency analytics; matched sessions annotated.
- **Nutrition:** "Also in Apple Health" reference card.
- **Live updates:** an upload bumps the account's `sync_state`; Realtime tells open tabs which health tables changed and they refetch (the e2e test checks a new upload appears without reloading).

**Universal Links** are not used: they need `/.well-known/apple-app-site-association` at the root of a domain EVOLV controls, which a GitHub Pages *project* site (`/Evolv/`) cannot serve. With a custom domain, add the file and an `applinks:` entitlement; until then the `evolv://` scheme is used, with a fallback when the app is missing.

## 6. Privacy and security

- Read-only HealthKit access; EVOLV never requests write permission.
- An explanation of what is read, why, how it syncs, where it is stored and how to stop it appears **before** Apple's permission sheet. The app never claims a permission was granted: HealthKit does not tell apps about read permission, and denied types simply return no data.
- HTTPS only (App Transport Security; plain HTTP is allowed only to a local development server).
- The app ships only the Supabase URL and **publishable** key, and refuses secret or service-role keys, like the website build. Sessions live in the Keychain (after first unlock, this device only), refresh tokens rotate and refreshes are serialized.
- The server never trusts a client `user_id`: ownership comes from the JWT (`auth.uid()`), an `enforce_owner` trigger forbids changing it, and RLS restricts every read and write. Tested with two accounts and an anonymous client.
- No health data in URLs (`evolv://sync` carries nothing), no analytics or ads, no health values in logs or in run history. Anchors and run counts are opaque or count-only.
- Only allow-listed metadata is uploaded (user-entered flag, time zone, indoor, elevation).
- Local state is protected until first unlock and excluded from backups. `URLSession` is ephemeral, so payloads are never cached on disk.
- Privacy manifest (`PrivacyInfo.xcprivacy`): health, fitness and email collected, linked to the user, for app functionality only; no tracking.
- Disconnect and delete controls exist in both the app and the website; deletion never touches EVOLV's own records or Apple Health.

## 7. Supported HealthKit types

| Category | Types | Stored as |
|---|---|---|
| Activity | steps, walking+running distance, cycling distance, swimming distance, active energy, resting (basal) energy, flights climbed, exercise time, stand hours + ring goals (activity summary), walking speed, running speed / power / stride length / vertical oscillation / ground contact time | daily metrics |
| Activity | walking steadiness | samples |
| Heart | heart rate (daily avg / min / max) | daily metrics |
| Heart | resting HR, walking HR average, HRV (SDNN), VO2 max, respiratory rate, blood oxygen, blood pressure (systolic, diastolic), heart-rate recovery (1 min) | samples |
| Sleep | sleep analysis: in bed, asleep (unspecified), awake, core, deep, REM | samples |
| Body | weight, height, BMI, body fat %, lean body mass, waist circumference | samples |
| Workouts | all HealthKit activity types (about 40 named, the rest as "other") with active / resting / total energy, distance, avg / max HR | workouts |
| Nutrition | dietary energy, protein, carbohydrates, fat, fiber, sugar, sodium, water | daily metrics (reference only) |
| Other | mindful sessions | samples |
| Other | environmental sound level | daily metric |

Availability depends on the user's devices, iOS version, permissions and the apps that write to Apple Health. A type with no data stays empty; it is never shown as zero.

## 8. Limitations

- **Not yet run on a physical iPhone.** This environment had only the Xcode Command Line Tools: no Xcode, no simulator, no device. The core (including all HealthKit code) compiles and its 36 checks pass, and the SwiftUI views type-check. The app target, signing, the real HealthKit permission flow, real data and background delivery must be verified on a device ([ios/README.md](ios/README.md), test plan).
- Background delivery timing is entirely up to iOS. Low Power Mode, Background App Refresh being off, or the user force-quitting the app delays or stops it until the app is opened.
- HealthKit data is unreadable while the iPhone is locked (after a restart, until first unlock); runs then wait.
- Apple does not report read permissions, so EVOLV cannot list which types the user denied.
- Daily statistic buckets follow the profile timezone. When the iPhone is in a different DST zone, HealthKit's day intervals can be off by an hour on DST transition days.
- After a deletion with "All history" chosen, daily totals older than 10 years are not recomputed.
- Universal Links are not configured (see §5).
- Apple Health data is not part of EVOLV's JSON backups or "clear all data"; Apple Health remains its source of truth and it can be re-imported. Use the Sync Center to delete it.
- Distribution requires an Apple Developer Program membership (paid) for TestFlight or the App Store. A free account can install on your own iPhone from Xcode, but the build expires after 7 days and some capabilities may be restricted ([ios/README.md](ios/README.md)).
