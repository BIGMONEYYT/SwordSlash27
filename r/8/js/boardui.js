// SwordSlash 27 RPG — boardui.js [play]: the pages of the Challenge Board (quests, every registered activity with its options, deeds, Codex, looks) and the
// painted face of the board on the plaza. Opened with Y at the board. Data comes from game.quests, game.activities and game.looks; nothing is stored here.
import * as QD from './questdata.js';
import { MEDAL } from './playui.js';
let G, U, K, C, A, QS, D;
const s = { page: 'quests', act: {}, opt: {}, pg: 0, codex: 'creature', cr: null, wp: null, look: 'trail', lk: null, thanks: null };
const NAV = [['quests', 'scroll', 'Quests'], ['challenges', 'trophy', 'Challenges'], ['versus', 'swords', 'Duels'], ['sandbox', 'target', 'Training Yard'], ['deeds', 'star', 'Deeds'], ['codex', 'book', 'Codex'], ['looks', 'ember', 'Looks']];
const X = 272, W = 904, Y = 100;   // content area
let atlas = null; const ATLAS = ['mossling', 'bramblehog', 'thornwolf', 'mossbear', 'gnarlroot', 'ashcrawler', 'cinderimp', 'slagbrute', 'vharka', 'frostfang', 'rimesentinel', 'snowhusk', 'isveld', 'boglurker', 'reedwraith', 'mirefang', 'oldsallow', 'galeharpy', 'stormknight', 'thundergolem', 'caeric'], AC = 7, AS = 192;
function lines(P, t, maxW, size, max) { const c = P.ctx; c.font = `600 ${size}px ${K.SANS}`; const out = []; let cur = ''; for (const w of String(t || '').split(/\s+/)) { const q = cur ? cur + ' ' + w : w; if (c.measureText(q).width > maxW && cur) { out.push(cur); cur = w; } else cur = q; } if (cur) out.push(cur); if (out.length > max) { out.length = max; out[max - 1] = out[max - 1].replace(/\s*\S*$/, '…'); } return out; }
function para(P, t, x, y, maxW, size, max, color, lh = size * 1.28) { const L = lines(P, t, maxW, size, max); L.forEach((l, i) => P.text(l, x, y + i * lh, { size, color })); return y + L.length * lh; }
const paintCol = (P, x, x0, y0, w) => { if (x.c !== 'rainbow' && !x.c2) return x.c; const g = P.ctx.createLinearGradient(x0, y0, x0 + w, y0); if (x.c === 'rainbow') ['#ff5a5a', '#ffb03a', '#f4f05a', '#5aea7a', '#4ab8ff', '#b06aff'].forEach((c, i) => g.addColorStop(i / 5, c)); else { g.addColorStop(0, x.c); g.addColorStop(1, x.c2); } return g; };
function marks(P, x, y, n, size = 30, o = {}) { K.drawIcon(P.ctx, 'ember', x + size * 0.5, y, size * 1.15); P.text(n, x + size * 1.2, y + 1, { size, weight: 800, color: o.color || '#ffb070' }); }

