// SwordSlash 27 — the 4 bosses (one per map).  See docs/CONTRACT.md section 2.
//
//   BOSSES.island  = Goblin King   (rec. level 5)
//   BOSSES.desert  = Sand Pharaoh  (rec. level 20)
//   BOSSES.snow    = Yeti King     (rec. level 40)
//   BOSSES.volcano = Fire Dragon   (rec. level 60)
//
// think() runs on the host only and keeps scratch data in b.mem.
// anim() runs everywhere and only reads b.state / b.stateT / b.t / b.hp / b.maxHp,
// so the bosses look the same for every player.
//
// Every attack is telegraphed with ctx.attack (delay 0.8–1.6 s). Each boss gets a
// "rage" roar when it first drops under 50% hp, then attacks faster with extra moves.

import { smoothTex, seeded } from './textures.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sm = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const seg = (t, a, b) => sm((t - a) / (b - a));
const lin = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const easeOut = t => 1 - (1 - t) * (1 - t);

// ---------------------------------------------------------------------------------
// shared texture cache (textures are not disposed with materials, so share them)
const TEX = {};
function tex(THREE, key, base, specks, repeat, opts = {}) {
  if (!TEX[key]) {
    let h = 7; for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 100000;
    TEX[key] = smoothTex(THREE, base, specks, { repeat, R: seeded(h + 11), ...opts });
  }
  return TEX[key];
}
// smooth stripes (horizontal bands along v), e.g. pharaoh headdress, dragon belly
function stripeTex(THREE, key, cols, n, repeat = [1, 1], vertical = false) {
  if (TEX[key]) return TEX[key];
  const c = document.createElement('canvas'); c.width = vertical ? 256 : 64; c.height = vertical ? 64 : 256;
  const g = c.getContext('2d');
  const bh = 256 / n;
  for (let i = 0; i < n; i++) {
    g.fillStyle = cols[i % cols.length];
    if (vertical) g.fillRect(i * bh, 0, bh + 1, 64); else g.fillRect(0, i * bh, 64, bh + 1);
  }
  // soften the edges a little
  g.globalAlpha = 0.35; g.filter = 'blur(2px)'; g.drawImage(c, 0, 0); g.filter = 'none'; g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8;
  t.repeat.set(repeat[0], repeat[1]);
  return (TEX[key] = t);
}

// ---------------------------------------------------------------------------------
// model building kit
function kit(THREE) {
  const mats = [];
  const M = (geo, material, parent, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m); return m;
  };
  const G = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); if (parent) parent.add(g); return g; };
  // unique material (core flashes these white when hit and disposes them)
  const U = (color, extra = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra }); mats.push(m); return m; };
  // glowing material we animate ourselves (NOT in mats: core resets emissive of mats every frame)
  const Glow = (color, emissive, intensity = 1, extra = {}) => new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: intensity, roughness: 0.4, ...extra });
  const S = (r, w = 22, h = 16) => new THREE.SphereGeometry(r, w, h);
  const Cap = (r, l, s = 14) => new THREE.CapsuleGeometry(r, l, 6, s);
  const Cyl = (rt, rb, h, s = 18, open = false) => new THREE.CylinderGeometry(rt, rb, h, s, 1, open);
  const Cone = (r, h, s = 12) => new THREE.ConeGeometry(r, h, s);
  // flat expanding "shockwave" ring on the ground (in g space, so it ignores bob/leap)
  const fx = (parent, color) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 56),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.07; m.visible = false; m.renderOrder = 2; parent.add(m); return m;
  };
  return { mats, M, G, U, Glow, S, Cap, Cyl, Cone, fx };
}
// show an expanding ring: p = 0..1 progress (hidden outside), centre (x,z) in g space
function fxSet(m, p, x, z, r0, r1, op = 0.85) {
  if (!(p > 0 && p < 1)) { m.visible = false; return; }
  m.visible = true; const r = r0 + (r1 - r0) * easeOut(p);
  m.scale.set(r, r, 1); m.position.x = x; m.position.z = z; m.material.opacity = op * (1 - p * p);
}

// ---------------------------------------------------------------------------------
// animation helpers (critically damped-ish smoothing toward target poses)
function k(dt, rate) { return 1 - Math.exp(-rate * dt); }
function rot(o, x, y, z, a) { o.rotation.x += (x - o.rotation.x) * a; o.rotation.y += (y - o.rotation.y) * a; o.rotation.z += (z - o.rotation.z) * a; }
function posY(o, y, a) { o.position.y += (y - o.position.y) * a; }
// local, smoothly advancing state timer (state is synced ~10x/s on clients)
function localT(P, b, dt) {
  if (P.ls !== b.state || b.stateT < P.lr - 0.05) { P.ls = b.state; P.st = b.stateT; }
  else P.st = clamp(Math.max(P.st + dt, b.stateT), b.stateT, b.stateT + 0.15);
  P.lr = b.stateT; P.tt = (P.tt || 0) + dt;
  return P.st;
}
const wrapA = a => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
const isP2 = b => b.hp < b.maxHp * 0.5;

// ---------------------------------------------------------------------------------
// shared host-side brain.  D = { speed, speed2, reach, turn, cd:[a,b], cd2:[a,b], roarT, rageT, atk:{...}, pick(I) }
// An attack: { start(b, I) -> duration, tick?(b, dt, I) }.  Attacks only use ctx.attack / ctx.spawnMinion
// and the queue (m.q) for staggered telegraphs.
function makeBrain(D) {
  function init(b) {
    b.state = 'roar'; b.stateT = 0;
    b.mem = Object.assign(b.mem || {}, { cd: 1.2, clock: 0, q: [], raged: 0, tid: null, last: '', dur: D.roarT, summons: 0, lastSum: -99 });
  }
  function set(b, I, name, dur) { I.ctx.setState(b, name); b.stateT = 0; b.mem.dur = dur; }
  function think(b, dt, ctx) {
    const m = b.mem || (b.mem = {});
    if (!m.q) init(b);
    // be robust whether or not the core advances b.t / b.stateT itself
    if (m.seenS === b.state && m.seenT === b.stateT) b.stateT += dt;
    if (m.seenBt === b.t) b.t += dt;
    m.clock += dt;
    const A = ctx.arena, P = ctx.players && ctx.players.length ? ctx.players : [{ id: '_', x: A.x, z: A.z }];
    let tgt = P.find(p => p.id === m.tid);
    if (!tgt) { tgt = nearest(P, b); m.tid = tgt.id; }
    const I = mkInfo(b, tgt, ctx, P, A, m);

    // staggered attacks
    for (let i = m.q.length - 1; i >= 0; i--) {
      const e = m.q[i];
      if (e.t > m.clock) continue;
      m.q.splice(i, 1);
      if (e.minion) { if (ctx.spawnMinion) { const p = clampPt(e.x, e.z, A, 3); ctx.spawnMinion(e.minion, p.x, p.z); } continue; }
      const a = { ...e.a };
      if (e.pid !== undefined) { const p = P.find(q => q.id === e.pid) || tgt; a.x = p.x; a.z = p.z; }
      ctx.attack(a);
    }

    const S = D.atk[b.state];
    if (b.state === 'roar' || b.state === 'rage') {
      turnTo(b, I.ang, D.turn * 0.5, dt);
      if (b.stateT >= m.dur) { set(b, I, 'idle', 0); m.cd = 0.6; }
    } else if (S) {
      if (S.tick) S.tick(b, dt, I, (n, d) => set(b, I, n, d));
      if (D.atk[b.state] === S && b.stateT >= m.dur) {
        set(b, I, 'idle', 0);
        const c = I.p2 ? D.cd2 : D.cd; m.cd = c[0] + ctx.rand() * (c[1] - c[0]);
      }
    } else {
      if (I.p2 && !m.raged) { m.raged = 1; set(b, I, 'rage', D.rageT); }
      else {
        m.cd -= dt;
        turnTo(b, I.ang, D.turn, dt);
        const face = Math.abs(angDiff(b.rotY, I.ang));
        const sp = (I.p2 ? D.speed2 : D.speed) * (face < 1.2 ? 1 : 0.25);
        let moving = false;
        if (I.d > D.reach) { const s = Math.min(sp * dt, I.d - D.reach); b.x += I.dx / I.d * s; b.z += I.dz / I.d * s; moving = true; }
        const want = moving ? 'walk' : 'idle';
        if (b.state !== want) set(b, I, want, 0);
        if (m.cd <= 0) {
          // pick a (possibly new) target each attack — makes multiplayer fights fun
          if (P.length > 1 && ctx.rand() < 0.5) { m.tid = P[Math.floor(ctx.rand() * P.length)].id; }
          const t2 = P.find(p => p.id === m.tid) || tgt;
          const I2 = mkInfo(b, t2, ctx, P, A, m);
          const list = D.pick(I2).map(([n, w]) => [n, n === m.last ? w * 0.3 : w]).filter(([, w]) => w > 0);
          let tot = 0; for (const [, w] of list) tot += w;
          let r = ctx.rand() * tot, name = list[0][0];
          for (const [n, w] of list) { r -= w; if (r <= 0) { name = n; break; } }
          m.last = name;
          set(b, I2, name, 2);
          m.dur = D.atk[name].start(b, I2);
        }
      }
    }
    clampBoss(b, A, 2.5);
    m.seenS = b.state; m.seenT = b.stateT; m.seenBt = b.t;
  }
  return { init, think, _brain: D };
}
function nearest(P, b) { let best = P[0], bd = 1e9; for (const p of P) { const d = (p.x - b.x) ** 2 + (p.z - b.z) ** 2; if (d < bd) { bd = d; best = p; } } return best; }
function mkInfo(b, tgt, ctx, P, A, m) {
  const dx = tgt.x - b.x, dz = tgt.z - b.z, d = Math.hypot(dx, dz) || 0.001;
  return { b, tgt, dx, dz, d, ang: Math.atan2(dx, dz), p2: isP2(b), ctx, P, A, m };
}
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; }
function turnTo(b, ang, rate, dt) { const d = angDiff(b.rotY, ang); b.rotY += clamp(d, -rate * dt, rate * dt); if (b.rotY > Math.PI) b.rotY -= TAU; if (b.rotY < -Math.PI) b.rotY += TAU; }
function clampPt(x, z, A, margin) {
  const dx = x - A.x, dz = z - A.z, d = Math.hypot(dx, dz), R = Math.max(1, A.r - margin);
  return d > R ? { x: A.x + dx / d * R, z: A.z + dz / d * R } : { x, z };
}
function clampBoss(b, A, margin) { const p = clampPt(b.x, b.z, A, margin); b.x = p.x; b.z = p.z; }
// how far we can travel from (x,z) along unit (ux,uz) and stay inside arena r - margin
function roomAlong(x, z, ux, uz, A, margin) {
  const px = x - A.x, pz = z - A.z, R = Math.max(1, A.r - margin);
  const bb = px * ux + pz * uz, c = px * px + pz * pz - R * R, disc = bb * bb - c;
  return disc <= 0 ? 0 : Math.max(0, -bb + Math.sqrt(disc));
}
// attack helpers
const circ = (I, x, z, r, delay, dmg) => I.ctx.attack({ kind: 'circle', x, z, r, delay, dmg });
const ring = (I, x, z, r, r2, delay, dmg) => I.ctx.attack({ kind: 'ring', x, z, r, r2, delay, dmg });
const later = (I, t, a, pid) => I.m.q.push({ t: I.m.clock + t, a, pid });
const front = (b, dist) => ({ x: b.x + Math.sin(b.rotY) * dist, z: b.z + Math.cos(b.rotY) * dist });
const face = (b, I) => { b.rotY = I.ang; };
function randInArena(I, margin) {
  const a = I.ctx.rand() * TAU, r = Math.sqrt(I.ctx.rand()) * (I.A.r - margin);
  return { x: I.A.x + Math.cos(a) * r, z: I.A.z + Math.sin(a) * r };
}
// a charge: circles along the path, timed so each one goes off as the boss runs through it.
// returns run time; boss motion is done by chargeTick.
function chargeStart(b, I, { wind, speed, maxLen, step, r, dmg }) {
  face(b, I);
  const ux = Math.sin(b.rotY), uz = Math.cos(b.rotY);
  const L = Math.max(4, Math.min(maxLen, roomAlong(b.x, b.z, ux, uz, I.A, 3)));
  Object.assign(I.m, { cx: b.x, cz: b.z, ux, uz, L, cs: speed, cw: wind });
  const n = Math.floor(L / step);
  for (let i = 0; i <= n; i++) {
    const s = Math.min(L, i * step + 0.8);
    later(I, wind - 1.0 + (i * step) / speed, { kind: 'circle', x: b.x + ux * s, z: b.z + uz * s, r, delay: 1.0, dmg });
  }
  return wind + L / speed + 0.2;
}
function chargeTick(b, I, endState, endDur, go) {
  const m = I.m, s = b.stateT - m.cw;
  if (s <= 0) return;
  const dist = Math.min(m.L, s * m.cs);
  b.x = m.cx + m.ux * dist; b.z = m.cz + m.uz * dist;
  if (dist >= m.L) go(endState, endDur);
}

