// SwordSlash 27 — models: reflective environment, knight sword, posable plate-armour knight.
// API (see docs/CONTRACT.md):
//   makeEnv(THREE, renderer)                      -> PMREM env texture (sky, sun, forest ground). Cached per renderer.
//   buildSword(THREE, { envMap, quality })        -> { group, base, tip, width, dispose }   (4 draw calls)
//   createKnight(THREE, { envMap, quality, tint }) -> knight                                (1 draw call: rigid-skinned mesh)
// Everything is procedural (canvas textures + generated geometry); textures are made once and shared.

/* ============================== helpers ============================== */
const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function rng(seed) { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
// piecewise-linear table lookup: tab = [[t, a, b, ...], ...] sorted by t; writes values into out
function tab(table, t, out) {
  let i = 0; while (i < table.length - 2 && t > table[i + 1][0]) i++;
  const A = table[i], B = table[i + 1], f = clamp((t - A[0]) / (B[0] - A[0] || 1), 0, 1);
  for (let k = 1; k < A.length; k++) out[k - 1] = A[k] + (B[k] - A[k]) * f;
  return out;
}
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

// Loft: fn(u, v, outVec3) over a (nu x nv) grid. closed => u wraps (seam normals averaged).
function loft(THREE, fn, nu, nv, closed = true) {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3), uv = new Float32Array((nu + 1) * (nv + 1) * 2), idx = [];
  const p = new THREE.Vector3();
  for (let j = 0, k = 0; j <= nv; j++) for (let i = 0; i <= nu; i++, k++) {
    fn(i / nu, j / nv, p); pos[k * 3] = p.x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = p.z; uv[k * 2] = i / nu; uv[k * 2 + 1] = 1 - j / nv;
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeVertexNormals();
  // make normals point outward (away from the centroid)
  const n = g.attributes.normal.array; let cx = 0, cy = 0, cz = 0; const N = pos.length / 3;
  for (let k = 0; k < N; k++) { cx += pos[k * 3]; cy += pos[k * 3 + 1]; cz += pos[k * 3 + 2]; } cx /= N; cy /= N; cz /= N;
  let s = 0; for (let k = 0; k < N; k++) s += (pos[k * 3] - cx) * n[k * 3] + (pos[k * 3 + 1] - cy) * n[k * 3 + 1] + (pos[k * 3 + 2] - cz) * n[k * 3 + 2];
  if (s < 0) { for (let t = 0; t < idx.length; t += 3) { const q = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = q; } g.setIndex(idx); g.computeVertexNormals(); }
  if (closed) for (let j = 0; j <= nv; j++) {
    const a = j * (nu + 1) * 3, b = (j * (nu + 1) + nu) * 3;
    for (let c = 0; c < 3; c++) { const m = (n[a + c] + n[b + c]) / 2; n[a + c] = m; n[b + c] = m; }
  }
  return g;
}
// rounded box / superellipsoid from a sphere
function superEllipsoid(THREE, e, ws, hs) {
  const g = new THREE.SphereGeometry(1, ws, hs), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const f = (v) => Math.sign(v) * Math.pow(Math.abs(v), e);
    p.setXYZ(i, f(p.getX(i)), f(p.getY(i)), f(p.getZ(i)));
  }
  g.computeVertexNormals(); return g;
}
function M4(THREE, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

// Geometry accumulator (positions/normals/uvs/colors + optional rigid skin bone index)
class Builder {
  constructor(THREE) { this.T = THREE; this.p = []; this.n = []; this.uv = []; this.c = []; this.sk = []; this.i = []; this.v = 0; }
  add(geo, { m = null, bone = 0, offset = null, reg = null, col = 0xffffff, inset = 0.004 } = {}) {
    const T = this.T, pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
    const nm = m ? new T.Matrix3().getNormalMatrix(m) : null, v = new T.Vector3(), c = new T.Color(col);
    const start = this.v;
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k); if (m) v.applyMatrix4(m); if (offset) v.add(offset);
      this.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(nor, k); if (nm) v.applyMatrix3(nm).normalize(); this.n.push(v.x, v.y, v.z);
      let U = uv ? uv.getX(k) : 0.5, V = uv ? uv.getY(k) : 0.5;
      if (reg) { U = reg[0] + inset + (reg[2] - 2 * inset) * clamp(U, 0, 1); V = reg[1] + inset + (reg[3] - 2 * inset) * clamp(V, 0, 1); }
      this.uv.push(U, V); this.c.push(c.r, c.g, c.b); this.sk.push(bone);
    }
    if (geo.index) { const ia = geo.index.array; for (let k = 0; k < ia.length; k++) this.i.push(ia[k] + start); }
    else for (let k = 0; k < pos.count; k++) this.i.push(k + start);
    this.v += pos.count; geo.dispose();
    return { start, count: pos.count };
  }
  build(skinned) {
    const T = this.T, g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new T.Float32BufferAttribute(this.c, 3));
    if (skinned) {
      const si = new Uint16Array(this.sk.length * 4), sw = new Float32Array(this.sk.length * 4);
      for (let k = 0; k < this.sk.length; k++) { si[k * 4] = this.sk[k]; sw[k * 4] = 1; }
      g.setAttribute('skinIndex', new T.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new T.Float32BufferAttribute(sw, 4));
    }
    g.setIndex(this.v > 65535 ? new T.Uint32BufferAttribute(this.i, 1) : new T.Uint16BufferAttribute(this.i, 1));
    return g;
  }
}

// height (R channel of a canvas) -> tangent-space normal map canvas
function heightToNormal(hCanvas, strength, wrapX) {
  const W = hCanvas.width, H = hCanvas.height, src = hCanvas.getContext('2d').getImageData(0, 0, W, H).data;
  const out = makeCanvas(W, H), ctx = out.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
  const h = (x, y) => { x = wrapX ? (x + W) % W : clamp(x, 0, W - 1); y = clamp(y, 0, H - 1); return src[(y * W + x) * 4] / 255; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    let nx = -dx, ny = dy, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const k = (y * W + x) * 4; d[k] = (nx * 0.5 + 0.5) * 255; d[k + 1] = (ny * 0.5 + 0.5) * 255; d[k + 2] = (nz * 0.5 + 0.5) * 255; d[k + 3] = 255;
  }
  ctx.putImageData(img, 0, 0); return out;
}
function canvasTex(THREE, canvas, srgb, aniso = 4) {
  const t = new THREE.CanvasTexture(canvas); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso; t.needsUpdate = true; return t;
}

// ---- engraving path generators (2D, in a local frame) ----
function spiral(p, cx, cy, R, a0, dir, turns) {
  const steps = Math.max(10, Math.round(turns * 18));
  for (let s = 0; s <= steps; s++) {
    const f = s / steps, a = a0 + dir * f * turns * TAU, r = R * (1 - 0.82 * f);
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r; if (s === 0) p.moveTo(x, y); else p.lineTo(x, y);
  }
}
function leaf(p, x, y, len, ang, wid) {
  const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len, nx = -Math.sin(ang) * wid, ny = Math.cos(ang) * wid;
  const mx = (x + ex) / 2, my = (y + ey) / 2;
  p.moveTo(x, y); p.quadraticCurveTo(mx + nx, my + ny, ex, ey); p.quadraticCurveTo(mx - nx, my - ny, x, y);
}
// all-over scroll pattern tile filling a w x h rectangle
function scrollField(w, h, cell, rnd) {
  const p = new Path2D();
  for (let y = -cell / 2; y < h + cell; y += cell) for (let x = -cell / 2, r = 0; x < w + cell; x += cell, r++) {
    const ox = x + ((Math.floor(y / cell) % 2) ? cell / 2 : 0), oy = y, flip = rnd() < 0.5 ? 1 : -1, R = cell * 0.24;
    spiral(p, ox - cell * 0.22, oy, R, flip > 0 ? 0 : Math.PI, flip, 1.2);
    spiral(p, ox + cell * 0.22, oy, R, flip > 0 ? Math.PI : 0, flip, 1.2);
    p.moveTo(ox - cell * 0.22 + R, oy); p.bezierCurveTo(ox - cell * 0.05, oy - cell * 0.3 * flip, ox + cell * 0.05, oy + cell * 0.3 * flip, ox + cell * 0.22 - R, oy);
    leaf(p, ox, oy, cell * 0.28, -Math.PI / 2 * flip + 0.3, cell * 0.07);
  }
  return p;
}

