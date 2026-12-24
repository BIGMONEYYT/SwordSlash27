// SwordSlash 27 RPG — quests.js [play]: daily + weekly quests, deeds, the Codex, Ember Mark looks, and what the town shows of it (Challenge Board face, trophies,
// flowers and lost things to pick up). Words and numbers: questdata.js ; pages of the board: boardui.js ; looks: looks.js.
// game.quests: day() week() claim(q, by) reroll(i) ; npcReady(id) npcOpen(id) npcLine(id) (dialogue.js) ; deeds() hasDeed(id) ; stats ; codex() ; openBoard()
// Three new daily quests every (local) day. The last days are remembered, so turning the clock back and forth only shows the same quests again. Nothing is ever lost:
// a finished quest you forgot to hand in is paid when the new ones arrive.
import * as QD from './questdata.js';
import * as looks from './looks.js';
import { init as initBoard } from './boardui.js';
let G, T, A, D, Q, S, st = null, slip = null, dirty = true, evalT = 0, hubT = 0, dateT = 0, faceDirty = true, propsDirty = true, ready = false, quiet = false;
const PAY = 30, BONUS = 30, WEEK_PAY = 120;
const cur = { streak: 0, times: [], boss: new Map(), hitN: 0 };
const _v = [];

/* ================= saved data ================= */
const NUM = ['kills', 'parry', 'fin', 'crit', 'skill', 'streak', 'quick', 'boss', 'bossClean', 'bossFast', 'quests', 'weekly', 'gold', 'night', 'gather', 'upg', 'looks', 'lava', 'vandal', 'wick', 'ringside', 'view', 'stick', 'vault'];
const MAP = ['kt', 'kw', 'fw', 'talk', 'act', 'win', 'golds', 'seen', 'best', 'deeds', 'claimed'];
const obj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
function load() {
  Q = A.data('quests', { days: {}, weeks: {} }); Q.days = obj(Q.days); Q.weeks = obj(Q.weeks);
  S = A.data('stats', {}); const fresh = !Number.isFinite(S.kills);
  for (const k of NUM) if (!Number.isFinite(S[k])) S[k] = 0; for (const k of MAP) S[k] = obj(S[k]);
  if (fresh) S.kills = G.state?.kills | 0;
  cur.streak = 0; dirty = faceDirty = propsDirty = true;
}
const save = () => { dirty = true; A.save(); };

/* ================= dates ================= */
const pad = (n) => (n < 10 ? '0' : '') + n;
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => keyOf(new Date());
function monday() { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return keyOf(d); }
function hoursLeft() { const n = new Date(), e = new Date(n); e.setHours(24, 0, 0, 0); return Math.max(1, Math.round((e - n) / 36e5)); }

/* ================= choosing quests ================= */
const pick = (a) => a[(Math.random() * a.length) | 0];
const floorDone = (n) => (G.state?.bossesBeaten || []).some((b) => b === n || b === 'floor' + n || D.ENEMIES[b]?.floor === n);
function ctx() {
  const s = G.state || {}, level = s.level || 1, open = Math.min(D.FLOORS.length, s.unlockedFloor || 1);
  let floor = 1; for (let f = 1; f <= open; f++) if (D.FLOORS[f - 1].levelRange[0] <= level + 2) floor = f;
  const own = new Set(), inv = s.inventory || []; for (const i of inv) { const d = D.ITEMS[i.id]; if (d?.kind === 'weapon') own.add(d.type); }
  const beaten = D.FLOORS.filter((f) => floorDone(f.n)).map((f) => f.n);
  let crystals = 0; for (const k in s.crystals || {}) crystals += s.crystals[k] | 0;
  return { level, floor, open, beaten: beaten.length, top: beaten[beaten.length - 1] || 0, own: [...own], types: own.size, spare: Math.max(0, inv.length - 2), crystals, did: floorDone };
}
export const actKind = (id) => { const s = String(id || '').toLowerCase(); return /oath|remat/.test(s) ? 'oath' : /rival|ladder/.test(s) ? 'rival' : /night|wave/.test(s) ? 'night' : /trial/.test(s) ? 'trial' : s; };
const openAct = (d) => { try { return !d.unlock || d.unlock() === true; } catch (e) { return false; } };
const kindOf = (d) => (d.kind ? actKind(d.kind) : /trial/i.test(d.group + d.id + (d.sub || '')) ? 'trial' : actKind(d.id));
const canDo = (q) => !q.need || A.list().some((d) => d.group === (q.need.group || 'challenges') && openAct(d) && (!q.need.act || kindOf(d) === q.need.act));
function build(def, c) {   // a quest definition -> the small record that is saved
  const g = { ...def.goal }, p = {}, F = D.FLOORS[c.floor - 1];
  if (g.weapon === '@weapon') g.weapon = p.weapon = pick(c.own.length ? c.own : ['sword']);
  if (g.floor === '@floor') g.floor = c.floor;
  if (g.enemy === '@elite') { const f = c.level >= F.levelRange[0] + 5 || c.floor === 1 ? F : D.FLOORS[c.floor - 2]; g.enemy = f.enemies[f.enemies.length - 1]; }
  if (g.enemy === '@boss') g.enemy = D.FLOORS[c.top - 1].boss;
  if (g.n === '@gold') { const m = F.enemies.reduce((a, id) => a + D.ENEMIES[id].money, 0) / F.enemies.length; g.n = Math.max(40, Math.round(m * 9 / 10) * 10); }
  return { id: def.id, g, have: 0 };
}
const huntQ = (id) => ({ id: 'hunt:' + id, goal: { ev: 'kill', enemy: id, n: QD.HUNT_N[id] || 8 } });
const armQ = (t) => ({ id: 'arm:' + t, goal: { ev: 'kill', weapon: t, n: 10 } });
function options(cat, c, not) {
  let L;
  if (cat === 'fight') {
    L = Object.keys(QD.HUNTS).filter((id) => { const e = D.ENEMIES[id]; return e && e.floor <= c.open && e.level <= c.level + 3 && e.level >= Math.min(c.level, 44) - 16; }).map(huntQ);
    if (!L.length) L = [huntQ('mossling')];
    const arms = c.own.length ? c.own : ['sword']; for (const t of arms) L.push(armQ(t));
  } else L = QD.DAILY.filter((q) => q.cat === cat && (!q.when || q.when(c)) && canDo(q) && !(q.id === 'elite' && c.level < 6));
  const ok = L.filter((q) => !not.includes(q.id)); return ok.length ? ok : L;
}
const CATS = ['fight', 'skill', 'town'];
function recent() { const o = []; for (const k in Q.days) for (const q of Q.days[k].list || []) o.push(q.id); return o; }
function trim(o, n) { const k = Object.keys(o).sort((a, b) => (o[a].at || 0) - (o[b].at || 0)); while (k.length > n) delete o[k.shift()]; }
function valid(r) { return r && Array.isArray(r.list) && r.list.length === 3 && r.list.every((q) => q && view(q)); }
function roll() {   // new day / new week? (only in town, never in the middle of a fight)
  const t = today(), w = monday(); let fresh = false;
  if (Q.day !== t || !valid(Q.days[t])) {
    const old = Q.days[Q.day]; if (old && Q.day !== t) payForgotten(old.list, PAY);
    if (!valid(Q.days[t])) { const c = ctx(), not = recent(); Q.days[t] = { at: Date.now(), list: CATS.map((k) => { const q = build(pick(options(k, c, not)), c); not.push(q.id); return q; }) }; fresh = true; }
    Q.day = t; trim(Q.days, 5); save(); faceDirty = true;
  }
  if (Q.week !== w || !Q.weeks[w]?.q || !view(Q.weeks[w].q)) {
    const old = Q.weeks[Q.week]; if (old?.q && Q.week !== w) payForgotten([old.q], WEEK_PAY);
    if (!Q.weeks[w]?.q || !view(Q.weeks[w].q)) { const c = ctx(), last = old?.q?.id, L = QD.WEEKLY.filter((q) => (!q.when || q.when(c)) && canDo(q) && q.id !== last); Q.weeks[w] = { at: Date.now(), q: build(pick(L), c) }; }
    Q.week = w; trim(Q.weeks, 3); save(); faceDirty = true;
  }
  return fresh;
}
function payForgotten(list, pay) { let n = 0; for (const q of list || []) if (q.done && !q.paid) { q.paid = 1; n += pay; S.quests += pay === PAY ? 1 : 0; S.weekly += pay === WEEK_PAY ? 1 : 0; } if (n) { A.addMarks(n, 'quests'); say({ icon: 'ember', title: `+${n} Ember Marks`, sub: 'For the quest you finished last time', color: '#ffb070' }); } }
const list = () => Q.days[Q.day]?.list || [], week = () => Q.weeks[Q.week]?.q || null;

