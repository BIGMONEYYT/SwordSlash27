// SwordSlash 27 — synthesized sound effects (WebAudio, no files) + voices (speechSynthesis).
//
//   import { createAudio } from './audio.js';
//   const au = createAudio();
//   au.resume();                 // call from a tap / click / VR "enter" (browsers need a user gesture)
//   au.step('grass')             // 'grass'|'dirt'|'wood'|'stone'|'sand'|'snow'|'rock'|'metal'|'ice'
//   au.groan(); au.roar('big');  // 'small'|'big'|'bird'
//   au.slice(); au.stab(); au.pullOut(); au.bodyFall();
//   au.speak('Welcome!', 'smith')   // 'announcer'|'smith'|'trader'|'keeper'|'quest' -> Promise (resolves when done)
//
// Extras: au.boom() (deep impact, used by the intro), au.volume (0..1 master), au.voiceVolume (0..1),
//         au.stopSpeaking(), au.surfaces (list of footstep surfaces).
// Nothing here ever throws: if WebAudio / speech is missing every call silently does nothing.

const SURFACES = ['grass', 'dirt', 'wood', 'stone', 'sand', 'snow', 'rock', 'metal', 'ice'];

// speech presets: pitch/rate + preferred voice names (first match wins) + wanted gender
const PRESETS = {
  announcer: { pitch: 0.3, rate: 0.78, volume: 1, male: true,
    names: ['Google UK English Male', 'Microsoft Guy', 'Microsoft Davis', 'Microsoft Christopher', 'Microsoft Eric', 'Microsoft David',
      'Daniel', 'Alex', 'Fred', 'Aaron', 'Arthur', 'Ralph', 'Microsoft Mark', 'English (America)+male', 'en-US-male'] },
  smith: { pitch: 0.65, rate: 0.9, volume: 1, male: true,
    names: ['Google UK English Male', 'Microsoft Ryan', 'Microsoft George', 'Microsoft David', 'Daniel', 'Arthur', 'Fred', 'Alex', 'Microsoft Mark'] },
  trader: { pitch: 1.1, rate: 1.04, volume: 1, male: true,
    names: ['Microsoft Guy', 'Rishi', 'Microsoft Ravi', 'Google US English', 'Microsoft Eric', 'Alex', 'Daniel', 'Microsoft David'] },
  keeper: { pitch: 0.85, rate: 0.84, volume: 1, male: false,
    names: ['Google UK English Female', 'Microsoft Sonia', 'Microsoft Libby', 'Microsoft Hazel', 'Serena', 'Kate', 'Moira', 'Karen', 'Samantha', 'Microsoft Zira'] },
  quest: { pitch: 1.2, rate: 1.0, volume: 1, male: false,
    names: ['Google US English', 'Microsoft Aria', 'Microsoft Jenny', 'Samantha', 'Microsoft Zira', 'Karen', 'Victoria', 'Tessa', 'Google UK English Female'] },
};
const FEMALE_HINT = /female|woman|zira|aria|jenny|sonia|libby|hazel|samantha|karen|victoria|tessa|serena|kate|moira|fiona|susan|allison|ava|joanna|salli|kendra|kimberly|ivy|emma|amy|olivia|natasha|clara|michelle/i;
const MALE_HINT = /\bmale\b|\bman\b|guy|davis|david|mark|ryan|george|daniel|alex|fred|aaron|arthur|ralph|eric|christopher|rishi|ravi|thomas|oliver|tom|james|matthew|brian|joey|justin|liam/i;

