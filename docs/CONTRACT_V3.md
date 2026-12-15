# SwordSlash 27 — v3 contract: wildlife, gear, social

Builds on docs/CONTRACT.md (still valid). Same rules: three.js r160 from the import map,
1 unit = 1 m, walkable ground y = 0, models face +z with feet at y = 0, Quest performance matters
(few draw calls: merge static parts per material, ≤ 4 materials per creature, share geometries).
**No blood, no gore** (hits = sparks/flash/knockback/poof). Kid-safe text everywhere.
Each helper owns only its files; the core owner integrates into js/main.js / index.html.

New files and owners:
```
js/creatures.js   WILDLIFE helper: animals, pelts, horses, shop NPC models + their dialogue lines
js/gear.js        GEAR helper: swords (detailed, reflective), armor (helmet/chest/legs), materials,
                  blacksmith catalog + upgrades, weak points / stab test, armour for avatars
js/audio.js       SOCIAL helper: synthesized sounds (footsteps per surface, groans, roars, sword
                  slice/stab), speech (announcer + NPC voices via speechSynthesis)
js/quests.js      SOCIAL helper: daily + weekly quests
js/intro.js       SOCIAL helper: title intro (sword slices the name) + announcer voice
js/net.js         SOCIAL helper (existing): 6-digit room codes, friends-only voice chat
```
**First thing every helper does: write a stub of each owned NEW file that already has every export
below with working dummy values**, so the other helpers and the core can import them right away.

-------------------------------------------------------------------------------------------
## creatures.js (WILDLIFE)

```js
export const PELTS = [ { id:'rabbitpelt', name:'Rabbit Pelt', weight: 1, value: 8, color:'#c9b49a', rare:0 }, ... ]
   // one pelt per animal kind; `value` = coins if sold; `weight` = bag weight (see core bag)
export const ANIMALS = { deer: def, ... }          // 3–5 kinds per map (island, desert, snow, volcano)
export const HORSES = [ { id:'bay', name:'Bay Horse', speed: 7.5, color:'#7a4a2a' }, ... ]  // 4–6 breeds, speeds 6–13 m/s
export const NPC_LINES = { smith:{ greet:[], buy:[], poor:[], upgrade:[], bye:[] },
                           trader:{ greet:[], trade:[], sell:[], medicine:[], poor:[], bye:[] },
                           portal:{ greet:[] }, room:{ greet:[] }, quest:{ greet:[], done:[] } }
   // short friendly lines in an "Assassin's Creed Mirage merchant" flavour, kid-safe
export function buildNPC(THREE, mat, kind)  // -> { g, update(dt, talking:bool, lookAtWorld:Vector3|null) }
   // a person standing behind the counter (smith with apron+hammer, trader with turban/robes,
   // portal keeper, room-board keeper, quest giver); idle breathing, head turns to the player,
   // gestures + mouth/jaw movement while talking. ≤ 3 materials, merged per moving part.
export function createWildlife({ THREE, scene, mat }) -> wl
```
Animal `def`:
```js
{ name:'Deer', pelt:'deerpelt', maps:['island'], habitat:'forest'|'meadow'|'mountain'|'any',
  schedule:'day'|'night'|'always',      // day = leaves at night, night = only comes out at night
  temper:'flee'|'neutral'|'aggressive', // neutral = fights back when hit
  hp, dmg, speed, r, h, xp, roar:'small'|'big'|'bird'|'none',
  build(THREE, mat) => { g, inner, mats, parts }, anim(a, dt) }   // same shape as monsters
```
`wl` (the core calls these):
```js
wl.setMap(mapEntry)   // mapEntry = { id, def, ox, oz, cols, monsterArea, bossArena, spawn, portal }
                      // world coords = local + (ox, oz); def.walkable(localX, localZ); keep animals out of
                      // monsterArea/bossArena/spawn and on walkable ground; choose habitat spots yourself
                      // (island: the pine forest is x < -5 world on the main island, meadow x > 0;
                      //  other maps: "forest/mountain" = walkable ground far (> 35 m) from the map centre).
wl.update(dt, { px, pz, time, night, flying })   // time 0..1 (0 = midnight, 0.5 = noon); night bool.
       // spawn/despawn by schedule (animals walk away/fade at dawn/dusk), roam, flee, attack.
       // keep ~8–14 animals alive near the player per map, max 3–4 wild horses per map (island forest,
       // snow mountains, desert edge…).
wl.onHurtPlayer = (dmg, name) => {}            // set by core; aggressive animals call it
wl.onRoar = (kind, x, z) => {}                 // set by core; call when an animal is hit/attacks
wl.targets()  // -> [{ x, z, r, h, name, roar, hit(dmg, dx, dz) -> { killed, pelt, xp, x, z } }]
wl.nearestHorse(x, z, maxDist) -> { id, name, speed, x, z } | null
wl.mount(horseId) -> { model: Object3D /* saddled horse, origin under the rider's seat at y=0, faces -z */, speed, name }
wl.dismount(model, x, z, rotY)   // puts the horse back into the world there
wl.animateRidden(model, speed01, dt)  // gallop/trot/idle animation while ridden
wl.clear()                            // remove everything (map change)
```

