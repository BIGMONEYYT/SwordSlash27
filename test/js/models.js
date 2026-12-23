// models.js — Helper 1 (World & Art). Procedural weapon / enemy / boss / NPC / avatar models + animation rigs.
// Everything here is original procedural geometry. See docs/RPG_CONTRACT.md "Models API".
import * as THREE from 'three';
import { tex, labelTexture } from './textures.js';

// [anim] clip system; loaded separately so a missing file can never take the models down with it
let ANIM = null; import('./anim.js').then(m => { ANIM = m; }).catch(e => console.warn('[models] anim.js not loaded', e));
let G = null;                         // game (optional)
const V3 = THREE.Vector3;
const RARITY_COL = { common: '#c9c9c9', uncommon: '#5fd35f', rare: '#4aa3ff', epic: '#b765ff', legendary: '#ffb52e' };
const RARITY_IDX = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4 };
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rngFrom(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

// =====================================================================================
// geometry helpers
// =====================================================================================
// merge an array of {geo, mat?(group id), color?, glow?} into one BufferGeometry with groups (keeps uv/normal; adds color)
function mergeParts(parts, { colors = false, extra = null } = {}) {
  let nv = 0, ni = 0;
  for (const p of parts) { const g = p.geo; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const col = colors ? new Float32Array(nv * 3) : null;
  const ex = extra ? Object.fromEntries(Object.entries(extra).map(([k, n]) => [k, new Float32Array(nv * n)])) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  // group by material index so each material is one contiguous range
  const order = parts.map((p, i) => i).sort((a, b) => (parts[a].mat || 0) - (parts[b].mat || 0));
  let vo = 0, io = 0; const groups = []; const c = new THREE.Color();
  for (const i of order) {
    const p = parts[i], g = p.geo, n = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, n * 3), vo * 3);
    if (!g.attributes.normal) g.computeVertexNormals();
    nor.set(g.attributes.normal.array.subarray(0, n * 3), vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), vo * 2);
    if (col) {
      if (p.vcol) { col.set(p.vcol, vo * 3); }
      else { c.set(p.color ?? '#ffffff'); if (p.colorLinear) c.copy(p.colorLinear); for (let k = 0; k < n; k++) { col[(vo + k) * 3] = c.r; col[(vo + k) * 3 + 1] = c.g; col[(vo + k) * 3 + 2] = c.b; } }
    }
    if (ex) for (const k in ex) {
      const sz = extra[k], val = p[k] ?? 0; const arr = ex[k];
      if (val instanceof Float32Array && val.length === n * sz) { arr.set(val, vo * sz); continue; }   // per-vertex data
      for (let q = 0; q < n; q++) for (let s = 0; s < sz; s++) arr[(vo + q) * sz + s] = Array.isArray(val) ? val[s] : val;
    }
    const m = p.mat || 0, start = io;
    if (g.index) { const a = g.index.array; for (let k = 0; k < a.length; k++) idx[io++] = a[k] + vo; }
    else for (let k = 0; k < n; k++) idx[io++] = vo + k;
    const last = groups[groups.length - 1];
    if (last && last.materialIndex === m) last.count += io - start; else groups.push({ start, count: io - start, materialIndex: m });
    vo += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (ex) for (const k in ex) out.setAttribute(k, new THREE.BufferAttribute(ex[k], extra[k]));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  for (const gr of groups) out.addGroup(gr.start, gr.count, gr.materialIndex);
  out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new V3(1, 1, 1), _p = new V3();
// transform helper: geo.applyMatrix4 with pos [x,y,z], rot [x,y,z] euler, scale [x,y,z]|n
function X(geo, pos = [0, 0, 0], rot = [0, 0, 0], scl = 1) {
  _e.set(rot[0], rot[1], rot[2]); _q.setFromEuler(_e);
  if (typeof scl === 'number') _s.set(scl, scl, scl); else _s.set(scl[0], scl[1], scl[2]);
  _m4.compose(_p.set(pos[0], pos[1], pos[2]), _q, _s);
  geo.applyMatrix4(_m4); return geo;
}
// orient a geometry (built along +Y) so it spans from a to b
function between(geo, a, b) {
  const A = new V3(...a), B = new V3(...b), d = B.clone().sub(A), L = d.length();
  geo.scale(1, L, 1); geo.translate(0, L / 2, 0);
  _q.setFromUnitVectors(new V3(0, 1, 0), d.normalize());
  _m4.compose(A, _q, _s.set(1, 1, 1)); geo.applyMatrix4(_m4); return geo;
}
// [u5] LODK < 1 while building a reduced-detail remote player body (segment counts scaled down; 1 = normal everywhere else)
let LODK = 1;
const segK = (n, min = 3) => (LODK === 1 ? n : Math.max(min, Math.round(n * LODK)));
const cyl = (rt, rb, h, seg = 10, hs = 1, open = false) => new THREE.CylinderGeometry(rt, rb, h, segK(seg), hs, open);
const sph = (r, ws = 12, hs = 8) => new THREE.SphereGeometry(r, segK(ws, 4), segK(hs, 3));
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cone = (r, h, seg = 8) => new THREE.ConeGeometry(r, h, seg);
// rounded "capsule-ish" limb between two points with radii r1 -> r2
function limb(a, b, r1, r2 = r1, seg = 9) {
  const g = new THREE.CylinderGeometry(r2, r1, 1, seg, 2, true);
  between(g, a, b);
  return g;
}
// [tex] real-size UVs. boxUV: planar projection on the dominant normal axis, `d` tiles per metre (uniform texel density
// on small fittings whose stock UVs were 0..1 over a few cm). latheUV: keep u (once around), v = height / (circ * vTile).
function boxUV(g, d = STEEL_D) {
  const p = g.attributes.position, n = g.attributes.normal || (g.computeVertexNormals(), g.attributes.normal);
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i)), x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // brushing streaks run along v: keep v = y (weapon length axis) on side faces
    if (ay >= ax && ay >= az) { uv[i * 2] = x * d; uv[i * 2 + 1] = z * d; }
    else if (ax >= az) { uv[i * 2] = z * d; uv[i * 2 + 1] = y * d; }
    else { uv[i * 2] = x * d; uv[i * 2 + 1] = y * d; }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g;
}
function latheUV(g, r, vTile = 1) {
  const p = g.attributes.position, uv = g.attributes.uv, circ = 2 * Math.PI * r * vTile;
  for (let i = 0; i < p.count; i++) uv.setY(i, p.getY(i) / circ);
  uv.needsUpdate = true; return g;
}
// lathe from [[r, y], ...]
function lathe(profile, seg = 16) { return new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(Math.max(0.0001, p[0]), p[1])), segK(seg)); }
// sphere squashed into an ellipsoid
function ell(rx, ry, rz, ws = 12, hs = 9) { return sph(1, ws, hs).scale(rx, ry, rz); }

// ---------- [gfx] baked ambient occlusion (build time, cached per model type) ----------
// Each part is approximated by an ellipsoid (PCA of its vertices). A vertex is occluded by the parts that a few
// points pushed out along its normal fall inside -> dark creases where limbs meet bodies, spike bases, under pauldrons.
// Plus a soft "sky" term (undersides darker). Writes p.vcol (linear rgb) for mergeParts.
const _c1 = new THREE.Color(), _gray = new THREE.Color();
function partEllipsoid(g) {
  const p = g.attributes.position.array, n = p.length / 3;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += p[i * 3]; cy += p[i * 3 + 1]; cz += p[i * 3 + 2]; }
  cx /= n; cy /= n; cz /= n;
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) { const d = [p[i * 3] - cx, p[i * 3 + 1] - cy, p[i * 3 + 2] - cz]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a * 3 + b] += d[a] * d[b] / n; }
  // Jacobi eigen decomposition (3x3 symmetric)
  const A = C.slice(), V = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 8; sweep++) for (const [pp, q] of [[0, 1], [0, 2], [1, 2]]) {
    const apq = A[pp * 3 + q]; if (Math.abs(apq) < 1e-12) continue;
    const th = (A[q * 3 + q] - A[pp * 3 + pp]) / (2 * apq), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
    for (let k = 0; k < 3; k++) { const akp = A[k * 3 + pp], akq = A[k * 3 + q]; A[k * 3 + pp] = c * akp - s * akq; A[k * 3 + q] = s * akp + c * akq; }
    for (let k = 0; k < 3; k++) { const apk = A[pp * 3 + k], aqk = A[q * 3 + k]; A[pp * 3 + k] = c * apk - s * aqk; A[q * 3 + k] = s * apk + c * aqk; }
    for (let k = 0; k < 3; k++) { const vkp = V[k * 3 + pp], vkq = V[k * 3 + q]; V[k * 3 + pp] = c * vkp - s * vkq; V[k * 3 + q] = s * vkp + c * vkq; }
  }
  // surface points of a solid -> var = r^2/3 ; slightly shrunk so touching parts don't over-darken
  const ax = [0, 1, 2].map(k => ({ v: [V[k], V[3 + k], V[6 + k]], r: Math.max(0.004, Math.sqrt(Math.max(0, A[k * 4]) * 3) * 0.92) }));
  return { c: [cx, cy, cz], ax };
}
function bakeAO(parts, o = {}) {
  const E = parts.map(p => (p.glow > 0.5 || p.noOcc) ? null : partEllipsoid(p.geo));
  const reach = o.reach || 0.06, steps = [0.25, 0.6, 1.0], desat = o.desat ?? 0.12;
  parts.forEach((p, pi) => {
    const g = p.geo, pos = g.attributes.position.array, nor = g.attributes.normal.array, n = pos.length / 3;
    const col = new Float32Array(n * 3), occA = new Float32Array(n);
    _c1.set(p.color ?? '#ffffff'); if (p.colorLinear) _c1.copy(p.colorLinear);
    if (!(p.glow > 0)) { const l = _c1.r * 0.3 + _c1.g * 0.55 + _c1.b * 0.15; _c1.lerp(_gray.setRGB(l, l, l), desat); }
    for (let i = 0; i < n; i++) {
      const px = pos[i * 3], py = pos[i * 3 + 1], pz = pos[i * 3 + 2], nx = nor[i * 3], ny = nor[i * 3 + 1], nz = nor[i * 3 + 2];
      let occ = 0;
      for (const d of steps) {
        const qx = px + nx * reach * d, qy = py + ny * reach * d, qz = pz + nz * reach * d;
        for (let j = 0; j < E.length; j++) {
          const e = E[j]; if (!e || j === pi) continue;
          const dx = qx - e.c[0], dy = qy - e.c[1], dz = qz - e.c[2];
          let m = 0;
          for (const a of e.ax) { const t = (dx * a.v[0] + dy * a.v[1] + dz * a.v[2]) / a.r; m += t * t; if (m > 1.6) break; }
          if (m < 1.6) occ += (1 - Math.max(0, m - 0.6)) / steps.length;
        }
      }
      occA[i] = 1 / (1 + occ * 1.6);
    }
    // [tex] no AO blotches: a part that sits wholly inside its neighbours used to go uniformly dark (patchy body segments with
    // hard seams). Normalise each part's occlusion by its own bright end so only real local creases stay dark, and soften them.
    const sorted = Float32Array.from(occA).sort(), ref = Math.max(0.05, sorted[Math.min(n - 1, Math.floor(n * 0.9))]);
    for (let i = 0; i < n; i++) {
      let ao = Math.min(1, occA[i] / ref);
      ao = 0.42 + 0.58 * ao;                                                 // contact darkening only, never black goo
      ao *= 0.8 + 0.2 * Math.min(1, Math.max(0, nor[i * 3 + 1] * 0.6 + 0.6));   // sky visibility: undersides a bit darker
      if (p.glow > 0) ao = 1;
      col[i * 3] = _c1.r * ao; col[i * 3 + 1] = _c1.g * ao; col[i * 3 + 2] = _c1.b * ao;
    }
    p.vcol = col;
  });
  return parts;
}

// =====================================================================================
// materials (shared, cached; never disposed per-instance)
// =====================================================================================
const MATS = new Map();
function mat(key, make) { let m = MATS.get(key); if (!m) { m = make(); m.name = key; MATS.set(key, m); } return m; }
const METALS = {
  steel: { color: '#d0d4da', rough: 0.3, metal: 1 },
  iron: { color: '#8c9096', rough: 0.5, metal: 1 },
  dark: { color: '#4a4d55', rough: 0.32, metal: 1 },
  bronze: { color: '#c08848', rough: 0.35, metal: 1 },
  gold: { color: '#f0c050', rough: 0.22, metal: 1 },
  silver: { color: '#e8ecf2', rough: 0.16, metal: 1 },
  ice: { color: '#bfe8ff', rough: 0.1, metal: 0.35 },
  obsidian: { color: '#2a2030', rough: 0.12, metal: 0.6 },
  bone: { color: '#d9ceb2', rough: 0.6, metal: 0 },
  ember: { color: '#5a3328', rough: 0.4, metal: 0.8 },
};
// [gfx] PBR steel: brushed/scratched normal map + roughness map (smudges, scratches, pits) + polished edge bevels
// (blade vertex colour 1.0 = edge strip -> lower roughness, "edge wear"); reflects scene.environment (sky).
// [tex] every character/weapon map: anisotropy = renderer max (<=16), trilinear mipmaps (no blurry smear at grazing angles)
function maxAniso() { try { return Math.min(16, G?.renderer?.capabilities?.getMaxAnisotropy?.() || 8); } catch (e) { return 8; } }
function ctex(name, opts) {
  const t = tex(name, opts), a = maxAniso();
  if (t.anisotropy !== a) { t.anisotropy = a; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; if (t.image) t.needsUpdate = true; }
  return t;
}
const N_STEEL = new THREE.Vector2(0.5, 0.5);
const STEEL_D = 4.5;     // [tex] steel texel density: tiles per metre (blade, guards, pommels, axe heads all share it)
function steelMaps(m, normalK = 1) {
  m.normalMap = ctex('ch_steel_n'); m.normalScale = N_STEEL.clone().multiplyScalar(normalK);
  m.roughnessMap = ctex('ch_steel_r');
  return m;
}
function edgeWear(m) {   // polished edges / duller flats from the blade's vertex colour
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
#ifdef USE_COLOR
  float edgeK = smoothstep(0.92, 1.0, vColor.r);
  roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.45, edgeK);
#endif`);
  };
  m.customProgramCacheKey = () => 'ss27blade';
  return m;
}
function bladeMat(metal, rarity, polish = 0) {
  const M = METALS[metal] || METALS.steel;
  return mat(`blade|${metal}|${rarity}|${polish}`, () => {
    const r = RARITY_IDX[rarity] || 0;
    const m = new THREE.MeshStandardMaterial({
      color: M.color, metalness: M.metal, roughness: clamp((M.rough - r * 0.03 - polish * 0.05) * 1.55, 0.12, 1),
      map: ctex('ch_steel'), vertexColors: true, envMapIntensity: 1.35,
    });
    return edgeWear(steelMaps(m, M.metal > 0.5 ? 1 : 0.5));
  });
}
function fullerMat(metal, rarity, glow) {
  const M = METALS[metal] || METALS.steel;
  return mat(`fuller|${metal}|${rarity}|${glow || ''}`, () => {
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(M.color).multiplyScalar(0.72), metalness: M.metal, roughness: clamp((M.rough + 0.08) * 1.5, 0, 1),
      map: ctex('ch_steel'), envMapIntensity: 1.2,
    });
    steelMaps(m, 0.8);
    if (glow) { m.emissive = new THREE.Color(glow); m.emissiveIntensity = rarity === 'legendary' ? 2.2 : 1.8; m.emissiveMap = runeTex(rarity === 'legendary' ? 0.35 : 0.0); m.color.multiplyScalar(0.55); }
    return m;
  });
}
const _runes = {};
function runeTex(baseLevel) {      // original angular glyphs for the fuller inlay (epic/legendary)
  if (_runes[baseLevel]) return _runes[baseLevel];
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d');
  const b = Math.round(baseLevel * 255); g.fillStyle = `rgb(${b},${b},${b})`; g.fillRect(0, 0, 64, 256);
  const r = rngFrom(777); g.strokeStyle = '#fff'; g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round';
  for (let k = 0; k < 5; k++) {
    const cy = k * 51 + 25; g.beginPath();
    const n = 3 + Math.floor(r() * 3); let x = 18 + r() * 28, y = cy - 18;
    g.moveTo(x, y);
    for (let i = 0; i < n; i++) { x = clamp(x + (r() - 0.5) * 34, 12, 52); y = clamp(y + 6 + r() * 14, cy - 20, cy + 20); g.lineTo(x, y); }
    g.stroke();
    if (r() < 0.7) { g.beginPath(); g.arc(32, cy + (r() - 0.5) * 16, 4 + r() * 4, 0, Math.PI * 2); g.stroke(); }
    if (r() < 0.5) { g.beginPath(); g.moveTo(14, cy); g.lineTo(50, cy); g.stroke(); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.channel = 1; t.anisotropy = maxAniso();     // [tex] fuller-relative uv1 (the steel maps use real-size uv)
  return (_runes[baseLevel] = t);
}
const _tsuka = {};
function tsukaTex(silk = '#26405e') {             // diamond-wrapped grip (silk over ray-skin)
  if (_tsuka[silk]) return _tsuka[silk];
  // [tex] 256x512: ray-skin nodules in the diamonds + silk braid with individual threads (was 128x256 soft blobs)
  const c = document.createElement('canvas'); c.width = 256; c.height = 512; const g = c.getContext('2d'); const r = rngFrom(4242);
  g.fillStyle = '#ece6d4'; g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 2600; i++) { const x = r() * 256, y = r() * 512, rr = 1.2 + r() * 2.2; const gr = g.createRadialGradient(x - rr * 0.3, y - rr * 0.3, 0, x, y, rr); gr.addColorStop(0, 'rgba(255,255,250,0.9)'); gr.addColorStop(0.7, 'rgba(205,195,170,0.6)'); gr.addColorStop(1, 'rgba(120,110,90,0.5)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); }
  g.lineJoin = 'round';
  for (let k = -1; k < 5; k++) {
    const y = k * 128;
    for (const dir of [1, -1]) {
      g.beginPath(); g.moveTo(0, y + 64 - dir * 64); g.lineTo(128, y + 64); g.lineTo(256, y + 64 - dir * 64);
      g.lineTo(256, y + 64 - dir * 64 + 52 * dir); g.lineTo(128, y + 64 + 52 * dir); g.lineTo(0, y + 64 - dir * 64 + 52 * dir); g.closePath();
      g.fillStyle = silk; g.fill();
      g.save(); g.clip();                                   // silk threads along each band
      for (let q = -60; q < 60; q += 3) { g.strokeStyle = `rgba(${q % 2 ? 255 : 0},${q % 2 ? 255 : 0},${q % 2 ? 255 : 0},0.13)`; g.lineWidth = 1.2; g.beginPath(); g.moveTo(0, y + 64 - dir * 64 + q + 26 * dir); g.lineTo(128, y + 64 + q + 26 * dir); g.lineTo(256, y + 64 - dir * 64 + q + 26 * dir); g.stroke(); }
      g.restore();
      g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 4; g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 1); t.anisotropy = maxAniso();
  return (_tsuka[silk] = t);
}
function fitMat(metal) {        // guard / pommel metal
  const M = METALS[metal] || METALS.iron;
  return mat(`fit|${metal}`, () => steelMaps(new THREE.MeshStandardMaterial({ color: M.color, metalness: M.metal, roughness: clamp((M.rough + 0.05) * 1.6, 0.15, 1), map: ctex('ch_steel'), envMapIntensity: 1.25 }), 0.7));
}
function gripMat(kind, color) {
  return mat(`grip|${kind}|${color}`, () => {
    // [tex] grips carry real-size lathe UVs (u = once around, v = metres / circumference), so the maps tile 1:1 — no stretch
    const t = kind === 'wood' ? ctex('ch_wood') : kind === 'tsuka' ? tsukaTex(color) : ctex('ch_leather');
    const m = new THREE.MeshStandardMaterial({ color: kind === 'tsuka' ? '#ffffff' : new THREE.Color(color).multiplyScalar(kind === 'wood' ? 1 : 1.25), map: t, roughness: kind === 'wood' ? 0.62 : kind === 'cloth' ? 0.92 : 0.68, metalness: 0 });
    if (kind !== 'tsuka') { m.normalMap = ctex(kind === 'wood' ? 'ch_wood_n' : 'ch_leather_n'); m.normalScale = new THREE.Vector2(1, 1); }
    return m;
  });
}
function woodMat(color = '#a77a4c') { return mat(`wood|${color}`, () => new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(1.15), map: ctex('ch_wood'), normalMap: ctex('ch_wood_n'), normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.66, metalness: 0 })); }
function gemMat(color) { return mat(`gem|${color}`, () => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.2, roughness: 0.08, metalness: 0.2 })); }

// =====================================================================================
// WEAPONS
// =====================================================================================
// blade: built along +Y from y=0 (guard) to y=L. Cross-section in X (width) / Z (thickness).
// Each face strip has its own vertices -> crisp bevels, smooth along the length.
// returns BufferGeometry with groups: 0 = body/bevels (vertex colours: edges brighter), 1 = fuller
function bladeGeo(o) {
  const L = o.L, N = o.stations || 28;
  const hw0 = o.w0, hw1 = o.w1 ?? o.w0, tipLen = o.tip ?? 0.18, th0 = o.th, curve = o.curve || 0, leaf = o.leaf || 0;
  const ful = o.fuller, single = !!o.single, ridge = !!o.ridge, bevF = o.bevel ?? 0.42;
  const stations = [];
  for (let i = 0; i <= N; i++) {
    // denser near tip
    const s = i / N; const t = s < 0.7 ? s * (1 - tipLen) / 0.7 : (1 - tipLen) + (s - 0.7) / 0.3 * tipLen;
    let hw = lerp(hw0, hw1, Math.min(t / (1 - tipLen), 1));
    if (leaf) hw *= 1 + leaf * Math.sin(Math.PI * Math.min(t / (1 - tipLen * 0.5), 1)) - leaf * 0.3 * t;
    let th = th0 * (1 - 0.45 * t);
    if (t > 1 - tipLen) { const u = (t - (1 - tipLen)) / tipLen; const k = Math.pow(Math.max(0, 1 - u), o.tipPow ?? 0.85) * (1 + 0.35 * u * (1 - u)); hw *= k; th *= Math.max(k, 0.05) * (0.7 + 0.3 * k); }
    let fw = 0, fd = 0;
    if (ful) { const f = smooth(ful[0], ful[0] + 0.04, t) * (1 - smooth(ful[1] - 0.06, ful[1], t)); fw = hw * (ful[2] ?? 0.3) * (0.4 + 0.6 * f); fd = th * 0.55 * f; }
    const cx = curve ? -curve * L * t * t : 0;
    stations.push({ y: t * L, hw: Math.max(hw, 0.0004), th: Math.max(th, 0.0002), fw, fd, cx, t });
  }
  // section ring points as functions of station -> [x, z, kind] ; kind 0 body, 1 fuller, 2 edge
  let ring;
  if (single) {
    ring = [
      s => [s.hw, 0], s => [-0.3 * s.hw, s.th], s => [-s.hw, s.th * 0.72], s => [-s.hw, -s.th * 0.72], s => [-0.3 * s.hw, -s.th],
    ];
  } else if (ridge) {
    ring = [
      s => [s.hw, 0], s => [s.hw * (1 - bevF), s.th * 0.72], s => [0, s.th], s => [-s.hw * (1 - bevF), s.th * 0.72],
      s => [-s.hw, 0], s => [-s.hw * (1 - bevF), -s.th * 0.72], s => [0, -s.th], s => [s.hw * (1 - bevF), -s.th * 0.72],
    ];
  } else {
    ring = [
      s => [s.hw, 0], s => [s.hw * (1 - bevF), s.th], s => [s.fw, s.th], s => [0, s.th - s.fd], s => [-s.fw, s.th], s => [-s.hw * (1 - bevF), s.th],
      s => [-s.hw, 0], s => [-s.hw * (1 - bevF), -s.th], s => [-s.fw, -s.th], s => [0, -s.th + s.fd], s => [s.fw, -s.th], s => [s.hw * (1 - bevF), -s.th],
    ];
  }
  // strip kinds
  const R = ring.length, kinds = [];
  for (let k = 0; k < R; k++) {
    if (single) kinds.push(k === 0 || k === R - 1 ? 2 : 0);
    else if (ridge) kinds.push(k === 0 || k === 3 || k === 4 || k === 7 ? 2 : 0);
    else kinds.push((k === 0 || k === 5 || k === 6 || k === 11) ? 2 : (ful && (k === 2 || k === 3 || k === 8 || k === 9)) ? 1 : 0);
  }
  const parts = [];
  for (let k = 0; k < R; k++) {
    const pa = ring[k], pb = ring[(k + 1) % R];
    const P = [], U = [], U1 = [], I = [];
    stations.forEach((s, i) => {
      const a = pa(s), b = pb(s);
      P.push(a[0] + s.cx, s.y, a[1], b[0] + s.cx, s.y, b[1]);
      // [tex] uv = real size (same texel density across and along the blade -> no 15:1 smear); uv1 = fuller-relative (runes)
      // bevel strips use their true surface width (x + z), so the steep edge bevels aren't squeezed either
      const ua = (a[0] + Math.sign(a[0] || 1) * Math.abs(a[1]) * 0.5) * STEEL_D, ub = (b[0] + Math.sign(b[0] || 1) * Math.abs(b[1]) * 0.5) * STEEL_D;
      U.push(ua + 0.5, s.y * STEEL_D, ub + 0.5, s.y * STEEL_D);
      if (kinds[k] === 1) { const fw = Math.max(s.fw, 1e-5) * 2; U1.push(a[0] / fw + 0.5, s.y * 3.2, b[0] / fw + 0.5, s.y * 3.2); }
      else U1.push(0, 0, 0, 0);
      if (i < N) { const v = i * 2; I.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setIndex(I); g.computeVertexNormals();
    const uv1 = new Float32Array(U1);
    // make sure normals face outward (winding depends on ring direction)
    const kind = kinds[k];
    const bright = kind === 2 ? 1.0 : kind === 1 ? 0.9 : 0.8;
    parts.push({ geo: g, mat: kind === 1 ? 1 : 0, color: new THREE.Color(bright, bright, bright), uv1 });
  }
  // flat cap at the base (hidden under the guard, but closes the shape)
  const out = mergeParts(parts, { colors: true, extra: { uv1: 2 } });
  out.userData = { stations };
  return out;
}

// extruded 2D shape (in XY), thickness along Z, centred
function extrudeShape(pts, depth, bevel = 0.003, curveSeg = 6) {
  const sh = new THREE.Shape(); sh.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) { const p = pts[i]; if (p.length === 4) sh.quadraticCurveTo(p[0], p[1], p[2], p[3]); else sh.lineTo(p[0], p[1]); }
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: curveSeg });
  g.translate(0, 0, -depth / 2);
  return boxUV(g);   // [tex] uniform real-size steel density (stock extrude side-wall UVs stretch along the outline)
}

const TYPE_DEFAULTS = {
  sword: { length: 0.82, width: 0.052, grip: 0.19, guard: 'cross', pommel: 'wheel', blade: 'straight' },
  greatsword: { length: 1.16, width: 0.068, grip: 0.36, guard: 'wing', pommel: 'scent', blade: 'straight' },
  dagger: { length: 0.27, width: 0.044, grip: 0.11, guard: 'bar', pommel: 'ball', blade: 'leaf' },
  spear: { length: 0.34, width: 0.085, grip: 0, guard: 'none', pommel: 'spike', blade: 'leaf', shaft: 2.0 },
  axe: { length: 0.17, width: 0.13, grip: 0.0, guard: 'none', pommel: 'cap', blade: 'bearded', shaft: 0.78 },
  katana: { length: 0.72, width: 0.032, grip: 0.27, guard: 'disk', pommel: 'cap', blade: 'curved' },
  rapier: { length: 0.96, width: 0.018, grip: 0.15, guard: 'swept', pommel: 'scent', blade: 'needle' },
};
const RARITY_STYLE = {
  common: { metal: 'iron', fit: 'iron', grip: 'leather', gripColor: '#7a5636', accent: null, glow: null },
  uncommon: { metal: 'steel', fit: 'bronze', grip: 'leather', gripColor: '#3f5a2e', accent: '#5fd35f', glow: null },
  rare: { metal: 'steel', fit: 'silver', grip: 'leather', gripColor: '#26405e', accent: '#4aa3ff', glow: null },
  epic: { metal: 'dark', fit: 'silver', grip: 'cloth', gripColor: '#3b2352', accent: '#b765ff', glow: '#a24bff' },
  legendary: { metal: 'silver', fit: 'gold', grip: 'cloth', gripColor: '#5a1a14', accent: '#ffb52e', glow: '#ff9a1e' },
};

