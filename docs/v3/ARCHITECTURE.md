# EVOLV V3: Architecture

V3 keeps the V2 architecture (see the root [ARCHITECTURE.md](../../ARCHITECTURE.md)) and adds a layer of pure domain modules on top of it. Every calculation runs on the device. There is no EVOLV server and no AI service.

## System overview

```mermaid
flowchart LR
  subgraph Device["User's device"]
    UI["Next.js static app<br/>(React 19, TanStack Query)"]
    Domain["Pure domain modules<br/>src/lib/** (TypeScript)"]
    IDB[("IndexedDB<br/>offline outbox<br/>(opt-in, per account)")]
    LS[("localStorage<br/>workout draft, prefs<br/>(per account)")]
    SW["Service worker<br/>(static shell only)"]
    iOS["EVOLV Sync (iOS)<br/>SwiftUI + JavaScriptCore"]
    HK[("HealthKit")]
  end
  subgraph Supabase["Supabase (Free plan)"]
    Auth["Auth"]
    PG[("Postgres 17<br/>RLS on every table")]
    RPC["evolv_apply()<br/>batched, idempotent writes"]
  end
  Pages["GitHub Pages<br/>(static files)"] --> UI
  UI --> Domain
  iOS -->|"same domain code,<br/>bundled evolv-core.js"| Domain
  HK --> iOS
  UI -->|"reads (RLS)"| PG
  UI -->|"writes"| RPC --> PG
  UI <--> Auth
  iOS --> RPC
  UI <--> IDB
  UI <--> LS
  SW -.-> UI
```

## Layers

| Layer | Where | Rule |
|---|---|---|
| Screens | `src/components/views/*`, `src/components/v3/*` | Render data and call repositories through `useAction`. No calculations beyond formatting. |
| Hooks | `src/hooks/use-data.ts`, `src/hooks/use-v3.ts` | Typed, cached reads (`useCloud`). `usePersonalData` assembles the inputs every V3 screen shares. |
| Domain | `src/lib/{analytics,body,coach,habits,intelligence,nutrition,patterns,profile,recovery,simulator,stats,training,assistant}` | Pure functions, with no I/O and no clock reads (callers pass `today` / `now`). Unit-tested, and shared with iOS. |
| Repositories | `src/lib/db/repos.ts` (V2), `src/lib/db/repos-v3.ts` | Validate, then write through one `Tx` batch per user action. |
| Cloud adapter | `src/lib/cloud/{read,tx,tables}.ts` | Mapping between camelCase and snake_case, `evolv_apply` RPC, conflicts (`EV409`), retries, the offline sink. |
| Platform | `src/native/core.ts`, `ios/*`, `scripts/generate-sw.mjs` | HealthKit, the iOS bridge and the service worker. |

Domain modules never import React or Supabase, which is what lets the iOS app run them inside JavaScriptCore. The domain modules are pure, so the parity check (`pnpm build:ios-core --check` plus `swift run evolv-sync-checks`) shows that the bundled copy is current and that it decodes every screen.

## Authentication flow

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web app
  participant A as Supabase Auth
  participant D as Postgres (RLS)
  U->>W: email + password
  W->>A: signInWithPassword
  A-->>W: session (JWT, refresh token)
  W->>D: reads/writes with the JWT
  D-->>W: only rows where user_id = auth.uid()
  U->>W: Sign out
  W->>W: clearLocalAccountData(uid): draft, prefs, offline queue
  W->>A: signOut
  W->>W: query cache cleared, redirect to /login
```

## Import processing (V2, unchanged in shape)

```mermaid
flowchart TD
  T["Pasted report<br/>(text or Gemini JSON)"] --> P["Parser<br/>src/lib/parser"]
  P --> V["Validation + preview<br/>(day, meals, totals, warnings)"]
  V -->|user confirms| ID["Deterministic ids<br/>derivedUuid(report, entry)"]
  ID --> DUP{"Already imported?"}
  DUP -->|same report| CH["Choose: merge / replace / skip"]
  DUP -->|new| TX["One Tx batch → evolv_apply"]
  CH --> TX
  TX --> DB[("Postgres")]
```

Deterministic ids (BUG-008) make re-imports and races idempotent. The same report always produces the same row ids, so a second import cannot create duplicates.

## Recommendation generation

```mermaid
flowchart LR
  R["Records<br/>(food, weight, workouts,<br/>sleep, health samples)"] --> F["Feature prep<br/>nutritionSeries, dailyWeights,<br/>sleepNights, recovery days"]
  F --> V2["V2 rules<br/>generateInsights"]
  F --> V3["V3 rules<br/>logging, weekend, trend,<br/>maintenance, training,<br/>strength, sleep, recovery"]
  F --> PAT["Pattern discovery<br/>(pre-declared hypotheses)"]
  V2 --> M["Merge + de-duplicate<br/>(shared keys)"]
  V3 --> M
  PAT --> M
  M --> FB["Apply feedback<br/>dismiss / snooze / irrelevant / helpful"]
  FB --> UI["Insight cards<br/>evidence · method · limitations"]
```

## Assistant query processing

```mermaid
flowchart LR
  Q["Question text"] --> N["Normalise, synonyms,<br/>fuzzy terms"]
  N --> I["Intent + metric +<br/>date range extraction"]
  I -->|ambiguous| C["Clarifying options"]
  I -->|unsupported| U["List of what it can answer"]
  I --> S["StructuredQuery<br/>(allowlisted fields only)"]
  S --> A["answerQuery()<br/>over already-loaded records"]
  A --> O["Text + table + chart + links"]
```

The question text never reaches the database. `StructuredQuery` holds only enum values and dates, and the answer is computed from records the screen already loaded through RLS-protected reads.

## Data flow per screen

All V3 screens read through `usePersonalData(days)`. It makes one bounded set of queries (the last *N* days, 120 by default and 400 on Today), shared through the query cache, and derives:

- `assistant`: an `AssistantData` with nutrition series, food, goals, activity, weights, sessions/exercises/sets and sleep nights.
- `engine`: an `EngineInput` (the above, plus `now`, recovery, feedback and maintenance in use).
- `recovery`: `RecoveryDay[]` from sleep, resting HR, HRV, training load and wellness check-ins.
- `plan` / `activePlan`: the active workout plan.

Writes go through the repositories, and every user action is one `Tx`. The RPC emits `tablesChanged`, which invalidates the matching queries.

## Key design decisions

| Decision | Why | Trade-off |
|---|---|---|
| Deterministic algorithms instead of an LLM | No inference cost, explainable, testable, private | Fewer phrasings understood. The assistant says what it can answer. |
| Domain code shared with iOS through a JS bundle | One implementation of every calculation | The bundle has to be rebuilt; CI checks it (`--check`). |
| Additive schema (no column drops) | V2 data and V2 backups keep working | Some V2 fields overlap with V3 fields (for example, free-text diet vs diet type). |
| Derived values recomputed, not stored | Reproducible, nothing to migrate, always reflects corrections | CPU on the device (measured: [PERFORMANCE.md](PERFORMANCE.md)). |
| Offline queue opt-in | Queued writes are not visible in charts until synced, and users should choose that | Without it, edits need a connection (the V2 behaviour). |
| Fitness goals separate from nutrition target versions | V2 `goal_versions` already power historical adherence. Fitness goals have a lifecycle (pause, complete). | Two "goal" concepts, labelled separately in the UI. |
