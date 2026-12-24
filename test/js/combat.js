// SwordSlash 27 RPG — melee combat (Helper 2): held weapon with weight, two-handed grip, swing-speed damage,
// swept blade hits on enemies (+ duel opponents), blade-vs-blade clash/block, sparks, swing trail.
import { makeSolid } from './solid.js';
import * as K from './kills.js';   // [kills] a finishing move for every weapon type
let game, THREE, D, solid;   // [solid] the weapon stops and slides on what it touches
const freeQ = { q: null, tip: null, prev: null, v: null };   // where the weapon would be with nothing in the way (swing speed)
const C = {};                 // public API (game.combat)
let holder, weapon = null, weaponKey = '', def = null, item = null, typeInfo = null;
let mainHand = 'right', offHand = 'left';
const st = { twoHanded: false, gripped: false, limp: false, speed: 0, rawSpeed: 0, factor: 0, real: 0 };
let _a, _b, _c, _d, _e, _f, _q, _q2, _q3, _m, GRIP_Q, BLADE_DIR, UP_PERP;
let base, tip, prevBase, prevTip, guardBase, prevGuardBase, tipLocal, prevTipLocal, secondWorld, clashPt, prevQuat, cA, cB, cC, cD;
let hasPrev = false, frameSkip = 0;
const hitCd = new Map(), clashCd = new Map();
// sparks
const SPARK_N = 320; let sparkSz, sparkPts, sparkGeo, sparkCol, sparks = [], sparkHead = 0;
// trail
const TRAIL_N = 24; let trail, trailPos, trailCol, trailBuf = [], trailHead = 0, trailColor;

export function init(g) {
  game = g; THREE = g.THREE; D = g.data;
  const V = () => new THREE.Vector3();
  _a = V(); _b = V(); _c = V(); _d = V(); _e = V(); _f = V(); cA = V(); cB = V(); cC = V(); cD = V();
  base = V(); tip = V(); guardBase = V(); prevGuardBase = V(); prevBase = V(); prevTip = V(); tipLocal = V(); prevTipLocal = V(); secondWorld = V(); clashPt = V();
  _q = new THREE.Quaternion(); _q2 = new THREE.Quaternion(); _q3 = new THREE.Quaternion(); prevQuat = new THREE.Quaternion(); _m = new THREE.Matrix4();
  // grip space: blade direction ~20° up from -Z. Weapon local +Y -> BLADE_DIR, weapon local +X -> UP_PERP (edge up/down), +Z -> -grip X.
  BLADE_DIR = new THREE.Vector3(0, 0.34, -0.94).normalize();
  UP_PERP = new THREE.Vector3(1, 0, 0).cross(BLADE_DIR).normalize();
  GRIP_Q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(UP_PERP, BLADE_DIR, new THREE.Vector3().crossVectors(UP_PERP, BLADE_DIR)));
  holder = new THREE.Group(); holder.name = 'heldWeapon'; game.scene.add(holder);
  makeSparks(); makeTrail(); finInit(); C.kills = K.init(g);   // [u6]
  gripRef = V(); steer = new THREE.Quaternion(); sagV = V(); solid = makeSolid(g, segSegDist); freeQ.q = new THREE.Quaternion(); freeQ.tip = V(); freeQ.prev = V(); freeQ.v = V();
  defineApi(C, {
    get weapon() { return weapon; }, get def() { return def; }, get item() { return item; }, get holder() { return holder; },
    get mainHand() { return mainHand; }, get offHand() { return offHand; },
    get twoHanded() { return st.twoHanded; }, get gripped() { return st.gripped; }, get limp() { return st.limp; },
    get speed() { return st.speed; }, get factor() { return st.factor; },
    base, tip, prevBase, prevTip, guardBase, get solid() { return solid; }, get pushed() { return !!solid && holder.visible && solid.push > 0.004; },
    baseDamage, swingFactor, sparks: burst, motes, guards, bladeNear, rebuild: () => { weaponKey = ''; }, update, segSegDist,
    hitEnemy, flashBlade,
    // [u6] final-hit finisher: active while the blade is guided through a defeated target; timeScale = local slow-motion factor
    get trailMaterial() { return trail?.material; },   // [play]
    get finisher() { return F; }, get finisherActive() { return !!F?.active; }, get timeScale() { return (hitStop > 0 ? 0.06 : F ? F.ts : 1) * (game.slowmo ?? 1); }   /* [play] slowmo: training yard slider */,   // [final] + hit-stop on heavy hits (enemies/sparks only, never the view)
    celebrate,
    finisherVictim, startFinisher,
  });
  game.on('areaChanged', () => { hasPrev = false; solid.reset(); hitCd.clear(); clashCd.clear(); resetTrail(); finAbort(true); });   // [u6]
  game.on('levelUp', () => celebrate(_a.set(game.input.head.pos.x, game.world?.groundAt?.(game.input.head.pos.x, game.input.head.pos.z) ?? 0, game.input.head.pos.z), 'level'));   // [final]
  game.on('enemyKilled', (d) => { if (d?.isBoss && d.pos) { celebrate(d.pos, 'boss'); } });   // [final]
  game.on('playerDied', () => finAbort(false));   // [u6]
  game.on('equip', () => { weaponKey = ''; });
  return C;
}

/* ---------------- geometry ---------------- */
function segSegDist(p1, q1, p2, q2, outA, outB) {
  const d1 = _e.subVectors(q1, p1), d2 = _f.subVectors(q2, p2), r = _d.subVectors(p1, p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r); let s, t;
  const cl = THREE.MathUtils.clamp;
  if (a < 1e-9 && e < 1e-9) { s = t = 0; }
  else if (a < 1e-9) { s = 0; t = cl(f / e, 0, 1); }
  else { const c = d1.dot(r); if (e < 1e-9) { t = 0; s = cl(-c / a, 0, 1); } else { const b = d1.dot(d2), den = a * e - b * b; s = den !== 0 ? cl((b * f - c * e) / den, 0, 1) : 0; t = (b * s + f) / e; if (t < 0) { t = 0; s = cl(-c / a, 0, 1); } else if (t > 1) { t = 1; s = cl((b - c) / a, 0, 1); } } }
  outA.copy(p1).addScaledVector(d1, s); outB.copy(p2).addScaledVector(d2, t); return outA.distanceTo(outB);
}

