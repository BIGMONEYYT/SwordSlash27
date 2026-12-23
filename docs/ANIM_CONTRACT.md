# Animation upgrade contract (premade clips + AnimationMixer)

Rules: work only in `test/` and `docs/`; no commits/pushes (lead does). Keep every feature, name, stat and existing creature LOOK. Mark edits `// [anim]`.
Everything must fall back to the old procedural pose code if a GLB fails to load. Budget: hub/floor <= ~120 draw calls, <= ~300k tris; few allocations per frame.
All source clips are CC0; list them in `test/assets/anim/CREDITS.md`.
Dev harness: /home/claude/tools (srv.mjs on :8100, pw.mjs `open()`, sheet.html example; game at http://localhost:8100/site_game/test/index.html). Scratch output in /home/claude/tools/out/<yourname>/.

## Canonical skeletons (all bones rest with IDENTITY rotation, creature faces +Z, left = +X)
Human (hip height 1): hips(0,1,0) > spine > chest > neck > head; chest > uaL/R > faL/R > handL/R (arms hang straight down -Y); hips > thL/R > shL/R > ftL/R (thigh .5, shin .46, straight down).
Quad (leg height 1): pelvis(0,1,z) > chest(+Z) > neck > head > jaw; pelvis > tail1 > tail2 (-Z); chest > thFL/thFR > shF* > ftF*; pelvis > thBL/thBR > shB* > ftB* (th .5, sh .46, straight down).
Clip tracks: `<bone>.quaternion` local rotations in that canonical rig, 30 fps, plus `hips.position` / `pelvis.position` = OFFSET from rest divided by hip/leg height (xz kept only for death/dodge/jump/lunge; locomotion is in place). Loops are seamless (first = last key).
handR rotation is baked so the weapon points along hand-local +Z (source sword axis -> +Z).
Clip `userData` (glTF extras, or the sibling JSON meta): `{loop:bool, speed: m/s of planted feet per unit hip/leg height (locomotion only), contact: seconds of hit frame (attacks only)}`.

## Files
- `test/assets/anim/human.glb` + `human.json` (Helper 1). Clip names: idle, idle2, talk, walk, walk_casual, run, sprint, combat_idle, slash, slash2, chop, thrust, heavy, punch, punch2, spin, block, block_hit, dodge_l, dodge_r, dodge_b, roll, hit, hit2, die, die2, jump, fall (airborne loop), land, cast, roar(raise), interact, cheer.
- `test/assets/anim/quad.glb` + `quad.json` (Helper 2). Clip names: idle, idle2, eat, walk, run, jump, attack (bite/lunge), headbutt, hit_l, hit_r, die, + rear/swipe for the bear if possible (`swipe`).
- `test/assets/anim/deer.glb`, `pig.glb`, `bear.glb`: premade bodies (Helper 2), small (<~600 KB each).
- JSON meta: `{ "clips": { "<name>": {loop,speed,contact,duration} } }`.
- `test/js/anim.js` (Lead): `ready` promise, `clips.human/quad`, `makeDriver(kind, {bones, mesh, legH, P, typeId, weaponDir})` -> `{ setAnim(name), update(dt, moveSpeed, yaw), active }`, generic `loadCharacter(url)` for GLB/glTF with own clips; makeCreature() in models.js uses it.
- `test/js/animals.js` (Helper 2): `load()` promise, `buildAnimal('stag'|'doe'|'pig'|'bear')` -> same shape as makeCreature result: `{root, height, radius, setAnim(name), setMoveSpeed(v), update(dt), capsules(), flash(k), lookAt(p), durations, hitTimes, windup, dispose()}`; one SkinnedMesh with creatureMat (game fur) and smooth idle/walk/run/eat/jump/attack/strike/hit/die. AnimationMixer with native clips is fine for these; walk/run speed-matched so feet don't slide; lean into turns.
- `test/js/life.js` (Helper 3): `init(game)`, `update(dt)`: hub villagers + sparring guards, wildlife herds on floors. Uses `game.models.buildPerson(look)` and `animals.buildAnimal`.

## Notes from Helper 3 (life.js / enemies.js)
- Game code moves the root during `dodge_*`, `jump` and `roll` (enemies.js dodge ~1.3 m, life.js jumps), so drivers should STRIP xz of hips/pelvis for those (keep y). Death/attack lunge keep xz.
- Quads may receive `dodge_l|dodge_r|dodge_b` (wolves): map to a quick hop (`jump`). life.js calls: idle, idle2, talk, eat, walk, run, jump, land, fall, combat_idle, slash, slash2, block, dodge_l/r/b, hit, die, getup(optional; else 'idle'). Unknown names must fall back to idle.
- models.js `buildPerson(look)` -> makeCreature result; armed people have weapon along handR local +Z.