// =================================================================================
// 1. GOBLIN KING  (island)
// =================================================================================
const KING = {
  name: 'Goblin King', level: 5,
  hp: 1500, xp: 600, coins: [80, 120],
  drops: { rolls: 4, table: [['gem', 26], ['crown', 10], ['ring', 18], ['horn', 12], ['dagger', 8], ['bigpot', 18], ['pot', 10], ['kingcrown', 7]] },
  r: 1.6, h: 4.5,
  build(THREE, mat) {
    const { mats, M, G, U, Glow, S, Cap, Cyl, Cone, fx } = kit(THREE);
    const g = new THREE.Group(), root = G(g);
    const skin = U('#ffffff', { map: tex(THREE, 'gk-skin', '#74b23f', ['#5e9a30', '#8ccb55', '#669f36'], [2, 2]), roughness: 0.7 });
    const pants = U('#6b4a2b'), robe = U('#c4243a', { side: THREE.DoubleSide, roughness: 0.6 });
    const belly = mat('#a8d870'), dark = mat('#3a1414'), white = mat('#ffffff'), tooth = mat('#fff4d6');
    const fur = mat('#f6f0e2'), spot = mat('#1c1c1c'), gold = mat('#ffc933', { metalness: 0.45, roughness: 0.35 });
    const wood = mat('#7a4b25'), band = mat('#4b2e16'), brow = mat('#2f5a1a'), nose = mat('#66a336');
    const ruby = mat('#ff2b4a', { metalness: 0.3, roughness: 0.2 }), sapph = mat('#3aa0ff', { metalness: 0.3, roughness: 0.2 });
    const pupil = Glow('#1b0d00', '#ff2200', 0);
    // legs
    const legs = [];
    for (const sx of [-1, 1]) {
      const L = G(root, sx * 0.55, 1.3, 0);
      M(Cap(0.36, 0.5), pants, L, 0, -0.5, 0);
      M(S(0.42), skin, L, 0, -1.08, 0.2, 0, 0, 0, 1, 0.55, 1.45);
      legs.push(L);
    }
    // torso
    const torso = G(root, 0, 1.3, 0);
    M(S(1.15, 30, 22), skin, torso, 0, 0.8, 0, 0, 0, 0, 1.05, 0.95, 0.95);
    M(S(0.85, 24, 16), belly, torso, 0, 0.62, 0.5, 0, 0, 0, 1, 1, 0.75);
    M(Cyl(1.08, 1.08, 0.26, 28), band, torso, 0, 0.22, 0, 0, 0, 0, 1, 1, 0.9);
    M(new THREE.BoxGeometry(0.42, 0.34, 0.12), gold, torso, 0, 0.22, 1.0);
    M(new THREE.CylinderGeometry(0.95, 1.55, 2.6, 24, 1, true, Math.PI * 0.5 - 0.35, Math.PI + 0.7), robe, torso, 0, 0.42, -0.05);
    M(new THREE.TorusGeometry(0.82, 0.28, 12, 28), fur, torso, 0, 1.68, -0.02, Math.PI / 2);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU;
      M(S(0.06, 8, 6), spot, torso, Math.cos(a) * 0.82, 1.9, Math.sin(a) * 0.82 - 0.02);
    }
    M(Cyl(0.26, 0.26, 0.08, 20), gold, torso, 0, 1.2, 1.04, Math.PI / 2 - 0.35);
    M(S(0.11, 12, 8), ruby, torso, 0, 1.21, 1.09);
    // head
    const head = G(torso, 0, 1.98, 0.1);
    M(S(0.75, 28, 20), skin, head, 0, 0, 0, 0, 0, 0, 1.12, 0.95, 1);
    for (const sx of [-1, 1]) {
      M(Cone(0.3, 1.35, 14), skin, head, sx * 1.22, 0.32, -0.08, 0, 0, -sx * 1.2, 1, 1, 0.55);
      M(Cone(0.18, 0.95, 12), mat('#e59a8f'), head, sx * 1.16, 0.3, 0.0, 0, 0, -sx * 1.2, 1, 1, 0.3);
      M(S(0.2, 16, 12), white, head, sx * 0.3, 0.18, 0.6, 0, 0, 0, 1, 1.1, 0.65);
      M(S(0.1, 12, 8), pupil, head, sx * 0.29, 0.16, 0.73);
      M(new THREE.BoxGeometry(0.4, 0.1, 0.14), brow, head, sx * 0.31, 0.43, 0.62, 0, 0, sx * 0.38);
      M(Cone(0.075, 0.28, 8), tooth, head, sx * 0.26, -0.24, 0.73, 0.15);
    }
    M(S(0.24, 16, 12), nose, head, 0, -0.04, 0.82, 0.35, 0, 0, 0.9, 0.85, 1.7);
    M(S(0.34, 20, 12), dark, head, 0, -0.38, 0.55, 0, 0, 0, 1.4, 0.42, 0.5);
    const crown = G(head, 0.05, 0.6, -0.02); crown.rotation.z = -0.13;
    M(new THREE.CylinderGeometry(0.52, 0.47, 0.36, 24, 1, true), mat('#ffc933', { metalness: 0.45, roughness: 0.35, side: THREE.DoubleSide }), crown, 0, 0.12, 0);
    M(new THREE.TorusGeometry(0.5, 0.05, 8, 26), gold, crown, 0, -0.04, 0, Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      M(Cone(0.12, 0.42, 6), gold, crown, Math.sin(a) * 0.48, 0.5, Math.cos(a) * 0.48);
      M(S(0.07, 10, 8), gold, crown, Math.sin(a) * 0.48, 0.74, Math.cos(a) * 0.48);
      M(S(0.075, 10, 8), i % 2 ? sapph : ruby, crown, Math.sin(a) * 0.52, 0.12, Math.cos(a) * 0.52);
    }
    // arms (armL at +x, armR at -x: model faces +z so its right hand is at -x)
    const arms = [];
    for (const sx of [1, -1]) {
      const A = G(torso, sx * 1.12, 1.45, 0);
      M(S(0.42, 18, 14), robe, A, 0, 0, 0);
      M(Cap(0.27, 0.62), skin, A, 0, -0.6, 0);
      M(new THREE.TorusGeometry(0.29, 0.08, 8, 18), gold, A, 0, -0.92, 0, Math.PI / 2);
      M(S(0.37, 18, 14), skin, A, 0, -1.2, 0);
      arms.push(A);
    }
    const [armL, armR] = arms;
    // big spiked club in the right hand
    const club = G(armR, 0, -1.2, 0.05); club.rotation.x = -1.0;
    M(Cyl(0.13, 0.36, 2.1, 14).translate(0, -1.05, 0), wood, club);
    M(new THREE.TorusGeometry(0.2, 0.05, 8, 16), band, club, 0, -0.55, 0, Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const a = (i / 5) * TAU + (i > 4 ? 0.6 : 0), y = i > 4 ? -1.85 : -1.45, rr = i > 4 ? 0.36 : 0.3;
      const sp = M(Cone(0.07, 0.26, 6), mat('#d8d4cc', { metalness: 0.5 }), club, Math.cos(a) * rr, y, Math.sin(a) * rr);
      sp.lookAt(new THREE.Vector3(Math.cos(a) * 3, y, Math.sin(a) * 3)); sp.rotateX(Math.PI / 2);
    }
    // bomb in left hand (only visible while throwing)
    const bomb = G(armL, 0, -1.45, 0.1);
    M(S(0.3, 16, 12), mat('#2b2b33', { metalness: 0.4, roughness: 0.4 }), bomb);
    M(Cyl(0.04, 0.04, 0.22, 6), mat('#c9a36a'), bomb, 0, 0.32, 0);
    M(S(0.07, 8, 6), Glow('#ffdd55', '#ff9900', 2), bomb, 0, 0.45, 0);
    bomb.visible = false;
    const fxA = fx(g, '#fff1c4'), fxB = fx(g, '#d9b37a');
    return { g, mats, parts: { root, torso, head, legs, armL, armR, club, bomb, pupil, fxA, fxB } };
  },
  anim(b, view, dt) {
    const P = view.parts, T = localT(P, b, dt), tt = P.tt, p2 = isP2(b);
    let y = 0, sq = 1, lean = 0, roll = 0, twist = 0, hx = 0, hz = 0;
    let aLx = -0.15, aLz = 0.42, aRx = -0.35, aRz = -0.42, lL = 0, lR = 0, rate = 9, bomb = false;
    let fa = 0, faZ = 0, faR = [0, 0], fb = 0;
    switch (b.state) {
      case 'walk': {
        const ph = tt * (p2 ? 7.5 : 6);
        lL = Math.sin(ph) * 0.55; lR = -lL; aLx = -Math.sin(ph) * 0.35; aRx = -0.35 + Math.sin(ph) * 0.25;
        y = Math.abs(Math.cos(ph)) * 0.12; roll = Math.sin(ph) * 0.07; break;
      }
      case 'roar': case 'rage': {
        const s = seg(T, 0.2, 0.6);
        lean = -0.25 * s; hx = -0.45 * s; aLz = 0.42 + 0.9 * s; aRz = -0.42 - 0.9 * s; aLx = aRx = -0.6 * s;
        if (T > 0.6 && T < 1.7) { roll = Math.sin(tt * 30) * 0.03; hz = Math.sin(tt * 24) * 0.08; }
        break;
      }
      case 'slam': {
        if (T < 0.85) { const s = sm(T / 0.8); aRx = -3.3 * s; aRz = -0.2; aLx = -0.8 * s; lean = -0.22 * s; hx = -0.2 * s; rate = 10; }
        else if (T < 1.45) { aRx = -0.85; aRz = -0.15; aLx = -0.3; lean = 0.42; y = -0.18; rate = 28; hx = 0.25; }
        fa = lin(T, 1.0, 1.55); faZ = 3.0; faR = [0.6, 3.0];
        break;
      }
      case 'stomp': {
        if (T < 0.95) { const s = sm(T / 0.75); lL = -1.15 * s; lean = -0.15 * s; roll = -0.12 * s; aLx = aRx = -2.3 * s; aLz = 0.7; aRz = -0.7; y = 0.12 * s; }
        else if (T < 1.5) { lL = 0.05; y = -0.2; sq = 0.9; aLx = aRx = -0.4; lean = 0.15; rate = 30; }
        fa = lin(T, 1.1, 1.75); faR = [2.4, 9]; fb = lin(T, 1.1, 1.4);
        break;
      }
      case 'throw': {
        const n = p2 ? 5 : 3;
        if (T < n * 0.35) {
          const c = (T % 0.35) / 0.35;
          aLx = c < 0.5 ? 1.0 : -2.1; aLz = 0.3; bomb = c < 0.55; twist = c < 0.5 ? 0.25 : -0.25; rate = 22;
        }
        break;
      }
      case 'charge': {
        if (T < 1.0) { lean = 0.32; hx = 0.2; aLx = aRx = 0.7; const s = Math.sin(tt * 14); lL = s > 0 ? -0.3 + s * 0.5 : 0; y = -0.1; }
        else { const ph = tt * 15; lL = Math.sin(ph) * 0.95; lR = -lL; lean = 0.45; aLx = 0.9; aRx = 0.6; y = Math.abs(Math.cos(ph)) * 0.22; rate = 20; }
        break;
      }
      case 'skid': lean = -0.25; lL = lR = -0.45; aLx = -0.6; aRx = -0.8; y = -0.1; rate = 8; break;
      case 'summon': {
        aRx = -2.9; aRz = -0.3 + Math.sin(tt * 9) * 0.3; aLx = -1.4; aLz = 0.9; hx = -0.35;
        y = T > 0.8 && T < 1.1 ? 0.35 : 0; rate = 10; fb = lin(T, 0.9, 1.4); faR = [0.5, 4];
        break;
      }
      case 'leap': {
        if (T < 0.4) { y = -0.45 * sm(T / 0.4); sq = 0.85; aLx = aRx = 0.8; lean = 0.3; rate = 14; }
        else if (T < 1.4) { const s = (T - 0.4) / 1.0; y = 5 * 4 * s * (1 - s); aLx = aRx = -2.6; aLz = 0.9; aRz = -0.9; lL = lR = -0.8; rate = 40; }
        else if (T < 1.8) { y = -0.35; sq = 0.82; aLx = aRx = -0.3; lean = 0.25; rate = 30; }
        fa = lin(T, 1.4, 1.95); faR = [0.8, 3.4];
        break;
      }
      default: { // idle
        sq = 1 + Math.sin(tt * 2.2) * 0.025; aRx = -0.35 + Math.sin(tt * 2.2) * 0.05; hz = Math.sin(tt * 0.9) * 0.08;
      }
    }
    const a = k(dt, rate), al = b.state === 'leap' ? 1 : a;
    posY(P.root, y, al);
    const s = P.root.scale.y + (sq - P.root.scale.y) * a; P.root.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
    rot(P.torso, lean, twist, roll, a);
    rot(P.head, hx, 0, hz, a);
    rot(P.armL, aLx, 0, aLz, a); rot(P.armR, aRx, 0, aRz, a);
    rot(P.legs[0], lR, 0, 0, a); rot(P.legs[1], lL, 0, 0, a);
    P.bomb.visible = bomb;
    fxSet(view.parts.fxA, fa, 0, faZ, faR[0], faR[1]);
    fxSet(view.parts.fxB, fb, 0, 0, 0.5, 5, 0.6);
    P.pupil.emissiveIntensity = p2 ? 1.6 + Math.sin(tt * 8) * 0.6 : 0;
  },
};
Object.assign(KING, makeBrain({
  speed: 2.2, speed2: 2.9, reach: 3.6, turn: 2.6, cd: [1.4, 2.2], cd2: [0.7, 1.2], roarT: 2.0, rageT: 2.0,
  atk: {
    slam: { start(b, I) { face(b, I); const f = front(b, 3.0); circ(I, f.x, f.z, 2.8, 1.0, 22); return 1.9; } },
    stomp: { start(b, I) { ring(I, b.x, b.z, 2.5, 9, 1.1, 16); return 1.9; } },
    throw: {
      start(b, I) {
        face(b, I); const n = I.p2 ? 5 : 3;
        for (let i = 0; i < n; i++) {
          const p = I.P[(I.P.indexOf(I.tgt) + i) % I.P.length];
          later(I, i * 0.35 + 0.15, { kind: 'circle', r: I.p2 ? 2.2 : 2.0, delay: 1.0, dmg: 18 }, p.id);
        }
        return n * 0.35 + 1.0;
      },
      tick(b, dt, I) { turnTo(b, I.ang, 3, dt); },
    },
    charge: {
      start(b, I) { chargeStart(b, I, { wind: 1.0, speed: 9, maxLen: 16, step: 2.0, r: 1.9, dmg: 20 }); return 6; },
      tick(b, dt, I, go) { chargeTick(b, I, 'skid', 0.7, go); },
    },
    skid: { start() { return 0.7; } },
    summon: {
      start(b, I) {
        const m = I.m; m.summons++; m.lastSum = m.clock;
        const list = I.p2 ? ['goblin', 'slime'] : ['goblin', 'goblin'];
        list.forEach((t, i) => {
          const a = b.rotY + (i - (list.length - 1) / 2) * 1.1;
          m.q.push({ t: m.clock + 0.9, minion: t, x: b.x + Math.sin(a) * 3, z: b.z + Math.cos(a) * 3 });
        });
        return 1.8;
      },
    },
    leap: {
      start(b, I) {
        face(b, I); const d = clampPt(I.tgt.x, I.tgt.z, I.A, 3);
        Object.assign(I.m, { sx: b.x, sz: b.z, ex: d.x, ez: d.z });
        circ(I, d.x, d.z, 3.2, 1.4, 24); return 2.1;
      },
      tick(b, dt, I) { const s = lin(b.stateT, 0.4, 1.4), m = I.m; b.x = m.sx + (m.ex - m.sx) * s; b.z = m.sz + (m.ez - m.sz) * s; },
    },
  },
  pick(I) {
    const near = I.d < 5.5, p2 = I.p2, m = I.m;
    const canSum = m.summons < 3 && m.clock - m.lastSum > 16;
    return [
      ['slam', near ? 5 : 0.4], ['stomp', near ? 3 : 0.4], ['throw', near ? 1 : 3], ['charge', near ? 0.3 : 2.5],
      ['leap', p2 ? (near ? 1 : 2.5) : (near ? 0 : 0.8)], ['summon', canSum ? (p2 ? 2 : 1.2) : 0],
    ];
  },
}));

