// SwordSlash 27 RPG — gfx.js (graphics Helper A: lighting & shadows)
// -----------------------------------------------------------------------------------------------
// One real-time sun shadow, tuned for Quest (72 fps):
//  * renderer.shadowMap (PCF), ONE DirectionalLight shadow, 2048 map, ±20 m ortho frustum that
//    FOLLOWS the player (biased toward where they look) and is SNAPPED to whole shadow texels so
//    edges never shimmer while walking / turning.
//  * The sun is the DirectionalLight that world.js creates (world.lights.sun, or the first
//    DirectionalLight in world.group). gfx.js TAKES IT OVER after every `areaChanged`: it keeps
//    world.js's colour / intensity / direction but owns its position, target and shadow settings.
//    world.js: keep creating exactly one DirectionalLight per area (via lights()) and do not move it.
//  * Shadow policy (applied after `areaChanged`, and every 0.5 s to new objects such as enemies,
//    avatars, held weapons, loot):
//      - userData.castShadow / userData.receiveShadow (true/false) on a mesh ALWAYS win.
//        userData.shadowProxy = false on an InstancedMesh disables the near-set proxy below.
//      - unlit things (MeshBasic, ShaderMaterial, Points, Sprites, Lines) neither cast nor receive.
//      - transparent materials without alphaTest don't cast.
//      - huge meshes (bounding radius > 60 m: terrain, mountains, sky) and >40k-tri meshes only RECEIVE.
//      - tiny meshes (< 0.12 m) don't cast (draw-call savings).
//      - small meshes (< 1.2 m: props, rack weapons, enemy weapons) cast only within 7 m of the player
//        (also when userData.castShadow === true; userData.shadowAlways = true opts out of the gating).
//        Anything under game.rig (your hands + held weapon) always casts.
//      - InstancedMesh: small pieces (grass, pebbles, < 0.7 m) don't cast. Clusters that fit in the
//        shadow frustum (bound radius <= 22 m) cast directly. Big scattered sets (forest trees,
//        rocks over the whole map) do NOT cast themselves; instead gfx.js keeps a shadow-only
//        "near set" proxy (same geometry/material, on layer 10 which is enabled only during the shadow pass)
//        holding just the instances within ~26 m of the shadow centre, refilled when the player moves.
//  * 'fast' gfx setting (state.settings.gfx === 'fast'): [polish] 1024 shadow map (was: shadows off).
//  * Light mood per area: small multipliers on the world.js lights so sun-lit vs shaded areas read
//    (hemisphere fill is lowered a bit when shadows are on, so shadows aren't washed out).
//  * glowSprite(color, size) helper for cheap fake bloom (additive sprite, no post-processing).
// Exports init(game) -> api, update(dt). api: { setQuality('high'|'fast'), refresh(), glowSprite(), stats }
// -----------------------------------------------------------------------------------------------
import * as THREE from 'three';

const SHADOW_LAYER = 10;          // proxies live here: rendered only by the shadow camera
const HALF = 22;                  // shadow frustum half size (m) -> 2.1 cm texels at 2048
const MAP_HIGH = 2048;
const SUN_DIST = 70;              // light distance from the shadow centre along the sun direction
const PROXY_R = 30;               // near-set radius around the shadow centre
const PROXY_CAP = 160;            // max instances per proxy
const SWEEP_EVERY = 0.5;          // s, classify new objects
const SMALL_R = 1.2;              // meshes smaller than this (m) only cast when near the player...
const SMALL_NEAR = 7;             // ...within this distance (shop racks, props, enemy weapons): saves shadow-pass draw calls

