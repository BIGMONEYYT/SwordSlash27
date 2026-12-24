// economy.js — save/load, inventory, equip, shops, salvage / upgrade / fuse, money, loot.  (Helper 3)
// Owns game.state (persistent save). Every change emits 'itemsChanged' (and 'equip' / 'money' / 'toast' where relevant).
// Money from kills: economy adds `enemyKilled.money` itself (and emits 'money' {amount,total} as a notification).
// Others grant money with economy.addMoney(n) — do NOT emit 'money' to grant money.

const SAVE_VERSION = 1;
const RAR = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
const CRYSTAL_TIERS = ['common', 'uncommon', 'rare', 'legendary'];
const FUSE = { common: ['uncommon', 10], uncommon: ['rare', 10], rare: ['legendary', 5] };
const UPG_PCT = 0.08;

// Minimal fallback data so the module works before / without data.js.
const FALLBACK = {
  RARITIES: RAR,
  ITEMS: {
    rusty_sword: { id: 'rusty_sword', name: 'Rusty Sword', kind: 'weapon', type: 'sword', level: 1, rarity: 'common', dmg: 10, price: 20, look: {} },
    worn_dagger: { id: 'worn_dagger', name: 'Worn Dagger', kind: 'weapon', type: 'dagger', level: 1, rarity: 'common', dmg: 8, price: 20, look: {} },
    padded_tunic: { id: 'padded_tunic', name: 'Padded Tunic', kind: 'armor', type: 'armor', level: 1, rarity: 'common', hp: 20, price: 20, look: {} },
  },
  SHOPS: { beginner: ['rusty_sword', 'worn_dagger', 'padded_tunic'], weapons: [], armor: [] },
  FLOORS: [{ id: 'floor1', name: 'Floor 1', levelRange: [1, 10] }],
  MAX_UPGRADES: { common: 3, uncommon: 5, rare: 7, epic: 9, legendary: 12 },
};

const NAME_A = ['Ash', 'Bryn', 'Cor', 'Dun', 'Ember', 'Fen', 'Gal', 'Hal', 'Ira', 'Jor', 'Kael', 'Lio', 'Mira', 'Nox', 'Orin', 'Pyra', 'Quill', 'Rho', 'Sable', 'Tamsin', 'Ulf', 'Vey', 'Wren', 'Yara', 'Zed'];
const NAME_B = ['', 'ric', 'wyn', 'ra', 'den', 'mar', 'is', 'en', 'lo', 'ar', 'eth', 'a'];

let game = null;
let saveKey = 'ss27rpg-save';
let saveTimer = 0, dirty = false;
let uidCounter = 0;
let autoLoot = true;          // turned off automatically if anyone emits 'loot'

export function randomName() {
  const a = NAME_A[(Math.random() * NAME_A.length) | 0], b = NAME_B[(Math.random() * NAME_B.length) | 0];
  return a + b;
}
function D() { return game?.data && game.data.ITEMS ? game.data : FALLBACK; }
function items() { return D().ITEMS || {}; }
function maxUpg(rarity) { return (D().MAX_UPGRADES || FALLBACK.MAX_UPGRADES)[rarity] ?? 3; }
function newUid() { return 'u' + Date.now().toString(36) + (uidCounter++).toString(36) + Math.random().toString(36).slice(2, 5); }

function defaultSettings() { return { turn: 'snap', snapDeg: 30, vol: 0.8, gfx: 'high', dominant: 'right' }; }
function emptyCrystals() { const c = {}; for (const k of ['weapon', 'armor']) for (const t of CRYSTAL_TIERS) c[k + '_' + t] = 0; return c; }

