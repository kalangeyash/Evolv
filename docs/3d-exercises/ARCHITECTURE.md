# 3D exercises: architecture

EVOLV shows interactive 3D demonstrations of exercises on the website, the installed PWA and the iPhone app. The movements, body models and equipment come from [TalktoFit 3D Exercises](https://github.com/cihataykas/talktofit-3d-exercises) v2.0.2 (MIT). There is no new service, account, database table or running cost.

```
scripts/3d/upstream.json + assets.lock.json     the pinned commit and a SHA-256 for every file
        │ pnpm 3d:sync
        ▼
public/exercise3d/<version>/                    git-ignored, copied into the static export, served by GitHub Pages
        │ pnpm 3d:generate  (+ mapping.curated.json, reviewed by hand)
        ▼
src/lib/exercise3d/data/catalog.json            what exists, which EVOLV exercise it belongs to, download sizes
ios/…/Resources/exercise3d-*.json               the same data for the iPhone app, from the same run
```

## Shared data, two renderers

| Concern | Website and PWA | iPhone |
|---|---|---|
| Catalog, mapping, muscle roles | `src/lib/exercise3d/catalog.ts` | `EVOLVSyncKit/Exercise3D.swift` (`Exercise3DCatalog`) |
| Files, integrity, cache | `src/lib/exercise3d/assets.ts` (Cache Storage) | `Exercise3DStore` (Application Support, not backed up) |
| Renderer | `src/lib/exercise3d/player/` (three.js) | `ios/EVOLVSync/Exercise3D/Player/` (RealityKit, iOS 18+) |
| Preferences and downloads list | `src/stores/exercise3d-store.ts` | `Exercise3DModel` (UserDefaults) |
| Favourites, recently viewed | `personal.ts`, per account, this device | `Exercise3DModel`, per account, this device |
| Screens | `src/components/exercise3d/` | `ios/EVOLVSync/Exercise3D/` |

Both resolve an exercise name with the same tables. The generator writes about 200 names with the answer the website gives, and the Swift checks compare every one of them.

## Web modules

- `player/asset.ts` reads the binary clip and rig format; `skin.ts` poses the body; `figure.ts` is one body with its equipment; `paint.ts` colours muscles; `camera.ts` holds the views and automatic framing; `clock.ts` is time without a renderer (tested on its own); `player.ts` ties them together.
- `stage.tsx` is the only component that imports the player. It is loaded with `next/dynamic` when a demonstration opens, so three.js is not in any page's first load.
- `demonstration.tsx` adds muscles, "Learn proper form" and the error boundary. `demo-sheet.tsx` opens a demonstration over a workout, plan or history entry without unmounting it.

## Decisions

- **Adapted players instead of the upstream package.** Upstream's viewer has no seek, frame step, camera presets, two muscle colours, loop control or context-loss handling, and its Swift package requires iOS 18 for the whole app. The format readers and posing are kept, with their notice; [UPDATING_UPSTREAM.md](UPDATING_UPSTREAM.md) lists the changes.
- **iOS 17 stays supported.** The player needs `LowLevelMesh`, which is iOS 18. On iOS 17 the same screens show the written guide, muscles and mistakes as text.
- **One graphics context.** Side by side is one renderer with two viewports, so comparing costs no second context. The iPhone app shows the two forms with a switch from the same angle; it runs on iPhone only, where two bodies next to each other would be too small.
- **Nothing in the database.** Preferences, favourites and downloads belong to the device. No migration, and sync, backup and restore are unchanged.
- **The planner is unchanged.** Workout generation uses EVOLV's own 51-exercise library. The 626 extra movements can be browsed, added by hand and logged, and are never chosen by the planner.
- **Muscle shares are illustrative.** They choose the colour strength only. No calculation in EVOLV reads them.
