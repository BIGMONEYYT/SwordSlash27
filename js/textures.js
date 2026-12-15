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
