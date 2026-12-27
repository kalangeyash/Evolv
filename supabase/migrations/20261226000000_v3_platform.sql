-- =============================================================================
-- EVOLV V3 platform schema (additive).
--
-- * Only adds tables, nullable/defaulted columns, checks, indexes, policies and
--   functions. No existing column is dropped, renamed or narrowed, and no
--   existing row is rewritten, so V2 clients and V2 backups keep working.
-- * Every new table follows the V2 conventions: user_id owned rows, composite
--   (id, user_id) foreign keys, the shared owner / timestamp / sync triggers,
--   and owner-only Row Level Security.
-- * evolv_apply() is recreated with the V3 tables added to its allowlist;
--   its behaviour is otherwise byte-for-byte the V2 function.
-- * evolv_delete_account() deletes the caller's account and, by cascade,
--   every row they own.
-- =============================================================================

-- ---------------------------------------------------------------- columns

-- Fitness profile (routine, equipment, diet, limitations, units...) as one
-- validated object; the V2 profile columns are untouched.
alter table public.profiles add column if not exists fitness jsonb not null default '{}'::jsonb
  check (jsonb_typeof(fitness) = 'object');

-- User foods gain per-100 g values, portions with their source, aliases and
-- provenance. V2 rows keep their per-serving values (per100g stays null).
alter table public.food_library
  add column if not exists category text,
  add column if not exists aliases text[] not null default '{}',
  add column if not exists per100g jsonb check (per100g is null or jsonb_typeof(per100g) = 'object'),
  add column if not exists portions jsonb not null default '[]'::jsonb check (jsonb_typeof(portions) = 'array'),
  add column if not exists density_g_per_ml numeric check (density_g_per_ml > 0 and density_g_per_ml < 5),
  add column if not exists food_source text not null default 'user' check (food_source in ('user', 'label', 'recipe', 'history')),
  add column if not exists source_ref text,
  add column if not exists diet jsonb check (diet is null or jsonb_typeof(diet) = 'object');

-- Live-workout detail. Existing sets are working sets.
alter table public.workout_sets
  add column if not exists set_kind text not null default 'working' check (set_kind in ('warm-up', 'working', 'drop')),
  add column if not exists rpe numeric check (rpe >= 1 and rpe <= 10),
  add column if not exists rir numeric check (rir >= 0 and rir <= 10),
  add column if not exists duration_sec numeric check (duration_sec >= 0);
alter table public.workout_exercises
  add column if not exists superset_group text check (char_length(superset_group) <= 20),
  add column if not exists discomfort boolean not null default false;

-- Extended body measurements (left/right pairs, neck, shoulders, custom).
alter table public.body_measurements
  add column if not exists neck_cm numeric check (neck_cm > 0 and neck_cm < 500),
  add column if not exists shoulders_cm numeric check (shoulders_cm > 0 and shoulders_cm < 500),
  add column if not exists arm_left_cm numeric check (arm_left_cm > 0 and arm_left_cm < 500),
  add column if not exists arm_right_cm numeric check (arm_right_cm > 0 and arm_right_cm < 500),
  add column if not exists thigh_left_cm numeric check (thigh_left_cm > 0 and thigh_left_cm < 500),
  add column if not exists thigh_right_cm numeric check (thigh_right_cm > 0 and thigh_right_cm < 500),
  add column if not exists calf_left_cm numeric check (calf_left_cm > 0 and calf_left_cm < 500),
  add column if not exists calf_right_cm numeric check (calf_right_cm > 0 and calf_right_cm < 500),
  add column if not exists custom jsonb not null default '{}'::jsonb check (jsonb_typeof(custom) = 'object');

-- ----------------------------------------------------------------- tables

-- Fitness goals: one row per goal; revisions is an append-only array (see
-- the trigger below), so a goal's history is never rewritten.
create table public.fitness_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('fat-loss', 'maintenance', 'muscle-gain', 'recomposition', 'strength', 'endurance', 'general-fitness', 'consistency', 'sleep', 'custom')),
  start_date date not null,
  revisions jsonb not null check (jsonb_typeof(revisions) = 'array' and jsonb_array_length(revisions) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  current_version integer not null default 1 check (current_version >= 1),
  archived boolean not null default false,
  times_prepared integer not null default 0 check (times_prepared >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

-- Recipe versions are immutable once written (trigger below). Meals logged
-- from a recipe store their own nutrient values, so editing a recipe never
-- changes history.
create table public.recipe_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  recipe_id uuid not null,
  version integer not null check (version >= 1),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recipe_id, version),
  foreign key (recipe_id, user_id) references public.recipes (id, user_id) on delete cascade
);

create table public.meal_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  meal_category text check (meal_category in ('breakfast', 'morning_snack', 'lunch', 'evening_snack', 'dinner', 'other')),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 50),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  schedule jsonb not null check (jsonb_typeof(schedule) = 'object' and schedule ->> 'kind' in ('daily', 'weekdays', 'weekly')),
  target jsonb check (target is null or jsonb_typeof(target) = 'object'),
  start_date date not null,
  archived_at date,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  check (archived_at is null or archived_at >= start_date)
);

create table public.habit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  habit_id uuid not null,
  date date not null,
  done boolean not null default false,
  rest boolean not null default false,
  value numeric check (value >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (habit_id, date),
  foreign key (habit_id, user_id) references public.habits (id, user_id) on delete cascade
);

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('steps', 'workouts', 'protein', 'sleep', 'hydration', 'custom')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  start_date date not null,
  end_date date not null,
  target numeric not null check (target > 0),
  unit text not null check (char_length(unit) <= 20),
  -- Totals typed in by the user for friends; never fetched from anywhere.
  competitors jsonb not null default '[]'::jsonb check (jsonb_typeof(competitors) = 'array' and jsonb_array_length(competitors) <= 20),
  notes text check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 366)
);

