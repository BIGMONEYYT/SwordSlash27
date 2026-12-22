// ui.js — VR UI toolkit + all game panels.  (Helper 3)
// World-space panels drawn on CanvasTexture; laser pointer from either hand (trigger = click, stick = scroll);
// wrist HUD, backpack (reach behind your head + grip), shops, forge, Rift Gate, social / party / trade / duel, toasts, banners.
// Public: ui.open(screen, opts) / ui.close() / ui.isOpen / ui.toast(text, kind) / ui.wantsInput(hand) / ui.inBackpackZone(hand)
//         ui.openShop(role|npc) / ui.openForge() / ui.openGate() / ui.openSocial() / ui.openTrade() / ui.panels / ui._click(id) (tests)
let game = null, T = null;

/* ================= theme ================= */
export const RARITY_COLORS = { common: '#c9c9c9', uncommon: '#5fd35f', rare: '#4aa3ff', epic: '#b765ff', legendary: '#ffb52e' };
const C = {
  bg: 'rgba(18,15,24,0.985)', bg2: '#221d2b', card: '#2a2434', cardHi: '#3a3247', line: '#4a4058', text: '#f4ecdc', dim: '#b3a9c0', faint: '#7d748a',
  gold: '#f0c060', goldDark: '#6b4a12', red: '#ff5a5a', green: '#5fdc7a', blue: '#5fb0ff', hp: '#e8484f', hpBg: '#3b1d22', xp: '#f0c060', xpBg: '#3a3020',
};
const SANS = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif', SERIF = 'Georgia, "Noto Serif", "Times New Roman", serif';
const rc = (r) => RARITY_COLORS[r] || C.text;
const cap = (s) => (s ? String(s)[0].toUpperCase() + String(s).slice(1) : '');
const fmt = (n) => (Math.abs(n) >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : String(Math.round(n)));

/* ================= Panel ================= */
class Panel {
  constructor(name, pxW, pxH, meters, opts = {}) {
    this.name = name; this.W = pxW; this.H = pxH; this.mw = meters; this.mh = meters * pxH / pxW;
    this.canvas = document.createElement('canvas'); this.canvas.width = pxW; this.canvas.height = pxH;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new T.CanvasTexture(this.canvas); this.tex.colorSpace = T.SRGBColorSpace;
    this.tex.generateMipmaps = true; this.tex.minFilter = T.LinearMipmapLinearFilter; this.tex.magFilter = T.LinearFilter;
    this.tex.anisotropy = Math.min(8, game.renderer?.capabilities?.getMaxAnisotropy?.() || 1);
    this.mat = new T.MeshBasicMaterial({ map: this.tex, transparent: true, alphaTest: 0.04, toneMapped: false, depthWrite: true, side: T.FrontSide, fog: false });
    this.mesh = new T.Mesh(new T.PlaneGeometry(this.mw, this.mh), this.mat);
    this.mesh.renderOrder = opts.renderOrder ?? 20; this.mesh.visible = false; this.mesh.name = 'ui:' + name; this.mesh.frustumCulled = false;
    if (opts.onTop) { this.mat.depthTest = false; this.mat.depthWrite = false; this.mesh.renderOrder = 30; }
    this.interactive = opts.interactive !== false;
    this.widgets = []; this.hover = new Set(); this.dirty = true; this.screen = null; this.onScroll = null; this.confirm = null;
  }
  get visible() { return this.mesh.visible; }
  show(v = true) { if (this.mesh.visible !== v) { this.mesh.visible = v; if (v) this.dirty = true; } }
  setScreen(fn) { this.screen = fn; this.dirty = true; }
  redraw() {
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.W, this.H);
    this.widgets.length = 0; this.onScroll = null;
    try { this.screen?.(this); } catch (err) { console.warn('[ui] draw', this.name, err); }
    this.tex.needsUpdate = true; this.dirty = false;
  }
  widgetAt(x, y) { for (let i = this.widgets.length - 1; i >= 0; i--) { const w = this.widgets[i]; if (x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) return w; } return null; }
  isHover(id) { return this.hover.has(id); }
  // ---- drawing primitives ----
  path(x, y, w, h, r) { const c = this.ctx; r = Math.min(r, w / 2, h / 2); c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  rect(x, y, w, h, r, fill, stroke, lw = 2) { const c = this.ctx; this.path(x, y, w, h, r); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); } }
  text(s, x, y, o = {}) {
    const c = this.ctx; let size = o.size || 30; const font = (sz) => `${o.weight || 600} ${sz}px ${o.serif ? SERIF : SANS}`;
    s = String(s); c.font = font(size);
    if (o.maxW) { while (size > 16 && c.measureText(s).width > o.maxW) { size -= 2; c.font = font(size); } if (c.measureText(s).width > o.maxW) { while (s.length > 2 && c.measureText(s + '…').width > o.maxW) s = s.slice(0, -1); s += '…'; } }
    c.textAlign = o.align || 'left'; c.textBaseline = o.base || 'middle';
    if (o.shadow !== false) { c.shadowColor = 'rgba(0,0,0,0.6)'; c.shadowBlur = 4; c.shadowOffsetY = 2; }
    c.fillStyle = o.color || C.text; c.fillText(s, x, y); c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
    return c.measureText(s).width;
  }
  bar(x, y, w, h, frac, color, bg, label) {
    frac = Math.max(0, Math.min(1, frac || 0)); this.rect(x, y, w, h, h / 2, bg || '#000a');
    if (frac > 0) { const c = this.ctx; const g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, shade(color, 30)); g.addColorStop(1, color); this.rect(x, y, Math.max(h, w * frac), h, h / 2, g); }
    this.rect(x, y, w, h, h / 2, null, 'rgba(255,255,255,0.18)', 2);
    if (label) this.text(label, x + w / 2, y + h / 2 + 1, { size: Math.min(30, h * 0.72), align: 'center', weight: 700 });
  }
  region(id, x, y, w, h, onClick, opts = {}) { this.widgets.push({ id, x, y, w, h, onClick, opts }); return this.hover.has(id); }
  btn(id, x, y, w, h, label, onClick, o = {}) {
    const en = o.enabled !== false; let lab = label;
    const confirming = o.confirm && this.confirm && this.confirm.id === id && performance.now() - this.confirm.t < 3500;
    if (confirming) lab = o.confirmLabel || 'Tap again';
    const hov = en && this.hover.has(id);
    let fill = o.primary ? (hov ? '#ffd47c' : C.gold) : o.danger ? (hov ? '#c24848' : '#8e3535') : o.active ? (hov ? '#5a4a28' : '#4a3d22') : (hov ? C.cardHi : C.card);
    if (confirming) fill = hov ? '#e05555' : '#c24242';
    if (!en) fill = '#25212b';
    this.rect(x, y, w, h, o.r ?? 14, fill, o.active ? C.gold : hov ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.12)', o.active || hov ? 3 : 2);
    const col = !en ? C.faint : o.primary && !confirming ? '#2b1c06' : C.text;
    if (o.icon) { const s = o.iconSize || h * 0.6; drawIcon(this.ctx, o.icon, x + (lab ? h * 0.55 : w / 2), y + h / 2, s, o.iconColor || col); }
    if (lab) this.text(lab, o.icon ? x + h * 0.95 : x + w / 2, y + h / 2 + 1, { size: o.size || Math.min(32, h * 0.46), align: o.icon ? 'left' : 'center', color: col, weight: 700, maxW: w - (o.icon ? h : 16), shadow: !o.primary });
    if (en) this.widgets.push({ id, x, y, w, h, onClick: () => {
      if (o.confirm && !confirming) { this.confirm = { id, t: performance.now() }; return; }
      this.confirm = null; onClick?.();
    }, opts: o });
    return hov;
  }
  panelBg(title, opts = {}) {
    const c = this.ctx; this.rect(4, 4, this.W - 8, this.H - 8, 28, C.bg, 'rgba(240,192,96,0.55)', 4);
    const g = c.createLinearGradient(0, 0, 0, 90); g.addColorStop(0, 'rgba(240,192,96,0.16)'); g.addColorStop(1, 'rgba(240,192,96,0)');
    this.rect(6, 6, this.W - 12, 84, 26, g);
    if (title) this.text(title, 34, 48, { size: 44, serif: true, weight: 700, color: C.gold, maxW: opts.titleW || 420 });
    if (opts.close !== false) this.btn('close', this.W - 82, 16, 62, 62, '', () => ui.close(), { icon: 'x', iconSize: 30, r: 31 });
  }
  tabs(list, cur, onPick, x, y, h = 58) {
    for (const t of list) {
      const w = t.w || Math.max(120, this.ctx.measureText(t.label).width + 60);
      this.btn('tab:' + t.id, x, y, w, h, t.label, () => onPick(t.id), { active: cur === t.id, size: 28, icon: t.icon, iconSize: 28 });
      x += w + 10;
    }
  }
  scrollArrows(id, x, y, page, pages, onPage) {
    this.btn(id + ':up', x, y, 70, 56, '', () => onPage(Math.max(0, page - 1)), { icon: 'up', enabled: page > 0, iconSize: 30 });
    this.text(`${page + 1} / ${Math.max(1, pages)}`, x + 115, y + 29, { size: 26, align: 'center', color: C.dim });
    this.btn(id + ':dn', x + 160, y, 70, 56, '', () => onPage(Math.min(pages - 1, page + 1)), { icon: 'down', enabled: page < pages - 1, iconSize: 30 });
    this.onScroll = (d) => { const np = Math.max(0, Math.min(pages - 1, page + d)); if (np !== page) { onPage(np); return true; } return false; };
  }
}
function shade(hex, amt) {
  if (!hex || hex[0] !== '#') return hex; let n = parseInt(hex.slice(1), 16); let r = (n >> 16) + amt, g = ((n >> 8) & 255) + amt, b = (n & 255) + amt;
  r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b)); return `rgb(${r},${g},${b})`;
}

