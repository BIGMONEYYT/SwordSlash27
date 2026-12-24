// SwordSlash 27 RPG — versus.js [play]: player against player with rounds, rules and a winner. 2-6 people, equal loaned gear, an arena of their own.
//   Duels: best of 3, first to 5, one-touch.   Arena: Free-for-all, King of the Ring, Last One Standing.
// How a match comes together: the challenger asks the people in the same room (or the party, or one person); whoever accepts travels to a private
// arena room. No server: one player keeps the score (M.h) and sends the state; if they leave, the next one carries on from the last state.
// Hits: combat.js -> net.sendPvpHit -> victim checks and takes the damage, reports "down" -> the score keeper counts.
// game.versus: { on, fighting, round, canHit(pid) } for net.js.
let G, T, V3;
const V = { on: false, get fighting() { return V.on && M.ph === 'fight' && !M.out[me()]; }, get round() { return M?.rd || 0; }, canHit, get state() { return M; }, get lobby() { return lobby; }, get ring() { return F === FMT.king && C0 ? ringAt() : null; } };
const FMT = {
  duel3: { def: 'duel', name: 'Best of 3', rounds: 2, max: 2, R: 9.5, shrink: 45, desc: 'Win two rounds.' },
  duel5: { def: 'duel', name: 'First to 5', rounds: 5, max: 2, R: 9.5, shrink: 45, desc: 'Win five rounds.' },
  touch: { def: 'duel', name: 'One touch', rounds: 5, max: 2, R: 9.5, shrink: 30, touch: true, desc: 'The first clean touch wins the round. Five rounds to win.' },
  ffa: { def: 'arena', name: 'Free-for-all', max: 6, R: 14, time: 240, goal: (n) => 4 + n * 2, desc: 'Every knock-out is a point. The one with the crown is worth two.' },
  king: { def: 'arena', name: 'King of the Ring', max: 6, R: 14, time: 180, goal: () => 45, desc: 'Stand alone in the ring to score. It moves. A knock-out is worth 3.' },
  last: { def: 'arena', name: 'Last One Standing', rounds: 3, max: 6, R: 14, shrink: 15, desc: 'One life per round, and the arena closes in. Three rounds to win.' },
};
const HP = 260, DMG = { sword: 34, greatsword: 52, dagger: 25, spear: 40, axe: 40, katana: 36, rapier: 30 };   // a full swing: 5-8 good hits decide a round
const TYPES = Object.keys(DMG), RING_R = 2.7, RING_T = 35, SHRINK_T = 40, SLOT_R = 4.2;
const COL = { gold: '#ffc93c', green: '#5fdc7a', red: '#ff6b5a', dim: '#b3a9c0' };
let M = null, opts = null, F = null, C0 = null, arenaR = 17;
let peers = new Map(), beatT = 0, stT = 0, lastC = -1, aloneT = 0, gatherT = 0, protT = 0, burnT = 0, foughtT = 0, lastBy = null, lastHit = new Map(), boardT = 0, overT = 0, downSent = -1, tickT = 0, mine = { hit: 0, got: 0 };
let lobby = null, asking = null, accepted = null, muted = new Map(), askedAt = -99;
let ring, wall, crown, _v, _w;
const me = () => G.net?.selfPid || 'me';
const nameOf = (p) => (p === me() ? G.state?.name || 'You' : M?.names?.[p] || G.net?.remote?.(p)?.name || 'Player');
const others = () => (G.net?.mode && G.net.mode !== 'off' ? G.net.players().filter((p) => !p.hidden) : []);
const snd = (n, o) => G.audio?.play?.(n, o), buzz = (k, ms) => { G.input.haptic('left', k, ms); G.input.haptic('right', k, ms); };
const say = (d, to) => { const m = { t: 'act', op: 'd', id: 'versus', d }; if (to) G.net?.sendTo(to, m); else G.net?.send(m); };
const present = (p) => p === me() || (peers.has(p) && G.time - peers.get(p) < 6 && !!G.net?.remote?.(p));
function people() { const l = [me()]; for (const p of peers.keys()) if (present(p)) l.push(p); return l.sort().slice(0, 6); }
function canHit(p) { return V.fighting && present(p) && !M.out[p] && (G.net.remote(p)?.hp ?? 1) > 0; }
const blank = () => ({ ph: 'gather', t: 0, T: 0, h: null, n: 0, rd: 0, wt: null, pts: {}, wins: {}, out: {}, win: null, seed: 1, names: {}, slots: [], sudden: false, el: 0 });

