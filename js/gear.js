// gear.js — SwordSlash 27 GEAR: swords, armour, materials, blacksmith catalog, upgrades,
// weak points + stab test, and a PMREM environment map for shiny things.
// Contract: docs/CONTRACT_V3.md (section gear.js). three.js is passed in (THREE), nothing imported but creatures.
//
// Rendering notes (Quest):
//  * All hilts and all armour share ONE material ("gear atlas"): a 1024² texture atlas of tileable
//    surfaces (leather wrap, silk wrap, brushed / hammered / engraved metal, chainmail, riveted plate,
//    stitched leather, quilted cloth, fur, scales ...). A tiny shader patch tiles inside each atlas cell
//    and multiplies a per-vertex tint (rgb) + roughness factor (a). So a whole armour piece or a whole hilt
//    is ONE draw call, whatever metals/leathers it mixes.
//  * Blades share a 1024² blade atlas (one column per sword) with albedo / normal / roughness-metal / emissive.
//  * A sword = blade + hilt + (gems & runes) + (glow aura) = at most 4 draw calls.
//  * Textures are generated lazily on a canvas-free path (typed arrays -> DataTexture), only the cells /
//    columns actually used, so startup stays fast.
import { PELTS } from './creatures.js';

// =====================================================================
//  CATALOG
// =====================================================================
export const MATERIALS = [
  { id: 'leather',     name: 'Leather',      weight: 1, color: '#8a5a32', price: 6,  desc: 'Tough tanned hide.' },
  { id: 'fur',         name: 'Thick Fur',    weight: 1, color: '#d9cbb4', price: 9,  desc: 'Warm and fluffy.' },
  { id: 'iron',        name: 'Iron Ingot',   weight: 2, color: '#8c939b', price: 14, desc: 'Solid grey iron.' },
  { id: 'steel',       name: 'Steel Ingot',  weight: 2, color: '#cfd8e2', price: 28, desc: 'Strong shiny steel.' },
  { id: 'gold',        name: 'Gold Bar',     weight: 2, color: '#ffc93a', price: 50, desc: 'Soft, heavy and very shiny.' },
  { id: 'crystal',     name: 'Star Crystal', weight: 1, color: '#7df9ff', price: 75, desc: 'Glows with a cold blue light.' },
  { id: 'dragonscale', name: 'Dragon Scale', weight: 1, color: '#d4432a', price: 95, desc: 'Warm to the touch. Very rare.' },
];

// trader: pelts -> materials. Built from creatures.js PELTS so it always stays in sync.
const FURRY = /wolf|bear|fox|yeti|lynx|polar|mammoth|goat|sheep|yak|ram|leopard|tiger|lion|bison|wolverine|cat|hare|rabbit|fennec|jackal|wool|fluff|fur|feather/i;
const SCALY = /dragon|drake|wyrm|lizard|salamander|lava|magma|scale|shell|beetle|scorp|snake|serpent|croc|gecko|iguana|basilisk/i;
const MAT_PRICE = id => (MATERIALS.find(m => m.id === id) || { price: 10 }).price;
// a trade is worth ~25% more than selling the pelt for coins: about half goes to hide material
// (leather / fur / dragon scale), the rest to a metal that fits how valuable the pelt is.
function peltTrade(p) {
  const v = Math.max(1, +p.value || 5), r = +p.rare || 0, key = p.id + ' ' + (p.name || ''), g = {};
  let budget = v * 1.25;
  const hide = SCALY.test(key) ? (v >= 150 ? 'dragonscale' : 'leather') : FURRY.test(key) ? 'fur' : 'leather';
  g[hide] = Math.max(1, Math.min(8, Math.round(budget * 0.45 / MAT_PRICE(hide))));
  budget -= g[hide] * MAT_PRICE(hide);
  if (r >= 2 && budget >= 60) { g.crystal = 1; budget -= MAT_PRICE('crystal'); }
  const metal = v >= 300 ? 'gold' : v >= 120 ? 'steel' : v >= 40 ? 'iron' : null;
  if (metal && budget > MAT_PRICE(metal) * 0.5) g[metal] = Math.max(1, Math.round(budget / MAT_PRICE(metal)));
  else if (budget > MAT_PRICE(hide) * 0.6) g[hide] += Math.round(budget / MAT_PRICE(hide));
  return { pelt: p.id, gives: g };
}
export const PELT_TRADES = (Array.isArray(PELTS) ? PELTS : []).map(peltTrade);

// The 6 original swords keep index/name/dmg/price. 6..8 are crafted (coins + materials).
export const SWORDS = [
  { name: 'Wooden Sword',  dmg: 10,  price: 0,    mats: {}, blade: '#a0703f', len: 0.8,  glow: 0,    guard: '#5a341b', style: 'wood',   gem: '#8dff6a', aura: '#8dff6a' },
  { name: 'Iron Sword',    dmg: 18,  price: 25,   mats: {}, blade: '#a7adb4', len: 0.85, glow: 0,    guard: '#55585e', style: 'iron',   gem: '#4a8cff', aura: '#7fb0ff' },
  { name: 'Steel Sword',   dmg: 28,  price: 75,   mats: {}, blade: '#dfe6ee', len: 0.9,  glow: 0,    guard: '#3b4a5e', style: 'steel',  gem: '#9fe8ff', aura: '#bfefff' },
  { name: 'Gold Sword',    dmg: 42,  price: 175,  mats: {}, blade: '#ffcc33', len: 0.95, glow: 0.1,  guard: '#8a5a00', style: 'gold',   gem: '#ff3355', aura: '#ffd25a' },
  { name: 'Ruby Sword',    dmg: 60,  price: 350,  mats: {}, blade: '#e0115f', len: 1.0,  glow: 0.45, guard: '#ffcc33', style: 'ruby',   gem: '#ff1a5e', aura: '#ff2a6d' },
  { name: 'Legend Sword',  dmg: 90,  price: 700,  mats: {}, blade: '#7df9ff', len: 1.1,  glow: 1.6,  guard: '#ffcc33', style: 'legend', gem: '#7df9ff', aura: '#7df9ff' },
  { name: 'Frostfang',     dmg: 125, price: 900,  mats: { steel: 6, crystal: 3, fur: 5 }, blade: '#bfe9ff', len: 1.12, glow: 0.8, guard: '#cfe6f5', style: 'frost',  gem: '#aef3ff', aura: '#9fe8ff', crafted: true },
  { name: 'Dragonbane',    dmg: 170, price: 1400, mats: { steel: 8, gold: 4, dragonscale: 5 }, blade: '#ff6a2a', len: 1.15, glow: 1.0, guard: '#2f2b2b', style: 'dragon', gem: '#ff7a1a', aura: '#ff6a1a', crafted: true },
  { name: 'Starfall',      dmg: 230, price: 2400, mats: { steel: 6, gold: 6, crystal: 6, dragonscale: 3 }, blade: '#8a6cff', len: 1.2, glow: 1.2, guard: '#ffcf4a', style: 'star', gem: '#c9a6ff', aura: '#b08cff', crafted: true },
];

const A = (name, def, price, mats, color, weak) => ({ name, def, price, mats, color, weak });
// def summed over the 3 parts: leather .12, chain .22, iron .34, steel .46, legend .60 (helmet 20%, chest 50%, legs 30%)
export const ARMOR = {
  helmet: [
    A('No Helmet',           0,     0,    {},                               '#000000', 1),
    A('Leather Cap',         0.024, 30,   { leather: 3 },                   '#7a4a2a', 0.85),
    A('Chainmail Coif',      0.044, 90,   { iron: 4, leather: 1 },          '#aeb5be', 0.7),
    A('Iron Helm',           0.068, 180,  { iron: 6, leather: 2 },          '#8c9299', 0.55),
    A('Steel Great Helm',    0.092, 360,  { steel: 5, leather: 2 },         '#d8dfe7', 0.45),
    A('Golden Legend Helm',  0.12,  700,  { steel: 4, gold: 4, crystal: 1 },'#f0c25a', 0.35),
  ],
  chest: [
    A('No Chest Armour',     0,     0,    {},                               '#000000', 1),
    A('Leather Jerkin',      0.06,  45,   { leather: 5 },                   '#7a4a2a', 0.85),
    A('Chainmail Shirt',     0.11,  140,  { iron: 7, leather: 2 },          '#aeb5be', 0.7),
    A('Iron Breastplate',    0.17,  280,  { iron: 10, leather: 3 },         '#8c9299', 0.55),
    A('Steel Cuirass',       0.23,  520,  { steel: 8, leather: 3 },         '#d8dfe7', 0.45),
    A('Golden Legend Plate', 0.30,  1000, { steel: 6, gold: 6, crystal: 2 },'#f0c25a', 0.35),
  ],
  legs: [
    A('No Leg Armour',       0,     0,    {},                               '#000000', 1),
    A('Leather Trousers',    0.036, 35,   { leather: 4 },                   '#7a4a2a', 0.85),
    A('Chainmail Leggings',  0.066, 110,  { iron: 5, leather: 1 },          '#aeb5be', 0.7),
    A('Iron Greaves',        0.102, 220,  { iron: 8, leather: 2 },          '#8c9299', 0.55),
    A('Steel Greaves',       0.138, 420,  { steel: 6, leather: 2 },         '#d8dfe7', 0.45),
    A('Golden Legend Greaves', 0.18, 820, { steel: 5, gold: 5, crystal: 1 },'#f0c25a', 0.35),
  ],
};
export const MAX_UPGRADE = 3;

const round5 = v => Math.max(5, Math.round(v / 5) * 5);
const SWORD_UP_MATS = [['leather', 'fur'], ['iron', 'leather'], ['steel', 'iron'], ['gold', 'steel'], ['gold', 'crystal'],
  ['crystal', 'gold'], ['crystal', 'fur'], ['dragonscale', 'steel'], ['crystal', 'dragonscale']];
const ARMOR_UP_MATS = [null, ['leather', 'fur'], ['iron', 'leather'], ['iron', 'leather'], ['steel', 'iron'], ['gold', 'crystal']];
// -> { coins, mats } or null when not upgradable (unknown item, tier 0 armour, level outside 1..3)
export function upgradeCost(kind, tierIndex, nextLevel) {
  const L = nextLevel | 0; if (L < 1 || L > MAX_UPGRADE) return null;
  const i = tierIndex | 0, mats = {};
  if (kind === 'sword') {
    const s = SWORDS[i]; if (!s) return null;
    const [p, q] = SWORD_UP_MATS[i] || ['steel', 'iron'];
    mats[p] = L * (1 + Math.floor(i / 3));
    if (L >= 2) mats[q] = (mats[q] || 0) + (L - 1);
    return { coins: round5(Math.max(40, s.price) * [0.3, 0.6, 1.0][L - 1]), mats };
  }
  const list = ARMOR[kind]; if (!list || !list[i] || i === 0) return null;
  const [p, q] = ARMOR_UP_MATS[i];
  mats[p] = L * (1 + Math.floor(i / 2));
  if (L >= 2) mats[q] = (mats[q] || 0) + (L - 1);
  return { coins: round5(list[i].price * [0.3, 0.55, 0.9][L - 1]), mats };
}
const ARMOR_UP = { helmet: 0.01, chest: 0.025, legs: 0.015 };
// sword: damage multiplier; armour: extra damage reduction added by that part's upgrade level
export function upgradeBonus(kind, level) {
  const L = Math.max(0, Math.min(MAX_UPGRADE, level | 0));
  if (kind === 'sword') return 1 + 0.15 * L;
  return (ARMOR_UP[kind] || 0) * L;
}
const PARTS = ['helmet', 'chest', 'legs'];
function tiersOf(t) {
  if (Array.isArray(t)) return { helmet: t[0] | 0, chest: t[1] | 0, legs: t[2] | 0 };
  t = t || {}; return { helmet: t.helmet | 0, chest: t.chest | 0, legs: t.legs | 0 };
}
export function armorDef(armorTiers, levels) {
  const T = tiersOf(armorTiers), Lv = tiersOf(levels);
  let d = 0;
  for (const p of PARTS) { const a = ARMOR[p][T[p]]; if (a && T[p] > 0) d += a.def + upgradeBonus(p, Lv[p]); }
  return Math.max(0, Math.min(0.75, d));
}

