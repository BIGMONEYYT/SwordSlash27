// SwordSlash 27 RPG — life.js [anim] (Helper 3): ambient life. Hub townspeople + courier + sparring guards, wildlife on the floors.
// Everything here is LOCAL ONLY (never networked), gives no XP and can't be attacked. Models: models.buildPerson(look), animals.buildAnimal(kind).
// [polish] talkers = the same people as npc-like records { role, name, pos, obj, model, mover, reach, actor } for ui.js (Y) and dialogue.js;
// hold(n, on): stop, turn to the player, go on afterwards. canTalk(n): false while a guard lies on the ground.
// api: { people, animals, spar, update(dt), clear() }   Loads per area on 'areaChanged', disposes on leaving.
let game, THREE, V3;
let actors = [], queue = [], spar = null, props = [], areaId = null, animalsMod = null, seq = 0;
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const wrap = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
let _p, _q, _head;

const LOOKS = [
  { id: 'v1', skin: '#d8a888', hair: '#6a4020', top: '#5a6a8a', top2: '#c8b890', legs: '#4a3a2c', S: 1.0, cut: 'crop', iris: '#5f7f96' },
  { id: 'v2', skin: '#9a6a48', hair: '#1c1410', top: '#8a4a30', top2: '#e0c890', legs: '#3a3028', S: 0.95, bun: true, coat: true, iris: '#3a2416' },
  { id: 'v3', skin: '#e8c0a0', hair: '#b8a890', top: '#5a5a48', top2: '#a08a58', legs: '#33302c', S: 1.03, beard: 'full', hat: 'cap', iris: '#6a7a86' },
  { id: 'v4', skin: '#c88a68', hair: '#7a2a1a', top: '#6a7a40', top2: '#d8d0b0', legs: '#5a4a38', S: 0.92, braid: true, apron: '#c8b898', iris: '#5a7a4a', smile: 0.9 },
];
const COURIER = { id: 'courier', skin: '#e0b090', hair: '#8a5a2a', top: '#a8782a', top2: '#4a3020', legs: '#3c4a5a', S: 0.8, cut: 'curly', stubble: 0, iris: '#4a6a3a', smile: 1 };
const GUARDS = [
  { id: 'guardA', skin: '#c89878', hair: '#3a2a1a', top: '#2f4a7a', top2: '#9aa2ac', legs: '#2c2c34', S: 1.03, stubble: 0.5, iris: '#5a7088', mail: true, sword: true, shield: '#2f4a7a' },
  { id: 'guardB', skin: '#a87850', hair: '#1a1410', top: '#7a2c26', top2: '#9aa2ac', legs: '#302a28', S: 1.0, mail: true, braid: true, sword: true, shield: '#7a2c26' },
];
// ---- hub walking graph: every edge was checked against the colliders + a top-down render (stalls, trees, Barter Stone, dais)
const NODES = { A: [-6.6, -2.2], B: [-19, -1.6], C: [7, -2], F: [-5.5, 6.2], G: [6, 6], H: [0, 14.4], I: [-3.6, -4.4], J: [3.6, -4.4], K: [-3.9, 1.8] };
const EDGES = { A: 'BIK', K: 'AF', B: 'A', C: 'JG', F: 'GHK', G: 'CFH', H: 'FG', I: 'AJ', J: 'IC' };
const RUN_LOOP = [[-6.6, -2.6], [-6.8, 1.2, 'hop'], [-6.2, 5.6], [-2, 6.8], [4.5, 6.2], [7, 3], [7, -1.6], [3.6, -4.2], [-3.4, -4.2]];
const CRATE = { x: -6.75, z: 2.1, w: 1.3, h: 0.3, d: 0.55 };
const SPAR = { x: 15.6, z: -1.1 };

// ---- wildlife: homes are candidates, snapped to clear + gentle ground, away from spawn / portals / arena
const WILD = {
  floor1: [
    { kinds: ['stag', 'doe', 'doe'], home: [19, 60], r: 15 },
    { kinds: ['pig', 'pig', 'pig'], home: [-19, 48], r: 10 },
  ],
  floor3: [{ kinds: ['stag', 'doe'], home: [19, 58], r: 14 }],
};
const SPEC = {
  stag: { len: 0.7, gap: 2.1, walk: 1.15, run: 7.2, scare: 11, turn: 1.7, rad: 0.55, jump: 1 },
  doe: { len: 0.65, gap: 2.0, walk: 1.1, run: 7.0, scare: 11, turn: 1.8, rad: 0.5, jump: 1 },
  pig: { len: 0.35, gap: 1.35, walk: 0.7, run: 4.2, scare: 5.5, turn: 2.6, rad: 0.4, jump: 0.35 },
};

