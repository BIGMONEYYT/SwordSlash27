// SwordSlash 27 RPG — trials.js [play]: eight short skill trials, one for the feel of every weapon (two for the katana). Alone, 45-75 seconds, bronze / silver / gold.
// Everything you hit is made once per visit (pools), nothing is built while you play. Loaned weapons only (player.setLoan), no damage, no skills.
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';
import { fence, loanItem } from './versus.js';
let G, T, V3, C, root = null, cur = null, run = null;
let _a, _b, _c, _d, _n, _q, _at, tv;   // tv = velocity of the blade tip
const pool = {}, live = [], bits = [], pops = [];
const rnd = (a, b) => a + Math.random() * (b - a), clamp = (x, a, b) => Math.min(b, Math.max(a, x)), pick = (l) => l[Math.floor(Math.random() * l.length)];
const snd = (n, o) => G.audio?.play?.(n, o);
const buzz = (k, ms) => { G.input.haptic(G.combat.mainHand, k, ms); if (G.combat.gripped) G.input.haptic(G.combat.offHand, k * 0.9, ms); };

/* ===================================================== things to hit */
const paint = (g, hex, f) => { const c = new T.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const k = f ? f(g.attributes.position, i) : 1; a[i * 3] = c.r * k; a[i * 3 + 1] = c.g * k; a[i * 3 + 2] = c.b * k; } g.setAttribute('color', new T.BufferAttribute(a, 3)); return g; };
const merge = (l) => { const o = BGU.mergeGeometries(l.map((g) => (g.index ? g.toNonIndexed() : g))); for (const g of l) g.dispose(); return o; };
const FRUIT = { apple: { r: 0.085, skin: 0xb81f1c, flesh: 0xf6e8c0, juice: 0xffe0a0 }, melon: { r: 0.15, skin: 0x2f6b2a, flesh: 0xe8453c, juice: 0xff5040 }, plum: { r: 0.065, skin: 0x5a2a80, flesh: 0xe0a030, juice: 0xc060ff }, gold: { r: 0.075, skin: 0xffc030, flesh: 0xfff4c0, juice: 0xffd060 } };
let mats = null, geos = null;
function makeKit() {
  if (mats) return;
  mats = { solid: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0 }), glow: new T.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, side: T.DoubleSide }) };
  geos = {};
  for (const [k, f] of Object.entries(FRUIT)) {
    const stripe = k === 'melon' ? (p, i) => (Math.sin(Math.atan2(p.getX(i), p.getZ(i)) * 9) > 0 ? 1 : 0.6) : (p, i) => 0.8 + 0.25 * (p.getY(i) / f.r);
    const stem = paint(new T.CylinderGeometry(0.006, 0.008, 0.05, 5).translate(0, f.r + 0.015, 0), 0x4a3018), leaf = paint(new T.SphereGeometry(0.022, 6, 4).scale(1.6, 0.25, 0.8).translate(0.03, f.r + 0.02, 0), 0x3f8a30);
    geos[k] = merge([paint(new T.SphereGeometry(f.r, 18, 12), f.skin, stripe), stem, leaf]);
    geos[k + 'Half'] = merge([paint(new T.SphereGeometry(f.r, 18, 7, 0, Math.PI * 2, 0, Math.PI / 2), f.skin, stripe), paint(new T.CircleGeometry(f.r * 0.93, 18).rotateX(Math.PI / 2), f.flesh), paint(new T.RingGeometry(f.r * 0.9, f.r, 18).rotateX(Math.PI / 2), 0xf4f0d8)]);
  }
  { const l = [paint(new T.IcosahedronGeometry(0.09, 1), 0x1a1420)]; const d = new T.IcosahedronGeometry(1, 0).attributes.position; const seen = new Set(); for (let i = 0; i < d.count; i++) { _a.fromBufferAttribute(d, i).normalize(); const k = _a.toArray().map((x) => x.toFixed(1)).join(); if (seen.has(k)) continue; seen.add(k); l.push(paint(new T.ConeGeometry(0.02, 0.07, 5).translate(0, 0.115, 0).applyQuaternion(_q.setFromUnitVectors(_b.set(0, 1, 0), _a)), 0xc02848)); } geos.thorn = merge(l); }
  { const pts = [[0, 0], [0.062, 0], [0.095, 0.05], [0.1, 0.1], [0.075, 0.16], [0.045, 0.19], [0.05, 0.215], [0.06, 0.225], [0.05, 0.225], [0.036, 0.19]].map((p) => new T.Vector2(p[0], p[1])); geos.pot = paint(new T.LatheGeometry(pts, 16), 0xb8623a, (p, i) => (p.getY(i) > 0.085 && p.getY(i) < 0.12 ? 1.9 : 0.85 + p.getY(i))); }
  geos.shard = paint(new T.TetrahedronGeometry(0.03), 0xb8623a); geos.chip = paint(new T.BoxGeometry(0.05, 0.012, 0.018), 0xd8b070);
  geos.post = paint(new T.CylinderGeometry(0.03, 0.04, 1, 8).translate(0, -0.5, 0), 0x6a4a2c);
  { // a target: painted disc in an iron hoop, facing +Z
    const l = [paint(new T.TorusGeometry(0.115, 0.012, 8, 28), 0x4a4038)]; for (const [r0, r1, c] of [[0, 0.036, 0xffc83a], [0.036, 0.072, 0xc83028], [0.072, 0.11, 0xf0e8d8]]) l.push(paint(new T.RingGeometry(r0, r1, 24, 1), c)); for (const g of l.slice(1)) g.translate(0, 0, 0.002); l.push(paint(new T.CircleGeometry(0.11, 24).rotateY(Math.PI).translate(0, 0, -0.002), 0xb09a78)); geos.target = merge(l); }
  { const l = [paint(new T.TorusGeometry(0.13, 0.016, 8, 28), 0xd8a840)]; geos.hoop = merge(l); }
  { const l = [paint(new T.BoxGeometry(0.022, 0.86, 0.075).translate(0, 0.12, 0), 0x9adcff), paint(new T.PlaneGeometry(0.26, 1.15).translate(0, 0.1, 0), 0x12344a), paint(new T.PlaneGeometry(0.26, 1.15).rotateY(Math.PI / 2).translate(0, 0.1, 0), 0x12344a), paint(new T.ConeGeometry(0.03, 0.12, 4).translate(0, 0.61, 0), 0xc0f0ff), paint(new T.BoxGeometry(0.03, 0.03, 0.2).translate(0, -0.32, 0), 0x3a80c0), paint(new T.CylinderGeometry(0.014, 0.014, 0.2, 6).translate(0, -0.43, 0), 0x3a80c0)]; geos.ghost = merge(l); }
  { const l = [paint(new T.CylinderGeometry(0.095, 0.1, 0.34, 14).translate(0, 0.17, 0), 0x6a4a30, (p, i) => 0.75 + 0.35 * Math.abs(Math.sin(p.getX(i) * 90))), paint(new T.CircleGeometry(0.092, 14).rotateX(-Math.PI / 2).translate(0, 0.342, 0), 0xe0bc84)]; geos.log = merge(l);
    const h = [paint(new T.CylinderGeometry(0.095, 0.1, 0.34, 8, 1, false, 0, Math.PI).translate(0, 0.17, 0), 0x6a4a30), paint(new T.PlaneGeometry(0.19, 0.34).rotateY(-Math.PI / 2).translate(0, 0.17, 0), 0xe8c890)]; geos.logHalf = merge(h);
    geos.block = merge([paint(new T.CylinderGeometry(0.21, 0.24, 1, 16).translate(0, -0.5, 0), 0x5a4028, (p, i) => 0.8 + 0.3 * Math.abs(Math.sin(i * 2.3))), paint(new T.CircleGeometry(0.205, 16).rotateX(-Math.PI / 2).translate(0, 0.002, 0), 0xa88050)]); }
  { const l = [paint(new T.IcosahedronGeometry(0.036, 1), 0xffffff), paint(new T.IcosahedronGeometry(0.062, 1), 0x4ae0b0), paint(new T.IcosahedronGeometry(0.095, 1), 0x1a5040)]; geos.wisp = merge(l); }
  geos.beat = paint(new T.RingGeometry(0.93, 1, 40).rotateX(-Math.PI / 2), 0xffc050);
  geos.line = paint(new T.BoxGeometry(0.3, 0.012, 0.012), 0xffb030);
}
/** straw roll in two parts that meet along a slanted plane: y = h + x * k */
const ROLL_R = 0.075, ROLL_H = 1.0;
function rollGeo() { return paint(new T.CylinderGeometry(ROLL_R, ROLL_R, 1, 16, 1).toNonIndexed(), 0xd8c078, (p, i) => 0.82 + 0.2 * Math.abs(Math.sin(i * 1.7))); }
function shapeRoll(g, h, k, top) { const p = g.attributes.position, s = g.userData.src || (g.userData.src = p.array.slice()); for (let i = 0; i < p.count; i++) { const up = s[i * 3 + 1] > 0, cut = h + clamp(s[i * 3] * k, -0.4, 0.4); p.setY(i, top ? (up ? ROLL_H : cut) : up ? cut : 0); } p.needsUpdate = true; g.computeVertexNormals(); }

