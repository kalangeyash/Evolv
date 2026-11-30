# EVOLV Sync (iOS companion)

A small native iPhone app that reads Apple Health (HealthKit, read only) and uploads it to your EVOLV account, so it appears on the EVOLV website. Architecture, data model, reconciliation and privacy: [../APPLE_HEALTH.md](../APPLE_HEALTH.md).

```
ios/
  EVOLVSync.xcodeproj         Xcode 16 project (synchronized folders, local package)
  project.yml                 XcodeGen fallback that regenerates the same project
  Config/
    EVOLVSync.xcconfig        Public build settings (bundle id, website URL)
    Local.xcconfig.example    Copy to Local.xcconfig (git-ignored): Supabase URL + publishable key, team id
  EVOLVSync/                  App target (thin SwiftUI layer)
    App/                      @main app, AppDelegate (observers + BGTask), AppModel, AppEnvironment, Platform
    Views/                    Welcome, Sign in, Connect Apple Health, History range, Import progress,
                              Dashboard (Sync Now), History, Failed syncs / retry, Settings / disconnect, Theme
    Info.plist                HealthKit usage text, evolv:// URL scheme, BGTask id, background fetch
    EVOLVSync.entitlements    HealthKit + HealthKit background delivery
    PrivacyInfo.xcprivacy     Privacy manifest
    Assets.xcassets           App icon (EVOLV mark), accent and launch colours
  EVOLVSyncKit/               Swift package: everything testable
    Sources/EVOLVSyncKit/     Configuration, Keychain, Supabase Auth client, REST/RPC client, HealthKit
                              catalog + reader, SyncEngine, SyncStore, background delivery, NetworkMonitor
    Sources/EVOLVSyncKitChecks/  Fakes (HealthKit store, EVOLV server, HTTP) and 36 checks
    Sources/evolv-sync-checks/   `swift run evolv-sync-checks`
    Tests/                    XCTest wrapper running the same checks (`swift test`, Xcode)
```

## Requirements

| | |
|---|---|
| Mac | macOS with **Xcode 16 or newer** (the project uses Xcode 16 synchronized folders). Xcode 26 was current when this was written. |
| iPhone | **iOS 17.0 or later**, physically connected or on the same network. HealthKit has no real data in the Simulator, and background delivery cannot be tested there. |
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
4. In the app: **Sign in** with your EVOLV email and password → choose categories → Apple's permission sheet → choose history range → the import runs with progress → Dashboard.
5. On the website: Integrations shows the iPhone as connected, with the import in Sync history.

## 4. TestFlight and App Store

1. Apple Developer Program membership (paid). App Store Connect → New App with the bundle id.
2. Xcode → Product → **Archive** (Any iOS Device) → Distribute App → App Store Connect → Upload.
3. TestFlight: add yourself as an internal tester and install from the TestFlight app. Builds last 90 days.
4. App Store review for HealthKit apps needs: a privacy policy URL; a clear purpose string (already in Info.plist); App Privacy answers matching `PrivacyInfo.xcprivacy` (Health & Fitness and email, linked to you, used for app functionality, no tracking); and HealthKit data must not be used for advertising or sold (it is not). Reviewers need a test account: create one on the website.
5. Export compliance: the app uses only standard HTTPS (`ITSAppUsesNonExemptEncryption = NO`).

## 5. Deep link

The website's **Open EVOLV Sync on iPhone** button opens `evolv://sync`, which brings the app forward and runs a sync. If the app is not installed, the website shows setup instructions instead. Universal Links would need `/.well-known/apple-app-site-association` at the root of a domain you control; a GitHub Pages project site (`…github.io/Evolv/`) cannot serve one. With a custom domain, add that file and `applinks:your.domain` under Associated Domains.

## 6. Tests

| What | Command | Needs |
|---|---|---|
| Sync engine, auth, API client, models, persistence (36 checks with fake HealthKit + fake server) | `cd ios/EVOLVSyncKit && swift run evolv-sync-checks` | Command Line Tools |
| Same checks under XCTest | `swift test` (or Xcode → EVOLVSyncKit scheme → Test) | Xcode |
| Server contract the app relies on (real Supabase: RPCs, RLS, idempotency, anchors, disconnect, delete, isolation) | `pnpm db:start && pnpm test:cloud` (`src/lib/health/health.cloud.test.ts`) | Docker |
| Website with uploaded Apple Health data (desktop, Android, Safari, iPhone WebKit) | see ../TESTING.md (`e2e/apple-health.spec.ts`) | Docker, Playwright |
| CI | `.github/workflows/ios.yml` runs the checks on macOS for changes under `ios/` | |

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

**None of these have been performed yet.** This code was written and verified on a Mac without Xcode or an iPhone: the core compiles against HealthKit and passes its checks, and the SwiftUI views type-check. The items below need a real iPhone (ideally with an Apple Watch). Record the date, device, iOS version and result for each.

| # | Test | Expected |
|---|---|---|
| 1 | Build and run on device; first launch | Welcome screen; no crash; dark EVOLV theme |
| 2 | Sign in with wrong password, then correct | "The email or password is incorrect."; then Connect Apple Health |
| 3 | Connect: leave some categories off; on Apple's sheet deny one type | Only chosen types requested; app does not claim the denied type is connected; it simply gets no data |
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

Results so far: _not yet run on a device_.
