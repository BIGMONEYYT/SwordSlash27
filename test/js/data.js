// SwordSlash 27 RPG — game data (Helper 2). Pure data + small helpers, no three.js.
// Shapes follow docs/RPG_CONTRACT.md. All names/places are original.

export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
export const RARITY_COLORS = { common: '#c9c9c9', uncommon: '#5fd35f', rare: '#4aa3ff', epic: '#b765ff', legendary: '#ffb52e' };
const RARITY_DMG = { common: 1, uncommon: 1.12, rare: 1.26, epic: 1.42, legendary: 1.62 };
const RARITY_PRICE = { common: 1, uncommon: 1.6, rare: 2.6, epic: 4.2, legendary: 7 };

export const MAX_LEVEL = 50;   // [u4] floors 4-5 (lvl 30-50)
export const UPGRADE_STEP = 0.08;   // +8% per upgrade
export const MAX_UPGRADES = { common: 3, uncommon: 5, rare: 7, epic: 9, legendary: 12 };

// mass -> how sluggish the weapon follows the hand (combat.js); reach = blade length hint (m)
export const WEAPON_TYPES = {
  sword:      { name: 'Sword',      hands: 1, mass: 1.2, reach: 0.85, skills: ['sword_rising', 'sword_whirl'] },
  greatsword: { name: 'Greatsword', hands: 2, mass: 2.8, reach: 1.25, skills: ['gs_earth', 'gs_titan'] },
  dagger:     { name: 'Dagger',     hands: 1, mass: 0.6, reach: 0.4,  skills: ['dagger_step', 'dagger_venom'] },
  spear:      { name: 'Spear',      hands: 2, mass: 2.0, reach: 1.7,  skills: ['spear_lunge', 'spear_vault'] },
  axe:        { name: 'Axe',        hands: 1, mass: 1.7, reach: 0.75, skills: ['axe_cleave', 'axe_berserk'] },
  katana:     { name: 'Katana',     hands: 1, mass: 1.1, reach: 0.95, skills: ['katana_iaido', 'katana_moon'] },
  rapier:     { name: 'Rapier',     hands: 1, mass: 0.8, reach: 0.95, skills: ['rapier_riposte', 'rapier_flurry'] },
};

// kind: what skills.js does. mult = x weapon damage.
export const SKILLS = {
  sword_rising:   { id: 'sword_rising',   name: 'Rising Slash',   weaponType: 'sword',      cooldown: 6,  mult: 1.8, kind: 'wave',   desc: 'Launch a crescent of light that cuts through enemies ahead.' },
  sword_whirl:    { id: 'sword_whirl',    name: 'Whirlwind',      weaponType: 'sword',      cooldown: 12, mult: 1.4, kind: 'ring',   desc: 'Spin and strike everything around you.' },
  gs_earth:       { id: 'gs_earth',       name: 'Earthsplitter',  weaponType: 'greatsword', cooldown: 10, mult: 2.4, kind: 'quake',  desc: 'Slam the ground: a shockwave hurls and staggers foes in front of you.' },
  gs_titan:       { id: 'gs_titan',       name: 'Titan Guard',    weaponType: 'greatsword', cooldown: 18, dur: 5, def: 0.4, kind: 'buff', desc: 'Take 60% less damage for 5 seconds.' },
  dagger_step:    { id: 'dagger_step',    name: 'Shadowstep',     weaponType: 'dagger',     cooldown: 7,  dist: 5, kind: 'blink',  desc: 'Blink forward. Your next hit within 3 s is a critical strike.' },
  dagger_venom:   { id: 'dagger_venom',   name: 'Venom Flurry',   weaponType: 'dagger',     cooldown: 14, dur: 6, kind: 'buff',   desc: 'For 6 s your hits poison enemies (damage over time).' },
  spear_lunge:    { id: 'spear_lunge',    name: 'Piercing Lunge', weaponType: 'spear',      cooldown: 8,  mult: 2.0, dist: 4.5, kind: 'dash', desc: 'Dash forward, piercing every enemy in the line.' },
  spear_vault:    { id: 'spear_vault',    name: 'Vaulting Strike',weaponType: 'spear',      cooldown: 12, mult: 1.8, dist: 5, kind: 'vault', desc: 'Vault into the air and crash down with an impact.' },
  axe_cleave:     { id: 'axe_cleave',     name: 'Cleave',         weaponType: 'axe',        cooldown: 7,  mult: 2.0, kind: 'cone',   desc: 'A huge sweeping chop that hits every enemy in front of you.' },
  axe_berserk:    { id: 'axe_berserk',    name: 'Berserk',        weaponType: 'axe',        cooldown: 20, dur: 7, dmg: 1.4, speed: 1.2, kind: 'buff', desc: '+40% damage and +20% move speed for 7 s.' },
  katana_iaido:   { id: 'katana_iaido',   name: 'Iaido Dash',     weaponType: 'katana',     cooldown: 9,  mult: 2.2, dist: 6, kind: 'dash', desc: 'Draw-cut while dashing through your enemies.' },
  katana_moon:    { id: 'katana_moon',    name: 'Moonlit Arc',    weaponType: 'katana',     cooldown: 14, mult: 1.6, kind: 'ring',   desc: 'A wide silver arc that slices all around you.' },
  rapier_riposte: { id: 'rapier_riposte', name: 'Riposte',        weaponType: 'rapier',     cooldown: 8,  dur: 2, mult: 3, kind: 'buff', desc: 'For 2 s, blocking an attack counter-strikes for triple damage.' },
  rapier_flurry:  { id: 'rapier_flurry',  name: 'Flurry',         weaponType: 'rapier',     cooldown: 10, mult: 0.7, hits: 6, kind: 'flurry', desc: 'Six lightning-fast thrusts on the nearest enemy.' },
};
for (const t in WEAPON_TYPES) WEAPON_TYPES[t].type = t;