export async function init(g) {
  game = g; THREE = g.THREE; V3 = THREE.Vector3; _p = new V3(); _q = new V3(); _head = new V3();
  try { animalsMod = await import('./animals.js'); } catch (e) { console.info('[life] no animals.js:', e?.message || e); }
  game.on('areaChanged', (e) => { arriving = onArea(e.area).catch((err) => console.warn('[life]', err)); });
  return api;
}
const api = {
  get actors() { return actors; }, get people() { return actors.filter((a) => a.type === 'person'); }, get animals() { return actors.filter((a) => a.type === 'animal'); },
  get spar() { return spar; }, talkers: [], version: 0, hold, canTalk, clear, update, flush, RUN_LOOP, NODES, EDGES,
};
export default api;
let arriving = null;
/** [final] build everybody now (behind the loading fade) instead of one per frame while the player is already walking */
async function flush() { await arriving; while (queue.length) { const f = queue.shift(); try { f(); } catch (e) { console.warn('[life] build failed:', e); } await new Promise((r) => setTimeout(r, 0)); } }

function clear() {
  for (const a of actors) { a.root.removeFromParent(); try { a.model.dispose?.(); } catch (e) { /* ignore */ } }
  for (const m of props) { m.removeFromParent(); m.geometry.dispose(); m.material.dispose(); }
  actors = []; queue = []; props = []; spar = null; api.talkers.length = 0; api.version++;
}
async function onArea(area) {
  const s = ++seq; clear(); areaId = area;
  if (area === 'hub') {
    buildCrate();
    const starts = [['A', 'B'], ['C', 'J'], ['H', 'G'], ['I', 'A']];
    LOOKS.forEach((L, i) => queue.push(() => addVillager(L, ...starts[i])));
    queue.push(addCourier);
    queue.push(() => addGuard(0)); queue.push(() => addGuard(1));
  } else if (WILD[area]) {
    if (!animalsMod?.buildAnimal) return;
    try { await animalsMod.load?.(); } catch (e) { console.warn('[life] animals not loaded:', e?.message || e); return; }
    if (s !== seq) return;
    for (const h of WILD[area]) {
      const home = findClear(h.home[0], h.home[1]); if (!home) continue;
      const herd = { home, r: h.r, scareT: 0, goal: home.clone(), goalT: 0, members: [], fx: 0, fz: 0 };
      h.kinds.forEach((k, i) => queue.push(() => addAnimal(k, herd, i)));
    }
  }
}
const ground = (x, z) => { const y = game.world?.heightAt ? game.world.heightAt(x, z) : 0; return Number.isFinite(y) ? y : 0; };
function blocked(x, z, r) { _q.set(x, 0, z); game.world?.collide?.(_q, r); return Math.hypot(_q.x - x, _q.z - z) > 0.03; }
function slope(x, z) { return Math.hypot(ground(x + 0.6, z) - ground(x - 0.6, z), ground(x, z + 0.6) - ground(x, z - 0.6)) / 1.2; }
/** wildlife keeps out of the spawn clearing, portals, the arena, colliders and steep ground */
function wildOk(x, z, r) {
  const sp = game.world?.spawn?.()?.pos; if (sp && Math.hypot(x - sp.x, z - sp.z) < 12) return false;
  for (const p of game.world?.portals || []) if (Math.hypot(x - p.pos.x, z - p.pos.z) < 9) return false;
  const a = game.world?.bossArena; if (a && Math.hypot(x - a.pos.x, z - a.pos.z) < a.radius + 6) return false;
  return !blocked(x, z, r) && slope(x, z) < 0.55;
}
function findClear(x, z) {
  for (let k = 0; k < 60; k++) { const a = k * 2.4, d = Math.sqrt(k) * 1.6, nx = x + Math.cos(a) * d, nz = z + Math.sin(a) * d; if (wildOk(nx, nz, 0.9)) return new V3(nx, ground(nx, nz), nz); }
  return null;
}

/* ===================================================== actor base */
function addActor(type, model, x, z, yaw, extra) {
  const a = Object.assign({ type, model, root: model.root, pos: model.root.position, yaw, speed: 0, want: 0, t: 0, state: '', anim: '', acc: 0, lift: 0, lx: x, lz: z, mv: 0, rad: 0.35, dist: 0, tick: actors.length }, extra);
  a.pos.set(x, ground(x, z), z); a.root.rotation.y = yaw;
  a.root.traverse((o) => { if (o.isMesh) { a.mesh = a.mesh || o; o.castShadow = !!o.userData.castShadow; } });
  a.shadow = !!a.mesh?.castShadow;
  game.scene.add(a.root); actors.push(a); anim(a, 'idle');
  return a;
}
function anim(a, n) { if (a.anim === n) return; a.anim = n; a.model.setAnim?.(n, 0); }
function restart(a, n) { a.anim = n; a.model.setAnim?.(n, 0); }
function turnTo(a, yaw, rate, dt) { const d = wrap(yaw - a.yaw); const m = rate * dt; const s = Math.max(-m, Math.min(m, d * Math.min(1, dt * 7))); a.yaw = wrap(a.yaw + s); return Math.abs(d); }
const yawTo = (a, x, z) => Math.atan2(x - a.pos.x, z - a.pos.z);
function accel(a, want, dt, k = 3.5) { a.speed += Math.max(-k * dt * 1.6, Math.min(k * dt, want - a.speed)); }
/** step forward along the facing; returns false if a wall stopped it */
function step(a, dt, collide = true) {
  const d = a.speed * dt; if (d <= 0) return true;
  a.pos.x += Math.sin(a.yaw) * d; a.pos.z += Math.cos(a.yaw) * d;
  if (!collide || !game.world?.collide) return true;
  const x = a.pos.x, z = a.pos.z; game.world.collide(a.pos, a.rad); return Math.hypot(a.pos.x - x, a.pos.z - z) < 0.4 * d + 1e-4;
}

