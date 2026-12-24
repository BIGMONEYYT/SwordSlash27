// SwordSlash 27 RPG — enemies (Helper 2): spawning per floor, AI with telegraphed attacks, stagger/block, death + rewards,
// bosses with patterns + phases, party scaling, gate unlock, host-sync API for net.js.
//
// API (game.enemies):
//   list()                      -> all live enemy objects {id, typeId, def, pos, yaw, hp, maxHp, state, isBoss, phase, root, ...}
//   hitTargets()                -> enemies that can be hit now (with pos, radius, capsules())
//   blockers()                  -> enemies whose weapon can clash/block: [{id, weapon:{base,tip}}]
//   damage(id, amount, opts)    -> number dealt. opts {from:'local'|'net'|peerId, crit, part, pos, dir}. On a non-host peer this
//                                  predicts locally and forwards with game.net.sendEnemyDamage(id, amount, opts).
//   block(id, {pos, force})     -> true if it parried an attack (enemy staggers)
//   boss()                      -> {id, name, hp, maxHp, phase, engaged} | null  (for HUD)
//   serialize()                 -> snapshot (host)   [{id,t,x,y,z,yaw,hp,mhp,s,ph,b}]
//   apply(snapshot)             -> mirror host snapshot (non-host peers)
//   isHost()                    -> game.net?.isAreaHost?.() ?? true
//   spawn(typeId, pos)          -> enemy (debug / summons)
//   clear()
// Events emitted: enemyKilled, bossDefeated, bossEngaged {floor, name}, bossPhase {phase}, enemyHit {id, damage, pos, crit}, toast
// Events listened: areaChanged, 'net:enemyHit' {damage, enemyId} (a host-simulated enemy struck me)
let game, THREE, D;
const E = {};
const enemies = []; let nextId = 1;
let bossDown = false;   // [final] I saw this floor's boss die (then a new one takes 2 min)
let zones = [], arena = null, bossEnemy = null, bossRespawnT = -1, spawnT = 0, floorN = 0, gateAnim = null;
const MAX_ACTIVE = 8, PER_ZONE = 2, ZONE_RESPAWN = 22, LEASH = 34;
let _a, _b, _c, _d, _q, _up, _tmpCol;
// [play] what the game modes (modes.js) may change while one runs. hit(e, amount, opts) -> amount (my own blows only) ; front = how many ordinary
// creatures may press in and attack at the same time (the others circle a little further out) ; slow = speed of all opponents (1 = normal, alone only)
const MODS = { hit: null, front: Infinity, slow: 1, dress: null };
const CURVE = {   // [play] what an ordinary creature / a boss is worth at level 1, 10, 20, 30, 40, 50 (from the ENEMIES table)
  hp: [30, 125, 300, 470, 670, 880], dmg: [6, 24, 50, 86, 128, 180], xp: [9, 85, 215, 480, 830, 1500], money: [3, 20, 48, 108, 180, 320],
  bhp: [330, 780, 1950, 4000, 5500, 7800], bdmg: [11, 24, 41, 84, 112, 158], bxp: [60, 600, 2400, 8000, 15000, 30000], bmoney: [40, 150, 600, 2500, 5000, 10000],
};
const curve = (k, lv) => { const t = CURVE[k], x = lv < 10 ? (lv - 1) / 9 : Math.min(5, lv / 10), i = Math.min(4, Math.floor(x)); return t[i] + (t[i + 1] - t[i]) * (x - i); };
/** [play] the same creature at another level: a wolf from the first floor can be a match for anybody. k: {hp, dmg, xp, money, windup, speed} extra factors */
function scaled(typeId, lv, k = {}) {
  const d = D.ENEMIES[typeId]; if (!d) return null; const b = d.boss ? 'b' : '', f = (n) => curve(b + n, lv) / curve(b + n, d.level) * (k[n] ?? 1);
  return { ...d, level: lv, hp: Math.max(1, Math.round(d.hp * f('hp'))), dmg: Math.max(1, Math.round(d.dmg * f('dmg'))), xp: Math.round(d.xp * f('xp')), money: Math.round(d.money * f('money')), windup: d.windup * (k.windup ?? 1), speed: d.speed * (k.speed ?? 1), aggro: k.aggro ?? d.aggro };
}
// shared visuals
let barGeo, barBgMat, barFillMat, barBossMat;
let ringGeo, discGeo, rectGeo, coneGeo, arcGeo, bandGeo, telegraphs = [], spikeMesh = null, spikes = [], fxRings = [], breathMesh = null;
let bolts = [];   // [u4] lightning bolt pool (Caeric / storm floor)
const SPIKE_COL = { gnarlroot: 0x5a3a22, isveld: 0xbfe8ff, oldsallow: 0x3a4a34, caeric: 0x9fb8e8 };   // [u4] spike-line colour per boss
const SHARD_COL = { oldsallow: 0x6ad8c0, caeric: 0xa8d0ff };   // [u4]

export function init(g) {
  game = g; THREE = g.THREE; D = g.data;
  _a = new THREE.Vector3(); _b = new THREE.Vector3(); _c = new THREE.Vector3(); _d = new THREE.Vector3(); _q = new THREE.Quaternion(); _up = new THREE.Vector3(0, 1, 0);
  _tmpCol = new THREE.Color();
  makeShared();
  defineApi(E, { stagger: (id, secs = 0.8) => { const e = enemies.find((x) => x.id === id); if (e && !e.dead) stagger(e, e.isBoss ? Math.min(secs, 0.5) : secs); }, list: () => enemies, hitTargets, blockers, damage, block, boss: bossInfo, serialize, apply, isHost, spawn, clear, update, scaled, ring: fxRing, mark: telegraph, engage: (id) => { const e = enemies.find((x) => x.id === id); if (e && !e.dead && !e.brain) engage(e); }, mods: MODS, finisher: finisherHold, finisherJolt, get count() { return enemies.length; } });   // [u6] finisher
  game.on('areaChanged', (e) => onArea(e.area));
  game.on('net:enemyHit', (e) => remoteStrike(e));
  return E;
}

function isHost() { const n = game.net; if (!n || typeof n.isAreaHost !== 'function') return true; try { return n.isAreaHost() !== false; } catch (e) { return true; } }
function partySize() {
  const p = game.player?.party; if (!p) return 1;
  if (Array.isArray(p)) return Math.max(1, p.length);
  const m = p.members; if (Array.isArray(m)) return Math.max(1, m.length); if (m && typeof m === 'object') return Math.max(1, Object.keys(m).length);
  return 1;
}

/* ===================================================== shared visuals */
function makeShared() {
  barGeo = new THREE.PlaneGeometry(1, 1); barGeo.translate(0.5, 0, 0);
  barBgMat = new THREE.MeshBasicMaterial({ color: 0x1a0e0a, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false, fog: false });
  barFillMat = new THREE.MeshBasicMaterial({ color: 0xd8382a, transparent: true, depthWrite: false, toneMapped: false, fog: false });
  barBossMat = new THREE.MeshBasicMaterial({ color: 0xffa020, transparent: true, depthWrite: false, toneMapped: false, fog: false });
  ringGeo = new THREE.RingGeometry(0.88, 1, 40); ringGeo.rotateX(-Math.PI / 2);
  discGeo = new THREE.CircleGeometry(1, 40); discGeo.rotateX(-Math.PI / 2);
  rectGeo = new THREE.PlaneGeometry(1, 1); rectGeo.rotateX(-Math.PI / 2); rectGeo.translate(0, 0, -0.5);     // extends along -Z from origin
  coneGeo = new THREE.CircleGeometry(1, 24, Math.PI / 2 - 0.45, 0.9); coneGeo.rotateX(-Math.PI / 2);          // sector toward -Z, ±26°
  arcGeo = new THREE.CircleGeometry(1, 28, Math.PI / 2 - ARC, ARC * 2); arcGeo.rotateX(-Math.PI / 2);          // [polish] boss swings: shows exactly the area that gets hit
  bandGeo = new THREE.RingGeometry(0.5, 1, 56); bandGeo.rotateX(-Math.PI / 2);          // [polish] second bell toll: safe in the middle
  for (let i = 0; i < 12; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
    const m = new THREE.Mesh(discGeo, mat); m.visible = false; m.renderOrder = 3; m.frustumCulled = false; game.scene.add(m);
    telegraphs.push({ mesh: m, t: 0, dur: 1, active: false, kind: 'circle' });
  }
  for (let i = 0; i < 6; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffc080, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
    const m = new THREE.Mesh(ringGeo, mat); m.visible = false; m.frustumCulled = false; game.scene.add(m);
    fxRings.push({ mesh: m, t: 0, dur: 0.5, r0: 0.5, r1: 3, active: false });
  }
  // root/ice spikes (one instanced mesh)
  const sg = new THREE.ConeGeometry(0.22, 1.4, 6); sg.translate(0, 0.7, 0);
  spikeMesh = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.9, flatShading: true }), 72);
  spikeMesh.count = 0; spikeMesh.frustumCulled = false; game.scene.add(spikeMesh);
  // fire breath cone
  const bg = new THREE.ConeGeometry(1, 1, 18, 1, true); bg.translate(0, -0.5, 0); bg.rotateX(-Math.PI / 2);   // apex at origin, opens toward -Z
  breathMesh = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ color: 0xff6a1a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }));
  breathMesh.visible = false; breathMesh.frustumCulled = false; game.scene.add(breathMesh);
  // [u4] lightning bolts: a jagged vertical ribbon (two crossed quads strips), additive, preallocated
  const bp = [], bi = []; const H = 14, N = 10; let x = 0, z = 0;
  for (let i = 0; i <= N; i++) { const y = H * (1 - i / N); if (i && i < N) { x += (Math.random() - 0.5) * 0.9; z += (Math.random() - 0.5) * 0.9; } else if (i === N) { x *= 0.2; z *= 0.2; } const w = 0.09 + 0.05 * (1 - i / N); bp.push(x - w, y, z, x + w, y, z, x, y, z - w, x, y, z + w); if (i < N) { const k = i * 4; bi.push(k, k + 4, k + 1, k + 1, k + 4, k + 5, k + 2, k + 6, k + 3, k + 3, k + 6, k + 7); } }
  const bg2 = new THREE.BufferGeometry(); bg2.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bg2.setIndex(bi);
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(bg2, new THREE.MeshBasicMaterial({ color: 0xcfe4ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }));
    m.visible = false; m.frustumCulled = false; game.scene.add(m); bolts.push({ mesh: m, t: 0, active: false });
  }
}
function bolt(pos) {   // [u4]
  const b = bolts.find((x) => !x.active) || bolts[0]; if (!b) return;
  b.active = true; b.t = 0; b.mesh.visible = true; b.mesh.position.set(pos.x, groundAt(pos.x, pos.z), pos.z); b.mesh.rotation.y = Math.random() * 6; b.mesh.scale.set(1, 1, 1);
}
function telegraph(kind, pos, yaw, size, dur, color = 0xff2a1a) {
  const t = telegraphs.find((x) => !x.active) || telegraphs[0];
  t.active = true; t.t = 0; t.dur = dur; t.kind = kind;
  const m = t.mesh; m.geometry = kind === 'circle' ? discGeo : kind === 'line' ? rectGeo : kind === 'arc' ? arcGeo : kind === 'band' ? bandGeo : coneGeo;
  m.material.color.setHex(color);
  m.position.set(pos.x, groundAt(pos.x, pos.z) + 0.06, pos.z); m.rotation.set(0, yaw, 0);
  if (kind === 'circle') m.scale.set(size, 1, size); else if (kind === 'line') m.scale.set(size.w, 1, size.l); else m.scale.set(size, 1, size);
  m.visible = true; return t;
}
function fxRing(pos, r0, r1, dur, color = 0xffc080) {
  const f = fxRings.find((x) => !x.active) || fxRings[0];
  f.active = true; f.t = 0; f.dur = dur; f.r0 = r0; f.r1 = r1; f.mesh.material.color.setHex(color);
  f.mesh.position.set(pos.x, groundAt(pos.x, pos.z) + 0.08, pos.z); f.mesh.visible = true;
}
function spikeLine(from, yaw, len, color, add) {
  if (!add) spikes.length = 0; spikeMesh.material.color.setHex(color || 0x5a3a22);
  const n = Math.min(24, Math.round(len / 0.7));
  for (let i = 0; i < n; i++) {
    const d = 1.2 + i * (len - 1.2) / n;
    spikes.push({ x: from.x - Math.sin(yaw) * d + (Math.random() - 0.5) * 0.6, z: from.z - Math.cos(yaw) * d + (Math.random() - 0.5) * 0.6, t: -i * 0.03, s: 0.7 + Math.random() * 0.6, r: Math.random() * 6 });
  }
}
const _m4 = () => _mat || (_mat = new THREE.Matrix4()); let _mat = null; let _sq = null, _ss = null;
function updateFx(dt) {
  for (const t of telegraphs) {
    if (!t.active) continue; t.t += dt;
    const k = t.t / t.dur;
    t.mesh.material.opacity = k < 1 ? 0.12 + 0.4 * k + 0.12 * Math.sin(t.t * 22) * k : Math.max(0, 0.7 - (k - 1) * 6);
    if (k > 1.15) { t.active = false; t.mesh.visible = false; }
  }
  for (const b of bolts) {   // [u4]
    if (!b.active) continue; b.t += dt; const k = b.t / 0.28;
    b.mesh.material.opacity = k < 1 ? (1 - k) * (0.7 + 0.3 * Math.sin(b.t * 90)) : 0; b.mesh.scale.x = b.mesh.scale.z = 1 + k * 0.6;
    if (k >= 1) { b.active = false; b.mesh.visible = false; }
  }
  for (const f of fxRings) {
    if (!f.active) continue; f.t += dt; const k = f.t / f.dur;
    const r = f.r0 + (f.r1 - f.r0) * Math.sqrt(Math.min(1, k)); f.mesh.scale.set(r, 1, r);
    f.mesh.material.opacity = Math.max(0, 1 - k) * 0.9; if (k >= 1) { f.active = false; f.mesh.visible = false; }
  }
  if (spikes.length) {
    const M = _m4(); if (!_sq) { _sq = new THREE.Quaternion(); _ss = new THREE.Vector3(); }
    let n = 0, alive = false;
    for (const s of spikes) {
      s.t += dt; if (s.t < 0) continue;
      const k = s.t < 0.12 ? s.t / 0.12 : s.t < 1.0 ? 1 : Math.max(0, 1 - (s.t - 1.0) / 0.4);
      if (s.t < 1.4) alive = true;
      _a.set(s.x, groundAt(s.x, s.z) - 0.1, s.z); _sq.setFromAxisAngle(_up, s.r); _ss.set(s.s, s.s * Math.max(0.01, k), s.s);
      M.compose(_a, _sq, _ss); spikeMesh.setMatrixAt(n++, M);
    }
    spikeMesh.count = n; spikeMesh.instanceMatrix.needsUpdate = true;
    if (!alive) { spikes.length = 0; spikeMesh.count = 0; }
  }
}
function groundAt(x, z) { return game.world?.heightAt?.(x, z) ?? 0; }

