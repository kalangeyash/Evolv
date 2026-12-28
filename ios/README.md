# EVOLV for iPhone

The native EVOLV app. It does what the website does, with the same account and data, and also reads Apple Health (HealthKit, read only), which a website cannot. Everything you log in the app appears on the website and the other way round.

The Xcode target and Swift package keep their original names (`EVOLVSync`, `EVOLVSyncKit`) so signing, the bundle id and existing installs are unaffected; the name on the Home Screen is **EVOLV**.

## What the app does

| Tab | Website equivalent | |
|---|---|---|
| **Today** | Overview | Calories ring and macro targets, intake through the day, quick logging (food, import, weigh-in, workout), meals, activity rings, weight trend, the day's workouts, observations, Apple Health prompt |
| **Journal** | Food Journal | Meals by category with macros and provenance; add, edit (imported entries keep their original values and are marked corrected), delete, log again, frequent foods; the day's reports; "use the sum of entries" when a report's totals were chosen |
| **Import** | Import Report | Paste Gemini's reply (`evolv.v1`/`v2` JSON) or a text report; preview with entry toggles and plan status (insert / update / kept correction / duplicate), add-to-day or replace, total checks, weigh-in choice, extras; import history with the original text, Gemini's analysis and delete |
| **Training** | Training | Sessions by month with exercises and sets, editor with the exercise library, personal records with estimated 1RM progression, sessions per week, sets per muscle group; Apple Watch workouts matched to logged sessions; **exercise guides in 3D** (iOS 18+; written guides on iOS 17), also from the workout editor, details, picker and records |
| **More** | everything else | Nutrition (day / week / month), Activity (reconciled with Apple Health, manual rings), Body (weigh-ins, measurements, 7-day average, trend, BMI), Sleep & Recovery, Insights and energy balance, History calendar, Goals (versioned targets), Profile, **Apple Health** (connect, history import, Sync Now, sync history, failed syncs, settings), Account (change password, sign out here or everywhere), Data & export (JSON backup, CSVs), 3D demonstrations (preferences, downloads, licences), Settings |

Not in the app (use the website): restoring a backup, moving EVOLV 1.x browser data, printable reports, deleting all data.

## How it works

```
SwiftUI views (ios/EVOLVSync)
   │  DataStore.load / save ("screen.day", "food.add", "import.commit", …)
   ▼
CoreEngine (EVOLVSyncKit) ── JavaScriptCore ── evolv-core.js  ← src/lib (repos, parser, import, analytics, health)
   │                                              │
   │  host.request(PostgREST path)                │  same Tx / evolv_apply transactions as the website
   ▼                                              │
CoreHTTP ── AuthClient (Keychain session, refresh) ── Supabase (Row Level Security)
SyncEngine (Apple Health → evolv_health_* RPCs) ─────┘
```

- **One domain layer.** The website's TypeScript (`src/lib`) is bundled with `src/native/core.ts` into `Resources/evolv-core.js` and runs in JavaScriptCore. Validation messages, the Gemini importer and its merge rules, totals, targets, insights and Apple Health reconciliation are the website's own code, so the two cannot drift.
- **The app owns the network and the session.** `src/native/supabase-shim.ts` replaces supabase-js inside the bundle and sends each PostgREST request to Swift (`CoreHTTP`), which adds the publishable key and the user's access token (refreshed once on a 401) and only allows `rest/v1/` paths. Tokens never enter JavaScript.
- **Nothing is cached on the device.** Like the website, the cloud database is the only copy; screens reload after every save, on pull to refresh and when the app returns to the foreground.

After changing anything in `src/lib` or `src/native`, regenerate and commit the bundle (CI fails otherwise):

```bash
pnpm build:ios-core          # writes ios/EVOLVSyncKit/Sources/EVOLVSyncKit/Resources/evolv-core.js
pnpm build:ios-core --check  # what CI runs
```

