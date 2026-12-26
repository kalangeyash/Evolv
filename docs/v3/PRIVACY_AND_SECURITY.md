# EVOLV V3: Privacy and security

EVOLV stores personal fitness and health information, so all of it is treated as sensitive. This document states what the code actually guarantees, how that was verified, and what it does **not** guarantee.

> **No regulatory compliance is claimed.** No formal assessment has been made against HIPAA, GDPR, DPDP (India) or any other regime. The sections below describe engineering controls only.

## Guarantees

| Area | Control | Verified by |
|---|---|---|
| **Account isolation** | Row Level Security (RLS) on every table, V2 and the 10 V3 tables, with owner-only policies. `enforce_owner` sets `user_id` from `auth.uid()` and blocks changes to it. Child rows use composite foreign keys `(parent_id, user_id)`, so they cannot attach to another account's parent. | `security.cloud.test.ts` (16 cases: read, update, delete, insert and overwrite by id, giving a row away, anonymous access, composite FKs, idempotency keys per user, `sync_state` writes, the service key being refused) and `v3-schema.cloud.test.ts` (every V3 table private to its owner). Both run against the local Supabase stack with synthetic accounts. |
| **Writes** | All writes go through `evolv_apply`, which is `security invoker` (so RLS applies) and accepts only tables on a hardcoded allowlist. User input is never turned into SQL. The assistant uses a closed `StructuredQuery` and runs over data already loaded. | Cloud tests; assistant unit tests |
| **Secrets** | Only the Supabase URL and the **publishable** key go into the static bundle. `scripts/check-env.mjs` fails the build if a secret or service-role key is supplied. No secrets are committed (`.env*` is git-ignored). | `check-env` runs on every build; the security cloud test confirms the browser client refuses a service key |
| **Where data can go** | The Content-Security-Policy `connect-src` allows only `'self'` and this build's Supabase origin, so even injected script cannot post records anywhere else. There is no analytics, no third-party script and **no AI service**. Validation runs in Zod's jitless mode, so the CSP needs no `unsafe-eval`. | `src/lib/security/csp.ts`; e2e fails on any console error, which includes CSP violations, in Chromium, WebKit and Firefox |
| **No third-party AI** | Every V3 intelligence feature is local TypeScript. Health records are never sent to OpenAI, Gemini, Anthropic or any other AI service. The V2 Gemini flow is unchanged: the **user** pastes a report they produced themselves, and EVOLV never calls Gemini. | Code search: no AI SDKs in `package.json`, no network calls outside Supabase (enforced by the CSP) |
| **Sessions** | Supabase Auth with refresh tokens. An expired session surfaces as "sign in required". The outbox stops on 401. | V2 tests; outbox tests |
| **Local data on the device** | Every V3 local key is account-scoped (`evolv:<uid>:…`): the workout draft and the offline preference. The offline outbox is in IndexedDB, with entries tagged by user. **Sign-out runs `clearLocalAccountData` before `signOut`**, which deletes those keys and purges the outbox. Query caches are cleared whenever the user id changes. | Unit test (`accountKeys`); e2e "signing out removes this account's workout draft from the device" |
| **Exports and backups** | Generated in the browser and downloaded directly. Nothing is uploaded to any third party. A restore validates the file (Zod schema, format version, a 40 MB cap) and shows a preview of counts before anything is written. | `backup.cloud.test.ts`; e2e backup → clean account → restore |
| **Imports** | Report text and JSON are parsed by deterministic parsers, with no `eval` and no HTML rendering. Values are range-checked and totals cross-checked before the preview. Nothing is written until the user confirms. | Parser tests, including malformed reports. There is no explicit input size cap for pasted reports yet (backups are capped at 40 MB); see FINAL_AUDIT. |
| **Account deletion** | Settings → Account → Delete account. The user is offered an export first, must type `DELETE MY ACCOUNT`, and then `evolv_delete_account` removes the auth user. Every row is removed by cascade, local data is cleared, and the user is signed out. | `v3-schema.cloud.test.ts` (rows gone only with the exact phrase); e2e "account deletion needs the phrase" |
| **Data deletion** | V2 "Delete all data", per-record deletes, and Apple Health data deleted from the Sync Center | V2 tests |
| **Optional integrations need consent** | Offline saving is off by default. Apple Health requires the iOS permission sheet and an explicit "Connect" for each account. No local AI model is downloaded. | — |
| **Photos** | Progress photos are **not implemented**, so EVOLV stores and uploads no photos. | — |
| **Dependencies** | `pnpm audit --prod`: no known vulnerabilities (26 Dec 2026). V3 added **no** runtime dependencies. | Command output |

## Limitations

- **Data at rest** is protected by Supabase's managed Postgres, which encrypts disks. EVOLV does not add end-to-end encryption, so the project's operators (and Supabase) could technically read the data.
- **`'unsafe-inline'` scripts** are needed by the Next.js static export's bootstrap. `frame-ancestors` cannot be set from a meta tag, and GitHub Pages cannot send headers, so clickjacking protection is limited.
- **Shared devices.** IndexedDB and `localStorage` are readable by anyone using the same browser profile while the user is signed in. Sign out on shared devices.
- **Browser eviction** may delete queued offline changes before they sync (see OFFLINE_SYNC.md).
- **Email sign-up and rate limits** are configured in the Supabase dashboard and are not enforced by this repository. `NEXT_PUBLIC_EVOLV_ALLOW_SIGNUP=false` hides sign-up in the UI only. The server-side setting must also be turned off.
- **Free-plan backups.** The Supabase Free plan has no point-in-time recovery. Users should keep their own JSON backups (the app reminds them).
- **The iPhone app** stores only sync anchors, settings and the auth session (in the Keychain). It has not been reviewed on a physical device in this work.
