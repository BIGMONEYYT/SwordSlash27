// dialogue.js — [u6] NPC dialogue for the Emberhold shopkeepers (Tilla, Marro Vance, Sefa Dun, Brannoc).
// Loaded by ui.js (dynamic import) and updated from ui.update (after world.update has posed the NPCs).
// - Each NPC has its own personality + lines (data.js NPC_DIALOGUE): greeting when you walk up (first visit / returning /
//   after a level-up / after a boss / after a long time away), small talk about the plaza, Emberhold, floors and bosses,
//   idle chatter when you're nearby, farewell when you walk off.
// - Lines appear in a speech bubble ANCHORED next to the NPC's head (turns to face you, but stays at the NPC; never follows your
//   view), with a procedural voice murmur and a talking animation (head nods, mouth, hand gestures).
// - Y near a shopkeeper opens a small world-locked choice panel: [Shop/Forge] [Talk] [Goodbye]. Y again = the first choice.
// API (game.dialogue): interact(npc) -> bool, say(id, text), isOpen(), personas, update(dt)
let game = null, T = null, D = null;
const personas = [];
const MEM_KEY = 'ss27rpg-npc';
let mem = {};
let bubble = null, choice = null, choiceFor = null, speaker = null;
let scanT = 0, voiceBus = null;
const _v = [], _q = [];
const api = {};

/* ------------------------------------------------------------------ memory (separate key: economy's save sanitizer drops unknown fields) */
function memKey() { const slot = new URLSearchParams(location.search).get('save'); return slot ? MEM_KEY + '-' + slot : MEM_KEY; }
function loadMem() { try { mem = JSON.parse(localStorage.getItem(memKey()) || '{}') || {}; } catch (_) { mem = {}; } }
function saveMem() { try { localStorage.setItem(memKey(), JSON.stringify(mem)); } catch (_) { /* ignore */ } }

/* ------------------------------------------------------------------ context / lines */
function floorNum(b) {
  if (typeof b === 'number') return b;
  const m = /^floor(\d+)/.exec(String(b)); if (m) return +m[1];
  const e = D.ENEMIES?.[b]; if (e?.floor) return e.floor;
  return +b || 0;
}
const shortName = (n) => String(n || '').split(/,| of the | the /)[0].trim();
function ctx() {
  const s = game.state || {}; const F = D.FLOORS || [];
  const beatenSet = new Set((s.bossesBeaten || []).map(floorNum).filter((x) => x > 0));
  const beaten = beatenSet.size, allBeaten = F.length > 0 && F.every((f) => beatenSet.has(f.n));
  const nextF = F.find((f) => !beatenSet.has(f.n)) || F[F.length - 1];
  const lastN = Math.max(0, ...beatenSet);
  const lastF = F.find((f) => f.n === lastN);
  const openF = F[Math.min(F.length, Math.max(1, s.unlockedFloor || 1)) - 1];
  return {
    name: s.name || 'traveller', level: s.level || 1, beaten, allBeaten, early: beaten === 0,
    floor: (allBeaten ? openF : nextF)?.name || 'Mossfall Wilds',
    next: shortName(D.ENEMIES?.[nextF?.boss]?.name) || 'the boss',
    last: shortName(D.ENEMIES?.[lastF?.boss]?.name) || 'the boss',
    hub: 'Emberhold',
  };
}
function fill(t, c) { return String(t).replace(/\{(\w+)\}/g, (m, k) => (c[k] != null ? c[k] : m)); }
function usable(list, c) { return (list || []).filter((l) => typeof l === 'string' || !l.when || l.when(c)).map((l) => (typeof l === 'string' ? l : l.t)); }
function pick(p, list, c = ctx()) {
  const L = usable(list, c); if (!L.length) return '';
  let i = (Math.random() * L.length) | 0;
  if (L.length > 1 && L[i] === p.lastLine) i = (i + 1) % L.length;   // never the same line twice in a row
  return fill(L[i], c);
}
function greeting(p) {
  const c = ctx(); const m = mem[p.id];
  let list = p.D.greet, kind = 'greet';
  if (!m) { list = p.D.greetFirst; kind = 'first'; }
  else if (c.beaten > (m.beaten || 0)) { list = p.D.boss; kind = 'boss'; }
  else if (c.level > (m.level || 1)) { list = p.D.lvlUp; kind = 'lvlUp'; }
  else if (Date.now() - (m.seen || 0) > 3 * 864e5) { list = p.D.longAway; kind = 'longAway'; }
  mem[p.id] = { visits: (m?.visits || 0) + 1, level: c.level, beaten: c.beaten, seen: Date.now(), talks: m?.talks || 0 };
  saveMem();
  p.lastKind = kind;
  return pick(p, list, c);
}
function nextTopic(p) {
  const c = ctx(); const L = usable(p.D.talk, c); if (!L.length) return pick(p, p.D.greet, c);
  if (!p.order || p.order.length !== L.length || p.topicIdx >= L.length) { p.order = L.map((_, i) => i).sort(() => Math.random() - 0.5); p.topicIdx = 0; }
  const line = L[p.order[p.topicIdx++]];
  if (mem[p.id]) { mem[p.id].talks = (mem[p.id].talks || 0) + 1; saveMem(); }
  return fill(line, c);
}