/* ---------------- weapon build ---------------- */
function fallbackWeapon(d) {
  const T = d ? D.WEAPON_TYPES[d.type] : null; const len = d?.look?.length || T?.reach || 0.85;
  const g = new THREE.Group();
  const look = d?.look || {};
  const metal = new THREE.MeshStandardMaterial({ color: look.blade || 0xc8ccd2, metalness: 0.85, roughness: 0.3 });
  const wood = new THREE.MeshStandardMaterial({ color: look.hilt || 0x5a3a22, roughness: 0.8 });
  const two = T?.hands === 2, handle = two ? (d.type === 'spear' ? 0.9 : 0.34) : 0.16;
  const h = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, handle, 8), wood); h.position.y = two && d.type === 'spear' ? handle / 2 - 0.45 : handle / 2 - 0.08 - (two ? 0.18 : 0); g.add(h);
  const gd = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.035), metal); gd.position.y = 0.09; if (d?.type !== 'spear') g.add(gd);
  const bl = new THREE.Mesh(new THREE.BoxGeometry(d?.type === 'axe' ? 0.03 : 0.05, len, 0.008), metal); bl.position.y = 0.1 + len / 2; g.add(bl);
  if (d?.type === 'axe') { const hd = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.01), metal); hd.position.set(-0.07, 0.1 + len - 0.1, 0); g.add(hd); }
  const second = two ? new THREE.Vector3(0, d.type === 'spear' ? -0.35 : -0.2, 0) : null;
  return { group: g, gripOffset: new THREE.Vector3(), secondGrip: second, base: new THREE.Vector3(0, 0.12, 0), tip: new THREE.Vector3(0, 0.1 + len, 0), length: len,
    dispose() { g.traverse((o) => { o.geometry?.dispose?.(); }); metal.dispose(); wood.dispose(); } };
}
function rebuildIfNeeded() {
  const s = game.state; const pref = s?.settings?.dominant === 'left' ? 'left' : 'right';
  const uid = s?.equipped?.weapon; const loan = game.player?.loan?.weapon;   // [play] borrowed weapon (versus, trials, training yard)
  const it = loan || (uid ? s.inventory?.find((i) => i.uid === uid) : null);
  const d = it ? D.ITEMS[it.id] : null;
  const key = (d ? d.id + ':' + (it.upg || 0) : 'none') + ':' + pref + (loan ? ':l' + (loan.scale || 1) : '') + (game.blood?.on ? ':b' : '');   // [blood] re-dress the blade when the setting changes
  if (key === weaponKey) return;
  weaponKey = key; mainHand = pref; offHand = pref === 'right' ? 'left' : 'right';
  if (weapon) { try { game.blood?.undressWeapon?.(weapon); } catch (e) { /* ignore */ } holder.remove(weapon.group); try { weapon.dispose?.(); } catch (e) { /* ignore */ } weapon = null; }   // [blood] undress
  item = it; def = d; typeInfo = d ? D.WEAPON_TYPES[d.type] : null;
  if (!d) return;
  let w = null;
  try { w = game.models?.buildWeapon ? game.models.buildWeapon(d, { upg: it.upg || 0 }) : null; } catch (e) { console.warn('[combat] buildWeapon failed', e); }
  if (!w || !w.group) w = fallbackWeapon(d);
  if (loan?.scale && loan.scale !== 1) scaleWeapon(w, loan.scale);   // [play]
  if (!w.base) w.base = new THREE.Vector3(0, 0.12, 0);
  if (!w.tip) w.tip = new THREE.Vector3(0, 0.12 + (w.length || typeInfo?.reach || 0.85), 0);
  if (typeInfo?.hands === 2 && !w.secondGrip) w.secondGrip = new THREE.Vector3(0, d.type === 'spear' ? -0.35 : -0.2, 0);
  weapon = w;
  if (w.gripOffset) w.group.position.copy(w.gripOffset).negate();
  holder.add(w.group);
  w.group.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  st.twoHanded = typeInfo?.hands === 2; st.gripped = false; hasPrev = false; sagV.set(0, 0, 0); relT = 9;
  setTrailTint(d.rarity);   // [u3]
  try { game.blood?.dressWeapon?.(w); } catch (e) { console.warn('[combat] blood dress', e); }   // [blood] wet-blade tint (cloned metal materials, compiled at equip time)
}

/** [play] training yard: a giant or a toy-sized weapon (the sizes used for hits and contact are baked in, the groups stay unscaled) */
function scaleWeapon(w, k) {
  if (!w.base) w.base = new THREE.Vector3(0, 0.12, 0); if (!w.tip) w.tip = new THREE.Vector3(0, 0.12 + (w.length || 0.85), 0);
  const inner = new THREE.Group(); inner.scale.setScalar(k); for (const c of [...w.group.children]) inner.add(c); w.group.add(inner);
  const done = new Set(); for (const v of [w.base, w.tip, w.hitBase, w.gripOffset, w.secondGrip, ...(w.grips || [])]) if (v?.isVector3 && !done.has(v)) { done.add(v); v.multiplyScalar(k); }
}

/* ---------------- damage ---------------- */
function baseDamage() {
  if (!def) return 3;
  if (item?.dmg) return item.dmg;   // [play] loaned gear hits equally hard at every level
  return def.dmg * D.upgradeMult(item?.upg || 0) * (game.skills?.dmgMult?.() ?? 1);
}
function swingFactor(speed = st.speed) {
  const reach = typeInfo?.reach || 0.85;
  const k = THREE.MathUtils.clamp(0.55 + 0.45 * reach / 0.85, 0.7, 1.4);   // short blades need less tip speed
  const vMin = 2.0 * k, vMax = 7.0 * k;
  if (speed < vMin) return 0;
  return 0.12 + 0.88 * THREE.MathUtils.clamp((speed - vMin) / (vMax - vMin), 0, 1);
}
/** apply a hit (used by swings and by skills). opts: {mult, crit, part, pos, dir, source} */
function hitEnemy(e, amount, opts = {}) {
  if (!e || !game.enemies?.damage) return 0;
  const dealt = game.enemies.damage(e.id, amount, Object.assign({ from: 'local' }, opts)) || 0;
  if (dealt > 0) { try { game.blood?.hitEnemy?.(e, dealt, opts); } catch (err) { console.warn('[combat] blood', err); } }   // [blood] spray + wet blade (flesh targets only)
  return dealt;
}