function pickStarter(kind) {
  const Dd = D();
  if (kind === 'weapon' && Dd.STARTER_WEAPONS?.length) { const id = Dd.STARTER_WEAPONS[(Math.random() * Dd.STARTER_WEAPONS.length) | 0]; if (items()[id]) return items()[id]; }
  if (kind === 'armor' && Dd.STARTER_ARMOR && items()[Dd.STARTER_ARMOR]) return items()[Dd.STARTER_ARMOR];
  const all = Object.values(items()).filter((d) => d.kind === kind && (d.level || 1) <= 1);
  let pool = all.filter((d) => d.rarity === 'common');
  if (kind === 'armor') {
    const beg = all.filter((d) => /beginner|novice|starter|tunic|padded/i.test(d.id + ' ' + d.name));
    if (beg.length) pool = beg;
  }
  if (!pool.length) pool = all;
  if (!pool.length) pool = Object.values(FALLBACK.ITEMS).filter((d) => d.kind === kind);
  return pool[(Math.random() * pool.length) | 0];
}

export function newPlayerState() {
  const st = {
    v: SAVE_VERSION, name: randomName(), level: 1, xp: 0, money: 50, unlockedFloor: 1, bossesBeaten: [],
    inventory: [], equipped: { weapon: null, armor: null }, crystals: emptyCrystals(), settings: defaultSettings(), kills: 0, created: Date.now(),
  };
  const w = pickStarter('weapon'), a = pickStarter('armor');
  const we = { uid: newUid(), id: w.id, upg: 0 }, ae = { uid: newUid(), id: a.id, upg: 0 };
  st.inventory.push(we, ae); st.equipped.weapon = we.uid; st.equipped.armor = ae.uid;
  return st;
}

// [final] keep every saved setting, but never one with a value the game can't use
function cleanSettings(raw) {
  const d = defaultSettings(), s = Object.assign({}, d, raw && typeof raw === 'object' ? raw : {});
  if (s.turn !== 'snap' && s.turn !== 'smooth') s.turn = d.turn;
  if (!(+s.snapDeg >= 10 && +s.snapDeg <= 180)) s.snapDeg = d.snapDeg; else s.snapDeg = +s.snapDeg;
  s.vol = Number.isFinite(s.vol) ? Math.min(1, Math.max(0, s.vol)) : d.vol;
  if (s.gfx !== 'high' && s.gfx !== 'fast') s.gfx = d.gfx;
  if (s.dominant !== 'left' && s.dominant !== 'right') s.dominant = d.dominant;
  return s;
}
// Make any loaded object a valid state (robust against old / corrupt / hand-edited saves).
function sanitize(raw) {
  const def = newPlayerState();
  if (!raw || typeof raw !== 'object') return def;
  const num = (v, d, lo = 0, hi = 1e12) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
  const st = {
    v: SAVE_VERSION,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 16) : def.name,
    level: Math.floor(num(raw.level, 1, 1, D().MAX_LEVEL || 50)), xp: num(raw.xp, 0), money: Math.floor(num(raw.money, 50)),
    unlockedFloor: Math.floor(num(raw.unlockedFloor, 1, 1, (D().FLOORS || []).length || 5)),
    bossesBeaten: Array.isArray(raw.bossesBeaten) ? raw.bossesBeaten.filter((x) => typeof x === 'string' || typeof x === 'number') : [],
    inventory: [], equipped: { weapon: null, armor: null }, crystals: emptyCrystals(),
    settings: cleanSettings(raw.settings),   // [final]
    kills: Math.floor(num(raw.kills, 0)), created: raw.created || Date.now(),
  };
  const ITEMS = items(), seen = new Set();
  if (Array.isArray(raw.inventory)) for (const e of raw.inventory) {
    if (!e || !ITEMS[e.id]) continue;
    let uid = typeof e.uid === 'string' && !seen.has(e.uid) ? e.uid : newUid(); seen.add(uid);
    st.inventory.push({ uid, id: e.id, upg: Math.floor(num(e.upg, 0, 0, maxUpg(ITEMS[e.id].rarity))) });
  }
  if (raw.crystals && typeof raw.crystals === 'object') for (const k in st.crystals) st.crystals[k] = Math.floor(num(raw.crystals[k], 0));
  for (const slot of ['weapon', 'armor']) {
    const uid = raw.equipped?.[slot]; const e = st.inventory.find((x) => x.uid === uid);
    if (e && ITEMS[e.id].kind === slot) st.equipped[slot] = uid;
  }
  // never leave the player empty-handed
  for (const slot of ['weapon', 'armor']) {
    if (st.equipped[slot]) continue;
    let e = st.inventory.find((x) => ITEMS[x.id].kind === slot && (ITEMS[x.id].level || 1) <= st.level);
    if (!e) { const d = pickStarter(slot); e = { uid: newUid(), id: d.id, upg: 0 }; st.inventory.push(e); }
    st.equipped[slot] = e.uid;
  }
  return st;
}