/* ===================================================== models */
const FALLBACK_COLORS = { mossling: 0x5a8a3a, bramblehog: 0x6a4a30, thornwolf: 0x4a4a40, ashcrawler: 0x3a2a24, cinderimp: 0xc04020, slagbrute: 0x4a3a34,
  frostfang: 0xc8d8e8, rimesentinel: 0x8ab0d0, snowhusk: 0xe8e8ea, gnarlroot: 0x5a4028, vharka: 0x8a2010, isveld: 0xd8e8f8,
  boglurker: 0x4a4430, reedwraith: 0x3a4a3a, mirefang: 0x3a4028, galeharpy: 0x6a7080, stormknight: 0x5a6274, thundergolem: 0x6a6c72, oldsallow: 0x4a5a50, caeric: 0x4a5268 };   // [u4]
function fallbackModel(def) {
  const big = def.boss ? (def.id === 'isveld' || def.id === 'caeric' ? 1.25 : 2.6) : ({ mossling: 0.8, bramblehog: 0.9, thornwolf: 1, slagbrute: 1.5, snowhusk: 1.6 }[def.id] || 1.1);
  const h = 1.6 * big, r = 0.32 * big;
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: FALLBACK_COLORS[def.id] || 0x777777, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(r, h * 0.45, 4, 10), mat); body.position.y = h * 0.45; root.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(r * 0.7, 12, 8), mat); head.position.y = h * 0.88; root.add(head);
  const eyeM = new THREE.MeshBasicMaterial({ color: 0xffd040 });
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(r * 0.12, 6, 4), eyeM); e.position.set(s * r * 0.3, h * 0.9, r * 0.6); root.add(e); }
  const arm = new THREE.Group(); arm.position.set(r * 1.05, h * 0.7, 0); root.add(arm);
  const club = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * big, 0.06 * big, 0.9 * big, 8), new THREE.MeshStandardMaterial({ color: 0x6a5040, roughness: 0.9 }));
  club.position.set(0, -0.1 * big, 0.45 * big); club.rotation.x = Math.PI / 2; arm.add(club);
  const wb = new THREE.Vector3(0, 0, 0.1 * big), wt = new THREE.Vector3(0, 0, 0.9 * big);
  let anim = 'idle', at = 0;
  const caps = [{ a: new THREE.Vector3(), b: new THREE.Vector3(), r: r * 1.05, part: 'body' }, { a: new THREE.Vector3(), b: new THREE.Vector3(), r: r * 0.75, part: 'head' }];
  const weapon = def.blockable ? { base: new THREE.Vector3(), tip: new THREE.Vector3() } : null;
  return {
    root, height: h, radius: r * 1.2, weapon, fallback: true,
    setAnim(name) { if (name !== anim) { anim = name; at = 0; } },
    update(dt) {
      at += dt;
      let ax = -0.2, sink = 0;
      if (anim === 'walk' || anim === 'run') { body.position.y = h * 0.45 + Math.abs(Math.sin(at * (anim === 'run' ? 14 : 8))) * 0.05 * big; ax = -0.2 + Math.sin(at * 8) * 0.3; }
      else if (anim === 'attack' || anim === 'windup' || anim === 'slam' || anim === 'breath') ax = -Math.min(1, at / 0.5) * 2.1;
      else if (anim === 'strike') ax = -2.1 + Math.min(1, at / 0.12) * 3.0;
      else if (anim === 'hit') ax = 0.4;
      else if (anim === 'die') { root.rotation.z = Math.min(1, at / 0.6) * 1.5; sink = Math.max(0, at - 1.8) * 0.4; }
      arm.rotation.x = ax; root.children[0].position.y -= 0; if (sink) root.position.y -= sink * dt * 2;
    },
    capsules() {
      root.updateMatrixWorld(true);
      caps[0].a.set(0, r * 1.2, 0).applyMatrix4(root.matrixWorld); caps[0].b.set(0, h * 0.72, 0).applyMatrix4(root.matrixWorld);
      caps[1].a.set(0, h * 0.88, 0).applyMatrix4(root.matrixWorld); caps[1].b.copy(caps[1].a);
      if (weapon) { weapon.base.copy(wb).applyMatrix4(arm.matrixWorld); weapon.tip.copy(wt).applyMatrix4(arm.matrixWorld); }
      return caps;
    },
    dispose() { root.traverse((o) => o.geometry?.dispose?.()); mat.dispose(); },
  };
}
function buildModel(def) {
  let m = null;
  try {
    const M = game.models;
    if (def.animal && game.animals?.buildAnimal) { try { m = game.animals.buildAnimal(def.animal); } catch (e) { m = null; } }   // [anim] premade animal body
    if (m?.root) { /* done */ }
    else if (def.boss && M?.buildBoss) m = M.buildBoss(def.id);
    else if (M?.buildEnemy) m = M.buildEnemy(def.animal ? 'thornwolf' : def.id);
  } catch (e) { console.warn('[enemies] model build failed for', def.id, e); m = null; }
  if (!m || !m.root) m = fallbackModel(def);
  if (!m.height) m.height = 1.6; if (!m.radius) m.radius = def.radius || 0.45;
  return m;
}

