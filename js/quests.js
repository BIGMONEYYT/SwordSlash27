// SwordSlash 27 — daily + weekly quests.
//
//   import { createQuests } from './quests.js';
//   const q = createQuests();
//   q.list()               -> [{ id, period:'daily'|'weekly', text, progress, goal, done, claimed, reward:{ coins, xp, mats:{} } }]
//   q.event('kill', { type:'goblin', map:'island' })   -> quests that JUST got completed by this event
//   q.claim(id)            -> reward | null
//   q.resetsIn()           -> { daily: ms, weekly: ms }
//
// Event types: 'kill' {type,map}, 'hunt' {animal,map}, 'pelt' {id}, 'boss' {map}, 'coins' {n}, 'sell' {n},
//              'travel' {map}, 'upgrade' {kind}, 'craft' {kind}, 'ride' {meters}, 'heal' {}
// 3 daily quests (new ones every local midnight) + 3 weekly quests (new ones every Monday 00:00 local).
// The pick is deterministic from the date, so everyone gets the same quests that day.
// Saved in localStorage 'swordslash27_quests'. createQuests({ now: () => Date }) lets tests fake the clock
// ({ animals:[{id,name}] } overrides the huntable animal list, tests only).
// list() items also carry extras: kind (template key), ev (event type), target ({type}|{animal}|{map}|null).

const KEY = 'swordslash27_quests';

// materials come from gear.js, animals from creatures.js. Loaded softly so a broken helper
// file can never stop the game from starting (falls back to a small built-in list).
const GEAR = await import('./gear.js').catch(() => ({}));
const CREATURES = await import('./creatures.js').catch(() => ({}));
const FALLBACK_MATS = [{ id: 'leather' }, { id: 'iron' }, { id: 'steel' }, { id: 'gold' }];

// ---------------------------------------------------------------------------- helpers
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function mondayOf(d) { const off = (d.getDay() + 6) % 7; return new Date(d.getFullYear(), d.getMonth(), d.getDate() - off); }
const round5 = n => Math.max(5, Math.round(n / 5) * 5);
function plural(name) {
  const w = String(name).toLowerCase();
  if (/(deer|sheep|moose|bison|fish|elk|reindeer|yak|buffalo)$/.test(w)) return w;
  if (/(wolf|calf|elf)$/.test(w)) return w.slice(0, -1) + 'ves';
  if (/(s|x|z|ch|sh)$/.test(w)) return w + 'es';
  if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ies';
  return w + 's';
}
function materials() {
  const m = Array.isArray(GEAR.MATERIALS) && GEAR.MATERIALS.length ? GEAR.MATERIALS : FALLBACK_MATS;
  return m.filter(x => x && typeof x.id === 'string');
}
// animals that live on the starting island (everyone can reach those), else any animal
function huntableAnimals() {
  const A = CREATURES.ANIMALS && typeof CREATURES.ANIMALS === 'object' ? CREATURES.ANIMALS : {};
  const all = Object.entries(A).filter(([, d]) => d && d.name);
  const island = all.filter(([, d]) => !Array.isArray(d.maps) || d.maps.includes('island'));
  const pool = island.length ? island : all;
  return pool.filter(([, d]) => d.temper !== 'aggressive' || (d.hp || 0) < 150).map(([id, d]) => ({ id, name: d.name }));
}