// itemDef: {id, type, rarity, level, look:{...}} ; returns {group, gripOffset, secondGrip, base, tip, length, dispose}
// look (all optional): {length, width, grip, guard:'cross'|'wing'|'bar'|'disk'|'swept'|'none', pommel:'wheel'|'ball'|'scent'|'cap'|'spike'|'ring',
//   blade:'straight'|'leaf'|'broad'|'needle'|'curved'|'cleaver'|'flame', metal, fit, gripKind:'leather'|'cloth'|'wood', gripColor, accent, glow,
//   fuller:bool, curve, head:'bearded'|'crescent'|'double' (axe), spearHead:'leaf'|'broad'|'winged', gem:bool}
export function buildWeapon(itemDef = {}, opts = {}) {
  const type = TYPE_DEFAULTS[itemDef.type] ? itemDef.type : (itemDef.weaponType && TYPE_DEFAULTS[itemDef.weaponType] ? itemDef.weaponType : 'sword');
  const rarity = RARITY_STYLE[itemDef.rarity] ? itemDef.rarity : 'common';
  const look = Object.assign({}, TYPE_DEFAULTS[type], RARITY_STYLE[rarity], itemDef.look || {});
  if (itemDef.look?.gripKind == null && itemDef.look?.grip && typeof itemDef.look.grip === 'string') look.grip = TYPE_DEFAULTS[type].grip, look.gripKind = itemDef.look.grip;
  if (typeof look.grip !== 'number') look.grip = TYPE_DEFAULTS[type].grip;
  look.gripKind = look.gripKind || RARITY_STYLE[rarity].grip;
  const upg = opts.upg ?? 0;
  const R = rngFrom(hash(String(itemDef.id || type) + rarity));
  const group = new THREE.Group(); group.name = 'weapon:' + (itemDef.id || type);
  const geos = [];
  const add = (geo, material) => { const m = new THREE.Mesh(geo, material); group.add(m); geos.push(geo); return m; };
  const gripLen = look.grip;
  const accent = look.accent;
  const glow = look.glow || (upg >= 6 && accent) || null;
  let base = new V3(0, 0, 0), tip = new V3(0, 1, 0), secondGrip = null, hitBase = null;
  let gripR = 0.016, gripY = 0;   // [u3] handle radius under the fist + where the fist centre sits on the handle (body.js wraps the fingers)
  const fit = fitMat(look.fit);
  const fitParts = [];  // merged into one mesh

  if (type === 'axe' || type === 'spear') {
    // ---------------- hafted weapons ----------------
    const shaft = look.shaft;
    const bottom = type === 'spear' ? -0.78 : -0.14, top = bottom + shaft;
    const shaftR = type === 'spear' ? 0.0155 : 0.017;
    gripR = shaftR + 0.0045;   // [u3] leather wrap
    const haft = latheUV(lathe([[shaftR * 0.9, bottom], [shaftR, bottom + 0.05], [shaftR * 1.05, (bottom + top) / 2], [shaftR * 0.95, top - 0.05], [shaftR * 0.85, top]], 12), shaftR, 4);   // [tex] wood tile = circ x 4 circ
    add(haft, woodMat(type === 'spear' ? '#b18a5c' : '#9a6c42'));
    // leather wraps at hand positions
    const wraps = [];
    const w1 = lathe([[shaftR + 0.003, -0.08], [shaftR + 0.0045, -0.07], [shaftR + 0.0045, 0.08], [shaftR + 0.003, 0.09]], 12);
    wraps.push({ geo: w1 });
    if (type === 'spear') wraps.push({ geo: lathe([[shaftR + 0.003, -0.55], [shaftR + 0.0045, -0.54], [shaftR + 0.0045, -0.36], [shaftR + 0.003, -0.35]], 12) });
    wraps.forEach(w => latheUV(w.geo, shaftR + 0.0045));
    add(mergeParts(wraps), gripMat('leather', look.gripColor)).userData.noShadow = true;
    // metal bands / butt
    fitParts.push({ geo: lathe([[shaftR * 1.15, bottom - 0.002], [shaftR * 1.25, bottom + 0.01], [shaftR * 1.2, bottom + 0.035], [shaftR * 1.05, bottom + 0.04]], 12) });
    if (type === 'spear') {
      fitParts.push({ geo: X(cone(shaftR * 1.1, 0.07, 10), [0, bottom - 0.035, 0], [Math.PI, 0, 0]) });
      // socket + head
      fitParts.push({ geo: lathe([[shaftR * 1.05, top - 0.12], [shaftR * 1.3, top - 0.1], [shaftR * 1.2, top - 0.02], [shaftR * 0.9, top + 0.03]], 12) });
      for (const yy of [top - 0.11, top - 0.05]) fitParts.push({ geo: X(new THREE.TorusGeometry(shaftR * 1.3, 0.003, 6, 14), [0, yy, 0], [Math.PI / 2, 0, 0]) });
      const sh = look.spearHead || (rarity === 'legendary' || rarity === 'epic' ? 'winged' : R() < 0.5 ? 'leaf' : 'broad');
      const hl = look.length;
      const bg = bladeGeo({ L: hl, w0: look.width * (sh === 'broad' ? 0.5 : 0.32), w1: look.width * (sh === 'broad' ? 0.42 : 0.18), leaf: sh === 'leaf' ? 0.9 : 0.5, th: 0.006, tip: 0.35, ridge: true, stations: 20 });
      bg.translate(0, top + 0.02, 0);
      const bm = add(bg, [bladeMat(look.metal, rarity), fullerMat(look.metal, rarity, glow)]);
      if (sh === 'winged') {
        for (const s of [-1, 1]) fitParts.push({ geo: X(extrudeShape([[0, 0], [0.055, 0.02], [0.07, 0.045], [0.045, 0.032], [0, 0.03]], 0.006, 0.002), [0, top - 0.07, 0], [0, 0, 0], [s, 1, 1]) });
      }
      base.set(0, bottom + 0.1, 0); tip.set(0, top + 0.02 + hl, 0); hitBase = new V3(0, top - 0.02, 0);
      secondGrip = new V3(0, -0.45, 0);
    } else {
      // axe head
      const hy = top - 0.08;
      fitParts.push({ geo: X(box(0.04, 0.085, 0.036), [0, hy, 0]) });     // eye block
      fitParts.push({ geo: X(cone(shaftR * 0.95, 0.025, 10), [0, top + 0.012, 0]) });
      const head = look.head || (rarity === 'legendary' || rarity === 'epic' ? 'double' : rarity === 'rare' ? 'crescent' : 'bearded');
      const W = look.width;
      const bit = (s) => {
        const pts = head === 'bearded'
          ? [[0.015, 0.032], [W * 0.55, 0.036], [W * 0.92, 0.06, W, 0.05], [W * 1.06, -0.01, W * 0.96, -0.085], [W * 0.75, -0.05], [W * 0.45, -0.034], [0.015, -0.03]]
          : [[0.015, 0.028], [W * 0.5, 0.03], [W * 1.02, 0.085, W * 0.98, 0.08], [W * 1.1, 0.0, W * 0.98, -0.08], [W * 1.02, -0.085, W * 0.5, -0.03], [0.015, -0.028]];
        const g = extrudeShape(pts, 0.012, 0.0045, 8);
        // taper: thin out toward the edge
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) { const x = p.getX(i); const k = 1 - 0.75 * smooth(0.02, W * 0.95, x); p.setZ(i, p.getZ(i) * k); }
        g.computeVertexNormals();
        return X(g, [0, hy, 0], [0, 0, 0], [s, 1, 1]);
      };
      const bits = [{ geo: bit(1), color: '#ffffff' }];
      if (head === 'double') bits.push({ geo: bit(-1), color: '#ffffff' });
      else fitParts.push({ geo: X(cone(0.012, 0.05, 6), [-0.045, hy, 0], [0, 0, Math.PI / 2]) });  // back spike
      add(boxUV(mergeParts(bits, { colors: true })), bladeMat(look.metal, rarity, 1));
      if (glow) fitParts.push({ geo: X(sph(0.012, 10, 8), [0, hy, 0.02]), gem: true });
      base.set(0, 0.0, 0); tip.set(W * 0.9, hy, 0); hitBase = new V3(0, hy - 0.06, 0);
    }
  } else {
    // ---------------- hilted blades ----------------
    // grip: lathe along -Y from 0 (guard) to -gripLen
    const gr = type === 'katana' ? 0.0155 : type === 'dagger' ? 0.0135 : type === 'greatsword' ? 0.0165 : 0.0148;
    const gl = gripLen;
    gripR = gr * (type === 'katana' ? 1.04 : 1.06); gripY = -Math.min(0.062, gl * 0.5);   // [u3] fist just below the guard, not through it
    const gp = [[gr * 0.92, -gl], [gr * 1.0, -gl + 0.012], [gr * 1.08, -gl * 0.5], [gr * 1.0, -0.012], [gr * 0.92, 0]];
    const gripG = latheUV(lathe(gp, 14), gr);   // [tex] stock lathe v is per profile point (12 mm and 80 mm spans got the same texture) -> real size
    if (type === 'katana') {        // diamond-wrapped tsuka: oval section
      gripG.scale(0.85, 1, 1.12);
    }
    add(gripG, gripMat(type === 'katana' && !itemDef.look?.gripKind ? 'tsuka' : look.gripKind, look.gripColor)).userData.noShadow = true;   // [gfx] hidden in the fist
    // guard
    const gd = look.guard;
    const wBase = look.width / 2;
    if (gd === 'cross' || gd === 'wing' || gd === 'bar') {
      const span = gd === 'bar' ? 0.055 : gd === 'wing' ? 0.15 : 0.11;
      const up = gd === 'wing' ? 0.035 : 0.006;
      const hgt = gd === 'bar' ? 0.014 : 0.02;
      const pts = [[-span, up + hgt * 0.4], [-span * 0.7, up * 0.25 + hgt * 0.15, -wBase * 1.1, hgt * 0.5], [-wBase * 0.8, hgt * 0.62], [wBase * 0.8, hgt * 0.62],
        [span * 0.7, up * 0.25 + hgt * 0.15, span, up + hgt * 0.4], [span + 0.008, up + hgt * 0.1, span, up - hgt * 0.3], [span * 0.7, -hgt * 0.35, wBase, -hgt * 0.5],
        [-wBase, -hgt * 0.5], [-span * 0.7, -hgt * 0.35, -span, up - hgt * 0.3], [-span - 0.008, up + hgt * 0.1, -span, up + hgt * 0.4]];
      fitParts.push({ geo: X(extrudeShape(pts, gd === 'bar' ? 0.018 : 0.024, 0.0035, 6), [0, -0.004, 0]) });
      // quillon end knobs
      for (const s of [-1, 1]) fitParts.push({ geo: X(sph(gd === 'bar' ? 0.0075 : 0.0105, 10, 8), [s * (span + 0.003), up + hgt * 0.05 - 0.004, 0]) });
      // center block / langet
      fitParts.push({ geo: X(box(wBase * 1.3, 0.03, 0.028), [0, 0.006, 0]) });
    } else if (gd === 'disk') {
      const ov = new THREE.Shape(); ov.absellipse(0, 0, 0.042, 0.036, 0, Math.PI * 2, false, 0);
      const hole = new THREE.Path(); hole.absellipse(0, 0, 0.012, 0.007, 0, Math.PI * 2, true, 0); ov.holes.push(hole);
      // decorative cutouts
      for (const s of [-1, 1]) { const h2 = new THREE.Path(); h2.absellipse(0, s * 0.022, 0.009, 0.005, 0, Math.PI * 2, true, 0); ov.holes.push(h2); }
      const tg = new THREE.ExtrudeGeometry(ov, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.0015, bevelSize: 0.0015, bevelSegments: 2, curveSegments: 24 });
      tg.translate(0, 0, -0.003); tg.rotateX(Math.PI / 2); tg.rotateY(Math.PI / 2);
      fitParts.push({ geo: tg });
      fitParts.push({ geo: X(cyl(0.0165, 0.0175, 0.022, 14), [0, 0.012, 0]) });     // habaki/collar
      fitParts.push({ geo: X(cyl(0.017, 0.016, 0.012, 14), [0, -0.01, 0]) });       // fuchi
    } else if (gd === 'swept') {
      // rapier: rings, quillons, knuckle bow, small cup
      fitParts.push({ geo: X(cyl(0.006, 0.006, 0.2, 8), [0, 0.0, 0], [0, 0, Math.PI / 2]) });
      for (const s of [-1, 1]) fitParts.push({ geo: X(sph(0.009, 10, 8), [s * 0.1, 0, 0]) });
      fitParts.push({ geo: X(new THREE.TorusGeometry(0.035, 0.0035, 6, 22), [0, 0.022, 0], [0, 0, 0]) });
      fitParts.push({ geo: X(new THREE.TorusGeometry(0.035, 0.0035, 6, 22), [0, 0.022, 0], [0, Math.PI / 2, 0]) });
      const bowC = new THREE.CatmullRomCurve3([new V3(0.1, 0, 0), new V3(0.07, -0.012, 0.004), new V3(0.05, -gl * 0.35, 0.006), new V3(0.032, -gl * 0.8, 0.003), new V3(0.0, -gl - 0.004, 0)]);
      fitParts.push({ geo: new THREE.TubeGeometry(bowC, 24, 0.0035, 6, false) });
      fitParts.push({ geo: X(sph(0.032, 16, 8, ), [0, -0.004, 0], [0, 0, 0], [1, 0.32, 1]) });
    }
    // pommel
    const pm = look.pommel, py = -gl;
    if (pm === 'wheel') fitParts.push({ geo: X(lathe([[0.001, -0.012], [0.017, -0.012], [0.024, -0.006], [0.026, 0.0], [0.024, 0.006], [0.017, 0.012], [0.001, 0.012]], 18), [0, py - 0.016, 0], [0, 0, Math.PI / 2], [1, 1, 0.55]) });
    else if (pm === 'ball') fitParts.push({ geo: X(sph(0.016, 14, 10), [0, py - 0.012, 0]) });
    else if (pm === 'scent') fitParts.push({ geo: X(lathe([[0.012, 0.004], [0.017, -0.004], [0.021, -0.02], [0.018, -0.036], [0.008, -0.046], [0.001, -0.05]], 16), [0, py, 0]) });
    else if (pm === 'cap') fitParts.push({ geo: X(lathe([[0.0165, 0.003], [0.018, -0.006], [0.016, -0.014], [0.006, -0.019], [0.001, -0.02]], 14), [0, py, 0], [0, 0, 0], type === 'katana' ? [0.85, 1, 1.12] : 1) });
    else if (pm === 'spike') fitParts.push({ geo: X(cone(0.012, 0.04, 8), [0, py - 0.02, 0], [Math.PI, 0, 0]) });
    else if (pm === 'ring') fitParts.push({ geo: X(new THREE.TorusGeometry(0.018, 0.005, 8, 18), [0, py - 0.02, 0]) });
    // gem in pommel for rare+
    const gemOn = look.gem ?? RARITY_IDX[rarity] >= 2;
    let gemGeo = null;
    if (gemOn && (pm === 'wheel' || pm === 'scent' || pm === 'ball')) gemGeo = X(new THREE.IcosahedronGeometry(0.0085, 1), [0, py - (pm === 'scent' ? 0.024 : 0.015), 0.009 + (pm === 'wheel' ? 0.004 : 0.008)], [0, 0, 0], [1, 1, 0.6]);
    // blade
    const bt = look.blade;
    const L = look.length, W = look.width / 2;
    const p = { L, w0: W, w1: W * 0.78, th: Math.max(0.0035, W * 0.16), tip: 0.15, fuller: [0.02, 0.68, 0.28], bevel: 0.42 };
    if (type === 'greatsword') Object.assign(p, { w1: W * 0.8, th: 0.0068, fuller: [0.1, 0.65, 0.24], tip: 0.12 });
    if (bt === 'leaf') Object.assign(p, { w1: W * 0.7, leaf: 0.25, fuller: null, ridge: true, tip: 0.3 });
    if (bt === 'broad') Object.assign(p, { w1: W * 0.95, tip: 0.1, tipPow: 0.7 });
    if (bt === 'needle') Object.assign(p, { w0: W, w1: W * 0.55, fuller: null, ridge: true, th: W * 0.42, tip: 0.2, bevel: 0.5 });
    if (bt === 'curved' || type === 'katana') Object.assign(p, { single: true, fuller: null, w0: W, w1: W * 0.85, th: 0.0042, curve: look.curve ?? 0.05, tip: 0.1, tipPow: 0.55 });
    if (bt === 'cleaver') Object.assign(p, { w0: W * 1.1, w1: W * 1.25, tip: 0.08, tipPow: 0.5, fuller: [0.04, 0.5, 0.22] });
    if (look.fuller === false) p.fuller = null;
    if (type === 'dagger' && bt !== 'leaf') Object.assign(p, { w1: W * 0.6, tip: 0.35, ridge: true, fuller: null });
    const bgeo = bladeGeo(p);
    const bladeY = gd === 'disk' ? 0.0 : gd === 'swept' ? 0.0 : 0.004;
    if (type === 'katana') bgeo.translate(0, 0.0, 0);
    bgeo.translate(0, bladeY, 0);
    // ricasso for greatswords: simple box under the blade
    add(bgeo, [bladeMat(look.metal, rarity), fullerMat(look.metal, rarity, glow)]);
    if (type === 'greatsword') {
      fitParts.push({ geo: X(cyl(0.014, 0.012, 0.03, 10), [0, -gl * 0.42, 0]) }); // mid grip ring (parrying hook ring)
      for (const s of [-1, 1]) fitParts.push({ geo: X(extrudeShape([[0, 0], [0.028, 0.018, 0.012, 0.045], [0.0, 0.03]], 0.008, 0.002), [s * W * 1.0, 0.13, 0], [0, 0, 0], [s, 1, 1]) }); // parrying lugs
    }
    if (gemGeo) add(gemGeo, gemMat(accent || '#88ccff')).userData.noShadow = true;
    // accent ring under guard (uncommon+)
    if (accent && type !== 'katana') { const ring = X(cyl(gr * 1.18, gr * 1.18, 0.008, 14), [0, -0.012, 0]); add(ring, mat('accent|' + accent, () => new THREE.MeshStandardMaterial({ color: accent, metalness: 0.7, roughness: 0.3, emissive: accent, emissiveIntensity: RARITY_IDX[rarity] >= 3 ? 0.5 : 0.08 }))).userData.noShadow = true; }
    const st = bgeo.userData.stations, last = st[st.length - 1];
    base.set(0, bladeY + 0.02, 0); tip.set(last.cx, bladeY + L, 0);
    if (type === 'greatsword') secondGrip = new V3(0, -gl * 0.72, 0);
    if (type === 'katana') secondGrip = new V3(0, -gl * 0.7, 0);
  }
  if (fitParts.length) add(boxUV(mergeParts(fitParts)), fit);   // [tex] lathe/sphere/cone fittings: uniform real-size steel UVs
  // legendary: soft additive aura along the blade (one extra cheap mesh)
  if (glow && RARITY_IDX[rarity] >= 4) {
    const auraLen = tip.distanceTo(hitBase || base);
    const ag = new THREE.PlaneGeometry(0.09, auraLen); ag.translate(0, auraLen / 2, 0);
    const g2 = ag.clone().rotateY(Math.PI / 2); const both = mergeParts([{ geo: ag }, { geo: g2 }]);
    const dir = tip.clone().sub(hitBase || base).normalize();
    both.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), dir)); both.translate(...(hitBase || base).toArray());
    const aura = add(both, mat('aura|' + glow, () => new THREE.MeshBasicMaterial({ color: glow, map: auraTex(), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })));
    aura.renderOrder = 2; aura.userData.aura = true;
  }
  // [gfx] shadows: blade / fittings / haft cast (gem, accent ring, aura don't — too small, saves shadow draw calls)
  const castOn = opts.shadow !== false;
  group.traverse(o => { if (o.isMesh) { const small = o.userData.aura || o.userData.noShadow; o.castShadow = castOn && !small; o.receiveShadow = true; o.userData.castShadow = o.castShadow; o.userData.receiveShadow = true; } });
  const length = tip.length();
  return {
    group, gripOffset: new V3(0, gripY, 0), gripRadius: gripR, secondGrip, base, tip, hitBase: hitBase || base.clone(), length, type, rarity,
    dispose() { geos.forEach(g => g.dispose()); group.removeFromParent(); },
  };
}
let _aura;
function auraTex() {
  if (_aura) return _aura;
  const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d');
  const gx = g.createLinearGradient(0, 0, 64, 0); gx.addColorStop(0, 'rgba(255,255,255,0)'); gx.addColorStop(0.5, 'rgba(255,255,255,1)'); gx.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gx; g.fillRect(0, 0, 64, 128);
  g.globalCompositeOperation = 'destination-in';
  const gy = g.createLinearGradient(0, 0, 0, 128); gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(0.2, 'rgba(0,0,0,1)'); gy.addColorStop(0.85, 'rgba(0,0,0,0.8)'); gy.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gy; g.fillRect(0, 0, 64, 128);
  _aura = new THREE.CanvasTexture(c); _aura.colorSpace = THREE.SRGBColorSpace; return _aura;
}

// =====================================================================================
// CREATURE RIGS — rigid-skinned SkinnedMesh (1 draw call per creature), procedural animation
// Convention: creature faces +Z, stands on y=0 at its root's origin. Left side = +X.
// =====================================================================================
// [gfx] Surface types for creature / NPC / avatar parts (one material, one draw call per model):
// triplanar detail heights from ch_detail.jpg (R fur strands, G scales/cells, B fibres) in bind-pose space,
// derivative bump mapping (no tangents needed), albedo + roughness variation per surface. Params:
//   chan: rgb weights picking the height channel, f: frequency (1/m), amp: bump depth (m), alb: albedo variation,
//   rv: roughness variation, weave: 1 = procedural cloth weave on top.
// [tex] two packed height maps: ch_detail (R fur strands in locks, G scales/cells, B bark plates + fibres) and
// ch_detail2 (R woven cloth threads, G skin/leather pores + pebble + wrinkles, B metal: hammer dents, scratches, pits).
// chan = weights on detail A rgb, chan2 = weights on detail B rgb. f = tiles per metre (real-size texel density).
const SURF_LIST = ['none', 'skin', 'fur', 'scale', 'bark', 'cloth', 'metal', 'rock', 'moss', 'leather', 'chitin', 'ice', 'bone', 'mail', 'hair', 'wood', 'leaf', 'lava'];
const SURF = Object.fromEntries(SURF_LIST.map((n, i) => [n, i]));
const SURF_P = {
  none: { chan: [0, 0, 0], f: 1, amp: 0, alb: 0, rv: 0 },
  skin: { chan2: [0, 1, 0], f: 9, amp: 0.00035, alb: 0.1, rv: 0.22 },
  fur: { chan: [1, 0, 0], f: 5, amp: 0.0035, alb: 0.55, rv: 0.1 },
  scale: { chan: [0, 1, 0], f: 9, amp: 0.0022, alb: 0.38, rv: 0.25 },
  bark: { chan: [0, 0, 1], f: 2.2, amp: 0.012, alb: 0.6, rv: 0.12 },
  cloth: { chan2: [1, 0, 0], f: 5.5, amp: 0.0006, alb: 0.4, rv: 0.08 },      // ~3 mm homespun threads
  metal: { chan2: [0, 0, 1], f: 3, amp: 0.001, alb: 0.12, rv: 0.8 },
  rock: { chan: [0, 1, 0.6], f: 2.4, amp: 0.012, alb: 0.5, rv: 0.12 },
  moss: { chan: [1, 0, 0.3], f: 10, amp: 0.0025, alb: 0.5, rv: 0.05 },
  leather: { chan2: [0, 1, 0], f: 6, amp: 0.0006, alb: 0.22, rv: 0.3 },
  chitin: { chan: [0, 1, 0], chan2: [0, 0, 0.5], f: 2.2, amp: 0.002, alb: 0.25, rv: 0.45 },
  ice: { chan: [0, 0.6, 0], chan2: [0, 0, 0.5], f: 1.6, amp: 0.003, alb: 0.14, rv: 0.6 },
  bone: { chan: [0, 0, 0.3], chan2: [0, 0.7, 0], f: 6, amp: 0.0008, alb: 0.18, rv: 0.2 },
  mail: { chan: [0, 1, 0], chan2: [0, 0, 0.3], f: 5, amp: 0.0012, alb: 0.4, rv: 0.35 },
  hair: { chan: [1, 0, 0], f: 9, amp: 0.0015, alb: 0.45, rv: 0.15 },
  wood: { chan: [0, 0, 1], f: 6, amp: 0.002, alb: 0.4, rv: 0.1 },
  leaf: { chan: [0, 0.5, 0.5], f: 7, amp: 0.0012, alb: 0.3, rv: 0.1 },
  lava: { chan: [0, 1, 0.3], f: 3, amp: 0.002, alb: 0.3, rv: 0.1, lava: 1 },     // glowing cores: dark crust cells over bright cracks
};
const SURF_U = {
  a: SURF_LIST.map(n => new THREE.Vector4(...(SURF_P[n].chan || [0, 0, 0]), SURF_P[n].f)),
  b: SURF_LIST.map(n => new THREE.Vector4(SURF_P[n].amp, SURF_P[n].alb, SURF_P[n].rv, SURF_P[n].lava || 0)),
  c: SURF_LIST.map(n => new THREE.Vector4(...(SURF_P[n].chan2 || [0, 0, 0]), 0)),
};
function surfId(x) { return typeof x === 'number' ? x : (SURF[x] ?? SURF.skin); }
let _detTex = null, _detTex2 = null;
function detailTex() {
  if (!_detTex) { _detTex = ctex('ch_detail', { srgb: false }); }
  return _detTex;
}
function detailTex2() {
  if (!_detTex2) { _detTex2 = ctex('ch_detail2', { srgb: false }); }
  return _detTex2;
}
function creatureMat(detK = 1) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 1.0, emissive: '#000000' });
  const det = detailTex(), det2 = detailTex2();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.detMap = { value: det }; sh.uniforms.detMap2 = { value: det2 };
    sh.uniforms.surfA = { value: SURF_U.a }; sh.uniforms.surfB = { value: SURF_U.b }; sh.uniforms.surfC = { value: SURF_U.c }; sh.uniforms.detK = { value: detK };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute float glow; attribute vec2 pbr; attribute float surf;
