// world.js — Helper 1 (World & Art). Hub (Emberhold) + 3 floors. See docs/RPG_CONTRACT.md "World API".
// Static props are merged per material (few draw calls), repeated props are InstancedMesh, terrain is one splat-blended mesh.
import * as THREE from 'three';
import { tex, newArea as texNewArea, dropUnused as texDropUnused, ready as texReady, glowTexture, bannerTexture, signTexture, labelTexture, canvasTexture } from './textures.js';
import { mergeParts, buildNPC, buildWeapon, weaponLodParts } from './models.js';
import { indexLod, thinCards, terrainLod, instancedLod, grassCull, updateViews, clearViews } from './lod.js';   // [final] LOD + view culling

const V3 = THREE.Vector3;
let G = null, scene = null, renderer = null;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

// ------------------------------------------------------------------ noise
function makeNoise(seed) {
  const r = rng(seed), p = new Uint8Array(512), g = [];
  for (let i = 0; i < 256; i++) { p[i] = i; const a = r() * Math.PI * 2; g.push([Math.cos(a), Math.sin(a)]); }
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 256; i++) p[i + 256] = p[i];
  const f = t => t * t * t * (t * (t * 6 - 15) + 10);
  function n2(x, y) {
    const X = Math.floor(x), Y = Math.floor(y), xf = x - X, yf = y - Y, xi = X & 255, yi = Y & 255;
    const d = (h, dx, dy) => { const v = g[h]; return v[0] * dx + v[1] * dy; };
    const aa = p[p[xi] + yi], ab = p[p[xi] + yi + 1], ba = p[p[xi + 1] + yi], bb = p[p[xi + 1] + yi + 1];
    const u = f(xf), v = f(yf);
    return lerp(lerp(d(aa, xf, yf), d(ba, xf - 1, yf), u), lerp(d(ab, xf, yf - 1), d(bb, xf - 1, yf - 1), u), v) * 1.41;
  }
  n2.fbm = (x, y, oct = 4) => { let a = 0.5, s = 0, fq = 1; for (let i = 0; i < oct; i++) { s += a * n2(x * fq, y * fq); fq *= 2.03; a *= 0.5; } return s; };
  n2.ridge = (x, y, oct = 4) => { let a = 0.5, s = 0, fq = 1; for (let i = 0; i < oct; i++) { s += a * (1 - Math.abs(n2(x * fq, y * fq))); fq *= 2.03; a *= 0.5; } return s; };
  return n2;
}

// ------------------------------------------------------------------ geometry helpers
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new V3(), _p = new V3();
function T(geo, pos = [0, 0, 0], rot = [0, 0, 0], scl = 1) {
  _e.set(rot[0], rot[1], rot[2]); _q.setFromEuler(_e);
  if (typeof scl === 'number') _s.set(scl, scl, scl); else _s.set(scl[0], scl[1], scl[2]);
  _m.compose(_p.set(pos[0], pos[1], pos[2]), _q, _s); geo.applyMatrix4(_m); return geo;
}
// world-scale planar UVs by dominant normal axis (call in the frame you want the texture aligned to)
function wuv(geo, s = 0.5, swap = false) {
  const P = geo.attributes.position, N = geo.attributes.normal; const uv = new Float32Array(P.count * 2);
  for (let i = 0; i < P.count; i++) {
    const nx = Math.abs(N.getX(i)), ny = Math.abs(N.getY(i)), nz = Math.abs(N.getZ(i));
    let u, v; const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    if (ny >= nx && ny >= nz) { u = x; v = z; } else if (nx >= nz) { u = z; v = y; } else { u = x; v = y; }
    if (swap) { const t = u; u = v; v = t; }
    uv[i * 2] = u * s; uv[i * 2 + 1] = v * s;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return geo;
}
// [tex] Helper 1: texel-density-correct UVs for props/buildings (call in the part's LOCAL frame, before rotating it).
// grainUV: texture u (wood grain / board length) runs along the part's longest axis, v across it; v is snapped so a thin
// beam sits in the middle of one board (no gap line running down a post); random u offset breaks repetition.
const _uvr = rng(2701);
function grainUV(geo, s = 0.7, boards = 8) {
  geo.computeBoundingBox(); const b = geo.boundingBox, lo = [b.min.x, b.min.y, b.min.z], hi = [b.max.x, b.max.y, b.max.z];
  const ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const P = geo.attributes.position, N = geo.attributes.normal, uv = new Float32Array(P.count * 2), p = [0, 0, 0];
  const uo = _uvr() * 7, bo = (Math.floor(_uvr() * boards) + 0.5) / boards;
  for (let i = 0; i < P.count; i++) {
    p[0] = P.getX(i); p[1] = P.getY(i); p[2] = P.getZ(i);
    const ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i));
    const d = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    // grain along the longer in-plane axis of this face; across-axis centred on one board
    let a = (d + 1) % 3, c = (d + 2) % 3; if (ext[c] > ext[a]) { const t = a; a = c; c = t; }
    uv[i * 2] = p[a] * s + uo; uv[i * 2 + 1] = (p[c] - (lo[c] + hi[c]) / 2) * s + bo;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return geo;
}
// cylUV: Cylinder/Cone geometry (local frame): sides wrap a whole number of tiles around the real circumference and follow the
// slant length (no stretching / seams / squashed caps); caps get planar metres. grain=true -> texture u runs along the height.
function cylUV(geo, s = 0.5, grain = false) {
  const pr = geo.parameters || {}, rt = pr.radiusTop ?? 0, rb = pr.radiusBottom ?? pr.radius ?? 1, h = pr.height ?? 1;
  const around = Math.max(1, Math.round(Math.PI * (rt > 0 ? rt + rb : rb * 1.6) * s)), slant = Math.hypot(h, rb - rt);   // cones: sized for the lower (visible) part
  const P = geo.attributes.position, N = geo.attributes.normal, UV = geo.attributes.uv, uo = _uvr() * 5;
  for (let i = 0; i < P.count; i++) {
    if (Math.abs(N.getY(i)) > 0.99) { UV.setXY(i, P.getX(i) * s + uo, P.getZ(i) * s); continue; }
    const a = UV.getX(i) * around, l = UV.getY(i) * slant * s;
    if (grain) UV.setXY(i, l + uo, a); else UV.setXY(i, a, l + uo);
  }
  UV.needsUpdate = true; return geo;
}
// latheUV: lathe (balusters, barrels): around = real circumference, along = height in metres
function latheUV(geo, s = 0.5) {
  const P = geo.attributes.position, UV = geo.attributes.uv; let rs = 0;
  for (let i = 0; i < P.count; i++) rs += Math.hypot(P.getX(i), P.getZ(i));
  const around = Math.max(1, Math.round(2 * Math.PI * (rs / P.count) * s)), uo = _uvr() * 5;
  for (let i = 0; i < P.count; i++) UV.setXY(i, UV.getX(i) * around, P.getY(i) * s + uo);
  UV.needsUpdate = true; return geo;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 12, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
// [tex] beam/board helper: box with grain-aligned UVs, then placed (pos/rot) -> use for every timber/plank part
const tbox = (w, h, d, pos, rot, s = 0.7) => T(grainUV(box(w, h, d), s), pos, rot);
function tri(a, b, c) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c], 3)); g.computeVertexNormals(); return g; }
// rough rock: displaced icosahedron with object-space box UVs
function rockGeo(seed, detail = 2, sx = 1, sy = 0.7, sz = 1, amp = 0.28) {
  // displaced icosphere + a few cleavage planes (flat fractured faces), baked AO in vertex colours (darker at the base / in creases)
  const n = makeNoise(seed), r = rng(seed * 7 + 1); const g = mergeVertices(new THREE.IcosahedronGeometry(1, detail));
  const P = g.attributes.position, planes = [];
  for (let k = 0; k < 5; k++) { const a = r() * Math.PI * 2, e = (r() - 0.3) * 1.2; planes.push([new V3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)), 0.72 + r() * 0.2]); }
  const v = new V3();
  for (let i = 0; i < P.count; i++) {
    v.set(P.getX(i), P.getY(i), P.getZ(i));
    const d = 1 + amp * n.fbm(v.x * 1.3 + 5, v.z * 1.3 + v.y * 0.9, 4) + 0.1 * (n.ridge(v.x * 2.2 + v.y, v.z * 2.2, 3) - 0.5) + 0.04 * n(v.x * 6, v.y * 6 + v.z);
    v.multiplyScalar(d);
    for (const [pn, off] of planes) { const t = v.dot(pn) - off; if (t > 0) v.addScaledVector(pn, -t * 0.88); }
    P.setXYZ(i, v.x * sx, Math.max(v.y * sy, -0.25 * sy), v.z * sz);
  }
  g.computeVertexNormals();
  const N = g.attributes.normal, col = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) { const y = P.getY(i) / sy, k = clamp(0.5 + 0.5 * smooth(-0.3, 0.5, y) + 0.12 * N.getY(i), 0.35, 1.08); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  wuv(g, 0.42); return g;
}
function mergeVertices(g) {   // weld for smooth normals (icosahedron in r160 is non-indexed)
  const P = g.attributes.position, map = new Map(), pos = [], idx = [];
  for (let i = 0; i < P.count; i++) {
    const k = `${P.getX(i).toFixed(4)},${P.getY(i).toFixed(4)},${P.getZ(i).toFixed(4)}`;
    let j = map.get(k); if (j === undefined) { j = pos.length / 3; map.set(k, j); pos.push(P.getX(i), P.getY(i), P.getZ(i)); } idx.push(j);
  }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setIndex(idx); return o;
}
function setColor(geo, c, ao = 0) {   // vertex colour with optional height AO (darker at the bottom)
  const P = geo.attributes.position, col = new Float32Array(P.count * 3), cc = new THREE.Color(c);
  geo.computeBoundingBox(); const y0 = geo.boundingBox.min.y, y1 = geo.boundingBox.max.y;
  for (let i = 0; i < P.count; i++) { const k = ao ? lerp(1 - ao, 1, smooth(y0, y0 + (y1 - y0) * 0.6, P.getY(i))) : 1; col[i * 3] = cc.r * k; col[i * 3 + 1] = cc.g * k; col[i * 3 + 2] = cc.b * k; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); return geo;
}

// batches static geometry per material -> one mesh per material
class Batch {
  constructor() { this.items = new Map(); }
  add(material, geo, color) { if (material.__tint) { color = color ?? material.__tint; material = material.mat; } if (material.userData.autoUV) wuv(geo, material.userData.autoUV); /* [tex] metal: world-planar UVs */ let e = this.items.get(material.uuid); if (!e) this.items.set(material.uuid, e = { material, parts: [] }); const c = geo.attributes.color; e.parts.push(c ? { geo, vcol: c.array } : { geo, color: color ?? '#ffffff' }); return geo; }
  // cell > 0: split each material's parts into cell x cell m tiles, so both the eye pass and the (±22 m) shadow pass cull per tile
  build(parent, { cell = 0 } = {}) {
    const out = [];
    for (const e of this.items.values()) {
      if (!e.parts.length) continue;
      const bins = new Map();
      for (const p of e.parts) {
        let k = 0;
        if (cell) { p.geo.computeBoundingBox(); const b = p.geo.boundingBox; k = Math.floor((b.min.x + b.max.x) / 2 / cell) + ',' + Math.floor((b.min.z + b.max.z) / 2 / cell); }
        let a = bins.get(k); if (!a) bins.set(k, a = []); a.push(p);
      }
      for (const parts of bins.values()) {
        const g = mergeParts(parts, { colors: !!e.material.vertexColors });
        parts.forEach(p => p.geo.dispose());
        const m = new THREE.Mesh(g, e.material); m.matrixAutoUpdate = false; m.updateMatrix(); parent.add(m); out.push(m);
        const lit = isLitMat(e.material), glow = !!e.material.userData.noShadow;
        shadowHint(m, lit && !glow && !e.material.transparent, lit && !glow);
      }
    }
    this.items.clear(); return out;
  }
}

// ------------------------------------------------------------------ materials (per area, disposed on unload)
// [gfx] Environment look (Helper B): PBR sets in test/assets = colour + _n (normal) + _r (roughness) jpgs,
// generated offline by an original numpy script. 'fast' gfx -> Lambert, colour map only (no normal/roughness).
let areaMats = [];
function M(kind, params) { const m = new THREE[kind](params); areaMats.push(m); return m; }
const isFast = () => G?.state?.settings?.gfx === 'fast';
const HAS_R = new Set(['stonewall', 'plaster', 'planks', 'roof', 'rock', 'ice', 'timber', 'iron', 'snow']);   // [tex] +timber, iron  [polish] +snow
function lambert(map, extra = {}) {
  const o = Object.assign({ map: map ? tex(map, { repeat: extra.repeat }) : null }, extra); delete o.repeat;
  if (o.normalMap && typeof o.normalMap === 'string') o.normalMap = isFast() ? null : tex(o.normalMap);
  if (!o.normalMap) delete o.normalMap;
  return M('MeshLambertMaterial', o);
}
function standard(map, extra = {}) {
  const o = Object.assign({ map: map ? tex(map) : null, roughness: 0.85, metalness: 0 }, extra);
  if (o.normalMap && typeof o.normalMap === 'string') o.normalMap = tex(o.normalMap);
  return M('MeshStandardMaterial', o);
}
// textured PBR surface: pbr('stonewall', {color, vertexColors, normalScale, roughness}) -> Standard (high) / Lambert (fast)
function pbr(map, extra = {}) {
  const o = Object.assign({ roughness: 1, metalness: 0 }, extra);
  if (map) {
    o.map = tex(map);
    if (!isFast()) { o.normalMap = tex(map + '_n'); if (HAS_R.has(map) && !extra.noR) o.roughnessMap = tex(map + '_r'); }
    delete o.noR;
  } else if (!o.map && (o.metalness ?? 0) >= 0.5 && !isFast()) {
    // [tex] untextured metal looked like smooth plastic: add hammered/pitted iron detail (normal + roughness), colour kept as-is
    o.normalMap = tex('iron_n'); o.roughnessMap = tex('iron_r'); o.roughness = Math.min(1, (o.roughness ?? 0.5) / 0.6);
    if (o.normalScale == null) o.normalScale = 0.8;
  }
  if (typeof o.normalScale === 'number') o.normalScale = new THREE.Vector2(o.normalScale, o.normalScale);
  if (isFast()) { for (const k of ['roughness', 'metalness', 'roughnessMap', 'envMapIntensity', 'normalScale', 'normalMap']) delete o[k]; return M('MeshLambertMaterial', o); }
  const m = M('MeshStandardMaterial', o);
  if (!map && o.normalMap) m.userData.autoUV = 2.0;   // [tex] Batch gives these parts world-planar UVs (~0.5 m per tile)
  return m;
}
const isLitMat = (m) => !!(m && (m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial));
// shadow hints for gfx.js (Helper A): userData.castShadow / receiveShadow always win there
function shadowHint(o, cast, receive) { o.userData.castShadow = cast; o.userData.receiveShadow = receive; return o; }

// ------------------------------------------------------------------ baked contact AO on the terrain (under rocks, trees, walls)
let aoStamps = [];
function aoStamp(x, z, r, k = 0.5) { aoStamps.push(x, z, r, k); }
function aoBox(cx, cz, w, d, rot, k = 0.45) {   // footprint: a few stamps along the outline
  const c = Math.cos(rot), s = Math.sin(rot), n = Math.max(2, Math.round(Math.max(w, d) / 1.6));
  for (let i = 0; i <= n; i++) for (const [lx, lz] of [[-w / 2 + w * i / n, -d / 2], [-w / 2 + w * i / n, d / 2], [-w / 2, -d / 2 + d * i / n], [w / 2, -d / 2 + d * i / n]])
    aoStamp(cx + lx * c + lz * s, cz - lx * s + lz * c, 1.3, k);
}
function applyAO(mesh) {
  const ao = mesh?.geometry?.attributes?.ao; if (!ao || !aoStamps.length) { aoStamps = []; return; }
  const n = TER.res, step = TER.size / n, W = n + 1, A = ao.array;
  const OCC = new Float32Array(A.length);   // [polish] strongest stamp wins (overlapping stamps multiplied down to near-black rings around houses)
  for (let s = 0; s < aoStamps.length; s += 4) {
    const x = aoStamps[s], z = aoStamps[s + 1], r = aoStamps[s + 2], k = aoStamps[s + 3], R = r * 1.7;
    const i0 = Math.max(0, Math.floor((x - R - TER.x0) / step)), i1 = Math.min(n, Math.ceil((x + R - TER.x0) / step));
    const j0 = Math.max(0, Math.floor((z - R - TER.z0) / step)), j1 = Math.min(n, Math.ceil((z + R - TER.z0) / step));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(TER.x0 + i * step - x, TER.z0 + j * step - z);
      const f = 1 - smooth(r * 0.55, R, d); if (f > 0 && k * f > OCC[j * W + i]) OCC[j * W + i] = k * f;
    }
  }
  for (let i = 0; i < A.length; i++) A[i] *= 1 - Math.min(OCC[i], 0.5);   // [polish]
  ao.needsUpdate = true; aoStamps = [];
}

// ------------------------------------------------------------------ collision
const COL = { circles: [], segs: [], grid: new Map(), cell: 8, bound: null };
// [solid] what a weapon can hit: true shapes with heights (the walking colliders above are fatter and endless upward)
const BLD = { list: [], near: [], x: 1e9, z: 1e9 };
function bldPost(x, z, r, y0, y1, mat = 'wood') { BLD.list.push({ post: true, key: 'P' + BLD.list.length, x, z, r, y0, y1, mat, R: r }); BLD.x = 1e9; }
function bldBox(x, z, w, d, rot, y0, y1, mat = 'wood') { BLD.list.push({ key: 'B' + BLD.list.length, x, z, c: Math.cos(rot), s: Math.sin(rot), hw: Math.max(0.05, w / 2), hd: Math.max(0.05, d / 2), y0, y1, mat, R: Math.hypot(w, d) / 2 }); BLD.x = 1e9; }
function bladeSolids(x, z, reach, out) {
  if ((x - BLD.x) ** 2 + (z - BLD.z) ** 2 > 1) { BLD.x = x; BLD.z = z; BLD.near.length = 0; for (const o of BLD.list) if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.R + 4.5) ** 2) BLD.near.push(o); }
  for (const o of BLD.near) if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.R + reach) ** 2) out.push(o);
  return out;
}
function colReset() { BLD.list = []; BLD.near = []; BLD.x = 1e9; COL.circles = []; COL.segs = []; COL.grid.clear(); COL.bound = null; walkReset(); }   // [u6] + walkable tops
function gkey(ix, iz) { return ix * 73856093 ^ iz * 19349663; }
function colAddCircle(x, z, r) { const c = { x, z, r, on: true }; COL.circles.push(c); gridInsert(c, x - r, z - r, x + r, z + r); return c; }
function colAddSeg(ax, az, bx, bz, r = 0.3) { const s = { ax, az, bx, bz, r, on: true }; COL.segs.push(s); gridInsert(s, Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r); return s; }
// oriented box footprint (cx,cz,w,d,rot) as 4 segments
function colAddBox(cx, cz, w, d, rot = 0, r = 0.05) {
  const c = Math.cos(rot), s = Math.sin(rot), hw = w / 2, hd = d / 2;
  const P = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [cx + x * c + z * s, cz - x * s + z * c]);
  const out = []; for (let i = 0; i < 4; i++) out.push(colAddSeg(P[i][0], P[i][1], P[(i + 1) % 4][0], P[(i + 1) % 4][1], r));
  return out;   // [u6]
}
function gridInsert(o, x0, z0, x1, z1) {
  const C = COL.cell;
  for (let ix = Math.floor(x0 / C); ix <= Math.floor(x1 / C); ix++) for (let iz = Math.floor(z0 / C); iz <= Math.floor(z1 / C); iz++) {
    const k = gkey(ix, iz); let a = COL.grid.get(k); if (!a) COL.grid.set(k, a = []); a.push(o);
  }
}
let _colStamp = 0;
function collide(pos, radius = 0.3, climb = false) {   // [u6] climb = the local player: obstacles with walkable tops (o.walk) are handled by the step/vault controller
  let hit = false; _colStamp++;
  const C = COL.cell, ix0 = Math.floor((pos.x - radius) / C), ix1 = Math.floor((pos.x + radius) / C), iz0 = Math.floor((pos.z - radius) / C), iz1 = Math.floor((pos.z + radius) / C);
  for (let pass = 0; pass < 2; pass++) {
    for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
      const a = COL.grid.get(gkey(ix, iz)); if (!a) continue;
      for (let i = 0; i < a.length; i++) {
        const o = a[i]; if (!o.on) continue;
        if (o.walk && (climb || o.soft)) continue;   // [u6]
        if (o.ax === undefined) {
          const dx = pos.x - o.x, dz = pos.z - o.z, rr = o.r + radius, d2 = dx * dx + dz * dz;
          if (d2 < rr * rr) { const d = Math.sqrt(d2) || 1e-4; pos.x = o.x + dx / d * rr; pos.z = o.z + dz / d * rr; hit = true; }
        } else {
          const ex = o.bx - o.ax, ez = o.bz - o.az, L2 = ex * ex + ez * ez || 1e-6;
          const t = clamp(((pos.x - o.ax) * ex + (pos.z - o.az) * ez) / L2, 0, 1);
          const cx = o.ax + ex * t, cz = o.az + ez * t, dx = pos.x - cx, dz = pos.z - cz, rr = o.r + radius, d2 = dx * dx + dz * dz;
          if (d2 < rr * rr) { let d = Math.sqrt(d2); let nx, nz; if (d < 1e-5) { nx = -ez; nz = ex; d = Math.hypot(nx, nz); nx /= d; nz /= d; } else { nx = dx / d; nz = dz / d; } pos.x = cx + nx * rr; pos.z = cz + nz * rr; hit = true; }
        }
      }
    }
  }
  const b = COL.bound;
  if (b) { const dx = pos.x - b.x, dz = pos.z - b.z, d = Math.hypot(dx, dz), R = b.r - radius; if (d > R) { pos.x = b.x + dx / d * R; pos.z = b.z + dz / d * R; hit = true; } }
  return hit;
}

// ------------------------------------------------------------------ [u6] walkable tops: stairs, dais, pads, door steps, rocks, logs, fences
// Height data for things you can stand on / step over / vault. heightAt() stays terrain-only (enemies, props, UI keep their
// behaviour); groundAt() = max(terrain, walkable tops) is what the player controller + body legs use.
// classify(x, z, dx, dz) looks along the walk direction: kind 'flat' | 'step' (rise <= STEP_MAX) | 'vault' (<= VAULT_MAX, thin
// obstacles <= VAULT_THIN) | 'wall', with the obstacle's peak, where to land and how high.
const WALK = { list: [], grid: new Map(), cell: 4 };
const STEP_MAX = 0.36, VAULT_MAX = 0.92, VAULT_THIN = 1.12;
function walkReset() { WALK.list = []; WALK.grid.clear(); }
function walkInsert(o, x0, z0, x1, z1) {
  const C = WALK.cell; WALK.list.push(o);
  for (let ix = Math.floor(x0 / C); ix <= Math.floor(x1 / C); ix++) for (let iz = Math.floor(z0 / C); iz <= Math.floor(z1 / C); iz++) {
    const k = gkey(ix, iz); let a = WALK.grid.get(k); if (!a) WALK.grid.set(k, a = []); a.push(o);
  }
  return o;
}
// flat disc (dais treads, pads): top everywhere inside r
function walkDisc(x, z, r, top) { return walkInsert({ k: 0, x, z, r, top }, x - r, z - r, x + r, z + r); }
// flat oriented box (door steps, landings)
function walkBox(cx, cz, w, d, rot, top) {
  const R = Math.hypot(w, d) / 2;
  return walkInsert({ k: 1, x: cx, z: cz, c: Math.cos(rot), s: Math.sin(rot), hw: w / 2, hd: d / 2, top }, cx - R, cz - R, cx + R, cz + R);
}
// rock: plateau of radius r with a short 15 cm rounded edge (so the rise reads as one obstacle, not a ramp)
function walkDome(x, z, r, top) { return walkInsert({ k: 2, x, z, r, top }, x - r, z - r, x + r, z + r); }
// bar (fence rail / fallen column / log): half-width hw; round = cylinder profile (log), else flat top (fence)
function walkBar(ax, az, bx, bz, hw, top, round = false) {
  return walkInsert({ k: 3, ax, az, bx, bz, hw, top, round, thin: !round || hw < 0.3 }, Math.min(ax, bx) - hw, Math.min(az, bz) - hw, Math.max(ax, bx) + hw, Math.max(az, bz) + hw);
}
// rocks: plateau at the instance's real top (geometry bbox * scale), radius = the collider radius
function walkRocks(geo, list, rk = 0.9) {
  if (!geo.boundingBox) geo.computeBoundingBox();
  const ty = geo.boundingBox.max.y;
  for (const o of list) walkDome(o.x, o.z, o.s * rk, o.y + ty * (o.sy ?? o.s) * 0.97);
}
function walkTopAt(x, z) {
  const a = WALK.grid.get(gkey(Math.floor(x / WALK.cell), Math.floor(z / WALK.cell))); if (!a) return -Infinity;
  let best = -Infinity;
  for (let i = 0; i < a.length; i++) {
    const o = a[i]; let h = -Infinity;
    if (o.k === 0) { const dx = x - o.x, dz = z - o.z; if (dx * dx + dz * dz <= o.r * o.r) h = o.top; }
    else if (o.k === 1) { const dx = x - o.x, dz = z - o.z, lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c; if (Math.abs(lx) <= o.hw && Math.abs(lz) <= o.hd) h = o.top; }
    else if (o.k === 2) { const d = Math.hypot(x - o.x, z - o.z); if (d < o.r) { const e = Math.min(0.15, o.r * 0.3), t = clamp((o.r - d) / e, 0, 1); h = o.top - (1 - Math.sqrt(1 - (1 - t) * (1 - t))) * e * 1.2; } }
    else {
      const ex = o.bx - o.ax, ez = o.bz - o.az, L2 = ex * ex + ez * ez || 1e-6, t = clamp(((x - o.ax) * ex + (z - o.az) * ez) / L2, 0, 1);
      const dx = x - (o.ax + ex * t), dz = z - (o.az + ez * t), d2 = dx * dx + dz * dz;
      if (d2 <= o.hw * o.hw) h = o.round ? o.top - o.hw + Math.sqrt(o.hw * o.hw - d2) : o.top;
    }
    if (h > best) best = h;
  }
  return best;
}
function groundAt(x, z) { const t = heightAt(x, z); if (!WALK.list.length) return t; const w = walkTopAt(x, z); return w > t ? w : t; }
// look along (dx,dz) (normalised here) from (x,z) up to `range` m; footY = where the feet are now (default: ground here)
const _cls = { kind: 'flat', rise: 0, dist: 0, peak: 0, landDist: 0, landY: 0, thin: false, g0: 0 };
function classify(x, z, dx, dz, range = 0.6, footY) {
  const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  const g0 = footY ?? groundAt(x, z), o = _cls; o.g0 = g0; o.kind = 'flat'; o.rise = 0; o.dist = 0; o.peak = g0; o.landDist = 0; o.landY = g0; o.thin = false;
  if (!WALK.list.length) return o;
  const ST = 0.05; let start = -1, end = -1, peakD = 0, rise = -1;
  for (let d = ST; d <= range + 1.4; d += ST) {
    const px = x + dx * d, pz = z + dz * d, w = walkTopAt(px, pz), g = Math.max(w, heightAt(px, pz));
    if (start < 0) {
      if (d > range) break;
      if (w > -Infinity && w >= g - 1e-4 && g - g0 > 0.03) start = o.dist = d; else continue;
    }
    if (d - start <= 0.2) rise = Math.max(rise, g - g0);        // the obstacle's own rise (one riser, not the whole flight)
    else if (rise <= STEP_MAX) break;                           // a step: nothing more to know
    if (g > o.peak) { o.peak = g; peakD = d; }
    if (d - peakD > 0.12 && g < o.peak - 0.2) { end = d; break; }   // over the top and back down (fence, log, small rock)
    if (d - start > 1.0) break;                                      // wide top: land on it
  }
  if (start < 0) return o;
  o.rise = Math.max(0, rise);
  o.landDist = end > 0 ? end + 0.3 : start + 0.6;
  o.landY = groundAt(x + dx * o.landDist, z + dz * o.landDist);
  o.thin = end > 0 && (end - start) <= 0.6;
  o.kind = o.rise <= STEP_MAX ? 'step' : (o.rise <= (o.thin ? VAULT_THIN : VAULT_MAX) ? 'vault' : 'wall');
  return o;
}

