# EVOLV V3: Deployment

The V2 setup is unchanged: GitHub Pages for the static site, and the Supabase Free plan for the database and auth. The one-time setup is in the root [DEPLOYMENT.md](../../DEPLOYMENT.md). This page covers releasing V3.

**Nothing has been deployed or migrated in production as part of this work.** V3 is on `feature/v3-platform-evolution`, proposed for merging into `development`.

## Releasing V3

1. **Review the branch.** Check the commits listed in FINAL_AUDIT.md and the migration `supabase/migrations/20261226000000_v3_platform.sql`, which is additive only.
2. **Take a backup** of the production account from Data Management → Download backup (JSON). The Supabase Free plan has no point-in-time recovery.
3. **Merge the V3 pull request into `development`, then open `development` → `main`.** On each pull request, CI runs typecheck, lint, unit tests, the iOS core check, the cloud tests on a fresh throwaway Supabase stack (which applies every migration from scratch), and the build. The `migrations-preview` job prints which migrations the merge will apply (`supabase db push --dry-run`).
4. **Run e2e locally** before merging, because CI does not run it. See TESTING.md.
5. **Merge into `main`.** `deploy.yml`:
   - builds the site
   - applies the new migration to production (job `migrate`, environment `production-database`; already-applied migrations are skipped)
   - deploys to Pages only if the migration succeeded

   The migration runs before the site that needs it goes live.
6. **Check** the result:
   - The deploy log shows `20261226000000` applied.
   - Settings shows schema v3. This is the app's own version, not a database query.
   - Today, Foods, Trainer and Insights load without errors.

### Rolling back

- **Website:** re-run the deploy workflow for the previous commit. V2 code is expected to work against the V3 schema: new columns have defaults or are nullable, `evolv_apply` keeps its signature, and V2 never touches the new tables. This has been checked by reading the code, not by running the V2 build against V3.
- **Database:** the migration has no down script. To remove V3 tables, write a reviewed migration; do not drop tables by hand. Data in the V3 tables would be lost, so export first.

## Build-time settings

| Variable | Where | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Repository secrets | Public values, protected by RLS. `check-env.mjs` rejects secret or service-role keys. |
| `BASE_PATH` | Workflow | `/<repo>` for project pages |
| `NEXT_PUBLIC_EVOLV_ALLOW_SIGNUP` | Repository variable | Set to `false` after creating accounts. Also turn off sign-up in Supabase Auth. |

V3 needs **no new variable, service or key**.

## iPhone app

There are no V3 changes to the app's features. Rebuild only to pick up the refreshed `evolv-core.js` (BUG-011 placeholder targets and the shared V3 domain code). Building it needs Xcode, which was not available in this environment. See `ios/README.md`.
