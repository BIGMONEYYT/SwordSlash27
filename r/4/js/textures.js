// textures.js — Helper 1 (World & Art). Texture loading/caching + small runtime canvas textures.
// All image textures are original, generated offline by a numpy script into test/assets/*.jpg (tileable).
import * as THREE from 'three';

const BASE = new URL('../assets/', import.meta.url).href;
const cache = new Map();
const pending = new Set();
const loader = new THREE.TextureLoader();
let maxAniso = 8;   // [tex] raised to the renderer max (<=16) in init(); applied to every map incl. repeat clones

// name: file stem in test/assets (e.g. 'cobble', 'cobble_n'). opts: {srgb (default true unless name ends _n/_e), repeat:[u,v]|n}
// Returns a shared texture immediately (image streams in). Same name+colorspace+repeat -> same Texture object.
export function tex(name, opts = {}) {
  const srgb = opts.srgb ?? !/_(n|r|e)$/.test(name);
  const rep = opts.repeat == null ? null : (Array.isArray(opts.repeat) ? opts.repeat : [opts.repeat, opts.repeat]);
  const bkey = name + (srgb ? '|s' : '|l');
  const key = bkey + (rep ? '|' + rep.join('x') : '');
  used.set(name, areaNo);   // [final]
  let t = cache.get(key);
  if (t) return t;
  let base = cache.get(bkey);
  if (!base) {
    let done; const p = new Promise(res => { done = res; });
    base = loader.load(BASE + name + '.jpg', () => { (base.userData.clones || []).forEach(c => c.needsUpdate = true); done(); }, undefined, () => { console.warn('[textures] missing', name); done(); });
    base.wrapS = base.wrapT = THREE.RepeatWrapping;
    base.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    base.anisotropy = !srgb ? 1 : /^veg/.test(name) ? Math.min(2, maxAniso) : maxAniso;   /* [perf] bump / roughness maps don't need it */ base.minFilter = THREE.LinearMipmapLinearFilter; base.magFilter = THREE.LinearFilter; base.generateMipmaps = true;
    base.userData.clones = []; base.userData.loaded = p;
    pending.add(p); p.then(() => pending.delete(p));
    cache.set(bkey, base);
  }
  if (!rep) return base;
  t = new THREE.Texture(); t.source = base.source;          // shares the image Source -> one GPU upload
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = base.colorSpace; t.anisotropy = srgb ? maxAniso : 1; t.minFilter = THREE.LinearMipmapLinearFilter; t.repeat.set(rep[0], rep[1]);
  if (base.image) t.needsUpdate = true; else base.userData.clones.push(t);
  cache.set(key, t);
  return t;
}

// [final] graphics memory: a 1024 map with mipmaps is 5.6 MB, all areas together would not fit comfortably on a headset. Maps the new area
// did not ask for are freed (the downloaded picture stays, so coming back only uploads again). Character maps (ch_*, fabric) always stay.
const used = new Map(); let areaNo = 0;
export function newArea() { areaNo++; }
export function dropUnused() {
  for (const [k, t] of cache) { const n = k.split('|')[0]; if (used.get(n) < areaNo && areaNo > 1 && !/^(ch_|fabric)/.test(n)) t.dispose(); }
}

// resolves when every texture requested so far has loaded (or failed)
export function ready(timeoutMs = 15000) {
  return Promise.race([Promise.all([...pending]), new Promise(r => setTimeout(r, timeoutMs))]);
}

