// anim.js — [anim] premade-clip animation system (GLTFLoader + AnimationMixer) for every humanoid / four-legged rig.
// * Loads assets/anim/human.glb + quad.glb: clips baked onto the canonical rigs of docs/ANIM_CONTRACT.md. Every game rig
//   uses the same bone names and identity rest rotations, so one clip set drives knights, golems, townspeople, wolves, hogs...
// * makeDriver() is used by models.js makeCreature(): locomotion is blended by REAL ground speed (idle <-> walk <-> run share
//   one gait phase, advanced by distance / stride, so feet stay planted), one-shots (attack, hit, block, dodge, die...) cross-fade.
// * loadCharacter(url) plays any .glb / .gltf that carries its own clips.
// The mixer writes to a light proxy skeleton which is then copied to the bones, so models.js may add extras on top each frame.
// If a file can't be loaded the driver stays inactive and models.js keeps its procedural poses.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const url = (f) => new URL('../assets/anim/' + f, import.meta.url).href;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const loader = new GLTFLoader();
export const clips = { human: null, quad: null };   // { name: {clip, dur, loop, speed, contact, off} }

async function loadSet(kind) {
  const [g, meta] = await Promise.all([loader.loadAsync(url(kind + '.glb')), fetch(url(kind + '.json')).then((r) => r.json())]);
  const set = {}, lead = kind === 'human' ? 'thL' : 'thFL';
  for (const c of g.animations) {
    const m = meta.clips?.[c.name] || {};
    set[c.name] = { clip: c, dur: c.duration, loop: !!m.loop, speed: m.speed || 0, contact: m.contact ?? c.duration * 0.4, off: phaseOffset(c, lead) };
  }
  if (!set.idle || !set.walk || !set.run) throw new Error(kind + '.glb is missing base clips');
  clips[kind] = set;
}
// phase (0..1) at which the leading left leg is furthest forward: lines walk and run up so blending never crosses the legs
function phaseOffset(clip, bone) {
  const t = clip.tracks.find((k) => k.name === bone + '.quaternion'); if (!t) return 0;
  let best = 1e9, at = 0;
  for (let i = 0; i < t.times.length; i++) {
    const x = t.values[i * 4] * Math.sign(t.values[i * 4 + 3] || 1);   // rotation about X: negative = forward
    if (x < best) { best = x; at = t.times[i]; }
  }
  return at / clip.duration;
}
export const ready = Promise.all(['human', 'quad'].map((k) => loadSet(k).catch((e) => console.warn('[anim] ' + k + ' clips not loaded, using built-in poses:', e?.message || e))));

/* ------------------------------------------------ clips -> a specific rig (cached per creature type) */
const BOUND = new Map(), STRIDE = new Map();
const IDENT = new Q4(), _d = new V3(), DOWN = new V3(0, -1, 0), FWD = new V3(0, 0, 1);
// The clips assume legs that hang straight down and a weapon along hand-local +Z. Rigs whose rest pose differs get a constant
// correction C per bone (canonical = own * C): q' = C_parent^-1 * q * C_own.
function bindSet(kind, key, bones, weaponDir) {
  const k = kind + ':' + key; if (BOUND.has(k)) return BOUND.get(k);
  const src = clips[kind], by = {}, C = {}; bones.forEach((b) => { by[b.name] = b; });
  const legs = kind === 'human' ? ['L', 'R'] : ['FL', 'FR', 'BL', 'BR'];
  for (const s of legs) for (const [a, b] of [['th', 'sh'], ['sh', 'ft']]) {
    const n = by[b + s]; if (!n) continue; _d.copy(n.position).normalize();
    if (_d.y > -0.9999) C[a + s] = new Q4().setFromUnitVectors(_d, DOWN);
  }
  if (weaponDir && by.handR) { _d.copy(weaponDir).normalize(); if (_d.z < 0.999) C.handR = new Q4().setFromUnitVectors(_d, FWD); }
  const out = {}, q = new Q4(), pi = new Q4();
  for (const n in src) {
    const s = src[n], tracks = [];
    for (const t of s.clip.tracks) {
      const dot = t.name.lastIndexOf('.'), bn = t.name.slice(0, dot), b = by[bn]; if (!b) continue;
      const cp = b.parent && C[b.parent.name], co = C[bn];
      if (!t.name.endsWith('.quaternion') || (!cp && !co)) { tracks.push(t); continue; }
      const v = new Float32Array(t.values.length); if (cp) pi.copy(cp).invert();
      for (let i = 0; i < v.length; i += 4) { q.fromArray(t.values, i); if (cp) q.premultiply(pi); if (co) q.multiply(co); q.toArray(v, i); }
      tracks.push(new THREE.QuaternionKeyframeTrack(t.name, t.times, v));
    }
    out[n] = Object.assign({}, s, { clip: new THREE.AnimationClip(n, s.dur, tracks) });
  }
  BOUND.set(k, out); return out;
}

