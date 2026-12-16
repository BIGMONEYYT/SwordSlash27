# SwordSlash 27
- VR-only sword-fighting game (Meta Quest browser) on a forest map. No computer/fly mode, no extra links — only the main site.
- Live site: https://bigmoneyyt.github.io/SwordSlash27/ (GitHub Pages from `main`, root).
- `index.html` loads `js/main.js` (core: map from `forest.glb`, VR controls, sword, health, left-hand menu with Training (bots) + Settings, multiplayer).
  Modules: `js/models.js` (knight + sword models), `js/combat.js` (blade blocking, clash sparks, trail, whoosh, hits), `js/bots.js` (training bots), `js/net.js` (PeerJS public lobbies). Contract: `docs/CONTRACT.md`. Reference pictures: `docs/ref_*.jpg`.
- Three.js r160 from jsdelivr via import map.
- After finishing an update (pushed + live), send a push notification in case the user left the app.