/* ================= procedural icons ================= */
function metalGrad(c, y0, y1) { const g = c.createLinearGradient(-8, y0, 8, y1); g.addColorStop(0, '#ffffff'); g.addColorStop(0.45, '#c8d2dc'); g.addColorStop(1, '#7d8894'); return g; }
export function drawIcon(c, kind, cx, cy, size, color = '#fff', rarity) {
  c.save(); c.translate(cx, cy); const s = size / 100; c.scale(s, s); c.lineJoin = 'round'; c.lineCap = 'round';
  const gold = '#d9a441', wood = '#7a4b2a', dark = '#2a2026';
  const hilt = (gy, gw, gripLen, pommel = 6) => {
    c.fillStyle = gold; c.fillRect(-gw / 2, gy - 4, gw, 8); c.fillStyle = wood; c.fillRect(-4.5, gy + 4, 9, gripLen);
    c.strokeStyle = '#4b2c17'; c.lineWidth = 1.5; for (let i = gy + 8; i < gy + 4 + gripLen; i += 5) { c.beginPath(); c.moveTo(-4.5, i); c.lineTo(4.5, i - 2); c.stroke(); }
    c.fillStyle = gold; c.beginPath(); c.arc(0, gy + 6 + gripLen, pommel, 0, 7); c.fill();
  };
  const blade = (w, top, bot, tipLen) => { c.fillStyle = metalGrad(c, top, bot); c.beginPath(); c.moveTo(-w / 2, bot); c.lineTo(-w / 2, top + tipLen); c.lineTo(0, top); c.lineTo(w / 2, top + tipLen); c.lineTo(w / 2, bot); c.closePath(); c.fill(); c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 1.5; c.stroke(); c.strokeStyle = 'rgba(255,255,255,0.6)'; c.beginPath(); c.moveTo(0, top + tipLen); c.lineTo(0, bot - 2); c.stroke(); };
  const diag = () => c.rotate(Math.PI / 4);
  switch (kind) {
    case 'sword': diag(); blade(13, -46, 14, 12); hilt(18, 34, 18); break;
    case 'greatsword': diag(); blade(19, -50, 16, 14); hilt(20, 44, 22, 7); break;
    case 'dagger': diag(); blade(14, -30, 6, 12); hilt(10, 26, 14, 5); break;
    case 'rapier': diag(); blade(5, -50, 12, 6); c.strokeStyle = gold; c.lineWidth = 3; c.beginPath(); c.arc(0, 20, 13, Math.PI * 0.1, Math.PI * 1.1); c.stroke(); hilt(16, 26, 18, 6); break;
    case 'katana': {
      diag(); c.fillStyle = metalGrad(c, -48, 12); c.beginPath(); c.moveTo(-4, 14); c.quadraticCurveTo(-8, -20, 2, -50); c.quadraticCurveTo(4, -22, 5, 14); c.closePath(); c.fill(); c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = gold; c.beginPath(); c.ellipse(0, 17, 10, 4, 0, 0, 7); c.fill(); c.fillStyle = '#1d1a22'; c.fillRect(-4, 20, 8, 26); c.strokeStyle = '#d8d0c0'; c.lineWidth = 1.2; for (let i = 22; i < 46; i += 5) { c.beginPath(); c.moveTo(-4, i); c.lineTo(4, i + 3); c.moveTo(4, i); c.lineTo(-4, i + 3); c.stroke(); } break;
    }
    case 'spear': diag(); c.fillStyle = wood; c.fillRect(-3, -28, 6, 78); c.fillStyle = metalGrad(c, -50, -24); c.beginPath(); c.moveTo(0, -52); c.quadraticCurveTo(10, -36, 0, -22); c.quadraticCurveTo(-10, -36, 0, -52); c.fill(); c.stroke(); c.fillStyle = gold; c.fillRect(-4.5, -24, 9, 5); break;
    case 'axe': diag(); c.fillStyle = wood; c.fillRect(-3.5, -38, 7, 86); c.fillStyle = metalGrad(c, -40, -6); c.beginPath(); c.moveTo(2, -34); c.quadraticCurveTo(34, -44, 30, -20); c.quadraticCurveTo(34, 2, 2, -10); c.closePath(); c.fill(); c.strokeStyle = 'rgba(0,0,0,0.4)'; c.lineWidth = 1.5; c.stroke(); c.fillStyle = '#9aa5b1'; c.beginPath(); c.moveTo(-3, -30); c.lineTo(-14, -24); c.lineTo(-3, -16); c.fill(); break;
    case 'mace': diag(); c.fillStyle = wood; c.fillRect(-3.5, -20, 7, 66); c.fillStyle = metalGrad(c, -48, -14); c.beginPath(); c.arc(0, -30, 14, 0, 7); c.fill(); break;
    case 'armor': {
      const g = c.createLinearGradient(-40, -40, 40, 40); g.addColorStop(0, '#f2f5f8'); g.addColorStop(0.5, '#b9c3cd'); g.addColorStop(1, '#6f7a86');
      c.fillStyle = g; c.beginPath(); c.moveTo(-26, -34); c.lineTo(-10, -38); c.quadraticCurveTo(0, -30, 10, -38); c.lineTo(26, -34); c.lineTo(42, -22); c.lineTo(34, -2); c.lineTo(26, -8); c.lineTo(24, 30); c.quadraticCurveTo(0, 44, -24, 30); c.lineTo(-26, -8); c.lineTo(-34, -2); c.lineTo(-42, -22); c.closePath(); c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 2.5; c.stroke(); c.strokeStyle = color; c.lineWidth = 3; c.beginPath(); c.moveTo(0, -30); c.lineTo(0, 36); c.moveTo(-22, 8); c.quadraticCurveTo(0, 16, 22, 8); c.stroke(); break;
    }
    case 'crystal': {
      const col = color; c.fillStyle = col; c.beginPath(); c.moveTo(0, -46); c.lineTo(26, -14); c.lineTo(18, 34); c.lineTo(0, 46); c.lineTo(-18, 34); c.lineTo(-26, -14); c.closePath(); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.45)'; c.beginPath(); c.moveTo(0, -46); c.lineTo(-26, -14); c.lineTo(-6, -8); c.closePath(); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.22)'; c.beginPath(); c.moveTo(0, -46); c.lineTo(-6, -8); c.lineTo(10, -8); c.lineTo(26, -14); c.closePath(); c.fill();
      c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.moveTo(26, -14); c.lineTo(18, 34); c.lineTo(0, 46); c.lineTo(10, -8); c.closePath(); c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 2; c.beginPath(); c.moveTo(0, -46); c.lineTo(26, -14); c.lineTo(18, 34); c.lineTo(0, 46); c.lineTo(-18, 34); c.lineTo(-26, -14); c.closePath(); c.stroke(); break;
    }
    case 'coin': { const g = c.createRadialGradient(-12, -12, 4, 0, 0, 44); g.addColorStop(0, '#fff1b0'); g.addColorStop(0.6, '#f0c060'); g.addColorStop(1, '#a8741c'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 42, 0, 7); c.fill(); c.strokeStyle = '#8a5a12'; c.lineWidth = 5; c.beginPath(); c.arc(0, 0, 30, 0, 7); c.stroke(); c.fillStyle = '#8a5a12'; c.font = '900 40px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('E', 0, 3); break; }
    case 'heart': c.fillStyle = color; c.beginPath(); c.moveTo(0, 36); c.bezierCurveTo(-60, -6, -24, -52, 0, -20); c.bezierCurveTo(24, -52, 60, -6, 0, 36); c.fill(); break;
    case 'lock': c.strokeStyle = color; c.lineWidth = 10; c.beginPath(); c.arc(0, -10, 20, Math.PI, 0); c.lineTo(20, 4); c.moveTo(-20, 4); c.lineTo(-20, -10); c.stroke(); c.fillStyle = color; c.fillRect(-30, 0, 60, 44); c.fillStyle = dark; c.beginPath(); c.arc(0, 18, 7, 0, 7); c.fill(); c.fillRect(-3, 18, 6, 14); break;
    case 'star': c.fillStyle = color; c.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 20 : 46, a = i * Math.PI / 5 - Math.PI / 2; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); c.fill(); break;
    case 'x': c.strokeStyle = color; c.lineWidth = 14; c.beginPath(); c.moveTo(-30, -30); c.lineTo(30, 30); c.moveTo(30, -30); c.lineTo(-30, 30); c.stroke(); break;
    case 'up': c.fillStyle = color; c.beginPath(); c.moveTo(0, -30); c.lineTo(36, 24); c.lineTo(-36, 24); c.closePath(); c.fill(); break;
    case 'down': c.fillStyle = color; c.beginPath(); c.moveTo(0, 30); c.lineTo(36, -24); c.lineTo(-36, -24); c.closePath(); c.fill(); break;
    case 'plus': c.strokeStyle = color; c.lineWidth = 14; c.beginPath(); c.moveTo(0, -32); c.lineTo(0, 32); c.moveTo(-32, 0); c.lineTo(32, 0); c.stroke(); break;
    case 'minus': c.strokeStyle = color; c.lineWidth = 14; c.beginPath(); c.moveTo(-32, 0); c.lineTo(32, 0); c.stroke(); break;
    case 'bag': c.fillStyle = '#8a5a32'; c.beginPath(); c.moveTo(-34, -6); c.quadraticCurveTo(-38, 40, 0, 42); c.quadraticCurveTo(38, 40, 34, -6); c.closePath(); c.fill(); c.fillStyle = '#a8703e'; c.fillRect(-36, -22, 72, 22); c.strokeStyle = '#5a361a'; c.lineWidth = 6; c.beginPath(); c.arc(0, -24, 18, Math.PI, 0); c.stroke(); c.fillStyle = gold; c.fillRect(-6, -6, 12, 12); break;
    case 'person': c.fillStyle = color; c.beginPath(); c.arc(0, -22, 18, 0, 7); c.fill(); c.beginPath(); c.moveTo(-34, 40); c.quadraticCurveTo(-34, 2, 0, 2); c.quadraticCurveTo(34, 2, 34, 40); c.closePath(); c.fill(); break;
    case 'party': c.fillStyle = color; for (const [dx, sc] of [[-22, 0.75], [22, 0.75], [0, 1]]) { c.save(); c.translate(dx, sc < 1 ? 4 : 0); c.scale(sc, sc); c.beginPath(); c.arc(0, -22, 16, 0, 7); c.fill(); c.beginPath(); c.moveTo(-30, 36); c.quadraticCurveTo(-30, 0, 0, 0); c.quadraticCurveTo(30, 0, 30, 36); c.closePath(); c.fill(); c.restore(); } break;
    case 'swords': for (const r of [Math.PI / 4, -Math.PI / 4]) { c.save(); c.rotate(r); c.fillStyle = metalGrad(c, -44, 14); c.fillRect(-5, -44, 10, 56); c.fillStyle = gold; c.fillRect(-14, 12, 28, 6); c.fillStyle = wood; c.fillRect(-4, 18, 8, 18); c.restore(); } break;
    case 'trade': c.strokeStyle = color; c.lineWidth = 9; c.beginPath(); c.moveTo(-34, -14); c.lineTo(30, -14); c.moveTo(16, -28); c.lineTo(32, -14); c.lineTo(16, 0); c.moveTo(34, 16); c.lineTo(-30, 16); c.moveTo(-16, 2); c.lineTo(-32, 16); c.lineTo(-16, 30); c.stroke(); break;
    case 'gear': c.fillStyle = color; c.beginPath(); for (let i = 0; i < 16; i++) { const r = i % 2 ? 30 : 42, a = i * Math.PI / 8; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); c.fill(); c.fillStyle = dark; c.beginPath(); c.arc(0, 0, 13, 0, 7); c.fill(); break;
    case 'stats': c.fillStyle = color; c.fillRect(-36, 6, 16, 32); c.fillRect(-8, -14, 16, 52); c.fillRect(20, -36, 16, 74); break;
    case 'hammer': c.rotate(-Math.PI / 4); c.fillStyle = wood; c.fillRect(-4, -14, 8, 58); c.fillStyle = metalGrad(c, -40, -12); c.fillRect(-26, -38, 52, 24); break;
    case 'portal': { const g = c.createRadialGradient(0, 0, 4, 0, 0, 46); g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, '#b98aff'); g.addColorStop(1, 'rgba(90,40,200,0)'); c.fillStyle = g; c.beginPath(); c.ellipse(0, 0, 32, 46, 0, 0, 7); c.fill(); c.strokeStyle = gold; c.lineWidth = 6; c.beginPath(); c.ellipse(0, 0, 34, 48, 0, 0, 7); c.stroke(); break; }
    case 'skull': c.fillStyle = color; c.beginPath(); c.arc(0, -8, 32, Math.PI * 0.85, Math.PI * 2.15); c.lineTo(16, 34); c.lineTo(-16, 34); c.closePath(); c.fill(); c.fillStyle = dark; c.beginPath(); c.arc(-12, -6, 9, 0, 7); c.arc(12, -6, 9, 0, 7); c.fill(); break;
    default: c.fillStyle = color; c.beginPath(); c.arc(0, 0, 30, 0, 7); c.fill();
  }
  c.restore();
}
function iconFor(d) { if (!d) return 'x'; if (d.kind === 'armor') return 'armor'; const t = d.type || 'sword'; return ['sword', 'greatsword', 'dagger', 'rapier', 'katana', 'spear', 'axe', 'mace'].includes(t) ? t : (/spear|lance|glaive|halberd/.test(t) ? 'spear' : /axe/.test(t) ? 'axe' : /dagger|knife/.test(t) ? 'dagger' : 'sword'); }
const CRYSTAL_COL = { common: '#d8d8d8', uncommon: '#6fe36f', rare: '#58b0ff', legendary: '#ffbe3c' };

/* ================= state ================= */
const st = {
  screen: null, tab: 'items', sel: null, page: 0, filter: 'all', shop: null, shopTab: 'buy', forgeTab: 'salvage', forgeSel: null, forgeCrystal: null,
  tradeSel: new Set(), tradeMoney: 0, tradePage: 0, socialPage: 0, upgPage: 0,
};
const panels = {}; const panelList = [];
const pointers = {};
const toasts = [];
let main = null, hud = null, toastP = null, banner = null, bossP = null, deathP = null, popup = null, prompt = null;
let followers = [];      // lazily-follow-the-head panels {panel, dist, dy, dx}
let bannerT = 0, hudSig = '', hudT = 0, bossT = 0, bossInfo = null, promptT = 0, promptTarget = null, deathShown = false;
let zoneIn = { left: false, right: false };
let mouse = null;
const _v = new Array(8), _o = {}, _q = {}, _m = {};
const ui = {};

function input() { return game.input || {}; }
function data() { return game.data || {}; }
function E() { return game.economy; }
function S() { return game.state || {}; }
function xpToNext(l) { return data().xpToNext ? data().xpToNext(l) : Math.round(100 * Math.pow(1.25, l - 1)); }
function playerHp() { const p = game.player || {}; const max = p.maxHp || (100 + (E()?.armorHp?.() || 0)); return { hp: p.hp ?? max, max }; }
function sfx(n, o) { game.audio?.play?.(n, o); }
function haptic(hand, i, ms) { try { game.input?.haptic?.(hand, i, ms); } catch (_) {} }
function toast(text, kind) { ui.toast(text, kind); }

/* ================= head / placement helpers ================= */
function headPose(pos, quat) {
  const h = input().head;
  if (h?.pos && h?.quat) { pos.copy(h.pos); quat.copy(h.quat); } else { game.camera.getWorldPosition(pos); game.camera.getWorldQuaternion(quat); }
}
function yawOf(q) { _v[0].set(0, 0, -1).applyQuaternion(q); return Math.atan2(-_v[0].x, -_v[0].z); }
function placeInFront(mesh, dist, dy = 0, pitch = 0) {
  headPose(_o.hp, _q.hq); const yaw = yawOf(_q.hq);
  mesh.position.set(_o.hp.x - Math.sin(yaw) * dist, _o.hp.y + dy, _o.hp.z - Math.cos(yaw) * dist);
  mesh.rotation.set(pitch, yaw, 0, 'YXZ');
}

/* ================= screens ================= */
function scr_backpack(P) {
  P.panelBg('Backpack', { titleW: 260 });
  P.tabs([{ id: 'items', label: 'Items', icon: 'bag' }, { id: 'crystals', label: 'Crystals', icon: 'crystal' }, { id: 'stats', label: 'Stats', icon: 'stats' }, { id: 'social', label: 'Party', icon: 'party' }, { id: 'settings', label: '', icon: 'gear', w: 70 }],
    st.tab, (t) => { st.tab = t; st.page = 0; }, 300, 18);
  if (st.tab === 'items') drawItems(P);
  else if (st.tab === 'crystals') drawCrystals(P);
  else if (st.tab === 'stats') drawStats(P);
  else if (st.tab === 'social') drawSocial(P, 100);
  else drawSettings(P);
}

function itemCell(P, id, x, y, s, e, d, o = {}) {
  const hov = P.region(id, x, y, s, s, o.onClick);
  const col = rc(d.rarity); const sel = o.selected;
  const c = P.ctx; const g = c.createLinearGradient(x, y, x, y + s); g.addColorStop(0, sel ? '#3d3450' : hov ? '#352e44' : '#2a2434'); g.addColorStop(1, sel ? '#2c2540' : '#1d1924');
  P.rect(x, y, s, s, 16, g, sel ? '#ffffff' : col, sel ? 5 : 3);
  if (d.rarity !== 'common') { const rg = c.createRadialGradient(x + s / 2, y + s / 2, 4, x + s / 2, y + s / 2, s * 0.55); rg.addColorStop(0, col + '55'); rg.addColorStop(1, col + '00'); c.fillStyle = rg; c.fillRect(x + 4, y + 4, s - 8, s - 8); }
  drawIcon(c, iconFor(d), x + s / 2, y + s / 2 + 2, s * 0.78, col);
  if (e?.upg) P.text('+' + e.upg, x + 10, y + 22, { size: 24, color: C.gold, weight: 800 });
  const lvOk = (d.level || 1) <= (S().level || 1);
  P.text('Lv' + (d.level || 1), x + s - 8, y + s - 18, { size: 22, align: 'right', color: lvOk ? C.dim : C.red, weight: 700 });
  if (o.equipped) { P.rect(x + s - 40, y + 6, 34, 30, 8, C.green); P.text('E', x + s - 23, y + 22, { size: 22, align: 'center', color: '#0b2a12', weight: 900, shadow: false }); }
  if (o.badge) { P.rect(x + 6, y + s - 36, s - 12, 30, 8, 'rgba(0,0,0,0.65)'); P.text(o.badge, x + s / 2, y + s - 21, { size: 22, align: 'center', color: o.badgeColor || C.gold, weight: 700 }); }
  if (o.dim) { P.rect(x, y, s, s, 16, 'rgba(10,8,14,0.6)'); }
  return hov;
}

