# EVOLV database schema (v2, Supabase PostgreSQL)

The schema lives in `supabase/migrations/` and is the single source of truth for all records. Apply it with `supabase db push` (see DEPLOYMENT.md). The v1 IndexedDB layout is described at the end, for the one-time migration.

## Conventions

- **Every user-owned table** has `id uuid` (primary key), `user_id uuid` (→ `auth.users`, `on delete cascade`), `created_at timestamptz` and `updated_at timestamptz`.
- **Ids** are UUIDs generated on the client, so a parent and its children can be written in one batch and a retried request cannot create a copy. Records migrated from v1 keep the UUID part of their old id (`food_<uuid>` → `<uuid>`). Non-UUID ids (`"primary"`, `"app"`) get a deterministic name-based UUID (v5), so retries produce the same id.
- **Days** (`date`) are PostgreSQL `DATE`: the local calendar day in the user's timezone (Asia/Kolkata by default, stored on the profile). A meal eaten on 25 Nov in Kolkata belongs to 25 Nov regardless of UTC.
- **Instants** are `TIMESTAMPTZ`. The database sets `created_at`/`updated_at` (millisecond precision, so they round-trip through JavaScript exactly). Migration and restore preserve the original values.
- **Quantities** (nutrients, weights, measurements, distances, durations) are `NUMERIC`, which is exact, never floating point. `NULL` means "not supplied" and is never treated as zero.
- **Times of day** are `text` in `HH:mm`, enforced by a `CHECK`.
- **Integrity:** `CHECK` constraints for ranges and enumerations, `UNIQUE` constraints for natural keys, and foreign keys for every relationship.

## Tables

