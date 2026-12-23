// netsync.js — [u5] smooth remote motion + lag-compensated hits (Update 5, Helper 2). Transport-agnostic: net.js feeds it.
//
// What it does
//  • Per-sender CLOCK: estimates the sender→me clock offset from the sender timestamps on every packet (lower envelope of
//    arrival−sendTs, so it includes the minimum one-way delay), measures packet interval and jitter, and picks an ADAPTIVE
//    render delay (≥70 ms, more on bad Wi-Fi) — "render other players ~70–100 ms in the past".
//  • TRACK (one per remote player, one per shared enemy): ring buffer of timestamped snapshots (Float32 rows, no per-frame
//    allocations). A smoothly-advancing playback clock (time-scaled ±8 %, never jumps unless >300 ms off) samples it with
//    Hermite (Catmull-Rom) positions, slerped quaternions, lerped scalars (finger curls), stepped discrete flags,
//    unwrapped angles; ≤150 ms extrapolation when packets are late, then the correction is eased out (~80 ms);
//    teleports (big jumps) snap instead of sliding. Out-of-order (unreliable channel) packets are inserted in order.
//  • SELF HISTORY: my own head/hand positions for the last ~1 s (lag compensation on the victim side).
//  • HITS: the attacker stamps a PvP/duel hit with the victim-clock time it SAW the victim at (vt), its own time (at),
//    the blade contact point (px) and a hit id. The victim rewinds its own body to vt and the attacker's hands to at
//    before accepting; duplicate hit ids are ignored (never double-applied).
//  • SHARED ENEMIES: host snapshots are timestamped; clients interpolate enemy position/yaw like players and keep their
//    own predicted damage on the HP bar until the host's snapshot shows it (no bar bounce), and a predicted flinch isn't
//    cancelled by an older host snapshot.
//  • ?netsim=ping,jitter,loss lives in net.js's transport (Helper 1).
//
// API (game.netsync):
//   track(key, layout) / dropTrack(key) / getTrack(key)       layout = { n, pos:[offs], quat:[offs], ang:[offs], disc:[offs], root, cut, k }
//   trk.push(senderTs, row:Float32Array|Array)   trk.sample(out) -> bool (live, playback clock)   trk.evalAt(senderTs, out) -> bool
//   trk.rt (current playback time, sender clock)  trk.stats
//   push(r, snap, ts, seq) / sample(r, out, nowMs) -> bool / forget(r)   net.js receive hook (track keyed by r.pid)
//   recordSelf()                                   (also done in update)
//   stampHit(pid, msg, pos)                        attacker side: adds vt/at/px/hid to a hit message
//   validateHit(pid, msg, layout?) -> bool         victim side; ns.rewound = attacker head at hit time {x,y,z}
//   enemySnap(fromPid, ts, list) / sampleEnemy(e) -> bool / predictEnemyDamage(id, amt) / enemyHp(e, hostHp) / holdEnemyState(e, s)
const DELAY_MIN = 70, DELAY_MAX = 260, EXTRAP_MAX = 150, EASE_TAU = 80, HIST_MS = 1000, MAX_HIT_AGE = 900;
let game = null;
const now = () => performance.now();
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/* ---------------- clock per sender ---------------- */
class Clock {
  constructor() { this.off = 0; this.init = false; this.jit = 0; this.ivl = 33; this.lastTs = 0; this.delay = DELAY_MIN + 10; this.bad = 0; this.n = 0; }
  observe(ts, arrival) {
    const o = arrival - ts;
    if (!this.init) { this.off = o; this.init = true; this.lastTs = ts; return; }
    if (o > this.off + 1500) { if (++this.bad > 3) { this.off = o; this.jit = 0; this.bad = 0; } return; }   // sender reloaded / clock jump
    this.bad = 0;
    const dts = ts - this.lastTs;
    if (dts > 0) { this.off = Math.min(o, this.off + dts * 0.005); this.lastTs = ts; if (dts < 250) this.ivl += (clamp(dts, 5, 200) - this.ivl) * 0.08; }
    else this.off = Math.min(o, this.off);
    const late = o - this.off; this.jit += (late - this.jit) * (late > this.jit ? 0.15 : 0.03);   // fast attack, slow release
    const want = clamp(this.ivl * 1.15 + this.jit * 2.2 + 12, DELAY_MIN, DELAY_MAX);
    this.delay += (want - this.delay) * (this.n++ < 20 ? 0.3 : 0.03);
  }
  target(t) { return t - this.off - this.delay; }   // sender-clock time to render now
}
const clocks = new Map();
function clockOf(pid) { let c = clocks.get(pid); if (!c) { c = new Clock(); clocks.set(pid, c); } return c; }