/** a ring wall that nobody can walk through (used by the training yard and the trials too) */
export function fence(g, c, r) {
  const h = g.input.head.pos, dx = h.x - c.x, dz = h.z - c.z, d = Math.hypot(dx, dz); if (d <= r) return false;
  const k = (d - r) / d; g.rig.position.x -= dx * k; g.rig.position.z -= dz * k; g.rig.updateMatrixWorld(true); h.x -= dx * k; h.z -= dz * k; return true;
}
export function loanItem(g, type) {   // a good-looking blade of that kind, the same one on every machine
  let best = null, bs = 1e9; for (const d of Object.values(g.data.ITEMS)) { if (d.kind !== 'weapon' || d.type !== type) continue; const s = Math.abs(d.level - 22) + (d.rarity === 'rare' ? 0 : d.rarity === 'epic' ? 6 : 14); if (s < bs) { bs = s; best = d; } } return best;
}

/* ===================================================== finding opponents */
function rivalOffer(why) {
  const A = G.activities, riv = A.list().find((d) => /rival|ladder/i.test(d.id + d.name)), sand = A.get('yard');
  const o = []; if (riv) o.push({ id: 'riv', name: riv.name, desc: 'Eight named duellists wait for you, one on one. No friends needed.', icon: 'swords', color: COL.gold });
  if (sand) o.push({ id: 'yard', name: sand.name, desc: 'Try any weapon against any creature.', icon: 'star', color: '#5fb0ff' });
  o.push({ id: 'x', name: 'Back', desc: 'Friends join you with the room code in your menu (Room page).', icon: 'party', color: COL.dim });
  G.ui?.choose?.({ title: 'Nobody to fight right now', text: why, options: o, onPick: (id) => { if (id === 'riv') A.start(riv.id, {}); else if (id === 'yard') A.start('yard', {}); }, onCancel() {} });
}
function openLobby(id, o) {
  const f = FMT[o.fmt] && FMT[o.fmt].def === id ? o.fmt : id === 'duel' ? 'duel3' : 'ffa', busy = (p) => p.inDuel;
  if (lobby) closeLobby();
  let list = others().filter((p) => !busy(p)); if (!list.length) { rivalOffer(G.net?.mode === 'off' || !G.net?.status?.connected ? 'You are playing alone at the moment (no connection to other players).' : 'You are the only one in this room.'); return; }
  if (o.who === 'party') { list = list.filter((p) => p.inMyParty); if (!list.length) { rivalOffer('None of your party is in this room.'); return; } }
  else if (o.who && o.who !== 'all') { list = list.filter((p) => p.pid === o.who); if (!list.length) { rivalOffer('That player has left.'); return; } }
  if (G.time - askedAt < 8) { G.emit('toast', { text: 'One moment before you ask again' }); return; } askedAt = G.time;
  const fl = ['floor1', 'floor3', 'floor4', 'floor5'][Math.floor(Math.random() * 4)];   // not Cindervale: its lava would decide the fight
  lobby = { t: 0, o: { fmt: f, wpn: o.wpn || 'surprise', floor: fl, room: G.net.act.newKey(), seed: 1 + Math.floor(Math.random() * 1e6), def: id }, ans: new Map(), yesT: 0 };
  for (const p of list) { lobby.ans.set(p.pid, { name: p.name, a: null }); say({ op: 'inv', o: lobby.o }, p.pid); }
  const h = G.input.head, y = Math.atan2(-_v.set(0, 0, -1).applyQuaternion(h.quat).x, -_v.z); lobby.pos = new V3(h.pos.x - Math.sin(y) * 3.4, h.pos.y + 0.35, h.pos.z - Math.cos(y) * 3.4);
  snd('duelBell'); lobbyBoard();
}
function lobbyBoard() {
  const L = lobby, left = Math.max(0, Math.ceil((L.yesT ? 12 - (L.t - L.yesT) : 25 - L.t)));
  G.ui?.board?.('versus-lobby', { pos: L.pos, width: 2, title: FMT[L.o.fmt].name, big: left + ' s', color: COL.gold, lines: [...L.ans.values()].slice(0, 6).map((a) => ({ text: a.name + (a.a === true ? ' is in!' : a.a === false ? ' not now' : ' …'), color: a.a === true ? COL.green : a.a === false ? COL.dim : '#f4ecdc' })) });
}
function closeLobby(why) { if (!lobby) return; if (why !== 'go') for (const [p, a] of lobby.ans) if (a.a !== false) say({ op: 'off', room: lobby.o.room }, p); lobby = null; G.ui?.board?.('versus-lobby', null); }
function updateLobby(dt) {
  const L = lobby; L.t += dt; const A = [...L.ans.entries()], yes = A.filter(([p, a]) => a.a === true && G.net.remote(p)), open = A.filter(([p, a]) => a.a === null && G.net.remote(p));
  const f = FMT[L.o.fmt]; if (yes.length && !L.yesT) L.yesT = L.t;
  if (Math.floor(L.t) !== L.sec) { L.sec = Math.floor(L.t); lobbyBoard(); }
  if (yes.length >= f.max - 1 || (yes.length && (!open.length || L.t - L.yesT > 12))) {
    const go = yes.slice(0, f.max - 1).map(([p]) => p), o = { ...L.o, go: true, list: [me(), ...go] };
    for (const p of go) say({ op: 'go', o }, p); for (const [p] of yes.slice(f.max - 1)) say({ op: 'off', room: L.o.room, full: 1 }, p);
    for (const [p] of open) say({ op: 'off', room: L.o.room, full: 1 }, p);
    closeLobby('go'); setTimeout(() => G.activities.start(o.def, o), 150);   // the messages leave first
  } else if (!yes.length && (!open.length || L.t > 25)) { closeLobby(); rivalOffer('Nobody could join this time.'); }
}
function cleanOpts(o) {   // what another player sends is never trusted
  if (!o || !FMT[o.fmt] || typeof o.room !== 'string' || !/^[A-Z0-9]{7,12}$/.test(o.room) || !G.data.FLOORS.some((f) => f.id === o.floor)) return null;
  return { fmt: o.fmt, def: FMT[o.fmt].def, wpn: TYPES.includes(o.wpn) || o.wpn === 'own' ? o.wpn : 'surprise', floor: o.floor, room: o.room, seed: Math.abs(+o.seed | 0) || 1, go: !!o.go, list: Array.isArray(o.list) ? o.list.slice(0, 6).map(String) : [] };
}
function onAsk(from, name, o) {
  const A = G.activities, no = () => say({ op: 'ans', room: o.room, ok: false }, from);
  if (A.active || A.busy || G.loading || lobby || asking || accepted || G.net.duel || G.net.trade || !G.ui?.choose || G.net.isHidden(from) || (muted.get(from) || 0) > G.time || !G.player.alive) { no(); return; }
  const f = FMT[o.fmt]; asking = { from, room: o.room, until: G.time + 24 }; snd('duelBell', { vol: 0.7 }); buzz(0.4, 80);
  G.ui.choose({ title: `${name}: ${f.name}`, text: `${f.desc}  ${o.wpn === 'own' ? 'Everyone uses their own gear.' : 'Everyone gets the same loaned weapon.'}`,
    options: [{ id: 'y', name: 'Fight', desc: 'Travel to the arena when everyone is ready.', icon: 'swords', color: COL.green }, { id: 'n', name: 'Not now', desc: `No more questions from ${name} for a few minutes.`, icon: 'x', color: COL.dim }],
    onPick: (k) => { if (!asking || asking.room !== o.room) return; asking = null; if (k === 'y') { accepted = { room: o.room, from, until: G.time + 30 }; say({ op: 'ans', room: o.room, ok: true }, from); G.ui.banner?.('Get ready', { sub: `${f.name} with ${name}`, ms: 2200 }); } else { muted.set(from, G.time + 180); no(); } },
    onCancel: () => { asking = null; no(); } });
}
function onMsg(e) {
  if (e.id !== 'versus' || !e.d) return; const d = e.d, p = e.from;
  if (d.op === 'inv') { const o = cleanOpts(d.o); if (o) onAsk(p, e.name, o); return; }
  if (d.op === 'ans') { const a = lobby && lobby.o.room === d.room && lobby.ans.get(p); if (a) { a.a = !!d.ok; if (d.ok) { snd('confirm'); buzz(0.4, 50); } lobbyBoard(); } return; }
  if (d.op === 'off') { if (asking?.room === d.room) { asking = null; G.ui?.closeChoose?.(); } if (accepted?.room === d.room) { accepted = null; G.ui?.banner?.(d.full ? 'The match is full' : 'Called off', { ms: 1800, color: COL.dim }); } return; }
  if (d.op === 'go') { const o = cleanOpts(d.o); if (o && accepted?.room === o.room && accepted.from === p) { accepted = null; G.activities.start(o.def, o); } return; }
  if (!V.on) return;
  if (d.op === 'me') { const known = peers.has(p); peers.set(p, G.time); M.names[p] = e.name; if (!known) { beatT = 0; if (M.h === me()) sendState(); } return; }
  if (d.op === 'bye') { peers.delete(p); return; }
  if (d.op === 'st') { peers.set(p, G.time); recvState(p, d.s); return; }
  if (d.op === 'hit') { onHit(p, d, e.m); return; }
  if (d.op === 'down') { if (d.rd === M.rd) onDown(p, d.by); }
}

