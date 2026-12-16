// SwordSlash 27 — js/bots.js: training bots (knights that fight back)
//
// createBots({ THREE, scene, models, combat, envMap, ground, colliders, bounds, quality }) -> bots
//   bots.spawn(n, near)       add n bots (max 4 alive at once) in a ring 5–7 m around `near`
//   bots.clear()              remove + dispose every bot;  bots.count() -> number of bots
//   bots.update(dt, player)   player = { head:{pos,quat}, blade:{base,tip,vel}|null, capsules:[{a,b,r,part}], alive }
//        -> events array (re-used every frame, copy it if you keep it):
//           { type:'hitPlayer', id, dmg, point, part }   a bot blade touched your body (bots.js plays combat.hit)
//           { type:'botBlocked', id, point, clash }      your blade stopped a bot swing (bots.js plays clash/block)
//           { type:'botParry', id, point }               a bot blocked your swing with its blade
//           { type:'botDown', id }  /  { type:'botUp', id }
//   bots.blades()             -> [{ id, base, tip, vel }] of standing bots (for combat.resolveBlade)
//   bots.playerSwordHit({ base, tip, vel }) -> null | { id, point, dmg }
//        Safe to call EVERY frame with your blade: it does the capsule test itself, needs tip speed >= 1.8 m/s,
//        one hit per bot per swing, ignores a swing that was just parried by that bot. Applies damage, flash,
//        stagger, knockdown. Does NOT play combat.hit (the caller does, with the returned point).
//   bots.notifyBlocked(id)    your blade blocked that bot's swing -> it recoils if it was mid-strike (safe to call every contact)
//   bots.list()               -> [{ id, hp, maxHp, state, pos }] (debug / HUD)
//
// Hand convention (CONTRACT): hand pose = grip space (−Z out of the fist), sword mounted with Rx(−1.22).
// All poses are animated as a "sword frame" S (sword local +Y = blade, +X = edge) in the bot's local frame
// (knight faces +Z), then handQuat = yaw · S · Rx(+1.22).

const MAX_BOTS = 4;
const BOT_HP = 60;
const BODY_R = 0.35;          // bot body radius for terrain colliders / separation
const HEAD_Y = 1.65;          // head height above the feet
const MOUNT_TILT = -1.22;     // sword mount rotation about X (contract)