// ------------------------------------------------------------------ terrain
const TER = { size: 200, res: 128, h: null, x0: -100, z0: -100 };
function heightAt(x, z) {
  const h = TER.h; if (!h) return 0;
  const n = TER.res, step = TER.size / n;
  let fx = (x - TER.x0) / step, fz = (z - TER.z0) / step;
  fx = clamp(fx, 0, n - 0.0001); fz = clamp(fz, 0, n - 0.0001);
  const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, W = n + 1;
  // match the triangle split used by PlaneGeometry (a-b-d / b-c-d)
  const a = h[iz * W + ix], b = h[(iz + 1) * W + ix], c = h[(iz + 1) * W + ix + 1], d = h[iz * W + ix + 1];
  if (tx + tz <= 1) return a + (d - a) * tx + (b - a) * tz;     // triangle a(0,0) d(1,0) b(0,1)
  return c + (b - c) * (1 - tx) + (d - c) * (1 - tz);
}
// [vis] flat ground markings (boss arena circles) follow the ground: as flat plates the hills of the arena floor swallowed up to half of them
function drapedDisc(cx, cz, R, lift = 0.06) {
  const g = new THREE.RingGeometry(0.01, R, 56, 14); g.rotateX(-Math.PI / 2); const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) { const x = P.getX(i) + cx, z = P.getZ(i) + cz; P.setXYZ(i, x, heightAt(x, z) + lift, z); }
  g.computeBoundingSphere(); return g;
}
// heightFn(x,z) -> y ; splatFn(x,z,y,slope) -> [a,b,c,d] ; grassFn(x,z,y,slope,splat) -> 0..1 grass-card density (optional)
// [polish] grass-free discs: floor exit pad + arch (0,86) and next-floor pad (0,PORTAL_NZ); grass cards poked through the stone pads
function noGrassK(x, z) {
  if (!world.cfg?.floor) return 1;
  return smooth(3.4, 6.2, Math.hypot(x, z - 86.6)) * smooth(3.4, 5.4, Math.hypot(x, z - PORTAL_NZ - 1.2));   // [final] + the engraved floor name in front of it   // exit pad sits in its arch against the cliff: wider clear zone
}
function buildTerrain({ size = 200, res = 128, cx = 0, cz = 0, heightFn, splatFn, layers, macro = 'macro', emissive = null, tint = '#ffffff', tints = null, grassFn = null, nStr = 1.0, murk = null }) {
  TER.size = size; TER.res = res; TER.x0 = cx - size / 2; TER.z0 = cz - size / 2;
  const W = res + 1, H = new Float32Array(W * W);
  const step = size / res;
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) H[j * W + i] = heightFn(TER.x0 + i * step, TER.z0 + j * step);
  TER.h = H; TER.splat = splatFn; TER.layers = layers.map(l => l[0]);   // [final] for surfaceAt
  const pos = new Float32Array(W * W * 3), spl = new Float32Array(W * W * 4), ao = new Float32Array(W * W), idx = [];
  const hd = new Float32Array(W * W * 4);   // [gfx] height + grass density texture for the GPU grass field
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, x = TER.x0 + i * step, z = TER.z0 + j * step, y = H[k];
    pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
    const hx = H[j * W + Math.min(i + 1, res)] - H[j * W + Math.max(i - 1, 0)], hz = H[Math.min(j + 1, res) * W + i] - H[Math.max(j - 1, 0) * W + i];
    const slope = Math.hypot(hx, hz) / (2 * step);
    const w = splatFn(x, z, y, slope); const s = w[0] + w[1] + w[2] + (w[3] || 0) || 1;
    spl[k * 4] = w[0] / s; spl[k * 4 + 1] = w[1] / s; spl[k * 4 + 2] = w[2] / s; spl[k * 4 + 3] = (w[3] || 0) / s;
    // cavity AO: lower than the neighbourhood -> darker (soft valley / ditch occlusion)
    let avg = 0, c = 0; for (let dj = -3; dj <= 3; dj += 3) for (let di = -3; di <= 3; di += 3) { const ii = clamp(i + di, 0, res), jj = clamp(j + dj, 0, res); avg += H[jj * W + ii]; c++; }
    ao[k] = 1 - clamp((avg / c - y) * 0.22, 0, 0.32);
    hd[k * 4] = y; hd[k * 4 + 1] = grassFn ? clamp(grassFn(x, z, y, slope, [spl[k * 4], spl[k * 4 + 1], spl[k * 4 + 2], spl[k * 4 + 3]]), 0, 1) * noGrassK(x, z) : 0;   // [polish] no grass through portal pads
  }
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const a = j * W + i, b = (j + 1) * W + i, c = (j + 1) * W + i + 1, d = j * W + i + 1;
    idx.push(a, b, d, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('splat', new THREE.BufferAttribute(spl, 4));
  g.setAttribute('ao', new THREE.BufferAttribute(ao, 1));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  const mat = terrainMaterial(layers, macro, emissive, tint, tints, nStr, murk);
  const mesh = new THREE.Mesh(g, mat); mesh.matrixAutoUpdate = false; mesh.name = 'terrain';
  shadowHint(mesh, false, true);   // terrain only RECEIVES
  const dt = new THREE.DataTexture(hd, W, W, THREE.RGBAFormat, THREE.FloatType);
  dt.minFilter = dt.magFilter = THREE.NearestFilter; dt.generateMipmaps = false; dt.needsUpdate = true;
  TER.hTex = dt; TER.hInfo = new THREE.Vector4(TER.x0, TER.z0, step, W);
  (world._disposables ||= []).push(dt);
  terrainLod(mesh, res, TER.x0, TER.z0, step);   // [final] full grid near the player, half grid far away
  world._terrain = mesh; mesh.renderOrder = 1;   // [perf] the priciest surface goes after everything standing on it: hidden ground is never shaded
  return mesh;
}
const TIME = { value: 0 };
// splat terrain: 4 height-blended layers (colour + normal maps), triplanar cliffs, macro variation, baked cavity/contact AO.
function terrainMaterial(layers, macro, emissive, tint, tints, nStr = 1, murk = null) {   // murk: { y, color } ground below y lies under murky water: one flat colour, no texture reads or lighting (it can hardly be seen)
  // [tex] Helper 2 texture pass: height-based (sharp) layer blend instead of averaging, full triplanar on slopes for EVERY layer
  // (no stretched smears on cliffs/banks), anti-tiling second sample (rotated, rescaled, picked by a sharp luminance-biased mask),
  // gentler macro/AO so they no longer smother detail, correct tangent frames for top + side projections.
  const m = new THREE.MeshLambertMaterial({ color: tint });
  areaMats.push(m);
  const fast = isFast();
  const L3 = layers[3] || layers[0];
  const U = {
    tA: { value: tex(layers[0][0]) }, tB: { value: tex(layers[1][0]) }, tC: { value: tex(layers[2][0]) }, tD: { value: tex(L3[0]) },
    nA: { value: tex(layers[0][0] + '_n') }, nB: { value: tex(layers[1][0] + '_n') }, nC: { value: tex(layers[2][0] + '_n') }, nD: { value: tex(L3[0] + '_n') }, nStr: { value: nStr },
    sc: { value: new THREE.Vector4(layers[0][1], layers[1][1], layers[2][1], L3[1]) },
    tints: { value: (tints || ['#fff', '#fff', '#fff', '#fff']).map(c => Array.isArray(c) ? new THREE.Color(c[0]).multiplyScalar(c[1]) : new THREE.Color(c)) },   // [final] [colour, gain]
    tM: { value: tex(macro) }, tE: { value: emissive ? tex(emissive.map) : tex(macro) }, eCol: { value: new THREE.Color(emissive ? emissive.color : '#000') }, time: TIME,
  };
  if (murk) { U.murkY = { value: murk.y }; U.murkC = { value: new THREE.Color(murk.color) }; }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 splat; attribute float ao; varying vec4 vSplat; varying vec3 vWP; varying vec3 vWN; varying float vAO;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat; vAO = ao; vWP = (modelMatrix * vec4(position,1.0)).xyz; vWN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform sampler2D tA, tB, tC, tD, tM, tE, nA, nB, nC, nD; uniform vec4 sc; uniform vec3 eCol; uniform float time, nStr; uniform vec3 tints[4];
varying vec4 vSplat; varying vec3 vWP; varying vec3 vWN; varying float vAO;
float lum(vec3 c){ return dot(c, vec3(0.3,0.59,0.11)); }
// projection state shared by the samplers below
vec3 TW; float SIDE; float VAR; vec3 GN;
const mat2 ROT = mat2(0.7986, 0.6018, -0.6018, 0.7986);
vec3 tcol(sampler2D t, float s, float allowVar) {
  vec2 uy = vec2(vWP.x, -vWP.z) * s;
  ${fast ? 'vec3 c = texture2D(t, uy).rgb;' : `vec3 c = vec3(0.0), c2;   // [perf] only the reads that can show up in the result: same picture, about half the work
  if (TW.y > 0.0) {
    float V = VAR * allowVar;
    if (V < 0.68) c = texture2D(t, uy).rgb;
    if (V > 0.32) { c2 = texture2D(t, ROT * uy * 0.613 + vec2(0.37, 0.71)).rgb;            // anti-tiling variant
      c = V < 0.68 ? mix(c, c2, smoothstep(0.44, 0.56, V + (lum(c2) - lum(c)) * 0.5)) : c2; }
    c *= TW.y;
  }
  if (TW.x > 0.0) c += texture2D(t, vec2(-sign(GN.x) * vWP.z, vWP.y) * s).rgb * TW.x;
  if (TW.z > 0.0) c += texture2D(t, vec2(sign(GN.z) * vWP.x, vWP.y) * s).rgb * TW.z;`}
  return c;
}
vec3 tnrm(sampler2D t, float s) {   // world-space perturbation (tangent offsets), added to the geometric normal
  vec2 uy = vec2(vWP.x, -vWP.z) * s;
  vec3 o = vec3(0.0);
  if (TW.y > 0.0) { vec2 n = texture2D(t, uy).xy * 2.0 - 1.0; o = vec3(n.x, 0.0, -n.y) * TW.y; }
  if (TW.x > 0.0) { float sx = sign(GN.x); vec2 n = texture2D(t, vec2(-sx * vWP.z, vWP.y) * s).xy * 2.0 - 1.0; o += vec3(0.0, n.y, -sx * n.x) * TW.x; }
  if (TW.z > 0.0) { float sz = sign(GN.z); vec2 n = texture2D(t, vec2(sz * vWP.x, vWP.y) * s).xy * 2.0 - 1.0; o += vec3(sz * n.x, n.y, 0.0) * TW.z; }
  return o;
}`)
      .replace('#include <map_fragment>', `
vec2 P = vec2(vWP.x, -vWP.z);
GN = normalize(vWN);
${fast ? 'TW = vec3(0.0, 1.0, 0.0); SIDE = 0.0; VAR = 0.0;' : `vec3 FN = normalize(cross(dFdx(vWP), dFdy(vWP))); if (dot(FN, GN) < 0.0) FN = -FN;
vec3 an = abs(normalize(mix(GN, FN, 0.75)));   // projection weights follow the actual (faceted) slope: smoothed vertex normals at cliff lips picked the wrong axis -> streaks
TW = pow(an, vec3(6.0)); TW /= (TW.x + TW.y + TW.z);
SIDE = step(TW.y, 0.985);          // only pay for the side projections where the top-down one would stretch
if (SIDE < 0.5) TW = vec3(0.0, 1.0, 0.0); else { TW = max(TW - 0.03, 0.0); TW /= (TW.x + TW.y + TW.z); }   // [perf] drop projections that hardly count
vec4 MA = texture2D(tM, P * 0.031); VAR = MA.g;`}
vec4 on = step(0.003, vSplat);
${fast ? '' : `// [polish] per-pixel jitter of the layer weights: transitions follow irregular organic outlines instead of the 1.5 m terrain grid.
// [perf] worked out BEFORE reading the ground textures: a layer that cannot win here is not read at all
vec4 jit = vec4(0.0);
if (on.x + on.y + on.z + on.w > 1.5) { vec3 j1 = texture2D(tM, P*0.19).rgb - 0.5, j2 = texture2D(tM, P*0.83).gbr - 0.5;
  jit = (vec4(j1, -j1.g) + vec4(j2, -j2.z) * 0.6 + vec4(0.0, 0.0, 0.031, -0.672)) * 1.1;   // (constants: keeps each layer's average share)
  vec4 pre = mix(vec4(-9.0), vSplat * 1.6 + jit, on);
  on *= step(max(max(pre.x, pre.y), max(pre.z, pre.w)) - 0.66, pre); }`}
vec3 cA = vec3(0.0), cB = vec3(0.0), cC = vec3(0.0), cD = vec3(0.0);
if (on.x > 0.0) cA = tcol(tA, sc.x, 1.0);
if (on.y > 0.0) cB = tcol(tB, sc.y, 1.0);
if (on.z > 0.0) cC = tcol(tC, sc.z, 1.0);
if (on.w > 0.0) cD = tcol(tD, sc.w, ${emissive ? '0.0' : '1.0'});
// height blend: the layer whose (weight + texture height) is highest wins with a short, crisp transition (no 50/50 grey mush)
vec4 hh = mix(vec4(-9.0), vSplat * 1.6 + vec4(lum(cA), lum(cB), lum(cC), lum(cD)) * 0.9${fast ? '' : ' + jit'}, on);
float hm = max(max(hh.x, hh.y), max(hh.z, hh.w)) - 0.16;
vec4 w = max(hh - hm, 0.0) * on;
w /= max(w.x + w.y + w.z + w.w, 1e-4);
vec3 tc = cA*tints[0]*w.x + cB*tints[1]*w.y + cC*tints[2]*w.z + cD*tints[3]*w.w;
vec3 mac = texture2D(tM, P*0.0085).rgb; float mac2 = ${fast ? 'texture2D(tM, P*0.043).b' : 'MA.b'};
tc *= (0.86 + 0.28*mac.r) * (0.95 + 0.1*mac2);
tc = mix(tc, tc*vec3(1.06, 1.0, 0.88), (mac.g - 0.5) * 0.5);
diffuseColor.rgb *= tc * mix(1.0, vAO, 0.75);`)
      .replace('#include <normal_fragment_maps>', fast ? '' : `{
  vec3 o = vec3(0.0); float nk = 1.0 - smoothstep(24.0, 34.0, length(vViewPosition));   // [final] bumps are sub-pixel further away: skip the reads
  if (nk > 0.0) { vec4 wn = max(w - 0.05, 0.0) * 1.05 * nk;
  if (wn.x > 0.0) o += tnrm(nA, sc.x) * wn.x;
  if (wn.y > 0.0) o += tnrm(nB, sc.y) * wn.y;
  if (wn.z > 0.0) o += tnrm(nC, sc.z) * wn.z;
  if (wn.w > 0.0) o += tnrm(nD, sc.w) * wn.w; }
  normal = normalize((viewMatrix * vec4(normalize(GN + o * nStr), 0.0)).xyz);
}`)
      .replace('#include <emissivemap_fragment>', emissiveFrag());
    if (murk) sh.fragmentShader = sh.fragmentShader.replace('#include <clipping_planes_fragment>', `
if (vWP.y < murkY) { gl_FragColor = vec4(murkC, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <fog_fragment>
return; }`).replace('#include <common>', '#include <common>\nuniform float murkY; uniform vec3 murkC;');
    function emissiveFrag() {
      if (!emissive) return '';   // [final]
      return `{ float e = texture2D(tE, P*sc.w).r; totalEmissiveRadiance += eCol * e * w.w * (0.75 + 0.25*sin(time*1.7 + vWP.x*0.21 + vWP.z*0.17)); }`;
    }
  };
  m.customProgramCacheKey = () => 'terrain5' + (fast ? 'f' : 'h') + (emissive ? 'e' : '') + (murk ? 'w' : '');
  return m;
}
// ------------------------------------------------------------------ sky, env, fog, lights, particles
function skyDome(cfg) {
  const g = new THREE.SphereGeometry(270, 40, 20);
  const mat = new THREE.ShaderMaterial({
    uniforms: { mid: { value: new THREE.Color(cfg.mid || new THREE.Color(cfg.horizon).lerp(new THREE.Color(cfg.top), 0.5)) }, top: { value: new THREE.Color(cfg.top) }, hor: { value: new THREE.Color(cfg.horizon) }, bot: { value: new THREE.Color(cfg.bottom || cfg.horizon) },
      sunDir: { value: new V3(...cfg.sunDir).normalize() }, sunCol: { value: new THREE.Color(cfg.sunColor) }, sunSize: { value: cfg.sunSize ?? 0.9994 },
      cloud: { value: tex('clouds') }, cloudCol: { value: new THREE.Color(cfg.cloud || '#ffffff') }, cloudAmt: { value: cfg.cloudAmt ?? 0.5 }, time: TIME, glowAmt: { value: cfg.glow ?? 1 } },
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 mid, top, hor, bot, sunDir, sunCol, cloudCol; uniform float sunSize, cloudAmt, time, glowAmt; uniform sampler2D cloud; varying vec3 vD;
void main(){ vec3 d = normalize(vD); float h = d.y;
  float hh = clamp(h, 0.0, 1.0);
  vec3 c = h > 0.0 ? (hh < 0.22 ? mix(hor, mid, smoothstep(0.0, 0.22, hh)) : mix(mid, top, smoothstep(0.22, 0.85, hh))) : mix(hor, bot, clamp(-h*4.0,0.0,1.0));
  float sd = max(dot(d, sunDir), 0.0);
  c += sunCol * (pow(sd, 6.0)*0.35 + pow(sd, 48.0)*0.6) * glowAmt;
  c += sunCol * smoothstep(sunSize, sunSize+0.0004, sd) * 3.0;
  if (h > 0.0) { vec2 uv = d.xz / (h + 0.1) * 0.16 + vec2(time*0.0016, time*0.0008);
    float n = texture2D(cloud, uv).r * 0.6 + texture2D(cloud, uv*2.9 + 0.37).r * 0.28 + texture2D(cloud, uv*7.3 + 0.71).r * 0.12;
    float cl = smoothstep(0.72 - cloudAmt*0.36, 0.95 - cloudAmt*0.22, n) * smoothstep(0.0, 0.1, h);
    // cheap self-shadow: sample toward the sun, darker where the cloud is thick on the sun side
    float n2 = texture2D(cloud, uv + normalize(sunDir.xz + 1e-4) * 0.025).r * 0.6 + texture2D(cloud, (uv + normalize(sunDir.xz + 1e-4) * 0.025)*2.9 + 0.37).r * 0.28;
    float shade = clamp(0.62 + (n - n2) * 3.5, 0.35, 1.15);
    vec3 cc = mix(cloudCol * mix(vec3(0.55, 0.58, 0.66), vec3(1.0), shade), sunCol*1.25, pow(sd, 5.0)*0.55*cl);
    cc = mix(cc, hor, smoothstep(0.25, 0.0, h) * 0.55);   // aerial perspective near the horizon
    c = mix(c, cc, cl*0.9); }
  c = mix(c, hor, smoothstep(0.06, -0.02, h) * 0.6);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  areaMats.push(mat);
  const m = new THREE.Mesh(g, mat); m.renderOrder = 1e6; m.frustumCulled = false; m.name = 'sky';
  return m;
}
// distant mountain silhouettes (no fog; tinted toward the horizon colour manually)
function mountainRing(cfg, seed, radius, hMin, hMax, colNear, colFar) {
  // [gfx] silhouette ring with fake ridge lighting (faces turned to the sun are lighter) and a hazier base
  const n = makeNoise(seed), seg = 220, pos = [], col = [], idx = [];
  const cN = new THREE.Color(colNear), cF = new THREE.Color(colFar), fogC = new THREE.Color(world.cfg?.fog?.color || colFar), sd = new V3(...(world.cfg?.sky?.sunDir || [0.5, 0.4, -0.6])).normalize();
  const H = []; for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, x = Math.cos(a), z = Math.sin(a); H.push(hMin + (hMax - hMin) * clamp(0.5 + 0.7 * n.ridge(x * 2.2 + 3, z * 2.2, 6) - 0.35, 0, 1.2) * (cfg.mask ? cfg.mask(a) : 1)); }
  const c = new THREE.Color();
  for (let i = 0; i <= seg; i++) {
    const a = i / seg * Math.PI * 2, x = Math.cos(a), z = Math.sin(a), h = H[i];
    let dh = 0; for (let q = 1; q <= 6; q++) dh += (H[(i + q) % seg] - H[(i - q + seg) % seg]) / (2 * q * radius * Math.PI * 2 / seg) / 6;   // [final] averaged: single-segment slopes drew vertical curtain stripes
    const tx = -z, tz = x;   // tangent along the ring
    const nx = -x * 0.7 - tx * dh * 1.4, ny = 0.55, nz = -z * 0.7 - tz * dh * 1.4, nl = Math.hypot(nx, ny, nz);
    const lit = clamp((nx * sd.x + ny * sd.y + nz * sd.z) / nl, -0.2, 1);
    for (const [t, y] of [[0, -30], [0.55, -30 + (h + 30) * 0.55], [1, h]]) {
      c.copy(cN).lerp(cF, t);
      if (t > 0) c.multiplyScalar(0.8 + 0.42 * lit * t);
      c.lerp(fogC, (1 - t) * 0.45);
      pos.push(x * radius, y, z * radius); col.push(c.r, c.g, c.b);
    }
    if (i < seg) { const k = i * 3; idx.push(k, k + 3, k + 1, k + 1, k + 3, k + 4, k + 1, k + 4, k + 2, k + 2, k + 4, k + 5); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  const mm = M('MeshBasicMaterial', { vertexColors: true, fog: false, side: THREE.DoubleSide });
  // [final] pinned just in front of the sky: from the ends of a floor the ring was beyond the far plane and got cut off with a vertical edge
  // [polish] the near ring gets its own depth: both on the same one flickered (cracks and slivers of the far ring through the near one)
  const zk = radius < 230 ? '0.999984' : '0.99999';
  mm.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>\n gl_Position.z = gl_Position.w * ${zk};`); }; mm.customProgramCacheKey = () => 'mring' + zk;
  const m = new THREE.Mesh(g, mm);
  m.renderOrder = 1e5 + (300 - radius) * 0.01; m.frustumCulled = false; return m;
}
let pmrem = null, envRT = null;
function makeEnvironment(cfg) {
  if (!renderer) return null;
  if (!pmrem) pmrem = new THREE.PMREMGenerator(renderer);
  const es = new THREE.Scene();
  const sky = skyDome(Object.assign({}, cfg, { cloudAmt: 0 })); sky.renderOrder = 0; es.add(sky);
  // ground hemisphere
  const gm = new THREE.Mesh(new THREE.SphereGeometry(200, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshBasicMaterial({ color: cfg.groundEnv || '#3a3028', side: THREE.BackSide }));
  es.add(gm);
  // a couple of bright soft panels for highlights on metal
  const pm = new THREE.MeshBasicMaterial({ color: new THREE.Color(cfg.sunColor).multiplyScalar(5), side: THREE.DoubleSide });
  const sp = new THREE.Mesh(new THREE.CircleGeometry(24, 28), pm); sp.position.copy(new V3(...cfg.sunDir).normalize().multiplyScalar(150)); sp.lookAt(0, 0, 0); es.add(sp);
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(120, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(cfg.top).multiplyScalar(1.8), side: THREE.DoubleSide })); fill.position.set(0, 150, 0); fill.lookAt(0, 0, 0); es.add(fill);
  const rt = pmrem.fromScene(es, 0.02, 1, 300);
  es.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  gm.material.dispose(); pm.dispose(); fill.material.dispose();
  if (envRT) envRT.dispose(); envRT = rt;
  return rt.texture;
}
function lights(cfg, group) {
  const hemi = new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGround, cfg.hemiInt ?? 1.0); group.add(hemi);
  const sun = new THREE.DirectionalLight(cfg.sunLight || cfg.sunColor, cfg.sunInt ?? 2.0);
  sun.position.copy(new V3(...cfg.sunDir).normalize().multiplyScalar(80)); group.add(sun); group.add(sun.target);
  return { hemi, sun };
}
// soft drifting particles around the player (ash, embers, snow, pollen) — one draw call
function particles(cfg) {
  const N = cfg.count, pos = new Float32Array(N * 3), seed = new Float32Array(N);
  const r = rng(99);
  for (let i = 0; i < N; i++) { pos[i * 3] = (r() - 0.5) * cfg.box; pos[i * 3 + 1] = r() * cfg.h; pos[i * 3 + 2] = (r() - 0.5) * cfg.box; seed[i] = r(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { time: TIME, center: { value: new V3() }, color: { value: new THREE.Color(cfg.color) }, size: { value: cfg.size }, box: { value: cfg.box }, hgt: { value: cfg.h }, vel: { value: new V3(...cfg.vel) }, map: { value: glowTexture() }, wob: { value: cfg.wobble ?? 0.5 } },
    vertexShader: `attribute float seed; uniform float time, size, box, hgt, wob; uniform vec3 center, vel; varying float vA;
void main(){ vec3 p = position + vel * time * (0.6 + seed*0.8);
  p.x += sin(time*0.7 + seed*40.0) * wob; p.z += cos(time*0.6 + seed*31.0) * wob;
  p.xz = mod(p.xz - center.xz + box*0.5, box) - box*0.5 + center.xz;
  p.y = mod(p.y - center.y + hgt*0.3, hgt) + center.y - hgt*0.3;
  vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
  gl_PointSize = size * (0.6 + seed) * 300.0 / -mv.z;
  vA = smoothstep(box*0.5, box*0.3, length(p.xz - center.xz)) * (0.6 + 0.4*sin(time*3.0 + seed*20.0)); }`,
    fragmentShader: `uniform vec3 color; uniform sampler2D map; varying float vA; void main(){ float a = texture2D(map, gl_PointCoord).a * vA; if (a < 0.02) discard; gl_FragColor = vec4(color * a, a); }`,
    transparent: true, depthWrite: false, blending: cfg.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  areaMats.push(mat);
  const p = new THREE.Points(g, mat); p.frustumCulled = false; p.renderOrder = 10;
  return p;
}

// ------------------------------------------------------------------ shared prop builders
const PAL = { timber: '#5b3b22', timberDark: '#3d2716', plaster: '#efe3cc', stone: '#b9ae9e' };
// timber-framed house; local frame: front faces +z, origin at ground centre. Returns footprint for collision.
function house(B, mats, o, r) {
  // [polish] deep window reveals, framed doors with threshold + steps up to the plinth, sole plates, eave fascia,
  // bargeboards, half-round ridge tiles, gable tie/collar beams, varied chimneys with caps + pots
  const { w, d } = o, floors = o.floors || 2, fh = 3.0, base = 0.8;
  const parts = [];   // [material, geo]
  const push = (m, g) => parts.push([m, g]);
  // window with a real reveal: pane at the wall face, frame (jambs/head/sloped sill) standing 16 cm proud, optional shutters
  const win = (x, yc, zw, sg, ww, wh, shut) => {
    const out = 0.16;
    push(mats.window, T(box(ww, wh, 0.04), [x, yc, zw + sg * 0.01]));
    push(mats.timber, tbox(0.045, wh, 0.05, [x, yc, zw + sg * 0.045])); push(mats.timber, tbox(ww, 0.045, 0.05, [x, yc + wh * 0.1, zw + sg * 0.045]));
    for (const s of [-1, 1]) push(mats.timber, tbox(0.09, wh + 0.2, out, [x + s * (ww / 2 + 0.045), yc, zw + sg * out / 2]));
    push(mats.timber, tbox(ww + 0.3, 0.11, out + 0.02, [x, yc + wh / 2 + 0.055, zw + sg * (out + 0.02) / 2]));
    push(mats.timber, tbox(ww + 0.34, 0.08, out + 0.1, [x, yc - wh / 2 - 0.045, zw + sg * (out + 0.1) / 2], [sg * 0.12, 0, 0]));
    if (shut) for (const s of [-1, 1]) push(mats.door, tbox(ww / 2 + 0.04, wh + 0.12, 0.04, [x + s * (ww * 0.75 + 0.17), yc, zw + sg * 0.03], [0, 0, 0], 0.75));
  };
  // stone plinth
  push(mats.stone, wuv(T(box(w + 0.3, base + 0.6, d + 0.3), [0, (base - 0.6) / 2, 0]), 0.5));
  // ground floor: stone or plaster (plaster gets a sole plate + corner posts)
  const gStone = o.stoneGround ?? r() < 0.45;
  push(gStone ? mats.stone : mats.plaster, wuv(T(box(w, fh, d), [0, base + fh / 2, 0]), 0.5));
  if (!gStone) {
    push(mats.timber, tbox(w + 0.1, 0.2, d + 0.1, [0, base + 0.1, 0]));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) push(mats.timber, tbox(0.2, fh - 0.2, 0.2, [sx * (w / 2 - 0.04), base + 0.2 + (fh - 0.2) / 2, sz * (d / 2 - 0.04)]));
  }
  let top = base + fh;
  const jet = 0.35;
  for (let f = 1; f < floors; f++) {
    const ww = w + jet * 2 * f * 0.6, dd = d + jet * 2 * f * 0.6;
    push(mats.plaster, wuv(T(box(ww, fh - 0.3, dd), [0, top + (fh - 0.3) / 2, 0]), 0.5));
    // floor beam band (bressumer)
    push(mats.timber, tbox(ww + 0.12, 0.26, dd + 0.12, [0, top + 0.05, 0]));
    // posts + braces on front/back & sides (stand 8 cm proud of the plaster)
    const hgt = fh - 0.3, y0 = top + 0.15;
    const np = Math.max(2, Math.round(ww / 1.6));
    for (const side of [1, -1]) {
      const zf = side * (dd / 2 + 0.03);
      for (let i = 0; i <= np; i++) { const x = -ww / 2 + ww * i / np; push(mats.timber, tbox(0.18, hgt, 0.1, [x, y0 + hgt / 2, zf])); }
      push(mats.timber, tbox(ww, 0.16, 0.1, [0, y0 + hgt * 0.45, zf]));
      for (const sx of [-1, 1]) { const bx = sx * (ww / 2 - ww / np / 2); const L = Math.hypot(ww / np, hgt * 0.45); push(mats.timber, tbox(0.14, L, 0.08, [bx, y0 + hgt * 0.22, zf], [0, 0, sx * Math.atan2(ww / np, hgt * 0.45)])); }
      const xs = side * (ww / 2 + 0.03);
      const nd = Math.max(2, Math.round(dd / 1.6));
      for (let i = 0; i <= nd; i++) { const z = -dd / 2 + dd * i / nd; push(mats.timber, tbox(0.1, hgt, 0.18, [xs, y0 + hgt / 2, z])); }
      push(mats.timber, tbox(0.1, 0.16, dd, [xs, y0 + hgt * 0.45, 0]));
      // windows centred in the inner bays (never on a post or a brace)
      for (let i = 1; i < np - 1; i++) { const x = -ww / 2 + ww * (i + 0.5) / np; win(x, y0 + hgt * 0.62, side * dd / 2, side, Math.min(0.75, ww / np - 0.45), 0.9, r() < 0.3); }
    }
    top += fh - 0.3;
    if (f === floors - 1) { o._tw = ww; o._td = dd; }
  }
  const tw = o._tw || w, td = o._td || d;
  // ground floor door: slab set into a proud frame, iron straps, stone threshold, steps down to the street
  const dx = o.doorX ?? 0, dz = d / 2;
  push(mats.door, tbox(1.1, 2.09, 0.07, [dx, base + 0.06 + 1.045, dz + 0.035], [0, 0, 0], 0.75));
  for (const s of [-1, 1]) push(mats.timber, tbox(0.14, 2.4, 0.2, [dx + s * 0.62, base + 1.2, dz + 0.1]));
  push(mats.timber, tbox(1.6, 0.2, 0.24, [dx, base + 2.38, dz + 0.12]));
  for (const hy of [0.5, 1.75]) push(mats.iron, T(box(0.72, 0.05, 0.012), [dx - 0.16, base + hy, dz + 0.077]));
  push(mats.stone, wuv(T(box(1.5, base + 0.36, 0.34), [dx, (base - 0.3) / 2 + 0.03, dz + 0.17]), 0.5));   // landing / threshold
  for (let k = 1; k <= 2; k++) { const tp = base * (3 - k) / 3; push(mats.stone, wuv(T(box(1.5, tp + 0.3, 0.32), [dx, (tp - 0.3) / 2, dz + 0.34 + 0.32 * (k - 0.5)]), 0.5)); }
  for (const sx of [-1, 1]) {
    if (w > 4.2) win(sx * w * 0.3, base + 1.6, dz, 1, 0.8, 1.0, r() < 0.45);
  }
  // ---- roof (built ridge-along-z, rotated if the ridge runs along x)
  const ridgeZ = o.ridgeZ ?? (r() < 0.5);
  const span = ridgeZ ? tw : td, len = (ridgeZ ? td : tw) + 0.9, rh = span * (o.pitch || 0.62), ov = 0.5;
  const slopeL = Math.hypot(span / 2 + ov, rh * (span / 2 + ov) / (span / 2));
  const ang = Math.atan2(rh, span / 2);
  const rp = []; const rpush = (m, g) => rp.push([m, g]);
  const eaveY = top - rh * 2 * ov / span + 0.08;
  for (const s of [1, -1]) {
    const g = wuv(box(slopeL, 0.16, len), 0.5, true);   // [tex] u = along ridge, v = along slope
    if (s > 0) { const uv = g.attributes.uv; for (let q = 0; q < uv.count; q++) uv.setY(q, -uv.getY(q)); }   // [tex] downhill = -v on both slopes
    const cxs = s * (span / 2 + ov - Math.cos(ang) * slopeL / 2), cys = top + rh - Math.sin(ang) * slopeL / 2 + 0.08;
    T(g, [0, 0, 0], [0, 0, -s * ang]); T(g, [cxs, cys, 0]); rpush(mats.roof, g);
    rpush(mats.timber, tbox(0.06, 0.24, len + 0.04, [s * (span / 2 + ov + 0.02), eaveY - 0.05, 0]));   // eave fascia
    for (const e of [1, -1]) rpush(mats.timber, tbox(slopeL + 0.04, 0.26, 0.06, [cxs, cys - 0.06, e * (len / 2 + 0.03)], [0, 0, -s * ang]));   // bargeboards
  }
  // gables: plaster triangle + tie beam, king post and collar
  for (const s of [1, -1]) {
    const zz = s * (ridgeZ ? td / 2 : tw / 2);
    let g = tri([-span / 2, top, 0], [span / 2, top, 0], [0, top + rh, 0]);
    if (s < 0) g = tri([span / 2, top, 0], [-span / 2, top, 0], [0, top + rh, 0]);
    T(g, [0, 0, zz]); wuv(g, 0.5); rpush(mats.plaster, g);
    rpush(mats.timber, tbox(0.14, rh * 0.9, 0.1, [0, top + rh * 0.45, zz + s * 0.03]));
    rpush(mats.timber, tbox(span, 0.18, 0.12, [0, top + 0.06, zz + s * 0.04]));
    rpush(mats.timber, tbox(span * 0.5 - 0.1, 0.14, 0.1, [0, top + rh * 0.5, zz + s * 0.03]));
  }
  { const rg = cylUV(cyl(0.16, 0.16, len + 0.12, 10), 0.5); T(rg, [0, 0, 0], [Math.PI / 2, 0, 0]); T(rg, [0, top + rh + 0.1, 0]); rpush(mats.roof, rg); }   // ridge tiles
  // chimney (varied size/height, corbel band, cap, 1-2 pots); its foot is inside the roof space, so it never floats
  if (o.chimney ?? r() < 0.75) {
    const cw = 0.7 + r() * 0.3, cd = 0.7 + r() * 0.25, H = rh + 1.4 + r() * 0.8;
    const cx = (r() - 0.5) * span * 0.45, cz = (r() - 0.5) * len * 0.5, y0 = top + 0.3, yt = y0 + H;
    rpush(mats.stone, wuv(T(box(cw, H, cd), [cx, y0 + H / 2, cz]), 0.5));
    rpush(mats.stone, wuv(T(box(cw + 0.1, 0.1, cd + 0.1), [cx, yt - 0.35, cz]), 0.5));
    rpush(mats.stone, wuv(T(box(cw + 0.16, 0.12, cd + 0.16), [cx, yt + 0.06, cz]), 0.5));
    const pots = r() < 0.5 ? 1 : 2;
    for (let k = 0; k < pots; k++) rpush(mats.roof, T(cylUV(cyl(0.09, 0.12, 0.36, 8), 0.5), [cx + (pots > 1 ? (k - 0.5) * cw * 0.45 : 0), yt + 0.3, cz]));
    o._chimney = ridgeZ ? [cx, yt + 0.5, cz] : [cz, yt + 0.5, -cx];
  }
  for (const [m, g] of rp) { if (!ridgeZ) T(g, [0, 0, 0], [0, Math.PI / 2, 0]); push(m, g); }
  // place in world
  const y = o.y ?? 0, rot = o.rot || 0;
  for (const [m, g] of parts) { T(g, [0, 0, 0], [0, rot, 0]); T(g, [o.x, y, o.z]); B.add(m, g); }
  bldBox(o.x, o.z, w, d, rot, y - 1, y + 5, 'stone'); colAddBox(o.x, o.z, w + 0.4, d + 0.4, rot, 0.05); aoBox(o.x, o.z, w + 0.3, d + 0.3, rot, 0.5);
  { const c = Math.cos(rot), s = Math.sin(rot), lz = dz + 0.5; colAddBox(o.x + dx * c + lz * s, o.z - dx * s + lz * c, 1.5, 0.95, rot, 0.05).forEach((sg) => { sg.walk = true; }); }   // steps
  { const c = Math.cos(rot), s = Math.sin(rot), W = (lz, dd, top) => walkBox(o.x + dx * c + lz * s, o.z - dx * s + lz * c, 1.5, dd, rot, y + top);   // [u6] walk up to the door
    W(dz + 0.17, 0.34, base + 0.06); W(dz + 0.5, 0.32, base * 2 / 3); W(dz + 0.82, 0.32, base / 3); }
  o.top = top + rh;
  return o;
}

// glow points for lanterns / braziers (single Points draw)
function glowPoints(list, size = 1.4) {
  const pos = new Float32Array(list.length * 3), col = new Float32Array(list.length * 3), sz = new Float32Array(list.length);
  list.forEach((l, i) => { pos.set(l.p, i * 3); const c = new THREE.Color(l.c || '#ffb35a'); col.set([c.r, c.g, c.b], i * 3); sz[i] = l.s || size; });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('sz', new THREE.BufferAttribute(sz, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: glowTexture() }, time: TIME },
    vertexShader: `attribute float sz; attribute vec3 color; varying vec3 vC; uniform float time; void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; float f = 0.92 + 0.08*sin(time*9.0 + position.x*3.0 + position.z*2.0); gl_PointSize = sz * f * 170.0 / -mv.z; }`,
    fragmentShader: `uniform sampler2D map; varying vec3 vC; void main(){ float a = texture2D(map, gl_PointCoord).a; a *= a; gl_FragColor = vec4(vC * a * 0.8, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  areaMats.push(mat);
  const p = new THREE.Points(g, mat); p.renderOrder = 11; return p;
}

// portal (swirl disc + light column + rune ring). Returns {group, setLocked}
function portalVisual(color, radius = 1.1, opts = {}) {
  const grp = new THREE.Group();
  const col = new THREE.Color(color);
  const ringTex = runeCircleTexture();
  const ring = new THREE.Mesh(new THREE.CircleGeometry(radius * 1.15, 40).rotateX(-Math.PI / 2), M('MeshBasicMaterial', { map: ringTex, color: col, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  ring.position.y = 0.03; ring.renderOrder = 12; grp.add(ring);
  const colG = new THREE.CylinderGeometry(radius * 0.95, radius, opts.colH || 3.2, 28, 1, true); colG.translate(0, (opts.colH || 3.2) / 2, 0);
  const colM = new THREE.ShaderMaterial({ uniforms: { col: { value: col.clone() }, time: TIME, k: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 col; uniform float time, k; varying vec2 vUv; void main(){ float a = pow(1.0 - vUv.y, 2.2) * (0.55 + 0.45*sin(vUv.x*6.2831*6.0 + time*2.0 + vUv.y*8.0)); gl_FragColor = vec4(col * a * 0.55 * k, 1.0); }` });
  areaMats.push(colM);
  const column = new THREE.Mesh(colG, colM); column.renderOrder = 13; grp.add(column);
  const setLocked = (locked) => { ring.material.color.copy(locked ? new THREE.Color('#555a66') : col); colM.uniforms.k.value = locked ? 0.0 : 1; column.visible = !locked; };
  grp.userData.spin = ring;
  return { group: grp, setLocked, ring };
}
let _runeCircle;
function runeCircleTexture() {
  if (_runeCircle) return _runeCircle;
  _runeCircle = canvasTexture(512, 512, (g, w, h) => {
    g.translate(w / 2, h / 2); g.strokeStyle = '#fff'; g.fillStyle = '#fff';
    g.lineWidth = 10; g.beginPath(); g.arc(0, 0, 238, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 4; g.beginPath(); g.arc(0, 0, 205, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 120, 0, Math.PI * 2); g.stroke();
    const r = rng(5);
    for (let i = 0; i < 24; i++) {
      g.save(); g.rotate(i / 24 * Math.PI * 2); g.translate(0, -222); g.lineWidth = 5; g.beginPath();
      let x = (r() - 0.5) * 16, y = -10; g.moveTo(x, y); for (let k = 0; k < 3; k++) { x = (r() - 0.5) * 18; y += 7; g.lineTo(x, y); } g.stroke(); g.restore();
    }
    for (let i = 0; i < 6; i++) { g.save(); g.rotate(i / 6 * Math.PI * 2); g.beginPath(); g.moveTo(0, -120); g.lineTo(0, -205); g.stroke(); g.beginPath(); g.arc(0, -162, 14, 0, Math.PI * 2); g.stroke(); g.restore(); }
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, 120); rg.addColorStop(0, 'rgba(255,255,255,0.55)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(0, 0, 120, 0, Math.PI * 2); g.fill();
  });
  return _runeCircle;
}
function swirlMaterial(c1, c2) {
  const m = new THREE.ShaderMaterial({ uniforms: { time: TIME, a: { value: new THREE.Color(c1) }, b: { value: new THREE.Color(c2) } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform float time; uniform vec3 a, b; varying vec2 vUv;
void main(){ vec2 p = vUv*2.0-1.0; float r = length(p); if (r > 1.0) discard; float ang = atan(p.y, p.x);
  float s = sin(ang*3.0 + r*9.0 - time*2.2)*0.5+0.5; float s2 = sin(ang*5.0 - r*14.0 + time*3.1)*0.5+0.5;
  vec3 c = mix(a, b, s*0.7 + s2*0.3) * (0.95 - r*0.35) + b*pow(1.0-r, 5.0)*0.35;
  float al = smoothstep(1.0, 0.82, r) * (0.75 + 0.25*s2);
  gl_FragColor = vec4(c, al); }` });
  areaMats.push(m); return m;
}
function sprite(text, sub, color = '#fff', scale = 0.5) {
  const { texture, aspect } = labelTexture(text, { sub, color });
  const m = new THREE.Sprite(M('SpriteMaterial', { map: texture, transparent: true, depthWrite: false, fog: false }));
  m.material.userData.tex = texture;
  m.scale.set(aspect * scale, scale, 1); m.renderOrder = 20; return m;
}

// [u4] engraved, glowing inscription lying flat on the ground / a stone face (world-anchored, never follows the view)
function inscription(text, color = '#ffd27a', width = 2.0) {
  let asp = 4;
  const t = canvasTexture(512, 128, (g, w, h) => {
    g.font = 'bold 64px Georgia, serif'; const tw = g.measureText(text).width; const sc = Math.min(1, (w - 30) / tw);
    g.translate(w / 2, h / 2 + 4); g.scale(sc, 1); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = color; g.shadowBlur = 18; g.fillStyle = color; g.fillText(text, 0, 0);
    g.shadowBlur = 0; g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillText(text, 0, 0);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(width, width / asp), M('MeshBasicMaterial', { map: t, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.material.userData.tex = t; m.material.userData.noShadow = true; m.renderOrder = 4; shadowHint(m, false, false);
  return m;
}
// [final] round tower shaft: courses wrap the wall (planar UVs smeared where the projection flipped), foot reaches the lowest ground around it
function shaft(x, z, y, rt, rb, top, n = 16) {
  let lo = y; for (let k = 0; k < 10; k++) { const a = k * 0.628; lo = Math.min(lo, heightAt(x + Math.cos(a) * rb, z + Math.sin(a) * rb)); }
  lo -= 0.5; const h = top - lo; return T(cylUV(cyl(rt, rb + (y - lo) * (rb - rt) / (top - y), h, n), 0.4), [x, lo + h / 2, z]);
}
function groundInscription(group, text, color, x, z, yaw, width = 2.0, lift = 0.03) {   // readable by someone standing at -yaw side looking along yaw
  const m = inscription(text, color, width); m.rotation.order = 'YXZ'; m.rotation.set(-Math.PI / 2, yaw, 0);
  // [final] draped over the ground (a flat sheet sank into the bumps and cut the words)
  { const o = m.geometry.parameters, g = new THREE.PlaneGeometry(o.width, o.height, 12, 3), p = g.attributes.position, y0 = heightAt(x, z), cs = Math.cos(yaw), sn = Math.sin(yaw);
    for (let i = 0; i < p.count; i++) { const u = p.getX(i), v = -p.getY(i); p.setZ(i, heightAt(x + u * cs + v * sn, z - u * sn + v * cs) - y0); }
    m.geometry.dispose(); m.geometry = g; }
  m.position.set(x, heightAt(x, z) + lift, z); group.add(m); return m;
}
// floors: name, colour, numeral. [u4] 5 floors
const FLOOR_INFO = [null, ['Mossfall Wilds', '#6fd36a', 'I'], ['Cindervale', '#ff7a2a', 'II'], ['Rimeholt Peaks', '#8fd8ff', 'III'], ['Drowned Reach', '#5fe0c0', 'IV'], ['Stormspire Bastion', '#a8c4ff', 'V']];
const N_FLOORS = FLOOR_INFO.length - 1;

// gate that opens upward. bars across width w, height h. returns Object3D with userData {open(), isOpen}
function gateObject(w, h, mat, seg) {
  const grp = new THREE.Group(); const parts = [];
  const n = Math.max(4, Math.round(w / 0.32));
  for (let i = 0; i <= n; i++) { const g = cyl(0.05, 0.05, h, 6); T(g, [-w / 2 + w * i / n, h / 2, 0]); parts.push({ geo: g }); const tip = new THREE.ConeGeometry(0.08, 0.25, 6); T(tip, [-w / 2 + w * i / n, -0.1, 0], [Math.PI, 0, 0]); parts.push({ geo: tip }); }
  for (const y of [0.4, h * 0.5, h - 0.2]) { const g = box(w + 0.1, 0.12, 0.12); T(g, [0, y, 0]); parts.push({ geo: g }); }
  const mesh = new THREE.Mesh(mergeParts(parts.map(p => ({ geo: p.geo, color: '#5a5a60' })), { colors: !!mat.vertexColors }), mat); grp.add(mesh); shadowHint(mesh, true, true); mesh.userData.shadowAlways = true;
  grp.userData.isOpen = false; grp.userData.t = 0; grp.userData.h = h; grp.userData.seg = seg;
  grp.userData.open = () => { if (!grp.userData.isOpen) { grp.userData.isOpen = true; if (seg) seg.on = false; } };
  grp.userData.close = () => { grp.userData.isOpen = false; grp.userData.t = 0; mesh.position.y = 0; if (seg) seg.on = true; };
  grp.userData.mesh = mesh;
  return grp;
}

// instanced helper
function instanced(geo, mat, list, colorFn) {
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new V3(), p = new V3(), e = new THREE.Euler(), c = new THREE.Color();
  list.forEach((o, i) => { e.set(o.rx || 0, o.ry || 0, o.rz || 0); q.setFromEuler(e); s.set(o.sx ?? o.s, o.sy ?? o.s, o.sz ?? o.s); p.set(o.x, o.y, o.z); m4.compose(p, q, s); im.setMatrixAt(i, m4); if (colorFn) { im.setColorAt(i, c.set(colorFn(o, i))); } });
  im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.computeBoundingSphere(); im.matrixAutoUpdate = false; im.updateMatrix();
  return im;
}

// [final] every prop set = 1-2 draw calls: only instances in view and range are sent, far ones with a reduced mesh (lod.js)
// [polish] slope grounding: a prop placed at heightAt(centre) floats on the downhill side of a slope. Sink every grounded
// instance to the LOWEST ground under its footprint (trunk radius for tall things), so no gap shows under rocks/trees/stumps.
// [final] no boulders stuck to cliff faces (their flat undersides hung in the air): drop anything on ground steeper than ~40 deg
function dropSteep(list, max = 0.85) {
  for (let i = list.length; i--;) { const o = list[i], d = 0.6 + (o.s ?? 1) * 0.5, gx = (heightAt(o.x + d, o.z) - heightAt(o.x - d, o.z)) / (2 * d), gz = (heightAt(o.x, o.z + d) - heightAt(o.x, o.z - d)) / (2 * d); if (Math.hypot(gx, gz) > max) list.splice(i, 1); }
  return list;
}
function groundSink(geo, list) {
  if (!TER.h) return;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox, h = bb.max.y - bb.min.y; if (h < 0.05) return;
  const half = Math.max(-bb.min.x, bb.max.x, -bb.min.z, bb.max.z), tall = h > 2.5;
  for (const o of list) {
    const s = o.s ?? 1, sx = o.sx ?? s, sy = o.sy ?? s, hc = heightAt(o.x, o.z);
    if (!(o.y <= hc + 0.05 && o.y > hc - 1.5 * Math.max(sy, 0.3))) continue;   // only things standing on the ground
    const rf = (tall ? Math.min(half * 0.5, 0.45) : half * 0.62) * sx;
    let gmin = hc; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; gmin = Math.min(gmin, heightAt(o.x + Math.cos(a) * rf, o.z + Math.sin(a) * rf)); }
    const d = hc - gmin; if (d > 0.03) o.y -= Math.min(d, tall ? 1.2 : 0.5 * h * sy);
  }
}
function instancedChunks(group, geo, mat, list, { maxDist = 0, colorFn = null } = {}) {
  groundSink(geo, list);   // [polish]
  if (!list.length) return [];
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  const tris = (geo.index ? geo.index.count : geo.attributes.position.count) / 3, trunk = geo.userData.trunk;
  let farGeo = geo.userData.farGeo || null;
  if (!farGeo && trunk) {   // oaks (70): 3 of 5 leaf cards; pines (60): flat card on one branch, upright card on the next
    farGeo = trunk === 70 ? thinCards(geo, trunk, (c) => c % 5 < 3, 1.22) : thinCards(geo, trunk, (c) => (c & 1) === ((c >> 1) & 1), 1.25); areaGeos.push(farGeo); }
  else if (!farGeo && tris > 100 && !geo.attributes.wind) farGeo = indexLod(geo, geo.boundingSphere.radius * 0.42);
  geo.userData.farGeo = farGeo;
  const src = instanced(geo, mat, list, colorFn); src.userData.sharedGeo = true;
  if (trunk) {   // [solid] trunk thickness and lean read from the mesh itself, between knee and head height
    const P = geo.attributes.position, I = geo.index; let n = 0, mx = 0, mz = 0, rr = 0; const seen = new Set();
    for (let t = 0; t < trunk * 3; t++) { const v = I ? I.getX(t) : t, y = P.getY(v); if (y > 0.3 && y < 2.6) seen.add(v); }
    for (const v of seen) { mx += P.getX(v); mz += P.getZ(v); n++; }
    if (n) { mx /= n; mz /= n; for (const v of seen) rr += Math.hypot(P.getX(v) - mx, P.getZ(v) - mz) / n; }
    if (rr > 0.02) for (const o of list) { const c = Math.cos(o.ry || 0), q = Math.sin(o.ry || 0), k = o.s || 1; bldPost(o.x + (mx * c + mz * q) * k, o.z + (-mx * q + mz * c) * k, rr * k, o.y - 0.5, o.y + 4 * k, 'wood'); }
  }
  instancedLod(group, src, { farGeo, lodDist: trunk ? 34 : 24, maxDist: farGeo ? maxDist * 1.2 : maxDist });
  geo.userData.chunked = true; areaGeos.push(geo);
  return [src];
}
// ---------- vegetation (Helper B) ----------
// One atlas (veg.jpg colour + veg_a.jpg alpha): bark strip, broadleaf leaf cluster, pine branch, grass, fern.
// Trunk + canopy share ONE alpha-tested material, so a tree species costs one draw call per chunk.
// Vertex attribute `wind` (vec3): x = sway (m, grows with height), y = leaf flutter, z = snow cover.
const ATL = { bark: [0.006, 0.244], leaf: [0.258, 0.502, 0.621, 0.998], pine: [0.628, 0.51, 0.998, 0.99], grass: [0.256, 0.004, 0.62, 0.494], fern: [0.628, 0.01, 0.998, 0.49] };
class VB {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.w = []; this.i = []; }
  v(x, y, z, nx, ny, nz, u, v, c, wx = 0, wy = 0, wz = 0) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(c.r, c.g, c.b); this.w.push(wx, wy, wz); return this.p.length / 3 - 1; }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('wind', new THREE.Float32BufferAttribute(this.w, 3)); g.setIndex(this.i); g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}
const _t = new V3(), _a = new V3(), _b = new V3(), _up = new V3(0, 1, 0), _cc = new THREE.Color();
// tapered tube along pts (V3[]) with radii; bark uv mirrored around (no seam), v in metres*0.3
const BARK_TS = 1.1;   // [tex] bark tiles per metre (bark.jpg ~0.9 m square)
function tube(vb, pts, radii, seg, col, H, swayK = 0.12, aoBase = 0.45) {
  let vAcc = 0; const base = vb.p.length / 3;
  const barkTiles = Math.max(1, Math.round(2 * Math.PI * radii[0] * BARK_TS));   // whole tiles around -> no seam; ridges converge as the trunk tapers
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
    _t.subVectors(q, o).normalize();
    _a.crossVectors(_t, Math.abs(_t.y) > 0.9 ? new V3(1, 0, 0) : _up).normalize(); _b.crossVectors(_t, _a).normalize();
    if (i > 0) vAcc += p.distanceTo(pts[i - 1]) * BARK_TS;
    const ao = lerp(aoBase, 1, smooth(0, 1.6, p.y)) * (0.85 + 0.15 * clamp(p.y / H, 0, 1));
    for (let k = 0; k <= seg; k++) {
      const a = k / seg * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const nx = _a.x * ca + _b.x * sa, ny = _a.y * ca + _b.y * sa, nz = _a.z * ca + _b.z * sa, r = radii[i];
      const t = k / seg, u = -2 - t * barkTiles;   // [tex] u < -1 flags bark: vegMaterial samples bark.jpg/bark_n.jpg (real metres, no atlas squash)
      _cc.copy(col).multiplyScalar(ao);
      const sw = swayK * Math.pow(clamp(p.y / H, 0, 1), 2);
      vb.v(p.x + nx * r, p.y + ny * r, p.z + nz * r, nx, ny, nz, u, vAcc, _cc, sw, 0, 0);
    }
  }
  const R = seg + 1;
  for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < seg; k++) { const a = base + i * R + k, b = a + R; vb.i.push(a, b, a + 1, a + 1, b, b + 1); }
}
// alpha card: centre c, half-sizes (hu along axis U, hv along V), uv rect [u0,v0,u1,v1]; normals bent toward (corner - centreOfMass)
function card(vb, c, U, V, hu, hv, rect, com, col, aoFn, wind, bendUp = 0.35) {
  const idx = [];
  for (const [su, sv, uu, vv] of [[-1, -1, rect[0], rect[1]], [1, -1, rect[2], rect[1]], [1, 1, rect[2], rect[3]], [-1, 1, rect[0], rect[3]]]) {
    const x = c.x + U.x * hu * su + V.x * hv * sv, y = c.y + U.y * hu * su + V.y * hv * sv, z = c.z + U.z * hu * su + V.z * hv * sv;
    _t.set(x - com.x, (y - com.y) + bendUp, z - com.z).normalize();
    _cc.copy(col).multiplyScalar(aoFn(x, y, z));
    idx.push(vb.v(x, y, z, _t.x, _t.y, _t.z, uu, vv, _cc, wind[0] * Math.max(0, y), wind[1], typeof wind[2] === 'function' ? wind[2](sv) : wind[2]));
  }
  vb.i.push(idx[0], idx[1], idx[2], idx[0], idx[2], idx[3]);
}
function randomBasis(r, d) {   // U,V spanning a plane facing d (with random roll)
  const U = new V3().crossVectors(Math.abs(d.y) > 0.95 ? new V3(1, 0, 0) : _up, d).normalize(), V = new V3().crossVectors(d, U).normalize();
  const a = r() * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
  return [U.clone().multiplyScalar(c).addScaledVector(V, s), V.clone().multiplyScalar(c).addScaledVector(U, -s)];
}
function oakGeo(seed, { H = 8, cards = 54, trunkCol = '#cfc4b8', leafCol = '#ffffff', spread = 1, cardScale = 1 } = {}) {
  const r = rng(seed), n = makeNoise(seed), vb = new VB(), tc = new THREE.Color(trunkCol), lc = new THREE.Color(leafCol);
  const lean = [(r() - 0.5) * 0.7, (r() - 0.5) * 0.7], pts = [], rad = [];
  for (let i = 0; i <= 5; i++) { const t = i / 5, y = t * H * 0.66 - 0.15; pts.push(new V3(lean[0] * t * t + n(t * 2, 1.3) * 0.18, y, lean[1] * t * t + n(1.7, t * 2) * 0.18)); rad.push(lerp(0.34, 0.16, t) * (i === 0 ? 1.55 : i === 1 ? 1.12 : 1)); }
  tube(vb, pts, rad, 7, tc, H, 0.05);
  const top = pts[5], crown = new V3(top.x, H * 0.72, top.z), tips = [top.clone().add(new V3(0, H * 0.12, 0))];
  const nb = 5 + Math.floor(r() * 2);
  for (let b = 0; b < nb; b++) {
    const a = b / nb * Math.PI * 2 + r() * 0.7, t0 = 0.55 + r() * 0.4, i0 = Math.min(4, Math.floor(t0 * 5));
    const base = pts[i0].clone().lerp(pts[i0 + 1], t0 * 5 - i0);
    const dir = new V3(Math.cos(a) * 0.8 * spread, 0.55 + r() * 0.35, Math.sin(a) * 0.8 * spread).normalize(), L = H * (0.3 + r() * 0.12);
    const p1 = base.clone().addScaledVector(dir, L * 0.5).add(new V3(0, L * 0.05, 0)), p2 = base.clone().addScaledVector(dir, L).add(new V3(0, L * 0.15, 0));
    tube(vb, [base, p1, p2], [0.13, 0.08, 0.035], 4, tc, H, 0.12, 0.8);
    tips.push(p2);
  }
  const R = H * 0.34, lr = ATL.leaf;
  const ao = (x, y, z) => { const d = Math.hypot(x - crown.x, (y - crown.y) * 1.3, z - crown.z) / R; return clamp(0.5 + 0.4 * d + 0.22 * (y - crown.y) / R, 0.42, 1.12); };
  for (let k = 0; k < cards; k++) {
    let c;
    if (k % 5 < 3) { const tp = tips[k % tips.length]; c = tp.clone().add(new V3((r() - 0.5) * 2.0, (r() - 0.35) * 1.4, (r() - 0.5) * 2.0).multiplyScalar(H * 0.1)); }
    else { const th = r() * Math.PI * 2, ph = Math.acos(2 * r() - 1), rr = Math.cbrt(r()) * R; c = crown.clone().add(new V3(Math.sin(ph) * Math.cos(th) * rr, Math.cos(ph) * rr * 0.62, Math.sin(ph) * Math.sin(th) * rr)); }
    const d = c.clone().sub(crown).normalize().add(new V3((r() - 0.5) * 0.7, (r() - 0.2) * 0.7, (r() - 0.5) * 0.7)).normalize();
    // pull outliers back inside the crown ellipsoid so no lone card sticks out edge-on
    const e = c.clone().sub(crown); const ex = Math.hypot(e.x / R, e.y / (R * 0.75), e.z / R); if (ex > 1.05) c.copy(crown).addScaledVector(e, 1.05 / ex);
    const [U, V] = randomBasis(r, d), s = H * (0.13 + r() * 0.06) * cardScale;
    card(vb, c, U, V, s, s * 1.3, lr, crown, lc, ao, [0.1 / H, 1, 0]);
  }
  const g = vb.geo(); g.userData.trunk = 70; return g;   // [final] trunk triangles (5 rings x 7 x 2), see lod.js thinCards
}
function pineGeo(seed, { H = 12, snow = 0, leafCol = '#ffffff', trunkCol = '#c8bcb0' } = {}) {
  const r = rng(seed), vb = new VB(), tc = new THREE.Color(trunkCol), lc = new THREE.Color(leafCol).multiplyScalar(1.55);   // [final] pines read as black cut-outs
  const pts = [], rad = [];
  for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push(new V3((r() - 0.5) * 0.08, t * H * 0.97 - 0.2, (r() - 0.5) * 0.08)); rad.push(lerp(0.3, 0.035, t) * (i === 0 ? 1.4 : 1)); }
  tube(vb, pts, rad, 5, tc, H, 0.06);
  const com = new V3(0, H * 0.45, 0), pr = ATL.pine, levels = 10;
  for (let lv = 0; lv < levels; lv++) {
    const t = lv / (levels - 1), y = H * (0.16 + 0.8 * t), L = lerp(H * 0.3, H * 0.06, Math.pow(t, 0.85)) * (0.9 + r() * 0.2);
    const nb = t > 0.8 ? 5 : 7 + (lv % 2), off = r() * 6;
    for (let b = 0; b < nb; b++) {
      const a = off + b / nb * Math.PI * 2 + (r() - 0.5) * 0.4, dir = new V3(Math.cos(a), -0.22 - 0.18 * (1 - t) + (r() - 0.5) * 0.1, Math.sin(a)).normalize();
      const c = new V3(0, y, 0).addScaledVector(dir, L * 0.5 + 0.1);
      const side = new V3().crossVectors(_up, dir).normalize(), upv = new V3().crossVectors(dir, side).normalize();
      const ao = (x, yy, z) => clamp(0.5 + 0.45 * Math.hypot(x, z) / (L + 0.2) + 0.2 * t, 0.42, 1.1);
      // flat (snow-catching) card + crossed vertical card along the same branch
      card(vb, c, dir, side, L * 0.55, L * 0.5, [pr[0], pr[1], pr[2], pr[3]], com, lc, ao, [0.09 / H, 0.5, snow], 0.6);
      card(vb, c, dir, upv, L * 0.52, L * 0.36, [pr[0], pr[1], pr[2], pr[3]], com, lc, ao, [0.09 / H, 0.5, snow * 0.35], 0.6);
    }
  }
  // spire: two crossed vertical cards (branch texture runs upward)
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI / 2, side = new V3(Math.cos(a), 0, Math.sin(a));
    card(vb, new V3(0, H * 0.94, 0), _up.clone(), side, H * 0.09, H * 0.05, [pr[0], pr[1], pr[2], pr[3]], com, lc, () => 1.0, [0.09 / H, 0.5, snow * 0.4], 0.6);
  }
  const g = vb.geo(); g.userData.trunk = 60; return g;   // [final]
}
function deadTreeGeo2(seed, { H = 7, col = '#5a4c44' } = {}) {
  const r = rng(seed), n = makeNoise(seed), vb = new VB(), tc = new THREE.Color(col), pts = [], rad = [];
  for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push(new V3(n(t * 2, 0.3) * 0.5 * t, t * H - 0.2, n(0.7, t * 2) * 0.5 * t)); rad.push(lerp(0.33, 0.05, t) * (i === 0 ? 1.5 : 1)); }
  tube(vb, pts, rad, 7, tc, H, 0.0);
  for (let b = 0; b < 6; b++) {
    const t0 = 0.35 + r() * 0.5, i0 = Math.floor(t0 * 6), base = pts[i0].clone().lerp(pts[i0 + 1], t0 * 6 - i0);
    const a = r() * Math.PI * 2, dir = new V3(Math.cos(a), 0.4 + r() * 0.6, Math.sin(a)).normalize(), L = H * (0.18 + r() * 0.18);
    const p1 = base.clone().addScaledVector(dir, L * 0.55).add(new V3((r() - 0.5) * 0.4, 0, (r() - 0.5) * 0.4)), p2 = p1.clone().addScaledVector(dir, L * 0.5).add(new V3(0, L * 0.12, 0));
    tube(vb, [base, p1, p2], [0.09 * (1 - t0 * 0.5), 0.05, 0.012], 4, tc, H, 0.0, 0.8);
    if (r() < 0.7) { const d2 = new V3(Math.cos(a + 1.2), 0.7, Math.sin(a + 1.2)).normalize(); tube(vb, [p1, p1.clone().addScaledVector(d2, L * 0.4)], [0.035, 0.008], 3, tc, H, 0, 0.9); }
  }
  return vb.geo();
}
function fernGeo2(seed, { fronds = 6, L = 0.8, col = '#ffffff' } = {}) {
  const r = rng(seed), vb = new VB(), c = new THREE.Color(col), fr = ATL.fern;
  for (let f = 0; f < fronds; f++) {
    const a = f / fronds * Math.PI * 2 + r() * 0.5, Lf = L * (0.75 + r() * 0.45), dir = new V3(Math.cos(a), 0, Math.sin(a)), side = new V3(-Math.sin(a), 0, Math.cos(a));
    const segs = 3, rise = 0.45 + r() * 0.25, base = vb.p.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, ang = Math.PI * 0.75 * t, px = dir.x * Lf * t, pz = dir.z * Lf * t, py = Math.sin(ang) * rise * Lf * (1 - t * 0.35) + 0.02;
      const wd = Lf * 0.42 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12));
      const ny = 1, ao = lerp(0.55, 1.05, t);
      for (const sv of [-1, 1]) { _cc.copy(c).multiplyScalar(ao); vb.v(px + side.x * wd * sv, py, pz + side.z * wd * sv, dir.x * 0.3, ny, dir.z * 0.3, fr[0] + (fr[2] - fr[0]) * t, sv < 0 ? fr[1] : fr[3], _cc, 0.06 * t, 0.8, 0); }
    }
    for (let s = 0; s < segs; s++) { const k = base + s * 2; vb.i.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  return vb.geo();
}
// shared foliage material (one per area): alpha-tested atlas, double-sided with outward (non-flipped) normals, wind sway
function vegMaterial({ tint = '#ffffff', amp = 1 } = {}) {
  const m = M('MeshLambertMaterial', { map: tex('veg'), alphaMap: tex('veg_a'), alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true, color: tint });
  if (!isFast()) m.alphaToCoverage = true;          // soft cut-out edges with the XR framebuffer's MSAA
  const fastV = isFast(), BU = { tBark: { value: tex('bark') }, nBark: { value: tex('bark_n') } };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.time = TIME; sh.uniforms.wAmp = { value: amp }; Object.assign(sh.uniforms, BU);
    // [tex] trunks/branches (uv.x < -1) sample a dedicated 1024 bark set in metres with a derivative tangent frame
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tBark, nBark;')
      .replace('#include <map_fragment>', `vec2 bUv = vec2(-2.0 - vMapUv.x, vMapUv.y); bool isBark = vMapUv.x < -1.0; vec3 vBarkN = normalize(vNormal);
 if (isBark) diffuseColor *= texture2D(tBark, bUv); else diffuseColor *= texture2D(map, vMapUv);`)
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\n if (isBark) diffuseColor.a = 1.0;')
      .replace('#include <normal_fragment_begin>', fastV ? '#include <normal_fragment_begin>' : `#include <normal_fragment_begin>
 if (isBark) { vec3 Nn = normalize(vNormal); vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition); vec2 s0 = dFdx(bUv), s1 = dFdy(bUv);
   vec3 q1p = cross(q1, Nn), q0p = cross(Nn, q0); vec3 Tb = q1p * s0.x + q0p * s1.x, Bb = q1p * s0.y + q0p * s1.y;
   float dt = max(dot(Tb, Tb), dot(Bb, Bb)); float isc = dt == 0.0 ? 0.0 : inversesqrt(dt);
   vec3 bn = texture2D(nBark, bUv).xyz * 2.0 - 1.0; bn.xy *= 1.3;
   vBarkN = normalize(Tb * isc * bn.x + Bb * isc * bn.y + Nn * bn.z); }`);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float time, wAmp; attribute vec3 wind; varying float vSnow;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
 vec3 ip = instanceMatrix[3].xyz;
#else
 vec3 ip = vec3(0.0);
#endif
 float ph = ip.x*0.37 + ip.z*0.29;
 float sway = (sin(time*0.9 + ph) * 0.6 + sin(time*2.1 + ph*1.3) * 0.25) * wind.x * wAmp;
 transformed.x += sway; transformed.z += sway * 0.6;
 transformed += objectNormal * sin(time*4.5 + dot(position, vec3(2.1, 1.7, 2.9)) + ph) * 0.03 * wind.y * wAmp;
 vSnow = wind.z;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSnow;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = isBark ? vBarkN : normalize(vNormal);')
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
 { vec2 tcm = vAlphaMapUv * 1024.0; vec2 dxm = dFdx(tcm), dym = dFdy(tcm); diffuseColor.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(dxm, dxm), dot(dym, dym)))) * 0.3; }`)
      .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
 if (vSnow > 0.001) { float l = dot(diffuseColor.rgb, vec3(0.4)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.97) * (0.7 + l * 2.0), clamp(vSnow * smoothstep(0.008, 0.05, l), 0.0, 0.92)); }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * 0.3;');
  };
  m.customProgramCacheKey = () => 'veg3';
  return m;
}
// GPU grass field: ONE draw call. Instances live in a tile that wraps around the camera (shader modulo);
// height + density come from the terrain data texture, so grass sits on the ground and avoids paths/cobbles.
function grassField(group, { count = 7000, tile = 44, fade = 20, tint = '#ffffff', h = 0.55, w = 0.75, seed = 7, water = null } = {}) {   // water: level of a murky surface; the hidden part of the tufts below it isn't drawn, and none stand right in your face
  if (!TER.hTex) return null;
  if (isFast()) count = Math.round(count * 0.45);
  const base = new THREE.BufferGeometry(), pos = [], uv = [], nor = [], idx = [], gr = ATL.grass;
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI / 3, cx = Math.cos(a) * w / 2, cz = Math.sin(a) * w / 2, o = k * 4;
    pos.push(-cx, 0, -cz, cx, 0, cz, cx, h, cz, -cx, h, -cz); uv.push(gr[0], gr[1], gr[2], gr[1], gr[2], gr[3], gr[0], gr[3]);
    for (let q = 0; q < 4; q++) nor.push(0, 1, 0);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  const r = rng(seed), io = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) { io[i * 4] = r() * tile; io[i * 4 + 1] = r() * tile; io[i * 4 + 2] = r() * Math.PI; io[i * 4 + 3] = r(); }
  const ioA = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4); g.setAttribute('ioff', ioA); g.instanceCount = 0;   // [final] filled by grassCull
  g.boundingSphere = new THREE.Sphere(new V3(), 1e5);
  const mat = M('MeshLambertMaterial', { map: tex('veg'), alphaMap: tex('veg_a'), alphaTest: 0.42, side: THREE.DoubleSide, color: tint });
  if (!isFast()) mat.alphaToCoverage = true;
  const U = { time: TIME, camP: { value: new V3() }, hMap: { value: TER.hTex }, hInfo: { value: TER.hInfo }, tile: { value: tile }, fadeR: { value: fade } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
uniform float time, tile, fadeR; uniform vec3 camP; uniform sampler2D hMap; uniform vec4 hInfo; attribute vec4 ioff; varying float vG;`)
      .replace('#include <begin_vertex>', `
 vec2 wp = camP.xz + mod(ioff.xy - camP.xz + tile * 0.5, tile) - tile * 0.5;
 vec2 gi = clamp((wp - hInfo.xy) / hInfo.z, vec2(0.0), vec2(hInfo.w - 1.001)); ivec2 i0 = ivec2(floor(gi)); vec2 f = fract(gi);
 vec4 s00 = texelFetch(hMap, i0, 0), s10 = texelFetch(hMap, i0 + ivec2(1, 0), 0), s01 = texelFetch(hMap, i0 + ivec2(0, 1), 0), s11 = texelFetch(hMap, i0 + ivec2(1, 1), 0);
 vec4 hs = mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);
 float rnd = fract(ioff.w * 7.31 + dot(floor(wp / tile), vec2(0.31, 0.57)));
 float keep = step(rnd, hs.y);
 float d = length(wp - camP.xz);
 float sc = (0.65 + 0.7 * ioff.w) * smoothstep(fadeR, fadeR * 0.72, d) * keep${water === null ? '' : ' * smoothstep(0.5, 1.5, d)'};
 float ca = cos(ioff.z + rnd * 6.0), sa = sin(ioff.z + rnd * 6.0);
 vec3 transformed = vec3((position.x * ca - position.z * sa) * sc, position.y * sc * (0.8 + 0.4 * fract(ioff.w * 3.7)), (position.x * sa + position.z * ca) * sc);
 float wv = sin(time * 1.7 + wp.x * 0.45 + wp.y * 0.31) * 0.6 + sin(time * 3.1 + wp.x * 1.3) * 0.25;
 transformed.xz += vec2(wv, wv * 0.6) * 0.16 * position.y;
 ${water === null ? '' : `float hid = ${(water - 0.1).toFixed(3)} - (hs.x - 0.04), full = ${h.toFixed(3)} * sc * (0.8 + 0.4 * fract(ioff.w * 3.7));
 if (position.y < 0.001 && hid > 0.0) { float f = full > 0.001 ? min(hid / full, 1.0) : 1.0; transformed.y = f * full; vec3 du = vec3(0.0, f * ${(gr[3] - gr[1]).toFixed(6)}, 0.0); vMapUv += (mapTransform * du).xy; vAlphaMapUv += (alphaMapTransform * du).xy; }`}
 transformed += vec3(wp.x, hs.x - 0.04, wp.y);
 vG = ioff.w;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vG;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= 0.78 + 0.44 * vG;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * 0.1;')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);')
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
 { vec2 tcm = vAlphaMapUv * 1024.0; vec2 dxm = dFdx(tcm), dym = dFdy(tcm); diffuseColor.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(dxm, dxm), dot(dym, dym)))) * 0.3; }`);
  };
  mat.customProgramCacheKey = () => 'grassfield' + (water === null ? '' : 'w' + h);
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.name = 'grassField'; mesh.renderOrder = 2;
  shadowHint(mesh, false, water === null);   // [perf] reeds in the marsh stand in layers: no shadow reads for each of them
  group.add(mesh); areaGeos.push(g);
  animated.push({ update(dt, cam) { U.camP.value.copy(cam); } });
  grassCull(g, ioA, io, { tile, fade, hd: TER.hTex.image.data, info: TER.hInfo, h, water }, U);   // [final] only tufts in view that really grow are drawn
  return mesh;
}
function windMaterial(base, amp = 0.08) {   // sways vertices by height (grass, leaves)
  base.onBeforeCompile = (sh) => {
    sh.uniforms.time = TIME;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float time;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
 vec3 ip = instanceMatrix[3].xyz;
#else
 vec3 ip = vec3(0.0);
#endif
 float sw = sin(time*1.6 + ip.x*0.35 + ip.z*0.27) * ${amp.toFixed(3)} * max(position.y, 0.0);
 transformed.x += sw; transformed.z += sw*0.6;`);
  };
  base.customProgramCacheKey = () => 'wind' + amp;
  return base;
}
function scatter(n, seed, fn, tries = 20) {   // fn(x,z,r) -> object|null
  const r = rng(seed), out = [];
  for (let i = 0; i < n * tries && out.length < n; i++) { const o = fn(r); if (o) out.push(o); }
  return out;
}

