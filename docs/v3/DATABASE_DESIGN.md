# EVOLV V3: Database design

Migration: `supabase/migrations/20261226000000_v3_platform.sql`. It is **additive only**: no V2 column or table is dropped or renamed, so V2 clients, V2 backups (formats 1 and 2) and historical rows keep working. The V2 design is in the root [DATABASE_SCHEMA.md](../../DATABASE_SCHEMA.md).

## What was reused, and what was added

| Need from the spec | Decision |
|---|---|
| Fitness profile | **Reused** `profiles`, plus one validated `fitness jsonb` column. New fields need no migration. |
| Goals and goal versions | Nutrition targets: **reused** `goal_versions` (already effective-dated). Fitness goals: **new** `fitness_goals` with an append-only `revisions` array. |
| Foods, aliases, portions, nutritional values | **Extended** `food_library` (`per100g`, `portions`, `aliases`, `category`, `density_g_per_ml`, `food_source`, `source_ref`, `diet`). The USDA reference set ships in the app bundle, not in the database. |
| Recipes, versions, ingredients | **New** `recipes` + `recipe_versions` (immutable; ingredients are snapshotted inside `data`). |
| Meal templates | **New** `meal_templates`. |
| Exercise definitions and alternatives | The library ships in the bundle (`src/lib/training/library.ts`); the user's own exercises stay in the V2 `exercise_library`. |
| Workout plans and schedules | **New** `workout_plans` (at most one active, enforced by a partial unique index). |
| Sessions, sets | **Extended** `workout_sets` (`set_kind`, `rpe`, `rir`, `duration_sec`) and `workout_exercises` (`superset_group`, `discomfort`). |
| Personal records | **Not stored.** Recomputed from sets (reproducible, always reflects corrections). |
| Recovery assessments | **Not stored.** Recomputed from sleep, health samples and wellness check-ins. |
| Habits, completions, challenges | **New** `habits`, `habit_logs` (one per habit per day), `challenges`. |
| Recommendations | **Not stored**; recomputed by the engine. **New** `insight_feedback` stores only the user's response. |
| Simulation scenarios | **New** `simulation_scenarios` (inputs only; results are recomputed). |
| Body measurements | **Extended** `body_measurements` (neck, shoulders, left/right arm, thigh, calf, `custom jsonb`). |
| Sync metadata | **Reused** V2 `sync_state`, `applied_requests` (idempotency), `client_id`. |

## Relationships (V3 tables)

```mermaid
erDiagram
  AUTH_USERS ||--o{ FITNESS_GOALS : owns
  AUTH_USERS ||--o{ RECIPES : owns
  RECIPES ||--|{ RECIPE_VERSIONS : "immutable versions"
  AUTH_USERS ||--o{ MEAL_TEMPLATES : owns
  AUTH_USERS ||--o{ HABITS : owns
  HABITS ||--o{ HABIT_LOGS : "one per day"
  AUTH_USERS ||--o{ CHALLENGES : owns
  AUTH_USERS ||--o{ INSIGHT_FEEDBACK : gives
  AUTH_USERS ||--o{ SIMULATION_SCENARIOS : saves
  AUTH_USERS ||--o{ WORKOUT_PLANS : "≤1 active"
  AUTH_USERS ||--|| PROFILES : "fitness jsonb"
  AUTH_USERS ||--o{ FOOD_LIBRARY : "per-100 g foods"
  AUTH_USERS ||--o{ WORKOUT_SESSIONS : logs
  WORKOUT_SESSIONS ||--o{ WORKOUT_EXERCISES : contains
  WORKOUT_EXERCISES ||--o{ WORKOUT_SETS : "set_kind, rpe, rir"
```

Child tables use **composite foreign keys** `(parent_id, user_id) → parent(id, user_id)`, as V2 does. A row can never point at another account's parent, even if a client sends a forged id.

## Constraints and integrity

- **Ownership:** every table has `user_id references auth.users on delete cascade`. The V2 `enforce_owner` trigger sets it from `auth.uid()` on insert and blocks changes to it.
- **RLS:** enabled on all 10 new tables, with owner-only `select/insert/update/delete` policies, the same as V2.
- **Checks:**
  - goal types, statuses, splits and challenge kinds come from closed lists
  - names are 1–120/200 characters
  - `revisions` has 1–500 entries
  - challenges last at most 366 days, and `end ≥ start`
  - habit logs have `value ≥ 0`
  - snoozed feedback must have `until`
- **Uniqueness:** `recipe_versions (recipe_id, version)`, `habit_logs (habit_id, date)`, and one active `workout_plans` row per user (partial unique index).
- **Append-only goal history:** the trigger `fitness_goal_append_only` rejects any update that removes or changes an existing revision.
- **Immutable recipe versions:** the trigger `recipe_version_immutable` rejects updates to `recipe_versions.data`, so a historical meal's recipe can't change underneath it.
- Both triggers are bypassed **only** when `evolv.preserve_timestamps = 'on'`, which `evolv_apply` sets for restores and migrations. Those rewrite rows wholesale from a validated backup.

## Writes

All writes go through the V2 function `evolv_apply(ops, request_id, preserve_timestamps, client_id)`:

- **Security invoker,** so RLS applies.
- **Hardcoded allowlist** of tables. V3 recreated the function with the 10 new tables added; the body is otherwise identical to V2, which was checked with a diff.
- **Idempotent:** `request_id` is recorded in `applied_requests`, and a repeat returns the first result. The offline outbox depends on this.
- **Optimistic concurrency:** `expect_updated_at` on an update raises `EV409` when another device changed the row.

## Account deletion

`evolv_delete_account(confirm text)` is `security definer`, requires the exact phrase `DELETE MY ACCOUNT`, and deletes `auth.users` for `auth.uid()`. Every owned row goes with it through `on delete cascade`.

The cascade fires the statement-level `bump_sync_state` trigger for the user being deleted. That trigger used to upsert `sync_state` for that user and hit an FK error (23503). It now checks the transaction-local flag `evolv.deleting_account`, which only the delete function sets.

## Schema versioning and compatibility

| | V2 | V3 |
|---|---|---|
| `CLOUD_SCHEMA_VERSION` | 2 | 3 |
| Backup `formatVersion` | 2 | 3 (adds the 10 tables) |
| Restoring a format 1 or 2 backup into V3 | — | Supported; V3 tables start empty. Covered by `v3-schema.cloud.test.ts`. |
| V2 web client against the V3 schema | — | Expected to work, because new columns have defaults or are nullable and the V2 allowlist is a subset. Checked by reading the code, not by running the V2 build. |

## Verification

- `pnpm test:cloud` against the local Supabase stack: 253 passed, 1 skipped. It includes `v3-schema.cloud.test.ts`, which covers:
  - cross-account isolation on all new tables
  - append-only revisions
  - immutable recipe versions
  - a V3 round trip
  - restoring a V2-format backup
  - account deletion
- **Fresh apply.** All 4 migrations were applied to an empty database on a separate, throwaway local stack. `pnpm test:cloud` then passed against it as well (253 passed, 1 skipped). CI repeats this on every pull request.
- **Upgrade.** The V3 migration was also applied on top of a local database that already held V2 data.
- Production was **not** migrated. Apply with `supabase db push` after review ([DEPLOYMENT.md](DEPLOYMENT.md)).
