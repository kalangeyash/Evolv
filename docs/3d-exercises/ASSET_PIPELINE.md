# Asset pipeline

| Command | What it does |
|---|---|
| `pnpm 3d:sync` | Downloads the pinned upstream commit, checks 2,984 files against `assets.lock.json`, copies them to `public/exercise3d/<version>/` and draws the previews |
| `pnpm 3d:generate` | Writes the catalogs for the website and the iPhone app and the mapping report, and copies the licence texts to the iPhone app. `--check` only compares |
| `pnpm 3d:report` | Prints the mapping coverage |
| `pnpm 3d:previews` | Draws the still previews again |
| `pnpm 3d:validate` | Checks every hash, then plays every clip on both bodies with every mistake |
| `pnpm test:3d` | Unit tests |

A fresh checkout needs `pnpm install && pnpm 3d:sync`. Without the files everything else works and demonstrations say they are unavailable; `pnpm build` warns locally and stops in CI. `EVOLV_3D_SOURCE=/path/to/checkout` uses a local copy or mirror.

## Files

`<version>` is `2.0.2-bb23e63`: the upstream version and commit. A new version is a new folder, so a cached file is never stale.

| Folder | Content |
|---|---|
| `clips/<id>-<body>.bin` | One movement on one body, with its mistakes |
| `rigs/` | Body mesh and bones. Four per body (open palm, flat palm, grip, overhead) |
| `skins/` | One texture per body |
| `equipment/` | Machines, benches, bars |
| `previews/` | 680 WebP stills drawn by `previews.mjs` from the same files, without a browser |
| `manifest.json` | Size and SHA-256 of every file. Its own hash is compiled into the app |

A demonstration needs one clip, one rig, one skin and its equipment. Rigs, skins and equipment are shared.

## Hosting

The files are part of the static site on GitHub Pages. They are not in Git, not in Supabase, and never loaded from GitHub raw URLs or the upstream demo. Paths follow `BASE_PATH`.

| | |
|---|---|
| Library on disk | 300 MB |
| GitHub Pages limits | 1 GB per site, 100 GB of traffic a month (soft) |
| One new exercise | median 0.26 MB, mean 0.46 MB, plus about 2 MB once per body |
| Traffic estimate | A user who opens 40 different exercises transfers about 18 MB once (average of 300 random picks). 100 GB covers about 5,400 such users a month |
| Every exercise, one body | about 159 MB. Always an explicit choice, with the size shown |

CI caches the folder between runs, keyed on the lock file. If the site outgrows Pages, the folder can move to any static host: change the base in `assets.ts` and `Exercise3DStore`, and add the host to the Content-Security-Policy.
