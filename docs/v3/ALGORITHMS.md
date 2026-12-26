# EVOLV V3: Algorithms

Every algorithm here is deterministic, runs in the browser (and, for the shared core, in the iOS app through JavaScriptCore), and needs no network access or AI model. Each section follows the same template:

- **Problem**
- **Choice**: why this algorithm was picked
- **How it works**
- **Formulas**
- **Example**
- **Complexity**
- **Edge cases**
- **Alternatives and trade-offs**
- **Limitations**
- **Tests**

Source paths are relative to `src/lib/`.

---

## 1. Inclusive tolerance comparison (BUG-001): `analytics/goals.ts`

- **Problem.** `consumed / target` compared with `1 ± tolerance` in floating point can put an exact boundary on the wrong side. For example, 2100/2000 = 1.05 can compute as 1.0500000000000000444. When that happened, `targetMet` and `progressState` disagreed.
- **Choice.** Compare in the units of the quantity, with an epsilon scaled to the magnitude, through one shared helper.
- **How it works.** `goalBand()` defines each nutrient's tolerance once. `compareToTarget()` checks `consumed` against `target × (1 ± band)` with `ε = 1e-9 × target`, so `v ≥ lo − ε` and `v ≤ hi + ε` count as within the band. `targetMet` and `progressState` both derive from this one function.
- **Example.**

  | Target | Tolerance | Consumed | Result |
  |---|---|---|---|
  | 2000 | 5% | 1900 | inside |
  | 2000 | 5% | 2100 | inside |
  | 2000 | 5% | 2100.01 | outside |
  | 200 | 10% | 220 | inside |

- **Complexity.** O(1).
- **Edge cases.**
  - A target of 0 or below, or a non-finite value, has no band and returns `unknown`.
  - A missing value returns `unknown`. It is never treated as 0.
- **Alternatives.** Integer cents or decimal libraries. Not needed, because the inputs have at most 1–2 decimal places.
- **Tests.** `analytics/v3-regressions.test.ts`: exact boundaries, ±0.01 outside, decimal targets, a zero target, NaN.

## 2. Effective-dated goals (BUG-002): `analytics/goals.ts`, `analytics/insights.ts`

- **Problem.** History was judged against today's target.
- **How it works.** Goal versions are sorted by `effective_from`. For day *d*, the effective version is the last one with `effective_from ≤ d`, found by binary search. Adherence and surplus are computed per day against that day's target and then averaged.
- **Formula.** `surplus% = mean_d((intake_d − target_d) / target_d)`.
- **Example.**
  - Days 1–7: target 2500, intake 2500. Days 8–14: target 2000, intake 2000.
  - Result: surplus 0%, adherence 100%. The old code reported +12.5%.
- **Complexity.** O(n log g) for n days and g versions.
- **Tests.** `analytics/v3-regressions.test.ts` uses exactly that two-phase case. Insights, reports and exports read through the same resolver.

## 3. Missing ≠ zero (BUG-003/004): `analytics/nutrition.ts`, `nutrition/math.ts`

- **How it works.** Each nutrient on each day is one of:
  - `missing`: no entry has it
  - `partial`: some entries have it
  - `complete`
  - `estimated`: from household units
  - `reported`: from the daily total the user selected

  Averages, extremes, adherence and streaks use only `complete` (or `reported`) days, and each metric reports *coverage = usable days ÷ logged days*. `nutrientsFor` returns `null` for unknown values, and `sumProfiles` propagates unknowns.
- **Edge cases.** A real 0 (for example, black coffee with 0 kcal) is a valid known value.
- **Trade-off.** Averages rest on fewer days, and the UI says so. That is preferred to biased averages.

## 4. Session counting and same-day sessions (BUG-005/006): `analytics/workouts.ts`

- **How it works.**
  - Sessions are counted as `|{session.id}|`, never as exercise rows.
  - Progression keeps one point per session. An optional daily aggregation takes the max over that day's sessions.
- **Complexity.** O(sets), using `Map`s keyed by id.

## 5. Weight trend: outlier screen, time-aware EWMA and Theil–Sen: `stats/robust.ts`, `body/adaptive.ts`