uniform vec4 surfA[${SURF_LIST.length}]; uniform vec4 surfB[${SURF_LIST.length}]; uniform vec4 surfC[${SURF_LIST.length}]; uniform float detK;
varying float vGlow; varying vec2 vPbr; varying vec3 vObjP; varying vec3 vObjN; varying vec4 vSA; varying vec4 vSB; varying vec3 vSC;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vGlow = glow; vPbr = pbr; int si = int(surf + 0.5); vSA = surfA[si]; vSB = surfB[si]; vSC = surfC[si].xyz;
vObjP = position * vSA.w * detK; vObjN = normal;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform sampler2D detMap; uniform sampler2D detMap2;
varying float vGlow; varying vec2 vPbr; varying vec3 vObjP; varying vec3 vObjN; varying vec4 vSA; varying vec4 vSB; varying vec3 vSC;
float detH;
vec3 detBump(vec3 pos, vec3 n, float h, float k) {
  vec3 dpdx = dFdx(pos), dpdy = dFdy(pos);
  float dhx = dFdx(h) * k, dhy = dFdy(h) * k;
  vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 g = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * n - g);
}`)
      .replace('#include <map_fragment>', `
  detH = 0.5;
  if (vSB.x > 0.0) {
    // [tex] sharp triplanar weights (pow 12 + cut) so the three projections don't cross-fade into a blurred ghosted mush
    vec3 tw = pow(abs(normalize(vObjN)), vec3(12.0)); tw = max(tw - 0.02 * (tw.x + tw.y + tw.z), 0.0); tw /= (tw.x + tw.y + tw.z + 1e-5);
    vec3 s = vec3(0.0), s2 = vec3(0.0);
    float wa = vSA.x + vSA.y + vSA.z, wb = vSC.x + vSC.y + vSC.z;
    if (wa > 0.0) s = texture2D(detMap, vObjP.zy).rgb * tw.x + texture2D(detMap, vObjP.xz).rgb * tw.y + texture2D(detMap, vObjP.xy).rgb * tw.z;
    if (wb > 0.0) s2 = texture2D(detMap2, vObjP.zy).rgb * tw.x + texture2D(detMap2, vObjP.xz).rgb * tw.y + texture2D(detMap2, vObjP.xy).rgb * tw.z;
    detH = (dot(s, vSA.xyz) + dot(s2, vSC)) / max(0.001, wa + wb);
    diffuseColor.rgb *= clamp(1.0 + vSB.y * (detH - 0.5) * 2.0, 0.25, 1.6);
  }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vPbr.x + vSB.z * (0.5 - detH) * 0.6, 0.04, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vPbr.y;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  if (vSB.x > 0.0) normal = detBump(-vViewPosition, normal, detH, vSB.x);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float glowK = vSB.w > 0.5 ? (0.12 + 1.9 * smoothstep(0.25, 0.85, 1.0 - detH)) : 1.0;   // lava: crust cells dark, cracks bright
  totalEmissiveRadiance += vColor.rgb * vGlow * glowK;`);
  };
  m.customProgramCacheKey = () => 'ss27creature3';
  return m;
}
function shadowFlags(o, cast = true, recv = true) { o.castShadow = cast; o.receiveShadow = recv; o.userData.castShadow = cast; o.userData.receiveShadow = recv; }
const GEO_CACHE = new Map();   // [gfx] merged + AO-baked creature geometry per model type (shared by all instances)
class Rig {
  constructor() { this.bones = []; this.by = {}; this.parts = []; this.caps = []; this.wpn = null; this.surfMap = {}; this.defSurf = 'skin'; }
  bone(name, parent, x, y, z) { const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); if (parent) this.by[parent].add(b); this.bones.push(b); this.by[name] = b; return b; }
  surfs(map, def) { Object.assign(this.surfMap, map); if (def) this.defSurf = def; return this; }
  // geo in the bone's local rest frame. o: {glow, rough, metal, surf, joint:{dir,len,r,child} | jointHalf:true}
  add(bone, geo, color, o = {}) {
    const surf = o.surf ?? ((o.glow || 0) >= 1.5 ? 'none' : this.surfMap[color] ?? ((o.metal ?? 0) > 0.5 ? 'metal' : this.defSurf));
    this.parts.push({ bone, geo, color, glow: o.glow || 0, pbr: [o.rough ?? 0.85, o.metal ?? 0], surf: surfId(surf), joint: o.joint, jointHalf: o.jointHalf });
    return geo;
  }
  cap(bone, a, b, r, part = 'body') { this.caps.push({ bone, a: new V3(...a), b: new V3(...b), r, part }); }
  weapon(bone, base, tip) { this.wpn = { bone, base: new V3(...base), tip: new V3(...tip) }; }
  build(map, key) {
    const root = this.bones[0], holder = new THREE.Group(); holder.add(root); holder.updateMatrixWorld(true);
    let geo = key ? GEO_CACHE.get(key) : null;
    if (geo) this.parts.forEach(p => p.geo.dispose());
    else {
      const bi = (b) => this.bones.indexOf(b);
      const parts = this.parts.map(p => {
        const b = this.by[p.bone]; if (!b) throw new Error('rig: no bone ' + p.bone);
        const n = p.geo.attributes.position.count, own = bi(b);
        let si = [own, 0, 0, 0], sw = [1, 0, 0, 0];
        // smooth skinning at joints: blend toward the parent bone near the segment start, toward the child near its end
        if ((p.joint || p.jointHalf) && b.parent && b.parent.isBone) {
          const par = bi(b.parent), ch = p.joint?.child ? bi(this.by[p.joint.child]) : -1;
          const SI = new Float32Array(n * 4), SW = new Float32Array(n * 4), pos = p.geo.attributes.position;
          const d = p.joint?.dir || [0, -1, 0], L = p.joint?.len || 0, r = p.joint?.r || 0.05, W = p.joint?.w ?? 0.35;
          for (let i = 0; i < n; i++) {
            let wp = 0.5, wc = 0;
            if (!p.jointHalf) {
              const t = pos.getX(i) * d[0] + pos.getY(i) * d[1] + pos.getZ(i) * d[2];
              wp = W * (1 - smooth(0, r, t));
              if (ch >= 0 && L > 0) wc = W * smooth(L - r, L, t);
            }
            SI[i * 4] = own; SI[i * 4 + 1] = par; SI[i * 4 + 2] = ch >= 0 ? ch : 0;
            SW[i * 4] = 1 - wp - wc; SW[i * 4 + 1] = wp; SW[i * 4 + 2] = wc;
          }
          si = SI; sw = SW;
        }
        p.geo.applyMatrix4(b.matrixWorld);
        return { geo: p.geo, color: p.color, glow: p.glow, pbr: p.pbr, surf: p.surf, skinIndex: si, skinWeight: sw };
      });
      bakeAO(parts, { reach: this.aoReach || 0.07 });
      geo = mergeParts(parts, { colors: true, extra: { glow: 1, pbr: 2, surf: 1, skinIndex: 4, skinWeight: 4 } });
      geo.clearGroups(); parts.forEach(p => p.geo.dispose());
      geo.boundingSphere.radius *= 1.6;
      geo.userData.shared = !!key;
      if (key) GEO_CACHE.set(key, geo);
    }
    const mesh = new THREE.SkinnedMesh(geo, creatureMat(this.detK || 1));
    holder.remove(root); mesh.add(root); mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(this.bones));
    shadowFlags(mesh);
    return mesh;
  }
}
// ---------- part helpers (local to a bone) ----------
const seg = (a, b, r1, r2, n = 9) => limb(a, b, r1, r2 ?? r1, n);
const ball = (p, r, sx = 1, sy = 1, sz = 1, ws = 12, hs = 9) => X(ell(r * sx, r * sy, r * sz, ws, hs), p);
const spike = (p, rot, r, h, n = 6) => { const g = cone(r, h, n); g.translate(0, h / 2, 0); return X(g, p, rot); };
const blk = (p, w, h, d, rot = [0, 0, 0]) => X(box(w, h, d), p, rot);

function humanoid(R, P) {
  const S = P.S || 1;
  const hipH = (P.hipH ?? 0.92) * S, thigh = hipH * 0.5, shin = hipH * 0.46;
  R.bone('hips', null, 0, hipH, 0);
  R.bone('spine', 'hips', 0, 0.12 * S, 0);
  R.bone('chest', 'spine', 0, (P.torso ?? 0.24) * S, 0);
  R.bone('neck', 'chest', 0, (P.neckY ?? 0.24) * S, (P.neckZ ?? 0) * S);
  R.bone('head', 'neck', 0, 0.1 * S, 0);
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) {
    R.bone('ua' + sd, 'chest', s * (P.shoulder ?? 0.2) * S, (P.shoulderY ?? 0.18) * S, 0);
    R.bone('fa' + sd, 'ua' + sd, 0, -(P.arm ?? 0.3) * S, 0);
    R.bone('hand' + sd, 'fa' + sd, 0, -(P.fore ?? 0.27) * S, 0);
    R.bone('th' + sd, 'hips', s * (P.legW ?? 0.1) * S, -0.04 * S, 0);
    R.bone('sh' + sd, 'th' + sd, 0, -thigh, 0);
    R.bone('ft' + sd, 'sh' + sd, 0, -shin, 0);
  }
  return { S, hipH, thigh, shin, arm: (P.arm ?? 0.3) * S, fore: (P.fore ?? 0.27) * S };
}
// generic limbs for humanoids
// [gfx] limb segment with 4 rings + smooth joint skinning (start blends to the parent bone, end to the child)
function jseg(a, b, r1, r2, n, child, w) {
  const g = new THREE.CylinderGeometry(r2, r1, 1, n, 4, true); between(g, a, b);
  const d = new V3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = d.length(); d.normalize();
  return { geo: g, joint: { dir: [d.x, d.y, d.z], len: L, r: Math.min(L * 0.45, Math.max(r1, r2) * 2.2), child, w } };
}
function humanLimbs(R, H, c, o = {}) {
  const S = H.S;
  const J = (bone, j, color, extra = {}) => R.add(bone, j.geo, color, Object.assign({ joint: j.joint }, extra));
  for (const sd of ['L', 'R']) {
    const s = sd === 'L' ? 1 : -1;
    J('th' + sd, jseg([0, 0, 0], [0, -H.thigh, 0], (o.thighR ?? 0.075) * S, (o.kneeR ?? 0.055) * S, 10, 'sh' + sd, 0.3), c.leg);
    J('sh' + sd, jseg([0, 0, 0], [0, -H.shin, 0], (o.kneeR ?? 0.055) * S, (o.ankleR ?? 0.04) * S, 10, 'ft' + sd), c.leg2 || c.leg);
    R.add('sh' + sd, ball([0, 0, 0], (o.kneeR ?? 0.055) * S * 1.05), c.leg2 || c.leg);
    R.add('ft' + sd, blk([0, 0.02 * S, 0.05 * S], 0.09 * S * (o.footW ?? 1), 0.06 * S, 0.2 * S * (o.footL ?? 1)), c.foot || c.leg);
    J('ua' + sd, jseg([0, 0, 0], [0, -H.arm, 0], (o.armR ?? 0.055) * S, (o.elbowR ?? 0.045) * S, 10, 'fa' + sd, 0.25), c.arm);
    R.add('ua' + sd, ball([0, 0, 0], (o.armR ?? 0.055) * S * 1.15), c.shoulder || c.arm);
    J('fa' + sd, jseg([0, 0, 0], [0, -H.fore, 0], (o.elbowR ?? 0.045) * S, (o.wristR ?? 0.035) * S, 10, 'hand' + sd), c.fore || c.arm);
    if (!o.noHands) R.add('hand' + sd, ball([0, -0.04 * S, 0.01 * S], 0.045 * S * (o.handS ?? 1), 0.9, 1.2, 0.8), c.hand || c.arm);
    R.cap('th' + sd, [0, 0, 0], [0, -H.thigh, 0], (o.thighR ?? 0.075) * S + 0.02, 'leg');
    R.cap('sh' + sd, [0, 0, 0], [0, -H.shin, 0], (o.kneeR ?? 0.055) * S + 0.02, 'leg');
    R.cap('ua' + sd, [0, 0, 0], [0, -H.arm, 0], (o.armR ?? 0.055) * S + 0.02, 'arm');
    R.cap('fa' + sd, [0, 0, 0], [0, -H.fore, 0], (o.elbowR ?? 0.045) * S + 0.02, 'arm');
  }
}
function quadruped(R, P) {
  const L = P.len, legH = P.legH, w = P.hipW;
  R.bone('pelvis', null, 0, legH, -L * 0.35);
  R.bone('chest', 'pelvis', 0, P.chestUp ?? 0.05, L * 0.7);
  R.bone('neck', 'chest', 0, P.neckUp ?? 0.08, P.neckF ?? L * 0.15);
  R.bone('head', 'neck', 0, P.headUp ?? 0.06, P.neckLen ?? 0.25);
  R.bone('jaw', 'head', 0, -(P.jawY ?? 0.06), P.jawZ ?? 0.02);
  R.bone('tail1', 'pelvis', 0, 0.04, -0.12);
  R.bone('tail2', 'tail1', 0, 0, -(P.tailSeg ?? 0.3));
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) {
    for (const [fb, par, y0] of [['F', 'chest', P.frontLegY ?? -0.04], ['B', 'pelvis', -0.02]]) {
      const lh = (fb === 'F' ? (P.frontLegH ?? legH) : legH) + y0;
      R.bone('th' + fb + sd, par, s * w, y0, 0);
      R.bone('sh' + fb + sd, 'th' + fb + sd, 0, -lh * 0.5, fb === 'B' ? -0.03 : 0.02);
      R.bone('ft' + fb + sd, 'sh' + fb + sd, 0, -lh * 0.46, 0);
    }
  }
  return { L, legH };
}
function quadLegs(R, Q, c, o = {}) {
  for (const sd of ['L', 'R']) for (const fb of ['F', 'B']) {
    const sh = R.by['sh' + fb + sd].position, ft = R.by['ft' + fb + sd].position;
    const r1 = (fb === 'F' ? o.frontR : o.backR) ?? 0.09;
    { const j = jseg([0, 0.04, 0], [sh.x, sh.y, sh.z], r1 * 1.25, r1 * 0.7, 10, 'sh' + fb + sd, 0.3); R.add('th' + fb + sd, j.geo, c.leg, { joint: j.joint }); }
    R.add('th' + fb + sd, ball([0, 0.02, 0], r1 * 1.3, 1, 1.2, 1.3), c.leg);
    { const j = jseg([0, 0, 0], [ft.x, ft.y, ft.z], r1 * 0.72, r1 * 0.45, 9, 'ft' + fb + sd); R.add('sh' + fb + sd, j.geo, c.leg2 || c.leg, { joint: j.joint }); }
    R.add('sh' + fb + sd, ball([0, 0, 0], r1 * 0.78), c.leg2 || c.leg);
    R.add('ft' + fb + sd, ball([0, 0.02, 0.03], r1 * 0.6, 1, 0.6, 1.4), c.foot || c.leg2 || c.leg);
    if (o.claws) for (const k of [-1, 0, 1]) R.add('ft' + fb + sd, spike([k * r1 * 0.35, 0.0, r1 * 0.7], [Math.PI / 2, 0, 0], r1 * 0.12, r1 * 0.5, 5), o.claws);
    R.cap('th' + fb + sd, [0, 0, 0], [sh.x, sh.y, sh.z], r1 * 1.1, 'leg');
    R.cap('sh' + fb + sd, [0, 0, 0], [ft.x, ft.y, ft.z], r1 * 0.7, 'leg');
  }
}

// ---------- animation ----------
const PI = Math.PI;
const ease = (t) => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
const easeOut = (t) => t < 0 ? 0 : t > 1 ? 1 : 1 - (1 - t) * (1 - t);
function phaseOf(t, wu, strike = 0.16, rec = 0.4) {   // attack phases -> {w: windup 0..1, s: strike 0..1, r: recover 0..1}
  return { w: ease(t / wu), s: easeOut((t - wu) / strike), r: ease((t - wu - strike) / rec) };
}
function poseHumanoid(B, a, t, P, st) {
  const S = P.S || 1, mv = st.moveSpeed;
  const ph = st.cycle * PI * 2;
  if (a === 'idle' || a === 'walk' || a === 'run') {
    const br = Math.sin(t * 2.1);
    B.chest.rotation.x = br * 0.025; B.head.rotation.x = -br * 0.02;
    B.uaL.rotation.z = 0.1 + br * 0.015; B.uaR.rotation.z = -0.1 - br * 0.015;
    B.faL.rotation.x = -0.15; B.faR.rotation.x = -0.15;
    if (P.idleArms) P.idleArms(B, t);
    const run = a === 'run' ? 1 : 0, amp = a === 'idle' ? 0 : run ? 0.75 : 0.42;
    if (amp) {
      B.thL.rotation.x = -Math.sin(ph) * amp; B.thR.rotation.x = Math.sin(ph) * amp;
      B.shL.rotation.x = (Math.sin(ph - 1.7) * 0.5 + 0.5) * amp * 1.5; B.shR.rotation.x = (Math.sin(ph + PI - 1.7) * 0.5 + 0.5) * amp * 1.5;
      B.ftL.rotation.x = -B.thL.rotation.x * 0.4; B.ftR.rotation.x = -B.thR.rotation.x * 0.4;
      B.uaL.rotation.x = Math.sin(ph) * amp * (P.armSwing ?? 0.7); B.uaR.rotation.x = -Math.sin(ph) * amp * (P.armSwing ?? 0.7);
      B.faL.rotation.x = -0.25 - run * 0.9; B.faR.rotation.x = -0.25 - run * 0.9;
      B.hips.position.y += Math.abs(Math.cos(ph)) * 0.035 * S * (1 + run);
      B.hips.rotation.y = Math.sin(ph) * 0.08; B.chest.rotation.y = -Math.sin(ph) * 0.12;
      B.spine.rotation.x = run * 0.22 + 0.04;
    }
    if (P.holdR && a !== 'run') { B.uaR.rotation.x = -0.25 + (amp ? -Math.sin(ph) * amp * 0.25 : 0); B.faR.rotation.x = -0.9; }
    if (P.holdL) { B.uaL.rotation.x = -0.35; B.faL.rotation.x = -1.1; B.uaL.rotation.z = 0.25; }
    return;
  }
  if (a === 'attack' || a === 'attack2') {
    const k = phaseOf(t, st.wu);
    const style = a === 'attack2' ? (P.attack2 || P.attack) : P.attack;
    if (style === 'punch' || style === 'claw') {
      const side = (st.atkN % 2) ? 'L' : 'R', o = side === 'L' ? 'R' : 'L', sg = side === 'L' ? 1 : -1;
      const raise = k.w * (1 - k.s);
      B['ua' + side].rotation.x = -0.6 * raise - 1.5 * k.s * (1 - k.r); B['ua' + side].rotation.z = sg * (0.5 * raise);
      B['fa' + side].rotation.x = -1.7 * raise - 0.2 * k.s;
      B.chest.rotation.y = sg * (0.45 * raise - 0.6 * k.s * (1 - k.r)); B.spine.rotation.x = 0.15 * k.s * (1 - k.r);
      B['ua' + o].rotation.x = 0.3 * raise; B['fa' + o].rotation.x = -0.8;
      B.thL.rotation.x = -0.35 * k.w * (1 - k.r); B.thR.rotation.x = 0.25 * k.w * (1 - k.r); B.shR.rotation.x = 0.3 * k.w * (1 - k.r);
      if (style === 'claw') { B['ua' + side].rotation.x -= 0.9 * raise; B['ua' + side].rotation.z += sg * 0.4 * k.s; }
    } else if (style === 'slam') {
      const raise = k.w * (1 - k.s);
      for (const sd of ['L', 'R']) { const sg = sd === 'L' ? 1 : -1; B['ua' + sd].rotation.x = -2.9 * raise - 0.9 * k.s * (1 - k.r); B['ua' + sd].rotation.z = sg * 0.25 * raise; B['fa' + sd].rotation.x = -0.6 * raise; }
      B.spine.rotation.x = -0.25 * raise + 0.55 * k.s * (1 - k.r); B.chest.rotation.x = 0.2 * k.s * (1 - k.r);
      B.hips.position.y -= 0.12 * S * k.s * (1 - k.r);
      B.thL.rotation.x = -0.4 * k.s * (1 - k.r); B.thR.rotation.x = -0.4 * k.s * (1 - k.r); B.shL.rotation.x = 0.8 * k.s * (1 - k.r); B.shR.rotation.x = 0.8 * k.s * (1 - k.r);
    } else if (style === 'thrust') {
      const raise = k.w * (1 - k.s);
      B.uaR.rotation.x = -0.2 - 0.6 * raise - 1.2 * k.s * (1 - k.r); B.faR.rotation.x = -1.6 * raise - 0.2;
      B.chest.rotation.y = -0.4 * raise + 0.4 * k.s * (1 - k.r); B.spine.rotation.x = 0.2 * k.s * (1 - k.r);
      B.thL.rotation.x = -0.5 * k.s * (1 - k.r); B.shL.rotation.x = 0.4 * k.s * (1 - k.r); B.thR.rotation.x = 0.35 * k.s * (1 - k.r);
      if (P.holdL) { B.uaL.rotation.x = -0.5; B.faL.rotation.x = -1.2; B.uaL.rotation.z = 0.3; }
    } else {   // 'overhead' / 'slash' with right-hand weapon (alternates)
      const diag = (st.atkN % 2) ? 1 : 0;
      const raise = k.w * (1 - k.s);
      B.uaR.rotation.x = -0.3 - 2.3 * raise - 0.3 * k.s * (1 - k.r) + (1 - k.w) * 0.0;
      B.uaR.rotation.z = -0.35 * raise - (diag ? 0.6 : 0) * raise + (diag ? 0.5 : 0) * k.s * (1 - k.r);
      B.faR.rotation.x = -0.7 * raise - 0.6 * (1 - k.w) - 0.15 * k.s;
      B.chest.rotation.y = -0.35 * raise + 0.45 * k.s * (1 - k.r); B.chest.rotation.x = -0.12 * raise + 0.25 * k.s * (1 - k.r);
      B.spine.rotation.x = 0.12 * k.s * (1 - k.r);
      B.thL.rotation.x = -0.45 * k.w * (1 - k.r); B.shL.rotation.x = 0.35 * k.w * (1 - k.r); B.thR.rotation.x = 0.3 * k.w * (1 - k.r);
      if (P.holdL) { B.uaL.rotation.x = -0.45 - 0.2 * raise; B.faL.rotation.x = -1.2; B.uaL.rotation.z = 0.35; }
      else { B.uaL.rotation.x = 0.3 * raise; B.uaL.rotation.z = 0.3; }
    }
    return;
  }
  if (a === 'block') { B.uaR.rotation.x = -1.2; B.uaR.rotation.z = 0.5; B.faR.rotation.x = -1.2; B.uaL.rotation.x = -0.9; B.faL.rotation.x = -1.4; B.uaL.rotation.z = 0.5; B.spine.rotation.x = 0.1; B.thL.rotation.x = -0.3; B.shL.rotation.x = 0.4; return; }
  if (a === 'hit') {
    const f = Math.sin(clamp(t / 0.38, 0, 1) * PI);
    B.spine.rotation.x = -0.32 * f; B.head.rotation.x = -0.35 * f; B.chest.rotation.z = 0.12 * f;
    B.uaL.rotation.z = 0.5 * f; B.uaR.rotation.z = -0.5 * f; B.uaL.rotation.x = -0.3 * f; B.uaR.rotation.x = -0.3 * f;
    B.thL.rotation.x = 0.2 * f; B.shL.rotation.x = 0.3 * f;
    if (P.holdR) { B.faR.rotation.x = -0.8; }
    return;
  }
  if (a === 'die') {
    const k = ease(t / 0.9), k2 = ease((t - 0.3) / 0.8);
    B.hips.rotation.x = -1.45 * k; B.hips.position.y = lerp(B.hips.position.y, (P.lieH ?? 0.18) * S, k);
    B.spine.rotation.x = -0.1 * k; B.head.rotation.x = -0.3 * k2; B.head.rotation.y = 0.5 * k2;
    B.uaL.rotation.z = 1.2 * k2; B.uaR.rotation.z = -1.2 * k2; B.uaL.rotation.x = -0.6 * k2; B.uaR.rotation.x = -0.4 * k2;
    B.thL.rotation.x = 0.3 * k; B.thR.rotation.x = 0.15 * k; B.thL.rotation.z = 0.25 * k; B.thR.rotation.z = -0.25 * k; B.shL.rotation.x = 0.4 * k2;
    return;
  }
  // boss/caster specials
  if (a === 'cast' || a === 'summon' || a === 'shards' || a === 'roar' || a === 'breath') {
    const k = ease(t / 0.5), f = 1 - ease((t - (st.durs[a] || 1.2) + 0.35) / 0.35);
    const both = a === 'summon' || a === 'roar';
    B.uaL.rotation.x = -(both ? 2.6 : 1.4) * k * f; B.uaL.rotation.z = (both ? 0.6 : 0.2) * k * f; B.faL.rotation.x = -0.2 * k;
    if (both || !P.holdR) { B.uaR.rotation.x = -(both ? 2.6 : 0.4) * k * f; B.uaR.rotation.z = -(both ? 0.6 : 0.2) * k * f; }
    else { B.uaR.rotation.x = -0.25; B.faR.rotation.x = -0.9; }
    B.chest.rotation.x = -0.25 * k * f * (both ? 1 : 0.4); B.head.rotation.x = -0.3 * k * f * (both ? 1 : 0.2);
    B.chest.rotation.y = both ? 0 : 0.35 * k * f;
    return;
  }
  if (a === 'slam' || a === 'spikes') { return poseHumanoid(B, 'attack', t, Object.assign({}, P, { attack: 'slam' }), st); }
  if (a === 'blink' || a === 'crouch') { const f = Math.sin(clamp(t / 0.6, 0, 1) * PI); B.hips.position.y -= 0.3 * S * f; B.thL.rotation.x = -1.0 * f; B.thR.rotation.x = -1.0 * f; B.shL.rotation.x = 1.6 * f; B.shR.rotation.x = 1.6 * f; B.ftL.rotation.x = -0.5 * f; B.ftR.rotation.x = -0.5 * f; B.spine.rotation.x = 0.5 * f; return; }
  poseHumanoid(B, 'idle', t, P, st);
}
function poseQuad(B, a, t, P, st) {
  const ph = st.cycle * PI * 2;
  const br = Math.sin(t * 2.4);
  B.chest.rotation.x = br * 0.02; B.neck.rotation.x = -0.1 + br * 0.02; B.tail1.rotation.x = (P.tailUp ?? 0.25); B.tail1.rotation.y = Math.sin(t * 1.3) * 0.25; B.tail2.rotation.y = Math.sin(t * 1.3 - 0.8) * 0.3;
  const leg = (fb, sd, phs, amp, lift) => {
    const p = ph + phs * PI * 2;
    B['th' + fb + sd].rotation.x = -Math.sin(p) * amp;
    B['sh' + fb + sd].rotation.x = (fb === 'F' ? -1 : 1) * Math.max(0, Math.cos(p)) * lift;
    B['ft' + fb + sd].rotation.x = Math.sin(p) * amp * 0.4;
  };
  if (a === 'idle' || a === 'walk' || a === 'run') {
    if (a === 'idle') { B.head.rotation.y = Math.sin(t * 0.6) * 0.3; B.head.rotation.x = Math.sin(t * 0.9) * 0.05; return; }
    const run = a === 'run';
    if (!run) { leg('F', 'L', 0, 0.45, 0.6); leg('B', 'R', 0.05, 0.45, 0.6); leg('F', 'R', 0.5, 0.45, 0.6); leg('B', 'L', 0.55, 0.45, 0.6); B.pelvis.position.y += Math.abs(Math.sin(ph * 2)) * 0.02; B.pelvis.rotation.z = Math.sin(ph) * 0.04; }
    else {
      leg('F', 'L', 0, 0.85, 1.0); leg('F', 'R', 0.12, 0.85, 1.0); leg('B', 'L', 0.5, 0.8, 0.9); leg('B', 'R', 0.62, 0.8, 0.9);
      B.chest.rotation.x = Math.sin(ph) * 0.12; B.pelvis.rotation.x = -Math.sin(ph) * 0.1; B.pelvis.position.y += Math.sin(ph * 2) * 0.05 * (P.S || 1);
      B.neck.rotation.x = -0.25 + Math.sin(ph) * 0.1; B.tail1.rotation.x = (P.tailUp ?? 0.25) * 0.3;
    }
    B.head.rotation.y = 0;
    return;
  }
  if (a === 'attack' || a === 'attack2' || a === 'sweep') {
    const k = phaseOf(t, st.wu, 0.16, 0.45), raise = k.w * (1 - k.s), hitk = k.s * (1 - k.r);
    if (P.attack === 'charge') {   // head low, thrust + toss
      B.pelvis.position.z -= 0.15 * raise; B.pelvis.position.z += 0.5 * hitk * (P.S || 1);
      B.chest.rotation.x = 0.35 * raise - 0.25 * hitk; B.neck.rotation.x = 0.4 * raise - 0.6 * hitk; B.head.rotation.x = 0.2 * raise - 0.5 * hitk;
      for (const sd of ['L', 'R']) { B['thB' + sd].rotation.x = 0.3 * raise - 0.4 * hitk; B['shB' + sd].rotation.x = 0.4 * raise; B['thF' + sd].rotation.x = -0.2 * raise + 0.4 * hitk; }
    } else if (a === 'sweep') {   // tail / body sweep
      const sgn = (st.atkN % 2) ? 1 : -1;
      B.pelvis.rotation.y = sgn * (-0.3 * raise + 0.9 * hitk); B.tail1.rotation.y = sgn * (0.5 * raise - 1.2 * hitk); B.tail2.rotation.y = sgn * (-0.8 * hitk);
      B.chest.rotation.y = sgn * (0.2 * raise - 0.5 * hitk); B.neck.rotation.y = sgn * (0.3 * hitk);
    } else {   // lunge + bite / claw
      B.pelvis.position.z -= 0.12 * raise * (P.S || 1); B.pelvis.position.z += 0.4 * hitk * (P.S || 1);
      B.pelvis.position.y += 0.08 * raise * (P.S || 1);
      B.chest.rotation.x = -0.3 * raise + 0.2 * hitk; B.neck.rotation.x = -0.3 * raise + 0.35 * hitk;
      B.jaw.rotation.x = 0.7 * raise * 0.5 + 0.8 * Math.sin(clamp(k.s, 0, 1) * PI) * (1 - k.r);
      for (const sd of ['L', 'R']) { B['thF' + sd].rotation.x = -0.7 * raise + 0.3 * hitk; B['shF' + sd].rotation.x = -0.6 * raise; B['thB' + sd].rotation.x = 0.25 * raise - 0.2 * hitk; }
      if (P.clawAtk) { B.thFL.rotation.x = -1.4 * raise + 0.6 * hitk; B.shFL.rotation.x = -0.9 * raise; }
    }
    return;
  }
  if (a === 'breath') {
    const k = ease(t / 0.45), f = 1 - ease((t - (st.durs.breath || 2) + 0.4) / 0.4);
    B.neck.rotation.x = 0.15 * k * f; B.head.rotation.x = 0.1 * k * f; B.jaw.rotation.x = 0.75 * k * f + Math.sin(t * 20) * 0.03 * f;
    B.chest.rotation.x = -0.1 * k * f; B.neck.rotation.y = Math.sin(t * 1.5) * 0.35 * k * f;
    return;
  }
  if (a === 'slam' || a === 'roar' || a === 'summon' || a === 'spikes') {   // rear up and stomp
    const dur = st.durs[a] || 1.6, up = ease(t / (dur * 0.45)), dn = ease((t - dur * 0.5) / 0.15), r = ease((t - dur * 0.7) / (dur * 0.3));
    const lift = up * (1 - dn);
    B.pelvis.rotation.x = -0.55 * lift * (1 - r); B.chest.rotation.x = -0.2 * lift; B.neck.rotation.x = -0.35 * lift + 0.3 * dn * (1 - r); B.jaw.rotation.x = 0.6 * lift;
    for (const sd of ['L', 'R']) { B['thF' + sd].rotation.x = -1.2 * lift; B['shF' + sd].rotation.x = -1.0 * lift; B['thB' + sd].rotation.x = 0.55 * lift * (1 - r); }
    return;
  }
  if (a === 'hit') { const f = Math.sin(clamp(t / 0.35, 0, 1) * PI); B.pelvis.position.z -= 0.1 * f; B.neck.rotation.x = -0.4 * f; B.head.rotation.z = 0.2 * f; B.chest.rotation.z = 0.08 * f; return; }
  if (a === 'die') {
    const k = ease(t / 0.8), k2 = ease((t - 0.25) / 0.7);
    B.pelvis.rotation.z = 1.45 * k; B.pelvis.position.y = lerp(B.pelvis.position.y, P.lieH ?? 0.3, k);
    B.neck.rotation.x = 0.3 * k2; B.neck.rotation.y = 0.4 * k2; B.jaw.rotation.x = 0.3 * k2;
    for (const sd of ['L', 'R']) for (const fb of ['F', 'B']) { B['th' + fb + sd].rotation.x = (fb === 'F' ? -0.4 : 0.4) * k2; B['sh' + fb + sd].rotation.x = 0.3 * k2; }
    B.tail1.rotation.x = -0.2 * k; B.tail1.rotation.y = 0.6 * k2;
    return;
  }
  poseQuad(B, 'idle', t, P, st);
}
function poseInsect(B, a, t, P, st) {
  const ph = st.cycle * PI * 2, br = Math.sin(t * 3);
  B.body.position.y += br * 0.006;
  const legs = ['1L', '2L', '3L', '1R', '2R', '3R'], grp = { '1L': 0, '2R': 0, '3L': 0, '1R': 1, '2L': 1, '3R': 1 };
  const moving = a === 'walk' || a === 'run', amp = a === 'run' ? 0.45 : 0.3;
  for (const l of legs) {
    const sg = l[1] === 'L' ? 1 : -1;
    const p = ph + grp[l] * PI;
    B['leg' + l].rotation.y = moving ? Math.sin(p) * amp * sg : 0;
    B['leg' + l].rotation.z = sg * (moving ? Math.max(0, Math.cos(p)) * 0.35 : 0);
  }
  B.mandL.rotation.y = 0.15 + Math.sin(t * 5) * 0.05; B.mandR.rotation.y = -0.15 - Math.sin(t * 5) * 0.05;
  if (a === 'attack' || a === 'attack2') {
    const k = phaseOf(t, st.wu, 0.15, 0.4), raise = k.w * (1 - k.s), hitk = k.s * (1 - k.r);
    B.body.rotation.x = -0.35 * raise + 0.15 * hitk; B.body.position.z += 0.3 * hitk;
    B.head.rotation.x = -0.2 * raise + 0.25 * hitk;
    B.mandL.rotation.y = 0.15 + 0.6 * raise - 0.7 * hitk; B.mandR.rotation.y = -0.15 - 0.6 * raise + 0.7 * hitk;
    B.leg1L.rotation.z = 0.8 * raise; B.leg1R.rotation.z = -0.8 * raise;
  } else if (a === 'hit') { const f = Math.sin(clamp(t / 0.35, 0, 1) * PI); B.body.rotation.x = 0.15 * f; B.body.position.z -= 0.1 * f; }
  else if (a === 'die') { const k = ease(t / 0.8); B.body.rotation.z = PI * 0.95 * k; B.body.position.y = lerp(B.body.position.y, 0.35, k); for (const l of legs) B['leg' + l].rotation.z = (l[1] === 'L' ? 1 : -1) * (0.6 + Math.sin(t * 14) * 0.2 * (1 - ease(t / 2))) * k; }
}

// creature wrapper: handles animation state, blending, flash, capsules, weapon segment
function makeCreature(typeId, R, P) {
  const mesh = R.build(P.map, P.cacheKey ?? typeId);
  const root = new THREE.Group(); root.name = 'enemy:' + typeId; root.add(mesh);
  const B = R.by, bones = R.bones;
  const rest = bones.map(b => b.position.clone());
  const snap = bones.map(() => new THREE.Quaternion()), snapP = bones.map(() => new V3());
  const def = G?.data?.ENEMIES?.[typeId] || {};
  const wu = def.windup ?? P.windup ?? 0.7;
  const durs = Object.assign({ attack: wu + 0.6, attack2: wu + 0.6, hit: 0.38, die: 1.4, slam: 1.6, breath: 2.2, summon: 1.4, shards: 1.1, cast: 1.1, roar: 1.6, spikes: 1.5, blink: 0.6, sweep: wu + 0.6, block: 0.6 }, P.durs || {});
  const hitTimes = { attack: wu + 0.08, attack2: wu + 0.08, sweep: wu + 0.08, slam: (P.durs?.slam ?? 1.6) * 0.55, spikes: (P.durs?.spikes ?? 1.5) * 0.55, breath: 0.45, shards: 0.5, cast: 0.5, summon: 0.7 };
  const st = { anim: 'idle', t: 0, blend: 1, cycle: 0, moveSpeed: 0, wu, durs, atkN: 0, flash: 0 };
  const caps = R.caps.map(c => ({ a: new V3(), b: new V3(), r: c.r * (P.capScale || 1), part: c.part, def: c }));
  const wpn = R.wpn ? { base: new V3(), tip: new V3() } : null;
  const mat = mesh.material;
  const pose = P.pose;
  const lookTarget = new V3(); let looking = false;
  // [anim] premade clips (AnimationMixer) for humanoid / four-legged rigs; `pose` stays as the fallback and for specials without a clip
  const clipKind = P.noClips ? null : pose === poseHumanoid ? 'human' : pose === poseQuad ? 'quad' : null;
  let drv = null, byClip = false, lookY = 0; P.wuTime = wu;
  const shopArms = typeId.startsWith('npc:') && (P.idleArms || P.extra);
  function tryDriver() {
    if (drv || !clipKind || !ANIM?.clips?.[clipKind]) return;
    try { drv = ANIM.makeDriver(clipKind, { bones, legH: rest[0].y, P, typeId, key: P.cacheKey ?? typeId, weaponDir: R.wpn ? new V3().subVectors(R.wpn.tip, R.wpn.base) : null }); } catch (e) { console.warn('[models] clips off for', typeId, e); }
    if (!drv) { if (ANIM.clips[clipKind]) P.noClips = true; return; }
    byClip = st.anim === 'idle' || !!drv.setAnim(st.anim); st.blend = 1;
  }
  const self = {
    get clips() { return !!drv; }, strike() { drv?.strike(); },
    root, mesh, typeId, height: P.height, radius: P.radius, weapon: wpn, durations: durs, hitTimes, windup: wu, bones: B,
    get anim() { return st.anim; }, get animTime() { return st.t; },
    setAnim(name, t) {
      if (name === st.anim && t == null) return;
      if (name === 'attack' || name === 'attack2') st.atkN++;
      for (let i = 0; i < bones.length; i++) { snap[i].copy(bones[i].quaternion); snapP[i].copy(bones[i].position); }
      if (drv) {   // [anim] the mixer cross-fades clip -> clip; only clip <-> built-in pose changes blend from the snapshot
        const was = byClip, how = drv.setAnim(name); byClip = !!how;
        const carry = name === 'strike' && (st.anim === 'attack' || st.anim === 'attack2'), t0 = st.t;
        st.anim = name; st.t = carry ? t0 : (t || 0); if (!was || !how || how === 'snap') st.blend = 0;
        return;
      }
      if (name === 'strike') { if (st.anim === 'attack' || st.anim === 'attack2') { st.t = Math.max(st.t, wu); return; } name = 'attack'; }   // [anim] was unknown -> the swing snapped back to idle
      st.anim = name; st.t = t || 0; st.blend = name === 'die' ? 0.3 : 0;
    },
    setMoveSpeed(v) { st.moveSpeed = v; },
    flash(k = 1) { st.flash = Math.max(st.flash, k); },
    lookAt(p) { if (p) { lookTarget.copy(p); looking = true; } else looking = false; },
    update(dt) {
      st.t += dt;
      const sp = st.anim === 'run' ? (P.runCycle ?? 1.6) : (P.walkCycle ?? 1.0);
      // [polish] gait cycles/s = ground speed / stride, with the stride measured from the pose itself (calibrateStride):
      // planted feet now move backward exactly as fast as the body moves forward (no skating / moonwalking).
      const strd = st.anim === 'run' ? (cal.run || P.stride || 1.2) : (cal.walk || P.stride || 1.2);
      st.cycle += dt * (st.moveSpeed > 0 ? Math.max(0.35, st.moveSpeed / strd) : sp);
      for (let i = 0; i < bones.length; i++) { bones[i].rotation.set(0, 0, 0); bones[i].position.copy(rest[i]); }
      if (!drv) tryDriver();
      if (drv && byClip) {
        drv.update(dt, st.moveSpeed, root.rotation.y);
        if (shopArms && st.anim === 'idle' && st.moveSpeed < 0.1) { for (const n of (P.idleArms ? ['uaL', 'faL', 'uaR', 'faR'] : ['uaR', 'faR'])) B[n].quaternion.identity(); if (P.idleArms) { B.uaL.rotation.z = 0.12; B.uaR.rotation.z = -0.12; P.idleArms(B, st.t); } }
      } else pose(B, st.anim, st.t, P, st);
      if (P.extra) P.extra(B, st.anim, st.t, P, st);
      if (B.head) {   // head yaw toward target (local), eased in and out  [anim]
        let ty = 0;
        if (looking && st.anim !== 'die') { root.updateMatrixWorld(true); const l = B.head.parent.worldToLocal(_lv.copy(lookTarget)); ty = clamp(Math.atan2(l.x, l.z), -0.9, 0.9) * 0.8; }
        lookY += (ty - lookY) * Math.min(1, dt * 6); if (Math.abs(lookY) > 1e-3) B.head.rotation.y += lookY;
      }
      if (st.blend < 1) {
        st.blend = Math.min(1, st.blend + dt / (st.anim === 'hit' ? 0.1 : 0.22)); const k = ease(st.blend);   // [gfx] softer cross-fades
        for (let i = 0; i < bones.length; i++) { _tq.copy(bones[i].quaternion); bones[i].quaternion.slerpQuaternions(snap[i], _tq, k); bones[i].position.lerpVectors(snapP[i], bones[i].position, k); }
      }
      if (st.flash > 0) { st.flash = Math.max(0, st.flash - dt * 5); mat.emissive.setRGB(st.flash * 0.9, st.flash * 0.75, st.flash * 0.6); }
      root.updateMatrixWorld(true);
      if (wpn) { const wb = B[R.wpn.bone].matrixWorld; wpn.base.copy(R.wpn.base).applyMatrix4(wb); wpn.tip.copy(R.wpn.tip).applyMatrix4(wb); }
    },
    capsules() {
      for (const c of caps) { const m = B[c.def.bone].matrixWorld; c.a.copy(c.def.a).applyMatrix4(m); c.b.copy(c.def.b).applyMatrix4(m); }
      return caps;
    },
    dispose() { drv?.dispose(); mesh.skeleton.dispose(); if (!mesh.geometry.userData.shared) mesh.geometry.dispose(); mat.dispose(); root.removeFromParent(); },
  };
  const cal = calibrateStride(P.cacheKey ?? typeId, root, B, bones, rest, pose, P, st);   // [polish]
  self.update(0);
  return self;
}
const _lv = new V3(), _tq = new THREE.Quaternion();
// [polish] measure how far a foot sweeps (front-to-back, in the creature's own frame) over one walk / run cycle.
// During stance (half the cycle) the planted foot travels that sweep backwards relative to the body, so the body must
// advance 2 * sweep per cycle: that is the stride. Cached per creature type (pose code is deterministic).
const STRIDES = {};
const _cw = new V3();
function calibrateStride(key, root, B, bones, rest, pose, P, st) {
  if (STRIDES[key]) return STRIDES[key];
  const feet = bones.filter(b => /^(ft|leg)/.test(b.name) && !b.children.some(c => /^(ft|leg)/.test(c.name)));   // leaf leg bones (feet)
  const out = { walk: 0, run: 0 };
  if (!feet.length) return (STRIDES[key] = out);
  const save = { anim: st.anim, cycle: st.cycle, mv: st.moveSpeed };
  const pos = root.position.clone(), rot = root.quaternion.clone(), scl = root.scale.clone();
  root.position.set(0, 0, 0); root.quaternion.identity(); root.scale.set(1, 1, 1);
  for (const an of ['walk', 'run']) {
    const lo = feet.map(() => 1e9), hi = feet.map(() => -1e9);
    st.anim = an; st.moveSpeed = 1;
    for (let i = 0; i < 32; i++) {
      st.cycle = i / 32;
      for (let k = 0; k < bones.length; k++) { bones[k].rotation.set(0, 0, 0); bones[k].position.copy(rest[k]); }
      pose(B, an, 1.0, P, st); if (P.extra) P.extra(B, an, 1.0, P, st);
      root.updateMatrixWorld(true);
      feet.forEach((f, k) => { const tp = P.footTip?.(f.name); if (tp) f.localToWorld(_cw.set(tp[0], tp[1], tp[2])); else f.getWorldPosition(_cw); lo[k] = Math.min(lo[k], _cw.z); hi[k] = Math.max(hi[k], _cw.z); });
    }
    let sw = 0; feet.forEach((f, k) => { sw += hi[k] - lo[k]; }); sw /= feet.length;
    out[an] = sw > 0.04 ? 2 * sw : 0;   // 0 -> fall back to the hand-set P.stride
  }
  for (let k = 0; k < bones.length; k++) { bones[k].rotation.set(0, 0, 0); bones[k].position.copy(rest[k]); }
  root.position.copy(pos); root.quaternion.copy(rot); root.scale.copy(scl); root.updateMatrixWorld(true);
  st.anim = save.anim; st.cycle = save.cycle; st.moveSpeed = save.mv;
  return (STRIDES[key] = out);
}

// =====================================================================================
// ENEMY DEFINITIONS
// =====================================================================================
const ENEMY_BUILDERS = {};
ENEMY_BUILDERS.mossling = () => {
  const R = new Rig(), c = { body: '#4f6b2a', moss: '#6f8f36', leaf: '#7fae3a', skin: '#5a7a34', dark: '#2a3a16', wood: '#6a4a2a', eye: '#ffe066' };
  const P = { S: 0.66, hipH: 0.6, torso: 0.2, neckY: 0.2, shoulder: 0.2, arm: 0.26, fore: 0.24, legW: 0.12 };
  R.surfs({ [c.body]: 'moss', [c.moss]: 'moss', [c.leaf]: 'leaf', [c.skin]: 'bark', [c.dark]: 'bark', [c.wood]: 'wood', '#bcb8a0': 'bone' }, 'bark');
  const H = humanoid(R, P), S = H.S;
  humanLimbs(R, H, { leg: c.skin, arm: c.skin, foot: c.dark, hand: c.skin }, { thighR: 0.12, kneeR: 0.095, ankleR: 0.08, armR: 0.08, elbowR: 0.065, wristR: 0.06, handS: 1.5, footL: 1.3, footW: 1.5 });
  // pot-bellied mossy body
  R.add('spine', ball([0, 0.07 * S, 0.03 * S], 0.24 * S, 1, 1.15, 1.0), c.body);
  R.add('hips', ball([0, 0.02 * S, 0], 0.2 * S, 1.1, 0.8, 0.95), c.body);
  R.add('chest', ball([0, 0.06 * S, 0], 0.19 * S, 1.05, 0.9, 0.9), c.moss);
  for (let i = 0; i < 7; i++) { const a = i / 7 * PI * 2; R.add('chest', ball([Math.cos(a) * 0.15 * S, 0.12 * S + Math.sin(i * 2) * 0.03, Math.sin(a) * 0.13 * S], 0.07 * S, 1, 0.7, 1, 8, 6), i % 2 ? c.moss : c.leaf); }
  // big round head with leaf ears, glowing eyes, wide mouth
  R.add('head', ball([0, 0.16 * S, 0.02 * S], 0.25 * S, 1.1, 0.95, 1), c.skin);
  for (const s of [1, -1]) {
    R.add('head', X(ell(0.05 * S, 0.22 * S, 0.012 * S, 8, 6), [s * 0.27 * S, 0.24 * S, 0], [0.2, 0, s * -1.0]), c.leaf);
    R.add('head', ball([s * 0.09 * S, 0.2 * S, 0.21 * S], 0.05 * S, 1, 0.8, 0.6), c.eye, { glow: 2.5 });
    R.add('head', ball([s * 0.09 * S, 0.245 * S, 0.21 * S], 0.06 * S, 1.2, 0.35, 0.6), c.dark);
  }
  R.add('head', X(ell(0.13 * S, 0.025 * S, 0.05 * S, 10, 6), [0, 0.06 * S, 0.21 * S]), c.dark);
  for (let i = 0; i < 5; i++) R.add('head', spike([(i - 2) * 0.06 * S, 0.38 * S, -0.02 * S], [(i % 2) * 0.3 - 0.2, 0, (i - 2) * 0.35], 0.04 * S, 0.18 * S, 5), i % 2 ? c.leaf : c.moss);
  // spiked club in right hand (along +Z then up)
  const club = [seg([0, -0.06, 0], [0, -0.06, 0.55], 0.025, 0.05, 8), ball([0, -0.06, 0.58], 0.085, 1, 1, 1.3)];
  club.forEach(g => R.add('handR', g, c.wood));
  for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2; R.add('handR', spike([Math.cos(a) * 0.07, -0.06 + Math.sin(a) * 0.07, 0.56], [Math.sin(a) * -1.57 * 0 + (Math.PI / 2) * 0, 0, a - PI / 2], 0.018, 0.07, 4), '#bcb8a0'); }
  R.weapon('handR', [0, -0.06, 0.12], [0, -0.06, 0.66]);
  R.cap('chest', [0, -0.15 * S, 0], [0, 0.15 * S, 0], 0.22 * S, 'body'); R.cap('head', [0, 0.12 * S, 0], [0, 0.2 * S, 0], 0.26 * S, 'head');
  return makeCreature('mossling', R, Object.assign(P, { pose: poseHumanoid, attack: 'overhead', holdR: true, height: 0.95, radius: 0.4, stride: 0.6, walkCycle: 1.4, runCycle: 2.4 }));
};
function wolf(typeId, c, o = {}) {
  const R = new Rig(), S = o.S || 1;
  R.surfs({ [c.fur]: 'fur', [c.fur2]: 'fur', [c.belly]: 'fur', [c.dark]: 'skin', [c.claw]: 'chitin', [c.spike]: o.spikeGlow ? 'ice' : 'bark', '#f2ecd8': 'bone' }, 'fur');
  const Q = quadruped(R, { len: 1.1 * S, legH: 0.62 * S, hipW: 0.13 * S, neckF: 0.2 * S, neckUp: 0.12 * S, neckLen: 0.26 * S, headUp: 0.04 * S, tailSeg: 0.32 * S, frontLegH: 0.66 * S });
  quadLegs(R, Q, { leg: c.fur, leg2: c.fur2, foot: c.dark }, { frontR: 0.07 * S, backR: 0.08 * S, claws: c.claw });
  // body: deep chest, tucked belly
  R.add('pelvis', ball([0, 0.02 * S, 0.05 * S], 0.2 * S, 1, 0.95, 1.25), c.fur);
  R.add('pelvis', X(ell(0.19 * S, 0.21 * S, 0.42 * S, 12, 9), [0, 0.04 * S, 0.38 * S]), c.fur);
  R.add('chest', ball([0, 0.0, 0.0], 0.25 * S, 1, 1.12, 1.15), c.fur);
  R.add('chest', ball([0, -0.08 * S, 0.1 * S], 0.16 * S, 0.9, 1, 1), c.belly || c.fur2);
  // ruff of fur around the neck
  for (let i = 0; i < 8; i++) { const a = i / 8 * PI * 2; R.add('neck', spike([Math.cos(a) * 0.12 * S, Math.sin(a) * 0.12 * S + 0.02, 0.02 * S], [-1.9, 0, a - PI / 2], 0.06 * S, 0.2 * S, 5), c.fur2); }
  R.add('neck', seg([0, 0, 0], [0, 0.06 * S, 0.27 * S], 0.14 * S, 0.1 * S), c.fur);
  // head: skull + snout + ears + eyes
  R.add('head', ball([0, 0.02 * S, 0.02 * S], 0.13 * S, 1, 0.9, 1.1), c.fur);
  R.add('head', X(seg([0, 0, 0], [0, -0.03 * S, 0.22 * S], 0.075 * S, 0.045 * S, 8), [0, 0.0, 0.08 * S]), c.fur2);
  R.add('head', ball([0, -0.025 * S, 0.31 * S], 0.03 * S), c.dark);
  for (const s of [1, -1]) {
    R.add('head', spike([s * 0.07 * S, 0.1 * S, -0.01 * S], [-0.25, 0, s * -0.35], 0.045 * S, 0.13 * S, 4), c.fur);
    R.add('head', ball([s * 0.06 * S, 0.04 * S, 0.12 * S], 0.022 * S, 1, 0.7, 0.8), c.eye, { glow: 3 });
  }
  R.add('jaw', X(seg([0, 0, 0], [0, -0.0, 0.2 * S], 0.05 * S, 0.03 * S, 7), [0, 0.0, 0.08 * S]), c.fur2);
  for (const s of [1, -1]) { R.add('jaw', spike([s * 0.03 * S, 0.02 * S, 0.24 * S], [0, 0, 0], 0.008 * S, 0.035 * S, 4), '#f2ecd8'); R.add('head', spike([s * 0.035 * S, -0.06 * S, 0.27 * S], [PI, 0, 0], 0.009 * S, 0.04 * S, 4), '#f2ecd8'); }
  // tail
  R.add('tail1', seg([0, 0, 0], [0, 0, -0.32 * S], 0.07 * S, 0.08 * S), c.fur);
  R.add('tail2', seg([0, 0, 0], [0, 0, -0.3 * S], 0.08 * S, 0.02 * S), c.fur2);
  // spikes along the spine (thorns / ice)
  for (let i = 0; i < 7; i++) { const z = i / 6; R.add(z < 0.5 ? 'pelvis' : 'chest', spike([0, 0.2 * S, (z < 0.5 ? z * 0.8 : (z - 0.5) * 0.6 - 0.1) * S], [-0.5, 0, (i % 2 ? 0.25 : -0.25)], 0.035 * S, (0.14 + 0.08 * Math.sin(i)) * S * (o.spikeS || 1), 5), c.spike, { glow: o.spikeGlow || 0, rough: o.spikeRough ?? 0.6 }); }
  R.cap('pelvis', [0, 0.03 * S, 0], [0, 0.03 * S, 0.7 * S], 0.22 * S, 'body'); R.cap('chest', [0, 0, -0.1 * S], [0, 0, 0.15 * S], 0.26 * S, 'body');
  R.cap('head', [0, 0, 0], [0, -0.02 * S, 0.28 * S], 0.12 * S, 'head');
  return makeCreature(typeId, R, { pose: poseQuad, height: 1.0 * S, radius: 0.45 * S, map: 'fur', stride: 1.4 * S, walkCycle: 1.3, runCycle: 2.2, tailUp: 0.2, S, lieH: 0.25 * S, capScale: 1 });
}
ENEMY_BUILDERS.thornwolf = () => wolf('thornwolf', { fur: '#4a5040', fur2: '#6a6a50', belly: '#7a7458', dark: '#1a1a14', eye: '#9dff6a', claw: '#d8d0b8', spike: '#5a7a2a' }, { S: 1 });
ENEMY_BUILDERS.frostfang = () => wolf('frostfang', { fur: '#c8d4e0', fur2: '#eef4fa', belly: '#ffffff', dark: '#3a4a5a', eye: '#6ad8ff', claw: '#a8d8f8', spike: '#9fe0ff' }, { S: 1.18, spikeS: 1.4, spikeGlow: 0.6, spikeRough: 0.1 });
ENEMY_BUILDERS.bramblehog = () => {
  const R = new Rig(), S = 1, c = { hide: '#5a4030', hide2: '#7a5a40', dark: '#2a1c14', thorn: '#6a7a32', tusk: '#f0e8d0', eye: '#ff5a2a' };
  R.surfs({ [c.hide]: 'fur', [c.hide2]: 'fur', [c.dark]: 'skin', [c.thorn]: 'bark', '#4a5a22': 'bark', '#4a6a2a': 'moss', [c.tusk]: 'bone', '#a07060': 'skin' }, 'fur');
  const Q = quadruped(R, { len: 1.0, legH: 0.45, hipW: 0.17, neckF: 0.12, neckUp: 0.02, neckLen: 0.2, headUp: -0.02, tailSeg: 0.12, frontLegH: 0.47, jawY: 0.08, jawZ: 0.06 });
  quadLegs(R, Q, { leg: c.hide, leg2: c.hide2, foot: c.dark }, { frontR: 0.08, backR: 0.09 });
  R.add('pelvis', ball([0, 0.06, 0.1], 0.3, 1, 0.95, 1.15), c.hide);
  R.add('pelvis', X(ell(0.32, 0.33, 0.45, 12, 9), [0, 0.1, 0.45]), c.hide);
  R.add('chest', ball([0, 0.06, -0.02], 0.36, 1, 1.05, 1.0), c.hide);
  R.add('neck', ball([0, 0.04, 0.12], 0.25, 1, 0.95, 1), c.hide2);
  R.add('head', X(seg([0, 0, 0], [0, -0.06, 0.32], 0.17, 0.1, 10), [0, 0.0, 0.0]), c.hide2);
  R.add('head', X(cyl(0.09, 0.1, 0.05, 12), [0, -0.07, 0.34], [PI / 2, 0, 0]), '#a07060');
  for (const s of [1, -1]) {
    R.add('head', ball([s * 0.04, -0.07, 0.365], 0.018), c.dark);
    R.add('head', ball([s * 0.11, 0.06, 0.12], 0.028), c.eye, { glow: 3 });
    R.add('head', spike([s * 0.14, 0.12, 0.0], [-0.4, 0, s * -0.6], 0.05, 0.12, 4), c.hide);
    // curved tusks from the jaw
    R.add('jaw', X(spike([0, 0, 0], [0, 0, 0], 0.025, 0.2, 6), [s * 0.08, 0.02, 0.22], [-0.5, 0, s * -0.5]), c.tusk, { rough: 0.4 });
  }
  R.add('jaw', X(seg([0, 0, 0], [0, -0.0, 0.22], 0.08, 0.06, 8), [0, 0.0, 0.05]), c.hide2);
  // bramble thorns: dense back crest
  const r = rngFrom(17);
  for (let i = 0; i < 26; i++) { const t = r(); const bone = t < 0.55 ? 'pelvis' : 'chest'; const z = t < 0.55 ? t / 0.55 * 0.7 : (t - 0.55) / 0.45 * 0.3; const x = (r() - 0.5) * 0.4; R.add(bone, spike([x, 0.3 + (0.2 - Math.abs(x)) * 0.3, z], [-0.35 + (r() - 0.5) * 0.5, 0, -x * 2], 0.03, 0.18 + r() * 0.16, 4), r() < 0.5 ? c.thorn : '#4a5a22'); }
  for (let i = 0; i < 6; i++) R.add('pelvis', ball([(r() - 0.5) * 0.4, 0.28, r() * 0.8], 0.09, 1, 0.6, 1, 8, 6), '#4a6a2a');
  R.add('tail1', seg([0, 0, 0], [0, -0.08, -0.12], 0.025, 0.015, 5), c.hide);
  R.cap('pelvis', [0, 0.08, 0], [0, 0.08, 0.6], 0.34, 'body'); R.cap('chest', [0, 0.05, -0.1], [0, 0.05, 0.1], 0.36, 'body'); R.cap('head', [0, 0, 0], [0, -0.05, 0.32], 0.17, 'head');
  return makeCreature('bramblehog', R, { pose: poseQuad, attack: 'charge', height: 0.95, radius: 0.55, map: 'fur', stride: 1.2, walkCycle: 1.6, runCycle: 2.8, tailUp: -0.3, S: 1, lieH: 0.32 });
};
ENEMY_BUILDERS.ashcrawler = () => {
  const R = new Rig(), c = { shell: '#1c1616', shell2: '#2e2420', glow: '#ff6a1a', leg: '#241c1a', mand: '#3a2a20' };
  R.surfs({ [c.shell]: 'chitin', [c.shell2]: 'chitin', [c.leg]: 'chitin', [c.mand]: 'chitin' }, 'chitin');
  R.bone('body', null, 0, 0.55, 0);
  R.bone('head', 'body', 0, 0.02, 0.62);
  R.bone('mandL', 'head', 0.1, -0.06, 0.2); R.bone('mandR', 'head', -0.1, -0.06, 0.2);
  const legZ = [0.35, 0.0, -0.35];
  legZ.forEach((z, i) => { for (const [s, sd] of [[1, 'L'], [-1, 'R']]) { R.bone('leg' + (i + 1) + sd, 'body', s * 0.32, -0.08, z); } });
  // segmented carapace: thorax + domed abdomen with glowing cracks
  R.add('body', X(ell(0.46, 0.3, 0.62, 16, 10), [0, 0.12, -0.35]), c.shell, { rough: 0.35, metal: 0.2 });
  R.add('body', X(ell(0.4, 0.24, 0.32, 14, 9), [0, 0.08, 0.25]), c.shell2, { rough: 0.4 });
  for (let i = 0; i < 4; i++) { const z = -0.72 + i * 0.2, k = Math.sqrt(Math.max(0.05, 1 - ((z + 0.35) / 0.62) ** 2)); R.add('body', X(new THREE.TorusGeometry(1, 0.035, 6, 24, PI), [0, 0.12, z], [0, 0, 0], [0.47 * k, 0.31 * k, 1]), c.glow, { glow: 2.2 }); }
  R.add('body', X(box(0.03, 0.02, 1.1), [0, 0.42, -0.3]), c.glow, { glow: 2.5 });
  for (let i = 0; i < 6; i++) R.add('body', spike([(i % 2 ? 0.18 : -0.18), 0.32, -0.7 + i * 0.18], [-0.8, 0, (i % 2 ? -0.4 : 0.4)], 0.04, 0.16, 4), c.shell2, { rough: 0.3 });
  R.add('head', X(ell(0.25, 0.16, 0.2, 12, 8), [0, 0, 0.04]), c.shell2, { rough: 0.35 });
  for (const s of [1, -1]) R.add('head', ball([s * 0.12, 0.05, 0.17], 0.035), c.glow, { glow: 4 });
  R.add('mandL', X(spike([0, 0, 0], [PI / 2, 0, 0], 0.04, 0.28, 5), [0, 0, 0], [0, -0.4, 0]), c.mand, { rough: 0.3 });
  R.add('mandR', X(spike([0, 0, 0], [PI / 2, 0, 0], 0.04, 0.28, 5), [0, 0, 0], [0, 0.4, 0]), c.mand, { rough: 0.3 });
  for (const sd of ['L', 'R']) for (let i = 1; i <= 3; i++) {
    const s = sd === 'L' ? 1 : -1;
    const knee = [s * 0.34, 0.14, (2 - i) * 0.1], foot = [s * 0.56, -0.5, (2 - i) * 0.2];
    R.add('leg' + i + sd, seg([0, 0, 0], knee, 0.075, 0.06, 7), c.leg, { rough: 0.4 });
    R.add('leg' + i + sd, seg(knee, foot, 0.06, 0.025, 6), c.leg, { rough: 0.4 });
    R.add('leg' + i + sd, spike(foot, [PI, 0, 0], 0.025, 0.06, 4), c.mand, { rough: 0.4 });
    R.add('leg' + i + sd, ball(knee, 0.05), c.glow, { glow: 1.2 });
  }
  R.cap('body', [0, 0.1, -0.7], [0, 0.1, 0.3], 0.42, 'body'); R.cap('head', [0, 0, 0], [0, 0, 0.2], 0.2, 'head');
  return makeCreature('ashcrawler', R, { pose: poseInsect, height: 0.9, radius: 0.7, stride: 0.9, walkCycle: 1.6, runCycle: 2.6, footTip: (n) => [n.endsWith('L') ? 0.56 : -0.56, -0.5, (2 - +n[3]) * 0.2] });   // [polish] footTip: leg bones pivot at the hip, the foot is at the leg end
};
ENEMY_BUILDERS.cinderimp = () => {
  const R = new Rig(), c = { skin: '#7a1e14', skin2: '#3a0e0a', horn: '#1a1412', glow: '#ffaa3a', wing: '#4a1410', blade: '#2a2224' };
  R.surfs({ [c.skin]: 'scale', [c.skin2]: 'scale', [c.horn]: 'chitin', [c.wing]: 'skin', [c.blade]: 'ice' }, 'scale');
  const P = { S: 0.7, hipH: 0.86, torso: 0.22, shoulder: 0.17, arm: 0.3, fore: 0.28, legW: 0.09 };
  const H = humanoid(R, P), S = H.S;
  R.bone('wingL', 'chest', 0.08 * S, 0.12 * S, -0.1 * S); R.bone('wingR', 'chest', -0.08 * S, 0.12 * S, -0.1 * S);
  R.bone('tail', 'hips', 0, -0.02 * S, -0.08 * S);
  humanLimbs(R, H, { leg: c.skin, leg2: c.skin2, arm: c.skin, fore: c.skin2, foot: c.horn, hand: c.skin2 }, { thighR: 0.06, kneeR: 0.045, ankleR: 0.03, armR: 0.045, elbowR: 0.035, wristR: 0.03 });
  R.add('spine', ball([0, 0.05 * S, 0], 0.13 * S, 1, 1.2, 0.85), c.skin2);
  R.add('chest', ball([0, 0.06 * S, 0], 0.17 * S, 1.1, 1, 0.85), c.skin);
  R.add('chest', ball([0, 0.06 * S, 0.11 * S], 0.06 * S, 1, 1, 0.5), c.glow, { glow: 3 });   // ember heart
  R.add('head', ball([0, 0.1 * S, 0.02 * S], 0.14 * S, 0.95, 1.05, 1), c.skin);
  R.add('head', X(ell(0.08 * S, 0.05 * S, 0.06 * S), [0, 0.03 * S, 0.11 * S]), c.skin2);
  for (const s of [1, -1]) {
    R.add('head', X(spike([0, 0, 0], [0, 0, 0], 0.035 * S, 0.22 * S, 6), [s * 0.08 * S, 0.2 * S, -0.02 * S], [-0.6, 0, s * -0.5]), c.horn, { rough: 0.4 });
    R.add('head', ball([s * 0.05 * S, 0.12 * S, 0.12 * S], 0.022 * S, 1.2, 0.6, 0.6), c.glow, { glow: 4 });
    R.add('head', spike([s * 0.13 * S, 0.1 * S, 0], [0, 0, s * -1.4], 0.03 * S, 0.1 * S, 4), c.skin);
  }
  // bat wings: arm bone + membrane
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) {
    R.add('wing' + sd, seg([0, 0, 0], [s * 0.45 * S, 0.25 * S, -0.05 * S], 0.02 * S, 0.012 * S, 5), c.horn);
    const g = new THREE.BufferGeometry();
    const pts = [[0, 0, 0], [s * 0.45 * S, 0.25 * S, -0.05 * S], [s * 0.55 * S, -0.1 * S, -0.08 * S], [s * 0.3 * S, -0.25 * S, -0.06 * S], [s * 0.1 * S, -0.2 * S, -0.03 * S]];
    const P2 = []; for (let k = 1; k < pts.length - 1; k++) P2.push(...pts[0], ...pts[k], ...pts[k + 1], ...pts[0], ...pts[k + 1], ...pts[k]);
    g.setAttribute('position', new THREE.Float32BufferAttribute(P2, 3)); g.computeVertexNormals(); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(P2.length / 3 * 2), 2));
    R.add('wing' + sd, g, c.wing);
  }
  R.add('tail', seg([0, 0, 0], [0, -0.1 * S, -0.35 * S], 0.03 * S, 0.01 * S, 5), c.skin2);
  R.add('tail', spike([0, -0.1 * S, -0.35 * S], [-1.9, 0, 0], 0.03 * S, 0.08 * S, 4), c.glow, { glow: 2 });
  // jagged obsidian blade in the right hand
  const bl = extrudeShape([[-0.02, 0], [0.025, 0], [0.03, 0.18], [0.015, 0.22], [0.035, 0.32], [0.0, 0.46], [-0.02, 0.3], [-0.03, 0.12]], 0.012, 0.004);
  R.add('handR', X(bl, [0, -0.05, 0.02], [PI / 2, 0, 0]), c.blade, { rough: 0.15, metal: 0.5 });
  R.add('handR', X(box(0.1, 0.02, 0.03), [0, -0.05, 0.02]), c.glow, { glow: 1.5 });
  R.weapon('handR', [0, -0.05, 0.05], [0, -0.05, 0.48]);
  R.cap('chest', [0, -0.1 * S, 0], [0, 0.15 * S, 0], 0.16 * S, 'body'); R.cap('head', [0, 0.05 * S, 0], [0, 0.15 * S, 0], 0.14 * S, 'head');
  return makeCreature('cinderimp', R, Object.assign(P, {
    pose: poseHumanoid, attack: 'slash', holdR: true, fly: true, height: 1.15, radius: 0.35, stride: 0.7,
    extra(B, a, t) { const f = a === 'die' ? 0 : 1; B.hips.position.y += (0.35 + Math.sin(t * 3.2) * 0.07) * S * f * (a === 'die' ? 0 : 1); const fl = Math.sin(t * 14); B.wingL.rotation.y = (0.4 + fl * 0.6) * f; B.wingR.rotation.y = -(0.4 + fl * 0.6) * f; B.wingL.rotation.z = fl * 0.2 * f; B.wingR.rotation.z = -fl * 0.2 * f; if (a !== 'die') { B.thL.rotation.x += -0.3; B.thR.rotation.x += -0.1; B.shL.rotation.x += 0.6; B.shR.rotation.x += 0.4; } B.tail.rotation.y = Math.sin(t * 2) * 0.4; },
  }));
};
ENEMY_BUILDERS.slagbrute = () => {
  const R = new Rig(), c = { rock: '#3a3230', rock2: '#55463e', glow: '#ff7a20', iron: '#2a2628' };
  R.surfs({ [c.rock]: 'rock', [c.rock2]: 'rock', '#b8400c': 'lava', [c.iron]: 'metal' }, 'rock');   // [tex] molten core: crust + cracks R.detK = 0.8; R.aoReach = 0.1;
  const P = { S: 1.32, hipH: 0.8, torso: 0.28, neckY: 0.28, neckZ: 0.08, shoulder: 0.34, shoulderY: 0.16, arm: 0.36, fore: 0.36, legW: 0.15 };
  const H = humanoid(R, P), S = H.S;
  humanLimbs(R, H, { leg: c.rock, leg2: c.rock2, arm: c.rock, fore: c.rock2, foot: c.rock, hand: c.rock2 }, { thighR: 0.12, kneeR: 0.1, ankleR: 0.09, armR: 0.13, elbowR: 0.1, wristR: 0.09, noHands: true, footW: 1.6, footL: 1.3 });
  const r = rngFrom(31);
  // massive slag torso: lumpy rocks with glowing seams between
  R.add('spine', ball([0, 0.08 * S, 0], 0.24 * S, 1.1, 1, 0.9), '#b8400c', { glow: 0.9 });
  R.add('chest', ball([0, 0.1 * S, -0.02 * S], 0.34 * S, 1.22, 0.92, 0.86), '#b8400c', { glow: 0.8 });
  for (let i = 0; i < 22; i++) { const a = r() * PI * 2, y = (r() - 0.3) * 0.4; R.add('chest', X(new THREE.DodecahedronGeometry(0.16 * S * (0.7 + r() * 0.6), 0), [Math.cos(a) * 0.3 * S, 0.1 * S + y * S, Math.sin(a) * 0.26 * S], [r() * 3, r() * 3, 0]), r() < 0.5 ? c.rock : c.rock2, { rough: 0.9 }); }
  for (let i = 0; i < 8; i++) { const a = r() * PI * 2; R.add('spine', X(new THREE.DodecahedronGeometry(0.11 * S, 0), [Math.cos(a) * 0.2 * S, 0.06 * S, Math.sin(a) * 0.18 * S], [r() * 3, r() * 3, 0]), c.rock); }
  // shoulder boulders
  for (const sd of ['L', 'R']) { R.add('ua' + sd, X(new THREE.DodecahedronGeometry(0.17 * S, 0), [0, 0.05 * S, 0], [0.3, 0.5, 0.2]), c.rock2); R.add('ua' + sd, ball([0, -0.18 * S, 0.0], 0.06 * S), c.glow, { glow: 2 }); }
  // huge fists
  for (const sd of ['L', 'R']) { R.add('handR' === 'hand' + sd ? 'handR' : 'hand' + sd, X(new THREE.DodecahedronGeometry(0.16 * S, 1), [0, -0.1 * S, 0.02 * S], [0, 0, 0], [1, 1.1, 1]), c.rock2); R.add('hand' + sd, ball([0, -0.14 * S, 0.12 * S], 0.06 * S, 1.4, 0.5, 0.5), c.glow, { glow: 2.2 }); }
  // small head sunk between shoulders, glowing eyes and mouth
  R.add('head', X(new THREE.DodecahedronGeometry(0.15 * S, 0), [0, 0.05 * S, 0.02 * S]), c.rock);
  for (const s of [1, -1]) R.add('head', ball([s * 0.05 * S, 0.07 * S, 0.13 * S], 0.025 * S, 1.3, 0.6, 0.5), '#ffd080', { glow: 5 });
  R.add('head', X(box(0.1 * S, 0.02 * S, 0.02 * S), [0, -0.0 * S, 0.14 * S]), c.glow, { glow: 3 });
  // slag hammer in right hand
  R.add('handR', seg([0, -0.1 * S, -0.1], [0, -0.1 * S, 0.9], 0.04, 0.04, 7), c.iron, { rough: 0.5, metal: 0.6 });
  R.add('handR', X(new THREE.DodecahedronGeometry(0.22, 0), [0, -0.1 * S, 0.95], [0.4, 0.2, 0.1], [1.2, 0.9, 0.9]), c.rock2);
  R.add('handR', X(box(0.4, 0.06, 0.06), [0, -0.1 * S, 0.95]), c.glow, { glow: 2 });
  R.weapon('handR', [0, -0.1 * S, 0.1], [0, -0.1 * S, 1.15]);
  R.cap('chest', [0, -0.25 * S, 0], [0, 0.2 * S, 0], 0.42 * S, 'body'); R.cap('head', [0, 0, 0], [0, 0.1 * S, 0], 0.17 * S, 'head');
  return makeCreature('slagbrute', R, Object.assign(P, { pose: poseHumanoid, attack: 'overhead', attack2: 'slam', holdR: true, height: 2.4, radius: 0.75, stride: 1.2, walkCycle: 0.8, runCycle: 1.4, armSwing: 0.5 }));
};
ENEMY_BUILDERS.rimesentinel = () => {
  const R = new Rig(), c = { plate: '#a8c8e0', plate2: '#d8ecfa', dark: '#2a3a4a', glow: '#7ad8ff', ice: '#c8f0ff', cloth: '#2a4a6a' };
  R.surfs({ [c.dark]: 'mail', [c.cloth]: 'cloth', [c.ice]: 'ice' }, 'metal');
  const P = { S: 1.16, hipH: 0.95, torso: 0.26, shoulder: 0.23, arm: 0.31, fore: 0.28, legW: 0.11 };
  const H = humanoid(R, P), S = H.S, m = { rough: 0.25, metal: 0.7 }, ic = { rough: 0.1, metal: 0.2 };
  humanLimbs(R, H, { leg: c.plate, leg2: c.plate2, arm: c.dark, fore: c.plate, foot: c.plate, hand: c.dark }, { thighR: 0.08, kneeR: 0.06, ankleR: 0.05, armR: 0.06, elbowR: 0.055, wristR: 0.045 });
  // knee + elbow cops, greaves
  for (const sd of ['L', 'R']) { R.add('sh' + sd, ball([0, 0, 0.03 * S], 0.07 * S, 1, 1, 0.8), c.plate2, m); R.add('sh' + sd, seg([0, -0.05 * S, 0.02 * S], [0, -H.shin * 0.9, 0.02 * S], 0.07 * S, 0.055 * S), c.plate, m); R.add('fa' + sd, seg([0, -0.04 * S, 0], [0, -H.fore * 0.9, 0], 0.06 * S, 0.05 * S), c.plate2, m); }
  // breastplate + faulds + tabard
  R.add('chest', ball([0, 0.08 * S, 0.01 * S], 0.21 * S, 1.15, 1.1, 0.85), c.plate, m);
  R.add('chest', X(box(0.05 * S, 0.3 * S, 0.06 * S), [0, 0.06 * S, 0.17 * S]), c.plate2, m);
  R.add('spine', X(cyl(0.19 * S, 0.21 * S, 0.22 * S, 12), [0, 0.04 * S, 0]), c.plate2, m);
  R.add('hips', X(cyl(0.21 * S, 0.27 * S, 0.3 * S, 12, 1, true), [0, -0.1 * S, 0]), c.cloth);
  R.add('hips', X(box(0.18 * S, 0.5 * S, 0.02 * S), [0, -0.22 * S, 0.2 * S]), c.cloth);
  // pauldrons with ice spikes
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) { R.add('ua' + sd, X(ell(0.12 * S, 0.08 * S, 0.11 * S), [s * 0.03 * S, 0.02 * S, 0]), c.plate2, m); for (let k = 0; k < 3; k++) R.add('ua' + sd, spike([s * (0.06 + k * 0.03) * S, 0.07 * S, (k - 1) * 0.04 * S], [0, 0, s * -0.5], 0.025 * S, (0.16 - k * 0.03) * S, 5), c.ice, { ...ic, glow: 0.4 }); }
  // great helm with glowing visor slit and ice crest
  R.add('head', X(cyl(0.12 * S, 0.13 * S, 0.24 * S, 14), [0, 0.1 * S, 0]), c.plate, m);
  R.add('head', ball([0, 0.22 * S, 0], 0.12 * S, 1, 0.55, 1), c.plate2, m);
  R.add('head', X(box(0.16 * S, 0.02 * S, 0.03 * S), [0, 0.13 * S, 0.12 * S]), c.glow, { glow: 4 });
  for (let k = 0; k < 4; k++) R.add('head', spike([0, 0.26 * S, (0.06 - k * 0.05) * S], [-0.3 - k * 0.25, 0, 0], 0.02 * S, (0.2 - k * 0.03) * S, 5), c.ice, { ...ic, glow: 0.5 });
  // longsword (ice-steel) in right hand, kite shield on left forearm
  const bl = bladeGeo({ L: 0.95, w0: 0.03, w1: 0.024, th: 0.006, tip: 0.15, fuller: [0.05, 0.6, 0.28] });
  R.add('handR', X(bl, [0, -0.05 * S, 0.04 * S], [PI / 2 - 0.25, 0, 0]), c.ice, { rough: 0.12, metal: 0.8, glow: 0.15 });
  R.add('handR', X(box(0.2, 0.025, 0.03), [0, -0.05 * S, 0.04 * S], [-0.25, 0, 0]), c.plate2, m);
  R.add('handR', X(cyl(0.016, 0.016, 0.2, 8), [0, -0.05 * S, -0.06 * S], [PI / 2 - 0.25, 0, 0]), c.dark);
  const dir = new V3(0, Math.sin(0.25), Math.cos(0.25));
  R.weapon('handR', [0, -0.05 * S + dir.y * 0.05, 0.04 * S + dir.z * 0.05], [0, -0.05 * S + dir.y * 0.98, 0.04 * S + dir.z * 0.98]);
  const sh = extrudeShape([[-0.22, 0.25], [0.22, 0.25], [0.24, 0.0, 0.18, -0.25], [0.0, -0.45, 0.0, -0.45], [-0.18, -0.25, -0.24, 0.0]], 0.03, 0.01, 6);
  R.add('faL', X(sh, [0.09 * S, -0.16 * S, 0.02 * S], [0, PI / 2, 0]), c.plate, m);
  R.add('faL', X(box(0.03, 0.5, 0.05), [0.115 * S, -0.18 * S, 0.02 * S]), c.glow, { glow: 1.5 });
  R.cap('chest', [0, -0.18 * S, 0], [0, 0.2 * S, 0], 0.24 * S, 'body'); R.cap('head', [0, 0.05 * S, 0], [0, 0.22 * S, 0], 0.14 * S, 'head');
  return makeCreature('rimesentinel', R, Object.assign(P, { pose: poseHumanoid, attack: 'overhead', attack2: 'thrust', holdR: true, holdL: true, height: 2.05, radius: 0.5, map: 'detail', stride: 1.0, walkCycle: 0.9, runCycle: 1.5, armSwing: 0.3 }));
};
ENEMY_BUILDERS.snowhusk = () => {
  const R = new Rig(), c = { fur: '#e8eef2', fur2: '#c8d4dc', skin: '#5a7a96', horn: '#3a3a40', eye: '#9fe8ff', claw: '#2a2a30' };
  R.surfs({ [c.fur]: 'fur', [c.fur2]: 'fur', [c.skin]: 'skin', [c.horn]: 'bone', [c.claw]: 'chitin', '#f0ece0': 'bone' }, 'fur');
  const P = { S: 1.4, hipH: 0.78, torso: 0.3, neckY: 0.26, neckZ: 0.1, shoulder: 0.32, shoulderY: 0.14, arm: 0.42, fore: 0.4, legW: 0.15 };
  const H = humanoid(R, P), S = H.S;
  humanLimbs(R, H, { leg: c.fur, leg2: c.fur2, arm: c.fur, fore: c.fur2, foot: c.skin, hand: c.skin }, { thighR: 0.13, kneeR: 0.1, ankleR: 0.08, armR: 0.12, elbowR: 0.1, wristR: 0.08, handS: 1.8, footW: 1.6, footL: 1.3 });
  R.add('spine', ball([0, 0.06 * S, 0], 0.27 * S, 1.1, 1.1, 1), c.fur);
  R.add('chest', ball([0, 0.12 * S, -0.04 * S], 0.34 * S, 1.2, 1, 1.0), c.fur);
  R.add('chest', ball([0, 0.08 * S, 0.14 * S], 0.2 * S, 1.2, 1, 0.6), c.fur2);
  // shaggy tufts
  const r = rngFrom(41);
  for (let i = 0; i < 22; i++) { const a = r() * PI * 2, y = r() * 0.4 - 0.1; R.add(y > 0.1 ? 'chest' : 'spine', spike([Math.cos(a) * 0.3 * S, y * S + 0.05, Math.sin(a) * 0.28 * S - 0.03], [PI * 0.85 + (r() - 0.5) * 0.4, 0, (r() - 0.5) * 0.8], 0.07 * S, 0.18 * S, 5), r() < 0.5 ? c.fur : c.fur2); }
  for (const sd of ['L', 'R']) for (let i = 0; i < 4; i++) R.add('ua' + sd, spike([(r() - 0.5) * 0.12 * S, -r() * 0.3 * S, (r() - 0.5) * 0.12 * S], [PI, 0, (r() - 0.5) * 0.6], 0.06 * S, 0.16 * S, 5), c.fur2);
  // face: blue skin mask, brow, curling horns, tusks
  R.add('head', ball([0, 0.08 * S, 0.0], 0.17 * S, 1.05, 1.0, 1), c.fur);
  R.add('head', X(ell(0.12 * S, 0.11 * S, 0.06 * S), [0, 0.06 * S, 0.14 * S]), c.skin);
  R.add('head', X(box(0.22 * S, 0.035 * S, 0.06 * S), [0, 0.13 * S, 0.17 * S], [0.2, 0, 0]), c.fur2);
  for (const s of [1, -1]) {
    R.add('head', ball([s * 0.045 * S, 0.1 * S, 0.19 * S], 0.018 * S), c.eye, { glow: 3 });
    R.add('head', X(new THREE.TorusGeometry(0.09 * S, 0.028 * S, 6, 12, PI * 1.2), [s * 0.14 * S, 0.17 * S, -0.02 * S], [0, s * PI / 2, -0.5]), c.horn, { rough: 0.4 });
    R.add('head', spike([s * 0.05 * S, 0.0, 0.19 * S], [0, 0, s * 0.2], 0.012 * S, 0.06 * S, 4), '#f0ece0');
  }
  for (const sd of ['L', 'R']) for (let k = 0; k < 3; k++) R.add('hand' + sd, spike([(k - 1) * 0.04 * S, -0.1 * S, 0.06 * S], [PI * 0.8, 0, 0], 0.014 * S, 0.08 * S, 4), c.claw);
  R.cap('chest', [0, -0.25 * S, 0], [0, 0.25 * S, 0], 0.4 * S, 'body'); R.cap('head', [0, 0.02 * S, 0], [0, 0.12 * S, 0], 0.18 * S, 'head');
  return makeCreature('snowhusk', R, Object.assign(P, { pose: poseHumanoid, attack: 'claw', attack2: 'slam', height: 2.6, radius: 0.75, map: 'fur', stride: 1.2, walkCycle: 0.8, runCycle: 1.4, armSwing: 0.9 }));
};

// ---------------- BOSSES ----------------
ENEMY_BUILDERS.gnarlroot = () => {
  const R = new Rig(), c = { bark: '#4a3424', bark2: '#6a4a30', moss: '#5a7a2a', leaf: '#7aa03a', glow: '#8dff5a', dark: '#140e08' };
  R.surfs({ [c.bark]: 'bark', [c.bark2]: 'bark', [c.moss]: 'moss', [c.leaf]: 'leaf', [c.dark]: 'bark' }, 'bark'); R.aoReach = 0.16; R.detK = 0.55;
  const P = { S: 2.7, hipH: 0.74, torso: 0.32, neckY: 0.24, neckZ: 0.12, shoulder: 0.34, shoulderY: 0.12, arm: 0.44, fore: 0.5, legW: 0.17 };
  const H = humanoid(R, P), S = H.S, r = rngFrom(51);
  humanLimbs(R, H, { leg: c.bark, leg2: c.bark2, arm: c.bark, fore: c.bark2, foot: c.bark, hand: c.bark2 }, { thighR: 0.14, kneeR: 0.11, ankleR: 0.12, armR: 0.13, elbowR: 0.105, wristR: 0.09, noHands: true, footW: 1.6, footL: 1.2 });
  // trunk torso (tapered, gnarled) with a hollow glowing core
  R.add('spine', X(cyl(0.24 * S, 0.2 * S, 0.3 * S, 10), [0, 0.08 * S, 0]), c.bark);
  R.add('chest', X(cyl(0.34 * S, 0.24 * S, 0.46 * S, 10), [0, 0.12 * S, -0.02 * S]), c.bark2);
  for (const sd of ['L', 'R']) R.add('fa' + sd, X(new THREE.DodecahedronGeometry(0.1 * S, 0), [0, -0.12 * S, 0.03 * S]), c.bark);
  R.add('chest', X(ell(0.1 * S, 0.14 * S, 0.05 * S), [0, 0.1 * S, 0.26 * S]), c.dark);
  R.add('chest', ball([0, 0.1 * S, 0.285 * S], 0.06 * S, 1, 1.2, 0.6), c.glow, { glow: 3 });
  for (let i = 0; i < 10; i++) { const a = r() * PI * 2; R.add('chest', seg([Math.cos(a) * 0.26 * S, -0.05 * S, Math.sin(a) * 0.22 * S], [Math.cos(a) * 0.3 * S, 0.3 * S, Math.sin(a) * 0.26 * S], 0.05 * S, 0.03 * S, 5), c.bark); }
  // mossy shoulders with leaf clumps + branch antlers
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) {
    R.add('ua' + sd, ball([0, 0.04 * S, 0], 0.15 * S, 1.2, 0.8, 1.1), c.moss);
    for (let k = 0; k < 3; k++) R.add('ua' + sd, X(new THREE.IcosahedronGeometry(0.1 * S, 1), [s * (0.05 + k * 0.05) * S, (0.1 + r() * 0.08) * S, (r() - 0.5) * 0.15 * S]), k % 2 ? c.leaf : c.moss);
    // root-fingers
    for (let k = 0; k < 4; k++) { const a = (k - 1.5) * 0.4; R.add('fa' + sd, seg([0, -H.fore * 0.9, 0], [Math.sin(a) * 0.12 * S, -H.fore * 0.9 - 0.22 * S, Math.cos(a) * 0.06 * S + 0.04 * S], 0.035 * S, 0.012 * S, 5), c.bark2); }
    R.add('fa' + sd, ball([0, -H.fore * 0.9, 0], 0.08 * S), c.bark);
  }
  R.add('head', X(cyl(0.13 * S, 0.16 * S, 0.24 * S, 9), [0, 0.08 * S, 0]), c.bark);
  R.add('head', X(ell(0.11 * S, 0.06 * S, 0.04 * S), [0, 0.1 * S, 0.13 * S]), c.dark);
  for (const s of [1, -1]) {
    R.add('head', ball([s * 0.05 * S, 0.11 * S, 0.172 * S], 0.022 * S), c.glow, { glow: 5 });
    R.add('head', seg([s * 0.08 * S, 0.18 * S, 0], [s * 0.25 * S, 0.45 * S, -0.05 * S], 0.035 * S, 0.012 * S, 5), c.bark2);
    R.add('head', seg([s * 0.18 * S, 0.33 * S, -0.03 * S], [s * 0.3 * S, 0.38 * S, 0.06 * S], 0.015 * S, 0.006 * S, 4), c.bark2);
    R.add('head', X(new THREE.IcosahedronGeometry(0.07 * S, 1), [s * 0.24 * S, 0.43 * S, -0.04 * S]), c.leaf);
  }
  for (let i = 0; i < 6; i++) R.add('head', spike([(r() - 0.5) * 0.2 * S, 0.0, 0.14 * S], [PI, 0, (r() - 0.5) * 0.4], 0.012 * S, (0.08 + r() * 0.08) * S, 4), c.moss);   // hanging moss beard
  // root feet
  for (const sd of ['L', 'R']) for (let k = 0; k < 4; k++) { const a = k / 4 * PI * 2 + 0.4; R.add('ft' + sd, seg([0, 0.05 * S, 0], [Math.cos(a) * 0.2 * S, -0.0, Math.sin(a) * 0.2 * S + 0.05 * S], 0.05 * S, 0.015 * S, 5), c.bark2); }
  R.cap('chest', [0, -0.3 * S, 0], [0, 0.3 * S, 0], 0.32 * S, 'body'); R.cap('head', [0, 0, 0], [0, 0.2 * S, 0], 0.16 * S, 'head');
  return makeCreature('gnarlroot', R, Object.assign(P, { pose: poseHumanoid, attack: 'claw', attack2: 'slam', height: 5.2, radius: 1.6, map: 'detail', stride: 1.6, walkCycle: 0.55, runCycle: 0.9, armSwing: 0.6, durs: { slam: 1.8, spikes: 1.6, summon: 1.6 }, lieH: 0.3 }));
};
ENEMY_BUILDERS.vharka = () => {
  const R = new Rig(), S = 2.3, c = { scale: '#3a1a14', scale2: '#5a2618', belly: '#8a4a2a', glow: '#ff8a1a', horn: '#1a1010', crown: '#e0a040' };
  R.surfs({ [c.scale]: 'scale', [c.scale2]: 'scale', [c.belly]: 'leather', [c.horn]: 'chitin', '#f0d8b0': 'bone', '#f6ecd0': 'bone' }, 'scale'); R.aoReach = 0.14; R.detK = 0.5;
  const Q = quadruped(R, { len: 1.3 * S, legH: 0.55 * S, hipW: 0.2 * S, neckF: 0.22 * S, neckUp: 0.12 * S, neckLen: 0.55 * S, headUp: 0.05 * S, tailSeg: 0.65 * S, frontLegH: 0.58 * S, jawY: 0.05 * S, jawZ: 0.04 * S });
  R.bone('neck2', 'neck', 0, 0.04 * S, 0.28 * S); // (visual only)
  quadLegs(R, Q, { leg: c.scale, leg2: c.scale2, foot: c.horn }, { frontR: 0.12 * S, backR: 0.14 * S, claws: '#f0d8b0' });
  const m = { rough: 0.45, metal: 0.15 };
  R.add('pelvis', ball([0, 0.04 * S, 0.1 * S], 0.32 * S, 1.1, 0.8, 1.2), c.scale, m);
  R.add('pelvis', X(ell(0.34 * S, 0.3 * S, 0.55 * S, 14, 10), [0, 0.06 * S, 0.5 * S]), c.scale, m);
  R.add('chest', ball([0, 0.02 * S, 0], 0.36 * S, 1.1, 0.9, 1.1), c.scale2, m);
  R.add('pelvis', X(ell(0.24 * S, 0.12 * S, 0.6 * S), [0, -0.14 * S, 0.5 * S]), c.belly);
  // glowing molten seams on back & flanks
  for (let i = 0; i < 9; i++) R.add('pelvis', X(box(0.02 * S, 0.02 * S, 0.22 * S), [(i % 3 - 1) * 0.14 * S, 0.3 * S, i * 0.1 * S - 0.05 * S], [0, (i % 3 - 1) * 0.4, 0]), c.glow, { glow: 3 });
  for (let i = 0; i < 9; i++) R.add(i < 5 ? 'pelvis' : 'chest', spike([0, 0.3 * S, i < 5 ? i * 0.17 * S : (i - 5) * 0.1 * S - 0.1 * S], [-0.45, 0, 0], 0.05 * S, 0.22 * S, 5), c.horn, m);
  // long neck + crowned head
  R.add('neck', seg([0, 0, 0], [0, 0.08 * S, 0.6 * S], 0.2 * S, 0.14 * S, 12), c.scale2, m);
  for (let i = 0; i < 4; i++) R.add('neck', spike([0, 0.15 * S - i * 0.01 * S, i * 0.14 * S], [-0.6, 0, 0], 0.035 * S, 0.14 * S, 5), c.horn);
  R.add('neck', X(ell(0.1 * S, 0.06 * S, 0.5 * S), [0, -0.12 * S, 0.3 * S]), c.belly);
  R.add('head', X(ell(0.16 * S, 0.12 * S, 0.22 * S, 12, 9), [0, 0.02 * S, 0.08 * S]), c.scale, m);
  R.add('head', X(seg([0, 0, 0], [0, -0.02 * S, 0.22 * S], 0.11 * S, 0.07 * S, 10), [0, 0.0, 0.18 * S]), c.scale2, m);
  for (const s of [1, -1]) {
    R.add('head', ball([s * 0.09 * S, 0.07 * S, 0.2 * S], 0.025 * S, 1.3, 0.7, 0.8), '#ffd060', { glow: 5 });
    R.add('head', X(spike([0, 0, 0], [0, 0, 0], 0.04 * S, 0.4 * S, 6), [s * 0.1 * S, 0.1 * S, -0.04 * S], [-1.9, 0, s * 0.35]), c.horn, m);
    R.add('head', X(spike([0, 0, 0], [0, 0, 0], 0.025 * S, 0.22 * S, 5), [s * 0.15 * S, 0.02 * S, 0.0], [-1.7, 0, s * 0.9]), c.horn, m);
  }
  // molten crown
  for (let k = 0; k < 7; k++) { const a = (k / 6 - 0.5) * 2.0; R.add('head', spike([Math.sin(a) * 0.12 * S, 0.12 * S, Math.cos(a) * 0.05 * S - 0.02 * S], [-0.3, 0, -a * 0.4], 0.02 * S, (0.12 + (k === 3 ? 0.08 : 0)) * S, 4), c.crown, { rough: 0.2, metal: 1 }); }
  R.add('head', X(new THREE.TorusGeometry(0.13 * S, 0.015 * S, 6, 18), [0, 0.12 * S, -0.01 * S], [PI / 2, 0, 0]), c.crown, { rough: 0.2, metal: 1 });
  R.add('jaw', X(seg([0, 0, 0], [0, -0.02 * S, 0.3 * S], 0.09 * S, 0.05 * S, 9), [0, 0, 0.08 * S]), c.scale2, m);
  R.add('jaw', X(ell(0.07 * S, 0.02 * S, 0.22 * S), [0, 0.04 * S, 0.24 * S]), c.glow, { glow: 4 });   // fiery mouth
  for (let k = 0; k < 5; k++) for (const s of [1, -1]) R.add('jaw', spike([s * 0.06 * S, 0.04 * S, 0.14 * S + k * 0.05 * S], [0, 0, 0], 0.01 * S, 0.04 * S, 4), '#f6ecd0');
  // tail
  R.add('tail1', seg([0, 0, 0], [0, -0.05 * S, -0.68 * S], 0.18 * S, 0.12 * S, 10), c.scale, m);
  R.add('tail2', seg([0, 0, 0], [0, -0.05 * S, -0.7 * S], 0.12 * S, 0.02 * S, 9), c.scale2, m);
  for (let k = 0; k < 5; k++) R.add(k < 3 ? 'tail1' : 'tail2', spike([0, 0.1 * S, -(k % 3) * 0.2 * S - 0.1 * S], [-1.0, 0, 0], 0.03 * S, 0.12 * S, 4), c.glow, { glow: 1.5 });
  R.cap('pelvis', [0, 0.05 * S, 0], [0, 0.05 * S, 0.75 * S], 0.36 * S, 'body'); R.cap('chest', [0, 0, -0.1 * S], [0, 0, 0.2 * S], 0.38 * S, 'body');
  R.cap('neck', [0, 0, 0], [0, 0.08 * S, 0.55 * S], 0.17 * S, 'body'); R.cap('head', [0, 0, 0], [0, 0, 0.38 * S], 0.16 * S, 'head');
  R.cap('tail1', [0, 0, 0], [0, -0.05 * S, -0.68 * S], 0.15 * S, 'tail');
  return makeCreature('vharka', R, { pose: poseQuad, clawAtk: true, extra(B, an) { if (an !== 'die' && an !== 'breath') { B.neck.rotation.x -= 0.45; B.head.rotation.x += 0.4; } }, height: 2.6, radius: 2.0, stride: 2.4, walkCycle: 0.7, runCycle: 1.2, tailUp: 0.0, S, lieH: 0.6 * S, durs: { breath: 2.4, slam: 1.7, summon: 1.6, spikes: 1.7 } });
};
ENEMY_BUILDERS.isveld = () => {
  const R = new Rig(), c = { plate: '#e8f0f8', plate2: '#a8c8e8', gown: '#2a4a7a', gown2: '#6a9ad0', skin: '#d8e4f0', glow: '#9fe8ff', gold: '#e8c870', ice: '#c8f0ff', hair: '#f0f6ff' };
  R.surfs({ [c.gown]: 'cloth', [c.gown2]: 'cloth', [c.skin]: 'skin', [c.hair]: 'hair', [c.ice]: 'ice' }, 'metal');
  const P = { S: 1.62, hipH: 0.97, torso: 0.24, shoulder: 0.19, arm: 0.3, fore: 0.28, legW: 0.09 };
  const H = humanoid(R, P), S = H.S, m = { rough: 0.18, metal: 0.85 }, ic = { rough: 0.08, metal: 0.3 };
  R.bone('cape', 'chest', 0, 0.16 * S, -0.13 * S); R.bone('cape2', 'cape', 0, -0.55 * S, -0.02 * S);
  R.bone('skirt', 'hips', 0, -0.02 * S, 0);
  humanLimbs(R, H, { leg: c.plate2, leg2: c.plate, arm: c.gown, fore: c.plate, foot: c.plate, hand: c.plate2 }, { thighR: 0.065, kneeR: 0.05, ankleR: 0.04, armR: 0.045, elbowR: 0.042, wristR: 0.035 });
  // slender armored torso, cinched waist
  R.add('chest', ball([0, 0.08 * S, 0], 0.16 * S, 1.1, 1.15, 0.8), c.plate, m);
  R.add('chest', X(box(0.03 * S, 0.24 * S, 0.04 * S), [0, 0.06 * S, 0.12 * S]), c.gold, m);
  R.add('spine', X(cyl(0.12 * S, 0.14 * S, 0.2 * S, 12), [0, 0.04 * S, 0]), c.plate2, m);
  // flowing skirt (cone, open) — follows hips
  R.add('skirt', X(cyl(0.15 * S, 0.42 * S, 0.85 * S, 16, 3, true), [0, -0.4 * S, 0]), c.gown);
  R.add('skirt', X(cyl(0.4 * S, 0.43 * S, 0.05 * S, 16, 1, true), [0, -0.8 * S, 0]), c.gown2, { glow: 0.3 });
  R.add('skirt', X(new THREE.TorusGeometry(0.15 * S, 0.02 * S, 6, 16), [0, 0.02 * S, 0], [PI / 2, 0, 0]), c.gold, m);
  // pauldrons
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) { R.add('ua' + sd, X(ell(0.1 * S, 0.06 * S, 0.09 * S), [s * 0.02 * S, 0.02 * S, 0]), c.plate, m); R.add('ua' + sd, spike([s * 0.06 * S, 0.05 * S, 0], [0, 0, s * -0.9], 0.02 * S, 0.14 * S, 5), c.ice, { ...ic, glow: 0.5 }); }
  // cape
  R.add('cape', X(box(0.42 * S, 0.6 * S, 0.015 * S), [0, -0.28 * S, 0]), c.gown2);
  R.add('cape2', X(cyl(0.21 * S, 0.3 * S, 0.5 * S, 12, 1, true), [0, -0.2 * S, 0.05 * S], [0, 0, 0], [1, 1, 0.25]), c.gown2);
  // pale face, glowing eyes, long hair, ice crown
  R.add('head', ball([0, 0.1 * S, 0.01 * S], 0.1 * S, 0.9, 1.15, 0.95), c.skin, { rough: 0.5 });
  for (const s of [1, -1]) R.add('head', ball([s * 0.035 * S, 0.11 * S, 0.09 * S], 0.012 * S, 1.3, 0.6, 0.5), c.glow, { glow: 5 });
  R.add('head', X(ell(0.11 * S, 0.12 * S, 0.1 * S), [0, 0.13 * S, -0.02 * S]), c.hair);
  R.add('head', X(cyl(0.08 * S, 0.1 * S, 0.4 * S, 10), [0, -0.08 * S, -0.06 * S]), c.hair);
  for (let k = 0; k < 9; k++) { const a = (k / 8) * PI * 2; R.add('head', spike([Math.cos(a) * 0.09 * S, 0.2 * S, Math.sin(a) * 0.09 * S], [Math.sin(a) * 0.25, 0, -Math.cos(a) * 0.25], 0.018 * S, (k % 2 ? 0.1 : 0.2) * S, 5), c.ice, { ...ic, glow: 1.2 }); }
  R.add('head', X(new THREE.TorusGeometry(0.095 * S, 0.012 * S, 6, 18), [0, 0.2 * S, 0], [PI / 2, 0, 0]), c.gold, m);
  // the Pale Blade: long glowing ice sword in the right hand
  const bl = bladeGeo({ L: 1.15, w0: 0.035, w1: 0.028, th: 0.007, tip: 0.18, ridge: true });
  R.add('handR', X(bl, [0, -0.05 * S, 0.05 * S], [PI / 2 - 0.25, 0, 0]), c.ice, { rough: 0.05, metal: 0.4, glow: 0.8 });
  R.add('handR', X(extrudeShape([[-0.13, 0.0], [0.13, 0.0], [0.08, 0.03], [-0.08, 0.03]], 0.03, 0.006), [0, -0.05 * S, 0.05 * S], [-0.25 - PI / 2, 0, 0]), c.gold, m);
  R.add('handR', X(cyl(0.017, 0.017, 0.22, 8), [0, -0.05 * S, -0.06 * S], [PI / 2 - 0.25, 0, 0]), c.gown);
  const dir = new V3(0, Math.sin(0.25), Math.cos(0.25));
  R.weapon('handR', [0, -0.05 * S + dir.y * 0.05, 0.05 * S + dir.z * 0.05], [0, -0.05 * S + dir.y * 1.2, 0.05 * S + dir.z * 1.2]);
  // floating ice shard orbiting the left hand (spell focus)
  R.add('handL', X(new THREE.OctahedronGeometry(0.05 * S, 0), [0, -0.1 * S, 0.08 * S], [0, 0, 0], [0.6, 1.4, 0.6]), c.ice, { ...ic, glow: 2 });
  R.cap('chest', [0, -0.15 * S, 0], [0, 0.18 * S, 0], 0.17 * S, 'body'); R.cap('head', [0, 0.04 * S, 0], [0, 0.16 * S, 0], 0.11 * S, 'head');
  R.cap('skirt', [0, -0.05 * S, 0], [0, -0.7 * S, 0], 0.28 * S, 'body');
  return makeCreature('isveld', R, Object.assign(P, {
    pose: poseHumanoid, attack: 'slash', attack2: 'thrust', holdR: true, idleClip: 'idle', gown: true, height: 2.95, radius: 0.6, stride: 1.0, walkCycle: 0.9, runCycle: 1.5, armSwing: 0.3,
    durs: { shards: 1.2, blink: 0.6, spikes: 1.5, summon: 1.5 },
    extra(B, a, t) { if (a === 'walk' || a === 'run') { const k = a === 'run' ? 0.42 : 0.62; B.thL.rotation.x *= k; B.thR.rotation.x *= k; B.shL.rotation.x *= k; B.shR.rotation.x *= k; }   // [polish] legs stay inside the gown (they poked through when running)
      B.skirt.rotation.x = a === 'die' ? 0.2 : -B.hips.rotation.x * 0.7 - (B.thL.rotation.x + B.thR.rotation.x) * 0.25; B.cape.rotation.x = 0.12 + Math.sin(t * 1.7) * 0.04 + (a === 'run' ? 0.5 : a === 'walk' ? 0.2 : 0); B.cape2.rotation.x = 0.1 + Math.sin(t * 1.7 - 0.6) * 0.06; if (a !== 'die') B.hips.position.y += Math.sin(t * 1.4) * 0.015; },
  }));
};

// ---------------- [u4] FLOOR 4: Drowned Reach ----------------
ENEMY_BUILDERS.boglurker = () => {
  const R = new Rig(), c = { mud: '#3a3424', mud2: '#4e4630', reed: '#7a7a44', moss: '#4a5a2a', claw: '#1e1a14', eye: '#c8ff6a', dark: '#16120c' };
  R.surfs({ [c.mud]: 'rock', [c.mud2]: 'skin', [c.reed]: 'leaf', [c.moss]: 'moss', [c.claw]: 'chitin', [c.dark]: 'skin' }, 'skin'); R.aoReach = 0.09;
  const P = { S: 1.25, hipH: 0.72, torso: 0.26, neckY: 0.2, neckZ: 0.14, shoulder: 0.28, shoulderY: 0.12, arm: 0.42, fore: 0.42, legW: 0.14 };
  const H = humanoid(R, P), S = H.S, r = rngFrom(401);
  humanLimbs(R, H, { leg: c.mud, leg2: c.mud2, arm: c.mud2, fore: c.mud, foot: c.dark, hand: c.mud }, { thighR: 0.1, kneeR: 0.08, ankleR: 0.07, armR: 0.085, elbowR: 0.07, wristR: 0.06, handS: 1.7, footW: 1.5, footL: 1.3 });
  // hunched, sagging mud body
  R.add('spine', ball([0, 0.06 * S, 0.02 * S], 0.22 * S, 1.15, 1.0, 1.0), c.mud);
  R.add('chest', ball([0, 0.1 * S, -0.04 * S], 0.27 * S, 1.2, 0.95, 1.05), c.mud2);
  R.add('hips', ball([0, 0.0, 0], 0.2 * S, 1.15, 0.8, 1.0), c.mud);
  for (let i = 0; i < 9; i++) { const a = r() * PI * 2; R.add('chest', X(new THREE.DodecahedronGeometry(0.09 * S * (0.7 + r() * 0.6), 0), [Math.cos(a) * 0.24 * S, (0.05 + r() * 0.2) * S, Math.sin(a) * 0.22 * S - 0.03 * S], [r() * 3, r() * 3, 0]), r() < 0.5 ? c.mud : c.moss); }
  // reeds sprouting from the back
  for (let i = 0; i < 14; i++) { const x = (r() - 0.5) * 0.34 * S, z = -0.18 * S - r() * 0.06 * S; R.add('chest', seg([x, 0.12 * S, z], [x * 1.6 + (r() - 0.5) * 0.1, (0.55 + r() * 0.35) * S, z - (0.1 + r() * 0.15) * S], 0.012 * S, 0.004 * S, 4), c.reed); }
  // hanging weed strands
  for (let i = 0; i < 8; i++) { const a = (i / 8 - 0.5) * 2.4; R.add('chest', seg([Math.sin(a) * 0.26 * S, 0.0, Math.cos(a) * 0.18 * S], [Math.sin(a) * 0.3 * S, -(0.2 + r() * 0.2) * S, Math.cos(a) * 0.22 * S], 0.02 * S, 0.006 * S, 4), c.moss); }
  // low wide head, glowing eyes, jaw of broken teeth
  R.add('head', X(ell(0.16 * S, 0.11 * S, 0.17 * S, 12, 9), [0, 0.05 * S, 0.06 * S]), c.mud2);
  R.add('head', X(ell(0.13 * S, 0.03 * S, 0.06 * S), [0, -0.02 * S, 0.17 * S]), c.dark);
  for (const s of [1, -1]) {
    R.add('head', ball([s * 0.07 * S, 0.08 * S, 0.19 * S], 0.022 * S, 1.2, 0.8, 0.7), c.eye, { glow: 3.5 });
    for (let k = 0; k < 3; k++) R.add('head', spike([s * (0.03 + k * 0.035) * S, 0.0, 0.19 * S], [PI, 0, s * 0.15], 0.008 * S, 0.035 * S, 4), '#c8c0a0');
  }
  R.add('head', X(ell(0.15 * S, 0.06 * S, 0.12 * S), [0, 0.13 * S, 0.0]), c.moss);
  // long claws
  for (const sd of ['L', 'R']) for (let k = 0; k < 3; k++) R.add('hand' + sd, spike([(k - 1) * 0.035 * S, -0.08 * S, 0.04 * S], [PI * 0.85, 0, (k - 1) * 0.15], 0.012 * S, 0.12 * S, 4), c.claw, { rough: 0.35 });
  R.cap('chest', [0, -0.2 * S, 0], [0, 0.22 * S, 0], 0.3 * S, 'body'); R.cap('head', [0, 0.02 * S, 0.02 * S], [0, 0.06 * S, 0.12 * S], 0.15 * S, 'head');
  return makeCreature('boglurker', R, Object.assign(P, { pose: poseHumanoid, attack: 'claw', attack2: 'slam', height: 1.9, radius: 0.6, stride: 0.9, walkCycle: 0.9, runCycle: 1.5, armSwing: 0.8,
    extra(B, a) { if (a !== 'die') { B.spine.rotation.x += 0.28; B.neck.rotation.x -= 0.3; } } }));
};
ENEMY_BUILDERS.reedwraith = () => {
  const R = new Rig(), c = { robe: '#2e3a30', robe2: '#4a5a44', reed: '#8a8650', bone: '#cfc6a8', glow: '#8affd8', iron: '#3a3e3c', haft: '#4a3a28' };
  R.surfs({ [c.robe]: 'cloth', [c.robe2]: 'cloth', [c.reed]: 'leaf', [c.bone]: 'bone', [c.haft]: 'wood' }, 'cloth');
  const P = { S: 1.15, hipH: 1.0, torso: 0.3, shoulder: 0.19, arm: 0.36, fore: 0.34, legW: 0.08 };
  const H = humanoid(R, P), S = H.S, r = rngFrom(402);
  R.bone('robe', 'hips', 0, -0.02 * S, 0);
  humanLimbs(R, H, { leg: c.robe, arm: c.robe2, fore: c.bone, foot: c.robe, hand: c.bone }, { thighR: 0.05, kneeR: 0.04, ankleR: 0.03, armR: 0.045, elbowR: 0.032, wristR: 0.025, handS: 0.9 });
  // gaunt torso wrapped in rags, ribs of woven reed
  R.add('chest', ball([0, 0.08 * S, 0], 0.15 * S, 1.05, 1.25, 0.75), c.robe);
  for (let k = 0; k < 4; k++) R.add('chest', X(new THREE.TorusGeometry(0.13 * S, 0.008 * S, 4, 14, PI), [0, (0.0 + k * 0.05) * S, 0.03 * S], [0, 0, 0], [1, 0.6, 1]), c.reed);
  R.add('spine', X(cyl(0.09 * S, 0.11 * S, 0.24 * S, 10), [0, 0.04 * S, 0]), c.robe2);
  // tattered robe (open cone, ragged bottom = spikes)
  R.add('robe', X(cyl(0.13 * S, 0.36 * S, 1.0 * S, 14, 3, true), [0, -0.48 * S, 0]), c.robe);
  for (let k = 0; k < 12; k++) { const a = k / 12 * PI * 2; R.add('robe', spike([Math.cos(a) * 0.35 * S, -0.96 * S, Math.sin(a) * 0.35 * S], [PI, 0, 0], 0.07 * S, (0.12 + r() * 0.16) * S, 4), c.robe); }
  // hood + skull face with glowing eye-holes
  R.add('head', X(ell(0.13 * S, 0.16 * S, 0.14 * S), [0, 0.12 * S, -0.02 * S]), c.robe2);
  R.add('head', X(ell(0.08 * S, 0.1 * S, 0.07 * S), [0, 0.09 * S, 0.06 * S]), c.bone, { rough: 0.6 });
  for (const s of [1, -1]) R.add('head', ball([s * 0.03 * S, 0.11 * S, 0.12 * S], 0.014 * S, 1.2, 0.8, 0.5), c.glow, { glow: 5 });
  for (let k = 0; k < 7; k++) R.add('head', seg([(k - 3) * 0.03 * S, 0.22 * S, -0.06 * S], [(k - 3) * 0.06 * S, (0.38 + r() * 0.12) * S, -0.14 * S], 0.008 * S, 0.003 * S, 4), c.reed);
  // reed scythe: long haft + curved iron blade (blockable)
  R.add('handR', seg([0, -0.04, -0.5], [0, -0.04, 0.9], 0.02, 0.018, 7), c.haft);
  const bl = extrudeShape([[0, 0], [0.05, 0.02], [0.32, 0.1], [0.55, 0.06], [0.62, -0.02], [0.45, 0.0], [0.2, -0.02], [0.02, -0.04]], 0.01, 0.003);
  R.add('handR', X(bl, [0, -0.04, 0.88], [0, PI / 2, PI / 2]), c.iron, { rough: 0.3, metal: 0.8 });
  R.add('handR', X(box(0.06, 0.06, 0.08), [0, -0.04, 0.88]), c.glow, { glow: 1.6 });
  R.weapon('handR', [0, -0.04, 0.2], [0, -0.6, 0.9]);
  R.cap('chest', [0, -0.15 * S, 0], [0, 0.2 * S, 0], 0.16 * S, 'body'); R.cap('head', [0, 0.05 * S, 0], [0, 0.16 * S, 0], 0.12 * S, 'head'); R.cap('robe', [0, -0.1 * S, 0], [0, -0.8 * S, 0], 0.26 * S, 'body');
  return makeCreature('reedwraith', R, Object.assign(P, { pose: poseHumanoid, attack: 'slash', attack2: 'thrust', holdR: true, idleClip: 'idle', gown: true, height: 2.3, radius: 0.45, stride: 1.0, walkCycle: 0.9, runCycle: 1.4, armSwing: 0.2,
    extra(B, a, t) { if (a !== 'die') { B.hips.position.y += (0.12 + Math.sin(t * 1.8) * 0.05) * S; B.thL.rotation.x *= 0.3; B.thR.rotation.x *= 0.3; } B.robe.rotation.x = a === 'die' ? 0.15 : -B.hips.rotation.x * 0.6 + (a === 'run' ? 0.35 : a === 'walk' ? 0.15 : 0) + Math.sin(t * 2.3) * 0.04; B.robe.rotation.z = Math.sin(t * 1.7) * 0.05; } }));
};
ENEMY_BUILDERS.mirefang = () => {
  const R = new Rig(), S = 1, c = { hide: '#2e3424', hide2: '#454a30', belly: '#8a8460', dark: '#141610', eye: '#ffd24a', tooth: '#e8e0c4', scute: '#22271a' };
  R.surfs({ [c.hide]: 'scale', [c.hide2]: 'scale', [c.belly]: 'leather', [c.dark]: 'skin', [c.tooth]: 'bone', [c.scute]: 'chitin' }, 'scale');
  const Q = quadruped(R, { len: 1.7, legH: 0.34, hipW: 0.26, neckF: 0.16, neckUp: 0.0, neckLen: 0.26, headUp: -0.02, tailSeg: 0.85, frontLegH: 0.32, jawY: 0.06, jawZ: 0.05, chestUp: 0.0 });
  quadLegs(R, Q, { leg: c.hide, leg2: c.hide2, foot: c.dark }, { frontR: 0.075, backR: 0.09, claws: c.dark });
  // long, flat armoured body
  R.add('pelvis', X(ell(0.36, 0.2, 0.55, 14, 9), [0, 0.05, 0.25]), c.hide, { rough: 0.6 });
  R.add('chest', X(ell(0.34, 0.19, 0.42, 14, 9), [0, 0.03, 0.0]), c.hide2, { rough: 0.6 });
  R.add('pelvis', X(ell(0.28, 0.1, 0.6), [0, -0.08, 0.3]), c.belly);
  // rows of scutes along the back
  for (let i = 0; i < 12; i++) for (const s of [-1, 0, 1]) { const z = i / 11; R.add(z < 0.55 ? 'pelvis' : 'chest', X(box(0.07, 0.05, 0.1), [s * 0.12, 0.2 - Math.abs(s) * 0.03, (z < 0.55 ? z * 1.25 - 0.2 : (z - 0.55) * 0.8 - 0.25)], [0, 0, s * 0.3]), c.scute, { rough: 0.45 }); }
  R.add('neck', X(ell(0.26, 0.16, 0.22), [0, 0.0, 0.12]), c.hide2);
  // long snout: upper skull + lower jaw with interlocking teeth
  R.add('head', X(ell(0.2, 0.11, 0.18), [0, 0.03, 0.04]), c.hide);
  R.add('head', X(box(0.22, 0.08, 0.55), [0, 0.0, 0.36]), c.hide2, { rough: 0.6 });
  R.add('head', X(ell(0.11, 0.05, 0.08), [0, 0.03, 0.62]), c.hide2);
  for (const s of [1, -1]) {
    R.add('head', ball([s * 0.1, 0.1, 0.1], 0.035, 1, 0.8, 1), c.hide);
    R.add('head', ball([s * 0.1, 0.12, 0.12], 0.02, 1, 0.7, 0.9), c.eye, { glow: 2.5 });
    for (let k = 0; k < 6; k++) R.add('head', spike([s * 0.1, -0.04, 0.18 + k * 0.08], [PI, 0, 0], 0.012, 0.05, 4), c.tooth);
    for (let k = 0; k < 5; k++) R.add('jaw', spike([s * 0.095, 0.03, 0.18 + k * 0.08], [0, 0, 0], 0.011, 0.045, 4), c.tooth);
  }
  R.add('jaw', X(box(0.2, 0.06, 0.55), [0, 0.0, 0.33]), c.belly);
  // tail: thick + tapering with scute ridge
  R.add('tail1', seg([0, 0, 0], [0, -0.03, -0.85], 0.18, 0.11, 10), c.hide);
  R.add('tail2', seg([0, 0, 0], [0, -0.02, -0.85], 0.11, 0.02, 9), c.hide2);
  for (let k = 0; k < 8; k++) R.add(k < 4 ? 'tail1' : 'tail2', X(box(0.03, 0.08, 0.1), [0, (k < 4 ? 0.17 : 0.1) - (k % 4) * 0.015, -(k % 4) * 0.2 - 0.1]), c.scute);
  R.cap('pelvis', [0, 0.05, -0.2], [0, 0.05, 0.8], 0.3, 'body'); R.cap('chest', [0, 0, -0.2], [0, 0, 0.2], 0.3, 'body'); R.cap('head', [0, 0, 0], [0, 0, 0.6], 0.13, 'head');
  return makeCreature('mirefang', R, { pose: poseQuad, attack: 'charge', height: 0.7, radius: 0.75, map: 'scale', stride: 1.0, walkCycle: 1.2, runCycle: 2.4, tailUp: -0.05, S, lieH: 0.36,
    extra(B, a, t) { B.tail1.rotation.y += Math.sin(t * 2.2) * 0.15; B.tail2.rotation.y += Math.sin(t * 2.2 - 0.9) * 0.2; } });
};
// ---------------- [u4] FLOOR 5: Stormspire Bastion ----------------
ENEMY_BUILDERS.galeharpy = () => {
  const R = new Rig(), c = { feather: '#4a5060', feather2: '#8890a0', skin: '#a8a094', talon: '#2a2622', eye: '#9fd8ff', beak: '#c8b890', crest: '#3a4a6a' };
  R.surfs({ [c.feather]: 'fur', [c.feather2]: 'fur', [c.skin]: 'skin', [c.talon]: 'chitin', [c.beak]: 'bone', [c.crest]: 'fur' }, 'fur');
  const P = { S: 0.95, hipH: 0.82, torso: 0.24, shoulder: 0.17, arm: 0.32, fore: 0.3, legW: 0.09 };
  const H = humanoid(R, P), S = H.S;
  R.bone('wingL', 'chest', 0.1 * S, 0.16 * S, -0.08 * S); R.bone('wingR', 'chest', -0.1 * S, 0.16 * S, -0.08 * S);
  R.bone('tail', 'hips', 0, -0.02 * S, -0.1 * S);
  humanLimbs(R, H, { leg: c.feather, leg2: c.skin, arm: c.skin, fore: c.skin, foot: c.talon, hand: c.skin }, { thighR: 0.07, kneeR: 0.04, ankleR: 0.025, armR: 0.04, elbowR: 0.032, wristR: 0.026, footW: 1.4 });
  R.add('spine', ball([0, 0.05 * S, 0], 0.13 * S, 1, 1.2, 0.9), c.feather);
  R.add('chest', ball([0, 0.08 * S, 0], 0.17 * S, 1.1, 1.05, 0.9), c.feather2);
  R.add('chest', ball([0, 0.06 * S, 0.06 * S], 0.12 * S, 1, 1.2, 0.7), c.skin);
  // bird head: beak, fierce eyes, swept crest
  R.add('head', ball([0, 0.1 * S, 0], 0.12 * S, 0.95, 1.0, 1.05), c.feather);
  R.add('head', X(spike([0, 0, 0], [PI / 2, 0, 0], 0.04 * S, 0.14 * S, 6), [0, 0.07 * S, 0.1 * S], [0.35, 0, 0]), c.beak, { rough: 0.4 });
  for (const s of [1, -1]) R.add('head', ball([s * 0.05 * S, 0.12 * S, 0.08 * S], 0.018 * S, 1.2, 0.7, 0.6), c.eye, { glow: 4 });
  for (let k = 0; k < 6; k++) R.add('head', X(ell(0.02 * S, 0.012 * S, 0.12 * S), [(k - 2.5) * 0.025 * S, 0.2 * S, -0.08 * S], [0.6 + k * 0.05, 0, 0]), c.crest);
  // talons
  for (const sd of ['L', 'R']) for (let k = 0; k < 3; k++) R.add('ft' + sd, spike([(k - 1) * 0.03 * S, 0.0, 0.1 * S], [PI / 2, (k - 1) * 0.3, 0], 0.012 * S, 0.08 * S, 4), c.talon);
  for (const sd of ['L', 'R']) for (let k = 0; k < 3; k++) R.add('hand' + sd, spike([(k - 1) * 0.025 * S, -0.06 * S, 0.03 * S], [PI * 0.8, 0, 0], 0.01 * S, 0.08 * S, 4), c.talon);
  // big feathered wings: arm bone + overlapping primary feathers
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) {
    R.add('wing' + sd, seg([0, 0, 0], [s * 0.5 * S, 0.22 * S, -0.06 * S], 0.03 * S, 0.018 * S, 6), c.feather);
    R.add('wing' + sd, seg([s * 0.5 * S, 0.22 * S, -0.06 * S], [s * 0.95 * S, 0.05 * S, -0.1 * S], 0.018 * S, 0.01 * S, 5), c.feather);
    for (let k = 0; k < 9; k++) { const t = k / 8, px = s * (0.12 + t * 0.8) * S, py = (0.18 * Math.sin(t * PI) + 0.04) * S; R.add('wing' + sd, X(ell(0.05 * S, (0.2 + t * 0.12) * S, 0.008 * S, 8, 6), [px, py - (0.18 + t * 0.06) * S, -0.07 * S], [0, 0, s * (0.15 + t * 0.5)]), k % 2 ? c.feather : c.feather2); }
  }
  for (let k = 0; k < 5; k++) R.add('tail', X(ell(0.035 * S, 0.012 * S, 0.22 * S), [(k - 2) * 0.04 * S, -0.05 * S, -0.18 * S], [0.4, (k - 2) * 0.2, 0]), k % 2 ? c.feather : c.crest);
  R.cap('chest', [0, -0.1 * S, 0], [0, 0.16 * S, 0], 0.17 * S, 'body'); R.cap('head', [0, 0.05 * S, 0], [0, 0.15 * S, 0.05 * S], 0.12 * S, 'head');
  return makeCreature('galeharpy', R, Object.assign(P, { pose: poseHumanoid, attack: 'claw', fly: true, height: 1.6, radius: 0.45, stride: 0.8,
    extra(B, a, t) { const f = a === 'die' ? 0 : 1; B.hips.position.y += (0.55 + Math.sin(t * 3.0) * 0.1) * S * f; const fl = Math.sin(t * 9); B.wingL.rotation.z = (0.2 + fl * 0.5) * f; B.wingR.rotation.z = -(0.2 + fl * 0.5) * f; B.wingL.rotation.y = 0.3 * f; B.wingR.rotation.y = -0.3 * f; if (f) { B.thL.rotation.x += -0.5; B.thR.rotation.x += -0.4; B.shL.rotation.x += 0.9; B.shR.rotation.x += 0.8; } B.tail.rotation.x = 0.3 + Math.sin(t * 3) * 0.1; },
  }));
};
ENEMY_BUILDERS.stormknight = () => {
  const R = new Rig(), c = { plate: '#5a6274', plate2: '#8a94a8', dark: '#22262e', glow: '#8fc0ff', cloth: '#1e2a48', gold: '#c8a050', plume: '#2a3a6a' };
  R.surfs({ [c.dark]: 'mail', [c.cloth]: 'cloth', [c.plume]: 'hair' }, 'metal');
  const P = { S: 1.12, hipH: 0.95, torso: 0.27, shoulder: 0.24, arm: 0.31, fore: 0.28, legW: 0.11 };
  const H = humanoid(R, P), S = H.S, m = { rough: 0.3, metal: 0.85 };
  humanLimbs(R, H, { leg: c.plate, leg2: c.plate2, arm: c.dark, fore: c.plate, foot: c.plate, hand: c.dark }, { thighR: 0.08, kneeR: 0.06, ankleR: 0.05, armR: 0.062, elbowR: 0.055, wristR: 0.045 });
  for (const sd of ['L', 'R']) { R.add('sh' + sd, ball([0, 0, 0.03 * S], 0.07 * S, 1, 1, 0.8), c.plate2, m); R.add('sh' + sd, seg([0, -0.05 * S, 0.02 * S], [0, -H.shin * 0.9, 0.02 * S], 0.068 * S, 0.055 * S), c.plate, m); R.add('fa' + sd, seg([0, -0.04 * S, 0], [0, -H.fore * 0.9, 0], 0.06 * S, 0.05 * S), c.plate2, m); }
  R.add('chest', ball([0, 0.08 * S, 0.01 * S], 0.22 * S, 1.15, 1.1, 0.85), c.plate, m);
  R.add('chest', X(box(0.04 * S, 0.28 * S, 0.05 * S), [0, 0.06 * S, 0.17 * S]), c.glow, { glow: 1.4 });
  R.add('spine', X(cyl(0.19 * S, 0.21 * S, 0.22 * S, 12), [0, 0.04 * S, 0]), c.plate2, m);
  R.add('hips', X(cyl(0.21 * S, 0.27 * S, 0.3 * S, 12, 1, true), [0, -0.1 * S, 0]), c.cloth);
  R.add('hips', X(box(0.2 * S, 0.52 * S, 0.02 * S), [0, -0.22 * S, 0.2 * S]), c.cloth);
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) { R.add('ua' + sd, X(ell(0.13 * S, 0.09 * S, 0.12 * S), [s * 0.03 * S, 0.02 * S, 0]), c.plate2, m); R.add('ua' + sd, X(new THREE.TorusGeometry(0.1 * S, 0.012 * S, 4, 12, PI), [s * 0.03 * S, 0.06 * S, 0], [0, PI / 2, 0]), c.gold, m); }
  // close helm with a T-visor, glowing slit, tall plume
  R.add('head', X(cyl(0.12 * S, 0.13 * S, 0.25 * S, 14), [0, 0.1 * S, 0]), c.plate, m);
  R.add('head', ball([0, 0.22 * S, 0], 0.125 * S, 1, 0.6, 1), c.plate2, m);
  R.add('head', X(box(0.16 * S, 0.02 * S, 0.03 * S), [0, 0.14 * S, 0.12 * S]), c.glow, { glow: 4 });
  R.add('head', X(box(0.02 * S, 0.1 * S, 0.03 * S), [0, 0.08 * S, 0.125 * S]), c.glow, { glow: 3 });
  for (let k = 0; k < 6; k++) R.add('head', X(ell(0.025 * S, 0.1 * S, 0.04 * S), [0, (0.3 + Math.sin(k * 0.5) * 0.02) * S, (0.06 - k * 0.05) * S], [-0.3 - k * 0.3, 0, 0]), c.plume);
  // longsword + heater shield with lightning sigil
  const bl = bladeGeo({ L: 0.95, w0: 0.032, w1: 0.025, th: 0.006, tip: 0.15, fuller: [0.05, 0.6, 0.28] });
  R.add('handR', X(bl, [0, -0.05 * S, 0.04 * S], [PI / 2 - 0.25, 0, 0]), c.plate2, { rough: 0.18, metal: 0.9 });
  R.add('handR', X(box(0.22, 0.025, 0.03), [0, -0.05 * S, 0.04 * S], [-0.25, 0, 0]), c.gold, m);
  R.add('handR', X(cyl(0.016, 0.016, 0.2, 8), [0, -0.05 * S, -0.06 * S], [PI / 2 - 0.25, 0, 0]), c.dark);
  const dir = new V3(0, Math.sin(0.25), Math.cos(0.25));
  R.weapon('handR', [0, -0.05 * S + dir.y * 0.05, 0.04 * S + dir.z * 0.05], [0, -0.05 * S + dir.y * 0.98, 0.04 * S + dir.z * 0.98]);
  const sh = extrudeShape([[-0.24, 0.28], [0.24, 0.28], [0.25, 0.0, 0.2, -0.28], [0.0, -0.5, 0.0, -0.5], [-0.2, -0.28, -0.25, 0.0]], 0.035, 0.01, 6);
  R.add('faL', X(sh, [0.09 * S, -0.16 * S, 0.02 * S], [0, PI / 2, 0]), c.plate, m);
  const bolt = extrudeShape([[0.02, 0.2], [0.07, 0.2], [0.0, 0.02], [0.05, 0.02], [-0.05, -0.25], [-0.01, -0.04], [-0.06, -0.04]], 0.01, 0.002);
  R.add('faL', X(bolt, [0.125 * S, -0.16 * S, 0.02 * S], [0, PI / 2, 0]), c.glow, { glow: 2.2 });
  R.cap('chest', [0, -0.18 * S, 0], [0, 0.2 * S, 0], 0.24 * S, 'body'); R.cap('head', [0, 0.05 * S, 0], [0, 0.22 * S, 0], 0.14 * S, 'head');
  return makeCreature('stormknight', R, Object.assign(P, { pose: poseHumanoid, attack: 'overhead', attack2: 'thrust', holdR: true, holdL: true, height: 2.0, radius: 0.5, stride: 1.0, walkCycle: 0.9, runCycle: 1.5, armSwing: 0.3 }));
};
ENEMY_BUILDERS.thundergolem = () => {
  const R = new Rig(), c = { rock: '#5a5c62', rock2: '#7a7c80', core: '#3a6ad8', glow: '#9fd0ff', iron: '#2a2c30' };
  R.surfs({ [c.rock]: 'rock', [c.rock2]: 'rock', [c.core]: 'lava', [c.iron]: 'metal' }, 'rock'); R.detK = 0.8; R.aoReach = 0.1;
  const P = { S: 1.45, hipH: 0.78, torso: 0.28, neckY: 0.26, neckZ: 0.06, shoulder: 0.36, shoulderY: 0.16, arm: 0.36, fore: 0.38, legW: 0.16 };
  const H = humanoid(R, P), S = H.S, r = rngFrom(503);
  humanLimbs(R, H, { leg: c.rock, leg2: c.rock2, arm: c.rock, fore: c.rock2, foot: c.rock, hand: c.rock2 }, { thighR: 0.12, kneeR: 0.1, ankleR: 0.09, armR: 0.12, elbowR: 0.1, wristR: 0.09, noHands: true, footW: 1.6, footL: 1.3 });
  R.add('spine', ball([0, 0.08 * S, 0], 0.24 * S, 1.1, 1, 0.9), c.core, { glow: 0.9 });
  R.add('chest', ball([0, 0.1 * S, -0.02 * S], 0.33 * S, 1.25, 0.9, 0.85), c.core, { glow: 0.85 });
  for (let i = 0; i < 20; i++) { const a = r() * PI * 2, y = (r() - 0.3) * 0.4; R.add('chest', X(new THREE.DodecahedronGeometry(0.16 * S * (0.7 + r() * 0.6), 0), [Math.cos(a) * 0.3 * S, 0.1 * S + y * S, Math.sin(a) * 0.26 * S], [r() * 3, r() * 3, 0]), r() < 0.5 ? c.rock : c.rock2, { rough: 0.85 }); }
  // iron bands + conductor spikes on the shoulders
  R.add('chest', X(new THREE.TorusGeometry(0.36 * S, 0.025 * S, 5, 20), [0, 0.02 * S, -0.02 * S], [PI / 2, 0, 0], [1.1, 0.9, 1]), c.iron, { rough: 0.45, metal: 0.8 });
  for (const sd of ['L', 'R']) {
    R.add('ua' + sd, X(new THREE.DodecahedronGeometry(0.18 * S, 0), [0, 0.05 * S, 0], [0.3, 0.5, 0.2]), c.rock2);
    for (let k = 0; k < 2; k++) R.add('ua' + sd, spike([(k - 0.5) * 0.08 * S, 0.18 * S, 0], [0, 0, (k - 0.5) * 0.5], 0.025 * S, 0.22 * S, 5), c.iron, { rough: 0.35, metal: 0.9 });
    R.add('ua' + sd, ball([0, 0.42 * S, 0], 0.035 * S), c.glow, { glow: 4 });
  }
  for (const sd of ['L', 'R']) { R.add('hand' + sd, X(new THREE.DodecahedronGeometry(0.17 * S, 1), [0, -0.1 * S, 0.02 * S], [0, 0, 0], [1, 1.1, 1]), c.rock2); R.add('hand' + sd, ball([0, -0.15 * S, 0.13 * S], 0.05 * S, 1.4, 0.5, 0.5), c.glow, { glow: 2.5 }); }
  R.add('head', X(new THREE.DodecahedronGeometry(0.15 * S, 0), [0, 0.05 * S, 0.02 * S]), c.rock);
  for (const s of [1, -1]) R.add('head', ball([s * 0.05 * S, 0.07 * S, 0.13 * S], 0.025 * S, 1.3, 0.6, 0.5), c.glow, { glow: 5 });
  R.cap('chest', [0, -0.25 * S, 0], [0, 0.2 * S, 0], 0.42 * S, 'body'); R.cap('head', [0, 0, 0], [0, 0.1 * S, 0], 0.17 * S, 'head');
  return makeCreature('thundergolem', R, Object.assign(P, { pose: poseHumanoid, attack: 'punch', attack2: 'slam', height: 2.6, radius: 0.8, stride: 1.2, walkCycle: 0.75, runCycle: 1.3, armSwing: 0.5 }));
};
// ---------------- [u4] BOSSES ----------------
ENEMY_BUILDERS.oldsallow = () => {
  const R = new Rig(), c = { skin: '#6a7468', skin2: '#4e5a50', robe: '#2a3430', robe2: '#3e4a40', weed: '#4a5a28', bronze: '#7a6a3a', verd: '#4a8a78', glow: '#8affe0', wood: '#3a2e22', dark: '#121612' };
  R.surfs({ [c.skin]: 'skin', [c.skin2]: 'skin', [c.robe]: 'cloth', [c.robe2]: 'cloth', [c.weed]: 'moss', [c.bronze]: 'metal', [c.verd]: 'metal', [c.wood]: 'wood', [c.dark]: 'skin' }, 'cloth'); R.aoReach = 0.15; R.detK = 0.6;
  const P = { S: 2.35, hipH: 0.78, torso: 0.3, neckY: 0.22, neckZ: 0.16, shoulder: 0.32, shoulderY: 0.12, arm: 0.42, fore: 0.44, legW: 0.15 };
  const H = humanoid(R, P), S = H.S, r = rngFrom(601);
  R.bone('robe', 'hips', 0, -0.02 * S, 0);
  R.bone('bell', 'chest', 0, 0.2 * S, -0.3 * S);
  humanLimbs(R, H, { leg: c.robe, leg2: c.robe2, arm: c.skin2, fore: c.skin, foot: c.dark, hand: c.skin }, { thighR: 0.11, kneeR: 0.09, ankleR: 0.08, armR: 0.1, elbowR: 0.08, wristR: 0.07, handS: 1.5, footW: 1.5, footL: 1.2 });
  // bloated drowned torso in rotting robes
  R.add('spine', ball([0, 0.06 * S, 0.02 * S], 0.26 * S, 1.15, 1.0, 1.05), c.robe);
  R.add('chest', ball([0, 0.1 * S, 0.0], 0.3 * S, 1.2, 0.95, 1.0), c.robe2);
  R.add('robe', X(cyl(0.24 * S, 0.38 * S, 0.62 * S, 14, 2, true), [0, -0.3 * S, 0]), c.robe);
  for (let k = 0; k < 10; k++) { const a = k / 10 * PI * 2; R.add('robe', spike([Math.cos(a) * 0.36 * S, -0.6 * S, Math.sin(a) * 0.36 * S], [PI, 0, 0], 0.06 * S, (0.1 + r() * 0.12) * S, 4), c.robe); }
  // weeds and chains hanging everywhere
  for (let i = 0; i < 14; i++) { const a = r() * PI * 2; R.add(i < 8 ? 'chest' : 'spine', seg([Math.cos(a) * 0.28 * S, 0.12 * S, Math.sin(a) * 0.26 * S], [Math.cos(a) * 0.33 * S, -(0.1 + r() * 0.25) * S, Math.sin(a) * 0.3 * S], 0.018 * S, 0.004 * S, 4), c.weed); }
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) { R.add('ua' + sd, ball([s * 0.02 * S, 0.03 * S, 0], 0.13 * S, 1.2, 0.8, 1.1), c.weed); for (let k = 0; k < 3; k++) R.add('ua' + sd, seg([s * 0.08 * S, 0.0, (k - 1) * 0.06 * S], [s * 0.1 * S, -0.25 * S, (k - 1) * 0.07 * S], 0.014 * S, 0.004 * S, 4), c.weed); }
  // the great bell on his back (open lathe) with a verdigris rim and a glowing clapper
  const bellProf = []; for (let i = 0; i <= 10; i++) { const t = i / 10; bellProf.push([0.07 + 0.16 * Math.pow(t, 1.6) + (t > 0.9 ? (t - 0.9) * 0.5 : 0), 0.36 - t * 0.36]); }
  const bell = lathe(bellProf.map(([x, y]) => [x * S, y * S]), 18); R.add('bell', X(bell, [0, -0.3 * S, 0]), c.bronze, { rough: 0.45, metal: 0.85 });
  R.add('bell', X(new THREE.TorusGeometry(0.235 * S, 0.018 * S, 6, 18), [0, -0.3 * S, 0], [PI / 2, 0, 0]), c.verd, { rough: 0.6, metal: 0.5 });
  R.add('bell', ball([0, -0.25 * S, 0], 0.05 * S), c.glow, { glow: 2.5 });
  R.add('bell', X(new THREE.TorusGeometry(0.06 * S, 0.014 * S, 5, 10), [0, 0.08 * S, 0], [0, 0, 0]), c.dark, { rough: 0.5, metal: 0.8 });
  // drowned face: sunken, bearded with weed, pale glowing eyes, crown of barnacles
  R.add('head', X(ell(0.15 * S, 0.17 * S, 0.15 * S), [0, 0.1 * S, 0.03 * S]), c.skin);
  R.add('head', X(ell(0.12 * S, 0.04 * S, 0.06 * S), [0, 0.07 * S, 0.14 * S]), c.dark);
  for (const s of [1, -1]) R.add('head', ball([s * 0.05 * S, 0.13 * S, 0.14 * S], 0.022 * S, 1.2, 0.8, 0.6), c.glow, { glow: 5 });
  for (let i = 0; i < 9; i++) R.add('head', seg([(i - 4) * 0.025 * S, 0.04 * S, 0.14 * S], [(i - 4) * 0.035 * S, -(0.12 + r() * 0.14) * S, 0.12 * S], 0.012 * S, 0.003 * S, 4), c.weed);
  for (let i = 0; i < 8; i++) { const a = i / 8 * PI * 2; R.add('head', X(cyl(0.014 * S, 0.024 * S, 0.035 * S, 6), [Math.cos(a) * 0.12 * S, 0.24 * S, Math.sin(a) * 0.12 * S]), '#c8c4b0'); }
  R.add('head', X(new THREE.TorusGeometry(0.125 * S, 0.016 * S, 5, 16), [0, 0.23 * S, 0], [PI / 2, 0, 0]), c.verd, { rough: 0.5, metal: 0.6 });
  // bell-hammer: long haft + bronze head (right hand); lantern hanging from the left
  { const hy = -0.06 * S, L = 1.95, hr = 0.25, hw = 0.62;
    R.add('handR', seg([0, hy, -0.3], [0, hy, L], 0.05, 0.045, 8), c.wood);
    R.add('handR', X(cyl(hr, hr, hw, 14), [0, hy, L + 0.08], [0, 0, PI / 2]), c.bronze, { rough: 0.45, metal: 0.85 });
    for (const sx of [-1, 1]) R.add('handR', X(cyl(hr + 0.02, hr + 0.02, 0.07, 14), [sx * hw * 0.5, hy, L + 0.08], [0, 0, PI / 2]), c.verd, { rough: 0.6, metal: 0.5 });
    R.add('handR', X(cyl(0.07, 0.07, 0.3, 8), [0, hy, L - 0.05], [PI / 2, 0, 0]), c.verd, { rough: 0.6, metal: 0.5 });
    R.weapon('handR', [0, hy, 0.4], [0, hy, L + 0.3]); }
  R.add('handL', seg([0, -0.1 * S, 0], [0, -0.32 * S, 0], 0.008 * S, 0.008 * S, 4), c.dark);
  R.add('handL', X(cyl(0.05 * S, 0.06 * S, 0.12 * S, 6), [0, -0.38 * S, 0]), c.dark, { rough: 0.5, metal: 0.7 });
  R.add('handL', ball([0, -0.38 * S, 0], 0.04 * S), c.glow, { glow: 4 });
  R.cap('chest', [0, -0.3 * S, 0], [0, 0.25 * S, 0], 0.33 * S, 'body'); R.cap('head', [0, 0.02 * S, 0.02 * S], [0, 0.2 * S, 0.03 * S], 0.16 * S, 'head'); R.cap('robe', [0, -0.05 * S, 0], [0, -0.55 * S, 0], 0.3 * S, 'body');
  return makeCreature('oldsallow', R, Object.assign(P, { pose: poseHumanoid, attack: 'overhead', attack2: 'slam', holdR: true, idleClip: 'idle', gown: true, height: 4.6, radius: 1.5, stride: 1.5, walkCycle: 0.55, runCycle: 0.9, armSwing: 0.5, durs: { slam: 1.8, spikes: 1.6, summon: 1.6 }, lieH: 0.3,
    extra(B, a, t) { if (a === 'walk' || a === 'run') { const k = a === 'run' ? 0.5 : 0.7; B.thL.rotation.x *= k; B.thR.rotation.x *= k; B.shL.rotation.x *= k; B.shR.rotation.x *= k; }   // [polish] legs stay inside the robe
      if (a !== 'die') { B.spine.rotation.x += 0.18; B.neck.rotation.x -= 0.2; } B.robe.rotation.x = -B.hips.rotation.x * 0.6 - (B.thL.rotation.x + B.thR.rotation.x) * 0.3; B.bell.rotation.x = Math.sin(t * 1.3) * 0.08 + (a === 'slam' || a === 'spikes' ? Math.sin(t * 9) * 0.25 : 0); B.bell.rotation.z = Math.sin(t * 0.9) * 0.06; } }));
};
ENEMY_BUILDERS.caeric = () => {
  const R = new Rig(), c = { plate: '#4a5268', plate2: '#8a96b0', dark: '#1a1e28', cape: '#1a2440', cape2: '#2e4278', gold: '#d8b060', glow: '#a8d4ff', skin: '#c8b4a0', hair: '#d8dce4' };
  R.surfs({ [c.dark]: 'mail', [c.cape]: 'cloth', [c.cape2]: 'cloth', [c.skin]: 'skin', [c.hair]: 'hair' }, 'metal');
  const P = { S: 1.55, hipH: 0.97, torso: 0.27, shoulder: 0.23, arm: 0.31, fore: 0.29, legW: 0.11 };
  const H = humanoid(R, P), S = H.S, m = { rough: 0.22, metal: 0.9 };
  R.bone('cape', 'chest', 0, 0.18 * S, -0.15 * S); R.bone('cape2', 'cape', 0, -0.55 * S, -0.02 * S);
  humanLimbs(R, H, { leg: c.plate, leg2: c.plate2, arm: c.dark, fore: c.plate, foot: c.plate, hand: c.dark }, { thighR: 0.08, kneeR: 0.06, ankleR: 0.05, armR: 0.065, elbowR: 0.055, wristR: 0.045 });
  for (const sd of ['L', 'R']) { R.add('sh' + sd, ball([0, 0, 0.03 * S], 0.07 * S, 1, 1, 0.8), c.gold, m); R.add('sh' + sd, seg([0, -0.05 * S, 0.02 * S], [0, -H.shin * 0.9, 0.02 * S], 0.068 * S, 0.055 * S), c.plate, m); R.add('fa' + sd, seg([0, -0.04 * S, 0], [0, -H.fore * 0.9, 0], 0.06 * S, 0.05 * S), c.plate2, m); }
  // broad storm-steel cuirass with a glowing lightning seam
  R.add('chest', ball([0, 0.08 * S, 0.01 * S], 0.22 * S, 1.2, 1.1, 0.85), c.plate, m);
  const seam = extrudeShape([[0.0, 0.16], [0.04, 0.16], [-0.01, 0.03], [0.03, 0.03], [-0.04, -0.14], [-0.01, -0.02], [-0.05, -0.02]], 0.01, 0.002);
  R.add('chest', X(seam, [0, 0.08 * S, 0.18 * S], [0, 0, 0], [S, S, 1]), c.glow, { glow: 3 });
  R.add('spine', X(cyl(0.19 * S, 0.21 * S, 0.22 * S, 12), [0, 0.04 * S, 0]), c.plate2, m);
  R.add('hips', X(cyl(0.22 * S, 0.3 * S, 0.34 * S, 14, 1, true), [0, -0.12 * S, 0]), c.plate2, m);
  R.add('hips', X(box(0.2 * S, 0.5 * S, 0.02 * S), [0, -0.24 * S, 0.22 * S]), c.cape2);
  // heavy pauldrons with storm-rod spikes
  for (const [s, sd] of [[1, 'L'], [-1, 'R']]) {
    R.add('ua' + sd, X(ell(0.14 * S, 0.09 * S, 0.13 * S), [s * 0.03 * S, 0.03 * S, 0]), c.plate2, m);
    R.add('ua' + sd, X(new THREE.TorusGeometry(0.11 * S, 0.012 * S, 4, 12, PI), [s * 0.03 * S, 0.07 * S, 0], [0, PI / 2, 0]), c.gold, m);
    for (let k = 0; k < 2; k++) R.add('ua' + sd, spike([s * (0.07 + k * 0.04) * S, 0.08 * S, (k - 0.5) * 0.05 * S], [0, 0, s * -0.35], 0.016 * S, (0.16 - k * 0.04) * S, 5), c.glow, { glow: 1.4, rough: 0.1 });
  }
  // cape
  R.add('cape', X(box(0.46 * S, 0.62 * S, 0.015 * S), [0, -0.29 * S, 0]), c.cape);
  R.add('cape2', X(cyl(0.23 * S, 0.32 * S, 0.55 * S, 12, 1, true), [0, -0.22 * S, 0.05 * S], [0, 0, 0], [1, 1, 0.25]), c.cape2);
  // stern face, white hair, crown of lightning rods
  R.add('head', ball([0, 0.1 * S, 0.01 * S], 0.1 * S, 0.92, 1.12, 0.98), c.skin, { rough: 0.55 });
  for (const s of [1, -1]) R.add('head', ball([s * 0.035 * S, 0.11 * S, 0.09 * S], 0.012 * S, 1.3, 0.6, 0.5), c.glow, { glow: 5 });
  R.add('head', X(ell(0.11 * S, 0.1 * S, 0.11 * S), [0, 0.15 * S, -0.02 * S]), c.hair);
  R.add('head', X(ell(0.06 * S, 0.06 * S, 0.03 * S), [0, 0.03 * S, 0.08 * S]), c.hair);
  R.add('head', X(new THREE.TorusGeometry(0.1 * S, 0.014 * S, 6, 18), [0, 0.2 * S, 0], [PI / 2, 0, 0]), c.gold, m);
  for (let k = 0; k < 7; k++) { const a = (k / 7) * PI * 2; R.add('head', spike([Math.cos(a) * 0.1 * S, 0.2 * S, Math.sin(a) * 0.1 * S], [Math.sin(a) * 0.2, 0, -Math.cos(a) * 0.2], 0.012 * S, (k % 2 ? 0.08 : 0.15) * S, 4), k % 2 ? c.gold : c.glow, k % 2 ? m : { glow: 2, rough: 0.1 }); }
  // the Stormbound greatsword
  const bl = bladeGeo({ L: 1.3, w0: 0.045, w1: 0.034, th: 0.008, tip: 0.16, fuller: [0.04, 0.7, 0.3] });
  R.add('handR', X(bl, [0, -0.05 * S, 0.05 * S], [PI / 2 - 0.25, 0, 0]), c.plate2, { rough: 0.12, metal: 0.95, glow: 0.12 });
  R.add('handR', X(box(0.3, 0.03, 0.04), [0, -0.05 * S, 0.05 * S], [-0.25, 0, 0]), c.gold, m);
  R.add('handR', X(cyl(0.02, 0.02, 0.3, 8), [0, -0.05 * S, -0.1 * S], [PI / 2 - 0.25, 0, 0]), c.dark);
  R.add('handR', X(cyl(0.006, 0.006, 1.05, 4), [0, -0.05 * S + 0.6 * Math.sin(0.25), 0.05 * S + 0.6 * Math.cos(0.25)], [PI / 2 - 0.25, 0, 0]), c.glow, { glow: 3 });
  const dir = new V3(0, Math.sin(0.25), Math.cos(0.25));
  R.weapon('handR', [0, -0.05 * S + dir.y * 0.05, 0.05 * S + dir.z * 0.05], [0, -0.05 * S + dir.y * 1.35, 0.05 * S + dir.z * 1.35]);
  R.add('handL', X(new THREE.OctahedronGeometry(0.04 * S, 0), [0, -0.1 * S, 0.08 * S], [0, 0, 0], [0.6, 1.5, 0.6]), c.glow, { glow: 3 });
  R.cap('chest', [0, -0.15 * S, 0], [0, 0.18 * S, 0], 0.2 * S, 'body'); R.cap('head', [0, 0.04 * S, 0], [0, 0.16 * S, 0], 0.11 * S, 'head');
  R.cap('hips', [0, -0.05 * S, 0], [0, -0.3 * S, 0], 0.22 * S, 'body');
  return makeCreature('caeric', R, Object.assign(P, {
    pose: poseHumanoid, attack: 'slash', attack2: 'overhead', holdR: true, height: 2.8, radius: 0.6, stride: 1.0, walkCycle: 0.9, runCycle: 1.5, armSwing: 0.3,
    durs: { shards: 1.2, blink: 0.6, spikes: 1.5, summon: 1.5, cast: 1.2 },
    extra(B, a, t) { B.cape.rotation.x = 0.12 + Math.sin(t * 2.1) * 0.06 + (a === 'run' ? 0.5 : a === 'walk' ? 0.2 : 0); B.cape2.rotation.x = 0.1 + Math.sin(t * 2.1 - 0.6) * 0.08; B.cape.rotation.z = Math.sin(t * 1.3) * 0.04; },
  }));
};

const ALIAS = { slagbrute: 'slagbrute', snowhuskyeti: 'snowhusk', yeti: 'snowhusk', rimesentinel: 'rimesentinel', sentinel: 'rimesentinel', cinderimp: 'cinderimp', imp: 'cinderimp', queenisveld: 'isveld', isveld: 'isveld', vharka: 'vharka', gnarlroot: 'gnarlroot', wolf: 'thornwolf', boar: 'bramblehog', beetle: 'ashcrawler' };
function resolveType(id) {
  const def = G?.data?.ENEMIES?.[id];
  let k = String(def?.model || id || '').toLowerCase().replace(/[^a-z]/g, '');
  if (ENEMY_BUILDERS[k]) return k;
  if (ALIAS[k]) return ALIAS[k];
  for (const n in ENEMY_BUILDERS) if (k.includes(n) || n.includes(k)) return n;
  return 'mossling';
}
export function buildEnemy(typeId) { const k = resolveType(typeId); const e = ENEMY_BUILDERS[k](); e.typeId = typeId; return e; }
export function buildBoss(typeId) { return buildEnemy(typeId); }

// =====================================================================================
// NPCs (shopkeepers) — same rig system, idle animation + head look-at
// =====================================================================================
const NPC_LOOKS = {
  beginnerShop: { name: 'Tilla', skin: '#e8b890', hair: '#c86a2a', top: '#3a7a4a', top2: '#e8d8b0', legs: '#5a4030', S: 0.94, apron: '#d8c8a0', hat: 'kerchief', bun: true },
  weaponShop: { name: 'Marro Vance', skin: '#c89070', hair: '#2a1a14', top: '#7a1f1f', top2: '#d9a441', legs: '#2a2420', S: 1.04, beard: 'goatee', hat: 'cap', coat: true },
  armorShop: { name: 'Sefa Dun', skin: '#8a5a3a', hair: '#1a1210', top: '#3a4a5a', top2: '#9aa4ae', legs: '#2a2a30', S: 1.0, mail: true, hat: 'none', bun: false, braid: true },
  forge: { name: 'Brannoc', skin: '#d89a78', hair: '#8a3a1a', top: '#4a3a30', top2: '#2a2220', legs: '#3a2a20', S: 1.1, beard: 'full', apron: '#3a2a1e', bald: true, burly: true },
  barter: { name: 'Barter', skin: '#d8a888', hair: '#5a4a3a', top: '#5a4a6a', top2: '#c8b890', legs: '#3a3030', S: 1 },
};
export function buildNPC(role, look = null) {   // [anim] look: buildPerson's own clothes / hair
  const L = look || NPC_LOOKS[role] || NPC_LOOKS.barter, R = new Rig();
  R.surfs({ [L.skin]: 'skin', [L.hair]: 'hair', [L.top]: 'cloth', [L.legs]: 'cloth', [L.top2]: L.mail ? 'mail' : 'cloth', [L.apron]: 'leather', '#2a1e16': 'leather', '#c83a2a': 'cloth', '#5a3a20': 'wood', '#7a3a2a': 'skin' }, 'cloth'); R.aoReach = 0.04;
  const P = { S: L.S, hipH: 0.95, torso: 0.24, shoulder: L.burly ? 0.23 : 0.19, arm: 0.29, fore: 0.26, legW: 0.1 };
  const H = humanoid(R, P), S = H.S;
  humanLimbs(R, H, { leg: L.legs, arm: L.top, fore: L.coat ? L.top : L.skin, foot: '#2a1e16', hand: L.skin }, { thighR: 0.075, kneeR: 0.058, armR: L.burly ? 0.07 : 0.055, elbowR: L.burly ? 0.058 : 0.045, wristR: 0.038 });
  R.add('spine', X(cyl(0.15 * S, 0.17 * S, 0.24 * S, 12), [0, 0.04 * S, 0]), L.top);
  R.add('chest', ball([0, 0.07 * S, 0], 0.18 * S, L.burly ? 1.25 : 1.08, 1.05, 0.8), L.top);
  R.add('hips', X(cyl(0.16 * S, 0.18 * S, 0.16 * S, 12), [0, -0.02 * S, 0]), L.legs);
  R.add('chest', X(cyl(0.05 * S, 0.06 * S, 0.06 * S, 10), [0, 0.24 * S, 0]), L.skin);
  if (L.apron) { R.add('chest', X(box(0.26 * S, 0.3 * S, 0.02 * S), [0, -0.02 * S, 0.15 * S]), L.apron); R.add('hips', X(box(0.3 * S, 0.5 * S, 0.02 * S), [0, -0.24 * S, 0.17 * S]), L.apron); }
  if (L.coat) { R.add('hips', X(cyl(0.19 * S, 0.25 * S, 0.5 * S, 12, 1, true), [0, -0.24 * S, 0]), L.top); R.add('chest', X(box(0.04 * S, 0.36 * S, 0.02 * S), [0, 0.02 * S, 0.165 * S]), L.top2); for (let k = 0; k < 4; k++) R.add('chest', ball([0.035 * S, 0.14 * S - k * 0.08 * S, 0.17 * S], 0.012 * S), L.top2, { metal: 1, rough: 0.3 }); }
  if (L.mail) { R.add('chest', ball([0, 0.07 * S, 0], 0.19 * S, 1.1, 1.08, 0.84), L.top2, { metal: 0.9, rough: 0.45 }); R.add('hips', X(cyl(0.19 * S, 0.22 * S, 0.3 * S, 12, 1, true), [0, -0.14 * S, 0]), L.top2, { metal: 0.9, rough: 0.45 }); }
  if (!L.coat && !L.mail) R.add('chest', X(new THREE.TorusGeometry(0.17 * S, 0.02 * S, 6, 16), [0, -0.1 * S, 0], [PI / 2, 0, 0]), L.top2);
  // head
  R.add('head', ball([0, 0.1 * S, 0.01 * S], 0.105 * S, 0.92, 1.1, 1), L.skin, { rough: 0.6 });
  R.add('head', ball([0, 0.09 * S, 0.1 * S], 0.022 * S, 0.9, 1.1, 1.1), L.skin, { rough: 0.6 });   // nose
  for (const s of [1, -1]) { R.add('head', ball([s * 0.036 * S, 0.12 * S, 0.088 * S], 0.013 * S), '#f8f8f0', { rough: 0.3 }); R.add('head', ball([s * 0.036 * S, 0.12 * S, 0.098 * S], 0.007 * S), '#2a1e16', { rough: 0.2 }); R.add('head', X(box(0.035 * S, 0.008 * S, 0.01 * S), [s * 0.036 * S, 0.143 * S, 0.095 * S]), L.hair); R.add('head', ball([s * 0.098 * S, 0.1 * S, 0], 0.022 * S, 0.5, 1, 0.8), L.skin); }
  R.add('head', X(box(0.04 * S, 0.006 * S, 0.01 * S), [0, 0.055 * S, 0.098 * S]), '#7a3a2a');
  if (!L.bald) R.add('head', X(ell(0.11 * S, 0.1 * S, 0.11 * S), [0, 0.15 * S, -0.015 * S]), L.hair);
  else R.add('head', X(ell(0.108 * S, 0.06 * S, 0.1 * S), [0, 0.08 * S, -0.03 * S]), L.hair);
  if (L.bun) R.add('head', ball([0, 0.2 * S, -0.08 * S], 0.05 * S), L.hair);
  if (L.braid) for (let k = 0; k < 5; k++) R.add('head', ball([0, 0.08 * S - k * 0.06 * S, -0.11 * S - k * 0.01 * S], 0.028 * S), L.hair);
  if (L.beard === 'full') { R.add('head', X(ell(0.09 * S, 0.09 * S, 0.06 * S), [0, 0.03 * S, 0.06 * S]), L.hair); R.add('head', X(ell(0.05 * S, 0.012 * S, 0.02 * S), [0, 0.07 * S, 0.105 * S]), L.hair); }
  if (L.beard === 'goatee') { R.add('head', X(ell(0.025 * S, 0.035 * S, 0.02 * S), [0, 0.02 * S, 0.095 * S]), L.hair); R.add('head', X(ell(0.045 * S, 0.008 * S, 0.012 * S), [0, 0.07 * S, 0.105 * S]), L.hair); }
  if (L.hat === 'kerchief') R.add('head', X(ell(0.115 * S, 0.07 * S, 0.115 * S), [0, 0.17 * S, -0.01 * S]), '#c83a2a');
  if (L.hat === 'cap') { R.add('head', X(cyl(0.1 * S, 0.11 * S, 0.06 * S, 14), [0, 0.2 * S, -0.005 * S]), L.top); R.add('head', X(ell(0.12 * S, 0.012 * S, 0.12 * S), [0, 0.175 * S, 0.02 * S]), L.top); R.add('head', spike([0.06 * S, 0.22 * S, -0.04 * S], [-0.6, 0, -0.5], 0.008 * S, 0.12 * S, 4), L.top2); }
  // a prop in hand
  if (role === 'forge') { R.add('handR', seg([0, -0.04 * S, 0], [0, -0.04 * S, 0.32], 0.016, 0.016, 6), '#5a3a20'); R.add('handR', X(box(0.06, 0.06, 0.12), [0, -0.04 * S, 0.34], [0, PI / 2, 0]), '#3a3a3e', { metal: 1, rough: 0.4 }); }
  if (L.sword) {   // [anim] training sword: blade along the hand's +Z (same convention as the enemies)
    const hy = -0.05 * S;
    R.add('handR', seg([0, hy, -0.08], [0, hy, 0.07], 0.016, 0.016, 7), '#5a3a20');
    R.add('handR', X(box(0.17, 0.03, 0.03), [0, hy, 0.08]), '#6a6a70', { metal: 0.9, rough: 0.4 });
    R.add('handR', X(box(0.012, 0.045, 0.74), [0, hy, 0.46]), '#b8bcc4', { metal: 0.9, rough: 0.35 });
    R.add('handR', spike([0, hy, 0.83], [PI / 2, 0, 0], 0.024, 0.08, 4), '#b8bcc4', { metal: 0.9, rough: 0.35 });
    R.weapon('handR', [0, hy, 0.08], [0, hy, 0.9]);
  }
  if (L.shield) {   // [anim] round shield strapped to the left forearm
    R.add('faL', X(cyl(0.24 * S, 0.24 * S, 0.03, 18), [0.075 * S, -0.16 * S, 0], [0, 0, PI / 2]), L.shield, { surf: 'wood' });
    R.add('faL', X(new THREE.TorusGeometry(0.24 * S, 0.018, 6, 20), [0.08 * S, -0.16 * S, 0], [0, PI / 2, 0]), '#8a8a90', { metal: 0.9, rough: 0.45 });
    R.add('faL', ball([0.1 * S, -0.16 * S, 0], 0.055 * S, 0.6, 1, 1), '#8a8a90', { metal: 0.9, rough: 0.4 });
  }
  const npc = makeCreature('npc:' + role, R, Object.assign(P, { pose: poseHumanoid, holdR: role === 'forge' || !!L.sword, attack: 'overhead', attack2: 'slash', dieClip: L.sword ? 'die' : null, holdL: !!L.shield, height: 1.75 * S, radius: 0.35,
    idleArms: role === 'beginnerShop' ? (B, t) => { B.uaL.rotation.x = -0.35; B.faL.rotation.x = -1.2; B.uaR.rotation.x = -0.35; B.faR.rotation.x = -1.25; B.uaL.rotation.z = 0.35; B.uaR.rotation.z = -0.35; } :
      role === 'armorShop' ? (B, t) => { B.uaL.rotation.x = -0.2; B.uaL.rotation.z = 0.5; B.faL.rotation.x = -1.9; B.uaR.rotation.x = -0.2; B.uaR.rotation.z = -0.5; B.faR.rotation.x = -1.9; } :
        role === 'weaponShop' ? (B, t) => { const g = Math.max(0, Math.sin(t * 0.7)) ** 4; B.uaR.rotation.x = -0.9 * g - 0.1; B.faR.rotation.x = -0.9 * g - 0.2; B.uaR.rotation.z = -0.3 * g - 0.1; } : null,
    extra: role === 'forge' ? (B, a, t) => { const h = Math.max(0, Math.sin(t * 2.6)); B.uaR.rotation.x = -0.6 - 0.9 * h; B.faR.rotation.x = -0.9 + 0.5 * h; B.spine.rotation.x = 0.12; } : null }));
  npc.name = L.name;
  return npc;
}

/** [anim] townsfolk / guards: buildPerson({id, skin, hair, top, top2, legs, S, bun, braid, beard, hat, coat, apron, mail, sword, shield}) (geometry cached per id) */
export function buildPerson(look) { return buildNPC('person:' + look.id, look); }

// =====================================================================================
// PLAYER AVATARS (remote players) + first-person armour hands
// =====================================================================================
export function armorLook(armorId) {
  const it = G?.data?.ITEMS?.[armorId];
  const lk = Object.assign({ style: 'cloth', primary: '#6b5a44', secondary: '#3a2f24', metal: '#8f8f96', glow: null }, it?.look || {});
  if (!it && armorId) { const h = hash(String(armorId)); lk.primary = '#' + new THREE.Color().setHSL((h % 360) / 360, 0.35, 0.4).getHexString(); }
  lk.rarity = it?.rarity || 'common';
  return lk;
}
function armorPBR(style) { return style === 'plate' ? { rough: 0.32, metal: 0.85, surf: 'metal' } : style === 'mail' ? { rough: 0.45, metal: 0.7, surf: 'mail' } : style === 'scale' ? { rough: 0.4, metal: 0.7, surf: 'scale' } : style === 'leather' ? { rough: 0.62, metal: 0, surf: 'leather' } : { rough: 0.9, metal: 0, surf: 'cloth' }; }
// [gfx] default surface for an avatar/gauntlet part when the caller doesn't name one
const autoSurf = (color, o) => o.surf ?? (o.glow ? 'none' : (o.metal ?? 0) > 0.5 ? 'metal' : color === '#d8a888' ? 'skin' : (color === '#2a1e16' || color === '#4a3424' || color === '#3a2a1e' || color === '#3a2a1a') ? 'leather' : 'cloth');
// first-person gauntlet in grip space (handle axis = (0,0.34,-0.94) through the origin). side: 1 = right, -1 = left
function gauntletGeo(lk, side) {
  const parts = [], pbr = armorPBR(lk.style), metalPBR = { rough: 0.3, metal: 0.9 };
  const isMetal = lk.style === 'plate' || lk.style === 'mail' || lk.style === 'scale';
  const main = isMetal ? lk.primary : lk.secondary, trim = isMetal ? lk.secondary : lk.primary, glove = lk.style === 'plate' ? lk.primary : '#4a3424';
  const P = (geo, color, o = pbr) => parts.push({ geo, color, glow: o.glow || 0, pbr: [o.rough, o.metal], surf: surfId(color === '#4a3424' ? 'leather' : autoSurf(color, o)) });
  // the fist wraps the Z axis (later tilted to the handle axis): back of hand toward +X (right hand), palm/fingers toward -X
  P(X(ell(0.042, 0.047, 0.056, 14, 10), [0.014, -0.002, 0.006]), glove);                    // fist core (hides the grip)
  for (let k = 0; k < 4; k++) {                                                              // curled fingers rolling around the grip
    const z = -0.039 + k * 0.025, rr = k === 3 ? 0.88 : 1;
    P(X(new THREE.TorusGeometry(0.03 * rr, 0.0135 * rr, 7, 12, PI * 1.15), [0.004, 0.0, z], [0, 0, PI * 0.66]), glove);
    if (isMetal) P(X(box(0.016, 0.02, 0.021 * rr), [0.052, 0.024, z], [0, 0, -0.75]), main, metalPBR);   // knuckle plates
  }
  P(X(ell(0.014, 0.034, 0.015, 8, 6), [-0.006, 0.036, -0.036], [0.35, 0, 1.05]), glove);      // thumb over the top
  if (isMetal) P(X(ell(0.017, 0.05, 0.058, 10, 8), [0.05, 0.006, 0.012]), main, metalPBR);  // back-of-hand plate
  // cuff / bracer toward the wrist (+Z, slightly down)
  const cuff = X(cyl(0.042, 0.05, 0.13, 12, 1, true), [0.025, -0.012, 0.11], [PI / 2 + 0.1, 0, 0]);
  P(cuff, isMetal ? main : lk.primary, isMetal ? metalPBR : pbr);
  P(X(new THREE.TorusGeometry(0.046, 0.006, 6, 16), [0.025, -0.006, 0.05], [0.1, 0, 0]), trim, metalPBR);
  if (lk.glow) P(X(box(0.006, 0.006, 0.09), [0.074, -0.004, 0.11], [0.1, 0, 0]), lk.glow, { rough: 0.3, metal: 0, glow: 2.5 });
  bakeAO(parts, { reach: 0.025 });
  const g = mergeParts(parts, { colors: true, extra: { glow: 1, pbr: 2, surf: 1 } });
  g.rotateX(Math.atan2(0.34, 0.94));
  if (side < 0) mirrorX(g);
  return g;
}
function mirrorX(g) { const p = g.attributes.position, n = g.attributes.normal; for (let i = 0; i < p.count; i++) { p.setX(i, -p.getX(i)); n.setX(i, -n.getX(i)); } const idx = g.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.index.needsUpdate = true; g.computeBoundingSphere(); }
let _handMat = null;
function handMat() { if (!_handMat) { _handMat = creatureMat(1); } return _handMat; }
export function buildArmorHands(armorId) {
  const lk = armorLook(armorId);
  const right = new THREE.Mesh(gauntletGeo(lk, 1), handMat()), left = new THREE.Mesh(gauntletGeo(lk, -1), handMat());
  right.name = 'gauntletR'; left.name = 'gauntletL'; shadowFlags(right); shadowFlags(left);   // [gfx] first-person hands cast shadows
  return { left, right, armorId, dispose() { left.geometry.dispose(); right.geometry.dispose(); left.removeFromParent(); right.removeFromParent(); } };
}
function avatarParts(lk) {
  const pbr = armorPBR(lk.style), mp = { rough: 0.3, metal: 0.85 };
  const isPlate = lk.style === 'plate', isMetal = isPlate || lk.style === 'mail' || lk.style === 'scale';
  const head = [], torso = [], legs = [];
  const A = (arr, geo, color, o = pbr) => arr.push({ geo, color, glow: o.glow || 0, pbr: [o.rough, o.metal], surf: surfId(autoSurf(color, o)) });
  // HEAD (origin = eyes, faces -Z like the HMD)
  if (isPlate) {
    A(head, X(cyl(0.115, 0.12, 0.25, 16), [0, -0.02, 0.01]), lk.primary, mp);
    A(head, X(ell(0.116, 0.07, 0.122, 16, 8), [0, 0.1, 0.01]), lk.primary, mp);
    A(head, X(box(0.17, 0.018, 0.04), [0, 0.0, -0.11]), '#0a0a0c', { rough: 0.9, metal: 0 });
    A(head, X(box(0.022, 0.22, 0.04), [0, 0.0, -0.118]), lk.secondary, mp);
    A(head, X(box(0.02, 0.06, 0.22), [0, 0.17, 0.02]), lk.secondary, mp);
  } else if (isMetal) {
    A(head, X(ell(0.118, 0.12, 0.125, 16, 10), [0, 0.03, 0.01]), lk.metal || '#9a9aa2', mp);
    A(head, X(box(0.025, 0.12, 0.03), [0, -0.02, -0.122]), lk.metal || '#9a9aa2', mp);
    A(head, X(cyl(0.12, 0.13, 0.12, 14, 1, true), [0, -0.1, 0.01]), lk.secondary, { rough: 0.5, metal: 0.7 });
    A(head, X(ell(0.085, 0.1, 0.06), [0, -0.05, -0.07]), '#d8a888', { rough: 0.6, metal: 0 });
  } else {
    A(head, X(ell(0.105, 0.125, 0.115, 16, 10), [0, -0.02, 0.01]), '#d8a888', { rough: 0.6, metal: 0 });
    A(head, X(ell(0.125, 0.11, 0.13, 16, 10), [0, 0.04, 0.03]), lk.primary);                  // hood
    A(head, X(cyl(0.13, 0.16, 0.1, 14, 1, true), [0, -0.14, 0.02]), lk.primary);
    for (const s of [1, -1]) A(head, ball([s * 0.035, 0.0, -0.1], 0.012), '#1a1410', { rough: 0.3, metal: 0 });
  }
  if (lk.glow) A(head, X(box(0.16, 0.008, 0.01), [0, 0.0, -0.132]), lk.glow, { rough: 0.3, metal: 0, glow: 3 });
  // TORSO (origin = neck base, faces -Z)
  A(torso, X(ell(0.2, 0.26, 0.13, 14, 10), [0, -0.2, 0]), isMetal ? lk.primary : lk.primary, isMetal ? mp : pbr);
  A(torso, X(cyl(0.15, 0.17, 0.28, 14), [0, -0.5, 0]), lk.secondary, isPlate ? mp : pbr);
  A(torso, X(new THREE.TorusGeometry(0.16, 0.022, 6, 18), [0, -0.38, 0], [PI / 2, 0, 0]), isMetal ? lk.secondary : '#3a2a1a', { rough: 0.5, metal: 0.4 });
  for (const s of [1, -1]) A(torso, X(ell(0.1, 0.075, 0.1), [s * 0.2, -0.05, 0]), isMetal ? lk.secondary : lk.primary, isMetal ? mp : pbr);   // pauldrons
  if (isPlate) A(torso, X(box(0.04, 0.3, 0.03), [0, -0.2, -0.125]), lk.secondary, mp);
  if (lk.glow) A(torso, X(ell(0.035, 0.035, 0.02), [0, -0.15, -0.13]), lk.glow, { rough: 0.3, metal: 0, glow: 3 });
  // LEGS (origin = hips; each leg separate group)
  const leg = [];
  A(leg, seg([0, 0, 0], [0, -0.42, 0], 0.075, 0.055), lk.secondary, pbr);
  A(leg, seg([0, -0.42, 0], [0, -0.82, 0], 0.055, 0.045), isPlate ? lk.primary : '#3a2a1e', isPlate ? mp : pbr);
  A(leg, X(box(0.1, 0.07, 0.22), [0, -0.85, -0.04]), '#2a1e16', { rough: 0.7, metal: 0 });
  const MP = (arr, reach) => mergeParts(bakeAO(arr, { reach }), { colors: true, extra: { glow: 1, pbr: 2, surf: 1 } });
  return { head: MP(head, 0.03), torso: MP(torso, 0.05), leg: MP(leg, 0.04) };
}
const BLADE_Q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), new V3(0, 0.34, -0.94).normalize());
export function buildAvatar({ armorId = null, weaponItem = null, name = null } = {}) {
  const root = new THREE.Group(); root.name = 'avatar';
  const mat = creatureMat(1);
  const head = new THREE.Mesh(undefined, mat), torso = new THREE.Mesh(undefined, mat), legL = new THREE.Mesh(undefined, mat), legR = new THREE.Mesh(undefined, mat);
  const hips = new THREE.Group(); hips.add(legL, legR); legL.position.x = 0.1; legR.position.x = -0.1;
  const lHand = new THREE.Group(), rHand = new THREE.Group();
  const lG = new THREE.Mesh(undefined, mat), rG = new THREE.Mesh(undefined, mat); lHand.add(lG); rHand.add(rG);
  root.add(head, torso, hips, lHand, rHand);
  for (const m of [head, torso, legL, legR, lG, rG]) shadowFlags(m);   // [gfx]
  let weapon = null, tag = null, curArmor;
  const prev = new V3(); let walkPh = 0, init = false;
  const self = {
    root, head, torso, leftHand: lHand, rightHand: rHand,
    setArmor(id) {
      curArmor = id; const lk = armorLook(id); const p = avatarParts(lk);
      for (const m of [head, torso, legL, legR, lG, rG]) if (m.geometry) m.geometry.dispose();
      head.geometry = p.head; torso.geometry = p.torso; legL.geometry = p.leg; legR.geometry = p.leg.clone();
      lG.geometry = gauntletGeo(lk, -1); rG.geometry = gauntletGeo(lk, 1);
    },
    setWeapon(def) {
      if (weapon) { weapon.dispose(); weapon = null; }
      if (!def) return;
      weapon = buildWeapon(def, { upg: def.upg || 0 }); weapon.group.quaternion.copy(BLADE_Q); weapon.group.position.copy(weapon.gripOffset).negate().applyQuaternion(BLADE_Q); rHand.add(weapon.group);   // [u3] grip point in the fist
      self.weapon = weapon;
    },
    nameTag(text) {
      if (tag) { tag.material.map.dispose(); tag.material.dispose(); tag.removeFromParent(); tag = null; }
      if (!text) return;
      const { texture, aspect } = labelTexture(text, { font: 'bold 40px Georgia, serif' });
      tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false })); tag.scale.set(0.16 * aspect, 0.16, 1); tag.renderOrder = 20;
      root.add(tag);
    },
    // all in world space (root should sit in the scene at identity)
    setPose(hp, hq, lp, lq, rp, rq) {
      head.position.copy(hp); head.quaternion.copy(hq);
      _e2.setFromQuaternion(hq, 'YXZ'); const yaw = _e2.y;
      torso.position.set(hp.x + Math.sin(yaw) * 0.08, hp.y - 0.2, hp.z + Math.cos(yaw) * 0.08); torso.rotation.set(0, yaw, 0);
      const floorY = hp.y - Math.max(1.0, Math.min(1.75, hp.y - (self.floorY ?? (hp.y - 1.65))));
      hips.position.set(torso.position.x, Math.max(floorY + 0.88, torso.position.y - 0.62), torso.position.z); hips.rotation.set(0, yaw, 0);
      const legLen = hips.position.y - floorY; legL.scale.y = legR.scale.y = clamp(legLen / 0.88, 0.5, 1.1);
      if (init) { const d = Math.hypot(hp.x - prev.x, hp.z - prev.z); walkPh += d * 4.5; const a = Math.min(0.6, d * 40) * Math.sin(walkPh); legL.rotation.x = lerp(legL.rotation.x, a, 0.3); legR.rotation.x = lerp(legR.rotation.x, -a, 0.3); }
      prev.copy(hp); init = true;
      if (lp) { lHand.position.copy(lp); lHand.quaternion.copy(lq); lHand.visible = true; } else lHand.visible = false;
      if (rp) { rHand.position.copy(rp); rHand.quaternion.copy(rq); rHand.visible = true; } else rHand.visible = false;
      if (tag) tag.position.set(hp.x, hp.y + 0.32, hp.z);
    },
    dispose() { for (const m of [head, torso, legL, legR, lG, rG]) m.geometry?.dispose(); mat.dispose(); weapon?.dispose(); if (tag) { tag.material.map.dispose(); tag.material.dispose(); } root.removeFromParent(); },
  };
  self.setArmor(armorId); if (weaponItem) self.setWeapon(weaponItem); if (name) self.nameTag(name);
  return self;
}
const _e2 = new THREE.Euler();

// =====================================================================================
// [u3] FIRST-PERSON PLAYER BODY (Blade & Sorcery style) — built here, posed every frame by body.js
// ONE SkinnedMesh (1 draw call + 1 shadow draw): anatomical hands (palm with thenar/hypothenar pads, 4 fingers x 3
// phalanges, 3-bone thumb, knuckles, nails — or leather gloves / plate gauntlets per armour), arms (sleeves, bracers,
// mail, vambraces), torso, belt, legs, boots and a shadow-only head (casts a shadow, never drawn in colour).
// Bones are FLAT world-space bones (children of the mesh, which stays at the scene origin); finger/thumb bones are
// parented to their hand bone. body.js writes world poses directly.
// Hand space H (right hand): origin = wrist centre, fingers toward -Z, back of hand +Y, thumb on -X. Left = mirror in X.
// Limb bones: local +Y runs along the segment (joint -> next joint), local -Z = anterior (biceps / palm / kneecap side).
// =====================================================================================
export const PLAYER_HAND = {
  fingers: [   // MCP joint (H), phalanx lengths, radii (prox, mid, dist, tip), splay (rad about Y)
    { p: [-0.0285, 0.001, -0.093], L: [0.043, 0.025, 0.021], R: [0.0097, 0.0088, 0.0079, 0.0071], splay: 0.035 },
    { p: [-0.0090, 0.003, -0.098], L: [0.047, 0.029, 0.022], R: [0.0101, 0.0091, 0.0082, 0.0073], splay: 0.0 },
    { p: [0.0105, 0.001, -0.094], L: [0.044, 0.028, 0.022], R: [0.0094, 0.0086, 0.0077, 0.0069], splay: -0.03 },
    { p: [0.0285, -0.003, -0.085], L: [0.034, 0.021, 0.019], R: [0.0083, 0.0076, 0.0069, 0.0062], splay: -0.08 },
  ],
  // thumb CMC joint, rest direction of the metacarpal, nail-side hint, lengths, radii
  thumb: { p: [-0.024, -0.011, -0.03], d: [-0.55, -0.22, -0.8], n: [-0.72, 0.68, -0.1], L: [0.046, 0.033, 0.029], R: [0.0142, 0.0126, 0.0115, 0.0102] },
  palmHalf: 0.0145,
};
export const PLAYER_DIMS = { upper: 0.29, fore: 0.26, thigh: 0.44, shin: 0.42, ankle: 0.075, hipY: 0.955, hipJoint: [0.092, -0.02], torso: 0.48, chestY: 0.32, spineY: 0.15, shoulder: [0.185, 0.44, 0.0] };

const _bc = new THREE.Color();
function weldNormals(g) {   // average normals of coincident vertices (lathe/sphere seams) -> no seam creases
  const p = g.attributes.position, n = g.attributes.normal, map = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = Math.round(p.getX(i) * 1e5) + ',' + Math.round(p.getY(i) * 1e5) + ',' + Math.round(p.getZ(i) * 1e5);
    let a = map.get(k); if (!a) { a = []; map.set(k, a); } a.push(i);
  }
  for (const a of map.values()) {
    if (a.length < 2) continue;
    let x = 0, y = 0, z = 0; for (const i of a) { x += n.getX(i); y += n.getY(i); z += n.getZ(i); }
    const l = Math.hypot(x, y, z) || 1; for (const i of a) n.setXYZ(i, x / l, y / l, z / l);
  }
  n.needsUpdate = true; return g;
}
// tapered capsule along -Z from 0 to len (joint spheres overlap the neighbours -> smooth knuckles when bent)
function phalanxGeo(len, r0, r1, seg = 10, flat = 0.88) {
  const pr = [], n0 = LODK < 1 ? 1 : 4, n1 = LODK < 1 ? 2 : 5;   // [u5] fewer rings for reduced LOD
  for (let i = 0; i <= n0; i++) { const a = -PI / 2 + (i / n0) * PI / 2; pr.push([r0 * Math.cos(a), r0 * Math.sin(a)]); }
  for (let i = 1; i <= n1; i++) { const a = (i / n1) * PI / 2; pr.push([r1 * Math.cos(a), len + r1 * Math.sin(a) * 1.08]); }
  const g = lathe(pr, seg); g.rotateX(-PI / 2); g.scale(1, flat, 1);
  return weldNormals(g);
}
// loft: rings of ellipses along +Y. st: [{y, rx, rz, cx, cz, c, s, r, m, g}] -> {geo, vcol, surf, pbr, glow}
function loftGeo(st, N = 14, caps = [true, true]) {
  N = segK(N, 5);   // [u5]
  const pos = [], idx = [], cols = [], surf = [], pbr = [], glow = [];
  const push = (x, y, z, s) => { pos.push(x, y, z); _bc.set(s.c); cols.push(_bc.r, _bc.g, _bc.b); surf.push(surfId(s.s)); pbr.push(s.r, s.m); glow.push(s.g || 0); };
  for (const s of st) for (let i = 0; i < N; i++) { const a = i / N * PI * 2; push((s.cx || 0) + s.rx * Math.cos(a), s.y, (s.cz || 0) + s.rz * Math.sin(a), s); }
  const R = st.length;
  for (let r = 0; r < R - 1; r++) for (let i = 0; i < N; i++) { const a = r * N + i, b = r * N + (i + 1) % N, c = a + N, d = b + N; idx.push(a, c, b, b, c, d); }
  if (caps[0]) { const s = st[0], ci = pos.length / 3; push(s.cx || 0, s.y - Math.min(s.rx, s.rz) * 0.35, s.cz || 0, s); for (let i = 0; i < N; i++) idx.push(ci, i, (i + 1) % N); }
  if (caps[1]) { const s = st[R - 1], ci = pos.length / 3, o = (R - 1) * N; push(s.cx || 0, s.y + Math.min(s.rx, s.rz) * 0.35, s.cz || 0, s); for (let i = 0; i < N; i++) idx.push(ci, o + (i + 1) % N, o + i); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  return { geo: g, vcol: new Float32Array(cols), surf: new Float32Array(surf), pbr: new Float32Array(pbr), glow: new Float32Array(glow) };
}
// anatomy stations [y, rx, rz, cz] + covers [{y0, y1, add, c, s, r, m, g}] (later covers win) -> loft stations with
// doubled rings at every cover edge (a crisp sleeve / bracer / boot lip instead of a colour smear)
function coverStations(base, covers, skin) {
  const at = (y) => {
    let i = 0; while (i < base.length - 2 && base[i + 1][0] < y) i++;
    const A = base[i], B = base[i + 1], t = clamp((y - A[0]) / ((B[0] - A[0]) || 1), 0, 1), k = t * t * (3 - 2 * t);
    return [y, lerp(A[1], B[1], k), lerp(A[2], B[2], k), lerp(A[3] || 0, B[3] || 0, k)];
  };
  const state = (y, below) => { let s = skin; for (const c of covers) if (below ? (y > c.y0 && y <= c.y1) : (y >= c.y0 && y < c.y1)) s = c; return s; };
  const ys = new Set(base.map(b => b[0]));
  const edges = new Set(); for (const c of covers) { for (const y of [c.y0, c.y1]) if (y > base[0][0] && y < base[base.length - 1][0]) edges.add(y); }
  for (const y of edges) ys.delete(y);
  const out = [];
  const mk = (y, s) => { const a = at(y), add = s.add || 0; return { y, rx: a[1] + add, rz: a[2] + add, cz: a[3], c: s.c, s: s.s, r: s.r, m: s.m, g: s.g || 0 }; };
  const all = [...ys, ...edges].sort((a, b) => a - b);
  for (const y of all) {
    if (edges.has(y)) { const lo = state(y, true), hi = state(y, false); out.push(mk(y, lo)); if (lo !== hi) out.push(mk(y + 0.0001, hi)); }
    else out.push(mk(y, state(y, false)));
  }
  return out;
}
function bodyMat() {   // creature PBR + near-camera dithered fade (never in your face) + shadow-only parts (glow < -0.5)
  const m = creatureMat(1);
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    base(sh, r);
    sh.uniforms.surfA = { value: SURF_U.a.map((v, i) => i === SURF.skin ? new THREE.Vector4(0, 1, 0, 38) : v) };    // fine pores (~1 mm)
    sh.uniforms.surfB = { value: SURF_U.b.map((v, i) => i === SURF.skin ? new THREE.Vector4(0.00006, 0.07, 0.18, 0) : v) };
    sh.uniforms.surfC = { value: SURF_U.c.map((v, i) => i === SURF.skin ? new THREE.Vector4(0, 0, 0, 0) : v) };
    sh.uniforms.nearFade = { value: m.userData.nearFade }; sh.uniforms.lodFade = { value: m.userData.lodFade };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 nearFade; uniform vec2 lodFade;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  if (vGlow < -0.5) discard;
  { float kf = smoothstep(nearFade.x, nearFade.y, length(vViewPosition));
    float dith = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (kf < 0.999 && kf <= dith) discard;
    if (lodFade.y != 0.0) { float d2 = fract(dith * 7.31 + 0.137); if (lodFade.y > 0.0 ? d2 >= lodFade.x : d2 < lodFade.x) discard; } }`);   // [u5] LOD cross-fade (complementary dither)
  };
  m.userData.nearFade = new THREE.Vector2(0.1, 0.17);
  m.userData.lodFade = new THREE.Vector2(1, 0);   // [u5] x = fade amount, y = +1 fading in / -1 fading out / 0 off
  m.customProgramCacheKey = () => 'ss27body2';
  return m;
}
const mirQ = (q) => q.set(q.x, -q.y, -q.z, q.w);
function basisQuat(x, y, z) { return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); }
// thumb metacarpal rest orientation (local -Z = metacarpal direction, +Y = nail side)
export function thumbRestQuat(d = PLAYER_HAND.thumb.d, n = PLAYER_HAND.thumb.n) {
  const Z = new V3(...d).normalize().negate(), Y = new V3(...n); Y.addScaledVector(Z, -Y.dot(Z)).normalize();
  return basisQuat(new V3().crossVectors(Y, Z), Y, Z);
}