function screen(P) {
  P.panelBg('The Challenge Board', { titleW: 560 });
  P.text('Ember Marks', 880, 34, { size: 20, color: C.dim, align: 'right' }); marks(P, 894, 48, K.fmt(A.marks), 40);
  P.text('earned by playing', 880, 60, { size: 18, color: C.faint, align: 'right' });
  NAV.forEach(([id, icon, name], i) => {
    const y = Y + i * 97, on = s.page === id, hv = P.region('nav:' + id, 24, y, 232, 88, () => { s.page = id; s.pg = 0; s.thanks = null; if (id === 'deeds') QS.seenDeeds(); });
    P.rect(24, y, 232, 88, 16, on ? '#4a3d22' : hv ? C.cardHi : C.card, on ? C.gold : 'rgba(255,255,255,0.1)', on ? 4 : 2); K.drawIcon(P.ctx, icon, 66, y + 44, 48, on ? C.gold : '#d8cfe2'); P.text(name, 102, y + 46, { size: 26, weight: 800, color: on ? '#ffe2a0' : C.text, maxW: 146 });
    const n = id === 'quests' ? QS.readyCount() : id === 'deeds' ? QS.freshDeeds : 0; if (n) { P.rect(222, y - 4, 38, 38, 19, id === 'quests' ? C.green : '#d8662a'); P.text(n, 241, y + 16, { size: 24, align: 'center', weight: 900, color: '#14210f', shadow: false }); }
  });
  (PAGES[s.page] || PAGES.quests)(P);
}
const PAGES = {
  quests(P) {
    const L = QS.day(), w = QS.week(), rr = QS.rerolled();
    P.text('Today', X, 122, { size: 34, serif: true, weight: 800, color: C.gold });
    P.text(s.thanks || (L.every((v) => v.paid) ? 'All done for today. Three new ones tomorrow!' : 'All three together: 30 marks extra. New ones every day.'), X + 110, 124, { size: 22, color: s.thanks ? '#ffe2a0' : C.dim, maxW: W - 120 });
    const card = (v, y, h, pay, i) => {
      const col = v.paid ? '#4a5a4a' : v.done ? C.green : 'rgba(240,192,96,0.45)'; P.rect(X, y, W, h, 18, v.done && !v.paid ? '#22352a' : C.card, col, v.done && !v.paid ? 4 : 2);
      P.ctx.globalAlpha = v.paid ? 0.5 : 1; P.rect(X + 14, y + 14, h - 28, h - 28, 14, '#1c1823'); K.drawIcon(P.ctx, v.icon, X + h / 2, y + h / 2, h * 0.55, i < 0 ? '#c9a2ff' : C.gold);
      const tx = X + h + 4, tw = W - h - 220; const nw = P.text(v.name, tx, y + 30, { size: 30, serif: true, weight: 800, color: i < 0 ? '#d8b8ff' : '#ffe2a0', maxW: 340 }); P.text(v.whoName, tx + nw + 14, y + 32, { size: 21, color: C.dim, maxW: tw - nw - 10 });
      lines(P, '“' + v.text + '”', tw, 20, 2).forEach((l, k) => P.text(l, tx, y + 62 + k * 25, { size: 20, color: '#c8bfd4' }));
      P.bar(tx, y + h - 42, tw, 31, v.have / v.n, v.done ? C.green : i < 0 ? '#a070e0' : '#c08a30', 'rgba(0,0,0,0.45)', `${v.line}   ${v.have} / ${v.n}`); P.ctx.globalAlpha = 1;
      const bx = X + W - 196;
      if (v.paid) { K.drawIcon(P.ctx, 'check', bx + 90, y + h / 2, 56, C.green); }
      else if (v.done) P.btn('claim:' + (i < 0 ? 'w' : i), bx, y + h / 2 - 38, 180, 76, 'Hand in', () => { const n = QS.claim(v.q, 'board'); if (n) s.thanks = `${v.whoName}: “${QS.thanks(v.who)}”`; }, { primary: true, size: 30 });
      else { marks(P, bx + 34, y + 38, '+' + pay, 34); if (i >= 0 && !rr) P.btn('swap:' + i, bx + 10, y + h - 66, 160, 50, 'Swap', () => QS.reroll(i), { icon: 'dice', iconSize: 28, size: 24, confirm: true, confirmLabel: 'Sure?' }); }
    };
    L.forEach((v, i) => card(v, 148 + i * 158, 148, QS.PAY, i));
    if (w) card(w, 630, 148, QS.WEEK_PAY, -1);
  },
  challenges: (P) => activityPage(P, 'challenges'), versus: (P) => activityPage(P, 'versus'), sandbox: (P) => activityPage(P, 'sandbox'),
  deeds(P) {
    const L = QS.deeds(), got = L.filter((d) => d.got).length, worn = G.looks.worn('title');
    P.text(`${got} of ${L.length} deeds`, X, 122, { size: 34, serif: true, weight: 800, color: C.gold }); P.text(G.looks.title ? `You wear: ${G.looks.title}` : 'Tap a finished deed to wear its title', X + 300, 124, { size: 22, color: C.dim, maxW: W - 310 });
    L.sort((a, b) => !!a.got - !!b.got || (a.secret && !a.got) - (b.secret && !b.got) || (a.got ? b.got - a.got : b.have / b.n - a.have / a.n));
    const per = 10, pages = Math.ceil(L.length / per); s.pg = Math.min(s.pg, pages - 1);
    L.slice(s.pg * per, s.pg * per + per).forEach((d, i) => {
      const cw = 446, ch = 108, x = X + (i % 2) * (cw + 12), y = 148 + Math.floor(i / 2) * (ch + 8), hide = d.secret && !d.got, on = worn === 'd_' + d.id, hv = d.got && d.title && P.region('deed:' + d.id, x, y, cw, ch, () => G.looks.wear('title', on ? null : 'd_' + d.id));
      P.rect(x, y, cw, ch, 16, d.got ? (hv ? '#51431f' : '#3a3020') : C.card, on ? '#ffffff' : d.got ? C.gold : 'rgba(255,255,255,0.1)', on ? 4 : 2); P.ctx.globalAlpha = d.got ? 1 : 0.55; K.drawIcon(P.ctx, hide ? 'lock' : d.icon, x + 50, y + ch / 2, 58, d.got ? '#ffd060' : '#9a90a8'); P.ctx.globalAlpha = 1;
      P.text(hide ? 'A secret' : d.name, x + 96, y + 27, { size: 26, weight: 800, color: d.got ? '#ffe2a0' : C.text, maxW: 262 }); marks(P, x + cw - 78, y + 27, QD.DEED_MARKS[d.tier], 21, { color: d.got ? C.faint : '#ffb070' });
      P.text(hide ? 'Somebody will find out one day' : d.desc, x + 96, y + 57, { size: 20, color: C.dim, maxW: cw - 108 });
      if (d.got) P.text(d.title ? (on ? '★ ' : 'Title: ') + d.title : 'Done', x + 96, y + 88, { size: 22, weight: 700, color: C.gold, maxW: cw - 108 }); else if (!hide) P.bar(x + 96, y + 75, cw - 112, 24, d.have / d.n, '#8a6ac0', 'rgba(0,0,0,0.45)', `${K.fmt(d.have)} / ${K.fmt(d.n)}`);
    });
    P.scrollArrows('deeds', X + W / 2 - 115, 736, s.pg, pages, (p) => { s.pg = p; });
  },
  codex(P) {
    const S = QS.stats, F = D.FLOORS, ids = F.flatMap((f) => [...f.enemies, f.boss]);
    P.tabs([{ id: 'creature', label: `Creatures ${ids.filter((i) => S.kt[i]).length}/${ids.length}`, w: 270 }, { id: 'weapon', label: `Weapons ${weapons().filter((d) => S.seen[d.id]).length}/${weapons().length}`, w: 270 }], s.codex, (t) => { s.codex = t; s.pg = 0; }, X, 100, 52);
    const dx = X + 560, dw = W - 560;
    P.rect(dx, 100, dw, 680, 20, C.bg2, 'rgba(255,255,255,0.1)', 2);
    if (s.codex === 'creature') {
      if (!s.cr) s.cr = ids.find((i) => S.kt[i]) || ids[0]; const z = 104, g = 9;
      F.forEach((f, r) => { const L = [...f.enemies, f.boss], y = 166 + r * 124;
        L.forEach((id, k) => { const x = X + k * (z + g), known = S.kt[id], on = s.cr === id, hv = P.region('cr:' + id, x, y, z, z, () => { s.cr = id; }); const boss = id === f.boss;
          P.rect(x, y, z, z, 14, '#1b1722', on ? '#fff' : boss ? C.gold : hv ? '#bbb' : 'rgba(255,255,255,0.16)', on ? 5 : boss ? 4 : 2); portrait(P, id, x + 4, y + 4, z - 8, known); }); });
      const id = s.cr, e = D.ENEMIES[id], n = S.kt[id] || 0, cx = dx + dw / 2; portrait(P, id, cx - 130, 118, 260, n);
      P.text(n ? e.name.split(',')[0] : '???', cx, 408, { size: 32, serif: true, weight: 800, align: 'center', color: e.boss ? C.gold : C.text, maxW: dw - 30 }); P.text(n && e.name.includes(',') ? e.name.split(', ')[1] : F[e.floor - 1].name, cx, 442, { size: 21, align: 'center', color: C.dim, maxW: dw - 30 });
      if (n) para(P, QD.LORE[id], dx + 22, 482, dw - 44, 22, 6, '#d8cfe2'); else para(P, 'Nobody has written this page yet. Defeat one to fill it in.', dx + 22, 482, dw - 44, 22, 3, C.faint);
      P.text('Defeated', dx + 24, 700, { size: 24, color: C.dim }); P.text(n, dx + dw - 24, 700, { size: 30, weight: 800, align: 'right' });
      if (e.boss) { P.text('Best time', dx + 24, 742, { size: 24, color: C.dim }); P.text(S.best[id] ? secs(S.best[id]) : '-', dx + dw - 24, 742, { size: 30, weight: 800, align: 'right', color: C.gold }); } else { P.text('Level', dx + 24, 742, { size: 24, color: C.dim }); P.text(n ? e.level : '?', dx + dw - 24, 742, { size: 30, weight: 800, align: 'right' }); }
    } else {
      const L = weapons(), per = 42, pages = Math.ceil(L.length / per), z = 72, g = 6; s.pg = Math.min(s.pg, pages - 1); if (!s.wp || !D.ITEMS[s.wp]) s.wp = (L.find((d) => S.seen[d.id]) || L[0]).id;
      L.slice(s.pg * per, s.pg * per + per).forEach((d, i) => { const x = X + (i % 7) * (z + g), y = 168 + Math.floor(i / 7) * (z + g + 8), kn = S.seen[d.id], on = s.wp === d.id, hv = P.region('wp:' + d.id, x, y, z, z, () => { s.wp = d.id; });
        P.rect(x, y, z, z, 12, '#1b1722', on ? '#fff' : kn ? K.rc(d.rarity) : hv ? '#aaa' : 'rgba(255,255,255,0.12)', on ? 4 : 2.5); if (kn) K.drawIcon(P.ctx, K.iconFor(d), x + z / 2, y + z / 2, z * 0.78, '#fff'); else P.text('?', x + z / 2, y + z / 2 + 2, { size: 34, align: 'center', color: '#5a5266', weight: 900 }); });
      P.scrollArrows('cw', X + 160, 728, s.pg, pages, (p) => { s.pg = p; });
      const d = D.ITEMS[s.wp], kn = S.seen[d.id], cx = dx + dw / 2, col = K.rc(d.rarity); if (kn) K.drawIcon(P.ctx, K.iconFor(d), cx, 230, 210, '#fff'); else P.text('?', cx, 230, { size: 160, align: 'center', color: '#453e52', weight: 900 });
      P.text(kn ? d.name : '???', cx, 384, { size: 32, serif: true, weight: 800, align: 'center', color: col, maxW: dw - 30 }); P.text(`${K.cap(d.rarity)} ${d.type}`, cx, 422, { size: 24, align: 'center', color: C.dim });
      [['Level', d.level], ['Damage', kn ? d.dmg : '?'], ['Skills', '']].forEach(([a, b], i) => { P.text(a, dx + 24, 486 + i * 44, { size: 24, color: C.dim }); P.text(b, dx + dw - 24, 486 + i * 44, { size: 28, weight: 800, align: 'right' }); });
      (D.WEAPON_TYPES[d.type]?.skills || []).forEach((k, i) => P.text(D.SKILLS[k]?.name || '', dx + dw - 24, 574 + i * 34, { size: 24, align: 'right', color: '#c9a2ff' }));
      para(P, kn ? `You have defeated ${S.kw[d.type] || 0} creatures with weapons of this type.` : D.SHOPS.weapons.includes(d.id) || D.SHOPS.beginner.includes(d.id) ? 'Somebody on the plaza sells this one.' : 'Not for sale anywhere. Somewhere, something is guarding it.', dx + 22, 690, dw - 44, 22, 3, C.dim);
    }
  },
  looks(P) {
    const LK = G.looks, kind = s.look, KN = { trail: ['Slash trail', 'The ribbon your blade leaves in the air'], kill: ['Last light', 'The colour a finishing move ends in'], glow: ['Blade glow', 'A soft light along the blade, on any weapon'], title: ['Title', 'Shown to others under your name'] };
    P.tabs([{ id: 'trail', label: 'Trails', w: 112 }, { id: 'kill', label: 'Last light', w: 138 }, { id: 'glow', label: 'Blade glow', w: 142 }, { id: 'title', label: 'Titles', w: 100 }], kind, (t) => { s.look = t; s.lk = null; s.pg = 0; }, X, 100, 52);
    let L = Object.values(LK.TABLE[kind]).filter((x) => !x.deed || LK.owns('title', x.id)); if (kind === 'title') L = [...L.filter((x) => LK.owns(kind, x.id)), ...L.filter((x) => !LK.owns(kind, x.id))];
    const per = 10, pages = Math.max(1, Math.ceil(L.length / per)), dx = X + 530, dw = W - 530; s.pg = Math.min(s.pg, pages - 1); if (!s.lk || !LK.get(kind, s.lk)) s.lk = LK.worn(kind) || L[0].id;
    L.slice(s.pg * per, s.pg * per + per).forEach((x, i) => {
      const w = 252, h = 104, x0 = X + (i % 2) * (w + 10), y = 168 + Math.floor(i / 2) * (h + 10), own = LK.owns(kind, x.id), on = LK.worn(kind) === x.id, sel = s.lk === x.id, hv = P.region('lk:' + x.id, x0, y, w, h, () => { s.lk = x.id; });
      P.rect(x0, y, w, h, 16, hv ? C.cardHi : C.card, sel ? '#ffffff' : on ? C.gold : 'rgba(255,255,255,0.12)', sel ? 5 : on ? 4 : 2);
      if (kind !== 'title') { P.rect(x0 + 14, y + 58, w - 28, 30, 15, paintCol(P, x, x0 + 14, y, w - 28), 'rgba(255,255,255,0.35)', 2); P.text(x.name, x0 + 16, y + 32, { size: 24, weight: 800, maxW: w - 100 }); if (own) P.text(on ? 'worn' : 'yours', x0 + w - 14, y + 32, { size: 20, align: 'right', color: on ? C.gold : C.green }); else marks(P, x0 + w - 78, y + 32, x.price, 22); }
      else { P.text(x.name, x0 + 16, y + 36, { size: 23, weight: 800, maxW: w - 28, color: own ? '#ffe2a0' : C.text }); if (own) P.text(on ? 'worn' : x.deed ? 'earned by a deed' : 'yours', x0 + 16, y + 74, { size: 20, color: on ? C.gold : C.green }); else marks(P, x0 + 14, y + 74, x.price, 22); }
    });
    if (pages > 1) P.scrollArrows('lk', X + 140, 736, s.pg, pages, (p) => { s.pg = p; });
    const x = LK.get(kind, s.lk), own = LK.owns(kind, x.id), on = LK.worn(kind) === x.id, cx = dx + dw / 2, tr = LK.trying?.kind === kind && LK.trying.id === x.id;
    P.rect(dx, 100, dw, 680, 20, C.bg2, 'rgba(255,255,255,0.1)', 2); preview(P, kind, x, dx + 16, 116, dw - 32, 250);
    P.text(x.name, cx, 408, { size: 32, serif: true, weight: 800, align: 'center', color: C.gold, maxW: dw - 30 }); P.text(KN[kind][0], cx, 446, { size: 22, align: 'center', color: C.dim }); lines(P, x.deed ? 'You earned this one. It was never for sale.' : KN[kind][1], dw - 40, 22, 2).forEach((l, i) => P.text(l, cx, 484 + i * 28, { size: 22, align: 'center', color: '#c8bfd4' }));
    if (kind !== 'title') P.btn('lk:try', dx + 24, 556, dw - 48, 66, tr ? 'Trying it on...' : 'Try it on', () => LK.try(kind, x.id), { active: tr, size: 28 });
    if (own) P.btn('lk:wear', dx + 24, 640, dw - 48, 78, on ? 'Take off' : 'Wear', () => LK.wear(kind, on ? null : x.id), { primary: !on, size: 32 });
    else { const can = A.marks >= x.price; P.btn('lk:buy', dx + 24, 640, dw - 48, 78, can ? `Buy for ${x.price} marks` : `${x.price - A.marks} marks to go`, () => { LK.buy(kind, x.id); }, { primary: can, enabled: can, confirm: true, confirmLabel: 'Tap again to buy', size: 28 }); }
    P.text('Looks only. They never make you stronger.', cx, 752, { size: 18, align: 'center', color: C.faint, maxW: dw - 30 });
  },
};
function preview(P, kind, x, x0, y0, w, h) {
  const c = P.ctx; c.save(); P.path(x0, y0, w, h, 16); c.clip(); const bg = c.createLinearGradient(0, y0, 0, y0 + h); bg.addColorStop(0, '#1a1626'); bg.addColorStop(1, '#2c2536'); c.fillStyle = bg; c.fillRect(x0, y0, w, h); const cx = x0 + w / 2, cy = y0 + h / 2, col = x.c && paintCol(P, x, x0 + 30, y0, w - 60);
  if (kind === 'trail') { for (let i = 0; i < 26; i++) { c.globalAlpha = 0.05 + (i / 26) ** 2 * 0.4; c.strokeStyle = col; c.lineWidth = 9; c.beginPath(); c.arc(cx - 20, cy + 130, 96 + i * 4.4, -Math.PI * 0.86, -Math.PI * 0.2); c.stroke(); } c.globalAlpha = 1; c.translate(cx + 82, cy + 26); c.rotate(0.2); K.drawIcon(c, 'sword', 0, 0, 170); }
  else if (kind === 'glow') { c.translate(cx, cy); c.save(); c.rotate(Math.PI / 4); for (let i = 9; i > 0; i--) { c.globalAlpha = 0.09; c.fillStyle = x.c === 'rainbow' || x.c2 ? grad(c, x) : x.c; c.beginPath(); c.ellipse(0, -34, i * 5.4, 92 + i * 3, 0, 0, 7); c.fill(); } c.restore(); c.globalAlpha = 1; K.drawIcon(c, 'sword', 0, 0, 230); }
  else if (kind === 'kill') { c.translate(cx, cy); for (const a of [-0.6, 0.75]) { c.save(); c.rotate(a); for (let i = 8; i > 0; i--) { c.globalAlpha = i === 1 ? 1 : 0.14; c.fillStyle = i === 1 ? '#fff' : col === x.c ? col : grad(c, x, 1); c.beginPath(); c.ellipse(0, 0, 150 - i * 3, i * 2.6, 0, 0, 7); c.fill(); } c.restore(); } for (let i = 0; i < 26; i++) { c.globalAlpha = 0.85; c.fillStyle = x.c === 'rainbow' ? `hsl(${i * 14},95%,65%)` : i % 3 ? x.c : x.c2 || '#fff'; const a = i * 2.4, r = 24 + (i * 37) % 96; c.beginPath(); c.arc(Math.cos(a) * r * 1.2, Math.sin(a) * r * 0.85, 1.6 + (i % 4), 0, 7); c.fill(); } }
  else { K.drawIcon(c, 'person', cx, cy + 62, 170, '#6a6080'); P.rect(cx - 150, cy - 96, 300, 76, 20, 'rgba(14,12,20,0.85)'); P.text(G.state?.name || 'You', cx, cy - 72, { size: 32, align: 'center', weight: 800 }); P.text(`Lv ${G.state?.level || 1} · ${x.name}`, cx, cy - 38, { size: 21, align: 'center', color: C.gold, weight: 700, maxW: 280 }); }
  c.restore(); P.path(x0, y0, w, h, 16); c.strokeStyle = 'rgba(255,255,255,0.15)'; c.lineWidth = 2; c.stroke();
}
function grad(c, x, hor) { const g = hor ? c.createLinearGradient(-140, 0, 140, 0) : c.createLinearGradient(0, -120, 0, 60); if (x.c === 'rainbow') ['#ff5a5a', '#ffb03a', '#f4f05a', '#5aea7a', '#4ab8ff', '#b06aff'].forEach((q, i) => g.addColorStop(i / 5, q)); else { g.addColorStop(0, x.c); g.addColorStop(1, x.c2 || x.c); } return g; }
const secs = (n) => (n >= 60 ? `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}` : n.toFixed(1) + ' s');
let wl = null; const ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
const weapons = () => (wl = wl || Object.values(D.ITEMS).filter((d) => d.kind === 'weapon').sort((a, b) => a.level - b.level || ORDER.indexOf(a.rarity) - ORDER.indexOf(b.rarity)));
function portrait(P, id, x, y, z, known) {
  const c = P.ctx, i = ATLAS.indexOf(id); if (atlas?.complete && atlas.naturalWidth && i >= 0) { c.save(); P.path(x, y, z, z, 12); c.clip(); c.drawImage(atlas, (i % AC) * AS, Math.floor(i / AC) * AS, AS, AS, x, y, z, z); if (!known) { c.fillStyle = 'rgba(16,13,22,0.93)'; c.fillRect(x, y, z, z); } c.restore(); } else if (known) K.drawIcon(c, 'skull', x + z / 2, y + z / 2, z * 0.6, '#c8bfd4');
  if (!known) P.text('?', x + z / 2, y + z / 2 + 3, { size: z * 0.5, align: 'center', weight: 900, color: '#5a5266' });
}