/** everything the board needs to show a quest */
const defById = new Map([...QD.DAILY, ...QD.WEEKLY].map((q) => [q.id, q]));
const persona = (id) => D.NPC_DIALOGUE?.[id]?.name || '';
function fill(s, o) { return s.replace(/\{(\w+)\}/g, (m, k) => o[k] ?? m).replace(/\ba \u0001/g, 'an ').replace(/\u0001/g, ''); }
const plural = (n) => (/wolf$/i.test(n) ? n.replace(/f$/, 'ves') : /man$/.test(n) ? n : /(s|x|sh|ch)$/.test(n) ? n + 'es' : n + 's');
function view(q) {
  if (!q?.g || !(q.g.n > 0)) return null; const g = q.g, E = D.ENEMIES[g.enemy], [k, x] = String(q.id).split(':'); let d;
  if (k === 'hunt') { const h = QD.HUNTS[x]; if (!h || !E) return null; d = { who: h[0], name: h[1], text: h[2], line: `Defeat {n} ${plural(E.name)} ({floor})`, icon: 'skull' }; }
  else if (k === 'arm') { const h = QD.ARMS[x]; if (!h) return null; d = { who: h[0], name: h[1], text: h[2], line: `Defeat {n} creatures with a${/^[aeiou]/.test(x) ? 'n' : ''} ${x}`, icon: x }; }
  else d = defById.get(q.id); if (!d) return null;
  const fl = E?.floor || g.floor || 1, o = { n: g.n, floor: D.FLOORS[fl - 1]?.name || '', weapon: g.weapon || '', enemy: E?.name || '', elite: E?.name || '', boss: E ? E.name.split(',')[0] : '', herb: QD.HERBS[g.floor || 1], name: G.state?.name || '' };
  if (/^[aeiou]/.test(o.weapon)) o.weapon = '\u0001' + o.weapon;   // 'a axe' -> 'an axe'
  return { q, id: q.id, who: d.who, whoName: persona(d.who), name: d.name, icon: d.icon || 'scroll', text: fill(d.text, o), line: fill(d.line, o), have: Math.min(g.n, Math.floor(q.have || 0)), n: g.n, done: !!q.done, paid: !!q.paid };
}

/* ================= counting ================= */
function matches(g, ev, d) {
  if (g.ev !== ev) return false;
  if (g.enemy && g.enemy !== d.enemy) return false; if (g.weapon && g.weapon !== d.weapon) return false; if (g.floor && g.floor !== d.floor) return false;
  if (g.to && g.to !== d.to) return false; if (g.healthy && !d.healthy) return false; if (g.act && g.act !== d.act) return false; if (g.medal && !d.medal) return false; return true;
}
function bump(q, ev, d, n) {
  if (!q || q.done || !matches(q.g, ev, d)) return; const g = q.g, was = q.have || 0;
  q.have = g.mode === 'max' ? Math.max(was, n) : was + n; if (q.have === was) return; save(); faceDirty = true;
  const v = view(q); if (!v) return;
  if (q.have >= g.n) { q.done = 1; G.audio?.play?.('levelup', { vol: 0.45, pitch: 1.25 }); G.input.haptic('left', 0.5, 80); G.input.haptic('right', 0.5, 80); say({ icon: 'check', title: v.name, sub: `Done! ${v.whoName} or the Challenge Board will thank you`, color: '#5fdc7a' }); G.emit('questDone', { id: q.id }); }
  else if (g.n >= 6 && was < g.n / 2 && q.have >= g.n / 2) say({ icon: v.icon, title: v.name, sub: `${v.have} of ${v.n}`, color: '#f0c060', small: true });
}
const NONE = {};
function count(ev, d = NONE, n = 1) { if (!Q) return; for (const q of list()) bump(q, ev, d, n); bump(week(), ev, d, n); dirty = true; }
/** kinds of things done today / this week (different people, different weapons): kept with the quest itself */
function distinct(ev, what) { for (const q of [...list(), week()]) if (q && !q.done && q.g.ev === ev) { q.set = Array.isArray(q.set) ? q.set : []; if (!q.set.includes(what)) { q.set.push(what); bump(q, ev, NONE, q.set.length); } } }
const free = () => { const g = A.active?.def?.group; return g !== 'sandbox' && g !== 'versus'; };   // the training yard counts for nothing
const wtype = () => G.combat?.def?.type || '';

