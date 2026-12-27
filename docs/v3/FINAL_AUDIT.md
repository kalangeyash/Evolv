# EVOLV V3: Final audit and delivery report

Branch: `feature/v3-platform-evolution`, based on V2 `3388480`, proposed for merging into `development`. Date: 26 Dec 2026. Environment: macOS 27.2 arm64, Node 23.9, pnpm 10.13, Docker with Supabase CLI 3.4 (local stack), Swift 6.4 Command Line Tools. Xcode, the iOS Simulator and physical devices were not available.

## A. Executive summary

V3 turns EVOLV from a nutrition and activity journal into an explainable personal fitness platform. It adds:

- nutrition intelligence
- adaptive body analytics
- a full gym trainer
- a recovery indicator
- an insight engine with feedback
- statistically controlled pattern discovery
- a what-if simulator
- a deterministic question-answering assistant
- a daily coach and period reviews
- habits and challenges
- opt-in offline saving
- account deletion

All of it is built **without any AI API, model or paid service**. 12 data-accuracy defects were fixed test-first, and one more area was investigated and found to be correct. The schema change is additive (10 tables), and V2 data and backups remain valid.

- Unit, cloud and e2e suites all pass (section O).
- Performance on 10 years of synthetic data stays under 130 ms per engine.
- Production has **not** been migrated or deployed.
- The iPhone app was not run on a device.

## B. Initial findings

From REPOSITORY_AUDIT.md (baseline `3388480`):

- V2 was solid: RLS on every table, idempotent batched writes, Apple Health with provenance, and 187 unit tests.
- **Gaps:** numerical defects in goal comparison, historical targets, partial days, session counting and timezones; an import race; personal defaults leaking into new accounts.
- **Missing capabilities:** most of the V3 scope (FEATURE_INVENTORY.md, V2 column).

## C–E. Bugs found and fixed

| ID | Sev. | Root cause | Fix | Regression test | Status |
|---|---|---|---|---|---|
| BUG-001 | High | Ratio floats; two implementations of one rule | `compareToTarget` with a 1e-9 relative epsilon | `v3-regressions.test.ts` | Fixed, unit |
| BUG-002 | High | History judged against today's target | Target effective on each date | same | Fixed, unit |
| BUG-003 | High | Missing nutrients averaged as 0 | Complete-day policy with coverage | same | Fixed, unit |
| BUG-004 | Med | Two completeness policies for reported totals | One policy | same | Fixed, unit |
| BUG-005 | Med | Counted exercise blocks, not sessions | Distinct session ids | same | Fixed, unit |
| BUG-006 | Med | Same-day sessions merged | Per-session progression plus optional daily view | same | Fixed, unit |
| BUG-007 | Med | Future records in insights | `clipToToday` | same | Fixed, unit |
| BUG-008 | Med | Random ids allowed duplicate concurrent imports | Deterministic v5 ids | `import-ids.test.ts`, `persist.cloud.test.ts` race | Fixed, unit + cloud |
| BUG-009 | Med | Browser timezone used for "today" | Profile timezone (`todayISO(tz)`) | `dates.test.ts` | Fixed, unit |
| BUG-010 | Low | (Investigated sync and isolation) | No defect | `sync.cloud.test.ts`, `security.cloud.test.ts` | Verified, cloud |
| BUG-011 | Med | Owner's height and targets seeded into every account | Neutral placeholder | `core.bundle.test.ts`, Swift `CoreChecks` | Fixed, unit + Swift |
| BUG-012 | Low | JSON sleep instants only for Asia/Kolkata | Timezone-aware conversion | `json.test.ts` | Fixed, unit |
| BUG-013 | Low | Insight evidence cited today's target | With BUG-002 | same | Fixed, unit |

Further defects found during V3 work (each fixed, with a test):

- **CSP:** Zod's JIT probe used `new Function`, which the CSP blocks (Firefox). Fixed by turning on Zod's jitless mode.
- **Service worker:** the cache-first branch had no error handler.
- **Sign-out:** on mobile, sign-out cleanup ran after the redirect.
- **Horizontal overflow at 320 px:** on Goals, Profile, Account and Assistant.
- **Theme:** a reload during the save could revert the choice. The e2e test now waits for the save; a reload within milliseconds of a click can still revert it.
- **Today:** linked to a route that doesn't exist. A unit test now guards all internal links.

## F–G. Feature inventory and new features

