// SwordSlash 27 RPG — modes.js [play]: three ways to keep fighting once the floors are climbed.
//   The Long Night       endless waves; after most waves you choose one of three boons that change how you fight   (solo or party)
//   Oath of the Five     any boss you have beaten, again, with up to five rules that add up                       (solo)
//   The Rival Ladder     eight duellists, one after the other (rivals.js)                                         (solo)
// Everything plugs into activities.js; creatures come from enemies.js (scaled(), MODS, hooks). Events for quests and deeds:
//   'nightWave' {wave} ; 'boonTaken' {id, level} ; 'eliteSlain' {kind} ; 'oathKept' {boss, tier, time, first} ; 'rivalBeaten' {id, name, medal, first} ; 'rivalMiss' {id} (he hit only air)
import { RIVALS, makeRival, initRivals } from './rivals.js';
let G, T, A, E, D;
const F = { dmg: 1, def: 1, spd: 1 };   // factors of the current run (boons)
const _a = {}, api = { RIVALS, get night() { return N; }, get oath() { return O; }, get duel() { return L; }, F };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), pick = (l) => l[(Math.random() * l.length) | 0], shuffle = (l) => { for (let i = l.length; i-- > 1;) { const j = (Math.random() * (i + 1)) | 0; [l[i], l[j]] = [l[j], l[i]]; } return l; };
const lvl = () => G.state?.level || 1, fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, num = (n) => Math.round(n).toLocaleString('en-US');
const snd = (n, o) => G.audio?.play?.(n, o), buzz = (k, ms) => { G.input.haptic('left', k, ms); G.input.haptic('right', k, ms); };
const HOT = '#ffb070', COLD = '#9fd8ff', RED = '#ff7a6a', GOLD = '#ffc93c', GREEN = '#7fe08a';

/* ==================================================================== the ring of light round an arena, fire on the ground, marks on elites */
let edge, fire, edgeR = 0, fireR = 0, fireT = 0; const patches = [], halos = [], bubbles = [];
function makeProps() {
  const add = (col, op) => new T.MeshBasicMaterial({ color: col, transparent: true, opacity: op, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false, fog: false, vertexColors: true });
  const wall = new T.CylinderGeometry(1, 1, 1, 72, 1, true); wall.translate(0, 0.5, 0); { const p = wall.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = p.getY(i) < 0.5 ? 1 : 0; c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k; } wall.setAttribute('color', new T.BufferAttribute(c, 3)); }
  const disc = new T.CircleGeometry(1, 28); disc.rotateX(-Math.PI / 2); { const n = disc.attributes.position.count, c = new Float32Array(n * 3).fill(0.35); c[0] = c[1] = c[2] = 1; disc.setAttribute('color', new T.BufferAttribute(c, 3)); }
  const ring = new T.RingGeometry(0.8, 1, 36); ring.rotateX(-Math.PI / 2); ring.setAttribute('color', new T.BufferAttribute(new Float32Array(ring.attributes.position.count * 3).fill(1), 3));
  const ball = new T.SphereGeometry(1, 18, 12); { const p = ball.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = 0.35 + 0.65 * Math.abs(p.getY(i)); c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k; } ball.setAttribute('color', new T.BufferAttribute(c, 3)); }
  const mk = (geo, mat, name) => { const m = new T.Mesh(geo, mat); m.name = name; m.visible = false; m.frustumCulled = false; m.renderOrder = 3; m.userData.castShadow = false; G.scene.add(m); return m; };
  edge = mk(wall, add(0xffb060, 0.3), 'arenaEdge'); fire = mk(wall, add(0xff5a1a, 0.8), 'arenaFire');
  for (let i = 0; i < 10; i++) patches.push({ m: mk(disc, add(0xff6a1a, 0.5), 'firePatch'), t: 0 });
  for (let i = 0; i < 4; i++) { halos.push({ m: mk(ring, add(0xffffff, 0.7), 'eliteRing'), e: null }); bubbles.push({ m: mk(ball, add(0x6ac8ff, 0.4), 'eliteShield'), e: null }); }
}
const arena = () => G.world?.bossArena;
function setEdge(r, col = 0xffb060) { edgeR = r; edge.visible = r > 0; if (r > 0) { const a = arena(); edge.position.set(a.pos.x, a.pos.y - 0.1, a.pos.z); edge.scale.set(r, 1.5, r); edge.material.color.set(col); } }
function setFire(r) { fireR = r; fire.visible = r > 0; if (r > 0) { const a = arena(); fire.position.set(a.pos.x, a.pos.y - 0.1, a.pos.z); fire.scale.set(r, 1.3 + 0.12 * Math.sin(G.time * 11), r); fire.material.opacity = 0.7 + 0.15 * Math.sin(G.time * 17); } }
/** nobody leaves the ring while something runs in it: world.collide (player and creatures) also knows its edge */
function wrapCollide() {
  const W = G.world; if (!W?.collide || W.collide._ring) return; const old = W.collide;
  const f = function (p, r, climb) { const hit = old.call(W, p, r, climb); if (edgeR > 0) { const a = arena(); if (a) { const dx = p.x - a.pos.x, dz = p.z - a.pos.z, d = Math.hypot(dx, dz), m = edgeR - (r || 0.3); if (d > m && d < edgeR + 8) { p.x = a.pos.x + dx / d * m; p.z = a.pos.z + dz / d * m; return true; } } } return hit; };
  f._ring = true; W.collide = f;
}
function patch(x, z, r = 0.75) { let p = patches[0]; for (const q of patches) if (q.t < p.t) p = q; p.t = 4.5; p.r = r; p.m.position.set(x, (G.world.heightAt?.(x, z) ?? 0) + 0.05, z); p.m.visible = true; }
let burnT = 0;
function updateProps(dt) {
  burnT -= dt; const h = G.input.head.pos, P = G.player; let hot = false;
  if (edgeR > 0) { const a = arena(); if (a) { const d = edgeR - Math.hypot(h.x - a.pos.x, h.z - a.pos.z); edge.material.opacity = 0.28 + 0.6 * clamp(1 - d / 3.5, 0, 1); } }   // the edge glows when you come close
  for (const p of patches) { if (p.t <= 0) continue; p.t -= dt; if (p.t <= 0) { p.m.visible = false; continue; } const g = Math.min(1, (4.5 - p.t) / 0.5), k = Math.min(1, p.t) * (0.75 + 0.25 * Math.sin(G.time * 14 + p.r * 9 + p.m.position.x)); p.m.scale.set(p.r * g, 1, p.r * g); p.m.material.opacity = 0.65 * k; if (g >= 1 && Math.hypot(h.x - p.m.position.x, h.z - p.m.position.z) < p.r) hot = true; if (Math.random() < dt * 2) G.combat?.sparks?.(_a.v.copy(p.m.position), 1, 0xff8a3a, 1.4); }
  if (fireR > 0) { const a = arena(); setFire(fireR); if (a && Math.hypot(h.x - a.pos.x, h.z - a.pos.z) > fireR - 0.15) hot = true; }
  if (hot && burnT <= 0 && P?.alive) { burnT = 0.5; P.damage(P.maxHp * 0.045, 'fire'); G.combat?.sparks?.(_a.v.set(h.x, h.y - 1.2, h.z), 10, 0xff7a20, 2); }
}
function clearProps() { setEdge(0); setFire(0); for (const p of patches) { p.t = 0; p.m.visible = false; } for (const h of [...halos, ...bubbles]) { h.e = null; h.m.visible = false; } }