// =====================================================================
//  WEAK POINTS + STAB TEST  (body-local, 1.8 m humanoid facing +z, feet at 0)
// =====================================================================
const JOINTS = [
  // name, x, y, z, base r, part
  ['neck', 0, 1.53, 0.0, 0.075, 'helmet'],
  ['armpitL', 0.19, 1.33, 0.0, 0.06, 'chest'], ['armpitR', -0.19, 1.33, 0.0, 0.06, 'chest'],
  ['elbowL', 0.27, 1.08, -0.02, 0.05, 'chest'], ['elbowR', -0.27, 1.08, -0.02, 0.05, 'chest'],
  ['stomach', 0, 1.06, 0.07, 0.15, 'chest'],
  ['hipL', 0.1, 0.9, 0.07, 0.065, 'legs'], ['hipR', -0.1, 0.9, 0.07, 0.065, 'legs'],
  ['kneeL', 0.1, 0.5, 0.03, 0.06, 'legs'], ['kneeR', -0.1, 0.5, 0.03, 0.06, 'legs'],
];
// body regions that become weak when that part has no armour at all
const BARE = {
  helmet: [['head', 0, 1.64, 0.0, 0.13]],
  chest: [['chest', 0, 1.3, 0.03, 0.14], ['upperArmL', 0.24, 1.25, 0, 0.07], ['upperArmR', -0.24, 1.25, 0, 0.07], ['back', 0, 1.2, -0.08, 0.13]],
  legs: [['thighL', 0.1, 0.7, 0.02, 0.09], ['thighR', -0.1, 0.7, 0.02, 0.09], ['shinL', 0.1, 0.28, 0.01, 0.07], ['shinR', -0.1, 0.28, 0.01, 0.07]],
};
const weakMulOf = (T, p) => (ARMOR[p][T[p]] || ARMOR[p][0]).weak;
export function weakPoints(armorTiers) {
  const T = tiersOf(armorTiers), out = [];
  for (const [name, x, y, z, r, p] of JOINTS) out.push({ name, x, y, z, r: r * weakMulOf(T, p), part: p });
  for (const p of PARTS) if (!T[p]) for (const [name, x, y, z, r] of BARE[p]) out.push({ name, x, y, z, r, part: p });
  return out;
}
const BODY = [  // capsules: name, part, ax, ay, az, bx, by, bz, r
  ['head', 'helmet', 0, 1.62, 0, 0, 1.68, 0, 0.12],
  ['torso', 'chest', 0, 0.95, 0, 0, 1.42, 0, 0.17],
  ['armL', 'chest', 0.22, 1.42, 0, 0.3, 0.85, 0.05, 0.055], ['armR', 'chest', -0.22, 1.42, 0, -0.3, 0.85, 0.05, 0.055],
  ['legL', 'legs', 0.1, 0.9, 0, 0.1, 0.08, 0, 0.08], ['legR', 'legs', -0.1, 0.9, 0, -0.1, 0.08, 0, 0.08],
];
const PLATE_MUL = [1, 0.8, 0.6, 0.48, 0.36, 0.25];
function segPointDist(ax, ay, az, bx, by, bz, px, py, pz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, L2 = dx * dx + dy * dy + dz * dz;
  let t = L2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / L2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t - px, qy = ay + dy * t - py, qz = az + dz * t - pz;
  return [Math.sqrt(qx * qx + qy * qy + qz * qz), t];
}
// closest distance between segments P0P1 and Q0Q1 -> [dist, s (on P), t (on Q)]
function segSegDist(p0, p1, q0, q1) {
  const d1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], d2 = [q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]];
  const r = [p0[0] - q0[0], p0[1] - q0[1], p0[2] - q0[2]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s, t;
  if (a <= 1e-12 && e <= 1e-12) { s = t = 0; }
  else if (a <= 1e-12) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = dot(d1, r);
    if (e <= 1e-12) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const cx = p0[0] + d1[0] * s - (q0[0] + d2[0] * t), cy = p0[1] + d1[1] * s - (q0[1] + d2[1] * t), cz = p0[2] + d1[2] * s - (q0[2] + d2[2] * t);
  return [Math.sqrt(cx * cx + cy * cy + cz * cz), s, t];
}
// a, b: world blade base / tip (anything with x,y,z). target: { x, z, rotY, height }.
// -> { hit, weak, zone, part, through, dmgMul }
//   hit     blade touches the body (head / torso / arms / legs capsules)
//   weak    blade passes through a weak zone (joints, stomach gap, or any unarmoured part)
//   zone    weak zone name ('neck','stomach','armpitL',...) or the body part hit ('head','torso','armL',...)
//   through blade enters AND exits the torso (tip out the far side) and the stab is not stopped by plate:
//           it went through a weak zone or the chest armour is leather or less -> core can pin the target
//   dmgMul  weak: 2.5 (no armour there) .. 3 (best armour); armoured non-weak: 1 / .8 / .6 / .48 / .36 / .25 by tier
export function stabTest(a, b, target, armorTiers) {
  const T = tiersOf(armorTiers), res = { hit: false, weak: false, zone: null, part: null, through: false, dmgMul: 0 };
  if (!a || !b || !target) return res;
  const ry = +target.rotY || 0, c = Math.cos(ry), s = Math.sin(ry), sc = 1.8 / (+target.height || 1.8);
  const loc = v => { const dx = v.x - (+target.x || 0), dz = v.z - (+target.z || 0); return [(dx * c - dz * s) * sc, v.y * sc, (dx * s + dz * c) * sc]; };
  const A0 = loc(a), B0 = loc(b);
  // body hit
  let best = null, torso = null;
  for (const [name, part, ax, ay, az, bx, by, bz, r] of BODY) {
    const [d, sBlade] = segSegDist(A0, B0, [ax, ay, az], [bx, by, bz]);
    if (name === 'torso') torso = { d, sBlade, r, ax, ay, az, bx, by, bz };
    if (d < r && (!best || d / r < best.k)) best = { name, part, k: d / r };
  }
  if (!best) return res;
  res.hit = true; res.zone = best.name; res.part = best.part;
  // weak zones
  let wbest = null;
  for (const w of weakPoints(T)) {
    const [d] = segPointDist(A0[0], A0[1], A0[2], B0[0], B0[1], B0[2], w.x, w.y, w.z);
    if (d < w.r && (!wbest || d / w.r < wbest.k)) wbest = { w, k: d / w.r };
  }
  const tierOf = p => T[p] || 0;
  if (wbest) {
    res.weak = true; res.zone = wbest.w.name; res.part = wbest.w.part;
    res.dmgMul = 2.5 + 0.5 * tierOf(wbest.w.part) / 5;
  } else res.dmgMul = PLATE_MUL[tierOf(best.part)] ?? 1;
  // through-and-through: both ends outside the torso, closest approach inside the core, tip past the body
  if (torso && torso.d < torso.r * 0.85 && torso.sBlade > 0.02 && torso.sBlade < 0.98) {
    const [da] = segPointDist(torso.ax, torso.ay, torso.az, torso.bx, torso.by, torso.bz, A0[0], A0[1], A0[2]);
    const [db] = segPointDist(torso.ax, torso.ay, torso.az, torso.bx, torso.by, torso.bz, B0[0], B0[1], B0[2]);
    const pierce = da > torso.r && db > torso.r * 1.02;
    if (pierce && (res.weak || tierOf('chest') <= 1)) res.through = true;
    if (res.through && !res.weak) { res.dmgMul = Math.max(res.dmgMul, 1.5); }
  }
  return res;
}

// =====================================================================
//  NOISE + SMALL UTILS
// =====================================================================
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function hash3(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296;
}
function vnoise(x, y, px, py, s) {
  const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px, y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
  const a = hash3(x0, y0, s), b = hash3(x1, y0, s), c = hash3(x0, y1, s), d = hash3(x1, y1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
function fbm(x, y, px, py, oct, s) {
  let v = 0, a = 0.5, t = 0;
  for (let o = 0; o < oct; o++) { v += a * vnoise(x, y, px, py, s + o * 17); t += a; x *= 2; y *= 2; px *= 2; py *= 2; a *= 0.5; }
  return v / t;
}
const BIG = 1 << 24;
const hexRGB = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const srgb2lin = c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

// =====================================================================
//  GEAR ATLAS  (tileable surfaces, 4x4 cells of 256 px, 224 px tile + 16 px wrap padding)
// =====================================================================
const AT = 1024, CELL = 256, TN = 224, PAD = 16;
const REG = { leatherWrap: 0, silkWrap: 1, wood: 2, brushed: 3, hammered: 4, filigree: 5, chain: 6, plate: 7,
  stitched: 8, quilted: 9, fur: 10, scales: 11, smooth: 12, damask: 13, dark: 14, leather: 15 };
// metres covered by one tile on the model
const TILE_M = [0.045, 0.05, 0.15, 0.12, 0.065, 0.07, 0.055, 0.16, 0.16, 0.12, 0.12, 0.05, 0.2, 0.12, 0.1, 0.12];
const TINT = {
  leather: '#7a4a2a', darkLeather: '#3a2618', blackLeather: '#24201d', iron: '#8c9299', steel: '#d8dfe7', gold: '#f2c35c',
  darkIron: '#4d5056', silver: '#e2eef8', blackIron: '#38322f', red: '#8a1622', blue: '#2148a8', violet: '#3b2b85',
  white: '#e8eef5', ivory: '#e8dcc0', chain: '#b4bbc4', cloth: '#7d6f5c', clothDark: '#3a3530', fur: '#d9cbb4',
  bronze: '#c08a50', wood: '#8a5a32', woodDark: '#5e3b20', dragonRed: '#6a1810', frost: '#cfe6f5',
};

function makeTile(kind) {
  const n = TN, alb = new Float32Array(n * n * 3), h = new Float32Array(n * n), ro = new Float32Array(n * n), me = new Float32Array(n * n);
  let ns = 2;
  const set = (i, r, g, b, hh, rr, mm) => { alb[i * 3] = r; alb[i * 3 + 1] = g; alb[i * 3 + 2] = b; h[i] = hh; ro[i] = rr; me[i] = mm; };
  const grainAt = (x, y, f, s) => fbm(x / n * f, y / n * f, f, f, 3, s);
  switch (kind) {
    case REG.leatherWrap: ns = 4; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, sb = ((x + y) % 56) / 56, strap = Math.pow(Math.sin(Math.PI * sb), 0.35);
      const gr = grainAt(x, y, 28, 3), crease = 0.08 * Math.sin(sb * Math.PI * 2) ** 8;
      const k = (0.45 + 0.5 * strap) * (0.88 + 0.24 * gr);
      set(i, k, k * 0.97, k * 0.93, strap * 0.85 + gr * 0.12 - crease, 0.62 + 0.25 * gr - 0.1 * strap, 0);
    } break;
    case REG.silkWrap: ns = 4; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, a = ((x + y) % 112) / 112, b = ((x - y + 448) % 112) / 112;
      const ca = Math.floor((x + y) / 112), cb = Math.floor((x - y + 448) / 112), over = (ca + cb) & 1;
      const inA = a > 0.06 && a < 0.56, inB = b > 0.06 && b < 0.56;
      const pa = inA ? Math.pow(Math.sin(Math.PI * (a - 0.06) / 0.5), 0.5) : 0, pb = inB ? Math.pow(Math.sin(Math.PI * (b - 0.06) / 0.5), 0.5) : 0;
      let hh, k, rr;
      if (inA || inB) {
        const topA = inA && (!inB || over), p = topA ? pa : pb, fib = 0.5 + 0.5 * Math.sin((topA ? b : a) * Math.PI * 2 * 14);
        hh = (inA && inB ? 0.6 : 0.4) + 0.4 * p + 0.04 * fib; k = (0.6 + 0.32 * p) * (0.9 + 0.12 * fib); rr = 0.55 + 0.15 * fib;
      } else { const d = fbm(x / n * 56, y / n * 56, 56, 56, 2, 9); hh = 0.05 + 0.12 * d; k = 1.0; rr = 0.6; }
      set(i, k, k, k, hh, rr, 0);
    } break;
    case REG.wood: ns = 1.6; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, w = fbm(x / n * 4, y / n * 2, 4, 2, 3, 5);
      const ring = 0.5 + 0.5 * Math.sin((x / n * 7 + w * 2.6) * Math.PI * 2);
      const fine = grainAt(x, y, 64, 6), k = 0.62 + 0.28 * ring * (0.8 + 0.2 * fine);
      set(i, k, k * 0.9, k * 0.78, ring * 0.35 + fine * 0.15, 0.72 + 0.12 * fine, 0);
    } break;
    case REG.brushed: ns = 0.9; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, s1 = fbm(x / n * 112, y / n * 2, 112, 2, 2, 7), s2 = fbm(x / n * 7, y / n * 7, 7, 7, 3, 8);
      const k = 0.86 + 0.1 * (s1 - 0.5) + 0.06 * (s2 - 0.5);
      set(i, k, k, k, s1 * 0.5, 0.26 + 0.14 * s1 + 0.08 * s2, 1);
    } break;
    case REG.hammered: {
      ns = 3; const P = []; for (let k = 0; k < 34; k++) P.push([hash3(k, 1, 77) * n, hash3(k, 2, 77) * n, 13 + 9 * hash3(k, 3, 77)]);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        let d1 = 1e9; for (const [px, py, r] of P) { let dx = Math.abs(x - px), dy = Math.abs(y - py); dx = Math.min(dx, n - dx); dy = Math.min(dy, n - dy); const d = Math.sqrt(dx * dx + dy * dy) / r; if (d < d1) d1 = d; }
        const i = y * n + x, hh = Math.pow(clamp(d1, 0, 1), 1.6), fine = grainAt(x, y, 40, 4);
        const k = 0.76 + 0.14 * hh + 0.08 * fine;
        set(i, k, k, k, hh * 0.45 + fine * 0.1, 0.3 + 0.2 * fine + 0.1 * (1 - hh), 1);
      }
    } break;
    case REG.filigree: case REG.damask: {
      ns = kind === REG.filigree ? 3.5 : 1.2;
      const m = new Float32Array(n * n);
      const plot = (fx, fy, rad) => {    // soft dot, wraps
        const r = Math.ceil(rad + 1);
        for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
          const d = Math.sqrt(ox * ox + oy * oy); if (d > rad + 1) continue;
          const xx = ((Math.round(fx) + ox) % n + n) % n, yy = ((Math.round(fy) + oy) % n + n) % n, j = yy * n + xx;
          m[j] = Math.max(m[j], clamp(rad + 0.5 - d, 0, 1));
        }
      };
      if (kind === REG.filigree) {
        // scrolling vines: a sine stem per row of motifs with curling spirals and leaves
        for (let row = 0; row < 2; row++) for (let x = 0; x < n; x += 0.5) {
          const cy = row * 112 + 56, y = cy + Math.sin(x / n * Math.PI * 4 + row * Math.PI) * 22; plot(x, y, 1.6);
        }
        for (let row = 0; row < 2; row++) for (let k = 0; k < 4; k++) {
          const cx = k * 56 + 14, side = (k + row) & 1 ? 1 : -1, cy = row * 112 + 56 + Math.sin(cx / n * Math.PI * 4 + row * Math.PI) * 22;
          for (let t = 0; t < Math.PI * 3.2; t += 0.04) {
            const r = 20 - t * 1.9; if (r < 1) break;
            plot(cx + Math.cos(t) * r, cy + side * (Math.sin(t) * r) + side * 6, 1.3);
          }
          for (let t = 0; t < 1; t += 0.02) { // leaf
            const lx = cx + 26 + t * 18, w = Math.sin(t * Math.PI) * 6;
            plot(lx, cy - side * 14 + w, 1.1); plot(lx, cy - side * 14 - w, 1.1);
          }
          plot(cx + 4, cy + side * 30, 3.2);
        }
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
          const i = y * n + x, e = m[i], fine = grainAt(x, y, 32, 12), k = 0.95 - 0.5 * e;
          set(i, k, k, k, 1 - e * 0.8 + fine * 0.04, 0.17 + 0.45 * e + 0.05 * fine, 1);
        }
      } else {
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
          const i = y * n + x, w = fbm(x / n * 3, y / n * 3, 3, 3, 4, 13);
          const v = Math.sin((y / n * 8 + w * 2.2) * Math.PI * 2), e = sstep(0.75, 0.92, Math.abs(v)), fine = grainAt(x, y, 64, 14);
          const k = 0.93 - 0.22 * e + 0.04 * fine;
          set(i, k, k, k, 0.5 - 0.3 * e + fine * 0.05, 0.2 + 0.1 * e + 0.05 * fine, 1);
        }
      }
    } break;
    case REG.chain: { ns = 5; const R = 10.5, W = 3.3;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const i = y * n + x; let best = -1, bh = 0;
        const r0 = Math.floor(y / 14);
        for (let rr = r0 - 2; rr <= r0 + 2; rr++) {
          const off = (((rr % 2) + 2) % 2) * 14, cy = rr * 14;
          const c0 = Math.floor((x - off) / 28);
          for (let cc = c0 - 1; cc <= c0 + 1; cc++) {
            const cx = cc * 28 + off, dx = x - cx, dy = y - cy, d = Math.abs(Math.sqrt(dx * dx + dy * dy) - R);
            if (d < W) { const hk = Math.sqrt(1 - (d / W) ** 2) * 0.75 + 0.25 * (dy > 0 ? 1 : 0.4); if (hk + rr * 0.001 > best) { best = hk + rr * 0.001; bh = hk; } }
          }
        }
        if (best >= 0) { const k = 0.62 + 0.36 * bh; set(i, k, k, k, 0.3 + 0.7 * bh, 0.28 + 0.1 * (1 - bh), 1); }
        else set(i, 0.07, 0.07, 0.075, 0, 0.9, 0);
      }
    } break;
    case REG.plate: ns = 3.2; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, yl = y % 112, fine = fbm(x / n * 14, y / n * 14, 14, 14, 3, 21);
      let hh = 0.25 + 0.5 * (yl / 112) + 0.08 * fine, k = 0.8 + 0.1 * fine, rr = 0.32 + 0.12 * fine;
      if (yl > 102) { const t = (yl - 102) / 10; hh = lerp(0.75, 0.2, t * t); k *= 0.75; }       // rolled lip of the lame
      if (yl < 4) { k *= 0.85; }
      const rx = ((x % 56) + 56) % 56 - 28, ryy = yl - 16, rd = Math.sqrt(rx * rx + ryy * ryy);
      if (rd < 6.5) { const dome = Math.sqrt(1 - (rd / 6.5) ** 2); hh += dome * 0.45; k = 0.92 + 0.06 * dome; rr = 0.18; }
      else if (rd < 8) k *= 0.8;
      set(i, k, k, k, hh, rr, 1);
    } break;
    case REG.stitched: ns = 2.4; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, gr = grainAt(x, y, 24, 31), gr2 = grainAt(x, y, 6, 32);
      const sy = y % 112, sx = x;
      let hh = 0.5 + 0.15 * gr + 0.15 * gr2, k = (0.7 + 0.18 * gr2) * (0.92 + 0.12 * gr), rr = 0.66 + 0.2 * gr;
      const seamD = Math.min(sy, 112 - sy), vseam = Math.min(sx, n - sx);
      if (seamD < 2.5 || vseam < 2.5) { hh -= 0.35; k *= 0.55; }
      const st1 = (Math.abs(seamD - 8) < 1.6) && (x % 10) < 6, st2 = (Math.abs(vseam - 8) < 1.6) && (y % 10) < 6;
      if (st1 || st2) { hh += 0.25; k = 1.0; rr = 0.8; }
      set(i, k, k * 0.98, k * 0.94, hh, rr, 0);
    } break;
    case REG.quilted: ns = 3; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, a = (x + y) % 56, b = (x - y + 448) % 56, d = Math.min(a, 56 - a, b, 56 - b) * 0.707;
      const puff = sstep(0, 16, d), weave = 0.5 + 0.25 * Math.sin(x * 2.1) * Math.sin(y * 2.1), fine = grainAt(x, y, 56, 41);
      const k = (0.6 + 0.35 * puff) * (0.9 + 0.1 * weave);
      set(i, k, k, k, puff * 0.8 + 0.05 * weave + 0.05 * fine, 0.85 + 0.1 * fine, 0);
    } break;
    case REG.fur: ns = 2.2; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, st = fbm(x / n * 56, y / n * 7, 56, 7, 3, 51), cl = fbm(x / n * 5, y / n * 5, 5, 5, 3, 52);
      const k = 0.45 + 0.5 * st * (0.6 + 0.4 * cl);
      set(i, k, k, k, st * 0.8 + cl * 0.2, 0.95, 0);
    } break;
    case REG.scales: ns = 4; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x; let hh = 0, k = 0.3, found = false;
      for (let rr = Math.floor(y / 28) + 1; rr >= Math.floor(y / 28) - 1 && !found; rr--) {
        const off = (((rr % 2) + 2) % 2) * 14, cy = rr * 28;
        for (let cc = -1; cc <= 9 && !found; cc++) {
          const cx = cc * 28 + off; let dx = x - cx; dx = ((dx + n / 2) % n + n) % n - n / 2;
          const dy = y - cy; if (dy < -2) continue;
          const d = Math.sqrt(dx * dx + dy * dy * 0.8) / 19;
          if (d < 1) { found = true; hh = 0.3 + 0.7 * Math.sqrt(1 - d) - 0.1 * (d > 0.85 ? 1 : 0); k = 0.55 + 0.4 * (1 - d) * (dy > 0 ? 1 : 0.8); }
        }
      }
      set(i, k, k, k, hh, 0.3 + 0.2 * (1 - hh), 0.8);
    } break;
    case REG.smooth: ns = 0.5; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, f = fbm(x / n * 6, y / n * 6, 6, 6, 3, 61), k = 0.93 + 0.05 * f;
      set(i, k, k, k, f * 0.3, 0.12 + 0.06 * f, 1);
    } break;
    case REG.dark: ns = 1; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, f = grainAt(x, y, 32, 71), k = 0.06 + 0.04 * f; set(i, k, k, k, f * 0.3, 0.95, 0);
    } break;
    case REG.leather: default: ns = 1.8; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, gr = grainAt(x, y, 24, 81), gr2 = grainAt(x, y, 5, 82), k = (0.68 + 0.2 * gr2) * (0.9 + 0.15 * gr);
      set(i, k, k * 0.98, k * 0.94, 0.5 * gr + 0.3 * gr2, 0.6 + 0.25 * gr, 0);
    } break;
  }
  return { alb, h, ro, me, ns };
}