function drawItems(P) {
  const eco = E(); if (!eco) { P.text('Economy not loaded', 40, 200); return; }
  P.tabs([{ id: 'all', label: 'All', w: 110 }, { id: 'weapon', label: 'Weapons', w: 170 }, { id: 'armor', label: 'Armor', w: 140 }], st.filter, (f) => { st.filter = f; st.page = 0; }, 24, 100, 50);
  const list = eco.inventoryList(st.filter === 'all' ? null : (d) => d.kind === st.filter);
  const cols = 4, rows = 4, s = 132, gap = 10, x0 = 24, y0 = 162, per = cols * rows;
  const pages = Math.max(1, Math.ceil(list.length / per)); st.page = Math.min(st.page, pages - 1);
  if (!st.sel || !eco.entry(st.sel)) st.sel = list[0]?.entry.uid || null;
  for (let i = 0; i < per; i++) {
    const it = list[st.page * per + i]; const x = x0 + (i % cols) * (s + gap), y = y0 + Math.floor(i / cols) * (s + gap);
    if (!it) { P.rect(x, y, s, s, 16, 'rgba(255,255,255,0.03)', 'rgba(255,255,255,0.07)', 2); continue; }
    itemCell(P, 'cell:' + it.entry.uid, x, y, s, it.entry, it.def, { selected: st.sel === it.entry.uid, equipped: eco.isEquipped(it.entry.uid), onClick: () => { st.sel = it.entry.uid; sfx('click'); } });
  }
  P.text(`${list.length} item${list.length === 1 ? '' : 's'}`, x0, 742, { size: 26, color: C.dim });
  P.scrollArrows('inv', 330, 714, st.page, pages, (p) => { st.page = p; });
  // details
  const e = eco.entry(st.sel); detailsCard(P, 598, 100, 578, 680, e, 'inv');
}

function statLines(e, d) {
  const eco = E(); const out = [];
  if (d.kind === 'armor') out.push(['Health', '+' + eco.itemHp(e), C.green]);
  else { out.push(['Damage', String(eco.itemDmg(e)), C.red]); const wt = data().WEAPON_TYPES?.[d.type]; out.push(['Grip', (wt?.hands || d.hands) === 2 ? 'Two-handed' : 'One-handed', C.text]); }
  return out;
}
function detailsCard(P, x, y, w, h, e, ctx) {
  const eco = E(); P.rect(x, y, w, h, 20, C.bg2, 'rgba(255,255,255,0.1)', 2);
  if (!e) { P.text('Your backpack is empty', x + w / 2, y + h / 2, { size: 30, align: 'center', color: C.dim }); return; }
  const d = eco.def(e); const col = rc(d.rarity);
  const c = P.ctx; const rg = c.createRadialGradient(x + 100, y + 105, 10, x + 100, y + 105, 100); rg.addColorStop(0, col + '66'); rg.addColorStop(1, col + '00'); c.fillStyle = rg; c.fillRect(x + 10, y + 10, 190, 190);
  P.rect(x + 22, y + 22, 160, 160, 18, null, col, 4);
  drawIcon(c, iconFor(d), x + 102, y + 104, 140, col);
  P.text(d.name + (e.upg ? ` +${e.upg}` : ''), x + 200, y + 50, { size: 38, color: col, weight: 800, maxW: w - 220, serif: true });
  P.text(`${cap(d.rarity)} ${d.kind === 'armor' ? 'Armor' : cap(d.type)}`, x + 200, y + 96, { size: 28, color: C.dim });
  const lvOk = (d.level || 1) <= (S().level || 1);
  P.text(`Requires level ${d.level || 1}`, x + 200, y + 138, { size: 28, color: lvOk ? C.text : C.red, weight: 700 });
  if (eco.isEquipped(e.uid)) { P.rect(x + 200, y + 160, 150, 36, 10, '#1f4a2a', C.green, 2); P.text('EQUIPPED', x + 275, y + 179, { size: 22, align: 'center', color: C.green, weight: 800 }); }
  let yy = y + 230;
  for (const [k, v, col2] of statLines(e, d)) { P.text(k, x + 30, yy, { size: 30, color: C.dim }); P.text(v, x + w - 30, yy, { size: 34, align: 'right', color: col2, weight: 800 }); yy += 50; }
  const mx = eco.maxUpgrades(e);
  P.text('Upgrades', x + 30, yy, { size: 30, color: C.dim }); P.text(`${e.upg} / ${mx}`, x + w - 30, yy, { size: 30, align: 'right', weight: 700 }); yy += 34;
  const pw = (w - 60 - (mx - 1) * 5) / mx; for (let i = 0; i < mx; i++) P.rect(x + 30 + i * (pw + 5), yy, pw, 14, 5, i < e.upg ? C.gold : 'rgba(255,255,255,0.12)'); yy += 46;
  P.text('Sell value', x + 30, yy, { size: 30, color: C.dim }); drawIcon(c, 'coin', x + w - 130, yy, 30); P.text(fmt(eco.sellPrice(e)), x + w - 30, yy, { size: 30, align: 'right', color: C.gold, weight: 700 }); yy += 46;
  const sy = eco.salvageYield(e); if (sy) { P.text('Salvages to', x + 30, yy, { size: 30, color: C.dim }); drawIcon(c, 'crystal', x + w - 200, yy, 30, CRYSTAL_COL[sy.tier]); P.text(`${sy.count} ${cap(sy.tier)}`, x + w - 30, yy, { size: 28, align: 'right', color: CRYSTAL_COL[sy.tier], weight: 700 }); }
  if (ctx !== 'inv') return;
  const by = y + h - 84, eq = eco.isEquipped(e.uid);
  P.btn('equip', x + 20, by, 220, 66, eq ? 'Equipped' : lvOk ? 'Equip' : `Need Lv ${d.level}`, () => { eco.equip(e.uid); }, { primary: !eq && lvOk, enabled: !eq && lvOk, size: 32 });
  P.btn('salvage', x + 252, by, 160, 66, 'Salvage', () => { eco.salvage(e.uid); }, { enabled: !eq, confirm: true, size: 28 });
  P.btn('drop', x + 424, by, 134, 66, 'Drop', () => { eco.removeItem(e.uid); sfx('close'); }, { enabled: !eq, confirm: true, danger: true, size: 28 });
}

function drawCrystals(P) {
  const cr = S().crystals || {}; const tiers = ['common', 'uncommon', 'rare', 'legendary'];
  ['weapon', 'armor'].forEach((kind, r) => {
    const y = 110 + r * 300;
    P.text(kind === 'weapon' ? 'Weapon crystals  —  raise weapon damage' : 'Armor crystals  —  raise armor health', 40, y + 20, { size: 30, color: C.gold, weight: 700 });
    tiers.forEach((t, i) => {
      const x = 40 + i * 285, yy = y + 50; const n = cr[kind + '_' + t] || 0;
      P.rect(x, yy, 265, 220, 20, C.bg2, CRYSTAL_COL[t], 3);
      drawIcon(P.ctx, 'crystal', x + 132, yy + 80, 110, CRYSTAL_COL[t]);
      P.text(cap(t), x + 132, yy + 158, { size: 30, align: 'center', color: CRYSTAL_COL[t], weight: 800 });
      P.text('× ' + n, x + 132, yy + 196, { size: 34, align: 'center', weight: 800, color: n ? C.text : C.faint });
    });
  });
  P.text('Salvage gear and fuse crystals at The Crucible (Brannoc, the smith).', 600, 760, { size: 26, align: 'center', color: C.dim });
}

function drawStats(P) {
  const s = S(), eco = E(); const { hp, max } = playerHp(); const need = xpToNext(s.level || 1);
  P.rect(40, 110, 1120, 660, 22, C.bg2, 'rgba(255,255,255,0.08)', 2);
  P.rect(70, 140, 150, 150, 75, '#3a2c14', C.gold, 5); P.text(String(s.level || 1), 145, 215, { size: 72, align: 'center', color: C.gold, weight: 900, serif: true });
  P.text(s.name || 'Adventurer', 250, 180, { size: 52, weight: 800, serif: true });
  P.text(`Level ${s.level || 1} adventurer of Emberhold`, 250, 238, { size: 30, color: C.dim });
  P.bar(250, 270, 860, 34, (s.xp || 0) / need, C.xp, C.xpBg, `XP ${fmt(s.xp || 0)} / ${fmt(need)}`);
  const rows = [
    ['heart', 'Health', `${Math.round(hp)} / ${Math.round(max)}`, C.hp], ['sword', 'Weapon damage', String(eco?.weaponDamage?.() ?? '-'), '#ff8a7a'],
    ['armor', 'Armor health', '+' + (eco?.armorHp?.() ?? 0), C.green], ['coin', 'Gold', fmt(s.money || 0), C.gold],
    ['skull', 'Enemies defeated', String(s.kills || 0), C.text], ['portal', 'Floors unlocked', `${s.unlockedFloor || 1} / ${(data().FLOORS || [1, 2, 3]).length}`, '#c9a2ff'],
  ];
  rows.forEach((r, i) => {
    const x = 70 + (i % 2) * 545, y = 360 + Math.floor(i / 2) * 120;
    P.rect(x, y, 520, 100, 16, C.card); drawIcon(P.ctx, r[0], x + 55, y + 50, 56, r[3]);
    P.text(r[1], x + 105, y + 34, { size: 26, color: C.dim }); P.text(r[2], x + 105, y + 70, { size: 38, weight: 800, color: r[3] });
  });
}

function drawSettings(P) {
  const s = S().settings || (S().settings = {});
  const set = (k, v) => { s[k] = v; game.emit?.('settingsChanged', { settings: s, key: k }); E()?.save?.(); sfx('click'); };
  let y = 120; const row = (label) => { P.text(label, 60, y + 32, { size: 32, color: C.text, weight: 700 }); };
  const opts = (key, vals, labels) => { vals.forEach((v, i) => P.btn('set:' + key + v, 420 + i * 170, y, 155, 64, labels ? labels[i] : String(v), () => set(key, v), { active: s[key] === v, size: 28 })); y += 86; };
  row('Turning'); opts('turn', ['snap', 'smooth'], ['Snap', 'Smooth']);
  row('Snap angle'); opts('snapDeg', [30, 45, 60, 90], ['30°', '45°', '60°', '90°']);
  row('Volume'); P.btn('vol-', 420, y, 90, 64, '', () => set('vol', Math.max(0, Math.round(((s.vol ?? 0.8) - 0.1) * 10) / 10)), { icon: 'minus', iconSize: 28 });
  P.bar(530, y + 16, 300, 32, s.vol ?? 0.8, C.gold, '#0008', Math.round((s.vol ?? 0.8) * 100) + '%');
  P.btn('vol+', 850, y, 90, 64, '', () => set('vol', Math.min(1, Math.round(((s.vol ?? 0.8) + 0.1) * 10) / 10)), { icon: 'plus', iconSize: 28 }); y += 86;
  row('Graphics'); opts('gfx', ['high', 'fast'], ['High', 'Fast']);
  row('Main hand'); opts('dominant', ['left', 'right'], ['Left', 'Right']);
  row('Name'); P.text(S().name || '', 420, y + 32, { size: 34, weight: 800, color: C.gold });
  P.btn('rename', 760, y, 240, 64, 'New name', () => { S().name = E()?.randomName?.() || S().name; game.emit?.('settingsChanged', { settings: s, key: 'name' }); E()?.save?.(); game.net?.refreshMe?.(); sfx('click'); }, { size: 28 }); y += 86;
  { const n = game.net, gm = n?.gameMode || 'normal', inHub = !game.area || game.area === 'hub';   // [u3] game mode (PvP Mode)
    row('Game mode'); ['normal', 'pvp'].forEach((v, i) => P.btn('set:mode' + v, 420 + i * 170, y, 155, 64, v === 'pvp' ? 'PvP Mode' : 'Normal', () => n?.setMode?.(v), { active: gm === v, size: 26, enabled: !!n?.setMode && (inHub || gm === v) }));
    if (!inHub) P.text('Change in Emberhold', 760, y + 32, { size: 22, color: C.faint }); y += 86; }
  P.btn('reset', 60, 730, 320, 56, 'Reset character', () => { E()?.resetSave?.(); toast('Started a new character'); }, { danger: true, confirm: true, confirmLabel: 'Really reset?', size: 26 });
  P.text('Settings are saved automatically.', 1140, 758, { size: 24, align: 'right', color: C.faint });
}