export function createAudio() {
  let ctx = null, master = null, comp = null, noiseBuf = null, brownBuf = null;
  let vol = 0.9;
  let voices = [], voiceCache = {};
  const au = {
    get ctx() { return ctx; },
    surfaces: SURFACES.slice(),
    get volume() { return vol; },
    set volume(v) { vol = Math.max(0, Math.min(1, +v || 0)); if (master) safe(() => master.gain.setTargetAtTime(vol, ctx.currentTime, 0.02)); },
    voiceVolume: 1,
    resume, step, groan, roar, slice, stab, pullOut, bodyFall, boom, speak, stopSpeaking,
  };

  function safe(f) { try { return f(); } catch (e) { return undefined; } }
  const R = (a, b) => a + Math.random() * (b - a);

  // ---------------------------------------------------------------- context + helpers
  function ac() {
    if (ctx) return ctx;
    safe(() => {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
      ctx = new C();
      comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.15;
      master = ctx.createGain(); master.gain.value = vol;
      master.connect(comp); comp.connect(ctx.destination);
      const n = ctx.sampleRate * 2;
      noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
      brownBuf = ctx.createBuffer(1, n, ctx.sampleRate);
      const w = noiseBuf.getChannelData(0), b = brownBuf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < n; i++) {
        w[i] = Math.random() * 2 - 1;
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5;
      }
    });
    return ctx;
  }
  function resume() {
    safe(() => { const c = ac(); if (c && c.state === 'suspended') c.resume().catch(() => {}); });
    // wake up speech on browsers that need a gesture for the first utterance
    safe(() => { if (!speechReady && window.speechSynthesis) { loadVoices(); speechReady = true; } });
    return au;
  }
  // run a sound recipe safely; `fn(c, t0, out)` builds nodes into `out`
  function play(gain, fn) {
    safe(() => {
      const c = ac(); if (!c) return;
      if (c.state === 'suspended') c.resume().catch(() => {});
      const out = c.createGain(); out.gain.value = gain; out.connect(master);
      const t0 = c.currentTime + 0.005;
      const end = fn(c, t0, out) || 1;
      setTimeout(() => safe(() => out.disconnect()), (end + 0.5) * 1000);
    });
  }
  function noise(c, t, dur, brown, rate = 1) {
    const s = c.createBufferSource(); s.buffer = brown ? brownBuf : noiseBuf;
    s.playbackRate.value = rate;
    s.start(t, Math.random() * 1.2); s.stop(t + dur + 0.05);
    return s;
  }
  function filt(c, type, f, q = 1) { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
  // amplitude envelope: attack a, then exponential decay to silence at t+dur
  function env(c, t, a, dur, peak = 1, curve = 'exp') {
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    else g.gain.linearRampToValueAtTime(0.0001, t + dur);
    return g;
  }
  function osc(c, type, f, t, dur) { const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.start(t); o.stop(t + dur + 0.05); return o; }
  function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }
  // short noise burst through a filter
  function burst(c, out, t, { type = 'bandpass', f = 1000, q = 1, a = 0.003, dur = 0.08, peak = 1, brown = false, rate = 1, f2 = 0 }) {
    const n = noise(c, t, dur, brown, rate), b = filt(c, type, f, q), g = env(c, t, a, dur, peak);
    if (f2) b.frequency.exponentialRampToValueAtTime(f2, t + dur);
    chain(n, b, g, out);
  }
  // decaying sine partial
  function tone(c, out, t, { f = 200, f2 = 0, type = 'sine', a = 0.002, dur = 0.2, peak = 0.5 }) {
    const o = osc(c, type, f, t, dur), g = env(c, t, a, dur, peak);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    chain(o, g, out);
  }

  // ---------------------------------------------------------------- footsteps
  function step(surface) {
    const s = SURFACES.includes(surface) ? surface : 'dirt';
    const v = R(0.88, 1.12), loud = R(0.75, 1);
    play(0.55 * loud, (c, t, out) => {
      switch (s) {
        case 'grass':      // soft swishy crunch of blades: two high filtered noise brushes
          burst(c, out, t, { type: 'bandpass', f: 4200 * v, q: 0.7, a: 0.012, dur: 0.11, peak: 0.55 });
          burst(c, out, t + 0.035, { type: 'highpass', f: 2600 * v, q: 0.5, a: 0.02, dur: 0.12, peak: 0.35 });
          burst(c, out, t, { type: 'lowpass', f: 300, q: 0.7, a: 0.004, dur: 0.06, peak: 0.35, brown: true });
          return 0.2;
        case 'dirt':       // dull earthy thud + a little grit
          burst(c, out, t, { type: 'lowpass', f: 700 * v, q: 0.8, a: 0.004, dur: 0.1, peak: 0.9, brown: true });
          tone(c, out, t, { f: 95 * v, f2: 60, dur: 0.09, peak: 0.45 });
          burst(c, out, t + 0.01, { type: 'bandpass', f: 1800 * v, q: 1.2, a: 0.003, dur: 0.05, peak: 0.18 });
          return 0.15;
        case 'wood':       // hollow knock with a woody resonance
          tone(c, out, t, { f: 210 * v, f2: 170 * v, type: 'triangle', dur: 0.16, peak: 0.6 });
          tone(c, out, t, { f: 470 * v, dur: 0.07, peak: 0.22 });
          burst(c, out, t, { type: 'bandpass', f: 1300 * v, q: 3, a: 0.001, dur: 0.04, peak: 0.6 });
          burst(c, out, t + 0.03, { type: 'bandpass', f: 380 * v, q: 6, a: 0.004, dur: 0.12, peak: 0.4 });
          return 0.25;
        case 'stone':      // hard click "clack" of a boot heel on paving
          burst(c, out, t, { type: 'highpass', f: 2200 * v, q: 0.8, a: 0.001, dur: 0.035, peak: 0.9 });
          burst(c, out, t + 0.002, { type: 'bandpass', f: 900 * v, q: 2, a: 0.001, dur: 0.05, peak: 0.5 });
          tone(c, out, t, { f: 140 * v, f2: 90, dur: 0.05, peak: 0.3 });
          return 0.12;
        case 'sand':       // soft long "shhff", slow attack, no click
          burst(c, out, t, { type: 'lowpass', f: 1800 * v, q: 0.5, a: 0.045, dur: 0.2, peak: 0.65, f2: 700 });
          burst(c, out, t + 0.02, { type: 'bandpass', f: 3500 * v, q: 0.6, a: 0.05, dur: 0.16, peak: 0.12 });
          return 0.3;
        case 'snow': {     // crunchy squeak: lots of tiny grains packed in ~150 ms
          const n = 9 + Math.floor(Math.random() * 5);
          for (let i = 0; i < n; i++) {
            const tt = t + 0.012 + (i / n) * 0.14 + Math.random() * 0.01;
            burst(c, out, tt, { type: 'bandpass', f: R(1800, 4200) * v, q: 3, a: 0.001, dur: 0.022, peak: R(0.8, 1.4) });
          }
          burst(c, out, t, { type: 'lowpass', f: 500, q: 0.6, a: 0.01, dur: 0.12, peak: 0.5, brown: true });
          return 0.25;
        }
        case 'rock': {     // heavier, gritty: low thud + rough scrape + pebbles
          tone(c, out, t, { f: 75 * v, f2: 50, dur: 0.1, peak: 0.55 });
          burst(c, out, t, { type: 'bandpass', f: 1100 * v, q: 0.9, a: 0.002, dur: 0.09, peak: 0.7 });
          for (let i = 0; i < 3; i++) burst(c, out, t + 0.03 + i * R(0.015, 0.03), { type: 'bandpass', f: R(2500, 5000), q: 6, a: 0.001, dur: 0.02, peak: 0.3 });
          return 0.2;
        }
        case 'metal':      // ringing clang of a metal plate (inharmonic partials)
          for (const [m, p, d] of [[1, 0.35, 0.35], [2.76, 0.22, 0.25], [5.4, 0.16, 0.18], [8.9, 0.1, 0.12]])
            tone(c, out, t, { f: 410 * v * m, dur: d, peak: p });
          burst(c, out, t, { type: 'highpass', f: 3000, q: 0.7, a: 0.001, dur: 0.03, peak: 0.6 });
          tone(c, out, t, { f: 110 * v, f2: 70, dur: 0.07, peak: 0.35 });
          return 0.45;
        case 'ice':        // glassy tick + a tiny slide
          tone(c, out, t, { f: 2600 * v, dur: 0.09, peak: 0.25 });
          tone(c, out, t, { f: 3900 * v, dur: 0.06, peak: 0.15 });
          burst(c, out, t, { type: 'highpass', f: 4500, q: 1, a: 0.001, dur: 0.025, peak: 0.7 });
          burst(c, out, t + 0.02, { type: 'bandpass', f: 6000 * v, q: 2, a: 0.03, dur: 0.12, peak: 0.12, f2: 3500 });
          tone(c, out, t, { f: 120 * v, f2: 80, dur: 0.05, peak: 0.25 });
          return 0.2;
      }
      return 0.2;
    });
  }

  // ---------------------------------------------------------------- voice-like sounds
  // formant voice: a buzzy source through parallel band-pass "mouth" filters
  function formantVoice(c, out, t, { f0, f0end, dur, formants, breath = 0.15, vib = 5, vibDepth = 3, attack = 0.04, peak = 0.9, type = 'sawtooth' }) {
    const src = osc(c, type, f0, t, dur);
    src.frequency.setValueAtTime(f0, t);
    src.frequency.linearRampToValueAtTime(f0 * 1.06, t + dur * 0.2);
    src.frequency.exponentialRampToValueAtTime(f0end, t + dur);
    const lfo = osc(c, 'sine', vib, t, dur), lg = c.createGain(); lg.gain.value = vibDepth; lfo.connect(lg); lg.connect(src.frequency);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(peak, t + attack);
    e.gain.setValueAtTime(peak, t + dur * 0.45);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    e.connect(out);
    for (const [f, fEnd, q, g] of formants) {
      const b = filt(c, 'bandpass', f, q); b.frequency.linearRampToValueAtTime(fEnd, t + dur);
      const gg = c.createGain(); gg.gain.value = g;
      src.connect(b); b.connect(gg); gg.connect(e);
    }
    if (breath) burst(c, out, t, { type: 'bandpass', f: 1500, q: 0.6, a: attack, dur: dur * 0.9, peak: breath });
  }
  function groan() {
    const v = R(0.92, 1.1);
    play(0.6, (c, t, out) => {
      // a short "uhh!" / "oof" — like getting bumped, not scary
      formantVoice(c, out, t, { f0: 135 * v, f0end: 98 * v, dur: R(0.38, 0.5), vib: 6, vibDepth: 4,
        formants: [[640, 520, 6, 1.0], [1150, 950, 8, 0.6], [2500, 2400, 10, 0.25]], breath: 0.12, attack: 0.03 });
      return 0.6;
    });
  }
  function roar(kind) {
    play(0.6, (c, t, out) => {
      if (kind === 'bird') {           // screechy "kree-kree"
        for (let i = 0; i < 2; i++) {
          const tt = t + i * 0.2, d = 0.17;
          const o = osc(c, 'triangle', 2100, tt, d);
          o.frequency.setValueAtTime(1700, tt); o.frequency.linearRampToValueAtTime(2900, tt + 0.05); o.frequency.exponentialRampToValueAtTime(1500, tt + d);
          const fm = osc(c, 'sine', 55, tt, d), fg = c.createGain(); fg.gain.value = 260; fm.connect(fg); fg.connect(o.frequency);
          chain(o, env(c, tt, 0.01, d, 0.45), out);
          burst(c, out, tt, { type: 'bandpass', f: 3200, q: 2, a: 0.01, dur: d, peak: 0.12 });
        }
        return 0.6;
      }
      if (kind === 'small') {          // yappy growl / squeak
        const d = 0.35;
        formantVoice(c, out, t, { f0: 330, f0end: 240, dur: d, vib: 28, vibDepth: 30,
          formants: [[900, 700, 5, 1], [1900, 1600, 7, 0.5]], breath: 0.25, attack: 0.02, peak: 0.8 });
        return 0.5;
      }
      // 'big' (default): deep rumbling roar with growl tremolo
      const d = R(1.0, 1.3);
      const growl = c.createGain(); growl.gain.value = 0.6;
      const trem = osc(c, 'sine', R(24, 32), t, d), tg = c.createGain(); tg.gain.value = 0.4; trem.connect(tg); tg.connect(growl.gain);
      growl.connect(out);
      formantVoice(c, growl, t, { f0: 95, f0end: 62, dur: d, vib: 3, vibDepth: 2, attack: 0.12,
        formants: [[420, 300, 4, 1], [800, 650, 5, 0.7], [1700, 1300, 6, 0.3]], breath: 0, peak: 1 });
      burst(c, growl, t, { type: 'lowpass', f: 900, q: 0.8, a: 0.15, dur: d, peak: 0.7, f2: 350, brown: false });
      tone(c, out, t, { f: 55, f2: 38, a: 0.1, dur: d, peak: 0.45 });
      return d + 0.2;
    });
  }

  // ---------------------------------------------------------------- sword sounds
  function shing(c, out, t, base, peak, dur) {
    for (const [m, p] of [[1, 1], [1.51, 0.6], [2.37, 0.45], [3.13, 0.3]])
      tone(c, out, t, { f: base * m * R(0.99, 1.01), dur: dur * R(0.8, 1.1), peak: peak * p });
  }
  function slice() {
    const v = R(0.9, 1.1);
    play(0.7, (c, t, out) => {
      // airy whoosh sweeping up, then a bright metallic "shiiing"
      burst(c, out, t, { type: 'bandpass', f: 500 * v, q: 1.4, a: 0.08, dur: 0.26, peak: 0.9, f2: 3800 * v });
      burst(c, out, t + 0.12, { type: 'highpass', f: 5000, q: 0.8, a: 0.005, dur: 0.12, peak: 0.35 });
      shing(c, out, t + 0.1, 1850 * v, 0.14, 0.55);
      return 0.8;
    });
  }
  function stab() {
    const v = R(0.9, 1.1);
    play(0.75, (c, t, out) => {
      // quick thrust whoosh + a dull "thunk" (no gore)
      burst(c, out, t, { type: 'bandpass', f: 900 * v, q: 1.5, a: 0.03, dur: 0.1, peak: 0.6, f2: 2600 });
      burst(c, out, t + 0.07, { type: 'lowpass', f: 600 * v, q: 1, a: 0.002, dur: 0.12, peak: 1, brown: true });
      tone(c, out, t + 0.07, { f: 140 * v, f2: 70, dur: 0.14, peak: 0.6 });
      burst(c, out, t + 0.07, { type: 'bandpass', f: 2400, q: 3, a: 0.001, dur: 0.03, peak: 0.25 });
      return 0.4;
    });
  }
  function pullOut() {
    const v = R(0.92, 1.08);
    play(0.6, (c, t, out) => {
      // sliding scrape going down, ending with a ring as the blade comes free
      burst(c, out, t, { type: 'bandpass', f: 2600 * v, q: 3, a: 0.05, dur: 0.3, peak: 0.45, f2: 900 });
      burst(c, out, t, { type: 'lowpass', f: 500, q: 1, a: 0.04, dur: 0.2, peak: 0.3, brown: true });
      shing(c, out, t + 0.26, 2300 * v, 0.1, 0.45);
      return 0.8;
    });
  }
  function bodyFall() {
    play(0.85, (c, t, out) => {
      // heavy thump, a smaller bounce, armour rattle
      tone(c, out, t, { f: 72, f2: 38, a: 0.004, dur: 0.3, peak: 0.9 });
      burst(c, out, t, { type: 'lowpass', f: 380, q: 0.8, a: 0.004, dur: 0.25, peak: 1, brown: true });
      tone(c, out, t + 0.17, { f: 60, f2: 40, a: 0.004, dur: 0.18, peak: 0.45 });
      burst(c, out, t + 0.17, { type: 'lowpass', f: 300, q: 0.8, a: 0.004, dur: 0.15, peak: 0.5, brown: true });
      for (let i = 0; i < 4; i++) {
        const tt = t + 0.03 + i * R(0.03, 0.06);
        burst(c, out, tt, { type: 'bandpass', f: R(2500, 4500), q: 8, a: 0.001, dur: 0.04, peak: 0.25 });
        tone(c, out, tt, { f: R(900, 1500), dur: 0.08, peak: 0.05 });
      }
      return 0.6;
    });
  }
  function boom() {
    play(0.9, (c, t, out) => {
      tone(c, out, t, { f: 90, f2: 32, a: 0.005, dur: 1.2, peak: 1 });
      burst(c, out, t, { type: 'lowpass', f: 1400, q: 0.7, a: 0.003, dur: 0.9, peak: 0.8, f2: 120, brown: true });
      burst(c, out, t, { type: 'highpass', f: 3000, q: 0.7, a: 0.002, dur: 0.25, peak: 0.35 });
      return 1.4;
    });
  }

  // ---------------------------------------------------------------- speech
  let speechReady = false;
  function synth() { return safe(() => window.speechSynthesis) || null; }
  function loadVoices() {
    const s = synth(); if (!s) return;
    const v = safe(() => s.getVoices()) || [];
    if (v.length && v.length !== voices.length) { voices = v; voiceCache = {}; }
  }
  safe(() => { const s = synth(); if (s) { loadVoices(); s.addEventListener('voiceschanged', loadVoices); } });

  function pickVoice(preset) {
    if (preset in voiceCache) return voiceCache[preset];
    loadVoices();
    const P = PRESETS[preset];
    const en = voices.filter(v => /^en/i.test(v.lang || ''));
    const pool = en.length ? en : voices;
    let best = null, bestScore = -1e9;
    for (const v of pool) {
      const name = v.name || '';
      let score = 0;
      const idx = P.names.findIndex(n => name.toLowerCase().includes(n.toLowerCase()));
      if (idx >= 0) score += 100 - idx * 3;
      if (P.male ? MALE_HINT.test(name) : FEMALE_HINT.test(name)) score += 25;
      if (P.male ? FEMALE_HINT.test(name) : MALE_HINT.test(name)) score -= 30;
      if (/google|natural|neural|premium|enhanced/i.test(name)) score += 12;   // nicer sounding voices
      if (/^en-(US|GB)/i.test(v.lang || '')) score += 5;
      if (v.localService) score += 2;                                           // works offline, starts fast
      if (/novelty|whisper|bells|bad news|bahh|boing|bubbles|cellos|zarvox|trinoids|hysterical|jester|organ|superstar|wobble|albert/i.test(name)) score -= 200;
      if (score > bestScore) { bestScore = score; best = v; }
    }
    if (voices.length) voiceCache[preset] = best;   // only cache once voices exist
    return best;
  }
  function stopSpeaking() { safe(() => { const s = synth(); if (s) s.cancel(); }); }
  // -> Promise that resolves when finished (or after a timeout); never rejects
  function speak(text, preset = 'quest') {
    return new Promise(res => {
      let done = false;
      const fin = () => { if (!done) { done = true; res(); } };
      try {
        const s = synth(); const U = window.SpeechSynthesisUtterance;
        if (!s || !U || !text) { fin(); return; }
        const P = PRESETS[preset] || PRESETS.quest;
        let say = String(text).slice(0, 300);
        if (preset === 'announcer') say = say.replace(/([a-z])([A-Z])/g, '$1 $2');   // "SwordSlash" -> "Sword Slash"
        const u = new U(say);
        const v = pickVoice(PRESETS[preset] ? preset : 'quest');
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
        u.pitch = P.pitch * R(0.98, 1.02);
        u.rate = P.rate;
        u.volume = Math.max(0, Math.min(1, P.volume * (au.voiceVolume ?? 1) * (vol / 0.9)));
        u.onend = fin; u.onerror = fin;
        if (s.speaking || s.pending) s.cancel();                // a new line interrupts the old one
        s.speak(u);
        if (s.paused) safe(() => s.resume());
        setTimeout(fin, 1500 + say.length * 120);               // some browsers never fire onend
      } catch (e) { fin(); }
    });
  }

  return au;
}