/* ---------------- effects ---------------- */
function makeSparks() {
  sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARK_N * 3), 3).setUsage(THREE.DynamicDrawUsage));
  sparkCol = new THREE.BufferAttribute(new Float32Array(SPARK_N * 3), 3).setUsage(THREE.DynamicDrawUsage);
  sparkGeo.setAttribute('color', sparkCol); sparkSz = new THREE.BufferAttribute(new Float32Array(SPARK_N).fill(1), 1).setUsage(THREE.DynamicDrawUsage); sparkGeo.setAttribute('psz', sparkSz);   // [final] per-spark size, soft round dots
  sparkPts = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ size: 0.022, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
  sparkPts.material.onBeforeCompile = (sh) => { sh.vertexShader = 'attribute float psz;\n' + sh.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize = size * psz;'); sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n { float d2 = length(gl_PointCoord - 0.5) * 2.0; diffuseColor.rgb *= smoothstep(1.0, 0.25, d2); }'); }; sparkPts.material.customProgramCacheKey = () => 'spark2';
  sparkPts.frustumCulled = false; sparkPts.renderOrder = 5; game.scene.add(sparkPts);
  for (let i = 0; i < SPARK_N; i++) sparks.push({ p: new THREE.Vector3(0, -99, 0), v: new THREE.Vector3(), life: 0, max: 1, r: 1, g: 1, b: 1, gr: 9.8 });
}
const _col = { r: 1, g: 1, b: 1 };
function burst(at, n = 14, color = 0xffc070, speed = 3) {
  const c = new THREE.Color(color); _col.r = c.r; _col.g = c.g; _col.b = c.b;
  for (let i = 0; i < n; i++) {
    const s = sparks[sparkHead = (sparkHead + 1) % SPARK_N];
    s.p.copy(at); s.v.set(Math.random() - 0.5, Math.random() * 0.9 - 0.1, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.4 + Math.random()));
    s.gr = 9.8; s.sz = 1.25; s.life = s.max = 0.2 + Math.random() * 0.35; s.r = _col.r; s.g = _col.g; s.b = _col.b;
  }
}
/** [feel] slow lights that rise and go out: a body of light drifting away */
function motes(at, n = 2, color = 0xffe0a0) {
  const c = _tmpColor.setHex(color);
  for (let i = 0; i < n; i++) {
    const s = sparks[sparkHead = (sparkHead + 1) % SPARK_N];
    s.p.set(at.x + (Math.random() - 0.5) * 0.12, at.y + (Math.random() - 0.5) * 0.12, at.z + (Math.random() - 0.5) * 0.12); s.v.set((Math.random() - 0.5) * 0.35, 0.25 + Math.random() * 0.45, (Math.random() - 0.5) * 0.35);
    s.gr = -0.5; s.sz = 0.8 + Math.random() * 0.8; s.life = s.max = 0.7 + Math.random() * 0.7; s.r = c.r; s.g = c.g; s.b = c.b;
  }
}
// [final] ---- hit feel: light taps vs heavy blows ----
let hitStop = 0, dragT = 0, tailT = 0; const waves = [];
// [polish] two-handed steering, all in the frame of the main hand: gripRef = the line through both hands that counts as "straight",
// steer = how far the hands turn the weapon away from the main hand (filtered: relative motion only, so swings don't lag),
// sagV = angular velocity of a two-hander dropping out of one hand, relT = time since the second hand let go
let gripRef = null, steer = null, sagV = null, relT = 9;
let slackT = 0, swingT = 0;   // [grip] how long the second hand has been open
const HIT_MAT = { slagbrute: 'stone', thundergolem: 'stone', ashcrawler: 'armor', rimesentinel: 'armor', stormknight: 'armor', caeric: 'armor', isveld: 'armor', gnarlroot: 'wood', mossling: 'wood' };
/** strength 0..1.3 of a hit: swing speed x weapon weight; >= 0.72 (or a solid crit) counts as heavy */
function hitPower(f, crit) { const p = f * (0.74 + 0.2 * Math.min(3, typeInfo?.mass || 1.2)) + (crit ? 0.12 : 0); return p; }
function hitFeel(f, crit, pos, typeId, stop = true) {
  const p = hitPower(f, crit), heavy = p >= 0.72, inp = game.input, m = HIT_MAT[typeId];
  if (heavy) {
    if (stop) { hitStop = Math.min(0.055, 0.025 + 0.03 * p); dragT = 0.11; }
    tailT = 0.09; inp.haptic(mainHand, 1, 70); if (st.gripped) inp.haptic(offHand, 0.9, 70);
    game.audio?.play?.('hitHeavy', { pos, vol: Math.min(1, 0.65 + 0.35 * p) });
  } else { inp.haptic(mainHand, 0.22 + 0.45 * p, 28); if (st.gripped) inp.haptic(offHand, 0.18 + 0.4 * p, 28); game.audio?.play?.('hit', { pos, vol: 0.35 + 0.5 * p, pitch: 1.25 - 0.3 * p }); }
  if (m) game.audio?.play?.(m === 'stone' ? 'hitStone' : m === 'wood' ? 'hitWood' : 'hitArmor', { pos, vol: heavy ? 0.8 : 0.5 });
  return heavy;
}
/** celebration without text: rising spirals of light. kind 'level' (around the player) | 'boss' (from the fallen boss) */
function celebrate(pos, kind = 'level') {
  const boss = kind === 'boss', n = boss ? 7 : 4;
  if (boss && waves.some((w) => w.boss)) return;   // co-op: the kill can be announced twice
  for (let i = 0; i < n; i++) waves.push({ t: (boss ? 1.0 : 0) + i * (boss ? 0.24 : 0.16), p: pos.clone(), boss, i });   // boss: once the finishing move is over
}
const CEL = [0xffd070, 0xfff0c0, 0xffa030];
function updateWaves(dt) {
  if (hitStop > 0) hitStop -= dt; if (dragT > 0) dragT -= dt;
  if (tailT > 0) { tailT -= dt; if (tailT <= 0) { game.input.haptic(mainHand, 0.35, 60); if (st.gripped) game.input.haptic(offHand, 0.3, 60); } }
  for (let w = waves.length; w--;) {
    const W = waves[w]; W.t -= dt; if (W.t > 0) continue; waves.splice(w, 1); if (W.boss && !W.i) game.audio?.play?.('victory');
    const N = W.boss ? 42 : 24, R0 = W.boss ? 0.5 + W.i * 0.35 : 0.75;
    for (let k = 0; k < N; k++) {
      const s = sparks[sparkHead = (sparkHead + 1) % SPARK_N], a = k / N * Math.PI * 2 + W.i * 0.6; _tmpColor.setHex(CEL[(k + W.i) % 3]);
      s.p.set(W.p.x + Math.cos(a) * R0, W.p.y + 0.05 + Math.random() * 0.15, W.p.z + Math.sin(a) * R0);
      s.v.set(-Math.sin(a) * 1.1, (W.boss ? 3.2 : 1.5) + Math.random() * (W.boss ? 2.6 : 0.9), Math.cos(a) * 1.1); s.gr = W.boss ? 1.6 : 0.5; s.sz = W.boss ? 5.5 : 2.6;
      s.life = s.max = (W.boss ? 1.5 : 1.0) + Math.random() * 0.6; s.r = _tmpColor.r * 1.8; s.g = _tmpColor.g * 1.8; s.b = _tmpColor.b * 1.8;
    }
    const h = W.boss ? 0.75 - W.i * 0.08 : 0.5 - W.i * 0.08; game.input.haptic('left', h, 90); game.input.haptic('right', h, 90);
  }
}
function updateSparks(dt) {
  const a = sparkGeo.attributes.position.array, c = sparkCol.array;
  for (let i = 0; i < SPARK_N; i++) {
    const s = sparks[i];
    if (s.life > 0) { s.life -= dt; s.v.y -= s.gr * dt; s.p.addScaledVector(s.v, dt); }
    const k = s.life > 0 ? s.life / s.max : 0; sparkSz.array[i] = s.sz || 1.25;
    a[i * 3] = s.p.x; a[i * 3 + 1] = s.life > 0 ? s.p.y : -999; a[i * 3 + 2] = s.p.z;
    c[i * 3] = s.r * k; c[i * 3 + 1] = s.g * k; c[i * 3 + 2] = s.b * k;
  }
  sparkGeo.attributes.position.needsUpdate = true; sparkCol.needsUpdate = true; sparkSz.needsUpdate = true;
}
// [u3] slash trail: soft, see-through ribbon (normal blending, gradient alpha texture, low-alpha rarity tint),
// time-based fade, Catmull-Rom smoothed between frame samples. 1 draw call, preallocated buffers.
const TRAIL_SUB = 3, TRAIL_COLS = (TRAIL_N - 1) * TRAIL_SUB + 1, TRAIL_LIFE = 0.2, TRAIL_ALPHA = 0.5;
let trailUv, trailClock = 0, trailFlash = null;
function makeTrailTex() {
  // alpha profile across the blade (v: 0 = inner edge near the hilt, 1 = tip edge): soft fade-in, densest just inside
  // the tip edge, feathered outer rim; faint lengthwise streaks so it reads as air/motion, not a solid sheet.
  const W = 8, H = 128, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d'), img = c.createImageData(W, H); let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const streak = []; for (let y = 0; y < H; y++) streak.push(0.72 + 0.28 * rnd());
  for (let y = 0; y < H; y++) {
    const v = 1 - y / (H - 1);                                    // canvas top = v 1 (flipY)
    const inner = THREE.MathUtils.smoothstep(v, 0.0, 0.62), rim = 1 - THREE.MathUtils.smoothstep(v, 0.86, 1.0);
    const s = 0.5 * (streak[y] + streak[Math.max(0, y - 1)]);
    const a = Math.pow(inner, 1.6) * rim * s;
    for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(255 * a); img.data[i + 3] = 255; }
  }
  c.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.colorSpace = THREE.NoColorSpace;
  return t;
}
function makeTrail() {
  trailColor = new THREE.Color(0.66, 0.72, 0.8); trailFlash = new THREE.Color();
  const g = new THREE.BufferGeometry(), NV = TRAIL_COLS * 2;
  trailPos = new THREE.BufferAttribute(new Float32Array(NV * 3), 3).setUsage(THREE.DynamicDrawUsage);
  trailCol = new THREE.BufferAttribute(new Float32Array(NV * 4), 4).setUsage(THREE.DynamicDrawUsage);   // rgba -> vertex alpha
  trailUv = new THREE.BufferAttribute(new Float32Array(NV * 2), 2);
  for (let i = 0; i < TRAIL_COLS; i++) { const u = i / (TRAIL_COLS - 1); trailUv.setXY(i * 2, u, 0); trailUv.setXY(i * 2 + 1, u, 1); }
  g.setAttribute('position', trailPos); g.setAttribute('color', trailCol); g.setAttribute('uv', trailUv);
  const idx = [];
  for (let i = 0; i < TRAIL_COLS - 1; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, c, b, d, c); }
  g.setIndex(idx);
  trail = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, alphaMap: makeTrailTex(), transparent: true, blending: THREE.NormalBlending,
    depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: true }));
  trail.name = 'slashTrail'; trail.frustumCulled = false; trail.renderOrder = 4; trail.castShadow = false; trail.receiveShadow = false; game.scene.add(trail);
  for (let i = 0; i < TRAIL_N; i++) trailBuf.push({ b: new THREE.Vector3(), t: new THREE.Vector3(), k: 0, at: -9 });
}
/** soft, desaturated tint from the weapon's rarity (never pure white) */
function setTrailTint(rarity) {
  const steel = _f.set(0.55, 0.66, 0.82);
  if (!rarity || rarity === 'common') { trailColor.setRGB(steel.x, steel.y, steel.z); return; }
  trailColor.set(D.RARITY_COLORS?.[rarity] || '#9fb2c8');
  trailColor.r = trailColor.r * 0.6 + steel.x * 0.4; trailColor.g = trailColor.g * 0.6 + steel.y * 0.4; trailColor.b = trailColor.b * 0.6 + steel.z * 0.4;
}
let flashT = 0, flashColor = null;
function flashBlade(color, secs = 0.4) { flashColor = color; flashT = secs; }
function crPt(p0, p1, p2, p3, t, out) {   // Catmull-Rom (uniform)
  const t2 = t * t, t3 = t2 * t;
  const a = -0.5 * t3 + t2 - 0.5 * t, b = 1.5 * t3 - 2.5 * t2 + 1, c = -1.5 * t3 + 2 * t2 + 0.5 * t, d = 0.5 * t3 - 0.5 * t2;
  out.x = p0.x * a + p1.x * b + p2.x * c + p3.x * d; out.y = p0.y * a + p1.y * b + p2.y * c + p3.y * d; out.z = p0.z * a + p1.z * b + p2.z * c + p3.z * d;
  return out;
}
function resetTrail() { for (const e of trailBuf) e.k = 0; }
function updateTrail(dt) {
  trailClock += dt;
  const s = trailBuf[trailHead = (trailHead + 1) % TRAIL_N];
  s.b.lerpVectors(base, tip, 0.3); s.t.copy(tip); s.at = trailClock;
  // only real swings leave a trail: ramps in just under the damage threshold
  const reach = typeInfo?.reach || 0.85, kk = THREE.MathUtils.clamp(0.55 + 0.45 * reach / 0.85, 0.7, 1.4);
  const want = weapon && !st.limp && holder.visible ? THREE.MathUtils.smoothstep(st.speed, 2.2 * kk, 5.5 * kk) : 0;
  flashT -= dt;
  s.k = flashT > 0 && flashColor != null ? Math.max(want, 0.45) : want;
  const lk = game.looks?.trail?.() || null, own = lk ? lk.c : trailColor, tA = lk ? lk.a : TRAIL_ALPHA;   // [play] bought trail colours (looks.js)
  const col = flashT > 0 && flashColor != null ? trailFlash.set(flashColor).lerp(own, 0.35) : own;
  const P = trailPos.array, Cc = trailCol.array; let any = false;
  const smp = (i) => trailBuf[(trailHead - Math.max(0, Math.min(TRAIL_N - 1, i)) + TRAIL_N) % TRAIL_N];
  for (let i = 0; i < TRAIL_N - 1; i++) {
    const e0 = smp(i - 1), e1 = smp(i), e2 = smp(i + 1), e3 = smp(i + 2);
    for (let j = 0; j < (i === TRAIL_N - 2 ? TRAIL_SUB + 1 : TRAIL_SUB); j++) {
      const f = j / TRAIL_SUB, col_i = i * TRAIL_SUB + j;
      crPt(e0.b, e1.b, e2.b, e3.b, f, cA); crPt(e0.t, e1.t, e2.t, e3.t, f, cB);
      const age = trailClock - (e1.at + (e2.at - e1.at) * f);
      const life = Math.max(0, 1 - age / TRAIL_LIFE);
      const k = (e1.k + (e2.k - e1.k) * f) * life * life * tA;
      if (k > 0.004) any = true;
      const o = col_i * 6, q = col_i * 8;
      P[o] = cA.x; P[o + 1] = cA.y; P[o + 2] = cA.z; P[o + 3] = cB.x; P[o + 4] = cB.y; P[o + 5] = cB.z;
      Cc[q] = col.r; Cc[q + 1] = col.g; Cc[q + 2] = col.b; Cc[q + 3] = k * 0.6;
      Cc[q + 4] = col.r; Cc[q + 5] = col.g; Cc[q + 6] = col.b; Cc[q + 7] = k;
    }
  }
  trailPos.needsUpdate = true; trailCol.needsUpdate = true; trail.visible = any;
}
let _tmpColor = null;