/* ==================================================================== elites */
export const ELITES = {
  guarded: { name: 'Guarded', col: 0x6ac8ff, tip: 'Blue shields only break under hard blows.', hp: 1.3 },
  split: { name: 'Twin-born', col: 0x9aff60, tip: 'The green one becomes two when it falls.', hp: 1.3 },
  burning: { name: 'Burning', col: 0xff6a20, tip: 'The orange one leaves fire where it walks.', hp: 1.6 },
  swift: { name: 'Swift', col: 0xffee90, tip: 'The pale one is fast. Let it come, then parry.', hp: 1.0 },
  mender: { name: 'Mender', col: 0xff70c8, tip: 'The pink one heals the others. Take it first.', hp: 1.2 },
};
let guardTipT = 0;
function dress(e) {   // every player in the arena sees this (guests too)
  const K = ELITES[e.elite]; if (!K) return; e.model.setAura?.(K.col);
  const h = halos.find((x) => !x.e || x.e.dead) || halos[0]; h.e = e; h.m.material.color.setHex(K.col);
  if (e.elite === 'guarded') { e.guardN ||= 2; const b = bubbles.find((x) => !x.e || x.e.dead) || bubbles[0]; b.e = e; }
}
function twist(e) {   // what an elite does (leader only)
  const kind = e.elite; e.hooks = { ...(e.hooks || {}) };
  if (kind === 'guarded') e.hooks.hit = (x, amt, o) => {
    if (!(x.guardN > 0)) return amt; const at = o.pos || x.pos;
    if (o.heavy || o.source === 'skill') { x.guardN--; snd(x.guardN ? 'block' : 'crystal', { pos: at, vol: 1 }); G.combat.sparks(at, x.guardN ? 24 : 60, 0x9fdcff, x.guardN ? 3 : 5); if (!x.guardN) { E.ring(x.pos, 0.4, 2.6, 0.5, 0x6ac8ff); E.stagger(x.id, 1.1); } }
    else if (!o.source) { snd('block', { pos: at, vol: 0.6, pitch: 1.3 }); G.combat.sparks(at, 8, 0x6ac8ff, 2); if (G.time > guardTipT) { guardTipT = G.time + 40; G.emit('toast', { text: 'Too soft! Swing harder to break the shield.' }); } }
    x.barT = 4; return 0;
  };
  if (kind === 'split') e.hooks.dead = (x) => { for (const s of [-1, 1]) { const a = x.yaw + Math.PI / 2 * s, d = { ...x.def, hp: Math.round(x.maxHp * 0.3), dmg: Math.round(x.def.dmg * 0.65), xp: Math.round(x.def.xp * 0.2), money: 0, speed: x.def.speed * 1.15 }; const m = E.spawn(x.typeId, _a.v.set(x.pos.x + Math.sin(a) * 0.9, 0, x.pos.z + Math.cos(a) * 0.9), { def: d, scale: 0.66 }); if (m) { m.pay = x.pay; m.noLoot = true; m.small = true; m.night = x.night; E.engage(m.id); } } E.ring(x.pos, 0.3, 2.4, 0.5, 0x9aff60); };
  if (kind === 'mender') { let t = 2; e.hooks.tick = (x, dt) => { t -= dt; if (t > 0 || x.dead) return; t = 2.6; let any = false; for (const o of E.list()) if (o !== x && !o.dead && !o.brain && o.hp < o.maxHp && Math.hypot(o.pos.x - x.pos.x, o.pos.z - x.pos.z) < 9) { o.hp = Math.min(o.maxHp, o.hp + o.maxHp * 0.12); o.barT = 3; any = true; _a.v.set(o.pos.x, o.pos.y + o.height * 0.7, o.pos.z); G.combat.sparks(_a.v, 10, 0xff90d0, 1.6); } if (any) { E.ring(x.pos, 0.4, 5, 0.8, 0xff70c8); snd('crystal', { pos: x.pos, vol: 0.5, pitch: 1.4 }); } }; }
  dress(e);
}
function updateElites(dt) {
  for (const h of halos) { const e = h.e; if (!e) continue; if (e.dead || !E.list().includes(e)) { h.e = null; h.m.visible = false; continue; } const r = (e.radius + 0.25) * (1 + 0.05 * Math.sin(G.time * 5)); h.m.visible = true; h.m.position.set(e.pos.x, e.pos.y + 0.05, e.pos.z); h.m.scale.set(r, 1, r);
    if (e.elite === 'burning' && !e.dead) { e.patT = (e.patT ?? 0.5) - dt; if (e.patT <= 0 && (!e.patP || Math.hypot(e.pos.x - e.patP.x, e.pos.z - e.patP.z) > 0.9)) { e.patT = 0.9; (e.patP ||= new T.Vector3()).copy(e.pos); patch(e.pos.x, e.pos.z); } } }
  for (const b of bubbles) { const e = b.e; if (!e) continue; if (e.dead || !(e.guardN > 0) || !E.list().includes(e)) { b.e = null; b.m.visible = false; continue; } b.m.visible = true; const s = e.height * 0.62; b.m.position.set(e.pos.x, e.pos.y + e.height * 0.5, e.pos.z); b.m.scale.set(Math.max(s, e.radius * 1.5), s, Math.max(s, e.radius * 1.5)); b.m.material.opacity = (e.guardN > 1 ? 0.24 : 0.13) + 0.05 * Math.sin(G.time * 7); }
}