// ---------- canvas textures ----------
export function canvasTexture(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

// soft round glow sprite (for lanterns, portals, embers)
let _glow;
export function glowTexture() {
  if (_glow) return _glow;
  _glow = canvasTexture(128, 128, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    r.addColorStop(0.6, 'rgba(255,255,255,0.12)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  });
  return _glow;
}

// name tag / label texture: returns {texture, aspect}
export function labelTexture(text, { color = '#fff', bg = 'rgba(20,16,12,0.72)', border = '#d9a441', font = 'bold 44px Georgia, serif', sub = null } = {}) {
  const pad = 22, c = document.createElement('canvas'), g = c.getContext('2d');
  g.font = font; const tw = Math.ceil(g.measureText(text).width);
  let sw = 0; if (sub) { g.font = '28px Georgia, serif'; sw = Math.ceil(g.measureText(sub).width); }
  c.width = Math.min(1024, Math.max(tw, sw) + pad * 2); c.height = sub ? 104 : 72;
  g.fillStyle = bg; roundRect(g, 2, 2, c.width - 4, c.height - 4, 16); g.fill();
  g.strokeStyle = border; g.lineWidth = 3; g.stroke();
  g.font = font; g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, sub ? 38 : c.height / 2 + 2);
  if (sub) { g.font = '28px Georgia, serif'; g.fillStyle = '#e8d6b0'; g.fillText(sub, c.width / 2, 80); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  return { texture: t, aspect: c.width / c.height };
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

// heraldic banner: field colour + simple original emblem
export function bannerTexture(field = '#7a1f1f', trim = '#d9a441', emblem = 'flame') {
  return canvasTexture(128, 256, (g, w, h) => {
    g.fillStyle = field; g.fillRect(0, 0, w, h);
    g.fillStyle = trim; g.fillRect(0, 0, w, 10); g.fillRect(0, 0, 8, h); g.fillRect(w - 8, 0, 8, h);
    // swallow-tail is cut by geometry; draw emblem
    g.save(); g.translate(w / 2, h * 0.42); g.fillStyle = trim; g.strokeStyle = trim; g.lineWidth = 6;
    if (emblem === 'flame') { g.beginPath(); g.moveTo(0, -46); g.bezierCurveTo(30, -10, 26, 30, 0, 40); g.bezierCurveTo(-26, 30, -30, -10, 0, -46); g.fill(); g.fillStyle = field; g.beginPath(); g.moveTo(0, -6); g.bezierCurveTo(12, 8, 10, 26, 0, 30); g.bezierCurveTo(-10, 26, -12, 8, 0, -6); g.fill(); }
    else if (emblem === 'anvil') { g.fillRect(-34, -14, 68, 16); g.fillRect(-14, 2, 28, 22); g.fillRect(-26, 24, 52, 10); g.beginPath(); g.moveTo(-34, -14); g.lineTo(-52, -14); g.lineTo(-34, 0); g.fill(); }
    else if (emblem === 'swords') { g.rotate(0.6); g.fillRect(-4, -52, 8, 96); g.fillRect(-16, 26, 32, 6); g.rotate(-1.2); g.fillRect(-4, -52, 8, 96); g.fillRect(-16, 26, 32, 6); }
    else if (emblem === 'shield') { g.beginPath(); g.moveTo(-30, -36); g.lineTo(30, -36); g.lineTo(30, 4); g.quadraticCurveTo(30, 30, 0, 44); g.quadraticCurveTo(-30, 30, -30, 4); g.closePath(); g.stroke(); g.fillRect(-3, -30, 6, 66); }
    else if (emblem === 'gate') { g.beginPath(); g.arc(0, 0, 32, Math.PI, 0); g.lineTo(32, 40); g.moveTo(-32, 0); g.lineTo(-32, 40); g.stroke(); g.beginPath(); g.arc(0, 4, 14, 0, Math.PI * 2); g.fill(); }
    g.restore();
    const grd = g.createLinearGradient(0, 0, w, 0); grd.addColorStop(0, 'rgba(0,0,0,0.25)'); grd.addColorStop(0.5, 'rgba(255,255,255,0.05)'); grd.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  });
}

// notice board / sign with text
export function signTexture(lines, { w = 512, h = 256, bg = '#5a3a20', fg = '#f3dfb4', font = 'bold 54px Georgia, serif' } = {}) {
  return canvasTexture(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(0,0,0,${0.04 + Math.random() * 0.06})`; g.fillRect(0, Math.random() * h, w, 1 + Math.random() * 3); }
    g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    const L = Array.isArray(lines) ? lines : [lines];
    L.forEach((s, i) => { g.font = i === 0 ? font : '34px Georgia, serif'; g.fillText(s, w / 2, h / 2 + (i - (L.length - 1) / 2) * (i === 0 ? 60 : 48)); });
  });
}

export function init(game) {
  const phone = /Android|Quest|Oculus/i.test(navigator.userAgent);   // [final] headset GPU: 4x is the sweet spot (16x multiplies the cost of every ground read)
  try { maxAniso = Math.max(1, Math.min(phone ? 4 : 16, game?.renderer?.capabilities?.getMaxAnisotropy?.() || 8)); } catch (e) { }
  for (const [k, t] of cache) t.anisotropy = t.colorSpace !== THREE.SRGBColorSpace ? 1 : k.startsWith('veg') ? Math.min(2, maxAniso) : maxAniso;   // [tex] textures requested before init
  const api = { tex, ready, canvasTexture, glowTexture, labelTexture, bannerTexture, signTexture };
  if (game) game.textures = api;
  // warm the common ones
  // [polish] the old warm-up list ('steel','leather','wood','detail') loaded 4 maps nothing uses any more (models use ch_*); removed with the files
  return api;
}
export default { init, tex, ready, canvasTexture, glowTexture, labelTexture, bannerTexture, signTexture };
