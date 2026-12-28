# EVOLV architecture

## Stack

| Concern | Choice |
|---|---|
| Framework | Next.js 16 (App Router) with `output: "export"`, React 19, TypeScript |
| Styling | Tailwind CSS 4, hand-written shadcn-style components (Radix Dialog/Tabs/Slot), Lucide icons |
| Charts | Recharts 3 |
| Database | Supabase (PostgreSQL 17) with Row Level Security; schema in `supabase/migrations/` |
| Auth | Supabase Auth: email and password, PKCE, sessions persisted by supabase-js |
| Data access | `@supabase/supabase-js`; reads through repositories, cached in memory by TanStack Query |
| Sync | Supabase Realtime on a per-user `sync_state` row, plus revision checks on focus and reconnect |
| UI state | Zustand (selected date, sidebar, connection status; nothing health-related is persisted) |
| Dates | date-fns |
| Validation | Zod (backup files); hand-written validators for forms and imports |
| Tests | Vitest (unit in jsdom; integration against a real Supabase stack), Testing Library; Playwright against the production export with real sign-in |
| Offline | Generated service worker (`scripts/generate-sw.mjs`) + web manifest |

## Folder layout

```
src/
  app/                 Route files only: each page.tsx sets <title> and renders a view
  components/
    views/             One client view per route (overview, import, journal, …)
    ui/                Design-system primitives (button, card, dialog, rings, chart…)
    layout/            App shell, sidebar, mobile nav, date switcher, brand
    food/ activity/ body/ workouts/ import/ charts/   Feature components
    auth/              AuthProvider, AppFrame (route guard → account setup → shell), sign-in pages
    exercise3d/        3D demonstrations: viewer, library, sheet, settings
    sync/              SyncManager (Realtime + revision checks → cache invalidation)
    migration/         One-time IndexedDB → cloud migration wizard
    backup/            Restore-from-file flow
    providers.tsx      Query client, auth, theme, service worker, backup reminder, toasts
  hooks/               Cloud queries (use-data), mutation feedback (use-action), ?date= deep links
  stores/              Zustand UI store
  lib/
    supabase/          The browser client (publishable key only; secret keys refused)
    cloud/             Table specs, domain↔row mapping, paginated reads, Tx (atomic batches), errors
    db/                Domain types, seed data, repositories (all reads/writes of health records)
    account/           "Start fresh" account bootstrap
    migration/         Legacy IndexedDB reader, migration planner, upload and verification
    sync/              Query client, invalidation by table, connection status store
    security/          Content-Security-Policy
    parser/            Report import: text → parse → normalize → validate (pure, no I/O)
    import/            Transactional persistence of a reviewed report
    analytics/         Pure functions: nutrition, body, activity, workouts, energy, insights
    exercise3d/        3D exercise catalog and mapping, file cache, three.js player
    health/            Apple Health: catalog shared with the iOS app, reads, reconciliation, sleep, deep link
    backup/            JSON backup/restore, CSV export, clear-all
    utils/             Dates, formatting, ids, hashing
  test/fixtures/       Sample reports used by unit tests and e2e
supabase/              config + SQL migrations (schema, RLS, functions)
scripts/               Env check, service-worker generator, icon generator, static server
e2e/                   Playwright tests (sign in with a fresh test user per test)
```

## Data flow

1. **Source records** (food entries, activity days, weigh-ins, measurements, workouts) are the only stored facts. Each carries `source` (`import` / `manual` / `profile` / `backup`), timestamps, and for imports an `importId`.
2. **Derived numbers** (day totals, weekly averages, PRs, trends, insights) are computed on read by pure functions in `lib/analytics`. Editing a food entry therefore updates every screen immediately. The single stored aggregate is an optional per-day "use the report's printed totals" override (`dailyNutritionSummaries`), which exists only when you choose it during import.
3. **Targets** are versioned (`goalVersions.effectiveFrom`); analytics look up the version in force on each day, so changing targets never rewrites history.
4. **Writes** go through `lib/db/repos.ts` or `lib/import/persist.ts`. Each builds a `Tx` (insert / upsert / update / delete operations) sent as one `evolv_apply` call. PostgreSQL runs it in one transaction under the caller's RLS, so failures leave nothing half-written. Business rules (validation, corrections, merge/replace) stay in TypeScript, unchanged from v1.
5. **Reads** go through the same layer (`lib/cloud/read.ts`). They are paginated, because Supabase caps a response at 1,000 rows, and filtered by date wherever a screen needs a range. UI components never call Supabase directly.

## Cloud persistence and sync

- **Single source of truth:** the Supabase database. Health records are never written to IndexedDB, localStorage or the service-worker cache. The browser holds them only in TanStack Query's in-memory cache, which is cleared on sign-out or a change of account.
- **Idempotent, retry-safe writes:** ids are generated on the client, `insert` skips existing ids, and each batch carries a `request_id`. If the response is lost and the request is retried, the database returns the first result instead of applying it twice.
- **Conflicts:** edits carry the `updated_at` the user saw. If another device changed the record first, the batch is rejected (`ConflictError`), the latest data is reloaded, and the user reviews and saves again. Nothing is silently overwritten.
- **Freshness** (`components/sync/sync-manager.tsx`):
  - After a save, the touched tables are refetched.
  - Another device's save bumps this account's `sync_state` row. Realtime pushes it, and only the changed tables are refetched.
  - On focus, on reconnect, and every 5 minutes while Realtime is down, one tiny `sync_state` read catches anything missed. Realtime is an optimisation, never a requirement.