/* ==================================================================== boons (this run only) */
const B = {};   // id -> level
const dots = []; let combo = 0, slowT = 0, slowCd = 0;
export const BOONS = {
  ember: { name: 'Ember Edge', icon: 'ember', color: '#ff8a4a', max: 3, desc: (n) => `Your cuts set creatures on fire: ${25 + 20 * n}% of the hit again over 3 seconds.` },
  still: { name: 'Still Moment', icon: 'moon', color: '#a9b8ff', max: 2, solo: true, desc: (n) => `Every parry slows the whole world for ${(1 + 0.6 * n).toFixed(1)} seconds. You stay fast.` },
  mend: { name: 'Red Thread', icon: 'heart', color: '#ff7a8a', max: 3, desc: (n) => `Every parry heals ${3 + 3 * n}% of your health.` },
  quake: { name: 'Quaking Blows', icon: 'hammer', color: '#ffc070', max: 3, desc: (n) => `Hard hits send out a shockwave: ${20 + 20 * n}% damage to everything close by.` },
  wind: { name: 'Second Wind', icon: 'portal', color: '#7fe08a', max: 2, desc: () => 'Once: when you would fall, you stand up again with a blast and 45% health.' },
  light: { name: 'Hungry Light', icon: 'star', color: '#fff0a8', max: 3, desc: (n) => `The light of a fallen creature leaps to ${1 + n} others nearby and burns them.` },
  thorn: { name: 'Coat of Thorns', icon: 'shield', color: '#8fd05a', max: 3, desc: (n) => `Whoever hits you takes ${60 + 60 * n}% of your weapon damage and stumbles.` },
  glass: { name: 'Glass Oath', icon: 'swords', color: '#ff6a6a', max: 2, desc: () => 'You deal 40% more damage. You also take 20% more.' },
  iron: { name: 'Iron Skin', icon: 'shield', color: '#c8d0da', max: 3, desc: () => 'You take 15% less damage.' },
  quick: { name: 'Quick Hands', icon: 'dice', color: '#6ac8ff', max: 2, desc: () => 'Your skills are ready again 30% sooner.' },
  first: { name: 'First Word', icon: 'target', color: '#ffd070', max: 2, desc: (n) => `Your first hit on every creature deals ${n > 1 ? 'three times' : 'double'} damage.` },
  end: { name: 'Last Word', icon: 'skull', color: '#e0a0ff', max: 2, desc: (n) => `Creatures below ${n > 1 ? 40 : 30}% health take double damage.` },
  spark: { name: 'Storm Count', icon: 'star', color: '#9fc8ff', max: 3, desc: (n) => `Every ${6 - n}th hit calls lightning on two creatures.` },
  frost: { name: 'Winter Grip', icon: 'moon', color: '#bfe8ff', max: 2, desc: (n) => `Creatures you hit move at half speed for ${1 + n} seconds.` },
  feast: { name: 'Night Feast', icon: 'heart', color: '#ff9ad0', max: 3, desc: (n) => `Every kill heals ${1 + n}% of your health.` },
  feet: { name: 'Light Feet', icon: 'up', color: '#9ff0d0', max: 2, desc: () => 'You move 15% faster.' },
};
const on = () => !!N && A.active?.def.id === 'night';
function applyBoons() { F.dmg = 1.4 ** (B.glass || 0); F.def = 1.2 ** (B.glass || 0) * 0.85 ** (B.iron || 0); F.spd = 1.15 ** (B.feet || 0); if (G.skills) G.skills.cdMult = 0.7 ** (B.quick || 0); }
function clearBoons() { for (const k in B) delete B[k]; dots.length = 0; combo = 0; slowT = 0; windLeft = 0; applyBoons(); if (E) { E.mods.hit = null; E.mods.slow = 1; } }
let windLeft = 0;
function takeBoon(id) { const b = BOONS[id]; if (!b) return; B[id] = (B[id] || 0) + 1; if (id === 'wind') windLeft++; applyBoons(); snd('levelup', { vol: 0.7 }); buzz(0.6, 80); G.combat?.flashBlade?.(new T.Color(b.color).getHex(), 1.2); const h = G.input.head.pos; E.ring(h, 0.3, 2.4, 0.7, new T.Color(b.color).getHex()); G.emit('boonTaken', { id, level: B[id] }); }
function offer(n = 3) { const solo = !(G.net?.act?.shared); return shuffle(Object.keys(BOONS).filter((k) => (B[k] || 0) < BOONS[k].max && (solo || !BOONS[k].solo))).slice(0, n); }
const power = () => G.combat?.baseDamage?.() || 10;
const extra = (e, amt, col, o) => { if (!e || e.dead) return; _a.w.set(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z); G.combat.hitEnemy(e, Math.max(1, Math.round(amt)), { source: 'boon', pos: _a.w.clone(), ...o }); G.combat.sparks(_a.w, 10, col, 2.6); };
const near = (p, r, not) => E.hitTargets().filter((e) => e !== not && !e.dead && Math.hypot(e.pos.x - p.x, e.pos.z - p.z) < r + e.radius).sort((a, b) => a.pos.distanceToSquared(p) - b.pos.distanceToSquared(p));
function boonHit(e, amt, o) {
  if (o.source) return amt;
  if (B.first && !e.met) amt *= 1 + B.first; e.met = true;
  if (B.end && e.hp < e.maxHp * (B.end > 1 ? 0.4 : 0.3)) amt *= 2;
  return Math.round(amt);
}
function wireBoons() {
  G.on('meleeHit', (h) => {
    if (!on()) return; const e = E.list().find((x) => x.id === h.enemyId); if (!e) return;
    if (B.ember && !e.dead) { const d = dots.find((x) => x.e === e), a = h.damage * (0.25 + 0.2 * B.ember) / 6; if (d) { d.n = 6; d.a = Math.max(d.a, a); } else dots.push({ e, a, n: 6, t: 0.5 }); }
    if (B.frost && !e.dead) e.chillT = 1 + B.frost;
    if (B.quake && h.factor > 0.72) { E.ring(h.pos, 0.3, 2.8, 0.4, 0xffc070); for (const x of near(h.pos, 2.6, e)) { extra(x, h.damage * (0.2 + 0.2 * B.quake), 0xffc070, { heavy: true }); E.stagger(x.id, 0.4); } snd('thud', { pos: h.pos, vol: 0.6 }); }
    if (B.spark && ++combo >= 6 - B.spark) { combo = 0; for (const x of near(e.pos, 7).slice(0, 2)) { _a.w.set(x.pos.x, x.pos.y + 3.5, x.pos.z); G.combat.kills?.mark?.(_a.w, _a.up, 7, 0x9fc8ff, 0.35); E.ring(x.pos, 0.2, 1.4, 0.35, 0xbfd8ff); extra(x, power() * 0.8, 0xbfd8ff); } snd('thunder', { pos: e.pos, vol: 0.5, pitch: 1.6 }); }
  });
  G.on('clash', (c) => { if (!on() || !c.parried || c.kind !== 'enemy') return; N.parries++;
    if (B.mend) { G.player.heal(G.player.maxHp * (0.03 + 0.03 * B.mend)); G.combat.motes(c.pos, 6, 0xff8090); }
    if (B.still && G.time > slowCd) { slowT = 1 + 0.6 * B.still; slowCd = G.time + 3; snd('portal', { vol: 0.4, pitch: 1.6 }); } });
  G.on('playerHit', (h) => { if (!on()) return; const P = G.player;
    if (P.hp <= 0 && windLeft > 0) { windLeft--; P.hp = Math.round(P.maxHp * 0.45); P.invuln = 1.6; const p = G.input.head.pos; E.ring(p, 0.4, 6, 0.8, 0x7fe08a); for (const x of near(p, 5)) { extra(x, power() * 1.5, 0x7fe08a); E.stagger(x.id, 1.4); } snd('levelup'); buzz(1, 200); G.ui?.banner?.('Second Wind!', { sub: windLeft ? 'One more left' : 'Not again tonight', color: GREEN, ms: 1600 }); return; }
    if (B.thorn) { const e = near(G.input.head.pos, 3.5).find((x) => x.typeId === h.source); if (e) { extra(e, power() * (0.6 + 0.6 * B.thorn), 0x8fd05a); E.stagger(e.id, 0.6); } } });
  G.on('enemyKilled', (k) => { if (!on() || k.net) return;
    if (B.feast) G.player.heal(G.player.maxHp * (0.01 + 0.01 * B.feast));
    if (B.light) { const l = near(k.pos, 4.5, k.enemy).slice(0, 1 + B.light); for (const x of l) { _a.w.set((k.pos.x + x.pos.x) / 2, k.pos.y + 1, (k.pos.z + x.pos.z) / 2); G.combat.kills?.mark?.(_a.w, _a.d.set(x.pos.x - k.pos.x, 0.05, x.pos.z - k.pos.z), Math.max(1, k.pos.distanceTo(x.pos)), 0xfff0a8, 0.4); extra(x, power() * 0.75, 0xfff0a8); } } });
}
function updateBoons(dt) {
  E.mods.slow = slowT > 0 ? 0.3 : 1; if (slowT > 0) slowT -= dt;
  for (let i = dots.length; i--;) { const d = dots[i]; d.t -= dt; if (d.t > 0) continue; d.t = 0.5; if (d.e.dead || --d.n < 0) { dots.splice(i, 1); continue; } extra(d.e, d.a, 0xff8a3a); }
  if (B.ember && (G.combat?.speed || 0) > 3.2) G.combat.flashBlade(0xff7a28, 0.12);
}

