// audio.js — procedural WebAudio sound effects + per-area ambience.  (Helper 3)
// API: audio.play(name, {pos /*V3 world, optional*/, vol, pitch}), audio.ambient(areaId), audio.setVolume(v), audio.names
// Sounds: click hover open close error coin buy sell equip levelup clang hit whoosh swing growl roar step hammer forge upgrade
//         loot crystal toast death respawn duelBell beep fight hurt block parry skill portal
let game = null, ctx = null, master = null, sfxBus = null, ambBus = null, noiseBuf = null, brownBuf = null;
let vol = 0.8, unlocked = false, wantAmbient = null, amb = null;
const voices = { n: 0 }, lastPlay = {};
let listenerFwd = null, listenerUp = null, listenerPos = null;

function ensureCtx() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
  ctx = new AC({ latencyHint: 'interactive' });
  master = ctx.createGain(); master.gain.value = vol;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
  master.connect(comp); comp.connect(ctx.destination);
  sfxBus = ctx.createGain(); sfxBus.connect(master);
  ambBus = ctx.createGain(); ambBus.gain.value = 0.55; ambBus.connect(master);
  const len = ctx.sampleRate * 2;
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  brownBuf = ctx.createBuffer(1, len, ctx.sampleRate); const b = brownBuf.getChannelData(0); let last = 0;
  for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
  return ctx;
}
function unlock() {
  if (!ensureCtx()) return;
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  unlocked = true;
  if (wantAmbient && !amb) ambient(wantAmbient);
}

/* ---------- building blocks ---------- */
function out(opts, t0) {
  // returns the node a voice should connect to (panner if positional)
  const g = ctx.createGain(); g.gain.value = (opts.vol ?? 1);
  if (opts.pos) {
    const p = ctx.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 1.5; p.maxDistance = 60; p.rolloffFactor = 1.2;
    if (p.positionX) { p.positionX.setValueAtTime(opts.pos.x, t0); p.positionY.setValueAtTime(opts.pos.y, t0); p.positionZ.setValueAtTime(opts.pos.z, t0); } else p.setPosition(opts.pos.x, opts.pos.y, opts.pos.z);
    g.connect(p); p.connect(sfxBus);
  } else g.connect(sfxBus);
  voices.n++; setTimeout(() => { voices.n--; try { g.disconnect(); } catch (_) {} }, ((opts.dur || 1) + 0.2) * 1000);
  return g;
}
function env(node, t, a, peak, dec, end = 0.0001) {
  node.gain.setValueAtTime(0.0001, t); node.gain.exponentialRampToValueAtTime(peak, t + a); node.gain.exponentialRampToValueAtTime(end, t + a + dec);
}
function tone(dst, t, type, f0, f1, a, dec, peak = 0.3, det = 0) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + a + dec); o.detune.value = det;
  const g = ctx.createGain(); env(g, t, a, peak, dec); o.connect(g); g.connect(dst); o.start(t); o.stop(t + a + dec + 0.05); return o;
}
function noise(dst, t, ftype, f0, f1, q, a, dec, peak = 0.3, buf = noiseBuf) {
  const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = 1;
  const f = ctx.createBiquadFilter(); f.type = ftype; f.frequency.setValueAtTime(f0, t); if (f1 && f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + a + dec); f.Q.value = q;
  const g = ctx.createGain(); env(g, t, a, peak, dec); s.connect(f); f.connect(g); g.connect(dst); s.start(t, Math.random() * 1.5); s.stop(t + a + dec + 0.05); return s;
}
function metal(dst, t, base, dec, peak, ratios = [1, 2.76, 5.4, 8.93, 13.3]) {
  ratios.forEach((r, i) => { if (base * r < 16000) tone(dst, t, 'sine', base * r, base * r * 0.995, 0.002, dec / (1 + i * 0.5), peak / (1 + i * 0.7)); });
}