// per-area mood: multipliers on what world.js sets (sun, hemi when shadows on), + shadow bias tweaks
// [polish] + optional overrides: sunCol (sun colour), hemiSky/hemiGround, fill [colour, intensity, dir] = the second,
// shadowless "bounce/sky" light (one persistent DirectionalLight in the scene, so the light count never changes
// between areas -> no shader recompiles), fog [colour, near, far] (keep it close to the sky horizon), exposure.
const MOOD = {
  // warm late-evening town: low amber sun, cool blue sky fill from the opposite side, warm haze
  hub:    { sun: 1.06, hemi: 0.80, sunCol: '#ffb36e', hemiSky: '#a6b6d4', hemiGround: '#6e5038', fill: ['#7d93c4', 0.42, [0.6, 0.35, -0.75]], fog: ['#d6a07c', 48, 250], exposure: 0.97 },
  // forest daylight: neutral-warm sun, soft blue-green skylight
  floor1: { sun: 1.08, hemi: 0.74, fill: ['#9cb4d8', 0.30, [-0.5, 0.45, 0.6]], exposure: 1.0 },
  // volcanic canyon: lava bounce from below/front so backlit rock doesn't go black, ash haze
  floor2: { sun: 1.06, hemi: 0.70, fill: ['#ff7038', 0.55, [0.3, -0.15, 0.9]], exposure: 1.22 },
  // snowfield: sun warm-white, cold sky fill (snow already bright -> keep exposure low)
  floor3: { sun: 1.02, hemi: 0.70, fill: ['#9ab8f0', 0.30, [-0.35, 0.5, 0.7]], exposure: 0.9 },
  // overcast marsh: flat greenish skylight, dim sun, thick low mist
  floor4: { sun: 0.95, hemi: 0.72, fill: ['#a6bfae', 0.32, [-0.45, 0.5, 0.6]], exposure: 1.06 },
  // storm bastion: cold moonish key, blue-grey fill (world.js adds lightning flashes on top)
  floor5: { sun: 1.0, hemi: 0.72, fill: ['#8495c0', 0.36, [0.35, 0.45, 0.6]], exposure: 1.14 },
  duel:   { sun: 1.10, hemi: 0.92, fill: ['#7d93c4', 0.32, [0.6, 0.35, -0.75]] },
};
const MAP_FAST = 1024;            // [polish] spec: 2048 shadow map on 'high', 1024 on 'fast' (shadows stay on)

let G = null, renderer = null, scene = null;
let sun = null, hemi = null, baseSun = 1, baseHemi = 1, sunDir = new THREE.Vector3(0.5, 0.7, -0.5).normalize();
let quality = 'high', applied = null;
let fill = null;                 // [polish] persistent shadowless fill light
let sweepT = 0, version = 1, areaGroup = null;
const proxies = [];               // { proxy, mat, srcs[] }
const small = [];                 // distance-gated small casters
let smallT = 0;
const _c = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3(), _s = new THREE.Vector3();
const _m2 = new THREE.Matrix4(), _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _sc = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
let lastCx = 1e9, lastCz = 1e9;
const stats = { casters: 0, receivers: 0, proxies: 0, proxyInstances: 0 };

export function init(game) {
  G = game; renderer = game.renderer; scene = game.scene;
  renderer.shadowMap.enabled = false;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // hardware-filtered PCF: soft enough at 2 cm texels, cheaper than PCFSoft on Quest
  renderer.shadowMap.autoUpdate = true;
  // three's shadow pass tests object layers against the MAIN camera, not the shadow camera.
  // The main render list is built before the shadow pass, so enabling SHADOW_LAYER on the camera only
  // while the shadow map renders makes proxies shadow-only (zero cost in the eye passes).
  const sm = renderer.shadowMap, origRender = sm.render;
  sm.render = function (lights, sc, cam) {
    const had = cam.layers.isEnabled(SHADOW_LAYER);
    if (!had) cam.layers.enable(SHADOW_LAYER);
    try { origRender.call(this, lights, sc, cam); } finally { if (!had) cam.layers.disable(SHADOW_LAYER); }
  };
  // [polish] one persistent fill light (shadowless): constant light count across areas, intensity/colour per MOOD
  fill = new THREE.DirectionalLight(0x8899cc, 0); fill.name = 'gfxFill'; fill.castShadow = false;
  fill.position.set(0.6, 0.35, -0.75); scene.add(fill); scene.add(fill.target);
  game.on('areaChanged', onArea);
  game.on('areaLeaving', clearProxies);
  const api = { update, setQuality, refresh: () => onArea({}), glowSprite, stats, get sun() { return sun; } };
  game.gfx = api;
  return api;
}

function wantQuality() { return G?.state?.settings?.gfx === 'fast' ? 'fast' : 'high'; }

function setQuality(q) {
  quality = q === 'fast' ? 'fast' : 'high';
  const size = quality === 'high' ? MAP_HIGH : MAP_FAST;   // [polish] fast keeps shadows at 1024 (spec section 3)
  renderer.shadowMap.enabled = true;
  if (sun) {
    sun.castShadow = true;
    if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); sun.shadow.map?.dispose(); sun.shadow.map = null; }
  }
  for (const p of proxies) p.proxy.visible = p.proxy.count > 0;
  applyMood();
  applied = quality;
  // lights hash changes when castShadow toggles -> three recompiles affected programs by itself
}