/* ==================================================================== shared by the modes */
let pending = null;   // where the player stands when the arena appears (set while loading)
const south = (d) => { const a = arena(); return { pos: new T.Vector3(a.pos.x, a.pos.y, a.pos.z + d), yaw: 0 }; };
async function enter(floorId, dist) { pending = dist; try { const a = await A.enter(floorId); return a; } finally { pending = null; } }
function begin(edgeCol, front) { wrapCollide(); setEdge(16, edgeCol); G.player.noRegen = true; G.player.hp = G.player.maxHp; E.mods.front = front; E.mods.dress = dress; }
function clean() {
  clearBoons(); clearProps(); if (E) { E.mods.front = Infinity; } if (G.player) G.player.noRegen = false; pool.forEach((m) => { try { m.dispose?.(); } catch (e) { /* ignore */ } }); pool.clear(); jobs.length = 0;
  for (const id of ['mode']) G.ui?.board?.(id, null); G.ui?.closeChoose?.(); if (A.inArena || A.loadingArena) E?.clear();
}
const board = (o) => G.ui?.board?.('mode', o);
function lootFor(n) { const f = clamp(Math.ceil(lvl() / 10), 1, Math.max(1, Math.min(5, G.state?.unlockedFloor || 1))), out = [], got = new Set(); for (let i = 0; i < n; i++) { let id = null; for (let k = 0; k < 6 && (!id || got.has(id)); k++) id = (D.rollLoot(f, true, { level: lvl() }) || [])[0]; if (!id) continue; got.add(id); if ((G.state.inventory?.length || 0) >= 120) { G.economy.addCrystal('weapon_rare', 1); out.push('1 rare crystal'); } else { G.economy.addItem(id, 0, { silent: true }); out.push(D.ITEMS[id].name); } } if (out.length) snd('loot'); return out; }
// creatures for the next wave are built during the pause, one at a time, so nothing stutters in the fight
const pool = new Map(), jobs = []; let jobT = 0;
function want(type) { if (jobs.length < 12) jobs.push(type); }
function build(type) { const d = D.ENEMIES[type]; try { return d.animal && G.animals?.buildAnimal ? G.animals.buildAnimal(d.animal) : d.boss ? G.models.buildBoss(type) : G.models.buildEnemy(type); } catch (e) { return null; } }
function runJobs(dt) { jobT -= dt; if (!jobs.length || jobT > 0) return; jobT = 0.12; const t = jobs.shift(), m = build(t); if (m) pool.set(t + '#' + (pool.size + Math.random()), Object.assign(m, { _t: t })); }
function fromPool(type) { for (const [k, m] of pool) if (m._t === type) { pool.delete(k); if (!m.height) m.height = 1.6; if (!m.radius) m.radius = D.ENEMIES[type].radius || 0.45; return m; } return undefined; }