/* ---------------- quaternion helpers on arrays ---------------- */
function slerpArr(A, ao, B, bo, k, O, oo) {
  let x = B[bo], y = B[bo + 1], z = B[bo + 2], w = B[bo + 3];
  const ax = A[ao], ay = A[ao + 1], az = A[ao + 2], aw = A[ao + 3];
  let c = ax * x + ay * y + az * z + aw * w;
  if (c < 0) { c = -c; x = -x; y = -y; z = -z; w = -w; }
  let s0, s1;
  if (c > 0.9995) { s0 = 1 - k; s1 = k; }
  else { const th = Math.acos(c), sn = Math.sin(th); s0 = Math.sin((1 - k) * th) / sn; s1 = Math.sin(k * th) / sn; }
  let ox = ax * s0 + x * s1, oy = ay * s0 + y * s1, oz = az * s0 + z * s1, ow = aw * s0 + w * s1;
  const L = Math.hypot(ox, oy, oz, ow) || 1; O[oo] = ox / L; O[oo + 1] = oy / L; O[oo + 2] = oz / L; O[oo + 3] = ow / L;
}

/* ---------------- track ---------------- */
class Track {
  constructor(clock, L) {
    this.clock = clock; this.L = L; const n = L.n, K = L.k || 40;
    this.n = n; this.K = K; this.ts = new Float64Array(K); this.cut = new Uint8Array(K); this.buf = new Float32Array(K * n);
    this.head = 0; this.len = 0; this.pushes = 0; this.seenPushes = 0;
    this.rt = 0; this.rtInit = false; this.lastNow = 0; this.ex = false; this.wasEx = false;
    this.prev = new Float32Array(n); this.vel = new Float32Array(n); this.err = new Float32Array(n); this.hasOut = false; this.tmp = new Float32Array(n);
    this.stats = { pushes: 0, late: 0, dup: 0, ooo: 0, exFrames: 0, frames: 0, cuts: 0 };
  }
  reset() { this.len = 0; this.head = 0; this.rtInit = false; this.hasOut = false; this.err.fill(0); }
  slot(i) { return ((this.head + i) % this.K) * this.n; }
  tsAt(i) { return this.ts[(this.head + i) % this.K]; }
  push(ts, row, arrival = now()) {
    this.clock.observe(ts, arrival);
    const L = this.L, n = this.n, K = this.K, B = this.buf; this.stats.pushes++;
    if (this.len && ts < this.tsAt(this.len - 1) - 2500) { this.reset(); this.stats.cuts++; }   // sender restarted
    // where does it go? (append, or insert for an out-of-order packet)
    let at = this.len;
    while (at > 0 && this.tsAt(at - 1) >= ts) { if (this.tsAt(at - 1) === ts) { this.stats.dup++; return; } at--; }
    if (at < this.len) { if (at === 0 && this.len >= K) { this.stats.late++; return; } this.stats.ooo++; }
    if (this.rtInit && ts < this.rt - 400) { this.stats.late++; return; }   // far behind the playback: useless
    if (this.len >= K) { this.head = (this.head + 1) % K; this.len--; at--; if (at < 0) return; }
    for (let i = this.len; i > at; i--) {   // shift the tail one slot (rare)
      const d = this.slot(i), s = this.slot(i - 1); for (let j = 0; j < n; j++) B[d + j] = B[s + j];
      this.ts[(this.head + i) % K] = this.ts[(this.head + i - 1) % K]; this.cut[(this.head + i) % K] = this.cut[(this.head + i - 1) % K];
    }
    const o = this.slot(at), si = (this.head + at) % K;
    for (let j = 0; j < n; j++) { const v = +row[j]; B[o + j] = v === v ? v : 0; }
    this.ts[si] = ts; this.len++;
    // unwrap angles + keep quaternions on the previous hemisphere, detect teleports
    let cut = 0;
    if (at > 0) {
      const p = this.slot(at - 1);
      if (L.ang) for (const a of L.ang) { let d = B[o + a] - B[p + a]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; B[o + a] = B[p + a] + d; }
      if (L.quat) for (const q of L.quat) if (B[o + q] * B[p + q] + B[o + q + 1] * B[p + q + 1] + B[o + q + 2] * B[p + q + 2] + B[o + q + 3] * B[p + q + 3] < 0) for (let k = 0; k < 4; k++) B[o + q + k] = -B[o + q + k];
      const r = L.root ?? 0, dx = B[o + r] - B[p + r], dy = B[o + r + 1] - B[p + r + 1], dz = B[o + r + 2] - B[p + r + 2];
      const gap = Math.max(1, ts - this.ts[(this.head + at - 1) % K]);
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > (L.cut || 2.5) && dist / gap > 0.012) cut = 1;   // > ~12 m/s: teleport / portal / respawn
    }
    this.cut[si] = cut; if (cut) this.stats.cuts++;
    this.pushes++;
  }
  // evaluate the buffer at sender-clock time t → out. Returns 0 no data, 1 interpolated/held, 2 extrapolated
  evalAt(t, out) {
    const len = this.len; if (!len) return 0;
    const L = this.L, n = this.n, B = this.buf;
    const t0 = this.tsAt(0), tl = this.tsAt(len - 1);
    if (t <= t0 || len === 1) { const o = this.slot(0 + (t <= t0 ? 0 : len - 1)); for (let j = 0; j < n; j++) out[j] = B[o + j]; return 1; }
    if (t >= tl) {
      const o = this.slot(len - 1); for (let j = 0; j < n; j++) out[j] = B[o + j];
      if (this.cut[(this.head + len - 1) % this.K]) return 1;
      const p = this.slot(len - 2), dtp = tl - this.tsAt(len - 2);
      const ex = Math.min(t - tl, EXTRAP_MAX); if (ex <= 0 || dtp <= 0 || dtp > 300) return 1;
      const k = ex / dtp;
      if (L.pos) for (const a of L.pos) for (let c = 0; c < 3; c++) out[a + c] = B[o + a + c] + (B[o + a + c] - B[p + a + c]) * k;
      if (L.ang) for (const a of L.ang) out[a] = B[o + a] + (B[o + a] - B[p + a]) * k;
      return 2;
    }
    // find segment [i, i+1] (binary search over the ring)
    let lo = 0, hi = len - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.tsAt(m) <= t) lo = m; else hi = m; }
    const ia = lo, ib = hi, ta = this.tsAt(ia), tb = this.tsAt(ib);
    const A = this.slot(ia), Bo = this.slot(ib);
    if (this.cut[(this.head + ib) % this.K]) { for (let j = 0; j < n; j++) out[j] = B[A + j]; return 1; }   // teleport: hold, then snap
    const k = (t - ta) / Math.max(1e-6, tb - ta);
    for (let j = 0; j < n; j++) out[j] = B[A + j] + (B[Bo + j] - B[A + j]) * k;   // scalars (curls etc.) + base for the rest
    if (L.disc) for (const d of L.disc) out[d] = B[(k < 0.5 ? A : Bo) + d];
    if (L.quat) for (const q of L.quat) slerpArr(B, A + q, B, Bo + q, k, out, q);
    if (L.pos) {   // centripetal-ish Catmull-Rom with non-uniform times (Hermite)
      const hasP = ia > 0 && !this.cut[(this.head + ia) % this.K], hasN = ib < len - 1 && !this.cut[(this.head + ib + 1) % this.K];
      const P = hasP ? this.slot(ia - 1) : A, N = hasN ? this.slot(ib + 1) : Bo;
      const tp = hasP ? this.tsAt(ia - 1) : ta, tn = hasN ? this.tsAt(ib + 1) : tb, span = tb - ta;
      const sa = hasP ? span / Math.max(1e-6, tb - tp) : 1, sb = hasN ? span / Math.max(1e-6, tn - ta) : 1;
      const k2 = k * k, k3 = k2 * k, h00 = 2 * k3 - 3 * k2 + 1, h10 = k3 - 2 * k2 + k, h01 = -2 * k3 + 3 * k2, h11 = k3 - k2;
      for (const a of L.pos) for (let c = 0; c < 3; c++) {
        const pa = B[A + a + c], pb = B[Bo + a + c];
        const ma = (pb - B[P + a + c]) * sa, mb = (B[N + a + c] - pa) * sb;
        out[a + c] = h00 * pa + h10 * ma + h01 * pb + h11 * mb;
      }
    }
    return 1;
  }
  // live sample with the smooth playback clock + correction easing
  sample(out, tNow = now()) {
    if (!this.len) return false;
    const c = this.clock, tgt = c.target(tNow);
    const dtm = this.rtInit ? Math.max(0, Math.min(100, tNow - this.lastNow)) : 0;
    if (!this.rtInit || Math.abs(tgt - this.rt) > 300) { this.rt = tgt; this.rtInit = true; this.hasOut = false; }
    else this.rt += dtm * (1 + clamp((tgt - this.rt) * 0.002, -0.08, 0.08));
    this.lastNow = tNow;
    const r = this.evalAt(this.rt, out);
    this.stats.frames++; if (r === 2) this.stats.exFrames++;
    const L = this.L, E = this.err, fresh = this.pushes !== this.seenPushes; this.seenPushes = this.pushes;
    // a new packet changed the extrapolation base (or ended an extrapolation): absorb the jump into an easing error
    let snapped = false;
    if (this.hasOut && fresh && (r === 2 || this.wasEx) && L.pos) {
      const rr = L.root ?? 0; const dx = this.prev[rr] - out[rr], dz = this.prev[rr + 2] - out[rr + 2];
      if (dx * dx + dz * dz > 4) snapped = true;
      else for (const a of L.pos) for (let j = 0; j < 3; j++) E[a + j] = this.prev[a + j] + this.vel[a + j] * dtm - out[a + j];   // continue last frame's motion, ease the rest
    }
    if (snapped || !this.hasOut) E.fill(0);
    if (L.pos) {
      const f = Math.exp(-dtm / EASE_TAU);
      for (const a of L.pos) for (let j = 0; j < 3; j++) { const e = E[a + j]; if (e !== 0) { out[a + j] += e; E[a + j] = Math.abs(e * f) < 1e-4 ? 0 : e * f; } }
    }
    this.wasEx = r === 2; this.ex = r === 2;
    if (L.pos && dtm > 0) for (const a of L.pos) for (let j = 0; j < 3; j++) this.vel[a + j] = this.hasOut && !snapped ? (out[a + j] - this.prev[a + j]) / dtm : 0;
    for (let j = 0; j < this.n; j++) this.prev[j] = out[j]; this.hasOut = true;
    return true;
  }
}
const tracks = new Map();
function track(key, layout, clockKey) {
  let t = tracks.get(key);
  if (!t || t.L !== layout) { t = new Track(clockOf(clockKey ?? key), layout); tracks.set(key, t); }
  return t;
}
function dropTrack(key) { tracks.delete(key); clocks.delete(key); }