/* ---------- social / party ---------- */
function netStatusText() {
  const n = game.net; if (!n) return ['Multiplayer not loaded', C.faint];
  const s = n.status || {};
  if (!s.enabled) return ['Offline (solo)', C.faint];
  if (!s.connected) return [s.text || 'Connecting…', C.gold];
  return [`Online · ${s.roomLabel || s.room || ''}${s.isHost ? ' · host' : ''} · ${1 + (s.peers || 0)} here`, C.green];
}
function drawSocial(P, y0) {
  const n = game.net; const [stxt, scol] = netStatusText();
  P.text(stxt, 40, y0 + 26, { size: 26, color: scol, weight: 700, maxW: 700 });
  // players
  const players = n?.players?.() || [];
  P.text(`Players nearby (${players.length})`, 40, y0 + 76, { size: 32, color: C.gold, weight: 800 });
  const per = 5, pages = Math.max(1, Math.ceil(players.length / per)); st.socialPage = Math.min(st.socialPage, pages - 1);
  if (!players.length) P.text(n?.status?.connected ? 'Nobody else is here yet.' : 'Other players will show up here.', 40, y0 + 130, { size: 28, color: C.dim });
  const party = n?.party || null; const pfull = party && party.members.length >= 4;
  players.slice(st.socialPage * per, st.socialPage * per + per).forEach((p, i) => {
    const y = y0 + 106 + i * 104; P.rect(30, y, 730, 92, 16, C.card);
    drawIcon(P.ctx, 'person', 76, y + 46, 52, p.inMyParty ? C.green : C.dim);
    P.text(p.name, 116, y + 32, { size: 32, weight: 800, maxW: 230 }); P.text(`Level ${p.level}${p.inMyParty ? ' · party' : ''}${p.inDuel ? ' · dueling' : ''}`, 116, y + 66, { size: 24, color: p.inMyParty ? C.green : C.dim });
    const busy = !!n?.trade || !!n?.duel;
    P.btn('inv:' + p.pid, 360, y + 14, 120, 64, p.inMyParty ? 'Party' : 'Invite', () => n.invite(p.pid), { enabled: !p.inMyParty && !pfull && !p.partyId, size: 26 });
    P.btn('trd:' + p.pid, 490, y + 14, 120, 64, 'Trade', () => n.requestTrade(p.pid), { enabled: !busy, size: 26 });
    P.btn('due:' + p.pid, 620, y + 14, 120, 64, 'Duel', () => n.requestDuel(p.pid), { enabled: !busy && !p.inDuel, size: 26 });
  });
  if (pages > 1) P.scrollArrows('soc', 270, y0 + 630, st.socialPage, pages, (pg) => { st.socialPage = pg; });
  // party
  const x = 790; P.rect(x, y0 + 50, 380, 620, 20, C.bg2, 'rgba(255,255,255,0.1)', 2);
  P.text('Party', x + 24, y0 + 90, { size: 34, color: C.gold, weight: 800, serif: true });
  if (!party) { P.text('Not in a party.', x + 24, y0 + 150, { size: 28, color: C.dim }); P.text('Invite players to fight', x + 24, y0 + 200, { size: 24, color: C.faint }); P.text('bosses together (max 4).', x + 24, y0 + 232, { size: 24, color: C.faint }); return; }
  party.members.forEach((m, i) => {
    const y = y0 + 124 + i * 112; P.rect(x + 16, y, 348, 100, 14, C.card);
    P.text((m.leader ? '★ ' : '') + m.name + (m.me ? ' (you)' : ''), x + 32, y + 28, { size: 28, weight: 800, maxW: 310, color: m.me ? C.gold : C.text });
    if (m.present) P.bar(x + 32, y + 52, 316, 30, m.hp / Math.max(1, m.maxHp), C.hp, C.hpBg, `${Math.round(m.hp)} / ${Math.round(m.maxHp)}`);
    else P.text(m.areaName ? 'In ' + m.areaName : 'Elsewhere', x + 32, y + 68, { size: 24, color: C.faint });
  });
  P.btn('pleave', x + 24, y0 + 590, 332, 62, 'Leave party', () => n.leaveParty(), { danger: true, size: 28 });
}
function scr_social(P) { P.panelBg('Barter Stone', { titleW: 400 }); drawSocial(P, 90); }

/* ---------- shops ---------- */
const SHOP_INFO = {
  beginnerShop: { key: 'beginner', title: 'Hearthstart Outfitters', npc: 'Tilla' },
  weaponShop: { key: 'weapons', title: 'The Gilded Edge', npc: 'Marro Vance' },
  armorShop: { key: 'armor', title: 'Ironleaf Armory', npc: 'Sefa Dun' },
};
function compareText(d) {
  const eco = E(); const cur = eco.equipped(d.kind === 'armor' ? 'armor' : 'weapon'); if (!cur) return null;
  const a = d.kind === 'armor' ? d.hp || 0 : d.dmg || 0; const b = d.kind === 'armor' ? eco.itemHp(cur.entry) : eco.itemDmg(cur.entry);
  const diff = Math.round((a - b) * 10) / 10; if (!diff) return ['=', C.dim]; return [(diff > 0 ? '▲ +' : '▼ ') + diff, diff > 0 ? C.green : C.red];
}
function scr_shop(P) {
  const info = SHOP_INFO[st.shop] || { key: st.shop, title: 'Shop', npc: '' }; const eco = E(); const s = S();
  P.panelBg(info.title, { titleW: 480 });
  P.tabs([{ id: 'buy', label: 'Buy', w: 120 }, { id: 'sell', label: 'Sell', w: 120 }], st.shopTab, (t) => { st.shopTab = t; st.page = 0; }, 540, 18);
  drawIcon(P.ctx, 'coin', 850, 48, 40); P.text(fmt(s.money || 0), 878, 49, { size: 36, color: C.gold, weight: 800 });
  if (!eco) return;
  const per = 5, rowH = 120, y0 = 104;
  if (st.shopTab === 'buy') {
    const ids = (data().SHOPS?.[info.key] || []).filter((id) => eco.def(id));
    const pages = Math.max(1, Math.ceil(ids.length / per)); st.page = Math.min(st.page, pages - 1);
    if (!ids.length) P.text('Nothing for sale right now.', 600, 400, { size: 32, align: 'center', color: C.dim });
    ids.slice(st.page * per, st.page * per + per).forEach((id, i) => {
      const d = eco.def(id), y = y0 + i * (rowH + 6), col = rc(d.rarity);
      P.rect(24, y, 1152, rowH, 16, C.card, col + '88', 2);
      itemCell(P, 'shopcell:' + id, 34, y + 10, 100, null, d, {});
      P.text(d.name, 156, y + 38, { size: 34, color: col, weight: 800, maxW: 420, serif: true });
      P.text(`${cap(d.rarity)} ${d.kind === 'armor' ? 'armor' : d.type}`, 156, y + 82, { size: 26, color: C.dim });
      const lvOk = (d.level || 1) <= (s.level || 1);
      P.text(`Lv ${d.level || 1}`, 560, y + 38, { size: 30, color: lvOk ? C.text : C.red, weight: 800 });
      P.text(d.kind === 'armor' ? `+${d.hp} HP` : `${d.dmg} DMG`, 560, y + 82, { size: 28, color: d.kind === 'armor' ? C.green : '#ff8a7a', weight: 700 });
      const cmp = compareText(d); if (cmp) P.text(cmp[0], 700, y + 82, { size: 24, color: cmp[1], weight: 700 });
      drawIcon(P.ctx, 'coin', 820, y + rowH / 2, 36); P.text(fmt(d.price || 0), 846, y + rowH / 2 + 1, { size: 34, color: (s.money || 0) >= (d.price || 0) ? C.gold : C.red, weight: 800 });
      const can = lvOk && (s.money || 0) >= (d.price || 0);
      P.btn('buy:' + id, 960, y + 26, 196, 68, !lvOk ? `Need Lv ${d.level}` : (s.money || 0) < (d.price || 0) ? 'Need gold' : 'Buy', () => eco.buy(id, info.key), { primary: can, enabled: can, size: 30 });
    });
    P.scrollArrows('shop', 485, 736, st.page, pages, (p) => { st.page = p; });
  } else {
    const list = eco.inventoryList(); const pages = Math.max(1, Math.ceil(list.length / per)); st.page = Math.min(st.page, pages - 1);
    list.slice(st.page * per, st.page * per + per).forEach(({ entry: e, def: d }, i) => {
      const y = y0 + i * (rowH + 6), col = rc(d.rarity), eq = eco.isEquipped(e.uid);
      P.rect(24, y, 1152, rowH, 16, C.card, col + '88', 2);
      itemCell(P, 'sellcell:' + e.uid, 34, y + 10, 100, e, d, { equipped: eq });
      P.text(d.name + (e.upg ? ' +' + e.upg : ''), 156, y + 38, { size: 34, color: col, weight: 800, maxW: 520, serif: true });
      P.text(d.kind === 'armor' ? `+${eco.itemHp(e)} HP` : `${eco.itemDmg(e)} DMG`, 156, y + 82, { size: 26, color: C.dim });
      drawIcon(P.ctx, 'coin', 820, y + rowH / 2, 36); P.text(fmt(eco.sellPrice(e)), 846, y + rowH / 2 + 1, { size: 34, color: C.gold, weight: 800 });
      P.btn('sell:' + e.uid, 960, y + 26, 196, 68, eq ? 'Equipped' : 'Sell', () => eco.sell(e.uid), { enabled: !eq, confirm: ['rare', 'epic', 'legendary'].includes(d.rarity) || e.upg > 0, size: 30 });
    });
    if (!list.length) P.text('Nothing to sell.', 600, 400, { size: 32, align: 'center', color: C.dim });
    P.scrollArrows('shop', 485, 736, st.page, pages, (p) => { st.page = p; });
  }
}

/* ---------- forge ---------- */
function scr_forge(P) {
  const eco = E(); P.panelBg('The Crucible', { titleW: 330 });
  P.tabs([{ id: 'salvage', label: 'Salvage', icon: 'hammer' }, { id: 'upgrade', label: 'Upgrade', icon: 'star' }, { id: 'fuse', label: 'Fuse', icon: 'crystal' }], st.forgeTab, (t) => { st.forgeTab = t; st.page = 0; }, 380, 18);
  if (!eco) return;
  if (st.forgeTab === 'salvage') {
    const list = eco.inventoryList((d, e) => !eco.isEquipped(e.uid)); const per = 5, rowH = 120, y0 = 104;
    const pages = Math.max(1, Math.ceil(list.length / per)); st.page = Math.min(st.page, pages - 1);
    if (!list.length) P.text('Nothing to salvage (equipped gear is protected).', 600, 400, { size: 30, align: 'center', color: C.dim });
    list.slice(st.page * per, st.page * per + per).forEach(({ entry: e, def: d }, i) => {
      const y = y0 + i * (rowH + 6), col = rc(d.rarity); const y2 = eco.salvageYield(e);
      P.rect(24, y, 1152, rowH, 16, C.card, col + '88', 2);
      itemCell(P, 'salcell:' + e.uid, 34, y + 10, 100, e, d, {});
      P.text(d.name + (e.upg ? ' +' + e.upg : ''), 156, y + 40, { size: 34, color: col, weight: 800, maxW: 480, serif: true });
      P.text(`${cap(d.rarity)} ${d.kind}`, 156, y + 84, { size: 26, color: C.dim });
      P.text('→', 680, y + rowH / 2, { size: 44, color: C.dim, align: 'center' });
      drawIcon(P.ctx, 'crystal', 740, y + rowH / 2, 64, CRYSTAL_COL[y2.tier]);
      P.text(`${y2.count} ${cap(y2.tier)}`, 785, y + 44, { size: 30, color: CRYSTAL_COL[y2.tier], weight: 800 }); P.text(`${y2.kind} crystal${y2.count > 1 ? 's' : ''}`, 785, y + 82, { size: 24, color: C.dim });
      P.btn('salv:' + e.uid, 960, y + 26, 196, 68, 'Salvage', () => eco.salvage(e.uid), { confirm: true, primary: true, size: 30 });
    });
    P.scrollArrows('sal', 485, 736, st.page, pages, (p) => { st.page = p; });
  } else if (st.forgeTab === 'upgrade') {
    const list = eco.inventoryList(); const per = 5, s = 110;
    const pages = Math.max(1, Math.ceil(list.length / per)); st.upgPage = Math.min(st.upgPage, pages - 1);
    if (!st.forgeSel || !eco.entry(st.forgeSel)) st.forgeSel = list[0]?.entry.uid || null;
    P.text('1. Pick an item', 40, 126, { size: 30, color: C.gold, weight: 800 });
    list.slice(st.upgPage * per, st.upgPage * per + per).forEach(({ entry: e, def: d }, i) => {
      const y = 156 + i * (s + 8); const sel = st.forgeSel === e.uid;
      const hov = P.region('upsel:' + e.uid, 30, y, 420, s, () => { st.forgeSel = e.uid; st.forgeCrystal = null; sfx('click'); });
      P.rect(30, y, 420, s, 16, sel ? '#3d3450' : hov ? '#352e44' : C.card, sel ? '#fff' : rc(d.rarity) + '88', sel ? 4 : 2);
      itemCell(P, 'upcell:' + e.uid, 38, y + 8, s - 16, e, d, { equipped: eco.isEquipped(e.uid) });
      P.text(d.name, 140, y + 38, { size: 28, color: rc(d.rarity), weight: 800, maxW: 300 });
      P.text(`+${e.upg} / ${eco.maxUpgrades(e)}`, 140, y + 78, { size: 26, color: C.dim });
    });
    P.scrollArrows('upg', 125, 744, st.upgPage, pages, (p) => { st.upgPage = p; });
    const e = eco.entry(st.forgeSel); const x = 470, w = 706;
    P.rect(x, 104, w, 680, 20, C.bg2, 'rgba(255,255,255,0.1)', 2);
    if (!e) { P.text('No items', x + w / 2, 400, { size: 30, align: 'center', color: C.dim }); return; }
    const d = eco.def(e); const col = rc(d.rarity); const mx = eco.maxUpgrades(e); const maxed = e.upg >= mx;
    drawIcon(P.ctx, iconFor(d), x + 90, 190, 130, col);
    P.text(d.name, x + 180, 160, { size: 36, color: col, weight: 800, maxW: w - 200, serif: true });
    P.text(`${cap(d.rarity)} · +${e.upg} / ${mx}`, x + 180, 204, { size: 28, color: C.dim });
    const lab = d.kind === 'armor' ? 'Health' : 'Damage';
    const before = eco.itemPower(e), after = maxed ? before : eco.itemPower(e, e.upg + 1);
    P.rect(x + 30, 260, w - 60, 110, 16, C.card);
    P.text(lab, x + 60, 315, { size: 30, color: C.dim });
    P.text(String(before), x + 330, 315, { size: 44, weight: 800, align: 'center' });
    P.text('→', x + 440, 315, { size: 44, color: C.gold, align: 'center' });
    P.text(maxed ? 'MAX' : String(after), x + 560, 315, { size: 44, weight: 900, align: 'center', color: maxed ? C.gold : C.green });
    P.text('2. Pick a crystal', x + 30, 412, { size: 30, color: C.gold, weight: 800 });
    const ok = eco.upgradeCrystalsFor(e); const cr = S().crystals || {};
    if (!st.forgeCrystal || !ok.includes(st.forgeCrystal) || !(cr[st.forgeCrystal] > 0)) st.forgeCrystal = ok.find((id) => cr[id] > 0) || null;
    ok.forEach((id, i) => {
      const t = id.split('_')[1]; const n = cr[id] || 0; const cx = x + 30 + i * 166, cy = 440; const sel = st.forgeCrystal === id;
      const hov = P.region('cry:' + id, cx, cy, 154, 150, n > 0 ? () => { st.forgeCrystal = id; sfx('click'); } : null);
      P.rect(cx, cy, 154, 150, 16, sel ? '#3d3450' : hov && n ? '#352e44' : C.card, sel ? '#fff' : CRYSTAL_COL[t], sel ? 4 : 2);
      drawIcon(P.ctx, 'crystal', cx + 77, cy + 58, 80, CRYSTAL_COL[t]);
      P.text(`${cap(t)} ×${n}`, cx + 77, cy + 126, { size: 24, align: 'center', color: n ? C.text : C.faint, weight: 700, maxW: 146 });
      if (!n) P.rect(cx, cy, 154, 150, 16, 'rgba(10,8,14,0.55)');
    });
    if (!ok.length) P.text('No crystal can upgrade this.', x + 30, 500, { size: 26, color: C.dim });
    const can = !maxed && !!st.forgeCrystal;
    P.text(maxed ? 'Fully upgraded!' : `Uses a ${cap(eco.crystalTierFor(d))} or lower ${d.kind} crystal.  +${Math.round(eco.UPG_PCT * 100)}% ${lab.toLowerCase()} per upgrade.`, x + 30, 625, { size: 24, color: C.dim, maxW: w - 60 });
    P.btn('doupg', x + 30, 680, w - 60, 80, maxed ? 'Maxed' : 'Upgrade', () => eco.upgrade(e.uid, st.forgeCrystal), { primary: can, enabled: can, size: 36 });
  } else {
    const cr = S().crystals || {};
    ['weapon', 'armor'].forEach((kind, r) => {
      const y = 108 + r * 330; P.text(cap(kind) + ' crystals', 40, y + 22, { size: 32, color: C.gold, weight: 800 });
      [['common', 'uncommon'], ['uncommon', 'rare'], ['rare', 'legendary']].forEach(([from, to], i) => {
        const fi = eco.fuseInfo(kind + '_' + from); const x = 30 + i * 386, yy = y + 52;
        P.rect(x, yy, 370, 250, 20, C.bg2, 'rgba(255,255,255,0.12)', 2);
        drawIcon(P.ctx, 'crystal', x + 70, yy + 80, 90, CRYSTAL_COL[from]); P.text('×' + fi.need, x + 70, yy + 148, { size: 28, align: 'center', weight: 800, color: CRYSTAL_COL[from] });
        P.text('→', x + 185, yy + 80, { size: 50, align: 'center', color: C.gold });
        drawIcon(P.ctx, 'crystal', x + 300, yy + 80, 90, CRYSTAL_COL[to]); P.text('×1', x + 300, yy + 148, { size: 28, align: 'center', weight: 800, color: CRYSTAL_COL[to] });
        P.text(`You have ${cr[kind + '_' + from] || 0}`, x + 185, yy + 148, { size: 22, align: 'center', color: C.dim });
        P.btn('fuse:' + kind + from, x + 20, yy + 176, 330, 60, `Fuse ${cap(from)}`, () => eco.fuse(kind + '_' + from), { primary: fi.have >= fi.need, enabled: fi.have >= fi.need, size: 28 });
      });
    });
    P.text('Brannoc fuses 10 Common → 1 Uncommon, 10 Uncommon → 1 Rare, 5 Rare → 1 Legendary.', 600, 768, { size: 24, align: 'center', color: C.dim });
  }
}

