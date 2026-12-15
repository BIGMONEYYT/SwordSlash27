# SwordSlash 27 — module contract (v2 "levels, maps, bosses, multiplayer")

SwordSlash 27 is a **first-person WebXR VR sword game** (Meta Quest browser), with a
computer preview mode (WASD + mouse). Three.js **r160** from jsdelivr via import map:

```html
<script type="importmap">{"imports":{
  "three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
  "three/addons/":"https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"}}</script>
```

The player is a kid. Keep everything kid-friendly (no gore, no text chat, no typed names).
Scale: **1 unit = 1 metre**. Walkable ground is always **y = 0**. Models face **+z**, feet at y=0.
Visual style: low-poly but with **smooth textures** (use `smoothTex`, LinearFilter, mipmaps —
never NearestFilter pixel textures). Prefer smooth shading (`mat()` default) for organic
things; `flatShading:true` is fine for rocks/crystals.

Repo layout (served by GitHub Pages from repo root):

```
index.html          HTML/CSS/menu + <script type="module" src="./js/main.js">   (core owner)
js/main.js          core game: player, sword, HUD, shops, XP/levels, monsters, loot,
                    map travel, boss framework, island map                       (core owner)
js/textures.js      smoothTex(), makeMat(), seeded()                             (core owner, done)
js/maps.js          Desert, Snow, Volcano maps + their monsters + their loot     (Helper: MAPS)
js/bosses.js        4 bosses (one per map)                                       (Helper: BOSSES)
js/net.js           multiplayer lobbies + player avatars                         (Helper: NET)
```

Only edit your own file(s). Do not commit or push — the core owner integrates.

---------------------------------------------------------------------------------------
## Shared helpers — `js/textures.js` (already written, import it)

```js
import { smoothTex, makeMat, seeded } from './textures.js';
smoothTex(THREE, '#c9a86a', ['#b89552','#d8bd84'], { repeat:[0.1,0.1], R: rand })  // -> Texture
const mat = makeMat(THREE);  mat('#ffcc33', { metalness: .8 })                         // cached
const rand = seeded(1234);                                                              // 0..1
```

---------------------------------------------------------------------------------------
## 1. MAPS — `js/maps.js`

```js
export function buildDesert(api)   // unlock level 10
export function buildSnow(api)     // unlock level 30
export function buildVolcano(api)  // unlock level 50
export const MAP_MONSTERS = { ...all monster types of the three maps... }
export const MAP_LOOT = [ ...extra loot items... ]
```

`api` = `{ THREE, mergeGeometries, smoothTex, mat, rand }` (`rand` = seeded random, already
created per map; `mat` = makeMat(THREE) instance shared by the whole game).

Each builder returns a **MapDef**. Everything is in the map's **LOCAL coordinates**: the core
puts `root` and `live` at a far-away world offset (maps are 700 m apart, fog hides the rest)
and converts coordinates for you.