function sobelNormal(h, w, hgt, ns, wrap, i, x, y) {
  const at = (xx, yy) => {
    if (wrap) { xx = (xx + w) % w; yy = (yy + hgt) % hgt; } else { xx = clamp(xx, 0, w - 1); yy = clamp(yy, 0, hgt - 1); }
    return h[yy * w + xx];
  };
  const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
  const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
  let nx = -dx * ns / 8, ny = -dy * ns / 8, nz = 1; const l = Math.hypot(nx, ny, nz);
  return [nx / l, ny / l, nz / l];
}

let GT = null;   // gear atlas textures (shared)
function gearTex(THREE) {
  if (GT) return GT;
  const mk = (srgb, fill) => {
    const d = new Uint8Array(AT * AT * 4); if (fill) for (let i = 0; i < d.length; i += 4) { d[i] = fill[0]; d[i + 1] = fill[1]; d[i + 2] = fill[2]; d[i + 3] = 255; }
    const t = new THREE.DataTexture(d, AT, AT, THREE.RGBAFormat);
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.anisotropy = 4; t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  };
  GT = { alb: mk(true, [200, 200, 200]), nrm: mk(false, [128, 128, 255]), orm: mk(false, [255, 160, 0]), done: new Set() };
  return GT;
}
function ensureRegions(THREE, regs) {
  const G = gearTex(THREE); let any = false;
  for (const r of regs) {
    if (G.done.has(r)) continue; G.done.add(r); any = true;
    const tile = makeTile(r), ox = (r % 4) * CELL, oy = Math.floor(r / 4) * CELL;
    const A = G.alb.image.data, Nn = G.nrm.image.data, O = G.orm.image.data;
    const nrm = new Float32Array(TN * TN * 3);
    for (let y = 0; y < TN; y++) for (let x = 0; x < TN; x++) { const i = y * TN + x, v = sobelNormal(tile.h, TN, TN, tile.ns, true, i, x, y); nrm[i * 3] = v[0]; nrm[i * 3 + 1] = v[1]; nrm[i * 3 + 2] = v[2]; }
    for (let py = 0; py < CELL; py++) for (let px = 0; px < CELL; px++) {
      const sx = ((px - PAD) % TN + TN) % TN, sy = ((py - PAD) % TN + TN) % TN, si = sy * TN + sx, di = ((oy + py) * AT + ox + px) * 4;
      A[di] = clamp(tile.alb[si * 3] * 255, 0, 255); A[di + 1] = clamp(tile.alb[si * 3 + 1] * 255, 0, 255); A[di + 2] = clamp(tile.alb[si * 3 + 2] * 255, 0, 255);
      Nn[di] = (nrm[si * 3] * 0.5 + 0.5) * 255; Nn[di + 1] = (nrm[si * 3 + 1] * 0.5 + 0.5) * 255; Nn[di + 2] = (nrm[si * 3 + 2] * 0.5 + 0.5) * 255;
      O[di] = 255; O[di + 1] = clamp(tile.ro[si] * 255, 4, 255); O[di + 2] = clamp(tile.me[si] * 255, 0, 255);
    }
  }
  if (any) { G.alb.needsUpdate = true; G.nrm.needsUpdate = true; G.orm.needsUpdate = true; }
}