/* ---------------- take over the world's lights ---------------- */
function findLights() {
  sun = null; hemi = null;
  const w = G.world;
  if (w?.lights?.sun?.isDirectionalLight) sun = w.lights.sun;
  if (w?.lights?.hemi?.isHemisphereLight) hemi = w.lights.hemi;
  const root = w?.group || scene;
  if (!sun || !hemi) root.traverse((o) => { if (!sun && o.isDirectionalLight) sun = o; if (!hemi && o.isHemisphereLight) hemi = o; });
  if (!sun) {   // world made none: make our own so shadows still work
    sun = new THREE.DirectionalLight(0xfff0d8, 2.2); sun.position.set(30, 50, -25);
    (w?.group || scene).add(sun);
  }
  if (!sun.target.parent) sun.parent.add(sun.target);
  // direction from world.js (position relative to its target)
  sunDir.copy(sun.position).sub(sun.target.position);
  if (sunDir.lengthSq() < 1e-6) sunDir.set(0.5, 0.7, -0.5);
  sunDir.normalize();
  if (sunDir.y < 0.12) { sunDir.y = 0.12; sunDir.normalize(); }   // keep shadows from stretching to infinity
  baseSun = sun.intensity; baseHemi = hemi ? hemi.intensity : 0;

  const sh = sun.shadow;
  sh.mapSize.set(wantQuality() === 'fast' ? MAP_FAST : MAP_HIGH, wantQuality() === 'fast' ? MAP_FAST : MAP_HIGH);   // [polish]
  const cam = sh.camera;
  cam.left = -HALF; cam.right = HALF; cam.top = HALF; cam.bottom = -HALF;
  cam.near = 1; cam.far = SUN_DIST + 60;
  cam.updateProjectionMatrix();
  sh.bias = -0.0004;
  sh.normalBias = 0.035;
  sh.radius = 1.6;   // [polish] slightly softer PCF penumbra (same 4-tap cost)
  sh.autoUpdate = true;
  sun.castShadow = true;
}

const _col = new THREE.Color();
function applyMood() {
  if (!sun) return;
  const m = MOOD[G.area] || MOOD.hub;
  // [polish] shadows are on in both qualities now -> always apply the shadow-tuned multipliers
  if (m.sunCol) sun.color.set(m.sunCol);
  sun.intensity = baseSun * m.sun;
  if (hemi) {
    hemi.intensity = baseHemi * m.hemi;
    if (m.hemiSky) hemi.color.set(m.hemiSky);
    if (m.hemiGround) hemi.groundColor.set(m.hemiGround);
  }
  if (fill) {
    const f = m.fill;
    if (f) { fill.color.set(f[0]); fill.intensity = f[1]; fill.position.set(f[2][0], f[2][1], f[2][2]).normalize().multiplyScalar(10); fill.target.position.set(0, 0, 0); }
    else fill.intensity = 0;
    fill.updateMatrixWorld(); fill.target.updateMatrixWorld();
  }
  if (m.fog && scene.fog) { scene.fog.color.set(m.fog[0]); scene.fog.near = m.fog[1]; scene.fog.far = m.fog[2]; if (scene.background?.isColor) scene.background.copy(_col.set(m.fog[0])); }
  if (m.exposure) renderer.toneMappingExposure = m.exposure;
}

/* ---------------- shadow policy ---------------- */
function firstMat(o) { return Array.isArray(o.material) ? o.material[0] : o.material; }
function isLit(mat) {
  return !!mat && (mat.isMeshStandardMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial || mat.isMeshToonMaterial);
}
function worldScale(o) { o.getWorldScale(_sc); return Math.max(Math.abs(_sc.x), Math.abs(_sc.y), Math.abs(_sc.z)); }

function underRig(o) { for (let p = o; p; p = p.parent) if (p === G.rig) return true; return false; }
function inScene(o) { let p = o; while (p.parent) p = p.parent; return p === scene; }

