# EVOLV V3: Training engine

The code is in `src/lib/training/`. The screen is **Trainer** (`/trainer/`), with tabs for live workout, planner, exercise library and progress. The V2 **Workouts** screen (`/workouts/`) and its records are unchanged.

```mermaid
flowchart TD
  P[Fitness profile<br/>days · minutes · equipment · limitations · experience] --> PL[planner.ts<br/>split → day placement → exercise selection]
  PL --> WP[(workout_plans)]
  WP --> L[Live workout<br/>live.ts reducer]
  H[(Past sets)] --> O[overload.ts<br/>double progression]
  O --> L
  L -->|after every action| D[(localStorage draft<br/>account-scoped)]
  D -->|reload / crash| L
  L -->|Finish| R[toRecords → Tx batch]
  R --> S[(workout_sessions · exercises · sets)]
  S --> A[analytics.ts<br/>weekly sets · PRs · push/pull · deload · planned vs done]
```

## Exercise library (`library.ts`)

- 55 exercises across chest, back, shoulders, arms, legs, glutes, calves, core, cardio, mobility and warm-up, using bodyweight, bands, dumbbells, barbells, machines and cables.
- **Each exercise records:**
  - names and aliases
  - primary and secondary muscles, movement pattern, kind (compound or isolation), equipment and difficulty
  - setup, execution steps and breathing
  - common mistakes, safety cues and range-of-motion guidance
  - alternatives, progressions, regressions, and the joints it stresses
- **Source of the text.** EVOLV wrote it for this project, based on general, widely taught coaching principles. Nothing was copied or scraped from a copyrighted library.
- **No images.** No demonstration images ship, because none with a suitable licence were bundled. Each entry links to its alternatives instead.
- **Matching history.** `matchExercise` maps free-text exercise names from existing logs ("DB bench", "lat pulldown") to library entries through names, aliases and fuzzy search. Results are memoised.
- **Limitations.** `stressesFromLimitations` turns limitations the user typed (for example "knee pain") into joint stress tags. The planner avoids exercises with those tags, and the library marks them.

## Planner (`planner.ts`)

- **Inputs:** days per week, preferred weekdays, session minutes, equipment, goal, experience, limitations and optionally a requested split. These come from the fitness profile and can be overridden on the screen.
- **Process:** the planner picks the split, places the days, then fills each day's movement patterns from the equipment-filtered library and trims to the time limit. The rules are in ALGORITHMS.md §15.
- **Explanations:** every decision carries a reason ("Upper/lower: 4 days allows each muscle twice a week").
- The plan can be fully edited (rename, add or remove exercises, change sets and reps) and saved to `workout_plans`. One plan is active at a time.

## Live workout (`live.ts`)

- Start, pause, resume and finish. Elapsed time excludes paused time.
- Set kinds: warm-up, working and drop set (`set_kind`). Exercises that share a superset group label form a superset.
- For each set: reps, load, RPE, RIR, duration and a done flag. For each exercise: notes and a discomfort flag.
- The previous performance and the next-session suggestion are shown for each exercise.
- Exercises can be substituted with library alternatives.
- **Auto-save and recovery:**
  - The draft is saved after every action to `localStorage` under an account-scoped key (`evolv:<uid>:…`).
  - On reload, the draft is restored. A version check means an incompatible draft is never restored.
  - A crash or reload during a workout loses nothing.
  - Sign-out deletes the draft (`clearLocalAccountData`).
- **Offline:** logging needs no network. Saving at the end goes through the offline outbox when offline saving is enabled (OFFLINE_SYNC.md).
- **Mobile layout:** large touch targets and a sticky set row, so it can be used with one hand.

## Progressive overload (`overload.ts`)

This is double progression. The decision order is in ALGORITHMS.md §14. In summary:

- **Discomfort never adds load.**
- A long gap, missed sets or falling strength at near-maximal effort lead to hold, reduce or deload.
- Load goes up only when every working set reached the top of the rep range at an acceptable RPE. The increase is rounded to the user's smallest available increment.

Every suggestion gives its reasons and the dates of the sessions it is based on.

## Analytics (`analytics.ts`, Progress tab)

| Metric | Definition |
|---|---|
| Weekly sets per muscle | Working sets in the last 4 weeks. Primary muscle = 1 set, secondary = ½. Exercises not in the library are reported as unmatched, never guessed. |
| Push/pull balance | Sets of push patterns (horizontal and vertical push, elbow extension, chest isolation) vs pull patterns |
| Personal records | Per exercise, a running history of heaviest set, most reps at a load, and best e1RM (Epley, used only for ≤ 10 reps) |
| Planned vs completed | The active plan's days compared with logged sessions, per week |
| Deload signal | At least 6 consecutive training weeks and no compound lift e1RM improving in the last 3 weeks |

The V2 workout analytics (session counting and same-day sessions, after the BUG-005/006 fixes) are reused for exercise progression charts, session duration and frequency.

## Tests

- `src/lib/training/training.test.ts`: library integrity (every alternative exists, no duplicate ids), the match cache, planner determinism and equipment filters, every overload branch, reducer actions and draft restore, PR grouping, the deload rule.
- `e2e/v3.spec.ts`: live workout → reload mid-workout → resume → finish → session appears; trainer progress records ("Heaviest set 80 kg").
- Performance: personal records on 10 years of data take 10 ms, and weekly sets take 119 ms (PERFORMANCE.md).