- **Problem.** Daily weight is noisy: ±1–2 kg of water, plus occasional wrong entries. Users want a trend and a rate, with honest uncertainty.
- **Choice.** Three robust steps that make few assumptions and are each explainable in one sentence. Each one solves a different problem.
- **How it works.**
  1. **Outlier screen.** Compute the modified z-score `z = 0.6745 (x − median) / MAD`. Points with `|z| > 3.5` are excluded from the trend but still shown on the chart (the Iglewicz–Hoaglin rule).
  2. **Time-aware EWMA (the smoothed line).** For a gap of Δ days, `α = 1 − 0.5^(Δ / halfLife)` and `s ← s + α(x − s)`. A weigh-in after a two-week gap gets more weight than one taken the next day, so no resampling is needed.
  3. **Theil–Sen slope (the rate).**
     - `slope = median_{i<j}((y_j − y_i) / (x_j − x_i))` and `intercept = median(y − slope·x)`.
     - 90% CI: with N pair slopes sorted, `C = z_{0.95} √(n(n−1)(2n+5)/18)`, and the bounds are the slopes at ranks `(N − C)/2` and `(N + C)/2`. This is the Kendall-tau based interval.
- **Example.** 28 daily weigh-ins falling 0.05 kg/day, with one typo of 95 kg among values around 75 kg:
  - OLS slope: about +0.3 kg/week, which is wrong.
  - Theil–Sen: −0.35 kg/week, CI [−0.40, −0.30].
  - The typo gets |z| ≫ 3.5 and is flagged.
- **Complexity.** Theil–Sen is O(n²) in time and memory. The window is capped at about 400 points, roughly 80 k pairs, which takes under 10 ms. EWMA is O(n log n) because of the sort.
- **Edge cases.**
  - Fewer than 3 points: `null`.
  - Every x identical: `null`.
  - MAD = 0, which happens when many weigh-ins are identical: no outlier screen, so nothing is flagged.
- **Alternatives.**
  - OLS: not robust, breakdown point 0%.
  - Huber or LOWESS: more parameters and harder to explain.
  - Kalman filter: needs noise variances to be tuned.
  - Theil–Sen has a breakdown point of about 29% and needs no parameters.
- **Limitations.** A linear trend over the window cannot represent a recent change in direction, so the default window is short (28 days) and the user can choose 90/180/365.
- **Tests.** `body/adaptive.test.ts`: hand-computed medians and MADs, a known slope with noise, outlier injection, CI coverage, and gaps.

## 6. Adaptive (observed) maintenance: `body/adaptive.ts`

- **Problem.** Estimate the user's real maintenance intake from their own logs, without trusting formulas or wearables.
- **Choice.** Energy balance. Over a window, intake minus the energy equivalent of the weight change is the expenditure. It needs only data the user already logs.
- **Formula.**
  - `maintenance = mean(intake on complete days) − (slope_kg/day × 7700)`
  - The range comes from the slope's CI: `± ((high − low)/2/7) × 7700`.
- **Evidence rules** (`MIN_EVIDENCE`):
  - a window of at least 14 days
  - at least 10 complete-intake days
  - complete days make up at least 50% of the window
  - at least 6 weigh-ins

  When any rule fails, the result is `confidence: "insufficient"` and lists every rule that failed, with the actual counts.
- **Suggestion.**
  - A suggestion appears only when the estimate differs from the current setting by more than both 100 kcal and the uncertainty.
  - It shows the previous value, the new value, the change, the evidence and the assumptions.
  - It is applied **only** through a confirmation dialog (`MaintenanceCard`). Targets are never changed automatically.
- **Example.** 21 days: mean complete intake 2300, slope −0.25 kg/week.
  - 2300 + (0.25/7)·7700 ≈ 2575 kcal.
  - With a slope CI of [−0.35, −0.15], the range is ±110 kcal.
- **Complexity.** Dominated by Theil–Sen.
- **Limitations.**
  - 7700 kcal/kg is an approximation for fat tissue.
  - Glycogen and water shifts after a diet change bias the first 1–2 weeks.
  - Under-logging biases the result low, and the UI states this.