/* ===================================================== the match */
async function begin(o) {
  const A = G.activities; opts = o; F = FMT[o.fmt]; M = blank(); M.seed = o.seed;
  peers.clear(); lastHit.clear(); lastC = -1; aloneT = gatherT = foughtT = burnT = stT = beatT = boardT = tickT = 0; lastBy = null; overT = 0; downSent = -1; mine = { hit: 0, got: 0 };
  if (!(A.inArena && G.area === o.floor && G.net?.act?.room === o.room)) { const a = await A.enter(o.floor); if (!a) return false; }
  const a = G.world.bossArena || { pos: G.input.head.pos.clone(), radius: 14 }; C0 = a.pos; arenaR = Math.min(16.4, (a.radius || 14) - 0.4);
  V.on = true; G.player.noRegen = true; lend(o.wpn === 'surprise' ? TYPES[o.seed % TYPES.length] : o.wpn);
  const i = Math.max(0, (o.list || []).indexOf(me())), n = Math.max(2, (o.list || []).length); place(i, n); say({ op: 'me' }); drawBoard(true);
  return true;
}
function lend(type) {
  if (type === 'own') { G.player.setLoan({ noSkills: true }); return; }
  const it = loanItem(G, type); if (it) G.player.setLoan({ weapon: { id: it.id, upg: 0, dmg: DMG[type] }, maxHp: HP, noSkills: true });
}
function place(i, n) { const a = i / n * Math.PI * 2 + 0.4, r = n > 3 ? SLOT_R + 2 : SLOT_R; _v.set(C0.x + Math.sin(a) * r, 0, C0.z + Math.cos(a) * r); slot.copy(_v); G.player.teleport(_v, a); }
let slot;
const scoreHost = () => M.h === me();
function sendState() { M.n++; stT = 0.5; say({ op: 'st', s: { ph: M.ph, t: +M.t.toFixed(2), T: +M.T.toFixed(1), h: M.h, n: M.n, rd: M.rd, wt: M.wt, pts: M.pts, wins: M.wins, out: M.out, win: M.win, seed: M.seed, slots: M.slots, sudden: M.sudden, el: +M.el.toFixed(2), wo: M.wo || 0 } }); }
function recvState(from, s) {
  if (!s || typeof s !== 'object' || s.h !== from) return;
  if (M.h && M.h !== from && present(M.h) && !(from < M.h)) return;      // two score keepers for a moment: the lower id stays
  if (M.h === from && s.n <= M.n && s.n > M.n - 50) return;
  const ph = M.ph, rd = M.rd; for (const k of ['ph', 't', 'T', 'h', 'n', 'rd', 'wt', 'pts', 'wins', 'out', 'win', 'seed', 'slots', 'sudden', 'el', 'wo']) if (s[k] !== undefined) M[k] = s[k];
  for (const k of ['pts', 'wins', 'out']) if (!M[k] || typeof M[k] !== 'object') M[k] = {}; if (!Array.isArray(M.slots)) M.slots = [];
  if (ph !== M.ph || rd !== M.rd) onPhase(ph);
}
function setPhase(ph, t) { const was = M.ph; M.ph = ph; M.t = t; onPhase(was); sendState(); }
function nextRound() {
  M.rd++; M.out = {}; M.el = 0; M.slots = people(); if (F.time) M.T = F.time;
  for (const p of M.slots) { M.pts[p] ??= 0; M.wins[p] ??= 0; }
  if (opts.wpn === 'surprise') { const k = (M.seed + M.rd * 3) % TYPES.length; M.wt = TYPES[k]; } else M.wt = opts.wpn;
  setPhase('count', 4);
}
function goal() { return F.goal ? F.goal(Math.max(2, M.slots.length)) : F.rounds; }
function leader() { let b = null, bs = 0, tie = false; for (const p of M.slots) { if (!present(p)) continue; const s = M.pts[p] || 0; if (s > bs) { b = p; bs = s; tie = false; } else if (s === bs) tie = true; } return tie ? null : b; }
function endRound(w) { if (M.ph !== 'fight') return; M.win = w; if (w) M.wins[w] = (M.wins[w] || 0) + 1; if (w && M.wins[w] >= F.rounds) setPhase('over', 3); else setPhase('round', 3.2); }
function onDown(victim, by) {
  if (M.ph !== 'fight') return;
  if (by === me() && victim !== me()) { snd('confirm'); buzz(0.7, 80); }
  if (!scoreHost()) return;
  if (F.touch) { endRound(by && by !== victim ? by : M.slots.find((p) => p !== victim) || null); return; }
  if (F.rounds) { M.out[victim] = 1; sendState(); return; }
  if (F === FMT.king && by && by !== victim) { M.pts[by] = (M.pts[by] || 0) + 3; if (M.pts[by] >= goal()) { M.win = by; setPhase('over', 3); } else sendState(); return; }
  if (F === FMT.ffa && by && by !== victim) { const lead = leader(); M.pts[by] = (M.pts[by] || 0) + (lead === victim ? 2 : 1); if (M.sudden || M.pts[by] >= goal()) { M.win = by; setPhase('over', 3); } else sendState(); }
}
function hostTick(dt) {
  const ps = people();
  if (M.ph === 'gather') {
    if (ps.length < 2) return; gatherT += dt; const want = (opts.list || []).filter((p) => p !== me());
    if (want.every((p) => present(p)) ? gatherT > 1.5 : gatherT > 10) nextRound(); return;
  }
  if (M.ph === 'over') return;
  const left = M.slots.filter((p) => present(p)); if (left.length < 2) { M.wo = 1; M.win = foughtT > 15 ? left[0] || me() : null; setPhase('over', 3); return; }   // the others went home
  if (M.ph === 'count') { if (M.t <= 0) setPhase('fight', 0); }
  else if (M.ph === 'round') { if (M.t <= 0) nextRound(); }
  else if (M.ph === 'fight') {
    if (F.rounds) { const up = left.filter((p) => !M.out[p]); if (up.length === 1) endRound(up[0]); else if (!up.length) endRound(null); }
    else {
      if (F === FMT.king) {
        const r = ringAt(); let who = null, n = 0; for (const p of left) { const h = p === me() ? (G.player.alive ? G.input.head.pos : null) : (G.net.remote(p)?.hp > 0 ? G.net.remote(p).head : null); if (h && Math.hypot(h.x - r.x, h.z - r.z) < RING_R) { who = p; n++; } }
        const o = n === 1 ? who : n > 1 ? '*' : ''; if (o !== M.own) { M.own = o; }
        if (n === 1) { M.pts[who] = +((M.pts[who] || 0) + dt * (M.T < 60 ? 2 : 1)).toFixed(2); if (M.sudden ? leader() === who : M.pts[who] >= goal()) { M.win = who; setPhase('over', 3); return; } }
      }
      if (M.T <= 0) { const l = leader(); if (l) { M.win = l; setPhase('over', 3); return; } if (!M.sudden) { M.sudden = true; sendState(); } }
    }
  }
}
/** where the king's ring is now: moves every 35 s, the same place for everybody */
const _r = { x: 0, z: 0, k: 0, nx: 0, nz: 0, left: 0 };
function ringAt() {
  const k = Math.floor(M.el / RING_T), at = (i, o) => { const a = Math.sin((M.seed % 977) * 1.7 + i * 2.4) * 9, r = i ? 5 + 3.5 * Math.abs(Math.sin(i * 4.1 + M.seed % 31)) : 0; return o ? C0.z + Math.cos(a) * r : C0.x + Math.sin(a) * r; };
  _r.k = k; _r.x = at(k, 0); _r.z = at(k, 1); _r.nx = at(k + 1, 0); _r.nz = at(k + 1, 1); _r.left = RING_T - (M.el - k * RING_T); return _r;
}
function edge() { return F.shrink && M.ph === 'fight' ? Math.max(1.9, F.R + (1.9 - F.R) * Math.min(1, Math.max(0, (M.el - F.shrink) / SHRINK_T))) : F.R; }