/* ------------------------------------------------------------------ speech bubble (one shared world-anchored mesh) */
const BW = 768, BH = 300, BM = 0.8;
function makeBubble() {
  const canvas = document.createElement('canvas'); canvas.width = BW; canvas.height = BH;
  const tex = new T.CanvasTexture(canvas); tex.colorSpace = T.SRGBColorSpace; tex.generateMipmaps = true; tex.minFilter = T.LinearMipmapLinearFilter;
  tex.anisotropy = Math.min(8, game.renderer?.capabilities?.getMaxAnisotropy?.() || 1);
  const mat = new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false, opacity: 0 });
  const geo = new T.PlaneGeometry(BM, BM * BH / BW); geo.translate(0, BM * BH / BW / 2, 0);   // pivot at the bottom (tail tip)
  const mesh = new T.Mesh(geo, mat); mesh.name = 'npc:speech'; mesh.renderOrder = 24; mesh.visible = false; mesh.frustumCulled = false;
  mesh.userData.castShadow = false;
  game.scene.add(mesh);
  return { mesh, canvas, ctx: canvas.getContext('2d'), tex, mat, k: 0, t: 0, dur: 0, p: null };
}
function wrap(c, text, maxW) {
  const words = String(text).split(/\s+/), lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (c.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur); return lines;
}
function drawBubble(p, text) {
  const c = bubble.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, BW, BH);
  const SANS = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif', SERIF = 'Georgia, "Noto Serif", serif';
  let size = 36, lines;
  for (;;) { c.font = `600 ${size}px ${SANS}`; lines = wrap(c, text, BW - 70); if (lines.length <= 4 || size <= 26) break; size -= 2; }
  if (lines.length > 4) { lines = lines.slice(0, 4); lines[3] = lines[3].replace(/\s*\S*$/, '…'); }
  const lh = size * 1.22, nameH = 44, h = Math.min(BH - 40, 28 + nameH + lines.length * lh + 14), y0 = BH - 34 - h, x0 = 8, w = BW - 16;
  // body + tail (tail points down to the NPC's head)
  c.beginPath(); const r = 26;
  c.moveTo(x0 + r, y0); c.arcTo(x0 + w, y0, x0 + w, y0 + h, r); c.arcTo(x0 + w, y0 + h, x0, y0 + h, r);
  c.lineTo(BW / 2 + 26, y0 + h); c.lineTo(BW / 2, BH - 4); c.lineTo(BW / 2 - 26, y0 + h);
  c.arcTo(x0, y0 + h, x0, y0, r); c.arcTo(x0, y0, x0 + w, y0, r); c.closePath();
  c.fillStyle = 'rgba(24,18,26,0.93)'; c.fill(); c.lineWidth = 4; c.strokeStyle = 'rgba(240,192,96,0.75)'; c.stroke();
  c.textBaseline = 'middle'; c.textAlign = 'left';
  c.font = `700 30px ${SERIF}`; c.fillStyle = '#f0c060'; c.fillText(p.D.name, x0 + 28, y0 + 14 + nameH / 2);
  c.font = `600 ${size}px ${SANS}`; c.fillStyle = '#f4ecdc';
  lines.forEach((l, i) => c.fillText(l, x0 + 28, y0 + 14 + nameH + lh * (i + 0.5)));
  bubble.tex.needsUpdate = true;
}
function headPos(p, out) {
  const H = p.n.model?.bones?.head;
  if (H) { H.updateWorldMatrix(true, false); out.setFromMatrixPosition(H.matrixWorld); out.y += 0.12 * p.S; }
  else out.copy(p.n.pos);
  return out;
}
function placeBubble() {
  const p = bubble.p; if (!p) return;
  const hp = game.input.head.pos; headPos(p, _v[0]);
  const dx = hp.x - _v[0].x, dz = hp.z - _v[0].z, d = Math.hypot(dx, dz) || 1;
  // above the head, nudged toward the viewer so hats / awnings don't cut it; stays at the NPC
  bubble.mesh.position.set(_v[0].x + dx / d * 0.16, _v[0].y + 0.2, _v[0].z + dz / d * 0.16);
  bubble.mesh.rotation.set(0, Math.atan2(dx, dz), 0);
}