// [u4] visible head for OTHER players' bodies (local player keeps the shadow-only head). Head bone space: origin = eyes
// (HMD), -Z forward, +Y up. Face, ears, eyes, hair + armour-style headgear (hood / leather cap / mail coif + nasal helm / great helm).
const tor = (r, t, rs, ts, arc) => new THREE.TorusGeometry(r, t, segK(rs, 3), segK(ts, 6), arc);   // [u5] LOD-aware torus
function playerHeadParts(lk, P) {
  const style = lk.style, SKIN = '#c99272', HAIR = '#3b2a1c', LIP = '#a86a5c';
  const sk = { color: SKIN, surf: 'skin', rough: 0.55, metal: 0 }, hair = { color: HAIR, surf: 'hair', rough: 0.75, metal: 0 };
  const mtl = (c, s = 'metal') => ({ color: c, surf: s, rough: s === 'metal' ? 0.3 : 0.45, metal: s === 'metal' ? 0.88 : 0.7 });
  const cap = (r, th0, th1, ph0 = 0, ph1 = PI * 2, ws = 22, hs = 12) => new THREE.SphereGeometry(r, ws, hs, ph0, ph1, th0, th1);
  const open = () => {   // unit sphere (lower rim cut) with an oval face opening toward -Z
    const g = cap(1, 0, PI * 0.86, 0, PI * 2, 34, 22), p = g.attributes.position, a = g.index.array, keep = [];
    for (let i = 0; i < a.length; i += 3) {
      let n = 0; for (let k = 0; k < 3; k++) { const v = a[i + k]; if (p.getZ(v) < -0.15 && (p.getX(v) / 0.6) ** 2 + ((p.getY(v) + 0.36) / 0.52) ** 2 < 1) n++; }
      if (n === 3) continue;   // fully inside the opening
      keep.push(a[i], a[i + 1], a[i + 2]);
    }
    const done = new Set();   // snap rim vertices onto the oval -> smooth edge
    for (const v of keep) {
      if (done.has(v)) continue; done.add(v);
      const x = p.getX(v), y = p.getY(v), z = p.getZ(v), L = Math.hypot(x / 0.6, (y + 0.36) / 0.52);
      if (z < -0.15 && L < 1) { const nx = x / L, ny = -0.36 + (y + 0.36) / L; p.setXYZ(v, nx, ny, -Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))); }
    }
    g.setIndex(keep); g.computeVertexNormals(); return g;
  };
  const H = (geo, pos, rot, scl, o) => P(X(geo, pos, rot, scl), 'head', o);
  const lo = LODK < 0.45, D = (fn) => { if (!lo) fn(); };   // [u5] far LOD: skip the small face details
  const fullHelm = style === 'plate';
  if (!fullHelm) {
    H(ell(0.078, 0.097, 0.099, 20, 14), [0, 0.035, 0.062], [0, 0, 0], 1, sk);                // cranium
    H(ell(0.067, 0.07, 0.074, 18, 12), [0, -0.036, 0.03], [0, 0, 0], 1, sk);                 // face + jaw
    D(() => H(ell(0.026, 0.02, 0.022, 12, 8), [0, -0.087, -0.014], [0, 0, 0], 1, sk));                // chin
    D(() => H(ell(0.06, 0.015, 0.024, 16, 8), [0, 0.019, -0.022], [0, 0, 0], 1, sk));                 // brow ridge
    D(() => H(ell(0.011, 0.03, 0.014, 10, 8), [0, -0.014, -0.041], [-0.35, 0, 0], 1, sk));            // nose bridge
    D(() => H(ell(0.012, 0.0105, 0.011, 10, 8), [0, -0.038, -0.049], [0, 0, 0], 1, sk));              // nose tip
    D(() => H(ell(0.02, 0.0055, 0.008, 12, 6), [0, -0.066, -0.044], [0, 0, 0], 1, { color: LIP, surf: 'skin', rough: 0.45, metal: 0 }));
    for (const s of [-1, 1]) {
      D(() => H(ell(0.02, 0.014, 0.016, 10, 8), [s * 0.035, -0.019, -0.012], [0, 0, 0], 1, sk));       // cheekbone
      D(() => H(ell(0.0105, 0.028, 0.019, 10, 8), [s * 0.077, -0.008, 0.07], [0, 0, s * 0.12], 1, sk));   // ear
      H(ell(0.0125, 0.0085, 0.007, 12, 8), [s * 0.031, 0.0, -0.027], [0, 0, 0], 1, { color: '#e6ddd0', surf: 'none', rough: 0.25, metal: 0 });
      H(ell(0.0058, 0.0058, 0.0022, 10, 6), [s * 0.031, 0.0, -0.0335], [0, 0, 0], 1, { color: '#3a2a1c', surf: 'none', rough: 0.2, metal: 0 });
      D(() => H(ell(0.017, 0.0042, 0.006, 10, 6), [s * 0.031, 0.021, -0.044], [0, 0, -s * 0.12], 1, hair));   // eyebrow
    }
  }
  H(cyl(0.05, 0.057, 0.16, 14), [0, -0.12, 0.078], [0, 0, 0], 1, sk);                            // neck
  if (style === 'cloth') {
    H(open(), [0, 0.03, 0.066], [0, 0, 0], [0.098, 0.118, 0.118], { color: lk.primary, surf: 'cloth', rough: 0.9, metal: 0 });
    H(cyl(0.085, 0.12, 0.12, 18, 1, true), [0, -0.135, 0.08], [0, 0, 0], 1, { color: lk.primary, surf: 'cloth', rough: 0.9, metal: 0 });   // cowl
  } else if (style === 'leather') {
    H(ell(0.083, 0.09, 0.104, 20, 12), [0, 0.042, 0.066], [0, 0, 0], 1, hair);                  // hair under the cap
    H(cap(1, 0, PI * 0.5), [0, 0.045, 0.062], [-0.12, 0, 0], [0.091, 0.1, 0.11], { color: lk.primary, surf: 'leather', rough: 0.6, metal: 0 });
    D(() => H(tor(0.093, 0.007, 6, 26), [0, 0.04, 0.058], [PI / 2 - 0.12, 0, 0], [1, 1.15, 1], { color: '#2e2018', surf: 'leather', rough: 0.6, metal: 0 }));
  } else if (style === 'mail' || style === 'scale') {
    const coif = style === 'scale' ? mtl(lk.primary, 'scale') : mtl(lk.secondary || '#9a9aa0', 'mail');
    H(open(), [0, 0.03, 0.064], [0, 0, 0], [0.093, 0.114, 0.112], coif);
    H(cyl(0.08, 0.115, 0.12, 18, 1, true), [0, -0.135, 0.08], [0, 0, 0], 1, coif);
    H(cap(1, 0, PI * 0.47), [0, 0.05, 0.062], [-0.1, 0, 0], [0.1, 0.112, 0.118], mtl(lk.metal || '#9a9aa2'));   // nasal helm
    H(box(0.011, 0.045, 0.006), [0, 0.016, -0.05], [0.1, 0, 0], 1, mtl(lk.metal || '#9a9aa2'));   // nasal
    D(() => H(tor(0.1, 0.006, 6, 28), [0, 0.054, 0.06], [PI / 2 - 0.1, 0, 0], [1, 1.17, 1], mtl(lk.secondary || '#6a6a70')));
  } else {   // plate: closed great helm
    const pm = mtl(lk.primary), tm = mtl(lk.secondary || '#6a6a70');
    H(cyl(0.104, 0.112, 0.2, 22, 1, true), [0, -0.035, 0.05], [0, 0, 0], 1, pm);
    H(cap(1, 0, PI * 0.5), [0, 0.065, 0.05], [0, 0, 0], [0.104, 0.07, 0.104], pm);
    H(ell(0.098, 0.012, 0.1, 18, 4), [0, -0.135, 0.05], [0, 0, 0], 1, pm);                   // underside
    const dark = { color: '#08080a', surf: 'none', rough: 0.9, metal: 0 }, HR = 0.1065;
    H(new THREE.CylinderGeometry(HR, HR, 0.014, segK(18), 1, true, PI - 0.62, 1.24), [0, 0.0, 0.05], [0, 0, 0], 1, dark);   // eye slit (on the helm surface)
    D(() => H(box(0.016, 0.19, 0.012), [0, -0.035, -0.057], [0, 0, 0], 1, tm));                        // centre ridge
    D(() => H(tor(0.104, 0.007, 6, 28, PI), [0, 0.065, 0.05], [0, PI / 2, 0], [1, 0.72, 1], tm));   // crest band
    D(() => { for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { const a = PI + s * (0.2 + i * 0.12); H(ell(0.004, 0.004, 0.003, 6, 4), [Math.sin(a) * HR, -0.06 - (i % 2) * 0.012, 0.05 + Math.cos(a) * HR], [0, a, 0], 1, dark); } });   // breaths
    if (lk.glow) H(ell(0.02, 0.006, 0.01), [0, 0.0, -0.064], [0, 0, 0], 1, { color: lk.glow, surf: 'none', rough: 0.3, metal: 0, glow: 2.2 });
  }
}
// [u5] opts.lod: 0 full | 1 reduced (8-25 m / crowds: ~1/4 the triangles, same skeleton, simple fingers) | 2 far (~1/15:
// no finger bones, mitten fists). opts.weapon: [{geo, color, rough, metal, glow, surf}] in the held weapon's group space ->
// skinned to a flat 'weap' bone (weapon drawn in the body's single draw call; body.js poses the bone).
const PB_CACHE = new Map();
export function buildPlayerBody(armorId, opts = {}) {
  const prevK = LODK, lod = opts.lod | 0; LODK = lod === 1 ? 0.46 : lod >= 2 ? 0.34 : 1;
  try { return buildPlayerBody0(armorId, opts, lod); } finally { LODK = prevK; }
}
function buildPlayerBody0(armorId, opts, lod) {   // [u4] opts.head: visible head (other players)
  const lk = armorLook(armorId), style = lk.style;
  const isPlate = style === 'plate', isMail = style === 'mail' || style === 'scale', isLeather = style === 'leather';
  const SKIN = '#c99272', NAIL = '#cf9d8a';
  const skin = { c: SKIN, s: 'skin', r: 0.52, m: 0 };
  const cloth = (c) => ({ c, s: 'cloth', r: 0.9, m: 0 });
  const leather = (c) => ({ c, s: 'leather', r: 0.6, m: 0 });
  const metal = (c, s = 'metal') => ({ c, s, r: s === 'metal' ? 0.3 : 0.45, m: s === 'metal' ? 0.88 : 0.7 });
  const GLOVE = '#3b2a1f', BOOT = '#3a2a1e';
  const gloved = isPlate || isMail;
  const handSurf = gloved ? leather(GLOVE) : skin;

  // ---------------- bones ----------------
  const bones = [], by = {};
  const D = PLAYER_DIMS;
  const bone = (name, parent, pos, quat) => { const b = new THREE.Bone(); b.name = name; b.position.set(...pos); if (quat) b.quaternion.copy(quat); (parent ? by[parent] : null)?.add(b); bones.push(b); by[name] = b; return b; };
  const DOWN = new THREE.Quaternion().setFromAxisAngle(new V3(0, 0, 1), PI);
  const HANDQ = basisQuat(new V3(-1, 0, 0), new V3(0, 0, 1), new V3(0, 1, 0));
  bone('pelvis', null, [0, D.hipY, 0]); bone('spine', null, [0, D.hipY + D.spineY, 0]); bone('chest', null, [0, D.hipY + D.chestY, 0]);
  bone('head', null, [0, 1.62, 0]);
  const sideName = { '-1': 'L', '1': 'R' };
  for (const s of [-1, 1]) {
    const n = sideName[s];
    const hx = s * D.hipJoint[0], hy = D.hipY + D.hipJoint[1];
    bone('thigh' + n, null, [hx, hy, 0], DOWN); bone('shin' + n, null, [hx, hy - D.thigh, 0], DOWN); bone('foot' + n, null, [hx, hy - D.thigh - D.shin, 0]);
    const sx = s * D.shoulder[0], sy = D.hipY + D.shoulder[1];
    bone('upper' + n, null, [sx, sy, 0], DOWN); bone('fore' + n, null, [sx, sy - D.upper, 0], DOWN); bone('hand' + n, null, [sx, sy - D.upper - D.fore, 0], HANDQ);
    if (lod >= 2) continue;   // [u5] far LOD: no finger bones
    PLAYER_HAND.fingers.forEach((f, fi) => {
      const q0 = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), f.splay); if (s < 0) mirQ(q0);
      bone(`f${fi}a${n}`, 'hand' + n, [f.p[0] * (s < 0 ? -1 : 1), f.p[1], f.p[2]], q0);
      bone(`f${fi}b${n}`, `f${fi}a${n}`, [0, 0, -f.L[0]]); bone(`f${fi}c${n}`, `f${fi}b${n}`, [0, 0, -f.L[1]]);
    });
    const T = PLAYER_HAND.thumb, tq = thumbRestQuat(); if (s < 0) mirQ(tq);
    bone('t0' + n, 'hand' + n, [T.p[0] * (s < 0 ? -1 : 1), T.p[1], T.p[2]], tq);
    bone('t1' + n, 't0' + n, [0, 0, -T.L[0]]); bone('t2' + n, 't1' + n, [0, 0, -T.L[1]]);
  }
  if (opts.weapon) bone('weap', null, [0, 0, 0]);   // [u5] merged held weapon (far LODs): opts.weapon = () => parts
  const root = new THREE.Group(); for (const b of bones) if (!b.parent) root.add(b);
  root.updateMatrixWorld(true);
  const BI = (name) => { const b = by[name] || by[name.replace(/^[ft]\d[a-c]?([LR])$/, 'hand$1')]; return bones.indexOf(b); };   // [u5] far LOD: finger weights -> hand
  // [u5] geometry cache (other players): same armour + LOD + weapon -> one shared geometry, each body its own skeleton
  const ck = opts.cacheKey || null; let geo = ck ? PB_CACHE.get(ck)?.geo : null;
  if (!geo) {

  // ---------------- parts ----------------
  const parts = [];
  // part in a bone's local frame. o: {color|vcol, surf, rough, metal, glow, tint(x,y,z,nx,ny,nz)->[r,g,b], w(x,y,z)->[[bone,w]...], mirror}
  const P = (geo, boneName, o) => parts.push({ geo, bone: boneName, o });
  const smoothW = (a, b, x) => smooth(a, b, x);
  const limbW = (own, prev, next, y0, y1, y2, y3, kp = 0.5, kn = 0.5) => (x, y) => {
    const wp = prev != null ? kp * (1 - smoothW(y0, y1, y)) : 0, wn = next != null ? kn * smoothW(y2, y3, y) : 0;
    return [[own, 1 - wp - wn], [prev ?? own, wp], [next ?? own, wn]];
  };

  if (opts.weapon) { const wl = typeof opts.weapon === 'function' ? opts.weapon() : opts.weapon; for (const wp of wl || []) P(wp.geo, 'weap', { color: wp.color, rough: wp.rough ?? 0.4, metal: wp.metal ?? 0.5, glow: wp.glow || 0, surf: wp.surf || 'none', w: () => [[BI('weap'), 1]] }); }
  // ---- torso (pelvis space: y up from the hip centre, front = -Z)
  const tBase = [[-0.135, 0.06, 0.05, 0], [-0.12, 0.115, 0.085, 0], [-0.07, 0.158, 0.102, 0], [0.0, 0.172, 0.112, 0.004], [0.1, 0.16, 0.105, 0],
    [0.18, 0.15, 0.1, -0.005], [0.27, 0.16, 0.108, -0.012], [0.35, 0.172, 0.112, -0.016], [0.415, 0.178, 0.102, -0.008], [0.46, 0.152, 0.086, 0.0],
    [0.49, 0.085, 0.066, 0.008], [0.53, 0.06, 0.058, 0.014], [0.6, 0.056, 0.056, 0.02]];
  const tunic = isPlate ? metal(lk.primary) : isMail ? metal(lk.secondary || '#9a9aa0', style === 'scale' ? 'scale' : 'mail') : isLeather ? leather(lk.primary) : cloth(lk.primary);
  if (style === 'scale') tunic.c = lk.primary;
  const tCovers = [
    { y0: -0.2, y1: 0.49, add: 0.004, ...cloth(isPlate || isMail ? '#3a3028' : lk.secondary) },
    { y0: -0.035, y1: 0.475, add: 0.009, ...tunic },
    { y0: -0.035, y1: -0.02, add: 0.012, ...tunic },
    { y0: 0.075, y1: 0.125, add: 0.014, ...leather('#2e2018') },
  ];
  if (isPlate) tCovers.push({ y0: 0.2, y1: 0.44, add: 0.02, ...metal(lk.primary) });
  const torso = loftGeo(coverStations(tBase, tCovers, skin), 18);
  P(torso.geo, 'pelvis', { lofted: torso, w: (x, y) => {
    const wc = smooth(0.22, 0.36, y), wpv = 1 - smooth(0.04, 0.18, y);
    return [[BI('pelvis'), wpv], [BI('chest'), wc], [BI('spine'), Math.max(0, 1 - wpv - wc)]];
  } });
  // belt buckle + glow emblem
  P(X(box(0.045, 0.04, 0.012), [0, 0.1, -0.118]), 'pelvis', { color: lk.metal || '#a08850', surf: 'metal', rough: 0.3, metal: 0.9, w: () => [[BI('pelvis'), 1]] });
  if (lk.glow) P(X(ell(0.02, 0.02, 0.006), [0, 0.33, -0.135]), 'pelvis', { color: lk.glow, surf: 'none', rough: 0.3, metal: 0, glow: 2.2, w: () => [[BI('chest'), 1]] });
  // head + neck: shadow only (glow -1 -> discarded in the colour pass)
  if (opts.head) playerHeadParts(lk, P);   // [u4] other players: real head
  else {
  P(X(ell(0.09, 0.115, 0.105, 12, 8), [0, 0.03, 0.075]), 'head', { color: '#000', surf: 'none', rough: 1, metal: 0, glow: -1 });
  P(X(cyl(0.055, 0.06, 0.16, 8), [0, -0.1, 0.09]), 'head', { color: '#000', surf: 'none', rough: 1, metal: 0, glow: -1 });
  }

  for (const s of [-1, 1]) {
    const n = sideName[s];
    // ---- legs
    const thBase = [[-0.05, 0.07, 0.075, 0], [0.0, 0.088, 0.092, -0.005], [0.1, 0.083, 0.088, -0.01], [0.25, 0.068, 0.072, -0.008], [0.38, 0.056, 0.058, -0.004], [0.44, 0.052, 0.055, -0.006], [0.48, 0.048, 0.05, -0.004]];
    const pants = cloth(isPlate || isMail ? '#3a3028' : lk.secondary);
    const thC = [{ y0: -1, y1: 1, add: 0.004, ...pants }];
    if (isPlate) thC.push({ y0: 0.02, y1: 0.3, add: 0.012, ...metal(lk.primary) });
    const th = loftGeo(coverStations(thBase, thC, skin), 14);
    P(th.geo, 'thigh' + n, { lofted: th, w: limbW(BI('thigh' + n), BI('pelvis'), BI('shin' + n), -0.05, 0.07, 0.4, 0.47) });
    const shBase = [[-0.035, 0.048, 0.05, -0.004], [0.0, 0.051, 0.054, -0.006], [0.08, 0.053, 0.06, 0.008], [0.15, 0.051, 0.056, 0.008], [0.28, 0.04, 0.042, 0.002], [0.38, 0.035, 0.037, 0], [0.43, 0.034, 0.036, 0]];
    const shC = [{ y0: -1, y1: 0.2, add: 0.004, ...pants }, { y0: 0.17, y1: 1, add: 0.011, ...leather(BOOT) }, { y0: 0.17, y1: 0.215, add: 0.016, ...leather('#45321f') }];
    if (isPlate) shC.push({ y0: 0.03, y1: 0.33, add: 0.017, ...metal(lk.primary) });
    const sh = loftGeo(coverStations(shBase, shC, skin), 14);
    P(sh.geo, 'shin' + n, { lofted: sh, w: limbW(BI('shin' + n), BI('thigh' + n), BI('foot' + n), -0.035, 0.05, 0.37, 0.43, 0.5, 0.45) });
    if (isPlate) P(X(ell(0.05, 0.05, 0.03, 10, 8), [0, -0.005, -0.05]), 'shin' + n, { color: lk.secondary, surf: 'metal', rough: 0.3, metal: 0.88, w: () => [[BI('shin' + n), 0.6], [BI('thigh' + n), 0.4]] });
    // boot (foot space: ankle origin, toes -Z, sole at y = -ankle)
    const ft = [[0.0, 0.028, 0.032, -0.042], [0.02, 0.038, 0.05, -0.026], [0.07, 0.043, 0.064, -0.012], [0.12, 0.046, 0.047, -0.03], [0.18, 0.05, 0.034, -0.043], [0.23, 0.046, 0.026, -0.05], [0.26, 0.036, 0.021, -0.054], [0.277, 0.016, 0.013, -0.056]];
    const fl = loftGeo(ft.map(a => ({ y: a[0], rx: a[1], rz: a[2], cz: a[3], c: BOOT, s: 'leather', r: 0.55, m: 0 })), 14);
    fl.geo.rotateX(-PI / 2); fl.geo.translate(0, 0, 0.07);
    { const p = fl.geo.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < -0.066) { _bc.set('#1e1610'); fl.vcol.set([_bc.r, _bc.g, _bc.b], i * 3); fl.pbr[i * 2] = 0.8; } }
    P(fl.geo, 'foot' + n, { lofted: fl, w: (x, y) => { const k = 0.35 * smooth(-0.01, 0.03, y); return [[BI('foot' + n), 1 - k], [BI('shin' + n), k]]; } });

    // ---- arms
    const uaBase = [[-0.035, 0.03, 0.034, 0], [0.0, 0.046, 0.05, 0], [0.05, 0.05, 0.052, -0.003], [0.12, 0.044, 0.048, -0.006], [0.2, 0.039, 0.043, -0.004], [0.27, 0.036, 0.037, 0], [0.31, 0.034, 0.035, 0]];
    const sleeve = isPlate || isMail ? metal(style === 'scale' ? lk.primary : (lk.secondary || '#9a9aa0'), style === 'scale' ? 'scale' : 'mail') : cloth(isLeather ? lk.secondary : lk.primary);
    if (isPlate) { sleeve.c = '#8a8c92'; sleeve.s = 'mail'; sleeve.r = 0.45; sleeve.m = 0.7; }
    const ua = loftGeo(coverStations(uaBase, [{ y0: -1, y1: 1, add: 0.005, ...sleeve }], skin), 14);
    P(ua.geo, 'upper' + n, { lofted: ua, w: limbW(BI('upper' + n), BI('chest'), BI('fore' + n), -0.03, 0.06, 0.25, 0.31) });
    if (isPlate) {   // pauldron dome + rim
      P(X(ell(0.075, 0.06, 0.075, 14, 8), [0, 0.01, 0]), 'upper' + n, { color: lk.primary, surf: 'metal', rough: 0.3, metal: 0.88, w: () => [[BI('upper' + n), 0.6], [BI('chest'), 0.4]] });
      P(X(tor(0.07, 0.006, 6, 18), [0, 0.045, 0], [PI / 2, 0, 0]), 'upper' + n, { color: lk.secondary, surf: 'metal', rough: 0.3, metal: 0.88, w: () => [[BI('upper' + n), 0.7], [BI('chest'), 0.3]] });
    }
    const faBase = [[-0.025, 0.034, 0.032, 0], [0.0, 0.037, 0.035, 0.003], [0.045, 0.0395, 0.036, -0.004], [0.1, 0.036, 0.03, -0.003], [0.17, 0.0305, 0.023, 0], [0.225, 0.0275, 0.0188, 0], [0.252, 0.027, 0.0176, 0], [0.272, 0.0255, 0.0158, 0], [0.285, 0.018, 0.011, 0]];
    const faC = [];
    if (style === 'cloth') faC.push({ y0: -1, y1: 0.12, add: 0.006, ...cloth(lk.primary) }, { y0: 0.1, y1: 0.12, add: 0.009, ...cloth(lk.secondary) });
    else if (isLeather) faC.push({ y0: -1, y1: 0.03, add: 0.005, ...cloth(lk.secondary) }, { y0: 0.06, y1: 0.215, add: 0.007, ...leather(lk.primary) }, { y0: 0.06, y1: 0.075, add: 0.009, ...leather('#2e2018') }, { y0: 0.2, y1: 0.215, add: 0.009, ...leather('#2e2018') });
    else if (isMail) faC.push({ y0: -1, y1: 0.2, add: 0.005, ...sleeve }, { y0: 0.19, y1: 1, add: 0.006, ...leather(GLOVE) });
    else faC.push({ y0: -1, y1: 0.05, add: 0.005, ...sleeve }, { y0: 0.02, y1: 0.215, add: 0.011, ...metal(lk.primary) }, { y0: 0.2, y1: 1, add: 0.007, ...leather(GLOVE) });
    if (lk.glow && (isPlate || isMail)) faC.push({ y0: 0.16, y1: 0.172, add: isPlate ? 0.012 : 0.007, c: lk.glow, s: 'none', r: 0.3, m: 0, g: 2.2 });
    const fa = loftGeo(coverStations(faBase, faC, isMail || isPlate ? leather(GLOVE) : skin), 14);
    P(fa.geo, 'fore' + n, { lofted: fa, w: limbW(BI('fore' + n), BI('upper' + n), BI('hand' + n), -0.025, 0.05, 0.215, 0.27, 0.5, 0.5) });

    // ---- hand (H space, built as a right hand, mirrored for the left)
    const H = PLAYER_HAND, hb = 'hand' + n, mir = s < 0;
    const skinTint = gloved ? null : (x, y, z, nx, ny) => {   // palm lighter + pinker, back of the hand a touch darker
      const pk = clamp(-ny, 0, 1), bk = clamp(ny, 0, 1);
      return [1 + 0.07 * pk - 0.03 * bk, 1 + 0.02 * pk - 0.05 * bk, 1 + 0.03 * pk - 0.05 * bk];
    };
    const hs = handSurf;
    const palm = sph(1, 24, 14); {
      const p = palm.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const sx = Math.sign(x) * Math.pow(Math.abs(x), 0.6), sy = Math.sign(y) * Math.pow(Math.abs(y), 0.8), sz = Math.sign(z) * Math.pow(Math.abs(z), 0.62);
        const t = (1 - sz) / 2;                                    // 0 wrist .. 1 knuckles
        const halfW = lerp(0.0285, 0.0415, smooth(0.0, 0.7, t)), halfT = lerp(0.0125, H.palmHalf, smooth(0, 0.5, t));
        let yy = sy * halfT + (sy > 0 ? 0.0028 * (1 - sx * sx) : -0.0012 * Math.sin(PI * t));
        let zz = 0.006 - t * 0.1;
        zz += sx > 0 ? sx * 0.009 * t : sx * 0.002 * t;          // knuckle row curves back toward the pinky
        p.setXYZ(i, sx * halfW, yy, zz);
      }
      palm.computeVertexNormals(); weldNormals(palm);
    }
    const handW = (x, y, z) => { const k = 0.4 * smooth(-0.025, 0.006, z); return [[BI(hb), 1 - k], [BI('fore' + n), k]]; };
    P(palm, hb, { ...hs, tint: skinTint, w: handW, mirror: mir });
    P(X(ell(0.0175, 0.0135, 0.031, 12, 8), [-0.021, -0.0115, -0.036], [0, -0.35, 0.25]), hb, { ...hs, tint: skinTint, mirror: mir, w: () => [[BI(hb), 0.55], [BI('t0' + n), 0.45]] });   // thenar
    P(X(ell(0.012, 0.0095, 0.031, 10, 8), [0.024, -0.008, -0.047]), hb, { ...hs, tint: skinTint, mirror: mir, w: () => [[BI(hb), 1]] });                 // hypothenar
    if (gloved) P(X(cyl(0.034, 0.033, 0.03, 14, 1, true), [0, -0.001, 0.008], [PI / 2, 0, 0], [1, 0.68, 1]), hb, { ...leather('#2e2018'), mirror: mir, w: () => [[BI(hb), 0.5], [BI('fore' + n), 0.5]] });
    if (lod >= 2) {   // [u5] far LOD: closed fist (mitten) + thumb blob around the handle
      P(X(ell(0.043, 0.03, 0.036, 8, 6), [0.002, -0.026, -0.088]), hb, { ...hs, mirror: mir, w: () => [[BI(hb), 1]] });
      P(X(ell(0.014, 0.013, 0.028, 6, 4), [-0.03, -0.034, -0.062], [0, -0.5, 0]), hb, { ...hs, mirror: mir, w: () => [[BI(hb), 1]] });
      continue;
    }
    if (isPlate) {   // back-of-hand plate + knuckle guard
      P(X(ell(0.04, 0.009, 0.042, 14, 6), [0.001, 0.0145, -0.05], [0.06, 0, 0]), hb, { color: lk.primary, surf: 'metal', rough: 0.3, metal: 0.88, mirror: mir, w: () => [[BI(hb), 1]] });
      P(X(cyl(0.006, 0.006, 0.078, 8), [0.0, 0.012, -0.093], [0, 0, PI / 2]), hb, { color: lk.secondary, surf: 'metal', rough: 0.3, metal: 0.88, mirror: mir, w: () => [[BI(hb), 1]] });
    }
    H.fingers.forEach((f, fi) => {
      for (let j = 0; j < 3; j++) {
        const bn = `f${fi}${'abc'[j]}${n}`, r0 = f.R[j], r1 = f.R[j + 1];
        P(phalanxGeo(f.L[j], r0, r1, 10), bn, { ...hs, tint: skinTint, w: () => [[BI(bn), 1]] });
        if (j === 2 && !gloved && !lod) P(X(ell(r1 * 0.74, r1 * 0.26, f.L[2] * 0.5, 12, 6), [0, (r0 + r1) * 0.5 * 0.88 - r1 * 0.1, -f.L[2] * 0.6 - r1 * 0.2], [-0.06, 0, 0]), bn, { color: NAIL, surf: 'none', rough: 0.34, metal: 0, w: () => [[BI(bn), 1]] });
        if (isPlate && !lod) P(X(ell(r0 * 1.12, r0 * 0.62, f.L[j] * 0.5, 10, 6), [0, r0 * 0.5, -f.L[j] * 0.5]), bn, { color: lk.primary, surf: 'metal', rough: 0.3, metal: 0.88, w: () => [[BI(bn), 1]] });
      }
    });
    { const T = H.thumb;
      for (let j = 0; j < 3; j++) {
        const bn = `t${j}${n}`;
        P(phalanxGeo(T.L[j], T.R[j], T.R[j + 1], 10, 0.9), bn, { ...hs, tint: skinTint, w: () => [[BI(bn), 1]] });
      }
      if (!gloved && !lod) P(X(ell(T.R[3] * 0.8, T.R[3] * 0.26, T.L[2] * 0.5, 12, 6), [0, (T.R[2] + T.R[3]) * 0.5 * 0.9 - T.R[3] * 0.1, -T.L[2] * 0.58 - T.R[3] * 0.2], [-0.06, 0, 0]), 't2' + n, { color: NAIL, surf: 'none', rough: 0.34, metal: 0, w: () => [[BI('t2' + n), 1]] });
      if (isPlate) P(X(ell(T.R[1] * 1.12, T.R[1] * 0.62, T.L[1] * 0.5, 10, 6), [0, T.R[1] * 0.5, -T.L[1] * 0.5]), 't1' + n, { color: lk.primary, surf: 'metal', rough: 0.3, metal: 0.88, w: () => [[BI('t1' + n), 1]] });
    }
  }

  // ---------------- assemble: local -> rest world, per-vertex colour / pbr / skin ----------------
  const out = [];
  const lin = new THREE.Color();
  for (const pt of parts) {
    const g = pt.geo, o = pt.o, n = g.attributes.position.count;
    if (!g.index) { const idx = []; for (let i = 0; i < n; i++) idx.push(i); g.setIndex(idx); }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (o.mirror) mirrorX(g);
    const pos = g.attributes.position, nor = g.attributes.normal;
    const L = o.lofted;
    const vcol = L ? L.vcol : new Float32Array(n * 3), pbr = L ? L.pbr : new Float32Array(n * 2), surf = L ? L.surf : new Float32Array(n), glow = L ? L.glow : new Float32Array(n);
    const si = new Float32Array(n * 4), sw = new Float32Array(n * 4);
    if (!L) lin.set(o.c ?? o.color ?? '#ffffff');
    const own = BI(pt.bone);
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (!L) {
        let r = lin.r, gg = lin.g, b = lin.b;
        if (o.tint) { const t = o.tint(o.mirror ? -x : x, y, z, nor.getX(i), nor.getY(i), nor.getZ(i)); r *= t[0]; gg *= t[1]; b *= t[2]; }
        vcol[i * 3] = r; vcol[i * 3 + 1] = gg; vcol[i * 3 + 2] = b;
        pbr[i * 2] = o.r ?? o.rough ?? 0.8; pbr[i * 2 + 1] = o.m ?? o.metal ?? 0; surf[i] = surfId(o.s ?? o.surf ?? 'skin'); glow[i] = o.g ?? o.glow ?? 0;
      }
      const ws = o.w ? o.w(o.mirror ? -x : x, y, z) : [[own, 1]];
      let tot = 0; for (let k = 0; k < 4; k++) { const e = ws[k]; if (!e || !(e[1] > 0)) continue; si[i * 4 + k] = e[0]; sw[i * 4 + k] = e[1]; tot += e[1]; }
      if (tot > 0) for (let k = 0; k < 4; k++) sw[i * 4 + k] /= tot; else { si[i * 4] = own; sw[i * 4] = 1; }
    }
    g.applyMatrix4(by[pt.bone].matrixWorld);
    out.push({ geo: g, vcol, pbr, surf, glow, skinIndex: si, skinWeight: sw });
  }
  geo = mergeParts(out, { colors: true, extra: { glow: 1, pbr: 2, surf: 1, skinIndex: 4, skinWeight: 4 } });
  geo.clearGroups(); out.forEach(p => p.geo.dispose());
  geo.boundingSphere.radius = 3;
  if (ck) PB_CACHE.set(ck, { geo, refs: 0 });
  }   // [u5] end of the cached-geometry block
  const ce = ck ? PB_CACHE.get(ck) : null; if (ce) ce.refs++;
  const material = bodyMat();
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.name = 'playerBody'; mesh.frustumCulled = false;
  mesh.add(root); mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  shadowFlags(mesh, true, true);
  const fingers = {}, thumbs = {};
  if (lod < 2) for (const s of ['L', 'R']) {
    fingers[s] = PLAYER_HAND.fingers.map((f, fi) => ['a', 'b', 'c'].map(k => by[`f${fi}${k}${s}`]));
    thumbs[s] = [by['t0' + s], by['t1' + s], by['t2' + s]];
  }
  const noF = lod >= 2;
  return {
    mesh, bones: by, root, fingers: noF ? null : fingers, thumbs: noF ? null : thumbs, armorId, style, nearFade: material.userData.nearFade, lod, lodFade: material.userData.lodFade,
    fingerRest: noF ? null : { L: fingers.L.map(a => a[0].quaternion.clone()), R: fingers.R.map(a => a[0].quaternion.clone()) },
    thumbRest: noF ? null : { L: thumbs.L[0].quaternion.clone(), R: thumbs.R[0].quaternion.clone() },
    tris: geo.index.count / 3,
    dispose() { if (ce) { if (--ce.refs <= 0) { PB_CACHE.delete(ck); geo.dispose(); } } else geo.dispose(); material.dispose(); mesh.removeFromParent(); },
  };
}