/* ------------------------------------------------------------------ items */
export const ITEMS = {};
// look: optional overrides for models.buildWeapon (see models.js): metal: steel|iron|dark|bronze|gold|silver|ice|obsidian|bone|ember,
// fit (guard/pommel metal), blade: straight|leaf|broad|needle|curved|cleaver, guard: cross|wing|bar|disk|swept|none,
// pommel: wheel|ball|scent|cap|spike|ring, gripColor, accent, glow, head: bearded|crescent|double, spearHead: leaf|broad|winged, gem
function weapon(id, name, type, level, rarity, look = {}) {
  const T = WEAPON_TYPES[type];
  const typeDmg = { sword: 1, greatsword: 1.55, dagger: 0.7, spear: 1.25, axe: 1.15, katana: 1.05, rapier: 0.85 }[type];
  const dmg = Math.round((8 + level * 2.3) * RARITY_DMG[rarity] * typeDmg);
  const price = Math.round((20 + level * level * 2 + level * 10) * RARITY_PRICE[rarity] / 5) * 5;
  ITEMS[id] = { id, name, kind: 'weapon', type, level, rarity, dmg, hp: 0, price, hands: T.hands, mass: T.mass,
    look: Object.assign({}, look) };   // models.js vocabulary (metal, blade shape, guard, pommel, gripColor, head, spearHead, accent, glow, gem...)
}
function armor(id, name, level, rarity, look = {}) {
  const hp = Math.round((10 + level * 9) * RARITY_DMG[rarity]);
  const price = Math.round((25 + level * level * 2 + level * 11) * RARITY_PRICE[rarity] / 5) * 5;
  ITEMS[id] = { id, name, kind: 'armor', type: 'armor', level, rarity, dmg: 0, hp, price,
    look: Object.assign({ style: 'cloth', primary: '#6b5a44', secondary: '#3a2f24', metal: '#8f8f96', glow: rarity === 'common' || rarity === 'uncommon' ? null : RARITY_COLORS[rarity] }, look) };
}

// --- swords
weapon('sw_driftwood', 'Driftwood Shortsword', 'sword', 1, 'common', { metal: 'iron', gripColor: '#6b4a2c' });
weapon('sw_tinker', "Tinker's Arming Sword", 'sword', 4, 'uncommon', { guard: 'cross', fit: 'bronze' });
weapon('sw_lanternguard', 'Lanternguard Blade', 'sword', 10, 'rare', { guard: 'wing', fit: 'gold', gripColor: '#3a2418', gem: true });
weapon('sw_ashbrand', 'Ashbrand', 'sword', 17, 'epic', { metal: 'ember', fit: 'dark', accent: '#ff6a2a', glow: '#ff5a1a', blade: 'broad' });
weapon('sw_dawnwarden', 'Dawnwarden', 'sword', 28, 'legendary', { metal: 'silver', fit: 'gold', guard: 'wing', gem: true });
// --- greatswords
weapon('gs_millstone', 'Millstone Greatsword', 'greatsword', 2, 'common', { metal: 'iron', fit: 'iron' });
weapon('gs_oathcleaver', 'Oathcleaver', 'greatsword', 9, 'uncommon', { fit: 'bronze', blade: 'broad' });
weapon('gs_cinderfall', 'Cinderfall Zweihander', 'greatsword', 15, 'rare', { metal: 'ember', accent: '#ff7a30', glow: '#ff6a20', blade: 'cleaver' });
weapon('gs_glacierfang', 'Glacierfang', 'greatsword', 24, 'epic', { metal: 'ice', fit: 'silver', accent: '#7ad0ff', glow: '#8fd8ff' });
weapon('gs_worldsplitter', 'Worldsplitter', 'greatsword', 30, 'legendary', { metal: 'obsidian', fit: 'gold', accent: '#ffb52e', glow: '#ff9a1e', gem: true });
// --- daggers
weapon('dg_rustnail', 'Rustnail Knife', 'dagger', 1, 'common', { metal: 'iron', fit: 'iron' });
weapon('dg_quickthorn', 'Quickthorn', 'dagger', 6, 'uncommon', { blade: 'leaf', gripColor: '#3a5a2a' });
weapon('dg_emberfang', 'Emberfang Dirk', 'dagger', 13, 'rare', { metal: 'ember', accent: '#ff6a2a', blade: 'straight' });
weapon('dg_nightwhisper', 'Nightwhisper', 'dagger', 22, 'epic', { metal: 'obsidian', accent: '#b765ff', glow: '#a24bff' });
// --- spears
weapon('sp_ashpole', 'Ashwood Pike', 'spear', 1, 'common', { metal: 'iron', spearHead: 'leaf' });
weapon('sp_bramble', 'Bramblepoint Spear', 'spear', 7, 'uncommon', { spearHead: 'broad', gripColor: '#4a6a3a' });
weapon('sp_magmaspire', 'Magmaspire', 'spear', 16, 'rare', { metal: 'ember', accent: '#ff6a2a', spearHead: 'winged' });
weapon('sp_frostlance', 'Pale Frostlance', 'spear', 26, 'epic', { metal: 'ice', fit: 'silver', spearHead: 'winged', glow: '#8fd8ff' });
// --- axes
weapon('ax_woodsplit', "Woodsman's Hatchet", 'axe', 1, 'common', { metal: 'iron', head: 'bearded' });
weapon('ax_hogtusk', 'Hogtusk Axe', 'axe', 5, 'uncommon', { metal: 'bone', head: 'crescent' });
weapon('ax_slagbiter', 'Slagbiter', 'axe', 18, 'rare', { metal: 'ember', head: 'crescent', accent: '#ffa040' });
weapon('ax_yetimaw', 'Yetimaw Reaver', 'axe', 27, 'epic', { metal: 'ice', head: 'double', fit: 'silver' });
// --- katanas
weapon('kt_reedcutter', 'Reedcutter', 'katana', 3, 'common', { metal: 'steel', gripColor: '#2a2a30' });
weapon('kt_mistveil', 'Mistveil', 'katana', 11, 'rare', { metal: 'silver', gripColor: '#30283a' });
weapon('kt_emberwake', 'Emberwake', 'katana', 20, 'epic', { metal: 'ember', accent: '#ff5a2a', glow: '#ff5a1a', gripColor: '#3a1a14' });
weapon('kt_paleorbit', 'Pale Orbit', 'katana', 29, 'legendary', { metal: 'silver', fit: 'gold', gripColor: '#1a2440', glow: '#9fd8ff' });
// --- rapiers
weapon('rp_fencer', "Fencer's Needle", 'rapier', 2, 'common', { metal: 'iron', fit: 'bronze' });
weapon('rp_silverbell', 'Silverbell', 'rapier', 8, 'uncommon', { metal: 'silver', fit: 'silver' });
weapon('rp_cinderlace', 'Cinderlace', 'rapier', 14, 'rare', { metal: 'steel', fit: 'bronze', accent: '#c06030' });
weapon('rp_queensthorn', "Starlit Thorn", 'rapier', 25, 'legendary', { metal: 'silver', fit: 'gold', gem: true });

