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
import { VIEW, indexLod, staticCasters } from './lod.js';   // [final]
// [final] Quest budget pass:
//  * everything static casts through ONE merged, position-only mesh (lod.js staticCasters) instead of a second draw of every material
//  * creatures/people: reduced meshes beyond LOD1/LOD2 metres and always in the shadow pass. The swap happens only while three renders
//    (scene.onBeforeRender/onAfterRender), so mesh.geometry is always the original for every other module.
//  * automatic quality: only in VR, if frames keep taking too long (see autoQuality). Never touches the player's saved setting.
//  * warm(): called behind the loading fade; builds this floor's creatures and draws everything once so nothing compiles or uploads mid-play.

// [perf] three r160's "PCF" shadow reads the packed shadow map 17 times for EVERY lit pixel (and compares by hand). Same softness with
// 4 reads: the graphics chip compares and blends 2x2 texels per read itself (sampler2DShadow on the shadow pass's own depth buffer).
{
  const C = THREE.ShaderChunk, sig = 'uniform sampler2D directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];';
  if (C.shadowmap_pars_fragment.includes(sig)) {
    C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace(sig, `uniform highp sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
float sunShadow( highp sampler2DShadow m, vec2 size, float bias, float r, vec4 c ) {
  if ( c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0 ) return 1.0;
  float z = c.z + bias; vec2 d = vec2( 0.62 * r ) / size;
  return 0.25 * ( texture( m, vec3( c.x - d.x, c.y - d.y * 0.4, z ) ) + texture( m, vec3( c.x + d.x * 0.4, c.y - d.y, z ) ) + texture( m, vec3( c.x + d.x, c.y + d.y * 0.4, z ) ) + texture( m, vec3( c.x - d.x * 0.4, c.y + d.y, z ) ) );
}`);
    for (const k of ['lights_fragment_begin', 'shadowmask_pars_fragment']) C[k] = C[k].replace('getShadow( directionalShadowMap[ i ]', 'sunShadow( directionalShadowMap[ i ]');
  }
}
// [perf] rough, non-metal surfaces (creatures, cloth, stone, wood): the blurry "reflection" is the ambient light that was just read, so don't read it twice more
THREE.ShaderChunk.lights_fragment_maps = THREE.ShaderChunk.lights_fragment_maps.replace('radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );', `if ( material.roughness > 0.72 && metalnessFactor < 0.2 ) radiance += iblIrradiance * RECIPROCAL_PI; else radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );`);
// [perf] creatures, instanced props and plain meshes each get their own shadow material. They shared one, so three had to work out which shader it
// needs again for every single monster part, every frame (the more monsters, the worse)
const depthSkin = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), depthInst = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
const SHADOW_LAYER = 10;          // proxies live here: rendered only by the shadow camera
let HALF = 22;                    // [final] automatic quality may lower it. shadow frustum half size (m) -> 2.1 cm texels at 2048
const MAP_HIGH = 1536;             // [perf] was 2048: the new blended reads are smooth enough at 2.9 cm texels, 44% fewer pixels to draw every frame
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
  hub:    { sun: 1.06, hemi: 1.02, sunCol: '#ffb36e', hemiSky: '#b0bcd4', hemiGround: '#8a6850', fill: ['#8c9cc4', 0.62, [0.6, 0.35, -0.75]], fog: ['#d6a07c', 48, 250], exposure: 0.97 },
  // forest daylight: neutral-warm sun, soft blue-green skylight
  floor1: { sun: 1.08, hemi: 1.0, hemiGround: '#8a8258', fill: ['#a8bcd8', 0.5, [-0.5, 0.45, 0.6]], exposure: 1.0 },
  // volcanic canyon: lava bounce from below/front so backlit rock doesn't go black, ash haze
  floor2: { sun: 1.06, hemi: 0.95, fill: ['#ff8048', 0.7, [0.3, 0.1, 0.9]], exposure: 1.34 },
  // snowfield: sun warm-white, cold sky fill (snow already bright -> keep exposure low)
  floor3: { sun: 1.02, hemi: 0.86, fill: ['#9ab8f0', 0.30, [-0.35, 0.5, 0.7]], exposure: 0.9 },
  // overcast marsh: flat greenish skylight, dim sun, thick low mist
  floor4: { sun: 1.05, hemi: 0.95, fill: ['#a6bfae', 0.32, [-0.45, 0.5, 0.6]], exposure: 1.06 },
  // storm bastion: cold moonish key, blue-grey fill (world.js adds lightning flashes on top)
  floor5: { sun: 1.1, hemi: 0.95, fill: ['#8495c0', 0.36, [0.35, 0.45, 0.6]], exposure: 1.14 },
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
    shadowSkins();   // [final]
    const had = cam.layers.isEnabled(SHADOW_LAYER);
    if (!had) cam.layers.enable(SHADOW_LAYER);
    const sh = sun?.shadow; if (sh) { if (!sh.map) makeShadowMap(sh); sh.map.texture = sh.map._col; }   // [perf]
    try { origRender.call(this, lights, sc, cam); } finally { if (sh?.map?.depthTexture) sh.map.texture = sh.map.depthTexture; /* lit materials read the depth buffer */ viewSkins(); if (!had) cam.layers.disable(SHADOW_LAYER); }
  };
  // [polish] one persistent fill light (shadowless): constant light count across areas, intensity/colour per MOOD
  fill = new THREE.DirectionalLight(0x8899cc, 0); fill.name = 'gfxFill'; fill.castShadow = false;
  fill.position.set(0.6, 0.35, -0.75); scene.add(fill); scene.add(fill.target);
  game.on('areaChanged', onArea);
  game.on('areaLeaving', clearProxies);
  scene.onBeforeRender = (r, s, cam) => swapSkins(cam); scene.onAfterRender = restoreSkins;   // [final]
  const api = { warm, resetAuto, get level() { return level; }, setLevel, update, setQuality, refresh: () => onArea({}), glowSprite, stats, get sun() { return sun; } };
  game.gfx = api;
  return api;
}