- **Tests.** Synthetic data where the true maintenance is known, insufficient-evidence messages, partial-day exclusion.

## 7. Plateau detection: `body/adaptive.ts`

- **Rule.** The window is the last 21 days by default.
  - `insufficient-data` when there are fewer than 8 weigh-ins, or they span less than 14 days.
  - `stable` when the Theil–Sen 90% interval lies inside ±0.15 kg/week.
  - `changing` when the interval lies entirely on one side of 0.
  - Otherwise, the result is reported as unclear.
- **Why.** It separates "we can't tell" from "it really is flat". The message mentions logging consistency and adherence as possible explanations and never suggests a medical cause.

## 8. Forecast: `body/adaptive.ts`

- **Formula.**
  - Middle line: `mid(d) = smoothed + slope·d`.
  - Band: `slope_low/high·d ± 1.645·σ_resid`.
  - `extraKcalPerDay` shifts the slope by `Δ/7700` kg per day.
- **Goal window.** The goal-date window comes from where the band (not the middle line) crosses the target.
- **Limits.**
  - The horizon is capped at 182 days.
  - The output is labelled hypothetical and is never a single date or number.

## 9. BMR: `body/adaptive.ts`

- **Formulas.**
  - Mifflin–St Jeor: `10W + 6.25H − 5A + s`, where s = +5 for male and −161 for female, the sex input the equation was fitted on.
  - Katch–McArdle: `370 + 21.6 × LBM`. It is used only when body fat % is known.
- **Behavior.** If an input is missing, the result says which one. It never falls back to a default.

## 10. Fuzzy food search: `nutrition/search.ts`

- **Problem.** Find foods despite typos ("chapatti", "panir"), transliterations and Hindi or Marathi aliases ("dahi", "matki"), in a list of a few hundred foods.
- **Choice.** A layered score using only local computation. At this size an index such as BK-tree or n-gram postings is not needed.
- **Score** (the best of these):

  | Match | Score |
  |---|---|
  | Exact name or alias | 1.0 |
  | Prefix | 0.9 |
  | Every token present as a word or word prefix | 0.8 |
  | Typo-tolerant token match | 0.75 × (1 − d/len) |
  | Trigram Dice similarity | ≤ 0.6 |

  In the typo-tolerant match, each token is matched to its nearest word using optimal-string-alignment Damerau–Levenshtein distance, with d ≤ 1, or d ≤ 2 for tokens of 7+ letters. Trigram Dice similarity is `2|A∩B| / (|A|+|B|)`.
- **Example.** "panir bhurji" → "Paneer bhurji" at 0.75 × (1 − 1/5) ≈ 0.6 for the first token.
- **Complexity.** O(F·A·T·L²) per query, about 10⁵–10⁶ operations, which takes under 2 ms for 400 foods (measured in PERFORMANCE.md).
- **Limitations.** Phonetic variants beyond edit distance 2 need an alias.
- **Tests.** `nutrition/nutrition.test.ts`: typos, aliases, ranking order.

## 11. Natural-language meal parser: `nutrition/parse-meal.ts`, `nutrition/units.ts`

- **Problem.** Turn "2 chapati, 150g paneer bhurji, 1 katori dal and tea with little sugar" into reviewable items without an LLM.
- **Pipeline.**
  1. Split on `, ; + & \n` and on " and ".
  2. Read the quantity: digits, decimals, fractions (½, 1 1/2), English, Hindi and Marathi number words (do, don, aadha, dedh), and multipliers.
  3. Read the unit: attached ("150g") or following ("1 katori").
  4. Split off modifiers ("with little sugar", "no oil") and preparation words.
  5. Fuzzy-match the full phrase, and if that fails, match it without the preparation words.
  6. Resolve grams:
     - mass units: exact
     - the food's own portion: exact
     - volume units: through the food's density
     - household units with no portion: a flagged estimate
  7. Assign a confidence and list the ambiguities.