function listen() {
  const on = (e, f) => G.on(e, (d) => { try { f(d || NONE); } catch (err) { console.warn('[quests] ' + e, err); } });
  on('enemyKilled', (e) => {
    if (e.netSkip || !free() || !D.ENEMIES[e.typeId]) return; if (e.noReward && A.active?.def?.group !== 'challenges') return;
    const id = e.typeId, w = wtype(), P = G.player, mine = !e.shared; S.kills++; S.kt[id] = (S.kt[id] || 0) + 1; if (mine && w) S.kw[w] = (S.kw[w] || 0) + 1;
    if (mine) { cur.streak++; S.streak = Math.max(S.streak, cur.streak); const t = G.time; cur.times.push(t); if (cur.times.length > 3) cur.times.shift(); if (cur.times.length === 3 && t - cur.times[0] <= 12) { cur.times.length = 0; S.quick++; count('quick'); } }
    count('kill', { enemy: id, weapon: mine ? w : '', floor: D.ENEMIES[id].floor, healthy: P && P.hp > P.maxHp * 0.8 }); if (mine) { count('streak', NONE, cur.streak); if (w) distinct('killTypes', w); }
    if (e.money > 0) count('gold', NONE, e.money);
    if (D.ENEMIES[id].boss) {
      S.boss++; count('boss', { enemy: id }); const b = cur.boss.get(e.id) || cur.boss.get(id); propsDirty = true;
      if (b && mine) { const secs = G.time - b.t; if (secs > 3) { if (!S.best[id] || secs < S.best[id]) S.best[id] = Math.round(secs * 10) / 10; if (secs <= 45) S.bossFast++; if (cur.hitN === b.hits) S.bossClean++; } }
      const it = G.combat?.def; if (mine && it && D.STARTER_WEAPONS?.includes(it.id) && !G.player?.loan?.weapon) S.stick++; cur.boss.clear();
    }
    save();
  });
  on('bossEngaged', (e) => { const b = { t: G.time, hits: cur.hitN }; cur.boss.set(e.id, b); });
  on('finisher', (e) => { if (e.kind !== 'enemy' || !free()) return; const w = wtype(); S.fin++; if (w) S.fw[w] = (S.fw[w] || 0) + 1; count('finish', { weapon: w }); if (w) distinct('finishTypes', w); save(); });
  on('enemyParried', () => { if (!free()) return; S.parry++; count('parry'); save(); });
  on('meleeHit', (e) => { if (!free()) return; if (e.crit) { S.crit++; count('crit'); } if (e.factor >= 0.8) count('heavy'); });
  on('skillUsed', () => { if (!free()) return; S.skill++; count('skill'); });
  on('playerHit', (e) => { if (!(e.damage > 0)) return; cur.streak = 0; cur.hitN++; if (e.source === 'lava') { S.lava++; dirty = true; } });
  on('playerVault', () => { S.vault++; count('vault'); });
  on('npcTalk', (e) => { S.talk[e.id] = (S.talk[e.id] || 0) + 1; count('talk', { to: e.id }); distinct('talkTo', e.id); save(); });
  on('townHit', () => { S.vandal++; dirty = true; });
  on('itemsChanged', seeItems); on('looks', (e) => { if (e.bought) S.looks++; save(); });
  on('activityEnd', (e) => {
    const r = e.result, d = e.def; if (!r || !d || d.group === 'sandbox') return; const k = kindOf(d), id = e.id + (k === 'trial' && r.bestKey ? ':' + r.bestKey : ''), won = r.win === true;
    S.act[e.id] = (S.act[e.id] || 0) + 1; if (won) { S.win[k] = (S.win[k] || 0) + 1; if (d.group === 'versus') S.win.versus = (S.win.versus || 0) + 1; }
    if (r.medal === 'gold') { S.gold++; S.golds[id] = (S.golds[id] || 0) + 1; }
    if (k === 'night') { let wave = +r.wave || 0; for (const l of r.lines || []) { const m = /wave\s+(\d+)/i.exec(typeof l === 'string' ? l : l?.text || ''); if (m) wave = Math.max(wave, +m[1]); } if (r.medal === 'gold' || wave >= 15) S.night++; }
    if (r.score !== 0) count('activity', {   /* standing still until it ends is not a finished challenge */ act: k, medal: !!r.medal, group: d.group }); propsDirty = true; save();
  });
  on('characterReset', () => { load(); roll(); dressTown(); });
  on('areaLeaving', () => { clearPicks(); }); on('areaChanged', (e) => { cur.boss.clear(); if (e.area === 'hub') { if (ready) roll(); propsDirty = faceDirty = true; dressTown(); } placePicks(); });
  on('activityRegistered', () => { faceDirty = true; });
  on('booted', () => { ready = true; roll(); quiet = true; seeItems(); checkDeeds(); quiet = false; });
  // the forge has no events of its own
  const E = G.economy; if (E) for (const k of ['salvage', 'upgrade']) { const f = E[k]; if (typeof f === 'function') try { E[k] = (...a) => { const r = f(...a); if (r?.ok) { if (k === 'upgrade') S.upg++; count(k); save(); } return r; }; } catch (e) { /* read-only: those quests just don't count */ } }
}
function seeItems() { if (G.player?.loan) return; for (const i of G.state?.inventory || []) if (D.ITEMS[i.id]?.kind === 'weapon' && !S.seen[i.id]) { S.seen[i.id] = 1; dirty = true; A.save(); } }