/* ===================================================== spawning */
function clear() {
  for (const e of enemies) removeModel(e);
  enemies.length = 0; bossEnemy = null; bossRespawnT = -1; bossDown = false;
  for (const t of telegraphs) { t.active = false; t.mesh.visible = false; }
  spikes.length = 0; spikeMesh.count = 0; breathMesh.visible = false;
}
function removeModel(e) { try { e.hooks?.gone?.(e); } catch (err) { /* ignore */ } if (e.bar) e.bar.removeFromParent(); e.root.removeFromParent(); try { e.model.dispose?.(); } catch (err) { /* ignore */ } }
function onArea(area) {
  clear(); gateAnim = null;
  const f = D.floorOf ? D.floorOf(area) : null;
  floorN = f ? f.n : 0;
  zones = []; arena = null;
  if (!f) return;
  const ws = game.world?.enemySpawns || [];
  zones = ws.map((z, i) => ({ pos: z.pos.clone ? z.pos.clone() : new THREE.Vector3(z.pos.x, z.pos.y || 0, z.pos.z), radius: z.radius || 5, typeId: z.typeId && D.ENEMIES[z.typeId] ? z.typeId : null, i, next: 0, pop: 0 }));
  if (game.activities?.loadingArena) { zones = []; spawnT = 1e9; return; }   // [play] an activity runs here: it spawns its own opponents
  arena = game.world?.bossArena || null;
  spawnT = 0;
  if (!isHost()) return;
  // initial population: fill zones that aren't right on top of the player spawn
  fillZones(true);
  if (arena) {
    spawnBoss();
    if (game.state?.bossesBeaten?.includes(floorN)) openGate(true);
  }
}
function pickType(z) {
  if (z.typeId) return z.typeId;
  const f = D.FLOORS[floorN - 1]; const list = f.enemies;
  // deeper zones (further from the floor spawn) lean to the tougher enemies
  const sp = game.world?.spawn?.(game.area)?.pos;
  const far = sp ? Math.min(1, z.pos.distanceTo(sp) / 80) : 0.5;
  const r = Math.random() * 0.8 + far * 0.45;
  return list[Math.min(list.length - 1, Math.floor(r * list.length))];
}
function fillZones(initial) {
  if (!zones.length) return;
  const head = game.input.head.pos; const now = game.time;
  let active = enemies.filter((e) => !e.dead && !e.isBoss && !e.minion).length;
  const order = zones.slice().sort(() => Math.random() - 0.5);
  for (const z of order) {
    if (active >= MAX_ACTIVE) break;
    if (z.pop >= PER_ZONE || now < z.next) continue;
    const d = Math.hypot(z.pos.x - head.x, z.pos.z - head.z);
    if (d < (initial ? 9 : 14) || d > 75) continue;
    if (arena && Math.hypot(z.pos.x - arena.pos.x, z.pos.z - arena.pos.z) < arena.radius + 2) continue;
    const n = initial ? Math.min(PER_ZONE - z.pop, MAX_ACTIVE - active, 1 + (Math.random() < 0.5 ? 1 : 0)) : 1;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 10; k++) {   // [final] never inside a tree or in the lava
        const ang = Math.random() * Math.PI * 2, rr = Math.random() * z.radius * 0.7;
        _a.set(z.pos.x + Math.cos(ang) * rr, 0, z.pos.z + Math.sin(ang) * rr);
        if (!game.world?.lavaAt?.(_a.x, _a.z, 1.2) && !game.world?.collide?.(_b.copy(_a), 0.6)) break;
      }
      const e = spawn(pickType(z), _a); e.zone = z; z.pop++; active++;
    }
  }
}
function spawn(typeId, pos, opts = {}) {
  const def = opts.def || D.ENEMIES[typeId]; if (!def) return null;   // [play] opts.def, opts.model, opts.brain (a fighter that thinks for itself: rivals.js), opts.elite
  const model = opts.model || buildModel(def);
  const e = {
    id: opts.id || nextId++, typeId, def, model, root: model.root, pos: model.root.position, yaw: Math.random() * Math.PI * 2,
    hp: def.hp, maxHp: def.hp, state: 'idle', t: Math.random() * 2, cool: 1 + Math.random(), isBoss: !!def.boss, minion: !!opts.minion,
    home: new THREE.Vector3(pos.x, 0, pos.z), wander: new THREE.Vector3(pos.x, 0, pos.z), radius: model.radius, height: model.height,
    dead: false, deadT: 0, phase: 1, pattern: null, patIdx: 0, aim: new THREE.Vector3(), aimYaw: 0, contrib: 0, lastHitT: -99, barT: 0,
    target: null, struck: false, engaged: false, speedMult: 1, anim: '', tick: 0, netTarget: null,
    capsules: () => model.capsules ? model.capsules() : [],
    get weapon() { return model.weapon || null; },
  };
  if (e.isBoss) { e.maxHp = e.hp = bossHp(e); e.state = 'dormant'; e.yaw = arena ? Math.atan2(arena.pos.x - pos.x, arena.pos.z - pos.z) : 0; }
  e.pos.set(pos.x, groundAt(pos.x, pos.z), pos.z); e.root.rotation.y = e.yaw;
  game.scene.add(e.root);
  e.root.traverse((o) => { if (o.isMesh) { o.castShadow = !!o.userData.castShadow; } });   // [gfx] models.js flags shadow casters via userData
  setAnim(e, 'idle');
  if (opts.scale) { e.root.scale.setScalar(opts.scale); e.radius *= opts.scale; e.height *= opts.scale; e.sizeK = opts.scale; }   // [play]
  makeBar(e);
  enemies.push(e);
  if (opts.brain) e.brain = opts.brain; if (opts.elite) { e.elite = opts.elite; MODS.dress?.(e); } if (opts.lead) bossEnemy = e;   // [play]
  return e;
}
function bossHp(e) { return Math.round(e.def.hp * (1 + 0.85 * (partySize() - 1))); }   // [polish] 3 players: 2.7x (was 2.5x and only counted when the floor loaded)
function spawnBoss() {
  if (!arena) return;
  const f = D.FLOORS[floorN - 1]; if (!f?.boss) return;
  bossEnemy = spawn(f.boss, arena.pos);
  bossEnemy.home.copy(arena.pos);
}
function makeBar(e) {
  const g = new THREE.Group(); const w = e.isBoss ? 1.8 : 0.7, h = e.isBoss ? 0.12 : 0.07;
  const bg = new THREE.Mesh(barGeo, barBgMat); bg.scale.set(w + 0.04, h + 0.04, 1); bg.position.x = -w / 2 - 0.02; g.add(bg);
  const fill = new THREE.Mesh(barGeo, e.isBoss ? barBossMat : barFillMat); fill.scale.set(w, h, 1); fill.position.set(-w / 2, 0, 0.002); g.add(fill);
  g.visible = false; g.renderOrder = 6; bg.renderOrder = 6; fill.renderOrder = 7;
  e.bar = g; e.barFill = fill; e.barW = w;
  game.scene.add(g);
}
function updateBar(e, dt) {
  const show = !!(!e.dead && (e.barT > 0 || ((e.isBoss || e.brain) && e.engaged)));   // a real boolean: three.js draws anything whose visible is not exactly false
  e.barT -= dt; e.bar.visible = show; if (!show) return;
  // [polish] stands upright and turns to you (it used to tilt and sway with every nod of the head). Giants carry it in front of the chest
  // (Vharka above her head), not five metres up where nobody in reach could see it. Depth: tested against the world, never written; nearer bars are painted later.
  const h = game.input.head.pos, dx = h.x - e.pos.x, dz = h.z - e.pos.z, d = Math.hypot(dx, dz) || 1, top = e.height + (e.isBoss ? 0.5 : 0.3), low = e.isBoss && e.radius > 1;
  const lizard = low && e.height < 3, out = low ? Math.min(lizard ? 1 : e.radius + 0.5, d * 0.5) : 0;
  e.bar.position.set(e.pos.x + dx / d * out, e.pos.y + (lizard ? 3.7 : low ? 2.6 : top), e.pos.z + dz / d * out);
  e.bar.rotation.set(0, Math.atan2(dx, dz), 0);
  const ro = 6 + 0.9 * Math.max(0, 1 - d / 80); e.bar.children[0].renderOrder = ro; e.barFill.renderOrder = ro + 0.0005;
  e.barFill.scale.x = Math.max(0.0001, e.barW * e.hp / e.maxHp);
  if (e.burnT > 0) e.burnT -= dt;
  if (e.isBoss) barBossMat.color.setHex(e.flinchT > 0.16 ? 0xffffff : e.burnT > 0 ? 0xff4a10 : 0xffa020);   // [u6] flashes white on each sword hit, ember-red on a lava tick
}
function setAnim(e, name) { if (e.anim === name) return; e.anim = name; try { e.model.setAnim?.(name, 0); } catch (err) { /* ignore */ } }

/* ===================================================== queries */
const _ht = [], _bl = [];
function hitTargets() { _ht.length = 0; for (const e of enemies) if (!e.dead) _ht.push(e); return _ht; }
function blockers() { _bl.length = 0; for (const e of enemies) if (!e.dead && e.def.blockable && e.model.weapon) _bl.push(e); return _bl; }
function bossInfo() { const b = bossEnemy; if (!b || b.dead) return null; return { id: b.id, name: b.def.name, hp: b.hp, maxHp: b.maxHp, phase: b.phase, engaged: b.engaged }; }