/* ---------- rift gate ---------- */
function scr_gate(P) {
  P.panelBg('The Rift Gate', { titleW: 420 }); const s = S(); const floors = data().FLOORS || [{ id: 'floor1', name: 'Floor 1', levelRange: [1, 10] }];
  P.text('Choose a floor. Defeat its boss to open the next one.', 600, 128, { size: 30, align: 'center', color: C.dim });
  const n = Math.min(4, floors.length), w = (1152 - (n - 1) * 20) / n;
  const themes = ['#3f7a3a', '#a8461e', '#6fa8d8', '#9a6fd8'];
  floors.slice(0, 4).forEach((f, i) => {
    const x = 24 + i * (w + 20), y = 170, h = 560; const num = i + 1; const open = num <= (s.unlockedFloor || 1); const beaten = (s.bossesBeaten || []).includes(num);
    const c = P.ctx; const g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, shade(themes[i % 4], -20)); g.addColorStop(1, '#16121c');
    P.rect(x, y, w, h, 22, g, open ? themes[i % 4] : '#444', 4);
    P.text('FLOOR ' + num, x + w / 2, y + 50, { size: 28, align: 'center', color: C.dim, weight: 800 });
    P.text(f.name || f.id, x + w / 2, y + 100, { size: 40, align: 'center', weight: 800, serif: true, maxW: w - 30 });
    const lr = f.levelRange || [1, 10]; P.text(`Levels ${lr[0]}–${lr[1]}`, x + w / 2, y + 150, { size: 28, align: 'center', color: C.gold, weight: 700 });
    drawIcon(c, open ? 'portal' : 'lock', x + w / 2, y + 270, 140, open ? '#fff' : '#888');
    const boss = data().ENEMIES?.[f.boss]?.name; if (boss) { P.text('Boss', x + w / 2, y + 380, { size: 24, align: 'center', color: C.dim }); P.text(boss, x + w / 2, y + 414, { size: 26, align: 'center', weight: 700, maxW: w - 30 }); }
    if (beaten) P.text('✔ Boss defeated', x + w / 2, y + 456, { size: 24, align: 'center', color: C.green, weight: 700 });
    const here = game.world?.area === f.id;
    P.btn('go:' + f.id, x + 24, y + h - 84, w - 48, 66, !open ? 'Locked' : here ? 'You are here' : 'Enter', () => ui.travel(f.id), { primary: open && !here, enabled: open && !here, size: 32 });
  });
  if (game.world?.area && game.world.area !== 'hub') P.btn('go:hub', 450, 744, 300, 50, 'Return to Emberhold', () => ui.travel('hub'), { size: 26 });
}

/* ---------- trade ---------- */
function scr_trade(P) {
  const n = game.net, t = n?.trade, eco = E();
  P.panelBg(t ? 'Trade with ' + t.with.name : 'Trade', { titleW: 760, close: false });
  P.btn('tcancel', 1200 - 82, 16, 62, 62, '', () => { n?.tradeCancel?.(); ui.close(); }, { icon: 'x', iconSize: 30, r: 31 });
  if (!t || !eco) { P.text('No active trade.', 600, 400, { size: 32, align: 'center', color: C.dim }); return; }
  const half = (x, title, offer, ready, confirm, mine) => {
    P.rect(x, 100, 570, 300, 20, C.bg2, ready ? C.green : 'rgba(255,255,255,0.12)', ready ? 4 : 2);
    P.text(title, x + 24, 136, { size: 30, color: C.gold, weight: 800 });
    P.text(confirm ? 'CONFIRMED' : ready ? 'READY' : 'not ready', x + 546, 136, { size: 24, align: 'right', color: ready ? C.green : C.faint, weight: 800 });
    for (let i = 0; i < 8; i++) {
      const it = offer.items[i]; const cx = x + 20 + (i % 4) * 136, cy = 166 + Math.floor(i / 4) * 112; const s = 100;
      if (!it) { P.rect(cx, cy, s, s, 14, 'rgba(255,255,255,0.03)', 'rgba(255,255,255,0.08)', 2); continue; }
      const d = eco.def(it.id); if (!d) continue;
      itemCell(P, (mine ? 'tmine:' : 'ttheir:') + i, cx, cy, s, it, d, { onClick: mine ? () => { st.tradeSel.delete(it.uid); pushOffer(); } : null });
    }
    const mw = P.text(fmt(offer.money || 0), x + 546, 372, { size: 30, align: 'right', color: C.gold, weight: 800 }); drawIcon(P.ctx, 'coin', x + 546 - mw - 26, 372, 30);
  };
  half(24, 'Your offer', t.mine, t.myReady, t.myConfirm, true); half(606, t.with.name + "'s offer", t.theirs, t.theirReady, t.theirConfirm, false);
  // my items to add
  const list = eco.inventoryList((d, e) => !eco.isEquipped(e.uid)); const per = 7; const pages = Math.max(1, Math.ceil(list.length / per)); st.tradePage = Math.min(st.tradePage, pages - 1);
  P.text('Tap your items to offer them', 34, 432, { size: 26, color: C.dim });
  list.slice(st.tradePage * per, st.tradePage * per + per).forEach(({ entry: e, def: d }, i) => {
    const on = st.tradeSel.has(e.uid);
    itemCell(P, 'tadd:' + e.uid, 24 + i * 112, 458, 102, e, d, { selected: on, onClick: () => { if (on) st.tradeSel.delete(e.uid); else if (st.tradeSel.size < 8) st.tradeSel.add(e.uid); pushOffer(); sfx('click'); } });
  });
  if (pages > 1) P.scrollArrows('tpg', 820, 480, st.tradePage, pages, (p) => { st.tradePage = p; });
  // money
  const m = st.tradeMoney, have = S().money || 0;
  P.text('Gold', 34, 616, { size: 28, color: C.dim });
  [[-100, 'tm-100'], [-10, 'tm-10']].forEach(([dv, id], i) => P.btn(id, 110 + i * 110, 586, 100, 60, String(dv), () => { st.tradeMoney = Math.max(0, m + dv); pushOffer(); }, { enabled: m > 0, size: 26 }));
  P.rect(334, 586, 170, 60, 12, '#0008'); P.text(fmt(m), 419, 617, { size: 32, align: 'center', color: C.gold, weight: 800 });
  [[10, 'tm+10'], [100, 'tm+100']].forEach(([dv, id], i) => P.btn(id, 514 + i * 110, 586, 100, 60, '+' + dv, () => { st.tradeMoney = Math.min(have, m + dv); pushOffer(); }, { enabled: m < have, size: 26 }));
  // actions
  P.text(t.status || (t.myReady && t.theirReady ? 'Both ready — press Confirm to swap.' : 'Both players must press Ready, then Confirm.'), 1176, 616, { size: 24, align: 'right', color: C.dim, maxW: 400 });
  P.btn('tready', 24, 680, 360, 90, t.myReady ? 'Not ready' : 'Ready', () => n.tradeReady(!t.myReady), { active: t.myReady, size: 34 });
  P.btn('tconfirm', 400, 680, 400, 90, t.myConfirm ? 'Waiting…' : 'Confirm trade', () => n.tradeConfirm(), { primary: t.myReady && t.theirReady && !t.myConfirm, enabled: t.myReady && t.theirReady && !t.myConfirm, size: 34 });
  P.btn('tcancel2', 816, 680, 360, 90, 'Cancel', () => { n.tradeCancel(); ui.close(); }, { danger: true, size: 34 });
}
function pushOffer() {
  const eco = E(); const items = [];
  for (const uid of st.tradeSel) { const e = eco.entry(uid); if (e && !eco.isEquipped(uid)) items.push({ uid, id: e.id, upg: e.upg }); else st.tradeSel.delete(uid); }
  st.tradeMoney = Math.max(0, Math.min(st.tradeMoney, S().money || 0));
  game.net?.tradeOffer?.(items, st.tradeMoney); if (main) main.dirty = true;
}

