// SwordSlash 27 RPG — sandbox.js [play]: The Training Yard. No goal, no rewards, no danger: any weapon on loan, any creature, and a box of toys.
// Everything is picked on one menu page ('yard', opened with Y in the yard). Loaned weapons are player.setLoan(): they never touch the save.
import { fence } from './versus.js';
let G, T, V3, on = false, spot = null, page = { w: 0 }, _v, _w, notes = [], dps = [], straw = null;
const DEF = { tab: 'c', type: 'sword', weapon: null, wsize: 1, power: 1, statue: false, size: 1, speed: 1, brawl: false, endless: false, bounce: false, harm: false };
let S = { ...DEF };
const MAX = 7, WSIZE = [[0.5, 'Toy'], [1, 'Normal'], [1.7, 'Big'], [2.6, 'Giant']], SIZE = [[0.4, 'Tiny'], [1, 'Normal'], [1.7, 'Big'], [2.6, 'Huge']], SPEED = [[0.1, '10%'], [0.25, '25%'], [0.5, '50%'], [1, 'Normal'], [1.6, 'Fast']];
const list = () => (G.enemies?.list?.() || []).filter((e) => !e.dead);
const snd = (n, o) => G.audio?.play?.(n, o);

/* ---------------- a straw dummy: takes the place of a creature's body, so every hit works as usual */
function dummyModel() {
  if (!straw) {
    const m = (c, r = 0.95) => new T.MeshStandardMaterial({ color: c, roughness: r }); straw = { straw: m(0xd0b060), cloth: m(0x7a3a2c), wood: m(0x5a4028) };
    straw.parts = [[new T.CylinderGeometry(0.035, 0.05, 1.7, 8), 'wood', [0, 0.85, 0]], [new T.CylinderGeometry(0.03, 0.03, 1.15, 8), 'wood', [0, 1.28, 0], Math.PI / 2], [new T.CylinderGeometry(0.21, 0.17, 0.62, 14), 'straw', [0, 1.08, 0]], [new T.CylinderGeometry(0.222, 0.215, 0.16, 14), 'cloth', [0, 1.18, 0]], [new T.CylinderGeometry(0.2, 0.2, 0.07, 14), 'cloth', [0, 0.82, 0]], [new T.SphereGeometry(0.14, 14, 10), 'straw', [0, 1.62, 0]], [new T.ConeGeometry(0.2, 0.16, 14), 'cloth', [0, 1.77, 0]], [new T.CylinderGeometry(0.075, 0.06, 0.26, 10), 'straw', [0.44, 1.28, 0], Math.PI / 2], [new T.CylinderGeometry(0.06, 0.075, 0.26, 10), 'straw', [-0.44, 1.28, 0], Math.PI / 2], [new T.CylinderGeometry(0.26, 0.3, 0.1, 14), 'wood', [0, 0.05, 0]]];
  }
  const root = new T.Group(), body = new T.Group(); root.add(body); for (const [g, k, p, rz] of straw.parts) { const x = new T.Mesh(g, straw[k]); x.position.set(...p); if (rz) x.rotation.z = rz; x.castShadow = false; body.add(x); }
  let wob = 0, wv = 0, gone = 0; const caps = [{ a: new V3(), b: new V3(), r: 0.21, part: 'body' }, { a: new V3(), b: new V3(), r: 0.14, part: 'head' }], L = [[0, 0.75, 0], [0, 1.35, 0], [0, 1.62, 0], [0, 1.64, 0]];
  return { root, height: 1.85, radius: 0.32, setAnim(n) { if (n === 'hit') wv += 3.2; if (n === 'die') gone = 0.01; }, flash() {}, update(dt) { wv += (-90 * wob - 5 * wv) * dt; wob += wv * dt; body.rotation.x = -wob * 0.35; if (gone) { gone += dt; body.rotation.x = -Math.min(1.5, gone * 3); } },
    capsules() { root.updateMatrixWorld(true); for (let i = 0; i < 2; i++) { caps[i].a.set(...L[i * 2]).applyMatrix4(body.matrixWorld); caps[i].b.set(...L[i * 2 + 1]).applyMatrix4(body.matrixWorld); } return caps; }, dispose() {} };
}
/** bigger or smaller creature: body, reach and the places that can be hit */
function resize(e, k) {
  if (k === 1) return; e.root.scale.multiplyScalar(k); e.radius *= k; e.height *= k; e.def.reach = (e.def.reach || 1.5) * k; if (e.def.body) e.def.body *= k; e.def.speed *= k > 1 ? 0.85 : 1.15; e.maxHp = e.hp = Math.round(e.hp * k);
  const base = e.capsules, r0 = new Map(); e.capsules = () => { const l = base(); for (const c of l) { let r = r0.get(c); if (r === undefined) r0.set(c, r = c.r); c.r = r * k; } return l; };
}
function add(type) {
  const n = list(); if (n.length >= MAX) { note('Seven at most: clear some first'); snd('error'); return; }
  const dummy = type === 'dummy', h = G.input.head, y = yaw(); let x = 0, z = 0;
  for (let i = 0; i < 14; i++) { const a = y + (Math.random() - 0.5) * (0.3 + i * 0.22), d = (dummy ? 2 : 3.4) + (i % 4) * 0.8 + (S.size > 1 ? 1 : 0); x = h.pos.x - Math.sin(a) * d; z = h.pos.z - Math.cos(a) * d; if (Math.hypot(x - spot.x, z - spot.z) < 14 && n.every((e) => Math.hypot(e.pos.x - x, e.pos.z - z) > e.radius + 0.9 * Math.max(1, S.size))) break; }
  const e = G.enemies.spawn(dummy ? 'mossling' : type, _v.set(x, 0, z)); if (!e) return;
  e.def = { ...e.def, aggro: 60 }; e.noReward = true; e.yaw = Math.atan2(h.pos.x - x, h.pos.z - z);
  if (dummy) { const p = e.root.position.clone(); e.root.removeFromParent(); e.model = dummyModel(); e.root = e.model.root; e.root.position.copy(p); e.pos = e.root.position; e.capsules = () => e.model.capsules(); e.radius = 0.32; e.height = 1.85; e.dummy = true; e.frozen = false; e.def.speed = 0; e.def.blocks = 0; e.def.name = 'Straw dummy'; e.maxHp = e.hp = 5000; G.scene.add(e.root); }
  resize(e, S.size); e.statue = S.statue && !dummy;
  if (e.isBoss) { e.engaged = true; e.state = 'chase'; e.cool = 2; }
  if (e.statue) { try { e.model.setAnim?.('idle', 0); e.model.update?.(0.2); } catch (_) { /* pose is optional */ } }
  G.enemies.stagger?.(e.id, 0.01); G.combat?.sparks?.(_v.set(x, G.world.heightAt(x, z) + 0.8, z), 26, 0xffd070, 3); snd('portal', { pos: _v, vol: 0.4, pitch: 1.4 });
}
const yaw = () => { _w.set(0, 0, -1).applyQuaternion(G.input.head.quat); return Math.atan2(-_w.x, -_w.z); };
function lend() {
  const d = S.weapon && G.data.ITEMS[S.weapon], own = G.economy?.equipped?.('weapon'); const src = d || (own && G.data.ITEMS[own.id]); if (!src) return;
  if (!d && S.wsize === 1 && S.power === 1) { G.player.setLoan(null); return; }
  G.player.setLoan({ weapon: { id: src.id, upg: d ? 0 : own.upg || 0, scale: S.wsize, dmg: Math.round((d ? src.dmg : src.dmg * G.data.upgradeMult(own.upg || 0)) * S.power) } });
}
function rules() { if (!on) return; G.slowmo = S.speed; if (G.enemies) G.enemies.brawl = S.brawl; G.player.noDamage = !S.harm; }
function clearAll() { for (const e of list()) G.combat?.sparks?.(_v.set(e.pos.x, e.pos.y + 0.8, e.pos.z), 14, 0xffd070, 3); G.enemies?.clear?.(); snd('close'); }
function note(t) { notes = [t]; bT = 0; }

