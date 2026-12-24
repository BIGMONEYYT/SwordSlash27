// animals.js — [anim] premade, rigged animals (deer / pig / bear) with real animation clips and an AnimationMixer each.
//   load() -> Promise<bool>           loads assets/anim/{deer,pig,bear}.glb once (safe to call many times)
//   loaded(kind) -> bool
//   buildAnimal('stag'|'doe'|'pig'|'bear', {windup, scale}) -> creature (same shape as models.buildEnemy):
//     { root, mesh, kind, height, radius, durations, hitTimes, windup, walkSpeed, runSpeed, anim, busy,
//       setAnim(name), setMoveSpeed(v), update(dt), capsules(), flash(k), lookAt(p|null), setLod(everyNthFrame), dispose() }   null if not loaded
//   Anims: idle idle2 eat walk run jump attack strike hit die (+ swipe for the bear; 'attack' picks bite or swipe by itself).
//   Creatures face +Z. Walk / run playback follows setMoveSpeed() so planted feet match the ground; turning (root.rotation.y)
//   bends the spine and neck into the turn and makes a standing animal step. Bodies are CC0: see assets/anim/CREDITS.md.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import * as M from './models.js';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
// [vis] coat of the premade animals: dark back, paler belly, blotches; the moss bear carries real moss on its back and shoulders
const COAT = { bear: { mott: 0.35, f: 4, back: 0.15, belly: 0.25, top: [0.62, 1.25, 0.4], topAt: 0.62 }, pig: { mott: 0.16, f: 7, belly: 0.05 }, deer: { mott: 0.16, f: 8, back: 0.25 } };
const BASE = new URL('../assets/anim/', import.meta.url).href;
// capsules: [bone, a, b, r, part] in body space (metres, rest pose)
const DEER = {
  file: 'deer', height: 1.45, radius: 0.5, windup: 0.6, attacks: ['attack'], spine: ['Torso2', 0.5], neck: ['Neck1', 0.6], head: 'Head', headK: 0.7,
  caps: [['Back', [0, 1.06, -0.62], [0, 1.02, 0.0], 0.27, 'body'], ['Torso3', [0, 1.02, 0.0], [0, 1.08, 0.5], 0.27, 'body'], ['Neck2', [0, 1.3, 0.68], [0, 1.72, 0.95], 0.13, 'body'],
    ['Head', [0, 1.8, 0.98], [0, 1.72, 1.3], 0.12, 'head'], ['FrontUpperLegL', [0.17, 0.95, 0.52], [0.17, 0.1, 0.52], 0.08, 'leg'], ['FrontUpperLegR', [-0.17, 0.95, 0.52], [-0.17, 0.1, 0.52], 0.08, 'leg'],
    ['BackLegL', [0.18, 1.0, -0.47], [0.18, 0.1, -0.74], 0.1, 'leg'], ['BackLegR', [-0.18, 1.0, -0.47], [-0.18, 0.1, -0.74], 0.1, 'leg']],
};
const quadCaps = (body, neck, head, legs) => [['pelvis', ...body[0], 'body'], ['chest', ...body[1], 'body'], ['neck', ...neck, 'body'], ['head', ...head, 'head'],
  ...['FL', 'FR', 'BL', 'BR'].map((k) => { const s = k[1] === 'L' ? 1 : -1, l = legs[k[0]]; return ['th' + k, [s * l[0], l[1], l[2]], [s * l[0], 0.08, l[3]], l[4], 'leg']; })];
