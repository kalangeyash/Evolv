# EVOLV

**Your Body. Your Data. Your Evolution.**

EVOLV is a private, cloud-synced personal fitness and nutrition intelligence platform. Paste the daily food journal Gemini writes from your meal photos, and EVOLV turns it into a structured, searchable history of nutrition, Apple Watch activity, workouts, weight and body measurements, with analytics built only from your real records.

- One private account; the same data on Mac, Windows, iPhone, Android and any modern browser.
- Data lives in your own Supabase (PostgreSQL) project, protected by Row Level Security on every table.
- No paid services, no AI APIs, no trackers. Free Plan Supabase plus GitHub Pages: ₹0 a month.
- Installable as a PWA. The app shell loads offline; viewing and saving data needs a connection.

## Quick start

```bash
pnpm install
pnpm db:start                   # local Supabase in Docker
cp .env.example .env.local      # fill in from `pnpm exec supabase status`
pnpm dev                        # http://localhost:3000
pnpm test                       # unit tests
pnpm test:cloud                 # auth, RLS, sync, migration, backup against real Supabase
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

Nutrition figures in EVOLV are estimates from photo-based reports. EVOLV is not a medical device and gives no medical advice.
