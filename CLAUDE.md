# SwordSlash 27
- A brand-new game, started from a completely blank page. It has nothing to do with Knuckle Tag.
- First-person WebXR VR sword game (Meta Quest browser), with a computer preview mode.
- Live site: https://bigmoneyyt.github.io/SwordSlash27/ (GitHub Pages from `main`, root).
- Code: `index.html` (menu/HUD) loads `js/main.js` (core). Modules: `js/textures.js`, `js/maps.js` (desert/snow/volcano + their monsters/loot), `js/bosses.js` (4 bosses), `js/net.js` (PeerJS multiplayer lobbies + avatars). Module contract: `docs/CONTRACT.md`.
- Three.js r160 from jsdelivr via import map.
- The user is a kid; after finishing an update (pushed + live), send a push notification in case they left the app.