function classify(o, isStatic) {
  o.userData._gfxV = version;
  if (!o.isMesh) return;
  const ud = o.userData, mat = firstMat(o);
  const lit = isLit(mat);
  let receive = lit, cast = lit && !(mat.transparent && !(mat.alphaTest > 0));
  if (lit && mat.colorWrite === false) cast = receive = false;
  const g = o.geometry;
  if (cast && g) {
    if (!g.boundingSphere) g.computeBoundingSphere();
    const s = worldScale(o);
    const geoR = (g.boundingSphere?.radius || 0) * s;
    const tris = (g.index ? g.index.count : (g.attributes.position?.count || 0)) / 3;
    if (o.isInstancedMesh) {
      if (!o.boundingSphere) o.computeBoundingSphere?.();
      const setR = (o.boundingSphere?.radius || geoR) * s;
      if (geoR < 0.7) cast = false;
      else if (setR > 22) {
        cast = false;
        if (isStatic && ud.shadowProxy !== false && ud.castShadow !== false) makeProxy(o);
      }
      if (tris * Math.min(o.count, PROXY_CAP) > 120000) cast = false;
    } else {
      if (geoR > 60 || tris > 40000 || o.name === 'terrain' || o.name === 'sky') cast = false;
      else if (geoR < 0.12 && !o.isSkinnedMesh) cast = false;
    }
  }
  if (ud.castShadow === true || ud.castShadow === false) cast = ud.castShadow;
  if (ud.receiveShadow === true || ud.receiveShadow === false) receive = ud.receiveShadow;
  if (cast && !o.isSkinnedMesh && !o.isInstancedMesh && !ud.shadowAlways && g?.boundingSphere && g.boundingSphere.radius * worldScale(o) < SMALL_R && !underRig(o)) {
    if (!ud._gfxSmall) { ud._gfxSmall = true; small.push(o); }
    cast = false; ud._gfxWantCast = true;   // updateSmall() switches it on when near
  } else ud._gfxWantCast = false;
  o.castShadow = cast; o.receiveShadow = receive;
  if (cast) stats.casters++; if (receive) stats.receivers++;
}

function sweep(root, isStatic, force) {
  root.traverse((o) => {
    if (o.userData._gfxProxy) return;
    if (!force && o.userData._gfxV === version) return;
    classify(o, isStatic);
  });
}

/* ---------------- shadow-only near-set proxies for big scattered instanced sets ---------------- */
// one proxy per (geometry, material): all chunks of the same tree/rock type share one shadow draw call
function makeProxy(src) {
  if (src.userData._gfxHasProxy === version) return;
  src.userData._gfxHasProxy = version;
  const mat = firstMat(src);
  let p = proxies.find((q) => q.proxy.geometry === src.geometry && q.mat === mat);
  if (!p) {
    const proxy = new THREE.InstancedMesh(src.geometry, src.material, PROXY_CAP);
    proxy.userData._gfxProxy = true; proxy.userData._gfxV = version;
    proxy.layers.set(SHADOW_LAYER);
    proxy.castShadow = true; proxy.receiveShadow = false;
    proxy.frustumCulled = false;
    proxy.count = 0; proxy.visible = false;
    proxy.matrixAutoUpdate = false;   // identity: instance matrices are written in world space
    proxy.name = 'gfxShadowProxy';
    scene.add(proxy);
    p = { proxy, mat, srcs: [] };
    proxies.push(p);
  }
  src.updateWorldMatrix(true, false);
  p.srcs.push(src);
  stats.proxies = proxies.length;
}
function clearProxies() {
  for (const p of proxies) { scene.remove(p.proxy); p.proxy.dispose?.(); }   // InstancedMesh.dispose only frees its own attributes, not shared geometry/material
  proxies.length = 0; stats.proxies = 0; lastCx = lastCz = 1e9;
}
function refillProxies(cx, cz) {
  let total = 0;
  const r2 = PROXY_R * PROXY_R;
  for (const p of proxies) {
    const proxy = p.proxy, out = proxy.instanceMatrix.array, cap = proxy.instanceMatrix.count;
    let k = 0;
    for (const src of p.srcs) {
      if (!src.parent || k >= cap) continue;
      const a = src.instanceMatrix.array, n = src.count;
      _m.copy(src.matrixWorld);
      const mw = _m.elements;
      for (let i = 0; i < n && k < cap; i++) {
        const o = i * 16, lx = a[o + 12], ly = a[o + 13], lz = a[o + 14];
        const wx = mw[0] * lx + mw[4] * ly + mw[8] * lz + mw[12];
        const wz = mw[2] * lx + mw[6] * ly + mw[10] * lz + mw[14];
        const dx = wx - cx, dz = wz - cz;
        if (dx * dx + dz * dz > r2) continue;
        if (a[o] === 0 && a[o + 5] === 0 && a[o + 10] === 0) continue;   // hidden (zero-scaled) instance
        // world instance matrix = src.matrixWorld * instanceMatrix
        _m2.fromArray(a, o).premultiply(_m); _m2.toArray(out, k * 16);
        k++;
      }
    }
    proxy.count = k; proxy.instanceMatrix.needsUpdate = true; proxy.visible = k > 0;
    total += k;
  }
  stats.proxyInstances = total;
}
function updateSmall(px, pz) {
  const r2 = SMALL_NEAR * SMALL_NEAR;
  for (let i = small.length - 1; i >= 0; i--) {
    const o = small[i];
    if (!inScene(o)) { o.userData._gfxSmall = false; small[i] = small[small.length - 1]; small.pop(); continue; }
    if (!o.userData._gfxWantCast) { o.castShadow = false; continue; }
    const e = o.matrixWorld.elements, dx = e[12] - px, dz = e[14] - pz;
    o.castShadow = dx * dx + dz * dz < r2;
  }
}