// [u4] ---------------- lvl 30-50 gear (Drowned Reach / Stormspire Bastion), every type and rarity
// Drowned Reach (30-40): sea-green bronze, bog-iron, drowned silver.  Stormspire (40-50): storm-steel, silver + gold, blue-white glow.
weapon('sw_marshiron', 'Marsh-iron Arming Sword', 'sword', 31, 'common', { metal: 'iron', fit: 'iron', gripColor: '#3a3a2a' });
weapon('sw_bellwarden', "Bell-warden's Blade", 'sword', 36, 'rare', { metal: 'bronze', fit: 'bronze', guard: 'wing', accent: '#5fb8a0', gripColor: '#2a3a30' });
weapon('sw_stormcaller', 'Stormcaller', 'sword', 44, 'epic', { metal: 'steel', fit: 'silver', guard: 'swept', accent: '#8fb8ff', glow: '#9fc8ff', blade: 'broad' });
weapon('sw_caericsoath', "Caeric's Oath", 'sword', 50, 'legendary', { metal: 'silver', fit: 'gold', guard: 'wing', gem: true, glow: '#b8d8ff' });
weapon('gs_sunkenbell', 'Sunken Bellcleaver', 'greatsword', 33, 'uncommon', { metal: 'bronze', fit: 'dark', blade: 'cleaver', gripColor: '#2a3428' });
weapon('gs_drownedking', 'Drowned King', 'greatsword', 39, 'epic', { metal: 'dark', fit: 'bronze', accent: '#4ad0b0', glow: '#3ac8a8', blade: 'broad' });
weapon('gs_thunderhead', 'Thunderhead', 'greatsword', 46, 'rare', { metal: 'steel', fit: 'silver', accent: '#8fb8ff' });
weapon('gs_stormspire', 'Stormspire Zweihander', 'greatsword', 49, 'legendary', { metal: 'silver', fit: 'gold', accent: '#a8d0ff', glow: '#8fc0ff', gem: true });
weapon('dg_reedknife', 'Reed-cutter Knife', 'dagger', 30, 'common', { metal: 'iron', fit: 'bronze', gripColor: '#5a5a3a' });
weapon('dg_mirefang', 'Mirefang Tooth', 'dagger', 37, 'rare', { metal: 'bone', fit: 'bronze', blade: 'leaf', accent: '#7ac0a0' });
weapon('dg_galewhisper', 'Galewhisper', 'dagger', 43, 'uncommon', { metal: 'steel', fit: 'silver', gripColor: '#2a3a5a' });
weapon('dg_lastspark', 'Last Spark', 'dagger', 48, 'epic', { metal: 'obsidian', fit: 'silver', accent: '#9fc8ff', glow: '#8fb8ff' });
weapon('sp_bogpike', 'Bog-iron Pike', 'spear', 32, 'uncommon', { metal: 'iron', spearHead: 'broad', gripColor: '#4a4a32' });
weapon('sp_tidecaller', 'Tidecaller', 'spear', 38, 'epic', { metal: 'bronze', fit: 'silver', spearHead: 'winged', accent: '#4ad0b0', glow: '#3ac8a8' });
weapon('sp_harpyspine', 'Harpyspine Lance', 'spear', 42, 'rare', { metal: 'steel', spearHead: 'leaf', gripColor: '#3a4a6a' });
weapon('sp_skybreaker', 'Skybreaker', 'spear', 50, 'legendary', { metal: 'silver', fit: 'gold', spearHead: 'winged', glow: '#b8d8ff', gem: true });
weapon('ax_willowbiter', 'Willowbiter', 'axe', 31, 'uncommon', { metal: 'iron', head: 'bearded', gripColor: '#4a3a2a' });
weapon('ax_crocjaw', 'Crocjaw Reaver', 'axe', 35, 'rare', { metal: 'bone', head: 'crescent', fit: 'bronze' });
weapon('ax_golemsplitter', 'Golemsplitter', 'axe', 45, 'epic', { metal: 'dark', head: 'double', fit: 'silver', accent: '#8fb8ff', glow: '#7aa8ff' });
weapon('ax_tempest', 'Tempest Hewer', 'axe', 41, 'common', { metal: 'steel', head: 'bearded' });
weapon('kt_mistwillow', 'Mistwillow', 'katana', 34, 'uncommon', { metal: 'steel', gripColor: '#2a3a32' });
weapon('kt_drownedmoon', 'Drowned Moon', 'katana', 40, 'rare', { metal: 'silver', gripColor: '#1a3a3a', accent: '#5fb8a0' });
weapon('kt_raijinsedge', 'Thunderline', 'katana', 47, 'legendary', { metal: 'silver', fit: 'gold', gripColor: '#1a2448', glow: '#a8c8ff' });
weapon('rp_bellthorn', 'Bellthorn', 'rapier', 33, 'rare', { metal: 'bronze', fit: 'bronze', accent: '#5fb8a0' });
weapon('rp_stormneedle', 'Storm Needle', 'rapier', 43, 'uncommon', { metal: 'steel', fit: 'silver' });
weapon('rp_galesong', 'Galesong', 'rapier', 48, 'epic', { metal: 'silver', fit: 'gold', accent: '#9fc8ff', glow: '#8fb8ff', gem: true });