/* ---------------- layouts used by net.js ---------------- */
// player row (35+1): head pos 0 / quat 3, L pos 7 / quat 10, R pos 14 / quat 17, blade base 21 / tip 24, curls 27..30,
// held-weapon quat 31..34, flags 35 (discrete)
const PLAYER = { n: 36, pos: [0, 7, 14, 21, 24], quat: [3, 10, 17, 31], disc: [35], root: 0, cut: 2.5, k: 40 };
const ENEMY = { n: 4, pos: [0], ang: [3], root: 0, cut: 4, k: 24 };

/* ---------------- self history (victim-side rewind) ---------------- */
const SH_N = 128; const shT = new Float64Array(SH_N), shP = new Float32Array(SH_N * 9); let shHead = 0, shLen = 0;
function recordSelf() {
  const inp = game?.input; const h = inp?.head?.pos; if (!h) return;
  const l = inp.left?.pos || h, r = inp.right?.pos || h, t = now();
  if (shLen && t - shT[(shHead + shLen - 1) % SH_N] < 4) return;
  const i = (shHead + shLen) % SH_N; if (shLen < SH_N) shLen++; else shHead = (shHead + 1) % SH_N;
  shT[i] = t; const o = i * 9;
  shP[o] = h.x; shP[o + 1] = h.y; shP[o + 2] = h.z; shP[o + 3] = l.x; shP[o + 4] = l.y; shP[o + 5] = l.z; shP[o + 6] = r.x; shP[o + 7] = r.y; shP[o + 8] = r.z;
}
const selfAt = new Float32Array(9);
function selfPoseAt(t) {
  if (!shLen) return false;
  const first = shT[shHead], last = shT[(shHead + shLen - 1) % SH_N];
  if (t <= first || t >= last) { const o = ((t <= first ? shHead : (shHead + shLen - 1)) % SH_N) * 9; for (let j = 0; j < 9; j++) selfAt[j] = shP[o + j]; return t >= first - 50; }
  let lo = 0, hi = shLen - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (shT[(shHead + m) % SH_N] <= t) lo = m; else hi = m; }
  const ia = (shHead + lo) % SH_N, ib = (shHead + hi) % SH_N, k = (t - shT[ia]) / Math.max(1e-6, shT[ib] - shT[ia]);
  for (let j = 0; j < 9; j++) selfAt[j] = shP[ia * 9 + j] + (shP[ib * 9 + j] - shP[ia * 9 + j]) * k;
  return true;
}