/* ---------------- area change ---------------- */
function onArea() {
  version++;
  clearProxies();
  for (const o of small) o.userData._gfxSmall = false; small.length = 0;
  stats.casters = stats.receivers = 0;
  findLights();
  areaGroup = G.world?.group || null;
  if (areaGroup) sweep(areaGroup, true, true);
  // everything else in the scene (rig, hands, enemies, avatars...) as dynamic
  for (const c of scene.children) if (c !== areaGroup && !c.userData._gfxProxy) sweep(c, false, true);
  quality = wantQuality();
  setQuality(quality);
  lastCx = lastCz = 1e9; smallT = 0;
  update(0);
}

/* ---------------- per frame: follow the player with texel snapping ---------------- */
export function update(dt) {
  if (!G || !sun) return;
  const q = wantQuality(); if (q !== applied) setQuality(q);
  // classify objects that appeared since the last sweep (enemies, loot, avatars, weapons)
  sweepT -= dt;
  if (sweepT <= 0) {
    sweepT = SWEEP_EVERY;
    for (const c of scene.children) if (!c.userData._gfxProxy) sweep(c, c === areaGroup, false);
  }

  G.camera.getWorldPosition(_c);
  smallT -= dt;
  if (smallT <= 0) { smallT = 0.25; updateSmall(_c.x, _c.z); }

  // centre: head position pushed ~6 m toward where the player looks (more shadow where it matters)
  const cam = G.camera;   // in XR three copies the headset pose into the user camera
  cam.getWorldPosition(_c);
  cam.getWorldDirection(_f); _f.y = 0;
  if (_f.lengthSq() > 1e-6) _f.normalize().multiplyScalar(HALF * 0.4); _c.add(_f);
  const gh = G.world?.heightAt ? G.world.heightAt(_c.x, _c.z) : _c.y - 1.6;
  if (Number.isFinite(gh)) _c.y = gh + 1;

  // texel snapping in the light's view basis (same basis three's lookAt builds for the shadow camera)
  _r.crossVectors(UP, sunDir); if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0); _r.normalize();
  _u.crossVectors(sunDir, _r).normalize();
  const texel = (2 * HALF) / sun.shadow.mapSize.x;
  const cu = Math.round(_c.dot(_r) / texel) * texel;
  const cv = Math.round(_c.dot(_u) / texel) * texel;
  const cw = _c.dot(sunDir);
  _s.copy(_r).multiplyScalar(cu).addScaledVector(_u, cv).addScaledVector(sunDir, cw);

  // light + target live in the world group (identity transform); convert just in case
  const parent = sun.parent;
  _p.copy(_s);
  if (parent && parent !== scene) { parent.updateWorldMatrix(true, false); _m.copy(parent.matrixWorld).invert(); _p.applyMatrix4(_m); }
  sun.target.position.copy(_p);
  sun.position.copy(_p).addScaledVector(sunDir, SUN_DIST);
  sun.target.updateMatrixWorld(); sun.updateMatrixWorld();

  // near-set proxies: refill when the centre moved > 3 m
  if (proxies.length) {
    const dx = _s.x - lastCx, dz = _s.z - lastCz;
    if (dx * dx + dz * dz > 9) { lastCx = _s.x; lastCz = _s.z; refillProxies(_s.x, _s.z); }
  }
}

/* ---------------- cheap fake bloom ---------------- */
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}
// additive halo sprite (1 draw call, no post-processing). Caller adds it to the scene and disposes the material.
export function glowSprite(color = 0xffa040, size = 1, opacity = 0.8) {
  const mat = new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, toneMapped: false });
  const s = new THREE.Sprite(mat); s.scale.setScalar(size); s.userData.castShadow = false; s.userData.receiveShadow = false;
  return s;
}
