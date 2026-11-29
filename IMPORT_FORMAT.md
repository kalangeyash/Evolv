# Daily report import format

EVOLV reads the daily journal you get from Gemini. The parser is deterministic and offline: no LLM, no network. It does not require one fixed layout; it recognises common patterns. Anything it cannot read reliably is flagged for you to fix in the preview, never guessed.

Parser code: `src/lib/parser/` (version shown in Settings).

## Gemini JSON reports (recommended)

Gemini can end every reply with one JSON block (schema `evolv.v2`; the older `evolv.v1` still imports). The instructions that make it do so are in [GEMINI_INSTRUCTIONS.md](GEMINI_INSTRUCTIONS.md). EVOLV detects the block automatically (code: `src/lib/parser/json.ts`). You can paste the whole reply, only the block, or several replies from the same day at once (later replies win).

| JSON | Stored as |
|---|---|
| `entries[]` | Food entries. `entry_number` identifies the entry for the whole day; `approximate` marks values with `~`; `food_score` is out of 10 |
| `entries[].items`, `is_protein_rich`, `fiber_level`, `assumptions` | The entry's food breakdown (`food_entries.details`), shown in the preview, as chips in the Food Journal and in full when an entry is opened. Items that do not add up to the entry are flagged |
| `day_totals.consumed` / `targets` | Gemini's **running total for the day** and its targets, stored with the import. Compared with EVOLV's day total after the import, not with this reply's entries. `0` with `entries_count: 0` means nothing was logged and is stored as blank |
| `day_totals.meal_rows` | Gemini's table of every meal of the day. A row whose meal the day does not hold yet (by entry number, time or name) is added from its totals; the rest are shown as already saved. So an `end_of_day_report` alone can fill meals whose replies were never imported |
| `day_totals.variance`, `weight.previous_*` / `baseline_*` / `delta_*`, `energy_balance` ranges, `activity.awards`, `insights` | Gemini's analysis (`daily_imports.details`), shown in the preview and under **Details** in import history. Reference only: EVOLV calculates its own totals, trends and energy figures |
| `weight` | A weigh-in, only when `measured_today` is not `false` |
| `activity` | Apple Watch activity |
| `workouts[]` | Workout sessions; `exercises[].sets[]` become exercises and sets (linked to the exercise library by name) |
| `body_measurements`, `hydration_ml`, `sleep`, `wellness`, `supplements` | The matching tables. Sleep `start`/`end` are IST times; a start later than the end is the night before |
| `notes`, `uncertainties`, `clarification_question` | Kept with the import. A pending clarification question is flagged in the preview |

Values are read leniently: `"~620 kcal"` and `"30–35"` work like in text reports, unknown meal categories and workout types are mapped onto EVOLV's, and out-of-range values (a wellness score of 9) are left blank with a warning. Gemini's original field names (`meal_slot`, `meal_title`, `health_score`, `nutrition.calories_kcal`, `estimated_weight_g_or_ml`, `remaining_or_variance`, `{ actual, goal }` activity pairs, `estimated_*_kcal_range`, `watchouts_and_adjustments`, …) are read too. Unknown top-level fields are listed as not imported.

**One reply per message.** When the day already has an import, a JSON reply defaults to *Add to the day*, and the preview marks each entry *New*, *Updates saved entry #n*, *Already saved* or *Kept: you corrected it*:

- An `entry_number` already imported for the date **updates** that entry (and it then belongs to the newest import). Entries you corrected in EVOLV are kept as you left them. Manual entries are never matched.
- New entry numbers are added. Unchanged re-sends are skipped.
- Imported activity, a same-day imported weigh-in, water (a running total), sleep and body measurements take the newer values; fields you corrected and records you entered by hand are kept. Wellness fills only blanks on a row you entered yourself.
- A workout with the same name and start time (or the same type, duration and distance) is not added twice.

*Replace the day* still removes everything earlier imports added for the date first. Deleting an import removes the food, activity, workouts, weigh-in, measurements, water, sleep, wellness and supplements it created or last updated.

**Database:** the breakdown and analysis need migration `20261130000000_report_details.sql`. Until it is applied, imports still work; only those two `details` fields are not saved.

## Recognised content (text reports)

