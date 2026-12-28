# Testing the 3D exercises

| What | Command | Needs |
|---|---|---|
| Mapping, names, muscles, clock, camera, files, cache, downloads, preferences (46 tests) | `pnpm test:3d` | Node |
| Every file against its hash; every clip on both bodies, correct and with every mistake: 680 exercises, 1,360 clips, 3,894 mistakes, 31,524 poses | `pnpm 3d:validate` (about 1 minute) | `pnpm 3d:sync` |
| Generated files are current | `pnpm 3d:generate --check` | Node |
| In the browser, on 8 profiles | `pnpm test:e2e e2e/exercise3d.spec.ts` | local Supabase and a build against it ([TESTING.md](../../TESTING.md)), `pnpm 3d:sync` |
| Swift catalog and file store (5 of the 50 checks), including the same answer as the website for about 200 names | `cd ios/EVOLVSyncKit && swift run evolv-sync-checks` | Command Line Tools |
| The iPhone app on screen (6 tests) | `ios/scripts/ui-tests.sh` | Xcode, local Supabase, a local website build being served |
| Speed and memory | `EVOLV_MEASURE=1 pnpm exec playwright test e2e/exercise3d.measure.spec.ts --project=desktop --project=mobile --workers=1` | as the browser tests, on an idle computer |

## How rendering is judged

A canvas that exists proves nothing. The browser and the iPhone tests read the pixels on screen: a body must be drawn, two moments must differ while it plays and match while it is paused, the muscle colour must be there and disappear when it is turned off, a mistake must be marked and differ from the correct form, and turning, zooming and changing the body must change the picture.

## What the browser tests cover

Library → viewer with its controls and remembered preferences · zoom by button, wheel and two fingers, automatic turning, neutral body, no equipment, stopping without the loop · muscles, mistakes, side by side, full screen · a live workout with the rest timer running, half-typed sets, a replaced exercise and a reload in the middle · planner, settings, favourites, licences · keyboard and touch · no WebGL · a damaged file and "Try again" · download, offline restart, both themes · quick switching and repeated opening without leftovers.

Chromium runs on the graphics card on a Mac (`--use-angle=metal`) and on the processor elsewhere. The offline test is skipped on WebKit and Firefox, where Playwright cannot restart an offline page with a service worker. The first WebKit screenshot after a change shows the previous frame, so the test takes two.

## What the iPhone tests cover

Library → demonstration that moves, pauses, scrubs, changes body in place, turns, resets, zooms and changes view · pinch, automatic turning, one muscle alone, neutral body, no equipment, stopping without the loop · mistake and correct form · full screen, landscape and back, background and foreground, repeated opening, quick switching · a half-typed workout stays as it was and can be saved · download, favourite and settings after a restart, clearing, licences.

They use their own bundle identifier, a new local account and a local website, and never reach a real project. Run one simulator at a time: two in parallel overload the computer.

## If tests hang

On a Mac, keep the display awake: `caffeinate -di pnpm test:e2e`. While the display sleeps, Chromium gets no frames, so every click waits until it times out. On a 16 GB Mac use `--workers=2` or `3`.

## Not covered by automation

- A physical iPhone, and any iOS 17 device or simulator (the fallback there is type-checked and simple, but has not been seen).
- A physical Android phone, real Safari, and an installed PWA on a phone.
- VoiceOver and TalkBack by ear.
