# Performance

Measured on 2026-12-28 on a 16 GB Apple silicon Mac, production build, local server. Repeat with `e2e/exercise3d.measure.spec.ts` ([TESTING.md](TESTING.md)). No phone was measured.

## JavaScript

Scripts in the first load of a page, compressed:

| Page | Before | After |
|---|---|---|
| Overview | 557 KB | 559 KB |
| Sign in | 408 KB | 410 KB |
| Nutrition | 560 KB | 563 KB |
| Workouts | 556 KB | 578 KB |
| Settings | 413 KB | 433 KB |

Loaded only when needed: the viewer with three.js 150 KB compressed (599 KB), the catalog 56 KB compressed (501 KB). Pages without exercises request no 3D file. Settings used to fetch the 334 KB file list to show "0 MB used"; it no longer does when nothing is stored.

## Files

| | |
|---|---|
| Whole library | 300 MB |
| Clip and equipment of one exercise | median 0.26 MB, mean 0.46 MB, largest 1.86 MB |
| Rig, shared | about 1.25 MB each, four per body |
| Skin, shared | 0.68 MB female, 0.75 MB male |
| Bench press, first time | 2.9 MB |
| 40 different exercises | about 18 MB |
| Every exercise, one body | 159 MB |

Hosting traffic: [ASSET_PIPELINE.md](ASSET_PIPELINE.md).

## Opening and playing (bench press)

| Chromium profile | First opening | From the cache | Frames a second |
|---|---|---|---|
| Desktop 1440 × 960, graphics card | 0.9–1.0 s | 0.9–1.0 s | 60 |
| Pixel 7 profile, graphics card | 0.9 s | 0.9 s | 60 |
| Pixel 7 profile, no graphics card (worst case) | 1.1 s | 0.9 s | 32 |

The server was local, so these are the times to check, unpack and draw. On a real connection add the download: 2.9 MB takes about 2.3 s at 10 Mbit/s. The Pixel 7 row is the phone's screen on a Mac, not a phone's processor.

Automatic quality lowers the pixel ratio, then the frame rate to 30, when frames take too long.

## Memory

JavaScript heap after a forced clean-up, opening and closing the demonstration again and again:

| Openings | 6 | 12 | 18 | 24 |
|---|---|---|---|---|
| Desktop | 18.1 MB | 18.7 MB | 18.8 MB | 18.9 MB |
| Pixel 7 profile | 17.4 MB | 18.1 MB | 18.3 MB | 18.4 MB |

It levels off. The browser test also checks that geometry and textures are released and that no canvas is left behind.

## iPhone app

| | Before | After |
|---|---|---|
| Release build | 9.9 MB | 12.6 MB |
| Compressed | 2.3 MB | 2.9 MB |

Demonstrations are downloaded, not bundled. The display link runs at 60 frames a second, or 30 with Battery saver or Low Power Mode, and stops when paused, closed or in the background. Frame rate and memory were not measured on iPhone: the Simulator says nothing about a phone.