const BAK = () => saveKey + '-bak';   // [final]
let bakT = 0;
function writeBackup(s) { try { localStorage.setItem(BAK(), s); bakT = performance.now(); } catch (_) { /* storage full: the main save matters more */ } }
export function load() {
  // [final] a damaged save falls back to the last good copy instead of a new character
  const read = (key) => { try { const s = localStorage.getItem(key); if (!s) return null; const r = JSON.parse(s); return r && typeof r === 'object' && Array.isArray(r.inventory) ? r : undefined; } catch (_) { return undefined; } };
  let raw = read(saveKey);
  if (raw === undefined) {
    console.warn('[economy] save damaged, using the backup copy');
    try { localStorage.setItem(saveKey + '-corrupt', localStorage.getItem(saveKey)); } catch (_) { /* ignore */ }
  }
  if (!raw) raw = read(BAK()) || null; else writeBackup(JSON.stringify(raw));
  const fresh = !raw;
  const st = sanitize(raw);
  return { st, fresh };
}

export function save() {
  if (!game?.state) return false;
  try { game.state.v = SAVE_VERSION; const s = JSON.stringify(game.state); localStorage.setItem(saveKey, s); dirty = false; if (performance.now() - bakT > 60000) writeBackup(s); return true; } catch (err) { console.warn('[economy] save failed', err); return false; }
}
function markDirty() { dirty = true; saveTimer = Math.min(saveTimer, 1.5); }
export function resetSave() {   // [final] comfort settings survive, the backup is replaced too, NPCs forget you, and you wake up in town
  const keep = game.state?.settings; game.state = newPlayerState(); if (keep) game.state.settings = cleanSettings(keep);
  save(); writeBackup(JSON.stringify(game.state)); game.emit?.('characterReset', {});
  if (game.area && game.area !== 'hub') game.loadArea?.('hub');
  changed(); emitEquip('weapon'); emitEquip('armor'); }