create table public.insight_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  insight_key text not null check (char_length(insight_key) between 1 and 120),
  fingerprint text check (char_length(fingerprint) <= 2000),
  kind text not null check (kind in ('dismissed', 'snoozed', 'helpful', 'irrelevant')),
  until date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'snoozed' or until is not null)
);

-- What-if scenarios: inputs only. Results are recomputed, never stored, and
-- nothing here is read by the analytics that use real records.
create table public.simulation_scenarios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workout_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  split text not null check (split in ('full-body', 'upper-lower', 'push-pull-legs', 'bro-split', 'custom')),
  active boolean not null default false,
  days jsonb not null check (jsonb_typeof(days) = 'array' and jsonb_array_length(days) between 1 and 7),
  inputs jsonb not null default '{}'::jsonb check (jsonb_typeof(inputs) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- indexes
create index on public.fitness_goals (user_id);
create index on public.recipes (user_id);
create index on public.recipe_versions (recipe_id);
create index on public.recipe_versions (user_id);
create index on public.meal_templates (user_id);
create index on public.habits (user_id, sort_order);
create index on public.habit_logs (user_id, date);
create index on public.habit_logs (habit_id);
create index on public.challenges (user_id, start_date);
create index on public.insight_feedback (user_id, insight_key, created_at);
create index on public.simulation_scenarios (user_id);
create index on public.workout_plans (user_id);
create unique index workout_plans_one_active on public.workout_plans (user_id) where active;
create unique index recipes_user_name_key on public.recipes (user_id, lower(name)) where not archived;

-- ------------------------------------------------- history-preserving rules

-- A goal's revisions can only be appended to (restore/migration batches,
-- which set evolv.preserve_timestamps, may write whole histories).
create or replace function evolv_private.fitness_goal_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  n integer := jsonb_array_length(old.revisions);
begin
  if coalesce(current_setting('evolv.preserve_timestamps', true), '') = 'on' then
    return new;
  end if;
  if jsonb_array_length(new.revisions) < n
     or (select jsonb_agg(e order by i) from jsonb_array_elements(new.revisions) with ordinality t(e, i) where i <= n) is distinct from old.revisions then
    raise exception 'Goal history cannot be changed; add a revision instead.' using errcode = '23514';
  end if;
  if new.start_date is distinct from old.start_date or new.type is distinct from old.type then
    raise exception 'A goal''s type and start date cannot be changed.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger fitness_goal_append_only before update on public.fitness_goals
  for each row execute function evolv_private.fitness_goal_append_only();

-- Recipe versions are immutable: create a new version instead.
create or replace function evolv_private.recipe_version_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('evolv.preserve_timestamps', true), '') = 'on' then
    return new;
  end if;
  if new.data is distinct from old.data or new.version is distinct from old.version or new.recipe_id is distinct from old.recipe_id then
    raise exception 'A saved recipe version cannot be edited; save a new version.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger recipe_version_immutable before update on public.recipe_versions
  for each row execute function evolv_private.recipe_version_immutable();

-- ------------------------------------------- triggers, grants and RLS
do $$
declare
  t text;
begin
  foreach t in array array['fitness_goals', 'recipes', 'recipe_versions', 'meal_templates', 'habits', 'habit_logs', 'challenges', 'insight_feedback', 'simulation_scenarios', 'workout_plans'] loop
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

-- ------------------------------------------------------------ evolv_apply


-- Unchanged from 20261129000000 except for the V3 tables in the allowlist.
-- (The allowlist stays inline: evolv_apply runs as the caller, who has no
-- access to the evolv_private schema, by design.)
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
    'daily_nutrition_summaries', 'food_entries', 'activity_entries', 'exercise_library',
    'workout_sessions', 'workout_exercises', 'workout_sets', 'weight_entries',
    'body_measurements', 'hydration_entries', 'sleep_entries', 'wellness_entries',
    'supplement_entries', 'food_library', 'daily_notes',
    -- V3
    'fitness_goals', 'recipes', 'recipe_versions', 'meal_templates',
    'habits', 'habit_logs', 'challenges', 'insight_feedback',
    'simulation_scenarios', 'workout_plans'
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

-- --------------------------------------------------------- account deletion

-- Unchanged from 20261129000000 except for the evolv.deleting_account guard.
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
  if coalesce(current_setting('evolv.deleting_account', true), '') = 'on' then
    return null; -- the account is being deleted: there is no one left to notify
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

-- Deletes the signed-in user's auth account. Every EVOLV table references
-- auth.users with on delete cascade, so all of their rows (including Apple
-- Health data) go with it. The caller must pass the literal confirmation.
create or replace function public.evolv_delete_account(confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in to delete your account.' using errcode = '28000';
  end if;
  if confirm is distinct from 'DELETE MY ACCOUNT' then
    raise exception 'Type DELETE MY ACCOUNT to confirm.' using errcode = '22023';
  end if;
  -- The cascade fires the sync trigger for this (soon deleted) user; skip it.
  perform set_config('evolv.deleting_account', 'on', true);
  delete from auth.users where id = uid;
end;
$$;
revoke all on function public.evolv_delete_account(text) from public, anon;
grant execute on function public.evolv_delete_account(text) to authenticated;
