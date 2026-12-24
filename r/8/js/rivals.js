// SwordSlash 27 RPG — rivals.js [play]: the eight duellists of the Rival Ladder (used by modes.js).
// A rival is an enemy with a brain of its own (enemies.js: opts.brain). It wears the same body as a player (body.js createRemote: real armour, a real
// weapon in the hand, arms by IK, legs that walk), and it really fences: the blade travels a path, hits what it touches and stops at your blade.
//   guard   he holds his weapon where he believes yours will come from. He reads your blade with a delay (react): change sides quickly and you get through.
//   attack  raise (a glint on the blade = this one is real) -> cut or thrust along a path -> recovery. No glint = a feint.
//   you     blade in the way = blocked ; blade swung against his = parried, he stands open ; step or duck out of the path = he hits air.
// makeRival(game, R, lv, cb) -> { model, def, brain } for enemies.spawn('rival_' + R.id, pos, { def, model, brain })
let G = null, T = null, trail = null;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), ease = (u) => u * u * (3 - 2 * u), rnd = (a, b) => a + Math.random() * (b - a), pick = (l) => l[(Math.random() * l.length) | 0];

/* poses: h = main hand (right, up from the ground, forward), b = where the blade points, in the fighter's own frame (metres / directions) */
const P = (h, b) => ({ h, b });
const GUARD = { mid: P([0.15, 1.08, 0.36], [-0.16, 0.74, 0.62]), right: P([0.33, 1.04, 0.33], [0.1, 0.95, 0.3]), left: P([-0.14, 1.08, 0.35], [-0.12, 0.95, 0.3]), high: P([0.24, 1.5, 0.34], [-0.94, 0.26, 0.24]), low: P([0.26, 1.02, 0.36], [-0.5, -0.72, 0.5]) };
const GUARD2 = { mid: P([0.12, 1.02, 0.34], [-0.1, 0.78, 0.6]), right: P([0.26, 1.02, 0.32], [0.16, 0.93, 0.3]), left: P([-0.08, 1.05, 0.34], [-0.2, 0.93, 0.3]), high: P([0.2, 1.42, 0.34], [-0.95, 0.2, 0.2]), low: P([0.2, 0.98, 0.34], [-0.55, -0.66, 0.5]) };
const GUARDS = { mid: P([0.12, 1.06, 0.36], [-0.12, 0.18, 0.97]), right: P([0.24, 1.1, 0.34], [0.3, 0.72, 0.62]), left: P([-0.02, 1.1, 0.34], [-0.42, 0.7, 0.58]), high: P([0.2, 1.38, 0.34], [-0.86, 0.34, 0.38]), low: P([0.16, 1.02, 0.34], [-0.3, -0.5, 0.8]) };
const MOVES = {   // w raise, m where it meets you, e follow-through ; dmg ; wu = raise time factor ; st = strike seconds ; lunge m/s
  R: { w: P([0.44, 1.38, 0.0], [0.62, 0.68, -0.4]), m: P([0.12, 1.24, 0.5], [0, 0.06, 1]), e: P([-0.24, 1.0, 0.3], [-0.94, -0.2, 0.3]), dmg: 1, wu: 1, st: 0.26, lunge: 1.6 },
  L: { w: P([-0.2, 1.34, 0.14], [-0.8, 0.56, -0.24]), m: P([0.1, 1.22, 0.5], [0, 0.04, 1]), e: P([0.46, 1.02, 0.26], [0.9, -0.2, 0.38]), dmg: 1, wu: 1, st: 0.26, lunge: 1.6 },
  O: { w: P([0.2, 1.74, 0.02], [0.06, 0.72, -0.7]), m: P([0.08, 1.42, 0.5], [0, 0.3, 0.95]), e: P([0.06, 0.88, 0.42], [0, -0.62, 0.78]), dmg: 1.35, wu: 1.2, st: 0.28, lunge: 1.8 },
  T: { w: P([0.27, 1.12, -0.06], [-0.12, 0.1, 0.98]), m: P([0.05, 1.26, 0.6], [-0.03, 0.02, 1]), e: P([0.05, 1.26, 0.6], [-0.03, 0.02, 1]), dmg: 0.95, wu: 0.9, st: 0.2, lunge: 3.4, thrust: true },
  U: { w: P([0.34, 0.92, 0.0], [0.42, -0.66, -0.4]), m: P([0.1, 1.05, 0.5], [0, -0.05, 1]), e: P([-0.1, 1.5, 0.36], [-0.4, 0.86, 0.3]), dmg: 1.1, wu: 1, st: 0.27, lunge: 1.8 },                     // rising cut
  S: { w: P([0.42, 1.12, -0.1], [0.86, 0.08, -0.5]), m: P([0.08, 1.1, 0.48], [0, 0.0, 1]), e: P([-0.34, 1.08, 0.2], [-0.97, 0.05, 0.05]), dmg: 1.5, wu: 1.35, st: 0.34, lunge: 1.2, wide: true },       // wide sweep: duck under it or stay out of reach
};