/* ---------------- helpers ---------------- */
export function def(idOrEntry) { const id = typeof idOrEntry === 'string' ? idOrEntry : idOrEntry?.id; return items()[id] || null; }
export function entry(uid) { return game.state.inventory.find((e) => e.uid === uid) || null; }
export function isEquipped(uid) { return game.state.equipped.weapon === uid || game.state.equipped.armor === uid; }
export function equipped(slot) { const e = entry(game.state.equipped[slot]); return e ? { entry: e, def: def(e), uid: e.uid, upg: e.upg, ...def(e) } : null; }
export function maxUpgrades(e) { const d = def(e); return d ? maxUpg(d.rarity) : 0; }
function step() { return D().UPGRADE_STEP ?? UPG_PCT; }
export function itemDmg(e, upg = e?.upg || 0) { const d = def(e); return d && d.dmg ? Math.round(d.dmg * (1 + step() * upg) * 10) / 10 : 0; }
export function itemHp(e, upg = e?.upg || 0) { const d = def(e); return d && d.hp ? Math.round(d.hp * (1 + step() * upg)) : 0; }
export function itemPower(e, upg) { const d = def(e); return d?.kind === 'armor' ? itemHp(e, upg) : itemDmg(e, upg); }
export function sellPrice(e) { const d = def(e); if (!d) return 0; if (D().sellPrice && d.price) return D().sellPrice(d, e.upg || 0); const base = d.price || 8 * (d.level || 1); return Math.max(1, Math.round(base * 0.35 * (1 + 0.15 * (e.upg || 0)))); }
export function canUse(d) { return (d?.level || 1) <= game.state.level; }
export function weaponDamage() { const e = equipped('weapon'); return e ? itemDmg(e.entry) : 5; }
export function armorHp() { const e = equipped('armor'); return e ? itemHp(e.entry) : 0; }
export function crystalTierFor(d) { return d.rarity === 'epic' ? 'rare' : (CRYSTAL_TIERS.includes(d.rarity) ? d.rarity : 'common'); }
export function salvageYield(e) {
  const d = def(e); if (!d) return null;
  const tier = crystalTierFor(d); let base = d.rarity === 'epic' ? 2 : 1;
  if (D().salvage) { try { const r = D().salvage(d); const k = Object.keys(r)[0]; if (k) base = r[k]; } catch (_) {} }
  return { id: d.kind + '_' + tier, kind: d.kind, tier, count: base + Math.floor((e.upg || 0) / 2) };
}
// crystals that may upgrade this item: same kind, the item's tier or lower (contract; data.upgradeCrystalsFor), best first
export function upgradeCrystalsFor(e) {
  const d = def(e); if (!d) return [];
  if (D().upgradeCrystalsFor) return D().upgradeCrystalsFor(d);
  const need = CRYSTAL_TIERS.indexOf(crystalTierFor(d));
  return CRYSTAL_TIERS.filter((t, i) => i <= need).reverse().map((t) => d.kind + '_' + t);
}
export function inventoryList(filter) {
  const out = []; for (const e of game.state.inventory) { const d = def(e); if (d && (!filter || filter(d, e))) out.push({ entry: e, def: d }); }
  out.sort((a, b) => (isEquipped(b.entry.uid) - isEquipped(a.entry.uid)) || (a.def.kind === b.def.kind ? 0 : a.def.kind === 'weapon' ? -1 : 1)
    || (RAR.indexOf(b.def.rarity) - RAR.indexOf(a.def.rarity)) || ((b.def.level || 0) - (a.def.level || 0)));
  return out;
}

function toast(text, kind) { game.emit?.('toast', { text, kind }); }
function changed() { markDirty(); game.emit?.('itemsChanged', {}); }
function emitEquip(slot) { const e = equipped(slot); game.emit?.('equip', { slot, item: e }); }
function fail(reason) { toast(reason, 'error'); game.audio?.play?.('error'); return { ok: false, reason }; }

