// body.js — [u3] Helper 1: first-person player body like Blade & Sorcery.
// Real hands that wrap the actual weapon handle (fingers curl until they touch the handle cylinder, thumb over the
// index), analog finger curl from trigger/grip when empty, pointing pose for the UI laser, arms with 2-bone IK
// (shoulders estimated from the head, elbow pole from wrist orientation), torso + hips + legs with a procedural
// walk/run cycle driven by the real locomotion speed/direction, feet planted on world.heightAt, crouch when the
// head goes low. Mesh/skeleton come from models.buildPlayerBody (ONE SkinnedMesh: 1 draw call + 1 shadow).
// Public: game.body = { active, mesh, visible, handPose(hand) -> {pos, quat, state}, rebuild(), info(), createRemote(opts) }
// [u4] Everything is per INSTANCE now: the local player is one instance (driven by game.input / game.combat / the rig),
// and game.body.createRemote() makes the SAME body (same hands, grip solver, arms IK, legs gait) for other players,
// driven by networked head + hands + finger curl + held-weapon pose (net.js), with a visible head.
let game, THREE;
let LOCAL = null, inited = false, lastB = null;
const api = { active: false, mesh: null, visible: true };
let V, Q, GRIP_Q, HX_R = new Map(), solveCache = new Map();
let I = null, B = null, st = null;   // the instance being updated (set by runInstance)
function newState() {
  return {
    yaw: 0, prevRigYaw: 0, hipsOff: V(), prevCam: V(), Hs: 1.62, phase: 0, amp: 0, vel: V(), prevHips: V(), speed: 0,
    hand: { left: newHand(), right: newHand() }, reset: true,
  };
}
function newHand() { return { pos: V(), quat: Q(), src: '', blendT: 0, ang: [[0.2, 0.25, 0.15], [0.22, 0.28, 0.15], [0.25, 0.3, 0.15], [0.3, 0.32, 0.15]], th: [0.1, 0.15, 0.15, 0.15, 0], has: false }; }
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrapA = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

/* ---------------- sources: where an instance reads its tracking from ---------------- */
function localSource() {
  return {
    remote: false, head: () => game.input.head, inp: (h) => game.input[h], combat: () => game.combat, armor: armorNow,
    rigYaw: () => game.rig.rotation.y, hopY: () => game.player?.hopY || 0,
    footY: () => game.player?.footY, air: () => game.player?.air || 0, loco: () => game.player?.loco,   // [u6] step / vault state
    gripMatrix(hand, out) { const g = game.input[hand].grip; g.updateWorldMatrix(true, false); return out.copy(g.matrixWorld); },
    pointing(hand) { const ui = game.ui; return !!(ui && ((ui.wantsInput && ui.wantsInput(hand)) || (ui.isOpen && ui.isOpen()))); },
  };
}
export function init(g) {
  game = g; THREE = g.THREE;
  V = () => new THREE.Vector3(); Q = () => new THREE.Quaternion();
  const BLADE = new THREE.Vector3(0, 0.34, -0.94).normalize(), UPP = new THREE.Vector3(1, 0, 0).cross(BLADE).normalize();
  GRIP_Q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(UPP, BLADE, new THREE.Vector3().crossVectors(UPP, BLADE)));
  LOCAL = { B: null, cur: undefined, dirty: true, st: newState(), src: localSource(), remote: false };
  for (const ev of ['equip', 'itemsChanged', 'levelUp']) game.on(ev, () => { LOCAL.dirty = true; });
  game.on('areaChanged', () => { LOCAL.st.reset = true; });
  game.on('playerRespawn', () => { LOCAL.st.reset = true; });
  Object.assign(api, { update, rebuild: () => { LOCAL.dirty = true; }, handPose, info, solveGrip, createRemote, remoteStats });   // [u5] remoteStats
  Object.defineProperty(api, 'bodyData', { get: () => LOCAL.B });
  Object.defineProperty(api, 'yaw', { get: () => LOCAL.st.yaw });
  inited = true;
  return api;
}

/* ---------------- build ---------------- */
function armorNow() {
  const s = game.state, uid = s?.equipped?.armor; const it = uid ? s.inventory?.find((i) => i.uid === uid) : null;
  const d = it && game.data?.ITEMS?.[it.id];
  if (!d) return null;
  if (game.player?.canEquip && !game.player.canEquip(d)) return null;
  return d.id;
}
function ensureBuilt(inst) {
  if (!inst.dirty && inst.B) return true; inst.dirty = false;
  const M = game.models; if (!M?.buildPlayerBody) { if (!inst.remote) api.active = false; return false; }
  const a = inst.src.armor();
  if (inst.B && a === inst.cur) return true;
  try {
    const nb = M.buildPlayerBody(a, inst.remote ? { head: true } : undefined);
    if (inst.B) inst.B.dispose();
    inst.B = nb; inst.cur = a; game.scene.add(nb.mesh); lastB = nb;
    if (inst.remote) { nb.mesh.visible = inst.visible !== false; nb.mesh.name = 'remoteBody'; }
    else { nb.nearFade.set(0.05, 0.09); api.mesh = nb.mesh; api.active = true; nb.mesh.visible = api.visible; }
  } catch (e) { console.error('[body] build failed', e); if (!inst.remote) api.active = false; inst.B = null; }
  return !!inst.B;
}

/* ---------------- hand placement relative to a held handle ----------------
   H space (right hand): wrist origin, fingers -Z, back +Y, thumb -X. The handle (radius r) crosses the distal palm
   diagonally (pinky side nearer the wrist), its axis = holder/weapon local +Y (blade side = thumb side). */
const A_H = [-1, 0, -0.32];   // ~18° diagonal across the palm (pinky side nearer the wrist)
function handXform(side, r) {   // -> {pos, quat} of the hand bone in the holder frame (handle along +Y through origin)
  const key = side + ':' + Math.round(r * 2000);
  let x = HX_R.get(key); if (x) return x;
  const PH = game.models.PLAYER_HAND;
  const a = new THREE.Vector3(...A_H).normalize(), e2 = new THREE.Vector3(0, 1, 0), e3 = new THREE.Vector3().crossVectors(a, e2);
  const E = new THREE.Matrix4().makeBasis(a, e2, e3), F = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0));
  const R = F.clone().multiply(E.clone().transpose());
  const c = handleCentre(r, PH);
  const pos = c.clone().applyMatrix4(R).negate();
  if (side === 'left') { const Mz = new THREE.Matrix4().makeScale(1, 1, -1), Mx = new THREE.Matrix4().makeScale(-1, 1, 1); R.premultiply(Mz).multiply(Mx); pos.z = -pos.z; }
  x = { pos, quat: new THREE.Quaternion().setFromRotationMatrix(R) };
  HX_R.set(key, x); return x;
}
function handleCentre(r, PH) { return new THREE.Vector3(-0.004, -(PH.palmHalf + 0.0012 + r), -0.071); }

