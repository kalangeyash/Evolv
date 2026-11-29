-- =============================================================================
-- EVOLV cloud schema (v2) — replaces the v1 IndexedDB database.
--
-- Principles
--  * Every user-owned table has id (uuid), user_id, created_at, updated_at.
--  * Row Level Security on every table; one policy per command, all keyed on
--    auth.uid(). The anon role has no grants at all.
--  * Relationships use composite (id, user_id) foreign keys so a row can never
--    reference another user's record, even by guessing its id.
--  * Nutrient quantities and body measurements are NUMERIC (exact). Report
--    days are DATE (local calendar day in the user's timezone, Asia/Kolkata by
--    default). Instants are TIMESTAMPTZ.
--  * Multi-row writes go through public.evolv_apply(), a SECURITY INVOKER
--    function that runs a batch atomically under the caller's RLS.
-- =============================================================================

create schema if not exists evolv_private;
revoke all on schema evolv_private from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Shared trigger functions
-- -----------------------------------------------------------------------------

-- Ownership: fill user_id from the JWT on insert, forbid changing it on update.
create or replace function evolv_private.enforce_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.user_id is null then
      new.user_id := auth.uid();
    end if;
  elsif new.user_id is distinct from old.user_id then
    raise exception 'The owner of a record cannot be changed.' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Timestamps are server-assigned, except inside a migration/restore batch that