/* ===================================================== [polish] talking to the player */
function addTalker(a, look, reach = 2.3) {
  const n = { id: 'life:' + look.id, role: look.id, name: look.id, pos: a.pos, obj: a.root, model: a.model, interactPos: null, mover: true, reach, actor: a };
  a.hold = false; a.saying = false; api.talkers.push(n); api.version++; return a;
}
function hold(n, on) { const a = n?.actor; if (!a || a.hold === !!on) return; a.hold = !!on; a.saying = false; if (on) { if (a.state === 'talk' && a.mate) a.mate.t = Math.min(a.mate.t, 0.4); } else { a.model.lookAt?.(null); if (a.think === villager) { a.state = 'walk'; a.chatT = rnd(12, 24); } } }
function canTalk(n) { const a = n?.actor; if (!a) return false; if (!spar || (a !== spar.g[0] && a !== spar.g[1])) return true; return a.hold || !(spar.phase === 'won' || spar.phase === 'rise' || (spar.phase === 'swing' && spar.out === 'down')); }
/** standing with the player: brake, turn, look at them, gesture while speaking */
function held(a, dt) {
  accel(a, 0, dt, 9); step(a, dt);
  if (a.speed < 1.3) turnTo(a, yawTo(a, _head.x, _head.z), 6, dt);
  anim(a, a.speed > 2 ? 'run' : a.speed > 0.25 ? 'walk' : a.saying ? 'talk' : 'idle');
  a.model.lookAt?.(_head);
}

