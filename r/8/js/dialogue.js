// dialogue.js — [u6] NPC dialogue for the Emberhold shopkeepers (Tilla, Marro Vance, Sefa Dun, Brannoc).
// Loaded by ui.js (dynamic import) and updated from ui.update (after world.update has posed the NPCs).
// - Each NPC has its own personality + lines (data.js NPC_DIALOGUE): greeting when you walk up (first visit / returning /
//   after a level-up / after a boss / after a long time away), small talk about the plaza, Emberhold, floors and bosses,
//   idle chatter when you're nearby, farewell when you walk off.
// - Lines appear in a speech bubble ANCHORED next to the NPC's head (turns to face you, but stays at the NPC; never follows your
//   view), with a procedural voice murmur and a talking animation (head nods, mouth, hand gestures).
// - [polish] The people of the plaza (life.js: courier, the two guards, four townspeople) talk the same way: Y -> bubble + [Talk] [Goodbye].
//   Whoever you talk to is held by life.js (stops, turns to you) and let go afterwards. Overheard chatter uses at most two extra bubbles.
// - Y near a shopkeeper opens a small world-locked choice panel: [Shop/Forge] [Talk] [Goodbye]. Y again = the first choice.
// API (game.dialogue): interact(npc) -> bool, say(id, text), isOpen(), personas, update(dt)
let game = null, T = null, D = null;
const personas = [];
const MEM_KEY = 'ss27rpg-npc';
let mem = {};
let bubble = null, choice = null, choiceFor = null;
let bubbles = [];                      // [polish] [0] = the person you talk to, [1] [2] = overheard chatter
let lifeVer = -1, holding = null, ambientT = 6, banterT = 12;   // people registered from life.js, who is held, chatter timers
const reply = { p: null, text: '', t: 0 };                        // second half of an overheard exchange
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
  const w = game.combat?.def || null, did = [false]; for (const f of F) did[f.n] = beatenSet.has(f.n);   // [polish]
  const tF = allBeaten ? openF : nextF;
  return {
    boss: allBeaten ? '' : nextF?.boss || '', did, wtype: w?.type || '', wlvl: w?.level || 0, weapon: w ? String(D.WEAPON_TYPES?.[w.type]?.name || 'blade').toLowerCase() : 'blade', wname: w?.name || 'your blade',
    floorMin: tF?.levelRange?.[0] || 1, floorMax: tF?.levelRange?.[1] || 99,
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
  const mat = (game.ui?.nearDepth || ((m) => m))(new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false, opacity: 0 }), 0.85);   // [polish] a little nearer in depth: posts, hats and awnings right at the bubble can't cut into it
  const geo = new T.PlaneGeometry(BM, BM * BH / BW); geo.translate(0, BM * BH / BW / 2, 0);   // pivot at the bottom (tail tip)
  const mesh = new T.Mesh(geo, mat); mesh.name = 'npc:speech'; mesh.renderOrder = 24; mesh.visible = false; mesh.frustumCulled = false;
  mesh.userData.castShadow = false;
  game.scene.add(mesh);
  return { mesh, canvas, ctx: canvas.getContext('2d'), tex, mat, t: 0, dur: 0, p: null, x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
}
function wrap(c, text, maxW) {
  const words = String(text).split(/\s+/), lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (c.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur); return lines;
}
function drawBubble(bubble, p, text) {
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
/** [polish] The bubble hangs over the person, not on the head bone: breathing, nodding and walking don't shake it. It faces your eyes
 *  (also when you are small or seated), grows a little with distance so it stays readable, and backs off when you stand very close. */
function placeBubble(b, dt = 0) {
  const p = b.p; if (!p) return;
  const o = p.n.obj, hp = game.input.head.pos, rx = o.position.x, ry = o.position.y, rz = o.position.z, top = ry + 1.75 * p.S + 0.2 + (b === bubbles[0] && game.ui?.isOpen?.() ? 0.32 : 0);   // (above the shop page while that is open)
  const k = dt > 0 && Math.abs(b.x - rx) + Math.abs(b.z - rz) < 1.5 ? 1 - Math.exp(-dt * 10) : 1;
  b.x += (rx - b.x) * k; b.z += (rz - b.z) * k; b.y += (top - b.y) * k;
  const dx = hp.x - b.x, dz = hp.z - b.z, d = Math.hypot(dx, dz), off = Math.max(-0.25, Math.min(0.16, d - 1.0)), s = Math.max(1, Math.min(1.6, d / 2.4));
  if (d > 0.35) { b.yaw = Math.atan2(dx, dz); b.pitch = Math.max(-0.1, Math.min(0.4, Math.atan2(b.y + 0.15 - hp.y, Math.max(0.5, d)) * 0.8)); }
  b.mesh.position.set(b.x + Math.sin(b.yaw) * off, b.y, b.z + Math.cos(b.yaw) * off);
  b.mesh.rotation.set(b.pitch, b.yaw, 0, 'YXZ');
  b.mesh.scale.setScalar(s * (0.88 + 0.12 * Math.min(1, b.t / 0.18)));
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
  m.position.set(0, 0.047 * S, (p.id === 'forge' || p.id === 'v3' ? 0.114 : 0.1) * S); /* Brannoc's full beard sits further forward */ m.scale.set(0.017 * S, 0.003 * S, 0.008 * S); m.visible = false; m.name = 'npc:mouth';
  H.add(m); return m;
}
function animate(p, dt) {
  const want = p.talkT > 0 ? 1 : 0;
  p.w += (want - p.w) * Math.min(1, dt * (want ? 6 : 3));
  if (p.talkT > 0) p.talkT -= dt;
  const B = p.n.model?.bones; if (!B || p.w < 0.01) { if (p.mouth) p.mouth.visible = false; return; }
  const t = game.time, w = p.w;
  if (B.head) { B.head.rotation.x += w * (0.05 * Math.sin(t * 7.3) + 0.03 * Math.sin(t * 3.1 + 1)); B.head.rotation.z += w * 0.04 * Math.sin(t * 2.3); }
  if (p.person) { moveMouth(p, w, t); return; }   // [polish] life.js plays their talking clip; only nods and the mouth come from here
  if (B.spine) B.spine.rotation.y += w * 0.07 * Math.sin(t * 1.7);
  // one hand gestures while talking (the free hand: Brannoc holds his hammer in the right, Marro's right is busy polishing)
  const L = p.id === 'forge' || p.id === 'weaponShop';
  const ua = L ? B.uaL : B.uaR, fa = L ? B.faL : B.faR, side = L ? 1 : -1;
  const g = w * (0.6 + 0.4 * Math.sin(t * 2.4 + p.seed));
  if (ua) { ua.rotation.x += -0.45 * g; ua.rotation.z += side * 0.18 * g; }
  if (fa) { fa.rotation.x += -(0.55 + 0.3 * Math.sin(t * 3.3 + p.seed)) * g; }
  moveMouth(p, w, t);
}
function moveMouth(p, w, t) {
  if (!p.mouth) return;
  p.mouth.visible = w > 0.2;
  const open = p.talkT > 0 ? Math.max(0, Math.sin(t * (p.D.voice?.rate || 8) * Math.PI) * (0.6 + 0.4 * Math.sin(t * 5.1))) : 0;
  p.mouth.scale.y = (0.003 + 0.013 * open * w) * p.S;
}

/* ------------------------------------------------------------------ saying a line */
/** opts.ambient: overheard, not said to you -> one of the two extra bubbles; returns false when both are busy */
function say(p, text, opts = {}) {
  if (!p || !text) return false;
  let b = bubbles.find((q) => q.p === p);
  if (!b) { b = opts.ambient ? bubbles.find((q, i) => i > 0 && !q.p) : bubbles[0]; if (!b) return false; }
  else if (!opts.ambient && b !== bubbles[0]) { hideBubble(b); b = bubbles[0]; }
  const dur = Math.max(3, Math.min(8.5, 2.2 + text.length * 0.055));
  p.lastLine = text; p.lastSpokeT = game.time;
  const talk = murmur(p, text, Math.min(dur * 0.65, 1.2 + text.length * 0.035)) || Math.min(dur * 0.65, 1.2 + text.length * 0.035);
  p.talkT = talk;
  b.p = p; b.t = 0; b.dur = dur; drawBubble(b, p, text); placeBubble(b);
  b.mesh.visible = true;
  if (!opts.quiet && !opts.ambient) game.input?.haptic?.(handOf(), 0.12, 15);
  api.log.push({ id: p.id, text, t: game.time, ambient: !!opts.ambient }); if (api.log.length > 30) api.log.shift();
  return true;
}
function hideBubble(b) { b.mesh.visible = false; b.p = null; }
function handOf() { return (game.state?.settings?.dominant || 'right') === 'left' ? 'right' : 'left'; }
function updateBubble(b, dt) {
  if (!b.p) return;
  b.t += dt;
  const fadeIn = Math.min(1, b.t / 0.18), fadeOut = Math.min(1, Math.max(0, (b.dur - b.t) / 0.35));
  b.mat.opacity = Math.min(fadeIn, fadeOut);
  placeBubble(b, dt);
  // hide if the speaker is out of sight range (don't read a bubble from across the plaza)
  const hp = game.input.head.pos, n = b.p.n, far = Math.hypot(hp.x - n.pos.x, hp.z - n.pos.z) > 14;
  if (b.t >= b.dur || far) hideBubble(b);
}

/* ------------------------------------------------------------------ choice panel (world-locked, laser-clickable) */
function scr_choice(P) {
  const p = choiceFor; if (!p) return;
  P.rect(4, 4, P.W - 8, P.H - 8, 24, 'rgba(18,15,24,0.96)', 'rgba(240,192,96,0.6)', 4);
  P.text(p.D.name, 30, 44, { size: 38, serif: true, weight: 700, color: '#f0c060', maxW: 420 });
  P.text(p.D.title || '', P.W - 30, 46, { size: 24, color: '#b3a9c0', align: 'right', maxW: 300 });
  const y = 96, h = 92, gap = 16, w1 = 280, w2 = (P.W - 60 - w1 - gap * 2) / 2;
  if (game.quests?.npcReady?.(p.id)) {   // [play] a finished quest for this person: that comes first
    const n = p.person ? 2 : 3, w0 = 250, w = (P.W - 60 - w0 - gap * n) / n; let x = 30 + w0 + gap;
    P.btn('dlg:quest', 30, y, w0, h, 'Hand in', () => handIn(p), { primary: true, icon: 'scroll', iconSize: 44, size: 32 });
    if (!p.person) { P.btn('dlg:shop', x, y, w, h, p.id === 'forge' ? 'Forge' : 'Shop', () => openService(p), { size: 28 }); x += w + gap; }
    P.btn('dlg:talk', x, y, w, h, 'Talk', () => talk(p), { size: 28 }); P.btn('dlg:bye', x + w + gap, y, w, h, 'Goodbye', () => goodbye(p), { size: 28 }); return;
  }
  if (p.person) {   // [polish] plaza people have nothing to sell
    const w = (P.W - 60 - gap) / 2;
    P.btn('dlg:talk', 30, y, w, h, 'Talk', () => talk(p), { primary: true, size: 34 });
    P.btn('dlg:bye', 30 + w + gap, y, w, h, 'Goodbye', () => goodbye(p), { size: 34 });
    return;
  }
  P.btn('dlg:shop', 30, y, w1, h, p.D.shopLabel || 'Trade', () => openService(p), { primary: true, size: 32 });
  P.btn('dlg:talk', 30 + w1 + gap, y, w2, h, 'Talk', () => talk(p), { size: 32 });
  P.btn('dlg:bye', 30 + w1 + gap * 2 + w2, y, w2, h, 'Goodbye', () => goodbye(p), { size: 32 });
}
/** [play] daily quests: thanks and marks from the person who asked */
function handIn(p) { const Q = game.quests, q = Q?.npcReady?.(p.id); if (!q) return; Q.claim(q, p.id); p.turnT = game.time; say(p, Q.thanks(p.id)); choice.dirty = true; }
/** [play] what they say about their quest: first what they want, later how it is going ; the person a message is for answers it */
function questLine(p) { const Q = game.quests; if (!Q) return ''; const r = Q.npcOpen?.(p.id); if (!r) return ''; if (p.asked !== r.id) { p.asked = r.id; return r.text; } p.asked2 = !p.asked2; return p.asked2 ? Q.nudge(p.id) : ''; }
/** [polish] one more topic; plaza people have somewhere to be: after `patience` topics they say so and go */
function talk(p) {
  p.turnT = game.time; { const l = questLine(p); if (l) { say(p, l); return; } }   // [play]
  if (p.person && p.topics++ >= (p.D.patience || 5)) { closeChoices(); say(p, pick(p, p.D.busy || p.D.farewell)); p.farewellDone = true; return; }
  say(p, nextTopic(p));
}
function openChoices(p) {
  choiceFor = p; choice.dirty = true;
  const hp = game.input.head.pos, n = p.n;
  const dx = n.pos.x - hp.x, dz = n.pos.z - hp.z, yaw = Math.atan2(-dx, -dz), d = Math.min(0.72, Math.max(0.4, Math.hypot(dx, dz) * 0.4));
  choice.mesh.position.set(hp.x - Math.sin(yaw) * d, Math.max(hp.y - 0.34, Math.min(hp.y + 0.1, (n.interactPos ? n.interactPos.y + 1.16 : -1e9) + choice.mh / 2)), hp.z - Math.cos(yaw) * d);   // [shop] above the counter
  choice.mesh.rotation.set(-0.42, yaw, 0, 'YXZ');
  choice.show(true); game.audio?.play?.('open', { vol: 0.5 });
}
/** [polish] life.js: this person stops for you / may go on */
function hold(p) { if (holding === p) return; if (holding) game.life?.hold?.(holding.n, false); holding = p; if (p) game.life?.hold?.(p.n, true); }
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
  if (choice.visible && choiceFor === p) { if (game.quests?.npcReady?.(p.id)) handIn(p); else if (p.person) talk(p); else openService(p); return true; }   // Y twice = straight to the shop / forge  [polish] or the next topic
  if (p.person && game.life?.canTalk?.(n) === false) return true;   // flat on his back after a lost bout
  const recently = game.time - (p.person ? p.turnT : p.lastSpokeT ?? -99) < 12;   // (a line you only overheard doesn't count as having talked)
  reply.p = null; hold(p.person ? p : null); p.topics = 0; p.turnT = game.time;
  const answer = game.quests?.reply?.(p.id); game.emit('npcTalk', { id: p.id });   // [play]
  openChoices(p);
  say(p, answer || (recently ? pick(p, p.D.again) : greeting(p)));
  p.near = true; p.greetT = game.time; p.farewellDone = false;
  return true;
}