function onPhase(was) {
  boardT = 0; const P = G.player;
  if (M.ph === 'count') {
    lastC = -1; lastBy = null; const i = Math.max(0, M.slots.indexOf(me())), n = Math.max(2, M.slots.length);
    if (opts.wpn !== 'own' && M.wt) lend(M.wt);
    if (P.alive) { P.hp = P.maxHp; place((i + M.rd) % n, n); }
    const wn = M.wt && M.wt !== 'own' ? G.data.WEAPON_TYPES[M.wt].name : 'Own weapons';
    G.ui?.banner?.(F.rounds ? 'Round ' + M.rd : F.name, { sub: F.rounds ? wn + (F.touch ? ' · one touch' : '') : `${wn} · first to ${goal()}`, ms: 2300, color: COL.gold });
  } else if (M.ph === 'fight') { snd('fight'); buzz(0.9, 120); P.hp = P.maxHp; G.ui?.banner?.('Fight!', { ms: 900, color: COL.red }); }
  else if (M.ph === 'round') {
    const w = M.win; if (w) { cheer(w, false); G.ui?.banner?.(w === me() ? 'Your round!' : `${nameOf(w)} takes it`, { sub: tally(), ms: 2300, color: w === me() ? COL.green : COL.red }); snd(w === me() ? 'levelup' : 'duelBell'); } else G.ui?.banner?.('Nobody left standing', { ms: 2000 });
  } else if (M.ph === 'over') { overT = 0; const w = M.win; if (w) { cheer(w, true); G.ui?.banner?.(w === me() ? 'You win!' : `${nameOf(w)} wins`, { sub: M.wo ? 'The others have left' : tally(), ms: 2800, color: w === me() ? COL.gold : COL.red }); snd(w === me() ? 'victory' : 'duelBell'); } else G.ui?.banner?.('The others have left', { ms: 2500, color: COL.dim }); }
}
function cheer(p, big) { const h = p === me() ? G.input.head.pos : G.net?.remote?.(p)?.head; if (!h) return; _w.set(h.x, G.world.heightAt(h.x, h.z), h.z); G.combat?.celebrate?.(_w, big ? 'boss' : 'level'); }
function tally() { const f = (p) => (F.rounds ? M.wins[p] || 0 : Math.floor(M.pts[p] || 0)); if (F.max === 2) { const o = M.slots.find((p) => p !== me()); return `You ${f(me())} : ${f(o)} ${nameOf(o)}`; } return M.slots.slice().sort((a, b) => f(b) - f(a)).slice(0, 3).map((p) => `${p === me() ? 'You' : nameOf(p)} ${f(p)}`).join('  ·  '); }