// [final] what you are walking on (footstep sounds): 'stone' | 'grass' | 'dirt' | 'snow' | 'ice' | 'water'
const SURF_OF = { grass: 'grass', forest: 'grass', moss: 'grass', dirt: 'dirt', ash: 'dirt', snow: 'snow', ice: 'ice' };
function surfaceAt(x, z) {
  const y = heightAt(x, z); if (walkTopAt(x, z) > y + 0.05) return 'stone';
  if (world.area === 'floor4' && y < WATER4 + 0.02) return 'water';
  if (!TER.splat) return 'stone';
  const w = TER.splat(x, z, y, Math.hypot(heightAt(x + 0.5, z) - heightAt(x - 0.5, z), heightAt(x, z + 0.5) - heightAt(x, z - 0.5)));
  let b = 0; for (let i = 1; i < 4; i++) if (w[i] > w[b]) b = i; return SURF_OF[TER.layers[b]] || 'stone';
}
// ------------------------------------------------------------------ the world API object
const world = {
  area: null, group: null, portals: [], npcs: [], enemySpawns: [], bossArena: null,
  heightAt, collide, load, update, spawn, bladeSolids,
  surfaceAt, groundAt, walkTopAt, classify, STEP_MAX, VAULT_MAX, VAULT_THIN,   // [u6] walkable tops + step/vault classification
  get walkData() { return WALK; },   // [u6] tests / debug
  spawnPoints: {}, lights: null, cfg: null,
  // extras
  openGate(instant) { const g = world.bossArena?.gate; if (!g) return; g.userData.open(); if (instant) { g.userData.t = 1; g.userData.mesh.position.y = g.userData.h - 0.4; } },
  refreshPortals, makeEnvironment: (cfg) => makeEnvironment(cfg),
  get stats() { return renderer ? { calls: renderer.info.render.calls, tris: renderer.info.render.triangles } : null; },
};
const animated = [];   // {update(dt)}
let sky = null, partSys = null, loadSeq = 0;

function disposeArea() {
  if (world.group) {
    scene.remove(world.group);
    world.group.traverse(o => {
      if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose();
      if (o.isSprite && o.material?.map) o.material.map.dispose();
      if (o.isInstancedMesh) o.dispose();   // [final] frees the instance buffers (nothing else does)
    });
    (world.npcs || []).forEach(n => n.model?.dispose?.());
  }
  (world._disposables || []).forEach(w => { try { w.dispose(); } catch (e) { } }); world._disposables = [];
  // [final] painted textures (signs, inscriptions, banners, mist...) belong to the area; a reused one simply uploads again
  for (const m of areaMats) { for (const k of ['map', 'emissiveMap', 'alphaMap', 'normalMap']) if (m[k]?.isCanvasTexture) m[k].dispose(); if (m.userData.tex?.isCanvasTexture) m.userData.tex.dispose(); m.dispose(); }
  areaMats = []; texNewArea();
  areaGeos.forEach(g => g.dispose());
  animated.length = 0; clearViews(); colReset(); TER.h = null;
  world.portals = []; world.npcs = []; world.enemySpawns = []; world.bossArena = null; world.group = null; sky = null; partSys = null;
  world.lavaAt = null; world.lavaPools = null;   // [u6] lava zones are per area (floor2 sets them)
}

async function load(areaId) {
  const seq = ++loadSeq;
  disposeArea();
  const group = new THREE.Group(); group.name = 'area:' + areaId;
  world.group = group;
  const builder = BUILDERS[areaId] || BUILDERS.hub;
  const cfg = builder.cfg;
  world.cfg = cfg;
  // sky / fog / lights / env
  sky = skyDome(cfg.sky); group.add(sky);
  scene.fog = new THREE.Fog(cfg.fog.color, cfg.fog.near, cfg.fog.far);
  scene.background = new THREE.Color(cfg.sky.horizon);
  world.lights = lights(cfg.light, group);   // [gfx] exactly one DirectionalLight per area; gfx.js (Helper A) takes it over for shadows
  scene.environment = makeEnvironment(Object.assign({}, cfg.sky, { sunColor: cfg.sky.sunColor, groundEnv: cfg.light.hemiGround }));
  if (renderer) { renderer.toneMappingExposure = cfg.exposure ?? 1.0; }
  aoStamps = []; world._terrain = null; TER.hTex = null;
  await builder.build(group);
  applyAO(world._terrain);
  texDropUnused();   // [final] ground/wall maps only the previous area used leave the graphics memory
  await texReady(10000);           // textures stream in behind the loading fade (no black terrain on arrival)
  if (seq !== loadSeq) return;
  if (cfg.particles && G?.state?.settings?.gfx !== 'fast') { partSys = particles(cfg.particles); group.add(partSys); }
  scene.add(group);
  world.area = areaId;
  refreshPortals();
  buildZones();   // [u3] PvP Mode zones for this area
  // gate state
  syncGate();
  // precompile so the first frame doesn't hitch
  try { renderer?.compile?.(scene, G?.camera || new THREE.PerspectiveCamera()); } catch (e) { }
}

function syncGate() {
  const gate = world.bossArena?.gate; if (!gate) return;
  const st = G?.state; const f = world.cfg?.floor;
  const beaten = st && (st.bossesBeaten || []).some(b => b === f || b === 'floor' + f || b === world.cfg?.boss || +b === f);
  const unlockedNext = st && (st.unlockedFloor || 1) > f;
  if (beaten || unlockedNext) { gate.userData.open(); gate.userData.t = 1; gate.userData.mesh.position.y = gate.userData.h - 0.4; }
}
function refreshPortals() {
  const unlocked = G?.state?.unlockedFloor || 1;
  for (const p of world.portals) {
    const n = p.target?.startsWith?.('floor') ? +p.target.slice(5) : 0;
    const locked = n > unlocked;
    p.locked = locked;
    p.visual?.setLocked?.(locked);
    if (p.labelObj) p.labelObj.material.opacity = locked ? 0.55 : 1;
    if (p.inscription) p.inscription.material.opacity = locked ? 0.35 : 1;   // [u4]
  }
}

function spawn(areaId) {
  const sp = world.spawnPoints[areaId || world.area] || world.spawnPoints.default || { x: 0, z: 0, yaw: 0 };
  return { pos: new V3(sp.x, heightAt(sp.x, sp.z), sp.z), yaw: sp.yaw || 0 };
}

const _cam = new V3();
function update(dt) {
  TIME.value = G ? G.time : TIME.value + dt;
  const cam = G?.camera; if (cam) cam.getWorldPosition(_cam);
  if (sky) sky.position.copy(_cam);
  if (partSys) partSys.material.uniforms.center.value.copy(_cam);
  for (let i = 0; i < animated.length; i++) animated[i].update(dt, _cam);
  if (cam) updateViews(G.debug?.viewCam || cam);   // [final]
  // gate animation
  const gate = world.bossArena?.gate;
  if (gate && gate.userData.isOpen && gate.userData.t < 1) { gate.userData.t = Math.min(1, gate.userData.t + dt / 2.5); gate.userData.mesh.position.y = smooth(0, 1, gate.userData.t) * (gate.userData.h - 0.4); }
  // NPCs: look at the player when near
  for (const n of world.npcs) {
    if (!n.model) continue;
    n.model.update?.(dt);
    if (cam) { const d2 = n.pos.distanceToSquared(_cam); if (d2 < 64) n.model.lookAt?.(_cam); else n.model.lookAt?.(null); }
  }
}

// =====================================================================================================
// AREAS
// =====================================================================================================
const BUILDERS = {};

