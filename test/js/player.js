// SwordSlash 27 RPG — local player (Helper 2): locomotion, arm-swing sprint, HP, damage/death/respawn, XP/levels, equip rules, armored hands.
let game, THREE, D;
const P = {
  hp: 100, maxHp: 100, alive: true, area: null, party: null, inDuel: null, invuln: 0,
  sprinting: false, sprint: 0, moving: false, speed: 0, teleported: false, lastHitT: -99, swingEnergy: 0,
  vel: null, headPos: null, yaw: 0, hopY: 0,
  footY: 0, air: 0, vertVel: 0,   // [u6] footY = level the feet are on (smoothed), air = lift above it while vaulting
  loco: { mode: 'walk', t: 0, dur: 0, rise: 0, peak: 0, dirX: 0, dirZ: -1, dist: 0, landDist: 0, lead: 1, stepT: 0 },   // [u6] for body.js legs
};
const WALK = 2.4, SPRINT = 5.2, RADIUS = 0.28;
let _v, _v2, _v3, _q, hurtMesh, hands = null, handsArmor = null, respawnT = 0, deathDuel = null, recalcT = 0, snapLatch = false;
let dashT = 0, dashDur = 0, dashVel, hopT = 0, hopDur = 0, hopH = 0, groundY = 0;
// [u6] stepping / vaulting: groundY follows walkable ground (stairs, pads, door steps, rocks, logs) with a critically damped
// spring (no snapping), lifted early when a step is just ahead; obstacles 0.36-0.92 m (thin ones up to 1.12 m) are vaulted
// automatically along a smooth arc; anything higher blocks like a wall.
let gVel = 0, vT = 0, vDur = 0, vY0 = 0, vY1 = 0, vA = 0, vDist = 0, vDirX = 0, vDirZ = 0, vCool = 0, stepCue = 0;
const STEP_W_UP = 15, STEP_W_DN = 11, KEEP = 0.26;
const gAt = (x, z) => (game.world?.groundAt ? game.world.groundAt(x, z) : (game.world?.heightAt?.(x, z) ?? 0));