-------------------------------------------------------------------------------------------
## gear.js (GEAR)

Keep the 6 existing swords exactly (index 0..5, same names/dmg/coin prices: Wooden 10/0, Iron 18/25,
Steel 28/75, Gold 42/175, Ruby 60/350, Legend 90/700) and ADD 2–3 crafted top swords that need
materials. Save compatibility: swords are referenced by index.
```js
export const MATERIALS = [ { id:'leather', name:'Leather', weight: 1, color:'#8a5a32' }, ... ]  // 5–7 kinds
export const PELT_TRADES = [ { pelt:'deerpelt', gives:{ leather: 2 } }, ... ]  // trader: pelts -> materials
   // (pelt ids come from creatures.js PELTS — import them and build the table from them)
export const SWORDS = [ { name, dmg, price, mats:{}, blade:'#hex', len, glow, guard:'#hex', style }, ... ]
export const ARMOR = { helmet:[...], chest:[...], legs:[...] }   // tier 0 = "none" (free), then 4–5 tiers each
   // tier = { name, def /* damage reduction 0..0.6 summed over parts */, price, mats:{}, color, weak /* weak point
   //          size multiplier 1.0 (none) down to ~0.35 (best) */ }
export const MAX_UPGRADE = 3
export function upgradeCost(kind /* 'sword'|'helmet'|'chest'|'legs' */, tierIndex, nextLevel 1..3) -> { coins, mats:{} }
export function upgradeBonus(kind, level) -> number   // sword: damage multiplier (e.g. 1 + 0.15*level); armour: extra def
export function buildSword(THREE, index, level, envMap) -> { group, bladeBase, bladeTip, glowMat|null }
   // blade along +y from the grip at the origin (like the current core sword), detailed and reflective:
   // MeshPhysicalMaterial/MeshStandard with envMap + good roughness/normal maps generated on a canvas
   // (fuller groove, edge bevel highlight, engraving, wrapped leather grip, ornate guard/pommel per tier;
   // upgrades add visible details: runes/gems/glow). ≤ 4 draw calls per sword.
export function buildArmorFP(THREE, armorTiers /* {helmet,chest,legs} */, envMap) -> { left: Object3D, right: Object3D }
   // first-person gauntlet+bracer for each hand (attached at the VR grip / near the camera)
export function buildArmorAvatar(THREE, armorTiers, envMap) -> { helmet: Object3D, chest: Object3D, legs: Object3D }
   // for multiplayer avatars and armoured humanoid enemies: helmet centred on the head (origin = head centre),
   // chest origin at the chest centre (1.3 m tall knight), legs origin at the hips
export function weakPoints(armorTiers) -> [ { name:'stomach'|'neck'|'armpitL'|..., x, y, z, r } ]
   // body-local coordinates of a 1.8 m humanoid facing +z, feet at 0; stomach is the biggest;
   // better armour -> smaller r. No armour -> the whole body counts as weak (return a big set).
export function stabTest(a, b, target, armorTiers) -> { hit, weak, zone, through, dmgMul }
   // a, b = world THREE.Vector3 blade base and tip; target = { x, z, rotY, height } (feet at y=0, faces +z rotated by rotY)
   // weak = blade tip passed through a weak zone; through = blade went fully through the body (exit point behind);
   // dmgMul: weak ~2.5–3, armoured plate ~0.25–0.5 (scaled by armour def)
export function armorDef(armorTiers, levels) -> 0..0.75   // total damage reduction
```
Textures: high quality — generate on canvas at 512–1024 px (brushed steel, hammered iron, gold filigree,
leather stitching, chainmail rings, normal maps from height via Sobel). Share textures between items.
Provide `export function makeEnv(THREE, renderer)` -> a PMREM env map (sky gradient + sun + ground) the core
uses for reflections on swords/armor/coins.