/* ==================================================================== 1. The Long Night */
let N = null;
const THEMES = [
  { id: 'pack', name: 'The Pack', types: ['thornwolf', 'frostfang', 'bramblehog'], n: 1, min: 1 },
  { id: 'swarm', name: 'The Swarm', types: ['mossling', 'cinderimp'], n: 1.6, hp: 0.6, dmg: 0.75, min: 1 },
  { id: 'fire', name: 'Ash and Ember', types: ['ashcrawler', 'cinderimp', 'slagbrute'], n: 0.9, min: 1 },
  { id: 'bog', name: 'Out of the Water', types: ['boglurker', 'reedwraith', 'mirefang'], n: 0.85, min: 2 },
  { id: 'wall', name: 'The Shield Wall', types: ['rimesentinel', 'stormknight'], n: 0.75, min: 3 },
  { id: 'giant', name: 'Giants', types: ['slagbrute', 'snowhusk', 'thundergolem', 'mossbear'], n: 0.55, hp: 1.15, min: 4 },
  { id: 'gale', name: 'Wings and Steel', types: ['galeharpy', 'stormknight'], n: 0.85, min: 5 },
  { id: 'hunt', name: 'The Hunt', types: ['frostfang', 'mossbear', 'thornwolf'], n: 0.9, min: 4, elites: 1 },
  { id: 'strange', name: 'Strange Company', types: ['mossling', 'reedwraith', 'snowhusk', 'galeharpy', 'ashcrawler'], n: 1, min: 5 },
  { id: 'chosen', name: 'The Chosen', types: ['rimesentinel', 'frostfang', 'cinderimp'], n: 0.5, min: 7, elites: 2 },
];
const LOOKS = () => (D.FLOORS || []).slice(0, clamp(G.state?.unlockedFloor || 1, 1, 5));
const boonAfter = (w) => w <= 3 || w % 2 === 1 || w % 10 === 0;
const nightLevel = () => { const l = [lvl(), ...(G.net?.act?.players?.() || []).map((p) => p.level || 1)], m = Math.min(...l); return Math.round(Math.min(m + 6, l.reduce((a, b) => a + b, 0) / l.length)); };
const crew = () => 1 + (G.net?.act?.players?.()?.length || 0);
function planWave(w) {
  const p = crew(), P = { w, queue: [], boss: null, tip: '', name: '' };
  if (w % 10 === 0) {
    const beaten = (G.state?.bossesBeaten || []).map((f) => D.FLOORS[+String(f).replace(/\D/g, '') - 1]?.boss).filter(Boolean); P.boss = beaten.length ? beaten[(w / 10 - 1 + N.seed) % beaten.length] : 'mossbear';
    P.name = D.ENEMIES[P.boss].boss ? D.ENEMIES[P.boss].name.split(',')[0] : 'The Old One'; P.queue.push({ type: P.boss, boss: true }); P.tip = D.ENEMIES[P.boss].boss ? 'A ruler of the floors walks tonight.' : 'Older and bigger than any bear should be.'; return P;
  }
  let th = N.bag.find((t) => t.min <= w); if (!th) { N.bag = shuffle(THEMES.slice()); th = N.bag.find((t) => t.min <= w && t !== N.last) || N.bag[0]; } N.bag.splice(N.bag.indexOf(th), 1); N.last = th;
  P.name = th.name; const types = shuffle(th.types.slice()).slice(0, 2), n = Math.round(clamp((3 + w * 0.5) * th.n * (1 + 0.45 * (p - 1)), 2, 16));
  for (let i = 0; i < n; i++) P.queue.push({ type: types[i % 3 === 2 ? types.length - 1 : 0], th });
  const el = Math.min(4, (th.elites || 0) + (w >= 3 ? Math.floor(Math.random() * 0.99 + (w - 1) / 5) : 0)), kinds = shuffle(Object.keys(ELITES)); let k0 = null;
  for (let i = 0; i < el && i < P.queue.length; i++) { const k = kinds[i % 2]; if (k === 'mender' && n < 3) continue; k0 ||= k; P.queue[Math.min(P.queue.length - 1, 1 + i * 2)].elite = k; }
  if (k0) P.tip = ELITES[k0].tip; return P;
}
function nightSpot() {   // somewhere on the ring, in front of the players more often than behind
  const a = arena(), h = G.input.head.pos, q = G.input.head.quat; _a.v.set(0, 0, -1).applyQuaternion(q); const look = Math.atan2(_a.v.x, _a.v.z);
  for (let i = 0; i < 12; i++) { const an = look + (Math.random() - 0.5) * (i < 8 ? 3.0 : 6.2), d = 6.5 + Math.random() * 3.5, x = h.x + Math.sin(an) * d, z = h.z + Math.cos(an) * d; if (Math.hypot(x - a.pos.x, z - a.pos.z) < 14 && !G.world.lavaAt?.(x, z, 1.2)) return new T.Vector3(x, 0, z); }
  const an = Math.random() * 6.28; return new T.Vector3(a.pos.x + Math.sin(an) * 9, 0, a.pos.z + Math.cos(an) * 9);
}
function nightSpawn(q, pos) {
  const w = N.wave, L = nightLevel(), p = crew(), th = q.th || {}, el = q.elite && ELITES[q.elite], old = q.boss && !D.ENEMIES[q.type].boss;
  const hpK = (q.boss ? (old ? 7 : 0.62) * (1 + 0.012 * w) : 0.72 * (1 + 0.045 * (w - 1)) * (th.hp || 1) * (el?.hp || 1)) * (1 + 0.55 * (p - 1)), dmgK = (q.boss ? (old ? 1.2 : 0.85) : 0.6 * (th.dmg || 1)) * (1 + 0.05 * (w - 1));
  const def = E.scaled(q.type, L, { hp: hpK, dmg: dmgK, xp: q.boss && !old ? 0.3 : 0.45, money: 0.45, speed: q.elite === 'swift' ? 1.55 : 1, windup: q.elite === 'swift' ? 0.82 : 1, aggro: 60 });
  if (old) def.name = 'The Old One';
  const e = E.spawn(q.type, pos, { def, model: fromPool(q.type), elite: q.elite, scale: old ? 1.55 : q.elite ? 1.14 : undefined, lead: q.boss }); if (!e) return;
  e.noLoot = true; e.night = q.boss ? 12 : q.elite ? 3 : 1; if (q.elite) twist(e); if (old) { dress(Object.assign(e, { elite: 'burning' })); }
  E.engage(e.id); E.ring(pos, 0.3, 1.8, 0.45, 0xffa050); snd('portal', { pos: e.pos, vol: 0.35, pitch: 1.3 });
}
const living = () => { let n = 0; for (const e of E.list()) if (!e.dead) n++; return n; };
function nightBoard() {
  if (!N) return; const d = A.data('night', { best: 0, runs: 0 }), left = N.guest ? N.left : N.queue.length + N.coming.length + living();
  const o = { title: 'The Long Night', color: HOT, big: N.phase === 'calm' && !N.wave ? 'Get ready' : 'Wave ' + Math.max(1, N.wave), lines: [N.phase === 'fight' ? { text: `${left} left`, color: COLD } : { text: 'The wave is broken', color: GREEN }, 'Score ' + num(N.score), N.shared ? `Lights left: ${Math.max(0, N.lives)}` : d.best ? `Your best: wave ${d.best}` : 'Your first night'], bar: N.phase === 'fight' ? clamp(1 - left / Math.max(1, N.total), 0, 1) : 1 };
  board(o);
}
function tellGuests(x) { if (N?.shared && !N.guest) G.net?.act?.send?.({ w: N.wave, ph: N.phase, nm: N.plan?.name, tip: N.plan?.tip, sc: Math.round(N.score), n: N.queue.length + N.coming.length + living(), tot: N.total, lv: N.lives, ...x }); }
function startWave() {
  N.wave++; N.plan = N.nextPlan && N.nextPlan.w === N.wave ? N.nextPlan : planWave(N.wave); N.queue = N.plan.queue.slice(); N.total = N.queue.length; N.coming = []; N.spT = 0.3; N.phase = 'fight'; announce(); tellGuests({ ev: 'wave' });
}
function announce() { G.ui?.banner?.(N.plan.name, { sub: `Wave ${N.wave}` + (N.plan.tip ? ' · ' + N.plan.tip : ''), color: N.plan.boss ? RED : HOT, ms: N.plan.tip ? 3000 : 2000 }); snd(N.plan.boss ? 'roar' : 'duelBell', { vol: 0.7 }); nightBoard(); }
function waveDone() {
  N.score += N.wave * 100; N.done = N.wave; N.phase = 'calm'; N.t = 0; N.ready = 0; E.mods.slow = 1; slowT = 0; snd('victory', { vol: 0.6 }); buzz(0.5, 120);
  const P = G.player; if (P.alive) P.heal(P.maxHp * (N.wave % 10 === 0 ? 0.5 : 0.18)); G.combat?.motes?.(G.input.head.pos, 12, 0x9fff9f); G.emit('nightWave', { wave: N.wave });
  N.nextPlan = planWave(N.wave + 1); const seen = {}; for (const q of N.nextPlan.queue) if ((seen[q.type] = (seen[q.type] || 0) + 1) <= 3) want(q.type);
  N.need = boonAfter(N.wave); N.calm = N.need ? (N.shared ? 14 : 1e9) : 4; if (N.need) N.askT = 1.3; tellGuests({ ev: 'done' }); nightBoard();
}
function askBoon() {
  const l = offer(); N.need = false; if (!l.length || !G.ui?.choose) { N.calm = Math.min(N.calm, N.t + 3); return; } N.asking = true;
  G.ui.choose({ title: 'Choose a boon', text: `Wave ${N.wave} is broken. It lasts until morning.`, options: l.map((k) => ({ id: k, name: BOONS[k].name + (B[k] ? ' ' + 'I'.repeat(B[k] + 1) : ''), desc: BOONS[k].desc((B[k] || 0) + 1), icon: BOONS[k].icon, color: BOONS[k].color, enabled: true })),
    onPick(k) { if (!on()) return; takeBoon(k); N.asking = false; if (!N.shared) N.calm = N.t + 2.4; else if (N.guest) G.net.act.send({ ev: 'ready' }); else ready(); } });
}
function ready() { if (++N.ready >= crew()) N.calm = Math.min(N.calm, N.t + 2.4); }   // everybody has chosen: no need to wait
function nightOver() {   // everybody is down, or the night was ended
  if (!N || N.over) return; tellGuests({ ev: 'over' }); if (!G.player.alive) { N.dead = true; N.phase = 'down'; return; }   // (the result comes when you are back on your feet)
  N.over = true; const d = A.data('night', { best: 0, runs: 0 }), w = N.done, rec = w > (d.best || 0); d.runs = (d.runs || 0) + 1; if (rec) d.best = w; A.save();
  const loot = lootFor(Math.floor(w / 5)), boons = Object.keys(B).length, medal = w >= 20 ? 'gold' : w >= 10 ? 'silver' : w >= 5 ? 'bronze' : null, next = w < 5 ? 5 : w < 10 ? 10 : w < 20 ? 20 : 0;
  const lines = [`You broke ${w} ${w === 1 ? 'wave' : 'waves'}` + (rec && d.runs > 1 ? ', more than ever before' : ''), `${N.kills} creatures · ${N.parries} ${N.parries === 1 ? 'parry' : 'parries'} · ${boons} ${boons === 1 ? 'boon' : 'boons'}`]; if (loot.length) lines.push({ text: 'Dawn gift: ' + loot.slice(0, 3).join(', '), color: '#8fc8ff' }); if (next) lines.push({ text: `${next - w} more for ${next === 5 ? 'bronze' : next === 10 ? 'silver' : 'gold'}`, color: '#b3a9c0' });
  A.finish({ win: null, title: w >= 10 ? 'What a night!' : 'The night is over', score: Math.round(N.score), medal, marks: Math.min(200, w * 4), lines, againText: 'One more night' });
}
const night = {
  id: 'night', group: 'challenges', name: 'The Long Night', icon: 'moon', players: 'party', deathSecs: 2.2,
  desc: 'Wave after wave until you fall. Choose boons between the waves and see how far they carry you.',
  best() { const d = A.data('night', { best: 0 }); return d.best ? `Wave ${d.best}` : ''; },
  get options() { return [{ key: 'arena', name: 'Arena', values: [{ id: 'any', name: 'Surprise me' }, ...LOOKS().map((f) => ({ id: f.id, name: f.name }))] }]; },
  async start(o) {
    const guest = !!o.guest; if (!guest) { const l = LOOKS(); o.look = l.some((f) => f.id === o.arena) ? o.arena : pick(l.length > 1 ? l.filter((f) => f.id !== night._last) : l).id; } night._last = o.look;
    clean(); const a = await enter(o.look, 2); if (!a) return false;
    N = { guest, shared: !!G.net?.act?.shared, seed: (Math.random() * 5) | 0, wave: 0, done: 0, score: 0, kills: 0, parries: 0, phase: 'calm', t: 0, calm: 4.5, queue: [], coming: [], total: 1, left: 0, bag: [], last: null, lives: 0, plan: null, hostGone: 0, tellT: 1 };
    if (N.shared) N.lives = 2 + (o.crew || 2); begin(0xff9040, 2); E.mods.hit = boonHit; if (!guest) { N.nextPlan = planWave(1); const s = {}; for (const q of N.nextPlan.queue) if ((s[q.type] = (s[q.type] || 0) + 1) <= 3) want(q.type); }
    G.ui?.banner?.('The Long Night', { sub: N.shared ? 'Stand together until morning' : 'Stand until you fall', color: HOT, ms: 2600 }); nightBoard(); return true;
  },
  respawn() { return south(4); },
  update(dt) {
    if (!N || N.over) return; N.t += dt; updateProps(dt); updateElites(dt); updateBoons(dt); runJobs(dt);
    if (N.askT > 0 && (N.askT -= dt) <= 0 && G.player.alive) askBoon();
    if ((N.boardT = (N.boardT || 0) - dt) <= 0) { N.boardT = 0.5; nightBoard(); }
    if (N.dead) return;
    if (N.guest) { if (!G.net?.act?.players?.().some((p) => p.pid === G.net.act.host)) { if ((N.hostGone += dt) > 8) nightOver(); } else N.hostGone = 0; return; }
    if (N.shared && (N.tellT -= dt) <= 0) { N.tellT = 1; tellGuests(); }
    if (N.phase === 'calm') { if (N.t >= N.calm && !(N.asking && !N.shared)) { if (N.asking) { G.ui?.closeChoose?.(); N.asking = false; } startWave(); } return; }
    // creatures step out of circles of light, a few at a time
    const alive = living(), cap = Math.min(7, 3 + Math.floor(N.wave / 4) + (crew() - 1)); N.spT -= dt;
    if (N.queue.length && N.spT <= 0 && alive + N.coming.length < cap) { const q = N.queue.shift(), pos = q.boss ? arena().pos.clone() : nightSpot(); N.spT = q.boss ? 1 : 0.55 + Math.random() * 0.5; N.coming.push({ q, pos, t: q.boss ? 1.6 : 1.0 }); E.mark('circle', pos, 0, q.boss ? 2.4 : 0.9, q.boss ? 1.6 : 1.0, q.elite ? ELITES[q.elite].col : 0xffa050); }
    for (let i = N.coming.length; i--;) { const c = N.coming[i]; if ((c.t -= dt) <= 0) { N.coming.splice(i, 1); nightSpawn(c.q, c.pos); } }
    E.mods.front = Math.min(4, 2 + Math.floor(N.wave / 8)); if (!N.queue.length && !N.coming.length && !living()) waveDone();
  },
  stop() { clean(); N = null; },
};
function nightEvents() {
  G.on('enemyKilled', (k) => { if (!on()) return; N.kills++; if (k.enemy?.elite) G.emit('eliteSlain', { kind: k.enemy.elite }); if (N.guest) return; N.score += (k.enemy?.night || (k.enemy?.small ? 0.4 : 1)) * 10 * (1 + 0.1 * N.wave) * (k.contrib > 0 || !N.shared ? 1 : 1); });
  G.on('playerDied', () => { if (!on() || N.over) return; if (!N.shared) { N.dead = true; N.phase = 'down'; board({ title: 'The Long Night', big: 'Wave ' + N.wave, color: RED, lines: ['The light goes out'] }); } else if (N.guest) G.net.act.send({ ev: 'fell' }); else fell(); });
  G.on('playerRespawn', () => { if (on() && N.dead) nightOver(); else if (on()) { G.player.hp = Math.round(G.player.maxHp * 0.6); } });
  G.on('net:act', (m) => { const d = m?.d; if (!on() || !d) return;
    if (!N.guest) { if (d.ev === 'fell') fell(); else if (d.ev === 'ready' && N.phase === 'calm') ready(); return; } if (m.from !== G.net.act.host) return;
    if (d.w !== undefined) { N.wave = d.w | 0; N.score = +d.sc || 0; N.left = d.n | 0; N.total = Math.max(1, d.tot | 0); N.lives = d.lv | 0; N.phase = d.ph === 'fight' ? 'fight' : 'calm'; N.plan = { name: String(d.nm || '').slice(0, 40), tip: String(d.tip || '').slice(0, 80) }; }
    if (d.ev === 'wave') { if (N.asking) { G.ui?.closeChoose?.(); N.asking = false; } announce(); } else if (d.ev === 'done') { N.done = N.wave; N.t = 0; N.calm = 14; snd('victory', { vol: 0.6 }); if (G.player.alive) G.player.heal(G.player.maxHp * 0.18); G.emit('nightWave', { wave: N.wave }); if (boonAfter(N.wave)) N.askT = 1.3; nightBoard(); } else if (d.ev === 'over') nightOver(); });
}
function fell() { N.lives--; if (N.lives < 0) nightOver(); else { G.ui?.banner?.('A friend fell', { sub: `${N.lives} ${N.lives === 1 ? 'light' : 'lights'} left`, color: RED, ms: 1600 }); tellGuests(); nightBoard(); } }