/* ---------- sound recipes ---------- */
const R = {
  click(d, t, p) { tone(d, t, 'sine', 1300 * p, 900 * p, 0.003, 0.05, 0.25); return 0.1; },
  hover(d, t, p) { tone(d, t, 'sine', 2200 * p, 2000 * p, 0.002, 0.02, 0.06); return 0.05; },
  open(d, t, p) { noise(d, t, 'bandpass', 500, 2400, 1.2, 0.04, 0.18, 0.16); tone(d, t + 0.03, 'triangle', 520 * p, 780 * p, 0.01, 0.16, 0.12); return 0.3; },
  close(d, t, p) { noise(d, t, 'bandpass', 2200, 500, 1.2, 0.03, 0.16, 0.14); tone(d, t + 0.02, 'triangle', 700 * p, 420 * p, 0.01, 0.15, 0.1); return 0.3; },
  error(d, t, p) { tone(d, t, 'square', 200 * p, 170 * p, 0.005, 0.18, 0.08); tone(d, t + 0.09, 'square', 160 * p, 140 * p, 0.005, 0.15, 0.06); return 0.35; },
  coin(d, t, p) { metal(d, t, 1650 * p, 0.35, 0.18, [1, 1.5, 2.3]); metal(d, t + 0.07, 2200 * p, 0.45, 0.16, [1, 1.5, 2.3]); return 0.6; },
  buy(d, t, p) { R.coin(d, t, p); R.click(d, t, p); return 0.6; },
  sell(d, t, p) { return R.coin(d, t, p * 0.9); },
  equip(d, t, p) { noise(d, t, 'highpass', 3000, 6000, 0.7, 0.005, 0.25, 0.12); metal(d, t, 1900 * p, 0.5, 0.12); return 0.7; },
  levelup(d, t, p) {
    const n = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    n.forEach((f, i) => { tone(d, t + i * 0.11, 'triangle', f * p, f * p, 0.01, 0.5, 0.18); tone(d, t + i * 0.11, 'sawtooth', f * p, f * p, 0.01, 0.25, 0.03, 7); });
    tone(d, t + 0.6, 'triangle', 1046.5 * p, 1046.5 * p, 0.02, 1.2, 0.2); tone(d, t + 0.6, 'triangle', 1318.5 * p, 1318.5 * p, 0.02, 1.2, 0.14); tone(d, t + 0.6, 'triangle', 1568 * p, 1568 * p, 0.02, 1.2, 0.12);
    for (let i = 0; i < 8; i++) tone(d, t + 0.6 + i * 0.06, 'sine', (2500 + Math.random() * 2000) * p, 0, 0.002, 0.15, 0.05);
    return 2.0;
  },
  clang(d, t, p) { noise(d, t, 'bandpass', 3500, 2000, 2, 0.001, 0.08, 0.5); metal(d, t, 620 * p * (0.95 + Math.random() * 0.1), 0.9, 0.35); return 1.0; },
  block(d, t, p) { return R.clang(d, t, p * 0.8); },
  parry(d, t, p) { R.clang(d, t, p * 1.15); noise(d, t, 'highpass', 5000, 8000, 0.7, 0.002, 0.3, 0.15); return 1.0; },
  hit(d, t, p) { tone(d, t, 'sine', 140 * p, 45 * p, 0.003, 0.18, 0.6); noise(d, t, 'lowpass', 1800, 300, 0.8, 0.002, 0.12, 0.5); return 0.3; },
  // [u6] finisher: grinding resistance (stuttering low scrape) + heavy thud
  grind(d, t, p) { for (let i = 0; i < 6; i++) noise(d, t + i * 0.055, 'bandpass', (520 + i * 40) * p, 260 * p, 3, 0.01, 0.07, 0.22 - i * 0.02, brownBuf); tone(d, t, 'sawtooth', 70 * p, 55 * p, 0.03, 0.35, 0.05); return 0.5; },
  thud(d, t, p) { tone(d, t, 'sine', 95 * p, 38 * p, 0.004, 0.32, 0.75); noise(d, t, 'lowpass', 600, 120, 0.8, 0.003, 0.22, 0.5, brownBuf); return 0.4; },
  hurt(d, t, p) { tone(d, t, 'sine', 110 * p, 50 * p, 0.003, 0.25, 0.6); noise(d, t, 'lowpass', 900, 200, 0.8, 0.002, 0.2, 0.5); tone(d, t, 'sawtooth', 300 * p, 180 * p, 0.005, 0.15, 0.05); return 0.4; },
  whoosh(d, t, p) { noise(d, t, 'bandpass', 350 * p, 1700 * p, 1.6, 0.06, 0.2, 0.35); return 0.3; },
  swing(d, t, p) { return R.whoosh(d, t, p); },
  growl(d, t, p) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(85 * p, t); o.frequency.linearRampToValueAtTime(70 * p, t + 0.8);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 18; const lg = ctx.createGain(); lg.gain.value = 0.12; lfo.connect(lg);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 3;
    const g = ctx.createGain(); env(g, t, 0.08, 0.22, 0.8); lg.connect(g.gain);
    o.connect(f); f.connect(g); g.connect(d); o.start(t); lfo.start(t); o.stop(t + 1); lfo.stop(t + 1);
    noise(d, t, 'bandpass', 400, 250, 2, 0.08, 0.7, 0.1); return 1.1;
  },
  roar(d, t, p) {
    for (const [f, det] of [[52, 0], [55, 12], [78, -8]]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f * p * 1.3, t); o.frequency.exponentialRampToValueAtTime(f * p * 0.8, t + 2.2); o.detune.value = det;
      const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(300, t); fl.frequency.linearRampToValueAtTime(1400, t + 0.5); fl.frequency.linearRampToValueAtTime(300, t + 2.2); fl.Q.value = 4;
      const g = ctx.createGain(); env(g, t, 0.25, 0.3, 2.0); o.connect(fl); fl.connect(g); g.connect(d); o.start(t); o.stop(t + 2.4);
    }
    noise(d, t, 'bandpass', 300, 900, 1.5, 0.3, 1.8, 0.35, brownBuf); return 2.5;
  },
  step(d, t, p) { noise(d, t, 'lowpass', 700 * p, 200, 0.8, 0.004, 0.08, 0.25); return 0.15; },
  hammer(d, t, p) { tone(d, t, 'sine', 120, 60, 0.002, 0.12, 0.5); metal(d, t, 880 * p, 0.7, 0.3, [1, 2.4, 3.9, 6.1]); noise(d, t, 'highpass', 3000, 6000, 1, 0.001, 0.05, 0.3); return 0.9; },
  forge(d, t, p) { R.hammer(d, t, p); R.hammer(d, t + 0.32, p * 1.05); noise(d, t + 0.5, 'highpass', 4000, 2000, 0.5, 0.05, 1.0, 0.12); R.crystal(d, t + 0.7, p); return 1.8; },
  upgrade(d, t, p) { R.hammer(d, t, p); [880, 1108, 1318, 1760].forEach((f, i) => tone(d, t + 0.25 + i * 0.08, 'triangle', f * p, f * p, 0.005, 0.4, 0.12)); return 1.2; },
  loot(d, t, p) { [1318, 1568, 1976, 2637].forEach((f, i) => tone(d, t + i * 0.07, 'sine', f * p, f * p, 0.004, 0.35, 0.14)); return 0.8; },
  crystal(d, t, p) { [2093, 2637, 3136].forEach((f, i) => tone(d, t + i * 0.04, 'sine', f * p, f * p * 1.003, 0.003, 0.9, 0.08)); return 1.1; },
  toast(d, t, p) { tone(d, t, 'sine', 988 * p, 988 * p, 0.005, 0.25, 0.1); tone(d, t + 0.08, 'sine', 1319 * p, 1319 * p, 0.005, 0.3, 0.08); return 0.5; },
  death(d, t, p) { [392, 349, 311, 233].forEach((f, i) => tone(d, t + i * 0.32, 'triangle', f * p, f * p * 0.98, 0.02, 0.7, 0.18)); noise(d, t, 'lowpass', 400, 100, 0.8, 0.3, 1.5, 0.2, brownBuf); return 2.2; },
  respawn(d, t, p) { [392, 523, 659, 784].forEach((f, i) => tone(d, t + i * 0.08, 'sine', f * p, f * p, 0.01, 0.5, 0.12)); return 1.0; },
  duelBell(d, t, p) { metal(d, t, 420 * p, 2.5, 0.3, [1, 2.0, 2.76, 4.07, 5.4]); return 2.6; },
  beep(d, t, p) { tone(d, t, 'square', 880 * p, 880 * p, 0.005, 0.15, 0.07); return 0.2; },
  fight(d, t, p) { tone(d, t, 'square', 1320 * p, 1320 * p, 0.005, 0.45, 0.08); R.duelBell(d, t, p * 1.3); return 2.6; },
  skill(d, t, p) { noise(d, t, 'bandpass', 600, 4000, 2, 0.05, 0.3, 0.2); tone(d, t, 'sawtooth', 220 * p, 880 * p, 0.02, 0.3, 0.06); return 0.4; },
  portal(d, t, p) { noise(d, t, 'bandpass', 200, 3000, 3, 0.4, 1.2, 0.25); tone(d, t, 'sine', 110 * p, 440 * p, 0.3, 1.2, 0.15); return 1.7; },
};