/* ================= handing in ================= */
function claim(q, by) {
  if (!q || !q.done || q.paid) return 0; const wk = q === week(), daily = list().includes(q); if (!wk && !daily) return 0;
  q.paid = 1; let n = wk ? WEEK_PAY : PAY; if (wk) S.weekly++; else { S.quests++; count('quest'); }
  if (daily && list().every((x) => x.paid) && !Q.days[Q.day].bonus) { Q.days[Q.day].bonus = 1; n += BONUS; }
  A.addMarks(n, 'quests'); G.audio?.play?.('coin'); G.audio?.play?.('upgrade', { vol: 0.6 }); G.input.haptic('left', 0.6, 70); G.input.haptic('right', 0.6, 70);
  save(); A.flush?.(); faceDirty = true; G.emit('questClaimed', { id: q.id, marks: n, by }); return n;
}
function reroll(i) {
  const d = Q.days[Q.day], q = d?.list[i]; if (!q || q.done || d.re) return false; const c = ctx(), not = recent(), nq = build(pick(options(CATS[i], c, not)), c);
  d.list[i] = nq; d.re = 1; save(); faceDirty = true; placePicks(); G.audio?.play?.('equip'); return true;
}
const all = () => { const w = week(), L = list(); return w ? [...L, w] : L; };
const lastLine = {};
function thanks(id) { const L = QD.THANKS[id] || QD.THANKS.beginnerShop; let i = (Math.random() * L.length) | 0; if (L.length > 1 && i === lastLine[id]) i = (i + 1) % L.length; lastLine[id] = i; return L[i]; }

/* ================= deeds ================= */
const dc = { level: 1, did: floorDone };
function checkDeeds() {
  dirty = false; dc.level = G.state?.level || 1; let got = null, n = 0, marks = 0;
  for (const d of QD.DEEDS) if (!S.deeds[d.id] && d.v(S, dc) >= d.n) { S.deeds[d.id] = Date.now(); got = d; n++; marks += QD.DEED_MARKS[d.tier]; }
  if (!got) return; A.addMarks(marks, 'deeds'); S.fresh = (S.fresh || 0) + n; propsDirty = faceDirty = true; A.save(); G.emit('deed', { id: got.id, n });
  if (quiet) { say({ icon: 'trophy', title: n > 1 ? `${n} deeds are already yours` : got.name, sub: `+${marks} Ember Marks. See the Challenge Board in town`, color: '#ffc93c' }); return; }
  say({ icon: got.icon, title: n > 1 ? `${got.name} and ${n - 1} more` : got.name, sub: `${got.secret ? 'Secret deed' : 'Deed done'}! +${marks} Ember Marks${got.title ? ` · title "${got.title}"` : ''}`, color: '#ffc93c', deed: true });
}
const deedCount = () => Object.keys(S.deeds).length;

