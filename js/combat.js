// SwordSlash 27 — combat.js  (COMBAT helper)
// Blade-vs-blade blocking, clashes with sparks, swing trails, jump-rope whooshes, body hit tests and all
// combat sounds (synthesised with WebAudio — no sound files).
//
// API (see docs/CONTRACT.md):
//   segDist(a1, b1, a2, b2, out?) -> { d, p1, p2 }      closest points between segments [a1,b1] and [a2,b2]
//   createCombat({ THREE, scene, getAudio, getOutput?, listener?, audioDest? }) -> combat
//     getOutput: () => GainNode|null — the game's master volume; all combat sounds go through it.
//     listener : Object3D (usually the camera) used for 3D sound panning + billboarding hit rings.
//                Can also be set later with combat.setListener(obj). Without it sounds are not panned.
//     audioDest: optional AudioNode to connect the combat mix to (default ctx.destination).
//   combat.swordFX(id) -> { update(base, tip, dt), reset(), setVisible(b), dispose() }
//       call update every frame for EVERY sword (own, remote, bots) with world base/tip of the blade.
//       Draws the white-gray swing trail and plays one jump-rope "vwip" per swing (3D-panned).
//       Use the same id as in resolveBlade others[].id / bodyHit({id}) so swing tracking is shared.
//   combat.resolveBlade({ id?, hand:{pos,quat}, base, tip, others:[{id,base,tip,vel}], dt, selfVel? })
//       -> { quat, handQuat, base, tip, contact }   (the object and its vectors are REUSED every call)
//       quat     : corrected WORLD quaternion of the sword group (= correctedHand * Rx(-1.22)), or null
//       handQuat : the same correction applied to the hand/grip quaternion (handy if you rotate a parent), or null
//       base/tip : corrected world blade end points (always valid: equal to the input when no contact)
//       contact  : null | { id, point, clash, strength, fresh }  fresh = first frame of an impact
//       resolveBlade plays the clash/block effects itself (sparks + clang/clink) — the core only needs to
//       do haptics from `contact` (e.g. strong pulse when contact.fresh, light buzz while sliding) and tell
//       bots (bots.notifyBlocked(contact.id)) when contact.fresh.
//   combat.clash(point, strength) / combat.block(point, strength?) / combat.hit(point, color)
//   combat.update(dt)                                   particles, rings, listener
//   combat.bodyHit({ id?, base, tip, vel }, capsules) -> null | { point, part, speed }
//       returns null for a blade whose current swing was blocked/clashed (pass the id you use elsewhere).
//   combat.wasBlocked(id) -> bool, combat.setListener(obj), combat.stats (counters), combat.dispose()

const RX = -1.22;            // sword mount rotation about X (hand convention)
const BLADE_R = 0.016;       // half thickness used for blade-vs-blade separation
const SEP = 2 * BLADE_R;     // wanted distance between two touching blades
const SLIP_ANGLE = 1.15;     // rad: if the hand pushes further than this past a blade, the sword slips through
const CLASH_SPEED = 2.0;     // m/s tip speed for both blades
const WHOOSH_ON = 3.0, WHOOSH_REARM = 1.5;
const TRAIL_ON = 2.6, TRAIL_OFF = 1.8, TRAIL_LIFE = 0.13, TRAIL_N = 18;

// ---------------------------------------------------------------------------------------------- segDist
function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
// Non-allocating core: writes closest points into p1/p2, returns squared distance; also sets _s/_t.
let _s = 0, _t = 0;
function segClosest(a1, b1, a2, b2, p1, p2) {
  const d1x = b1.x - a1.x, d1y = b1.y - a1.y, d1z = b1.z - a1.z;
  const d2x = b2.x - a2.x, d2y = b2.y - a2.y, d2z = b2.z - a2.z;
  const rx = a1.x - a2.x, ry = a1.y - a2.y, rz = a1.z - a2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s, t;
  if (a <= 1e-12 && e <= 1e-12) { s = t = 0; }
  else if (a <= 1e-12) { s = 0; t = clamp01(f / e); }
  else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-12) { t = 0; s = clamp01(-c / a); }
    else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
      s = den > 1e-12 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  p1.set(a1.x + d1x * s, a1.y + d1y * s, a1.z + d1z * s);
  p2.set(a2.x + d2x * t, a2.y + d2y * t, a2.z + d2z * t);
  _s = s; _t = t;
  return p1.distanceToSquared(p2);
}
export function segDist(a1, b1, a2, b2, out) {
  const o = out || { d: 0, p1: a1.clone(), p2: a2.clone() };
  o.d = Math.sqrt(segClosest(a1, b1, a2, b2, o.p1, o.p2));
  return o;
}

