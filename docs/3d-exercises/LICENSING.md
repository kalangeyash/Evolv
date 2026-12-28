# Licensing

| Component | Licence | Used for |
|---|---|---|
| [TalktoFit 3D Exercises](https://github.com/cihataykas/talktofit-3d-exercises) v2.0.2, commit `bb23e63` | MIT, © 2026 Mustafa Cihat Aykaş | Movements, body models, skins, equipment made by the project, format readers and posing code (TypeScript and Swift) |
| [gym3d](https://github.com/devteamdrew/gym3d), commit `6d4d318`, through TalktoFit | the text in `equipment/gym3d-LICENSE.txt` | Gym machines, benches and cable towers |
| [three.js](https://threejs.org) | MIT | Drawing on the website. Not in the iPhone app |

The full texts are in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md); `pnpm 3d:sync` publishes a copy with the files. Users find the same texts in the website's Settings → 3D exercises → Licences and in the iPhone app under More → 3D demonstrations → Third-party licences (also Settings → About). The gym3d licence is also published next to the equipment files.

Every adapted source file starts with a notice naming its origin. TalktoFit's name, logo, website and marketing text are not used; EVOLV's screens are its own. The notices say that EVOLV is not affiliated with or endorsed by these projects.

When you update upstream, read its `LICENSE`, `PROVENANCE.md` and `data/equipment/gym3d-LICENSE.txt` again: `THIRD_PARTY_NOTICES.md` and `src/lib/exercise3d/data/licenses.json` (the texts shown in the apps) are edited by hand, because someone has to judge new terms.