/* ---------------- grip solver: curl each phalanx until it touches the handle cylinder ---------------- */
const _s = {};
function segLineDist(p, q, c, a) {   // min distance from segment pq to the infinite line (c, a), sampled
  let best = 1e9;
  for (let i = 0; i <= 6; i++) {
    const t = i / 6, x = p.x + (q.x - p.x) * t - c.x, y = p.y + (q.y - p.y) * t - c.y, z = p.z + (q.z - p.z) * t - c.z;
    const d = x * a.x + y * a.y + z * a.z; const dx = x - a.x * d, dy = y - a.y * d, dz = z - a.z * d;
    const L = Math.sqrt(dx * dx + dy * dy + dz * dz); if (L < best) best = L;
  }
  return best;
}
function fk(p0, q0, lens, angs, out, extraQ) {   // chain from p0 with base quat q0; angs flex about local X (curl = +)
  const q = _s.q || (_s.q = new THREE.Quaternion()), qx = _s.qx || (_s.qx = new THREE.Quaternion()), ax = _s.ax || (_s.ax = new THREE.Vector3(1, 0, 0));
  q.copy(q0); if (extraQ) q.multiply(extraQ);
  out[0].copy(p0);
  for (let j = 0; j < lens.length; j++) {
    q.multiply(qx.setFromAxisAngle(ax, -angs[j]));
    out[j + 1].set(0, 0, -lens[j]).applyQuaternion(q).add(out[j]);
  }
  return out;
}
function solveGrip(r) {
  const key = Math.round(r * 2000); let res = solveCache.get(key); if (res) return res;
  const PH = game.models.PLAYER_HAND;
  const c = handleCentre(r, PH), a = new THREE.Vector3(...A_H).normalize();
  const pts = [V(), V(), V(), V()];
  const fingers = PH.fingers.map((f) => {
    const q0 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.splay), p0 = new THREE.Vector3(...f.p);
    const ang = [0, 0, 0], MAX = [1.52, 1.95, 1.3];   // [polish] knuckles bend to 87 deg: the finger lies on the handle instead of 1 cm off it
    for (let j = 0; j < 3; j++) {
      const rad = Math.max(f.R[j], f.R[j + 1]) * 0.9;
      while (ang[j] < MAX[j]) {
        fk(p0, q0, f.L, ang, pts);
        if (segLineDist(pts[j], pts[j + 1], c, a) <= r + rad) break;
        ang[j] += 0.025;
      }
      if (j === 0) ang[0] = Math.max(ang[0], 0.75);   // MCP always well flexed in a power grip
    }
    return ang;
  });
  // [polish] thumb: wraps the handle right above the index finger, lying on the handle along its whole length and reaching as far
  // around as it can. Free: metacarpal swing (b), flex (al) and roll (tw: opposition), plus the two flexes of the thumb itself.
  const T = PH.thumb, tq = lastB?.thumbRest?.R || game.models.thumbRestQuat?.() || new THREE.Quaternion();
  const tp = new THREE.Vector3(...T.p);
  const idx = fk(new THREE.Vector3(...PH.fingers[0].p), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), PH.fingers[0].splay), PH.fingers[0].L, fingers[0], [V(), V(), V(), V()]);
  const eq = new THREE.Quaternion(), qy = new THREE.Quaternion(), qx = new THREE.Quaternion(), qz = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), Xa = new THREE.Vector3(1, 0, 0), Za = new THREE.Vector3(0, 0, 1);
  const tpts = [V(), V(), V(), V()], tv = V(), fr = new THREE.Vector3(0, 0, -1); fr.addScaledVector(a, -fr.dot(a)).normalize();
  const fist = r < 0.008, q1 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), PH.fingers[1].splay);   // closed fist: the thumb lies across the index and middle finger
  const mdl = fist ? fk(new THREE.Vector3(...PH.fingers[1].p), q1, PH.fingers[1].L, fingers[1], [V(), V(), V(), V()]) : null, target = V();
  if (fist) { target.copy(idx[1]).lerp(idx[2], 0.6).lerp(tv.copy(mdl[1]).lerp(mdl[2], 0.6), 0.45); tv.subVectors(target, c); tv.addScaledVector(a, -tv.dot(a)).normalize(); target.addScaledVector(tv, PH.fingers[0].R[1] + T.R[3] * 0.85); }
  const LIM = [[-0.6, 1.2], [-0.5, 1.2], [0, 1.05], [0, 1.35], [-1.0, 1.0]];
  const cost = (b, al, t1, t2, tw) => {
    eq.copy(qy.setFromAxisAngle(Y, b)).multiply(qx.setFromAxisAngle(Xa, -al)).multiply(qz.setFromAxisAngle(Za, tw));
    fk(tp, tq, T.L, [0, t1, t2], tpts, eq);
    if (fist) {
      let c2 = tpts[3].distanceToSquared(target) * 10;
      for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) { const w1 = T.R[j + 1] * 0.95 + PH.fingers[0].R[k + 1] * 0.88, d1 = segSeg(tpts[j], tpts[j + 1], idx[k], idx[k + 1]), d2 = segSeg(tpts[j], tpts[j + 1], mdl[k], mdl[k + 1]); if (d1 < w1) c2 += (w1 - d1) * (w1 - d1) * 1500; if (d2 < w1) c2 += (w1 - d2) * (w1 - d2) * 1500; }
      return c2 + 0.00005 * (b * b + al * al + tw * tw);
    }
    tv.subVectors(tpts[3], c); const alg = tv.dot(a); tv.addScaledVector(a, -alg);
    let ang = Math.atan2(tv.dot(fr), tv.y); if (ang > 0.6) ang -= 2 * Math.PI;   // -90 deg = wrist side, -180 = under the handle, -230 = front
    let cst = 0.0011 * Math.abs(ang + 3.7) + 1.2 * Math.pow(Math.max(0, alg - 0.044), 2) + 12 * Math.pow(Math.min(0, alg - 0.03), 2);
    for (let j = 0; j < 3; j++) { const d = segLineDist(tpts[j], tpts[j + 1], c, a), want = r + T.R[j + 1] * 0.92; if (d < want) cst += (want - d) * (want - d) * 3000; }
    for (let j = 2; j < 4; j++) { tv.subVectors(tpts[j], c); tv.addScaledVector(a, -tv.dot(a)); const dm = tv.length() - (r + T.R[j] * 0.95); cst += dm * dm * 45; if (j === 2) { const o = tpts[2].x * a.x + tpts[2].y * a.y + tpts[2].z * a.z - c.dot(a); cst += 12 * Math.pow(Math.min(0, o - 0.036), 2) + 60 * Math.pow(Math.max(0, o - 0.046), 2); const g2 = Math.atan2(tv.dot(fr), tv.y); if (g2 > -1.2 && g2 < 1.6) cst += 0.004 * (g2 + 1.2); } }   // both ends of the thumb rest on the handle
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) {   // clear of the index finger
      const d = segSeg(tpts[j], tpts[j + 1], idx[k], idx[k + 1]), want = T.R[j + 1] * 0.95 + PH.fingers[0].R[k + 1] * 0.88; if (d < want) cst += (want - d) * (want - d) * 1500;
    }
    return cst + 0.00012 * (b * b + al * al + tw * tw);
  };
  let best = [0, 0, 0, 0, 0], bc = 1e9;
  for (let b = -0.6; b <= 1.2; b += 0.3) for (let al = -0.3; al <= 1.2; al += 0.3) for (let t1 = 0; t1 <= 1; t1 += 0.33) for (let t2 = 0; t2 <= 1.3; t2 += 0.43) for (let tw = -0.8; tw <= 0.8; tw += 0.4) {
    const cc = cost(b, al, t1, t2, tw); if (cc < bc) { bc = cc; best = [b, al, t1, t2, tw]; }
  }
  for (let step = 0.15; step > 0.004; step *= 0.6) for (let it = 0; it < 5; it++) for (let k = 0; k < 5; k++) for (const sg of [-1, 1]) {
    const tr = best.slice(); tr[k] = clamp(tr[k] + sg * step, LIM[k][0], LIM[k][1]); const cc = cost(...tr); if (cc < bc) { bc = cc; best = tr; }
  }
  cost(...best);
  res = { fingers, thumb: best, cost: bc, dbg: { tip: tpts[3].toArray(), pts: tpts.map(p => p.toArray()), idx: idx.map(p => p.toArray()), c: c.toArray() } };
  solveCache.set(key, res); return res;
}
function segSeg(p1, q1, p2, q2) {   // sampled segment-segment distance (init time only)
  let best = 1e9; const a = _s.ssa || (_s.ssa = new THREE.Vector3()), b = _s.ssb || (_s.ssb = new THREE.Vector3());
  for (let i = 0; i <= 5; i++) { a.lerpVectors(p1, q1, i / 5); for (let k = 0; k <= 5; k++) { b.lerpVectors(p2, q2, k / 5); const d = a.distanceTo(b); if (d < best) best = d; } }
  return best;
}
const RELAX = { f: [[0.38, 0.55, 0.3], [0.48, 0.66, 0.34], [0.56, 0.72, 0.36], [0.64, 0.76, 0.38]], t: [0.25, 0.3, 0.25, 0.3, 0] };
const POINT_F = [0.06, 0.08, 0.05];