/* ---------------- queries for enemies.js / skills.js ---------------- */
/** distance between my blade and a segment (e.g. an enemy weapon) */
function bladeNear(a, b) { if (!weapon || st.limp) return 99; return segSegDist(guardBase, tip, a, b, cC, cD); }
/** does my blade guard the line from an attacker point to my body? (used by enemies for beast attacks) */
function guards(from, to, margin = 0.14) {
  if (!weapon || st.limp || !game.player?.alive) return false;
  return segSegDist(guardBase, tip, from, to, cC, cD) < margin;
}

/* ---------------- update ---------------- */
let _qI = null, _w = null;
/** [polish] one-handed two-hander: a damped pendulum toward the hanging pose. holder.quaternion -> _q3 */
function sag(dt, target, mass) {
  if (!_w) _w = new THREE.Vector3();
  const om = 4.6 / Math.sqrt(mass / 2.4), n = Math.max(1, Math.ceil(dt / 0.012)), h = dt / n; _q3.copy(holder.quaternion);
  for (let i = 0; i < n; i++) {
    _q2.copy(_q3).invert().premultiply(target); if (_q2.w < 0) _q2.set(-_q2.x, -_q2.y, -_q2.z, -_q2.w);
    const s = Math.sqrt(_q2.x * _q2.x + _q2.y * _q2.y + _q2.z * _q2.z), a = 2 * Math.atan2(s, _q2.w), k = s > 1e-6 ? Math.min(a, 1.4) / s : 0;
    _w.set(_q2.x * k, _q2.y * k, _q2.z * k);
    sagV.addScaledVector(_w, om * om * h).multiplyScalar(Math.exp(-1.75 * om * h));
    const v = sagV.length(); if (v > 1e-5) _q3.premultiply(_q2.setFromAxisAngle(_w.copy(sagV).divideScalar(v), v * h)).normalize();
  }
}
function update(dt) {
  if (!_qI) _qI = new THREE.Quaternion();
  if (!_tmpColor) _tmpColor = new THREE.Color();
  rebuildIfNeeded();
  K.update(dt * C.timeScale); updateWaves(dt); updateSparks(dt * C.timeScale);   // [u6] sparks/embers in slow motion during a finisher
  finVictimUpdate(dt);       // [u6]
  const inp = game.input, mh = inp[mainHand], oh = inp[offHand];
  holder.visible = !!(weapon && mh.grip);
  if (!weapon || !mh.grip) { st.speed = 0; finAbort(true); updateTrail(dt); return; }   // [u6] finAbort
  const P = game.player;
  const teleported = P?.teleported; if (P) P.teleported = false;
  if (teleported) { frameSkip = 2; resetTrail(); }   // [u3]

  // ---- target pose
  prevQuat.copy(holder.quaternion);
  _q.copy(mh.quat).multiply(GRIP_Q);                                  // one-handed target
  const mass = (typeInfo?.mass || 1.2);
  let rate = 48 / mass;
  if (st.twoHanded) {
    // [grip] off hand: squeeze anywhere near the handle (where it hangs now, or where it would be if held right) and the weapon is in the
    // best two-handed grip at once: straight out of the main hand, no swinging up, whatever angle the hands were at
    holder.updateMatrixWorld(true);
    cA.copy(weapon.gripOffset || _a.set(0, 0, 0)).applyMatrix4(weapon.group.matrixWorld); secondWorld.copy(weapon.secondGrip).applyMatrix4(weapon.group.matrixWorld);
    let dOff = segSegDist(cA, secondWorld, oh.pos, oh.pos, cC, cD);
    secondWorld.copy(weapon.secondGrip).add(weapon.group.position).applyQuaternion(_q).add(mh.pos);
    const dStraight = segSegDist(mh.pos, secondWorld, oh.pos, oh.pos, cC, cD); let front = false;
    if (weapon.grips && !st.gripped) {   // [polish] a long shaft can also be taken in front of the main hand (rear hand pushes, front hand guides)
      _a.copy(weapon.grips[1]).add(weapon.group.position); _b.copy(_a).applyQuaternion(_q).add(mh.pos); _a.applyQuaternion(holder.quaternion).add(mh.pos);
      const dF = Math.min(segSegDist(cA, _a, oh.pos, oh.pos, cC, cD), segSegDist(mh.pos, _b, oh.pos, oh.pos, cC, cD)); front = dF < Math.min(dOff, dStraight) - 0.005; if (front) dOff = dF;
    }
    dOff = Math.min(dOff, dStraight);
    const dHands = oh.pos.distanceTo(mh.pos); let grab = false;
    if (!st.gripped && oh.connected && oh.squeeze > 0.35 && (dOff < 0.24 || (oh.pressed.squeeze && dOff < 0.4))) { st.gripped = grab = true; slackT = 0; if (weapon.grips) weapon.secondGrip.copy(weapon.grips[front ? 1 : 0]); inp.haptic(offHand, 0.75, 45); inp.haptic(mainHand, 0.4, 35); }
    // [grip] once held it stays held: only really opening the hand lets go. Fingers that loosen for a moment in a swing, hands drifting
    // apart, or a controller the headset can't see for a moment (behind the head, one behind the other) don't drop it
    const seen = !!(oh.grip && oh.connected), slack = !seen || oh.squeeze < 0.12;
    slackT = slack ? slackT + dt : 0; swingT = Math.max(oh.vel.length(), mh.vel.length()) > 1 ? 0.4 : swingT - dt;   // swingT: still counts as swinging at the turning point
    if (st.gripped && slackT > (!seen ? 0.7 : swingT > 0 ? 0.35 : 0.1)) {   // the full weight drops into the main hand
      st.gripped = false; slackT = 0; relT = 0; inp.haptic(offHand, 0.2, 30); inp.haptic(mainHand, 0.55, 90);
      sagV.set(0, 0, 0);
    }
    if (st.gripped) {
      const sgn = weapon.secondGrip.y >= 0 ? -1 : 1; _q2.copy(_q); _q3.copy(_q2).invert();        // _q2 = straight out of the main hand
      _a.subVectors(mh.pos, oh.pos).multiplyScalar(sgn).applyQuaternion(_q3); if (_a.lengthSq() < 1e-6) _a.set(0, 1, 0); _a.normalize();   // the hands' line as the main hand sees it (+Y = along the weapon)
      if (grab) { gripRef.copy(_a); steer.identity(); frameSkip = Math.max(frameSkip, 2); resetTrail(); }   // starts straight this very frame, whatever angle the hands were at; the jump is not a swing
      else if (_a.y > 0.36 && dHands > 0.1) {   // blends into full two-hand steering while you swing, never while the hands are still
        const v = mh.rvel.length() + oh.rvel.length(); if (v > 0.25) { _b.set(0, 1, 0); gripRef.lerp(_b, 1 - Math.exp(-(v - 0.25) * dt / 1.1)).normalize(); }
      }
      // shortest turn from "straight" to where the hands point now: no roll flips. Hands (almost) touching, crossed or folded back over
      // the main hand say nothing useful: there the main hand decides, faded in, so nothing ever snaps over
      const ang = gripRef.angleTo(_a), k = THREE.MathUtils.smoothstep(dHands, 0.06, 0.15) * (1 - THREE.MathUtils.smoothstep(ang, 1.2, 2.3));
      _q3.setFromUnitVectors(gripRef, _a); if (k < 1) _q3.slerp(_qI, 1 - k);
      if (seen) steer.slerp(_q3, 1 - Math.exp(-dt * Math.min(70, 14 + 170 * steer.angleTo(_q3))));   // hand tremor is smoothed away, real steering is not
      _q.copy(_q2).multiply(steer);
      rate = 80 / mass; st.limp = false;
    } else {
      // one hand on a two-hander: the weapon sags toward the ground and lags
      _a.copy(BLADE_DIR).applyQuaternion(mh.quat); _b.set(0, -1, 0);
      _c.copy(_a).lerp(_b, 0.72).normalize();
      _q2.setFromUnitVectors(_a, _c); _q.premultiply(_q2);
      rate = 3.5; st.limp = true; relT += dt;
    }
  } else st.limp = false;
  const lag = 1 - Math.exp(-rate * (dragT > 0 ? 0.22 : 1) * dt), fresh = !hasPrev || frameSkip > 0;
  if (fresh) { holder.quaternion.copy(_q); freeQ.q.copy(_q); solid.reset(); } else freeQ.q.slerp(_q, lag);
  if (st.limp && !fresh) { sag(dt, _q, mass); freeQ.q.copy(_q3); }   // [polish] falls like something heavy: picks up speed, then swings out
  else _q3.copy(holder.quaternion).slerp(_q, lag);   // [final] the blade bites and drags for a moment on a heavy hit
  // [solid] speed of the swing itself (hand-driven, relative to the body), then the real weapon: held back by whatever it runs into
  freeQ.prev.copy(freeQ.tip); freeQ.tip.copy(weapon.tip).add(weapon.group.position).applyQuaternion(freeQ.q).add(mh.pos); game.rig.worldToLocal(freeQ.tip);
  if (fresh || dt <= 0) freeQ.v.set(0, 0, 0); else freeQ.v.subVectors(freeQ.tip, freeQ.prev).divideScalar(dt).applyQuaternion(game.rig.quaternion);
  if (F.active || fresh || P?.alive === false) { if (!fresh) { holder.quaternion.copy(_q3); solid.reset(); } holder.position.copy(mh.pos); }
  else {
    const s = solid.solve({ dt, time: game.time, hand: mh.pos, aim: _q3, from: { pos: holder.position, quat: holder.quaternion }, base: _a.copy(weapon.base).add(weapon.group.position), tip: _b.copy(weapon.tip).add(weapon.group.position),
      gripped: st.gripped, limp: st.limp, mass, stab: def?.type !== 'axe', tipVel: freeQ.v, matOf: enemyMat, foes, rumble });
    holder.position.copy(s.pos); holder.quaternion.copy(s.quat);
  }
  if (F.active) finPose(dt, mh);   // [u6] blade guided through the target (blends from / back to the hand)
  holder.updateMatrixWorld(true);

  // ---- blade segment + speed (rig-local so walking/turning doesn't count as swinging)
  prevBase.copy(base); prevTip.copy(tip); prevGuardBase.copy(guardBase);
  base.copy(weapon.hitBase || weapon.base).applyMatrix4(weapon.group.matrixWorld);   // damaging part (spear/axe: the head)
  guardBase.copy(weapon.base).applyMatrix4(weapon.group.matrixWorld);                // whole blade/haft: blocks + clashes
  tip.copy(weapon.tip).applyMatrix4(weapon.group.matrixWorld);
  prevTipLocal.copy(tipLocal); tipLocal.copy(tip); game.rig.worldToLocal(tipLocal);
  if (!hasPrev || frameSkip > 0 || dt <= 0) { prevBase.copy(base); prevTip.copy(tip); prevGuardBase.copy(guardBase); prevTipLocal.copy(tipLocal); st.rawSpeed = 0; }
  else { st.rawSpeed = freeQ.v.length(); st.real = tipLocal.distanceTo(prevTipLocal) / dt; }   // [solid] damage counts the speed of the blow, not of the blade that just got stopped
  st.speed = st.speed * 0.35 + st.rawSpeed * 0.65;
  if (F.active || F.cool > 0) { st.rawSpeed = 0; st.speed = 0; if (!F.active) F.cool -= dt; }   // [u6] guided motion is not a swing
  st.factor = st.limp ? (relT > 0.9 && mh.rvel.length() > 1 ? 0.03 * swingFactor() : 0) : swingFactor();   // [polish] a weapon dropping out of the second hand is not a hit
  const skipHits = !hasPrev || frameSkip > 0 || F.active || F.cool > 0;   // [u6]
  hasPrev = true; if (frameSkip > 0) frameSkip--;
  if (st.speed > 4.5 && (!C._whooshT || game.time - C._whooshT > 0.35)) { C._whooshT = game.time; game.audio?.play?.('whoosh', { pos: tip, vol: Math.min(1, st.speed / 9), pitch: 0.8 + 0.3 * (1 / mass) }); }

  if (!skipHits && P?.alive !== false) {
    if (!checkClashes(dt)) checkHits();
    const sc = solid.scrape(st.real || 0); if (sc) { burst(sc.p, 3, 0xffc878, 1.8); game.input.haptic(mainHand, 0.3, 25); if (sc.sound) game.audio?.play?.('hitArmor', { pos: sc.p, vol: 0.16, pitch: 1.5 }); }
  }
  updateTrail(dt);
}

