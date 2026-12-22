// world.js — Helper 1 (World & Art). Hub (Emberhold) + 3 floors. See docs/RPG_CONTRACT.md "World API".
// Static props are merged per material (few draw calls), repeated props are InstancedMesh, terrain is one splat-blended mesh.
import * as THREE from 'three';
import { tex, ready as texReady, glowTexture, bannerTexture, signTexture, labelTexture, canvasTexture } from './textures.js';
import { mergeParts, buildNPC, buildWeapon } from './models.js';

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
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 12, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
function tri(a, b, c) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c], 3)); g.computeVertexNormals(); return g; }
// rough rock: displaced icosahedron with object-space box UVs
function rockGeo(seed, detail = 1, sx = 1, sy = 0.7, sz = 1, amp = 0.28) {
  const n = makeNoise(seed); const g = new THREE.IcosahedronGeometry(1, detail);
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const d = 1 + amp * n.fbm(x * 1.3 + 5, z * 1.3 + y * 0.9, 3) + 0.08 * n(x * 4, y * 4 + z);
    P.setXYZ(i, x * d * sx, Math.max(y * d * sy, -0.25 * sy), z * d * sz);
  }
  const m = mergeVertices(g); m.computeVertexNormals(); wuv(m, 0.45); return m;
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
  add(material, geo, color) { let e = this.items.get(material.uuid); if (!e) this.items.set(material.uuid, e = { material, parts: [] }); const c = geo.attributes.color; e.parts.push(c ? { geo, vcol: c.array } : { geo, color: color ?? '#ffffff' }); return geo; }
  build(parent) {
    const out = [];
    for (const e of this.items.values()) {
      if (!e.parts.length) continue;
      const g = mergeParts(e.parts, { colors: !!e.material.vertexColors });
      e.parts.forEach(p => p.geo.dispose());
      const m = new THREE.Mesh(g, e.material); m.matrixAutoUpdate = false; m.updateMatrix(); parent.add(m); out.push(m);
    }
    this.items.clear(); return out;
  }
}

// ------------------------------------------------------------------ materials (per area, disposed on unload)
let areaMats = [];
function M(kind, params) { const m = new THREE[kind](params); areaMats.push(m); return m; }
function lambert(map, extra = {}) {
  const o = Object.assign({ map: map ? tex(map, { repeat: extra.repeat }) : null }, map === 'leaves' ? { emissive: '#18260a' } : {}, extra); delete o.repeat;
  if (o.normalMap && typeof o.normalMap === 'string') o.normalMap = tex(o.normalMap);
  return M('MeshLambertMaterial', o);
}
function standard(map, extra = {}) {
  const o = Object.assign({ map: map ? tex(map) : null, roughness: 0.85, metalness: 0 }, extra);
  if (o.normalMap && typeof o.normalMap === 'string') o.normalMap = tex(o.normalMap);
  return M('MeshStandardMaterial', o);
}

