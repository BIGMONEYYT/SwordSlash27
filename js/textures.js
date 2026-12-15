// Smooth, seamless canvas textures + shared smooth materials.
// Used by the core game and by the map builders.

// smoothTex(THREE, base, specks, opts) -> THREE.CanvasTexture
//   base:   '#hex' background colour
//   specks: ['#hex', ...] colours of the soft blotches
//   opts:   { size=256, blobs=160, rMin=6, rMax=30, alpha=[0.18,0.45], grain=0.06, repeat=[1,1], R=Math.random }
export function smoothTex(THREE, base, specks, opts = {}) {
  const { size = 256, blobs = 160, rMin = 6, rMax = 30, alpha = [0.18, 0.45], grain = 0.06, repeat = [1, 1], R = Math.random } = opts;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  // soft round blotches, drawn wrapped so the texture tiles with no seams
  for (let i = 0; i < blobs; i++) {
    const x = R() * size, y = R() * size, r = rMin + R() * (rMax - rMin);
    const col = specks[Math.floor(R() * specks.length)];
    const a = alpha[0] + R() * (alpha[1] - alpha[0]);
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      const cx = x + ox, cy = y + oy;
      if (cx + r < 0 || cx - r > size || cy + r < 0 || cy - r > size) continue;
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grd.addColorStop(0, hexA(col, a)); grd.addColorStop(1, hexA(col, 0));
      g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    }
  }
  // a little fine grain so it doesn't look plastic
  if (grain > 0) {
    const img = g.getImageData(0, 0, size, size), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (R() - 0.5) * 255 * grain; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(img, 0, 0);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.repeat.set(repeat[0], repeat[1]);
  return t;
}
function hexA(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(ch => ch + ch).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// makeMat(THREE) -> mat(color, extra) : cached MeshStandardMaterial with smooth shading.
// Same colour + same extra options => the same material object (so meshes can be merged).
export function makeMat(THREE) {
  const cache = new Map();
  return (color, extra = {}) => {
    const k = color + JSON.stringify(extra);
    if (!cache.has(k)) cache.set(k, new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...extra }));
    return cache.get(k);
  };
}

// Seeded random number generator (same numbers every time for the same seed)
export function seeded(seed) {
  let s = seed % 2147483647; if (s <= 0) s += 2147483646;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

// ---------------------------------------------------------------------------------------
//  Extra procedural textures for the core game (all seamless, smooth, LinearFilter + mipmaps)
// ---------------------------------------------------------------------------------------
function toTex(THREE, c, repeat = [1, 1], color = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8;
  t.repeat.set(repeat[0], repeat[1]);
  return t;
}
// draws fn(g, ox, oy) 9 times so shapes that cross an edge wrap around (seamless)
function wrapDraw(size, fn) { for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) fn(ox, oy); }

// Wood planks, light & neutral so a material/vertex colour tints it. planks = boards across the texture.
export function planksTex(THREE, opts = {}) {
  const { size = 256, planks = 4, R = Math.random, repeat = [1, 1] } = opts;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), ph = size / planks;
  g.fillStyle = '#e6d6c4'; g.fillRect(0, 0, size, size);
  for (let p = 0; p < planks; p++) {
    const y0 = p * ph, tone = 0.86 + R() * 0.14;
    g.fillStyle = `rgba(${Math.round(232 * tone)},${Math.round(214 * tone)},${Math.round(192 * tone)},1)`; g.fillRect(0, y0, size, ph);
    // grain: long soft wavy lines
    for (let k = 0; k < 14; k++) {
      const yy = y0 + R() * ph, a = 0.05 + R() * 0.12, amp = 1 + R() * 3, f = 0.01 + R() * 0.03, ph0 = R() * 7;
      g.strokeStyle = `rgba(90,60,35,${a})`; g.lineWidth = 0.8 + R() * 1.6; g.beginPath();
      for (let x = 0; x <= size; x += 4) { const y = yy + Math.sin(x * f * 6.283 / 6.283 * 6.283 / size * 40 + ph0) * amp; x ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    }
    // a knot or two
    if (planks > 1 && R() < 0.6) { const kx = R() * size, ky = y0 + ph * (0.3 + R() * 0.4); const grd = g.createRadialGradient(kx, ky, 0, kx, ky, ph * 0.3); grd.addColorStop(0, 'rgba(80,50,28,0.45)'); grd.addColorStop(1, 'rgba(80,50,28,0)'); g.fillStyle = grd; g.beginPath(); g.ellipse(kx, ky, ph * 0.45, ph * 0.22, 0, 0, 7); g.fill(); }
    // seams between boards (soft dark line + light highlight)
    if (planks > 1) {
      g.fillStyle = 'rgba(60,38,20,0.55)'; g.fillRect(0, y0, size, Math.max(1.5, size / 170));
      g.fillStyle = 'rgba(255,240,220,0.25)'; g.fillRect(0, y0 + Math.max(1.5, size / 170), size, 1);
      // end joints, offset per board
      const jx = (R() * size) | 0; g.fillStyle = 'rgba(60,38,20,0.5)'; g.fillRect(jx, y0, 2, ph);
      g.fillStyle = 'rgba(40,30,20,0.6)'; for (const nx of [jx - 8, jx + 10]) { const xx = (nx + size) % size; g.beginPath(); g.arc(xx, y0 + ph * 0.3, 1.6, 0, 7); g.arc(xx, y0 + ph * 0.7, 1.6, 0, 7); g.fill(); }
    }
  }
  // edge darkening for single-board grain textures
  if (planks === 1) { const grd = g.createLinearGradient(0, 0, 0, size); grd.addColorStop(0, 'rgba(70,45,25,0.35)'); grd.addColorStop(0.12, 'rgba(70,45,25,0)'); grd.addColorStop(0.88, 'rgba(70,45,25,0)'); grd.addColorStop(1, 'rgba(70,45,25,0.35)'); g.fillStyle = grd; g.fillRect(0, 0, size, size); }
  return toTex(THREE, c, repeat);
}