- **Safety.**
  - Nothing is saved by the parser.
  - The review screen asks for missing quantities.
  - Estimates are marked and need confirmation, and are saved with `approximateFields`.
- **Complexity.** O(items × search).
- **Tests.** `nutrition/nutrition.test.ts`: the spec's example sentence, fractions, Hindi and Marathi numbers, unknown foods, missing quantities.

## 12. Recipe nutrition and versioning: `nutrition/recipe.ts`

- **Formulas.**
  - `total = Σ ingredients`, `per serving = total / servings`.
  - `per 100 g = total × 100 / cooked weight`. If no cooked weight was measured, the raw weight is used and labelled as such.
  - `yield = cooked/raw`.
- **Invariant.** Nutrients are conserved through cooking, which changes only water.
- **Versioning.**
  - Version n+1 snapshots its ingredient values.
  - Database triggers make versions immutable, and journal entries store their own numbers.
  - So historical meals never change.
- **Tests.** Hand-calculated dal recipe, cooked-weight fallback, version immutability (unit tests plus the cloud trigger test).

## 13. Meal optimizer: `nutrition/optimizer.ts`

- **Problem.** "450 kcal left, need 30 g more protein." Suggest real combinations from verified foods, in realistic portions.
- **Formulation.** A small integer program.
  - Choose up to k ≤ 3 distinct foods, each in one of p ≤ 4 portion options.
  - Constraints: `kcal ≤ B` (and `≥ B_min` if given), `protein ≥ P`, optional carbohydrate and fat caps, and diet and exclusion filters.
- **Method.**
  - Depth-first search with pruning. Candidates are the top 24 by protein density plus the user's frequently eaten foods.
  - Bound: if `protein_so_far + remaining_kcal × best_density < P`, prune the branch.
  - Ranking:
    1. fewest items
    2. foods the user eats often
    3. fewest kcal used
- **Infeasibility proof.** LP relaxation, solved as a fractional knapsack.
  - If `B × max(protein/kcal) < P`, no combination can work.
  - The explanation gives both numbers: "the most protein-dense food you have gives 22 g in 450 kcal."
- **Complexity.** Worst case C(24,3)·4³ ≈ 130 k nodes. With pruning it typically runs in under 20 ms.
- **Alternatives.** A simplex LP gives fractional, unrealistic portions. Dynamic programming over kcal works for a single constraint but not for several.
- **Never** invents foods or portions: portions come from USDA, labels, the user, recipes, or plain gram steps.
- **Tests.** `nutrition/nutrition.test.ts`: feasible, infeasible with explanation, diet filters, ranking.

## 14. Double progression: `training/overload.ts`

- **Decision order.** The first rule that applies wins:
  1. **No history:** start, with guidance.
  2. **Missing load or reps:** hold.
  3. **Discomfort reported:** hold, never increase.
  4. **Gap over 21 days:** reduce about 10%.
  5. **Missed or short sets:** hold. If this happens twice in a row, reduce 10%.
  6. **Fatigue:** if e1RM fell across the last 3 sessions, each at RPE ≥ 9.5, deload about 15%.
  7. **Top of the range:** if every working set reached the top of the rep range at an acceptable RPE, add the smallest available increment (`roundToIncrement`) and restart at the bottom of the range.
  8. **Otherwise:** add reps at the same load.
- **Formulas.**
  - `e1RM = w(1 + r/30)` (Epley), used only for r ≤ 10.
  - `RPE ≈ 10 − RIR` when only RIR is logged.
- **Principle.** Completing a workout alone is never a reason to increase the load.
- **Tests.** One test per branch, including the discomfort and missing-data branches.

## 15. Planner: `training/planner.ts`

- **Split choice** is deterministic by number of days:

  | Days per week | Split |
  |---|---|
  | ≤ 3 | Full body |
  | 4, or 5 for a beginner | Upper/lower |
  | Otherwise (5–6) | Push/pull/legs |

  Bro split is offered only if the user requests it.
- **Day placement.** `placeDays` spaces sessions on the preferred weekdays so that the gap between them is as even as possible.
- **Exercise selection.**
  - Fill each day's movement patterns from the library, filtered by available equipment and by stress tags from the user's limitations.
  - Rank by goal (compound first for strength), then trim to the session duration (`estimateMinutes`).