const WORDS = { 1: ['+1', '#ffffff'], 2: ['+2', '#ffe9a8'], 3: ['+3', '#ffc93c'], 5: ['+5', '#ffc93c'], perfect: ['Perfect!', '#ffc93c'], great: ['Great', '#8fe8a0'], good: ['Good', '#ffffff'], late: ['Too soft', '#b3a9c0'], miss: ['Miss', '#ff7a6a'], x2: ['Double!', '#8fd0ff'], x3: ['Triple!', '#c79aff'], x4: ['Fourfold!', '#ffb050'], sweep: ['Clean sweep!', '#ffc93c'], all: ['All three!', '#ffc93c'] };
function makeWords() {
  if (pops.length) return; const tex = {};
  for (const [k, [s, col]] of Object.entries(WORDS)) { const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'); x.font = '900 46px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 8; x.strokeStyle = 'rgba(20,12,8,0.85)'; x.strokeText(s, 128, 33); x.fillStyle = col; x.fillText(s, 128, 33); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; tex[k] = t; }
  for (let i = 0; i < 7; i++) { const m = new T.Mesh(new T.PlaneGeometry(0.52, 0.13), new T.MeshBasicMaterial({ map: tex[1], transparent: true, depthWrite: false, toneMapped: false, fog: false })); m.visible = false; m.renderOrder = 16; pops.push({ m, t: 1, tex }); }
}
function pop(key, p, dy = 0.12) { const w = pops.reduce((a, b) => (b.t > a.t ? b : a)); w.t = 0; w.m.material.map = w.tex[key]; w.m.position.copy(p); w.m.position.y += dy; w.m.visible = true; w.m.lookAt(G.input.head.pos); }
/** a mesh from the pool (at most `max` of a kind) */
function get(kind, mat = 'solid', max = 14) { const l = pool[kind] || (pool[kind] = []); let m = l.find((x) => !x.visible); if (!m) { if (l.length >= max) return null; m = new T.Mesh(kind === 'rollA' || kind === 'rollB' ? rollGeo() : geos[kind], mats[mat]); m.visible = false; m.frustumCulled = false; root.add(m); l.push(m); } m.scale.setScalar(1); m.quaternion.identity(); m.visible = true; return m; }
function stock(kind, n, mat) { const l = []; for (let i = 0; i < n; i++) l.push(get(kind, mat, n)); for (const m of l) if (m) m.visible = false; }
/** a loose piece that flies off and disappears */
function bit(kind, p, v, spin = 8, life = 1.6, max = 26) { const m = get(kind, 'solid', max); if (!m) return null; m.position.copy(p); const b = m.userData.bit || (m.userData.bit = { m, v: new V3(), ax: new V3(), s: 0, t: 0 }); b.v.copy(v); b.ax.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(); b.s = spin; b.t = life; b.d = life; bits.push(b); return m; }
const add = (o) => { live.push(o); return o; };
function drop(o) { o.m.visible = false; if (o.extra) o.extra.visible = false; const i = live.indexOf(o); if (i >= 0) live.splice(i, 1); }