/* ---------------- being hit */
function onHit(p, d, m) {
  const P = G.player; if (!V.fighting || !P.alive || P.invuln > 0 || protT > 0 || d.rd !== M.rd || !present(p) || M.out[p] || G.net.isHidden(p)) return;
  if (G.netsync?.validateHit && !G.netsync.validateHit(p, m)) return;
  if (G.time - (lastHit.get(p) ?? -9) < 0.25) return; lastHit.set(p, G.time); mine.got++; lastBy = { p, t: G.time };
  if (F.touch) { P.damage(1, 'pvp:' + p); P.hp = P.maxHp; report(p); return; }
  P.damage(Math.min(opts.wpn === 'own' ? 500 : 95, Math.max(0, +d.dmg || 0)), 'pvp:' + p);
}
function report(by) { if (downSent === M.rd && F.rounds) return; downSent = M.rd; say({ op: 'down', by, rd: M.rd }); onDown(me(), by); }
function respawn() {   // player.js asks where to stand up again
  if (!V.on) return null;
  if (M.ph === 'fight' && F.rounds) { const a = (M.slots.indexOf(me()) + 0.5) * 1.05; return { pos: _v.set(C0.x + Math.sin(a) * (arenaR - 0.7), 0, C0.z + Math.cos(a) * (arenaR - 0.7)), yaw: a }; }   // out for this round: watch from the edge
  if (M.ph !== 'fight') return { pos: _v.copy(slot), yaw: Math.atan2(slot.x - C0.x, slot.z - C0.z) };
  let best = 0, bd = -1; for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2, x = C0.x + Math.sin(a) * 11, z = C0.z + Math.cos(a) * 11; let d = 99; for (const p of people()) if (p !== me()) { const h = G.net.remote(p)?.head; if (h) d = Math.min(d, Math.hypot(h.x - x, h.z - z)); } if (d > bd) { bd = d; best = a; } }
  protT = 1.6; return { pos: _v.set(C0.x + Math.sin(best) * 11, 0, C0.z + Math.cos(best) * 11), yaw: best };
}