// Flagstone / tile floor. base + specks like smoothTex, plus soft grout lines between irregular stones.
export function stoneTilesTex(THREE, base, specks, opts = {}) {
  const { size = 512, rows = 6, grout = 'rgba(40,32,26,0.38)', R = Math.random, repeat = [1, 1], blobs = 260 } = opts;
  const t = smoothTex(THREE, base, specks, { size, blobs, rMin: 6, rMax: 28, R, repeat, grain: 0.04 });
  const c = t.image, g = c.getContext('2d'), rh = size / rows;
  // per-stone tone variation + bevel
  for (let r = 0; r < rows; r++) {
    let x = (r % 2) * rh * 0.5 - rh;
    while (x < size) {
      const w = rh * (0.8 + R() * 0.9), y = r * rh;
      const tone = (R() - 0.5) * 0.16;
      wrapDraw(size, (ox, oy) => {
        g.fillStyle = tone > 0 ? `rgba(255,250,240,${tone})` : `rgba(30,25,20,${-tone})`; g.fillRect(x + ox + 2, y + oy + 2, w - 4, rh - 4);
        const grd = g.createLinearGradient(0, y + oy, 0, y + oy + rh); grd.addColorStop(0, 'rgba(255,255,255,0.10)'); grd.addColorStop(0.15, 'rgba(255,255,255,0)'); grd.addColorStop(0.85, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(0,0,0,0.16)');
        g.fillStyle = grd; g.fillRect(x + ox, y + oy, w, rh);
        g.strokeStyle = grout; g.lineWidth = Math.max(1.5, size / 220); g.strokeRect(x + ox, y + oy, w, rh);
      });
      x += w;
    }
  }
  t.needsUpdate = true; return t;
}

// Lush grass: soft colour blotches + lots of tiny blade strokes (seamless)
export function grassTex(THREE, opts = {}) {
  const { size = 512, R = Math.random, repeat = [1, 1], base = '#6aa63e', specks = ['#5d9a36', '#78b447', '#649f3a', '#82bb4e', '#55902f'], blades = ['#4f8f2e', '#86c452', '#5ea538', '#98d060'] } = opts;
  const t = smoothTex(THREE, base, specks, { size, blobs: 260, rMin: 10, rMax: 60, R, repeat, grain: 0.03 });
  const g = t.image.getContext('2d');
  for (let i = 0; i < size * 7; i++) {
    const x = R() * size, y = R() * size, l = 3 + R() * 6, a = -Math.PI / 2 + (R() - 0.5) * 0.9;
    g.strokeStyle = blades[(R() * blades.length) | 0]; g.globalAlpha = 0.25 + R() * 0.35; g.lineWidth = 1 + R();
    wrapDraw(size, (ox, oy) => { if (x + ox < -10 || x + ox > size + 10 || y + oy < -10 || y + oy > size + 10) return; g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l); g.stroke(); });
  }
  // a few tiny flowers
  for (let i = 0; i < 26; i++) { const x = R() * size, y = R() * size; g.globalAlpha = 0.85; g.fillStyle = ['#fff7c2', '#ffffff', '#ffd1e8', '#ffe066'][(R() * 4) | 0]; wrapDraw(size, (ox, oy) => { g.beginPath(); g.arc(x + ox, y + oy, 1.6 + R(), 0, 7); g.fill(); }); }
  g.globalAlpha = 1; t.needsUpdate = true; return t;
}