/* ---------------- temps ---------------- */
let T_ = null;
function temps() {
  if (T_) return T_;
  T_ = {
    m: new THREE.Matrix4(), m2: new THREE.Matrix4(), p: V(), p2: V(), q: Q(), q2: Q(), q3: Q(), e: new THREE.Euler(), one: V().set(1, 1, 1),
    head: V(), hq: Q(), pivot: V(), top: V(), fwd: V(), right: V(), back: V(), up: V().set(0, 1, 0), hips: V(), dir: V(), spineP: V(), chestP: V(),
    a: V(), b: V(), c: V(), d: V(), mv: V(), end: V(), x: V(), y: V(), z: V(), S: V(), W: V(), E: V(), pole: V(), Hj: V(), K: V(), A: V(), cam: V(), ax: V().set(1, 0, 0), ay: V().set(0, 1, 0), az: V().set(0, 0, 1),
    hp: { pos: V(), quat: Q() },
  };
  return T_;
}
function setBone(b, pos, Y, Zh, sx = 1, sy = 1, sz = 1) {
  const t = T_; t.y.copy(Y).normalize(); t.z.copy(Zh).addScaledVector(t.y, -Zh.dot(t.y));
  if (t.z.lengthSq() < 1e-8) t.z.set(0, 0, 1).addScaledVector(t.y, -t.y.z);
  t.z.normalize(); t.x.crossVectors(t.y, t.z);
  t.m.makeBasis(t.x, t.y, t.z); b.quaternion.setFromRotationMatrix(t.m); b.position.copy(pos); b.scale.set(sx, sy, sz);
}
// 2-bone IK: returns elbow/knee in `out`, and the reach-clamped end in `end`
function ik2(S, W, pole, L1, L2, out, end) {
  const t = T_; t.d.subVectors(W, S); let d = t.d.length(); const dir = t.d.divideScalar(d || 1);
  const maxD = (L1 + L2) * 0.9995, minD = Math.abs(L1 - L2) + 0.01;
  const dc = clamp(d, minD, maxD);
  end.copy(S).addScaledVector(dir, dc);
  const aa = (L1 * L1 - L2 * L2 + dc * dc) / (2 * dc), h = Math.sqrt(Math.max(0, L1 * L1 - aa * aa));
  t.c.copy(pole).addScaledVector(dir, -pole.dot(dir)); if (t.c.lengthSq() < 1e-8) t.c.set(0, -1, 0).addScaledVector(dir, -dir.y); t.c.normalize();
  out.copy(S).addScaledVector(dir, aa).addScaledVector(t.c, h);
  return d;
}

/* ---------------- hands ---------------- */
function handTarget(hand, outPos, outQuat) {   // -> state: 'hold' | 'second' | 'empty' | 'point' | 'idle'
  const S = I.src, inp = S.inp(hand), C = S.combat(), w = C?.weapon;
  const side = hand;
  if (w && C.holder?.visible && w.group) {
    const r = w.gripRadius || 0.016;
    if (C.mainHand === hand && inp?.grip) {
      const x = handXform(side, r); w.group.updateWorldMatrix(true, false);
      T_.m2.copy(w.group.matrixWorld).multiply(T_.m.compose(T_.p.copy(w.gripOffset || T_.p.set(0, 0, 0)).add(x.pos), x.quat, T_.one));
      T_.m2.decompose(outPos, outQuat, T_.p2); return 'hold';
    }
    if (C.offHand === hand && C.twoHanded && C.gripped && w.secondGrip) {
      const x = handXform(side, r);
      T_.m2.copy(w.group.matrixWorld).multiply(T_.m.compose(T_.p.copy(w.secondGrip).add(x.pos), x.quat, T_.one));
      T_.m2.decompose(outPos, outQuat, T_.p2); return 'second';
    }
  }
  if (inp?.grip && inp.connected) {
    const x = handXform(side, 0.018);
    T_.q.copy(GRIP_Q).multiply(x.quat); T_.p.copy(x.pos).applyQuaternion(GRIP_Q);
    S.gripMatrix(hand, T_.m2).multiply(T_.m.compose(T_.p, T_.q, T_.one));
    T_.m2.decompose(outPos, outQuat, T_.p2);
    return S.pointing(hand) ? 'point' : 'empty';
  }
  return 'idle';
}
function handPose(hand) { const h = LOCAL?.st.hand[hand]; return h ? { pos: h.pos, quat: h.quat, state: h.src } : null; }
function poseFingers(hand, state, dt) {
  if (!B.fingers) return;   // [u5] far LOD body: mitten fists, no finger bones
  const h = st.hand[hand], inp = I.src.inp(hand), C = I.src.combat(), side = hand === 'left' ? 'L' : 'R';
  let fT, tT;
  if (state === 'hold' || state === 'second') { const g = solveGrip(C.weapon.gripRadius || 0.016); fT = g.fingers; tT = g.thumb; }
  else {
    const g = solveGrip(0.006);   // [polish] nothing in the hand: the fist really closes
    const trig = clamp(inp?.trigger || 0, 0, 1), sq = clamp(inp?.squeeze || 0, 0, 1);
    fT = _s.fT || (_s.fT = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]); tT = _s.tT || (_s.tT = [0, 0, 0, 0, 0]);
    for (let f = 0; f < 4; f++) {
      let k = f === 0 ? trig : sq;
      if (state === 'idle') k = 0.15;
      for (let j = 0; j < 3; j++) fT[f][j] = RELAX.f[f][j] + (g.fingers[f][j] - RELAX.f[f][j]) * k;
    }
    if (state === 'point') { const k = trig * 0.35; for (let j = 0; j < 3; j++) fT[0][j] = POINT_F[j] + (g.fingers[0][j] - POINT_F[j]) * k; for (let f = 1; f < 4; f++) for (let j = 0; j < 3; j++) fT[f][j] = g.fingers[f][j]; }
    const kt = state === 'point' ? 1 : Math.max(sq * 0.85, (inp?.a || inp?.b) ? 0.6 : 0);
    for (let j = 0; j < 5; j++) tT[j] = RELAX.t[j] + (g.thumb[j] - RELAX.t[j]) * kt;
  }
  const k = dt > 0 && !h.snap ? 1 - Math.exp(-dt * 22) : 1; h.snap = false;
  for (let f = 0; f < 4; f++) for (let j = 0; j < 3; j++) h.ang[f][j] += (fT[f][j] - h.ang[f][j]) * k;
  for (let j = 0; j < 5; j++) h.th[j] += (tT[j] - h.th[j]) * k;
  // write bones
  const fb = B.fingers[side], rest = B.fingerRest[side];
  for (let f = 0; f < 4; f++) {
    fb[f][0].quaternion.copy(rest[f]).multiply(T_.q.setFromAxisAngle(T_.ax, -h.ang[f][0]));
    fb[f][1].quaternion.setFromAxisAngle(T_.ax, -h.ang[f][1]);
    fb[f][2].quaternion.setFromAxisAngle(T_.ax, -h.ang[f][2]);
  }
  const tb = B.thumbs[side], mir = side === 'L' ? -1 : 1;
  tb[0].quaternion.copy(B.thumbRest[side]).multiply(T_.q.setFromAxisAngle(T_.ay, mir * h.th[0])).multiply(T_.q2.setFromAxisAngle(T_.ax, -h.th[1])).multiply(T_.q.setFromAxisAngle(T_.az, mir * h.th[4]));
  tb[1].quaternion.setFromAxisAngle(T_.ax, -h.th[2]);
  tb[2].quaternion.setFromAxisAngle(T_.ax, -h.th[3]);
}

