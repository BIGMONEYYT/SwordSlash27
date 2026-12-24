// SwordSlash 27 RPG — looks.js [play]: things that only change how you look. Bought with Ember Marks (quests.js / boardui.js), seen by other players.
//   game.looks.trail() -> { c: Color, a } | null   (combat.js: the ribbon behind your own blade)
//   .killHex(pid?) -> colour of the light a defeated creature turns into (yours, or another player's), null = the weapon's own
//   .wire() -> small object for net.js' info message ; .parse(o) -> the same, checked (only ids from the shop / deed lists are ever accepted) ; .titleOf(lk) -> text
//   .owns(kind, id) .buy(kind, id) .wear(kind, id|null) .try(kind, id, secs) ; kinds: trail kill glow title
// Glow = two crossed soft planes along the blade (one draw call each, same shader as the finishing lines); trails of others = one small ribbon each (up to 4).
import * as QD from './questdata.js';
let G, T, L, tryOn = null, tex = null, geo = null, time = 0;
const TABLE = { trail: {}, kill: {}, glow: {}, title: {} };
for (const [k, list] of [['trail', QD.TRAILS], ['kill', QD.KILLS], ['glow', QD.GLOWS], ['title', QD.TITLES]]) for (const x of list) TABLE[k][x.id] = x;
for (const d of QD.DEEDS) if (d.title) TABLE.title['d_' + d.id] = { id: 'd_' + d.id, name: d.title, deed: d.id };
const auras = [], ribbons = [], mineC = { c: null, a: 0.8 }, KINDS = ['trail', 'kill', 'glow', 'title'];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const get = (kind, id) => (has(TABLE, kind) && typeof id === 'string' && has(TABLE[kind], id) ? TABLE[kind][id] : null);
/** colour of a look right now (some drift between two colours, some run through the rainbow) */
let _c2 = null;
function colourAt(x, out, off = 0) {
  if (x.c === 'rainbow') return out.setHSL((time * 0.22 + off) % 1, 0.95, 0.6);
  out.set(x.c); if (x.c2) out.lerp(_c2.set(x.c2), 0.5 + 0.5 * Math.sin(time * (x.f || 2.2) + off * 6)); return out;
}
function load() { const o = G.activities ? G.activities.data('looks', { own: {}, on: {} }) : { own: {}, on: {} }; if (!o.own || typeof o.own !== 'object') o.own = {}; if (!o.on || typeof o.on !== 'object') o.on = {}; L = o; for (const k of KINDS) if (L.on[k] && !api.owns(k, L.on[k])) delete L.on[k]; }
const api = {
  TABLE, get, colourAt,
  owns(kind, id) { const x = get(kind, id); if (!x) return false; return x.deed ? !!G.quests?.hasDeed?.(x.deed) : !!L.own[kind + ':' + id]; },
  on(kind) { return tryOn && tryOn.kind === kind ? tryOn.id : L.on[kind] || null; }, worn(kind) { return L.on[kind] || null; }, get trying() { return tryOn; },
  buy(kind, id) {
    const x = get(kind, id); if (!x || x.deed || api.owns(kind, id)) return false;
    if (!G.activities?.spend?.(x.price)) { G.audio?.play?.('error'); return false; }
    L.own[kind + ':' + id] = 1; L.on[kind] = id; tryOn = null; G.activities.save(); G.activities.flush?.(); G.audio?.play?.('upgrade'); G.emit('looks', { bought: true, kind, id }); G.net?.refreshMe?.(); return true;
  },
  wear(kind, id) { if (id && !api.owns(kind, id)) return false; if (id) L.on[kind] = id; else delete L.on[kind]; tryOn = null; G.activities?.save?.(); G.audio?.play?.('equip'); G.emit('looks', { kind, id }); G.net?.refreshMe?.(); return true; },
  /** wear it for a moment without buying (only you see it) */
  try(kind, id, secs = 45) { tryOn = id ? { kind, id, t: secs } : null; G.audio?.play?.('hover'); if (id && kind === 'kill') demoKill(); },
  trail() { const x = get('trail', api.on('trail')); if (!x || !mineC.c) return null; colourAt(x, mineC.c); mineC.a = x.id === 'night' ? 1.15 : 0.9; return mineC; },
  killHex(pid) { const x = get('kill', pid ? G.net?.remote?.(pid)?.lk?.k : api.on('kill')); return x ? colourAt(x, _tmp, Math.random()).getHex() : null; },
  wire() { const o = {}; if (L.on.trail) o.t = L.on.trail; if (L.on.kill) o.k = L.on.kill; if (L.on.glow) o.g = L.on.glow; if (L.on.title) o.n = L.on.title; return Object.keys(o).length ? o : undefined; },
  parse(o) { if (!o || typeof o !== 'object') return null; const r = {}; for (const [w, k] of [['t', 'trail'], ['k', 'kill'], ['g', 'glow'], ['n', 'title']]) if (get(k, o[w])) r[w] = o[w]; return r; },
  titleOf(lk) { return get('title', lk?.n)?.name || ''; }, get title() { return get('title', L.on.title)?.name || ''; },
  update, init: () => {},
};
let _tmp, _a, _b, _hp;
function demoKill() {   // a line of light in front of you, the way a finishing move draws it
  const h = G.input.head; _a.set(0, 0, -1).applyQuaternion(h.quat).setY(0).normalize(); const K = G.combat?.kills; if (!K?.mark) return;
  _hp.copy(h.pos).addScaledVector(_a, 2.2); _hp.y -= 0.25; _b.set(-_a.z * 0.8, 0.6, _a.x * 0.8).normalize(); const hex = api.killHex(); K.mark(_hp, _b, 2.2, hex, 0.9); K.mark(_hp, _b.set(-_b.x, _b.y, -_b.z), 1.8, hex, 0.9);
  for (let i = 0; i < 4; i++) { _b.copy(_hp); _b.x += (Math.random() - 0.5) * 0.6; _b.y += (Math.random() - 0.5) * 0.9; G.combat.motes?.(_b, 5, hex); } G.audio?.play?.('parry', { vol: 0.4, pitch: 1.4 });
}
/* ---------------- blade glow ---------------- */
function auraTex() {
  const c = document.createElement('canvas'); c.width = 32; c.height = 128; const x = c.getContext('2d'), im = x.createImageData(32, 128);
  for (let j = 0; j < 128; j++) for (let i = 0; i < 32; i++) { const u = Math.abs(i - 15.5) / 15.5, v = j / 127, e = Math.min(1, v / 0.1) * Math.min(1, (1 - v) / 0.12), a = Math.pow(Math.max(0, 1 - u), 1.7) * e, o = (j * 32 + i) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255 * a; im.data[o + 3] = 255; }
  x.putImageData(im, 0, 0); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}