```js
{
  id: 'desert', name: 'Desert', unlockLevel: 10,
  sky: '#f3d9a4',                    // background + fog colour
  fog: [120, 320],                   // near, far   (keep far <= 350)
  sunColor: '#fff1d6', sunIntensity: 2.4, hemi: ['#cfe6ff', '#3a2a1c', 1.1],  // optional lighting
  root: THREE.Group,                 // ALL static scenery. Core merges it by material
                                     //   (so reuse materials from mat(); every mesh needs position+normal+uv).
                                     //   Multi-material meshes and lights are kept as-is.
  live: THREE.Group | null,          // things that animate (lava glow, waving flags...). NOT merged.
  update(dt, t) {},                  // optional, animates `live`. Only called while player is on this map.
  spawn:   { x, z, yaw },            // where you arrive. yaw: 0 = look toward -z, +PI/2 = look toward -x
  walkable(x, z) => bool,            // LOCAL coords. true where the player may stand. Must be true for:
                                     //   spawn, paths between areas, monsterArea, bossArena, portal and altar spots.
                                     //   The edge of the world must be false (players cannot fall off).
  colliders: [[x, z, radius], ...],  // trees, rocks, pillars the player/monsters bump into (LOCAL)
  monsterArea: { x, z, r },          // monsters spawn and stay inside this circle (fully walkable)
  monsters: { scorpion: 50, mummy: 40, sandGolem: 10 },   // spawn weights; types with rare:true are max 1 alive
  bossArena: { x, z, r },            // circle where the boss fight happens (fully walkable, r ~ 14-18),
                                     //   with a visible entrance; build walls/decor around it in root
  bossAltar: { x, z, rotY },         // core builds the "START BOSS FIGHT" stone + board here.
                                     //   Board faces local +z rotated by rotY (rotY=0 -> board faces +z).
                                     //   Put it just OUTSIDE or at the entrance of the boss arena.
  portal:    { x, z, rotY },         // core builds the travel portal (stone arch + map board) here, same facing rule.
}
```

Layout rules:
- Keep everything walkable within **~75 m of the local origin** (shadow camera covers ±88 m).
- Flat walkable ground at y = 0. Hills/dunes/mountains can be decoration outside walkable area.
- Spawn → portal close by (≈6–10 m). Paths: spawn → monster area → boss arena.
- monsterArea r ≈ 16–20, bossArena r ≈ 14–18, keep 2 m clear of walls inside both circles.
- Keep draw calls low: reuse geometries/materials, target < 6k meshes before merge.
- Each map should feel different: desert (sand, dunes, cacti, ruins, pyramid), snow (snow
  ground, pine trees with snow, ice, frozen lake look, mountains), volcano (dark rock, glowing
  lava rivers/pools *outside* walkable area, obsidian, smoke). The current island map has floating
  islands over a sky — new maps may also be floating islands or big flat areas with edges.

### Monster types (also used by the core for the island's slime/goblin/brute)

```js
MAP_MONSTERS.scorpion = {
  name: 'Scorpion', rare: false,
  hp: 90, dmg: 14, speed: 2.6, reach: 1.0, r: 0.6, h: 0.9,   // r,h = body radius/height (sword hit cylinder)
  cd: 1.2, wind: 0.45, knock: 5,           // attack cooldown s, wind-up s, knockback strength
  xp: 60, coins: [8, 14], color: '#c8902f',// color = particle colour on death
  drops: { rolls: 1, table: [['none', 30], ['scarab', 40], ['pot', 10], ...] },   // ids from loot lists
  build(THREE, mat) => { g, inner, mats, parts },
      // g: Group at feet (core moves/rotates g). inner: Group inside g that you animate.
      // mats: array of MeshStandardMaterials UNIQUE to this monster instance (core flashes their
      //       emissive white when hit and disposes them on death). parts: anything anim needs.
  anim(m, dt) {}   // m = { inner, parts, t (seconds alive), move (0..1 walking amount),
                   //       wind (seconds left in wind-up, >0 while winding up), windP (0..1 wind-up progress),
                   //       strike (>0 right after the attack lands) }
}
```

Balance guide (island for reference: slime hp20 dmg6 xp8; goblin hp45 dmg10 xp20; brute hp220
dmg24 xp100, sword damage 10..90):
- Desert (lv 10+): common hp ~90, mid ~150, rare big ~600; xp 50 / 80 / 350; dmg 12 / 18 / 35
- Snow (lv 30+):   common hp ~200, mid ~320, rare big ~1200; xp 120 / 180 / 800; dmg 20 / 28 / 50
- Volcano (lv 50+): common hp ~380, mid ~600, rare big ~2200; xp 250 / 380 / 1600; dmg 30 / 40 / 70

Drop ids: any loot id + `'pot'` (small potion) + `'bigpot'` (big potion) + `'none'`.

### Loot

