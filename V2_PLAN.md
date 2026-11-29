# EVOLV 2.0: audit and implementation plan

_Written 2026-11-29 on `development`. The UI redesign (this plan) and the Supabase backend migration are being done in parallel by different people. See "Ownership" before editing any file._

## 1. Ownership (parallel work)

| Area | Owner | Files |
|---|---|---|
| Backend / data layer | **Yash (in progress)** | `supabase/**`, `src/lib/db/**`, `src/lib/cloud/**`, `src/lib/supabase/**`, `src/lib/migration/**`, `src/lib/account/**`, `src/lib/backup/**`, `src/lib/import/persist.ts`, `src/hooks/use-data.ts`, `src/hooks/use-action.ts`, `src/components/providers.tsx`, `package.json`, `pnpm-lock.yaml` |
| UI redesign | Claude | `src/app/globals.css`, `src/components/ui/**`, `src/components/layout/**`, `src/components/views/**`, feature components, new pages under `src/app/*`, new pure analytics in `src/lib/analytics/**`, `src/lib/search/**`, `src/stores/overlay-store.ts` |
| Auth, sync, migration UI | Backend session | `src/components/auth/**`, `src/components/migration/**`, `src/components/backup/**`, `src/components/sync/**`, `src/lib/sync/**`, `src/app/{login,signup,forgot-password,reset-password,account}/**`. `AppFrame` (not `layout.tsx`) renders `AppShell` |

The UI only reads data through `@/hooks/use-data` and only writes through `@/lib/db/repos`. It never imports Supabase, Dexie or `lib/cloud` directly. No new npm dependencies are added from the UI side, so `package.json` stays yours.

## 2. Repository audit

### What exists and is reused
- **Stack:** Next 16.4 static export (`output: "export"`, `trailingSlash`, `BASE_PATH`), React 19.3, Tailwind 4.3, Recharts 3, Radix Dialog/Tabs/Slot, Zustand, Sonner, date-fns, Zod. React Query and supabase-js were added by the migration.
- **Routes (14):** Overview, Journal, Import, Nutrition, Activity, Workouts, Body, Progress, Calendar, Reports, Goals, Profile, Settings, Data.
- **Analytics (`lib/analytics`):** pure and unit-tested functions for nutrition, body, activity, workouts, energy, goals, insights and stats. They already follow the rules: null means missing, averages cover logged days only, estimates are labelled. They are reused as-is; new domains get new pure modules.
- **Parser/import engine:** tolerant, deterministic and well tested. The engine stays; only the import UX is redesigned.
- **Tokens:** dark-first and light themes, a lime accent, and a chart palette validated for colour-vision deficiency and contrast. The palette values are kept; the token system around them is extended.
- **Primitives (14):** button, card, badge, dialog/confirm, input/select/textarea/field, segmented, tabs, progress bar, rings, delta, stat, chart tooltip/legend/frame, chart-or-table, empty/skeleton/callout/source badge.
- **Accessibility:** a Chart/Table toggle on every chart, a skip link, focus rings, and status that never relies on colour alone.

### Problems found
1. ~~The build was broken mid-migration (about 60 type errors from Dexie imports).~~ Resolved: the migration is complete and the whole tree typechecks.
2. ~~`app-shell.tsx` queried Dexie directly.~~ Resolved: it now uses `useDayCounts`.
3. **The information architecture is flat.** The sidebar has 14 items with no grouping, and the mobile bar has 4 items plus More with no quick add.
4. **Primitives are missing:** sheet/drawer, tooltip, menu, sortable data table with a mobile card fallback, metric card (target / remaining / % / delta / sample size), sparkline, error state with retry, switch, command palette, quick-add FAB, freshness indicator, confidence badge.
5. **Overview widgets** reorder with up/down buttons only, and only 6 widgets exist.
6. **There are no screens** for hydration, sleep, wellness, supplements, food library, habits, data quality or global search.
7. **localStorage is used only for the theme (pre-paint) and the sidebar state.** It holds no health data, which is acceptable under the brief.