// ---------------------------------------------------------------------------- quest templates
// goals: possible goal values (harder ones give a bigger reward)
// count(q, data) -> how much this event adds (0 = not for this quest)
const one = () => 1;
const DAILY = [
  { key: 'kill', ev: 'kill', goals: [10, 15, 20], text: n => `Defeat ${n} monsters`, count: one },
  { key: 'slime', ev: 'kill', type: 'slime', goals: [8, 12], text: n => `Defeat ${n} slimes`, count: (q, d) => d.type === 'slime' ? 1 : 0 },
  { key: 'goblin', ev: 'kill', type: 'goblin', goals: [5, 8], text: n => `Defeat ${n} goblins`, count: (q, d) => d.type === 'goblin' ? 1 : 0 },
  { key: 'hunt', ev: 'hunt', goals: [3, 5], text: n => `Hunt ${n} animals`, count: one },
  { key: 'huntKind', ev: 'hunt', goals: [3, 5], animal: true,
    text: (n, q) => `Hunt ${n} ${n === 1 ? q.animalName.toLowerCase() : plural(q.animalName)}`, count: (q, d) => d.animal === q.animal ? 1 : 0 },
  { key: 'pelt', ev: 'pelt', goals: [3, 5], text: n => `Collect ${n} pelts`, count: one },
  { key: 'coins', ev: 'coins', goals: [100, 200, 300], text: n => `Earn ${n} coins`, count: (q, d) => Math.max(0, +d.n || 0) },
  { key: 'sell', ev: 'sell', goals: [3, 5], text: n => `Sell ${n} things to the trader`, count: (q, d) => Math.max(0, +d.n || 1) },
  { key: 'ride', ev: 'ride', goals: [300, 500], text: n => `Ride a horse ${n} m`, count: (q, d) => Math.max(0, +d.meters || 0) },
  { key: 'heal', ev: 'heal', goals: [2, 3], text: n => `Drink ${n} potions`, count: one },
  { key: 'upgrade', ev: 'upgrade', goals: [1], text: () => 'Upgrade your gear at the blacksmith', count: one },
];
const WEEKLY = [
  { key: 'goblinKing', ev: 'boss', map: 'island', goals: [1], text: () => 'Defeat the Goblin King', count: (q, d) => d.map === 'island' ? 1 : 0 },
  { key: 'bosses', ev: 'boss', goals: [2, 3], text: n => `Defeat ${n} bosses`, count: one },
  { key: 'killW', ev: 'kill', goals: [100, 150], text: n => `Defeat ${n} monsters`, count: one },
  { key: 'brute', ev: 'kill', type: 'brute', goals: [2, 3], text: n => `Defeat ${n} Big Brutes`, count: (q, d) => d.type === 'brute' ? 1 : 0 },
  { key: 'huntW', ev: 'hunt', goals: [20, 30], text: n => `Hunt ${n} animals`, count: one },
  { key: 'peltW', ev: 'pelt', goals: [15, 20], text: n => `Collect ${n} pelts`, count: one },
  { key: 'coinsW', ev: 'coins', goals: [1500, 2500], text: n => `Earn ${n} coins`, count: (q, d) => Math.max(0, +d.n || 0) },
  { key: 'rideW', ev: 'ride', goals: [2000, 3000], text: n => `Ride a horse ${n} m`, count: (q, d) => Math.max(0, +d.meters || 0) },
  { key: 'travelW', ev: 'travel', goals: [2, 3], text: n => `Visit ${n} different maps`,
    count: (q, d) => { if (!d.map) return 0; q.seen = q.seen || []; if (q.seen.includes(d.map)) return 0; q.seen.push(String(d.map)); return 1; } },
  { key: 'craftW', ev: 'craft', goals: [1, 2], text: n => n === 1 ? 'Craft a new sword or armour piece' : `Craft ${n} new swords or armour pieces`, count: one },
  { key: 'upgradeW', ev: 'upgrade', goals: [3, 5], text: n => `Upgrade your gear ${n} times`, count: one },
  { key: 'sellW', ev: 'sell', goals: [25], text: n => `Sell ${n} things to the trader`, count: (q, d) => Math.max(0, +d.n || 1) },
];
const TEMPLATES = { daily: DAILY, weekly: WEEKLY };

function makeReward(period, diff, R, mats) {
  // diff 0..1 = how hard the chosen goal is within its template
  if (period === 'daily') {
    const r = { coins: round5(50 + 70 * diff + R() * 20), xp: round5(150 + 200 * diff + R() * 50), mats: {} };
    const common = mats.slice(0, Math.max(1, Math.min(4, mats.length)));
    const m = common[Math.floor(R() * common.length)];
    if (m) r.mats[m.id] = 1 + Math.floor(R() * 2 + diff);
    return r;
  }
  const r = { coins: round5(400 + 300 * diff + R() * 100), xp: round5(1200 + 800 * diff + R() * 200), mats: {} };
  const a = mats[Math.floor(R() * Math.min(4, mats.length))];
  if (a) r.mats[a.id] = 3 + Math.floor(R() * 3);
  const rareFrom = Math.min(mats.length - 1, 3);
  const b = mats[rareFrom + Math.floor(R() * (mats.length - rareFrom))];
  if (b && b !== a) r.mats[b.id] = (r.mats[b.id] || 0) + 1 + (diff > 0.5 ? 1 : 0);
  return r;
}