/* ---------------- main update ---------------- */
function update(dt) {
  if (inited) manageRemotes();   // [u5] remote players' LOD / shadow ranking (before net.js poses them)
  if (!inited || !LOCAL || !ensureBuilt(LOCAL)) return;
  LOCAL.B.mesh.visible = api.visible;
  runInstance(LOCAL, dt);
}
function runInstance(inst, dt) {
  I = inst; B = inst.B; st = inst.st;
  temps();
  const t = T_, D = game.models.PLAYER_DIMS, bn = B.bones, S = inst.src, head = S.head();
  // ---- head + body yaw
  t.head.copy(head.pos); t.hq.copy(head.quat);
  t.e.setFromQuaternion(t.hq, 'YXZ'); const headYaw = t.e.y;
  const rigYaw = S.rigYaw(); const dRig = wrapA(rigYaw - st.prevRigYaw); st.prevRigYaw = rigYaw;
  const reset = st.reset; st.reset = false;
  if (!S.remote) { game.camera.updateMatrix(); t.cam.copy(game.camera.position); }
  if (reset) { st.yaw = headYaw; st.hipsOff.set(0, 0, 0); st.prevCam.copy(t.cam); st.phase = 0; st.amp = 0; st.vel.set(0, 0, 0); }
  st.yaw += dRig;
  if (Math.abs(dRig) > 1e-6) st.hipsOff.applyAxisAngle(t.ay, dRig);
  // physical head motion (room scale) doesn't drag the hips instantly (local only: a remote's head motion is all locomotion)
  if (!S.remote) {
    t.a.subVectors(t.cam, st.prevCam).applyQuaternion(game.rig.quaternion); st.prevCam.copy(t.cam);
    if (t.a.lengthSq() < 0.09) { st.hipsOff.x -= t.a.x; st.hipsOff.z -= t.a.z; } else st.hipsOff.set(0, 0, 0);
  }
  const moving = st.speed > 0.4;
  let dy = wrapA(headYaw - st.yaw);
  st.yaw += dy * (1 - Math.exp(-dt * (moving ? 7 : 1.6)));
  dy = wrapA(headYaw - st.yaw); const lim = 0.75; if (dy > lim) st.yaw += dy - lim; else if (dy < -lim) st.yaw += dy + lim;
  const yaw = st.yaw, sy = Math.sin(yaw), cy = Math.cos(yaw);
  t.fwd.set(-sy, 0, -cy); t.back.set(sy, 0, cy); t.right.set(cy, 0, -sy);

  // ---- scale from standing eye height, crouch
  // [u6] ground = walkable tops (stairs, pads, rocks...). Local: the controller's smoothed foot level (no stair jitter in the
  // eye-height estimate); remote: lowest walkable ground around the head (over a fence/log that's the ground, not its top).
  const GA = game.world?.groundAt || game.world?.heightAt;
  const fY = S.footY ? S.footY() : undefined;
  let gHead;
  if (fY != null) gHead = fY;
  else if (GA) { gHead = GA(t.head.x, t.head.z); const vx = st.vel.x, vz = st.vel.z, vl = Math.hypot(vx, vz); if (vl > 0.3) { const k = 0.35 / vl; const gm = Math.min(GA(t.head.x + vx * k, t.head.z + vz * k), GA(t.head.x - vx * k, t.head.z - vz * k)); if (gHead - gm > 0.4) gHead = gm; } }   /* only over a fence/log, not on stairs */
  else gHead = 0;
  const H = t.head.y - gHead, hop = S.hopY();
  const air = S.air ? S.air() + hop : Math.max(0, H - st.Hs - 0.2);   // [u6] lift off the ground (vault arc / hop)
  const airK = smooth(0.04, 0.22, air), loco = S.loco ? S.loco() : null;
  st.hsN = (st.hsN || 0) + 1;
  if (hop < 0.01 && (S.air ? air < 0.02 : (H < st.Hs + 0.15 || st.hsN < 120)) && H > 0.9 && H < 2.3) {   /* [u6] a remote's vault/hop doesn't inflate its height */ if (H > st.Hs) st.Hs += (H - st.Hs) * (1 - Math.exp(-dt * 1.5)); else st.Hs -= 0.004 * dt; }
  const s = clamp(st.Hs / 1.62, 0.88, 1.15);
  const crouch = clamp((st.Hs - hop - H) / (0.55 * s), 0, 1);

  // ---- neck / torso top
  t.pivot.set(0, -0.085, 0.075).applyQuaternion(t.hq).add(t.head);
  t.top.copy(t.pivot); t.top.y -= 0.1 * s; t.top.addScaledVector(t.fwd, 0.01);
  // [polish] own view: looking down bends the neck forward, the chest stays behind the eyes (you looked into a hollow torso)
  if (!S.remote) { t.a.set(0, 0, -1).applyQuaternion(t.hq); const dn = smooth(0.15, 0.95, -t.a.y); t.top.addScaledVector(t.fwd, -0.075 * dn); t.top.y -= 0.02 * dn; }
  // hips: behind the neck (more when crouching / running), lag behind real leaning
  const sp = st.speed;
  t.b.copy(t.fwd).multiplyScalar(-(0.035 + 0.2 * crouch) * s);
  if (sp > 0.1) t.b.addScaledVector(st.vel, -0.018 / Math.max(1, sp) * Math.min(sp, 5));
  st.hipsOff.y = 0;
  st.hipsOff.lerp(t.b, 1 - Math.exp(-dt * 3.2));
  t.c.subVectors(st.hipsOff, t.b); const dl = t.c.length(); if (dl > 0.16) st.hipsOff.copy(t.b).addScaledVector(t.c, 0.16 / dl);
  const torsoL = D.torso * s;
  const horiz = Math.min(st.hipsOff.length(), torsoL * 0.85);
  t.hips.set(t.top.x + st.hipsOff.x, 0, t.top.z + st.hipsOff.z);
  const gHips = Math.min(GA ? GA(t.hips.x, t.hips.z) : gHead, gHead + 0.45);   // [u6]
  const hipMax = gHips + (0.02 + (D.thigh + D.shin) * 0.985 + D.ankle) * s + air * 0.95;   // [u6] airborne: hips go up with the body
  let hipsY = t.top.y - Math.sqrt(Math.max(0, torsoL * torsoL - horiz * horiz));
  hipsY = Math.min(hipsY, hipMax + hop * 0.2);
  hipsY = Math.max(hipsY, gHips + 0.32 * s);
  // gait bob
  const bob = st.amp * (0.012 + 0.006 * Math.min(sp, 5)) * (0.5 - 0.5 * Math.cos(st.phase * 4 * Math.PI));
  hipsY -= bob;
  t.hips.y = hipsY;
  // locomotion velocity of the hips (world, horizontal)
  if (!reset && dt > 0) {
    t.a.subVectors(t.hips, st.prevHips); t.a.y = 0;
    if (t.a.length() > 1.0) t.a.set(0, 0, 0);   // teleport
    t.a.divideScalar(dt);
    st.vel.lerp(t.a, 1 - Math.exp(-dt * 9));
  }
  st.prevHips.copy(t.hips);
  st.speed = Math.hypot(st.vel.x, st.vel.z);

  // ---- spine bones
  t.dir.subVectors(t.top, t.hips); const tl = t.dir.length(); t.dir.divideScalar(tl || 1);
  t.a.copy(t.up).lerp(t.dir, 0.35).normalize();
  setBone(bn.pelvis, t.hips, t.a, t.back, s, s, s);
  t.spineP.copy(t.hips).addScaledVector(t.dir, tl * (D.spineY / D.torso));
  setBone(bn.spine, t.spineP, t.dir, t.back, s, s, s);
  // chest twists a little toward the head yaw
  // [polish] ... and toward whatever both hands are doing (a two-handed grip turns the shoulders, so the far arm reaches it)
  const hl = S.inp('left'), hr = S.inp('right'); let hx = 0;
  if (hl?.connected && hr?.connected && hl.pos && hr.pos) { t.a.addVectors(hl.pos, hr.pos).multiplyScalar(0.5).sub(t.top); const f = t.a.dot(t.fwd); hx = clamp(-t.a.dot(t.right) * 1.5, -0.55, 0.55) * smooth(0, 0.2, f); }
  st.twH = reset || st.twH == null ? hx : st.twH + (hx - st.twH) * (1 - Math.exp(-dt * 9));
  const tw = clamp(wrapA(headYaw - yaw) * 0.35 + st.twH, -0.75, 0.75); t.c.set(Math.sin(yaw + tw), 0, Math.cos(yaw + tw));
  t.chestP.copy(t.top).addScaledVector(t.dir, -(D.torso - D.chestY) * s);
  setBone(bn.chest, t.chestP, t.dir, t.c, s, s, s);
  // shadow-only head
  bn.head.position.copy(t.head); bn.head.quaternion.copy(t.hq); bn.head.scale.set(s, s, s);

  // ---- legs + gait
  const amp = smooth(0.25, 0.7, sp); st.amp += (amp - st.amp) * (1 - Math.exp(-dt * 6));
  // [polish] side-steps are shorter, so they must also be quicker (the planted foot used to skate 6-20 cm when strafing)
  const fw0 = sp > 0.05 ? Math.abs(st.vel.x * t.fwd.x + st.vel.z * t.fwd.z) / sp : 1; st.fwk = (st.fwk ?? 1) + ((0.6 + 0.4 * fw0) - (st.fwk ?? 1)) * (1 - Math.exp(-dt * 8));
  const duty = clamp(0.62 - 0.05 * sp, 0.36, 0.62);
  const freq = Math.max((0.8 + 0.17 * Math.min(sp, 6)) / st.fwk, sp * duty / (1.05 * s));
  if (st.amp > 0.02) st.phase = (st.phase + dt * freq) % 1;
  else { const ph2 = st.phase % 0.5; if (ph2 > 0.01 && ph2 < 0.49) st.phase = (st.phase + dt * 1.5) % 1; }
  const stride = sp * duty / freq;
  if (sp > 0.05) t.mv.copy(st.vel).divideScalar(sp); else t.mv.copy(t.fwd);
  const fwdness = t.mv.dot(t.fwd);
  for (const side of [-1, 1]) {
    const n = side < 0 ? 'L' : 'R';
    t.Hj.set(side * D.hipJoint[0], D.hipJoint[1], 0).applyQuaternion(bn.pelvis.quaternion).multiplyScalar(s).add(t.hips);
    const ph = (st.phase + (side < 0 ? 0 : 0.5)) % 1;
    let off, lift, pitch;
    if (ph < duty) { const u = ph / duty; off = stride * (0.5 - u); lift = 0; pitch = -0.28 * smooth(0.7, 1, u); }
    else { const u = (ph - duty) / (1 - duty); off = stride * (-0.5 + smooth(0, 1, u)); lift = Math.sin(Math.PI * u) * (0.06 + 0.025 * Math.min(sp, 5)) * s; pitch = 0.25 * Math.sin(Math.PI * u) - 0.15 * (1 - u); }
    const am = st.amp;
    t.A.copy(t.hips).addScaledVector(t.right, side * (0.105 + 0.02 * crouch) * s).addScaledVector(t.fwd, (0.02 + 0.06 * crouch) * s).addScaledVector(t.mv, off * am);
    // [u6] feet on walkable ground: rest on the higher of heel / toe (no toes inside a stair riser); a swinging foot travels
    // from where it lifted off to the tread it will land on and clears whatever lies between (step, log, pad edge)
    const fs = st.ft || (st.ft = { L: { sw: false, g0: 0, g: 0 }, R: { sw: false, g0: 0, g: 0 } }), F = fs[n];
    const fl = 0.1 * s;
    const gF = GA ? Math.max(GA(t.A.x + t.fwd.x * fl, t.A.z + t.fwd.z * fl), GA(t.A.x - t.fwd.x * fl, t.A.z - t.fwd.z * fl)) : gHips;
    let fY2 = gF + D.ankle * s + lift * am;
    if (ph >= duty && am > 0.05 && GA) {
      const u = (ph - duty) / (1 - duty), rem = (1 - u) * (1 - duty) / freq;
      if (!F.sw) { F.sw = true; F.g0 = F.g; }
      const lx = t.A.x + t.mv.x * (stride * 0.5 - off) * am + st.vel.x * rem, lz = t.A.z + t.mv.z * (stride * 0.5 - off) * am + st.vel.z * rem;
      const gL = Math.max(GA(lx + t.fwd.x * fl, lz + t.fwd.z * fl), GA(lx - t.fwd.x * fl, lz - t.fwd.z * fl));
      const gM = GA((t.A.x + lx) / 2 + t.mv.x * 0.08, (t.A.z + lz) / 2 + t.mv.z * 0.08);
      const base = F.g0 + (gL - F.g0) * smooth(0.1, 0.8, u), top = Math.max(gF, gM, gL);
      const clear = Math.max(0, top + 0.07 - base) * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.15)), 0.6);
      fY2 = base + D.ankle * s + Math.max(lift * am, clear);
      fY2 = Math.max(fY2, gF + D.ankle * s);   // never through a tread
    } else { F.sw = false; F.g = gF; }
    t.A.y = fY2;
    if (airK > 0.001) {   // [u6] vault / hop: knees tuck up, the leading foot reaches over, the trailing one follows
      const lead = loco && loco.mode === 'vault' ? (side === loco.lead ? 1 : -1) : (side < 0 ? 1 : -1), lt = loco && loco.mode === 'vault' ? loco.t : 0.5;
      const legL = (D.thigh + D.shin) * s, reach = lead > 0 ? 0.24 * Math.sin(Math.PI * Math.min(1, lt * 1.3)) : -0.06 + 0.2 * smooth(0.45, 1, lt);
      const tx = t.hips.x + t.right.x * side * 0.12 * s + t.fwd.x * reach * s, tz = t.hips.z + t.right.z * side * 0.12 * s + t.fwd.z * reach * s;
      const tuckY = t.hips.y - legL * (lead > 0 ? 0.62 : 0.72) + D.ankle * s;
      t.A.x += (tx - t.A.x) * airK; t.A.z += (tz - t.A.z) * airK;
      t.A.y += (tuckY - t.A.y) * airK;
      if (GA) t.A.y = Math.max(t.A.y, GA(t.A.x, t.A.z) + D.ankle * s + 0.03);
    }
    t.pole.copy(t.fwd).addScaledVector(t.right, side * 0.18);
    ik2(t.Hj, t.A, t.pole, D.thigh * s, D.shin * s, t.K, t.A);
    t.a.subVectors(t.K, t.Hj); t.b.copy(t.pole).negate();
    setBone(bn['thigh' + n], t.Hj, t.a, t.b, s, s, s);
    t.a.subVectors(t.A, t.K);
    setBone(bn['shin' + n], t.K, t.a, t.b, s, s, s);
    const fy = yaw - side * 0.1;
    t.q.setFromAxisAngle(t.ay, fy).multiply(T_.q2.setFromAxisAngle(t.ax, pitch * am * (fwdness < -0.3 ? -0.6 : 1)));
    bn['foot' + n].position.copy(t.A); bn['foot' + n].quaternion.copy(t.q); bn['foot' + n].scale.set(s, s, s);
  }

  // ---- hands + arms
  for (const hand of ['left', 'right']) {
    const side = hand === 'left' ? -1 : 1, n = side < 0 ? 'L' : 'R', h = st.hand[hand];
    t.S.set(side * D.shoulder[0], D.shoulder[1] - D.chestY, D.shoulder[2]).multiplyScalar(s).applyQuaternion(bn.chest.quaternion).add(t.chestP);
    let state = handTarget(hand, t.hp.pos, t.hp.quat);
    if (state === 'idle') {   // not tracked: arm hangs at the side, palm inward
      t.hp.pos.copy(t.S).addScaledVector(t.up, -0.5 * s).addScaledVector(t.fwd, 0.06 * s).addScaledVector(t.right, side * 0.02);
      t.z.copy(t.up); t.y.copy(t.right).multiplyScalar(side); t.x.crossVectors(t.y, t.z);
      t.m.makeBasis(t.x, t.y, t.z); t.hp.quat.setFromRotationMatrix(t.m);
    }
    const srcKey = state === 'point' ? 'empty' : state;
    if (!h.has || reset) { h.pos.copy(t.hp.pos); h.quat.copy(t.hp.quat); h.has = true; h.blendT = 0; }
    else {
      if (srcKey !== h.src) { h.blendT = state === 'second' ? 0 : 0.14; if (state === 'second') h.snap = true; }   // [grip] the second hand is on the handle at once
      if (h.blendT > 0) { h.blendT -= dt; const k = 1 - Math.exp(-dt * 28); h.pos.lerp(t.hp.pos, k); h.quat.slerp(t.hp.quat, k); }
      else { h.pos.copy(t.hp.pos); h.quat.copy(t.hp.quat); }
    }
    h.src = srcKey;
    poseFingers(hand, state, dt);
    // arm IK
    t.W.copy(h.pos);
    let L1 = D.upper * s, L2 = D.fore * s;
    // [polish] the shoulder blade follows a reaching arm (up to 9 cm), then the arm itself gives a few %: never locked straight, never rubber
    t.d.subVectors(t.W, t.S); let dist = t.d.length(); const R0 = L1 + L2;
    const sh = 0.09 * s * smooth(0.78, 1.12, dist / R0); if (sh > 0) { t.b.copy(t.d).multiplyScalar(sh / dist); t.b.addScaledVector(t.right, -0.7 * t.b.dot(t.right)); t.S.add(t.b); dist = t.d.subVectors(t.W, t.S).length(); }   // forward and up, not into the chest
    const stretch = clamp(dist / (R0 * 0.985), 1, 1.22); L1 *= stretch; L2 *= stretch;
    // elbow pole: from the wrist orientation (forearm continues behind the wrist) + a natural down/out/back bias; the elbow swings
    // out to the side when the hand is raised or held close to the chest (not across the face, not into the ribs)
    const up = smooth(-0.12, 0.3, t.W.y - t.S.y), near = 1 - smooth(0.45, 0.85, dist / R0);
    t.a.set(0, 0, 1).applyQuaternion(h.quat).multiplyScalar(L2).add(t.W);           // where the elbow "wants" to be
    t.b.addVectors(t.S, t.W).multiplyScalar(0.5); t.a.sub(t.b);
    t.pole.copy(t.right).multiplyScalar(side * (0.45 + 0.75 * up + 0.45 * near)).addScaledVector(t.up, -0.6 + 0.2 * up).addScaledVector(t.back, 0.3 + 0.5 * smooth(0.25, 0.5, t.S.y - t.W.y));
    t.a.normalize().multiplyScalar(0.8 - 0.35 * up).add(t.pole.normalize()).normalize().applyAxisAngle(t.ay, -yaw);
    if (reset || !h.pl) (h.pl || (h.pl = V())).copy(t.a); else h.pl.lerp(t.a, 1 - Math.exp(-dt * 22));   // no elbow pops when the wrist rolls over
    t.a.copy(h.pl).applyAxisAngle(t.ay, yaw);
    ik2(t.S, t.W, t.a, L1, L2, t.E, t.end);
    for (let i = 0; i < 3; i++) {   // elbow too close to the head, or elbow / forearm inside the trunk: turn it out the short way
      t.x.subVectors(t.E, t.head); const dh = Math.max(0, 0.3 - t.x.length()); let q = 0; t.y.set(0, 0, 0);
      for (let j = 0; j < 2; j++) {
        t.K.lerpVectors(t.E, t.W, j * 0.35); const k = clamp((t.K.y - t.hips.y) / tl, -0.1, 1.02); t.x.copy(t.hips).addScaledVector(t.dir, k * tl); t.x.subVectors(t.K, t.x);
        const ex = t.x.dot(t.right) / 0.225, ez = t.x.dot(t.fwd) / 0.165, qq = Math.max(0, 1 - Math.hypot(ex, ez)); if (qq > q) { q = qq; t.y.copy(t.right).multiplyScalar(ex + side * 0.35).addScaledVector(t.fwd, ez * 1.2 + (j ? 0.15 : 0)).normalize(); }
      }
      if (dh <= 0 && q <= 0) break;
      t.a.normalize().addScaledVector(t.right, side * dh * 5).addScaledVector(t.up, -dh * 2).addScaledVector(t.y, q * 2.6);
      ik2(t.S, t.W, t.a, L1, L2, t.E, t.end);
    }
    // upper arm: Z = posterior (elbow tip side)
    t.b.subVectors(t.E, t.S); t.y.copy(t.b).normalize();
    t.pole.copy(t.W).sub(t.E); t.pole.addScaledVector(t.y, -t.pole.dot(t.y));   // forearm direction ⟂ upper = anterior
    if (t.pole.lengthSq() < 1e-6) t.pole.copy(t.fwd); t.pole.negate();
    setBone(bn['upper' + n], t.S, t.b, t.pole, s, s * stretch, s);
    // forearm roll: 60% toward the palm, from the upper arm's anterior
    t.a.subVectors(t.W, t.E);
    const fy = t.y.copy(t.a).normalize();
    t.c.copy(t.pole).addScaledVector(fy, -t.pole.dot(fy)).normalize();               // upper posterior, ⟂ forearm
    t.d.set(0, 1, 0).applyQuaternion(h.quat); t.d.addScaledVector(fy, -t.d.dot(fy));   // back of hand = -palm normal
    if (t.d.lengthSq() > 1e-6) { t.d.normalize(); t.x.copy(t.c).lerp(t.d, 0.6); if (t.x.lengthSq() < 1e-4) t.x.copy(t.d); } else t.x.copy(t.c);
    const fl = t.a.length() / (D.fore * s);
    setBone(bn['fore' + n], t.E, t.a, t.x, s, s * Math.max(fl, 0.5), s);
    bn['hand' + n].position.copy(h.pos); bn['hand' + n].quaternion.copy(h.quat); bn['hand' + n].scale.set(1, 1, 1);
  }
  B.mesh.updateMatrixWorld(true);
}