- **Offline:**
  - The header shows the connection state.
  - Writes fail fast with "nothing was saved"; forms keep their contents.
  - Data loaded earlier in the session stays visible, read-only.
  - After a reload without a connection, a clear "You are offline" screen explains that data needs a connection, and the app continues when it returns.
- **Cost control (Free Plan):**
  - Queries are cached for 5 minutes and invalidated by table, not refetched on every focus.
  - Day counts and usage are single RPCs.
  - Import history omits raw report text, which is loaded on demand.
  - One Realtime binding per tab.

## Authentication and account setup

`AppFrame` wraps every page:
- Public routes (`/login`, `/signup`, `/forgot-password`, `/reset-password`) render bare.
- Everything else requires a session; signed-out visitors go to `/login/?next=…`.
- A signed-in account without a profile sees the one-time setup: **Move my data from this browser** (when v1 data exists), **Restore from a backup file**, or **Start fresh**.

Route protection is only for experience. Security comes from RLS in the database.

## Legacy migration (IndexedDB → cloud)

1. **Read:** `legacy-indexeddb.ts` reads the v1 database with the raw IndexedDB API. It never creates the database if it is absent, and never writes to it.
2. **Plan:** `plan.ts` maps ids, keeping the UUID part of `food_<uuid>`, with deterministic v5 UUIDs otherwise. It then:
   - rewrites references, and clears references to records missing from the source (counted);
   - matches natural keys (profile, settings, targets per start date, activity per day, exercise names) to existing cloud rows;
   - resolves conflicts by "newest edit wins" (or "this device wins"). Untouched "Start fresh" defaults never beat real data;
   - recognises days whose report is already imported in the account: the old report is kept as `replaced` and its meals are not added twice.
3. **Upload:** `run.ts` writes chunked upserts with original timestamps preserved. It is idempotent, so an interrupted migration can simply be run again.
4. **Verify:** everything is read back and checked per table (present, field-for-field equal), every link, and every day's nutrition totals. A report can be downloaded.
5. **Finish:** the result is recorded in `application_settings.legacy_migration`. The local database is deleted only if verification passed and the user confirms.

## Import pipeline

`parseReport(text)` = `normalizeReport(parseReportStructure(text))`, then `validateReport()`.

- **parse.ts** identifies sections (entries, totals, activity, workouts, energy, notes, uncertainty), entry headers, key/value lines, inline macro runs and markdown tables. Values stay strings.
- **normalize.ts** converts strings to typed values, records approximations (`~`, ranges, `<1`), infers meal categories, detects brands, and emits issues. Missing data stays `null`.
- **validate.ts** sums the included entries, compares them with reported totals (match / rounding / mismatch), and decides whether import is allowed.
- **persist.ts** reads the day's current state, handles duplicates (content hash and fingerprint) and new/merge/replace modes, and writes the result as one atomic batch.

No LLM or network call is involved anywhere.

## Apple Health (EVOLV Sync)

A native iOS companion (`ios/`, Swift + SwiftUI + HealthKit) reads Apple Health and uploads it to the same Supabase project, signed in as the same user. The website cannot read HealthKit. Apple Health data lives in separate `health_*` tables and is reconciled with EVOLV's records on read (`src/lib/health/reconcile.ts`, `sleep.ts`): EVOLV entries win, Apple Health fills gaps and replaces report transcriptions, workouts are matched, dietary data is reference-only. Uploads and the HealthKit anchor they advance commit in one transaction, so an anchor never runs ahead of stored data. The Realtime `sync_state` signal refreshes open pages when the iPhone uploads. Pages: Integrations / Sync Center (`/integrations/`), Sleep & Recovery (`/sleep/`), plus Apple Health on Overview, Activity, Body, Training and Nutrition. Details: [APPLE_HEALTH.md](APPLE_HEALTH.md).

## 3D exercises

Exercises can be watched in interactive 3D on the website, the PWA and the iPhone app (iOS 18+; written guides on iOS 17). `src/lib/exercise3d/` holds the catalog, the file cache and a three.js player that is loaded only when a demonstration opens; `src/components/exercise3d/` the screens; `scripts/3d/` the pipeline that fetches the pinned upstream files into the git-ignored `public/exercise3d/`. Everything is device-local: no table, no new service. Details: [docs/3d-exercises/ARCHITECTURE.md](docs/3d-exercises/ARCHITECTURE.md).

## Key decisions

- **Static export, client-only.** No server of our own and no API routes; it is hosted on GitHub Pages for free and talks to Supabase directly, protected by RLS. Day views use a global selected date (and `?date=` deep links) instead of dynamic routes, which static export cannot pre-render.
- **`cacheComponents` / PPR disabled.** They add nothing without a server and complicate a pure export.
- **`trailingSlash: true`.** Every route becomes `route/index.html`, so refreshing a nested URL on GitHub Pages works.
- **`BASE_PATH` at build time.** The same code serves from `/` or `/<repo>/`; the manifest, service worker scope and asset prefix all follow it.
- **Missing is never zero.** Every analytic treats `null` as "no data". Averages are over logged days only, with counts shown.
- **Estimates are labelled.** 1RM (Epley), maintenance (Mifflin-St Jeor or trend), macro energy shares and energy balance carry confidence labels. Apple Watch Move calories are never used as total expenditure.
- **Chart palette validated.** Series colours were checked for lightness band, colour-vision-deficiency separation and contrast in both themes; status is always paired with an icon and text.