// one shared material for all hilts + armour (per env map)
const _gearMats = new Map();
function patchAtlas(sh) {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 reg;\nattribute vec4 tint;\nvarying vec4 vReg;\nvarying vec4 vTint;')
    .replace('#include <uv_vertex>', '#include <uv_vertex>\nvReg = reg; vTint = tint;');
  const T2 = s => s.replace(/texture2D\( (map|roughnessMap|metalnessMap|normalMap), (v\w+) \)/g, 'atlasT( $1, $2 )');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
varying vec4 vReg;
varying vec4 vTint;
vec4 atlasT( sampler2D t, vec2 uv ) {
  vec2 a = vReg.xy + fract( uv ) * vReg.zw;
  vec2 g = uv * vReg.zw;
  return textureGrad( t, a, dFdx( g ), dFdy( g ) );
}`)
    .replace('#include <map_fragment>', T2(THREE_CHUNKS.map) + '\ndiffuseColor.rgb *= vTint.rgb;')
    .replace('#include <roughnessmap_fragment>', T2(THREE_CHUNKS.rough) + '\nroughnessFactor = clamp( roughnessFactor * vTint.a, 0.04, 1.0 );')
    .replace('#include <metalnessmap_fragment>', T2(THREE_CHUNKS.metal))
    .replace('#include <normal_fragment_maps>', T2(THREE_CHUNKS.normal));
}
let THREE_CHUNKS = null;
function gearMat(THREE, env) {
  const key = env ? env.uuid : '-';
  let m = _gearMats.get(key); if (m) return m;
  if (!THREE_CHUNKS) THREE_CHUNKS = { map: THREE.ShaderChunk.map_fragment, rough: THREE.ShaderChunk.roughnessmap_fragment, metal: THREE.ShaderChunk.metalnessmap_fragment, normal: THREE.ShaderChunk.normal_fragment_maps };
  const G = gearTex(THREE);
  m = new THREE.MeshStandardMaterial({ map: G.alb, normalMap: G.nrm, roughnessMap: G.orm, metalnessMap: G.orm, roughness: 1, metalness: 1,
    envMap: env || null, envMapIntensity: 1.0 });
  m.onBeforeCompile = patchAtlas; m.customProgramCacheKey = () => 'ss27-gear-atlas';
  m.name = 'gearAtlas';
  _gearMats.set(key, m); return m;
}

// ---------- geometry helpers ----------
const _col = (THREE, hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
// prepare a geometry for the atlas material: scale uv, add reg + tint attributes, drop extras
function paint(THREE, geo, region, tintHex, rough = 1, su = 1, sv = 1, used) {
  if (geo.index === null && !geo.attributes.uv) throw new Error('no uv');
  for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const n = geo.attributes.position.count, uv = geo.attributes.uv;
  for (let i = 0; i < n; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  const rx = ((region % 4) * CELL + PAD) / AT, ry = (Math.floor(region / 4) * CELL + PAD) / AT, rs = TN / AT;
  const reg = new Float32Array(n * 4), tint = new Float32Array(n * 4), c = _col(THREE, tintHex);
  for (let i = 0; i < n; i++) { reg.set([rx, ry, rs, rs], i * 4); tint.set([c[0], c[1], c[2], rough], i * 4); }
  geo.setAttribute('reg', new THREE.BufferAttribute(reg, 4)); geo.setAttribute('tint', new THREE.BufferAttribute(tint, 4));
  if (used) used.add(region);
  return geo;
}
function mergeGeos(THREE, geos, attrs) {
  geos = geos.filter(Boolean);
  let nv = 0, ni = 0;
  for (const g of geos) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const out = new THREE.BufferGeometry(), arrs = {};
  for (const [k, s] of attrs) arrs[k] = new Float32Array(nv * s);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const g of geos) {
    const c = g.attributes.position.count;
    for (const [k, s] of attrs) { const a = g.attributes[k]; if (a) arrs[k].set(a.array.subarray(0, c * s), vo * s); }
    if (g.index) { const ix = g.index.array; for (let i = 0; i < g.index.count; i++) idx[io++] = ix[i] + vo; }
    else for (let i = 0; i < c; i++) idx[io++] = vo + i;
    vo += c;
  }
  for (const [k, s] of attrs) out.setAttribute(k, new THREE.BufferAttribute(arrs[k], s));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  for (const g of geos) g.dispose();
  return out;
}
const ATLAS_ATTRS = [['position', 3], ['normal', 3], ['uv', 2], ['reg', 4], ['tint', 4]];
const PLAIN_ATTRS = [['position', 3], ['normal', 3], ['uv', 2]];
function xf(THREE, geo, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2])), new THREE.Vector3(...s));
  geo.applyMatrix4(m); return geo;
}
function lathe(THREE, pts, segs = 20, phiStart = 0, phiLen = Math.PI * 2) {
  if (pts[0][1] > pts[pts.length - 1][1]) pts = pts.slice().reverse();   // three wants bottom -> top for outward faces
  return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(r, 0), y)), segs, phiStart, phiLen);
}
// lathe that is painted: tiles chosen from its real size
function plathe(THREE, pts, region, tint, rough, used, segs = 20, phiStart = 0, phiLen = Math.PI * 2, tileScale = 1) {
  let L = 0, R = 0; for (let i = 0; i < pts.length; i++) { R = Math.max(R, pts[i][0]); if (i) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); }
  const tm = TILE_M[region] * tileScale, su = Math.max(1, Math.round(R * phiLen / tm)), sv = Math.max(0.2, L / tm);
  return paint(THREE, lathe(THREE, pts, segs, phiStart, phiLen), region, tint, rough, su, sv, used);
}
function pbox(THREE, w, h, d, region, tint, rough, used) {
  const g = new THREE.BoxGeometry(w, h, d); const tm = TILE_M[region];
  return paint(THREE, g, region, tint, rough, Math.max(w, d) / tm, Math.max(h, d) / tm, used);
}
function psphere(THREE, r, region, tint, rough, used, ws = 16, hs = 10, ts = 0, tl = Math.PI, ps = 0, pl = Math.PI * 2) {
  const g = new THREE.SphereGeometry(r, ws, hs, ps, pl, ts, tl), tm = TILE_M[region];
  return paint(THREE, g, region, tint, rough, Math.max(1, Math.round(r * pl / tm)), Math.max(0.2, r * tl / tm), used);
}
function ptorus(THREE, R, r, region, tint, rough, used, rs = 6, ts = 24) {
  const g = new THREE.TorusGeometry(R, r, rs, ts), tm = TILE_M[region];
  return paint(THREE, g, region, tint, rough, Math.max(1, Math.round(r * 6.28 / tm)), Math.max(1, Math.round(R * 6.28 / tm)), used);
}
function pcone(THREE, r, h, segs, region, tint, rough, used) {
  const g = new THREE.ConeGeometry(r, h, segs, 1), tm = TILE_M[region];
  return paint(THREE, g, region, tint, rough, Math.max(1, Math.round(r * 6.28 / tm)), h / tm, used);
}
function pcyl(THREE, r0, r1, h, segs, region, tint, rough, used, open = false) {
  const g = new THREE.CylinderGeometry(r1, r0, h, segs, 1, open), tm = TILE_M[region];
  return paint(THREE, g, region, tint, rough, Math.max(1, Math.round(Math.max(r0, r1) * 6.28 / tm)), h / tm, used);
}
// extruded silhouette (pts = right half outline from top centre around to bottom centre; mirrored)
function symShape(THREE, half) {
  const s = new THREE.Shape(); const full = half.concat(half.slice().reverse().map(([x, y]) => [-x, y]));
  full.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y)); s.closePath(); return s;
}
function pextrude(THREE, shape, depth, bevel, region, tint, rough, used, curveSegs = 8) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: curveSegs, steps: 1 });
  g.translate(0, 0, -depth / 2);
  const tm = TILE_M[region];
  return paint(THREE, g, region, tint, rough, 1 / tm, 1 / tm, used);
}
// tube with radius tapering from r0 to r1
function ptube(THREE, pts, r0, r1, region, tint, rough, used, seg = 16, rad = 6) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, seg, 1, rad, false), pos = g.attributes.position, c = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    curve.getPointAt(i / seg, c); const r = lerp(r0, r1, i / seg);
    for (let j = 0; j <= rad; j++) { const k = i * (rad + 1) + j; pos.setXYZ(k, c.x + (pos.getX(k) - c.x) * r, c.y + (pos.getY(k) - c.y) * r, c.z + (pos.getZ(k) - c.z) * r); }
  }
  g.computeVertexNormals();
  const tm = TILE_M[region];
  return paint(THREE, g, region, tint, rough, Math.max(1, Math.round(r0 * 6.28 / tm)), curve.getLength() / tm, used);
}

// =====================================================================
//  ACCENT (gems + runes) + AURA textures
// =====================================================================
let ACC = null, AURA = null;
function accentTex(THREE) {
  if (ACC) return ACC;
  const c = document.createElement('canvas'); c.width = 512; c.height = 512; const g = c.getContext('2d');
  // gem region: top half (v 0..0.5): bright facet sparkle
  const gr = g.createRadialGradient(256, 128, 8, 256, 128, 300); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.35, '#e8e8e8'); gr.addColorStop(1, '#8a8a8a');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 4;
  for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; g.beginPath(); g.moveTo(256, 128); g.lineTo(256 + Math.cos(a) * 320, 128 + Math.sin(a) * 320); g.stroke(); }
  // rune strips: 4 rows, v 0.5..1, transparent background, white glyphs (12 per strip, upright across the blade)
  g.clearRect(0, 256, 512, 256);
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (let row = 0; row < 4; row++) for (let k = 0; k < 12; k++) {
    const x0 = k * 512 / 12 + 8, y0 = 256 + row * 64 + 12, w = 26, h = 40;
    g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.shadowColor = '#ffffff'; g.shadowBlur = 4;
    g.beginPath(); g.moveTo(x0, y0 + h / 2); g.lineTo(x0 + w, y0 + h / 2);          // stave along the blade
    const n = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < n; j++) { const xa = x0 + rnd() * w, xb = x0 + rnd() * w, side = rnd() < 0.5 ? y0 : y0 + h; g.moveTo(xa, y0 + h / 2); g.lineTo(xb, side); }
    if (rnd() < 0.35) { g.moveTo(x0 + w * 0.5 + 6, y0 + h / 2); g.arc(x0 + w * 0.5, y0 + h / 2, 6, 0, Math.PI * 2); }
    g.stroke();
  }
  g.shadowBlur = 0;
  ACC = new THREE.CanvasTexture(c); ACC.flipY = false; ACC.colorSpace = THREE.SRGBColorSpace; ACC.anisotropy = 4;
  return ACC;
}
function auraTex(THREE) {
  if (AURA) return AURA;
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d'), im = g.createImageData(64, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
    const u = (x + 0.5) / 64 * 2 - 1, v = (y + 0.5) / 256;
    const a = Math.exp(-u * u * 7) * sstep(0, 0.12, v) * sstep(1, 0.8, v) * (0.85 + 0.15 * Math.sin(v * 40));
    const i = (y * 64 + x) * 4; im.data[i] = im.data[i + 1] = im.data[i + 2] = clamp(a * 255, 0, 255); im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  AURA = new THREE.CanvasTexture(c); AURA.flipY = false; return AURA;
}
function gemGeo(THREE, r, h = r * 1.1, facets = 8) {
  // brilliant-ish cut: table, crown, girdle, pavilion; flat facets
  const g = lathe(THREE, [[0, -h * 0.7], [r, 0], [r * 0.98, h * 0.08], [r * 0.62, h * 0.36], [0, h * 0.38]], facets).toNonIndexed();
  g.computeVertexNormals();
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i) * 0.48);
  return g;
}

// =====================================================================
//  BLADE ATLAS (one column per sword)
// =====================================================================
const BW = 1024, BH = 1024, BCOL = Math.floor(BW / SWORDS.length);
const BLADES = {
  //       section   w      taper thick   bev  grooves [centre,halfW,depthFrac]  fEnd tip  tipShape
  wood:   { section: 'lens',    w: .029, taper: .1,  thick: .0075, tip: .14, tipShape: 'ogive' },
  iron:   { section: 'fuller',  w: .029, taper: .2,  thick: .0055, bev: .28, grooves: [[0, .2, .5]], fEnd: .62, tip: .13, tipShape: 'ogive' },
  steel:  { section: 'fuller',  w: .028, taper: .35, thick: .0052, bev: .3, grooves: [[0, .17, .55]], fEnd: .7, tip: .22, tipShape: 'spear' },
  gold:   { section: 'fuller',  w: .03,  taper: .15, thick: .0055, bev: .26, grooves: [[0, .19, .5]], fEnd: .55, tip: .16, tipShape: 'ogive', leaf: .16 },
  ruby:   { section: 'diamond', w: .031, taper: .3,  thick: .0075, tip: .24, tipShape: 'spear' },
  legend: { section: 'fuller',  w: .03,  taper: .3,  thick: .0056, bev: .24, grooves: [[-.3, .12, .6], [.3, .12, .6]], fEnd: .78, tip: .2, tipShape: 'ogive' },
  frost:  { section: 'diamond', w: .033, taper: .25, thick: .007, tip: .22, tipShape: 'spear', serr: .13, serrN: 9 },
  dragon: { section: 'fuller',  w: .034, taper: .25, thick: .006, bev: .3, grooves: [[0, .12, .5]], fEnd: .7, tip: .16, tipShape: 'ogive', wave: .0035, waveN: 4.5 },
  star:   { section: 'fuller',  w: .029, taper: .45, thick: .0055, bev: .3, grooves: [[0, .16, .55]], fEnd: .6, tip: .32, tipShape: 'spear' },
};
function bladeW(B, t) {
  let w = B.w * (1 - B.taper * t);
  if (B.leaf) w *= 1 + B.leaf * Math.sin(Math.PI * Math.min(1, t / 0.85)) ** 2;
  if (B.serr) { const f = (t * B.serrN) % 1; w *= 1 + B.serr * (f < 0.75 ? f / 0.75 : (1 - f) / 0.25) * sstep(0.05, 0.15, t) * (1 - sstep(0.7, 0.8, t)); }
  if (t > 1 - B.tip) {
    const s = (1 - t) / B.tip;
    w *= B.tipShape === 'spear' ? Math.pow(s, 0.85) : 1 - (1 - s) * (1 - s);
  }
  return w;
}
const bladeX = (B, t) => B.wave ? B.wave * Math.sin(Math.PI * 2 * B.waveN * t) * (1 - t) : 0;
function grooveAt(B, u, t) {
  if (!B.grooves) return 0;
  const fade = (1 - sstep(B.fEnd - 0.1, B.fEnd, t)) * sstep(0.0, 0.03, t);
  let g = 0; for (const [c, hw, d] of B.grooves) { const k = (u - c) / hw; if (Math.abs(k) < 1) g = Math.max(g, d * Math.cos(k * Math.PI / 2) ** 2); }
  return g * fade;
}
function bladeH(B, u, t) {
  const T0 = B.thick * (1 - 0.5 * t), a = Math.abs(u);
  if (B.section === 'lens') return T0 * Math.sqrt(Math.max(0, 1 - a * a)) ** 0.8;
  if (B.section === 'diamond') return T0 * (1 - a);
  let h = a > 1 - B.bev ? T0 * (1 - a) / B.bev : T0;
  return h - T0 * grooveAt(B, u, t);
}
// texture for one blade column: returns per-pixel [r,g,b, h, rough, metal, er,eg,eb]
function bladePix(style, B, u, t) {
  const a = Math.abs(u), edge = B.bev ? sstep(1 - B.bev - 0.02, 1 - B.bev + 0.03, a) : sstep(0.72, 0.95, a);
  const gro = grooveAt(B, u, t) / 0.6;
  switch (style) {
    case 'wood': {
      const w = fbm(u * 3 + 9, t * 5, BIG, BIG, 3, 5), ring = 0.5 + 0.5 * Math.sin((u * 2.5 + w * 3 + t * 0.5) * Math.PI * 4);
      const fine = fbm(u * 40, t * 300, BIG, BIG, 2, 6), k = 0.75 + 0.2 * ring;
      const dent = fbm(u * 8, t * 60, BIG, BIG, 2, 7) > 0.7 ? 0.85 : 1;
      return [0.62 * k * dent, 0.43 * k * dent, 0.25 * k * dent, ring * 0.3 + fine * 0.2, 0.75 + 0.1 * fine, 0, 0, 0, 0];
    }
    case 'iron': {
      const m = fbm(u * 3, t * 40, BIG, BIG, 4, 11), dent = fbm(u * 5, t * 70, BIG, BIG, 3, 12), str = fbm(u * 45, t * 5, BIG, BIG, 2, 13);
      const body = 0.43 + 0.2 * m - 0.08 * gro, eb = 0.72 + 0.08 * str, k = lerp(body, eb, edge);
      return [k, k * 1.01, k * 1.03, (1 - edge) * dent * 0.6 + str * 0.1 * edge, lerp(0.48 + 0.18 * m, 0.22, edge), 1, 0, 0, 0];
    }
    case 'steel': {
      const str = fbm(u * 50, t * 4, BIG, BIG, 2, 21), cl = fbm(u * 2, t * 10, BIG, BIG, 3, 22);
      let k = lerp(0.8 + 0.06 * str + 0.04 * cl - 0.08 * gro, 0.95, edge), h = str * 0.25 * (1 - edge), rr = lerp(0.16 + 0.06 * str, 0.07, edge);
      // maker's mark near the guard: small engraved cross + circle
      const mx = u * 0.028 / 0.0022, my = (t - 0.06) * 1.0 / 0.0022;
      const ring = Math.abs(Math.hypot(mx, my) - 3.2) < 0.55, cross = (Math.abs(mx) < 0.45 && Math.abs(my) < 2.4) || (Math.abs(my) < 0.45 && Math.abs(mx) < 2.4);
      if (ring || cross) { k *= 0.45; h -= 0.6; rr = 0.5; }
      return [k * 0.98, k, k * 1.03, h, rr, 1, 0, 0, 0];
    }
    case 'gold': {
      const str = fbm(u * 45, t * 4, BIG, BIG, 2, 31);
      let c = [1.0, 0.8, 0.42], h = str * 0.2 * (1 - edge), rr = lerp(0.2 + 0.05 * str, 0.1, edge);
      if (edge > 0) c = [lerp(1.0, 1.0, edge), lerp(0.8, 0.88, edge), lerp(0.42, 0.58, edge)];
      if (t > 0.02 && t < 0.4 && a < 1 - (B.bev || 0.2) - 0.02) {
        const ph = t * 55, v1 = Math.abs(u - 0.38 * Math.sin(ph)), v2 = Math.abs(u + 0.38 * Math.sin(ph));
        let e = Math.max(sstep(0.06, 0.03, v1), sstep(0.06, 0.03, v2));
        const lt = ((ph / Math.PI) % 1 + 1) % 1, lx = 0.62 * Math.sign(Math.sin(ph)) * (lt < 0.5 ? 1 : -1);
        if (Math.abs(u - lx * 0.9) < 0.14 && Math.abs(lt - 0.25) < 0.12) e = Math.max(e, sstep(0.14, 0.08, Math.hypot(u - lx * 0.9, (lt - 0.25) * 0.8)));
        e *= sstep(0.4, 0.33, t);
        c = c.map(v => v * (1 - 0.55 * e)); h -= e * 0.7; rr = lerp(rr, 0.55, e);
      }
      return [c[0], c[1], c[2], h, rr, 1, 0, 0, 0];
    }
    case 'ruby': {
      const v = fbm(u * 4, t * 18, BIG, BIG, 4, 41), vein = sstep(0.035, 0.0, Math.abs(v - 0.5)), sp = hash3(Math.floor(u * 30 + 99), Math.floor(t * 300), 42) > 0.996 ? 0.6 : 0;
      const core = (1 - a) ** 1.6, c = [lerp(0.28, 0.82, core), lerp(0.0, 0.06, core), lerp(0.05, 0.2, core)];
      const facet = 0.06 * Math.sin(t * 160 + u * 3) ** 2;
      return [c[0] + 0.3 * vein, c[1] + 0.05 * vein, c[2] + 0.12 * vein, vein * 0.3 + facet, 0.06 + 0.05 * vein, 0.15,
        0.55 * core + 0.75 * vein + sp, 0.03 * core + 0.12 * vein + sp, 0.12 * core + 0.3 * vein + sp];
    }
    case 'legend': {
      const str = fbm(u * 50, t * 4, BIG, BIG, 2, 51);
      let k = lerp(0.84 + 0.05 * str, 0.97, edge), h = str * 0.2 * (1 - edge), rr = lerp(0.12, 0.06, edge), e = 0;
      if (gro > 0.25 && t > 0.03) {
        const f = ((t * 34 + 0.5 * Math.sin(u * 9 + t * 20)) % 1 + 1) % 1; e = sstep(0.12, 0.04, Math.abs(f - 0.5)) * sstep(0.25, 0.6, gro);
        h -= e * 0.5; k *= 1 - 0.3 * e;
      }
      const eg = sstep(0.92, 1.0, a) * 0.45;
      return [k * 0.92, k * 0.98, k, h, rr, 1, 0.25 * e + 0.2 * eg, 0.95 * e + 0.85 * eg, 1.0 * e + 0.95 * eg];
    }
    case 'frost': {
      const v = fbm(u * 5, t * 26, BIG, BIG, 5, 61), crack = sstep(0.025, 0.0, Math.abs(v - 0.5)), patch = sstep(0.6, 0.72, fbm(u * 3 + 5, t * 12, BIG, BIG, 4, 62));
      const core = (1 - a) ** 1.2, c = [lerp(0.55, 0.85, core), lerp(0.78, 0.95, core), 1.0];
      const k = 1 + 0.15 * crack;
      return [lerp(c[0] * k, 0.95, patch), lerp(c[1] * k, 0.97, patch), lerp(c[2], 1, patch), crack * -0.4 + patch * 0.3, lerp(0.07, 0.55, patch), 0.3,
        0.15 * crack + 0.04 * core, 0.55 * crack + 0.12 * core, 0.8 * crack + 0.2 * core];
    }
    case 'dragon': {
      const w = fbm(u * 2, t * 10, BIG, BIG, 4, 71), d = Math.sin((u * 1.6 + t * 70 + w * 3.2) * Math.PI), band = 0.5 + 0.5 * d;
      const k = lerp(0.24, 0.46, band) * lerp(1, 0.85, gro), eg = sstep(0.82, 1.0, a), fl = fbm(u * 2, t * 30, BIG, BIG, 3, 72);
      const vein = sstep(0.03, 0.0, Math.abs(fbm(u * 6, t * 30, BIG, BIG, 4, 73) - 0.5)) * sstep(0.55, 0.85, a);
      const em = eg * (0.5 + 0.5 * fl) + vein;
      return [k * 1.05, k * 0.95, k * 0.9, band * 0.2, lerp(0.3, 0.18, edge), 1, em * 1.0, em * 0.36, em * 0.06];
    }
    case 'star': {
      const neb = fbm(u * 2 + 3, t * 12, BIG, BIG, 4, 81), cx = Math.floor(u * 14 + 30), cy = Math.floor(t * 220), hs = hash3(cx, cy, 82);
      const fx = (u * 14 + 30) % 1 - 0.5, fy = (t * 220) % 1 - 0.5, star = hs > 0.93 ? sstep(0.35, 0.0, Math.hypot(fx, fy * 1.2)) * (0.5 + 4 * (hs - 0.93)) : 0;
      const body = [0.04 + 0.2 * neb * neb, 0.05 + 0.05 * neb, 0.16 + 0.25 * neb], gold = [1.0, 0.82, 0.45];
      const c = body.map((v, i) => lerp(v + star, gold[i], edge));
      const eg = sstep(0.9, 1.0, a);
      return [c[0], c[1], c[2], star * 0.2, lerp(0.18, 0.08, edge), lerp(0.85, 1, edge),
        star * 1.2 + 0.25 * neb * neb * (1 - edge) + 0.5 * eg, star * 1.1 + 0.1 * neb * (1 - edge) + 0.38 * eg, star * 1.3 + 0.35 * neb * (1 - edge) + 0.1 * eg];
    }
  }
  return [0.8, 0.8, 0.8, 0, 0.3, 1, 0, 0, 0];
}
let BT = null;
function bladeTex(THREE) {
  if (BT) return BT;
  const mk = (srgb, fill) => {
    const d = new Uint8Array(BW * BH * 4); for (let i = 0; i < d.length; i += 4) { d[i] = fill[0]; d[i + 1] = fill[1]; d[i + 2] = fill[2]; d[i + 3] = 255; }
    const t = new THREE.DataTexture(d, BW, BH, THREE.RGBAFormat); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  };
  BT = { alb: mk(true, [200, 200, 200]), nrm: mk(false, [128, 128, 255]), orm: mk(false, [255, 80, 255]), emi: mk(true, [0, 0, 0]), done: new Set() };
  return BT;
}
const BLADE_NS = { wood: 2, iron: 3, steel: 1.2, gold: 2.5, ruby: 1.5, legend: 2, frost: 2, dragon: 1.6, star: 1 };
function ensureBlade(THREE, idx) {
  const T = bladeTex(THREE); if (T.done.has(idx)) return; T.done.add(idx);
  const s = SWORDS[idx], B = BLADES[s.style], x0 = idx * BCOL, cw = BCOL, n = cw * BH;
  const H = new Float32Array(n), px = new Float32Array(n * 9);
  for (let y = 0; y < BH; y++) for (let x = 0; x < cw; x++) {
    const u = ((x + 0.5) / cw) * 2 - 1, t = (y + 0.5) / BH, p = bladePix(s.style, B, u, t), i = y * cw + x;
    for (let k = 0; k < 9; k++) px[i * 9 + k] = p[k]; H[i] = p[3];
  }
  const A = T.alb.image.data, N = T.nrm.image.data, O = T.orm.image.data, E = T.emi.image.data, ns = BLADE_NS[s.style] || 1.5;
  for (let y = 0; y < BH; y++) for (let x = 0; x < cw; x++) {
    const i = y * cw + x, d = (y * BW + x0 + x) * 4, nn = sobelNormal(H, cw, BH, ns, false, i, x, y);
    A[d] = clamp(px[i * 9] * 255, 0, 255); A[d + 1] = clamp(px[i * 9 + 1] * 255, 0, 255); A[d + 2] = clamp(px[i * 9 + 2] * 255, 0, 255);
    N[d] = (nn[0] * 0.5 + 0.5) * 255; N[d + 1] = (nn[1] * 0.5 + 0.5) * 255; N[d + 2] = (nn[2] * 0.5 + 0.5) * 255;
    O[d] = 255; O[d + 1] = clamp(px[i * 9 + 4] * 255, 6, 255); O[d + 2] = clamp(px[i * 9 + 5] * 255, 0, 255);
    E[d] = clamp(px[i * 9 + 6] * 255, 0, 255); E[d + 1] = clamp(px[i * 9 + 7] * 255, 0, 255); E[d + 2] = clamp(px[i * 9 + 8] * 255, 0, 255);
  }
  for (const k of ['alb', 'nrm', 'orm', 'emi']) T[k].needsUpdate = true;
}
function bladeGeo(THREE, idx, y0, L) {
  const s = SWORDS[idx], B = BLADES[s.style], rows = B.wave || B.serr ? 90 : 56;
  let C; // crease positions with column counts per segment
  if (B.section === 'lens') C = [[-1, 1, 14]];
  else if (B.section === 'diamond') C = [[-1, 0, 4], [0, 1, 4]];
  else C = [[-1, -(1 - B.bev), 2], [-(1 - B.bev), 1 - B.bev, B.grooves.length > 1 ? 24 : 16], [1 - B.bev, 1, 2]];
  const pos = [], nrm = [], uv = [], idxA = [];
  const u0 = (idx * BCOL + 0.5) / BW, uw = (BCOL - 1) / BW;
  for (const side of [1, -1]) for (const [ua, ub, cols] of C) {
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++) {
      const t = j / rows, W = bladeW(B, t), X = bladeX(B, t);
      for (let i = 0; i <= cols; i++) {
        const u = lerp(ua, ub, i / cols);
        pos.push(X + u * W, y0 + t * L, side * bladeH(B, u, t)); nrm.push(0, 0, side);
        uv.push(u0 + (u + 1) / 2 * uw, Math.min(t, 0.9995));
      }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = base + j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
      if (side > 0) idxA.push(a, b, c, b, d, c); else idxA.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idxA); g.computeVertexNormals();
  return g;
}
const _bladeMats = new Map();
const BLADE_LOOK = {   // material params per style (maps carry the detail)
  wood:   { env: 0.3, emi: 0, cc: 0 },
  iron:   { env: 1.0, emi: 0, cc: 0 },
  steel:  { env: 1.15, emi: 0, cc: 0 },
  gold:   { env: 1.1, emi: 0, cc: 0 },
  ruby:   { env: 1.0, emi: 1.4, cc: 1 },
  legend: { env: 1.15, emi: 2.2, cc: 0 },
  frost:  { env: 1.1, emi: 1.6, cc: 1 },
  dragon: { env: 1.0, emi: 2.2, cc: 0 },
  star:   { env: 1.1, emi: 2.0, cc: 1 },
};
function bladeMat(THREE, idx, env) {
  const key = idx + '|' + (env ? env.uuid : '-'); let m = _bladeMats.get(key); if (m) return m;
  const T = bladeTex(THREE), look = BLADE_LOOK[SWORDS[idx].style];
  const p = { map: T.alb, normalMap: T.nrm, roughnessMap: T.orm, metalnessMap: T.orm, roughness: 1, metalness: 1, envMap: env || null, envMapIntensity: look.env,
    emissiveMap: T.emi, emissive: new THREE.Color(look.emi ? '#ffffff' : '#000000'), emissiveIntensity: look.emi };
  m = look.cc ? new THREE.MeshPhysicalMaterial({ ...p, clearcoat: 1, clearcoatRoughness: 0.04 }) : new THREE.MeshStandardMaterial(p);
  m.name = 'blade-' + SWORDS[idx].style;
  _bladeMats.set(key, m); return m;
}
const _accMats = new Map();
function accentMat(THREE, idx, env) {
  const key = idx + '|' + (env ? env.uuid : '-'); let m = _accMats.get(key); if (m) return m;
  const c = new THREE.Color(SWORDS[idx].gem), t = accentTex(THREE);
  m = new THREE.MeshStandardMaterial({ color: c, map: t, emissive: c, emissiveMap: t, emissiveIntensity: 0.75, roughness: 0.08, metalness: 0.2,
    envMap: env || null, envMapIntensity: 1.4, alphaTest: 0.35, side: THREE.DoubleSide, flatShading: true });
  m.name = 'gems-' + SWORDS[idx].style;
  _accMats.set(key, m); return m;
}

// =====================================================================
//  ENVIRONMENT MAP
// =====================================================================
const _envs = new WeakMap(); let _fallbackEnv = null;
function fallbackEnv(THREE) {
  if (_fallbackEnv) return _fallbackEnv;
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 128);
  grd.addColorStop(0, '#3a78d0'); grd.addColorStop(0.42, '#cfe6ff'); grd.addColorStop(0.5, '#fffaf0'); grd.addColorStop(0.53, '#8a7a62'); grd.addColorStop(1, '#2d261e');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 128);
  const s = g.createRadialGradient(70, 30, 0, 70, 30, 22); s.addColorStop(0, 'rgba(255,255,245,1)'); s.addColorStop(1, 'rgba(255,255,245,0)'); g.fillStyle = s; g.fillRect(0, 0, 256, 128);
  g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(150, 44, 80, 7);
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
  _fallbackEnv = t; return t;
}
// PMREM env (sky gradient + bright sun + soft light strips + dark horizon shapes + ground)
export function makeEnv(THREE, renderer) {
  if (!renderer || !THREE.PMREMGenerator) return fallbackEnv(THREE);
  if (_envs.has(renderer)) return _envs.get(renderer);
  const scene = new THREE.Scene(), geos = [], mats = [];
  const add = (geo, mat, p, r) => { const m = new THREE.Mesh(geo, mat); if (p) m.position.set(...p); if (r) m.rotation.set(...r); scene.add(m); geos.push(geo); mats.push(mat); return m; };
  add(new THREE.SphereGeometry(50, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vD; void main(){
      float y = vD.y;
      vec3 zen = vec3(0.09, 0.24, 0.66), hor = vec3(1.15, 1.2, 1.28), gnd = vec3(0.11, 0.09, 0.07), gh = vec3(0.42, 0.37, 0.30);
      vec3 c = y > 0.0 ? mix(hor, zen, pow(clamp(y, 0.0, 1.0), 0.5)) : mix(gh, gnd, pow(clamp(-y, 0.0, 1.0), 0.35));
      c += vec3(1.0, 0.85, 0.6) * 0.35 * exp(-abs(y) * 40.0);
      gl_FragColor = vec4(c, 1.0); }`,
  }));
  const emit = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(r, g, b), side: THREE.DoubleSide });
  const sd = new THREE.Vector3(0.45, 0.62, 0.35).normalize().multiplyScalar(40);
  add(new THREE.SphereGeometry(2.6, 16, 8), emit(60, 54, 44), [sd.x, sd.y, sd.z]);
  // long soft light strips (studio-like) so blade edges get crisp highlights in every direction
  add(new THREE.PlaneGeometry(46, 3.2), emit(3.2, 3.2, 3.3), [0, 14, -36], [0.35, 0, 0]);
  add(new THREE.PlaneGeometry(40, 2.4), emit(2.4, 2.5, 2.7), [-34, 9, 12], [0, Math.PI / 2, 0]);
  add(new THREE.PlaneGeometry(30, 2.0), emit(2.6, 2.3, 2.0), [30, 18, -14], [0, -Math.PI / 2.4, 0]);
  add(new THREE.PlaneGeometry(26, 16), emit(1.7, 1.75, 1.85), [0, 44, 0], [Math.PI / 2, 0, 0]);
  // dark silhouettes (hills / trees) on the horizon for contrast
  const dark = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.05, 0.06, 0.05) });
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * Math.PI * 2 + 0.3, r = 38, h = 3 + 5 * hash3(i, 3, 5), w = 4 + 7 * hash3(i, 4, 5);
    add(new THREE.BoxGeometry(w, h, 2), dark, [Math.cos(a) * r, h / 2 - 1.5, Math.sin(a) * r], [0, -a + Math.PI / 2, 0]);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(scene, 0.0, 0.1, 100);
  pm.dispose(); for (const g of geos) g.dispose(); for (const m of new Set(mats)) m.dispose(); dark.dispose();
  rt.texture.name = 'ss27-env';
  _envs.set(renderer, rt.texture);
  return rt.texture;
}