// =================================================================================
// 2. SAND PHARAOH  (desert)
// =================================================================================
const PHARAOH = {
  name: 'Sand Pharaoh', level: 20,
  hp: 3000, xp: 1500, coins: [200, 300],
  drops: { rolls: 4, table: [['gem', 26], ['crown', 16], ['ring', 14], ['bigpot', 22], ['pot', 8], ['pharaohmask', 8]] },
  r: 1.4, h: 6.0,
  build(THREE, mat) {
    const { mats, M, G, U, Glow, S, Cap, Cyl, Cone, fx } = kit(THREE);
    const g = new THREE.Group(), root = G(g, 0, 0.9, 0);
    const wrap = U('#ffffff', { map: stripeTex(THREE, 'ph-wrap', ['#efe4c8', '#ddcda6', '#f4ecd6', '#d6c59c'], 12, [1, 1]), roughness: 0.9 });
    root.scale.setScalar(1.15);
    const goldU = U('#ffd04a', { metalness: 0.45, roughness: 0.35 });
    const gold = mat('#ffd04a', { metalness: 0.45, roughness: 0.35 });
    const lapis = mat('#1f4fb5', { metalness: 0.3, roughness: 0.35 });
    const stripes = U('#ffffff', { map: stripeTex(THREE, 'ph-nemes', ['#ffd04a', '#2456c8'], 14), metalness: 0.3, roughness: 0.35, side: THREE.DoubleSide });
    const black = mat('#141414');
    const eye = Glow('#bff9ff', '#38e6ff', 2.2);
    const gem = Glow('#7ff3ff', '#22d6ff', 1.5, { metalness: 0.2 });
    const sandT = tex(THREE, 'ph-sand', '#e0bf7d', ['#c9a35c', '#f0d9a2', '#b98f4a'], [3, 1], { rMin: 3, rMax: 12 });
    const sand = new THREE.MeshStandardMaterial({ map: sandT, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, roughness: 1 });
    // swirling sand tornado he floats on (on g: ignores hover)
    const swirl = G(g);
    const tw1 = M(new THREE.CylinderGeometry(0.55, 1.8, 1.8, 24, 4, true), sand, swirl, 0, 0.9, 0);
    const tw2 = M(new THREE.CylinderGeometry(0.4, 1.25, 1.5, 20, 3, true), sand, swirl, 0, 0.85, 0);
    const tw3 = M(new THREE.TorusGeometry(1.75, 0.16, 8, 32), sand, swirl, 0, 0.12, 0, Math.PI / 2);
    for (const m of [tw1, tw2, tw3]) m.castShadow = false;
    const grains = G(swirl);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      M(S(0.09 + (i % 3) * 0.04, 8, 6), mat('#d9b470'), grains, Math.cos(a) * (1.2 + (i % 4) * 0.25), 0.2 + (i % 5) * 0.35, Math.sin(a) * (1.2 + (i % 4) * 0.25));
    }
    // robe (tapers into the sand)
    M(Cyl(0.78, 0.4, 1.7, 22), wrap, root, 0, 1.35, 0);
    M(new THREE.BoxGeometry(0.5, 1.25, 0.08), stripes, root, 0, 1.45, 0.66, -0.12);
    M(new THREE.TorusGeometry(0.78, 0.1, 10, 28), goldU, root, 0, 2.2, 0, Math.PI / 2);
    const kilt = stripeTex(THREE, 'ph-kilt', ['#ffd04a', '#2456c8', '#ffd04a', '#f4ecd6'], 40, [1, 1], true);
    M(Cyl(0.8, 1.0, 0.8, 30, true), U('#ffffff', { map: kilt, side: THREE.DoubleSide, roughness: 0.5 }), root, 0, 1.78, 0);
    M(new THREE.CylinderGeometry(0.9, 1.25, 3.0, 22, 1, true, Math.PI * 0.5 - 0.25, Math.PI + 0.5), U('#1f3f9a', { side: THREE.DoubleSide, roughness: 0.6 }), root, 0, 1.95, -0.08);
    M(Cyl(0.84, 0.74, 1.25, 22), wrap, root, 0, 2.85, 0);
    // big collar
    const cols = [[1.2, gold], [1.03, lapis], [0.86, gold], [0.7, lapis]];
    cols.forEach(([r, m], i) => M(Cyl(r, r + 0.04, 0.12, 32), m, root, 0, 3.42 + i * 0.07, 0));
    // head
    const head = G(root, 0, 4.08, 0);
    M(S(0.48, 24, 18), goldU, head, 0, 0, 0.02, 0, 0, 0, 0.9, 1.1, 0.95);
    M(new THREE.SphereGeometry(0.6, 26, 16, Math.PI - 0.55, Math.PI + 1.1, 0, Math.PI * 0.62), stripes, head, 0, 0.1, -0.06, 0, 0, 0, 1.08, 1.05, 1.05);
    M(new THREE.TorusGeometry(0.55, 0.05, 8, 26), gold, head, 0, 0.22, -0.02, Math.PI / 2 - 0.15);
    for (const sx of [-1, 1]) {
      M(new THREE.BoxGeometry(0.34, 1.25, 0.14), stripes, head, sx * 0.5, -0.62, 0.1, 0, 0, sx * 0.1);
      M(new THREE.BoxGeometry(0.28, 0.08, 0.05), black, head, sx * 0.19, 0.09, 0.44, 0, 0, sx * -0.1);
      M(S(0.09, 12, 8), eye, head, sx * 0.18, 0.06, 0.43, 0, 0, 0, 1.6, 0.75, 0.5);
    }
    M(Cyl(0.25, 0.14, 0.9, 12), stripes, head, 0, -0.55, -0.48, 0.25);
    M(Cone(0.06, 0.22, 8), gold, head, 0, -0.04, 0.5, Math.PI / 2 - 0.3);
    M(Cyl(0.08, 0.11, 0.48, 10), stripes, head, 0, -0.66, 0.28, 0.35);
    M(Cyl(0.05, 0.05, 0.25, 8), gold, head, 0, 0.6, 0.48, 0.3);
    M(S(0.08, 10, 8), gold, head, 0, 0.74, 0.52);
    // arms
    const arms = [];
    for (const sx of [1, -1]) {
      const A = G(root, sx * 0.98, 3.22, 0);
      M(S(0.36, 16, 12), wrap, A);
      M(Cap(0.2, 0.75), wrap, A, 0, -0.55, 0);
      M(Cyl(0.25, 0.25, 0.28, 16), goldU, A, 0, -0.95, 0);
      M(S(0.22, 14, 10), wrap, A, 0, -1.25, 0);
      arms.push(A);
    }
    const [armL, armR] = arms;
    // staff (we keep it near-upright by counter-rotating against the arm)
    const staff = G(armR, 0, -1.25, 0.08);
    M(Cyl(0.07, 0.07, 4.2, 10).translate(0, 0.5, 0), gold, staff);
    M(new THREE.TorusGeometry(0.28, 0.07, 10, 20), gold, staff, 0, 3.0, 0);
    M(new THREE.BoxGeometry(0.75, 0.12, 0.12), gold, staff, 0, 2.62, 0);
    M(S(0.2, 16, 12), gem, staff, 0, 3.0, 0);
    M(Cone(0.1, 0.3, 8), gold, staff, 0, -1.75, 0, Math.PI);
    // magic orb in left hand
    const orb = M(S(0.3, 18, 12), Glow('#a6f6ff', '#30d8ff', 2.5, { transparent: true, opacity: 0.85 }), armL, 0, -1.55, 0.1);
    orb.castShadow = false; orb.scale.setScalar(0.01);
    const fxA = fx(g, '#ffe2a6'), fxB = fx(g, '#f0c070');
    return { g, mats, parts: { root, swirl, tw1, tw2, tw3, grains, head, armL, armR, staff, orb, eye, gem, fxA, fxB } };
  },
  anim(b, view, dt) {
    const P = view.parts, T = localT(P, b, dt), tt = P.tt, p2 = isP2(b);
    let y = 0.9 + Math.sin(tt * 1.6) * 0.15, spin = 0, lean = 0, hx = 0;
    let aLx = -0.25, aLz = 0.3, aRx = -0.45, aRz = -0.25, staffA = 0, orb = 0.01, rate = 8, swirlS = 1, swirlSpd = 1, vis = true;
    let fa = 0, faZ = 0, faR = [0, 0], fb = 0, fbR = [0.5, 3.5];
    switch (b.state) {
      case 'walk': lean = 0.14; aLx = -0.1 + Math.sin(tt * 3) * 0.15; swirlSpd = 1.6; break;
      case 'roar': case 'rage': {
        const s = seg(T, 0.1, 0.6); aLx = aRx = -2.5 * s; aLz = 0.5; aRz = -0.5; hx = -0.35 * s; y += 0.6 * s; swirlS = 1 + 0.5 * s; swirlSpd = 3; orb = s;
        break;
      }
      case 'staff': {
        if (T < 0.85) { const s = sm(T / 0.8); aRx = -2.5 * s; staffA = -0.5 * s; lean = -0.15 * s; y += 0.3 * s; }
        else if (T < 1.5) { aRx = -1.3; staffA = 2.0; lean = 0.35; y -= 0.2; rate = 26; }
        fa = lin(T, 1.0, 1.55); faZ = 3.0; faR = [0.5, 3.0];
        break;
      }
      case 'burst': {
        const pump = Math.sin(T * TAU * 2) * 0.15;
        aLx = -2.6 + pump; aLz = 0.45; aRx = -2.2 - pump; aRz = -0.4; staffA = 0.2; hx = -0.2; orb = 1; y += 0.4; swirlSpd = 2.5; rate = 12;
        break;
      }
      case 'nova': {
        if (T < 1.3) { const s = sm(T / 1.0); aLz = -0.4 * s + 0.3 * (1 - s); aRz = 0.4 * s - 0.25 * (1 - s); aLx = aRx = -1.3 * s; y += 1.0 * s; spin = T * T * 5; orb = s; swirlS = 1 + 0.4 * s; swirlSpd = 1 + 4 * s; }
        else { aLz = 1.5; aRz = -1.5; aLx = aRx = -0.2; y += 0.6; spin = 1.69 * 5; rate = 24; hx = -0.3; }
        fa = lin(T, 1.3, 1.95); faR = [2.5, 10.5];
        break;
      }
      case 'sink': {
        let d = 0;
        if (T < 0.9) d = sm(T / 0.9); else if (T < 1.3) d = 1; else d = 1 - sm((T - 1.3) / 0.5);
        y = y * (1 - d) - 6.5 * d; spin = T * 9; aLx = aRx = -2.6 * (T > 1.3 ? 1 : 0.3); aLz = 0.6; aRz = -0.6;
        swirlS = T > 0.7 && T < 1.4 ? 0.01 : 1 + 0.6 * d; swirlSpd = 5; vis = y > -6; rate = 30;
        fb = lin(T, 1.6, 2.1); fbR = [0.8, 3.6];
        break;
      }
      case 'pillars': {
        if (T < 0.65) { const s = sm(T / 0.6); aLx = aRx = -2.7 * s; aLz = 0.3; aRz = -0.3; y += 0.6 * s; staffA = -0.3; }
        else { aLx = aRx = -0.9; lean = 0.45; y -= 0.25; staffA = 2.3; rate = 26; }
        fa = lin(T, 0.8, 1.4); faR = [0.5, 4];
        break;
      }
      default: aLx = -0.25 + Math.sin(tt * 1.6) * 0.08;
    }
    const a = k(dt, rate);
    posY(P.root, y, b.state === 'sink' ? 1 : a);
    P.root.visible = vis;
    P.root.rotation.y = spin ? spin : wrapA(P.root.rotation.y) * (1 - a);
    rot(P.root, lean * 0.6, P.root.rotation.y, 0, a);
    rot(P.head, hx, 0, Math.sin(tt * 0.7) * 0.05, a);
    rot(P.armL, aLx, 0, aLz, a); rot(P.armR, aRx, 0, aRz, a);
    P.staff.rotation.x = staffA - P.armR.rotation.x;
    const os = P.orb.scale.x + (orb - P.orb.scale.x) * a; P.orb.scale.setScalar(Math.max(0.01, os));
    const ss = P.swirl.scale.x + (swirlS - P.swirl.scale.x) * k(dt, 10); P.swirl.scale.setScalar(Math.max(0.01, ss));
    P.tw1.rotation.y += dt * 2.2 * swirlSpd; P.tw2.rotation.y -= dt * 3.1 * swirlSpd; P.grains.rotation.y += dt * 2.6 * swirlSpd;
    P.tw3.rotation.z += dt * 1.5 * swirlSpd;
    P.grains.position.y = Math.sin(tt * 3) * 0.1;
    // eyes turn angry orange in phase 2
    P.eye.emissive.set(p2 ? '#ff5a1a' : '#38e6ff'); P.eye.emissiveIntensity = (p2 ? 2.6 : 2.0) + Math.sin(tt * 6) * 0.4;
    P.gem.emissive.set(p2 ? '#ff7a2a' : '#22d6ff'); P.gem.emissiveIntensity = 1.2 + orb * 1.5;
    fxSet(P.fxA, fa, 0, faZ, faR[0], faR[1]);
    fxSet(P.fxB, fb, 0, 0, fbR[0], fbR[1]);
  },
};
Object.assign(PHARAOH, makeBrain({
  speed: 2.0, speed2: 2.6, reach: 4.0, turn: 2.2, cd: [1.3, 2.0], cd2: [0.6, 1.1], roarT: 2.0, rageT: 2.0,
  atk: {
    staff: { start(b, I) { face(b, I); const f = front(b, 3.0); circ(I, f.x, f.z, 3.0, 1.0, 34); return 1.8; } },
    burst: {
      start(b, I) {
        face(b, I); const n = I.p2 ? 4 : 3;
        for (let i = 0; i < n; i++) for (const p of I.P) later(I, i * 0.5, { kind: 'circle', r: 2.2, delay: 1.0, dmg: 28 }, p.id);
        return (n - 1) * 0.5 + 1.4;
      },
      tick(b, dt, I) { turnTo(b, I.ang, 2.5, dt); },
    },
    nova: { start(b, I) { ring(I, b.x, b.z, 3.0, 10.5, 1.3, 30); return 2.1; } },
    sink: {
      start(b, I) {
        const ex = I.A.x - I.tgt.x, ez = I.A.z - I.tgt.z, el = Math.hypot(ex, ez) || 1;
        const d = clampPt(I.tgt.x + ex / el * 1.5, I.tgt.z + ez / el * 1.5, I.A, 3);
        Object.assign(I.m, { ex: d.x, ez: d.z, moved: 0 });
        later(I, 0.1, { kind: 'circle', x: d.x, z: d.z, r: 3.4, delay: 1.5, dmg: 36 });
        return 2.6;
      },
      tick(b, dt, I) {
        const m = I.m;
        if (!m.moved && b.stateT >= 0.9) { m.moved = 1; b.x = m.ex; b.z = m.ez; }
        if (b.stateT >= 1.3) turnTo(b, I.ang, 6, dt);
      },
    },
    pillars: {
      start(b, I) {
        const L = I.p2 ? 8 : 6, base = b.rotY + (I.p2 ? Math.PI / 8 : 0);
        for (let l = 0; l < L; l++) {
          const a = base + (l / L) * TAU, ux = Math.sin(a), uz = Math.cos(a);
          for (let i = 0; i < 5; i++) {
            const d = 2.6 + i * 2.3;
            later(I, i * 0.15, { kind: 'circle', x: b.x + ux * d, z: b.z + uz * d, r: 1.35, delay: 0.9, dmg: 30 });
          }
        }
        return 2.2;
      },
    },
  },
  pick(I) {
    const near = I.d < 5.5, p2 = I.p2;
    return [
      ['staff', near ? 4 : 0.3], ['nova', near ? 3 : 0.5], ['burst', near ? 1.5 : 3], ['sink', near ? 0.4 : 2],
      ['pillars', p2 ? 2.2 : 0.8],
    ];
  },
}));

