# V3 handoff

**Branch:** `feature/v3-platform-evolution`, pushed with a pull request into `development`. Production has not been migrated or deployed.

**Last completed phase:** Phase 20 (documentation and final audit). Phases 0–19 are implemented, apart from the items listed under "Remaining" below.

**Do not stage** `ios/EVOLVSync.xcodeproj/project.pbxproj` or `ios/EVOLVSync.xcodeproj/xcshareddata/xcschemes/EVOLVSync.xcscheme`. They hold the owner's own uncommitted Xcode edits, which predate V3.

## Before you continue

Read [PROGRESS.md](PROGRESS.md) for the status of each item, [FINAL_AUDIT.md](FINAL_AUDIT.md) for the evidence, and [TESTING.md](TESTING.md) for how to run everything.

## Commands

```sh
pnpm typecheck && pnpm lint && pnpm test            # unit
pnpm db:start && pnpm test:cloud                    # cloud (Docker)
eval "$(pnpm exec supabase status -o env | grep -E '^(API_URL|PUBLISHABLE_KEY)=')"
NEXT_PUBLIC_SUPABASE_URL=$API_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$PUBLISHABLE_KEY BASE_PATH=/Evolv pnpm build
pnpm test:e2e                                       # 8 projects, about 8 min
pnpm perf                                           # synthetic 30 d to 10 y
pnpm build:ios-core                                 # after changing anything core.ts imports (tx.ts, tables.ts, repos.ts…)
pnpm build:ios-core --check && (cd ios/EVOLVSyncKit && swift run evolv-sync-checks)
```

Do **not** run `pnpm db:reset` on a local stack that holds data you want to keep.

## Important decisions

- Everything is deterministic and local. No AI API or model is used (COST_ANALYSIS.md).
- The V3 schema is additive. Goal revisions are append-only and recipe versions immutable, both enforced by triggers that the restore path bypasses explicitly.
- Derived values are recomputed, not stored. Only user choices are persisted.
- Offline saving is opt-in and account-partitioned. `clearLocalAccountData` runs **before** sign-out.
- Calorie targets change only through a confirmation dialog.
- No food values are invented. Dishes missing from USDA become recipes or labels.
- Zod runs in jitless mode (`z.config({ jitless: true })` in `backup.ts`) so the CSP needs no `unsafe-eval`.

## Remaining (priority order)

1. **Release:** review and merge the V3 pull request into `development`, then `development` → `main`. CI applies the migration before deploying (DEPLOYMENT.md).
2. **Physical iPhone verification** of the iPhone app with the rebuilt core (Xcode is required).
3. **P3-09:** barcode scanning and nutrition-label OCR.
4. **P4-06:** local-only progress photos (IndexedDB or OPFS, never uploaded, with explicit delete and export).
5. **P21-01:** native V3 screens on iOS, using the shared core.
6. **V3 report types** (training, sleep, transformation) on the Reports screen.
7. **UI gaps:** custom measurement names, a custom date range on the trend card, explicit favourite foods, and the "meal timing vs logging" pattern.
8. **CI:** add Playwright e2e.
9. **Paginate** old history for very long accounts (egress).

## Exact next step

Review the CI run on the V3 pull request into `development`. When `development` → `main` is opened, read the `migrations-preview` output; it should list only `20261226000000_v3_platform.sql`.