// =====================================================================
//  SWORDS
// =====================================================================
const Y_GUARD = 0.118, Y_BLADE = 0.132, GRIP_HALF = 0.1;
// grip / guard / pommel recipes
const HILTS = {
  wood:   { grip: ['leatherWrap', 'darkLeather', 1.0, 0.0175], metal: ['wood', 'woodDark', 1.0], guard: 'wood', pommel: 'ball', bands: 'iron' },
  iron:   { grip: ['leatherWrap', 'leather', 1.0, 0.0175], metal: ['hammered', 'iron', 1.15], guard: 'bar', pommel: 'wheel', bands: 'darkIron' },
  steel:  { grip: ['leatherWrap', 'blackLeather', 0.9, 0.017], metal: ['brushed', 'steel', 0.8], guard: 'curved', pommel: 'stopper', bands: 'steel' },
  gold:   { grip: ['silkWrap', 'red', 1.0, 0.0175], metal: ['filigree', 'gold', 1.0], guard: 'ornate', pommel: 'pear', bands: 'gold' },
  ruby:   { grip: ['silkWrap', 'blackLeather', 1.0, 0.0175], metal: ['filigree', 'gold', 0.9], guard: 'wings', pommel: 'tear', bands: 'gold', gemCentre: 0.013 },
  legend: { grip: ['silkWrap', 'blue', 1.0, 0.0175], metal: ['smooth', 'gold', 1.0], guard: 'crescent', pommel: 'facet', bands: 'gold', gemCentre: 0.014 },
  frost:  { grip: ['silkWrap', 'white', 1.0, 0.0175], metal: ['brushed', 'silver', 0.7], guard: 'ice', pommel: 'icicle', bands: 'silver', gemCentre: 0.013 },
  dragon: { grip: ['scales', 'dragonRed', 1.4, 0.018], metal: ['hammered', 'blackIron', 1.2], guard: 'dragon', pommel: 'claw', bands: 'gold', gemCentre: 0.012 },
  star:   { grip: ['silkWrap', 'violet', 1.0, 0.0175], metal: ['filigree', 'gold', 0.85], guard: 'star', pommel: 'star', bands: 'gold', gemCentre: 0.015 },
};
function buildHilt(THREE, idx, level, used) {
  const s = SWORDS[idx], H = HILTS[s.style], metal = [], acc = [];
  const [mreg, mtint, mr] = H.metal, MR = REG[mreg], MT = TINT[mtint];
  const M = (geo) => { metal.push(geo); return geo; };
  const P = (geo, reg = MR, tint = MT, r = mr) => M(paint(THREE, geo, reg, tint, r, 1, 1, used));
  const gold = TINT.gold, gem = (r, p, rot = [0, 0, 0], h) => { const g = gemGeo(THREE, r, h); xf(THREE, g, p, rot); acc.push(g); return g; };
  const gemFace = (r, x, y, z) => { gem(r, [x, y, z], [Math.PI / 2, 0, 0]); gem(r, [x, y, -z], [-Math.PI / 2, 0, 0]); };
  // ---- grip (lathe with swell) ----
  const [greg, gtint, grough, gr] = H.grip;
  const gp = []; for (let k = 0; k <= 10; k++) { const y = -GRIP_HALF + k * 0.02, sw = Math.sin(k / 10 * Math.PI); gp.push([gr * (0.9 + 0.14 * sw), y]); }
  const grip = plathe(THREE, gp, REG[greg], TINT[gtint], grough, used, 18);
  if (greg === 'scales') { const uv = grip.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i) * 1.6); }
  metal.push(grip);
  // ---- guard ----
  const gz = 0.012; // half thickness of guard in z
  let guardEnds = [[0.1, 0]], gemCentreZ = gz + 0.004;
  switch (H.guard) {
    case 'wood': M(pextrude(THREE, symShape(THREE, [[0, .014], [.075, .014], [.085, .01], [.088, 0], [.085, -.01], [.075, -.014], [0, -.014]]), 0.03, 0.004, MR, MT, mr, used));
      metal[metal.length - 1].translate(0, Y_GUARD, 0); guardEnds = [[0.085, 0]]; break;
    case 'bar': {
      const g = M(pextrude(THREE, (() => {
        const sh = new THREE.Shape(); const R = [[0, .017], [.02, .017], [.04, .011], [.082, .011], [.088, .013]], L = [[.088, -.013], [.082, -.011], [.04, -.011], [.02, -.017], [0, -.017]];
        sh.moveTo(0, .017); for (const [x, y] of R) sh.lineTo(x, y); sh.absarc(.098, 0, .0135, Math.PI * 0.72, -Math.PI * 0.72, true);
        for (const [x, y] of L) sh.lineTo(x, y); for (const [x, y] of L.slice().reverse()) sh.lineTo(-x, y);
        sh.absarc(-.098, 0, .0135, -Math.PI * 0.28, Math.PI * 0.28, true); for (const [x, y] of R.slice().reverse()) sh.lineTo(-x, y); return sh;
      })(), 0.022, 0.003, MR, MT, mr, used)); g.translate(0, Y_GUARD, 0); guardEnds = [[0.098, 0]];
      // rivets on the centre block
      for (const z of [1, -1]) { const r = psphere(THREE, 0.004, REG.smooth, TINT.darkIron, 1.4, used, 8, 5); xf(THREE, r, [0, Y_GUARD, z * 0.0135]); M(r); }
      break;
    }
    case 'curved': {
      const sh = symShape(THREE, [[0, .02], [.018, .017], [.045, .012], [.075, .016], [.095, .028], [.104, .04], [.112, .036], [.106, .024], [.088, .008], [.06, -.002], [.03, -.008], [.012, -.016], [0, -.018]]);
      M(pextrude(THREE, sh, 0.02, 0.003, MR, MT, mr, used)).translate(0, Y_GUARD, 0);
      // ecusson (langet) shield on both faces
      const ec = symShape(THREE, [[0, .03], [.012, .024], [.016, .008], [.012, -.008], [0, -.016]]);
      M(pextrude(THREE, ec, 0.03, 0.002, REG.damask, TINT.steel, 0.8, used)).translate(0, Y_GUARD + 0.005, 0);
      guardEnds = [[0.108, 0.034]]; gemCentreZ = 0.017; break;
    }
    case 'ornate': {
      const ec = symShape(THREE, [[0, .038], [.01, .034], [.02, .018], [.024, 0], [.018, -.012], [0, -.02]]);
      M(pextrude(THREE, ec, 0.026, 0.003, MR, MT, mr, used)).translate(0, Y_GUARD, 0);
      for (const sx of [1, -1]) {
        const pts = [[.02, 0, 0], [.05, -.014, 0], [.08, -.01, 0], [.1, .008, 0], [.098, .026, 0], [.086, .03, 0], [.08, .02, 0]].map(([x, y, z]) => [x * sx, y + Y_GUARD, z]);
        M(ptube(THREE, pts, 0.008, 0.0045, REG.filigree, TINT.gold, 0.9, used, 28, 8));
        const b = psphere(THREE, 0.0075, REG.smooth, TINT.gold, 1, used, 10, 6); xf(THREE, b, [0.079 * sx, Y_GUARD + 0.019, 0]); M(b);
        // back-swept lower quillon
        M(ptube(THREE, [[.018 * sx, Y_GUARD - .01, 0], [.035 * sx, Y_GUARD - .03, 0], [.03 * sx, Y_GUARD - .05, 0]], 0.005, 0.0035, REG.smooth, TINT.gold, 1, used, 10, 6));
      }
      guardEnds = [[0.098, 0.016]]; gemCentreZ = 0.016; break;
    }
    case 'wings': {
      const sh = symShape(THREE, [[0, .022], [.02, .026], [.045, .044], [.07, .068], [.088, .09], [.086, .066], [.1, .062], [.088, .04], [.102, .032], [.078, .014], [.05, -.004], [.025, -.016], [0, -.02]]);
      M(pextrude(THREE, sh, 0.016, 0.003, MR, MT, mr, used)).translate(0, Y_GUARD, 0);
      const inner = symShape(THREE, [[0, .016], [.022, .02], [.045, .036], [.06, .05], [.05, .03], [.03, .01], [.012, -.01], [0, -.012]]);
      M(pextrude(THREE, inner, 0.024, 0.002, REG.smooth, TINT.gold, 1, used)).translate(0, Y_GUARD, 0);
      guardEnds = [[0.084, 0.07]]; gemCentreZ = 0.015; break;
    }
    case 'crescent': {
      const sh = new THREE.Shape(); sh.absarc(0, -0.015, 0.11, Math.PI * 0.15, Math.PI * 0.85, false); sh.absarc(0, -0.04, 0.115, Math.PI * 0.82, Math.PI * 0.18, true);
      M(pextrude(THREE, sh, 0.016, 0.003, MR, MT, mr, used, 24)).translate(0, Y_GUARD, 0);
      M(xf(THREE, plathe(THREE, [[0, -.013], [.022, -.013], [.026, -.009], [.026, .009], [.022, .013], [0, .013]], REG.filigree, TINT.gold, 1, used, 24), [0, Y_GUARD + 0.008, 0], [Math.PI / 2, 0, 0]));
      for (const sx of [1, -1]) { const c = pcone(THREE, 0.006, 0.03, 6, REG.smooth, TINT.gold, 1, used); xf(THREE, c, [sx * 0.04, Y_GUARD - 0.012, 0], [0, 0, sx * 2.4]); M(c); }
      guardEnds = [[0.093, 0.048]]; gemCentreZ = 0.016; break;
    }
    case 'ice': {
      const sh = symShape(THREE, [[0, .022], [.022, .02], [.03, .004], [.024, -.014], [0, -.02]]);
      M(pextrude(THREE, sh, 0.026, 0.003, MR, MT, mr, used)).translate(0, Y_GUARD, 0);
      const ice = [[0.2, 0.1, 0.012], [0.65, 0.065, 0.01], [-0.3, 0.05, 0.008], [1.05, 0.05, 0.008]];
      for (const sx of [1, -1]) for (const [ang, len, r] of ice) {
        const c = pcone(THREE, r, len, 5, REG.smooth, TINT.frost, 0.5, used);
        c.translate(0, len / 2, 0); xf(THREE, c, [sx * 0.022, Y_GUARD, 0], [0, 0, -sx * (Math.PI / 2 - ang)]); M(c);
      }
      guardEnds = [[0.11, 0.02]]; gemCentreZ = 0.016; break;
    }
    case 'dragon': {
      const sh = symShape(THREE, [[0, .026], [.028, .03], [.05, .05], [.068, .078], [.074, .094], [.084, .07], [.096, .062], [.092, .042], [.114, .032], [.1, .014], [.078, .014], [.064, -.004], [.044, .002], [.026, -.014], [0, -.022]]);
      M(pextrude(THREE, sh, 0.014, 0.003, MR, MT, mr, used)).translate(0, Y_GUARD, 0);
      // wing ribs (gold) and horns (ivory)
      for (const sx of [1, -1]) {
        for (const [ex, ey] of [[0.074, 0.094], [0.096, 0.062], [0.114, 0.032]]) for (const zz of [0.0085, -0.0085]) M(ptube(THREE, [[0.02 * sx, Y_GUARD + 0.012, zz], [ex * 0.6 * sx, Y_GUARD + ey * 0.62, zz], [ex * 0.97 * sx, Y_GUARD + ey * 0.97, zz]], 0.0032, 0.0015, REG.smooth, TINT.gold, 1, used, 10, 5));
        M(ptube(THREE, [[0.014 * sx, Y_GUARD - 0.014, 0.004], [0.032 * sx, Y_GUARD - 0.03, 0.006], [0.034 * sx, Y_GUARD - 0.055, 0.004]], 0.0065, 0.001, REG.wood, TINT.ivory, 0.6, used, 12, 6));
      }
      guardEnds = [[0.074, 0.094]]; gemCentreZ = 0.012; break;
    }
    case 'star': {
      const sh = new THREE.Shape(); for (let k = 0; k <= 16; k++) { const a = k / 16 * Math.PI * 2 + Math.PI / 2, r = k % 2 ? 0.015 : 0.034; k ? sh.lineTo(Math.cos(a) * r, Math.sin(a) * r) : sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      M(pextrude(THREE, sh, 0.02, 0.003, MR, MT, mr, used)).translate(0, Y_GUARD, 0);
      for (const sx of [1, -1]) M(ptube(THREE, [[0.025 * sx, Y_GUARD, 0], [0.06 * sx, Y_GUARD + 0.004, 0], [0.095 * sx, Y_GUARD + 0.03, 0], [0.105 * sx, Y_GUARD + 0.065, 0]], 0.007, 0.0015, REG.smooth, TINT.gold, 1, used, 20, 7));
      guardEnds = [[0.06, 0.004]]; gemCentreZ = 0.015; break;
    }
  }
  // collar where the blade enters the guard
  const cw = BLADES[s.style].w * 1.08;
  M(xf(THREE, pbox(THREE, cw * 2, 0.018, 0.016, MR === REG.wood ? REG.wood : REG.smooth, H.guard === 'wood' ? TINT.woodDark : TINT[H.bands], 1, used), [0, Y_GUARD + 0.012, 0]));
  // ---- pommel ----
  const PY = -GRIP_HALF; let pGem = null; // [y, zFront, r]
  switch (H.pommel) {
    case 'ball': M(xf(THREE, psphere(THREE, 0.024, MR, MT, mr, used, 14, 10), [0, PY - 0.016, 0])); pGem = [PY - 0.016, 0.022, 0.007]; break;
    case 'wheel': M(xf(THREE, plathe(THREE, [[0, -.011], [.02, -.011], [.029, -.007], [.031, 0], [.029, .007], [.02, .011], [0, .011]], MR, MT, mr, used, 22), [0, PY - 0.024, 0], [Math.PI / 2, 0, 0]));
      M(xf(THREE, plathe(THREE, [[0.012, 0.006], [0.014, 0], [0.011, -0.008], [0, -0.01]], REG.smooth, TINT.darkIron, 1.2, used, 10), [0, PY - 0.054, 0])); pGem = [PY - 0.024, 0.0115, 0.008]; break;
    case 'stopper': M(plathe(THREE, [[.012, .004], [.018, 0], [.026, -.014], [.028, -.024], [.022, -.032], [.012, -.038], [.016, -.044], [.011, -.05], [0, -.052]].map(([r, y]) => [r, y + PY]), MR, MT, mr, used, 22));
      pGem = [PY - 0.024, 0.026, 0.0065]; break;
    case 'pear': M(plathe(THREE, [[.014, .004], [.022, -.004], [.03, -.022], [.028, -.036], [.016, -.046], [.008, -.05], [.012, -.054], [.006, -.06], [0, -.062]].map(([r, y]) => [r, y + PY]), MR, MT, mr, used, 24));
      M(xf(THREE, ptorus(THREE, 0.029, 0.0028, REG.smooth, TINT.gold, 1, used, 6, 28), [0, PY - 0.02, 0], [Math.PI / 2, 0, 0])); pGem = [PY - 0.028, 0.029, 0.008]; break;
    case 'tear': M(plathe(THREE, [[.013, .004], [.02, -.006], [.026, -.024], [.022, -.04], [.012, -.052], [0, -.06]].map(([r, y]) => [r, y + PY]), MR, MT, mr, used, 24));
      pGem = [PY - 0.026, 0.024, 0.009]; break;
    case 'facet': { const g = lathe(THREE, [[.012, .004], [.03, -.014], [.031, -.03], [.016, -.05], [0, -.058]].map(([r, y]) => new THREE.Vector2(r, y + PY)).map(v => [v.x, v.y]), 8).toNonIndexed(); g.computeVertexNormals();
      M(paint(THREE, g, REG.smooth, TINT.gold, 1, 2, 1, used)); pGem = [PY - 0.022, 0.029, 0.009]; break; }
    case 'icicle': M(plathe(THREE, [[.012, .004], [.022, -.004], [.024, -.012], [.016, -.018], [0, -.02]].map(([r, y]) => [r, y + PY]), MR, MT, mr, used, 18));
      for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2, len = k % 2 ? 0.035 : 0.05; const c = pcone(THREE, 0.007, len, 5, REG.smooth, TINT.frost, 0.5, used); c.translate(0, -len / 2, 0); xf(THREE, c, [Math.cos(a) * 0.01, PY - 0.016, Math.sin(a) * 0.01], [Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35]); M(c); }
      pGem = null; gem(0.011, [0, PY - 0.03, 0], [Math.PI, 0, 0], 0.03); break;
    case 'claw': M(plathe(THREE, [[.014, .004], [.022, -.004], [.02, -.016], [.012, -.02], [0, -.02]].map(([r, y]) => [r, y + PY]), MR, MT, mr, used, 18));
      for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + Math.PI / 4, cx = Math.cos(a), cz = Math.sin(a);
        M(ptube(THREE, [[cx * .016, PY - .014, cz * .016], [cx * .022, PY - .03, cz * .022], [cx * .012, PY - .05, cz * .012]], 0.0042, 0.0012, REG.wood, TINT.ivory, 0.6, used, 10, 5)); }
      gem(0.016, [0, PY - 0.034, 0], [0, 0, 0], 0.024); break;
    case 'star': { const sh = new THREE.Shape(); for (let k = 0; k <= 16; k++) { const a = k / 16 * Math.PI * 2 + Math.PI / 2, r = k % 2 ? 0.011 : 0.026; k ? sh.lineTo(Math.cos(a) * r, Math.sin(a) * r) : sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      M(pextrude(THREE, sh, 0.016, 0.003, MR, MT, mr, used)).translate(0, PY - 0.026, 0); pGem = [PY - 0.026, 0.011, 0.008]; break; }
  }
  // ---- built-in centre gem ----
  if (H.gemCentre) gemFace(H.gemCentre, 0, Y_GUARD + (H.guard === 'crescent' ? 0.008 : 0.002), gemCentreZ);
  // ---- upgrade details ----
  const bandT = TINT[H.bands];
  if (level >= 1) {
    for (const y of [-GRIP_HALF + 0.004, GRIP_HALF - 0.004]) M(xf(THREE, ptorus(THREE, gr * 1.0 + 0.0015, 0.0035, REG.smooth, bandT, 1, used, 6, 22), [0, y, 0], [Math.PI / 2, 0, 0]));
    if (pGem) gemFace(pGem[2] * (level >= 3 ? 1.3 : 1), 0, pGem[0], pGem[1]);
  }
  if (level >= 2) {
    for (const y of [-0.045, 0, 0.045]) M(xf(THREE, ptorus(THREE, gr * 1.03, 0.0018, REG.smooth, bandT, 1, used, 5, 20), [0, y, 0], [Math.PI / 2, 0, 0]));
    for (const [ex, ey] of guardEnds) for (const sx of [1, -1]) gemFace(0.006, ex * sx * 0.92, Y_GUARD + ey * 0.92, gz + 0.001);
  }
  return { metal, acc };
}
function runeDecal(THREE, idx, y0, L) {
  const s = SWORDS[idx], B = BLADES[s.style], t0 = 0.06, t1 = B.section === 'fuller' ? Math.min(0.55, B.fEnd - 0.06) : 0.5, rows = 24;
  const pos = [], uv = [], ix = [], row = idx % 4, v0 = 0.5 + row * 0.125 + 0.01, v1 = v0 + 0.105;
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++) {
      const t = lerp(t0, t1, j / rows), W = bladeW(B, t), hw = B.grooves && B.grooves.length > 1 ? 0.2 : 0.36;
      let zmax = 0; for (let k = -6; k <= 6; k++) zmax = Math.max(zmax, bladeH(B, hw * k / 6, t));
      const X = bladeX(B, t);
      for (const e of [-1, 1]) { pos.push(X + e * hw * W, y0 + t * L, side * (zmax + 0.00035)); uv.push(j / rows, e < 0 ? v0 : v1); }
    }
    for (let j = 0; j < rows; j++) { const a = base + j * 2, b = a + 1, c = a + 2, d = a + 3; if (side > 0) ix.push(a, b, c, b, d, c); else ix.push(a, c, b, b, c, d); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ix); g.computeVertexNormals(); return g;
}
// -> { group, bladeBase, bladeTip, glowMat|null }
export function buildSword(THREE, index, level, envMap) {
  const idx = clamp(index | 0, 0, SWORDS.length - 1), lv = clamp(level | 0, 0, MAX_UPGRADE), s = SWORDS[idx];
  const env = envMap === undefined || envMap === null ? fallbackEnv(THREE) : envMap;
  const L = s.len + 0.1, group = new THREE.Group(); group.name = 'sword-' + s.style;
  const used = new Set();
  // blade
  ensureBlade(THREE, idx);
  const blade = new THREE.Mesh(bladeGeo(THREE, idx, Y_BLADE, L), bladeMat(THREE, idx, env)); blade.castShadow = true; blade.name = 'blade'; group.add(blade);
  // hilt (one mesh, shared atlas material)
  const { metal, acc } = buildHilt(THREE, idx, lv, used);
  ensureRegions(THREE, used);
  const hilt = new THREE.Mesh(mergeGeos(THREE, metal, ATLAS_ATTRS), gearMat(THREE, env)); hilt.castShadow = true; hilt.name = 'hilt'; group.add(hilt);
  // gems + runes (one mesh)
  if (lv >= 3) acc.push(runeDecal(THREE, idx, Y_BLADE, L));
  if (acc.length) { const m = new THREE.Mesh(mergeGeos(THREE, acc, PLAIN_ATTRS), accentMat(THREE, idx, env)); m.name = 'gems'; group.add(m); }
  // glow aura (glowing swords always, every sword at level 3)
  let glowMat = null;
  if (s.glow >= 0.4 || lv >= 3) {
    const op = s.glow >= 1 ? 0.42 : s.glow >= 0.4 ? 0.3 : 0.24;
    glowMat = new THREE.MeshBasicMaterial({ color: s.aura, map: auraTex(THREE), transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    glowMat.userData.baseOpacity = op;
    const w = BLADES[s.style].w * 4.2, a = new THREE.PlaneGeometry(w, L * 1.06), b = new THREE.PlaneGeometry(w * 0.45, L * 1.06); b.rotateY(Math.PI / 2);
    const g = mergeGeos(THREE, [a, b], PLAIN_ATTRS); g.translate(0, Y_BLADE + L * 0.5, 0);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    const aura = new THREE.Mesh(g, glowMat); aura.name = 'aura'; aura.renderOrder = 2; aura.castShadow = false; group.add(aura);
  }
  return { group, bladeBase: Y_BLADE + 0.02, bladeTip: Y_BLADE + L, glowMat };
}

// =====================================================================
//  ARMOUR
// =====================================================================
// per tier look: [main region, main tint, rough, trim region, trim tint, under region, under tint]
const LOOK = [
  null,
  { main: ['stitched', 'leather', 1], trim: ['leather', 'darkLeather', 1], under: ['quilted', 'cloth', 1], metal: ['smooth', 'bronze', 1.6] },
  { main: ['chain', 'chain', 1], trim: ['stitched', 'darkLeather', 1], under: ['quilted', 'cloth', 1], metal: ['hammered', 'iron', 1.2] },
  { main: ['plate', 'iron', 1.15], trim: ['hammered', 'darkIron', 1.1], under: ['chain', 'chain', 1], metal: ['hammered', 'iron', 1.1] },
  { main: ['brushed', 'steel', 0.75], trim: ['filigree', 'gold', 0.9], under: ['chain', 'chain', 1], metal: ['damask', 'steel', 0.8] },
  { main: ['filigree', 'gold', 0.85], trim: ['smooth', 'gold', 1], under: ['chain', 'gold', 1], metal: ['smooth', 'white', 0.9] },
];
const lk = (tier, k) => { const v = LOOK[tier][k]; return [REG[v[0]], TINT[v[1]], v[2]]; };

function helmetGeos(THREE, tier, used) {
  const G = [], [mr, mt, mro] = lk(tier, 'main'), [tr, tt, tro] = lk(tier, 'trim'), [ur, ut, uro] = lk(tier, 'under');
  const add = g => { G.push(g); return g; };
  if (tier === 1) {   // leather cap with stitched panels, brim and ear flaps
    add(psphere(THREE, 0.128, mr, mt, mro, used, 24, 10, 0, Math.PI * 0.52));
    add(xf(THREE, ptorus(THREE, 0.124, 0.009, tr, tt, tro, used, 6, 32), [0, -0.006, 0], [Math.PI / 2, 0, 0]));
    for (const sx of [1, -1]) add(xf(THREE, psphere(THREE, 0.05, mr, mt, mro, used, 10, 6, 0, Math.PI * 0.5), [sx * 0.112, -0.04, -0.005], [0, 0, sx * Math.PI / 2], [1, 0.35, 1.1]));
    add(xf(THREE, psphere(THREE, 0.014, tr, tt, tro, used, 8, 6), [0, 0.128, 0]));
  } else if (tier === 2) {   // chainmail coif with face opening + leather headband
    add(psphere(THREE, 0.132, mr, mt, mro, used, 28, 10, 0, Math.PI * 0.5));
    add(psphere(THREE, 0.134, mr, mt, mro, used, 26, 8, Math.PI * 0.5, Math.PI * 0.42, Math.PI * 0.5 + 0.9, Math.PI * 2 - 1.8)); // lower curtain, open at the face (+z)
    add(xf(THREE, plathe(THREE, [[0.14, -0.04], [0.17, -0.14], [0.2, -0.2]], mr, mt, mro, used, 28), [0, -0.02, 0]));     // shoulder cape
    add(xf(THREE, ptorus(THREE, 0.134, 0.01, tr, tt, tro, used, 6, 32), [0, 0.02, 0], [Math.PI / 2, 0, 0]));
  } else if (tier === 3) {   // iron nasal helm (pointed), riveted brow band, nasal, chain aventail
    add(plathe(THREE, [[0, 0.17], [0.03, 0.155], [0.075, 0.12], [0.11, 0.07], [0.13, 0.02], [0.136, -0.02]], REG.hammered, mt, mro, used, 28));
    add(plathe(THREE, [[0.139, -0.03], [0.141, 0.0], [0.139, 0.03]], mr, mt, mro, used, 30));
    add(xf(THREE, pbox(THREE, 0.022, 0.1, 0.012, tr, tt, tro, used), [0, -0.04, 0.137]));
    add(psphere(THREE, 0.138, ur, ut, uro, used, 26, 6, Math.PI * 0.52, Math.PI * 0.35, Math.PI * 0.5 + 0.75, Math.PI * 2 - 1.5));
    add(xf(THREE, plathe(THREE, [[0.135, -0.08], [0.17, -0.17], [0.2, -0.21]], ur, ut, uro, used, 26, Math.PI * 0.5 + 0.75, Math.PI * 2 - 1.5), [0, 0, 0]));
    for (let k = 0; k < 4; k++) add(xf(THREE, ptube(THREE, [[0, 0.168, 0], [0.04 * Math.cos(k * Math.PI / 2), 0.15, 0.04 * Math.sin(k * Math.PI / 2)], [0.1 * Math.cos(k * Math.PI / 2), 0.09, 0.1 * Math.sin(k * Math.PI / 2)], [0.135 * Math.cos(k * Math.PI / 2), 0.0, 0.135 * Math.sin(k * Math.PI / 2)]], 0.006, 0.006, tr, tt, tro, used, 12, 5)));
  } else {   // tier 4 steel great helm / tier 5 golden legend helm
    const prof = [[0, 0.155], [0.06, 0.152], [0.11, 0.135], [0.138, 0.1], [0.145, 0.04], [0.146, -0.06], [0.14, -0.13], [0.128, -0.16]];
    add(plathe(THREE, prof, mr, mt, mro, used, 32));
    add(plathe(THREE, [[0, 0.16], [0, 0.15]], mr, mt, mro, used, 4));
    // eye slit + breathing holes (dark), brow reinforcement, centre ridge
    add(xf(THREE, plathe(THREE, [[0.1467, -0.0065], [0.1475, 0], [0.1467, 0.0065]], REG.dark, '#ffffff', 1, used, 20, Math.PI / 2 - 0.62, 1.24), [0, 0.025, 0]));
    add(xf(THREE, plathe(THREE, [[0.147, 0.04], [0.153, 0.045], [0.153, 0.055], [0.147, 0.06]], tr, tt, tro, used, 32), [0, 0, 0]));
    add(xf(THREE, plathe(THREE, [[0.147, -0.035], [0.152, -0.03], [0.152, -0.022], [0.147, -0.016]], tr, tt, tro, used, 32), [0, 0, 0]));
    add(xf(THREE, pbox(THREE, 0.012, 0.25, 0.01, tr, tt, tro, used), [0, -0.01, 0.145]));
    for (let k = 0; k < 6; k++) { const a = Math.PI / 2 - 0.35 - (k % 3) * 0.1, yy = -0.07 - Math.floor(k / 3) * 0.022; const g = pcyl(THREE, 0.0045, 0.0045, 0.012, 8, REG.dark, '#ffffff', 1, used); xf(THREE, g, [Math.cos(a) * 0.142, yy, Math.sin(a) * 0.142], [Math.PI / 2, 0, -Math.PI / 2 + a]); add(g); }
    if (tier === 5) {   // crown + wings
      add(plathe(THREE, [[0.15, 0.06], [0.156, 0.07], [0.156, 0.1], [0.15, 0.105]], REG.smooth, TINT.gold, 1, used, 32));
      for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2, c = pcone(THREE, 0.014, 0.05, 4, REG.smooth, TINT.gold, 1, used); xf(THREE, c, [Math.cos(a) * 0.148, 0.13, Math.sin(a) * 0.148], [Math.sin(a) * -0.25, 0, Math.cos(a) * 0.25]); add(c); }
      for (const sx of [1, -1]) {
        const w = symShape(THREE, [[0, 0.03], [0.04, 0.07], [0.08, 0.13], [0.07, 0.09], [0.1, 0.1], [0.08, 0.06], [0.1, 0.05], [0.06, 0.02], [0.03, -0.01], [0, -0.01]]).getPoints();
        const sh = new THREE.Shape(w.filter(p => p.x >= -1e-6));
        const g = pextrude(THREE, sh, 0.008, 0.002, REG.filigree, TINT.white, 0.8, used);
        xf(THREE, g, [sx * 0.145, 0.03, -0.02], [0, sx > 0 ? Math.PI / 2 + 0.3 : -Math.PI / 2 - 0.3, 0], [1, 1, 1]); add(g);
      }
    } else {
      add(xf(THREE, pbox(THREE, 0.008, 0.05, 0.2, REG.dark, TINT.red, 1, used), [0, 0.17, -0.01]));   // plume ridge
    }
  }
  return G;
}
// knight chest (1.3 m knight, origin at chest centre, faces +z)
const TORSO = [[0.1, 0.215], [0.135, 0.205], [0.172, 0.17], [0.182, 0.11], [0.178, 0.03], [0.162, -0.08], [0.152, -0.18], [0.155, -0.22]];
function chestGeos(THREE, tier, used) {
  const G = [], [mr, mt, mro] = lk(tier, 'main'), [tr, tt, tro] = lk(tier, 'trim'), [ur, ut, uro] = lk(tier, 'under'), [xr, xt, xro] = lk(tier, 'metal');
  const add = g => { G.push(g); return g; }, SZ = 0.74;
  const torso = (pts, reg, tint, ro, sc = 1) => add(xf(THREE, plathe(THREE, pts.map(([r, y]) => [r * sc, y]), reg, tint, ro, used, 28), [0, 0, 0], [0, 0, 0], [1, 1, SZ]));
  torso(TORSO, mr, mt, mro);
  // belt + buckle
  add(xf(THREE, plathe(THREE, [[0.158, -0.225], [0.163, -0.218], [0.163, -0.19], [0.158, -0.184]], REG.stitched, TINT.darkLeather, 1, used, 28), [0, 0, 0], [0, 0, 0], [1, 1, SZ * 1.02]));
  add(xf(THREE, pbox(THREE, 0.04, 0.035, 0.01, REG.smooth, tier === 5 ? TINT.gold : TINT.bronze, 1, used), [0, -0.205, 0.163 * SZ + 0.004]));
  if (tier === 1) {
    for (const sx of [1, -1]) add(xf(THREE, psphere(THREE, 0.07, mr, mt, mro, used, 14, 6, 0, Math.PI * 0.5), [sx * 0.175, 0.17, 0], [0, 0, -sx * 0.45], [1, 0.75, 1]));
    add(xf(THREE, plathe(THREE, [[0.1, 0.22], [0.112, 0.235], [0.105, 0.25]], tr, tt, tro, used, 24), [0, 0, 0], [0, 0, 0], [1, 1, SZ]));
    // laces on the front
    for (let k = 0; k < 4; k++) add(xf(THREE, pbox(THREE, 0.05, 0.006, 0.006, REG.leather, TINT.darkLeather, 1, used), [0, 0.12 - k * 0.05, 0.181 * SZ + 0.002], [0, 0, (k % 2 ? 1 : -1) * 0.5]));
    return G;
  }
  // skirt
  if (tier === 2 || tier === 3 || tier === 4) add(xf(THREE, plathe(THREE, [[0.157, -0.2], [0.17, -0.27], [0.19, -0.35]], tier === 2 ? mr : ur, tier === 2 ? mt : ut, 1, used, 28), [0, 0, 0], [0, 0, 0], [1, 1, SZ * 1.05]));
  if (tier === 2) {
    for (const sx of [1, -1]) add(xf(THREE, plathe(THREE, [[0.06, 0.04], [0.065, -0.02], [0.07, -0.1]], mr, mt, mro, used, 16), [sx * 0.19, 0.14, 0], [0, 0, sx * 0.35]));
    add(xf(THREE, plathe(THREE, [[0.098, 0.21], [0.11, 0.235], [0.1, 0.255]], tr, tt, tro, used, 24), [0, 0, 0], [0, 0, 0], [1, 1, SZ]));
    return G;
  }
  // plate tiers 3..5: breast ridge, gorget, layered pauldrons, tassets (5)
  add(xf(THREE, pbox(THREE, 0.012, 0.3, 0.012, tr, tt, tro, used), [0, 0.03, 0.183 * SZ - 0.002], [-0.08, 0, 0]));
  add(xf(THREE, plathe(THREE, [[0.165, -0.165], [0.168, -0.16], [0.168, -0.15], [0.165, -0.145]], tr, tt, tro, used, 28), [0, 0, 0], [0, 0, 0], [1, 1, SZ * 1.01]));
  add(plathe(THREE, [[0.12, 0.2], [0.11, 0.24], [0.095, 0.27], [0.09, 0.28]], xr, xt, xro, used, 24));   // gorget
  add(plathe(THREE, [[0.123, 0.205], [0.124, 0.212], [0.12, 0.218]], tr, tt, tro, used, 24));
  for (const sx of [1, -1]) {
    const P = [sx * 0.19, 0.17, 0], rz = -sx * 0.55, n = tier === 3 ? 2 : 3;
    add(xf(THREE, psphere(THREE, 0.082, mr, mt, mro, used, 18, 8, 0, Math.PI * 0.5), P, [0, 0, rz], [1, 0.8, 1.05]));
    add(xf(THREE, ptorus(THREE, 0.082, 0.005, tr, tt, tro, used, 5, 24), P, [Math.PI / 2, 0, rz], [1, 1.05, 1]));
    for (let k = 1; k <= n; k++) {
      const r = 0.082 + k * 0.004, g = psphere(THREE, r, mr, mt, mro, used, 18, 2, Math.PI * 0.5 - 0.05, 0.3, 0, Math.PI * 2);
      xf(THREE, g, [P[0] + sx * k * 0.012, P[1] - k * 0.03, 0], [0, 0, rz], [1, 0.8, 1.05]); add(g);
    }
    if (tier === 5) { const c = pcone(THREE, 0.012, 0.05, 6, REG.smooth, TINT.gold, 1, used); xf(THREE, c, [sx * 0.22, 0.24, 0], [0, 0, -sx * 0.5]); add(c); }
  }
  if (tier === 5) {
    const sh = new THREE.Shape(); for (let k = 0; k <= 16; k++) { const a = k / 16 * Math.PI * 2 + Math.PI / 2, r = k % 2 ? 0.02 : 0.05; k ? sh.lineTo(Math.cos(a) * r, Math.sin(a) * r) : sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    add(xf(THREE, pextrude(THREE, sh, 0.006, 0.002, REG.smooth, TINT.white, 0.9, used), [0, 0.07, 0.182 * SZ + 0.004], [-0.1, 0, 0]));
    for (let k = 0; k < 6; k++) { const a = Math.PI / 2 + (k - 2.5) * 0.36; const g = pbox(THREE, 0.07, 0.1, 0.008, REG.filigree, TINT.gold, 0.85, used); xf(THREE, g, [Math.cos(a) * 0.168, -0.27, Math.sin(a) * 0.168 * SZ], [0.12, -a + Math.PI / 2, 0]); add(g); }
  }
  return G;
}
// legs: origin at the hips (1.3 m knight), legs reach y = -0.62, feet point +z
function legGeos(THREE, tier, used) {
  const G = [], [mr, mt, mro] = lk(tier, 'main'), [tr, tt, tro] = lk(tier, 'trim'), [ur, ut, uro] = lk(tier, 'under'), [xr, xt, xro] = lk(tier, 'metal');
  const add = g => { G.push(g); return g; };
  const LEG = [[0.074, 0.0], [0.08, -0.05], [0.074, -0.18], [0.062, -0.3], [0.058, -0.34], [0.06, -0.4], [0.054, -0.5], [0.045, -0.56]];
  add(xf(THREE, plathe(THREE, [[0.155, 0.04], [0.16, 0.0], [0.155, -0.05]], tier >= 3 ? ur : mr, tier >= 3 ? ut : mt, 1, used, 28), [0, 0, 0], [0, 0, 0], [1, 1, 0.72])); // seat / hips
  for (const sx of [1, -1]) {
    const X = sx * 0.085, P = (g, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) => add(xf(THREE, g, [X + p[0], p[1], p[2]], r, s));
    const legReg = tier >= 3 ? REG.quilted : mr, legTint = tier >= 3 ? TINT.clothDark : mt;
    P(plathe(THREE, LEG, legReg, legTint, 1, used, 18));
    // boots / sabatons
    const bootReg = tier >= 3 ? mr : REG.leather, bootTint = tier >= 3 ? mt : TINT.darkLeather;
    P(plathe(THREE, [[0.058, -0.44], [0.062, -0.5], [0.06, -0.58], [0.062, -0.62], [0, -0.62]], bootReg, bootTint, tier >= 3 ? mro : 1, used, 18));
    P(xf(THREE, psphere(THREE, 0.05, bootReg, bootTint, tier >= 3 ? mro : 1, used, 14, 8, 0, Math.PI * 0.5), [0, 0, 0], [0, 0, 0], [0.9, 0.7, 1.7]), [0, -0.62, 0.05]);
    if (tier >= 3) for (let k = 0; k < 3; k++) P(xf(THREE, psphere(THREE, 0.052 + k * 0.002, tr, tt, tro, used, 14, 2, Math.PI * 0.18 + k * 0.12, 0.1, -Math.PI * 0.5, Math.PI), [0, 0, 0], [0, 0, 0], [0.95, 0.75, 1.75]), [0, -0.62, 0.05]);
    // knee
    if (tier === 1) P(xf(THREE, psphere(THREE, 0.045, REG.leather, TINT.darkLeather, 1, used, 12, 6, 0, Math.PI * 0.5), [0, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 0.5]), [0, -0.32, 0.05]);
    if (tier === 2) { P(xf(THREE, psphere(THREE, 0.046, REG.hammered, TINT.iron, 1.1, used, 12, 6, 0, Math.PI * 0.5), [0, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 0.55]), [0, -0.32, 0.05]); }
    if (tier >= 3) {
      // cuisse (front of thigh), greave (shin tube), poleyn (knee cop + fan)
      P(plathe(THREE, [[0.086, -0.02], [0.088, -0.1], [0.08, -0.2], [0.07, -0.28]], mr, mt, mro, used, 18, -Math.PI * 0.15, Math.PI * 1.3));
      P(plathe(THREE, [[0.066, -0.36], [0.07, -0.4], [0.064, -0.48], [0.06, -0.52], [0.063, -0.545]], mr, mt, mro, used, 18));
      P(xf(THREE, psphere(THREE, 0.05, mr, mt, mro, used, 14, 8, 0, Math.PI * 0.5), [0, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 0.65]), [0, -0.32, 0.045]);
      P(xf(THREE, psphere(THREE, 0.008, tr, tt, tro, used, 8, 5), [0, 0, 0]), [0, -0.32, 0.08]);
      for (const fx of [1, -1]) P(xf(THREE, pcyl(THREE, 0.03, 0.03, 0.006, 14, tr, tt, tro, used), [0, 0, 0], [0, 0, Math.PI / 2]), [fx * 0.06, -0.32, 0.01]);
      P(plathe(THREE, [[0.072, -0.395], [0.074, -0.4], [0.072, -0.405]], tr, tt, tro, used, 18));
      // tassets
      const tas = pbox(THREE, 0.1, 0.11, 0.008, mr, mt, mro, used); xf(THREE, tas, [X * 0.95, -0.055, 0.115], [0.18, 0, 0]); add(tas);
      add(xf(THREE, ptorus(THREE, 0.004, 0.004, tr, tt, tro, used, 4, 6), [X * 0.95 - 0.035, 0.0, 0.124]));
    }
    if (tier === 2) P(plathe(THREE, [[0.064, -0.43], [0.066, -0.44], [0.064, -0.45]], REG.stitched, TINT.darkLeather, 1, used, 18));
  }
  return G;
}
export function buildArmorAvatar(THREE, armorTiers, envMap) {
  const T = tiersOf(armorTiers), env = envMap === undefined || envMap === null ? fallbackEnv(THREE) : envMap, mat = gearMat(THREE, env);
  const out = { helmet: new THREE.Group(), chest: new THREE.Group(), legs: new THREE.Group() };
  const fns = { helmet: helmetGeos, chest: chestGeos, legs: legGeos };
  for (const p of PARTS) {
    const t = clamp(T[p], 0, ARMOR[p].length - 1); out[p].name = p + '-' + t; if (!t) continue;
    const used = new Set(), geos = fns[p](THREE, t, used); ensureRegions(THREE, used);
    const m = new THREE.Mesh(mergeGeos(THREE, geos, ATLAS_ATTRS), mat); m.castShadow = true; m.name = p; out[p].add(m);
  }
  return out;
}
// first-person gauntlet + bracer. Grip-space layout like the core: palm down, fingers toward -z,
// forearm toward +z, thumb on the inside. Right hand built, left = mirrored (scale.x = -1).
function gauntletGeos(THREE, tier, used) {
  const G = [], add = g => { G.push(g); return g; };
  const glove = tier >= 3 ? [REG.leather, TINT.blackLeather, 1] : tier === 0 ? [REG.leather, TINT.leather, 1] : [REG.leather, TINT.darkLeather, 1];
  const [mr, mt, mro] = tier ? lk(tier, 'main') : [REG.quilted, TINT.cloth, 1], [tr, tt, tro] = tier ? lk(tier, 'trim') : [REG.leather, TINT.darkLeather, 1];
  // fist core + curled fingers + thumb (glove)
  add(xf(THREE, psphere(THREE, 1, glove[0], glove[1], glove[2], used, 16, 10), [0, -0.002, -0.012], [0, 0, 0], [0.046, 0.032, 0.058]));
  for (let k = 0; k < 4; k++) {
    const x = -0.03 + k * 0.02, len = k === 0 || k === 3 ? 0.9 : 1;
    add(ptube(THREE, [[x, 0.012, -0.03], [x, 0.014, -0.058 * len], [x, -0.002, -0.074 * len], [x, -0.022, -0.066 * len], [x, -0.026, -0.045]], 0.0105, 0.0095, glove[0], glove[1], glove[2], used, 14, 7));
  }
  add(ptube(THREE, [[-0.04, -0.005, 0.01], [-0.05, 0.002, -0.02], [-0.04, 0.012, -0.048], [-0.026, 0.02, -0.062]], 0.0125, 0.0105, glove[0], glove[1], glove[2], used, 10, 7));
  // wrist / sleeve / bracer along +z
  const zl = (pts, reg, tint, ro, seg = 20) => add(xf(THREE, plathe(THREE, pts, reg, tint, ro, used, seg), [0, -0.004, 0], [Math.PI / 2, 0, 0], [1, 1, 0.82]));
  if (tier === 0) { zl([[0.04, 0.03], [0.045, 0.08], [0.05, 0.2], [0.052, 0.26]], mr, mt, mro); zl([[0.047, 0.04], [0.05, 0.05], [0.047, 0.06]], tr, tt, tro); return G; }
  if (tier === 1) {
    zl([[0.042, 0.03], [0.047, 0.06], [0.05, 0.2], [0.052, 0.24]], mr, mt, mro);
    for (const z of [0.09, 0.17]) { zl([[0.0505, z - 0.008], [0.053, z], [0.0505, z + 0.008]], tr, tt, tro); add(xf(THREE, pbox(THREE, 0.016, 0.006, 0.018, REG.smooth, TINT.bronze, 1.4, used), [0.045, 0.01, z])); }
    add(xf(THREE, psphere(THREE, 1, mr, mt, mro, used, 12, 6, 0, Math.PI * 0.5), [0, 0.016, -0.01], [0, 0, 0], [0.044, 0.016, 0.045]));
    return G;
  }
  if (tier === 2) {
    add(xf(THREE, psphere(THREE, 1, mr, mt, mro, used, 14, 8, 0, Math.PI * 0.5), [0, 0.012, -0.018], [0, 0, 0], [0.05, 0.028, 0.06]));
    zl([[0.044, 0.02], [0.049, 0.06], [0.051, 0.2], [0.053, 0.25]], mr, mt, mro);
    zl([[0.05, 0.04], [0.054, 0.05], [0.054, 0.075], [0.05, 0.085]], tr, tt, tro);
    return G;
  }
  // plate gauntlet: metacarpal plate, knuckle ridge, finger lames, thumb plate, flared cuff, vambrace
  add(xf(THREE, psphere(THREE, 1, mr, mt, mro, used, 18, 8, 0, Math.PI * 0.5), [0, 0.01, -0.005], [0, 0, 0], [0.052, 0.03, 0.05]));
  add(xf(THREE, pcyl(THREE, 0.009, 0.009, 0.098, 10, tr, tt, tro, used), [0, 0.022, -0.045], [0, 0, Math.PI / 2]));
  for (let k = 0; k < 4; k++) {
    const a0 = 0.2 + k * 0.42, a1 = a0 + 0.5, r = 0.034 + k * 0.0012, cy = -0.004, cz = -0.046, seg = 6, pos = [], uv = [], ix = [];
    for (let i = 0; i <= seg; i++) for (let j = 0; j <= 1; j++) { const a = lerp(a0, a1, i / seg); pos.push(j ? 0.05 : -0.05, cy + Math.cos(a) * r, cz - Math.sin(a) * r); uv.push(j, i / seg * 0.6); }
    for (let i = 0; i < seg; i++) { const a = i * 2; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
    add(paint(THREE, g, mr, mt, mro, 0.6, 0.6, used));
  }
  add(ptube(THREE, [[-0.044, 0.0, 0.008], [-0.054, 0.008, -0.02], [-0.044, 0.018, -0.046]], 0.014, 0.012, mr, mt, mro, used, 8, 8));
  zl([[0.045, 0.015], [0.05, 0.04], [0.06, 0.075], [0.066, 0.095], [0.063, 0.1]], mr, mt, mro, 24);
  zl([[0.064, 0.094], [0.068, 0.098], [0.064, 0.103]], tr, tt, tro, 24);
  zl([[0.047, 0.09], [0.05, 0.14], [0.052, 0.2], [0.05, 0.25], [0.046, 0.26]], mr, mt, mro, 22);
  zl([[0.0505, 0.165], [0.054, 0.17], [0.0505, 0.175]], tr, tt, tro, 22);
  for (const z of [0.12, 0.22]) for (const sx of [1, -1]) add(xf(THREE, psphere(THREE, 0.0045, REG.smooth, tier === 5 ? TINT.gold : TINT.steel, 1, used, 8, 5), [sx * 0.05, 0.0, z]));
  if (tier === 5) for (let k = 0; k < 4; k++) add(xf(THREE, pcone(THREE, 0.005, 0.016, 5, REG.smooth, TINT.gold, 1, used), [-0.03 + k * 0.02, 0.034, -0.045], [0, 0, 0]));
  return G;
}
export function buildArmorFP(THREE, armorTiers, envMap) {
  const T = tiersOf(armorTiers), env = envMap === undefined || envMap === null ? fallbackEnv(THREE) : envMap, mat = gearMat(THREE, env);
  const used = new Set(), geo = mergeGeos(THREE, gauntletGeos(THREE, clamp(T.chest, 0, 5), used), ATLAS_ATTRS); ensureRegions(THREE, used);
  const right = new THREE.Group(), left = new THREE.Group();
  const r = new THREE.Mesh(geo, mat); r.name = 'gauntletR'; right.add(r);
  const l = new THREE.Mesh(geo, mat); l.name = 'gauntletL'; l.scale.x = -1; left.add(l);
  right.name = 'armorFP-right'; left.name = 'armorFP-left';
  return { left, right };
}