/* ===================================================== damage */
function damage(id, amount, opts = {}) {
  const e = enemies.find((x) => x.id === id); if (!e || e.dead || !(amount > 0)) return 0;
  const local = !opts.from || opts.from === 'local';
  if (e.brain) return e.brain.hurt(e, amount, opts);   // [play]
  if (local && MODS.hit) { amount = MODS.hit(e, amount, opts); if (!(amount > 0)) return 0; }   // [play] boons
  if (e.hooks?.hit) { amount = e.hooks.hit(e, amount, opts); if (!(amount > 0)) return 0; }   // [play] elites: a shield, for example
  if (local && !isHost()) { try { game.net?.sendEnemyDamage?.(id, amount, { crit: opts.crit, part: opts.part }); } catch (err) { /* ignore */ } }
  // Rime Sentinels (and blockable bosses when idle) sometimes guard a hit
  if (local && e.def.blocks && !e.isBoss && (e.state === 'chase' || e.state === 'recover' || e.state === 'idle') && Math.random() < e.def.blocks && opts.part !== 'head') {
    const p = opts.pos || e.pos; game.combat?.sparks?.(p, 16, 0xbfe8ff, 3); game.audio?.play?.('block', { pos: p });
    game.emit('enemyBlocked', { id }); e.hitAnimT = 0; if (e.anim === 'block') e.anim = ''; setAnim(e, 'block'); e.state = 'recover'; e.t = 0.42; return 0;   // [anim] guard pose held until the recover ends
  }
  e.hp -= amount; e.lastHitT = game.time; e.barT = 5;
  if (local) e.contrib += amount;
  if (e.state === 'idle' || e.state === 'wander' || e.state === 'return' || e.state === 'dormant') engage(e);
  if (opts.dir && !e.isBoss) { const k = opts.heavy ? 2.6 : 0.9; e.kbX = opts.dir.x * k; e.kbZ = opts.dir.z * k; }   // [final] a short slide (heavy hits shove visibly) instead of an instant pop
  game.emit('enemyHit', { id, damage: amount, pos: opts.pos || e.pos, crit: !!opts.crit, part: opts.part });
  if (e.hp <= 0) { if (isHost() || opts.from === 'net') kill(e); else { e.hp = 1; } return amount; }
  // flinch: big hits stagger normal enemies (not during a strike)
  if (!e.isBoss && amount >= e.maxHp * 0.12 && e.state !== 'strike' && game.time > (e.poiseT || 0)) { e.poiseT = game.time + 2.4; stagger(e, 0.45); }   // [polish] a solid hit interrupts once, then it keeps its feet for 2.4 s (every hit used to stun it again, so it never struck back)
  else if (!e.isBoss && e.state !== 'windup' && e.state !== 'strike' && e.state !== 'dodge') { setAnim(e, 'hit'); e.hitAnimT = 0.25; }
  else if (e.isBoss) bossReact(e, amount);   // [u6] bosses visibly react to EVERY sword hit
  e.flinchT = 0.28; e.heavyHit = !!opts.heavy;   // [u6] recoil tilt + bar flash (visual only, never touches attack state)
  return amount;
}
// [u6] boss hit reaction: a recoil on every hit (update: root tilt + bar flash), a short 'hit' flinch when she's between attacks,
// and a stagger once enough damage piles up (poise) — but never cancels a windup/strike/breath in progress (keeps her dangerous).
function bossReact(e, amount) {
  e.poise = (e.poise || 0) + amount;
  const free = e.state === 'chase' || e.state === 'recover' || e.state === 'idle';
  if (free && e.poise >= e.maxHp * 0.1) { e.poise = 0; stagger(e, 0.45); }
  else if (free) { setAnim(e, 'hit'); e.hitAnimT = 0.22; }
}
// [u6] lava: its own damage path, on its own tick. It never touches sword hit cooldowns (combat.js hitCd), invulnerability,
// state, animation, stagger or poise — so sword hits keep registering normally while something stands in lava.
const LAVA_TICK = 0.5;
let lavaPT = 0;
function burn(e, amount) {
  if (e.dead || !(amount > 0)) return 0;
  e.hp -= amount; e.barT = Math.max(e.barT, 3); e.burnT = 0.35;
  _d.set(e.pos.x, e.pos.y + 0.15, e.pos.z); game.combat?.sparks?.(_d, e.isBoss ? 14 : 8, 0xff7a20, 2.2);
  game.emit('enemyBurn', { id: e.id, damage: amount, pos: e.pos });
  if (e.hp <= 0) kill(e);
  return amount;
}
let frontT = 0; const _fr = [];
function rankFront(dt) {   // [play] the nearest ones get to attack; the order is only looked at again twice a second so nobody dithers
  frontT -= dt; if (frontT > 0) return; frontT = 0.5; _fr.length = 0;
  for (const e of enemies) if (!e.dead && !e.isBoss && !e.brain) { const n = nearestTarget(e, 99); e.frD = (n ? n.d : 99) - (e.front ? 1.2 : 0); _fr.push(e); }
  _fr.sort((a, b) => a.frD - b.frD); const n = MODS.front * Math.max(1, targets().length); for (let i = 0; i < _fr.length; i++) _fr[i].front = i < n;
}
function updateLava(dt, host) {
  const lavaAt = game.world?.lavaAt; if (typeof lavaAt !== 'function') return;
  const P = game.player;   // the local player (every peer burns its own body)
  if (P && P.alive && !game.loading) {
    const h = game.input.head.pos;
    if (lavaAt(h.x, h.z, 0.15)) {
      P.inLava = true; lavaPT -= dt;
      if (lavaPT <= 0) { lavaPT = LAVA_TICK; P.damage?.(Math.max(1, Math.round((P.maxHp || 100) * 0.035)), 'lava'); _d.set(h.x, groundAt(h.x, h.z) + 0.1, h.z); game.combat?.sparks?.(_d, 10, 0xff7a20, 2); }
    } else { P.inLava = false; lavaPT = Math.min(lavaPT, 0.15); }   // first tick ~0.15 s after stepping in
  }
  if (!host) return;   // enemies: the host simulates (clients get HP from snapshots)
  for (const e of enemies) {
    if (e.dead) continue;
    if (!lavaAt(e.pos.x, e.pos.z, Math.min(0.8, e.radius * 0.4))) { e.inLava = false; e.lavaT = 0.2; continue; }
    e.inLava = true; e.lavaT = (e.lavaT ?? 0.2) - dt; if (e.lavaT > 0) continue;
    e.lavaT = LAVA_TICK;
    burn(e, Math.max(1, Math.round(e.maxHp * (e.def.lavaDps ?? (e.isBoss ? 0.015 : 0.05)) * LAVA_TICK)));
  }
}
function stagger(e, secs) {
  if (e.brain) { e.brain.stagger?.(e, secs); return; }   // [play]
  e.state = 'stagger'; e.t = secs; setAnim(e, 'hit'); e.struck = true; e.pattern = null; e.chained = false; if (e.tele?.active) { e.tele.active = false; e.tele.mesh.visible = false; } e.tele = null; breathOff(e);
}
function block(id, info = {}) {
  const e = enemies.find((x) => x.id === id); if (!e || e.dead) return false;
  if (e.brain) return !!e.brain.touched?.(e, info);   // [play]
  if (e.state === 'windup' || e.state === 'strike' || e.state === 'active') {
    stagger(e, e.isBoss ? 0.6 : 1.0); e.cool = Math.max(e.cool, 1.2);
    game.emit('enemyParried', { id, pos: info.pos });
    return true;
  }
  return false;
}
function rewardOf(e, lvl) {   // [final] one rule for host and clients
  let xp = e.def.xp, money = e.def.money;
  if (e.minion) { xp = Math.round(xp * 0.3); money = Math.round(money * 0.3); }
  if (e.pay != null) { xp = Math.round(xp * e.pay); money = Math.round(money * e.pay); }   // [play]
  if (lvl > e.def.level + 6) xp = Math.round(xp * 0.35);
  return { xp, money };
}
function kill(e) {
  if (e.hooks?.dying?.(e)) return;   // [play]
  e.dead = true; e.state = 'dead'; e.deadT = 0; e.hp = 0; setAnim(e, e.finT > 0 ? 'hit' : 'die'); breathOff(e);   // [u6] a finisher holds the death pose until the blade comes out
  if (e.zone) { e.zone.pop = Math.max(0, e.zone.pop - 1); e.zone.next = game.time + ZONE_RESPAWN; }
  const lvl = game.state?.level || 1;
  const { xp, money } = rewardOf(e, lvl);
  game.audio?.play?.(e.isBoss ? 'roar' : 'growl', { pos: e.pos, pitch: e.isBoss ? 0.7 : 1.4, vol: 0.6 });
  game.emit('enemyKilled', { enemy: e, id: e.id, typeId: e.typeId, xp, money, pos: e.pos.clone(), isBoss: e.isBoss, floor: e.def.floor, contrib: e.contrib, ...(e.noReward ? { noReward: true, xp: 0, money: 0 } : null) });   // [play] noReward: training yard
  if (e.noReward) { for (const m of enemies) if (m.minion && !m.dead) m.noReward = true; if (e === bossEnemy) bossEnemy = null; return; }
  try { e.hooks?.dead?.(e); } catch (err) { console.warn('[enemies] hook', err); }   // [play]
  if (e.isBoss && game.activities?.loadingArena) {   // [play] a boss in a game mode: no floor opens, no gate, no new one after two minutes
    game.emit('toast', { text: `${e.def.name} has fallen!` }); for (const m of enemies) if (m.minion && !m.dead) kill(m);
  } else if (e.isBoss) {
    const st = game.state;
    if (st && !game.economy) { if (!st.bossesBeaten.includes(e.def.floor)) st.bossesBeaten.push(e.def.floor); st.unlockedFloor = Math.max(st.unlockedFloor || 1, Math.min(D.FLOORS.length, e.def.floor + 1)); }
    game.emit('bossDefeated', { floor: e.def.floor, typeId: e.typeId });
    game.emit('toast', { text: `${e.def.name} has fallen!` });
    openGate(false);
    for (const m of enemies) if (m.minion && !m.dead) kill(m);   // [final] the summoned helpers fall with their boss (they could still kill you after you won)
    bossRespawnT = 120; bossDown = true;
  }
}
function openGate(instant) {
  const g = arena?.gate; if (game.world?.openGate) { try { game.world.openGate(instant); return; } catch (e) { /* fall back */ } }
  if (!g) return;
  if (instant) { g.visible = false; return; }
  gateAnim = { g, y0: g.position.y, t: 0 };
}
// a host-simulated enemy struck me (non-host). I may still block it locally.
function remoteStrike(ev) {
  if (!ev) return;
  const e = enemies.find((x) => x.id === ev.enemyId);
  if (e && e.model.weapon && game.combat?.bladeNear?.(e.model.weapon.base, e.model.weapon.tip) < 0.16) { game.combat?.sparks?.(e.model.weapon.tip, 16); game.audio?.play?.('block'); return; }
  game.player?.damage?.(ev.damage || 0, e ? e.typeId : 'enemy');
}