/* ---------------- operations (all return {ok, ...}) ---------------- */
export function addItem(id, upg = 0, opts = {}) {
  const d = def(id); if (!d) return null;
  const e = { uid: newUid(), id, upg: Math.min(upg | 0, maxUpg(d.rarity)) };
  game.state.inventory.push(e); changed();
  if (!opts.silent) toast('Got ' + d.name, d.rarity);
  return e;
}
export function removeItem(uid) {
  const i = game.state.inventory.findIndex((e) => e.uid === uid); if (i < 0) return false;
  if (isEquipped(uid)) { fail('Unequip it first'); return false; }
  game.state.inventory.splice(i, 1); changed(); return true;
}
export function equip(uid) {
  const e = entry(uid), d = def(e); if (!d) return fail('No such item');
  if (!canUse(d)) return fail(`Requires level ${d.level}`);
  const slot = d.kind === 'armor' ? 'armor' : 'weapon';
  if (game.state.equipped[slot] === uid) return { ok: true };
  if (game.player?.inDuel && slot === 'weapon' && game.net?.duel?.active) return fail('Not during a duel');
  game.state.equipped[slot] = uid; changed(); emitEquip(slot);
  toast('Equipped ' + d.name, d.rarity); game.audio?.play?.('equip');
  return { ok: true };
}
export function addMoney(n, opts = {}) {
  n = Math.round(n || 0); if (!n) return game.state.money;
  game.state.money = Math.max(0, game.state.money + n); markDirty();
  game.emit?.('money', { amount: n, total: game.state.money, applied: true });
  if (n > 0 && !opts.silent) game.audio?.play?.('coin', { vol: Math.min(1, 0.4 + n / 200) });
  return game.state.money;
}
export function buy(itemId, shop) {
  const d = def(itemId); if (!d) return fail('Unknown item');
  const list = D().SHOPS?.[shop]; if (shop && list && !list.includes(itemId)) return fail('Not sold here');
  const price = d.price || 0;
  if ((d.level || 1) > game.state.level) return fail(`Requires level ${d.level}`);
  if (game.state.money < price) return fail('Not enough gold');
  if (game.state.inventory.length >= 120) return fail('Backpack is full');
  game.state.money -= price; markDirty(); game.emit?.('money', { amount: -price, total: game.state.money, applied: true });
  const e = addItem(itemId, 0, { silent: true }); toast('Bought ' + d.name + ' (-' + price + 'g)', d.rarity); game.audio?.play?.('buy');
  return { ok: true, entry: e };
}
export function sell(uid) {
  const e = entry(uid), d = def(e); if (!d) return fail('No such item');
  if (isEquipped(uid)) return fail('Unequip it first');
  const p = sellPrice(e); game.state.inventory.splice(game.state.inventory.indexOf(e), 1);
  changed(); addMoney(p, { silent: true }); game.audio?.play?.('coin'); toast('Sold ' + d.name + ' (+' + p + 'g)');
  return { ok: true, price: p };
}
export function salvage(uid) {
  const e = entry(uid), d = def(e); if (!d) return fail('No such item');
  if (isEquipped(uid)) return fail('Unequip it first');
  const y = salvageYield(e); game.state.inventory.splice(game.state.inventory.indexOf(e), 1);
  game.state.crystals[y.id] = (game.state.crystals[y.id] || 0) + y.count; changed();
  game.audio?.play?.('hammer'); toast(`Salvaged ${d.name}: +${y.count} ${tierName(y.tier)} ${y.kind} crystal${y.count > 1 ? 's' : ''}`, y.tier);
  return { ok: true, crystal: y.id, count: y.count };
}
export function upgrade(uid, crystalId) {
  const e = entry(uid), d = def(e); if (!d) return fail('No such item');
  if (e.upg >= maxUpg(d.rarity)) return fail('Already fully upgraded');
  if (!upgradeCrystalsFor(e).includes(crystalId)) return fail('That crystal does not fit this item');
  if (!(game.state.crystals[crystalId] > 0)) return fail('No crystal of that kind');
  game.state.crystals[crystalId]--; e.upg++; changed();
  if (isEquipped(uid)) emitEquip(d.kind === 'armor' ? 'armor' : 'weapon');
  game.audio?.play?.('upgrade'); toast(`${d.name} is now +${e.upg}`, d.rarity);
  return { ok: true, upg: e.upg };
}
export function fuseInfo(fromId) {
  const [kind, tier] = String(fromId).split('_'); const f = FUSE[tier]; if (!f) return null;
  return { from: fromId, to: kind + '_' + f[0], need: f[1], have: game.state.crystals[fromId] || 0 };
}
export function fuse(fromId) {
  const f = fuseInfo(fromId); if (!f) return fail('Cannot fuse that');
  if (f.have < f.need) return fail(`Need ${f.need} crystals`);
  game.state.crystals[fromId] -= f.need; game.state.crystals[f.to] = (game.state.crystals[f.to] || 0) + 1; changed();
  game.audio?.play?.('forge'); toast(`Forged 1 ${tierName(f.to.split('_')[1])} ${f.to.split('_')[0]} crystal`, f.to.split('_')[1]);
  return { ok: true, to: f.to };
}
export function addCrystal(id, n = 1) { if (!(id in game.state.crystals)) return false; game.state.crystals[id] += n; changed(); return true; }
export function tierName(t) { return t ? t[0].toUpperCase() + t.slice(1) : ''; }

