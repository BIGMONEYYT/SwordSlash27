// SwordSlash 27 RPG — solid.js: the held weapon is a solid thing.
// Every frame the weapon moves from where it really is toward where the hand wants it, in small steps, and is pushed out of whatever it touches:
//  * enemy weapons + shields, other players' blades (hard: stop, slide, bounce)     * creatures' bodies (give a little, drag; a fast stab sinks in)
//  * walls, counters, posts, trees, crates (world.bladeSolids) and the ground / rocks / steps (world.groundAt)
// The push turns the weapon about the hand and also holds the hand back (levers: near the guard it stops the hand, near the tip it turns the
// blade). If the real hand goes too far past an obstacle the weapon slips free instead of getting stuck. Allocates nothing per frame.
import * as THREE from 'three';

const V = () => new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const BLADE_R = 0.012, WPN_R = 0.045, STEP = 0.045, MAX_STEPS = 10, STRETCH = 0.36, TWIST = 1.9;
const GRIP = { flesh: 1.3, wood: 1.0, armor: 0.5, stone: 0.5, steel: 0.3, earth: 0.35 };   // friction: an edge bites into a body, metal glances off
const SINK = { flesh: 0.3, wood: 0.12, armor: 0.06, stone: 0.03 };

export function makeSolid(game, segSegDist) {
  const pos = V(), quat = new THREE.Quaternion(), a = V(), b = V(), pa = V(), pb = V(), ca = V(), cb = V(), n = V(), r = V(), rx = V(), t1 = V(), t2 = V(), ax = V(), E = V(), kick = V();
  const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), aim = new THREE.Quaternion(), baseL = V(), tipL = V(), vel = V(), hand = V();
  const cols = [], pool = [], world = [], samples = [];
  for (let i = 0; i < 8; i++) samples.push({ p: V(), prev: V() });
  const stepP = V(), stepQ = new THREE.Quaternion();
  const contacts = new Map(), ghosts = new Map(), last = new Map();   // key -> contact / time until which it is ignored / capsule ends last frame
  let frame = 0, now = 0, wT = 0.5, wR = 2, mass = 1.2, pierce = null, lateT = 0, hapT = 0, scrapeT = 0, soundT = 0, first = true, opt = null, fleshy = false;
  const S = { pos, quat, touching: false, hard: false, push: 0, get pierced() { return pierce?.id ?? null; }, touchAge, reset, solve, events: [] };

  function reset() { contacts.clear(); ghosts.clear(); last.clear(); pierce = null; kick.set(0, 0, 0); S.touching = S.hard = false; S.push = 0; first = true; lateT = 0; }
  /** frames my weapon has been resting on this enemy without a break (0 = just touched it, -1 = not touching) */
  function touchAge(id) { let m = -1; for (const c of contacts.values()) if (c.id === id && c.body && frame - c.frame <= 1) m = Math.max(m, frame - c.since); return pierce && pierce.id === id ? Math.max(m, frame - pierce.since) : m; }

  function add(key, A, B, rad, kind, mat, id, obj) {
    let c = pool.pop() || { a0: V(), b0: V(), a1: V(), b1: V() };
    c.key = key; c.r = rad; c.kind = kind; c.mat = mat; c.id = id; c.obj = obj; c.a1.copy(A); c.b1.copy(B);
    let l = last.get(key); if (!l) last.set(key, l = { a: V(), b: V(), f: -9 });
    if (l.f === frame - 1 && l.a.distanceToSquared(A) < 1) { c.a0.copy(l.a); c.b0.copy(l.b); } else { c.a0.copy(A); c.b0.copy(B); }
    l.a.copy(A); l.b.copy(B); l.f = frame; cols.push(c); return c;
  }
  function gather(reach) {
    while (cols.length) pool.push(cols.pop());
    for (const e of game.enemies?.hitTargets?.() || []) {
      const dx = e.pos.x - hand.x, dz = e.pos.z - hand.z, R = (e.radius || 0.6) + reach + 1.2; if (dx * dx + dz * dz > R * R) continue;
      const mat = opt.matOf(e), caps = e.capsules?.() || [];
      for (let i = 0; i < caps.length; i++) add('b' + e.id + ':' + i, caps[i].a, caps[i].b, caps[i].r * (1 - SINK[mat]) + BLADE_R, 'body', mat, e.id, e);
      if (e.weapon) add('w' + e.id, e.weapon.base, e.weapon.tip, WPN_R, 'weapon', 'steel', e.id, e);
      const sh = e.model?.shieldCaps?.(); if (sh) for (let i = 0; i < sh.length; i++) add('s' + e.id + ':' + i, sh[i].a, sh[i].b, sh[i].r, 'shield', 'steel', e.id, e);
    }
    for (const rb of game.net?.remoteBlades?.() || []) if (rb?.base) add('p' + rb.peerId, rb.base, rb.tip, WPN_R, 'player', 'steel', 'p' + rb.peerId, rb);
    const foes = opt.foes(); if (foes) for (const t of foes) { const caps = t.capsules?.() || []; for (let i = 0; i < caps.length; i++) add('q' + t.peerId + ':' + i, caps[i].a, caps[i].b, caps[i].r * 0.72 + BLADE_R, 'body', 'flesh', 'p' + t.peerId, t); }
    world.length = 0; game.world?.bladeSolids?.(hand.x, hand.z, reach + 0.6, world);
    for (const w of world) if (w.post) { t1.set(w.x, w.y0, w.z); t2.set(w.x, w.y1, w.z); add(w.key, t1, t2, w.r + BLADE_R, 'world', w.mat, null, w); }
    if (last.size > 200) for (const [k, l] of last) if (frame - l.f > 200) last.delete(k);
  }
  function place() { a.copy(baseL).applyQuaternion(quat).add(pos); b.copy(tipL).applyQuaternion(quat).add(pos); }
  /** friction: the touching point of the blade may not slide sideways more than the pressure allows */
  function drag(p, depth, mat) {
    t1.subVectors(p, pos).applyQuaternion(q2.copy(quat).invert()).applyQuaternion(stepQ).add(stepP);   // where that point of the blade was one step ago
    t1.subVectors(p, t1); t1.addScaledVector(n, -t1.dot(n)); const l = t1.length(); if (l < 1e-5) return;
    n.copy(t1).divideScalar(-l); push(p, Math.min(l, depth * (GRIP[mat] ?? 0.5)));
  }
  /** move the weapon so that the point p on it goes `d` along unit n */
  function push(p, d) {
    r.subVectors(p, pos); rx.crossVectors(r, n); const L = d / (wT + rx.lengthSq() * wR);
    pos.addScaledVector(n, L * wT); const ang = rx.length() * L * wR;
    if (ang > 1e-6) quat.premultiply(q1.setFromAxisAngle(rx.normalize(), Math.min(0.5, ang))).normalize();
    place();
  }
  function touch(key, kind, mat, id, obj, at) {
    let c = contacts.get(key); const fresh = !c || frame - c.frame > 2;
    if (!c) contacts.set(key, c = { n: V(), p: V() });
    if (fresh) {
      c.since = frame; const vn = Math.max(0, -vel.dot(n)) * Math.min(1, r.subVectors(at, pos).length() / Math.max(0.1, tipL.length()));   // closing speed at that point of the blade
      S.events.push({ kind, mat, id, obj, p: at.clone(), n: n.clone(), v: vn });
      const hardK = mat === 'flesh' ? 0.25 : mat === 'wood' ? 0.7 : 1;
      if (!opt.limp && vn > 1) { rx.crossVectors(r, n); if (rx.lengthSq() > 1e-6) kick.add(rx.normalize().multiplyScalar(Math.min(0.42, vn * 0.05) * hardK / Math.sqrt(mass / 1.2))); if (kick.length() > 0.5) kick.setLength(0.5); }
    }
    c.frame = frame; c.n.copy(n); c.p.copy(at); c.id = id; c.body = kind === 'body'; c.mat = mat;
    S.touching = true; if (mat !== 'flesh') S.hard = true; else fleshy = true;
    return c;
  }
  function ignored(key, out) { const g = ghosts.get(key); if (g === undefined) return false; if (out && g < now) { ghosts.delete(key); return false; } return true; }

  function resolveCapsule(c, k) {
    if (pierce && pierce.id === c.id && c.kind === 'body') return;
    ca.lerpVectors(c.a0, c.a1, k); cb.lerpVectors(c.b0, c.b1, k);
    let d = segSegDist(a, b, ca, cb, pa, pb);
    if (ignored(c.key, d > c.r + 0.02)) return;
    if (d >= c.r) return;
    const con = contacts.get(c.key), live = con && frame - con.frame <= 1;
    if (d > 1e-5) n.subVectors(pa, pb).divideScalar(d); else if (live) n.copy(con.n); else n.copy(vel).negate().normalize();
    let depth = c.r - d;
    if (live && con.n.dot(n) < -0.3) { n.negate(); depth = c.r + d; }                      // slipped past the middle within one step: back to its own side
    else if (!live && (first || depth > Math.max(0.12, c.r * 0.6))) { ghosts.set(c.key, 0); return; }   // it was already inside (stepped into it): let it out freely
    // a fast stab with a pointed weapon sinks in instead of bouncing off
    if (!live && c.kind === 'body' && (c.mat === 'flesh' || c.mat === 'wood') && !pierce && opt.stab && !opt.limp) {
      ax.subVectors(b, a).normalize(); const sp = vel.length(), al = vel.dot(ax);
      if (al > 1.3 && al > sp * 0.72 && pa.distanceTo(b) < 0.1 && -n.dot(ax) > 0.35) {
        pierce = { id: c.id, obj: c.obj, since: frame, L: V().copy(pa), yaw: 0, o: c.obj.pos || c.obj };
        const o = pierce.o; if (o.x !== undefined) { pierce.L.set(pa.x - o.x, pa.y - o.y, pa.z - o.z); pierce.yaw = c.obj.yaw || 0; } else pierce = null;
        if (pierce) { S.events.push({ kind: 'pierce', mat: c.mat, id: c.id, obj: c.obj, p: pa.clone(), n: n.clone(), v: al }); fleshy = true; S.touching = true; return; }
      }
    }
    touch(c.key, c.kind, c.mat, c.id, c.obj, pa); push(pa, depth); if (live) drag(pa, depth, c.mat);
  }
  function resolvePierce() {
    const P = pierce, o = P.o, dy = (P.obj.yaw || 0) - P.yaw, c = Math.cos(dy), s = Math.sin(dy);
    E.set(o.x + P.L.x * c + P.L.z * s, o.y + P.L.y, o.z - P.L.x * s + P.L.z * c);
    ax.subVectors(b, a); const L = ax.length(); ax.divideScalar(L); const t = t1.subVectors(E, a).dot(ax);
    if (P.obj.dead || t > L + 0.01 || E.distanceTo(hand) > L + 0.9) { S.events.push({ kind: 'unpierce', id: P.id, obj: P.obj, p: E.clone(), n: ax.clone().negate(), v: 1 }); for (const q of cols) if (q.id === P.id && q.kind === 'body') ghosts.set(q.key, 0); pierce = null; return; }
    S.touching = fleshy = true;
    pa.copy(a).addScaledVector(ax, Math.max(0, t)); n.subVectors(E, pa); const d = n.length();
    if (d > 0.004) { n.divideScalar(d); push(pa, d - 0.002); }
  }
  function resolveWorld() {
    const W = game.world; if (!W) return;
    for (let i = 0; i < 8; i++) samples[i].p.lerpVectors(a, b, (i + 1) / 8);
    for (const w of world) {
      if (w.post) continue;
      let hit = null, best = 1e9, inside = false;
      for (let i = 0; i < 8; i++) {
        const p = samples[i].p; if (p.y > w.y1 + BLADE_R || p.y < w.y0) continue;
        const dx = p.x - w.x, dz = p.z - w.z, lx = dx * w.c - dz * w.s, lz = dx * w.s + dz * w.c, ex = w.hw + BLADE_R - Math.abs(lx), ez = w.hd + BLADE_R - Math.abs(lz); if (ex <= 0 || ez <= 0) continue;
        inside = true; const ey = w.y1 + BLADE_R - p.y, m = Math.min(ex, ez, ey), dd = -m; if (dd > best) continue;   // deepest sample
        best = dd; hit = p; if (m === ey) n.set(0, 1, 0); else if (m === ex) { const g = Math.sign(lx) || 1; n.set(w.c * g, 0, -w.s * g); } else { const g = Math.sign(lz) || 1; n.set(w.s * g, 0, w.c * g); }
      }
      if (ignored(w.key, !inside) || !hit) continue;
      const con = contacts.get(w.key), live = con && frame - con.frame <= 1; if (!live && (first || -best > 0.16)) { ghosts.set(w.key, 0); continue; }
      pa.copy(hit); touch(w.key, 'world', w.mat, null, w, pa); push(pa, -best); if (live) drag(pa, -best, w.mat); for (let i = 0; i < 8; i++) samples[i].p.lerpVectors(a, b, (i + 1) / 8);
    }
    if (!W.groundAt) return;
    let any = false;
    for (let i = 7; i >= 1; i -= 2) {
      const sm = samples[i], p = sm.p, dep = W.groundAt(p.x, p.z) + BLADE_R - p.y; if (dep <= 0) { continue; }
      any = true; if (ignored('ground', false)) continue;
      const con = contacts.get('ground'), live = con && frame - con.frame <= 1; if (first || (!live && dep > 1.2)) { ghosts.set('ground', 0); continue; }
      let m = dep; if (dep < 0.14) n.copy(UP); else { n.subVectors(sm.prev, p); m = n.length(); if (m < 1e-4) { n.copy(UP); m = Math.min(dep, 0.05); } else n.divideScalar(m); }   // side of a rock / step / rail: back the way it came
      pa.copy(p); touch('ground', 'ground', dep < 0.14 ? 'earth' : 'stone', null, null, pa); push(pa, Math.min(m, 0.2)); for (let q = 0; q < 8; q++) samples[q].p.lerpVectors(a, b, (q + 1) / 8);
    }
    if (!any) ignored('ground', true);
  }

  /** o: {dt, time, hand (Vector3), aim (Quaternion, already lagged for weight), from:{pos,quat}, base, tip (holder space), gripped, limp, mass, stab, tipVel, matOf(e), foes()} -> S.pos / S.quat */
  function solve(o) {
    opt = o; frame++; now = o.time; mass = o.mass; S.events.length = 0; S.touching = S.hard = fleshy = false;
    baseL.copy(o.base); tipL.copy(o.tip); vel.copy(o.tipVel); hand.copy(o.hand); aim.copy(o.aim);
    wT = o.gripped ? 0.4 : 0.55; wR = (o.gripped ? 1.1 : 2.1) / Math.max(0.5, tipL.length());
    if (!first) { pos.copy(o.from.pos); quat.copy(o.from.quat); } else { pos.copy(hand); quat.copy(aim); }
    gather(tipL.length());
    const kl = kick.length(); if (kl > 1e-4) { aim.premultiply(q1.setFromAxisAngle(t1.copy(kick).divideScalar(kl), kl)); kick.multiplyScalar(Math.exp(-15 * o.dt)); }
    // where the hand wants the grip: what is left of the push-back fades quickly once nothing is in the way
    const goal = t2.subVectors(pos, hand); if (goal.length() < 0.6 && !first && S.push > 0.002) goal.multiplyScalar(Math.exp(-o.dt * 46 / Math.sqrt(mass))); else goal.set(0, 0, 0); goal.add(hand);
    const gx = goal.x, gy = goal.y, gz = goal.z; place();
    if (pierce) {   // stuck in: hard to push deeper, easier to pull out
      ax.subVectors(b, a).normalize(); const dl = (gx - pos.x) * ax.x + (gy - pos.y) * ax.y + (gz - pos.z) * ax.z, lim = Math.max(-5 * o.dt, Math.min(2.4 * o.dt, dl)); pierce.cut = lim - dl;
    }
    const cut = pierce ? pierce.cut : 0, Gx = gx + ax.x * cut, Gy = gy + ax.y * cut, Gz = gz + ax.z * cut;
    t1.copy(tipL).applyQuaternion(aim); t1.x += Gx - b.x; t1.y += Gy - b.y; t1.z += Gz - b.z;
    let N = cols.length || world.length || true ? Math.min(MAX_STEPS, Math.max(1, Math.ceil(Math.max(t1.length(), Math.hypot(Gx - pos.x, Gy - pos.y, Gz - pos.z)) / STEP))) : 1;
    for (let i = 0; i < 8; i++) samples[i].prev.lerpVectors(a, b, (i + 1) / 8);
    for (let k = 1; k <= N; k++) {
      let f = 1 / (N - k + 1); if (fleshy) f *= pierce ? 0.9 : 0.8;   // flesh drags on the edge
      stepP.copy(pos); stepQ.copy(quat); t1.set(Gx, Gy, Gz); pos.lerp(t1, f); quat.slerp(aim, f); place();
      for (let it = 0; it < 2; it++) { if (pierce) resolvePierce(); for (const c of cols) resolveCapsule(c, k / N); resolveWorld(); }
      for (let i = 0; i < 8; i++) samples[i].prev.copy(samples[i].p);
    }
    // the real hand is far beyond the obstacle: slip free rather than stay hooked
    S.push = pos.distanceTo(hand); const ang = quat.angleTo(o.aim);
    if (S.touching && (S.push > STRETCH || ang > TWIST)) { lateT += o.dt; if (lateT > 0.1 || S.push > 0.5) { for (const [key, c] of contacts) if (frame - c.frame <= 1) ghosts.set(key, now + 0.3); pierce = null; lateT = 0; } } else lateT = 0;
    for (const [key, c] of contacts) if (frame - c.frame > 30) contacts.delete(key);
    // feel: the harder you lean on something, the stronger both hands hum
    hapT -= o.dt; scrapeT -= o.dt; soundT -= o.dt; first = false;
    if (S.touching && !o.limp && hapT <= 0) { const p = Math.min(0.75, S.push * 2.6 + ang * 0.32) * (contacts.get('ground')?.frame === frame && !S.hard ? 0.4 : 1); if (p > 0.07) { hapT = 0.05; o.rumble(p); } }
    S.ang = ang; return S;
  }
  /** sliding along something hard: contact point if a scrape spark is due */
  S.scrape = (speed) => { if (!S.hard || scrapeT > 0 || speed < 1.1 || opt?.limp) return null; for (const c of contacts.values()) if (c.frame === frame && frame - c.since > 2 && (c.mat === 'steel' || c.mat === 'stone' || c.mat === 'armor')) { scrapeT = 0.055; const snd = soundT <= 0; if (snd) soundT = 0.2; return { p: c.p, sound: snd }; } return null; };
  return S;
}