/* ---------------- hits ---------------- */
let hidN = 1; const hidSeen = new Map(); const hstats = { sent: 0, ok: 0, dup: 0, stale: 0, far: 0, reach: 0, legacy: 0 };
const rewound = { x: 0, y: 0, z: 0, ok: false };
function stampHit(pid, msg, pos) {
  const t = tracks.get(pid);
  msg.vt = t && t.rtInit ? Math.round(t.rt) : undefined;          // the victim-clock time I saw them at
  msg.at = Math.round(now());                                       // my clock (same domain as my pose packets)
  if (pos) msg.px = [Math.round(pos.x * 1000) / 1000, Math.round(pos.y * 1000) / 1000, Math.round(pos.z * 1000) / 1000];
  msg.hid = hidN++; hstats.sent++;
  return msg;
}
function segDist(px, py, pz, ax, ay, az, bx, by, bz) {
  const ux = bx - ax, uy = by - ay, uz = bz - az, L2 = ux * ux + uy * uy + uz * uz;
  let s = L2 > 1e-9 ? ((px - ax) * ux + (py - ay) * uy + (pz - az) * uz) / L2 : 0; s = clamp(s, 0, 1);
  const dx = px - (ax + ux * s), dy = py - (ay + uy * s), dz = pz - (az + uz * s); return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
const _att = new Float32Array(64);
function validateHit(pid, m, layout = PLAYER) {
  rewound.ok = false;
  if (m.hid != null) {
    const key = pid + ':' + m.hid, t = now();
    if (hidSeen.has(key)) { hstats.dup++; return false; }
    hidSeen.set(key, t); if (hidSeen.size > 200) for (const [k, v] of hidSeen) if (t - v > 10000) hidSeen.delete(k);
  }
  if (typeof m.vt !== 'number') { hstats.legacy++; return true; }   // old client: accept as before
  const age = now() - m.vt;
  if (age > MAX_HIT_AGE) { hstats.stale++; return false; }
  // attacker's hands at the moment they swung (their clock → their pose track)
  const at = tracks.get(pid); let reachOk = true;
  if (at && typeof m.at === 'number' && at.evalAt(m.at, _att)) {
    rewound.x = _att[0]; rewound.y = _att[1]; rewound.z = _att[2]; rewound.ok = true;
    if (Array.isArray(m.px)) {
      const [x, y, z] = m.px; const l = layout.pos;
      const dl = Math.hypot(x - _att[l[1]], y - _att[l[1] + 1], z - _att[l[1] + 2]), dr = Math.hypot(x - _att[l[2]], y - _att[l[2] + 1], z - _att[l[2] + 2]);
      reachOk = Math.min(dl, dr) < 2.4;   // longest weapon (spear ~1.9 m) + slack
    }
  }
  if (!reachOk) { hstats.reach++; return false; }
  // my body at the time they saw me
  if (Array.isArray(m.px) && selfPoseAt(m.vt)) {
    const [x, y, z] = m.px, S = selfAt;
    const hx = S[0], hy = S[1], hz = S[2];
    let d = Math.hypot(x - hx, y - hy, z - hz) - 0.15;                                   // head
    d = Math.min(d, segDist(x, y, z, hx, hy - 0.25, hz, hx, Math.max(0.1, hy - 1.05), hz) - 0.24);   // torso
    d = Math.min(d, segDist(x, y, z, hx, hy - 0.3, hz, S[3], S[4], S[5]) - 0.09, segDist(x, y, z, hx, hy - 0.3, hz, S[6], S[7], S[8]) - 0.09);   // arms
    d = Math.min(d, segDist(x, y, z, hx, Math.max(0.1, hy - 1.0), hz, hx, 0.05 + (game?.rig?.position?.y || 0), hz) - 0.14);   // legs
    if (d > 0.4) { hstats.far++; return false; }
  }
  hstats.ok++; return true;
}

/* ---------------- shared enemies ---------------- */
const eRow = new Float32Array(4), eOut = new Float32Array(4);
const eSeen = new Map();   // id -> last snapshot arrival
let lastEs = -1e18, lastEsFrom = null;
// returns false for a stale (reordered) snapshot: net.js then skips enemies.apply() for it
function enemySnap(fromPid, ts, list) {
  if (!Array.isArray(list)) return true; const t = now(); const tsv = typeof ts === 'number' && isFinite(ts) ? ts : null;
  if (tsv === null) return true;
  if (fromPid !== lastEsFrom) { lastEsFrom = fromPid; lastEs = -1e18; }
  if (tsv <= lastEs && tsv > lastEs - 2500) return false;
  lastEs = tsv;
  for (const s of list) {
    if (!s || s.id == null) continue;
    const tr = track('e:' + s.id, ENEMY, 'host:' + fromPid);
    eRow[0] = +s.x || 0; eRow[1] = +s.y || 0; eRow[2] = +s.z || 0; eRow[3] = +s.yaw || 0;
    tr.push(tsv, eRow, t); eSeen.set(s.id, t);
  }
  if (eSeen.size > list.length + 16) for (const [id, v] of eSeen) if (t - v > 5000) { eSeen.delete(id); tracks.delete('e:' + id); pend.delete(id); }
  return true;
}
function sampleEnemy(e) {
  const tr = tracks.get('e:' + e.id); if (!tr || !tr.len) return false;
  if (!tr.sample(eOut)) return false;
  e.pos.x = eOut[0]; e.pos.z = eOut[2]; e.yaw = eOut[3];
  return true;
}
// client-side damage prediction: keep my unconfirmed damage on the bar until the host's HP drops by it (or 1 s passes)
const pend = new Map();   // id -> {amt, t, lastHost}
function predictEnemyDamage(id, amount) {
  let p = pend.get(id); if (!p) { p = { amt: 0, t: 0, lastHost: null }; pend.set(id, p); }
  p.amt += amount; p.t = now();
  const e = game?.enemies?.list?.().find?.((x) => x.id === id); if (e) e._predUntil = (game.time || 0) + 0.5;
}
function enemyHp(e, hostHp) {
  const p = pend.get(e.id); if (!p) return hostHp;
  if (p.lastHost !== null && hostHp < p.lastHost) p.amt = Math.max(0, p.amt - (p.lastHost - hostHp));   // host applied (some of) it
  p.lastHost = hostHp;
  if (now() - p.t > 1000) p.amt = 0;
  if (p.amt <= 0) return hostHp;
  return hostHp > 0 ? Math.max(1, hostHp - p.amt) : hostHp;
}
function holdEnemyState(e, s) { return s.s !== 'dead' && e._predUntil > (game?.time || 0) && (e.state === 'stagger' || e.anim === 'hit'); }

/* ---------------- net.js receive hook (Helper 1's transport calls these) ---------------- */
// net.js: game.netsync.push(r, snap /*Float32Array SNAP_N*/, ts /*sender ms*/, seq) and game.netsync.sample(r, out, nowMs) -> bool
const layouts = new Map();
function layoutFor(n) {   // the player row: head 0/3, L 7/10, R 14/17, blade 21/24, curls 27..30, held-weapon quat 31..34, extras after
  let L = layouts.get(n); if (L) return L;
  L = { n, pos: [0, 7, 14].concat(n >= 27 ? [21, 24] : []), quat: [3, 10, 17].concat(n >= 35 ? [31] : []), root: 0, cut: 2.5, k: 40 };
  layouts.set(n, L); return L;
}
function push(r, snap, ts, seq) {
  if (!r || !snap || typeof ts !== 'number' || !isFinite(ts)) return false;
  const tr = track(r.pid, layoutFor(snap.length)); tr.push(ts, snap); r.nsTrack = tr; return true;
}
function sample(r, out, tNow) {
  const tr = r && tracks.get(r.pid); if (!tr || !tr.len || tr.n !== out.length) return false;
  return tr.sample(out, tNow ?? now());
}
function forget(r) { if (r?.pid != null) dropTrack(r.pid); }

/* ---------------- module ---------------- */
const api = {
  PLAYER, ENEMY, push, sample, forget, track, dropTrack, getTrack: (k) => tracks.get(k), clockOf, recordSelf, selfPoseAt, get selfAt() { return selfAt; },
  stampHit, validateHit, get rewound() { return rewound; }, get hitStats() { return hstats; },
  enemySnap, sampleEnemy, predictEnemyDamage, enemyHp, holdEnemyState,
  info() { const o = {}; for (const [k, t] of tracks) if (!String(k).startsWith('e:')) o[k] = { delay: Math.round(t.clock.delay), jitter: +t.clock.jit.toFixed(1), ivl: +t.clock.ivl.toFixed(1), len: t.len, ...t.stats }; return o; },
};
export function init(g) { game = g; g.netsync = api; return api; }
export function update() { recordSelf(); }
export default { init, update };