/* ===================================================== AI */
const _targets = [], _self = { peerId: null, pos: null }; let _targetsFrame = -1;
// [play] training yard: creatures set on each other (E.brawl = true) see only the other creatures
const _brawl = [];
function brawlTargets(e) {
  _brawl.length = 0;
  for (const o of enemies) if (o !== e && !o.dead && !o.frozen) { const t = o.asTarget || (o.asTarget = { peerId: 'npc', enemy: o, pos: o.pos }); _brawl.push(t); }
  return _brawl;
}
function targets(e) {   // cached once per frame (no per-frame allocations for the local player)
  if (E.brawl && e) return brawlTargets(e);
  if (_targetsFrame === game.frameNo) return _targets;
  _targetsFrame = game.frameNo; _targets.length = 0;
  const P = game.player;
  if (P?.alive) { _self.pos = game.input.head.pos; _targets.push(_self); }
  const rp = game.net?.remotePlayers?.();
  if (rp) for (const r of rp) if (r && r.pos && r.alive !== false && (!r.area || r.area === game.area)) _targets.push({ peerId: r.peerId || r.id, pos: r.pos });
  return _targets;
}
function nearestTarget(e, maxD) {
  let best = null, bd = maxD;
  for (const t of targets(e)) { const d = Math.hypot(t.pos.x - e.pos.x, t.pos.z - e.pos.z); if (d < bd) { bd = d; best = t; } }
  return best ? { t: best, d: bd } : null;
}
function engage(e) {
  if (e.isBoss) {
    if (!e.engaged) { e.engaged = true; const m = bossHp(e); if (e.hp >= e.maxHp) e.maxHp = e.hp = m;   // [polish] counts the party that is really here when the fight starts
      game.emit('bossEngaged', { floor: e.def.floor, name: e.def.name, id: e.id }); game.audio?.play?.('roar', { pos: e.pos }); e.cool = 1.2; }
  } else if (e.state === 'idle' || e.state === 'wander') game.audio?.play?.('growl', { pos: e.pos, pitch: 0.9 + Math.random() * 0.4, vol: 0.5 });
  e.state = 'chase'; e.t = 0;
}
function faceTo(e, x, z, dt, rate = 6) {
  const want = Math.atan2(x - e.pos.x, z - e.pos.z);
  let d = want - e.yaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
  e.yaw += d * Math.min(1, rate * dt); return Math.abs(d);
}
function moveTo(e, x, z, speed, dt) {
  const dx = x - e.pos.x, dz = z - e.pos.z, d = Math.hypot(dx, dz); if (d < 0.05) return d;
  const s = Math.min(d, speed * dt);
  e.pos.x += dx / d * s; e.pos.z += dz / d * s;
  return d;
}
function bearTell(e) {   // [polish] the bear's body comes from animals.js: same warning light as the others
  const rim = e.model.mesh?.material?.rim; if (!rim) return;
  const k = e.state === 'windup' ? Math.min(1, 1 - Math.max(0, e.t) / e.def.windup) : 0, v = k * k * 0.5; if (v || rim.r) rim.setRGB(v, v * 0.22, v * 0.05);
}
function separate(e) {
  for (const o of enemies) {
    if (o === e || o.dead) continue;
    const dx = e.pos.x - o.pos.x, dz = e.pos.z - o.pos.z, d2 = dx * dx + dz * dz, rr = (e.radius + o.radius) * 0.9;
    if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2), push = (rr - d) * (o.isBoss ? 1 : 0.5); e.pos.x += dx / d * push; e.pos.z += dz / d * push; }
  }
  // don't walk into the player
  const h = game.input.head.pos; const dx = e.pos.x - h.x, dz = e.pos.z - h.z, d = Math.hypot(dx, dz), rr = (e.def.body ?? e.radius) + 0.35;   // [final] body: thin-trunked giants kept you so far off that daggers and axes could not reach them
  if (d < rr && d > 1e-4) { e.pos.x += dx / d * (rr - d); e.pos.z += dz / d * (rr - d); }
}
function chooseAttack(e, dist) {
  if (!e.isBoss) return 'melee';
  let list = (e.phase >= 2 && e.def.phase2) ? e.def.phase2 : e.def.patterns;
  if (dist > e.def.reach + e.radius) list = list.filter((p) => p !== 'melee');
  e.patIdx = (e.patIdx + 1 + (Math.random() < 0.35 ? 1 : 0)) % list.length;
  let p = list[e.patIdx];
  if (p === 'summon' && enemies.filter((x) => x.minion && !x.dead).length >= 3) p = 'slam';
  return p;
}
// [polish] every telegraph in one place, so the host and its guests see the same shapes for the same time
// Sizes and times are set so that somebody who starts to WALK (2.4 m/s) 0.35 s after the mark appears gets out of every one of them.
const ARC = 0.85, TOLL_R = 4.2, BAND = [3.4, 6.8], FAN = 0.42;   // boss swing half angle (rad), bell shockwave, second toll (inner, outer), Gnarlroot's side root lines
const SLAM_R = 2.0, SHARD_R = 1.35;
const WU = { slam: 1.4, shards: 1.45, lightning: 1.45, toll: 1.6, toll2: 1.0, spikes: 1.1 };
function windupOf(e, p) { return p === 'summon' ? 1.0 : p === 'blink' ? 0.35 : Math.max(e.isBoss ? 0.62 : 0.55, e.def.windup * (e.phase >= 2 ? 0.88 : 1)) * (WU[p] || 1); }
function meleeRange(e) { return e.def.reach + e.radius * 0.6 + 0.35; }
function fanOf(e) { return e.typeId === 'gnarlroot' && e.phase >= 2 ? 3 : 1; }
function showTelegraph(e, p, t) {
  if (p === 'melee') { if (!e.isBoss) telegraph('circle', e.pos, 0, e.radius + 0.4, t, 0xff3a1a); else e.tele = telegraph('arc', e.pos, e.yaw + Math.PI, meleeRange(e), t); }
  else if (p === 'slam') telegraph('circle', e.aim, 0, SLAM_R, t);
  else if (p === 'shards' || p === 'lightning') { for (const s of e.shards || [e.aim]) telegraph('circle', s, 0, SHARD_R, t, SHARD_COL[e.typeId] || 0x6ac8ff); }
  else if (p === 'toll') telegraph('circle', e.aim, 0, TOLL_R, t, 0x6ad8c0);
  else if (p === 'toll2') telegraph('band', e.aim, 0, BAND[1], t, 0x6ad8c0);
  else if (p === 'spikes') for (let i = 0; i < fanOf(e); i++) telegraph('line', e.pos, e.aimYaw + (i === 1 ? FAN : i === 2 ? -FAN : 0), { w: 1.6, l: 15 }, t);
  else if (p === 'breath') telegraph('cone', e.pos, e.aimYaw, 9, t, 0xff7a1a);
}
function startAttack(e, tg, force) {
  const p = force || chooseAttack(e, tg.d); e.pattern = p; e.state = 'windup'; e.struck = false; e.tele = null;
  e.target = tg.t; e.aim.copy(tg.t.pos); e.aim.y = 0; e.tick = 0; e.t = windupOf(e, p); e.model.setWindup?.(e.t);
  if (p === 'melee') { setAnim(e, 'idle'); setAnim(e, ALT[e.typeId] && Math.random() < 0.5 ? 'attack2' : 'attack'); }
  else if (p === 'slam') setAnim(e, 'slam');
  else if (p === 'shards' || p === 'lightning') {   // [u4] 'lightning': bolts on telegraphed circles (Caeric)
    const n = p === 'lightning' ? (e.phase >= 2 ? 5 : 4) : 3, spread = p === 'lightning' ? 5 : 4;
    if (force) e.anim = ''; setAnim(e, p === 'lightning' ? 'cast' : 'summon'); e.shards = []; for (let i = 0; i < n; i++) e.shards.push(new THREE.Vector3(e.aim.x + (i ? (Math.random() - 0.5) * spread : 0), 0, e.aim.z + (i ? (Math.random() - 0.5) * spread : 0))); }
  else if (p === 'toll' || p === 'toll2') { if (force) e.anim = ''; setAnim(e, 'slam'); e.aim.set(e.pos.x, 0, e.pos.z); }   // [u4] Old Sallow: bell toll shockwave around himself
  else if (p === 'spikes') { setAnim(e, 'slam'); e.aimYaw = Math.atan2(-(e.aim.x - e.pos.x), -(e.aim.z - e.pos.z)); }
  else if (p === 'breath') { setAnim(e, 'breath'); e.aimYaw = Math.atan2(-(e.aim.x - e.pos.x), -(e.aim.z - e.pos.z)); if (e.phase >= 2) { e.sweep = Math.random() < 0.5 ? -1 : 1; e.aimYaw -= e.sweep * SWEEP; } }
  else if (p === 'summon') { setAnim(e, 'summon'); fxRing(e.pos, 0.5, 4, 1.0, 0xffa040); }
  else if (p === 'blink') { setAnim(e, 'idle'); fxRing(e.pos, 0.3, 1.8, 0.35, 0x9fd8ff); }
  showTelegraph(e, p, e.t);
  if (e.isBoss) game.audio?.play?.('growl', { pos: e.pos, pitch: 0.6, vol: 0.7 }); else game.audio?.play?.('tell', { pos: e.pos, vol: 0.55, pitch: e.model?.height > 1.8 ? 0.7 : 1.15 });   // [final] every wind-up is audible
}
const ALT = { slagbrute: 1, boglurker: 1, reedwraith: 1, stormknight: 1, thundergolem: 1, gnarlroot: 1, isveld: 1, oldsallow: 1 };   // [polish] their second swing was modelled but never used
const SWEEP = 0.8;   // [polish] Vharka, phase 2: the fire starts this far to one side and rakes across you
// [polish] phase 2 = a new trick per boss, not only speed. The follow-up comes straight after the first blow, with its own full telegraph.
//   Gnarlroot: three root lines at once (stand between them). Vharka: raking fire. Isveld: a second sword stroke. Old Sallow: toll outward,
//   then a second one that only spares the middle. Caeric: a second volley of lightning where you have moved to.
const CHAIN = { isveld: ['melee', 'melee'], oldsallow: ['toll', 'toll2'], caeric: ['lightning', 'lightning'] };
const AURA = { gnarlroot: 0x9aff30, vharka: 0xff5a10, isveld: 0x60c8ff, oldsallow: 0x30ffc0, caeric: 0x7a9cff };
function hitTarget(e, tg, dmg) {
  if (!tg) return;
  if (tg.enemy) { const o = tg.enemy; if (!o.dead) { _d.set(o.pos.x, o.pos.y + o.height * 0.55, o.pos.z); game.combat?.sparks?.(_d, 12, 0xffb060, 2.6); game.audio?.play?.('hit', { pos: o.pos, vol: 0.6 }); damage(o.id, Math.max(1, Math.round(dmg * 1.6)), { from: 'npc', pos: _d, heavy: true }); } return; }   // [play]
  if (tg.peerId) { game.net?.sendEnemyHit?.(tg.peerId, Math.round(dmg), e.id); return; }
  game.player?.damage?.(dmg, e.typeId);
}
function playerBlocks(e) {
  // a weapon-wielding enemy is blocked if my blade is on its weapon; a beast/boss limb if my blade crosses the attack line
  const C = game.combat; if (!C) return false;
  if (e.model.weapon && C.bladeNear) return C.bladeNear(e.model.weapon.base, e.model.weapon.tip) < 0.16;
  if (e.isBoss) return false;
  _a.set(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z);
  _b.copy(game.input.head.pos); _b.y -= 0.35;
  return !!C.guards?.(_a, _b, 0.12);
}
function resolveStrike(e) {
  const p = e.pattern, dmgBase = e.def.dmg * (e.phase >= 2 ? 1.15 : e.minion ? 0.7 : 1) * (e.combo && e.chained ? 0.7 : 1);   // [play] the echo of a blow is lighter
  for (const tg of targets(e)) {
    const tp = tg.pos; const dx = tp.x - e.pos.x, dz = tp.z - e.pos.z, d = Math.hypot(dx, dz);
    if (p === 'melee') {
      const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw), dot = d > 1e-3 ? (dx * fx + dz * fz) / d : 1;
      if (d < meleeRange(e) && (dot > (e.isBoss ? Math.cos(ARC) : 0.35) || d < e.radius * 0.7)) {   // [polish] bosses: what the red arc shows is what gets hit (it used to reach far round their sides)
        if (!tg.peerId && playerBlocks(e)) {
          const at = e.model.weapon ? e.model.weapon.tip : game.combat?.tip || tp;
          game.combat?.sparks?.(at, 22, 0xffd27a, 3.5); game.audio?.play?.('parry', { pos: at });
          game.input.haptic(game.combat?.mainHand || 'right', 0.9, 80);
          game.emit('clash', { pos: at.clone(), kind: 'enemy', enemyId: e.id, parried: true, force: 1 });
          stagger(e, e.isBoss ? 0.6 : 1.0); return;
        }
        hitTarget(e, tg, dmgBase);
      }
    } else if (p === 'slam') {
      const dd = Math.hypot(tp.x - e.aim.x, tp.z - e.aim.z); if (dd < SLAM_R) hitTarget(e, tg, dmgBase * 1.3);
    } else if (p === 'shards' || p === 'lightning') {   // [u4] + lightning
      for (const s of e.shards || []) if (Math.hypot(tp.x - s.x, tp.z - s.z) < SHARD_R) { hitTarget(e, tg, dmgBase * (p === 'lightning' ? 1.0 : 0.9)); break; }
    } else if (p === 'toll') {   // [u4]
      if (Math.hypot(tp.x - e.aim.x, tp.z - e.aim.z) < TOLL_R) hitTarget(e, tg, dmgBase * 1.1);
    } else if (p === 'toll2') {   // [polish]
      const dd = Math.hypot(tp.x - e.aim.x, tp.z - e.aim.z); if (dd > BAND[0] && dd < BAND[1]) hitTarget(e, tg, dmgBase * 1.1);
    } else if (p === 'spikes') {
      // inside the 1.6 x 15 rectangle?
      for (let i = 0; i < fanOf(e); i++) {   // [polish] fan
        const ay = e.aimYaw + (i === 1 ? FAN : i === 2 ? -FAN : 0), fx = -Math.sin(ay), fz = -Math.cos(ay); const along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
        if (along > 0 && along < 15 && side < 0.95) { hitTarget(e, tg, dmgBase * 1.2); break; }
      }
    }
  }
  if (p === 'slam') { fxRing(e.aim, 0.4, SLAM_R + 0.4, 0.45, 0xffc080); game.audio?.play?.('hit', { pos: e.aim, pitch: 0.5, vol: 1 }); game.input.haptic('left', 0.4, 120); game.input.haptic('right', 0.4, 120); }
  if (p === 'shards') for (const s of e.shards || []) fxRing(s, 0.2, 1.8, 0.4, SHARD_COL[e.typeId] || 0x9fd8ff);
  if (p === 'lightning') { for (const s of e.shards || []) { bolt(s); fxRing(s, 0.2, 2.0, 0.35, 0xbfd8ff); } game.audio?.play?.('thunder', { pos: e.aim, vol: 1, pitch: 1.4 }); game.input.haptic('left', 0.5, 90); game.input.haptic('right', 0.5, 90); }   // [u4]
  if (p === 'toll' || p === 'toll2') { fxRing(e.aim, p === 'toll' ? 1.0 : BAND[0], p === 'toll' ? TOLL_R + 0.4 : BAND[1] + 0.4, 0.7, 0x8affe0); fxRing(e.aim, 0.5, 5.0, 0.5, 0x6ad8c0); game.audio?.play?.('parry', { pos: e.pos, pitch: 0.3, vol: 1 }); game.input.haptic('left', 0.6, 160); game.input.haptic('right', 0.6, 160); }   // [u4]
  if (p === 'spikes') { spikeFan(e); game.audio?.play?.('hit', { pos: e.pos, pitch: 0.6 }); }
}
function spikeFan(e) { for (let i = 0; i < fanOf(e); i++) spikeLine(e.pos, e.aimYaw + (i === 1 ? FAN : i === 2 ? -FAN : 0), 15, SPIKE_COL[e.typeId] ?? 0x2a1a14, i > 0); }   // [polish]
function breathOff(e) { if (e.typeId === 'vharka' || e.breathing) { breathMesh.visible = false; e.breathing = false; } }
function updateBreath(e, dt) {
  // active fire cone: tick damage, slowly track the target
  e.breathing = true; breathMesh.visible = true;
  const tgPos = e.target?.pos; if (e.phase >= 2) { if (isHost()) e.aimYaw += (e.sweep || 1) * dt * SWEEP * 2 / 2.2; } else if (tgPos) { /* [polish] phase 2 rakes from one side to the other */ const want = Math.atan2(-(tgPos.x - e.pos.x), -(tgPos.z - e.pos.z)); let d = want - e.aimYaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; e.aimYaw += d * Math.min(1, dt * 0.6); }
  e.yaw = e.aimYaw + Math.PI;
  const L = 9; breathMesh.position.set(e.pos.x - Math.sin(e.aimYaw) * e.radius, e.pos.y + e.height * 0.45, e.pos.z - Math.cos(e.aimYaw) * e.radius);
  breathMesh.rotation.set(-0.12, e.aimYaw, 0); const fl = 1 + Math.sin(game.time * 40) * 0.06; breathMesh.scale.set(L * 0.42 * fl, L * 0.42 * fl, L);
  breathMesh.material.opacity = 0.35 + Math.random() * 0.2;
  if (Math.random() < 0.6) { _a.copy(breathMesh.position); const k = Math.random() * L; _a.x -= Math.sin(e.aimYaw) * k; _a.z -= Math.cos(e.aimYaw) * k; _a.y -= k * 0.12; game.combat?.sparks?.(_a, 3, 0xff8a2a, 2); }
  e.tick -= dt; if (e.tick > 0) return; e.tick = 0.25;
  for (const tg of targets(e)) {
    const dx = tg.pos.x - e.pos.x, dz = tg.pos.z - e.pos.z, d = Math.hypot(dx, dz);
    const fx = -Math.sin(e.aimYaw), fz = -Math.cos(e.aimYaw), dot = d > 1e-3 ? (dx * fx + dz * fz) / d : 1;
    if (d < L + e.radius && dot > Math.cos(0.45)) hitTarget(e, tg, e.def.dmg * 0.16);
  }
}