/* ---------------- the blade */
/** did the swept blade come within r of the point p? (contact in _at) */
function blade(p, r) {
  let best = 9; for (let s = 1; s <= 4; s++) { const k = s / 4; _a.lerpVectors(C.prevBase, C.base, k); _b.lerpVectors(C.prevTip, C.tip, k); const d = C.segSegDist(_a, _b, p, p, _c, _d); if (d < best) { best = d; _at.copy(_c); } } return best < r;
}
/** where did the tip go through the plane (point p, normal n)? distance from p, or -1 */
function pierce(p, n) { const d0 = _a.subVectors(C.prevTip, p).dot(n), d1 = _b.subVectors(C.tip, p).dot(n); if (!(d0 > 0 && d1 <= 0) && !(d0 < 0 && d1 >= 0)) return -1; _at.lerpVectors(C.prevTip, C.tip, d0 / (d0 - d1)); return _at.distanceTo(p); }

/* ---------------- score */
function good(n, p, word) {
  run.streak++; run.top = Math.max(run.top, run.streak); run.hits++; const m = run.def.chain ? 1 + Math.min(3, Math.floor(run.streak / run.def.chain)) : 1; run.score += n * m;
  if (run.def.chain && m > 1 && run.streak % run.def.chain === 0 && run.streak <= run.def.chain * 3) { pop('x' + m, p, 0.28); snd('coin', { vol: 0.5 }); }
  if (word) pop(word, p);
}
function bad(p, cost = 0, word = 'miss') { if (run.streak >= 5) snd('close', { vol: 0.5 }); run.streak = 0; run.miss++; run.score = Math.max(0, run.score - cost); if (p) pop(word, p); }
const at = (x, y, z, o) => o.set(run.o.x + x, run.o.y + y * run.tall, run.o.z + z);   // x right, z- = forward, y as a share of 1.65 m