/* ---------------- pages with activities ---------------- */
const INTRO = { challenges: 'Pick a challenge. Everything on this page can be played alone.', versus: 'Fair fights against other players, with equal gear.', sandbox: 'Try anything. Nothing here counts, nothing here hurts.' };
const val = (v) => { try { return typeof v === 'function' ? v() : v; } catch (e) { return null; } };
function bestText(d) { const t = val(d.best); if (t) return String(t); const b = d.best ? null : A.bestOf(d.id); return b ? K.fmt(b.score) : ''; }
function activityPage(P, group) {
  const RANK = ['night', 'oath', 'rival', 'trial'], rk = (d) => { const i = RANK.indexOf(QS.kindOf(d)); return i < 0 ? 9 : i; }, L = A.list(group).sort((a, b) => rk(a) - rk(b)), per = 7; P.text(INTRO[group], X, 122, { size: 24, color: C.dim, maxW: W });
  if (!L.length) { P.text('The carpenters are still at it. Come back soon!', X + W / 2, 420, { size: 30, align: 'center', color: C.dim }); return; }
  let d = A.get(s.act[group]); if (!d || d.group !== group) { d = L[0]; s.act[group] = d.id; }
  const pages = Math.ceil(L.length / per), at = Math.min(s.pg, pages - 1), rh = 82;
  L.slice(at * per, at * per + per).forEach((a, i) => {
    const y = 148 + i * (rh + 6), on = a === d, ok = QS.openAct(a), hv = P.region('act:' + a.id, X, y, 392, rh, () => { s.act[group] = a.id; }); P.rect(X, y, 392, rh, 16, on ? '#3d3450' : hv ? '#352e44' : C.card, on ? '#fff' : 'rgba(255,255,255,0.1)', on ? 4 : 2);
    K.drawIcon(P.ctx, ok ? a.icon || 'trophy' : 'lock', X + 44, y + rh / 2, 52, ok ? a.color || C.gold : '#7d748a'); const b = bestText(a); P.text(a.name, X + 84, y + (b ? 29 : rh / 2), { size: 27, weight: 800, maxW: 296, color: ok ? C.text : C.faint }); if (b) P.text(b, X + 84, y + 59, { size: 20, color: C.gold, maxW: 296 });
  });
  if (pages > 1) P.scrollArrows('act', X + 80, 744 - 6, at, pages, (p) => { s.pg = p; });
  const dx = X + 408, dw = W - 408, unl = val(d.unlock), ok = !d.unlock || unl === true; P.rect(dx, 148, dw, 632, 20, C.bg2, 'rgba(240,192,96,0.35)', 2);
  K.drawIcon(P.ctx, d.icon || 'trophy', dx + 62, 208, 80, d.color || C.gold); P.text(d.name, dx + 116, 190, { size: 36, serif: true, weight: 800, color: C.gold, maxW: dw - 136 });
  P.text(d.players === 'versus' ? 'With other players' : d.players === 'party' ? 'Alone or with your party' : 'On your own', dx + 116, 228, { size: 21, color: C.dim });
  const O = s.opt[d.id] = s.opt[d.id] || {}, opts = (val(d.options) || []).filter((o) => o?.values?.length), many = opts.length === 1 && opts[0].values.length > 3 && opts[0].values.length <= 12;
  let y = para(P, val(d.desc), dx + 24, many ? 272 : 280, dw - 48, many ? 21 : 23, many ? 3 : 5, '#d8cfe2') + (many ? -4 : 6); const b = bestText(d); if (b && !many) { P.rect(dx + 20, y - 8, dw - 40, 46, 12, 'rgba(240,192,96,0.13)'); K.drawIcon(P.ctx, 'trophy', dx + 46, y + 15, 30, C.gold); P.text(b, dx + 72, y + 16, { size: 23, weight: 700, color: '#ffe2a0', maxW: dw - 110 }); y += 56; }
  if (ok) { const roomH = 672 - y, rowH = Math.min(118, roomH / Math.max(1, opts.length));
    for (const o of opts) {
      if (!o.values.some((v) => v.id === O[o.key] && v.enabled !== false)) O[o.key] = o.def ?? o.values.find((v) => v.enabled !== false)?.id; const i = Math.max(0, o.values.findIndex((v) => v.id === O[o.key])), v = o.values[i], n = o.values.length, bh = Math.min(54, rowH - 34), wide = n <= 3 && o.values.every((q) => String(q.name).length <= 34 / n), desc = v?.desc && rowH > 104 ? v.desc : '';
      P.text(o.name, dx + 24, y + 12, { size: 20, color: C.dim, weight: 700, maxW: dw - 48 });
      if (many) {   // room for all of them: two columns, medals shown
        const w = (dw - 58) / 2, rows = Math.ceil(n / 2), ch = Math.min(56, (650 - y - 26 - 58) / rows - 7); o.values.forEach((q, k) => { const x = dx + 24 + (k % 2) * (w + 10), yy = y + 26 + Math.floor(k / 2) * (ch + 7); P.btn(`opt:${o.key}:${q.id}`, x, yy, w, ch, q.name, () => { O[o.key] = q.id; }, { active: q === v, enabled: q.enabled !== false, size: 20 }); const m = MEDAL[q.medal] || (/gold/i.test(q.medal || '') && MEDAL.gold); if (m) K.drawIcon(P.ctx, 'medal', x + w - 6, yy + 8, 30, m); });
        if (v?.desc) lines(P, v.desc, dw - 48, 21, 2).forEach((l, k) => P.text(l, dx + 24, y + 26 + rows * (ch + 7) + 16 + k * 26, { size: 21, color: '#c8bfd4' })); y += 400; continue;
      }
      if (wide) { const w = (dw - 48 - (n - 1) * 10) / n; o.values.forEach((q, k) => P.btn(`opt:${o.key}:${q.id}`, dx + 24 + k * (w + 10), y + 26, w, bh, q.name, () => { O[o.key] = q.id; }, { active: q === v, enabled: q.enabled !== false, size: 23 })); }
      else { const go = (dir) => { let k = i; for (let t = 0; t < n; t++) { k = (k + dir + n) % n; if (o.values[k].enabled !== false) break; } O[o.key] = o.values[k].id; };
        P.btn(`opt:${o.key}:-`, dx + 24, y + 26, 62, bh, '‹', () => go(-1), { size: 40 }); P.rect(dx + 94, y + 26, dw - 188, bh, 12, '#14111a', v?.color || 'rgba(240,192,96,0.4)', 2); P.text(v?.name || '', dx + dw / 2, y + 27 + bh / 2, { size: 26, weight: 800, align: 'center', color: v?.color || C.text, maxW: dw - 206 }); P.btn(`opt:${o.key}:+`, dx + dw - 86, y + 26, 62, bh, '›', () => go(1), { size: 40 }); }
      if (desc) P.text(desc, dx + 24, y + 26 + bh + 16, { size: 18, color: C.faint, maxW: dw - 48 }); y += rowH;
    } }
  if (!ok) { K.drawIcon(P.ctx, 'lock', dx + dw / 2, 560, 80, '#7d748a'); lines(P, typeof unl === 'string' ? unl : 'Not open yet', dw - 60, 25, 2).forEach((l, i) => P.text(l, dx + dw / 2, 628 + i * 30, { size: 25, align: 'center', color: '#e0b080' })); }
  P.btn('act:start', dx + 24, 686, dw - 48, 78, A.busy ? 'One moment...' : d.startText || 'Start', () => { const o = {}; for (const q of opts) o[q.key] = O[q.key]; A.start(d.id, o); }, { primary: ok, enabled: ok && !A.busy, size: 38 });
}