// Hand (grip-space) quaternion whose mounted blade points along D, with the thumb side (away from the wrist) toward U.
// Handy for bots: blade direction in the hand frame is (0, 0.34, -0.94) because of the Rx(-1.22) mount.
export function handQuat(THREE, D, U, out = new THREE.Quaternion()) {
  const d = D.clone().normalize(), u = U.clone().addScaledVector(d, -U.dot(d)).normalize(), x = new THREE.Vector3().crossVectors(u, d);
  const bl = new THREE.Vector3(0, Math.cos(-1.22), Math.sin(-1.22)), ul = new THREE.Vector3(0, -Math.sin(-1.22), Math.cos(-1.22)), xl = new THREE.Vector3().crossVectors(ul, bl);
  const mw = new THREE.Matrix4().makeBasis(x, d, u), ml = new THREE.Matrix4().makeBasis(xl, bl, ul).invert();
  return out.setFromRotationMatrix(mw.multiply(ml));
}

/* ============================== environment ============================== */
const envCache = new WeakMap();
export function makeEnv(THREE, renderer) {
  if (envCache.has(renderer)) return envCache.get(renderer);
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vD;
      float h1(float x){ return fract(sin(x*127.1)*43758.5453); }
      float n1(float x){ float i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f); return mix(h1(i),h1(i+1.0),f); }
      void main(){
        vec3 d = normalize(vD); float y = d.y; float az = atan(d.z, d.x);
        vec3 zen = vec3(0.16,0.36,0.85), hor = vec3(0.78,0.86,0.95);
        vec3 col = mix(hor, zen, pow(max(y,0.0), 0.55));
        // soft clouds
        float cl = n1(az*6.0 + y*9.0)*n1(az*13.0 - y*17.0 + 4.0);
        col = mix(col, vec3(1.05), smoothstep(0.25,0.6,cl) * smoothstep(0.05,0.25,y) * (1.0 - smoothstep(0.5,0.8,y)) * 0.7);
        // tree line silhouette
        float th = 0.05 + 0.10*n1(az*9.0) + 0.05*n1(az*31.0);
        if (y < th && y > -0.02) col = mix(vec3(0.10,0.14,0.09), vec3(0.16,0.21,0.13), n1(az*80.0));
        // ground: forest floor
        if (y <= -0.02) col = mix(vec3(0.30,0.32,0.24), vec3(0.20,0.22,0.16), smoothstep(-0.02,-0.6,y)) * (0.8+0.4*n1(az*40.0+y*30.0));
        // sun
        vec3 sd = normalize(vec3(-0.45,0.72,-0.5)); float s = max(dot(d, sd), 0.0);
        col += vec3(1.0,0.93,0.8) * (pow(s, 900.0)*60.0 + pow(s, 40.0)*1.4 + pow(s,6.0)*0.25);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), mat));
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(scene, 0.0, 0.1, 100);
  pm.dispose(); mat.dispose(); scene.children[0].geometry.dispose();
  envCache.set(renderer, rt.texture);
  return rt.texture;
}

/* ============================== sword ============================== */
const SW = { base: 0.13, tip: 1.12, width: 0.05 };
let swordTex = null;
function getSwordTextures(THREE) {
  if (swordTex) return swordTex;
  const W = 128, H = 1024;
  const A = makeCanvas(W, H), Hc = makeCanvas(W, H), O = makeCanvas(W, H);
  const a = A.getContext('2d'), h = Hc.getContext('2d'), o = O.getContext('2d');
  // canvas y = 0 is the tip end (v = 1), y = H the guard end (v = 0)
  a.fillStyle = '#e4e8ee'; a.fillRect(0, 0, W, H);
  h.fillStyle = 'rgb(128,128,128)'; h.fillRect(0, 0, W, H);
  o.fillStyle = 'rgb(255,62,255)'; o.fillRect(0, 0, W, H);
  // faint longitudinal polishing streaks
  const r = rng(7);
  for (let i = 0; i < 260; i++) {
    const x = r() * W, y = r() * H, l = 40 + r() * 200;
    a.strokeStyle = `rgba(${r() < 0.5 ? '255,255,255' : '150,160,175'},${0.05 + r() * 0.08})`; a.lineWidth = 0.6; a.beginPath(); a.moveTo(x, y); a.lineTo(x, y + l); a.stroke();
    o.strokeStyle = `rgba(255,${70 + r() * 30},255,0.5)`; o.lineWidth = 0.8; o.beginPath(); o.moveTo(x, y); o.lineTo(x, y + l); o.stroke();
  }
  // ornate engraved panel near the guard: v in [0.015, 0.31], u in [0.25, 0.75]
  const px0 = W * 0.2, px1 = W * 0.8, py0 = H * (1 - 0.30), py1 = H * (1 - 0.012), pw = px1 - px0, ph = py1 - py0;
  const panel = new Path2D();
  const rr = (x, y, w, hh, rad) => { panel.moveTo(x + rad, y); panel.arcTo(x + w, y, x + w, y + hh, rad); panel.arcTo(x + w, y + hh, x, y + hh, rad); panel.arcTo(x, y + hh, x, y, rad); panel.arcTo(x, y, x + w, y, rad); panel.closePath(); };
  // pointed top of the panel (like the reference)
  panel.moveTo(px0, py0 + 30); panel.lineTo(W / 2, py0); panel.lineTo(px1, py0 + 30); panel.lineTo(px1, py1); panel.lineTo(px0, py1); panel.closePath();
  const inner = new Path2D();
  inner.moveTo(px0 + 6, py0 + 34); inner.lineTo(W / 2, py0 + 10); inner.lineTo(px1 - 6, py0 + 34); inner.lineTo(px1 - 6, py1 - 6); inner.lineTo(px0 + 6, py1 - 6); inner.closePath();
  // frosted panel background
  a.fillStyle = '#c9ced6'; a.fill(panel); o.fillStyle = 'rgb(255,120,255)'; o.fill(panel); h.fillStyle = 'rgb(118,118,118)'; h.fill(panel);
  // medallion chain motif
  const motif = new Path2D(); const cx = W / 2; let y = py0 + 52;
  while (y < py1 - 26) {
    const R = pw * 0.3;
    motif.moveTo(cx + R, y); motif.arc(cx, y, R, 0, TAU);
    motif.moveTo(cx + R * 0.45, y); motif.arc(cx, y, R * 0.45, 0, TAU);
    motif.moveTo(cx, y - R); motif.lineTo(cx, y + R); motif.moveTo(cx - R, y); motif.lineTo(cx + R, y);
    // diamond link
    const yd = y + R + 12; motif.moveTo(cx, yd - 11); motif.lineTo(cx + 8, yd); motif.lineTo(cx, yd + 11); motif.lineTo(cx - 8, yd); motif.closePath();
    // side scrolls
    spiral(motif, cx - pw * 0.33, y + R + 6, 6, 0, 1, 1.2); spiral(motif, cx + pw * 0.33, y + R + 6, 6, Math.PI, -1, 1.2);
    y += 2 * R + 26;
  }
  for (const [ctx, st, lw] of [[a, 'rgba(70,78,92,0.95)', 2.2], [h, 'rgb(40,40,40)', 2.6], [o, 'rgb(255,150,255)', 2.6]]) {
    ctx.strokeStyle = st; ctx.lineWidth = lw; ctx.stroke(panel); ctx.lineWidth = lw * 0.7; ctx.stroke(inner); ctx.lineWidth = lw; ctx.stroke(motif);
  }
  // fuller groove shadow line (subtle) above the panel
  a.fillStyle = 'rgba(120,130,145,0.18)'; a.fillRect(W / 2 - 6, H * 0.18, 12, H * (1 - 0.18 - 0.31));
  const nrm = heightToNormal(Hc, 3.5, false);
  swordTex = { map: canvasTex(THREE, A, true, 8), normalMap: canvasTex(THREE, nrm, false, 8), rough: canvasTex(THREE, O, false, 8) };
  return swordTex;
}