-------------------------------------------------------------------------------------------
## audio.js, quests.js, intro.js, net.js (SOCIAL)

```js
// audio.js
export function createAudio() -> au
au.ctx (AudioContext, created lazily), au.resume()
au.step(surface)   // 'grass'|'dirt'|'wood'|'stone'|'sand'|'snow'|'rock'|'metal'|'ice' — short footstep, random variation
au.groan()         // human-ish pain groan (synthesized formants), short, not scary
au.roar(kind)      // 'small'|'big'|'bird'
au.slice(); au.stab(); au.pullOut(); au.bodyFall()
au.speak(text, preset)   // speechSynthesis: 'announcer' (deep, hype, slow) | 'smith' | 'trader' | 'keeper' | 'quest'
                         // pick the best available system voice per preset; never throw
// quests.js
export function createQuests() -> q     // saves to localStorage 'swordslash27_quests'
q.list() -> [{ id, period:'daily'|'weekly', text, progress, goal, done, claimed, reward:{ coins, xp, mats:{} } }]
q.event(type, data)   // types: 'kill' {type,map}, 'hunt' {animal,map}, 'pelt' {id}, 'boss' {map}, 'coins' {n},
                      //        'sell' {n}, 'travel' {map}, 'upgrade' {kind}, 'craft' {kind}, 'ride' {meters}, 'heal' {}
                      // returns list of quests that just completed
q.claim(id) -> reward | null
q.resetsIn() -> { daily: ms, weekly: ms }
   // 3 daily quests (reset local midnight) + 3 weekly (reset Monday 00:00), chosen deterministically from the date
// intro.js
export function playIntro({ audio }) -> Promise   // full-screen DOM overlay: "Tap to start" (audio needs a tap),
   // then the title SWORDSLASH 27 appears, a sword slashes horizontally through it (the halves split/shift,
   // spark line), slice sound, then the announcer voice says "SwordSlash Twenty-Seven!"; ~3–4 s; then resolves
   // and removes itself. Works in the Quest browser and on a computer; skippable by a second tap.
// net.js additions
// room codes are now 6 digits ('<prefix>-room-123456'); joinRoom accepts 6 digits (4 digits = invalid now).
net.voice.enabled -> bool, net.voice.enable() -> Promise<bool> (asks mic), net.voice.disable()
net.voice.setTalking(bool)     // push-to-talk
net.voice.mute(id, bool), net.voice.muteAll(bool)
net.voice.speaking -> Set(ids) // who is talking now (for avatar icons)
   // VOICE ONLY WORKS IN PRIVATE ROOMS (status.kind === 'room'): in public lobbies enable()/talk do nothing,
   // existing calls are closed when leaving a room. Use PeerJS media calls between room members' own peer ids.
// avatars: draw armour using gear.buildArmorAvatar when state.ar = [helmetTier, chestTier, legsTier];
//          show a small speaker icon over players in net.voice.speaking.
```
