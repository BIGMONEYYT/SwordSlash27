// SwordSlash 27 RPG — local player (Helper 2): locomotion, arm-swing sprint, HP, damage/death/respawn, XP/levels, equip rules, armored hands.
let game, THREE, D;
const P = {
  hp: 100, maxHp: 100, alive: true, area: null, party: null, inDuel: null, invuln: 0,
  sprinting: false, sprint: 0, moving: false, speed: 0, teleported: false, lastHitT: -99, swingEnergy: 0,
  vel: null, headPos: null, yaw: 0, hopY: 0,
};
const WALK = 2.4, SPRINT = 5.2, RADIUS = 0.28;
let _v, _v2, _v3, _q, hurtMesh, hands = null, handsArmor = null, respawnT = 0, deathDuel = null, recalcT = 0, snapLatch = false;
let dashT = 0, dashDur = 0, dashVel, hopT = 0, hopDur = 0, hopH = 0, groundY = 0;

export function init(g) {
  game = g; THREE = g.THREE; D = g.data;
  _v = new THREE.Vector3(); _v2 = new THREE.Vector3(); _v3 = new THREE.Vector3(); _q = new THREE.Quaternion(); dashVel = new THREE.Vector3();
  P.vel = new THREE.Vector3(); P.headPos = new THREE.Vector3();
  Object.assign(P, { teleport, damage, heal, addXp, addMoney, equip, canEquip, unequipCheck, equippedItem, equippedDef, recalc, dash, hop, level, update, kill: () => damage(1e9, 'debug') });
  game.player = P;

  // red hurt flash around the head
  hurtMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), new THREE.MeshBasicMaterial({ color: 0xaa0000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
  hurtMesh.renderOrder = 9999; hurtMesh.frustumCulled = false; hurtMesh.visible = false; game.camera.add(hurtMesh);

  // XP from kills is applied here; money + loot from kills are applied by economy.js (it listens to enemyKilled too).
  game.on('enemyKilled', (e) => { if (e && !e.netSkip && e.noReward !== true) { addXp(e.xp || 0); if (!game.economy?.addMoney) addMoney(e.money || 0); } });
  for (const ev of ['itemsChanged', 'equip', 'levelUp', 'areaChanged']) game.on(ev, () => recalc());
  game.on('areaChanged', (e) => { P.area = e.area; });
  // PvP damage arriving from net.js (only counts during an accepted duel with that peer)
  const pvp = (e) => { if (e && P.inDuel && (e.from === P.inDuel || e.peerId === P.inDuel)) damage(e.damage || e.amount || 0, 'pvp:' + P.inDuel); };
  game.on('net:hit', pvp); game.on('pvpDamage', pvp);
  recalc(); P.hp = P.maxHp;
  return P;
}

function level() { return game.state?.level || 1; }
function equippedItem(slot) { const st = game.state; const uid = st?.equipped?.[slot]; return uid ? st.inventory?.find((i) => i.uid === uid) || null : null; }
function equippedDef(slot) { const it = equippedItem(slot); return it ? D?.ITEMS?.[it.id] || null : null; }
function canEquip(def) { return !!def && (def.level || 1) <= level(); }

function recalc() {
  if (!D) return;
  const armorIt = equippedItem('armor'), armorDef = armorIt && D.ITEMS[armorIt.id];
  const armorHp = armorDef && canEquip(armorDef) ? armorDef.hp * D.upgradeMult(armorIt.upg) : 0;
  const old = P.maxHp;
  P.maxHp = Math.round(D.baseMaxHp(level()) + armorHp);
  if (P.maxHp > old && P.alive) P.hp += P.maxHp - old;
  P.hp = Math.min(P.hp, P.maxHp);
  refreshHands(armorDef?.id || null);
}

function equip(uid) {
  const st = game.state; const it = st?.inventory?.find((i) => i.uid === uid);
  const def = it && D.ITEMS[it.id];
  if (!def) return false;
  if (!canEquip(def)) { game.emit('toast', { text: `${def.name} requires level ${def.level} (you are ${level()}).` }); game.audio?.play?.('error'); return false; }
  if (game.economy?.equip) { const r = game.economy.equip(uid); return !!(r && r.ok); }
  const slot = def.kind === 'weapon' ? 'weapon' : 'armor';
  st.equipped = st.equipped || {}; st.equipped[slot] = uid;
  game.emit('equip', { slot, item: it });
  game.emit('itemsChanged', {});
  game.economy?.save?.();
  return true;
}
// safety: if something equipped an item above the player's level, swap to the best allowed one
function unequipCheck() {
  const st = game.state; if (!st?.inventory || !D) return;
  for (const slot of ['weapon', 'armor']) {
    const def = equippedDef(slot);
    if (def && !canEquip(def)) {
      let best = null;
      for (const it of st.inventory) { const d = D.ITEMS[it.id]; if (d && (d.kind === 'weapon') === (slot === 'weapon') && canEquip(d) && (!best || d.level > D.ITEMS[best.id].level)) best = it; }
      st.equipped[slot] = best ? best.uid : null;
      game.emit('toast', { text: `${def.name} requires level ${def.level}.` });
      game.emit('equip', { slot, item: best }); game.emit('itemsChanged', {});
    }
  }
}

function addXp(amount) {
  const st = game.state; if (!st || !(amount > 0)) return;
  if (st.level >= D.MAX_LEVEL) { st.xp = 0; return; }
  st.xp += Math.round(amount);
  game.emit('xp', { amount: Math.round(amount) });
  let leveled = false;
  while (st.level < D.MAX_LEVEL && st.xp >= D.xpToNext(st.level)) {
    st.xp -= D.xpToNext(st.level); st.level++; leveled = true;
    game.emit('levelUp', { level: st.level });
    game.emit('toast', { text: `Level up! You are now level ${st.level}.` });
  }
  if (st.level >= D.MAX_LEVEL) st.xp = 0;
  if (leveled) { recalc(); P.hp = P.maxHp; }
  game.economy?.save?.();
}
function addMoney(amount) {
  const st = game.state; if (!st || !amount) return;
  if (game.economy?.addMoney) { game.economy.addMoney(amount); return; }
  st.money = Math.max(0, (st.money || 0) + Math.round(amount));
  game.emit('money', { amount: Math.round(amount) });
}

function heal(n) { if (P.alive) P.hp = Math.min(P.maxHp, P.hp + n); }
function damage(amount, source = 'enemy') {
  if (!P.alive || P.invuln > 0 || !(amount > 0)) return 0;
  if (game.loading) return 0;
  const def = game.skills?.defMult?.() ?? 1;
  const dmg = Math.max(1, Math.round(amount * def));
  P.hp -= dmg; P.lastHitT = game.time;
  hurtMesh.material.opacity = Math.min(0.55, 0.25 + dmg / P.maxHp);
  game.input.haptic('left', 0.7, 90); game.input.haptic('right', 0.7, 90);
  game.audio?.play?.('hurt', { pos: P.headPos });
  game.emit('playerHit', { damage: dmg, source });
  if (P.hp <= 0) die(source);
  return dmg;
}
function die(source) {
  P.hp = 0; P.alive = false; respawnT = 3.2;
  deathDuel = P.inDuel && String(source).startsWith('pvp') ? P.inDuel : null;
  game.emit('playerDied', { source, duel: deathDuel });
  game.fadeTo?.(0.85, 1.2, 0x2a0000);
}
function respawn() {
  P.alive = true; recalc(); P.hp = P.maxHp; P.invuln = 2;
  if (deathDuel) { P.inDuel = null; deathDuel = null; game.fadeTo?.(0, 0.6); }
  else if (game.net?.pvpDeath) { const sp = game.net.pvpRespawnSpot(true); if (sp) teleport(sp.pos, sp.yaw || 0); game.fadeTo?.(0, 0.6); }   // [u3] PvP death: nearest safe spot, same area
  else if (game.area !== 'hub' && game.loadArea) game.loadArea('hub', { force: true }).then(() => {}, () => {});
  else { const sp = game.world?.spawn?.('hub'); if (sp) teleport(sp.pos, sp.yaw || 0); game.fadeTo?.(0, 0.6); }
  game.emit('playerRespawn', {});
}

/* ---------------- movement helpers ---------------- */
function headWorld(out) { const c = game.camera; game.rig.updateMatrixWorld(true); return out.setFromMatrixPosition(c.matrixWorld); }
function teleport(pos, yaw = 0) {
  const rig = game.rig;
  rig.rotation.set(0, yaw, 0);
  rig.position.set(pos.x, 0, pos.z);
  headWorld(_v);
  rig.position.x += pos.x - _v.x; rig.position.z += pos.z - _v.z;
  groundY = game.world?.heightAt?.(pos.x, pos.z) ?? pos.y ?? 0;
  rig.position.y = groundY;
  rig.updateMatrixWorld(true);
  P.teleported = true; dashT = 0; hopT = 0; P.hopY = 0;
}
function dash(dir, dist, dur = 0.18) {   // quick move (skills); dir = world V3 (y ignored)
  _v.set(dir.x, 0, dir.z); if (_v.lengthSq() < 1e-6) return;
  _v.normalize(); dashVel.copy(_v).multiplyScalar(dist / dur); dashT = dur; dashDur = dur; P.invuln = Math.max(P.invuln, dur + 0.1);
}
function hop(height = 1.2, dur = 0.6) { hopT = dur; hopDur = dur; hopH = height; }
function moveHead(dx, dz) {
  const rig = game.rig; headWorld(_v);
  _v2.set(_v.x + dx, _v.y, _v.z + dz);
  if (game.world?.collide) game.world.collide(_v2, RADIUS);
  rig.position.x += _v2.x - _v.x; rig.position.z += _v2.z - _v.z;
}
function turn(angle) {
  const rig = game.rig; headWorld(_v);
  rig.rotation.y += angle; rig.updateMatrixWorld(true);
  headWorld(_v2); rig.position.x += _v.x - _v2.x; rig.position.z += _v.z - _v2.z;
  P.teleported = true;
}

/* ---------------- armored hands ---------------- */
function fallbackHands() {
  const mat = new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.8, metalness: 0.1 });
  const mk = (s) => {
    const g = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.035, 0.1), mat); palm.position.set(0, -0.01, 0.03); g.add(palm);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.05, 0.07, 10), mat); cuff.rotation.x = Math.PI / 2; cuff.position.set(0, 0, 0.1); g.add(cuff);
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.05), mat); thumb.position.set(0.045 * s, 0, 0.0); thumb.rotation.y = -0.5 * s; g.add(thumb);
    return g;
  };
  return { left: mk(1), right: mk(-1), dispose() {} };
}
function refreshHands(armorId) {
  if (hands && handsArmor === armorId) return;
  if (hands) { hands.left?.parent?.remove(hands.left); hands.right?.parent?.remove(hands.right); hands.dispose?.(); }
  handsArmor = armorId;
  try { hands = game.models?.buildArmorHands ? game.models.buildArmorHands(armorId) : null; } catch (e) { console.warn('[player] buildArmorHands', e); hands = null; }
  if (!hands || !hands.left) hands = fallbackHands();
}
function attachHands() {
  if (!hands) return;
  if (game.body?.active) { if (hands.left) hands.left.visible = false; if (hands.right) hands.right.visible = false; return; }   // [u3] body.js draws real hands + arms
  for (const h of ['left', 'right']) { const grip = game.input[h].grip, m = hands[h]; if (grip && m && m.parent !== grip) grip.add(m); }
}