function bladeGeometry(THREE, fast) {
  const len = SW.tip - SW.base, rings = fast ? 22 : 40;
  // cross-section (top side, left edge -> right edge): [x (fraction of half width), z (fraction of half thickness), isFuller]
  const top = [[-1, 0, 0], [-0.62, 0.78, 0], [-0.27, 1, 0], [-0.14, 1, 1], [0, 1, 1], [0.14, 1, 1], [0.27, 1, 0], [0.62, 0.78, 0], [1, 0, 0]];
  const loop = top.concat(top.slice(1, -1).reverse().map(([x, z, f]) => [x, -z, f]));
  const L = loop.length, pos = [], uv = [];
  const pt = (k, j, out) => {
    const t = j / rings, y = SW.base + t * len;
    const s = clamp((t - 0.84) / 0.16, 0, 1);
    const hw = (0.025 - 0.0065 * Math.min(t / 0.84, 1)) * Math.pow(1 - s, 0.85);
    const ht = (0.0036 - 0.0012 * t) * (1 - 0.7 * s) + 0.0002;
    const fd = 0.6 * smooth(0.29, 0.36, t) * (1 - smooth(0.66, 0.8, t));
    const [x, z, f] = loop[k % L];
    let zz = z * ht; if (f) zz = Math.sign(z) * ht * (1 - fd * (Math.abs(x) < 0.01 ? 1 : 0.8));
    out[0] = x * hw; out[1] = y; out[2] = zz; out[3] = x * 0.5 + 0.5; out[4] = t;
  };
  const A = [0, 0, 0, 0, 0], B = [0, 0, 0, 0, 0], C = [0, 0, 0, 0, 0], D = [0, 0, 0, 0, 0];
  for (let j = 0; j < rings; j++) for (let k = 0; k < L; k++) {
    pt(k, j, A); pt(k + 1, j, B); pt(k, j + 1, C); pt(k + 1, j + 1, D);
    for (const P of [A, C, B, B, C, D]) { pos.push(P[0], P[1], P[2]); uv.push(P[3], P[4]); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  // orient outward (|z| side)
  const n = g.attributes.normal.array, p = g.attributes.position.array; let s = 0;
  for (let i = 0; i < p.length; i += 3) s += p[i] * n[i] + p[i + 2] * n[i + 2];
  if (s < 0) { for (let i = 0; i < p.length; i += 9) for (let c = 0; c < 3; c++) { const t1 = p[i + 3 + c]; p[i + 3 + c] = p[i + 6 + c]; p[i + 6 + c] = t1; const t2 = uv; } }
  if (s < 0) { const u = g.attributes.uv.array; for (let i = 0; i < u.length; i += 6) for (let c = 0; c < 2; c++) { const t = u[i + 2 + c]; u[i + 2 + c] = u[i + 4 + c]; u[i + 4 + c] = t; } g.computeVertexNormals(); }
  return g;
}

export function buildSword(THREE, { envMap = null, quality = 'high' } = {}) {
  const fast = quality === 'fast', q = fast ? 0.55 : 1, seg = (n) => Math.max(6, Math.round(n * q));
  const tex = getSwordTextures(THREE);
  const group = new THREE.Group(); group.name = 'Sword';
  // --- blade ---
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tex.map, normalMap: tex.normalMap, roughnessMap: tex.rough, metalnessMap: tex.rough,
    metalness: 1, roughness: 1, envMap, envMapIntensity: 1.25 });
  bladeMat.normalScale.set(0.8, 0.8);
  const blade = new THREE.Mesh(bladeGeometry(THREE, fast), bladeMat); blade.name = 'Blade';
  // --- gold furniture (guard, langet, collars, pommel) : one mesh, vertex colours for the pale rings ---
  const gb = new Builder(THREE), GOLD = 0xffffff, PALE = 0xd8d4cc;
  const gy = 0.112; // guard centre height
  gb.add(superEllipsoid(THREE, 0.45, seg(16), seg(10)), { m: M4(THREE, 0, gy, 0, 0, 0, 0, 0.026, 0.017, 0.015) });
  for (const sx of [-1, 1]) {
    const ang = 0.42; // arms angle up in a shallow V
    const dx = Math.cos(ang) * sx, dy = Math.sin(ang), Larm = 0.1, ox = 0.018 * sx, oy = gy + 0.002;
    const mid = new THREE.Vector3(ox + dx * Larm / 2, oy + dy * Larm / 2, 0);
    gb.add(new THREE.CylinderGeometry(0.0068, 0.0092, Larm, seg(12), 1), { m: M4(THREE, mid.x, mid.y, 0, 0, 0, -sx * (Math.PI / 2 - ang)) });
    const ex = ox + dx * Larm, ey = oy + dy * Larm;
    gb.add(new THREE.TorusGeometry(0.0078, 0.0024, seg(8), seg(16)), { m: M4(THREE, ex - dx * 0.004, ey - dy * 0.004, 0, 0, 0, -sx * (Math.PI / 2 - ang) + Math.PI / 2, 1, 1, 1).multiply(M4(THREE, 0, 0, 0, Math.PI / 2, 0, 0)) });
    gb.add(new THREE.SphereGeometry(0.0125, seg(14), seg(10)), { m: M4(THREE, ex + dx * 0.009, ey + dy * 0.009, 0) });
    gb.add(new THREE.SphereGeometry(0.0045, seg(8), seg(6)), { m: M4(THREE, ex + dx * 0.022, ey + dy * 0.022, 0) });
  }
  // langet spike over the blade
  gb.add(new THREE.ConeGeometry(0.0115, 0.1, 4, 1), { m: M4(THREE, 0, gy + 0.058, 0, 0, Math.PI / 4, 0, 1, 1, 0.62) });
  gb.add(new THREE.ConeGeometry(0.011, 0.03, 4, 1), { m: M4(THREE, 0, gy - 0.026, 0, Math.PI, Math.PI / 4, 0, 1, 1, 0.8) });
  // upper collar under the guard
  const lathe = (pts, n) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n);
  gb.add(lathe([[0.0001, 0.105], [0.0135, 0.104], [0.0158, 0.096], [0.0158, 0.086], [0.0148, 0.082], [0.0001, 0.082]], seg(20)));
  gb.add(new THREE.TorusGeometry(0.0152, 0.0022, seg(6), seg(20)), { m: M4(THREE, 0, 0.0785, 0, Math.PI / 2, 0, 0), col: PALE });
  gb.add(new THREE.TorusGeometry(0.0152, 0.0022, seg(6), seg(20)), { m: M4(THREE, 0, -0.171, 0, Math.PI / 2, 0, 0), col: PALE });
  // lower collar + pommel
  gb.add(lathe([[0.0001, -0.172], [0.0148, -0.174], [0.0158, -0.18], [0.0158, -0.2], [0.0135, -0.205], [0.0152, -0.21], [0.0152, -0.215], [0.012, -0.222],
    [0.0165, -0.232], [0.018, -0.24], [0.016, -0.248], [0.0125, -0.252], [0.0001, -0.253]], seg(20)));
  gb.add(new THREE.TorusGeometry(0.0145, 0.0018, seg(6), seg(20)), { m: M4(THREE, 0, -0.209, 0, Math.PI / 2, 0, 0), col: PALE });
  for (let k = 0; k < 4; k++) { // little gold prongs holding the gem
    const a = k * TAU / 4 + Math.PI / 4;
    gb.add(new THREE.ConeGeometry(0.004, 0.02, 4, 1), { m: M4(THREE, Math.cos(a) * 0.0125, -0.258, Math.sin(a) * 0.0125, 0, 0, 0).multiply(M4(THREE, 0, 0, 0, Math.sin(a) * -0.35 + Math.PI, 0, Math.cos(a) * 0.35)) });
  }
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xffc85c, metalness: 1, roughness: 0.2, envMap, envMapIntensity: 1.2, vertexColors: true });
  const gold = new THREE.Mesh(gb.build(false), goldMat); gold.name = 'Gold';
  // --- twisted rose-copper grip ---
  const gy0 = -0.17, gy1 = 0.079, gr = 0.0138;
  const gripGeo = loft(THREE, (u, v, o) => {
    const a = u * TAU, y = gy0 + (gy1 - gy0) * v, tw = (y - gy0) * TAU * 30;
    const w = Math.abs(Math.sin((a * 3 + tw) / 2)); const rr = gr * (0.9 + 0.13 * Math.pow(w, 0.6));
    o.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
  }, fast ? 14 : 20, fast ? 34 : 52, true);
  { // darken the grooves via vertex colour
    const p = gripGeo.attributes.position, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const rr = Math.hypot(p.getX(i), p.getZ(i)) / gr; const k = clamp((rr - 0.9) / 0.13, 0, 1); const b = 0.45 + 0.55 * k; c[i * 3] = b; c[i * 3 + 1] = b * 0.97; c[i * 3 + 2] = b * 0.95; }
    gripGeo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  const gripMat = new THREE.MeshStandardMaterial({ color: 0xe0a48e, metalness: 0.75, roughness: 0.38, envMap, envMapIntensity: 1.0, vertexColors: true });
  const grip = new THREE.Mesh(gripGeo, gripMat); grip.name = 'Grip';
  // --- blue gem ---
  const gemMat = new THREE.MeshStandardMaterial({ color: 0x3550ff, emissive: 0x1830c0, emissiveIntensity: 0.55, metalness: 0.1, roughness: 0.06, envMap, envMapIntensity: 1.6 });
  const gem = new THREE.Mesh(new THREE.SphereGeometry(0.0135, seg(20), seg(14)), gemMat); gem.name = 'Gem';
  gem.position.y = -0.266; gem.scale.set(1, 1.18, 1);
  group.add(blade, gold, grip, gem);
  return {
    group, base: SW.base, tip: SW.tip, width: SW.width,
    dispose() { for (const m of [blade, gold, grip, gem]) { m.geometry.dispose(); m.material.dispose(); } group.removeFromParent(); },
  };
}