```
ios/
  EVOLVSync.xcodeproj         Xcode 16 project (synchronized folders, local package)
  project.yml                 XcodeGen fallback that regenerates the same project
  scripts/typecheck-app.sh    Type-checks the app target without Xcode (macOS SDK)
  Config/
    EVOLVSync.xcconfig        Public build settings (bundle id, website URL)
    Local.xcconfig.example    Copy to Local.xcconfig (git-ignored): Supabase URL + publishable key, team id
  EVOLVSync/                  App target (SwiftUI)
    App/                      @main app and tabs, AppModel (account + Apple Health), DataStore (EVOLV Core calls),
                              AppDelegate (observers + BGTask), AppEnvironment, Platform
    Views/                    Auth, Today, Food (Journal + editor), Import, Training, Body & Activity, Analytics
                              (Nutrition, Sleep, Insights, History), More (Goals, Profile, Account, Data, Settings,
                              Apple Health), Apple Health onboarding / dashboard / history, Components, Theme
    Info.plist                HealthKit usage text, evolv:// URL scheme, BGTask id, background fetch
    EVOLVSync.entitlements    HealthKit + HealthKit background delivery
    PrivacyInfo.xcprivacy     Privacy manifest
    Assets.xcassets           App icon (EVOLV mark), accent and launch colours
  EVOLVSyncKit/               Swift package: everything testable
    Sources/EVOLVSyncKit/     Configuration, Keychain, Supabase Auth (sign in / up, reset, password), REST/RPC client,
                              CoreEngine (JavaScriptCore host) + CoreModels, HealthKit catalog + reader, SyncEngine,
                              SyncStore, background delivery, NetworkMonitor; Resources/evolv-core.js (generated)
    Sources/EVOLVSyncKitChecks/  Fakes (HealthKit store, EVOLV server, Supabase, HTTP) and 45 checks
    Sources/evolv-sync-checks/   `swift run evolv-sync-checks`
    Tests/                    XCTest wrapper running the same checks (`swift test`, Xcode)
```

## Requirements

| | |
|---|---|
| Mac | macOS with **Xcode 16 or newer** (the project uses Xcode 16 synchronized folders). Xcode 26 was current when this was written. |
| iPhone | **iOS 17.0 or later**, physically connected or on the same network. The 3D demonstrations need iOS 18. HealthKit has no real data in the Simulator, and background delivery cannot be tested there. |
| Apple ID | **Free Apple ID:** run on your own iPhone from Xcode. The app expires after 7 days and must be reinstalled, and the free "Personal Team" may not offer every capability. **Apple Developer Program** (US$99/year, or local equivalent): needed for TestFlight, the App Store and builds that do not expire. Background delivery and distribution are not free. |
| Supabase | The same project as the website, with migration `20261201000000_apple_health.sql` applied (see ../DEPLOYMENT.md). |

## 1. Configure

```bash
cd ios
cp Config/Local.xcconfig.example Config/Local.xcconfig
```

Fill in `Config/Local.xcconfig`:

- `EVOLV_SUPABASE_URL`: the website's `NEXT_PUBLIC_SUPABASE_URL` (write `https:/$()/xxxx.supabase.co`, because `//` starts a comment in xcconfig files).
- `EVOLV_SUPABASE_PUBLISHABLE_KEY`: the website's publishable key (`sb_publishable_…`) or legacy anon key. **Never the secret or service_role key**: the app refuses to start with one, and it would bypass Row Level Security.
- `DEVELOPMENT_TEAM`: your Team ID (Xcode → Settings → Accounts), or pick the team in Signing & Capabilities.
- Optional `EVOLV_BUNDLE_ID`: the default is `io.github.kalangeyash.evolv.sync`. It must be unique to your developer account.

The publishable key is public by design (it is also in the website's JavaScript). Security comes from RLS and the user's own sign-in. Users never type or copy keys or tokens.

## 2. Signing and capabilities

1. Open `ios/EVOLVSync.xcodeproj` in Xcode. The local package `EVOLVSyncKit` resolves automatically.
2. Target **EVOLVSync → Signing & Capabilities**: choose your team; keep "Automatically manage signing".
3. Check that **HealthKit** is listed with **Background Delivery** ticked. Both come from `EVOLVSync.entitlements` and enable the App ID capability on first build. Leave Clinical Health Records off.
4. Background Modes → **Background fetch** comes from Info.plist (`UIBackgroundModes: fetch`; used by the BGAppRefreshTask `com.evolv.sync.refresh`).
5. Deployment target: iOS 17.0. Device family: iPhone.

If Xcode reports a problem with the project file (it was written by hand and could not be opened in Xcode here), regenerate it: `brew install xcodegen && cd ios && xcodegen` (uses `project.yml`).

## 3. Install on your iPhone

1. iPhone: Settings → Privacy & Security → **Developer Mode** on (iOS asks after the first install from Xcode).
2. Connect the iPhone, select it as the run destination, press **Run** (⌘R).
3. With a free Apple ID, trust the developer certificate: Settings → General → VPN & Device Management.
4. In the app: **Sign in** with your EVOLV email and password (or create an account). A new account gets the website's default profile, targets and exercise library. Today opens.
5. Apple Health (optional): **More → Apple Health** → choose categories → Apple's permission sheet → choose history range → the import runs with progress → sync dashboard. On the website, Integrations shows the iPhone as connected.

## 4. TestFlight and App Store

1. Apple Developer Program membership (paid). App Store Connect → New App with the bundle id.
2. Xcode → Product → **Archive** (Any iOS Device) → Distribute App → App Store Connect → Upload.
3. TestFlight: add yourself as an internal tester and install from the TestFlight app. Builds last 90 days.
4. App Store review for HealthKit apps needs: a privacy policy URL; a clear purpose string (already in Info.plist); App Privacy answers matching `PrivacyInfo.xcprivacy` (Health & Fitness and email, linked to you, used for app functionality, no tracking); and HealthKit data must not be used for advertising or sold (it is not). Reviewers need a test account: create one on the website.
5. Export compliance: the app uses only standard HTTPS (`ITSAppUsesNonExemptEncryption = NO`).

## 5. Deep links

The website's **Open EVOLV on iPhone** button opens `evolv://sync`, which brings the app forward and runs an Apple Health sync. `evolv://import` opens the Import tab (handy from a Shortcut after copying Gemini's reply). If the app is not installed, the website shows setup instructions instead. Universal Links would need `/.well-known/apple-app-site-association` at the root of a domain you control; a GitHub Pages project site (`…github.io/Evolv/`) cannot serve one. With a custom domain, add that file and `applinks:your.domain` under Associated Domains.

