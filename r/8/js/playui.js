// SwordSlash 27 RPG — playui.js [play]: the shared look of every game mode (made by ui.js, called as game.ui.*).
//   ui.board(id, { pos, yaw, width, title, big, lines, color, bar } | null)  scoreboard that stands still in the world (default: over the arena gate)
//   ui.choose({ title, text, options: [{ id, name, desc, icon, color, enabled }], onPick(id), onCancel? }) / ui.closeChoose()
//   ui.banner(text, { sub, color, ms })   big words standing 4 m ahead of where the player looked, then gone
//   result panel: drawn from 'activityEnd' (score, medal, record, marks, Again / Back to town)
// Nothing here follows the player: every panel is placed once. All panels exist from the start, so their shaders are built behind the loading fade.
export const MEDAL = { gold: '#ffc93c', silver: '#cfd8e2', bronze: '#d08a4e' };
export function createPlayUI(game, ui) {
  const T = game.THREE, K = ui.kit, C = K.C, V = new T.Vector3(), V2 = new T.Vector3(), Q = new T.Quaternion();
  const api = { wantsLaser: false };
  const pick = (v, d) => (v == null ? d : v);

  /* ---------------- boards ---------------- */
  const BW = 1024, BH = 512, boards = new Map(), pool = [];
  const mkBoard = (i) => { const P = ui.addPanel('pboard' + i, BW, BH, 1, { interactive: false, near: 0.85, renderOrder: 19 }); P.setScreen(drawBoard); P.o = null; P.sig = ''; P.wait = 0; return P; };
  for (let i = 0; i < 3; i++) pool.push(mkBoard(i));
  function drawBoard(P) {
    const o = P.o; if (!o) return; const col = o.color || C.gold, lines = o.lines || [], hasBig = o.big != null && o.big !== '', c = P.ctx;
    P.rect(6, 6, BW - 12, BH - 12, 36, 'rgba(18,15,24,0.93)', col, 8);
    const g = c.createLinearGradient(0, 0, 0, 130); g.addColorStop(0, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)'); P.rect(12, 12, BW - 24, 118, 30, g);
    let y = 76; if (o.title) P.text(o.title, BW / 2, y, { size: 72, align: 'center', serif: true, weight: 800, color: col, maxW: BW - 80 });
    const barH = o.bar != null ? 58 : 0, top = o.title ? 132 : 30, bot = BH - 28 - (barH ? barH + 16 : 0), n = lines.length;
    if (hasBig) {
      const h = n ? Math.min(210, (bot - top) * (n > 2 ? 0.42 : 0.58)) : bot - top;
      P.text(o.big, BW / 2, top + h / 2 + 4, { size: Math.min(220, h * 0.98), align: 'center', weight: 900, maxW: BW - 90 });
      y = top + h;
    } else y = top;
    if (n) { const cols = n > 4 ? 2 : 1, rows = Math.ceil(n / cols), lh = Math.min(84, (bot - y) / rows);
      lines.forEach((l, i) => { const t = typeof l === 'string' ? { text: l } : l, k = Math.floor(i / rows), x = cols === 1 ? BW / 2 : BW * (0.25 + 0.5 * k); P.text(t.text, x, y + lh * ((i % rows) + 0.5), { size: Math.min(62, lh * 0.8), align: 'center', color: t.color || C.text, weight: 700, maxW: BW / cols - 60 }); }); }
    if (barH) P.bar(50, BH - 28 - barH, BW - 100, barH, o.bar, col, 'rgba(0,0,0,0.6)');
  }
  function placeBoard(P) {
    const o = P.o, w = o.width || 6, m = P.mesh, a = game.world?.bossArena; m.scale.setScalar(w);
    if (o.pos) m.position.copy(o.pos);
    else if (a) { if (a.gate) { a.gate.getWorldPosition(m.position); m.position.y += 7.4; const dx = a.pos.x - m.position.x, dz = a.pos.z - m.position.z, d = Math.hypot(dx, dz) || 1; m.position.x += dx / d * 1.15; m.position.z += dz / d * 1.15; } else m.position.set(a.pos.x, a.pos.y + 5.5, a.pos.z - a.radius); }
    else { K.headPose(V, Q); const y = K.yawOf(Q); m.position.set(V.x - Math.sin(y) * 6, V.y + 1.3, V.z - Math.cos(y) * 6); }
    let yaw = o.yaw; if (yaw == null) { if (a && !o.pos) V.copy(a.pos); else if (a && game.activities?.inArena) V.copy(a.pos); else K.headPose(V, Q); yaw = Math.atan2(V.x - m.position.x, V.z - m.position.z); }
    m.rotation.set(o.pos ? 0 : 0.16, yaw, 0, 'YXZ');
  }
  api.board = (id, o) => {
    let P = boards.get(id);
    if (!o) { if (P) { P.show(false); P.o = null; P.sig = ''; boards.delete(id); pool.push(P); } return null; }
    let fresh = false;
    if (!P) { P = pool.pop() || mkBoard('x' + boards.size + id); boards.set(id, P); fresh = true; }
    const pos = o.pos ? o.pos.x.toFixed(2) + ',' + o.pos.y.toFixed(2) + ',' + o.pos.z.toFixed(2) : '', place = pos + '|' + o.yaw + '|' + o.width + '|' + game.area;
    const sig = [o.title, o.big, o.color, o.bar == null ? '' : Math.round(o.bar * 100), (o.lines || []).map((l) => (typeof l === 'string' ? l : l.text + l.color)).join('~')].join('|');
    P.o = o; if (fresh || place !== P.place) { P.place = place; placeBoard(P); }
    if (fresh || sig !== P.sig) { P.sig = sig; P.want = true; if (fresh) { P.want = false; P.dirty = true; P.wait = 0.2; } }
    P.show(true); return P;
  };

  /* ---------------- choice cards ---------------- */
  const CW = 1400, CH = 640, cp = ui.addPanel('choose', CW, CH, 1.3, { renderOrder: 22 }); let ch = null, chArm = 0;
  function wrapText(P, s, maxW, size, max) {
    const c = P.ctx; c.font = `600 ${size}px ${K.SANS}`; const out = []; let cur = '';
    for (const w of String(s || '').split(/\s+/)) { const t = cur ? cur + ' ' + w : w; if (c.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; } if (cur) out.push(cur);
    if (out.length > max) { out.length = max; out[max - 1] += '…'; } return out;
  }
  api.wrapText = wrapText;
  cp.setScreen((P) => {
    if (!ch) return; const n = Math.max(1, ch.options.length), gap = 24, w = Math.min(420, (CW - 80 - gap * (n - 1)) / n), x0 = (CW - (w * n + gap * (n - 1))) / 2, h = 420, y = 176;
    P.rect(4, 4, CW - 8, CH - 8, 36, 'rgba(18,15,24,0.96)', 'rgba(240,192,96,0.6)', 5);
    P.text(ch.title || 'Choose', CW / 2, 66, { size: 60, serif: true, weight: 800, color: C.gold, align: 'center', maxW: CW - 260 });
    if (ch.text) P.text(ch.text, CW / 2, 128, { size: 32, color: C.dim, align: 'center', maxW: CW - 120 });
    ch.options.forEach((o, i) => {
      const x = x0 + i * (w + gap), en = o.enabled !== false, col = o.color || C.gold, id = 'pick:' + o.id, hov = en && P.isHover(id);
      const g = P.ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, hov ? '#4a3f5e' : '#2f283b'); g.addColorStop(1, hov ? '#2c253a' : '#1c1823');
      P.rect(x, y, w, h, 28, g, hov ? '#ffffff' : en ? col : '#444', hov ? 8 : 5);
      P.ctx.save(); P.ctx.globalAlpha = en ? 1 : 0.4; const rg = P.ctx.createRadialGradient(x + w / 2, y + 98, 8, x + w / 2, y + 98, 100); rg.addColorStop(0, 'rgba(255,255,255,0.16)'); rg.addColorStop(1, 'rgba(255,255,255,0)'); P.ctx.fillStyle = rg; P.ctx.fillRect(x + 10, y + 10, w - 20, 190); K.drawIcon(P.ctx, o.icon || 'star', x + w / 2, y + 98, 130, col); P.ctx.restore();
      P.text(o.name, x + w / 2, y + 204, { size: 42, weight: 800, align: 'center', color: en ? col : C.faint, maxW: w - 36 });
      wrapText(P, o.desc, w - 48, 29, 5).forEach((l, k) => P.text(l, x + w / 2, y + 252 + k * 35, { size: 29, align: 'center', color: en ? C.text : C.faint }));
      if (en) P.region(id, x, y, w, h, () => pickCard(o.id));
    });
    if (ch.onCancel) P.btn('pick:cancel', CW - 92, 24, 66, 66, '', () => { const f = ch?.onCancel; api.closeChoose(); f?.(); }, { icon: 'x', iconSize: 30, r: 33 });
  });
  function pickCard(id) { if (!ch || chArm > 0) return; const f = ch.onPick; api.closeChoose(); K.sfx('equip'); K.haptic('left', 0.5, 40); K.haptic('right', 0.5, 40); try { f?.(id); } catch (e) { console.warn('[ui.choose]', e); } }
  const placeCards = () => K.placeInFront(cp.mesh, 1.15, -0.1, -0.08);
  const noBanner = () => { bn = null; bp.show(false); };
  api.choose = (o) => { if (!o?.options?.length) return; ui.close(); noBanner(); ch = o; chArm = 0.35; placeCards(); cp.show(true); cp.dirty = true; K.sfx('open'); };   // (a trigger still held from the fight doesn't pick a card)
  api.closeChoose = () => { ch = null; cp.show(false); };

  /* ---------------- banner ---------------- */
  const bp = ui.addPanel('banner', 1400, 360, 3.4, { interactive: false, renderOrder: 18 }); let bn = null;
  bp.setScreen((P) => {
    if (!bn) return; const c = P.ctx, W = P.W, H = P.H, col = bn.color || C.gold;
    const g = c.createLinearGradient(0, 0, W, 0); g.addColorStop(0, 'rgba(12,9,16,0)'); g.addColorStop(0.2, 'rgba(12,9,16,0.82)'); g.addColorStop(0.8, 'rgba(12,9,16,0.82)'); g.addColorStop(1, 'rgba(12,9,16,0)'); c.fillStyle = g; c.fillRect(0, 30, W, H - 60);
    const l = c.createLinearGradient(0, 0, W, 0); l.addColorStop(0, 'rgba(0,0,0,0)'); l.addColorStop(0.5, col); l.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = l; c.fillRect(0, 30, W, 5); c.fillRect(0, H - 35, W, 5);
    P.text(bn.text, W / 2, bn.sub ? 142 : H / 2, { size: 150, serif: true, weight: 900, align: 'center', color: col, maxW: W - 220 });
    if (bn.sub) P.text(bn.sub, W / 2, 268, { size: 60, align: 'center', weight: 700, maxW: W - 260 });
  });
  api.banner = (text, o) => {
    bn = { text, sub: o.sub, color: o.color, t: 0, dur: Math.max(0.6, (o.ms || 2200) / 1000) };
    K.headPose(V, Q); V2.set(0, 0, -1).applyQuaternion(Q); const yaw = K.yawOf(Q), up = Math.max(-0.1, Math.min(0.5, V2.y));
    bp.mesh.position.set(V.x - Math.sin(yaw) * 4, V.y + 0.85 + up * 2, V.z - Math.cos(yaw) * 4); bp.mesh.rotation.set(0, yaw, 0, 'YXZ'); bp.mat.opacity = 0; bp.show(true); bp.dirty = true;
  };

  /* ---------------- result ---------------- */
  const RW = 1100, RH = 760, rp = ui.addPanel('result', RW, RH, 0.98, { renderOrder: 22 }); let res = null, resWait = 0;
  const num = (n) => (Number.isFinite(n) ? (Math.abs(n) >= 1000 ? Math.round(n).toLocaleString('en-US') : String(Math.round(n * 10) / 10)) : String(n));
  rp.setScreen((P) => {
    if (!res) return; const { def, r } = res, k = Math.min(1, res.t / 0.9), win = r.win !== false, medal = MEDAL[r.medal], c = P.ctx, col = medal || (win ? C.gold : '#c9a0a0');
    P.rect(4, 4, RW - 8, RH - 8, 36, 'rgba(18,15,24,0.97)', col, 6);
    const g = c.createRadialGradient(RW / 2, 170, 20, RW / 2, 170, 520); g.addColorStop(0, win ? 'rgba(255,200,90,0.22)' : 'rgba(180,90,90,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0)'); P.rect(8, 8, RW - 16, RH - 16, 32, g);
    P.text(def.name, RW / 2, 58, { size: 38, color: C.dim, align: 'center', weight: 700, maxW: RW - 120 });
    P.text(r.title || (r.win === true ? 'Victory!' : r.win === false ? 'Good fight' : 'Well done!'), RW / 2, 124, { size: 78, serif: true, weight: 900, align: 'center', color: col, maxW: RW - 120 });
    let y = 196; const lines = (r.lines || []).slice(0, 5), hasScore = r.scoreText || Number.isFinite(r.score), left = medal ? 330 : 0, cx = left + (RW - left) / 2;
    if (medal) { const s = 210 * (k < 1 ? 1 + (1 - k) * 0.6 : 1); K.drawIcon(c, 'medal', 200, 320, s, medal); P.text(K.cap(r.medal), 200, 452, { size: 42, weight: 800, align: 'center', color: medal }); }
    if (hasScore) { P.text(r.scoreText || num(k < 1 ? Math.floor(r.score * k) : r.score), cx, y + 62, { size: 118, weight: 900, align: 'center', maxW: RW - left - 80 }); y += 138; }
    if (r.record || r.first) { const w = 380; P.rect(cx - w / 2, y - 4, w, 50, 25, r.record ? '#6b4a12' : 'rgba(255,255,255,0.1)', r.record ? C.gold : null, 3); P.text(r.record ? 'NEW RECORD!' : 'First time on the board', cx, y + 22, { size: 28, weight: 800, align: 'center', color: r.record ? '#ffe08a' : C.dim }); y += 62; }
    else if (res.best != null && hasScore) { P.text('Best: ' + res.best, cx, y + 16, { size: 28, align: 'center', color: C.dim }); y += 44; }
    const room = 596 - y, lh = Math.min(48, room / Math.max(1, lines.length + (r.marks > 0 ? 1.3 : 0)));
    for (const l of lines) { P.text(typeof l === 'string' ? l : l.text, cx, y + lh / 2, { size: Math.min(34, lh * 0.8), align: 'center', color: l.color || C.text, maxW: RW - left - 80 }); y += lh; }
    if (r.marks > 0) { const t = `+${Math.round(r.marks * k)} Ember Marks`; c.font = `800 42px ${K.SANS}`; const w = c.measureText(t).width; y += 8; K.drawIcon(c, 'ember', cx - w / 2 - 14, y + 22, 50); P.text(t, cx + 24, y + 24, { size: 42, align: 'center', weight: 800, color: '#ffb070' }); }
    const away = game.area && game.area !== 'hub', again = r.again !== false, w = again ? 480 : 700;
    if (again) P.btn('res:again', 40, RH - 134, w, 100, r.againText || 'Again', () => { const o = res; hideResult(); game.activities?.start?.(o.def.id, o.opts || {}); }, { primary: true, size: 44 });
    P.btn('res:back', again ? RW - 40 - w : (RW - w) / 2, RH - 134, w, 100, away ? 'Back to town' : 'Close', () => { hideResult(); if (away) home(); }, { size: 40 });
  });
  const hideResult = () => { res = null; rp.show(false); };
  async function home() { try { if (game.activities?.inArena || game.activities?.loadingArena) await game.activities.leave(); else if (game.area !== 'hub') await game.loadArea?.('hub', { force: true }); } catch (e) { console.warn('[ui] home', e); } }
  api.giveUp = () => { const A = game.activities; if (!A) return; A.stop?.('quit'); if (game.area !== 'hub') home(); };
  api.hideResult = hideResult;
  const placeResult = () => K.placeInFront(rp.mesh, 1.0, -0.08, -0.08);
  game.on?.('activityEnd', (e) => {
    api.closeChoose();
    if (!e?.result) return; const r = e.result, b = game.activities?.bestOf?.(e.id + (r.bestKey ? ':' + r.bestKey : ''));
    res = { def: e.def || { name: '' }, opts: e.opts, r, t: 0, step: 0, best: b && Number.isFinite(b.score) ? (r.fmt ? r.fmt(b.score) : num(b.score)) : null };
    resWait = pick(r.delay, 1.1); rp.show(false);
  });
  game.on?.('activityStart', () => { hideResult(); });
  game.on?.('areaLeaving', () => { for (const id of [...boards.keys()]) api.board(id, null); api.closeChoose(); bn = null; bp.show(false); });
  game.on?.('areaChanged', () => { if (res) { resWait = Math.max(resWait, 0.4); rp.show(false); } });
  game.on?.('recentred', () => { if (ch) placeCards(); if (res && rp.visible) placeResult(); });

  /* ---------------- per frame ---------------- */
  api.update = (dt) => {
    for (const P of boards.values()) { if (P.wait > 0) P.wait -= dt; if (P.want && P.wait <= 0) { P.want = false; P.dirty = true; P.wait = 0.2; } }   // at most 5 new pictures a second
    if (chArm > 0) chArm -= dt;
    if (ch) { K.headPose(V, Q); if (V.distanceTo(cp.mesh.position) > 3) { placeCards(); } }   // left behind (dodged away from it): put it in front once more
    if (bn) { bn.t += dt; const a = Math.min(1, bn.t / 0.16), z = Math.min(1, Math.max(0, (bn.dur - bn.t) / 0.4)); bp.mat.opacity = Math.min(a, z); bp.mesh.scale.setScalar(1 + (1 - a) * 0.35); if (bn.t >= bn.dur) { bn = null; bp.show(false); } }
    if (res) {
      if (resWait > 0) { if (!K.deathShown && !game.loading) resWait -= dt; if (resWait <= 0) { ui.close(); noBanner(); placeResult(); rp.show(true); rp.dirty = true; K.sfx(res.r.win === false ? 'open' : 'victory'); K.haptic('left', 0.6, 90); K.haptic('right', 0.6, 90); } }
      else { if (res.t < 1) { res.t += dt; const s = Math.floor(res.t * 14); if (s !== res.step) { res.step = s; rp.dirty = true; if (res.t < 0.9 && s % 2) K.sfx('hover', { vol: 0.4 }); } if (res.t >= 1) { rp.dirty = true; if (res.r.medal || res.r.record) { K.sfx('toast'); K.haptic('left', 0.8, 60); K.haptic('right', 0.8, 60); } } }
        K.headPose(V, Q); if (V.distanceTo(rp.mesh.position) > 4.5) { if (game.area === 'hub') hideResult(); else placeResult(); } }
    }
    api.wantsLaser = !!ch || rp.visible;
  };
  api._state = () => ({ boards: [...boards.keys()], choose: ch && ch.options.map((o) => o.id), banner: bn?.text, result: res && res.r });
  return api;
}