/* ============================== knight ============================== */
// texture atlas regions [u0, v0, w, h]
const R = {
  PLATE: [0, 0.5, 0.5, 0.5],      // plate with engraved centre + edge bands (torso, helmet)
  DENSE: [0.5, 0.5, 0.5, 0.5],    // densely engraved plate (limbs)
  LAMES: [0, 0, 0.5, 0.5],        // 8 overlapping lames with rivets (tassets, pauldrons, sabatons, gauntlets)
  MAIL: [0.5, 0, 0.25, 0.5],      // riveted mail
  LEATHER: [0.75, 0.25, 0.25, 0.25],
  POLISH: [0.75, 0, 0.25, 0.25],  // plain polished plate
};
const lameReg = (i, n = 8) => [R.LAMES[0], R.LAMES[1] + R.LAMES[3] * (1 - (i % n + 1) / n), R.LAMES[2], R.LAMES[3] / n];

let atlas = null;
function getAtlas(THREE) {
  if (atlas) return atlas;
  const S = 1024;
  const A = makeCanvas(S, S), Hc = makeCanvas(S, S), O = makeCanvas(S, S);
  const a = A.getContext('2d'), h = Hc.getContext('2d'), o = O.getContext('2d');
  const rect = (reg) => [reg[0] * S, (1 - reg[1] - reg[3]) * S, reg[2] * S, reg[3] * S];
  const fill = (reg, col, ht, rough, metal) => {
    const [x, y, w, hh] = rect(reg);
    a.fillStyle = col; a.fillRect(x, y, w, hh); h.fillStyle = `rgb(${ht},${ht},${ht})`; h.fillRect(x, y, w, hh);
    o.fillStyle = `rgb(255,${rough},${metal})`; o.fillRect(x, y, w, hh);
  };
  // engraved stroke on all three maps; ctx transform set by caller via fn
  const engrave = (path, lw, dark = 'rgba(48,50,56,0.85)', rough = 150, metal = 230, depth = 40) => {
    a.strokeStyle = dark; a.lineWidth = lw; a.stroke(path);
    h.strokeStyle = `rgb(${depth},${depth},${depth})`; h.lineWidth = lw * 1.1; h.stroke(path);
    o.strokeStyle = `rgb(255,${rough},${metal})`; o.lineWidth = lw * 1.2; o.stroke(path);
  };
  const within = (reg, fn) => { const [x, y, w, hh] = rect(reg); for (const c of [a, h, o]) { c.save(); c.beginPath(); c.rect(x, y, w, hh); c.clip(); c.translate(x, y); } fn(w, hh); for (const c of [a, h, o]) c.restore(); };
  const brushed = (reg, seed, n) => {
    const r = rng(seed); within(reg, (w, hh) => {
      for (let i = 0; i < n; i++) {
        const x = r() * w, y = r() * hh, l = 20 + r() * 90;
        a.strokeStyle = r() < 0.5 ? `rgba(255,255,255,${0.04 + r() * 0.06})` : `rgba(60,64,72,${0.04 + r() * 0.06})`; a.lineWidth = 1; a.beginPath(); a.moveTo(x, y); a.lineTo(x + l, y + r() * 4 - 2); a.stroke();
      }
    });
  };
  const SILVER = '#a9adb5';
  // a band of fine scroll engraving: (x, y) top-left, w across, L along; vertical or horizontal
  const band = (x, y, w, L, vertical, cell, seed, tone = 'rgba(120,124,134,0.35)') => {
    for (const c of [a, h, o]) { c.save(); c.translate(x, y); if (!vertical) { c.translate(0, w); c.rotate(-Math.PI / 2); } c.beginPath(); c.rect(0, 0, w, L); c.clip(); }
    a.fillStyle = tone; a.fillRect(0, 0, w, L); o.fillStyle = 'rgb(255,125,235)'; o.fillRect(0, 0, w, L);
    engrave(scrollField(w, L, cell, rng(seed)), 0.9, 'rgba(38,40,46,0.8)', 150, 230, 60);
    const bp = new Path2D(); for (const bx of [0.8, 3.2, w - 3.2, w - 0.8]) { bp.moveTo(bx, 0); bp.lineTo(bx, L); }
    engrave(bp, 1.1, 'rgba(30,32,38,0.9)', 140, 230, 40);
    for (const c of [a, h, o]) c.restore();
  };
  // ---------- PLATE ----------
  fill(R.PLATE, SILVER, 128, 52, 255);
  brushed(R.PLATE, 3, 700);
  within(R.PLATE, (w, hh) => {
    a.globalAlpha = 0.22; h.globalAlpha = 0.18; engrave(scrollField(w, hh, 26, rng(11)), 0.8, 'rgba(70,72,80,0.6)', 100, 240, 90); a.globalAlpha = 1; h.globalAlpha = 1;
    band(w / 2 - 22, 0, 44, hh, true, 13, 1);
    band(-22, 0, 44, hh, true, 13, 2); band(w - 22, 0, 44, hh, true, 13, 3);
    band(0, 0, 22, w, false, 9, 6); band(0, hh - 22, 22, w, false, 9, 7);
  });
  // ---------- DENSE ----------
  fill(R.DENSE, '#a2a6ae', 128, 68, 255);
  brushed(R.DENSE, 5, 600);
  within(R.DENSE, (w, hh) => {
    a.globalAlpha = 0.3; h.globalAlpha = 0.25; engrave(scrollField(w, hh, 18, rng(12)), 0.8, 'rgba(60,62,70,0.6)', 110, 240, 80); a.globalAlpha = 1; h.globalAlpha = 1;
    for (let x = 0, k = 0; x < w; x += 64, k++) band(x + 10, 0, 40, hh, true, 12, 20 + k);
    for (let y = 0; y < hh; y += 128) {
      const p = new Path2D(); p.moveTo(0, y + 2); p.lineTo(w, y + 2); p.moveTo(0, y + 6); p.lineTo(w, y + 6);
      engrave(p, 1.6, 'rgba(36,38,44,0.9)', 140, 230, 30);
    }
  });
  // ---------- LAMES ----------
  fill(R.LAMES, SILVER, 128, 56, 255);
  brushed(R.LAMES, 9, 600);
  within(R.LAMES, (w, hh) => {
    const n = 8, lh = hh / n;
    for (let i = 0; i < n; i++) {
      const y0 = i * lh;
      const g = h.createLinearGradient(0, y0, 0, y0 + lh); g.addColorStop(0, 'rgb(80,80,80)'); g.addColorStop(0.85, 'rgb(165,165,165)'); g.addColorStop(1, 'rgb(185,185,185)');
      h.fillStyle = g; h.fillRect(0, y0, w, lh);
      const ga = a.createLinearGradient(0, y0, 0, y0 + lh); ga.addColorStop(0, 'rgba(25,27,30,0.6)'); ga.addColorStop(0.1, 'rgba(30,32,36,0)'); ga.addColorStop(1, 'rgba(0,0,0,0)');
      a.fillStyle = ga; a.fillRect(0, y0, w, lh);
      band(0, y0 + lh * 0.3, lh * 0.36, w, false, 9, 40 + i);
      const e = new Path2D(); e.moveTo(0, y0 + lh - 3); e.lineTo(w, y0 + lh - 3);
      a.strokeStyle = 'rgba(235,238,245,0.3)'; a.lineWidth = 2.5; a.stroke(e); h.strokeStyle = 'rgb(225,225,225)'; h.lineWidth = 4; h.stroke(e);
      for (let x = 12; x < w; x += 32) {
        const cy = y0 + lh - 10;
        const rg = h.createRadialGradient(x, cy, 0, x, cy, 4.5); rg.addColorStop(0, 'rgb(255,255,255)'); rg.addColorStop(1, 'rgba(160,160,160,0)');
        h.fillStyle = rg; h.beginPath(); h.arc(x, cy, 4.5, 0, TAU); h.fill();
        a.fillStyle = 'rgba(240,242,246,0.8)'; a.beginPath(); a.arc(x - 0.8, cy - 0.8, 1.8, 0, TAU); a.fill();
        a.strokeStyle = 'rgba(30,30,35,0.7)'; a.lineWidth = 1; a.beginPath(); a.arc(x, cy, 3.6, 0, TAU); a.stroke();
      }
    }
  });
  // ---------- MAIL ----------
  fill(R.MAIL, '#2a2c30', 40, 120, 255);
  within(R.MAIL, (w, hh) => {
    const s = 9;
    for (let y = 0, row = 0; y < hh + s; y += s * 0.7, row++) for (let x = (row % 2) * s / 2; x < w + s; x += s) {
      a.strokeStyle = '#a4a8b0'; a.lineWidth = 2.4; a.beginPath(); a.ellipse(x, y, s * 0.48, s * 0.42, 0.5, 0, TAU); a.stroke();
      h.strokeStyle = 'rgb(220,220,220)'; h.lineWidth = 2.6; h.beginPath(); h.ellipse(x, y, s * 0.48, s * 0.42, 0.5, 0, TAU); h.stroke();
      o.strokeStyle = 'rgb(255,70,255)'; o.lineWidth = 2.6; o.beginPath(); o.ellipse(x, y, s * 0.48, s * 0.42, 0.5, 0, TAU); o.stroke();
    }
  });
  // ---------- LEATHER ----------
  fill(R.LEATHER, '#ffffff', 128, 190, 0); // vertex colour gives the hue
  within(R.LEATHER, (w, hh) => {
    const r = rng(21);
    for (let i = 0; i < 2500; i++) { const v = 200 + r() * 55; a.fillStyle = `rgba(${v * 0.9},${v * 0.85},${v * 0.8},0.35)`; a.fillRect(r() * w, r() * hh, 2, 2); }
    const st = new Path2D(); for (const y of [10, hh - 10]) for (let x = 0; x < w; x += 10) { st.moveTo(x, y); st.lineTo(x + 5, y); }
    a.strokeStyle = 'rgba(255,240,210,0.9)'; a.lineWidth = 2; a.stroke(st); h.strokeStyle = 'rgb(170,170,170)'; h.lineWidth = 2; h.stroke(st);
  });
  // ---------- POLISH ----------
  fill(R.POLISH, '#b8bcc3', 128, 38, 255);
  brushed(R.POLISH, 13, 300);
  const nrm = heightToNormal(Hc, 2.2, false);
  atlas = { map: canvasTex(THREE, A, true), normalMap: canvasTex(THREE, nrm, false), orm: canvasTex(THREE, O, false) };
  return atlas;
}

