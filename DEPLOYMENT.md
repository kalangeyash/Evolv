# Deployment (GitHub Pages + Supabase Free Plan)

EVOLV is a static site on GitHub Pages that talks directly to a Supabase project (PostgreSQL, Auth, Realtime). There is no server of our own and nothing to pay for.

```
Next.js static export (GitHub Pages)
        │  supabase-js, publishable key only
        ▼
Supabase Auth ── Row Level Security ── PostgreSQL
```

**Live:** https://kalangeyash.github.io/Evolv/ (deployed from `main`).

## 1. Supabase project (one time)

1. Create a project at supabase.com on the **Free Plan**, in a nearby region. Keep the database password somewhere safe; the app never needs it.
2. Apply the schema from this repository. Either:
   - **CLI:** `pnpm exec supabase db push --db-url "postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres"` (URL-encode the password: `@` → `%40`); or
   - **GitHub Actions:** add the secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF` and `SUPABASE_DB_PASSWORD`, then run **Actions → Apply database migrations to Supabase (manual)**, first as a dry run.
3. **Authentication → URL Configuration:**
   - Site URL: `https://kalangeyash.github.io/Evolv/`
   - Redirect URLs: `https://kalangeyash.github.io/Evolv/**` and, for local development, `http://localhost:3000/**`
4. **Authentication → Sign In / Providers → Email:** keep "Confirm email" on. The built-in email service is rate-limited (a few emails per hour) and fine for a personal app; configure your own SMTP if you need more.
5. **Single-owner mode** (after creating your account in EVOLV): turn **off** "Allow new users to sign up", and set the repository variable `NEXT_PUBLIC_EVOLV_ALLOW_SIGNUP` to `false` so the registration page is hidden. The Supabase setting is what enforces it.
6. **Project Settings → API Keys:** copy the **Project URL** and the **publishable key** (`sb_publishable_…`).

> **Never** put the secret key (`sb_secret_…`) or the legacy `service_role` key in the app or in a `NEXT_PUBLIC_` variable. They bypass Row Level Security. The build (`scripts/check-env.mjs`) and the client (`assertPublicKey`) both refuse them.

## 2. GitHub repository (one time)

- **Settings → Pages → Source:** GitHub Actions. On the free plan the repository must be public; only code is published, never data.
- **Settings → Secrets and variables → Actions → Secrets:**
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY` for a legacy anon key)

  These values are public by design (they end up in the browser bundle, and RLS protects the data), but keeping them in secrets means they are never committed.
- **Variables (optional):** `NEXT_PUBLIC_EVOLV_ALLOW_SIGNUP` = `false` for single-owner mode.

Local environment variables are **not** available in GitHub Actions; the workflow reads only these secrets and variables. A build without them fails with a clear message instead of deploying a site that cannot reach its database.

## 3. Deploying

`.github/workflows/deploy.yml` runs on every push and pull request to `main`:

1. **checks:** typecheck, lint, unit tests.
2. **cloud-tests:** starts a throwaway Supabase stack in Docker on the runner and runs the RLS, CRUD, transaction, migration, backup and sync tests against it. It never touches the production project.
3. **build:** `pnpm build` with `BASE_PATH=/<repo>` and the secrets above.
4. **deploy:** publishes `out/` to Pages (pushes to `main` only).

Development happens on `development`; merging a PR into `main` deploys.

### How the subpath works

`BASE_PATH=/<repo>` drives `basePath`/`assetPrefix`, the manifest, the service worker (`/<repo>/sw.js`, scope `/<repo>/`) and internal links. `trailingSlash: true` emits `route/index.html`, so refreshing any page works without rewrites. Auth emails redirect to `<origin><BASE_PATH>/login/` and `/reset-password/`, so those must be allowed in step 1.3.

## 4. Local development

```bash
pnpm install
pnpm db:start                 # local Supabase in Docker (Postgres, Auth, REST, Realtime)
cp .env.example .env.local    # paste API_URL and PUBLISHABLE_KEY from `pnpm exec supabase status`
pnpm dev                      # http://localhost:3000
```

`pnpm db:reset` re-applies all migrations to the local database. Local auth emails are captured by Mailpit at http://127.0.0.1:54324.

## 5. Security notes

- HTTPS is enforced by GitHub Pages and Supabase.
- A Content-Security-Policy `<meta>` tag limits network access to the site itself and the configured Supabase project (`src/lib/security/csp.ts`). GitHub Pages cannot send headers, so `frame-ancestors` cannot be set.
- The service worker caches only this site's static files. It never handles Supabase requests (a different origin), and skips anything with credentials or an API path.
- There are no analytics, trackers or third-party scripts.
- Auth rate limits are Supabase's built-in limits. The app disables buttons while a request runs and never reveals whether an email has an account.
- Error messages shown to users never contain record contents; production builds do not log data.

## 6. Free Plan: what to expect

| Limit | Impact on EVOLV |
|---|---|
| 500 MB database | Years of daily logging is a few MB. Settings → Cloud database shows the current size. |
| Project paused after ~7 days without activity | Opening EVOLV counts as activity. A paused project shows a load error; restore it from the Supabase dashboard (data is kept). |
| No restorable backups | Download a JSON backup regularly (Data Management). EVOLV reminds you. |
| Auth emails rate-limited | Enough for one owner; use custom SMTP for more. |
| Realtime connections and messages capped | EVOLV uses one channel per open tab and one tiny message per save. |

No paid add-ons are configured. Check the current limits at supabase.com/pricing.

## 7. Moving existing (v1) data

v1 kept data in each browser's IndexedDB **for that site address**. To move it, open the deployed site (`https://kalangeyash.github.io/Evolv/`) **in the same browser** you used before, and sign in.
- On a new account, choose **Move my data from this browser**.
- On an existing account, use **Data Management → Data from before the cloud update**.

Repeat on each device that has data; records are merged, never duplicated. The old copy is deleted only after the migration verifies and you confirm. See ARCHITECTURE.md for how it works.