/* ---------------- trading (used by net.js) ---------------- */
// Check that I still own everything I offered (not equipped) and have the money.
export function validateOffer(offer) {
  if (!offer) return false;
  if (!(offer.money >= 0) || offer.money > game.state.money) return false;
  const uids = new Set();
  for (const it of offer.items || []) {
    const e = entry(it.uid); if (!e || e.id !== it.id || e.upg !== it.upg || isEquipped(it.uid) || uids.has(it.uid)) return false; uids.add(it.uid);
  }
  return true;
}
// Atomic: validate everything first, then apply both sides.  received items get fresh uids.
export function applyTrade(myOffer, theirOffer) {
  if (!validateOffer(myOffer)) return { ok: false, reason: 'Your offer changed' };
  const ITEMS = items();
  for (const it of theirOffer.items || []) if (!ITEMS[it.id]) return { ok: false, reason: 'Unknown item in their offer' };
  if (!(theirOffer.money >= 0)) return { ok: false, reason: 'Bad offer' };
  const giveUids = new Set(myOffer.items.map((i) => i.uid));
  game.state.inventory = game.state.inventory.filter((e) => !giveUids.has(e.uid));
  for (const it of theirOffer.items || []) game.state.inventory.push({ uid: newUid(), id: it.id, upg: Math.min(it.upg | 0, maxUpg(ITEMS[it.id].rarity)) });
  game.state.money = game.state.money - myOffer.money + Math.floor(theirOffer.money);
  changed(); save(); game.emit?.('money', { amount: theirOffer.money - myOffer.money, total: game.state.money, applied: true });
  return { ok: true };
}

/* ---------------- loot ---------------- */
let dry = 0;   // [polish] kills in a row without any drop
function rollLoot(e) {
  const ITEMS = Object.values(items());
  const floorIdx = typeof e.floor === 'number' ? e.floor : parseInt(String(e.floor || game.world?.area || 'floor1').replace(/\D/g, '')) || 1;
  const fl = D().FLOORS?.[floorIdx - 1]; const [lo, hi] = fl?.levelRange || [1, 10];
  if (D().rollLoot) {
    let ids = []; try { ids = D().rollLoot(floorIdx, !!e.isBoss, { typeId: e.typeId, level: game.state.level }) || []; } catch (_) {}
    if (e.enemy?.minion) ids = [];   // [polish] a boss's summoned helpers can't be farmed for gear
    for (const id of ids) {
      const d = def(id); if (!d) continue;
      dry = 0;
      // [polish] no pile of copies: a plain piece you already own (or a full backpack) turns straight into its crystal
      const full = game.state.inventory.length >= 120;
      if (full || ((d.rarity === 'common' || d.rarity === 'uncommon') && game.state.inventory.some((x) => x.id === id))) { const y = salvageYield({ id, upg: 0 }); addCrystal(y.id, y.count); toast(`${full ? 'Backpack full' : 'Spare ' + d.name}: +${y.count} ${tierName(y.tier)} ${y.kind} crystal${y.count > 1 ? 's' : ''}`, y.tier); continue; }
      addItem(id, 0, { silent: true }); toast('Loot: ' + d.name + '!', d.rarity); game.audio?.play?.('loot');
    }
    if (e.enemy?.minion || !D().rollCrystal) return;
    // [polish] crystals: often, and never more than two empty kills in a row; mostly ones that fit your gear
    const c = ids.length && !e.isBoss ? null : D().rollCrystal(floorIdx, !!e.isBoss, { weapon: equipped('weapon')?.def, armor: equipped('armor')?.def }, dry);
    if (c) { dry = 0; addCrystal(c.id, c.n); const [kind, tier] = c.id.split('_'); toast(`+${c.n} ${tierName(tier)} ${kind} crystal${c.n > 1 ? 's' : ''}`, tier); } else if (!ids.length) dry++;
    return;
  } else if (Math.random() < (e.isBoss ? 1 : 0.05)) {
    const pool = ITEMS.filter((d) => (d.level || 1) >= lo - 2 && (d.level || 1) <= hi && (d.price || 0) > 0);
    if (pool.length) {
      const weights = { common: 50, uncommon: 30, rare: e.isBoss ? 25 : 10, epic: e.isBoss ? 15 : 3, legendary: e.isBoss ? 4 : 0.4 };
      let tot = 0; for (const d of pool) tot += weights[d.rarity] || 1;
      let r = Math.random() * tot; let pick = pool[0];
      for (const d of pool) { r -= weights[d.rarity] || 1; if (r <= 0) { pick = d; break; } }
      addItem(pick.id, 0, { silent: true }); toast('Loot: ' + pick.name + '!', pick.rarity); game.audio?.play?.('loot');
    }
  }
  if (Math.random() < (e.isBoss ? 1 : 0.12)) {
    const kind = Math.random() < 0.5 ? 'weapon' : 'armor';
    const tier = floorIdx >= 3 ? (Math.random() < 0.3 ? 'rare' : 'uncommon') : floorIdx === 2 ? (Math.random() < 0.3 ? 'uncommon' : 'common') : 'common';
    const n = e.isBoss ? 3 : 1; addCrystal(kind + '_' + tier, n);
    toast(`+${n} ${tierName(tier)} ${kind} crystal`, tier);
  }
}