// ----------------------------------------------------------------------------------- HUB: Emberhold
BUILDERS.hub = {
  cfg: {
    sky: { top: '#2a5aa0', mid: '#c9c4b4', horizon: '#ffb47a', bottom: '#8a6a5a', sunDir: [-0.55, 0.16, 0.8], sunColor: '#ffb66a', sunSize: 0.9993, cloud: '#ffd9b8', cloudAmt: 0.55, glow: 1.2 },
    fog: { color: '#e0ae88', near: 70, far: 290 },
    light: { hemiSky: '#b4c8e4', hemiGround: '#7a5a40', hemiInt: 1.35, sunLight: '#ffc890', sunInt: 2.4, sunDir: [-0.55, 0.42, 0.8] },
    exposure: 1.0,
    particles: { count: 260, box: 40, h: 10, color: '#ffd9a0', size: 0.05, vel: [0.15, 0.05, 0.1], additive: true, wobble: 0.8 },
  },
  async build(group) {
    const n = makeNoise(11), r = rng(2024);
    fxReset(true);   // [polish] collect flames / embers for one draw each
    world.spawnPoints = { hub: { x: 0, z: 9, yaw: 0 }, default: { x: 0, z: 9, yaw: 0 } };
    // ---------- terrain: plateau town, cliff drop to the south, hills behind
    const plaza = (x, z) => Math.hypot(x, z);
    const hFn = (x, z) => {
      let h = 0;
      const town = 1 - smooth(30, 40, Math.hypot(x, z * 1.15));
      // hills north / east / west rising behind the town wall
      const hill = smooth(26, 60, Math.hypot(x, Math.min(z, 6))) * (14 + 18 * n.fbm(x * 0.02, z * 0.02, 4));
      h = hill * (1 - smooth(10, 30, z));
      h += n.fbm(x * 0.05, z * 0.05, 3) * 0.6 * (1 - town * 0.95);
      // cliff to the south
      const cliffZ = 18.5 + n.fbm(x * 0.05, 1.7, 3) * 3;
      const drop = smooth(cliffZ, cliffZ + 7, z) * (48 + n.fbm(x * 0.03, z * 0.03, 3) * 6);
      h -= drop;
      return h;
    };
    const ter = buildTerrain({
      size: 220, res: 150, cx: 0, cz: 20, heightFn: hFn,
      splatFn: (x, z, y, s) => {
        const d = plaza(x, z);
        const cob = (1 - smooth(13.5, 15.5, d)) + (Math.abs(x) < 2.4 && z > 0 && z < 18 ? 1 : 0) + (Math.abs(z + 2) < 2.2 && Math.abs(x) < 26 ? 1 : 0);
        const rock = smooth(0.55, 1.1, s);
        const grass = (1 - rock) * (0.6 + 0.4 * n(x * 0.2, z * 0.2));
        const dirt = (1 - rock) * (0.25 + 0.5 * Math.max(0, n(x * 0.13 + 9, z * 0.13))) + smooth(10, 20, d) * (1 - smooth(20, 30, d)) * 0.6;
        return [grass * (1 - Math.min(cob, 1)), dirt * (1 - Math.min(cob, 1)), rock * 1.2, Math.min(cob, 1) * 1.6];
      },
      layers: [['grass', 0.3], ['dirt', 0.4], ['rock', 0.4], ['cobble', 0.42]],   // [tex] rock/dirt ~2.5 m tiles (was 10 m -> smeared cliffs)
      grassFn: (x, z, y, s, w) => (w[0] > 0.45 ? smooth(0.45, 0.8, w[0]) : 0) * (1 - smooth(0.6, 1.0, s)) * (z > 22 ? 0 : 1),
    });
    group.add(ter);
    // ---------- mountains + valley haze ring
    group.add(mountainRing({}, 3, 255, 40, 110, '#9a7a70', '#d8a888'));
    group.add(mountainRing({}, 7, 225, 10, 55, '#6a5450', '#b08a78'));
    // far valley floor (beyond the terrain) so the view from the cliff has no void
    { const fg = new THREE.RingGeometry(60, 260, 48, 1).rotateX(-Math.PI / 2); const fm = lambert('forest', { color: '#9aa070', repeat: [40, 40] }); const far = new THREE.Mesh(fg, fm); far.position.set(0, -52, 20); far.renderOrder = -1; shadowHint(far, false, false); group.add(far); }
    // ---------- materials
    const mats = hubMats();
    const B = new Batch();
    // ---------- houses around the plaza (ring), facing the centre
    const ring = [
      { a: -2.55, d: 24, w: 7, dd: 6, floors: 3 }, { a: -2.15, d: 23, w: 6, dd: 6 }, { a: -1.75, d: 24, w: 7.5, dd: 6.5, floors: 3 },
      { a: -1.3, d: 25, w: 6, dd: 6 }, { a: -0.92, d: 24, w: 7, dd: 6, floors: 3 }, { a: -0.5, d: 23.5, w: 6.5, dd: 6 },   // [polish] east pair no longer share a roof
      { a: -3.3, d: 23, w: 6.5, dd: 6 }, { a: 0.2, d: 22, w: 6, dd: 5.5 }, { a: 0.62, d: 21, w: 5.5, dd: 5 }, { a: 2.55, d: 21, w: 5.5, dd: 5 },   // [polish] west house that was built INTO its neighbour removed
    ];
    const chimneys = [];
    for (const h of ring) {
      const x = Math.cos(h.a) * h.d, z = Math.sin(h.a) * h.d;
      const rot = Math.atan2(-x, -z);
      const o = house(B, mats, { x, z, rot, w: h.w, d: h.dd, floors: h.floors || 2, y: Math.min(heightAt(x, z), 0.2) - 0.1 }, r);
      if (o._chimney) { const c = o._chimney, cs = Math.cos(rot), sn = Math.sin(rot); chimneys.push([x + c[0] * cs + c[2] * sn, o.y + c[1], z - c[0] * sn + c[2] * cs]); }
    }
    // ---------- town wall behind (north) with towers
    const wallPts = [];
    for (let i = 0; i <= 14; i++) { const a = -Math.PI + 0.25 + i / 14 * (Math.PI - 0.5); wallPts.push([Math.cos(a) * 33, Math.sin(a) * 33]); }
    for (let i = 0; i < wallPts.length - 1; i++) {
      const [ax, az] = wallPts[i], [bx, bz] = wallPts[i + 1], L = Math.hypot(bx - ax, bz - az), rot = Math.atan2(bx - ax, bz - az);
      const cx = (ax + bx) / 2, cz = (az + bz) / 2, y = heightAt(cx, cz);
      const g = wuv(box(1.4, 6, L + 0.2), 0.5); T(g, [0, 3, 0], [0, rot, 0]); T(g, [cx, y - 1, cz]); B.add(mats.stone, g);
      // crenellations
      for (let k = 0; k < Math.floor(L / 1.2); k++) { const t = (k + 0.5) / Math.floor(L / 1.2); const m = wuv(box(1.5, 0.8, 0.6), 0.5); T(m, [0, 0, 0], [0, rot, 0]); T(m, [lerp(ax, bx, t), y + 5.4, lerp(az, bz, t)]); B.add(mats.stone, m); }
      colAddSeg(ax, az, bx, bz, 0.8); bldBox(cx, cz, 1.4, L + 0.2, rot, y - 1, y + 5, 'stone');
    }
    for (const i of [0, 5, 9, 14]) {
      const [x, z] = wallPts[i], y = heightAt(x, z);
      B.add(mats.stone, T(cylUV(cyl(2.4, 2.7, 10, 20), 0.5), [x, y + 3, z]));   // [tex] wrapped UVs (planar ones streaked at 45 deg)
      const roofG = cylUV(new THREE.ConeGeometry(3.1, 4, 20), 0.5); T(roofG, [x, y + 10, z]); B.add(mats.roof, roofG);
      colAddCircle(x, z, 2.7); bldPost(x, z, 2.55, y - 1, y + 8, 'stone');
    }
    // ---------- plaza: central Barter Stone + notice board, benches, well
    const glows = [];
    {
      barterStone(B, mats, glows);   // [polish] carved glowing runes (no placeholder bars), plinth, baked AO, embers
      // [barter] just the stone: no sign stand in front of it
      const board = new THREE.Object3D(); board.position.set(0, 1.5, 0); group.add(board);   // [polish] interact anchor centred on the stone (Y-prompt glow wraps it)
      colAddCircle(0, 0, 1.6); bldBox(0, 0, 1.08, 0.7, 0.4, heightAt(0, 0) + 0.3, heightAt(0, 0) + 2.95, 'stone');
      world.npcs.push({ id: 'barter', role: 'barter', name: 'Barter Stone', pos: new V3(0, 0, 0), obj: board, interactPos: new V3(0, 0, 3.2), model: null });
    }
    // lanterns (posts around the plaza) + braziers
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2 + 0.31; if (Math.abs(a - Math.PI * 0.5) < 0.25) continue;
      const x = Math.cos(a) * 15.2, z = Math.sin(a) * 15.2;
      if (Math.hypot(x, z + 13.5) < 7.6) continue;   // [polish] no lamp post standing on the Rift Gate dais
      lanternPost(B, mats, x, heightAt(x, z), z, glows, Math.atan2(-x, -z));   // [polish] arm + lantern toward the plaza
      colAddCircle(x, z, 0.2);
    }
    // ---------- Rift Gate (north side of the plaza)
    riftGate(group, B, mats, 0, -13.5, glows);
    // ---------- shops: stalls in front of buildings
    const shops = [
      { role: 'beginnerShop', name: 'Hearthstart Outfitters', npc: 'Tilla', x: -11.5, z: 4.5, color: '#2f6a3a', emblem: 'shield' },
      { role: 'weaponShop', name: 'The Gilded Edge', npc: 'Marro Vance', x: -11.5, z: -5.5, color: '#7a1f1f', emblem: 'swords' },
      { role: 'armorShop', name: 'Ironleaf Armory', npc: 'Sefa Dun', x: 11.5, z: -5.5, color: '#1f3f6a', emblem: 'shield' },
      { role: 'forge', name: 'The Crucible', npc: 'Brannoc', x: 11.5, z: 4.5, color: '#3a2a22', emblem: 'anvil' },
    ];
    for (const s of shops) stall(group, B, mats, s, glows);
    challengeBoard(group, B, mats, glows); trophyShelf(group, B, mats, glows);   // [play]
    // ---------- cliff edge balustrade + overlook (south)
    {
      const pts = []; for (let i = 0; i <= 12; i++) { const x = -24 + i * 4; let z = 17.2; for (; z < 26; z += 0.25) if (heightAt(x, z + 1.0) < -0.6) break; pts.push([x, z]); }
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; const L = Math.hypot(bx - ax, bz - az), rot = Math.atan2(bx - ax, bz - az);
        const y = Math.max(heightAt(ax, az), heightAt(bx, bz));
        const rail = wuv(box(0.45, 0.22, L + 0.3), 0.5); T(rail, [0, 0, 0], [0, rot, 0]); T(rail, [(ax + bx) / 2, y + 1.0, (az + bz) / 2]); B.add(mats.stone, rail);
        const wl = wuv(box(0.5, 0.5, L + 0.3), 0.5); T(wl, [0, 0, 0], [0, rot, 0]); T(wl, [(ax + bx) / 2, y + 0.0, (az + bz) / 2]); B.add(mats.stone, wl);
        for (let k = 0; k < 5; k++) { const t = (k + 0.5) / 5; const b = latheUV(lathe([[0.1, 0], [0.13, 0.08], [0.07, 0.3], [0.1, 0.55], [0.12, 0.7], [0.1, 0.78]], 12), 1.0); T(b, [lerp(ax, bx, t), y + 0.12, lerp(az, bz, t)]); B.add(mats.stone, b); }
        B.add(mats.stone, wuv(T(box(0.6, 1.3, 0.6), [ax, y + 0.5, az]), 0.5));
        colAddSeg(ax, az, bx, bz, 0.35);
      }
      { const a = pts[0], b = pts[pts.length - 1]; colAddSeg(a[0], a[1], a[0] - 8, a[1], 0.35); colAddSeg(b[0], b[1], b[0] + 8, b[1], 0.35); }   // [final] you could walk round both ends of the balustrade and off the cliff
      // overlook lanterns at the ends of the balustrade
      for (const [x, z] of [pts[0], pts[pts.length - 1], pts[6]]) { glows.push({ p: [x, heightAt(x, z) + 1.6, z], s: 1.2 }); B.add(mats.iron, T(cyl(0.12, 0.16, 0.35, 6), [x, heightAt(x, z) + 1.35, z])); }
    }
    // ---------- valley below: forest (atlas oaks + pines; far away, cheap)
    const veg = vegMaterial({ amp: 0.8 });
    {
      const vals = scatter(125, 77, (rr) => { const x = (rr() - 0.5) * 210, z = 28 + rr() * 100; const y = heightAt(x, z); if (y > -38) return null; return { x, y: y - 0.3, z, s: 1.0 + rr() * 0.9, ry: rr() * 6 }; });   // [polish] fewer, larger far trees: pays for the hub detail (-~12k tris in the cliff views)
      const oak = oakGeo(5, { H: 9, cards: 34, leafCol: '#d8e0c0' }), pine = pineGeo(6, { H: 13, leafCol: '#c8d4b8' });
      areaGeos.push(oak, pine);
      instancedChunks(group, oak, veg, vals.filter((o, i) => i % 3), { cell: 90 }); instancedChunks(group, pine, veg, vals.filter((o, i) => !(i % 3)), { cell: 90 });
    }
    // ---------- trees in stone planters on the plaza + hedges of grass
    {
      const spots = [[-6.5, 11], [6.5, 11], [-15.1, -10.7], [15.1, -10.7]];   // [u4] back planters were half inside the houses
      const tg = oakGeo(9, { H: 6.2, cards: 110, leafCol: '#f0f4d8', spread: 0.8, cardScale: 0.72 }); areaGeos.push(tg);
      const list = spots.map(([x, z], i) => ({ x, y: heightAt(x, z) + 0.5, z, s: 1, ry: i * 1.7 }));
      const im = instanced(tg, veg, list, (o, i) => ['#ffffff', '#f0f4e0', '#e8ecd0', '#fff8e8'][i]); shadowHint(im, true, true); im.userData.shadowAlways = true; group.add(im);
      for (const [x, z] of spots) { const y = heightAt(x, z); B.add(mats.stone, T(cylUV(cyl(1.3, 1.4, 0.55, 20), 0.5), [x, y + 0.27, z])); B.add(mats.soil, T(cyl(1.15, 1.15, 0.06, 14), [x, y + 0.55, z])); colAddCircle(x, z, 1.3); aoStamp(x, z, 1.6, 0.45); }
    }
    // ---------- GPU grass field (verges, slopes behind the houses, cliff top)
    grassField(group, { count: 6500, tile: 44, fade: 21, tint: '#e8f0d0' });
    // ---------- props: barrels, crates, carts, wall torches
    {
      const P = [[-14.6, 8.2, 0], [-15.2, 7.1, 0], [-13.8, -9.1, 1], [13.6, -8.0, 1], [14.2, 7.6, 0], [-8.8, 14.6, 1], [8.6, 15.2, 0], [-18.6, 0.9, 0], [20.4, -2.6, 1]];   // [u4] barrels / crates that clipped into houses moved out
      const r = rng(77);
      for (const [x, z, kind] of P) {
        const y = heightAt(x, z);
        // [polish] each piece on its own ground height; the stacked barrel rests on both lids; crates never interpenetrate
        if (kind === 0) { const y1 = heightAt(x, z), y2 = heightAt(x + 0.75, z + 0.25); barrel(B, mats, x, y1, z, r); barrel(B, mats, x + 0.75, y2, z + 0.25, r); if (r() < 0.6) barrel(B, mats, x + 0.375, Math.max(y1, y2) + 0.945, z + 0.125, r); colAddCircle(x + 0.35, z + 0.1, 0.9); }
        else { const y1 = heightAt(x, z), y2 = heightAt(x + 1.0, z + 0.15); crate(B, mats, x, y1, z, 0.8, (r() - 0.5) * 0.3); crate(B, mats, x + 1.0, y2, z + 0.15, 0.7, (r() - 0.5) * 0.3); crate(B, mats, x, y1 + 0.8, z, 0.6, 0.35 + (r() - 0.5) * 0.3); colAddCircle(x + 0.5, z + 0.1, 1.0); }
        aoStamp(x + 0.4, z + 0.1, 1.2, 0.5);
      }
      // [u4] wagons were wedged between the houses left/right of spawn: parked in the open by the west and east road exits
      cart(B, mats, -19.0, heightAt(-19.0, -6.0), -6.0, Math.PI / 2, r); cart(B, mats, 19.4, heightAt(19.4, -5.7), -5.7, -Math.PI / 2, r);
      // [polish] gate torches now sit on the moved pillars (riftGate)
    }
    // chimney smoke-ish glow + forge glow
    group.add(glowPoints(glows, 1.2));
    buildFX(group);   // [polish] all hub flames (1 draw) + embers / pad motes (1 draw)
    { const rd = mats.runeDecal, rn = mats.rune, base = rn.color.clone();
      animated.push({ update() { const t = TIME.value; rd.emissiveIntensity = 1.12 + 0.1 * Math.sin(t * 2.3) + 0.05 * Math.sin(t * 7.1); rn.color.copy(base).multiplyScalar(0.94 + 0.04 * Math.sin(t * 9.0) + 0.02 * Math.sin(t * 23.0)); } }); }
    // banners on poles around the gate
    banners(group, [[-8.4, -9.6, '#7a1f1f', 'flame'], [8.4, -9.6, '#7a1f1f', 'flame'],   /* [u4] moved off the enlarged dais */ [-9.5, 14.3, '#1f3f6a', 'gate'], [9.5, 14.3, '#1f3f6a', 'gate']], B, mats);
    B.build(group);
    // town boundary: keep players on the plateau
    COL.bound = { x: 0, z: -1, r: 31 };
  },
};
const areaGeos = [];   // shared-per-area geometries used by instanced meshes (disposed with the area via traverse)

function hubMats() {
  const iron = pbr(null, { color: '#4a4a4e', metalness: 0.85, roughness: 0.42, vertexColors: true, envMapIntensity: 1.1 });
  const timber = pbr('timber', { color: '#c8b4a4', vertexColors: true, normalScale: 1.0 });   // [tex] hewn beams (grain, checks), no board seams
  const planks = pbr('planks', { color: '#e8dccc', vertexColors: true, normalScale: 1.0 });    // [tex] boards: doors, crates, barrels, counters
  const window = isFast() ? M('MeshLambertMaterial', { color: '#2a2018', emissive: '#ffa048', emissiveIntensity: 0.3 }) : M('MeshStandardMaterial', { color: '#14100c', roughness: 0.12, metalness: 0.0, emissive: '#ff9a48', emissiveIntensity: 0.22, envMapIntensity: 1.6 });
  window.userData.noShadow = true;
  const rune = M('MeshBasicMaterial', { color: '#ffb35a', toneMapped: false }); rune.userData.noShadow = true;
  return {
    stone: pbr('stonewall', { vertexColors: true, color: '#e8e0d4', normalScale: 1.1 }),
    plaster: pbr('plaster', { vertexColors: true, color: '#fff8ec' }),
    timber, roof: pbr('roof', { vertexColors: true, normalScale: 1.2 }),
    door: { __tint: '#9a7a60', mat: planks }, wood: { __tint: '#d8c0a0', mat: timber }, planks,
    window, iron, gold: { __tint: '#e0a848', mat: iron },
    cloth: pbr(null, { map: tex('fabric'), vertexColors: true, side: THREE.DoubleSide, roughness: 0.95 }),
    rune, rock: pbr('rock', { vertexColors: true, color: '#e0d8cc' }), runeDecal: runeDecalMat(),   // [polish] carved glowing runes
    soil: { __tint: '#c4ac90', mat: pbr('dirt', { vertexColors: true }) },
  };
}
// ---------- props (all merged into the area Batch) ----------
function barrel(B, mats, x, y, z, r, s = 1) {
  bldPost(x, z, 0.29 * s, y, y + 0.93 * s, 'wood');
  const prof = []; for (let i = 0; i <= 8; i++) { const t = i / 8; prof.push([0.3 * s * (0.86 + 0.14 * Math.sin(Math.PI * t)), t * 0.95 * s]); }
  const pm = mats.planks || mats.timber;   // [tex] boards texture: 8 boards per tile
  const g = lathe(prof, 16); const P = g.attributes.position, uv = g.attributes.uv, ofs = r() * 4;
  for (let i = 0; i < P.count; i++) uv.setXY(i, P.getY(i) * 0.75 + ofs, uv.getX(i) * 2);   // [tex] grain runs UP the staves, 16 staves around
  g.rotateY(r() * 6); g.translate(x, y, z); setColor(g, '#d0b090', 0.3); B.add(pm, g);
  const lid = cyl(0.27 * s, 0.27 * s, 0.03, 14); wuv(lid, 0.75); T(lid, [x, y + 0.93 * s, z]); setColor(lid, '#a08060'); B.add(pm, lid);
  for (const h of [0.12, 0.83]) { const hp = cyl(0.3 * s * (0.86 + 0.14 * Math.sin(Math.PI * h)) + 0.012, 0.3 * s * (0.86 + 0.14 * Math.sin(Math.PI * h)) + 0.012, 0.05 * s, 14, true); T(hp, [x, y + h * 0.95 * s, z]); B.add(mats.iron, hp, '#5a5a5e'); }
}
function crate(B, mats, x, y, z, w, rot) {
  const pm = mats.planks || mats.timber;
  const g = wuv(box(w, w, w), 0.9); T(g, [0, w / 2, 0], [0, rot, 0]); T(g, [x, y, z]); setColor(g, '#d0b088', 0.25); B.add(pm, g);   // [tex] ~14 cm boards (was 8 cm, squashed)
  // dark frame battens on the edges
  const e = 0.07, h = w / 2;
  for (const [px, py, pz, sx, sy, sz] of [[-h, h, -h, e, w, e], [h, h, -h, e, w, e], [-h, h, h, e, w, e], [h, h, h, e, w, e], [0, w - e / 2, -h, w, e, e], [0, w - e / 2, h, w, e, e], [0, e / 2, -h, w, e, e], [0, e / 2, h, w, e, e], [-h, w - e / 2, 0, e, e, w], [h, w - e / 2, 0, e, e, w]]) {
    const b = grainUV(box(sx + 0.01, sy + 0.01, sz + 0.01), 0.9); T(b, [px, py, pz], [0, 0, 0]); T(b, [0, 0, 0], [0, rot, 0]); T(b, [x, y, z]); setColor(b, '#6a5038'); B.add(mats.timber, b);
  }
  colAddCircle(x, z, w * 0.6); bldBox(x, z, w, w, rot, y, y + w, 'wood');
}
function cart(B, mats, x, y, z, rot, r) {
  const parts = [];
  const add = (g, c, m = mats.timber) => { parts.push([m, g, c]); }, pm = mats.planks || mats.timber;
  add(wuv(T(box(1.5, 0.12, 2.4), [0, 0.75, 0]), 0.9, true), '#b89a78', pm);   // [tex] bed boards run lengthwise
  for (const sx of [-1, 1]) add(wuv(T(box(0.08, 0.45, 2.4), [sx * 0.75, 1.0, 0]), 0.9), '#9a7a5a', pm);
  for (const sz of [-1, 1]) add(wuv(T(box(1.5, 0.4, 0.08), [0, 0.98, sz * 1.2]), 0.9), '#9a7a5a', pm);
  for (const sx of [-1, 1]) add(tbox(0.1, 0.1, 2.2, [sx * 0.45, 0.62, -2.0], [-0.12, 0, 0]), '#8a6a4a');
  for (const sx of [-1, 1]) add(tbox(0.07, 0.72, 0.07, [sx * 0.45, 0.2, -2.8], [0.12, 0, 0]), '#7a5a40');   // [polish] rest legs + cross bar: the shafts hung in the air and the cart balanced on one axle
  add(tbox(0.98, 0.07, 0.07, [0, 0.5, -2.9], [0, 0, 0]), '#7a5a40');
  for (const sx of [-1, 1]) {
    const wh = new THREE.TorusGeometry(0.52, 0.055, 6, 18); { const uv = wh.attributes.uv; for (let q = 0; q < uv.count; q++) uv.setXY(q, uv.getX(q) * 2.3, uv.getY(q) * 0.25); } wh.rotateY(Math.PI / 2); T(wh, [sx * 0.86, 0.55, 0.2]); add(wh, '#7a5a40');   // [tex] grain around the rim
    for (let k = 0; k < 6; k++) { const sp = tbox(0.04, 1.0, 0.05, [0, 0, 0], [k / 6 * Math.PI, 0, 0]); T(sp, [sx * 0.86, 0.55, 0.2]); add(sp, '#7a5a40'); }
    const hub = cyl(0.09, 0.09, 0.16, 8); hub.rotateZ(Math.PI / 2); T(hub, [sx * 0.86, 0.55, 0.2]); add(hub, '#4a4a4e', mats.iron);
  }
  add(tbox(0.12, 0.12, 1.7, [0, 0.55, 0.2], [0, Math.PI / 2, 0]), '#7a5a40');
  // load: a couple of sacks / barrels
  const ny = r() < 0.5;
  for (const [m, g, c] of parts) { T(g, [0, 0, 0], [0, rot, 0]); T(g, [x, y, z]); if (m === mats.iron) B.add(m, g, c); else { setColor(g, c, 0.25); B.add(m, g); } }
  if (ny) { const c = Math.cos(rot), s = Math.sin(rot); barrel(B, mats, x + 0.3 * c + 0.4 * s, y + 0.81, z - 0.3 * s + 0.4 * c, r, 0.8); }
  bldBox(x, z, 1.55, 2.45, rot, y + 0.65, y + 1.2, 'wood'); colAddBox(x, z, 1.8, 2.6, rot, 0.05); aoBox(x, z, 1.4, 2.2, rot, 0.35);
}
function fence(B, mats, ax, az, bx, bz, r) {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 2.2)), rot = Math.atan2(bx - ax, bz - az);
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = lerp(ax, bx, t), z = lerp(az, bz, t), y = heightAt(x, z);
    const p = cylUV(cyl(0.07, 0.09, 1.3, 7), 0.8, true);   /* [tex] grain up the post */ T(p, [0, 0, 0], [(r() - 0.5) * 0.1, 0, (r() - 0.5) * 0.1]); T(p, [x, y + 0.6, z]); setColor(p, '#8a7058', 0.4); B.add(mats.wood, p);
    if (i < n) for (const h of [0.45, 0.95]) {
      const x2 = lerp(ax, bx, (i + 1) / n), z2 = lerp(az, bz, (i + 1) / n), y2 = heightAt(x2, z2), seg = Math.hypot(x2 - x, z2 - z);
      if (h > 0.9) walkBar(x, z, x2, z2, 0.1, (y + y2) / 2 + h + 0.05);   // [u6] top rail of this bay: vault over it
      const rl = grainUV(box(0.06, 0.1, seg + 0.15), 0.8); T(rl, [0, 0, 0], [Math.atan2(y - y2, seg) * 0 + (r() - 0.5) * 0.04, rot, 0]); T(rl, [(x + x2) / 2, (y + y2) / 2 + h, (z + z2) / 2]); setColor(rl, '#9a8068', 0.2); B.add(mats.wood, rl);
    }
  }
  const sg = colAddSeg(ax, az, bx, bz, 0.12); sg.walk = true;   // [u6] thin fence: vault over it (top rail, per bay above)
}
function wallTorch(B, mats, x, y, z, rot, glows) {
  if (FX.on) {   // [polish] hub: wall plate + bracket + ring, torch with a live flame and embers (flame sits in the cup, clear of the wall)
    B.add(mats.iron, T(box(0.16, 0.26, 0.03), [x, y - 0.1, z - 0.165]), '#3a3a3e');
    B.add(mats.iron, T(box(0.04, 0.04, 0.2), [x, y - 0.12, z - 0.07]), '#3a3a3e');
    B.add(mats.iron, T(new THREE.TorusGeometry(0.045, 0.012, 4, 10).rotateX(Math.PI / 2), [x, y - 0.06, z + 0.015]), '#3a3a3e');
    const st = cylUV(cyl(0.032, 0.024, 0.55, 6), 1.5, true); T(st, [0, 0, 0], [0.3, 0, 0]); T(st, [x, y, z]); B.add(mats.wood, st, '#4a3020');
    B.add(mats.iron, T(cyl(0.07, 0.045, 0.12, 8, true), [x, y + 0.27, z + 0.08]), '#2a2a2e');
    B.add(mats.rune, T(new THREE.SphereGeometry(0.06, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), [x, y + 0.31, z + 0.08], [0, 0, 0], [1, 0.5, 1]));
    addFlame([x, y + 0.31, z + 0.085], 0.3, 0.09, 0.9); addEmbers([x, y + 0.45, z + 0.09], { r: 0.04, h: 1.0, n: 4, sz: 0.022, sp: 0.5 });
    glows.push({ p: [x, y + 0.45, z + 0.09], c: '#ff9a40', s: 1.25 });
    return;
  }
  B.add(mats.iron, T(box(0.06, 0.06, 0.35), [x, y - 0.1, z - 0.15]), '#3a3a3e');
  const st = cylUV(cyl(0.035, 0.025, 0.5, 6), 1.5, true); T(st, [0, 0, 0], [0.35, 0, 0]); T(st, [x, y, z]); B.add(mats.wood, st, '#4a3020');
  B.add(mats.iron, T(cyl(0.07, 0.05, 0.12, 6, true), [x, y + 0.25, z + 0.08]), '#2a2a2e');
  B.add(mats.rune, T(new THREE.ConeGeometry(0.07, 0.22, 6), [x, y + 0.38, z + 0.09]));
  glows.push({ p: [x, y + 0.45, z + 0.09], c: '#ff9a40', s: 1.6 });
}