-- explicitly asks to preserve the original values (evolv.preserve_timestamps).
create or replace function evolv_private.set_timestamps()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  ts timestamptz := date_trunc('milliseconds', now());
  preserve boolean := coalesce(current_setting('evolv.preserve_timestamps', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if not preserve or new.created_at is null then new.created_at := ts; end if;
    if not preserve or new.updated_at is null then new.updated_at := ts; end if;
  else
    if not preserve then
      new.created_at := old.created_at;
      new.updated_at := ts;
    else
      new.created_at := coalesce(new.created_at, old.created_at);
      new.updated_at := coalesce(new.updated_at, ts);
    end if;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Sync state: one row per user, bumped by a statement-level trigger on every
-- write. Clients subscribe to this single row (Realtime) and also compare its
-- revision on focus/reconnect, then refetch only the tables that changed.
-- -----------------------------------------------------------------------------
create table public.sync_state (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  revision bigint not null default 0,
  changed_tables text[] not null default '{}',
  origin text,
  txid bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function evolv_private.bump_sync_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  tx bigint := txid_current();
  src text := nullif(current_setting('evolv.client_id', true), '');
begin
  if uid is null then
    return null; -- service-role / maintenance writes are not user sync events
  end if;
  insert into public.sync_state as s (user_id, revision, changed_tables, origin, txid, updated_at)
  values (uid, 1, array[tg_table_name], src, tx, now())
  on conflict (user_id) do update set
    revision = s.revision + 1,
    changed_tables = case
      when s.txid = tx then array(select distinct t from unnest(s.changed_tables || tg_table_name) as t)
      else array[tg_table_name]
    end,
    origin = excluded.origin,
    txid = excluded.txid,
    updated_at = now();
  return null;
end;
$$;
revoke all on function evolv_private.bump_sync_state() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 120),
  date_of_birth date,
  age_years integer check (age_years between 5 and 120),
  sex text check (sex in ('male', 'female', 'other')),
  height_cm numeric check (height_cm > 0 and height_cm < 300),
  primary_goal text not null default 'Body recomposition' check (char_length(primary_goal) <= 200),
  secondary_goals text[] not null default '{}',
  activity_device text,
  country text,
  timezone text not null default 'Asia/Kolkata',
  currency text not null default 'INR',
  fitness_experience text check (fitness_experience in ('beginner', 'intermediate', 'advanced')),
  activity_level text check (activity_level in ('sedentary', 'light', 'moderate', 'very', 'extra')),
  dietary_preferences text,
  food_allergies text,
  food_restrictions text,
  workout_preferences text,
  target_timeline text,
  maintenance_calories_override numeric check (maintenance_calories_override > 0 and maintenance_calories_override < 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.application_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  theme text not null default 'dark' check (theme in ('dark', 'light', 'system')),
  dashboard_widgets jsonb not null default '[]' check (jsonb_typeof(dashboard_widgets) = 'array'),
  dashboard_range_days integer not null default 7 check (dashboard_range_days in (7, 14, 30)),
  last_backup_at timestamptz,
  backup_reminder_days integer not null default 7 check (backup_reminder_days between 0 and 365),
  calorie_tolerance_pct numeric not null default 5 check (calorie_tolerance_pct >= 0 and calorie_tolerance_pct <= 100),
  backup_snoozed_until timestamptz,
  backup_notifications boolean not null default false,
  last_backup_notified_at timestamptz,
  -- Record of the one-time IndexedDB → cloud migration (counts, verification).
  legacy_migration jsonb check (legacy_migration is null or jsonb_typeof(legacy_migration) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.goal_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  effective_from date not null,
  calories numeric not null check (calories > 0),
  protein numeric not null check (protein > 0),
  carbs numeric not null check (carbs > 0),
  fat numeric not null check (fat > 0),
  fiber numeric not null check (fiber > 0),
  steps numeric check (steps >= 0),
  move_calories numeric check (move_calories >= 0),
  exercise_minutes numeric check (exercise_minutes >= 0),
  stand_hours numeric check (stand_hours >= 0),
  target_weight_kg numeric check (target_weight_kg >= 0),
  target_waist_cm numeric check (target_waist_cm >= 0),
  note text,
  source text not null check (source in ('import', 'manual', 'profile', 'backup')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, effective_from)
);

create table public.daily_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  raw_text text not null check (char_length(raw_text) <= 200000),
  content_hash text not null,
  fingerprint text not null,
  parser_version text not null,
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object'),
  reported_totals jsonb not null default '{}' check (jsonb_typeof(reported_totals) = 'object'),
  reported_targets jsonb not null default '{}' check (jsonb_typeof(reported_targets) = 'object'),
  calculated_totals jsonb not null default '{}' check (jsonb_typeof(calculated_totals) = 'object'),
  energy_balance_text text,
  energy_balance_kcal numeric,
  notes text[] not null default '{}',
  uncertainties text[] not null default '{}',
  warnings text[] not null default '{}',
  status text not null check (status in ('active', 'replaced')),
  replaced_by_id uuid,
  mode text not null check (mode in ('new', 'replace', 'merge')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);
alter table public.daily_imports
  add foreign key (replaced_by_id, user_id) references public.daily_imports (id, user_id) on delete set null (replaced_by_id);

create table public.daily_nutrition_summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  mode text not null default 'reported' check (mode = 'reported'),
  calories numeric check (calories >= 0),
  protein numeric check (protein >= 0),
  carbs numeric check (carbs >= 0),
  fat numeric check (fat >= 0),
  fiber numeric check (fiber >= 0),
  import_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, date),
  foreign key (import_id, user_id) references public.daily_imports (id, user_id) on delete set null (import_id)
);

create table public.food_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  time text check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  sort_order integer not null default 0,
  entry_number integer,
  meal_category text not null check (meal_category in ('breakfast', 'morning_snack', 'lunch', 'evening_snack', 'dinner', 'other')),
  meal_label text,
  meal_name text not null check (char_length(btrim(meal_name)) between 1 and 500),
  description text,
  quantity text,
  brand text,
  calories numeric check (calories >= 0 and calories <= 50000),
  protein numeric check (protein >= 0),
  carbs numeric check (carbs >= 0),
  fat numeric check (fat >= 0),
  fiber numeric check (fiber >= 0),
  food_score numeric,
  food_score_scale numeric,
  approximate_fields text[] not null default '{}',
  source text not null check (source in ('import', 'manual', 'profile', 'backup')),
  import_id uuid,
  corrected boolean not null default false,
  corrected_fields text[] not null default '{}',
  original jsonb check (original is null or jsonb_typeof(original) = 'object'),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (import_id, user_id) references public.daily_imports (id, user_id) on delete set null (import_id)
);

