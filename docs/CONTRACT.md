# SwordSlash 27 — forest sword-fighting game: module contract

First-person **WebXR VR** sword game (Meta Quest browser) with a computer preview. three.js **r160** from
the jsdelivr import map in index.html (`three`, `three/addons/`). 1 unit = 1 m, Y up. Map = `forest.glb`
(100×100 m forest clearing, terrain height via a height grid in js/main.js). No blood/gore: hits are
flashes, sparks, knockback. Performance matters (Quest 2/3 at 72 fps): few draw calls, shared materials,
textures ≤ 1024 px, no per-frame allocations in hot paths.

Reference pictures (look at them!): `docs/ref_knight_front.jpg`, `docs/ref_knight_back.jpg` (engraved silver
Renaissance plate armour: close helmet with a ridge/crest and eye slits, spiked pauldrons, breastplate with
a centre ridge and engraved bands, belt, lamellar tassets (plate skirt) with rivets, mail visible at the
groin, articulated arms with gauntlets, cuisses, knee cops, greaves, sabatons) and `docs/ref_sword.jpg`
(long straight silver blade ~1 m with a central fuller and an ornate engraved panel near the guard, a gold
crossguard whose arms angle UP in a shallow V with ball ends and a centre langet spike, gold ring collars,
a twisted rose-copper spiral grip, gold pommel section ending in a round blue gem).

Files and owners:
```
js/main.js      core (map, player, VR/computer controls, health, multiplayer wiring, left-hand menu)  — core owner
js/net.js       PeerJS lobbies (existing; createNet API in its header comment)                     — core owner
js/models.js    MODELS helper: sword + knight models
js/combat.js    COMBAT helper: blade collision/blocking, clash, trail, whoosh, hit tests, sounds
js/bots.js      BOTS helper: training bots (knights that fight back)
```
Each helper first writes a **stub with every export working** (dummy but valid), then the real thing.
Only edit your own file(s) + test files under /home/claude/work/<you>/. No git commits.

## Hand / sword convention (same everywhere)
A "hand pose" = WebXR **grip space** of the controller: position + quaternion (−Z points forward out of the
fist, +Y up out of the back of the hand). The sword model is built with the **grip at its origin and the
blade along +Y**; it is mounted in the hand with an extra rotation of **−1.22 rad about X** (blade points
forward and a little up). So: `bladeWorld = handPose ∘ Rx(−1.22) ∘ swordLocal`.

## js/models.js
```js
export function makeEnv(THREE, renderer)            // PMREM env map (sky/sun/forest ground) for metal reflections
export function buildSword(THREE, { envMap, quality:'high'|'fast' }) ->
   { group, base: 0.13 /* y where the blade starts */, tip: 1.12 /* y of the tip */, width: 0.05, dispose() }
   // ≤ 4 draw calls; blade MeshStandard/Physical metal with envMap, canvas-made normal/roughness maps
export function createKnight(THREE, { envMap, quality, tint /* small accent colour for team/name */ }) -> knight
knight.group                    // feet at y=0, faces +Z; add to scene
knight.swordMount               // Object3D placed at the right hand's grip frame (attach a sword group here,
                                //   rotated −1.22 about X like the hand convention)
knight.setPose({ head:{pos,quat}, left:{pos,quat}|null, right:{pos,quat}|null, dt, moving /*m/s*/ })
   // WORLD poses. Body hangs under the head (torso yaw follows head yaw smoothly), arms reach the hands
   // with a simple 2-bone IK (or a good-looking cheat), legs walk/idle from `moving`. If a hand is null,
   // that arm rests naturally. Height ~1.8 m when the head is at ~1.65 m.
knight.capsules()               // -> [{ a:Vector3, b:Vector3, r, part:'head'|'torso'|'legs'|'arm' }] world, for hit tests
knight.flash(color)             // short hit flash; knight.setVisible(bool); knight.dispose()
knight.knockdown(dirX, dirZ)    // falls backwards (~0.8 s), stays down until knight.revive()
```
Look: as close to the reference pictures as possible — engraved silver plate (canvas engraving + normal
map), polished reflections, dark leather straps, mail. ≤ 12 draw calls per knight (merge per moving part).

## js/combat.js
```js
export function segDist(a1, b1, a2, b2) -> { d, p1, p2 }   // closest points between two segments
export function createCombat({ THREE, scene, getAudio /* () => AudioContext|null */ }) -> combat
combat.swordFX(id) -> { update(base:Vector3, tip:Vector3, dt) }   // per sword: white-gray swing trail
   // (short fading ribbon only while the blade moves fast) + the whoosh (call every frame; it decides
   // when a swing starts: tip speed rising past ~3 m/s -> one whoosh, pitched/louder by speed;
   // sound = jump rope whipped fast: airy "vwip" made from filtered noise with a quick frequency sweep,
   // not a beep). Remote/bot swords use the same so others' swings sound too (3D-panned, quieter far away).
combat.resolveBlade({ hand:{pos,quat}, base, tip, others:[{ id, base, tip, vel /*Vector3 tip velocity*/ }], dt, selfVel })
   // Sword-vs-sword BLOCKING for one held sword: if the held blade would pass through another blade,
   // return a corrected blade rotation so it rests against the other blade instead (rotate about the grip,
   // smooth, slides along the edge, releases when the hand moves away). Returns
   // { quat /* corrected world quaternion for the sword group, or null if no contact */, contact:
   //   null | { id, point:Vector3, clash:bool /* both blades fast and moving into each other */, strength 0..1 } }
combat.clash(point, strength)    // sparks burst (a few bright orange/white sparks with gravity) + metal clang
combat.block(point)              // small spark + light clink (blade resting/sliding against blade)
combat.hit(point, color)         // body hit: flash ring/sparks (no blood) + thud
combat.update(dt)                // particles etc.
combat.bodyHit({ base, tip, vel }, capsules) -> null | { point, part, speed }   // blade vs body capsules
```
Clash rule: contact where both tip speeds > ~2 m/s and their velocities point into each other → `clash`
(sparks every time); otherwise → `block`. A blade that is blocked must NOT also hit the body behind it in
the same swing. Haptic pulses are done by the core from the returned contact.

## js/bots.js
```js
export function createBots({ THREE, scene, models /* the models.js module */, combat, envMap, ground /* (x,z)=>y */,
                              colliders /* [{x,z,r}] */, bounds /* {x0,x1,z0,z1} */ }) -> bots
bots.spawn(n, near /*Vector3*/), bots.clear(), bots.count()
bots.update(dt, player) // player = { head:{pos,quat}, blade:{ base, tip, vel }, capsules:[...] , alive:bool }
   // returns events: [{ type:'hitPlayer', dmg, point }, { type:'botDown', id }, ...]
bots.blades()           // -> [{ id, base, tip, vel }] for combat.resolveBlade (so you can block bot swords)
bots.playerSwordHit({ base, tip, vel }) -> null | { id, point, dmg }   // core calls when your blade hits; applies damage
bots.notifyBlocked(id)  // core calls when a bot's swing was blocked by your sword (bot recoils)
```
Bots: knights (createKnight + buildSword) that walk on the terrain (ground + colliders), circle, approach,
swing with telegraphed wind-ups (overhead, side cuts, thrusts), block/parry your swings sometimes, recoil
when blocked, get knocked down and respawn after a few seconds. Difficulty fair for a kid: dmg 8–15 per hit,
player has 100 hp. Bot swords are real blades so you can block them with your sword.