/* ---------------- every frame */
function update(dt) {
  if (!V.on) return; const P = G.player, h = G.input.head.pos; beatT -= dt; stT -= dt; protT -= dt;
  if (beatT <= 0) { beatT = 1; say({ op: 'me' }); }
  M.t -= dt; if (M.ph === 'fight') { M.el += dt; foughtT += dt; if (F.time) M.T = Math.max(0, M.T - dt); }
  // who keeps the score
  if (!M.h || (M.h !== me() && !present(M.h))) { aloneT += dt; if (aloneT > (M.h ? 1 : 2) && people()[0] === me() && people().length > (M.h ? 0 : 1)) { { if (!M.h) M.seed = 1 + Math.floor(Math.random() * 1e6); M.h = me(); aloneT = 0; sendState(); } } } else if (M.h) aloneT = 0;
  if (scoreHost()) { hostTick(dt); if (!V.on) return; if (stT <= 0) sendState(); }
  if (M.ph === 'gather' && people().length < 2) { M.wait = (M.wait || 0) + dt; if (M.wait > 35) { finish(true); return; } }
  if (M.ph === 'over') { overT += dt; if (overT > 2.4 && P.alive) { finish(false); return; } }
  if (M.ph === 'count') { const c = Math.ceil(M.t); if (c !== lastC && c > 0 && c <= 3) { lastC = c; snd('beep'); buzz(0.35, 40); boardT = 0; } if (P.alive && !G.loading) { fence(G, slot, 0.8); } }
  fence(G, C0, arenaR);
  // the closing edge burns
  const R = edge(); if (M.ph === 'fight' && F.shrink && !M.out[me()] && P.alive && Math.hypot(h.x - C0.x, h.z - C0.z) > R) { burnT -= dt; if (burnT <= 0) { burnT = 0.5; P.damage(P.maxHp * 0.05, 'ring'); snd('grind', { vol: 0.4 }); } } else burnT = Math.min(burnT, 0.25);
  visuals(dt, R); boardT -= dt; if (boardT <= 0) { boardT = 0.5; drawBoard(); }
}
function visuals(dt, R) {
  const y = C0.y, king = F === FMT.king && (M.ph === 'fight' || M.ph === 'count'); ring.visible = wall.visible = true;
  if (king) {
    const r = ringAt(); let mineIn = false, n = 0; for (const p of M.slots) { const q = p === me() ? (G.player.alive ? G.input.head.pos : null) : G.net.remote(p)?.hp > 0 ? G.net.remote(p).head : null; if (q && Math.hypot(q.x - r.x, q.z - r.z) < RING_R) { n++; if (p === me()) mineIn = true; } }
    const col = n > 1 ? 0xffffff : mineIn ? 0x50ff80 : n ? 0xff4a3a : 0xffc040, warn = r.left < 4 ? 0.5 + 0.5 * Math.sin(G.time * 14) : 1;
    ring.position.set(r.x, y + 0.05, r.z); ring.scale.set(RING_R, 1, RING_R); wall.position.set(r.x, y, r.z); wall.scale.set(RING_R, 1.5, RING_R); ring.material.color.setHex(col); wall.material.color.setHex(col); ring.material.opacity = 0.75 * warn; wall.material.opacity = 0.5 * warn;
    if (mineIn && n === 1 && M.ph === 'fight') { tickT -= dt; if (tickT <= 0) { tickT = 1; snd('coin', { vol: 0.25, pitch: 1.2 }); G.input.haptic(G.combat?.offHand || 'left', 0.25, 30); } }
    if (r.k !== M.rk) { if (M.rk != null) { snd('portal', { vol: 0.5 }); G.ui?.banner?.('The ring moves!', { ms: 1200, color: COL.gold }); } M.rk = r.k; }
  } else {
    const hot = F.shrink && M.ph === 'fight' && M.el > F.shrink - 3, col = hot ? 0xff4a20 : 0x7ab0ff;
    ring.position.set(C0.x, y + 0.05, C0.z); ring.scale.set(R, 1, R); wall.position.set(C0.x, y, C0.z); wall.scale.set(R, hot ? 2 : 0.6, R); ring.material.color.setHex(col); wall.material.color.setHex(col); ring.material.opacity = hot ? 0.8 : 0.35; wall.material.opacity = hot ? 0.45 + 0.15 * Math.sin(G.time * 9) : 0.18;
    if (hot && !M.hot) { M.hot = 1; G.ui?.banner?.('The ring closes', { ms: 1500, color: COL.red }); snd('thunder', { vol: 0.5 }); } if (M.ph === 'count') M.hot = 0;
  }
  const l = F === FMT.ffa && M.ph === 'fight' ? leader() : null, lh = l && l !== me() ? G.net.remote(l)?.head : null; crown.visible = !!lh; if (lh) { crown.position.set(lh.x, lh.y + 0.26 + 0.02 * Math.sin(G.time * 2), lh.z); crown.rotation.y += dt; }
}
function drawBoard() {
  if (!G.ui?.board) return; const f = (p) => (F.rounds ? M.wins[p] || 0 : Math.floor(M.pts[p] || 0)), lines = []; let big, bar;
  const list = (M.slots.length ? M.slots : people()).filter((p) => present(p) || M.ph === 'over').sort((a, b) => f(b) - f(a));
  if (M.ph === 'gather') { big = 'Waiting'; for (const p of list) lines.push({ text: nameOf(p), color: COL.green }); if (list.length < 2) lines.push('The others are on their way'); }
  else {
    if (M.ph === 'count') big = String(Math.max(1, Math.ceil(M.t))); else if (F.max === 2) { const o = list.find((p) => p !== me()); big = `${f(me())} : ${o ? f(o) : 0}`; } else if (F.time) { const s = Math.ceil(M.T); big = M.sudden ? 'Next point wins' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; } else big = 'Round ' + M.rd;
    const hp = (p) => { const r = p === me() ? G.player : G.net.remote(p); return M.out[p] || !(r?.hp > 0) ? 'down' : Math.max(5, Math.ceil(r.hp / (r.maxHp || 1) * 10) * 10) + '%'; };
    for (const p of list) lines.push({ text: `${p === me() ? 'You' : nameOf(p)}   ${F.max === 2 ? '' : f(p) + '   '}${F.touch ? '' : hp(p)}`, color: p === me() ? COL.green : M.out[p] ? COL.dim : '#f4ecdc' });
    if (F.goal) bar = Math.min(1, f(me()) / goal());
  }
  G.ui.board('versus', { title: F.name + (F.goal ? ` · to ${goal()}` : F.rounds ? ` · ${F.rounds} to win` : ''), big, lines, bar, color: COL.gold });
}
function finish(nobody) {
  const A = G.activities, d = A.data('versus', { played: 0, won: 0, by: {} }), won = M.win === me(), real = !nobody && (M.wo ? foughtT > 15 : !!M.win);
  if (nobody) { A.finish({ title: 'Nobody came', lines: ['The other fighters did not arrive.', 'The Rival Ladder is always open.'], again: false }); return; }
  if (real) { d.played++; if (won) { d.won++; d.by[opts.fmt] = (d.by[opts.fmt] || 0) + 1; } A.save(); G.emit('versusResult', { fmt: opts.fmt, won, players: M.slots.length }); }
  const f = (p) => (F.rounds ? M.wins[p] || 0 : Math.floor(M.pts[p] || 0)), rank = M.slots.slice().sort((a, b) => f(b) - f(a)), o = rank.find((p) => p !== me());
  A.finish({ win: M.win ? won : undefined, title: M.win ? (won ? 'Victory!' : 'Well fought') : 'The others left', scoreText: F.max === 2 ? `${f(me())} : ${o ? f(o) : 0}` : `${rank.indexOf(me()) + 1}. place`,
    lines: [F.max === 2 && o ? `against ${nameOf(o)}` : rank.slice(0, 3).map((p) => `${p === me() ? 'You' : nameOf(p)} ${f(p)}`).join('  ·  '), `Hits landed ${mine.hit}  ·  taken ${mine.got}`, `Victories so far: ${d.won} of ${d.played}`],
    marks: real ? (won ? 20 : 10) : 0, againText: 'Rematch', again: !M.wo });
}
function stop() { if (V.on) say({ op: 'bye' }); V.on = false; ring.visible = wall.visible = crown.visible = false; G.ui?.board?.('versus', null); if (G.player) G.player.noRegen = false; }

