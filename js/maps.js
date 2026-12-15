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
//  map-building kit (one per map)
// ---------------------------------------------------------------------------------------
function makeKit(api, seed) {
  const { THREE, mat, rand } = api;
  const K = { THREE, mat, rand, api };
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

  K.add = (o, cast = true) => { o.traverse(c => { if (c.isMesh) { c.castShadow = cast; c.receiveShadow = true; } }); K.root.add(o); return o; };
  K.mesh = (g, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); return o; };
  K.tex = (base, specks, opts = {}) => api.smoothTex(THREE, base, specks, { R: rand, ...opts });
  K.tmat = (tex, extra = {}) => new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, ...extra });
  K.worldUV = (g, s) => {
    const p = g.attributes.position, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) / s; uv[i * 2 + 1] = p.getZ(i) / s; }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g;
  };
  // flat round floor pieces (already in world position, uv from world coords so textures line up)
  K.disc = (x, z, r, m, y = 0.02, seg = 56, s = 6) => {
    const g = new THREE.CircleGeometry(r, seg); g.rotateX(-Math.PI / 2); g.translate(x, y, z);
    return K.add(new THREE.Mesh(K.worldUV(g, s), m), false);
  };
  K.ring = (x, z, r1, r2, m, y = 0.03, seg = 64, s = 6) => {
    const g = new THREE.RingGeometry(r1, r2, seg); g.rotateX(-Math.PI / 2); g.translate(x, y, z);
    return K.add(new THREE.Mesh(K.worldUV(g, s), m), false);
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
  // the ground: one polar grid around the map origin. classify(cy, ny) picks a material per triangle.
  K.terrain = (mats, classify, uvS = 12, R = 330, A = 240) => {
    const rs = [0]; let r = 0;
    while (r < R) { r += r < 82 ? 1.25 : r < 140 ? 1.25 + (r - 82) * 0.06 : 4.7 + (r - 140) * 0.08; rs.push(Math.min(r, R)); }
    const nv = rs.length * A, pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
    for (let i = 0; i < rs.length; i++) for (let j = 0; j < A; j++) {
      const a = j / A * Math.PI * 2, x = Math.cos(a) * rs[i], z = Math.sin(a) * rs[i], k = i * A + j;
      pos[k * 3] = x; pos[k * 3 + 1] = K.H(x, z); pos[k * 3 + 2] = z; uv[k * 2] = x / uvS; uv[k * 2 + 1] = z / uvS;
    }
    const base = new THREE.BufferGeometry();
    base.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    base.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const all = [];
    for (let i = 0; i < rs.length - 1; i++) for (let j = 0; j < A; j++) {
      const a = i * A + j, b = (i + 1) * A + j, c = i * A + (j + 1) % A, d = (i + 1) * A + (j + 1) % A;
      all.push(a, c, b, b, c, d);
    }
    base.setIndex(all); base.computeVertexNormals();
    const idx = mats.map(() => []);
    const v = (k, o) => pos[k * 3 + o];
    for (let t = 0; t < all.length; t += 3) {
      const a = all[t], b = all[t + 1], c = all[t + 2];
      const ux = v(b, 0) - v(a, 0), uy = v(b, 1) - v(a, 1), uz = v(b, 2) - v(a, 2);
      const wx = v(c, 0) - v(a, 0), wy = v(c, 1) - v(a, 1), wz = v(c, 2) - v(a, 2);
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const cy = (v(a, 1) + v(b, 1) + v(c, 1)) / 3, cx = (v(a, 0) + v(b, 0) + v(c, 0)) / 3, cz = (v(a, 2) + v(b, 2) + v(c, 2)) / 3;
      idx[classify(cy, ny / nl, cx, cz)].push(a, b, c);
    }
    mats.forEach((m, k) => {
      if (!idx[k].length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', base.attributes.position);
      g.setAttribute('normal', base.attributes.normal);
      g.setAttribute('uv', base.attributes.uv);
      g.setIndex(idx[k]);
      K.add(new THREE.Mesh(g, m), false);
    });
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
  const flameMats = new Map();
  const fm = c => { if (!flameMats.has(c)) flameMats.set(c, new THREE.MeshBasicMaterial({ color: c })); return flameMats.get(c); };
  const flames = [];
  K.flame = (x, y, z, s = 1, outer = '#ff9a2a', inner = '#ffe066') => {
    const g = new THREE.Group();
    const cone = geo('flameCone', () => new THREE.ConeGeometry(0.22, 0.7, 7));
    const o = new THREE.Mesh(cone, fm(outer)); o.position.y = 0.3; g.add(o);
    for (const sx of [-1, 1]) { const t = new THREE.Mesh(cone, fm(outer)); t.position.set(sx * 0.12, 0.2, sx * 0.05); t.scale.set(0.55, 0.65, 0.55); t.rotation.z = -sx * 0.35; g.add(t); }
    const i = new THREE.Mesh(cone, fm(inner)); i.position.set(0, 0.2, 0.06); i.scale.set(0.6, 0.6, 0.6); g.add(i);
    g.position.set(x, y, z); g.scale.setScalar(s); K.live.add(g);
    flames.push({ g, s, ph: rand() * 10 });
    return g;
  };
  K.updaters.push((dt, t) => {
    for (const f of flames) {
      const k = 1 + 0.18 * Math.sin(t * 13 + f.ph) + 0.1 * Math.sin(t * 23 + f.ph * 2);
      f.g.scale.set(f.s * (1.05 - 0.1 * k), f.s * k, f.s * (1.05 - 0.1 * k)); f.g.rotation.y = t * 2 + f.ph;
    }
  });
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
  sph: geo('s-sph', () => new THREE.SphereGeometry(1, 14, 10)),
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
  cap: geo('s-cap', () => new THREE.CapsuleGeometry(1, 2, 3, 8)),
  sphLo: geo('s-sphLo', () => new THREE.SphereGeometry(1, 8, 6)),   // radius 1, straight part 2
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

  // ---------- materials ----------
  const sandTex = K.tex('#e4c68d', ['#d6b274', '#efd7a6', '#cfa767', '#f5e2b8', '#dcbc80'], { blobs: 240, rMin: 8, rMax: 40, alpha: [0.2, 0.5], grain: 0.035 });
  const sand = K.tmat(sandTex);
  const rockTex = K.tex('#c58a58', ['#b17446', '#d49c6a', '#9e653d', '#dcaa7a'], { blobs: 200, rMin: 5, rMax: 26, grain: 0.05 });
  const rockM = K.tmat(rockTex, { flatShading: true });
  const pathM = K.tmat(K.tex('#b88a52', ['#a57a46', '#c79a62', '#97703f', '#cfa56d'], { blobs: 260, rMin: 3, rMax: 14, grain: 0.06 }));
  const paveTex = drawBricks(K.tex('#d9b984', ['#cdac74', '#e3c594', '#c29f68'], { blobs: 160, rMin: 6, rMax: 26 }), 4, 4, '#9c7a4c', 4);
  const pave = K.tmat(paveTex);
  const ruinTex = drawBricks(K.tex('#d4b37c', ['#e0c391', '#c7a46c', '#e6cc9c', '#b9955e'], { blobs: 220, rMin: 10, rMax: 40 }), 3, 3, '#a8875a', 3);
  const ruinFloor = K.tmat(ruinTex);
  const brickTex = drawBricks(K.tex('#d8b47a', ['#c9a167', '#e5c792', '#bf955c'], { blobs: 160, rMin: 5, rMax: 22 }), 5, 2, '#946f43', 4);
  const brick = K.tmat(brickTex);
  const pyrTex = K.tex('#dcb979', ['#cfa966', '#e8ca90', '#c39b5c'], { blobs: 150, rMin: 6, rMax: 30 });
  drawBricks(pyrTex, 14, 6, '#a27d4a', 3);
  pyrTex.repeat.set(3, 1);
  const pyrM = K.tmat(pyrTex, { flatShading: true });
  const water = new THREE.MeshStandardMaterial({ color: '#2fb5c9', roughness: 0.15, metalness: 0.1 });
  const gold = mat('#ffcc33', { metalness: 0.8, roughness: 0.3 });
  const cactusM = mat('#5d9e4c'), cactusDark = mat('#4b8a3e');
  const palmTrunk = mat('#9a6b3e'), palmLeaf = mat('#4fa041', { side: THREE.DoubleSide });
  const stoneM = mat('#cfae78', { flatShading: true }), stoneDark = mat('#b08d5a', { flatShading: true });
  const clothR = mat('#d6483a', { side: THREE.DoubleSide }), clothB = mat('#2f7fd1', { side: THREE.DoubleSide });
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
  K.terrain([sand, rockM], (cy, ny) => (ny < 0.62 && cy > 12 ? 1 : 0));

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
  const stripeTex = (c1, c2) => { const t = K.tex(c1, [c1], { blobs: 1, grain: 0.02 }); const cg = t.image.getContext('2d'); cg.fillStyle = c2; for (let i = 0; i < 8; i++) if (i % 2) cg.fillRect(i * 32, 0, 32, 256); t.needsUpdate = true; return t; };
  tent(10, 33.5, 2.5, K.tmat(stripeTex('#d6483a', '#f4ead2'), { side: THREE.DoubleSide })); tent(-11, 35.5, -2.2, K.tmat(stripeTex('#2f7fd1', '#f4ead2'), { side: THREE.DoubleSide }));
  // crates & vases near the tents
  for (const [x, z] of [[12.6, 37], [13.4, 35.4], [-13.4, 38.6], [-9.2, 39.9]]) {
    const c = K.mesh(g.box, wood, 0, 0.45, 0, 0.9, 0.9, 0.9); c.rotation.y = rand(); c.position.set(x, 0.45, z); K.add(c);
  }
  const vaseGeo = geo('d-vase', () => new THREE.LatheGeometry([[0, 0], [0.22, 0.02], [0.34, 0.25], [0.36, 0.45], [0.25, 0.7], [0.14, 0.82], [0.18, 0.95], [0, 0.95]].map(([a, b]) => new THREE.Vector2(a, b)), 14));
  for (const [x, z, s] of [[8.4, 37.6, 1], [7.6, 38.6, 0.8], [-8.7, 38.6, 1.1], [14, 34.5, 0.9]]) {
    const v = K.mesh(vaseGeo, clay, x, 0, z, s); K.add(v);
  }
  // flags on poles (live waving)
  const flagGeo = geo('d-flag', () => { const f = new THREE.PlaneGeometry(1.6, 0.9, 6, 1); f.translate(0.8, 0, 0); return f; });
  const flags = [];
  for (const [x, z, c] of [[6.2, 49.5, clothR], [-5.2, 37.0, clothB], [8.6, 41.5, clothB]]) {
    K.colliders.push([x, z, 0.25]);
    const pole = K.mesh(g.cyl, wood, x, 2.2, z, 0.08, 4.4, 0.08); K.add(pole);
    K.add(K.mesh(g.sph, gold, x, 4.45, z, 0.15));
    const f = new THREE.Mesh(flagGeo, c); f.position.set(x, 3.9, z); f.castShadow = true; K.live.add(f); flags.push(f);
  }
  K.updaters.push((dt, t) => flags.forEach((f, i) => { f.rotation.y = 0.6 + Math.sin(t * 1.7 + i) * 0.35; f.rotation.x = Math.sin(t * 3.1 + i) * 0.06; }));

  // ---------- paths ----------
  const toMA = (px, pz, k) => { const dx = px - MA.x, dz = pz - MA.z, l = Math.hypot(dx, dz); return [MA.x + dx / l * k, MA.z + dz / l * k]; };
  K.path([[-2.5, 35.5], [-6, 30], [-13, 23], [-20, 17], toMA(-20, 17, 18.5)], 2.6, 3.8, pathM);
  K.path([toMA(-8, -19, 18.5), [-8, -19], [2, -24.5], A.entry, A.gate, A.inside], 2.6, 3.8, pathM);

  // ---------- monster area: Scorpion Ruins ----------
  K.disc(MA.x, MA.z, MA.r + 2.5, ruinFloor, 0.02, 64);
  K.ring(MA.x, MA.z, 6.5, 7.3, stoneDark, 0.03, 48);
  K.ring(MA.x, MA.z, 13.3, 13.9, stoneDark, 0.03, 64);
  const colGeo = geo('d-col', () => new THREE.CylinderGeometry(0.62, 0.7, 1, 12));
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
    const m = K.mesh(geo('d-mesa', () => lumpy(new THREE.CylinderGeometry(0.8, 1, 1, 11, 4), 0.09, 0.06)), rockM, x, K.H(x, z) + h / 2 - 2, z, r, h, r);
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
  const twGeo = geo('d-tw', () => new THREE.IcosahedronGeometry(0.55, 1));
  const twM = mat('#a5824f', { wireframe: true });
  const twM2 = mat('#8c6a3c', { flatShading: true, transparent: true, opacity: 0.45 });
  for (let i = 0; i < 4; i++) {
    const o = new THREE.Group(); o.add(new THREE.Mesh(twGeo, twM)); const s2 = new THREE.Mesh(twGeo, twM2); s2.scale.setScalar(0.75); o.add(s2);
    K.live.add(o); tw.push({ o, r: 32 + i * 10, sp: 0.06 + rand() * 0.04, ph: rand() * 6, cx: -10 + i * 8, cz: 0 + i * 4 });
  }
  K.updaters.push((dt, t) => {
    for (const w of tw) {
      const a = w.ph + t * w.sp, x = w.cx + Math.cos(a) * w.r, z = w.cz + Math.sin(a) * w.r * 0.8;
      const ok = K.sd(x, z) > 1.5;
      w.o.visible = ok;
      w.o.position.set(x, K.H(x, z) + 0.55 + Math.abs(Math.sin(t * 3 + w.ph)) * 0.6, z);
      w.o.rotation.set(t * 3 + w.ph, 0, t * 2);
    }
  });
  K.particles(700, '#f0d9a8', 0.12, [60, 18, 60], [2.2, -0.15, 0.6], { opacity: 0.6, sway: 0.8 });

  // ---------- builders used above ----------
  function cactus(x, z, s = 0.75 + rand() * 0.6) {
    const o = new THREE.Group();
    o.add(K.mesh(g.cap, cactusM, 0, 1.4, 0, 0.3, 0.55, 0.3));
    const arms = 1 + Math.floor(rand() * 2);
    for (let k = 0; k < arms; k++) {
      const sx = k ? -1 : 1, y = 1.0 + rand() * 0.7;
      const ar = K.mesh(g.cap, cactusDark, sx * 0.45, y, 0, 0.18, 0.18, 0.18); ar.rotation.z = Math.PI / 2; o.add(ar);
      o.add(K.mesh(g.cap, cactusDark, sx * 0.7, y + 0.42, 0, 0.18, 0.25, 0.18));
    }
    if (rand() < 0.35) o.add(K.mesh(g.sph, mat('#ff6fa8'), 0, 2.38, 0, 0.13));
    o.scale.setScalar(s); o.rotation.y = rand() * 6; K.place(o, x, z, 0.05);
    if (K.sd(x, z) < 1.5) K.colliders.push([x, z, 0.4 * s]);
    K.avoid.push([x, z, 3]);
  }
  function palm(x, z, a) {
    const o = new THREE.Group(), lean = 0.18 + rand() * 0.12;
    let px = 0, py = 0;
    for (let k = 0; k < 6; k++) {
      const seg = K.mesh(g.cyl8, palmTrunk, px, py + 0.45, 0, 0.2 - k * 0.012, 0.95, 0.2 - k * 0.012);
      seg.rotation.z = -lean * k * 0.5; o.add(seg);
      px += Math.sin(lean * k * 0.5) * 0.9; py += Math.cos(lean * k * 0.5) * 0.9;
    }
    for (let k = 0; k < 7; k++) {
      const holder = new THREE.Group(); holder.position.set(px, py + 0.1, 0); holder.rotation.y = k / 7 * Math.PI * 2 + rand() * 0.4;
      const leaf = K.mesh(g.sphLo, palmLeaf, 0, 0, 1.1, 0.34, 0.05, 1.25); leaf.rotation.x = 0.45; holder.add(leaf);
      const tip = K.mesh(g.sphLo, palmLeaf, 0, -0.55, 2.05, 0.22, 0.04, 0.6); tip.rotation.x = 0.9; holder.add(tip);
      o.add(holder);
    }
    for (let k = 0; k < 3; k++) o.add(K.mesh(g.sph, mat('#6b4a2a'), px + Math.cos(k * 2) * 0.22, py - 0.1, Math.sin(k * 2) * 0.22, 0.15));
    o.rotation.y = -a + Math.PI; K.place(o, x, z, 0.1); K.avoid.push([x, z, 3]);
  }
  function tent(x, z, ry, cloth) {
    const o = new THREE.Group();
    const c = K.mesh(g.cone4, cloth, 0, 1.6, 0, 2.6, 3.2, 2.6); c.rotation.y = Math.PI / 4; o.add(c);
    const door = K.mesh(g.box, mat('#3a2614'), 0, 0.75, 1.35, 1.0, 1.5, 0.1); o.add(door);
    o.add(K.mesh(g.cyl, wood, 0, 3.4, 0, 0.06, 0.8, 0.06));
    o.position.set(x, 0, z); o.rotation.y = ry; K.add(o);
    K.colliders.push([x, z, 2.2]); K.avoid.push([x, z, 4]);
  }
  function pyramid(x, z, r, h, ry) {
    const y0 = Math.min(K.H(x, z), K.H(x + r * 0.7, z), K.H(x - r * 0.7, z), K.H(x, z + r * 0.7), K.H(x, z - r * 0.7)) - 0.8;
    const p = K.mesh(g.cone4, pyrM, x, h / 2 + y0, z, r, h, r); p.rotation.y = Math.PI / 4 + ry; K.add(p, true);
    const cap = K.mesh(g.cone4, gold, x, h + y0 - h * 0.065, z, r * 0.13, h * 0.13, r * 0.13); cap.rotation.y = Math.PI / 4 + ry; K.add(cap);
  }

  return K.def({
    id: 'desert', name: 'Desert', unlockLevel: 10,
    sky: '#f3d9a4', fog: [110, 320],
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
  const snowTex = K.tex('#eef4fa', ['#dfe9f3', '#ffffff', '#d3e1ee', '#e8f0f8'], { blobs: 240, rMin: 8, rMax: 40, alpha: [0.25, 0.55], grain: 0.025 });
  const snow = K.tmat(snowTex, { roughness: 0.85 });
  const rockTex = K.tex('#6f7886', ['#5d6573', '#808a98', '#535b68', '#8a95a3'], { blobs: 200, rMin: 5, rMax: 24, grain: 0.05 });
  const rock = K.tmat(rockTex, { flatShading: true });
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
  K.terrain([snow, rock], (cy, ny) => (ny < 0.74 && cy > 3 ? 1 : 0));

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
  K.scatter(120, (x, z, d) => d > 2.2 && K.H(x, z) < 14, (x, z) => pine(x, z), 3.6, 118);
  K.scatter(16, (x, z, d) => d > 0.3 && d < 1.3, (x, z) => { pine(x, z, 0.75); K.colliders.push([x, z, 0.45]); }, 6, 80);
  K.scatter(28, (x, z, d) => d > 1.8 && d < 40, (x, z) => snowRock(x, z, 0.6 + rand() * 1.4), 3, 100);
  K.scatter(14, (x, z, d) => d > 2.5 && d < 30, (x, z) => iceCluster(x, z, 0.7 + rand() * 0.8), 5, 95);

  // ---------- snowfall (live) ----------
  K.particles(1800, '#ffffff', 0.16, [50, 26, 50], [0.3, -1.4, 0.2], { opacity: 0.95, sway: 0.7 });

  function pine(x, z, s = 0.85 + rand() * 0.6) {
    const o = new THREE.Group();
    o.add(K.mesh(g.cyl6, bark, 0, 0.8, 0, 0.25, 1.6, 0.25));
    const gm = rand() < 0.5 ? pineDark : pineMid;
    for (let k = 0; k < 3; k++) {
      const r = 2.0 - k * 0.5, y = 1.9 + k * 1.35;
      const c = K.mesh(g.cone7, gm, 0, y, 0, r, 2.3, r); c.rotation.y = rand() * 3; o.add(c);
      const sc = K.mesh(g.cone7, snowCap, 0, y + 0.42, 0, r * 0.78, 1.5, r * 0.78); sc.rotation.y = c.rotation.y; o.add(sc);
    }
    o.scale.setScalar(s); o.rotation.y = rand() * 6; K.place(o, x, z, 0.1); K.avoid.push([x, z, 2.6]);
  }
  function snowRock(x, z, s) {
    const o = new THREE.Group();
    const r = K.mesh(g.dod, stoneM, 0, 0.3, 0, 1.2, 0.8, 1.0); r.rotation.y = rand() * 6; o.add(r);
    o.add(K.mesh(g.sph, snowCap, 0, 0.75, 0, 1.05, 0.35, 0.85));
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
    const gab = geo('s-gable', () => { const sh = new THREE.Shape(); sh.moveTo(-2.5, 0); sh.lineTo(2.5, 0); sh.lineTo(0, 2.0); sh.closePath(); return new THREE.ShapeGeometry(sh); });
    for (const s of [-1, 1]) { const gg = K.mesh(gab, mat('#7a4e2e', { side: THREE.DoubleSide }), s * W / 2, Hh, 0); gg.rotation.y = Math.PI / 2; o.add(gg); }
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
  const ashTex = K.tex('#4a4140', ['#3b3332', '#5a504e', '#2f2828', '#61534d'], { blobs: 240, rMin: 8, rMax: 36, alpha: [0.25, 0.5], grain: 0.05 });
  const ash = K.tmat(ashTex);
  const basaltTex = K.tex('#3a3434', ['#2a2525', '#4a4242', '#221e1e', '#57493f'], { blobs: 200, rMin: 5, rMax: 22, grain: 0.06 });
  const basalt = K.tmat(basaltTex, { flatShading: true });
  const crustTex = K.tex('#3a1d14', ['#5a2414', '#24120c', '#7a2e12'], { blobs: 200, rMin: 5, rMax: 24 });
  const crust = K.tmat(crustTex, { flatShading: true, emissive: '#7a1e00', emissiveIntensity: 0.6 });
  const pathM = K.tmat(K.tex('#6a5a52', ['#5a4b44', '#7a6a60', '#4e413b', '#86766a'], { blobs: 260, rMin: 3, rMax: 14, grain: 0.06 }));
  const obsTex = drawBricks(K.tex('#3a3342', ['#2d2836', '#4a4156', '#332c3c'], { blobs: 160, rMin: 6, rMax: 24 }), 3, 3, '#c25a2a', 2);
  const obsTiles = K.tmat(obsTex, { roughness: 0.45, metalness: 0.2 });
  const obsEm = drawBricks(K.tex('#000000', ['#000000'], { blobs: 1, grain: 0 }), 3, 3, '#ff6a1a', 2);
  obsTiles.emissiveMap = obsEm; obsTiles.emissive = new THREE.Color('#ffffff'); obsTiles.emissiveIntensity = 0.45;
  // ash field floor with glowing cracks (emissive map = only the cracks)
  const fieldTex = K.tex('#3f3634', ['#332b2a', '#4c4240', '#2a2322', '#564a45'], { blobs: 220, rMin: 8, rMax: 34, grain: 0.05 });
  drawCracks(fieldTex.image, seededLocal(77), 9, '#ff7a1a', 3, 1); fieldTex.needsUpdate = true;
  const fieldEm = K.tex('#000000', ['#000000'], { blobs: 1, grain: 0 });
  drawCracks(fieldEm.image, seededLocal(77), 9, '#ff7a1a', 3, 1); fieldEm.needsUpdate = true;
  const field = K.tmat(fieldTex, { emissiveMap: fieldEm, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 1.0 });
  const wallTex = drawBricks(K.tex('#5a5060', ['#4a4150', '#6a6070', '#40384a'], { blobs: 140, rMin: 6, rMax: 26 }), 4, 2, '#2a2430', 4);
  const wall = K.tmat(wallTex, { roughness: 0.6, metalness: 0.15 });
  const lavaTex = K.tex('#ff6a10', ['#ffb020', '#ff3d00', '#ffd04a', '#e02a00'], { blobs: 200, rMin: 10, rMax: 40, alpha: [0.3, 0.7], grain: 0.02 });
  lavaTex.repeat.set(1, 1);
  const lava = new THREE.MeshStandardMaterial({ map: lavaTex, emissiveMap: lavaTex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 1.25, roughness: 0.6 });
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
  K.terrain([ash, basalt, crust], (cy, ny) => (cy < -0.35 ? 2 : ny < 0.8 && cy > 1.5 ? 1 : 0));
  const lavaPlane = new THREE.Mesh(K.worldUV(new THREE.PlaneGeometry(300, 300).rotateX(-Math.PI / 2).translate(0, -0.55, 0), 14), lava);
  K.live.add(lavaPlane);
  K.updaters.push((dt, t) => { lavaTex.offset.set(t * 0.012, t * 0.007); lava.emissiveIntensity = 1.2 + 0.25 * Math.sin(t * 1.3); });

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
        K.add(K.mesh(g.sph, glowO, px, 0.95, pz, 0.16));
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
    const cone = K.mesh(geo('v-cone', () => new THREE.CylinderGeometry(16, 90, 1, 14, 3, true)), basalt, vx, vh / 2 - 6, vz, 1, vh, 1); K.add(cone, false);
    const top = K.mesh(g.cyl, lava, vx, vh - 7, vz, 15, 1, 15); K.live.add(top);
    for (let k = 0; k < 5; k++) {   // lava streams down the side facing the map
      const a = Math.PI / 2 + (k - 2) * 0.22, len = 55 + k * 6;
      const st = new THREE.Mesh(g.box, lava); st.scale.set(2.2, 0.6, len);
      const mx = vx + Math.cos(a) * 45, mz = vz + Math.sin(a) * 45;
      st.position.set(mx, vh * 0.48 - 6, mz); st.lookAt(vx, vh - 6, vz); st.rotateX(0); st.position.y += 1.2;
      st.rotation.x += 0; K.live.add(st);
    }
    const puffs = [], pm = new THREE.MeshStandardMaterial({ color: '#8a8080', roughness: 1, transparent: true, opacity: 0.55, depthWrite: false });
    for (let k = 0; k < 9; k++) { const p = new THREE.Mesh(g.sph, pm); K.live.add(p); puffs.push({ p, ph: k / 9 }); }
    K.updaters.push((dt, t) => {
      for (const s of puffs) {
        const u = (t * 0.05 + s.ph) % 1;
        s.p.position.set(vx + Math.sin(s.ph * 20) * 6 + u * 30, vh - 4 + u * 70, vz + Math.cos(s.ph * 13) * 6);
        s.p.scale.setScalar(6 + u * 22); s.p.rotation.set(s.ph * 5, t * 0.1, 0);
      }
    });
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
  K.particles(700, '#ffb347', 0.14, [50, 22, 50], [0.25, 0.9, 0.1], { additive: true, opacity: 0.95, sway: 0.9 });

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
      o.add(K.mesh(g.cyl6, k % 3 ? basalt : stoneM, Math.cos(a) * r, h / 2, Math.sin(a) * r, 0.5, h, 0.5));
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
function kitM(THREE) {
  const mats = [];
  const M = (color, extra = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.65, ...extra }); mats.push(m); return m; };
  const add = (parent, gm, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => { const o = new THREE.Mesh(gm, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); parent.add(o); return o; };
  const pivot = (parent, x, y, z) => { const p = new THREE.Group(); p.position.set(x, y, z); parent.add(p); return p; };
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  return { mats, M, add, pivot, g, inner, G: G(THREE) };
}
function cuteEyes(k, mat, parent, sx, y, z, r) {
  const white = mat('#ffffff', { roughness: 0.3 }), black = mat('#16161c', { roughness: 0.25 });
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
  if (o.extra) o.extra({ ...k, torso, head, body, rock, rock2, glow, mat });
  return { g: k.g, inner, mats: k.mats, parts: { legs, arms, torso, head, body } };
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
    const shell = M('#e0a24a', { roughness: 0.45 }), dark = M('#a5652a', { roughness: 0.5 });
    const body = pivot(inner, 0, 0, 0);
    add(body, G0.sph, shell, 0, 0.4, -0.12, 0.42, 0.25, 0.55);
    for (let i = 0; i < 3; i++) add(body, G0.sph, dark, 0, 0.52, -0.42 + i * 0.25, 0.32 - i * 0.02, 0.1, 0.12);
    add(body, G0.sph, shell, 0, 0.4, 0.36, 0.33, 0.22, 0.28);
    cuteEyes(k, mat, body, 0.12, 0.58, 0.46, 0.1);
    const legs = [];
    const legGeo = geo('m-sleg', () => { const c = new THREE.CylinderGeometry(0.045, 0.03, 0.56, 6); c.translate(0, -0.28, 0); return c; });
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      const p = pivot(body, s * 0.3, 0.36, 0.12 - i * 0.24);
      const l = add(p, legGeo, dark, 0, 0, 0); l.rotation.z = s * 0.95;
      legs.push(p);
    }
    const claws = [];
    for (const s of [-1, 1]) {
      const p = pivot(body, s * 0.26, 0.38, 0.5); p.rotation.y = s * 0.35;
      const arm = add(p, G0.cap, dark, 0, 0, 0.18, 0.06, 0.1, 0.06); arm.rotation.x = Math.PI / 2;
      add(p, G0.sph, shell, 0, 0, 0.45, 0.15, 0.12, 0.2);
      const j1 = pivot(p, 0.05 * s, 0, 0.58), j2 = pivot(p, -0.05 * s, 0, 0.58);
      add(j1, G0.cone, dark, 0, 0, 0.1, 0.06, 0.24, 0.06).rotation.x = Math.PI / 2;
      add(j2, G0.cone, dark, 0, 0, 0.1, 0.05, 0.2, 0.05).rotation.x = Math.PI / 2;
      claws.push({ p, j1, j2, s });
    }
    const tail = []; let parent = body;
    for (let i = 0; i < 5; i++) {
      const seg = pivot(parent, 0, i ? 0 : 0.44, i ? -0.2 : -0.6);
      seg.rotation.x = 0.55;
      add(seg, G0.sph, i % 2 ? dark : shell, 0, 0, -0.1, 0.15 - i * 0.015);
      tail.push(seg); parent = seg;
    }
    const st = pivot(parent, 0, 0, -0.2);
    add(st, G0.sph, M('#7a3fb0', { roughness: 0.4 }), 0, 0, 0, 0.11);
    add(st, G0.cone, dark, 0, -0.02, -0.15, 0.05, 0.22, 0.05).rotation.x = -Math.PI / 2;
    return { g: k.g, inner, mats: k.mats, parts: { legs, claws, tail, body } };
  },
  anim(m, dt) {
    const p = m.parts, f = m.t * 16;
    p.legs.forEach((l, i) => { l.rotation.y = Math.sin(f + i * 1.7) * 0.35 * m.move; l.rotation.x = Math.max(0, Math.sin(f + i * 1.7)) * 0.25 * m.move; });
    // tail: curled over the back; pulls back on wind-up, stabs forward over the head on strike
    let t0 = 0.55, tn = 0.55 + Math.sin(m.t * 3) * 0.05;
    if (m.wind > 0) { t0 = 0.55 - 0.35 * m.windP; tn = 0.55 + 0.12 * m.windP; }
    else if (m.strike > 0) { t0 = 1.25; tn = 0.32; }
    p.tail.forEach((s, i) => { s.rotation.x = ease(s.rotation.x, i ? tn : t0, dt, 18); });
    const snap = m.wind > 0 ? 0.6 : 0.15 + Math.max(0, Math.sin(m.t * 5)) * 0.25;
    p.claws.forEach(c => { c.j1.rotation.y = c.s * snap; c.j2.rotation.y = -c.s * snap; c.p.rotation.x = m.strike > 0 ? -0.3 : 0; });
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
    const wrap = M('#ece2c8'), wrap2 = M('#cdbf9d'), eye = M('#ffd23a', { emissive: '#ffb000', emissiveIntensity: 1 });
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
    return { g: k.g, inner, mats: k.mats, parts: { legL, legR, armL, armR, body, head } };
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
      c.add(c.head, c.G.cone4, c.mat('#ffcc33', { metalness: 0.8, roughness: 0.3 }), 0, 0.38, 0, 0.22, 0.25, 0.22);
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
    add(head, G0.sph, mat('#222831'), 0, -0.04, 0.37, 0.045);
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
    return { g: k.g, inner, mats: k.mats, parts: { legs, head, tail, body } };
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
    const coal = mat('#1b1b20', { roughness: 0.4 }), carrot = mat('#ff8a1e');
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
    return { g: k.g, inner, mats: k.mats, parts: { body, mid, head, hat: hatG, arms } };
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
    const skin = M('#ff6a2b', { roughness: 0.55 }), belly = M('#ffb85a'), wingM = M('#9a2a24', { side: THREE.DoubleSide });
    const fire = M('#ffd24a', { emissive: '#ff8a00', emissiveIntensity: 1 });
    const body = pivot(inner, 0, 0.18, 0);
    add(body, G0.sph, skin, 0, 0.6, 0, 0.3, 0.33, 0.27);
    add(body, G0.sph, belly, 0, 0.55, 0.12, 0.2, 0.22, 0.16);
    const head = pivot(body, 0, 1.0, 0.02);
    add(head, G0.sph, skin, 0, 0, 0, 0.26, 0.24, 0.24);
    cuteEyes(k, mat, head, 0.1, 0.03, 0.17, 0.085);
    add(head, G0.box, mat('#5a1410'), 0, -0.11, 0.22, 0.12, 0.025, 0.02);
    for (const s of [-1, 1]) add(head, G0.cone, mat('#3a2020'), s * 0.15, 0.22, 0, 0.05, 0.2, 0.05).rotation.z = -s * 0.4;
    const flame = pivot(head, 0, 0.22, -0.04);
    add(flame, G0.cone, fire, 0, 0.12, 0, 0.12, 0.3, 0.12);
    add(flame, G0.cone, fire, 0.07, 0.07, -0.04, 0.07, 0.18, 0.07).rotation.z = -0.4;
    const legs = [];
    for (const s of [-1, 1]) { const p = pivot(body, s * 0.13, 0.32, 0); add(p, G0.cap, skin, 0, -0.16, 0, 0.07, 0.08, 0.07); add(p, G0.sph, skin, 0, -0.32, 0.04, 0.08, 0.05, 0.11); legs.push(p); }
    const armL = pivot(body, -0.3, 0.75, 0), armR = pivot(body, 0.3, 0.75, 0);
    for (const a of [armL, armR]) { add(a, G0.cap, skin, 0, -0.17, 0, 0.055, 0.1, 0.055); add(a, G0.sph, skin, 0, -0.33, 0, 0.07); }
    const wingGeo = geo('m-wing', () => {
      const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(0.55, 0.35); sh.lineTo(0.5, 0.05); sh.lineTo(0.38, 0.12); sh.lineTo(0.3, -0.12); sh.lineTo(0.15, -0.02); sh.closePath();
      return new THREE.ShapeGeometry(sh);
    });
    const wings = [];
    for (const s of [-1, 1]) { const p = pivot(body, s * 0.1, 0.78, -0.2); const w = add(p, wingGeo, wingM, 0, 0, 0, s, 1, 1); w.rotation.y = 0; wings.push(p); }
    const tail = pivot(body, 0, 0.42, -0.22);
    add(tail, G0.cyl, skin, 0, -0.05, -0.2, 0.03, 0.42, 0.03).rotation.x = -1.2;
    add(tail, G0.cone4, mat('#3a2020'), 0, 0.05, -0.4, 0.07, 0.14, 0.03).rotation.x = -1.2;
    return { g: k.g, inner, mats: k.mats, parts: { body, head, legs, legL: legs[0], legR: legs[1], armL, armR, wings, flame, tail } };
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
    const glow = M('#ff9a3a', { emissive: '#ff6000', emissiveIntensity: 1 }), cape = M('#8a2323', { side: THREE.DoubleSide });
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
    return { g: k.g, inner, mats: k.mats, parts: { legL, legR, armL, armR, body, head } };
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
      for (let i = 0; i < 5; i++) {   // a crown of fire
        const a = (i / 5) * Math.PI * 2;
        c.add(c.head, c.G.cone, lava, Math.cos(a) * 0.22, 0.36, Math.sin(a) * 0.2, 0.08, 0.32 + (i % 2) * 0.12, 0.08);
      }
      for (const s of [-1, 1]) c.add(c.torso, c.G.cone5, c.rock2, s * 1.0, 1.4, 0, 0.16, 0.5, 0.16).rotation.z = -s * 0.3;
    } });
  },
  anim(m, dt) {
    animGolem(m, dt);
    const k = 1 + 0.25 * Math.sin(m.t * 5);
    m.parts.head.children.forEach((c, i) => { if (i >= 5) c.scale.y = (0.32 + ((i - 5) % 2) * 0.12) * k; });
  },
};

