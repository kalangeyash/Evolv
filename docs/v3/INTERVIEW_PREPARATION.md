# EVOLV V3: Interview preparation

## 30-second pitch

> EVOLV is a private fitness and nutrition platform I built and extended to V3. It's a Next.js static app on GitHub Pages with Supabase Postgres, Row Level Security on every table, and a native iPhone app that runs the same TypeScript domain core through JavaScriptCore. In V3 I added explainable intelligence with no AI API: a natural-language meal parser, a constraint-based meal optimizer, robust weight-trend and adaptive maintenance estimation, a double-progression training engine, a personal-baseline recovery indicator, statistically corrected pattern discovery, a what-if simulator and a deterministic question-answering assistant. Everything is test-driven: 385 unit tests, 253 database integration tests and 232 end-to-end runs across 8 browser and device profiles.

## Resume bullets

- Extended a production Next.js + Supabase fitness platform (web plus a native iOS app sharing one TypeScript core) with 10 new owner-isolated Postgres tables. Used RLS, composite foreign keys, and append-only and immutable-history triggers; the migration was additive with zero breaking changes.
- Fixed 12 data-accuracy defects test-first (19 failing reproductions before the fixes). Among them: floating-point boundary errors, historical targets judged against current ones, missing values counted as zero, and import races, fixed with deterministic v5 UUIDs.
- Built zero-cost, explainable analytics with no AI APIs:
  - Theil–Sen trends with confidence intervals
  - energy-balance maintenance estimation with evidence thresholds
  - a bounded-search meal optimizer with an LP infeasibility bound
  - Spearman/Pearson pattern discovery with Benjamini–Hochberg correction
  - a 14-intent allowlisted query parser
- Cut 10-year-dataset analytics from 8.1 s to 121 ms (yearly review) and from 4.0 s to 126 ms (insight engine) by removing quadratic hot spots, measured with a seeded synthetic benchmark.
- Added account-partitioned offline saving: an IndexedDB outbox with FIFO idempotent replay, user-resolved optimistic-concurrency conflicts, and cleanup on sign-out.

## Likely questions and strong answers

**"Why not just use an LLM?"**
- Cost and privacy. Health data never leaves the user's device or their own database, and there's no per-request bill.
- Correctness. Every number must come from the user's records, and a deterministic parser over 14 intents is exact on that closed set.
- I evaluated WebLLM and Transformers.js. They are GB-scale downloads for phones and would only improve phrasing.

**"How do you know the maintenance estimate is right?"**
- It's `mean intake on complete days − Theil–Sen slope × 7700`.
- Tests use synthetic data where the true maintenance is known.
- It requires 14+ days, 10+ complete days, 50% coverage and 6+ weigh-ins, and otherwise it says which rule failed.
- It reports a range from the slope's CI, and it never changes targets without confirmation.

**"Why Theil–Sen over linear regression?"**
- It has a breakdown point of about 29% and needs no parameters, so one mistyped weigh-in can't flip the trend.
- It's O(n²), which is fine for at most about 400 points.
- The CI comes from Kendall's tau distribution.

**"How do you stop the pattern engine finding nonsense?"**
- The hypotheses are declared up front. It doesn't mine every pair of variables.
- It needs at least 14 pairs to report anything, and "reliable" requires n ≥ 30, |ρ| ≥ 0.3, Pearson and Spearman agreeing in sign, and q < 0.1 after BH across all hypotheses.
- Every finding says "association, not causation" and lists alternative explanations.

**"How does offline sync avoid duplicates and lost updates?"**
- Each batch keeps its request id, and the server stores applied ids, so a replay returns the first result.
- Inserts use client ids. Updates carry `expect_updated_at`, so a stale write raises EV409 and the user chooses which version to keep.
- The queue is FIFO and stops at the first failure.
- Entries are tagged with the user id and purged before sign-out.
- Limitation: the server forgets request ids after 2 days, but id-based inserts and version checks still prevent double application.

**"How is one user's data protected from another's?"**
- RLS policies on every table, and `user_id` is set by a trigger from `auth.uid()`.
- Composite FKs mean a child row can't point at another user's parent.
- Writes go through a security-invoker function with a table allowlist.
- 16 cloud tests attack this with two synthetic accounts.
- The CSP `connect-src` restricts the page to its own Supabase origin.

**"What was the hardest bug?"**
- The theme e2e test failing intermittently. It looked like flakiness, but it was a real race: the reload happened before the cloud save.
- Another: Firefox CSP violations from Zod's JIT probe (`new Function`). The fix was Zod's jitless mode, and only Firefox surfaced it.

**"What would you do next?"**
- Barcode scanning and label OCR (on-device Vision on iOS).
- Native V3 screens on iPhone, reusing the shared core.
- Paginating old history.
- Playwright in CI.
- Local-only progress photos.
- Verification on a physical device.

## System design talking points

- **Static hosting plus a backend-as-a-service.** No servers to run. Business rules are enforced in Postgres (RLS, triggers, check constraints), not in a backend that could be bypassed.
- **Shared core across platforms.** One TypeScript domain layer is bundled into JavaScriptCore for iOS. A `--check` mode in CI fails when the bundle goes stale.
- **Store choices, derive facts.** Recomputable analytics are never persisted, so corrections show up everywhere immediately.
- **Complexity budget.** Every algorithm documents its time and space cost (ALGORITHMS.md), and the perf suite shows all of them under 130 ms on 10 years of data.