/* ===================================================== townspeople */
const person = (look) => { const m = game.models?.buildPerson?.(look); if (!m) throw new Error('no buildPerson'); return m; };
function addVillager(look, at, to) {
  const n = NODES[at];
  addTalker(addActor('person', person(look), n[0], n[1], Math.atan2(NODES[to][0] - n[0], NODES[to][1] - n[1]), { think: villager, node: at, next: to, prev: at, state: 'walk', off: rnd(-0.5, 0.5), pace: rnd(1.05, 1.35), chatT: rnd(4, 14), idleN: 'idle' }), look);
}
function villager(a, dt) {
  a.t -= dt; a.chatT -= dt;
  const pd = Math.hypot(_head.x - a.pos.x, _head.z - a.pos.z);
  if (a.state === 'walk') {
    const n = NODES[a.next], pn = NODES[a.prev], ex = n[0] - pn[0], ez = n[1] - pn[1], L = Math.hypot(ex, ez) || 1;   // keep right of the edge so people pass each other
    const tx = n[0] - ez / L * 0.35 + a.off * 0.3, tz = n[1] + ex / L * 0.35;
    const err = turnTo(a, yawTo(a, tx, tz), 2.6, dt);
    let want = a.pace * Math.max(0.15, Math.cos(Math.min(1.5, err)));
    if (aheadBlocked(a, 1.3)) want = 0;
    if (a.seenT > 0) { a.seenT -= dt; if ((a.waited = (a.waited || 0) + dt) < 4) { accel(a, 0, dt, 2.5); step(a, dt); turnTo(a, yawTo(a, _head.x, _head.z), 3, dt); anim(a, a.speed > 0.2 ? 'walk' : 'idle'); a.model.lookAt?.(_head); return; } }   // [polish] you walked up to them: they stop a moment
    else a.waited = 0;
    if (want === 0) { a.stuck = (a.stuck || 0) + dt; if (a.stuck > 2.5) { a.stuck = 0; const p = a.prev; a.prev = a.next; a.next = p; } } else a.stuck = 0;
    accel(a, want, dt, 2.2); step(a, dt);
    anim(a, a.speed > 0.2 ? 'walk' : 'idle');
    if (Math.hypot(tx - a.pos.x, tz - a.pos.z) < 0.7) {
      const opts = EDGES[a.next].split('').filter((k) => k !== a.prev); const nx = pick(opts.length ? opts : EDGES[a.next].split(''));
      a.prev = a.next; a.next = nx;
      if (Math.random() < 0.35) { a.state = 'rest'; a.t = rnd(3, 7); a.idleN = Math.random() < 0.5 ? 'idle2' : 'idle'; a.face = a.yaw + rnd(-1, 1); }
    }
    if (a.chatT < 0) {   // meet somebody nearby: both stop and talk
      for (const b of actors) if (b !== a && b.think === villager && !b.hold && b.state !== 'talk' && b.chatT < 4) {
        const d = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
        if (d < 3.2 && d > 0.9) { const T = rnd(7, 13); for (const [p, o, k] of [[a, b, 0], [b, a, 1]]) { p.state = 'talk'; p.t = T; p.mate = o; p.lead = k; p.swap = rnd(2, 3.5); } game.emit('lifeMeet', { a, b }); break; }
      }
    }
  } else {
    accel(a, 0, dt, 3); step(a, dt);
    if (a.state === 'talk') {
      turnTo(a, yawTo(a, a.mate.pos.x, a.mate.pos.z), 2.8, dt);
      a.swap -= dt; if (a.swap < 0) { a.swap = 2.6; a.lead ^= 1; }
      anim(a, a.speed > 0.2 ? 'walk' : a.lead ? 'talk' : 'idle'); _p.copy(a.mate.pos).y += 1.55; a.model.lookAt?.(_p);
      if (a.t <= 0) { a.state = 'walk'; a.chatT = rnd(16, 30); a.model.lookAt?.(null); }
    } else { turnTo(a, a.face, 1.6, dt); anim(a, a.speed > 0.2 ? 'walk' : a.idleN); if (a.t <= 0) a.state = 'walk'; }
  }
  if (a.state !== 'talk') a.model.lookAt?.(pd < 4 ? _head : null);
}
/** somebody (player or another actor) standing right in front? */
function aheadBlocked(a, d) {
  const sx = Math.sin(a.yaw), sz = Math.cos(a.yaw);
  const test = (x, z) => { const dx = x - a.pos.x, dz = z - a.pos.z, f = dx * sx + dz * sz, s = Math.abs(dx * sz - dz * sx); return f > 0.05 && f < d && s < 0.55; };
  if (test(_head.x, _head.z)) return true;
  for (const b of actors) if (b !== a && test(b.pos.x, b.pos.z)) return true;
  return false;
}
/** [polish] people never stand inside each other: whoever is free to move steps aside */
function apart(a, dt) {
  if (a.hold) return;
  for (const b of actors) if (b !== a && !b.sp) { const dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z, d = Math.hypot(dx, dz); if (d < 0.62 && d > 1e-3) { const k = (0.62 - d) * Math.min(1, dt * 8) / d; a.pos.x += dx * k; a.pos.z += dz * k; } }
}
function buildCrate() {
  const g = new THREE.BoxGeometry(CRATE.w, CRATE.h, CRATE.d); const map = game.modules?.textures?.tex?.('planks') || null;
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#b89a78', map, roughness: 0.9 }));
  m.position.set(CRATE.x, ground(CRATE.x, CRATE.z) + CRATE.h / 2 - 0.01, CRATE.z); m.castShadow = false; m.receiveShadow = true; m.userData.receiveShadow = true;
  game.scene.add(m); props.push(m);
}
function addCourier() { addTalker(addActor('person', person(COURIER), RUN_LOOP[0][0], RUN_LOOP[0][1], 0, { think: courier, i: 1, state: 'run', laps: 0, rad: 0.25 }), COURIER, 3.2); }
function courier(a, dt) {
  a.t -= dt;
  if (a.state === 'rest') { accel(a, 0, dt, 5); step(a, dt); turnTo(a, a.face, 2, dt); anim(a, a.speed > 0.3 ? 'walk' : a.lookN); if (a.t <= 0) a.state = 'run'; return; }
  const w = RUN_LOOP[a.i];
  if (a.state === 'hop') {   // arc over the crate, then land running
    a.hopT += dt; const T = 0.62, k = Math.min(1, a.hopT / T); a.lift = 4 * 0.5 * k * (1 - k); a.speed = 3.4; step(a, dt, false);
    if (k >= 1) { a.lift = 0; a.state = 'land'; a.t = 0.18; anim(a, 'land'); }
    return;
  }
  if (a.state === 'land') { a.speed = 2.6; step(a, dt); if (a.t <= 0) { a.state = 'run'; } return; }
  const err = turnTo(a, yawTo(a, w[0], w[1]), 4.2, dt);
  let want = 3.5 * Math.max(0.3, Math.cos(Math.min(1.4, err))); if (aheadBlocked(a, 1.5)) { a.stuck = (a.stuck || 0) + dt; want = Math.min(want, 1.4); a.yaw += dt * 2.4; a.dodgeT = 0.5; }   // swerve round people
  else if (a.dodgeT > 0) { a.dodgeT -= dt; a.yaw += dt * 3.4; }
  if (a.seenT > 0) { a.seenT -= dt; want = Math.min(want, 1.9); }   // [polish]
  accel(a, want, dt, 5); step(a, dt);
  anim(a, a.speed > 2 ? 'run' : a.speed > 0.2 ? 'walk' : 'idle');
  if (Math.hypot(w[0] - a.pos.x, w[1] - a.pos.z) < (w[2] ? 0.35 : 0.8)) {
    a.i = (a.i + 1) % RUN_LOOP.length;
    if (w[2] === 'hop') { a.yaw = 0; a.state = 'hop'; a.hopT = 0; restart(a, 'jump'); }
    else if (a.i === 0 && ++a.laps % 2 === 0) { a.state = 'rest'; a.t = rnd(4, 8); a.face = rnd(-1, 1); a.lookN = pick(['idle', 'idle2', 'talk']); }
  }
}