/* ------------------------------------------------------------------ voice: procedural murmur (one oscillator + 2 formant filters per line) */
function murmur(p, text, dur) {
  const ac = game.audio?.ctx; if (!ac || ac.state !== 'running') return;
  if (!voiceBus) { voiceBus = ac.createGain(); voiceBus.connect(ac.destination); }
  voiceBus.gain.value = 0.55 * (game.state?.settings?.vol ?? 0.8);
  const V = p.D.voice || { pitch: 160, rate: 8, formant: 1 };
  const t0 = ac.currentTime + 0.02, n = Math.max(3, Math.min(18, Math.round(dur * V.rate)));
  const osc = ac.createOscillator(); osc.type = 'sawtooth';
  const f1 = ac.createBiquadFilter(), f2 = ac.createBiquadFilter(); f1.type = f2.type = 'bandpass'; f1.Q.value = 6; f2.Q.value = 9;
  const g = ac.createGain(), g2 = ac.createGain(); g.gain.value = 0.0001; g2.gain.value = 0.55;
  const pan = ac.createPanner(); pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = 1.5; pan.rolloffFactor = 1.1;
  headPos(p, _v[3]);
  if (pan.positionX) { pan.positionX.value = _v[3].x; pan.positionY.value = _v[3].y; pan.positionZ.value = _v[3].z; } else pan.setPosition(_v[3].x, _v[3].y, _v[3].z);
  osc.connect(f1); osc.connect(f2); f1.connect(g); f2.connect(g2); g2.connect(g); g.connect(pan); pan.connect(voiceBus);
  let t = t0;
  for (let i = 0; i < n; i++) {
    const sl = (0.7 + Math.random() * 0.6) / V.rate, on = sl * 0.72;
    const f = V.pitch * (1 + (Math.random() - 0.5) * 0.22) * (i === n - 1 ? 0.88 : 1);   // falls a little at the end of the line
    osc.frequency.setValueAtTime(f, t); osc.frequency.linearRampToValueAtTime(f * (0.94 + Math.random() * 0.1), t + on);
    f1.frequency.setValueAtTime((420 + Math.random() * 380) * V.formant, t); f2.frequency.setValueAtTime((1050 + Math.random() * 1000) * V.formant, t);
    const pk = Math.random() < 0.12 ? 0.0001 : 0.16 + Math.random() * 0.08;   // the odd pause between "words"
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(pk, t + 0.02); g.gain.setValueAtTime(pk, t + on * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + on);
    t += sl;
  }
  osc.start(t0); osc.stop(t + 0.05);
  osc.onended = () => { try { pan.disconnect(); g.disconnect(); } catch (_) { /* ignore */ } };
  return t - t0;
}

/* ------------------------------------------------------------------ talking animation (additive on the posed bones) + mouth */
function makeMouth(p) {
  const H = p.n.model?.bones?.head; if (!H) return null;
  const S = p.S;
  const m = new T.Mesh(new T.SphereGeometry(1, 10, 6), new T.MeshBasicMaterial({ color: 0x2a0e0c }));
  m.position.set(0, 0.047 * S, (p.id === 'forge' ? 0.114 : 0.1) * S); /* Brannoc's full beard sits further forward */ m.scale.set(0.017 * S, 0.003 * S, 0.008 * S); m.visible = false; m.name = 'npc:mouth';
  H.add(m); return m;
}
function animate(p, dt) {
  const want = p.talkT > 0 ? 1 : 0;
  p.w += (want - p.w) * Math.min(1, dt * (want ? 6 : 3));
  if (p.talkT > 0) p.talkT -= dt;
  const B = p.n.model?.bones; if (!B || p.w < 0.01) { if (p.mouth) p.mouth.visible = false; return; }
  const t = game.time, w = p.w;
  if (B.head) { B.head.rotation.x += w * (0.05 * Math.sin(t * 7.3) + 0.03 * Math.sin(t * 3.1 + 1)); B.head.rotation.z += w * 0.04 * Math.sin(t * 2.3); }
  if (B.spine) B.spine.rotation.y += w * 0.07 * Math.sin(t * 1.7);
  // one hand gestures while talking (the free hand: Brannoc holds his hammer in the right, Marro's right is busy polishing)
  const L = p.id === 'forge' || p.id === 'weaponShop';
  const ua = L ? B.uaL : B.uaR, fa = L ? B.faL : B.faR, side = L ? 1 : -1;
  const g = w * (0.6 + 0.4 * Math.sin(t * 2.4 + p.seed));
  if (ua) { ua.rotation.x += -0.45 * g; ua.rotation.z += side * 0.18 * g; }
  if (fa) { fa.rotation.x += -(0.55 + 0.3 * Math.sin(t * 3.3 + p.seed)) * g; }
  if (p.mouth) {
    p.mouth.visible = w > 0.2;
    const open = p.talkT > 0 ? Math.max(0, Math.sin(t * (p.D.voice?.rate || 8) * Math.PI) * (0.6 + 0.4 * Math.sin(t * 5.1))) : 0;
    p.mouth.scale.y = (0.003 + 0.013 * open * w) * p.S;
  }
}