## 6. Tests

| What | Command | Needs |
|---|---|---|
| Sync engine, auth, API client, models, persistence, and the EVOLV Core bridge in JavaScriptCore (50 checks with fake HealthKit, fake EVOLV server and fake Supabase) | `cd ios/EVOLVSyncKit && swift run evolv-sync-checks` | Command Line Tools |
| The bundled EVOLV Core in a bare JS context against an in-memory PostgREST (account set-up, food, weight, workouts, PRs, Gemini import, offline, every screen) | `pnpm exec vitest run src/native` | Node |
| Committed bundle matches `src/` | `pnpm build:ios-core --check` | Node |
| App target type-checks (all SwiftUI screens) | `ios/scripts/typecheck-app.sh` | Command Line Tools |
| Same checks under XCTest | `swift test` (or Xcode → EVOLVSyncKit scheme → Test) | Xcode |
| Server contract the app relies on (real Supabase: RPCs, RLS, idempotency, anchors, disconnect, delete, isolation) | `pnpm db:start && pnpm test:cloud` (`src/lib/health/health.cloud.test.ts`) | Docker |
| Website with uploaded Apple Health data (desktop, Android, Safari, iPhone WebKit) | see ../TESTING.md (`e2e/apple-health.spec.ts`) | Docker, Playwright |
| The 3D demonstrations on screen in the iOS Simulator: they move, follow their controls, survive rotation and backgrounding, and leave a half-typed workout alone | `ios/scripts/ui-tests.sh` (local Supabase and a local website build; see the script) | Xcode, Docker |
| CI | `.github/workflows/ios.yml`: bundle check and core tests, kit checks, app type-check, and an unsigned iOS Simulator build with Xcode | |

The checks cover:

- local days in the profile timezone
- refusal of secret keys
- JSON wire format equal to the SQL column names
- paged first import, with the anchor moving only after the server confirms
- no duplicates on repeated Sync Now
- a failed upload keeping the anchor and losing nothing
- a lost response not applied twice
- recovery from a corrupt anchor
- offline outbox and backoff
- the locked device
- per-type failures
- deletions, and a window recompute for daily totals
- vanished days removed rather than zeroed
- updates
- workouts with no invented sets
- website disconnect and delete (reset generation)
- switching accounts on the same iPhone
- disconnecting while offline
- reusing server anchors after a reinstall only when they cover the chosen history
- background deadline continuation
- no overlapping runs
- batch splitting
- the backoff schedule
- state persistence
- the Keychain session
- serialized refresh-token rotation, and session end on a rejected refresh token
- mapping of server error codes
- no user id in payloads

## 7. Physical-device test plan

**None of these have been performed yet.** This code was written and verified on a Mac without an iPhone (the 3D demonstrations and the screens around them also in the iOS 27 Simulator, `ios/scripts/ui-tests.sh`): the core compiles against HealthKit and JavaScriptCore and passes its checks, the bundled EVOLV Core passes its tests, and the SwiftUI views type-check. The items below need a real iPhone (ideally with an Apple Watch). Record the date, device, iOS version and result for each.