| Area | Examples it understands |
|---|---|
| Date | `Date: Wednesday, 25 November 2026`, `2026-11-25`, `25/11/2026` (read as day/month, the Indian convention), `Nov 25, 2026`, `25th Nov 2026`. A date in the title line also works. If the year is missing, the current year is assumed and flagged. A weekday that contradicts the date is flagged. |
| Metadata | `Timezone:`, `Goal:` / `Fitness Goal:`, `Weight:` / `Body Weight:` (kg or lb), `Height:` (`6'0"`, `6 ft`, `183 cm`) |
| Entry headers | `### Entry 1 — 8:10 AM \| Breakfast`, `1) Breakfast (08:30) – Poha, 1 plate`, `### Breakfast — 8 AM`, `Lunch (1 PM): Rajma chawal`, or one row per meal in a markdown table |
| Entry fields | `Meal:` / `Food:` / `Item:`, `Description:`, `Quantity:` / `Portion:`, `Calories:` / `kcal` / `Energy:`, `Protein:` / `P`, `Carbs:` / `Carbohydrates:` / `C`, `Fat:` / `F`, `Fiber:` / `Fibre:`, `Food Quality Score: 7.5/10`, `Brand:`, `Note:` |
| Inline macros | `340 kcal \| P: 19 g \| C 33g \| F: 13 g \| Fiber 5 g`, `Calories: 520 kcal, Protein: 28 g, …`, `12 g protein, 4 g fibre` |
| Inline fields in names | `Lite coffee 150 ml — Score: 7/10`, `Dal khichdi (Score 6/10) \| Qty: 1.5 cups` |
| Times | `8:10 AM`, `8.10pm`, `8 PM`, `20:45`, `2045 hrs`, `noon` |
| Meal categories | Breakfast, morning snack, lunch, evening snack, dinner; others (pre/post-workout, late-night, supplements) map to Other with the original label kept. A plain "Snack" is placed by time: before noon is a morning snack, 3–9 pm an evening snack. |
| Totals | A `Daily Totals` section (key/value lines or a `Nutrient \| Consumed \| Target \| …` table), a `TOTAL:` line, or a `Total` row in an entries table. `1,757 / 2,250 kcal` reads as consumed / target. |
| Apple Watch | `Move: 642 / 600 kcal`, `Active Calories: 410 kcal (goal 600)`, `Exercise: 48 / 30 min`, `Stand: 11 of 12 hrs`, `Steps: 10,284`, `Steps — 10,284`, `10,284 steps`, `Steps: ~8.4k`, `Walking + Running Distance: 7.6 km` (miles and metres converted). One-line summaries such as `Move 520/600 kcal \| Exercise 25/30 min \| 8,432 steps \| 6.1 km` or `Apple Watch: Move 520 kcal, Steps 8,432` also work, with or without an activity heading. Activity lines are never absorbed into a meal. |
| Workouts | `Workout: Outdoor Walk — 4.2 km · 46 min · 228 kcal`, or separate `Workout Type / Duration / Distance / Calories / Avg Heart Rate` lines. Type is inferred (walking, running, cycling, swimming, strength, cardio, sports, other). |
| Energy balance | Lines in an `Energy Balance` section, or keys such as `Est. Net Balance`, `Net Calories`, `Calorie Balance`, `TDEE`, `Maintenance`, are kept as text. A stated deficit or surplus (`deficit ~850 kcal`, `~50–100 kcal slight deficit` → about −75) is stored for reference. EVOLV's own energy figures never use it. |
| Notes / uncertainty | Bullet lines under `Notes`, `Observations`, `Uncertainty`, `Assumptions`, `Caveats` |

Markdown decoration (`#`, `**`, bullets, emoji) is ignored. Indian brand names (Amul, Saffola, MuscleBlaze, Haldiram's, Epigamia and others) are detected for the optional brand field.

## Values

- `~345`, `approx. 12 g`, `about 30 g`: recorded and marked approximate (shown with `~` in the preview).
- `340–360 kcal`: midpoint (350) used, marked approximate, with a warning so you can edit it.
- `<1 g`: recorded as the stated bound, marked approximate.
- `N/A`, `—`, `unknown`, `?`: recorded as missing (blank), never zero.
- A nutrient the report does not mention is missing, not zero.
- `kJ` values are converted to kcal and flagged.

## Checks before import

- A valid date is required.
- Each included entry needs a name and at least one nutrition value; otherwise fix it or untick it.
- Entries are summed and compared with the report's totals. Differences of up to 5 kcal or 1 g count as rounding; anything larger is flagged. You choose whether the day uses the sum of entries (recommended) or the printed totals. The report's numbers are stored unchanged either way.
- An entry whose macros imply a very different energy (protein×4 + carbs×4 + fat×9) from its stated calories is flagged.
- Lines EVOLV could not place are listed under "Lines not imported". The full original text is always stored.

## Duplicates

- **Identical text** (ignoring whitespace and case) or **the same day's entries in a different format** is detected and shown.
- If a report for the date already exists, you choose **Merge** (add only entries not already there; fill blank activity fields only) or **Replace** (remove what the earlier import created, keep manual records and the earlier raw text), or cancel. Nothing is overwritten without confirmation.

## Adding support for a new layout

1. Add the report as a fixture in `src/test/fixtures/`.
2. Add a test in `src/lib/parser/parser.test.ts` describing the expected output.
3. Usually only aliases in `labels.ts` need extending; structural changes go in `parse.ts`.