/* ------------------------------------------------------------------ setup per area */
function collect() {
  for (const p of personas) { p.mouth?.removeFromParent(); }
  personas.length = 0; closeChoices();
  for (const b of bubbles) hideBubble(b);
  holding = null; reply.p = null; lifeVer = -1; ambientT = 6; banterT = 12;   // [polish]
  const dl = D.NPC_DIALOGUE || {};
  for (const n of game.world?.npcs || []) {
    addPersona(n, dl[n.role]);
  }
}
function addPersona(n, d, person = false) {
  if (!d || !n.model) return;
  const p = { id: n.role, n, D: d, person, topics: 0, turnT: -99, S: (n.model.height || 1.75) / 1.75, talkT: 0, w: 0, near: false, greetT: -99, lastSpokeT: -99, idleT: 14 + Math.random() * 20, seed: Math.random() * 6, order: null, topicIdx: 0 };
  p.mouth = makeMouth(p);
  personas.push(p);
}
/** [polish] the plaza people are built one by one after loading: pick up whoever is new */
function syncPeople() {
  const L = game.life; if (!L?.talkers || L.version === lifeVer) return;
  lifeVer = L.version; const dl = D.NPC_DIALOGUE || {};
  for (let i = personas.length - 1; i >= 0; i--) if (personas[i].person && !L.talkers.includes(personas[i].n)) { if (holding === personas[i]) holding = null; for (const b of bubbles) if (b.p === personas[i]) hideBubble(b); personas.splice(i, 1); }
  for (const n of L.talkers) if (!personas.some((p) => p.n === n)) addPersona(n, dl[n.role], true);
}
/** in a conversation with somebody else? then this line may only use a spare bubble */
const talking = (p) => !!holding || (choice.visible && choiceFor !== p) || (!!bubbles[0].p && bubbles[0].p !== p);
const byId = (id) => { for (const p of personas) if (p.id === id) return p; return null; };
const distTo = (p) => { const h = game.input.head.pos, a = p.n.pos; return Math.hypot(h.x - a.x, h.z - a.z); };
/** [polish] overheard talk: people passing by, the guards teasing each other. Quiet while you are in a conversation or a menu. */
function chatter(dt) {
  if (reply.p) {   // the answer to the line before
    reply.t -= dt; if (reply.t > 0) return;
    const p = reply.p; reply.p = null; if (!p.n.actor?.hold && distTo(p) < 12) say(p, reply.text, { ambient: true });
    return;
  }
  ambientT -= dt; banterT -= dt;
  if (choice.visible || holding || bubbles[0].p || game.ui?.isOpen?.()) { ambientT = Math.max(ambientT, 3); return; }
  if (ambientT > 0) return;
  if (banterT <= 0) {
    const g = byId('guardA'); banterT = 5;
    if (g && distTo(g) < 9 && game.life.canTalk(g.n)) { const L = usableRaw(D.NPC_BANTER?.guards); const x = L[(Math.random() * L.length) | 0]; if (x) { exchange(byId(x.who), byId(x.who === 'guardA' ? 'guardB' : 'guardA'), x); return; } }
  }
  const s = (Math.random() * personas.length) | 0;
  for (let i = 0; i < personas.length; i++) {
    const p = personas[(i + s) % personas.length]; if (!p.person || p.n.actor?.state === 'talk' || game.time - p.lastSpokeT < 25 || distTo(p) > 7 || !game.life.canTalk(p.n)) continue;
    if (say(p, pick(p, p.D.idle), { ambient: true })) ambientT = 11 + Math.random() * 10; return;
  }
  ambientT = 2;
}
const heard = [];   // the last few exchanges: not the same joke again a minute later
function usableRaw(list) { const c = ctx(); return (list || []).filter((x) => (!x.when || x.when(c)) && !heard.includes(x)); }
function exchange(p, q, x) {
  if (!p || !q || !x) return; const c = ctx();
  if (!say(p, fill(x.a, c), { ambient: true })) return;
  heard.push(x); if (heard.length > 8) heard.shift();
  reply.p = q; reply.text = fill(x.b, c); reply.t = bubbles.find((b) => b.p === p).dur - 1.2; ambientT = 14 + Math.random() * 10; banterT = 26 + Math.random() * 20;
}
/** life.js: two townspeople met and stopped to talk */
function onMeet(e) {
  if (choice.visible || holding || reply.p || ambientT > 8) return;
  const p = personas.find((q) => q.n.actor === e.a), q = personas.find((r) => r.n.actor === e.b); if (!p || !q || Math.min(distTo(p), distTo(q)) > 10) return;
  const L = usableRaw(D.NPC_BANTER?.town); exchange(p, q, L[(Math.random() * L.length) | 0]);
}