/* ---------------- module ---------------- */
const api = {
  load, save, resetSave, newPlayerState, randomName, def, entry, isEquipped, equipped, maxUpgrades, itemDmg, itemHp, itemPower, sellPrice, canUse,
  weaponDamage, armorHp, crystalTierFor, salvageYield, upgradeCrystalsFor, inventoryList, addItem, removeItem, equip, addMoney, buy, sell,
  salvage, upgrade, fuse, fuseInfo, addCrystal, tierName, validateOffer, applyTrade,
  RARITIES: RAR, CRYSTAL_TIERS, FUSE, get UPG_PCT() { return step(); },
  get autoLoot() { return autoLoot; }, set autoLoot(v) { autoLoot = !!v; },
};

export async function init(g) {
  game = g; g.economy = api;
  const slot = new URLSearchParams(location.search).get('save');
  if (slot) saveKey = 'ss27rpg-save-' + slot.replace(/[^\w-]/g, '').slice(0, 20);
  const { st, fresh } = load();
  // main.js may have made a default state already; replace it with the real save.
  g.state = st; if (fresh) save();
  g.on?.('enemyKilled', (e) => {
    if (!e || e.netSkip || e.noReward) return;   // [play] noReward
    if (e.money) addMoney(e.money);
    game.state.kills = (game.state.kills || 0) + 1; markDirty();
    if (autoLoot && !e.enemy?.noLoot) rollLoot(e);   // [play] noLoot: endless waves pay their gear at the end
  });
  g.on?.('loot', (l) => {
    autoLoot = false;
    if (l?.itemId) addItem(l.itemId, l.upg || 0); if (l?.crystal) addCrystal(l.crystal, l.count || 1); if (l?.money) addMoney(l.money);
  });
  g.on?.('bossDefeated', (b) => {
    const f = typeof b?.floor === 'number' ? b.floor : parseInt(String(b?.floor || '').replace(/\D/g, '')) || 1;
    if (!game.state.bossesBeaten.includes(f)) game.state.bossesBeaten.push(f);
    const nFloors = (D().FLOORS || []).length || 3;
    const before = game.state.unlockedFloor;
    game.state.unlockedFloor = Math.min(nFloors, Math.max(game.state.unlockedFloor, f + 1));
    if (game.state.unlockedFloor > before) toast(`Floor ${game.state.unlockedFloor} unlocked at the Rift Gate!`, 'legendary');
    save();
  });
  for (const ev of ['xp', 'levelUp', 'settingsChanged']) g.on?.(ev, markDirty);
  g.on?.('levelUp', () => save());
  addEventListener('pagehide', () => save());
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  saveTimer = 10;
  // tell everyone the loadout once all modules are up
  setTimeout(() => { emitEquip('weapon'); emitEquip('armor'); g.emit?.('itemsChanged', {}); }, 0);
  return api;
}

export function update(dt) {
  saveTimer -= dt;
  if (saveTimer <= 0) { if (dirty || game.state) save(); saveTimer = dirty ? 1.5 : 15; }
}
export default { init, update };
