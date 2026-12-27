# V3 implementation plan

## Guiding decisions

1. **The domain layer comes first, and it is pure.** Every V3 capability starts as framework-free TypeScript in `src/lib/<domain>/`, with unit tests that use independently computed expectations. UI and persistence are built on top. The same modules run in the browser and, through `evolv-core.js`, in the iOS app, so there is one implementation of each calculation.
2. **No paid inference, no mandatory network.** Intelligence is deterministic: statistics, rules, bounded search. Optional local models are documented extension points and are never required (COST_ANALYSIS.md).
3. **No fabricated numbers.** The bundled food reference contains only values transcribed with a citable source (USDA FoodData Central, public domain). Indian composite dishes enter the database through the user's own recipes, labels and history. They are never typed in from memory. See NUTRITION_ENGINE.md.
4. **The database grows additively.** One new migration adds tables and nullable columns. Nothing is dropped or renamed, so the live V2 site keeps working while it is applied. Derived values are not stored.
5. **Offline is opt-in and account-partitioned.** V2's "no health data on the device" stays the default. V3 adds an IndexedDB outbox and cache keyed by user id, wiped on sign-out and on an account change (OFFLINE_SYNC.md).
6. **Commits are focused** and each one keeps `typecheck`, `lint`, `test` and `build:ios-core --check` green.

## Module map

| Domain | Module | Phase |
|---|---|---|
| Shared numerics | `src/lib/analytics/goals.ts` (comparison), `src/lib/stats/` (robust stats, correlation, smoothing) | 1, 4, 8 |
| Profile and goals | `src/lib/profile/` (fitness profile model, validation, goal lifecycle) | 2 |
| Nutrition | `src/lib/nutrition/` (food model, reference foods, fuzzy search, aliases, portions, recipe math, natural-language meal parser, meal optimizer) | 3 |
| Energy and body | `src/lib/body/` (EWMA trend, Theil–Sen, adaptive maintenance, plateau, forecast) | 4 |
| Training | `src/lib/training/` (exercise library, planner, live-session reducer, progressive overload, training analytics) | 5 |
| Recovery | `src/lib/recovery/` (personal baselines, recovery indicator, sleep intelligence) | 6 |
| Intelligence | `src/lib/intelligence/` (insight model, rule registry, dedupe, prioritisation, feedback) | 7 |
| Patterns | `src/lib/patterns/` (pair builder, Pearson, Spearman, Fisher CI, Benjamini–Hochberg) | 8 |
| Simulator | `src/lib/simulator/` (scenario model, projection with uncertainty) | 9 |
| Assistant | `src/lib/assistant/` (tokeniser, intents, entities, date ranges, allowlisted query plans, answer templates) | 10 |
| Coach | `src/lib/coach/` (today, morning / evening, weekly / monthly / yearly review) | 11 |
| Habits | `src/lib/habits/` (schedules, streaks with rest days, challenges, step calculator) | 12 |
| Offline | `src/lib/offline/` (account-partitioned IndexedDB outbox and cache) | 13 |
| Persistence | `supabase/migrations/20261226000000_v3_platform.sql`, `src/lib/cloud/tables.ts`, `src/lib/db/repos-v3.ts`, `src/hooks/use-v3.ts` | 2–16 |
| UI | `src/components/views/*` (new views), `src/components/layout/nav.ts` | 2–14 |

## Phases and acceptance criteria

| Phase | Acceptance criteria |
|---|---|
| 0 Audit | Audit, inventory, plan, baseline and progress documents exist; reproduction tests written |
| 1 Bugs | Each confirmed bug has a failing-then-passing regression test; full suite green; iOS bundle regenerated |
| 2 Profile | Profile captures every listed field (validated, units, timezone); multiple fitness goals with start / pause / complete / revise and preserved history; no personal defaults |
| 3 Nutrition | Reference foods with sources; user foods; aliases (English / Hindi / Marathi transliterations); portion units with sources and uncertainty; fuzzy search with typo tolerance; recipe builder with raw / cooked yield and versioning that never alters past meals; NL parser with confidence, ambiguities and a review step; optimizer that returns only feasible combinations and explains infeasibility |
| 4 Energy | BMR, formula / user / observed maintenance; EWMA and Theil–Sen trends; adaptive maintenance with an uncertainty range, minimum evidence and explicit confirmation; plateau detection that separates "insufficient data" from "stable"; forecasts as ranges |
| 5 Training | Exercise library with guidance; deterministic planner (PPL, Upper / Lower, Full body, …) by days / equipment / experience; live workout reducer (pause, resume, rest timer, sets with RPE / RIR, substitution, auto-save, crash recovery); double progression engine respecting increments, misses, discomfort and RPE |
| 6 Recovery | Baselines from personal history (median, MAD); recovery indicator with inputs, missing inputs and confidence; never called a medical score |
| 7 Intelligence | Typed insights with every required field; dedupe; priority; dismiss / snooze / helpful / irrelevant feedback persisted |
| 8 Patterns | Lagged pairs, Pearson and Spearman, Fisher CI, minimum n, Benjamini–Hochberg; "exploratory" vs "reliable"; no finding without evidence |
| 9 Simulator | Scenario vs current, projected ranges, assumptions; never writes real records |
| 10 Assistant | At least the 15 example questions answered from the domain layer; clarification and "what I can answer" |
| 11 Coach | Today / morning / evening / weekly / monthly / yearly from templates, with evidence |
| 12 Habits | Habits with flexible schedules and rest days; challenges; step calculator |
| 13 Offline | Outbox with idempotent replay, conflict surfacing, account partitioning, user retention controls |
| 14 UI | Navigation regrouped around the 13 areas; mobile progressive disclosure; new screens accessible |
| 15 Reports | Range reports, CSV / JSON, backup format 3 with restore preview, compatible with v1 and v2 files |
| 16–20 | Architecture, security, performance, regression and documentation reviews, recorded in their docs |

Detailed per-requirement tracking: [PROGRESS.md](PROGRESS.md).

**Status:** phases 0–20 executed. For each item's status, see PROGRESS.md; for what was deferred, see FINAL_AUDIT.md §V.