export function init(g) {
  game = g; THREE = g.THREE; D = g.data;
  _v = new THREE.Vector3(); _v2 = new THREE.Vector3(); _v3 = new THREE.Vector3(); _q = new THREE.Quaternion(); dashVel = new THREE.Vector3();
  P.vel = new THREE.Vector3(); P.headPos = new THREE.Vector3();
  Object.assign(P, { teleport, damage, heal, addXp, addMoney, equip, canEquip, unequipCheck, equippedItem, equippedDef, recalc, dash, hop, level, update, setLoan, loan: null, noRegen: false, noDamage: false, kill: () => damage(1e9, 'debug') });
  game.player = P;

  // red hurt flash around the head
  hurtMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), new THREE.MeshBasicMaterial({ color: 0xaa0000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
  hurtMesh.renderOrder = 9999; hurtMesh.frustumCulled = false; hurtMesh.visible = false; game.camera.add(hurtMesh);

  // XP from kills is applied here; money + loot from kills are applied by economy.js (it listens to enemyKilled too).
  game.on('enemyKilled', (e) => { if (e && !e.netSkip && e.noReward !== true) { addXp(e.xp || 0); if (!game.economy?.addMoney) addMoney(e.money || 0); } });
  for (const ev of ['itemsChanged', 'equip', 'levelUp', 'areaChanged']) game.on(ev, () => recalc());
  game.on('areaChanged', (e) => { P.area = e.area; });
  // [play] loaned gear and special rules end with the activity they belong to (a loan is never part of the save)
  game.on('activityEnd', () => { P.noRegen = P.noDamage = false; setLoan(null); });
  game.on('areaChanged', () => { if (P.loan && !game.activities?.active) setLoan(null); });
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
  P.maxHp = P.loan?.maxHp || Math.round(D.baseMaxHp(level()) + armorHp);   // [play] loan
  if (P.maxHp > old && P.alive) P.hp += P.maxHp - old;
  P.hp = Math.min(P.hp, P.maxHp);
  refreshHands(armorDef?.id || null);
}

/** [play] fight with borrowed gear: { weapon: { id, upg, dmg?, scale? }, maxHp?, noSkills? } or null. dmg = damage of a full swing whatever the level.
 *  Lives only in memory: game.state (inventory, equipped) is never touched. */
function setLoan(l) {
  if (!l && !P.loan) return; const had = P.maxHp;
  P.loan = l || null; recalc(); if (P.alive && P.maxHp !== had) P.hp = P.maxHp;
  game.combat?.rebuild?.(); game.net?.refreshMe?.(); game.emit('loan', { loan: P.loan });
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
  if (P.noDamage) { if (game.time - P.lastHitT > 0.3) { P.lastHitT = game.time; game.input.haptic('left', 0.35, 50); game.input.haptic('right', 0.35, 50); } return 0; }   // [play] training yard: you feel it, it costs nothing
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
  P.hp = 0; P.alive = false; respawnT = game.activities?.active?.def.deathSecs || 3.2;   // [play] deathSecs
  deathDuel = P.inDuel && String(source).startsWith('pvp') ? P.inDuel : null;
  game.emit('playerDied', { source, duel: deathDuel });
  game.fadeTo?.(0.85, 1.2, 0x2a0000);
}
function respawn() {
  P.alive = true; recalc(); P.hp = P.maxHp; P.invuln = 2;
  // [play] an activity may bring you back in its own arena: def.respawn(source) -> { pos, yaw } (nothing = back to town as usual)
  const act = game.activities?.active; let as = null; if (act?.def.respawn && !deathDuel) try { as = act.def.respawn(); } catch (e) { console.warn('[player] respawn', e); }
  if (as) { teleport(as.pos, as.yaw || 0); game.fadeTo?.(0, 0.4); game.emit('playerRespawn', { activity: true }); return; }
  if (deathDuel) { P.inDuel = null; deathDuel = null; game.fadeTo?.(0, 0.6); }
  else if (game.net?.pvpDeath) { const sp = game.net.pvpRespawnSpot(true); if (sp) teleport(sp.pos, sp.yaw || 0); game.fadeTo?.(0, 0.6); }   // [u3] PvP death: nearest safe spot, same area
  else if (game.area !== 'hub' && game.loadArea) game.loadArea('hub', { force: true }).then(() => {}, () => {});
  else { const sp = game.world?.spawn?.('hub'); if (sp) teleport(sp.pos, sp.yaw || 0); game.fadeTo?.(0, 0.6); }
  game.emit('playerRespawn', {});
}

/* ---------------- movement helpers ---------------- */
const smooth01 = (x) => { const t = x < 0 ? 0 : x > 1 ? 1 : x; return t * t * (3 - 2 * t); };   // [u6]
function headWorld(out) { const c = game.camera; game.rig.updateMatrixWorld(true); return out.setFromMatrixPosition(c.matrixWorld); }
function teleport(pos, yaw = 0) {
  const rig = game.rig;
  rig.rotation.set(0, yaw, 0);
  rig.position.set(pos.x, 0, pos.z);
  headWorld(_v);
  rig.position.x += pos.x - _v.x; rig.position.z += pos.z - _v.z;
  groundY = game.world?.groundAt?.(pos.x, pos.z) ?? game.world?.heightAt?.(pos.x, pos.z) ?? pos.y ?? 0;   // [u6] walkable tops
  rig.position.y = groundY;
  rig.updateMatrixWorld(true);
  P.teleported = true; dashT = 0; hopT = 0; P.hopY = 0;
  gVel = 0; vT = 0; P.air = 0; P.footY = groundY; P.loco.mode = 'walk';   // [u6]
}
function dash(dir, dist, dur = 0.18) {   // quick move (skills); dir = world V3 (y ignored)
  _v.set(dir.x, 0, dir.z); if (_v.lengthSq() < 1e-6) return;
  _v.normalize(); dashVel.copy(_v).multiplyScalar(dist / dur); dashT = dur; dashDur = dur; P.invuln = Math.max(P.invuln, dur + 0.1);
}
function hop(height = 1.2, dur = 0.6) { hopT = dur; hopDur = dur; hopH = height; }
function moveHead(dx, dz, intent = false) {   // [final] long moves (blinks, dashes, low fps) in short sub-steps: they jumped through thin walls and the boss gate
  const n = Math.min(24, Math.ceil(Math.hypot(dx, dz) / 0.25));
  if (n <= 1) { moveHead1(dx, dz, intent); return; }
  for (let i = 0; i < n; i++) moveHead1(dx / n, dz / n, intent && vT <= 0);
}
function moveHead1(dx, dz, intent) {
  const rig = game.rig, W = game.world; headWorld(_v);
  const climb = !!W?.classify;   // [u6] walkable obstacles are ours to handle (step / vault / block), not round colliders
  _v2.set(_v.x + dx, _v.y, _v.z + dz);
  if (W?.collide) W.collide(_v2, RADIUS, climb);
  if (climb && vT <= 0) {
    let mx = _v2.x - _v.x, mz = _v2.z - _v.z; const ml = Math.hypot(mx, mz);
    if (ml > 1e-6) {
      const foot = gAt(_v.x, _v.z);
      let c = W.classify(_v.x, _v.z, mx, mz, KEEP + ml + 0.2, foot);
      if (c.kind === 'vault' && intent && vCool <= 0 && c.dist < KEEP + 0.24) { startVault(c, mx / ml, mz / ml, _v.x, _v.z); return; }
      if (c.kind === 'vault' || c.kind === 'wall') {
        const allow = Math.max(0, c.dist - KEEP);
        if (allow < ml) {   // stop at the obstacle, then slide along it (axis-wise) if that way is free
          const k = allow / ml; let sx = mx * (1 - k), sz = mz * (1 - k); mx *= k; mz *= k;
          for (const [ax, az] of [[sx, 0], [0, sz]]) {
            const al = Math.abs(ax + az); if (al < 1e-5) continue;
            const c2 = W.classify(_v.x + mx, _v.z + mz, ax, az, KEEP + al + 0.05, foot);
            if (c2.kind !== 'vault' && c2.kind !== 'wall') { mx += ax; mz += az; }
          }
          _v2.x = _v.x + mx; _v2.z = _v.z + mz;
          if (W.collide) W.collide(_v2, RADIUS, true);
        }
      }
    }
  }
  rig.position.x += _v2.x - _v.x; rig.position.z += _v2.z - _v.z;
}
let walkD = 0;
function footstep(vol, land) {   // [final]
  const s = game.world?.surfaceAt?.(P.headPos.x, P.headPos.z) || 'stone';
  game.audio?.play?.('step_' + s, { vol, pitch: (land ? 0.75 : 0.92) + Math.random() * 0.16 }); if (land) game.audio?.play?.('land', { vol: vol * 0.8 });
}
const TUCK = 0.4;   // [u6] how far the tucked feet ride above the rig floor mid-vault (body.js tucks the knees)
function startVault(c, dx, dz, x0, z0) {   // [u6]
  vDur = Math.min(0.85, 0.62 + 0.3 * Math.max(0, c.rise - 0.36));
  vT = vDur; vY0 = groundY; vY1 = c.landY; vDist = c.landDist; vDirX = dx; vDirZ = dz;
  // arc: smallest lift that keeps the tucked feet 8 cm over everything along the vault line (sampled), so the head rises
  // only as much as the body really must (VR comfort) and never has to be pushed up by the ground mid-air
  vA = 0.06;
  for (let k = 1; k < 12; k++) {
    const t = k / 12, e = t * t * (3 - 2 * t), base = vY0 + (vY1 - vY0) * e, g = gAt(x0 + dx * vDist * t, z0 + dz * vDist * t);
    vA = Math.max(vA, (g + 0.08 - TUCK * Math.min(1, Math.sin(Math.PI * t) * 1.6) - base) / Math.max(0.3, Math.sin(Math.PI * t)));
  }
  vA = Math.min(vA, 1.0);
  const L = P.loco; L.mode = 'vault'; L.t = 0; L.dur = vDur; L.rise = c.rise; L.peak = c.peak; L.dirX = dx; L.dirZ = dz; L.dist = c.dist; L.landDist = vDist; L.lead = -L.lead;
  game.input.haptic('left', 0.12, 30); game.input.haptic('right', 0.12, 30);
  game.audio?.play?.('vault', { vol: 0.5 });   // [final]
  game.emit('playerVault', { rise: c.rise, peak: c.peak });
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
let armL = 0, armR = 0, runT = 0;   // [perf] arm-swing sprint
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
  // [final] never heal during a duel or while tagged in PvP; the fast town heal waits until you've been out of a fight for 4 s
  const fighting = P.inDuel || game.net?.inCombat;
  if (P.hp < P.maxHp && !fighting && !P.noRegen && calm > (game.area === 'hub' ? 4 : 8)) P.hp = Math.min(P.maxHp, P.hp + P.maxHp * (game.area === 'hub' ? 0.25 : 0.025) * dt);

  const uiBusy = !!(game.ui?.isOpen?.() || game.ui?.menuOpen);
  // --- turning (right stick x)
  const sx = inp.right.stick.x;
  if ((st?.settings?.turn || 'snap') === 'smooth') { if (sx) turn(-sx * 2.4 * dt); }
  else {
    if (!snapLatch && Math.abs(sx) > 0.7) { turn(-Math.sign(sx) * THREE.MathUtils.degToRad(st?.settings?.snapDeg || 30)); snapLatch = true; }
    else if (Math.abs(sx) < 0.35) snapLatch = false;
  }
  // --- arm-swing energy (both hands moving up/down relative to the body)
  // [perf] a natural run swings the arms forward/back; the old test counted almost only up/down movement and needed both hands fast in the
  // very same instant. Now: average speed of each hand in any direction, both hands have to take part.
  const ek = 1 - Math.exp(-dt / 0.35), on = inp.left.connected && inp.right.connected;
  armL += ((on ? Math.min(3, inp.left.rvel.length()) : 0) - armL) * ek; armR += ((on ? Math.min(3, inp.right.rvel.length()) : 0) - armR) * ek;
  const weak = Math.min(armL, armR), avg = (armL + armR) / 2; P.swingEnergy = avg;
  const hard = game.combat?.gripped ? 2 : 1;   // both hands on one weapon: a sword swing is not a run
  if (weak > 0.28 * hard && avg > 0.5 * hard) runT = 0.45; else if (runT > 0 && weak > 0.18 * hard && avg > 0.36 * hard) runT = 0.45; else runT -= dt;
  // --- move (left stick, head-relative)
  const mx = uiBusy ? 0 : inp.left.stick.x, my = uiBusy ? 0 : inp.left.stick.y;
  const mag = Math.min(1, Math.hypot(mx, my));
  P.moving = mag > 0.05;
  const wantSprint = P.moving && mag > 0.3 && runT > 0;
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
  vCool -= dt;
  if (vT > 0) {   // [u6] vaulting: carried along the vault line (stick input ignored until we land)
    const sp = vDist / vDur; dx = vDirX * sp * dt; dz = vDirZ * sp * dt;
  }
  const rpx = game.rig.position.x, rpz = game.rig.position.z;
  if (dx || dz) moveHead(dx, dz, P.moving && dashT <= 0 && (dx * fx + dz * fz) > -1e-4);
  P.vel.set((game.rig.position.x - rpx) / (dt || 1), 0, (game.rig.position.z - rpz) / (dt || 1));   // [u6] actual motion (blocked = 0)
  if (P.sprinting && P.moving) { const ph = (game.time * 2.2) % 1; if (ph < dt * 2.2) { inp.haptic('left', 0.08, 15); inp.haptic('right', 0.08, 15); } }

  // --- ground following (stairs / steps / vaults, no snapping) + hop   [u6]
  headWorld(P.headPos);
  const gh = gAt(P.headPos.x, P.headPos.z), L = P.loco;
  const yPrev = game.rig.position.y;
  if (vT > 0) {
    vT -= dt; const t = Math.min(1, 1 - Math.max(0, vT) / vDur), e = t * t * (3 - 2 * t);
    const base = vY0 + (vY1 - vY0) * e;
    P.air = Math.max(0, vA * Math.sin(Math.PI * t), gh - TUCK - base);   // never sink into what we're crossing
    groundY = base; L.t = t;
    if (vT <= 0) { vT = 0; groundY = base + P.air; P.air = 0; gVel = 0; L.mode = 'walk'; vCool = 0.25; game.input.haptic('left', 0.2, 35); game.input.haptic('right', 0.2, 35); footstep(0.55, true); game.emit('playerLanded', { vault: true }); }
  } else {
    let target = gh;
    // lift early for a step just ahead (feet meet the riser, the head starts rising a little before)
    if (P.moving && game.world?.classify && (Math.abs(P.vel.x) + Math.abs(P.vel.z)) > 0.05) {
      const c = game.world.classify(P.headPos.x, P.headPos.z, P.vel.x, P.vel.z, 0.32, gh);
      if (c.kind === 'step' && c.rise > 0.03) target = Math.max(target, gh + c.rise * smooth01((0.32 - c.dist) / 0.27));
    }
    if (Math.abs(target - groundY) > 2.5) { groundY = target; gVel = 0; }   // teleport-sized gap (respawn / load): settle at once
    else {
      const w = target > groundY ? STEP_W_UP : STEP_W_DN;
      gVel += (w * w * (target - groundY) - 2 * w * gVel) * dt;
      gVel = Math.max(-3, Math.min(2.4, gVel));
      groundY += gVel * dt;
      if (target > groundY + 0.4) groundY = target - 0.4;   // never more than 40 cm inside a step (big rises are vaults)
    }
    P.air = 0;
    const stepping = Math.abs(target - groundY) > 0.02;
    if (stepping && L.mode === 'walk') { L.mode = 'step'; L.stepT = 0; L.rise = target - groundY; if (stepCue <= 0) { game.input.haptic('left', 0.05, 12); game.input.haptic('right', 0.05, 12); stepCue = 0.25; } }
    else if (!stepping && L.mode === 'step') L.mode = 'walk';
    if (L.mode === 'step') L.stepT += dt;
  }
  stepCue -= dt;
  // [final] footsteps by surface, paced by the distance actually walked
  if (vT <= 0 && hopT <= 0) { const sp = Math.hypot(P.vel.x, P.vel.z); if (sp > 0.4 && sp < 12) { walkD += sp * dt; if (walkD > (P.sprinting ? 1.15 : 0.78)) { walkD = 0; footstep(P.sprinting ? 0.42 : 0.26); } } else walkD = 0.5; }
  P.footY = groundY;
  if (hopT > 0) { hopT -= dt; const t = 1 - Math.max(0, hopT) / hopDur; P.hopY = 4 * hopH * t * (1 - t); if (hopT <= 0) { P.hopY = 0; footstep(0.6, true); game.emit('playerLanded', {}); } }
  game.rig.position.y = groundY + P.air + P.hopY;
  P.vertVel = dt > 0 ? (game.rig.position.y - yPrev) / dt : 0;
  game.rig.updateMatrixWorld(true);
  headWorld(P.headPos);
  _v.set(0, 0, -1).applyQuaternion(inp.head.quat); P.yaw = Math.atan2(-_v.x, -_v.z);
}