export const RIVALS = [
  { id: 'pip', name: 'Pip Harrow', title: 'the Eager Squire', weapon: 'sw_tinker', armor: 'ar_hidejerkin', face: 3, eye: 1.5, floor: 'floor1', color: '#8fd05a', hp: 14, dmg: 0.1, wu: 0.95, gap: 0.55, rest: [1.0, 1.9], react: 0.6, guard: 0.45, dodge: 0, counter: 0, open: 1.6, poise: 9, spd: 1.7, combos: ['R', 'L', 'O', 'RL'], half: { combos: ['RL', 'LR', 'O', 'RO'], rest: [0.7, 1.4], wu: 0.85 },
    voice: { pitch: 210, rate: 9.5, formant: 1.15 }, teach: 'Hold your blade in the way of his.',
    lines: { intro: "I practised all week! Well... since breakfast. Ready?", hit: ['Did that land? It landed!', 'Oh! Sorry! Not sorry!'], parried: ['Whoa! My arm!', 'How did you do that?!'], hurt: ['Ow! Good one!', 'I saw that coming. Mostly.'], half: "Right! Now I'm using the fancy ones!", lose: "You're amazing. Can we go again? Can we go again?!", win: "I WON? I won! Hey, watch my blade: it flashes before a real cut. Put yours in front of it!" } },
  { id: 'odda', name: 'Odda Brack', title: 'the Quarry Queen', weapon: 'ax_hogtusk', armor: 'ar_rootbark', face: 6, eye: 1.72, floor: 'floor2', color: '#e08a3a', hp: 21, dmg: 0.16, wu: 1.0, gap: 0.38, rest: [0.7, 1.3], react: 0.55, guard: 0.4, dodge: 0, counter: 0, open: 1.3, poise: 3, spd: 2.0, tire: 5, combos: ['RLO', 'OO', 'RU', 'LRO'], half: { combos: ['RLRO', 'OOO', 'LRLO'], rest: [0.6, 1.1], spd: 2.4 },
    voice: { pitch: 120, rate: 7, formant: 0.85 }, teach: 'Let her swing herself tired.',
    lines: { intro: "I split stone before breakfast. You don't look like stone.", hit: ['HA! Down you go!', 'Felt that in my boots!'], parried: ['Hngh! Strong wrists.', 'Oi! That was my good arm!'], hurt: ['Harder! I barely felt it!', 'Heh. Tickles.'], tired: ['Huff... hold on... huff...', 'Give me... a moment...'], half: "NOW I'm awake!", lose: "Ha! Knocked flat by somebody your size. Drinks are on me.", win: "All that chopping empties the lungs, mind. When I puff, that's when you hit me. Don't tell anybody." } },
  { id: 'wend', name: 'Sister Wend', title: 'Keeper of the Long Road', weapon: 'sp_frostlance', armor: 'ar_furlined', face: 7, eye: 1.62, floor: 'floor3', color: '#9fd8ff', hp: 18, dmg: 0.066, wu: 0.9, gap: 0.46, rest: [0.8, 1.5], react: 0.45, guard: 0.55, dodge: 0.35, counter: 0.1, open: 1.2, poise: 2, spd: 2.3, keep: 0.75, combos: ['T', 'TT', 'TR', 'S'], half: { combos: ['TTT', 'TS', 'tR', 'TT'], rest: [0.5, 1.0] },
    voice: { pitch: 175, rate: 6, formant: 1.0 }, teach: 'Get past the point of the spear.',
    lines: { intro: "The road is long, and so is my spear. Walk it, if you can.", hit: ['Too far away, traveller.', 'Every step must be earned.'], parried: ['You turned the point aside. Good.', 'Oh. You are close.'], hurt: ['There. You found the way in.', 'Mm. Well stepped.'], half: "Then let us walk a little faster.", lose: "You did not fear the point. Few learn that. Go well.", win: "A spear is only sharp at the end, child. Knock it aside and step in." } },
  { id: 'corvin', name: 'Corvin Lisle', title: 'the Smiling Liar', weapon: 'rp_cinderlace', armor: 'ar_emberhold', face: 0, eye: 1.68, floor: 'floor1', color: '#e0607a', hp: 22, dmg: 0.088, wu: 0.66, gap: 0.36, rest: [0.55, 1.2], react: 0.34, guard: 0.62, dodge: 0.3, counter: 0.35, open: 1.1, poise: 2, spd: 2.5, combos: ['rL', 'lR', 'T', 'tT', 'TT', 'oT'], half: { combos: ['rlT', 'lrT', 'TTT', 'tL', 'oU'], rest: [0.45, 0.9] },
    voice: { pitch: 150, rate: 9, formant: 1.05 }, teach: 'Only the blade that flashes is real.',
    lines: { intro: "I shall strike from the left. Or did I mean the right? Do keep up.", hit: ['Fooled you! Again!', 'You believed me? How sweet.'], parried: ['You were not supposed to look there!', 'Rude!'], hurt: ['Mind the shirt!', 'A lucky guess, surely.'], half: "Fine. No more manners.", lose: "Beaten honestly. How embarrassing. Tell people I tripped.", win: "Darling, only a real cut glitters. The rest is theatre." } },
  { id: 'maeve', name: 'Maeve Duskwater', title: 'the Quiet Knife', weapon: 'dg_nightwhisper', armor: 'ar_ashwalker', face: 5, eye: 1.58, floor: 'floor4', color: '#b765ff', hp: 21, dmg: 0.095, wu: 0.55, gap: 0.27, rest: [0.6, 1.2], react: 0.3, guard: 0.35, dodge: 0.65, counter: 0.15, open: 1.05, poise: 2, spd: 3.3, flank: true, combos: ['RLR', 'TT', 'LRT', 'RLU'], half: { combos: ['RLRL', 'TTT', 'LRLT', 'rLRT'], rest: [0.45, 0.9] },
    voice: { pitch: 190, rate: 7.5, formant: 1.1 }, teach: 'Keep turning with her and use your reach.',
    lines: { intro: "...", hit: ['Behind you.', 'Slow.'], parried: ['Tch.', 'Good ears.'], hurt: ['...!', 'Hm.'], half: "You are still standing. Interesting.", lose: "...You are loud. But you are good.", win: "My arm is short. Yours was longer. Think about it." } },
  { id: 'harl', name: 'Harl Ironmarch', title: 'the Last Wall', weapon: 'gs_drownedking', armor: 'ar_drownlord', face: 2, eye: 1.78, floor: 'floor4', color: '#4ad0b0', hp: 25, dmg: 0.14, wu: 1.0, gap: 0.5, rest: [0.6, 1.2], react: 0.4, guard: 0.6, dodge: 0, counter: 0.2, open: 1.25, poise: 4, spd: 1.9, chip: 0.16, combos: ['S', 'RL', 'O', 'SO', 'RS'], half: { combos: ['SU', 'RLS', 'OS', 'sO'], rest: [0.5, 1.0], wu: 0.9 },
    voice: { pitch: 92, rate: 5.5, formant: 0.78 }, teach: 'Duck the wide sweeps, then step in.',
    lines: { intro: "I have held bridges against armies. You are one person. Begin.", hit: ['Hold your ground!', 'You stood where the sword was.'], parried: ['Hrm! Well met!', 'That... should have moved you.'], hurt: ['A dent. No more.', 'Hah. Good steel.'], half: "Enough. Now the wall walks.", lose: "The wall is down. I am proud it was you.", win: "When my blade goes level with the ground, get under it. Then I am slow. Everybody is, once." } },
  { id: 'yori', name: 'Yori Ashenveil', title: 'the Still Water', weapon: 'kt_drownedmoon', armor: 'ar_galerunner', face: 1, eye: 1.64, floor: 'floor3', color: '#5fb8d8', hp: 24, dmg: 0.115, wu: 0.6, gap: 0.33, rest: [2.4, 4.2], react: 0.2, guard: 0.86, dodge: 0.25, counter: 0.75, open: 1.1, poise: 2, spd: 2.3, combos: ['R', 'U', 'RL', 'T'], half: { combos: ['RLU', 'UR', 'rU', 'TL'], rest: [1.2, 2.2], counter: 0.6 },
    voice: { pitch: 140, rate: 5, formant: 0.95 }, teach: 'Do not rush. Show one side, cut the other.',
    lines: { intro: "I have waited all day. I can wait longer. Can you?", hit: ['You hurried.', 'Breathe first. Then cut.'], parried: ['Ah.', 'You waited. Good.'], hurt: ['The water moves.', 'Beautiful.'], half: "Very well. I will come to you.", lose: "You were patient, and then you were not. Perfect.", win: "I look where your blade is, not where it will be. Do you see?" } },
  { id: 'aurelle', name: 'Aurelle Thorne', title: 'the Unbowed', weapon: 'sw_caericsoath', armor: 'ar_stormbound', face: 6, eye: 1.7, floor: 'floor5', color: '#ffcf5a', hp: 37, dmg: 0.11, wu: 0.6, gap: 0.32, rest: [0.6, 1.2], react: 0.24, guard: 0.72, dodge: 0.35, counter: 0.4, open: 1.0, poise: 2, spd: 2.7, combos: ['RL', 'rL', 'TT', 'LRO', 'URL'], champion: true,
    stages: [{ at: 0.66, weapon: 'gs_stormspire', say: 'Good. Then I may use the heavy one.', set: { combos: ['S', 'RL', 'SO', 'rS', 'OU'], wu: 0.82, gap: 0.42, spd: 2.2, dmg: 0.135, react: 0.32, chip: 0.16 } }, { at: 0.33, weapon: 'rp_galesong', say: 'Thirty years unbowed. Come and take it from me!', set: { combos: ['tT', 'rLT', 'TTT', 'lRT', 'oUT'], wu: 0.52, gap: 0.27, spd: 3.0, dmg: 0.09, react: 0.2, chip: 0, rest: [0.4, 0.8] } }],
    voice: { pitch: 165, rate: 6.5, formant: 1.0 }, teach: 'Everything the others taught you.',
    lines: { intro: "Seven of my friends say you are worth my time. I have never knelt. Show me.", hit: ['Again. Stand up straight.', 'I have seen better. From you.'], parried: ['Yes! Like that!', 'Finally, somebody who looks!'], hurt: ['There it is!', 'Now we are fencing!'], half: '', lose: "So this is what the floor looks like. ...Thank you. The title is yours.", win: "You are close. Closer than you think. I will be here." } },
];