/* ------------------------------------------------ which clip plays for which game animation */
const H_ATTACK = { overhead: ['chop', 'slash'], slash: ['slash', 'slash2'], thrust: ['thrust', 'slash'], claw: ['slash'], punch: ['punch', 'punch2'], slam: ['heavy'] };   // [polish] claws: only the big arm-back swing (slash2 barely lifted the arm on giants)
const LOCO = { idle: 1, walk: 1, run: 1 };
const FADE = { hit: 0.09, die: 0.14, block: 0.09, dodge_l: 0.1, dodge_r: 0.1, dodge_b: 0.1, attack: 0.14 };
const ATTACKS = { attack: 1, attack2: 1, slam: 1, spikes: 1, sweep: 1 };

export function makeDriver(kind, { bones, legH, P, typeId, key, weaponDir }) {
  if (!clips[kind]) return null;
  const set = bindSet(kind, key || typeId, bones, weaponDir), human = kind === 'human';
  const by = {}; bones.forEach((b) => { by[b.name] = b; });
  const rootBone = by[human ? 'hips' : 'pelvis'], rest = rootBone.position.clone();
  // proxy skeleton the mixer animates
  const proxy = new THREE.Object3D(), px = [], used = new Set();
  for (const n in set) for (const t of set[n].clip.tracks) used.add(t.name.slice(0, t.name.lastIndexOf('.')));
  for (const n of used) { const o = new THREE.Object3D(); o.name = n; o.matrixAutoUpdate = false; proxy.add(o); px.push([by[n], o]); }
  const rootPx = proxy.getObjectByName(rootBone.name);
  const mixer = new THREE.AnimationMixer(proxy), acts = {};
  const act = (n) => {
    if (acts[n]) return acts[n];
    const s = set[n]; if (!s) return null;
    const a = mixer.clipAction(s.clip); a.setLoop(THREE.LoopRepeat, Infinity); a.play(); a.weight = 0;
    return (acts[n] = { a, s, w: 0, to: 0, rate: 8, n });
  };
  const isNpc = String(typeId).startsWith('npc') , fly = !!P.fly;
  const idleN = human ? ((P.idleClip && set[P.idleClip]) ? P.idleClip : !isNpc && P.holdR && set.combat_idle ? 'combat_idle' : 'idle') : 'idle';
  const walkN = P.walkClip && set[P.walkClip] ? P.walkClip : 'walk', runN = P.runClip && set[P.runClip] ? P.runClip : 'run';
  let phase = Math.random(), idleT = Math.random() * set[idleN].dur, v = 0, turn = 0, lastYaw = null, atkN = Math.floor(Math.random() * 2);
  let shot = null;     // one-shot being played { act, name, t, clipT, wu, struck, attack }
  let after = null;    // locomotion request waiting for an attack's follow-through
  let idleAlt = null, altT = 4 + Math.random() * 8;
  const dieN = P.dieClip && set[P.dieClip] ? P.dieClip : Math.random() < 0.5 && set.die2 ? 'die2' : 'die';

  function pick(name) {   // game animation -> clip name (null: no clip, models.js uses its own pose)
    if (human) {
      if (name === 'attack' || name === 'attack2') { const l = H_ATTACK[name === 'attack2' ? (P.attack2 || P.attack) : P.attack] || H_ATTACK.slash; if (l === H_ATTACK.slam && !P.holdR) return null; return l[atkN++ % l.length]; }
      if (name === 'slam' || name === 'spikes') return P.holdR ? 'heavy' : null;   // unarmed giants keep their built-in two-fist overhead slam
      if (name === 'hit') return atkN++ % 2 && set.hit2 ? 'hit2' : 'hit';
      if (name === 'die') return dieN;
      if (name === 'cast' || name === 'shards') return 'cast';
      if (name === 'summon' || name === 'roar') return 'roar';
      return name;
    }
    if (name === 'attack' || name === 'attack2') return P.attack === 'charge' ? 'headbutt' : 'attack';
    if (name === 'hit') return atkN++ % 2 ? 'hit_r' : 'hit_l';
    if (name === 'dodge_b' || name === 'dodge_l' || name === 'dodge_r') return 'jump';
    return name;
  }
  const locoTargets = {};
  function setLoco(fade) { shot = null; after = null; for (const n in acts) acts[n].rate = 1 / fade; }

  const D = {
    active: true, dieName: dieN, shot: () => shot?.name || null, clipName: () => shot?.act.n || idleN,
    // returns 'clip' (handled, mixer cross-fades), 'snap' (handled, but blend from the current pose), or false (no clip)
    setAnim(name) {
      if (LOCO[name]) {
        if (shot && shot.attack && shot.clipT < shot.act.s.dur * 0.92) { after = name; return 'clip'; }   // let the swing finish
        setLoco(shot?.name === 'block' ? 0.2 : 0.24); return 'clip';
      }
      if (name === 'strike') { if (shot?.attack) { D.strike(); return 'clip'; } name = 'attack'; }
      const n = pick(name); if (!n || !set[n]) return false;
      const x = act(n), again = x.w > 0.05;
      shot = { act: x, name, t: 0, clipT: 0, wu: Math.max(0.2, P.wuTime || 0.7), struck: false, attack: !!ATTACKS[name] }; after = null;
      const f = 1 / (FADE[name] || 0.16); for (const k in acts) acts[k].rate = f;
      return again ? 'snap' : 'clip';
    },
    strike() { if (shot?.attack) shot.struck = true; },   // enemies.js: the damage window opens now
    update(dt, moveSpeed, yaw) {
      v += ((moveSpeed || 0) - v) * Math.min(1, dt * 10);
      if (lastYaw != null && dt > 0) { let dy = yaw - lastYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); turn += (clamp(dy / dt, -4, 4) - turn) * Math.min(1, dt * 7); }
      lastYaw = yaw;
      for (const n in locoTargets) locoTargets[n] = 0;
      let one = 0;
      if (shot) {
        const s = shot, S = s.act.s; s.t += dt; one = 1;
        if (s.attack) {   // stretch the raise over the telegraph, then swing at full speed so contact lands on the damage frame
          const pre = Math.max(0.02, S.contact - 0.16);
          if (!s.struck && (s.name === 'attack' || s.name === 'attack2') ? s.t >= s.wu - 0.08 : s.t >= s.wu + 0.45) s.struck = true;
          if (!s.struck) { const k = clamp(s.t / (s.wu - 0.08), 0, 1); s.clipT = pre * (1 - (1 - k) * (1 - k)); }
          else s.clipT = s.clipT < pre - 0.02 ? Math.min(pre, s.clipT + dt * Math.max(3, pre / 0.12)) : s.clipT + dt * (s.clipT < S.contact ? 1.7 : 1.1);
          if (after && s.clipT > Math.min(S.dur - 0.22, S.contact + (after === 'idle' ? 0.45 : 0.3))) { setLoco(0.28); one = 0; }
        } else {
          const want = s.name === 'hit' ? 0.5 : s.name.startsWith('dodge') ? 0.5 : S.dur;
          s.clipT += dt * (S.dur > want ? S.dur / want : s.name === 'die' && !human ? 0.75 : 1);
          if (S.loop) s.clipT %= S.dur;
        }
        if (one) {
          const end = S.dur - 1e-3;
          if (s.clipT >= end) { s.clipT = end; if (s.name !== 'die' && s.name !== 'block' && !S.loop) { setLoco(0.25); one = 0; } }
          s.act.a.time = s.clipT;
        }
      }
      // ---- locomotion by real speed (in units of leg length per second)
      const r = v / legH, W = set[walkN], R = set[runN], ws = W.speed || 1.3, rs = Math.max(ws * 1.4, R.speed || 3);
      let mv = smooth(0.12, 0.45, r), run = smooth(ws * 1.15, ws + (rs - ws) * 0.7, r), stepping = 0;
      if (mv < 0.6 && Math.abs(turn) > 0.7 && !fly) { stepping = Math.min(0.75, (Math.abs(turn) - 0.7) * 0.6); if (stepping > mv) { mv = stepping; run = 0; } }   // turn on the spot: take steps
      if (fly) { mv = 0; run = 0; }
      const f = run * (STR.length - 1), i0 = Math.min(STR.length - 2, Math.floor(f)), stride = STR[i0] + (STR[i0 + 1] - STR[i0]) * (f - i0);
      phase = (phase + dt * Math.max(r, stepping ? 0.9 * ws : 0) / stride) % 1;
      idleT += dt;
      // idle variety for calm creatures
      if (!shot && mv < 0.05 && (isNpc || !human) && set.idle2) { altT -= dt; if (altT < 0) { idleAlt = idleAlt ? null : 'idle2'; altT = idleAlt ? set.idle2.dur : 6 + Math.random() * 9; } } else if (mv > 0.05) idleAlt = null;
      locoTargets[idleN] = 1 - mv; if (idleAlt) { locoTargets.idle2 = locoTargets[idleN]; locoTargets[idleN] = 0; }
      locoTargets[walkN] = (locoTargets[walkN] || 0) + mv * (1 - run); locoTargets[runN] = (locoTargets[runN] || 0) + mv * run;
      for (const n in locoTargets) if (locoTargets[n] > 0) act(n);
      let sum = 0;
      for (const n in acts) {
        const x = acts[n]; x.to = shot ? (shot.act === x ? 1 : 0) : (locoTargets[n] || 0);
        const step = x.rate * dt; x.w += clamp(x.to - x.w, -step, step); sum += x.w;
        if (shot?.act === x) continue;
        if (n === walkN || n === runN) x.a.time = ((phase + x.s.off) % 1) * x.s.dur;
        else if (n === idleN || n === 'idle2') x.a.time = idleT % x.s.dur;
      }
      if (sum < 1e-3) { const x = act(shot ? shot.act.n : idleN); x.w = 1; sum = 1; }
      for (const n in acts) { const x = acts[n], w = x.w / sum; x.a.enabled = w > 0.001; x.a.weight = w; x.a.setEffectiveWeight(w); }
      mixer.update(0);
      // ---- copy to the real skeleton
      for (let i = 0; i < px.length; i++) if (px[i][0]) px[i][0].quaternion.copy(px[i][1].quaternion);
      if (rootPx) rootBone.position.set(rest.x + rootPx.position.x * legH, rest.y + rootPx.position.y * legH, rest.z + rootPx.position.z * legH);
      if (shot?.name === 'die') rootBone.position.y = Math.max(rootBone.position.y, human ? (P.lieH ?? 0.18) * (P.S || 1) : (P.lieH ?? 0.3));   // thick bodies rest on the ground, not in it
      if (P.gown) {   // long robes: small steps under the cloth, no deep lunges
        const k = shot?.name === 'die' ? 0.55 : 0.75;
        for (const n of ['thL', 'thR', 'shL', 'shR', 'ftL', 'ftR']) by[n].quaternion.slerp(IDENT, k);
        if (shot?.name !== 'die') rootBone.position.y = rest.y + (rootBone.position.y - rest.y) * 0.15;
      }
      // ---- lean / bend into turns
      if (!shot || shot.name !== 'die') {
        const k = clamp(turn, -2.5, 2.5) * (0.35 + 0.65 * mv);
        if (human) { by.spine.rotation.y += k * 0.07; by.head.rotation.y += k * 0.12; by.hips.rotation.z -= k * 0.035 * (0.4 + run); }
        else { by.chest.rotation.y += k * 0.09; by.neck.rotation.y += k * 0.12; by.tail1.rotation.y -= k * 0.12; by.pelvis.rotation.z -= k * 0.045 * (0.3 + run); }
        if (fly) by.spine.rotation.x += Math.min(0.5, r * 0.12);
      }
      return true;
    },
    dispose() { mixer.stopAllAction(); mixer.uncacheRoot(proxy); D.active = false; },
  };
  // distance (in leg lengths) this very rig covers per gait cycle at 5 walk -> run blends, measured from its planted feet
  const STR = STRIDE.get(kind + key + typeId) || measure(); STRIDE.set(kind + key + typeId, STR);
  function measure() {
    const feet = bones.filter((b) => b.name.startsWith('ft')), out = [], N = 40, inv = new THREE.Matrix4(), p = new V3(), par = rootBone.parent;
    const w = act(walkN), g = act(runN), W = set[walkN], R = set[runN];
    for (let m = 0; m <= 4; m++) {
      const k = m / 4, ys = [], zs = []; let lo = 1e9;
      for (let i = 0; i <= N; i++) {
        w.a.time = ((i / N + W.off) % 1) * W.dur; g.a.time = ((i / N + R.off) % 1) * R.dur;
        w.a.enabled = k < 1; g.a.enabled = k > 0; w.a.setEffectiveWeight(1 - k); g.a.setEffectiveWeight(k); mixer.update(0);
        for (const [b, o] of px) if (b) b.quaternion.copy(o.quaternion);
        rootBone.position.set(rest.x, rest.y + rootPx.position.y * legH, rest.z); rootBone.updateWorldMatrix(true, true);
        if (par) inv.copy(par.matrixWorld).invert();
        feet.forEach((b, j) => { p.setFromMatrixPosition(b.matrixWorld); if (par) p.applyMatrix4(inv); (ys[j] ||= []).push(p.y); (zs[j] ||= []).push(p.z); lo = Math.min(lo, p.y); });
      }
      let d = 0, n = 0;
      for (let i = 0; i < N; i++) { let bj = 0; for (let j = 1; j < feet.length; j++) if (ys[j][i] + ys[j][i + 1] < ys[bj][i] + ys[bj][i + 1]) bj = j; if (ys[bj][i] < lo + 0.05 * legH) { const dz = zs[bj][i] - zs[bj][i + 1]; if (dz > 0) { d += dz; n++; } } }
      out.push(n > 3 ? clamp((d / n) * N / legH, 0.5, 9) : (W.speed * W.dur) * (1 - k) + (R.speed * R.dur) * k);
    }
    w.a.setEffectiveWeight(0); g.a.setEffectiveWeight(0); w.a.enabled = g.a.enabled = false; rootBone.position.copy(rest);
    return out;
  }
  act(idleN).w = 1;
  return D;
}