create table public.activity_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  move_calories numeric check (move_calories >= 0),
  move_goal numeric check (move_goal >= 0),
  exercise_minutes numeric check (exercise_minutes >= 0 and exercise_minutes <= 1440),
  exercise_goal numeric check (exercise_goal >= 0),
  stand_hours numeric check (stand_hours >= 0 and stand_hours <= 24),
  stand_goal numeric check (stand_goal >= 0),
  steps numeric check (steps >= 0),
  distance_km numeric check (distance_km >= 0),
  source text not null check (source in ('import', 'manual', 'profile', 'backup')),
  import_id uuid,
  corrected boolean not null default false,
  corrected_fields text[] not null default '{}',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, date),
  foreign key (import_id, user_id) references public.daily_imports (id, user_id) on delete set null (import_id)
);

create table public.exercise_library (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  muscle_group text not null,
  equipment text,
  category text not null check (category in ('compound', 'isolation', 'bodyweight', 'cardio', 'other')),
  built_in boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);
create unique index exercise_library_user_name_key on public.exercise_library (user_id, lower(name));

create table public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  start_time text check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  type text not null check (type in ('strength', 'walking', 'running', 'cycling', 'swimming', 'cardio', 'sports', 'other')),
  duration_min numeric check (duration_min >= 0),
  distance_km numeric check (distance_km >= 0),
  calories numeric check (calories >= 0),
  avg_heart_rate numeric check (avg_heart_rate >= 0),
  avg_speed_kmh numeric check (avg_speed_kmh >= 0),
  notes text,
  source text not null check (source in ('import', 'manual', 'profile', 'backup')),
  import_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (import_id, user_id) references public.daily_imports (id, user_id) on delete set null (import_id)
);

create table public.workout_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null,
  exercise_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  muscle_group text,
  sort_order integer not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (session_id, user_id) references public.workout_sessions (id, user_id) on delete cascade,
  foreign key (exercise_id, user_id) references public.exercise_library (id, user_id) on delete set null (exercise_id)
);

create table public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null,
  workout_exercise_id uuid not null,
  set_number integer not null check (set_number >= 1),
  reps integer check (reps >= 0),
  weight_kg numeric check (weight_kg >= 0),
  rest_sec numeric check (rest_sec >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (session_id, user_id) references public.workout_sessions (id, user_id) on delete cascade,
  foreign key (workout_exercise_id, user_id) references public.workout_exercises (id, user_id) on delete cascade
);

create table public.weight_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  time text check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  weight_kg numeric not null check (weight_kg > 0 and weight_kg < 1000),
  source text not null check (source in ('import', 'manual', 'profile', 'backup')),
  import_id uuid,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (import_id, user_id) references public.daily_imports (id, user_id) on delete set null (import_id)
);

create table public.body_measurements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  waist_cm numeric check (waist_cm > 0 and waist_cm < 500),
  chest_cm numeric check (chest_cm > 0 and chest_cm < 500),
  arm_cm numeric check (arm_cm > 0 and arm_cm < 500),
  thigh_cm numeric check (thigh_cm > 0 and thigh_cm < 500),
  hip_cm numeric check (hip_cm > 0 and hip_cm < 500),
  body_fat_pct numeric check (body_fat_pct >= 0 and body_fat_pct <= 100),
  source text not null check (source in ('import', 'manual', 'profile', 'backup')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Future health modules. The schema, RLS, backup and export support them now;
-- EVOLV has no screens for them yet.
create table public.hydration_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  time text check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  amount_ml numeric not null check (amount_ml > 0 and amount_ml <= 10000),
  source text not null default 'manual' check (source in ('import', 'manual', 'profile', 'backup')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sleep_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  start_at timestamptz,
  end_at timestamptz,
  duration_min numeric check (duration_min >= 0 and duration_min <= 1440),
  quality integer check (quality between 1 and 5),
  source text not null default 'manual' check (source in ('import', 'manual', 'profile', 'backup')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at is null or start_at is null or end_at > start_at)
);

create table public.wellness_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  energy integer check (energy between 1 and 5),
  mood integer check (mood between 1 and 5),
  stress integer check (stress between 1 and 5),
  soreness integer check (soreness between 1 and 5),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, date)
);