const _f = {}, V = () => new T.Vector3();
function boot(g) {
  if (G) return; G = g; T = g.THREE;
  for (const k of ['a', 'b', 'c', 'd', 'e', 'x', 'y', 'z', 'pa', 'pb']) _f[k] = V(); _f.m = new T.Matrix4(); _f.q = new T.Quaternion(); _f.eu = new T.Euler(0, 0, 0, 'YXZ');
}
/** the light a rival's blade leaves behind (one mesh, made at the start so that its shader is ready) */
export function initRivals(g) {
  boot(g); const N = 14, geo = new T.BufferGeometry(), pos = new Float32Array(N * 6), col = new Float32Array(N * 6), idx = [];
  for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  geo.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage)); geo.setAttribute('color', new T.BufferAttribute(col, 3).setUsage(T.DynamicDrawUsage)); geo.setIndex(idx);
  const mesh = new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false, fog: false }));
  mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 4; mesh.name = 'rivalTrail'; g.scene.add(mesh);
  const pts = []; for (let i = 0; i < N; i++) pts.push({ b: V(), t: V(), k: 0 });
  trail = { mesh, pts, n: 0, c: new T.Color(1, 0.8, 0.5),
    push(b, t, k) { const p = pts[trail.n = (trail.n + 1) % N]; p.b.copy(b).lerp(t, 0.35); p.t.copy(t); p.k = k; },
    draw(dt) { let any = false; for (const p of pts) { p.k = Math.max(0, p.k - dt * 5.5); if (p.k > 0.01) any = true; } mesh.visible = any; if (!any) return;
      for (let i = 0; i < N; i++) { const p = pts[(trail.n - i + N) % N], o = i * 6, k = p.k * p.k * 0.6; pos[o] = p.b.x; pos[o + 1] = p.b.y; pos[o + 2] = p.b.z; pos[o + 3] = p.t.x; pos[o + 4] = p.t.y; pos[o + 5] = p.t.z; col[o] = col[o + 1] = col[o + 2] = 0; col[o + 3] = trail.c.r * k; col[o + 4] = trail.c.g * k; col[o + 5] = trail.c.b * k; }
      geo.attributes.position.needsUpdate = geo.attributes.color.needsUpdate = true; },
    clear() { for (const p of pts) p.k = 0; mesh.visible = false; } };
}

