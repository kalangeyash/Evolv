# Offline support

## What is stored

Only files a user opens or downloads. Nothing 3D is requested on other pages, and the service worker's precache list leaves the folder out.

| | Website and PWA | iPhone |
|---|---|---|
| Place | Cache Storage `evolv3d-<version>` | `Application Support/Exercise3D/<version>`, excluded from backups |
| Opened files | kept up to 80 MB, least recently used removed first | kept up to 120 MB, same rule |
| Downloaded exercises | kept until removed | kept until removed |

Downloads: one exercise, a workout or routine, favourites, or everything. The size is shown first. One download runs at a time, with progress and cancel. Finished files are kept, so starting again continues.

## Integrity and versions

- The catalog in the app holds the hash of `manifest.json`; the manifest holds the hash of every file. A damaged file is fetched again once, then reported.
- Simultaneous requests for one file share one download. Leaving a demonstration cancels it.
- A new version uses another folder. The old cache is deleted and the downloads list emptied, because those files are no longer used.
- When storage is full, browsed files are removed first; if that is not enough, the user is told and offered storage settings.

## Without a connection

- EVOLV's records need a connection after a restart (unchanged). The "You are offline" screen lists downloaded demonstrations, and they play.
- During a session that loses its connection, downloaded and recently opened demonstrations keep working.
- "Wi-Fi only" depends on the browser. Chrome on Android reports the connection type; Safari does not, and there the setting is not offered. On iPhone it always works.

## Known limits

- iOS Safari may clear website storage after 7 days without use unless EVOLV is installed.
- The iPhone app downloads from the website folder of its own version. When the website moves to a new 3D version, older app builds keep what they downloaded but cannot fetch more until they are updated. Release the app together with the website, or keep the previous folder in `public/exercise3d/` for a while.