function lathe(profile, seg = 10) { return new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(p[0], p[1])), seg); }
function lanternPost(B, mats, x, y, z, glows, yaw = 0) {
  // [polish] stone footing, tapered octagonal iron post with collars + finial, braced arm, hook, framed lantern (arm points along yaw)
  bldPost(x, z, 0.06, y, y + 3.3, 'steel');
  const parts = [], P = (m, g, c) => parts.push([m, g, c]);
  P(mats.stone, setColor(flatGeo(cylUV(cyl(0.2, 0.25, 0.4, 8), 0.5)), '#c8beb0', 0.35).translate(0, 0.1, 0));
  P(mats.iron, T(cyl(0.05, 0.07, 3.0, 6, true), [0, 1.8, 0]), '#3c3c40');
  for (const hy of [0.36, 3.22]) P(mats.iron, T(cyl(0.085, 0.085, 0.06, 6), [0, hy, 0]), '#3c3c40');
  P(mats.iron, T(new THREE.ConeGeometry(0.06, 0.24, 6), [0, 3.37, 0]), '#3c3c40');
  P(mats.iron, T(box(0.045, 0.045, 0.66), [0, 3.12, 0.33]), '#3c3c40');
  P(mats.iron, T(box(0.03, 0.03, 0.46), [0, 2.95, 0.17], [-0.78, 0, 0]), '#3c3c40');
  P(mats.iron, T(box(0.015, 0.12, 0.015), [0, 3.04, 0.6]), '#3c3c40');
  // lantern: base plate, glass, 4 corner bars, roof cap + ring
  P(mats.iron, T(cyl(0.13, 0.11, 0.04, 6), [0, 2.6, 0.6]), '#2e2e32');
  P(mats.rune, T(cyl(0.1, 0.09, 0.28, 6, true), [0, 2.76, 0.6]));
  for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + Math.PI / 4; P(mats.iron, T(box(0.022, 0.34, 0.022), [Math.cos(a) * 0.115, 2.76, 0.6 + Math.sin(a) * 0.115]), '#2e2e32'); }
  P(mats.iron, T(new THREE.ConeGeometry(0.18, 0.15, 6), [0, 2.99, 0.6]), '#2e2e32');
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (const [m, g, col] of parts) { T(g, [0, 0, 0], [0, yaw, 0]); T(g, [x, y, z]); B.add(m, g, col); }
  glows.push({ p: [x + 0.6 * s, y + 2.76, z + 0.6 * c], s: 1.35 });
}
function banners(group, list, B, mats) {
  // [polish] crossbar + cloth share the banner's facing (toward the plaza centre) and hang in front of the pole; stone footing;
  // cloth 1:2 like its texture (no stretch) and it sways from the bar down (the generic windMaterial only moves y > 0)
  const cloths = new Map();   // [final] same cloth twice = one instanced draw
  for (const [x, z, col, emb] of list) {
    const y = heightAt(x, z), yaw = Math.atan2(-x, -z), fx = Math.sin(yaw), fz = Math.cos(yaw);
    B.add(mats.stone, setColor(flatGeo(cylUV(cyl(0.22, 0.28, 0.45, 8), 0.5)), '#c8beb0', 0.35).translate(x, y + 0.1, z));
    B.add(mats.timber, T(cylUV(cyl(0.08, 0.1, 5.5, 8), 0.7, true), [x, y + 2.75, z]));
    B.add(mats.gold, T(new THREE.SphereGeometry(0.13, 10, 8), [x, y + 5.55, z]));
    B.add(mats.timber, T(tbox(1.4, 0.08, 0.08, [0, 0, 0]), [0, 0, 0], [0, yaw, 0]).translate(x + fx * 0.13, y + 5.15, z + fz * 0.13));
    for (const sx of [-1, 1]) B.add(mats.gold, T(new THREE.SphereGeometry(0.05, 8, 6), [0, 0, 0]).translate(x + fx * 0.13 + Math.cos(yaw) * sx * 0.72, y + 5.15, z + fz * 0.13 - Math.sin(yaw) * sx * 0.72));
    const key = col + emb; if (cloths.has(key)) { cloths.get(key).at.push([x + fx * 0.13, y + 5.1, z + fz * 0.13, yaw]); colAddCircle(x, z, 0.2); continue; }
    const g = new THREE.PlaneGeometry(1.2, 2.4, 4, 10); const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) { const yy = P.getY(i); if (yy < -1.0 && Math.abs(P.getX(i)) < 0.05) P.setY(i, yy + 0.32); }   // swallow-tail notch
    g.translate(0, -1.2, 0);
    const mat = M('MeshLambertMaterial', { map: bannerTexture(col, '#d9a441', emb), side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => { sh.uniforms.time = TIME; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float time;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
 float hang = clamp(-position.y / 2.4, 0.0, 1.0);
 transformed.z += (sin(time*1.7 + position.y*1.9 + position.x*1.3) * 0.07 + sin(time*3.1 + position.y*3.3) * 0.025) * hang * hang;
 transformed.x += sin(time*1.3 + position.y*1.2) * 0.03 * hang * hang;`); };
    mat.customProgramCacheKey = () => 'bannerCloth';
    mat.userData.tex = mat.map; (world._disposables ||= []).push(mat.map);
    cloths.set(key, { g, mat, at: [[x + fx * 0.13, y + 5.1, z + fz * 0.13, yaw]] });
    colAddCircle(x, z, 0.2);
  }
  for (const c of cloths.values()) group.add(instanced(c.g, c.mat, c.at.map(([x, y, z, ry]) => ({ x, y, z, ry, s: 1 }))));
}
function riftGate(group, B, mats, x, z, glows) {
  // [polish] thick voussoir ring with bevelled joints, iron straps + inner iron rim, carved glowing runes, footings
  // into the dais, flanking pillars carrying braziers; merged pad visuals (rings / columns / motes) + riser inscriptions
  const y = heightAt(x, z);
  // [u6] dais = a real flight of 4 concentric stone steps all the way round (rise 15 cm, top r 6.0, still 0.6 m
  // high, treads 35 cm): bevelled nosings, risers reaching below the cobbles (no gaps), only the visible tread rings capped (cheap; all in
  // the stone batch = no extra draw call). Every tread + pad is walkable height data (groundAt) for the step controller.
  const STEPS = 4, RISE = 0.15, RUN = 0.35, BEV = 0.035;   // outer r 7.05 = the old footprint (clear of the houses' door steps)
  for (let i = 0; i < STEPS; i++) {
    const R = 6.0 + RUN * i, ty = y + 0.6 - RISE * i, tint = ['#ffffff', '#f4efe8', '#fbf6ee', '#efe9e0'][i];
    B.add(mats.stone, setColor(T(cylUV(cyl(R, R, ty - BEV - (y - 0.25), 48, true), 0.5), [x, (ty - BEV + y - 0.25) / 2, z]), tint, 0.12));   // riser
    B.add(mats.stone, T(cylUV(cyl(R - BEV, R, BEV, 48, true), 0.5), [x, ty - BEV / 2, z]), tint);                                     // nosing bevel
    const inner = i === 0 ? 0 : 6.0 + RUN * (i - 1) - 0.05;
    const cap = i === 0 ? new THREE.CircleGeometry(R - BEV, 48) : new THREE.RingGeometry(inner, R - BEV, 48, 1);
    cap.rotateX(-Math.PI / 2); wuv(cap, 0.5); B.add(mats.stone, T(cap, [x, ty, z]), tint);                                              // tread
    walkDisc(x, z, R, ty);
  }
  aoStamp(x, z, 7.6, 0.25);
  const top = y + 0.6, gz = z - 2.2, Ri = 2.72, Ro = 3.86, D = 1.0, cy = top + 3.05, Rm = (Ri + Ro) / 2, NV = 17;
  const sector = (a0, a1) => {
    const g = 0.016, i0 = Ri + 0.035, o0 = Ro - 0.035, sh = new THREE.Shape();
    sh.moveTo(Math.cos(a0 + g) * i0, Math.sin(a0 + g) * i0); sh.lineTo(Math.cos(a0 + g) * o0, Math.sin(a0 + g) * o0);
    sh.absarc(0, 0, o0, a0 + g, a1 - g, false); sh.lineTo(Math.cos(a1 - g) * i0, Math.sin(a1 - g) * i0); sh.absarc(0, 0, i0, a1 - g, a0 + g, true);
    const eg = new THREE.ExtrudeGeometry(sh, { depth: D - 0.07, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 1, curveSegments: 2 });
    eg.translate(0, 0, -(D - 0.07) / 2); return eg;
  };
  for (let i = 0; i < NV; i++) {
    const a0 = Math.PI / 2 + (i - 0.5) / NV * Math.PI * 2, a1 = a0 + Math.PI * 2 / NV, am = (a0 + a1) / 2;
    let ymax = -1e9; for (let k = 0; k <= 4; k++) { const a = lerp(a0, a1, k / 4); ymax = Math.max(ymax, cy + Math.sin(a) * Ro, cy + Math.sin(a) * Ri); }
    if (ymax < top + 0.02) continue;   // fully inside the dais
    const g = sector(a0, a1); g.computeVertexNormals(); wuv(g, 0.5);
    setColor(g, ['#cbbfad', '#b6aa98', '#c2b6a2'][i % 3]);
    T(g, [x, cy, gz]); B.add(mats.stone, g);
    const yc = cy + Math.sin(am) * Rm;
    if (yc > top + 0.45 && i !== 0) for (const back of [false, true]) {   // one carved glyph per stone, front + back
      const q = decalQuad(1 + (i * 5) % 15, 0.5); T(q, [0, 0, 0], [0, 0, am - Math.PI / 2]); if (back) T(q, [0, 0, 0], [0, Math.PI, 0]);
      T(q, [x + Math.cos(am) * Rm, yc, gz + (back ? -1 : 1) * (D / 2 + 0.003)]); B.add(mats.runeDecal, q);
    }
  }
  // keystone (proud of the ring) with the sigil
  B.add(mats.stone, wuv(T(box(1.0, 1.4, D + 0.3), [x, cy + Rm + 0.05, gz]), 0.5), '#bcb09c');
  for (const back of [false, true]) { const q = decalQuad(0, 0.62); if (back) T(q, [0, 0, 0], [0, Math.PI, 0]); T(q, [x, cy + Rm + 0.05, gz + (back ? -1 : 1) * ((D + 0.3) / 2 + 0.003)]); B.add(mats.runeDecal, q); }
  // iron plates over four joints + an iron rim round the opening (front and back)
  for (const k of [3, 6, 11, 14]) {
    const a = Math.PI / 2 + (k - 0.5) / NV * Math.PI * 2; if (cy + Math.sin(a) * Rm < top + 0.4) continue;
    for (const f of [1, -1]) { const st = box(0.13, Ro - Ri - 0.04, 0.03); T(st, [0, 0, 0], [0, 0, a - Math.PI / 2]); T(st, [x + Math.cos(a) * Rm, cy + Math.sin(a) * Rm, gz + f * (D / 2 + 0.012)]); B.add(mats.iron, st, '#6a645c'); }   // flat iron plates over the joints
  }
  for (const s of [1, -1]) { const t = new THREE.TorusGeometry(Ri + 0.02, 0.04, 4, 32); T(t, [x, cy, gz + s * (D / 2 - 0.03)]); B.add(mats.iron, t, '#3e3c3a'); }
  // footings where the ring enters the dais
  for (const s of [-1, 1]) B.add(mats.stone, wuv(T(box(1.5, 0.45, D + 0.4), [x + s * 1.25, top + 0.2, gz]), 0.5), '#a89c8a');
  // flanking pillars (clear of the ring) with a brazier on top and a torch on the front face
  const PX = Ro + 0.9;
  for (const s of [-1, 1]) {
    const px = x + s * PX;
    B.add(mats.stone, wuv(T(box(1.65, top - y + 0.45, 1.65), [px, y + (top - y + 0.45) / 2 - 0.05, gz]), 0.5));
    B.add(mats.stone, wuv(T(box(1.2, 3.3, 1.2), [px, top + 0.4 + 1.65, gz]), 0.5));
    B.add(mats.stone, wuv(T(box(1.5, 0.3, 1.5), [px, top + 3.85, gz]), 0.5));
    colAddBox(px, gz, 1.7, 1.7, 0, 0.05); bldBox(px, gz, 1.65, 1.65, 0, y - 0.5, y + 6, 'stone');
    brazier(B, mats, px, top + 4.0, gz, glows, false);
    wallTorch(B, mats, px, top + 2.5, gz + 0.6 + 0.15, 0, glows);
  }
  colAddSeg(x - Ro, gz, x + Ro, gz, 0.6);
  // swirling portal surface
  const disc = new THREE.Mesh(new THREE.CircleGeometry(Ri - 0.01, 64), riftSurfaceMat('#ff6a1a', '#ffd27a'));
  disc.position.set(x, cy, gz); disc.renderOrder = 5; group.add(disc);
  glows.push({ p: [x, cy, gz + 0.3], c: '#ff8a3a', s: 5.5 });
  addEmbers([x, top + 0.4, gz + 0.2], { r: 2.0, h: 5.2, n: 40, sz: 0.035, sp: 0.5, col: '#ffb060' });
  // portal pads (floors 1..5) on an arc in front of the gate; every podium fully on the top step (r 6.0)
  const PR = 4.2, PAD = 1.15, pads = [], labels = [];
  for (let i = 1; i <= N_FLOORS; i++) {
    const [name, col, num] = FLOOR_INFO[i], id = 'floor' + i;
    const a = (i - (N_FLOORS + 1) / 2) * (Math.PI * 0.2);      // -72..+72 deg around the front (+z) of the dais
    const px = x + Math.sin(a) * PR, pz = z + Math.cos(a) * PR, py = top;
    const pg = latheUV(lathe([[0, 0], [PAD + 0.08, 0], [PAD + 0.08, 0.12], [PAD + 0.02, 0.2], [PAD - 0.08, 0.235], [0, 0.235]], 24), 0.5);
    setColor(pg, '#d8d0c2', 0.3); B.add(mats.stone, T(pg, [px, py - 0.01, pz]));
    pads.push({ x: px, y: py + 0.232, z: pz, r: PAD * 0.95, col, grp: i });
    walkDisc(px, pz, PAD + 0.03, py + 0.225);   // [u6] step up onto the pad
    addEmbers([px, py + 0.25, pz], { r: 0.8, h: 2.5, n: 14, sz: 0.035, sp: 0.42, col, grp: i });
    labels.push({ text: `${num} · ${name}`, col, a });
    const pi = i;
    world.portals.push({ pos: new V3(px, py, pz), radius: 1.1, target: id, label: name,   // [polish] trigger = the glowing circle on the pad
      visual: { setLocked: (locked) => { FX_ON.value[pi] = locked ? 0 : 1; setLab?.(pi - 1, locked); } } });
  }
  padVisuals(group, pads);
  const setLab = riserLabels(group, x, top + 0.004, z, 6.0, labels, { flat: [5.5, 5.86] });   // [u6] engraved in the top tread (the riser is only 15 cm now)
}
function lanternBrazier(B, mats, x, y, z) {
  B.add(mats.iron, T(cyl(0.06, 0.06, 1.8, 6), [x, y + 0.9, z]));
  B.add(mats.iron, T(cyl(0.38, 0.22, 0.35, 10, true), [x, y + 1.95, z]));
  B.add(mats.rune, T(new THREE.SphereGeometry(0.28, 10, 6), [x, y + 1.98, z], [0, 0, 0], [1, 0.45, 1]));
}
function stall(group, B, mats, s, glows) {
  // [polish] posts meet the awning (front 2.67 m, back 4.3 m), rafters + rails carry the cloth, plank back wall,
  // painted name board fixed between the back posts (no floating label), mannequins instead of sphere stacks,
  // forge chimney behind the awning, live coal fire.
  const y = heightAt(s.x, s.z);
  const face = s.x < 0 ? Math.PI / 2 : -Math.PI / 2;     // counter faces the plaza centre
  const c = Math.cos(face), sn = Math.sin(face);
  const L = (lx, lz) => [s.x + lx * c + lz * sn, s.z - lx * sn + lz * c];   // local -> world (local +z = toward plaza)
  const add = (m, g, lx, ly, lz, rot = 0) => { T(g, [0, 0, 0], [0, face + rot, 0]); const [wx, wz] = L(lx, lz); T(g, [wx, y + ly, wz]); B.add(m, g); return g; };
  const pm = mats.planks || mats.timber;
  // counter: plank body, overhanging top, plinth rail
  add(pm, setColor(grainUV(box(3.6, 1.0, 0.8), 0.75), '#ffffff', 0.25), 0, 0.5, 1.0);
  add(mats.wood, grainUV(box(3.8, 0.1, 1.0), 0.7), 0, 1.05, 1.0);
  add(mats.timber, grainUV(box(3.7, 0.12, 0.86), 0.7), 0, 0.06, 1.0);
  // awning geometry: plane tilted 0.32 rad, centre (y 3.0, z 0.4); height at local z: 3.0 - (z - 0.4) * 0.331
  const awY = (lz) => 3.0 - (lz - 0.4) * 0.3311, ZF = 1.4, ZB = -1.2, hf = awY(ZF) - 0.02;
  for (const sx of [-1.8, 1.8]) {
    add(mats.timber, grainUV(box(0.16, hf, 0.16), 0.7), sx, hf / 2, ZF);
    add(mats.timber, grainUV(box(0.16, 4.3, 0.16), 0.7), sx, 2.15, ZB);
    const Lr = Math.hypot(ZF - ZB, awY(ZB) - awY(ZF)), th = Math.atan2(awY(ZB) - awY(ZF), ZF - ZB);   // rafter under the cloth
    add(mats.timber, T(grainUV(box(0.08, 0.08, Lr), 0.7), [0, 0, 0], [th, 0, 0]), sx, (awY(ZF) + awY(ZB)) / 2 - 0.07, (ZF + ZB) / 2);
  }
  add(mats.timber, grainUV(box(3.76, 0.12, 0.12), 0.7), 0, hf - 0.06, ZF);
  add(mats.timber, grainUV(box(3.44, 0.12, 0.12), 0.7), 0, awY(ZB) - 0.08, ZB);
  const aw = new THREE.PlaneGeometry(4.2, 3.2, 8, 1); aw.rotateX(-Math.PI / 2 + 0.32);
  const c1 = new THREE.Color(s.color), c2 = new THREE.Color('#efe3cc');
  const awG = aw.toNonIndexed(); // flat-coloured stripes
  const sc = new Float32Array(awG.attributes.position.count * 3);
  for (let t = 0; t < awG.attributes.position.count; t += 3) { let mx = 0; for (let k = 0; k < 3; k++) mx += awG.attributes.position.getX(t + k); mx /= 3; const kk = Math.floor((mx + 2.1) / 0.525); const cc = (kk % 2) ? c1 : c2; for (let k = 0; k < 3; k++) sc.set([cc.r, cc.g, cc.b], (t + k) * 3); }
  awG.setAttribute('color', new THREE.BufferAttribute(sc, 3)); wuv(awG, 0.6);
  add(mats.cloth, awG, 0, 3.0, 0.4);
  // plank back wall (not for the forge: its stone hearth + chimney close the back)
  if (s.role !== 'forge') add(pm, setColor(grainUV(box(3.44, 2.4, 0.06), 0.75), '#d8c8b0', 0.3), 0, 1.2, ZB);
  // painted name board fixed between the back posts, above the awning
  add(pm, setColor(grainUV(box(3.44, 0.74, 0.08), 0.75), '#8a6a4a'), 0, 3.93, ZB);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.65), M('MeshLambertMaterial', { map: signTexture([s.name], { w: 512, h: 128, font: 'bold 50px Georgia, serif' }) }));
  const [sx0, sz0] = L(0, ZB + 0.046); sign.position.set(sx0, y + 3.93, sz0); sign.rotation.y = face; shadowHint(sign, false, true); group.add(sign);   // [final] flat on the board: no shadow of its own
  // lantern hanging from the front rail
  { const [lx, lz] = L(1.45, ZF); glows.push({ p: [lx, y + hf - 0.42, lz], s: 1.15 }); B.add(mats.rune, T(cyl(0.09, 0.08, 0.22, 8), [lx, y + hf - 0.42, lz])); B.add(mats.iron, T(new THREE.ConeGeometry(0.15, 0.13, 8), [lx, y + hf - 0.25, lz])); B.add(mats.iron, T(box(0.015, 0.14, 0.015), [lx, y + hf - 0.13, lz])); B.add(mats.iron, T(cyl(0.1, 0.1, 0.02, 8), [lx, y + hf - 0.54, lz])); }
  // collision: counter + back
  { const [cx, cz] = L(0, 1.0); colAddBox(cx, cz, 3.8, 0.9, face, 0.05); bldBox(cx, cz, 3.8, 1.0, face, y + 1.0, y + 1.1, 'wood'); bldBox(cx, cz, 3.6, 0.8, face, y, y + 1.05, 'wood'); aoBox(cx, cz, 3.8, 0.9, face, 0.35); }
  for (const sx2 of [-1.8, 1.8]) { const [px, pz] = L(sx2, ZF); colAddCircle(px, pz, 0.15); bldBox(px, pz, 0.16, 0.16, face, y, y + hf, 'wood'); const [qx, qz] = L(sx2, ZB); bldBox(qx, qz, 0.16, 0.16, face, y, y + 4.3, 'wood'); }
  { const [bx, bz] = L(0, ZB); colAddBox(bx, bz, 3.8, 0.25, face, 0.05); if (s.role !== 'forge') bldBox(bx, bz, 3.44, 0.1, face, y, y + 2.4, 'wood'); }
  // props per shop
  if (s.role === 'forge') {
    add(mats.stone, wuv(box(1.6, 1.0, 1.2), 0.5), 1.0, 0.5, -0.5);
    add(mats.rune, box(1.2, 0.08, 0.8), 1.0, 1.02, -0.5);
    add(mats.stone, wuv(box(1.3, 1.4, 0.42), 0.5), 1.0, 1.7, -1.2);            // hood over the back of the hearth
    add(mats.stone, wuv(box(1.0, 5.2, 0.8), 0.5), 1.0, 2.6, -1.78);             // chimney behind the awning line
    add(mats.stone, wuv(box(1.16, 0.14, 0.96), 0.5), 1.0, 5.25, -1.78);
    const [fx, fz] = L(1.0, -0.5); glows.push({ p: [fx, y + 1.25, fz], c: '#ff6a1a', s: 2.2 });
    for (let k = 0; k < 4; k++) { const [qx, qz] = L(0.55 + k * 0.3, -0.45 + (k % 2) * 0.2); addFlame([qx, y + 1.06, qz], 0.22 + (k % 2) * 0.08, 0.1, 0.8); }
    addEmbers([fx, y + 1.15, fz], { r: 0.4, h: 1.6, n: 12, sz: 0.03, sp: 0.6 });
    const anv = [box(0.7, 0.22, 0.28), box(0.3, 0.3, 0.2), box(0.5, 0.12, 0.36)];
    add(mats.iron, anv[0], -0.7, 0.95, 0.2); add(mats.iron, anv[1], -0.7, 0.7, 0.2); add(mats.iron, anv[2], -0.7, 0.5, 0.2);
    add(mats.wood, cylUV(cyl(0.3, 0.34, 0.45, 12), 0.7, true), -0.7, 0.22, 0.2);
    const fl = new THREE.PointLight('#ff7a2a', 5, 9, 2); fl.position.set(fx, y + 1.6, fz); group.add(fl);
    animated.push({ update() { fl.intensity = 4.4 + Math.sin(TIME.value * 13) * 0.5 + Math.sin(TIME.value * 7.3) * 0.7; } });
  } else if (s.role === 'weaponShop' || s.role === 'beginnerShop') {
    // weapon rack against the back wall with real weapons from the shop list (merged into batches)
    for (const ry of [1.7, 0.5]) add(mats.timber, grainUV(box(2.4, 0.12, 0.12), 0.7), 0, ry, -1.1);
    for (const sx2 of [-1.25, 1.25]) add(mats.timber, grainUV(box(0.1, 1.5, 0.1), 0.7), sx2, 0.95, -1.1);
    const ids = (G?.data?.SHOPS?.[s.role === 'weaponShop' ? 'weapons' : 'beginner'] || []).filter(id => G.data.ITEMS[id]?.kind === 'weapon').slice(0, 5);
    const defs = ids.length ? ids.map(id => G.data.ITEMS[id]) : ['sword', 'axe', 'greatsword', 'dagger'].map((t, i) => ({ id: 'rack' + i, type: t, rarity: s.role === 'weaponShop' ? 'rare' : 'common' }));
    const rack = [], farParts = [];   // [final] seen from further than 5 m the whole rack is one merged mesh (was ~20 draw calls per shop)
    defs.forEach((d, i) => {
      const w = buildWeapon(d); const lx = -0.95 + i * (1.9 / Math.max(1, defs.length - 1));
      const wl = L(lx, -0.98); w.group.position.set(wl[0], y + (d.type === 'spear' ? 0.25 : d.type === 'dagger' ? 1.0 : 0.62), wl[1]);
      w.group.rotation.set(0, face + 0.15, 0); w.group.scale.setScalar(d.type === 'spear' ? 0.9 : 1);
      { const lo = new THREE.Box3().setFromObject(w.group).min.y - y - 0.01; if (lo < 0) w.group.position.y -= lo; }   // [polish] long shafts stand on the floor (they were stuck half a metre into it)
      group.add(w.group); w.group.updateMatrixWorld(true);
      w.group.traverse(o => { if (o.isMesh) { o.matrixAutoUpdate = false; } });
      world._disposables.push(w);
      rack.push(w.group); for (const q of weaponLodParts(w, 1)) farParts.push({ geo: q.geo.applyMatrix4(w.group.matrixWorld), color: q.color });
    });
    if (farParts.length) {
      const fm = new THREE.Mesh(mergeParts(farParts, { colors: true }), M('MeshStandardMaterial', { vertexColors: true, roughness: 0.42, metalness: 0.55 })); farParts.forEach(q => q.geo.dispose());
      shadowHint(fm, false, true); group.add(fm);
      const [rx, rz] = L(0, -0.98); for (const q of rack) q.visible = false;
      animated.push({ update(dt, cam) { const near = (cam.x - rx) ** 2 + (cam.z - rz) ** 2 < 25; if (fm.visible === near) { fm.visible = !near; for (const q of rack) q.visible = near; } } });
    }
    if (s.role === 'beginnerShop') { add(pm, wuv(box(0.7, 0.7, 0.7), 0.9), -2.4, 0.35, 0.5, 0.3); const [bx, bz] = L(-2.35, -0.5); barrel(B, mats, bx, heightAt(bx, bz), bz, rng(5)); }
  } else if (s.role === 'armorShop') {
    // two mannequins (cross foot, post, cuirass, pauldrons, helm, tabard) + shields hung on the back wall
    for (const lx of [-1.0, 0.8]) {
      for (const r2 of [0, Math.PI / 2]) add(mats.timber, grainUV(box(0.55, 0.06, 0.08), 0.7), lx, 0.03, -0.55, r2);
      add(mats.timber, grainUV(box(0.07, 1.2, 0.07), 0.7), lx, 0.6, -0.55);
      add(mats.iron, lathe([[0.0, 0], [0.21, 0], [0.25, 0.14], [0.28, 0.38], [0.26, 0.52], [0.15, 0.6], [0.07, 0.63], [0, 0.63]], 10).scale(1, 1, 0.68), lx, 1.12, -0.55);
      for (const sx2 of [-1, 1]) add(mats.iron, new THREE.SphereGeometry(0.13, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.15, 0.7, 1), lx + sx2 * 0.27, 1.64, -0.55, sx2 * 0.0);
      add(mats.timber, grainUV(box(0.06, 0.12, 0.06), 0.7), lx, 1.79, -0.55);
      add(mats.iron, new THREE.SphereGeometry(0.135, 10, 6).scale(1, 1.15, 1.08), lx, 1.98, -0.55);
      add(mats.cloth, setColor(cyl(0.26, 0.32, 0.5, 12, true), '#1f3f6a'), lx, 0.95, -0.55);
    }
    for (const lx of [-1.4, 0, 1.4]) { const sh = cyl(0.42, 0.42, 0.06, 16); sh.rotateX(Math.PI / 2); add(mats.planks || mats.wood, setColor(wuv(sh, 0.9), lx === 0 ? '#c8a060' : '#7a2a24'), lx, 2.0, ZB + 0.06); add(mats.gold, new THREE.SphereGeometry(0.1, 8, 6), lx, 2.0, ZB + 0.1); }
  }
  // NPC behind the counter (no floating name label: the painted board names the shop)
  const npc = buildNPC(s.role);
  const [nx, nz] = L(0, 0.15); npc.root.position.set(nx, y, nz); npc.root.rotation.y = face; group.add(npc.root);
  const [ix, iz] = L(0, 2.3);
  world.npcs.push({ id: s.role, role: s.role, name: s.npc, shop: s.name, pos: new V3(nx, y + 1.6, nz), obj: npc.root, interactPos: new V3(ix, y, iz), model: npc });
}

// [play] the Challenge Board: a roofed notice board beside the plaza, facing the arrival point. quests.js paints its face (today's quests) and opens the pages.
function challengeBoard(group, B, mats, glows) {
  const X = 3.7, Z = 2.5, yaw = Math.atan2(-X, 9 - Z), y = heightAt(X, Z), c = Math.cos(yaw), sn = Math.sin(yaw), pm = mats.planks || mats.timber;
  const L = (lx, lz) => [X + lx * c + lz * sn, Z - lx * sn + lz * c];
  const add = (m, g, lx, ly, lz, col, ao = 0) => { if (col) setColor(g, col, ao); T(g, [0, 0, 0], [0, yaw, 0]); const [wx, wz] = L(lx, lz); T(g, [wx, y + ly, wz]); B.add(m, g); };
  for (const s of [-1, 1]) {
    add(mats.timber, grainUV(box(0.17, 2.95, 0.17), 0.7), s * 1.32, 1.47, 0, '#b89878', 0.2);
    add(mats.stone, wuv(box(0.46, 0.34, 0.46), 0.6), s * 1.32, 0.12, 0, '#cfc4b2', 0.3);
    add(mats.timber, T(grainUV(box(0.09, 0.62, 0.09), 0.7), [0, 0, 0], [0, 0, s * 0.78]), s * 1.1, 2.62, 0, '#a08060');
    const [px, pz] = L(s * 1.32, 0); bldBox(px, pz, 0.17, 0.17, yaw, y, y + 2.95, 'wood');
  }
  add(pm, wuv(box(2.5, 1.56, 0.07), 0.75), 0, 1.62, -0.02, '#a88868', 0.15);
  for (const [w, h, lx, ly] of [[2.62, 0.11, 0, 2.43], [2.62, 0.13, 0, 0.82], [0.1, 1.6, -1.22, 1.62], [0.1, 1.6, 1.22, 1.62]]) add(mats.timber, grainUV(box(w, h, 0.13), 0.7), lx, ly, 0, '#7a5a40');
  // little gable roof, front and back slope, ridge
  for (const s of [-1, 1]) { const g = wuv(box(3.2, 0.07, 0.62), 0.6); T(g, [0, 0, 0], [s * 0.62, 0, 0]); add(mats.roof, g, 0, 3.08, s * 0.22); }
  add(mats.timber, grainUV(box(3.3, 0.1, 0.1), 0.7), 0, 3.29, 0, '#7a5a40');
  add(mats.timber, grainUV(box(2.9, 0.12, 0.14), 0.7), 0, 2.86, 0, '#8a6a4a');
  // crest: crossed swords over the middle
  for (const s of [-1, 1]) { const g = box(0.045, 0.72, 0.014); g.translate(0, 0.08, 0); T(g, [0, 0, 0], [0, 0, s * 0.86]); add(mats.iron, g, 0, 2.62, 0.1, '#d8dce4'); const h = box(0.17, 0.035, 0.03); h.translate(0, -0.24, 0); T(h, [0, 0, 0], [0, 0, s * 0.86]); add(mats.iron, h, 0, 2.62, 0.1, '#e0a848'); }
  // two lanterns on short arms
  for (const s of [-1, 1]) { add(mats.iron, box(0.03, 0.03, 0.34), s * 1.32, 2.46, 0.2); add(mats.iron, new THREE.ConeGeometry(0.11, 0.1, 8), s * 1.32, 2.37, 0.34); add(mats.rune, cyl(0.065, 0.055, 0.17, 8), s * 1.32, 2.24, 0.34); const [gx, gz] = L(s * 1.32, 0.36); glows.push({ p: [gx, y + 2.24, gz], s: 0.95 }); }
  { const [ax, az] = L(-1.32, 0), [bx, bz] = L(1.32, 0); colAddSeg(ax, az, bx, bz, 0.22); bldBox(X, Z, 2.6, 0.12, yaw, y + 0.76, y + 2.5, 'wood'); aoStamp(ax, az, 0.6, 0.5); aoStamp(bx, bz, 0.6, 0.5); aoStamp(X, Z, 1.2, 0.3); }
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 640; const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.32, 1.45), M('MeshLambertMaterial', { map })); const [fx, fz] = L(0, 0.035); face.position.set(fx, y + 1.62, fz); face.rotation.y = yaw; shadowHint(face, false, true); face.name = 'challengeBoard'; group.add(face);
  const [ix, iz] = L(0, 1.25), n = { id: 'board', role: 'board', name: 'The Challenge Board', pos: new V3(X, y, Z), obj: face, interactPos: new V3(ix, y, iz), model: null, canvas: cv, tex: map, face, interact() { G.quests?.openBoard?.(n); } };
  world.challengeBoard = n; world.npcs.push(n);
}
// [play] the trophy shelf by the forge: three rows of five places; quests.js puts a trophy on each one you have earned
function trophyShelf(group, B, mats, glows) {
  const X = 10.6, Z = 9.1, yaw = -Math.PI / 2, y = heightAt(X, Z), c = Math.cos(yaw), sn = Math.sin(yaw), pm = mats.planks || mats.timber, spots = [];
  const L = (lx, lz) => [X + lx * c + lz * sn, Z - lx * sn + lz * c];
  const add = (m, g, lx, ly, lz, col, ao = 0) => { if (col) setColor(g, col, ao); T(g, [0, 0, 0], [0, yaw, 0]); const [wx, wz] = L(lx, lz); T(g, [wx, y + ly, wz]); B.add(m, g); };
  add(mats.stone, wuv(box(3.9, 0.3, 0.9), 0.5), 0, 0.12, 0, '#d2c8b8', 0.3);
  add(pm, wuv(box(3.6, 2.35, 0.07), 0.75), 0, 1.4, -0.27, '#8a6a52', 0.25);
  for (const s of [-1, 1]) add(mats.timber, grainUV(box(0.14, 2.6, 0.62), 0.7), s * 1.8, 1.5, 0, '#a08060', 0.2);
  [0.62, 1.32, 2.02].forEach((h, r) => {
    add(mats.timber, grainUV(box(3.5, 0.08, 0.54), 0.7), 0, h, 0, '#b89878'); add(mats.iron, box(3.5, 0.03, 0.02), 0, h, 0.28, '#e0a848');
    for (let i = 0; i < 5; i++) { const lx = -1.36 + i * 0.68, [wx, wz] = L(lx, 0.02); add(mats.stone, cylUV(cyl(0.14, 0.16, 0.05, 12), 0.6), lx, h + 0.065, 0.02, '#9a9088'); spots.push({ row: 2 - r, col: i, pos: new V3(wx, y + h + 0.09, wz), yaw }); }
  });
  for (const s of [-1, 1]) { const g = wuv(box(4.2, 0.07, 0.6), 0.6); T(g, [0, 0, 0], [s * 0.5, 0, 0]); add(mats.roof, g, 0, 3.0, s * 0.24); }
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.26), M('MeshLambertMaterial', { map: signTexture(['Trophies'], { w: 512, h: 72, font: 'bold 46px Georgia, serif' }) })); { const [wx, wz] = L(0, 0.33); sign.position.set(wx, y + 2.76, wz); sign.rotation.y = yaw; shadowHint(sign, false, true); group.add(sign); }
  add(mats.timber, grainUV(box(3.7, 0.34, 0.08), 0.7), 0, 2.76, 0.27, '#7a5a40');
  for (const s of [-1, 1]) { const [gx, gz] = L(s * 1.62, 0.42); add(mats.rune, cyl(0.055, 0.05, 0.14, 8), s * 1.62, 2.5, 0.38); add(mats.iron, new THREE.ConeGeometry(0.09, 0.08, 8), s * 1.62, 2.6, 0.38); glows.push({ p: [gx, y + 2.5, gz], s: 0.9 }); }
  colAddBox(X, Z, 3.9, 0.9, yaw, 0.05); bldBox(X, Z, 3.75, 0.62, yaw, y, y + 2.9, 'wood'); aoBox(X, Z, 3.9, 0.95, yaw, 0.4);
  world.trophies = { spots, pos: new V3(X, y, Z), yaw };
}

// =====================================================================================================
// [polish] Helper 1 — hub architecture & props: carved rune decals, flames + embers (ONE draw call each for the
// whole hub), Barter Stone, Rift Gate ring + merged pad visuals, braziers. Static parts go into the area Batch.
// =====================================================================================================
const FX = { on: false, flames: [], embers: [] };
function fxReset(on) { FX.on = on; FX.flames = []; FX.embers = []; }
function addFlame(p, h = 0.3, w = 0.16, k = 1) { FX.flames.push({ p, h, w, k }); }
function addEmbers(p, o = {}) { FX.embers.push({ p, r: o.r ?? 0.08, h: o.h ?? 1.2, n: o.n ?? 6, col: o.col || '#ffa040', sz: o.sz ?? 0.03, sp: o.sp ?? 0.45, grp: o.grp ?? 0 }); }
const FX_ON = { value: [1, 1, 1, 1, 1, 1, 1, 1] };   // per-group on/off (0 = fires, 1..5 = Rift Gate pads)
// camera-facing (around Y) procedural flame tongues, additive, flicker in the shader
function flameMesh(list) {
  const n = list.length, pos = new Float32Array(n * 12), crn = new Float32Array(n * 8), sd = new Float32Array(n * 8), idx = [], r = rng(99);
  const C = [[-1, 0], [1, 0], [1, 1], [-1, 1]];
  list.forEach((f, i) => {
    const s = r() * 100;
    for (let k = 0; k < 4; k++) { const j = i * 4 + k; pos.set(f.p, j * 3); crn[j * 2] = C[k][0] * f.w; crn[j * 2 + 1] = C[k][1] * f.h; sd[j * 2] = s; sd[j * 2 + 1] = f.k; }
    const b = i * 4; idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('crn', new THREE.BufferAttribute(crn, 2)); g.setAttribute('sd', new THREE.BufferAttribute(sd, 2)); g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({ uniforms: { time: TIME }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `attribute vec2 crn; attribute vec2 sd; uniform float time; varying vec2 vUv; varying float vS, vK;
void main(){ vec4 b = modelMatrix*vec4(position,1.0); vec3 tc = cameraPosition - b.xyz; vec3 rt = normalize(vec3(tc.z, 0.0, -tc.x) + vec3(1e-4, 0.0, 0.0));
 float fl = 1.0 + 0.12*sin(time*11.0 + sd.x) + 0.07*sin(time*23.0 + sd.x*1.7);
 vec3 p = b.xyz + rt*crn.x + vec3(0.0, crn.y*fl, 0.0);
 vUv = vec2(crn.x > 0.0 ? 1.0 : 0.0, crn.y > 0.0 ? 1.0 : 0.0); vS = sd.x; vK = sd.y;
 gl_Position = projectionMatrix*viewMatrix*vec4(p,1.0); }`,
    fragmentShader: `uniform float time; varying vec2 vUv; varying float vS, vK;
void main(){ float y = vUv.y; float x = vUv.x*2.0-1.0;
 x += sin(y*7.0 - time*8.0 + vS)*0.14*y + sin(y*13.0 - time*13.0 + vS*2.3)*0.05*y;
 float wd = mix(0.8, 0.02, pow(y, 0.75)) * (0.92 + 0.08*sin(time*17.0 + vS));
 float body = smoothstep(wd, wd*0.3, abs(x)) * smoothstep(0.0, 0.14, y);
 float core = smoothstep(wd*0.6, 0.0, abs(x)) * (1.0 - smoothstep(0.1, 0.5, y));
 vec3 c = mix(vec3(0.9,0.22,0.03), vec3(1.0,0.58,0.16), body) + vec3(1.0,0.82,0.5)*core*0.7;
 float a = body * (1.0 - y*0.4) * (0.88 + 0.12*sin(time*29.0 + vS*3.1));
 gl_FragColor = vec4(c * a * vK * 0.85, 1.0); }` });
  areaMats.push(mat);
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 12; shadowHint(m, false, false); return m;
}
// rising embers / motes for every fire + the pad columns (GPU-animated, one Points draw)
function emberPoints(list) {
  let n = 0; for (const e of list) n += e.n;
  const pos = new Float32Array(n * 3), prm = new Float32Array(n * 4), col = new Float32Array(n * 3), sz = new Float32Array(n * 2), r = rng(7);
  let j = 0; const c = new THREE.Color();
  for (const e of list) { c.set(e.col); for (let k = 0; k < e.n; k++, j++) { pos.set(e.p, j * 3); prm.set([r(), e.r, e.h, e.sp], j * 4); col.set([c.r, c.g, c.b], j * 3); sz[j * 2] = e.sz * (0.7 + r() * 0.6); sz[j * 2 + 1] = e.grp; } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('prm', new THREE.BufferAttribute(prm, 4)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('sz', new THREE.BufferAttribute(sz, 2));
  const mat = new THREE.ShaderMaterial({ uniforms: { time: TIME, on: FX_ON }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec4 prm; attribute vec3 color; attribute vec2 sz; uniform float time; uniform float on[8]; varying vec3 vC; varying float vA;
float h1(float x){ return fract(sin(x*127.1)*43758.5453); }
void main(){ float u = time*prm.w/prm.z + prm.x*7.0; float t = fract(u); float cy = floor(u) + prm.x*31.0;
 float a = h1(cy)*6.2831, rr = prm.y*sqrt(h1(cy+3.7));
 vec3 p = position + vec3(cos(a)*rr, t*prm.z, sin(a)*rr) + vec3(sin(time*1.3 + cy), 0.0, cos(time*1.1 + cy*1.7))*0.12*t;
 vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
 float o = on[int(sz.y + 0.5)];
 vA = smoothstep(0.0, 0.08, t) * (1.0 - t) * o; vC = color;
 gl_PointSize = o * sz.x * (1.0 - 0.45*t) * 700.0 / max(0.3, -mv.z); }`,
    fragmentShader: `varying vec3 vC; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.05, d) * vA; if (a < 0.01) discard; gl_FragColor = vec4(vC * a * 1.2, 1.0); }` });
  areaMats.push(mat);
  const p = new THREE.Points(g, mat); p.frustumCulled = false; p.renderOrder = 12; shadowHint(p, false, false); return p;
}
function buildFX(group) {
  if (FX.flames.length) group.add(flameMesh(FX.flames));
  if (FX.embers.length) group.add(emberPoints(FX.embers));
  fxReset(false);
}
// --- carved rune atlas (4 x 4 original glyphs, cell 0 = trade sigil): albedo (alpha-cut channel), normal (bevelled
// groove from a height field), emissive (glowing core). Built once on a canvas, cached for the session.
let _runeAtlas = null;
function runeAtlas() {
  if (_runeAtlas) return _runeAtlas;
  const S = 512, C = 128, r = rng(4242), glyphs = [];
  for (let gi = 0; gi < 16; gi++) {
    const st = [];
    if (gi === 0) {   // sigil: ring + crossed staves + two hooks (the "bargain" mark)
      const ring = []; for (let k = 0; k <= 24; k++) { const a = k / 24 * Math.PI * 2; ring.push([0.5 + Math.cos(a) * 0.33, 0.5 + Math.sin(a) * 0.33]); } st.push(ring);
      st.push([[0.5, 0.1], [0.5, 0.9]]); st.push([[0.26, 0.3], [0.74, 0.7]]); st.push([[0.74, 0.3], [0.26, 0.7]]);
      st.push([[0.5, 0.1], [0.38, 0.2]]); st.push([[0.5, 0.9], [0.62, 0.8]]);
    } else {
      const x0 = 0.5 + (r() < 0.3 ? (r() - 0.5) * 0.2 : 0); st.push([[x0, 0.12], [x0, 0.88]]);   // stave
      const nb = 2 + Math.floor(r() * 2);
      for (let b = 0; b < nb; b++) {
        const y = 0.18 + r() * 0.55, dir = r() < 0.5 ? -1 : 1, kind = r();
        if (kind < 0.4) st.push([[x0, y], [x0 + dir * 0.3, y + 0.2]]);
        else if (kind < 0.7) st.push([[x0, y], [x0 + dir * 0.3, y + 0.14], [x0, y + 0.28]]);
        else st.push([[x0 - 0.28, y], [x0 + 0.28, y + 0.22]]);
      }
      if (r() < 0.3) st.push([[x0 - 0.22, 0.88], [x0 + 0.22, 0.88]]);
    }
    glyphs.push(st);
  }
  const layer = (lw, blur) => {
    const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, S, S); if (blur) g.filter = `blur(${blur}px)`;
    g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = lw; g.strokeStyle = '#fff';
    glyphs.forEach((st, gi) => { const ox = (gi % 4) * C, oy = Math.floor(gi / 4) * C;
      for (const s of st) { g.beginPath(); s.forEach(([u, v], k) => k ? g.lineTo(ox + u * C, oy + v * C) : g.moveTo(ox + u * C, oy + v * C)); g.stroke(); } });
    return g.getImageData(0, 0, S, S).data;
  };
  const outer = layer(17, 2), inner = layer(7, 1), glow = layer(10, 3);
  const H = new Float32Array(S * S); for (let i = 0; i < S * S; i++) H[i] = -(0.65 * outer[i * 4] + 0.35 * inner[i * 4]) / 255;
  const mk = (fill, srgb) => canvasTexture(S, S, (g) => { const im = g.createImageData(S, S); fill(im.data); g.putImageData(im, 0, 0); }, srgb);
  const albedo = mk((d) => { for (let i = 0; i < S * S; i++) { const o = outer[i * 4] / 255, n = inner[i * 4] / 255, k = 1 - n;
    d[i * 4] = 40 + 62 * k; d[i * 4 + 1] = 34 + 56 * k; d[i * 4 + 2] = 30 + 48 * k; d[i * 4 + 3] = o > 0.3 ? 255 : 0; } }, true);
  const normal = mk((d) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, xl = Math.max(0, x - 1), xr = Math.min(S - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(S - 1, y + 1);
    const du = (H[y * S + xr] - H[y * S + xl]) * 3.0, dv = (H[yu * S + x] - H[yd * S + x]) * 3.0, L = Math.hypot(du, dv, 1);
    d[i * 4] = (-du / L * 0.5 + 0.5) * 255; d[i * 4 + 1] = (-dv / L * 0.5 + 0.5) * 255; d[i * 4 + 2] = (1 / L * 0.5 + 0.5) * 255; d[i * 4 + 3] = 255; } }, false);
  const emissive = mk((d) => { for (let i = 0; i < S * S; i++) { const n = inner[i * 4] / 255, gl = glow[i * 4] / 255;
    d[i * 4] = Math.min(255, 255 * (n * 1.0 + gl * 0.55)); d[i * 4 + 1] = Math.min(255, 255 * (n * 0.72 + gl * 0.25)); d[i * 4 + 2] = Math.min(255, 255 * (n * 0.4 + gl * 0.05)); d[i * 4 + 3] = 255; } }, true);
  for (const t of [albedo, normal, emissive]) { t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; }
  _runeAtlas = { albedo, normal, emissive };
  return _runeAtlas;
}
function runeDecalMat() {
  const A = runeAtlas();
  const p = { map: A.albedo, emissiveMap: A.emissive, emissive: '#ffffff', emissiveIntensity: 1.15, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const m = isFast() ? M('MeshLambertMaterial', p) : M('MeshStandardMaterial', { ...p, normalMap: A.normal, normalScale: new THREE.Vector2(1.4, 1.4), roughness: 0.9, metalness: 0 });
  m.userData.noShadow = true; return m;
}
// one glyph quad (faces +z, upright = +y) mapped to atlas cell 0..15
function decalQuad(cell, size) {
  const g = new THREE.PlaneGeometry(size, size), uv = g.attributes.uv, u0 = (cell % 4) / 4, v0 = 1 - (Math.floor(cell / 4) + 1) / 4;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * 0.25, v0 + uv.getY(i) * 0.25);
  return g;
}
const flatGeo = (g) => { const o = g.toNonIndexed(); o.computeVertexNormals(); g.dispose(); return o; };
// --- Barter Stone: dressed monolith on a two-tier octagonal plinth; two columns of carved glowing runes + sigil on both faces
function barterStone(B, mats, glows) {
  const w = 1.15, h = 2.4, d = 0.74, ROT = 0.4, Y0 = 0.56, n = makeNoise(41);
  const kx = (t) => 1 - 0.16 * t, kz = (t) => 1 - 0.1 * t;
  const g = new THREE.BoxGeometry(w, h, d, 6, 14, 4); g.translate(0, h / 2, 0);
  const P = g.attributes.position, cr = 0.075;
  for (let i = 0; i < P.count; i++) {
    let x = P.getX(i), y = P.getY(i), z = P.getZ(i); const t = y / h;
    const ex = Math.abs(x) - (w / 2 - cr), ez = Math.abs(z) - (d / 2 - cr);
    if (ex > 0 && ez > 0) { x -= Math.sign(x) * ex * 0.5; z -= Math.sign(z) * ez * 0.5; }   // chamfered arrises
    const fx = Math.pow(Math.abs(x) / (w / 2), 4), fz = Math.pow(Math.abs(z) / (d / 2), 4);
    x += Math.sign(x) * fx * (n(y * 1.7, z * 2.3 + 5) * 0.045 + n(y * 6, z * 6) * 0.012);   // hewn sides
    z += Math.sign(z) * fz * n(x * 1.3 + 2, y * 1.1) * 0.01;                                  // dressed faces stay flat
    if (y > h - 0.001) { y -= 0.04 + 0.16 * Math.max(0, n(x * 2.6 + 1, z * 3.1)); x *= 0.94; z *= 0.92; }   // broken crown
    if (y < 0.001) { x *= 1.03; z *= 1.03; }
    P.setXYZ(i, x * kx(t), y, z * kz(t));
  }
  g.computeVertexNormals(); wuv(g, 0.42);
  { const col = new Float32Array(P.count * 3); for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      const k = lerp(0.48, 1, smooth(0, 0.7, y)) * (0.9 + 0.12 * n(x * 3 + 1, y * 2.2 + z)) * (y > h - 0.3 ? 0.9 : 1); col[i * 3] = k; col[i * 3 + 1] = k * 0.97; col[i * 3 + 2] = k * 0.93; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  T(g, [0, 0, 0], [0, ROT, 0]); T(g, [0, Y0, 0]); B.add(mats.rock, g);
  // carved runes (two columns where the old orange bars were) + the trade sigil, on the front and the back face
  const dec = (cell, lx, ly, size, back) => {
    const t = ly / h, q = decalQuad(cell, size), zf = (d / 2) * kz(t) + 0.003;
    if (back) T(q, [0, 0, 0], [0, Math.PI, 0]);
    T(q, [0, 0, 0], [back ? 0.0154 : -0.0154, 0, 0]);
    T(q, [lx * kx(t) * (back ? -1 : 1), ly, back ? -zf : zf]);
    T(q, [0, 0, 0], [0, ROT, 0]); T(q, [0, Y0, 0]); B.add(mats.runeDecal, q);
  };
  for (const back of [false, true]) {
    for (const side of [-1, 1]) for (let k = 0; k < 5; k++) dec(1 + ((k * 4 + (side > 0 ? 3 : 0) + (back ? 7 : 0)) % 15), side * 0.25, 0.62 + k * 0.255, 0.21, back);
    dec(0, 0, 1.98, 0.36, back);
  }
  const cs = Math.cos(ROT), sn = Math.sin(ROT);
  for (const s of [-1, 1]) { const lx = s * 0.25, lz = 0.42; glows.push({ p: [lx * cs + lz * sn, Y0 + 1.2, -lx * sn + lz * cs], c: '#ff8a3a', s: 0.9 }); addEmbers([lx * cs + lz * sn, Y0 + 0.7, -lx * sn + lz * cs], { r: 0.06, h: 1.9, n: 4, sz: 0.022, sp: 0.22, col: '#ff9a4a' }); }
  // plinth: two octagonal tiers of dressed blocks, darker (baked AO) at the foot
  const t1 = flatGeo(cylUV(cyl(1.42, 1.52, 0.42, 8), 0.5)); setColor(t1, '#d2c8b8', 0.4); B.add(mats.stone, T(t1, [0, 0.11, 0], [0, ROT + Math.PI / 8, 0]));
  const t2 = flatGeo(cylUV(cyl(0.98, 1.06, 0.3, 8), 0.5)); setColor(t2, '#c8bead', 0.3); B.add(mats.stone, T(t2, [0, 0.47, 0], [0, ROT, 0]));
  aoStamp(0, 0, 2.0, 0.45);
}
// --- Rift Gate surface: spiral vortex with a deep core and a hot rim (hub only)
function riftSurfaceMat(c1, c2) {
  const m = new THREE.ShaderMaterial({ uniforms: { time: TIME, a: { value: new THREE.Color(c1) }, b: { value: new THREE.Color(c2) } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform float time; uniform vec3 a, b; varying vec2 vUv;
void main(){ vec2 p = vUv*2.0-1.0; float r = length(p); if (r > 1.0) discard; float ang = atan(p.y, p.x);
  float tw = ang + r*4.2 - time*0.7; float s = sin(tw*5.0 + sin(r*9.0 - time*1.3)*0.8)*0.5+0.5; float s2 = sin(ang*9.0 - r*20.0 + time*2.4)*0.5+0.5;
  float s3 = sin(tw*2.0 - r*3.0 + time*0.5)*0.5+0.5;
  float arms = smoothstep(0.25, 1.0, s) * (0.6 + 0.4*s3);
  vec3 c = mix(a*0.3, a*0.92, 0.18 + arms*0.6 + s2*0.14) * (0.55 + 0.45*r) + b*pow(r, 6.0)*0.8 + b*smoothstep(0.3, 0.0, r)*0.18;
  c *= 0.86 + 0.14*sin(time*1.7 + r*6.0);
  gl_FragColor = vec4(c, smoothstep(1.0, 0.9, r) * (0.93 + 0.07*arms)); }` });   // nearly opaque: a vortex, not a window
  areaMats.push(m); return m;
}
// --- merged Rift Gate pad visuals: 5 spinning rune rings (1 draw) + 5 soft light columns (1 draw); per-pad lock via FX_ON
function padVisuals(group, pads) {
  const ringG = [], colG = [];
  pads.forEach((p, i) => {
    const c = new THREE.Color(p.col);
    const rg = new THREE.CircleGeometry(p.r, 40).rotateX(-Math.PI / 2); rg.translate(p.x, p.y, p.z);
    const cg = new THREE.CylinderGeometry(p.r * 0.84, p.r * 0.9, 1.5, 24, 1, true); cg.translate(p.x, p.y + 0.75, p.z);   // [final] lower + dimmer: five tall columns washed the gate pillars rainbow
    for (const gg of [rg, cg]) { const k = gg.attributes.position.count; const cc = new Float32Array(k * 3), id = new Float32Array(k), ce = new Float32Array(k * 3);
      for (let q = 0; q < k; q++) { cc.set([c.r, c.g, c.b], q * 3); id[q] = p.grp; ce.set([p.x, p.y, p.z], q * 3); }
      gg.setAttribute('color', new THREE.BufferAttribute(cc, 3)); gg.setAttribute('aId', new THREE.BufferAttribute(id, 1)); gg.setAttribute('aC', new THREE.BufferAttribute(ce, 3)); }
    ringG.push({ geo: rg }); colG.push({ geo: cg });
  });
  const merge = (list) => { const g = mergeParts(list, { colors: false }); return g; };
  const keep = (g, src) => { for (const nm of ['color', 'aId', 'aC']) { const arr = []; src.forEach(s => arr.push(...s.geo.attributes[nm].array)); g.setAttribute(nm, new THREE.BufferAttribute(new Float32Array(arr), nm === 'aId' ? 1 : 3)); } return g; };
  const rgM = keep(merge(ringG), ringG), cgM = keep(merge(colG), colG);
  const ringMat = new THREE.ShaderMaterial({ uniforms: { time: TIME, on: FX_ON, map: { value: runeCircleTexture() } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 color; attribute float aId; attribute vec3 aC; uniform float time; uniform float on[8]; varying vec2 vUv; varying vec3 vCol; varying float vOn;
void main(){ vUv = uv; vCol = color; vOn = on[int(aId + 0.5)]; vec3 p = position - aC; float an = time*0.25 + aId; float c = cos(an), s = sin(an);
 p.xz = mat2(c, -s, s, c) * p.xz; p += aC; gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
    fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying vec3 vCol; varying float vOn; void main(){ float a = texture2D(map, vUv).a; vec3 c = mix(vec3(0.16,0.17,0.2), vCol, vOn); gl_FragColor = vec4(c * a * (0.5 + 0.4*vOn), 1.0); }` });
  const colMat = new THREE.ShaderMaterial({ uniforms: { time: TIME, on: FX_ON }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `attribute vec3 color; attribute float aId; uniform float on[8]; varying vec2 vUv; varying vec3 vCol; varying float vOn, vF;
void main(){ vUv = uv; vCol = color; vOn = on[int(aId + 0.5)]; vec4 wp = modelMatrix*vec4(position,1.0); vec3 nn = normalize(mat3(modelMatrix)*normal); vF = abs(dot(nn, normalize(cameraPosition - wp.xyz)));
 gl_Position = projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: `uniform float time; varying vec2 vUv; varying vec3 vCol; varying float vOn, vF;
void main(){ if (vOn < 0.5) discard; float y = vUv.y; float core = pow(vF, 2.2);
 float st = 0.62 + 0.38*sin(vUv.x*31.4 + y*5.0 - time*1.7)*sin(vUv.x*18.8 - y*3.0 + time*1.1);
 float a = pow(1.0 - y, 1.7) * smoothstep(0.0, 0.08, y) * core * st * (0.8 + 0.2*sin(y*14.0 - time*3.0));
 gl_FragColor = vec4(vCol * a * 0.26, 1.0); }` });
  areaMats.push(ringMat, colMat);
  const rings = new THREE.Mesh(rgM, ringMat); rings.renderOrder = 12; rings.frustumCulled = false; shadowHint(rings, false, false); group.add(rings);
  const cols = new THREE.Mesh(cgM, colMat); cols.renderOrder = 13; cols.frustumCulled = false; shadowHint(cols, false, false); group.add(cols);
}
// --- floor names engraved into the vertical riser of the dais' top step (one atlas, one draw; dimmed when locked)
function riserLabels(group, x, yc, z, R, list, opt = {}) {
  const rowH = 128, tex = canvasTexture(1024, rowH * list.length, (g, w) => {
    list.forEach((l, i) => { const cy = i * rowH + rowH / 2 + 4; g.save(); g.font = 'bold 76px Georgia, serif'; const tw = g.measureText(l.text).width, sc = Math.min(1, (w - 40) / tw);
      g.translate(w / 2, cy); g.scale(sc, 1); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round'; g.strokeStyle = 'rgba(18,12,8,0.92)'; g.lineWidth = 14; g.strokeText(l.text, 0, 0);   // carved channel
      g.shadowColor = l.col; g.shadowBlur = 14; g.fillStyle = l.col; g.fillText(l.text, 0, 0);
      g.shadowBlur = 0; g.fillStyle = 'rgba(255,248,230,0.55)'; g.fillText(l.text, 0, 0); g.restore(); });
  });
  const parts = [], L = 2.3, H = 0.24;
  list.forEach((l, i) => {
    if (opt.flat) {   // [u6] flat strip on the tread: text reads from the stairs (its top toward the gate), u along the arc
      const [r0, r1] = opt.flat, rc = (r0 + r1) / 2, th = Math.min(L * (r1 - r0) / H, 2.6) / rc, NS = 14, pos = [], uvs = [], idx = [];
      for (let j = 0; j <= NS; j++) {
        const a = l.a - th / 2 + th * j / NS;
        for (const [r, v] of [[r1, 0], [r0, 1]]) { pos.push(x + Math.sin(a) * r, yc, z + Math.cos(a) * r); uvs.push(j / NS, 1 - (i + 1 - v) / list.length); }
        if (j < NS) { const b = j * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(idx);
      g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
      parts.push({ geo: g, color: '#ffffff' }); return;
    }
    const th = L / R, g = new THREE.CylinderGeometry(R, R, H, 14, 1, true, l.a - th / 2, th); g.translate(x, yc, z);
    const uv = g.attributes.uv; for (let q = 0; q < uv.count; q++) uv.setY(q, 1 - (i + 1 - uv.getY(q)) / list.length);
    parts.push({ geo: g, color: '#ffffff' });
  });
  const geo = mergeParts(parts, { colors: true });
  const mat = M('MeshBasicMaterial', { map: tex, transparent: true, vertexColors: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mat.userData.noShadow = true;
  const m = new THREE.Mesh(geo, mat); m.renderOrder = 4; shadowHint(m, false, false); group.add(m);
  const per = geo.attributes.position.count / list.length;
  return (i, locked) => { const C = geo.attributes.color, k = locked ? 0.3 : 1; for (let q = i * per; q < (i + 1) * per; q++) C.setXYZ(q, k, k, k); C.needsUpdate = true; };
}
// brazier: iron bowl with glowing coals and live flames; legs = tripod on the ground, or a short pedestal on a pillar top
function brazier(B, mats, x, y, z, glows, legs = true) {
  if (legs) for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 + 0.3, lg = cyl(0.025, 0.035, 1.0, 6); T(lg, [0, 0, 0], [0.22 * Math.cos(a), 0, -0.22 * Math.sin(a)]); T(lg, [x + Math.sin(a) * 0.17, y + 0.47, z + Math.cos(a) * 0.17]); B.add(mats.iron, lg, '#3a3a3e'); }
  else B.add(mats.iron, T(lathe([[0.2, 0], [0.22, 0.05], [0.1, 0.1], [0.07, 0.3], [0.14, 0.36], [0, 0.36]], 10), [x, y, z]), '#3a3a3e');
  const by = y + (legs ? 0.92 : 0.36);
  B.add(mats.iron, T(lathe([[0.0, 0], [0.18, 0.01], [0.33, 0.1], [0.43, 0.26], [0.47, 0.3], [0.44, 0.31], [0.38, 0.22], [0.0, 0.16]], 14), [x, by, z]), '#45403c');
  B.add(mats.rune, T(new THREE.SphereGeometry(0.36, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), [x, by + 0.17, z], [0, 0, 0], [1, 0.3, 1]));
  for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2; addFlame([x + Math.sin(a) * 0.12, by + 0.2, z + Math.cos(a) * 0.12], 0.42 + k * 0.06, 0.15, 0.9); }
  addFlame([x, by + 0.22, z], 0.6, 0.2, 1.0);
  addEmbers([x, by + 0.45, z], { r: 0.2, h: 1.8, n: 10, sz: 0.03, sp: 0.55 });
  glows.push({ p: [x, by + 0.55, z], c: '#ff8a3a', s: 1.7 });
}

// ----------------------------------------------------------------------------------- FLOORS (shared layout)
// path from the south entry to the boss arena in the north
const PATH = [[0, 84], [0, 72], [-22, 50], [-14, 24], [14, 6], [20, -16], [-6, -32], [0, -48]];
function pathDist(x, z) {
  let best = 1e9;
  for (let i = 0; i < PATH.length - 1; i++) {
    const [ax, az] = PATH[i], [bx, bz] = PATH[i + 1], ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez;
    const t = clamp(((x - ax) * ex + (z - az) * ez) / L2, 0, 1), dx = x - ax - ex * t, dz = z - az - ez * t; best = Math.min(best, dx * dx + dz * dz);
  }
  return Math.sqrt(best);
}
const ARENA = { x: 0, z: -66, r: 17 };
const PORTAL_NZ = ARENA.z - ARENA.r - 6;   // [portal] next-floor portal: in an open clearing behind the boss gate
function floorLayout(fn) {
  // common height shaping: flat path/arena/spawn, walls at the rim
  return (x, z) => {
    let h = fn(x, z);
    const pd = pathDist(x, z);
    const ad = Math.hypot(x - ARENA.x, z - ARENA.z);
    const flat = Math.max(1 - smooth(3, 9, pd), 1 - smooth(ARENA.r + 2, ARENA.r + 8, ad), 1 - smooth(6, 12, Math.hypot(x, z - 80)), 1 - smooth(7, 13, Math.hypot(x, z - PORTAL_NZ)));   // [portal] wider flat clearing
    const base = 0;
    h = lerp(h, base + (h - base) * 0.15, flat);
    // rim
    const rr = Math.hypot(x * 1.0, (z + 3) * 0.92);
    h += smooth(84, 104, rr) * 26 * smooth(10, 20, Math.hypot(x, z - PORTAL_NZ));   // [portal] keep the rim cliff back from the portal
    // arena wall ridge (behind the arena ring) - the ring itself is built from props
    return h;
  };
}
function floorSpawns(enemies, seed) {
  const r = rng(seed), out = [];
  const spots = [[-8, 58], [-30, 40], [-34, 14], [6, 22], [30, 2], [36, -22], [10, -30], [-24, -26], [-40, -6], [26, 30], [-10, 0], [40, 44]];
  spots.forEach(([x, z], i) => { out.push({ pos: new V3(x, heightAt(x, z), z), radius: 7 + r() * 3, typeId: enemies[i % enemies.length] }); });
  return out;
}
function floorCommon(group, cfg, B, mats) {
  const f = cfg.floor;
  world.spawnPoints = { ['floor' + f]: { x: 0, z: 78, yaw: 0 }, default: { x: 0, z: 78, yaw: 0 } };
  // exit portal back to hub (behind the spawn)
  const ex = 0, ez = 86, ey = heightAt(ex, ez);
  B.add(mats.stone, wuv(T(cyl(1.4, 1.55, 0.25, 24), [ex, ey + 0.1, ez]), 0.5)); walkDisc(ex, ez, 1.45, ey + 0.225);   // [u6]
  const pv = portalVisual('#ffb35a', 1.1); pv.group.position.set(ex, ey + 0.24, ez); group.add(pv.group);
  const lab = groundInscription(group, 'Return to Emberhold', '#ffe2a8', ex, ez - 2.1, Math.PI, 2.2);   // [u4] engraved in the ground, not floating
  world.portals.push({ pos: new V3(ex, ey, ez), radius: 1.1, target: 'hub', label: 'Emberhold', visual: pv, inscription: lab });
  animated.push({ update(dt) { pv.ring.rotation.y += dt * 0.25; } });
  // arch over the exit portal
  for (const s of [-1, 1]) B.add(mats.stone, wuv(T(box(0.8, 4.2, 0.8), [ex + s * 2.2, ey + 2.1, ez + 0.6]), 0.5));
  B.add(mats.stone, wuv(T(box(5.4, 0.8, 1.0), [ex, ey + 4.5, ez + 0.6]), 0.5));
  colAddCircle(ex - 2.2, ez + 0.6, 0.6); colAddCircle(ex + 2.2, ez + 0.6, 0.6);
  // next-floor portal behind the boss gate (or back to hub after the last floor)   [u4] floors 1..5 chain, 5 -> hub
  const nz = PORTAL_NZ, ny = heightAt(0, nz);
  const last = f >= N_FLOORS, next = last ? 'hub' : 'floor' + (f + 1);
  const nname = last ? 'Emberhold' : FLOOR_INFO[f + 1][0];
  const ncol = last ? '#ffb35a' : FLOOR_INFO[f + 1][1];
  B.add(mats.stone, wuv(T(cyl(1.4, 1.55, 0.25, 24), [0, ny + 0.1, nz]), 0.5)); walkDisc(0, nz, 1.45, ny + 0.225);   // [u6]
  const nv = portalVisual(ncol, 1.1); nv.group.position.set(0, ny + 0.24, nz); group.add(nv.group);
  const nl = groundInscription(group, last ? 'Return to Emberhold' : `${FLOOR_INFO[f + 1][2]} · ${nname}`, ncol, 0, nz + 2.1, 0, 2.2);
  world.portals.push({ pos: new V3(0, ny, nz), radius: 1.1, target: next, label: nname, visual: nv, inscription: nl });
  animated.push({ update(dt) { nv.ring.rotation.y += dt * 0.25; } });
  world.enemySpawns = floorSpawns(cfg.enemies, 100 + f);
  if (f === 1) for (const i of [3, 8]) world.enemySpawns[i].typeId = 'mossbear';   // [anim] two bear zones, well away from the arrival point
}
// arena ring: builds wall pieces (via pieceFn) around the arena with a south opening and a north gate
function arenaRing(group, B, mats, pieceFn, gateMat, seed) {
  const r = rng(seed), R = ARENA.r + 1.5, N = 22;
  const segs = [];
  for (let i = 0; i < N; i++) {
    const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2, am = (a0 + a1) / 2;
    const sx = Math.cos(am), sz = Math.sin(am);
    if (sz > 0.93) continue;                 // south opening (toward the path)
    const isGate = sz < -0.97;
    const x = ARENA.x + sx * R, z = ARENA.z + sz * R;
    if (!isGate) pieceFn(B, x, heightAt(x, z), z, am, r);
    if (!isGate) segs.push(colAddSeg(ARENA.x + Math.cos(a0) * R, ARENA.z + Math.sin(a0) * R, ARENA.x + Math.cos(a1) * R, ARENA.z + Math.sin(a1) * R, 0.9));
  }
  // gate at the north
  const gz = ARENA.z - R, gy = heightAt(0, gz);
  const seg = colAddSeg(-2.6, gz, 2.6, gz, 0.4);
  const gate = gateObject(4.6, 4.6, gateMat, seg); gate.position.set(0, gy, gz); group.add(gate);
  for (const s of [-1, 1]) { B.add(mats.stone, wuv(T(box(1.4, 6.5, 1.6), [s * 3.0, gy + 3.25, gz]), 0.5)); colAddCircle(s * 3.0, gz, 0.9); bldBox(s * 3.0, gz, 1.4, 1.6, 0, gy - 0.5, gy + 6.5, 'stone'); }
  B.add(mats.stone, wuv(T(box(7.4, 1.4, 1.8), [0, gy + 6.0, gz]), 0.5));
  world.bossArena = { pos: new V3(ARENA.x, heightAt(ARENA.x, ARENA.z), ARENA.z), radius: ARENA.r, gate, entrance: new V3(0, 0, ARENA.z + R) };
  // the passage behind the gate to the next portal: two short walls
  for (const s of [-1, 1]) { colAddSeg(s * 3.4, gz, s * 3.6, gz - 12, 0.6); }
  return gate;
}

// ----------------------------------------------------------------------------------- FLOOR 1: Mossfall Wilds
BUILDERS.floor1 = {
  cfg: {
    floor: 1, boss: 'gnarlroot', enemies: ['mossling', 'bramblehog', 'thornwolf'],
    sky: { top: '#4f86c2', horizon: '#d6e4c8', bottom: '#58704a', sunDir: [0.5, 0.45, -0.6], sunColor: '#fff0c8', sunSize: 0.9995, cloud: '#ffffff', cloudAmt: 0.45, glow: 0.7 },
    fog: { color: '#a9c0a2', near: 22, far: 140 },
    light: { hemiSky: '#e4f0ff', hemiGround: '#6a7a44', hemiInt: 1.45, sunLight: '#fff0d0', sunInt: 2.5, sunDir: [0.5, 0.7, -0.5] },
    particles: { count: 220, box: 30, h: 8, color: '#f6f0a0', size: 0.04, vel: [0.1, 0.06, 0.05], additive: true, wobble: 0.6 },
  },
  async build(group) {
    const cfg = this.cfg; const n = makeNoise(101);
    const hFn = floorLayout((x, z) => n.fbm(x * 0.018, z * 0.018, 5) * 9 + n(x * 0.07, z * 0.07) * 1.2);
    const ter = buildTerrain({
      size: 230, res: 128, cx: 0, cz: -3, heightFn: hFn,
      splatFn: (x, z, y, s) => {
        const pd = pathDist(x, z), rock = smooth(0.5, 1.0, s);
        const path = (1 - smooth(1.6, 3.6, pd + n(x * 0.3, z * 0.3) * 1.2)) * (1 - rock);
        const ad = Math.hypot(x - ARENA.x, z - ARENA.z); const arena = 1 - smooth(ARENA.r - 3, ARENA.r, ad);
        const moss = (1 - rock) * clamp(0.5 + n(x * 0.08 + 3, z * 0.08) * 1.4, 0, 1);
        return [(1 - rock) * (1 - path) * (1 - moss * 0.7), path + arena * 0.6 + (1 - rock) * 0.08, rock, moss * (1 - path) * 0.9];
      },
      layers: [['grass', 0.3], ['dirt', 0.4], ['rock', 0.4], ['forest', 0.3]], tints: ['#ffffff', ['#fff6ea', 1.15], ['#b8b2a4', 1.35], ['#ece0cc', 2.5]],   // [vis] leaf litter was still nearly black (black holes in the grass)  [final] forest floor and cliffs were close to black
      grassFn: (x, z, y, s, w) => smooth(0.35, 0.7, w[0] + w[3] * 0.35) * (1 - smooth(0.5, 0.9, s)) * (1 - smooth(3.5, 2.2, pathDist(x, z))),
    });
    group.add(ter);
    group.add(mountainRing({}, 21, 250, 30, 95, '#6f8a76', '#a9c0b0'));
    group.add(mountainRing({}, 22, 200, 10, 45, '#4f6a52', '#8ea892'));
    const mats = {
      stone: pbr('stonewall', { vertexColors: true, color: '#d0d4c0', normalScale: 1.1 }),
      moss: pbr('moss', { vertexColors: true }),
      wood: pbr('planks', { vertexColors: true, color: '#c0b0a0' }),
      iron: pbr(null, { color: '#3a3a3e', metalness: 0.8, roughness: 0.5, vertexColors: true }),
      rune: M('MeshBasicMaterial', { color: '#9dffa0', toneMapped: false }),
      mono: mossyRock('rock', '#c8c2b2', '#4a6a22'),
      mush: M('MeshLambertMaterial', { vertexColors: true, emissive: '#2a4a20', emissiveIntensity: 0.6 }),
    };
    mats.rune.userData.noShadow = true; mats.timber = mats.wood;
    const B = new Batch();
    floorCommon(group, cfg, B, mats);
    const RUINS1 = [[-30, 30, 0.4], [26, 18, -0.6], [-20, -12, 1.1], [32, -36, 0.2], [-38, 56, -0.3]], CAMP1 = [[-27, 26, 2.5]];   // [u4] reserved footprints (no tree through a ruin wall / cart)
    const nearProp1 = (x, z, pad) => RUINS1.some(([rx, rz]) => Math.hypot(x - rx, z - rz) < 8.5 + pad) || CAMP1.some(([cx, cz, cr]) => Math.hypot(x - cx, z - cz) < cr + pad);
    const occupied = (x, z, pad = 0) => pathDist(x, z) < 4.5 + pad || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 5 + pad || Math.hypot(x, z - 80) < 10 + pad || Math.hypot(x, z - PORTAL_NZ) < 9 + pad || Math.abs(x) < 6 && z < ARENA.z - ARENA.r && z > ARENA.z - ARENA.r - 14 || nearProp1(x, z, pad);
    // ---------- trees: broadleaf oaks + tall pines (atlas cards, wind)
    const inside = (x, z) => Math.hypot(x, (z + 3) * 0.92) < 92;
    const oaks = scatter(140, 5, (r) => { const x = (r() - 0.5) * 200, z = (r() - 0.5) * 200; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.15, z, s: 0.85 + r() * 0.55, ry: r() * 6 }; });
    dropSteep(oaks, 1.15);   // [vis] nothing grows out of a cliff face with its trunk in the air
    const pines = scatter(115, 6, (r) => { const x = (r() - 0.5) * 230, z = (r() - 0.5) * 230; if (occupied(x, z, 2.5)) return null;   /* [polish] low pine boughs hung across the path at head height */ return { x, y: heightAt(x, z) - 0.2, z, s: 0.85 + r() * 0.7, ry: r() * 6 }; });
    dropSteep(pines, 1.15);   // [vis]
    for (const [l, R] of [[pines, 21], [oaks, 15]]) for (let i = l.length; i--;) if (Math.hypot(l[i].x, l[i].z - 78) < R) l.splice(i, 1);   // [final] open view at the entrance (one big pine filled a third of it)
    const veg = vegMaterial();
    const oak = oakGeo(12, { H: 9, cards: 64, cardScale: 0.88 }), pine = pineGeo(13, { H: 14, leafCol: '#e4ecd8' });
    areaGeos.push(oak, pine);
    const tint = (o, i) => ['#ffffff', '#eef2dc', '#e2ead0', '#f4ecd0'][i % 4];
    instancedChunks(group, oak, veg, oaks, { cell: 96, maxDist: 128, colorFn: tint });
    instancedChunks(group, pine, veg, pines, { cell: 96, maxDist: 128, colorFn: tint });
    oaks.forEach(o => { colAddCircle(o.x, o.z, 0.5 * o.s); aoStamp(o.x, o.z, 2.6 * o.s, 0.5); }); pines.forEach(o => { colAddCircle(o.x, o.z, 0.35 * o.s); aoStamp(o.x, o.z, 2.2 * o.s, 0.45); });
    // ---------- rocks (mossy tops)
    const rocks = dropSteep(scatter(120, 7, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, -1.5)) return null; const s = 0.5 + r() * r() * 2.6; return { x, y: heightAt(x, z) - 0.12 * s, z, s, sy: s * (0.6 + r() * 0.4), ry: r() * 6, rx: (r() - 0.5) * 0.2 }; }));
    const rg = rockGeo(3, 2, 1, 0.75, 1); areaGeos.push(rg);
    instancedChunks(group, rg, mossyRock('rock', '#b8b2a4', '#4a6a22'), rocks, { cell: 96, maxDist: 125 });
    walkRocks(rg, rocks, 0.9); rocks.forEach(o => { if (o.s > 0.8) colAddCircle(o.x, o.z, o.s * 0.9).walk = true; aoStamp(o.x, o.z, o.s * 1.2, 0.55); });
    // ---------- ferns (atlas fronds) + GPU grass field
    const fern = fernGeo2(4); areaGeos.push(fern);
    const ferns = scatter(520, 8, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || pathDist(x, z) < 2.8 || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 1 || Math.hypot(x, z - PORTAL_NZ) < 5) return null; return { x, y: heightAt(x, z) - 0.03, z, s: 0.7 + r() * 0.8, ry: r() * 6 }; });
    instancedChunks(group, fern, veg, ferns, { cell: 64, maxDist: 55, colorFn: tint }).forEach(m => shadowHint(m, false, true));
    grassField(group, { count: 4000, tile: 46, fade: 22, tint: '#d6d8b8' });   // [budget] animals added on floor 1
    // ---------- ruins: broken walls + columns along the way
    for (const [x, z, rot] of RUINS1) ruin(B, mats, x, z, rot, rng(x * 7 + z));
    // ---------- woodland camp near the entry: fences, crates, a broken cart, torches
    {
      const r = rng(17), glows = [];
      // [fence] no fences on floor 1 (removed at the user's request)
      crate(B, mats, 7.5, heightAt(7.5, 74), 74, 0.8, 0.3); crate(B, mats, 8.4, heightAt(8.4, 74.6), 74.6, 0.7, 1.1); barrel(B, mats, -7.4, heightAt(-7.4, 75), 75, r); barrel(B, mats, -8.2, heightAt(-8.2, 74.4), 74.4, r);
      colAddCircle(8, 74.3, 1.0); colAddCircle(-7.8, 74.7, 0.8); aoStamp(8, 74.3, 1.4, 0.5); aoStamp(-7.8, 74.7, 1.3, 0.5);
      cart(B, mats, -27, heightAt(-27, 26), 26, 2.1, r);
      const gz = ARENA.z - ARENA.r - 1.5;
      for (const sx of [-1, 1]) wallTorch(B, mats, sx * 3.0, heightAt(0, gz) + 3.0, gz + 0.85, 0, glows);
      group.add(glowPoints(glows, 1.5));
    }
    // ---------- boss arena: standing stones + roots
    arenaRing(group, B, mats, (Bb, x, y, z, a, r) => {
      const h = 3.5 + r() * 3.5; const g = monolith(Math.floor(r() * 1000), 1.5 + r() * 0.6, h, 0.9);
      T(g, [0, 0, 0], [(r() - 0.5) * 0.1, -a + Math.PI / 2, (r() - 0.5) * 0.12]); T(g, [x, y - 0.4, z]); Bb.add(mats.mono, g);
      if (r() < 0.35) { const m = monolith(7, 2.6, 0.6, 1.0); T(m, [0, 0, 0], [0, -a + Math.PI / 2, 0]); T(m, [x, y - 0.4 + h, z]); Bb.add(mats.mono, m); }
      aoStamp(x, z, 1.6, 0.5);
    }, mats.iron, 55);
    // glowing rune circle in the arena floor
    { const rc = new THREE.Mesh(drapedDisc(ARENA.x, ARENA.z, 9), M('MeshBasicMaterial', { map: runeCircleTexture(), color: '#4a8a3a', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })); rc.renderOrder = 3; group.add(rc); }
    // ---------- glowing mushrooms (merged into the batch: one draw call)
    const ms = scatter(160, 10, (r) => { const x = (r() - 0.5) * 180, z = (r() - 0.5) * 180; if (!inside(x, z) || pathDist(x, z) < 2 || Math.hypot(x, z - PORTAL_NZ) < 5) return null; return { x, y: heightAt(x, z), z, s: 0.5 + r() * 0.9, ry: r() * 6 }; });
    for (const o of ms) { const g = mushroomGeo(); T(g, [0, 0, 0], [0, o.ry, 0], o.s); T(g, [o.x, o.y, o.z]); B.add(mats.mush, g); }
    B.build(group, { cell: 64 });
    COL.bound = { x: 0, z: -3, r: 92 };
  },
};
// [tex] world-space TRIPLANAR rock (boulders, standing stones, basalt columns, frost rock): texel density is the same on every
// instance whatever its (non-uniform) scale, no stretched planar seams. Moss / snow / ash cover on up-facing faces comes from a
// real texture with a sharp, height-broken edge (was a flat colour wash = green goop).
// opts: { top: texture name for the cover ('moss'|'snow'|'ash'), topTint, ts: tiles per metre for the rock, tts: for the cover }
function mossyRock(map, base, moss, amt = 1, opts = {}) {
  const top = opts.top || (map === 'frostrock' ? 'snow' : map === 'basalt' ? 'ash' : 'moss');
  const ts = opts.ts ?? 0.45, tts = opts.tts ?? 0.9;
  const m = pbr(map, { color: base, normalScale: 1.0, vertexColors: true, noR: true });
  const fast = isFast();
  const U = { mossCol: { value: new THREE.Color(opts.topTint || '#ffffff') }, mossAmt: { value: amt }, tTop: { value: tex(top) }, nTop: { value: tex(top + '_n') }, TS: { value: ts }, TTS: { value: tts } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTP; varying vec3 vTN;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
 { vec4 tw = vec4(transformed, 1.0); vec3 tn = objectNormal;
#ifdef USE_INSTANCING
   tw = instanceMatrix * tw; tn = mat3(instanceMatrix) * tn;
#endif
   vTP = (modelMatrix * tw).xyz; vTN = normalize(mat3(modelMatrix) * tn); }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vTP; varying vec3 vTN; uniform vec3 mossCol; uniform float mossAmt, TS, TTS; uniform sampler2D tTop, nTop;
vec3 TWr; float COVER;
#define ROUGHK ${(opts.roughK ?? ({ rock: 0.93, basalt: 0.68, frostrock: 0.95 }[map] ?? 0.93)).toFixed(3)}`)
      .replace('#include <map_fragment>', `
 vec3 gN = normalize(vTN);
 TWr = pow(abs(gN), vec3(5.0)); TWr /= (TWr.x + TWr.y + TWr.z); TWr = max(TWr - 0.05, 0.0); TWr /= (TWr.x + TWr.y + TWr.z);   // [final] projections that hardly count are not read
 vec2 uX = vec2(-sign(gN.x) * vTP.z, vTP.y) * TS, uY = vec2(vTP.x, -sign(gN.y) * vTP.z) * TS, uZ = vec2(sign(gN.z) * vTP.x, vTP.y) * TS;
 vec4 rc = vec4(0.0);
 if (TWr.x > 0.0) rc += texture2D(map, uX) * TWr.x; if (TWr.y > 0.0) rc += texture2D(map, uY) * TWr.y; if (TWr.z > 0.0) rc += texture2D(map, uZ) * TWr.z;
 float rockL = dot(rc.rgb, vec3(0.33));
 diffuseColor *= rc;
 // cover (moss / snow / ash) on top faces: sharp edge broken up by the rock's own luminance
 { float l = dot(rc.rgb, vec3(0.33));
   COVER = clamp(mossAmt * smoothstep(0.56, 0.64, gN.y + (0.14 - l) * 1.5), 0.0, 1.0);
   if (COVER > 0.001) { vec3 tc = texture2D(tTop, vTP.xz * TTS).rgb * mossCol; diffuseColor.rgb = mix(diffuseColor.rgb, tc * mix(vec3(1.0), vColor.rgb, 0.5), COVER); } }`)
;
    if (!fast) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `{
   float sx = sign(gN.x), sy = sign(gN.y), sz = sign(gN.z);
   vec2 nx = vec2(0.0), ny = vec2(0.0), nz = vec2(0.0);
   if (TWr.x > 0.0) nx = texture2D(normalMap, uX).xy * 2.0 - 1.0; if (TWr.y > 0.0) ny = texture2D(normalMap, uY).xy * 2.0 - 1.0; if (TWr.z > 0.0) nz = texture2D(normalMap, uZ).xy * 2.0 - 1.0;
   vec3 o = (vec3(0.0, 0.0, -sx) * nx.x + vec3(0.0, 1.0, 0.0) * nx.y) * TWr.x
          + (vec3(1.0, 0.0, 0.0) * ny.x + vec3(0.0, 0.0, -sy) * ny.y) * TWr.y
          + (vec3(sz, 0.0, 0.0) * nz.x + vec3(0.0, 1.0, 0.0) * nz.y) * TWr.z;
   if (COVER > 0.001) { vec2 tn = texture2D(nTop, vTP.xz * TTS).xy * 2.0 - 1.0; o = mix(o, vec3(tn.x, 0.0, -tn.y), COVER); }
   normal = normalize((viewMatrix * vec4(normalize(gN + o * 1.1), 0.0)).xyz);
 }`)
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = roughness * clamp(ROUGHK - rockL * 0.25, 0.4, 1.0);   // [final] from the rock's own brightness (was 3 more texture reads)
 roughnessFactor = mix(roughnessFactor, 0.9, COVER);`);
    }
  };
  m.customProgramCacheKey = () => 'mossyTri2' + (fast ? 'f' : 'h') + top + map;
  return m;
}
// standing stone: tapered, chipped box with world-ish UVs and vertex AO
function monolith(seed, w, h, d) {
  const n = makeNoise(seed); const g = new THREE.BoxGeometry(w, h, d, 3, 6, 2); g.translate(0, h / 2, 0);
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), t = y / h;
    const k = 1 - 0.22 * t + 0.08 * n(x * 2 + seed, y * 1.3);
    P.setXYZ(i, x * k + n(y * 0.8, z + seed) * 0.08, y + (t > 0.95 ? n(x * 3, z * 3) * 0.25 : 0), z * k + n(x + seed, y * 0.9) * 0.06);
  }
  const m = g.toNonIndexed(); m.computeVertexNormals(); wuv(m, 0.4); setColor(m, '#ffffff', 0.35); return m;
}
// [vis] volcanic glass: a leaning blade with flat broken faces and a second splinter at its foot (was a smooth cone)
function shardGeo(seed) {
  const r = rng(seed), pos = [], one = (bx, bz, R, h, lx, lz, n) => {
    const low = [], mid = [], a0 = r() * 6; for (let i = 0; i < n; i++) { const a = a0 + (i + (r() - 0.5) * 0.5) / n * Math.PI * 2, k = R * (0.75 + r() * 0.5); low.push([bx + Math.cos(a) * k, -0.25, bz + Math.sin(a) * k]); const q = 0.35 + r() * 0.3; mid.push([bx + Math.cos(a) * k * 0.8 + lx * q, h * q, bz + Math.sin(a) * k * 0.8 + lz * q]); }
    const tip = [bx + lx, h, bz + lz]; for (let i = 0; i < n; i++) { const j = (i + 1) % n; pos.push(...low[i], ...mid[i], ...low[j], ...low[j], ...mid[i], ...mid[j], ...mid[i], ...tip, ...mid[j]); } };
  one(0, 0, 0.36, 2.4, 0.22, 0.1, 5); one(0.34, 0.12, 0.2, 1.1, 0.35, 0.12, 4); one(-0.2, 0.3, 0.16, 0.75, -0.2, 0.3, 4);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); wuv(g, 2); return g;
}
function mushroomGeo() {
  const parts = [];
  const stem = cyl(0.04, 0.05, 0.22, 6); stem.translate(0, 0.11, 0); setColor(stem, '#e8e0c8'); parts.push({ geo: stem, vcol: stem.attributes.color.array });
  const cap = new THREE.SphereGeometry(0.13, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2); cap.scale(1, 0.6, 1); cap.translate(0, 0.21, 0); setColor(cap, '#7ad0c0'); parts.push({ geo: cap, vcol: cap.attributes.color.array });
  const s2 = cyl(0.025, 0.03, 0.14, 6); s2.translate(0.12, 0.07, 0.05); setColor(s2, '#e8e0c8'); parts.push({ geo: s2, vcol: s2.attributes.color.array });
  const c2 = new THREE.SphereGeometry(0.08, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2); c2.scale(1, 0.6, 1); c2.translate(0.12, 0.14, 0.05); setColor(c2, '#9ae0d0'); parts.push({ geo: c2, vcol: c2.attributes.color.array });
  return mergeParts(parts, { colors: true });
}
function ruin(B, mats, x, z, rot, r) {
  const y = heightAt(x, z);
  const c = Math.cos(rot), s = Math.sin(rot);
  const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  // broken wall: stacked blocks with a jagged top
  const L = 8 + r() * 5;
  for (let i = 0; i < Math.floor(L / 1.0); i++) {
    const lx = -L / 2 + i * 1.0 + 0.5, hgt = Math.max(0.5, 3.2 * (0.4 + 0.6 * Math.abs(Math.sin(i * 1.3 + r() * 2))) * (1 - Math.abs(lx) / L));
    const g = wuv(box(1.0, hgt, 0.9), 0.5); const [wx, wz] = P(lx, 0); T(g, [0, 0, 0], [0, rot, 0]); T(g, [wx, heightAt(wx, wz) + hgt / 2 - 0.2, wz]);
    setColor(g, '#c0c4b0', 0.35); B.add(mats.stone, g);
    if (r() < 0.6) { const m = wuv(box(1.05, 0.12, 0.95), 0.5); T(m, [0, 0, 0], [0, rot, 0]); T(m, [wx, heightAt(wx, wz) + hgt - 0.14, wz]); setColor(m, '#6a8a3a'); B.add(mats.moss, m); }
  }
  const [a0x, a0z] = P(-L / 2, 0), [a1x, a1z] = P(L / 2, 0); colAddSeg(a0x, a0z, a1x, a1z, 0.5);
  // columns (some fallen)
  for (let k = 0; k < 3; k++) {
    const lx = (k - 1) * 3.2, lz = 3.5; const [cx, cz] = P(lx, lz); const cy = heightAt(cx, cz);
    const fallen = r() < 0.35;
    const g = cyl(0.42, 0.48, fallen ? 3.5 : 2 + r() * 3, 12); cylUV(g, 0.5);   // [tex] cylindrical UVs (planar wuv smeared the sides)
    if (fallen) { const ry = r() * 3; T(g, [0, 0, 0], [Math.PI / 2, ry, 0]); T(g, [cx, cy + 0.3, cz]);
      { const ax = Math.sin(ry) * 1.75, az = Math.cos(ry) * 1.75; walkBar(cx - ax, cz - az, cx + ax, cz + az, 0.45, cy + 0.75, true); const sg = colAddSeg(cx - ax, cz - az, cx + ax, cz + az, 0.4); sg.walk = true; sg.soft = true; } }   // [u6] fallen column = log to vault
    else { g.translate(0, g.parameters.height / 2, 0); T(g, [cx, cy - 0.1, cz]); colAddCircle(cx, cz, 0.55); }
    setColor(g, '#c8c8b8', 0.3); B.add(mats.stone, g);
    if (!fallen) { const cap = wuv(box(1.1, 0.3, 1.1), 0.5); T(cap, [cx, cy - 0.1 + 0.15, cz]); setColor(cap, '#b0b0a0'); B.add(mats.stone, cap); }
  }
}

// ----------------------------------------------------------------------------------- FLOOR 2: Cindervale
BUILDERS.floor2 = {
  cfg: {
    floor: 2, boss: 'vharka', enemies: ['ashcrawler', 'cinderimp', 'slagbrute'],
    sky: { top: '#2a1416', horizon: '#b8502a', bottom: '#3a1a10', sunDir: [-0.3, 0.12, -0.9], sunColor: '#ff7a30', sunSize: 0.9990, cloud: '#5a2a22', cloudAmt: 0.75, glow: 1.4 },
    fog: { color: '#94502e', near: 20, far: 140 },
    light: { hemiSky: '#ffb080', hemiGround: '#7a3a24', hemiInt: 2.0, sunLight: '#ffb070', sunInt: 2.7, sunDir: [-0.4, 0.6, -0.7] },
    exposure: 1.2,
    particles: { count: 420, box: 30, h: 12, color: '#ff8a3a', size: 0.04, vel: [0.1, 0.5, 0.05], additive: true, wobble: 0.9 },
  },
  async build(group) {
    const cfg = this.cfg; const n = makeNoise(202);
    // canyon: ridges rise on both sides of the winding path
    const hFn = floorLayout((x, z) => {
      const pd = pathDist(x, z);
      const walls = smooth(14, 40, pd) * (10 + 16 * n.ridge(x * 0.02, z * 0.02, 4));
      return walls + n.fbm(x * 0.05, z * 0.05, 3) * 1.6;
    });
    const lavaD = (x, z) => { const px = x + 10 * n(z * 0.02, 3.3); return Math.abs(px - 26 - 6 * Math.sin(z * 0.05)); };   // lava river parallel to the path (east)
    const POOLS = [[-10.7, 6.4, 2.4], [-8.4, -9.4, 2.2], [9.9, -8.0, 2.5], [11.0, 6.0, 2.1]].map(([dx, dz, r], i) => ({ x: ARENA.x + dx, z: ARENA.z + dz, r, i }));   // [u6] molten pools in Vharka's caldera
    const poolD = (x, z) => { let d = 99; for (const p of POOLS) d = Math.min(d, Math.hypot(x - p.x, z - p.z) - p.r); return d; };   // [u6] distance to the nearest pool edge
    const ter = buildTerrain({
      size: 230, res: 128, cx: 0, cz: -3, heightFn: (x, z) => { let h = hFn(x, z); const ld = lavaD(x, z); if (pathDist(x, z) > 9 && Math.hypot(x - ARENA.x, z - ARENA.z) > ARENA.r + 6) h -= (1 - smooth(2, 6, ld)) * 2.2; return h; },
      splatFn: (x, z, y, s) => {
        const pd = pathDist(x, z), rock = smooth(0.45, 0.95, s);
        const path = (1 - smooth(2, 4.5, pd + n(x * 0.3, z * 0.3))) * (1 - rock);
        const crack = clamp(0.2 + n(x * 0.06 + 7, z * 0.06) * 1.6, 0, 1) * (1 - path) + (1 - smooth(3, 7, lavaD(x, z))) * 1.2 + (1 - smooth(0.2, 2.2, poolD(x, z))) * 1.1;   // [u6] glowing cracks around the pools
        return [(1 - rock) * (1 - path) * 0.8, path * 1.2, rock * 1.3, crack * (1 - rock * 0.5)];
      },
      layers: [['ash', 0.4], ['dirt', 0.4], ['rock', 0.4], ['basalt', 0.3]], tints: ['#ffffff', ['#a8988c', 1.3], ['#a08a80', 1.35], ['#ffffff', 1.25]],   // [polish] scorched path (was a saturated red 'carpet')
      emissive: { map: 'basalt_e', color: '#ff5a10' }, tint: '#ffffff',
      grassFn: (x, z, y, s, w) => (w[0] > 0.6 ? 0.22 : 0) * (1 - smooth(0.4, 0.8, s)) * (pathDist(x, z) > 4 ? 1 : 0) * (poolD(x, z) > 1.2 ? 1 : 0),   // [u6] no tufts in/at the pools
    });
    group.add(ter);
    group.add(mountainRing({}, 31, 250, 40, 120, '#2a1210', '#6a2a1a'));
    group.add(mountainRing({}, 32, 205, 14, 60, '#1a0a08', '#4a1a12'));
    const mats = {
      stone: mossyRock('basalt', '#c8c0bc', '#ffffff', 0.35, { top: 'ash' }),   // [tex] triplanar (arena crags are scaled 2-4x tall)
      obsidian: pbr(null, { color: '#1a1220', roughness: 0.15, metalness: 0.3, vertexColors: true }),
      iron: pbr(null, { color: '#2a2224', metalness: 0.8, roughness: 0.5, vertexColors: true }),
      wood: pbr('planks', { color: '#6a5850', vertexColors: true }),
      rune: M('MeshBasicMaterial', { color: '#ff7a2a', toneMapped: false }),
    };
    mats.rune.userData.noShadow = true; mats.timber = mats.wood;
    const B = new Batch();
    floorCommon(group, cfg, B, mats);
    // lava river: flowing emissive strip following the channel
    {
      const lt = tex('lava', { repeat: [1, 1] });
      const lavaMat = M('MeshBasicMaterial', { map: lt, color: new THREE.Color(1.6, 1.2, 1.0), fog: true });
      const strip = []; const zs = [];
      for (let z = -100; z <= 100; z += 2) zs.push(z);
      const pos = [], uv = [], idx = [];
      zs.forEach((z, i) => { const cx = 26 + 6 * Math.sin(z * 0.05) - 10 * n(z * 0.02, 3.3); for (const s of [-1, 1]) { const x = cx + s * 3.4; pos.push(x, -1.4, z); uv.push(s * 0.85, z * 0.25); /* [tex] ~4 m tiles, same density across and along (was 6.8 m x 12.5 m) */ } if (i < zs.length - 1) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      // clip river where it would cross the path/arena: lower it under the terrain there (terrain stays above)
      const lava = new THREE.Mesh(g, lavaMat); group.add(lava);
      animated.push({ update(dt) { lt.offset.y -= dt * 0.03; } });
      // lava glow points along the river
      const gl = []; for (let z = -96; z <= 96; z += 9) { const cx = 26 + 6 * Math.sin(z * 0.05) - 10 * n(z * 0.02, 3.3); gl.push({ p: [cx, 1.6, z], c: '#ff5a10', s: 5 }); }
      // [u6] molten pools in Vharka's caldera (one extra draw, same lava material; crust rims go into the batch). Lava burns whoever
      // stands in it — player, enemies and the boss — on its own tick in enemies.js (world.lavaAt), independent of sword hits.
      {
        const pools = POOLS;
        const pp = [], pu = [], pi = []; const RINGS = 4, SEG = 24;
        for (const p of pools) {
          const base = pp.length / 3, edge = (a) => p.r * (1 + 0.07 * Math.sin(3 * a + p.i * 1.7) + 0.04 * Math.sin(7 * a + p.i));
          pp.push(p.x, heightAt(p.x, p.z) + 0.045, p.z); pu.push(p.x * 0.25, p.z * 0.25);
          for (let k = 1; k <= RINGS; k++) for (let s = 0; s < SEG; s++) { const a = s / SEG * Math.PI * 2, rr = edge(a) * k / RINGS, x = p.x + Math.cos(a) * rr, z = p.z + Math.sin(a) * rr; pp.push(x, heightAt(x, z) + 0.045, z); pu.push(x * 0.25, z * 0.25); }
          for (let s = 0; s < SEG; s++) { const s1 = (s + 1) % SEG; pi.push(base, base + 1 + s1, base + 1 + s); }
          for (let k = 1; k < RINGS; k++) for (let s = 0; s < SEG; s++) { const s1 = (s + 1) % SEG, a0 = base + 1 + (k - 1) * SEG, a1 = base + 1 + k * SEG; pi.push(a0 + s, a0 + s1, a1 + s, a0 + s1, a1 + s1, a1 + s); }
          // dark basalt crust lip around the pool (low, so it never blocks walking)
          const lip = new THREE.TorusGeometry(1, 0.2, 5, 32); lip.rotateX(Math.PI / 2); lip.scale(1, 0.3, 1);
          { const P = lip.attributes.position; for (let v = 0; v < P.count; v++) { const x = P.getX(v), z = P.getZ(v), a = Math.atan2(z, x), rr = Math.hypot(x, z), e = edge(a); const j = 1 + 0.06 * Math.sin(a * 11 + p.i * 3) * (rr > 1 ? 1 : 0); P.setXYZ(v, Math.cos(a) * (e + (rr - 1) * 1.0 * j) , P.getY(v) * (1 + 0.4 * Math.sin(a * 7 + p.i)), Math.sin(a) * (e + (rr - 1) * 1.0 * j)); } lip.computeVertexNormals(); }
          B.add(mats.stone, setColor(T(lip, [p.x, heightAt(p.x, p.z) + 0.01, p.z]), '#342a28', 0.3));   // rough basalt crust following the pool's edge
          gl.push({ p: [p.x, heightAt(p.x, p.z) + 0.6, p.z], c: '#ff6a1a', s: p.r * 2.2 });
          aoStamp(p.x, p.z, p.r * 1.5, 0.35);
        }
        const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3)); pg.setAttribute('uv', new THREE.Float32BufferAttribute(pu, 2)); pg.setIndex(pi); pg.computeVertexNormals();
        const poolMesh = new THREE.Mesh(pg, lavaMat); poolMesh.name = 'lavaPools'; group.add(poolMesh);
        const riverC = (z) => 26 + 6 * Math.sin(z * 0.05) - 10 * n(z * 0.02, 3.3);
        world.lavaPools = pools;
        world.lavaAt = (x, z, pad = 0) => {
          for (let i = 0; i < pools.length; i++) { const p = pools[i], dx = x - p.x, dz = z - p.z, r = p.r * 0.92 + pad; if (dx * dx + dz * dz < r * r) return true; }
          return z > -100 && z < 100 && Math.abs(x - riverC(z)) < 3.0 + pad && pathDist(x, z) > 9 && Math.hypot(x - ARENA.x, z - ARENA.z) > ARENA.r + 6;
        };
      }
      group.add(glowPoints(gl, 6));
      for (const s of world.enemySpawns) if (lavaD(s.pos.x, s.pos.z) < 7) { const c = 26 + 6 * Math.sin(s.pos.z * 0.05) - 10 * n(s.pos.z * 0.02, 3.3); s.pos.x = pathDist(c - 9, s.pos.z) < pathDist(c + 9, s.pos.z) ? c - 9 : c + 9; s.pos.y = heightAt(s.pos.x, s.pos.z); s.radius = Math.min(s.radius, 6); }   // [final] one group spawned in the lava river, unreachable
      // keep players out of the lava
      for (let i = 0; i < zs.length - 1; i++) { const z0 = zs[i], z1 = zs[i + 1]; const c0 = 26 + 6 * Math.sin(z0 * 0.05) - 10 * n(z0 * 0.02, 3.3), c1 = 26 + 6 * Math.sin(z1 * 0.05) - 10 * n(z1 * 0.02, 3.3); if (pathDist(c0, z0) > 6 && Math.hypot(c0 - ARENA.x, z0 - ARENA.z) > ARENA.r + 4) colAddSeg(c0, z0, c1, z1, 2.6); }
    }
    const inside = (x, z) => Math.hypot(x, (z + 3) * 0.92) < 92;
    const RES2 = [[-28, 34, 8.5], [-22, -20, 8.5], [36, -40, 8.5], [-24, 30, 2.6], [-19, -16, 2.6], [6, 74, 2.6], [-8, 72, 2.6]];   // [u4] ruins + crate camps reserved
    const occupied = (x, z, pad = 0) => pathDist(x, z) < 5 + pad || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 5 + pad || Math.hypot(x, z - 80) < 10 + pad || Math.hypot(x, z - PORTAL_NZ) < 9 + pad || lavaD(x, z) < 5 || RES2.some(([rx, rz, rr]) => Math.hypot(x - rx, z - rz) < rr + pad);
    // basalt column clusters (instanced hex prisms)
    const hex = new THREE.CylinderGeometry(0.55, 0.6, 1, 6); hex.translate(0, 0.5, 0); setColor(hex, '#ffffff', 0.3); areaGeos.push(hex);
    const cols = [];
    const clusters = scatter(26, 21, (r) => { const x = (r() - 0.5) * 180, z = (r() - 0.5) * 180; if (!inside(x, z) || occupied(x, z, 1)) return null; return { x, z }; });
    const rr = rng(5);
    for (const c of clusters) { const k = 4 + Math.floor(rr() * 8); for (let i = 0; i < k; i++) { const x = c.x + (rr() - 0.5) * 4, z = c.z + (rr() - 0.5) * 4; const h = 1 + rr() * 6; cols.push({ x, y: heightAt(x, z) - 0.5, z, s: 1, sx: 0.8 + rr() * 0.5, sz: 0.8 + rr() * 0.5, sy: h, ry: rr() * 6 }); } colAddCircle(c.x, c.z, 2.6); }
    cols.forEach(o => aoStamp(o.x, o.z, 1.0, 0.4));
    instancedChunks(group, hex, mossyRock('basalt', '#a89c98', '#ffffff', 0.5, { top: 'ash' }), cols,   // [tex] triplanar: columns are scaled up to 7x tall
      { cell: 96, maxDist: 140 });
    // charred dead trees
    const dead = deadTreeGeo2(7, { H: 7, col: '#f0dccc' }), veg = vegMaterial({ amp: 0.25 }); areaGeos.push(dead);
    const dts = scatter(70, 22, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.8 + r() * 0.7, ry: r() * 6 }; });
    dropSteep(dts, 1.15);   // [vis]
    instancedChunks(group, dead, veg, dts, { cell: 96, maxDist: 140, colorFn: (o, i) => ['#b0a49a', '#948678', '#c0b4a6'][i % 3] }); dts.forEach(o => { colAddCircle(o.x, o.z, 0.35 * o.s); aoStamp(o.x, o.z, 1.6, 0.5); });
    grassField(group, { count: 3500, tile: 44, fade: 20, tint: '#a88a58' });   // sparse scorched tufts
    // boulders
    const rg = rockGeo(23, 2, 1, 0.7, 1, 0.32); areaGeos.push(rg);
    const rocks = dropSteep(scatter(110, 23, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, -1.5)) return null; const s = 0.5 + r() * r() * 2.8; return { x, y: heightAt(x, z) - 0.15 * s, z, s, sy: s * 0.7, ry: r() * 6 }; }));
    instancedChunks(group, rg, mossyRock('basalt', '#c0b0aa', '#6a625c', 0.6), rocks, { cell: 96, maxDist: 140 }); walkRocks(rg, rocks, 0.9); rocks.forEach(o => { if (o.s > 0.8) colAddCircle(o.x, o.z, o.s * 0.9).walk = true; aoStamp(o.x, o.z, o.s * 1.2, 0.55); });
    // obsidian shards
    const shard = shardGeo(24); areaGeos.push(shard);
    const shards = scatter(90, 24, (r) => { const x = (r() - 0.5) * 180, z = (r() - 0.5) * 180; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.5 + r() * 1.2, rx: (r() - 0.5) * 0.6, rz: (r() - 0.5) * 0.6, ry: r() * 6 }; });
    dropSteep(shards, 1.15);   // [vis]
    instancedChunks(group, shard, pbr(null, { color: '#2a2030', roughness: 0.2, metalness: 0.35, emissive: '#3a0a00', emissiveIntensity: 0.12, envMapIntensity: 1.3 }), shards, { cell: 96, maxDist: 140 });
    // boss arena: caldera of jagged basalt with lava braziers
    const brz = [];
    arenaRing(group, B, mats, (Bb, x, y, z, a, r) => {
      const h = 5 + r() * 4; const g = rockGeo(Math.floor(r() * 999), 1, 1.6, 1, 1.0, 0.25); T(g, [0, h * 0.17, 0], [0, -a, 0], [1.15, h * 0.72, 1.1]); T(g, [x, y - 0.5, z]); setColor(g, '#fff0e8', 0.45); aoStamp(x, z, 1.9, 0.5);   /* [vis] they hung more than a metre above the ground */ Bb.add(mats.stone, g);
      if (r() < 0.3) brz.push([x * 0.87 + ARENA.x * 0.13, z * 0.87 + ARENA.z * 0.13]);
    }, mats.iron, 66);
    for (const [x, z] of brz) { const y = heightAt(x, z); B.add(mats.iron, T(cyl(0.5, 0.3, 0.6, 8, true), [x, y + 1.3, z])); B.add(mats.iron, T(cyl(0.08, 0.08, 1.1, 6), [x, y + 0.55, z])); B.add(mats.rune, T(new THREE.SphereGeometry(0.42, 10, 6).scale(1, 0.35, 1), [x, y + 1.45, z])); }
    group.add(glowPoints(brz.map(([x, z]) => ({ p: [x, heightAt(x, z) + 1.7, z], c: '#ff6a1a', s: 3 })), 3));
    { const rc = new THREE.Mesh(drapedDisc(ARENA.x, ARENA.z, 10), M('MeshBasicMaterial', { map: runeCircleTexture(), color: '#ff5a10', transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false })); rc.renderOrder = 3; group.add(rc); }
    // ruined forge-temple pieces
    for (const [x, z, rot] of [[-28, 34, 0.3], [-22, -20, -0.5], [36, -40, 0.9]]) ruin(B, { stone: mats.stone, moss: mats.obsidian }, x, z, rot, rng(x * 3 + z));
    // abandoned miners' gear: charred crates / barrels and iron braziers along the path
    {
      const r = rng(29), gl = [];
      for (const [x, z] of [[-24, 30], [-19, -16], [6, 74], [-8, 72]]) { const y = heightAt(x, z); crate(B, mats, x, y, z, 0.8, r()); crate(B, mats, x + 0.9, y, z + 0.4, 0.65, r()); barrel(B, mats, x - 0.8, y, z + 0.6, r); colAddCircle(x + 0.3, z + 0.3, 1.1); aoStamp(x + 0.3, z + 0.3, 1.5, 0.5); }
      for (let i = 1; i < PATH.length - 1; i++) {
        const [x0, z0] = PATH[i], [x1, z1] = PATH[i + 1], dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
        const x = x0 + dz / L * 4.6, z = z0 - dx / L * 4.6, y = heightAt(x, z);
        B.add(mats.iron, T(cyl(0.42, 0.26, 0.5, 8, true), [x, y + 1.15, z])); B.add(mats.iron, T(cyl(0.06, 0.09, 1.0, 6), [x, y + 0.5, z]));
        for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2; B.add(mats.iron, T(box(0.05, 0.7, 0.05), [x + Math.cos(a) * 0.25, y + 0.3, z + Math.sin(a) * 0.25], [Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35])); }
        B.add(mats.rune, T(new THREE.SphereGeometry(0.34, 10, 6).scale(1, 0.4, 1), [x, y + 1.3, z]));
        gl.push({ p: [x, y + 1.55, z], c: '#ff6a1a', s: 2.6 }); colAddCircle(x, z, 0.45); aoStamp(x, z, 1.0, 0.4);
      }
      group.add(glowPoints(gl, 2.6));
    }
    B.build(group, { cell: 64 });
    COL.bound = { x: 0, z: -3, r: 92 };
  },
};

// ----------------------------------------------------------------------------------- FLOOR 3: Rimeholt Peaks
BUILDERS.floor3 = {
  cfg: {
    floor: 3, boss: 'isveld', enemies: ['frostfang', 'rimesentinel', 'snowhusk'],
    sky: { top: '#2c5c9c', horizon: '#dbe6f2', bottom: '#9fb2c8', sunDir: [0.35, 0.3, -0.85], sunColor: '#fff4e0', sunSize: 0.9994, cloud: '#ffffff', cloudAmt: 0.5, glow: 0.8 },
    fog: { color: '#c4d2e2', near: 22, far: 150 },
    light: { hemiSky: '#dbe8ff', hemiGround: '#7a8aa0', hemiInt: 1.15, sunLight: '#fff4e8', sunInt: 2.0, sunDir: [0.35, 0.6, -0.7] },
    exposure: 0.92,
    particles: { count: 700, box: 32, h: 14, color: '#ffffff', size: 0.045, vel: [0.25, -0.8, 0.1], additive: false, wobble: 0.7 },
  },
  async build(group) {
    const cfg = this.cfg; const n = makeNoise(303);
    const hFn = floorLayout((x, z) => n.ridge(x * 0.012, z * 0.012, 5) * 16 - 6 + n.fbm(x * 0.06, z * 0.06, 3) * 1.5);
    const lake = { x: -30, z: 8, r: 13 };
    const ter = buildTerrain({
      size: 230, res: 128, cx: 0, cz: -3, heightFn: (x, z) => { let h = hFn(x, z); const ld = Math.hypot(x - lake.x, z - lake.z); return lerp(h, -0.6, 1 - smooth(lake.r - 2, lake.r + 6, ld)); },
      splatFn: (x, z, y, s) => {
        const pd = pathDist(x, z), rock = smooth(0.55, 1.05, s);
        const path = (1 - smooth(1.8, 3.6, pd + n(x * 0.3, z * 0.3))) * (1 - rock);
        const ice = 1 - smooth(lake.r - 1, lake.r + 1, Math.hypot(x - lake.x, z - lake.z));
        return [(1 - rock) * (1 - path) * (1 - ice), path * 0.9, rock * 1.2, ice * 2];
      },
      layers: [['snow', 0.35], ['cobble', 0.38], ['frostrock', 0.4], ['ice', 0.3]], tint: '#ffffff', tints: ['#ffffff', '#e2e8f0', '#ffffff', '#ffffff'],
      grassFn: (x, z, y, s, w) => (w[0] > 0.7 ? 0.14 : 0) * (1 - smooth(0.4, 0.8, s)),
    });
    group.add(ter);
    group.add(mountainRing({}, 41, 250, 60, 140, '#9fb0c8', '#e6eef8'));
    group.add(mountainRing({}, 42, 205, 20, 70, '#7a8ca6', '#c8d6e6'));
    const mats = {
      stone: mossyRock('frostrock', '#e0e6ee', '#f2f6fc', 0.7),
      ice: pbr(null, { color: '#a8dcff', roughness: 0.08, metalness: 0.1, emissive: '#1a4a7a', emissiveIntensity: 0.5, vertexColors: true, transparent: true, opacity: 0.88, envMapIntensity: 1.6 }),
      iron: pbr(null, { color: '#8aa0b8', metalness: 0.6, roughness: 0.25, vertexColors: true }),
      wood: pbr('planks', { vertexColors: true, color: '#b8b0a8' }),
      rune: M('MeshBasicMaterial', { color: '#9fe0ff', toneMapped: false }),
      snowcap: pbr('snow', { vertexColors: true }),
    };
    mats.rune.userData.noShadow = true; mats.timber = mats.wood;
    const B = new Batch();
    floorCommon(group, cfg, B, mats);
    const inside = (x, z) => Math.hypot(x, (z + 3) * 0.92) < 92;
    const RES3 = [[34, 36, 4.2], [-40, -30, 4.2], [42, -10, 4.2], [36, 31, 2.4], [-36, -26, 2.4], [8, 73, 2.4]];   // [u4] watchtowers + camp props reserved
    const occupied = (x, z, pad = 0) => pathDist(x, z) < 4.5 + pad || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 5 + pad || Math.hypot(x, z - 80) < 10 + pad || Math.hypot(x, z - PORTAL_NZ) < 9 + pad || Math.hypot(x - lake.x, z - lake.z) < lake.r + 1 || RES3.some(([rx, rz, rr]) => Math.hypot(x - rx, z - rz) < rr + pad);
    // snowy pines
    const veg = vegMaterial({ amp: 0.7 }), pine = pineGeo(31, { H: 12, snow: 0.9, leafCol: '#d8e4dc' }), pine2 = pineGeo(37, { H: 9, snow: 0.75, leafCol: '#d0dcd4' }); areaGeos.push(pine, pine2);
    const pines = scatter(220, 32, (r) => { const x = (r() - 0.5) * 230, z = (r() - 0.5) * 230; if (occupied(x, z, 2.5)) return null;   /* [polish] boughs off the path */ return { x, y: heightAt(x, z) - 0.3, z, s: 0.7 + r() * 0.8, ry: r() * 6 }; });
    dropSteep(pines, 1.15);   // [vis]
    instancedChunks(group, pine, veg, pines.filter((o, i) => i % 3), { cell: 96, maxDist: 160 }); instancedChunks(group, pine2, veg, pines.filter((o, i) => !(i % 3)), { cell: 96, maxDist: 160 });
    pines.forEach(o => { colAddCircle(o.x, o.z, 0.35 * o.s); aoStamp(o.x, o.z, 2.0 * o.s, 0.35); });
    // [polish] no green tufts on the snow: grassField(group, { count: 2200, tile: 44, fade: 20, tint: '#e4e6dc' });   // dry tufts poking through the snow ([polish] frosted, fewer)
    // rocks with snow tops
    const rg = rockGeo(33, 2, 1, 0.75, 1); areaGeos.push(rg);
    const rocks = dropSteep(scatter(110, 33, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, -1.5)) return null; const s = 0.5 + r() * r() * 3; return { x, y: heightAt(x, z) - 0.15 * s, z, s, sy: s * 0.75, ry: r() * 6 }; }));
    instancedChunks(group, rg, mossyRock('frostrock', '#c8d0dc', '#f4f8ff', 1.2), rocks, { cell: 96, maxDist: 150 }); walkRocks(rg, rocks, 0.9); rocks.forEach(o => { if (o.s > 0.8) colAddCircle(o.x, o.z, o.s * 0.9).walk = true; aoStamp(o.x, o.z, o.s * 1.2, 0.4); });
    // ice crystal clusters
    const crystal = crystalGeo(34); areaGeos.push(crystal);
    const crys = scatter(70, 35, (r) => { const x = (r() - 0.5) * 180, z = (r() - 0.5) * 180; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.6 + r() * 1.4, ry: r() * 6 }; });
    dropSteep(crys, 1.15);   // [vis]
    instancedChunks(group, crystal, pbr(null, { color: '#9fd8ff', roughness: 0.05, metalness: 0.1, emissive: '#2a7ab8', emissiveIntensity: 0.7, transparent: true, opacity: 0.85, envMapIntensity: 1.6 }), crys, { cell: 96, maxDist: 150 });
    crys.forEach(o => colAddCircle(o.x, o.z, 0.7 * o.s));
    group.add(glowPoints(crys.filter((c, i) => i % 3 === 0).map(c => ({ p: [c.x, c.y + 1.2 * c.s, c.z], c: '#5ab8ff', s: 2.2 * c.s })), 2));
    // frozen lake surface (glossy)
    { const lg = new THREE.CircleGeometry(lake.r + 2, 48).rotateX(-Math.PI / 2); { const a = lg.attributes.uv.array; for (let i = 0; i < a.length; i++) a[i] *= (lake.r + 2) * 2 * 0.3; }   // [tex] ~3.3 m tiles (was one 30 m tile)
      const lk = new THREE.Mesh(lg, pbr('ice', { color: '#c8e8ff', roughness: 0.6, metalness: 0.0, transparent: true, opacity: 0.85, envMapIntensity: 1.5 })); lk.position.set(lake.x, -0.45, lake.z); shadowHint(lk, false, true); group.add(lk); }
    // ruined watchtowers
    for (const [x, z] of [[34, 36], [-40, -30], [42, -10]]) {
      const y = heightAt(x, z);
      B.add(mats.stone, shaft(x, z, y, 2.6, 3.0, y + 8.5, 14));
      for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; if (k === 3) continue; B.add(mats.stone, wuv(T(box(1.1, 1.0 + (k % 3) * 0.5, 0.7), [x + Math.cos(a) * 2.6, y + 9, z + Math.sin(a) * 2.6], [0, -a, 0]), 0.5)); }
      const sc = setColor(T(cyl(2.7, 2.9, 0.3, 14), [x, y + 8.6, z]), '#ffffff'); B.add(mats.snowcap, wuv(sc, 0.3));
      colAddCircle(x, z, 3.0); aoStamp(x, z, 3.4, 0.5);
    }
    // frontier camp: fences, snow-capped barrels and crates, torches at the boss gate
    {
      const r = rng(41), gl = [];
      fence(B, mats, -6.5, 70, -8, 57, r); fence(B, mats, 6.5, 70, 7.5, 60, r);
      for (const [x, z] of [[36, 31], [-36, -26], [8, 73]]) { const y = heightAt(x, z); barrel(B, mats, x, y, z, r); barrel(B, mats, x + 0.7, y, z + 0.3, r); crate(B, mats, x - 0.9, y, z + 0.2, 0.75, r()); B.add(mats.snowcap, T(cyl(0.29, 0.31, 0.06, 12), [x, y + 0.96, z]), '#ffffff'); colAddCircle(x, z + 0.2, 1.1); aoStamp(x, z + 0.2, 1.4, 0.45); }
      const gz = ARENA.z - ARENA.r - 1.5;
      for (const sx of [-1, 1]) wallTorch(B, mats, sx * 3.0, heightAt(0, gz) + 3.0, gz + 0.85, 0, gl);
      group.add(glowPoints(gl, 1.5));
    }
    // boss arena: ice palace courtyard - pillars of ice with stone bases
    arenaRing(group, B, mats, (Bb, x, y, z, a, r) => {
      Bb.add(mats.stone, wuv(T(box(1.8, 1.2, 1.8), [x, y + 0.5, z], [0, -a, 0]), 0.5));
      const h = 6 + r() * 3; const g = new THREE.CylinderGeometry(0.2, 0.75, h, 6); g.translate(0, h / 2, 0); T(g, [0, 0, 0], [0, r() * 3, (r() - 0.5) * 0.15]); T(g, [x, y + 1.0, z]); setColor(g, '#ffffff'); Bb.add(mats.ice, g);
      const g2 = new THREE.CylinderGeometry(0.1, 0.4, h * 0.6, 5); g2.translate(0, h * 0.3, 0); T(g2, [0, 0, 0], [0.25, r() * 3, 0.2]); T(g2, [x + 0.5, y + 1.0, z]); setColor(g2, '#e0f4ff'); Bb.add(mats.ice, g2);
      aoStamp(x, z, 1.5, 0.4);
    }, pbr(null, { color: '#b8e4ff', roughness: 0.1, metalness: 0.2, emissive: '#1a5a9a', emissiveIntensity: 0.4 }), 77);
    { const rc = new THREE.Mesh(drapedDisc(ARENA.x, ARENA.z, 10), M('MeshBasicMaterial', { map: runeCircleTexture(), color: '#5ab8ff', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })); rc.renderOrder = 3; group.add(rc); }
    // pale throne at the back of the arena
    { const tx = 6.0, tz = ARENA.z - ARENA.r + 3, ty = heightAt(tx, tz) - 0.1; B.add(mats.stone, wuv(T(box(3.6, 0.7, 2.6), [tx, ty + 0.35, tz]), 0.5)); const back = T(new THREE.CylinderGeometry(0.1, 0.9, 5, 6), [tx, ty + 3.0, tz - 0.8]); setColor(back, '#ffffff'); B.add(mats.ice, back); for (const s of [-1, 1]) { const sp = T(new THREE.CylinderGeometry(0.05, 0.45, 3.4, 5), [tx + s * 1.0, ty + 2.2, tz - 0.7], [0, 0, s * 0.2]); setColor(sp, '#e0f4ff'); B.add(mats.ice, sp); } colAddBox(tx, tz, 3.6, 2.6, 0, 0.05); }   // [polish] off the gate axis (it blocked the way to the exit gate)
    B.build(group, { cell: 64 });
    COL.bound = { x: 0, z: -3, r: 92 };
  },
};
// ----------------------------------------------------------------------------------- [u4] FLOOR 4: Drowned Reach
// misty marsh + flooded ruins: shallow water everywhere off the raised causeway, reeds, dead willows, sunken bell towers.
const WATER4 = -0.42;
function mistTexture() {
  return canvasTexture(256, 256, (g, w, h) => {
    const r = rng(77); g.clearRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { const x = r() * w, y = r() * h, rad = 30 + r() * 70; const gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, 'rgba(255,255,255,0.20)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }
    const e = g.createRadialGradient(w / 2, h / 2, w * 0.2, w / 2, h / 2, w / 2); e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = e; g.fillRect(0, 0, w, h);
  });
}
// [perf] murky water: its own small shader (one ripple read, the sky's own colours mirrored, sun glint) instead of the full metal/rough material:
// it fills most of the view in the marsh and is drawn on top of everything below it
function waterPlane(group, y, color, cfg, size = 260) {
  const nt = tex('ice_n'), sk = cfg.sky, C = (c) => new THREE.Color(c), off = new THREE.Vector2();
  const g = new THREE.PlaneGeometry(size, size, 1, 1).rotateX(-Math.PI / 2);
  const m = M('ShaderMaterial', { transparent: true, depthWrite: false, fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), nt: { value: nt }, off: { value: off }, col: { value: C(color) }, hor: { value: C(sk.horizon) }, mid: { value: C(sk.mid) }, top: { value: C(sk.top) }, sunC: { value: C(sk.sunColor) }, sunD: { value: new V3(...sk.sunDir).normalize() } },
    vertexShader: `varying vec3 vW;
#include <fog_pars_vertex>
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `uniform sampler2D nt; uniform vec2 off; uniform vec3 col, hor, mid, top, sunC, sunD; varying vec3 vW;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec3 V = normalize(cameraPosition - vW); vec2 q = texture2D(nt, vec2(vW.x, -vW.z) / 9.0 + off).xy * 2.0 - 1.0; vec3 N = normalize(vec3(q.x * 0.22, 1.0, -q.y * 0.22)), R = reflect(-V, N); R.y = abs(R.y);
  float F = 0.04 + 0.96 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0), sd = max(dot(R, sunD), 0.0);
  vec3 sky = R.y < 0.22 ? mix(hor, mid, R.y / 0.22) : mix(mid, top, smoothstep(0.22, 0.85, R.y));
  sky += sunC * (pow(sd, 6.0) * 0.2 + pow(sd, 48.0) * 0.8 + pow(sd, 500.0) * 14.0);
  gl_FragColor = vec4(col * 1.15 + sky * F * 0.5, 0.88);
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <fog_fragment>
}` });
  m.userData.noShadow = true;
  const w = new THREE.Mesh(g, m); w.position.set(0, y, -3); w.renderOrder = 2; w.name = 'water'; shadowHint(w, false, false); group.add(w);
  animated.push({ update(dt) { off.x = (off.x + dt * 0.006) % 1; off.y = (off.y + dt * 0.004) % 1; } });
  return w;
}
BUILDERS.floor4 = {
  cfg: {
    floor: 4, boss: 'oldsallow', enemies: ['boglurker', 'reedwraith', 'mirefang'],
    sky: { top: '#56686a', mid: '#8a9a92', horizon: '#b4bcaa', bottom: '#4a5444', sunDir: [0.45, 0.22, -0.8], sunColor: '#efe8cc', sunSize: 0.9993, cloud: '#c4cabc', cloudAmt: 0.82, glow: 0.55 },
    fog: { color: '#97a394', near: 12, far: 95 },
    light: { hemiSky: '#d4ded2', hemiGround: '#5a6044', hemiInt: 1.9, sunLight: '#f0e8c8', sunInt: 2.0, sunDir: [0.45, 0.6, -0.6] },
    exposure: 1.08,
    particles: { count: 260, box: 30, h: 5, color: '#d8f0a8', size: 0.035, vel: [0.06, 0.03, 0.03], additive: true, wobble: 0.6 },   // marsh-lights / spores
  },
  async build(group) {
    const cfg = this.cfg; const n = makeNoise(404);
    const lay = floorLayout((x, z) => clamp(n.fbm(x * 0.022, z * 0.022, 4) * 4.6 - 1.25, -1.3, 3.2) + n(x * 0.09, z * 0.09) * 0.3);
    const dryK = (x, z) => Math.max(1 - smooth(2.6, 6.5, pathDist(x, z)), 1 - smooth(10, 14, Math.hypot(x, z - 80)), 1 - smooth(ARENA.r + 1, ARENA.r + 6, Math.hypot(x - ARENA.x, z - ARENA.z)), 1 - smooth(7, 11, Math.hypot(x, z - PORTAL_NZ)), Math.abs(x) < 4.5 && z < ARENA.z - ARENA.r && z > PORTAL_NZ ? 1 : 0);
    const hFn = (x, z) => { const h = lay(x, z); return lerp(h, Math.max(h, 0.12 + n(x * 0.3, z * 0.3) * 0.05), dryK(x, z)); };   // raised causeway: path, camp, arena, portals stay dry
    const ter = buildTerrain({
      size: 230, res: 128, cx: 0, cz: -3, heightFn: hFn, murk: { y: WATER4 - 0.3, color: '#4a4a34' },
      splatFn: (x, z, y, s) => {
        const pd = pathDist(x, z), rock = smooth(0.55, 1.05, s);
        const wet = 1 - smooth(WATER4 - 0.05, WATER4 + 0.4, y);
        const path = (1 - smooth(1.8, 3.6, pd + n(x * 0.3, z * 0.3) * 1.2)) * (1 - rock);
        const moss = (1 - rock) * clamp(0.45 + n(x * 0.07 + 5, z * 0.07) * 1.3, 0, 1);
        const yard = 1 - smooth(ARENA.r - 2, ARENA.r + 1, Math.hypot(x - ARENA.x, z - ARENA.z));   // drowned chapel floor: trampled mud + moss, no reeds
        return [(1 - rock) * (1 - path) * (1 - wet) * (1 - moss * 0.6) * (1 - yard), path + wet * 1.4 + yard * 1.2, rock, moss * (1 - path) * (1 - wet) * 0.9 * (1 - yard * 0.5)];
      },
      layers: [['grass', 0.3], ['dirt', 0.4], ['rock', 0.4], ['moss', 0.35]], tints: [['#c4c094', 1.3], ['#c4b8a0', 1.45], ['#b0b0a6', 1.3], ['#c0c0a0', 1.35]],
      grassFn: (x, z, y, s, w) => (1 - smooth(0.5, 0.9, s)) * (pathDist(x, z) < 3.2 ? 0 : 1) * smooth(ARENA.r - 1, ARENA.r + 2, Math.hypot(x - ARENA.x, z - ARENA.z)) * Math.max(w[0] * 0.75, 1 - smooth(0.05, 0.75, y - WATER4)),
    });
    group.add(ter);
    group.add(mountainRing({}, 51, 250, 25, 70, '#5e6a62', '#9aa69a'));
    group.add(mountainRing({}, 52, 205, 8, 30, '#4a564c', '#8a9688'));
    waterPlane(group, WATER4, '#26342c', cfg);
    const mats = {
      stone: pbr('stonewall', { vertexColors: true, color: '#a8b0a0', normalScale: 1.1 }),
      moss: pbr('moss', { vertexColors: true, color: '#c8d0a8' }),
      wood: pbr('planks', { vertexColors: true, color: '#8a8070' }),
      iron: pbr(null, { color: '#3a3e3a', metalness: 0.8, roughness: 0.55, vertexColors: true }),
      bronze: pbr(null, { color: '#6a7a58', metalness: 0.7, roughness: 0.5, vertexColors: true }),
      rune: M('MeshBasicMaterial', { color: '#8affe0', toneMapped: false }),
      mono: mossyRock('rock', '#a8aca0', '#5a6a32'),
    };
    mats.rune.userData.noShadow = true; mats.timber = mats.wood;
    const B = new Batch();
    floorCommon(group, cfg, B, mats);
    const inside = (x, z) => Math.hypot(x, (z + 3) * 0.92) < 92;
    const props = [];   // reserved footprints (ruins, towers, camp) so trees / rocks never grow through them
    const nearProp = (x, z, pad = 0) => props.some(([px, pz, pr]) => Math.hypot(x - px, z - pz) < pr + pad);
    const occupied = (x, z, pad = 0) => pathDist(x, z) < 4.5 + pad || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 5 + pad || Math.hypot(x, z - 80) < 10 + pad || Math.hypot(x, z - PORTAL_NZ) < 9 + pad || (Math.abs(x) < 6 && z < ARENA.z - ARENA.r && z > ARENA.z - ARENA.r - 14) || nearProp(x, z, pad);
    const ruinSpots = [[-32, 32, 0.5], [30, 20, -0.7], [-24, -14, 1.0], [34, -38, 0.25], [-40, 58, -0.2]];
    ruinSpots.forEach(([x, z]) => props.push([x, z, 9]));
    const towers = [[-44, 18], [40, 50], [46, -14], [-34, -44]];
    towers.forEach(([x, z]) => props.push([x, z, 5.5]));
    props.push([-9, 73, 3], [9, 73, 3], [-28, 44, 3.5]);
    for (let t = 0; t <= 1.001; t += 0.2) props.push([lerp(-6.5, -7.5, t), lerp(70, 58, t), 1.6], [lerp(6.5, 8.0, t), lerp(70, 60, t), 1.6]);   // fences
    // ---------- dead willows (bare, grey) + a few living, drooping willows; reeds + sedge
    const veg = vegMaterial({ amp: 0.5 });
    const dead = deadTreeGeo2(44, { H: 8, col: '#e4e0cc' }), willow = oakGeo(45, { H: 8.5, cards: 70, leafCol: '#c8cc98', spread: 1.3, cardScale: 1.05 });
    areaGeos.push(dead, willow);
    const deads = scatter(95, 46, (r) => { const x = (r() - 0.5) * 200, z = (r() - 0.5) * 200; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.25, z, s: 0.8 + r() * 0.7, ry: r() * 6, rx: (r() - 0.5) * 0.12, rz: (r() - 0.5) * 0.12 }; });
    dropSteep(deads, 1.15);   // [vis]
    const wills = scatter(55, 47, (r) => { const x = (r() - 0.5) * 200, z = (r() - 0.5) * 200; if (!inside(x, z) || occupied(x, z, 1)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.85 + r() * 0.5, sy: 0.7 + r() * 0.2, ry: r() * 6 }; });
    dropSteep(wills, 1.15);   // [vis]
    instancedChunks(group, dead, veg, deads, { cell: 96, maxDist: 110, colorFn: (o, i) => ['#a8a898', '#8e8e80', '#b4b0a0'][i % 3] });
    instancedChunks(group, willow, veg, wills, { cell: 96, maxDist: 110, colorFn: (o, i) => ['#c8c8a0', '#b4bc8c', '#d0c898'][i % 3] });
    deads.forEach(o => { colAddCircle(o.x, o.z, 0.35 * o.s); aoStamp(o.x, o.z, 1.8, 0.45); }); wills.forEach(o => { colAddCircle(o.x, o.z, 0.45 * o.s); aoStamp(o.x, o.z, 2.6, 0.5); });
    grassField(group, { count: 4200, tile: 40, fade: 20, tint: '#a8a488', seed: 41, water: WATER4 });                  // sedge
    grassField(group, { count: 2600, tile: 36, fade: 18, tint: '#b4a884', h: 1.35, w: 0.45, seed: 42, water: WATER4 });   // tall reeds (mostly in the shallows)
    // ---------- mossy boulders (half sunk)
    const rg = rockGeo(43, 2, 1, 0.7, 1); areaGeos.push(rg);
    const rocks = dropSteep(scatter(80, 48, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, -1.5)) return null; const s = 0.5 + r() * r() * 2.4; if (nearProp(x, z, s)) return null; return { x, y: heightAt(x, z) - 0.25 * s, z, s, sy: s * 0.6, ry: r() * 6 }; }));
    instancedChunks(group, rg, mossyRock('rock', '#a8aa9c', '#6a7a3a', 1.3), rocks, { cell: 96, maxDist: 110 });
    walkRocks(rg, rocks, 0.85); rocks.forEach(o => { if (o.s > 0.8) colAddCircle(o.x, o.z, o.s * 0.85).walk = true; aoStamp(o.x, o.z, o.s * 1.2, 0.5); });
    // ---------- flooded ruins + sunken bell towers
    for (const [x, z, rot] of ruinSpots) ruin(B, mats, x, z, rot, rng(x * 11 + z));
    const gl = [];
    for (const [x, z] of towers) {
      const y = heightAt(x, z), r = rng(x * 5 + z * 3), lean = (r() - 0.5) * 0.12;
      const h = 7 + r() * 4;
      const tw = T(cylUV(cyl(2.0, 2.3, h, 14), 0.4), [0, h / 2 - 0.6, 0], [lean, 0, lean * 0.6]); T(tw, [x, y, z]); setColor(tw, '#b0b4a4', 0.5); B.add(mats.stone, tw);
      for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; if (k === 2 || k === 5) continue; const m = wuv(box(0.9, 0.8 + (k % 3) * 0.6, 0.6), 0.5); T(m, [Math.cos(a) * 2.0, h - 0.4, Math.sin(a) * 2.0], [lean, -a, 0]); T(m, [x, y, z]); B.add(mats.stone, m); }
      // the green bronze bell hanging in the open belfry
      const bell = lathe([[0.1, 0.9], [0.32, 0.8], [0.45, 0.45], [0.62, 0.05], [0.66, 0]], 14); T(bell, [x, y + h - 2.3, z]); setColor(bell, '#7a8a68'); B.add(mats.bronze, bell);
      B.add(mats.iron, T(box(3.6, 0.18, 0.18), [x, y + h - 1.35, z]), '#3a3e3a');
      colAddCircle(x, z, 2.3); aoStamp(x, z, 3.0, 0.5);
      gl.push({ p: [x, y + h - 2.0, z], c: '#8affe0', s: 2.2 });
    }
    // ---------- boardwalk + camp at the arrival: planks over the shallows, lanterns
    {
      const r = rng(49);
      for (const [ax, az, bx, bz] of [[-6.5, 70, -7.5, 58], [6.5, 70, 8.0, 60]]) fence(B, mats, ax, az, bx, bz, r);
      for (const [x, z] of [[-9, 73], [9, 73]]) { const y = heightAt(x, z); barrel(B, mats, x, y, z, r); crate(B, mats, x + 0.9, y, z + 0.2, 0.75, r()); colAddCircle(x + 0.3, z, 1.0); aoStamp(x + 0.3, z, 1.3, 0.45); }
      cart(B, mats, -28, heightAt(-28, 44), 44, 2.4, r);
      // marsh-light lanterns on posts along the causeway
      for (let i = 1; i < PATH.length - 1; i++) {
        const [x0, z0] = PATH[i], [x1, z1] = PATH[i + 1], dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
        for (const t of [0.3, 0.75]) {
          const x = x0 + dx * t + dz / L * 3.6, z = z0 + dz * t - dx / L * 3.6, y = heightAt(x, z);
          B.add(mats.wood, T(cylUV(cyl(0.07, 0.09, 2.4, 6), 0.8, true), [x, y + 1.1, z]), '#6a5a48');
          B.add(mats.iron, T(box(0.05, 0.05, 0.5), [x, y + 2.25, z + 0.2]));
          B.add(mats.rune, T(cyl(0.09, 0.07, 0.2, 6), [x, y + 2.05, z + 0.42]));
          gl.push({ p: [x, y + 2.05, z + 0.42], c: '#a8ffd8', s: 1.4 }); colAddCircle(x, z, 0.15);
        }
      }
      const gz = ARENA.z - ARENA.r - 1.5;
      for (const sx of [-1, 1]) wallTorch(B, mats, sx * 3.0, heightAt(0, gz) + 3.0, gz + 0.85, 0, gl);
    }
    group.add(glowPoints(gl, 1.6));
    // ---------- boss arena: drowned chapel — mossy pillars, some still carrying lintels and chains
    arenaRing(group, B, mats, (Bb, x, y, z, a, r) => {
      const h = 4 + r() * 3; const g = monolith(Math.floor(r() * 1000), 1.3 + r() * 0.5, h, 1.0);
      T(g, [0, 0, 0], [(r() - 0.5) * 0.08, -a + Math.PI / 2, (r() - 0.5) * 0.1]); T(g, [x, y - 0.4, z]); Bb.add(mats.mono, g);
      if (r() < 0.4) { const m = monolith(9, 2.6, 0.55, 1.0); T(m, [0, 0, 0], [0, -a + Math.PI / 2, 0]); T(m, [x, y - 0.4 + h, z]); Bb.add(mats.mono, m); }
      aoStamp(x, z, 1.6, 0.5);
    }, mats.iron, 88);
    { const rc = new THREE.Mesh(drapedDisc(ARENA.x, ARENA.z, 10), M('MeshBasicMaterial', { map: runeCircleTexture(), color: '#3ab89a', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false })); rc.renderOrder = 3; group.add(rc); }
    // ---------- ground mist: a few large soft layers hugging the water (one draw call)
    if (!isFast()) {
      const mt = mistTexture(); const mm = M('MeshBasicMaterial', { map: mt, color: '#c8d4c4', transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
      mm.userData.noShadow = true; mm.userData.tex = mt;
      const pg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); areaGeos.push(pg);
      const list = scatter(26, 50, (r) => { const x = (r() - 0.5) * 170, z = (r() - 0.5) * 170; if (!inside(x, z) || pathDist(x, z) < 6) return null; return { x, y: WATER4 + 0.35 + r() * 0.9, z, s: 16 + r() * 14, sy: 1, ry: r() * 6 }; });
      const im = instanced(pg, mm, list); im.renderOrder = 6; shadowHint(im, false, false); group.add(im);
    }
    B.build(group, { cell: 64 });
    COL.bound = { x: 0, z: -3, r: 92 };
  },
};