- **Explainability.** Every choice carries a reason, and the same inputs always give the same plan.

## 16. Live workout reducer: `training/live.ts`

- **How it works.**
  - A pure `(state, action, now) → state` reducer.
  - The draft is serialised to `localStorage` after every action, under an account-scoped key.
  - `restoreDraft` validates the draft version and recovers after a crash or reload.
  - Elapsed time counts only time not paused.

## 17. Training analytics: `training/analytics.ts`

- **Weekly sets per muscle.** Primary muscles count 1 per set, secondary muscles 0.5.
- **Push/pull ratio.** Uses the movement-pattern sets.
- **Personal records.** Grouped per session. Running maxima of weight, reps at weight, and e1RM.
- **Planned vs completed.** Compares the active plan's weekdays with the sessions logged.
- **Deload signal.**
  - Requires at least 6 consecutive training weeks.
  - Then requires no improvement in e1RM on compound lifts over the last 3 weeks compared with before.

## 18. Recovery indicator: `recovery/recovery.ts`

- **Baseline.** Personal: the previous 28 days, needing at least 7 values.
- **Robust z-score.** `z = (x − median) / (1.4826·MAD)`, oriented so that positive means "more recovered than usual", and clipped to ±3.
- **Components and weights.**

  | Component | Weight |
  |---|---|
  | Sleep | 1 |
  | Resting HR (inverted) | 1 |
  | HRV | 1 |
  | Load: ACWR `mean₇/mean₂₈`, with `z = −(ratio−1)/0.25` | 0.75 |
  | Energy self-rating (score − 3) | 0.75 |
  | Soreness self-rating (3 − score) | 0.75 |

- **Overall.** The weighted mean of the components that are available, banded as below usual, usual or above usual.
- **Confidence.** Depends on how many physiological inputs are present. Missing inputs are listed with the reason.
- **Labelling.** Presented as a summary of the user's own data, *not* a medical measurement.

## 19. Sleep nights without double counting: `health/sleep.ts` (V2), `recovery/sleep-insights.ts` (V3)

- **Sessions.** Apple Health samples from all sources are grouped into sessions: a gap of more than 90 minutes starts a new one. A session belongs to the local day it ends on, the day the user woke up.
- **One source per session.** The source that recorded sleep stages wins; otherwise, the one with the most time asleep. This is how the Health app itself behaves, so sources are never blended or added together.
- **No overlap within a source.** Time is split at every sample boundary. Each slice is counted once, as its most specific stage: deep > REM > core > asleep > awake.
- **Main sleep and naps.** The longest session is the night's main sleep. The other sessions are naps, kept separately.
- **Manual entries.** A manual entry for a date replaces the Health figure, because it is the user's correction. Values are never summed across sources.
- **Bedtime and wake consistency.** The standard deviation of clock minutes after re-centring on noon (`(m − 720 + 1440) mod 1440`). That way 23:30 and 00:30 are 60 minutes apart, not 23 hours.
- **Missing days.** A day with no samples has no sleep record. It is never zero hours.

## 20. Pattern discovery: `patterns/patterns.ts`

- **Hypotheses.** A pre-declared list in `hypotheses.ts`, six relationships, for example sleep → training volume, protein → next-day volume, steps → 7-day weight change. Lags are explicit. Weekday vs weekend intake is a separate group comparison.
- **Statistics.**
  - Pearson r and Spearman ρ (Pearson on average ranks, ties handled).
  - Fisher CI: `atanh(r) ± z/√(n−3)`.
  - p-value from a t-statistic with n−2 degrees of freedom, using a normal approximation for large n.
  - Group comparisons: Mann–Whitney U, normal approximation with a tie correction.
- **Multiple comparisons.** Benjamini–Hochberg q-values across all hypotheses tested together.
- **Grading.**

  | Grade | Rule |
  |---|---|
  | insufficient | n < 14 |
  | reliable | n ≥ 30, \|ρ\| ≥ 0.3, Pearson and Spearman agree in sign, and q < 0.1 |
  | exploratory | everything else |

