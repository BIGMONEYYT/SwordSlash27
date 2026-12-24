# SwordSlash 27 RPG — build contract (3 helpers work in parallel; read ALL of this)

Repo: /home/claude/swordslash27 (git, branch main). Work ONLY inside `test/` (the test/dev version) and `docs/`.
Do NOT touch the repo root `index.html`, `js/`, `assets/` (that is the store version). Do NOT commit or push — the lead does.
Live test URL after the lead pushes: https://bigmoneyyt.github.io/SwordSlash27/test/

## The game (user's request, in short)
A new, ORIGINAL multiplayer VR sword-fighting RPG for Meta Quest (browser WebXR), inspired by a floor-based melee RPG genre.
Use only original names, places, designs. No guns/bows: melee only (sword, greatsword, dagger, spear, axe, katana, rapier...).
- World split into FLOORS: each floor is its own big area with its own enemies and a BOSS. Beating the boss unlocks the next floor.
- HUB town with shops + NPCs + forge + portal to unlocked floors.
- VR combat: weapons held/swung with real hands; damage scales with swing speed; two-handed weapons need both hands on the grip to swing (one-hand = weak/no damage, lagging); swords clash and block instead of passing through (solid.js: the held weapon physically stops, slides and drags on weapons, shields, bodies, world.bladeSolids and the ground; new props that a sword should hit need bldBox/bldPost in world.js); each weapon type has skills with cooldowns.
- Finishing moves: `kills.js` gives every weapon type its own guided final blow; cut enemies turn to light first (no gore).
- Things to do besides the floors: `activities.js` is the registry (one activity at a time, arenas, Ember Marks, own save key `ss27rpg-more`); modes plug in from modes.js/rivals.js, versus.js, sandbox.js, trials.js; quests.js/questdata.js (dailies, weekly, deeds, codex), boardui.js (Challenge Board), playui.js (board, choose, banner, result), looks.js (cosmetics). No streaks to lose, no real money.
- Progression: kills give XP + money; levels; items have level requirements (can't equip under level). New players start with a random basic weapon + beginner armor.
- Upgrading: salvage weapons/armor into upgrade crystals; crystals upgrade weapon damage / armor HP; FORGE combines crystals: 10 Uncommon -> 1 Rare, 5 Rare -> 1 Legendary (also 10 Common -> 1 Uncommon).
- Shops: NPC weapon + armor shops for different level ranges, plus a beginner shop. Players can TRADE money/items.
- Inventory: VR backpack — reach over your shoulder (behind the head) with either hand and press grip to open it.
- Multiplayer: several players per world, PARTIES for bosses, PvP DUELS.
- Good graphics/textures/animations, smooth on Quest (72 fps).

## Original setting (use these names)
- Hub town: **Emberhold** — stone & timber town on a cliff, warm lanterns, central plaza with the **Rift Gate** (floor portal), Forge (smith **Brannoc**), shops:
  - **Hearthstart Outfitters** (beginner shop, NPC **Tilla**) — lvl 1–5 gear
  - **The Gilded Edge** (weapons, NPC **Marro Vance**)
  - **Ironleaf Armory** (armor, NPC **Sefa Dun**)
  - **The Crucible** (forge: salvage, upgrade, fuse crystals — Brannoc)
  - Notice board / trade spot (**Barter Stone**) where trade/duel requests are easy.
- Floor 1 **Mossfall Wilds** (lvl 1–10): mossy forest, ruins. Enemies: *Bramblehog* (boar), *Mossling* (small goblin-like plant creature w/ club), *Thornwolf*. Boss: **Gnarlroot, the Hollow Warden** (giant tree-golem, slam + root spikes).
- Floor 2 **Cindervale** (lvl 10–20): volcanic canyon, ash, glowing lava cracks. Enemies: *Ashcrawler* (lava beetle), *Cinder Imp*, *Slag Brute*. Boss: **Vharka, the Molten Matriarch** (fire wyrm/large lizard queen, sweeps + fire breath cones).
- Floor 3 **Rimeholt Peaks** (lvl 20–30): snowy cliffs, ice crystals. Enemies: *Frostfang* (wolf), *Rime Sentinel* (ice knight w/ sword — blocks!), *Snowhusk Yeti*. Boss: **Queen Isveld of the Pale Crown** (ice sorceress-knight, sword duel + ice shards).

## Files (all under test/) and ownership
- `test/index.html`, `test/js/main.js` (core loop/engine), `test/js/data.js`, `test/js/combat.js`, `test/js/skills.js`, `test/js/enemies.js` (AI/spawning/bosses logic), `test/js/player.js` — **Helper 2 (Gameplay)**
- `test/js/world.js` (hub + floors environments), `test/js/models.js` (weapon, enemy, boss, NPC, player-avatar MODELS + animation rigs), `test/js/textures.js`, `test/assets/*` — **Helper 1 (World & Art)**
- `test/js/ui.js` (VR UI system: panels, laser pointer, wrist HUD, backpack inventory, shops, forge, stats, party/trade/duel panels), `test/js/economy.js` (inventory ops, salvage, upgrade, fuse, buy/sell, save/load), `test/js/net.js` (multiplayer), `test/js/audio.js` — **Helper 3 (UI, Economy, Multiplayer)**
Other helpers' files: read them, call their APIs, but don't edit them (if you need a change, add a clearly-marked small shim in YOUR file, or note it in your report for the lead).
Until a dependency exists, code defensively (`game.models?.buildWeapon ? ... : fallback box`), so each piece runs standalone.

## Tech
- three.js r160 via import map (jsdelivr):
  `"three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js", "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"`
- PeerJS for multiplayer: `<script src="https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js"></script>` (global `Peer`, free public broker). Static hosting only (GitHub Pages) — no own server.
- No build step; plain ES modules; no npm/pip installs (network blocked). Assets must be ORIGINAL: procedural geometry (three.js) and procedural textures (canvas at runtime or generated offline with python numpy/PIL/cv2 into test/assets, small .jpg/.png). Keep test/assets < ~10 MB.
- WebXR: `renderer.xr.enabled`, reference space `local-floor`. Controller grips have `matrixAutoUpdate=false`. Grip space: -Z along the held handle forward; a sword's blade direction in grip space ≈ (0, 0.34, -0.94) (blade tilted ~20° up from -Z) — the lead's previous game used that and it felt right.
- Quest performance budget (whole frame): ≤ ~150 draw calls, ≤ ~350k triangles visible, no per-frame `new` in hot paths, no realtime shadow maps except one small optional one ('high' gfx); fog to limit view distance; merge static geometry; InstancedMesh for repeated props (trees, rocks, grass); textures ≤1024 (terrain ≤2048) with mipmaps.
- Renderer: `outputColorSpace = SRGBColorSpace`, `toneMapping = ACESFilmicToneMapping`, exposure ~1.0. Lighting per area via world.js.

## Shared runtime object `game` (created in main.js, passed to every module's init)
```js
game = {
  THREE, renderer, scene, camera, rig,            // rig = Group holding camera + controller grips (move the rig to move the player)
  clock, time,                                     // time = seconds since start
  on(evt, fn), off(evt, fn), emit(evt, data),      // event bus
  input: {                                         // updated every frame by main.js BEFORE module updates
    left:  { connected, grip /*Object3D*/, pos /*world V3*/, quat /*world Q*/, vel /*world V3 m/s*/, trigger, squeeze, a /*X*/, b /*Y*/, stick:{x,y}, stickPress, pressed:{trigger,squeeze,a,b,stick} /*true only on the frame pressed*/ },
    right: { ...same; a = A, b = B },
    head:  { pos, quat, vel },
    haptic(hand, intensity, ms),
  },
  state,            // persistent player save (see below) — owned by economy.js (Helper 3), main.js creates a default if economy missing
  player,           // runtime player: { hp, maxHp, alive, area, party, inDuel, invuln, ... } — player.js (Helper 2)
  world,            // world.js API (Helper 1)
  models,           // models.js API (Helper 1)
  data,             // data.js exports (Helper 2)
  combat, skills, enemies,   // Helper 2
  ui, economy, net, audio,   // Helper 3
};
```
Each module exports `init(game)` (may be async) and optionally `update(dt)`; main.js imports them, calls init in order: data, textures/models, world, audio, economy, ui, player, combat, skills, enemies, net — then each frame: input → player → combat → skills → enemies → net → world → ui → render.
main.js must survive a module failing to load (wrap dynamic `import()` + init in try/catch and log), so one broken piece never blanks the game.

### Events (emit names / payloads)
- `areaChanged` {area} — after world.load finished ('hub' | 'floor1' | 'floor2' | 'floor3' | 'duel'?)
- `enemyKilled` {enemy, typeId, xp, money, pos, isBoss, floor}
- `bossDefeated` {floor}
- `xp` {amount} / `levelUp` {level}
- `money` {amount}
- `itemsChanged` {} (inventory/equipment/crystals changed)
- `equip` {slot: 'weapon'|'armor', item}
- `playerHit` {damage, source} / `playerDied` {} / `playerRespawn` {}
- `skillUsed` {skillId, hand}
- `toast` {text} — ui shows a short message
- `net:*` events for multiplayer (Helper 3 defines and documents in its report)

### Data (data.js, Helper 2 — the others rely on these shapes)
```js
RARITIES = ['common','uncommon','rare','epic','legendary']   // colours: #c9c9c9 #5fd35f #4aa3ff #b765ff #ffb52e
WEAPON_TYPES = { sword:{hands:1, skills:[...]}, greatsword:{hands:2,...}, dagger:{hands:1}, spear:{hands:2}, axe:{hands:1}, katana:{hands:2? or 1}, rapier:{hands:1} }
ITEMS = { [id]: { id, name, kind:'weapon'|'armor', type /*weapon type or 'armor'*/, level, rarity, dmg /*weapon base*/, hp /*armor base*/, price, look:{ /*model params for models.js*/ } } }
SKILLS = { [id]: { id, name, weaponType, cooldown, desc } }
ENEMIES = { [typeId]: { name, floor, level, hp, dmg, xp, money, speed, model /*models.js key*/, boss? } }
FLOORS = [{ id:'floor1', name, levelRange:[1,10], enemies:[typeId...], boss:typeId, unlockedBy:null|'floor1' }, ...]
SHOPS = { beginner:[itemIds], weapons:[...], armor:[...] }
xpToNext(level); MAX_UPGRADES = {common:3, uncommon:5, rare:7, epic:9, legendary:12}
CRYSTALS = ['common','uncommon','rare','legendary'] x ['weapon','armor']  // ids 'weapon_rare' etc. FUSE: 10 common->1 uncommon, 10 uncommon->1 rare, 5 rare->1 legendary
SALVAGE: item -> crystals of its rarity (epic gives rare x2); upgrade uses 1 crystal of item's rarity-or-lower tier; each upgrade +8% dmg / +8% hp
```
At least: 25+ weapons across all types and level 1–30, 12+ armor sets, 3 floors, 9 enemy types, 3 bosses.

### Save state (economy.js, Helper 3; localStorage key `ss27rpg-save`)
```js
state = { name, level, xp, money, unlockedFloor /*1..3*/, bossesBeaten:[], inventory:[{uid, id, upg}], equipped:{weapon:uid, armor:uid}, crystals:{weapon_common:0,...}, settings:{turn:'snap'|'smooth', snapDeg, vol, gfx:'high'|'fast', dominant:'right'|'left'} }
```
New player: random basic weapon from the common lvl-1 weapons + beginner armor, 50 money.

### World API (world.js, Helper 1)
```js
world.load(areaId) -> Promise   // builds/replaces the current area (dispose old), sets scene lighting/fog/sky
world.area                      // current id
world.heightAt(x, z)            // ground height
world.collide(pos /*V3, modified*/, radius)  // pushes pos out of walls/rocks/trees
world.spawn(areaId) -> {pos, yaw}            // player spawn
world.enemySpawns -> [{pos, typeId?, radius}]  // spawn zones for current floor
world.bossArena -> {pos, radius, gate /*Object3D*/}  // boss area; gate opens after boss is beaten
world.portals -> [{pos, radius, target /*areaId*/, label}]  // hub Rift Gate pads + floor exit back to hub + next floor portal
world.npcs -> [{id, role:'beginnerShop'|'weaponShop'|'armorShop'|'forge'|'barter', name, pos, obj, interactPos}]
world.update(dt)
```
### Models API (models.js, Helper 1)
```js
models.buildWeapon(itemDef, {upg}) -> { group, gripOffset /*V3 local: where the main hand holds*/, secondGrip /*V3 or null: 2-hand spot*/, base, tip /*V3 local blade segment*/, length, dispose }
   // convention: handle along local +Y, blade toward +Y, main grip at origin; rarity glow/tint for rare+.
models.buildEnemy(typeId) -> { root, height, radius, setAnim(name /*'idle'|'walk'|'run'|'attack'|'hit'|'die'|custom*/, t), update(dt), capsules() /*[{a,b,r,part}] world*/, weapon?:{base,tip world V3s for blockable weapons}, dispose }
models.buildBoss(typeId) -> same shape + extra anims ('slam','breath','summon',...)
models.buildNPC(role) -> { root, update(dt), lookAt(pos) }
models.buildAvatar({armorId, weaponItem}) -> { root, setPose(headPos, headQuat, lPos, lQuat, rPos, rQuat), setArmor(id), setWeapon(itemDef), nameTag(text), dispose }   // remote players
models.buildArmorHands(armorId) -> { left, right }  // first-person gauntlets for the local player
```

## Testing (headless; no GPU — Chrome + Playwright + swiftshader, ~1–5 fps)
Look at /home/claude/work/g/g.py (+ t*.json) for a working harness: routes `https://cdn.jsdelivr.net/**` to the local three.js checkout at /home/claude/mrdoob/three.js/ (build/three.module.js, examples/jsm/...), fakes grips by setting `grip.matrix.compose(...)` (and `grip.visible=true`), steps frames manually, and screenshots. PeerJS can't reach the internet from here: stub `window.Peer` in tests (or test networking with BroadcastChannel by a `?net=bc` debug transport).
Static server: `curl -s localhost:8100 >/dev/null || (cd /home/claude && nohup python3 -m http.server 8100 >/dev/null 2>&1 &)` then open http://localhost:8100/swordslash27/test/index.html
Expose a debug hook `window.__game = game` in main.js. Use a fixed `window.__dt` override for deterministic stepping.
Always: `node --check` your files; no page errors; look at your screenshots (Read tool) and iterate until they look good.

## Report back (keep it short)
What you built, files, public APIs/events added, how you tested (what you saw), known gaps.

- [halves] axe/katana finishers cut monsters in two: `kills.split` uses `models.cutMat()` (the creature skin + a flat cut face: blood, sap, stone, lava or ice by `ENEMIES.blood`/floor), each half is a small rigid body, lies ~6 s, then sinks. Never players. No organs/bones. `settings.blood='off'` = grey cut, no blood.
