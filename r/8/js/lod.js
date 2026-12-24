// SwordSlash 27 RPG — lod.js [final] (performance helpers used by world.js and gfx.js)
//  * indexLod(geo, cell)      reduced copy of a mesh that SHARES all vertex buffers (only a new, shorter index): far creatures, shadows
//  * thinCards(geo, ...)      reduced tree: every n-th leaf card (enlarged), no thin branches
//  * terrainLod(mesh, res...) one terrain draw call, full grid near the player, half grid further away (no cracks)
//  * instancedLod(...)        one or two draw calls per prop type: only instances in view and range are sent, far ones use the reduced mesh
//  * GrassCull                only grass tufts that are in view and actually grow there are sent
// Everything is refreshed only when the player has moved / turned enough, and allocates nothing after creation.
import * as THREE from 'three';

export const VIEW = { pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, -1), k: 1 };   // k = automatic quality: scales LOD / grass distances
const TURN = 10 * Math.PI / 180, CONE = 63 * Math.PI / 180 + TURN;   // widest headset corner angle + the turn allowed before a refresh
const COS_TURN = Math.cos(TURN), COS_CONE = Math.cos(CONE), SIN_CONE = Math.sin(CONE);

/* ---------------- reduced index ---------------- */
// Vertices that fall in the same cell (and same main bone; with `shade` also the same facing) are joined to one of them.
export function indexLod(geo, cell, shade = true) {
  const key = cell + (shade ? 's' : ''), store = geo.userData._lods || (geo.userData._lods = {});
  if (store[key]) return store[key];
  const P = geo.attributes.position, N = shade ? geo.attributes.normal : null, S = geo.attributes.skinIndex, W = geo.attributes.skinWeight, n = P.count;
  const C = shade ? geo.attributes.color : null, Gl = shade ? geo.attributes.glow : null, q3 = (x) => Math.min(3, Math.floor(Math.sqrt(Math.max(0, x)) * 3.4));
  const map = new Map(), of = new Uint32Array(n), sum = [];
  for (let i = 0; i < n; i++) {   // numeric key: 10 bits per axis, main bone, facing (+ glow and rough colour, so eyes and trims keep their edges)
    let k = ((Math.floor(P.getX(i) / cell) & 1023) * 1024 + (Math.floor(P.getY(i) / cell) & 1023)) * 1024 + (Math.floor(P.getZ(i) / cell) & 1023);
    let b = 0; if (S) { let bw = -1; for (const q of ['getX', 'getY', 'getZ', 'getW']) { const w = W[q](i); if (w > bw) { bw = w; b = S[q](i); } } }
    let f = 0; if (N) { const x = N.getX(i), y = N.getY(i), z = N.getZ(i), ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z); f = ax > ay && ax > az ? (x > 0 ? 0 : 1) : ay > az ? (y > 0 ? 2 : 3) : (z > 0 ? 4 : 5); }
    k = (k * 128 + b) * 6 + f;
    if (C) k = k * 128 + q3(C.getX(i)) * 16 + q3(C.getY(i)) * 4 + q3(C.getZ(i)) + (Gl && Gl.getX(i) > 0.3 ? 64 : 0);
    let id = map.get(k); if (id === undefined) { id = sum.length; map.set(k, id); sum.push([0, 0, 0, 0, -1, 1e9]); }
    const s = sum[id]; s[0] += P.getX(i); s[1] += P.getY(i); s[2] += P.getZ(i); s[3]++; of[i] = id;
  }
  for (let i = 0; i < n; i++) { const s = sum[of[i]], d = (P.getX(i) - s[0] / s[3]) ** 2 + (P.getY(i) - s[1] / s[3]) ** 2 + (P.getZ(i) - s[2] / s[3]) ** 2; if (d < s[5]) { s[5] = d; s[4] = i; } }
  const I = geo.index, m = I ? I.count : n, out = [], seen = new Set(), NC = sum.length;
  for (let t = 0; t + 2 < m; t += 3) {
    const a = of[I ? I.getX(t) : t], b = of[I ? I.getX(t + 1) : t + 1], c = of[I ? I.getX(t + 2) : t + 2];
    if (a === b || b === c || a === c) continue;
    const h = a < b && a < c ? (a * NC + b) * NC + c : b < c ? (b * NC + c) * NC + a : (c * NC + a) * NC + b;
    if (seen.has(h)) continue; seen.add(h);
    out.push(sum[a][4], sum[b][4], sum[c][4]);
  }
  const g = new THREE.BufferGeometry();
  for (const nm in geo.attributes) g.setAttribute(nm, geo.attributes[nm]);
  g.setIndex(out); g.boundingSphere = geo.boundingSphere; g.boundingBox = geo.boundingBox;
  store[key] = g;
  geo.addEventListener('dispose', () => { g.dispose(); if (store[key] === g) delete store[key]; });   // shares buffers: must go together with the original
  return g;
}