// bone indices
const B = { body: 0, head: 1, uaL: 2, faL: 3, handL: 4, uaR: 5, faR: 6, handR: 7, thL: 8, shL: 9, thR: 10, shR: 11 };
const JOINT = [
  [0, 0.95, 0], [0, 1.65, 0.06],
  [0.205, 1.41, -0.01], [0.205, 1.12, -0.01], [0.205, 0.80, 0.03],
  [-0.205, 1.41, -0.01], [-0.205, 1.12, -0.01], [-0.205, 0.80, 0.03],
  [0.095, 0.93, 0], [0.095, 0.50, 0], [-0.095, 0.93, 0], [-0.095, 0.50, 0],
];
const UA = 0.29, FA = 0.28;                     // arm bone lengths
const WRIST = [0, -0.068, 0.034];               // wrist in hand (grip) space
const NECK = [0, 1.55, -0.01];                  // skull base in knight space
const HEAD_TO_NECK = [0, -0.10, 0.07];          // from the eye point to the skull base, in head (camera) space
const TH = 0.43;

const knightGeo = {};
function buildKnightGeometry(THREE, fast) {
  const key = fast ? 'fast' : 'high';
  if (knightGeo[key]) return knightGeo[key];
  const q = fast ? 0.55 : 1, sg = (n) => Math.max(5, Math.round(n * q));
  const b = new Builder(THREE), V = (x, y, z) => new THREE.Vector3(x, y, z);
  const tmp = [0, 0, 0, 0, 0, 0, 0];
  const off = (bone) => V(...JOINT[bone]);
  const ranges = {};

  /* ---------------- BODY (bone 0, joint at hips) ---------------- */
  const J0 = off(B.body);
  // breastplate + backplate: rings [v, y, a(half width), bFront, bBack, ridgeF, ridgeB]
  const torso = [
    [0.00, 1.065, 0.148, 0.118, 0.112, 0.010, 0.004],
    [0.10, 1.10, 0.156, 0.128, 0.118, 0.016, 0.005],
    [0.28, 1.18, 0.174, 0.150, 0.128, 0.022, 0.008],
    [0.48, 1.265, 0.186, 0.160, 0.132, 0.024, 0.010],
    [0.66, 1.345, 0.19, 0.150, 0.130, 0.018, 0.010],
    [0.80, 1.415, 0.184, 0.128, 0.118, 0.010, 0.006],
    [0.90, 1.455, 0.152, 0.110, 0.105, 0.004, 0.004],
    [1.00, 1.478, 0.098, 0.086, 0.084, 0.0, 0.0],
  ];
  b.add(loft(THREE, (u, v, o) => {
    const ph = (u - 0.5) * TAU, [y0, A, bf, bb, rf, rb] = tab(torso, v, tmp);
    const c = Math.cos(ph), front = c > 0;
    let z = c * (front ? bf : bb), x = Math.sin(ph) * A;
    const t = Math.abs(ph) / 0.9;                  // centre ridge (peascod) front
    if (front && t < 1) z += rf * Math.pow(1 - t, 1.6);
    const tb = (Math.PI - Math.abs(ph)) / 0.5; if (!front && tb < 1) z -= rb * Math.pow(1 - tb, 1.6);
    let y = y0; if (v < 0.12) y -= (1 - v / 0.12) * 0.04 * Math.max(0, 1 - Math.abs(ph) / 0.9) * (front ? 1 : 0); // V point at the waist
    o.set(x, y, z).sub(J0);
  }, sg(48), sg(22)), { bone: B.body, offset: J0, reg: R.PLATE });
  // gorget (2 lames)
  for (let i = 0; i < 2; i++) {
    const y0 = 1.45 + i * 0.055, y1 = y0 + 0.065;
    b.add(loft(THREE, (u, v, o) => {
      const ph = u * TAU, r = (0.098 - i * 0.016) * (1 + 0.06 * v) - 0.008 * (1 - v);
      o.set(Math.sin(ph) * r, y1 - (y1 - y0) * v, Math.cos(ph) * r * 0.92 - 0.01).sub(J0);
    }, sg(28), 3), { bone: B.body, offset: J0, reg: lameReg(i + 3) });
  }
  // belt (tinted leather) + buckle
  ranges.belt = b.add(loft(THREE, (u, v, o) => {
    const ph = (u - 0.5) * TAU, y = 1.105 - 0.042 * v, c = Math.cos(ph);
    o.set(Math.sin(ph) * 0.158, y, c * (c > 0 ? 0.133 : 0.122)).sub(J0);
  }, sg(40), 2), { bone: B.body, offset: J0, reg: R.LEATHER, col: 0x6a4a30 });
  b.add(superEllipsoid(THREE, 0.4, 10, 8), { m: M4(THREE, 0, 1.084 - 0.95, 0.138, 0, 0, 0, 0.022, 0.02, 0.008), reg: R.POLISH, bone: B.body, offset: J0, col: 0xe8d9a0 });
  // tassets: two plate skirts (left/right) of 6 lames, open in an arch at front and back
  const NL = 6, tTop = 1.075, tBot = 0.72;
  const gapF = (v) => 0.5 * smooth(0.12, 1, v) ** 0.7, gapB = (v) => 0.36 * smooth(0.3, 1, v) ** 0.7;
  for (const side of [1, -1]) for (let i = 0; i < NL; i++) {
    const va = i / NL, vb = (i + 1) / NL;
    b.add(loft(THREE, (u, v, o) => {
      const vv = va + (vb - va) * (v * 1.12); // overlap next lame
      const y = tTop - (tTop - tBot) * vv;
      const A = 0.156 + 0.105 * Math.pow(vv, 1.1), bf = 0.128 + 0.06 * vv, bb = 0.12 + 0.055 * vv;
      const flare = 1 + 0.022 * v;
      const p0 = gapF(vv), p1 = Math.PI - gapB(vv), ph = (p0 + (p1 - p0) * u) * side;
      const c = Math.cos(ph);
      o.set(Math.sin(ph) * A * flare, y, c * (c > 0 ? bf : bb) * flare).sub(J0);
    }, sg(30), 3, false), { bone: B.body, offset: J0, reg: lameReg(i) });
  }
  // mail at the groin (seen through the tasset arches)
  b.add(loft(THREE, (u, v, o) => {
    const ph = u * TAU, y = 1.08 - 0.27 * v, sh = v > 0.85 ? (1 - v) / 0.15 : 1;
    const A = (0.146 - 0.03 * v) * (0.35 + 0.65 * sh), Bz = (0.114 - 0.02 * v) * (0.35 + 0.65 * sh);
    o.set(Math.sin(ph) * A, y, Math.cos(ph) * Bz).sub(J0);
  }, sg(28), 6), { bone: B.body, offset: J0, reg: R.MAIL });
  // upright haute-pieces ("spikes") on the shoulders by the neck
  for (const s of [1, -1]) {
    b.add(new THREE.ConeGeometry(0.02, 0.12, 4, 1), { m: M4(THREE, s * 0.16, 1.53, -0.005, 0, 0, -s * 0.4, 0.8, 1, 0.3), bone: B.body, reg: R.POLISH });
    b.add(new THREE.SphereGeometry(0.024, 10, 6), { m: M4(THREE, s * 0.15, 1.47, -0.005, 0, 0, -s * 0.4, 0.9, 0.5, 0.4), bone: B.body, reg: R.PLATE });
  }

  /* ---------------- HEAD (bone 1, joint at the eye point) ---------------- */
  const J1 = off(B.head);
  const helm = [
    [0.00, 0.175, 0.000, 0.000, 0.000],
    [0.06, 0.166, 0.055, 0.064, 0.000],
    [0.15, 0.140, 0.092, 0.106, 0.004],
    [0.28, 0.095, 0.113, 0.130, 0.010],
    [0.42, 0.040, 0.118, 0.138, 0.022],
    [0.55, -0.010, 0.117, 0.138, 0.040],
    [0.68, -0.055, 0.112, 0.132, 0.056],
    [0.80, -0.095, 0.104, 0.120, 0.050],
    [0.90, -0.125, 0.098, 0.108, 0.030],
    [1.00, -0.150, 0.096, 0.102, 0.010],
  ];
  const helmPt = (u, v, o, scale = 1) => {
    const ph = (u - 0.5) * TAU, [y, A, Bz, rid] = tab(helm, v, tmp);
    const t = Math.abs(ph) / 1.05;
    o.set(Math.sin(ph) * A * scale, y, -0.06 + (Math.cos(ph) * Bz + (t < 1 ? rid * Math.pow(1 - t, 1.5) : 0)) * scale);
  };
  b.add(loft(THREE, (u, v, o) => helmPt(u, v, o), sg(48), sg(26)), { bone: B.head, offset: J1, reg: R.PLATE });
  // visor edge band + lower rim
  for (const [va, vb2, sc] of [[0.5, 0.535, 1.03], [0.955, 1.0, 1.07]]) {
    b.add(loft(THREE, (u, v, o) => helmPt(u, va + (vb2 - va) * v, o, sc), sg(48), 2), { bone: B.head, offset: J1, reg: R.POLISH });
  }
  // crest (comb) running over the skull
  b.add(new THREE.CylinderGeometry(0.176, 0.176, 0.011, sg(40), 1), { m: M4(THREE, 0, 0.042, -0.065, 0, 0, Math.PI / 2, 1, 1, 0.95), bone: B.head, offset: J1, reg: R.POLISH });
  b.add(new THREE.CylinderGeometry(0.168, 0.168, 0.016, sg(40), 1), { m: M4(THREE, 0, 0.0, -0.065, 0, 0, Math.PI / 2, 0.5, 1, 0.95), bone: B.head, offset: J1, reg: R.POLISH });
  // dark eye openings either side of the visor ridge + breathing slit row
  const sp = V(0, 0, 0);
  for (const s of [1, -1]) {
    { // sight slit each side of the visor ridge
      const ph = 0.3 * s; helmPt(ph / TAU + 0.5, 0.465, sp);
      b.add(superEllipsoid(THREE, 0.35, 10, 6), { m: M4(THREE, sp.x * 0.985, sp.y, sp.z - 0.003, 0, ph, 0, 0.04, 0.0072, 0.012), bone: B.head, offset: J1, reg: R.LEATHER, col: 0x050506 });
    }
    helmPt(0.5 + 1.45 * s / TAU, 0.5, sp);                                 // visor pivot
    b.add(new THREE.SphereGeometry(0.012, 8, 6), { m: M4(THREE, sp.x, sp.y, sp.z, 0, 0, 0, 1, 1, 1), bone: B.head, offset: J1, reg: R.POLISH });
  }

  /* ---------------- ARMS ---------------- */
  for (const side of [1, -1]) {
    const ua = side > 0 ? B.uaL : B.uaR, fa = side > 0 ? B.faL : B.faR, hd = side > 0 ? B.handL : B.handR;
    const Jua = off(ua), Jfa = off(fa), Jhd = off(hd);
    const mir = (m) => (side > 0 ? m : new THREE.Matrix4().makeScale(-1, 1, 1).multiply(m));
    // pauldron: domed cap + 3 lames, shifted outward
    b.add(loft(THREE, (u, v, o) => {
      const ph = u * TAU, y = 0.075 - 0.085 * v, r = 0.09 * Math.sin(Math.min(1, v * 1.15) * Math.PI / 2) + 0.001;
      o.set(Math.sin(ph) * r * 1.05 + 0.012, y - 0.02 * Math.max(0, Math.sin(ph)) * v, Math.cos(ph) * r * 0.97);
    }, sg(30), sg(10)), { m: mir(new THREE.Matrix4()), bone: ua, offset: Jua, reg: R.PLATE });
    for (let i = 0; i < 4; i++) {
      const y0 = -0.012 - i * 0.04;
      b.add(loft(THREE, (u, v, o) => {
        const ph = u * TAU, r = (0.086 - i * 0.007) * (1 + 0.07 * v);
        o.set(Math.sin(ph) * r * 1.03 + 0.01 - i * 0.003, y0 - 0.05 * v - 0.018 * Math.max(0, Math.sin(ph)), Math.cos(ph) * r * 0.95);
      }, sg(30), 2), { m: mir(new THREE.Matrix4()), bone: ua, offset: Jua, reg: lameReg(i + 1) });
    }
    // rerebrace
    b.add(loft(THREE, (u, v, o) => { const ph = u * TAU, r = 0.054 - 0.008 * v; o.set(Math.sin(ph) * r, -0.11 - 0.15 * v, Math.cos(ph) * r); }, sg(20), 3),
      { bone: ua, offset: Jua, reg: R.DENSE });
    // couter (elbow cop) with a side fan
    b.add(new THREE.SphereGeometry(0.05, sg(16), sg(10)), { m: mir(M4(THREE, 0, -UA + 0.005, -0.012, 0, 0, 0, 1, 1.05, 0.85)), bone: ua, offset: Jua, reg: R.PLATE });
    b.add(new THREE.SphereGeometry(0.05, sg(14), sg(8)), { m: mir(M4(THREE, 0.04, -UA + 0.01, 0.0, 0, 0, 0.2, 0.25, 1.0, 0.9)), bone: ua, offset: Jua, reg: R.POLISH });
    // vambrace + flared gauntlet cuff
    b.add(loft(THREE, (u, v, o) => { const ph = u * TAU, r = 0.049 - 0.009 * v; o.set(Math.sin(ph) * r, -0.03 - 0.2 * v, Math.cos(ph) * r); }, sg(20), 3),
      { bone: fa, offset: Jfa, reg: R.DENSE });
    for (let i = 0; i < 2; i++) {
      b.add(loft(THREE, (u, v, o) => { const ph = u * TAU, r = 0.044 + 0.012 * v + i * 0.004; o.set(Math.sin(ph) * r, -0.215 - i * 0.04 - 0.05 * v, Math.cos(ph) * r); }, sg(20), 2),
        { bone: fa, offset: Jfa, reg: lameReg(i + 5) });
    }
    // fist (grip space: grip axis along Z, wrist toward -Y/+Z)
    b.add(superEllipsoid(THREE, 0.55, sg(16), sg(12)), { m: M4(THREE, 0, -0.022, 0.0, 0, 0, 0, 0.037, 0.046, 0.05), bone: hd, offset: Jhd, reg: lameReg(6) });
    b.add(superEllipsoid(THREE, 0.6, 10, 8), { m: mir(M4(THREE, 0.02, 0.016, -0.036, 0.3, 0, -0.5, 0.012, 0.013, 0.026)), bone: hd, offset: Jhd, reg: R.POLISH });
    b.add(superEllipsoid(THREE, 0.5, 10, 8), { m: M4(THREE, 0, -0.05, 0.022, -0.45, 0, 0, 0.034, 0.03, 0.03), bone: hd, offset: Jhd, reg: R.PLATE });
  }

  /* ---------------- LEGS ---------------- */
  for (const side of [1, -1]) {
    const th = side > 0 ? B.thL : B.thR, sh = side > 0 ? B.shL : B.shR, Jth = off(th), Jsh = off(sh);
    const mir = (m) => (side > 0 ? m : new THREE.Matrix4().makeScale(-1, 1, 1).multiply(m));
    // cuisse
    b.add(loft(THREE, (u, v, o) => {
      const ph = (u - 0.5) * TAU, c = Math.cos(ph), r = 0.088 - 0.03 * v;
      o.set(Math.sin(ph) * r, 0.02 - 0.4 * v, c * r * (c > 0 ? 1.08 : 0.98) + 0.006);
    }, sg(24), 4), { bone: th, offset: Jth, reg: R.DENSE });
    // knee cop with side wings + small lames
    b.add(new THREE.SphereGeometry(0.046, sg(16), sg(10)), { m: M4(THREE, 0, -0.005, 0.032, 0, 0, 0, 1, 0.95, 0.7), bone: sh, offset: Jsh, reg: R.PLATE });
    b.add(new THREE.SphereGeometry(0.045, sg(14), sg(8)), { m: mir(M4(THREE, 0.048, -0.005, 0.02, 0, 0.35, 0, 0.22, 1, 0.9)), bone: sh, offset: Jsh, reg: R.POLISH });
    for (const [y0, r] of [[0.06, 0.064], [-0.045, 0.06]]) {
      b.add(loft(THREE, (u, v, o) => { const ph = u * TAU; o.set(Math.sin(ph) * r * (1 + 0.04 * v), y0 - 0.04 * v, Math.cos(ph) * r * 1.05 + 0.006); }, sg(22), 2),
        { bone: sh, offset: Jsh, reg: lameReg(7) });
    }
    // greave with calf
    b.add(loft(THREE, (u, v, o) => {
      const ph = (u - 0.5) * TAU, c = Math.cos(ph), y = -0.07 - 0.335 * v;
      const A = 0.053 - 0.014 * v, bf = 0.054 - 0.014 * v, bb = 0.055 + 0.018 * Math.sin(Math.min(1, v * 1.6) * Math.PI) - 0.014 * v;
      o.set(Math.sin(ph) * A, y, c * (c > 0 ? bf : bb));
    }, sg(24), sg(8)), { bone: sh, offset: Jsh, reg: R.DENSE });
    // sabaton: loft along the foot (z), lame bands across
    const foot = [
      [0.0, -0.074, 0.004, 0.004, -0.45], [0.03, -0.07, 0.03, 0.034, -0.449], [0.08, -0.06, 0.043, 0.048, -0.448], [0.22, -0.02, 0.05, 0.05, -0.452],
      [0.45, 0.04, 0.052, 0.042, -0.462], [0.65, 0.09, 0.05, 0.032, -0.47], [0.85, 0.145, 0.042, 0.022, -0.478],
      [0.95, 0.175, 0.026, 0.015, -0.484], [1.0, 0.188, 0.004, 0.004, -0.488],
    ];
    b.add(loft(THREE, (u, v, o) => {
      const [z, A, Hh, cy] = tab(foot, v, tmp), ps = u * TAU;
      o.set(Math.cos(ps) * A, Math.max(cy + Math.sin(ps) * Hh, -0.5), z);
    }, sg(22), sg(14)), { bone: sh, offset: Jsh, reg: R.LAMES });
  }
  const geo = b.build(true);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2.2);
  knightGeo[key] = { geo, belt: ranges.belt };
  return knightGeo[key];
}

