// SwordSlash 27 RPG — weapon skills (Helper 2). Two skills per weapon type, cooldowns, cheap additive effects.
// Trigger (weapon hand): skill 1 = A (right hand) / X (left hand), or hold TRIGGER and swing hard; skill 2 = B (right) / Y (left).
// API (game.skills): cooldowns() -> [{id,name,desc,remaining,cooldown,key,ready}], use(index), dmgMult(), defMult(), speedMult(),
//                    consumeCrit(), buffs() -> [{id,name,remaining}], list(type)
let game, THREE, D;
const S = {};
const cd = {};                       // skillId -> time when ready
const buff = { titan: 0, venom: 0, berserk: 0, riposte: 0, crit: 0 };
const dots = [];                     // venom: {id, t, n, dmg}
let sectorGrow = 0, waves = [], rings = [], bubble, sector, sectorT = 0, flurry = null, pendingVault = null, trigArmT = 0;
let _a, _b, _c, _fwd;

export function init(g) {
  game = g; THREE = g.THREE; D = g.data;
  _a = new THREE.Vector3(); _b = new THREE.Vector3(); _c = new THREE.Vector3(); _fwd = new THREE.Vector3();
  makeFx();
  Object.assign(S, { cooldowns, use, dmgMult, defMult, speedMult, consumeCrit, buffs, list, update, reset: () => { for (const k in cd) cd[k] = 0; } });
  game.on('meleeHit', (e) => { if (buff.venom > game.time && e.enemyId != null) dots.push({ id: e.enemyId, t: 0.5, n: 6, dmg: Math.max(1, Math.round((game.combat?.baseDamage?.() || 10) * 0.12)) }); });
  game.on('clash', (e) => {
    if (buff.riposte > game.time && e.enemyId != null) {
      buff.riposte = 0;
      const en = game.enemies?.list?.().find((x) => x.id === e.enemyId);
      const sk = D.SKILLS.rapier_riposte;
      if (en) { game.combat?.hitEnemy?.(en, Math.round(base() * sk.mult), { crit: true, pos: e.pos, source: 'skill' }); game.enemies?.stagger?.(en.id, 1.2); }
      game.combat?.sparks?.(e.pos, 40, 0xffffff, 4); game.audio?.play?.('parry', { pos: e.pos }); game.combat?.flashBlade?.(0xffffff, 0.5);
      game.emit('toast', { text: 'Riposte!' });
    }
  });
  game.on('playerLanded', () => { if (pendingVault) { const v = pendingVault; pendingVault = null; aoe(game.input.head.pos, 3.2, v.mult, 0xffd27a, true); } });
  game.on('areaChanged', () => { dots.length = 0; flurry = null; });
  return S;
}

function weaponType() { return game.combat?.def?.type || null; }
function list(type = weaponType()) { const T = type && D.WEAPON_TYPES[type]; return T ? T.skills.map((id) => D.SKILLS[id]) : []; }
function cooldowns() {
  const hand = game.combat?.mainHand || 'right';
  return list().map((s, i) => {
    const rem = Math.max(0, (cd[s.id] || 0) - game.time);
    const key = i === 0 ? (hand === 'right' ? 'A' : 'X') : (hand === 'right' ? 'B' : 'Y');
    // [u3] exact controls for the wrist panel: face button on the weapon hand (+ trigger-swing alt for skill 1)
    const alt = i === 0 ? 'or hold Trigger + swing hard' : '';
    const needsGrip = !!(game.combat?.twoHanded);
    return { id: s.id, name: s.name, desc: s.desc, remaining: rem, cooldown: s.cooldown, ready: rem <= 0, key, alt, hand, needsGrip,
      buttons: (hand === 'right' ? 'Right' : 'Left') + ' hand ' + key + (alt ? ' ' + alt : '') };
  });
}
function buffs() {
  const out = []; const t = game.time;
  const names = { titan: 'Titan Guard', venom: 'Venom', berserk: 'Berserk', riposte: 'Riposte', crit: 'Shadowstep crit' };
  for (const k in buff) if (buff[k] > t) out.push({ id: k, name: names[k], remaining: buff[k] - t });
  return out;
}
function dmgMult() { return buff.berserk > game.time ? D.SKILLS.axe_berserk.dmg : 1; }
function defMult() { return buff.titan > game.time ? D.SKILLS.gs_titan.def : 1; }
function speedMult() { return buff.berserk > game.time ? D.SKILLS.axe_berserk.speed : 1; }
function consumeCrit() { if (buff.crit > game.time) { buff.crit = 0; return true; } return false; }
function base() { return game.combat?.baseDamage?.() || 10; }