// [perf] shadow target with a depth texture the shaders can compare against
function makeShadowMap(sh) {
  const w = sh.mapSize.x, h = sh.mapSize.y, rt = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const d = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter;
  rt.depthTexture = d; rt.texture.name = 'sunShadow'; rt._col = rt.texture; sh.map = rt; sh.camera.updateProjectionMatrix();
}
function dropShadowMap(sh) { if (!sh?.map) return; if (sh.map._col) sh.map.texture = sh.map._col; sh.map.depthTexture?.dispose(); sh.map.dispose(); sh.map = null; }
function wantQuality() { return G?.state?.settings?.gfx === 'fast' ? 'fast' : 'high'; }

function setQuality(q) {
  quality = q === 'fast' ? 'fast' : 'high';
  const size = quality === 'high' && level === 0 ? MAP_HIGH : MAP_FAST;   // [polish] fast keeps shadows at 1024 (spec section 3)
  renderer.shadowMap.enabled = true;
  if (sun) {
    sun.castShadow = true;
    if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); dropShadowMap(sun.shadow); sun.shadow.needsUpdate = true; }
  }
  for (const p of proxies) p.proxy.visible = p.proxy.count > 0;
  applyMood();
  applied = quality;
  // lights hash changes when castShadow toggles -> three recompiles affected programs by itself
}