// [solid] what a creature is made of, whose bodies are solid for my blade, and the hum of leaning on something
function enemyMat(e) { const m = HIT_MAT[e.typeId]; return m || e.def?.mat || 'flesh'; }   // [play] def.mat
const _foes = [];
function foes() {
  const N = game.net, peer = game.player?.inDuel; if (!N) return null;
  if (peer) { _foes.length = 0; const t = N.duelTarget?.() || N.remoteTargets?.()?.find?.((r) => r.peerId === peer); if (t) _foes.push(t); return _foes; }
  return N.pvpTargets?.() || null;
}
function rumble(p) { game.input.haptic(mainHand, p, 55); if (st.gripped) game.input.haptic(offHand, p * 0.85, 55); }
// [solid] first contacts of this frame: sound, sparks, a jolt, and parries. Returns true if a blade or shield stopped mine this frame (no body hit then).
function checkClashes() {
  let stopped = false; const now = game.time;
  for (const ev of solid.events) {
    clashPt.copy(ev.p); const hv = Math.min(1, ev.v / 7);
    if (ev.kind === 'weapon' || ev.kind === 'player' || ev.kind === 'shield') {
      stopped = true; const id = ev.kind + ev.id; if ((clashCd.get(id) || 0) > now) continue; clashCd.set(id, now + 0.22);
      const k = Math.min(1, 0.4 + st.speed / 8);
      burst(clashPt, 18 + (k * 16 | 0), 0xffd27a, 3.5);
      game.input.haptic(mainHand, 0.6 + 0.4 * k, 70); if (st.gripped) game.input.haptic(offHand, 0.5 + 0.4 * k, 70);
      let parried = false;
      if (ev.kind === 'weapon') parried = !!game.enemies?.block?.(ev.id, { pos: clashPt, force: k });
      if (parried) { burst(clashPt, 34, 0xbfe4ff, 5.5); burst(clashPt, 12, 0xffffff, 2); game.input.haptic(mainHand, 1, 45); tailT = 0.1; flashBlade(0xcfe8ff, 0.25); }   // [final] a parry rings, flashes white-blue and kicks twice
      game.audio?.play?.(parried ? 'parry' : ev.kind === 'shield' ? 'block' : 'clang', { pos: clashPt, vol: 0.5 + 0.5 * k });
      const pl = ev.kind === 'player';
      game.emit('clash', { pos: clashPt.clone(), kind: pl ? 'player' : 'enemy', enemyId: pl ? undefined : ev.id, peerId: pl ? ev.obj.peerId : undefined, parried, force: k, shield: ev.kind === 'shield' });
      if (pl) game.net?.sendClash?.(ev.obj.peerId, clashPt);
    } else if (ev.kind === 'world' || ev.kind === 'ground') {
      if (hv < 0.12 || st.limp || (clashCd.get('w') || 0) > now) continue; clashCd.set('w', now + 0.18);
      game.input.haptic(mainHand, 0.25 + 0.7 * hv, 45); if (st.gripped) game.input.haptic(offHand, 0.2 + 0.6 * hv, 45);
      if (game.area === 'hub') game.emit('townHit', { mat: ev.mat });   // [play] a secret deed
      if (ev.mat === 'stone') { burst(clashPt, 5 + (hv * 12 | 0), 0xffc878, 2.6); game.audio?.play?.('hitStone', { pos: clashPt, vol: 0.25 + 0.6 * hv }); }
      else if (ev.mat === 'earth') game.audio?.play?.('thud', { pos: clashPt, vol: 0.12 + 0.3 * hv, pitch: 1.6 });
      else if (ev.mat === 'steel') { burst(clashPt, 6 + (hv * 10 | 0), 0xffd27a, 2.8); game.audio?.play?.('clang', { pos: clashPt, vol: 0.2 + 0.4 * hv }); }
      else game.audio?.play?.('hitWood', { pos: clashPt, vol: 0.3 + 0.6 * hv });
    } else if (ev.kind === 'pierce') { game.input.haptic(mainHand, 0.9, 80); game.audio?.play?.('thud', { pos: clashPt, vol: 0.5, pitch: 1.3 }); }
    else if (ev.kind === 'unpierce') { game.input.haptic(mainHand, 0.4, 40); game.audio?.play?.('whoosh', { pos: clashPt, vol: 0.3, pitch: 0.8 }); }
  }
  return stopped;
}