See FEATURE_INVENTORY.md (V2 and V3 columns) and PROGRESS.md, which records the status, evidence, commit and limitations for each item.

## H. Architecture changes

See ARCHITECTURE.md. In summary:

- New pure domain modules under `src/lib`: nutrition, body, training, recovery, intelligence, patterns, simulator, assistant, coach, habits, offline, profile and stats.
- New V3 repositories (`db/repos-v3.ts`) on the existing `Tx` and `evolv_apply` path.
- New views and routes for Today, Ask EVOLV, Insights, What if, Recovery, Trainer, Foods and Habits.
- The same core is bundled for iOS.

## I. Database changes

Migration `20261226000000_v3_platform.sql` (DATABASE_DESIGN.md):

- 10 owner-only tables, extended columns, append-only and immutable triggers, `evolv_delete_account`, and a guarded `bump_sync_state`.
- Backup format 3; formats 1 and 2 still restore.

Results:

- **Upgrade path.** Applied to a local database already holding V2 data. `pnpm test:cloud` passes: 7 files, 253 passed, 1 skipped (the skip is a private fixture). This exercises scenario J (a V2 user upgrading).
- **Fresh path.** All 4 migrations applied from scratch on a separate throwaway stack, and the cloud suite passed there too (section O).
- **Production:** not migrated.

## J. Algorithms

See ALGORITHMS.md (25 sections, each covering problem, method, formulas, example, complexity, edge cases, alternatives, limitations and tests).

## K. Web and iOS parity

| | Web | iPhone app |
|---|---|---|
| V2 features (journal, import, analytics, Apple Health sync) | ✅ | ✅ (built in V2; not run on a device in this work) |
| V3 domain logic | ✅ | ✅ in the bundled core (`evolv-core.js`, rebuilt and current) |
| V3 screens | ✅ | ✗ **deferred** (P21-01) |

## L. UI/UX

- **Navigation:** Today, Log, Track, Understand and Personal groups, with progressive disclosure on mobile (Today, Journal, More).
- **Consistent primitives:** cards, segmented controls, a chart frame with an accessible table view, confirmation dialogs for destructive actions, and plain-language errors.
- **No horizontal overflow** on 320, 375 and 390 px phones or the tablet (e2e).
- **Not done:** a manual screen-reader audit (only automated checks: labels, roles, chart tables), and the spec's flat list of 13 sections (grouped instead).

## M. Privacy and security

See PRIVACY_AND_SECURITY.md:

- Account deletion, with an export first.
- Local data cleared before sign-out, and the outbox partitioned by account.
- V3 tables covered by the RLS tests.
- The CSP keeps `connect-src` to self and Supabase and needs no `unsafe-eval`.
- No new runtime dependencies; `pnpm audit --prod` reports no known vulnerabilities.
- No compliance claims.

## N. Performance

See PERFORMANCE.md (median of 5 runs, seeded synthetic data):

| Operation (10 years of data) | Before | After |
|---|---|---|
| Intelligence engine | 3,969 ms | 126 ms |
| Yearly review | 8,068 ms | 121 ms |
| Personal records | 636 ms | 10 ms |
| Weekly sets by muscle | 838 ms | 119 ms |

- **Bundle:** total JS grew from 2,392 KB to 3,071 KB. The largest shared chunk went from 408 KB to 411 KB, and the 87 KB food data loads only on `/foods/`.
- **Not measured:** browser rendering and memory profiles.

## O. Test results (final run on `HEAD`)