/* ------------------------------------------------ any animated .glb / .gltf */
const FILES = new Map();
const ALIAS = { idle: /^(.*\|)?(idle|stand)/i, walk: /walk/i, run: /run|gallop|sprint|jog/i, attack: /attack|slash|bite|punch|sword/i, hit: /hit|hurt|damage/i, die: /death|die|dead/i, jump: /jump/i, block: /block/i, dodge: /dodge|roll/i, eat: /eat|graz/i };
// -> { root, mixer, names, play(name, {fade, once, speed}), update(dt), dispose() }. `name` = exact clip name or idle/walk/run/attack/hit/die/jump...
export async function loadCharacter(href) {
  if (!FILES.has(href)) { const p = loader.loadAsync(href); FILES.set(href, p); p.catch(() => FILES.delete(href)); }
  const g = await FILES.get(href), root = skClone(g.scene), mixer = new THREE.AnimationMixer(root); let cur = null;
  const find = (n) => g.animations.find((c) => c.name === n) || (ALIAS[n] && g.animations.find((c) => ALIAS[n].test(c.name)));
  return {
    root, mixer, names: g.animations.map((c) => c.name),
    play(name, { fade = 0.25, once = false, speed = 1 } = {}) {
      const c = find(name); if (!c) return false; const a = mixer.clipAction(c); if (a === cur && !once) { a.timeScale = speed; return true; }
      a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = once; a.timeScale = speed; a.play();
      if (cur && cur !== a) a.crossFadeFrom(cur, fade, false); cur = a; return true;
    },
    update(dt) { mixer.update(dt); },
    dispose() { mixer.stopAllAction(); mixer.uncacheRoot(root); root.removeFromParent(); },
  };
}
export function init(game) { game.anim = { ready, clips, makeDriver, loadCharacter }; return ready.then(() => game.anim); }