/* ---------- small panels ---------- */
function skillList() {
  let cd = null; try { cd = game.skills?.cooldowns?.(); } catch (_) {}
  if (!cd) return [];
  const arr = Array.isArray(cd) ? cd : Object.entries(cd).map(([id, v]) => (typeof v === 'number' ? { id, remaining: v } : { id, ...v }));
  return arr.slice(0, 4).map((s) => {
    const def = data().SKILLS?.[s.id] || {}; const total = s.cooldown || def.cooldown || 1; const rem = Math.max(0, s.remaining ?? s.left ?? s.cd ?? 0);
    return { name: s.name || def.name || s.id || '?', frac: rem / total, rem, ready: rem <= 0.01, key: s.key || s.button || '', alt: s.alt || '', hand: s.hand || 'right', desc: s.desc || def.desc || '' };   // [u3] alt/hand/desc
  });
}
function scr_hud(P) {
  const s = S(); const { hp, max } = playerHp(); const need = xpToNext(s.level || 1); const c = P.ctx;
  P.rect(4, 4, P.W - 8, P.H - 8, 26, 'rgba(14,12,20,0.86)', 'rgba(240,192,96,0.6)', 3);
  P.rect(18, 18, 92, 92, 46, '#3a2c14', C.gold, 4); P.text(String(s.level || 1), 64, 66, { size: 50, align: 'center', color: C.gold, weight: 900, serif: true });
  P.text(s.name || '', 124, 44, { size: 30, weight: 800, maxW: 230 });
  drawIcon(c, 'coin', 400, 44, 34); P.text(fmt(s.money || 0), 424, 45, { size: 32, color: C.gold, weight: 800, maxW: 120 });
  const duel = game.net?.duel; const dueling = duel && duel.state === 'fight';
  P.bar(124, 70, 418, 44, (dueling ? duel.myHp / duel.maxHp : hp / max), dueling ? '#ff9a3c' : C.hp, C.hpBg, dueling ? `DUEL ${Math.ceil(duel.myHp)} / ${Math.round(duel.maxHp)}` : `${Math.ceil(hp)} / ${Math.round(max)}`);
  P.bar(18, 128, 524, 22, (s.xp || 0) / need, C.xp, C.xpBg); P.text(`XP ${fmt(s.xp || 0)} / ${fmt(need)}`, 280, 140, { size: 18, align: 'center', weight: 700 });
  const sk = skillList();
  if (!sk.length) P.text('Skills ready when you hold a weapon', 280, 196, { size: 22, align: 'center', color: C.faint });
  sk.forEach((k, i) => {
    const w = 524 / Math.max(2, sk.length) - 8, x = 18 + i * (w + 8), y = 166;
    P.rect(x, y, w, 60, 14, k.ready ? '#2f4a2a' : '#2a2434', k.ready ? C.green : 'rgba(255,255,255,0.2)', 2);
    if (!k.ready) P.rect(x, y, w * (1 - k.frac), 60, 14, 'rgba(95,220,122,0.25)');
    if (k.key) { btnBadge(P, x + 22, y + 30, 15, k.key); P.text(k.name, x + 42, y + 22, { size: 20, weight: 800, maxW: w - 48 }); } else P.text(k.name, x + w / 2, y + 22, { size: 20, align: 'center', weight: 800, maxW: w - 10 });   // [u3] button badge
    P.text(k.ready ? 'READY' : k.rem.toFixed(1) + 's', k.key ? x + 42 : x + w / 2, y + 46, { size: 20, align: k.key ? 'left' : 'center', color: k.ready ? C.green : C.dim, weight: 700 });
  });
  const party = game.net?.party; if (party) {
    const others = party.members.filter((m) => !m.me).slice(0, 3);
    others.forEach((m, i) => { const w = 168, x = 18 + i * (w + 10); P.text(m.name, x, 252, { size: 18, color: C.dim, maxW: w }); P.bar(x, 264, w, 14, m.present ? m.hp / Math.max(1, m.maxHp) : 0, C.green, '#0008'); });
  }
}
function hudSignature() {
  const s = S(); const { hp, max } = playerHp(); const sk = skillList(); const d = game.net?.duel; const p = game.net?.party;
  return [s.level, s.money, Math.ceil(hp), max, s.xp, s.name, sk.map((k) => k.name + (k.ready ? 'r' : k.rem.toFixed(1))).join(), d ? d.state + d.myHp : '', p ? p.members.map((m) => m.name + Math.round(m.hp) + m.present).join() : ''].join('|');
}
function scr_toast(P) {
  const now = performance.now(); const live = toasts.filter((t) => now - t.t < 4200).slice(-3);
  live.forEach((t, i) => {
    const y = P.H - (live.length - i) * 86;
    const col = t.kind === 'error' ? C.red : RARITY_COLORS[t.kind] || C.gold;
    P.ctx.font = `700 42px ${SANS}`; const w = Math.min(P.W - 20, P.ctx.measureText(t.text).width + 90);
    P.rect((P.W - w) / 2, y + 4, w, 76, 38, 'rgba(14,12,20,0.92)', col, 4);
    P.text(t.text, P.W / 2, y + 43, { size: 42, align: 'center', color: t.kind === 'error' ? '#ffb0b0' : C.text, weight: 700, maxW: w - 50 });
  });
}
let bannerData = { title: '', sub: '', color: C.gold };
function scr_banner(P) {
  const c = P.ctx; const g = c.createLinearGradient(0, 0, P.W, 0); g.addColorStop(0, 'rgba(20,14,6,0)'); g.addColorStop(0.2, 'rgba(20,14,6,0.88)'); g.addColorStop(0.8, 'rgba(20,14,6,0.88)'); g.addColorStop(1, 'rgba(20,14,6,0)');
  c.fillStyle = g; c.fillRect(0, 20, P.W, P.H - 40);
  c.fillStyle = bannerData.color; c.fillRect(P.W * 0.15, 22, P.W * 0.7, 4); c.fillRect(P.W * 0.15, P.H - 26, P.W * 0.7, 4);
  P.text(bannerData.title, P.W / 2, P.H / 2 - 22, { size: 84, align: 'center', color: bannerData.color, weight: 900, serif: true });
  P.text(bannerData.sub, P.W / 2, P.H / 2 + 56, { size: 38, align: 'center', weight: 700 });
}
function scr_boss(P) {
  const b = bossInfo; if (!b) return;
  P.rect(0, 0, P.W, P.H, 20, 'rgba(14,10,14,0.82)', b.duel ? '#ff9a3c' : '#c0392b', 3);
  P.text(b.name, P.W / 2, 34, { size: 36, align: 'center', weight: 800, serif: true, color: b.duel ? '#ffd0a0' : '#ffd6d0', maxW: P.W - 40 });
  P.bar(24, 62, P.W - 48, 40, b.hp / Math.max(1, b.maxHp), b.duel ? '#ff9a3c' : '#d8323c', '#2a0d10', b.label || `${Math.ceil(b.hp)} / ${Math.round(b.maxHp)}`);
}
function scr_death(P) {
  P.rect(4, 4, P.W - 8, P.H - 8, 26, 'rgba(20,6,8,0.92)', '#a33', 4);
  drawIcon(P.ctx, 'skull', P.W / 2, 92, 110, '#e8d8d0');
  P.text('YOU HAVE FALLEN', P.W / 2, 190, { size: 60, align: 'center', color: '#ff6b6b', weight: 900, serif: true });
  P.text(game.net?.pvpDeath ? 'Your gear is safe. Rise again in the nearest safe zone.' : 'Your gear is safe. Rise again in Emberhold.', P.W / 2, 250, { size: 30, align: 'center', color: C.dim });   // [u3] PvP death text
  const can = !!(game.player?.respawn);
  if (can) P.btn('respawn', P.W / 2 - 200, 300, 400, 80, 'Rise again', () => { game.player?.respawn?.(); }, { primary: true, size: 36 });
  else P.text('Rising again in a moment…', P.W / 2, 340, { size: 34, align: 'center', color: C.gold, weight: 700 });
}
let popupReq = null;
function scr_popup(P) {
  const r = popupReq; if (!r) return;
  P.rect(4, 4, P.W - 8, P.H - 8, 26, 'rgba(18,15,24,0.95)', C.gold, 4);
  const icon = r.kind === 'party' ? 'party' : r.kind === 'trade' ? 'trade' : 'swords';
  drawIcon(P.ctx, icon, 90, 110, 100, C.gold);
  const txt = r.kind === 'party' ? 'invites you to their party' : r.kind === 'trade' ? 'wants to trade with you' : 'challenges you to a duel!';
  P.text(r.from.name, 170, 80, { size: 44, weight: 800, color: C.gold, serif: true, maxW: P.W - 200 });
  P.text(txt, 170, 136, { size: 32, maxW: P.W - 200 });
  const left = Math.max(0, Math.ceil((r.expires - performance.now()) / 1000));
  P.text(`${left}s`, P.W - 30, 40, { size: 24, align: 'right', color: C.faint });
  P.btn('accept', 40, 210, 330, 84, 'Accept', () => respond(true), { primary: true, size: 36 });
  P.btn('decline', 430, 210, 330, 84, 'Decline', () => respond(false), { danger: true, size: 36 });
}
const requests = [];
function respond(ok) { const r = popupReq; if (!r) return; requests.splice(requests.indexOf(r), 1); popupReq = null; game.net?.respond?.(r.id, ok); nextPopup(); }
function nextPopup() { popupReq = requests[0] || null; if (popupReq) { popup.show(true); popup.dirty = true; placeFollower(popup, true); sfx('toast'); } else popup.show(false); }
let promptData = null;
function scr_prompt(P) {
  const p = promptData; if (!p) return;
  P.rect(4, 4, P.W - 8, P.H - 8, 24, 'rgba(18,15,24,0.9)', C.gold, 3);
  drawIcon(P.ctx, p.icon, 64, P.H / 2, 72, C.gold);
  P.text(p.name, 120, 46, { size: 34, weight: 800, color: C.gold, serif: true, maxW: 330 });
  P.text(p.sub, 120, 92, { size: 24, color: C.dim, maxW: 330 });
  P.btn('open', 470, 26, 150, 88, p.button || 'Open', p.action, { primary: true, size: 32 });
}

/* ================= open / close ================= */
const SCREENS = { backpack: scr_backpack, shop: scr_shop, forge: scr_forge, gate: scr_gate, social: scr_social, trade: scr_trade };
ui.open = (screen, opts = {}) => {
  if (!SCREENS[screen]) return;
  const wasOpen = main.visible;
  st.screen = screen; st.page = 0; prompt.show(false); promptTarget = null;
  if (opts.tab) st.tab = opts.tab;
  if (screen === 'shop') { st.shop = opts.role || st.shop || 'beginnerShop'; st.shopTab = 'buy'; }
  if (screen === 'trade') { st.tradeSel = new Set(); st.tradeMoney = 0; st.tradePage = 0; }
  main.setScreen(SCREENS[screen]); main.confirm = null;
  if (!wasOpen || opts.reposition !== false) {
    if (opts.near) {   // between player and an NPC
      headPose(_o.hp, _q.hq); const dx = opts.near.x - _o.hp.x, dz = opts.near.z - _o.hp.z; const yaw = Math.atan2(-dx, -dz);
      main.mesh.position.set(_o.hp.x - Math.sin(yaw) * 0.8, _o.hp.y - 0.1, _o.hp.z - Math.cos(yaw) * 0.8); main.mesh.rotation.set(-0.12, yaw, 0, 'YXZ');
    } else placeInFront(main.mesh, 0.8, -0.12, -0.12);
    headPose(_o.anchor, _q.hq);
  }
  main.show(true); ui.screen = screen; sfx('open');
};
ui.close = () => { if (!main.visible) return; main.show(false); ui.screen = null; st.screen = null; sfx('close'); };
ui.openShop = (roleOrNpc) => { const role = typeof roleOrNpc === 'string' ? roleOrNpc : roleOrNpc?.role; ui.open('shop', { role, near: roleOrNpc?.pos || roleOrNpc?.interactPos }); };
ui.openForge = (npc) => ui.open('forge', { near: npc?.pos }); ui.openGate = () => ui.open('gate'); ui.openSocial = () => ui.open('social');
ui.openTrade = () => ui.open('trade');
ui.toggleBackpack = () => { if (main.visible && st.screen === 'backpack') ui.close(); else ui.open('backpack'); };
ui.toast = (text, kind) => { if (!text) return; toasts.push({ text: String(text), kind, t: performance.now() }); if (toasts.length > 12) toasts.shift(); toastP.show(true); toastP.dirty = true; if (kind === 'legendary') sfx('toast', { vol: 0.6 }); };
ui.banner = (title, sub, color = C.gold, secs = 3.5) => { bannerData = { title, sub, color }; banner.dirty = true; banner.show(true); bannerT = secs; placeFollower(banner, true); };
ui.travel = (areaId) => {
  const s = S(); const m = /^floor(\d+)/.exec(areaId); if (m && +m[1] > (s.unlockedFloor || 1)) { toast('That floor is still sealed', 'error'); return; }
  ui.close(); sfx('portal'); game.emit?.('travel', { area: areaId });
  try {
    if (game.loadArea) return game.loadArea(areaId);
    if (game.travel) return game.travel(areaId);
    if (game.player?.travel) return game.player.travel(areaId);
    if (game.world?.load) return game.world.load(areaId).then(() => { const sp = game.world.spawn?.(areaId); if (sp) { game.rig.position.copy(sp.pos); game.rig.rotation.y = sp.yaw || 0; } game.emit?.('areaChanged', { area: areaId }); });
  } catch (err) { console.warn('[ui] travel', err); }
};
ui.wantsInput = (hand) => !!pointers[hand]?.hit;
ui.isOpen = () => !!main?.visible;
Object.defineProperty(ui, 'menuOpen', { get: () => !!main?.visible });
Object.defineProperty(ui, 'pointerActive', { get: () => !!(pointers.left?.hit || pointers.right?.hit) });
ui.inBackpackZone = (hand) => zoneIn[hand];
ui._click = (id) => { for (const P of Object.values(panels)) { if (!P.visible) continue; if (P.dirty) P.redraw(); const w = P.widgets.find((w) => w.id === id); if (w) { w.onClick?.(); P.dirty = true; if (main.visible) main.dirty = true; return true; } } return false; };
ui._widgets = (name) => { const P = panels[name]; if (P?.dirty) P.redraw(); return P ? P.widgets.map((w) => w.id) : []; };
ui._redrawAll = () => { for (const P of Object.values(panels)) if (P.visible) P.redraw(); };
ui.state = st;
ui.panels = panels;

/* ================= followers ================= */
function placeFollower(P, snap) {
  const f = followers.find((x) => x.panel === P); if (!f) return;
  headPose(_o.hp, _q.hq); const yaw = yawOf(_q.hq);
  const tx = _o.hp.x - Math.sin(yaw) * f.dist + Math.cos(yaw) * (f.dx || 0), ty = _o.hp.y + f.dy, tz = _o.hp.z - Math.cos(yaw) * f.dist - Math.sin(yaw) * (f.dx || 0);
  if (snap) { P.mesh.position.set(tx, ty, tz); f.yaw = yaw; }
  f.tx = tx; f.ty = ty; f.tz = tz; f.tyaw = yaw;
}
function updateFollowers(dt) {
  headPose(_o.hp, _q.hq); const yaw = yawOf(_q.hq); const k = 1 - Math.exp(-dt * 4);
  for (const f of followers) {
    if (!f.panel.visible) continue;
    // only re-center when the panel drifts out of a comfortable cone (no constant swimming)
    const dyaw = Math.atan2(Math.sin(yaw - (f.yaw ?? yaw)), Math.cos(yaw - (f.yaw ?? yaw)));
    if (Math.abs(dyaw) > (f.cone ?? 0.35) || f.moving) { f.moving = Math.abs(dyaw) > 0.03; f.yaw = (f.yaw ?? yaw) + dyaw * k * 1.5; }
    const y = f.yaw ?? yaw; const open = f.dyOpen != null && main.visible;
    const tx = _o.hp.x - Math.sin(y) * f.dist + Math.cos(y) * (f.dx || 0), ty = _o.hp.y + (open ? f.dyOpen : f.dy), tz = _o.hp.z - Math.cos(y) * f.dist - Math.sin(y) * (f.dx || 0);
    const m = f.panel.mesh; const kk = 1 - Math.exp(-dt * 10);
    m.position.x += (tx - m.position.x) * kk; m.position.y += (ty - m.position.y) * kk; m.position.z += (tz - m.position.z) * kk;
    m.rotation.set((open ? f.pitchOpen : f.pitch) || 0, y, 0, 'YXZ');
  }
}