// ---------------------------------------------------------------------------------------------- audio
function makeAudio(getAudio, audioDest, getOutput) {
  let ctx = null, master = null, comp = null, outNode = null, noise = null, listenerObj = null;
  const lp = { x: 0, y: 0, z: 0 };
  function get() {
    const c = getAudio ? getAudio() : null;
    if (!c || c.state !== 'running') return null;
    if (c !== ctx) {
      ctx = c;
      comp = c.createDynamicsCompressor(); outNode = null;
      comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.15;
      master = c.createGain(); master.gain.value = 0.9;
      master.connect(comp);
      const len = Math.floor(c.sampleRate * 1.0), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      noise = buf;
    }
    // route through the game's master volume node (getOutput) when it exists, else audioDest / destination
    let o = getOutput ? getOutput() : null;
    if (!o || o.context !== c) o = audioDest && audioDest.context === c ? audioDest : c.destination;
    if (o !== outNode) { if (outNode) comp.disconnect(); comp.connect(o); outNode = o; }
    return ctx;
  }
  // output node for a sound at world point p (or null = not positioned). Returns null if too far.
  function out(c, p, maxDist = 40) {
    if (!p || !listenerObj) return master;
    const dx = p.x - lp.x, dy = p.y - lp.y, dz = p.z - lp.z;
    if (dx * dx + dy * dy + dz * dz > maxDist * maxDist) return null;
    const pn = c.createPanner();
    pn.panningModel = 'equalpower'; pn.distanceModel = 'inverse'; pn.refDistance = 1.2; pn.rolloffFactor = 1.4; pn.maxDistance = 60;
    if (pn.positionX) { pn.positionX.value = p.x; pn.positionY.value = p.y; pn.positionZ.value = p.z; } else pn.setPosition(p.x, p.y, p.z);
    pn.connect(master);
    return pn;
  }
  function noiseSrc(c, t, dur) {
    const s = c.createBufferSource(); s.buffer = noise;
    const off = Math.random() * Math.max(0, 1 - dur - 0.05);
    s.start(t, off, dur + 0.02); return s;
  }
  function env(g, t, a, peak, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  function partials(c, t, o, freqs, decays, gains, level) {
    for (let i = 0; i < freqs.length; i++) {
      const os = c.createOscillator(); os.type = 'sine';
      os.frequency.value = freqs[i] * (0.97 + Math.random() * 0.06);
      const g = c.createGain(); env(g, t, 0.002, gains[i] * level, decays[i]);
      os.connect(g); g.connect(o); os.start(t); os.stop(t + decays[i] + 0.02);
    }
  }
  const api = {
    stats: { whoosh: 0, clang: 0, clink: 0, thud: 0 },
    setListener(o) { listenerObj = o || null; },
    updateListener() {
      if (!listenerObj) return;
      const c = get(); const e = listenerObj.matrixWorld.elements;
      lp.x = e[12]; lp.y = e[13]; lp.z = e[14];
      if (!c) return;
      const L = c.listener;
      // forward = -Z column, up = +Y column of the listener's world matrix
      let fx = -e[8], fy = -e[9], fz = -e[10]; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
      let ux = e[4], uy = e[5], uz = e[6]; const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      if (L.positionX) {
        L.positionX.value = lp.x; L.positionY.value = lp.y; L.positionZ.value = lp.z;
        L.forwardX.value = fx; L.forwardY.value = fy; L.forwardZ.value = fz;
        L.upX.value = ux; L.upY.value = uy; L.upZ.value = uz;
      } else { L.setPosition(lp.x, lp.y, lp.z); L.setOrientation(fx, fy, fz, ux, uy, uz); }
    },
    // Jump rope whipped fast: airy band-passed noise with a quick up-down frequency sweep + faint whistle.
    whoosh(p, speed) {
      const c = get(); if (!c) return;
      const o = out(c, p, 25); if (!o) return;
      api.stats.whoosh++;
      const k = Math.min(1, Math.max(0, (speed - WHOOSH_ON) / 8));
      const t = c.currentTime + 0.005, dur = 0.24 - 0.09 * k, pk = t + dur * 0.42;
      const fp = 1250 + 2100 * k, lvl = 0.22 + 0.5 * k;
      const src = noiseSrc(c, t, dur);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(fp * 0.32, t); bp.frequency.exponentialRampToValueAtTime(fp, pk);
      bp.frequency.exponentialRampToValueAtTime(fp * 0.55, t + dur);
      const bp2 = c.createBiquadFilter(); bp2.type = 'bandpass'; bp2.Q.value = 9;      // whistly "wire" band
      bp2.frequency.setValueAtTime(fp * 0.7, t); bp2.frequency.exponentialRampToValueAtTime(fp * 2.1, pk);
      bp2.frequency.exponentialRampToValueAtTime(fp * 1.2, t + dur);
      const g = c.createGain(), g2 = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(lvl * 0.25, t + dur * 0.2);
      g.gain.exponentialRampToValueAtTime(lvl, pk);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      g2.gain.value = 0.9;
      src.connect(bp); bp.connect(g); src.connect(bp2); bp2.connect(g2); g2.connect(g); g.connect(o);
      // faint whistle
      const os = c.createOscillator(), og = c.createGain(); os.type = 'sine';
      os.frequency.setValueAtTime(fp * 0.9, t); os.frequency.exponentialRampToValueAtTime(fp * 1.6, pk);
      os.frequency.exponentialRampToValueAtTime(fp * 1.1, t + dur);
      og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.025 * lvl, pk);
      og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      os.connect(og); og.connect(o); os.start(t); os.stop(t + dur + 0.02);
    },
    clang(p, s) {   // loud ringing metal clash
      const c = get(); if (!c) return; const o = out(c, p); if (!o) return;
      api.stats.clang++;
      const t = c.currentTime + 0.002, lvl = 0.35 + 0.45 * s;
      partials(c, t, o, [587, 1393, 2289, 3511, 4870, 6230], [1.3, 1.0, 0.8, 0.55, 0.4, 0.25], [0.5, 0.42, 0.35, 0.25, 0.18, 0.12], lvl);
      const n = noiseSrc(c, t, 0.06), hp = c.createBiquadFilter(), g = c.createGain();
      hp.type = 'highpass'; hp.frequency.value = 2200; env(g, t, 0.001, 0.9 * lvl, 0.06);
      n.connect(hp); hp.connect(g); g.connect(o);
    },
    clink(p, s) {   // light blade-on-blade tick
      const c = get(); if (!c) return; const o = out(c, p); if (!o) return;
      api.stats.clink++;
      const t = c.currentTime + 0.002, lvl = 0.12 + 0.3 * s;
      partials(c, t, o, [2637, 4119, 5880], [0.22, 0.15, 0.1], [0.5, 0.35, 0.25], lvl);
      const n = noiseSrc(c, t, 0.02), hp = c.createBiquadFilter(), g = c.createGain();
      hp.type = 'highpass'; hp.frequency.value = 3500; env(g, t, 0.001, 0.5 * lvl, 0.02);
      n.connect(hp); hp.connect(g); g.connect(o);
    },
    thud(p) {       // body hit on armour: low thump + small plate clank
      const c = get(); if (!c) return; const o = out(c, p); if (!o) return;
      api.stats.thud++;
      const t = c.currentTime + 0.002;
      const n = noiseSrc(c, t, 0.16), lpf = c.createBiquadFilter(), g = c.createGain();
      lpf.type = 'lowpass'; lpf.frequency.setValueAtTime(900, t); lpf.frequency.exponentialRampToValueAtTime(180, t + 0.14);
      env(g, t, 0.003, 0.9, 0.16); n.connect(lpf); lpf.connect(g); g.connect(o);
      const os = c.createOscillator(), og = c.createGain(); os.type = 'sine';
      os.frequency.setValueAtTime(120, t); os.frequency.exponentialRampToValueAtTime(48, t + 0.16);
      env(og, t, 0.004, 0.8, 0.18); os.connect(og); og.connect(o); os.start(t); os.stop(t + 0.2);
      partials(c, t, o, [1710, 2650], [0.12, 0.08], [0.25, 0.15], 0.6);
    },
  };
  return api;
}