/* ---------------- take over the world's lights ---------------- */
function findLights() {
  const old = sun; sun = null; hemi = null;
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
  if (old && old !== sun) { dropShadowMap(old.shadow); old.dispose(); }   // [final] its shadow map (16 MB) stayed in graphics memory after every trip
  baseSun = sun.intensity; baseHemi = hemi ? hemi.intensity : 0;

  const sh = sun.shadow;
  { const sz = wantQuality() === 'fast' || level > 0 ? MAP_FAST : MAP_HIGH; sh.mapSize.set(sz, sz); }   // [polish]
  const cam = sh.camera;
  cam.left = -HALF; cam.right = HALF; cam.top = HALF; cam.bottom = -HALF;
  cam.near = 1; cam.far = SUN_DIST + 60;
  cam.updateProjectionMatrix();
  sh.bias = -0.0004;
  sh.normalBias = 0.035;
  sh.radius = 1.6;   // [polish] slightly softer PCF penumbra (same 4-tap cost)
  sh.autoUpdate = level < 2;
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
  if (o.isSkinnedMesh) { addSkin(o); if (!o.customDepthMaterial && !(firstMat(o)?.alphaTest > 0)) o.customDepthMaterial = depthSkin; }   // [final]
  const ud = o.userData, mat = firstMat(o);
  if (o.isInstancedMesh && !o.customDepthMaterial && !(mat?.alphaTest > 0)) o.customDepthMaterial = depthInst;   // [perf]
  if (!isStatic && !o.renderOrder && isLit(mat) && !mat.transparent) o.renderOrder = -1;   // [perf] hands, weapon and creatures first: what they cover is not shaded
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
      if (ud.lodView) cast = false;   // [final] draws of an instanced set: its hidden master feeds the shadow proxy
      else if (geoR < 0.7) cast = false;
      else if (setR > 22 || ud.lodMaster) {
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
  if (ud.lodMaster) cast = false;   // [final]
  const rs = ud.lodView ? ud.lodView.userData.receiveShadow : ud.receiveShadow;
  if (rs === true || rs === false) receive = rs;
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
  const mat = firstMat(src), geo = src.userData.shadowGeo || src.geometry;   // [final] reduced tree / rock in the shadow pass
  let p = proxies.find((q) => q.proxy.geometry === geo && q.mat === mat);
  if (!p) {
    const proxy = new THREE.InstancedMesh(geo, src.material, PROXY_CAP);
    proxy.userData._gfxProxy = true; proxy.userData._gfxV = version;
    proxy.layers.set(SHADOW_LAYER);
    proxy.castShadow = true; proxy.receiveShadow = false; if (!(mat.alphaTest > 0)) proxy.customDepthMaterial = depthInst;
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
  if (statics) { statics.dispose(); statics = null; }   // [final]
  proxies.length = 0; stats.proxies = 0; lastCx = lastCz = 1e9;
}
function refillProxies(cx, cz) {
  let total = 0;
  const PR = Math.min(PROXY_R, HALF + 8), r2 = PR * PR;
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

/* ---------------- [final] one merged caster for everything static ---------------- */
let statics = null, nKids = 0;
function mergeStatics() {
  if (statics) { statics.dispose(); statics = null; }
  const list = [];
  areaGroup.updateMatrixWorld(true);
  areaGroup.traverse((o) => {   // Batch meshes (world.js) never move: matrixAutoUpdate = false
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.matrixAutoUpdate || !(o.castShadow || o.userData._gfxWantCast) || Array.isArray(o.material) || o.material.alphaTest > 0 || o.userData.shadowAlways) return;
    list.push(o);
  });
  if (!list.length) return;
  _r.crossVectors(UP, sunDir); if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0); _r.normalize();
  statics = staticCasters(list, _r, SHADOW_LAYER); if (!statics) return;
  for (const o of list) { o.castShadow = false; o.userData._gfxWantCast = false; }
  for (const m of statics.meshes) scene.add(m);
  stats.staticTris = statics.tris;
}

/* ---------------- [final] reduced meshes for creatures / people ---------------- */
const skins = [], LOD1 = 9, LOD2 = 20;
function addSkin(o) {
  if (o.userData._gfxSkin || !o.geometry?.index || o.geometry.index.count < 3000) return;
  o.userData._gfxSkin = true; skins.push({ o, base: null, view: null, lv: 0, body: /^(player|remote)Body/.test(o.name) });
  if (o.boundingSphere === null && o.geometry.boundingSphere) { o.boundingSphere = o.geometry.boundingSphere.clone(); o.boundingSphere.radius *= 1.25; }   // saves skinning every vertex on the CPU at first sight
}
function lodsOf(g) { if (!g.userData._lod3) { g.userData._lod3 = [g, indexLod(g, 0.032), indexLod(g, 0.07), indexLod(g, 0.07, false)]; } return g.userData._lod3; }
function swapSkins() {
  for (let i = skins.length - 1; i >= 0; i--) {
    const s = skins[i], o = s.o;
    if (!o.parent || !inScene(o)) { o.userData._gfxSkin = false; skins[i] = skins[skins.length - 1]; skins.pop(); continue; }
    s.base = o.geometry; s.view = s.base; if (s.body || !o.visible) continue;
    const e = o.matrixWorld.elements, dx = e[12] - _c0.x, dz = e[14] - _c0.z, d = Math.sqrt(dx * dx + dz * dz) / (VIEW.k * Math.max(1, e[5]));
    s.lv = d > LOD2 + (s.lv === 2 ? -1 : 1) ? 2 : d > LOD1 + (s.lv >= 1 ? -0.7 : 0.7) ? 1 : 0;
    if (s.lv) o.geometry = s.view = lodsOf(s.base)[s.lv];
  }
}
function shadowSkins() { for (let i = 0; i < skins.length; i++) { const s = skins[i]; if (s.base && s.o.castShadow) s.o.geometry = lodsOf(s.base)[3]; } }
function viewSkins() { for (let i = 0; i < skins.length; i++) { const s = skins[i]; if (s.view) s.o.geometry = s.view; } }
function restoreSkins() { for (let i = 0; i < skins.length; i++) { const s = skins[i]; if (s.base) { s.o.geometry = s.base; s.base = s.view = null; } } }
const _c0 = new THREE.Vector3();

/* ---------------- [final] automatic quality (VR only) ---------------- */
// [perf] + picture resolution per level (asks the headset for a smaller viewport; ignored where unsupported)
const RES = [1, 0.88, 0.78]; let resNow = 1;
function applyRes() {
  if (resNow === RES[level]) return;
  try { const f = renderer.xr.getFrame?.(), pose = f?.getViewerPose(renderer.xr.getReferenceSpace()); if (!pose) return; for (const v of pose.views) v.requestViewportScale?.(RES[level]); resNow = RES[level]; } catch (e) { resNow = RES[level]; }
}
// level 0 = as set by the player; 1 = nearer LOD/grass + 1024 shadow map over a smaller area; 2 = nearer still + shadows every 2nd frame.
// Down after ~4 s of missed frames. Up again only after a long calm time, and that time doubles whenever going up turned out too much.
let level = 0, aT = 0, aN = 0, aSum = 0, calm = 0, needCalm = 60, lastUp = -1e9, slow = 0;
function setLevel(n) {
  n = Math.max(0, Math.min(2, n)); if (n === level) return; level = n;
  VIEW.k = [1, 0.75, 0.55][n]; HALF = [22, 16, 14][n];
  if (sun) { const c = sun.shadow.camera; c.left = -HALF; c.right = HALF; c.top = HALF; c.bottom = -HALF; c.updateProjectionMatrix(); sun.shadow.autoUpdate = n < 2; sun.shadow.needsUpdate = true; setQuality(wantQuality()); lastCx = 1e9; }
}
function resetAuto() { aT = 0; aN = 0; aSum = 0; }
function autoQuality() {
  const ses = renderer.xr.isPresenting ? renderer.xr.getSession() : null, now = performance.now(), d = now - aT; aT = now;
  if (ses) applyRes(); else resNow = 1;   // [perf]
  if (!ses || G.loading || ses.visibilityState !== 'visible' || d > 250) { aN = 0; aSum = 0; return; }   // menus, loading and pauses don't count
  aN++; aSum += d; if (aSum < 2000) return;
  const avg = aSum / aN, budget = 1000 / (ses.frameRate || 72); aN = 0; aSum = 0;
  if (avg > budget * 1.18) { calm = 0; if (++slow >= 2 && level < 2) { slow = 0; if (now - lastUp < 30000) needCalm = Math.min(900, needCalm * 2); setLevel(level + 1); } }
  else if (avg < budget * 1.05) { slow = 0; calm += 2; if (level > 0 && calm >= needCalm) { calm = 0; lastUp = now; setLevel(level - 1); } }
  else { calm = 0; slow = 0; }
}

/* ---------------- [final] warm-up behind the loading fade ---------------- */
let parked = [], warmRT = null;
async function warm() {
  const old = parked; parked = [];
  const f = G.data?.FLOORS?.find?.((x) => x.id === G.area);
  if (f && G.models?.buildEnemy) for (const id of [...(f.enemies || []), f.boss]) {
    if (!id) continue;
    try { const m = (G.data.ENEMIES[id]?.boss ? G.models.buildBoss : G.models.buildEnemy)(id); m.update?.(0.016); m.root.traverse((o) => { if (o.isSkinnedMesh) { lodsOf(o.geometry); o.castShadow = true; } }); parked.push(m); } catch (e) { /* that type just loads when it appears */ }
    await new Promise((r) => setTimeout(r, 0));   // keep the headset's loading picture alive
  }
  try { await G.life?.flush?.(); } catch (e) { /* townsfolk / animals then appear one per frame as before */ }
  // first-frame work now: held weapon + own body (start of the game), what is in view (trees, grass, terrain)
  for (const n of G.frameNo ? ['world'] : ['combat', 'body', 'world']) try { G[n]?.update?.(0); } catch (e) { /* the normal loop reports it */ }
  sweepT = 0; for (const c of scene.children) if (!c.userData._gfxProxy) sweep(c, c === areaGroup, false);
  for (const s of skins) if (!s.body) lodsOf(s.o.geometry);
  const was = [], xr = renderer.xr.enabled, rt = renderer.getRenderTarget();
  try {
    G.camera.getWorldPosition(_p);
    for (const m of parked) { m.root.position.set(_p.x, _p.y - 1, _p.z - 4); scene.add(m.root); m.root.updateMatrixWorld(true); m.root.traverse((o) => { if (o.isSkinnedMesh) { o.receiveShadow = true; } }); }
    scene.traverse((o) => { if (o.isLight || o.userData.lodMaster) return; let lit = false; if (!o.visible) o.traverse((q) => { lit = lit || q.isLight; }); if (lit) return; was.push(o, o.visible, o.frustumCulled, o.castShadow); o.visible = true; o.frustumCulled = false; if (o.userData._gfxWantCast || (o.isMesh && o.userData.castShadow === true && !o.isInstancedMesh)) o.castShadow = true; });
    // small target flagged like the headset's, so the very same shader variants get compiled
    if (!warmRT) { warmRT = new THREE.WebGLRenderTarget(16, 16); warmRT.isXRRenderTarget = true; warmRT.texture.colorSpace = THREE.SRGBColorSpace; }
    renderer.xr.enabled = false; renderer.setRenderTarget(warmRT);
    // three's shadow pass picks its shader variant from the light count of the frame before: first a frame with nothing but the lights
    const mask = G.camera.layers.mask, L = []; scene.traverse((o) => { if (o.isLight) { L.push(o); o.layers.enable(31); } });
    G.camera.layers.set(31); renderer.render(scene, G.camera); G.camera.layers.mask = mask; for (const o of L) o.layers.disable(31);
    // [perf] twice: the shadow pass shares one material, and the first creature in it kept the previous area's shader until the first fight, which then
    // had to build one mid-swing (a freeze)
    for (let i = 0; i < 2; i++) { if (sun) sun.shadow.needsUpdate = true; renderer.render(scene, G.camera); }
    for (const p of renderer.info.programs) if (!p._kept && p.type !== 'ShaderMaterial') {   /* (their keys are renumbered every time) */ p._kept = true; p.usedTimes++; }   // never thrown away: the next visit to an area compiles nothing
  } catch (e) { console.warn('[gfx.warm]', e); }
  finally {
    renderer.setRenderTarget(rt); renderer.xr.enabled = xr;
    for (let i = 0; i < was.length; i += 4) { was[i].visible = was[i + 1]; was[i].frustumCulled = was[i + 2]; was[i].castShadow = was[i + 3]; }
    for (const m of parked) m.root.removeFromParent();   // kept until the next area: their materials keep the shader programs alive
  }
  for (const m of old) try { m.dispose?.(); } catch (e) { /* ignore */ }
  resetAuto();
}

/* ---------------- area change ---------------- */
function onArea() {
  version++;
  clearProxies();
  for (const o of small) o.userData._gfxSmall = false; small.length = 0;
  stats.casters = stats.receivers = 0;
  findLights();
  areaGroup = G.world?.group || null;
  if (areaGroup) { sweep(areaGroup, true, true); mergeStatics(); }   // [final]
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
  autoQuality();   // [final]
  sweepT -= dt;
  if (sweepT <= 0 || scene.children.length !== nKids) {   // [final] also right when something new appears
    sweepT = SWEEP_EVERY; nKids = scene.children.length;
    for (const c of scene.children) if (!c.userData._gfxProxy) sweep(c, c === areaGroup, false);
  }

  (G.debug?.viewCam || G.camera).getWorldPosition(_c0);   // [final]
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
  if (statics) statics.slice(cu, HALF);   // [final]
  if (level >= 2) sun.shadow.needsUpdate = !(G.frameNo & 1);   // [final] automatic quality: shadows at half rate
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