/* ---------------- effects ---------------- */
function addMat(color, op = 0.8) { return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }); }
function makeFx() {
  const cres = new THREE.TorusGeometry(1, 0.05, 4, 28, Math.PI * 0.85); cres.rotateZ(Math.PI * 0.075); cres.scale(1, 1, 0.4);
  for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(cres, addMat(0xffe0a0, 0.5)); m.material.blending = THREE.NormalBlending; m.visible = false; m.frustumCulled = false; game.scene.add(m); waves.push({ mesh: m, active: false, t: 0, pos: new THREE.Vector3(), dir: new THREE.Vector3(), hit: new Set(), mult: 1 }); }
  const rg = new THREE.RingGeometry(0.82, 1, 48); rg.rotateX(-Math.PI / 2);
  for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(rg, addMat(0xffffff)); m.visible = false; m.frustumCulled = false; game.scene.add(m); rings.push({ mesh: m, active: false, t: 0, dur: 0.4, r0: 0.3, r1: 3 }); }
  bubble = new THREE.Mesh(new THREE.SphereGeometry(0.75, 20, 14), addMat(0xffc860, 0.18)); bubble.visible = false; bubble.frustumCulled = false; game.scene.add(bubble);
  const sg = new THREE.RingGeometry(0.6, 3.2, 28, 1, Math.PI / 2 - 1.15, 2.3); sg.rotateX(-Math.PI / 2);
  sector = new THREE.Mesh(sg, addMat(0xff9a4a, 0.6)); sector.visible = false; sector.frustumCulled = false; game.scene.add(sector);
}
function ring(pos, r0, r1, dur, color, y = 0.1) {
  const r = rings.find((x) => !x.active) || rings[0];
  r.active = true; r.t = 0; r.dur = dur; r.r0 = r0; r.r1 = r1; r.mesh.material.color.setHex(color);
  const gy = game.world?.heightAt?.(pos.x, pos.z) ?? 0; r.mesh.position.set(pos.x, gy + y, pos.z); r.mesh.visible = true;
}
function headForward(out) { out.set(0, 0, -1).applyQuaternion(game.input.head.quat); out.y = 0; if (out.lengthSq() < 1e-4) out.set(0, 0, -1); return out.normalize(); }
function enemiesNear(pos, r) { const out = []; for (const e of [...(game.enemies?.hitTargets?.() || [])]) { const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z); if (d < r + (e.radius || 0.5)) out.push(e); } return out; }
function hit(e, mult, opts = {}) {
  const amt = Math.max(1, Math.round(base() * mult));
  game.combat?.hitEnemy?.(e, amt, Object.assign({ source: 'skill', pos: _c.set(e.pos.x, e.pos.y + (e.height || 1.4) * 0.6, e.pos.z).clone() }, opts));
  game.combat?.sparks?.(_c, 12, opts.color || 0xffd27a, 3);
}
function aoe(pos, r, mult, color, stagger) {
  ring(pos, 0.3, r, 0.45, color); ring(pos, 0.2, r * 0.7, 0.6, color, 0.3);
  for (const e of enemiesNear(pos, r)) { hit(e, mult, { color }); if (stagger) game.enemies?.stagger?.(e.id, 0.8); }
  game.input.haptic('left', 0.5, 100); game.input.haptic('right', 0.5, 100);
}
function lineHit(from, dir, len, width, mult, color) {
  for (const e of [...(game.enemies?.hitTargets?.() || [])]) {
    const dx = e.pos.x - from.x, dz = e.pos.z - from.z; const along = dx * dir.x + dz * dir.z, side = Math.abs(dx * dir.z - dz * dir.x);
    if (along > -0.5 && along < len + (e.radius || 0.5) && side < width + (e.radius || 0.5)) hit(e, mult, { color });
  }
}