export const MAP_MONSTERS = MON;

// ---------------------------------------------------------------------------------------
//  LOOT  (custom ~0.3 m models; core may also use its own gem model)
// ---------------------------------------------------------------------------------------
const L = (THREE, parts) => { const o = new THREE.Group(); for (const p of parts) o.add(p); return o; };
const P = (THREE, gm, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(gm, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.rotation.set(rx, ry, rz); return o; };
export const MAP_LOOT = [
  { id: 'bandage', name: 'Old Bandage', value: 25, color: '#efe4c6', rare: 0, map: 'desert',
    build: (T, mat) => { const g = G(T); return L(T, [P(T, g.cyl, mat('#efe4c6'), 0, 0, 0, 0.11, 0.16, 0.11, 0, 0, Math.PI / 2), P(T, g.box, mat('#d8cba6'), 0.08, -0.08, 0.06, 0.1, 0.02, 0.16)]); } },
  { id: 'scarab', name: 'Gold Scarab', value: 60, color: '#ffcc33', rare: 1, map: 'desert',
    build: (T, mat) => { const g = G(T), gd = mat('#ffcc33', { metalness: 0.5, roughness: 0.35 }); return L(T, [P(T, g.sph, gd, 0, 0, 0, 0.11, 0.07, 0.14), P(T, g.sph, gd, 0, 0, 0.13, 0.06, 0.045, 0.05), P(T, g.box, mat('#3a7fd1', { metalness: 0.4, roughness: 0.3 }), 0, 0.06, -0.01, 0.01, 0.02, 0.2)]); } },
  { id: 'sunstone', name: 'Sun Stone', value: 150, color: '#ff9f2e', rare: 2, map: 'desert',
    build: (T, mat) => L(T, [P(T, G(T).ico, mat('#ffb347', { flatShading: true, emissive: '#ff7a00', emissiveIntensity: 0.9, roughness: 0.3 }), 0, 0, 0, 0.13)]) },
  { id: 'goldmask', name: 'Pharaoh Mask', value: 400, color: '#ffd84a', rare: 3, map: 'desert',
    build: (T, mat) => { const g = G(T), gd = mat('#ffcc33', { metalness: 0.5, roughness: 0.35 }), bl = mat('#2f6fd1', { metalness: 0.4, roughness: 0.3 });
      return L(T, [P(T, g.sph, gd, 0, 0, 0, 0.13, 0.16, 0.08), P(T, g.box, bl, 0, 0.06, 0.05, 0.2, 0.03, 0.06), P(T, g.box, bl, 0, -0.03, 0.05, 0.22, 0.03, 0.06), P(T, g.sph, mat('#16161c'), -0.045, 0.02, 0.075, 0.02), P(T, g.sph, mat('#16161c'), 0.045, 0.02, 0.075, 0.02), P(T, g.box, gd, 0, -0.2, 0, 0.04, 0.1, 0.04)]); } },
  { id: 'icicle', name: 'Magic Icicle', value: 60, color: '#bff0ff', rare: 0, map: 'snow',
    build: (T, mat) => L(T, [P(T, G(T).cone6, mat('#bff0ff', { flatShading: true, roughness: 0.15, emissive: '#5fd0ff', emissiveIntensity: 0.4 }), 0, 0, 0, 0.06, 0.32, 0.06, Math.PI, 0, 0)]) },
  { id: 'snowfur', name: 'Snow Wolf Fur', value: 120, color: '#f2f6fb', rare: 1, map: 'snow',
    build: (T, mat) => { const g = G(T), w = mat('#f2f6fb'), b = mat('#b6c6da'); return L(T, [P(T, g.sph, w, 0, 0, 0, 0.14, 0.06, 0.12), P(T, g.sph, b, 0.06, 0.03, 0.03, 0.07, 0.04, 0.06), P(T, g.sph, w, -0.07, 0.03, -0.02, 0.07, 0.04, 0.06)]); } },
  { id: 'frostgem', name: 'Frost Crystal', value: 320, color: '#4fe3ff', rare: 2, map: 'snow',
    build: (T, mat) => L(T, [P(T, G(T).oct, mat('#7fe9ff', { flatShading: true, roughness: 0.15, emissive: '#22c8ff', emissiveIntensity: 0.9 }), 0, 0, 0, 0.1, 0.18, 0.1)]) },
  { id: 'frostcrown', name: 'Frost Crown', value: 900, color: '#9feaff', rare: 3, map: 'snow',
    build: (T, mat) => { const g = G(T), c = mat('#cff6ff', { metalness: 0.6, roughness: 0.2, emissive: '#3fc8ff', emissiveIntensity: 0.4 }); const parts = [P(T, g.cyl, c, 0, 0, 0, 0.14, 0.06, 0.14)];
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; parts.push(P(T, g.cone6, c, Math.cos(a) * 0.12, 0.09, Math.sin(a) * 0.12, 0.03, 0.13, 0.03)); } return L(T, parts); } },
  { id: 'ember', name: 'Ember Stone', value: 120, color: '#ff7a1a', rare: 0, map: 'volcano',
    build: (T, mat) => L(T, [P(T, G(T).dod, mat('#ff8a2a', { flatShading: true, emissive: '#ff4a00', emissiveIntensity: 0.8 }), 0, 0, 0, 0.11)]) },
  { id: 'obsidian', name: 'Obsidian Shard', value: 260, color: '#8a6aff', rare: 1, map: 'volcano',
    build: (T, mat) => L(T, [P(T, G(T).cone5, mat('#2a2238', { flatShading: true, metalness: 0.4, roughness: 0.15, emissive: '#5a3aff', emissiveIntensity: 0.35 }), 0, 0, 0, 0.08, 0.3, 0.06, 0.3, 0, 0.2)]) },
  { id: 'dragonscale', name: 'Dragon Scale', value: 700, color: '#ff3b3b', rare: 2, map: 'volcano',
    build: (T, mat) => { const g = G(T), r = mat('#e8342c', { metalness: 0.5, roughness: 0.3 }); return L(T, [P(T, g.sph, r, 0, 0, 0, 0.14, 0.03, 0.17), P(T, g.box, mat('#ffcc33', { metalness: 0.8, roughness: 0.3 }), 0, 0.025, 0, 0.02, 0.02, 0.26)]); } },
  { id: 'fireheart', name: 'Fire Heart', value: 2000, color: '#ff2a55', rare: 3, map: 'volcano',
    build: (T, mat) => { const g = G(T), m = mat('#ff3a5a', { emissive: '#ff1030', emissiveIntensity: 0.9, roughness: 0.3 });
      return L(T, [P(T, g.sph, m, -0.065, 0.04, 0, 0.09), P(T, g.sph, m, 0.065, 0.04, 0, 0.09), P(T, g.cone, m, 0, -0.07, 0, 0.13, 0.17, 0.08, Math.PI, 0, 0)]); } },
];