function sweepCapsules(caps, margin) {
  // returns {cap, dist} of the closest capsule hit by the swept blade, or null
  let bestCap = null, best = 1e9;
  for (const cap of caps) {
    for (let s = 0; s <= 3; s++) {
      const k = s / 3;
      cA.lerpVectors(prevBase, base, k); cB.lerpVectors(prevTip, tip, k);
      const d = segSegDist(cA, cB, cap.a, cap.b, _a, _b) - cap.r;
      if (d < best) { best = d; bestCap = cap; clashPt.copy(_a); }
    }
    // the tip's path between frames (fast thrusts)
    const d2 = segSegDist(prevTip, tip, cap.a, cap.b, _a, _b) - cap.r;
    if (d2 < best) { best = d2; bestCap = cap; clashPt.copy(_a); }
  }
  return best < margin ? { cap: bestCap, dist: best } : null;
}

function checkHits() {
  const now = game.time;
  const targets = game.enemies?.hitTargets?.() || [];
  for (const e of targets) {
    if ((hitCd.get(e.id) || 0) > now) continue;
    // cheap reject
    const dx = e.pos.x - tip.x, dz = e.pos.z - tip.z, rr = (e.radius || 0.6) + 3;
    if (dx * dx + dz * dz > rr * rr) continue;
    const caps = e.capsules?.(); if (!caps || !caps.length) continue;
    const res = sweepCapsules(caps, 0.03); if (!res) continue;
    let f = st.factor; if (solid.touchAge(e.id) > 1) { f = Math.min(f, st.limp ? 0 : swingFactor(st.real || 0)); if (f <= 0) continue; }   // [solid] leaning on it is not a hit: pull back and strike again (or draw the edge along it)
    if (f <= 0) { hitCd.set(e.id, now + 0.25); game.input.haptic(mainHand, 0.12, 20); continue; }
    const head = res.cap.part === 'head' || res.cap.part === 'weak';
    const crit = Math.random() < 0.08 || !!game.skills?.consumeCrit?.();
    const mult = (head ? 1.5 : 1) * (crit ? 1.75 : 1);
    const amount = Math.max(1, Math.round(baseDamage() * f * mult));
    _c.subVectors(tip, prevTip).normalize();
    const hp0 = e.hp;   // [u6]
    const dealt = hitEnemy(e, amount, { crit: crit || head, part: res.cap.part, pos: clashPt.clone(), dir: _c.clone(), speed: st.speed, factor: f, heavy: hitPower(f, crit || head) >= 0.72 });   // [blood] factor = hit strength
    hitCd.set(e.id, now + 0.38);
    if (dealt > 0 && dealt >= hp0 && !F.active) { hitCd.set(e.id, now + 3); startFinisher('enemy', e, caps, res.cap); }   // [u6] only the killing hit
    if (!(dealt > 0 && game.blood?.on && game.blood.kindOf?.(e))) burst(clashPt, 10 + (f * 14 | 0), head ? 0xffe28a : 0xff8a4a, 2.5);   // [blood] flesh bleeds instead of sparking (Off / stone / ice: sparks as before)
    const heavy = hitFeel(f, crit || head, clashPt, e.typeId, !F.active); if (heavy && dealt > 0) burst(clashPt, 12, 0xfff0d0, 4.2);   // [final] light tap vs heavy blow
    game.emit('meleeHit', { enemyId: e.id, damage: dealt || amount, crit: crit || head, pos: clashPt.clone(), factor: f });
  }
  // PvP: only against the accepted duel opponent
  const P = game.player; const peer = P?.inDuel;
  if (peer && game.net) {
    const t = game.net.duelTarget?.() || game.net.remoteTargets?.()?.find?.((r) => r.peerId === peer);
    const caps = t?.capsules?.() || t?.caps;
    if (caps && caps.length && (hitCd.get('p' + peer) || 0) <= now) {
      const res = sweepCapsules(caps, 0.03);
      if (res && st.factor > 0) {
        const head = res.cap.part === 'head';
        const amount = Math.max(1, Math.round(baseDamage() * st.factor * (head ? 1.5 : 1)));
        hitCd.set('p' + peer, now + 0.45);
        if (!game.blood?.hitPlayer?.(clashPt, _c.subVectors(tip, prevTip), st.factor, peer)) burst(clashPt, 14, 0xffe0a0, 2.5); hitFeel(st.factor, head, clashPt, null, false);   // [blood] [final]
        const hpP = game.net.remoteHp?.(peer);   // [u6]
        game.net.sendHit?.(peer, amount, { pos: clashPt.clone(), head });
        game.emit('pvpHit', { peerId: peer, damage: amount, pos: clashPt.clone(), head });
        if (hpP != null && hpP > 0 && amount >= hpP && !F.active) { hitCd.set('p' + peer, now + 3); startFinisher('player', t, caps, res.cap); }   // [u6]
      }
    }
  }
  // [u3] PvP Mode: open-world PvP against players in PvP zones (net.pvpTargets() already checks both zones + party; the victim re-validates)
  const pvp = !peer && st.factor > 0 && game.net?.pvpTargets?.();
  if (pvp) for (const t of pvp) {
    if ((hitCd.get('p' + t.peerId) || 0) > now) continue;
    const res = sweepCapsules(t.capsules(), 0.03); if (!res) continue;
    const head = res.cap.part === 'head';
    const amount = Math.max(1, Math.round(baseDamage() * st.factor * (head ? 1.5 : 1)));
    hitCd.set('p' + t.peerId, now + 0.45);
    if (!game.blood?.hitPlayer?.(clashPt, _c.subVectors(tip, prevTip), st.factor, t.peerId)) burst(clashPt, 14, 0xc01818, 2.5); hitFeel(st.factor, head, clashPt, null, false);   // [blood] [final]
    const hpP = game.net.remoteHp?.(t.peerId);   // [u6]
    game.net.sendPvpHit(t.peerId, amount, { head, pos: clashPt });   // [u5] contact point → victim's lag-compensated check
    game.emit('pvpHit', { peerId: t.peerId, damage: amount, pos: clashPt.clone(), head, open: true });
    if (hpP != null && hpP > 0 && amount >= hpP && !F.active) { hitCd.set('p' + t.peerId, now + 3); startFinisher('player', t, t.capsules(), res.cap); }   // [u6]
  }
}