/* ================= pointer / interaction ================= */
function makePointer(hand) {
  const geo = new T.CylinderGeometry(0.0022, 0.0022, 1, 6, 1, true); geo.rotateX(Math.PI / 2); geo.translate(0, 0, -0.5);
  const line = new T.Mesh(geo, new T.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.75, toneMapped: false, depthWrite: false, fog: false }));
  line.renderOrder = 40; line.visible = false; line.frustumCulled = false;
  const dot = new T.Mesh(new T.SphereGeometry(0.008, 10, 8), new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, depthTest: false, fog: false }));
  dot.renderOrder = 41; dot.visible = false;
  game.scene.add(line, dot);
  return { hand, line, dot, hit: null, hoverW: null, hoverP: null, scrollT: 0, origin: new T.Vector3(), dir: new T.Vector3() };
}
const LASER_DIR = [0, 0.17, -0.985];
const _hitA = {}, _hitB = {};
function rayHit(origin, dir, maxD = 4, out = _hitA) {
  let best = null;
  for (const P of panelList) {
    if (!P.visible || !P.interactive) continue;
    const m = P.mesh; m.updateWorldMatrix(true, false);
    _m.inv.copy(m.matrixWorld).invert();
    _v[1].copy(origin).applyMatrix4(_m.inv); _v[2].copy(origin).add(dir).applyMatrix4(_m.inv).sub(_v[1]);
    if (Math.abs(_v[2].z) < 1e-6) continue; const t = -_v[1].z / _v[2].z; if (t <= 0 || t > maxD) continue;
    const lx = _v[1].x + _v[2].x * t, ly = _v[1].y + _v[2].y * t;
    if (Math.abs(lx) > P.mw / 2 || Math.abs(ly) > P.mh / 2) continue;
    // world distance (panels have unit scale)
    if (!best || t < best.t) { best = out; best.P = P; best.t = t; best.x = (lx / P.mw + 0.5) * P.W; best.y = (0.5 - ly / P.mh) * P.H; }
  }
  return best;
}
function setHover(ptr, P, w) {
  const prevP = ptr.hoverP, prevW = ptr.hoverW;
  if (prevP === P && prevW === (w?.id || null)) return;
  if (prevP && prevW) { prevP.hover.delete(prevW); prevP.dirty = true; }
  ptr.hoverP = P; ptr.hoverW = w?.id || null;
  if (P && w) { P.hover.add(w.id); P.dirty = true; if (ptr.hand !== 'mouse') haptic(ptr.hand, 0.12, 8); sfx('hover', { vol: 0.5 }); }
}
function click(ptr) {
  const P = ptr.hoverP; if (!P || !ptr.hoverW) return false;
  const w = P.widgets.find((x) => x.id === ptr.hoverW); if (!w?.onClick) return false;
  if (ptr.hand !== 'mouse') haptic(ptr.hand, 0.45, 22);
  sfx('click'); try { w.onClick(); } catch (err) { console.warn('[ui] click', err); }
  P.dirty = true; if (main.visible) main.dirty = true; hudSig = ''; return true;
}
function updatePointer(ptr, dt) {
  const src = input()[ptr.hand];
  if (!src?.connected || !src.pos || !src.quat) { ptr.line.visible = ptr.dot.visible = false; ptr.hit = null; setHover(ptr, null, null); return; }
  ptr.origin.copy(src.pos); ptr.dir.set(LASER_DIR[0], LASER_DIR[1], LASER_DIR[2]).applyQuaternion(src.quat).normalize();
  // the wrist HUD on this same hand can't be pointed at by it
  const hit = rayHit(ptr.origin, ptr.dir, 4, ptr.hand === 'left' ? _hitA : _hitB);
  const valid = hit && !(hit.P === hud && hudHand() === ptr.hand);
  ptr.hit = valid ? hit : null;
  if (valid) {
    const w = hit.P.widgetAt(hit.x, hit.y); setHover(ptr, hit.P, w);
    ptr.line.visible = true; ptr.dot.visible = true;
    ptr.line.position.copy(ptr.origin); ptr.line.quaternion.copy(src.quat); ptr.line.quaternion.multiply(_q.tilt); ptr.line.scale.set(1, 1, hit.t);
    ptr.dot.position.copy(ptr.origin).addScaledVector(ptr.dir, hit.t - 0.002);
    ptr.line.material.color.setHex(w ? 0xffd070 : 0xbfb6d0);
    if (src.pressed?.trigger) click(ptr);
    ptr.scrollT -= dt; const sy = src.stick?.y || 0;
    if (Math.abs(sy) > 0.6 && ptr.scrollT <= 0 && hit.P.onScroll) { if (hit.P.onScroll(sy > 0 ? 1 : -1)) { hit.P.dirty = true; haptic(ptr.hand, 0.2, 10); } ptr.scrollT = 0.22; }
  } else {
    setHover(ptr, null, null);
    if (main.visible) { ptr.line.visible = true; ptr.dot.visible = false; ptr.line.position.copy(ptr.origin); ptr.line.quaternion.copy(src.quat).multiply(_q.tilt); ptr.line.scale.set(1, 1, 0.6); ptr.line.material.color.setHex(0x8a8298); }
    else ptr.line.visible = ptr.dot.visible = false;
  }
}
function hudHand() { return (S().settings?.dominant || 'right') === 'right' ? 'left' : 'right'; }
function attachHud() {
  const hand = hudHand(); const grip = input()[hand]?.grip;
  if (grip && hud.mesh.parent !== grip) {
    grip.add(hud.mesh);
    hud.mesh.position.set(0.0, 0.06, 0.17); hud.mesh.rotation.set(-1.0, 0, 0);
  }
  hud.show(!!grip && input()[hand]?.connected !== false);
}

/* backpack gesture: hand behind/over the shoulder + grip press */
function updateBackpackGesture() {
  const inp = input(); headPose(_o.hp, _q.hq); const yaw = yawOf(_q.hq);
  for (const hand of ['left', 'right']) {
    const h = inp[hand]; if (!h?.connected || !h.pos) { zoneIn[hand] = false; continue; }
    const dx = h.pos.x - _o.hp.x, dy = h.pos.y - _o.hp.y, dz = h.pos.z - _o.hp.z;
    const back = dx * Math.sin(yaw) + dz * Math.cos(yaw);   // + = behind the head
    const horiz = Math.hypot(dx, dz);
    const inZone = back > -0.02 && dy > -0.32 && dy < 0.4 && horiz < 0.55;
    if (inZone && !zoneIn[hand]) haptic(hand, 0.3, 30);
    zoneIn[hand] = inZone;
    if (inZone && h.pressed?.squeeze) { ui.toggleBackpack(); haptic(hand, 0.8, 60); }
  }
}

/* NPC / portal proximity prompts */
function updatePrompt(dt) {
  promptT -= dt; if (promptT > 0) return; promptT = 0.2;
  const w = game.world; headPose(_o.hp, _q.hq);
  let best = null, bd = 2.6;
  for (const n of w?.npcs || []) {
    const p = n.interactPos || n.pos; if (!p) continue; const d = Math.hypot(p.x - _o.hp.x, p.z - _o.hp.z); if (d < bd) { bd = d; best = { type: 'npc', n, p: n.pos || p }; }
  }
  if (w?.area === 'hub') for (const pt of w?.portals || []) {
    if (!pt.pos) continue; const d = Math.hypot(pt.pos.x - _o.hp.x, pt.pos.z - _o.hp.z); if (d < Math.max(3.2, (pt.radius || 1) + 2) && d < bd + 1) { bd = d; best = { type: 'gate', n: pt, p: pt.pos }; }
  }
  if (main.visible) best = null;
  if (!best) { if (prompt.visible) prompt.show(false); promptTarget = null; return; }
  if (promptTarget !== best.n) {
    promptTarget = best.n; const n = best.n;
    if (best.type === 'gate') promptData = { icon: 'portal', name: 'The Rift Gate', sub: 'Travel to the floors', button: 'Travel', action: () => ui.openGate() };
    else {
      const info = SHOP_INFO[n.role];
      const role = n.role;
      promptData = role === 'forge' ? { icon: 'hammer', name: n.name || 'Brannoc', sub: 'The Crucible · forge', button: 'Forge', action: () => ui.openForge(n) }
        : role === 'barter' ? { icon: 'trade', name: n.name || 'Barter Stone', sub: 'Party · trade · duel', button: 'Open', action: () => ui.openSocial() }
        : role === 'gate' ? { icon: 'portal', name: 'The Rift Gate', sub: 'Travel to the floors', button: 'Travel', action: () => ui.openGate() }
        : { icon: role === 'armorShop' ? 'armor' : role === 'weaponShop' ? 'sword' : 'bag', name: n.name || info?.npc || 'Merchant', sub: info?.title || 'Shop', button: 'Shop', action: () => ui.openShop(n) };
    }
    prompt.dirty = true;
  }
  // float above the NPC, turned toward the player
  const p = best.p; const yaw = Math.atan2(_o.hp.x - p.x, _o.hp.z - p.z);
  const px = p.x + (_o.hp.x - p.x) * 0.45, pz = p.z + (_o.hp.z - p.z) * 0.45;   // between you and the NPC, a bit below eye level
  prompt.mesh.position.set(px, _o.hp.y - 0.22, pz); prompt.mesh.rotation.set(-0.2, yaw, 0, 'YXZ');
  prompt.show(true);
}

function updateBoss(dt) {
  bossT -= dt; if (bossT > 0) return; bossT = 0.12;
  let info = null; const duel = game.net?.duel;
  if (duel && (duel.state === 'fight' || duel.state === 'countdown')) info = { name: `Duel vs ${duel.oppName}`, hp: duel.oppHp, maxHp: duel.oppMax || duel.maxHp, duel: true, label: `${Math.ceil(duel.oppHp)} / ${Math.round(duel.oppMax || duel.maxHp)}` };
  else {
    const en = game.enemies; let b = null;
    try { b = typeof en?.boss === 'function' ? en.boss() : typeof en?.activeBoss === 'function' ? en.activeBoss() : null; } catch (_) {}
    if (b && b.engaged === false) b = null;
    if (!b && en?.list && typeof en.boss !== 'function') { headPose(_o.hp, _q.hq); for (const e of (typeof en.list === 'function' ? en.list() : en.list)) if ((e.isBoss || e.boss || e.def?.boss) && (e.alive ?? e.hp > 0) && e.pos && e.pos.distanceTo?.(_o.hp) < 45) { b = e; break; } }
    if (b && (b.alive ?? b.hp > 0)) info = { name: b.name || b.def?.name || data().ENEMIES?.[b.typeId]?.name || 'Boss', hp: b.hp, maxHp: b.maxHp || b.def?.hp || data().ENEMIES?.[b.typeId]?.hp || b.hp };
  }
  const sig = info ? info.name + Math.ceil(info.hp) + info.maxHp : '';
  if (sig !== (bossInfo ? bossInfo.name + Math.ceil(bossInfo.hp) + bossInfo.maxHp : '')) bossP.dirty = true;
  if (info && !bossP.visible) { bossP.show(true); placeFollower(bossP, true); }
  if (!info && bossP.visible) bossP.show(false);
  bossInfo = info;
}

/* desktop mouse (for testing outside VR) */
function setupMouse() {
  const el = game.renderer?.domElement; if (!el) return;
  mouse = { hand: 'mouse', hit: null, hoverW: null, hoverP: null, ndc: new T.Vector2(), has: false, origin: new T.Vector3(), dir: new T.Vector3() };
  const rc = new T.Raycaster();
  const upd = (ev) => { const r = el.getBoundingClientRect(); mouse.ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); mouse.has = true; };
  el.addEventListener('pointermove', upd);
  el.addEventListener('pointerdown', (ev) => { if (game.renderer.xr.isPresenting) return; upd(ev); mouse.pending = true; });
  mouse.update = () => {
    if (!mouse.has || game.renderer.xr.isPresenting) { if (mouse.hoverP) setHover(mouse, null, null); return; }
    rc.setFromCamera(mouse.ndc, game.camera); mouse.origin.copy(rc.ray.origin); mouse.dir.copy(rc.ray.direction);
    const hit = rayHit(mouse.origin, mouse.dir, 10, {}); mouse.hit = hit;
    setHover(mouse, hit?.P || null, hit ? hit.P.widgetAt(hit.x, hit.y) : null);
    if (mouse.pending) { mouse.pending = false; click(mouse); }
  };
  addEventListener('keydown', (e) => { if (e.key === 'i' || e.key === 'b') ui.toggleBackpack(); if (e.key === 'Escape') ui.close(); });
}