// ----------------------------------------------------------------------------------- [u4] FLOOR 5: Stormspire Bastion
// ruined fortress on wind-blasted crags under a storm sky; lightning flashes light up the clouds.
BUILDERS.floor5 = {
  cfg: {
    floor: 5, boss: 'caeric', enemies: ['galeharpy', 'stormknight', 'thundergolem'],
    sky: { top: '#1c2230', mid: '#3a4252', horizon: '#68707e', bottom: '#2a2e36', sunDir: [-0.3, 0.25, -0.9], sunColor: '#aab8d4', sunSize: 0.9997, cloud: '#4a5262', cloudAmt: 0.95, glow: 0.35 },
    fog: { color: '#5c6472', near: 16, far: 125 },
    light: { hemiSky: '#b4c0d6', hemiGround: '#4a4c52', hemiInt: 2.1, sunLight: '#d0dcf4', sunInt: 2.2, sunDir: [-0.35, 0.7, -0.6] },
    exposure: 1.18,
    particles: { count: 700, box: 26, h: 12, color: '#b8c8e0', size: 0.026, vel: [0.9, -8.5, 0.35], additive: false, wobble: 0.08 },   // driving rain
  },
  async build(group) {
    const cfg = this.cfg; const n = makeNoise(505);
    const hFn = floorLayout((x, z) => { const pd = pathDist(x, z); return (n.ridge(x * 0.014, z * 0.014, 5) * 22 - 3) * smooth(11, 34, pd) + n.fbm(x * 0.06, z * 0.06, 3) * 1.2 * smooth(4, 9, pd); });   // fortress plateau along the road, crags further out
    const ter = buildTerrain({
      size: 230, res: 128, cx: 0, cz: -3, heightFn: hFn,
      splatFn: (x, z, y, s) => {
        const pd = pathDist(x, z), rock = smooth(0.45, 0.95, s);
        const road = (1 - smooth(1.8, 3.4, pd + n(x * 0.3, z * 0.3) * 0.8)) * (1 - rock);
        const ad = Math.hypot(x - ARENA.x, z - ARENA.z), yard = (1 - smooth(ARENA.r - 1, ARENA.r + 1, ad));
        const dirt = (1 - rock) * clamp(0.3 + n(x * 0.09 + 3, z * 0.09) * 1.2, 0, 1);
        return [(1 - rock) * (1 - road) * (1 - dirt * 0.6) * (1 - yard), road * 1.3 + yard * 1.4, rock * 1.25, dirt * (1 - road) * 0.8];
      },
      layers: [['grass', 0.3], ['cobble', 0.42], ['rock', 0.4], ['dirt', 0.4]], tints: [['#9a9a84', 1.5], '#c8ccd0', ['#a4a6ac', 1.35], ['#9a968c', 1.6]],
      grassFn: (x, z, y, s, w) => (w[0] > 0.45 ? smooth(0.45, 0.8, w[0]) * 0.7 : 0) * (1 - smooth(0.4, 0.8, s)),
    });
    group.add(ter);
    group.add(mountainRing({}, 61, 250, 60, 150, '#2e3440', '#5a6272'));
    group.add(mountainRing({}, 62, 205, 22, 75, '#262a34', '#4e5664'));
    const mats = {
      stone: pbr('stonewall', { vertexColors: true, color: '#b4b6bc', normalScale: 1.15 }),
      crag: mossyRock('rock', '#a8aab0', '#8a9070', 0.45, { top: 'moss', topTint: '#9aa088' }),
      iron: pbr(null, { color: '#3a3e46', metalness: 0.8, roughness: 0.45, vertexColors: true }),
      wood: pbr('planks', { vertexColors: true, color: '#8a8478' }),
      roof: pbr('roof', { vertexColors: true, color: '#7a7c84' }),
      rune: M('MeshBasicMaterial', { color: '#a8d0ff', toneMapped: false }),
    };
    mats.rune.userData.noShadow = true; mats.timber = mats.wood;
    const B = new Batch();
    floorCommon(group, cfg, B, mats);
    const inside = (x, z) => Math.hypot(x, (z + 3) * 0.92) < 92;
    const props = [];
    const nearProp = (x, z, pad = 0) => props.some(([px, pz, pr]) => Math.hypot(x - px, z - pz) < pr + pad);
    const occupied = (x, z, pad = 0) => pathDist(x, z) < 4.5 + pad || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 5 + pad || Math.hypot(x, z - 80) < 10 + pad || Math.hypot(x, z - PORTAL_NZ) < 9 + pad || (Math.abs(x) < 6 && z < ARENA.z - ARENA.r && z > ARENA.z - ARENA.r - 14) || nearProp(x, z, pad);
    const gl = [];
    // ---------- the bastion: broken curtain walls flanking the old road, towers with lightning rods
    const wallSeg = (ax, az, bx, bz, r, hMax = 5) => {
      const L = Math.hypot(bx - ax, bz - az), rot = Math.atan2(bx - ax, bz - az), nB = Math.max(2, Math.floor(L / 1.6));
      for (let i = 0; i < nB; i++) {
        const t = (i + 0.5) / nB, x = lerp(ax, bx, t), z = lerp(az, bz, t), y = heightAt(x, z);
        const hgt = Math.max(0.6, hMax * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.9 + r() * 2.5))));
        const g = wuv(box(1.25, hgt, L / nB + 0.06), 0.5); T(g, [0, 0, 0], [0, rot, 0]); T(g, [x, y + hgt / 2 - 0.4, z]); setColor(g, '#c4c6cc', 0.4); B.add(mats.stone, g);
        if (hgt > hMax * 0.8) { const c = wuv(box(1.45, 0.7, 0.7), 0.5); T(c, [0, 0, 0], [0, rot, 0]); T(c, [x, y + hgt - 0.05, z]); B.add(mats.stone, c); }
        props.push([x, z, 1.6]);
      }
      colAddSeg(ax, az, bx, bz, 0.75);
    };
    const tower = (x, z, r, h = 10) => {
      const y = heightAt(x, z);
      B.add(mats.stone, setColor(shaft(x, z, y, 2.6, 3.0, y + h - 0.6), '#c0c2c8', 0.45));
      for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; if (r() < 0.3) continue; B.add(mats.stone, wuv(T(box(1.2, 1.0 + (k % 2) * 0.5, 0.7), [x + Math.cos(a) * 2.6, y + h - 0.2, z + Math.sin(a) * 2.6], [0, -a, 0]), 0.5)); }
      B.add(mats.iron, T(cyl(0.06, 0.1, 4.5, 6), [x, y + h + 2.0, z]));
      B.add(mats.rune, T(new THREE.SphereGeometry(0.16, 8, 6), [x, y + h + 4.3, z]));
      gl.push({ p: [x, y + h + 4.3, z], c: '#a8d0ff', s: 3.2 });
      colAddCircle(x, z, 3.0); aoStamp(x, z, 3.6, 0.55); props.push([x, z, 4.2]);
    };
    {
      const r = rng(51);
      for (let i = 1; i < PATH.length - 1; i++) {
        const [x0, z0] = PATH[i], [x1, z1] = PATH[i + 1], dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz), nx = dz / L, nz = -dx / L;
        for (const s of [-1, 1]) {
          if ((i + (s > 0 ? 1 : 0)) % 2) continue;   // alternate sides: ruined, not a corridor
          const off = 8.5, t0 = 0.18 + r() * 0.1, t1 = 0.62 + r() * 0.2;
          const ax = x0 + dx * t0 + nx * off * s, az = z0 + dz * t0 + nz * off * s, bx = x0 + dx * t1 + nx * off * s, bz = z0 + dz * t1 + nz * off * s;
          if (Math.hypot(ax, az - 80) < 14 || Math.hypot(bx, bz - 80) < 14) continue;
          wallSeg(ax, az, bx, bz, r);
        }
      }
      for (const [x, z] of [[-34, 40], [30, 8], [-30, -18], [36, -40], [-16, 52]]) tower(x, z, r, 9 + r() * 4);
      // gatehouse ruin over the road near the arrival
      { const gy = Math.max(heightAt(-5.4, 64), heightAt(5.4, 64), heightAt(0, 64)), top = gy + 6.6;   // pillars reach down to the ground, lintel level on top
        for (const s of [-1, 1]) { const x = s * 5.4, z = 64, y = heightAt(x, z) - 0.4, hh = top - y; B.add(mats.stone, setColor(wuv(T(box(2.4, hh, 2.4), [x, y + hh / 2, z]), 0.5), '#c0c2c8', 0.4)); colAddBox(x, z, 2.4, 2.4, 0, 0.05); props.push([x, z, 2.2]); aoBox(x, z, 2.4, 2.4, 0, 0.5); }
        B.add(mats.stone, wuv(T(box(13.2, 1.4, 2.0), [0, top + 0.3, 64]), 0.5)); for (let k = 0; k < 6; k++) B.add(mats.stone, wuv(T(box(1.0, 0.8, 0.6), [-5.5 + k * 2.2, top + 1.4, 63.3]), 0.5)); }
      // supply camp: barrels / crates under a torn awning frame
      for (const [x, z] of [[-9, 74], [9, 72.5]]) { const y = heightAt(x, z); barrel(B, mats, x, y, z, r); barrel(B, mats, x + 0.7, y, z + 0.3, r); crate(B, mats, x - 0.9, y, z + 0.2, 0.75, r()); colAddCircle(x, z + 0.2, 1.1); aoStamp(x, z + 0.2, 1.4, 0.45); props.push([x, z, 2.0]); }
      const gz = ARENA.z - ARENA.r - 1.5;
      for (const sx of [-1, 1]) wallTorch(B, mats, sx * 3.0, heightAt(0, gz) + 3.0, gz + 0.85, 0, gl);
    }
    // ---------- wind-blasted dead trees + jagged crags
    const veg = vegMaterial({ amp: 1.2 }), dead = deadTreeGeo2(52, { H: 6, col: '#e0dcd4' }); areaGeos.push(dead);
    const dts = scatter(60, 53, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, 2.2)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.7 + r() * 0.6, ry: r() * 6, rz: 0.12 + r() * 0.1 }; });   // [polish] pad: leaning trunks cleared the gatehouse pillars/walls
    dropSteep(dts, 1.15);   // [vis]
    instancedChunks(group, dead, veg, dts, { cell: 96, maxDist: 130, colorFn: (o, i) => ['#a0a0a0', '#8a8a8a', '#b0aca4'][i % 3] }); dts.forEach(o => { colAddCircle(o.x, o.z, 0.3 * o.s); aoStamp(o.x, o.z, 1.5, 0.45); });
    const rg = rockGeo(54, 2, 1, 1.0, 1, 0.34); areaGeos.push(rg);
    const rocks = dropSteep(scatter(110, 55, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, -1.0)) return null; const s = 0.6 + r() * r() * 3.2; if (nearProp(x, z, s)) return null; return { x, y: heightAt(x, z) - 0.2 * s, z, s, sy: s * (0.8 + r() * 0.9), ry: r() * 6, rx: (r() - 0.5) * 0.3 }; }));
    instancedChunks(group, rg, mats.crag, rocks, { cell: 96, maxDist: 135 }); walkRocks(rg, rocks, 0.9); rocks.forEach(o => { if (o.s > 0.8) colAddCircle(o.x, o.z, o.s * 0.9).walk = true; aoStamp(o.x, o.z, o.s * 1.2, 0.55); });
    grassField(group, { count: 3600, tile: 42, fade: 20, tint: '#94967e', seed: 57 });
    // ---------- boss arena: the keep's courtyard — crenellated wall blocks, blue storm braziers
    const brz = [];
    arenaRing(group, B, mats, (Bb, x, y, z, a, r) => {
      const h = 5.5 + r() * 2.5; const g = wuv(box(1.7, h, 3.0), 0.5); T(g, [0, 0, 0], [0, -a, 0]); T(g, [x, y + h / 2 - 0.4, z]); setColor(g, '#c4c6cc', 0.45); Bb.add(mats.stone, g);
      for (const o of [-0.9, 0.9]) { const c = wuv(box(1.9, 0.9, 0.9), 0.5); T(c, [0, 0, o], [0, 0, 0]); T(c, [0, 0, 0], [0, -a, 0]); T(c, [x, y + h - 0.4 + 0.45, z]); Bb.add(mats.stone, c); }
      if (r() < 0.35) brz.push([x * 0.9 + ARENA.x * 0.1, z * 0.9 + ARENA.z * 0.1]);
      aoStamp(x, z, 1.8, 0.5);
    }, mats.iron, 99);
    for (const [x, z] of brz) { const y = heightAt(x, z); B.add(mats.iron, T(cyl(0.5, 0.3, 0.6, 8, true), [x, y + 1.3, z])); B.add(mats.iron, T(cyl(0.08, 0.08, 1.1, 6), [x, y + 0.55, z])); B.add(mats.rune, T(new THREE.SphereGeometry(0.4, 10, 6).scale(1, 0.4, 1), [x, y + 1.45, z])); colAddCircle(x, z, 0.5); }
    brz.forEach(([x, z]) => gl.push({ p: [x, heightAt(x, z) + 1.7, z], c: '#8fc0ff', s: 3 }));
    { const rc = new THREE.Mesh(drapedDisc(ARENA.x, ARENA.z, 10), M('MeshBasicMaterial', { map: runeCircleTexture(), color: '#5a8aff', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })); rc.renderOrder = 3; group.add(rc); }
    // ruined throne dais at the back of the courtyard
    { const tx = 6.0, tz = ARENA.z - ARENA.r + 3.2, ty = heightAt(tx, tz) - 0.1; B.add(mats.stone, wuv(T(box(5, 0.6, 3), [tx, ty + 0.3, tz]), 0.5)); B.add(mats.stone, wuv(T(box(1.6, 3.2, 0.6), [tx, ty + 2.1, tz - 0.9]), 0.5)); for (const s of [-1, 1]) B.add(mats.stone, wuv(T(box(0.5, 1.2, 1.4), [tx + s * 0.9, ty + 1.1, tz - 0.3]), 0.5)); colAddBox(tx, tz, 5, 3, 0, 0.05); }   // [polish] off the gate axis (it blocked the way to the exit gate)
    group.add(glowPoints(gl, 2));
    // ---------- storm: lightning flashes (ambient pulse + sky/fog flash + distant bolts) and thunder
    {
      const amb = new THREE.AmbientLight('#b8ccff', 0); group.add(amb);
      const skyU = sky?.material?.uniforms, baseHor = skyU ? skyU.hor.value.clone() : null, baseMid = skyU ? skyU.mid.value.clone() : null, baseTop = skyU ? skyU.top.value.clone() : null;
      const fogC = scene.fog.color.clone(), flashC = new THREE.Color('#c8d8ff');
      const bp = [], bi = []; { let x = 0, z = 0; const N = 14; for (let i = 0; i <= N; i++) { const y = 95 * (1 - i / N); if (i) { x += (Math.random() - 0.5) * 9; z += (Math.random() - 0.5) * 3; } const w = 0.9 + 0.6 * (1 - i / N); bp.push(x - w, y, z, x + w, y, z); if (i < N) { const k = i * 2; bi.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); } } }
      const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bg.setIndex(bi);
      const boltM = M('MeshBasicMaterial', { color: '#dfe8ff', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false, side: THREE.DoubleSide }); boltM.userData.noShadow = true;
      const boltMesh = new THREE.Mesh(bg, boltM); boltMesh.visible = false; boltMesh.frustumCulled = false; boltMesh.renderOrder = 1; shadowHint(boltMesh, false, false); group.add(boltMesh);
      let next = 4 + Math.random() * 6, t = -1, thunder = -1, k = 0;
      animated.push({ update(dt, cam) {
        next -= dt;
        if (next <= 0) {   // new strike somewhere 110-170 m away, facing the camera
          next = 7 + Math.random() * 12; t = 0; const a = Math.random() * Math.PI * 2, d = 110 + Math.random() * 60;
          boltMesh.position.set(cam.x + Math.cos(a) * d, -8, cam.z + Math.sin(a) * d); boltMesh.rotation.y = Math.atan2(cam.x - boltMesh.position.x, cam.z - boltMesh.position.z); boltMesh.scale.x = Math.random() < 0.5 ? -1 : 1;
          thunder = 0.6 + d / 120;
        }
        if (t >= 0) {
          t += dt; const f = t < 0.08 ? 1 : t < 0.16 ? 0.25 : t < 0.24 ? 0.85 : Math.max(0, 1 - (t - 0.24) / 0.5);
          k = f; if (t > 0.8) { t = -1; k = 0; }
          boltMesh.visible = k > 0.05 && t < 0.5; boltM.opacity = k;
          amb.intensity = k * 1.6;
          if (skyU) { skyU.hor.value.copy(baseHor).lerp(flashC, k * 0.45); skyU.mid.value.copy(baseMid).lerp(flashC, k * 0.55); skyU.top.value.copy(baseTop).lerp(flashC, k * 0.35); }
          if (scene.fog) scene.fog.color.copy(fogC).lerp(flashC, k * 0.3);
        }
        if (thunder > 0) { thunder -= dt; if (thunder <= 0) G?.audio?.play?.('thunder', { vol: 0.75 + Math.random() * 0.25 }); }   // [final] real thunder
      } });
    }
    B.build(group, { cell: 64 });
    COL.bound = { x: 0, z: -3, r: 92 };
  },
};
function crystalGeo(seed) {
  const r = rng(seed), parts = [];
  for (let i = 0; i < 5; i++) {
    const h = 0.8 + r() * 1.6, w = 0.15 + r() * 0.2;
    const g = new THREE.CylinderGeometry(0, w, h * 0.25, 6); g.translate(0, h + h * 0.125, 0);
    const b = new THREE.CylinderGeometry(w, w * 0.9, h, 6); b.translate(0, h / 2, 0);
    const m = mergeParts([{ geo: g }, { geo: b }]);
    T(m, [0, 0, 0], [(r() - 0.5) * 0.9, r() * 3, (r() - 0.5) * 0.9]); T(m, [(r() - 0.5) * 0.5, 0, (r() - 0.5) * 0.5]);
    parts.push({ geo: m });
  }
  return mergeParts(parts);
}