/* [anim] dodging: when my blade comes in fast and close, nimble normal enemies sometimes sidestep or hop back. Rolled once per swing,
   at most every 3+ s per enemy, never out of an attack; still hittable while moving. Host-side; peers see it through state/anim/pos. */
const DODGE = { mossling: 0.3, thornwolf: 0.32, cinderimp: 0.4, frostfang: 0.35, rimesentinel: 0.18, boglurker: 0.15, reedwraith: 0.4, galeharpy: 0.4, stormknight: 0.22 };
const DODGE_T = 0.45, DODGE_D = 1.3;
let swingId = 0, swinging = false;
const QUADS = { thornwolf: 0.5, bramblehog: 0.45, frostfang: 0.6, mossbear: 0.7, mirefang: 0.6 };   // half body length (m)
function trackSwing() { const v = game.combat?.speed || 0; if (!swinging && v > 3.4) { swinging = true; swingId++; } else if (swinging && v < 1.6) swinging = false; }
function tryDodge(e) {
  const ch = DODGE[e.typeId]; if (!ch || !swinging || e.state !== 'chase' || e.isBoss || game.time < (e.dodgeNext || 0) || e.swingSeen === swingId) return false;
  const C = game.combat, dx = C.tip.x - e.pos.x, dz = C.tip.z - e.pos.z; if (!C.weapon || Math.hypot(dx, dz) > e.radius + 1.3) return false;
  e.swingSeen = swingId; if (Math.random() > ch) return false;
  // away from the side the blade comes from; back when it comes straight on
  const h = game.input.head.pos; faceTo(e, h.x, h.z, 1, 99);
  const side = dx * Math.cos(e.yaw) - dz * Math.sin(e.yaw);   // blade on my left (+X) / right
  const dir = Math.abs(side) < 0.25 || Math.random() < 0.3 ? 'b' : side > 0 ? 'r' : 'l';
  const a = e.yaw + (dir === 'l' ? Math.PI / 2 : dir === 'r' ? -Math.PI / 2 : Math.PI);
  e.dodgeX = Math.sin(a); e.dodgeZ = Math.cos(a); e.state = 'dodge'; e.t = DODGE_T; e.dodgeNext = game.time + 3 + Math.random() * 2.5; e.hitAnimT = 0; setAnim(e, 'dodge_' + dir);
  game.audio?.play?.('whoosh', { pos: e.pos, vol: 0.25, pitch: 1.3 });
  return true;
}

function updateEnemy(e, dt) {
  const def = e.def; e.t -= dt; e.cool -= dt; if (e.hooks?.tick) e.hooks.tick(e, dt);   // [play]
  if (e.dead && e.state !== 'dead') return;
  tryDodge(e);
  if (e.hitAnimT > 0) { e.hitAnimT -= dt; if (e.hitAnimT <= 0 && e.state === 'chase') setAnim(e, 'walk'); else if (e.hitAnimT <= 0 && e.state === 'recover') setAnim(e, 'idle'); }   // [u6] recover
  const spd = def.speed * (e.phase >= 2 ? 1.25 : 1) * (e.chillT > 0 ? 0.5 : 1); if (e.chillT > 0) e.chillT -= dt;   // [play] chillT
  switch (e.state) {
    case 'dead': {
      if (e.finT > 0) return;   // [u6] still skewered: death anim/sink/removal wait for the finisher
      e.deadT += dt;
      if (e.cut) { if (e.cutDone || e.deadT > 14) { removeModel(e); enemies.splice(enemies.indexOf(e), 1); } return; }   // [halves] kills.js lets them lie and sink
      if (e.deadT > 2.6) e.pos.y -= dt * 0.5;
      if (e.deadT > 4) { removeModel(e); enemies.splice(enemies.indexOf(e), 1); }
      return;
    }
    case 'dormant': {
      const tg = nearestTarget(e, arena ? arena.radius : def.aggro);
      if (tg && (!arena || Math.hypot(tg.t.pos.x - arena.pos.x, tg.t.pos.z - arena.pos.z) < arena.radius)) engage(e);
      break;
    }
    case 'idle': case 'wander': {
      const tg = game.time < (e.calmT || 0) ? null : nearestTarget(e, def.aggro);   // [final] calmT
      if (tg) { engage(e); break; }
      if (e.t <= 0) {
        if (e.state === 'idle') { const z = e.zone; const r = z ? z.radius : 4; const c = z ? z.pos : e.home; e.wander.set(c.x + (Math.random() - 0.5) * r * 2, 0, c.z + (Math.random() - 0.5) * r * 2); e.state = 'wander'; e.t = 6; setAnim(e, 'walk'); }
        else { e.state = 'idle'; e.t = 1.5 + Math.random() * 3; setAnim(e, 'idle'); }
      }
      if (e.state === 'wander') { faceTo(e, e.wander.x, e.wander.z, dt, 4); if (moveTo(e, e.wander.x, e.wander.z, spd * 0.35, dt) < 0.3) { e.state = 'idle'; e.t = 2 + Math.random() * 3; setAnim(e, 'idle'); } }
      break;
    }
    case 'return': {
      setAnim(e, 'walk'); faceTo(e, e.home.x, e.home.z, dt);
      e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.25 * dt);
      e.jamT = (e._mv || 0) < spd * 0.3 ? (e.jamT || 0) + dt : 0; if (e.jamT > 2.5) { e.jamT = 0; e.home.set(e.pos.x, 0, e.pos.z); }   // [final] blocked on the way home: settle here
      if (moveTo(e, e.home.x, e.home.z, spd, dt) < 0.5) { e.state = e.isBoss ? 'dormant' : 'idle'; e.t = 1; e.hp = e.maxHp; setAnim(e, 'idle'); if (e.isBoss) { e.engaged = false; e.phase = 1; } }
      break;
    }
    case 'chase': {
      const tg = nearestTarget(e, e.isBoss ? 60 : def.aggro * 2.2);
      const leash = e.isBoss && arena ? Math.hypot(e.pos.x - arena.pos.x, e.pos.z - arena.pos.z) > arena.radius + 4 || (tg && Math.hypot(tg.t.pos.x - arena.pos.x, tg.t.pos.z - arena.pos.z) > arena.radius + 8)
        : e.pos.distanceTo(e.home) > LEASH;
      if (!tg || leash) { e.state = 'return'; breathOff(e); break; }
      if (!e.isBoss && e.jamN >= 5) { e.jamN = 0; e.calmT = game.time + 8; e.state = 'return'; break; }   // [final] no way to reach you (other side of the lava river): give up for a while
      const reach = def.reach + e.radius * 0.5;
      faceTo(e, tg.t.pos.x, tg.t.pos.z, dt, e.isBoss ? 3 : 7);
      if (!e.isBoss && MODS.front < 99 && !e.front) {   // [play] not its turn: prowls round you at a distance, in and out, until one of the attackers falls
        const hold = reach + 2.3, sd = e.id % 2 ? 1 : -1, dx = tg.t.pos.x - e.pos.x, dz = tg.t.pos.z - e.pos.z, L = tg.d || 1, inw = tg.d > hold + 0.6 ? 1 : tg.d < hold - 0.4 ? -0.8 : 0, sw = 0.75;
        moveTo(e, e.pos.x + (dx / L * inw - dz / L * sd * sw) * 3, e.pos.z + (dz / L * inw + dx / L * sd * sw) * 3, spd * (tg.d > hold + 2 ? 1 : 0.42), dt); if (!(e.hitAnimT > 0)) setAnim(e, tg.d > hold + 2 ? 'run' : 'walk');
        break;
      }
      if (tg.d > reach * 0.85) {
        // [final] pressed against a tree, cart or wall: walk round it (before, it pushed against it forever)
        let gx = tg.t.pos.x, gz = tg.t.pos.z; e.detT = (e.detT || 0) - dt;
        if (e.detT <= 0) { e.jamT = (e._mv || 0) < spd * 0.3 ? (e.jamT || 0) + dt : 0; if (e.jamT > 0.5) { e.jamT = 0; e.jamN = Math.min(6, (e.jamN || 0) + 1); e.detT = 0.6 + 0.5 * e.jamN; e.detS = e.detS === 1 ? -1 : 1; } }
        if (e.detT > 0) { const dx = gx - e.pos.x, dz = gz - e.pos.z; gx = e.pos.x + dx * 0.25 - dz * e.detS; gz = e.pos.z + dz * 0.25 + dx * e.detS; }
        moveTo(e, gx, gz, spd * (tg.d > 6 ? 1 : 0.8), dt); if (!e.hitAnimT || e.hitAnimT <= 0) setAnim(e, tg.d > 5 ? 'run' : 'walk'); }
      else { e.jamN = 0; e.detT = 0; if (!e.hitAnimT || e.hitAnimT <= 0) setAnim(e, 'idle'); }
      // bosses use ranged patterns from further away
      const ranged = e.isBoss && tg.d < 14 && e.cool <= 0 && Math.random() < dt * 1.2;
      if ((tg.d < reach && e.cool <= 0) || ranged) startAttack(e, tg);
      break;
    }
    case 'windup': {
      if (e.pattern === 'melee') { const tp = e.target?.pos; if (tp && e.t > (e.isBoss ? 0.62 * windupOf(e, 'melee') : 0.2)) faceTo(e, tp.x, tp.z, dt, e.isBoss ? 2.5 : 5); if (e.tele?.active) e.tele.mesh.rotation.y = e.yaw + Math.PI;   // [polish] commits: a boss after a third of the wind-up (step round it), others for the last 0.2 s
        if (def.charge && tp) moveTo(e, tp.x, tp.z, spd * 0.15, dt); }
      if (e.pattern === 'breath') e.yaw = e.aimYaw + Math.PI;
      if (e.t <= 0) {
        if (e.pattern === 'summon') {
          for (let i = 0; i < 2; i++) {   // [polish] always two, weaker than the free-roaming kind (three full ones on top of the boss buried a solo player)
            const a = Math.random() * Math.PI * 2; _c.set(e.pos.x + Math.cos(a) * 3, 0, e.pos.z + Math.sin(a) * 3); const m = spawn(def.summon, _c, { minion: true }); if (m) { m.maxHp = m.hp = Math.round(m.hp * 0.6); m.home.copy(arena ? arena.pos : e.pos); engage(m); } }
          e.state = 'recover'; e.t = 0.8; e.cool = 1.5; break;
        }
        if (e.pattern === 'blink') {
          const tp = e.target?.pos; if (tp) { const a = Math.random() * Math.PI * 2; e.pos.x = tp.x + Math.cos(a) * 2.2; e.pos.z = tp.z + Math.sin(a) * 2.2; fxRing(e.pos, 0.3, 2, 0.4, 0x9fd8ff); faceTo(e, tp.x, tp.z, 1, 99); }
          e.pattern = 'melee'; e.state = 'windup'; e.struck = false; e.t = 0.8; e.model.setWindup?.(e.t); setAnim(e, 'attack'); showTelegraph(e, 'melee', e.t); break;   // [polish] was 0.45 s without any mark on the ground
        }
        if (e.pattern === 'breath') { e.state = 'active'; e.t = e.phase >= 2 ? 2.2 : 1.5; e.tick = 0; game.audio?.play?.('roar', { pos: e.pos, pitch: 1.3, vol: 0.6 }); break; }
        e.state = 'strike'; e.t = 0.22; if (e.pattern === 'melee') setAnim(e, 'strike'); e.model.strike?.();   // [anim] release the swing
        if (def.charge && e.target) { const tp = e.target.pos; const d = Math.hypot(tp.x - e.pos.x, tp.z - e.pos.z); if (d > 0.5) moveTo(e, tp.x, tp.z, Math.min(1.4, d - 0.6) / 0.016, 0.016); }
      }
      break;
    }
    case 'active': {   // continuous attacks (fire breath)
      updateBreath(e, dt);
      if (e.t <= 0) { breathOff(e); e.state = 'recover'; e.t = 0.8; e.cool = 1.2; }
      break;
    }
    case 'strike': {
      if (!e.struck && e.t < 0.16) { e.struck = true; resolveStrike(e); }
      if (e.state === 'strike' && e.t <= 0 && e.phase >= 2 && !e.chained && (e.combo ? e.combo[e.pattern] : CHAIN[e.typeId]?.[0] === e.pattern)) {   // [play] e.combo = {pattern: next}   // [polish] phase 2 follow-up
        const tg = nearestTarget(e, 14); if (tg) { e.chained = true; startAttack(e, tg, e.combo ? e.combo[e.pattern] : CHAIN[e.typeId][1]); break; }
      }
      if (e.state === 'strike' && e.t <= 0) { e.chained = false; const rest = (def.atkRest ?? 1) / (e.isBoss ? 1 + 0.15 * (partySize() - 1) : 1);
        // [polish] a bit busier against a party
        e.state = 'recover'; e.t = (e.isBoss ? 0.7 : 0.55 + Math.random() * 0.3) * rest; e.cool = ((e.isBoss ? 0.6 : 0.9) + Math.random() * 0.8) * rest; setAnim(e, 'idle'); }   // [u6] atkRest (Vharka attacks a bit more often)
      break;
    }
    case 'dodge': {   // [anim]
      const k = 1 - Math.max(0, e.t) / DODGE_T, v = DODGE_D / DODGE_T * (1.5 - k) * dt;
      e.pos.x += e.dodgeX * v; e.pos.z += e.dodgeZ * v;   // (update() pushes it out of walls)
      if (e.t <= 0) { e.state = 'chase'; e.cool = Math.max(e.cool, 0.25); setAnim(e, 'idle'); }
      break;
    }
    case 'recover': case 'stagger': {
      if (e.t <= 0) { e.state = 'chase'; setAnim(e, 'walk'); }
      break;
    }
  }
  // phase 2
  if (e.isBoss && e.phase === 1 && e.hp <= e.maxHp * 0.5 && !e.dead) {
    e.phase = 2; game.emit('bossPhase', { phase: 2, id: e.id, name: e.def.name }); game.emit('toast', { text: `${e.def.name} is enraged!` });
    game.audio?.play?.('roar', { pos: e.pos, pitch: 0.85 }); fxRing(e.pos, 0.5, 6, 0.8, 0xff5030);
    if (e.state !== 'strike') { e.state = 'recover'; e.t = 1.6; e.cool = Math.max(e.cool, 1.6); e.chained = false; setAnim(e, 'roar'); breathOff(e); if (e.tele) e.tele.active = e.tele.mesh.visible = false; }
  }
}