/* ---------------- the page */
function screen(P) {
  const C = G.ui.kit.C, W = G.data.WEAPON_TYPES, re = () => { P.dirty = true; }, set = (k, v, f) => () => { S[k] = v; f?.(); rules(); snd('click'); re(); };
  P.panelBg('Training Yard', { titleW: 330 }); P.tabs([{ id: 'c', label: 'Creatures' }, { id: 'w', label: 'Weapons' }, { id: 't', label: 'Toys' }], S.tab, (id) => { S.tab = id; re(); }, 390, 18, 60);
  const row = (label, arr, key, y, f, x0 = 260, w = 212) => { P.text(label, 40, y + 34, { size: 30, color: C.dim }); arr.forEach(([v, n], i) => P.btn(key + i, x0 + i * (w + 12), y, w, 68, n, set(key, v, f), { active: S[key] === v, size: 28 })); };
  if (S.tab === 'c') {
    const E = Object.values(G.data.ENEMIES), a = [{ id: 'dummy', name: 'Straw dummy' }, ...E.filter((e) => !e.boss)], b = E.filter((e) => e.boss);
    a.forEach((e, i) => P.btn('add:' + e.id, 34 + (i % 5) * 228, 104 + Math.floor(i / 5) * 74, 218, 66, e.name, () => { add(e.id); re(); }, { size: 26, active: e.id === 'dummy' }));
    const y0 = 104 + Math.ceil(a.length / 5) * 74 + 6; b.forEach((e, i) => P.btn('add:' + e.id, 34 + i * 228, y0, 218, 74, e.name.replace(/^Queen |^Lord /, '').split(/,| of| the/)[0], () => { add(e.id); re(); }, { size: 28, icon: 'skull', iconSize: 30, iconColor: C.red }));
    row('Size', SIZE, 'size', y0 + 96); row('New ones are', [[false, 'Alive'], [true, 'Statues']], 'statue', y0 + 176);
    P.btn('clear', 800, y0 + 176, 356, 68, `Clear all (${list().length})`, () => { clearAll(); re(); }, { danger: true, size: 28 });
  } else if (S.tab === 'w') {
    Object.keys(W).forEach((t, i) => P.btn('ty:' + t, 34 + i * 163, 104, 154, 66, W[t].name, () => { S.type = t; page.w = 0; snd('click'); re(); }, { active: S.type === t, size: 26 }));
    const all = Object.values(G.data.ITEMS).filter((d) => d.kind === 'weapon' && d.type === S.type).sort((a, b) => a.level - b.level), per = 8, pages = Math.ceil(all.length / per); page.w = Math.min(page.w, pages - 1);
    all.slice(page.w * per, page.w * per + per).forEach((d, i) => { const x = 34 + (i % 2) * 572, y = 186 + Math.floor(i / 2) * 82; P.btn('it:' + d.id, x, y, 560, 74, d.name, () => { S.weapon = d.id; lend(); snd('equip'); re(); }, { icon: G.ui.kit.iconFor(d), iconColor: G.ui.kit.rc(d.rarity), active: S.weapon === d.id, size: 30 }); P.text('Lv ' + d.level, x + 540, y + 38, { size: 24, align: 'right', color: C.dim }); });
    P.scrollArrows('wp', 34, 524, page.w, pages, (p) => { page.w = p; re(); }); P.btn('own', 700, 520, 456, 64, 'Back to my own weapon', () => { S.weapon = null; S.wsize = S.power = 1; lend(); snd('equip'); re(); }, { size: 28 });
    row('Size', WSIZE, 'wsize', 606, lend); row('Strength', [[1, 'x 1'], [3, 'x 3'], [10, 'x 10'], [100, 'x 100']], 'power', 690, lend);
  } else {
    row('Time', SPEED, 'speed', 112, null, 170, 186);
    const T2 = [['brawl', 'Fight each other', 'The creatures go for one another. You just watch.', 'swords'], ['endless', 'Endless health', 'Nothing falls: practise as long as you like.', 'heart'], ['bounce', 'Home run', 'Whatever you hit flies.', 'star'], ['harm', 'Real danger', 'Their hits count. Falling only sets you back on your feet.', 'skull']];
    T2.forEach(([k, n, d, ic], i) => { const x = 34 + (i % 2) * 572, y = 206 + Math.floor(i / 2) * 156, hov = P.region('tg:' + k, x, y, 560, 142, set(k, !S[k])); P.rect(x, y, 560, 142, 18, S[k] ? '#4a3d22' : hov ? C.cardHi : C.card, S[k] ? C.gold : 'rgba(255,255,255,0.14)', 4); G.ui.kit.drawIcon(P.ctx, ic, x + 62, y + 70, 72, S[k] ? C.gold : C.dim); P.text(n, x + 120, y + 42, { size: 34, weight: 800, color: S[k] ? C.gold : C.text }); P.text(d, x + 120, y + 92, { size: 24, color: C.dim, maxW: 425 }); P.text(S[k] ? 'ON' : 'off', x + 536, y + 42, { size: 30, align: 'right', weight: 900, color: S[k] ? C.green : C.faint }); });
    P.btn('stat', 34, 534, 560, 76, 'Turn all into statues', () => { for (const e of list()) if (!e.dummy) e.statue = true; snd('block'); re(); }, { size: 30 }); P.btn('wake', 606, 534, 560, 76, 'Wake them up', () => { for (const e of list()) if (e.statue) { e.statue = false; e.frozen = false; } snd('growl'); re(); }, { size: 30 });
    P.btn('heal', 34, 624, 560, 76, 'Heal everyone', () => { for (const e of list()) { e.hp = e.maxHp; e.phase = 1; } G.player.hp = G.player.maxHp; snd('respawn'); re(); }, { size: 30 }); P.btn('clear', 606, 624, 560, 76, `Clear all (${list().length})`, () => { clearAll(); re(); }, { danger: true, size: 30 });
    P.btn('reset', 34, 714, 560, 62, 'Everything back to normal', () => { const t = S.tab; S = { ...DEF, tab: t }; lend(); rules(); snd('click'); re(); }, { size: 26 }); P.btn('home', 606, 714, 560, 62, 'Back to town', () => { G.ui.close(); G.activities.stop('quit'); G.activities.leave(); }, { size: 26 });
  }
}