/* ===================================================== the trials */
const TRIALS = [
  { id: 'orchard', name: 'Orchard Cut', w: 'katana', secs: 60, floor: 'floor1', chain: 8, medals: [50, 100, 165], how: 'Cut the fruit out of the air. Leave the black thorn balls alone.', say: 'Long, quick cuts. Golden pears count five.',
    setup() { for (const k in FRUIT) { stock(k, 6); stock(k + 'Half', 8); } stock('thorn', 4); run.next = 0.2; },
    step(dt, t) {
      run.next -= dt; const k = t / 60, last = t > 50;
      if (run.next <= 0 && t < 58.2) {
        const n = last ? 2 : k < 0.2 ? 1 : Math.random() < 0.25 + k * 0.4 ? (k > 0.55 && Math.random() < 0.35 ? 3 : 2) : 1, side = Math.random() < 0.5 ? -1 : 1;
        for (let i = 0; i < n; i++) { const thorn = !last && t > 8 && Math.random() < 0.13 + k * 0.08, kind = thorn ? 'thorn' : last && Math.random() < 0.35 ? 'gold' : pick(['apple', 'apple', 'melon', 'plum', t > 15 && Math.random() < 0.3 ? 'gold' : 'apple']); this.toss(kind, side * (i % 2 ? -1 : 1), i * 0.12); }
        run.next = last ? 0.55 : rnd(1.15, 1.5) - k * 0.45;
      }
      for (let i = live.length; i--;) { const o = live[i]; if (o.wait > 0) { o.wait -= dt; if (o.wait <= 0) { o.m.visible = true; snd('whoosh', { pos: o.m.position, vol: 0.35, pitch: 0.7 }); } continue; }
        o.v.y -= 6.5 * dt; o.m.position.addScaledVector(o.v, dt); o.m.rotation.x += dt * 4; o.m.rotation.z += dt * 2.5; const p = o.m.position;
        if (C.speed > 2.2 && blade(p, o.r + 0.02)) {
          if (o.kind === 'thorn') { bad(p, 5); C.sparks(p, 26, 0xd040ff, 4); snd('error'); buzz(1, 160); }
          else { const f = FRUIT[o.kind]; this.cut(o); good(o.kind === 'gold' ? 5 : o.kind === 'plum' ? 2 : 1, p, o.kind === 'gold' ? 5 : o.kind === 'plum' ? 2 : null); C.sparks(p, 16, f.juice, 2.6); snd('hit', { pos: p, vol: 0.55, pitch: 1.3 + Math.min(12, run.streak) * 0.05 }); snd('whoosh', { pos: p, vol: 0.5, pitch: 1.6 }); buzz(0.55, 35); }
          drop(o);
        } else if (p.y < run.o.y - 0.1 || (p.z > run.o.z + 1.4)) { if (o.kind !== 'thorn') bad(null); drop(o); }
      }
    },
    toss(kind, side, wait) { const m = get(kind, 'solid', 6); if (!m) return; const o = add({ m, kind, r: kind === 'thorn' ? 0.1 : FRUIT[kind].r, v: new V3(), wait }); at(side * rnd(1.6, 2.6), 0.5, -4.6, m.position); at(-side * rnd(-0.1, 0.5), rnd(0.75, 1.3), -0.72, _a); const t = rnd(1.05, 1.3); o.v.subVectors(_a, m.position).divideScalar(t); o.v.y += 0.5 * 6.5 * t; if (wait > 0) m.visible = false; else snd('whoosh', { pos: m.position, vol: 0.35, pitch: 0.7 }); },
    cut(o) { _n.crossVectors(_d.subVectors(C.tip, C.base), tv); if (_n.lengthSq() < 1e-6) _n.set(0, 1, 0); _n.normalize(); for (const s of [1, -1]) { _c.copy(o.v).multiplyScalar(0.35).addScaledVector(_n, s * 1.3).addScaledVector(tv, 0.12); const h = bit(o.kind + 'Half', o.m.position, _c, 5); if (h) h.quaternion.setFromUnitVectors(_b.set(0, 1, 0), _a.copy(_n).multiplyScalar(s)); } } },

  { id: 'storm', name: 'Parry Storm', w: 'sword', secs: 60, floor: 'floor5', chain: 10, medals: [45, 100, 160], how: 'Ghost blades fly at you. Knock every one of them aside.', say: 'Meet them with a short, firm swing: it counts double.',
    setup() { stock('ghost', 9, 'glow'); run.next = 0.3; run.n = 0; },
    step(dt, t) {
      run.next -= dt; const k = t / 60;
      if (run.next <= 0 && t < 57.5) { const m = get('ghost', 'glow', 9); if (m) { const a = rnd(-0.85, 0.85), o = add({ m, t: 0.75 - k * 0.2, v: new V3(), hot: false, roll: pick([0, Math.PI / 2, 0.8, -0.8]) + rnd(-0.2, 0.2), a }); at(Math.sin(a) * 6.5, rnd(1.0, 1.9), -Math.cos(a) * 6.5, m.position); o.sp = 5 + k * 3.6; m.scale.setScalar(0.01); snd('tell', { pos: m.position, vol: 0.4, pitch: 1.6 }); } run.n++; run.next = run.n % 9 === 0 ? 1.5 : run.n % 3 === 0 && k > 0.3 ? 0.34 : rnd(1.1, 1.3) - k * 0.55; }
      for (let i = live.length; i--;) { const o = live[i], p = o.m.position; o.t -= dt;
        if (!o.v.lengthSq()) { o.m.scale.setScalar(clamp(1.1 - o.t * 1.6, 0.05, 1)); o.m.rotation.set(0, -o.a, o.roll + o.t * 3, 'YXZ'); if (o.t <= 0) { _a.copy(G.input.head.pos); _a.y -= rnd(0.05, 0.55) * run.tall; _a.x += rnd(-0.18, 0.18); o.v.subVectors(_a, p).setLength(o.sp); o.m.scale.setScalar(1); snd('whoosh', { pos: p, vol: 0.7, pitch: 1.2 }); } continue; }
        p.addScaledVector(o.v, dt); o.m.rotation.z = o.roll; o.m.updateMatrixWorld(); _n.set(0, -0.35, 0).applyMatrix4(o.m.matrixWorld); _at.set(0, 0.6, 0).applyMatrix4(o.m.matrixWorld);
        const h = G.input.head.pos, dz = o.v.dot(_a.subVectors(h, p)); let hit = 9; for (let s = 1; s <= 3; s++) { _a.lerpVectors(C.prevGuard || C.prevBase, C.guardBase, s / 3); _b.lerpVectors(C.prevTip, C.tip, s / 3); hit = Math.min(hit, C.segSegDist(_a, _b, _n, _at, _c, _d)); }
        if (hit < 0.11) { const firm = C.speed > 1.8; _at.copy(_c); good(firm ? 2 : 1, _at, firm ? (run.streak % 4 === 3 ? 'great' : null) : 'good'); C.sparks(_at, firm ? 30 : 14, 0xbfe4ff, firm ? 5 : 3); C.flashBlade(0xcfe8ff, 0.2); snd(firm ? 'parry' : 'clang', { pos: _at, vol: 0.8, pitch: 0.95 + Math.min(10, run.streak) * 0.02 }); buzz(firm ? 0.9 : 0.5, 50); drop(o); }
        else if (dz < 0) { if (_a.subVectors(p, h).setY(0).length() < 0.45) { bad(_b.copy(h).addScaledVector(o.v, -0.12), 3); snd('hurt', { vol: 0.6 }); G.input.haptic('left', 0.8, 120); G.input.haptic('right', 0.8, 120); } drop(o); }
      }
    } },

  { id: 'needle', name: "Needle's Eye", w: 'rapier', secs: 60, floor: 'floor3', medals: [30, 58, 85], how: 'Thrust the point through the middle of the targets.', say: 'Straight in, straight out. Slashing only knocks them away.',
    setup() { stock('target', 5); run.next = 0; },
    step(dt, t) {
      run.next -= dt; const k = t / 60, max = k < 0.3 ? 1 : k < 0.7 ? 2 : 3;
      if (!live.length) run.next = Math.min(run.next, 0.22); if (run.next <= 0 && live.length < max && t < 58.5) { const m = get('target', 'solid', 5); if (m) { const o = add({ m, t: 2.9 - k * 0.8, d: 2.9 - k * 0.8, mv: k > 0.45 && Math.random() < 0.6 ? rnd(0.12, 0.3) : 0, ph: rnd(0, 6), c: new V3(), n: new V3() }); let ok = false; for (let i = 0; i < 12 && !ok; i++) { at(rnd(-0.55, 0.55), rnd(0.8, 1.55), -rnd(1.0, 1.3), o.c); ok = live.every((x) => x === o || x.c.distanceTo(o.c) > 0.36); } _a.copy(G.input.head.pos); _a.y -= 0.3 * run.tall; o.n.subVectors(_a, o.c).normalize(); m.scale.setScalar(0.01); snd('hover', { pos: o.c, vol: 1, pitch: 0.8 }); } run.next = rnd(0.5, 0.9); }
      for (let i = live.length; i--;) { const o = live[i]; o.t -= dt; const age = o.d - o.t, m = o.m; m.scale.setScalar(Math.min(1, age * 6) * Math.min(1, o.t * 5 + 0.01)); m.position.copy(o.c); if (o.mv) m.position.x += Math.sin(age * 2.6 + o.ph) * o.mv; m.quaternion.setFromUnitVectors(_a.set(0, 0, 1), o.n);
        if (age < 0.22) continue; const d = pierce(m.position, o.n), sp = tv.length();
        if (d >= 0 && d < 0.115) { if (sp > 0.9 && Math.abs(tv.dot(o.n)) / sp > 0.72) { const n = d < 0.036 ? 3 : d < 0.072 ? 2 : 1; good(n, m.position, n === 3 ? 'perfect' : n); C.sparks(m.position, 10 + n * 8, n === 3 ? 0xffd060 : 0xfff0d0, 2 + n * 0.6); snd('hit', { pos: m.position, vol: 0.5, pitch: 1.7 }); if (n === 3) snd('parry', { pos: m.position, vol: 0.5, pitch: 1.5 }); buzz(0.4 + n * 0.18, 30 + n * 12); drop(o); continue; } }
        if (sp > 2.5 && Math.abs(tv.dot(o.n)) / sp < 0.55 && blade(m.position, 0.09)) { bad(m.position); snd('hitWood', { pos: m.position }); buzz(0.3, 60); _c.copy(tv).multiplyScalar(0.4); bit('target', m.position, _c, 9, 1.2, 8); drop(o); continue; }
        if (o.t <= 0) { bad(null); drop(o); } }
    } },

  { id: 'skewer', name: 'Three in a Row', w: 'spear', secs: 60, floor: 'floor2', medals: [55, 100, 150], how: 'Both hands on the spear: one thrust through all three hoops.', say: 'Line up first, then push. All three in one thrust is worth ten.',
    setup() { stock('hoop', 6); run.set = null; run.next = 0; },
    step(dt, t) {
      if (!run.set) { run.next -= dt; if (run.next > 0 || t > 57.5) return; const s = run.set = { p: [], n: new V3(), t: 4.2 - t / 60 * 1.5, got: 0, close: 0, on: false, age: 0, sw: t > 25 ? rnd(0.05, 0.16) : 0 }; at(rnd(-0.7, 0.7), rnd(0.72, 1.35), -1.62, _c); _a.copy(G.input.head.pos); _a.y -= 0.42 * run.tall; s.n.subVectors(_a, _c).normalize(); for (let i = 0; i < 3; i++) { const m = get('hoop', 'solid', 6); if (!m) continue; m.position.copy(_c).addScaledVector(s.n, 0.24 * (1 - i)); s.p.push({ m, c: m.position.clone(), got: false }); m.quaternion.setFromUnitVectors(_b.set(0, 0, 1), s.n); m.scale.setScalar(0.01); } snd('hover', { pos: _c, vol: 1, pitch: 0.7 }); return; }
      const s = run.set; s.t -= dt; s.age += dt; const fwd = -tv.dot(s.n); const ox = Math.sin(s.age * 2.2) * s.sw;
      for (const h of s.p) { h.m.position.copy(h.c); h.m.position.x += ox; if (!h.got) h.m.scale.setScalar(Math.min(1, s.age * 5)); else h.m.rotation.z += dt * 9; const d = h.got ? -1 : pierce(h.m.position, s.n);
        if (d >= 0 && d < 0.125 && fwd > 0.7) { h.got = true; s.on = true; const i = s.got++; if (d < 0.05) s.close++; good([1, 2, 4][i] || 1, h.m.position, null); snd('coin', { pos: h.m.position, vol: 0.8, pitch: 0.9 + i * 0.25 }); C.sparks(h.m.position, 12, 0xffc850, 2.4); buzz(0.45 + i * 0.25, 40); } }
      const end = s.got === 3, stop = s.on && fwd < 0.15; if (end) { good(3 + (s.close === 3 ? 5 : 0), s.p[2].m.position, s.close === 3 ? 'perfect' : 'all'); snd('parry', { pos: _c, vol: 0.7, pitch: 1.3 }); buzz(1, 110); }
      else if (stop && s.got < 3) { run.streak = 0; } else if (s.t <= 0) { if (!s.got) bad(s.p[0]?.m.position); }
      if (end || stop || s.t <= 0) { for (const h of s.p) { h.m.visible = false; if (h.got) { _a.set(rnd(-1, 1), 2, rnd(-1, 0)); bit('hoop', h.m.position, _a, 10, 1, 8); } } run.set = null; run.next = 0.35; }
    } },

  { id: 'crockery', name: 'Crockery Day', w: 'greatsword', secs: 60, floor: 'floor1', medals: [110, 200, 290], how: 'Break the pots. The more in ONE sweep, the more they count.', say: 'Big, flat, two-handed swings. Clear a whole set at once.',
    setup() { stock('pot', 12); stock('post', 9); stock('shard', 40); run.set = null; run.next = 0; run.sw = 0; run.n = 0; },
    step(dt, t) {
      if (!run.set) { run.next -= dt; if (run.next > 0 || t > 57) return; run.n++; const shape = run.n < 3 ? 'row' : pick(['row', 'stairs', 'wave', 'tower', 'wide']), n = shape === 'tower' ? 3 : shape === 'wide' ? 7 : 5, y0 = rnd(0.62, 1.05), dir = Math.random() < 0.5 ? 1 : -1; run.set = { t: 5 - t / 60 * 1.4, n: 0, age: 0 };
        for (let i = 0; i < n; i++) { const u = n > 1 ? i / (n - 1) * 2 - 1 : 0, a = u * (shape === 'wide' ? 1.15 : shape === 'tower' ? 0.45 : 0.75), y = y0 + (shape === 'stairs' ? u * dir * 0.3 : shape === 'wave' ? Math.sin(i * Math.PI / 2) * 0.16 : 0); for (let j = 0; j < (shape === 'tower' ? 3 : 1); j++) { const m = get('pot', 'solid', 12); if (!m) break; const o = add({ m, y: 0, c: new V3() }); at(Math.sin(a) * 1.4, 0, -Math.cos(a) * 1.4, o.c); o.c.y = run.o.y + y * run.tall + j * 0.225; m.position.copy(o.c); m.position.y -= 1; run.set.n++; if (!j) { const p = o.extra = get('post', 'solid', 9); if (p) { p.position.copy(o.c); p.scale.y = o.c.y - run.o.y + 0.2; } } } } snd('thud', { vol: 0.35, pitch: 1.6 }); }
      const s = run.set; s.t -= dt; s.age += dt; const rise = 1 - Math.pow(1 - Math.min(1, s.age / 0.3), 3);
      for (const o of live) { o.m.position.y = o.c.y - 1.1 * (1 - rise); if (o.extra) o.extra.position.y = o.m.position.y; }
      if (C.speed > 2.4) run.sw = 0.16; else run.sw -= dt;
      for (let i = live.length; i--;) { const o = live[i]; if (rise < 0.6 || C.speed < 2.6 || C.limp) break; _d.copy(o.m.position); _d.y += 0.11; const p = _n.copy(_d); if (!blade(p, 0.115)) continue; run.brk = (run.brk || 0) + 1; for (let q = 0; q < 7; q++) { _c.set(rnd(-1, 1), rnd(0.2, 1.6), rnd(-1, 1)).addScaledVector(tv, 0.16); _a.copy(p); _a.x += rnd(-0.06, 0.06); _a.y += rnd(-0.08, 0.08); const b = bit('shard', _a, _c, 14, rnd(0.7, 1.1), 60); if (b) b.scale.setScalar(rnd(0.6, 1.7)); } C.sparks(p, 8, 0xe0a070, 2.6); snd('hitStone', { pos: p, vol: 0.75, pitch: 1.5 + run.brk * 0.1 }); buzz(0.6 + 0.08 * run.brk, 45); run.hits++; if (o.extra) o.extra.visible = false; o.extra = null; drop(o); run.last = (run.last || new V3()).copy(p); }
      if (run.brk && run.sw <= 0) { const n = run.brk; run.brk = 0; run.hits--; const all = n === s.n && n > 2; good(n * (n + 1) / 2 + (all ? 10 : 0), run.last, all ? 'sweep' : n > 3 ? 'great' : null); if (all) { snd('hitHeavy', { vol: 0.8 }); snd('levelup', { vol: 0.5, pitch: 1.2 }); buzz(1, 140); } }
      if (!live.length && !run.brk) { run.set = null; run.next = 0.3; } else if (s.t <= 0) { while (live.length) drop(live[0]); run.streak = 0; run.set = null; run.next = 0.25; }
    } },

  { id: 'line', name: 'The Perfect Line', w: 'katana', secs: 75, floor: 'floor3', medals: [450, 640, 800], how: 'Cut the straw roll exactly along the glowing line.', say: 'Ten rolls. Slow down, line up, then one clean cut.', unit: ' / 1000',
    setup() { for (const k of ['rollA', 'rollB', 'line']) stock(k, k === 'line' ? 1 : 2, k === 'line' ? 'glow' : 'solid'); run.k = 0; run.next = 0; run.r = null; },
    step(dt, t) {
      if (!run.r) { run.next -= dt; if (run.next > 0) return; if (run.k >= 10) { run.done = true; return; } run.k++; const a = get('rollA', 'solid', 2), b = get('rollB', 'solid', 2), l = get('line', 'glow', 1); if (!a || !b || !l) return; const ang = run.k < 3 ? pick([0.6, -0.6]) : rnd(-1.05, 1.05), h = rnd(0.42, 0.7); run.r = { a, b, l, ang, h, t: 5 - run.k * 0.2, age: 0 }; at(0, 0, -1.0, a.position); a.position.y = run.o.y + 0.55 * run.tall; b.position.copy(a.position); shapeRoll(a.geometry, h, Math.tan(ang), true); shapeRoll(b.geometry, h, Math.tan(ang), false); l.position.copy(a.position); l.position.y += h; l.position.z += ROLL_R + 0.012; l.rotation.z = ang; snd('hover', { pos: l.position, vol: 1 }); return; }
      const r = run.r; r.t -= dt; r.age += dt; const pr = Math.min(1, r.age * 5); r.a.scale.set(pr, 1, pr); r.b.scale.set(pr, 1, pr); r.l.scale.setScalar(pr * (1 + 0.06 * Math.sin(run.t * 8)));
      _n.copy(r.a.position); _n.y += r.h; const sp = tv.length(), flat = Math.hypot(tv.x, tv.y);
      // the blade passes the axis of the roll: where, and in which direction was it going (seen from the front)?
      let hit = null; if (sp > 1.4 && sp < 24 && r.age > 0.25) { _c.copy(r.a.position); _d.copy(_c); _d.y += ROLL_H; for (let s = 1; s <= 4; s++) { _a.lerpVectors(C.prevBase, C.base, s / 4); _b.lerpVectors(C.prevTip, C.tip, s / 4); const d = C.segSegDist(_a, _b, _c, _d, _at, _cp); const sg = _e.subVectors(_cp, _at).dot(tv), was = r.sg; r.sg = d < 0.35 ? sg : 0; if (was > 0 && sg <= 0 && d < ROLL_R) { hit = _cp.y - r.a.position.y; break; } } } else r.sg = 0;
      if (hit != null) {
        if (sp < 2.6) { bad(_n, 0, 'late'); buzz(0.4, 60); snd('hitWood', { pos: _n }); r.age = -0.35; return; }
        let e = Math.atan2(tv.y, tv.x) - r.ang; e = Math.abs(Math.atan(Math.tan(e))); if (flat < sp * 0.4) e = 1; const dy = Math.abs(hit - r.h), pts = Math.round(65 * clamp(1 - (e - 0.035) / 0.42, 0, 1) + 35 * clamp(1 - (dy - 0.015) / 0.2, 0, 1)), cutAng = clamp(Math.atan(tv.y / (Math.abs(tv.x) < 0.01 ? 0.01 : tv.x)), -1.2, 1.2), h = clamp(hit, 0.12, 0.88);
        shapeRoll(r.a.geometry, h, Math.tan(cutAng), true); shapeRoll(r.b.geometry, h, Math.tan(cutAng), false);
        run.score += pts; run.hits++; if (pts > 55) run.streak++; else run.streak = 0; run.top = Math.max(run.top, run.streak); pop(pts >= 88 ? 'perfect' : pts >= 70 ? 'great' : pts >= 45 ? 'good' : 'miss', _n, 0.3); snd('whoosh', { pos: _n, vol: 1, pitch: 1.5 }); snd(pts >= 88 ? 'parry' : 'hit', { pos: _n, vol: 0.7, pitch: 1.3 }); C.sparks(_n, 10 + pts / 4, 0xe8d090, 2.4); if (pts >= 88) C.kills?.mark?.(_n, _a.set(Math.cos(r.ang), Math.sin(r.ang), 0), 1.2, 0xffd070, 0.45); buzz(0.4 + pts / 170, 60);
        run.last10 = pts; r.a.userData.bit = null; bits.push(r.a.userData.bit = { m: r.a, v: new V3(Math.cos(cutAng) * -Math.sign(Math.sin(cutAng) || 1) * 0.7, -0.1, 0.1), ax: new V3(0, 0, Math.sign(Math.sin(cutAng) || 1)), s: 1.3, t: 0.9, d: 0.9 }); bits.push(r.b.userData.bit = { m: r.b, v: new V3(), ax: new V3(0, 1, 0), s: 0, t: 0.75, d: 0.75, still: true }); r.l.visible = false; run.r = null; run.next = 0.95; return;
      }
      if (r.t <= 0) { bad(_n); r.a.visible = r.b.visible = r.l.visible = false; run.r = null; run.next = 0.4; }
    } },

  { id: 'beat', name: "Woodcutter's Beat", w: 'axe', secs: 60, floor: 'floor4', medals: [50, 80, 112], how: 'Split the logs straight down, in time with the closing ring.', say: 'Lift between the beats. Let the axe fall on it.',
    setup() { stock('log', 3); stock('logHalf', 8); stock('block', 3); stock('beat', 3, 'glow'); stock('chip', 16); run.q = []; run.spot = []; for (let i = 0; i < 3; i++) { const b = get('block', 'solid', 3); at((i - 1) * 0.58, 0.48, i === 1 ? -0.95 : -0.86, b.position); b.scale.y = b.position.y - run.o.y; run.spot.push(b); } run.beat = 1.6; run.n = 0; run.bt = 1.45; },
    step(dt, t) {
      run.beat -= dt; if (run.beat <= 0 && t < 57) { run.bt = 1.45 - Math.min(0.62, t / 60 * 0.75); run.beat += run.bt; run.n++; snd('thud', { vol: 0.22, pitch: run.n % 4 ? 1.7 : 1.2 }); const i = t < 14 ? 1 : pick([0, 1, 2].filter((x) => x !== run.li)); run.li = i; const m = get('log', 'solid', 3); if (m) { const o = add({ m, i, t: run.bt * (t < 14 ? 1 : 1.25), d: 0 }); o.d = o.t; o.extra = get('beat', 'glow', 3); m.position.copy(run.spot[i].position); if (o.extra) o.extra.position.copy(m.position).y += 0.36; } }
      for (let i = live.length; i--;) { const o = live[i], p = o.m.position; o.t -= dt; const age = o.d - o.t; o.m.scale.setScalar(Math.min(1, age * 7)); if (o.extra) { o.extra.scale.setScalar(0.11 + 0.42 * Math.max(0, o.t / o.d)); o.extra.visible = o.t > -0.1; }
        _n.copy(p); _n.y += 0.3; const sp = tv.length();
        if (sp > 2.4 && age > 0.15 && blade(_n, 0.15)) {
          if (tv.y / sp < -0.62) { const off = Math.abs(o.t), n = off < 0.13 ? 3 : off < 0.27 ? 2 : 1; _at.copy(_n); good(n, _at, n === 3 ? 'perfect' : n === 2 ? 'great' : 'good'); for (const s of [1, -1]) { _c.set(s * rnd(1.2, 1.8), rnd(0.8, 1.6), rnd(-0.6, 0.2)); const h = bit('logHalf', p, _c, 7, 1.2, 8); if (h) h.rotation.y = s > 0 ? 0 : Math.PI; } for (let q = 0; q < 6; q++) { _c.set(rnd(-1.4, 1.4), rnd(1, 2.4), rnd(-1, 0.8)); bit('chip', _n, _c, 15, 0.8, 24); } snd('hitWood', { pos: p, vol: 1, pitch: 0.8 }); snd('hitHeavy', { pos: p, vol: 0.5 + n * 0.15 }); if (n === 3) snd('coin', { vol: 0.4 }); buzz(0.5 + n * 0.17, 70); }
          else { bad(_n); snd('hitWood', { pos: p, vol: 0.7, pitch: 1.4 }); buzz(0.4, 60); _c.copy(tv).multiplyScalar(0.3); bit('log', p, _c, 6, 1, 6); }
          drop(o); continue; }
        if (o.t < -0.38) { bad(_n); drop(o); } }
    } },

  { id: 'wisps', name: 'Wisp Hunt', w: 'dagger', secs: 45, floor: 'floor4', chain: 10, medals: [60, 115, 185], how: 'Follow the trails of light with the point of the dagger.', say: 'Quick little cuts, one light after the other.',
    setup() { stock('wisp', 16, 'glow'); run.next = 0; },
    step(dt, t) {
      run.next -= dt; const k = t / 45;
      if ((run.next <= 0 || !live.length) && live.length < 9 && t < 43.5) { const n = 4 + Math.floor(k * 3.4), a0 = rnd(-0.9, 0.9), dir = a0 > 0 ? -1 : 1, y0 = rnd(0.72, 1.35), dy = rnd(-0.12, 0.12), arc = rnd(0.2, 0.27); for (let i = 0; i < n; i++) { const m = get('wisp', 'glow', 16); if (!m) break; const a = a0 + dir * i * arc, o = add({ m, c: new V3(), t: 1.75 + i * 0.16 - k * 0.55, w: i * 0.06, first: i === 0, ph: rnd(0, 6) }); at(Math.sin(a) * 0.68, clamp(y0 + dy * i + Math.sin(i * 1.3) * 0.05, 0.6, 1.5), -Math.cos(a) * 0.68 - 0.04, o.c); m.visible = false; } snd('hover', { vol: 0.8, pitch: 1.1 }); run.next = 1.5 - k * 0.6; }
      for (let i = live.length; i--;) { const o = live[i]; if (o.w > 0) { o.w -= dt; if (o.w <= 0) o.m.visible = true; continue; } o.t -= dt; o.m.position.copy(o.c); o.m.position.y += Math.sin(run.t * 5 + o.ph) * 0.015; o.m.scale.setScalar((0.9 + 0.2 * Math.sin(run.t * 9 + o.ph)) * clamp(o.t * 4, 0, 1) + 0.01);
        if (C.speed > 0.7 && blade(o.m.position, 0.075)) { good(1, o.m.position); C.motes(o.m.position, 5, 0xa0ffe0); snd('coin', { pos: o.m.position, vol: 0.35, pitch: 0.9 + (run.streak % 10) * 0.08 }); buzz(0.35, 18); drop(o); continue; }
        if (o.t <= 0) { bad(null); drop(o); } }
    } },
];
let _cp, _e;