const KINDS = {
  stag: { ...DEER, scale: 1 },
  doe: { ...DEER, scale: 0.84, noHorns: true, tint: [1.16, 1.12, 1.04] },
  pig: { file: 'pig', scale: 1, height: 0.8, radius: 0.4, windup: 0.6, attacks: ['headbutt'], spine: ['chest', 0.45], neck: ['neck', 0.45], head: 'head', headK: 0.5,
    caps: quadCaps([[[0, 0.48, -0.5], [0, 0.46, -0.1], 0.26], [[0, 0.46, -0.1], [0, 0.46, 0.25], 0.25]], [[0, 0.46, 0.25], [0, 0.48, 0.45], 0.2], [[0, 0.48, 0.5], [0, 0.42, 0.78], 0.12], { F: [0.18, 0.35, 0.25, 0.27, 0.08], B: [0.17, 0.38, -0.5, -0.57, 0.1] }) },
  bear: { file: 'bear', scale: 1, height: 1.4, radius: 0.75, windup: 0.9, attacks: ['swipe', 'attack', 'swipe'], spine: ['chest', 0.5], neck: ['neck', 0.4], head: 'head', headK: 0.6,
    caps: quadCaps([[[0, 0.92, -0.6], [0, 0.88, 0.0], 0.42], [[0, 0.88, 0.0], [0, 0.92, 0.45], 0.4]], [[0, 0.88, 0.55], [0, 0.82, 0.9], 0.28], [[0, 0.76, 1.05], [0, 0.6, 1.36], 0.17], { F: [0.29, 0.85, 0.48, 0.4, 0.16], B: [0.29, 0.8, -0.6, -0.68, 0.19] }) },
};
const SRC = {};          // file -> { scene, clips:{name:AnimationClip}, meta, geos:{} }
let loading = null;

function prep(gltf, file) {
  const scene = gltf.scene; let mesh = null; scene.traverse((o) => { if (o.isSkinnedMesh) mesh = o; });
  const g = mesh.geometry, n = g.attributes.position.count, sr = g.attributes._sr;
  // attributes the game's creature shader expects
  const surf = new Float32Array(n), pbr = new Float32Array(n * 2), col = new Float32Array(n * 3), c = g.attributes.color;
  for (let i = 0; i < n; i++) { surf[i] = sr.getX(i); pbr[i * 2] = sr.getY(i); col[i * 3] = c.getX(i); col[i * 3 + 1] = c.getY(i); col[i * 3 + 2] = c.getZ(i); }
  const ct = COAT[file], P = g.attributes.position, N = g.attributes.normal;
  if (ct && N && M.coatAt) for (let i = 0; i < n; i++) if (surf[i] === 2 || (file === 'pig' && surf[i] === 1)) { const m = M.coatAt(ct, P.getX(i), P.getY(i), P.getZ(i), N.getY(i)), hair = file === 'bear' ? 1.5 : 1; for (let k = 0; k < 3; k++) col[i * 3 + k] *= m[k] * hair; }   // [vis]
  g.deleteAttribute('_sr'); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('surf', new THREE.BufferAttribute(surf, 1));
  g.setAttribute('pbr', new THREE.BufferAttribute(pbr, 2)); g.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(n), 1)); g.userData.shared = true;
  const clips = {}; for (const a of gltf.animations) clips[a.name] = a;
  const rec = { scene, clips, meta: scene.userData.clips || {}, geos: { full: g }, hornStart: mesh.userData.hornStart ?? null, lie: 0 };
  // how far the finished death pose has to be lifted so the body rests on the ground instead of sinking in
  if (clips.die) {
    const mx = new THREE.AnimationMixer(scene), a = mx.clipAction(clips.die); a.play(); a.time = clips.die.duration * 0.9999; mx.update(0); scene.updateMatrixWorld(true); mesh.skeleton.update();
    const v = new V3(), ys = []; const end = rec.hornStart ?? g.index.count;
    for (let i = 0; i < end; i += 5) { v.fromBufferAttribute(g.attributes.position, g.index.getX(i)); mesh.applyBoneTransform(g.index.getX(i), v); v.applyMatrix4(mesh.matrixWorld); ys.push(v.y); }
    ys.sort((p, q) => p - q); const lo = ys[Math.floor(ys.length * 0.12)];   // ignore a few low verts (ears, tucked legs)
    rec.lie = clamp(-lo, -0.4, 0.8); mx.stopAllAction(); mx.uncacheRoot(scene);
  }
  SRC[file] = rec;
}
export function load() {
  if (loading) return loading;
  const L = new GLTFLoader();
  loading = Promise.all(['deer', 'pig', 'bear'].map((f) => L.loadAsync(BASE + f + '.glb').then((g) => prep(g, f)).catch((e) => console.warn('[animals]', f, e?.message || e)))).then(() => Object.keys(SRC).length === 3);
  return loading;
}
export function loaded(kind) { return !!SRC[KINDS[kind]?.file]; }