/* ===================================================== sparring guards */
function addGuard(i) {
  const s = i ? 1 : -1; const a = addActor('person', person(GUARDS[i]), SPAR.x + s * 2.3, SPAR.z, s > 0 ? -Math.PI / 2 : Math.PI / 2, { think: null, side: s, rad: 0.3 });
  if (!spar) spar = { g: [], phase: 'ready', t: 1, n: 0, atk: 0, out: 'block', max: 4 };
  spar.g[i] = a; addTalker(a, GUARDS[i], 3.2);
}
function goTo(a, x, z, sp, dt, face) {   // walk (also backwards / sideways) while keeping the eyes on the opponent
  const dx = x - a.pos.x, dz = z - a.pos.z, d = Math.hypot(dx, dz), s = Math.min(d, sp * dt);
  if (d > 1e-3) { a.pos.x += dx / d * s; a.pos.z += dz / d * s; }
  turnTo(a, yawTo(a, face.pos.x, face.pos.z), 5, dt); return d - s;
}
function updateSpar(dt) {
  const S = spar; if (!S || !S.g[0] || !S.g[1]) return; S.t -= dt; S.clk = (S.clk || 0) + dt;
  const [A, B] = S.g, at = S.g[S.atk], df = S.g[S.atk ^ 1];
  const close = !A.hold && !B.hold && (S.phase === 'ready' || S.phase === 'close' || S.phase === 'guard') && Math.min(Math.hypot(_head.x - A.pos.x, _head.z - A.pos.z), Math.hypot(_head.x - B.pos.x, _head.z - B.pos.z)) < (S.pause ? 1.5 : 1.2);
  if (A.hold || B.hold || close) {   // [polish] drill paused: the one you talk to faces you, the other rests and listens (also when you step into their ring)
    S.pause = true; S.phase = 'ready'; S.rung = false; S.done = false;
    for (const g of S.g) if (!g.hold) { turnTo(g, yawTo(g, _head.x, _head.z), 3, dt); anim(g, 'idle'); g.model.lookAt?.(_head); }
    return;
  }
  if (S.pause) { S.pause = false; S.t = 0.9; S.clk = 0; A.model.lookAt?.(null); B.model.lookAt?.(null); }
  const next = (p, t) => { S.phase = p; S.t = t; S.clk = 0; S.done = false; };
  switch (S.phase) {
    case 'ready': for (const g of S.g) { turnTo(g, yawTo(g, (g === A ? B : A).pos.x, (g === A ? B : A).pos.z), 4, dt); anim(g, 'combat_idle'); } if (S.t <= 0) next('close', 5); break;
    case 'close': {   // step in to blade distance, drifting back to the middle of the ring
      let far = 0; const ang = S.ang = (S.ang || 0) * 0.98;
      for (const g of S.g) { const o = g === A ? B : A; const r = goTo(g, SPAR.x + g.side * 0.85 * Math.cos(ang), SPAR.z + g.side * 0.85 * Math.sin(ang), 1.2, dt, o); far = Math.max(far, r); anim(g, r > 0.06 ? 'walk' : 'combat_idle'); }
      if (far < 0.05 || S.t <= 0) next('guard', rnd(0.5, 1.1)); break;
    }
    case 'guard': for (const g of S.g) anim(g, 'combat_idle');
      if (S.t <= 0) { if (S.n >= S.max) { S.out = 'down'; S.n = 0; S.max = 4 + Math.floor(Math.random() * 3); } else { S.out = pick(['block', 'block', 'dodge', 'hit']); S.n++; } next('swing', 1.35); restart(at, S.n % 2 ? 'attack' : 'attack2'); }
      break;
    case 'swing': {
      const hitT = at.model.hitTimes?.attack ?? 0.78, dodgeT = 0.42;
      turnTo(at, yawTo(at, df.pos.x, df.pos.z), 3, dt);
      if (S.clk > hitT - 0.55 && S.clk < hitT) goTo(at, df.pos.x - (df.pos.x - at.pos.x) * 0.9, df.pos.z - (df.pos.z - at.pos.z) * 0.9, S.out === 'dodge' ? 0.5 : 0.25, dt, df);   // small lunge
      if (S.out === 'block') { if (S.clk > hitT - 0.35 && !S.done) { S.done = true; restart(df, 'block'); } if (S.done && !S.rung && S.clk > hitT) { S.rung = true; clang(at, df); } if (S.done && S.clk > hitT + 0.4) anim(df, 'combat_idle'); }
      else if (S.out === 'dodge') {
        if (S.clk > hitT - 0.28) { if (!S.done) { S.done = true; S.dir = pick([-1, 0, 1]); restart(df, S.dir < 0 ? 'dodge_l' : S.dir > 0 ? 'dodge_r' : 'dodge_b'); }
          const k = S.clk - (hitT - 0.28); if (k < dodgeT) { const v = 1.15 / dodgeT * dt * (1.6 - 1.2 * k / dodgeT), y = df.yaw + (S.dir ? -S.dir * Math.PI / 2 : Math.PI); df.pos.x += Math.sin(y) * v; df.pos.z += Math.cos(y) * v; } else anim(df, 'combat_idle'); }
      } else if (S.clk > hitT && !S.done) { S.done = true; restart(df, S.out === 'down' ? 'die' : 'hit'); clang(at, df, 0.7); }
      else if (S.done && S.out === 'hit') { if (S.clk < hitT + 0.2) { df.pos.x -= Math.sin(df.yaw) * dt * 1.2; df.pos.z -= Math.cos(df.yaw) * dt * 1.2; } if (S.clk > hitT + 0.5) anim(df, 'combat_idle'); }
      if (S.clk > (at.model.durations?.attack ?? 1.3)) anim(at, 'combat_idle');
      if (S.t <= 0 && S.clk > hitT + 0.55) { S.rung = false; if (S.out === 'down') next('won', 1.9); else { if (Math.random() < 0.7) S.atk ^= 1; next('close', 4); } }
      break;
    }
    case 'won': anim(at, S.clk > 0.3 ? 'cheer' : 'combat_idle'); if (S.t <= 0) { next('rise', game.anim?.clips?.human?.getup?.dur ?? 0.6); const hp = df.model.bones?.hips?.position, c = Math.cos(df.yaw), s = Math.sin(df.yaw); S.ox = hp ? hp.x * c + hp.z * s : 0; S.oz = hp ? hp.z * c - hp.x * s : 0; restart(df, 'getup'); } break;
    case 'rise': anim(at, S.clk < 0.7 ? 'cheer' : 'idle'); if (S.ox !== undefined) { const k = Math.min(1, dt / 0.17), j = S.rk = Math.min(1, (S.rk || 0) + k), f = Math.min(k, 1 - (j - k)); df.pos.x += S.ox * f; df.pos.z += S.oz * f; if (j >= 1) { S.ox = undefined; S.rk = 0; } }   // stand up where the fall ended
      if (S.t <= 0) { anim(df, 'combat_idle'); S.atk ^= 1; next('close', 5); } break;
  }
}
function clang(at, df, v = 1) {
  const d = Math.hypot(_head.x - df.pos.x, _head.z - df.pos.z); if (d > 16) return;
  _p.set((at.pos.x + df.pos.x) / 2, df.pos.y + 1.25, (at.pos.z + df.pos.z) / 2);
  if (v === 1) game.combat?.sparks?.(_p, 7, 0xffd890, 2);
  game.audio?.play?.(v === 1 ? 'block' : 'hit', { pos: _p, vol: 0.3 * v });
}

