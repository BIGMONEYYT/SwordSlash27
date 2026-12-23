# SwordSlash 27: The Floors of Emberhold
- VR sword RPG for Meta Quest (browser + installed store app). Rules and API: `docs/RPG_CONTRACT.md`.
- **Test version** = `test/` → https://bigmoneyyt.github.io/SwordSlash27/test/ . All changes go here first.
- **Store version** = repo root → https://bigmoneyyt.github.io/SwordSlash27/ . The Meta store app loads this link. Change it ONLY when the owner says "update the store": run `python3 tools/release.py`, test the root page, commit, push. Undo: `python3 tools/release.py --undo`.
- Never edit `r/` by hand (released copies) and never move the root `index.html`, `manifest.webmanifest`, `privacy.html`, `terms.html` or `assets/icon-*`: the store app uses those addresses.
- `quest-app/` + `.github/workflows/quest-app.yml` build the store APK; only needed again when the icon, name or permissions change. Signing keys never go in the repo.
- Send a push notification when an update is live.