| Suite | Result |
|---|---|
| `pnpm typecheck` | Clean |
| `pnpm lint` | 0 errors. 4 warnings, all in `.github/modernize/.runtime/…`, an untracked file created by another tool and not part of EVOLV |
| `pnpm test` | **385 passed, 9 skipped** (30 files: 28 passed, 2 skipped, namely the private-fixture suite and the opt-in perf suite) |
| `pnpm test:cloud` | **253 passed, 1 skipped** (7 files) |
| `pnpm test:e2e` | **223 passed, 9 skipped by design** (232 = 29 tests × 8 projects; the skips are the desktop-only service-worker test and the mobile-only overflow test), 9.7 min |
| `pnpm build:ios-core --check` | Current after `fix/ios-core-bundle`. **Correction:** it was stale in 699d682 and 2842b5d (merged in PR #7), because `repos.ts` changed without a rebuild. iOS CI caught it (`bundle` job). |
| `swift run evolv-sync-checks` | **45/45** |
| Fresh migration apply | A separate throwaway stack (`evolv-v3-fresh`, ports 553xx): all 4 migrations applied to an empty database without error, then the full cloud suite against it gave **253 passed, 1 skipped**. The stack was then removed. |
| `pnpm audit --prod` | No known vulnerabilities |

## P. Technical debt

- The V2 journal analytics still use five nutrients, while the V3 food screens use 18.
- `foods-view.tsx` and `training-view.tsx` are large (several panels per file) and should be split by tab.
- e2e is not in CI.
- There is no input size cap on pasted reports.
- The idempotency window is 2 days (OFFLINE_SYNC.md).

## Q. Physical-device verification still needed

- An Xcode build of the iPhone app with the rebuilt core.
- The HealthKit permission flow and background delivery.
- Real Safari on iOS: PWA install, the offline outbox, and IndexedDB eviction.
- Android Chrome.

## R. Deployment

See DEPLOYMENT.md. In order:

1. Take a backup.
2. Open a pull request; CI runs the cloud tests and the migration preview.
3. Run e2e locally.
4. Merge. CI migrates production and then deploys.

## S. Costs

₹0 a month on the free tiers, within their limits (COST_ANALYSIS.md). The optional Apple Developer Program costs US$99 a year, for distribution only.

## T. Zero mandatory AI API dependencies

**Confirmed.** `package.json` has no AI SDK, and the CSP blocks network access to anything except the Supabase origin. Every V3 feature works with no key of any kind. The Gemini flow remains optional and manual (the user pastes text).

## U. Commits

bde6bdf, 183d910, d2949ed, ea51c55, 1f94eef, 93c550e, 4452e60, e7c2fce, d86e07f, f53dce4, 54f1d7c, 19fd8ff, 3a6c7cd, a59c4ad, 58b58b7, 51ac6b2, 2387f4b, 50f6e2f, 3e313ab, dd4af5d and 699d682, plus the Phase 20 documentation commit. See `git log 3388480..HEAD`.

## V. Incomplete requirements

| Requirement | Status |
|---|---|
| P3-09 Barcode and label OCR | Deferred |
| P4-06 Local-only progress photos | Deferred |
| P6-01 New HealthKit types | Deferred; the existing coverage meets the V3 features |
| P21-01 iOS V3 screens | Deferred |
| V3 report types (training, sleep, transformation) and native PDF | Deferred; V2 print-to-PDF only |
| Explicit favourite foods; custom measurement names in the UI; a custom range on the trend card; the "meal timing vs logging" pattern | Not implemented |
| Push reminders | Not possible on a static site without a push service; only backup reminders exist (shown in the app) |
| Optional local LLM | Evaluated, not adopted |
| Full offline replica | Deferred; opt-in write queue only |

## W. Future opportunities

- On-device OCR with Apple Vision.
- Open Food Facts barcode lookup as an opt-in feature.
- Splitting large views.
- Playwright in CI.
- History pagination.
- Native V3 screens.
- A local-only photo vault.
- Adaptive rest-timer defaults learned from history.

## X. Resume description

See INTERVIEW_PREPARATION.md, which has the pitch and resume bullets.

## Y. Interview preparation

See INTERVIEW_PREPARATION.md and ENGINEERING_LEARNINGS.md.

## Z. Production readiness

**Ready for review, not yet for release.** The branch is internally consistent and verified in local and emulated environments:

- typecheck, lint, unit, cloud and e2e suites
- the Swift checks
- a fresh and an upgrade migration

The steps that remain before release are outside this environment and need the owner's approval:

- push and review
- the CI run on GitHub
- the production migration
- device testing of the iPhone app

Compilation and passing tests alone are not a claim of production readiness.

### Summary by verification level

- **Implemented and verified:** everything marked VERIFIED in PROGRESS.md (unit, cloud, e2e or route level as stated).
- **Implemented, not verified at the user-flow level:** P3-05 (micronutrients beyond the Foods screens), recipe UI (unit and cloud only), the conflict-resolution UI (unit only).
- **Blocked by environment:** an Xcode build, the Simulator, physical iPhone and Android devices, real iOS Safari.
- **Intentionally deferred:** see V.
- **Known issues:** a theme choice can revert if the page reloads within milliseconds of the click (cloud save in flight); there is no input size cap on pasted reports.