/* ===================================================== host sync */
function serialize() {
  return enemies.filter((e) => !e.brain).map((e) => ({ id: e.id, t: e.typeId, x: +e.pos.x.toFixed(2), y: +e.pos.y.toFixed(2), z: +e.pos.z.toFixed(2), yaw: +e.yaw.toFixed(2), hp: Math.round(e.hp), mhp: e.maxHp, s: e.state, a: e.anim, ph: e.phase, b: e.isBoss ? 1 : 0, m: e.minion ? 1 : 0, ...(e.elite ? { el: e.elite, eg: e.guardN | 0 } : null), ...(e.sizeK ? { k: e.sizeK } : null), p: e.pattern, ax: e.aim ? +e.aim.x.toFixed(2) : 0, az: e.aim ? +e.aim.z.toFixed(2) : 0, ay: +e.aimYaw.toFixed(2), ...(e.state === 'windup' && e.shards && (e.pattern === 'shards' || e.pattern === 'lightning') ? { sh: e.shards.map((v) => [+v.x.toFixed(1), +v.z.toFixed(1)]) } : null) }));
}
function apply(snap) {
  if (!Array.isArray(snap)) return;
  const seen = new Set();
  for (const s of snap) {
    seen.add(s.id);
    let e = enemies.find((x) => x.id === s.id);
    if (e && e.typeId !== s.t) { removeModel(e); enemies.splice(enemies.indexOf(e), 1); if (e === bossEnemy) bossEnemy = null; e = null; }   // [u5] my own spawn from before I joined had the same id: replace with the host's
    if (!e) { if (s.s === 'dead') continue; e = spawn(s.t, _a.set(s.x, s.y, s.z), { id: s.id, minion: !!s.m, elite: s.el, scale: s.k }); if (!e) continue; if (e.isBoss) bossEnemy = e; nextId = Math.max(nextId, s.id + 1); }
    if (!e.netTarget) e.netTarget = new THREE.Vector3();
    e.netTarget.set(s.x, s.y, s.z); e.netYaw = s.yaw;
    if (s.el) e.guardN = s.eg | 0;   // [play]
    e.maxHp = s.mhp; e.phase = s.ph; e.pattern = s.p; e.aimYaw = s.ay; if (e.aim) e.aim.set(s.ax, 0, s.az);
    if (s.hp < e.hp) { e.barT = 5; }
    e.hp = game.netsync?.enemyHp ? game.netsync.enemyHp(e, s.hp) : s.hp;   // [u5] keep my predicted damage until the host shows it
    const held = !!game.netsync?.holdEnemyState?.(e, s);   // [u5] don't cancel my predicted flinch with an older host snapshot
    if (e.isBoss && (s.s !== 'dormant') && !e.engaged) { e.engaged = true; game.emit('bossEngaged', { floor: e.def.floor, name: e.def.name, id: e.id }); }
    if (s.s === 'windup' && e.state === 'windup' && s.p !== e.gP && !held) showTelegraph(e, s.p, 0.8);   // [polish] blink turns into a swing without leaving the wind-up
    e.gP = s.p;
    if (s.s !== e.state && !held) {
      if (s.s === 'windup') { e.shards = Array.isArray(s.sh) ? s.sh.map((v) => new THREE.Vector3(v[0], 0, v[1])) : null; e.yaw = s.yaw; e.model.setWindup?.(windupOf(e, s.p)); showTelegraph(e, s.p, windupOf(e, s.p)); }   // [polish] guests see every telegraph, the same as the host
      if (s.s === 'strike' && s.p === 'spikes') spikeFan(e);
      if (s.s === 'strike' && (s.p === 'toll' || s.p === 'toll2')) fxRing(e.aim, s.p === 'toll' ? 1.0 : BAND[0], s.p === 'toll' ? TOLL_R + 0.4 : BAND[1] + 0.4, 0.7, 0x8affe0);   // [u4]
      if (s.s === 'strike' && s.p === 'lightning') for (const v of e.shards || [e.aim]) { bolt(v); fxRing(v, 0.2, 2.0, 0.35, 0xbfd8ff); }   // [u4]
      if (s.s === 'dead' && !e.dead) {
        // host killed it: reward me if I helped
        e.dead = true; e.deadT = 0; setAnim(e, e.finT > 0 ? 'hit' : 'die'); breathOff(e);   // [u6]
        if (e.isBoss) bossDown = true;   // [final]
        if (e.contrib > 0) {
          game.emit('enemyKilled', { enemy: e, id: e.id, typeId: e.typeId, ...rewardOf(e, game.state?.level || 1), pos: e.pos.clone(), isBoss: e.isBoss, floor: e.def.floor, contrib: e.contrib });
          if (e.isBoss && !game.activities?.loadingArena) { game.emit('bossDefeated', { floor: e.def.floor, typeId: e.typeId }); openGate(false); }   // [play]
        }
      }
      e.state = s.s; if (s.s === 'strike') e.model.strike?.();   // [anim]
    }
    if (s.a && s.a !== e.anim && !held && !(e.finT > 0)) setAnim(e, s.a);   // [u6] finisher reaction plays locally
  }
  for (let i = enemies.length - 1; i >= 0; i--) { const e = enemies[i]; if (!seen.has(e.id) && !e.dead) { removeModel(e); enemies.splice(i, 1); if (e === bossEnemy) bossEnemy = null; } }
}