// Dirt path with small pebbles
export function pathTex(THREE, opts = {}) {
  const { size = 256, R = Math.random, repeat = [1, 1] } = opts;
  const t = smoothTex(THREE, '#a8743f', ['#9a6836', '#b58250', '#8f5f31', '#bd8b58', '#c79a66'], { size, blobs: 180, rMin: 4, rMax: 22, R, repeat });
  const g = t.image.getContext('2d');
  for (let i = 0; i < 160; i++) {
    const x = R() * size, y = R() * size, r = 0.8 + R() * 1.8, l = 0.62 + R() * 0.2;
    wrapDraw(size, (ox, oy) => {
      g.fillStyle = 'rgba(60,40,20,0.35)'; g.beginPath(); g.ellipse(x + ox + 0.8, y + oy + 1.2, r, r * 0.75, 0, 0, 7); g.fill();
      g.fillStyle = `rgb(${Math.round(200 * l)},${Math.round(180 * l)},${Math.round(150 * l)})`; g.beginPath(); g.ellipse(x + ox, y + oy, r, r * 0.75, 0, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(x + ox - r * 0.3, y + oy - r * 0.3, r * 0.35, 0, 7); g.fill();
    });
  }
  t.needsUpdate = true; return t;
}

// Rocky cliff side for floating islands (vertical strata). Neutral brown, tinted by colour.
export function cliffTex(THREE, opts = {}) {
  const { size = 256, R = Math.random, repeat = [1, 1], base = '#6a4e38', specks = ['#5a412f', '#7a5c44', '#4a3527', '#866a50'] } = opts;
  const t = smoothTex(THREE, base, specks, { size, blobs: 140, rMin: 6, rMax: 26, R, repeat });
  const g = t.image.getContext('2d');
  for (let i = 0; i < 12; i++) { const y = R() * size, h = 2 + R() * 5; g.fillStyle = R() < 0.5 ? 'rgba(40,28,18,0.25)' : 'rgba(150,120,90,0.18)'; g.fillRect(0, y, size, h); }
  // optional fringe along the BOTTOM edge of the canvas (= the top of an extruded side with repeat.y=1/depth, offset.y=1-repeat.y... see main.js)
  if (opts.fringe) {
    const grd = g.createLinearGradient(0, size, 0, size * 0.86); grd.addColorStop(0, opts.fringe); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, size * 0.86, size, size * 0.14);
  }
  // darker towards the underside
  const dk = g.createLinearGradient(0, 0, 0, size); dk.addColorStop(0, 'rgba(20,12,8,0.35)'); dk.addColorStop(0.6, 'rgba(20,12,8,0)'); g.fillStyle = dk; g.fillRect(0, 0, size, size);
  t.needsUpdate = true; return t;
}

// Soft round glow (white centre -> transparent edge). For particles, lantern halos, sun.
export function glowTex(THREE, size = 64) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.25, 'rgba(255,255,255,0.75)'); grd.addColorStop(0.6, 'rgba(255,255,255,0.18)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// Soft ring (for shockwaves / poofs / level-up)
export function ringTex(THREE, size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(0.62, 'rgba(255,255,255,0.05)'); grd.addColorStop(0.82, 'rgba(255,255,255,1)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// Soft dark blob (cheap fake shadow)
export function blobTex(THREE, size = 64) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(0.55, 'rgba(0,0,0,0.3)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}
// Wrap-around soft cloud band for the sky dome (x = around the horizon, y = up). Alpha = cloud amount.
export function cloudTex(THREE, opts = {}) {
  const { w = 1024, h = 256, R = Math.random, n = 70 } = opts;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const cx = R() * w, cy = h * (0.25 + R() * 0.6), cw = 40 + R() * 120, puffs = 5 + (R() * 7 | 0);
    for (let k = 0; k < puffs; k++) {
      const x = cx + (R() - 0.5) * cw * 1.6, y = cy + (R() - 0.5) * cw * 0.18, r = cw * (0.25 + R() * 0.35);
      for (const ox of [-w, 0, w]) {
        const grd = g.createRadialGradient(x + ox, y, 0, x + ox, y, r);
        grd.addColorStop(0, 'rgba(255,255,255,0.5)'); grd.addColorStop(0.6, 'rgba(255,255,255,0.22)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd; g.beginPath(); g.ellipse(x + ox, y, r, r * 0.45, 0, 0, 7); g.fill();
      }
    }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; return t;
}