/* ===================================================== wildlife */
function addAnimal(kind, herd, i) {
  const m = animalsMod.buildAnimal(kind); if (!m) return;
  let x = herd.home.x, z = herd.home.z; for (let k = 0; k < 12; k++) { const a = i * 2.1 + k, d = 1.5 + i * 1.3; if (wildOk(herd.home.x + Math.cos(a) * d, herd.home.z + Math.sin(a) * d, 0.6)) { x = herd.home.x + Math.cos(a) * d; z = herd.home.z + Math.sin(a) * d; break; } }
  const sp = SPEC[kind];
  const a = addActor('animal', m, x, z, Math.random() * TAU, { think: animal, kind, sp, herd, lead: i === 0, state: 'graze', t: rnd(1, 6), rad: sp.rad, goal: new V3(x, 0, z), jumpT: rnd(1.5, 4), avoid: 0, probeT: 0, pace: rnd(0.9, 1.1) });
  herd.members.push(a);
}
function threat(a, r) {   // nearest player / enemy inside r -> _p, distance (or 0)
  let bd = r, hit = false; const test = (p) => { const d = Math.hypot(p.x - a.pos.x, p.z - a.pos.z); if (d < bd) { bd = d; hit = true; _p.set(p.x, 0, p.z); } };
  test(_head);
  const L = game.enemies?.list?.(); if (L) for (let i = 0; i < L.length; i++) if (!L[i].dead) test(L[i].pos);
  return hit ? bd : 0;
}
function animal(a, dt) {
  const h = a.herd, sp = a.sp; a.t -= dt; a.probeT -= dt; a.jumpT -= dt;
  // ---- senses (a few times a second)
  if (a.probeT <= 0) {
    a.probeT = 0.16 + (a.tick % 4) * 0.02;
    const d = threat(a, a.state === 'flee' ? sp.scare * 1.9 : sp.scare);
    if (d) { const L = Math.hypot(a.pos.x - _p.x, a.pos.z - _p.z) || 1; h.fx = (a.pos.x - _p.x) / L; h.fz = (a.pos.z - _p.z) / L; if (d < sp.scare || a.state === 'flee') h.scareT = Math.max(h.scareT, a.state === 'flee' ? 1.2 : 3.2); }
    // look ahead: steer round trees, rocks, steep ground and the no-go zones
    a.avoid = 0;
    if (a.speed > 0.2) {
      const R = 1.2 + a.speed * 0.55; const free = (o) => wildOk(a.pos.x + Math.sin(a.yaw + o) * R, a.pos.z + Math.cos(a.yaw + o) * R, a.rad + 0.15) && !blocked(a.pos.x + Math.sin(a.yaw + o) * R * 0.5, a.pos.z + Math.cos(a.yaw + o) * R * 0.5, a.rad);
      if (!free(0)) { for (const o of [0.5, -0.5, 1.0, -1.0, 1.7, -1.7, 2.6]) if (free(o)) { a.avoid = o; break; } if (!a.avoid) a.avoid = 2.8; }
    }
  }
  if (h.scareT > 0 && a.state !== 'flee' && a.state !== 'jump') { if (a.react == null) a.react = a.lead ? 0.05 : rnd(0.1, 0.45); a.react -= dt; if (a.react <= 0) { a.react = null; a.state = 'flee'; a.model.lookAt?.(null); } else anim(a, 'idle'); }
  switch (a.state) {
    case 'graze': case 'look': {
      accel(a, 0, dt, 2); step(a, dt);
      anim(a, a.speed > 0.15 ? 'walk' : a.state === 'graze' ? 'eat' : a.idleN || 'idle');
      if (a.t <= 0) {
        if (a.state === 'graze' && Math.random() < 0.45) { a.state = 'look'; a.t = rnd(2, 4.5); a.idleN = Math.random() < 0.5 ? 'idle' : 'idle2'; }
        else {
          if (a.lead || h.members[0] === a) { for (let k = 0; k < 8; k++) { const an = Math.random() * TAU, d = Math.sqrt(Math.random()) * h.r * 0.6, x = h.home.x + Math.cos(an) * d, z = h.home.z + Math.sin(an) * d; if (wildOk(x, z, 0.8)) { h.goal.set(x, 0, z); break; } } }
          for (let k = 0; k < 8; k++) {   // own spot near the leader's, not on top of another animal
            a.goal.set(h.goal.x + rnd(-4.5, 4.5), 0, h.goal.z + rnd(-4.5, 4.5));
            if (h.members.every((b) => b === a || Math.min(Math.hypot(b.pos.x - a.goal.x, b.pos.z - a.goal.z), Math.hypot(b.goal.x - a.goal.x, b.goal.z - a.goal.z)) > sp.gap * 1.2)) break;
          }
          a.state = 'walk'; a.t = 14;
        }
      }
      break;
    }
    case 'walk': {
      const err = turnTo(a, a.avoid ? a.yaw + a.avoid : yawTo(a, a.goal.x, a.goal.z), sp.turn * 0.75, dt);
      accel(a, sp.walk * a.pace * Math.max(0.35, Math.cos(Math.min(1.4, err))), dt, 1.6); separate(a, dt); step(a, dt); anim(a, 'walk');
      if (Math.hypot(a.goal.x - a.pos.x, a.goal.z - a.pos.z) < 1.1 || a.t <= 0) { a.state = Math.random() < 0.7 ? 'graze' : 'look'; a.t = rnd(6, 14); }
      break;
    }
    case 'flee': {
      const hx = h.home.x - a.pos.x, hz = h.home.z - a.pos.z, hd = Math.hypot(hx, hz), k = Math.min(1.1, Math.max(0, hd - h.r) / 14);   // away from the danger, curving back toward home ground
      const yaw = Math.atan2(h.fx + hx / (hd || 1) * k, h.fz + hz / (hd || 1) * k) + Math.sin(game.time * 0.7 + a.tick) * 0.25;
      const err = turnTo(a, a.avoid ? a.yaw + a.avoid : yaw, a.speed < 1.5 ? sp.turn * 1.9 : sp.turn, dt);
      accel(a, sp.run * a.pace * (err > 1.2 ? 0.55 : 1), dt, 6.5); separate(a, dt); step(a, dt); anim(a, a.speed > sp.run * 0.32 ? 'run' : 'walk');
      if (a.jumpT <= 0 && a.speed > sp.run * 0.8 && !a.avoid && err < 0.3) { a.jumpT = rnd(2.2, 6); if (Math.random() < sp.jump) { a.state = 'jump'; a.jt = 0; a.jd = Math.min(1.1, a.model.durations?.jump || 0.75); restart(a, 'jump'); } }
      if (h.scareT <= 0) { a.state = 'settle'; a.t = rnd(0.6, 1.6); a.goal.copy(a.pos).addScaledVector(_q.set(Math.sin(a.yaw), 0, Math.cos(a.yaw)), 5); }
      break;
    }
    case 'jump': { a.jt += dt; const k = Math.min(1, a.jt / a.jd); a.lift = 4 * (a.kind === 'pig' ? 0.18 : 0.42) * k * (1 - k); step(a, dt); if (k >= 1) { a.lift = 0; a.state = 'flee'; anim(a, 'run'); } break; }
    case 'settle': { if (a.avoid) turnTo(a, a.yaw + a.avoid, sp.turn, dt); accel(a, sp.walk, dt, 2.4); step(a, dt); anim(a, a.speed > sp.run * 0.32 ? 'run' : 'walk'); if (a.t <= 0 && a.speed < sp.walk * 1.3) { a.state = 'look'; a.idleN = 'idle'; a.t = rnd(2, 4); } break; }
  }
}
function separate(a, dt) { for (const b of a.herd.members) if (b !== a) { const dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z, d = Math.hypot(dx, dz), m = a.sp.gap; if (d < m && d > 1e-3) { a.pos.x += dx / d * (m - d) * dt * 1.5; a.pos.z += dz / d * (m - d) * dt * 1.5; } } }