function geoFor(src, K, kind) {
  if (!K.noHorns && !K.tint) return src.geos.full;
  if (src.geos[kind]) return src.geos[kind];
  const g = new THREE.BufferGeometry(), f = src.geos.full;
  for (const k in f.attributes) g.setAttribute(k, f.attributes[k]);
  g.setIndex(f.index);
  if (K.noHorns && src.hornStart != null) g.setIndex(new THREE.BufferAttribute(f.index.array.slice(0, src.hornStart), 1));
  if (K.tint) { const a = f.attributes.color.array.slice(); for (let i = 0; i < a.length; i++) a[i] *= K.tint[i % 3]; g.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
  g.userData.shared = true; return (src.geos[kind] = g);
}

const _q = new Q4(), _q2 = new Q4(), _r = new Q4(), _v = new V3(), _up = new V3(0, 1, 0), _s = new V3(), _m = new THREE.Matrix4();
export function buildAnimal(kind, opts = {}) {
  const K = KINDS[kind], src = K && SRC[K.file]; if (!src) return null;
  const root = new THREE.Group(); root.name = 'animal:' + kind;
  const body = SkeletonUtils.clone(src.scene); const S = K.scale * (opts.scale || 1); body.scale.setScalar(S); root.add(body);
  let mesh = null; const bones = {}; body.traverse((o) => { if (o.isSkinnedMesh) mesh = o; else if (o.isBone) bones[o.name] = o; });
  mesh.geometry = geoFor(src, K, kind); const mat = mesh.material = M.creatureMat(1);
  mesh.castShadow = mesh.receiveShadow = true; mesh.userData.castShadow = mesh.userData.receiveShadow = true;
  mesh.boundingSphere = new THREE.Sphere(new V3(0, K.height * 0.6, 0), 2.1);          // generous, so three.js never re-scans every vertex
  const mixer = new THREE.AnimationMixer(body), acts = {};
  const act = (n) => { let a = acts[n]; if (!a && src.clips[n]) { a = mixer.clipAction(src.clips[n]); a.play(); a.enabled = false; acts[n] = { a, w: 0, t: 0, dur: src.clips[n].duration }; a = acts[n]; } return a; };
  const meta = src.meta, vWalk = (meta.walk?.speed || 1) * S, vRun = (meta.run?.speed || 4) * S;
  const wu = opts.windup ?? K.windup;
  const durations = { attack: wu + 0.7, swipe: wu + 0.8, hit: 0.5, die: src.clips.die.duration, jump: src.clips.jump.duration };
  const hitTimes = { attack: wu + 0.08, swipe: wu + 0.08 };
  const caps = K.caps.map(([b, a, c, r, part]) => { const i = mesh.skeleton.bones.indexOf(bones[b]); return { a: new V3(), b: new V3(), r: r * S, part, bone: bones[b], inv: mesh.skeleton.boneInverses[i], la: new V3(...a), lb: new V3(...c) }; });
  const ONE = new Set(['attack', 'headbutt', 'swipe', 'jump', 'die', 'hit_l', 'hit_r']);
  const st = { anim: 'idle', one: null, ot: 0, speed: null, sp: 0, gait: 0, move: 0, phase: Math.random(), idleT: Math.random() * 3, yaw: null, turn: 0, atk: 0, hit: 0, flash: 0, look: null, lookY: 0, dieK: 0, lod: 1, skip: 0, acc: 0, rest: 'idle' };
  // attack clip time: wind-up is stretched to the telegraph, the strike itself plays at full speed
  function atkTime(name, t) { const c = meta[name]?.contact ?? 0.4, pre = Math.max(0.05, c - 0.14); return t < wu ? pre * ease(t / wu) * 0.999 : t < wu + 0.08 ? pre + (c - pre) * ((t - wu) / 0.08) : c + (t - wu - 0.08); }
  function start(name, t = 0) { const a = act(name); if (!a) return; st.one = name; st.ot = t; }
  const isAtk = () => st.one && K.attacks.includes(st.one);
  const self = {
    root, mesh, kind, height: K.height * S, radius: K.radius * S, weapon: null, windup: wu, durations, hitTimes, bones, walkSpeed: vWalk, runSpeed: vRun,
    get anim() { return st.anim; }, get busy() { return !!st.one; },
    setAnim(name, t) {
      if (st.anim === 'die' && name === 'die') return;
      if (name === st.anim && t == null && !(name === 'hit' || name === 'jump')) return;
      const was = st.anim; st.anim = name;
      if (name === 'attack' || name === 'attack2' || name === 'swipe') { st.atk++; start(name === 'swipe' && src.clips.swipe ? 'swipe' : K.attacks[st.atk % K.attacks.length], t || 0); }
      else if (name === 'strike') { if (isAtk()) st.ot = Math.max(st.ot, wu); else { st.atk++; start(K.attacks[st.atk % K.attacks.length], wu); } }
      else if (name === 'hit') { st.hit++; start(st.hit % 2 ? 'hit_l' : 'hit_r', 0.03); }
      else if (name === 'jump') start('jump');
      else if (name === 'die') { start('die'); st.dieK = 0; }
      else { if (was === 'die') st.one = null; if (st.one && !isAtk() && st.one !== 'jump') st.one = null; if (isAtk() && st.ot < wu) st.one = null; st.rest = name === 'eat' ? 'eat' : name === 'idle2' ? 'idle2' : 'idle'; }
    },
    setMoveSpeed(v) { st.speed = v; },
    setLod(n) { st.lod = Math.max(1, n | 0); },
    flash(k = 1) { st.flash = Math.max(st.flash, k); },
    lookAt(p) { st.look = p ? (st.look || new V3()).copy(p) : null; },
    update(dt) {
      st.acc += dt; if (st.lod > 1 && ++st.skip < st.lod) return; dt = st.acc; st.acc = 0; st.skip = 0;
      // ---- turning
      const y = root.rotation.y; if (st.yaw == null) st.yaw = y; let dy = y - st.yaw; dy -= Math.round(dy / (Math.PI * 2)) * Math.PI * 2; st.yaw = y;
      const rate = dt > 1e-4 ? clamp(dy / dt, -5, 5) : 0; st.turn += (rate - st.turn) * Math.min(1, dt * 7);
      // ---- one-shot (attack / hit / jump / die)
      let ow = 0;
      if (st.one) {
        st.ot += dt; const a = act(st.one), atk = isAtk();
        const ct = atk ? atkTime(st.one, st.ot) : st.ot; a.t = Math.min(a.dur * 0.9999, ct);
        if (st.one === 'die') { ow = 1; st.dieK = ease(st.ot / a.dur); }
        else if (ct >= a.dur - (st.one === 'jump' ? 0.18 : 0.28)) { st.one = null; if (['jump', 'hit', 'strike'].includes(st.anim)) st.anim = 'idle'; }
        else ow = 1;
      } else st.dieK = Math.max(0, st.dieK - dt * 3);
      // ---- locomotion: idle <-> walk <-> run by real speed, walk + run share one phase so legs never fight
      const an = st.anim, wants = an === 'run' ? vRun * 0.8 : an === 'walk' ? vWalk : 0;
      let sp = st.speed == null ? wants : st.speed; sp = Math.max(sp, Math.abs(st.turn) * 0.3 * K.height * S);          // stepping while turning on the spot
      st.sp += (sp - st.sp) * Math.min(1, dt * 9);
      const mv = ease((st.sp - 0.06) / (vWalk * 0.45)), lo = vWalk * 1.35, hi = Math.max(lo + 0.3, vRun * 0.5), gt = ease((st.sp - lo) / (hi - lo));
      st.move += (mv - st.move) * Math.min(1, dt * 10); st.gait += (gt - st.gait) * Math.min(1, dt * 7);
      const W = act('walk'), R = act('run'), strW = vWalk * W.dur, strR = vRun * R.dur, stride = strW + (strR - strW) * st.gait;
      st.phase = (st.phase + dt * clamp(st.sp / stride, 0.25, 3.2 / (1 + st.gait * 0.2))) % 1;
      W.t = st.phase * W.dur; R.t = st.phase * R.dur;
      const I = act(st.rest) || act('idle'); st.idleT += dt;
      // ---- weights
      const fade = Math.min(1, dt / (st.one === 'die' ? 0.12 : isAtk() || st.one ? 0.13 : 0.24)); let sum = 0;
      for (const n in acts) {
        const a = acts[n]; let w = 0;
        if (ONE.has(n)) { w = n === st.one ? ow : 0; if (n !== st.one && a.w > 0) a.t = Math.min(a.dur * 0.9999, a.t + dt); }
        else { const f = 1 - ow; w = a === W ? f * st.move * (1 - st.gait) : a === R ? f * st.move * st.gait : a === I ? f * (1 - st.move) : 0; if (a !== W && a !== R) a.t = (st.idleT) % a.dur; }
        a.w += clamp(w - a.w, -fade, fade); sum += a.w;
      }
      for (const n in acts) { const a = acts[n], on = a.w > 0.002; a.a.enabled = on; if (on) { a.a.time = a.t; a.a.setEffectiveWeight(a.w / (sum || 1)); } }
      mixer.update(0);
      body.position.y = src.lie * S * st.dieK * (acts.die ? acts.die.w : 0);
      // ---- lean + bend into turns, look at things
      const lean = clamp(st.turn * 0.05 * Math.min(1.5, st.sp / vWalk), -0.16, 0.16) * (1 - st.dieK); body.rotation.z = -lean;
      root.updateMatrixWorld(true);
      if (!st.dieK) {
        const t = clamp(st.turn * 0.16, -0.5, 0.5); let ly = 0;
        if (st.look) { _v.copy(st.look); root.worldToLocal(_v); const a = Math.atan2(_v.x, _v.z); ly = Math.abs(a) < 2.1 ? clamp(a, -1.1, 1.1) : 0; }
        st.lookY += (ly - st.lookY) * Math.min(1, dt * 5);
        const lk = st.lookY * (st.rest === 'eat' && st.sp < 0.1 ? 0 : 1);
        if (Math.abs(t) + Math.abs(lk) > 0.01) { bend(bones[K.spine[0]], t * K.spine[1]); bend(bones[K.neck[0]], t * K.neck[1] + lk * (1 - K.headK) * 0.8); bend(bones[K.head], t * 0.4 + lk * K.headK * 0.8); }
      }
      if (st.flash > 0) { st.flash = Math.max(0, st.flash - dt * 5); mat.emissive.setRGB(st.flash * 0.9, st.flash * 0.75, st.flash * 0.6); }
    },
    capsules() { for (const c of caps) { _m.multiplyMatrices(c.bone.matrixWorld, c.inv); c.a.copy(c.la).applyMatrix4(_m); c.b.copy(c.lb).applyMatrix4(_m); } return caps; },
    dispose() { mixer.stopAllAction(); mixer.uncacheRoot(body); mesh.skeleton.dispose(); mat.dispose(); root.removeFromParent(); },
  };
  // rotate a bone about the animal's own up axis, whatever the bone's local axes are
  function bend(b, ang) {
    if (!b || Math.abs(ang) < 1e-3) return;
    b.parent.matrixWorld.decompose(_v, _q, _s); root.matrixWorld.decompose(_v, _q2, _s);
    _v.copy(_up).applyQuaternion(_q2).applyQuaternion(_q.invert()); _r.setFromAxisAngle(_v, ang); b.quaternion.premultiply(_r); b.updateMatrixWorld(true);
  }
  for (const n of ['idle', 'walk', 'run']) act(n); acts.idle.w = 1;
  self.update(0);
  return self;
}
export function init(game) { api.game = game; load(); return api; }
export const api = { load, loaded, buildAnimal, KINDS };
export default api;