- **Output.**
  - Every finding shows n, the date range, missing days, the strength of association and a chart.
  - It lists alternative explanations and states "association, not causation".
- **Tests.** `patterns/patterns.test.ts`: Pearson and Spearman checked against values computed by hand, BH against a worked example computed by hand, mixed tie cases.

## 21. Simulator: `simulator/simulator.ts`

- **Model.**
  - `balance = intake − maintenance` and `Δweight = balance / 7700`.
  - Maintenance already contains the current activity, so a scenario adds only *changes* in activity:
    - `Δsteps × 0.00057·W` kcal
    - `Δsessions/7 × 3.5·W·h` kcal
  - Counting current activity again would double-count it.
- **Adherence.** Blends the target with the historical intake.
- **Uncertainty.**
  - Combines the maintenance range, ±30% on activity deltas, and adherence variance.
  - Grows with the horizon, and horizons over 12 weeks are flagged.
- **Output.** Scale weight only; no fat or muscle split.
- **Isolation.** Simulations never write records or goals. Saved scenarios store inputs only.

## 22. Assistant query parser: `assistant/query.ts`, `assistant/answer.ts`

- **Pipeline.**
  1. Normalise: lowercase, synonyms, fold Hindi number words.
  2. Extract the date range: today, yesterday, this or last week, month or year, "since January", "last N days".
  3. Extract the metric, from an allowlist with synonyms and fuzzy matching.
  4. Choose the intent from 14 templates: total, average, extreme, count-workouts, best-lift, strength-trend, weight-change, top-foods, compare, last-trained, target-met, longest-workout, missed-weekday, progress.
  5. Validate into a closed `StructuredQuery` type.
- **Answering.** `answerQuery` computes the result from in-memory records the user already loaded through RLS.
  - Free text never reaches SQL.
  - Follow-ups reuse the previous query's metric and range.
  - Ambiguous queries ask for clarification. Unsupported ones list example questions.

## 23. Insight engine: `intelligence/engine.ts`

- **Pipeline.**
  1. Clip to today (excludes future records, BUG-007).
  2. Compute features.
  3. Evaluate the rules. V2 rules are reused, and the V3 rules are logging-quality, weekend-intake, weight-trend, maintenance-estimate, training-consistency, strength-prs, deload, sleep-consistency and recovery.
  4. Set confidence from the sample size.
  5. De-duplicate by key.
  6. Apply feedback: dismissed (matched on fingerprint), snoozed until a date, irrelevant (suppresses the key).
  7. Prioritise by tone weight (attention 3, positive 2, neutral 1) × confidence.
- **Behavior.** A rule without evidence returns nothing.
- **Complexity.** Linear in records after windowing. 10 years of data takes 126 ms (PERFORMANCE.md).

## 24. Habits and streaks: `habits/habits.ts`

- **Streak rules.**
  - A day can be scheduled and done, scheduled and missed, a rest day, or not scheduled.
  - Rest days and unscheduled days never break a streak, and today is not counted as missed until it is over.
- **Step challenge.**
  - `required = (target − total) / days_left`.
  - `projected = total + historical_avg × days_left`.
  - If the required daily steps exceed 25 000, the result is labelled unrealistic and does not encourage the user to push for it.

## 25. Deterministic import ids (BUG-008) and the offline outbox: `import/persist.ts`, `offline/outbox.ts`

- **Import ids.**
  - Ordinary records get random UUID v4 ids, generated on the client so that a parent and its children go in one batch.
  - An import's ids are derived with RFC 4122 v5 from (user, date, content hash, mode, ids of the imports already on that date).
  - So two devices committing the same report against the same state produce the same ids, and the database skips the second insert.
- **Outbox.**
  - First in, first out. A flush stops at the first entry that fails, so later edits never overtake earlier ones.
  - Retries use exponential backoff `min(5 min, 2 s × 2^(attempts−1))`.
  - Replays are safe because the server records `request_id`.
  - EV409 conflicts wait for the user to choose. See OFFLINE_SYNC.md.