export function createKnight(THREE, { envMap = null, quality = 'high', tint = 0x2d6cdf } = {}) {
  const fast = quality === 'fast';
  const tex = getAtlas(THREE);
  const base = buildKnightGeometry(THREE, fast);
  const geo = base.geo.clone();
  geo.boundingSphere = base.geo.boundingSphere.clone();
  { // tint the belt
    const c = new THREE.Color(tint), col = geo.attributes.color;
    c.multiplyScalar(0.55);
    for (let i = base.belt.start; i < base.belt.start + base.belt.count; i++) col.setXYZ(i, c.r, c.g, c.b);
  }
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, map: tex.map, normalMap: tex.normalMap, roughnessMap: tex.orm, metalnessMap: tex.orm,
    metalness: 1, roughness: 1, envMap, envMapIntensity: 1.3, side: THREE.DoubleSide, emissive: 0x000000,
  });
  const group = new THREE.Group(); group.name = 'Knight';
  const bones = JOINT.map((j, i) => { const bn = new THREE.Bone(); bn.position.set(j[0], j[1], j[2]); bn.name = 'b' + i; group.add(bn); return bn; });
  const inverses = JOINT.map((j) => new THREE.Matrix4().makeTranslation(-j[0], -j[1], -j[2]));
  const skeleton = new THREE.Skeleton(bones, inverses);
  const mesh = new THREE.SkinnedMesh(geo, mat); mesh.name = 'KnightMesh';
  group.add(mesh); mesh.bind(skeleton, new THREE.Matrix4());
  const swordMount = new THREE.Object3D(); swordMount.name = 'SwordMount'; bones[B.handR].add(swordMount);

  /* ---- pose state (all preallocated) ---- */
  const st = { yaw: 0, init: false, phase: 0, amp: 0, down: false, fallT: 0, flashT: 0, flashOn: false, swing: 0 };
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
  const vS = new THREE.Vector3(), vW = new THREE.Vector3(), vE = new THREE.Vector3(), vP = new THREE.Vector3(), vH = new THREE.Vector3();
  const qG = new THREE.Quaternion(), qGi = new THREE.Quaternion(), qB = new THREE.Quaternion(), qT = new THREE.Quaternion(), qH = new THREE.Quaternion(), qY = new THREE.Quaternion();
  const qFlip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const qRestHand = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI + 0.7, 0, 0));
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
  // fallen: swords lie flat beside the body, pointing out and toward the feet
  const qDownL = handQuat(THREE, new THREE.Vector3(0.55, -0.8, -0.12), new THREE.Vector3(0.3, 0.1, -1), new THREE.Quaternion());
  const qDownR = handQuat(THREE, new THREE.Vector3(-0.55, -0.8, -0.12), new THREE.Vector3(-0.3, 0.1, -1), new THREE.Quaternion());
  const mBasis = new THREE.Matrix4(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
  const wristOff = new THREE.Vector3(...WRIST), neckRest = new THREE.Vector3(...NECK), h2n = new THREE.Vector3(...HEAD_TO_NECK);
  const hipPivot = new THREE.Vector3(...JOINT[B.body]);
  const fall = { q0: new THREE.Quaternion(), p0: new THREE.Vector3(), axis: new THREE.Vector3(), q: new THREE.Quaternion(), pivot: new THREE.Vector3() };
  const flashCol = new THREE.Color();

  // body-frame transform of a rest point: hips pivot + lean rotation + bob
  const bodyPoint = (src, out) => out.copy(src).sub(hipPivot).applyQuaternion(qB).add(bones[B.body].position);

  function setLimb(bone, from, to, poleDir, stretch) {
    // bone local -Y points from `from` to `to`; local +Z faces away from the pole (inner side of the bend)
    ay.subVectors(from, to).normalize();
    az.copy(poleDir).multiplyScalar(-1); az.addScaledVector(ay, -az.dot(ay));
    if (az.lengthSq() < 1e-6) az.set(0, 0, 1).addScaledVector(ay, -ay.z);
    az.normalize(); ax.crossVectors(ay, az).normalize();
    mBasis.makeBasis(ax, ay, az); bone.quaternion.setFromRotationMatrix(mBasis);
    bone.position.copy(from); bone.scale.set(1, stretch, 1);
  }

  // arm: S (local shoulder), hand pos/quat in group-local space (null => rest)
  function solveArm(side, handPos, handQuat) {
    const ua = bones[side > 0 ? B.uaL : B.uaR], fa = bones[side > 0 ? B.faL : B.faR], hd = bones[side > 0 ? B.handL : B.handR];
    const js = JOINT[side > 0 ? B.uaL : B.uaR]; bodyPoint(v1.set(js[0], js[1], js[2]), vS);
    if (handPos) { vH.copy(handPos); qH.copy(handQuat); }
    else {
      // resting arm, swinging gently while walking
      const sw = st.down ? 0 : st.swing * side;
      vW.set(vS.x + side * 0.075, vS.y - 0.545, vS.z + 0.06 + sw * 0.12);
      if (st.down) vW.set(vS.x + side * 0.32, vS.y - 0.42, vS.z + 0.05);
      if (st.down) qH.copy(side > 0 ? qDownL : qDownR);
      else { qH.copy(qRestHand); qT.setFromAxisAngle(X, -sw * 0.4); qH.premultiply(qT); }
      vH.copy(wristOff).applyQuaternion(qH); vH.multiplyScalar(-1).add(vW);
    }
    vW.copy(wristOff).applyQuaternion(qH).add(vH);
    // 2-bone IK
    v2.subVectors(vW, vS); let d = v2.length();
    const reach = UA + FA, stretch = clamp(d / (reach * 0.995), 1, 1.12);
    const L1 = UA * stretch, L2 = FA * stretch;
    d = clamp(d, Math.abs(L1 - L2) + 1e-3, (L1 + L2) * 0.9995);
    v2.normalize();
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), hh = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    vP.set(side * 0.55, -0.45, -0.7).applyQuaternion(qB);           // elbows point out, down and back
    v3.copy(vP).addScaledVector(v2, -vP.dot(v2)).normalize();
    vE.copy(vS).addScaledVector(v2, a).addScaledVector(v3, hh);
    v4.copy(vS).addScaledVector(v2, d);                              // reachable wrist
    setLimb(ua, vS, vE, vP, stretch);
    setLimb(fa, vE, v4, vP, stretch);
    hd.position.copy(vH); hd.quaternion.copy(qH); hd.scale.set(1, 1, 1);
  }

  function legs() {
    const a = st.amp, ph = st.phase;
    for (let side = 1; side >= -1; side -= 2) {
      const th = bones[side > 0 ? B.thL : B.thR], sh = bones[side > 0 ? B.shL : B.shR];
      const p = ph + (side > 0 ? 0 : Math.PI), swing = st.down ? 0 : a * Math.sin(p), knee = st.down ? 0.05 : a * (0.25 + 1.1 * Math.max(0, -Math.cos(p))) + 0.04;
      const jt = JOINT[side > 0 ? B.thL : B.thR]; th.position.set(jt[0], jt[1], jt[2]); th.position.y += bones[B.body].position.y - JOINT[0][1];
      th.quaternion.setFromAxisAngle(X, -swing); th.scale.set(1, 1, 1);
      sh.position.set(0, -TH, 0).applyQuaternion(th.quaternion).add(th.position);
      qT.setFromAxisAngle(X, knee); sh.quaternion.copy(th.quaternion).multiply(qT); sh.scale.set(1, 1, 1);
    }
  }

  function setPose({ head, left = null, right = null, dt = 1 / 72, moving = 0 } = {}) {
    dt = Math.min(dt || 0, 0.1);
    updateFlash();
    if (st.down) { updateFall(dt); return; }
    if (!head) return;
    // body yaw follows the head yaw smoothly (never more than ~45° behind)
    v1.set(0, 0, -1).applyQuaternion(head.quat);
    const target = Math.atan2(-v1.x, -v1.z) + Math.PI, pitch = Math.asin(clamp(v1.y, -1, 1));
    if (!st.init) { st.yaw = target; st.init = true; }
    let diff = Math.atan2(Math.sin(target - st.yaw), Math.cos(target - st.yaw));
    st.yaw += diff * Math.min(1, dt * 4);
    diff = Math.atan2(Math.sin(target - st.yaw), Math.cos(target - st.yaw));
    if (diff > 0.8) st.yaw += diff - 0.8; else if (diff < -0.8) st.yaw += diff + 0.8;
    // walking
    const sp = Math.max(0, moving || 0), ampT = Math.min(0.5, sp * 0.28);
    st.amp += (ampT - st.amp) * Math.min(1, dt * 6);
    st.phase += dt * (2.2 + sp * 1.9) * (sp > 0.05 ? 1 : 0.0) ;
    st.swing = st.amp * Math.sin(st.phase) * 0.9;
    // torso: lean a little forward when looking down, bob while walking
    const lean = clamp(-pitch * 0.22, -0.06, 0.22);
    qB.setFromAxisAngle(X, lean);
    const body = bones[B.body];
    body.position.set(JOINT[0][0], JOINT[0][1] - Math.abs(Math.sin(st.phase)) * 0.022 * st.amp * 2, JOINT[0][2]);
    body.quaternion.copy(qB); body.scale.set(1, 1, 1);
    // place the whole knight so its neck hangs under the head
    qG.setFromAxisAngle(Y, st.yaw); qGi.copy(qG).invert();
    bodyPoint(neckRest, v2);                                     // neck in knight space
    v3.copy(h2n).applyQuaternion(head.quat).add(head.pos);       // neck in world
    group.quaternion.copy(qG);
    group.position.copy(v2).applyQuaternion(qG).multiplyScalar(-1).add(v3);
    // head bone
    const hb = bones[B.head];
    hb.position.copy(head.pos).sub(group.position).applyQuaternion(qGi);
    hb.quaternion.copy(qGi).multiply(head.quat).multiply(qFlip);
    // arms (convert world hand poses to knight space)
    for (let side = 1; side >= -1; side -= 2) {
      const hand = side > 0 ? left : right;
      if (hand) { v5.copy(hand.pos).sub(group.position).applyQuaternion(qGi); qY.copy(qGi).multiply(hand.quat); solveArm(side, v5, qY); }
      else solveArm(side, null, null);
    }
    legs();
  }

  function updateFall(dt) {
    st.fallT = Math.min(1, st.fallT + dt / 0.8);
    const t = st.fallT, e = t * t * (1.6 - 0.6 * t);              // accelerate like falling
    const ang = (Math.PI / 2 - 0.05) * Math.min(1, e) + (t >= 1 ? 0 : 0);
    fall.q.setFromAxisAngle(fall.axis, ang);
    group.quaternion.copy(fall.q).multiply(fall.q0);
    group.position.copy(fall.p0).sub(fall.pivot).applyQuaternion(fall.q).add(fall.pivot);
    st.amp = 0; qB.identity();
    const body = bones[B.body]; body.position.set(...JOINT[0]); body.quaternion.identity();
    const hb = bones[B.head]; hb.position.set(...JOINT[1]); hb.quaternion.slerp(qT.identity(), Math.min(1, dt * 6));
    solveArm(1, null, null); solveArm(-1, null, null); legs();
  }

  function updateFlash() {
    if (!st.flashOn) return;
    const k = 1 - (performance.now() - st.flashT) / 220;
    if (k <= 0) { mat.emissive.setRGB(0, 0, 0); st.flashOn = false; return; }
    mat.emissive.copy(flashCol).multiplyScalar(k * k * 1.1);
  }

  // hit capsules (world space)
  const caps = [
    { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.14, part: 'head' },
    { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.21, part: 'torso' },
    { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.09, part: 'legs' },
    { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.09, part: 'legs' },
    { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.065, part: 'arm' },
    { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.06, part: 'arm' },
    { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.065, part: 'arm' },
    { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.06, part: 'arm' },
  ];
  const at = (bone, x, y, z, out) => out.set(x, y, z).applyMatrix4(bones[bone].matrixWorld);
  function capsules() {
    group.updateMatrixWorld(true);
    at(B.head, 0, -0.07, -0.05, caps[0].a); at(B.head, 0, 0.08, -0.06, caps[0].b);
    at(B.body, 0, 0.1, 0, caps[1].a); at(B.body, 0, 0.42, 0, caps[1].b);
    at(B.thL, 0, -0.02, 0, caps[2].a); at(B.shL, 0, -0.4, 0.02, caps[2].b);
    at(B.thR, 0, -0.02, 0, caps[3].a); at(B.shR, 0, -0.4, 0.02, caps[3].b);
    at(B.uaL, 0, 0, 0, caps[4].a); at(B.faL, 0, 0, 0, caps[4].b);
    at(B.faL, 0, 0, 0, caps[5].a); at(B.handL, 0, -0.02, 0, caps[5].b);
    at(B.uaR, 0, 0, 0, caps[6].a); at(B.faR, 0, 0, 0, caps[6].b);
    at(B.faR, 0, 0, 0, caps[7].a); at(B.handR, 0, -0.02, 0, caps[7].b);
    return caps;
  }

  const knight = {
    group, swordMount, mesh, bones,
    setPose,
    capsules,
    flash(color = 0xff3020) { flashCol.set(color); st.flashT = performance.now(); st.flashOn = true; mat.emissive.copy(flashCol).multiplyScalar(1.1); },
    setVisible(b) { group.visible = !!b; },
    knockdown(dirX = 0, dirZ = 0) {
      if (st.down) return;
      let l = Math.hypot(dirX, dirZ);
      if (l < 1e-4) { v1.set(0, 0, -1).applyQuaternion(group.quaternion); dirX = v1.x; dirZ = v1.z; l = Math.hypot(dirX, dirZ) || 1; } // backwards
      dirX /= l; dirZ /= l;
      st.down = true; st.fallT = 0;
      fall.q0.copy(group.quaternion); fall.p0.copy(group.position);
      fall.axis.set(dirZ, 0, -dirX).normalize();
      fall.pivot.copy(group.position); fall.pivot.y += 0.14;
    },
    revive() {
      if (!st.down) return;
      st.down = false; st.init = false;
      group.quaternion.copy(fall.q0); group.position.copy(fall.p0);
    },
    get isDown() { return st.down; },
    dispose() { geo.dispose(); mat.dispose(); skeleton.dispose(); group.removeFromParent(); },
  };
  // initial standing pose (head at 1.65 m, looking along +Z)
  setPose({ head: { pos: new THREE.Vector3(0, 1.65, 0.06), quat: new THREE.Quaternion().setFromAxisAngle(Y, Math.PI) }, dt: 0 });
  group.position.set(0, 0, 0);
  return knight;
}