// ---------------------------------------------------------------------------------------------- combat
export function createCombat({ THREE, scene, getAudio, getOutput = null, listener = null, audioDest = null }) {
  const V = () => new THREE.Vector3();
  const audio = makeAudio(getAudio, audioDest, getOutput);
  if (listener) audio.setListener(listener);
  let listenerObj = listener, time = 0;
  const stats = audio.stats; stats.clash = 0; stats.block = 0; stats.hit = 0; stats.swings = 0;

  // ---- shared swing tracker (per sword id): swing state + "this swing was blocked" ----
  const swings = new Map();
  function swing(id) {
    let s = swings.get(id);
    if (!s) { s = { speed: 0, armed: true, slowT: 0, lastWhoosh: -9, blockedUntil: -1, blockedSwing: false, seen: 0 }; swings.set(id, s); }
    return s;
  }
  function markBlocked(id) { if (id == null) return; const s = swing(id); s.blockedSwing = true; s.blockedUntil = time + 0.35; }
  function isBlocked(id) { const s = id != null && swings.get(id); return !!s && (s.blockedSwing || time < s.blockedUntil); }
  function trackSpeed(s, v, dt) {           // smoothed speed (fast attack, slower release) + swing re-arm
    const k = v > s.speed ? Math.min(1, dt / 0.03) : Math.min(1, dt / 0.07);
    s.speed += (v - s.speed) * k; s.seen = time;
    if (s.speed < WHOOSH_REARM) {
      s.slowT += dt;
      if (s.slowT > 0.09) { s.armed = true; if (time >= s.blockedUntil) s.blockedSwing = false; }
    } else s.slowT = 0;
  }

  // ---- sparks: one Points + one LineSegments (streaks), additive, pooled ----
  const MAXS = 160;
  const sp = { pos: new Float32Array(MAXS * 3), vel: new Float32Array(MAXS * 3), life: new Float32Array(MAXS), max: new Float32Array(MAXS), hot: new Float32Array(MAXS) };
  let sparkHead = 0, sparksAlive = 0;
  const dotTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 32; const g = cv.getContext('2d');
    const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32); const t = new THREE.CanvasTexture(cv); return t;
  })();
  const ptGeo = new THREE.BufferGeometry();
  const ptPos = new THREE.BufferAttribute(new Float32Array(MAXS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const ptCol = new THREE.BufferAttribute(new Float32Array(MAXS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  ptGeo.setAttribute('position', ptPos); ptGeo.setAttribute('color', ptCol); ptGeo.setDrawRange(0, 0);
  const ptMat = new THREE.PointsMaterial({ size: 0.028, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
  const points = new THREE.Points(ptGeo, ptMat); points.frustumCulled = false; points.renderOrder = 10;
  const lnGeo = new THREE.BufferGeometry();
  const lnPos = new THREE.BufferAttribute(new Float32Array(MAXS * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const lnCol = new THREE.BufferAttribute(new Float32Array(MAXS * 6), 3).setUsage(THREE.DynamicDrawUsage);
  lnGeo.setAttribute('position', lnPos); lnGeo.setAttribute('color', lnCol); lnGeo.setDrawRange(0, 0);
  const lnMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const lines = new THREE.LineSegments(lnGeo, lnMat); lines.frustumCulled = false; lines.renderOrder = 10;
  points.visible = lines.visible = false;
  scene.add(points); scene.add(lines);

  function emit(p, n, vMin, vMax, lifeMin, lifeMax, hot, dir) {
    for (let k = 0; k < n; k++) {
      const i = sparkHead; sparkHead = (sparkHead + 1) % MAXS;
      // random direction (biased towards dir if given), mostly upward-ish
      let x = Math.random() * 2 - 1, y = Math.random() * 2 - 1, z = Math.random() * 2 - 1;
      const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
      if (dir) { x += dir.x * 0.8; y += dir.y * 0.8; z += dir.z * 0.8; }
      y += 0.45; const l2 = Math.hypot(x, y, z) || 1;
      const sp0 = vMin + Math.random() * (vMax - vMin);
      sp.pos[i * 3] = p.x; sp.pos[i * 3 + 1] = p.y; sp.pos[i * 3 + 2] = p.z;
      sp.vel[i * 3] = x / l2 * sp0; sp.vel[i * 3 + 1] = y / l2 * sp0; sp.vel[i * 3 + 2] = z / l2 * sp0;
      sp.max[i] = sp.life[i] = lifeMin + Math.random() * (lifeMax - lifeMin); sp.hot[i] = hot;
    }
    points.visible = lines.visible = true;
  }
  function updateSparks(dt) {
    if (!points.visible) return;
    let n = 0; const P = ptPos.array, C = ptCol.array, LP = lnPos.array, LC = lnCol.array;
    const drag = Math.exp(-dt * 2.2);
    for (let i = 0; i < MAXS; i++) {
      if (sp.life[i] <= 0) continue;
      sp.life[i] -= dt; if (sp.life[i] <= 0) continue;
      const j = i * 3;
      sp.vel[j] *= drag; sp.vel[j + 1] = sp.vel[j + 1] * drag - 9.8 * dt; sp.vel[j + 2] *= drag;
      sp.pos[j] += sp.vel[j] * dt; sp.pos[j + 1] += sp.vel[j + 1] * dt; sp.pos[j + 2] += sp.vel[j + 2] * dt;
      const f = sp.life[i] / sp.max[i];                         // 1 -> 0
      const a = f * f * (0.6 + 0.4 * sp.hot[i]);
      const r = a, g = a * (0.45 + 0.5 * f), b = a * (0.12 + 0.75 * f * f * sp.hot[i]);
      const o = n * 3;
      P[o] = sp.pos[j]; P[o + 1] = sp.pos[j + 1]; P[o + 2] = sp.pos[j + 2];
      C[o] = r; C[o + 1] = g; C[o + 2] = b;
      const q = n * 6, st = 0.022;                               // streak = 22 ms of travel
      LP[q] = sp.pos[j]; LP[q + 1] = sp.pos[j + 1]; LP[q + 2] = sp.pos[j + 2];
      LP[q + 3] = sp.pos[j] - sp.vel[j] * st; LP[q + 4] = sp.pos[j + 1] - sp.vel[j + 1] * st; LP[q + 5] = sp.pos[j + 2] - sp.vel[j + 2] * st;
      LC[q] = r; LC[q + 1] = g; LC[q + 2] = b; LC[q + 3] = r * 0.15; LC[q + 4] = g * 0.1; LC[q + 5] = b * 0.05;
      n++;
    }
    sparksAlive = n;
    ptGeo.setDrawRange(0, n); lnGeo.setDrawRange(0, n * 2);
    if (n) {
      ptPos.addUpdateRange(0, n * 3); ptCol.addUpdateRange(0, n * 3); lnPos.addUpdateRange(0, n * 6); lnCol.addUpdateRange(0, n * 6);
      ptPos.needsUpdate = ptCol.needsUpdate = lnPos.needsUpdate = lnCol.needsUpdate = true;
    } else points.visible = lines.visible = false;
  }

  // ---- flashes / hit rings (small pool, billboarded towards the listener) ----
  const ringGeo = new THREE.RingGeometry(0.05, 0.075, 28);
  const flashGeo = new THREE.CircleGeometry(0.05, 16);
  const rings = [];
  for (let i = 0; i < 6; i++) {
    const isFlash = i >= 3;
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff, map: isFlash ? dotTex : null, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(isFlash ? flashGeo : ringGeo, m); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 11;
    scene.add(mesh); rings.push({ mesh, t: 0, dur: 0, s0: 1, s1: 1, flash: isFlash });
  }
  const tmpCol = new THREE.Color();
  function ring(p, color, dur, s0, s1, flash) {
    let best = null;
    for (const r of rings) if (r.flash === flash && (!best || r.t >= r.dur || (best.t < best.dur && r.t / r.dur > best.t / best.dur))) best = r;
    best.t = 0; best.dur = dur; best.s0 = s0; best.s1 = s1;
    best.mesh.position.copy(p); best.mesh.material.color.copy(tmpCol.set(color)); best.mesh.visible = true;
  }
  const lpos = V();
  function updateRings(dt) {
    if (listenerObj) lpos.setFromMatrixPosition(listenerObj.matrixWorld);
    for (const r of rings) {
      if (!r.mesh.visible) continue;
      r.t += dt; if (r.t >= r.dur) { r.mesh.visible = false; continue; }
      const f = r.t / r.dur;
      r.mesh.scale.setScalar(r.s0 + (r.s1 - r.s0) * (1 - (1 - f) * (1 - f)));
      r.mesh.material.opacity = (1 - f) * (1 - f);
      if (listenerObj) r.mesh.lookAt(lpos);
    }
  }

  // ---- effects ----
  const tv = V();
  function clash(point, strength = 1) {
    const s = Math.max(0.2, Math.min(1, strength));
    stats.clash++;
    emit(point, 8 + Math.round(8 * s), 2.2, 4.5 + 2.5 * s, 0.25, 0.55, 1, null);
    ring(point, 0xfff2c0, 0.09, 1.4, 3.2 + 2 * s, true);
    audio.clang(point, s);
  }
  function block(point, strength = 0.4) {
    const s = Math.max(0, Math.min(1, strength));
    stats.block++;
    emit(point, 2 + Math.round(3 * s), 1.0, 2.2 + 1.5 * s, 0.12, 0.3, 0.6, null);
    if (s > 0.35) ring(point, 0xfff0d0, 0.06, 0.8, 1.6, true);
    audio.clink(point, s);
  }
  function hit(point, color = 0xffffff) {
    stats.hit++;
    ring(point, color, 0.28, 1.0, 4.0, false);
    ring(point, 0xffffff, 0.08, 1.5, 3.0, true);
    emit(point, 6, 1.2, 3.2, 0.15, 0.35, 0.5, null);
    audio.thud(point);
  }

  // ---- swordFX: trail + whoosh ----
  const trailMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const trailIndex = (() => {
    const idx = new Uint16Array((TRAIL_N - 1) * 6);
    for (let i = 0; i < TRAIL_N - 1; i++) {
      const a = i * 2, o = i * 6; idx[o] = a; idx[o + 1] = a + 1; idx[o + 2] = a + 2; idx[o + 3] = a + 1; idx[o + 4] = a + 3; idx[o + 5] = a + 2;
    }
    return new THREE.BufferAttribute(idx, 1);
  })();
  const fxList = new Set();
  function swordFX(id) {
    const geo = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array(TRAIL_N * 6), 3).setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.BufferAttribute(new Float32Array(TRAIL_N * 8), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', pos); geo.setAttribute('color', col); geo.setIndex(trailIndex); geo.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(geo, trailMat); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 5;
    scene.add(mesh);
    // ring buffer of samples
    const sb = new Float32Array(TRAIL_N * 3), stp = new Float32Array(TRAIL_N * 3), sAge = new Float32Array(TRAIL_N).fill(99), sW = new Float32Array(TRAIL_N);
    let head = 0, has = false, trailOn = false, pending = -1, peak = 0, visible = true;
    const prevTip = V(), mid = V();
    const st = swing(id);
    const fx = {
      id, mesh,
      reset() { has = false; trailOn = false; sAge.fill(99); mesh.visible = false; st.speed = 0; st.armed = true; pending = -1; },
      setVisible(b) { visible = b; if (!b) mesh.visible = false; },
      update(base, tip, dt) {
        if (!(dt > 0)) return;
        let v = has ? tip.distanceTo(prevTip) / dt : 0;
        if (v > 45) { v = 0; sAge.fill(99); }                    // teleport / respawn: no whoosh, no trail
        prevTip.copy(tip); has = true;
        trackSpeed(st, v, dt);
        const spd = st.speed;
        // whoosh: one per swing. On crossing the threshold wait a few ms to catch the peak speed.
        if (st.armed && spd > WHOOSH_ON && time - st.lastWhoosh > 0.22) { st.armed = false; pending = 0; peak = Math.max(spd, v); stats.swings++; }
        if (pending >= 0) {
          peak = Math.max(peak, spd, Math.min(v, spd * 1.6)); pending += dt;
          if (pending >= 0.03 || v < spd * 0.8) { pending = -1; st.lastWhoosh = time; mid.lerpVectors(base, tip, 0.7); audio.whoosh(mid, peak); }
        }
        // trail
        if (spd > TRAIL_ON) trailOn = true; else if (spd < TRAIL_OFF) trailOn = false;
        for (let i = 0; i < TRAIL_N; i++) sAge[i] += dt;
        if (trailOn) {
          head = (head + 1) % TRAIL_N; const o = head * 3;
          sb[o] = base.x + (tip.x - base.x) * 0.22; sb[o + 1] = base.y + (tip.y - base.y) * 0.22; sb[o + 2] = base.z + (tip.z - base.z) * 0.22;
          stp[o] = tip.x; stp[o + 1] = tip.y; stp[o + 2] = tip.z; sAge[head] = 0;
          sW[head] = Math.min(1, (spd - TRAIL_OFF) / 5);
        }
        if (!visible) return;
        // build ribbon newest -> oldest
        const P = pos.array, C = col.array; let n = 0;
        for (let k = 0; k < TRAIL_N; k++) {
          const i = (head - k + TRAIL_N) % TRAIL_N; const age = sAge[i];
          if (age >= TRAIL_LIFE) break;
          const o = i * 3, w = n * 6, c = n * 8;
          P[w] = sb[o]; P[w + 1] = sb[o + 1]; P[w + 2] = sb[o + 2];
          P[w + 3] = stp[o]; P[w + 4] = stp[o + 1]; P[w + 5] = stp[o + 2];
          const f = 1 - age / TRAIL_LIFE, a = f * f * (0.25 + 0.35 * sW[i]);
          C[c] = 0.78; C[c + 1] = 0.79; C[c + 2] = 0.82; C[c + 3] = 0;           // inner edge: transparent
          C[c + 4] = 0.95; C[c + 5] = 0.96; C[c + 6] = 0.98; C[c + 7] = a;      // tip edge: white-gray
          n++;
        }
        if (n >= 2) {
          geo.setDrawRange(0, (n - 1) * 6); mesh.visible = true;
          pos.addUpdateRange(0, n * 6); col.addUpdateRange(0, n * 8); pos.needsUpdate = col.needsUpdate = true;
        } else mesh.visible = false;
      },
      dispose() { scene.remove(mesh); geo.dispose(); fxList.delete(fx); },
    };
    fxList.add(fx);
    return fx;
  }

  // ---- resolveBlade: sword-vs-sword blocking for a held sword ----
  const held = new Map();
  const qMount = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), RX);
  const G = V(), dDes = V(), dRaw = V(), dOut = V(), m = V(), u = V(), dc = V(), tA = V(), tB = V(), oA = V(), oB = V(), oDir = V();
  const cp1 = V(), cp2 = V(), nrm = V(), vSelf = V(), relV = V(), tmp = V(), tmp2 = V();
  const qA = new THREE.Quaternion(), qB = new THREE.Quaternion();
  const qSwordOut = new THREE.Quaternion(), qHandOut = new THREE.Quaternion();
  const res = { quat: null, handQuat: null, base: V(), tip: V(), contact: null };
  const contactObj = { id: null, point: V(), clash: false, strength: 0, fresh: false };

  function heldState(id) {
    let h = held.get(id);
    if (!h) {
      h = { dPrev: V(), hasPrev: false, prevTip: V(), sides: new Map(), smoothQ: new THREE.Quaternion(), smoothing: 0,
        bounce: 0, bounceV: 0, bounceAxis: V(), wasContact: false, lastClash: -9, lastBlockFx: -9 };
      held.set(id, h);
    }
    return h;
  }
  // in-plane hit test: does the blade ray G + t*dir (t in [tb, tt]) meet segment [oA,oB]? -> t of hit or -1
  function rayHits(dir, tb, tt) {
    tA.copy(dir).multiplyScalar(tb - 0.02).add(G); tB.copy(dir).multiplyScalar(tt + 0.02).add(G);
    const d2 = segClosest(tA, tB, oA, oB, cp1, cp2);
    if (d2 > 0.012 * 0.012) return -1;
    return tmp.subVectors(cp1, G).dot(dir);
  }

  function resolveBlade({ id = 'self', hand, base, tip, others = [], dt = 1 / 72, selfVel = null }) {
    const h = heldState(id);
    G.copy(hand.pos);
    dDes.subVectors(tip, base); const bladeLen = dDes.length();
    if (bladeLen < 1e-4) { res.base.copy(base); res.tip.copy(tip); res.contact = null; res.quat = null; res.handQuat = null; return res; }
    dDes.divideScalar(bladeLen);
    const tb = tmp.subVectors(base, G).dot(dDes), tt = tb + bladeLen;
    // own tip velocity
    if (selfVel) vSelf.copy(selfVel); else if (h.hasPrev && dt > 0) vSelf.subVectors(tip, h.prevTip).divideScalar(dt); else vSelf.set(0, 0, 0);
    h.prevTip.copy(tip);
    if (!h.hasPrev) { h.dPrev.copy(dDes); h.hasPrev = true; }

    dRaw.copy(dDes);
    let best = null, bestDepth = -1, bestId = null, bestS = 1, bestT = 0;
    // iterate twice so two blades at once settle
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < others.length; i++) {
        const ob = others[i];
        oA.copy(ob.base); oB.copy(ob.tip); oDir.subVectors(oB, oA); const oLen = oDir.length(); if (oLen < 1e-4) continue;
        // extend other blade a little at the tip (blade radius)
        oB.addScaledVector(oDir, BLADE_R / oLen);
        // plane through grip containing the other blade
        m.subVectors(oA, G).cross(oDir); const ml = m.length();
        let sd = h.sides.get(ob.id);
        if (ml < 1e-5) { continue; }                                   // grip exactly on the other blade's line
        m.divideScalar(ml);
        const md = m.dot(dRaw);
        if (!sd) { sd = { s: md >= 0 ? 1 : -1, contact: false, lastContact: -9, seen: time }; h.sides.set(ob.id, sd); }
        if (pass === 0) sd.cur = false;
        const s = sd.s;
        const dist0 = Math.sqrt(segClosest(G, G, oA, oB, cp1, cp2)); // distance grip -> other blade
        if (dist0 > tt + 0.12) continue;
        // projected (in-plane) direction of the wanted blade
        u.copy(dRaw).addScaledVector(m, -md); const ul = u.length();
        let tHit = -1;
        if (ul > 1e-4) { u.divideScalar(ul); tHit = rayHits(u, tb, tt); }
        if (tHit < 0 && s * md < 0) {
          // swept test: we crossed the plane since last frame — where did we cross?
          const a = s * m.dot(h.dPrev), b = s * md;
          if (a > 0) {
            const f = a / (a - b); dc.copy(h.dPrev).multiplyScalar(1 - f).addScaledVector(dRaw, f);
            dc.addScaledVector(m, -m.dot(dc)); const dl = dc.length();
            if (dl > 1e-4) { dc.divideScalar(dl); tHit = rayHits(dc, tb, tt); if (tHit >= 0) u.copy(dc); }
          }
        }
        if (tHit < 0) continue;
        const sinM = Math.min(0.5, SEP / Math.max(tHit, 0.12));
        const side = s * md;
        if (side >= sinM * 1.25) continue;                               // free (with a little hysteresis band)
        sd.cur = true;
        if (side < sinM) {
          // clamp onto the correct side: keep in-plane part (sliding), fix out-of-plane part
          const cosM = Math.sqrt(1 - sinM * sinM);
          tmp2.copy(u).multiplyScalar(cosM).addScaledVector(m, s * sinM);
          if (tmp2.angleTo(dDes) > SLIP_ANGLE) { sd.s = -s; sd.cur = false; continue; }   // pushed way through: slip
          dRaw.copy(tmp2);
        }
        const depth = sinM - side;
        if (depth > bestDepth) {
          bestDepth = depth; best = ob; bestId = ob.id; bestS = s; bestT = tHit;
          contactObj.point.copy(cp2);
          nrm.copy(m).multiplyScalar(-s);                                 // direction our blade pushes into theirs
        }
      }
    }
    // update sides from the final direction (also for blades we are not touching)
    for (let i = 0; i < others.length; i++) {
      const ob = others[i], sd = h.sides.get(ob.id); if (!sd) continue;
      oDir.subVectors(ob.tip, ob.base); m.subVectors(ob.base, G).cross(oDir); const ml = m.length(); if (ml < 1e-5) continue;
      const md = m.dot(dRaw) / ml;
      if (!sd.cur && Math.abs(md) > 1e-4) sd.s = md >= 0 ? 1 : -1;
      sd.seen = time;
    }
    if (h.sides.size > 8) for (const [k, sd] of h.sides) if (time - sd.seen > 3) h.sides.delete(k);

    // ---- contact effects ----
    let contact = null;
    if (best) {
      const sd = h.sides.get(bestId);
      const fresh = !sd.contact && time - sd.lastContact > 0.12;
      sd.contact = true; sd.lastContact = time;
      // speeds at the contact point (approx: scale tip speed by lever arm)
      const lever = Math.min(1, bestT / tt);
      const myClose = vSelf.dot(nrm) * lever;                 // >0: we move into them
      const ov = best.vel; const theirClose = ov ? -ov.dot(nrm) : 0;
      const mySpd = vSelf.length(), theirSpd = ov ? ov.length() : 0;
      const closing = Math.max(0, myClose) + Math.max(0, theirClose);
      const isClash = mySpd > CLASH_SPEED && theirSpd > CLASH_SPEED && myClose > 0.6 && theirClose > 0.6;
      relV.copy(vSelf); if (ov) relV.sub(ov);
      const slideSpd = relV.length() * lever;
      const strength = Math.min(1, (fresh ? closing : bestDepth * 8 + slideSpd * 0.15) / 7);
      contactObj.id = bestId; contactObj.clash = isClash; contactObj.strength = strength; contactObj.fresh = fresh;
      contact = contactObj;
      if (fresh) {
        if (isClash && time - h.lastClash > 0.15) { h.lastClash = time; clash(contactObj.point, Math.min(1, closing / 8)); }
        else if (closing > 0.5 || slideSpd > 1) { block(contactObj.point, Math.min(1, closing / 6)); h.lastBlockFx = time; }
        // springy recoil away from the other blade, scaled by the impact
        h.bounceV += Math.min(2.2, closing * 0.32); h.bounceAxis.copy(nrm).negate();
        if (closing > 0.5 || isClash) { markBlocked(id); markBlocked(bestId); }
      } else {
        if (slideSpd > 2.2 && time - h.lastBlockFx > 0.14) { h.lastBlockFx = time; block(contactObj.point, Math.min(0.5, slideSpd / 10)); }
        if (closing > 1.0) { markBlocked(id); markBlocked(bestId); }
      }
    }
    for (const [k, sd] of h.sides) if (sd.contact && (!best || k !== bestId) && !sd.cur) sd.contact = false;

    // ---- spring recoil (adds a small, decaying tilt away from the blade; never into it) ----
    const k = 900, c = 2 * Math.sqrt(k) * 0.45;
    const sdt = Math.min(dt, 1 / 30);
    h.bounceV += (-k * h.bounce - c * h.bounceV) * sdt; h.bounce += h.bounceV * sdt;
    if (h.bounce < 0) { h.bounce = 0; if (h.bounceV < 0) h.bounceV *= -0.3; }
    dOut.copy(dRaw);
    if (h.bounce > 1e-4) {
      // tilt toward bounceAxis by angle `bounce` (radians), around grip
      tmp.copy(h.bounceAxis).addScaledVector(dOut, -h.bounceAxis.dot(dOut));
      if (tmp.lengthSq() > 1e-8) { tmp.normalize(); const a = Math.min(0.12, h.bounce); dOut.multiplyScalar(Math.cos(a)).addScaledVector(tmp, Math.sin(a)).normalize(); }
    }
    // ---- smooth release: if the corrected direction jumps when contact ends, ease it out quickly ----
    if (!best && h.wasContact && h.dPrev.angleTo(dOut) > 0.03) { h.smoothQ.setFromUnitVectors(dOut, h.dPrev); h.smoothing = 1; }
    if (best) h.smoothing = 0;
    if (h.smoothing > 0) {
      h.smoothing *= Math.exp(-dt / 0.035);
      if (h.smoothing < 0.02) h.smoothing = 0;
      else { qA.identity().slerp(h.smoothQ, h.smoothing); dOut.applyQuaternion(qA); }
    }
    h.wasContact = !!best;
    h.dPrev.copy(dOut);

    // ---- outputs ----
    res.base.copy(G).addScaledVector(dOut, tb); res.tip.copy(G).addScaledVector(dOut, tt);
    const corrected = dOut.angleTo(dDes) > 1e-4;
    if (corrected) {
      qB.setFromUnitVectors(dDes, dOut);
      qHandOut.copy(qB).multiply(hand.quat);
      qSwordOut.copy(qHandOut).multiply(qMount);
      res.quat = qSwordOut; res.handQuat = qHandOut;
    } else { res.quat = null; res.handQuat = null; }
    res.contact = contact;
    return res;
  }

  // ---- bodyHit: blade vs capsules (swept over the last ~1/30 s to avoid tunnelling) ----
  const hb = V(), ht = V(), hp1 = V(), hp2 = V(), bestP = V(), vBase = V();
  const hitRes = { point: V(), part: '', speed: 0 };
  const recentContacts = [];   // { p:Vector3, t } fallback for blades without id
  function bodyHit(blade, capsules, minSpeed = 1.2) {
    if (!blade || !capsules || !capsules.length) return null;
    const { base, tip, vel } = blade;
    const speed = vel ? vel.length() : 0;
    if (speed < minSpeed) return null;
    if (blade.id != null && isBlocked(blade.id)) return null;
    let bestD = Infinity, part = null;
    const len = tip.distanceTo(base) || 1;
    for (let k = 0; k < 3; k++) {
      const back = k * 0.012;                                     // 0, 12, 24 ms ago
      ht.copy(tip).addScaledVector(vel, -back);
      hb.copy(base).addScaledVector(vel, -back * 0.12 / len);     // base moves much less (rotation about the grip)
      for (let i = 0; i < capsules.length; i++) {
        const cap = capsules[i];
        const d = Math.sqrt(segClosest(hb, ht, cap.a, cap.b, hp1, hp2)) - cap.r - BLADE_R;
        if (d < 0 && d < bestD) { bestD = d; part = cap.part; bestP.copy(hp1).lerp(hp2, 0.5); }
      }
      if (part) break;
    }
    if (!part) return null;
    // no id: refuse if this blade touched another blade very recently near its edge
    if (blade.id == null) for (const rc of contactLog) if (time - rc.t < 0.3 && segClosest(base, tip, rc.p, rc.p, hp1, hp2) < 0.05 * 0.05) return null;
    hitRes.point.copy(bestP); hitRes.part = part; hitRes.speed = speed;
    return hitRes;
  }
  const contactLog = []; for (let i = 0; i < 8; i++) contactLog.push({ p: V(), t: -9 }); let logHead = 0;
  const _block = block, _clash = clash;

  function update(dt) {
    time += dt;
    if (listenerObj) audio.updateListener();
    updateSparks(dt);
    updateRings(dt);
    // swings not updated for a while (sword gone) -> forget
    if (swings.size > 64) for (const [k, s] of swings) if (time - s.seen > 10) swings.delete(k);
  }

  const combat = {
    stats,
    swordFX,
    resolveBlade(o) {
      const r = resolveBlade(o);
      if (r.contact) { const e = contactLog[logHead]; logHead = (logHead + 1) % contactLog.length; e.p.copy(r.contact.point); e.t = time; }
      return r;
    },
    clash: _clash, block: _block, hit,
    update,
    bodyHit,
    wasBlocked: isBlocked,
    markBlocked,
    setListener(o) { listenerObj = o || null; audio.setListener(o); },
    get sparkCount() { return sparksAlive; },
    dispose() {
      for (const fx of [...fxList]) fx.dispose();
      scene.remove(points); scene.remove(lines); ptGeo.dispose(); lnGeo.dispose(); ptMat.dispose(); lnMat.dispose();
      for (const r of rings) { scene.remove(r.mesh); r.mesh.material.dispose(); }
      ringGeo.dispose(); flashGeo.dispose(); trailMat.dispose(); dotTex.dispose();
    },
  };
  return combat;
}