/* ===================================================== running one */
const MARK = { bronze: 10, silver: 20, gold: 40 }, ORDER = ['bronze', 'silver', 'gold'];
const saved = () => G.activities.data('trials', { medal: {}, best: {}, tries: {} });
const byId = (id) => TRIALS.find((x) => x.id === id) || TRIALS[0];
async function start(o = {}) {
  const def = byId(o.t); o.t = def.id; makeKit(); makeWords();
  if (!root) { root = new T.Group(); root.name = 'trials'; for (const p of pops) root.add(p.m); }
  if (!root.parent) G.scene.add(root); C = G.combat;
  run = { def, o: new V3(), tall: 1, t: 0, wait: 4.4, score: 0, streak: 0, top: 0, hits: 0, miss: 0, bt: 0 }; live.length = 0; hideAll(); def.setup(); hideAll();   // everything exists before the arena loads: its shaders are ready when the light comes back
  if (!(G.activities.inArena && G.area === def.floor)) { const a = await G.activities.enter(def.floor); if (!a) { hideAll(); return false; } }
  const c = G.world.bossArena?.pos || G.input.head.pos; run.o.set(c.x, G.world.heightAt(c.x, c.z), c.z);
  const it = loanItem(G, def.w); G.player.setLoan({ weapon: { id: it.id, upg: 0 }, noSkills: true }); G.player.noDamage = true; G.player.teleport(run.o, 0);
  cur = def; run.lastC = 9; G.ui?.banner?.(def.name, { sub: def.how, ms: 4000, color: '#ffc93c' }); board(); return true;
}
function board() {
  const d = run.def, m = d.medals, nx = run.score < m[0] ? 0 : run.score < m[1] ? 1 : run.score < m[2] ? 2 : 3, left = Math.max(0, d.secs - run.t);
  _a.set(run.o.x, run.o.y + 3.15, run.o.z - 5.6);
  G.ui?.board?.('trial', { pos: run.bp || (run.bp = _a.clone()), yaw: 0, width: 3, title: d.name, big: run.wait > 0 ? String(Math.min(3, Math.ceil(run.wait))) : String(Math.round(run.score)), color: nx ? { 1: '#d08a4e', 2: '#cfd8e2', 3: '#ffc93c' }[nx] : '#f0c060',
    lines: run.wait > 0 ? [d.how, d.say] : [nx > 2 ? 'Gold! Keep going' : `${ORDER[nx][0].toUpperCase() + ORDER[nx].slice(1)} at ${m[nx]}`, d.id === 'line' ? `Roll ${Math.min(10, run.k)} of 10${run.last10 != null ? '  ·  last cut ' + run.last10 : ''}` : `In a row: ${run.streak}`], bar: run.wait > 0 ? 1 : d.id === 'line' ? 1 - (run.k || 0) / 10 : left / d.secs });
}
let bT = 0;
function update(dt) {
  if (!cur || !run) return; const P = G.player; 
  fence(G, run.o, 1.3);
  if (run.wait > 0) { run.tall = clamp((G.input.head.pos.y - run.o.y) / 1.65, 0.62, 1.2); run.wait -= dt; const c = Math.ceil(run.wait); if (c !== run.lastC && c > 0 && c <= 3) { run.lastC = c; snd('beep'); buzz(0.3, 40); } if (run.wait <= 0) { snd('fight'); buzz(0.9, 100); live.length = 0; run.def.setup(); } }
  else if (!run.over) {
    run.t += dt; if (dt > 0) tv.subVectors(C.tip, C.prevTip).divideScalar(dt);
    run.def.step(dt, run.t);
    if (run.t >= run.def.secs || run.done) { run.over = 0.01; snd('duelBell'); buzz(0.8, 200); G.ui?.banner?.('Time!', { ms: 1200 }); while (live.length) drop(live[0]); for (const o of run.set?.p || []) o.m.visible = false; }
  } else { run.over += dt; if (run.over > 1.3) { end(); return; } }
  for (let i = bits.length; i--;) { const b = bits[i]; b.t -= dt; if (b.t <= 0) { b.m.visible = false; bits.splice(i, 1); continue; } if (!b.still) { b.v.y -= 9 * dt; b.m.position.addScaledVector(b.v, dt); b.m.rotateOnWorldAxis(b.ax, b.s * dt); if (b.m.position.y < run.o.y + 0.03 && b.v.y < 0) { b.m.position.y = run.o.y + 0.03; b.v.y *= -0.3; b.v.x *= 0.6; b.v.z *= 0.6; b.s *= 0.5; } } if (b.t < 0.25 && !b.still) b.m.scale.multiplyScalar(Math.max(0.01, 1 - dt * 9)); }
  for (const p of pops) if (p.t < 0.8) { p.t += dt; const k = p.t / 0.8; p.m.position.y += dt * 0.35; p.m.material.opacity = Math.min(1, (1 - k) * 2.5); p.m.scale.setScalar(Math.min(1, 0.6 + k * 4)); if (k >= 1) p.m.visible = false; }
  bT -= dt; if (bT <= 0) { bT = 0.25; board(); }
}
function end() {
  const d = run.def, s = Math.round(run.score), S = saved(), m = d.medals, medal = s >= m[2] ? 'gold' : s >= m[1] ? 'silver' : s >= m[0] ? 'bronze' : null, had = ORDER.indexOf(S.medal[d.id]), now = ORDER.indexOf(medal);
  const marks = now > had ? MARK[medal] - (MARK[ORDER[had]] || 0) : now >= 0 ? 5 : 0;   // 10 / 20 / 40 in all per trial, after that a little for a good run
  if (now > had) S.medal[d.id] = medal; S.best[d.id] = Math.max(S.best[d.id] || 0, s); S.tries[d.id] = (S.tries[d.id] || 0) + 1; G.activities.save();
  G.emit('trialResult', { id: d.id, medal, score: s, weapon: d.w });
  G.activities.finish({ title: medal ? d.name : 'So close!', score: s, medal, marks, bestKey: d.id, again: true, lines: [medal === 'gold' ? `Best row: ${run.top}` : `${ORDER[now + 1][0].toUpperCase() + ORDER[now + 1].slice(1)} from ${m[now + 1]}`, `Hit ${run.hits}  ·  missed ${run.miss}`, d.say] });
}
function hideAll() { for (const l of Object.values(pool)) for (const m of l) { m.visible = false; m.userData.bit = null; } bits.length = 0; live.length = 0; for (const p of pops) { p.m.visible = false; p.t = 1; } }
function stop() { cur = null; hideAll(); G.ui?.board?.('trial', null); G.player.noDamage = false; root?.removeFromParent(); }

