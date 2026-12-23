// SwordSlash 27 RPG — melee combat (Helper 2): held weapon with weight, two-handed grip, swing-speed damage,
// swept blade hits on enemies (+ duel opponents), blade-vs-blade clash/block, sparks, swing trail.
let game, THREE, D;
const C = {};                 // public API (game.combat)
let holder, weapon = null, weaponKey = '', def = null, item = null, typeInfo = null;
let mainHand = 'right', offHand = 'left';
const st = { twoHanded: false, gripped: false, limp: false, speed: 0, rawSpeed: 0, blockT: 0, factor: 0 };
let _a, _b, _c, _d, _e, _f, _q, _q2, _q3, _m, GRIP_Q, BLADE_DIR, UP_PERP;
let base, tip, prevBase, prevTip, guardBase, prevGuardBase, tipLocal, prevTipLocal, secondWorld, clashPt, blockQuat, prevQuat, cA, cB, cC, cD;
let hasPrev = false, frameSkip = 0;
const hitCd = new Map(), clashCd = new Map();
// sparks
const SPARK_N = 220; let sparkPts, sparkGeo, sparkCol, sparks = [], sparkHead = 0;
// trail
const TRAIL_N = 24; let trail, trailPos, trailCol, trailBuf = [], trailHead = 0, trailColor;

export function init(g) {
  game = g; THREE = g.THREE; D = g.data;
  const V = () => new THREE.Vector3();
  _a = V(); _b = V(); _c = V(); _d = V(); _e = V(); _f = V(); cA = V(); cB = V(); cC = V(); cD = V();
  base = V(); tip = V(); guardBase = V(); prevGuardBase = V(); prevBase = V(); prevTip = V(); tipLocal = V(); prevTipLocal = V(); secondWorld = V(); clashPt = V();
  _q = new THREE.Quaternion(); _q2 = new THREE.Quaternion(); _q3 = new THREE.Quaternion(); blockQuat = new THREE.Quaternion(); prevQuat = new THREE.Quaternion(); _m = new THREE.Matrix4();
  // grip space: blade direction ~20° up from -Z. Weapon local +Y -> BLADE_DIR, weapon local +X -> UP_PERP (edge up/down), +Z -> -grip X.
  BLADE_DIR = new THREE.Vector3(0, 0.34, -0.94).normalize();
  UP_PERP = new THREE.Vector3(1, 0, 0).cross(BLADE_DIR).normalize();
  GRIP_Q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(UP_PERP, BLADE_DIR, new THREE.Vector3().crossVectors(UP_PERP, BLADE_DIR)));
  holder = new THREE.Group(); holder.name = 'heldWeapon'; game.scene.add(holder);
  makeSparks(); makeTrail();
  defineApi(C, {
    get weapon() { return weapon; }, get def() { return def; }, get item() { return item; }, get holder() { return holder; },
    get mainHand() { return mainHand; }, get offHand() { return offHand; },
    get twoHanded() { return st.twoHanded; }, get gripped() { return st.gripped; }, get limp() { return st.limp; },
    get speed() { return st.speed; }, get factor() { return st.factor; },
    base, tip, prevBase, prevTip, guardBase,
    baseDamage, swingFactor, sparks: burst, guards, bladeNear, rebuild: () => { weaponKey = ''; }, update, segSegDist,
    hitEnemy, flashBlade,
  });
  game.on('areaChanged', () => { hasPrev = false; hitCd.clear(); clashCd.clear(); resetTrail(); });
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
  if (d?.type === 'axe') { const hd = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.01), metal); hd.position.set(0.07, 0.1 + len - 0.1, 0); g.add(hd); }
  const second = two ? new THREE.Vector3(0, d.type === 'spear' ? -0.35 : -0.2, 0) : null;
  return { group: g, gripOffset: new THREE.Vector3(), secondGrip: second, base: new THREE.Vector3(0, 0.12, 0), tip: new THREE.Vector3(0, 0.1 + len, 0), length: len,
    dispose() { g.traverse((o) => { o.geometry?.dispose?.(); }); metal.dispose(); wood.dispose(); } };
}
function rebuildIfNeeded() {
  const s = game.state; const pref = s?.settings?.dominant === 'left' ? 'left' : 'right';
  const uid = s?.equipped?.weapon; const it = uid ? s.inventory?.find((i) => i.uid === uid) : null;
  const d = it ? D.ITEMS[it.id] : null;
  const key = (d ? d.id + ':' + (it.upg || 0) : 'none') + ':' + pref;
  if (key === weaponKey) return;
  weaponKey = key; mainHand = pref; offHand = pref === 'right' ? 'left' : 'right';
  if (weapon) { holder.remove(weapon.group); try { weapon.dispose?.(); } catch (e) { /* ignore */ } weapon = null; }
  item = it; def = d; typeInfo = d ? D.WEAPON_TYPES[d.type] : null;
  if (!d) return;
  let w = null;
  try { w = game.models?.buildWeapon ? game.models.buildWeapon(d, { upg: it.upg || 0 }) : null; } catch (e) { console.warn('[combat] buildWeapon failed', e); }
  if (!w || !w.group) w = fallbackWeapon(d);
  if (!w.base) w.base = new THREE.Vector3(0, 0.12, 0);
  if (!w.tip) w.tip = new THREE.Vector3(0, 0.12 + (w.length || typeInfo?.reach || 0.85), 0);
  if (typeInfo?.hands === 2 && !w.secondGrip) w.secondGrip = new THREE.Vector3(0, d.type === 'spear' ? -0.35 : -0.2, 0);
  weapon = w;
  if (w.gripOffset) w.group.position.copy(w.gripOffset).negate();
  holder.add(w.group);
  w.group.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  st.twoHanded = typeInfo?.hands === 2; st.gripped = false; hasPrev = false;
  setTrailTint(d.rarity);   // [u3]
}