export function createBots({ THREE, scene, models, combat, envMap, ground, colliders = [], bounds, quality = 'high' }) {
  const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
  const gnd = typeof ground === 'function' ? ground : () => 0;
  const B = bounds || { x0: -49, x1: 49, z0: -49, z1: 49 };
  const fx = combat || null;

  /* ---------------- shared temps (no per-frame allocation) ---------------- */
  const _v1 = V(), _v2 = V(), _v3 = V(), _v4 = V(), _v5 = V(), _c1 = V(), _c2 = V();
  const _q1 = Q(), _q2 = Q(), _m = new THREE.Matrix4();
  const _yawQ = Q(), _Y = new THREE.Vector3(0, 1, 0);
  const qGripFromSword = Q().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -MOUNT_TILT); // S -> hand: S·Rx(+1.22)
  const qCamFlip = Q().setFromAxisAngle(_Y, Math.PI);

  /* ---------------- segment math (allocation free) ---------------- */
  // squared distance between segments p1q1 and p2q2; closest points written to c1, c2
  function segSeg(p1, q1, p2, q2, c1, c2) {
    const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
    const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
    const rx = p1.x - p2.x, ry = p1.y - p2.y, rz = p1.z - p2.z;
    const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z;
    const f = d2x * rx + d2y * ry + d2z * rz;
    let s, t;
    if (a < 1e-9 && e < 1e-9) { s = t = 0; }
    else if (a < 1e-9) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
    else {
      const c = d1x * rx + d1y * ry + d1z * rz;
      if (e < 1e-9) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else {
        const b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
        s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
        t = (b * s + f) / e;
        if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
        else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
      }
    }
    c1.set(p1.x + d1x * s, p1.y + d1y * s, p1.z + d1z * s);
    c2.set(p2.x + d2x * t, p2.y + d2y * t, p2.z + d2z * t);
    return c1.distanceToSquared(c2);
  }

  /* ---------------- pose library (bot-local, knight faces +Z, right hand side = −X) ---------------- */
  // key(r, u, f, blade dir (r,u,f), edge dir (r,u,f)) — r = bot's right, u = up, f = forward
  function key(r, u, f, dr, du, df, er, eu, ef) {
    const pos = new THREE.Vector3(-r, u, f);
    const Y = new THREE.Vector3(-dr, du, df).normalize();
    const X = new THREE.Vector3(-er, eu, ef);
    X.addScaledVector(Y, -X.dot(Y)).normalize();
    const Z = new THREE.Vector3().crossVectors(X, Y);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
    return { pos, q };
  }
  const P = {
    guard:    key(0.22, 1.05, 0.38, -0.25, 0.75, 0.6, 0, 0, 1),
    guardHi:  key(0.24, 1.15, 0.36, -0.15, 0.85, 0.45, 0, 0, 1),
    rest:     key(0.32, 0.95, 0.22, 0.1, 0.35, 0.9, 0, 1, 0),
    // overhead chop
    ohWind:   key(0.16, 1.78, -0.02, 0.05, 0.35, -1, 0, 1, 0),
    ohMid:    key(0.10, 1.62, 0.42, 0, 0.9, 0.45, 0, 0, 1),
    ohEnd:    key(0.04, 0.98, 0.58, 0, -0.45, 1, 0, -1, 0.2),
    // right->left side cut (starts on the bot's right)
    rWind:    key(0.62, 1.38, -0.05, 0.85, 0.45, -0.35, 0, 0, 1),
    rMid:     key(0.25, 1.28, 0.58, -0.05, 0.12, 1, -1, 0, 0),
    rEnd:     key(-0.38, 1.12, 0.38, -0.95, -0.05, 0.25, -0.2, 0, -1),
    // left->right side cut (backhand, starts on the bot's left)
    lWind:    key(-0.32, 1.4, 0.08, -0.9, 0.42, -0.2, 0, 0, 1),
    lMid:     key(0.12, 1.25, 0.6, 0.05, 0.1, 1, 1, 0, 0),
    lEnd:     key(0.6, 1.05, 0.3, 0.95, -0.1, 0.2, 0.2, 0, -1),
    // thrust
    thWind:   key(0.32, 1.22, -0.12, -0.04, 0.06, 1, 0, 1, 0),
    thMid:    key(0.22, 1.28, 0.35, -0.05, 0.03, 1, 0, 1, 0),
    thEnd:    key(0.12, 1.3, 0.78, -0.04, 0, 1, 0, 1, 0),
    // blocks
    blkHigh:  key(0.32, 1.62, 0.36, -1, 0.12, 0.08, 0, 1, 0.3),
    blkRight: key(0.36, 1.08, 0.42, 0.08, 1, 0.12, 0, 0, 1),
    blkLeft:  key(-0.12, 1.08, 0.42, -0.1, 1, 0.12, 0, 0, 1),
    blkLow:   key(0.2, 0.9, 0.42, -0.6, -0.65, 0.3, 0, 0, 1),
    // knocked back after being blocked
    recoil:   key(0.35, 1.55, 0.05, 0.4, 0.85, -0.35, 0, 0, 1),
  };
  const ATTACKS = [
    { name: 'overhead', keys: [P.ohWind, P.ohMid, P.ohEnd], wind: 0.8, strike: 0.32, dmg: 13, lunge: 1.0 },
    { name: 'cutRight', keys: [P.rWind, P.rMid, P.rEnd], wind: 0.7, strike: 0.3, dmg: 11, lunge: 0.9 },
    { name: 'cutLeft', keys: [P.lWind, P.lMid, P.lEnd], wind: 0.7, strike: 0.3, dmg: 10, lunge: 0.9 },
    { name: 'thrust', keys: [P.thWind, P.thMid, P.thEnd], wind: 0.65, strike: 0.24, dmg: 9, lunge: 1.6 },
  ];
  const TINTS = [0xd23a3a, 0x2f7de1, 0x2fa84f, 0xe0a020];

  /* ---------------- bot objects ---------------- */
  const bots = [];
  let nextId = 1;
  const events = [], pending = [];
  const bladeList = [];
  let tokenHolder = null, tokenGap = 1.2, swingSeq = 0, pTipSlow = true, playerTipSpeed = 0;
  const playerFeet = V();
  let playerAlive = true, playerKnown = false;

  function makeBot(tint) {
    const knight = models.createKnight(THREE, { envMap, quality, tint });
    const sw = models.buildSword(THREE, { envMap, quality: quality === 'high' ? 'fast' : quality });
    const holder = new THREE.Object3D();
    holder.rotation.x = MOUNT_TILT;
    holder.add(sw.group);
    knight.swordMount.add(holder);
    scene.add(knight.group);
    const id = 'bot' + nextId++;
    const b = {
      id, knight, sword: sw, holder, swordFX: fx && fx.swordFX ? fx.swordFX(id) : null,
      pos: V(), vel: V(), yaw: 0, hp: BOT_HP, state: 'engage', t: 0, stateDur: 0,
      // animated pose (bot-local)
      hp_: V(), hq: Q(), tgtP: V(), tgtQ: Q(), poseRate: 8,
      attack: null, hitDone: false, blockedThisSwing: false, vo: 0,
      circleDir: Math.random() < 0.5 ? -1 : 1, circleT: 2 + Math.random() * 2, wantDist: 2.6,
      cooldown: 1 + Math.random() * 1.5, lastAttack: -1, lastAttackIdx: -1, sinceAttack: 0,
      blockSwing: -1, blockRoll: -1, parriedT: 0, hitCoolT: 0, hitBySwing: -1, parrySwing: -1, blockedT: 0,
      downT: 0, push: V(), bob: Math.random() * 6, stepPhase: 0,
      // world blade (exposed through blades())
      blade: { id, base: V(), tip: V(), vel: V() }, prevBase: V(), prevTip: V(), bladeInit: false,
      handPos: V(), handQuat: Q(), headPos: V(), headQuat: Q(),
      pose: { head: { pos: null, quat: null }, left: null, right: { pos: null, quat: null }, dt: 0, moving: 0 },
      fall: V(),
    };
    b.pose.head.pos = b.headPos; b.pose.head.quat = b.headQuat;
    b.pose.right.pos = b.handPos; b.pose.right.quat = b.handQuat;
    b.hp_.copy(P.guard.pos); b.hq.copy(P.guard.q); b.tgtP.copy(P.guard.pos); b.tgtQ.copy(P.guard.q);
    return b;
  }

  /* ---------------- placement helpers ---------------- */
  function blockedAt(x, z, pad) {
    if (x < B.x0 + 0.5 || x > B.x1 - 0.5 || z < B.z0 + 0.5 || z > B.z1 - 0.5) return true;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i], dx = x - c.x, dz = z - c.z, r = c.r + pad;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }
  // find a free spot at distance ~d from (cx,cz) around preferred angle a
  function findSpot(cx, cz, a, d, out) {
    for (let k = 0; k < 24; k++) {
      const aa = a + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.45, dd = d + (k > 12 ? 1.5 : 0);
      const x = cx + Math.sin(aa) * dd, z = cz + Math.cos(aa) * dd;
      if (!blockedAt(x, z, BODY_R + 0.3)) { out.set(x, gnd(x, z), z); return out; }
    }
    const x = Math.min(B.x1 - 1, Math.max(B.x0 + 1, cx + Math.sin(a) * d)), z = Math.min(B.z1 - 1, Math.max(B.z0 + 1, cz + Math.cos(a) * d));
    out.set(x, gnd(x, z), z); return out;
  }
  function collide(p) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i], dx = p.x - c.x, dz = p.z - c.z, r = c.r + BODY_R, d2 = dx * dx + dz * dz;
      if (d2 < r * r && d2 > 1e-8) { const d = Math.sqrt(d2); p.x = c.x + dx / d * r; p.z = c.z + dz / d * r; }
    }
    p.x = Math.min(B.x1, Math.max(B.x0, p.x)); p.z = Math.min(B.z1, Math.max(B.z0, p.z));
  }

  function setState(b, s, dur) { b.state = s; b.t = 0; b.stateDur = dur || 0; }
  function releaseToken(b, gap) {
    if (tokenHolder === b) { tokenHolder = null; tokenGap = gap; }
  }

  function placeBot(b, x, z, faceX, faceZ) {
    b.pos.set(x, gnd(x, z), z); b.vel.set(0, 0, 0);
    b.yaw = Math.atan2(faceX - x, faceZ - z);
    b.hp = BOT_HP; b.hp_.copy(P.guard.pos); b.hq.copy(P.guard.q);
    b.bladeInit = false; b.attack = null;
    setState(b, 'engage'); b.cooldown = 1.2 + Math.random() * 1.5;
  }

  /* ---------------- public: spawn / clear ---------------- */
  function spawn(n, near) {
    const cx = near ? near.x : 0, cz = near ? near.z : 0;
    const fx0 = playerKnown ? playerFeet.x : cx, fz0 = playerKnown ? playerFeet.z : cz;
    n = Math.max(0, Math.min(n | 0, MAX_BOTS - bots.length));
    const a0 = Math.random() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const b = makeBot(TINTS[(nextId - 1) % TINTS.length]);
      findSpot(cx, cz, a0 + (i + bots.length) * (Math.PI * 2 / MAX_BOTS), 5 + Math.random() * 2, _v1);
      placeBot(b, _v1.x, _v1.z, fx0, fz0);
      bots.push(b);
      applyPose(b, 0.016, 0);
    }
    return n;
  }
  function disposeBot(b) {
    scene.remove(b.knight.group);
    if (b.swordFX && b.swordFX.dispose) b.swordFX.dispose();
    if (b.sword.dispose) b.sword.dispose();
    if (b.knight.dispose) b.knight.dispose();
  }
  function clear() {
    for (const b of bots) disposeBot(b);
    bots.length = 0; bladeList.length = 0; tokenHolder = null;
  }

  /* ---------------- pose application ---------------- */
  function applyPose(b, dt, moving) {
    const k = 1 - Math.exp(-b.poseRate * dt);
    b.hp_.lerp(b.tgtP, k);
    b.hq.slerp(b.tgtQ, k);
    _yawQ.setFromAxisAngle(_Y, b.yaw);
    // hand world pose
    b.handPos.copy(b.hp_);
    b.handPos.y += b.vo;
    b.handPos.applyQuaternion(_yawQ).add(b.pos);
    b.handQuat.copy(_yawQ).multiply(b.hq).multiply(qGripFromSword);
    // head (camera convention: looks along −Z, so add PI to the facing yaw)
    const bob = moving > 0.2 ? Math.sin(b.stepPhase) * 0.018 : Math.sin(b.bob) * 0.006;
    let lean = 0, look = 0;
    if (b.state === 'strike') lean = 0.12; else if (b.state === 'windup') lean = -0.04;
    else if (b.state === 'stagger' || b.state === 'recoil') lean = -0.14 * (1 - b.t / Math.max(0.01, b.stateDur));
    b.headPos.set(0, HEAD_Y + bob - Math.abs(lean) * 0.3, lean).applyQuaternion(_yawQ).add(b.pos);
    if (playerKnown) {
      const dy = (playerHeadY - b.headPos.y), dh = Math.hypot(playerFeet.x - b.pos.x, playerFeet.z - b.pos.z) || 1;
      look = Math.max(-0.5, Math.min(0.5, Math.atan2(dy, dh)));
    }
    if (b.state === 'stagger') look += 0.25 * Math.sin(b.t * 18) * (1 - b.t / b.stateDur);
    _q1.setFromAxisAngle(_v5.set(1, 0, 0), look);
    b.headQuat.copy(_yawQ).multiply(qCamFlip).multiply(_q1);
    b.pose.dt = dt; b.pose.moving = moving;
    b.knight.setPose(b.pose);
    b.knight.group.updateMatrixWorld(true);
    // blade from the real mounted sword
    const m = b.sword.group.matrixWorld;
    b.prevBase.copy(b.blade.base); b.prevTip.copy(b.blade.tip);
    b.blade.base.set(0, b.sword.base, 0).applyMatrix4(m);
    b.blade.tip.set(0, b.sword.tip, 0).applyMatrix4(m);
    if (!b.bladeInit) { b.prevBase.copy(b.blade.base); b.prevTip.copy(b.blade.tip); b.bladeInit = true; }
    if (dt > 1e-5) b.blade.vel.subVectors(b.blade.tip, b.prevTip).multiplyScalar(1 / dt);
  }
  let playerHeadY = 1.6;

  // sample attack track at s in [0,1] (through keys[0..2]) into tgtP/tgtQ
  function sampleTrack(b, keys, s) {
    const e = s * s * (3 - 2 * s);
    const seg = e < 0.5 ? 0 : 1, u = seg === 0 ? e * 2 : (e - 0.5) * 2;
    b.tgtP.lerpVectors(keys[seg].pos, keys[seg + 1].pos, u);
    b.tgtQ.slerpQuaternions(keys[seg].q, keys[seg + 1].q, u);
  }

  /* ---------------- player blade helpers ---------------- */
  function playerBladeNear(b, blade, dist) {
    return segSeg(b.blade.base, b.blade.tip, blade.base, blade.tip, _c1, _c2) < dist * dist;
  }

  function startRecoil(b, point, clash) {
    if (b.state === 'recoil' || b.state === 'down') return false;
    b.blockedThisSwing = true; b.blockedT = 0.5;
    setState(b, 'recoil', 0.75);
    b.tgtP.copy(P.recoil.pos); b.tgtQ.copy(P.recoil.q); b.poseRate = 14;
    // pushed back away from the player
    _v1.set(b.pos.x - playerFeet.x, 0, b.pos.z - playerFeet.z); if (_v1.lengthSq() < 1e-6) _v1.set(0, 0, 1);
    _v1.normalize(); b.push.copy(_v1).multiplyScalar(1.6);
    releaseToken(b, 1.1 + Math.random() * 0.6);
    b.cooldown = 1.6 + Math.random();
    if (point && fx) { if (clash) { fx.clash && fx.clash(point, 0.8); } else { fx.block && fx.block(point); } }
    return true;
  }

  function damageBot(b, dmg, point, dirX, dirZ, hitFX) {
    b.hp -= dmg;
    if (b.knight.flash) b.knight.flash(0xffffff);
    if (hitFX && fx && fx.hit) fx.hit(point, 0xffffff);
    if (b.hp <= 0) {
      b.hp = 0; setState(b, 'down', 5);
      const l = Math.hypot(dirX, dirZ) || 1;
      if (b.knight.knockdown) b.knight.knockdown(dirX / l, dirZ / l);
      releaseToken(b, 1.0);
      pending.push({ type: 'botDown', id: b.id });
      return;
    }
    // stagger (interrupts any attack)
    releaseToken(b, 1.0 + Math.random() * 0.5);
    setState(b, 'stagger', 0.55);
    b.tgtP.copy(P.rest.pos); b.tgtQ.copy(P.rest.q); b.poseRate = 10;
    const l = Math.hypot(dirX, dirZ) || 1;
    b.push.set(dirX / l * 1.8, 0, dirZ / l * 1.8);
    b.cooldown = Math.max(b.cooldown, 1.0 + Math.random() * 0.8);
  }

  // put the blade in the path of the player's swing: a vertical blade on the side the cut comes from,
  // or a horizontal blade over the head against chops from above
  function blockTarget(b, blade) {
    _yawQ.setFromAxisAngle(_Y, -b.yaw);
    _v2.copy(blade.tip).addScaledVector(blade.vel, 0.06).sub(b.pos).applyQuaternion(_yawQ);   // predicted tip, bot-local
    _v3.copy(blade.vel).applyQuaternion(_yawQ);                                                 // swing direction, bot-local
    const r = -_v2.x, u = _v2.y, h = Math.hypot(_v3.x, _v3.z);
    if (_v3.y < -1.2 * h && u > 1.2) {            // chop from above
      b.tgtP.copy(P.blkHigh.pos); b.tgtQ.copy(P.blkHigh.q);
    } else if (u < 0.7) {                         // low cut
      b.tgtP.copy(P.blkLow.pos); b.tgtQ.copy(P.blkLow.q);
    } else {                                      // side cut / thrust: vertical blade on that side
      const side = r > 0 ? 1 : -1, k = side > 0 ? P.blkRight : P.blkLeft;
      b.tgtQ.copy(k.q);
      const rr = Math.max(-0.22, Math.min(0.42, r * 0.45 + 0.08));
      b.tgtP.set(-rr, Math.max(0.85, Math.min(1.25, u - 0.45)), 0.42);
    }
  }

  /* ---------------- AI ---------------- */
  function chooseAttack(b) {
    let i = (Math.random() * ATTACKS.length) | 0;
    if (i === b.lastAttackIdx && Math.random() < 0.7) i = (i + 1 + ((Math.random() * 3) | 0)) % ATTACKS.length;
    b.lastAttackIdx = i;
    return ATTACKS[i];
  }

  function think(b, dt, player) {
    const dx = playerFeet.x - b.pos.x, dz = playerFeet.z - b.pos.z;
    const dist = Math.hypot(dx, dz) || 1e-3, nx = dx / dist, nz = dz / dist;
    const faceYaw = Math.atan2(dx, dz);
    let desVx = 0, desVz = 0, turnRate = 5, moveSpeed = 0;
    b.t += dt; b.sinceAttack += dt;
    b.cooldown -= dt; b.parriedT -= dt; b.hitCoolT -= dt; b.blockedT -= dt;
    if (b.state !== 'windup' && b.state !== 'strike') b.vo *= Math.exp(-3 * dt);

    // ---- block decision (reactive) ----
    const blade = player.blade;
    const canReact = b.state === 'engage' || b.state === 'recover' || b.state === 'block';
    if (canReact && playerAlive && blade && playerTipSpeed > 2.2 && dist < 2.8) {
      // is the player's tip heading for this bot?
      _v1.set(b.pos.x, b.pos.y + 1.2, b.pos.z).sub(blade.tip);
      const toward = _v1.dot(blade.vel);
      if (toward > 0 && _v1.length() < 2.3) {
        if (b.blockSwing !== swingSeq) { b.blockSwing = swingSeq; b.blockRoll = Math.random(); }
        const chance = tokenHolder === b ? 0.22 : 0.38;
        if (b.blockRoll < chance && b.state !== 'block') { setState(b, 'block', 0.8); b.poseRate = 20; }
      }
    }
    switch (b.state) {
      case 'engage': {
        if (!playerAlive) { b.tgtP.copy(P.rest.pos); b.tgtQ.copy(P.rest.q); b.poseRate = 4; b.wantDist = 4; }
        else { b.tgtP.copy(P.guard.pos); b.tgtQ.copy(P.guard.q); b.poseRate = 6; }
        // circling direction changes now and then
        b.circleT -= dt; if (b.circleT <= 0) { b.circleDir = -b.circleDir; b.circleT = 1.8 + Math.random() * 2.5; }
        const mine = tokenHolder === b;
        const want = !playerAlive ? 4 : mine ? 1.45 : b.wantDist;
        const radial = Math.max(-1.6, Math.min(mine ? 2.4 : 1.8, (dist - want) * 1.8));
        const tang = mine ? 0.15 : (dist < 4 ? 0.85 : 0.35);
        desVx = nx * radial + -nz * tang * b.circleDir;
        desVz = nz * radial + nx * tang * b.circleDir;
        moveSpeed = mine ? 2.4 : 1.7;
        if (mine) {
          const fy = Math.abs(angDiff(b.yaw, faceYaw));
          if (dist < 1.8 && fy < 0.45) {
            b.attack = chooseAttack(b); b.hitDone = false; b.blockedThisSwing = false;
            b.vo = Math.max(-0.35, Math.min(0.3, playerHeadY - b.pos.y - 1.62));
            setState(b, 'windup', b.attack.wind * (0.9 + Math.random() * 0.35));
            b.tgtP.copy(b.attack.keys[0].pos); b.tgtQ.copy(b.attack.keys[0].q);
            b.poseRate = 3.2 / b.stateDur;
          } else if (b.t > 4.5 || dist > 6) { releaseToken(b, 0.4); b.t = 0; }
        }
        break;
      }
      case 'windup': {
        // slow, readable telegraph: raise the sword, creep forward a little, small "charging" tremble
        moveSpeed = 0.6; desVx = nx * (dist > 1.5 ? 0.5 : 0); desVz = nz * (dist > 1.5 ? 0.5 : 0);
        turnRate = 3.5;
        b.tgtP.copy(b.attack.keys[0].pos); b.tgtQ.copy(b.attack.keys[0].q);
        if (b.t > b.stateDur * 0.7) b.tgtP.y += Math.sin(b.t * 40) * 0.008;
        if (b.t >= b.stateDur) { setState(b, 'strike', b.attack.strike); b.poseRate = 40; b.hp_.copy(b.attack.keys[0].pos); b.hq.copy(b.attack.keys[0].q); }
        break;
      }
      case 'strike': {
        turnRate = 1.2;
        const s = Math.min(1, b.t / b.stateDur);
        sampleTrack(b, b.attack.keys, s);
        b.hp_.copy(b.tgtP); b.hq.copy(b.tgtQ);
        if (dist > 1.1) { desVx = nx * b.attack.lunge; desVz = nz * b.attack.lunge; moveSpeed = b.attack.lunge; }
        if (b.t >= b.stateDur) { setState(b, 'recover', 0.55); b.poseRate = 5; releaseToken(b, 0.7 + Math.random() * 0.9); b.cooldown = 1.4 + Math.random() * 1.4; b.sinceAttack = 0; }
        break;
      }
      case 'recover': {
        b.tgtP.copy(P.guard.pos); b.tgtQ.copy(P.guard.q);
        desVx = -nx * 0.9; desVz = -nz * 0.9; moveSpeed = 0.9;
        if (b.t >= b.stateDur) setState(b, 'engage');
        break;
      }
      case 'recoil': case 'stagger': {
        turnRate = 1.5;
        b.pos.x += b.push.x * dt; b.pos.z += b.push.z * dt;
        b.push.multiplyScalar(Math.exp(-5 * dt));
        if (b.t >= b.stateDur) { setState(b, 'engage'); b.poseRate = 6; }
        break;
      }
      case 'block': {
        turnRate = 6;
        if (blade) blockTarget(b, blade);
        // hold the guard while the swing lasts, then return
        if ((b.t > 0.3 && playerTipSpeed < 1.2) || b.t >= b.stateDur) { setState(b, 'engage'); b.poseRate = 6; }
        break;
      }
      case 'down': {
        if (b.t >= b.stateDur) respawn(b);
        return 0;
      }
    }

    // ---- separation from other bots and from the player ----
    for (let i = 0; i < bots.length; i++) {
      const o = bots[i]; if (o === b || o.state === 'down') continue;
      const ox = b.pos.x - o.pos.x, oz = b.pos.z - o.pos.z, d2 = ox * ox + oz * oz;
      if (d2 < 2.2 * 2.2 && d2 > 1e-6) { const d = Math.sqrt(d2), w = (2.2 - d) * 1.6 / d; desVx += ox * w; desVz += oz * w; }
    }
    if (dist < 1.05) { desVx -= nx * (1.05 - dist) * 6; desVz -= nz * (1.05 - dist) * 6; }
    // steer around trees/boulders ahead
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i], ox = b.pos.x - c.x, oz = b.pos.z - c.z, rr = c.r + BODY_R + 0.6, d2 = ox * ox + oz * oz;
      if (d2 < rr * rr && d2 > 1e-6) {
        const d = Math.sqrt(d2), w = (rr - d) / rr * 2.5 / d;
        desVx += ox * w; desVz += oz * w;
        // tangential slide so it walks around instead of getting stuck
        const side = (-oz * desVx + ox * desVz) >= 0 ? 1 : -1;
        desVx += -oz / d * w * d * 0.8 * side; desVz += ox / d * w * d * 0.8 * side;
      }
    }

    // ---- integrate ----
    const sp = Math.hypot(desVx, desVz), lim = Math.max(moveSpeed, 0.01);
    if (sp > lim) { desVx *= lim / sp; desVz *= lim / sp; }
    const ka = 1 - Math.exp(-6 * dt);
    b.vel.x += (desVx - b.vel.x) * ka; b.vel.z += (desVz - b.vel.z) * ka;
    b.pos.x += b.vel.x * dt; b.pos.z += b.vel.z * dt;
    collide(b.pos);
    // keep out of the player's body
    const px = b.pos.x - playerFeet.x, pz = b.pos.z - playerFeet.z, pd = Math.hypot(px, pz);
    if (pd < 0.75 && pd > 1e-4) { b.pos.x = playerFeet.x + px / pd * 0.75; b.pos.z = playerFeet.z + pz / pd * 0.75; }
    b.pos.y = gnd(b.pos.x, b.pos.z);
    // face the player
    const dy = angDiff(b.yaw, faceYaw), mt = turnRate * dt;
    b.yaw += Math.max(-mt, Math.min(mt, dy));
    const speed = Math.hypot(b.vel.x, b.vel.z);
    b.stepPhase += speed * dt * 5.5; b.bob += dt * 1.7;
    return speed;
  }

  function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }

  function respawn(b) {
    // come back a few metres from the player, on the side where it fell
    const a = Math.atan2(b.pos.x - playerFeet.x, b.pos.z - playerFeet.z) + (Math.random() - 0.5) * 1.2;
    findSpot(playerFeet.x, playerFeet.z, a, 5.5 + Math.random() * 1.5, _v1);
    placeBot(b, _v1.x, _v1.z, playerFeet.x, playerFeet.z);
    if (b.knight.revive) b.knight.revive();
    if (b.swordFX && b.swordFX.reset) b.swordFX.reset();
    b.cooldown = 2 + Math.random();
    pending.push({ type: 'botUp', id: b.id });
  }

  /* ---------------- bot blade vs player (blocking + hits) ---------------- */
  function strikeChecks(b, player) {
    const blade = player.blade;
    // 1) blocked by the player's sword? (check swept positions so fast swings can't tunnel)
    if (blade && !b.blockedThisSwing) {
      let blocked = false;
      for (let s = 0; s < 3 && !blocked; s++) {
        const u = s / 2;
        _v3.lerpVectors(b.prevBase, b.blade.base, u); _v4.lerpVectors(b.prevTip, b.blade.tip, u);
        if (segSeg(_v3, _v4, blade.base, blade.tip, _c1, _c2) < 0.075 * 0.075) blocked = true;
      }
      if (blocked) {
        const point = _v5.copy(_c1).add(_c2).multiplyScalar(0.5);
        const clash = playerTipSpeed > 2 && b.blade.vel.lengthSq() > 4;
        if (startRecoil(b, point, clash)) pending.push({ type: 'botBlocked', id: b.id, point: point.clone(), clash });
        return;
      }
    }
    if (b.hitDone || b.blockedThisSwing || !player.capsules) return;
    // 2) body hit
    const caps = player.capsules;
    let best = 1e9, bestPart = null;
    for (let s = 0; s < 3; s++) {
      const u = s / 2;
      _v3.lerpVectors(b.prevBase, b.blade.base, u); _v4.lerpVectors(b.prevTip, b.blade.tip, u);
      for (let i = 0; i < caps.length; i++) {
        const c = caps[i], d = Math.sqrt(segSeg(_v3, _v4, c.a, c.b, _c1, _c2)) - c.r - 0.02;
        if (d < 0 && d < best) { best = d; bestPart = c.part; _v5.copy(_c1); }
      }
    }
    if (bestPart) {
      b.hitDone = true;
      const a = b.attack;
      const dmg = Math.max(8, Math.min(15, Math.round(a.dmg + (Math.random() * 4 - 2) + (bestPart === 'head' ? 2 : 0))));
      if (fx && fx.hit) fx.hit(_v5, 0xff6040);
      pending.push({ type: 'hitPlayer', id: b.id, dmg, point: _v5.clone(), part: bestPart });
    }
  }

  /* ---------------- update ---------------- */
  function update(dt, player) {
    events.length = 0;
    if (!(dt > 0)) { flush(); return events; }
    dt = Math.min(dt, 0.05);
    if (player && player.head) {
      playerKnown = true;
      const hp = player.head.pos;
      playerHeadY = hp.y;
      playerFeet.set(hp.x, gnd(hp.x, hp.z), hp.z);
      playerAlive = player.alive !== false;
      const bl = player.blade;
      playerTipSpeed = bl && bl.vel ? bl.vel.length() : 0;
      // count distinct player swings (for one block roll / one hit per swing)
      if (playerTipSpeed > 1.8 && pTipSlow) { swingSeq++; pTipSlow = false; } else if (playerTipSpeed < 1.0) pTipSlow = true;
    } else { playerAlive = false; playerTipSpeed = 0; }

    // attack token: one bot attacks at a time, with a breather in between
    if (tokenHolder && (tokenHolder.state === 'down' || bots.indexOf(tokenHolder) < 0)) tokenHolder = null;
    if (!tokenHolder) {
      tokenGap -= dt;
      if (tokenGap <= 0 && playerAlive && playerKnown) {
        let pick = null, bestScore = -1e9;
        for (let i = 0; i < bots.length; i++) {
          const b = bots[i]; if (b.state !== 'engage' || b.cooldown > 0) continue;
          const d = Math.hypot(b.pos.x - playerFeet.x, b.pos.z - playerFeet.z); if (d > 7) continue;
          const sc = b.sinceAttack - d * 0.6 + Math.random();
          if (sc > bestScore) { bestScore = sc; pick = b; }
        }
        if (pick) { tokenHolder = pick; pick.t = 0; }
      }
    }

    bladeList.length = 0;
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      const wasDown = b.state === 'down';
      const moving = playerKnown ? think(b, dt, player) : 0;
      if (b.state === 'down') { b.pose.dt = dt; b.pose.moving = 0; b.knight.setPose(b.pose); continue; }   // plays the fall
      if (wasDown) b.bladeInit = false;
      applyPose(b, dt, moving);
      // let the player's blade physically stop the bot's blade (combat.resolveBlade)
      const bl = player && player.blade;
      if (bl && fx && fx.resolveBlade && playerBladeNear(b, bl, 0.5)) {
        _pOther[0].base = bl.base; _pOther[0].tip = bl.tip; _pOther[0].vel = bl.vel;
        _hand.pos = b.handPos; _hand.quat = b.handQuat;
        const r = fx.resolveBlade({ id: b.id, hand: _hand, base: b.blade.base, tip: b.blade.tip, others: _pOther, dt, selfVel: b.vel });
        if (r && r.quat) {
          // r.quat = corrected world quaternion of the sword group -> express in the holder frame
          b.holder.getWorldQuaternion(_q2).invert();
          b.sword.group.quaternion.copy(_q2).multiply(r.quat);
          b.sword.group.updateMatrixWorld(true);
          b.blade.base.set(0, b.sword.base, 0).applyMatrix4(b.sword.group.matrixWorld);
          b.blade.tip.set(0, b.sword.tip, 0).applyMatrix4(b.sword.group.matrixWorld);
        } else if (b.sword.group.quaternion.w < 0.99999) b.sword.group.quaternion.identity();
        if (r && r.contact && b.state === 'strike') {
          // resolveBlade already played the clash/block effect -> no extra FX here
          const point = r.contact.point || b.blade.tip;
          if (startRecoil(b, null, !!r.contact.clash)) pending.push({ type: 'botBlocked', id: b.id, point: point.clone(), clash: !!r.contact.clash });
        }
      } else if (b.sword.group.quaternion.w < 0.99999) b.sword.group.quaternion.identity();
      if (b.state === 'strike' && playerAlive) strikeChecks(b, player);
      if (b.swordFX) b.swordFX.update(b.blade.base, b.blade.tip, dt);
      bladeList.push(b.blade);
    }
    if (player && player.blade && player.blade.base) { pPrevBase.copy(player.blade.base); pPrevTip.copy(player.blade.tip); havePPrev = true; } else havePPrev = false;
    flush();
    return events;
  }
  const pPrevBase = V(), pPrevTip = V();
  let havePPrev = false;
  // events raised between updates (playerSwordHit) and during update are returned together
  function flush() { for (let i = 0; i < pending.length; i++) events.push(pending[i]); pending.length = 0; }
  const _pOther = [{ id: 'me', base: null, tip: null, vel: null }];
  const _hand = { pos: null, quat: null };

  /* ---------------- player hits a bot ---------------- */
  function playerSwordHit(blade) {
    if (!blade || !blade.base || !blade.tip) return null;
    const speed = blade.vel ? blade.vel.length() : 0;
    // parry check: a bot whose blade is in the way stops the swing (no body hit behind it)
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i]; if (b.state === 'down') continue;
      let near = false;
      for (let k = 0; k < 3 && !near; k++) {
        const u = k / 2;
        if (havePPrev) { _v3.lerpVectors(pPrevBase, blade.base, u); _v4.lerpVectors(pPrevTip, blade.tip, u); } else { _v3.copy(blade.base); _v4.copy(blade.tip); }
        near = segSeg(b.blade.base, b.blade.tip, _v3, _v4, _c1, _c2) < 0.075 * 0.075;
      }
      if (near) {
        if (b.parrySwing !== swingSeq && b.hitBySwing !== swingSeq) {
          b.parriedT = 0.4; b.parrySwing = swingSeq;
          if (speed > 1.8) {
            const point = _v5.copy(_c1).add(_c2).multiplyScalar(0.5);
            if (fx) { if (speed > 3 && fx.clash) fx.clash(point, Math.min(1, speed / 7)); else if (fx.block) fx.block(point); }
            if (b.state !== 'strike' && b.state !== 'recoil') pending.push({ type: 'botParry', id: b.id, point: point.clone() });
            if (b.state === 'block') { b.t = Math.min(b.t, b.stateDur - 0.15); }
          }
        }
      }
    }
    if (speed < 1.8) return null;
    let best = null, bestD = 1e9, bestPart = null;
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i]; if (b.state === 'down') continue;
      if (b.hitBySwing === swingSeq || b.hitCoolT > 0) continue;   // one hit per swing (a clash/parry no longer locks you out)
      const dx = b.pos.x - blade.tip.x, dz = b.pos.z - blade.tip.z;
      if (dx * dx + dz * dz > 9) continue;
      const caps = b.knight.capsules();
      for (let j = 0; j < caps.length; j++) {
        const c = caps[j], d = Math.sqrt(segSeg(blade.base, blade.tip, c.a, c.b, _c1, _c2)) - c.r;
        if (d < 0 && d < bestD) { bestD = d; best = b; bestPart = c.part; _v4.copy(_c1); }
      }
    }
    if (!best) return null;
    const b = best;
    b.hitBySwing = swingSeq; b.hitCoolT = 0.35;
    let dmg = Math.round(Math.max(14, Math.min(32, 10 + speed * 3)) * (bestPart === 'head' ? 1.25 : bestPart === 'legs' ? 0.8 : 1));
    const point = _v4.clone();
    damageBot(b, dmg, point, b.pos.x - playerFeet.x, b.pos.z - playerFeet.z);
    return { id: b.id, point, dmg, part: bestPart, down: b.state === 'down' };
  }

  function notifyBlocked(id) {
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      if (b.id !== id) continue;
      if (b.state === 'strike') startRecoil(b, null, false);
      return;
    }
  }

  function blades() { return bladeList; }
  function count() { return bots.length; }
  function list() { return bots.map((b) => ({ id: b.id, hp: b.hp, maxHp: BOT_HP, state: b.state, pos: b.pos.clone() })); }

  // ---- stabbing support (core): bodies you can stab, slow stab damage, hold a bot still while it's stuck on your sword
  const _targets = [];
  function targets() {
    _targets.length = 0;
    for (let i = 0; i < bots.length; i++) { const b = bots[i]; if (b.state !== 'down') _targets.push({ id: b.id, capsules: b.knight.capsules(), pos: b.pos }); }
    return _targets;
  }
  function stabDamage(id, dmg, point) {
    for (let i = 0; i < bots.length; i++) { const b = bots[i]; if (b.id !== id || b.state === 'down') continue;
      damageBot(b, dmg, point, b.pos.x - playerFeet.x, b.pos.z - playerFeet.z, false); return { down: b.state === 'down' }; }
    return null;
  }
  function stabHold(id) {
    for (let i = 0; i < bots.length; i++) { const b = bots[i]; if (b.id !== id || b.state === 'down') continue;
      if (tokenHolder === b) releaseToken(b, 1.2);
      b.state = 'stagger'; b.t = 0; b.stateDur = 0.6; b.push.set(0, 0, 0); return true; }
    return false;
  }
  return { spawn, clear, count, update, blades, playerSwordHit, notifyBlocked, list, targets, stabDamage, stabHold, _bots: bots, _P: P, _applyPose: applyPose };
}