```js
MAP_LOOT = [ { id:'scarab', name:'Gold Scarab', value: 35, color:'#ffcc33', rare: 0..3, map:'desert' }, ... ]
```
3–4 items per map. rare: 0 common, 1 uncommon, 2 rare, 3 epic. Values grow per map
(island items are worth 4–160; desert ~25–400, snow ~60–900, volcano ~120–2000).
Core shows them on the ground as a small glowing gem-shaped model coloured `color`
(you may add `build(THREE, mat) => Mesh` for a custom ~0.3 m model; optional).

---------------------------------------------------------------------------------------
## 2. BOSSES — `js/bosses.js`

```js
export const BOSSES = { island: def, desert: def, snow: def, volcano: def };
```
Themes: island = **Goblin King** (rec. level 5), desert = **Sand Pharaoh** or giant sand worm/
scorpion (rec. 20), snow = **Frost Giant / Yeti King** (rec. 40), volcano = **Fire Dragon** (rec. 60).

```js
def = {
  name: 'Goblin King', level: 5,
  hp: 1500,                  // for ONE player; core multiplies by (1 + 0.7*(playersInArena-1))
  xp: 600, coins: [80, 120], // reward per player
  drops: { rolls: 4, table: [['gem', 30], ['crown', 10], ...] },  // ids from island loot or MAP_LOOT
  r: 1.6, h: 4.5,            // sword-hit cylinder (radius, height) around (b.x, b.z)
  build(THREE, mat) => { g, mats, parts },   // big model, faces +z, feet at y=0. mats = unique materials.
  init(b) {},                // set starting b.state/b.mem
  think(b, dt, ctx) {},      // HOST ONLY. Moves the boss, picks attacks.
  anim(b, view, dt) {},      // ALL clients. Animate `view` (= what build returned) from b.state, b.stateT, b.t.
}
```

Boss state object `b` (synced from host ~10×/s; keep everything that `anim` needs in these fields):
`{ x, z, rotY, state: 'idle'|'walk'|anything, stateT (seconds in this state), hp, maxHp, t, mem:{} }`
(`mem` is host-only scratch, not synced). Coordinates are **world** coordinates.
Model rotation: `rotY = Math.atan2(dx, dz)` faces direction (dx, dz).

`ctx` (host only):
```js
{ players: [{ id, x, z }],          // everyone inside the boss arena (world coords) — at least 1
  arena: { x, z, r },               // world; core clamps the boss inside r - 2
  rand: Math.random,
  setState(b, name),                // sets b.state = name, b.stateT = 0
  attack({ kind: 'circle', x, z, r, delay, dmg })          // red warning circle on the ground,
  attack({ kind: 'ring', x, z, r, r2, delay, dmg })        //   damage after `delay` s to players inside
  spawnMinion(typeName, x, z)       // optional: spawn a normal monster type (e.g. 'goblin') near the boss
}
```
Attack design: telegraph everything (delay 0.8–1.6 s) so kids can dodge. Mix: slam circle
under the boss, ring shockwave (stand close to dodge), circles dropped on each player's spot
(meteor / ice spike / sand burst), charge across the arena (several circles in a line).
Phases: faster/more attacks under 50% hp. Damage per hit: island 15–25, desert 25–40,
snow 40–60, volcano 55–85 (player has 100 hp, heals with potions). Fights should take
~1–2 minutes solo with the recommended sword.

---------------------------------------------------------------------------------------
## 3. NET — `js/net.js` (multiplayer)

No server of our own: use **PeerJS** cloud (`import('https://cdn.jsdelivr.net/npm/peerjs@1.5.4/+esm')`)
with a star topology: one peer per lobby is the **host** (owns a well-known peer id), everyone
else connects to it; the host relays. Must also have a **test transport** using
`BroadcastChannel` (enable with URL `?net=bc`) so two browser tabs can be tested locally.

