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
// [polish] HP is set from what one good swing really does (solid.js: one swing = one hit; resting the blade no longer grinds HP down).
// On-level gear: trash 3-5 good hits, bosses about 20 sword hits plus skills (~45-60 s).
export const ENEMIES = {
  mossling:    { name: 'Mossling', blood: 'sap',    floor: 1, level: 2,  hp: 36,   dmg: 8,   xp: 14,  money: 4,   speed: 2.0, reach: 1.3, windup: 0.75, aggro: 9,  model: 'mossling', blockable: true },
  bramblehog:  { name: 'Bramblehog', blood: 'red',  floor: 1, level: 4,  hp: 58,   dmg: 12,  xp: 26,  money: 7,   speed: 3.2, reach: 1.5, windup: 0.9,  aggro: 10, model: 'bramblehog', charge: true },
  thornwolf:   { name: 'Thornwolf', blood: 'red',   floor: 1, level: 7,  hp: 80,  dmg: 16,  xp: 44,  money: 11,  speed: 4.0, reach: 1.5, windup: 0.7,  aggro: 13, model: 'thornwolf' },
  mossbear:    { name: 'Mossback Bear', blood: 'red', floor: 1, level: 9, hp: 110,  dmg: 22,  xp: 80,  money: 20,  speed: 3.4, reach: 1.9, windup: 0.95, aggro: 11, model: 'mossbear', animal: 'bear' },   // [anim]
  ashcrawler:  { name: 'Ashcrawler', blood: 'none',  floor: 2, level: 12, hp: 175,  dmg: 28,  xp: 95,  money: 22,  speed: 2.6, reach: 1.5, windup: 0.8,  aggro: 10, model: 'ashcrawler' },
  cinderimp:   { name: 'Cinder Imp', blood: 'none',  floor: 2, level: 14, hp: 165,  dmg: 32,  xp: 115, money: 26,  speed: 3.6, reach: 1.4, windup: 0.7,  aggro: 12, model: 'cinderimp', blockable: true },
  slagbrute:   { name: 'Slag Brute', blood: 'none',  floor: 2, level: 17, hp: 270,  dmg: 48,  xp: 170, money: 38,  speed: 2.0, reach: 2.0, windup: 1.1,  aggro: 10, model: 'slagbrute', blockable: true },
  frostfang:   { name: 'Frostfang', blood: 'red',   floor: 3, level: 22, hp: 330,  dmg: 52,  xp: 260, money: 55,  speed: 4.4, reach: 1.6, windup: 0.65, aggro: 14, model: 'frostfang' },
  rimesentinel:{ name: 'Rime Sentinel', blood: 'none',floor: 3,level: 25, hp: 370,  dmg: 64,  xp: 330, money: 70,  speed: 2.4, reach: 1.9, windup: 0.8,  aggro: 11, model: 'rimesentinel', blockable: true, blocks: 0.35 },
  snowhusk:    { name: 'Snowhusk Yeti', blood: 'red',floor: 3,level: 27, hp: 500, dmg: 82,  xp: 420, money: 90,  speed: 2.6, reach: 2.2, windup: 1.0,  aggro: 11, model: 'snowhusk' },
  // [u4] floor 4 Drowned Reach (30-40)
  boglurker:   { name: 'Bog Lurker', blood: 'red',  floor: 4, level: 32, hp: 500, dmg: 92,  xp: 520, money: 115, speed: 2.4, reach: 1.9, windup: 0.85, aggro: 10, model: 'boglurker' },
  reedwraith:  { name: 'Reedwraith', blood: 'none',  floor: 4, level: 35, hp: 540, dmg: 104, xp: 620, money: 130, speed: 3.6, reach: 1.9, windup: 0.7,  aggro: 13, model: 'reedwraith', blockable: true },
  mirefang:    { name: 'Mirefang Croc', blood: 'red',floor: 4,level: 38, hp: 650, dmg: 125, xp: 760, money: 160, speed: 3.2, reach: 1.9, windup: 0.8,  aggro: 11, model: 'mirefang', charge: true },
  // [u4] floor 5 Stormspire Bastion (40-50)
  galeharpy:   { name: 'Gale Harpy', blood: 'red',  floor: 5, level: 42, hp: 680, dmg: 132, xp: 900, money: 190, speed: 4.4, reach: 1.7, windup: 0.65, aggro: 15, model: 'galeharpy' },
  stormknight: { name: 'Storm Knight', blood: 'red',floor: 5, level: 45, hp: 740, dmg: 150, xp: 1100,money: 230, speed: 2.6, reach: 2.0, windup: 0.75, aggro: 11, model: 'stormknight', blockable: true, blocks: 0.45 },
  thundergolem:{ name: 'Thunder Golem', blood: 'none',floor: 5,level: 48, hp: 960, dmg: 185, xp: 1400,money: 300, speed: 2.0, reach: 2.4, windup: 1.05, aggro: 10, model: 'thundergolem', blockable: true },
  // bosses: patterns used by enemies.js (see there). summon = minion type for phase 2.
  gnarlroot:   { name: 'Gnarlroot, the Hollow Warden', blood: 'none', floor: 1, level: 10, hp: 780, dmg: 24, xp: 600, money: 150, speed: 1.6, reach: 3.0, windup: 1.2, aggro: 18, model: 'gnarlroot', boss: true, blockable: false,
                 patterns: ['melee', 'slam', 'spikes'], phase2: ['slam', 'spikes', 'summon', 'melee'], summon: 'mossling', radius: 1.6, body: 1.0 },
  // [u6] a shorter rest between attacks (atkRest, enemies.js); lavaDps = share of max HP per second she loses while standing in lava
  vharka:      { name: 'Vharka, the Molten Matriarch', blood: 'none', floor: 2, level: 20, hp: 1950, dmg: 41, xp: 2400, money: 600, speed: 2.4, reach: 3.4, windup: 0.95, atkRest: 1, lavaDps: 0.015, aggro: 20, model: 'vharka', boss: true,
                 patterns: ['melee', 'breath', 'slam'], phase2: ['breath', 'melee', 'spikes', 'breath', 'summon'], summon: 'cinderimp', radius: 2.0 },
  isveld:      { name: 'Queen Isveld of the Pale Crown', blood: 'none', floor: 3, level: 30, hp: 4000, dmg: 84, xp: 8000, money: 2500, speed: 3.2, reach: 2.4, windup: 0.8, aggro: 20, model: 'isveld', boss: true, blockable: true,
                 patterns: ['melee', 'melee', 'shards'], phase2: ['melee', 'shards', 'blink', 'melee', 'spikes'], summon: 'frostfang', radius: 0.6 },
  // [u4] 'toll' = shockwave ring around the boss, 'lightning' = bolts on telegraphed circles around the target
  oldsallow:   { name: 'Old Sallow, the Drowned Bell-Warden', blood: 'none', floor: 4, level: 40, hp: 5500, dmg: 112, xp: 15000, money: 5000, speed: 1.8, reach: 3.2, windup: 1.1, aggro: 20, model: 'oldsallow', boss: true, blockable: false,
                 patterns: ['melee', 'toll', 'spikes'], phase2: ['toll', 'spikes', 'melee', 'summon', 'shards'], summon: 'boglurker', radius: 1.5, body: 0.9 },
  caeric:      { name: 'Lord Caeric the Stormbound', blood: 'red', floor: 5, level: 50, hp: 7800, dmg: 158, xp: 30000, money: 10000, speed: 3.4, reach: 2.4, windup: 0.75, aggro: 20, model: 'caeric', boss: true, blockable: true,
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
/** rollLoot(floorN, isBoss, opts) -> array of item ids (often empty for normal enemies). opts: {typeId, level (player's)} */
export const GEAR_CHANCE = 0.13, GEAR_CHANCE_ELITE = 0.28;   // [polish] the floor's toughest enemies drop gear twice as often
export const BOSS_WEIGHTS = { common: 0, uncommon: 0, rare: 72, epic: 22, legendary: 6 };   // [polish] first boss roll: never below rare
export function isElite(floorN, typeId) { const l = FLOORS[floorN - 1]?.enemies; return !!l && l[l.length - 1] === typeId; }
export function rollLoot(floorN, isBoss = false, opts = {}) {
  const out = [];
  const tries = isBoss ? 2 : (Math.random() < (isElite(floorN, opts.typeId) ? GEAR_CHANCE_ELITE : GEAR_CHANCE) ? 1 : 0);
  const pool = floorLoot(floorN), lvl = opts.level || 0;
  for (let i = 0; i < tries; i++) {
    let rar = pickWeighted(isBoss ? (i ? DROP_RARITY_WEIGHTS.boss : BOSS_WEIGHTS) : DROP_RARITY_WEIGHTS[floorN] || DROP_RARITY_WEIGHTS[1]);
    const of = (q) => { const all = pool.filter((id) => ITEMS[id].rarity === q && !out.includes(id)), near = lvl ? all.filter((id) => ITEMS[id].level <= lvl + 2) : all; return near.length && Math.random() < 0.7 ? near : all; };   // [polish] mostly things you can wear now
    let cands = of(rar);
    for (let k = RARITIES.indexOf(rar); !cands.length && k >= 0; k--) cands = of(RARITIES[k]);
    if (cands.length) out.push(cands[(Math.random() * cands.length) | 0]);
  }
  return out;
}
/** [polish] rollCrystal(floorN, isBoss, equipped {weapon: itemDef, armor: itemDef}, dry) -> {id, n} | null. dry = kills in a row without any drop */
export const CRYSTAL_CHANCE = [0, 0.34, 0.3, 0.3, 0.32, 0.34];
export function rollCrystal(floorN, isBoss, equipped = {}, dry = 0) {
  if (!isBoss && dry < 2 && Math.random() >= (CRYSTAL_CHANCE[floorN] ?? 0.3)) return null;
  const kind = Math.random() < 0.5 ? 'weapon' : 'armor', r = Math.random();
  let t = floorN >= 3 ? (r < 0.3 ? 2 : 1) : floorN === 2 ? (r < 0.35 ? 1 : 0) : 0;   // floor 1: common crystals fit everything a beginner carries
  if (isBoss) t = Math.min(2, Math.max(t, floorN >= 2 ? 2 : 1));
  // a crystal only fits gear of its own rarity or better: half the time it is one that fits what you carry right now
  const d = equipped[kind]; if (d && !isBoss && Math.random() < 0.5) t = Math.min(t, CRYSTAL_TIERS.indexOf(TIER_OF[d.rarity]));
  return { id: kind + '_' + CRYSTAL_TIERS[t], n: isBoss ? 3 : 1 };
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
// (ctx: { level, beaten /*count*/, allBeaten, early /*no boss beaten yet*/, boss, did, wtype, wlvl, ... } -> see dialogue.js ctx()).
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
      { t: 'Everything here suits levels one to five. Sturdy, cheap, and it won\'t embarrass you in Mossfall.', when: (c) => c.level <= 5 },
      { t: 'My shelves are for beginners, dear. At level {level} you want Marro and Sefa. But I\'ll always have the kettle on.', when: (c) => c.level > 5 },
      { t: 'Mossfall is gentle on the surface, but those Thornwolves hunt in pairs. Watch your back, dear.', when: (c) => c.early },
      { t: 'Gnarlroot is all bark and roots. Stay off the line when the ground starts cracking toward you.', when: (c) => c.early },
      { t: 'You\'ve gone deeper than most folk ever do. {next} next, is it? Take spare courage, I\'ve none to sell.', when: (c) => !c.early && !c.allBeaten },
      'Marro will try to sell you a gilded letter opener and call it a sword. Smile, nod, and count your coins.',
      'Sefa doesn\'t say much, but she\'s never once sold a bad buckle. If she frowns at your armour, listen.',
      'The Barter Stone is where folk trade and settle their duels. Some days it\'s busier than my shop!',
      'When the lanterns come on around the plaza, it feels like the whole town is holding its breath. I love it.',
      'Brannoc\'s been hammering since before dawn. If you hear swearing, that means it\'s going well.',
      { t: 'You\'ve been all the way to the Drowned Reach and back? Boots off. I\'ll dry them by the stove, no arguing.', when: (c) => c.did[4] },   // [polish]
      { t: 'I sold you your first look at a decent buckle, and now every boss is beaten. Let me have my little cry.', when: (c) => c.allBeaten },
      'Wick\'s mother thinks he\'s at his lessons. He\'s jumping my crates. I feed him and say nothing.',
      'Old Hobb comes in every morning to tell me what\'s wrong with my door. Then he fixes it.',
      { t: 'Upgrade what you have before you buy something shiny, dear. Brannoc\'s crystals go a long way on a plain blade.', when: (c) => c.level < 15 },
    ],
    idle: ['Fresh boots, fresh cloaks! Come and see!', 'Hmm, where did I put the blue thread...', 'Mind the plaza cobbles, they\'re slick tonight.', 'Kettle\'s on! Kettle\'s always on.', 'Wick! Off the crates, love!'],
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
      { t: 'Out in {floor}, {next} still waits. Bring something with reach and an edge that will not chip.', when: (c) => !c.allBeaten },
      { t: 'You\'ve conquered every floor! Even so, a legend needs a blade worth talking about.', when: (c) => c.allBeaten },
      'Tilla thinks I overcharge. I think Tilla undercharges. The truth, as always, is that I am right.',
      'Brannoc can push your blade further with crystals. Grumpy fellow, but his hammer has a lovely ring.',
      'People haggle at the Barter Stone. I prefer to call it appreciating fair prices together.',
      'Cindervale heat warps cheap iron. My steel? Not even a blush.',
      'They say the Rift Gate hums before a storm. Personally, I think it hums when business is good.',
      { t: 'Ah, you brought {wname}. Lift it to the light. Yes. Whoever sold you that was either me or very lucky.', when: (c) => c.wtype },   // [polish]
      { t: 'Greatswords! Now that is a purchase people can see from across the plaza.', when: (c) => c.wtype === 'greatsword' },
      { t: 'A dagger is a conversation. A very short one, held at a very short distance.', when: (c) => c.wtype === 'dagger' },
      { t: 'You\'re level {level} and carrying a level {wlvl} blade. I say this as a friend, and also as a shopkeeper: no.', when: (c) => c.wtype && c.wlvl + 9 < c.level },
      'The two guards asked me for a discount. I offered them applause instead.',
      'Dorsa asked what I paid for this rapier. I told her a gentleman never tells. She already knew.',
    ],
    idle: ['Fine steel! Finer prices! Well, fine prices.', 'Gleaming edges, step right up!', 'Ah, this one catches the light beautifully...', 'Who left fingerprints on this? Oh. Me.', 'A blade for every budget! Mostly large budgets!'],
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
      { t: '{next} hits hard. Keep moving. Strike when it\'s spent, not before.', when: (c) => !c.allBeaten },
      { t: 'Plate won\'t stop a tree. Against Gnarlroot, don\'t be where the ground glows.', when: (c) => c.boss === 'gnarlroot' },   // [polish]
      { t: 'A blow you can meet with steel is a blow you don\'t have to wear. {next} carries a weapon. Meet it.', when: (c) => ['isveld', 'oldsallow', 'caeric'].includes(c.boss) },
      { t: 'Every floor beaten. Rare. Keep the habits that got you there.', when: (c) => c.allBeaten },
      'I fought for the old garrison before Emberhold had a gate. Armour kept me alive. Not luck.',
      'Marro talks. I fit buckles. Both of us sell things.',
      'Tilla brought me soup when I opened this shop. I fixed her door hinge. That\'s Emberhold.',
      'A sword on a sword blocks. Blades clash, they don\'t pass. Use it.',
      'If a fight at the Barter Stone turns bad, it\'s a duel. Accept only if you mean it.',
      'Rook and Brandt drill by the east road. Rook\'s straps are always loose. Tell him I saw.',   // [polish]
      'Take the armour off once a week. Look at the dents. They tell you which side you forget to guard.',
      { t: 'Rimeholt. Cold makes leather stiff. Warm up before you fight, not during.', when: (c) => c.did[2] && !c.did[3] },
      { t: 'Drowned Reach. Wet mail rusts. Oil it, or I\'ll know.', when: (c) => c.did[3] && !c.did[4] },
      { t: 'Stormspire. Metal, on a tower, in lightning. Keep moving.', when: (c) => c.did[4] && !c.did[5] },
    ],
    idle: ['Mm.', 'Need a fitting? Come here.', 'These rivets won\'t set themselves.', 'Hm. Crooked. Again.', 'Straps. Always the straps.'],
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
      { t: 'Cindervale! Best rock in the world for a forge. Pity about the giant lizard queen. {next}, they call her.', when: (c) => c.boss === 'vharka' },
      { t: '{next} on {floor}, eh? Hit it hard and keep your blade sharp.', when: (c) => !c.allBeaten && c.boss !== 'vharka' },
      'Tilla says I swear too much. I say the anvil started it!',
      'Marro sells pretty swords. I make swords pretty dangerous. HA!',
      'That Rift Gate? Older than this town. Hums like a hot bellows. I like it.',
      'Lantern light on fresh steel. Best sight in Emberhold, the way I see it.',
      { t: 'Show me that {weapon}! Hah, there\'s life in it yet. Crystals, that\'s what it wants!', when: (c) => c.wtype },   // [polish]
      'That lad Wick shouts HA! at my anvil. Terrible technique. Good lungs!',
      'Ten common crystals make an uncommon. Small steps! Even I started with a small hammer. HA!',
      { t: 'Rimeholt ice in the quench barrel, that\'s my dream! Bring me some, if the queen lets you!', when: (c) => c.boss === 'isveld' },
      { t: 'All the bosses beaten! Then we forge for beauty now! And for hitting things! Mostly for hitting things!', when: (c) => c.allBeaten },
    ],
    idle: ['HA! Lovely heat today!', 'Another strike... there!', 'Who wants crystals fused? Anyone?', 'Sing, you stubborn lump!', 'That\'s it! Glow for me!'],
    farewell: ['Go on! Hit something for me!', 'Don\'t let it cool too long!', 'Off with you! Come back with crystals!'],
    shopOpen: ['To the anvil! What are we making?', 'Let\'s get the fire singing!'],
    again: ['More work for the forge?', 'Anything else to hammer?'],
  },
};
/* ------------------------------------------------------------------ [polish] the people of the plaza (life.js actors, talked to with Y like the shopkeepers) */
// Extra ctx for `when`: boss (next boss id, '' when all are beaten), did (did[3] = floor 3's boss is beaten), wtype (held weapon type or ''), wlvl (its level),
// floorMin / floorMax (level range of {floor}). Extra placeholders: {weapon} type word ('greatsword'), {wname} the weapon's own name, {beaten} bosses beaten.
// busy = what they say when they have to get going again (after `patience` topics). Tips must match enemies.js: behaviour only, never numbers.
const sayIf = (t, when) => ({ t, when });
const nextIs = (id) => (c) => c.boss === id;
const holds = (t) => (c) => c.wtype === t;
Object.assign(NPC_DIALOGUE, {
  courier: {   // the kid who runs the loop and hops the crate
    name: 'Wick', title: 'Runs errands, fast', voice: { pitch: 330, rate: 12, formant: 1.28 }, patience: 4,
    greetFirst: [
      'Whoa! You\'re new! I\'m Wick. I run messages. I\'m the fastest in Emberhold. Ask anyone! Ask me!',
      'Oh! Hi! Are you a real adventurer? You\'ve got the {weapon} and everything!',
    ],
    greet: [
      '{name}! Did you see that jump? Tell me you saw the jump!',
      'Hi hi hi! I\'ve got one minute. Maybe two!',
      'It\'s you! I told the guards I know you. They didn\'t believe me!',
      'Phew! Good, I needed a breather. I mean, I didn\'t. But hi!',
    ],
    lvlUp: ['You look stronger! Level {level}? I knew it! I can always tell!', 'Level {level}! When I grow up I\'m going to be level a HUNDRED!'],
    boss: ['{last} is DOWN? You did it? I\'m telling everyone! I\'m telling them TWICE!', 'You beat {last}! I ran the news to every door on the plaza. Nobody tipped me!'],
    longAway: ['You\'re back! I thought something ate you! Nothing ate you, right?'],
    talk: [
      'I\'m training for the Rift Gate. Ten laps, one crate, no stopping. Heroes don\'t stop!',
      'See that crate? I\'ve jumped it a hundred times. I fell on it twice. We don\'t talk about twice.',
      'Race you round the Barter Stone! No? That\'s fine. You\'d lose. It\'s fine.',
      sayIf('I\'m not allowed anywhere near Mossfall. Not even the edge. It isn\'t FAIR, the edge is the best bit!', (c) => c.level < 30),
      sayIf('Have you seen Gnarlroot? Is he really taller than a house? Does he creak?', (c) => !c.did[1]),
      sayIf('Did Gnarlroot go TIMBER when he fell? Please say he went timber.', (c) => c.did[1]),
      sayIf('Did your boots melt in Cindervale? Tilla says boots melt. I\'d go barefoot!', (c) => c.did[2]),
      sayIf('You fought a QUEEN? Did you bow first? I\'d have bowed. Then I\'d have run.', (c) => c.did[3]),
      sayIf('Did Old Sallow\'s bell ring when he went down? I bet it went BONNNNG!', (c) => c.did[4]),
      sayIf('You beat every single boss! Can I carry your {weapon}? Just to the gate? I won\'t drop it. Much.', (c) => c.allBeaten && c.wtype),
      sayIf('So {next} is next? I\'d hide behind you and shout very helpful things!', (c) => !c.allBeaten),
      sayIf('That greatsword is bigger than me! Do you sleep next to it?', holds('greatsword')),
      sayIf('A spear! I practise with a broom. It\'s nearly the same. The broom is dustier.', holds('spear')),
      sayIf('Daggers are the best. Small and quick. Like me!', holds('dagger')),
      sayIf('An axe! Brannoc says an axe is just an angry hammer.', holds('axe')),
      sayIf('Is that a katana? Do the swooshy thing! Not at me! Near me!', holds('katana')),
      sayIf('Rapiers look like giant needles. Tilla could sew a tent with that!', holds('rapier')),
      sayIf('A proper sword! I\'ve got a stick. It\'s a very good stick.', holds('sword')),
      'One of the guards let me hold a shield once. I fell over. But I HELD it!',
      'Tilla pays me in honey cakes. Marro pays me in advice. Guess whose letters arrive first!',
      'I\'ve got a note for Sefa. It says the buckles are late. Don\'t tell her I peeked!',
      'When it\'s cold I stand by the forge and shout HA! with Brannoc. He says I\'m getting good!',
      'Sometimes I put my ear on the Barter Stone. It hums! Everyone says it doesn\'t. It DOES.',
    ],
    idle: ['Coming through!', 'Watch this jump!', 'Can\'t stop! Well, I can. But I won\'t!', 'New record! Probably!', 'Letter for Sefa! Letter for Sefa!', 'Heroes don\'t stop! Heroes don\'t stop!'],
    busy: ['Got to run! Literally! Bye!', 'Oh no, the letters! I forgot the letters!', 'Okay okay, one more lap! Watch me!'],
    farewell: ['Bye! Watch me go!', 'See you! Bring me a monster tooth!', 'Bye! Don\'t get eaten!'],
    again: ['What? What is it? Is it a quest?', 'More questions? I love questions!', 'Did you forget something? I never forget. Mostly.'],
  },
  guardA: {   // blue shield: calm, by the book
    name: 'Halden Rook', title: 'Emberhold Watch', voice: { pitch: 125, rate: 7.5, formant: 0.9 }, patience: 6,
    greetFirst: [
      'Halt. Easy. You\'re new here. Halden Rook, Emberhold Watch. We drill here so the Gate stays quiet.',
      'A fresh face. Good. Halden Rook, of the Watch. Keep your weapon low in the plaza and we\'ll get on.',
    ],
    greet: ['{name}. Good to see you on your feet.', 'At ease. We were due a rest anyway.', 'Stand clear of the blades. Now, what do you need?', 'Evening, {name}. All quiet at the Gate.'],
    lvlUp: ['Level {level}. It shows. You plant your feet before you swing now.', 'Level {level}, and still learning. That\'s how the old ones got old.'],
    boss: ['{last} is down. The Watch felt the Gate go still. That was you. Well fought.', 'Report says {last} has fallen, and you\'re the one still standing. Good.'],
    longAway: ['Been a while, {name}. We had you marked as overdue.'],
    talk: [
      sayIf('Gnarlroot is wood and root, you can\'t parry that. When the ground lights up under you, step off it. Then cut.', nextIs('gnarlroot')),
      sayIf('Vharka\'s fire comes out in a wedge and follows you slowly. Don\'t back away. Run round to her side.', nextIs('vharka')),
      sayIf('Queen Isveld duels with a real blade. Put your steel on hers as the blow lands and she\'ll stagger. Then it\'s your turn.', nextIs('isveld')),
      sayIf('When Old Sallow raises his bell, a ring lights up all around him. Get outside it before he tolls, then come back in.', nextIs('oldsallow')),
      sayIf('Lord Caeric calls lightning onto circles on the ground. Never stand still in one. Keep walking and it misses.', nextIs('caeric')),
      sayIf('Whatever it is, {next} has to rest after every attack. Let the blow miss, then step in. That\'s the whole trick.', (c) => !c.allBeaten),
      sayIf('A greatsword wants two hands and room. One hand, and you\'re only dragging it about.', holds('greatsword')),
      sayIf('Good, a spear. Hold it with both hands and make them walk onto the point.', holds('spear')),
      sayIf('A dagger. Brave. You\'ll be close enough to smell them. Get in, cut, get out.', holds('dagger')),
      sayIf('An axe carries its weight in the head. Start the swing early and don\'t rush it.', holds('axe')),
      sayIf('A katana rewards a clean cut. One good swing beats three nervous ones.', holds('katana')),
      sayIf('A rapier has reach and hardly any weight. Be quicker than they are, every time.', holds('rapier')),
      sayIf('A plain sword. Nothing it does badly. I\'ve carried one half my life.', holds('sword')),
      sayIf('That {weapon} is well behind you by now, {name}. See Marro for a better one.', (c) => c.wtype && c.wlvl + 9 < c.level),
      sayIf('Level {level} is thin for {floor}. Nobody will laugh if you train a little longer.', (c) => !c.allBeaten && c.level < c.floorMin),
      sayIf('You\'re more than strong enough for {floor} now. Go and finish it.', (c) => !c.allBeaten && c.level >= c.floorMax),
      sayIf('Every boss down. The Watch hasn\'t written a duty roster this short in years. Thank you.', (c) => c.allBeaten),
      'Footwork first. A sword only goes where your feet already took it.',
      'If they carry a weapon, meet it with yours. Steel stops steel. It\'s why we drill the same block all day.',
      'Emberhold watches the Gate. Somebody has to, and Brandt snores.',
      'Swing with your whole arm. A fast, full cut bites deep. A tap only annoys them.',
      'Sefa served in the old garrison. She still inspects our straps. We still fail.',
    ],
    idle: ['Guard up. Again.', 'Heels down, Brandt.', 'Good. Slower. Now again.', 'Eyes on the shoulder, not the blade.', 'Breathe, Brandt.'],
    busy: ['Back to it. That arm won\'t train itself. Keep your guard up, {name}.', 'That\'s our rest over. Mind yourself out there.'],
    farewell: ['Keep your guard up.', 'Go well. The Watch has the Gate.', 'Dismissed. And good luck.'],
    again: ['Something else to report?', 'Go on. I\'m listening.'],
  },
  guardB: {   // red shield: sharp, teasing
    name: 'Ysa Brandt', title: 'Emberhold Watch', voice: { pitch: 200, rate: 9, formant: 1.06 }, patience: 6,
    greetFirst: [
      'Ha, an audience! Ysa Brandt, Emberhold Watch. The one who wins. Rook is the one who explains why he lost.',
      'New, are you? Ysa Brandt. If you can carry that {weapon}, you can carry our water too. No? Worth a try.',
    ],
    greet: ['{name}! Perfect. Rook was about to give a speech.', 'You again! Come to see how it\'s done?', 'Careful, I nearly hit you. I nearly hit Rook too. That one was on purpose.', 'Still got all your fingers, {name}? Good start.'],
    lvlUp: ['Level {level}! Come at me one day. Not today. My shoulder hurts.', 'Level {level} already? Slow down, you\'re making Rook look bad.'],
    boss: ['You put {last} in the ground? Rook owes me a week of night watches!', '{last}! Beaten! I want the whole story, and I want it with hand gestures.'],
    longAway: ['Look who isn\'t dead! We\'d split up your things already. Joking. Mostly.'],
    talk: [
      sayIf('Gnarlroot sends spikes out in one straight line. Hop sideways, not backwards. Backwards is where the spikes are going.', nextIs('gnarlroot')),
      sayIf('Vharka hates her own lava. It burns her too. If she wanders in, let her stand there and enjoy it. You stay out.', nextIs('vharka')),
      sayIf('Halfway through, Queen Isveld starts vanishing and turning up right beside you. When she\'s gone, spin round, blade up.', nextIs('isveld')),
      sayIf('Hurt Old Sallow enough and he calls his bog lurkers. Clear those first, or they\'ll have your ankles.', nextIs('oldsallow')),
      sayIf('Lord Caeric fights with a blade, so block it like any other. When he blinks away, he\'s right next to you. Turn fast!', nextIs('caeric')),
      sayIf('Wound {next} badly and the fight changes. Save some breath for the second half.', (c) => !c.allBeaten),
      sayIf('That greatsword! You swing it, I\'ll stand over there. No, further.', holds('greatsword')),
      sayIf('A spear! All that reach, and Rook would still find a way to trip on it.', holds('spear')),
      sayIf('A dagger? Either you\'re very fast or very cross. I like both.', holds('dagger')),
      sayIf('Axes are honest. Nobody ever asked what an axe is for.', holds('axe')),
      sayIf('Oh, a katana. Very sharp, very pretty. Marro must have cried when you paid.', holds('katana')),
      sayIf('Rapier, eh? In, out, home for supper. I approve.', holds('rapier')),
      sayIf('Sword, same as mine. Now swing it like you\'re angry at it.', holds('sword')),
      sayIf('Is that {weapon} from your first day? Sweet. Now go and buy a real one.', (c) => c.wtype && c.wlvl + 9 < c.level),
      sayIf('You\'ve beaten everything past that Gate. Want my job? The boots pinch and Rook hums.', (c) => c.allBeaten),
      sayIf('Thornwolves are quick, but they brace before they jump. See the crouch, swing at the crouch.', (c) => !c.did[1]),
      sayIf('Those bramblehogs charge. Step aside and give them a slap as they go past.', (c) => !c.did[1]),
      sayIf('Rime Sentinels block. If your cut bounces off the shield, go round it.', (c) => c.did[2] && !c.did[3]),
      sayIf('Stormspire harpies dodge a cut they can see coming. Wait till one commits to its own attack, then hit it.', (c) => c.did[4] && !c.did[5]),
      'These are training swords. Blunt as Rook\'s jokes.',
      'Wick runs past here nine times a day. I stuck my foot out once. He jumped it. Good kid.',
      'I win six bouts out of ten. Rook says four. Rook can\'t count when he\'s lying down.',
      'Settle a grudge? Barter Stone, proper duel, both agree. Anything else and I have to fill in a form.',
      'Night watch at the Gate is lovely. It hums, you hum, nobody gets eaten.',
    ],
    idle: ['Too slow, Rook!', 'Was that a swing or a yawn?', 'Best of seven!', 'Ow. That was my good knee.', 'You\'re humming again, Rook.'],
    busy: ['Right, Rook\'s getting cold. Can\'t have that. Off you go!', 'Back to beating my colleague. Wish him luck!'],
    farewell: ['Go on, hit something big!', 'Bye! Duck when it glows!', 'Off you go. Come back with a story.'],
    again: ['Miss me already?', 'Ask away. Rook needs the breather.'],
  },
  v1: {   // nervous
    name: 'Osric Penn', title: 'Clerk, easily startled', voice: { pitch: 175, rate: 11, formant: 1.04 }, patience: 5,
    greetFirst: ['Ah! Goodness. You walk very quietly for somebody with a {weapon}. Osric. Osric Penn. Please don\'t swing it.', 'Oh! Hello. You\'re not here about the Gate, are you? Is it leaking? It isn\'t leaking?'],
    greet: ['Oh, it\'s only you, {name}. Only you. Good. My heart...', 'You\'re back. In one piece. I counted. Sorry, I count things.', 'H-hello again! Nothing followed you out of the Gate, did it?', 'Ah, {name}. Would you stand there a moment? I feel safer already.'],
    lvlUp: ['Level {level}? That\'s... that\'s a lot of fighting. I had soup.', 'You\'re level {level} now. I wrote it down. I write everything down.'],
    boss: ['{last} is really gone? You\'re sure? You checked? Twice?', 'I heard about {last}. I slept a whole night. The first one since spring!'],
    longAway: ['You were gone so long! I\'d begun a very sad letter.'],
    talk: [
      'I keep the town ledger. Barrels, crates, lanterns. If a lantern goes missing I shall know. I shall faint, but I shall know.',
      'That Gate hums at night. In F sharp. I checked. Then I hid under the bed.',
      'I live on the west side. As far from the Rift Gate as the wall allows. I measured it.',
      sayIf('They say the wolves in Mossfall can smell worry. I\'d be a banquet.', (c) => !c.did[1]),
      sayIf('With Gnarlroot gone I went and looked at a tree today. From a window. But still!', (c) => c.did[1]),
      sayIf('Cindervale is on fire. All of it. All of the time. Why would anyone go in there? You\'re going in there, aren\'t you.', (c) => c.did[1] && !c.did[2]),
      sayIf('Rimeholt sounds dreadful. Snow, wolves, and a queen who throws ice. I get a chill just from the paperwork.', (c) => c.did[2] && !c.did[3]),
      sayIf('I had a dream about the Drowned Reach. Fog, and a bell under the water. I\'ve not had a bath since.', (c) => c.did[3] && !c.did[4]),
      sayIf('The Stormspire has lightning INSIDE it. That is the wrong place for lightning!', (c) => c.did[4] && !c.did[5]),
      sayIf('{next} is still out there. I\'ve stopped saying the name after dark. Forget I said it now.', (c) => !c.allBeaten),
      sayIf('All of them? Beaten? Then why am I still nervous? Oh dear. It was never the monsters, was it.', (c) => c.allBeaten),
      'Brannoc laughs so loudly that I drop my pen. I\'ve started tying it to my wrist.',
      'Marro sold me a sword once. I put it in a drawer. I locked the drawer.',
      'I like Tilla. She gives you tea before you know you need it.',
      'I once touched the Barter Stone by accident. Somebody asked if I wanted to duel. I moved house.',
      'The boy with the letters jumped right over my shadow this morning. I had to sit down.',
    ],
    idle: ['Eleven lanterns... or twelve? Oh dear.', 'What was that? Nothing. It was nothing.', 'Don\'t look at the Gate. Don\'t look at the Gate.', 'Was that crate always there?', 'Six barrels. Six. Still six. Good.'],
    busy: ['I really must go. I\'ve been standing still for ages. That\'s how things catch you.', 'I should check the lanterns. Again. Goodbye!'],
    farewell: ['Do be careful. Please. For me.', 'Goodbye! Mind the... well. Everything.', 'If you hear screaming, it\'s probably me. I\'m fine.'],
    again: ['Yes? Is something wrong? Something\'s wrong.', 'Oh! Still you. Good.'],
  },
  v2: {   // nosy
    name: 'Dorsa Quill', title: 'Knows everybody\'s business', voice: { pitch: 230, rate: 11, formant: 1.08 }, patience: 6,
    greetFirst: ['A stranger! Finally! Dorsa Quill. Name? Business? Favourite supper? Take your time. Quickly.', 'You\'re the new one. I heard before you arrived. I hear everything before it arrives.'],
    greet: ['{name}! Stand closer. No, closer. Who were you just talking to?', 'There you are. I\'ve had three people tell me three things about you.', 'Level {level}, a {weapon}, and dust on your boots. Don\'t tell me. Let me guess where you\'ve been.', 'Quick, {name}, before the others hear. What\'s new?'],
    lvlUp: ['Level {level}! I had you down for next week. I\'ll have to change my notes.', 'So it\'s true, level {level}. Osric wrote it down and I read it over his shoulder.'],
    boss: ['{last}! Tell me everything! Was there shouting? Who shouted first?', 'I knew about {last} before you were back through the Gate. Don\'t ask how. Fine, Wick told me.'],
    longAway: ['Where WERE you? I had to make something up. You\'re married now. Congratulations.'],
    talk: [
      'Marro and Tilla have argued about the price of a dagger since spring. Neither of them is selling the dagger.',
      'Brannoc sings when he thinks nobody\'s near. Ballads. Sad ones. You didn\'t hear it from me.',
      'Sefa was in the old garrison. Ask her about the scar. Then tell me what she says.',
      'Those two guards? They pretend to hate each other. They share a lunch. I\'ve seen the lunch.',
      'If you want gossip, stand by the Barter Stone. People tell a rock things they\'d never tell a neighbour.',
      sayIf('They say Gnarlroot guarded this valley once, before something hollowed him out. Find out what, would you?', (c) => !c.did[1]),
      sayIf('Vharka sits on a nest of glowing glass, so I\'m told. Bring me a bit? A small bit?', (c) => c.did[1] && !c.did[2]),
      sayIf('Queen Isveld has a throne up in Rimeholt and nobody to talk to. Imagine. Nobody! I\'d go mad.', (c) => c.did[2] && !c.did[3]),
      sayIf('There\'s a whole village under the Drowned Reach. My aunt\'s neighbour\'s cousin heard its bell.', (c) => c.did[3] && !c.did[4]),
      sayIf('A lord living alone in the Stormspire, in armour, in the rain? There\'s a woman in that story, or a debt.', (c) => c.did[4] && !c.did[5]),
      sayIf('{beaten} bosses beaten! I keep a tally on my kitchen door. You\'re ruining the paint.', (c) => c.beaten >= 2),
      sayIf('With every floor beaten, what will people talk about? You, I suppose. Do something strange, please.', (c) => c.allBeaten),
      sayIf('So that\'s {wname}! I\'ve heard of it. I\'ve heard how you got it, too. I want YOUR version.', (c) => c.wtype && c.wlvl >= 10),
      'Osric counts lanterns at night. I count Osric.',
      'Old Hobb complains about the noise, then sits by the forge all afternoon. Explain that.',
      'Merrin gives away more bread than she sells. I\'ve done the sums. She has a secret. Or a big heart. I\'m checking.',
    ],
    idle: ['Well! Would you look at that.', 'Mm-hm. I saw that.', 'Interesting. VERY interesting.', 'And where is HE off to?', 'I\'m not listening. Do go on.'],
    busy: ['Hold that thought, somebody just closed a door quietly. I have to see who.', 'I must dash. There\'s whispering by the stalls and I\'m not in it.'],
    farewell: ['Go on then. I\'ll hear about it anyway.', 'Bye, dear. I\'ll tell everyone you said hello.', 'Come back with news! Any news!'],
    again: ['Ah! You remembered something. Out with it.', 'I knew you\'d be back. Go on.'],
  },
  v3: {   // grumpy
    name: 'Old Hobb', title: 'Retired. Leave him be', voice: { pitch: 112, rate: 7, formant: 0.88 }, patience: 4,
    greetFirst: ['What? Another one? Fine. Hobb. That\'s my name, not an invitation.', 'Hmph. New boots. They squeak. Everything squeaks these days.'],
    greet: ['You again. Marvellous.', 'Hmph. {name}. You\'re standing in my light.', 'What is it now?', 'If you\'re selling, no. If you\'re asking, also no. Go on then.'],
    lvlUp: ['Level {level}. In my day we didn\'t have levels. We had bruises.', 'Level {level}, eh? Don\'t let it go to your head. There\'s room in there.'],
    boss: ['So {last}\'s dead. Good. The racket kept me up.', 'You beat {last}? Hmph. Not bad. Tell nobody I said that.'],
    longAway: ['You were gone. It was quiet. I didn\'t hate it. I didn\'t like it either.'],
    talk: [
      'My knee says rain. The sky says no. I trust the knee.',
      'That boy runs. All day. Round and round. Where\'s he going? HERE. He\'s going HERE.',
      'Cobbles were better when I laid them. Yes, I laid them. No, you may not compliment me.',
      'Two grown guards hitting each other with sticks, and they call it work. I raised goats. THAT was work.',
      'Marro polishes a sword that\'s never cut bread. Sefa\'s stuff works. Buy from Sefa.',
      'Brannoc\'s hammer wakes me at dawn. If it ever stopped, I\'d worry. Don\'t repeat that.',
      'I traded a goat at the Barter Stone once. Got a better goat. Best day of my life.',
      sayIf('Mossfall used to be a nice walk. Then the trees started walking back.', (c) => !c.did[1]),
      sayIf('Gnarlroot\'s gone, so now they\'ll want picnics in Mossfall. Picnics. Hmph.', (c) => c.did[1]),
      sayIf('Cindervale. Hot. Loud. Full of ash. Like Brannoc\'s kitchen.', (c) => c.did[1] && !c.did[2]),
      sayIf('Rimeholt cold gets in your teeth. Keep your mouth shut up there. Good advice down here, too.', (c) => c.did[2] && !c.did[3]),
      sayIf('Drowned Reach. Wet boots, wet socks, wet everything. I\'d fight the boss just for a dry chair.', (c) => c.did[3] && !c.did[4]),
      sayIf('Stormspire. Who builds a tower where the lightning lives? A fool, that\'s who. A tall fool.', (c) => c.did[4] && !c.did[5]),
      sayIf('Still going after {next}? Hmph. Eat first. Nobody wins on an empty stomach.', (c) => !c.allBeaten),
      sayIf('So you\'ve cleaned out every floor. Good. Now do my gutters.', (c) => c.allBeaten),
      sayIf('Put that {weapon} down before you have somebody\'s eye out. Mine, for instance.', (c) => c.wtype),
      'People keep asking what the Gate is for. It\'s for leaving. More of them should try it.',
    ],
    idle: ['Hmph.', 'Too many feet on this plaza.', 'Warm for the season. Don\'t like it.', 'Running. Always running.', 'In my day this was all mud. Better mud.'],
    busy: ['That\'s enough talking for a week. Move.', 'My knee\'s going stiff. We\'re done here.'],
    farewell: ['Finally.', 'Go on. Shut the Gate behind you.', 'Hmph. Don\'t die. It\'s untidy.'],
    again: ['Now what?', 'I had just got comfortable.'],
  },
  v4: {   // cheerful
    name: 'Merrin Oat', title: 'Bakes for the whole plaza', voice: { pitch: 265, rate: 10, formant: 1.14 }, patience: 6,
    greetFirst: ['Hello, hello! I\'m Merrin! You look hungry. Everybody new looks hungry. Welcome to Emberhold!', 'A new neighbour! Lovely! I\'m Merrin, I bake. If it smells wonderful, that\'s me.'],
    greet: ['{name}! You\'ve made my evening!', 'Hello, sunshine! Look at that sky! Who could be sad under that sky?', 'There\'s my favourite monster fighter! Don\'t tell the other ones.', 'Oh good, it\'s you! I was just humming, and now I\'ve someone to hum at!'],
    lvlUp: ['Level {level}! That calls for a cake! Most things call for a cake.', 'Look at you, level {level}! I\'m so proud, and I barely know you!'],
    boss: ['You beat {last}! I baked a loaf shaped like it, and then we ate its head first!', '{last} is gone! People were dancing by the Barter Stone! Hobb tapped a foot! I saw it!'],
    longAway: ['You\'re back! You\'re BACK! I kept your bun. It\'s a brick now. It\'s the thought!'],
    talk: [
      'Fresh bread, warm lanterns, good friends. What more does a town need? Butter. It needs butter.',
      'I send Wick round with honey cakes. Half of them arrive! He\'s improving!',
      'Hobb says he hates my buns. He\'s had nine today. I love that man.',
      'Go and stand at the balcony on the cliff side, over the valley. Take a breath. It\'s free!',
      'Brannoc bakes potatoes in the forge. They taste of iron. I say delicious every time.',
      'Even the Barter Stone looks happy at sunset. It\'s the glowing runes. Very cosy, for a rock.',
      'Sefa smiled last week. Only the once, and she denies it. But I know a smile when I see one!',
      'Osric is afraid of bread knives, so I slice his for him. That\'s just being neighbours.',
      sayIf('Mossfall has the best mushrooms! And mosslings. Bonk the mosslings. Leave me the mushrooms!', (c) => c.beaten <= 1),
      sayIf('Cindervale\'s so hot you could bake on the ground! I\'d only have to dodge the imps.', (c) => c.did[1] && !c.did[2]),
      sayIf('Wrap up warm for Rimeholt! Scarf, gloves, and a pie inside your armour. Trust me.', (c) => c.did[2] && !c.did[3]),
      sayIf('The Drowned Reach is all fog and frogs! I do like frogs. Say hello to one for me!', (c) => c.did[3] && !c.did[4]),
      sayIf('Stormspire! All that thunder! Clap back at it, that\'s what I do. It works on thunder and on Marro.', (c) => c.did[4] && !c.did[5]),
      sayIf('You\'ll do wonderfully against {next}. I\'ve already picked out the icing!', (c) => !c.allBeaten),
      sayIf('Every boss beaten! We should name a bun after you. The {name}. Crusty outside, brave inside!', (c) => c.allBeaten),
    ],
    idle: ['La la la... mmm, cinnamon...', 'Evening, everyone! Lovely evening!', 'Who wants the last bun? Anybody?', 'Good evening, Mister Lantern!', 'Ooh, that smells like Tilla\'s soup!'],
    busy: ['Oh! My oven! I can smell it from here! Bye, dear!', 'I\'d chat all night, but the dough won\'t punch itself!'],
    farewell: ['Bye-bye! Eat something!', 'Take care, dear! Come back hungry!', 'Off you go, hero! Mind the step!'],
    again: ['More? Oh, good! I love more!', 'Yes, dear? Bun?'],
  },
});
/** [polish] short exchanges between two people, heard when you pass by (never more than two bubbles at once). guards: [Rook, Brandt] or [Brandt, Rook] (who = who starts) */
export const NPC_BANTER = {
  guards: [
    { who: 'guardA', a: 'You dropped your shoulder again.', b: 'I dropped it on purpose. It\'s called bait.' },
    { who: 'guardB', a: 'That\'s three to me, Rook.', b: 'Two. The first one was before we said go.' },
    { who: 'guardA', a: 'Footwork, Brandt. Footwork.', b: 'My feet are working. It\'s your face that\'s open.' },
    { who: 'guardB', a: 'Do you ever blink when you fight?', b: 'Do you ever stop talking when you fight?' },
    { who: 'guardA', a: 'If something comes through that Gate...', b: '...I hit it, you write the report. I know, I know.' },
    { who: 'guardB', a: 'Loser polishes the shields.', b: 'I polished them yesterday. Oh. I see.' },
    { who: 'guardA', a: 'Quiet night at the Gate.', b: 'Don\'t SAY that! Every time you say that!' },
    { who: 'guardB', a: 'Think {name} could take you?', b: 'With my shield? No. Without it... let\'s not find out.', when: (c) => c.level >= 5 },
    { who: 'guardA', a: '{last} is gone. Did you hear?', b: 'Hear? I\'ve been re-enacting it all morning.', when: (c) => c.beaten >= 1 },
    { who: 'guardB', a: 'They\'re going after {next} next.', b: 'Then drill harder. We\'re what stands here if it goes wrong.', when: (c) => !c.allBeaten },
  ],
  town: [
    { a: 'Lovely light this evening.', b: 'It\'s the same light as yesterday. Still, yes. Lovely.' },
    { a: 'Did you hear the Gate last night?', b: 'I heard it hum. I hummed back.' },
    { a: 'Marro has put his prices up again.', b: 'He says it\'s the sword\'s idea.' },
    { a: 'Was that Brannoc shouting?', b: 'That was Brannoc whispering.' },
    { a: 'The boy nearly knocked me flat!', b: 'He said sorry. From the other side of the plaza.' },
    { a: 'Who won today, Rook or Brandt?', b: 'Depends which one you ask.' },
    { a: 'Tilla mended my coat for nothing.', b: 'She mended mine, and I hadn\'t even asked.' },
    { a: 'Somebody finally beat {last}!', b: 'About time. I can open my shutters again.', when: (c) => c.beaten >= 1 },
    { a: 'They say {next} is stirring.', b: 'They always say that. Walk a bit faster, though.', when: (c) => !c.allBeaten },
    { a: 'Every floor beaten! Imagine!', b: 'I am imagining. I\'m imagining the feast.', when: (c) => c.allBeaten },
  ],
};
