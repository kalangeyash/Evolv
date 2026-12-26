# EVOLV V3: Intelligence engine, patterns, simulator, assistant and coach

Everything here is deterministic TypeScript running on data the user has already loaded. No AI service or model is called, and no API key is needed.

```mermaid
flowchart TD
  D[(User records via RLS)] --> PREP[Prepare<br/>clip to today · effective goals · coverage]
  PREP --> F[Features<br/>series · Theil–Sen trends · baselines · PRs]
  F --> RULES[Rules<br/>V2 insights.ts + V3 rules<br/>each returns 0 or 1 insight]
  F --> PAT[Patterns<br/>pre-declared hypotheses · Spearman/Pearson · BH]
  RULES --> CONF[Confidence<br/>sample size · coverage]
  PAT --> CONF
  CONF --> DEDUP[De-duplicate by key]
  DEDUP --> FB[Apply feedback<br/>dismissed · snoozed · irrelevant]
  IF[(insight_feedback)] --> FB
  FB --> PRI[Prioritise<br/>tone weight × confidence]
  PRI --> UI[Insights · Today · Weekly review]
```

## Insight shape (`intelligence/engine.ts` `EngineInsight`)

Each insight has these fields:

- `id`, `key`, `category`, `title`
- `observation`, `evidence[]`, `method`, `sampleSize`, `range`
- `confidence`, `dataQuality`, `interpretation`, `action`, `limitations[]`
- `links[]` to the underlying screens
- `fingerprint` (the key plus the evidence values), `createdAt`

The Insights screen shows all of it. **"How this was calculated"** opens the method, the evidence and the limitations. Links go to the screen holding the records.

## Rules

- **V2 rules,** reused from `analytics/insights.ts`: protein consistency, calorie adherence against the target effective on each date, logging, activity and others.
- **V3 rules:**
  - **logging-quality:** the share of days with complete logs.
  - **weekend-intake:** a Mann–Whitney comparison of weekend and weekday intake.
  - **weight-trend:** Theil–Sen trend and plateau status.
  - **maintenance-estimate:** observed vs configured maintenance. It is only a suggestion; applying it needs confirmation on Goals.
  - **training-consistency:** planned vs completed sessions.
  - **strength-prs:** records set this month.
  - **deload:** the deload signal.
  - **sleep-consistency:** bedtime SD.
  - **recovery:** the indicator band.
  - **pattern findings:** see below.

A rule without enough evidence returns nothing; it never returns a guess. Future-dated records are clipped (BUG-007).

## Feedback

Feedback is stored in `insight_feedback`:

| Action | Effect |
|---|---|
| Dismiss | Hidden until the evidence changes, matched on fingerprint |
| Snooze | Hidden until the chosen date |
| Helpful | Recorded; raises the insight's priority by 1 |
| Irrelevant | Hides that rule (key) for 30 days |

## Pattern discovery (`patterns/`)

- **Hypotheses.** Six pre-declared relationships in `hypotheses.ts`:
  - sleep the night before → training volume
  - protein → next-day training volume
  - steps → weight change over the next 7 days
  - training volume → next-day soreness
  - sleep → that day's steps
  - workouts per week → week-on-week change in e1RM

  Weekend vs weekday intake is a separate group comparison (Mann–Whitney). The spec's "meal timing vs logging consistency" relationship is not implemented yet (FINAL_AUDIT).
- **Statistics.** Pearson and Spearman correlation, a Fisher confidence interval, Mann–Whitney for group comparisons, and the Benjamini–Hochberg correction across all hypotheses tested together.
- **Grading.**

  | Grade | Rule |
  |---|---|
  | insufficient | fewer than 14 pairs; reported as not enough data, never as a finding |
  | exploratory | everything else |
  | reliable | n ≥ 30, \|ρ\| ≥ 0.3, the two correlations agree in sign, and q < 0.1 |

- **Presentation.** Every finding shows:
  - n, the date range and missing days
  - the strength of the association and a scatter chart
  - alternative explanations
  - the line "association in your data, not cause and effect"

## Simulator (`simulator/`, What if screen)

- **Baseline.** Built from real data (`baseline.ts`): maintenance (observed or user-set), average intake on complete days, average steps, sessions per week and current weight. Each value has its source and coverage.
- **Scenario inputs.** Intake, steps, sessions per week, session minutes, adherence, horizon, maintenance override and target weight.
- **Output.** Current vs proposed projected weight ranges over the horizon, a comparison chart, the assumptions, confidence and limitations. Activity counts only as the *change* from the current level (ALGORITHMS §21).
- **Isolation.** The simulator never writes records or goals. Saved scenarios store only their inputs (`simulation_scenarios`).

## Assistant (`assistant/`, Assistant screen)

- **Pipeline.** User text → `parseQuery`, which normalises, extracts the range and metric, picks the intent and validates, producing an allowlisted `StructuredQuery` → `answerQuery` computes the answer from records already loaded through RLS → text, a table or chart, and links.
- **Intents** (14): total, average, extreme, count-workouts, best-lift, strength-trend, weight-change, top-foods, compare, last-trained, target-met, longest-workout, missed-weekday, progress.
- **Follow-ups** ("and last week?", "what about carbs?") reuse the previous query.
- **Ambiguous or unsupported questions.** An ambiguous question gets a clarification with options. An unsupported one gets an explanation and example questions.
- **Safety.** Free text is never turned into SQL or a filter expression.
- **Optional local LLM.** Not implemented. The deterministic parser covers the example questions in the spec, and a model would only rephrase answers. See COST_ANALYSIS.md for the evaluation.

## Coach and reviews (`coach/coach.ts`, Today screen)

- **Today** (`todaySummary`):
  - calories and macros eaten and remaining, water, steps
  - the planned workout and that exercise's previous performance
  - recovery, the latest weight trend, the top 3 insights and missing data
- **Morning and evening summaries.** Template sentences built only from today's and yesterday's numbers.
- **Weekly, monthly and yearly reviews** (`periodReview`):
  - achievements, goal completion against the effective targets, nutrition consistency, average calories and protein
  - activity, workouts done vs planned, PRs, weight trend, sleep and recovery
  - areas needing attention and next priorities
  - A comparison with the previous period.
- Encouragement is never generic: each sentence is based on a number from the user's data.

## Tests

- `intelligence/engine.test.ts`: each rule fires with evidence and stays silent without it, future clipping, de-duplication, every feedback type, prioritisation.
- `patterns/patterns.test.ts`: statistics checked against hand-computed values, BH, grading thresholds, the insufficient-data path.
- `simulator/simulator.test.ts`: no double-counting of activity, adherence blending, uncertainty growing with the horizon, no writes.
- `assistant/assistant.test.ts`: every example query in the spec, follow-ups, clarifications, unsupported questions.
- `coach/coach.test.ts`: period boundaries, historical targets, missing-data statements.
- Performance: the engine on 10 years of data dropped from 3969 to 126 ms, and the yearly review from 8068 to 121 ms (PERFORMANCE.md).