function info(inst = LOCAL) {
  const B = inst?.B, st = inst?.st; if (!B) return null;
  return { tris: B.tris, armor: inst.cur, style: B.style, yaw: st.yaw, speed: st.speed, amp: st.amp, phase: st.phase, Hs: st.Hs, hands: { left: st.hand.left.src, right: st.hand.right.src } };
}

/* ---------------- [u4] other players: the same body, driven by networked tracking ---------------- */
// const rb = game.body.createRemote({ armorId });  then every frame write rb.state (head/hands/holding/...) and call rb.update(dt).
// rb.state = { head:{pos,quat}, hands:{left|right:{connected, pos, quat, trigger, squeeze, point}}, holding, holderQuat, hasHolderQuat,
//              gripped, visible }.  rb.setArmor(id), rb.setWeapon(itemDef|null, upg, mainHand), rb.reset(), rb.dispose()
// [u5] 10-player LOD (Quest budget with 9 others in view): 0 = full body + real weapon (< 8 m, at most MAX_FULL nearest
// players), 1 = reduced body with the weapon merged in (1 draw call, 8-25 m or crowd overflow), 2 = far body (mitten fists,
// no finger bones, box weapon, posed at 1/3 rate, > 25 m). LOD switches cross-fade (complementary dither, no popping);
// frustum-culled players aren't posed or drawn; only the nearest MAX_SHADOW players cast shadows. Geometry is shared between
// players with the same armour/weapon (models.js cache). game.body.remoteStats() -> numbers for tests.
const LOD_NEAR = 8, LOD_FAR = 25, LOD_HYST = 1, MAX_FULL = 3, MAX_SHADOW = 2, SHADOW_D = 14, FADE_T = 0.35, VIS_D = 70;
const REMOTES = new Set(); let remoteSeq = 0, buildsThisFrame = 0, buildFrame = -1;
const _rank = [];
const byDist = (a, b) => a.dist - b.dist;
function manageRemotes() {   // once per frame (body.update, before net.js poses the remotes): pick LODs + shadow casters
  if (!REMOTES.size) return;
  _rank.length = 0;
  for (const inst of REMOTES) if (inst.alive && inst.inView) _rank.push(inst); else { inst.wantLod = inst.dist > LOD_FAR ? 2 : 1; inst.cast = false; }
  _rank.sort(byDist);
  let full = 0, sh = 0;
  for (const inst of _rank) {
    const d = inst.dist, cur = inst.lod;
    let w = d < LOD_NEAR + (cur === 0 ? LOD_HYST : -LOD_HYST) ? 0 : d > LOD_FAR + (cur === 2 ? -LOD_HYST * 2 : LOD_HYST * 2) ? 2 : 1;
    if (inst.full) { w = 0; full++; }   // [play] a rival in a duel: always the full body
    else if (api.forceLod != null) w = api.forceLod;   // tests
    else if (w === 0) { if (full >= MAX_FULL) w = 1; else full++; }
    inst.wantLod = w;
    inst.cast = w < 2 && d < SHADOW_D && sh < MAX_SHADOW; if (inst.cast) sh++;
  }
}
let _fr = null;
function viewFrustum() {
  if (!_fr) _fr = { f: new THREE.Frustum(), m: new THREE.Matrix4(), frame: -1, cam: V(), sph: new THREE.Sphere() };
  if (_fr.frame === game.frameNo) return _fr; _fr.frame = game.frameNo;
  const xr = game.renderer?.xr, cam = xr?.isPresenting ? xr.getCamera() : game.camera;
  cam.updateMatrixWorld?.(); if (cam !== game.camera) game.camera.updateMatrixWorld();
  _fr.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _fr.f.setFromProjectionMatrix(_fr.m);
  game.camera.getWorldPosition(_fr.cam);
  return _fr;
}
function copyPose(dst, src) {   // fading-out LOD mesh follows the active one (bones by name; finger bones only if both have them)
  for (const name in dst.bones) {
    const a = dst.bones[name], b = src.bones[name]; if (!b) continue;
    a.position.copy(b.position); a.quaternion.copy(b.quaternion); a.scale.copy(b.scale);
  }
  dst.mesh.updateMatrixWorld(true);
}
function createRemote(opts = {}) {
  const ONE = new THREE.Vector3(1, 1, 1);
  const hand = () => ({ connected: false, grip: true, pos: V(), quat: Q(), trigger: 0, squeeze: 0, a: 0, b: 0, point: false });
  const R = { head: { pos: V(), quat: Q() }, hands: { left: hand(), right: hand() }, holding: false, holderQuat: Q(), hasHolderQuat: false, gripped: false, front: false, visible: true };
  let armorId = opts.armorId ?? null, weapon = null, wKey = '', mainHand = 'right', offHand = 'left', twoHanded = false;
  const holder = new THREE.Group(); holder.name = 'remoteWeapon'; holder.visible = false; game.scene.add(holder);
  const holdingNow = () => !!weapon && R.holding;
  // hands grip the (possibly hidden, far-LOD) weapon: handTarget only needs holder.visible = "is holding"
  const holderProxy = { get visible() { return holdingNow(); } };
  const C = { get weapon() { return weapon; }, holder: holderProxy, get mainHand() { return mainHand; }, get offHand() { return offHand; }, get twoHanded() { return twoHanded; }, get gripped() { return R.gripped && twoHanded; } };
  const src = {
    remote: true, head: () => R.head, inp: (h) => R.hands[h], combat: () => C, armor: () => armorId, rigYaw: () => 0, hopY: () => 0,
    gripMatrix(h, out) { const x = R.hands[h]; return out.compose(x.pos, x.quat, ONE); }, pointing: (h) => !!R.hands[h].point,
  };
  const inst = { full: !!opts.full, B: null, Bs: [null, null, null], cur: undefined, dirty: true, st: newState(), src, remote: true, visible: true,
    idx: remoteSeq++, lod: -1, wantLod: 1, dist: 1e9, inView: true, cast: false, alive: true, fade: null, acc: 0 };
  REMOTES.add(inst);
  const tq = Q(), _wp = V(), _wq = Q(), _ws = V();
  const face = (opts.face | 0) % (opts.full ? 8 : 5);   // [vis] which of the five faces
  const keyFor = (lod) => (armorId ?? 'none') + '|h' + face + '|' + lod + (lod > 0 ? '|' + wKey : '');
  function dropLods() { for (let i = 0; i < 3; i++) { const b = inst.Bs[i]; if (b) { b.dispose(); inst.Bs[i] = null; } } inst.B = null; inst.fade = null; inst.lod = -1; }
  function getLod(lod, force) {   // built LOD body or null (at most one geometry build per frame unless forced)
    const k = keyFor(lod); let b = inst.Bs[lod];
    if (b && b.key === k) return b;
    if (buildFrame !== game.frameNo) { buildFrame = game.frameNo; buildsThisFrame = 0; }
    if (!force && buildsThisFrame > 0) return null;
    const M = game.models; if (!M?.buildPlayerBody) return null;
    try {
      buildsThisFrame++;
      const w = weapon;
      const nb = M.buildPlayerBody(armorId, { head: true, face, lod, cacheKey: k, weapon: lod > 0 && w && M.weaponLodParts ? () => M.weaponLodParts(w, lod) : null });
      nb.key = k; nb.mesh.name = 'remoteBody' + lod; nb.mesh.visible = false; game.scene.add(nb.mesh);
      if (b) b.dispose(); inst.Bs[lod] = nb; return nb;
    } catch (e) { console.error('[body] remote build failed', e); return null; }
  }
  function setFade(b, k, dir) { if (b?.lodFade) b.lodFade.set(k, dir); }
  function switchTo(lod, instant) {
    const nb = getLod(lod, instant || !inst.B); if (!nb) return false;   // not built yet: keep the current LOD this frame
    const old = inst.B;
    if (old && old !== nb) copyPose(nb, old);
    inst.B = nb; inst.cur = armorId;
    if (old && old !== nb && !instant) { inst.fade = { from: old, t: 0 }; }
    else { if (old && old !== nb) { old.mesh.visible = false; setFade(old, 1, 0); } inst.fade = null; setFade(nb, 1, 0); }
    if (inst.fade) { const of = inst.fade.from; setFade(of, 0, -1); setFade(nb, 0, 1); }
    inst.lod = lod; return true;
  }
  const self = {
    state: R, holder,
    get mesh() { return inst.B?.mesh || null; }, get weapon() { return weapon; }, get mainHand() { return mainHand; }, get lod() { return inst.lod; },
    setArmor(id) { id = id ?? null; if (id !== armorId) { armorId = id; dropLods(); inst.dirty = true; } },
    setWeapon(def, upg = 0, mh = 'right') {
      mainHand = mh === 'left' ? 'left' : 'right'; offHand = mainHand === 'right' ? 'left' : 'right';
      const key = def ? def.id + ':' + (upg | 0) : '';
      if (key === wKey) return; wKey = key;
      if (weapon) { holder.remove(weapon.group); try { weapon.dispose?.(); } catch (_) {} weapon = null; }
      if (inst.fade) { inst.fade.from.mesh.visible = false; setFade(inst.fade.from, 1, 0); setFade(inst.B, 1, 0); inst.fade = null; }
      for (const i of [1, 2]) { const b = inst.Bs[i]; if (b) { if (inst.B === b) { inst.B = null; inst.lod = -1; } b.dispose(); inst.Bs[i] = null; } }   // far LODs carry the weapon: rebuild
      twoHanded = false; if (!def) return;
      try { weapon = game.models?.buildWeapon?.(def, { upg: upg | 0 }) || null; } catch (e) { console.warn('[body] remote weapon', e); }
      if (!weapon?.group) { weapon = null; return; }
      const ti = game.data?.WEAPON_TYPES?.[def.type]; twoHanded = ti?.hands === 2;
      if (twoHanded && !weapon.secondGrip) weapon.secondGrip = new THREE.Vector3(0, def.type === 'spear' ? -0.35 : -0.2, 0);
      if (weapon.gripOffset) weapon.group.position.copy(weapon.gripOffset).negate();
      weapon.group.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.userData.castShadow = false; } });   // budget: no shadow pass for remote weapons
      holder.add(weapon.group);
    },
    reset() { inst.st.reset = true; },
    update(dt) {
      if (!inited) return;
      const fr = viewFrustum();
      inst.dist = fr.cam.distanceTo(R.head.pos);
      fr.sph.center.copy(R.head.pos); fr.sph.center.y -= 0.6; fr.sph.radius = 1.7;
      inst.inView = fr.f.intersectsSphere(fr.sph) || inst.dist < 2.5;
      const vis = R.visible !== false && inst.dist < VIS_D && inst.inView;
      // LOD choice (manageRemotes ranked everyone last frame); first frame: by distance
      let want = inst.full ? 0 : inst.lod < 0 ? (inst.dist < LOD_NEAR ? 0 : inst.dist > LOD_FAR ? 2 : 1) : inst.wantLod;
      if (!inst.B || want !== inst.lod) {
        if (!inst.B) { if (!switchTo(want, true) && !switchTo(2, true)) return; }
        else if (!inst.fade) switchTo(want, !vis);
      }
      if (inst.fade) {   // advance the cross-fade
        const f = inst.fade; f.t += dt; const k = Math.min(1, f.t / FADE_T);
        setFade(inst.B, k, 1); setFade(f.from, k, -1);
        if (k >= 1 || !vis) { f.from.mesh.visible = false; setFade(f.from, 1, 0); setFade(inst.B, 1, 0); inst.fade = null; }
      }
      const B0 = inst.B, M = B0.mesh;
      M.visible = vis; if (inst.fade) inst.fade.from.mesh.visible = vis;
      const cast = vis && inst.cast; if (M.castShadow !== cast) { M.castShadow = cast; M.userData.castShadow = cast; }
      if (inst.fade && inst.fade.from.mesh.castShadow) { inst.fade.from.mesh.castShadow = false; inst.fade.from.mesh.userData.castShadow = false; }
      // the real weapon only for the full LOD (during a fade: swaps at the half-way point)
      const holding = holdingNow();
      const realW = inst.lod === 0 ? !(inst.fade && inst.fade.t < FADE_T * 0.5) : !!(inst.fade && inst.fade.from.lod === 0 && inst.fade.t < FADE_T * 0.5);
      holder.visible = vis && holding && realW;
      inst.acc += dt;
      if (!vis) { if (inst.acc > 0.5) inst.acc = 0.5; return; }
      if (inst.lod === 2 && !inst.fade && (game.frameNo + inst.idx) % 3 !== 0) return;   // far: posed at 1/3 rate
      const sdt = inst.acc; inst.acc = 0;
      if (holding) {
        if (weapon.grips) weapon.secondGrip.copy(weapon.grips[R.front ? 1 : 0]);   // [polish]
        const mh = R.hands[mainHand];
        holder.position.copy(mh.pos);
        if (R.hasHolderQuat) holder.quaternion.copy(R.holderQuat); else holder.quaternion.copy(tq.copy(mh.quat).multiply(GRIP_Q));
        holder.updateMatrixWorld(true);
      }
      // merged weapon bone follows the held weapon (collapsed when not holding)
      for (const b of inst.fade ? [B0, inst.fade.from] : [B0]) {
        const wb = b.bones.weap; if (!wb) continue;
        if (holding) { weapon.group.matrixWorld.decompose(_wp, _wq, _ws); wb.position.copy(_wp); wb.quaternion.copy(_wq); wb.scale.set(1, 1, 1); }
        else wb.scale.set(0, 0, 0);
      }
      inst.cur = armorId;
      runInstance(inst, sdt);
      if (inst.fade) copyPose(inst.fade.from, B0);
    },
    info: () => ({ ...(info(inst) || {}), lod: inst.lod, dist: inst.dist, inView: inst.inView, cast: inst.cast, fading: !!inst.fade }),
    dispose() { inst.alive = false; REMOTES.delete(inst); if (weapon) { try { weapon.dispose?.(); } catch (_) {} } holder.removeFromParent(); dropLods(); },
  };
  return self;
}
function remoteStats() {
  const out = { n: 0, lod: [0, 0, 0], culled: 0, shadows: 0, tris: 0 };
  for (const inst of REMOTES) {
    out.n++; if (inst.lod >= 0) out.lod[inst.lod]++; if (!inst.inView) out.culled++;
    if (inst.B?.mesh.visible) { out.tris += inst.B.tris; if (inst.B.mesh.castShadow) out.shadows++; }
  }
  return out;
}