/* ---------------- running */
let bT = 0, hit = { last: 0, best: 0 };
async function start() {
  S = { ...DEF }; notes = []; dps.length = 0; hit = { last: 0, best: 0 };
  const a = await G.activities.enter('floor1'); if (!a) return false; spot = a.pos;
  on = true; rules(); G.player.teleport(_v.set(a.pos.x, 0, a.pos.z + 5), 0);
  add('dummy'); G.ui?.banner?.('Training Yard', { sub: 'Press ' + (hand() === 'left' ? 'Y' : 'B') + ' for weapons, creatures and toys', ms: 5000, color: '#5fb0ff' }); bT = 0; return true;
}
const hand = () => (G.state?.settings?.dominant === 'left' ? 'right' : 'left');
function update(dt) {
  if (!on) return; const I = G.input[hand()];
  if (I.connected && I.pressed.b) { if (G.ui.isOpen()) G.ui.close(); else G.ui.open('yard'); }
  fence(G, spot, 16.3);
  for (const e of G.enemies.list()) { e.noReward = true; if (!e.dead) { e.frozen = !!e.statue; if (S.endless && e.hp < e.maxHp * 0.5) e.hp = e.maxHp; if (e.dummy) { e.state = 'recover'; e.t = 1; e.kbX = e.kbZ = 0; e.poiseT = 1e9; if (G.time - e.lastHitT > 4) e.hp = e.maxHp; } } }
  bT -= dt; if (bT <= 0) { bT = 0.4; let sum = 0; for (let i = dps.length; i--;) { if (G.time - dps[i][0] > 4) dps.splice(i, 1); else sum += dps[i][1]; } G.ui?.board?.('yard', { title: 'Training Yard', color: '#5fb0ff', big: hit.last ? String(hit.last) : 'Free play', lines: [...notes, hit.last ? `Best hit ${hit.best}  ·  ${Math.round(sum / 4)} a second` : 'No rewards, no danger', `${hand() === 'left' ? 'Y' : 'B'}: weapons, creatures, toys`] }); }
}
function stop() { on = false; G.slowmo = 1; if (G.enemies) { G.enemies.brawl = false; G.enemies.clear(); } G.player.noDamage = false; if (G.ui?.screen === 'yard') G.ui.close(); G.ui?.board?.('yard', null); }