export function play(name, opts = {}) {
  if (!ctx || !unlocked || ctx.state !== 'running') return;
  const fn = R[name]; if (!fn) return;
  const now = ctx.currentTime;
  if (lastPlay[name] && now - lastPlay[name] < 0.03) return; lastPlay[name] = now;
  if (voices.n > 28 && !['levelup', 'click', 'death', 'roar'].includes(name)) return;
  let p = opts.pitch ?? 1; if (opts.pos && !opts.pitch) p *= 0.94 + Math.random() * 0.12;
  const o = { pos: opts.pos, vol: Math.min(2, opts.vol ?? 1), dur: 2.6 };
  try { const dst = out(o, now); fn(dst, now + 0.005, p); } catch (err) { console.warn('[audio]', name, err); }
}

/* ---------- ambience ---------- */
function loopNoise(buf, type, freq, q, gain) {
  const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); g.gain.value = gain;
  s.connect(f); f.connect(g); g.connect(amb.gain); s.start(0, Math.random() * 1.9);
  amb.nodes.push(s); return { s, f, g };
}
function lfo(param, rate, depth) {
  const o = ctx.createOscillator(); o.frequency.value = rate; const g = ctx.createGain(); g.gain.value = depth; o.connect(g); g.connect(param); o.start(); amb.nodes.push(o);
}
const AMB = {
  hub(a) { const w = loopNoise(brownBuf, 'lowpass', 500, 0.5, 0.35); lfo(w.g.gain, 0.07, 0.15); loopNoise(noiseBuf, 'bandpass', 900, 0.6, 0.02); a.events = { bird: [4, 10], hammer: [5, 9], fire: [0.3, 1.2] }; },
  floor1(a) { const w = loopNoise(brownBuf, 'lowpass', 700, 0.5, 0.4); lfo(w.g.gain, 0.09, 0.2); const l = loopNoise(noiseBuf, 'highpass', 5000, 0.5, 0.015); lfo(l.g.gain, 0.13, 0.01); a.events = { bird: [0.8, 3], cricket: [3, 7] }; },
  floor2(a) { const r = loopNoise(brownBuf, 'lowpass', 120, 0.7, 0.9); lfo(r.g.gain, 0.05, 0.3); loopNoise(noiseBuf, 'bandpass', 300, 0.5, 0.04); a.events = { crackle: [0.15, 0.9], bubble: [1.5, 4], rumble: [8, 16] }; },
  floor3(a) { const w = loopNoise(noiseBuf, 'bandpass', 600, 3, 0.18); lfo(w.f.frequency, 0.11, 350); lfo(w.g.gain, 0.07, 0.1); loopNoise(brownBuf, 'lowpass', 300, 0.5, 0.3); a.events = { tinkle: [3, 8], gust: [6, 12] }; },
  duel(a) { const w = loopNoise(brownBuf, 'lowpass', 400, 0.5, 0.3); lfo(w.g.gain, 0.08, 0.1); a.events = {}; },
};
const AEV = {
  bird(t) { const f = 2400 + Math.random() * 1800, n = 2 + (Math.random() * 4 | 0), d = ambDst(0.5 + Math.random() * 0.5); for (let i = 0; i < n; i++) tone(d, t + i * 0.09, 'sine', f * (1 + (i % 2) * 0.12), f * 1.25, 0.01, 0.06, 0.06); },
  cricket(t) { const d = ambDst(0.6); for (let i = 0; i < 6; i++) tone(d, t + i * 0.05, 'sine', 4300, 4300, 0.004, 0.025, 0.02); },
  hammer(t) { const d = ambDst(0.25); metal(d, t, 880, 0.5, 0.12, [1, 2.4, 3.9]); },
  fire(t) { const d = ambDst(0.3); noise(d, t, 'highpass', 2500, 2500, 0.5, 0.001, 0.02, 0.05); },
  crackle(t) { const d = ambDst(0.7); noise(d, t, 'highpass', 1500 + Math.random() * 2000, 0, 0.5, 0.001, 0.02 + Math.random() * 0.03, 0.15); },
  bubble(t) { const d = ambDst(0.5); tone(d, t, 'sine', 120 + Math.random() * 80, 300, 0.01, 0.12, 0.25); },
  rumble(t) { const d = ambDst(0.8); noise(d, t, 'lowpass', 90, 60, 1, 0.8, 2.5, 0.6, brownBuf); },
  tinkle(t) { const d = ambDst(0.4); [3136, 3951, 4699].forEach((f, i) => tone(d, t + i * 0.07, 'sine', f, f, 0.003, 0.6, 0.03)); },
  gust(t) { const d = ambDst(0.6); noise(d, t, 'bandpass', 400, 1200, 2, 1.2, 2.2, 0.2); },
};
function ambDst(v) {
  const g = ctx.createGain(); g.gain.value = v;
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (pan) { pan.pan.value = Math.random() * 1.6 - 0.8; g.connect(pan); pan.connect(amb.gain); } else g.connect(amb.gain);
  setTimeout(() => { try { g.disconnect(); } catch (_) {} }, 4000); return g;
}