// [u5] held weapon -> body parts for the far LODs (geometry in the weapon group's space, one colour per material).
// lod 1: the real geometry (identical shape -> no pop when the real weapon swaps out); lod 2: one box per mesh part.
const _avgCol = new Map();
function texAvg(t) {
  const k = t?.uuid; if (!k) return null; if (_avgCol.has(k)) return _avgCol.get(k);
  let c = null;
  try { const img = t.image; if (img && (img.width || img.videoWidth)) { const cv = document.createElement('canvas'); cv.width = cv.height = 4; const x = cv.getContext('2d'); x.drawImage(img, 0, 0, 4, 4); const d = x.getImageData(0, 0, 4, 4).data; let r = 0, g = 0, b = 0; for (let i = 0; i < 64; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } c = new THREE.Color().setRGB(r / 4080, g / 4080, b / 4080, THREE.SRGBColorSpace); } } catch (_) { c = null; }
  if (c) _avgCol.set(k, c); return c;
}
function matLook(m) {
  const col = (m.color ? m.color.clone() : new THREE.Color(1, 1, 1));
  const a = texAvg(m.map); if (a) col.multiply(a); else if (m.map) col.multiplyScalar(0.55);
  const e = m.emissive, ei = (m.emissiveIntensity ?? 1) * (e ? Math.max(e.r, e.g, e.b) : 0);
  if (ei > 0.15) return { color: e.clone().multiplyScalar(1 / Math.max(e.r, e.g, e.b, 1e-4)), glow: Math.min(2.5, ei), rough: 0.4, metal: 0 };
  return { color: col, glow: 0, rough: m.roughness ?? 0.5, metal: m.metalness ?? 0 };
}
export function weaponLodParts(w, lod = 1) {
  const out = []; if (!w?.group) return out;
  const g = w.group, inv = new THREE.Matrix4(), rel = new THREE.Matrix4();
  g.updateMatrixWorld(true); inv.copy(g.matrixWorld).invert();
  g.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position || o.visible === false) return;
    rel.multiplyMatrices(inv, o.matrixWorld);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const src = o.geometry, groups = Array.isArray(o.material) && src.groups.length ? src.groups : [{ start: 0, count: src.index ? src.index.count : src.attributes.position.count, materialIndex: 0 }];
    for (const gr of groups) {
      const m = mats[gr.materialIndex] || mats[0]; if (!m || m.visible === false || m.transparent || m.opacity < 1) continue;   // glow/trail cards stay out
      let geo;
      if (lod >= 2) {
        if (!src.boundingBox) src.computeBoundingBox();
        const bb = src.boundingBox, sz = new V3(), c = new V3(); bb.getSize(sz); bb.getCenter(c);
        if (gr !== groups[0]) continue;   // one box per mesh
        const dims = [sz.x, sz.y, sz.z].sort((a, b) => b - a); if (dims[1] > 0.12) continue;   // a merged multi-part fitting: its box would be a slab
        geo = new THREE.BoxGeometry(Math.max(sz.x, 0.004), Math.max(sz.y, 0.004), Math.max(sz.z, 0.004)); geo.translate(c.x, c.y, c.z);
      } else {
        const idx = src.index ? src.index.array : null, pa = src.attributes.position, na = src.attributes.normal;
        const n = gr.count, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { const v = idx ? idx[gr.start + i] : gr.start + i; pos[i * 3] = pa.getX(v); pos[i * 3 + 1] = pa.getY(v); pos[i * 3 + 2] = pa.getZ(v); if (na) { nor[i * 3] = na.getX(v); nor[i * 3 + 1] = na.getY(v); nor[i * 3 + 2] = na.getZ(v); } }
        geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); if (na) geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); else geo.computeVertexNormals();
        geo = mergeVertices(geo);
      }
      geo.applyMatrix4(rel);
      out.push({ geo, ...matLook(m) });
    }
  });
  return out;
}
function mergeVertices(g) {   // tiny indexer (de-duplicate identical position+normal) so the body assembler gets an indexed geometry
  const p = g.attributes.position, n = g.attributes.normal, map = new Map(), P = [], N = [], I = [];
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * 1e5)},${Math.round(p.getY(i) * 1e5)},${Math.round(p.getZ(i) * 1e5)},${Math.round(n.getX(i) * 100)},${Math.round(n.getY(i) * 100)},${Math.round(n.getZ(i) * 100)}`;
    let j = map.get(k); if (j === undefined) { j = P.length / 3; map.set(k, j); P.push(p.getX(i), p.getY(i), p.getZ(i)); N.push(n.getX(i), n.getY(i), n.getZ(i)); }
    I.push(j);
  }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); o.setIndex(I);
  g.dispose(); return o;
}

// =====================================================================================
// module API
// =====================================================================================
export { mergeParts };
export const api = { buildWeapon, buildEnemy, buildBoss, buildNPC, buildPerson, buildAvatar, buildArmorHands, armorLook, buildPlayerBody, PLAYER_HAND, PLAYER_DIMS, weaponLodParts };   // [u5] weaponLodParts   // [u3] buildPlayerBody
export function init(game) {
  G = game || null;
  if (G) G.models = api;
  return api;
}
export default api;
export { creatureMat };   // [anim] animals.js dresses premade animals in the same fur shader