| # | Test | Expected |
|---|---|---|
| 1 | Build and run on device; first launch | Welcome screen ("EVOLV"); no crash; dark EVOLV theme |
| 2 | Sign in with wrong password, then correct | "The email or password is incorrect."; then Today |
| 3 | More → Apple Health → Connect: leave some categories off; on Apple's sheet deny one type | Only chosen types requested; app does not claim the denied type is connected; it simply gets no data |
| 4 | Import "Last 30 days" | Progress per type; counts confirmed; website Integrations shows the iPhone, history, and counts by category |
| 5 | Compare with the Health app for 3 days | Steps, active / resting energy, exercise and stand match Health (Health's own totals, iPhone + Watch not doubled); weight, resting HR, HRV, VO2 max, sleep stages match |
| 6 | Sync Now twice with no new data | "No new data"; no duplicates on the website |
| 7 | Add a weight in Health → Sync Now | Appears on Body Analytics (website) within seconds of the sync, without reload |
| 8 | Delete that weight in Health → Sync Now | Disappears from EVOLV; EVOLV's own weigh-ins untouched |
| 9 | Record an Apple Watch workout, also log it in EVOLV with sets | Training shows it once, with sets, annotated with the watch data |
| 10 | Airplane mode → Sync Now → back online | "Offline"; later run uploads everything; Sync history shows both runs |
| 11 | Kill the app during the first import → reopen | Import continues where it stopped; no duplicates |
| 12 | **Background delivery:** close the app, walk for 10 min / record a workout / weigh in, wait (up to a few hours), lock the phone | Without opening the app, new data appears on the website; Sync history shows "Background" runs. Note the delays observed |
| 13 | Restart the iPhone, do not unlock, then unlock | No uploads while locked ("Waiting for unlock"); resumes after unlock |
| 14 | Low Power Mode / Background App Refresh off | Background runs delayed or stopped; Sync Now and opening the app still work |
| 15 | Website → Integrations → Disconnect | Next app run shows "Disconnected from EVOLV"; no further uploads |
| 16 | Website → Delete imported records (keep connected) | Records gone; next app run re-imports history ("imported again" message) |
| 17 | App → Settings → Disconnect; Sign out | Observers and background delivery stop; website shows disconnected |
| 18 | Sign in as a second EVOLV account on the same iPhone | Starts clean; nothing from the first account is uploaded into the second |
| 19 | Website on the iPhone in Safari → Open EVOLV Sync | App opens and syncs; with the app deleted, the website shows setup instructions |
| 20 | Delete and reinstall the app, reconnect with the same or shorter history | Reuses server anchors (fast, no re-upload); with a longer history, re-reads it without duplicates |
| 21 | Travel / change iPhone time zone | Days stay in the EVOLV profile timezone |
| 22 | Settings → Health → Data Access & Devices → EVOLV Sync: turn a type off | That type stops receiving data; app does not report it as granted |

| 23 | Fresh install, **Create an account** with a new email | Confirmation email (or straight in if confirmation is off); after confirming, sign in → Today with default targets (2,250 kcal) |
| 24 | Forgot password from Sign in | Reset email arrives; its link opens the website's reset page |
| 25 | Today: Food → add a meal with a time; Weigh-in; Workout with two exercises and sets | Each appears on Today immediately and on the website within seconds |
| 26 | Journal: edit an imported entry's calories | Saved; shows "Corrected"; the website shows the same correction and keeps the original values |
| 27 | Copy a Gemini reply → Import → Paste & preview → Import; then paste the next reply for the same day | First: "new"; second defaults to "Add to the day", re-sent entry numbers show "Updates the stored entry" |
| 28 | Paste the same reply again | "This exact report was already imported"; Import stays disabled until a choice is made |
| 29 | Import history → open an import → Delete | Everything it added disappears from Journal; manual entries remain |
| 30 | Edit the same food entry on the website, then save the stale copy in the app | "This record was changed on another device…"; nothing overwritten |
| 31 | Airplane mode → add food | "EVOLV could not reach the cloud database. Nothing was saved."; the form stays open |
| 32 | Goals: save new targets effective today | Today uses them; earlier days keep the old targets (check History) |
| 33 | Data & export → Full backup → Save to Files | A JSON file that the website's Data Management can restore |
| 34 | Account → Sign out everywhere | This iPhone returns to Welcome; the website session ends too |
| 35 | iOS 18+: Training → Exercise guides in 3D → an exercise you have not opened | Loads in a few seconds on mobile data; plays smoothly; the phone does not get hot in 5 minutes |
| 36 | Drag, pinch, tap a muscle, full screen, turn the phone | The body follows; one muscle stays coloured; only full screen turns to landscape |
| 37 | Log a workout, type a set, open the cube button, go back; also lock the phone while it is open | The typed set is still there; the movement continues after unlocking |
| 38 | Download an exercise, airplane mode, restart the app while signed in | The downloaded exercise plays from the library |
| 39 | iPhone with iOS 17: open an exercise guide | The text says that 3D needs iOS 18; the guide, muscles and mistakes are readable; nothing crashes |
| 40 | VoiceOver on a demonstration | The scene names exercise, body and muscles; swiping up or down turns it; every button has a name |

Results so far: _not yet run on a device_.