/* ---------------- [u6] final-hit finisher ----------------
   Only when a successful hit KILLS its target (enemy, boss, remote player in PvP/duel): the held blade blends from the
   hand to a guided path (≤0.15 s), is driven through the target's midsection (body capsule centre) with heavy resistance
   (bite, grinding stick-slip, rumble ramp), held, pulled back out the same way (stuck, then released) and blends back to
   the hand. Local slow motion (timeScale) for enemies/sparks. Non-graphic: sparks, embers and dust only.
   The hand/fingers stay on the grip because body.js poses the 'hold' hand from the weapon's matrix. */
let F = null;
function finInit() {
  const V = () => new THREE.Vector3();
  F = { active: false, t: 0, sc: 1, kind: '', id: null, peer: null, tgt: null, C: V(), C0: V(), d: V(), gS: V(), gE: V(), gO: V(), G: V(), entry: V(),
    q: new THREE.Quaternion(), r: 0.3, isBoss: false, hapT: 0, fxT: 0, ev: 0, cool: 0, ts: 1, p1: V(), p2: V(), tq: new THREE.Quaternion(), tp: V(),
    times: [0.1, 0.5, 0.7, 1, 1.1], O: { q: new THREE.Quaternion() }, M0: V(), moved: V(), victimT: 0, victimD: 1, victimHapT: 0, from: V(), count: 0 };
}
function closestOnSeg(a, b, p, out) { const ab = _e.subVectors(b, a), L = ab.lengthSq(); const k = L > 1e-9 ? THREE.MathUtils.clamp(_f.subVectors(p, a).dot(ab) / L, 0, 1) : 0; return out.copy(a).addScaledVector(ab, k); }
const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const easeOut = (x) => 1 - (1 - x) * (1 - x);
const finTimes = () => F.times;
/** kind 'enemy' (obj = enemy) | 'player' (obj = net target {peerId, capsules()}); caps = the target's capsules this frame */
function startFinisher(kind, obj, caps, hitCap) {
  if (!F || F.active || !weapon || !caps?.length) return false;
  const inp = game.input, mh = inp[mainHand], head = inp.head;
  if (!mh?.pos || !head?.pos) return false;
  // midsection = biggest non-head/non-limb capsule
  let best = null, bs = -1;
  for (const c of caps) { if (c.part === 'head' || c.part === 'arm' || c.part === 'weak' || c.part === 'leg') continue; const sc = c.r * (1 + c.a.distanceTo(c.b)); if (sc > bs) { bs = sc; best = c; } }
  if (!best) best = caps[0];
  // centre: the body axis point level with my hand (its midsection for people/creatures); a giant whose torso is far above my
  // reach (tree-golem boss) gets the blade through the part I actually struck instead
  closestOnSeg(best.a, best.b, mh.pos, F.C).lerp(_a.addVectors(best.a, best.b).multiplyScalar(0.5), 0.6); F.r = Math.max(0.12, best.r);   // biased to the middle (long horizontal bodies: beasts)
  if (hitCap && hitCap !== best && Math.abs(F.C.y - mh.pos.y) > 0.75) { closestOnSeg(hitCap.a, hitCap.b, mh.pos, F.C); F.r = Math.max(0.1, hitCap.r); }
  F.C0.copy(F.C); F.M0.addVectors(best.a, best.b).multiplyScalar(0.5); F.moved.set(0, 0, 0);
  F.isBoss = kind === 'enemy' && !!obj.isBoss;
  F.sc = F.isBoss ? 1.15 : F.r > 0.6 ? 1.08 : 1;
  // my weapon-side shoulder (reach limit + where the thrust comes from)
  _b.set(1, 0, 0).applyQuaternion(head.quat); _b.y = 0; if (_b.lengthSq() < 1e-6) _b.set(1, 0, 0); _b.normalize();
  const sh = _c.copy(head.pos).addScaledVector(_b, mainHand === 'right' ? 0.18 : -0.18); sh.y -= 0.24;
  // thrust direction: from the hand's side (between shoulder and hand) through the centre, mostly level
  const d = F.d.subVectors(F.C, _d.copy(sh).lerp(mh.pos, 0.35));
  if (d.lengthSq() < 0.0025) d.set(0, 0, -1).applyQuaternion(head.quat);
  d.normalize(); d.y = Math.max(-0.6, Math.min(0.35, d.y)); d.normalize();
  // distances along the holder's +Y (blade) axis
  const gy = weapon.group.position.y, baseD = Math.max(0.04, weapon.base.y + gy);
  // s = signed distance along d from the centre (negative = toward me)
  const sHand = _a.subVectors(mh.pos, F.C).dot(d);
  let sE = -(F.r + baseD + 0.06);                       // guard stops just outside the near surface
  const w = _d.subVectors(F.C, sh), wd = w.dot(d), disc = wd * wd - w.lengthSq() + 0.68 * 0.68;
  let sHi = disc >= 0 ? -wd + Math.sqrt(disc) : sHand + 0.05;
  sHi = Math.max(sHi, sHand + 0.15);                     // the hand is already there (low/far targets): allow a short push past it (arm IK stretches a little)
  sE = Math.min(sE, sHi);
  const travel = THREE.MathUtils.clamp(0.22 + F.r * 0.35, 0.26, 0.6);
  let sS = Math.min(sE - 0.12, Math.max(sE - travel, sHand - 0.04));
  // keep the grip in front of my head (the blade never passes through me)
  const sHead = _e.subVectors(head.pos, F.C).dot(d) + 0.2;
  if (sS < sHead) sS = Math.min(sHead, sE - 0.05);
  F.gS.copy(F.C).addScaledVector(d, sS); F.gE.copy(F.C).addScaledVector(d, sE); F.gO.copy(F.C).addScaledVector(d, Math.max(sS - 0.1, sHead - 0.05));
  F.entry.copy(F.C).addScaledVector(d, -F.r);
  // orientation: blade (+Y) along d, keep the hand's roll (edge direction) projected around it
  const yx = _a.copy(d), xx = _b.copy(UP_PERP).applyQuaternion(mh.quat);
  xx.addScaledVector(yx, -xx.dot(yx)); if (xx.lengthSq() < 1e-4) xx.set(0, 1, 0).addScaledVector(yx, -yx.y); xx.normalize();
  const zz = _c.crossVectors(xx, yx);
  F.q.setFromRotationMatrix(_m.makeBasis(xx, yx, zz));
  _d.subVectors(tip, prevTip); if (_d.lengthSq() > 1e-8) _d.normalize(); else _d.set(0, 0, 0);
  F.lift = kind === 'enemy' && !F.isBoss && obj.radius < 0.75 ? 0.24 : 0;
  K.plan(F, { style: def?.type, swing: _d, blade: _e.subVectors(tip, guardBase).normalize(), len: weapon.tip.y + gy, sHead, sHi });
  F.active = true; F.t = 0; F.ev = 0; F.hapT = 0; F.fxT = 0; F.kind = kind; F.tgt = obj; F.count++;
  F.id = kind === 'enemy' ? obj.id : null; F.peer = kind === 'player' ? obj.peerId : null;
  const [, , , t4] = finTimes();
  const holdFor = F.reactAt;              // [kills] when the target falls, flies off or comes apart
  F.hex = game.looks?.killHex?.() ?? null;   // [play] bought colour of the last light
  const look = { k: F.style, n: F.n, c: F.C, s: F.sd, d, hex: F.hex };
  F.from.copy(head.pos);
  if (kind === 'enemy') { try { game.enemies?.finisher?.(obj.id, { dur: holdFor, from: head.pos, ...look }); } catch (err) { console.warn('[combat] finisher hook', err); } }
  try { game.net?.sendFinisher?.(kind === 'enemy' ? { e: obj.id, d: holdFor, look } : { v: obj.peerId, d: holdFor }); } catch (err) { /* offline */ }
  game.emit('finisher', { kind, enemyId: F.id, peerId: F.peer, dur: t4, pos: F.C.clone() });
  return true;
}
function finAbort(instant) { if (!F?.active) return; if (instant) { F.active = false; F.ts = 1; F.cool = 0.2; frameSkip = 2; return; } const [, , , t4] = finTimes(); if (F.t < t4) F.t = t4; }
const PERP1 = { x: 0, y: 0, z: 0 };
function finPose(dt, mh) {
  F.t += dt;
  const [, , , t4, t5] = finTimes(), t = F.t, d = F.d;
  // remote players keep moving: follow their body, give up if they're gone
  if (F.kind === 'player' && F.tgt?.capsules && t < t4) {
    const cs = F.tgt.capsules(); let b = null; for (const c of cs) if (c.part === 'body') { b = c; break; }
    if (b) { _a.addVectors(b.a, b.b).multiplyScalar(0.5); const mv = _b.subVectors(_a, F.M0); if (mv.length() > 0.7) F.t = t4; else { _c.subVectors(mv, F.moved); F.moved.copy(mv); F.C.add(_c); F.gS.add(_c); F.gE.add(_c); F.gO.add(_c); F.entry.add(_c); } }
  }
  if (t >= t5) { F.active = false; F.ts = 1; F.cool = 0.2; frameSkip = 2; F.tgt = null; game.emit('finisherEnd', { kind: F.kind, enemyId: F.id, peerId: F.peer }); return; }
  const O = F.O; O.g = F.G; K.pose(F, t, O);   // [kills] each weapon type moves in its own way
  const G = F.G, w = O.w, trem = O.trem, hap = O.hap; F.ts = O.ts; if (O.ev) finEvent(O.ev);
  if (trem > 0) {   // fine tremble perpendicular to the thrust (resistance)
    _a.set(-d.z, 0, d.x); if (_a.lengthSq() < 1e-6) _a.set(1, 0, 0); _a.normalize(); _b.crossVectors(d, _a);
    G.addScaledVector(_a, Math.sin(t * 83) * trem).addScaledVector(_b, Math.sin(t * 61 + 1.3) * trem);
  }
  // haptic rumble ramp (both hands when two-handed)
  F.hapT -= dt;
  if (hap > 0 && F.hapT <= 0) { F.hapT = 0.05; game.input.haptic(mainHand, Math.min(1, hap), 60); if (st.gripped) game.input.haptic(offHand, Math.min(1, hap * 0.85), 60); }
  // sparks / embers / dust at the entry point while the blade moves through
  F.fxT -= dt;
  if (hap > 0 && F.fxT <= 0) { F.fxT = 0.07; finBurst(3, 1.2); }
  // blend hand-follow (holder pose computed this frame from the hand: mh.pos / _q) ↔ guided pose
  holder.position.lerpVectors(mh.pos, G, w);
  holder.quaternion.copy(_q).slerp(O.q, w);
}
/** [kills] sound, sparks and lines at the turning points of a finishing move */
function finEvent(ev) {
  const at = F.entry, snd = (n, o) => game.audio?.play?.(n, { pos: at, ...o }), col = F.hex ?? K.colorOf(F.style), r = Math.min(1.1, F.r);
  const buzz = (k, ms) => { game.input.haptic(mainHand, k, ms); if (st.gripped) game.input.haptic(offHand, k, ms); };
  if (ev === 'bite') {
    F.ev = 1;
    if (F.style === 'katana') { snd('whoosh', { vol: 1, pitch: 1.5 }); return; }
    snd('hit', { pitch: F.style === 'axe' || F.style === 'greatsword' ? 0.45 : 0.55, vol: 1 }); if (F.style !== 'axe') snd('grind', { vol: 0.9 }); finBurst(18, 3);
  } else if (ev === 'hold') { F.ev = 2; snd('thud', { vol: 1 }); finBurst(14, 2); }
  else if (ev === 'through') { F.ev = 3; snd('thud', { vol: 1, pitch: 0.8 }); snd('whoosh', { vol: 0.9, pitch: 0.7 }); K.mark(F.C, F.v, 1.5 + r * 2, col, 0.4); burst(F.C, 26, col, 3.6); buzz(1, 120); }
  else if (ev === 'line') { F.ev = 3; snd('parry', { vol: 0.5, pitch: 1.5 }); K.mark(F.C, F.v, 1.4 + r * 2, col, 0.55); burst(F.C, 8, col, 1.6); }
  else if (ev === 'slash1' || ev === 'slash2') { const two = ev === 'slash2'; F.ev = two ? 2 : 1; if (two) _a.copy(F.v).multiplyScalar(-0.25).addScaledVector(F.v2, 0.97); else _a.copy(F.v); K.mark(at, _a, 0.9 + r, col, 0.42); snd('whoosh', { vol: 0.8, pitch: 1.5 }); snd('hit', { vol: 0.9, pitch: 1.05 }); finBurst(two ? 14 : 10, 2.6); buzz(0.9, 50); }
  else if (ev === 'jab') { F.ev = 1; snd('hit', { vol: 0.7, pitch: 1.3 }); snd('whoosh', { vol: 0.35, pitch: 1.8 }); burst(at, 6, col, 2.2); buzz(0.7, 35); game.enemies?.finisherJolt?.(F.id); }
  else if (ev === 'lunge') { F.ev = 2; snd('hit', { vol: 1, pitch: 0.8 }); snd('grind', { vol: 0.6, pitch: 1.4 }); finBurst(18, 3); buzz(1, 90); }
  else if (ev === 'throw') { F.ev = 3; snd('thud', { vol: 1, pitch: 0.9 }); snd('whoosh', { vol: 0.9, pitch: 0.8 }); burst(at, 18, col, 3.4); buzz(1, 110); }
  else if (ev === 'drop') { F.ev = 4; snd('grind', { vol: 0.8, pitch: 1.1 }); snd('whoosh', { vol: 0.6, pitch: 0.6 }); finBurst(16, 2.6); }
  else if (ev === 'out') { F.ev = 4; snd('whoosh', { vol: 0.5, pitch: F.style === 'rapier' ? 1.4 : 0.7 }); finBurst(12, 2.4); }
}
function finBurst(n, speed) {
  try { if (!F.clean && game.blood?.finBurst?.(F, n, speed)) return; } catch (err) { /* ignore */ }   // [blood] flesh target: blood at entry/exit instead of sparks
  burst(F.entry, n, 0xffc070, speed);                  // warm sparks
  burst(F.entry, Math.max(1, n >> 1), 0xff6a20, speed * 0.6);   // embers
  burst(F.entry, Math.max(1, n >> 2), 0x9a8a78, speed * 0.35);  // dust
}
/** I'm the victim of another player's finisher (net.js): rumble + sound, my view stays mine */
function finisherVictim(dur = 0.9, fromPos) { if (!F) return; F.victimT = F.victimD = Math.max(0.3, Math.min(2, dur)); F.victimHapT = 0; game.audio?.play?.('grind', { pos: game.input.head.pos, vol: 0.8 }); game.audio?.play?.('thud', { pos: game.input.head.pos, vol: 0.9 }); }
function finVictimUpdate(dt) {
  if (!F || F.victimT <= 0) return; F.victimT -= dt; F.victimHapT -= dt;
  if (F.victimHapT <= 0) { F.victimHapT = 0.06; const k = 1 - Math.max(0, F.victimT) / F.victimD; const i = 0.35 + 0.6 * Math.sin(Math.PI * Math.min(1, k)); game.input.haptic('left', i, 70); game.input.haptic('right', i, 70); }
}

// copy properties including getters (Object.assign would freeze getter values)
function defineApi(target, src) { Object.defineProperties(target, Object.getOwnPropertyDescriptors(src)); return target; }
