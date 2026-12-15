// =====================================================================================
//  creatures.js — SwordSlash 27 wildlife: animals, pelts, wild horses, shop NPCs.
//  (WILDLIFE helper; see docs/CONTRACT_V3.md)
//
//  Look & performance:
//   * ONE shared 1024² canvas atlas for every creature/NPC: bands of fur strands, feathers,
//     scales and cloth + small plain cells (matte, glossy eyes, glow, metal, horn, leather).
//     Parts get their uvs squeezed into the band/cell they use and their colour from VERTEX
//     colours (belly/back shading, socks, pinto patches ...). So every creature is ONE material
//     (a per-instance clone so it can flash/fade), and every moving part is ONE merged mesh.
//   * roughness + metalness come from a matching ORM atlas (eyes glossy, fur matte, metal shiny),
//     glow comes from an emissive atlas (glow cell + scale cracks) and the material's emissive colour.
//   * Geometry is built once per kind and shared by every copy.
//  No blood/gore: hits flash + knock back, defeated animals tip over and vanish in a soft puff.
// =====================================================================================

// ------------------------------------------------------------------ small math helpers
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = (cur, target, dt, k = 8) => cur + (target - cur) * Math.min(1, dt * k);
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
// smooth 3D value-ish noise from sines (for coat patches), returns -1..1
const noise3 = (x, y, z, s = 1) => {
  x *= s; y *= s; z *= s;
  return (Math.sin(x * 1.7 + Math.sin(z * 1.3) * 1.9) * Math.sin(y * 2.1 + Math.sin(x * 0.9) * 1.7) +
          Math.sin(z * 1.9 + Math.sin(y * 1.1) * 2.2) * Math.sin(x * 1.3 - z * 0.7)) * 0.5;
};

