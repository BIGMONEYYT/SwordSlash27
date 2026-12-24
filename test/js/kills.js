// SwordSlash 27 RPG — [kills] every weapon type has its own finishing move (the guided final blow of combat.js):
//   sword       stab through + a twist of the blade          greatsword  runs them through, lifts them up, drops them
//   axe         splits them along the swing                  katana      one fast cut, a breath of silence, then they come apart
//   spear       deep thrust, then thrown off the point       dagger      two quick crossing slashes
//   rapier      a flurry of short stabs and one long lunge
// A split body stays solid: two halves with a flat bloody (or stone, ice, sap) cut fall over, lie there and sink away. No organs, no bones, no limbs coming off.
// API: styleOf(type) ; plan(F, o) -> sets F.times / F.reactAt ; pose(F, t, out) ; split(e, o) ; mark(p, dir, len, hex) ; update(dt)
import { cutMat } from './models.js';
let G, T, _a, _b, _c, _d, _m, _q;
const splits = [], marks = [];
const mats = [], free = [];   // [perf] the light materials are made once and used again: a new one made at the moment of the kill had its shader built mid-swing (a freeze)
export const CUTS = { axe: 1, katana: 1 };
const COLOR = { axe: 0xffb050, katana: 0x9fdcff, dagger: 0xd8a0ff, rapier: 0xfff0b0, spear: 0xffd070, greatsword: 0xffc070, sword: 0xffe0a0 };
export const colorOf = (s) => COLOR[s] || COLOR.sword;
export function init(g) {
  G = g; T = g.THREE; const V = () => new T.Vector3(); _a = V(); _b = V(); _c = V(); _d = V(); _m = new T.Matrix4(); _q = new T.Quaternion();
  const tex = lineTex(), geo = new T.PlaneGeometry(1, 1);
  for (let i = 0; i < 5; i++) {
    const m = new T.Mesh(geo, new T.MeshBasicMaterial({ map: tex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false, fog: false }));
    m.visible = false; m.frustumCulled = false; m.renderOrder = 8; m.name = 'killMark'; G.scene.add(m); marks.push({ m, t: 0, max: 1, len: 1, dir: V(), base: new T.Color() });
  }
  // smallest possible skinned mesh with the cut-body material
  const tri = new T.BufferGeometry(); tri.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3)); tri.setAttribute('normal', new T.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3)); tri.setAttribute('color', new T.Float32BufferAttribute(new Array(9).fill(1), 3));
  tri.setAttribute('skinIndex', new T.Uint16BufferAttribute(new Array(12).fill(0), 4)); tri.setAttribute('skinWeight', new T.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  for (let i = 0; i < HALF_MAX * 2; i++) { const m = cutMat(), keep = new T.SkinnedMesh(tri, m), b = new T.Bone(); mats.push(m); free.push(m); keep.add(b); keep.bind(new T.Skeleton([b])); keep.visible = false; keep.frustumCulled = false; keep.userData._gfxProxy = true; keep.name = 'killWarm'; G.scene.add(keep); }   // hidden users, drawn once behind the loading picture
  G.on('areaChanged', () => { for (const s of [...splits]) end(s); for (const k of marks) { k.t = 0; k.m.visible = false; } });
  return { split, mark, update, get splits() { return splits; } };
}
function lineTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 32; const x = c.getContext('2d'), im = x.createImageData(128, 32);
  for (let j = 0; j < 32; j++) for (let i = 0; i < 128; i++) { const u = Math.abs(i - 63.5) / 63.5, v = Math.abs(j - 15.5) / 15.5, w = 0.1 + 0.5 * (1 - u * u), k = Math.max(0, 1 - v / w), a = k * k * (1 - u * u) ** 1.6, o = (j * 128 + i) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255 * a; im.data[o + 3] = 255; }
  x.putImageData(im, 0, 0); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}