/* ---------------- update ---------------- */
function update(dt) {
  const inp = game.input, st = game.state;
  P.invuln = Math.max(0, P.invuln - dt);
  recalcT -= dt; if (recalcT <= 0) { recalcT = 1; unequipCheck(); recalc(); }
  attachHands();

  // hurt flash fade
  const hm = hurtMesh.material; if (hm.opacity > 0) { hm.opacity = Math.max(0, hm.opacity - dt * 1.2); } hurtMesh.visible = hm.opacity > 0.01;

  if (!P.alive) {
    respawnT -= dt; if (respawnT <= 0) respawn();
    headWorld(P.headPos); return;
  }
  // regen: slow out of combat, fast in the hub
  const calm = game.time - P.lastHitT;
  if (P.hp < P.maxHp && (game.area === 'hub' || calm > 8)) P.hp = Math.min(P.maxHp, P.hp + P.maxHp * (game.area === 'hub' ? 0.25 : 0.025) * dt);

  const uiBusy = !!(game.ui?.isOpen?.() || game.ui?.menuOpen);
  // --- turning (right stick x)
  const sx = inp.right.stick.x;
  if ((st?.settings?.turn || 'snap') === 'smooth') { if (sx) turn(-sx * 2.4 * dt); }
  else {
    if (!snapLatch && Math.abs(sx) > 0.7) { turn(-Math.sign(sx) * THREE.MathUtils.degToRad(st?.settings?.snapDeg || 30)); snapLatch = true; }
    else if (Math.abs(sx) < 0.35) snapLatch = false;
  }
  // --- arm-swing energy (both hands moving up/down relative to the body)
  const lv = Math.abs(inp.left.rvel.y) + 0.35 * Math.hypot(inp.left.rvel.x, inp.left.rvel.z);
  const rv = Math.abs(inp.right.rvel.y) + 0.35 * Math.hypot(inp.right.rvel.x, inp.right.rvel.z);
  const both = inp.left.connected && inp.right.connected ? Math.min(lv, rv) : 0;
  P.swingEnergy += (Math.min(3, both) - P.swingEnergy) * (1 - Math.exp(-dt / 0.3));
  // --- move (left stick, head-relative)
  const mx = uiBusy ? 0 : inp.left.stick.x, my = uiBusy ? 0 : inp.left.stick.y;
  const mag = Math.min(1, Math.hypot(mx, my));
  P.moving = mag > 0.05;
  const wantSprint = P.moving && mag > 0.3 && P.swingEnergy > 0.75;
  P.sprint += ((wantSprint ? 1 : 0) - P.sprint) * (1 - Math.exp(-dt * (wantSprint ? 5 : 3)));
  P.sprinting = P.sprint > 0.5;
  const spdMult = game.skills?.speedMult?.() ?? 1;
  P.speed = (WALK + (SPRINT - WALK) * P.sprint) * spdMult * mag;
  _v3.set(0, 0, -1).applyQuaternion(inp.head.quat); _v3.y = 0;
  if (_v3.lengthSq() < 1e-4) _v3.set(0, 0, -1).applyQuaternion(game.rig.quaternion);
  _v3.normalize();
  const fx = _v3.x, fz = _v3.z;           // forward
  const rx = -fz, rz = fx;                // right
  let dx = 0, dz = 0;
  if (P.moving) { const k = P.speed * dt / (mag || 1); dx = (fx * -my + rx * mx) * k; dz = (fz * -my + rz * mx) * k; }
  if (dashT > 0) { const s = Math.min(dt, dashT); dx += dashVel.x * s; dz += dashVel.z * s; dashT -= dt; }
  if (dx || dz) moveHead(dx, dz);
  P.vel.set(dx / (dt || 1), 0, dz / (dt || 1));
  if (P.sprinting && P.moving) { const ph = (game.time * 2.2) % 1; if (ph < dt * 2.2) { inp.haptic('left', 0.08, 15); inp.haptic('right', 0.08, 15); } }

  // --- ground following + hop
  headWorld(P.headPos);
  const gh = game.world?.heightAt?.(P.headPos.x, P.headPos.z) ?? 0;
  groundY += (gh - groundY) * (1 - Math.exp(-dt * 12));
  if (Math.abs(gh - groundY) > 1.5) groundY = gh;
  if (hopT > 0) { hopT -= dt; const t = 1 - Math.max(0, hopT) / hopDur; P.hopY = 4 * hopH * t * (1 - t); if (hopT <= 0) { P.hopY = 0; game.emit('playerLanded', {}); } }
  game.rig.position.y = groundY + P.hopY;
  game.rig.updateMatrixWorld(true);
  headWorld(P.headPos);
  _v.set(0, 0, -1).applyQuaternion(inp.head.quat); P.yaw = Math.atan2(-_v.x, -_v.z);
}
