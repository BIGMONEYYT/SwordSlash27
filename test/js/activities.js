// SwordSlash 27 RPG — [play] everything there is to do besides climbing the floors: one registry that all modes plug into.
// One activity runs at a time. Modes live in their own files (modes.js, versus.js, sandbox.js, quests.js ...) and register themselves.
//
//   game.activities.register({ id, group, name, desc, icon?, players: 'solo'|'party'|'versus', unlock?() -> true | 'why not yet',
//                              best?() -> short text for the board, options?: [{ key, name, values: [{ id, name }] }],
//                              start(opts) (may be async; return false = could not start), update?(dt), stop?(reason) })
//     group: 'quests' | 'challenges' | 'versus' | 'sandbox' | 'collection'
//   .start(id, opts) / .stop(reason)  — the player gives up, dies for good, leaves the area, or picks something else
//   .finish({ win, score, medal, marks, lines: ['Wave 12', ...], again: true })  — the mode is over: pays marks, keeps the best, emits the result
//   .active -> { def, opts, t } or null ;  .inArena -> true while the current area was loaded for an activity (no normal spawns, no floor boss)
//   .enter(floorId) -> Promise<arena {pos, radius}> : fade to that floor's boss arena, empty, gate shut (floor unlock is not needed) ; .leave() -> back to town
//   .data(name, fallback) -> a saved object of your own (change it, then .save()) ; .marks / .addMarks(n, why) / .spend(n) — Ember Marks: earned by playing, spent on looks
// Events: 'activityStart' {id, def, opts} ; 'activityEnd' {id, def, reason, result|null} ; 'marks' {amount, total, why}
// Saved apart from the character (own key), so older versions of the game never touch or lose it.
let G = null, KEY = 'ss27rpg-more', store = null, dirty = 0, area = null, busy = false;
const defs = new Map(); let active = null;
function load() {
  try { const r = JSON.parse(localStorage.getItem(KEY)); if (r && typeof r === 'object' && !Array.isArray(r)) store = r; } catch (e) { /* fresh */ }
  if (!store) store = {}; if (!store.d || typeof store.d !== 'object') store.d = {}; if (!store.best || typeof store.best !== 'object') store.best = {};
  store.v = 1; store.marks = Math.max(0, Math.floor(+store.marks || 0));
}
function write() { dirty = 0; try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* storage full or blocked */ } }
const A = {
  register(def) { if (!def?.id || typeof def.start !== 'function') throw new Error('activity needs id + start'); defs.set(def.id, def); G.emit('activityRegistered', { id: def.id }); return def; },
  get(id) { return defs.get(id) || null; },
  list(group) { return [...defs.values()].filter((d) => !group || d.group === group); },
  get active() { return active; }, get busy() { return busy; }, get inArena() { return !!area && G.area === area; }, get loadingArena() { return !!area; },
  bestOf(id) { return store.best[id] || null; },
  async start(id, opts = {}) {
    const def = defs.get(id); if (!def || busy) return false;
    const ok = def.unlock ? def.unlock() : true; if (ok !== true) { G.emit('toast', { text: typeof ok === 'string' ? ok : 'Not open yet' }); return false; }
    if (active) A.stop('switch');
    busy = true; active = { def, opts, t: 0 };
    try {
      G.ui?.close?.(); const r = await def.start(opts); if (r === false) { active = null; return false; }
      G.emit('activityStart', { id, def, opts }); return true;
    } catch (e) { console.warn('[activities] ' + id, e); active = null; if (area) A.leave(); return false; } finally { busy = false; }
  },
  stop(reason = 'quit') { const a = active; if (!a) return; active = null; try { a.def.stop?.(reason); } catch (e) { console.warn('[activities] stop', e); } G.emit('activityEnd', { id: a.def.id, def: a.def, opts: a.opts, reason, result: null }); },
  finish(res = {}) {
    const a = active; if (!a) return; active = null; try { a.def.stop?.('finished'); } catch (e) { console.warn('[activities] stop', e); }
    const id = a.def.id + (res.bestKey ? ':' + res.bestKey : ''), old = store.best[id]; if (Number.isFinite(res.score) && (!old || (res.lower ? res.score < old.score : res.score > old.score))) { store.best[id] = { score: res.score, medal: res.medal || null, at: Date.now() }; res.record = !!old; res.first = !old; }
    if (res.marks > 0) A.addMarks(res.marks, a.def.name); write();
    G.emit('activityEnd', { id: a.def.id, def: a.def, opts: a.opts, reason: 'finished', result: res });
  },
  async enter(floorId) { area = floorId; try { const ok = await G.loadArea(floorId, { force: true, activity: true }); if (!ok) { area = null; return null; } } catch (e) { area = null; throw e; } return G.world.bossArena || { pos: G.input.head.pos.clone(), radius: 14 }; },
  async leave() { area = null; if (G.area !== 'hub') await G.loadArea('hub', { force: true }); },
  data(name, fallback = {}) { if (!store.d[name] || typeof store.d[name] !== 'object') store.d[name] = JSON.parse(JSON.stringify(fallback)); return store.d[name]; },
  save() { dirty = dirty || 1; }, flush: write,
  get marks() { return store.marks; },
  addMarks(n, why = '') { n = Math.floor(+n || 0); if (n <= 0) return; store.marks += n; dirty = dirty || 1; G.emit('marks', { amount: n, total: store.marks, why }); },
  spend(n) { if (!(n >= 0) || store.marks < n) return false; store.marks -= n; dirty = dirty || 1; G.emit('marks', { amount: -n, total: store.marks, why: 'spent' }); return true; },
};
export function init(game, opts = {}) {
  G = game; const q = new URLSearchParams(location.search).get('save'); if (q) KEY += '-' + q; load(); G.activities = A;
  G.on('areaLeaving', (d) => { if (d?.next !== area) { area = null; if (active && !busy) A.stop('left'); } });   // walked through a portal, went home
  G.on('characterReset', () => { A.stop('quit'); store = { d: {}, best: {}, marks: 0, v: 1 }; write(); });
  addEventListener('pagehide', () => { if (dirty) write(); });
  return A;
}
export function update(dt) {
  if (active && !busy) { active.t += dt; try { active.def.update?.(dt); } catch (e) { if (!active.def._err) { active.def._err = 1; console.warn('[activities] update', e); } } }
  if (dirty) { dirty += dt; if (dirty > 3) write(); }
}