// the 3 quests of a period, chosen from the date key
function generate(period, key, animalsOverride) {
  const R = rng(hashStr(`ss27:${period}:${key}`));
  const animals = animalsOverride || huntableAnimals();
  const mats = materials();
  const pool = TEMPLATES[period].filter(t => !t.animal || animals.length);
  const picked = [], usedEv = new Set();
  // prefer 3 different event types, so one action does not finish two quests at once
  let guard = 0;
  while (picked.length < 3 && guard++ < 200) {
    const t = pool[Math.floor(R() * pool.length)];
    if (picked.includes(t)) continue;
    if (usedEv.has(t.ev) && guard < 120) continue;
    picked.push(t); usedEv.add(t.ev);
  }
  return picked.map((t, i) => {
    const gi = Math.floor(R() * t.goals.length);
    const goal = t.goals[gi];
    const diff = t.goals.length > 1 ? gi / (t.goals.length - 1) : 0.5;
    const q = { id: `${period[0]}-${key}-${i}`, period, key: t.key, goal, progress: 0, claimed: false };
    if (t.animal) { const a = animals[Math.floor(R() * animals.length)]; q.animal = a.id; q.animalName = a.name; }
    q.text = t.text(goal, q);
    q.reward = makeReward(period, diff, R, mats);
    return q;
  });
}

// what a quest is about (for HUD icons / hints): { type } | { animal } | { map } | null
function targetOf(q, t) {
  if (q.animal) return { animal: q.animal };
  if (t.type) return { type: t.type };
  if (t.map) return { map: t.map };
  return null;
}

// ---------------------------------------------------------------------------- public
export function createQuests(opts = {}) {
  const nowFn = typeof opts.now === 'function' ? opts.now : () => new Date();
  const store = opts.storage || (() => { try { return window.localStorage; } catch (e) { return null; } })();
  const clock = () => { const d = nowFn(); return d instanceof Date ? d : new Date(d); };
  let S = load();

  function load() {
    try {
      const s = JSON.parse(store && store.getItem(KEY) || 'null');
      if (s && s.v === 1 && Array.isArray(s.daily) && Array.isArray(s.weekly)) return s;
    } catch (e) { /* corrupt save -> start fresh */ }
    return { v: 1, day: null, week: null, daily: [], weekly: [] };
  }
  function save() { try { store && store.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage full/blocked */ } }
  // new day / new week -> new quests (unclaimed old ones are simply gone)
  function refresh() {
    const d = clock();
    const dk = dayKey(d), wk = dayKey(mondayOf(d));
    let changed = false;
    if (S.day !== dk || S.daily.length !== 3) { S.day = dk; S.daily = generate('daily', dk, opts.animals); changed = true; }
    if (S.week !== wk || S.weekly.length !== 3) { S.week = wk; S.weekly = generate('weekly', wk, opts.animals); changed = true; }
    if (changed) save();
  }
  function view(q) {
    const t = TEMPLATES[q.period].find(x => x.key === q.key) || {};
    return { id: q.id, period: q.period, text: q.text, kind: q.key, ev: t.ev, target: targetOf(q, t), progress: Math.min(q.goal, Math.floor(q.progress)), goal: q.goal,
      done: q.progress >= q.goal, claimed: !!q.claimed,
      reward: { coins: q.reward.coins, xp: q.reward.xp, mats: Object.assign({}, q.reward.mats) } };
  }
  function all() { return S.daily.concat(S.weekly); }

  const q = {
    list() { try { refresh(); return all().map(view); } catch (e) { return []; } },
    event(type, data) {
      const out = [];
      try {
        refresh();
        data = data && typeof data === 'object' ? data : {};
        let changed = false;
        for (const it of all()) {
          if (it.claimed || it.progress >= it.goal) continue;
          const t = TEMPLATES[it.period].find(x => x.key === it.key);
          if (!t || t.ev !== type) continue;
          const add = +t.count(it, data) || 0;
          if (add <= 0) continue;
          it.progress = Math.min(it.goal, it.progress + add); changed = true;
          if (it.progress >= it.goal) out.push(view(it));
        }
        if (changed) save();
      } catch (e) { /* never break the game */ }
      return out;
    },
    claim(id) {
      try {
        refresh();
        const it = all().find(x => x.id === id);
        if (!it || it.claimed || it.progress < it.goal) return null;
        it.claimed = true; save();
        return { coins: it.reward.coins, xp: it.reward.xp, mats: Object.assign({}, it.reward.mats) };
      } catch (e) { return null; }
    },
    resetsIn() {
      const d = clock();
      const nextDay = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      const m = mondayOf(d);
      const nextWeek = new Date(m.getFullYear(), m.getMonth(), m.getDate() + 7);
      return { daily: Math.max(0, nextDay - d), weekly: Math.max(0, nextWeek - d) };
    },
    // extras
    get unclaimed() { try { refresh(); return all().filter(x => !x.claimed && x.progress >= x.goal).length; } catch (e) { return 0; } },
  };
  try { refresh(); } catch (e) {}
  return q;
}