/* ================= slips: a small card that stands in front of you for a moment (never during a fight in an arena, never following) ================= */
const queue = []; let slipT = 0, gap = 2;
function say(o) { queue.push(o); if (queue.length > 5) queue.shift(); }
function drawSlip(P) {
  if (!st) return; const K = G.ui.kit, c = P.ctx; P.rect(4, 4, P.W - 8, P.H - 8, 40, 'rgba(18,15,24,0.93)', st.color, 5);
  const g = c.createRadialGradient(110, P.H / 2, 5, 110, P.H / 2, 110); g.addColorStop(0, 'rgba(255,255,255,0.18)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(10, 10, 220, P.H - 20);
  K.drawIcon(c, st.icon, 110, P.H / 2, 112, st.color); P.text(st.title, 200, P.H * 0.36, { size: 54, serif: true, weight: 800, color: st.color, maxW: P.W - 240 }); P.text(st.sub, 200, P.H * 0.7, { size: 32, maxW: P.W - 240 });
}
function updateSlip(dt) {
  if (st) { slipT += dt; const a = Math.min(1, slipT / 0.2), z = Math.min(1, Math.max(0, (st.small ? 2.4 : 3.8) - slipT) / 0.4); slip.mat.opacity = Math.min(a, z); slip.mesh.position.y = st.y + (1 - a) * -0.12; if (z <= 0 && slipT > 1) { st = null; slip.show(false); gap = 0.8; } return; }
  gap -= dt; if (gap > 0 || !queue.length || G.loading || G.player?.alive === false || (A.active && A.inArena) || G.combat?.finisherActive || G.ui?.isOpen?.() || G.dialogue?.isOpen?.()) return;
  st = queue.shift(); slipT = 0; const K = G.ui.kit; K.placeInFront(slip.mesh, 1.9, -0.42, -0.2); st.y = slip.mesh.position.y; slip.mat.opacity = 0; slip.show(true); slip.dirty = true; if (st.deed) { G.audio?.play?.('victory', { vol: 0.4 }); }
}

/* ================= things to pick up: flowers on the floors, lost things in town (one instanced mesh) ================= */
let picks = [], im = null, geos = null;
const TOWN = [[-13.4, 2.0], [-8.2, 13.2], [8.4, 13.4], [13.6, 1.4], [8.8, -8.6], [-13.4, -2.6], [-17.6, 2.4], [17.2, 0.4], [2.4, 15.6], [-3.0, 15.4], [-5.2, 8.6], [-1.8, -2.6], [17.0, -3.4]];
function part(g, col, m) { if (m) g.applyMatrix4(m); const n = g.toNonIndexed(), c = new T.Color(col), N = n.attributes.position.count, a = new Float32Array(N * 3), P = n.attributes.normal; for (let i = 0; i < N; i++) { const k = 0.72 + 0.28 * Math.max(0, P.getY(i) * 0.7 + 0.3); a[i * 3] = c.r * k; a[i * 3 + 1] = c.g * k; a[i * 3 + 2] = c.b * k; } n.setAttribute('color', new T.BufferAttribute(a, 3)); return n; }
function join(list) { let N = 0; for (const g of list) N += g.attributes.position.count; const p = new Float32Array(N * 3), n = new Float32Array(N * 3), c = new Float32Array(N * 3); let o = 0; for (const g of list) { p.set(g.attributes.position.array, o); n.set(g.attributes.normal.array, o); c.set(g.attributes.color.array, o); o += g.attributes.position.count * 3; g.dispose(); } const r = new T.BufferGeometry(); r.setAttribute('position', new T.BufferAttribute(p, 3)); r.setAttribute('normal', new T.BufferAttribute(n, 3)); r.setAttribute('color', new T.BufferAttribute(c, 3)); return r; }
const M4 = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1, sy = s, sz = s) => new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(s, sy, sz));
function flowerGeo(col) {
  const L = [part(new T.CylinderGeometry(0.008, 0.014, 0.34, 6), 0x3f7a34, M4(0, 0.17, 0, 0, 0, 0.06))];
  for (const s of [0, 2.2, 4.1]) L.push(part(new T.SphereGeometry(1, 8, 5), 0x4f9440, M4(Math.cos(s) * 0.075, 0.05, Math.sin(s) * 0.075, 0, -s, 0.55, 0.09, 0.012, 0.03)));
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; L.push(part(new T.SphereGeometry(1, 9, 6), col, M4(Math.cos(a) * 0.062 - 0.01, 0.36, Math.sin(a) * 0.062, 0, -a, 0.42, 0.058, 0.014, 0.034))); }
  L.push(part(new T.SphereGeometry(0.03, 10, 7), 0xfff6c8, M4(-0.01, 0.366, 0))); return join(L);
}
function makeGeos() {
  geos = {}; for (const f in QD.HERB_COL) geos[f] = flowerGeo(QD.HERB_COL[f]);
  geos.pages = join([part(new T.BoxGeometry(0.21, 0.004, 0.29), 0xf4e8c8, M4(0, 0.03, 0, 0.1, 0.2, 0.05)), part(new T.BoxGeometry(0.21, 0.004, 0.29), 0xe8d8b0, M4(0.05, 0.015, 0.04, 0, 0.7, 0)), ...[0, 1, 2, 3].map((i) => part(new T.BoxGeometry(0.14, 0.002, 0.012), 0x6a5a40, M4(0, 0.036, 0, 0.1, 0.2, 0.05).multiply(M4(0, 0, -0.09 + i * 0.05))))]);
  geos.letters = join([part(new T.BoxGeometry(0.24, 0.018, 0.16), 0xf0e0b8, M4(0, 0.05, 0, 0.12, 0.4, 0.2)), part(new T.CylinderGeometry(0.028, 0.03, 0.012, 14), 0xb02a24, M4(0, 0.05, 0, 0.12, 0.4, 0.2).multiply(M4(0, 0.014, 0))), part(new T.BoxGeometry(0.2, 0.004, 0.008), 0x9a8a60, M4(0, 0.05, 0, 0.12, 0.4, 0.2).multiply(M4(0, 0.01, -0.02, 0, 0.45, 0, 0.6, 1, 1))), part(new T.BoxGeometry(0.2, 0.004, 0.008), 0x9a8a60, M4(0, 0.05, 0, 0.12, 0.4, 0.2).multiply(M4(0, 0.01, -0.02, 0, -0.45, 0, 0.6, 1, 1)))]);
  geos.buns = join([part(new T.SphereGeometry(1, 18, 12), 0xd08a3a, M4(0, 0.055, 0, 0, 0, 0, 0.095, 0.062, 0.095)), part(new T.SphereGeometry(1, 16, 8, 0, 7, 0, 1.2), 0xf0b860, M4(0, 0.062, 0, 0, 0, 0, 0.088, 0.062, 0.088)), ...[0, 1, 2, 3, 4, 5].map((i) => part(new T.SphereGeometry(0.008, 6, 4), 0xfff0d0, M4(Math.cos(i * 1.9) * 0.045, 0.114 - (i % 2) * 0.006, Math.sin(i * 1.9) * 0.045)))]);
  im = new T.InstancedMesh(geos[1], new T.MeshBasicMaterial({ vertexColors: true }), 10); im.name = 'questPicks'; im.frustumCulled = false; im.visible = false; im.userData._gfxProxy = true; im.count = 10; for (let i = 0; i < 10; i++) im.setMatrixAt(i, M4(0, -50, 0, 0, 0, 0, 0.001)); G.scene.add(im);
}
const ground = (x, z) => { const y = G.world?.groundAt?.(x, z) ?? G.world?.heightAt?.(x, z) ?? 0; return Number.isFinite(y) ? y : 0; };
function blocked(x, z, r) { const p = _v[0].set(x, ground(x, z), z); G.world?.collide?.(p, r); return Math.hypot(p.x - x, p.z - z) > 0.03; }
function clearPicks() { const L = G.world?.npcs; if (L) for (const p of picks) { const i = L.indexOf(p.n); if (i >= 0) L.splice(i, 1); } picks = []; if (im) im.visible = false; }
function addPick(kind, x, z, i) {
  const y = ground(x, z), p = { kind, x, y, z, r: Math.random() * 6, i, gone: false, t: 0 };
  p.n = { id: 'pick' + i, role: 'pick', name: kind, pos: new T.Vector3(x, y, z), obj: null, interactPos: null, model: null, interact() { take(p); } };
  G.world.npcs.push(p.n); picks.push(p); im.setMatrixAt(i, M4(x, y - 0.01, z, 0, p.r, 0, kind === 'flower' ? 1.35 : 1.25)); return p;
}
function placePicks() {
  clearPicks(); if (!Q || !G.world?.npcs || G.activities?.loadingArena) return; const area = G.world.area;
  for (let i = 0; i < 10; i++) im.setMatrixAt(i, M4(0, -50, 0, 0, 0, 0, 0.001));
  if (area === 'hub') {
    const q = list().find((x) => x.g.ev === 'find' && !x.done); if (!q || !geos[q.id]) return;
    q.at = Array.isArray(q.at) && q.at.length === 3 ? q.at : [...TOWN.keys()].sort(() => Math.random() - 0.5).slice(0, 3); q.got = Array.isArray(q.got) ? q.got : [];
    im.geometry = geos[q.id]; q.at.forEach((k, i) => { if (q.got.includes(k) || !TOWN[k]) return; const [x, z] = TOWN[k], v = _v[1].set(x, 0, z); G.world.collide?.(v, 0.35); const p = addPick('find', v.x, v.z, i); p.k = k; p.q = q; });
  } else if (/^floor\d/.test(area || '')) {
    const f = +area.slice(5), want = all().some((q) => q.g.ev === 'gather' && !q.done && (!q.g.floor || q.g.floor === f)); im.geometry = geos[f] || geos[1];
    const Z = G.world.enemySpawns || [], sp = G.world.spawn?.(area)?.pos; let i = 0;
    if (sp) for (let k = 0; k < 30 && i < 2; k++) tryFlower(sp.x + (Math.random() - 0.5) * 26, sp.z - 5 - Math.random() * 16, i) && i++;   // the first ones close to the arrival
    for (let k = 0; k < 160 && i < (want ? 10 : 6) && Z.length; k++) { const z = Z[(k * 5 + i) % Z.length].pos, a = Math.random() * 6.28, r = 3 + Math.random() * 9; if (tryFlower(z.x + Math.cos(a) * r, z.z + Math.sin(a) * r, i)) i++; }
  }
  im.instanceMatrix.needsUpdate = true; im.visible = picks.length > 0;
}
function tryFlower(x, z, i) {
  const w = G.world; if (blocked(x, z, 0.6) || w.lavaAt?.(x, z, 0.8)) return false; const h = w.heightAt(x, z), s = Math.hypot(w.heightAt(x + 0.5, z) - h, w.heightAt(x, z + 0.5) - h) / 0.5; if (!(s < 0.5)) return false;
  const sf = w.surfaceAt?.(x, z); if (sf === 'water' || sf === 'lava' || Math.abs(ground(x, z) - h) > 0.1) return false;
  const a = w.bossArena; if (a && Math.hypot(x - a.pos.x, z - a.pos.z) < a.radius + 3) return false; for (const p of picks) if (Math.hypot(p.x - x, p.z - z) < 5) return false; addPick('flower', x, z, i); return true;
}
function take(p) {
  if (p.gone) return; p.gone = true; const L = G.world.npcs, i = L.indexOf(p.n); if (i >= 0) L.splice(i, 1);
  im.setMatrixAt(p.i, M4(0, -50, 0, 0, 0, 0, 0.001)); im.instanceMatrix.needsUpdate = true; const v = _v[1].set(p.x, p.y + 0.4, p.z); const hand = (G.state?.settings?.dominant || 'right') === 'left' ? 'right' : 'left';
  G.audio?.play?.('loot', { pos: v }); G.input.haptic(hand, 0.7, 60);
  if (p.kind === 'flower') { const f = +String(G.area).slice(5) || 1; G.combat?.motes?.(v, 10, QD.HERB_COL[f]); S.gather++; count('gather', { floor: f }); p.t = 150; }   // a new one grows after a while
  else { G.combat?.motes?.(v, 10, 0xffe0a0); p.q.got.push(p.k); count('find'); }
  save();
}
function regrow(dt) { for (const p of picks) if (p.gone && p.kind === 'flower' && (p.t -= dt) <= 0 && Math.hypot(G.input.head.pos.x - p.x, G.input.head.pos.z - p.z) > 12) { p.gone = false; G.world.npcs.push(p.n); im.setMatrixAt(p.i, M4(p.x, p.y - 0.01, p.z, 0, p.r, 0, 1.35)); im.instanceMatrix.needsUpdate = true; } }