/* ------------------------------------------------------------------ saying a line */
function say(p, text, opts = {}) {
  if (!p || !text) return;
  const dur = Math.max(3, Math.min(8.5, 2.2 + text.length * 0.055));
  p.lastLine = text; p.lastSpokeT = game.time;
  const talk = murmur(p, text, Math.min(dur * 0.65, 1.2 + text.length * 0.035)) || Math.min(dur * 0.65, 1.2 + text.length * 0.035);
  p.talkT = talk;
  bubble.p = p; bubble.t = 0; bubble.dur = dur; drawBubble(p, text); placeBubble();
  bubble.mesh.visible = true;
  speaker = p;
  if (!opts.quiet) game.input?.haptic?.(handOf(), 0.12, 15);
  api.log.push({ id: p.id, text, t: game.time }); if (api.log.length > 30) api.log.shift();
}
function handOf() { return (game.state?.settings?.dominant || 'right') === 'left' ? 'right' : 'left'; }
function updateBubble(dt) {
  if (!bubble.mesh.visible) return;
  bubble.t += dt;
  const fadeIn = Math.min(1, bubble.t / 0.18), fadeOut = Math.min(1, Math.max(0, (bubble.dur - bubble.t) / 0.35));
  const k = Math.min(fadeIn, fadeOut);
  bubble.mat.opacity = k; bubble.mesh.scale.setScalar(0.88 + 0.12 * fadeIn);
  placeBubble();
  // hide if the speaker is out of sight range (don't read a bubble from across the plaza)
  const hp = game.input.head.pos, n = bubble.p?.n; const far = n && Math.hypot(hp.x - n.pos.x, hp.z - n.pos.z) > 14;
  if (bubble.t >= bubble.dur || far) { bubble.mesh.visible = false; bubble.p = null; }
}

/* ------------------------------------------------------------------ choice panel (world-locked, laser-clickable) */
function scr_choice(P) {
  const p = choiceFor; if (!p) return;
  P.rect(4, 4, P.W - 8, P.H - 8, 24, 'rgba(18,15,24,0.96)', 'rgba(240,192,96,0.6)', 4);
  P.text(p.D.name, 30, 44, { size: 38, serif: true, weight: 700, color: '#f0c060', maxW: 420 });
  P.text(p.D.title || '', P.W - 30, 46, { size: 24, color: '#b3a9c0', align: 'right', maxW: 300 });
  const y = 96, h = 92, gap = 16, w1 = 280, w2 = (P.W - 60 - w1 - gap * 2) / 2;
  P.btn('dlg:shop', 30, y, w1, h, p.D.shopLabel || 'Trade', () => openService(p), { primary: true, size: 32 });
  P.btn('dlg:talk', 30 + w1 + gap, y, w2, h, 'Talk', () => say(p, nextTopic(p)), { size: 32 });
  P.btn('dlg:bye', 30 + w1 + gap * 2 + w2, y, w2, h, 'Goodbye', () => goodbye(p), { size: 32 });
}
function openChoices(p) {
  choiceFor = p; choice.dirty = true;
  const hp = game.input.head.pos, n = p.n;
  const dx = n.pos.x - hp.x, dz = n.pos.z - hp.z, yaw = Math.atan2(-dx, -dz), d = Math.min(0.72, Math.max(0.4, Math.hypot(dx, dz) * 0.4));
  choice.mesh.position.set(hp.x - Math.sin(yaw) * d, Math.max(hp.y - 0.34, Math.min(hp.y + 0.1, (n.interactPos ? n.interactPos.y + 1.16 : -1e9) + choice.mh / 2)), hp.z - Math.cos(yaw) * d);   // [shop] above the counter
  choice.mesh.rotation.set(-0.42, yaw, 0, 'YXZ');
  choice.show(true); game.audio?.play?.('open', { vol: 0.5 });
}
function closeChoices() { if (choice?.visible) choice.show(false); choiceFor = null; }
function openService(p) {
  closeChoices(); say(p, pick(p, p.D.shopOpen), { quiet: true });
  const ui = game.ui; if (!ui) return;
  if (p.id === 'forge') ui.openForge?.(p.n); else ui.openShop?.(p.n);
}
function goodbye(p) { closeChoices(); say(p, pick(p, p.D.farewell)); p.farewellDone = true; game.audio?.play?.('close', { vol: 0.5 }); }