/* ==================================================================== 2. Oath of the Five */
let O = null;
export const OATHS = [
  { n: 1, name: 'Oath of Wrath', rule: 'It is enraged from the first moment.' },
  { n: 2, name: 'Oath of Company', rule: 'It calls two elite helpers, twice.' },
  { n: 3, name: 'Oath of Echoes', rule: 'After one attack, another follows at once.' },
  { n: 4, name: 'Oath of Haste', rule: 'All its warnings are shorter.' },
  { n: 5, name: 'Oath of Ash', rule: 'Fire closes in at the end.' },
];
const ECHO = { gnarlroot: { slam: 'spikes', spikes: 'slam', melee: 'slam' }, vharka: { melee: 'slam', slam: 'melee', spikes: 'slam' }, isveld: { melee: 'melee', shards: 'spikes', spikes: 'shards' }, oldsallow: { toll: 'toll2', spikes: 'toll', melee: 'spikes', shards: 'toll' }, caeric: { melee: 'spikes', lightning: 'lightning', spikes: 'melee' } };
const OATHK = { gnarlroot: 1.15, isveld: 0.92, caeric: 0.76 };
const PAR = { 1: [60, 100], 2: [75, 120], 3: [80, 130], 4: [85, 140], 5: [90, 150] };   // seconds for gold / silver
const beatenBosses = () => (D.FLOORS || []).filter((f) => (G.state?.bossesBeaten || []).some((b) => +String(b).replace(/\D/g, '') === f.n));
const oathData = () => A.data('oath', { done: {} });
const oath = {
  id: 'oath', group: 'challenges', name: 'Oath of the Five', icon: 'skull', players: 'solo', deathSecs: 2.2,
  desc: 'Meet a boss again and swear up to five oaths. Each one adds a rule, better loot and more Ember Marks.',
  unlock() { return beatenBosses().length ? true : 'Defeat your first floor boss, then swear an oath here.'; },
  best() { const d = oathData().done, n = Object.values(d).reduce((a, b) => a + b, 0); return n ? `${n} of 25 oaths kept` : ''; },
  get options() {
    const l = beatenBosses(), d = oathData().done, top = Math.min(5, 1 + Math.max(0, ...l.map((f) => d[f.boss] || 0)));
    return [{ key: 'boss', name: 'Boss', values: l.map((f) => ({ id: f.boss, name: D.ENEMIES[f.boss].name.split(',')[0] + (d[f.boss] ? ` (${d[f.boss]}/5)` : '') })) }, { key: 'tier', name: 'Oath', values: OATHS.slice(0, top).map((x) => ({ id: String(x.n), name: `${x.n}. ${x.name.replace('Oath of ', '')}`, desc: x.rule })) }];
  },
  async start(o) {
    const l = beatenBosses(), fl = l.find((f) => f.boss === o.boss) || l[l.length - 1]; if (!fl) return false; const done = oathData().done[fl.boss] || 0; let tier = clamp(parseInt(o.tier, 10) || 1, 1, 5);
    if (tier > done + 1) { tier = done + 1; G.emit('toast', { text: `Keep oath ${tier} against this boss first.` }); } o.boss = fl.boss; o.tier = String(tier);
    clean(); const a = await enter(fl.id, 9.5); if (!a) return false; const base = D.ENEMIES[fl.boss], L = Math.max(base.level, lvl());
    const def = E.scaled(fl.boss, L, { hp: 0.85 + 0.06 * tier, dmg: (0.78 + 0.05 * tier) * (OATHK[fl.boss] || 1), windup: tier >= 4 ? 0.84 : 1, aggro: 40 }); if (tier >= 4) def.atkRest = (def.atkRest ?? 1) * 0.85;
    const e = E.spawn(fl.boss, a.pos, { def, lead: true }); e.maxHp = e.hp = def.hp; e.phase = 2; if (tier >= 3) e.combo = ECHO[fl.boss]; e.oath = true; e.yaw = 0;
    O = { boss: fl.boss, fl, tier, e, t: 0, phase: 'bow', wait: 3.6, helped: 0, fire: 0, L, last: 9 }; begin(0xff5a4a, 2); E.mods.hit = null;
    G.ui?.banner?.(OATHS[tier - 1].name, { sub: OATHS[tier - 1].rule, color: RED, ms: 3300 }); snd('duelBell'); oathBoard(); return true;
  },
  respawn() { return south(9.5); },
  update(dt) {
    if (!O) return; updateProps(dt); updateElites(dt); runJobs(dt); const e = O.e; if ((O.bT = (O.bT || 0) - dt) <= 0) { O.bT = 0.5; oathBoard(); }
    if (O.phase === 'bow') { e.state = 'dormant'; O.wait -= dt; if (O.wait <= 0) { O.phase = 'fight'; E.engage(e.id); e.cool = 1.4; } return; }
    if (O.phase === 'won') { if ((O.wait -= dt) <= 0) oathWon(); return; } if (O.phase !== 'fight') return;
    O.t += dt; const k = e.hp / e.maxHp; if (e.dead) return;
    if (O.tier >= 2 && O.helped < 2 && k < (O.helped ? 0.35 : 0.7)) { O.helped++; const f = O.fl, kinds = O.helped === 1 ? ['swift', 'guarded'] : ['burning', 'mender']; for (let i = 0; i < 2; i++) { const type = f.enemies[(O.helped + i) % f.enemies.length], an = i * Math.PI + Math.random(), pos = new T.Vector3(arena().pos.x + Math.sin(an) * 7, 0, arena().pos.z + Math.cos(an) * 7), d = E.scaled(type, O.L, { hp: 0.4, dmg: 0.4, aggro: 60, speed: kinds[i] === 'swift' ? 1.4 : 1 }); const m = E.spawn(type, pos, { def: d, elite: kinds[i], minion: true, scale: 1.1 }); if (m) { twist(m); E.engage(m.id); E.ring(pos, 0.3, 2, 0.5, 0xffa050); } } G.ui?.banner?.('Helpers!', { sub: ELITES[kinds[0]].tip, color: RED, ms: 2200 }); snd('roar', { pos: e.pos }); if (e.state !== 'strike') { e.state = 'recover'; e.t = 2; e.cool = 2.5; e.model.setAnim?.('roar', 0); e.anim = 'roar'; e.chained = false; } }   // it lets them go first
    if (O.tier >= 5 && k < 0.34) { if (!O.fire) { O.fire = 1; fireR = 16; G.ui?.banner?.('The ring closes', { sub: 'Finish it before the fire does', color: '#ff7a30', ms: 2200 }); snd('roar', { pos: e.pos, pitch: 0.7 }); } setFire(Math.max(5.5, fireR - dt * 0.24)); const a = arena(), dx = e.pos.x - a.pos.x, dz = e.pos.z - a.pos.z, d = Math.hypot(dx, dz), m = Math.max(1, fireR - 2.5); if (d > m) { e.pos.x = a.pos.x + dx / d * m; e.pos.z = a.pos.z + dz / d * m; } }
  },
  stop() { clean(); O = null; },
};
function oathBoard() { if (!O) return; const b = A.bestOf(`oath:${O.boss}-${O.tier}`); board({ title: OATHS[O.tier - 1].name, color: RED, big: fmtT(O.t), lines: [D.ENEMIES[O.boss].name.split(',')[0], b ? 'Best ' + fmtT(b.score) : 'No time on the board yet'], bar: clamp(O.e.hp / O.e.maxHp, 0, 1) }); }
function oathWon() {
  const d = oathData(), first = (d.done[O.boss] || 0) < O.tier; if (first) d.done[O.boss] = O.tier; A.save(); const par = PAR[O.tier], medal = O.t <= par[0] ? 'gold' : O.t <= par[1] ? 'silver' : 'bronze';
  const loot = lootFor(O.tier >= 5 ? 2 : O.tier >= 3 ? 1 : 0), lines = [`${D.ENEMIES[O.boss].name.split(',')[0]} kept its word. So did you.`]; if (O.tier >= 2) { const c = O.tier >= 5 ? ['legendary', 1] : ['rare', O.tier - 1]; const id = (Math.random() < 0.5 ? 'weapon_' : 'armor_') + c[0]; G.economy.addCrystal(id, c[1]); loot.push(`${c[1]} ${c[0]} crystal${c[1] > 1 ? 's' : ''}`); }
  if (loot.length) lines.push({ text: 'Oath gift: ' + loot.join(', '), color: '#8fc8ff' }); const boss = O.boss, tier = O.tier, time = O.t; let againText = 'Again';
  if (tier < 5) { lines.push({ text: `Next: ${OATHS[tier].name}. ${OATHS[tier].rule}`, color: '#ffb070' }); A.active.opts.tier = String(tier + 1); againText = 'Swear the next oath'; }
  A.finish({ win: true, title: 'Oath kept!', score: time, lower: true, fmt: fmtT, scoreText: fmtT(time), bestKey: `${boss}-${tier}`, medal, marks: 15 * tier, lines, againText }); G.emit('oathKept', { boss, tier, time, first });
}