/* ================= [u3] wrist attacks card (shows when you turn the wrist toward your face) ================= */
// Pops up ~10 cm above the off-hand wrist HUD, facing your eyes: every skill with its exact button(s) + cooldown.
let skillsP = null, skillsVis = 0, skillsWant = false, skillsSig = '', skillsT = 0, skillsHas = false;
const _sk = {};
function btnBadge(P, x, y, r, label, kind) {   // controller face button / trigger badge
  const c = P.ctx;
  if (kind === 'trigger') {
    const w = r * 4.4, h = r * 1.5;
    P.rect(x - w / 2, y - h / 2, w, h, h / 2, '#3b3446', '#d8cfe6', 3);
    P.text('TRIGGER', x, y + 1, { size: r * 0.78, align: 'center', weight: 900, color: '#f4ecdc', shadow: false });
    return w;
  }
  const g = c.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, '#5a5266'); g.addColorStop(1, '#221d2b');
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = g; c.fill();
  c.lineWidth = 4; c.strokeStyle = '#f0c060'; c.stroke();
  P.text(label, x, y + 2, { size: r * 1.15, align: 'center', weight: 900, color: '#ffffff', shadow: false });
  return r * 2;
}
function offHandMenuKey() { return hudHand() === 'left' ? 'Y' : 'B'; }
function scr_skills(P) {
  const sk = skillList(); const def = game.combat?.def; const c = P.ctx;
  P.rect(4, 4, P.W - 8, P.H - 8, 30, 'rgba(14,12,20,0.93)', 'rgba(240,192,96,0.75)', 4);
  P.text('ATTACKS', 34, 50, { size: 40, weight: 900, serif: true, color: C.gold });
  if (def) P.text(def.name || '', P.W - 34, 50, { size: 32, align: 'right', weight: 800, color: rc(def.rarity), maxW: P.W - 300 });
  c.fillStyle = 'rgba(240,192,96,0.35)'; c.fillRect(30, 88, P.W - 60, 3);
  if (!sk.length) {
    P.text('Hold a weapon to see its attacks', P.W / 2, 200, { size: 36, align: 'center', color: C.dim });
  }
  const twoNoGrip = !!(game.combat?.twoHanded && !game.combat?.gripped);
  sk.slice(0, 2).forEach((k, i) => {
    const y = 104 + i * 176, x = 24, w = P.W - 48, h = 164;
    P.rect(x, y, w, h, 20, k.ready ? 'rgba(47,74,42,0.9)' : 'rgba(42,36,52,0.95)', k.ready ? C.green : 'rgba(255,255,255,0.18)', 3);
    if (!k.ready) P.rect(x, y + h - 12, w * (1 - k.frac), 12, 6, 'rgba(95,220,122,0.55)');
    btnBadge(P, x + 66, y + 62, 44, k.key || '?');
    P.text(k.name, x + 132, y + 44, { size: 42, weight: 800, maxW: w - 340 });
    P.text(k.ready ? 'READY' : k.rem.toFixed(1) + 's', x + w - 24, y + 44, { size: 38, align: 'right', weight: 900, color: k.ready ? C.green : '#ffd27a' });
    P.text(`Press ${k.key} on your ${k.hand === 'left' ? 'left' : 'right'} (weapon) hand`, x + 132, y + 94, { size: 28, color: C.text, weight: 600, maxW: w - 160 });
    if (k.alt) {
      const bw = btnBadge(P, x + 132 + 24 * 2.2, y + 134, 24, '', 'trigger');
      P.text('hold + swing hard', x + 132 + bw + 16, y + 137, { size: 27, color: C.dim, weight: 600, maxW: w - bw - 170 });
    } else if (k.desc) P.text(k.desc, x + 132, y + 136, { size: 25, color: C.faint, weight: 500, maxW: w - 160 });
  });
  const fy = P.H - 46;
  if (twoNoGrip && sk.length) P.text('Two-handed: grip the handle with both hands to use attacks', P.W / 2, fy - 44, { size: 26, align: 'center', color: '#ffb36b', weight: 700, maxW: P.W - 60 });
  const mk = offHandMenuKey();
  const bx = 60; btnBadge(P, bx, fy, 24, mk);
  P.text(`Backpack (or ☰ menu)`, bx + 38, fy + 1, { size: 27, color: C.dim, weight: 600 });
  P.text('Faster swings hit harder', P.W - 34, fy + 1, { size: 27, align: 'right', color: C.dim, weight: 600 });
}
function skillsSignature() {
  const sk = skillList();
  return [game.combat?.def?.id, game.combat?.twoHanded && !game.combat?.gripped, hudHand(), sk.map((k) => k.key + k.name + (k.ready ? 'r' : k.rem.toFixed(1))).join()].join('|');
}
function updateSkillsCard(dt) {
  if (!skillsP) return;
  const hm = hud.mesh;
  let want = false;
  if (hud.visible && hm.parent) {
    hm.updateWorldMatrix(true, false);
    hm.matrixWorld.decompose(_sk.p, _sk.q, _sk.s);
    headPose(_o.hp, _q.hq);
    _sk.n.set(0, 0, 1).applyQuaternion(_sk.q);
    _sk.d.subVectors(_o.hp, _sk.p); const dist = _sk.d.length(); _sk.d.divideScalar(dist || 1);
    const facing = _sk.n.dot(_sk.d);
    want = dist < 0.8 && facing > (skillsWant ? 0.35 : 0.55);   // hysteresis
  }
  skillsWant = want;
  skillsVis = Math.max(0, Math.min(1, skillsVis + (want ? dt * 7 : -dt * 9)));
  if (skillsVis <= 0) { skillsP.show(false); return; }
  // float above the wrist, toward the eyes, facing the head
  _sk.t.copy(_sk.p).addScaledVector(_sk.d, 0.02); _sk.t.y += 0.11;
  const m = skillsP.mesh;
  if (!skillsP.visible || !skillsHas) { m.position.copy(_sk.t); skillsHas = true; } else m.position.lerp(_sk.t, 1 - Math.exp(-dt * 16));
  m.lookAt(_o.hp);
  const s = 0.86 + 0.14 * skillsVis; m.scale.setScalar(s);
  skillsP.mat.opacity = skillsVis;
  skillsP.show(true);
  skillsT -= dt; if (skillsT <= 0) { skillsT = 0.15; const sig = skillsSignature(); if (sig !== skillsSig) { skillsSig = sig; skillsP.dirty = true; } }
}

/* ================= [u3] backpack buttons: ☰ menu button (if the browser exposes it) + off-hand top face button ================= */
// Quest Browser usually reserves the left ☰ button for the system and does not put it in gamepad.buttons; if a browser does
// expose it (any button index >= 7, or the 'standard' mapping's centre buttons), we use it. Always available: the off-hand's
// upper face button (Y on the left hand when you're right-handed, B on the right hand when left-handed), and the shoulder reach.
const menuPrev = { left: [], right: [] };
function updateMenuButtons() {
  const inp = input(); let toggle = false;
  for (const hand of ['left', 'right']) {
    const B = inp[hand]?.src?.gamepad?.buttons; const prev = menuPrev[hand];
    if (B) for (let i = 7; i < B.length && i < 20; i++) { const p = !!B[i]?.pressed; if (p && !prev[i]) toggle = true; prev[i] = p; }
  }
  const off = inp[hudHand()];
  if (off?.connected && off.pressed?.b) toggle = true;
  if (toggle && !deathShown) { ui.toggleBackpack(); haptic(hudHand(), 0.6, 40); }
}

/* ================= [u3] start screen: Normal / PvP Mode ================= */
function setupModeSelect() {
  const menu = document.getElementById('menu'), vr = document.getElementById('vrBtn'); if (!menu || !vr || document.getElementById('modeSel')) return;
  const box = document.createElement('div'); box.id = 'modeSel';
  box.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:8px;';
  const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:12px;';
  const note = document.createElement('div'); note.style.cssText = 'font-size:14px;opacity:0.85;max-width:560px;text-align:center;min-height:38px;line-height:1.4;';
  const mk = (id, label) => { const b = document.createElement('button'); b.dataset.mode = id; b.textContent = label;
    b.style.cssText = 'font-size:18px;font-weight:800;padding:10px 26px;border-radius:12px;cursor:pointer;letter-spacing:1px;color:#fff3dc;';
    b.onclick = () => { game.net?.setMode?.(id); paint(); }; row.appendChild(b); return b; };
  const bN = mk('normal', 'Normal'), bP = mk('pvp', '⚔ PvP Mode');
  const paint = () => {
    const m = game.net?.gameMode || 'normal';
    for (const [b, on, col] of [[bN, m === 'normal', '#ffcf7a'], [bP, m === 'pvp', '#ff6a50']]) {
      b.style.border = '2px solid ' + (on ? col : '#ffffff44'); b.style.background = on ? (b === bP ? 'linear-gradient(#8a1a18,#4a0c0c)' : 'linear-gradient(#6a4a18,#3a260c)') : '#ffffff12';
      b.style.boxShadow = on ? '0 0 16px ' + col + '66' : 'none'; b.style.opacity = on ? '1' : '0.7';
    }
    note.innerHTML = m === 'pvp' ? '<b style="color:#ff8a70">PvP Mode</b>: same world, but outside the <b style="color:#6ee08a">safe zones</b> (town plaza, camps, portals, boss arenas) other players can attack you. You only meet PvP-Mode players.'
      : '<b style="color:#ffcf7a">Normal</b>: co-op adventure. Players can only fight in accepted duels.';
  };
  const lab = document.createElement('div'); lab.textContent = 'GAME MODE'; lab.style.cssText = 'font-size:13px;letter-spacing:4px;opacity:0.7;';
  box.append(lab, row, note); menu.insertBefore(box, vr); paint();
  game.on?.('modeChanged', paint); game.on?.('booted', paint);
}

/* ================= init / update ================= */
export function init(g) {
  game = g; T = g.THREE; g.ui = ui;
  for (let i = 0; i < _v.length; i++) _v[i] = new T.Vector3();
  _o.hp = new T.Vector3(); _o.anchor = new T.Vector3(); _q.hq = new T.Quaternion(); _m.inv = new T.Matrix4();
  _q.tilt = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, -1), new T.Vector3(...LASER_DIR).normalize());
  const mk = (name, w, h, m, o) => (panels[name] = new Panel(name, w, h, m, o));
  main = mk('main', 1200, 800, 0.96);
  hud = mk('hud', 560, 290, 0.15, { renderOrder: 25 }); hud.interactive = false; hud.setScreen(scr_hud);
  toastP = mk('toast', 1200, 270, 0.85, { interactive: false, onTop: true }); toastP.setScreen(scr_toast);
  banner = mk('banner', 1100, 260, 0.9, { interactive: false, onTop: true }); banner.setScreen(scr_banner);
  bossP = mk('boss', 1000, 120, 1.0, { interactive: false }); bossP.setScreen(scr_boss);
  deathP = mk('death', 800, 420, 0.8, { onTop: true }); deathP.setScreen(scr_death);
  popup = mk('popup', 800, 320, 0.62, { onTop: true }); popup.setScreen(scr_popup);
  prompt = mk('prompt', 640, 140, 0.72); prompt.setScreen(scr_prompt);
  skillsP = mk('skills', 900, 560, 0.21, { renderOrder: 26, interactive: false }); skillsP.interactive = false; skillsP.setScreen(scr_skills);   // [u3]
  for (const k of ['p', 's', 'n', 'd', 't']) _sk[k] = new T.Vector3(); _sk.q = new T.Quaternion();   // [u3]
  for (const P of Object.values(panels)) { g.scene.add(P.mesh); panelList.push(P); }
  deathP.mesh.renderOrder = 10001; banner.mesh.renderOrder = 10001;   // above main.js's fade sphere
  followers = [
    { panel: toastP, dist: 1.3, dy: -0.34, pitch: 0.2, cone: 0.5, dyOpen: 0.42, pitchOpen: -0.15 },
    { panel: banner, dist: 1.5, dy: 0.12, cone: 0.25 },
    { panel: bossP, dist: 1.6, dy: 0.44, pitch: -0.2, cone: 0.45 },
    { panel: deathP, dist: 1.2, dy: -0.05, cone: 0.3 },
    { panel: popup, dist: 0.9, dy: -0.2, pitch: 0.15, cone: 0.4 },
  ];
  pointers.left = makePointer('left'); pointers.right = makePointer('right');
  setupMouse();
  setupModeSelect();   // [u3] start-screen mode choice

  g.on?.('toast', (e) => ui.toast(e?.text, e?.kind));
  g.on?.('itemsChanged', () => { if (main.visible) main.dirty = true; hudSig = ''; });
  g.on?.('equip', () => { if (main.visible) main.dirty = true; });
  g.on?.('money', () => { hudSig = ''; if (main.visible) main.dirty = true; });
  g.on?.('xp', () => { hudSig = ''; });
  g.on?.('levelUp', (e) => { ui.banner('LEVEL UP!', `You reached level ${e?.level ?? S().level}`, C.gold, 3.5); hudSig = ''; });
  g.on?.('bossDefeated', (e) => ui.banner('VICTORY', `The boss of floor ${String(e?.floor ?? '').replace(/\D/g, '') || '?'} has fallen`, '#ffb52e', 4.5));
  g.on?.('playerDied', (e) => { if (e?.duel) return; deathShown = true; deathP.dirty = true; deathP.show(true); placeFollower(deathP, true); ui.close(); });
  g.on?.('playerRespawn', () => { deathShown = false; deathP.show(false); });
  g.on?.('areaChanged', (e) => { ui.close(); promptTarget = null; prompt.show(false); const nm = e?.area === 'hub' ? 'Emberhold' : (data().FLOORS || []).find((f) => f.id === e?.area)?.name; if (nm) ui.banner(nm, e?.area === 'hub' ? 'The town on the cliff' : 'Floor ' + String(e.area).replace(/\D/g, ''), '#f4ecdc', 3); });
  g.on?.('settingsChanged', () => { hudSig = ''; if (hud.mesh.parent) hud.mesh.parent.remove(hud.mesh); });
  g.on?.('net:request', (r) => { requests.push({ ...r, expires: performance.now() + (r.ttl || 20000) }); if (!popupReq) nextPopup(); });
  g.on?.('net:requestClosed', (r) => { const i = requests.findIndex((x) => x.id === r?.id); if (i >= 0) requests.splice(i, 1); if (popupReq?.id === r?.id) { popupReq = null; nextPopup(); } });
  for (const ev of ['net:players', 'net:party', 'net:status']) g.on?.(ev, () => { if (main.visible) main.dirty = true; hudSig = ''; });
  g.on?.('net:trade', (t) => {
    if (t?.opened && !(main.visible && st.screen === 'trade')) ui.open('trade');
    if (main.visible && st.screen === 'trade') main.dirty = true;
    if (t?.closed && st.screen === 'trade') ui.close();
  });
  g.on?.('net:duel', (d) => { hudSig = ''; bossT = 0; if (d?.countdown != null) ui.banner(d.countdown > 0 ? String(d.countdown) : 'FIGHT!', d.countdown > 0 ? 'Duel vs ' + (d.oppName || '') : 'First to 0 HP loses', '#ff9a3c', 0.95); if (d?.over) ui.banner(d.won ? 'YOU WIN' : 'DEFEAT', d.won ? 'You won the duel!' : `${d.oppName || 'Opponent'} won the duel`, d.won ? C.gold : '#ff6b6b', 3.5); });
  return ui;
}

let closeCheckT = 0;
export function update(dt) {
  if (!game) return;
  attachHud();
  updateBackpackGesture();
  updateMenuButtons();   // [u3]
  updatePrompt(dt);
  updateBoss(dt);
  for (const h of ['left', 'right']) updatePointer(pointers[h], dt);
  mouse?.update?.();
  // auto-close the main panel when walking away from it
  closeCheckT -= dt;
  if (main.visible && closeCheckT <= 0) { closeCheckT = 0.3; headPose(_o.hp, _q.hq); if (_o.hp.distanceTo(main.mesh.position) > 3.2) ui.close(); }
  // timers
  if (bannerT > 0) { bannerT -= dt; banner.mat.opacity = Math.min(1, bannerT / 0.5); if (bannerT <= 0) banner.show(false); }
  if (toastP.visible && (toastP._fade = (toastP._fade || 0) + dt) > 0.25) {   // redraw only when the visible set changes
    toastP._fade = 0; const now = performance.now(); let n = 0; for (const t of toasts) if (now - t.t < 4200) n++;
    if (n !== toastP._n) { toastP._n = n; toastP.dirty = true; } if (!n) toastP.show(false);
  }
  if (popupReq) { if (performance.now() > popupReq.expires) respond(false); else if ((popup._t = (popup._t || 0) + dt) > 1) { popup._t = 0; popup.dirty = true; } }
  hudT -= dt; if (hudT <= 0 && hud.visible) { hudT = 0.2; const sig = hudSignature(); if (sig !== hudSig) { hudSig = sig; hud.dirty = true; } }
  updateFollowers(dt);
  updateSkillsCard(dt);   // [u3]
  // redraw at most 2 big panels per frame
  let budget = 2;
  for (const P of panelList) { if (P.visible && P.dirty && budget > 0) { P.redraw(); if (P.W * P.H > 400000) budget--; } }
}
export default { init, update };