function auraGeo() {   // unit height along +Y, two planes crossed
  const p = [], uv = [], ix = []; for (const [x, z] of [[1, 0], [0, 1]]) { const b = p.length / 3; p.push(-x / 2, 0, -z / 2, x / 2, 0, z / 2, x / 2, 1, z / 2, -x / 2, 1, -z / 2); uv.push(0, 0, 1, 0, 1, 1, 0, 1); ix.push(b, b + 1, b + 2, b, b + 2, b + 3); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(ix); return g;
}
function makeAura() {
  const m = new T.Mesh(geo, new T.MeshBasicMaterial({ map: tex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false, fog: false }));
  m.visible = false; m.frustumCulled = false; m.renderOrder = 5; m.name = 'bladeGlow'; m.userData._gfxProxy = true; m.userData.castShadow = false; G.scene.add(m); return { m, w: null, used: false };
}
function dressBlade(a, w, x, off) {   // w: a built weapon { group, base, tip }
  const m = a.m; if (!w?.group || !w.base || !w.tip) { m.visible = false; return; }
  if (a.w !== w || m.parent !== w.group) { a.w = w; const len = _a.subVectors(w.tip, w.base).length() || 0.6; m.position.copy(w.base).addScaledVector(_a, -0.02 / len); m.quaternion.setFromUnitVectors(_b.set(0, 1, 0), _a.divideScalar(len)); m.scale.set(Math.min(0.24, 0.13 + len * 0.05), len * 1.07, Math.min(0.24, 0.13 + len * 0.05)); w.group.add(m); }
  m.visible = true; a.used = true; colourAt(x, m.material.color, off).multiplyScalar(0.72 + 0.1 * Math.sin(time * 3.1 + off * 5));
}
/* ---------------- slash trails of the other players ---------------- */
const RN = 14, others = []; let othersT = 0;
function makeRibbon() {
  const g = new T.BufferGeometry(), P = new T.BufferAttribute(new Float32Array(RN * 6), 3).setUsage(T.DynamicDrawUsage), Cc = new T.BufferAttribute(new Float32Array(RN * 8), 4).setUsage(T.DynamicDrawUsage), uv = new Float32Array(RN * 4), ix = [];
  for (let i = 0; i < RN; i++) { uv.set([i / (RN - 1), 0, i / (RN - 1), 1], i * 4); if (i < RN - 1) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  g.setAttribute('position', P); g.setAttribute('color', Cc); g.setAttribute('uv', new T.BufferAttribute(uv, 2)); g.setIndex(ix);
  const m = new T.Mesh(g, G.combat?.trailMaterial || new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide, toneMapped: false }));
  m.visible = false; m.frustumCulled = false; m.renderOrder = 4; m.name = 'otherTrail'; m.userData._gfxProxy = true; G.scene.add(m);
  return { m, P, C: Cc, pid: null, pts: Array.from({ length: RN }, () => ({ b: new T.Vector3(), t: new T.Vector3(), k: 0 })), h: 0, col: new T.Color(), last: new T.Vector3() };
}
function runRibbon(R, r, x, dt) {
  const B = r.blade; if (!B?.has || !(dt > 0)) { R.m.visible = false; return; }
  const sp = R.last.distanceTo(B.tip) / dt; R.last.copy(B.tip); if (sp > 60) { for (const q of R.pts) q.k = 0; return; }
  const s = R.pts[R.h = (R.h + 1) % RN]; s.b.lerpVectors(B.base, B.tip, 0.3); s.t.copy(B.tip); s.k = T.MathUtils.smoothstep(sp, 2.2, 5.5); colourAt(x, R.col);
  let any = false; const P = R.P.array, Cc = R.C.array;
  for (let i = 0; i < RN; i++) { const q = R.pts[(R.h - i + RN) % RN], life = 1 - i / (RN - 1), k = q.k * life * life * 0.6; if (k > 0.01) any = true; P.set([q.b.x, q.b.y, q.b.z, q.t.x, q.t.y, q.t.z], i * 6); const o = i * 8; Cc[o] = Cc[o + 4] = R.col.r; Cc[o + 1] = Cc[o + 5] = R.col.g; Cc[o + 2] = Cc[o + 6] = R.col.b; Cc[o + 3] = k * 0.6; Cc[o + 7] = k; }
  R.P.needsUpdate = R.C.needsUpdate = true; R.m.visible = any;
}
export function update(dt) {
  if (!G) return; time += dt; if (tryOn && (tryOn.t -= dt) <= 0) tryOn = null;
  let n = 0, rn = 0; for (const a of auras) a.used = false;
  const x = get('glow', api.on('glow')); if (x) dressBlade(auras[n++], G.combat?.weapon, x, 0);
  const net = G.net; othersT -= dt; if (othersT <= 0) { othersT = 0.5; others.length = 0; if (net?.status?.peers > 0 && net.remote) for (const p of net.players?.() || []) { const r = net.remote(p.pid); if (r?.lk && !p.hidden) others.push(r); } }   // (the list itself only twice a second)
  for (const r of others) {
    const lk = r.lk; if (!lk || !r.hasPose || r.area !== G.area || net.remote(r.pid) !== r) continue;
    const g = get('glow', lk.g), t = get('trail', lk.t); const w = r.avatar?.rb?.weapon || r.avatar?.weapon; if (g && w && n < auras.length) dressBlade(auras[n++], w, g, n * 0.17);
    if (t && rn < ribbons.length) runRibbon(ribbons[rn++], r, t, dt);
  }
  for (const a of auras) if (!a.used && a.w) { a.w = null; a.m.visible = false; G.scene.add(a.m); }
  for (; rn < ribbons.length; rn++) ribbons[rn].m.visible = false;
}
export function init(g) {
  G = g; T = g.THREE; _c2 = new T.Color(); _tmp = new T.Color(); mineC.c = new T.Color(); _a = new T.Vector3(); _b = new T.Vector3(); _hp = new T.Vector3();
  tex = auraTex(); geo = auraGeo(); for (let i = 0; i < 6; i++) auras.push(makeAura()); for (let i = 0; i < 4; i++) ribbons.push(makeRibbon());
  load(); g.looks = api; g.on?.('characterReset', load);
  return api;
}
