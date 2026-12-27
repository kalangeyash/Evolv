# V3 feature inventory

Status of each requested capability **at the start of V3** (V2 `3388480`). The "V3" column is kept current with docs/v3/PROGRESS.md.

Legend: ✅ exists · ◐ partial · ✗ missing.

| Area | Capability | V2 | Notes at V2 |
|---|---|---|---|
| Profile | DOB, height, sex, experience, activity level, diet text, allergies text, timezone | ◐ | Free-text diet/allergies; no equipment, availability, schedule, budget, meal count, units |
| Goals | Versioned nutrition / activity / body targets | ✅ | `goal_versions`; no goal types, pause, completion, multiple fitness goals |
| Nutrition | Food journal, corrections with original snapshot, frequent foods | ✅ | |
| Nutrition | Searchable food database with sources and portions | ✗ | `food_library` table exists, unused |
| Nutrition | Recipes, meal templates, copy meal, repeat yesterday | ✗ | "Log again" from frequent foods exists |
| Nutrition | Micronutrients | ✗ | Only calories, protein, carbs, fat, fiber |
| Nutrition | Natural-language food parser | ✗ | The report parser handles Gemini reports, not free text against a database |
| Nutrition | Constraint-based meal suggestions | ✗ | |
| Import | Gemini text and JSON, preview, merge / replace, duplicates | ✅ | See BUG-008 for the concurrency gap |
| Energy | Mifflin–St Jeor × factor, trend maintenance, energy balance with confidence | ✅ | Trend maintenance uses two weekly means; no smoothing, robust regression or uncertainty range |
| Body | Weight, 7-day average, OLS trend, BMI, 6 measurements | ✅ | No neck, shoulders, left/right limbs, custom measurements, photos |
| Body | Plateau detection, forecasting | ✗ | |
| Training | Sessions, exercises, sets, library (names only), PRs, Epley e1RM, volume, frequency, muscle groups | ✅ | See BUG-005/006 |
| Training | Exercise guidance (cues, mistakes, alternatives) | ✗ | |
| Training | Planner, live workout mode, rest timer, RPE / RIR, progressive overload suggestions | ✗ | |
| Activity | Apple Watch rings, steps, distance, Apple Health reconciliation | ✅ | |
| Sleep | Sessions and stages from Apple Health, consistency, RHR, HRV | ✅ | |
| Recovery | Explainable recovery indicator | ✗ | V2 deliberately had "no invented recovery score" |
| Insights | 10 deterministic rules with evidence | ✅ | No feedback (dismiss, snooze, helpful), confidence, method or limitations fields |
| Patterns | Correlation discovery | ✗ | |
| Simulator | What-if scenarios | ✗ | |
| Assistant | Natural-language questions over own data | ✗ | Command palette searches navigation and foods |
| Coach | Today summary, weekly / monthly / yearly review | ◐ | Overview and printable weekly / monthly reports exist |
| Habits | Habits, challenges, step challenge calculator | ✗ | |
| Offline | Shell offline; data online only | ◐ | By design in V2 |
| Reports | Weekly / monthly print, CSV, JSON backup + validated restore | ✅ | No restore preview, PDF only via print |
| Privacy | RLS everywhere, no secrets, no trackers, account isolation | ✅ | No account deletion RPC |
| iOS | Full SwiftUI app on the shared core, Apple Health sync | ✅ | Not yet built in Xcode or run on a device |

## After V3 (branch `feature/v3-platform-evolution`)

| Area | V3 | What changed (details and evidence in PROGRESS.md) |
|---|---|---|
| Profile | ✅ | Structured fitness profile: equipment, schedule, diet type, exclusions, cuisines, budget, meals, units, limitations |
| Goals | ✅ | Multiple fitness goals with append-only revision history, pause, resume and complete; nutrition targets still versioned per date |
| Nutrition | ◐ | USDA reference foods, labels, versioned recipes, fuzzy multilingual search, meal parser with review, optimizer, quick log and templates, 18 nutrients. **Missing:** barcode, OCR, explicit favourites |
| Energy and body | ✅ | Robust trend, adaptive maintenance (confirm only), plateau, forecast ranges, BMR, left/right measurements. **Missing:** progress photos, custom measurement names in the UI |
| Training | ✅ | Library with guidance, planner, live workout with crash recovery, double progression, progress analytics |
| Recovery and sleep | ✅ | Personal-baseline recovery indicator, sleep consistency and naps |
| Insights | ✅ | Engine with evidence, method, confidence, limitations, feedback |
| Patterns | ✅ | Six pre-declared hypotheses with FDR control |
| Simulator | ✅ | What-if with activity deltas and ranges; never writes records |
| Assistant | ✅ | 14 intents, follow-ups, clarification; no LLM |
| Coach | ✅ | Today, morning and evening summaries, weekly, monthly and yearly reviews |
| Habits | ✅ | Habits with forgiving streaks, challenges, step calculator |
| Offline | ◐ | Opt-in, account-partitioned write outbox; no full offline replica |
| Reports | ◐ | Restore preview added; no new V3 report types |
| Privacy | ✅ | Account deletion with export first; local cleanup on sign-out |
| iOS | ◐ | Shared core updated; V3 screens are web-only |