// ------------------------------------------------------------------ collision
const COL = { circles: [], segs: [], grid: new Map(), cell: 8, bound: null };
function colReset() { COL.circles = []; COL.segs = []; COL.grid.clear(); COL.bound = null; }
function gkey(ix, iz) { return ix * 73856093 ^ iz * 19349663; }
function colAddCircle(x, z, r) { const c = { x, z, r, on: true }; COL.circles.push(c); gridInsert(c, x - r, z - r, x + r, z + r); return c; }
function colAddSeg(ax, az, bx, bz, r = 0.3) { const s = { ax, az, bx, bz, r, on: true }; COL.segs.push(s); gridInsert(s, Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r); return s; }
// oriented box footprint (cx,cz,w,d,rot) as 4 segments
function colAddBox(cx, cz, w, d, rot = 0, r = 0.05) {
  const c = Math.cos(rot), s = Math.sin(rot), hw = w / 2, hd = d / 2;
  const P = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [cx + x * c + z * s, cz - x * s + z * c]);
  for (let i = 0; i < 4; i++) colAddSeg(P[i][0], P[i][1], P[(i + 1) % 4][0], P[(i + 1) % 4][1], r);
}
function gridInsert(o, x0, z0, x1, z1) {
  const C = COL.cell;
  for (let ix = Math.floor(x0 / C); ix <= Math.floor(x1 / C); ix++) for (let iz = Math.floor(z0 / C); iz <= Math.floor(z1 / C); iz++) {
    const k = gkey(ix, iz); let a = COL.grid.get(k); if (!a) COL.grid.set(k, a = []); a.push(o);
  }
}
let _colStamp = 0;
function collide(pos, radius = 0.3) {
  let hit = false; _colStamp++;
  const C = COL.cell, ix0 = Math.floor((pos.x - radius) / C), ix1 = Math.floor((pos.x + radius) / C), iz0 = Math.floor((pos.z - radius) / C), iz1 = Math.floor((pos.z + radius) / C);
  for (let pass = 0; pass < 2; pass++) {
    for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
      const a = COL.grid.get(gkey(ix, iz)); if (!a) continue;
      for (let i = 0; i < a.length; i++) {
        const o = a[i]; if (!o.on) continue;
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
// heightFn(x,z) -> y ; splatFn(x,z,y,slope) -> [a,b,c,d]
function buildTerrain({ size = 200, res = 128, cx = 0, cz = 0, heightFn, splatFn, layers, macro = 'detail', emissive = null, tint = '#ffffff', tints = null }) {
  TER.size = size; TER.res = res; TER.x0 = cx - size / 2; TER.z0 = cz - size / 2;
  const W = res + 1, H = new Float32Array(W * W);
  const step = size / res;
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) H[j * W + i] = heightFn(TER.x0 + i * step, TER.z0 + j * step);
  TER.h = H;
  const pos = new Float32Array(W * W * 3), spl = new Float32Array(W * W * 4), idx = [];
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, x = TER.x0 + i * step, z = TER.z0 + j * step, y = H[k];
    pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
    const hx = H[j * W + Math.min(i + 1, res)] - H[j * W + Math.max(i - 1, 0)], hz = H[Math.min(j + 1, res) * W + i] - H[Math.max(j - 1, 0) * W + i];
    const slope = Math.hypot(hx, hz) / (2 * step);
    const w = splatFn(x, z, y, slope); const s = w[0] + w[1] + w[2] + (w[3] || 0) || 1;
    spl[k * 4] = w[0] / s; spl[k * 4 + 1] = w[1] / s; spl[k * 4 + 2] = w[2] / s; spl[k * 4 + 3] = (w[3] || 0) / s;
  }
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const a = j * W + i, b = (j + 1) * W + i, c = (j + 1) * W + i + 1, d = j * W + i + 1;
    idx.push(a, b, d, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('splat', new THREE.BufferAttribute(spl, 4));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  const mat = terrainMaterial(layers, macro, emissive, tint, tints);
  const mesh = new THREE.Mesh(g, mat); mesh.matrixAutoUpdate = false; mesh.name = 'terrain';
  return mesh;
}
const TIME = { value: 0 };
function terrainMaterial(layers, macro, emissive, tint, tints) {
  const m = new THREE.MeshLambertMaterial({ color: tint });
  areaMats.push(m);
  const fast = G?.state?.settings?.gfx === 'fast';
  const U = {
    tA: { value: tex(layers[0][0]) }, tB: { value: tex(layers[1][0]) }, tC: { value: tex(layers[2][0]) }, tD: { value: tex((layers[3] || layers[0])[0]) },
    sc: { value: new THREE.Vector4(layers[0][1], layers[1][1], layers[2][1], (layers[3] || layers[0])[1]) },
    tints: { value: (tints || ['#fff', '#fff', '#fff', '#fff']).map(c => new THREE.Color(c)) },
    tM: { value: tex(macro) }, tE: { value: emissive ? tex(emissive.map) : tex(macro) }, eCol: { value: new THREE.Color(emissive ? emissive.color : '#000') }, time: TIME,
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 splat; varying vec4 vSplat; varying vec3 vWP; varying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat; vWP = (modelMatrix * vec4(position,1.0)).xyz; vWN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform sampler2D tA, tB, tC, tD, tM, tE; uniform vec4 sc; uniform vec3 eCol; uniform float time; uniform vec3 tints[4];
varying vec4 vSplat; varying vec3 vWP; varying vec3 vWN;
float lum(vec3 c){ return dot(c, vec3(0.3,0.59,0.11)); }`)
      .replace('#include <map_fragment>', `
vec2 P = vWP.xz;
vec3 cA = texture2D(tA, P*sc.x).rgb;
vec3 cB = texture2D(tB, P*sc.y).rgb;
${fast ? 'vec3 cC = texture2D(tC, P*sc.z).rgb;' : `vec3 an = abs(normalize(vWN));
vec3 cC = mix(texture2D(tC, vWP.zy*sc.z).rgb, texture2D(tC, vWP.xy*sc.z).rgb, step(an.x, an.z));`}
vec3 cD = texture2D(tD, P*sc.w).rgb;
vec4 w = vSplat * (vec4(lum(cA), lum(cB), lum(cC), lum(cD)) + 0.25);
w = w*w*w; w /= max(w.x+w.y+w.z+w.w, 1e-4);
vec3 tc = cA*tints[0]*w.x + cB*tints[1]*w.y + cC*tints[2]*w.z + cD*tints[3]*w.w;
float mac = texture2D(tM, P*0.011).r;
tc *= 0.62 + 0.75*mac;
diffuseColor.rgb *= tc;`)
      .replace('#include <emissivemap_fragment>', emissiveFrag());
    function emissiveFrag() {
      return `{ float e = texture2D(tE, P*sc.w).r; totalEmissiveRadiance += eCol * e * w.w * (0.75 + 0.25*sin(time*1.7 + vWP.x*0.21 + vWP.z*0.17)); }`;
    }
  };
  m.customProgramCacheKey = () => 'terrain' + (fast ? 'f' : 'h');
  return m;
}

// ------------------------------------------------------------------ sky, env, fog, lights, particles
function skyDome(cfg) {
  const g = new THREE.SphereGeometry(270, 40, 20);
  const mat = new THREE.ShaderMaterial({
    uniforms: { mid: { value: new THREE.Color(cfg.mid || new THREE.Color(cfg.horizon).lerp(new THREE.Color(cfg.top), 0.5)) }, top: { value: new THREE.Color(cfg.top) }, hor: { value: new THREE.Color(cfg.horizon) }, bot: { value: new THREE.Color(cfg.bottom || cfg.horizon) },
      sunDir: { value: new V3(...cfg.sunDir).normalize() }, sunCol: { value: new THREE.Color(cfg.sunColor) }, sunSize: { value: cfg.sunSize ?? 0.9994 },
      cloud: { value: tex('detail') }, cloudCol: { value: new THREE.Color(cfg.cloud || '#ffffff') }, cloudAmt: { value: cfg.cloudAmt ?? 0.5 }, time: TIME, glowAmt: { value: cfg.glow ?? 1 } },
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 mid, top, hor, bot, sunDir, sunCol, cloudCol; uniform float sunSize, cloudAmt, time, glowAmt; uniform sampler2D cloud; varying vec3 vD;
void main(){ vec3 d = normalize(vD); float h = d.y;
  float hh = clamp(h, 0.0, 1.0);
  vec3 c = h > 0.0 ? (hh < 0.22 ? mix(hor, mid, smoothstep(0.0, 0.22, hh)) : mix(mid, top, smoothstep(0.22, 0.85, hh))) : mix(hor, bot, clamp(-h*4.0,0.0,1.0));
  float sd = max(dot(d, sunDir), 0.0);
  c += sunCol * (pow(sd, 6.0)*0.35 + pow(sd, 48.0)*0.6) * glowAmt;
  c += sunCol * smoothstep(sunSize, sunSize+0.0004, sd) * 3.0;
  if (h > 0.0) { vec2 uv = d.xz / (h + 0.12) * 0.22 + vec2(time*0.002, time*0.001);
    float n = texture2D(cloud, uv).r * 0.65 + texture2D(cloud, uv*2.7 + 0.3).r * 0.35;
    float cl = smoothstep(1.0 - cloudAmt*0.62, 1.05 - cloudAmt*0.3, n) * smoothstep(0.0, 0.12, h);
    vec3 cc = mix(cloudCol, sunCol*1.2, pow(sd, 4.0)*0.6);
    c = mix(c, cc, cl*0.85); }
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
  const n = makeNoise(seed), seg = 160, pos = [], col = [], idx = [];
  const cN = new THREE.Color(colNear), cF = new THREE.Color(colFar);
  for (let i = 0; i <= seg; i++) {
    const a = i / seg * Math.PI * 2, x = Math.cos(a), z = Math.sin(a);
    const hh = hMin + (hMax - hMin) * clamp(0.5 + 0.7 * n.ridge(x * 2.2 + 3, z * 2.2, 5) - 0.35, 0, 1.2);
    const mask = cfg.mask ? cfg.mask(a) : 1;
    pos.push(x * radius, -30, z * radius, x * radius, -30 + (hh + 30) * mask, z * radius);
    col.push(cN.r, cN.g, cN.b, cF.r, cF.g, cF.b);
    if (i < seg) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  const m = new THREE.Mesh(g, M('MeshBasicMaterial', { vertexColors: true, fog: false, side: THREE.DoubleSide }));
  m.renderOrder = 1e5; m.frustumCulled = false; return m;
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
  const sp = new THREE.Mesh(new THREE.PlaneGeometry(60, 30), pm); sp.position.copy(new V3(...cfg.sunDir).normalize().multiplyScalar(150)); sp.lookAt(0, 0, 0); es.add(sp);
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
  const { w, d } = o, floors = o.floors || 2, fh = 3.0, base = 0.8;
  const parts = [];   // [material, geo]
  const push = (m, g) => parts.push([m, g]);
  // stone plinth
  push(mats.stone, wuv(T(box(w + 0.3, base + 0.6, d + 0.3), [0, (base - 0.6) / 2, 0]), 0.5));
  // ground floor: stone or plaster
  const gStone = o.stoneGround ?? r() < 0.45;
  push(gStone ? mats.stone : mats.plaster, wuv(T(box(w, fh, d), [0, base + fh / 2, 0]), gStone ? 0.5 : 0.35));
  let top = base + fh;
  const jet = 0.35;
  for (let f = 1; f < floors; f++) {
    const ww = w + jet * 2 * f * 0.6, dd = d + jet * 2 * f * 0.6;
    push(mats.plaster, wuv(T(box(ww, fh - 0.3, dd), [0, top + (fh - 0.3) / 2, 0]), 0.35));
    // floor beam band
    push(mats.timber, wuv(T(box(ww + 0.12, 0.26, dd + 0.12), [0, top + 0.05, 0]), 0.6));
    // posts + braces on front/back & sides
    const hgt = fh - 0.3, y0 = top + 0.15;
    for (const side of [1, -1]) {
      const zf = side * (dd / 2 + 0.03);
      const np = Math.max(2, Math.round(ww / 1.6));
      for (let i = 0; i <= np; i++) { const x = -ww / 2 + ww * i / np; push(mats.timber, wuv(T(box(0.18, hgt, 0.1), [x, y0 + hgt / 2, zf]), 0.6)); }
      push(mats.timber, wuv(T(box(ww, 0.16, 0.1), [0, y0 + hgt * 0.45, zf]), 0.6));
      // diagonal braces in end bays
      for (const sx of [-1, 1]) { const bx = sx * (ww / 2 - ww / np / 2); const L = Math.hypot(ww / np, hgt * 0.45); push(mats.timber, wuv(T(box(0.14, L, 0.08), [bx, y0 + hgt * 0.22, zf], [0, 0, sx * Math.atan2(ww / np, hgt * 0.45)]), 0.6)); }
      const xs = side * (ww / 2 + 0.03);
      const nd = Math.max(2, Math.round(dd / 1.6));
      for (let i = 0; i <= nd; i++) { const z = -dd / 2 + dd * i / nd; push(mats.timber, wuv(T(box(0.1, hgt, 0.18), [xs, y0 + hgt / 2, z]), 0.6)); }
      push(mats.timber, wuv(T(box(0.1, 0.16, dd), [xs, y0 + hgt * 0.45, 0]), 0.6));
    }
    // windows (upper floor)
    const nwin = Math.max(1, Math.round(ww / 2.4));
    for (let i = 0; i < nwin; i++) {
      const x = -ww / 2 + ww * (i + 0.5) / nwin;
      for (const side of [1, -1]) {
        push(mats.window, T(box(0.7, 0.9, 0.06), [x, y0 + hgt * 0.62, side * (dd / 2 + 0.05)]));
        push(mats.timber, wuv(T(box(0.9, 0.12, 0.16), [x, y0 + hgt * 0.62 - 0.5, side * (dd / 2 + 0.08)]), 0.6));
      }
    }
    top += fh - 0.3;
    if (f === floors - 1) { o._tw = ww; o._td = dd; }
  }
  const tw = o._tw || w, td = o._td || d;
  // ground floor door + windows (front)
  push(mats.door, wuv(T(box(1.2, 2.2, 0.08), [o.doorX ?? 0, base + 1.1, d / 2 + 0.04]), 0.5));
  push(mats.timber, wuv(T(box(1.5, 0.2, 0.18), [o.doorX ?? 0, base + 2.28, d / 2 + 0.06]), 0.6));
  for (const sx of [-1, 1]) {
    if (w > 4.2) { push(mats.window, T(box(0.8, 1.0, 0.06), [sx * w * 0.3, base + 1.6, d / 2 + 0.04])); push(mats.timber, wuv(T(box(1.0, 0.12, 0.2), [sx * w * 0.3, base + 1.05, d / 2 + 0.08]), 0.6)); }
  }
  // roof (ridge along z or x)
  const ridgeZ = o.ridgeZ ?? (r() < 0.5);
  const span = ridgeZ ? tw : td, len = (ridgeZ ? td : tw) + 0.9, rh = span * (o.pitch || 0.62), ov = 0.5;
  const slopeL = Math.hypot(span / 2 + ov, rh * (span / 2 + ov) / (span / 2));
  const ang = Math.atan2(rh, span / 2);
  for (const s of [1, -1]) {
    const g = wuv(box(slopeL, 0.16, len), 0.5, true);
    T(g, [0, 0, 0], [0, 0, -s * ang]);
    T(g, [s * (span / 2 + ov - Math.cos(ang) * slopeL / 2) * 1, top + rh - Math.sin(ang) * slopeL / 2 + 0.08, 0]);
    if (!ridgeZ) T(g, [0, 0, 0], [0, Math.PI / 2, 0]);
    push(mats.roof, g);
  }
  // gables
  for (const s of [1, -1]) {
    const zz = s * (ridgeZ ? td / 2 : tw / 2);
    let g = tri([-span / 2, top, 0], [span / 2, top, 0], [0, top + rh, 0]);
    if (s < 0) g = tri([span / 2, top, 0], [-span / 2, top, 0], [0, top + rh, 0]);
    T(g, [0, 0, zz]); if (!ridgeZ) T(g, [0, 0, 0], [0, Math.PI / 2, 0]);
    wuv(g, 0.35); push(mats.plaster, g);
    // gable timber
    let k = T(box(0.14, rh * 0.9, 0.1), [0, top + rh * 0.45, zz + s * 0.03]); if (!ridgeZ) T(k, [0, 0, 0], [0, Math.PI / 2, 0]); push(mats.timber, wuv(k, 0.6));
  }
  push(mats.timber, wuv(T(box(0.22, 0.22, len + 0.1), [0, top + rh + 0.06, 0], [0, ridgeZ ? 0 : Math.PI / 2, 0]), 0.6));
  // chimney
  if (o.chimney ?? r() < 0.7) {
    const cx = (r() - 0.5) * span * 0.5, cz = (r() - 0.5) * len * 0.5;
    const ch = T(box(0.8, rh + 1.6, 0.8), [ridgeZ ? cx : cz, top + (rh + 1.6) / 2 + 0.3, ridgeZ ? cz : cx]);
    push(mats.stone, wuv(ch, 0.5)); push(mats.stone, wuv(T(box(1.0, 0.2, 1.0), [ridgeZ ? cx : cz, top + rh + 2.0, ridgeZ ? cz : cx]), 0.5));
    o._chimney = [ridgeZ ? cx : cz, top + rh + 2.2, ridgeZ ? cz : cx];
  }
  // place in world
  const y = o.y ?? 0;
  for (const [m, g] of parts) { T(g, [0, 0, 0], [0, o.rot || 0, 0]); T(g, [o.x, y, o.z]); B.add(m, g); }
  colAddBox(o.x, o.z, w + 0.4, d + 0.4, o.rot || 0, 0.05);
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

// gate that opens upward. bars across width w, height h. returns Object3D with userData {open(), isOpen}
function gateObject(w, h, mat, seg) {
  const grp = new THREE.Group(); const parts = [];
  const n = Math.max(4, Math.round(w / 0.32));
  for (let i = 0; i <= n; i++) { const g = cyl(0.05, 0.05, h, 6); T(g, [-w / 2 + w * i / n, h / 2, 0]); parts.push({ geo: g }); const tip = new THREE.ConeGeometry(0.08, 0.25, 6); T(tip, [-w / 2 + w * i / n, -0.1, 0], [Math.PI, 0, 0]); parts.push({ geo: tip }); }
  for (const y of [0.4, h * 0.5, h - 0.2]) { const g = box(w + 0.1, 0.12, 0.12); T(g, [0, y, 0]); parts.push({ geo: g }); }
  const mesh = new THREE.Mesh(mergeParts(parts), mat); grp.add(mesh);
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

// spatially chunked instancing: better frustum culling + optional distance culling (grass)
const distCull = [];
function instancedChunks(group, geo, mat, list, { cell = 80, maxDist = 0, colorFn = null } = {}) {
  const chunks = new Map();
  for (const o of list) { const k = Math.floor(o.x / cell) + ',' + Math.floor(o.z / cell); let a = chunks.get(k); if (!a) chunks.set(k, a = []); a.push(o); }
  const out = [];
  for (const a of chunks.values()) {
    const im = instanced(geo, mat, a, colorFn); im.userData.sharedGeo = true; group.add(im); out.push(im);
    if (maxDist) { const c = im.boundingSphere.center; distCull.push({ obj: im, x: c.x, z: c.z, r2: (maxDist + im.boundingSphere.radius) ** 2 }); }
  }
  geo.userData.chunked = true; areaGeos.push(geo);
  return out;
}
// ---------- vegetation geometry (built once per area) ----------
function broadleafTree(seed, { trunkCol = '#ffffff', leafCol = '#ffffff', height = 7, blobs = 7 } = {}) {
  const r = rng(seed); const n = makeNoise(seed);
  const trunk = []; const leaves = [];
  // trunk with root flare
  const tg = new THREE.CylinderGeometry(0.28, 0.5, height * 0.62, 9, 6, true);
  const P = tg.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const y = P.getY(i) + height * 0.31, x = P.getX(i), z = P.getZ(i);
    const flare = 1 + 0.9 * Math.pow(1 - clamp(y / 1.2, 0, 1), 2.5) * (0.6 + 0.4 * Math.abs(Math.sin(Math.atan2(z, x) * 2.5)));
    const bend = Math.sin(y * 0.4) * 0.25;
    P.setXYZ(i, x * flare + bend, y, z * flare);
  }
  tg.computeVertexNormals(); trunk.push({ geo: tg });
  // branches
  for (let b = 0; b < 4; b++) {
    const a = b / 4 * Math.PI * 2 + r(); const y0 = height * (0.42 + r() * 0.15); const L = height * 0.32;
    const g = new THREE.CylinderGeometry(0.07, 0.16, L, 6, 1, true); g.translate(0, L / 2, 0);
    T(g, [Math.sin(bendAt(y0)) * 0, y0, 0], [Math.cos(a) * 0.9, 0, Math.sin(a) * 0.9]);
    trunk.push({ geo: g });
  }
  function bendAt() { return 0; }
  // canopy blobs
  for (let i = 0; i < blobs; i++) {
    const a = r() * Math.PI * 2, rr = i === 0 ? 0 : height * (0.16 + r() * 0.16);
    const cy = height * (0.72 + r() * 0.18) - rr * 0.25;
    const s = height * (0.2 + r() * 0.09) * (i === 0 ? 1.35 : 1);
    const g = new THREE.IcosahedronGeometry(1, 1); const q = g.attributes.position;
    for (let k = 0; k < q.count; k++) { const x = q.getX(k), y = q.getY(k), z = q.getZ(k); const d = 1 + 0.22 * n(x * 2 + i * 3, z * 2 + y * 2); q.setXYZ(k, x * d * s, y * d * s * 0.78, z * d * s); }
    const gm = mergeVertices(g); gm.computeVertexNormals(); T(gm, [Math.cos(a) * rr, cy, Math.sin(a) * rr]); wuv(gm, 0.35);
    // AO: darker underneath and toward the centre
    const pp = gm.attributes.position, nn = gm.attributes.normal, col = new Float32Array(pp.count * 3); const c = new THREE.Color(leafCol);
    for (let k = 0; k < pp.count; k++) { const ao = clamp(0.45 + 0.55 * (nn.getY(k) * 0.5 + 0.5) + (pp.getY(k) - height * 0.6) * 0.06, 0.3, 1.1); col[k * 3] = c.r * ao; col[k * 3 + 1] = c.g * ao; col[k * 3 + 2] = c.b * ao; }
    gm.setAttribute('color', new THREE.BufferAttribute(col, 3));
    leaves.push({ geo: gm, vcol: col });
  }
  trunk.forEach(t => { wuv(t.geo, 0.8, true); });
  return { trunk: mergeParts(trunk), leaves: mergeParts(leaves, { colors: true }) };
}
function pineTree(seed, { height = 9, snow = false, leafCol = '#ffffff' } = {}) {
  const r = rng(seed);
  const trunk = new THREE.CylinderGeometry(0.12, 0.32, height * 0.5, 7, 1, true); trunk.translate(0, height * 0.25, 0); wuv(trunk, 0.8, true);
  const tiers = []; const n = 5; const c = new THREE.Color(leafCol), sc = new THREE.Color('#f4f8ff');
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1); const rad = lerp(height * 0.27, height * 0.07, t), h = height * lerp(0.32, 0.2, t), y = height * lerp(0.18, 0.78, t);
    const g = new THREE.ConeGeometry(rad, h, 9, 2, true); const P = g.attributes.position;
    for (let k = 0; k < P.count; k++) { const yy = P.getY(k); if (yy < -h * 0.4) { const a = Math.atan2(P.getZ(k), P.getX(k)); const dr = 1 + 0.18 * Math.sin(a * 5 + i * 2); P.setX(k, P.getX(k) * dr); P.setZ(k, P.getZ(k) * dr); P.setY(k, yy - 0.18 * Math.abs(Math.sin(a * 4.5 + i))); } }
    g.computeVertexNormals(); T(g, [0, y + h / 2, 0], [0, r() * 6, 0]); wuv(g, 0.45);
    const col = new Float32Array(P.count * 3);
    for (let k = 0; k < P.count; k++) { const up = g.attributes.normal.getY(k); const top = clamp((P.getY(k) - y) / h, 0, 1); let cc = c.clone().multiplyScalar(0.55 + 0.5 * top); if (snow && up > 0.05) cc.lerp(sc, clamp((up - 0.05) * 2.5 + (k % 3 === 0 ? 0.3 : 0), 0, 0.92)); col.set([cc.r, cc.g, cc.b], k * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); tiers.push({ geo: g, vcol: col });
  }
  return { trunk, leaves: mergeParts(tiers, { colors: true }) };
}
function grassTuft(seed, col1, col2, blades = 7, h = 0.45) {
  const r = rng(seed), pos = [], col = [], c1 = new THREE.Color(col1), c2 = new THREE.Color(col2);
  for (let i = 0; i < blades; i++) {
    const a = r() * Math.PI * 2, d = r() * 0.12, x = Math.cos(a) * d, z = Math.sin(a) * d, w = 0.025 + r() * 0.02, hh = h * (0.6 + r() * 0.6);
    const ba = r() * Math.PI, bx = Math.cos(ba) * w, bz = Math.sin(ba) * w, lean = 0.12 + r() * 0.15;
    const tx = x + Math.cos(a) * lean, tz = z + Math.sin(a) * lean;
    pos.push(x - bx, 0, z - bz, x + bx, 0, z + bz, tx, hh, tz);
    col.push(c1.r, c1.g, c1.b, c1.r, c1.g, c1.b, c2.r, c2.g, c2.b);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // normals pointing up-ish for soft lighting
  const nor = []; for (let i = 0; i < pos.length / 3; i++) nor.push(0, 1, 0); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  return g;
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

// ------------------------------------------------------------------ the world API object
const world = {
  area: null, group: null, portals: [], npcs: [], enemySpawns: [], bossArena: null,
  heightAt, collide, load, update, spawn,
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
    });
    (world.npcs || []).forEach(n => n.model?.dispose?.());
  }
  (world._disposables || []).forEach(w => { try { w.dispose(); } catch (e) { } }); world._disposables = [];
  areaMats.forEach(m => m.dispose()); areaMats = [];
  areaGeos.forEach(g => g.dispose());
  animated.length = 0; distCull.length = 0; colReset(); TER.h = null;
  world.portals = []; world.npcs = []; world.enemySpawns = []; world.bossArena = null; world.group = null; sky = null; partSys = null;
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
  world.lights = lights(cfg.light, group);
  scene.environment = makeEnvironment(Object.assign({}, cfg.sky, { sunColor: cfg.sky.sunColor, groundEnv: cfg.light.hemiGround }));
  if (renderer) { renderer.toneMappingExposure = cfg.exposure ?? 1.0; }
  await builder.build(group);
  await texReady(10000);           // textures stream in behind the loading fade (no black terrain on arrival)
  if (seq !== loadSeq) return;
  if (cfg.particles && G?.state?.settings?.gfx !== 'fast') { partSys = particles(cfg.particles); group.add(partSys); }
  scene.add(group);
  world.area = areaId;
  refreshPortals();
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
  for (let i = 0; i < distCull.length; i++) { const d = distCull[i], dx = d.x - _cam.x, dz = d.z - _cam.z; d.obj.visible = dx * dx + dz * dz < d.r2; }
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
    light: { hemiSky: '#a9c1e0', hemiGround: '#6a4a34', hemiInt: 1.05, sunLight: '#ffc890', sunInt: 2.3, sunDir: [-0.55, 0.42, 0.8] },
    exposure: 1.0,
    particles: { count: 260, box: 40, h: 10, color: '#ffd9a0', size: 0.05, vel: [0.15, 0.05, 0.1], additive: true, wobble: 0.8 },
  },
  async build(group) {
    const n = makeNoise(11), r = rng(2024);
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
      layers: [['grass', 0.3], ['dirt', 0.3], ['rock', 0.1], ['cobble', 0.42]],
    });
    group.add(ter);
    // ---------- mountains + valley haze ring
    group.add(mountainRing({}, 3, 255, 40, 110, '#9a7a70', '#d8a888'));
    group.add(mountainRing({}, 7, 225, 10, 55, '#6a5450', '#b08a78'));
    // far valley floor (beyond the terrain) so the view from the cliff has no void
    { const fg = new THREE.RingGeometry(60, 260, 48, 1).rotateX(-Math.PI / 2); const fm = lambert('grass', { color: '#8a9a6a', repeat: [40, 40] }); const far = new THREE.Mesh(fg, fm); far.position.set(0, -52, 20); far.renderOrder = -1; group.add(far); }
    // ---------- materials
    const mats = {
      stone: lambert('stonewall', { normalMap: 'stonewall_n', vertexColors: true, color: '#f0e0c8' }),
      plaster: lambert('plaster', { vertexColors: true }),
      timber: lambert('planks', { color: '#a08070', vertexColors: true }),
      roof: lambert('roof', { normalMap: 'roof_n', vertexColors: true }),
      door: lambert('planks', { color: '#8a6040' }),
      window: M('MeshLambertMaterial', { color: '#3a2a1a', emissive: '#ff9a40', emissiveIntensity: 0.45 }),
      iron: standard(null, { color: '#3a3a3e', metalness: 0.8, roughness: 0.45 }),
      gold: standard(null, { color: '#d8a040', metalness: 1, roughness: 0.3 }),
      wood: lambert('wood', { vertexColors: true }),
      cloth: lambert('fabric', { vertexColors: true, side: THREE.DoubleSide }),
      rune: M('MeshBasicMaterial', { color: '#ffb35a', toneMapped: false }),
      rock: lambert('rock', { normalMap: 'rock_n', vertexColors: true, color: '#d8d0c4' }),
    };
    const B = new Batch();
    // ---------- houses around the plaza (ring), facing the centre
    const ring = [
      { a: -2.55, d: 24, w: 7, dd: 6, floors: 3 }, { a: -2.15, d: 23, w: 6, dd: 6 }, { a: -1.75, d: 24, w: 7.5, dd: 6.5, floors: 3 },
      { a: -1.3, d: 25, w: 6, dd: 6 }, { a: -0.9, d: 24, w: 7, dd: 6, floors: 3 }, { a: -0.55, d: 23, w: 6.5, dd: 6 },
      { a: -3.3, d: 23, w: 6.5, dd: 6 }, { a: 0.2, d: 22, w: 6, dd: 5.5 }, { a: 2.85, d: 22, w: 6, dd: 5.5 }, { a: 0.62, d: 21, w: 5.5, dd: 5 }, { a: 2.5, d: 21, w: 5.5, dd: 5 },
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
      colAddSeg(ax, az, bx, bz, 0.8);
    }
    for (const i of [0, 5, 9, 14]) {
      const [x, z] = wallPts[i], y = heightAt(x, z);
      B.add(mats.stone, wuv(T(cyl(2.4, 2.7, 10, 14), [x, y + 3, z]), 0.4));
      const roofG = new THREE.ConeGeometry(3.1, 4, 14); wuv(roofG, 0.5); T(roofG, [x, y + 10, z]); B.add(mats.roof, roofG);
      colAddCircle(x, z, 2.7);
    }
    // ---------- plaza: central Barter Stone + notice board, benches, well
    {
      const st = monolith(41, 1.1, 2.3, 0.7); T(st, [0, 0.3, 0], [0, 0.4, 0]); B.add(mats.rock, st);
      for (const s of [1, -1]) B.add(mats.rune, T(box(0.06, 0.9, 0.02), [s * 0.18 * Math.cos(0.4) + 0.36 * Math.sin(0.4), 1.4, -s * 0.18 * Math.sin(0.4) + 0.36 * Math.cos(0.4) - 0.02], [0, 0.4, 0]));
      const base = wuv(T(cyl(1.6, 1.8, 0.4, 16), [0, 0.2, 0]), 0.5); setColor(base, '#cfc6b8'); B.add(mats.rock, base);
      // board on posts
      const bx = 0, bz = 2.2;
      for (const s of [-1, 1]) B.add(mats.timber, wuv(T(box(0.16, 2.4, 0.16), [bx + s * 1.0, 1.2, bz]), 0.6));
      B.add(mats.timber, wuv(T(box(2.4, 0.12, 0.5), [bx, 2.45, bz], [0.25, 0, 0]), 0.6));
      const board = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.1), M('MeshLambertMaterial', { map: signTexture(['Barter Stone', 'Trades · Duels · Parties'], { bg: '#6b4a2c' }) }));
      board.position.set(bx, 1.55, bz + 0.09); group.add(board);
      B.add(mats.timber, wuv(T(box(2.0, 1.25, 0.1), [bx, 1.55, bz]), 0.6));
      colAddCircle(0, 0, 1.6); colAddSeg(-1.1, bz, 1.1, bz, 0.12);
      world.npcs.push({ id: 'barter', role: 'barter', name: 'Barter Stone', pos: new V3(0, 0, 0), obj: board, interactPos: new V3(0, 0, 3.2), model: null });
    }
    // lanterns (posts around the plaza) + braziers
    const glows = [];
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2 + 0.31; if (Math.abs(a - Math.PI * 0.5) < 0.25) continue;
      const x = Math.cos(a) * 15.2, z = Math.sin(a) * 15.2;
      lanternPost(B, mats, x, heightAt(x, z), z, glows);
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
    // ---------- cliff edge balustrade + overlook (south)
    {
      const pts = []; for (let i = 0; i <= 12; i++) { const x = -24 + i * 4; let z = 17.2; for (; z < 26; z += 0.25) if (heightAt(x, z + 1.0) < -0.6) break; pts.push([x, z]); }
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; const L = Math.hypot(bx - ax, bz - az), rot = Math.atan2(bx - ax, bz - az);
        const y = Math.max(heightAt(ax, az), heightAt(bx, bz));
        const rail = wuv(box(0.45, 0.22, L + 0.3), 0.5); T(rail, [0, 0, 0], [0, rot, 0]); T(rail, [(ax + bx) / 2, y + 1.0, (az + bz) / 2]); B.add(mats.stone, rail);
        const wl = wuv(box(0.5, 0.5, L + 0.3), 0.5); T(wl, [0, 0, 0], [0, rot, 0]); T(wl, [(ax + bx) / 2, y + 0.0, (az + bz) / 2]); B.add(mats.stone, wl);
        for (let k = 0; k < 5; k++) { const t = (k + 0.5) / 5; const b = lathe([[0.1, 0], [0.13, 0.08], [0.07, 0.3], [0.1, 0.55], [0.12, 0.7], [0.1, 0.78]]); T(b, [lerp(ax, bx, t), y + 0.12, lerp(az, bz, t)]); wuv(b, 0.5); B.add(mats.stone, b); }
        B.add(mats.stone, wuv(T(box(0.6, 1.3, 0.6), [ax, y + 0.5, az]), 0.5));
        colAddSeg(ax, az, bx, bz, 0.35);
      }
      // overlook lanterns at the ends of the balustrade
      for (const [x, z] of [pts[0], pts[pts.length - 1], pts[6]]) { glows.push({ p: [x, heightAt(x, z) + 1.6, z], s: 1.2 }); B.add(mats.iron, T(cyl(0.12, 0.16, 0.35, 6), [x, heightAt(x, z) + 1.35, z])); }
    }
    // ---------- valley below: forest, river glint, distant village lights
    {
      const vals = scatter(150, 77, (rr) => { const x = (rr() - 0.5) * 210, z = 28 + rr() * 100; const y = heightAt(x, z); if (y > -38) return null; return { x, y: y - 0.3, z, s: 0.8 + rr() * 0.8, ry: rr() * 6 }; });
      const tg = broadleafTree(5, { height: 9, blobs: 3, leafCol: '#c8dca8' });
      const trunkM = lambert('bark', { color: '#8a7a6a' }), leafM = lambert('leaves', { vertexColors: true });
      instancedChunks(group, tg.trunk, trunkM, vals, { cell: 80 }); instancedChunks(group, tg.leaves, leafM, vals, { cell: 80 });
      areaGeos.push(tg.trunk, tg.leaves);
    }
    // ---------- trees/planters on the plaza + flowers
    {
      const spots = [[-6.5, 11], [6.5, 11], [-17, -12], [17, -12]];
      const tg = broadleafTree(9, { height: 5.5, blobs: 6, leafCol: '#e8f4c0' });
      const trunkM = lambert('bark'), leafM = windMaterial(lambert('leaves', { vertexColors: true }), 0.012);
      const list = spots.map(([x, z], i) => ({ x, y: heightAt(x, z) + 0.45, z, s: 1, ry: i }));
      group.add(instanced(tg.trunk, trunkM, list)); group.add(instanced(tg.leaves, leafM, list)); areaGeos.push(tg.trunk, tg.leaves);
      for (const [x, z] of spots) { const y = heightAt(x, z); B.add(mats.stone, wuv(T(cyl(1.3, 1.4, 0.55, 14), [x, y + 0.27, z]), 0.5)); colAddCircle(x, z, 1.3); }
    }
    // ---------- grass tufts outside cobbles
    {
      const tufts = scatter(1600, 31, (rr) => { const x = (rr() - 0.5) * 70, z = -32 + rr() * 52; const d = Math.hypot(x, z); if (d < 16.5 || (Math.abs(x) < 3 && z > 0) || Math.abs(z + 2) < 2.6) return null; const y = heightAt(x, z); if (y < -1 || y > 8) return null; return { x, y, z, s: 0.7 + rr() * 0.6, ry: rr() * 6 }; });
      const gg = grassTuft(3, '#2c4a16', '#9aae4a'); areaGeos.push(gg);
      instancedChunks(group, gg, windMaterial(M('MeshLambertMaterial', { vertexColors: true, side: THREE.DoubleSide }), 0.12), tufts, { cell: 20, maxDist: 40 });
    }
    // chimney smoke-ish glow + forge glow
    group.add(glowPoints(glows, 1.2));
    // banners on poles around the gate
    banners(group, [[-6.5, -11.5, '#7a1f1f', 'flame'], [6.5, -11.5, '#7a1f1f', 'flame'], [-9.5, 14.3, '#1f3f6a', 'gate'], [9.5, 14.3, '#1f3f6a', 'gate']], B, mats);
    B.build(group);
    // town boundary: keep players on the plateau
    COL.bound = { x: 0, z: -1, r: 31 };
  },
};
const areaGeos = [];   // shared-per-area geometries used by instanced meshes (disposed with the area via traverse)

function lathe(profile, seg = 10) { return new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(p[0], p[1])), seg); }
function lanternPost(B, mats, x, y, z, glows) {
  B.add(mats.iron, T(cyl(0.07, 0.1, 3.2, 8), [x, y + 1.6, z]));
  B.add(mats.iron, T(cyl(0.22, 0.26, 0.25, 8), [x, y + 0.12, z]));
  B.add(mats.iron, T(box(0.05, 0.05, 0.7), [x, y + 3.1, z + 0.3]));
  // lantern cage
  B.add(mats.iron, T(new THREE.ConeGeometry(0.24, 0.22, 6), [x, y + 3.25, z + 0.6]));
  B.add(mats.rune, T(cyl(0.13, 0.11, 0.32, 6), [x, y + 2.98, z + 0.6]));
  for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + Math.PI / 4; B.add(mats.iron, T(box(0.025, 0.36, 0.025), [x + Math.cos(a) * 0.15, y + 2.98, z + 0.6 + Math.sin(a) * 0.15])); }
  glows.push({ p: [x, y + 2.98, z + 0.6], s: 1.5 });
}
function banners(group, list, B, mats) {
  for (const [x, z, col, emb] of list) {
    const y = heightAt(x, z);
    B.add(mats.timber, wuv(T(cyl(0.08, 0.1, 5.5, 8), [x, y + 2.75, z]), 0.6));
    B.add(mats.gold, T(new THREE.SphereGeometry(0.13, 10, 8), [x, y + 5.55, z]));
    B.add(mats.timber, wuv(T(box(1.4, 0.08, 0.08), [x, y + 5.15, z]), 0.6));
    const g = new THREE.PlaneGeometry(1.2, 2.6, 4, 8); const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) { const yy = P.getY(i); if (yy < -1.0) { const xx = P.getX(i); P.setY(i, yy + Math.abs(xx) * 0.0 - (1 - Math.abs(xx) / 0.6) * -0.0 + (Math.abs(xx) < 0.05 ? 0.35 : 0)); } }
    g.translate(0, -1.3, 0);
    const m = new THREE.Mesh(g, windMaterial(M('MeshLambertMaterial', { map: bannerTexture(col, '#d9a441', emb), side: THREE.DoubleSide }), 0.04));
    m.material.userData.tex = m.material.map;
    m.position.set(x, y + 5.1, z + 0.06); m.lookAt(0, y + 5.1, 0); group.add(m);
    colAddCircle(x, z, 0.15);
  }
}
function riftGate(group, B, mats, x, z, glows) {
  const y = heightAt(x, z);
  // dais steps
  B.add(mats.stone, wuv(T(cyl(6.2, 6.6, 0.3, 32), [x, y + 0.15, z]), 0.5));
  B.add(mats.stone, wuv(T(cyl(5.2, 5.6, 0.3, 32), [x, y + 0.45, z]), 0.5));
  const top = y + 0.6;
  // ring of wedge stones
  const R = 3.3, N = 18;
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2; if (Math.sin(a) < -0.86) continue;   // open at the bottom (ground)
    const g = box(1.2, 0.95, 1.0); wuv(g, 0.5);
    T(g, [0, 0, 0], [0, 0, a + Math.PI / 2]); T(g, [x + Math.cos(a) * R, top + R + Math.sin(a) * R, z - 2.2]); setColor(g, i % 2 ? '#c8bca8' : '#a89c8a'); B.add(mats.stone, g);
    // glowing rune insets on the front
    const rg = box(0.45, 0.25, 0.05); T(rg, [0, 0, 0], [0, 0, a + Math.PI / 2]); T(rg, [x + Math.cos(a) * R, top + R + Math.sin(a) * R, z - 1.68]); B.add(mats.rune, rg);
  }
  // keystone + pillars
  B.add(mats.stone, wuv(T(box(1.6, 1.4, 1.3), [x, top + R * 2 + 0.3, z - 2.2]), 0.5));
  for (const s of [-1, 1]) {
    B.add(mats.stone, wuv(T(box(1.4, 3.6, 1.4), [x + s * (R + 0.4), top + 1.8, z - 2.2]), 0.5));
    B.add(mats.stone, wuv(T(box(1.7, 0.4, 1.7), [x + s * (R + 0.4), top + 0.2, z - 2.2]), 0.5));
    colAddBox(x + s * (R + 0.4), z - 2.2, 1.5, 1.5, 0, 0.05);
    glows.push({ p: [x + s * (R + 1.6), top + 2.2, z - 1.2], s: 1.6 });
    lanternBrazier(B, mats, x + s * (R + 1.6), top, z - 1.2);
  }
  colAddSeg(x - R, z - 2.2, x + R, z - 2.2, 0.5);
  // swirling portal surface
  const disc = new THREE.Mesh(new THREE.CircleGeometry(R - 0.45, 48), swirlMaterial('#ff7a2a', '#ffd27a'));
  disc.position.set(x, top + R, z - 2.2); disc.renderOrder = 5; group.add(disc);
  glows.push({ p: [x, top + R, z - 2.0], c: '#ff9a4a', s: 7 });
  // portal pads (floor 1..3) in front of the gate
  const floors = [['floor1', 'Mossfall Wilds', '#6fd36a', 'I'], ['floor2', 'Cindervale', '#ff7a2a', 'II'], ['floor3', 'Rimeholt Peaks', '#8fd8ff', 'III']];
  floors.forEach(([id, name, col, num], i) => {
    const px = x + (i - 1) * 3.6, pz = z + 3.0, py = top;
    B.add(mats.stone, wuv(T(cyl(1.25, 1.35, 0.2, 24), [px, py + 0.1, pz]), 0.5));
    const pv = portalVisual(col, 1.0, { colH: 2.6 }); pv.group.position.set(px, py + 0.2, pz); group.add(pv.group);
    const lab = sprite(`${num} · ${name}`, null, col, 0.32); lab.position.set(px, py + 2.9, pz); group.add(lab);
    world.portals.push({ pos: new V3(px, py, pz), radius: 1.0, target: id, label: name, visual: pv, labelObj: lab });
    animated.push({ update(dt) { pv.ring.rotation.y += dt * 0.25; } });
  });
}
function lanternBrazier(B, mats, x, y, z) {
  B.add(mats.iron, T(cyl(0.06, 0.06, 1.8, 6), [x, y + 0.9, z]));
  B.add(mats.iron, T(cyl(0.38, 0.22, 0.35, 10, true), [x, y + 1.95, z]));
  B.add(mats.rune, T(new THREE.SphereGeometry(0.28, 10, 6), [x, y + 1.98, z], [0, 0, 0], [1, 0.45, 1]));
}
function stall(group, B, mats, s, glows) {
  const y = heightAt(s.x, s.z);
  const face = s.x < 0 ? Math.PI / 2 : -Math.PI / 2;     // counter faces the plaza centre
  const c = Math.cos(face), sn = Math.sin(face);
  const L = (lx, lz) => [s.x + lx * c + lz * sn, s.z - lx * sn + lz * c];   // local -> world (local +z = toward plaza)
  const add = (m, g, lx, ly, lz, rot = 0) => { T(g, [0, 0, 0], [0, face + rot, 0]); const [wx, wz] = L(lx, lz); T(g, [wx, y + ly, wz]); B.add(m, g); return g; };
  // counter
  add(mats.timber, wuv(box(3.6, 1.0, 0.8), 0.6), 0, 0.5, 1.0);
  add(mats.wood, wuv(box(3.8, 0.1, 1.0), 0.6), 0, 1.05, 1.0);
  // posts + awning
  for (const sx of [-1.8, 1.8]) for (const sz of [-1.2, 1.4]) add(mats.timber, wuv(box(0.16, 3.0, 0.16), 0.6), sx, 1.5, sz);
  const aw = new THREE.PlaneGeometry(4.2, 3.2, 8, 1); aw.rotateX(-Math.PI / 2 + 0.32);
  const stripes = new Float32Array(aw.attributes.position.count * 3); const c1 = new THREE.Color(s.color), c2 = new THREE.Color('#efe3cc');
  for (let i = 0; i < aw.attributes.position.count; i++) { const k = Math.floor((aw.attributes.position.getX(i) + 2.1) / 0.525 + 0.001); const cc = (k % 2) ? c1 : c2; stripes.set([cc.r, cc.g, cc.b], i * 3); }
  const awG = aw.toNonIndexed(); // flat-coloured stripes
  const sc = new Float32Array(awG.attributes.position.count * 3);
  for (let t = 0; t < awG.attributes.position.count; t += 3) { let mx = 0; for (let k = 0; k < 3; k++) mx += awG.attributes.position.getX(t + k); mx /= 3; const kk = Math.floor((mx + 2.1) / 0.525); const cc = (kk % 2) ? c1 : c2; for (let k = 0; k < 3; k++) sc.set([cc.r, cc.g, cc.b], (t + k) * 3); }
  awG.setAttribute('color', new THREE.BufferAttribute(sc, 3)); wuv(awG, 0.6);
  add(mats.cloth, awG, 0, 3.0, 0.15);
  // sign board over the stall
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.65), M('MeshLambertMaterial', { map: signTexture([s.name], { w: 512, h: 128, font: 'bold 50px Georgia, serif' }) }));
  const [sx, sz] = L(0, 1.75); sign.position.set(sx, y + 3.45, sz); sign.rotation.y = face; group.add(sign);
  add(mats.timber, wuv(box(2.8, 0.8, 0.08), 0.6), 0, 3.45, 1.7);
  // lantern hanging at the corner
  { const [lx, lz] = L(1.75, 1.45); glows.push({ p: [lx, y + 2.45, lz], s: 1.2 }); B.add(mats.rune, T(cyl(0.1, 0.08, 0.24, 6), [lx, y + 2.45, lz])); B.add(mats.iron, T(new THREE.ConeGeometry(0.16, 0.14, 6), [lx, y + 2.63, lz])); }
  // collision: counter + back
  { const [cx, cz] = L(0, 1.0); colAddBox(cx, cz, 3.8, 0.9, face, 0.05); }
  for (const sx2 of [-1.8, 1.8]) { const [px, pz] = L(sx2, 1.4); colAddCircle(px, pz, 0.15); }
  // props per shop
  if (s.role === 'forge') {
    // stone forge with glowing coals + anvil + chimney
    add(mats.stone, wuv(box(1.6, 1.0, 1.2), 0.5), 1.0, 0.5, -0.5);
    add(mats.rune, box(1.2, 0.08, 0.8), 1.0, 1.02, -0.5);
    add(mats.stone, wuv(box(1.0, 4.0, 0.9), 0.5), 1.0, 3.0, -0.8);
    const [fx, fz] = L(1.0, -0.5); glows.push({ p: [fx, y + 1.2, fz], c: '#ff6a1a', s: 2.6 });
    const anv = [box(0.7, 0.22, 0.28), box(0.3, 0.3, 0.2), box(0.5, 0.12, 0.36)];
    add(mats.iron, anv[0], -0.7, 0.95, 0.2); add(mats.iron, anv[1], -0.7, 0.7, 0.2); add(mats.iron, anv[2], -0.7, 0.5, 0.2);
    add(mats.wood, wuv(cyl(0.3, 0.34, 0.45, 10), 0.6), -0.7, 0.22, 0.2);
    const fl = new THREE.PointLight('#ff7a2a', 6, 9, 2); fl.position.set(fx, y + 1.6, fz); group.add(fl);
    animated.push({ update() { fl.intensity = 5 + Math.sin(TIME.value * 13) * 0.6 + Math.sin(TIME.value * 7.3) * 0.8; } });
  } else if (s.role === 'weaponShop' || s.role === 'beginnerShop') {
    // weapon rack with real weapons from the shop list (merged into batches)
    add(mats.timber, wuv(box(2.4, 0.12, 0.12), 0.6), 0, 1.7, -0.9);
    add(mats.timber, wuv(box(2.4, 0.12, 0.12), 0.6), 0, 0.5, -0.9);
    const ids = (G?.data?.SHOPS?.[s.role === 'weaponShop' ? 'weapons' : 'beginner'] || []).filter(id => G.data.ITEMS[id]?.kind === 'weapon').slice(0, 5);
    const defs = ids.length ? ids.map(id => G.data.ITEMS[id]) : ['sword', 'axe', 'greatsword', 'dagger'].map((t, i) => ({ id: 'rack' + i, type: t, rarity: s.role === 'weaponShop' ? 'rare' : 'common' }));
    defs.forEach((d, i) => {
      const w = buildWeapon(d); const lx = -0.95 + i * (1.9 / Math.max(1, defs.length - 1));
      const wl = L(lx, -0.82); w.group.position.set(wl[0], y + (d.type === 'spear' ? 0.25 : d.type === 'dagger' ? 1.0 : 0.62), wl[1]);
      w.group.rotation.set(0, face + 0.15, 0); w.group.scale.setScalar(d.type === 'spear' ? 0.9 : 1);
      group.add(w.group); w.group.updateMatrixWorld(true);
      w.group.traverse(o => { if (o.isMesh) { o.matrixAutoUpdate = false; } });
      world._disposables.push(w);
    });
    // crates & barrels for the outfitter
    if (s.role === 'beginnerShop') { add(mats.wood, wuv(box(0.7, 0.7, 0.7), 0.6), -2.4, 0.35, 0.5, 0.3); add(mats.wood, wuv(cyl(0.35, 0.35, 0.9, 12), 0.6), -2.3, 0.45, -0.5); }
  } else if (s.role === 'armorShop') {
    // two armour stands (torso + pauldrons) + shields on the back wall
    for (const lx of [-1.0, 0.8]) {
      add(mats.timber, wuv(box(0.08, 1.6, 0.08), 0.6), lx, 0.8, -0.7);
      add(mats.iron, new THREE.SphereGeometry(0.32, 12, 10).scale(1, 1.35, 0.7), lx, 1.45, -0.7);
      add(mats.iron, new THREE.SphereGeometry(0.16, 10, 8), lx - 0.32, 1.78, -0.7); add(mats.iron, new THREE.SphereGeometry(0.16, 10, 8), lx + 0.32, 1.78, -0.7);
      add(mats.cloth, setColor(cyl(0.3, 0.38, 0.5, 12), '#1f3f6a'), lx, 0.95, -0.7);
    }
    for (const lx of [-1.4, 0, 1.4]) { const sh = cyl(0.42, 0.42, 0.06, 16); sh.rotateX(Math.PI / 2); add(mats.wood, setColor(wuv(sh, 0.6), lx === 0 ? '#c8a060' : '#7a2a24'), lx, 2.25, -1.1); add(mats.gold, new THREE.SphereGeometry(0.1, 8, 6), lx, 2.25, -1.06); }
  }
  // NPC behind the counter
  const npc = buildNPC(s.role);
  const [nx, nz] = L(0, 0.15); npc.root.position.set(nx, y, nz); npc.root.rotation.y = face; group.add(npc.root);
  const [ix, iz] = L(0, 2.3);
  world.npcs.push({ id: s.role, role: s.role, name: s.npc, shop: s.name, pos: new V3(nx, y + 1.6, nz), obj: npc.root, interactPos: new V3(ix, y, iz), model: npc });
  const lab = sprite(s.npc, s.name, '#ffe2a8', 0.3); lab.position.set(nx, y + 2.35, nz); group.add(lab);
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
function floorLayout(fn) {
  // common height shaping: flat path/arena/spawn, walls at the rim
  return (x, z) => {
    let h = fn(x, z);
    const pd = pathDist(x, z);
    const ad = Math.hypot(x - ARENA.x, z - ARENA.z);
    const flat = Math.max(1 - smooth(3, 9, pd), 1 - smooth(ARENA.r + 2, ARENA.r + 8, ad), 1 - smooth(6, 12, Math.hypot(x, z - 80)), 1 - smooth(4, 9, Math.hypot(x, z + 90)));
    const base = 0;
    h = lerp(h, base + (h - base) * 0.15, flat);
    // rim
    const rr = Math.hypot(x * 1.0, (z + 3) * 0.92);
    h += smooth(84, 104, rr) * 26;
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
  B.add(mats.stone, wuv(T(cyl(1.4, 1.55, 0.25, 24), [ex, ey + 0.1, ez]), 0.5));
  const pv = portalVisual('#ffb35a', 1.1); pv.group.position.set(ex, ey + 0.24, ez); group.add(pv.group);
  const lab = sprite('Return to Emberhold', null, '#ffe2a8', 0.34); lab.position.set(ex, ey + 3.0, ez); group.add(lab);
  world.portals.push({ pos: new V3(ex, ey, ez), radius: 1.1, target: 'hub', label: 'Emberhold', visual: pv, labelObj: lab });
  animated.push({ update(dt) { pv.ring.rotation.y += dt * 0.25; } });
  // arch over the exit portal
  for (const s of [-1, 1]) B.add(mats.stone, wuv(T(box(0.8, 4.2, 0.8), [ex + s * 2.2, ey + 2.1, ez + 0.6]), 0.5));
  B.add(mats.stone, wuv(T(box(5.4, 0.8, 1.0), [ex, ey + 4.5, ez + 0.6]), 0.5));
  colAddCircle(ex - 2.2, ez + 0.6, 0.6); colAddCircle(ex + 2.2, ez + 0.6, 0.6);
  // next-floor portal behind the boss gate (or back to hub after the last floor)
  const nz = ARENA.z - ARENA.r - 8, ny = heightAt(0, nz);
  const next = f < 3 ? 'floor' + (f + 1) : 'hub';
  const nname = f < 3 ? ['Mossfall Wilds', 'Cindervale', 'Rimeholt Peaks'][f] : 'Emberhold';
  const ncol = f < 3 ? ['#6fd36a', '#ff7a2a', '#8fd8ff'][f] : '#ffb35a';
  B.add(mats.stone, wuv(T(cyl(1.4, 1.55, 0.25, 24), [0, ny + 0.1, nz]), 0.5));
  const nv = portalVisual(ncol, 1.1); nv.group.position.set(0, ny + 0.24, nz); group.add(nv.group);
  const nl = sprite(f < 3 ? `Floor ${f + 1} · ${nname}` : 'Return to Emberhold', null, ncol, 0.34); nl.position.set(0, ny + 3.0, nz); group.add(nl);
  world.portals.push({ pos: new V3(0, ny, nz), radius: 1.1, target: next, label: nname, visual: nv, labelObj: nl });
  animated.push({ update(dt) { nv.ring.rotation.y += dt * 0.25; } });
  world.enemySpawns = floorSpawns(cfg.enemies, 100 + f);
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
  for (const s of [-1, 1]) { B.add(mats.stone, wuv(T(box(1.4, 6.5, 1.6), [s * 3.0, gy + 3.25, gz]), 0.5)); colAddCircle(s * 3.0, gz, 0.9); }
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
      layers: [['grass', 0.3], ['dirt', 0.32], ['rock', 0.12], ['moss', 0.3]],
    });
    group.add(ter);
    group.add(mountainRing({}, 21, 250, 30, 95, '#6f8a76', '#a9c0b0'));
    group.add(mountainRing({}, 22, 200, 10, 45, '#4f6a52', '#8ea892'));
    const mats = {
      stone: lambert('stonewall', { normalMap: 'stonewall_n', vertexColors: true, color: '#c8d0b8' }),
      moss: lambert('moss', { vertexColors: true }),
      wood: lambert('planks', { vertexColors: true }),
      iron: standard(null, { color: '#3a3a3e', metalness: 0.8, roughness: 0.5 }),
      rune: M('MeshBasicMaterial', { color: '#9dffa0', toneMapped: false }),
      mono: mossyRock('rock', 'rock_n', '#b8b4a4', '#5a7a2a'),
    };
    const B = new Batch();
    floorCommon(group, cfg, B, mats);
    const occupied = (x, z, pad = 0) => pathDist(x, z) < 4.5 + pad || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 5 + pad || Math.hypot(x, z - 80) < 10 + pad || Math.abs(x) < 6 && z < ARENA.z - ARENA.r && z > ARENA.z - ARENA.r - 14;
    // ---------- trees: broadleaf + tall pines
    const inside = (x, z) => Math.hypot(x, (z + 3) * 0.92) < 92;
    const oaks = scatter(130, 5, (r) => { const x = (r() - 0.5) * 200, z = (r() - 0.5) * 200; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.8 + r() * 0.6, ry: r() * 6 }; });
    const pines = scatter(110, 6, (r) => { const x = (r() - 0.5) * 230, z = (r() - 0.5) * 230; if (occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.3, z, s: 0.9 + r() * 0.7, ry: r() * 6 }; });
    const oak = broadleafTree(12, { height: 8.5, blobs: 5, leafCol: '#e0f0b8' });
    const pine = pineTree(13, { height: 13, leafCol: '#b8d0a0' });
    areaGeos.push(oak.trunk, oak.leaves, pine.trunk, pine.leaves);
    const bark = lambert('bark', { normalMap: 'bark_n' }), leafM = windMaterial(lambert('leaves', { vertexColors: true }), 0.008);
    instancedChunks(group, oak.trunk, bark, oaks, { maxDist: 150 }); instancedChunks(group, oak.leaves, leafM, oaks, { maxDist: 150, colorFn: (o, i) => ['#ffffff', '#e8f0c8', '#d8e8b0', '#f0e0a0'][i % 4] });
    instancedChunks(group, pine.trunk, bark, pines, { maxDist: 150 }); instancedChunks(group, pine.leaves, lambert('leaves', { vertexColors: true, color: '#b0c8a0' }), pines, { maxDist: 150 });
    oaks.forEach(o => colAddCircle(o.x, o.z, 0.55 * o.s)); pines.forEach(o => colAddCircle(o.x, o.z, 0.35 * o.s));
    // ---------- rocks (mossy)
    const rocks = scatter(120, 7, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, -1.5)) return null; const s = 0.5 + r() * r() * 2.6; return { x, y: heightAt(x, z) - 0.1 * s, z, s, sy: s * (0.6 + r() * 0.4), ry: r() * 6 }; });
    const rg = rockGeo(3, 1, 1, 0.75, 1); areaGeos.push(rg);
    const rockM = mossyRock('rock', 'rock_n', '#9a9a8a', '#5a7a2a');
    instancedChunks(group, rg, rockM, rocks, { maxDist: 140 }); rocks.forEach(o => { if (o.s > 0.8) colAddCircle(o.x, o.z, o.s * 0.9); });
    // ---------- ferns / grass
    const fern = fernGeo(4, '#2a4a16', '#7aa040'); areaGeos.push(fern);
    const ferns = scatter(450, 8, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || pathDist(x, z) < 2.5) return null; return { x, y: heightAt(x, z), z, s: 0.6 + r() * 0.8, ry: r() * 6 }; });
    instancedChunks(group, fern, windMaterial(M('MeshLambertMaterial', { vertexColors: true, side: THREE.DoubleSide }), 0.06), ferns, { cell: 30, maxDist: 55 });
    const gg = grassTuft(9, '#24401a', '#9aae4a', 8, 0.5); areaGeos.push(gg);
    const tufts = scatter(G?.state?.settings?.gfx === 'fast' ? 2500 : 5000, 9, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || pathDist(x, z) < 1.8 || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r - 2) return null; return { x, y: heightAt(x, z), z, s: 0.6 + r() * 0.7, ry: r() * 6 }; });
    instancedChunks(group, gg, windMaterial(M('MeshLambertMaterial', { vertexColors: true, side: THREE.DoubleSide }), 0.12), tufts, { cell: 20, maxDist: 38 });
    // ---------- ruins: broken walls + columns along the way
    const ruinSpots = [[-30, 30, 0.4], [26, 18, -0.6], [-20, -12, 1.1], [32, -36, 0.2], [-38, 56, -0.3]];
    for (const [x, z, rot] of ruinSpots) ruin(B, mats, x, z, rot, rng(x * 7 + z));
    // ---------- boss arena: standing stones + roots
    arenaRing(group, B, mats, (Bb, x, y, z, a, r) => {
      const h = 3.5 + r() * 3.5; const g = monolith(Math.floor(r() * 1000), 1.5 + r() * 0.6, h, 0.9);
      T(g, [0, 0, 0], [(r() - 0.5) * 0.1, -a + Math.PI / 2, (r() - 0.5) * 0.12]); T(g, [x, y - 0.4, z]); Bb.add(mats.mono, g);
      if (r() < 0.35) { const m = monolith(7, 2.6, 0.6, 1.0); T(m, [0, 0, 0], [0, -a + Math.PI / 2, 0]); T(m, [x, y - 0.4 + h, z]); Bb.add(mats.mono, m); }
    }, mats.iron, 55);
    // glowing rune circle in the arena floor
    { const rc = new THREE.Mesh(new THREE.CircleGeometry(9, 48).rotateX(-Math.PI / 2), M('MeshBasicMaterial', { map: runeCircleTexture(), color: '#4a8a3a', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })); rc.position.set(ARENA.x, heightAt(ARENA.x, ARENA.z) + 0.05, ARENA.z); rc.renderOrder = 3; group.add(rc); }
    // ---------- mushrooms glowing (instanced small) + fireflies via particles
    const mush = mushroomGeo(); areaGeos.push(mush);
    const ms = scatter(160, 10, (r) => { const x = (r() - 0.5) * 180, z = (r() - 0.5) * 180; if (!inside(x, z) || pathDist(x, z) < 2) return null; return { x, y: heightAt(x, z), z, s: 0.5 + r() * 0.9, ry: r() * 6 }; });
    instancedChunks(group, mush, M('MeshLambertMaterial', { vertexColors: true, emissive: '#3a5a20', emissiveIntensity: 0.6 }), ms, { cell: 40, maxDist: 50 });
    B.build(group);
    COL.bound = { x: 0, z: -3, r: 92 };
  },
};
function mossyRock(map, nmap, base, moss) {   // rock with moss on upward faces (shader tweak)
  const m = lambert(map, { normalMap: nmap, color: base });
  const mc = new THREE.Color(moss);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.mossCol = { value: mc };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvUp = normalize((modelMatrix * vec4(objectNormal,0.0)).xyz).y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vUp; uniform vec3 mossCol;').replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb = mix(diffuseColor.rgb, mossCol * (0.6 + diffuseColor.g), smoothstep(0.45, 0.75, vUp + (diffuseColor.r - 0.35)));');
  };
  m.customProgramCacheKey = () => 'mossy';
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
function fernGeo(seed, c1, c2) {
  const r = rng(seed), pos = [], col = [], a1 = new THREE.Color(c1), a2 = new THREE.Color(c2);
  for (let f = 0; f < 6; f++) {
    const a = f / 6 * Math.PI * 2 + r() * 0.5, L = 0.5 + r() * 0.3, segs = 5;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const p = t => [Math.cos(a) * L * t, Math.sin(t * Math.PI * 0.8) * 0.35 * L + t * 0.1, Math.sin(a) * L * t];
      const w = t => 0.09 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.05));
      const P0 = p(t0), P1 = p(t1), px = -Math.sin(a), pz = Math.cos(a);
      const q = [[P0[0] - px * w(t0), P0[1], P0[2] - pz * w(t0)], [P0[0] + px * w(t0), P0[1], P0[2] + pz * w(t0)], [P1[0] + px * w(t1), P1[1], P1[2] + pz * w(t1)], [P1[0] - px * w(t1), P1[1], P1[2] - pz * w(t1)]];
      pos.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
      const c0 = a1.clone().lerp(a2, t0), cc1 = a1.clone().lerp(a2, t1);
      col.push(c0.r, c0.g, c0.b, c0.r, c0.g, c0.b, cc1.r, cc1.g, cc1.b, c0.r, c0.g, c0.b, cc1.r, cc1.g, cc1.b, cc1.r, cc1.g, cc1.b);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const nor = []; for (let i = 0; i < pos.length / 3; i++) nor.push(0, 1, 0); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  return g;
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
    const g = cyl(0.42, 0.48, fallen ? 3.5 : 2 + r() * 3, 12); wuv(g, 0.5, true);
    if (fallen) { T(g, [0, 0, 0], [Math.PI / 2, r() * 3, 0]); T(g, [cx, cy + 0.3, cz]); }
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
    light: { hemiSky: '#ffa070', hemiGround: '#6a2a18', hemiInt: 1.7, sunLight: '#ffb070', sunInt: 2.6, sunDir: [-0.4, 0.6, -0.7] },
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
    const ter = buildTerrain({
      size: 230, res: 128, cx: 0, cz: -3, heightFn: (x, z) => { let h = hFn(x, z); const ld = lavaD(x, z); if (pathDist(x, z) > 9 && Math.hypot(x - ARENA.x, z - ARENA.z) > ARENA.r + 6) h -= (1 - smooth(2, 6, ld)) * 2.2; return h; },
      splatFn: (x, z, y, s) => {
        const pd = pathDist(x, z), rock = smooth(0.45, 0.95, s);
        const path = (1 - smooth(2, 4.5, pd + n(x * 0.3, z * 0.3))) * (1 - rock);
        const crack = clamp(0.2 + n(x * 0.06 + 7, z * 0.06) * 1.6, 0, 1) * (1 - path) + (1 - smooth(3, 7, lavaD(x, z))) * 1.2;
        return [(1 - rock) * (1 - path) * 0.8, path * 1.2, rock * 1.3, crack * (1 - rock * 0.5)];
      },
      layers: [['ash', 0.28], ['dirt', 0.3], ['rock', 0.1], ['basalt', 0.22]], tints: ['#ffffff', '#c0a090', '#8a7470', '#ffffff'],
      emissive: { map: 'basalt_e', color: '#ff5a10' }, tint: '#ffffff',
    });
    group.add(ter);
    group.add(mountainRing({}, 31, 250, 40, 120, '#2a1210', '#6a2a1a'));
    group.add(mountainRing({}, 32, 205, 14, 60, '#1a0a08', '#4a1a12'));
    const mats = {
      stone: lambert('basalt', { normalMap: 'basalt_n', vertexColors: true, color: '#b0a8a8' }),
      obsidian: standard(null, { color: '#1a1220', roughness: 0.15, metalness: 0.3, vertexColors: true }),
      iron: standard(null, { color: '#2a2224', metalness: 0.8, roughness: 0.5 }),
      wood: lambert('bark', { color: '#3a2a24', vertexColors: true }),
      rune: M('MeshBasicMaterial', { color: '#ff7a2a', toneMapped: false }),
    };
    const B = new Batch();
    floorCommon(group, cfg, B, mats);
    // lava river: flowing emissive strip following the channel
    {
      const lt = tex('lava', { repeat: [1, 1] });
      const lavaMat = M('MeshBasicMaterial', { map: lt, color: new THREE.Color(1.6, 1.2, 1.0), fog: true });
      const strip = []; const zs = [];
      for (let z = -100; z <= 100; z += 2) zs.push(z);
      const pos = [], uv = [], idx = [];
      zs.forEach((z, i) => { const cx = 26 + 6 * Math.sin(z * 0.05) - 10 * n(z * 0.02, 3.3); for (const s of [-1, 1]) { const x = cx + s * 3.4; pos.push(x, -1.4, z); uv.push(s * 0.5 + 0.5, z * 0.08); } if (i < zs.length - 1) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      // clip river where it would cross the path/arena: lower it under the terrain there (terrain stays above)
      const lava = new THREE.Mesh(g, lavaMat); group.add(lava);
      animated.push({ update(dt) { lt.offset.y -= dt * 0.03; } });
      // lava glow points along the river
      const gl = []; for (let z = -96; z <= 96; z += 9) { const cx = 26 + 6 * Math.sin(z * 0.05) - 10 * n(z * 0.02, 3.3); gl.push({ p: [cx, 1.6, z], c: '#ff5a10', s: 5 }); }
      group.add(glowPoints(gl, 6));
      // keep players out of the lava
      for (let i = 0; i < zs.length - 1; i++) { const z0 = zs[i], z1 = zs[i + 1]; const c0 = 26 + 6 * Math.sin(z0 * 0.05) - 10 * n(z0 * 0.02, 3.3), c1 = 26 + 6 * Math.sin(z1 * 0.05) - 10 * n(z1 * 0.02, 3.3); if (pathDist(c0, z0) > 6 && Math.hypot(c0 - ARENA.x, z0 - ARENA.z) > ARENA.r + 4) colAddSeg(c0, z0, c1, z1, 2.6); }
    }
    const inside = (x, z) => Math.hypot(x, (z + 3) * 0.92) < 92;
    const occupied = (x, z, pad = 0) => pathDist(x, z) < 5 + pad || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 5 + pad || Math.hypot(x, z - 80) < 10 + pad || lavaD(x, z) < 5;
    // basalt column clusters (instanced hex prisms)
    const hex = new THREE.CylinderGeometry(0.55, 0.6, 1, 6); hex.translate(0, 0.5, 0); wuv(hex, 0.5, true); areaGeos.push(hex);
    const cols = [];
    const clusters = scatter(26, 21, (r) => { const x = (r() - 0.5) * 180, z = (r() - 0.5) * 180; if (!inside(x, z) || occupied(x, z, 1)) return null; return { x, z }; });
    const rr = rng(5);
    for (const c of clusters) { const k = 4 + Math.floor(rr() * 8); for (let i = 0; i < k; i++) { const x = c.x + (rr() - 0.5) * 4, z = c.z + (rr() - 0.5) * 4; const h = 1 + rr() * 6; cols.push({ x, y: heightAt(x, z) - 0.5, z, s: 1, sx: 0.8 + rr() * 0.5, sz: 0.8 + rr() * 0.5, sy: h, ry: rr() * 6 }); } colAddCircle(c.x, c.z, 2.6); }
    instancedChunks(group, hex, lambert('basalt', { normalMap: 'basalt_n', color: '#9a9090' }), cols, { maxDist: 140 });
    // charred dead trees
    const dead = deadTreeGeo(7); areaGeos.push(dead);
    const dts = scatter(70, 22, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.8 + r() * 0.7, ry: r() * 6 }; });
    instancedChunks(group, dead, lambert('bark', { color: '#3a3030', normalMap: 'bark_n' }), dts, { maxDist: 140 }); dts.forEach(o => colAddCircle(o.x, o.z, 0.35 * o.s));
    // boulders
    const rg = rockGeo(23, 1, 1, 0.7, 1, 0.32); areaGeos.push(rg);
    const rocks = scatter(110, 23, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, -1.5)) return null; const s = 0.5 + r() * r() * 2.8; return { x, y: heightAt(x, z) - 0.15 * s, z, s, sy: s * 0.7, ry: r() * 6 }; });
    instancedChunks(group, rg, lambert('basalt', { normalMap: 'basalt_n', color: '#b0a0a0' }), rocks, { maxDist: 140 }); rocks.forEach(o => { if (o.s > 0.8) colAddCircle(o.x, o.z, o.s * 0.9); });
    // obsidian shards
    const shard = new THREE.ConeGeometry(0.4, 2.5, 5); shard.translate(0, 1.1, 0); areaGeos.push(shard);
    const shards = scatter(90, 24, (r) => { const x = (r() - 0.5) * 180, z = (r() - 0.5) * 180; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.5 + r() * 1.2, rx: (r() - 0.5) * 0.6, rz: (r() - 0.5) * 0.6, ry: r() * 6 }; });
    instancedChunks(group, shard, standard(null, { color: '#1a1424', roughness: 0.12, metalness: 0.4, emissive: '#3a0a00', emissiveIntensity: 0.4 }), shards, { maxDist: 140 });
    // boss arena: caldera of jagged basalt with lava braziers
    const brz = [];
    arenaRing(group, B, mats, (Bb, x, y, z, a, r) => {
      const h = 5 + r() * 4; const g = rockGeo(Math.floor(r() * 999), 1, 1.6, 1, 1.0, 0.25); T(g, [0, h * 0.4, 0], [0, -a, 0], [1, h * 0.5, 1]); T(g, [x, y - 0.4, z]); setColor(g, '#8a7a78', 0.5); Bb.add(mats.stone, g);
      if (r() < 0.3) brz.push([x * 0.93 + ARENA.x * 0.07, z * 0.93 + ARENA.z * 0.07]);
    }, mats.iron, 66);
    for (const [x, z] of brz) { const y = heightAt(x, z); B.add(mats.iron, T(cyl(0.5, 0.3, 0.6, 8, true), [x, y + 1.3, z])); B.add(mats.iron, T(cyl(0.08, 0.08, 1.1, 6), [x, y + 0.55, z])); B.add(mats.rune, T(new THREE.SphereGeometry(0.42, 10, 6).scale(1, 0.35, 1), [x, y + 1.45, z])); }
    group.add(glowPoints(brz.map(([x, z]) => ({ p: [x, heightAt(x, z) + 1.7, z], c: '#ff6a1a', s: 3 })), 3));
    { const rc = new THREE.Mesh(new THREE.CircleGeometry(10, 48).rotateX(-Math.PI / 2), M('MeshBasicMaterial', { map: runeCircleTexture(), color: '#ff5a10', transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false })); rc.position.set(ARENA.x, heightAt(ARENA.x, ARENA.z) + 0.05, ARENA.z); rc.renderOrder = 3; group.add(rc); }
    // ruined forge-temple pieces
    for (const [x, z, rot] of [[-28, 34, 0.3], [-22, -20, -0.5], [36, -40, 0.9]]) ruin(B, { stone: mats.stone, moss: mats.obsidian }, x, z, rot, rng(x * 3 + z));
    B.build(group);
    COL.bound = { x: 0, z: -3, r: 92 };
  },
};
function deadTreeGeo(seed) {
  const r = rng(seed), parts = [];
  const t = cyl(0.12, 0.35, 6, 7); t.translate(0, 3, 0); parts.push({ geo: t });
  for (let i = 0; i < 5; i++) {
    const L = 1.2 + r() * 1.8, y = 2.2 + r() * 3.2, a = r() * Math.PI * 2;
    const b = cyl(0.03, 0.1, L, 5); b.translate(0, L / 2, 0); T(b, [0, y, 0], [Math.cos(a) * 1.0, 0, Math.sin(a) * 1.0]); parts.push({ geo: b });
    const tw = cyl(0.01, 0.04, L * 0.5, 4); tw.translate(0, L * 0.25, 0); T(tw, [0, y + L * 0.5, 0], [Math.cos(a + 1) * 0.6, 0, Math.sin(a + 1) * 0.6]); parts.push({ geo: tw });
  }
  parts.forEach(p => wuv(p.geo, 0.8, true));
  return mergeParts(parts);
}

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
      layers: [['snow', 0.2], ['cobble', 0.35], ['frostrock', 0.1], ['ice', 0.1]], tint: '#ffffff', tints: ['#ffffff', '#c8d4e0', '#ffffff', '#ffffff'],
    });
    group.add(ter);
    group.add(mountainRing({}, 41, 250, 60, 140, '#9fb0c8', '#e6eef8'));
    group.add(mountainRing({}, 42, 205, 20, 70, '#7a8ca6', '#c8d6e6'));
    const mats = {
      stone: lambert('frostrock', { normalMap: 'frostrock_n', vertexColors: true }),
      ice: standard(null, { color: '#a8dcff', roughness: 0.08, metalness: 0.1, emissive: '#1a4a7a', emissiveIntensity: 0.5, vertexColors: true, transparent: true, opacity: 0.88 }),
      iron: standard(null, { color: '#8aa0b8', metalness: 0.6, roughness: 0.25 }),
      wood: lambert('planks', { vertexColors: true }),
      rune: M('MeshBasicMaterial', { color: '#9fe0ff', toneMapped: false }),
      snowcap: lambert('snow', { vertexColors: true }),
    };
    const B = new Batch();
    floorCommon(group, cfg, B, mats);
    const inside = (x, z) => Math.hypot(x, (z + 3) * 0.92) < 92;
    const occupied = (x, z, pad = 0) => pathDist(x, z) < 4.5 + pad || Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.r + 5 + pad || Math.hypot(x, z - 80) < 10 + pad || Math.hypot(x - lake.x, z - lake.z) < lake.r + 1;
    // snowy pines
    const pine = pineTree(31, { height: 12, snow: true, leafCol: '#a0c0b0' }); areaGeos.push(pine.trunk, pine.leaves);
    const pines = scatter(220, 32, (r) => { const x = (r() - 0.5) * 230, z = (r() - 0.5) * 230; if (occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.3, z, s: 0.7 + r() * 0.8, ry: r() * 6 }; });
    instancedChunks(group, pine.trunk, lambert('bark', { color: '#7a6a60' }), pines, { maxDist: 160 }); instancedChunks(group, pine.leaves, lambert('leaves', { vertexColors: true, color: '#c8d8d0' }), pines, { maxDist: 160 });
    pines.forEach(o => colAddCircle(o.x, o.z, 0.35 * o.s));
    // rocks with snow tops
    const rg = rockGeo(33, 1, 1, 0.75, 1); areaGeos.push(rg);
    const rocks = scatter(110, 33, (r) => { const x = (r() - 0.5) * 190, z = (r() - 0.5) * 190; if (!inside(x, z) || occupied(x, z, -1.5)) return null; const s = 0.5 + r() * r() * 3; return { x, y: heightAt(x, z) - 0.15 * s, z, s, sy: s * 0.75, ry: r() * 6 }; });
    instancedChunks(group, rg, mossyRock('frostrock', 'frostrock_n', '#c8d0dc', '#f4f8ff'), rocks, { maxDist: 150 }); rocks.forEach(o => { if (o.s > 0.8) colAddCircle(o.x, o.z, o.s * 0.9); });
    // ice crystal clusters
    const crystal = crystalGeo(34); areaGeos.push(crystal);
    const crys = scatter(70, 35, (r) => { const x = (r() - 0.5) * 180, z = (r() - 0.5) * 180; if (!inside(x, z) || occupied(x, z)) return null; return { x, y: heightAt(x, z) - 0.2, z, s: 0.6 + r() * 1.4, ry: r() * 6 }; });
    instancedChunks(group, crystal, standard(null, { color: '#9fd8ff', roughness: 0.05, metalness: 0.1, emissive: '#2a7ab8', emissiveIntensity: 0.7, transparent: true, opacity: 0.85 }), crys, { maxDist: 150 });
    crys.forEach(o => colAddCircle(o.x, o.z, 0.7 * o.s));
    group.add(glowPoints(crys.filter((c, i) => i % 3 === 0).map(c => ({ p: [c.x, c.y + 1.2 * c.s, c.z], c: '#5ab8ff', s: 2.2 * c.s })), 2));
    // frozen lake surface (glossy)
    { const lk = new THREE.Mesh(new THREE.CircleGeometry(lake.r + 2, 48).rotateX(-Math.PI / 2), standard('ice', { color: '#c8e8ff', roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.85 })); lk.position.set(lake.x, -0.45, lake.z); group.add(lk); }
    // ruined watchtowers
    for (const [x, z] of [[34, 36], [-40, -30], [42, -10]]) {
      const y = heightAt(x, z);
      B.add(mats.stone, wuv(T(cyl(2.6, 3.0, 9, 14), [x, y + 4.0, z]), 0.4));
      for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; if (k === 3) continue; B.add(mats.stone, wuv(T(box(1.1, 1.0 + (k % 3) * 0.5, 0.7), [x + Math.cos(a) * 2.6, y + 9, z + Math.sin(a) * 2.6], [0, -a, 0]), 0.5)); }
      const sc = setColor(T(cyl(2.7, 2.9, 0.3, 14), [x, y + 8.6, z]), '#ffffff'); B.add(mats.snowcap, wuv(sc, 0.3));
      colAddCircle(x, z, 3.0);
    }
    // boss arena: ice palace courtyard - pillars of ice with stone bases
    arenaRing(group, B, mats, (Bb, x, y, z, a, r) => {
      Bb.add(mats.stone, wuv(T(box(1.8, 1.2, 1.8), [x, y + 0.5, z], [0, -a, 0]), 0.5));
      const h = 6 + r() * 3; const g = new THREE.CylinderGeometry(0.2, 0.75, h, 6); g.translate(0, h / 2, 0); T(g, [0, 0, 0], [0, r() * 3, (r() - 0.5) * 0.15]); T(g, [x, y + 1.0, z]); setColor(g, '#ffffff'); Bb.add(mats.ice, g);
      const g2 = new THREE.CylinderGeometry(0.1, 0.4, h * 0.6, 5); g2.translate(0, h * 0.3, 0); T(g2, [0, 0, 0], [0.25, r() * 3, 0.2]); T(g2, [x + 0.5, y + 1.0, z]); setColor(g2, '#e0f4ff'); Bb.add(mats.ice, g2);
    }, standard(null, { color: '#b8e4ff', roughness: 0.1, metalness: 0.2, emissive: '#1a5a9a', emissiveIntensity: 0.4 }), 77);
    { const rc = new THREE.Mesh(new THREE.CircleGeometry(10, 48).rotateX(-Math.PI / 2), M('MeshBasicMaterial', { map: runeCircleTexture(), color: '#5ab8ff', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })); rc.position.set(ARENA.x, heightAt(ARENA.x, ARENA.z) + 0.05, ARENA.z); rc.renderOrder = 3; group.add(rc); }
    // pale throne at the back of the arena
    { const tz = ARENA.z - ARENA.r + 3, ty = heightAt(0, tz); B.add(mats.stone, wuv(T(box(3.6, 0.6, 2.6), [0, ty + 0.3, tz]), 0.5)); const back = T(new THREE.CylinderGeometry(0.1, 0.9, 5, 6), [0, ty + 3.0, tz - 0.8]); setColor(back, '#ffffff'); B.add(mats.ice, back); for (const s of [-1, 1]) { const sp = T(new THREE.CylinderGeometry(0.05, 0.45, 3.4, 5), [s * 1.0, ty + 2.2, tz - 0.7], [0, 0, s * 0.2]); setColor(sp, '#e0f4ff'); B.add(mats.ice, sp); } colAddBox(0, tz, 3.6, 2.6, 0, 0.05); }
    B.build(group);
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