/* ---------------- damage ---------------- */
function baseDamage() {
  if (!def) return 3;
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
  return game.enemies.damage(e.id, amount, Object.assign({ from: 'local' }, opts)) || 0;
}

/* ---------------- effects ---------------- */
function makeSparks() {
  sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARK_N * 3), 3).setUsage(THREE.DynamicDrawUsage));
  sparkCol = new THREE.BufferAttribute(new Float32Array(SPARK_N * 3), 3).setUsage(THREE.DynamicDrawUsage);
  sparkGeo.setAttribute('color', sparkCol);
  sparkPts = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ size: 0.022, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
  sparkPts.frustumCulled = false; sparkPts.renderOrder = 5; game.scene.add(sparkPts);
  for (let i = 0; i < SPARK_N; i++) sparks.push({ p: new THREE.Vector3(0, -99, 0), v: new THREE.Vector3(), life: 0, max: 1, r: 1, g: 1, b: 1 });
}
const _col = { r: 1, g: 1, b: 1 };
function burst(at, n = 14, color = 0xffc070, speed = 3) {
  const c = new THREE.Color(color); _col.r = c.r; _col.g = c.g; _col.b = c.b;
  for (let i = 0; i < n; i++) {
    const s = sparks[sparkHead = (sparkHead + 1) % SPARK_N];
    s.p.copy(at); s.v.set(Math.random() - 0.5, Math.random() * 0.9 - 0.1, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.4 + Math.random()));
    s.life = s.max = 0.2 + Math.random() * 0.35; s.r = _col.r; s.g = _col.g; s.b = _col.b;
  }
}
function updateSparks(dt) {
  const a = sparkGeo.attributes.position.array, c = sparkCol.array;
  for (let i = 0; i < SPARK_N; i++) {
    const s = sparks[i];
    if (s.life > 0) { s.life -= dt; s.v.y -= 9.8 * dt; s.p.addScaledVector(s.v, dt); }
    const k = s.life > 0 ? s.life / s.max : 0;
    a[i * 3] = s.p.x; a[i * 3 + 1] = s.life > 0 ? s.p.y : -999; a[i * 3 + 2] = s.p.z;
    c[i * 3] = s.r * k; c[i * 3 + 1] = s.g * k; c[i * 3 + 2] = s.b * k;
  }
  sparkGeo.attributes.position.needsUpdate = true; sparkCol.needsUpdate = true;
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
  const col = flashT > 0 && flashColor != null ? trailFlash.set(flashColor).lerp(trailColor, 0.35) : trailColor;
  const P = trailPos.array, Cc = trailCol.array; let any = false;
  const smp = (i) => trailBuf[(trailHead - Math.max(0, Math.min(TRAIL_N - 1, i)) + TRAIL_N) % TRAIL_N];
  for (let i = 0; i < TRAIL_N - 1; i++) {
    const e0 = smp(i - 1), e1 = smp(i), e2 = smp(i + 1), e3 = smp(i + 2);
    for (let j = 0; j < (i === TRAIL_N - 2 ? TRAIL_SUB + 1 : TRAIL_SUB); j++) {
      const f = j / TRAIL_SUB, col_i = i * TRAIL_SUB + j;
      crPt(e0.b, e1.b, e2.b, e3.b, f, cA); crPt(e0.t, e1.t, e2.t, e3.t, f, cB);
      const age = trailClock - (e1.at + (e2.at - e1.at) * f);
      const life = Math.max(0, 1 - age / TRAIL_LIFE);
      const k = (e1.k + (e2.k - e1.k) * f) * life * life * TRAIL_ALPHA;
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
function update(dt) {
  if (!_tmpColor) _tmpColor = new THREE.Color();
  rebuildIfNeeded();
  updateSparks(dt);
  const inp = game.input, mh = inp[mainHand], oh = inp[offHand];
  holder.visible = !!(weapon && mh.grip);
  if (!weapon || !mh.grip) { st.speed = 0; updateTrail(dt); return; }
  const P = game.player;
  const teleported = P?.teleported; if (P) P.teleported = false;
  if (teleported) { frameSkip = 2; resetTrail(); }   // [u3]

  // ---- target pose
  prevQuat.copy(holder.quaternion);
  _q.copy(mh.quat).multiply(GRIP_Q);                                  // one-handed target
  const mass = (typeInfo?.mass || 1.2);
  let rate = 48 / mass;
  if (st.twoHanded) {
    // off hand grabs the second grip: squeeze near it
    holder.updateMatrixWorld(true);
    secondWorld.copy(weapon.secondGrip).applyMatrix4(weapon.group.matrixWorld);
    let dOff = oh.pos.distanceTo(secondWorld);
    // also accept the spot where the handle would be if held properly (the limp weapon hangs lower)
    _e.copy(weapon.secondGrip).add(weapon.group.position).applyQuaternion(_q).add(mh.pos);
    dOff = Math.min(dOff, oh.pos.distanceTo(_e));
    const dHands = oh.pos.distanceTo(mh.pos);
    if (!st.gripped && oh.connected && oh.squeeze > 0.5 && (dOff < 0.16 || (oh.pressed.squeeze && dOff < 0.22))) { st.gripped = true; inp.haptic(offHand, 0.4, 40); }
    if (st.gripped && (oh.squeeze < 0.3 || dHands > Math.abs(weapon.secondGrip.y) + 0.35 || dHands < 0.04)) { st.gripped = false; inp.haptic(offHand, 0.2, 30); }
    if (st.gripped) {
      const sgn = weapon.secondGrip.y >= 0 ? 1 : -1;
      _a.subVectors(oh.pos, mh.pos).multiplyScalar(sgn).normalize();   // weapon +Y
      _b.copy(UP_PERP).applyQuaternion(mh.quat);                       // roll from the main hand
      _b.addScaledVector(_a, -_b.dot(_a));
      if (_b.lengthSq() < 1e-6) _b.set(0, 1, 0).addScaledVector(_a, -_a.y);
      _b.normalize(); _c.crossVectors(_b, _a);
      _m.makeBasis(_b, _a, _c); _q.setFromRotationMatrix(_m);
      rate = 80 / mass; st.limp = false;
    } else {
      // one hand on a two-hander: the weapon sags toward the ground and lags
      _a.copy(BLADE_DIR).applyQuaternion(mh.quat); _b.set(0, -1, 0);
      _c.copy(_a).lerp(_b, 0.72).normalize();
      _q2.setFromUnitVectors(_a, _c); _q.premultiply(_q2);
      rate = 3.5; st.limp = true;
    }
  } else st.limp = false;
  if (!hasPrev || frameSkip > 0) holder.quaternion.copy(_q);
  else holder.quaternion.slerp(_q, 1 - Math.exp(-rate * dt));
  // blocked: hold the blade at the contact pose for a moment, then spring back
  if (st.blockT > 0) { st.blockT -= dt; holder.quaternion.slerp(blockQuat, Math.min(1, st.blockT / 0.12)); }
  holder.position.copy(mh.pos);
  holder.updateMatrixWorld(true);

  // ---- blade segment + speed (rig-local so walking/turning doesn't count as swinging)
  prevBase.copy(base); prevTip.copy(tip); prevGuardBase.copy(guardBase);
  base.copy(weapon.hitBase || weapon.base).applyMatrix4(weapon.group.matrixWorld);   // damaging part (spear/axe: the head)
  guardBase.copy(weapon.base).applyMatrix4(weapon.group.matrixWorld);                // whole blade/haft: blocks + clashes
  tip.copy(weapon.tip).applyMatrix4(weapon.group.matrixWorld);
  prevTipLocal.copy(tipLocal); tipLocal.copy(tip); game.rig.worldToLocal(tipLocal);
  if (!hasPrev || frameSkip > 0 || dt <= 0) { prevBase.copy(base); prevTip.copy(tip); prevGuardBase.copy(guardBase); prevTipLocal.copy(tipLocal); st.rawSpeed = 0; }
  else st.rawSpeed = tipLocal.distanceTo(prevTipLocal) / dt;
  st.speed = st.speed * 0.35 + st.rawSpeed * 0.65;
  st.factor = st.limp ? 0.03 * swingFactor() : swingFactor();
  const skipHits = !hasPrev || frameSkip > 0;
  hasPrev = true; if (frameSkip > 0) frameSkip--;
  if (st.speed > 4.5 && (!C._whooshT || game.time - C._whooshT > 0.35)) { C._whooshT = game.time; game.audio?.play?.('whoosh', { pos: tip, vol: Math.min(1, st.speed / 9), pitch: 0.8 + 0.3 * (1 / mass) }); }

  if (!skipHits && P?.alive !== false) {
    if (!checkClashes(dt)) checkHits();
  }
  updateTrail(dt);
}

// swept blade vs remote/enemy blades. Returns true if clashed this frame.
function checkClashes() {
  const now = game.time;
  const list = game.enemies?.blockers?.() || [];
  const remote = game.net?.remoteBlades?.() || [];
  let hit = null, hitKind = null;
  const tryBlade = (id, wb, wt, kind, obj) => {
    if ((clashCd.get(id) || 0) > now) return false;
    let best = 99;
    for (let s = 0; s <= 2; s++) {
      const k = s / 2;
      cA.lerpVectors(prevGuardBase, guardBase, k); cB.lerpVectors(prevTip, tip, k);
      const d = segSegDist(cA, cB, wb, wt, _a, _b);
      if (d < best) { best = d; clashPt.addVectors(_a, _b).multiplyScalar(0.5); }
      if (best < 0.055) break;
    }
    if (best < 0.055) { hit = obj; hitKind = kind; clashCd.set(id, now + 0.22); return true; }
    return false;
  };
  for (const e of list) if (e.weapon && tryBlade('e' + e.id, e.weapon.base, e.weapon.tip, 'enemy', e)) break;
  if (!hit) for (const r of remote) if (r && r.base && tryBlade('p' + r.peerId, r.base, r.tip, 'player', r)) break;
  if (!hit) return false;
  // stop the blade: snap back to last frame's pose and hold there briefly
  blockQuat.copy(prevQuat); holder.quaternion.copy(prevQuat); st.blockT = 0.12;
  holder.updateMatrixWorld(true);
  base.copy(weapon.hitBase || weapon.base).applyMatrix4(weapon.group.matrixWorld); guardBase.copy(weapon.base).applyMatrix4(weapon.group.matrixWorld); tip.copy(weapon.tip).applyMatrix4(weapon.group.matrixWorld);
  const k = Math.min(1, 0.4 + st.speed / 8);
  burst(clashPt, 18 + (k * 16 | 0), 0xffd27a, 3.5);
  game.input.haptic(mainHand, 0.6 + 0.4 * k, 70); if (st.gripped) game.input.haptic(offHand, 0.5 + 0.4 * k, 70);
  let parried = false;
  if (hitKind === 'enemy') parried = !!game.enemies?.block?.(hit.id, { pos: clashPt, force: k });
  game.audio?.play?.(parried ? 'parry' : 'clang', { pos: clashPt, vol: 0.5 + 0.5 * k });
  game.emit('clash', { pos: clashPt.clone(), kind: hitKind, enemyId: hitKind === 'enemy' ? hit.id : undefined, peerId: hitKind === 'player' ? hit.peerId : undefined, parried, force: k });
  if (hitKind === 'player') game.net?.sendClash?.(hit.peerId, clashPt);
  return true;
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
    const f = st.factor;
    if (f <= 0) { hitCd.set(e.id, now + 0.25); game.input.haptic(mainHand, 0.12, 20); continue; }
    const head = res.cap.part === 'head' || res.cap.part === 'weak';
    const crit = Math.random() < 0.08 || !!game.skills?.consumeCrit?.();
    const mult = (head ? 1.5 : 1) * (crit ? 1.75 : 1);
    const amount = Math.max(1, Math.round(baseDamage() * f * mult));
    _c.subVectors(tip, prevTip).normalize();
    const dealt = hitEnemy(e, amount, { crit: crit || head, part: res.cap.part, pos: clashPt.clone(), dir: _c.clone(), speed: st.speed });
    hitCd.set(e.id, now + 0.38);
    burst(clashPt, 10 + (f * 14 | 0), e.def?.blood || (head ? 0xffe28a : 0xff8a4a), 2.5);
    game.input.haptic(mainHand, 0.3 + 0.6 * f, 45); if (st.gripped) game.input.haptic(offHand, 0.25 + 0.5 * f, 45);
    game.audio?.play?.('hit', { pos: clashPt, vol: 0.4 + 0.6 * f });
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
        burst(clashPt, 14, 0xffe0a0, 2.5); game.input.haptic(mainHand, 0.6, 50);
        game.audio?.play?.('hit', { pos: clashPt });
        game.net.sendHit?.(peer, amount, { pos: clashPt.clone(), head });
        game.emit('pvpHit', { peerId: peer, damage: amount, pos: clashPt.clone(), head });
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
    burst(clashPt, 14, 0xc01818, 2.5); game.input.haptic(mainHand, 0.6, 50);
    game.audio?.play?.('hit', { pos: clashPt });
    game.net.sendPvpHit(t.peerId, amount, { head, pos: clashPt });   // [u5] contact point → victim's lag-compensated check
    game.emit('pvpHit', { peerId: t.peerId, damage: amount, pos: clashPt.clone(), head, open: true });
  }
}

// copy properties including getters (Object.assign would freeze getter values)
function defineApi(target, src) { Object.defineProperties(target, Object.getOwnPropertyDescriptors(src)); return target; }