// ===================================================================================================== [u3]
// PvP MODE ZONES (data + API). Everything outside the SAFE circles of an area is a PvP zone (only matters in PvP Mode).
//   world.zoneAt(pos) -> 'safe' | 'pvp'      world.zones -> [{x, z, r, name}] safe circles of the current area
//   world.nearestSafe(pos) -> {pos, yaw}     world.showZones(on) -> glowing border ribbon + "PvP ZONE"/"SAFE ZONE" signs
// Every portal also gets a small safe circle automatically (so moved portals stay safe).
const ZONE_DATA = {
  hub: [{ x: 0, z: -1, r: 19, name: 'Emberhold plaza' }],                        // plaza, shops, forge, Rift Gate, spawn; outskirts (19..31 m) = PvP
  floor: [{ x: 0, z: 80, r: 13, name: 'Arrival camp' },                            // spawn + exit portal
    { x: 0, z: -66, r: 20, name: 'Boss arena' }],                                  // boss fights stay PvE (no griefing parties)
};
const PORTAL_SAFE_R = 6.5;
world.zones = [];
let zoneVis = null, zoneMats = null;
function buildZones() {
  const a = world.area || '';
  const base = ZONE_DATA[a] || (a.startsWith('floor') ? ZONE_DATA.floor : [{ x: 0, z: 0, r: 1e5, name: 'Safe' }]);
  world.zones = base.map((z) => ({ ...z }));
  for (const p of world.portals) if (!world.zones.some((z) => Math.hypot(p.pos.x - z.x, p.pos.z - z.z) + PORTAL_SAFE_R <= z.r)) world.zones.push({ x: p.pos.x, z: p.pos.z, r: PORTAL_SAFE_R, name: (p.label || 'Portal') + ' portal' });
  zoneVis = null;
  if (G?.mode === 'pvp') showZones(true);
}
function zoneAt(pos) {
  const zs = world.zones; if (!zs.length) return 'safe';
  for (let i = 0; i < zs.length; i++) { const z = zs[i], dx = pos.x - z.x, dz = pos.z - z.z; if (dx * dx + dz * dz <= z.r * z.r) return 'safe'; }
  return 'pvp';
}
function nearestSafe(pos) {
  let best = null, bd = 1e18;
  const sp = world.spawnPoints[world.area] || world.spawnPoints.default;
  if (sp) { bd = (pos.x - sp.x) ** 2 + (pos.z - sp.z) ** 2; best = { x: sp.x, z: sp.z, yaw: sp.yaw || 0 }; }
  for (const z of world.zones) {
    if (z.r > 1e4) continue;
    const d = (pos.x - z.x) ** 2 + (pos.z - z.z) ** 2;
    if (d < bd) {   // a point inside the circle (a bit in from the centre towards the player), clear of colliders
      const L = Math.sqrt(d) || 1, k = Math.min(z.r * 0.45, 4);
      const p = new V3(z.x + (pos.x - z.x) / L * k, 0, z.z + (pos.z - z.z) / L * k); collide(p, 0.4);
      if (zoneAt(p) === 'safe') { bd = d; best = { x: p.x, z: p.z, yaw: Math.atan2(-(z.x - p.x), -(z.z - p.z)) }; }
    }
  }
  if (!best) return spawn();
  return { pos: new V3(best.x, heightAt(best.x, best.z), best.z), yaw: best.yaw };
}
function zoneMaterials() {
  if (zoneMats) return zoneMats;
  // ribbon: soft red glow at the ground fading up, with faint diagonal hazard stripes
  const c = document.createElement('canvas'); c.width = 64; c.height = 128; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 128, 0, 0); g.addColorStop(0, 'rgba(255,70,40,0.95)'); g.addColorStop(0.08, 'rgba(255,90,50,0.55)'); g.addColorStop(0.45, 'rgba(255,60,40,0.16)'); g.addColorStop(1, 'rgba(255,40,30,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 128);
  x.globalCompositeOperation = 'destination-out'; x.fillStyle = 'rgba(0,0,0,0.35)';
  for (let i = -2; i < 4; i++) { x.beginPath(); x.moveTo(i * 32, 128); x.lineTo(i * 32 + 16, 128); x.lineTo(i * 32 + 16 + 64, 0); x.lineTo(i * 32 + 64, 0); x.fill(); }
  const rt = new THREE.CanvasTexture(c); rt.colorSpace = THREE.SRGBColorSpace; rt.wrapS = THREE.RepeatWrapping;
  const ribbon = new THREE.MeshBasicMaterial({ map: rt, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false, fog: true });
  // signs atlas: row 0 "PvP ZONE" (seen from the safe side), row 1 "SAFE ZONE" (seen from the PvP side), row 2 = dark pole
  const s = document.createElement('canvas'); s.width = 512; s.height = 256; const y = s.getContext('2d');
  const sign = (y0, bg, edge, title, sub) => {
    y.fillStyle = bg; y.strokeStyle = edge; y.lineWidth = 6; y.beginPath(); y.roundRect ? y.roundRect(6, y0 + 6, 500, 100, 18) : y.rect(6, y0 + 6, 500, 100); y.fill(); y.stroke();
    y.textAlign = 'center'; y.textBaseline = 'middle'; y.fillStyle = '#fff4e4'; y.font = '900 46px Georgia, serif'; y.fillText(title, 256, y0 + 44);
    y.font = '700 24px "Segoe UI", Roboto, Arial, sans-serif'; y.fillStyle = edge; y.fillText(sub, 256, y0 + 86);
  };
  sign(0, 'rgba(70,10,10,0.92)', '#ff6a50', '⚔ PvP ZONE', 'Players can attack you past here');
  sign(112, 'rgba(10,46,22,0.92)', '#6ee08a', '🛡 SAFE ZONE', 'No player combat');
  y.fillStyle = '#2b2018'; y.fillRect(0, 226, 512, 30);
  const st = new THREE.CanvasTexture(s); st.colorSpace = THREE.SRGBColorSpace; st.anisotropy = Math.min(16, G?.renderer?.capabilities?.getMaxAnisotropy?.() || 8);   // [polish] was 4 (blurry at grazing angles)
  rt.anisotropy = st.anisotropy;   // [polish]
  const signs = new THREE.MeshStandardMaterial({ map: st, transparent: true, alphaTest: 0.1, roughness: 0.85, metalness: 0, emissive: 0xffffff, emissiveMap: st, emissiveIntensity: 0.35 });
  return (zoneMats = { ribbon, signs });
}
function buildZoneVisuals() {
  const mats = zoneMats || zoneMaterials();
  const rp = [], ru = [], ri = [], sp = [], su = [], si = [];
  const H = 1.4, b = COL.bound;
  const inOther = (px, pz, self) => world.zones.some((z) => z !== self && (px - z.x) ** 2 + (pz - z.z) ** 2 < z.r * z.r);
  const outside = (px, pz) => b && Math.hypot(px - b.x, pz - b.z) > b.r + 1.5;
  const quad = (P, U, I, a, bq, c, d, uv) => { const n = P.length / 3; P.push(...a, ...bq, ...c, ...d); U.push(...uv); I.push(n, n + 1, n + 2, n, n + 2, n + 3); };
  for (const z of world.zones) {
    if (z.r > 1e4) continue;
    const N = Math.max(24, Math.ceil(2 * Math.PI * z.r / 0.8));
    let u = 0, signAcc = 9, prev = null;
    for (let i = 0; i <= N; i++) {
      const a = i / N * Math.PI * 2, px = z.x + Math.cos(a) * z.r, pz = z.z + Math.sin(a) * z.r;
      const ok = !inOther(px, pz, z) && !outside(px, pz);
      const cur = ok ? { x: px, z: pz, y: heightAt(px, pz) + 0.03, a } : null;
      if (cur && prev) {
        const L = Math.hypot(cur.x - prev.x, cur.z - prev.z), u2 = u + L / 1.2;
        quad(rp, ru, ri, [prev.x, prev.y, prev.z], [cur.x, cur.y, cur.z], [cur.x, cur.y + H, cur.z], [prev.x, prev.y + H, prev.z], [u, 0, u2, 0, u2, 1, u, 1]);
        u = u2; signAcc += L;
        if (signAcc > 16) {   // a sign on a pole every ~16 m of border
          signAcc = 0; const ox = Math.cos(a), oz = Math.sin(a);   // outward normal
          const tx = -oz, tz = ox, w = 0.9, h = 0.2, cx = cur.x, cz = cur.z, cy = cur.y + 1.75;
          // face towards the centre (read from inside): PvP ZONE; face outward: SAFE ZONE. 1 cm apart, front faces only
          const fp = (s, v0, v1) => { const dx = -ox * 0.01 * s, dz = -oz * 0.01 * s, k = s;   // s=+1 inward face
            quad(sp, su, si, [cx + dx - tx * w * k, cy - h, cz + dz - tz * w * k], [cx + dx + tx * w * k, cy - h, cz + dz + tz * w * k], [cx + dx + tx * w * k, cy + h, cz + dz + tz * w * k], [cx + dx - tx * w * k, cy + h, cz + dz - tz * w * k], [0, v0, 1, v0, 1, v1, 0, v1]); };
          fp(1, 1 - 112 / 256, 1); fp(-1, 1 - 224 / 256, 1 - 112 / 256);
          // pole (4 thin quads)
          const pr = 0.04, pv0 = 0.01, pv1 = 0.1, y0 = cur.y - 0.1, y1 = cy - h;
          for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]])
            quad(sp, su, si, [cx + ax * pr + ox * 0.03, y0, cz + az * pr + oz * 0.03], [cx + bx * pr + ox * 0.03, y0, cz + bz * pr + oz * 0.03], [cx + bx * pr + ox * 0.03, y1, cz + bz * pr + oz * 0.03], [cx + ax * pr + ox * 0.03, y1, cz + az * pr + oz * 0.03], [0, pv0, 1, pv0, 1, pv1, 0, pv1]);
        }
      }
      prev = cur;
    }
  }
  const grp = new THREE.Group(); grp.name = 'pvpZones';
  const mk = (P, U, I, mat, order) => {
    if (!P.length) return;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals(); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.renderOrder = order; shadowHint(m, false, false); grp.add(m);
  };
  mk(rp, ru, ri, mats.ribbon, 3); mk(sp, su, si, mats.signs, 0);
  return grp;
}
function showZones(on) {
  if (on && !zoneVis && world.group) { zoneVis = buildZoneVisuals(); world.group.add(zoneVis); }
  if (zoneVis) zoneVis.visible = !!on;
}
Object.assign(world, { zoneAt, nearestSafe, showZones, refreshZones: buildZones });
world._debugCol = () => COL;   // [u4] test hook (prop / tree overlap checks)

// =====================================================================================================
world._disposables = [];
const _origDispose = disposeArea;
export async function init(game) {
  G = game; scene = game.scene; renderer = game.renderer;
  game.world = world;
  // open the gate when the boss of this floor dies; refresh portal locks when progress changes
  game.on?.('bossDefeated', (d) => { if (!d || d.floor == null || d.floor === world.cfg?.floor || d.floor === 'floor' + world.cfg?.floor) world.openGate(); setTimeout(refreshPortals, 50); });
  game.on?.('areaChanged', () => refreshPortals());
  game.on?.('itemsChanged', () => refreshPortals());
  return world;
}
export { world, heightAt, collide, makeEnvironment };
export default world;