// tree made by world.js: `trunk` leading triangles are the trunk, then branches (bark: uv.x < -1) and leaf cards (2 triangles each)
export function thinCards(geo, trunk, keep, grow) {   // keep(cardNo) -> bool
  const I = geo.index, U = geo.attributes.uv, P = geo.attributes.position, idx = [], pos = P.array.slice();
  for (let t = 0; t < trunk * 3; t++) idx.push(I.getX(t));
  let k = 0;
  for (let t = trunk * 3; t < I.count; t += 3) {
    if (U.getX(I.getX(t)) < -1) continue;
    if (!keep(k++ >> 1)) continue;
    if (!((k - 1) & 1)) {   // first triangle of a card: v0 v1 v2 (then v0 v2 v3): enlarge about the middle
      const v0 = I.getX(t), v2 = I.getX(t + 2), cx = (P.getX(v0) + P.getX(v2)) / 2, cy = (P.getY(v0) + P.getY(v2)) / 2, cz = (P.getZ(v0) + P.getZ(v2)) / 2;
      for (const v of [v0, I.getX(t + 1), v2, I.getX(t + 5)]) { pos[v * 3] = cx + (P.getX(v) - cx) * grow; pos[v * 3 + 1] = cy + (P.getY(v) - cy) * grow; pos[v * 3 + 2] = cz + (P.getZ(v) - cz) * grow; }
    }
    idx.push(I.getX(t), I.getX(t + 1), I.getX(t + 2));
  }
  // own compact buffers (independent of the full tree, so either can be disposed alone)
  const used = new Map(), order = []; for (let i = 0; i < idx.length; i++) { let q = used.get(idx[i]); if (q === undefined) { q = order.length; used.set(idx[i], q); order.push(idx[i]); } idx[i] = q; }
  const g = new THREE.BufferGeometry();
  for (const nm in geo.attributes) { const a = geo.attributes[nm], s = a.itemSize, src = nm === 'position' ? pos : a.array, o = new Float32Array(order.length * s); for (let i = 0; i < order.length; i++) for (let j = 0; j < s; j++) o[i * s + j] = src[order[i] * s + j]; g.setAttribute(nm, new THREE.BufferAttribute(o, s)); }
  g.setIndex(idx); g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

/* ---------------- things refreshed when the view changes ---------------- */
const views = [];
export function clearViews() { views.length = 0; }
export function updateViews(cam) {
  cam.getWorldPosition(VIEW.pos); cam.getWorldDirection(VIEW.dir);
  for (let i = 0; i < views.length; i++) {
    const v = views[i], p = VIEW.pos, d = VIEW.dir;
    const dx = p.x - v.px, dz = p.z - v.pz;
    if (v.k === VIEW.k && dx * dx + dz * dz < v.move2 && (v.noTurn || d.x * v.dx + d.y * v.dy + d.z * v.dz > COS_TURN)) continue;
    v.px = p.x; v.pz = p.z; v.dx = d.x; v.dy = d.y; v.dz = d.z; v.k = VIEW.k; v.fill();
  }
}
function addView(v, move, noTurn) { v.px = 1e9; v.pz = 1e9; v.dx = 0; v.dy = 0; v.dz = 0; v.k = 0; v.move2 = move * move; v.noTurn = !!noTurn; views.push(v); return v; }
// sphere (x y z r) against a cone around the view direction, `pad` = how far the player may move before the next refresh
function inCone(x, y, z, r, pad) {
  const dx = x - VIEW.pos.x, dy = y - VIEW.pos.y, dz = z - VIEW.pos.z, a = dx * VIEW.dir.x + dy * VIEW.dir.y + dz * VIEW.dir.z, d2 = dx * dx + dy * dy + dz * dz, R = r + pad;
  if (d2 < R * R) return true;
  return a * SIN_CONE - Math.sqrt(Math.max(0, d2 - a * a)) * COS_CONE > -R;
}

/* ---------------- terrain ---------------- */
// index buffer over a (res+1)^2 grid in patches of 8x8 cells. Patches further than `near` use every 2nd vertex; the edge of a full
// patch next to a half patch is snapped to the half grid, so there are no cracks.
export function terrainLod(mesh, res, x0, z0, step, near = 46) {
  const Q = 8, NP = Math.ceil(res / Q), W = res + 1; if (res % 2) return;
  const full = new Uint8Array((NP + 2) * (NP + 2)).fill(1), idx = new Uint16Array(res * res * 6), attr = new THREE.BufferAttribute(idx, 1); attr.setUsage(THREE.DynamicDrawUsage);
  if (W * W > 65535) return;
  mesh.geometry.setIndex(attr);
  const at = (i, j) => full[(j + 1) * (NP + 2) + i + 1];
  addView({ fill() {
    const R2 = (near * VIEW.k + Q * step * 0.7) ** 2; let changed = !this.done; this.done = true;
    for (let j = 0; j < NP; j++) for (let i = 0; i < NP; i++) {
      const cx = x0 + (i + 0.5) * Q * step - VIEW.pos.x, cz = z0 + (j + 0.5) * Q * step - VIEW.pos.z, f = cx * cx + cz * cz < R2 ? 1 : 0, o = (j + 1) * (NP + 2) + i + 1;
      if (full[o] !== f) { full[o] = f; changed = true; }
    }
    if (!changed) return;
    let n = 0;
    for (let pj = 0; pj < NP; pj++) for (let pi = 0; pi < NP; pi++) {
      const f = at(pi, pj), s = f ? 1 : 2, i0 = pi * Q, j0 = pj * Q, i1 = Math.min(res, i0 + Q), j1 = Math.min(res, j0 + Q);
      const L = !at(pi - 1, pj), Rr = !at(pi + 1, pj), T = !at(pi, pj - 1), B = !at(pi, pj + 1);
      for (let j = j0; j < j1; j += s) for (let i = i0; i < i1; i += s) {
        let a = j * W + i, b = (j + s) * W + i, c = (j + s) * W + i + s, d = j * W + i + s;
        if (f) {   // odd vertices on an edge shared with a half patch move to their even neighbour
          if (L && i === i0) { if (j & 1) a -= W; if ((j + 1) & 1) b -= W; }
          if (Rr && i + 1 === i1) { if (j & 1) d -= W; if ((j + 1) & 1) c -= W; }
          if (T && j === j0) { if (i & 1) a -= 1; if ((i + 1) & 1) d -= 1; }
          if (B && j + 1 === j1) { if (i & 1) b -= 1; if ((i + 1) & 1) c -= 1; }
        }
        if (a !== b && b !== d && a !== d) { idx[n++] = a; idx[n++] = b; idx[n++] = d; }
        if (b !== c && c !== d && b !== d) { idx[n++] = b; idx[n++] = c; idx[n++] = d; }
      }
    }
    attr.clearUpdateRanges?.(); attr.addUpdateRange?.(0, n); attr.needsUpdate = true; mesh.geometry.setDrawRange(0, n);
  } }, 5, true);
}

/* ---------------- instanced props ---------------- */
// `src` = InstancedMesh with every instance (never drawn; gfx.js reads it for shadows). Draws: near set (full mesh) + far set (farGeo).
export function instancedLod(group, src, { farGeo = null, lodDist = 26, maxDist = 0 } = {}) {
  const n = src.count, A = src.instanceMatrix.array, C = src.instanceColor?.array, bs = src.geometry.boundingSphere, sph = new Float32Array(n * 4);
  const m = new THREE.Matrix4(), s = new THREE.Sphere();
  for (let i = 0; i < n; i++) { m.fromArray(A, i * 16); s.copy(bs).applyMatrix4(m); sph.set([s.center.x, s.center.y, s.center.z, s.radius], i * 4); }
  src.visible = false; src.userData.lodMaster = true; if (farGeo) src.userData.shadowGeo = farGeo; group.add(src);
  const mk = (geo, cap) => {
    const im = new THREE.InstancedMesh(geo, src.material, cap); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (C) { im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); im.instanceColor.setUsage(THREE.DynamicDrawUsage); }
    im.count = 0; im.visible = false; im.frustumCulled = false; im.matrixAutoUpdate = false; im.name = src.name; im.userData.sharedGeo = true; im.userData.lodView = src; group.add(im); return im;
  };
  const nearM = mk(src.geometry, n), farM = farGeo ? mk(farGeo, n) : null, MOVE = 2;
  const put = (im, k, i) => {
    const o = im.instanceMatrix.array, a = i * 16, b = k * 16; for (let q = 0; q < 16; q++) o[b + q] = A[a + q];
    if (C) { const c = im.instanceColor.array; c[k * 3] = C[i * 3]; c[k * 3 + 1] = C[i * 3 + 1]; c[k * 3 + 2] = C[i * 3 + 2]; }
  };
  const done = (im, k) => {
    im.count = k; im.visible = k > 0; if (!k) return;
    im.instanceMatrix.clearUpdateRanges(); im.instanceMatrix.addUpdateRange(0, k * 16); im.instanceMatrix.needsUpdate = true;
    if (C) { im.instanceColor.clearUpdateRanges(); im.instanceColor.addUpdateRange(0, k * 3); im.instanceColor.needsUpdate = true; }
  };
  addView({ fill() {
    let kn = 0, kf = 0; const L = lodDist * VIEW.k, mk2 = maxDist * (0.5 + 0.5 * VIEW.k);
    for (let i = 0; i < n; i++) {
      const x = sph[i * 4], y = sph[i * 4 + 1], z = sph[i * 4 + 2], r = sph[i * 4 + 3], dx = x - VIEW.pos.x, dz = z - VIEW.pos.z, d2 = dx * dx + dz * dz;
      if (maxDist && d2 > (mk2 + r) * (mk2 + r)) continue;
      if (!inCone(x, y, z, r, MOVE)) continue;
      if (farM && d2 > L * L) put(farM, kf++, i); else put(nearM, kn++, i);
    }
    done(nearM, kn); if (farM) done(farM, kf);
  } }, MOVE);
  return src;
}