// =====================================================================================
//  ATLAS (colour + ORM + emissive) — shared by all creatures and NPCs
// =====================================================================================
// v ranges (uv space, v = 1 is the top of the canvas)
const BAND = { fur: [0.708, 0.99], feather: [0.528, 0.688], scale: [0.348, 0.508], cloth: [0.168, 0.328] };
// plain cells along the bottom strip: [u centre]
const CELL = { matte: 0, gloss: 1, glow: 2, metal: 3, horn: 4, leather: 5, dark: 6, soft: 7 };
const CELL_V = 0.075;
let ATLAS = null;
function atlas(THREE) {
  if (ATLAS) return ATLAS;
  const N = 1024, yOf = v => (1 - v) * N;
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = N; return c; };
  const C = mk(), O = mk(), E = mk();
  const g = C.getContext('2d'), o = O.getContext('2d'), e = E.getContext('2d');
  g.fillStyle = '#eeeeee'; g.fillRect(0, 0, N, N);
  o.fillStyle = 'rgb(0,235,0)'; o.fillRect(0, 0, N, N);       // G = roughness, B = metalness
  e.fillStyle = '#000'; e.fillRect(0, 0, N, N);
  let seed = 12345; const R = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const band = (b, pad = 0.02) => [yOf(b[1] + pad), yOf(b[0] - pad)];   // canvas y0 (top), y1
  const wrapX = (fn) => { for (const ox of [-N, 0, N]) fn(ox); };

  // ---- FUR: soft tonal blotches + thousands of short strands (mostly along v)
  {
    const [y0, y1] = band(BAND.fur);
    g.fillStyle = '#e6e3df'; g.fillRect(0, y0, N, y1 - y0);
    for (let i = 0; i < 260; i++) {
      const x = R() * N, y = y0 + R() * (y1 - y0), r = 10 + R() * 40, dark = R() < 0.5;
      wrapX(ox => { const gr = g.createRadialGradient(x + ox, y, 0, x + ox, y, r);
        gr.addColorStop(0, dark ? 'rgba(150,145,140,0.22)' : 'rgba(255,255,255,0.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x + ox - r, y - r, r * 2, r * 2); });
    }
    g.lineCap = 'round';
    for (let i = 0; i < 22000; i++) {
      const x = R() * N, y = y0 + 6 + R() * (y1 - y0 - 12), len = 5 + R() * 10, a = (R() - 0.5) * 0.5;
      const dark = R() < 0.45;
      g.strokeStyle = dark ? `rgba(${110 + R() * 40 | 0},${105 + R() * 40 | 0},${100 + R() * 40 | 0},${0.18 + R() * 0.25})` : `rgba(255,255,255,${0.25 + R() * 0.35})`;
      g.lineWidth = 0.8 + R() * 1.3;
      wrapX(ox => { g.beginPath(); g.moveTo(x + ox, y); g.quadraticCurveTo(x + ox + Math.sin(a) * len * 0.6 + 1, y + len * 0.5, x + ox + Math.sin(a) * len, y + Math.cos(a) * len); g.stroke(); });
    }
    o.fillStyle = 'rgb(0,245,0)'; o.fillRect(0, y0, N, y1 - y0);
  }
  // ---- FEATHERS: overlapping rows of rounded feathers with a shaft
  {
    const [y0, y1] = band(BAND.feather);
    g.fillStyle = '#d9d5cf'; g.fillRect(0, y0, N, y1 - y0);
    const fw = 26, fh = 34;
    for (let row = -1, y = y0 - fh; y < y1 + fh; row++, y += fh * 0.55) {
      for (let x = (row % 2) * fw * 0.5 - fw; x < N + fw; x += fw) {
        const tone = 200 + R() * 55 | 0;
        wrapX(ox => {
          const cx = x + ox + (R() - 0.5) * 3;
          const gr = g.createLinearGradient(0, y, 0, y + fh);
          gr.addColorStop(0, `rgb(${tone},${tone},${tone})`); gr.addColorStop(1, `rgb(${tone - 70},${tone - 72},${tone - 75})`);
          g.fillStyle = gr; g.beginPath(); g.moveTo(cx - fw * 0.55, y); g.lineTo(cx - fw * 0.55, y + fh * 0.55);
          g.quadraticCurveTo(cx - fw * 0.5, y + fh, cx, y + fh); g.quadraticCurveTo(cx + fw * 0.5, y + fh, cx + fw * 0.55, y + fh * 0.55);
          g.lineTo(cx + fw * 0.55, y); g.closePath(); g.fill();
          g.strokeStyle = 'rgba(80,75,70,0.35)'; g.lineWidth = 1.2; g.stroke();
          g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, y); g.lineTo(cx, y + fh * 0.9); g.stroke();
          for (let k = 0; k < 5; k++) { g.strokeStyle = 'rgba(90,85,80,0.18)'; g.beginPath(); const yy = y + fh * (0.25 + k * 0.13); g.moveTo(cx, yy); g.lineTo(cx - fw * 0.45, yy + 5); g.moveTo(cx, yy); g.lineTo(cx + fw * 0.45, yy + 5); g.stroke(); }
        });
      }
    }
    o.fillStyle = 'rgb(0,205,0)'; o.fillRect(0, y0, N, y1 - y0);
  }
  // ---- SCALES: rounded scales with soft centres and dark grout (grout glows in the emissive map)
  {
    const [y0, y1] = band(BAND.scale);
    g.fillStyle = '#5c5854'; g.fillRect(0, y0, N, y1 - y0);
    e.fillStyle = '#000'; e.fillRect(0, y0, N, y1 - y0);
    const s = 22;
    for (let row = 0, y = y0 - s; y < y1 + s; row++, y += s * 0.78) {
      for (let x = (row % 2) * s * 0.5 - s; x < N + s; x += s) {
        const tone = 205 + R() * 50 | 0;
        wrapX(ox => {
          const cx = x + ox, gr = g.createRadialGradient(cx - 2, y - 3, 1, cx, y, s * 0.55);
          gr.addColorStop(0, `rgb(${tone},${tone},${tone - 4})`); gr.addColorStop(1, `rgb(${tone - 75},${tone - 75},${tone - 80})`);
          g.fillStyle = gr; g.beginPath(); g.ellipse(cx, y, s * 0.47, s * 0.42, 0, 0, TAU); g.fill();
        });
      }
    }
    // emissive cracks = grout: bright where the colour map is dark
    const img = g.getImageData(0, y0, N, y1 - y0), em = e.getImageData(0, y0, N, y1 - y0);
    for (let i = 0; i < img.data.length; i += 4) { const l = img.data[i]; const v = l < 120 ? Math.min(255, (120 - l) * 4) : 0; em.data[i] = em.data[i + 1] = em.data[i + 2] = v; em.data[i + 3] = 255; }
    e.putImageData(em, 0, y0);
    o.fillStyle = 'rgb(0,150,0)'; o.fillRect(0, y0, N, y1 - y0);
  }
  // ---- CLOTH: fine weave + soft vertical folds
  {
    const [y0, y1] = band(BAND.cloth);
    g.fillStyle = '#ebe8e3'; g.fillRect(0, y0, N, y1 - y0);
    for (let x = 0; x < N; x += 2) { g.fillStyle = `rgba(120,115,110,${(x / 2) % 2 ? 0.07 : 0.02})`; g.fillRect(x, y0, 1, y1 - y0); }
    for (let y = y0; y < y1; y += 2) { g.fillStyle = `rgba(120,115,110,${((y - y0) / 2) % 2 ? 0.07 : 0.02})`; g.fillRect(0, y, N, 1); }
    for (let i = 0; i < 40; i++) {
      const x = R() * N, w = 10 + R() * 30;
      wrapX(ox => { const gr = g.createLinearGradient(x + ox - w, 0, x + ox + w, 0);
        gr.addColorStop(0, 'rgba(90,85,80,0)'); gr.addColorStop(0.5, `rgba(90,85,80,${0.1 + R() * 0.12})`); gr.addColorStop(1, 'rgba(90,85,80,0)');
        g.fillStyle = gr; g.fillRect(x + ox - w, y0, w * 2, y1 - y0); });
    }
    o.fillStyle = 'rgb(0,240,0)'; o.fillRect(0, y0, N, y1 - y0);
  }
  // ---- plain cells
  {
    const y0 = yOf(0.15), y1 = N, cw = N / 8;
    const cells = [ // [colour, roughness 0..255, metal 0..255, emissive]
      ['#f2f2f2', 180, 0, 0], ['#ffffff', 25, 0, 0], ['#ffffff', 120, 0, 255], ['#ececef', 70, 255, 0],
      ['#f3efe6', 110, 0, 0], ['#efe9e2', 160, 0, 0], ['#ffffff', 90, 0, 0], ['#f7f7f7', 230, 0, 0]];
    cells.forEach(([c, r, m, em], i) => {
      g.fillStyle = c; g.fillRect(i * cw, y0, cw, y1 - y0);
      o.fillStyle = `rgb(0,${r},${m})`; o.fillRect(i * cw, y0, cw, y1 - y0);
      e.fillStyle = `rgb(${em},${em},${em})`; e.fillRect(i * cw, y0, cw, y1 - y0);
    });
    // brushed lines on the metal cell, subtle grain on leather / horn
    for (let i = 0; i < 200; i++) { g.fillStyle = `rgba(${R() < 0.5 ? '90,90,100' : '255,255,255'},${0.15 + R() * 0.2})`; g.fillRect(3 * cw + R() * cw, y0 + R() * (y1 - y0), 18 + R() * 30, 1); }
    for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(110,90,70,${0.05 + R() * 0.1})`; g.beginPath(); g.arc(4 * cw + R() * cw * 2, y0 + R() * (y1 - y0), 1 + R() * 3, 0, TAU); g.fill(); }
  }
  const tex = (c, srgb) => {
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
    return t;
  };
  ATLAS = { map: tex(C, true), orm: tex(O, false), em: tex(E, true), canvas: C };
  return ATLAS;
}
// one material per creature kind/look; instances get clones (they flash / fade on their own)
const BASE_MATS = new Map();
function creatureMat(THREE, key, opts = {}) {
  if (!BASE_MATS.has(key)) {
    const A = atlas(THREE);
    BASE_MATS.set(key, new THREE.MeshStandardMaterial({
      map: A.map, roughnessMap: A.orm, metalnessMap: A.orm, emissiveMap: A.em,
      roughness: 1, metalness: 1, vertexColors: true,
      emissive: opts.emissive || '#000000', emissiveIntensity: opts.ei ?? 1,
    }));
  }
  return BASE_MATS.get(key);
}

// =====================================================================================
//  GEOMETRY KIT: parts with transform + vertex colour + atlas region, merged per moving part
// =====================================================================================
let K3 = null;          // shared primitive geometries (made once per THREE)
function kit3(THREE) {
  if (K3 && K3.THREE === THREE) return K3;
  K3 = {
    THREE,
    sph: new THREE.SphereGeometry(1, 16, 12),
    sphZ: new THREE.SphereGeometry(1, 16, 12).rotateX(Math.PI / 2),   // poles along z (fur flows front-back)
    sphS: new THREE.SphereGeometry(1, 8, 6),
    ico: new THREE.IcosahedronGeometry(1, 1),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 10, 1),
    cylT: new THREE.CylinderGeometry(0.7, 1, 1, 10, 1),     // tapered (thinner top)
    cylB: new THREE.CylinderGeometry(1, 0.62, 1, 10, 1),    // tapered (thinner bottom)
    cone: new THREE.ConeGeometry(1, 1, 10, 1),
    cone4: new THREE.ConeGeometry(1, 1, 5, 1),
    box: new THREE.BoxGeometry(1, 1, 1),
    torus: new THREE.TorusGeometry(1, 0.32, 8, 18),
    cap: new THREE.CapsuleGeometry(0.5, 1, 4, 10),
    m4: new THREE.Matrix4(), m4b: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(),
    v: new THREE.Vector3(), s: new THREE.Vector3(), c: new THREE.Color(), c2: new THREE.Color(),
  };
  return K3;
}
const COLS = new Map();
function col(THREE, hex) { let c = COLS.get(hex); if (!c) { c = new THREE.Color(hex); COLS.set(hex, c); } return c; }

// A "builder" collects parts for one moving part (pivot), then .geo() merges them.
function partList(THREE) {
  const k = kit3(THREE), list = [];
  let parent = null;           // optional extra matrix applied to every part (nested frames, e.g. head space)
  const api = {
    // add(geometry, { p:[x,y,z], r:[x,y,z], s:number|[x,y,z], c:'#hex'|fn(x,y,z,nx,ny,nz)->Color, t:'fur'|'feather'|'scale'|'cloth'|cellName })
    add(gm, o = {}) {
      const p = o.p || [0, 0, 0], r = o.r || [0, 0, 0], s = o.s ?? 1;
      const sv = Array.isArray(s) ? s : [s, s, s];
      k.e.set(r[0], r[1], r[2], o.order || 'XYZ'); k.q.setFromEuler(k.e);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), k.q.clone(), new THREE.Vector3(...sv));
      if (parent) m.premultiply(parent);
      const g = gm.index ? gm.toNonIndexed() : gm.clone();
      g.applyMatrix4(m);
      const pos = g.attributes.position, nor = g.attributes.normal, n = pos.count;
      // uv into the atlas region
      const t = o.t || 'fur', uv = new Float32Array(n * 2), src = g.attributes.uv;
      if (BAND[t]) {
        const [v0, v1] = BAND[t], su = o.uvS || 1;
        for (let i = 0; i < n; i++) { uv[i * 2] = src ? src.getX(i) * su : 0.5; uv[i * 2 + 1] = v0 + (src ? (src.getY(i) * 0.94 + 0.03) : 0.5) * (v1 - v0); }
      } else {
        const u = ((CELL[t] ?? 0) + 0.5) / 8;
        for (let i = 0; i < n; i++) { uv[i * 2] = u; uv[i * 2 + 1] = CELL_V; }
      }
      // vertex colours
      const cs = new Float32Array(n * 3), fixed = typeof o.c === 'function' ? null : col(THREE, o.c || '#ffffff');
      for (let i = 0; i < n; i++) {
        const c = fixed || o.c(pos.getX(i), pos.getY(i), pos.getZ(i), nor.getX(i), nor.getY(i), nor.getZ(i));
        cs[i * 3] = c.r; cs[i * 3 + 1] = c.g; cs[i * 3 + 2] = c.b;
      }
      list.push({ pos: pos.array, nor: nor.array, uv, cs });
      g.dispose();
      return api;
    },
    frame(m) { parent = m; return api; },           // m: Matrix4 or null
    geo() {
      let n = 0; for (const q of list) n += q.pos.length / 3;
      const P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), U = new Float32Array(n * 2), Cc = new Float32Array(n * 3);
      let o = 0;
      for (const q of list) { const c = q.pos.length / 3; P.set(q.pos, o * 3); Nn.set(q.nor, o * 3); U.set(q.uv, o * 2); Cc.set(q.cs, o * 3); o += c; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(Nn, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
      g.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
      g.computeBoundingSphere(); g.computeBoundingBox();
      return g;
    },
    get empty() { return list.length === 0; },
  };
  return api;
}
// helper: a Matrix4 from position + euler (+ scale)
function M4(THREE, p = [0, 0, 0], r = [0, 0, 0], s = 1) {
  const e = new THREE.Euler(r[0], r[1], r[2]), q = new THREE.Quaternion().setFromEuler(e);
  const sv = Array.isArray(s) ? s : [s, s, s];
  return new THREE.Matrix4().compose(new THREE.Vector3(...p), q, new THREE.Vector3(...sv));
}
// colour helpers returning functions for partList.add({ c })
function shadeFn(THREE, back, belly, o = {}) {
  const A = col(THREE, back), B = col(THREE, belly), P = o.patch ? col(THREE, o.patch) : null, S = o.stripe ? col(THREE, o.stripe) : null;
  const out = new THREE.Color();
  const lo = o.lo ?? -0.55, hi = o.hi ?? 0.35;
  return (x, y, z, nx, ny, nz) => {
    out.copy(B).lerp(A, sstep(lo, hi, ny));
    if (S && ny > 0.75) out.lerp(S, sstep(0.75, 0.95, ny) * 0.8);
    if (P) { const nv = noise3(x + 3.1, y * 1.3, z, o.patchScale || 3.2); if (nv > (o.patchTh ?? 0.25)) out.lerp(P, sstep(o.patchTh ?? 0.25, (o.patchTh ?? 0.25) + 0.12, nv)); }
    return out;
  };
}
// vertical gradient by height y (within [y0,y1]) a->b
function gradY(THREE, a, b, y0, y1) {
  const A = col(THREE, a), B = col(THREE, b), out = new THREE.Color();
  return (x, y) => out.copy(A).lerp(B, sstep(y0, y1, y));
}
// gradient along z (front-back)
function gradZ(THREE, a, b, z0, z1) {
  const A = col(THREE, a), B = col(THREE, b), out = new THREE.Color();
  return (x, y, z) => out.copy(A).lerp(B, sstep(z0, z1, z));
}
// mesh from partList (castShadow optional)
function meshOf(THREE, g, m, shadow = false) { const o = new THREE.Mesh(g, m); o.castShadow = shadow; return o; }

// eyes: glossy dark eye + white glint (+ optional white ring). Adds to list in current frame.
function addEyes(THREE, L, K, x, y, z, r, o = {}) {
  for (const s of [-1, 1]) {
    if (o.ring) L.add(K.sph, { p: [s * x, y, z - r * 0.15], s: r * 1.25, c: o.ring, t: 'matte' });
    L.add(K.sph, { p: [s * x, y, z], s: [r, r, r * 0.8], c: o.iris || '#141212', t: o.glow ? 'glow' : 'gloss' });
    L.add(K.sphS, { p: [s * (x + r * 0.15), y + r * 0.38, z + r * 0.62], s: r * 0.26, c: '#ffffff', t: 'gloss' });
  }
}

// =====================================================================================
//  QUADRUPED BUILDER (deer, rabbit, fox, boar, wolf, camel, elk, bears, goats, horses ...)
// =====================================================================================
// spec: see ANIMALS below. Returns geometry set per moving part (cached per kind).
function buildQuadGeo(THREE, q) {
  const K = kit3(THREE);
  const c = q.col;
  const legH = q.legH, BL = q.bodyL, BW = q.bodyW, BH = q.bodyH;
  const by = legH + BH * 0.42;                        // body centre height
  const fur = q.tex || 'fur';
  const shade = shadeFn(THREE, c.back, c.belly, { patch: c.patch, patchTh: q.patchTh, patchScale: q.patchScale, stripe: c.stripe, lo: q.shadeLo, hi: q.shadeHi });
  const geos = {};
  // ---------------- body
  {
    const L = partList(THREE);
    L.add(K.sphZ, { p: [0, by, 0], s: [BW / 2, BH / 2, BL / 2], c: shade, t: fur });
    L.add(K.sphZ, { p: [0, by + BH * 0.04, BL * 0.26], s: [BW * 0.5 * (q.chest || 1.02), BH * 0.52 * (q.chest || 1.02), BL * 0.3], c: shade, t: fur });   // chest/shoulders
    L.add(K.sphZ, { p: [0, by + BH * 0.02, -BL * 0.27], s: [BW * 0.5 * (q.rump || 1), BH * 0.5 * (q.rump || 1), BL * 0.28], c: shade, t: fur });             // rump
    if (q.hump) L.add(K.sph, { p: [0, by + BH * 0.5, q.hump.z * BL], s: [BW * 0.33, q.hump.h, BL * 0.22], c: shade, t: fur });
    if (q.hump2) L.add(K.sph, { p: [0, by + BH * 0.42, -0.12 * BL], s: [BW * 0.3, q.hump2, BL * 0.17], c: shade, t: fur });
    if (q.bristle) for (let i = 0; i < 9; i++) { const zz = BL * (0.38 - i * 0.08); L.add(K.cone4, { p: [0, by + BH * 0.5 - Math.abs(zz) * 0.12, zz], r: [-0.5, 0, 0], s: [0.04 * BH * 2, BH * 0.22, 0.05], c: q.bristle, t: q.bristleT || 'fur' }); }
    if (q.shoulderHump) L.add(K.sph, { p: [0, by + BH * 0.38, BL * 0.25], s: [BW * 0.34, BH * 0.32, BL * 0.2], c: shade, t: fur });
    // thighs/shoulder muscles blending legs into body
    for (const s of [-1, 1]) {
      L.add(K.sphZ, { p: [s * BW * 0.3, by - BH * 0.08, -BL * 0.3], s: [BW * 0.22, BH * 0.42 * (q.thigh || 1), BL * 0.2 * (q.thigh || 1)], c: shade, t: fur });
      L.add(K.sphZ, { p: [s * BW * 0.3, by - BH * 0.08, BL * 0.3], s: [BW * 0.2, BH * 0.36, BL * 0.15], c: shade, t: fur });
    }
    if (q.mane) {   // horse mane runs up the neck; built in the head part instead (it moves with the neck)
    }
    if (q.saddleSpot) { /* nothing on the body: saddle is its own mesh */ }
    geos.body = L.geo();
  }
  // ---------------- neck + head (one moving part, pivot at the neck base)
  const NP = [0, by + BH * 0.18, BL * 0.4];               // neck pivot
  const na = q.neckA ?? 0.9;                              // angle from vertical (0 = straight up)
  const nd = [0, Math.cos(na), Math.sin(na)];
  const nl = q.neckL;
  const HC = [0, nd[1] * nl, nd[2] * nl];                  // head centre rel pivot
  {
    const L = partList(THREE);
    const neckShade = shadeFn(THREE, c.neck || c.back, c.throat || c.belly, { patch: c.patch, patchTh: q.patchTh, patchScale: q.patchScale, lo: -0.6, hi: 0.5 });
    if (nl > 0.02) {
      const steps = 4;
      for (let i = 0; i <= steps; i++) {
        const f = i / steps, rr = lerp(q.neckR * 1.15, q.neckR * 0.8, f);
        L.add(K.sphZ, { p: [0, nd[1] * nl * f, nd[2] * nl * f], r: [-na + Math.PI / 2 * 0.0, 0, 0], s: [rr * (q.neckW || 1), rr * 1.15, rr * 1.15], c: neckShade, t: fur });
      }
    }
    if (q.mane) {   // a crest of hair along the top of the neck + forelock
      for (let i = 0; i < 9; i++) {
        const f = i / 8, px = 0, py = nd[1] * nl * f + q.neckR * 0.95, pz = nd[2] * nl * f - q.neckR * 0.45 - (1 - f) * 0.04;
        L.add(K.sphZ, { p: [px, py, pz], r: [na - 0.2, 0, 0], s: [0.05, q.neckR * 0.55, 0.13], c: c.mane, t: 'fur' });
      }
    }
    if (q.neckRuff) L.add(K.sphZ, { p: [0, nd[1] * nl * 0.3 - q.neckR * 0.1, nd[2] * nl * 0.3 + 0.02], s: [q.neckR * 1.5, q.neckR * 1.6, q.neckR * 1.4], c: c.ruff || c.back, t: 'fur' });
    // ---- head in head space: origin = head centre, looking +z, pitched by headPitch
    const hp = q.headPitch ?? 0.25;
    L.frame(M4(THREE, HC, [hp, 0, 0]));
    const hl = q.headL, hw = q.headW, hh = q.headH;
    const headShade = shadeFn(THREE, c.head || c.back, c.cheek || c.belly, { lo: -0.7, hi: 0.4, patch: c.blaze ? null : null });
    L.add(K.sphZ, { p: [0, 0, 0], s: [hw / 2, hh / 2, hl * 0.32], c: headShade, t: fur });             // skull
    // snout / muzzle
    const sl = q.snoutL, sw = q.snoutW ?? hw * 0.55, sh = q.snoutH ?? hh * 0.6;
    const sy = q.snoutY ?? -hh * 0.12;
    L.add(K.sphZ, { p: [0, sy, hl * 0.22 + sl * 0.35], s: [sw / 2, sh / 2, sl * 0.62], c: gradZ(THREE, c.head || c.back, c.muzzle || c.head || c.back, hl * 0.1, hl * 0.22 + sl * 0.8), t: fur });
    if (q.blaze) L.add(K.sphZ, { p: [0, sy + sh * 0.32, hl * 0.2 + sl * 0.3], s: [sw * 0.18, sh * 0.2, sl * 0.62], c: q.blaze, t: fur });
    const tipZ = hl * 0.22 + sl * 0.95;
    // nose
    if (q.nose === 'disc') L.add(K.cyl, { p: [0, sy, tipZ], r: [Math.PI / 2, 0, 0], s: [sw * 0.42, 0.04, sh * 0.42], c: c.nose || '#6b4a44', t: 'horn' });
    else L.add(K.sph, { p: [0, sy + sh * 0.18, tipZ - 0.01], s: [sw * 0.2, sh * 0.16, sw * 0.14], c: c.nose || '#1d1716', t: 'gloss' });
    if (q.nostrils) for (const s of [-1, 1]) L.add(K.sphS, { p: [s * sw * 0.22, sy + sh * 0.1, tipZ - 0.015], s: [sw * 0.08, sh * 0.1, 0.02], c: '#2a2220', t: 'dark' });
    // mouth line (soft darker strip under the snout)
    L.add(K.sphZ, { p: [0, sy - sh * 0.38, hl * 0.22 + sl * 0.45], s: [sw * 0.38, sh * 0.1, sl * 0.45], c: c.mouth || c.muzzle || c.belly, t: fur });
    // cheeks
    if (q.cheeks) for (const s of [-1, 1]) L.add(K.sph, { p: [s * hw * 0.32, -hh * 0.12, hl * 0.12], s: [hw * 0.2, hh * 0.25, hl * 0.2], c: c.cheek || c.belly, t: fur });
    // eyes
    const ey = q.eyeY ?? hh * 0.12, ez = q.eyeZ ?? hl * 0.18, ex = q.eyeX ?? hw * 0.42, er = q.eyeR ?? hw * 0.12;
    addEyes(THREE, L, K, ex, ey, ez, er, { glow: q.glowEyes, iris: q.glowEyes ? q.glowEyes : '#141212', ring: q.eyeRing });
    // ears
    const E = q.ears;
    if (E) for (const s of [-1, 1]) {
      const ex0 = s * hw * (E.x ?? 0.3), ey0 = hh * (E.y ?? 0.42), ez0 = -hl * (E.z ?? 0.08);
      const spread = E.a ?? 0.35, back = E.back ?? 0.25;
      if (E.t === 'round') {
        L.add(K.sph, { p: [ex0, ey0, ez0], s: [E.w, E.l, E.w * 0.45], r: [0, 0, -s * spread], c: c.ear || c.back, t: fur });
        L.add(K.sph, { p: [ex0 * 1.0, ey0, ez0 + E.w * 0.25], s: [E.w * 0.6, E.l * 0.6, E.w * 0.2], r: [0, 0, -s * spread], c: c.earIn || '#3a2c28', t: 'soft' });
      } else if (E.t === 'droop') {
        L.add(K.sph, { p: [ex0 + s * E.l * 0.4, ey0 - E.l * 0.2, ez0], s: [E.l * 0.5, E.w * 0.3, E.w], r: [0, 0, -s * 0.6], c: c.ear || c.back, t: fur });
      } else {   // point / long / horse
        const tilt = [-back, 0, -s * spread];
        L.add(K.cone, { p: [ex0 + s * Math.sin(spread) * E.l * 0.5, ey0 + Math.cos(spread) * E.l * 0.5, ez0 - Math.sin(back) * E.l * 0.5], r: tilt, s: [E.w, E.l, E.w * 0.42], c: c.ear || c.back, t: fur });
        L.add(K.cone, { p: [ex0 + s * Math.sin(spread) * E.l * 0.45, ey0 + Math.cos(spread) * E.l * 0.45, ez0 - Math.sin(back) * E.l * 0.45 + E.w * 0.2], r: tilt, s: [E.w * 0.6, E.l * 0.8, E.w * 0.2], c: c.earIn || '#e8c8c0', t: 'soft' });
        if (c.earTip) L.add(K.cone, { p: [ex0 + s * Math.sin(spread) * E.l * 0.86, ey0 + Math.cos(spread) * E.l * 0.86, ez0 - Math.sin(back) * E.l * 0.86], r: tilt, s: [E.w * 0.34, E.l * 0.3, E.w * 0.2], c: c.earTip, t: fur });
      }
    }
    // horns / antlers / tusks / beard
    if (q.antlers) {
      const A = q.antlers, hc = A.c || '#cdb894';
      for (const s of [-1, 1]) {
        const base = [s * hw * 0.22, hh * 0.45, -hl * 0.05];
        const beam = (p0, dir, len, r0) => { const mid = [p0[0] + dir[0] * len / 2, p0[1] + dir[1] * len / 2, p0[2] + dir[2] * len / 2];
          const yaw = Math.atan2(dir[0], dir[1]), pitch = Math.atan2(dir[2], Math.hypot(dir[0], dir[1]));
          L.add(K.cylT, { p: mid, r: [pitch, 0, -yaw], order: 'ZXY', s: [r0, len, r0], c: hc, t: 'horn' });
          return [p0[0] + dir[0] * len, p0[1] + dir[1] * len, p0[2] + dir[2] * len]; };
        const n = (v) => { const l = Math.hypot(...v); return v.map(x => x / l); };
        let p = beam(base, n([s * 0.55, 1, -0.35]), A.l * 0.45, A.r);
        const t1 = beam(p, n([s * 0.1, 0.6, 1]), A.l * 0.28, A.r * 0.7);
        p = beam(p, n([s * 0.7, 1, -0.25]), A.l * 0.4, A.r * 0.85);
        beam(p, n([s * 0.1, 0.9, 0.8]), A.l * 0.26, A.r * 0.6);
        p = beam(p, n([s * 0.3, 1, -0.5]), A.l * 0.32, A.r * 0.7);
        beam(p, n([s * 0.6, 0.8, 0.3]), A.l * 0.2, A.r * 0.5);
        if (A.palm) L.add(K.sph, { p: [base[0] + s * A.l * 0.55, base[1] + A.l * 0.62, base[2] - A.l * 0.2], r: [0.4, 0, s * 0.9], s: [A.l * 0.36, 0.035, A.l * 0.2], c: hc, t: 'horn' });
        void t1;
      }
    }
    if (q.horns) {      // curved goat/ram horns: a chain of tapering spheres
      const H = q.horns;
      for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
        const f = i / 8, ang = f * (H.curl || 2.4);
        const px = s * (hw * 0.22 + f * H.l * 0.25), py = hh * 0.42 + Math.sin(ang) * H.l * 0.4, pz = -hl * 0.05 - (1 - Math.cos(ang)) * H.l * 0.35 - f * 0.02;
        L.add(K.sph, { p: [px, py, pz], s: lerp(H.r, H.r * 0.35, f), c: f > 0.8 && H.tip ? H.tip : H.c, t: f > 0.8 && H.tipGlow ? 'glow' : 'horn' });
      }
    }
    if (q.tusks) for (const s of [-1, 1]) L.add(K.cone, { p: [s * sw * 0.42, sy + sh * 0.15, tipZ - sl * 0.25], r: [-0.5, 0, s * 0.5], s: [0.022 * q.tusks, 0.13 * q.tusks, 0.022 * q.tusks], c: q.tuskC || '#f3ead6', t: q.tuskGlow ? 'glow' : 'horn' });
    if (q.beard) L.add(K.cone, { p: [0, sy - sh * 0.7, hl * 0.2 + sl * 0.4], r: [Math.PI - 0.25, 0, 0], s: [0.035, q.beard, 0.035], c: c.beard || c.belly, t: 'fur' });
    if (q.mane) { // forelock
      L.add(K.sphZ, { p: [0, hh * 0.45, hl * 0.02], r: [0.6, 0, 0], s: [0.06, 0.05, hl * 0.2], c: c.mane, t: 'fur' });
    }
    if (q.headExtra) q.headExtra(L, K, { hl, hw, hh, sl, sw, sh, sy, tipZ });
    L.frame(null);
    geos.head = L.geo();
    // graze angle: rotate the neck pivot down until the nose is at the ground
    const tip = new THREE.Vector3(0, sy, tipZ).applyMatrix4(M4(THREE, HC, [hp, 0, 0]));
    let ga = 0;
    for (let a = 0; a < 1.7; a += 0.02) { const y = tip.y * Math.cos(a) - tip.z * Math.sin(a); ga = a; if (NP[1] + y < 0.06) break; }
    geos.grazeA = ga;
  }
  // ---------------- tail (pivot at the rump)
  const TP = [0, by + BH * (q.tailY ?? 0.22), -BL * 0.5];
  {
    const T = q.tail || { t: 'stub', l: 0.08, r: 0.05 };
    const L = partList(THREE);
    const tc = c.tail || c.back;
    if (T.t === 'bush') {     // fox / wolf: thick fluffy tail with a pale tip
      for (let i = 0; i < 6; i++) { const f = i / 5; L.add(K.sphZ, { p: [0, -f * T.l * 0.35, -f * T.l * 0.9 - T.r * 0.4], r: [-0.35, 0, 0], s: [T.r * (0.6 + Math.sin(f * 3) * 0.5), T.r * (0.65 + Math.sin(f * 3) * 0.5), T.l * 0.22], c: f > 0.8 && c.tailTip ? c.tailTip : tc, t: 'fur' }); }
    } else if (T.t === 'puff') {
      L.add(K.sph, { p: [0, 0, -T.r * 0.5], s: T.r, c: c.tailTip || tc, t: 'fur' });
    } else if (T.t === 'horse') {
      for (let i = 0; i < 6; i++) { const f = i / 5; L.add(K.sphZ, { p: [0, -f * T.l * 0.85, -T.r - f * T.l * 0.28], r: [-1.25 + f * 0.25, 0, 0], s: [T.r * (1 - f * 0.25), T.r * (0.9 - f * 0.2), T.l * 0.2], c: tc, t: 'fur' }); }
    } else if (T.t === 'thin') {   // tufted thin tail (camel, lion-ish) / rat-like
      L.add(K.cylB, { p: [0, -T.l * 0.45, -0.05], r: [0.35, 0, 0], s: [T.r, T.l, T.r], c: tc, t: 'fur' });
      if (T.tuft) L.add(K.sphZ, { p: [0, -T.l * 0.92, -0.05 - T.l * 0.3], s: [T.r * 2, T.r * 3, T.r * 2], c: c.tailTip || tc, t: 'fur' });
    } else if (T.t === 'curl') {   // pig curl
      for (let i = 0; i < 6; i++) { const a = i / 5 * 4.5; L.add(K.sph, { p: [Math.sin(a) * 0.03, -0.02 + Math.cos(a) * 0.03, -0.02 - i * 0.012], s: T.r, c: tc, t: 'fur' }); }
      if (T.tuft) L.add(K.sph, { p: [0, -0.06, -0.09], s: T.r * 1.6, c: c.tailTip || tc, t: 'fur' });
    } else {   // stub / deer flag
      L.add(K.sphZ, { p: [0, -T.l * 0.2, -T.l * 0.4], r: [-0.4, 0, 0], s: [T.r, T.r * 0.9, T.l * 0.6], c: tc, t: 'fur' });
      if (c.tailUnder) L.add(K.sphZ, { p: [0, -T.l * 0.3, -T.l * 0.3], r: [-0.4, 0, 0], s: [T.r * 0.8, T.r * 0.6, T.l * 0.5], c: c.tailUnder, t: 'fur' });
    }
    geos.tail = L.geo();
  }
  // ---------------- legs (1 or 2 segments)
  const legTop = legH + BH * 0.12;
  const two = q.legSeg === 2;
  const legDefs = [];
  for (const [front, s] of [[1, -1], [1, 1], [0, -1], [0, 1]]) {
    const x = s * BW * (q.legX ?? 0.3), z = (front ? 1 : -1) * BL * (q.legZ ?? 0.31);
    legDefs.push({ front, s, x, z });
  }
  const lr = q.legR, footC = c.foot || c.leg || c.back;
  const legShade = (front) => gradY(THREE, c.sock || c.legLow || c.leg || c.back, c.leg || c.back, 0.0, legTop * (q.sockH ?? 0.45));
  const foot = (L, y, front) => {
    if (q.foot === 'hoof') L.add(K.cylB, { p: [0, y + 0.045, 0.01], s: [lr * 1.05, 0.09, lr * 1.15], c: footC, t: 'horn' });
    else if (q.foot === 'paw') L.add(K.sph, { p: [0, y + lr * 0.55, lr * 0.45], s: [lr * 1.15, lr * 0.65, lr * 1.5], c: footC, t: 'fur' });
    else if (q.foot === 'bigpaw') L.add(K.sph, { p: [0, y + lr * 0.5, lr * 0.5], s: [lr * 1.2, lr * 0.6, lr * 1.6], c: footC, t: 'fur' });
    else if (q.foot === 'pad') L.add(K.sph, { p: [0, y + lr * 0.4, lr * 0.5], s: [lr * 1.5, lr * 0.5, lr * 1.8], c: footC, t: 'soft' });
  };
  geos.legs = [];
  for (const d of legDefs) {
    const sh = legShade(d.front);
    const top = legTop, total = top;
    const k = d.front ? (q.legFrontK ?? 0.5) : (q.legHindK ?? 0.52);
    const thick = d.front ? 1 : (q.hindThick || 1.1);
    if (!two) {
      const L = partList(THREE);
      L.add(K.cylT, { p: [0, -total / 2 + 0.02, 0], s: [lr * thick * 0.9, total, lr * thick * 0.9], c: (x, y, z, nx, ny, nz) => sh(x, y + top), t: 'fur' });
      L.add(K.sph, { p: [0, 0, 0], s: [lr * 1.5 * thick, lr * 2.2, lr * 1.8 * thick], c: (x, y) => sh(0, y + top), t: 'fur' });
      foot(L, -total, d.front);
      geos.legs.push({ upper: L.geo(), lower: null, x: d.x, y: top, z: d.z, front: d.front, s: d.s, L1: total, L2: 0 });
    } else {
      const L1 = total * k, L2 = total - L1;
      const U = partList(THREE);
      U.add(K.cylT, { p: [0, -L1 / 2, 0], r: [0, 0, 0], s: [lr * 1.25 * thick, L1 + lr, lr * 1.35 * thick], c: (x, y) => sh(0, y + top), t: 'fur' });
      U.add(K.sph, { p: [0, 0, 0], s: [lr * 1.6 * thick, lr * 2.6, lr * 2.1 * thick], c: (x, y) => sh(0, y + top), t: 'fur' });
      const Lw = partList(THREE);
      Lw.add(K.sph, { p: [0, 0, 0], s: lr * 0.95, c: (x, y) => sh(0, y + top - L1), t: 'fur' });     // knee
      Lw.add(K.cylB, { p: [0, -L2 / 2, 0], s: [lr * 0.82, L2, lr * 0.82], c: (x, y) => sh(0, y + top - L1), t: 'fur' });
      foot(Lw, -L2, d.front);
      if (q.feathers) Lw.add(K.cylB, { p: [0, -L2 + 0.12, 0.0], s: [lr * 1.25, 0.14, lr * 1.3], c: q.feathers, t: 'fur' });   // fluffy fetlocks
      geos.legs.push({ upper: U.geo(), lower: Lw.geo(), x: d.x, y: top, z: d.z, front: d.front, s: d.s, L1, L2 });
    }
  }
  geos.NP = NP; geos.TP = TP; geos.by = by;
  return geos;
}

// make a quadruped instance from cached geometry
function makeQuad(THREE, geos, material, q) {
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  const body = meshOf(THREE, geos.body, material, true); inner.add(body);
  const neck = new THREE.Group(); neck.position.set(...geos.NP); neck.rotation.order = 'YXZ'; inner.add(neck);
  const head = meshOf(THREE, geos.head, material, true); neck.add(head);
  const tail = new THREE.Group(); tail.position.set(...geos.TP); inner.add(tail);
  tail.add(meshOf(THREE, geos.tail, material));
  const legs = geos.legs.map(d => {
    const up = new THREE.Group(); up.position.set(d.x, d.y, d.z); inner.add(up);
    up.add(meshOf(THREE, d.upper, material));
    let low = null;
    if (d.lower) { low = new THREE.Group(); low.position.y = -d.L1; up.add(low); low.add(meshOf(THREE, d.lower, material)); }
    return { up, low, front: d.front, s: d.s, len: d.L1 + d.L2 };
  });
  const parts = { body, neck, head, tail, legs, grazeA: geos.grazeA, neckRest: 0, legH: q.legH, hop: !!q.hop, kind: 'quad' };
  return { g, inner, parts };
}

// =====================================================================================
//  QUADRUPED ANIMATION (walk / trot / gallop blend, hop for rabbits, graze, attack, death)
// =====================================================================================
// a = { inner, parts, t, spd (m/s ground speed), gait 0..1 (0 walk, .5 trot, 1 gallop), graze 0..1, look (yaw for head),
//       lookP (pitch), wind 0..1, strike > 0, dead 0..1, phase }
const GAITS = {  // phase offsets for legs [LF, RF, LH, RH]
  walk: [0.0, 0.5, 0.75, 0.25], trot: [0.0, 0.5, 0.5, 0.0], gallop: [0.55, 0.65, 0.0, 0.1],
};
function animQuad(a, dt) {
  const P = a.parts, legH = P.legH;
  const g = a.gait || 0, mv = clamp(a.spd / Math.max(0.3, legH * 1.2), 0, 1);
  a.mv = ease(a.mv || 0, mv, dt, 6);
  const stride = legH * (2.2 + 1.8 * g) * (P.hop ? 1.4 : 1);
  a.phase = (a.phase || 0) + dt * (a.spd / stride);
  const off = g < 0.5 ? GAITS.walk.map((w, i) => lerp(w, GAITS.trot[i], g * 2)) : GAITS.trot.map((w, i) => lerp(w, GAITS.gallop[i], (g - 0.5) * 2));
  const amp = lerp(0.32, 0.72, g) * a.mv, kneeAmp = lerp(0.5, 1.15, g) * a.mv;
  const order = [0, 1, 2, 3];       // legs array is [LF, RF, LH, RH]
  if (P.hop) {
    // rabbits/hares: hind legs together, front legs together, body arcs
    const ph = a.phase * TAU, up = Math.max(0, Math.sin(ph));
    a.inner.position.y = up * legH * 0.9 * a.mv;
    a.inner.rotation.x = -Math.cos(ph) * 0.25 * a.mv;
    for (const L of P.legs) {
      const sw = L.front ? Math.sin(ph + 0.6) * 0.7 : -Math.sin(ph) * 0.9;
      L.up.rotation.x = sw * a.mv;
    }
  } else {
    for (const i of order) {
      const L = P.legs[i], ph = (a.phase + off[i]) * TAU, s = Math.sin(ph), cs = Math.cos(ph);
      L.up.rotation.x = -s * amp;
      if (L.low) L.low.rotation.x = (L.front ? 1 : -0.8) * Math.max(0, cs) * kneeAmp + (L.front ? 0 : -0.05);
      else L.up.rotation.x -= Math.max(0, cs) * 0.12 * a.mv;
    }
    const bob = Math.abs(Math.sin(a.phase * TAU * 2)) * lerp(0.025, 0.06, g) * legH * a.mv;
    a.inner.position.y = bob + (g > 0.6 ? Math.sin(a.phase * TAU) * 0.05 * legH * a.mv : 0);
    a.inner.rotation.x = g > 0.6 ? Math.sin(a.phase * TAU + 1) * 0.07 * a.mv : 0;
  }
  // breathing
  const br = 1 + Math.sin(a.t * 2.2) * 0.012;
  P.body.scale.set(br, br, 1);
  // neck / head: graze, look, bob, wind-up
  const gz = a.graze || 0, chew = gz > 0.8 ? Math.sin(a.t * 9) * 0.04 : 0;
  const nod = a.mv * Math.sin(a.phase * TAU * 2) * lerp(0.05, 0.12, g);
  const wind = a.wind || 0;
  let pitch = gz * P.grazeA + chew + nod + wind * 0.35 - (a.alert || 0) * 0.25 + (a.lookP || 0);
  P.neck.rotation.x = ease(P.neck.rotation.x, pitch, dt, 7);
  P.neck.rotation.y = ease(P.neck.rotation.y, clamp(a.look || 0, -0.9, 0.9) * (1 - gz), dt, 4);
  // tail swish
  P.tail.rotation.y = Math.sin(a.t * (a.mv > 0.5 ? 9 : 2.3)) * (a.mv > 0.5 ? 0.25 : 0.35);
  P.tail.rotation.x = -g * 0.6 * a.mv - (a.tailUp || 0);
  // attack: crouch during wind-up, lunge on strike
  a.inner.position.z = (a.strike > 0 ? 0.35 * legH : 0) - wind * 0.15 * legH;
  deathPose(a, dt);
}
function deathPose(a, dt) {
  if (a.dead > 0) {
    const f = sstep(0, 1, a.dead / 0.55);
    a.inner.rotation.z = f * 1.45;
    a.inner.position.y = Math.max(a.inner.position.y * (1 - f), 0) + f * (a.lieY || 0);
  }
}

// =====================================================================================
//  BIRDS (owl, vulture) and BATS — flying creatures
// =====================================================================================
function buildBirdGeo(THREE, b) {
  const K = kit3(THREE), c = b.col, geos = {};
  const shade = shadeFn(THREE, c.back, c.belly, { lo: -0.8, hi: 0.4 });
  // body: upright egg; pivot at ground between feet. Flight pose rotates inner.
  {
    const L = partList(THREE);
    const H = b.bodyH, W = b.bodyW;
    L.add(K.sph, { p: [0, b.legL + H * 0.5, 0], s: [W / 2, H / 2, W * 0.48], c: b.bat ? shade : shadeFn(THREE, c.back, c.belly, { lo: -0.3, hi: 0.9 }), t: b.bat ? 'fur' : 'feather', uvS: 2 });
    if (!b.bat) {
      // chest bib + tail fan
      L.add(K.sph, { p: [0, b.legL + H * 0.42, W * 0.2], s: [W * 0.38, H * 0.38, W * 0.3], c: c.belly, t: 'feather', uvS: 2 });
      L.add(K.cone, { p: [0, b.legL + H * 0.15, -W * 0.48], r: [-2.2, 0, 0], s: [W * 0.32, H * 0.55, 0.05], c: c.tail || c.back, t: 'feather', uvS: 2 });
      for (const s of [-1, 1]) {   // feet + legs
        L.add(K.cyl, { p: [s * W * 0.18, b.legL * 0.5, 0], s: [0.02 * b.s, b.legL, 0.02 * b.s], c: c.leg || '#c9a84a', t: 'horn' });
        for (const a of [-0.5, 0, 0.5]) L.add(K.cone, { p: [s * W * 0.18 + Math.sin(a) * 0.04 * b.s, 0.012, Math.cos(a) * 0.04 * b.s], r: [Math.PI / 2, 0, -a], s: [0.012 * b.s, 0.08 * b.s, 0.012 * b.s], c: c.claw || '#3a3430', t: 'horn' });
      }
    } else {
      for (const s of [-1, 1]) L.add(K.cone, { p: [s * W * 0.2, b.legL * 0.4, -W * 0.1], r: [0.4, 0, 0], s: [0.015, b.legL, 0.015], c: c.leg || '#2a2422', t: 'horn' });
    }
    if (b.neckRuff) L.add(K.torus, { p: [0, b.legL + H * 0.95, 0], r: [Math.PI / 2, 0, 0], s: [W * 0.3, W * 0.3, W * 0.5], c: b.neckRuff, t: 'feather' });
    geos.body = L.geo();
  }
  // head (pivot at neck top)
  geos.HP = [0, b.legL + b.bodyH * (b.bat ? 0.9 : 0.96), b.headZ ?? 0.0];
  {
    const L = partList(THREE), r = b.headR;
    if (b.neckL) {  // vulture: bare long neck
      L.add(K.cylT, { p: [0, b.neckL * 0.5, 0.03], r: [0.35, 0, 0], s: [0.05 * b.s, b.neckL, 0.05 * b.s], c: c.neck || '#d9a8a0', t: 'soft' });
    }
    const hy = (b.neckL || 0) + r * 0.85, hz = (b.neckL ? 0.12 * b.s : 0);
    L.add(K.sph, { p: [0, hy, hz], s: [r * (b.headWide || 1), r * 0.95, r * 0.95], c: c.head || c.back, t: b.bat ? 'fur' : (b.neckL ? 'soft' : 'feather'), uvS: 2 });
    if (b.disc) L.add(K.sph, { p: [0, hy - r * 0.05, hz + r * 0.42], s: [r * 0.95, r * 0.8, r * 0.5], c: b.disc, t: 'feather', uvS: 3 });
    // beak / snout
    if (!b.bat) L.add(K.cone, { p: [0, hy - r * 0.2, hz + r * (b.disc ? 0.95 : 1.05)], r: [Math.PI / 2 + 0.5, 0, 0], s: [r * 0.18, r * (b.beakL || 0.5), r * 0.2], c: c.beak || '#3a3430', t: 'horn' });
    else L.add(K.sph, { p: [0, hy - r * 0.2, hz + r * 0.8], s: [r * 0.4, r * 0.32, r * 0.4], c: c.snout || c.head, t: 'soft' });
    addEyes(THREE, L, K, r * (b.eyeX || 0.38), hy + r * 0.12, hz + r * 0.8, r * (b.eyeR || 0.22), { glow: b.glowEyes, iris: b.glowEyes || (b.iris || '#141212'), ring: b.eyeRing });
    if (b.tufts) for (const s of [-1, 1]) L.add(K.cone, { p: [s * r * 0.55, hy + r * 0.9, hz], r: [-0.2, 0, -s * 0.35], s: [r * 0.22, r * 0.6, r * 0.1], c: c.back, t: 'feather' });
    if (b.bat) for (const s of [-1, 1]) {
      L.add(K.cone, { p: [s * r * 0.55, hy + r * 0.95, hz - r * 0.1], r: [-0.15, 0, -s * 0.35], s: [r * 0.38, r * 1.1, r * 0.18], c: c.head || c.back, t: 'fur' });
      L.add(K.cone, { p: [s * r * 0.55, hy + r * 0.9, hz - r * 0.02], r: [-0.15, 0, -s * 0.35], s: [r * 0.22, r * 0.8, r * 0.08], c: c.earIn || '#8a5a5a', t: 'soft' });
    }
    if (b.collar) L.add(K.torus, { p: [0, 0.02, 0], r: [Math.PI / 2, 0, 0], s: [b.headR * 1.0, b.headR * 1.0, b.headR * 1.3], c: b.collar, t: 'feather' });
    geos.head = L.geo();
  }
  // wings: inner + outer per side, pivot at the shoulder, wing spreads along +x (right) / -x (left)
  geos.WP = [b.bodyW * 0.42, b.legL + b.bodyH * 0.72, 0.0];
  geos.wings = [];
  for (const s of [-1, 1]) {
    const Wi = partList(THREE), Wo = partList(THREE), span = b.span / 2, half = span * 0.5;
    const wc = c.wing || c.back;
    if (!b.bat) {
      Wi.add(K.sph, { p: [s * half * 0.5, 0, -b.chord * 0.25], s: [half * 0.55, 0.035 * b.s, b.chord * 0.55], c: wc, t: 'feather', uvS: 2 });
      Wo.add(K.sph, { p: [s * half * 0.5, 0, -b.chord * 0.3], s: [half * 0.58, 0.03 * b.s, b.chord * 0.5], c: wc, t: 'feather', uvS: 2 });
      for (let i = 0; i < 5; i++) Wo.add(K.sph, { p: [s * (half * 0.75 + i * half * 0.07), 0, -b.chord * (0.25 + i * 0.1)], r: [0, s * (0.3 + i * 0.25), 0], s: [b.chord * 0.1, 0.02 * b.s, b.chord * 0.42], c: c.tip || wc, t: 'feather' });
      if (c.bar) Wi.add(K.sph, { p: [s * half * 0.5, -0.02, -b.chord * 0.62], s: [half * 0.55, 0.03 * b.s, b.chord * 0.2], c: c.bar, t: 'feather' });
    } else {
      // membrane: thin extruded shapes, scalloped trailing edge, + finger bones
      const shapeGeo = (w, h, scal) => {
        const sh = new THREE.Shape(); sh.moveTo(0, 0.02); sh.lineTo(w, 0.04);
        for (let i = 0; i < scal; i++) { const x0 = w - i * w / scal, x1 = w - (i + 1) * w / scal; sh.quadraticCurveTo((x0 + x1) / 2, -h * 0.55, x1, -h * (1 - (i + 1) / scal * 0.4) * (i === scal - 1 ? 0.5 : 1)); }
        sh.lineTo(0, -h * 0.4); sh.closePath();
        const gm = new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: false, curveSegments: 4 });
        gm.rotateX(-Math.PI / 2); gm.translate(0, 0.006, 0);
        const pa = gm.attributes.position, uvA = new Float32Array(pa.count * 2);
        for (let i = 0; i < pa.count; i++) { uvA[i * 2] = pa.getX(i) / w; uvA[i * 2 + 1] = 0.5 + pa.getZ(i) / h * 0.5; }
        gm.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
        return gm;
      };
      const gi = shapeGeo(half, b.chord, 2), go = shapeGeo(half, b.chord * 0.95, 2);
      Wi.add(gi, { s: [s, 1, 1], c: wc, t: 'leather' });
      Wo.add(go, { s: [s, 1, 1], c: wc, t: 'leather' });
      Wi.add(K.cyl, { p: [s * half * 0.5, 0.01, 0.02], r: [0, 0, Math.PI / 2], s: [0.012, half, 0.012], c: c.bone || '#2a2224', t: 'horn' });
      for (const a of [0.3, 0.75, 1.2]) Wo.add(K.cyl, { p: [s * Math.cos(a) * half * 0.5, 0.01, -Math.sin(a) * half * 0.5 * b.chord / half], r: [0, s * a, Math.PI / 2], s: [0.008, half, 0.008], c: c.bone || '#2a2224', t: 'horn' });
      gi.dispose(); go.dispose();
    }
    geos.wings.push({ s, inner: Wi.geo(), outer: Wo.geo(), half });
  }
  return geos;
}
function makeBird(THREE, geos, material, b) {
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  const tilt = new THREE.Group(); inner.add(tilt);          // pitches forward in flight (pivot at body centre)
  tilt.position.y = b.legL + b.bodyH * 0.5;
  const body = meshOf(THREE, geos.body, material, true); body.position.y = -tilt.position.y; tilt.add(body);
  const neck = new THREE.Group(); neck.position.set(geos.HP[0], geos.HP[1] - tilt.position.y, geos.HP[2]); neck.rotation.order = 'YXZ'; tilt.add(neck);
  neck.add(meshOf(THREE, geos.head, material, true));
  const wings = geos.wings.map(w => {
    const sh = new THREE.Group(); sh.position.set(w.s * geos.WP[0], geos.WP[1] - tilt.position.y, geos.WP[2]); tilt.add(sh);
    sh.add(meshOf(THREE, w.inner, material));
    const el = new THREE.Group(); el.position.x = w.s * w.half; sh.add(el);
    el.add(meshOf(THREE, w.outer, material));
    return { sh, el, s: w.s };
  });
  return { g, inner, parts: { tilt, body, neck, head: neck, wings, kind: 'bird', bat: !!b.bat, fold: b.fold ?? 1 } };
}
// a.fly 0..1 (0 = standing/perched, 1 = flying), a.flap (flap speed), a.glide 0..1
function animBird(a, dt) {
  const P = a.parts, fly = a.fly || 0;
  a.flapPh = (a.flapPh || 0) + dt * (a.flapRate || 6) * (1 - (a.glide || 0) * 0.85);
  const fp = Math.sin(a.flapPh * TAU);
  const flapAmp = (P.bat ? 0.95 : 0.75) * (1 - (a.glide || 0) * 0.85);
  for (const w of P.wings) {
    // folded on the ground: wing tucked back along the body
    const foldZ = P.bat ? -1.25 : -1.35, foldY = P.bat ? 0.25 : 1.35;
    const flyZ = fp * flapAmp + 0.05, flyY = 0;
    w.sh.rotation.z = w.s * lerp(foldZ, flyZ, fly);
    w.sh.rotation.y = w.s * lerp(foldY, flyY, fly);
    w.el.rotation.z = w.s * lerp(P.bat ? -2.2 : -0.2, Math.max(0, -fp) * 0.55 + 0.05 * fp, fly);
  }
  P.tilt.rotation.x = lerp(P.bat ? 0.25 : -0.1, P.bat ? 1.1 : 1.15, fly) + (a.dive || 0) * 0.35;
  a.inner.position.y = (a.alt || 0) + (fly > 0.5 ? fp * 0.05 : 0);
  // head: look around on the ground (owls swivel), keep level in flight
  P.neck.rotation.y = ease(P.neck.rotation.y, clamp(a.look || 0, -1.6, 1.6), dt, 4);
  P.neck.rotation.x = ease(P.neck.rotation.x, -P.tilt.rotation.x * 0.8 + (a.peck || 0), dt, 6);
  // walking hop on the ground
  if (fly < 0.1 && a.spd > 0.1) a.inner.position.y += Math.abs(Math.sin(a.t * 12)) * 0.04;
  if (a.dead > 0) { a.inner.position.y = Math.max(0, (a.alt || 0) * (1 - a.dead * 2)); P.tilt.rotation.z = sstep(0, 1, a.dead / 0.5) * 1.3; }
}

// =====================================================================================
//  LIZARDS (desert lizard, lava lizard) — low, sprawled, wiggly
// =====================================================================================
function buildLizardGeo(THREE, z) {
  const K = kit3(THREE), c = z.col, geos = {}, s = z.s;
  const shade = shadeFn(THREE, c.back, c.belly, { lo: -0.6, hi: 0.2, patch: c.spots, patchTh: 0.45, patchScale: 9 / s });
  const by = 0.14 * s;
  {
    const L = partList(THREE);
    L.add(K.sphZ, { p: [0, by, 0], s: [0.16 * s, 0.09 * s, 0.34 * s], c: shade, t: 'scale', uvS: 3 });
    L.add(K.sphZ, { p: [0, by + 0.005, 0.26 * s], s: [0.1 * s, 0.075 * s, 0.14 * s], c: shade, t: 'scale', uvS: 3 });
    if (z.spikes) for (let i = 0; i < 7; i++) L.add(K.cone4, { p: [0, by + 0.085 * s, (0.3 - i * 0.09) * s], r: [-0.3, 0, 0], s: [0.025 * s, 0.07 * s, 0.03 * s], c: z.spikeC || c.back, t: z.spikeGlow ? 'glow' : 'horn' });
    geos.body = L.geo();
  }
  geos.HP = [0, by + 0.01 * s, 0.36 * s];
  {
    const L = partList(THREE);
    L.add(K.sphZ, { p: [0, 0.01 * s, 0.08 * s], s: [0.085 * s, 0.06 * s, 0.13 * s], c: shade, t: 'scale', uvS: 2 });
    L.add(K.sphZ, { p: [0, -0.005 * s, 0.17 * s], s: [0.06 * s, 0.04 * s, 0.08 * s], c: shade, t: 'scale', uvS: 2 });
    L.add(K.sphZ, { p: [0, -0.03 * s, 0.13 * s], s: [0.065 * s, 0.012 * s, 0.11 * s], c: c.mouth || '#3a2a26', t: 'dark' });
    addEyes(THREE, L, K, 0.06 * s, 0.035 * s, 0.11 * s, 0.022 * s, { glow: z.glowEyes, iris: z.glowEyes || '#1a1410', ring: c.eyeRing });
    if (z.frill) for (const sd of [-1, 1]) L.add(K.sph, { p: [sd * 0.08 * s, 0.02 * s, 0.02 * s], r: [0, sd * 0.6, 0], s: [0.012 * s, 0.07 * s, 0.06 * s], c: z.frill, t: 'soft' });
    geos.head = L.geo();
  }
  // tail: 2 segments
  geos.TP = [0, by - 0.01 * s, -0.3 * s];
  {
    const A = partList(THREE), B = partList(THREE);
    A.add(K.cone, { p: [0, 0, -0.2 * s], r: [-Math.PI / 2, 0, 0], s: [0.085 * s, 0.42 * s, 0.06 * s], c: shade, t: 'scale', uvS: 3 });
    B.add(K.cone, { p: [0, 0, -0.18 * s], r: [-Math.PI / 2, 0, 0], s: [0.04 * s, 0.38 * s, 0.03 * s], c: z.tailTip ? gradZ(THREE, z.tailTip, c.back, -0.35 * s, 0) : shade, t: z.tailGlow ? 'glow' : 'scale', uvS: 2 });
    geos.tail1 = A.geo(); geos.tail2 = B.geo(); geos.tailL = 0.38 * s;
  }
  // legs: sprawled (out sideways then down), pivot at the hip
  geos.legs = [];
  for (const [front, sd] of [[1, -1], [1, 1], [0, -1], [0, 1]]) {
    const L = partList(THREE);
    const lx = sd * 0.12 * s, lz = (front ? 0.2 : -0.2) * s;
    L.add(K.cyl, { p: [sd * 0.06 * s, 0, 0], r: [0, 0, Math.PI / 2 + sd * 0.3], s: [0.032 * s, 0.14 * s, 0.032 * s], c: shade, t: 'scale' });
    L.add(K.cyl, { p: [sd * 0.13 * s, -by * 0.5, 0.01 * s], s: [0.026 * s, by, 0.026 * s], c: shade, t: 'scale' });
    for (const a of [-0.6, -0.2, 0.2, 0.6]) L.add(K.cone, { p: [sd * 0.13 * s + Math.sin(a) * 0.035 * s, -by + 0.006 * s, 0.01 * s + Math.cos(a) * 0.035 * s], r: [Math.PI / 2, 0, -a], s: [0.008 * s, 0.07 * s, 0.006 * s], c: c.claw || c.back, t: z.clawGlow ? 'glow' : 'horn' });
    geos.legs.push({ g: L.geo(), x: lx, y: by, z: lz, front, s: sd });
  }
  return geos;
}
function makeLizard(THREE, geos, material) {
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  const body = meshOf(THREE, geos.body, material, true); inner.add(body);
  const neck = new THREE.Group(); neck.position.set(...geos.HP); neck.rotation.order = 'YXZ'; inner.add(neck); neck.add(meshOf(THREE, geos.head, material, true));
  const t1 = new THREE.Group(); t1.position.set(...geos.TP); inner.add(t1); t1.add(meshOf(THREE, geos.tail1, material));
  const t2 = new THREE.Group(); t2.position.z = -geos.tailL; t1.add(t2); t2.add(meshOf(THREE, geos.tail2, material));
  const legs = geos.legs.map(d => { const p = new THREE.Group(); p.position.set(d.x, d.y, d.z); inner.add(p); p.add(meshOf(THREE, d.g, material)); return { up: p, front: d.front, s: d.s }; });
  return { g, inner, parts: { body, neck, head: neck, t1, t2, legs, kind: 'lizard' } };
}
function animLizard(a, dt) {
  const P = a.parts, mv = clamp(a.spd / 0.5, 0, 1);
  a.mv = ease(a.mv || 0, mv, dt, 8);
  a.phase = (a.phase || 0) + dt * a.spd * 2.4 / (a.size || 1);
  const ph = a.phase * TAU;
  for (const L of P.legs) {
    const o = (L.front ? 0 : 0.5) + (L.s > 0 ? 0.5 : 0);
    const s = Math.sin(ph + o * TAU);
    L.up.rotation.y = s * 0.6 * a.mv;
    L.up.rotation.z = Math.max(0, Math.cos(ph + o * TAU)) * 0.35 * a.mv * L.s;
  }
  a.inner.rotation.y = Math.sin(ph) * 0.12 * a.mv;
  P.t1.rotation.y = -Math.sin(ph) * 0.3 * a.mv + Math.sin(a.t * 1.3) * 0.15;
  P.t2.rotation.y = -Math.sin(ph - 1) * 0.45 * a.mv + Math.sin(a.t * 1.3 - 0.8) * 0.25;
  // head bobs (push-ups) while idle, look at player
  const push = a.mv < 0.2 ? Math.max(0, Math.sin(a.t * 3.2)) ** 8 * 0.04 : 0;
  a.inner.position.y = push + (a.strike > 0 ? 0.02 : 0);
  P.neck.rotation.y = ease(P.neck.rotation.y, clamp(a.look || 0, -0.7, 0.7), dt, 5);
  P.neck.rotation.x = ease(P.neck.rotation.x, -(a.wind || 0) * 0.5 - (a.strike > 0 ? 0.3 : 0), dt, 10);
  a.inner.position.z = (a.strike > 0 ? 0.15 * (a.size || 1) : 0);
  a.lieY = 0.05;
  deathPose(a, dt);
}

// =====================================================================================
//  BEETLE (fire beetle) — 6 legs, glossy shell, glowing belly
// =====================================================================================
function buildBeetleGeo(THREE, b) {
  const K = kit3(THREE), c = b.col, geos = {}, s = b.s;
  const by = 0.3 * s;
  {
    const L = partList(THREE);
    const shell = (x, y, z, nx, ny, nz) => { const k = Math.abs(x) < 0.02 * s && ny > 0 ? 1 : 0; const o = kit3(THREE).c; o.copy(col(THREE, c.shell)); o.lerp(col(THREE, c.shell2 || c.shell), sstep(0.2, 0.9, ny)); if (k) o.copy(col(THREE, c.seam || '#1a1010')); return o; };
    L.add(K.sphZ, { p: [0, by + 0.05 * s, -0.08 * s], s: [0.3 * s, 0.22 * s, 0.42 * s], c: shell, t: 'gloss' });
    L.add(K.sphZ, { p: [0, by - 0.04 * s, -0.08 * s], s: [0.26 * s, 0.13 * s, 0.38 * s], c: c.belly, t: b.glowBelly ? 'glow' : 'matte' });
    L.add(K.sphZ, { p: [0, by + 0.04 * s, 0.3 * s], s: [0.22 * s, 0.15 * s, 0.14 * s], c: c.shell2 || c.shell, t: 'gloss' });   // pronotum
    if (b.spots) for (const [x, z] of [[0.12, -0.05], [-0.12, -0.05], [0.14, -0.25], [-0.14, -0.25], [0.08, 0.12], [-0.08, 0.12]]) L.add(K.sph, { p: [x * s, by + 0.22 * s - Math.abs(z) * 0.12 * s, z * s], s: [0.045 * s, 0.03 * s, 0.05 * s], c: b.spots, t: b.spotGlow ? 'glow' : 'gloss' });
    geos.body = L.geo();
  }
  geos.HP = [0, by, 0.44 * s];
  {
    const L = partList(THREE);
    L.add(K.sphZ, { p: [0, 0, 0.04 * s], s: [0.13 * s, 0.1 * s, 0.1 * s], c: c.head || c.shell, t: 'gloss' });
    addEyes(THREE, L, K, 0.1 * s, 0.03 * s, 0.07 * s, 0.03 * s, { glow: b.glowEyes, iris: b.glowEyes || '#111' });
    if (b.horn) L.add(K.cone, { p: [0, 0.1 * s, 0.14 * s], r: [0.9, 0, 0], s: [0.04 * s, 0.22 * s, 0.04 * s], c: b.horn, t: b.hornGlow ? 'glow' : 'gloss' });
    for (const sd of [-1, 1]) {
      L.add(K.cyl, { p: [sd * 0.08 * s, 0.08 * s, 0.14 * s], r: [0.9, 0, -sd * 0.4], s: [0.008 * s, 0.22 * s, 0.008 * s], c: '#1a1414', t: 'horn' });
      L.add(K.cone, { p: [sd * 0.05 * s, -0.05 * s, 0.13 * s], r: [Math.PI / 2, 0, sd * 0.4], s: [0.018 * s, 0.08 * s, 0.018 * s], c: c.mandible || '#2a1a14', t: 'horn' });
    }
    geos.head = L.geo();
  }
  geos.legs = [];
  for (const [zi, z] of [[0, 0.22], [1, 0.0], [2, -0.22]]) for (const sd of [-1, 1]) {
    const L = partList(THREE);
    const splay = (zi - 1) * 0.5;
    L.add(K.cyl, { p: [sd * 0.13 * s, 0.05 * s, 0], r: [0, sd * splay, Math.PI / 2 - sd * 0.5], s: [0.025 * s, 0.3 * s, 0.025 * s], c: c.leg || c.shell, t: 'gloss' });
    L.add(K.cyl, { p: [sd * 0.27 * s, -by * 0.45, (zi - 1) * -0.06 * s], r: [-(zi - 1) * 0.3, 0, sd * 0.15], s: [0.018 * s, by * 1.05, 0.018 * s], c: c.leg || c.shell, t: 'gloss' });
    geos.legs.push({ g: L.geo(), x: sd * 0.16 * s, y: by, z: z * s, zi, s: sd });
  }
  return geos;
}
function makeBeetle(THREE, geos, material) {
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  const body = meshOf(THREE, geos.body, material, true); inner.add(body);
  const neck = new THREE.Group(); neck.position.set(...geos.HP); neck.rotation.order = 'YXZ'; inner.add(neck); neck.add(meshOf(THREE, geos.head, material));
  const legs = geos.legs.map(d => { const p = new THREE.Group(); p.position.set(d.x, d.y, d.z); inner.add(p); p.add(meshOf(THREE, d.g, material)); return { up: p, zi: d.zi, s: d.s }; });
  return { g, inner, parts: { body, neck, head: neck, legs, kind: 'beetle' } };
}
function animBeetle(a, dt) {
  const P = a.parts, mv = clamp(a.spd / 0.4, 0, 1);
  a.mv = ease(a.mv || 0, mv, dt, 8);
  a.phase = (a.phase || 0) + dt * a.spd * 2.2;
  const ph = a.phase * TAU;
  for (const L of P.legs) {
    const tri = ((L.zi % 2) === (L.s > 0 ? 1 : 0)) ? 0 : Math.PI;   // alternating tripods
    L.up.rotation.y = Math.sin(ph + tri) * 0.4 * a.mv;
    L.up.rotation.z = Math.max(0, Math.cos(ph + tri)) * 0.25 * a.mv * L.s;
  }
  a.inner.position.y = Math.abs(Math.sin(ph * 2)) * 0.015 * a.mv + (a.strike > 0 ? 0.04 : 0);
  a.inner.rotation.x = -(a.wind || 0) * 0.18 + (a.strike > 0 ? 0.12 : 0);
  P.neck.rotation.y = ease(P.neck.rotation.y, clamp(a.look || 0, -0.5, 0.5), dt, 5);
  P.neck.rotation.x = Math.sin(a.t * 2) * 0.05;
  P.body.scale.y = 1 + Math.sin(a.t * 3) * 0.015;
  a.inner.position.z = a.strike > 0 ? 0.2 : 0;
  a.lieY = 0.1;
  deathPose(a, dt);
}
// =====================================================================================
//  ANIMAL SPECS (look) + DEFS (stats)
// =====================================================================================
const GEO_CACHE = new Map();
function cachedGeo(key, make) { let g = GEO_CACHE.get(key); if (!g) { g = make(); GEO_CACHE.set(key, g); } return g; }
const NIGHT_EYE = 0.9;     // emissive strength of glowing eyes at night

// ---- quadruped looks
const Q = {};
Q.rabbit = { legH: 0.08, bodyL: 0.3, bodyW: 0.19, bodyH: 0.21, rump: 1.15, chest: 0.95, neckL: 0.03, neckR: 0.06, neckA: 0.4, headPitch: 0.2,
  headL: 0.15, headW: 0.12, headH: 0.11, snoutL: 0.05, snoutW: 0.07, snoutH: 0.06, snoutY: -0.015, cheeks: true, eyeR: 0.018, eyeX: 0.052, eyeZ: 0.02,
  ears: { t: 'long', l: 0.13, w: 0.032, a: 0.12, back: 0.35, x: 0.2, y: 0.4 }, tail: { t: 'puff', r: 0.045 }, legR: 0.026, foot: 'pad', hop: true, hindThick: 1.7, thigh: 1.25,
  col: { back: '#9a7d60', belly: '#eadfcc', cheek: '#e8dccb', muzzle: '#d9cab4', nose: '#c98a8a', ear: '#8e735a', earIn: '#e3b6ac', tail: '#f5efe6', tailTip: '#f8f4ee', leg: '#8e735a', foot: '#e8dccb' } };
Q.snowhare = { ...Q.rabbit, ears: { ...Q.rabbit.ears, l: 0.15 },
  col: { back: '#f3f3f1', belly: '#ffffff', cheek: '#ffffff', muzzle: '#f4f1ec', nose: '#b98080', ear: '#f0efec', earIn: '#ecc6c0', earTip: '#2a2626', tail: '#ffffff', tailTip: '#ffffff', leg: '#eeeeec', foot: '#ffffff' } };
Q.deer = { legH: 0.6, bodyL: 0.95, bodyW: 0.34, bodyH: 0.42, neckL: 0.36, neckR: 0.085, neckA: 0.45, headPitch: 0.55, headL: 0.25, headW: 0.14, headH: 0.14,
  snoutL: 0.16, snoutW: 0.085, snoutH: 0.08, eyeR: 0.02, ears: { t: 'point', l: 0.14, w: 0.05, a: 1.05, back: 0.05, y: 0.35 },
  tail: { t: 'stub', l: 0.13, r: 0.05 }, legR: 0.03, legSeg: 2, foot: 'hoof', sockH: 0.25, antlers: { l: 0.42, r: 0.016, c: '#d8c6a2' },
  col: { back: '#a86f45', belly: '#efe3cf', throat: '#f2e8d9', neck: '#a26a42', muzzle: '#cdb59a', nose: '#1d1716', leg: '#9c6640', sock: '#7a5034', foot: '#2e2420', ear: '#a0704a', earIn: '#eedad0', tail: '#8a5a38', tailUnder: '#ffffff', cheek: '#e8d8c4' } };
Q.fox = { legH: 0.22, bodyL: 0.55, bodyW: 0.2, bodyH: 0.22, neckL: 0.1, neckR: 0.07, neckA: 0.75, headPitch: 0.12, headL: 0.16, headW: 0.16, headH: 0.12,
  snoutL: 0.13, snoutW: 0.06, snoutH: 0.05, snoutY: -0.02, cheeks: true, eyeR: 0.017, ears: { t: 'point', l: 0.1, w: 0.045, a: 0.28, back: 0.05, x: 0.3 },
  tail: { t: 'bush', l: 0.42, r: 0.075 }, legR: 0.022, foot: 'paw', sockH: 0.55,
  col: { back: '#d4662a', belly: '#f6eee4', cheek: '#f8f2ea', muzzle: '#e9d9c6', head: '#d06228', nose: '#1a1414', ear: '#c85a22', earIn: '#f0e4da', earTip: '#2a1e18', leg: '#bd5a24', sock: '#2a1e18', foot: '#2a1e18', tail: '#d06a30', tailTip: '#fbf6ef', throat: '#f6eee4' } };
Q.arcticfox = { ...Q.fox, ears: { t: 'point', l: 0.075, w: 0.045, a: 0.35, back: 0.05, x: 0.3 }, tail: { t: 'bush', l: 0.4, r: 0.085 },
  col: { back: '#f2f1ee', belly: '#ffffff', cheek: '#ffffff', muzzle: '#f6f4f0', head: '#f3f2ef', nose: '#1a1414', ear: '#eeede9', earIn: '#f2e6e2', leg: '#efeeea', sock: '#e6e4df', foot: '#e8e6e2', tail: '#f4f3f0', tailTip: '#ffffff', throat: '#ffffff' } };
Q.fennec = { ...Q.fox, legH: 0.14, bodyL: 0.32, bodyW: 0.14, bodyH: 0.15, neckL: 0.06, neckR: 0.05, headL: 0.11, headW: 0.12, headH: 0.095, snoutL: 0.07, snoutW: 0.045, snoutH: 0.038,
  eyeR: 0.016, ears: { t: 'point', l: 0.15, w: 0.065, a: 0.5, back: 0.0, x: 0.3 }, tail: { t: 'bush', l: 0.26, r: 0.055 }, legR: 0.016,
  col: { back: '#e6c999', belly: '#fbf3e3', cheek: '#fbf3e3', muzzle: '#f4e6cc', head: '#e8cc9c', nose: '#1a1414', ear: '#e3c290', earIn: '#f6d8c8', leg: '#e0c290', sock: '#dcbb88', foot: '#d9b886', tail: '#dcb985', tailTip: '#2a2220', throat: '#fbf3e3' } };
Q.wolf = { legH: 0.44, bodyL: 0.85, bodyW: 0.28, bodyH: 0.34, chest: 1.08, neckL: 0.15, neckR: 0.1, neckA: 0.95, neckRuff: true, headPitch: 0.12, headL: 0.22, headW: 0.2, headH: 0.16,
  snoutL: 0.16, snoutW: 0.085, snoutH: 0.075, snoutY: -0.03, cheeks: true, eyeR: 0.018, ears: { t: 'point', l: 0.1, w: 0.05, a: 0.25, back: 0.1, x: 0.28 },
  tail: { t: 'bush', l: 0.45, r: 0.07 }, legR: 0.03, legSeg: 2, foot: 'paw', sockH: 0.4, glowEyes: '#ffd54a',
  col: { back: '#77716c', stripe: '#4c4846', belly: '#ddd8d0', cheek: '#e8e4de', muzzle: '#dcd6cc', head: '#6f6a66', nose: '#151212', ear: '#5c5752', earIn: '#bdb4aa', leg: '#8a8480', sock: '#cfc9c0', foot: '#bcb6ae', tail: '#6a6662', tailTip: '#2c2a28', ruff: '#a7a09a', throat: '#e6e2dc' } };
Q.snowwolf = { ...Q.wolf, glowEyes: '#8fd8ff',
  col: { back: '#d2d6db', stripe: '#a0a6ae', belly: '#f6f7f8', cheek: '#ffffff', muzzle: '#f2f3f4', head: '#cfd3d8', nose: '#151212', ear: '#b9bec6', earIn: '#e8e4e0', leg: '#dfe2e6', sock: '#f4f5f6', foot: '#eceef0', tail: '#c6cbd2', tailTip: '#f6f7f8', ruff: '#eef0f2', throat: '#ffffff' } };
Q.jackal = { ...Q.wolf, legH: 0.36, bodyL: 0.62, bodyW: 0.21, bodyH: 0.26, neckRuff: false, neckR: 0.08, headL: 0.18, headW: 0.16, headH: 0.13, snoutL: 0.14, snoutW: 0.065, snoutH: 0.06,
  ears: { t: 'point', l: 0.12, w: 0.055, a: 0.22, back: 0.05, x: 0.28 }, tail: { t: 'bush', l: 0.32, r: 0.05 }, glowEyes: '#ffcf4a',
  col: { back: '#b48c5a', stripe: '#5a4a3a', belly: '#ece0c8', cheek: '#f0e6d2', muzzle: '#e6d6ba', head: '#b08a58', nose: '#151212', ear: '#a47e50', earIn: '#ead6c4', leg: '#c09868', sock: '#d8c09c', foot: '#c8ac84', tail: '#9a7a54', tailTip: '#2a2420', throat: '#efe4d0' } };
Q.boar = { legH: 0.24, bodyL: 0.9, bodyW: 0.42, bodyH: 0.48, chest: 1.18, rump: 0.95, neckL: 0.05, neckR: 0.16, neckA: 1.25, headPitch: 0.4, headL: 0.3, headW: 0.24, headH: 0.24,
  snoutL: 0.18, snoutW: 0.14, snoutH: 0.12, snoutY: -0.03, nose: 'disc', tusks: 1, eyeR: 0.016, eyeX: 0.09, ears: { t: 'point', l: 0.1, w: 0.06, a: 0.85, back: 0.45 },
  tail: { t: 'thin', l: 0.2, r: 0.012, tuft: true }, legR: 0.04, foot: 'hoof', bristle: '#2a201a',
  col: { back: '#5c4a3e', belly: '#7a6858', muzzle: '#6a5444', head: '#56463a', nose: '#8a6a60', leg: '#3c3028', foot: '#1e1814', ear: '#4a3c32', earIn: '#8a6a5a', tail: '#3a2e26', tailTip: '#1e1814' } };
Q.cinderboar = { ...Q.boar, bristle: '#ff8a30', bristleT: 'glow', tuskGlow: true, tuskC: '#ffd27a', glowEyes: '#ff9a30',
  col: { back: '#34302e', belly: '#4a3e38', muzzle: '#3e3634', head: '#302b29', nose: '#6a4a40', leg: '#26211f', foot: '#141110', ear: '#2c2725', earIn: '#ff8a40', tail: '#2a2624', tailTip: '#ff8a30' } };
Q.camel = { legH: 1.05, bodyL: 1.35, bodyW: 0.5, bodyH: 0.62, hump: { z: -0.02, h: 0.3 }, neckL: 0.72, neckR: 0.11, neckA: 1.0, headPitch: -0.05,
  headL: 0.32, headW: 0.18, headH: 0.18, snoutL: 0.22, snoutW: 0.13, snoutH: 0.13, snoutY: -0.02, nostrils: true, eyeR: 0.022, eyeY: 0.03,
  ears: { t: 'round', l: 0.05, w: 0.035, a: 0.6, y: 0.35 }, tail: { t: 'thin', l: 0.42, r: 0.022, tuft: true }, legR: 0.05, legSeg: 2, foot: 'pad', sockH: 0.15, legX: 0.28,
  col: { back: '#c89a62', belly: '#dcb98a', neck: '#c4945c', throat: '#d8b282', muzzle: '#b8905e', head: '#c69860', nose: '#4a3628', ear: '#b08458', earIn: '#6a5038', leg: '#c89a64', sock: '#b48858', foot: '#8a6a48', tail: '#a07448', tailTip: '#5a4028', cheek: '#d4ac78' } };
Q.elk = { legH: 0.92, bodyL: 1.5, bodyW: 0.56, bodyH: 0.68, chest: 1.06, neckL: 0.5, neckR: 0.15, neckA: 0.75, neckRuff: true, headPitch: 0.6, headL: 0.38, headW: 0.2, headH: 0.2,
  snoutL: 0.26, snoutW: 0.13, snoutH: 0.13, nostrils: true, eyeR: 0.024, ears: { t: 'point', l: 0.16, w: 0.06, a: 1.0, back: 0.1, y: 0.35 }, tail: { t: 'stub', l: 0.1, r: 0.06 },
  legR: 0.045, legSeg: 2, foot: 'hoof', sockH: 0.35, antlers: { l: 0.95, r: 0.03, c: '#cbb48c' },
  col: { back: '#9a6c44', belly: '#4a3626', neck: '#5a3e28', throat: '#4a3220', ruff: '#4e3624', head: '#7a5636', muzzle: '#4a3626', nose: '#1d1716', leg: '#5a3e2a', sock: '#3a2a1e', foot: '#1e1814', ear: '#8a6040', earIn: '#d8c0a8', tail: '#e8d6b4', tailUnder: '#f0e2c4', cheek: '#6a4a30' } };
Q.polarbear = { legH: 0.42, bodyL: 1.6, bodyW: 0.72, bodyH: 0.78, chest: 1.04, rump: 1.12, neckL: 0.34, neckR: 0.22, neckA: 1.2, headPitch: 0.3, headL: 0.36, headW: 0.3, headH: 0.26,
  snoutL: 0.2, snoutW: 0.15, snoutH: 0.13, snoutY: -0.03, eyeR: 0.02, eyeX: 0.1, ears: { t: 'round', l: 0.065, w: 0.065, a: 0.55, y: 0.38, x: 0.3 }, tail: { t: 'stub', l: 0.1, r: 0.07 },
  legR: 0.1, legSeg: 2, foot: 'bigpaw', hindThick: 1.1, thigh: 1.1, legFrontK: 0.55,
  col: { back: '#f3f0e7', belly: '#e3ddce', muzzle: '#efe9db', head: '#f5f2ea', nose: '#151212', ear: '#ece7da', earIn: '#3a3330', leg: '#eee9de', foot: '#e2dccd', tail: '#eee9de', cheek: '#f0ece2' } };
Q.embergoat = { legH: 0.5, bodyL: 0.8, bodyW: 0.32, bodyH: 0.4, neckL: 0.2, neckR: 0.085, neckA: 0.6, headPitch: 0.55, headL: 0.22, headW: 0.14, headH: 0.15,
  snoutL: 0.12, snoutW: 0.08, snoutH: 0.08, eyeR: 0.02, ears: { t: 'droop', l: 0.12, w: 0.04 }, horns: { l: 0.34, r: 0.042, curl: 2.7, c: '#3a3230', tip: '#ffb040', tipGlow: true },
  beard: 0.12, tail: { t: 'stub', l: 0.1, r: 0.04 }, legR: 0.026, legSeg: 2, foot: 'hoof', sockH: 0.3, glowEyes: '#ffb030',
  col: { back: '#5a5450', belly: '#8a8480', head: '#4e4945', muzzle: '#6a6460', nose: '#1d1716', ear: '#4a4542', leg: '#4a4542', sock: '#3a3633', foot: '#1a1614', beard: '#c8c0b8', tail: '#3a3633', cheek: '#6a6460' } };
// ---- birds/bats
const B = {};
B.owl = { s: 1, legL: 0.05, bodyH: 0.36, bodyW: 0.25, headR: 0.11, headWide: 1.12, disc: '#efe3cc', tufts: true, span: 1.0, chord: 0.25, eyeR: 0.26, eyeX: 0.4,
  eyeRing: '#ffcf3a', glowEyes: null, fold: 1, col: { back: '#8a6a4a', belly: '#dcc8a6', wing: '#7a5a3c', tip: '#5a4230', tail: '#6a4c34', beak: '#4a3a2a', leg: '#e0d0aa', claw: '#2a2420', bar: '#c0a47e' } };
B.vulture = { s: 1.3, legL: 0.12, bodyH: 0.5, bodyW: 0.34, headR: 0.07, neckL: 0.16, beakL: 0.9, collar: '#efe7da', span: 2.1, chord: 0.46, eyeR: 0.2, eyeX: 0.45,
  col: { back: '#3e3430', belly: '#4e423c', wing: '#332a26', tip: '#1c1816', tail: '#2a2220', head: '#d9a294', neck: '#d49a8c', beak: '#efe6d6', leg: '#9a8a80', claw: '#2a2420', bar: '#8a7a6a' } };
B.ashbat = { bat: true, s: 1, legL: 0.05, bodyH: 0.22, bodyW: 0.16, headR: 0.075, span: 1.15, chord: 0.32, eyeR: 0.18, eyeX: 0.38, glowEyes: '#ff9a3a',
  col: { back: '#4a4448', belly: '#6a6266', wing: '#3a3236', bone: '#262024', head: '#4a4448', earIn: '#b8604a', snout: '#5a4a4a', leg: '#262024' } };
// ---- lizards / beetles
const Z = {};
Z.lizard = { s: 0.62, spikes: false, col: { back: '#c9a26a', belly: '#efe0bf', spots: '#8a6436', claw: '#5a4630', eyeRing: null } };
Z.lavalizard = { s: 1.15, spikes: true, spikeC: '#ff8a30', spikeGlow: true, tailTip: '#ff6a1a', tailGlow: true, clawGlow: false, glowEyes: '#ffb030', frill: '#ff7a3a',
  col: { back: '#2e2624', belly: '#5a3020', spots: '#1a1412', claw: '#1a1412' } };
const BT = {};
BT.firebeetle = { s: 1.0, glowBelly: true, spots: '#ffb03a', spotGlow: true, horn: '#2a1410', glowEyes: '#ffcc33',
  col: { shell: '#3a1410', shell2: '#7c2616', seam: '#140808', belly: '#ff8a2a', head: '#2a100c', leg: '#2a120e', mandible: '#1a0c08' } };

// build functions per body plan
function quadBuild(key) {
  return (THREE) => {
    const q = Q[key];
    const geos = cachedGeo('q:' + key, () => buildQuadGeo(THREE, q));
    const em = ANIMALS[key].emissive || (q.glowEyes ? q.glowEyes : '#000000');
    const m = creatureMat(THREE, key, { emissive: em, ei: ANIMALS[key].ei ?? (q.glowEyes ? NIGHT_EYE : 1) }).clone();
    const r = makeQuad(THREE, geos, m, q);
    return { g: r.g, inner: r.inner, mats: [m], parts: r.parts };
  };
}
function birdBuild(key) {
  return (THREE) => {
    const b = B[key];
    const geos = cachedGeo('b:' + key, () => buildBirdGeo(THREE, b));
    const m = creatureMat(THREE, key, { emissive: ANIMALS[key].emissive || b.glowEyes || '#000000', ei: ANIMALS[key].ei ?? 1 }).clone();
    const r = makeBird(THREE, geos, m, b);
    return { g: r.g, inner: r.inner, mats: [m], parts: r.parts };
  };
}
function lizardBuild(key) {
  return (THREE) => {
    const z = Z[key];
    const geos = cachedGeo('z:' + key, () => buildLizardGeo(THREE, z));
    const m = creatureMat(THREE, key, { emissive: ANIMALS[key].emissive || z.glowEyes || '#000000', ei: ANIMALS[key].ei ?? 1 }).clone();
    const r = makeLizard(THREE, geos, m);
    return { g: r.g, inner: r.inner, mats: [m], parts: r.parts };
  };
}
function beetleBuild(key) {
  return (THREE) => {
    const b = BT[key];
    const geos = cachedGeo('bt:' + key, () => buildBeetleGeo(THREE, b));
    const m = creatureMat(THREE, key, { emissive: ANIMALS[key].emissive || '#000000', ei: ANIMALS[key].ei ?? 1 }).clone();
    const r = makeBeetle(THREE, geos, m);
    return { g: r.g, inner: r.inner, mats: [m], parts: r.parts };
  };
}

// ------------------------------------------------------------------ the animal table
// extra fields used by the wildlife manager (all optional for the core):
//   walk (wander speed m/s), w (spawn weight), group [min,max], fear (flee distance), aggro (chase distance),
//   reach (attack distance), cd (attack cooldown), fly (flyer: { alt:[min,max], perch }), scale, max (alive cap), mass
const A_ = (key, o, build, anim) => ({ key, pelt: key + 'pelt', build: build(key), anim, ...o });
export const ANIMALS = {
  // ---------------- ISLAND
  rabbit: A_('rabbit', { name: 'Rabbit', maps: ['island'], habitat: 'meadow', schedule: 'day', temper: 'flee', hp: 10, dmg: 0, speed: 6.5, walk: 0.9, r: 0.25, h: 0.35, xp: 3, roar: 'none', w: 30, group: [1, 3], fear: 6, mass: 0.3 }, quadBuild, animQuad),
  deer: A_('deer', { name: 'Deer', maps: ['island'], habitat: 'forest', schedule: 'day', temper: 'flee', hp: 35, dmg: 0, speed: 8.5, walk: 1.1, r: 0.5, h: 1.5, xp: 10, roar: 'small', w: 25, group: [1, 3], fear: 11, mass: 1.2 }, quadBuild, animQuad),
  fox: A_('fox', { name: 'Fox', maps: ['island'], habitat: 'any', schedule: 'always', temper: 'flee', hp: 22, dmg: 0, speed: 7, walk: 1.0, r: 0.35, h: 0.55, xp: 8, roar: 'small', w: 16, group: [1, 1], fear: 7, mass: 0.5 }, quadBuild, animQuad),
  boar: A_('boar', { name: 'Wild Boar', maps: ['island'], habitat: 'forest', schedule: 'always', temper: 'neutral', hp: 70, dmg: 8, speed: 5, walk: 0.9, r: 0.55, h: 0.9, xp: 25, roar: 'small', w: 16, group: [1, 2], aggro: 0, reach: 1.1, cd: 1.6, mass: 2 }, quadBuild, animQuad),
  wolf: A_('wolf', { name: 'Wolf', maps: ['island'], habitat: 'forest', schedule: 'night', temper: 'aggressive', hp: 55, dmg: 9, speed: 4.8, walk: 1.2, r: 0.5, h: 0.95, xp: 22, roar: 'big', w: 22, group: [2, 3], aggro: 11, reach: 1.2, cd: 1.7, mass: 1.3 }, quadBuild, animQuad),
  owl: A_('owl', { name: 'Owl', maps: ['island'], habitat: 'forest', schedule: 'night', temper: 'neutral', hp: 18, dmg: 5, speed: 5, walk: 0.5, r: 0.35, h: 0.55, xp: 12, roar: 'bird', w: 14, group: [1, 1], reach: 1.0, cd: 2, fly: { alt: [3.5, 6], flap: 4.5, perch: 0.5 }, mass: 0.4 }, birdBuild, animBird),
  // ---------------- DESERT
  camel: A_('camel', { name: 'Camel', maps: ['desert'], habitat: 'any', schedule: 'day', temper: 'neutral', hp: 220, dmg: 15, speed: 5.5, walk: 1.0, r: 0.8, h: 2.3, xp: 70, roar: 'big', w: 18, group: [1, 3], reach: 1.6, cd: 1.8, mass: 4, scale: 1 }, quadBuild, animQuad),
  lizard: A_('lizard', { name: 'Sand Lizard', maps: ['desert'], habitat: 'any', schedule: 'day', temper: 'flee', hp: 45, dmg: 0, speed: 6, walk: 0.6, r: 0.3, h: 0.3, xp: 25, roar: 'none', w: 24, group: [1, 2], fear: 5, mass: 0.3, size: 0.62 }, lizardBuild, animLizard),
  vulture: A_('vulture', { name: 'Vulture', maps: ['desert'], habitat: 'any', schedule: 'day', temper: 'flee', hp: 60, dmg: 0, speed: 6, walk: 0.6, r: 0.5, h: 0.9, xp: 35, roar: 'bird', w: 14, group: [1, 2], fear: 7, fly: { alt: [8, 13], flap: 2.4, perch: 0.45, glide: true }, mass: 0.8 }, birdBuild, animBird),
  jackal: A_('jackal', { name: 'Jackal', maps: ['desert'], habitat: 'forest', schedule: 'night', temper: 'aggressive', hp: 110, dmg: 12, speed: 4.6, walk: 1.2, r: 0.45, h: 0.8, xp: 55, roar: 'small', w: 26, group: [2, 3], aggro: 10, reach: 1.1, cd: 1.6, mass: 1 }, quadBuild, animQuad),
  fennec: A_('fennec', { name: 'Fennec Fox', maps: ['desert'], habitat: 'meadow', schedule: 'night', temper: 'flee', hp: 40, dmg: 0, speed: 7, walk: 0.9, r: 0.25, h: 0.4, xp: 30, roar: 'small', w: 18, group: [1, 2], fear: 6, mass: 0.3 }, quadBuild, animQuad),
  // ---------------- SNOW
  elk: A_('elk', { name: 'Elk', maps: ['snow'], habitat: 'mountain', schedule: 'day', temper: 'neutral', hp: 420, dmg: 26, speed: 7, walk: 1.2, r: 0.8, h: 2.4, xp: 150, roar: 'big', w: 18, group: [1, 3], reach: 1.8, cd: 1.9, mass: 4 }, quadBuild, animQuad),
  snowhare: A_('snowhare', { name: 'Snow Hare', maps: ['snow'], habitat: 'any', schedule: 'always', temper: 'flee', hp: 110, dmg: 0, speed: 7.5, walk: 1.0, r: 0.28, h: 0.4, xp: 60, roar: 'none', w: 26, group: [1, 3], fear: 6, mass: 0.3, scale: 1.2 }, quadBuild, animQuad),
  polarbear: A_('polarbear', { name: 'Polar Bear', maps: ['snow'], habitat: 'mountain', schedule: 'always', temper: 'aggressive', hp: 900, dmg: 40, speed: 4.2, walk: 1.0, r: 0.9, h: 1.6, xp: 400, roar: 'big', w: 7, group: [1, 1], aggro: 9, reach: 1.7, cd: 2.0, mass: 6, max: 1 }, quadBuild, animQuad),
  arcticfox: A_('arcticfox', { name: 'Arctic Fox', maps: ['snow'], habitat: 'any', schedule: 'day', temper: 'flee', hp: 150, dmg: 0, speed: 7, walk: 1.0, r: 0.35, h: 0.55, xp: 80, roar: 'small', w: 18, group: [1, 2], fear: 7, mass: 0.5 }, quadBuild, animQuad),
  snowwolf: A_('snowwolf', { name: 'Snow Wolf', maps: ['snow'], habitat: 'mountain', schedule: 'night', temper: 'aggressive', hp: 260, dmg: 22, speed: 5, walk: 1.2, r: 0.5, h: 0.95, xp: 140, roar: 'big', w: 24, group: [2, 3], aggro: 11, reach: 1.2, cd: 1.7, mass: 1.3 }, quadBuild, animQuad),
  // ---------------- VOLCANO
  lavalizard: A_('lavalizard', { name: 'Lava Lizard', maps: ['volcano'], habitat: 'any', schedule: 'always', temper: 'neutral', hp: 420, dmg: 30, speed: 4.5, walk: 0.7, r: 0.5, h: 0.45, xp: 260, roar: 'small', w: 24, group: [1, 2], reach: 1.2, cd: 1.6, mass: 1.5, size: 1.15, emissive: '#ff5a14', ei: 1.6 }, lizardBuild, animLizard),
  firebeetle: A_('firebeetle', { name: 'Fire Beetle', maps: ['volcano'], habitat: 'any', schedule: 'always', temper: 'aggressive', hp: 380, dmg: 32, speed: 3.6, walk: 0.6, r: 0.55, h: 0.6, xp: 250, roar: 'small', w: 22, group: [1, 2], aggro: 8, reach: 1.1, cd: 1.7, mass: 1.5, emissive: '#ff6a1a', ei: 1.4 }, beetleBuild, animBeetle),
  ashbat: A_('ashbat', { name: 'Ash Bat', maps: ['volcano'], habitat: 'any', schedule: 'night', temper: 'aggressive', hp: 280, dmg: 26, speed: 5, walk: 0.5, r: 0.4, h: 0.45, xp: 220, roar: 'bird', w: 22, group: [2, 3], aggro: 12, reach: 1.1, cd: 2.2, fly: { alt: [2.6, 4.5], flap: 9, perch: 0 }, mass: 0.4, emissive: '#ff8a3a', ei: 1.2 }, birdBuild, animBird),
  cinderboar: A_('cinderboar', { name: 'Cinder Boar', maps: ['volcano'], habitat: 'mountain', schedule: 'day', temper: 'aggressive', hp: 900, dmg: 46, speed: 4.4, walk: 0.9, r: 0.75, h: 1.15, xp: 600, roar: 'big', w: 8, group: [1, 1], aggro: 9, reach: 1.4, cd: 1.9, mass: 3, scale: 1.3, max: 2, emissive: '#ff5a14', ei: 1.5 }, quadBuild, animQuad),
  embergoat: A_('embergoat', { name: 'Ember Goat', maps: ['volcano'], habitat: 'mountain', schedule: 'day', temper: 'neutral', hp: 500, dmg: 34, speed: 6, walk: 1.0, r: 0.5, h: 1.2, xp: 320, roar: 'small', w: 18, group: [1, 3], reach: 1.3, cd: 1.7, mass: 1.5, emissive: '#ffa030', ei: 1.2 }, quadBuild, animQuad),
};
// ------------------------------------------------------------------ pelts (one per animal kind)
const PELT_INFO = {
  rabbit: ['Rabbit Pelt', 1, 8, '#c9b49a', 0], deer: ['Deer Hide', 3, 25, '#a86f45', 1], fox: ['Fox Pelt', 2, 18, '#d4662a', 1],
  boar: ['Boar Hide', 4, 30, '#5c4a3e', 1], wolf: ['Wolf Pelt', 3, 40, '#77716c', 2], owl: ['Owl Feathers', 1, 35, '#8a6a4a', 2],
  camel: ['Camel Hide', 6, 120, '#c89a62', 2], lizard: ['Lizard Scales', 1, 45, '#c9a26a', 0], vulture: ['Vulture Feathers', 2, 80, '#3e3430', 1],
  jackal: ['Jackal Pelt', 3, 95, '#b48c5a', 1], fennec: ['Fennec Pelt', 1, 70, '#e6c999', 1],
  elk: ['Elk Hide', 7, 260, '#9a6c44', 2], snowhare: ['Snow Hare Pelt', 1, 90, '#f3f3f1', 0], polarbear: ['Polar Bear Pelt', 9, 600, '#f3f0e7', 3],
  arcticfox: ['Arctic Fox Pelt', 2, 180, '#f2f1ee', 1], snowwolf: ['Snow Wolf Pelt', 4, 240, '#d2d6db', 2],
  lavalizard: ['Lava Scales', 2, 320, '#ff5a14', 1], firebeetle: ['Fire Beetle Shell', 2, 300, '#7c2616', 1], ashbat: ['Ash Bat Fluff', 1, 260, '#4a4448', 0],
  cinderboar: ['Cinder Boar Hide', 6, 700, '#34302e', 3], embergoat: ['Ember Goat Wool', 4, 520, '#5a5450', 2],
};
export const PELTS = Object.entries(PELT_INFO).map(([k, [name, weight, value, color, rare]]) => ({ id: k + 'pelt', name, weight, value, color, rare, animal: k, map: ANIMALS[k].maps[0] }));

// =====================================================================================
//  HORSES
// =====================================================================================
export const HORSES = [
  { id: 'pony', name: 'Shetland Pony', speed: 6, color: '#8b5a3c', mane: '#efe2c6', legs: '#7a4a30', maps: ['island'], w: 3, scale: 0.72, feathers: '#efe2c6' },
  { id: 'bay', name: 'Bay Horse', speed: 7.5, color: '#7a4526', mane: '#1e1611', legs: '#1e1611', maps: ['island', 'snow'], w: 5, blaze: '#f4efe6' },
  { id: 'pinto', name: 'Pinto Horse', speed: 8.5, color: '#8a5232', patches: '#f6f1e8', mane: '#efe6d8', legs: '#f6f1e8', maps: ['island', 'desert'], w: 4 },
  { id: 'palomino', name: 'Palomino', speed: 9.5, color: '#d9a85c', mane: '#f7eed6', legs: '#e8c88a', maps: ['desert', 'volcano'], w: 4, blaze: '#fbf6ea' },
  { id: 'black', name: 'Black Stallion', speed: 11, color: '#232024', mane: '#0f0d10', legs: '#18161a', maps: ['snow', 'volcano', 'island'], w: 2 },
  { id: 'arabian', name: 'Silver Arabian', speed: 13, color: '#dcdbd8', mane: '#9c9b9a', legs: '#c4c3c0', maps: ['desert', 'snow'], w: 1.2, spots: '#b8b7b4' },
];
const HORSE_SPEC = {
  legH: 0.92, bodyL: 1.55, bodyW: 0.52, bodyH: 0.66, chest: 1.05, rump: 1.06, neckL: 0.62, neckR: 0.14, neckW: 0.72, neckA: 0.6, headPitch: 1.05,
  headL: 0.32, headW: 0.2, headH: 0.22, snoutL: 0.3, snoutW: 0.15, snoutH: 0.15, snoutY: -0.015, nostrils: true, eyeR: 0.024, eyeY: 0.02, eyeX: 0.088,
  ears: { t: 'point', l: 0.13, w: 0.045, a: 0.22, back: 0.05, x: 0.24, y: 0.42 }, tail: { t: 'horse', l: 0.78, r: 0.085 }, tailY: 0.32,
  legR: 0.045, legSeg: 2, foot: 'hoof', legFrontK: 0.55, sockH: 0.3, mane: true,
};
function horseSpec(br) {
  const q = { ...HORSE_SPEC, col: {
    back: br.color, belly: br.belly || br.color, neck: br.color, throat: br.color, head: br.color, muzzle: br.muzzle || '#3a2e2a', nose: '#1a1414',
    ear: br.color, earIn: '#4a3a34', leg: br.color, sock: br.legs || br.color, foot: '#2a2420', tail: br.mane, mane: br.mane, cheek: br.color,
    patch: br.patches || br.spots || null } };
  if (br.patches) { q.patchTh = 0.15; q.patchScale = 2.6; }
  if (br.spots) { q.patchTh = 0.55; q.patchScale = 9; }
  if (br.blaze) q.blaze = br.blaze;
  if (br.feathers) { q.feathers = br.feathers; q.legH = 0.75; q.bodyL = 1.4; q.neckL = 0.48; q.headL = 0.3; q.snoutL = 0.22; q.headW = 0.22; q.headH = 0.24; q.chest = 1.12; q.bodyW = 0.6; }
  return q;
}
function saddleGeo(THREE, geos, q) {
  const K = kit3(THREE), L = partList(THREE);
  const BW = q.bodyW, BH = q.bodyH, BL = q.bodyL, by = geos.by, top = by + BH / 2;
  const zc = BL * 0.06;
  const cap = (tl) => new THREE.SphereGeometry(1, 20, 10, 0, TAU, 0, tl);
  // blanket: a red cap draped over the back with a gold border
  const blanket = cap(1.05);
  const red = col(THREE, '#a8231c'), gold = col(THREE, '#e2b33c'), tmp = new THREE.Color();
  L.add(blanket, { p: [0, by + BH * 0.02, zc], s: [BW * 0.535, BH * 0.52, BL * 0.25], c: (x, y) => tmp.copy(y < by + BH * 0.21 ? gold : red), t: 'cloth' });
  // seat: leather cap + raised pommel (front) and cantle (back)
  L.add(cap(0.95), { p: [0, by + BH * 0.1, zc], s: [BW * 0.4, BH * 0.45, BL * 0.17], c: '#6b3f22', t: 'leather' });
  L.add(K.sphZ, { p: [0, top + 0.06, zc + BL * 0.14], s: [0.09, 0.07, 0.06], c: '#5a321a', t: 'leather' });
  L.add(K.torus, { p: [0, top + 0.05, zc - BL * 0.14], r: [0, 0, 0], s: [0.13, 0.08, 0.12], c: '#5a321a', t: 'leather' });
  L.add(K.sph, { p: [0, top + 0.035, zc], s: [BW * 0.3, 0.03, BL * 0.12], c: '#7a4a2a', t: 'leather' });
  // girth strap around the belly + stirrup leathers and metal stirrups
  L.add(K.torus, { p: [0, by, zc + BL * 0.08], r: [0, Math.PI / 2, 0], s: [BH * 0.53, BH * 0.53, BW * 0.75], c: '#4a2c18', t: 'leather' });
  for (const s of [-1, 1]) {
    L.add(K.box, { p: [s * BW * 0.53, by - BH * 0.3, zc], r: [0, 0, s * 0.08], s: [0.02, BH * 0.62, 0.05], c: '#4a2c18', t: 'leather' });
    L.add(K.torus, { p: [s * BW * 0.56, by - BH * 0.62, zc], r: [0, Math.PI / 2, 0], s: [0.055, 0.05, 0.05], c: '#cfd3d8', t: 'metal' });
  }
  // little bridle: noseband + reins over the neck
  return { geo: L.geo(), seatY: top + 0.08, seatZ: zc };
}
function buildHorse(THREE, br) {
  const q = horseSpec(br);
  const geos = cachedGeo('h:' + br.id, () => buildQuadGeo(THREE, q));
  const sad = cachedGeo('hs:' + br.id, () => saddleGeo(THREE, geos, q));
  const m = creatureMat(THREE, 'horse:' + br.id).clone();
  const r = makeQuad(THREE, geos, m, q);
  const saddle = new THREE.Mesh(sad.geo, m); saddle.castShadow = true; r.inner.add(saddle); saddle.visible = false;
  r.parts.saddle = saddle;
  // bridle reins hang from the head mesh: simple, merged into the saddle? (kept off: wild horses have none)
  const sc = br.scale || 1; r.g.scale.setScalar(sc);
  return { g: r.g, inner: r.inner, parts: r.parts, mats: [m], seatY: sad.seatY * sc, seatZ: sad.seatZ * sc, scale: sc };
}

// =====================================================================================
//  SHOP NPCs
// =====================================================================================
const NPC_LOOK = {
  smith: { skin: '#c98e62', hair: '#3a2a20', beard: 'full', bald: true, shirt: '#d9c9ad', sleeves: 'rolled', pants: '#4a3a2e', apron: '#5a3a22', belt: '#2e1e14', item: 'hammer', build: 1.12, brows: '#2a1e18' },
  trader: { skin: '#b57a50', hair: '#1e1612', beard: 'goatee', mustache: true, robe: '#2f5fa8', vest: '#8a2a2a', sash: '#d4a12a', turban: '#f0e6d0', jewel: '#c0182a', item: 'pouch', build: 1.05, brows: '#1a1210' },
  portal: { skin: '#d6a77e', hair: '#e8e4de', beard: 'long', robe: '#3a2a6a', trim: '#e0b84a', hood: '#2e2258', item: 'orb', orb: '#9a7cff', build: 0.98, brows: '#e8e4de' },
  room: { skin: '#e0b48a', hair: '#6a4a2e', mustache: true, shirt: '#efe6d6', vest: '#2f6a4a', pants: '#3a3a44', fez: '#a8282a', glasses: true, item: 'key', build: 1.0, brows: '#5a3a22' },
  quest: { skin: '#a8714a', hair: '#1a1410', scarf: '#c8742e', robe: '#6a7f3a', sash: '#e8d2a0', item: 'scroll', build: 0.94, female: true, brows: '#1a1410' },
};
function buildNPCGeo(THREE, kind) {
  const K = kit3(THREE), o = NPC_LOOK[kind] || NPC_LOOK.trader, b = o.build || 1, geos = {};
  const skin = o.skin, cloth = 'cloth';
  const cap = (tl) => new THREE.SphereGeometry(1, 18, 10, 0, TAU, 0, tl);
  // ---- lower body (static): legs/boots or robe
  {
    const L = partList(THREE);
    if (o.robe && !o.pants) {
      L.add(K.cylT, { p: [0, 0.5, 0], s: [0.27 * b, 1.0, 0.23 * b], c: gradY(THREE, shade(o.robe, 0.72), o.robe, 0, 0.6), t: cloth });  // robe, flared at the hem
      if (o.trim) L.add(K.torus, { p: [0, 0.03, 0], r: [Math.PI / 2, 0, 0], s: [0.25 * b, 0.21 * b, 0.12], c: o.trim, t: 'metal' });
    } else {
      for (const s of [-1, 1]) {
        L.add(K.cylT, { p: [s * 0.1 * b, 0.5, 0], s: [0.075 * b, 0.82, 0.08 * b], c: o.pants || '#4a3a2e', t: cloth });
        L.add(K.sphZ, { p: [s * 0.1 * b, 0.05, 0.04], s: [0.065, 0.06, 0.13], c: '#3a2618', t: 'leather' });
      }
    }
    geos.legs = L.geo();
  }
  // ---- torso (pivot at hips y = 0.95)
  {
    const L = partList(THREE), hy = 0.95;
    L.frame(M4(THREE, [0, -hy, 0]));
    const top = o.vest || o.robe || o.shirt;
    const torsoC = o.shirt && !o.robe ? o.shirt : o.robe;
    L.add(K.sph, { p: [0, 1.2, 0], s: [0.2 * b, 0.3, 0.14 * b], c: torsoC, t: cloth });
    L.add(K.sph, { p: [0, 1.36, 0], s: [0.23 * b, 0.11, 0.135 * b], c: torsoC, t: cloth });          // shoulders
    L.add(K.sph, { p: [0, 1.06, 0.02], s: [0.21 * b * (b > 1.05 ? 1.1 : 1), 0.16, 0.16 * b * (b > 1.05 ? 1.15 : 1)], c: torsoC, t: cloth });   // belly
    if (o.vest) for (const s of [-1, 1]) L.add(K.sph, { p: [s * 0.1 * b, 1.2, 0.035], s: [0.12 * b, 0.27, 0.125 * b], c: o.vest, t: cloth });
    if (o.apron) {
      L.add(K.box, { p: [0, 1.0, 0.16 * b + 0.015], r: [-0.05, 0, 0], s: [0.3 * b, 0.62, 0.025], c: o.apron, t: 'leather' });
      L.add(K.box, { p: [0, 1.38, 0.14 * b], r: [0.25, 0, 0], s: [0.2 * b, 0.16, 0.02], c: o.apron, t: 'leather' });
      for (const s of [-1, 1]) L.add(K.box, { p: [s * 0.08, 1.47, 0.06], r: [0.5, 0, s * 0.3], s: [0.03, 0.15, 0.015], c: o.apron, t: 'leather' });
      L.add(K.box, { p: [0.06, 0.95, 0.18 * b + 0.02], s: [0.1, 0.1, 0.02], c: shade(o.apron, 0.8), t: 'leather' });   // pocket
    }
    if (o.belt || o.sash) L.add(K.torus, { p: [0, 0.98, 0.01], r: [Math.PI / 2, 0, 0], s: [0.2 * b * (b > 1.05 ? 1.1 : 1), 0.16 * b * (b > 1.05 ? 1.15 : 1), o.sash ? 0.18 : 0.12], c: o.belt || o.sash, t: o.sash ? cloth : 'leather' });
    if (o.trim) { L.add(K.box, { p: [0, 1.15, 0.135 * b], s: [0.04, 0.55, 0.02], c: o.trim, t: 'metal' }); }
    if (o.scarf) L.add(K.sph, { p: [0, 1.36, 0.0], s: [0.17, 0.09, 0.14], c: o.scarf, t: cloth });
    if (o.hood) L.add(K.sph, { p: [0, 1.4, -0.08], s: [0.2, 0.12, 0.12], c: o.hood, t: cloth });
    L.add(K.cyl, { p: [0, 1.5, 0], s: [0.05, 0.12, 0.05], c: skin, t: 'matte' });   // neck
    if (o.item === 'pouch') L.add(K.sph, { p: [-0.17 * b, 0.92, 0.08], s: [0.06, 0.08, 0.05], c: '#8a5a2a', t: 'leather' });
    if (o.item === 'key') L.add(K.torus, { p: [0.17, 0.95, 0.08], r: [0, 0.4, 0], s: [0.035, 0.035, 0.035], c: '#e2b33c', t: 'metal' });
    geos.torso = L.geo();
  }
  // ---- head (pivot at neck top, y = 1.52), jaw separate
  {
    const L = partList(THREE);
    const sk = shadeFn(THREE, skin, shade(skin, 0.86), { lo: -0.8, hi: 0.3 });
    L.add(K.sph, { p: [0, 0.135, 0.0], s: [0.098, 0.108, 0.108], c: sk, t: 'matte' });                   // skull
    L.add(K.sph, { p: [0, 0.1, 0.035], s: [0.085, 0.07, 0.08], c: sk, t: 'matte' });                     // cheeks
    for (const s of [-1, 1]) {
      L.add(K.sph, { p: [s * 0.04, 0.14, 0.09], s: [0.019, 0.016, 0.012], c: '#fbfaf7', t: 'gloss' });      // eye white
      L.add(K.sph, { p: [s * 0.04, 0.14, 0.1], s: [0.0105, 0.0115, 0.007], c: o.eye || '#3a2a1e', t: 'gloss' });
      L.add(K.sphS, { p: [s * 0.04 + 0.004, 0.145, 0.106], s: 0.003, c: '#ffffff', t: 'gloss' });
      L.add(K.box, { p: [s * 0.042, 0.168, 0.098], r: [0, 0, s * -0.12], s: [0.036, 0.009, 0.012], c: o.brows || o.hair, t: 'matte' });  // brows
      L.add(K.sph, { p: [s * 0.098, 0.13, -0.005], s: [0.014, 0.028, 0.02], c: sk, t: 'matte' });          // ears
    }
    L.add(K.sph, { p: [0, 0.112, 0.108], s: [0.017, 0.03, 0.022], r: [-0.25, 0, 0], c: shade(skin, 0.95), t: 'matte' });  // nose
    L.add(K.sph, { p: [0, 0.068, 0.088], s: [0.03, 0.012, 0.016], c: '#3a1a16', t: 'dark' });                   // mouth (inside)
    L.add(K.sph, { p: [0, 0.079, 0.098], s: [0.026, 0.007, 0.01], c: o.female ? '#a8524a' : shade(skin, 0.75), t: 'matte' });   // upper lip
    if (o.mustache) for (const s of [-1, 1]) L.add(K.sph, { p: [s * 0.022, 0.086, 0.104], r: [0, 0, s * 0.35], s: [0.026, 0.009, 0.012], c: o.hair, t: 'fur' });
    if (!o.bald && !o.turban && !o.hood && !o.fez && !o.scarf) L.add(cap(1.4), { p: [0, 0.14, -0.008], r: [-0.3, 0, 0], s: [0.105, 0.118, 0.116], c: o.hair, t: 'fur' });
    if (o.bald) L.add(cap(1.9), { p: [0, 0.135, -0.004], r: [-1.25, 0, 0], s: [0.102, 0.112, 0.112], c: o.hair, t: 'fur' });  // fringe around the back
    if (o.fez) { L.add(cap(1.4), { p: [0, 0.14, -0.008], r: [-0.3, 0, 0], s: [0.104, 0.116, 0.114], c: o.hair, t: 'fur' });
      L.add(K.cylT, { p: [0, 0.255, -0.01], r: [-0.12, 0, 0], s: [0.07, 0.1, 0.07], c: o.fez, t: cloth });
      L.add(K.cyl, { p: [0.05, 0.25, -0.02], r: [0, 0, 0.2], s: [0.006, 0.08, 0.006], c: '#1a1410', t: 'matte' }); }
    if (o.glasses) for (const s of [-1, 1]) L.add(K.torus, { p: [s * 0.04, 0.14, 0.108], s: [0.022, 0.022, 0.02], c: '#c9a03a', t: 'metal' });
    if (o.turban) {
      L.add(K.sph, { p: [0, 0.2, -0.01], s: [0.125, 0.095, 0.13], c: o.turban, t: cloth });
      for (let i = 0; i < 3; i++) L.add(K.torus, { p: [0, 0.16 + i * 0.035, -0.008], r: [Math.PI / 2 + 0.15, 0, 0], s: [0.112 - i * 0.008, 0.118 - i * 0.008, 0.1], c: i % 2 ? shade(o.turban, 0.9) : o.turban, t: cloth });
      L.add(K.sph, { p: [0, 0.19, 0.115], s: [0.018, 0.022, 0.012], c: o.jewel, t: 'gloss' });
      L.add(K.cone, { p: [0, 0.235, 0.1], r: [0.3, 0, 0], s: [0.01, 0.06, 0.005], c: '#ffffff', t: 'feather' });
    }
    if (o.hood) {
      L.add(cap(1.75), { p: [0, 0.13, -0.02], r: [-0.55, 0, 0], s: [0.128, 0.14, 0.14], c: o.hood, t: cloth });
      L.add(K.torus, { p: [0, 0.13, 0.065], r: [0.35, 0, 0], s: [0.1, 0.12, 0.1], c: o.trim, t: 'metal' });
    }
    if (o.scarf) {
      L.add(cap(1.65), { p: [0, 0.13, -0.015], r: [-0.5, 0, 0], s: [0.118, 0.13, 0.128], c: o.scarf, t: cloth });
      L.add(K.sph, { p: [0, 0.04, -0.08], s: [0.11, 0.1, 0.08], c: o.scarf, t: cloth });
      L.add(K.torus, { p: [0, 0.1, 0.01], r: [0.25, 0, 0], s: [0.1, 0.12, 0.1], c: shade(o.scarf, 0.85), t: cloth });
    }
    geos.head = L.geo();
    const J = partList(THREE);    // jaw: pivot (0, 0.085, 0.02) in head space
    J.add(K.sph, { p: [0, -0.02, 0.04], s: [0.068, 0.045, 0.06], c: sk, t: 'matte' });
    J.add(K.sph, { p: [0, -0.008, 0.074], s: [0.024, 0.008, 0.01], c: o.female ? '#a8524a' : shade(skin, 0.72), t: 'matte' });   // lower lip
    if (o.beard === 'full') { J.add(K.sph, { p: [0, -0.045, 0.045], s: [0.085, 0.075, 0.065], c: o.hair, t: 'fur' }); for (const s of [-1, 1]) J.add(K.sph, { p: [s * 0.075, 0.02, 0.0], s: [0.025, 0.06, 0.05], c: o.hair, t: 'fur' }); }
    if (o.beard === 'long') { J.add(K.cone, { p: [0, -0.11, 0.05], r: [Math.PI - 0.15, 0, 0], s: [0.06, 0.2, 0.045], c: o.hair, t: 'fur' }); J.add(K.sph, { p: [0, -0.03, 0.05], s: [0.07, 0.05, 0.06], c: o.hair, t: 'fur' }); }
    if (o.beard === 'goatee') J.add(K.cone, { p: [0, -0.06, 0.07], r: [Math.PI - 0.3, 0, 0], s: [0.018, 0.05, 0.015], c: o.hair, t: 'fur' });
    geos.jaw = J.geo();
  }
  // ---- arms: upper (pivot at shoulder) + forearm (pivot at elbow) with hand + held item
  geos.arms = [];
  for (const s of [-1, 1]) {
    const U = partList(THREE), F = partList(THREE);
    const sleeve = o.vest && o.shirt ? o.shirt : (o.robe || o.shirt);
    const wide = !!o.robe && kind !== 'room';
    U.add(K.sph, { p: [0, -0.01, 0], s: [0.065 * b, 0.07, 0.07 * b], c: o.vest || sleeve, t: cloth });
    U.add(K.cylT, { p: [0, -0.15, 0], s: [0.05 * b, 0.3, 0.05 * b], r: [Math.PI, 0, 0], c: sleeve, t: cloth });
    const foreC = o.sleeves === 'rolled' ? null : sleeve;
    if (foreC) F.add(wide ? K.cylT : K.cyl, { p: [0, -0.12, 0], s: [wide ? 0.075 : 0.045, 0.25, wide ? 0.075 : 0.045], c: foreC, t: cloth });
    else { F.add(K.cylT, { p: [0, -0.13, 0], r: [Math.PI, 0, 0], s: [0.045 * b, 0.26, 0.045 * b], c: skin, t: 'matte' }); F.add(K.torus, { p: [0, -0.01, 0], r: [Math.PI / 2, 0, 0], s: [0.05, 0.05, 0.08], c: o.shirt, t: cloth }); }
    F.add(K.sph, { p: [0, -0.29, 0.01], s: [0.038, 0.05, 0.028], c: skin, t: 'matte' });     // hand
    F.add(K.sph, { p: [s * -0.03, -0.27, 0.025], s: [0.014, 0.03, 0.014], r: [0, 0, s * 0.5], c: skin, t: 'matte' });   // thumb
    const right = s > 0;
    if (right && o.item === 'hammer') {
      F.add(K.cyl, { p: [0, -0.29, 0.08], r: [Math.PI / 2, 0, 0], s: [0.016, 0.38, 0.016], c: '#7a4e2c', t: 'leather' });
      F.add(K.box, { p: [0, -0.29, 0.27], s: [0.05, 0.06, 0.15], r: [0, 0, 0], c: '#9aa0a8', t: 'metal' });
    }
    if (!right && o.item === 'orb') {
      F.add(K.sph, { p: [0, -0.33, 0.05], s: 0.07, c: o.orb, t: 'glow' });
      F.add(K.torus, { p: [0, -0.33, 0.05], r: [Math.PI / 2, 0, 0], s: [0.075, 0.075, 0.06], c: o.trim, t: 'metal' });
    }
    if (right && o.item === 'scroll') {
      F.add(K.cyl, { p: [0, -0.3, 0.04], r: [0, 0, Math.PI / 2], s: [0.025, 0.22, 0.025], c: '#efe2c2', t: 'cloth' });
      for (const e of [-1, 1]) F.add(K.cyl, { p: [e * 0.12, -0.3, 0.04], r: [0, 0, Math.PI / 2], s: [0.012, 0.03, 0.012], c: '#7a4e2c', t: 'leather' });
    }
    if (right && o.item === 'key') F.add(K.box, { p: [0, -0.33, 0.04], r: [0.3, 0, 0], s: [0.012, 0.09, 0.012], c: '#e2b33c', t: 'metal' });
    geos.arms.push({ s, up: U.geo(), fore: F.geo() });
  }
  geos.emissive = o.orb || '#000000';
  return geos;
}
function shade(hex, k) { const c = parseInt(hex.slice(1), 16); const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255; const f = v => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0'); return '#' + f(r) + f(g) + f(b); }

// buildNPC(THREE, mat, kind) -> { g, update(dt, talking, lookAtWorld) }
export function buildNPC(THREE, mat, kind = 'trader') {
  if (!NPC_LOOK[kind]) kind = 'trader';
  const geos = cachedGeo('npc:' + kind, () => buildNPCGeo(THREE, kind));
  const m = creatureMat(THREE, 'npc:' + kind, { emissive: geos.emissive, ei: 1.6 });
  const b = NPC_LOOK[kind].build || 1;
  const g = new THREE.Group(); g.name = 'npc-' + kind;
  g.add(meshOf(THREE, geos.legs, m, true));
  const torso = new THREE.Group(); torso.position.y = 0.95; g.add(torso);
  torso.add(meshOf(THREE, geos.torso, m, true));
  const neck = new THREE.Group(); neck.position.y = 1.52 - 0.95; neck.rotation.order = 'YXZ'; torso.add(neck);
  neck.add(meshOf(THREE, geos.head, m, true));
  const jaw = new THREE.Group(); jaw.position.set(0, 0.085, 0.02); neck.add(jaw); jaw.add(meshOf(THREE, geos.jaw, m));
  const arms = geos.arms.map(d => {
    const sh = new THREE.Group(); sh.position.set(d.s * 0.215 * b, 1.42 - 0.95, 0); sh.rotation.order = 'XZY'; torso.add(sh);
    sh.add(meshOf(THREE, d.up, m));
    const el = new THREE.Group(); el.position.y = -0.3; sh.add(el); el.add(meshOf(THREE, d.fore, m));
    return { sh, el, s: d.s, cur: { x: -0.3, z: 0.15, f: -1.0 } };
  });
  // poses: { x: shoulder pitch (- = forward), z: out, f: elbow (- = bend forward) }
  const REST = { x: -0.32, z: 0.14, f: -1.05 };
  const GEST = [
    [{ x: -0.6, z: 0.35, f: -1.5 }, { x: -0.32, z: 0.14, f: -1.05 }],    // one open hand
    [{ x: -0.9, z: 0.2, f: -0.6 }, { x: -0.32, z: 0.14, f: -1.05 }],     // point / offer
    [{ x: -0.55, z: 0.45, f: -1.7 }, { x: -0.55, z: 0.45, f: -1.7 }],    // both hands open "welcome!"
    [{ x: -0.25, z: 0.1, f: -1.9 }, { x: -0.45, z: 0.3, f: -1.4 }],      // hand on chest
    [{ x: -1.25, z: 0.15, f: -0.35 }, { x: -0.32, z: 0.14, f: -1.05 }],  // raise
  ];
  const tmpV = new THREE.Vector3();
  let t = Math.random() * 10, gest = null, gestT = 0, talkAmt = 0, yawC = 0, pitchC = 0, idleYaw = 0, idleT = 0;
  function update(dt = 0.016, talking = false, lookAtWorld = null) {
    dt = Math.min(dt, 0.1); t += dt;
    talkAmt = ease(talkAmt, talking ? 1 : 0, dt, 6);
    // breathing + weight shift
    const br = Math.sin(t * 1.7);
    torso.scale.set(1 + br * 0.008, 1 + br * 0.012, 1 + br * 0.01);
    torso.rotation.z = Math.sin(t * 0.37) * 0.015;
    // head tracking
    let yaw = 0, pitch = 0;
    if (lookAtWorld) {
      g.updateWorldMatrix(true, false);
      tmpV.copy(lookAtWorld); g.worldToLocal(tmpV);
      const dx = tmpV.x, dz = tmpV.z, dy = tmpV.y - 1.64;
      yaw = clamp(Math.atan2(dx, dz), -1.25, 1.25);
      pitch = clamp(-Math.atan2(dy, Math.max(0.3, Math.hypot(dx, dz))), -0.45, 0.4);
    } else {
      idleT -= dt; if (idleT <= 0) { idleT = 2 + Math.random() * 3; idleYaw = (Math.random() - 0.5) * 1.2; }
      yaw = idleYaw; pitch = 0.08;
    }
    yawC = ease(yawC, yaw, dt, 4); pitchC = ease(pitchC, pitch, dt, 4);
    torso.rotation.y = yawC * 0.25;
    neck.rotation.y = yawC * 0.75 + Math.sin(t * 0.9) * 0.03;
    neck.rotation.x = pitchC + (talking ? Math.sin(t * 3.1) * 0.06 : 0);
    neck.rotation.z = talking ? Math.sin(t * 1.3) * 0.06 : 0;
    // jaw: syllable-like flapping while talking
    const syl = Math.max(0, Math.sin(t * 15)) * (0.55 + 0.45 * Math.sin(t * 4.7)) * (Math.sin(t * 1.9) > -0.6 ? 1 : 0.15);
    jaw.rotation.x = syl * 0.32 * talkAmt;
    // gestures
    if (talking) { gestT -= dt; if (gestT <= 0 || !gest) { gest = pick(GEST); gestT = 0.9 + Math.random() * 1.1; if (Math.random() < 0.5) gest = [gest[1], gest[0]]; } }
    else gest = null;
    arms.forEach((A, i) => {
      const P = gest ? gest[A.s > 0 ? 0 : 1] : REST;
      const wob = talking ? Math.sin(t * 2.3 + i) * 0.08 : Math.sin(t * 0.8 + i) * 0.02;
      A.cur.x = ease(A.cur.x, P.x + wob, dt, 5); A.cur.z = ease(A.cur.z, P.z, dt, 5); A.cur.f = ease(A.cur.f, P.f + wob, dt, 5);
      A.sh.rotation.x = A.cur.x; A.sh.rotation.z = A.s * A.cur.z; A.el.rotation.x = A.cur.f;
    });
  }
  update(0.016, false, null);
  return { g, update, kind };
}

// =====================================================================================
//  NPC LINES (kid-safe, Mirage-market flavour)
// =====================================================================================
export const NPC_LINES = {
  smith: {
    greet: ['Steel sings when it is forged with care.', 'Welcome, friend! The forge is hot today.', 'Ah, a traveller! Come, look at my blades.',
      'Every good sword starts as a humble lump of iron.', 'Peace be upon you. What will you forge today?', 'Mind the sparks, young warrior!',
      'My hammer has been busy since sunrise.', 'A blade is only as brave as the hand that holds it.', 'Back again? Your arm grows stronger, I can tell.',
      'Come closer, come closer! Finest steel in all the land.', 'The fire speaks to me. It says you need a new sword.', 'Welcome to my forge, honoured guest.'],
    buy: ['A fine choice! May it serve you well.', 'Balanced like a falcon on the wind.', 'Hold it high, warrior. It suits you!',
      'Forged with patience and a little bit of magic.', 'May your new blade never grow dull.', 'This one has a good heart. Treat it kindly.',
      'Ha! I knew that one would catch your eye.', 'Strong steel for a strong spirit.'],
    poor: ['Not enough coin, my friend. Come back soon!', 'Ah, your purse is light today. The monsters will pay you well.',
      'Patience. Good steel waits for those who work for it.', 'Gather a few more coins, and this blade is yours.', 'Even I must buy coal for my fire, friend.'],
    upgrade: ['Clang! Clang! Stronger than before!', 'I folded the steel once more. Feel the difference?', 'Now it shines like the morning sun.',
      'Sharper, lighter, braver. Just like you.', 'The forge has blessed your gear today.', 'There. Even the dragons will be jealous.'],
    bye: ['Go well, and keep your blade clean.', 'Safe travels, warrior.', 'May the wind be at your back.', 'Come back when your sword needs a friend.', 'Until next time, little hero!'],
  },
  trader: {
    greet: ['Welcome, welcome! Treasures from every corner of the world!', 'Peace be with you, traveller. Come, see my wares.',
      'Ah, my favourite customer has returned!', 'Silks, spices, shiny things. What do you seek?', 'The caravans arrived this morning. So many new goods!',
      'Come, come! A fair price for a fair friend.', 'I can smell adventure on you, friend.', 'What wonders have you found out there?',
      'My scales are honest and my tea is sweet.', 'Ah! The sands whispered that you would come today.', 'Step into the shade, friend, and let us trade.'],
    trade: ['A fair trade, and a happy one!', 'This leather is soft as a cloud. Well done.', 'Good pelts make good gear, my friend.',
      'Ah, the finest from the wild. I will turn it into something useful.', 'You have sharp eyes for good materials.', 'May this trade bring us both good fortune.'],
    sell: ['Sold! And for a very good price.', 'Ah, a beauty! I will find it a good home.', 'Your coins, counted twice. Honest as the sun.',
      'Treasures like this make my heart dance.', 'Here is your gold. Spend it wisely, friend!', 'A fine find! The caravans will love this one.'],
    medicine: ['A healing drink, sweet as honey.', 'Drink this and feel the strength return.', 'Fresh from the healer in the old town.',
      'Keep one in your pocket. Always.', 'A little potion for a big adventure.'],
    poor: ['Ah, not enough coin today, my friend.', 'Bring me some treasure and we will talk again!', 'Your purse is empty, but your heart is full.',
      'Go, hunt a little, and come back to me.'],
    bye: ['Go in peace, friend.', 'May your path be bright and your bag be full.', 'Come back soon, I will have new treasures!', 'Farewell, traveller. Mind the scorpions!'],
  },
  portal: {
    greet: ['The portal hums. Where shall it carry you?', 'Step through, and the world will change around you.', 'Many lands await the brave.',
      'The stones remember every traveller. Where to today?', 'Hot sands, cold snows, or fiery mountains?', 'Hold your breath. The portal tickles.',
      'Only the worthy may cross to the far lands. Grow strong!', 'I have guarded this gate for a hundred winters.', 'The stars are aligned. A fine day for travel.',
      'Choose your land, young hero.'],
  },
  room: {
    greet: ['Looking for your friends? Give me a room code!', 'Six numbers, and your friends are by your side.', 'Welcome! Make a room and share the code.',
      'A private room for you and your friends? Of course!', 'Friends make every adventure better.', 'The board is ready. Shall I find your friends?',
      'Ah, a party of heroes! Let me write it down.', 'Public lobby or private room? Your choice, friend.'],
  },
  quest: {
    greet: ['I have tasks for a brave heart. Will you help?', 'The village needs a hero today.', 'New quests are written on my scroll. Take a look!',
      'Help me, and I will reward you well.', 'Every day brings a new challenge.', 'Ah, a hero! Just who I was hoping to see.',
      'The weekly tasks are tough, but so are you.', 'Little by little, a hero is made.'],
    done: ['Wonderful! You did it!', 'The whole village thanks you.', 'Here is your reward. You earned every coin!', 'Ha! I knew you could do it.',
      'Your name will be sung in the market tonight.', 'Splendid work, young hero!', 'Another task done. The land is safer for it.'],
  },
};

// =====================================================================================
//  WILDLIFE MANAGER
// =====================================================================================
const HORSE_COUNT = { island: 4, snow: 4, desert: 3, volcano: 2 };
export function createWildlife({ THREE, scene, mat }) {
  const root = new THREE.Group(); root.name = 'wildlife'; scene.add(root);
  const list = [];                 // every creature in the world (animals + horses)
  const puffs = [];
  let E = null, zones = [], grid = new Map(), pool = [], target = 11, spawnT = 0, horseT = 0, lastNight = null, inited = false, nextId = 1;
  let isIsland = false, LC = { x: 0, z: 0 };
  const PL = { x: 0, z: 0, flying: false };
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const wl = { onHurtPlayer: null, onRoar: null, root };

  // ------------------------------------------------------------ ground queries (world coords)
  const walk = (x, z) => { try { return !!E.def.walkable(x - E.ox, z - E.oz); } catch (e) { return false; } };
  const forbidden = (x, z) => { for (const [zx, zz, r] of zones) if ((x - zx) ** 2 + (z - zz) ** 2 < r * r) return true; return false; };
  const okAt = (x, z) => walk(x, z) && !forbidden(x, z);
  const solidAt = (x, z, d = 2.2) => {
    if (!okAt(x, z)) return false;
    let n = 0; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (walk(x + Math.cos(a) * d, z + Math.sin(a) * d)) n++; }
    return n >= 8;
  };
  // habitats: island forest = local x < -5, meadow = local x > 0; other maps: far (> 35 m from centre) = forest/mountain, near = meadow
  const habTag = (x, z) => {
    const lx = x - E.ox, lz = z - E.oz;
    if (isIsland) return lx < -5 ? 'far' : lx > 0 ? 'near' : 'mid';
    return Math.hypot(lx - LC.x, lz - LC.z) > 35 ? 'far' : 'near';
  };
  const habOk = (hab, x, z) => {
    if (!hab || hab === 'any') return true;
    const t = habTag(x, z);
    return (hab === 'meadow') ? t === 'near' : t === 'far';
  };
  // colliders (trees, rocks) in a grid
  const cellKey = (x, z) => Math.floor(x / 8) + ',' + Math.floor(z / 8);
  function buildGrid() {
    grid = new Map();
    for (const c of (E.cols || [])) {
      const [x, z, r] = c;
      for (let ix = Math.floor((x - r) / 8); ix <= Math.floor((x + r) / 8); ix++) for (let iz = Math.floor((z - r) / 8); iz <= Math.floor((z + r) / 8); iz++) {
        const k = ix + ',' + iz; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(c);
      }
    }
  }
  function pushOut(A, rad) {
    const cs = grid.get(cellKey(A.x, A.z)); if (!cs) return;
    for (const [cx, cz, r] of cs) {
      const dx = A.x - cx, dz = A.z - cz, d = Math.hypot(dx, dz), m = r + rad;
      if (d < m && d > 1e-4) { const nx = cx + dx / d * m, nz = cz + dz / d * m; if (okAt(nx, nz)) { A.x = nx; A.z = nz; } }
    }
  }
  const inCollider = (x, z, pad) => { const cs = grid.get(cellKey(x, z)); if (!cs) return false; for (const [cx, cz, r] of cs) if (Math.hypot(x - cx, z - cz) < r + pad) return true; return false; };

  // ------------------------------------------------------------ map
  wl.setMap = (e) => {
    wl.clear();
    if (!e || !e.def || typeof e.def.walkable !== 'function') { E = null; return; }
    E = e; isIsland = e.id === 'island';
    LC = e.def.center ? { x: e.def.center.x, z: e.def.center.z } : { x: 0, z: 0 };
    if (isIsland) LC = { x: 0, z: 0 };
    zones = [];
    const Z = (p, extra) => { if (p && isFinite(p.x) && isFinite(p.z)) zones.push([p.x, p.z, (p.r || 0) + extra]); };
    Z(e.monsterArea, 5); Z(e.bossArena, 6); Z(e.spawn, 14); Z(e.portal, 6); Z(e.bossAltar, 5);
    buildGrid();
    // candidate spots on solid ground
    pool = [];
    const R = 95, cxw = E.ox + LC.x, czw = E.oz + LC.z;
    for (let i = 0; i < 2600 && pool.length < 900; i++) {
      const x = cxw + (Math.random() * 2 - 1) * R, z = czw + (Math.random() * 2 - 1) * R;
      if (solidAt(x, z) && !inCollider(x, z, 0.8)) pool.push([x, z, habTag(x, z)]);
    }
    target = 8 + Math.floor(Math.random() * 7);
    inited = false; spawnT = 0; horseT = 0; lastNight = null;
  };

  // ------------------------------------------------------------ spawning
  const kindsHere = () => Object.keys(ANIMALS).filter(k => E && ANIMALS[k].maps.includes(E.id));
  const fits = (def, night) => def.schedule === 'always' || (def.schedule === 'night') === !!night;
  function spotFor(hab, dMin, dMax) {
    const c = [];
    for (const p of pool) {
      if (hab && hab !== 'any' && !(hab === 'meadow' ? p[2] === 'near' : p[2] === 'far')) continue;
      const d = Math.hypot(p[0] - PL.x, p[1] - PL.z);
      if (d >= dMin && d <= dMax) c.push(p);
    }
    return c.length ? pick(c) : null;
  }
  function setOpacity(A, v) {
    for (const m of A.mats) { const tr = v < 0.999; if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; } m.opacity = v; }
  }
  function addCreature(A) {
    A.g.position.set(A.x, 0, A.z); A.g.rotation.y = A.rot;
    root.add(A.g); list.push(A);
    if (A.fade < 1) setOpacity(A, A.fade);
    return A;
  }
  function spawnAnimal(key, x, z, fadeIn = true) {
    const def = ANIMALS[key]; let b;
    try { b = def.build(THREE, mat); } catch (err) { console.error('animal build failed', key, err); return null; }
    const sc = (def.scale || 1) * rnd(0.9, 1.08);
    b.g.scale.setScalar(sc);
    const fl = def.fly;
    const A = {
      id: 'a' + (nextId++), key, def, g: b.g, inner: b.inner, parts: b.parts, mats: b.mats, sc,
      x, z, rot: Math.random() * TAU, hp: def.hp, maxHp: def.hp, state: 'idle', stT: rnd(0.5, 3), tx: x, tz: z, spd: 0, want: 0,
      a: { inner: b.inner, parts: b.parts, t: rnd(0, 20), spd: 0, gait: 0, graze: 0, look: 0, wind: 0, strike: 0, dead: 0, size: def.size || 1, alt: 0, fly: 0 },
      home: [x, z], fade: fadeIn ? 0 : 1, fadeDir: fadeIn ? 1 : 0, leaving: false, angry: 0, scared: 0, cd: rnd(0.5, 1.5), windT: 0,
      kb: [0, 0], flash: 0, blocked: 0, alt: 0, flyer: !!fl, cx: x, cz: z, cr: rnd(5, 10), ca: Math.random() * TAU, dying: false,
    };
    if (fl) { A.state = Math.random() < (fl.perch || 0) * 0.5 ? 'perch' : 'fly'; A.alt = A.state === 'fly' ? rnd(fl.alt[0], fl.alt[1]) : 0; A.altT = A.alt; A.a.fly = A.state === 'fly' ? 1 : 0; A.stT = rnd(8, 18); }
    b.g.traverse(o => { if (o.isMesh) o.frustumCulled = true; });
    return addCreature(A);
  }
  function spawnHorse(br, x, z, fadeIn = true) {
    const h = buildHorse(THREE, br);
    const A = {
      id: 'h' + (nextId++), key: 'horse', horse: br, isHorse: true, def: { name: br.name, speed: br.speed, walk: 1.3, r: 0.7, h: 1.8, temper: 'calm', schedule: 'always' },
      g: h.g, inner: h.inner, parts: h.parts, mats: h.mats, sc: h.scale, seatY: h.seatY, seatZ: h.seatZ,
      x, z, rot: Math.random() * TAU, state: 'graze', stT: rnd(2, 6), tx: x, tz: z, spd: 0, want: 0,
      a: { inner: h.inner, parts: h.parts, t: rnd(0, 20), spd: 0, gait: 0, graze: 0, look: 0, wind: 0, strike: 0, dead: 0 },
      home: [x, z], fade: fadeIn ? 0 : 1, fadeDir: fadeIn ? 1 : 0, kb: [0, 0], flash: 0, blocked: 0, tame: false, alt: 0,
    };
    return addCreature(A);
  }
  function remove(A) {
    const i = list.indexOf(A); if (i >= 0) list.splice(i, 1);
    if (A.g.parent) A.g.parent.remove(A.g);
    for (const m of A.mats) m.dispose();
  }
  function populate(night, initial) {
    const keys = kindsHere().filter(k => fits(ANIMALS[k], night));
    if (!keys.length) return;
    const alive = list.filter(A => !A.isHorse && !A.leaving && !A.dying);
    let need = target - alive.length;
    if (need <= 0) return;
    let guard = initial ? 8 : 2;
    while (need > 0 && guard-- > 0) {
      const cands = keys.filter(k => alive.filter(A => A.key === k).length < (ANIMALS[k].max || 5));
      if (!cands.length) return;
      let tot = 0; for (const k of cands) tot += ANIMALS[k].w || 10;
      let r = Math.random() * tot, key = cands[0];
      for (const k of cands) { r -= ANIMALS[k].w || 10; if (r <= 0) { key = k; break; } }
      const def = ANIMALS[key];
      const p = spotFor(def.habitat, initial ? 12 : 24, 70) || spotFor(def.habitat, 10, 95) || spotFor('any', 12, 90);
      if (!p) return;
      const grp = def.group || [1, 1], n = Math.min(need, grp[0] + Math.floor(Math.random() * (grp[1] - grp[0] + 1)));
      for (let i = 0; i < n; i++) {
        let x = p[0], z = p[1];
        if (i > 0) for (let k = 0; k < 8; k++) { const a = Math.random() * TAU, d = rnd(1.5, 4); const nx = p[0] + Math.cos(a) * d, nz = p[1] + Math.sin(a) * d; if (solidAt(nx, nz, 1.2)) { x = nx; z = nz; break; } }
        const A = spawnAnimal(key, x, z, true);
        if (A) { alive.push(A); need--; }
      }
    }
  }
  function populateHorses(initial) {
    if (!E) return;
    const want = HORSE_COUNT[E.id] ?? 0; if (!want) return;
    const wild = list.filter(A => A.isHorse && !A.tame).length;
    if (wild >= want) return;
    const breeds = HORSES.filter(h => (h.maps || []).includes(E.id)); if (!breeds.length) return;
    for (let i = wild; i < want; i++) {
      let tot = 0; for (const b of breeds) tot += b.w || 1;
      let r = Math.random() * tot, br = breeds[0]; for (const b of breeds) { r -= b.w || 1; if (r <= 0) { br = b; break; } }
      const p = spotFor('forest', initial ? 14 : 30, 85) || spotFor('any', 14, 90);
      if (!p) return;
      spawnHorse(br, p[0], p[1], true);
      if (!initial) return;    // one at a time later on
    }
  }

  // ------------------------------------------------------------ behaviour helpers
  function wanderTarget(A, dMin = 3, dMax = 10) {
    const hab = A.isHorse ? null : A.def.habitat;
    for (let k = 0; k < 10; k++) {
      const a = Math.random() * TAU, d = rnd(dMin, dMax);
      let x = A.x + Math.cos(a) * d, z = A.z + Math.sin(a) * d;
      // stay near home
      const leash = A.isHorse ? 18 : 26;
      if (Math.hypot(x - A.home[0], z - A.home[1]) > leash) { x = lerp(x, A.home[0], 0.5); z = lerp(z, A.home[1], 0.5); }
      if (!solidAt(x, z, 1.4) || inCollider(x, z, 0.6)) continue;
      if (hab && !habOk(hab, x, z)) continue;
      if (!okAt((x + A.x) / 2, (z + A.z) / 2)) continue;
      A.tx = x; A.tz = z; return true;
    }
    return false;
  }
  function fleeTarget(A, fx, fz, dist = 9) {
    const base = Math.atan2(A.x - fx, A.z - fz);
    for (const off of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2.2, -2.2]) {
      const a = base + off, x = A.x + Math.sin(a) * dist, z = A.z + Math.cos(a) * dist;
      if (okAt(x, z) && okAt(A.x + Math.sin(a) * dist * 0.5, A.z + Math.cos(a) * dist * 0.5)) { A.tx = x; A.tz = z; return true; }
    }
    return false;
  }
  // steer toward (tx,tz) at speed `want`; returns distance left
  function steer(A, dt, turnRate = 4) {
    const dx = A.tx - A.x, dz = A.tz - A.z, d = Math.hypot(dx, dz);
    if (d > 0.05) {
      const h = Math.atan2(dx, dz), da = angDiff(A.rot, h);
      A.rot += clamp(da, -turnRate * dt, turnRate * dt);
      // slow down for sharp turns and on arrival
      const slow = Math.max(0.2, Math.cos(Math.min(Math.PI / 2, Math.abs(da))));
      A.want *= slow * clamp(d / 1.2, 0.3, 1);
    } else A.want = 0;
    return d;
  }
  function moveStep(A, dt) {
    const stepX = Math.sin(A.rot) * A.spd * dt + A.kb[0] * dt, stepZ = Math.cos(A.rot) * A.spd * dt + A.kb[1] * dt;
    A.kb[0] *= Math.max(0, 1 - dt * 6); A.kb[1] *= Math.max(0, 1 - dt * 6);
    if (Math.abs(stepX) + Math.abs(stepZ) < 1e-6) return true;
    const nx = A.x + stepX, nz = A.z + stepZ;
    const ok = (x, z) => A.flyer && A.alt > 0.8 ? walk(x, z) : okAt(x, z);
    if (ok(nx, nz)) { A.x = nx; A.z = nz; A.blocked = 0; }
    else if (ok(nx, A.z)) { A.x = nx; A.blocked += dt * 0.5; }
    else if (ok(A.x, nz)) { A.z = nz; A.blocked += dt * 0.5; }
    else { A.spd *= 0.3; A.blocked += dt; A.kb[0] = A.kb[1] = 0; return false; }
    return true;
  }
  const roar = (A, kind) => { try { if (wl.onRoar && kind && kind !== 'none') wl.onRoar(kind, A.x, A.z); } catch (e) {} };

  // ------------------------------------------------------------ per-creature update
  function updateCreature(A, dt, night) {
    const a = A.a, def = A.def; a.t += dt;
    const dx = PL.x - A.x, dz = PL.z - A.z, dP = Math.hypot(dx, dz);
    // fade in / out
    if (A.fadeDir) {
      A.fade += A.fadeDir * dt / 1.6;
      if (A.fade >= 1) { A.fade = 1; A.fadeDir = 0; }
      if (A.fade <= 0) { remove(A); return; }
      setOpacity(A, A.fade);
    }
    // hit flash
    if (A.flash > 0) { A.flash -= dt; const f = 1 + Math.max(0, A.flash) / 0.18 * 1.8; for (const m of A.mats) m.color.setScalar(f); if (A.flash <= 0) for (const m of A.mats) m.color.setScalar(1); }
    a.strike = Math.max(0, (a.strike || 0) - dt);
    A.cd -= dt; A.angry -= dt; A.scared -= dt;
    // dying: tip over, shrink, puff
    if (A.dying) {
      a.dead += dt; a.spd = 0; A.spd = 0;
      if (A.flyer) { A.alt = Math.max(0, A.alt - dt * 6); a.alt = A.alt; a.fly = ease(a.fly, 0, dt, 4); }
      if (a.dead > 0.65) {
        const s = 1 - sstep(0.65, 1.15, a.dead); A.g.scale.setScalar(A.sc * Math.max(0.001, s));
        if (!A.puffed) { A.puffed = true; puff(A.x, A.alt + 0.3 * A.sc, A.z, A.sc); }
      }
      moveStep(A, dt);
      def.anim(a, dt);
      A.g.position.set(A.x, 0, A.z);
      if (a.dead > 1.2) remove(A);
      return;
    }
    const playerSafe = PL.flying || forbidden(PL.x, PL.z);
    A.want = 0;
    let look = null;
    if (A.isHorse) {
      horseBrain(A, dt, dP, dx, dz);
    } else if (A.leaving) {
      // walk/run off, then fade away
      A.stT -= dt;
      if (A.state !== 'leave' || A.blocked > 0.6 || Math.hypot(A.tx - A.x, A.tz - A.z) < 1.5) { fleeTarget(A, PL.x, PL.z, 10) || wanderTarget(A, 4, 10); A.state = 'leave'; }
      A.want = dP < 18 ? def.speed * 0.7 : (def.walk || 1) * 1.5;
      if (A.flyer) { A.altT = (def.fly.alt[1]) + 4; }
      if ((A.stT <= 0 || dP > 40) && A.fadeDir === 0) A.fadeDir = -1;
    } else if (A.flyer) {
      flyerBrain(A, dt, dP, dx, dz, playerSafe);
    } else {
      const hostile = !playerSafe && (def.temper === 'aggressive' || A.angry > 0) && (def.dmg > 0);
      const range = A.angry > 0 ? 30 : (def.aggro || 0);
      if (hostile && dP < range && Math.hypot(PL.x - A.home[0], PL.z - A.home[1]) < 45) {
        // chase + attack
        A.state = 'chase'; a.alert = 1;
        const reach = (def.reach || 1.1) + def.r * A.sc * 0.5;
        if (dP > reach) {
          A.tx = PL.x; A.tz = PL.z; A.want = def.speed;
          if (A.windT > 0) { A.windT = 0; a.wind = 0; }
        } else {
          A.tx = A.x + dx * 0.01; A.tz = A.z + dz * 0.01;
          A.rot += clamp(angDiff(A.rot, Math.atan2(dx, dz)), -5 * dt, 5 * dt);
          if (A.windT > 0) {
            A.windT -= dt; a.wind = 1 - A.windT / 0.5;
            if (A.windT <= 0) {
              a.wind = 0; a.strike = 0.3; A.cd = def.cd || 1.6;
              if (dP < reach + 0.8) { try { wl.onHurtPlayer && wl.onHurtPlayer(def.dmg, def.name); } catch (e) {} }
              roar(A, def.roar);
            }
          } else if (A.cd <= 0) { A.windT = 0.5; }
        }
      } else if ((def.temper === 'flee' && dP < (def.fear || 7) && !PL.flying) || A.scared > 0) {
        if (A.state !== 'flee' || A.blocked > 0.4 || Math.hypot(A.tx - A.x, A.tz - A.z) < 2) { if (!fleeTarget(A, PL.x, PL.z, 9)) wanderTarget(A, 3, 8); A.state = 'flee'; A.blocked = 0; }
        A.want = def.speed; a.alert = 1;
        if (dP > (def.fear || 7) + 6 && A.scared <= 0) { A.state = 'idle'; A.stT = rnd(1, 3); }
      } else {
        a.alert = 0; a.wind = 0; A.windT = 0;
        if (A.state === 'chase' || A.state === 'flee') { A.state = 'idle'; A.stT = rnd(1, 3); A.home = [A.x, A.z]; }
        A.stT -= dt;
        if (A.state === 'walk') {
          A.want = def.walk || 1;
          if (Math.hypot(A.tx - A.x, A.tz - A.z) < 0.6 || A.stT <= 0 || A.blocked > 0.5) { A.state = Math.random() < 0.55 ? 'graze' : 'idle'; A.stT = rnd(2, 6); }
        } else if (A.stT <= 0) {
          const r = Math.random();
          if (r < 0.55 && wanderTarget(A)) { A.state = 'walk'; A.stT = 12; }
          else { A.state = r < 0.8 ? 'graze' : 'idle'; A.stT = rnd(2, 6); }
        }
        if (dP < 7 && !PL.flying) look = Math.atan2(dx, dz);   // curious: watch the player
      }
    }
    // steer + move
    const turn = A.flyer ? 2.6 : (A.state === 'flee' || A.state === 'chase' ? 6 : 3);
    if (A.want > 0) steer(A, dt, turn);
    A.spd = ease(A.spd, A.want, dt, A.want > A.spd ? 3 : 5);
    if (!moveStep(A, dt) && A.state === 'walk') A.stT = 0;
    if (!A.flyer || A.alt < 0.3) pushOut(A, (def.r || 0.4) * 0.6 * A.sc);
    // keep a little personal space from the player (except attackers)
    if (dP < (def.r || 0.4) * A.sc + 0.45 && A.state !== 'chase' && !A.flyer) { const k = ((def.r || 0.4) * A.sc + 0.45 - dP); const nx = A.x - dx / (dP || 1) * k, nz = A.z - dz / (dP || 1) * k; if (okAt(nx, nz)) { A.x = nx; A.z = nz; } }
    // animation inputs
    a.spd = A.spd / (A.sc || 1);
    const walkS = def.walk || 1;
    a.gait = clamp((A.spd - walkS * 1.2) / Math.max(0.5, def.speed * 0.75 - walkS * 1.2), 0, 1);
    a.graze = ease(a.graze, A.state === 'graze' ? 1 : 0, dt, 3);
    if (look !== null) { a.look = clamp(angDiff(A.rot, look), -1, 1); a.lookP = 0; }
    else if (A.state === 'idle') { a.look = Math.sin(a.t * 0.6 + A.id.length) * 0.6; }
    else a.look = 0;
    if (A.flyer) { a.alt = A.alt; }
    def.anim ? def.anim(a, dt) : animQuad(a, dt);
    A.g.position.set(A.x, 0, A.z); A.g.rotation.y = A.rot;
    A.g.visible = dP < 110;
  }
  function horseBrain(A, dt, dP, dx, dz) {
    const a = A.a;
    A.stT -= dt;
    if (dP < 4.5 && !PL.flying) {           // calm, curious: stop and look at the player
      if (A.state === 'walk' || A.state === 'trot') { A.state = 'idle'; A.stT = rnd(2, 4); }
      a.look = clamp(angDiff(A.rot, Math.atan2(dx, dz)), -0.9, 0.9);
    } else a.look = A.state === 'idle' ? Math.sin(a.t * 0.5) * 0.5 : 0;
    if (A.state === 'walk' || A.state === 'trot') {
      A.want = A.state === 'trot' ? Math.min(3.2, A.horse.speed * 0.35) : 1.3;
      if (Math.hypot(A.tx - A.x, A.tz - A.z) < 0.8 || A.stT <= 0 || A.blocked > 0.5) { A.state = Math.random() < 0.65 ? 'graze' : 'idle'; A.stT = rnd(4, 10); }
    } else if (A.stT <= 0) {
      const r = Math.random();
      if (r < 0.5 && wanderTarget(A, 4, 12)) { A.state = Math.random() < 0.2 ? 'trot' : 'walk'; A.stT = 14; }
      else { A.state = r < 0.85 ? 'graze' : 'idle'; A.stT = rnd(4, 10); }
    }
  }
  function flyerBrain(A, dt, dP, dx, dz, playerSafe) {
    const a = A.a, def = A.def, F = def.fly;
    A.stT -= dt;
    const hostile = !playerSafe && (def.temper === 'aggressive' || A.angry > 0) && def.dmg > 0;
    const reach = def.reach || 1.1;
    if (hostile && dP < (A.angry > 0 ? 25 : (def.aggro || 10)) && A.cd <= 0) {
      // swoop at the player
      A.state = 'swoop'; A.tx = PL.x; A.tz = PL.z; A.want = def.speed * 1.1; A.altT = 1.5; a.dive = 1;
      if (dP < reach + 0.4 && A.alt < 2.2) {
        try { wl.onHurtPlayer && wl.onHurtPlayer(def.dmg, def.name); } catch (e) {}
        roar(A, def.roar); a.strike = 0.3; A.cd = (def.cd || 2) + rnd(0.5, 1.5); A.state = 'fly'; A.altT = rnd(F.alt[0], F.alt[1]);
        A.cx = A.x - dx * 0.5; A.cz = A.z - dz * 0.5; a.dive = 0;
      }
    } else if (A.state === 'perch') {
      A.altT = 0; A.want = 0; a.dive = 0;
      if ((def.temper === 'flee' && dP < (def.fear || 7)) || A.stT <= 0 || A.scared > 0) { A.state = 'fly'; A.stT = rnd(12, 25); A.altT = rnd(F.alt[0], F.alt[1]); roar(A, 'bird'); }
      a.look = dP < 10 ? clamp(angDiff(A.rot, Math.atan2(dx, dz)), -1.6, 1.6) : Math.sin(a.t * 0.7) * 1.2;
      a.peck = def.temper === 'flee' ? Math.max(0, Math.sin(a.t * 1.3)) ** 6 * 0.6 : 0;
    } else if (A.state === 'land') {
      A.want = Math.min(def.speed * 0.6, Math.hypot(A.tx - A.x, A.tz - A.z) * 1.5); A.altT = Math.hypot(A.tx - A.x, A.tz - A.z) < 1 ? 0 : Math.min(A.alt, 2);
      if (A.alt < 0.05 && Math.hypot(A.tx - A.x, A.tz - A.z) < 1) { A.state = 'perch'; A.stT = rnd(6, 14); }
      if (A.stT <= -10 || A.blocked > 1.5) { A.state = 'fly'; A.stT = rnd(8, 15); A.altT = rnd(F.alt[0], F.alt[1]); A.blocked = 0; }
    } else {
      // circle around (cx, cz); the circle drifts around the habitat
      A.state = 'fly'; a.dive = 0;
      if (!A.altT) A.altT = rnd(F.alt[0], F.alt[1]);
      A.ca += dt * def.speed * 0.6 / A.cr;
      A.tx = A.cx + Math.cos(A.ca) * A.cr; A.tz = A.cz + Math.sin(A.ca) * A.cr;
      A.want = def.speed * 0.6;
      if (A.stT <= 0) {
        if ((F.perch || 0) > 0 && Math.random() < F.perch) {
          const p = spotFor(def.habitat, 0, 30) || spotFor('any', 0, 40);
          const near = p && Math.hypot(p[0] - A.x, p[1] - A.z) < 35 ? p : null;
          if (near) { A.tx = near[0]; A.tz = near[1]; A.state = 'land'; A.stT = 0; }
          else A.stT = rnd(5, 10);
        } else {
          const p = spotFor(def.habitat, 0, 60);
          if (p && Math.hypot(p[0] - A.home[0], p[1] - A.home[1]) < 40) { A.cx = p[0]; A.cz = p[1]; A.cr = rnd(5, 12); }
          A.stT = rnd(8, 16); A.altT = rnd(F.alt[0], F.alt[1]);
        }
      }
      if (!walk(A.tx, A.tz)) { A.cx = lerp(A.cx, A.home[0], 0.5); A.cz = lerp(A.cz, A.home[1], 0.5); }
    }
    if (A.state === 'land') A.tx = A.tx;
    A.alt = ease(A.alt, A.altT, dt, A.state === 'swoop' ? 2.2 : 1.2);
    if (A.alt < 0.02 && A.altT === 0) A.alt = 0;
    a.fly = ease(a.fly, A.alt > 0.12 || A.state === 'fly' || A.state === 'swoop' ? 1 : 0, dt, 5);
    a.glide = F.glide ? (Math.sin(a.t * 0.4) > -0.2 ? 0.9 : 0) : (Math.sin(a.t * 0.9) > 0.6 ? 0.6 : 0);
    a.flapRate = F.flap || 5;
  }
  function puff(x, y, z, s = 1) {
    const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: '#f4f1ea', transparent: true, opacity: 0.85, depthWrite: false });
    const bits = [];
    for (let i = 0; i < 9; i++) {
      const o = new THREE.Mesh(puffGeo, m); const a = i / 9 * TAU;
      o.userData.v = [Math.cos(a) * rnd(0.6, 1.4), rnd(0.4, 1.4), Math.sin(a) * rnd(0.6, 1.4)];
      o.position.set(0, 0, 0); o.scale.setScalar(0.12 * s); g.add(o); bits.push(o);
    }
    g.position.set(x, y, z); root.add(g);
    puffs.push({ g, m, bits, t: 0, s });
  }
  function updatePuffs(dt) {
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i]; p.t += dt;
      for (const o of p.bits) { const v = o.userData.v; o.position.x += v[0] * dt * p.s; o.position.y += v[1] * dt * p.s; o.position.z += v[2] * dt * p.s; o.scale.setScalar((0.12 + p.t * 0.45) * p.s); }
      p.m.opacity = 0.85 * (1 - p.t / 0.9);
      if (p.t > 0.9) { root.remove(p.g); p.m.dispose(); puffs.splice(i, 1); }
    }
  }

  // ------------------------------------------------------------ main update
  wl.update = (dt, o = {}) => {
    if (!E) return;
    dt = Math.min(Math.max(dt || 0, 0), 0.1);
    PL.x = o.px ?? PL.x; PL.z = o.pz ?? PL.z; PL.flying = !!o.flying;
    const night = !!o.night;
    if (!inited) { inited = true; lastNight = night; populate(night, true); populateHorses(true); }
    if (night !== lastNight) {
      // dusk / dawn: animals of the other schedule walk off and fade out
      for (const A of list) if (!A.isHorse && !A.dying && !fits(A.def, night)) { A.leaving = true; A.state = 'leaveStart'; A.stT = rnd(4, 8); }
      lastNight = night; spawnT = rnd(1, 3);
    }
    spawnT -= dt;
    if (spawnT <= 0) {
      spawnT = 1.5;
      for (const A of list) if (!A.dying && !A.fadeDir && Math.hypot(A.x - PL.x, A.z - PL.z) > (A.isHorse ? (A.tame ? 400 : 150) : 110)) A.fadeDir = -1;
      populate(night, false);
    }
    horseT -= dt; if (horseT <= 0) { horseT = 6; populateHorses(false); }
    for (let i = list.length - 1; i >= 0; i--) { const A = list[i]; if (A) updateCreature(A, dt, night); }
    updatePuffs(dt);
  };

  // ------------------------------------------------------------ combat
  function hitFn(A) {
    return (dmg = 10, dx = 0, dz = 0) => {
      if (A.dying || A.isHorse || list.indexOf(A) < 0) return { killed: false, pelt: null, xp: 0, x: A.x, z: A.z };
      const def = A.def;
      A.hp -= dmg; A.flash = 0.18;
      let l = Math.hypot(dx, dz); if (l < 1e-4) { dx = A.x - PL.x; dz = A.z - PL.z; l = Math.hypot(dx, dz) || 1; }
      const k = clamp(5 / (def.mass || 1), 1.2, 7);
      A.kb = [dx / l * k, dz / l * k];
      roar(A, def.roar);
      if (A.hp <= 0) {
        A.dying = true; A.a.dead = 0.001; A.spd = 0; A.want = 0; A.fadeDir = 0; A.fade = 1; setOpacity(A, 1);
        return { killed: true, pelt: def.pelt, xp: def.xp, x: A.x, z: A.z, name: def.name, kind: A.key };
      }
      if (def.temper === 'flee') { A.scared = 6; A.state = 'fleeStart'; }
      else { A.angry = 20; A.cd = Math.min(A.cd, 0.6); }
      if (A.flyer) { A.alt = Math.min(A.alt, 1.3); if (A.state === 'perch') { A.state = 'fly'; A.altT = 3; } }
      return { killed: false, pelt: null, xp: 0, x: A.x, z: A.z };
    };
  }
  wl.targets = () => {
    const out = [];
    for (const A of list) {
      if (A.isHorse || A.dying || A.fade < 0.5) continue;
      if (A.flyer && A.alt > 2.4) continue;
      if (!A.hit) A.hit = hitFn(A);
      const r = (A.def.r || 0.4) * A.sc, h = (A.def.h || 0.8) * A.sc;
      out.push({ x: A.x, z: A.z, r, h: h + (A.alt || 0), y: A.alt || 0, name: A.def.name, roar: A.def.roar, kind: A.key, hp: A.hp, maxHp: A.maxHp, id: A.id, hit: A.hit });
    }
    return out;
  };

  // ------------------------------------------------------------ horses
  wl.nearestHorse = (x, z, maxDist = 3) => {
    let best = null, bd = maxDist;
    for (const A of list) {
      if (!A.isHorse || A.dying || A.fade < 0.5) continue;
      const d = Math.hypot(A.x - x, A.z - z);
      if (d <= bd) { bd = d; best = A; }
    }
    return best ? { id: best.id, name: best.horse.name, speed: best.horse.speed, x: best.x, z: best.z, breed: best.horse.id, tame: !!best.tame, dist: bd } : null;
  };
  wl.mount = (horseId) => {
    const A = list.find(h => h.isHorse && h.id === horseId);
    if (!A) return null;
    const i = list.indexOf(A); list.splice(i, 1);
    if (A.g.parent) A.g.parent.remove(A.g);
    A.fade = 1; A.fadeDir = 0; setOpacity(A, 1); for (const m of A.mats) m.color.setScalar(1);
    A.g.position.set(0, 0, A.seatZ); A.g.rotation.set(0, Math.PI, 0); A.g.visible = true;
    A.parts.saddle.visible = true;
    A.a.graze = 0; A.a.look = 0; A.a.spd = 0; A.parts.neck.rotation.set(0, 0, 0);
    const model = new THREE.Group(); model.name = 'riddenHorse'; model.add(A.g);
    model.userData.horse = A; model.userData.seatY = A.seatY; model.userData.bob = 0;
    return { model, speed: A.horse.speed, name: A.horse.name, id: A.id, breed: A.horse.id, seatY: A.seatY };
  };
  wl.dismount = (model, x, z, rotY = 0) => {
    const A = model && model.userData && model.userData.horse; if (!A) return;
    if (model.parent) model.parent.remove(model);
    model.remove(A.g);
    model.userData.horse = null;
    let hx = x + Math.sin(rotY) * A.seatZ, hz = z + Math.cos(rotY) * A.seatZ;
    if (E && !walk(hx, hz)) { hx = x; hz = z; }
    A.x = hx; A.z = hz; A.rot = rotY + Math.PI; A.home = [hx, hz];
    A.tame = true; A.state = 'idle'; A.stT = rnd(3, 6); A.spd = 0; A.want = 0; A.kb = [0, 0]; A.blocked = 0;
    A.inner.position.set(0, 0, 0); A.inner.rotation.set(0, 0, 0);
    A.g.rotation.set(0, A.rot, 0); A.g.scale.setScalar(A.sc);
    addCreature(A);
  };
  wl.animateRidden = (model, speed01 = 0, dt = 0.016) => {
    const A = model && model.userData && model.userData.horse; if (!A) return;
    dt = Math.min(Math.max(dt, 0), 0.1);
    const a = A.a, s = clamp(speed01, 0, 1);
    a.t += dt; a.spd = s * A.horse.speed / A.sc;
    const gt = s < 0.12 ? 0 : s < 0.45 ? lerp(0.15, 0.5, (s - 0.12) / 0.33) : lerp(0.6, 1, clamp((s - 0.45) / 0.3, 0, 1));
    a.gait = ease(a.gait || 0, gt, dt, 4);
    a.graze = 0; a.look = 0; a.alert = s > 0.5 ? 0.5 : 0;
    animQuad(a, dt);
    model.userData.bob = a.inner.position.y * A.sc;
  };

  // ------------------------------------------------------------ cleanup
  wl.clear = () => {
    for (const A of list.slice()) remove(A);
    list.length = 0;
    for (const p of puffs) { root.remove(p.g); p.m.dispose(); }
    puffs.length = 0;
    E = null; pool = []; zones = []; grid = new Map(); inited = false;
  };
  // debug / tests
  wl._list = list;
  wl._okAt = (x, z) => E ? okAt(x, z) : false;
  wl._walk = (x, z) => E ? walk(x, z) : false;
  wl._pool = () => pool;
  wl._spawnHorse = (breedId, x, z) => { const br = HORSES.find(h => h.id === breedId); return br ? spawnHorse(br, x, z, false) : null; };
  wl._spawnAnimal = (key, x, z) => ANIMALS[key] ? spawnAnimal(key, x, z, false) : null;
  return wl;
}