export function ambient(areaId) {
  wantAmbient = areaId;
  if (!ctx || !unlocked) return;
  if (amb) { const old = amb; old.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.4); setTimeout(() => { for (const n of old.nodes) { try { n.stop(); } catch (_) {} } try { old.gain.disconnect(); } catch (_) {} }, 2500); amb = null; }
  const recipe = AMB[areaId] || (String(areaId).startsWith('floor') ? AMB.floor1 : null); if (!recipe) return;
  amb = { id: areaId, gain: ctx.createGain(), nodes: [], events: {}, timers: {} };
  amb.gain.gain.value = 0.0001; amb.gain.connect(ambBus); amb.gain.gain.setTargetAtTime(1, ctx.currentTime, 0.8);
  recipe(amb);
  for (const k in amb.events) amb.timers[k] = amb.events[k][0] + Math.random() * (amb.events[k][1] - amb.events[k][0]);
}
export function setVolume(v) { vol = Math.max(0, Math.min(1, v)); if (master) master.gain.setTargetAtTime(vol, ctx.currentTime, 0.05); }

export function update(dt) {
  if (!ctx || ctx.state !== 'running') return;
  const cam = game.camera; const L = ctx.listener;
  if (cam && L) {
    cam.getWorldPosition(listenerPos); listenerFwd.set(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(_q)); listenerUp.set(0, 1, 0).applyQuaternion(_q);
    const t = ctx.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(listenerPos.x, t, 0.02); L.positionY.setTargetAtTime(listenerPos.y, t, 0.02); L.positionZ.setTargetAtTime(listenerPos.z, t, 0.02);
      L.forwardX.setTargetAtTime(listenerFwd.x, t, 0.02); L.forwardY.setTargetAtTime(listenerFwd.y, t, 0.02); L.forwardZ.setTargetAtTime(listenerFwd.z, t, 0.02);
      L.upX.setTargetAtTime(listenerUp.x, t, 0.02); L.upY.setTargetAtTime(listenerUp.y, t, 0.02); L.upZ.setTargetAtTime(listenerUp.z, t, 0.02);
    } else { L.setPosition(listenerPos.x, listenerPos.y, listenerPos.z); L.setOrientation(listenerFwd.x, listenerFwd.y, listenerFwd.z, listenerUp.x, listenerUp.y, listenerUp.z); }
  }
  if (amb) for (const k in amb.timers) {
    amb.timers[k] -= dt;
    if (amb.timers[k] <= 0) { const [lo, hi] = amb.events[k]; amb.timers[k] = lo + Math.random() * (hi - lo); try { AEV[k](ctx.currentTime + 0.01); } catch (_) {} }
  }
}

let _q = null;
const api = { play, ambient, setVolume, unlock, get names() { return Object.keys(R); }, get ctx() { return ctx; } };
export function init(g) {
  game = g; g.audio = api;
  const T = g.THREE; listenerFwd = new T.Vector3(); listenerUp = new T.Vector3(); listenerPos = new T.Vector3(); _q = new T.Quaternion();
  vol = g.state?.settings?.vol ?? 0.8;
  const gesture = () => unlock();
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'click']) addEventListener(ev, gesture, { passive: true });
  g.renderer?.xr?.addEventListener?.('sessionstart', gesture);
  ensureCtx();
  g.on?.('areaChanged', (e) => ambient(e?.area));
  g.on?.('levelUp', () => play('levelup'));
  g.on?.('playerDied', () => play('death'));
  g.on?.('playerRespawn', () => play('respawn'));
  g.on?.('settingsChanged', (e) => { if (e?.settings?.vol != null) setVolume(e.settings.vol); });
  if (g.world?.area) wantAmbient = g.world.area;
  return api;
}
export default { init, update };