// --- armor sets (12+)
armor('ar_wayfarer', "Wayfarer's Tunic", 1, 'common', { style: 'cloth', primary: '#7a6650', secondary: '#4a3a2a' });
armor('ar_hidejerkin', 'Boarhide Jerkin', 3, 'common', { style: 'leather', primary: '#6a4a30', secondary: '#3a2818' });
armor('ar_mossweave', 'Mossweave Garb', 6, 'uncommon', { style: 'leather', primary: '#4a6a3a', secondary: '#2a3a22' });
armor('ar_emberhold', 'Emberhold Watch Mail', 9, 'uncommon', { style: 'mail', primary: '#8a2a20', secondary: '#9a9aa0' });
armor('ar_rootbark', 'Rootbark Plate', 11, 'rare', { style: 'plate', primary: '#5a4028', secondary: '#7a9a50', glow: RARITY_COLORS.rare });
armor('ar_ashwalker', 'Ashwalker Coat', 13, 'uncommon', { style: 'leather', primary: '#3a3434', secondary: '#a04a24' });
armor('ar_slagforged', 'Slagforged Cuirass', 16, 'rare', { style: 'plate', primary: '#3a3030', secondary: '#ff7a30' });
armor('ar_matriarch', 'Matriarch Scale', 20, 'epic', { style: 'scale', primary: '#7a1a14', secondary: '#ffb040' });
armor('ar_furlined', 'Furlined Brigandine', 21, 'uncommon', { style: 'mail', primary: '#d8d0c4', secondary: '#5a4a3a' });
armor('ar_rimeguard', 'Rimeguard Plate', 24, 'rare', { style: 'plate', primary: '#bcd8ea', secondary: '#e8f2fa' });
armor('ar_glacial', 'Glacial Sentinel Plate', 27, 'epic', { style: 'plate', primary: '#8ec8f0', secondary: '#f0f8ff' });
armor('ar_palecrown', 'Raiment of the Pale Crown', 30, 'legendary', { style: 'plate', primary: '#f2f0ea', secondary: '#ffcf5a' });
armor('ar_hearthguard', 'Hearthguard Vest', 5, 'common', { style: 'leather', primary: '#8a5a34', secondary: '#4a3020' });

// [u4] lvl 30-50 armour
armor('ar_marshwader', 'Marshwader Leathers', 31, 'common', { style: 'leather', primary: '#4a4a34', secondary: '#2a2a1e' });
armor('ar_reedwoven', 'Reedwoven Mail', 33, 'uncommon', { style: 'mail', primary: '#5a6a4a', secondary: '#8a9088' });
armor('ar_bellwarden', 'Bell-warden Scale', 36, 'rare', { style: 'scale', primary: '#3a5a50', secondary: '#c08848' });
armor('ar_drownlord', 'Drownlord Plate', 40, 'epic', { style: 'plate', primary: '#2a4a48', secondary: '#7ad0b8' });
armor('ar_galerunner', 'Gale-runner Coat', 42, 'uncommon', { style: 'leather', primary: '#3a4458', secondary: '#8a96a8' });
armor('ar_stormguard', 'Stormguard Plate', 44, 'rare', { style: 'plate', primary: '#6a7488', secondary: '#c8d4e8' });
armor('ar_thunderforged', 'Thunderforged Cuirass', 47, 'epic', { style: 'plate', primary: '#3a4258', secondary: '#9fc0ff' });
armor('ar_stormbound', 'Raiment of the Stormbound', 50, 'legendary', { style: 'plate', primary: '#d8dce8', secondary: '#ffcf5a' });
armor('ar_bastionmail', 'Bastion Sentinel Mail', 46, 'common', { style: 'mail', primary: '#7a7a80', secondary: '#4a4a52' });

export const STARTER_WEAPONS = Object.values(ITEMS).filter((i) => i.kind === 'weapon' && i.level === 1 && i.rarity === 'common').map((i) => i.id);
export const STARTER_ARMOR = 'ar_wayfarer';

export const SHOPS = {
  beginner: ['sw_driftwood', 'dg_rustnail', 'sp_ashpole', 'ax_woodsplit', 'gs_millstone', 'rp_fencer', 'kt_reedcutter', 'ar_wayfarer', 'ar_hidejerkin', 'ar_hearthguard'],
  weapons: ['sw_tinker', 'ax_hogtusk', 'dg_quickthorn', 'sp_bramble', 'rp_silverbell', 'gs_oathcleaver', 'sw_lanternguard', 'kt_mistveil', 'dg_emberfang', 'rp_cinderlace', 'gs_cinderfall', 'sp_magmaspire', 'ax_slagbiter',
    'kt_emberwake', 'dg_nightwhisper', 'gs_glacierfang', 'sp_frostlance', 'ax_yetimaw',   // [final] floor 3 range (the shop jumped from level 18 to 30)
    'sw_marshiron', 'dg_reedknife', 'ax_willowbiter', 'sp_bogpike', 'gs_sunkenbell', 'kt_mistwillow', 'rp_bellthorn', 'ax_crocjaw', 'sw_bellwarden', 'dg_mirefang', 'kt_drownedmoon',   // [u4] floor 4 range
    'ax_tempest', 'sp_harpyspine', 'dg_galewhisper', 'rp_stormneedle', 'gs_thunderhead',   // [u4] floor 5 range
    'sp_tidecaller', 'gs_drownedking', 'sw_stormcaller', 'ax_golemsplitter', 'dg_lastspark', 'rp_galesong'],   // [final] epics for floors 4-5: gold had nothing left to buy (legendaries stay loot only)
  armor: ['ar_mossweave', 'ar_emberhold', 'ar_rootbark', 'ar_ashwalker', 'ar_slagforged', 'ar_furlined', 'ar_rimeguard',
    'ar_marshwader', 'ar_reedwoven', 'ar_bellwarden', 'ar_galerunner', 'ar_bastionmail', 'ar_stormguard',   // [u4]
    'ar_glacial', 'ar_drownlord', 'ar_thunderforged'],   // [final]
};
export const SHOP_INFO = {
  beginner: { name: 'Hearthstart Outfitters', npc: 'Tilla' },
  weapons: { name: 'The Gilded Edge', npc: 'Marro Vance' },
  armor: { name: 'Ironleaf Armory', npc: 'Sefa Dun' },
  forge: { name: 'The Crucible', npc: 'Brannoc' },
};
export const SELL_RATE = 0.3;