Lobbies:
- Public: auto-join on start. Lobby ids `<prefix>-pub-1`, `-pub-2`, … max **20 players** each.
  Joining: try to connect to pub-1; if full → pub-2, etc.; if nobody hosts pub-N → become its host.
- Private room: 4-digit code `<prefix>-room-1234`, max 20. Same host/join logic.
- Host leaves → remaining players re-elect (e.g. the first to reclaim the id becomes host), others reconnect.
- If PeerJS fails / offline → **solo mode** (isHost = true, nobody else). Never throw / never block the game.
- prefix: `'ss27-bigmoneyyt'`.

```js
export function createNet(opts = { prefix, maxPlayers: 20 }) => net
net.start() -> Promise<void>              // join a public lobby (resolves even if offline)
net.joinRoom(code) -> Promise<bool>       // '0427'
net.goPublic() -> Promise<void>
net.status  // { kind:'public'|'room'|'offline'|'connecting', label:'Public lobby 1', count, max:20, code }
net.id, net.isHost
net.setMyState(obj)   // core calls every frame; net sends ~12×/s. obj (all numbers rounded ok):
   // { map:'island', name:'Knight 4821', level: 12, sword: 0..5,
   //   h:[x,y,z], hq:[x,y,z,w],     head world position + quaternion
   //   l:[x,y,z], r:[x,y,z], rq:[x,y,z,w] }   left hand pos, right hand pos + right hand (sword) quaternion
net.others  // Map(id -> { state, t })   latest state of every OTHER player in the lobby
net.send(type, data)       // to everyone else in the lobby (host relays)
net.sendHost(type, data)   // to the host (if I am host: delivered to my own handlers asynchronously)
net.on(type, (data, fromId) => {})   // custom types + built-ins: 'join'(id), 'leave'(id), 'host'(isHost), 'status'(status)
```
Message size: keep small; positions as 2-decimal numbers.

Avatars (also in net.js):
```js
export function createAvatars(THREE, scene, swordColors /* array of 6 '#hex' */) => avatars
avatars.update(net.others, myMap, camera, dt)   // every frame
```
Draw each other player that is on `myMap`: knight helmet head (pose from h/hq), floating
gauntlet hands at l/r, a sword in the right hand (colour by `sword` tier, posed by rq — sword
model points along local +y, rotated −1.22 rad about x inside the hand like the core does),
a simple torso under the head, and a name tag sprite "Knight 4821 · Lv 12" above. Smoothly
interpolate between updates. Remove avatars of players who left. Keep each avatar cheap (≤ 12 meshes).

---------------------------------------------------------------------------------------
## Testing locally (no internet to jsdelivr here)

three.js r160 is at `/home/claude/mrdoob/three.js/` (build/, examples/jsm/utils, examples/jsm/controls).
Use Playwright + Chrome and serve CDN URLs from disk:

```python
from playwright.async_api import async_playwright
T='/home/claude/mrdoob/three.js/'
b = await p.chromium.launch(executable_path='/usr/bin/google-chrome',
      args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
async def route(r):
    u=r.request.url
    if 'three.module.js' in u: await r.fulfill(path=T+'build/three.module.js', content_type='application/javascript')
    elif '/examples/jsm/' in u: await r.fulfill(path=T+'examples/jsm/'+u.split('/examples/jsm/')[1], content_type='application/javascript')
    else: await r.abort()
await page.route('https://cdn.jsdelivr.net/**', route)
```
ES-module imports don't work from `file://`, so serve files over localhost with your own port:
`python3 -m http.server <PORT> --directory /home/claude` (MAPS 8101, BOSSES 8102, NET 8103, core 8100),
then open e.g. `http://localhost:8101/work/maps/test.html`, which can import
`/swordslash27/js/maps.js` and `/swordslash27/js/textures.js`. Put test pages in
`/home/claude/work/<your-name>/`. Take screenshots and look at them.