| Table | Natural key (unique per user) | Notes |
|---|---|---|
| `profiles` | one per user | Height, sex, date of birth / age, goals, device, country, timezone, currency, preferences, maintenance override |
| `application_settings` | one per user | Theme, overview widgets (`jsonb`), ranges, calorie tolerance, backup reminder state, `legacy_migration` record |
| `goal_versions` | `effective_from` | Targets in force from a day until the next version; history is never rewritten |
| `daily_imports` | — | Original report text (≤ 200,000 chars), content hash, fingerprint, parser version, metadata and totals as `jsonb` audit snapshots, `active`/`replaced`, `replaced_by_id`, `details` (`jsonb`, nullable: a JSON report's own analysis — weigh-in comparison, BMR/TDEE/net ranges, target variance, per-meal table, awards, strengths / watch-outs / next steps) |
| `daily_nutrition_summaries` | `date` | Only when the report's printed totals were chosen over the sum of entries |
| `food_entries` | — | Meal, category, time, `sort_order`, nutrients, score, approximations, provenance, `corrected`, `corrected_fields`, `original` snapshot (`jsonb`), `details` (`jsonb`, nullable: items with portion, weight and macros, protein-rich, fiber level, assumptions, from JSON reports) |
| `activity_entries` | `date` | One Apple Watch summary per day |
| `exercise_library` | `lower(name)` | Built-in and custom exercises |
| `workout_sessions` | — | Strength and cardio sessions |
| `workout_exercises` | — | Exercises in a session (`sort_order`) |
| `workout_sets` | — | Sets: reps, weight, rest |
| `weight_entries` | — | Weigh-ins; several per day allowed (analytics average them) |
| `body_measurements` | — | Waist, chest, arm, thigh, hip (cm), body fat (%) |
| `hydration_entries` | — | Future module: stored, backed up and exported; no screens yet |
| `sleep_entries` | — | Future module |
| `wellness_entries` | `date` | Future module |
| `supplement_entries` | — | Future module |
| `food_library` | `lower(name)`, `lower(brand)` | Future module |
| `daily_notes` | `date` | Future module |
| `sync_state` | one per user | Revision counter and last changed tables (see Sync) |
| `applied_requests` | `(user_id, id)` | Idempotency keys for `evolv_apply` (kept 2 days) |

### Relationships

Every reference is a **composite** foreign key on `(id, user_id)`, so a row can only point at a record owned by the same user, even if another user's id were guessed.

- `food_entries.import_id`, `activity_entries.import_id`, `workout_sessions.import_id`, `weight_entries.import_id`, `daily_nutrition_summaries.import_id` → `daily_imports` (`on delete set null (import_id)`).
- `daily_imports.replaced_by_id` → `daily_imports`.
- `workout_exercises.session_id` → `workout_sessions` (`cascade`); `workout_sets.session_id` / `workout_exercise_id` → sessions / exercises (`cascade`).
- `workout_exercises.exercise_id` → `exercise_library` (`set null`; the exercise name is kept, so history survives).

## Row Level Security

RLS is enabled on **every** table. Each data table has four policies, all for the `authenticated` role:

| Command | Rule |
|---|---|
| `select` | `auth.uid() = user_id` |
| `insert` | `with check (auth.uid() = user_id)` |
| `update` | `using` and `with check` `(auth.uid() = user_id)` |
| `delete` | `auth.uid() = user_id` |

Also:
- The `anon` role has **no grants** on any table or EVOLV function.
- Trigger `enforce_owner` fills `user_id` from the JWT on insert and **rejects any change of `user_id`** on update.
- `sync_state` is read-only for its owner; it is written only by a `security definer` trigger.
- All functions use `set search_path = ''`.

Verified by `src/lib/cloud/security.cloud.test.ts`: 122 tests, every table, with two real accounts and an anonymous client.

## Functions

| Function | Security | Purpose |
|---|---|---|
| `evolv_apply(ops jsonb, request_id uuid, preserve_timestamps bool, client_id text)` | invoker (RLS applies) | Runs an ordered batch (`insert`, `insert_ignore`, `upsert`, `update`, `delete`, `delete_where`, `delete_all`) in **one transaction**. Ownership always comes from the caller. Optional `expect_updated_at` gives optimistic conflict detection (`EV409`). `request_id` makes retries return the first result. |
| `evolv_day_counts(d date)` | invoker | Food / weight / activity / workout counts for one day |
| `evolv_changes_since(since timestamptz)` | invoker | Records changed since the last backup |
| `evolv_usage()` | invoker | Per-table counts for the caller, raw-report bytes, database size |

## Sync

A statement-level trigger on every data table bumps the caller's `sync_state` row (`revision`, `changed_tables`, `origin`). Only `sync_state` is in the `supabase_realtime` publication, so Realtime carries "tables X and Y changed", never health data. Clients refetch those tables through RLS-protected reads.

## Apple Health tables (migration `20261201000000_apple_health.sql`)

Written by EVOLV Sync (the iOS companion) through `security invoker` RPCs; same RLS, owner trigger, timestamps and `sync_state` trigger as every other table. Not part of `TABLE_NAMES`, so they are excluded from JSON backups, restore and "clear all data" (Apple Health is their source of truth). Full description: [APPLE_HEALTH.md](APPLE_HEALTH.md).

| Table | Natural key | Notes |
|---|---|---|
| `health_integrations` | `(provider, installation_id)` | One per iPhone installation: device, versions, connection status, history start, enabled types, last sync / attempt / status / error, `reset_generation` |
| `health_sync_state` | `(integration_id, data_type)` | Archived HealthKit anchor (committed with its data), per-type status and error |
| `health_samples` | `external_id` (HealthKit UUID) | Low-volume measurements and sleep stages; UTC instants, local `date`, value + unit, category, source app / bundle id, device, allow-listed metadata, soft `deleted_at` |
| `health_daily_metrics` | `(date, metric)` | HealthKit's source-deduplicated daily statistics (steps, energy, distance, heart rate, nutrition, ring goals…) with contributing source names |
| `health_workouts` | `external_id` | Workouts with active / resting / total energy, distance, avg / max HR, EVOLV workout type, source, soft `deleted_at` |
| `health_sync_runs` | `id` | Sync history (counts, status, duration, per-type details; no health values); newest 500 kept |

Functions: `evolv_health_register`, `evolv_health_ingest` (atomic batch + anchor; idempotent request id; refuses disconnected `EV403`, unknown `EV404` and stale-generation `EV410` uploads), `evolv_health_record_run`, `evolv_health_disconnect`, `evolv_health_delete_data`, `evolv_health_summary`. Verified by `src/lib/health/health.cloud.test.ts` (17 tests, two accounts and an anonymous client).

## Changing the schema

Add a new file in `supabase/migrations/` (timestamped name). Never edit an applied migration. Test locally with `pnpm db:reset && pnpm test:cloud`, then apply to production (DEPLOYMENT.md). If a migration changes the backup shape, bump `CLOUD_SCHEMA_VERSION` in `src/lib/backup/backup.ts`.

## Backup format (v2)

```json
{
  "format": "evolv-backup",
  "formatVersion": 2,
  "schemaVersion": 2,
  "appVersion": "2.0.0",
  "exportedAt": "ISO instant",
  "ownerId": "<auth user id>",
  "counts": { "<table>": 0 },
  "data": { "<table>": [ { "...": "camelCase domain records" } ] }
}
```

Table keys are the camelCase names used throughout the app (`foodEntries`, `goalVersions`, …). Format 1 files (EVOLV 1.x, 13 tables, no `ownerId`) are still accepted. A backup from another account, or from v1, is restored with new account-specific ids.

## v1 (IndexedDB) — legacy, migration only

EVOLV 1.x stored data in the browser's IndexedDB database `evolv` (Dexie schema version 1), with 13 tables: `userProfiles`, `goalVersions`, `dailyImports`, `dailyNutritionSummaries`, `foodEntries`, `activityEntries`, `workoutSessions`, `workoutExercises`, `workoutSets`, `weightEntries`, `bodyMeasurements`, `exerciseLibrary`, `applicationSettings`. EVOLV 2.0 reads it once, read-only, with the raw IndexedDB API (`src/lib/migration/legacy-indexeddb.ts`), and deletes it only after a verified migration and the user's confirmation.