/* ---------------- the blade's path ---------------- */
export const styleOf = (type) => (COLOR[type] ? type : 'sword');
const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); }, cl = (x, a, b) => Math.min(b, Math.max(a, x));
// times: [hand -> start, end of the blow, end of the hold, leaves the target, back in the hand] ; react: when the target falls / comes apart
const TL = {
  sword: { t: [0.12, 0.5, 0.74, 1.0, 1.14], react: 0.88 },
  greatsword: { t: [0.14, 0.52, 0.98, 1.2, 1.36], react: 0.98 },
  spear: { t: [0.1, 0.34, 0.5, 0.78, 0.94], react: 0.54 },
  axe: { t: [0.09, 0.4, 0.5, 0.56, 0.76], react: 0.36 },
  katana: { t: [0.05, 0.17, 0.24, 0.3, 0.5], react: 0.72 },
  dagger: { t: [0.06, 0.42, 0.48, 0.52, 0.68], react: 0.42 },
  rapier: { t: [0.08, 0.66, 0.78, 0.96, 1.1], react: 0.84 },
};
/** F: combat's finisher state (C, d, gS, gE, gO, q, r, sc set) ; o: { style, swing (unit vector the blade was moving in), blade (current blade direction), len (hand -> tip), head, sHead, sHi } */
export function plan(F, o) {
  const s = F.style = styleOf(o.style), L = TL[s]; if (!F.v) { F.v = new T.Vector3(); F.v2 = new T.Vector3(); F.n = new T.Vector3(); F.H = new T.Vector3(); F.Q = new T.Quaternion(); F.sd = new T.Vector3(); }
  F.times = L.t.map((x) => x * F.sc); F.reactAt = L.react * F.sc; F.clean = false; F.sub = -1;
  // v = side the blade comes from (perpendicular to the way into the target): the swing you really made decides how it is cut
  const v = F.v.copy(o.swing).negate(); v.addScaledVector(F.d, -v.dot(F.d));
  if (v.lengthSq() < 0.05) { v.set(0, 1, 0); if (s === 'katana' || s === 'dagger') v.x += F.d.z * 0.8, v.z -= F.d.x * 0.8; v.addScaledVector(F.d, -v.dot(F.d)); }
  v.normalize(); F.sd.copy(v).negate();
  F.v2.crossVectors(F.d, v).normalize(); F.n.copy(F.v2);          // the cut plane holds d and v
  F.th0 = cl(Math.atan2(o.blade.dot(v), Math.max(0.2, o.blade.dot(F.d))), 0.3, s === 'axe' ? 1.0 : 0.8);
  F.len = o.len; const sH = Math.max(Math.min(-(o.len * 0.8), o.sHi), Math.min(o.sHead, -0.12)); F.H.copy(F.C).addScaledVector(F.d, sH);
  return F;
}
function swing(F, th, v, out) {   // blade direction turned by th from "straight into the target" toward v; the hand travels a little too
  const c = Math.cos(th), s = Math.sin(th), Y = _a.copy(F.d).multiplyScalar(c).addScaledVector(v, s), X = _b.copy(F.d).multiplyScalar(-s).addScaledVector(v, c), Z = _c.crossVectors(X, Y);   // the edge (-X) leads
  out.q.setFromRotationMatrix(_m.makeBasis(X, Y, Z)); out.g.copy(F.H).addScaledVector(v, 0.3 * s);
}
/** out: { g (hand position), q (weapon turn), w (0 hand .. 1 guided), ts (slow motion), hap, trem, ev } ; false = combat.js' own stab path */
export function pose(F, t, out) {
  const s = F.style, [t1, t2, t3, t4, t5] = F.times, d = F.d; out.q.copy(F.q); out.trem = 0; out.hap = 0; out.ev = null; out.ts = 0.4; out.w = t < t1 ? ease(t / t1) : t < t4 ? 1 : 1 - ease((t - t4) / (t5 - t4));
  if (t >= t4) out.ts = 0.4 + 0.6 * ease((t - t4) / (t5 - t4)); else if (t < t1) out.ts = 1 - 0.6 * ease(t / t1);
  const step = (i) => { if (F.sub < i) { F.sub = i; return true; } return false; };
  if (s === 'axe' || s === 'katana') {
    const u = cl((t - t1) / (t2 - t1), 0, 1), E = s === 'axe' ? -0.95 : -1.15;
    // axe: bites and sticks for a moment, then shears through ; katana: one unbroken stroke
    const f = s === 'axe' ? (u < 0.22 ? 0.42 * Math.sqrt(u / 0.22) : u < 0.55 ? 0.42 + 0.08 * (u - 0.22) / 0.33 : 0.5 + 0.5 * ease((u - 0.55) / 0.45)) : ease(u);
    swing(F, F.th0 + (E - F.th0) * f, F.v, out);
    if (t > t1 && t < t3) { out.hap = s === 'axe' ? (u < 0.55 ? 0.9 : 0.6) : u < 1 ? 0.5 : 0; if (s === 'axe' && u < 0.6) out.trem = 0.004; }
    if (u > 0 && step(0)) out.ev = 'bite'; else if (s === 'axe' && u > 0.6 && step(1)) out.ev = 'through'; else if (s === 'katana' && u >= 1 && step(1)) out.ev = 'line';
    return true;
  }
  if (s === 'dagger') {   // X: along the swing, then across it
    const u = cl((t - t1) / (t2 - t1), 0, 1), two = u > 0.5, k = two ? (u - 0.5) / 0.5 : u / 0.5, v = _d.copy(F.v); if (two) v.multiplyScalar(-0.25).addScaledVector(F.v2, 0.97).normalize();
    const th = two && k < 0.3 ? -0.9 + (0.8 + 0.9) * ease(k / 0.3) : 0.8 - 1.7 * ease(two ? (k - 0.3) / 0.7 : k);
    if (two && k < 0.3) { swing(F, -0.9, F.v, out); F.Q.copy(out.q); _d.copy(F.v).multiplyScalar(-0.25).addScaledVector(F.v2, 0.97).normalize(); const gx = out.g.x, gy = out.g.y, gz = out.g.z; swing(F, 0.8, _d, out); const e = ease(k / 0.3); out.q.copy(F.Q.slerp(out.q, e)); out.g.set(gx + (out.g.x - gx) * e, gy + (out.g.y - gy) * e, gz + (out.g.z - gz) * e); }
    else swing(F, th, v, out);
    if (u > 0 && u < 1) out.hap = 0.65; if (u > 0.22 && step(0)) out.ev = 'slash1'; else if (u > 0.8 && step(1)) out.ev = 'slash2';
    return true;
  }
  const S = F.gS, En = F.gE;
  if (s === 'rapier') {
    if (t < t1) out.g.copy(S);
    else if (t < t2) {
      const u = (t - t1) / (t2 - t1) * 5, i = Math.min(4, Math.floor(u)), k = u - i, last = i === 4, deep = last ? 1 : 0.5;
      const f = last ? ease(k) : k < 0.45 ? ease(k / 0.45) : 1 - ease((k - 0.45) / 0.55) * 0.9;
      out.g.lerpVectors(S, En, f * deep); const o = last ? 0 : 1 - Math.abs(k - 0.45) * 0.4; out.g.addScaledVector(F.v2, [0.09, -0.1, 0.05, -0.04, 0][i] * o * (1 + F.r)).y += [0.06, 0.0, -0.09, 0.1, 0][i] * o * (1 + F.r);
      out.hap = k > 0.25 && k < 0.6 ? 0.8 : 0.1; if (k > 0.3 && step(i)) out.ev = last ? 'lunge' : 'jab';
    } else if (t < t3) { out.g.copy(En); out.hap = 0.4; out.trem = 0.001; }
    else { out.g.lerpVectors(En, F.gO, ease((Math.min(t, t4) - t3) / (t4 - t3))); out.hap = t < t4 ? 0.3 : 0; if (step(9)) out.ev = 'out'; }
    return true;
  }
  if (s === 'spear') {
    if (t < t1) out.g.copy(S); else if (t < t2) { const u = (t - t1) / (t2 - t1); out.g.lerpVectors(S, En, 1 - (1 - u) ** 2.4); out.hap = 0.5 + 0.5 * u; out.trem = 0.002; if (step(0)) out.ev = 'bite'; }
    else if (t < t3) { const u = (t - t2) / (t3 - t2); out.g.copy(En).addScaledVector(d, -0.07 * ease(u)); out.hap = 0.5; out.trem = 0.002; if (step(1)) out.ev = 'hold'; }   // gather...
    else { const u = cl((t - t3) / (t4 - t3), 0, 1); out.g.copy(En).addScaledVector(d, u < 0.4 ? -0.07 + 0.25 * ease(u / 0.4) : 0.18 - 0.35 * ease((u - 0.4) / 0.6)); out.hap = u < 0.4 ? 1 : 0; if (step(2)) out.ev = 'throw'; }   // ...and drive them off the point
    return true;
  }
  if (s === 'greatsword') {
    const up = F.lift || 0;
    if (t < t1) out.g.copy(S); else if (t < t2) { const u = (t - t1) / (t2 - t1), f = u < 0.2 ? 0.35 * ease(u / 0.2) : 0.35 + 0.65 * (1 - (1 - (u - 0.2) / 0.8) ** 1.8); out.g.lerpVectors(S, En, f); out.hap = 0.5 + 0.5 * u; out.trem = 0.004; if (step(0)) out.ev = 'bite'; }
    else if (t < t3) { const u = (t - t2) / (t3 - t2), k = ease(u / 0.6); out.g.copy(En); out.g.y += up * k; tilt(F, out, 0.22 * k * (up > 0 ? 1 : 0.3)); out.hap = 0.7 + 0.3 * u; out.trem = 0.003; if (step(1)) out.ev = 'hold'; }
    else { const u = ease((Math.min(t, t4) - t3) / (t4 - t3)); out.g.lerpVectors(En, F.gO, u); out.g.y += up * (1 - u); tilt(F, out, 0.22 * (1 - u) * (up > 0 ? 1 : 0.3)); if (step(2)) out.ev = 'drop'; }
    return true;
  }
  // sword: the classic stab, with a quarter turn of the blade at the deepest point
  if (t < t1) out.g.copy(S);
  else if (t < t2) { const u = (t - t1) / (t2 - t1); let f = u < 0.18 ? 0.3 * (1 - (1 - u / 0.18) ** 2) : 0.3 + 0.7 * (1 - Math.pow(1 - (u - 0.18) / 0.82, 1.7)); f += 0.018 * Math.sin(u * 46) * (1 - u) * (u > 0.18 ? 1 : 0); out.g.lerpVectors(S, En, cl(f, 0, 1)); out.trem = 0.0035 * (0.4 + u); out.hap = 0.3 + 0.7 * u; if (step(0)) out.ev = 'bite'; }
  else { const k = ease((t - t2) / ((t3 - t2) * 0.7)); if (t < t3) { out.g.copy(En); out.trem = 0.0025; out.hap = 0.6 + 0.3 * k; if (step(1)) out.ev = 'hold'; } else { const u = cl((t - t3) / (t4 - t3), 0, 1); out.g.lerpVectors(En, F.gO, u < 0.3 ? 0.12 * u / 0.3 : 0.12 + 0.88 * (1 - (1 - (u - 0.3) / 0.7) ** 2)); out.hap = u < 0.3 ? 0.7 : 0.3 * (1 - u); if (u > 0.3 && step(2)) out.ev = 'out'; } out.q.premultiply(_q.setFromAxisAngle(d, 0.95 * k)); }
  return true;
}
function tilt(F, out, a) { _a.set(-F.d.z, 0, F.d.x); if (_a.lengthSq() < 1e-6) return; out.q.premultiply(_q.setFromAxisAngle(_a.normalize(), a)); }

