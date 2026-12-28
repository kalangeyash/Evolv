# Updating the upstream version

1. Read the upstream changelog, `LICENSE`, `PROVENANCE.md` and `docs/FORMAT.md` for the new release.
2. Put its tag, commit and version in `scripts/3d/upstream.json`.
3. `pnpm 3d:sync --update-lock` accepts the new files. Look at the diff of `assets.lock.json`: unexpected changes to existing files deserve a look at the movement.
4. `pnpm 3d:generate`. It stops when a mapped id is gone or a name now means two movements; settle those in `mapping.curated.json`. Read the diff of `mapping-report.md`.
5. `pnpm 3d:validate && pnpm test:3d`, then the browser tests and `ios/scripts/ui-tests.sh` ([TESTING.md](TESTING.md)).
6. Release the website and the iPhone app together. Older app builds look for the folder of their own version (see [OFFLINE_SUPPORT.md](OFFLINE_SUPPORT.md)).

`pnpm 3d:sync` never uses a branch, and refuses a file whose hash differs from the lock. If the upstream repository disappears, `EVOLV_3D_SOURCE` accepts any copy with the same files.

## What EVOLV changed

The data files are used exactly as published. The players are adapted:

**Website** (`src/lib/exercise3d/player/`): split into format, skin, figure, camera and clock; seek, frame step, loop, speeds and end-of-movement; camera views and framing of body, equipment and movement; two muscle colours; side by side in one context; EVOLV light and dark colours; automatic quality; pause when hidden; recovery from a lost graphics context; cancelling and complete disposal.

**iPhone** (`ios/EVOLVSync/Exercise3D/Player/`):

- `ExerciseMesh.swift`: available from iOS 18 instead of raising the app's minimum; loads from EVOLV's download folder; frames between two samples, so slow motion is smooth; two muscle overlays instead of one; EVOLV's colours for the correct form and the mistake.
- `ExercisePlayerView.swift`: seek, frame step, loop, speed, camera views, zoom, automatic turning; the body can change without losing the position, camera or form; stops in the background; vertical drags scroll the page unless the viewer is full screen; explicit tear-down.
- `Studio.swift`: one dark backdrop in EVOLV's colours.

Upstream's `ExerciseLibrary` and `ExercisePlayer` are replaced by `Exercise3DStore` and `ExerciseViewer`.
