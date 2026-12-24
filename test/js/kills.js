// SwordSlash 27 RPG — [kills] every weapon type has its own finishing move (the guided final blow of combat.js):
//   sword       stab through + a twist of the blade          greatsword  runs them through, lifts them up, drops them
//   axe         splits them along the swing                  katana      one fast cut, a breath of silence, then they come apart
//   spear       deep thrust, then thrown off the point       dagger      two quick crossing slashes
//   rapier      a flurry of short stabs and one long lunge
// Clean on purpose: a split body has already turned to light (no wounds, no insides) and fades away within a second.
// API: styleOf(type) ; plan(F, o) -> sets F.times / F.reactAt ; pose(F, t, out) ; split(e, o) ; mark(p, dir, len, hex) ; update(dt)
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
  // smallest possible skinned mesh with the light material
  const tri = new T.BufferGeometry(); tri.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3)); tri.setAttribute('normal', new T.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3)); tri.setAttribute('color', new T.Float32BufferAttribute(new Array(9).fill(1), 3));
  tri.setAttribute('skinIndex', new T.Uint16BufferAttribute(new Array(12).fill(0), 4)); tri.setAttribute('skinWeight', new T.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  for (let i = 0; i < 6; i++) { const m = lightMat(), keep = new T.SkinnedMesh(tri, m), b = new T.Bone(); mats.push(m); free.push(m); keep.add(b); keep.bind(new T.Skeleton([b])); keep.visible = false; keep.frustumCulled = false; keep.userData._gfxProxy = true; keep.name = 'killWarm'; G.scene.add(keep); }   // hidden users, drawn once behind the loading picture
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
  F.times = L.t.map((x) => x * F.sc); F.reactAt = L.react * F.sc; F.clean = !!CUTS[s]; F.sub = -1;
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

/* ---------------- a body of light in two halves ---------------- */
function lightMat() {
  return new T.ShaderMaterial({ vertexColors: true, side: T.DoubleSide, uniforms: { uM: { value: new T.Matrix4() }, uN: { value: new T.Vector3(0, 1, 0) }, uC: { value: new T.Vector3() }, uS: { value: 1 }, uK: { value: 0 }, uF: { value: 0 }, uL: { value: new T.Color(1, 0.7, 0.3) }, uH: { value: 1 } },
    vertexShader: `#include <common>
#include <skinning_pars_vertex>
uniform mat4 uM; varying vec3 vC, vNw, vW, vP;
void main() {
#include <beginnormal_vertex>
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <begin_vertex>
#include <skinning_vertex>
  vec4 w = modelMatrix * vec4(transformed, 1.0); vW = w.xyz; w = uM * w; vP = w.xyz; vNw = mat3(uM) * (mat3(modelMatrix) * objectNormal); vC = color.rgb; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `#include <common>
uniform vec3 uN, uC, uL; uniform float uS, uK, uF, uH; varying vec3 vC, vNw, vW, vP;
float h3(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  float s = dot(vW - uC, uN) * uS; if (s < 0.0) discard;                        // the other half
  vec3 q = vW * 62.0 / uH, f = fract(q) - 0.5; float n = h3(floor(q)) * 0.62 + 0.38 * h3(floor(vW * 21.0 / uH)) + 0.12 - 0.75 * dot(f, f); float th = uF * 1.55 - 0.4; if (n < th && uF > 0.0) discard;   // crumbles into round motes that shrink away
  vec3 N = normalize(vNw), V = normalize(cameraPosition - vP); float rim = 1.0 - abs(dot(N, V));
  vec3 c = vC * (0.35 + 0.5 * max(N.y, 0.0)) * (1.0 - 0.75 * uK) + uL * (uK * (0.22 + 0.9 * rim * rim) + 1.6 * exp(-s * 16.0 / uH) + 1.2 * smoothstep(0.09, 0.0, n - th) * step(0.001, uF));
  if (!gl_FrontFacing) c = uL * 1.5;                                            // filled with light
  gl_FragColor = vec4(c, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
}
/** e: enemy whose model turns to light ; o: { n (cut plane), c (point on it), slide (way the blade went), d (into the target), style } */
export function split(e, o) {
  const mesh = e.model?.mesh; if (!mesh?.isSkinnedMesh || !mesh.parent || !mesh.geometry.attributes.color) return false;
  const h = Math.max(0.8, e.model.height || 1.7), S = { e, mesh, t: 0, T: (e.isBoss ? 1.7 : 1.15) * (o.style === 'katana' ? 1.1 : 1), n: o.n.clone().normalize(), c: o.c.clone(), slide: o.slide.clone(), d: o.d.clone().setY(0).normalize(), k: Math.min(2.4, h / 1.7), foot: e.pos.y, style: o.style, hex: o.hex ?? colorOf(o.style), fx: 0, halves: [] };   // [play] hex
  if (S.n.y < 0) S.n.negate();
  // the target staggered while the blade went through: lay the cut (almost) through the middle of the body as it stands now
  { let best = null, bs = -1; for (const c of e.capsules?.() || []) { if (c.part && c.part !== 'body') continue; const v = c.r * (1 + c.a.distanceTo(c.b)); if (v > bs) { bs = v; best = c; } } if (best) { _a.addVectors(best.a, best.b).multiplyScalar(0.5).sub(S.c); S.c.addScaledVector(S.n, _a.dot(S.n) * 0.9); } }
  S.flat = S.n.y > 0.5;   // lying cut: the top slides off ; standing cut: the sides fall apart
  if (free.length < 2) end(splits[0]);   // three at once is plenty: the oldest is almost gone
  for (const side of [1, -1]) {
    const m = free.pop(), g = new T.SkinnedMesh(mesh.geometry, m); g.bindMode = mesh.bindMode; g.bind(mesh.skeleton, mesh.bindMatrix); g.position.copy(mesh.position); g.quaternion.copy(mesh.quaternion); g.scale.copy(mesh.scale);
    g.userData._gfxProxy = true; g.frustumCulled = false; g.castShadow = g.receiveShadow = false; g.name = 'killHalf'; m.uniforms.uN.value.copy(S.n); m.uniforms.uC.value.copy(S.c); m.uniforms.uS.value = side; m.uniforms.uL.value.set(S.hex); m.uniforms.uH.value = S.k; mesh.parent.add(g); S.halves.push(g);
  }
  mesh.visible = false; splits.push(S); step(S, 0); return true;
}
const _p = {}, _r = {};
function step(S, dt) {
  S.t += dt; const u = Math.min(1, S.t / S.T), k = ease(u * 1.1), fall = u * u;
  if (!_p.v) { _p.v = new T.Vector3(); _p.x = new T.Vector3(); _p.o = new T.Vector3(); _r.q = new T.Quaternion(); _r.m = new T.Matrix4(); _r.s = new T.Vector3(1, 1, 1); }
  S.halves.forEach((g, i) => {
    const side = i ? -1 : 1, U = g.material.uniforms, off = _p.o.copy(S.n).multiplyScalar(side * 0.035 * S.k * Math.min(1, S.t / 0.12)), piv = _p.v, ax = _p.x; let a = 0;
    if (S.flat) {
      if (side > 0) { piv.copy(S.c); ax.crossVectors(S.n, S.slide).normalize(); a = 0.75 * fall; off.addScaledVector(S.slide, 0.75 * S.k * k); off.y += 0.08 * S.k * k - 0.6 * S.k * fall; }
      else { piv.set(S.c.x, S.foot, S.c.z); ax.set(S.d.z, 0, -S.d.x); a = 0.3 * fall; }
    } else {
      piv.set(S.c.x, S.foot, S.c.z).addScaledVector(S.n, 0); ax.copy(S.d); const w = Math.sign((_a.set(0, 1, 0).crossVectors(ax, _a).dot(S.n)) * side) || side; a = w * 0.85 * fall; off.addScaledVector(S.n, side * 0.16 * S.k * k);
    }
    if (ax.lengthSq() < 0.5) ax.set(1, 0, 0);
    // turn about the pivot, then move
    U.uM.value.makeRotationAxis(ax, a); _p.v.applyMatrix4(U.uM.value); const px = S.flat && side > 0 ? S.c.x : S.c.x, py = S.flat && side > 0 ? S.c.y : S.foot, pz = S.c.z;
    U.uM.value.setPosition(px - _p.v.x + off.x, py - _p.v.y + off.y, pz - _p.v.z + off.z);
    U.uK.value = Math.min(1, S.t / 0.16) * 0.8; U.uF.value = u < 0.38 ? 0 : (u - 0.38) / 0.62 * 1.02;
  });
  S.fx -= dt; if (dt > 0 && S.fx <= 0 && u > 0.2 && u < 0.95) { S.fx = 0.07; const r = (S.e.radius || 0.4) * 1.1, h = (S.e.model.height || 1.7) * 0.8; for (let i = 0; i < 2; i++) G.combat?.motes?.(_a.set(S.c.x + (Math.random() - 0.5) * 2 * r, S.foot + 0.15 + Math.random() * h, S.c.z + (Math.random() - 0.5) * 2 * r), 2, S.hex); }
  if (u >= 1) end(S);
}
function end(S) { const i = splits.indexOf(S); if (i >= 0) splits.splice(i, 1); for (const g of S.halves) { g.removeFromParent(); free.push(g.material); } }   // the real mesh stays hidden until the enemy is removed
export function update(dt) {
  for (let i = splits.length; i--;) step(splits[i], dt);
  for (const k of marks) if (k.t > 0) { k.t -= dt; if (k.t <= 0) k.m.visible = false; else pose1(k); }
}