/* ---------------- activation ---------------- */
function use(index) {
  const sk = list()[index]; if (!sk) return false;
  const P = game.player; if (!P?.alive || game.loading || P.loan?.noSkills) return false;   // [play] noSkills: fair fights in versus
  if ((cd[sk.id] || 0) > game.time) { game.audio?.play?.('error', { vol: 0.4 }); return false; }
  if (game.combat?.twoHanded && !game.combat?.gripped) { game.emit('toast', { text: 'Grip the handle with both hands to use skills.' }); return false; }
  const t = game.time, head = game.input.head.pos, fwd = headForward(_fwd);
  const hand = game.combat?.mainHand || 'right';
  const col = new THREE.Color(D.RARITY_COLORS[game.combat?.def?.rarity] || '#ffe0a0').getHex();
  switch (sk.id) {
    case 'sword_rising': case 'katana_moon': {
      if (sk.id === 'katana_moon') { aoe(head, 4.2, sk.mult, 0xbfd8ff, false); sweepVisual(0xbfd8ff, 4.2, Math.PI * 2); break; }
      const w = waves.find((x) => !x.active) || waves[0];
      w.active = true; w.t = 0; w.hit.clear(); w.mult = sk.mult; w.pos.copy(head).addScaledVector(fwd, 0.6); w.pos.y -= 0.35; w.dir.copy(fwd);
      w.mesh.material.color.setHex(col === 0xc9c9c9 ? 0xffe0a0 : col); w.mesh.visible = true;
      break;
    }
    case 'sword_whirl': aoe(head, 3.0, sk.mult, 0xffe0a0, false); sweepVisual(0xffe0a0, 3, Math.PI * 2); break;
    case 'gs_earth': {
      for (let i = 1; i <= 4; i++) { _a.copy(head).addScaledVector(fwd, i * 1.6); ring(_a, 0.2, 1.6 + i * 0.25, 0.35 + i * 0.12, 0xffb060); }
      _a.copy(head); lineHit(_a, fwd, 7, 1.4, sk.mult, 0xffb060);
      for (const e of [...(game.enemies?.hitTargets?.() || [])]) { const dx = e.pos.x - head.x, dz = e.pos.z - head.z; const along = dx * fwd.x + dz * fwd.z, side = Math.abs(dx * fwd.z - dz * fwd.x); if (along > -0.5 && along < 7.5 && side < 1.9) game.enemies?.stagger?.(e.id, 1.0); }
      game.input.haptic('left', 1, 160); game.input.haptic('right', 1, 160);
      break;
    }
    case 'gs_titan': buff.titan = t + sk.dur; break;
    case 'dagger_step': {
      ring(head, 0.2, 1.2, 0.35, 0xb765ff);
      P.dash?.(fwd, sk.dist, 0.08); buff.crit = t + 3;
      setTimeout(() => ring(game.input.head.pos, 0.2, 1.4, 0.4, 0xb765ff), 120);
      break;
    }
    case 'dagger_venom': buff.venom = t + sk.dur; game.combat?.flashBlade?.(0x5fd35f, sk.dur); break;
    case 'spear_lunge': case 'katana_iaido': {
      _a.copy(head); lineHit(_a, fwd, sk.dist + 0.8, 0.9, sk.mult, sk.id === 'katana_iaido' ? 0xbfd8ff : 0xffd27a);
      P.dash?.(fwd, sk.dist, 0.2); game.combat?.flashBlade?.(sk.id === 'katana_iaido' ? 0xbfd8ff : 0xffd27a, 0.35);
      break;
    }
    case 'spear_vault': P.hop?.(1.3, 0.7); P.dash?.(fwd, sk.dist, 0.7); pendingVault = { mult: sk.mult }; break;
    case 'axe_cleave': {
      sweepVisual(0xff9a4a, 3.2, 2.3);
      for (const e of enemiesNear(head, 3.4)) { const dx = e.pos.x - head.x, dz = e.pos.z - head.z, d = Math.hypot(dx, dz) || 1; if ((dx * fwd.x + dz * fwd.z) / d > Math.cos(1.15)) hit(e, sk.mult, { color: 0xff9a4a }); }
      break;
    }
    case 'axe_berserk': buff.berserk = t + sk.dur; game.combat?.flashBlade?.(0xff3a2a, sk.dur); break;
    case 'rapier_riposte': buff.riposte = t + sk.dur; game.combat?.flashBlade?.(0xcfdcff, sk.dur); break;
    case 'rapier_flurry': {
      const near = enemiesNear(head, 3.5).sort((a, b) => a.pos.distanceTo(head) - b.pos.distanceTo(head))[0];
      if (!near) { game.emit('toast', { text: 'No enemy in reach.' }); return false; }
      flurry = { e: near, n: sk.hits, t: 0, mult: sk.mult };
      break;
    }
  }
  cd[sk.id] = t + sk.cooldown * (S.cdMult ?? 1);   // [play] cdMult
  game.audio?.play?.('skill', { pos: head });
  game.input.haptic(hand, 0.8, 90);
  game.emit('skillUsed', { skillId: sk.id, hand, name: sk.name });
  return true;
}
function sweepVisual(color, r, arc) {
  const head = game.input.head.pos; const gy = game.world?.heightAt?.(head.x, head.z) ?? 0;
  sector.geometry.dispose();
  const sg = new THREE.RingGeometry(r * 0.55, r, 40, 1, Math.PI / 2 - arc / 2, arc); sg.rotateX(-Math.PI / 2); sector.geometry = sg;
  sector.material.color.setHex(color); sector.position.set(head.x, gy + 1.0, head.z); sector.scale.setScalar(0.6); sectorGrow = 0;
  headForward(_b); sector.rotation.set(0, Math.atan2(-_b.x, -_b.z), 0); sector.visible = true; sectorT = 0.35;
}