/* ===================================================== update */
function update(dt) {
  const ts = game.combat?.timeScale ?? 1, ts2 = (game.net?.status?.peers | 0) > 0 ? 1 : MODS.slow, sdt = dt * ts * ts2, aiDt = (game.net?.status?.peers | 0) > 0 ? dt : sdt;   // [play] MODS.slow
    // [u6] finisher slow motion (local only: AI only slows when nobody else shares my enemies)
  updateFx(sdt);
  if (gateAnim) { gateAnim.t += dt; gateAnim.g.position.y = gateAnim.y0 - Math.min(1, gateAnim.t / 2.5) * 6; if (gateAnim.t > 2.6) { gateAnim.g.visible = false; gateAnim = null; } }
  if (!floorN) return;
  trackSwing();   // [anim]
  const host = isHost();
  if (host) {
    spawnT -= dt; if (spawnT <= 0) { spawnT = 1.5; fillZones(false); }
    // [final] no boss on the floor: happened when I walked in as a guest of the hub room, or took over from a host who left after the kill
    if (arena && bossRespawnT <= 0 && !(bossEnemy && enemies.includes(bossEnemy))) bossRespawnT = bossDown ? 120 : 0.01;
    if (bossRespawnT > 0) { bossRespawnT -= dt; if (bossRespawnT <= 0 && (!bossEnemy || bossEnemy.dead || !enemies.includes(bossEnemy))) { const near = nearestTarget({ pos: arena.pos }, arena.radius + 3); if (!near) { spawnBoss(); bossDown = false; } else bossRespawnT = 5; } }
  }
  updateLava(dt, host);   // [u6]
  if (MODS.front < 99 && host) rankFront(dt);   // [play]
  const P = game.player;
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.brain) { e.brain.update(e, sdt, dt); if (enemies.includes(e)) { separate(e); if (game.world?.collide) game.world.collide(e.pos, 0.35); e.brain.after?.(e, sdt); updateBar(e, dt); } continue; }   // [play]
    if (host || e.dead) {
      if (!P?.alive && !e.dead && e.state !== 'dormant' && e.state !== 'return' && !targets().length) { e.state = 'return'; breathOff(e); }
      if (!e.frozen || e.dead) updateEnemy(e, aiDt);   // [u6] aiDt  [play] frozen: a statue for photos and practice
      if (!enemies.includes(e)) continue;
    } else if (e.netTarget) {
      if (!game.netsync?.sampleEnemy?.(e)) {   // [u5] interpolated from timestamped host snapshots (fallback: ease toward the last one)
      const k = 1 - Math.exp(-dt * 10);
      e.pos.lerp(e.netTarget, k); let d = e.netYaw - e.yaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; e.yaw += d * k;
      }
      if (e.state === 'active' && e.typeId === 'vharka') updateBreath(e, dt);
      else if (e.breathing) breathOff(e);
    }
    if (!e.dead) {
      if (host) { separate(e); if (game.world?.collide) game.world.collide(e.pos, e.radius * 0.8); }
      e.pos.y = e.state === 'dead' ? e.pos.y : groundAt(e.pos.x, e.pos.z);
    }
    if (e.isBoss && e.phase !== e.auraP) { e.auraP = e.phase; e.model.setAura?.(e.phase >= 2 ? AURA[e.typeId] : null); }   // [polish] enraged bosses are lit from within (host and guests)
    if (!e.model.setWindup) bearTell(e);
    e.root.rotation.y = e.yaw;
    if ((e.finT > 0 || e.finLean) && !e.cut) finReact(e, dt);   // [u6]
    if (e.flyV > 0.05) { const v = e.flyV * dt; e.pos.x += e.finV.d.x * v; e.pos.z += e.finV.d.z * v; if (game.world?.collide) game.world.collide(e.pos, e.radius * 0.8); if (e.deadT < 2.6) e.pos.y = groundAt(e.pos.x, e.pos.z); e.flyV *= Math.exp(-4.5 * dt); }   // [kills] thrown off the spear
    if (QUADS[e.typeId] && !e.dead) {   // [anim] four-legged: tilt with the ground so every foot stands on it
      const L = QUADS[e.typeId], sn = Math.sin(e.yaw), cs = Math.cos(e.yaw), k = 1 - Math.exp(-dt * 9);
      const px = -Math.atan2(groundAt(e.pos.x + sn * L, e.pos.z + cs * L) - groundAt(e.pos.x - sn * L, e.pos.z - cs * L), 2 * L);
      e.root.rotation.order = 'YXZ'; e.root.rotation.x += (THREE.MathUtils.clamp(px, -0.6, 0.6) - e.root.rotation.x) * k;
    }
    // tell the model how fast it really moves so the feet don't slide
    if (!e._lastPos) e._lastPos = e.pos.clone();
    const mv = Math.hypot(e.pos.x - e._lastPos.x, e.pos.z - e._lastPos.z) / Math.max(dt, 1e-3); e._lastPos.copy(e.pos);
    e._mv = (e._mv || 0) + (mv - (e._mv || 0)) * Math.min(1, dt * 8);
    try { e.model.setMoveSpeed?.(e._mv); } catch (err) { /* optional */ }
    // [final] distant creatures are posed less often (every 2nd / 3rd frame, staggered) with the time that has passed
    e.animDt = (e.animDt || 0) + sdt; { const h = game.input.head.pos, d2 = (h.x - e.pos.x) ** 2 + (h.z - e.pos.z) ** 2, every = e.dead ? 1 : d2 > 1600 ? 3 : d2 > 484 ? 2 : 1; if (every > 1 && (game.frameNo + i) % every) { updateBar(e, dt); continue; } }
    const adt = e.animDt; e.animDt = 0;
    if (!e.cut && !(e.frozen && !e.dead)) try { e.model.update?.(adt); } catch (err) { if (!e._err) { e._err = 1; console.warn('[enemies] model.update', err); } }
    if (e.kbX || e.kbZ) { const f = Math.exp(-9 * dt); if (!e.dead) { e.pos.x += e.kbX * dt; e.pos.z += e.kbZ * dt; } e.kbX *= f; e.kbZ *= f; if (Math.abs(e.kbX) + Math.abs(e.kbZ) < 0.05) e.kbX = e.kbZ = 0; }   // [final]
    if (e.flinchT > 0) { e.flinchT -= dt; const k = Math.max(0, e.flinchT) / 0.28; e.root.rotation.x = e.dead ? 0 : -Math.sin(k * Math.PI) * (e.isBoss ? 0.045 : 0.07) * (e.heavyHit ? 2 : 1); }   // [u6] recoil on every hit
    e.root.updateMatrixWorld(true);
    updateBar(e, dt);
  }
}

/* ===================================================== [u6] final-hit finisher reaction */
// combat.js (attacker) / net.js ('fin' event from another player) call finisher(id, {dur, from}): the enemy faces the attacker,
// hunches over the blade (held 'hit' pose + a forward lean + shudder), jolts as the blade is pulled out, then plays its normal
// death anim. Death, rewards and removal are unchanged (kill() runs exactly once); only the 'die' anim/sink waits for dur.
function finisherHold(id, o = {}) {
  const e = enemies.find((x) => x.id === id || x.id === +id); if (!e) return false;
  e.finDur = e.finT = Math.max(0.3, Math.min(2, +o.dur || 0.9)); e.finEl = 0; e.finLean = e.finLean || 0; e.finJolt = false;
  if (!e.finFrom) e.finFrom = new THREE.Vector3();
  e.finFrom.copy(o.from || game.input.head.pos);
  e.finK = o.k || null; e.finV = o.n && o.c && o.s && o.d ? { n: o.n.clone(), c: o.c.clone(), s: o.s.clone(), d: o.d.clone() } : null; e.finY = 0; e.finHex = o.hex;   // [kills] [play] hex
  setAnim(e, 'hit'); try { e.model.setAnim?.('hit', 0); e.model.flash?.(0.35); } catch (err) { /* optional */ }
  breathOff(e);
  return true;
}
/** [kills] rapier: every quick stab makes the target jerk */
function finisherJolt(id) { const e = enemies.find((x) => x.id === id); if (e && e.finT > 0) { e.finLean = Math.max(-0.05, e.finLean - 0.14); e.model.flash?.(0.18); } }
function finReact(e, dt) {
  const r = e.root; r.rotation.order = 'YXZ';
  if (e.finT > 0) {
    e.finT -= dt; e.finEl += dt;
    let d = Math.atan2(e.finFrom.x - e.pos.x, e.finFrom.z - e.pos.z) - e.yaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
    e.yaw += d * Math.min(1, dt * (e.isBoss ? 3 : 9)); r.rotation.y = e.yaw;
    const lean = (e.isBoss ? 0.1 : 0.2) * Math.min(1, e.finEl / 0.3);
    e.finLean += (lean - e.finLean) * Math.min(1, dt * 12);
    const pull = e.finEl > e.finDur - 0.2;
    try {
      if (pull && !e.finJolt) { e.finJolt = true; e.model.setAnim?.('hit', 0); e.model.flash?.(0.15); }
      else if (!pull && e.finEl > 0.17) e.model.setAnim?.('hit', 0.17);   // hold the hunched peak of the hit pose
    } catch (err) { /* optional */ }
    r.rotation.z = Math.sin(e.finEl * 47) * 0.025 * Math.max(0, 1 - e.finEl / e.finDur);
    if (e.finK === 'greatsword' && !e.isBoss && e.radius < 0.75) { const h = 0.24 * THREE.MathUtils.smoothstep(e.finEl, 0.52, 0.8), up = e.finT > 0 ? h : 0; e.pos.y += up - e.finY; if (e.finY > 0.1 && !up) { game.audio?.play?.('thud', { pos: e.pos, vol: 1 }); fxRing(e.pos, 0.2, 1.5, 0.35, 0xc8b89a); } e.finY = up; }   // [kills] lifted on the blade, then dropped
    if (e.finT <= 0 && e.dead && e.finV) {   // [kills]
      if (e.finK === 'axe' || e.finK === 'katana') {
        let ok = false; try { ok = !!game.combat?.kills?.split(e, { style: e.finK, n: e.finV.n, c: e.finV.c, slide: e.finV.s, d: e.finV.d, hex: e.finHex ?? undefined }); if (ok) game.blood?.cut?.(e, e.finV.c, e.finV.s, e.finV.d); } catch (err) { console.warn('[enemies] split', err); }
        if (ok) { e.finT = 0; e.cut = true; r.rotation.z = 0; e.flyV = 0; if (e.finK === 'katana') game.audio?.play?.('hit', { pos: e.pos, vol: 1, pitch: 0.6 }); if (!(game.blood?.on && game.blood.kindOf(e))) game.combat?.sparks?.(e.finV.c, 18, 0xffc070, 2.6); return; }
      } else if (e.finK === 'spear') { e.flyV = e.isBoss ? 1.2 : e.radius > 0.75 ? 2.6 : 6; }
    }
    if (e.finT <= 0) { e.finT = 0; r.rotation.z = 0; setAnim(e, e.dead ? 'die' : 'idle'); if (e.dead) try { e.model.setAnim?.('die', 0); } catch (err) { /* optional */ } }
  } else { e.finLean *= Math.max(0, 1 - dt * 5); if (e.finLean < 0.003) e.finLean = 0; }
  r.rotation.x = e.finLean;
}

// copy properties including getters (Object.assign would freeze getter values)
function defineApi(target, src) { Object.defineProperties(target, Object.getOwnPropertyDescriptors(src)); return target; }
