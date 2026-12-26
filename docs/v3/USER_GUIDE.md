# EVOLV: User guide

EVOLV is a private fitness journal. It covers food, training, body measurements, sleep, recovery and habits, and explains what your own data shows. Everything it calculates runs on your device, and it needs no AI subscription.

## Getting around

The sidebar is grouped as follows (on a phone, tap **More**):

| Group | Screens |
|---|---|
| Today | **Today**: your day at a glance. **Overview**: the V2 dashboard. **Ask EVOLV**: questions about your data |
| Log | Food Journal · Foods & Recipes · Trainer · Habits & Challenges · Import Report |
| Track | Nutrition · Training · Activity · Body Analytics · Sleep & Wellness · Recovery |
| Understand | Insights · Progress & Trends · What if · Reports · History & Calendar |
| Personal | Goals & Targets · Profile · Account · Settings · Integrations · Data Management |

Search with ⌘K (Ctrl K on Windows and Linux) to jump to any screen.

## First steps

1. **Profile.** Enter your date of birth, height and units. Under the fitness profile, add your training days, session length, equipment, limitations, diet type, allergies and preferred cuisine. EVOLV never fills these in for you.
2. **Goals & Targets.**
   - Set your calorie and macro targets. Each change starts a new version from the date you choose, and past days keep being judged against the targets that applied then.
   - Add fitness goals (fat loss, muscle gain, strength and so on). A goal can be revised, paused or completed, and its history is kept.
3. **Log food.** Use *Foods & Recipes → Log a meal*, type what you ate ("2 chapati, 1 katori dal, 100 g curd"), check the review screen, and save.
4. **Train.** Use *Trainer → Planner* to get a plan, then *Live workout* to log it.

## Food

- **Log a meal.** Type naturally. Quantities can be numbers, fractions or Hindi and Marathi number words. EVOLV understands grams, ml, cups, tbsp and tsp, and household measures such as katori, bowl and piece.
  - If a food has no defined size for that unit, the amount is marked as an **estimate** and you confirm it.
  - If a quantity is missing, saving waits until you enter it.
- **Quick log.**
  - Repeat yesterday, or log a recent meal again with one tap.
  - Log a saved **template**. To create one, use *Save as template* in Log a meal.
- **Find food.** The search tolerates typos and Hindi and Marathi names (dahi, matki, toor).
- **Add a food.** Copy the values from a package label (per 100 g) and, optionally, a portion size.
- **Recipes.**
  - Add ingredients, including the oil, ghee and sugar you actually used, plus the servings and the cooked weight.
  - Editing a recipe creates a new version, so meals you already logged keep their numbers.
- **What can I eat?** Enter the calories you have left and the protein you still need. EVOLV suggests up to five real combinations from your foods, with exact quantities. If nothing fits, it explains why.

The built-in foods come from USDA FoodData Central, which is public domain. Dishes it doesn't include, such as paneer, chapati, idli and poha, are **not invented**. Add them from a label, build them as a recipe, or reuse what you have logged before.

## Training

- **Planner.** Builds a full-body, upper/lower or push/pull/legs plan from your days, time limit, equipment and limitations. It explains every choice, and you can edit everything.
- **Live workout.**
  - Log sets as warm-up, working or drop sets, with reps, load, RPE or RIR, and notes. Mark discomfort if something hurts.
  - Your previous performance and a suggestion for each exercise are shown.
  - The workout survives reloads and crashes. Finish it to save.
- **Suggestions** use double progression: add reps until every set reaches the top of the range, then add the smallest available weight. EVOLV never increases the load after discomfort, after missed sets, or just because you finished the workout.
- **Progress.**
  - Weekly sets per muscle and push/pull balance.
  - Planned vs completed workouts.
  - Personal records per exercise.
  - A deload hint after long streaks without progress.
- **Exercise library.** Setup, steps, breathing, common mistakes, safety cues, alternatives, progressions and regressions. This is general guidance, not medical or physiotherapy advice.

## Body

- **Measurements.** Log weight and measurements (waist, chest, hips). *More measurements* adds neck, shoulders, and left and right arms, thighs and calves. The Body screen shows left/right differences.
- **Trend card.**
  - A smoothed weight line, with outliers flagged.
  - A robust weekly rate with a 90% range, for a window of 28, 90, 180 or 365 days.
  - A plateau check that says when there isn't enough data yet.
  - A hypothetical 12-week range.
  - BMR estimates.
- **Maintenance estimate** (on Goals). Once there's enough evidence, EVOLV estimates your maintenance calories from your intake and weight trend. It shows the evidence and its uncertainty. **Your targets change only if you confirm.**

## Sleep, recovery and habits

- **Sleep & Wellness.** Shows duration, bedtime and wake-time consistency, stages and naps. Apple Health sources are never added together, and your manual entries take precedence.
- **Recovery.** Compares today with *your own* last 28 days: sleep, resting heart rate, HRV, training load, and your energy and soreness ratings. It lists which inputs are missing. It is **not a medical measurement**.
- **Habits & Challenges.** Create habits that are daily, on weekdays or a number of times a week. Mark rest days; they never break a streak.
- **Step challenge.** Enter a target and dates (and, optionally, friends' totals) to see the daily average you need and your projected total.

## Understanding your data

- **Insights.** Each card states an observation and the evidence behind it, and *How this was calculated* shows the method, sample size, confidence and limitations. You can dismiss a card, snooze it, mark it helpful, or mark it not relevant (hidden for 30 days).
- **Patterns** (in Insights). Associations in your own data, such as sleep and training volume. Each is graded exploratory or reliable, and always labelled "not cause and effect".
- **What if.** Compare your current routine with a scenario (calories, steps, training days, adherence) as projected weight ranges. It never changes your real goals or records.
- **Ask EVOLV.** For example:
  - "How much protein did I eat yesterday?"
  - "What is my best bench press?"
  - "Compare this week with last week"
  - "Which day of the week do I usually miss workouts?"

  Follow-ups such as "and last week?" work too. If it doesn't understand a question, it lists what it can answer.
- **Today, and reviews.** Morning and evening summaries, plus weekly, monthly and yearly reviews built from your numbers.

## Your data

- **Data Management.** Download a full backup (JSON) and export CSV. To restore a backup, EVOLV first shows what the backup contains next to what your account has now.
- **Saving without a connection** (Settings). Off by default. When it's on, changes made offline are kept on this device and sent when you reconnect. If the same record changed elsewhere, you choose which version to keep.
- **Delete account** (Account). Download a backup first, then type `DELETE MY ACCOUNT`. Everything is removed and you are signed out.
- **Sign out on shared devices.** Signing out removes this account's drafts and queued changes from the device.

## Limits worth knowing

- Estimates are only as good as your logging. Days with incomplete logs are excluded from averages, and coverage is shown.
- Forecasts and simulations are ranges based on assumptions, not promises.
- EVOLV does not diagnose anything and is not a medical device.
- The V3 screens are on the website. The iPhone app keeps its existing features and Apple Health sync.