## 3. Backend contract the UI needs (for Yash)

These are requests, not changes made from the UI side. Each UI feature that depends on one ships only when the dependency lands, so no screen is ever built on fake or placeholder data.

### 3a. Hooks (status as of the backend session's handoff)
Delivered by the migration (same exported names, `undefined` = loading):
- `useDayCounts(date)`, used by the header status chips.
- `useSyncStatus` (`@/lib/sync/status`): `{ online, realtime, lastSyncedAt, loadError }`. Retry is `invalidateTables(qc, "all")` (`@/lib/sync/query-client`). Used by the connection pill and the offline/error banner.
- `useAuth()` / `signOut(scope)` (`@/components/auth/auth-provider`), used by the account menu.
- `useUsage()`, used by Settings → Cloud.
- `useAction` returns `{ ok: false, error }` on failure and refetches on edit conflicts.
- `useAllFood` was **removed** (unbounded). Use `useFoodRange(start, end)`.
- `useImports()` no longer carries `rawText`; fetch it with `getImportRawText(id)`.

Still needed for the new modules (not part of the migration brief; Yash's call):
`useHydrationRange`, `useSleepRange`, `useWellnessRange`, `useSupplements`, `useSupplementLogsRange`, `useFoodLibrary`, `useDailyNotesRange`, `useHabits`, `useHabitLogsRange`, `useImportAttempts`.

### 3b. Repositories (`lib/db/repos.ts`)
CRUD for hydration, sleep, wellness, supplements and supplement logs, food library, daily notes, habits and habit logs. Plus `duplicateFoodEntries(ids, toDate)` (copy meal to another date) as one transaction.

### 3c. Schema additions the brief needs

| Feature | Change |
|---|---|
| Data confidence (brief §9) | `food_entries.estimation_method` (`weighed` / `label` / `recipe` / `photo` / `manual` / `unknown`), `confidence` (1–5, nullable), keeping `notes` |
| Additional nutrients (§7) | Nullable `sugar_g`, `added_sugar_g`, `sat_fat_g`, `sodium_mg`, `calcium_mg`, `iron_mg`, `potassium_mg`, `magnesium_mg`, `vitamin_d_mcg`, `b12_mcg` on `food_entries` and `food_library` |
| Correction history (§8) | `food_entry_revisions` (entry id, changed fields, before/after jsonb, at). `original` keeps only the first snapshot today |
| Food library (§19) | `portion`, `source`, `verification_status`, `favourite`, `use_count`, `last_used_at` |
| Sleep (§13) | `deep_min`, `rem_min`, `core_min`, `awake_min`, `resting_hr`, `hrv_ms`, all nullable |
| Hydration (§14) | `beverage` (`water` / `tea` / `coffee` / `milk` / `juice` / `electrolyte` / `other`) |
| Wellness (§15) | `hunger`, `readiness`, `wellness` (1–5) next to the existing energy/mood/stress/soreness |
| Supplements (§16) | Split into `supplements` (name, dosage, schedule, start/end, notes, active) and `supplement_logs` (date, taken, time). The current `supplement_entries` table is log-only |
| Habits (§17) | `habits` (name, schedule, active, sort) + `habit_logs` (date, done) |
| Goals (§17) | `water_ml`, `sleep_min`, `workouts_per_week` on `goal_versions` |
| Body (§12) | `neck_cm` on `body_measurements` |
| Activity energy (§11) | `active_energy_kcal`, `resting_energy_kcal` on `activity_entries` (Move ≠ total) |
| Import failures (§8, §20) | `import_attempts` (raw text hash, error list, at) so failed parses are visible later |
| Settings (§21) | `units` (`metric` / `imperial`), `dashboard_range_days` allowing 90, plus new widget ids |
| Progress photos (§12) | Private Supabase Storage bucket, path `user_id/…`, owner-only RLS (free tier 1 GB) |
| Account deletion (§21) | `delete_my_account()` security-definer RPC (`delete from auth.users where id = auth.uid()`), so no service role is ever needed |
| Day context tags (suggested, §5) | `day_tags` (date, tag, exclude_from_trends) |
| Meal templates (suggested, §5) | `meal_templates` + `meal_template_items` |
| Workout routines (suggested, §5) | `workout_routines` + items |

## 4. Additional essential features (Claude's recommendations)

1. **Command palette (⌘K / Ctrl-K)** combining global search (food, workouts, days), navigation and quick actions in one keyboard-first surface. On mobile it opens from the header search icon.
2. **Undo on delete:** a toast with Undo for 6 seconds instead of a confirm dialog for single-record deletes. This is the fastest correction path on mobile. Bulk deletes still confirm.
3. **Day context tags** (travel, sick, rest day, event), optionally excluded from trend averages. Without them, outlier days silently distort weekly averages and the weight trend.
4. **Meal templates and "repeat meal":** one-tap logging of a usual breakfast. This is the biggest reduction in daily friction after import.
5. **Workout routines, "repeat last session", and a rest timer** in the mobile workout logger.
6. **Weekly check-in:** a guided Sunday review (week report, data gaps to fix, optional note), built only from stored data.
7. **Training-day vs rest-day targets:** goal versions with a day-type variant, common for recomposition. No automatic prescription.
8. **Explicit offline mode:** when offline, show cached screens read-only with a clear banner and disable writes with an explanation. Personal records are never queued in localStorage or IndexedDB, as the brief requires.
9. **Optional nutrition-label lookup** through the free Open Food Facts API to verify packaged foods, only when the user taps it and clearly labelled by source.

## 5. Phases

| # | Phase | Depends on backend? | Status |
|---|---|---|---|
| 1 | Repository audit | No | Done (this document) |
| 2 | Design system: tokens (type scale, spacing, motion, elevation, z-index, chart), new primitives (MetricCard, Sparkline, DataTable, Sheet, Tooltip, Menu, Switch, ErrorState, Freshness, ConfidenceBadge, Kbd, SectionHeader, skeletons) | No | **Done**: unit-tested (`primitives.test.tsx`, `metric.test.ts`, `provenance.test.ts`) |
| 3 | App shell: grouped sidebar (Main / Personal), collapsible; mobile bottom nav with quick-add FAB sheet and More sheet; command palette (⌘K, `/`, `[` `]` `t`); account menu with sign-out; sync status | No (delivered by the migration) | **Done in code**: palette search unit-tested (`palette.test.ts`); not yet visually verified |
| 4 | Core page redesign: Overview, Nutrition, Journal (+ import flow), Training, Activity, Body, Reports, Calendar, using existing hooks and analytics | No (existing hooks) | Next |
| 5 | New modules: Hydration, Sleep, Wellness, Supplements, Habits, Food Library, Data Quality | **Yes** (3a–3c) | Pure analytics and tests first; screens when data lands |
| 6 | Responsive and accessibility pass at 375 / 390 / 430 / 768 / 1024 / 1280 / 1440 / 1920 | Needs a running build | |
| 7 | Regression: unit, e2e, screenshots, overflow, console errors | Needs a running build | |

Route URLs stay stable (bookmarks, PWA start URL and the service worker precache). Only labels change: Workouts → Training, Progress → Insights, Calendar → History & Calendar, Goals → Goals & Habits.

## 6. Information architecture

**Main:** Overview · Nutrition · Food Journal · Training · Activity · Body · Sleep & Recovery · Hydration · Insights & Reports · History & Calendar
**Personal:** Goals & Habits · Wellness Journal · Supplements · Food Library · Profile & Settings · Data Management (+ Data Quality, Import)

**Mobile bottom bar:** Overview · Journal · **＋ Quick add** · Training · More
**Quick-add sheet:** Food · Import report · Water · Weight · Workout · Activity · Sleep · Wellness (each item appears only once its module is backed by data)