/* ================= the town: board face + trophies ================= */
let trophies = null, trophySig = '';
const has = {
  gnarlroot: () => floorDone(1), vharka: () => floorDone(2), isveld: () => floorDone(3), oldsallow: () => floorDone(4), caeric: () => floorDone(5),
  night: () => S.night > 0, oath: () => S.win.oath > 0, rival: () => (S.win.rival || 0) >= 5, trials: () => Object.keys(S.golds).filter((k) => /trial/i.test(k) || kindOf(A.get(k.split(':')[0]) || { id: k, group: '' }) === 'trial').length >= 3, versus: () => S.win.versus > 0,
  deeds10: () => deedCount() >= 10, deeds20: () => deedCount() >= 20, deeds30: () => deedCount() >= 30, codex: () => Object.keys(S.kt).length >= 21, quests: () => S.quests >= 30,
};
function trophyParts(id) {   // each about 0.4 m high, standing on y = 0
  const cyl = (a, b, h, n = 18) => new T.CylinderGeometry(a, b, h, n), sph = (r, a = 16, b = 12) => new T.SphereGeometry(r, a, b), box = (a, b, c) => new T.BoxGeometry(a, b, c), cone = (r, h, n = 10) => new T.ConeGeometry(r, h, n), tor = (r, t, n = 24, arc = 6.2832) => new T.TorusGeometry(r, t, 8, n, arc), P = part, W = 0x6a4426;
  const base = [P(cyl(0.12, 0.13, 0.05), W, M4(0, 0.025, 0)), P(cyl(0.1, 0.11, 0.02), 0xd8a848, M4(0, 0.06, 0))];
  const cup = (col) => [...base, P(cyl(0.02, 0.045, 0.1, 14), col, M4(0, 0.12, 0)), P(sph(0.028), col, M4(0, 0.17, 0)), P(new T.LatheGeometry([[0.02, 0], [0.075, 0.03], [0.1, 0.09], [0.105, 0.18], [0.115, 0.19], [0.1, 0.19], [0.09, 0.1], [0, 0.05]].map((v) => new T.Vector2(...v)), 24), col, M4(0, 0.18, 0)), ...[-1, 1].map((s) => P(tor(0.05, 0.011, 16), col, M4(s * 0.115, 0.29, 0)))];
  switch (id) {
    case 'gnarlroot': return [...base, P(cyl(0.07, 0.1, 0.17, 9), 0x5a4028, M4(0, 0.15, 0)), ...[0, 1, 2, 3, 4].map((i) => P(cone(0.03, 0.17, 7), 0x6a4c30, M4(Math.cos(i * 1.26) * 0.075, 0.12, Math.sin(i * 1.26) * 0.075, Math.sin(i * 1.26) * 0.8, 0, -Math.cos(i * 1.26) * 0.8 + 3.14))), P(sph(0.055), 0x9aff5a, M4(0, 0.26, 0)), ...[0, 1, 2].map((i) => P(cone(0.018, 0.16, 6), 0x7a5a38, M4(Math.cos(i * 2.1) * 0.06, 0.29, Math.sin(i * 2.1) * 0.06, -Math.sin(i * 2.1) * 0.35, 0, Math.cos(i * 2.1) * 0.35)))];
    case 'vharka': return [...base, P(cyl(0.09, 0.06, 0.06, 12), 0x2a2224, M4(0, 0.1, 0)), P(cone(0.075, 0.28, 12), 0xff5a18, M4(0, 0.26, 0)), P(sph(0.074), 0xff5a18, M4(0, 0.14, 0)), P(cone(0.04, 0.17, 10), 0xff8a28, M4(0.05, 0.2, 0.02, 0, 0, -0.3)), P(cone(0.035, 0.15, 10), 0xffa030, M4(-0.05, 0.19, 0.02, 0, 0, 0.3)), P(sph(0.045), 0xffe070, M4(0, 0.15, 0.045))];
    case 'isveld': return [...base, P(sph(0.09, 18, 10), 0x4a2a5a, M4(0, 0.1, 0, 0, 0, 0, 1, 0.45, 1)), P(new T.CylinderGeometry(0.085, 0.08, 0.05, 24, 1, true), 0xd8ecff, M4(0, 0.17, 0)), P(tor(0.083, 0.009), 0xffffff, M4(0, 0.148, 0, 1.571)), ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => P(cone(0.02, i % 2 ? 0.09 : 0.15, 5), i % 2 ? 0x9fd4ff : 0xe8f6ff, M4(Math.cos(i * 0.785) * 0.083, 0.195 + (i % 2 ? 0.04 : 0.07), Math.sin(i * 0.785) * 0.083)))];
    case 'oldsallow': return [...base, ...[-1, 1].map((s) => P(box(0.022, 0.32, 0.03), 0x5a4a34, M4(s * 0.11, 0.22, 0))), P(box(0.27, 0.028, 0.036), 0x5a4a34, M4(0, 0.385, 0)), P(new T.LatheGeometry([[0, 0.17], [0.03, 0.165], [0.05, 0.12], [0.056, 0.05], [0.085, 0], [0.075, 0]].map((v) => new T.Vector2(...v)), 22), 0x5a9a84, M4(0, 0.19, 0)), P(sph(0.018), 0xc8a050, M4(0, 0.185, 0))];
    case 'caeric': return [...base, P(cyl(0.05, 0.08, 0.05, 6), 0x3a4256, M4(0, 0.09, 0)), P(box(0.05, 0.15, 0.03), 0xbcd8ff, M4(0.03, 0.34, 0, 0, 0, -0.45)), P(box(0.12, 0.034, 0.03), 0xe8f4ff, M4(0.005, 0.27, 0, 0, 0, -0.25)), P(box(0.045, 0.13, 0.03), 0xbcd8ff, M4(-0.005, 0.21, 0, 0, 0, -0.45)), P(cone(0.026, 0.08, 4), 0xe8f4ff, M4(-0.038, 0.135, 0, 0, 0, 2.7))];
    case 'night': return [...base, P(cyl(0.065, 0.07, 0.02), 0x2a2a36, M4(0, 0.08, 0)), P(cyl(0.048, 0.048, 0.13), 0xffd880, M4(0, 0.155, 0)), ...[0, 1, 2, 3].map((i) => P(box(0.012, 0.15, 0.012), 0x2a2a36, M4(Math.cos(i * 1.571 + 0.78) * 0.058, 0.155, Math.sin(i * 1.571 + 0.78) * 0.058))), P(cone(0.08, 0.07, 8), 0x2a2a36, M4(0, 0.265, 0)), P(tor(0.03, 0.006), 0xd8a848, M4(0, 0.325, 0))];
    case 'oath': return [...base, P(cyl(0.105, 0.105, 0.03, 5), 0xc8a050, M4(0, 0.2, 0, 1.571, 0.314, 0)), P(cyl(0.075, 0.075, 0.036, 24), 0x8a2a24, M4(0, 0.2, 0, 1.571)), ...[0, 1, 2, 3, 4].map((i) => P(sph(0.014, 10, 8), 0xffe0a0, M4(Math.sin(i * 1.2566) * 0.05, 0.2 + Math.cos(i * 1.2566) * 0.05, 0.022)))];
    case 'rival': return [...base, ...[-1, 1].flatMap((s) => { const m = M4(0, 0.22, s * 0.012, 0, 0, s * 0.62); return [P(box(0.024, 0.28, 0.008), 0xd8e0ea, m.clone().multiply(M4(0, 0.05, 0))), P(box(0.09, 0.014, 0.018), 0xd8a848, m.clone().multiply(M4(0, -0.09, 0))), P(box(0.016, 0.07, 0.014), 0x4a2a20, m.clone().multiply(M4(0, -0.13, 0)))]; })];
    case 'trials': return [...base, P(box(0.03, 0.15, 0.01), 0xb03a3a, M4(-0.028, 0.3, 0, 0, 0, 0.35)), P(box(0.03, 0.15, 0.01), 0xd85a4a, M4(0.028, 0.3, 0.004, 0, 0, -0.35)), P(cyl(0.078, 0.078, 0.02, 28), 0xffc93c, M4(0, 0.17, 0, 1.571)), P(tor(0.06, 0.006), 0xffe8a0, M4(0, 0.17, 0.01)), P(sph(0.026), 0xfff0b8, M4(0, 0.17, 0.008))];
    case 'versus': return cup(0x5fb0ff); case 'deeds10': return cup(0xc87a42); case 'deeds20': return cup(0xc8d2dc); case 'deeds30': return cup(0xffc030);
    case 'codex': return [...base, ...[-1, 1].map((s) => P(box(0.14, 0.012, 0.19), 0x6a2c26, M4(s * 0.068, 0.13, 0, 0.5, 0, s * 0.16))), ...[-1, 1].map((s) => P(box(0.128, 0.022, 0.172), 0xf4e8c8, M4(s * 0.066, 0.146, 0.005, 0.5, 0, s * 0.16))), P(box(0.05, 0.08, 0.05), W, M4(0, 0.09, 0))];
    case 'quests': return [...base, P(sph(1, 20, 14), 0xc87a30, M4(0, 0.14, 0, 0, 0, 0, 0.11, 0.075, 0.11)), P(new T.SphereGeometry(1, 20, 8, 0, 7, 0, 1.15), 0xf4b850, M4(0, 0.148, 0, 0, 0, 0, 0.102, 0.075, 0.102)), ...[0, 1, 2, 3, 4, 5, 6].map((i) => P(sph(0.009, 6, 4), 0xfff4d8, M4(Math.cos(i * 1.9) * 0.05, 0.216 - (i % 3) * 0.004, Math.sin(i * 1.9) * 0.05)))];
    default: return base;
  }
}
const trophyList = () => QD.TROPHIES.map((t) => { let on = false; try { on = !!has[t.id](); } catch (e) { /* counts as not yet */ } return { ...t, on }; });
let trophyMat = null;
function dressTown() {
  const W = G.world?.trophies; if (G.world?.area !== 'hub' || !W) return; const L = trophyList(), sig = L.map((t) => +t.on).join(''); propsDirty = false;
  if (trophies?.parent && trophySig === sig) return; trophySig = sig; if (trophies) { trophies.removeFromParent(); trophies.geometry.dispose(); trophies = null; }
  const ps = []; L.forEach((t, i) => { const s = W.spots.find((x) => x.row === Math.floor(i / 5) && x.col === i % 5); if (!t.on || !s) return; for (const g of trophyParts(t.id)) { g.applyMatrix4(M4(s.pos.x, s.pos.y, s.pos.z, 0, W.yaw, 0, 1.18)); ps.push(g); } });
  trophyMat = trophyMat || new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 });
  trophies = new T.Mesh(ps.length ? join(ps) : new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute([0, -50, 0, 0, -50, 0, 0, -50, 0], 3)).setAttribute('normal', new T.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3)).setAttribute('color', new T.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1], 3)), trophyMat);
  trophies.name = 'trophies'; trophies.receiveShadow = true; trophies.userData.receiveShadow = true; trophies.userData.castShadow = false; G.scene.add(trophies);
}