/* ==================================================================== 3. The Rival Ladder */
let L = null;
const ladderData = () => A.data('ladder', { beat: {}, wins: 0, tries: {} });
const openRivals = () => { const d = ladderData().beat; let n = RIVALS.findIndex((r) => !d[r.id]); return n < 0 ? RIVALS.length : n + 1; };
const ladder = {
  id: 'ladder', group: 'challenges', name: 'The Rival Ladder', icon: 'swords', players: 'solo', deathSecs: 1.8,
  desc: 'Eight duellists, one on one. They guard, feint and strike back. Beat one to be allowed to face the next.',
  best() { const n = Object.keys(ladderData().beat).length; return n >= RIVALS.length ? 'Champion' : n ? `${n} of ${RIVALS.length} beaten` : ''; },
  get options() { const d = ladderData().beat; return [{ key: 'rival', name: 'Rival', values: RIVALS.slice(0, openRivals()).reverse().map((r) => ({ id: r.id, name: r.name + (d[r.id] ? '' : ' (new)'), desc: r.title })) }]; },
  async start(o) {
    const open = openRivals(), i0 = RIVALS.findIndex((r) => r.id === o.rival), i = i0 >= 0 && i0 < open ? i0 : Math.min(open, RIVALS.length) - 1, R = RIVALS[i]; o.rival = R.id;
    clean(); const mk = makeRival(G, R, lvl(), { say: (t) => speak(t), beaten: () => rivalBeaten() });   // made before the fade: its shaders are built with the arena
    const a = await enter(R.floor, 3.4); if (!a) { mk.model.dispose(); return false; }
    const e = E.spawn(mk.def.id, new T.Vector3(a.pos.x, 0, a.pos.z - 1.6), { def: mk.def, model: mk.model, brain: mk.brain }); e.yaw = 0;
    L = { R, i, e, b: mk.brain, t: 0, phase: 'intro', wait: 6.2, n: 4, who: null }; begin(new T.Color(R.color).getHex(), Infinity); setEdge(8.5, new T.Color(R.color).getHex()); G.skills?.reset?.();
    L.who = { id: 'rival', n: { obj: mk.model.root, model: {}, pos: mk.model.root.position }, D: { name: R.name, voice: R.voice }, S: R.eye / 1.62, talkT: 0, topics: 0, lastSpokeT: 0 };
    mk.brain.bow(); G.ui?.banner?.(R.name, { sub: R.title, color: R.color, ms: 2400 }); L.sayT = 1.4; const d = ladderData(); d.tries[R.id] = (d.tries[R.id] || 0) + 1; A.save(); ladderBoard(); return true;
  },
  respawn() { return south(3.4); },
  update(dt) {
    if (!L) return; updateProps(dt); L.t += L.phase === 'fight' ? dt : 0; if ((L.bT = (L.bT || 0) - dt) <= 0) { L.bT = 0.4; ladderBoard(); }
    if (L.sayT > 0 && (L.sayT -= dt) <= 0) L.b.say('intro', true);
    if (L.phase === 'intro') { L.wait -= dt; const c = Math.ceil(L.wait); if (c < L.n && c > 0 && c <= 3) { L.n = c; snd('beep'); G.ui?.banner?.(String(c), { color: L.R.color, ms: 800 }); } if (L.wait <= 0) { L.phase = 'fight'; L.b.start(); snd('fight'); buzz(0.7, 120); G.ui?.banner?.('Fight!', { sub: L.R.teach, color: GOLD, ms: 1500 }); } }
    else if (L.phase === 'won') { if ((L.wait -= dt) <= 0) ladderWon(); }
  },
  stop() { clean(); L = null; },
};
function speak(text) { const DG = G.dialogue; if (!L?.who || !DG?.personas) return; DG.personas.push(L.who); try { DG.say('rival', text); } finally { const i = DG.personas.indexOf(L.who); if (i >= 0) DG.personas.splice(i, 1); } }
function ladderBoard() { if (!L) return; const s = L.b.stats; board({ title: `${L.R.name}, ${L.R.title}`, color: L.R.color, big: L.phase === 'fight' ? fmtT(L.t) : L.phase === 'won' ? 'You win!' : `Rival ${L.i + 1} of ${RIVALS.length}`, lines: L.phase === 'fight' ? [`Parries ${s.parried}`, `Hits taken ${s.hitMe}`] : [L.R.teach], bar: L.e ? clamp(L.e.hp / L.e.maxHp, 0, 1) : null }); }
function rivalBeaten() { if (!L || L.phase !== 'fight') return; L.phase = 'won'; L.wait = 4; L.left = G.player.hp / G.player.maxHp; G.player.invuln = 6; snd('victory'); buzz(0.9, 200); G.combat?.celebrate?.(L.e.pos, 'level'); G.ui?.banner?.('Victory!', { sub: `${L.R.name} yields`, color: GOLD, ms: 2400 }); }
function ladderWon() {
  const d = ladderData(), R = L.R, first = !d.beat[R.id], left = L.left, medal = left >= 0.7 ? 'gold' : left >= 0.35 ? 'silver' : 'bronze', rank = { bronze: 1, silver: 2, gold: 3 }; if (first || rank[medal] > rank[d.beat[R.id]]) d.beat[R.id] = medal; d.wins++; A.save();
  const s = L.b.stats, l = lvl(), need = D.xpToNext(l), xp = Math.round((Number.isFinite(need) ? need : 0) * (first ? 0.3 : 0.08)), gold = Math.round((20 + l * 14) * (first ? 3 : 1)); if (xp) G.player.addXp(xp); G.economy?.addMoney?.(gold);
  const loot = first && (L.i % 2 === 1 || R.champion) ? lootFor(R.champion ? 2 : 1) : [], lines = [`${s.parried} parried · ${s.blocked} blocked · ${s.dodged} dodged`, `+${num(gold)} gold` + (xp ? ` · +${num(xp)} XP` : '')]; if (loot.length) lines.push({ text: 'Prize: ' + loot.join(', '), color: '#8fc8ff' });
  const nx = RIVALS[L.i + 1]; let againText = 'Duel again'; if (nx) { lines.push({ text: `Next: ${nx.name}, ${nx.title}`, color: nx.color }); if (first) { A.active.opts.rival = nx.id; againText = 'Face ' + nx.name.split(' ')[0]; } } else if (first) lines.push({ text: 'You are the champion of the ladder!', color: GOLD });
  A.finish({ win: true, title: R.champion && first ? 'Champion!' : 'Victory!', score: Math.max(1, Math.round(left * 100)), scoreText: `${Math.max(1, Math.round(left * 100))}% health left`, bestKey: R.id, fmt: (x) => x + '%', medal, marks: first ? 25 : 10, lines, againText }); G.emit('rivalBeaten', { id: R.id, name: R.name, medal, first, champion: !!R.champion });
}
function ladderEvents() {
  G.on('playerDied', () => { if (L && L.phase !== 'won') { L.phase = 'lost'; L.b.win(); } if (O && O.phase !== 'won') { O.phase = 'lost'; O.left = O.e.hp / O.e.maxHp; } });
  G.on('playerRespawn', () => {
    if (L?.phase === 'lost') { const R = L.R, k = Math.round(100 * L.e.hp / L.e.maxHp); A.finish({ win: false, title: k < 25 ? 'So close!' : 'Not today', scoreText: `${k}% left`, lines: [`${R.name} had ${k}% health left`, { text: 'Remember: ' + R.teach, color: '#ffe08a' }], againText: 'Try again', delay: 0.6 }); }
    else if (O?.phase === 'lost') { const k = Math.max(1, Math.round(100 * O.left)); A.finish({ win: false, title: k < 20 ? 'So close!' : 'The oath holds', scoreText: `${k}% left`, lines: [`${D.ENEMIES[O.boss].name.split(',')[0]} had ${k}% health left`, { text: OATHS[O.tier - 1].rule, color: '#ffe08a' }], againText: 'Swear it again', delay: 0.6 }); }
  });
  G.on('enemyKilled', (k) => { if (O && O.phase === 'fight' && k.enemy === O.e) { O.phase = 'won'; O.wait = 3.4; G.player.invuln = 5; setFire(0); snd('victory'); } });
}

/* ==================================================================== */
export function init(game) {
  G = game; T = G.THREE; A = G.activities; E = G.enemies; D = G.data; if (!A || !E) return null;
  for (const k of ['v', 'w', 'd']) _a[k] = new T.Vector3(); _a.up = new T.Vector3(0, 1, 0);
  makeProps(); initRivals(G); wireBoons(); nightEvents(); ladderEvents();
  const S = G.skills; if (S) for (const [k, f] of [['dmgMult', 'dmg'], ['defMult', 'def'], ['speedMult', 'spd']]) { const old = S[k]; S[k] = () => old() * F[f]; }
  G.on('areaChanged', () => { wrapCollide(); if (pending != null && arena()) { const s = south(pending); G.player.teleport(s.pos, s.yaw); } });
  A.register(ladder); A.register(night); A.register(oath);
  Object.assign(api, { BOONS, OATHS, ELITES, takeBoon, boons: B, _pool: pool }); G.modes = api; return api;
}
