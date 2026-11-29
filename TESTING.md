# Testing

| Suite | Command | What it covers |
|---|---|---|
| Unit | `pnpm test` | Parser, normalisation, validation, fingerprints (including weigh-in header layouts); nutrition, body, activity, workout, energy, insight and metric analytics; search; UI primitives. jsdom, no network. |
| Cloud integration | `pnpm db:start` once, then `pnpm test:cloud` | Runs against a **real Supabase stack** (Postgres 17, Auth, PostgREST, Realtime in Docker). No mocks. Covered in the table below. |
| End-to-end | build against the local stack (below), then `pnpm test:e2e` | **Production static export** under `/Evolv` on desktop Chrome, Pixel 7, desktop Safari (WebKit) and iPhone 14 (WebKit). Each test signs in as a new user. |
| Types / lint | `pnpm typecheck`, `pnpm lint` | `tsc --noEmit`; ESLint (Next.js core-web-vitals + TypeScript) |

What the cloud integration suite covers:

| File | Covers |
|---|---|
| `security.cloud.test.ts` | RLS on all 19 tables, with two real accounts and an anonymous client. B cannot read, update, delete, forge ownership of, or overwrite A's rows. A cannot give rows away. Anonymous users cannot read, write or call functions. Cross-account foreign keys are blocked. Idempotency keys are per user. Secret keys are rejected. |
| `persist.cloud.test.ts` | Account bootstrap (no duplicates when two devices race), Gemini import new/merge/replace, duplicate detection, reported-totals override, transaction rollback, deletion, correction snapshots, stale-edit conflicts |
| `migration.cloud.test.ts` | A real v1 Dexie database (fake-indexeddb) is migrated and checked for ids, timestamps, raw reports, corrections, goal history, workouts and exact numerics. Also covers: failure midway then retry with no duplicates, idempotent re-runs, newer edits on another device kept, merging into a fresh account, untouched defaults never winning, days already imported not duplicated, a second account, and rejected values. |
| `backup.cloud.test.ts` | Exact round trip, double restore without duplicates, restore into another account with new ids, v1 backup files, validation, all-or-nothing restore, CSV |
| `sync.cloud.test.ts` | Two separately signed-in devices: an import on one appears on the other with the same totals; edits propagate; Realtime reports the changed tables (and carries no health data); other accounts receive nothing; stale edits are rejected; retried requests apply once |

To run the cloud tests against a dedicated Supabase **test** project instead of Docker, set `SUPABASE_TEST_URL`, `SUPABASE_TEST_PUBLISHABLE_KEY` and `SUPABASE_TEST_SERVICE_KEY`. Never point them at production: the tests create and delete users.

### End-to-end against the local stack

```bash
eval "$(pnpm exec supabase status -o env | grep -E '^(API_URL|PUBLISHABLE_KEY)=')"
NEXT_PUBLIC_SUPABASE_URL=$API_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$PUBLISHABLE_KEY BASE_PATH=/Evolv pnpm build
pnpm test:e2e
```

The e2e suite covers:
- every page renders without console errors and survives a refresh;
- sign-in redirect and `?next=` return;
- wrong-password message;
- session survives a reload; sign-out ends it;
- **two browser contexts on the same account see the same imported data**;
- paste → preview → import → reload, duplicate detection and merge;
- manual food entry and weight logging;
- invalid-report blocking;
- the offline screen and automatic recovery;
- chart table views;
- theme persistence;
- no horizontal overflow on mobile.

## Results at the last run (2026-11-29, v2.0.0)

- `pnpm test`: **125 passed, 8 skipped** (the real-report suite, pending its private fixture)
- `pnpm test:cloud`: **162 passed, 1 skipped**
- `pnpm test:e2e`: **44 passed, 4 skipped by design** (offline on the desktop profiles only; overflow on the mobile profiles only)
- Typecheck, lint and production build: clean
- CI (`deploy.yml`) repeats unit and cloud tests on every PR and push to `main` before deploying.

### Real report validation

Save the actual report as `src/test/fixtures/private/report-2026-11-25.md` (git-ignored) and run `pnpm test` (parsing) and `pnpm test:cloud` (persistence).

## Fixtures

- `src/test/fixtures/report-2026-11-25.md`: a representative Gemini-style markdown report.
- `report-plain.txt`, `report-table.md`: alternative layouts.
- `src/test/legacy-v1.ts`: the exact v1 Dexie schema and a realistic v1 dataset (replaced imports, corrections, a dangling import reference, workouts with sets), used by the migration tests.
- `src/test/sample-records.ts`: one valid record per cloud table, used by the RLS tests.

## Not covered by automated tests

- **The production Supabase project.** RLS and sync are verified against the same migrations in a local stack and in CI. On the live project, the schema, RLS on all 21 tables, the absence of anon grants and the API refusing anonymous access were checked directly after deployment. Login, logout, refresh and password recovery on the deployed site still need a manual pass, because email delivery cannot be automated here.
- A real iPhone or iPad (WebKit emulation only); print/PDF layout of Reports.