/* ---------------- glowing line left in the air ---------------- */
export function mark(p, dir, len, hex, life = 0.35) {
  let k = marks[0]; for (const m of marks) if (m.t < k.t) k = m; if (!k) return;
  k.t = k.max = life; k.len = len; k.dir.copy(dir).normalize(); k.base.set(hex); k.m.position.copy(p); k.m.visible = true; pose1(k);
}
function pose1(k) {
  const u = k.t / k.max; _a.subVectors(G.input.head.pos, k.m.position); const z = _a.addScaledVector(k.dir, -_a.dot(k.dir)); if (z.lengthSq() < 1e-6) z.set(0, 1, 0); z.normalize();
  k.m.quaternion.setFromRotationMatrix(_m.makeBasis(k.dir, _b.crossVectors(z, k.dir), z)); k.m.scale.set(k.len * (1.15 - 0.15 * u), 0.03 + 0.09 * u, 1); k.m.material.color.copy(k.base).multiplyScalar(1.6 * Math.min(1, u * 1.6));
}

/* ---------------- a body cut in two ---------------- */
// [halves] both halves keep the body's own skin and lighting, the cut is closed with a flat wet face, and each half falls as a real solid thing:
// a rigid body that rests on the ~20 outermost points of its half. They lie there for a while, then sink into the ground.
const LIE = 6, SINK = 1.4, HALF_MAX = 4;
const CAP = { red: 0x520705, sap: 0x3c4a16, 2: 0x2a1c18, 3: 0x5f86a0, stone: 0x4a4642 }, EM = { 2: 0xff5a14 };
const DIRS = Array.from({ length: 22 }, (_, i) => { const y = 1 - 2 * (i + 0.5) / 22, r = Math.sqrt(1 - y * y), a = i * 2.39996; return [Math.cos(a) * r, y, Math.sin(a) * r]; });
/** e: enemy ; o: { n (cut plane), c (point on it), slide (way the blade went), d (into the target), style } */
export function split(e, o) {
  const mesh = e.model?.mesh; if (!mesh?.isSkinnedMesh || !mesh.parent || !mesh.geometry.attributes.color || !mesh.material?.stain) return false;
  e.flinchT = 0; e.kbX = e.kbZ = 0; e.root.rotation.z = 0; e.root.updateMatrixWorld(true);
  const h = Math.max(0.8, e.model.height || 1.7), k = Math.min(2.4, h / 1.7), n = o.n.clone().normalize(), c = o.c.clone(), S = { e, mesh, t: 0, k, n, c, halves: [], hold: o.style === 'katana' ? 0.1 : 0 };
  if (n.y < 0) n.negate();
  // the target staggered while the blade went through: lay the cut (almost) through the middle of the body as it stands now
  { let best = null, bs = -1; for (const q of e.capsules?.() || []) { if (q.part && q.part !== 'body') continue; const v = q.r * (1 + q.a.distanceTo(q.b)); if (v > bs) { bs = v; best = q; } } if (best) { _a.addVectors(best.a, best.b).multiplyScalar(0.5).sub(c); c.addScaledVector(n, _a.dot(n) * 0.9); } }
  while (splits.length >= HALF_MAX || free.length < 2) end(splits[0]);
  // where the body is, as points in the world
  const P = [], N = mesh.geometry.attributes.position.count, by = Math.max(1, Math.floor(N / 420));
  for (let i = 0; i < N; i += by) { const v = mesh.getVertexPosition(i, new T.Vector3()).applyMatrix4(mesh.matrixWorld); if (Number.isFinite(v.x)) P.push(v); }
  const B = G.blood, bk = B?.on ? B.kindOf(e) : null, fl = e.def?.floor, raw = B ? e.def?.blood : null, flat = n.y > 0.5, slide = o.slide, d = o.d.clone().setY(0).normalize();
  S.kind = bk; S.dripT = 0;
  for (const side of [1, -1]) {
    const m = free.pop(), U = m.cut, g = new T.SkinnedMesh(mesh.geometry, m); g.bindMode = mesh.bindMode; g.bind(mesh.skeleton, mesh.bindMatrix); g.position.copy(mesh.position); g.quaternion.copy(mesh.quaternion); g.scale.copy(mesh.scale);
    g.userData._gfxProxy = true; g.frustumCulled = false; g.castShadow = false; g.receiveShadow = true; g.name = 'killHalf'; m.dress(mesh.material);
    U.uN.value.copy(n); U.uC.value.copy(c); U.uS.value = side; U.uH.value = k; U.uM.value.identity(); U.uEdge.value = bk ? (B.extra ? 0.13 : 0.06) : 0;
    U.uCap.value.setHex(bk ? CAP[bk] : raw === 'none' && CAP[fl] ? CAP[fl] : CAP.stone); U.uEm.value.setHex(raw === 'none' && EM[fl] ? EM[fl] : 0).multiplyScalar(1.2);
    { const L = (e.capsules?.() || []).filter((q) => q.part === 'body' || !q.part).slice(0, 6); for (let i = 0; i < 6; i++) { const q = L[i]; if (q) { U.uIa.value[i].set(q.a.x, q.a.y, q.a.z, q.r * 0.68); U.uIb.value[i].set(q.b.x, q.b.y, q.b.z, 0); } else U.uIa.value[i].set(0, -999, 0, 0); } }
    mesh.parent.add(g);
    // rigid body
    const mine = []; for (const v of P) { const s = _a.subVectors(v, c).dot(n) * side; if (s >= 0) mine.push(v); if (Math.abs(s) < 0.12 * k) mine.push(v.clone().addScaledVector(n, -s * side)); }
    const x = new T.Vector3(); for (const v of mine) x.add(v); x.multiplyScalar(1 / Math.max(1, mine.length)); if (!mine.length) x.copy(c);
    let I = 0; for (const v of mine) I += v.distanceToSquared(x); I = Math.max(0.01, I / Math.max(1, mine.length) * 0.62);
    const pts = new Set(); for (const q of DIRS) { let b = null, bd = -1e9; for (const v of mine) { const w = v.x * q[0] + v.y * q[1] + v.z * q[2]; if (w > bd) { bd = w; b = v; } } if (b) pts.add(b); }
    const H = { g, side, U, x0: x.clone(), x, q: new T.Quaternion(), v: new T.Vector3(), w: new T.Vector3(), I, pts: [...pts].map((v) => v.clone().sub(x)), r: [], still: 0, landed: false, gn: new T.Vector3(0, 1, 0) };
    H.r = H.pts.map(() => new T.Vector3());
    if (flat && side > 0) { H.v.copy(slide).setY(0).multiplyScalar(1.15 * k).addScaledVector(d, 0.35 * k); H.v.y = 0.7; H.w.crossVectors(_b.set(0, 1, 0), H.v).multiplyScalar(1.5 / k); }        // the top slides off the way the blade went
    else if (flat) { H.top = new T.Vector3().crossVectors(_b.set(0, 1, 0), _a.copy(d).addScaledVector(slide, -0.45).setY(0).normalize()); H.w.copy(H.top).multiplyScalar(0.5); }                  // the legs stand a moment, then go over
    else { _a.copy(n).setY(0).normalize().multiplyScalar(side); H.v.copy(_a).multiplyScalar(0.75 * k).addScaledVector(d, 0.2); H.top = new T.Vector3().crossVectors(_b.set(0, 1, 0), _a); H.w.copy(H.top).multiplyScalar(0.9); }   // the sides fall away from each other
    S.halves.push(H);
  }
  mesh.visible = false; splits.push(S); step(S, 0); return true;
}
const gy = (x, z) => { const W = G.world; return W?.groundAt ? W.groundAt(x, z) : W?.heightAt ? W.heightAt(x, z) : 0; };
function ground(H) {   // once a frame: the height under every resting point, and the slope
  const x = H.x.x, z = H.x.z; H.gn.set(gy(x - 0.3, z) - gy(x + 0.3, z), 0.6, gy(x, z - 0.3) - gy(x, z + 0.3)).normalize(); if (H.gn.y < 0.6) H.gn.set(0, 1, 0);
  for (let i = 0; i < H.pts.length; i++) { const r = H.r[i].copy(H.pts[i]).applyQuaternion(H.q); r.h = gy(r.x + x, r.z + z); r.hx = r.x + x; r.hz = r.z + z; }
}
function fall(S, H, dt) {
  if (H.still > 0.35) return; const N = H.gn;
  H.v.y -= 9.8 * dt; const up = _a.set(0, 1, 0).applyQuaternion(H.q).y; if (H.top && up > 0.45 && S.t < 3) H.w.addScaledVector(H.top, (3 + 9 * Math.min(1.6, S.t)) / S.k * dt);   // keeps leaning until it is really going over
  H.x.addScaledVector(H.v, dt); const wl = H.w.length(); if (wl > 1e-5) H.q.premultiply(_q.setFromAxisAngle(_a.copy(H.w).multiplyScalar(1 / wl), Math.min(0.5, wl * dt))).normalize();
  let deep = 0, hit = 0, touch = 0; const P = H.pts, R = H.r;
  for (let i = 0; i < P.length; i++) { const r = R[i].copy(P[i]).applyQuaternion(H.q), dp = (r.x + H.x.x - r.hx) * N.x + (r.y + H.x.y - r.h) * N.y + (r.z + H.x.z - r.hz) * N.z; r.on = dp < 0.004; if (r.on) { touch++; if (-dp > deep) deep = -dp; } }
  if (touch) {
    for (let it = 0; it < 4; it++) for (const r of R) {
      if (!r.on) continue; _a.crossVectors(H.w, r).add(H.v); const vn = _a.dot(N); if (vn >= 0) continue; if (-vn > hit) hit = -vn;
      _b.crossVectors(r, N); const jn = -(vn < -1.2 ? 1.12 : 1) * vn / (1 + _b.lengthSq() / H.I); H.v.addScaledVector(N, jn); H.w.addScaledVector(_b, jn / H.I);
      _a.addScaledVector(N, -vn); const vt = _a.length(); if (vt > 1e-4) { _a.multiplyScalar(-1 / vt); _b.crossVectors(r, _a); const jt = Math.min(0.75 * jn, vt / (1 + _b.lengthSq() / H.I)); H.v.addScaledVector(_a, jt); H.w.addScaledVector(_b, jt / H.I); }
    }
    H.x.addScaledVector(N, Math.max(0, deep - 0.01) * 0.35); const f = Math.exp(-dt * 3.5); H.w.multiplyScalar(f); H.v.x *= f; H.v.z *= f;
    if (!H.landed && hit > 1.1 && S.t > 0.25 && up < 0.75) { H.landed = true; G.audio?.play?.('thud', { pos: H.x, vol: 0.9, pitch: 0.85 }); if (S.kind) G.blood?.landed?.(H.x, S.kind, S.k); }
  }
  H.still = touch > 2 && H.v.lengthSq() < 0.02 && H.w.lengthSq() < 0.05 && (!H.top || up < 0.6 || S.t > 3) ? H.still + dt : 0;
}
function step(S, dt) {
  S.t += dt; const u = Math.max(0, S.t - LIE) / SINK;
  for (const H of S.halves) {
    if (S.t > S.hold) { let t = Math.min(dt, 0.05); if (H.still <= 0.35) ground(H); while (t > 1e-6) { const s = Math.min(t, 1 / 90); fall(S, H, s); t -= s; } }
    const M = H.U.uM.value; _a.copy(H.x0).applyQuaternion(H.q); M.makeRotationFromQuaternion(H.q).setPosition(H.x.x - _a.x, H.x.y - _a.y - u * u * 0.9 * S.k, H.x.z - _a.z);
  }
  if (S.kind && dt > 0 && S.t < 2.4) { S.dripT -= dt; if (S.dripT <= 0) { S.dripT = 0.05 + S.t * 0.07; for (const H of S.halves) G.blood?.drip?.(_a.copy(S.c).applyMatrix4(H.U.uM.value), S.kind, 0.3 * S.k); } }
  if (u >= 1) end(S);
}
function end(S) { const i = splits.indexOf(S); if (i >= 0) splits.splice(i, 1); for (const H of S.halves) { H.g.removeFromParent(); free.push(H.g.material); } S.e.cutDone = true; }   // the real mesh stays hidden until the enemy is removed
export function update(dt) {
  for (let i = splits.length; i--;) step(splits[i], dt);
  for (const k of marks) if (k.t > 0) { k.t -= dt; if (k.t <= 0) k.m.visible = false; else pose1(k); }
}