create table public.supplement_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  time text check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  dose text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.food_library (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 300),
  brand text,
  serving text,
  calories numeric check (calories >= 0),
  protein numeric check (protein >= 0),
  carbs numeric check (carbs >= 0),
  fat numeric check (fat >= 0),
  fiber numeric check (fiber >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index food_library_user_name_key on public.food_library (user_id, lower(name), lower(coalesce(brand, '')));

create table public.daily_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  note text not null check (char_length(note) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, date)
);

-- Idempotency keys for evolv_apply: a retried request returns its first result.
create table public.applied_requests (
  id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  result jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- -----------------------------------------------------------------------------
-- Indexes (every query is filtered by user_id first, usually with a date range)
-- -----------------------------------------------------------------------------
create index on public.goal_versions (user_id, effective_from);
create index on public.daily_imports (user_id, date);
create index on public.daily_imports (user_id, content_hash);
create index on public.daily_imports (user_id, fingerprint);
create index on public.daily_imports (replaced_by_id);
create index on public.daily_nutrition_summaries (import_id);
create index on public.food_entries (user_id, date, sort_order);
create index on public.food_entries (import_id);
create index on public.activity_entries (import_id);
create index on public.workout_sessions (user_id, date);
create index on public.workout_sessions (import_id);
create index on public.workout_exercises (session_id);
create index on public.workout_exercises (exercise_id);
create index on public.workout_exercises (user_id);
create index on public.workout_sets (session_id);
create index on public.workout_sets (workout_exercise_id);
create index on public.workout_sets (user_id);
create index on public.weight_entries (user_id, date);
create index on public.weight_entries (import_id);
create index on public.body_measurements (user_id, date);
create index on public.hydration_entries (user_id, date);
create index on public.sleep_entries (user_id, date);
create index on public.supplement_entries (user_id, date);
create index on public.applied_requests (user_id, created_at);

-- -----------------------------------------------------------------------------
-- Triggers, grants and Row Level Security, applied to every user table.
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
  data_tables text[] := array[
    'profiles', 'application_settings', 'goal_versions', 'daily_imports',
    'daily_nutrition_summaries', 'food_entries', 'activity_entries',
    'exercise_library', 'workout_sessions', 'workout_exercises', 'workout_sets',
    'weight_entries', 'body_measurements', 'hydration_entries', 'sleep_entries',
    'wellness_entries', 'supplement_entries', 'food_library', 'daily_notes'
  ];
begin
  foreach t in array data_tables loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, public', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);

    execute format('create trigger enforce_owner before insert or update on public.%I for each row execute function evolv_private.enforce_owner()', t);
    execute format('create trigger set_timestamps before insert or update on public.%I for each row execute function evolv_private.set_timestamps()', t);
    execute format('create trigger bump_sync_state after insert or update or delete on public.%I for each statement execute function evolv_private.bump_sync_state()', t);

    execute format('create policy "owner can read" on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "owner can insert" on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "owner can update" on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "owner can delete" on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', t);
  end loop;
end;
$$;

-- sync_state: readable by its owner; written only by the security-definer trigger.
alter table public.sync_state enable row level security;
revoke all on table public.sync_state from anon, public, authenticated;
grant select on table public.sync_state to authenticated;
create policy "owner can read" on public.sync_state for select to authenticated using ((select auth.uid()) = user_id);

-- applied_requests: owner-only; written by evolv_apply (security invoker).
alter table public.applied_requests enable row level security;
revoke all on table public.applied_requests from anon, public;
grant select, insert, delete on table public.applied_requests to authenticated;
create trigger enforce_owner before insert or update on public.applied_requests for each row execute function evolv_private.enforce_owner();
create policy "owner can read" on public.applied_requests for select to authenticated using ((select auth.uid()) = user_id);
create policy "owner can insert" on public.applied_requests for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "owner can delete" on public.applied_requests for delete to authenticated using ((select auth.uid()) = user_id);

-- Default privileges: anything created later in public is not exposed to anon.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;

-- -----------------------------------------------------------------------------
-- evolv_apply: run an ordered batch of writes atomically, under RLS.
--
-- ops: [{ "op": "insert" | "insert_ignore" | "upsert" | "update" | "delete"
--               | "delete_where" | "delete_all",
--         "table": "<table>",
--         "rows":  [ {...} ],                  -- insert / insert_ignore / upsert
--         "id": "<uuid>", "patch": {...},      -- update
--         "expect_updated_at": "<ts>",         -- update / delete: optimistic check
--         "ids": ["<uuid>", ...],              -- delete
--         "match": {"col": value, ...}         -- delete_where (equality, AND)
--       }, ...]
--
-- * insert:        a row whose id already exists is skipped (retry-safe);
--                  any other unique violation aborts the whole batch.
-- * insert_ignore: skips rows that violate any unique constraint.
-- * upsert:        insert or overwrite by id (migration and restore).
-- * Errors abort the entire batch: nothing is written.
-- * request_id makes the call idempotent: a retry returns the first result.
-- -----------------------------------------------------------------------------
create or replace function public.evolv_apply(
  ops jsonb,
  request_id uuid default null,
  preserve_timestamps boolean default false,
  client_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  allowed text[] := array[
    'profiles', 'application_settings', 'goal_versions', 'daily_imports',
    'daily_nutrition_summaries', 'food_entries', 'activity_entries',
    'exercise_library', 'workout_sessions', 'workout_exercises', 'workout_sets',
    'weight_entries', 'body_measurements', 'hydration_entries', 'sleep_entries',
    'wellness_entries', 'supplement_entries', 'food_library', 'daily_notes'
  ];
  protected_cols text[] := array['id', 'user_id'];
  op jsonb;
  kind text;
  tbl text;
  rows jsonb;
  cols text[];
  col_list text;
  set_list text;
  n bigint;
  results jsonb := '[]'::jsonb;
  prior jsonb;
  cur_updated timestamptz;
  keys text[];
  where_list text;
begin
  if uid is null then
    raise exception 'Sign in to save changes.' using errcode = '28000';
  end if;
  if jsonb_typeof(ops) <> 'array' then
    raise exception 'ops must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(ops) > 200 then
    raise exception 'Too many operations in one batch.' using errcode = '54000';
  end if;

  if request_id is not null then
    select r.result into prior from public.applied_requests r where r.id = request_id and r.user_id = uid;
    if found then
      return prior;
    end if;
  end if;

  perform set_config('evolv.preserve_timestamps', case when preserve_timestamps then 'on' else 'off' end, true);
  perform set_config('evolv.client_id', coalesce(client_id, ''), true);

  for op in select value from jsonb_array_elements(ops) loop
    kind := op ->> 'op';
    tbl := op ->> 'table';
    if tbl is null or not (tbl = any (allowed)) then
      raise exception 'Unknown table: %', tbl using errcode = '22023';
    end if;

    -- Writable columns that actually exist on the table, in table order.
    select array_agg(a.attname::text order by a.attnum) into cols
    from pg_catalog.pg_attribute a
    where a.attrelid = format('public.%I', tbl)::regclass
      and a.attnum > 0 and not a.attisdropped;

    if kind in ('insert', 'insert_ignore', 'upsert') then
      rows := coalesce(op -> 'rows', '[]'::jsonb);
      if jsonb_typeof(rows) <> 'array' then
        raise exception 'rows must be an array' using errcode = '22023';
      end if;
      if jsonb_array_length(rows) = 0 then
        results := results || jsonb_build_object('op', kind, 'table', tbl, 'count', 0);
        continue;
      end if;
      -- Ownership is always the caller; any user_id in the payload is ignored.
      rows := (select jsonb_agg(r || jsonb_build_object('user_id', uid)) from jsonb_array_elements(rows) r);
      col_list := (select string_agg(format('%I', c), ', ') from unnest(cols) c);
      if kind = 'upsert' then
        set_list := (
          select string_agg(format('%I = excluded.%I', c, c), ', ')
          from unnest(cols) c
          where not (c = any (protected_cols))
        );
        execute format(
          'insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict (id) do update set %s',
          tbl, col_list, col_list, tbl, set_list
        ) using rows;
      elsif kind = 'insert_ignore' then
        execute format(
          'insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict do nothing',
          tbl, col_list, col_list, tbl
        ) using rows;
      else
        execute format(
          'insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict (id) do nothing',
          tbl, col_list, col_list, tbl
        ) using rows;
      end if;
      get diagnostics n = row_count;

    elsif kind = 'update' then
      select array_agg(k) into keys
      from jsonb_object_keys(coalesce(op -> 'patch', '{}'::jsonb)) k
      where k = any (cols) and not (k = any (protected_cols || array['created_at']));
      if (op ->> 'id') is null then
        raise exception 'update needs an id' using errcode = '22023';
      end if;
      if op ? 'expect_updated_at' then
        execute format('select updated_at from public.%I where id = $1', tbl) into cur_updated using (op ->> 'id')::uuid;
        if cur_updated is null then
          raise exception 'This record was deleted on another device.' using errcode = 'EV404';
        elsif cur_updated <> (op ->> 'expect_updated_at')::timestamptz then
          raise exception 'This record was changed on another device.' using errcode = 'EV409';
        end if;
      end if;
      if keys is null then
        n := 0;
      else
        set_list := (select string_agg(format('%I', k), ', ') from unnest(keys) k);
        execute format(
          'update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1)) where t.id = $2',
          tbl, set_list, set_list, tbl
        ) using op -> 'patch', (op ->> 'id')::uuid;
        get diagnostics n = row_count;
        if n = 0 then
          raise exception 'That record no longer exists.' using errcode = 'EV404';
        end if;
      end if;

    elsif kind = 'delete' then
      if op ? 'expect_updated_at' then
        execute format('select updated_at from public.%I where id = $1', tbl) into cur_updated using ((op -> 'ids') ->> 0)::uuid;
        if cur_updated is not null and cur_updated <> (op ->> 'expect_updated_at')::timestamptz then
          raise exception 'This record was changed on another device.' using errcode = 'EV409';
        end if;
      end if;
      execute format('delete from public.%I where id = any ($1)', tbl)
        using (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(coalesce(op -> 'ids', '[]'::jsonb)) x);
      get diagnostics n = row_count;

    elsif kind = 'delete_where' then
      select array_agg(k) into keys
      from jsonb_object_keys(coalesce(op -> 'match', '{}'::jsonb)) k
      where k = any (cols) and k <> 'user_id';
      if keys is null then
        raise exception 'delete_where needs at least one match column' using errcode = '22023';
      end if;
      where_list := (select string_agg(format('t.%I is not distinct from m.%I', k, k), ' and ') from unnest(keys) k);
      execute format(
        'delete from public.%I t using jsonb_populate_record(null::public.%I, $1) m where %s',
        tbl, tbl, where_list
      ) using op -> 'match';
      get diagnostics n = row_count;

    elsif kind = 'delete_all' then
      execute format('delete from public.%I where user_id = $1', tbl) using uid;
      get diagnostics n = row_count;

    else
      raise exception 'Unknown operation: %', kind using errcode = '22023';
    end if;

    results := results || jsonb_build_object('op', kind, 'table', tbl, 'count', n);
  end loop;

  if request_id is not null then
    insert into public.applied_requests (id, user_id, result) values (request_id, uid, results);
    delete from public.applied_requests where user_id = uid and created_at < now() - interval '2 days';
  end if;

  return results;
end;
$$;
revoke all on function public.evolv_apply(jsonb, uuid, boolean, text) from public, anon;
grant execute on function public.evolv_apply(jsonb, uuid, boolean, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Small read helpers (security invoker: RLS still applies).
-- -----------------------------------------------------------------------------

-- Logging status for one day: one request instead of four.
create or replace function public.evolv_day_counts(d date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'food', (select count(*) from public.food_entries where date = d),
    'weight', (select count(*) from public.weight_entries where date = d),
    'activity', (select count(*) from public.activity_entries where date = d),
    'workouts', (select count(*) from public.workout_sessions where date = d)
  );
$$;

-- Records created or changed after an instant (backup reminder).
create or replace function public.evolv_changes_since(since timestamptz default null)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select
    (select count(*) from public.food_entries where since is null or updated_at > since) +
    (select count(*) from public.daily_imports where since is null or updated_at > since) +
    (select count(*) from public.activity_entries where since is null or updated_at > since) +
    (select count(*) from public.weight_entries where since is null or updated_at > since) +
    (select count(*) from public.body_measurements where since is null or updated_at > since) +
    (select count(*) from public.workout_sessions where since is null or updated_at > since) +
    (select count(*) from public.goal_versions where since is null or updated_at > since) +
    (select count(*) from public.profiles where since is null or updated_at > since) +
    (select count(*) from public.hydration_entries where since is null or updated_at > since) +
    (select count(*) from public.sleep_entries where since is null or updated_at > since) +
    (select count(*) from public.wellness_entries where since is null or updated_at > since) +
    (select count(*) from public.supplement_entries where since is null or updated_at > since) +
    (select count(*) from public.daily_notes where since is null or updated_at > since);
$$;

-- Per-table record counts for the signed-in user, plus total database size
-- (the Free Plan quota is measured on the whole database).
create or replace function public.evolv_usage()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'counts', jsonb_build_object(
      'profiles', (select count(*) from public.profiles),
      'application_settings', (select count(*) from public.application_settings),
      'goal_versions', (select count(*) from public.goal_versions),
      'daily_imports', (select count(*) from public.daily_imports),
      'daily_nutrition_summaries', (select count(*) from public.daily_nutrition_summaries),
      'food_entries', (select count(*) from public.food_entries),
      'activity_entries', (select count(*) from public.activity_entries),
      'exercise_library', (select count(*) from public.exercise_library),
      'workout_sessions', (select count(*) from public.workout_sessions),
      'workout_exercises', (select count(*) from public.workout_exercises),
      'workout_sets', (select count(*) from public.workout_sets),
      'weight_entries', (select count(*) from public.weight_entries),
      'body_measurements', (select count(*) from public.body_measurements),
      'hydration_entries', (select count(*) from public.hydration_entries),
      'sleep_entries', (select count(*) from public.sleep_entries),
      'wellness_entries', (select count(*) from public.wellness_entries),
      'supplement_entries', (select count(*) from public.supplement_entries),
      'food_library', (select count(*) from public.food_library),
      'daily_notes', (select count(*) from public.daily_notes)
    ),
    'raw_report_bytes', (select coalesce(sum(octet_length(raw_text)), 0) from public.daily_imports),
    'database_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'server_time', now()
  );
$$;

revoke all on function public.evolv_day_counts(date) from public, anon;
revoke all on function public.evolv_changes_since(timestamptz) from public, anon;
revoke all on function public.evolv_usage() from public, anon;
grant execute on function public.evolv_day_counts(date) to authenticated;
grant execute on function public.evolv_changes_since(timestamptz) to authenticated;
grant execute on function public.evolv_usage() to authenticated;

-- -----------------------------------------------------------------------------
-- Realtime: only the per-user sync_state row is published. Clients learn
-- "something changed in tables X, Y" and refetch through RLS-protected reads,
-- so no health data travels over the Realtime channel.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.sync_state;
  end if;
end;
$$;