/* ---------------- update ---------------- */
function update(dt) {
  const t = game.time, inp = game.input;
  const C = game.combat;
  const hand = C?.mainHand || 'right', h = inp[hand];
  const uiBusy = !!(game.ui?.isOpen?.() || game.ui?.menuOpen || game.ui?.pointerActive);
  if (C?.def && h && !uiBusy && game.player?.alive) {
    if (h.pressed.a) use(0);
    else if (h.pressed.b) use(1);
    else {
      // hold trigger + swing hard = skill 1
      if (h.pressed.trigger) trigArmT = 0.9;
      trigArmT -= dt;
      if (h.trigger > 0.6 && trigArmT > 0 && (C.speed || 0) > 4.5) { trigArmT = 0; use(0); }
    }
  }
  // waves
  for (const w of waves) {
    if (!w.active) continue; w.t += dt;
    w.pos.addScaledVector(w.dir, dt * 15);
    w.mesh.position.copy(w.pos); w.mesh.rotation.set(0, Math.atan2(-w.dir.x, -w.dir.z), 0); w.mesh.rotateX(-Math.PI / 2 + 0.1);
    const s = 0.9 + w.t * 1.4; w.mesh.scale.set(s, s, s); w.mesh.material.opacity = Math.max(0, 0.5 - w.t * 0.66);   // [u3] softer
    for (const e of [...(game.enemies?.hitTargets?.() || [])]) { if (w.hit.has(e.id)) continue; if (Math.hypot(e.pos.x - w.pos.x, e.pos.z - w.pos.z) < s + (e.radius || 0.5) * 0.6 && Math.abs((e.pos.y + 1) - w.pos.y) < 2) { w.hit.add(e.id); hit(e, w.mult); } }
    if (w.t > 0.75) { w.active = false; w.mesh.visible = false; }
  }
  for (const r of rings) {
    if (!r.active) continue; r.t += dt; const k = r.t / r.dur;
    const rr = r.r0 + (r.r1 - r.r0) * Math.sqrt(Math.min(1, k)); r.mesh.scale.set(rr, 1, rr); r.mesh.material.opacity = Math.max(0, 1 - k);
    if (k >= 1) { r.active = false; r.mesh.visible = false; }
  }
  if (sectorT > 0) { sectorT -= dt; sectorGrow += dt; sector.scale.setScalar(0.6 + Math.min(1, sectorGrow / 0.15) * 0.4); sector.material.opacity = Math.max(0, sectorT / 0.35) * 0.35; if (sectorT <= 0) sector.visible = false; }
  // titan bubble
  const titan = buff.titan > t;
  bubble.visible = titan;
  if (titan) { bubble.position.copy(inp.head.pos); bubble.position.y -= 0.45; const p = 1 + Math.sin(t * 6) * 0.03; bubble.scale.set(p, p * 1.25, p); bubble.material.opacity = 0.12 + 0.06 * Math.sin(t * 9); }
  // venom dots
  for (let i = dots.length - 1; i >= 0; i--) {
    const d = dots[i]; d.t -= dt; if (d.t > 0) continue; d.t = 0.5; d.n--;
    const e = game.enemies?.list?.().find((x) => x.id === d.id);
    if (e && !e.dead) { game.combat?.hitEnemy?.(e, d.dmg, { source: 'venom' }); _a.set(e.pos.x, e.pos.y + (e.height || 1.4) * 0.7, e.pos.z); game.combat?.sparks?.(_a, 5, 0x5fd35f, 1.2); }
    if (d.n <= 0 || !e || e.dead) dots.splice(i, 1);
  }
  // rapier flurry
  if (flurry) {
    flurry.t -= dt;
    if (flurry.t <= 0) {
      flurry.t = 0.14; flurry.n--;
      if (flurry.e && !flurry.e.dead) { hit(flurry.e, flurry.mult, { color: 0xffffff }); inp.haptic(hand, 0.4, 25); game.audio?.play?.('hit', { pos: flurry.e.pos, pitch: 1.4, vol: 0.5 }); }
      if (flurry.n <= 0 || !flurry.e || flurry.e.dead) flurry = null;
    }
  }
}