// =================================================================================
// 3. YETI KING  (snow)
// =================================================================================
const YETI = {
  name: 'Yeti King', level: 40,
  hp: 6000, xp: 3500, coins: [450, 650],
  drops: { rolls: 5, table: [['gem', 30], ['crown', 22], ['ring', 10], ['bigpot', 24], ['pot', 6], ['frostheart', 8]] },
  r: 2.1, h: 6.2,
  build(THREE, mat) {
    const { mats, M, G, U, Glow, S, Cap, Cyl, Cone, fx } = kit(THREE);
    const g = new THREE.Group(), root = G(g);
    const fur = U('#ffffff', { map: tex(THREE, 'yt-fur', '#f1f5fb', ['#d5e0ee', '#ffffff', '#c3d2e6'], [3, 3], { rMin: 3, rMax: 10, blobs: 260 }), roughness: 1 });
    const skin = U('#9fb5d2', { roughness: 0.7 });
    const skinDark = mat('#5d7596'), mouth = mat('#2a1530'), tooth = mat('#ffffff'), tongue = mat('#e06a8a');
    const ice = Glow('#bfefff', '#5ad1ff', 0.35, { flatShading: true, transparent: true, opacity: 0.88, metalness: 0.1, roughness: 0.15 });
    const eye = Glow('#0b1a2a', '#3cc8ff', 0.0);
    const white = mat('#ffffff');
    // legs
    const legs = [];
    for (const sx of [-1, 1]) {
      const L = G(root, sx * 0.9, 1.6, 0);
      M(Cap(0.6, 0.6), fur, L, 0, -0.6, 0);
      M(S(0.6, 18, 12), skinDark, L, 0, -1.4, 0.3, 0, 0, 0, 1, 0.38, 1.4);
      legs.push(L);
    }
    // body
    const torso = G(root, 0, 1.6, 0);
    M(S(1.9, 32, 24), fur, torso, 0, 1.65, -0.1, 0, 0, 0, 1.12, 1.05, 0.95);
    M(S(1.1, 26, 18), mat('#b4c6dc'), torso, 0, 1.5, 1.2, 0, 0, 0, 1, 1.1, 0.55);
    // fur tufts
    const up = new THREE.Vector3(0, 1, 0), tuft = Cone(0.42, 0.75, 10);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU, dir = new THREE.Vector3(Math.sin(a) * 0.4, -1, Math.cos(a) * 0.4).normalize();
      const m = M(tuft, fur, torso, Math.sin(a) * 1.62 + dir.x * 0.4, 0.5 + dir.y * 0.4, Math.cos(a) * 1.38 - 0.1 + dir.z * 0.4);
      m.quaternion.setFromUnitVectors(up, dir);
    }
    // fluffy mane around the neck
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU;
      M(S(0.58, 16, 12), fur, torso, Math.sin(a) * 1.1, 3.1 + Math.cos(a) * 0.1, Math.cos(a) * 0.8 + 0.2);
    }
    // ice spikes on the back / shoulders
    const crystal = new THREE.OctahedronGeometry(0.35, 0);
    for (let i = 0; i < 9; i++) {
      const sx = i % 2 ? 1 : -1, j = Math.floor(i / 2);
      const m = M(crystal, ice, torso, sx * (0.5 + j * 0.35), 3.2 - j * 0.35, -1.1 - j * 0.1, -0.6, 0, sx * 0.5, 0.8, 2.2 - j * 0.25, 0.8);
      if (i === 8) m.position.set(0, 3.5, -1.0);
    }
    // head
    const head = G(torso, 0, 4.3, 0.8);
    M(S(1.02, 28, 20), fur, head, 0, 0, -0.1);
    M(S(0.78, 24, 16), skin, head, 0, -0.08, 0.45, 0, 0, 0, 1.08, 0.95, 0.65);
    const jaw = G(head, 0, -0.3, 0.6);
    M(S(0.5, 20, 12, ), mouth, jaw, 0, -0.08, 0.05, 0, 0, 0, 1.15, 0.5, 0.5);
    M(S(0.28, 14, 10), tongue, jaw, 0, -0.18, 0.1, 0, 0, 0, 1.1, 0.4, 0.6);
    for (const sx of [-1, 1]) {
      M(Cone(0.1, 0.34, 8), tooth, jaw, sx * 0.36, 0.05, 0.12);
      M(S(0.15, 14, 10), white, head, sx * 0.3, 0.2, 0.9, 0, 0, 0, 1, 1.1, 0.5);
      M(S(0.09, 12, 8), eye, head, sx * 0.3, 0.2, 0.97);
      M(new THREE.BoxGeometry(0.42, 0.14, 0.22), fur, head, sx * 0.32, 0.43, 0.88, 0, 0, sx * -0.3);
    }
    M(S(0.16, 12, 10), skinDark, head, 0, 0.0, 1.0, 0, 0, 0, 1.2, 0.8, 0.8);
    // ice crown
    const crown = G(head, 0, 0.82, -0.08);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU, h = i === 0 ? 1.6 : i % 2 ? 1.0 : 1.25;
      M(crystal, ice, crown, Math.sin(a) * 0.55, 0.2, Math.cos(a) * 0.55, Math.cos(a) * 0.2, 0, -Math.sin(a) * 0.2, 0.55, h, 0.55);
    }
    M(new THREE.TorusGeometry(0.58, 0.1, 8, 24), ice, crown, 0, -0.05, 0, Math.PI / 2);
    // arms (long, gorilla-like)
    const arms = [];
    for (const sx of [1, -1]) {
      const A = G(torso, sx * 2.0, 2.7, -0.1);
      M(S(0.75, 20, 14), fur, A);
      M(Cap(0.55, 1.6), fur, A, 0, -1.15, 0);
      M(new THREE.TorusGeometry(0.55, 0.22, 10, 20), fur, A, 0, -2.25, 0, Math.PI / 2);
      M(S(0.72, 20, 14), skin, A, 0, -2.7, 0.05, 0, 0, 0, 1, 0.9, 1.05);
      for (let f = -1; f <= 1; f++) M(Cone(0.08, 0.3, 6), white, A, f * 0.3, -3.15, 0.45, 0.6);
      const crys = M(crystal, ice, A, 0, 0.55, -0.1, 0, 0, sx * -0.5, 0.7, 1.6, 0.7);
      arms.push(A);
    }
    const [armL, armR] = arms;
    // snowball (thrown)
    const ball = M(S(1.0, 22, 16), U('#ffffff', { map: tex(THREE, 'yt-snow', '#f8fbff', ['#dfe9f5', '#ffffff'], [2, 2]), roughness: 1 }), root, 0, 7.2, 0.6);
    ball.visible = false;
    const fxA = fx(g, '#dff6ff'), fxB = fx(g, '#a9e4ff');
    return { g, mats, parts: { root, torso, head, jaw, legs, armL, armR, ball, ice, eye, fxA, fxB } };
  },
  anim(b, view, dt) {
    const P = view.parts, T = localT(P, b, dt), tt = P.tt, p2 = isP2(b);
    let y = 0, sq = 1, lean = 0, roll = 0, hx = 0, jaw = 0, aLx = -0.15, aLz = 0.18, aRx = -0.15, aRz = -0.18, lL = 0, lR = 0, rate = 8;
    let ball = null, fa = 0, faZ = 0, faR = [0, 0], fb = 0, fbR = [0.5, 4];
    switch (b.state) {
      case 'walk': {
        const ph = tt * (p2 ? 6 : 5);
        lL = Math.sin(ph) * 0.45; lR = -lL; aLx = -0.15 - Math.sin(ph) * 0.4; aRx = -0.15 + Math.sin(ph) * 0.4;
        y = Math.abs(Math.cos(ph)) * 0.18; roll = Math.sin(ph) * 0.06; lean = 0.12; break;
      }
      case 'roar': case 'rage': {
        const s = seg(T, 0.2, 0.6);
        lean = -0.3 * s; hx = -0.5 * s; jaw = 0.55 * s; aLx = aRx = -2.4 * s; aLz = 0.6; aRz = -0.6;
        if (T > 0.6 && T < 1.8) { roll = Math.sin(tt * 26) * 0.03; aLx += Math.sin(tt * 18) * 0.15; aRx -= Math.sin(tt * 18) * 0.15; }
        break;
      }
      case 'smash': {
        if (T < 0.85) { const s = sm(T / 0.8); aRx = -3.0 * s; aRz = -0.1; lean = -0.2 * s; roll = 0.12 * s; jaw = 0.3 * s; }
        else if (T < 1.5) { aRx = -0.75; aRz = 0.15; lean = 0.45; roll = -0.1; y = -0.25; rate = 28; jaw = 0.4; }
        fa = lin(T, 1.0, 1.55); faZ = 3.4; faR = [0.6, 3.3];
        break;
      }
      case 'pound': {
        const second = p2 && T > 1.5;
        const t2 = second ? T - 1.0 : T;
        if (t2 < 1.05) { const s = sm(t2 / 0.85); aLx = aRx = -3.1 * s; aLz = 0.35; aRz = -0.35; lean = -0.25 * s; y = 0.2 * s; jaw = 0.4 * s; }
        else if (t2 < 1.6) { aLx = aRx = -0.85; aLz = 0.15; aRz = -0.15; lean = 0.5; y = -0.3; sq = 0.92; rate = 30; jaw = 0.2; }
        fa = lin(T, 1.2, 1.9); faR = [2.6, 11];
        if (p2) { fb = lin(T, 2.2, 2.7); fbR = [0.6, 4.5]; }
        break;
      }
      case 'snowball': {
        if (T < 0.9) { const s = sm(T / 0.8); aLx = aRx = -2.9 * s; aLz = 0.05; aRz = -0.05; lean = -0.2 * s; ball = [0, 1.5 + 5.7 * s, 0.6 + 0.2 * s, s]; }
        else if (T < 1.4) { const s = (T - 0.9) / 0.5; aLx = aRx = -1.1; aLz = 0.3; aRz = -0.3; lean = 0.35; rate = 22; ball = [0, 7.2 + 2 * s - 6 * s * s, 1 + s * 9, 1]; }
        break;
      }
      case 'slide': {
        if (T < 1.0) { const s = sm(T / 0.8); lean = 0.6 * s; y = -0.4 * s; aLx = aRx = 0.9 * s; hx = -0.3 * s; lL = lR = 0.3 * s; }
        else { lean = 1.25; y = -1.1; aLx = aRx = -2.9; aLz = 0.4; aRz = -0.4; lL = lR = 1.2; hx = -0.9; rate = 14; roll = Math.sin(tt * 10) * 0.05; }
        break;
      }
      case 'skid': lean = 0.1; y = 0; aLx = aRx = -0.6; lL = lR = 0; hx = 0; rate = 5; break;
      case 'spikes': {
        if (T < 0.55) { const s = sm(T / 0.5); aRx = -2.6 * s; aLx = -2.6 * s; lean = -0.1; }
        else { aRx = aLx = -0.6; lean = 0.7; y = -0.35; rate = 24; jaw = 0.3; }
        fa = lin(T, 0.6, 1.2); faZ = 2.6; faR = [0.4, 2.4];
        break;
      }
      case 'blizzard': {
        const s = seg(T, 0.1, 0.5);
        aLx = aRx = -2.7 * s; aLz = 0.9 * s; aRz = -0.9 * s; hx = -0.6 * s; jaw = 0.6 * s; lean = -0.25 * s;
        roll = Math.sin(tt * 4) * 0.12 * s; y = Math.abs(Math.sin(tt * 4)) * 0.2 * s; rate = 10;
        fb = (T % 0.6) / 0.6 * (T < 2.6 ? 1 : 0); fbR = [1, 9];
        break;
      }
      default: { sq = 1 + Math.sin(tt * 1.8) * 0.02; aLx = -0.15 + Math.sin(tt * 1.8) * 0.05; aRx = -0.15 - Math.sin(tt * 1.8) * 0.05; }
    }
    const a = k(dt, rate);
    posY(P.root, y, a);
    const s = P.root.scale.y + (sq - P.root.scale.y) * a; P.root.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
    rot(P.torso, lean, 0, roll, a); rot(P.head, hx, 0, 0, a); rot(P.jaw, jaw, 0, 0, a);
    rot(P.armL, aLx, 0, aLz, a); rot(P.armR, aRx, 0, aRz, a);
    rot(P.legs[0], lR, 0, 0, a); rot(P.legs[1], lL, 0, 0, a);
    if (ball) { P.ball.visible = true; P.ball.position.set(ball[0], ball[1], ball[2]); P.ball.scale.setScalar(Math.max(0.05, ball[3])); }
    else P.ball.visible = false;
    P.eye.emissiveIntensity = p2 ? 2.2 + Math.sin(tt * 7) * 0.6 : 0.5;
    P.ice.emissiveIntensity = p2 ? 0.9 + Math.sin(tt * 5) * 0.3 : 0.35;
    fxSet(P.fxA, fa, 0, faZ, faR[0], faR[1]);
    fxSet(P.fxB, fb, 0, 0, fbR[0], fbR[1], 0.6);
  },
};
Object.assign(YETI, makeBrain({
  speed: 2.3, speed2: 2.9, reach: 4.6, turn: 2.0, cd: [1.3, 2.0], cd2: [0.6, 1.0], roarT: 2.2, rageT: 2.2,
  atk: {
    smash: { start(b, I) { face(b, I); const f = front(b, 3.4); circ(I, f.x, f.z, 3.3, 1.0, 55); return 1.9; } },
    pound: {
      start(b, I) {
        ring(I, b.x, b.z, 3.0, 11, 1.2, 45);
        if (I.p2) later(I, 1.2, { kind: 'circle', x: b.x, z: b.z, r: 4.5, delay: 1.0, dmg: 45 });
        return I.p2 ? 2.9 : 2.1;
      },
    },
    snowball: {
      start(b, I) {
        face(b, I);
        for (const p of I.P) circ(I, p.x, p.z, 2.6, 1.5, 48);
        if (I.p2) for (let i = 0; i < 2; i++) {
          const a = I.ctx.rand() * TAU, q = clampPt(I.tgt.x + Math.cos(a) * 4, I.tgt.z + Math.sin(a) * 4, I.A, 2);
          circ(I, q.x, q.z, 2.6, 1.5, 48);
        }
        return 2.2;
      },
    },
    slide: {
      start(b, I) { chargeStart(b, I, { wind: 1.0, speed: 10, maxLen: 18, step: 2.0, r: 2.3, dmg: 50 }); return 6; },
      tick(b, dt, I, go) { chargeTick(b, I, 'skid', 0.9, go); },
    },
    skid: { start() { return 0.9; } },
    spikes: {
      start(b, I) {
        face(b, I);
        const angs = I.p2 ? [-0.4, 0, 0.4] : [0];
        for (const da of angs) {
          const a = b.rotY + da, ux = Math.sin(a), uz = Math.cos(a);
          for (let i = 0; i < 7; i++) {
            const d = 2.6 + i * 1.9;
            later(I, i * 0.12, { kind: 'circle', x: b.x + ux * d, z: b.z + uz * d, r: 1.4, delay: 0.9, dmg: 42 });
          }
        }
        return 2.0;
      },
    },
    blizzard: {
      start(b, I) {
        for (let i = 0; i < 10; i++) { const q = randInArena(I, 2); later(I, i * 0.15, { kind: 'circle', x: q.x, z: q.z, r: 2.4, delay: 1.2, dmg: 40 }); }
        for (const p of I.P) { later(I, 0, { kind: 'circle', r: 2.4, delay: 1.2, dmg: 40 }, p.id); later(I, 0.9, { kind: 'circle', r: 2.4, delay: 1.2, dmg: 40 }, p.id); }
        return 3.0;
      },
    },
  },
  pick(I) {
    const near = I.d < 6, p2 = I.p2;
    return [
      ['smash', near ? 4 : 0.3], ['pound', near ? 3 : 0.6], ['snowball', near ? 0.8 : 2.5], ['slide', near ? 0.3 : 2],
      ['spikes', near ? 1 : 2], ['blizzard', p2 ? 1.6 : 0],
    ];
  },
}));