export function init(g) {
  G = g; T = g.THREE; V3 = T.Vector3; _a = new V3(); _b = new V3(); _c = new V3(); _d = new V3(); _n = new V3(); _at = new V3(); _cp = new V3(); _e = new V3(); tv = new V3(); _q = new T.Quaternion();
  if (!g.activities) return {};
  const star = { bronze: 'bronze', silver: 'silver', gold: 'gold' };
  g.activities.register({ id: 'trials', group: 'challenges', name: 'Trials of the Blade', icon: 'target', players: 'solo', desc: 'Eight short tests of skill, one for the feel of every weapon. About a minute each, with bronze, silver and gold.',
    best() { const m = Object.values(saved().medal); return m.length ? `${m.length} of ${TRIALS.length} medals, ${m.filter((x) => x === 'gold').length} gold` : 'No medals yet'; },
    get options() { const S = saved(); return [{ key: 't', name: 'Trial', values: TRIALS.map((d) => ({ id: d.id, name: `${d.name} (${g.data.WEAPON_TYPES[d.w].name})`, desc: d.how, medal: star[S.medal[d.id]] || null, best: S.best[d.id] || 0 })) }]; },
    start, update, stop });
  return { list: TRIALS.map((d) => ({ id: d.id, name: d.name, weapon: d.w, medals: d.medals })), get run() { return run; }, get live() { return live; }, medals: () => ({ ...saved().medal }) };
}
