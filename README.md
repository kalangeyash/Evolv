# EVOLV

**Your Body. Your Data. Your Evolution.**

EVOLV is a private personal fitness and nutrition platform. Log food by typing it ("2 chapati, 1 katori dal") or by pasting the daily journal Gemini writes from your meal photos. Train with a planner and a live workout log, and track body, sleep, recovery and habits. Every number EVOLV shows, and every suggestion it makes, comes from your own records, and you can see how each one was calculated.

- One private account, with the same data on Mac, Windows, iPhone, Android and any modern browser. There is a native iPhone app with Apple Health sync.
- Data lives in your own Supabase (PostgreSQL) project, protected by Row Level Security on every table.
- **No AI APIs, no paid services, no trackers.** The meal parser, meal suggestions, adaptive maintenance, recovery, pattern discovery, what-if simulator and the "Ask EVOLV" assistant are deterministic code that runs on your device. Hosting uses the Supabase Free plan and GitHub Pages, which have limits: see [docs/v3/COST_ANALYSIS.md](docs/v3/COST_ANALYSIS.md).
- Installable as a PWA. The app shell loads offline, and saving changes without a connection is available as an opt-in setting.

### What's in V3

| Area | Features |
|---|---|
| Today | Calories and macros remaining, the planned workout, recovery, weight trend, top insights, morning and evening summaries, weekly, monthly and yearly reviews |
| Food | USDA reference foods (public domain), your labels and versioned recipes, fuzzy search with Hindi and Marathi aliases, a typed-meal parser with a review step, quick log and templates, "What can I eat?" suggestions within your remaining calories and protein |
| Training | Exercise library with guidance, a deterministic planner, live workout with crash recovery, double-progression suggestions, weekly sets per muscle, PRs, deload hints |
| Body | Robust weight trend with a 90% range, plateau check, forecast ranges, BMR, adaptive maintenance (applied only after you confirm), left/right measurements |
| Recovery and sleep | Comparison with your own 28-day baseline, listing missing inputs; sleep consistency and naps |
| Understand | Insights with evidence and feedback, statistically corrected patterns, What if, Ask EVOLV |
| Habits | Habits with streaks that respect rest days, challenges, a step challenge calculator |
| Data | Backups with a restore preview, CSV, account deletion with export first |

The V3 screens are on the website; the iPhone app keeps its V2 features. Details are in [docs/v3/FEATURE_INVENTORY.md](docs/v3/FEATURE_INVENTORY.md), and what is deferred is in [docs/v3/FINAL_AUDIT.md](docs/v3/FINAL_AUDIT.md).

## Quick start

```bash
pnpm install
pnpm db:start                   # local Supabase in Docker
cp .env.example .env.local      # fill in from `pnpm exec supabase status`
pnpm dev                        # http://localhost:3000
pnpm test                       # unit tests
pnpm test:cloud                 # auth, RLS, sync, migration, backup against real Supabase
pnpm test:e2e                   # Playwright on 8 browser/device profiles (see docs/v3/TESTING.md)
pnpm perf                       # engine timings on 30-day to 10-year synthetic data
```

Deploying and connecting your own Supabase project: see [DEPLOYMENT.md](DEPLOYMENT.md).

## Documentation

| File | Contents |
|---|---|
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | What is done, tested, pending, and known issues |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Structure, data flow, key decisions |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | PostgreSQL tables, RLS policies, functions, sync, backup format |
| [IMPORT_FORMAT.md](IMPORT_FORMAT.md) | What the report parser understands |
| [TESTING.md](TESTING.md) | Test suites and how to run them |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Supabase setup, GitHub Pages deployment, Free Plan limits, moving v1 data |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [docs/3d-exercises/](docs/3d-exercises/) | Interactive 3D exercise demonstrations: [architecture](docs/3d-exercises/ARCHITECTURE.md), [where they appear](docs/3d-exercises/INTEGRATION.md), [mapping](docs/3d-exercises/EXERCISE_MAPPING.md), [asset pipeline](docs/3d-exercises/ASSET_PIPELINE.md), [offline](docs/3d-exercises/OFFLINE_SUPPORT.md), [performance](docs/3d-exercises/PERFORMANCE.md), [testing](docs/3d-exercises/TESTING.md), [licensing](docs/3d-exercises/LICENSING.md), [updating](docs/3d-exercises/UPDATING_UPSTREAM.md), [final audit](docs/3d-exercises/FINAL_AUDIT.md) |
| [docs/v3/](docs/v3/) | V3 design and status: [architecture](docs/v3/ARCHITECTURE.md), [database](docs/v3/DATABASE_DESIGN.md), [algorithms](docs/v3/ALGORITHMS.md), [nutrition](docs/v3/NUTRITION_ENGINE.md), [training](docs/v3/TRAINING_ENGINE.md), [recovery](docs/v3/RECOVERY_ENGINE.md), [intelligence](docs/v3/INTELLIGENCE_ENGINE.md), [offline](docs/v3/OFFLINE_SYNC.md), [privacy](docs/v3/PRIVACY_AND_SECURITY.md), [testing](docs/v3/TESTING.md), [performance](docs/v3/PERFORMANCE.md), [user guide](docs/v3/USER_GUIDE.md), [progress](docs/v3/PROGRESS.md), [final audit](docs/v3/FINAL_AUDIT.md) |

Nutrition figures are estimates: from photo-based reports, labels, or USDA reference values for the amounts you enter. Recovery, forecasts and simulations summarise your own data and are not measurements or predictions. EVOLV is not a medical device and gives no medical advice.
