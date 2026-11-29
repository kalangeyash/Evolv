-- Full detail from Gemini's structured reports (schema evolv.v2).
--
-- food_entries.details: the food breakdown behind one entry
--   { items: [{ name, brand, portion, weightG, calories, protein, carbs, fat, fiber }],
--     proteinRich: boolean | null, fiberLevel: 'high' | 'moderate' | 'low' | null,
--     assumptions: string[] }
-- daily_imports.details: the report's own analysis, kept for reference
--   (day label, remaining, per-meal table, weigh-in comparison, BMR/TDEE/net
--   ranges, Apple Watch awards, strengths / watch-outs / next steps).
--
-- Both are nullable: text reports, manual entries, older rows and older
-- backups simply have none. evolv_apply() only writes columns that exist, so
-- the app keeps working (without saving details) until this is applied.

alter table public.food_entries
  add column details jsonb check (details is null or jsonb_typeof(details) = 'object');

alter table public.daily_imports
  add column details jsonb check (details is null or jsonb_typeof(details) = 'object');