/** expected health and damage of somebody of this level with fitting gear: rivals are always your match, better gear still helps */
export function measureOf(lv) { return { hit: (8 + lv * 2.3) * 1.18, hp: 100 + (lv - 1) * 14 + (10 + lv * 9) * 1.15 }; }

export function makeRival(g, R0, lv, cb = {}) {
  boot(g); const items = g.data.ITEMS, M = measureOf(lv), R = { ...R0 };
  const rb = g.body.createRemote({ armorId: R.armor, face: R.face, full: true }), S = rb.state;
  const spare = [];   // the champion's other weapons are made beforehand (no hitch in the middle of the duel)
  for (const s of R.stages || []) { try { const w = g.models.buildWeapon(items[s.weapon], { upg: 0 }); w.group.visible = false; g.scene.add(w.group); spare.push(w); } catch (e) { /* built when needed */ } }
  const root = new T.Group(); root.name = 'rival:' + R.id;
  const wb = V(), wt = V(), seg = { base: wb, tip: wt }, none = [];
  const caps = [{ a: V(), b: V(), r: 0.13, part: 'head' }, { a: V(), b: V(), r: 0.19, part: 'body' }, { a: V(), b: V(), r: 0.13, part: 'leg' }];
  const cur = { h: V(), b: V(), ed: V() }, want = { h: V(), b: V() }, start = { h: V(), b: V() };
  let L = 0.95, two = false, set = GUARD, reach = 1.6, dA = 1.35, base0 = 0.12;
  function arm(id) {
    const it = items[id]; rb.setWeapon(it, 0, 'right'); const w = rb.weapon; two = it.hands === 2; set = it.type === 'spear' ? GUARDS : two ? GUARD2 : GUARD;
    const off = w?.gripOffset?.y || 0; L = (w?.tip?.y ?? 0.95) - off; base0 = (w?.base?.y ?? 0.12) - off; reach = 0.5 + L * 0.97 + 0.15; dA = Math.max(0.85, reach - 0.28); R.type = it.type;
  }
  arm(R.weapon);
  const model = { root, height: R.eye + 0.13, radius: 0.34, get weapon() { return B.armed ? seg : null; }, setAnim() {}, update() {}, flash() {}, capsules: () => (B.armed ? caps : none),
    dispose() { rb.dispose(); for (const w of spare) { w.group.removeFromParent(); try { w.dispose?.(); } catch (e) { /* ignore */ } } trail?.clear(); root.removeFromParent(); } };
  const def = { id: 'rival_' + R.id, name: R.name, level: lv, hp: Math.round(M.hit * R.hp), dmg: M.hp * R.dmg, xp: 0, money: 0, speed: R.spd, reach: dA, windup: R.wu, aggro: 99, blockable: true, blood: 'none', mat: 'armor', body: 0.32, floor: 0, rival: true };

  const B = { R, armed: false, state: 'wait', t: 0, seq: null, i: 0, stats: { blocked: 0, parried: 0, hitMe: 0, hitHim: 0, dodged: 0 }, get dA() { return dA; }, get weaponLen() { return L; }, body: rb };
  let cool = 1.2, sdir = Math.random() < 0.5 ? 1 : -1, sT = 2, gx = 0, gy = 1.2, foolT = 0, swinging = false, hurtN = 0, hurtT = 0, poiseT = 0, swings = 0, eye = R.eye, lean = 0, side = 0, wu = 1, struck = false, glint = false, stage = 0, halfDone = false, hopX = 0, hopZ = 0, hopV = 0, gpose = 'mid', gT = 0, talkT = 0, blockN = 0, dodgeNext = 0, beatT = 0, missed = false, readT = 0, press = 0;
  const say = (key, force) => { if (!force && G.time < talkT) return; const l = R.lines[key]; const t = Array.isArray(l) ? pick(l) : l; if (!t) return; talkT = G.time + 5; cb.say?.(t); };
  B.say = say;
  const go = (s, t) => { B.state = s; B.t = t; };
  const local = (v, e, out) => { const s = Math.sin(e.yaw), c = Math.cos(e.yaw), dx = v.x - e.pos.x, dz = v.z - e.pos.z; return out.set(-c * dx + s * dz, v.y - e.pos.y, s * dx + c * dz); };   // (right, up, forward)
  const world = (v, e, out, dir) => { const s = Math.sin(e.yaw), c = Math.cos(e.yaw); out.set(-c * v.x + s * v.z, v.y, s * v.x + c * v.z); return dir ? out : out.add(e.pos); };
  const dirSlerp = (a, b, k, out) => { const d = clamp(a.dot(b), -1, 1), w = Math.acos(d); if (w < 1e-3) return out.copy(b); const s = Math.sin(w); if (s < 1e-3) return out.lerpVectors(a, b, k).normalize(); const p = Math.sin((1 - k) * w) / s, q = Math.sin(k * w) / s; return out.set(a.x * p + b.x * q, a.y * p + b.y * q, a.z * p + b.z * q); };
  const setP = (o, p) => { o.h.fromArray(p.h); o.b.fromArray(p.b).normalize(); o.h.y *= R.eye / 1.62; return o; };
  const W0 = { h: V(), b: V() }, M0 = { h: V(), b: V() }, E0 = { h: V(), b: V() };
  function toward(p, rate, dt) { setP(want, p); const k = 1 - Math.exp(-rate * dt); cur.h.lerp(want.h, k); dirSlerp(cur.b, want.b, k, _f.c); cur.b.copy(_f.c).normalize(); }
  /** hand and blade in the world from the current pose */
  function blade(e) { world(cur.h, e, _f.a); _f.a.x += Math.sin(e.yaw) * lean; _f.a.z += Math.cos(e.yaw) * lean; _f.a.y += (eye - R.eye) * 0.8; world(cur.b, e, _f.b, true).normalize(); wb.copy(_f.a).addScaledVector(_f.b, base0); wt.copy(_f.a).addScaledVector(_f.b, L); }
  function rage(o) { Object.assign(R, o); if (o.dmg) def.dmg = M.hp * o.dmg; }

  function begin(e, seq, quick) {   // start a sequence of cuts: 'RL' ; small letters are feints
    B.seq = seq; B.i = 0; raise(e, quick);
  }
  function raise(e, quick) {
    const ch = B.seq[B.i], up = ch.toUpperCase(), m = MOVES[up]; B.m = m; B.feint = ch !== up; struck = false; glint = false; missed = false;
    wu = (B.feint ? 0.34 : (B.i ? R.gap + 0.1 * (m.wu - 1) : R.wu * m.wu) * (quick || 1)); go('wind', wu); start.h.copy(cur.h); start.b.copy(cur.b); setP(W0, m.w); setP(M0, m.m); setP(E0, m.e);
    G.audio?.play?.(B.feint ? 'whoosh' : 'tell', { pos: e.pos, vol: B.feint ? 0.3 : 0.5, pitch: B.feint ? 1.6 : two ? 0.75 : 1.2 });
  }
  function rest(k = 1) { cool = rnd(R.rest[0], R.rest[1]) * k; }
  function next(e) {   // after a cut that was not parried
    if (!B.seq) { if (B.state !== 'won') go('rec', 0.3); return; }
    swings++; B.i++;
    if (B.i < B.seq.length) return raise(e);
    B.seq = null; rest();
    if (R.tire && swings >= R.tire) { swings = 0; go('tired', 2.1); say('tired', true); G.audio?.play?.('hurt', { pos: e.pos, pitch: 0.7, vol: 0.5 }); return; }
    go('rec', 0.32);
  }
  function openUp(e, secs) { B.seq = null; swings = 0; rest(0.7); go('open', secs); }
  function hop(e, dx, dz, dist, t = 0.3) { const l = Math.hypot(dx, dz) || 1; hopX = dx / l; hopZ = dz / l; hopV = dist / t; go('hop', t); G.audio?.play?.('whoosh', { pos: e.pos, vol: 0.3, pitch: 1.2 }); }
  function met(e, parry) {   // his moving blade ran into yours
    const at = _f.d.lerpVectors(wb, wt, 0.75), C = G.combat, hand = C.mainHand, off = C.offHand; struck = true;
    if (parry) {
      B.stats.parried++; C.sparks(at, 46, 0xbfe4ff, 5); C.flashBlade?.(0xcfe8ff, 0.3); G.audio?.play?.('parry', { pos: at, vol: 1 }); G.input.haptic(hand, 1, 90); if (C.gripped) G.input.haptic(off, 0.9, 90);
      G.emit('enemyParried', { id: e.id, pos: at.clone(), rival: true }); openUp(e, R.open); say('parried');
    } else {
      B.stats.blocked++; C.sparks(at, 24, 0xffd27a, 3.4); G.audio?.play?.('clang', { pos: at, vol: 0.9 }); G.input.haptic(hand, 0.75, 70); if (C.gripped) G.input.haptic(off, 0.7, 70);
      if (R.chip) G.player.damage(def.dmg * B.m.dmg * R.chip * (C.gripped ? 0.4 : 1), 'rival');   // very heavy weapons press through a held blade a little
      go('bounce', 0.24);
    }
    G.emit('clash', { pos: at.clone(), kind: 'enemy', enemyId: e.id, parried: parry, force: 1 });
  }
  /** his blade between k0 and k1 of the cut: your blade in the way? your body in the way? */
  function sweep(e, k0, k1, dt) {
    const n = Math.max(2, Math.ceil((k1 - k0) / 0.06)), C = G.combat, h = G.input.head.pos, alive = G.player?.alive;
    for (let i = 1; i <= n; i++) {
      const k = k0 + (k1 - k0) * i / n; let p = k / 0.55;
      if (k < 0.55) { p = ease(Math.min(1, p)) * 0.5 + p * 0.5; cur.h.lerpVectors(start.h, M0.h, p); dirSlerp(start.b, M0.b, p, _f.c); } else { p = (k - 0.55) / 0.45; cur.h.lerpVectors(M0.h, E0.h, p); dirSlerp(M0.b, E0.b, p, _f.c); }
      cur.b.copy(_f.c).normalize(); _f.e.copy(wt); blade(e); if (i === n || i * 2 === n) trail?.push(wb, wt, 1);
      cur.ed.subVectors(wt, _f.e); if (struck || !alive) continue;
      if (k > 0.12 && C?.weapon && !C.limp && C.bladeNear(wb, wt) < 0.1) { met(e, C.speed > 1.7); return; }
      if (k < 0.2 || k > 0.92) continue;
      const lo = G.world?.groundAt?.(h.x, h.z) ?? e.pos.y; _f.pa.set(h.x, h.y - 0.02, h.z); _f.pb.set(h.x, Math.max(lo + 0.5, h.y - 0.85), h.z);
      const d = C.segSegDist(wb, wt, _f.pa, _f.pb, _f.x, _f.y);
      if (d < 0.19) {
        struck = true; B.stats.hitMe++; const did = G.player.damage(def.dmg * B.m.dmg, 'rival'); if (did) { C.sparks(_f.y, 16, 0xff9a6a, 2.4); G.audio?.play?.('hitHeavy', { pos: _f.y, vol: 0.7 }); say('hit'); }
        if (B.seq) B.seq = B.seq.slice(0, B.i + 1); return;   // one hit ends the sequence: you get to breathe
      }
      if (d < 0.75) missed = true;
    }
  }
  function guardPose(dt) {
    gT -= dt; let w = gpose; if (foolT <= 0) w = gy > 1.62 ? 'high' : gy < 0.75 ? 'low' : gx > 0.17 ? 'right' : gx < -0.17 ? 'left' : 'mid';
    if (w !== gpose && gT <= 0) { gpose = w; gT = 0.12; }
    return set[gpose];
  }

  B.start = () => { B.armed = true; cool = 0.7; go('guard', 0); };
  B.bow = () => { go('bow', 2.4); };
  B.win = () => { if (B.state === 'yield') return; B.seq = null; go('won', 99); say('win', true); };
  B.touched = (e, info) => {   // your blade met his weapon
    if (!B.armed) return false; const f = info?.force || 0;
    if (B.state === 'wind' && !B.feint && f > 0.78 && B.t < wu * 0.75) { B.stats.parried++; G.emit('enemyParried', { id: e.id, pos: info.pos, rival: true }); openUp(e, R.open * 0.75); say('parried'); return true; }   // knocked his raised blade away
    if (B.state === 'hit' && !struck) { met(e, true); return true; }
    if ((B.state === 'guard' || B.state === 'rec') && f > 0.5 && G.time > beatT) {
      beatT = G.time + 0.3; blockN++; B.stats.guarded = (B.stats.guarded || 0) + 1; press += f > 0.7 ? 1 : 0.5;
      if (press >= (R.wall || 4)) { press = 0; openUp(e, 0.8); G.combat?.sparks?.(info.pos, 30, 0xffe0a0, 4); G.audio?.play?.('parry', { pos: info.pos, pitch: 0.7 }); return false; }   // beaten through: enough hard blows and his guard gives way
      if (Math.random() < (R.counter || 0) + 0.06 * blockN) { blockN = 0; cool = 0; B.riposte = true; } else if (blockN > 3) { blockN = 0; cool = Math.min(cool, 0.25); }
    }
    return false;
  };
  B.stagger = (e, secs) => { if (B.armed && B.state !== 'phase' && G.time > poiseT) { openUp(e, Math.min(0.7, secs)); poiseT = G.time + 4; } };
  B.hurt = (e, amount, opts = {}) => {
    if (!B.armed || B.state === 'phase' || !(amount > 0)) return 0;
    const open = B.state === 'open' || B.state === 'tired', skill = opts.source === 'skill' || opts.source === 'venom'; let a = amount * (open ? 1.3 : 1) * (skill ? 0.55 : 1);
    a = Math.max(1, Math.round(Math.min(a, e.maxHp * (open ? 0.13 : 0.09)))); const hp0 = e.hp;
    e.hp -= a; e.lastHitT = G.time; e.barT = 5; e.contrib += a; if (!skill) B.stats.hitHim++;
    G.emit('enemyHit', { id: e.id, damage: a, pos: opts.pos || e.pos, crit: !!opts.crit, part: opts.part, rival: true });
    const st = R.stages?.[stage];
    if (e.hp <= 0) {
      if (st) e.hp = Math.max(1, e.maxHp * st.at); else {   // beaten: he kneels, nobody dies here
        e.hp = 1; B.armed = false; B.seq = null; go('yield', 99); say('lose', true); G.audio?.play?.('thud', { pos: e.pos, vol: 0.8 }); cb.beaten?.(e); return Math.min(a, hp0 - 0.5);
      }
    }
    if (st && e.hp <= e.maxHp * st.at) { stage++; e.hp = Math.max(e.hp, e.maxHp * (st.at - 0.06)); B.next = st; B.seq = null; hopAway(e); B.after1 = () => { go('phase', 2.2); cb.say?.(st.say); talkT = G.time + 6; }; return Math.min(a, hp0 - 0.5); }
    if (R.half && !halfDone && e.hp <= e.maxHp * 0.5) { halfDone = true; B.seq = null; hopAway(e); B.after1 = () => { go('phase', 1.5); say('half', true); rage(R.half); }; return Math.min(a, hp0 - 0.5); }
    if (skill && B.state === 'hit') return a;
    if (B.state === 'hit' || (B.state === 'wind' && G.time < poiseT)) return a;   // he is already committed: you both pay
    if (G.time - hurtT > 2.6) hurtN = 0; hurtT = G.time; hurtN++;
    if (open && hurtN < R.poise + 2) { B.t = Math.min(B.t, 0.55); lean -= 0.1; return a; }
    if (hurtN >= R.poise || (!open && G.time < poiseT)) { hurtN = 0; poiseT = G.time + 2.2; hopAway(e); cool = Math.min(cool, 0.35); return a; }
    say('hurt'); B.seq = null; go('hurt', 0.34); return a;
  };
  function hopAway(e) { const h = G.input.head.pos; hop(e, e.pos.x - h.x, e.pos.z - h.z, 1.9, 0.38); }

  B.update = (e, dt, real) => {
    const h = G.input.head.pos, dx = h.x - e.pos.x, dz = h.z - e.pos.z, d = Math.hypot(dx, dz) || 1, C = G.combat, fight = B.armed && G.player?.alive;
    e.engaged = B.armed || B.state === 'yield'; if (B.t < 90) B.t -= dt; cool -= dt; foolT -= dt; readT -= dt; sT -= dt;
    // what he sees of your blade, a moment late
    if (C?.weapon) { local(C.tip, e, _f.x); const k = 1 - Math.exp(-dt / Math.max(0.05, R.react * 0.6)); gx += (_f.x.x - gx) * k; gy += (_f.x.y - gy) * k; }
    const sp = C?.speed || 0; if (!swinging && sp > 3.2) { swinging = true; if (Math.random() > R.guard) foolT = 0.45; else { readT = 0.4; gx = _f.x.x; gy = _f.x.y; gT = 0; } if (fight && B.state === 'guard' && d < 2.3 && G.time > dodgeNext && Math.random() < R.dodge) { dodgeNext = G.time + 2.2; const s = Math.random() < 0.5 ? 1 : -1; if (R.flank || Math.random() < 0.4) hop(e, -dz * s + dx * 0.15, dx * s + dz * 0.15, 1.5, 0.3); else hop(e, -dx, -dz, 1.2, 0.26); } } else if (swinging && sp < 1.5) swinging = false;
    let turn = 7, vF = 0, vS = 0, eyeW = R.eye, leanW = 0;
    const measure = dA + (R.keep ?? 0.5);
    switch (B.state) {
      case 'wait': toward(set.mid, 6, dt); break;
      case 'bow': { const k = B.t > 1.2 ? 1 : 0; toward(k ? P([0.06, 1.34, 0.26], [0.04, 1, 0.06]) : set.mid, 7, dt); if (B.t < 0.9 && B.t > 0.35) { leanW = 0.12; eyeW -= 0.1; } if (B.t <= 0) go('wait', 0); break; }
      case 'guard': case 'rec': {
        toward(guardPose(dt), readT > 0 ? 24 : B.state === 'rec' ? 8 : 13, dt); if (B.state === 'rec' && B.t <= 0) go('guard', 0);
        if (sT <= 0) { sT = rnd(1.3, 3.2); sdir = Math.random() < 0.4 ? 0 : -sdir || (Math.random() < 0.5 ? 1 : -1); }
        const off = d - measure; vF = off > 0.15 ? 1 : off < -0.3 ? -0.9 : 0; vS = Math.abs(off) < 1.2 ? sdir * (R.flank ? 0.75 : 0.42) : 0;
        if (fight && B.state === 'guard') { if (B.riposte && d < dA + 0.9) { B.riposte = false; begin(e, pick(R.combos.filter((c) => c.length < 3)) || 'R', 0.62); } else if (cool <= 0 && d < measure + 0.7) begin(e, pick(R.combos)); }
        break;
      }
      case 'wind': {
        const u = clamp(1 - B.t / wu, 0, 1), k = ease(Math.min(1, u * 1.35)); cur.h.lerpVectors(start.h, W0.h, k); dirSlerp(start.b, W0.b, k, _f.c); cur.b.copy(_f.c).normalize();
        turn = B.t < 0.14 ? 0.6 : 6; leanW = -0.05; if (B.m.wide) eyeW -= 0.06; const gap = d - (dA + (B.m.thrust ? 0.35 : 0.1)); vF = gap > 0.05 ? clamp(gap / Math.max(0.12, B.t) / R.spd, 0.3, 1.25) : gap < -0.45 ? -0.5 : 0;
        if (!B.feint && !glint && B.t < Math.min(0.3, wu * 0.5)) { glint = true; blade(e); C?.sparks?.(wt, 9, B.m.wide ? 0xff7a3a : 0xffffff, 1.1); G.audio?.play?.('hover', { pos: wt, vol: 1, pitch: 1.5 }); }
        if (B.t <= 0) { if (B.feint) { B.i++; if (B.i < B.seq.length) raise(e); else { B.seq = null; rest(); go('rec', 0.2); } } else { go('hit', B.m.st); start.h.copy(cur.h); start.b.copy(cur.b); G.audio?.play?.('whoosh', { pos: wt, vol: 0.7, pitch: two ? 0.7 : 1.05 }); } }
        break;
      }
      case 'hit': {
        turn = 0.4; const T0 = B.m.st, k1 = clamp(1 - B.t / T0, 0, 1), k0 = clamp(1 - (B.t + dt) / T0, 0, 1); leanW = 0.17; if (d > dA - 0.12) vF = B.m.lunge / R.spd;
        sweep(e, k0, k1, dt); if (B.state === 'hit' && B.t <= 0) { if (!struck && missed) { B.stats.dodged++; G.emit('rivalMiss', { id: e.id }); } next(e); }
        break;
      }
      case 'bounce': { toward(MOVES.R.w, 6, dt); leanW = -0.06; vF = -0.35; if (B.t <= 0) next(e); break; }
      case 'open': { toward(P([0.58, 1.18, 0.05], [0.85, 0.05, -0.2]), 13, dt); leanW = -0.13; eyeW -= 0.05; turn = 1.5; if (B.t <= 0) go('rec', 0.18); break; }
      case 'tired': { toward(P([0.3, 0.86, 0.3], [0.2, -0.75, 0.6]), 5, dt); leanW = 0.14; eyeW -= 0.17 + 0.03 * Math.sin(G.time * 9); turn = 2; if (B.t <= 0) go('rec', 0.2); break; }
      case 'hurt': { toward(P([0.36, 1.12, 0.12], [0.5, 0.6, 0.3]), 9, dt); leanW = -0.17; vF = -0.5; turn = 3; if (B.t <= 0) go('rec', 0.15); break; }
      case 'hop': { toward(set.mid, 10, dt); e.pos.x += hopX * hopV * dt; e.pos.z += hopZ * hopV * dt; eyeW -= 0.09; turn = 9; if (B.t <= 0) { if (B.after1) { const f = B.after1; B.after1 = null; f(); } else go('guard', 0); } break; }
      case 'phase': {
        toward(P([0.1, 1.5, 0.22], [0.05, 0.98, 0.1]), 6, dt); if (B.next && B.t < 1.5) { const n = B.next; B.next = null; C?.sparks?.(_f.d.set(e.pos.x, e.pos.y + 1.2, e.pos.z), 50, 0xffd070, 3.5); arm(n.weapon); rage(n.set); G.audio?.play?.('equip', { pos: e.pos, vol: 1 }); G.enemies?.ring?.(e.pos, 0.4, 3.5, 0.7, 0xffd070); }
        if (B.t <= 0) { rest(0.5); go('guard', 0); } break;
      }
      case 'yield': { toward(P([0.16, 0.66, 0.34], [0.05, -0.55, 0.8]), 5, dt); eyeW = R.eye - 0.52; leanW = 0.12; turn = 2; break; }
      case 'won': { toward(P([0.06, 1.34, 0.26], [0.04, 1, 0.06]), 5, dt); break; }
    }
    // walk and turn
    const s = R.spd * (vF > 1 ? 1 : 1); if (vF || vS) { e.pos.x += (dx / d * vF - dz / d * vS) * s * dt; e.pos.z += (dz / d * vF + dx / d * vS) * s * dt; }
    let a = Math.atan2(dx, dz) - e.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)); e.yaw += a * Math.min(1, turn * dt);
    eye += (eyeW - eye) * Math.min(1, dt * 7); lean += (leanW - lean) * Math.min(1, dt * (B.state === 'hit' ? 14 : 8));
  };
  /** once he stands where he stands this frame: put the body and the weapon there */
  B.after = (e, dt) => {
    e.pos.y = G.world?.groundAt?.(e.pos.x, e.pos.z) ?? G.world?.heightAt?.(e.pos.x, e.pos.z) ?? 0; root.rotation.y = e.yaw;
    const h = G.input.head.pos, sn = Math.sin(e.yaw), cs = Math.cos(e.yaw), breath = Math.sin(G.time * 2.2) * 0.006;
    S.head.pos.set(e.pos.x + sn * (lean + 0.02), e.pos.y + eye + breath, e.pos.z + cs * (lean + 0.02));
    const pit = B.state === 'yield' ? -0.5 : clamp(Math.atan2(h.y - S.head.pos.y, Math.hypot(h.x - e.pos.x, h.z - e.pos.z)), -0.5, 0.4) - lean * 0.6; _f.eu.set(pit, e.yaw + Math.PI, 0); S.head.quat.setFromEuler(_f.eu);
    blade(e); if (B.state !== 'hit') world(_f.c.set(0, B.m && B.state === 'wind' ? 0 : -0.15, 1), e, cur.ed, true);
    // holder: +Y along the blade, the edge (-X) leads
    _f.y.copy(_f.b); _f.x.copy(cur.ed).negate(); _f.x.addScaledVector(_f.y, -_f.x.dot(_f.y)); if (_f.x.lengthSq() < 1e-5) { _f.x.set(0, 1, 0).addScaledVector(_f.y, -_f.y.y); } _f.x.normalize();
    if (!B.edge) B.edge = _f.x.clone(); else { B.edge.lerp(_f.x, 1 - Math.exp(-dt * 16)); B.edge.addScaledVector(_f.y, -B.edge.dot(_f.y)); if (B.edge.lengthSq() < 1e-4) B.edge.copy(_f.x); B.edge.normalize(); _f.x.copy(B.edge); }
    _f.z.crossVectors(_f.x, _f.y); S.holderQuat.setFromRotationMatrix(_f.m.makeBasis(_f.x, _f.y, _f.z)); S.hasHolderQuat = true; S.holding = true; S.gripped = two;
    const r = S.hands.right, l = S.hands.left; r.connected = l.connected = true; r.pos.copy(_f.a); r.quat.copy(S.holderQuat); r.squeeze = 1; l.squeeze = two ? 1 : 0.15;
    if (!two) { const g = B.state === 'open' ? [-0.42, 1.15, 0.1] : B.state === 'yield' ? [-0.2, 0.62, 0.3] : R.type === 'rapier' ? [-0.3, 1.15, -0.2] : [-0.24, 1.12, 0.24]; _f.c.fromArray(g); _f.c.y = _f.c.y * R.eye / 1.62 + (eye - R.eye) * 0.8; world(_f.c, e, l.pos); l.pos.x += sn * lean; l.pos.z += cs * lean; _f.eu.set(0.5, e.yaw + Math.PI, 0.2); l.quat.setFromEuler(_f.eu); }
    const hp = S.head.pos; caps[0].a.copy(hp); caps[0].b.copy(hp); caps[1].a.set(hp.x, hp.y - 0.32, hp.z); caps[1].b.set(e.pos.x, hp.y - 0.85, e.pos.z); caps[2].a.copy(caps[1].b); caps[2].b.set(e.pos.x, e.pos.y + 0.2, e.pos.z);
    rb.update(dt); trail?.draw(dt);
  };
  cur.h.fromArray(set.mid.h); cur.b.fromArray(set.mid.b).normalize(); cur.ed.set(0, 0, 1); if (trail) trail.c.set(R.color);
  return { model, def, brain: B, R };
}