/* ---------------- grass ---------------- */
// io = all tufts of the wrapping tile (x, z, turn, size) ; attr = the instanced attribute that is drawn
export function grassCull(geo, attr, io, { tile, fade, hd, info, h, water = null }, U) {
  const n = io.length / 4, out = attr.array, MOVE = 1; attr.setUsage(THREE.DynamicDrawUsage);
  const RINGS = 6, ring = new Uint8Array(n), pick = new Uint16Array(n), start = new Uint32Array(RINGS + 1);   // [perf] nearest tufts first: what they cover is never shaded
  const W = info.w, fr = (x) => x - Math.floor(x);
  addView({ fill() {
    const cx = VIEW.pos.x, cz = VIEW.pos.z, R = fade * VIEW.k; U.fadeR.value = R; let k = 0;
    const R2 = (R + MOVE) * (R + MOVE), T = tile;
    for (let i = 0; i < n; i++) {
      const ax = io[i * 4], az = io[i * 4 + 1];
      let wx = ax - cx + T * 0.5, wz = az - cz + T * 0.5; wx = cx + (wx - Math.floor(wx / T) * T) - T * 0.5; wz = cz + (wz - Math.floor(wz / T) * T) - T * 0.5;
      const dx = wx - cx, dz = wz - cz; if (dx * dx + dz * dz > R2) continue;
      const gx = Math.min(W - 1.001, Math.max(0, (wx - info.x) / info.z)), gz = Math.min(W - 1.001, Math.max(0, (wz - info.y) / info.z)), i0 = Math.floor(gx), j0 = Math.floor(gz), fx = gx - i0, fz = gz - j0, o = (j0 * W + i0) * 4, q = o + W * 4;
      const den = (hd[o + 1] * (1 - fx) + hd[o + 5] * fx) * (1 - fz) + (hd[q + 1] * (1 - fx) + hd[q + 5] * fx) * fz;
      if (den <= 0) continue;
      const rnd = fr(io[i * 4 + 3] * 7.31 + Math.floor(wx / T) * 0.31 + Math.floor(wz / T) * 0.57); if (rnd > den + 0.03 && rnd < 0.98) continue;   // the shader makes the exact decision
      if (water !== null) { const u = io[i * 4 + 3], y = (hd[o] * (1 - fx) + hd[o + 4] * fx) * (1 - fz) + (hd[q] * (1 - fx) + hd[q + 4] * fx) * fz; if (y - 0.04 + h * (0.65 + 0.7 * u) * (0.8 + 0.4 * fr(u * 3.7)) < water - 0.1) continue; }   // all of it under water
      if (!inCone(wx, hd[o] + h * 0.5, wz, 0.8 + h * 0.5, MOVE)) continue;
      ring[k] = Math.min(RINGS - 1, Math.floor(Math.sqrt(dx * dx + dz * dz) / R * RINGS)); pick[k++] = i;
    }
    start.fill(0); for (let a = 0; a < k; a++) start[ring[a] + 1]++; for (let a = 1; a <= RINGS; a++) start[a] += start[a - 1];
    for (let a = 0; a < k; a++) { const i = pick[a] * 4, b = start[ring[a]]++ * 4; out[b] = io[i]; out[b + 1] = io[i + 1]; out[b + 2] = io[i + 2]; out[b + 3] = io[i + 3]; }
    geo.instanceCount = k; if (!k) return;
    attr.clearUpdateRanges(); attr.addUpdateRange(0, k * 4); attr.needsUpdate = true;
  } }, MOVE);
}