function dropTrophies() { if (trophies) { trophies.removeFromParent(); trophies.geometry.dispose(); trophies = null; trophySig = ''; } }

/* ================= API / init / update ================= */
const api = {
  get stats() { return S; }, day: () => list().map(view), week: () => { const w = week(); return w ? view(w) : null; }, rerolled: () => !!Q.days[Q.day]?.re, bonus: () => !!Q.days[Q.day]?.bonus, hoursLeft, roll,
  claim, reroll, PAY, BONUS, WEEK_PAY, thanks, kindOf, openAct,
  readyCount: () => all().filter((q) => q.done && !q.paid).length,
  npcReady: (id) => all().find((q) => q.done && !q.paid && view(q)?.who === id) || null, npcOpen: (id) => { const q = all().find((x) => !x.done && view(x)?.who === id); return q ? view(q) : null; },
  nudge: (id) => QD.NUDGE[id] || '',
  /** the person a message is for says something about it */
  reply: (id) => { const q = all().find((x) => x.g.ev === 'talk' && x.g.to === id && !x.done); return q ? REPLY[q.id] || null : null; },
  hasDeed: (id) => !!S?.deeds?.[id], deedCount, deeds: () => { dc.level = G.state?.level || 1; return QD.DEEDS.map((d) => ({ ...d, have: Math.min(d.n, d.v(S, dc) || 0), got: S.deeds[d.id] || 0 })); }, seenDeeds: () => { S.fresh = 0; A.save(); }, get freshDeeds() { return S?.fresh || 0; },
  trophies: trophyList, data: QD, openBoard: () => {}, faceDirty: () => { faceDirty = true; }, _count: count, _picks: () => picks, _slip: () => st, _queue: queue, _build: (id) => { const c = ctx(), d = id.startsWith('hunt:') ? huntQ(id.slice(5)) : id.startsWith('arm:') ? armQ(id.slice(4)) : defById.get(id); return build(d, c); }, _set: (i, id) => { list()[i] = api._build(id); save(); faceDirty = true; placePicks(); }, _load: load,
};
const REPLY = {
  mail1: 'A FORM? For ME? HA HA HA! Look at it! It has a box for my SHOE SIZE! Tell Osric I will frame it!',
  mail2: 'The lady with... what blue hat? I know no blue hat. It is warm today, is it not. Very warm.',
  mail3: 'The buckles are done? At last. Beautiful, he said? He is right. Do not tell him I said so.',
};
let board = null;
export function init(g) {
  G = g; T = g.THREE; A = g.activities; D = g.data; if (!A || !D?.ENEMIES) { console.warn('[quests] no activities module'); return null; }
  for (let i = 0; i < 3; i++) _v.push(new T.Vector3());
  g.quests = api; load(); looks.init(g); makeGeos(); slip = g.ui.addPanel('slip', 1000, 220, 0.95, { interactive: false, renderOrder: 23 }); slip.setScreen(drawSlip);
  board = initBoard(g, api); api.openBoard = board.open; api.board = board; listen(); g.on('areaLeaving', dropTrophies);
  return api;
}
const _w = { wick: null, t: 0 };
export function update(dt) {
  if (!S || !ready) return; looks.update(dt); updateSlip(dt);
  evalT -= dt; if (evalT <= 0) { evalT = 0.5; if (dirty && !G.combat?.finisherActive) checkDeeds(); regrow(0.5); if (faceDirty && G.area === 'hub' && board?.paint()) faceDirty = false; if (propsDirty && G.area === 'hub') dressTown(); }
  dateT -= dt; if (dateT <= 0) { dateT = 15; if (G.area === 'hub' && !G.ui?.isOpen?.() && !G.loading) { if (roll()) placePicks(); } }
  if (G.area !== 'hub' || G.loading) return; hubT -= dt; if (hubT > 0) return; hubT = 0.25;   // small things only the town notices
  const h = G.input.head.pos, P = G.life?.people; if (P) for (const a of P) if (a.state === 'run' && a.i !== undefined) { const d = Math.hypot(a.pos.x - h.x, a.pos.z - h.z), v = G.input.head.vel; if (d < 3.5 && Math.hypot(v.x, v.z) > 1.2) { S.wick += 0.25; dirty = true; } }
  const g0 = G.life?.spar?.g?.[0]; if (g0 && S.ringside < 121 && Math.hypot(g0.pos.x - h.x, g0.pos.z - h.z) < 6 && !G.dialogue?.isOpen?.() && !G.ui?.isOpen?.()) { S.ringside += 0.25; dirty = true; }
  if (h.z > 14.5 && S.view < 41 && !G.ui?.isOpen?.()) { _v[2].set(0, 0, -1).applyQuaternion(G.input.head.quat); if (_v[2].z > 0.6) { S.view += 0.25; dirty = true; } }
}
export default { init, update };