/* ------------------------------------------------------------------ enemies */
// [blood] blood = 'red' (flesh) | 'sap' (plant creature) | 'none' (stone/ice/tree/lava/construct/undead: sparks only) — blood.js
// model = models.js key. reach = melee range (m), windup = telegraph seconds, aggro = m. blockable: weapon can be clashed/blocked.
export const ENEMIES = {
  mossling:    { name: 'Mossling', blood: 'sap',    floor: 1, level: 2,  hp: 38,   dmg: 6,   xp: 14,  money: 4,   speed: 2.0, reach: 1.3, windup: 0.75, aggro: 9,  model: 'mossling', blockable: true },
  bramblehog:  { name: 'Bramblehog', blood: 'red',  floor: 1, level: 4,  hp: 70,   dmg: 10,  xp: 26,  money: 7,   speed: 3.2, reach: 1.5, windup: 0.9,  aggro: 10, model: 'bramblehog', charge: true },
  thornwolf:   { name: 'Thornwolf', blood: 'red',   floor: 1, level: 7,  hp: 105,  dmg: 14,  xp: 44,  money: 11,  speed: 4.0, reach: 1.5, windup: 0.6,  aggro: 13, model: 'thornwolf' },
  mossbear:    { name: 'Mossback Bear', blood: 'red', floor: 1, level: 9, hp: 170,  dmg: 17,  xp: 80,  money: 20,  speed: 3.4, reach: 1.9, windup: 0.95, aggro: 11, model: 'mossbear', animal: 'bear' },   // [anim]
  ashcrawler:  { name: 'Ashcrawler', blood: 'none',  floor: 2, level: 12, hp: 260,  dmg: 24,  xp: 95,  money: 22,  speed: 2.6, reach: 1.5, windup: 0.8,  aggro: 10, model: 'ashcrawler' },
  cinderimp:   { name: 'Cinder Imp', blood: 'none',  floor: 2, level: 14, hp: 210,  dmg: 28,  xp: 115, money: 26,  speed: 3.6, reach: 1.4, windup: 0.6,  aggro: 12, model: 'cinderimp', blockable: true },
  slagbrute:   { name: 'Slag Brute', blood: 'none',  floor: 2, level: 17, hp: 520,  dmg: 42,  xp: 170, money: 38,  speed: 2.0, reach: 2.0, windup: 1.1,  aggro: 10, model: 'slagbrute', blockable: true },
  frostfang:   { name: 'Frostfang', blood: 'red',   floor: 3, level: 22, hp: 600,  dmg: 48,  xp: 260, money: 55,  speed: 4.4, reach: 1.6, windup: 0.55, aggro: 14, model: 'frostfang' },
  rimesentinel:{ name: 'Rime Sentinel', blood: 'none',floor: 3,level: 25, hp: 880,  dmg: 60,  xp: 330, money: 70,  speed: 2.4, reach: 1.9, windup: 0.8,  aggro: 11, model: 'rimesentinel', blockable: true, blocks: 0.35 },
  snowhusk:    { name: 'Snowhusk Yeti', blood: 'red',floor: 3,level: 27, hp: 1300, dmg: 75,  xp: 420, money: 90,  speed: 2.6, reach: 2.2, windup: 1.0,  aggro: 11, model: 'snowhusk' },
  // [u4] floor 4 Drowned Reach (30-40)
  boglurker:   { name: 'Bog Lurker', blood: 'red',  floor: 4, level: 32, hp: 1300, dmg: 92,  xp: 520, money: 115, speed: 2.4, reach: 1.9, windup: 0.85, aggro: 10, model: 'boglurker' },
  reedwraith:  { name: 'Reedwraith', blood: 'none',  floor: 4, level: 35, hp: 1500, dmg: 104, xp: 620, money: 130, speed: 3.6, reach: 1.9, windup: 0.6,  aggro: 13, model: 'reedwraith', blockable: true },
  mirefang:    { name: 'Mirefang Croc', blood: 'red',floor: 4,level: 38, hp: 2100, dmg: 125, xp: 760, money: 160, speed: 3.2, reach: 1.9, windup: 0.7,  aggro: 11, model: 'mirefang', charge: true },
  // [u4] floor 5 Stormspire Bastion (40-50)
  galeharpy:   { name: 'Gale Harpy', blood: 'red',  floor: 5, level: 42, hp: 2300, dmg: 132, xp: 900, money: 190, speed: 4.4, reach: 1.7, windup: 0.55, aggro: 15, model: 'galeharpy' },
  stormknight: { name: 'Storm Knight', blood: 'red',floor: 5, level: 45, hp: 2900, dmg: 150, xp: 1100,money: 230, speed: 2.6, reach: 2.0, windup: 0.75, aggro: 11, model: 'stormknight', blockable: true, blocks: 0.45 },
  thundergolem:{ name: 'Thunder Golem', blood: 'none',floor: 5,level: 48, hp: 4200, dmg: 185, xp: 1400,money: 300, speed: 2.0, reach: 2.4, windup: 1.05, aggro: 10, model: 'thundergolem', blockable: true },
  // bosses: patterns used by enemies.js (see there). summon = minion type for phase 2.
  gnarlroot:   { name: 'Gnarlroot, the Hollow Warden', blood: 'none', floor: 1, level: 10, hp: 1400, dmg: 18, xp: 600, money: 150, speed: 1.6, reach: 3.0, windup: 1.2, aggro: 18, model: 'gnarlroot', boss: true, blockable: false,
                 patterns: ['melee', 'slam', 'spikes'], phase2: ['slam', 'spikes', 'summon', 'melee'], summon: 'mossling', radius: 1.6, body: 1.0 },
  // [u6] slightly harder: +29% HP (6200 -> 8000), quicker windups (1.0 -> 0.88 s) and a shorter rest between attacks (atkRest, enemies.js); lavaDps = share of max HP per second she loses while standing in lava
  vharka:      { name: 'Vharka, the Molten Matriarch', blood: 'none', floor: 2, level: 20, hp: 8000, dmg: 45, xp: 2400, money: 600, speed: 2.4, reach: 3.4, windup: 0.88, atkRest: 0.85, lavaDps: 0.015, aggro: 20, model: 'vharka', boss: true,
                 patterns: ['melee', 'breath', 'slam'], phase2: ['breath', 'melee', 'spikes', 'breath', 'summon'], summon: 'cinderimp', radius: 2.0 },
  isveld:      { name: 'Queen Isveld of the Pale Crown', blood: 'none', floor: 3, level: 30, hp: 15000, dmg: 80, xp: 8000, money: 2500, speed: 3.2, reach: 2.4, windup: 0.75, aggro: 20, model: 'isveld', boss: true, blockable: true,
                 patterns: ['melee', 'melee', 'shards'], phase2: ['melee', 'shards', 'blink', 'melee', 'spikes'], summon: 'frostfang', radius: 0.6 },
  // [u4] 'toll' = shockwave ring around the boss, 'lightning' = bolts on telegraphed circles around the target
  oldsallow:   { name: 'Old Sallow, the Drowned Bell-Warden', blood: 'none', floor: 4, level: 40, hp: 22000, dmg: 120, xp: 15000, money: 5000, speed: 1.8, reach: 3.2, windup: 1.1, aggro: 20, model: 'oldsallow', boss: true, blockable: false,
                 patterns: ['melee', 'toll', 'spikes'], phase2: ['toll', 'spikes', 'melee', 'summon', 'shards'], summon: 'boglurker', radius: 1.5, body: 0.9 },
  caeric:      { name: 'Lord Caeric the Stormbound', blood: 'red', floor: 5, level: 50, hp: 28000, dmg: 155, /* [final] was 34000 / 175: killed in 8 hits where the other bosses need 10-14 */ xp: 30000, money: 10000, speed: 3.4, reach: 2.4, windup: 0.7, aggro: 20, model: 'caeric', boss: true, blockable: true,
                 patterns: ['melee', 'melee', 'lightning'], phase2: ['melee', 'lightning', 'blink', 'melee', 'spikes', 'lightning'], summon: 'stormknight', radius: 0.6 },
};
for (const k in ENEMIES) ENEMIES[k].id = k;
export const BOSSES = Object.keys(ENEMIES).filter((k) => ENEMIES[k].boss);