/* ---------------- shadows of everything that never moves ---------------- */
// All static casters of an area joined into position-only geometry (vertices snapped to `cell`), sorted across the sun direction, so the
// shadow pass draws one continuous slice around the player: 2 draw calls instead of one per material.
export function staticCasters(meshes, axis, layer, cell = 0.07) {
  const vmap = new Map(), pos = [], tris = [], keys = [], big = [], v = new THREE.Vector3(), PAD = 5;
  for (const m of meshes) {
    const g = m.geometry, P = g.attributes.position, I = g.index, n = P.count, of = new Uint32Array(n), dbl = m.material.side === THREE.DoubleSide;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld);
      const k = ((Math.round(v.x / cell) & 16383) * 16384 + (Math.round(v.y / cell) & 16383)) * 16384 + (Math.round(v.z / cell) & 16383);
      let id = vmap.get(k); if (id === undefined) { id = pos.length / 3; vmap.set(k, id); pos.push(v.x, v.y, v.z); } of[i] = id;
    }
    for (let t = 0, c = I ? I.count : n; t + 2 < c; t += 3) {
      const a = of[I ? I.getX(t) : t], b = of[I ? I.getX(t + 1) : t + 1], d = of[I ? I.getX(t + 2) : t + 2]; if (a === b || b === d || a === d) continue;
      const q = (i) => pos[i * 3] * axis.x + pos[i * 3 + 1] * axis.y + pos[i * 3 + 2] * axis.z, x = q(a), y = q(b), z = q(d), lo = Math.min(x, y, z), hi = Math.max(x, y, z);
      if (hi - lo > PAD) { big.push(a, b, d); if (dbl) big.push(a, d, b); } else { keys.push([lo, tris.length]); tris.push([a, b, d]); if (dbl) { keys.push([lo, tris.length]); tris.push([a, d, b]); } }
    }
  }
  if (!pos.length) return null;
  keys.sort((a, b) => a[0] - b[0]);
  const N = keys.length, idx = new Uint32Array(N * 3), at = new Float32Array(N); for (let i = 0; i < N; i++) { at[i] = keys[i][0]; const t = tris[keys[i][1]]; idx[i * 3] = t[0]; idx[i * 3 + 1] = t[1]; idx[i * 3 + 2] = t[2]; }
  const attr = new THREE.Float32BufferAttribute(pos, 3), mat = new THREE.MeshLambertMaterial(), geos = [], out = [];
  for (const ix of [idx, new Uint32Array(big)]) {
    if (!ix.length) continue; const g = new THREE.BufferGeometry(); g.setAttribute('position', attr); g.setIndex(new THREE.BufferAttribute(ix, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4); geos.push(g);
    const m = new THREE.Mesh(g, mat); m.name = 'gfxStaticShadow'; m.userData._gfxProxy = true; m.layers.set(layer); m.castShadow = true; m.receiveShadow = false; m.frustumCulled = false; m.matrixAutoUpdate = false; out.push(m);
  }
  const find = (x) => { let lo = 0, hi = N; while (lo < hi) { const c = (lo + hi) >> 1; if (at[c] < x) lo = c + 1; else hi = c; } return lo; };
  return { meshes: out, tris: N + big.length / 3,
    slice(c, half) { if (!N) return; const a = find(c - half - PAD), b = find(c + half); geos[0].setDrawRange(a * 3, (b - a) * 3); out[0].visible = b > a; },
    dispose() { for (const m of out) m.removeFromParent(); for (const g of geos) g.dispose(); mat.dispose(); } };
}