/* ------------------------------------------------------------------ update */
export function update(dt) {
  if (!game || !bubble) return;
  const hp = game.input.head.pos, alive = game.player?.alive !== false && !game.loading;
  scanT -= dt;
  if (scanT <= 0 && alive) {
    scanT = 0.2; syncPeople();
    for (const p of personas) {
      if (p.person) continue;   // [polish] they don't call out as you pass; see chatter()
      const a = p.n.interactPos || p.n.pos, d = Math.hypot(hp.x - a.x, hp.z - a.z);
      if (!p.near && d < 3.6) {   // walked up to the counter: greet (not again within 25 s)
        p.near = true; p.farewellDone = false;
        if (game.time - p.greetT > 25) { p.greetT = game.time; say(p, greeting(p), { ambient: talking(p) }); }   // [polish] never takes the bubble of the person you are talking to
      } else if (p.near && d > 6.0) {   // walked off: a farewell if we spoke recently
        p.near = false;
        if (!p.farewellDone && game.time - p.greetT < 60 && game.time - p.lastSpokeT > 0.8) say(p, pick(p, p.D.farewell), { quiet: true, ambient: talking(p) });
        p.farewellDone = true;
      } else if (!p.near && d < 11 && !bubble.p && !holding) {   // ambient chatter while you're around the plaza
        p.idleT -= 0.2; if (p.idleT <= 0) { p.idleT = 22 + Math.random() * 25; say(p, pick(p, p.D.idle), { ambient: true }); }
      }
    }
  }
  if (alive) chatter(dt);
  for (const p of personas) { animate(p, dt); if (p.person) p.n.actor.saying = p.talkT > 0; }
  for (const b of bubbles) updateBubble(b, dt);
  if (holding) {   // [polish] a plaza person waits while the choice panel is up, finishes the sentence, then goes back to work
    const p = holding;
    if (choice.visible && choiceFor === p) { if (game.time - p.turnT > (p.id === 'courier' ? 14 : 25)) { closeChoices(); say(p, pick(p, p.D.busy || p.D.farewell), { quiet: true }); p.farewellDone = true; } }
    else if (p.talkT <= 0 || !alive || distTo(p) > 5) hold(null);
  }
  // the choice panel closes when another panel opens, when you walk away, die or change area
  if (choice.visible) {
    if (game.ui?.isOpen?.() || !alive || hp.distanceTo(choice.mesh.position) > 2.2) { const p = choiceFor; closeChoices(); if (p && !game.ui?.isOpen?.() && alive && !p.farewellDone) { say(p, pick(p, p.D.farewell), { quiet: true }); p.farewellDone = true; } }
  }
}

export function init(g) {
  game = g; T = g.THREE; D = g.data || {};
  for (let i = 0; i < 4; i++) _v.push(new T.Vector3());
  loadMem();
  for (let i = 0; i < 3; i++) bubbles.push(makeBubble());   // [polish]
  bubble = bubbles[0]; g.on?.('lifeMeet', onMeet);
  choice = game.ui.addPanel('dialogue', 860, 220, 0.5); choice.setScreen(scr_choice);
  g.on?.('areaChanged', () => collect());
  g.on?.('playerDied', () => closeChoices());
  g.on?.('characterReset', () => { mem = {}; saveMem(); });   // [final]
  if (g.world?.npcs?.length) collect();
  Object.assign(api, { interact, update, isOpen: () => !!choice?.visible, personas, log: [], say: (id, text) => say(personas.find((p) => p.id === id), text), _choice: () => choice, _bubble: () => bubble, _bubbles: () => bubbles, _ctx: ctx, _fill: fill, _mem: () => mem });
  g.dialogue = api;
  return api;
}
export { interact };
export default { init, update };
