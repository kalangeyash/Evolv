# EVOLV V3: Performance

Everything EVOLV calculates runs in the browser (or in JavaScriptCore on
iOS), so the costs that matter are client-side CPU time and download size.
All numbers below were **measured** on this branch, on the development Mac
(Node v23.9.0, Vitest + jsdom), with **synthetic data only**.

## How to reproduce

```sh
pnpm perf          # EVOLV_PERF=1 vitest run --project unit src/test/perf.test.ts
```

`src/test/perf.test.ts` builds deterministic synthetic datasets (seeded
PRNG) and reports the median of 5 runs after one warm-up run. Each simulated day has
4 food entries, a step count, a sleep night and recovery readings. There is a
weigh-in every second day and 4 strength sessions a week (5 lifts × 4 sets).
The test is skipped in the normal `pnpm test` run.

| Dataset | Food entries | Workout sets | Weigh-ins |
|---|---|---|---|
| 30 days | 120 | 340 | 15 |
| 1 year | 1,460 | 4,160 | 183 |
| 3 years | 4,380 | 12,520 | 548 |
| 5 years | 7,304 | 20,880 | 913 |
| 10 years | 14,608 | 41,740 | 1,826 |

## Before and after (ms, median of 5)

"Before" is commit 50f6e2f, "after" is the Phase 18 commit. Only the rows
that changed are shown twice.

| Operation | Size | Before | After |
|---|---|---|---|
| Intelligence engine (all rules) | 1 year | 198.1 | 11.8 |
| | 10 years | 3,968.5 | 126.0 |
| Yearly review | 1 year | 404.6 | 66.6 |
| | 10 years | 8,068.2 | 120.9 |
| Personal records (one lift) | 10 years | 636.5 | 9.9 |
| Weekly sets by muscle | 10 years | 837.9 | 119.1 |
| Recovery indicator (one day) | 10 years | 12.9 | 0.16 |
| Today summary | 10 years | 13.0 | 0.39 |

Unchanged (after):

| Operation | 30 d | 1 y | 3 y | 5 y | 10 y |
|---|---|---|---|---|---|
| Daily nutrition series | 0.13 | 0.68 | 1.80 | 3.23 | 5.84 |
| Observed maintenance (28 d) | 0.12 | 0.11 | 0.11 | 0.12 | 0.14 |
| Weight trend, Theil–Sen (90 d) | 0.12 | 0.65 | 0.64 | 0.64 | 0.66 |
| Pattern discovery (6 hypotheses) | 0.70 | 5.59 | 16.4 | 26.8 | 57.2 |
| Assistant: parse + answer | 0.14 | 0.07 | 0.07 | 0.08 | 0.11 |
| Food search (typo, 98 foods) | 1.15 | | | | |
| Meal parser (5 items) | 4.94 | | | | |
| Meal optimizer (450 kcal / 30 g) | 2.54 | | | | |

### What was slow and why

1. **`matchExercise` was called once per workout set.** Each call normalised
   about 200 library names and ran a bounded edit distance against each of them. The
   function depends only on the name and the library is static, so it is now
   memoised in a bounded cache (2,000 names; it is cleared when full). The
   normalised library names are also computed once.
2. **`personalRecords` filtered every set for every session**, which is
   O(sessions × sets). The sets are now grouped by session once, which is O(sets).
3. **`recoveryIndicator` built a map of the whole history on every call.**
   The yearly review calls it 365 times. It now narrows the history to its own
   28-day window first.
4. **The period review matched exercises to sessions with `Array.some`**, which
   is O(exercises × sessions). It now uses a `Set`.

All four are exact rewrites: results are identical, and the existing unit
tests for training, recovery, coach and engine pass unchanged.

### What the app actually loads

The screens never process the whole history at once. `usePersonalData`
reads the last 120 days, or 400 days for Today's yearly review. Even the
10-year column above is therefore an upper bound for in-app work.
Database reads stay bounded by date range (V2 design, see
[ARCHITECTURE.md](ARCHITECTURE.md)).

## Download size (static export)

| | Baseline (3388480, V2) | V3 branch |
|---|---|---|
| Total JS across all routes | 2,392 KB | 3,071 KB |
| Largest shared chunk | 408 KB | 411 KB |
| Precached URLs (service worker) | 193 | 256 |

The added JavaScript is mostly the eight new screens, each in its own route
chunk. The bundled USDA food subset (98 foods, 276 portions) is an 87 KB
chunk that only `/foods/` loads. Shared code grew by 3 KB.

## Not measured (and why)

- **Real devices:** no physical-device timing was taken. Phones are slower
  than this Mac, roughly 3–5× for JavaScript, so treat the table as relative.
- **Database query timing on the hosted Supabase project:** not measured.
  Production was deliberately not touched. Local stack timings are not
  representative of network latency.
- **Rendering and memory profiles:** not measured with browser tooling in
  this pass. The e2e suite checks every screen for horizontal overflow and
  console errors, not for frame rate.

## Remaining opportunities

- Weekly sets by muscle still costs about 120 ms over 10 years, mostly `weekKey`
  date parsing per set. Caching week keys per session date would cut this further.
- Pattern discovery (57 ms over 10 years) could run in a Web Worker if
  windows grow. It currently runs only on the Insights screen.