export const FLOORS = [
  { id: 'floor1', n: 1, name: 'Mossfall Wilds', levelRange: [1, 10], enemies: ['mossling', 'bramblehog', 'thornwolf', 'mossbear'], boss: 'gnarlroot', unlockedBy: null },
  { id: 'floor2', n: 2, name: 'Cindervale', levelRange: [10, 20], enemies: ['ashcrawler', 'cinderimp', 'slagbrute'], boss: 'vharka', unlockedBy: 'floor1' },
  { id: 'floor3', n: 3, name: 'Rimeholt Peaks', levelRange: [20, 30], enemies: ['frostfang', 'rimesentinel', 'snowhusk'], boss: 'isveld', unlockedBy: 'floor2' },
  { id: 'floor4', n: 4, name: 'Drowned Reach', levelRange: [30, 40], enemies: ['boglurker', 'reedwraith', 'mirefang'], boss: 'oldsallow', unlockedBy: 'floor3' },        // [u4]
  { id: 'floor5', n: 5, name: 'Stormspire Bastion', levelRange: [40, 50], enemies: ['galeharpy', 'stormknight', 'thundergolem'], boss: 'caeric', unlockedBy: 'floor4' },   // [u4]
];
export const AREAS = { hub: { name: 'Emberhold' }, floor1: FLOORS[0], floor2: FLOORS[1], floor3: FLOORS[2], floor4: FLOORS[3], floor5: FLOORS[4] };
export function floorOf(areaId) { return FLOORS.find((f) => f.id === areaId) || null; }

/* ------------------------------------------------------------------ progression */
export function xpToNext(level) { return level >= MAX_LEVEL ? Infinity : Math.round(40 * Math.pow(level, 1.55) + 10 * level); }
export function baseMaxHp(level) { return 100 + (level - 1) * 14; }

/* ------------------------------------------------------------------ crystals */
export const CRYSTAL_TIERS = ['common', 'uncommon', 'rare', 'legendary'];
export const CRYSTALS = [];
for (const k of ['weapon', 'armor']) for (const t of CRYSTAL_TIERS) CRYSTALS.push(k + '_' + t);
export const FUSE = [ { from: 'common', n: 10, to: 'uncommon' }, { from: 'uncommon', n: 10, to: 'rare' }, { from: 'rare', n: 5, to: 'legendary' } ];
const TIER_OF = { common: 'common', uncommon: 'uncommon', rare: 'rare', epic: 'rare', legendary: 'legendary' };
/** salvage(itemDef) -> { crystalId: count } (epic gives rare x2) */
export function salvage(def) {
  const kind = def.kind === 'weapon' ? 'weapon' : 'armor';
  const tier = TIER_OF[def.rarity]; const n = def.rarity === 'epic' ? 2 : 1;
  return { [kind + '_' + tier]: n };
}
/** which crystal ids can upgrade this item (its tier or lower), best first */
export function upgradeCrystalsFor(def) {
  const kind = def.kind === 'weapon' ? 'weapon' : 'armor';
  const max = CRYSTAL_TIERS.indexOf(TIER_OF[def.rarity]);
  const out = []; for (let i = max; i >= 0; i--) out.push(kind + '_' + CRYSTAL_TIERS[i]); return out;
}
export function upgradeMult(upg) { return 1 + UPGRADE_STEP * (upg || 0); }
export function sellPrice(def, upg = 0) { return Math.max(1, Math.round(def.price * SELL_RATE * (1 + 0.1 * (upg || 0)))); }

/* ------------------------------------------------------------------ loot */
export const DROP_RARITY_WEIGHTS = {
  1: { common: 70, uncommon: 25, rare: 5, epic: 0, legendary: 0 },
  2: { common: 35, uncommon: 40, rare: 20, epic: 5, legendary: 0 },
  3: { common: 10, uncommon: 35, rare: 35, epic: 17, legendary: 3 },
  4: { common: 8, uncommon: 32, rare: 37, epic: 19, legendary: 4 },    // [u4]
  5: { common: 5, uncommon: 28, rare: 40, epic: 22, legendary: 5 },    // [u4]
  boss: { common: 0, uncommon: 30, rare: 45, epic: 20, legendary: 5 },
};
function pickWeighted(w) { let s = 0; for (const k in w) s += w[k]; let r = Math.random() * s; for (const k in w) { r -= w[k]; if (r <= 0) return k; } return 'common'; }
/** item ids that can drop on a floor: items whose level falls inside the floor's level range (+ a bit) */
export function floorLoot(floorN) {
  const f = FLOORS[floorN - 1]; if (!f) return [];
  return Object.values(ITEMS).filter((i) => i.level >= f.levelRange[0] - 2 && i.level <= f.levelRange[1] + 1).map((i) => i.id);
}
/** rollLoot(floorN, isBoss) -> array of item ids (often empty for normal enemies) */
export function rollLoot(floorN, isBoss = false) {
  const out = [];
  const tries = isBoss ? 2 : (Math.random() < 0.22 ? 1 : 0);
  const pool = floorLoot(floorN);
  for (let i = 0; i < tries; i++) {
    let rar = pickWeighted(isBoss ? DROP_RARITY_WEIGHTS.boss : DROP_RARITY_WEIGHTS[floorN] || DROP_RARITY_WEIGHTS[1]);
    let cands = pool.filter((id) => ITEMS[id].rarity === rar);
    for (let k = RARITIES.indexOf(rar); !cands.length && k >= 0; k--) cands = pool.filter((id) => ITEMS[id].rarity === RARITIES[k]);
    if (cands.length) out.push(cands[(Math.random() * cands.length) | 0]);
  }
  return out;
}

