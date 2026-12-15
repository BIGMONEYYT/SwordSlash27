// SwordSlash 27 — the Desert, Snow and Volcano maps, their monsters and their loot.
// Follows docs/CONTRACT.md section 1. Everything here is in each map's LOCAL coordinates.

// ---------------------------------------------------------------------------------------
//  small shared helpers
// ---------------------------------------------------------------------------------------
const GEO = new Map();                       // geometries are shared by every copy of a thing
function geo(key, make) { let g = GEO.get(key); if (!g) { g = make(); GEO.set(key, g); } return g; }
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

function makeNoise(seed) {
  const h = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453; return s - Math.floor(s); };
  const n = (x, z) => {
    const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  return (x, z, oct = 3) => {
    let s = 0, amp = 0.5, f = 1, tot = 0;
    for (let o = 0; o < oct; o++) { s += amp * n(x * f + o * 17.3, z * f - o * 9.1); tot += amp; amp *= 0.5; f *= 2.03; }
    return s / tot;
  };
}

// draw a soft brick / tile pattern on top of a smoothTex canvas (keeps it seamless)
function drawBricks(tex, rows, cols, color, lw = 3, offset = true) {
  const c = tex.image, g = c.getContext('2d'), s = c.width, rh = s / rows, cw = s / cols;
  g.save(); g.strokeStyle = color; g.lineWidth = lw; g.filter = 'blur(0.8px)'; g.globalAlpha = 0.75;
  for (let r = 0; r <= rows; r++) { g.beginPath(); g.moveTo(0, r * rh); g.lineTo(s, r * rh); g.stroke(); }
  for (let r = 0; r < rows; r++) {
    const off = offset && r % 2 ? cw / 2 : 0;
    for (let k = -1; k <= cols; k++) { const x = k * cw + off; g.beginPath(); g.moveTo(x, r * rh); g.lineTo(x, (r + 1) * rh); g.stroke(); }
  }
  g.restore(); tex.needsUpdate = true; return tex;
}
// wobbly crack lines (ice cracks, lava cracks). Drawn wrapped so the texture still tiles.
function drawCracks(canvas, R, n, color, lw, blur = 1) {
  const g = canvas.getContext('2d'), s = canvas.width;
  g.save(); g.strokeStyle = color; g.lineWidth = lw; g.lineCap = 'round'; g.filter = `blur(${blur}px)`;
  for (let i = 0; i < n; i++) {
    let x = R() * s, y = R() * s, a = R() * Math.PI * 2;
    const pts = [[x, y]];
    for (let k = 0; k < 7; k++) { a += (R() - 0.5) * 1.3; x += Math.cos(a) * s * 0.06; y += Math.sin(a) * s * 0.06; pts.push([x, y]); }
    for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
      g.beginPath(); pts.forEach(([px, py], j) => j ? g.lineTo(px + ox, py + oy) : g.moveTo(px + ox, py + oy)); g.stroke();
    }
  }
  g.restore();
}

// jitter a geometry's vertices (same amount for vertices at the same spot, so there are no cracks)
function lumpy(gm, amt, vamt = amt) {
  const p = gm.attributes.position, R = seededLocal(9);
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = p.getX(i).toFixed(3) + ',' + p.getY(i).toFixed(3) + ',' + p.getZ(i).toFixed(3);
    if (!seen.has(key)) seen.set(key, [1 + (R() - 0.5) * 2 * amt, (R() - 0.5) * 2 * vamt]);
    const [k, dy] = seen.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) + (Math.abs(p.getY(i)) < 0.49 ? dy : 0), p.getZ(i) * k);
  }
  gm.computeVertexNormals(); return gm;
}

