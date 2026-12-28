# Final audit

2026-12-28, branch `feat/interactive-3d-exercises`, before any commit, push or deployment. Upstream TalktoFit 3D Exercises v2.0.2, commit `bb23e63eb1ffb52d192842584e12abadb783ffe4`.

## Test results

| Check | Result |
|---|---|
| Unit tests | 431 passed, 9 skipped (385 passed, 9 skipped before the work) |
| 3D unit tests, included above | 46 passed |
| Tests against a real local Supabase | 253 passed, 1 skipped |
| Browser tests, 8 profiles | 297 passed, 23 skipped by design. 20 of them timed out in the long run while the Mac went to sleep, and passed when run again; 8 were written and run after it |
| Every clip, body and mistake played | 1,360 clips, 3,894 mistakes, 31,524 poses, no problem; 2,984 files match their hashes |
| Swift checks | 50 passed |
| Type checks, lint, generated files, iPhone core bundle | clean; the 4 lint warnings were there before |
| Xcode builds | Debug for the Simulator and Release for iPhone (unsigned) succeed |
| iPhone app on screen, iOS 27 Simulator, iPhone 17 | 6 of 6 passed |
| Fresh copy: download from the network, verify, generate | passed, 41 s for 300 MB |

## Features

| Feature | Web | PWA | Native iOS | Test evidence | Status |
|---|---|---|---|---|---|
| Real, moving 3D demonstrations | Yes | Yes | iOS 18+ | pixels compared in `exercise3d.spec.ts` and `Exercise3DTests.swift` | Implemented and verified |
| Play, pause, restart, loop, scrub, frame step, 7 speeds, previous, next | Yes | Yes | Yes | same; not every speed was played on screen, all are in the web unit tests | Implemented and verified |
| Turn, zoom, reset, camera views, automatic framing | Yes | Yes | Yes | same | Implemented and verified |
| Pinch zoom | Yes | Yes | Yes | both suites (simulated fingers) | Implemented and verified |
| Automatic turning | Yes | Yes | Yes | both suites | Implemented and verified |
| Male and female body, position kept, remembered | Yes | Yes | Yes | both suites | Implemented and verified |
| Neutral body, equipment on and off | Yes | Yes | Yes | both suites | Implemented and verified |
| Full screen, portrait and landscape | Yes | Yes | Yes | both suites; landscape seen on iPhone | Implemented and verified |
| Primary and secondary muscles, isolate one | Yes | Yes | Yes | both suites | Implemented and verified |
| Common mistakes against correct form | Yes | Yes | Yes | both suites | Implemented and verified |
| Side by side | Yes | Yes | No: a switch from the same angle | web test | Implemented and verified on web; not implemented on iPhone (phone only) |
| Exercise details, library, search, filters, favourites, recent | Yes | Yes | Yes | both suites, unit tests | Implemented and verified |
| Alternatives and replacing | Yes | Yes | Alternatives only | web tests | Implemented and verified on web |
| Live workout with state and rest timer kept | Yes | Yes | The app has no live workout | web test with reload in the middle | Implemented and verified |
| Planner, routines | Yes | Yes | The app has no planner | web test | Implemented and verified |
| History and workout log | Yes | Yes | Yes | iPhone: a half-typed workout is kept and saved | Implemented and verified |
| Downloads for offline use | Yes | Yes | Yes | web: offline restart in Chromium; iPhone: download on screen, offline use in Swift checks | Implemented and verified |
| Damaged files, no graphics, no storage, friendly messages | Yes | Yes | Yes | web tests, unit tests, Swift checks | Implemented and verified |
| iOS 17: written guide instead | | | Yes | compiles; no iOS 17 simulator was available | Implemented but unverified |
| Preferences and licences | Yes | Yes | Yes | both suites | Implemented and verified |
| Light theme | Yes | Yes | The app is dark only | web test and seen | Implemented and verified |
| Demonstrations for `band-row`, `band-pushdown`, `close-grip-push-up`, `brisk-walk`, `joint-warm-up` | | | | [mapping-report.md](mapping-report.md) | Unsupported by upstream |

"PWA" is the same production build with its service worker in an emulated browser, not an app installed on a phone.

## Found and fixed

- The demo picture stood before the exercise name in "Add an exercise", so the first button opened the demonstration instead of adding. Adding comes first now.
- The 3D screens loaded on every page through quick add (17 KB compressed). They load when the dialog opens.
- Settings downloaded a 334 KB list to show that nothing was stored.
- The correct form started with the whole body green.
- Full screen on iPhone Safari's engine lay under the header.
- "Try again" did not load again.
- Automatic quality ignored the slowest devices.
- "Lunges" with dumbbells and "Pull-ups" with body weight found nothing; three clips could not be opened by their own name; one exercise had no primary muscle.
- A written guide could be chosen by similar name. Only exact names count now.

## Known limitations

- The iPhone app downloads from the website, so demonstrations work there only after the website is deployed with them, and app and website should move to a new 3D version together.
- Upstream has no written instructions. The 626 added exercises show the movement, muscles and mistakes, without steps, breathing or difficulty.
- Favourites, recent, downloads and preferences stay on the device.
- Safari and Firefox do not report Wi-Fi or mobile data.
- The published site grows from about 5 MB to about 310 MB.

## To check by hand before release

1. Rows 35 to 40 in [ios/README.md](../../ios/README.md) on a real iPhone, including one with iOS 17.
2. An Android phone and an iPhone with EVOLV installed from the browser: play, pinch, full screen, download, airplane mode.
3. A few of the 30 reviewed mappings in the report, by someone who trains.
4. The first run of the deploy workflow: the 300 MB download and the published size.