/* ---------------- the painted face on the plaza ---------------- */
export function paint() {
  const n = G.world?.challengeBoard, cv = n?.canvas; if (!cv || G.world.area !== 'hub') return false; const c = cv.getContext('2d'), P = { ctx: c }; const L = QS.day(), w = QS.week();
  const g = c.createLinearGradient(0, 0, 0, 640); g.addColorStop(0, '#6a4e36'); g.addColorStop(1, '#4e3826'); c.fillStyle = g; c.fillRect(0, 0, 1024, 640); c.strokeStyle = 'rgba(30,18,8,0.4)'; c.lineWidth = 3; for (let i = 1; i < 6; i++) { c.beginPath(); c.moveTo(0, i * 107); c.lineTo(1024, i * 107 + 2); c.stroke(); } c.lineWidth = 1; for (let i = 0; i < 70; i++) { c.strokeStyle = `rgba(${i % 2 ? '30,18,8' : '170,130,90'},0.13)`; const y = (i * 97) % 640, x = (i * 211) % 900; c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(x + 60, y + 3, x + 110, y - 3, x + 190, y + 1); c.stroke(); }
  const text = (t, x, y, size, color, o = {}) => { c.font = `${o.w || 700} ${size}px ${o.sans ? K.SANS : K.SERIF}`; while (o.max && size > 14 && c.measureText(t).width > o.max) c.font = `${o.w || 700} ${--size}px ${o.sans ? K.SANS : K.SERIF}`; c.textAlign = o.al || 'center'; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(t, x, y); };
  const paper = (x, y, pw, ph, r, col) => { c.save(); c.translate(x + pw / 2, y + ph / 2); c.rotate(r); c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = 14; c.shadowOffsetY = 7; const q = c.createLinearGradient(-pw / 2, -ph / 2, pw / 2, ph / 2); q.addColorStop(0, col); q.addColorStop(1, '#d0b884'); c.fillStyle = q; c.beginPath(); c.moveTo(-pw / 2, -ph / 2 + 3); c.lineTo(pw / 2 - 2, -ph / 2); c.lineTo(pw / 2, ph / 2 - 22); c.lineTo(pw / 2 - 24, ph / 2); c.lineTo(-pw / 2 + 2, ph / 2 - 2); c.closePath(); c.fill(); c.shadowColor = 'transparent'; c.fillStyle = 'rgba(120,90,40,0.35)'; c.beginPath(); c.moveTo(pw / 2, ph / 2 - 22); c.lineTo(pw / 2 - 24, ph / 2); c.lineTo(pw / 2 - 22, ph / 2 - 20); c.fill(); };
  const pin = (y) => { c.fillStyle = 'rgba(0,0,0,0.3)'; c.beginPath(); c.arc(3, y + 5, 11, 0, 7); c.fill(); c.fillStyle = '#b8322a'; c.beginPath(); c.arc(0, y, 11, 0, 7); c.fill(); c.fillStyle = 'rgba(255,255,255,0.55)'; c.beginPath(); c.arc(-3, y - 4, 3.5, 0, 7); c.fill(); };
  c.fillStyle = 'rgba(20,12,6,0.5)'; c.fillRect(150, 14, 724, 74); c.strokeStyle = '#d8a848'; c.lineWidth = 4; c.strokeRect(154, 18, 716, 66); text('THE CHALLENGE BOARD', 512, 53, 46, '#ffdc90', { max: 690 });
  const wrap = (t, max, size) => { c.font = `600 ${size}px ${K.SANS}`; const o = []; let q = ''; for (const z of t.split(' ')) { if (q && c.measureText(q + ' ' + z).width > max) { o.push(q); q = z; } else q = q ? q + ' ' + z : z; } o.push(q); return o; };
  L.forEach((v, i) => { const pw = 300, ph = 346; paper(26 + i * 336, 112, pw, ph, [-0.022, 0.014, -0.009][i], '#f4e6c2'); pin(-ph / 2 + 14); c.globalAlpha = v.paid ? 0.45 : 1; K.drawIcon(c, v.icon, 0, -98, 84, '#8a4a22'); text(v.name, 0, -34, 30, '#4a2a14', { max: pw - 30 }); wrap(v.line, pw - 44, 23).slice(0, 3).forEach((l, k) => text(l, 0, 4 + k * 28, 23, '#5a4028', { sans: 1, w: 600 }));
    c.fillStyle = 'rgba(70,40,16,0.22)'; c.fillRect(-118, 92, 236, 20); c.fillStyle = v.done ? '#4a9a4a' : '#c07a2a'; c.fillRect(-118, 92, 236 * v.have / v.n, 20); text(`${v.have} / ${v.n}`, 0, 134, 25, '#4a2a14', { sans: 1, w: 800 }); c.globalAlpha = 1;
    if (v.done) { c.save(); c.translate(0, 112); c.rotate(-0.1); c.fillStyle = 'rgba(240,226,190,0.92)'; c.fillRect(-104, -28, 208, 60); c.strokeStyle = c.fillStyle = v.paid ? '#3a7a3a' : '#b83a22'; c.globalAlpha = 0.85; c.lineWidth = 6; c.strokeRect(-104, -28, 208, 60); text(v.paid ? 'DONE' : 'HAND IN!', 0, 4, 40, c.fillStyle, { sans: 1, w: 900 }); c.restore(); } c.restore(); });
  if (w) { paper(30, 480, 610, 138, 0.006, '#e8dcf4'); pin(-60); text('This week: ' + w.name, 0, -24, 30, '#3a2250', { max: 560 }); text(`${w.line}  ·  ${w.have} / ${w.n}`, 0, 14, 24, '#4a3466', { sans: 1, w: 700, max: 560 }); c.fillStyle = 'rgba(50,24,80,0.2)'; c.fillRect(-260, 36, 520, 14); c.fillStyle = w.done ? '#4a9a4a' : '#8a5ac0'; c.fillRect(-260, 36, 520 * w.have / w.n, 14); c.restore(); }
  paper(668, 480, 328, 138, -0.012, '#f0d8b8'); pin(-60); K.drawIcon(c, 'ember', -104, 8, 76); text(String(A.marks), 32, -10, 50, '#8a3414', { sans: 1, w: 900, max: 180 }); text('Ember Marks', 32, 34, 24, '#6a3a1c', { max: 190 }); c.restore();
  n.tex.needsUpdate = true; return true;
}
export function init(g, quests) {
  G = g; QS = quests; U = g.ui; K = U.kit; C = K.C; A = g.activities; D = g.data; U.addScreen('board', screen);
  atlas = new Image(); atlas.decoding = 'async'; atlas.onload = () => U.dirty?.(); atlas.src = new URL('../assets/codex.jpg', import.meta.url).href;
  for (const e of ['marks', 'questDone', 'looks', 'activityRegistered', 'deed']) g.on(e, () => { if (U.screen === 'board') U.dirty(); quests.faceDirty(); });
  return { open: (n, page) => { if (U.isOpen() && U.screen === 'board') { U.close(); return; } if (page) s.page = page; s.thanks = null; U.open('board', n?.pos ? { near: n.pos } : {}); }, paint, state: s };
}