export function init(g) {
  G = g; T = g.THREE; V3 = T.Vector3; _v = new V3(); _w = new V3(); if (!g.activities) return {};
  g.ui?.addScreen?.('yard', screen);
  g.activities.register({ id: 'yard', group: 'sandbox', name: 'The Training Yard', icon: 'dice', players: 'solo', desc: 'Free play: borrow any weapon, call any creature or boss, slow down time, make them fight each other. No rewards, no danger.', deathSecs: 1.5, respawn: () => (on ? { pos: _v.set(spot.x, 0, spot.z + 8).clone(), yaw: 0 } : null), start, update, stop });
  g.on('enemyHit', (d) => {
    if (!on) return; const e = G.enemies.list().find((x) => x.id === d.id); if (!e) return;
    const near = Math.hypot(e.pos.x - G.input.head.pos.x, e.pos.z - G.input.head.pos.z) < 5 + S.wsize * 2; if (!near || S.brawl) return;
    hit.last = Math.round(d.damage); hit.best = Math.max(hit.best, hit.last); dps.push([G.time, d.damage]); if (dps.length > 80) dps.shift(); notes = [];
    if (S.bounce && !e.dummy) { _v.subVectors(e.pos, G.input.head.pos).setY(0).normalize(); e.kbX = _v.x * 26; e.kbZ = _v.z * 26; snd('thud', { pos: e.pos, pitch: 0.7 }); G.combat?.sparks?.(_w.set(e.pos.x, e.pos.y + 1, e.pos.z), 24, 0xffe060, 5); }
  });
  return { get on() { return on; }, get S() { return S; }, add, set(k, v) { S[k] = v; if (['weapon', 'wsize', 'power'].includes(k)) lend(); rules(); }, clear: clearAll };
}