/* ===================================================== set-up */
export function rings(THREE, scene) {   // a line on the ground + a curtain of light that fades upward
  const rg = new THREE.RingGeometry(0.965, 1, 72); rg.rotateX(-Math.PI / 2);
  const m = (g, o) => { const x = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false, ...o })); x.visible = false; x.frustumCulled = false; x.renderOrder = 3; scene.add(x); return x; };
  const cg = new THREE.CylinderGeometry(1, 1, 1, 56, 1, true); cg.translate(0, 0.5, 0); const p = cg.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) c.fill(p.getY(i) > 0.5 ? 0 : 0.8, i * 3, i * 3 + 3); cg.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return { ring: m(rg), wall: m(cg, { vertexColors: true }) };
}
function makeCrown() {
  const mat = new T.MeshBasicMaterial({ color: 0xffc93c, toneMapped: false }), g = new T.CylinderGeometry(0.1, 0.085, 0.09, 10, 1, true), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0 && i % 2) p.setY(i, 0.0); mat.side = T.DoubleSide; const m = new T.Mesh(g, mat); m.visible = false; m.frustumCulled = false; G.scene.add(m); return m;
}
export function init(g) {
  G = g; T = g.THREE; V3 = T.Vector3; _v = new V3(); _w = new V3(); slot = new V3(); M = blank(); F = FMT.duel3; g.versus = V;
  ({ ring, wall } = rings(T, g.scene)); crown = makeCrown();
  const A = g.activities; if (!A) return V;
  const wOpt = { key: 'wpn', name: 'Weapon', values: [{ id: 'surprise', name: 'Surprise: new each round' }, ...TYPES.map((t) => ({ id: t, name: g.data.WEAPON_TYPES[t].name })), { id: 'own', name: 'Own gear' }] };
  const who = () => ({ key: 'who', name: 'Against', values: [{ id: 'all', name: 'Anyone here' }, ...(g.net?.party ? [{ id: 'party', name: 'My party' }] : []), ...others().slice(0, 8).map((p) => ({ id: p.pid, name: p.name }))] });
  const wins = (id) => () => { const b = A.data('versus', { played: 0, won: 0, by: {} }).by; let n = 0; for (const k in b) if (FMT[k]?.def === id) n += b[k]; return n ? `${n} won` : ''; };
  const reg = (id, name, icon, desc) => A.register({ id, group: 'versus', name, desc, icon, players: 'versus', deathSecs: 2, best: wins(id), respawn, update, stop,
    get options() { return [{ key: 'fmt', name: 'Rules', values: Object.entries(FMT).filter(([, f]) => f.def === id).map(([k, f]) => ({ id: k, name: f.name, desc: f.desc })) }, wOpt, who()]; },
    async start(o) { if (o?.go && o.room && FMT[o.fmt]) return begin(o); openLobby(id, o || {}); return false; } });
  reg('duel', 'Duel of Blades', 'swords', 'One against one with equal weapons, in an arena of your own. Best of 3, first to 5, or one touch.');
  reg('arena', 'The Open Ring', 'trophy', 'For 2 to 6 players: Free-for-all, King of the Ring, Last One Standing. Equal weapons for everyone.');
  g.on('net:act', onMsg);
  g.on('pvpHit', () => { if (V.on) mine.hit++; });
  g.on('playerDied', () => { if (V.on && M.ph === 'fight') report(lastBy && G.time - lastBy.t < 8 ? lastBy.p : null); });
  g.on('areaLeaving', () => { closeLobby(); asking = null; if (!g.activities.loadingArena) accepted = null; });
  g.on('activityStart', () => closeLobby());
  return V;
}
export function tick(dt) {   // lobby and open questions live outside a running match
  if (lobby) updateLobby(dt);
  if (asking && G.time > asking.until) { asking = null; G.ui?.closeChoose?.(); }
  if (accepted && G.time > accepted.until) { accepted = null; }
}
V.tick = tick;