// =================================================================================
// 4. FIRE DRAGON  (volcano)
// =================================================================================
const DRAGON = {
  name: 'Fire Dragon', level: 60,
  hp: 9000, xp: 8000, coins: [900, 1300],
  drops: { rolls: 6, table: [['gem', 30], ['crown', 26], ['ring', 8], ['bigpot', 24], ['dragontrophy', 8]] },
  r: 2.4, h: 6.0,
  build(THREE, mat) {
    const { mats, M, G, U, Glow, S, Cap, Cyl, Cone, fx } = kit(THREE);
    const g = new THREE.Group(), root = G(g);
    const scale = U('#ffffff', { map: tex(THREE, 'dr-scale', '#c8321f', ['#a4220f', '#e04a2a', '#b52a18'], [3, 3], { rMin: 3, rMax: 9, blobs: 260 }), roughness: 0.55 });
    const bellyM = Glow('#ffffff', '#ff6a00', 0.0, { map: stripeTex(THREE, 'dr-belly', ['#ffb347', '#f59a2f'], 10), roughness: 0.6 });
    const horn = mat('#f3e6c4'), claw = mat('#fff8e8'), spike = mat('#ffb02e', { roughness: 0.5 }), dark = mat('#2a0d08');
    const wingM = U('#7e1d1a', { side: THREE.DoubleSide, roughness: 0.7 });
    const wingIn = mat('#ff8a3a', { side: THREE.DoubleSide, roughness: 0.7 });
    const eyeW = Glow('#fff2a0', '#ffb300', 0.6), white = mat('#ffffff');
    const pupilM = mat('#1a0a00');
    // body
    const body = G(root, 0, 2.5, 0);
    M(S(1.5, 32, 22), scale, body, 0, 0, 0, 0, 0, 0, 1.15, 1.0, 1.7);
    M(S(1.3, 28, 18), bellyM, body, 0, -0.35, 0.2, 0, 0, 0, 1.08, 0.85, 1.6);
    // back spikes
    for (let i = 0; i < 6; i++) M(Cone(0.2, 0.6 - i * 0.05, 8), spike, body, 0, 1.45 - i * 0.03 - (i > 3 ? (i - 3) * 0.15 : 0), 1.6 - i * 0.65, -0.35);
    // legs (front at +z)
    const legs = [];
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const L = G(root, sx * 1.25, 2.2, sz * 1.5);
      M(S(0.7, 18, 12), scale, L, 0, 0, 0, 0, 0, 0, 1, 1.1, 1.2);
      M(Cap(0.42, 1.0), scale, L, 0, -1.0, 0);
      M(S(0.55, 16, 10), scale, L, 0, -1.92, 0.2, 0, 0, 0, 1, 0.5, 1.35);
      for (let c = -1; c <= 1; c++) M(Cone(0.09, 0.32, 6), claw, L, c * 0.25, -2.05, 0.85, Math.PI / 2);
      legs.push(L);
    }
    // neck chain -> head
    const neck = [];
    let parent = G(body, 0, 0.7, 2.0);
    neck.push(parent);
    for (let i = 0; i < 4; i++) {
      M(S(0.78 - i * 0.07, 20, 14), scale, parent, 0, 0, 0);
      M(S(0.6 - i * 0.06, 16, 10), bellyM, parent, 0, -0.22, 0.28, 0, 0, 0, 1, 0.9, 0.8);
      M(Cone(0.14, 0.4, 6), spike, parent, 0, 0.72 - i * 0.07, -0.1, -0.4);
      const nx = G(parent, 0, 0.75, 0.35); neck.push(nx); parent = nx;
    }
    const head = parent;
    M(S(0.85, 26, 18), scale, head, 0, 0.1, 0.1, 0, 0, 0, 1.05, 0.85, 1.1);
    M(S(0.6, 22, 14), scale, head, 0, -0.05, 0.95, 0, 0, 0, 0.95, 0.62, 1.35);
    for (const sx of [-1, 1]) {
      M(S(0.08, 8, 6), dark, head, sx * 0.2, 0.18, 1.55);
      M(S(0.27, 18, 14), eyeW, head, sx * 0.48, 0.42, 0.5);
      M(new THREE.SphereGeometry(0.13, 12, 10), pupilM, head, sx * 0.55, 0.44, 0.69, 0, 0, 0, 0.45, 1.3, 0.6);
      M(new THREE.BoxGeometry(0.42, 0.1, 0.18), scale, head, sx * 0.45, 0.68, 0.56, 0.2, 0, sx * -0.25);
      const h1 = M(Cone(0.17, 1.2, 10), horn, head, sx * 0.45, 0.85, -0.5, -1.0, 0, sx * -0.3);
      M(Cone(0.12, 0.5, 8), horn, head, sx * 0.85, 0.2, -0.2, -0.6, 0, sx * -1.2);
      for (let t = 0; t < 3; t++) M(Cone(0.06, 0.2, 6), claw, head, sx * (0.18 + t * 0.16), -0.38, 1.3 - t * 0.18, Math.PI);
    }
    const jaw = G(head, 0, -0.3, 0.3);
    M(S(0.55, 20, 12), scale, jaw, 0, -0.08, 0.6, 0, 0, 0, 0.88, 0.35, 1.3);
    M(S(0.45, 18, 10), mat('#5a0f12'), jaw, 0, 0.05, 0.55, 0, 0, 0, 0.75, 0.2, 1.2);
    // fire breath
    const fire = G(head, 0, -0.15, 1.6);
    const fireM1 = new THREE.MeshBasicMaterial({ color: '#ff7a1a', transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
    const fireM2 = new THREE.MeshBasicMaterial({ color: '#ffe27a', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    const f1 = M(new THREE.ConeGeometry(1.7, 9, 18, 1, true).translate(0, -4.5, 0), fireM1, fire, 0, 0, 0, -Math.PI / 2);
    const f2 = M(new THREE.ConeGeometry(0.8, 7, 14, 1, true).translate(0, -3.5, 0), fireM2, fire, 0, 0, 0, -Math.PI / 2);
    f1.castShadow = f2.castShadow = false;
    fire.visible = false;
    // tail chain
    const tail = [];
    parent = G(body, 0, -0.1, -2.3);
    tail.push(parent);
    for (let i = 0; i < 6; i++) {
      const r = 0.8 - i * 0.11;
      M(S(r, 16, 12), scale, parent, 0, 0, 0, 0, 0, 0, 1, 1, 1.3);
      M(Cone(0.12, 0.35, 6), spike, parent, 0, r * 0.95, 0, -0.5);
      const nx = G(parent, 0, -0.08, -r * 1.35); tail.push(nx); parent = nx;
    }
    M(new THREE.ConeGeometry(0.5, 0.9, 4), spike, parent, 0, 0, -0.2, -Math.PI / 2, 0, 0, 1, 1, 0.35);
    // wings
    const wings = [];
    for (const sx of [1, -1]) {
      const W = G(body, sx * 0.9, 1.1, 0.5);
      const pts = [[0, 0], [sx * 2.0, 1.8], [sx * 4.6, 1.6], [sx * 5.2, -0.6], [sx * 3.6, -0.4], [sx * 3.2, -1.6], [sx * 1.8, -0.9], [sx * 1.2, -1.9]];
      const v = [];
      for (let i = 2; i < pts.length; i++) {
        const t = [pts[0], pts[i - 1], pts[i]];
        if (sx < 0) t.reverse();
        for (const [x, yy] of t) v.push(x, yy, 0);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      const uv = []; for (let i = 0; i < v.length; i += 3) uv.push(v[i] * 0.2, v[i + 1] * 0.2);
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.computeVertexNormals();
      const mem = M(geo, wingM, W, 0, 0, 0);
      M(geo, wingIn, W, 0, 0, 0.03, 0, 0, 0, 0.92, 0.92, 1);
      // bones
      for (const [x, yy] of [pts[1], pts[2], pts[3], pts[5], pts[7]]) {
        const len = Math.hypot(x, yy), bone = M(Cyl(0.06, 0.13, len, 8), scale, W, x / 2, yy / 2, 0.02);
        bone.rotation.z = Math.atan2(-x, yy);
      }
      M(Cone(0.1, 0.35, 6), claw, W, pts[1][0], pts[1][1] + 0.15, 0);
      W.rotation.order = 'YXZ';
      wings.push(W);
    }
    const fxA = fx(g, '#ffd08a'), fxB = fx(g, '#ff8a3a');
    return { g, mats, parts: { root, body, legs, neck, head, jaw, fire, f1, f2, tail, wings, bellyM, eyeW, fxA, fxB } };
  },
  anim(b, view, dt) {
    const P = view.parts, T = localT(P, b, dt), tt = P.tt, p2 = isP2(b);
    let y = 0, pitch = 0, bodyY = 2.5, spinY = 0, nb = 0.15, hx = 0, jaw = 0.05, wingUp = 0.15, wingFlap = 0, wingFold = 1;
    let legSw = 0, legPh = 0, frontLift = 0, rate = 7, fire = 0, tailSw = Math.sin(tt * 1.5) * 0.25;
    let fa = 0, faZ = 0, faR = [0, 0], fb = 0, fbR = [0.5, 4];
    switch (b.state) {
      case 'walk': legSw = 0.45; legPh = tt * (p2 ? 6 : 5); y = Math.abs(Math.sin(legPh)) * 0.08; tailSw = Math.sin(tt * 3) * 0.35; break;
      case 'roar': case 'rage': {
        const s = seg(T, 0.2, 0.7);
        pitch = -0.4 * s; frontLift = 0.9 * s; nb = -0.25 * s; hx = -0.55 * s; jaw = 0.6 * s; wingFold = 1 - s; wingUp = 0.6 * s; wingFlap = s * Math.sin(tt * 7) * 0.25;
        break;
      }
      case 'stomp': {
        if (T < 0.95) { const s = sm(T / 0.85); pitch = -0.5 * s; frontLift = 1.3 * s; nb = -0.2 * s; hx = -0.3 * s; jaw = 0.3 * s; wingFold = 1 - 0.6 * s; wingUp = 0.5 * s; }
        else if (T < 1.6) { pitch = 0.12; frontLift = -0.15; nb = 0.4; hx = 0.25; y = -0.2; rate = 26; jaw = 0.4; wingFold = 0.5; }
        fa = lin(T, 1.1, 1.65); faZ = 3.8; faR = [0.8, 4.0];
        break;
      }
      case 'tail': {
        if (T < 1.15) { const s = sm(T / 1.0); spinY = -0.6 * s; tailSw = 0.9 * s; nb = 0.15; }
        else { const s = lin(T, 1.15, 1.6); spinY = -0.6 + (TAU + 0.6) * easeOut(s); tailSw = -0.9 * (1 - s); rate = 30; }
        fa = lin(T, 1.2, 1.85); faR = [3, 10];
        break;
      }
      case 'breath': {
        if (T < 1.0) { const s = sm(T / 0.9); nb = -0.35 * s; hx = -0.4 * s; jaw = 0.2 * s; pitch = -0.1 * s; frontLift = 0.25 * s; }
        else if (T < 2.1) { nb = 0.55; hx = 0.35; jaw = 0.75; pitch = 0.06; fire = 1; rate = 14; }
        else { nb = 0.2; }
        wingFold = 0.6; wingUp = 0.4;
        break;
      }
      case 'meteor': {
        const s = seg(T, 0.1, 0.7);
        pitch = -0.55 * s; frontLift = 1.4 * s; nb = -0.35 * s; hx = -0.8 * s; jaw = 0.7 * s;
        wingFold = 1 - s; wingUp = 0.8 * s; wingFlap = s * Math.sin(tt * 9) * 0.35;
        fb = (T % 0.7) / 0.7 * (T < 2.4 ? 1 : 0); fbR = [1, 6];
        break;
      }
      case 'fly': {
        let s;
        if (T < 1.0) { s = sm(T / 1.0); y = 7 * s * s; } else if (T < 2.6) { s = (T - 1.0) / 1.6; y = 7 * (1 - s * s); } else { y = 0; }
        wingFold = T < 2.7 ? 0 : 1; wingUp = 0.2; wingFlap = T < 2.6 ? Math.sin(tt * (T < 1 ? 13 : 8)) * 0.7 : 0;
        legSw = 0; frontLift = T < 2.6 ? -0.3 : 0; nb = T > 1.0 && T < 2.6 ? 0.35 : 0; hx = T > 1.0 && T < 2.6 ? 0.25 : 0;
        pitch = T > 1.0 && T < 2.6 ? 0.18 : 0; rate = T < 2.6 ? 12 : 22;
        if (T >= 2.6 && T < 3.0) { y = -0.25; pitch = 0.1; }
        fa = lin(T, 2.6, 3.2); faR = [1, 5];
        break;
      }
      case 'inferno': {
        const s = seg(T, 0.1, 0.8);
        wingFold = 1 - s; wingUp = 0.9 * s; wingFlap = s * Math.sin(tt * 10) * 0.2; pitch = -0.25 * s; frontLift = 0.6 * s; hx = -0.6 * s; jaw = 0.65 * s;
        fa = lin(T, 1.5, 2.1); faR = [0.5, 4]; fb = lin(T, 1.5, 2.2); fbR = [8, 15];
        break;
      }
      default: { y = Math.sin(tt * 1.6) * 0.04; nb = 0.15 + Math.sin(tt * 1.6) * 0.05; }
    }
    const a = k(dt, rate);
    posY(P.root, y, b.state === 'fly' ? 1 : a);
    if (b.state !== 'tail') P.root.rotation.y = wrapA(P.root.rotation.y);
    rot(P.root, pitch, spinY, 0, b.state === 'tail' ? 1 : a);
    // legs
    for (let i = 0; i < 4; i++) {
      const L = P.legs[i], front = i < 2, ph = legPh + (i === 0 || i === 3 ? 0 : Math.PI);
      let x = Math.sin(ph) * legSw;
      if (front) x -= frontLift;
      if (b.state === 'fly' && P.root.position.y > 0.5) x = front ? -0.6 : 0.7;
      rot(L, x, 0, 0, a);
    }
    // neck & head
    const n0 = 0.3 + nb, n1 = 0.1 + nb * 0.45;
    for (let i = 0; i < P.neck.length - 1; i++) rot(P.neck[i], i === 0 ? n0 : n1, 0, 0, a);
    rot(P.head, -(n0 + n1 * (P.neck.length - 2)) + hx, 0, 0, a);
    rot(P.jaw, jaw, 0, 0, k(dt, 16));
    // tail
    for (let i = 0; i < P.tail.length; i++) rot(P.tail[i], i === 0 ? -0.15 : 0.08, Math.sin(tt * 2 - i * 0.6) * 0.08 + tailSw * 0.25, 0, a);
    // wings: fold (against body) vs spread
    for (let i = 0; i < 2; i++) {
      const sx = i === 0 ? 1 : -1, W = P.wings[i];
      const ry = sx * (0.25 + 1.2 * wingFold), rz = sx * ((wingUp + wingFlap) * (1 - wingFold) + 0.45 * wingFold), rx = -0.15 - wingFold * 0.35;
      rot(W, rx, ry, rz, a);
    }
    // fire
    P.fire.visible = fire > 0;
    if (fire) {
      const f = 0.85 + Math.sin(tt * 40) * 0.08 + Math.sin(tt * 23) * 0.06, grow = lin(T, 1.0, 1.25);
      P.fire.scale.set(f, f, grow);
      P.f1.material.opacity = 0.55 + Math.sin(tt * 31) * 0.15;
    }
    P.bellyM.emissiveIntensity = p2 ? 0.35 + Math.sin(tt * 4) * 0.2 : 0.0;
    P.eyeW.emissiveIntensity = p2 ? 1.6 : 0.6;
    fxSet(P.fxA, fa, 0, faZ, faR[0], faR[1]);
    fxSet(P.fxB, fb, 0, 0, fbR[0], fbR[1], 0.6);
  },
};
Object.assign(DRAGON, makeBrain({
  speed: 2.4, speed2: 3.0, reach: 5.2, turn: 1.8, cd: [1.2, 1.9], cd2: [0.6, 1.0], roarT: 2.4, rageT: 2.4,
  atk: {
    stomp: { start(b, I) { face(b, I); const f = front(b, 3.8); circ(I, f.x, f.z, 4.0, 1.1, 75); return 2.0; } },
    tail: { start(b, I) { ring(I, b.x, b.z, 3.4, 10, 1.2, 60); return 2.3; } },
    breath: {
      start(b, I) {
        face(b, I); const ux = Math.sin(b.rotY), uz = Math.cos(b.rotY);
        for (let i = 0; i < 8; i++) {
          const d = 3.5 + i * 1.6;
          later(I, i * 0.12, { kind: 'circle', x: b.x + ux * d, z: b.z + uz * d, r: 1.6 + i * 0.2 + (I.p2 ? 0.5 : 0), delay: 1.0, dmg: 65 });
        }
        return 2.6;
      },
    },
    meteor: {
      start(b, I) {
        const n = I.p2 ? 8 : 5; let k2 = 0;
        for (const p of I.P) later(I, 0.2 * k2++, { kind: 'circle', r: 2.5, delay: 1.4, dmg: 60 }, p.id);
        for (let i = 0; i < n; i++) { const q = randInArena(I, 2); later(I, 0.2 * k2++, { kind: 'circle', x: q.x, z: q.z, r: 2.5, delay: 1.4, dmg: 60 }); }
        return Math.max(2.8, 0.2 * k2 + 1.4);
      },
    },
    fly: {
      start(b, I) { I.m.locked = 0; return 3.4; },
      tick(b, dt, I) {
        const m = I.m;
        if (!m.locked && b.stateT >= 1.0) {
          m.locked = 1; const d = clampPt(I.tgt.x, I.tgt.z, I.A, 3);
          Object.assign(m, { sx: b.x, sz: b.z, ex: d.x, ez: d.z });
          circ(I, d.x, d.z, 4.8, 1.6, 80);
        }
        if (m.locked) {
          const s = sm(lin(b.stateT, 1.0, 2.6)); b.x = m.sx + (m.ex - m.sx) * s; b.z = m.sz + (m.ez - m.sz) * s;
          if (b.stateT < 2.4) turnTo(b, Math.atan2(m.ex - m.sx, m.ez - m.sz), 4, dt);
        } else turnTo(b, I.ang, 3, dt);
      },
    },
    inferno: { start(b, I) { circ(I, b.x, b.z, 4.0, 1.5, 70); ring(I, b.x, b.z, 8.0, 15, 1.5, 70); return 2.5; } },
  },
  pick(I) {
    const near = I.d < 6.5, p2 = I.p2;
    return [
      ['stomp', near ? 4 : 0.3], ['tail', near ? 3 : 0.5], ['breath', near ? 1.5 : 3], ['meteor', near ? 0.6 : 1.6],
      ['fly', p2 ? (near ? 0.6 : 2.2) : (near ? 0.2 : 1.2)], ['inferno', p2 ? 1.6 : 0],
    ];
  },
}));

export const BOSSES = { island: KING, desert: PHARAOH, snow: YETI, volcano: DRAGON };

// one special trophy per boss (add to the loot list; the ids are in each boss's drop table)
export const BOSS_EXTRA_LOOT = [
  { id: 'kingcrown', name: "Goblin King's Crown", value: 300, color: '#ffcc33', rare: 3, map: 'island' },
  { id: 'pharaohmask', name: 'Golden Pharaoh Mask', value: 800, color: '#ffd54a', rare: 3, map: 'desert' },
  { id: 'frostheart', name: 'Yeti Frost Heart', value: 1800, color: '#7fe3ff', rare: 3, map: 'snow' },
  { id: 'dragontrophy', name: 'Fire Dragon Scale', value: 4000, color: '#ff5a1f', rare: 3, map: 'volcano' },
];