// ---------------------------------------------------------------------------------------
//  PALETTE: one small colour atlas (+ a matching glow atlas) shared by every solid-coloured
//  prop and monster. Each prop's uvs point at its colour cell, so hundreds of differently
//  coloured things share ONE material (= one draw call after the core merges the scenery).
// ---------------------------------------------------------------------------------------
const PAL = { N: 32, C: 8, cells: new Map(), n: 0, EMAX: 2.5 };
function palette(THREE) {
  if (PAL.tex) return PAL;
  const mk = (fill) => {
    const c = document.createElement('canvas'); c.width = c.height = PAL.N * PAL.C;
    const g = c.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, c.width, c.height);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    return t;
  };
  PAL.tex = mk('#ffffff'); PAL.em = mk('#000000'); PAL.white = mk('#ffffff');
  PAL.white.image.width = PAL.white.image.height = 4; PAL.white.image.getContext('2d').fillStyle = '#fff'; PAL.white.image.getContext('2d').fillRect(0, 0, 4, 4);
  PAL.white.needsUpdate = true;
  PAL.matte = new THREE.MeshStandardMaterial({ map: PAL.tex, emissiveMap: PAL.em, emissive: '#ffffff', emissiveIntensity: PAL.EMAX, roughness: 0.86 });
  PAL.shiny = new THREE.MeshStandardMaterial({ map: PAL.tex, emissiveMap: PAL.em, emissive: '#ffffff', emissiveIntensity: PAL.EMAX, roughness: 0.28, metalness: 0.35 });
  return PAL;
}
// paint(THREE, '#hex', { flatShading, metalness, roughness, emissive, emissiveIntensity }) -> token
function paint(THREE, color, extra = {}) {
  const P = palette(THREE);
  const em = extra.emissive && extra.emissive !== '#000000' ? extra.emissive : null, ei = extra.emissiveIntensity ?? 1;
  const ck = color + '|' + (em ? em + '*' + ei : '');
  let cell = P.cells.get(ck);
  if (!cell) {
    const i = P.n++, cx = i % P.N, cy = Math.floor(i / P.N), C = P.C;
    P.tex.image.getContext('2d').fillStyle = color; P.tex.image.getContext('2d').fillRect(cx * C, cy * C, C, C);
    if (em) {
      const c = new THREE.Color(em).multiplyScalar(Math.min(1, ei / P.EMAX));
      P.em.image.getContext('2d').fillStyle = '#' + c.getHexString(); P.em.image.getContext('2d').fillRect(cx * C, cy * C, C, C);
      P.em.needsUpdate = true;
    }
    P.tex.needsUpdate = true;
    cell = { u: (cx + 0.5) / P.N, v: 1 - (cy + 0.5) / P.N };
    P.cells.set(ck, cell);
  }
  const shiny = (extra.metalness ?? 0) >= 0.3 || (extra.roughness ?? 0.9) <= 0.35;
  return { isPaint: true, key: ck + (extra.flatShading ? 'F' : ''), u: cell.u, v: cell.v, flat: !!extra.flatShading, shiny, glow: !!em,
    mat: shiny ? P.shiny : P.matte, kind: em ? 'glow' : shiny ? 'shiny' : 'matte' };
}
// a copy of geometry g with flat normals (optional) and every uv on the paint's colour cell
function paintGeo(g, p) {
  return geo(g.uuid + '|' + p.key, () => applyPaint(g.clone(), p));
}
function applyPaint(g, p) {
  if (p.flat) g = flatten(g);
  const n = g.attributes.position.count, uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = p.u; uv[i * 2 + 1] = p.v; }
  const P = g.attributes.position;
  g.setAttribute('uv', new (Object.getPrototypeOf(P).constructor)(uv, 2));
  return g;
}
function flatten(g) { const f = g.index ? g.toNonIndexed() : g; f.computeVertexNormals(); return f; }
// merge non-indexed-able geometries that have position/normal/uv (small, for monsters)
function mergeSimple(THREE, list) {
  const parts = list.map(([g, m]) => { const q = g.index ? g.toNonIndexed() : g.clone(); q.applyMatrix4(m); return q; });
  let n = 0; for (const q of parts) n += q.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const q of parts) {
    pos.set(q.attributes.position.array, o * 3); nor.set(q.attributes.normal.array, o * 3);
    if (q.attributes.uv) uv.set(q.attributes.uv.array, o * 2);
    o += q.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

// ---------------------------------------------------------------------------------------
//  terrain material: ground texture + triplanar rock on steep slopes, soft colour variation,
//  and a per-map extra (desert: sand ripples, snow: sparkles, volcano: glowing cracks/lava edges)
// ---------------------------------------------------------------------------------------
function terrainMaterial(THREE, groundTex, rockTex, o) {
  const m = new THREE.MeshStandardMaterial({ map: groundTex, emissiveMap: palette(THREE).white, emissive: '#000000', roughness: o.rough ?? 0.95 });
  const U = {
    uRock: { value: rockTex }, uScale: { value: 1 / (o.scale ?? 12) }, uRockScale: { value: 1 / (o.rockScale ?? 9) },
    uSlope: { value: new THREE.Vector2(...(o.slope ?? [0.28, 0.5])) }, uH: { value: new THREE.Vector2(...(o.h ?? [1.5, 4])) },
    uTintA: { value: new THREE.Color(o.tintA ?? '#ffffff') }, uTintB: { value: new THREE.Color(o.tintB ?? '#ffffff') },
    uGlow: { value: new THREE.Color(o.glow ?? '#000000') },
  };
  const mode = o.mode || 'plain';
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = 'varying vec3 vWP; varying vec3 vWN;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = `varying vec3 vWP; varying vec3 vWN;
uniform sampler2D uRock; uniform float uScale; uniform float uRockScale; uniform vec2 uSlope; uniform vec2 uH;
uniform vec3 uTintA; uniform vec3 uTintB; uniform vec3 uGlow;
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1, 0)), f.x), mix(tHash(i + vec2(0, 1)), tHash(i + vec2(1, 1)), f.x), f.y); }
` + sh.fragmentShader
      .replace('#include <map_fragment>', `
  vec3 gN = normalize(vWN);
  float nz = tNoise(vWP.xz * 0.045) * 0.65 + tNoise(vWP.xz * 0.17) * 0.35;
  vec3 gcol = texture2D(map, vWP.xz * uScale).rgb * mix(uTintA, uTintB, smoothstep(0.25, 0.75, nz));
  ${mode === 'desert' ? `
  float rip = sin(dot(vWP.xz, vec2(0.83, 0.41)) * 2.6 + nz * 9.0);
  gcol *= 1.0 + 0.07 * rip * smoothstep(0.85, 0.98, gN.y);` : ''}
  vec3 bw = pow(abs(gN), vec3(3.0)); bw /= (bw.x + bw.z + 0.0001);
  vec3 rcol = texture2D(uRock, vWP.zy * uRockScale).rgb * bw.x + texture2D(uRock, vWP.xy * uRockScale).rgb * bw.z;
  float rk = smoothstep(uSlope.x, uSlope.y, 1.0 - gN.y) * smoothstep(uH.x, uH.y, vWP.y);
  diffuseColor.rgb *= mix(gcol, rcol, rk);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  ${mode === 'snow' ? `
  { vec2 c = floor(vWP.xz * 11.0); float h = tHash(c);
    vec3 V = normalize(cameraPosition - vWP);
    float tw = pow(fract(h * 61.7 + dot(V, vec3(3.7, 2.3, 5.1)) * 2.0), 40.0) * step(0.88, h);
    float fade = 1.0 - smoothstep(6.0, 28.0, length(cameraPosition - vWP));
    totalEmissiveRadiance += vec3(0.9, 0.95, 1.0) * tw * fade * (1.0 - rk) * 1.6; }` : ''}
  ${mode === 'volcano' ? `
  { float low = smoothstep(-0.15, -1.0, vWP.y);
    float cr = 1.0 - smoothstep(0.0, 0.035, abs(tNoise(vWP.xz * 0.28) - 0.5));
    cr *= smoothstep(0.55, 0.85, tNoise(vWP.xz * 0.06 + 3.0)) * (1.0 - rk);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.02, 0.015), low * 0.8);
    totalEmissiveRadiance += uGlow * (low * 1.6 + cr * 0.9); }` : ''}`);
  };
  m.customProgramCacheKey = () => 'ss27terrain-' + mode;
  return m;
}

// ---------------------------------------------------------------------------------------
//  map-building kit (one per map)
// ---------------------------------------------------------------------------------------
function makeKit(api, seed) {
  const { THREE, rand } = api;
  const P = palette(THREE);
  const mat = (color, extra = {}) => paint(THREE, color, extra);   // every map colour is a palette paint
  const K = { THREE, mat, rand, api, P };
  K.root = new THREE.Group(); K.root.name = 'mapRoot';
  K.live = new THREE.Group(); K.live.name = 'mapLive';
  K.colliders = []; K.circles = []; K.caps = []; K.avoid = []; K.updaters = []; K.paths = []; K.flats = [];
  K.rr = (a, b) => a + rand() * (b - a);
  K.pick = a => a[Math.floor(rand() * a.length)];
  K.noise = makeNoise(seed);
  K.H = () => 0;

  // ---- walkable area = union of circles and capsules (signed distance, <= 0 is walkable)
  K.sd = (x, z) => {
    let d = 1e9;
    for (const c of K.circles) { const v = Math.hypot(x - c[0], z - c[1]) - c[2]; if (v < d) d = v; }
    for (const c of K.caps) {
      const dx = c[2] - c[0], dz = c[3] - c[1];
      let t = ((x - c[0]) * dx + (z - c[1]) * dz) / (dx * dx + dz * dz); t = t < 0 ? 0 : t > 1 ? 1 : t;
      const v = Math.hypot(x - c[0] - t * dx, z - c[1] - t * dz) - c[4]; if (v < d) d = v;
    }
    return d;
  };
  K.walkable = (x, z) => K.sd(x, z) <= 0;
  K.circle = (x, z, r) => { K.circles.push([x, z, r]); };
  // flat pads for decoration (terrain stays at y=0 there)
  K.flat = (x, z, r) => K.flats.push([x, z, r]);
  K.flatF = (x, z) => { let f = 1; for (const [fx, fz, r] of K.flats) f = Math.min(f, smooth(r, r + 5, Math.hypot(x - fx, z - fz))); return f; };

  // far-away decoration (outside the shadow camera / playable area) never casts shadows
  K.add = (o, cast = true) => {
    if (cast && Math.hypot(o.position.x, o.position.z) > 84) cast = false;
    o.traverse(c => { if (c.isMesh) { c.castShadow = cast; c.receiveShadow = true; } }); K.root.add(o); return o;
  };
  K.mesh = (g, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => {
    const o = m.isPaint ? new THREE.Mesh(paintGeo(g, m), m.mat) : new THREE.Mesh(g, m);
    o.position.set(x, y, z); o.scale.set(sx, sy, sz); return o;
  };
  K.tex = (base, specks, opts = {}) => api.smoothTex(THREE, base, specks, { R: rand, ...opts });
  // every textured material uses the same shader features (map + emissiveMap) -> one shader program
  K.tmat = (tex, extra = {}) => {
    const { flatShading, ...rest } = extra;
    return new THREE.MeshStandardMaterial({ map: tex, emissiveMap: P.white, emissive: '#000000', roughness: 0.95, ...rest });
  };
  K.flatGeo = (key, make) => geo(key, () => flatten(make()));
  K.worldUV = (g, s) => {
    const p = g.attributes.position, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) / s; uv[i * 2 + 1] = p.getZ(i) / s; }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g;
  };
  // flat round floor pieces (already in world position, uv from world coords so textures line up)
  K.disc = (x, z, r, m, y = 0.02, seg = 56, s = 6) => {
    const g = new THREE.CircleGeometry(r, seg); g.rotateX(-Math.PI / 2); g.translate(x, y, z);
    return K.add(m.isPaint ? new THREE.Mesh(applyPaint(g, m), m.mat) : new THREE.Mesh(K.worldUV(g, s), m), !!m.isPaint);   // painted pieces join the one palette bucket
  };
  K.ring = (x, z, r1, r2, m, y = 0.03, seg = 64, s = 6) => {
    const g = new THREE.RingGeometry(r1, r2, seg, 1); g.rotateX(-Math.PI / 2); g.translate(x, y, z);
    return K.add(m.isPaint ? new THREE.Mesh(applyPaint(g, m), m.mat) : new THREE.Mesh(K.worldUV(g, s), m), !!m.isPaint);   // painted pieces join the one palette bucket
  };
  // a path: curve through pts; walkable capsules of half-width hw; a ribbon of width w to see it
  K.path = (pts, hw, w, m, y = 0.035) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const len = curve.getLength();
    const nc = Math.max(2, Math.ceil(len / 2));
    let prev = curve.getPointAt(0);
    for (let i = 1; i <= nc; i++) { const p = curve.getPointAt(i / nc); K.caps.push([prev.x, prev.z, p.x, p.z, hw]); prev = p; }
    const samples = []; for (let i = 0; i <= Math.ceil(len); i++) { const p = curve.getPointAt(i / Math.ceil(len)); samples.push([p.x, p.z]); }
    K.paths.push(samples);
    if (m) {
      const n = Math.ceil(len / 0.8), pos = [], uv = [], nor = [], idx = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n, p = curve.getPointAt(t), tg = curve.getTangentAt(t);
        const nx = -tg.z, nz = tg.x;
        const ww = w / 2 * (1 + 0.1 * Math.sin(i * 0.7) + 0.05 * Math.sin(i * 2.3));
        pos.push(p.x + nx * ww, y, p.z + nz * ww, p.x - nx * ww, y, p.z - nz * ww);
        uv.push(0, t * len / 4, 1, t * len / 4); nor.push(0, 1, 0, 0, 1, 0);
        if (i < n) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      K.add(new THREE.Mesh(g, m), false);
    }
    return curve;
  };
  // the ground: one polar grid around the map origin, ONE mesh with the blended terrain material.
  K.terrain = (m, uvS = 12, R = 330, A = 128) => {
    const rs = [0]; let r = 0;
    while (r < R) { r += r < 84 ? 2.0 : r < 140 ? 2.0 + (r - 84) * 0.1 : 7.6 + (r - 140) * 0.1; rs.push(Math.min(r, R)); }
    const nv = rs.length * A, pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
    for (let i = 0; i < rs.length; i++) for (let j = 0; j < A; j++) {
      const a = (j + (i % 2) * 0.5) / A * Math.PI * 2, x = Math.cos(a) * rs[i], z = Math.sin(a) * rs[i], k = i * A + j;
      pos[k * 3] = x; pos[k * 3 + 1] = K.H(x, z); pos[k * 3 + 2] = z; uv[k * 2] = x / uvS; uv[k * 2 + 1] = z / uvS;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const idx = [];
    for (let i = 0; i < rs.length - 1; i++) for (let j = 0; j < A; j++) {
      const a = i * A + j, b = (i + 1) * A + j, c = i * A + (j + 1) % A, d = (i + 1) * A + (j + 1) % A;
      if (i === 0) { idx.push(a, c, b); idx.push(b, c, d); continue; }
      idx.push(a, c, b, b, c, d);
    }
    g.setIndex(idx); g.computeVertexNormals();
    K.add(new THREE.Mesh(g, m), false);
  };
  // random spots (around the origin, within maxR) that pass test(x, z, d)
  K.scatter = (n, test, fn, gap = 2, maxR = 115, minR = 0) => {
    let made = 0;
    for (let k = 0; k < n * 40 && made < n; k++) {
      const a = rand() * Math.PI * 2, r = Math.sqrt(lerp((minR / maxR) ** 2, 1, rand())) * maxR;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (!test(x, z, K.sd(x, z))) continue;
      if (K.avoid.some(([ax, az, ar]) => Math.hypot(x - ax, z - az) < Math.max(ar, gap))) continue;
      fn(x, z); made++;
    }
  };
  K.place = (o, x, z, sink = 0.1) => { o.position.set(x, K.H(x, z) - sink, z); return K.add(o); };

  // ---- live things
  // K.inst(geometry, paint, n): one InstancedMesh (= one draw call) for many copies of an animated thing
  K.inst = (gm, p, n, cast = false) => {
    const im = new THREE.InstancedMesh(p.isPaint ? applyPaint(gm, p) : gm, p.isPaint ? p.mat : p, n);
    im.castShadow = cast; im.receiveShadow = true; im.frustumCulled = false;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); K.live.add(im); return im;
  };
  const flames = [];
  K.flame = (x, y, z, s = 1, outer = '#ff9a2a', inner = '#ffe066') => { flames.push({ x, y, z, s, outer, inner, ph: rand() * 10 }); };
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
  K.setInst = (im, i, x, y, z, rx, ry, rz, sx, sy = sx, sz = sx) => {
    _q.setFromEuler(_e.set(rx, ry, rz)); _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)); im.setMatrixAt(i, _m);
  };
  K.finishLive = () => {
    const groups = new Map();
    for (const f of flames) { const k = f.outer + f.inner; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
    for (const list of groups.values()) {
      const { outer, inner } = list[0];
      const po = mat(outer, { emissive: outer, emissiveIntensity: 1.6 }), pi = mat(inner, { emissive: inner, emissiveIntensity: 2.2 });
      const cone = new THREE.ConeGeometry(0.22, 0.7, 6), parts = [];
      const add = (p, x, y, z, sx, sy, sz, rz = 0) => { const m4 = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rz)), new THREE.Vector3(sx, sy, sz)); parts.push([paintGeo(cone, p), m4]); };
      add(po, 0, 0.3, 0, 1, 1, 1);
      for (const sx of [-1, 1]) add(po, sx * 0.12, 0.2, sx * 0.05, 0.55, 0.65, 0.55, -sx * 0.35);
      add(pi, 0, 0.22, 0.08, 0.6, 0.6, 0.6); add(pi, 0, 0.22, -0.08, 0.6, 0.6, 0.6);
      const im = K.inst(mergeSimple(THREE, parts), P.matte, list.length);
      K.updaters.push((dt, t) => {
        list.forEach((f, i) => {
          const k = 1 + 0.18 * Math.sin(t * 13 + f.ph) + 0.1 * Math.sin(t * 23 + f.ph * 2);
          K.setInst(im, i, f.x, f.y, f.z, 0, t * 2 + f.ph, 0, f.s * (1.05 - 0.1 * k), f.s * k, f.s * (1.05 - 0.1 * k));
        });
        im.instanceMatrix.needsUpdate = true;
      });
    }
  };
  // a gradient sky dome that follows the camera (horizon = fog colour, so the far land melts into it)
  K.sky = (horizon, zenith, sunDir = null, sunCol = '#fff6d8') => {
    const c = document.createElement('canvas'); c.width = 4; c.height = 256;
    const g2 = c.getContext('2d'), grd = g2.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, zenith); grd.addColorStop(0.42, horizon); grd.addColorStop(1, horizon);
    g2.fillStyle = grd; g2.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const sg = new THREE.SphereGeometry(370, 24, 12);
    const uvA = sg.attributes.uv, pA = sg.attributes.position;
    for (let i = 0; i < uvA.count; i++) uvA.setXY(i, 0.5, Math.max(0.0, pA.getY(i) / 370) * 0.58 + 0.42);
    const dome = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, fog: false, depthWrite: false }));
    dome.renderOrder = 1e6; dome.frustumCulled = false;   // drawn after the scenery: only sky pixels get shaded
    const v = new THREE.Vector3();
    dome.onBeforeRender = (r, s, cam) => { cam.getWorldPosition(v); K.live.worldToLocal(v); dome.position.copy(v); dome.updateMatrixWorld(); };
    K.live.add(dome);
    return dome;
  };
  // particles (snow, dust, embers) that wrap around the camera on the GPU — cheap and always nearby
  K.particles = (n, color, size, box, vel, { additive = false, opacity = 0.9, sway = 0.5 } = {}) => {
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = (rand() - 0.5) * box[0]; pos[i * 3 + 1] = rand() * box[1]; pos[i * 3 + 2] = (rand() - 0.5) * box[2]; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const cg = c.getContext('2d'), grd = cg.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.45, 'rgba(255,255,255,0.7)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    cg.fillStyle = grd; cg.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.PointsMaterial({ color, size, map: tex, transparent: true, opacity, depthWrite: false, sizeAttenuation: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const U = { uCam: { value: new THREE.Vector3(1e5, 1e5, 1e5) }, uTime: { value: 0 }, uBox: { value: new THREE.Vector3(...box) },
      uVel: { value: new THREE.Vector3(...vel) }, uSway: { value: sway } };
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'uniform vec3 uCam; uniform float uTime; uniform vec3 uBox; uniform vec3 uVel; uniform float uSway;\n' +
        sh.vertexShader.replace('#include <begin_vertex>', `
          vec3 transformed = position + uVel * uTime + uSway * vec3(sin(uTime * 0.7 + position.y * 1.3), 0.0, cos(uTime * 0.6 + position.x * 1.1));
          vec3 lo = uCam - uBox * vec3(0.5, 0.35, 0.5);
          transformed = mod(transformed - lo, uBox) + lo;`);
    };
    const pts = new THREE.Points(g, m); pts.frustumCulled = false;
    let seen = -1, clock = 0;
    const v = new THREE.Vector3();
    pts.onBeforeRender = (r, s, cam) => {
      if (performance.now() - seen > 400) { U.uCam.value.set(1e5, 1e5, 1e5); pts.visible = false; return; }
      cam.getWorldPosition(v); pts.worldToLocal(v); U.uCam.value.copy(v);
    };
    K.updaters.push(dt => { clock += dt; U.uTime.value = clock % 1000; seen = performance.now(); pts.visible = true; });
    K.live.add(pts);
    return pts;
  };

  // ---- boss arena layout: circle (r), wall at r+2.4 with a gate facing angle a
  K.arena = (BA, a, side = 1) => {
    const wallR = BA.r + 2.4, dir = [Math.cos(a), Math.sin(a)], perp = [-Math.sin(a) * side, Math.cos(a) * side];
    const gate = [BA.x + dir[0] * wallR, BA.z + dir[1] * wallR];
    const ax = gate[0] + dir[0] * 3.6 + perp[0] * 4.6, az = gate[1] + dir[1] * 3.6 + perp[1] * 4.6;
    const look = [gate[0] + dir[0] * 8, gate[1] + dir[1] * 8];
    const altar = { x: +ax.toFixed(2), z: +az.toFixed(2), rotY: +Math.atan2(look[0] - ax, look[1] - az).toFixed(3) };
    K.circle(BA.x, BA.z, BA.r + 1.0);
    K.flat(BA.x, BA.z, wallR + 1.2);
    K.circle(altar.x, altar.z, 2.6);
    K.avoid.push([altar.x, altar.z, 4]);
    const entry = [gate[0] + dir[0] * 7, gate[1] + dir[1] * 7], inside = [BA.x + dir[0] * (BA.r - 1), BA.z + dir[1] * (BA.r - 1)];
    return { a, wallR, dir, perp, gate, altar, entry, inside };
  };
  // pieces around a circle, skipping a gap: fn(angle, x, z, rotYTangent, i)
  K.around = (cx, cz, R, n, fn, gaps = []) => {
    for (let i = 0; i < n; i++) {
      const a = (i + 0.5) / n * Math.PI * 2;
      if (gaps.some(([ga, gh]) => Math.abs(Math.atan2(Math.sin(a - ga), Math.cos(a - ga))) < gh)) continue;
      fn(a, cx + Math.cos(a) * R, cz + Math.sin(a) * R, -a - Math.PI / 2, i);
    }
  };
  K.faceTo = (fx, fz, tx, tz) => Math.atan2(tx - fx, tz - fz);   // rotY so +z faces the target
  K.lookYaw = (fx, fz, tx, tz) => Math.atan2(-(tx - fx), -(tz - fz)); // spawn yaw that looks at the target
  K.def = (extra) => {
    K.finishLive();
    const def = {
      root: K.root, live: K.live,
      update(dt, t) { for (const u of K.updaters) u(dt, t); },
      walkable: K.walkable, colliders: K.colliders,
      ...extra,
    };
    Object.defineProperty(def, '_debug', { value: { paths: K.paths, H: K.H, sd: K.sd }, enumerable: false });
    return def;
  };
  return K;
}

// shared geometries for scenery
const G = THREE => ({
  sph: geo('s-sph', () => new THREE.SphereGeometry(1, 12, 8)),
  ico: geo('s-ico', () => new THREE.IcosahedronGeometry(1, 0)),
  ico1: geo('s-ico1', () => new THREE.IcosahedronGeometry(1, 1)),
  dod: geo('s-dod', () => new THREE.DodecahedronGeometry(1, 0)),
  oct: geo('s-oct', () => new THREE.OctahedronGeometry(1, 0)),
  box: geo('s-box', () => new THREE.BoxGeometry(1, 1, 1)),
  cyl: geo('s-cyl', () => new THREE.CylinderGeometry(1, 1, 1, 10)),
  cyl6: geo('s-cyl6', () => new THREE.CylinderGeometry(1, 1, 1, 6)),
  cyl8: geo('s-cyl8', () => new THREE.CylinderGeometry(1, 1, 1, 8)),
  cone: geo('s-cone', () => new THREE.ConeGeometry(1, 1, 8)),
  cone4: geo('s-cone4', () => new THREE.ConeGeometry(1, 1, 4)),
  cone5: geo('s-cone5', () => new THREE.ConeGeometry(1, 1, 5)),
  cone6: geo('s-cone6', () => new THREE.ConeGeometry(1, 1, 6)),
  cone7: geo('s-cone7', () => new THREE.ConeGeometry(1, 1, 7)),
  cap: geo('s-cap', () => new THREE.CapsuleGeometry(1, 2, 2, 8)),
  sphLo: geo('s-sphLo', () => new THREE.SphereGeometry(1, 8, 6)),
  leaf: geo('s-leaf', () => new THREE.SphereGeometry(1, 6, 3)),
  capLo: geo('s-capLo', () => new THREE.CapsuleGeometry(1, 2, 1, 6)),   // radius 1, straight part 2
  taper: geo('s-taper', () => new THREE.CylinderGeometry(0.6, 1, 1, 8)),
});

// a stone/ice/obsidian brazier with a live flame
function brazier(K, x, z, y0, stone, bowl, outer, inner, s = 1) {
  const { THREE } = K, g = G(THREE), o = new THREE.Group();
  o.add(K.mesh(g.cyl8, stone, 0, 0.6, 0, 0.32, 1.2, 0.32));
  o.add(K.mesh(g.cyl8, stone, 0, 0.08, 0, 0.5, 0.16, 0.5));
  const b = K.mesh(g.taper, bowl, 0, 1.35, 0, 0.55, 0.4, 0.55); b.rotation.x = Math.PI; o.add(b);
  o.position.set(x, y0, z); o.scale.setScalar(s); K.add(o);
  K.flame(x, y0 + 1.5 * s, z, 1.4 * s, outer, inner);
}

// ---------------------------------------------------------------------------------------
//  DESERT  (unlock level 10)
// ---------------------------------------------------------------------------------------
export function buildDesert(api) {
  const K = makeKit(api, 101), { THREE, mat, rand } = K, g = G(THREE), N = K.noise;

  // ---------- layout ----------
  const PL = { x: 0, z: 42, r: 9 };                       // spawn plaza
  const SP = { x: 0, z: 45 };
  const MA = { x: -34, z: -2, r: 18 };                    // Scorpion Ruins
  const BA = { x: 34, z: -40, r: 16 };                    // Pharaoh's Court
  const PORTAL = { x: -7.6, z: 47.2 };
  const POND = [14, 51, 4.6];
  K.circle(PL.x, PL.z, PL.r);
  K.circle(PORTAL.x, PORTAL.z, 3);
  K.circle(MA.x, MA.z, MA.r + 2.5);
  const A = K.arena(BA, Math.atan2(-26 - BA.z, 8 - BA.x), -1);
  K.avoid.push([PORTAL.x, PORTAL.z, 5], [SP.x, SP.z, 4]);

  // ---------- materials (few, shared: textured ones all use the same shader) ----------
  const sandTex = K.tex('#e6c78c', ['#d9b475', '#f0d9a8', '#cfa767', '#f7e6c0', '#dcbc80', '#e9c27e'], { size: 512, blobs: 420, rMin: 10, rMax: 70, alpha: [0.18, 0.45], grain: 0.03 });
  const rockTex = K.tex('#c58a58', ['#b17446', '#d49c6a', '#9e653d', '#dcaa7a', '#8f5a35'], { blobs: 220, rMin: 4, rMax: 22, grain: 0.05 });
  drawCracks(rockTex.image, seededLocal(31), 10, 'rgba(120,70,40,0.55)', 2, 0.8); rockTex.needsUpdate = true;
  const ground = terrainMaterial(THREE, sandTex, rockTex, { mode: 'desert', scale: 14, rockScale: 10, slope: [0.3, 0.52], h: [1.2, 4], tintA: '#fff3e0', tintB: '#e8c9a0' });
  const rockM = K.tmat(rockTex);
  const pathM = K.tmat(K.tex('#b88a52', ['#a57a46', '#c79a62', '#97703f', '#cfa56d'], { blobs: 260, rMin: 3, rMax: 14, grain: 0.06 }));
  const paveTex = drawBricks(K.tex('#dcbd88', ['#cdac74', '#e6c998', '#c29f68', '#efd6a8'], { blobs: 160, rMin: 6, rMax: 26 }), 4, 4, '#9c7a4c', 4);
  const pave = K.tmat(paveTex);
  const ruinTex = drawBricks(K.tex('#d4b37c', ['#e0c391', '#c7a46c', '#e6cc9c', '#b9955e'], { blobs: 220, rMin: 10, rMax: 40 }), 3, 3, '#a8875a', 3);
  const ruinFloor = K.tmat(ruinTex);
  const brickTex = drawBricks(K.tex('#d8b47a', ['#c9a167', '#e5c792', '#bf955c'], { blobs: 160, rMin: 5, rMax: 22 }), 5, 2, '#946f43', 4);
  const brick = K.tmat(brickTex);
  const water = mat('#2fb8cc', { roughness: 0.15, metalness: 0.3, emissive: '#0a5a70', emissiveIntensity: 0.6 });
  const gold = mat('#ffcc33', { metalness: 0.8, roughness: 0.3 });
  const cactusM = mat('#5d9e4c'), cactusDark = mat('#4b8a3e');
  const palmTrunk = mat('#9a6b3e', { flatShading: true }), palmLeaf = mat('#4fa041'), palmLeaf2 = mat('#3f8a36');
  const stoneM = mat('#cfae78', { flatShading: true }), stoneDark = mat('#b08d5a', { flatShading: true });
  const clothR = mat('#d6483a'), clothB = mat('#2f7fd1');
  const wood = mat('#8a5a32'), clay = mat('#c8703f');

  // ---------- ground ----------
  K.flat(10, 33.5, 3.5); K.flat(-11, 35.5, 3.5);           // tents
  K.H = (x, z) => {
    const d = K.sd(x, z), r = Math.hypot(x, z);
    let h = 0;
    if (d > 1.1) {
      const e = smooth(1.1, 11, d);
      const dune = 0.5 + 0.5 * Math.sin(x * 0.075 + z * 0.035 + 4 * N(x * 0.02, z * 0.02));
      h = e * (0.8 + 3.2 * N(x * 0.04 + 5, z * 0.04) + 3.4 * dune * smooth(3, 20, d));
    }
    h += smooth(82, 150, r) * (16 + 30 * N(x * 0.013, z * 0.013));
    h *= K.flatF(x, z);
    const pd = Math.hypot(x - POND[0], z - POND[1]) - POND[2];
    if (pd < 2.5) h = lerp(h, -1.1, smooth(2.5, -1.5, pd));
    return h;
  };
  K.terrain(ground, 14);

  // ---------- spawn plaza + oasis ----------
  K.disc(PL.x, PL.z, PL.r + 0.3, pave);
  K.ring(PL.x, PL.z, PL.r - 0.2, PL.r + 0.5, mat('#b08a56'), 0.03);
  K.ring(PL.x, PL.z, 2.2, 2.6, mat('#b08a56'), 0.03, 40);
  const pw = K.disc(POND[0], POND[1], POND[2] + 0.8, water, -0.25, 40); pw.receiveShadow = true;
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2 + 0.4, r = POND[2] + 2.6 + rand() * 1.2;
    palm(POND[0] + Math.cos(a) * r, POND[1] + Math.sin(a) * r, a);
  }
  for (let i = 0; i < 10; i++) {   // reeds/rocks around the pond
    const a = rand() * Math.PI * 2, r = POND[2] + 0.8 + rand() * 1.4, x = POND[0] + Math.cos(a) * r, z = POND[1] + Math.sin(a) * r;
    const rk = K.mesh(g.dod, stoneDark, 0, 0, 0, 0.5 + rand() * 0.4, 0.3, 0.5 + rand() * 0.3); rk.rotation.y = rand() * 6; K.place(rk, x, z, 0.05);
  }
  tent(10, 33.5, 2.5, clothR); tent(-11, 35.5, -2.2, clothB);
  // crates & vases near the tents
  for (const [x, z] of [[12.6, 37], [13.4, 35.4], [-13.4, 38.6], [-9.2, 39.9]]) {
    const c = K.mesh(g.box, wood, 0, 0.45, 0, 0.9, 0.9, 0.9); c.rotation.y = rand(); c.position.set(x, 0.45, z); K.add(c);
  }
  const vaseGeo = geo('d-vase', () => new THREE.LatheGeometry([[0, 0], [0.22, 0.02], [0.34, 0.25], [0.36, 0.45], [0.25, 0.7], [0.14, 0.82], [0.18, 0.95], [0, 0.95]].map(([a, b]) => new THREE.Vector2(a, b)), 14));
  for (const [x, z, s] of [[8.4, 37.6, 1], [7.6, 38.6, 0.8], [-8.7, 38.6, 1.1], [14, 34.5, 0.9]]) {
    const v = K.mesh(vaseGeo, clay, x, 0, z, s); K.add(v);
  }
  // flags on poles (live waving)
  const flagPos = [[6.2, 49.5, '#d6483a'], [-5.2, 37.0, '#2f7fd1'], [8.6, 41.5, '#2f7fd1']];
  const flagMeshes = [];
  for (const [x, z, c] of flagPos) {
    K.colliders.push([x, z, 0.25]);
    const pole = K.mesh(g.cyl8, wood, x, 2.2, z, 0.08, 4.4, 0.08); K.add(pole);
    K.add(K.mesh(g.ico1, gold, x, 4.45, z, 0.15));
  }
  for (const c of ['#d6483a', '#2f7fd1']) {
    const fg = new THREE.BoxGeometry(1.6, 0.9, 0.04, 4, 1, 1); fg.translate(0.8, 0, 0);
    const list = flagPos.filter(f => f[2] === c);
    flagMeshes.push({ im: K.inst(fg, mat(c), list.length), list });
  }
  K.updaters.push((dt, t) => flagMeshes.forEach(({ im, list }, j) => {
    list.forEach(([x, z], i) => K.setInst(im, i, x, 3.9, z, Math.sin(t * 3.1 + i + j) * 0.06, 0.6 + Math.sin(t * 1.7 + i + j * 2) * 0.35, 0, 1));
    im.instanceMatrix.needsUpdate = true;
  }));

  // ---------- paths ----------
  const toMA = (px, pz, k) => { const dx = px - MA.x, dz = pz - MA.z, l = Math.hypot(dx, dz); return [MA.x + dx / l * k, MA.z + dz / l * k]; };
  K.path([[-2.5, 35.5], [-6, 30], [-13, 23], [-20, 17], toMA(-20, 17, 18.5)], 2.6, 3.8, pathM);
  K.path([toMA(-8, -19, 18.5), [-8, -19], [2, -24.5], A.entry, A.gate, A.inside], 2.6, 3.8, pathM);

  // ---------- monster area: Scorpion Ruins ----------
  K.disc(MA.x, MA.z, MA.r + 2.5, ruinFloor, 0.02, 64);
  K.ring(MA.x, MA.z, 6.5, 7.3, stoneDark, 0.03, 48);
  K.ring(MA.x, MA.z, 13.3, 13.9, stoneDark, 0.03, 64);
  const colGeo = geo('d-col', () => new THREE.CylinderGeometry(0.62, 0.7, 1, 8));
  const ruinGaps = [[Math.atan2(17 - MA.z, -20 - MA.x), 0.22], [Math.atan2(-19 - MA.z, -8 - MA.x), 0.22]];
  K.around(MA.x, MA.z, MA.r + 4.0, 18, (a, x, z, ry, i) => {
    const kind = i % 3, h = kind === 0 ? 5.5 : kind === 1 ? 2 + rand() * 1.5 : 3.6;
    const o = new THREE.Group();
    o.add(K.mesh(g.box, stoneDark, 0, 0.3, 0, 1.7, 0.6, 1.7));
    o.add(K.mesh(colGeo, stoneM, 0, 0.6 + h / 2, 0, 1, h, 1));
    if (kind !== 1) o.add(K.mesh(g.box, stoneDark, 0, 0.75 + h, 0, 1.8, 0.45, 1.8));
    else { const top = K.mesh(g.dod, stoneM, 0, 0.6 + h, 0, 0.55, 0.35, 0.55); o.add(top); }
    o.position.set(x, 0, z); o.rotation.y = ry; K.add(o);
    if (kind === 0 && i % 6 === 0) {   // a lintel between two tall columns
      const b = K.mesh(g.box, stoneM, 0, 6.6, 0, 4.8, 0.7, 1.4); b.position.set(x, 6.55, z); b.rotation.y = ry; b.position.x += Math.cos(a + Math.PI / 2) * 0; K.add(b);
    }
    if (kind === 1) {    // a fallen piece lying outside
      const f = K.mesh(colGeo, stoneM, 0, 0, 0, 1, 3, 1); f.rotation.z = Math.PI / 2; f.rotation.y = ry + 0.6;
      f.position.set(MA.x + Math.cos(a + 0.08) * (MA.r + 6.8), K.H(MA.x + Math.cos(a + 0.08) * (MA.r + 6.8), MA.z + Math.sin(a + 0.08) * (MA.r + 6.8)) + 0.5, MA.z + Math.sin(a + 0.08) * (MA.r + 6.8)); K.add(f);
    }
  }, ruinGaps);
  K.avoid.push([MA.x, MA.z, MA.r + 8]);
  // a broken statue head half buried outside the ruins (a big friendly cat face, like a sphinx)
  {
    const x = MA.x - 27, z = MA.z + 6, o = new THREE.Group();
    o.add(K.mesh(g.sph, stoneM, 0, 1.6, 0, 3.0, 3.1, 2.8));
    for (const s of [-1, 1]) {
      const ear = K.mesh(g.cone4, stoneM, s * 1.8, 4.3, -0.3, 0.9, 1.8, 0.7); ear.rotation.z = -s * 0.3; o.add(ear);
      o.add(K.mesh(g.sph, stoneDark, s * 1.0, 2.4, 2.5, 0.45, 0.35, 0.2));
    }
    o.add(K.mesh(g.cone4, stoneDark, 0, 1.6, 2.85, 0.35, 0.6, 0.3));
    o.rotation.y = K.faceTo(x, z, MA.x, MA.z) + 0.3; o.rotation.z = 0.12; K.place(o, x, z, 0.9);
    K.avoid.push([x, z, 7]);
  }

  // ---------- boss arena: Pharaoh's Court ----------
  K.disc(BA.x, BA.z, A.wallR - 0.2, pave, 0.02, 64);
  K.ring(BA.x, BA.z, 4.6, 5.4, gold, 0.03, 48);
  K.ring(BA.x, BA.z, 10.6, 11.2, mat('#a77f4b'), 0.03, 64);
  K.disc(BA.x, BA.z, 2.2, gold, 0.035, 32);
  const gapH = 4.3 / A.wallR;
  K.around(BA.x, BA.z, A.wallR + 0.6, 34, (a, x, z, ry, i) => {
    const w = K.mesh(g.box, brick, x, 2.3, z, 3.7, 4.6, 1.5); w.rotation.y = ry; K.add(w);
    const c = K.mesh(g.box, stoneDark, x, 4.95, z, 1.3, 0.7, 1.7); c.rotation.y = ry; K.add(c);
    if (i % 6 === 2) { brazier(K, BA.x + Math.cos(a) * (A.wallR - 0.4), BA.z + Math.sin(a) * (A.wallR - 0.4), 0, stoneDark, gold, '#ff8a1f', '#ffe066', 0.9); }
    if (i % 6 === 5) {   // hanging banner on the inside
      const bx = BA.x + Math.cos(a) * (A.wallR - 0.3), bz = BA.z + Math.sin(a) * (A.wallR - 0.3);
      const b = K.mesh(g.box, clothB, bx, 2.7, bz, 1.6, 3.4, 0.05); b.rotation.y = ry; K.add(b);
      const tb = K.mesh(g.box, gold, bx, 4.4, bz, 1.9, 0.14, 0.12); tb.rotation.y = ry; K.add(tb);
      const bb = K.mesh(g.box, gold, bx, 1.05, bz, 1.6, 0.12, 0.07); bb.rotation.y = ry; K.add(bb);
      const ex = bx - Math.cos(a) * 0.04, ez = bz - Math.sin(a) * 0.04;
      const s = K.mesh(g.sph, gold, ex, 3.0, ez, 0.38, 0.38, 0.04); s.rotation.y = ry; K.add(s);
    }
  }, [[A.a, gapH + 0.06]]);
  for (const s of [-1, 1]) {      // gate towers
    const a = A.a + s * (gapH + 0.03), x = BA.x + Math.cos(a) * (A.wallR + 0.6), z = BA.z + Math.sin(a) * (A.wallR + 0.6);
    const t = new THREE.Group();
    t.add(K.mesh(g.box, brick, 0, 3.6, 0, 2.6, 7.2, 2.6));
    t.add(K.mesh(g.box, stoneDark, 0, 7.4, 0, 3.0, 0.5, 3.0));
    const cap = K.mesh(g.cone4, gold, 0, 8.4, 0, 1.9, 1.6, 1.9); cap.rotation.y = Math.PI / 4; t.add(cap);
    t.position.set(x, 0, z); t.rotation.y = -a - Math.PI / 2; K.add(t);
    K.flame(x + A.dir[0] * 1.6, 4.4, z + A.dir[1] * 1.6, 1.1);
    K.add(K.mesh(g.box, stoneDark, x + A.dir[0] * 1.45, 4.1, z + A.dir[1] * 1.45, 0.3, 0.3, 0.3));
    // obelisks flanking the road
    const ox = A.gate[0] + A.dir[0] * 9 + A.perp[0] * s * 5.2, oz = A.gate[1] + A.dir[1] * 9 + A.perp[1] * s * 5.2;
    const ob = new THREE.Group();
    ob.add(K.mesh(g.box, stoneDark, 0, 0.4, 0, 2, 0.8, 2));
    const sh = K.mesh(geo('d-obel', () => new THREE.CylinderGeometry(0.42, 0.75, 1, 4)), brick, 0, 4.6, 0, 1, 7.6, 1); sh.rotation.y = Math.PI / 4; ob.add(sh);
    const tip = K.mesh(g.cone4, gold, 0, 8.85, 0, 0.6, 0.9, 0.6); tip.rotation.y = Math.PI / 4; ob.add(tip);
    ob.position.set(ox, 0, oz); K.add(ob); K.colliders.push([ox, oz, 1.2]);
  }
  {
    const lt = K.mesh(g.box, stoneM, A.gate[0] + A.dir[0] * 0.6, 7.6, A.gate[1] + A.dir[1] * 0.6, 2 * Math.sin(gapH) * (A.wallR + 0.6) + 2.6, 1.6, 2.4);
    lt.rotation.y = -A.a - Math.PI / 2; K.add(lt);
    const sun = K.mesh(g.cyl, gold, A.gate[0] + A.dir[0] * 1.85, 7.6, A.gate[1] + A.dir[1] * 1.85, 0.6, 0.1, 0.6);
    sun.rotation.set(Math.PI / 2, 0, 0); sun.rotation.y = 0; sun.lookAt(sun.position.x + A.dir[0], 7.6, sun.position.z + A.dir[1]); sun.rotateX(Math.PI / 2); K.add(sun);
  }
  K.avoid.push([BA.x, BA.z, A.wallR + 4], [A.gate[0] + A.dir[0] * 6, A.gate[1] + A.dir[1] * 6, 8]);

  // ---------- pyramids & mesas ----------
  pyramid(50, -78, 26, 30, 0.6);
  pyramid(-58, -92, 15, 17, 0.2);
  pyramid(88, -28, 12, 13, 0.4);
  for (const [x, z, r, h] of [[-95, 40, 14, 20], [-70, 75, 9, 14], [95, 50, 12, 22], [20, 110, 16, 18], [-110, -40, 13, 25]]) {
    const m = K.mesh(K.flatGeo('d-mesa', () => lumpy(new THREE.CylinderGeometry(0.8, 1, 1, 9, 3), 0.09, 0.06)), rockM, x, K.H(x, z) + h / 2 - 2, z, r, h, r);
    m.rotation.y = rand() * 3; K.add(m);
  }

  // ---------- cacti, rocks, bones-free desert stuff ----------
  K.scatter(48, (x, z, d) => d > 2.5 && d < 40 && K.H(x, z) < 6, (x, z) => cactus(x, z), 4.5, 95);
  K.scatter(14, (x, z, d) => d > 0.4 && d < 1.2, (x, z) => cactus(x, z, 0.6), 6, 80);
  K.scatter(36, (x, z, d) => d > 2 && d < 45, (x, z) => {
    const s = 0.5 + rand() * 1.6, rk = K.mesh(g.dod, K.pick([stoneM, stoneDark, rockM]), 0, 0, 0, s * (1 + rand() * 0.5), s * 0.7, s);
    rk.rotation.set(rand(), rand() * 6, rand() * 0.3); K.place(rk, x, z, s * 0.25);
  }, 3, 100);

  // ---------- tumbleweeds + blowing sand (live) ----------
  const tw = [];
  const twParts = [];
  for (let k = 0; k < 4; k++) twParts.push([paintGeo(geo('d-tor', () => new THREE.TorusGeometry(0.5, 0.035, 3, 14)), mat(k % 2 ? '#a5824f' : '#8c6a3c')), new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(k * 0.8, k * 1.3, k * 0.4))]);
  const twIm = K.inst(mergeSimple(THREE, twParts), K.P.matte, 4);
  for (let i = 0; i < 4; i++) tw.push({ r: 32 + i * 10, sp: 0.06 + rand() * 0.04, ph: rand() * 6, cx: -10 + i * 8, cz: 0 + i * 4 });
  // vultures circling high above (one draw call)
  const birdGeo = (() => {
    const b = []; const body = mat('#5a4636'), wing = mat('#3e2f25');
    b.push([paintGeo(g.sphLo, body), new THREE.Matrix4().makeScale(0.25, 0.2, 0.6)]);
    for (const s of [-1, 1]) b.push([paintGeo(g.box, wing), new THREE.Matrix4().compose(new THREE.Vector3(s * 0.9, 0.05, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, s * 0.18)), new THREE.Vector3(1.6, 0.05, 0.45))]);
    return mergeSimple(THREE, b);
  })();
  const birds = K.inst(birdGeo, K.P.matte, 3);
  K.updaters.push((dt, t) => {
    tw.forEach((w, i) => {
      const a = w.ph + t * w.sp, x = w.cx + Math.cos(a) * w.r, z = w.cz + Math.sin(a) * w.r * 0.8;
      const ok = K.sd(x, z) > 1.5;
      K.setInst(twIm, i, x, K.H(x, z) + 0.55 + Math.abs(Math.sin(t * 3 + w.ph)) * 0.6, z, t * 3 + w.ph, 0, t * 2, ok ? 1 : 0.0001);
    });
    twIm.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < 3; i++) {
      const a = t * 0.18 + i * 2.1, R = 22 + i * 6, cx = -10 + i * 12, cz = 10 - i * 8;
      K.setInst(birds, i, cx + Math.cos(a) * R, 34 + i * 4 + Math.sin(t * 0.7 + i) * 2, cz + Math.sin(a) * R, 0, -a, 0.35 + Math.sin(t * 2 + i) * 0.1, 1);
    }
    birds.instanceMatrix.needsUpdate = true;
  });
  K.particles(450, '#f0d9a8', 0.12, [50, 16, 50], [2.2, -0.15, 0.6], { opacity: 0.6, sway: 0.8 });
  K.sky('#f3d9a4', '#8cc4ec');

  // ---------- builders used above ----------
  function cactus(x, z, s = 0.75 + rand() * 0.6) {
    const o = new THREE.Group();
    o.add(K.mesh(g.capLo, cactusM, 0, 1.4, 0, 0.3, 0.55, 0.3));
    const arms = 1 + Math.floor(rand() * 2);
    for (let k = 0; k < arms; k++) {
      const sx = k ? -1 : 1, y = 1.0 + rand() * 0.7;
      const ar = K.mesh(g.capLo, cactusDark, sx * 0.45, y, 0, 0.18, 0.18, 0.18); ar.rotation.z = Math.PI / 2; o.add(ar);
      o.add(K.mesh(g.capLo, cactusDark, sx * 0.7, y + 0.42, 0, 0.18, 0.25, 0.18));
    }
    if (rand() < 0.35) o.add(K.mesh(g.ico1, mat('#ff6fa8'), 0, 2.38, 0, 0.13));
    o.scale.setScalar(s); o.rotation.y = rand() * 6; K.place(o, x, z, 0.05);
    if (K.sd(x, z) < 1.5) K.colliders.push([x, z, 0.4 * s]);
    K.avoid.push([x, z, 3]);
  }
  function palm(x, z, a) {
    const o = new THREE.Group(), lean = 0.18 + rand() * 0.12;
    let px = 0, py = 0;
    for (let k = 0; k < 4; k++) {
      const seg = K.mesh(g.cyl6, palmTrunk, px, py + 0.68, 0, 0.21 - k * 0.018, 1.4, 0.21 - k * 0.018);
      seg.rotation.z = -lean * k * 0.75; o.add(seg);
      px += Math.sin(lean * k * 0.75) * 1.35; py += Math.cos(lean * k * 0.75) * 1.35;
    }
    for (let k = 0; k < 7; k++) {
      const holder = new THREE.Group(); holder.position.set(px, py + 0.1, 0); holder.rotation.y = k / 7 * Math.PI * 2 + rand() * 0.4;
      const lm = k % 2 ? palmLeaf : palmLeaf2;
      const leaf = K.mesh(g.leaf, lm, 0, 0, 1.1, 0.34, 0.05, 1.25); leaf.rotation.x = 0.45; holder.add(leaf);
      const tip = K.mesh(g.leaf, lm, 0, -0.55, 2.05, 0.22, 0.04, 0.6); tip.rotation.x = 0.9; holder.add(tip);
      o.add(holder);
    }
    for (let k = 0; k < 3; k++) o.add(K.mesh(g.ico, mat('#6b4a2a'), px + Math.cos(k * 2) * 0.22, py - 0.1, Math.sin(k * 2) * 0.22, 0.15));
    o.rotation.y = -a + Math.PI; K.place(o, x, z, 0.1); K.avoid.push([x, z, 3]);
  }
  function tent(x, z, ry, cloth) {
    const o = new THREE.Group();
    const c = K.mesh(g.cone4, cloth, 0, 1.6, 0, 2.6, 3.2, 2.6); c.rotation.y = Math.PI / 4; o.add(c);
    const trim = K.mesh(g.cone4, mat('#f4ead2'), 0, 2.75, 0, 0.95, 0.95, 0.95); trim.rotation.y = Math.PI / 4; o.add(trim);
    const door = K.mesh(g.box, mat('#3a2614'), 0, 0.75, 1.35, 1.0, 1.5, 0.1); o.add(door);
    o.add(K.mesh(g.cyl, wood, 0, 3.4, 0, 0.06, 0.8, 0.06));
    o.position.set(x, 0, z); o.rotation.y = ry; K.add(o);
    K.colliders.push([x, z, 2.2]); K.avoid.push([x, z, 4]);
  }
  function pyramid(x, z, r, h, ry) {
    const y0 = Math.min(K.H(x, z), K.H(x + r * 0.7, z), K.H(x - r * 0.7, z), K.H(x, z + r * 0.7), K.H(x, z - r * 0.7)) - 0.8;
    const pg = K.flatGeo('d-pyr', () => { const c = new THREE.ConeGeometry(1, 1, 4, 1, true); const uv = c.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 12, uv.getY(i) * 7); return c; });
    const p = K.mesh(pg, brick, x, h / 2 + y0, z, r, h, r); p.rotation.y = Math.PI / 4 + ry; K.add(p, true);
    const cap = K.mesh(g.cone4, gold, x, h + y0 - h * 0.065, z, r * 0.13, h * 0.13, r * 0.13); cap.rotation.y = Math.PI / 4 + ry; K.add(cap);
  }

  return K.def({
    id: 'desert', name: 'Desert', unlockLevel: 10,
    sky: '#f3d9a4', fog: [100, 320],
    sunColor: '#fff0d0', sunIntensity: 2.6, hemi: ['#ffe9c4', '#8a6a44', 1.15],
    spawn: { x: SP.x, z: SP.z, yaw: 0.2 },
    monsterArea: { x: MA.x, z: MA.z, r: MA.r },
    monsters: { scorpion: 50, mummy: 40, sandGolem: 10 },
    bossArena: { x: BA.x, z: BA.z, r: BA.r },
    bossAltar: A.altar,
    portal: { x: PORTAL.x, z: PORTAL.z, rotY: +K.faceTo(PORTAL.x, PORTAL.z, SP.x, SP.z).toFixed(3) },
  });
}

// ---------------------------------------------------------------------------------------
//  SNOW  (unlock level 30)
// ---------------------------------------------------------------------------------------
export function buildSnow(api) {
  const K = makeKit(api, 202), { THREE, mat, rand } = K, g = G(THREE), N = K.noise;

  const PL = { x: 30, z: 44, r: 9 };                      // camp
  const SP = { x: 28, z: 47 };
  const MA = { x: -28, z: 8, r: 19 };                     // Frozen Lake
  const BA = { x: 10, z: -48, r: 16 };                    // Frost Fortress
  const PORTAL = { x: 37.5, z: 49.5 };
  K.circle(PL.x, PL.z, PL.r);
  K.circle(PORTAL.x, PORTAL.z, 3);
  K.circle(MA.x, MA.z, MA.r + 2.5);
  const A = K.arena(BA, Math.atan2(-30 - BA.z, -10 - BA.x), 1);
  K.avoid.push([PORTAL.x, PORTAL.z, 5], [SP.x, SP.z, 4]);

  // ---------- materials ----------
  const snowTex = K.tex('#eef4fa', ['#dfe9f3', '#ffffff', '#d3e1ee', '#e8f0f8', '#cfdcec'], { size: 512, blobs: 380, rMin: 10, rMax: 70, alpha: [0.25, 0.55], grain: 0.025 });
  const rockTex = K.tex('#7d8796', ['#6b7482', '#8e99a8', '#626b78', '#9aa5b3'], { blobs: 200, rMin: 5, rMax: 24, grain: 0.05 });
  drawCracks(rockTex.image, seededLocal(41), 10, 'rgba(50,56,66,0.6)', 2, 0.8); rockTex.needsUpdate = true;
  const ground = terrainMaterial(THREE, snowTex, rockTex, { mode: 'snow', scale: 13, rockScale: 9, slope: [0.26, 0.45], h: [2.5, 6], tintA: '#ffffff', tintB: '#dfe8f6', rough: 0.85 });
  const pathM = K.tmat(K.tex('#b4c4d6', ['#a3b5ca', '#c4d2e0', '#98abc0', '#cfdae6'], { blobs: 260, rMin: 3, rMax: 14, grain: 0.04 }));
  const iceTex = K.tex('#a9dcf2', ['#c9ecfa', '#8fcbe6', '#dff5ff', '#9ad3ec'], { blobs: 160, rMin: 14, rMax: 50, alpha: [0.25, 0.5], grain: 0.02 });
  drawCracks(iceTex.image, rand, 14, 'rgba(255,255,255,0.75)', 2, 0.6); iceTex.needsUpdate = true;
  const ice = K.tmat(iceTex, { roughness: 0.12, metalness: 0.15 });
  const tileTex = drawBricks(K.tex('#dbe6f0', ['#cfdbe7', '#e8f0f7', '#c3d2e0'], { blobs: 160, rMin: 6, rMax: 26 }), 4, 4, '#9fb3c8', 4);
  const tiles = K.tmat(tileTex);
  const iceBrickTex = drawBricks(K.tex('#a6d4ec', ['#bfe3f5', '#8ec3df', '#d3eefb'], { blobs: 140, rMin: 6, rMax: 26 }), 4, 2, '#6fa7c7', 4);
  const iceBrick = K.tmat(iceBrickTex, { roughness: 0.3, metalness: 0.1 });
  const crystal = mat('#9fe8ff', { flatShading: true, roughness: 0.15, metalness: 0.1, emissive: '#2bb8ff', emissiveIntensity: 0.35 });
  const crystal2 = mat('#d9f6ff', { flatShading: true, roughness: 0.15, emissive: '#7fdcff', emissiveIntensity: 0.25 });
  const pineDark = mat('#2f5f45', { flatShading: true }), pineMid = mat('#3c7052', { flatShading: true });
  const snowCap = mat('#f4f9ff', { flatShading: true });
  const bark = mat('#5a3b26'), logM = mat('#7a4e2e'), logEnd = mat('#c99b66');
  const stoneM = mat('#8a93a0', { flatShading: true });
  const lampM = mat('#ffd27a', { emissive: '#ffb340', emissiveIntensity: 1.6 });

  // ---------- ground ----------
  K.flat(41, 41, 5);                                      // cabin
  K.H = (x, z) => {
    const d = K.sd(x, z), r = Math.hypot(x, z);
    let h = 0;
    if (d > 1.1) {
      const e = smooth(1.1, 10, d);
      h = e * (1.2 + 4.5 * N(x * 0.035 + 3, z * 0.035)) + smooth(6, 30, d) * 4 * N(x * 0.02, z * 0.02 + 7);
    }
    const ridge = 1 - Math.abs(2 * N(x * 0.012, z * 0.012) - 1);
    h += smooth(80, 150, r) * (20 + 55 * ridge * ridge);
    return h * K.flatF(x, z);
  };
  K.terrain(ground, 13);

  // ---------- camp ----------
  K.disc(PL.x, PL.z, PL.r + 0.3, tiles);
  K.ring(PL.x, PL.z, PL.r - 0.2, PL.r + 0.5, stoneM, 0.03);
  // campfire
  {
    const fx = 26, fz = 40.5;
    for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2; const s = K.mesh(g.dod, stoneM, fx + Math.cos(a) * 0.95, 0.12, fz + Math.sin(a) * 0.95, 0.3, 0.22, 0.3); s.rotation.y = a; K.add(s); }
    for (let i = 0; i < 3; i++) { const l = K.mesh(g.cyl8, logM, fx, 0.2, fz, 0.13, 1.4, 0.13); l.rotation.z = Math.PI / 2; l.rotation.y = i / 3 * Math.PI; K.add(l); }
    K.flame(fx, 0.15, fz, 2.0, '#ff8a1f', '#ffe066');
    K.colliders.push([fx, fz, 1.2]);
    for (const [lx, lz, ry] of [[23.6, 41.4, 0.3], [28.2, 38.4, 1.9]]) {    // log benches
      const b = K.mesh(g.cyl8, logM, lx, 0.3, lz, 0.3, 2.2, 0.3); b.rotation.z = Math.PI / 2; b.rotation.y = ry; K.add(b);
      K.colliders.push([lx, lz, 0.6]);
    }
  }
  cabin(41, 41, -2.3);
  // lantern posts along the camp edge
  for (const [x, z] of [[22, 49], [36.5, 37.5], [24, 36.6]]) {
    K.add(K.mesh(g.cyl, bark, x, 1.2, z, 0.08, 2.4, 0.08));
    K.add(K.mesh(g.box, lampM, x, 2.5, z, 0.3, 0.4, 0.3));
    K.add(K.mesh(g.cone4, mat('#3b2a1c'), x, 2.85, z, 0.32, 0.3, 0.32));
    K.colliders.push([x, z, 0.25]);
  }
  // a sled with presents (fun)
  {
    const o = new THREE.Group();
    o.add(K.mesh(g.box, mat('#c0392b'), 0, 0.45, 0, 1.0, 0.25, 2.0));
    for (const s of [-1, 1]) { const r = K.mesh(g.box, mat('#ffcc33', { metalness: 0.6, roughness: 0.4 }), s * 0.45, 0.15, 0.1, 0.08, 0.08, 2.4); o.add(r); }
    o.add(K.mesh(g.box, mat('#2f9e5b'), -0.2, 0.8, -0.3, 0.5, 0.45, 0.5));
    o.add(K.mesh(g.box, mat('#3a7fd1'), 0.25, 0.75, 0.4, 0.4, 0.35, 0.4));
    o.position.set(34.5, 0, 52); o.rotation.y = 0.7; K.add(o); K.colliders.push([34.5, 52, 1.0]);
  }

  // ---------- paths ----------
  const toMA = (px, pz, k) => { const dx = px - MA.x, dz = pz - MA.z, l = Math.hypot(dx, dz); return [MA.x + dx / l * k, MA.z + dz / l * k]; };
  K.path([[24.5, 37.5], [16, 33], [4, 29], [-6, 24], toMA(-6, 24, 19.5)], 2.6, 3.8, pathM);
  K.path([toMA(-24, -16, 19.5), [-24, -16], [-19, -27], A.entry, A.gate, A.inside], 2.6, 3.8, pathM);

  // ---------- monster area: the Frozen Lake ----------
  K.disc(MA.x, MA.z, MA.r + 2.7, ice, 0.02, 72, 10);
  K.ring(MA.x, MA.z, MA.r + 2.6, MA.r + 3.4, snowCap, 0.04, 72);
  K.around(MA.x, MA.z, MA.r + 5.2, 14, (a, x, z, ry, i) => { if (i % 2 === 0) iceCluster(x, z, 1 + rand() * 0.6); else snowRock(x, z, 0.9 + rand() * 0.8); },
    [[Math.atan2(24 - MA.z, -6 - MA.x), 0.24], [Math.atan2(-16 - MA.z, -24 - MA.x), 0.24]]);
  K.avoid.push([MA.x, MA.z, MA.r + 7]);

  // ---------- boss arena: Frost Fortress ----------
  K.disc(BA.x, BA.z, A.wallR - 0.2, tiles, 0.02, 64);
  K.ring(BA.x, BA.z, 4.6, 5.4, crystal, 0.03, 48);
  K.ring(BA.x, BA.z, 10.6, 11.2, mat('#9fb3c8'), 0.03, 64);
  K.disc(BA.x, BA.z, 2.4, ice, 0.035, 32);
  const gapH = 4.3 / A.wallR;
  K.around(BA.x, BA.z, A.wallR + 0.6, 34, (a, x, z, ry, i) => {
    const h = i % 2 ? 4.4 : 5.0;
    const w = K.mesh(g.box, iceBrick, x, h / 2, z, 3.7, h, 1.6); w.rotation.y = ry; K.add(w);
    const s = K.mesh(g.box, snowCap, x, h + 0.15, z, 3.8, 0.35, 1.75); s.rotation.y = ry; K.add(s);
    if (i % 3 === 0) { const sp = K.mesh(g.cone6, crystal, x, h + 1.2, z, 0.45, 2.2, 0.45); sp.rotation.z = (rand() - 0.5) * 0.4; K.add(sp); }
    if (i % 6 === 2) brazier(K, BA.x + Math.cos(a) * (A.wallR - 0.4), BA.z + Math.sin(a) * (A.wallR - 0.4), 0, stoneM, crystal2, '#4fd8ff', '#e8fbff', 0.9);
    // icicles hanging on the inside edge
    for (let k = -1; k <= 1; k++) {
      const ix = BA.x + Math.cos(a + k * 0.05) * (A.wallR - 0.25), iz = BA.z + Math.sin(a + k * 0.05) * (A.wallR - 0.25);
      const ic = K.mesh(g.cone5, crystal2, ix, h - 0.45, iz, 0.12, 0.9 + rand() * 0.5, 0.12); ic.rotation.x = Math.PI; K.add(ic);
    }
  }, [[A.a, gapH + 0.06]]);
  for (const s of [-1, 1]) {     // gate: two huge ice crystals + towers
    const a = A.a + s * (gapH + 0.03), x = BA.x + Math.cos(a) * (A.wallR + 0.6), z = BA.z + Math.sin(a) * (A.wallR + 0.6);
    const t = new THREE.Group();
    t.add(K.mesh(g.box, iceBrick, 0, 3.6, 0, 2.6, 7.2, 2.6));
    t.add(K.mesh(g.box, snowCap, 0, 7.35, 0, 2.9, 0.4, 2.9));
    const c = K.mesh(g.cyl6, crystal, 0, 9.0, 0, 0.8, 3.0, 0.8); t.add(c);
    const ct = K.mesh(g.cone6, crystal, 0, 11.3, 0, 0.8, 1.6, 0.8); t.add(ct);
    t.position.set(x, 0, z); t.rotation.y = -a - Math.PI / 2; K.add(t);
    K.flame(x + A.dir[0] * 1.6, 4.4, z + A.dir[1] * 1.6, 1.1, '#4fd8ff', '#e8fbff');
    K.add(K.mesh(g.box, stoneM, x + A.dir[0] * 1.45, 4.1, z + A.dir[1] * 1.45, 0.3, 0.3, 0.3));
    const px = A.gate[0] + A.dir[0] * 9 + A.perp[0] * s * 5.2, pz = A.gate[1] + A.dir[1] * 9 + A.perp[1] * s * 5.2;
    iceCluster(px, pz, 1.6); K.colliders.push([px, pz, 1.3]);
  }
  {
    const lt = K.mesh(g.box, iceBrick, A.gate[0] + A.dir[0] * 0.6, 7.6, A.gate[1] + A.dir[1] * 0.6, 2 * Math.sin(gapH) * (A.wallR + 0.6) + 2.6, 1.6, 2.4);
    lt.rotation.y = -A.a - Math.PI / 2; K.add(lt);
    const sn = K.mesh(g.box, snowCap, A.gate[0] + A.dir[0] * 0.6, 8.55, A.gate[1] + A.dir[1] * 0.6, 2 * Math.sin(gapH) * (A.wallR + 0.6) + 2.8, 0.35, 2.6);
    sn.rotation.y = -A.a - Math.PI / 2; K.add(sn);
    for (let k = -3; k <= 3; k++) {
      const ix = A.gate[0] + A.dir[0] * 1.7 + A.perp[0] * k * 0.9, iz = A.gate[1] + A.dir[1] * 1.7 + A.perp[1] * k * 0.9;
      const ic = K.mesh(g.cone5, crystal2, ix, 6.3, iz, 0.14, 1.0 + (k % 2 ? 0.5 : 0), 0.14); ic.rotation.x = Math.PI; K.add(ic);
    }
  }
  K.avoid.push([BA.x, BA.z, A.wallR + 4], [A.gate[0] + A.dir[0] * 6, A.gate[1] + A.dir[1] * 6, 8]);

  // ---------- forest, rocks, crystals ----------
  K.scatter(100, (x, z, d) => d > 2.2 && K.H(x, z) < 14, (x, z) => pine(x, z), 3.6, 118);
  K.scatter(16, (x, z, d) => d > 0.3 && d < 1.3, (x, z) => { pine(x, z, 0.75); K.colliders.push([x, z, 0.45]); }, 6, 80);
  K.scatter(28, (x, z, d) => d > 1.8 && d < 40, (x, z) => snowRock(x, z, 0.6 + rand() * 1.4), 3, 100);
  K.scatter(14, (x, z, d) => d > 2.5 && d < 30, (x, z) => iceCluster(x, z, 0.7 + rand() * 0.8), 5, 95);

  // ---------- snowfall (live) ----------
  K.particles(1100, '#ffffff', 0.16, [44, 24, 44], [0.3, -1.4, 0.2], { opacity: 0.95, sway: 0.7 });
  // a few snow birds gliding over the camp and the lake (one draw call)
  const birdGeo = (() => {
    const b = [], body = mat('#f2f5fa'), wing = mat('#c9d4e2'), beak = mat('#ff9a2a');
    b.push([paintGeo(g.sphLo, body), new THREE.Matrix4().makeScale(0.16, 0.14, 0.34)]);
    b.push([paintGeo(g.cone4, beak), new THREE.Matrix4().compose(new THREE.Vector3(0, 0, 0.38), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(0.05, 0.12, 0.05))]);
    for (const s2 of [-1, 1]) b.push([paintGeo(g.box, wing), new THREE.Matrix4().compose(new THREE.Vector3(s2 * 0.45, 0.03, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, s2 * 0.25)), new THREE.Vector3(0.8, 0.03, 0.25))]);
    return mergeSimple(THREE, b);
  })();
  const birds = K.inst(birdGeo, K.P.matte, 5);
  K.updaters.push((dt, t) => {
    for (let i = 0; i < 5; i++) {
      const a = t * (0.25 + i * 0.03) + i * 1.3, R = 14 + i * 5, cx = i < 2 ? 28 : -26, cz = i < 2 ? 40 : 8;
      K.setInst(birds, i, cx + Math.cos(a) * R, 12 + i * 2 + Math.sin(t * 1.3 + i) * 0.8, cz + Math.sin(a) * R, 0, -a, 0.3 + Math.sin(t * 6 + i) * 0.15, 1);
    }
    birds.instanceMatrix.needsUpdate = true;
  });
  K.sky('#d6e6f4', '#7fb2e0');

  function pine(x, z, s = 0.85 + rand() * 0.6) {
    const o = new THREE.Group();
    o.add(K.mesh(g.cyl6, bark, 0, 0.8, 0, 0.25, 1.6, 0.25));
    const gm = rand() < 0.5 ? pineDark : pineMid;
    for (let k = 0; k < 3; k++) {
      const r = 2.0 - k * 0.5, y = 1.9 + k * 1.35;
      const c = K.mesh(g.cone6, gm, 0, y, 0, r, 2.3, r); c.rotation.y = rand() * 3; o.add(c);
      const sc = K.mesh(g.cone6, snowCap, 0, y + 0.42, 0, r * 0.78, 1.5, r * 0.78); sc.rotation.y = c.rotation.y; o.add(sc);
    }
    o.scale.setScalar(s); o.rotation.y = rand() * 6; K.place(o, x, z, 0.1); K.avoid.push([x, z, 2.6]);
  }
  function snowRock(x, z, s) {
    const o = new THREE.Group();
    const r = K.mesh(g.dod, stoneM, 0, 0.3, 0, 1.2, 0.8, 1.0); r.rotation.y = rand() * 6; o.add(r);
    o.add(K.mesh(g.sphLo, snowCap, 0, 0.75, 0, 1.05, 0.35, 0.85));
    o.scale.setScalar(s); K.place(o, x, z, 0.2 * s); K.avoid.push([x, z, 2 * s]);
    if (K.sd(x, z) < 1.2 * s) K.colliders.push([x, z, 1.1 * s]);
  }
  function iceCluster(x, z, s) {
    const o = new THREE.Group();
    const n = 4 + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      const h = k === 0 ? 2.6 : 0.9 + rand() * 1.4, r = k === 0 ? 0.42 : 0.2 + rand() * 0.15;
      const c = new THREE.Group();
      c.add(K.mesh(g.cyl6, k % 2 ? crystal2 : crystal, 0, h / 2, 0, r, h, r));
      c.add(K.mesh(g.cone6, k % 2 ? crystal2 : crystal, 0, h + r * 0.9, 0, r, r * 1.8, r));
      if (k) { c.position.set((rand() - 0.5) * 1.0, 0, (rand() - 0.5) * 1.0); c.rotation.set((rand() - 0.5) * 0.9, rand() * 6, (rand() - 0.5) * 0.9); }
      o.add(c);
    }
    o.scale.setScalar(s); K.place(o, x, z, 0.15); K.avoid.push([x, z, 2.5 * s]);
  }
  function cabin(x, z, ry) {
    const o = new THREE.Group(), W = 6, D = 5, Hh = 3;
    for (let k = 0; k < 7; k++) {
      const y = 0.22 + k * 0.42;
      for (const s of [-1, 1]) {
        o.add(K.mesh(g.cyl8, logM, 0, y, s * D / 2, 0.22, W + 0.5, 0.22).rotateZ(Math.PI / 2));
        o.add(K.mesh(g.cyl8, logM, s * W / 2, y + 0.21, 0, 0.22, D + 0.5, 0.22).rotateX(Math.PI / 2));
      }
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) o.add(K.mesh(g.cyl8, logEnd, sx * (W / 2 + 0.26), 1.6, sz * D / 2, 0.23, 0.02, 0.23).rotateZ(Math.PI / 2));
    // roof
    for (const s of [-1, 1]) {
      const rf = K.mesh(g.box, mat('#6b3f26'), 0, Hh + 1.0, s * 1.5, W + 1.2, 0.25, 3.6); rf.rotation.x = s * 0.62; o.add(rf);
      const sn = K.mesh(g.box, snowCap, 0, Hh + 1.18, s * 1.56, W + 1.4, 0.3, 3.7); sn.rotation.x = s * 0.62; o.add(sn);
    }
    // gables
    const gab = geo('s-gable', () => { const sh = new THREE.Shape(); sh.moveTo(-2.5, 0); sh.lineTo(2.5, 0); sh.lineTo(0, 2.0); sh.closePath(); const e = new THREE.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: false }); e.translate(0, 0, -0.06); return e; });
    for (const s of [-1, 1]) { const gg = K.mesh(gab, mat('#7a4e2e'), s * W / 2, Hh, 0); gg.rotation.y = Math.PI / 2; o.add(gg); }
    o.add(K.mesh(g.box, mat('#4a2e1c'), 0, 1.0, D / 2 + 0.15, 1.1, 2.0, 0.12));
    for (const sx of [-1.9, 1.9]) o.add(K.mesh(g.box, lampM, sx, 1.7, D / 2 + 0.14, 0.9, 0.8, 0.08));
    o.add(K.mesh(g.box, stoneM, 1.8, Hh + 1.9, -0.8, 0.8, 2.0, 0.8));
    o.position.set(x, 0, z); o.rotation.y = ry; K.add(o);
    K.colliders.push([x, z, 3.6]); K.avoid.push([x, z, 6]);
  }

  return K.def({
    id: 'snow', name: 'Snow', unlockLevel: 30,
    sky: '#cfe2f3', fog: [90, 300],
    sunColor: '#f2f7ff', sunIntensity: 2.2, hemi: ['#e6f2ff', '#6d7f96', 1.25],
    spawn: { x: SP.x, z: SP.z, yaw: +K.lookYaw(SP.x, SP.z, 0, 20).toFixed(3) },
    monsterArea: { x: MA.x, z: MA.z, r: MA.r },
    monsters: { snowWolf: 50, snowman: 40, iceGolem: 10 },
    bossArena: { x: BA.x, z: BA.z, r: BA.r },
    bossAltar: A.altar,
    portal: { x: PORTAL.x, z: PORTAL.z, rotY: +K.faceTo(PORTAL.x, PORTAL.z, SP.x, SP.z).toFixed(3) },
  });
}

// ---------------------------------------------------------------------------------------
//  VOLCANO  (unlock level 50)
// ---------------------------------------------------------------------------------------
export function buildVolcano(api) {
  const K = makeKit(api, 303), { THREE, mat, rand } = K, g = G(THREE), N = K.noise;

  const PL = { x: -34, z: 46, r: 9 };                     // Obsidian landing
  const SP = { x: -36, z: 49 };
  const MA = { x: -2, z: 4, r: 18 };                      // Ash Fields
  const BA = { x: 38, z: -36, r: 16 };                    // Dragon's Forge
  const PORTAL = { x: -43.5, z: 44.5 };
  K.circle(PL.x, PL.z, PL.r);
  K.circle(PORTAL.x, PORTAL.z, 3);
  K.circle(MA.x, MA.z, MA.r + 2.5);
  const A = K.arena(BA, Math.atan2(-14 - BA.z, 16 - BA.x), 1);
  K.avoid.push([PORTAL.x, PORTAL.z, 5], [SP.x, SP.z, 4]);

  // lava rivers (outside the walkable ground; where a path crosses, the ground stays as a rock bridge)
  const RIVERS = [
    { pts: [[-120, 18], [-80, 22], [-52, 30], [-26, 33], [-6, 42], [20, 40], [48, 26], [80, 18], [120, 8]], w: 4.5 },
    { pts: [[-40, -130], [-30, -80], [-14, -42], [8, -22], [26, -14], [62, -6], [110, 6]], w: 4.0 },
  ].map(r => ({ ...r, curve: new THREE.CatmullRomCurve3(r.pts.map(([x, z]) => new THREE.Vector3(x, 0, z))) }));
  const riverPts = RIVERS.map(r => ({ w: r.w, p: r.curve.getSpacedPoints(160).map(v => [v.x, v.z]) }));
  const riverD = (x, z) => {
    let best = 1e9;
    for (const r of riverPts) {
      const p = r.p;
      for (let i = 0; i < p.length - 1; i++) {
        const ax = p[i][0], az = p[i][1], dx = p[i + 1][0] - ax, dz = p[i + 1][1] - az;
        if ((x < ax - 12 && x < ax + dx - 12) || (x > ax + 12 && x > ax + dx + 12) || (z < az - 12 && z < az + dz - 12) || (z > az + 12 && z > az + dz + 12)) continue;
        let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz); t = t < 0 ? 0 : t > 1 ? 1 : t;
        const v = Math.hypot(x - ax - t * dx, z - az - t * dz) - r.w * (0.8 + 0.4 * N(ax * 0.05, az * 0.05));
        if (v < best) best = v;
      }
    }
    return best;
  };
  const POOLS = [[-62, -6, 7], [70, -62, 8], [-20, -55, 5], [12, 62, 6]];

  // ---------- materials ----------
  const ashTex = K.tex('#4a4140', ['#3b3332', '#5a504e', '#2f2828', '#61534d', '#54413a'], { size: 512, blobs: 380, rMin: 10, rMax: 60, alpha: [0.25, 0.5], grain: 0.05 });
  const basaltTex = K.tex('#3a3434', ['#2a2525', '#4a4242', '#221e1e', '#57493f'], { blobs: 200, rMin: 5, rMax: 22, grain: 0.06 });
  drawCracks(basaltTex.image, seededLocal(51), 8, 'rgba(20,16,16,0.7)', 2, 0.8); basaltTex.needsUpdate = true;
  const ground = terrainMaterial(THREE, ashTex, basaltTex, { mode: 'volcano', scale: 12, rockScale: 8, slope: [0.2, 0.42], h: [1.0, 3], tintA: '#ffffff', tintB: '#c9b2a6', glow: '#ff5a10' });
  const basalt = K.tmat(basaltTex);
  const pathM = K.tmat(K.tex('#6a5a52', ['#5a4b44', '#7a6a60', '#4e413b', '#86766a'], { blobs: 260, rMin: 3, rMax: 14, grain: 0.06 }));
  const obsTex = drawBricks(K.tex('#3a3342', ['#2d2836', '#4a4156', '#332c3c'], { blobs: 160, rMin: 6, rMax: 24 }), 3, 3, '#c25a2a', 2);
  const obsEm = drawBricks(K.tex('#000000', ['#000000'], { blobs: 1, grain: 0 }), 3, 3, '#ff6a1a', 2);
  const obsTiles = K.tmat(obsTex, { roughness: 0.45, metalness: 0.2, emissiveMap: obsEm, emissive: '#ffffff', emissiveIntensity: 0.6 });
  // ash field floor with glowing cracks (emissive map = only the cracks)
  const fieldTex = K.tex('#3f3634', ['#332b2a', '#4c4240', '#2a2322', '#564a45'], { blobs: 220, rMin: 8, rMax: 34, grain: 0.05 });
  drawCracks(fieldTex.image, seededLocal(77), 9, '#ff7a1a', 3, 1); fieldTex.needsUpdate = true;
  const fieldEm = K.tex('#000000', ['#000000'], { blobs: 1, grain: 0 });
  drawCracks(fieldEm.image, seededLocal(77), 9, '#ff7a1a', 3, 1); fieldEm.needsUpdate = true;
  const field = K.tmat(fieldTex, { emissiveMap: fieldEm, emissive: '#ffffff', emissiveIntensity: 1.1 });
  const wallTex = drawBricks(K.tex('#5a5060', ['#4a4150', '#6a6070', '#40384a'], { blobs: 140, rMin: 6, rMax: 26 }), 4, 2, '#2a2430', 4);
  const wall = K.tmat(wallTex, { roughness: 0.6, metalness: 0.15 });
  const lavaTex = K.tex('#ff6a10', ['#ffb020', '#ff3d00', '#ffd04a', '#e02a00'], { blobs: 200, rMin: 10, rMax: 40, alpha: [0.3, 0.7], grain: 0.02 });
  const lava = K.tmat(lavaTex, { emissiveMap: lavaTex, emissive: '#ffffff', emissiveIntensity: 1.0, roughness: 0.6 });
  const obsidian = mat('#1f1a26', { flatShading: true, roughness: 0.25, metalness: 0.35 });
  const glowO = mat('#ffb347', { flatShading: true, emissive: '#ff6a00', emissiveIntensity: 1.4 });
  const glowR = mat('#ff5a2a', { emissive: '#ff3000', emissiveIntensity: 1.2 });
  const blueC = mat('#7fe7ff', { flatShading: true, emissive: '#22c8ff', emissiveIntensity: 0.9 });
  const charM = mat('#2b211d');
  const stoneM = mat('#5a4f4c', { flatShading: true });

  // ---------- ground ----------
  K.H = (x, z) => {
    const d = K.sd(x, z), r = Math.hypot(x, z);
    if (d < 0.5) return 0;
    let h = smooth(0.8, 9, d) * (0.6 + 4.5 * N(x * 0.05 + 2, z * 0.05)) + smooth(6, 28, d) * 4 * N(x * 0.025, z * 0.025 + 4);
    const ridge = 1 - Math.abs(2 * N(x * 0.014, z * 0.014) - 1);
    h += smooth(82, 150, r) * (18 + 50 * ridge * ridge);
    let c = smooth(2.5, -0.5, riverD(x, z));
    for (const [px, pz, pr] of POOLS) c = Math.max(c, smooth(2.5, -1, Math.hypot(x - px, z - pz) - pr));
    c *= smooth(0.5, 1.6, d);
    return lerp(h, -1.6, c);
  };
  K.terrain(ground, 12);
  // lava only where it can be seen: ribbons along the rivers + discs in the pools (instead of one huge plane)
  const lavaGeos = [];
  for (const r of RIVERS) {
    const pts = r.curve.getSpacedPoints(140), hw = r.w * 1.25 + 3.2, pos = [], idx = [];
    let n = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
      const tx = q.x - o.x, tz = q.z - o.z, l = Math.hypot(tx, tz) || 1, nx = -tz / l, nz = tx / l;
      pos.push(p.x + nx * hw, -0.55, p.z + nz * hw, p.x - nx * hw, -0.55, p.z - nz * hw);
      if (i) idx.push(n - 2, n, n - 1, n - 1, n, n + 1);
      n += 2;
    }
    const gm = new THREE.BufferGeometry(); gm.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gm.setIndex(idx);
    lavaGeos.push(gm);
  }
  for (const [px, pz, pr] of POOLS) { const c = new THREE.CircleGeometry(pr + 3, 20); c.rotateX(-Math.PI / 2); c.translate(px, -0.55, pz); lavaGeos.push(c); }
  const lavaParts = lavaGeos.map(gm => { gm.computeVertexNormals(); K.worldUV(gm, 14); return [gm, new THREE.Matrix4()]; });
  K.updaters.push((dt, t) => { lavaTex.offset.set(t * 0.012, t * 0.007); lava.emissiveIntensity = 0.95 + 0.2 * Math.sin(t * 1.3); });

  // ---------- landing (spawn) ----------
  K.disc(PL.x, PL.z, PL.r + 0.3, obsTiles);
  K.ring(PL.x, PL.z, PL.r - 0.2, PL.r + 0.5, stoneM, 0.03);
  K.ring(PL.x, PL.z, 1.3, 1.7, blueC, 0.03, 40);
  for (const [x, z] of [[-27, 41], [-41, 53], [-29.5, 52.5], [-40, 38.5]]) {    // blue crystal lanterns = safe zone
    K.add(K.mesh(g.cyl8, stoneM, x, 0.6, z, 0.35, 1.2, 0.35));
    const c = K.mesh(g.oct, blueC, x, 1.75, z, 0.4, 0.75, 0.4); c.rotation.y = 0.4; K.add(c);
    K.colliders.push([x, z, 0.45]);
  }

  // ---------- paths ----------
  const toMA = (px, pz, k) => { const dx = px - MA.x, dz = pz - MA.z, l = Math.hypot(dx, dz); return [MA.x + dx / l * k, MA.z + dz / l * k]; };
  K.path([[-29, 39], [-24, 32], [-17, 26], toMA(-17, 26, 18.5)], 2.6, 3.8, pathM);
  K.path([toMA(14, -10, 18.5), [14, -10], [20, -15], A.entry, A.gate, A.inside], 2.6, 3.8, pathM);
  // rock bridges where paths cross lava: low stone railings
  for (const p of K.paths) for (let i = 1; i < p.length - 1; i++) {
    const [x, z] = p[i];
    if (riverD(x, z) < 1.5 && K.sd(x, z) < 0) {
      const [x2, z2] = p[i + 1], dx = x2 - x, dz = z2 - z, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
      if (i % 2) continue;
      for (const s of [-1, 1]) {
        const px = x + nx * s * 3.1, pz = z + nz * s * 3.1;
        K.add(K.mesh(g.box, stoneM, px, 0.35, pz, 0.6, 0.9, 0.6));
        K.add(K.mesh(g.ico1, glowO, px, 0.95, pz, 0.16));
      }
    }
  }

  // ---------- monster area: Ash Fields ----------
  K.disc(MA.x, MA.z, MA.r + 2.5, field, 0.02, 64, 9);
  K.ring(MA.x, MA.z, MA.r + 2.4, MA.r + 3.0, stoneM, 0.03, 64);
  K.around(MA.x, MA.z, MA.r + 5.0, 16, (a, x, z, ry, i) => {
    if (i % 2) spike(x, z, 1.2 + rand() * 0.8); else basaltCluster(x, z, 0.8 + rand() * 0.5);
  }, [[Math.atan2(26 - MA.z, -17 - MA.x), 0.24], [Math.atan2(-10 - MA.z, 14 - MA.x), 0.24]]);
  K.avoid.push([MA.x, MA.z, MA.r + 7]);

  // ---------- boss arena: Dragon's Forge ----------
  K.disc(BA.x, BA.z, A.wallR - 0.2, obsTiles, 0.02, 64);
  K.ring(BA.x, BA.z, 4.6, 5.4, glowR, 0.03, 48);
  K.ring(BA.x, BA.z, 10.6, 11.2, stoneM, 0.03, 64);
  K.ring(BA.x, BA.z, 1.4, 1.9, glowO, 0.035, 6);
  const gapH = 4.3 / A.wallR;
  K.around(BA.x, BA.z, A.wallR + 0.6, 34, (a, x, z, ry, i) => {
    const h = i % 2 ? 4.6 : 5.2;
    const w = K.mesh(g.box, wall, x, h / 2, z, 3.7, h, 1.6); w.rotation.y = ry; K.add(w);
    const gl = K.mesh(g.box, glowR, x - Math.cos(a) * 0.79, 1.3, z - Math.sin(a) * 0.79, 3.4, 0.14, 0.04); gl.rotation.y = ry; K.add(gl);
    if (i % 2 === 0) { const sp = K.mesh(g.cone5, obsidian, x, h + 1.0, z, 0.5, 2.0, 0.5); K.add(sp); }
    if (i % 6 === 2) brazier(K, BA.x + Math.cos(a) * (A.wallR - 0.4), BA.z + Math.sin(a) * (A.wallR - 0.4), 0, stoneM, obsidian, '#ff5a1a', '#ffd04a', 0.9);
  }, [[A.a, gapH + 0.06]]);
  for (const s of [-1, 1]) {
    const a = A.a + s * (gapH + 0.03), x = BA.x + Math.cos(a) * (A.wallR + 0.6), z = BA.z + Math.sin(a) * (A.wallR + 0.6);
    const t = new THREE.Group();
    t.add(K.mesh(g.box, wall, 0, 3.8, 0, 2.6, 7.6, 2.6));
    const horn = K.mesh(g.cone6, obsidian, s * 0.6, 9.4, 0, 0.9, 3.8, 0.9); horn.rotation.z = -s * 0.35; t.add(horn);
    t.add(K.mesh(g.oct, glowO, 0, 7.4, 1.32, 0.4, 0.55, 0.12));
    t.position.set(x, 0, z); t.rotation.y = -a - Math.PI / 2; K.add(t);
    K.flame(x + A.dir[0] * 1.6, 4.4, z + A.dir[1] * 1.6, 1.2, '#ff5a1a', '#ffd04a');
    K.add(K.mesh(g.box, stoneM, x + A.dir[0] * 1.45, 4.1, z + A.dir[1] * 1.45, 0.3, 0.3, 0.3));
    const px = A.gate[0] + A.dir[0] * 9 + A.perp[0] * s * 5.2, pz = A.gate[1] + A.dir[1] * 9 + A.perp[1] * s * 5.2;
    brazier(K, px, pz, 0, stoneM, obsidian, '#ff5a1a', '#ffd04a', 1.4); K.colliders.push([px, pz, 0.9]);
  }
  {
    const lt = K.mesh(g.box, wall, A.gate[0] + A.dir[0] * 0.6, 7.9, A.gate[1] + A.dir[1] * 0.6, 2 * Math.sin(gapH) * (A.wallR + 0.6) + 2.6, 1.6, 2.4);
    lt.rotation.y = -A.a - Math.PI / 2; K.add(lt);
    const gem = K.mesh(g.oct, glowO, A.gate[0] + A.dir[0] * 1.9, 7.9, A.gate[1] + A.dir[1] * 1.9, 0.7, 0.9, 0.3); gem.rotation.y = -A.a + Math.PI / 2; K.add(gem);
  }
  K.avoid.push([BA.x, BA.z, A.wallR + 4], [A.gate[0] + A.dir[0] * 6, A.gate[1] + A.dir[1] * 6, 8]);

  // ---------- the big volcano + smoke ----------
  {
    const vx = -30, vz = -190, vh = 95;
    const cone = K.mesh(K.flatGeo('v-cone', () => { const c = lumpy(new THREE.CylinderGeometry(16, 90, 1, 14, 3, true), 0.05, 0); const uv = c.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 14, uv.getY(i) * 8); return c; }), basalt, vx, vh / 2 - 6, vz, 1, vh, 1); K.add(cone, false);
    const top = new THREE.Object3D(); top.position.set(vx, vh - 7, vz); top.scale.set(15, 1, 15); top.updateMatrix();
    lavaParts.push([K.worldUV(new THREE.CylinderGeometry(1, 1, 1, 14), 14), top.matrix.clone()]);
    for (let k = 0; k < 5; k++) {   // lava streams down the side facing the map
      const a = Math.PI / 2 + (k - 2) * 0.22, len = 55 + k * 6;
      const st = new THREE.Object3D(); st.scale.set(2.2, 0.6, len);
      const mx = vx + Math.cos(a) * 45, mz = vz + Math.sin(a) * 45;
      st.position.set(mx, vh * 0.48 - 6, mz); st.lookAt(vx, vh - 6, vz); st.position.y += 1.2; st.updateMatrix();
      const bg = new THREE.BoxGeometry(1, 1, 1); const uv = bg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i) * 6);
      lavaParts.push([bg, st.matrix.clone()]);
    }
    // smoke: opaque low-poly puffs in one instanced draw call (no transparent overdraw)
    const puffs = K.inst(new THREE.IcosahedronGeometry(1, 1), mat('#6f6461'), 9);
    K.updaters.push((dt, t) => {
      for (let k = 0; k < 9; k++) {
        const ph = k / 9, u = (t * 0.05 + ph) % 1, sc = (6 + u * 22) * Math.min(1, u * 6) * (1 - Math.max(0, u - 0.85) * 6);
        K.setInst(puffs, k, vx + Math.sin(ph * 20) * 6 + u * 30, vh - 4 + u * 70, vz + Math.cos(ph * 13) * 6, ph * 5, t * 0.1, 0, Math.max(0.01, sc));
      }
      puffs.instanceMatrix.needsUpdate = true;
    });
    const lm = new THREE.Mesh(mergeSimple(THREE, lavaParts), lava); lm.receiveShadow = true; K.live.add(lm);
  }

  // ---------- spikes, basalt, dead trees, crystals ----------
  const safe = (x, z, d) => d > 2.2 && riverD(x, z) > 3 && POOLS.every(([px, pz, pr]) => Math.hypot(x - px, z - pz) > pr + 3);
  K.scatter(40, (x, z, d) => safe(x, z, d) && K.H(x, z) < 12, (x, z) => spike(x, z, 0.8 + rand() * 1.3), 4, 110);
  K.scatter(14, (x, z, d) => safe(x, z, d) && d < 40, (x, z) => basaltCluster(x, z, 0.8 + rand() * 0.7), 6, 100);
  K.scatter(22, (x, z, d) => safe(x, z, d) && d < 35, (x, z) => deadTree(x, z), 5, 100);
  K.scatter(18, (x, z, d) => d > 1.6 && d < 25 && riverD(x, z) > 1, (x, z) => {
    const o = new THREE.Group();
    for (let k = 0; k < 3; k++) { const c = K.mesh(g.oct, glowO, (rand() - 0.5) * 0.8, 0.5, (rand() - 0.5) * 0.8, 0.25, 0.6 + rand() * 0.5, 0.25); c.rotation.set((rand() - 0.5) * 0.7, rand() * 3, (rand() - 0.5) * 0.7); o.add(c); }
    K.place(o, x, z, 0.1); K.avoid.push([x, z, 2]);
  }, 4, 90);

  // ---------- embers (live) ----------
  K.particles(500, '#ffb347', 0.14, [44, 20, 44], [0.25, 0.9, 0.1], { additive: true, opacity: 0.95, sway: 0.9 });
  K.sky('#5b3a33', '#2a1a22');

  function spike(x, z, s) {
    const o = new THREE.Group();
    const n = 1 + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      const h = (k ? 1.6 + rand() * 1.4 : 3.2) * s, r = (k ? 0.35 : 0.6) * s;
      const c = K.mesh(g.cone5, obsidian, k ? (rand() - 0.5) * 1.4 * s : 0, h / 2, k ? (rand() - 0.5) * 1.4 * s : 0, r, h, r);
      c.rotation.set((rand() - 0.5) * 0.5, rand() * 3, (rand() - 0.5) * 0.5); o.add(c);
    }
    K.place(o, x, z, 0.2); K.avoid.push([x, z, 2.2 * s]);
    if (K.sd(x, z) < 1) K.colliders.push([x, z, 0.7 * s]);
  }
  function basaltCluster(x, z, s) {
    const o = new THREE.Group();
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * Math.PI * 2, r = k ? 0.9 : 0, h = (k ? 1.2 + rand() * 2.2 : 3.6);
      o.add(K.mesh(k % 3 ? K.flatGeo('v-bas', () => new THREE.CylinderGeometry(1, 1, 1, 6)) : g.cyl6, k % 3 ? basalt : stoneM, Math.cos(a) * r, h / 2, Math.sin(a) * r, 0.5, h, 0.5));
    }
    o.scale.setScalar(s); o.rotation.y = rand() * 3; K.place(o, x, z, 0.2); K.avoid.push([x, z, 2.5 * s]);
    if (K.sd(x, z) < 1.5 * s) K.colliders.push([x, z, 1.4 * s]);
  }
  function deadTree(x, z) {
    const o = new THREE.Group(), s = 0.8 + rand() * 0.6;
    o.add(K.mesh(g.taper, charM, 0, 1.5, 0, 0.18, 3, 0.18));
    for (let k = 0; k < 3; k++) {
      const b = K.mesh(g.taper, charM, 0, 0, 0, 0.08, 1.4, 0.08);
      const hb = new THREE.Group(); hb.position.y = 1.6 + k * 0.5; hb.rotation.y = k * 2.1 + rand(); b.position.set(0, 0.6, 0); b.rotation.z = 0; hb.add(b); hb.children[0].parent.rotation.z = 0.9; o.add(hb);
    }
    o.scale.setScalar(s); o.rotation.y = rand() * 6; K.place(o, x, z, 0.1); K.avoid.push([x, z, 2]);
  }

  return K.def({
    id: 'volcano', name: 'Volcano', unlockLevel: 50,
    sky: '#5b3a33', fog: [80, 300],
    sunColor: '#ffd2a8', sunIntensity: 2.2, hemi: ['#ffb38a', '#3a1d14', 1.1],
    spawn: { x: SP.x, z: SP.z, yaw: +K.lookYaw(SP.x, SP.z, -12, 18).toFixed(3) },
    monsterArea: { x: MA.x, z: MA.z, r: MA.r },
    monsters: { emberImp: 50, obsidianKnight: 40, magmaTitan: 10 },
    bossArena: { x: BA.x, z: BA.z, r: BA.r },
    bossAltar: A.altar,
    portal: { x: PORTAL.x, z: PORTAL.z, rotY: +K.faceTo(PORTAL.x, PORTAL.z, SP.x, SP.z).toFixed(3) },
  });
}
function seededLocal(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

// ---------------------------------------------------------------------------------------
//  MONSTERS  (models face +z, feet at y = 0)
// ---------------------------------------------------------------------------------------
// Monsters use the palette too: at most 3 materials per monster (matte, shiny, glow), all unique to the
// instance (the core flashes them). After building, the meshes inside each moving part are merged,
// so a monster is only ~6-11 meshes.
function kitM(THREE) {
  const P = palette(THREE), mats = [], byKind = {};
  const matOf = kind => {
    if (!byKind[kind]) {
      const m = new THREE.MeshStandardMaterial({ map: P.tex, emissiveMap: kind === 'glow' ? P.em : P.white,
        emissive: kind === 'glow' ? '#ffffff' : '#000000', emissiveIntensity: kind === 'glow' ? P.EMAX : 1,
        roughness: kind === 'shiny' ? 0.32 : 0.62, metalness: kind === 'shiny' ? 0.4 : 0 });
      byKind[kind] = m; mats.push(m);
    }
    return byKind[kind];
  };
  const M = (color, extra = {}) => paint(THREE, color, extra);
  const add = (parent, gm, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => {
    const o = new THREE.Mesh(paintGeo(gm, m), matOf(m.kind)); o.position.set(x, y, z); o.scale.set(sx, sy, sz); parent.add(o); return o;
  };
  const pivot = (parent, x, y, z) => { const p = new THREE.Group(); p.position.set(x, y, z); parent.add(p); return p; };
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  return { mats, M, add, pivot, g, inner, G: G(THREE), THREE };
}
// merge the meshes of each part (same parent + same material) into one mesh
function finishM(k, parts) {
  const { THREE } = k, groups = new Map();
  k.g.traverse(o => { if (o.isMesh) { const key = o.parent.uuid + o.material.uuid; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(o); } });
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const parent = list[0].parent;
    const merged = mergeSimple(THREE, list.map(o => { o.updateMatrix(); return [o.geometry, o.matrix]; }));
    for (const o of list) parent.remove(o);
    parent.add(new THREE.Mesh(merged, list[0].material));
  }
  return { g: k.g, inner: k.inner, mats: k.mats, parts };
}
function cuteEyes(k, parent, sx, y, z, r) {
  const white = k.M('#ffffff'), black = k.M('#16161c');
  for (const s of [-1, 1]) {
    k.add(parent, k.G.sph, white, s * sx, y, z, r);
    k.add(parent, k.G.sph, black, s * sx, y + r * 0.08, z + r * 0.62, r * 0.52);
    k.add(parent, k.G.sph, white, s * sx + r * 0.18, y + r * 0.3, z + r * 0.95, r * 0.14);
  }
}
const ease = (cur, target, dt, k = 12) => cur + (target - cur) * Math.min(1, dt * k);

// ---- big golems (sand / ice / magma) share one body plan
function buildGolem(THREE, mat, o) {
  const k = kitM(THREE), { M, add, pivot, inner } = k, G0 = k.G;
  const shape = o.shape === 'ico' ? G0.ico : G0.dod;
  const rock = M(o.rock, { flatShading: true, roughness: o.rough ?? 0.85, metalness: o.metal ?? 0 });
  const rock2 = M(o.rock2, { flatShading: true, roughness: o.rough ?? 0.85, metalness: o.metal ?? 0 });
  // (shiny golems like the ice one use the instance's shiny material)
  const glow = M(o.glow, { emissive: o.glow, emissiveIntensity: 1, roughness: 0.4 });
  const body = pivot(inner, 0, 0, 0); body.scale.setScalar(o.s);
  const legs = [], arms = [];
  for (const s of [-1, 1]) {
    const p = pivot(body, s * 0.45, 1.1, 0);
    add(p, shape, rock, 0, -0.45, 0, 0.36, 0.55, 0.36);
    add(p, shape, rock2, 0, -0.92, 0.1, 0.42, 0.2, 0.52);
    legs.push(p);
  }
  add(body, shape, rock2, 0, 1.3, 0, 0.7, 0.38, 0.52);
  const torso = pivot(body, 0, 1.55, 0);
  add(torso, shape, rock, 0, 0.5, 0, 0.95, 0.75, 0.7);
  add(torso, G0.oct, glow, 0, 0.55, 0.62, 0.2, 0.26, 0.12);
  const head = pivot(torso, 0, 1.4, 0.05);
  add(head, shape, rock2, 0, 0, 0, 0.4, 0.36, 0.38);
  for (const s of [-1, 1]) add(head, G0.sph, glow, s * 0.14, 0.04, 0.31, 0.075, 0.06, 0.05);
  add(head, G0.box, rock, 0, 0.13, 0.3, 0.42, 0.07, 0.08);          // a grumpy brow
  for (const s of [-1, 1]) {
    add(torso, shape, rock2, s * 1.0, 0.95, 0, 0.44, 0.4, 0.44);
    const p = pivot(torso, s * 1.05, 0.82, 0);
    add(p, shape, rock, 0, -0.42, 0, 0.3, 0.45, 0.3);
    add(p, shape, rock2, 0, -0.95, 0, 0.32, 0.42, 0.32);
    add(p, shape, rock, 0, -1.45, 0.05, 0.44, 0.4, 0.44);
    arms.push(p);
  }
  const parts = { legs, arms, torso, head, body };
  if (o.extra) o.extra({ ...k, torso, head, body, rock, rock2, glow, mat: k.M, parts });
  return finishM(k, parts);
}
function animGolem(m, dt) {
  const p = m.parts, ph = Math.sin(m.t * 4.2), sw = ph * 0.45 * m.move;
  p.legs[0].rotation.x = sw; p.legs[1].rotation.x = -sw;
  let a0 = -sw * 0.7, a1 = sw * 0.7, lean = 0;
  if (m.wind > 0) { a0 = a1 = -2.8 * Math.min(1, m.windP * 1.4); lean = -0.18 * m.windP; }
  else if (m.strike > 0) { a0 = a1 = -1.05; lean = 0.3; }
  p.arms[0].rotation.x = ease(p.arms[0].rotation.x, a0, dt, 14);
  p.arms[1].rotation.x = ease(p.arms[1].rotation.x, a1, dt, 14);
  p.torso.rotation.x = ease(p.torso.rotation.x, lean, dt, 12);
  p.torso.rotation.z = Math.sin(m.t * 4.2) * 0.05 * m.move;
  p.head.rotation.y = Math.sin(m.t * 0.8) * 0.35 * (1 - m.move);
  m.inner.position.y = Math.abs(ph) * 0.07 * m.move;
}

// ---- humanoid (mummy / obsidian knight)
function animHumanoid(m, dt, o = {}) {
  const p = m.parts, f = o.f ?? 7, sw = Math.sin(m.t * f) * (o.leg ?? 0.6) * m.move;
  p.legL.rotation.x = sw; p.legR.rotation.x = -sw;
  const base = o.armBase ?? 0;
  let r = base - sw * 0.6, l = (o.armBaseL ?? base) + sw * 0.6;
  if (m.wind > 0) { r = -2.7 * Math.min(1, m.windP * 1.5); if (o.both) l = r; }
  else if (m.strike > 0) { r = -0.7; if (o.both) l = r; }
  p.armR.rotation.x = ease(p.armR.rotation.x, r, dt, 14);
  p.armL.rotation.x = ease(p.armL.rotation.x, l, dt, 14);
  p.body.rotation.z = Math.sin(m.t * f * 0.5) * (o.sway ?? 0.04) * (0.4 + m.move);
  p.body.rotation.x = ease(p.body.rotation.x, m.strike > 0 ? 0.18 : m.wind > 0 ? -0.08 : 0, dt, 10);
  m.inner.position.y = Math.abs(Math.sin(m.t * f)) * 0.05 * m.move;
}

const MON = {};

// ===== DESERT =====
MON.scorpion = {
  name: 'Scorpion', rare: false,
  hp: 90, dmg: 12, speed: 2.6, reach: 1.0, r: 0.6, h: 0.9,
  cd: 1.2, wind: 0.45, knock: 5, xp: 50, coins: [8, 14], color: '#d8a04a',
  drops: { rolls: 1, table: [['none', 30], ['scarab', 30], ['bandage', 18], ['pot', 14], ['sunstone', 6], ['gem', 2]] },
  build(THREE, mat) {
    const k = kitM(THREE), { M, add, pivot, inner, G: G0 } = k;
    const shell = M('#e0a24a'), dark = M('#a5652a');
    const body = pivot(inner, 0, 0, 0);
    add(body, G0.sph, shell, 0, 0.4, -0.12, 0.42, 0.25, 0.55);
    for (let i = 0; i < 3; i++) add(body, G0.sph, dark, 0, 0.52, -0.42 + i * 0.25, 0.32 - i * 0.02, 0.1, 0.12);
    add(body, G0.sph, shell, 0, 0.4, 0.36, 0.33, 0.22, 0.28);
    cuteEyes(k, body, 0.12, 0.58, 0.46, 0.1);
    // legs: two alternating tripods (like real bugs walk), each one moving part
    const legGeo = geo('m-sleg', () => { const c = new THREE.CylinderGeometry(0.045, 0.03, 0.56, 5); c.translate(0, -0.28, 0); return c; });
    const legs = [pivot(body, 0, 0.36, 0), pivot(body, 0, 0.36, 0)];
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      const tri = legs[(i + (s > 0 ? 1 : 0)) % 2];
      const l = add(tri, legGeo, dark, s * 0.3, 0, 0.12 - i * 0.24); l.rotation.set(0, s * (i - 1) * 0.35, s * 0.95);
    }
    const claws = [];
    for (const s of [-1, 1]) {
      const p = pivot(body, s * 0.26, 0.38, 0.5); p.rotation.y = s * 0.35;
      const arm = add(p, G0.cap, dark, 0, 0, 0.18, 0.06, 0.1, 0.06); arm.rotation.x = Math.PI / 2;
      add(p, G0.sph, shell, 0, 0, 0.45, 0.15, 0.12, 0.2);
      add(p, G0.cone, dark, -0.05 * s, 0, 0.68, 0.05, 0.2, 0.05).rotation.set(Math.PI / 2, 0, 0);
      const j1 = pivot(p, 0.05 * s, 0, 0.58);
      add(j1, G0.cone, dark, 0, 0, 0.1, 0.06, 0.24, 0.06).rotation.x = Math.PI / 2;
      claws.push({ p, j1, s });
    }
    const tail = []; let parent = body;
    for (let i = 0; i < 3; i++) {
      const seg = pivot(parent, 0, i ? 0 : 0.44, i ? -0.3 : -0.6);
      seg.rotation.x = 0.8;
      add(seg, G0.sph, i % 2 ? dark : shell, 0, 0, -0.12, 0.16 - i * 0.02, 0.16 - i * 0.02, 0.2 - i * 0.02);
      tail.push(seg); parent = seg;
    }
    add(parent, G0.sph, M('#7a3fb0'), 0, 0, -0.32, 0.11);
    add(parent, G0.cone, dark, 0, -0.02, -0.47, 0.05, 0.22, 0.05).rotation.x = -Math.PI / 2;
    return finishM(k, { legs, claws, tail, body });
  },
  anim(m, dt) {
    const p = m.parts, f = m.t * 16;
    p.legs.forEach((l, i) => { const w = Math.sin(f + i * Math.PI); l.rotation.y = w * 0.16 * m.move; l.position.y = 0.36 + Math.max(0, w) * 0.04 * m.move; });
    // tail: curled over the back; pulls back on wind-up, stabs forward over the head on strike
    let t0 = 0.8, tn = 0.8 + Math.sin(m.t * 3) * 0.06;
    if (m.wind > 0) { t0 = 0.8 - 0.4 * m.windP; tn = 0.8 + 0.15 * m.windP; }
    else if (m.strike > 0) { t0 = 1.6; tn = 0.5; }
    p.tail.forEach((s, i) => { s.rotation.x = ease(s.rotation.x, i ? tn : t0, dt, 18); });
    const snap = m.wind > 0 ? 0.6 : 0.15 + Math.max(0, Math.sin(m.t * 5)) * 0.25;
    p.claws.forEach(c => { c.j1.rotation.y = c.s * snap; c.p.rotation.x = m.strike > 0 ? -0.3 : 0; });
    m.inner.position.y = Math.abs(Math.sin(f)) * 0.02 * m.move;
  },
};

MON.mummy = {
  name: 'Mummy', rare: false,
  hp: 150, dmg: 18, speed: 2.0, reach: 1.1, r: 0.45, h: 1.85,
  cd: 1.4, wind: 0.55, knock: 5, xp: 80, coins: [12, 20], color: '#e8dcc0',
  drops: { rolls: 2, table: [['none', 30], ['bandage', 38], ['scarab', 14], ['pot', 10], ['sunstone', 6], ['goldmask', 2]] },
  build(THREE, mat) {
    const k = kitM(THREE), { M, add, pivot, inner, G: G0 } = k;
    const wrap = M('#ece2c8'), wrap2 = M('#cdbf9d'), eye = M('#ffd23a', { emissive: '#ffb000', emissiveIntensity: 1.6 });
    const body = pivot(inner, 0, 0.82, 0);
    const legL = pivot(inner, -0.13, 0.82, 0), legR = pivot(inner, 0.13, 0.82, 0);
    for (const l of [legL, legR]) { add(l, G0.cap, wrap, 0, -0.42, 0, 0.1, 0.2, 0.1); add(l, G0.cyl, wrap2, 0, -0.3, 0, 0.115, 0.05, 0.115); }
    add(body, G0.cap, wrap, 0, 0.35, 0, 0.24, 0.18, 0.18);
    for (let i = 0; i < 4; i++) { const b = add(body, G0.cyl, wrap2, 0, 0.12 + i * 0.16, 0, 0.255, 0.045, 0.195); b.rotation.z = (i % 2 ? 0.12 : -0.1); }
    const head = pivot(body, 0, 0.82, 0);
    add(head, G0.sph, wrap, 0, 0, 0, 0.21, 0.23, 0.21);
    for (let i = 0; i < 3; i++) { const b = add(head, G0.cyl, wrap2, 0, -0.1 + i * 0.1, 0, 0.215, 0.035, 0.215); b.rotation.z = (i - 1) * 0.15; }
    for (const s of [-1, 1]) add(head, G0.sph, eye, s * 0.075, 0.02, 0.18, 0.05, 0.045, 0.03);
    const armL = pivot(body, -0.31, 0.58, 0), armR = pivot(body, 0.31, 0.58, 0);
    for (const a of [armL, armR]) { add(a, G0.cap, wrap, 0, -0.3, 0, 0.075, 0.14, 0.075); add(a, G0.cyl, wrap2, 0, -0.18, 0, 0.085, 0.04, 0.085); add(a, G0.sph, wrap, 0, -0.56, 0, 0.09); }
    const strip = add(armR, G0.box, wrap2, 0.05, -0.4, -0.05, 0.06, 0.4, 0.015); strip.rotation.z = 0.2;
    armL.rotation.x = armR.rotation.x = -1.45;
    return finishM(k, { legL, legR, armL, armR, body, head });
  },
  anim(m, dt) {
    animHumanoid(m, dt, { f: 5.5, leg: 0.45, armBase: -1.45, both: true, sway: 0.08 });
    m.parts.head.rotation.z = Math.sin(m.t * 2.2) * 0.12;
  },
};

MON.sandGolem = {
  name: 'Sand Golem', rare: true,
  hp: 600, dmg: 35, speed: 1.4, reach: 1.8, r: 1.1, h: 3.4,
  cd: 2.2, wind: 0.85, knock: 3, xp: 350, coins: [60, 90], color: '#c99a5b',
  drops: { rolls: 4, table: [['scarab', 22], ['sunstone', 24], ['bandage', 12], ['bigpot', 16], ['gem', 14], ['goldmask', 8], ['crown', 4]] },
  build(THREE, mat) {
    return buildGolem(THREE, mat, { s: 1.0, rock: '#cf9f5e', rock2: '#b3824a', glow: '#3fd0ff', extra: c => {
      const cm = c.M('#5d9e4c');                     // a little cactus growing on its shoulder
      c.add(c.torso, c.G.cap, cm, 0.95, 1.55, -0.05, 0.1, 0.16, 0.1);
      c.add(c.torso, c.G.cap, cm, 1.07, 1.5, -0.05, 0.06, 0.06, 0.06).rotation.z = Math.PI / 2;
      c.add(c.head, c.G.cone4, c.M('#ffcc33'), 0, 0.38, 0, 0.22, 0.25, 0.22);
    } });
  },
  anim: animGolem,
};

// ===== SNOW =====
MON.snowWolf = {
  name: 'Snow Wolf', rare: false,
  hp: 200, dmg: 20, speed: 3.2, reach: 1.1, r: 0.6, h: 1.15,
  cd: 1.1, wind: 0.4, knock: 5, xp: 120, coins: [18, 28], color: '#e6eef8',
  drops: { rolls: 1, table: [['none', 30], ['snowfur', 36], ['icicle', 16], ['pot', 12], ['frostgem', 5], ['bigpot', 1]] },
  build(THREE, mat) {
    const k = kitM(THREE), { M, add, pivot, inner, G: G0 } = k;
    const fur = M('#eef3fa'), fur2 = M('#b6c6da'), eye = M('#6ad8ff', { emissive: '#2ab0ff', emissiveIntensity: 1 });
    const body = pivot(inner, 0, 0.72, 0);
    const torso = add(body, G0.cap, fur, 0, 0, -0.05, 0.27, 0.22, 0.27); torso.rotation.x = Math.PI / 2;
    add(body, G0.sph, fur2, 0, 0.1, -0.05, 0.2, 0.2, 0.42);
    add(body, G0.sph, fur, 0, 0.02, 0.33, 0.3, 0.3, 0.27);
    const head = pivot(body, 0, 0.26, 0.55);
    add(head, G0.sph, fur, 0, 0, 0, 0.22, 0.2, 0.22);
    const snout = add(head, G0.cone, fur2, 0, -0.05, 0.25, 0.1, 0.24, 0.1); snout.rotation.x = Math.PI / 2;
    add(head, G0.sph, M('#222831'), 0, -0.04, 0.37, 0.045);
    for (const s of [-1, 1]) { add(head, G0.cone4, fur2, s * 0.12, 0.22, -0.02, 0.07, 0.18, 0.05).rotation.z = -s * 0.25; add(head, G0.sph, eye, s * 0.09, 0.05, 0.18, 0.045, 0.04, 0.03); }
    const legs = [];
    for (const [x, z] of [[-0.15, 0.3], [0.15, 0.3], [-0.15, -0.32], [0.15, -0.32]]) {
      const p = pivot(body, x, -0.08, z);
      add(p, G0.cap, z > 0 ? fur : fur2, 0, -0.3, 0, 0.075, 0.18, 0.075);
      add(p, G0.sph, fur, 0, -0.58, 0.04, 0.09, 0.06, 0.11);
      legs.push(p);
    }
    const tail = pivot(body, 0, 0.1, -0.52);
    const tl = add(tail, G0.cap, fur2, 0, 0.0, -0.2, 0.09, 0.15, 0.09); tl.rotation.x = -1.0;
    add(tail, G0.sph, fur, 0, 0.16, -0.38, 0.09);
    return finishM(k, { legs, head, tail, body });
  },
  anim(m, dt) {
    const p = m.parts, f = m.t * 12, a = Math.sin(f) * 0.7 * m.move;
    p.legs[0].rotation.x = a; p.legs[1].rotation.x = a * 0.8; p.legs[2].rotation.x = -a; p.legs[3].rotation.x = -a * 0.8;
    p.tail.rotation.y = Math.sin(m.t * 7) * 0.5; p.tail.rotation.x = 0.2 * m.move;
    let lunge = 0, crouch = 0, hx = Math.sin(m.t * 2) * 0.05;
    if (m.wind > 0) { crouch = 0.12 * m.windP; lunge = -0.15 * m.windP; hx = -0.35 * m.windP; }
    else if (m.strike > 0) { lunge = 0.5; hx = 0.35; }
    m.inner.position.z = ease(m.inner.position.z, lunge, dt, 18);
    p.body.position.y = ease(p.body.position.y, 0.72 - crouch, dt, 14) + Math.abs(Math.sin(f)) * 0.06 * m.move;
    p.head.rotation.x = ease(p.head.rotation.x, hx, dt, 14);
  },
};

MON.snowman = {
  name: 'Grumpy Snowman', rare: false,
  hp: 320, dmg: 28, speed: 2.0, reach: 1.1, r: 0.6, h: 1.95,
  cd: 1.5, wind: 0.6, knock: 6, xp: 180, coins: [26, 40], color: '#ffffff',
  drops: { rolls: 2, table: [['none', 30], ['icicle', 38], ['snowfur', 12], ['pot', 12], ['frostgem', 6], ['frostcrown', 2]] },
  build(THREE, mat) {
    const k = kitM(THREE), { M, add, pivot, inner, G: G0 } = k;
    const snow = M('#f7fbff', { roughness: 0.55 }), scarf = M('#e8453c'), hat = M('#26303d', { roughness: 0.5 }), stick = M('#6b4226');
    const coal = M('#1b1b20'), carrot = M('#ff8a1e');
    const body = pivot(inner, 0, 0, 0);
    add(body, G0.sph, snow, 0, 0.5, 0, 0.56, 0.52, 0.56);
    const mid = pivot(body, 0, 1.18, 0);
    add(mid, G0.sph, snow, 0, 0, 0, 0.41);
    for (let i = 0; i < 3; i++) add(mid, G0.sph, coal, 0, 0.18 - i * 0.17, 0.39 - Math.abs(i - 1) * 0.03, 0.045);
    const head = pivot(mid, 0, 0.56, 0);
    add(head, G0.sph, snow, 0, 0, 0, 0.3);
    for (const s of [-1, 1]) {
      add(head, G0.sph, coal, s * 0.1, 0.06, 0.27, 0.045);
      const brow = add(head, G0.box, coal, s * 0.1, 0.15, 0.26, 0.13, 0.03, 0.03); brow.rotation.z = s * 0.35;
    }
    for (let i = 0; i < 5; i++) add(head, G0.sph, coal, (i - 2) * 0.055, -0.1 + Math.abs(i - 2) * 0.02, 0.27, 0.025);
    add(head, G0.cone, carrot, 0, 0, 0.42, 0.05, 0.28, 0.05).rotation.x = Math.PI / 2;
    const hatG = pivot(head, 0, 0.24, 0); hatG.rotation.z = -0.15;
    add(hatG, G0.cyl, hat, 0, 0.02, 0, 0.3, 0.04, 0.3);
    add(hatG, G0.cyl, hat, 0, 0.2, 0, 0.19, 0.34, 0.19);
    add(hatG, G0.cyl, scarf, 0, 0.08, 0, 0.195, 0.06, 0.195);
    add(mid, G0.cyl, scarf, 0, 0.3, 0, 0.3, 0.1, 0.3);
    add(mid, G0.box, scarf, 0.12, 0.08, 0.27, 0.11, 0.32, 0.05).rotation.z = 0.15;
    const arms = [];
    for (const s of [-1, 1]) {
      const p = pivot(mid, s * 0.36, 0.08, 0); p.rotation.z = s * -0.5;
      const a = add(p, G0.cyl, stick, s * 0.3, 0, 0, 0.03, 0.62, 0.03); a.rotation.z = Math.PI / 2;
      add(p, G0.cyl, stick, s * 0.58, 0.07, 0, 0.02, 0.18, 0.02).rotation.z = -s * 0.6;
      add(p, G0.cyl, stick, s * 0.58, -0.06, 0.02, 0.02, 0.16, 0.02).rotation.z = s * 0.7;
      arms.push(p);
    }
    return finishM(k, { body, mid, head, hat: hatG, arms });
  },
  anim(m, dt) {
    const p = m.parts, hop = Math.abs(Math.sin(m.t * 6)) * 0.14 * m.move;
    m.inner.position.y = hop;
    const sq = 1 - hop * 0.6;
    p.body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
    let az = -0.5, lean = 0;
    if (m.wind > 0) { az = -0.5 + 1.6 * m.windP; lean = -0.2 * m.windP; }
    else if (m.strike > 0) { az = -0.9; lean = 0.35; }
    p.arms[0].rotation.z = ease(p.arms[0].rotation.z, az, dt, 14);
    p.arms[1].rotation.z = ease(p.arms[1].rotation.z, -az, dt, 14);
    p.arms[0].rotation.y = p.arms[1].rotation.y = m.strike > 0 ? 0.6 : 0;
    p.mid.rotation.x = ease(p.mid.rotation.x, lean, dt, 12);
    p.head.rotation.y = Math.sin(m.t * 1.3) * 0.25;
    p.hat.rotation.z = -0.15 + Math.sin(m.t * 6) * 0.06 * m.move;
  },
};

MON.iceGolem = {
  name: 'Ice Golem', rare: true,
  hp: 1200, dmg: 50, speed: 1.4, reach: 1.9, r: 1.2, h: 3.6,
  cd: 2.2, wind: 0.85, knock: 3, xp: 800, coins: [130, 180], color: '#9fe3ff',
  drops: { rolls: 4, table: [['frostgem', 26], ['icicle', 14], ['snowfur', 14], ['bigpot', 18], ['gem', 11], ['frostcrown', 9], ['crown', 4]] },
  build(THREE, mat) {
    return buildGolem(THREE, mat, { s: 1.06, shape: 'ico', rock: '#a6e4fb', rock2: '#d6f4ff', glow: '#3ff0ff', rough: 0.2, metal: 0.1, extra: c => {
      const sp = c.M('#e6fbff', { flatShading: true, roughness: 0.15, emissive: '#7fdcff', emissiveIntensity: 0.3 });
      for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
        const x = s * (0.8 + i * 0.12), cc = c.add(c.torso, c.G.cone6, sp, x, 1.3 + i * 0.12, -0.25 - i * 0.12, 0.13, 0.7 - i * 0.12, 0.13);
        cc.rotation.z = -s * (0.4 + i * 0.25); cc.rotation.x = -0.4;
      }
      for (let i = 0; i < 3; i++) c.add(c.head, c.G.cone6, sp, (i - 1) * 0.18, 0.4, -0.05, 0.07, 0.32 - Math.abs(i - 1) * 0.1, 0.07).rotation.z = (1 - i) * 0.4;
      const snowM = c.M('#ffffff', { roughness: 0.7 });
      for (const s of [-1, 1]) c.add(c.torso, c.G.sph, snowM, s * 1.0, 1.25, 0, 0.36, 0.12, 0.36);
    } });
  },
  anim: animGolem,
};

// ===== VOLCANO =====
MON.emberImp = {
  name: 'Ember Imp', rare: false,
  hp: 380, dmg: 30, speed: 3.0, reach: 1.0, r: 0.45, h: 1.35,
  cd: 1.0, wind: 0.4, knock: 5, xp: 250, coins: [32, 48], color: '#ff7a2b',
  drops: { rolls: 1, table: [['none', 30], ['ember', 38], ['obsidian', 12], ['pot', 14], ['dragonscale', 4], ['bigpot', 2]] },
  build(THREE, mat) {
    const k = kitM(THREE), { M, add, pivot, inner, G: G0 } = k;
    const skin = M('#ff6a2b'), belly = M('#ffb85a'), wingM = M('#9a2a24');
    const fire = M('#ffd24a', { emissive: '#ff8a00', emissiveIntensity: 1 });
    const body = pivot(inner, 0, 0.18, 0);
    add(body, G0.sph, skin, 0, 0.6, 0, 0.3, 0.33, 0.27);
    add(body, G0.sph, belly, 0, 0.55, 0.12, 0.2, 0.22, 0.16);
    const head = pivot(body, 0, 1.0, 0.02);
    add(head, G0.sph, skin, 0, 0, 0, 0.26, 0.24, 0.24);
    cuteEyes(k, head, 0.1, 0.03, 0.17, 0.085);
    add(head, G0.box, M('#5a1410'), 0, -0.11, 0.22, 0.12, 0.025, 0.02);
    for (const s of [-1, 1]) add(head, G0.cone, M('#3a2020'), s * 0.15, 0.22, 0, 0.05, 0.2, 0.05).rotation.z = -s * 0.4;
    const flame = pivot(head, 0, 0.22, -0.04);
    add(flame, G0.cone, fire, 0, 0.12, 0, 0.12, 0.3, 0.12);
    add(flame, G0.cone, fire, 0.07, 0.07, -0.04, 0.07, 0.18, 0.07).rotation.z = -0.4;
    const legs = [];
    for (const s of [-1, 1]) { const p = pivot(body, s * 0.13, 0.32, 0); add(p, G0.cap, skin, 0, -0.16, 0, 0.07, 0.08, 0.07); add(p, G0.sph, skin, 0, -0.32, 0.04, 0.08, 0.05, 0.11); legs.push(p); }
    const armL = pivot(body, -0.3, 0.75, 0), armR = pivot(body, 0.3, 0.75, 0);
    for (const a of [armL, armR]) { add(a, G0.cap, skin, 0, -0.17, 0, 0.055, 0.1, 0.055); add(a, G0.sph, skin, 0, -0.33, 0, 0.07); }
    const wingGeo = geo('m-wing', () => {
      const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(0.55, 0.35); sh.lineTo(0.5, 0.05); sh.lineTo(0.38, 0.12); sh.lineTo(0.3, -0.12); sh.lineTo(0.15, -0.02); sh.closePath();
      return new THREE.ExtrudeGeometry(sh, { depth: 0.02, bevelEnabled: false });   // closed, so both sides show
    });
    const wings = [];
    for (const s of [-1, 1]) { const p = pivot(body, s * 0.1, 0.78, -0.2); const w = add(p, wingGeo, wingM, 0, 0, 0, s, 1, 1); w.rotation.y = 0; wings.push(p); }
    const tail = pivot(body, 0, 0.42, -0.22);
    add(tail, G0.cyl, skin, 0, -0.05, -0.2, 0.03, 0.42, 0.03).rotation.x = -1.2;
    add(tail, G0.cone4, M('#3a2020'), 0, 0.05, -0.4, 0.07, 0.14, 0.03).rotation.x = -1.2;
    return finishM(k, { body, head, legs, legL: legs[0], legR: legs[1], armL, armR, wings, flame, tail });
  },
  anim(m, dt) {
    const p = m.parts;
    p.wings[0].rotation.y = -0.4 + Math.sin(m.t * 18) * 0.6; p.wings[1].rotation.y = 0.4 - Math.sin(m.t * 18) * 0.6;
    p.body.position.y = 0.18 + Math.sin(m.t * 4) * 0.06;
    const sw = Math.sin(m.t * 11) * 0.6 * m.move;
    p.legL.rotation.x = sw; p.legR.rotation.x = -sw;
    let ar = -sw * 0.5, al = sw * 0.5, lunge = 0, lean = 0.12 * m.move;
    if (m.wind > 0) { ar = al = 0.8 * m.windP; lunge = -0.2 * m.windP; lean = -0.25 * m.windP; }
    else if (m.strike > 0) { ar = al = -1.5; lunge = 0.45; lean = 0.4; }
    p.armR.rotation.x = ease(p.armR.rotation.x, ar, dt, 16); p.armL.rotation.x = ease(p.armL.rotation.x, al, dt, 16);
    m.inner.position.z = ease(m.inner.position.z, lunge, dt, 16);
    p.body.rotation.x = ease(p.body.rotation.x, lean, dt, 12);
    p.flame.scale.set(1, 1 + Math.sin(m.t * 15) * 0.2, 1);
    p.tail.rotation.y = Math.sin(m.t * 5) * 0.4;
  },
};

MON.obsidianKnight = {
  name: 'Obsidian Knight', rare: false,
  hp: 600, dmg: 40, speed: 2.3, reach: 1.3, r: 0.5, h: 2.05,
  cd: 1.4, wind: 0.55, knock: 4, xp: 380, coins: [48, 70], color: '#6a5a8a',
  drops: { rolls: 2, table: [['none', 28], ['obsidian', 34], ['ember', 18], ['pot', 8], ['bigpot', 6], ['dragonscale', 5], ['fireheart', 1]] },
  build(THREE, mat) {
    const k = kitM(THREE), { M, add, pivot, inner, G: G0 } = k;
    const armor = M('#2e2a3c', { roughness: 0.3, metalness: 0.5 }), armor2 = M('#45405a', { roughness: 0.35, metalness: 0.5 });
    const glow = M('#ff9a3a', { emissive: '#ff6000', emissiveIntensity: 1.6 }), cape = M('#8a2323');
    const body = pivot(inner, 0, 0.95, 0);
    const legL = pivot(inner, -0.15, 0.95, 0), legR = pivot(inner, 0.15, 0.95, 0);
    for (const l of [legL, legR]) { add(l, G0.box, armor, 0, -0.45, 0, 0.2, 0.8, 0.22); add(l, G0.box, armor2, 0, -0.9, 0.05, 0.23, 0.12, 0.32); add(l, G0.sph, armor2, 0, -0.45, 0.1, 0.1); }
    add(body, G0.box, armor, 0, 0.35, 0, 0.56, 0.62, 0.34);
    add(body, G0.box, armor2, 0, 0.42, 0.17, 0.42, 0.36, 0.04);
    add(body, G0.box, glow, 0, 0.42, 0.195, 0.05, 0.24, 0.015);
    add(body, G0.box, armor2, 0, 0.02, 0, 0.6, 0.12, 0.38);
    const capeM = add(body, G0.box, cape, 0, 0.05, -0.2, 0.5, 0.9, 0.03); capeM.rotation.x = 0.12;
    const head = pivot(body, 0, 0.86, 0);
    add(head, G0.box, armor, 0, 0, 0, 0.32, 0.34, 0.34);
    add(head, G0.box, glow, 0, 0.02, 0.172, 0.24, 0.05, 0.01);
    add(head, G0.cone4, armor2, 0, 0.27, 0, 0.18, 0.2, 0.18).rotation.y = Math.PI / 4;
    for (const s of [-1, 1]) { const hn = add(head, G0.cone, armor2, s * 0.2, 0.18, 0, 0.05, 0.3, 0.05); hn.rotation.z = -s * 0.7; }
    const armL = pivot(body, -0.36, 0.58, 0), armR = pivot(body, 0.36, 0.58, 0);
    for (const [a, s] of [[armL, -1], [armR, 1]]) { add(a, G0.sph, armor2, 0, 0, 0, 0.16, 0.14, 0.16); add(a, G0.box, armor, 0, -0.32, 0, 0.14, 0.55, 0.14); add(a, G0.box, armor2, 0, -0.6, 0, 0.16, 0.12, 0.16); }
    const sword = pivot(armR, 0, -0.62, 0.05); sword.rotation.x = Math.PI / 2;
    add(sword, G0.box, armor2, 0, 0.0, 0, 0.3, 0.06, 0.08);
    add(sword, G0.box, glow, 0, 0.5, 0, 0.09, 0.9, 0.035);
    add(sword, G0.cone4, glow, 0, 1.02, 0, 0.065, 0.16, 0.025);
    const shield = add(armL, G0.cyl8, armor2, -0.1, -0.35, 0.1, 0.32, 0.06, 0.32); shield.rotation.z = Math.PI / 2;
    add(armL, G0.oct, glow, -0.14, -0.35, 0.1, 0.03, 0.12, 0.12);
    return finishM(k, { legL, legR, armL, armR, body, head });
  },
  anim(m, dt) {
    animHumanoid(m, dt, { f: 6.5, leg: 0.55, armBase: -0.15, armBaseL: -0.6, sway: 0.03 });
    m.parts.head.rotation.y = Math.sin(m.t * 0.9) * 0.25 * (1 - m.move);
  },
};

MON.magmaTitan = {
  name: 'Magma Titan', rare: true,
  hp: 2200, dmg: 70, speed: 1.5, reach: 2.0, r: 1.3, h: 4.0,
  cd: 2.3, wind: 0.9, knock: 3, xp: 1600, coins: [240, 320], color: '#ff5a1a',
  drops: { rolls: 4, table: [['ember', 16], ['obsidian', 20], ['dragonscale', 22], ['bigpot', 20], ['fireheart', 8], ['goldmask', 6], ['crown', 4]] },
  build(THREE, mat) {
    return buildGolem(THREE, mat, { s: 1.18, rock: '#3b3030', rock2: '#2a2222', glow: '#ff7a1a', extra: c => {
      const lava = c.M('#ffb347', { emissive: '#ff5a00', emissiveIntensity: 1 });
      // glowing seams peeking out between the rocks
      for (const [x, y, z, s] of [[0, 0.5, 0.55, 0.42], [0.55, 0.3, 0.3, 0.22], [-0.5, 0.75, 0.35, 0.2], [0, 0.95, -0.5, 0.3]]) c.add(c.torso, c.G.sph, lava, x, y, z, s, s * 0.35, s * 0.5);
      const crown = c.pivot(c.head, 0, 0.2, 0); c.parts.crown = crown;
      for (let i = 0; i < 5; i++) {   // a crown of fire
        const a = (i / 5) * Math.PI * 2;
        c.add(crown, c.G.cone, lava, Math.cos(a) * 0.22, 0.16, Math.sin(a) * 0.2, 0.08, 0.32 + (i % 2) * 0.12, 0.08);
      }
      for (const s of [-1, 1]) c.add(c.torso, c.G.cone5, c.rock2, s * 1.0, 1.4, 0, 0.16, 0.5, 0.16).rotation.z = -s * 0.3;
    } });
  },
  anim(m, dt) {
    animGolem(m, dt);
    const k = 1 + 0.25 * Math.sin(m.t * 5);
    m.parts.crown.scale.y = k;
  },
};

export const MAP_MONSTERS = MON;

// ---------------------------------------------------------------------------------------
//  LOOT  (custom ~0.3 m models; core may also use its own gem model)
// ---------------------------------------------------------------------------------------
const L = (THREE, parts) => { const o = new THREE.Group(); for (const p of parts) o.add(p); return o; };
const P = (THREE, gm, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) => { const o = m.isPaint ? new THREE.Mesh(paintGeo(gm, m), m.mat) : new THREE.Mesh(gm, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.rotation.set(rx, ry, rz); return o; };
export const MAP_LOOT = [
  { id: 'bandage', name: 'Old Bandage', value: 25, color: '#efe4c6', rare: 0, map: 'desert',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => { const g = G(T); return L(T, [P(T, g.cyl, mat('#efe4c6'), 0, 0, 0, 0.11, 0.16, 0.11, 0, 0, Math.PI / 2), P(T, g.box, mat('#d8cba6'), 0.08, -0.08, 0.06, 0.1, 0.02, 0.16)]); } },
  { id: 'scarab', name: 'Gold Scarab', value: 60, color: '#ffcc33', rare: 1, map: 'desert',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => { const g = G(T), gd = mat('#ffcc33', { metalness: 0.5, roughness: 0.35 }); return L(T, [P(T, g.sph, gd, 0, 0, 0, 0.11, 0.07, 0.14), P(T, g.sph, gd, 0, 0, 0.13, 0.06, 0.045, 0.05), P(T, g.box, mat('#3a7fd1', { metalness: 0.4, roughness: 0.3 }), 0, 0.06, -0.01, 0.01, 0.02, 0.2)]); } },
  { id: 'sunstone', name: 'Sun Stone', value: 150, color: '#ff9f2e', rare: 2, map: 'desert',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => L(T, [P(T, G(T).ico, mat('#ffb347', { flatShading: true, emissive: '#ff7a00', emissiveIntensity: 0.9, roughness: 0.3 }), 0, 0, 0, 0.13)]) },
  { id: 'goldmask', name: 'Pharaoh Mask', value: 400, color: '#ffd84a', rare: 3, map: 'desert',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => { const g = G(T), gd = mat('#ffcc33', { metalness: 0.5, roughness: 0.35 }), bl = mat('#2f6fd1', { metalness: 0.4, roughness: 0.3 });
      return L(T, [P(T, g.sph, gd, 0, 0, 0, 0.13, 0.16, 0.08), P(T, g.box, bl, 0, 0.06, 0.05, 0.2, 0.03, 0.06), P(T, g.box, bl, 0, -0.03, 0.05, 0.22, 0.03, 0.06), P(T, g.sph, mat('#16161c'), -0.045, 0.02, 0.075, 0.02), P(T, g.sph, mat('#16161c'), 0.045, 0.02, 0.075, 0.02), P(T, g.box, gd, 0, -0.2, 0, 0.04, 0.1, 0.04)]); } },
  { id: 'icicle', name: 'Magic Icicle', value: 60, color: '#bff0ff', rare: 0, map: 'snow',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => L(T, [P(T, G(T).cone6, mat('#bff0ff', { flatShading: true, roughness: 0.15, emissive: '#5fd0ff', emissiveIntensity: 0.4 }), 0, 0, 0, 0.06, 0.32, 0.06, Math.PI, 0, 0)]) },
  { id: 'snowfur', name: 'Snow Wolf Fur', value: 120, color: '#f2f6fb', rare: 1, map: 'snow',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => { const g = G(T), w = mat('#f2f6fb'), b = mat('#b6c6da'); return L(T, [P(T, g.sph, w, 0, 0, 0, 0.14, 0.06, 0.12), P(T, g.sph, b, 0.06, 0.03, 0.03, 0.07, 0.04, 0.06), P(T, g.sph, w, -0.07, 0.03, -0.02, 0.07, 0.04, 0.06)]); } },
  { id: 'frostgem', name: 'Frost Crystal', value: 320, color: '#4fe3ff', rare: 2, map: 'snow',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => L(T, [P(T, G(T).oct, mat('#7fe9ff', { flatShading: true, roughness: 0.15, emissive: '#22c8ff', emissiveIntensity: 0.9 }), 0, 0, 0, 0.1, 0.18, 0.1)]) },
  { id: 'frostcrown', name: 'Frost Crown', value: 900, color: '#9feaff', rare: 3, map: 'snow',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => { const g = G(T), c = mat('#cff6ff', { metalness: 0.6, roughness: 0.2, emissive: '#3fc8ff', emissiveIntensity: 0.4 }); const parts = [P(T, g.cyl, c, 0, 0, 0, 0.14, 0.06, 0.14)];
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; parts.push(P(T, g.cone6, c, Math.cos(a) * 0.12, 0.09, Math.sin(a) * 0.12, 0.03, 0.13, 0.03)); } return L(T, parts); } },
  { id: 'ember', name: 'Ember Stone', value: 120, color: '#ff7a1a', rare: 0, map: 'volcano',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => L(T, [P(T, G(T).dod, mat('#ff8a2a', { flatShading: true, emissive: '#ff4a00', emissiveIntensity: 0.8 }), 0, 0, 0, 0.11)]) },
  { id: 'obsidian', name: 'Obsidian Shard', value: 260, color: '#8a6aff', rare: 1, map: 'volcano',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => L(T, [P(T, G(T).cone5, mat('#2a2238', { flatShading: true, metalness: 0.4, roughness: 0.15, emissive: '#5a3aff', emissiveIntensity: 0.35 }), 0, 0, 0, 0.08, 0.3, 0.06, 0.3, 0, 0.2)]) },
  { id: 'dragonscale', name: 'Dragon Scale', value: 700, color: '#ff3b3b', rare: 2, map: 'volcano',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => { const g = G(T), r = mat('#e8342c', { metalness: 0.5, roughness: 0.3 }); return L(T, [P(T, g.sph, r, 0, 0, 0, 0.14, 0.03, 0.17), P(T, g.box, mat('#ffcc33', { metalness: 0.8, roughness: 0.3 }), 0, 0.025, 0, 0.02, 0.02, 0.26)]); } },
  { id: 'fireheart', name: 'Fire Heart', value: 2000, color: '#ff2a55', rare: 3, map: 'volcano',
    build: (T, _core, mat = (c, e) => paint(T, c, e)) => { const g = G(T), m = mat('#ff3a5a', { emissive: '#ff1030', emissiveIntensity: 0.9, roughness: 0.3 });
      return L(T, [P(T, g.sph, m, -0.065, 0.04, 0, 0.09), P(T, g.sph, m, 0.065, 0.04, 0, 0.09), P(T, g.cone, m, 0, -0.07, 0, 0.13, 0.17, 0.08, Math.PI, 0, 0)]); } },
];