/* ------------------------------------------------------------------ Y near a shopkeeper (called by ui.js interactWith) */
function interact(n) {
  const p = personas.find((x) => x.n === n); if (!p) return false;
  if (choice.visible && choiceFor === p) { openService(p); return true; }   // Y twice = straight to the shop / forge
  openChoices(p);
  const recently = game.time - (p.lastSpokeT ?? -99) < 12;
  say(p, recently ? pick(p, p.D.again) : greeting(p));
  p.near = true; p.greetT = game.time; p.farewellDone = false;
  return true;
}

/* ------------------------------------------------------------------ setup per area */
function collect() {
  for (const p of personas) { p.mouth?.removeFromParent(); }
  personas.length = 0; closeChoices();
  if (bubble) { bubble.mesh.visible = false; bubble.p = null; }
  const dl = D.NPC_DIALOGUE || {};
  for (const n of game.world?.npcs || []) {
    const d = dl[n.role]; if (!d || !n.model) continue;
    const p = { id: n.role, n, D: d, S: (n.model.height || 1.75) / 1.75, talkT: 0, w: 0, near: false, greetT: -99, lastSpokeT: -99, idleT: 14 + Math.random() * 20, seed: Math.random() * 6, order: null, topicIdx: 0 };
    p.mouth = makeMouth(p);
    personas.push(p);
  }
}

/* ------------------------------------------------------------------ update */
export function update(dt) {
  if (!game || !bubble) return;
  const hp = game.input.head.pos, alive = game.player?.alive !== false && !game.loading;
  scanT -= dt;
  if (scanT <= 0 && alive) {
    scanT = 0.2;
    for (const p of personas) {
      const a = p.n.interactPos || p.n.pos, d = Math.hypot(hp.x - a.x, hp.z - a.z);
      if (!p.near && d < 3.6) {   // walked up to the counter: greet (not again within 25 s)
        p.near = true; p.farewellDone = false;
        if (game.time - p.greetT > 25) { p.greetT = game.time; say(p, greeting(p)); }
      } else if (p.near && d > 6.0) {   // walked off: a farewell if we spoke recently
        p.near = false;
        if (!p.farewellDone && game.time - p.greetT < 60 && game.time - p.lastSpokeT > 0.8) say(p, pick(p, p.D.farewell), { quiet: true });
        p.farewellDone = true;
      } else if (!p.near && d < 11 && !bubble.mesh.visible) {   // ambient chatter while you're around the plaza
        p.idleT -= 0.2; if (p.idleT <= 0) { p.idleT = 22 + Math.random() * 25; say(p, pick(p, p.D.idle), { quiet: true }); }
      }
    }
  }
  for (const p of personas) animate(p, dt);
  updateBubble(dt);
  // the choice panel closes when another panel opens, when you walk away, die or change area
  if (choice.visible) {
    if (game.ui?.isOpen?.() || !alive || hp.distanceTo(choice.mesh.position) > 2.2) { const p = choiceFor; closeChoices(); if (p && !game.ui?.isOpen?.() && alive && !p.farewellDone) { say(p, pick(p, p.D.farewell), { quiet: true }); p.farewellDone = true; } }
  }
}

export function init(g) {
  game = g; T = g.THREE; D = g.data || {};
  for (let i = 0; i < 4; i++) _v.push(new T.Vector3());
  loadMem();
  bubble = makeBubble();
  choice = game.ui.addPanel('dialogue', 860, 220, 0.5); choice.setScreen(scr_choice);
  g.on?.('areaChanged', () => collect());
  g.on?.('playerDied', () => closeChoices());
  g.on?.('characterReset', () => { mem = {}; saveMem(); });   // [final]
  if (g.world?.npcs?.length) collect();
  Object.assign(api, { interact, update, isOpen: () => !!choice?.visible, personas, log: [], say: (id, text) => say(personas.find((p) => p.id === id), text), _choice: () => choice, _bubble: () => bubble, _mem: () => mem });
  g.dialogue = api;
  return api;
}
export { interact };
export default { init, update };