/* ===================================================== update (distance LOD) */
export function update(dt) {
  if (queue.length) { const f = queue.shift(); try { f(); } catch (e) { console.warn('[life] build failed:', e); } }
  if (!actors.length) return;
  _head.copy(game.input.head.pos); if (_head.lengthSq() === 0 && game.camera) game.camera.getWorldPosition(_head);
  const herds = new Set(); for (const a of actors) if (a.herd && !herds.has(a.herd)) { herds.add(a.herd); a.herd.scareT = Math.max(0, a.herd.scareT - dt); }
  if (spar) { const g = spar.g[0]; if (g && Math.hypot(_head.x - g.pos.x, _head.z - g.pos.z) < 60) updateSpar(dt); }
  for (let i = 0; i < actors.length; i++) {
    const a = actors[i]; a.dist = Math.hypot(_head.x - a.pos.x, _head.z - a.pos.z);
    const vis = a.dist < (a.sp ? 48 : 60); if (a.root.visible !== vis) a.root.visible = vis;
    a.acc += dt; a.tick++;
    if (a.dist > 20 && (a.tick & (vis ? 1 : 7))) continue;   // half rate beyond 20 m, a trickle when hidden
    const d = Math.min(0.12, a.acc); a.acc = 0;
    try { if (a.hold && a.state !== 'hop') held(a, d); else a.think?.(a, d); } catch (e) { if (!a._err) { a._err = 1; console.warn('[life] think', e); } }
    if (a.think && !a.sp && a.state !== 'hop') apart(a, d);
    a.pos.y = ground(a.pos.x, a.pos.z) + a.lift; a.root.rotation.y = a.yaw;
    if (a.sp) {   // four legs: tilt the body with the ground so no foot hangs or sinks
      const L = a.sp.len, W = a.rad * 0.6, sn = Math.sin(a.yaw), cs = Math.cos(a.yaw), k = 1 - Math.exp(-d * 9), air = a.state === 'jump' ? 0.4 : 1;
      const px = -Math.atan2(ground(a.pos.x + sn * L, a.pos.z + cs * L) - ground(a.pos.x - sn * L, a.pos.z - cs * L), 2 * L), rz = Math.atan2(ground(a.pos.x + cs * W, a.pos.z - sn * W) - ground(a.pos.x - cs * W, a.pos.z + sn * W), 2 * W);
      a.root.rotation.order = 'YXZ'; a.root.rotation.x += (px * air - a.root.rotation.x) * k; a.root.rotation.z += (rz * 0.8 * air - a.root.rotation.z) * k; a.pos.y += 0.02;
    }
    if (!vis) { a.lx = a.pos.x; a.lz = a.pos.z; continue; }
    if (a.mesh && a.shadow) a.mesh.castShadow = a.dist < 16;
    const mv = Math.hypot(a.pos.x - a.lx, a.pos.z - a.lz) / Math.max(d, 1e-3); a.lx = a.pos.x; a.lz = a.pos.z; a.mv += (mv - a.mv) * Math.min(1, d * 9);
    a.model.setMoveSpeed?.(a.mv);
    try { a.model.update?.(d); } catch (e) { if (!a._err2) { a._err2 = 1; console.warn('[life] model.update', e); } }
  }
}