export function defaultState() {
  const w = STARTER_WEAPONS[(Math.random() * STARTER_WEAPONS.length) | 0];
  return {
    name: 'Wanderer', level: 1, xp: 0, money: 50, unlockedFloor: 1, bossesBeaten: [],
    inventory: [{ uid: 'u1', id: w, upg: 0 }, { uid: 'u2', id: STARTER_ARMOR, upg: 0 }],
    equipped: { weapon: 'u1', armor: 'u2' },
    crystals: Object.fromEntries(CRYSTALS.map((c) => [c, 0])),
    settings: { turn: 'snap', snapDeg: 30, vol: 0.8, gfx: 'high', dominant: 'right' },
  };
}

/* ------------------------------------------------------------------ [u6] NPC dialogue (dialogue.js) */
// Placeholders: {name} player name, {level}, {floor} highest open floor, {next} that floor's boss (short name), {last} last boss
// beaten, {hub} 'Emberhold'. A line can be a string or { t, when } where when(ctx) picks it only in the right situation
// (ctx: { level, beaten /*count*/, allBeaten, early /*no boss beaten yet*/, lvlUp /*levels gained since last visit*/ }).
// voice: base pitch (Hz), syllable rate (/s), formant shift — used by the procedural murmur.
export const NPC_DIALOGUE = {
  beginnerShop: {
    name: 'Tilla', title: 'Hearthstart Outfitters', shopLabel: 'Browse gear', voice: { pitch: 255, rate: 10, formant: 1.15 },
    greetFirst: [
      'Oh! A new face! Welcome to Emberhold, love. I\'m Tilla. Nobody walks through that Rift Gate in rags while I\'m around.',
      'Well now, fresh off the road? Come in, come in. Hearthstart has everything a beginner needs, and a kind word for free.',
    ],
    greet: [
      'There you are, {name}! I was just saying to the kettle you\'d be back.',
      'Back again? Good. Let me look at you... still all in one piece. That\'s my favourite kind of customer.',
      'Hello, dear! Mind the step, Brannoc dropped another horseshoe on it.',
      'Ah, {name}! Warm yourself a moment. The plaza wind bites after sundown.',
    ],
    lvlUp: [
      'Level {level} already? Look at you! I knew those shoulders would fill out.',
      'You\'ve grown, {name}. Level {level}! Maybe you don\'t need my beginner things much longer... but do visit.',
    ],
    boss: [
      'They say you brought down {last}! I nearly dropped my tea. Are you hurt? Sit down a moment.',
      '{last}, beaten! The whole plaza is talking. I told them, that one shops at Hearthstart.',
    ],
    longAway: ['Where have you been? I was about to send Sefa looking for you!'],
    talk: [
      'Everything here suits levels one to five. Sturdy, cheap, and it won\'t embarrass you on {floor}.',
      { t: 'Mossfall is gentle on the surface, but those Thornwolves hunt in pairs. Watch your back, dear.', when: (c) => c.early },
      { t: 'Gnarlroot is all bark and roots. Stay off the line when the ground starts cracking toward you.', when: (c) => c.early },
      { t: 'You\'ve gone deeper than most folk ever do. {next} next, is it? Take spare courage, I\'ve none to sell.', when: (c) => !c.early && !c.allBeaten },
      'Marro will try to sell you a gilded letter opener and call it a sword. Smile, nod, and count your coins.',
      'Sefa doesn\'t say much, but she\'s never once sold a bad buckle. If she frowns at your armour, listen.',
      'The Barter Stone is where folk trade and settle their duels. Some days it\'s busier than my shop!',
      'When the lanterns come on around the plaza, it feels like the whole town is holding its breath. I love it.',
      'Brannoc\'s been hammering since before dawn. If you hear swearing, that means it\'s going well.',
    ],
    idle: ['Fresh boots, fresh cloaks! Come and see!', 'Hmm, where did I put the blue thread...', 'Mind the plaza cobbles, they\'re slick tonight.'],
    farewell: ['Off you go then! Come back in one piece, promise me.', 'Safe travels, dear. Eat something before you fight.', 'Bye now! And close your cloak, it\'s chilly.'],
    shopOpen: ['Have a look, everything\'s been mended twice.', 'Take your time, love.'],
    again: ['Anything else, dear?', 'Need something more?'],
  },
  weaponShop: {
    name: 'Marro Vance', title: 'The Gilded Edge', shopLabel: 'See weapons', voice: { pitch: 150, rate: 9, formant: 0.95 },
    greetFirst: [
      'Welcome, welcome, to the Gilded Edge! Marro Vance, purveyor of fine steel. You have the look of someone about to buy something.',
      'Ah, a newcomer with taste! I can always tell. Step closer, let the steel catch the lantern light.',
    ],
    greet: [
      '{name}, my favourite customer! Don\'t tell the others.',
      'Back for more steel? Of course you are. Steel is the only friend who never lies.',
      'Ah, it\'s you! I polished the good blades the moment I saw you crossing the plaza.',
      'There\'s my discerning patron. Ready to make me rich and yourself deadly?',
    ],
    lvlUp: [
      'Level {level}! A warrior of your standing should not be seen with yesterday\'s blade.',
      'You\'ve grown sharper, {name}. Level {level}, isn\'t it? Your weapon should keep up with you.',
    ],
    boss: [
      'You felled {last}? Magnificent! Tell everyone where you bought your blade. Loudly.',
      '{last}, defeated! I may name a sword after you. A small one, to start.',
    ],
    longAway: ['I was beginning to think you\'d bought a blade elsewhere. I wept. Briefly.'],
    talk: [
      'Every blade here is balanced by hand. Swing hard and fast, steel rewards speed.',
      'Greatswords and spears want both hands on the grip. One-handed, they\'re just very expensive walking sticks.',
      { t: 'Down on {floor}, {next} still waits. Bring something with reach and an edge that will not chip.', when: (c) => !c.allBeaten },
      { t: 'You\'ve conquered every floor! Even so, a legend needs a blade worth talking about.', when: (c) => c.allBeaten },
      'Tilla thinks I overcharge. I think Tilla undercharges. The truth, as always, is that I am right.',
      'Brannoc can push your blade further with crystals. Grumpy fellow, but his hammer has a lovely ring.',
      'People haggle at the Barter Stone. I prefer to call it appreciating fair prices together.',
      'Cindervale heat warps cheap iron. My steel? Not even a blush.',
      'They say the Rift Gate hums before a storm. Personally, I think it hums when business is good.',
    ],
    idle: ['Fine steel! Finer prices! Well, fine prices.', 'Gleaming edges, step right up!', 'Ah, this one catches the light beautifully...'],
    farewell: ['Go on, make the Gilded Edge famous!', 'Farewell, friend. Come back richer!', 'Until next time. Keep the pointy end away from you.'],
    shopOpen: ['Feast your eyes.', 'Only the finest, as always.'],
    again: ['Something else catch your eye?', 'Still browsing? Excellent.'],
  },
  armorShop: {
    name: 'Sefa Dun', title: 'Ironleaf Armory', shopLabel: 'See armour', voice: { pitch: 185, rate: 7.5, formant: 1.0 },
    greetFirst: [
      'Ironleaf Armory. I\'m Sefa. You\'re new. Your gear says so too.',
      'Hm. Welcome. Good armour is the difference between a story and a grave. Let\'s get you a story.',
    ],
    greet: [
      '{name}. Still breathing. Good.',
      'Back. Let me see the dents.',
      'Evening. Straps holding?',
      'You walk better than last time. Less limp.',
    ],
    lvlUp: [
      'Level {level}. Hits will land harder where you\'re going. Plan for it.',
      'Stronger now. Level {level}. Your armour should be too.',
    ],
    boss: [
      '{last} is down. Clean work. Show me where you got hit.',
      'Heard about {last}. Good. Don\'t get proud, there\'s always another floor.',
    ],
    longAway: ['Long time. Thought maybe the Wilds kept you.'],
    talk: [
      'More armour, more health. Upgrade it with crystals at Brannoc\'s. Simple.',
      { t: 'Cindervale\'s lava doesn\'t care how brave you are. Don\'t stand in it. Vharka has to, sometimes. Use that.', when: (c) => c.beaten <= 2 },
      { t: '{next} hits hard. Keep moving, guard with the blade, strike when it\'s spent.', when: (c) => !c.allBeaten },
      { t: 'Every floor beaten. Rare. Keep the habits that got you there.', when: (c) => c.allBeaten },
      'I fought for the old garrison before Emberhold had a gate. Armour kept me alive. Not luck.',
      'Marro talks. I fit buckles. Both of us sell things.',
      'Tilla brought me soup when I opened this shop. I fixed her door hinge. That\'s Emberhold.',
      'A sword on a sword blocks. Blades clash, they don\'t pass. Use it.',
      'If a fight at the Barter Stone turns bad, it\'s a duel. Accept only if you mean it.',
    ],
    idle: ['Mm.', 'Need a fitting? Come here.', 'These rivets won\'t set themselves.'],
    farewell: ['Go. Come back whole.', 'Keep your guard up.', 'Mind your footing out there.'],
    shopOpen: ['Here. Pick something that fits.', 'Take a look.'],
    again: ['Anything else.', 'More?'],
  },
  forge: {
    name: 'Brannoc', title: 'The Crucible', shopLabel: 'Use the forge', voice: { pitch: 105, rate: 8, formant: 0.82 },
    greetFirst: [
      'HA! A new one! Brannoc\'s the name, the Crucible\'s the game. Bring me crystals and I\'ll make your steel sing!',
      'Mind the sparks, stranger! Welcome to the Crucible. Nothing in Emberhold burns hotter than my forge.',
    ],
    greet: [
      '{name}! Pull up close to the fire, the anvil\'s warm!',
      'Back again! Got crystals? Of course you do, I can smell them.',
      'Ho there! The forge has been grumbling all day. Let\'s give it something to chew.',
      'Ah, {name}! You and that blade of yours. Let\'s have a look.',
    ],
    lvlUp: [
      'Level {level}! Your arms got thicker. Mine are still thicker. HA!',
      'Level {level}, eh? Strong hands deserve strong steel. Feed me crystals!',
    ],
    boss: [
      'You smashed {last}! I\'d raise a mug, but my hands are full of hammer!',
      '{last}! HA! Bring me whatever it dropped, I\'ll melt it into something useful.',
    ],
    longAway: ['There you are! The forge nearly forgot your face. I didn\'t.'],
    talk: [
      'Ten uncommons make a rare, five rares make a legendary. Heat, patience, and a good swing!',
      'Salvage what you don\'t use. Old gear makes good crystals. Waste nothing!',
      'Every upgrade strengthens the steel a little. Ask Sefa, she\'ll lecture you on armour.',
      { t: 'Cindervale! Best rock in the world for a forge. Pity about the giant lizard queen. {next}, they call her.', when: (c) => c.beaten === 1 },
      { t: '{next} on {floor}, eh? Hit it hard and keep your blade sharp.', when: (c) => !c.allBeaten && c.beaten !== 1 },
      'Tilla says I swear too much. I say the anvil started it!',
      'Marro sells pretty swords. I make swords pretty dangerous. HA!',
      'That Rift Gate? Older than this town. Hums like a hot bellows. I like it.',
      'Lantern light on fresh steel. Best sight in Emberhold, the way I see it.',
    ],
    idle: ['HA! Lovely heat today!', 'Another strike... there!', 'Who wants crystals fused? Anyone?'],
    farewell: ['Go on! Hit something for me!', 'Don\'t let it cool too long!', 'Off with you! Come back with crystals!'],
    shopOpen: ['To the anvil! What are we making?', 'Let\'s get the fire singing!'],
    again: ['More work for the forge?', 'Anything else to hammer?'],
  },
};
