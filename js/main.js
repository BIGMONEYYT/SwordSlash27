// SwordSlash 27 — core game (VR + computer preview)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { smoothTex, makeMat, seeded, planksTex, stoneTilesTex, grassTex, pathTex, cliffTex, glowTex, ringTex, blobTex, cloudTex } from './textures.js';
import { buildDesert, buildSnow, buildVolcano, MAP_MONSTERS, MAP_LOOT } from './maps.js';
import { BOSSES, BOSS_EXTRA_LOOT } from './bosses.js';
import { createNet, createAvatars } from './net.js';
import { PELTS, ANIMALS, HORSES, NPC_LINES, buildNPC, createWildlife } from './creatures.js';
import { MATERIALS, PELT_TRADES, SWORDS as GEAR_SWORDS, ARMOR, MAX_UPGRADE, upgradeCost, upgradeBonus, makeEnv, buildSword as gearSword, buildArmorFP, weakPoints, stabTest, armorDef } from './gear.js';
import * as GEAR from './gear.js';
import { createAudio } from './audio.js';
import { createQuests } from './quests.js';
import { playIntro } from './intro.js';

const $ = id => document.getElementById(id);
const mat = makeMat(THREE);

// ---------- seeded random so the island looks the same every time ----------
let seed = 27;
const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const rr = (a, b) => a + rand() * (b - a);

// ---------- graphics setting (separate from the save) ----------
// 'high' = shadows, full resolution, all effects.  'fast' = no shadow map, lower resolution, fewer particles.
const GFX_KEY = 'swordslash27_gfx';
const UA = navigator.userAgent || '';
const IS_QUEST = /OculusBrowser|Quest/i.test(UA);
// Quest 3 / 3S / Pro are fast enough for High; Quest 1/2 (or unknown headset) default to Fast
const GFX_DEFAULT = IS_QUEST && !/Quest (3|Pro)/i.test(UA) ? 'fast' : 'high';
let gfx = GFX_DEFAULT;
try { const v = localStorage.getItem(GFX_KEY); if (v === 'high' || v === 'fast') gfx = v; } catch (e) {}
const fastGfx = () => gfx === 'fast';

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, fastGfx() ? 1 : 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = !fastGfx();
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = null;
renderer.setClearColor('#9fd4ff');
scene.fog = new THREE.Fog('#9fd4ff', 120, 320);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 420);
const rig = new THREE.Group();
rig.add(camera); camera.position.set(0, 1.6, 0);
scene.add(rig);

// ---------- lights (no point lights: every extra light makes every shader slower) ----------
const hemi = new THREE.HemisphereLight('#cfe6ff', '#3a2a1c', 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff1d6', 2.4);
const SUN_DIR = new THREE.Vector3(42, 64, 34).normalize();
sun.castShadow = !fastGfx();
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
scene.add(sun.target); scene.add(sun);
// the shadow box is small and follows the player (sharper shadows, and far-away scenery is skipped in the shadow pass)
let SHADOW_R = 34;
function setupShadow() {
  const vr = renderer.xr.isPresenting;
  SHADOW_R = vr ? 28 : 36;
  const size = vr ? 1024 : 2048;
  if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  Object.assign(sun.shadow.camera, { left: -SHADOW_R, right: SHADOW_R, top: SHADOW_R, bottom: -SHADOW_R, near: 1, far: 220 });
  sun.shadow.camera.updateProjectionMatrix();
}
setupShadow();
const _sR = new THREE.Vector3(), _sU = new THREE.Vector3(), _sC = new THREE.Vector3();
_sR.crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize(); _sU.crossVectors(SUN_DIR, _sR).normalize();
function followShadow(p) {
  // snap the shadow centre to whole shadow-map texels (stops shadows from shimmering while walking)
  const texel = 2 * SHADOW_R / sun.shadow.mapSize.x;
  const a = Math.round(p.dot(_sR) / texel) * texel, b = Math.round(p.dot(_sU) / texel) * texel, c = p.dot(SUN_DIR);
  _sC.copy(_sR).multiplyScalar(a).addScaledVector(_sU, b).addScaledVector(SUN_DIR, c);
  sun.target.position.copy(_sC); sun.position.copy(_sC).addScaledVector(SUN_DIR, 110);
  sun.target.updateMatrixWorld();
}

// ---------- sky dome: gradient + sun glow + soft clouds (per-map colours) ----------
const skyUni = {
  top: { value: new THREE.Color('#4f9be8') }, hor: { value: new THREE.Color('#9fd4ff') }, bot: { value: new THREE.Color('#b8e0ff') },
  sunCol: { value: new THREE.Color('#fff1d6') }, sunDir: { value: SUN_DIR.clone() }, cloudCol: { value: new THREE.Color('#ffffff') },
  clouds: { value: cloudTex(THREE, { R: seeded(77) }) }, cloudAmt: { value: 1 }, t: { value: 0 },
};
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({
  uniforms: skyUni, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
  vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`,
  fragmentShader: `
    uniform vec3 top, hor, bot, sunCol, sunDir, cloudCol; uniform sampler2D clouds; uniform float cloudAmt, t;
    varying vec3 vDir;
    void main(){
      vec3 d = normalize(vDir);
      float h = d.y;
      vec3 c = h > 0.0 ? mix(hor, top, pow(smoothstep(0.0, 0.85, h), 0.7)) : mix(hor, bot, smoothstep(0.0, -0.5, h));
      float s = max(dot(d, sunDir), 0.0);
      c += sunCol * (pow(s, 900.0) * 3.0 + pow(s, 40.0) * 0.35 + pow(s, 6.0) * 0.12);
      if (h > -0.08 && cloudAmt > 0.0) {
        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + t * 0.002, clamp(h * 2.2 + 0.12, 0.0, 1.0));
        float a = texture2D(clouds, uv).a * cloudAmt * smoothstep(-0.08, 0.06, h);
        vec3 cc = cloudCol * (0.88 + 0.12 * uv.y) + sunCol * pow(s, 8.0) * 0.4;
        c = mix(c, cc, a);
      }
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
// drawn after the opaque scene at the far plane, so it only fills pixels nothing else covered (no overdraw)
sky.renderOrder = 10000; sky.frustumCulled = false; scene.add(sky);
function setSky(skyHex, sunHex) {
  const hc = new THREE.Color(skyHex), hsl = {}; hc.getHSL(hsl);
  skyUni.hor.value.copy(hc);
  skyUni.top.value.setHSL(hsl.h, Math.min(1, hsl.s * 1.1 + 0.05), Math.max(0.08, hsl.l * 0.72));
  skyUni.bot.value.setHSL(hsl.h, hsl.s * 0.9, Math.min(0.92, hsl.l * 1.07 + 0.03));
  skyUni.sunCol.value.set(sunHex || '#fff1d6');
  skyUni.cloudCol.value.copy(hc).lerp(new THREE.Color('#ffffff'), hsl.l > 0.45 ? 0.85 : 0.35);
  skyUni.cloudAmt.value = hsl.l > 0.45 ? 1 : 0.7;
  renderer.setClearColor(hc);
}

// ---------- small environment map (only for shiny things: swords, coins, loot) ----------
let GEAR_ENV = null;
const envTex = (() => {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 64);
  grd.addColorStop(0, '#5d9fe6'); grd.addColorStop(0.45, '#d8ecff'); grd.addColorStop(0.5, '#fff7e8'); grd.addColorStop(0.56, '#8a7a62'); grd.addColorStop(1, '#3d3226');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 64);
  const s = g.createRadialGradient(40, 16, 0, 40, 16, 14); s.addColorStop(0, 'rgba(255,255,240,1)'); s.addColorStop(1, 'rgba(255,255,240,0)'); g.fillStyle = s; g.fillRect(0, 0, 128, 64);
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const GLOW_TEX = glowTex(THREE), RING_TEX = ringTex(THREE), BLOB_TEX = blobTex(THREE);

// ---------- merge still scenery into a few big meshes (keeps VR smooth) ----------
// Plain (untextured or textured) opaque materials are merged into ONE shared material per "kind"
// (shading, roughness, texture, emissive...) and their colour is stored in the vertices instead.
// So 40 differently coloured stones/woods/leaves become 1 draw call. The merged result is cut into
// 48 m chunks so the camera (and the small shadow box) can skip chunks that are out of view.
const CHUNK = 48;
const bakedMats = new Map();
// 1x1 white texture: untextured merged materials use it so they share a shader program with textured ones
const WHITE_TEX = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); WHITE_TEX.needsUpdate = true;
function bakedMat(src, lambert) {
  const key = [lambert ? 'L' : 'S', src.map ? src.map.uuid : '-', src.flatShading, src.side, src.roughness.toFixed(2), src.metalness.toFixed(2),
    src.emissive.getHexString(), src.emissiveIntensity.toFixed(2), src.fog, src.depthWrite, src.alphaTest].join('|');
  let m = bakedMats.get(key);
  if (!m) {
    const common = { vertexColors: true, map: src.map || WHITE_TEX, side: src.side, emissive: src.emissive.clone(), emissiveIntensity: src.emissiveIntensity, fog: src.fog, flatShading: src.flatShading, alphaTest: src.alphaTest };
    m = lambert ? new THREE.MeshLambertMaterial(common) : new THREE.MeshStandardMaterial({ ...common, roughness: src.roughness, metalness: src.metalness, envMap: src.metalness > 0.3 ? envTex : null });
    if (lambert && src.flatShading) m.flatShading = true;
    bakedMats.set(key, m);
  }
  return m;
}
const _bb = new THREE.Box3(), _bc = new THREE.Vector3();
function canColorMerge(m) {
  return m && m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && !m.transparent && m.opacity >= 1 && !m.vertexColors && m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile &&
    !m.normalMap && !m.emissiveMap && !m.alphaMap && !m.roughnessMap && !m.metalnessMap && !m.aoMap && !m.lightMap && !m.bumpMap && !m.envMap && !m.displacementMap && !m.wireframe;
}
function bake(root) {
  root.updateMatrixWorld(true);
  const buckets = new Map(), keep = [], made = [];
  root.traverse(o => {
    if (o.isLight || o.isSprite || o.isPoints || o.isLine) { keep.push(o); return; }
    if (!o.isMesh) return;
    if (Array.isArray(o.material) || o.userData.noBake || o.isInstancedMesh || o.isSkinnedMesh) { keep.push(o); return; }
    const src = o.material, cm = canColorMerge(src);
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    const keepAttr = ['position', 'normal', 'uv'].concat(src.vertexColors ? ['color'] : []);
    for (const k of Object.keys(g.attributes)) if (!keepAttr.includes(k)) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (src.vertexColors && g.attributes.color && g.attributes.color.itemSize !== 3) g.deleteAttribute('color');
    if (src.vertexColors && !g.attributes.color) { const n = g.attributes.position.count, a = new Float32Array(n * 3).fill(1); g.setAttribute('color', new THREE.Float32BufferAttribute(a, 3)); }
    g.morphAttributes = {};
    g.computeBoundingBox(); _bb.copy(g.boundingBox); _bb.getCenter(_bc);
    let mat = src;
    if (cm) {
      // colour -> vertices, plus a soft fake ambient occlusion near the ground for things that stand on it
      const n = g.attributes.position.count, col = new Float32Array(n * 3), pos = g.attributes.position.array, c = src.color;
      const ao = _bb.max.y - _bb.min.y > 0.4 && _bb.min.y > -1.2 && _bb.min.y < 1.5;
      for (let i = 0; i < n; i++) {
        let f = 1;
        if (ao) { const y = pos[i * 3 + 1], t = Math.min(1, Math.max(0, y / 2.2)); f = 0.7 + 0.3 * t * t * (3 - 2 * t); }
        col[i * 3] = c.r * f; col[i * 3 + 1] = c.g * f; col[i * 3 + 2] = c.b * f;
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      mat = bakedMat(src, src.metalness < 0.25 && src.roughness >= 0.55);
    }
    const cell = Math.floor(_bc.x / CHUNK) + ',' + Math.floor(_bc.z / CHUNK);
    const key = mat.uuid + (o.castShadow ? 'c' : '') + (o.receiveShadow ? 'r' : '') + '@' + cell;
    if (!buckets.has(key)) buckets.set(key, { mat, cast: o.castShadow, recv: o.receiveShadow, geos: [] });
    buckets.get(key).geos.push(g);
  });
  for (const o of keep) { scene.attach(o); if (o.parent === scene) made.push(o); }
  for (const b of buckets.values()) {
    let merged = null;
    try { merged = mergeGeometries(b.geos, false); } catch (e) {}
    if (merged) { merged.computeBoundingSphere(); const m = new THREE.Mesh(merged, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.matrixAutoUpdate = false; scene.add(m); made.push(m); }
    else for (const g of b.geos) { const m = new THREE.Mesh(g, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; scene.add(m); made.push(m); }
    if (merged) for (const g of b.geos) g.dispose();
  }
  scene.remove(root);
  return made;
}
function shadowed(o) { o.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } }); return o; }

// =====================================================================
//  ISLAND MAP
// =====================================================================
const S = 1.6; // island map scale
const MA = { x: -79.5, z: 0.5 * S, r: 19.5 };   // monster arena
const BA = { x: 14, z: 43, r: 17 };              // boss arena
const BR = { x0: -62, x1: -40.4, z: 0.5 * S, hw: 1.25 };       // bridge to the monster arena (along x)
const BB = { x: 14, z0: 15, z1: 28.6, hw: 1.25 };              // bridge to the boss arena (along z)
const PVP = { x: 14, z: -41, r: 15 };                           // PvP arena (south): anyone inside can fight
const PB = { x: 14, z0: -28.4, z1: -15, hw: 1.25 };             // bridge to the PvP arena
const QUEST_SPOT = { x: 31, z: 6.6, rotY: Math.PI };            // quest board by the plaza
const outline = [
  [-9.03, 12.01], [-6, 8.98], [-6, 10], [25, 10], [28, 7], [28, -7], [25, -10],
  [-6, -10], [-6, -8.98], [-9.03, -12.01], [-18.97, -12.01], [-26.01, -4.97],
  [-26.01, 4.97], [-18.97, 12.01]
].map(([x, z]) => [x * S, z * S]);
function insideIsland(x, z, margin = 0) {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [xi, zi] = outline[i], [xj, zj] = outline[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  if (!inside) return false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [ax, az] = outline[j], [bx, bz] = outline[i];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < margin) return false;
  }
  return true;
}
const ISLAND_LIVE = new THREE.Group(); scene.add(ISLAND_LIVE);
const tmatCache = new Map();
const tmat = (color, tex, extra = {}) => { const k = color + tex.uuid + JSON.stringify(extra); if (!tmatCache.has(k)) tmatCache.set(k, new THREE.MeshStandardMaterial({ color, map: tex, roughness: 0.9, ...extra })); return tmatCache.get(k); };
const WOOD_TEX = planksTex(THREE, { planks: 5, R: seeded(5) }), GRAIN_TEX = planksTex(THREE, { planks: 1, R: seeded(6), size: 128 });
// side of a floating platform: cliff texture lined up so the top edge sits at y=0
function sideTexFor(tex) { tex.repeat.set(0.06, 0.2); tex.offset.set(0, 0.8); return tex; }
// rocky lumps hanging under a floating platform
function undersideRocks(root, cx, cz, rx, rz, n, m, R) {
  const geo = new THREE.ConeGeometry(1, 1, 7, 1); geo.rotateX(Math.PI); geo.translate(0, -0.5, 0);
  for (let i = 0; i < n; i++) {
    const a = R() * Math.PI * 2, d = Math.sqrt(R()) * 0.8;
    const x = cx + Math.cos(a) * rx * d, z = cz + Math.sin(a) * rz * d;
    const r = 2.5 + R() * 4.5, h = 4 + R() * 9 * (1 - d * 0.6);
    const o = new THREE.Mesh(geo, m); o.position.set(x, -4.6, z); o.scale.set(r, h, r * (0.7 + R() * 0.6)); o.rotation.y = R() * 6;
    root.add(o);
  }
}
const torchFlames = [];
const torchHalo = new THREE.SpriteMaterial({ map: GLOW_TEX, color: '#ffa040', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.75 });

// floating round platform with a stone wall and a gate (used for the monster arena and the boss arena)
function buildArena(root, A, o) {
  const DEPTH = 5;
  const shp = new THREE.Shape(); shp.absarc(A.x, -A.z, A.r, 0, Math.PI * 2, false);
  const ag = new THREE.ExtrudeGeometry(shp, { depth: DEPTH, bevelEnabled: false, curveSegments: 56 });
  ag.rotateX(-Math.PI / 2); ag.translate(0, -DEPTH, 0);
  const floor = new THREE.Mesh(ag, [new THREE.MeshLambertMaterial({ map: o.floorTex }), new THREE.MeshLambertMaterial({ map: o.sideTex })]);
  floor.receiveShadow = true; root.add(floor);
  undersideRocks(root, A.x, A.z, A.r * 0.75, A.r * 0.75, 7, o.rockMat, o.R);
  for (const [r0, r1, c] of o.rings) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 48), mat(c));
    ring.rotation.x = -Math.PI / 2; ring.position.set(A.x, 0.03, A.z); ring.receiveShadow = true; root.add(ring);
  }
  const g = o.gateAngle, RW = A.r - 0.5, N = o.blocks, step = Math.PI * 2 / N, bw = 2 * Math.PI * RW / N + 0.15;
  for (let i = 1; i < N - 1; i++) {
    const a = g + (i + 0.5) * step, h = i % 2 ? o.wallH : o.wallH + 0.6;
    const b = new THREE.Mesh(new THREE.BoxGeometry(bw, h, 1.1), o.wallMats[i % o.wallMats.length]);
    b.position.set(A.x + RW * Math.cos(a), h / 2, A.z + RW * Math.sin(a)); b.rotation.y = -a - Math.PI / 2;
    root.add(shadowed(b));
    if (o.banner && i % 6 === 3) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.6, 0.06), mat(o.banner));
      f.position.set(A.x + (RW - 0.6) * Math.cos(a), h - 0.9, A.z + (RW - 0.6) * Math.sin(a)); f.rotation.y = -a - Math.PI / 2; root.add(shadowed(f));
    }
  }
  const dir = [Math.cos(g), Math.sin(g)], tan = [-Math.sin(g), Math.cos(g)];
  const gd = Math.sqrt(RW * RW - 2.3 * 2.3), gx = A.x + dir[0] * gd, gz = A.z + dir[1] * gd;
  const cols = [];
  for (const s of [-2.3, 2.3]) {
    const px = gx + tan[0] * s, pz = gz + tan[1] * s;
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.6, 5.4, 1.3), o.pillarMat); p.position.set(px, 2.7, pz); p.rotation.y = -g; root.add(shadowed(p));
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.4, 1.6), o.capMat); cap.position.set(px, 6.6, pz); cap.rotation.y = -g; root.add(shadowed(cap));
    cols.push([px, pz, 0.85]);
    const tx = px + dir[0] * 0.9, tz = pz + dir[1] * 0.9;
    const stick = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.6, 0.12), mat('#4a2f1f')); stick.position.set(tx, 3.2, tz); root.add(stick);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.45, 8), new THREE.MeshBasicMaterial({ color: o.flame || '#ffb340', fog: false }));
    flame.position.set(tx, 3.7, tz); ISLAND_LIVE.add(flame); torchFlames.push(flame);
    const halo = new THREE.Sprite(torchHalo); halo.scale.set(1.3, 1.3, 1); halo.position.set(tx, 3.75, tz); ISLAND_LIVE.add(halo);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 6.2), o.pillarMat); lintel.position.set(gx, 5.7, gz); lintel.rotation.y = -g; root.add(shadowed(lintel));
  const barMat = mat('#3a3a40', { metalness: 0.6, roughness: 0.5 });
  for (let k = 0; k < 7; k++) {
    const s = -1.5 + k * 0.5, bar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.2, 0.09), barMat);
    bar.position.set(gx + tan[0] * s, 4.45, gz + tan[1] * s); root.add(shadowed(bar));
  }
  return cols;
}
function buildBridge(root, x0, z0, x1, z1) {
  const len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len, rot = Math.atan2(ux, uz);
  const plankGeo = new THREE.BoxGeometry(3.0, 0.16, 0.5);
  const pm = ['#c08a5a', '#a97a4c', '#cf9c68'].map(c => tmat(c, GRAIN_TEX));
  let i = 0;
  for (let d = 0.3; d < len; d += 0.56, i++) {
    const p = new THREE.Mesh(plankGeo, pm[i % 3]);
    p.position.set(x0 + ux * d, -0.07, z0 + uz * d); p.rotation.y = rot + (Math.random() - 0.5) * 0.05; root.add(shadowed(p));
  }
  const beamMat = tmat('#7a5034', GRAIN_TEX), ropeMat = mat('#c9a46a'), nx = uz, nz = -ux, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  for (const s of [-1.2, 1.2]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, len), beamMat); beam.position.set(cx + nx * s, -0.3, cz + nz * s); beam.rotation.y = rot; root.add(shadowed(beam));
    for (const y of [1.05, 0.6]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, len), ropeMat); r.position.set(cx + nx * s * 1.2, y, cz + nz * s * 1.2); r.rotation.y = rot; root.add(shadowed(r)); }
    for (let d = 0; d <= len; d += 2.4) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.5, 0.2), beamMat); post.position.set(x0 + ux * d + nx * s * 1.2, 0.45, z0 + uz * d + nz * s * 1.2); root.add(shadowed(post)); }
  }
}

function buildIsland() {
  const root = new THREE.Group(); scene.add(root);
  // keep the same random sequence as the original map so trees stay where they were
  for (let i = 0; i < 19600; i++) rand();
  const TR = seeded(2727);   // separate random stream for textures (keeps the island layout identical)
  const grassT = grassTex(THREE, { repeat: [0.08, 0.08], R: TR });
  const dirtTex = sideTexFor(cliffTex(THREE, { R: TR, fringe: 'rgba(92,149,54,0.95)' }));
  const stoneSideTex = sideTexFor(cliffTex(THREE, { R: TR, base: '#77706a', specks: ['#68625c', '#857e77', '#5c5650', '#908880'], fringe: 'rgba(150,140,128,0.9)' }));
  const pathT = pathTex(THREE, { R: TR });
  const stoneFloorTex = stoneTilesTex(THREE, '#c2a77e', ['#b39a74', '#cdb48c', '#a58c68', '#d6bf98'], { repeat: [0.12, 0.12], rows: 7, R: TR });
  const bossFloorTex = stoneTilesTex(THREE, '#97918c', ['#8a8480', '#a8a29c', '#7c7672', '#b4aea8'], { repeat: [0.12, 0.12], rows: 6, R: TR, grout: 'rgba(30,26,30,0.6)' });
  const brickTex = stoneTilesTex(THREE, '#e4e0dc', ['#d2cdc8', '#efebe7', '#c4bfba'], { size: 256, rows: 3, R: TR, blobs: 90, grout: 'rgba(50,44,40,0.45)' });
  const stoneTex = smoothTex(THREE, '#dedad6', ['#cbc6c0', '#eeeae6', '#bdb8b2', '#f6f2ee'], { size: 128, blobs: 90, rMin: 4, rMax: 18, R: TR, repeat: [0.7, 0.7] });
  const cliffRock = tmat('#a08670', smoothTex(THREE, '#8a7360', ['#6f5a49', '#9d8570', '#5d4a3c'], { size: 128, blobs: 80, R: TR, repeat: [0.3, 0.3] }), { flatShading: true });

  const shape = new THREE.Shape();
  outline.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
  shape.closePath();
  const DEPTH = 5;
  const islandGeo = new THREE.ExtrudeGeometry(shape, { depth: DEPTH, bevelEnabled: false });
  islandGeo.rotateX(-Math.PI / 2); islandGeo.translate(0, -DEPTH, 0);
  const island = new THREE.Mesh(islandGeo, [new THREE.MeshLambertMaterial({ map: grassT }), new THREE.MeshLambertMaterial({ map: dirtTex })]);
  island.receiveShadow = true; root.add(island);
  undersideRocks(root, -15, 0, 30, 14, 16, cliffRock, TR);
  undersideRocks(root, 25, 0, 14, 10, 7, cliffRock, TR);

  const pathSamples = [];
  const pathMat = tmat('#ffffff', pathT, { roughness: 1 });
  function trail(pts, width, y) {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x * S, 0, z * S)), false, 'centripetal');
    const n = 260, pos = [], uv = [], idx = [];
    const len = curve.getLength(); width *= 1.15;
    for (let i = 0; i <= n; i++) {
      const t = i / n, p = curve.getPointAt(t), tg = curve.getTangentAt(t);
      const nx = -tg.z, nz = tg.x;
      const w = width / 2 * (1 + 0.12 * Math.sin(i * 0.7) + 0.06 * Math.sin(i * 2.3));
      pos.push(p.x + nx * w, y, p.z + nz * w, p.x - nx * w, y, p.z - nz * w);
      uv.push(0, t * len / 4, 1, t * len / 4);
      if (i < n) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      pathSamples.push([p.x, p.z]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, pathMat);
    m.receiveShadow = true; root.add(m);
  }
  trail([[-22, -9], [-17, -5], [-12, -1], [-13, 4], [-8, 7], [-2, 6.5], [5, 6], [11, 3.5], [16, 0.5], [20, 0]], 3.0, 0.03);
  trail([[-25.9, 0.5], [-21, 2.6], [-16, 4.3], [-12, 3]], 2.8, 0.034);
  trail([[11, 3.5], [13, -2], [17, -6], [20, -6.5]], 2.4, 0.036);
  const plazaGeo = new THREE.CircleGeometry(5.6, 24); { const uv = plazaGeo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.8, uv.getY(i) * 2.8); }
  const plaza = new THREE.Mesh(plazaGeo, pathMat);
  plaza.rotation.x = -Math.PI / 2; plaza.position.set(21 * S, 0.04, -1.5 * S); plaza.scale.set(1, 1.5, 1);
  plaza.receiveShadow = true; root.add(plaza);
  for (let i = 0; i < 40; i++) pathSamples.push([21 * S + rr(-5, 5), -1.5 * S + rr(-7.5, 7.5)]);
  const distToPath = (x, z) => pathSamples.reduce((d, [px, pz]) => Math.min(d, Math.hypot(x - px, z - pz)), 1e9);

  const placed = [], colliders = [];
  function spot(test, minGap, tries = 400) {
    for (let k = 0; k < tries; k++) {
      const x = rr(-27 * S, 29 * S), z = rr(-12.5 * S, 12.5 * S);
      if (!test(x, z)) continue;
      if (placed.some(([px, pz, r]) => Math.hypot(x - px, z - pz) < Math.max(r, minGap))) continue;
      return [x, z];
    }
    return null;
  }
  const pineGreens = ['#3f7a3a', '#2f6b34', '#567c3d', '#2c5e3a', '#4b7f45'];
  const trunkMat = tmat('#6a4630', GRAIN_TEX);
  function pine(x, z) {
    const g = new THREE.Group(), s = rr(0.9, 1.35);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 1.4, 8), trunkMat); trunk.position.y = 0.7; g.add(trunk);
    const m = mat(pineGreens[Math.floor(rand() * pineGreens.length)]);
    for (let k = 0; k < 5; k++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.75 * (1 - k * 0.16), 1.9, 10), m);
      cone.position.y = 1.6 + k * 1.05; cone.rotation.y = rand() * 3; g.add(cone);
    }
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.4, 8), m); tip.position.y = 6.9; g.add(tip);
    g.scale.setScalar(s); g.position.set(x, 0, z); g.rotation.y = rand() * 6;
    root.add(shadowed(g)); placed.push([x, z, 2.4]); colliders.push([x, z, 0.5 * s]);
  }
  const leafGreens = ['#3e8a3a', '#4a9640', '#35803a', '#438f3c'];
  const roundTrunk = tmat('#8a5636', GRAIN_TEX);
  function roundTree(x, z) {
    const g = new THREE.Group(), s = rr(0.95, 1.3);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.6, 2.8, 9), roundTrunk); trunk.position.y = 1.4; g.add(trunk);
    const m = mat(leafGreens[Math.floor(rand() * leafGreens.length)]);
    for (const [bx, by, bz, r] of [[0, 3.9, 0, 1.7], [1.2, 3.4, 0.3, 1.25], [-1.1, 3.5, -0.2, 1.3], [0.2, 3.3, 1.1, 1.2], [-0.2, 3.4, -1.1, 1.2], [0.3, 4.8, 0.2, 1.2]]) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), m);
      b.position.set(bx, by, bz); b.rotation.set(rand() * 3, rand() * 3, 0); g.add(b);
    }
    g.scale.setScalar(s); g.position.set(x, 0, z); g.rotation.y = rand() * 6;
    root.add(shadowed(g)); placed.push([x, z, 3]); colliders.push([x, z, 0.75 * s]);
  }
  const rockMat = tmat('#8a8990', stoneTex, { flatShading: true });
  function rock(x, z, s) {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), rockMat);
    m.scale.set(s * rr(1, 1.5), s * rr(0.6, 0.85), s * rr(0.9, 1.3));
    m.position.set(x, s * 0.25, z); m.rotation.y = rand() * 6;
    root.add(shadowed(m)); placed.push([x, z, s + 1]); colliders.push([x, z, s * 1.1]);
  }
  const fernMat = mat('#4fa33f', { side: THREE.DoubleSide });
  function fern(x, z) {
    const g = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.1, 3), fernMat);
      leaf.position.y = 0.4; leaf.rotation.set(rr(0.4, 0.9), 0, 0);
      const holder = new THREE.Group(); holder.rotation.y = i / 7 * Math.PI * 2 + rand();
      leaf.position.z = 0.25; holder.add(leaf); g.add(holder);
    }
    g.position.set(x, 0, z); root.add(shadowed(g));
  }
  const haloMat = new THREE.SpriteMaterial({ map: GLOW_TEX, color: '#ffb04a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.8 });
  function stall(x, z, rotY, stripe, label) {
    const g = new THREE.Group();
    const wood = tmat('#a8724a', WOOD_TEX), dark = tmat('#7a5034', GRAIN_TEX), roofMat = tmat('#8a5a3a', WOOD_TEX);
    const add = (geo, m, px, py, pz, rx = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(px, py, pz); o.rotation.x = rx; g.add(o); return o; };
    add(new THREE.BoxGeometry(5.2, 0.3, 3.8), dark, 0, 0.15, 0);
    add(new THREE.BoxGeometry(5, 2.8, 0.2), wood, 0, 1.7, -1.7);
    add(new THREE.BoxGeometry(4.8, 1.2, 0.7), wood, 0, 0.9, 1.4);
    add(new THREE.BoxGeometry(5, 0.12, 0.9), dark, 0, 1.56, 1.4);
    for (const [px, pz] of [[-2.4, 1.75], [2.4, 1.75], [-2.4, -1.7], [2.4, -1.7]]) add(new THREE.BoxGeometry(0.25, 3.4, 0.25), dark, px, 1.85, pz);
    add(new THREE.BoxGeometry(5.8, 0.25, 4.6), roofMat, 0, 3.75, -0.1, 0.22);
    for (let i = 0; i < 6; i++) add(new THREE.BoxGeometry(0.9, 0.08, 4.7), tmat(i % 2 ? '#9a6840' : '#7f5434', GRAIN_TEX), -2.4 + i * 0.96, 3.9, -0.1, 0.22);
    for (let i = 0; i < 9; i++) add(new THREE.BoxGeometry(5.2 / 9, 0.07, 1.5), mat(i % 2 ? '#f4f4f4' : stripe), -2.6 + (i + 0.5) * 5.2 / 9, 3.0, 2.45, 0.55);
    const goods = ['#c0392b', '#e1a23b', '#6b8e23', '#8e5a2b'];
    for (let i = 0; i < 4; i++) { const b = add(new THREE.BoxGeometry(0.6, 0.4, 0.5), mat(goods[i]), -1.7 + i * 1.1, 1.82, 1.4); b.rotation.y = rr(-0.3, 0.3); }
    const lantern = add(new THREE.BoxGeometry(0.3, 0.45, 0.3), mat('#ffcf70', { emissive: '#ffb340', emissiveIntensity: 2.2 }), 2.4, 2.6, 2.0);
    // soft halo instead of a real light (a point light would make every shader in the game slower)
    const halo = new THREE.Sprite(haloMat); halo.scale.set(1.6, 1.6, 1); halo.position.copy(lantern.position); halo.userData.noBake = true; g.add(halo);
    const c = document.createElement('canvas'); c.width = 512; c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#6b4226'; ctx.fillRect(0, 0, 512, 128); ctx.fillStyle = '#7d5132'; ctx.fillRect(8, 8, 496, 112);
    ctx.strokeStyle = stripe; ctx.lineWidth = 8; ctx.strokeRect(14, 14, 484, 100);
    let fs = 66; do { ctx.font = `bold ${fs}px Georgia, serif`; fs -= 2; } while (ctx.measureText(label).width > 440);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#2a170c'; ctx.fillText(label, 259, 69); ctx.fillStyle = '#ffe2a8'; ctx.fillText(label, 256, 66);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const side = dark;
    const board = new THREE.Mesh(new THREE.BoxGeometry(5.4, 1.35, 0.18), side); board.position.set(0, 5.0, 2.05); g.add(board);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.35), new THREE.MeshLambertMaterial({ map: tex })); face.position.set(0, 5.0, 2.141); g.add(face);
    for (const px of [-2.0, 2.0]) add(new THREE.BoxGeometry(0.14, 1.2, 0.14), side, px, 4.1, 1.95);
    g.position.set(x, 0, z); g.rotation.y = rotY;
    root.add(shadowed(g)); placed.push([x, z, 4.2]); colliders.push([x, z, 2.7]);
    return { x, z, rotY };
  }
  const traderStall = stall(24.3 * S, -5.6 * S, -Math.PI / 2 + 0.15, '#2f6fd1', 'TRADER');
  const smithStall = stall(24.3 * S, 3.4 * S, -Math.PI / 2 - 0.15, '#d63a3a', 'SWORDSMITH');
  // room-code stand between the two stalls
  const KIOSK = { x: 26.2 * S, z: -0.65 * S, rotY: -Math.PI / 2 };
  {
    const post = mat('#5a341b');
    for (const s of [-0.85, 0.85]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.4, 0.16), post); p.position.set(KIOSK.x + 0.1, 1.2, KIOSK.z + s); root.add(shadowed(p)); }
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.6, 1.85), tmat('#8a5a3a', WOOD_TEX)); back.position.set(KIOSK.x + 0.12, 1.6, KIOSK.z); root.add(shadowed(back));
    const roof = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 2.2), mat('#2f6fd1')); roof.position.set(KIOSK.x - 0.1, 2.5, KIOSK.z); roof.rotation.z = -0.2; root.add(shadowed(roof));
    placed.push([KIOSK.x, KIOSK.z, 2]); colliders.push([KIOSK.x + 0.1, KIOSK.z - 0.85, 0.3], [KIOSK.x + 0.1, KIOSK.z + 0.85, 0.3], [KIOSK.x + 0.1, KIOSK.z, 0.3]);
  }

  const nearPath = (x, z, d) => distToPath(x, z) > d;
  for (let i = 0; i < 44; i++) { const p = spot((x, z) => x < -3 * S && insideIsland(x, z, 1.6) && nearPath(x, z, 2.4), 2.6); if (p) pine(...p); }
  for (const q of [[-1, -7.5], [2, 8.6], [-2, -3]]) { const p = [q[0] * S, q[1] * S]; if (insideIsland(...p, 1.6) && nearPath(...p, 2.4)) pine(...p); }
  for (const q of [[3, -6.5], [8.5, -1.5], [16, -8], [6, 8.6], [-3, 1.5]]) { const p = [q[0] * S, q[1] * S]; if (insideIsland(...p, 2) && nearPath(...p, 2.6)) roundTree(...p); }
  for (let i = 0; i < 9; i++) { const p = spot((x, z) => x > -1 * S && x < 18 * S && insideIsland(x, z, 2) && nearPath(x, z, 3), 4); if (p) roundTree(...p); }
  for (const [qx, qz, s] of [[-19, 1.5, 1.1], [1, -2, 1.5], [12, 8.3, 1.0], [18.5, -9, 1.2], [-11, -10, 0.8], [9, -8, 0.5], [-22, -8, 0.9], [5, 2, 0.6], [14, -4, 0.8], [-6, 10, 0.7]]) {
    const x = qx * S, z = qz * S; if (insideIsland(x, z, 0.8) && nearPath(x, z, 2)) rock(x, z, s);
  }
  for (let i = 0; i < 50; i++) { const p = spot((x, z) => insideIsland(x, z, 0.8) && nearPath(x, z, 2), 1.5, 200); if (p) fern(...p); }

  // bridges + arenas
  buildBridge(root, -41.0, BR.z, -60.4, BR.z);
  buildBridge(root, BB.x, BB.z0 + 0.4, BB.x, BB.z1 - 0.8);
  buildBridge(root, PB.x, PB.z1 - 0.4, PB.x, PB.z0 + 0.8);
  const stoneMats = ['#b0aeb4', '#a09ea4', '#bcbabf', '#95939a'].map(c => tmat(c, brickTex));
  colliders.push(...buildArena(root, MA, { R: TR, rockMat: cliffRock, floorTex: stoneFloorTex, sideTex: dirtTex, rings: [[5.5, 6.3, '#6e5b45'], [11.5, 12.1, '#8a7354']], gateAngle: 0, blocks: 40, wallH: 2.7, wallMats: stoneMats, pillarMat: tmat('#a3a1a8', stoneTex), capMat: tmat('#7f7e84', stoneTex) }));
  const darkMats = ['#7d7782', '#716b76', '#8a848e', '#66606b'].map(c => tmat(c, brickTex));
  colliders.push(...buildArena(root, BA, { R: TR, rockMat: cliffRock, floorTex: bossFloorTex, sideTex: stoneSideTex, rings: [[4, 4.8, '#7a1f1f'], [9.5, 10.1, '#6b6661']], gateAngle: -Math.PI / 2, blocks: 36, wallH: 3.4, wallMats: darkMats, pillarMat: tmat('#77717e', stoneTex), capMat: tmat('#55505c', stoneTex), banner: '#b3261e' }));
  const pvpMats = ['#7a5a5a', '#6e4f50', '#86605f', '#5f4445'].map(c => tmat(c, brickTex));
  colliders.push(...buildArena(root, PVP, { R: TR, rockMat: cliffRock, floorTex: bossFloorTex, sideTex: stoneSideTex, rings: [[3, 3.6, '#2a2a2a'], [8, 8.6, '#8a1f1f']], gateAngle: Math.PI / 2, blocks: 36, wallH: 3.0, wallMats: pvpMats, pillarMat: tmat('#6e5558', stoneTex), capMat: tmat('#4a3a3c', stoneTex), banner: '#1f1f1f' }));
  // a few boulders inside the monster arena
  for (let k = 0; k < 6; k++) { const a = 0.6 + k * (Math.PI * 2 - 1.2) / 5, r = 14.5 + Math.random() * 1.5; rock(MA.x + Math.cos(a) * r, MA.z + Math.sin(a) * r, 0.8 + Math.random() * 0.6); }
  // clouds
  const cm = mat('#ffffff', { emissive: '#dfe8f5', emissiveIntensity: 0.45 });
  for (let k = 0; k < 16; k++) {
    const a = Math.random() * Math.PI * 2, d = 150 + Math.random() * 90;
    const cx = -20 + Math.cos(a) * d, cz = Math.sin(a) * d, cy = -25 + Math.random() * 60;
    for (let j = 0; j < 4; j++) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(5 + Math.random() * 5, 1), cm);
      b.position.set(cx + j * 7 - 10, cy + Math.random() * 3, cz + Math.random() * 6); b.scale.y = 0.55; root.add(b);
    }
  }
  // portal spot: a clear patch of meadow near the plaza
  const cands = [[27, -11, 0.5], [26, 10, Math.PI - 0.4], [23, -9, 0.7], [22, 8, Math.PI - 0.7], [30, 11, Math.PI], [30, -12, 0]];
  let portal = null;
  for (const [x, z, rotY] of cands) {
    if (!insideIsland(x, z, 3.5)) continue;
    if (placed.some(([px, pz, r]) => Math.hypot(x - px, z - pz) < r + 3.5)) continue;
    portal = { x, z, rotY }; break;
  }
  if (!portal) portal = { x: 28, z: -9, rotY: 0.5 };

  const walkable = (x, z) => {
    if (x > BR.x0 && x < BR.x1 && Math.abs(z - BR.z) < BR.hw) return true;
    if (z > BB.z0 && z < BB.z1 && Math.abs(x - BB.x) < BB.hw) return true;
    if (Math.hypot(x - MA.x, z - MA.z) < MA.r - 1.6) return true;
    if (Math.hypot(x - BA.x, z - BA.z) < BA.r - 1.6) return true;
    if (z > PB.z0 && z < PB.z1 && Math.abs(x - PB.x) < PB.hw) return true;
    if (Math.hypot(x - PVP.x, z - PVP.z) < PVP.r - 1.6) return true;
    return insideIsland(x, z, 0.35);
  };
  // what the ground is made of (for footstep sounds)
  const surfaceAt = (x, z) => {
    if ((x > BR.x0 && x < -40.4 && Math.abs(z - BR.z) < 2) || (Math.abs(x - BB.x) < 2 && z > 15.5 && z < BB.z1) || (Math.abs(x - PB.x) < 2 && z < -15.5 && z > PB.z0)) return 'wood';
    if (Math.hypot(x - MA.x, z - MA.z) < MA.r || Math.hypot(x - BA.x, z - BA.z) < BA.r || Math.hypot(x - PVP.x, z - PVP.z) < PVP.r) return 'stone';
    return distToPath(x, z) < 2.0 ? 'dirt' : 'grass';
  };
  return {
    id: 'island', name: 'Island', unlockLevel: 1, sky: '#9fd4ff', fog: [120, 320], center: { x: -15, z: 8 },
    root, live: ISLAND_LIVE,
    update(dt, t) { for (const f of torchFlames) { const s = 1 + Math.sin(t * 20 + f.position.z) * 0.15; f.scale.set(s, 1 + (s - 1) * 2, s); } },
    spawn: { x: 28, z: -1.5, yaw: -Math.PI / 2 },
    walkable, colliders,
    monsterArea: { x: MA.x, z: MA.z, r: MA.r - 0.8 },
    monsters: { slime: 55, goblin: 37, brute: 8 },
    bossArena: { x: BA.x, z: BA.z, r: BA.r - 1.2 },
    bossAltar: { x: BA.x - 4.5, z: BA.z - 9.5, rotY: Math.PI },
    portal,
    surfaceAt,
    extra: { traderStall, smithStall, KIOSK },
  };
}

// =====================================================================
//  SWORDS, LOOT, MONSTERS
// =====================================================================
const SWORDS = GEAR_SWORDS;
const MAX_MED = 6;                                  // medicine you can carry (like elixirs)
const MED_PRICE = 20, MED_HEAL = 0.5;               // heals half your max health over 1.2 s
const PELT = Object.fromEntries((PELTS || []).map(p => [p.id, p]));
const MAT = Object.fromEntries((MATERIALS || []).map(m => [m.id, m]));
const ARMOR_KINDS = ['helmet', 'chest', 'legs'];
const ISLAND_LOOT = [
  { id: 'goo', name: 'Slime Goo', value: 4, color: '#6fe36a', rare: 0, map: 'island' },
  { id: 'bone', name: 'Bone', value: 6, color: '#efe6d2', rare: 0, map: 'island' },
  { id: 'ear', name: 'Goblin Ear', value: 9, color: '#79b13f', rare: 0, map: 'island' },
  { id: 'dagger', name: 'Rusty Dagger', value: 16, color: '#a7adb4', rare: 1, map: 'island' },
  { id: 'ring', name: 'Silver Ring', value: 30, color: '#dfe6ee', rare: 1, map: 'island' },
  { id: 'gem', name: 'Blue Gem', value: 55, color: '#3aa0ff', rare: 2, map: 'island' },
  { id: 'horn', name: 'Brute Horn', value: 80, color: '#e8d9b0', rare: 2, map: 'island' },
  { id: 'crown', name: 'Gold Crown', value: 160, color: '#ffcc33', rare: 3, map: 'island' },
];
const ITEMS = [];
for (const it of [...ISLAND_LOOT, ...(MAP_LOOT || []), ...(BOSS_EXTRA_LOOT || [])]) if (it && it.id && !ITEMS.some(o => o.id === it.id)) ITEMS.push(it);
const ITEM = Object.fromEntries(ITEMS.map(it => [it.id, it]));
const RARE_COLORS = ['#ffffff', '#7dff9a', '#6fc3ff', '#ffcc33'];

// island monsters
const mStd = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
function buildSlime() {
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  const bodyMat = mStd('#5fd35a', { transparent: true, opacity: 0.88, roughness: 0.3 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 14), bodyMat); body.position.y = 0.45; body.scale.set(1, 0.82, 1); inner.add(body);
  const coreMat = mStd('#2f8a2c'); const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 1), coreMat); core.position.y = 0.4; inner.add(core);
  const white = mStd('#ffffff'), black = mStd('#111111');
  for (const sx of [-0.17, 0.17]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), white); e.position.set(sx, 0.56, 0.42); inner.add(e);
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), black); p.position.set(sx, 0.56, 0.51); inner.add(p);
  }
  return { g, inner, mats: [bodyMat, coreMat, white, black], parts: {} };
}
function buildHumanoid(skin, cloth, s, horns) {
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  const mSkin = mStd(skin), mCloth = mStd(cloth), mEye = mStd('#ff3b2f', { emissive: '#ff2000', emissiveIntensity: 1.5 }), mClub = mStd('#6b4226'), mHorn = mStd('#efe6d2');
  const limb = (w, h, m, x, y) => { const p = new THREE.Group(); p.position.set(x, y, 0); const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), m); o.position.y = -h / 2; p.add(o); inner.add(p); return p; };
  const legL = limb(0.16, 0.45, mCloth, -0.12, 0.45), legR = limb(0.16, 0.45, mCloth, 0.12, 0.45);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.3), mCloth); body.position.y = 0.7; inner.add(body);
  const headM = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 2), mSkin); headM.position.y = 1.12; inner.add(headM);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.24, 6), mSkin); ear.position.set(sx * 0.23, 1.16, 0); ear.rotation.z = -sx * 1.35; inner.add(ear);
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.045, 0.03), mEye); eye.position.set(sx * 0.08, 1.15, 0.19); inner.add(eye);
    if (horns) { const hn = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 8), mHorn); hn.position.set(sx * 0.12, 1.33, 0.02); hn.rotation.z = -sx * 0.4; inner.add(hn); }
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.12, 6), mSkin); nose.position.set(0, 1.09, 0.22); nose.rotation.x = Math.PI / 2; inner.add(nose);
  const armL = limb(0.12, 0.42, mSkin, -0.31, 0.92), armR = limb(0.12, 0.42, mSkin, 0.31, 0.92);
  const club = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.1, 0.6, 8), mClub); club.position.set(0, -0.44, 0.22); club.rotation.x = Math.PI / 2; armR.add(club);
  inner.scale.setScalar(s);
  return { g, inner, mats: [mSkin, mCloth, mEye, mClub, mHorn], parts: { legL, legR, armL, armR } };
}
function slimeAnim(m) {
  const b = Math.abs(Math.sin(m.t * 4)) * m.move;
  m.inner.position.y = b * 0.35;
  const sq = m.wind > 0 ? 1 - m.windP * 0.35 : 1 + (m.strike > 0 ? 0.25 : 0);
  m.inner.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
  m.inner.position.z = m.strike > 0 ? 0.45 : 0;
}
function humanoidAnim(m, dt) {
  const p = m.parts, sw = Math.sin(m.t * 9) * 0.7 * m.move;
  p.legL.rotation.x = sw; p.legR.rotation.x = -sw; p.armL.rotation.x = -sw * 0.8;
  if (m.wind > 0) p.armR.rotation.x = -2.6 * Math.min(1, m.windP * 1.6);
  else if (m.strike > 0) p.armR.rotation.x = -0.9;
  else p.armR.rotation.x += (sw * 0.8 - p.armR.rotation.x) * Math.min(1, dt * 10);
  m.inner.position.y = Math.abs(Math.sin(m.t * 9)) * 0.05 * m.move * m.inner.scale.x;
}
const TYPES = {
  slime: { name: 'Slime', hp: 20, dmg: 6, speed: 1.7, reach: 0.8, r: 0.55, h: 0.95, coins: [2, 4], cd: 1.3, wind: 0.5, knock: 7, xp: 8, color: '#5fd35a', hop: true,
    drops: { rolls: 1, table: [['none', 30], ['goo', 45], ['pot', 12], ['ring', 6], ['gem', 2]] }, build: buildSlime, anim: slimeAnim },
  goblin: { name: 'Goblin', hp: 45, dmg: 10, speed: 2.5, reach: 1.0, r: 0.42, h: 1.55, coins: [5, 9], cd: 1.2, wind: 0.45, knock: 6, xp: 20, color: '#79b13f',
    drops: { rolls: 2, table: [['none', 30], ['ear', 28], ['bone', 18], ['dagger', 14], ['pot', 8], ['ring', 6], ['gem', 3], ['crown', 1]] },
    build: () => buildHumanoid('#79b13f', '#6b4a2b', 1.15, false), anim: humanoidAnim },
  brute: { name: 'Big Brute', rare: true, hp: 220, dmg: 24, speed: 1.5, reach: 1.6, r: 0.95, h: 3.1, coins: [45, 65], cd: 2.0, wind: 0.75, knock: 2, xp: 100, color: '#8d86a8',
    drops: { rolls: 4, table: [['horn', 28], ['bone', 10], ['dagger', 10], ['ring', 15], ['gem', 18], ['bigpot', 12], ['crown', 7]] },
    build: () => buildHumanoid('#8d86a8', '#4a3b2a', 2.3, true), anim: humanoidAnim },
  ...(MAP_MONSTERS || {}),
};
function rollDrop(table) {
  const tot = table.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * tot;
  for (const [id, w] of table) { if ((r -= w) < 0) return id; }
  return 'none';
}

// ---------- levels ----------
const xpNeed = L => 30 + 12 * L;
const maxHP = () => 100 + 2 * (st.level - 1);

// ---------- save / load ----------
const SAVE_KEY = 'swordslash27_save_v1';
const st = { coins: 0, owned: SWORDS.map((_, i) => i === 0), eq: 0, med: 2, hp: 100, items: {}, xp: 0, level: 1, map: 'island', name: '',
  pelts: {}, mats: {}, armor: { helmet: 0, chest: 0, legs: 0 }, ownedArmor: { helmet: [true], chest: [true], legs: [true] },
  up: { sword: {}, helmet: {}, chest: {}, legs: {} }, saddle: false, bag: 0 };
for (const p of PELTS || []) st.pelts[p.id] = 0;
for (const m of MATERIALS || []) st.mats[m.id] = 0;
for (const it of ITEMS) st.items[it.id] = 0;
try {
  const d = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
  if (d) {
    if (Number.isFinite(d.coins)) st.coins = Math.max(0, Math.floor(d.coins));
    if (Array.isArray(d.owned)) SWORDS.forEach((_, i) => { st.owned[i] = i === 0 || !!d.owned[i]; });
    if (Number.isInteger(d.eq) && st.owned[d.eq]) st.eq = d.eq;
    if (Array.isArray(d.pots)) st.med = Math.min(MAX_MED, (d.pots[0] | 0) + 2 * (d.pots[1] | 0));   // old potions become medicine
    if (Number.isInteger(d.med)) st.med = Math.max(0, Math.min(MAX_MED, d.med));
    const num = (o, k) => Math.max(0, (o && o[k]) | 0);
    if (d.pelts) for (const k in st.pelts) st.pelts[k] = num(d.pelts, k);
    if (d.mats) for (const k in st.mats) st.mats[k] = num(d.mats, k);
    for (const k of ARMOR_KINDS) {
      if (d.ownedArmor && Array.isArray(d.ownedArmor[k])) st.ownedArmor[k] = ARMOR[k].map((_, i) => i === 0 || !!d.ownedArmor[k][i]);
      if (d.armor && Number.isInteger(d.armor[k]) && st.ownedArmor[k][d.armor[k]]) st.armor[k] = d.armor[k];
    }
    if (d.up) for (const k of ['sword', ...ARMOR_KINDS]) if (d.up[k]) for (const i in d.up[k]) st.up[k][i] = Math.max(0, Math.min(MAX_UPGRADE, d.up[k][i] | 0));
    st.saddle = !!d.saddle; st.bag = Math.max(0, Math.min(3, d.bag | 0));
    if (Number.isInteger(d.level) && d.level >= 1) st.level = Math.min(99, d.level);
    if (Number.isFinite(d.xp) && d.xp >= 0) st.xp = Math.floor(d.xp);
    if (Number.isFinite(d.hp) && d.hp > 0) st.hp = Math.min(maxHP(), d.hp);
    if (d.items && typeof d.items === 'object') for (const it of ITEMS) st.items[it.id] = Math.max(0, d.items[it.id] | 0);
    if (typeof d.map === 'string') st.map = d.map;
    if (typeof d.name === 'string' && /^Knight \d{4}$/.test(d.name)) st.name = d.name;
  }
} catch (e) {}
if (!st.name) st.name = 'Knight ' + String(1000 + Math.floor(Math.random() * 9000));
let saveDirty = false, saveTimer = 0, uiDirty = true;
function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ coins: st.coins, owned: st.owned, eq: st.eq, med: st.med, hp: Math.ceil(st.hp), items: st.items, xp: st.xp, level: st.level, map: st.map, name: st.name, pelts: st.pelts, mats: st.mats, armor: st.armor, ownedArmor: st.ownedArmor, up: st.up, saddle: st.saddle, bag: st.bag })); } catch (e) {}
  saveDirty = false;
}
function changed() { saveDirty = true; uiDirty = true; }
// ---------- bag (limited weight) ----------
const lootWeight = it => 1 + (it.rare || 0) * 0.5;
function bagWeight() {
  let w = st.med * 0.5;
  for (const it of ITEMS) w += (st.items[it.id] || 0) * lootWeight(it);
  for (const k in st.pelts) w += st.pelts[k] * (PELT[k]?.weight || 1);
  for (const k in st.mats) w += st.mats[k] * (MAT[k]?.weight || 1);
  return Math.round(w * 10) / 10;
}
const bagMax = () => 30 + 15 * st.bag;
const bagFits = w => bagWeight() + w <= bagMax() + 1e-6;
// ---------- gear helpers ----------
const swordLvl = (i = st.eq) => st.up.sword[i] || 0;
const swordDmg = () => Math.round(SWORDS[st.eq].dmg * upgradeBonus('sword', swordLvl()));
const armorLevels = () => ({ helmet: st.up.helmet[st.armor.helmet] || 0, chest: st.up.chest[st.armor.chest] || 0, legs: st.up.legs[st.armor.legs] || 0 });
const myDef = () => { try { return Math.max(0, Math.min(0.8, armorDef(st.armor, armorLevels()) || 0)); } catch (e) { return 0; } };
const hasMats = (mats = {}) => Object.entries(mats).every(([k, n]) => (st.mats[k] || 0) >= n);
const matsText = (mats = {}) => Object.entries(mats).map(([k, n]) => `${n} ${MAT[k]?.name || k}`).join(', ');
const payMats = (mats = {}) => { for (const [k, n] of Object.entries(mats)) st.mats[k] -= n; };
addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

// ---------- sound ----------
let AC = null;
function audioOn() { try { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume(); } catch (e) {} }
function beep(f, dur, type = 'square', vol = 0.1, f2 = null, delay = 0) {
  if (!AC) return;
  const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
}
let noiseBuf = null;
function noise(dur, vol, freq) {
  if (!AC) return;
  if (!noiseBuf) { noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(), t = AC.currentTime;
  s.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(AC.destination); s.start(t); s.stop(t + dur + 0.02);
}
const sfx = {
  coin() { beep(988, 0.07, 'square', 0.06); beep(1319, 0.14, 'square', 0.06, null, 0.07); },
  hit() { noise(0.12, 0.35, 900); beep(150, 0.12, 'sawtooth', 0.12, 60); },
  whoosh() { noise(0.16, 0.12, 2400); },
  hurt() { beep(240, 0.25, 'sawtooth', 0.14, 90); },
  kill() { beep(620, 0.08, 'square', 0.08, 300); beep(300, 0.18, 'triangle', 0.1, 120, 0.06); },
  buy() { [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.12, 'square', 0.06, null, i * 0.07)); },
  no() { beep(160, 0.18, 'square', 0.08); beep(120, 0.2, 'square', 0.08, null, 0.12); },
  drink() { beep(380, 0.35, 'sine', 0.14, 820); },
  brute() { beep(90, 0.6, 'sawtooth', 0.15, 50); },
  dead() { [400, 300, 200, 120].forEach((f, i) => beep(f, 0.22, 'triangle', 0.12, null, i * 0.18)); },
  level() { [523, 659, 784, 1046, 1318].forEach((f, i) => beep(f, 0.18, 'triangle', 0.12, null, i * 0.09)); },
  boom() { noise(0.5, 0.5, 200); beep(70, 0.5, 'sawtooth', 0.15, 35); },
  portal() { beep(300, 0.6, 'sine', 0.12, 1200); beep(450, 0.6, 'sine', 0.08, 1600, 0.1); },
  click() { beep(700, 0.05, 'square', 0.05); },
};

// ---------- the sword ----------
const swordHolder = new THREE.Group();
const swordObj = new THREE.Group(); swordHolder.add(swordObj);
let bladeBase = 0.14, bladeTip = 1;
let bladeGlow = null;
function buildSword() {
  swordObj.traverse(o => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach(m => m.dispose && m.dispose()); } });
  swordObj.clear(); bladeGlow = null;
  const s = SWORDS[st.eq];
  try {
    const r = gearSword(THREE, st.eq, swordLvl(), GEAR_ENV || envTex);
    swordObj.add(r.group); bladeBase = r.bladeBase; bladeTip = r.bladeTip;
    r.group.traverse(o => { if (o.isMesh) o.castShadow = true; });
  } catch (e) { console.error('sword build', e); bladeBase = 0.14; bladeTip = 1; }
  trailCol.set(st.eq === 0 ? '#5a4a3a' : (s.glow || 0) > 0.3 ? s.blade : '#9aa6b8');
}
// ---------- swing trail (one dynamic ribbon, additive) ----------
const TRAIL_N = 14;
const trailCol = new THREE.Color('#ffffff');
const trailPos = new Float32Array(TRAIL_N * 2 * 3), trailColA = new Float32Array(TRAIL_N * 2 * 3);
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3).setUsage(THREE.DynamicDrawUsage));
trailGeo.setAttribute('color', new THREE.BufferAttribute(trailColA, 3).setUsage(THREE.DynamicDrawUsage));
{ const idx = []; for (let i = 0; i < TRAIL_N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } trailGeo.setIndex(idx); }
const trail = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
trail.frustumCulled = false; trail.visible = false; scene.add(trail);
const trailS = []; for (let i = 0; i < TRAIL_N; i++) trailS.push({ b: new THREE.Vector3(), t: new THREE.Vector3(), k: 0 });
const _tb = new THREE.Vector3(), _tt = new THREE.Vector3(), _trelPrev = new THREE.Vector3(); let _trelHave = false;
function updateTrail(dt) {
  if (!swordHolder.visible) { trail.visible = false; _trelHave = false; return; }
  swordObj.localToWorld(_tb.set(0, bladeBase + (bladeTip - bladeBase) * 0.55, 0)); swordObj.localToWorld(_tt.set(0, bladeTip, 0));
  // speed of the tip relative to the head (so walking does not draw a trail)
  const hx = _tt.x - head.x, hy = _tt.y - head.y, hz = _tt.z - head.z;
  let sp = 0; if (_trelHave) sp = Math.hypot(hx - _trelPrev.x, hy - _trelPrev.y, hz - _trelPrev.z) / Math.max(dt, 1e-3);
  _trelPrev.set(hx, hy, hz); _trelHave = true;
  const last = trailS.pop(); last.b.copy(_tb); last.t.copy(_tt); last.k = Math.max(0, Math.min(1, (sp - 2.2) / 3)); trailS.unshift(last);
  let any = false;
  for (let i = 0; i < TRAIL_N; i++) {
    const S_ = trailS[i], f = S_.k * (1 - i / (TRAIL_N - 1)) * (st.eq >= 4 ? 0.45 : 0.25);
    S_.k *= Math.exp(-dt * 11);
    if (f > 0.01) { any = true; trailPos[i * 6] = S_.b.x; trailPos[i * 6 + 1] = S_.b.y; trailPos[i * 6 + 2] = S_.b.z; trailPos[i * 6 + 3] = S_.t.x; trailPos[i * 6 + 4] = S_.t.y; trailPos[i * 6 + 5] = S_.t.z; }
    else if (i > 0) trailPos.copyWithin(i * 6, i * 6 - 6, i * 6);   // faded out: collapse onto the previous sample (no stray streaks)
    else { trailPos[0] = S_.b.x; trailPos[1] = S_.b.y; trailPos[2] = S_.b.z; trailPos[3] = S_.t.x; trailPos[4] = S_.t.y; trailPos[5] = S_.t.z; }
    trailColA[i * 6] = 0; trailColA[i * 6 + 1] = 0; trailColA[i * 6 + 2] = 0;
    trailColA[i * 6 + 3] = trailCol.r * f; trailColA[i * 6 + 4] = trailCol.g * f; trailColA[i * 6 + 5] = trailCol.b * f;
  }
  trail.visible = any;
  if (any) { trailGeo.attributes.position.needsUpdate = true; trailGeo.attributes.color.needsUpdate = true; }
  if (bladeGlow) bladeGlow.material.opacity = (st.eq === 5 ? 0.18 : 0.1) + Math.sin(T * 5) * 0.05;
}
buildSword();
camera.add(swordHolder);
const gauntlet = new THREE.Group();
{
  const metal = new THREE.MeshStandardMaterial({ color: '#b8bec6', metalness: 0.7, roughness: 0.35 });
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.11), metal); hand.position.z = -0.02; gauntlet.add(hand);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.09, 10), metal); cuff.rotation.x = Math.PI / 2; cuff.position.z = 0.08; gauntlet.add(cuff);
}

// =====================================================================
//  MAPS: build all of them, each far away from the others
// =====================================================================
const maps = {};
const MAP_ORDER = ['island', 'desert', 'snow', 'volcano'];
function registerMap(def, ox, oz) {
  if (def.root) { def.root.position.set(ox, 0, oz); scene.add(def.root); }
  if (def.live) { def.live.position.set(ox, 0, oz); if (!def.live.parent) scene.add(def.live); }
  const W = (p, extra = {}) => p ? { ...p, x: p.x + ox, z: p.z + oz, ...extra } : null;
  const e = {
    id: def.id, def, ox, oz,
    cols: (def.colliders || []).map(([x, z, r]) => [x + ox, z + oz, r]),
    monsterArea: W(def.monsterArea), bossArena: W(def.bossArena), bossAltar: W(def.bossAltar), portal: W(def.portal),
    spawn: W(def.spawn),
    center: def.center ? { x: def.center.x + ox, z: def.center.z + oz } : { x: ox, z: oz },
  };
  maps[def.id] = e;
  e.objs = def.root ? bake(def.root) : [];
  if (def.live) e.objs.push(def.live);
  return e;
}
registerMap(buildIsland(), 0, 0);
const builders = { desert: buildDesert, snow: buildSnow, volcano: buildVolcano };
const mapApi = id => ({ THREE, mergeGeometries, smoothTex, mat, rand: seeded(id.length * 7919 + 27) });
[['desert', 1000], ['snow', 2000], ['volcano', 3000]].forEach(([id, ox]) => {
  try { const def = builders[id] && builders[id](mapApi(id)); if (def) registerMap(def, ox, 0); }
  catch (err) { console.error('map failed', id, err); }
});
const MAP_UNLOCK = Object.fromEntries(MAP_ORDER.map(id => [id, maps[id] ? (maps[id].def.unlockLevel || 1) : { island: 1, desert: 10, snow: 30, volcano: 50 }[id]]));
let cur = maps.island;

// =====================================================================
//  HUD
// =====================================================================
const hudC = document.createElement('canvas'); hudC.width = 640; hudC.height = 300;
const hudTex = new THREE.CanvasTexture(hudC); hudTex.colorSpace = THREE.SRGBColorSpace;
const hudMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.234),
  new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
hudMesh.position.set(0, -0.42, -1.0); hudMesh.rotation.x = -0.38; hudMesh.renderOrder = 1000; hudMesh.visible = false;
camera.add(hudMesh);
const flashMesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 10),
  new THREE.MeshBasicMaterial({ color: '#ff0000', side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false }));
flashMesh.renderOrder = 999; camera.add(flashMesh);
let flashT = 0, flashCol = 'red';
let msgText = '', msgT = 0;
function msg(text) {
  msgText = text; msgT = 3; uiDirty = true;
  const t = $('toast'); t.textContent = text; t.style.opacity = 1;
  clearTimeout(msg._h); msg._h = setTimeout(() => t.style.opacity = 0, 2600);
}
function coinIcon(g, x, y, r) {
  g.fillStyle = '#ffcc33'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  g.strokeStyle = '#b8860b'; g.lineWidth = r * 0.22; g.stroke();
  g.fillStyle = '#b8860b'; g.font = `bold ${r * 1.2}px system-ui,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', x, y + 1);
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
const lootCount = () => ITEMS.reduce((a, it) => a + (st.items[it.id] || 0), 0);
const lootValue = () => ITEMS.reduce((a, it) => a + (st.items[it.id] || 0) * it.value, 0);
function lobbyLabel() { try { const s = net.status; return s ? `${s.label || s.kind}${s.count ? ` (${s.count}/${s.max || 20})` : ''}` : 'Solo'; } catch (e) { return 'Solo'; } }
function bossHudInfo() {
  const F = bossFights[cur.id]; if (!F || !F.active || !F.b) return null;
  const A = cur.bossArena, h = head; if (!A || Math.hypot(h.x - A.x, h.z - A.z) > A.r + 25) return null;
  return { name: BOSSES[cur.id]?.name || 'Boss', hp: Math.max(0, F.b.hp), max: F.b.maxHp };
}
function bar(g, x, y, w, h, frac, c1, c2, back) {
  g.fillStyle = back; roundRect(g, x, y, w, h, h / 2); g.fill();
  if (frac > 0) {
    const fw = Math.max(h, w * Math.min(1, frac)), grd = g.createLinearGradient(0, y, 0, y + h);
    grd.addColorStop(0, c1); grd.addColorStop(1, c2); g.fillStyle = grd; roundRect(g, x, y, fw, h, h / 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.28)'; roundRect(g, x + h * 0.3, y + 3, Math.max(0, fw - h * 0.6), h * 0.28, h * 0.14); g.fill();
  }
  g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2; roundRect(g, x, y, w, h, h / 2); g.stroke();
}
let _uiKey = '', _domKey = '';
function drawUI() {
  uiDirty = false;
  const MH = maxHP(), hp = Math.ceil(st.hp), sw = SWORDS[st.eq], need = xpNeed(st.level), boss = bossHudInfo();
  const lob = lobbyLabel(), lc = lootCount(), lv = lootValue();
  // computer HUD (DOM) — only touched when something changed
  const bw = bagWeight(), bm = bagMax(), night = nightAmt > 0.5, qReady = quests.list().filter(q => q.done && !q.claimed).length, pvp = cur && head ? inPvp() : false;
  const dk = [hp, MH, st.level, st.xp, st.coins, st.eq, swordLvl(), st.med, lc, lv, lob, bw, night, qReady, pvp, talking, !!riding, boss ? boss.name + Math.round(boss.hp) : ''].join('|');
  if (dk !== _domKey) {
    _domKey = dk;
    $('hpfill').style.width = (hp / MH * 100) + '%';
    $('hpTxt').textContent = `❤ ${hp} / ${MH}`;
    $('lvlTxt').textContent = `⭐ Level ${st.level}`; $('xpfill').style.width = (st.xp / need * 100) + '%'; $('xpTxt').textContent = `${st.xp} / ${need} XP`;
    $('coinTxt').textContent = `🪙 ${st.coins} coins`;
    $('swordTxt').innerHTML = `⚔ <span style="color:${sw.blade}">${sw.name}</span> ${'★'.repeat(swordLvl())} (${swordDmg()} dmg)`;
    $('potTxt').textContent = `💊 ${st.med} / ${MAX_MED} medicine  (Q to heal)`;
    $('lootTxt').textContent = `🎒 Bag ${bw} / ${bm}${bw >= bm ? ' — FULL' : ''}`;
    $('lobbyTxt').style.color = ''; 
    $('timeTxt').textContent = `${night ? '🌙 Night' : '☀ Day'}${pvp ? ' · ⚔ PvP ARENA' : ''}${riding ? ' · 🐎 Riding (F to get off)' : ''}${talking ? ' · 🎤 Talking' : ''}`;
    $('questTxt').textContent = qReady ? `📜 ${qReady} quest reward${qReady > 1 ? 's' : ''} to claim!` : '';
    $('lobbyTxt').textContent = `🌐 ${lob} · ${st.name}`;
    const bb = $('bossbar');
    if (boss) { bb.style.display = 'block'; $('bossName').textContent = boss.name; $('bossFill').style.width = (boss.hp / boss.max * 100) + '%'; } else bb.style.display = 'none';
  }
  // VR HUD (canvas texture) — only redrawn + uploaded in VR, and only when it would look different
  if (!hudMesh.visible) return;
  const vk = dk + '|' + (msgT > 0 ? msgText : '') + '|' + flying;
  if (vk === _uiKey) return; _uiKey = vk;
  const g = hudC.getContext('2d');
  g.clearRect(0, 0, 640, 300);
  const bgG = g.createLinearGradient(0, 0, 0, 300); bgG.addColorStop(0, 'rgba(30,36,56,0.82)'); bgG.addColorStop(1, 'rgba(12,15,26,0.82)');
  g.fillStyle = bgG; roundRect(g, 4, 4, 632, 292, 28); g.fill();
  g.strokeStyle = 'rgba(255,214,120,0.55)'; g.lineWidth = 3; roundRect(g, 5, 5, 630, 290, 27); g.stroke();
  bar(g, 26, 18, 588, 38, hp / MH, hp > MH * 0.3 ? '#ff6b73' : '#ffae4a', hp > MH * 0.3 ? '#c42530' : '#e06a10', '#2a0e10');
  g.fillStyle = '#fff'; g.font = 'bold 26px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,0.5)'; g.strokeText(`❤ ${hp} / ${MH}`, 320, 38); g.fillText(`❤ ${hp} / ${MH}`, 320, 38);
  g.textAlign = 'left'; g.fillStyle = '#ffe08a'; g.font = 'bold 24px system-ui,sans-serif'; g.fillText(`Lv ${st.level}`, 28, 80);
  bar(g, 110, 70, 504, 20, st.xp / need, '#8fd0ff', '#2f8de0', '#1d2a40');
  coinIcon(g, 46, 122, 17); g.textAlign = 'left'; g.fillStyle = '#ffe08a'; g.font = 'bold 30px system-ui,sans-serif'; g.fillText(String(st.coins), 72, 123);
  g.fillStyle = sw.blade; roundRect(g, 230, 108, 10, 28, 4); g.fill(); g.fillStyle = '#fff'; g.font = 'bold 26px system-ui,sans-serif'; g.fillText(sw.name, 250, 123);
  g.fillStyle = '#ff8a9c'; g.font = 'bold 24px system-ui,sans-serif'; g.fillText(`💊 ${st.med} medicine`, 30, 162);
  g.fillStyle = bw >= bm ? '#ff8a7a' : '#9ad7ff'; g.fillText(`🎒 ${bw}/${bm}`, 250, 162);
  g.fillStyle = night ? '#a8b8ff' : '#ffe08a'; g.fillText(`${night ? '🌙' : '☀'}${pvp ? ' ⚔PvP' : ''}${talking ? ' 🎤' : ''}${qReady ? ' 📜' + qReady : ''}`, 440, 162);
  if (boss) {
    g.fillStyle = '#ffd27a'; g.font = 'bold 22px system-ui,sans-serif'; g.fillText(boss.name, 30, 200);
    bar(g, 230, 188, 384, 24, boss.hp / boss.max, '#d36bff', '#7a1fc1', '#2a0e10');
  } else { g.fillStyle = '#93a0b8'; g.font = '20px system-ui,sans-serif'; g.fillText(`${lob} · ${st.name}`, 30, 200); }
  g.textAlign = 'center';
  if (msgT > 0) { g.fillStyle = '#ffe9a8'; g.font = 'bold 26px system-ui,sans-serif'; g.fillText(msgText, 320, 255); }
  else { g.fillStyle = flying ? '#7df9ff' : '#93a0b8'; g.font = '20px system-ui,sans-serif'; g.fillText(flying ? 'FLY MODE · left stick fly · right stick up/down · trigger fast' : riding ? 'Y: get off the horse · swing arms to gallop' : 'X/A: heal · Y: ride horse · B: talk (rooms)', 320, 255); }
  hudTex.needsUpdate = true;
}

// =====================================================================
//  BOARDS (shops, portal, room code, boss altar) — point + trigger / click
// =====================================================================
const boards = [];
const Yaxis = new THREE.Vector3(0, 1, 0);
function makeBoard(mapId, x, y, z, rotY, w, cw, ch, cfg) {
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w * ch / cw), new THREE.MeshBasicMaterial({ map: tex, fog: false, toneMapped: false }));
  mesh.position.set(x, y, z); mesh.rotation.y = rotY; scene.add(mesh);
  const b = { mapId, mesh, c, tex, cw, ch, x, z, hover: -1, note: '', noteT: 0, _k: '', ...cfg };
  boards.push(b); return b;
}
function drawBoard(b) {
  const k = b.key(b) + '|' + b.hover + '|' + b.note;
  if (k === b._k) return; b._k = k;
  const g = b.c.getContext('2d');
  g.textBaseline = 'middle';
  b.draw(g, b); b.tex.needsUpdate = true;
}
function boardNote(b, t) { b.note = t; b.noteT = 2.5; }
function boardBg(g, b, title) {
  g.fillStyle = '#3b2414'; g.fillRect(0, 0, b.cw, b.ch);
  g.fillStyle = '#5a3a22'; g.fillRect(10, 10, b.cw - 20, b.ch - 20);
  g.textAlign = 'center'; g.fillStyle = '#ffe2a8'; g.font = 'bold 48px Georgia, serif'; g.fillText(title, b.cw / 2 - (b.coins ? 60 : 0), 46);
  if (b.coins) { coinIcon(g, b.cw - 160, 46, 20); g.fillStyle = '#ffe08a'; g.font = 'bold 34px system-ui,sans-serif'; g.textAlign = 'left'; g.fillText(String(st.coins), b.cw - 132, 48); }
}
function btn(g, b, i, x, y, w, h, fill, hoverFill) {
  g.fillStyle = b.hover === i ? hoverFill : fill; roundRect(g, x, y, w, h, 12); g.fill();
  if (b.hover === i) { g.strokeStyle = '#ffd27a'; g.lineWidth = 4; g.stroke(); }
}
function footer(g, b, text) {
  g.textAlign = 'center';
  if (b.note) { g.fillStyle = '#ffd27a'; g.font = 'bold 28px system-ui,sans-serif'; g.fillText(b.note, b.cw / 2, b.ch - 32); }
  else { g.fillStyle = '#c9b08a'; g.font = '24px system-ui,sans-serif'; g.fillText(text, b.cw / 2, b.ch - 32); }
}
function boardFront(info, dist, y) { const off = new THREE.Vector3(0, y, dist).applyAxisAngle(Yaxis, info.rotY); return [info.x + off.x, off.y, info.z + off.z]; }

// ---------- tabbed list boards (blacksmith, trader) ----------
function tabs(g, b, idxBase, labels, active, y, h, x0 = 24, w = 976) {
  const tw = (w - (labels.length - 1) * 10) / labels.length, rects = [];
  labels.forEach((L, i) => {
    const x = x0 + i * (tw + 10), on = i === active;
    g.fillStyle = on ? '#c8893f' : b.hover === idxBase + i ? '#7a4f2c' : '#3e2414'; roundRect(g, x, y, tw, h, 10); g.fill();
    if (b.hover === idxBase + i) { g.strokeStyle = '#ffd27a'; g.lineWidth = 3; g.stroke(); }
    g.fillStyle = on ? '#2a170c' : '#f3dcb2'; g.font = `bold ${h > 44 ? 30 : 24}px system-ui,sans-serif`; g.textAlign = 'center'; g.fillText(L, x + tw / 2, y + h / 2 + 1);
    rects.push([x, y, tw, h]);
  });
  return rects;
}
function costText(g, x, y, coins, mats, afford) {   // right-aligned cost: "120 (coin)  2 Leather, 1 Iron"
  g.textAlign = 'right'; g.font = 'bold 24px system-ui,sans-serif';
  const mt = matsText(mats); let rx = x;
  if (mt) { g.fillStyle = hasMats(mats) ? '#9be89b' : '#ff8a7a'; g.fillText(mt, rx, y); rx -= g.measureText(mt).width + 18; }
  if (coins) { g.fillStyle = st.coins >= coins ? '#ffe08a' : '#ff6b6b'; g.fillText(String(coins), rx, y); coinIcon(g, rx - g.measureText(String(coins)).width - 18, y, 12); }
  if (!coins && !mt) { g.fillStyle = '#9be89b'; g.fillText('FREE', rx, y); }
}
const stars = n => '★'.repeat(n) + '☆'.repeat(MAX_UPGRADE - n);
const ROWS_Y = 204, ROW_H = 56, PER_PAGE = 7;
// --- BLACKSMITH: Buy + Upgrade tabs (swords, helmets, chest, legs, gear)
const SADDLE = { name: 'Saddle', price: 60, mats: { leather: 4 } };
const BAG_COST = n => ({ price: 50 * n, mats: { leather: 3 * n } });
{
  const s = maps.island.def.extra.smithStall, [x, y, z] = boardFront(s, 1.95, 2.3);
  const CATS = ['SWORDS', 'HELMETS', 'CHEST', 'LEGS', 'GEAR'];
  const catKind = c => ['sword', 'helmet', 'chest', 'legs', 'gear'][c];
  // build the row list for the current tab/category
  function rows(b) {
    const k = catKind(b.cat), list = [];
    if (k === 'gear') {
      if (b.tab === 0) {
        list.push({ name: SADDLE.name, sub: 'Lets you ride wild horses', price: SADDLE.price, mats: SADDLE.mats, color: '#8a5a32', state: st.saddle ? 'OWNED' : null,
          act() { if (st.saddle) return 'You already have a saddle'; if (!pay(SADDLE.price, SADDLE.mats)) return null; st.saddle = true; craftDone('saddle', 'Saddle'); return 'Saddle crafted! Find a wild horse and press F / grip to ride'; } });
        if (st.bag < 3) { const c = BAG_COST(st.bag + 1); list.push({ name: `Bigger Bag ${st.bag + 1}`, sub: `Carry ${bagMax() + 15} weight`, price: c.price, mats: c.mats, color: '#a0703f',
          act() { if (!pay(c.price, c.mats)) return null; st.bag++; craftDone('bag', 'Bag'); return `Your bag now holds ${bagMax()}!`; } }); }
        else list.push({ name: 'Biggest Bag', sub: `Holds ${bagMax()}`, color: '#a0703f', state: 'MAXED' });
      } else list.push({ name: 'Nothing to upgrade here', sub: 'Upgrade swords and armour in the other tabs', color: '#555', state: '' });
      return list;
    }
    const items = k === 'sword' ? SWORDS : ARMOR[k];
    items.forEach((it, i) => {
      if (k !== 'sword' && i === 0) return;   // "no armour"
      const owned = k === 'sword' ? st.owned[i] : st.ownedArmor[k][i], eq = k === 'sword' ? st.eq === i : st.armor[k] === i;
      const lvl = (st.up[k][i] || 0);
      const stat = k === 'sword' ? `Damage ${Math.round(it.dmg * upgradeBonus('sword', lvl))}` : `Armour ${Math.round(((it.def || 0) + upgradeBonus(k, lvl)) * 100)}%`;
      if (b.tab === 0) {
        list.push({ name: it.name, sub: stat, price: it.price || 0, mats: it.mats || {}, color: it.blade || it.color || '#999', state: eq ? 'EQUIPPED' : owned ? 'EQUIP' : null,
          act() {
            if (owned) { if (k === 'sword') { st.eq = i; buildSword(); } else { st.armor[k] = i; buildFPArmor(); } changed(); return `Equipped ${it.name}`; }
            if (!pay(it.price || 0, it.mats || {})) return null;
            if (k === 'sword') { st.owned[i] = true; st.eq = i; buildSword(); } else { st.ownedArmor[k][i] = true; st.armor[k] = i; buildFPArmor(); }
            craftDone(k, it.name); return `You got the ${it.name}!`;
          } });
      } else if (owned) {
        if (lvl >= MAX_UPGRADE) { list.push({ name: `${it.name}  ${stars(lvl)}`, sub: stat, color: it.blade || it.color, state: 'MAX' }); return; }
        let c = { coins: 0, mats: {} }; try { c = upgradeCost(k, i, lvl + 1) || c; } catch (e) {}
        list.push({ name: `${it.name}  ${stars(lvl)}`, sub: `${stat} → level ${lvl + 1}`, price: c.coins || 0, mats: c.mats || {}, color: it.blade || it.color, state: null,
          act() { if (!pay(c.coins || 0, c.mats || {})) return null; st.up[k][i] = lvl + 1; if (k === 'sword' && st.eq === i) buildSword(); if (k !== 'sword') buildFPArmor();
            try { quests.event('upgrade', { kind: k }); } catch (e) {} sfx.level(); changed(); save(); return `${it.name} upgraded to level ${lvl + 1}!`; } });
      }
    });
    if (!list.length) list.push({ name: b.tab ? 'Buy something first to upgrade it' : 'Nothing here', sub: '', color: '#555', state: '' });
    return list;
  }
  function pay(coins, mats) {
    if (st.coins < coins || !hasMats(mats)) { sfx.no(); npcSay('smith', 'poor'); return false; }
    st.coins -= coins; payMats(mats); return true;
  }
  function craftDone(kind, name) { sfx.buy(); npcSay('smith', 'buy'); try { quests.event('craft', { kind }); } catch (e) {} msg(`New: ${name}!`); changed(); save(); }
  makeBoard('island', x, y, z, s.rotY, 2.4, 1024, 700, {
    coins: true, tab: 0, cat: 0, page: 0,
    rects(b) {
      const r = [...[0, 1].map(i => [24 + i * 493, 82, 483, 52]), ...CATS.map((_, i) => [24 + i * 197.6, 142, 187.6, 46])];
      const L = rows(b), start = b.page * PER_PAGE;
      for (let i = 0; i < PER_PAGE; i++) r.push(i < L.length - start ? [24, ROWS_Y + i * ROW_H, 976, ROW_H - 4] : [0, 0, 0, 0]);
      r.push([24, 600, 120, 44], [880, 600, 120, 44]);
      return r;
    },
    key: b => [b.tab, b.cat, b.page, st.coins, st.eq, st.owned.join(), JSON.stringify(st.armor), JSON.stringify(st.ownedArmor), JSON.stringify(st.up), JSON.stringify(st.mats), st.saddle, st.bag].join('|'),
    draw(g, b) {
      boardBg(g, b, 'BLACKSMITH');
      tabs(g, b, 0, ['BUY', 'UPGRADE'], b.tab, 82, 52);
      tabs(g, b, 2, CATS, b.cat, 142, 46);
      const L = rows(b), pages = Math.max(1, Math.ceil(L.length / PER_PAGE)); b.page = Math.min(b.page, pages - 1);
      L.slice(b.page * PER_PAGE, b.page * PER_PAGE + PER_PAGE).forEach((r, i) => {
        const y = ROWS_Y + i * ROW_H, cy = y + (ROW_H - 4) / 2;
        btn(g, b, 7 + i, 24, y, 976, ROW_H - 4, '#46291a', '#8a5a35');
        g.fillStyle = r.color || '#999'; g.fillRect(40, cy - 18, 12, 36);
        g.textAlign = 'left'; g.fillStyle = '#fff'; g.font = 'bold 28px system-ui,sans-serif'; g.fillText(r.name, 66, cy - 8);
        g.fillStyle = '#d9c3a3'; g.font = '20px system-ui,sans-serif'; g.fillText(r.sub || '', 66, cy + 16);
        if (r.state !== null && r.state !== undefined) { g.textAlign = 'right'; g.font = 'bold 28px system-ui,sans-serif'; g.fillStyle = r.state === 'EQUIP' ? '#9ad7ff' : '#6dff8a'; g.fillText(r.state, 980, cy); }
        else costText(g, 980, cy, r.price, r.mats);
      });
      if (pages > 1) {
        btn(g, b, 14, 24, 600, 120, 44, '#3e2414', '#7a4f2c'); btn(g, b, 15, 880, 600, 120, 44, '#3e2414', '#7a4f2c');
        g.fillStyle = '#fff'; g.font = 'bold 26px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText('◀', 84, 623); g.fillText('▶', 940, 623); g.fillText(`${b.page + 1} / ${pages}`, 512, 623);
      }
      g.textAlign = 'left'; g.fillStyle = '#c9b08a'; g.font = '20px system-ui,sans-serif';
      const have = (MATERIALS || []).filter(m => st.mats[m.id] > 0).map(m => `${st.mats[m.id]} ${m.name}`).join(' · ');
      if (!b.note) g.fillText(have ? `You have: ${have}` : 'Get materials by trading animal pelts at the TRADER', 30, 668);
      footer(g, b, '');
    },
    click(i, b) {
      sfx.click();
      if (i < 2) { b.tab = i; b.page = 0; return; }
      if (i < 7) { b.cat = i - 2; b.page = 0; return; }
      if (i === 14) { b.page = Math.max(0, b.page - 1); return; }
      if (i === 15) { b.page++; return; }
      const r = rows(b)[b.page * PER_PAGE + (i - 7)]; if (!r || !r.act) return;
      const res = r.act(); if (res) boardNote(b, res);
    },
  });
}
// --- TRADER: sell loot, trade pelts for materials (Mirage style), buy medicine
{
  const s = maps.island.def.extra.traderStall, [x, y, z] = boardFront(s, 1.95, 2.3);
  const TT = ['SELL LOOT', 'TRADE PELTS', 'MEDICINE'];
  const tradeOf = id => (PELT_TRADES || []).find(t => t.pelt === id) || { gives: {} };
  function rows(b) {
    const list = [];
    if (b.tab === 0) {
      for (const it of ITEMS.filter(it => st.items[it.id] > 0).sort((a, c) => c.value - a.value))
        list.push({ name: it.name, sub: `you have ${st.items[it.id]}`, color: it.color, nameCol: RARE_COLORS[it.rare || 0], right: `sell for ${it.value}`,
          act() { st.items[it.id]--; st.coins += it.value; sfx.coin(); try { quests.event('sell', { n: 1 }); quests.event('coins', { n: it.value }); } catch (e) {} changed(); return `Sold ${it.name} for ${it.value} coins`; } });
      if (!list.length) list.push({ name: 'Bring me loot from monsters and bosses!', sub: '', color: '#555' });
    } else if (b.tab === 1) {
      for (const p of (PELTS || []).filter(p => st.pelts[p.id] > 0)) {
        const gv = tradeOf(p.id).gives;
        list.push({ name: p.name, sub: `you have ${st.pelts[p.id]} · or sell for ${p.value} coins`, color: p.color, right: `→ ${matsText(gv) || 'nothing'}`,
          act() {
            const w = Object.entries(gv).reduce((a, [k, n]) => a + (MAT[k]?.weight || 1) * n, 0) - (p.weight || 1);
            if (w > 0 && !bagFits(w)) { sfx.no(); return 'Your bag is too full for that'; }
            st.pelts[p.id]--; for (const [k, n] of Object.entries(gv)) st.mats[k] = (st.mats[k] || 0) + n;
            sfx.buy(); npcSay('trader', 'trade'); changed(); return `Traded ${p.name} for ${matsText(gv)}`;
          } });
      }
      if (!list.length) list.push({ name: 'Hunt animals and bring me their pelts!', sub: 'I trade pelts for leather, iron, steel and more', color: '#555' });
    } else {
      list.push({ name: 'Medicine', sub: `Heals half your health · you have ${st.med} / ${MAX_MED}`, color: '#7dff9a', right: `${MED_PRICE}`, coin: true,
        act() {
          if (st.med >= MAX_MED) { sfx.no(); return 'You can\'t carry more medicine'; }
          if (!bagFits(0.5)) { sfx.no(); return 'Your bag is full'; }
          if (st.coins < MED_PRICE) { sfx.no(); npcSay('trader', 'poor'); return `You need ${MED_PRICE - st.coins} more coins`; }
          st.coins -= MED_PRICE; st.med++; sfx.buy(); npcSay('trader', 'medicine'); changed(); return 'Bought medicine! Press the heal button (X / A, or Q) to use it';
        } });
    }
    return list;
  }
  makeBoard('island', x, y, z, s.rotY, 2.4, 1024, 700, {
    coins: true, tab: 0, page: 0,
    rects(b) {
      const r = TT.map((_, i) => [24 + i * 329.3, 82, 319.3, 52]);
      const L = rows(b), start = b.page * PER_PAGE;
      for (let i = 0; i < PER_PAGE; i++) r.push(i < L.length - start ? [24, ROWS_Y - 50 + i * ROW_H, 976, ROW_H - 4] : [0, 0, 0, 0]);
      r.push([24, 600, 120, 44], [880, 600, 120, 44], b.tab === 2 ? [0, 0, 0, 0] : [170, 598, 684, 48]);
      return r;
    },
    key: b => [b.tab, b.page, st.coins, st.med, JSON.stringify(st.items), JSON.stringify(st.pelts), JSON.stringify(st.mats)].join('|'),
    draw(g, b) {
      boardBg(g, b, 'TRADER');
      tabs(g, b, 0, TT, b.tab, 82, 52);
      const L = rows(b), pages = Math.max(1, Math.ceil(L.length / PER_PAGE)); b.page = Math.min(b.page, pages - 1);
      L.slice(b.page * PER_PAGE, b.page * PER_PAGE + PER_PAGE).forEach((r, i) => {
        const y = ROWS_Y - 50 + i * ROW_H, cy = y + (ROW_H - 4) / 2;
        btn(g, b, 3 + i, 24, y, 976, ROW_H - 4, '#46291a', '#8a5a35');
        g.fillStyle = r.color || '#999'; g.beginPath(); g.arc(52, cy, 14, 0, 7); g.fill();
        g.textAlign = 'left'; g.fillStyle = r.nameCol || '#fff'; g.font = 'bold 27px system-ui,sans-serif'; g.fillText(r.name, 80, cy - (r.sub ? 8 : 0));
        if (r.sub) { g.fillStyle = '#d9c3a3'; g.font = '20px system-ui,sans-serif'; g.fillText(r.sub, 80, cy + 16); }
        if (r.right) { g.textAlign = 'right'; g.fillStyle = '#ffe08a'; g.font = 'bold 25px system-ui,sans-serif'; g.fillText(r.right, 980, cy); if (r.coin) coinIcon(g, 980 - g.measureText(r.right).width - 20, cy, 12); }
      });
      if (pages > 1) {
        btn(g, b, 10, 24, 600, 120, 44, '#3e2414', '#7a4f2c'); btn(g, b, 11, 880, 600, 120, 44, '#3e2414', '#7a4f2c');
        g.fillStyle = '#fff'; g.font = 'bold 26px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText('◀', 84, 623); g.fillText('▶', 940, 623);
      }
      if (b.tab !== 2) {
        btn(g, b, 12, 170, 598, 684, 48, '#2c6a2a', '#3f8a3a');
        g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold 26px system-ui,sans-serif';
        const peltCoins = (PELTS || []).reduce((a, p) => a + st.pelts[p.id] * p.value, 0);
        g.fillText(b.tab === 0 ? `SELL ALL LOOT → ${lootValue()} coins` : `SELL ALL PELTS → ${peltCoins} coins`, 512, 623);
      }
      g.textAlign = 'left'; g.fillStyle = '#9ad7ff'; g.font = '20px system-ui,sans-serif'; g.fillText(`🎒 Bag ${bagWeight()} / ${bagMax()}`, 30, 576 + 0);
      footer(g, b, '');
    },
    click(i, b) {
      sfx.click();
      if (i < 3) { b.tab = i; b.page = 0; return; }
      if (i === 10) { b.page = Math.max(0, b.page - 1); return; }
      if (i === 11) { b.page++; return; }
      if (i === 12) {
        if (b.tab === 0) {
          const v = lootValue(); if (!v) { sfx.no(); boardNote(b, 'You have no loot to sell'); return; }
          const n = lootCount(); for (const it of ITEMS) st.items[it.id] = 0;
          st.coins += v; sfx.buy(); npcSay('trader', 'sell'); try { quests.event('sell', { n }); quests.event('coins', { n: v }); } catch (e) {} boardNote(b, `Sold everything for ${v} coins!`); changed(); save();
        } else {
          const v = (PELTS || []).reduce((a, p) => a + st.pelts[p.id] * p.value, 0); if (!v) { sfx.no(); boardNote(b, 'You have no pelts'); return; }
          for (const p of PELTS) st.pelts[p.id] = 0; st.coins += v; sfx.buy(); npcSay('trader', 'sell'); boardNote(b, `Sold all pelts for ${v} coins!`); changed(); save();
        }
        return;
      }
      const r = rows(b)[b.page * PER_PAGE + (i - 3)]; if (!r || !r.act) return;
      const res = r.act(); if (res) boardNote(b, res); save();
    },
  });
}
// --- room code stand (6-digit private rooms + friends-only voice chat)
let roomEntry = '';
const voice = () => (net && net.voice) || null;
const inRoom = () => { try { return net.status && net.status.kind === 'room'; } catch (e) { return false; } };
{
  const K = maps.island.def.extra.KIOSK;
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLR', '0', '⌫'];
  const rects = [...keys.map((_, i) => [94 + (i % 3) * 196, 250 + Math.floor(i / 3) * 86, 186, 76]), [64, 600, 310, 80], [394, 600, 310, 80], [64, 700, 310, 72], [394, 700, 310, 72]];
  makeBoard('island', K.x - 0.02, 1.65, K.z, K.rotY, 1.7, 768, 860, {
    rects: () => rects,
    key: () => [roomEntry, lobbyLabel(), inRoom(), voice()?.enabled, voiceMutedAll].join('|'),
    draw(g, b) {
      boardBg(g, b, 'JOIN ROOM CODE');
      g.textAlign = 'center'; g.fillStyle = '#9ad7ff'; g.font = '26px system-ui,sans-serif'; g.fillText(`You are in: ${lobbyLabel()}`, 384, 100);
      g.fillStyle = '#1b120b'; roundRect(g, 124, 130, 520, 96, 16); g.fill();
      g.fillStyle = '#ffe08a'; g.font = 'bold 58px monospace'; g.fillText((roomEntry + '______').slice(0, 6).split('').join(' '), 384, 180);
      keys.forEach((k, i) => { const [x, y, w, h] = rects[i]; btn(g, b, i, x, y, w, h, '#46291a', '#8a5a35'); g.fillStyle = '#fff'; g.font = 'bold 40px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText(k, x + w / 2, y + h / 2 + 2); });
      btn(g, b, 12, ...rects[12], '#2c6a2a', '#3f8a3a'); btn(g, b, 13, ...rects[13], '#2f4f8a', '#3f66b0');
      g.fillStyle = '#fff'; g.font = 'bold 30px system-ui,sans-serif'; g.fillText('JOIN ROOM', 219, 641); g.fillText('PUBLIC LOBBY', 549, 641);
      const vOn = !!voice()?.enabled, room = inRoom();
      btn(g, b, 14, ...rects[14], room ? (vOn ? '#2c6a2a' : '#5a3a22') : '#333', room ? '#3f8a3a' : '#333');
      btn(g, b, 15, ...rects[15], room ? '#5a3a22' : '#333', room ? '#8a5a35' : '#333');
      g.fillStyle = room ? '#fff' : '#888'; g.font = 'bold 26px system-ui,sans-serif';
      g.fillText(vOn ? '🎤 VOICE: ON' : '🎤 VOICE: OFF', 219, 737); g.fillText(voiceMutedAll ? '🔇 UNMUTE ALL' : '🔇 MUTE ALL', 549, 737);
      footer(g, b, room ? 'Voice: hold B (VR) or V (computer) to talk to friends' : 'Voice chat only works in private rooms with friends');
    },
    async click(i, b) {
      sfx.click();
      if (i < 12) { const k = keys[i]; if (k === 'CLR') roomEntry = ''; else if (k === '⌫') roomEntry = roomEntry.slice(0, -1); else if (roomEntry.length < 6) roomEntry += k; return; }
      if (i === 12) {
        if (roomEntry.length !== 6) { sfx.no(); boardNote(b, 'Type 6 numbers first'); return; }
        boardNote(b, `Joining room ${roomEntry}...`);
        let ok = false; try { ok = await net.joinRoom(roomEntry); } catch (e) {}
        boardNote(b, ok ? `You joined room ${roomEntry}!` : 'Could not join (room full or offline)'); if (ok) { sfx.buy(); msg(`Joined room ${roomEntry}`); } else sfx.no();
      } else if (i === 13) {
        boardNote(b, 'Going to a public lobby...');
        try { voice()?.disable(); await net.goPublic(); } catch (e) {}
        boardNote(b, 'You are in a public lobby'); msg('Joined a public lobby');
      } else if (i === 14) {
        if (!inRoom()) { sfx.no(); boardNote(b, 'Join a private room with friends first'); return; }
        const v = voice(); if (!v) { boardNote(b, 'Voice chat is not available'); return; }
        if (v.enabled) { v.disable(); boardNote(b, 'Voice chat off'); }
        else { boardNote(b, 'Asking for your microphone...'); let ok = false; try { ok = await v.enable(); } catch (e) {} boardNote(b, ok ? 'Voice on! Hold B / V to talk' : 'Microphone not allowed'); }
      } else if (i === 15) {
        if (!inRoom()) { sfx.no(); return; }
        voiceMutedAll = !voiceMutedAll; try { voice()?.muteAll(voiceMutedAll); } catch (e) {}
        boardNote(b, voiceMutedAll ? 'Everyone is muted' : 'Everyone can be heard');
      }
      uiDirty = true;
    },
  });
}
let voiceMutedAll = false;
// --- portals (one on every map)
const portalDiscs = [];
const swirlTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 10, 128, 128, 128); grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.3, '#b28cff'); grd.addColorStop(1, '#3a1a7a');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 6;
  for (let k = 0; k < 6; k++) { g.beginPath(); for (let a = 0; a < 7; a += 0.05) { const r = a * 17; g.lineTo(128 + Math.cos(a + k * 1.05) * r, 128 + Math.sin(a + k * 1.05) * r); } g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
function buildPortal(e) {
  const P = e.portal; if (!P) return;
  const grp = new THREE.Group(); grp.position.set(P.x, 0, P.z); grp.rotation.y = P.rotY; scene.add(grp);
  const stone = mat('#7d7a86', { flatShading: true }), dark = mat('#4f4c58', { flatShading: true });
  for (const sx of [-1.9, 1.9]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.8, 4.2, 0.8), stone); p.position.set(sx, 2.1, 0); grp.add(p); }
  const top = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.7, 1.0), dark); top.position.y = 4.5; grp.add(top);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 0.2, 24), dark); base.position.y = 0.1; base.scale.z = 0.5; grp.add(base);
  shadowed(grp);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1.5, 40), new THREE.MeshBasicMaterial({ map: swirlTex, side: THREE.DoubleSide, fog: false, transparent: true, opacity: 0.92 }));
  disc.position.y = 2.1; grp.add(disc); portalDiscs.push(disc);
  const c = Math.cos(P.rotY), s = Math.sin(P.rotY);
  e.cols.push([P.x + c * 1.9, P.z - s * 1.9, 0.6], [P.x - c * 1.9, P.z + s * 1.9, 0.6], [P.x, P.z, 0.9]);
  // board beside the arch
  const off = new THREE.Vector3(3.6, 1.7, 0.4).applyAxisAngle(Yaxis, P.rotY);
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.1, 0.2), mat('#5a341b')); post.position.set(P.x + off.x, 0.55, P.z + off.z); scene.add(post);
  makeBoard(e.id, P.x + off.x, 1.75, P.z + off.z, P.rotY - 0.35, 1.8, 768, 560, {
    rects: () => MAP_ORDER.map((_, i) => [30, 100 + i * 100, 708, 88]),
    key: () => st.level + cur.id + MAP_ORDER.map(id => !!maps[id]).join(),
    draw(g, b) {
      boardBg(g, b, 'PORTAL');
      MAP_ORDER.forEach((id, i) => {
        const y = 100 + i * 100, cy = y + 44, need = MAP_UNLOCK[id], open = st.level >= need && maps[id], here = cur.id === id;
        btn(g, b, i, 30, y, 708, 88, here ? '#2f4f8a' : open ? '#46291a' : '#2a2a2a', open ? '#8a5a35' : '#3a3a3a');
        g.textAlign = 'left'; g.fillStyle = open || here ? '#fff' : '#888'; g.font = 'bold 36px system-ui,sans-serif';
        g.fillText({ island: '🏝 Island', desert: '🏜 Desert', snow: '❄ Snow', volcano: '🌋 Volcano' }[id], 54, cy);
        g.textAlign = 'right'; g.font = 'bold 30px system-ui,sans-serif';
        if (here) { g.fillStyle = '#9ad7ff'; g.fillText('YOU ARE HERE', 714, cy); }
        else if (!maps[id]) { g.fillStyle = '#888'; g.fillText('COMING SOON', 714, cy); }
        else if (open) { g.fillStyle = '#6dff8a'; g.fillText('TRAVEL', 714, cy); }
        else { g.fillStyle = '#ff9a6b'; g.fillText(`🔒 Level ${need}`, 714, cy); }
      });
      footer(g, b, 'Level up by beating monsters and bosses');
    },
    click(i, b) {
      const id = MAP_ORDER[i]; if (!id || id === cur.id) return;
      if (!maps[id]) { sfx.no(); return; }
      if (!flying && st.level < MAP_UNLOCK[id]) { sfx.no(); boardNote(b, `Reach level ${MAP_UNLOCK[id]} to unlock!`); return; }
      travelTo(id);
    },
  });
}
// --- boss altars
function buildAltar(e) {
  const A = e.bossAltar, def = BOSSES[e.id]; if (!A || !def) return;
  const stone = mat('#5a5560', { flatShading: true });
  const ped = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.0, 0.7), stone); ped.position.set(A.x, 0.5, A.z); ped.rotation.y = A.rotY; scene.add(shadowed(ped));
  const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.28, 1), mat('#e9e2cf')); skull.position.set(A.x, 1.2, A.z); scene.add(skull);
  e.cols.push([A.x, A.z, 0.9]);
  const off = new THREE.Vector3(0, 2.2, 0.05).applyAxisAngle(Yaxis, A.rotY);
  makeBoard(e.id, A.x + off.x, 2.25, A.z + off.z, A.rotY, 2.0, 768, 470, {
    rects: () => [[84, 250, 600, 110]],
    key: () => { const F = bossFights[e.id]; return [F?.active, F?.active ? Math.round(F.b.hp / F.b.maxHp * 100) : 0, Math.ceil(Math.max(0, (F?.cdUntil || 0) - Date.now()) / 1000), playersInArena(e.id).length, st.level].join(); },
    draw(g, b) {
      const F = bossFights[e.id];
      g.fillStyle = '#1f1418'; g.fillRect(0, 0, b.cw, b.ch); g.fillStyle = '#3a2228'; g.fillRect(10, 10, b.cw - 20, b.ch - 20);
      g.textAlign = 'center'; g.fillStyle = '#ffcf6b'; g.font = 'bold 50px Georgia, serif'; g.fillText(def.name, 384, 60);
      g.fillStyle = st.level >= def.level ? '#9be89b' : '#ff9a6b'; g.font = '28px system-ui,sans-serif'; g.fillText(`Recommended level ${def.level}  ·  you are level ${st.level}`, 384, 115);
      g.fillStyle = '#d9c3a3'; g.font = '26px system-ui,sans-serif'; g.fillText(`Knights in the arena: ${playersInArena(e.id).length}  ·  Reward: ${def.xp} XP`, 384, 165);
      const cd = Math.ceil(Math.max(0, (F?.cdUntil || 0) - Date.now()) / 1000);
      let label = 'START BOSS FIGHT', fill = '#8a1f1f', hov = '#b52a2a';
      if (F?.active) { label = `FIGHT ON! Boss HP ${Math.round(F.b.hp / F.b.maxHp * 100)}%`; fill = hov = '#4a2a5a'; }
      else if (cd > 0) { label = `Boss returns in ${cd}s`; fill = hov = '#333'; }
      btn(g, b, 0, 84, 250, 600, 110, fill, hov);
      g.fillStyle = '#fff'; g.font = 'bold 38px system-ui,sans-serif'; g.fillText(label, 384, 306);
      footer(g, b, 'Everyone who helps gets the reward!');
    },
    click(i, b) {
      const F = bossFights[e.id];
      if (F?.active || (F?.cdUntil || 0) > Date.now()) { sfx.no(); return; }
      sfx.click(); boardNote(b, 'The boss is coming...');
      try { net.sendHost('bossStart', { map: e.id }); } catch (err) {}
    },
  });
}
for (const id of MAP_ORDER) if (maps[id]) {
  const e = maps[id], before = new Set(scene.children);
  buildPortal(e); buildAltar(e);
  // bake the new static stone pieces of this map's portal + altar together; keep the rest (disc, boards) as they are
  const grp = new THREE.Group();
  for (const o of [...scene.children]) if (!before.has(o)) { if (boards.some(b => b.mesh === o)) { e.objs.push(o); continue; } grp.attach(o); }
  const disc = portalDiscs[portalDiscs.length - 1];
  if (disc && disc.parent && grp.getObjectById(disc.id)) { disc.userData.noBake = true; }
  scene.add(grp); e.objs.push(...bake(grp));
}
for (const b of boards) { const e = maps[b.mapId]; if (e && !e.objs.includes(b.mesh)) e.objs.push(b.mesh); }
function showOnlyMap(id) { for (const mid of MAP_ORDER) { const e = maps[mid]; if (e) for (const o of e.objs) o.visible = mid === id; } }

// medicine: the heal button (like elixirs) — heals half your health over a moment
let healT = 0, healPerSec = 0;
function drinkPotion() {
  if (healT > 0) return;
  if (st.hp >= maxHP()) { msg('Your health is already full'); return; }
  if (st.med <= 0) { sfx.no(); msg('No medicine! Buy some from the TRADER'); return; }
  st.med--; healT = 1.2; healPerSec = maxHP() * MED_HEAL / 1.2; sfx.drink(); msg('Healing...'); changed();
  try { quests.event('heal', {}); } catch (e) {}
  sparkle(head.x, head.y - 0.4, head.z, '#7dff9a', 10);
}
function updateHeal(dt) {
  if (healT <= 0) return;
  const k = Math.min(dt, healT); healT -= dt;
  st.hp = Math.min(maxHP(), st.hp + healPerSec * k); uiDirty = true;
}

// =====================================================================
//  PLAYER
// =====================================================================
const walkable = (x, z) => cur.def.walkable(x - cur.ox, z - cur.oz);
const head = new THREE.Vector3();
function headPos() { camera.getWorldPosition(head); return head; }
let safeX = 0, safeZ = 0;
function movePlayer(dx, dz) {
  const h = headPos(); let x = h.x, z = h.z;
  if (walkable(x + dx, z)) x += dx;
  if (walkable(x, z + dz)) z += dz;
  for (const [cx, cz, r] of cur.cols) {
    const ex = x - cx, ez = z - cz; if (Math.abs(ex) > 5 || Math.abs(ez) > 5) continue;
    const d = Math.hypot(ex, ez), m = r + 0.3;
    if (d < m && d > 1e-4) { const nx = cx + ex / d * m, nz = cz + ez / d * m; if (walkable(nx, nz)) { x = nx; z = nz; } }
  }
  rig.position.x += x - h.x; rig.position.z += z - h.z;
}
function placePlayer(x, z, yaw) {
  rig.rotation.y = yaw; pcYaw = yaw; rig.updateMatrixWorld(true);
  const h = headPos(); rig.position.x += x - h.x; rig.position.z += z - h.z;
  safeX = x; safeZ = z;
}
function turnAroundHead(a) {
  const h = _h0.copy(headPos());
  rig.rotation.y += a; rig.updateMatrixWorld(true);
  const h2 = headPos(); rig.position.x += h.x - h2.x; rig.position.z += h.z - h2.z;
}

// ---------- input: computer ----------
let mode = 'menu', pcYaw = 0, pcPitch = 0;
// FLY MODE: fly anywhere to look at the world (no walls, no damage, every map open, progress not changed)
let flying = new URLSearchParams(location.search).has('fly');
const keys = {};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if ((e.code === 'KeyQ' || e.code === 'KeyH') && mode === 'pc' && !flying && !e.repeat) drinkPotion();
  if (e.code === 'KeyF' && mode === 'pc' && !e.repeat) toggleRide();
  if (e.code === 'KeyV' && mode === 'pc' && !e.repeat) { try { voice()?.setTalking(true); } catch (err) {} talking = true; uiDirty = true; }
  if (flying && mode === 'pc' && /^Digit[1-4]$/.test(e.code)) { const id = MAP_ORDER[+e.code.slice(5) - 1]; if (maps[id] && id !== cur.id) travelTo(id); else if (!maps[id]) msg('That map is not built yet'); }
  if (e.code === 'Space' || e.code === 'ControlLeft') e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'KeyV') { try { voice()?.setTalking(false); } catch (err) {} talking = false; uiDirty = true; } });
let talking = false;
const canvas = renderer.domElement;
document.addEventListener('mousemove', e => {
  if (mode !== 'pc' || document.pointerLockElement !== canvas) return;
  pcYaw -= e.movementX * 0.0022; pcPitch = Math.max(-1.45, Math.min(1.45, pcPitch - e.movementY * 0.0022));
});
let pcHover = null, swingT = -1, swingHitDone = false;
canvas.addEventListener('mousedown', e => {
  if (mode !== 'pc' || document.pointerLockElement !== canvas) return;
  if (e.button === 2) { if (swingT < 0 && stabT < 0 && !flying) { stabT = 0; stabHitDone = false; au.stab(); } return; }   // right-click = stab
  if (e.button !== 0) return;
  if (pcHover) { pcHover.board.click(pcHover.row, pcHover.board); return; }
  if (swingT < 0 && stabT < 0) { swingT = 0; swingHitDone = false; sfx.whoosh(); }
});
canvas.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('pointerlockchange', () => { if (mode === 'pc' && document.pointerLockElement !== canvas) { mode = 'menu'; showMenu(true); } });

// ---------- input: VR controllers ----------
const laserGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
const ctrls = [0, 1].map(i => {
  const c = renderer.xr.getController(i), g = renderer.xr.getControllerGrip(i);
  rig.add(c); rig.add(g);
  const laser = new THREE.Line(laserGeo, new THREE.LineBasicMaterial({ color: '#ffe08a', fog: false }));
  laser.visible = false; c.add(laser);
  const o = { c, g, laser, hand: null, src: null, hit: null, btn: false, prevRel: null };
  c.addEventListener('connected', e => { o.src = e.data; o.hand = e.data.handedness; attachHand(o); });
  c.addEventListener('disconnected', () => { if (swordHolder.parent === o.g) o.g.remove(swordHolder); if (gauntlet.parent === o.g) o.g.remove(gauntlet); o.src = null; o.hand = null; });
  c.addEventListener('selectstart', () => { if (o.hit) o.hit.board.click(o.hit.row, o.hit.board); });
  return o;
});
function attachHand(o) {
  if (o.hand === 'left') { o.g.add(gauntlet); return; }
  if (o.hand === 'right' || !swordHolder.parent || swordHolder.parent === camera) {
    o.g.add(swordHolder); swordHolder.position.set(0, 0, 0); swordHolder.rotation.set(-1.22, 0, 0);
  }
}
function buzz(hand, v, ms) {
  const s = renderer.xr.getSession(); if (!s) return;
  for (const src of s.inputSources) if (src.handedness === hand) { try { src.gamepad?.hapticActuators?.[0]?.pulse(v, ms); } catch (e) {} }
}

// =====================================================================
//  MONSTERS
// =====================================================================
const monsters = [];
function hpBar(w) {
  const grp = new THREE.Group();
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.04, 0.12 * Math.max(1, w / 1.5)), new THREE.MeshBasicMaterial({ color: '#111', fog: false }));
  const fg = new THREE.PlaneGeometry(w, 0.08 * Math.max(1, w / 1.5)); fg.translate(w / 2, 0, 0);
  const fill = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: '#ff3b3b', fog: false }));
  fill.position.set(-w / 2, 0, 0.003); grp.add(bg, fill); grp.visible = false; scene.add(grp);
  return { grp, fill };
}
// only parts big enough to matter cast shadows (eyes, noses, ears... are skipped -> fewer shadow draw calls)
const _sph = new THREE.Sphere(), _wsc = new THREE.Vector3();
function bigCasters(root, minR, maxN = 2) {
  root.updateMatrixWorld(true);
  const list = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = false;
    if (o.userData.noShadow || (o.material && (o.material.transparent || o.material.isMeshBasicMaterial))) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    o.getWorldScale(_wsc); const r = o.geometry.boundingSphere.radius * Math.max(_wsc.x, _wsc.y, _wsc.z) / Math.max(1e-3, root.scale.x);
    if (r >= minR) list.push([r, o]);
  });
  // only the biggest few parts cast a shadow (body/torso) -> 1-2 shadow draw calls per monster instead of ~14
  list.sort((a, b) => b[0] - a[0]); for (let i = 0; i < Math.min(maxN, list.length); i++) list[i][1].castShadow = true;
}
// cheap round blob shadows (used in Fast graphics, where the real shadow map is off)
const BLOB_MAX = 40;
const blobIM = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: BLOB_TEX, transparent: true, depthWrite: false, color: '#000000', opacity: 1 }), BLOB_MAX);
blobIM.frustumCulled = false; blobIM.count = 0; blobIM.renderOrder = -1; blobIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(blobIM);
function syncBlobs() {
  if (!fastGfx()) { blobIM.visible = false; return; }
  let n = 0;
  const put = (x, z, r) => { if (n >= BLOB_MAX) return; _pm.makeScale(r * 2.4, 1, r * 2.4).setPosition(x, 0.045, z); blobIM.setMatrixAt(n++, _pm); };
  for (const m of monsters) if (!m.dead) put(m.x, m.z, m.T.r * Math.min(1, m.spawn + 0.01));
  const F = bossFights[cur.id]; if (F && F.view && F.b) put(F.b.x, F.b.z, (BOSSES[cur.id]?.r || 1.5) * 1.1);
  blobIM.count = n; blobIM.visible = n > 0; if (n) blobIM.instanceMatrix.needsUpdate = true;
}
function spawnMonster(type, opts = {}) {
  const T = TYPES[type]; if (!T) return null;
  let built;
  try { built = T.build(THREE, mat); } catch (e) { console.error('monster build failed', type, e); return null; }
  const area = opts.area || cur.monsterArea;
  const h = headPos();
  let x = opts.x, z = opts.z;
  if (x === undefined) {
    for (let k = 0; k < 30; k++) {
      const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * (area.r - 4);
      x = area.x + Math.cos(a) * r; z = area.z + Math.sin(a) * r;
      if (Math.hypot(x - h.x, z - h.z) > 8) break;
    }
  }
  built.g.position.set(x, 0, z); built.g.scale.setScalar(0.01);
  bigCasters(built.g, 0.13);
  scene.add(built.g);
  const mats = (built.mats || []).filter(m => m && m.emissive);
  const cols = cur.cols.filter(([cx, cz]) => Math.hypot(cx - area.x, cz - area.z) < area.r + 3);
  const m = { type, T, g: built.g, inner: built.inner || built.g, parts: built.parts || {}, mats, area, cols, minion: !!opts.minion,
    hp: T.hp, x, z, kx: 0, kz: 0, cd: 1, wind: 0, windP: 0, strike: 0, hitCd: 0, flash: 0, spawn: 0, move: 0, wx: x, wz: z, t: Math.random() * 10,
    bar: hpBar(T.r > 0.8 ? 1.5 : 0.8), dead: false };
  m.baseEm = m.mats.map(mt => mt.emissive.clone()); m.baseEI = m.mats.map(mt => mt.emissiveIntensity);
  monsters.push(m);
  if (T.rare) { msg(`⚠ ${T.name} appeared!`); sfx.brute(); }
  return m;
}
function removeMonster(m) {
  m.dead = true; scene.remove(m.g); scene.remove(m.bar.grp);
  m.bar.grp.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  m.g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); } });
  for (const mt of m.mats) mt.dispose();
}
let spawnT = 0;
function updateSpawner(dt) {
  spawnT -= dt;
  const alive = monsters.filter(m => !m.dead && !m.minion);
  if (spawnT <= 0 && alive.length < 6 && cur.monsterArea && cur.def.monsters) {
    const w = Object.entries(cur.def.monsters).filter(([t]) => TYPES[t] && !(TYPES[t].rare && alive.some(m => m.type === t)));
    const tot = w.reduce((a, [, v]) => a + v, 0);
    let r = Math.random() * tot, pick = w[0]?.[0];
    for (const [t, v] of w) { if ((r -= v) < 0) { pick = t; break; } }
    if (pick) spawnMonster(pick);
    spawnT = alive.length < 3 ? 1.2 : 3;
  }
}
let lastHurt = -10, T = 0;
function hurtPlayer(dmg, pierce = 0) {
  if (flying) return;
  dmg = Math.max(1, Math.round(dmg * (1 - myDef() * (1 - pierce))));   // armour blocks part of the damage
  st.hp -= dmg; lastHurt = T; flashT = 0.5; flashCol = 'red'; sfx.hurt(); buzz('left', 0.7, 120); buzz('right', 0.7, 120); changed();
  if (st.hp <= 0) playerDefeated();
}
function playerDefeated() {
  if (riding) dismountHorse(true);
  if (pinned) { pinned = null; }
  if (lastPvpHitBy && T - lastPvpHitT < 6 && inPvp()) { pvpDeath(lastPvpHitBy); return; }
  const lost = Math.floor(st.coins * 0.2);
  st.coins -= lost; st.hp = maxHP(); sfx.dead();
  placePlayer(cur.spawn.x, cur.spawn.z, cur.spawn.yaw);
  for (const m of monsters) { m.wind = 0; m.cd = 2; }
  clearAttacks();
  msg(lost ? `You were defeated! Lost ${lost} coins` : 'You were defeated!');
  changed(); save();
}
function addXP(n) {
  if (!n) return;
  st.xp += Math.round(n);
  let up = false;
  while (st.xp >= xpNeed(st.level) && st.level < 99) {
    st.xp -= xpNeed(st.level); st.level++; up = true;
    for (const id of MAP_ORDER) if (MAP_UNLOCK[id] === st.level && maps[id]) setTimeout(() => msg(`🔓 ${maps[id].def.name} unlocked! Use the portal`), 3000);
  }
  if (up) { st.hp = maxHP(); msg(`⭐ LEVEL UP! You are level ${st.level}`); sfx.level(); flashT = 0.6; flashCol = 'gold'; levelBurst(); save(); }
  changed();
}
function hitMonster(m, dmg, dx, dz, kind) {
  if (m.dead || m.spawn < 1 || m.falling !== undefined) return;
  if (kind === 'weak') { au.groan(); hitSparks(m.x, m.T.h * 0.55, m.z, '#ff8a5a'); }
  else if (kind === 'armor') hitSparks(m.x, m.T.h * 0.6, m.z, '#dfe6ee');
  m.hp -= dmg; m.flash = 0.12; m.hitCd = 0.35;
  const d = Math.hypot(dx, dz) || 1; m.kx += dx / d * m.T.knock; m.kz += dz / d * m.T.knock;
  if (!m.T.rare) m.wind = 0;
  sfx.hit(); dmgNumber(m.x, m.T.h + 0.4, m.z, String(dmg), kind === 'weak' ? '#ff5a5a' : dmg >= swordDmg() * 1.3 ? '#ffd23a' : '#ffffff');
  if (m.hp <= 0) killMonster(m);
}
function dropRewards(x, z, coinsRange, drops, many) {
  const [a, b] = coinsRange || [1, 2]; const total = a + Math.floor(Math.random() * (b - a + 1));
  const n = Math.max(1, Math.min(total, many ? 10 : 4));
  for (let i = 0; i < n; i++) dropCoin(x, z, Math.floor(total / n) + (i === 0 ? total % n : 0));
  if (drops) for (let r = 0; r < (drops.rolls || 1); r++) { const id = rollDrop(drops.table || []); if (id !== 'none') dropLoot(x, z, id); }
}
function killMonster(m) {
  sfx.kill();
  burst(m.x, m.T.h * 0.5, m.z, m.T.color || '#888', m.T.rare ? 26 : 14);
  dropRewards(m.x, m.z, m.T.coins, m.minion ? null : m.T.drops, m.T.rare);
  addXP(m.T.xp || 0);
  if (ARMORED[m.type] !== undefined) au.groan();
  try { questsDone(quests.event('kill', { type: m.type, map: cur.id })); } catch (e) {}
  removeMonster(m);
}
const tmpQ = new THREE.Quaternion();
function updateMonsters(dt) {
  const h = headPos(), px = h.x, pz = h.z;
  camera.getWorldQuaternion(tmpQ);
  for (const m of monsters) {
    if (m.dead) continue;
    if (m.falling !== undefined) { updateFalling(m, dt); continue; }
    if (m.pinned) { m.hitCd = 99; continue; }   // stuck on your sword
    const T_ = m.T; m.t += dt;
    if (m.spawn < 1) { m.spawn = Math.min(1, m.spawn + dt * 1.6); m.g.scale.setScalar(0.01 + m.spawn * 0.99); }
    m.cd -= dt; m.hitCd -= dt;
    const A = m.area, playerIn = !flying && Math.hypot(px - A.x, pz - A.z) < A.r + 4;
    const dx = px - m.x, dz = pz - m.z, d = Math.hypot(dx, dz) || 0.001;
    const attackDist = T_.r + 0.35 + T_.reach;
    let mx = 0, mz = 0;
    if (playerIn && m.spawn >= 1) {
      if (d > attackDist * 0.75 && m.wind <= 0) { mx = dx / d; mz = dz / d; }
      m.g.rotation.y = Math.atan2(dx, dz);
      if (d < attackDist && m.cd <= 0 && m.wind <= 0) m.wind = T_.wind;
    } else {
      if (Math.hypot(m.wx - m.x, m.wz - m.z) < 0.6 || Math.random() < 0.003) { const a = Math.random() * Math.PI * 2, r = Math.random() * (A.r - 3); m.wx = A.x + Math.cos(a) * r; m.wz = A.z + Math.sin(a) * r; }
      const wx = m.wx - m.x, wz = m.wz - m.z, wd = Math.hypot(wx, wz) || 1; mx = wx / wd * 0.4; mz = wz / wd * 0.4;
      m.g.rotation.y = Math.atan2(wx, wz);
    }
    if (m.wind > 0) {
      m.wind -= dt; m.windP = 1 - Math.max(0, m.wind) / T_.wind;
      if (m.wind <= 0) { m.strike = 0.25; m.cd = T_.cd; m.windP = 0; if (d < attackDist + 0.45 && playerIn) hurtPlayer(T_.dmg); }
    }
    const sp = T_.speed * (T_.hop ? (0.55 + 0.45 * Math.abs(Math.sin(m.t * 4))) : 1);
    m.x += (mx * sp + m.kx) * dt; m.z += (mz * sp + m.kz) * dt;
    const kd = Math.exp(-7 * dt); m.kx *= kd; m.kz *= kd;
    m.move += ((mx || mz ? 1 : 0) - m.move) * Math.min(1, dt * 8);
    if (d < T_.r + 0.35) { m.x = px - dx / d * (T_.r + 0.35); m.z = pz - dz / d * (T_.r + 0.35); }
    for (const o of monsters) {
      if (o === m || o.dead) continue;
      const ox = m.x - o.x, oz = m.z - o.z, od = Math.hypot(ox, oz), min = T_.r + o.T.r;
      if (od < min && od > 0.001) { const push = (min - od) * 0.5; m.x += ox / od * push; m.z += oz / od * push; }
    }
    for (const [cx, cz, r] of m.cols) {
      const ox = m.x - cx, oz = m.z - cz, od = Math.hypot(ox, oz), min = r + T_.r;
      if (od < min && od > 0.001) { m.x = cx + ox / od * min; m.z = cz + oz / od * min; }
    }
    const lim = A.r - 1.5, ad = Math.hypot(m.x - A.x, m.z - A.z);
    if (ad > lim) { m.x = A.x + (m.x - A.x) / ad * lim; m.z = A.z + (m.z - A.z) / ad * lim; }
    m.g.position.set(m.x, 0, m.z);
    try { T_.anim && T_.anim(m, dt); } catch (e) {}
    if (m.strike > 0) m.strike -= dt;
    if (m.flash > 0) { m.flash -= dt; m.mats.forEach(mt => { mt.emissive.setRGB(1, 1, 1); mt.emissiveIntensity = 0.8; }); }
    else m.mats.forEach((mt, i) => { mt.emissive.copy(m.baseEm[i]); mt.emissiveIntensity = m.baseEI[i]; });
    const hb = m.bar; hb.grp.visible = m.hp < T_.hp;
    if (hb.grp.visible) { hb.grp.position.set(m.x, T_.h + 0.25, m.z); hb.grp.quaternion.copy(tmpQ); hb.fill.scale.x = Math.max(0.001, m.hp / T_.hp); }
  }
  for (let i = monsters.length - 1; i >= 0; i--) if (monsters[i].dead) monsters.splice(i, 1);
}

// ---------- coins & loot on the ground, particles, damage numbers ----------
// coins: ONE instanced mesh for every coin on the ground (1 draw call for 100 coins)
const coinGeo = (() => {
  const pts = [[0, -0.022], [0.15, -0.022], [0.165, -0.01], [0.165, 0.01], [0.15, 0.022], [0.13, 0.022], [0.12, 0.014], [0, 0.014]].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 20); g.rotateX(Math.PI / 2); return g;
})();
const coinMat = new THREE.MeshStandardMaterial({ color: '#ffc928', metalness: 0.9, roughness: 0.28, envMap: envTex, envMapIntensity: 1.3, emissive: '#8a5a00', emissiveIntensity: 0.35 });
const COIN_MAX = 200;
const coinIM = new THREE.InstancedMesh(coinGeo, coinMat, COIN_MAX);
coinIM.count = 0; coinIM.castShadow = true; coinIM.frustumCulled = false; coinIM.visible = false; coinIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(coinIM);
const drops = [];
function dropCoin(x, z, value) { if (drops.length > COIN_MAX + 40) return; const o = new THREE.Object3D(); throwDrop(o, x, z, { kind: 'coin', value }); }
function syncCoins() {
  let n = 0;
  for (const c of drops) { if (c.kind !== 'coin' || n >= COIN_MAX) continue; c.mesh.updateMatrix(); coinIM.setMatrixAt(n++, c.mesh.matrix); }
  coinIM.count = n; coinIM.visible = n > 0; if (n) coinIM.instanceMatrix.needsUpdate = true;
}
function throwDrop(mesh, x, z, info) {
  const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 2;
  mesh.position.set(x, 0.8, z); if (info.kind !== 'coin') scene.add(mesh);
  drops.push({ mesh, ...info, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: 4 + Math.random() * 2, age: 0 });
}
const lootModels = {};
function lootModel(id) {
  if (!lootModels[id]) {
    const it = ITEM[id];
    if (it && typeof it.build === 'function') {
      try { const o = it.build(THREE, mat); if (o) { lootModels[id] = { obj: o }; return lootModels[id]; } } catch (e) {}
    }
    const col = id === 'pot' ? '#ff5d73' : id === 'bigpot' ? '#c13cff' : it ? it.color : '#ffffff';
    const metal = ['dagger', 'ring', 'crown'].includes(id);
    const m = new THREE.MeshStandardMaterial({ color: col, roughness: metal ? 0.25 : 0.3, metalness: metal ? 0.85 : 0.1, envMap: envTex, envMapIntensity: 0.9, emissive: col, emissiveIntensity: it ? 0.15 + (it.rare || 0) * 0.25 : 0.4 });
    const parts = [];
    const P = (geo, x = 0, y = 0, z = 0, rx = 0, rz = 0) => { geo.rotateX(rx); geo.rotateZ(rz); geo.translate(x, y, z); parts.push(geo); };
    if (id === 'goo') P(new THREE.SphereGeometry(0.16, 16, 12));
    else if (id === 'bone') { P(new THREE.CylinderGeometry(0.04, 0.04, 0.4, 10), 0, 0, 0, 0, Math.PI / 2); P(new THREE.SphereGeometry(0.07, 10, 8), 0.2); P(new THREE.SphereGeometry(0.07, 10, 8), -0.2); }
    else if (id === 'ear') P(new THREE.ConeGeometry(0.1, 0.32, 8), 0, 0, 0, 0, 0.5);
    else if (id === 'dagger') { P(new THREE.BoxGeometry(0.06, 0.34, 0.015), 0, 0.08); P(new THREE.BoxGeometry(0.16, 0.03, 0.04), 0, -0.1); P(new THREE.CylinderGeometry(0.02, 0.02, 0.12, 8), 0, -0.17); }
    else if (id === 'ring') P(new THREE.TorusGeometry(0.12, 0.035, 12, 24));
    else if (id === 'horn') P(new THREE.ConeGeometry(0.08, 0.38, 10), 0, 0, 0, 0, 0.4);
    else if (id === 'crown') { P(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 16, 1, true)); for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; P(new THREE.ConeGeometry(0.04, 0.1, 6), Math.cos(a) * 0.15, 0.1, Math.sin(a) * 0.15); } m.side = THREE.DoubleSide; }
    else if (id === 'pelt') { P(new THREE.BoxGeometry(0.44, 0.05, 0.32)); P(new THREE.BoxGeometry(0.36, 0.05, 0.26), 0, 0.05, 0, 0, 0.05); m.emissiveIntensity = 0.12; m.roughness = 0.95; m.metalness = 0; }
    else if (id === 'pot' || id === 'bigpot') { P(new THREE.SphereGeometry(id === 'bigpot' ? 0.15 : 0.11, 14, 10)); P(new THREE.CylinderGeometry(0.035, 0.035, 0.1, 10), 0, id === 'bigpot' ? 0.18 : 0.14); }
    else P(new THREE.OctahedronGeometry(0.17, 0));   // generic gem for other maps' loot
    const geo = mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g), false);
    lootModels[id] = { geo, mat: m };
  }
  return lootModels[id];
}
function dropLoot(x, z, id) {
  if (id && id.startsWith('pelt:')) {
    const P = PELT[id.slice(5)]; if (!P) return;
    const L = lootModel('pelt'); const mesh = new THREE.Mesh(L.geo, L.mat.clone()); mesh.material.color.set(P.color || '#b08860'); mesh.material.emissive.set(P.color || '#b08860'); mesh.castShadow = true;
    throwDrop(mesh, x, z, { kind: id }); return;
  }
  if (id !== 'pot' && id !== 'bigpot' && !ITEM[id]) return;
  const L = lootModel(id);
  const mesh = L.obj ? L.obj.clone() : new THREE.Mesh(L.geo, L.mat); mesh.castShadow = true;
  throwDrop(mesh, x, z, { kind: id });
}
// how much bag space a drop needs (coins weigh nothing)
function dropWeight(kind) {
  if (kind === 'coin') return 0;
  if (kind === 'pot' || kind === 'bigpot') return 0.5;
  if (kind.startsWith('pelt:')) return PELT[kind.slice(5)]?.weight || 1;
  if (kind.startsWith('mat:')) return MAT[kind.slice(4)]?.weight || 1;
  return ITEM[kind] ? lootWeight(ITEM[kind]) : 1;
}
function canTake(c) {
  if (c.kind === 'pot' || c.kind === 'bigpot') return st.med < MAX_MED && bagFits(0.5);
  return bagFits(dropWeight(c.kind));
}
let fullMsgT = 0;
function pickUp(c) {
  if (c.kind === 'coin') { st.coins += c.value; sfx.coin(); try { quests.event('coins', { n: c.value }); } catch (e) {} }
  else if (c.kind === 'pot' || c.kind === 'bigpot') { st.med = Math.min(MAX_MED, st.med + (c.kind === 'bigpot' ? 2 : 1)); sfx.drink(); msg('Got medicine!'); }
  else if (c.kind.startsWith('pelt:')) { const id = c.kind.slice(5); st.pelts[id] = (st.pelts[id] || 0) + 1; sfx.coin(); msg(`Got a ${PELT[id]?.name || 'pelt'}!`); try { quests.event('pelt', { id }); } catch (e) {} }
  else if (c.kind.startsWith('mat:')) { const id = c.kind.slice(4); st.mats[id] = (st.mats[id] || 0) + 1; sfx.coin(); }
  else { const it = ITEM[c.kind]; if (!it) return; st.items[it.id] = (st.items[it.id] || 0) + 1; sfx.coin(); if ((it.rare || 0) >= 2) sfx.buy(); msg(`Got ${it.name}! (sells for ${it.value})`); }
  changed();
}
function updateDrops(dt) {
  const h = headPos(); fullMsgT -= dt;
  for (let i = drops.length - 1; i >= 0; i--) {
    const c = drops[i], p = c.mesh.position; c.age += dt;
    if (p.y > 0.25 || c.vy > 0) { c.vy -= 14 * dt; p.x += c.vx * dt; p.z += c.vz * dt; p.y += c.vy * dt; if (p.y < 0.25) { p.y = 0.25; c.vy = 0; c.vx = c.vz = 0; } }
    else p.y = 0.25 + Math.sin(c.age * 4) * 0.05;
    c.mesh.rotation.y += dt * (c.kind === 'coin' ? 4 : 2);
    const full = !canTake(c);
    if (full && c.age > 0.5 && fullMsgT <= 0 && Math.hypot(h.x - p.x, h.z - p.z) < 1.5) { fullMsgT = 4; msg(c.kind === 'pot' || c.kind === 'bigpot' ? 'You can\'t carry more medicine' : '🎒 Your bag is full! Sell or trade at the TRADER'); }
    const dx = h.x - p.x, dz = h.z - p.z, d = Math.hypot(dx, dz);
    if (c.age > 0.5 && d < 3.5 && !full) { const k = Math.min(1, dt * 7 / Math.max(d, 0.3)); p.x += dx * k; p.z += dz * k; }
    if ((c.age > 0.5 && d < 0.9 && !full) || c.age > 90) {
      if (c.age <= 90) { pickUp(c); sparkle(p.x, p.y, p.z, c.kind === 'coin' ? '#ffd23a' : (ITEM[c.kind]?.color || '#ff8aa0'), c.kind === 'coin' ? 3 : 8); }
      scene.remove(c.mesh); drops.splice(i, 1);
    }
  }
}
// ---------- particles: three instanced meshes shared by every effect (chunks, glows, rings) ----------
const PMAX = 320;
const _pm = new THREE.Matrix4(), _pq = new THREE.Quaternion(), _pp = new THREE.Vector3(), _ps = new THREE.Vector3(), _pc = new THREE.Color(), _flatQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
function makePool(geo, material) {
  const im = new THREE.InstancedMesh(geo, material, PMAX);
  im.count = 0; im.frustumCulled = false; im.visible = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < PMAX; i++) im.setColorAt(i, _pc.set(1, 1, 1));
  scene.add(im); return { im, list: [] };
}
const chunkGeo = new THREE.OctahedronGeometry(0.09, 0); chunkGeo.scale(1, 0.8, 1);
const P_CHUNK = makePool(chunkGeo, new THREE.MeshLambertMaterial({ flatShading: true }));
const glowMatP = new THREE.MeshBasicMaterial({ map: GLOW_TEX, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const P_GLOW = makePool(new THREE.PlaneGeometry(1, 1), glowMatP);
const P_RING = makePool(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: RING_TEX, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }));
const pCount = n => Math.max(1, Math.round(fastGfx() ? n * 0.5 : n));
function addP(pool, o) { if (pool.list.length >= PMAX) return; o.col = new THREE.Color(o.color); o.max = o.life; o.rx = Math.random() * 6; o.ry = Math.random() * 6; pool.list.push(o); }
// death poof / explosion: chunks + sparkles + a ring on the ground
function burst(x, y, z, color, n, speed = 1) {
  const nn = pCount(n);
  for (let i = 0; i < nn; i++) addP(P_CHUNK, { x, y, z, vx: (Math.random() - 0.5) * 6 * speed, vy: (2 + Math.random() * 4) * speed, vz: (Math.random() - 0.5) * 6 * speed, life: 0.7 + Math.random() * 0.4, size: 0.8 + Math.random() * 0.8, color, grav: 12, spin: 8 });
  for (let i = 0; i < Math.ceil(nn * 0.6); i++) addP(P_GLOW, { x, y, z, vx: (Math.random() - 0.5) * 4 * speed, vy: (1 + Math.random() * 3) * speed, vz: (Math.random() - 0.5) * 4 * speed, life: 0.5 + Math.random() * 0.4, size: 0.25 + Math.random() * 0.3, color, grav: 2 });
  for (let i = 0; i < Math.ceil(nn * 0.35); i++) addP(P_GLOW, { x: x + (Math.random() - 0.5) * 0.6, y: y * 0.6, z: z + (Math.random() - 0.5) * 0.6, vx: (Math.random() - 0.5) * 1.2, vy: 0.8 + Math.random(), vz: (Math.random() - 0.5) * 1.2, life: 0.8, size: 0.35 + Math.random() * 0.3 * speed, grow: 1.4, color: '#4a4a4a', grav: 0 });
  if (y < 3) addP(P_RING, { x, y: 0.07, z, vx: 0, vy: 0, vz: 0, life: 0.55, size: 0.6, grow: 3.5 * speed + n * 0.06, color, grav: 0, flat: true });
}
// little bright sparks where the sword hits
function hitSparks(x, y, z, color) {
  for (let i = 0; i < pCount(9); i++) addP(P_GLOW, { x, y, z, vx: (Math.random() - 0.5) * 7, vy: Math.random() * 5, vz: (Math.random() - 0.5) * 7, life: 0.25 + Math.random() * 0.2, size: 0.12 + Math.random() * 0.12, color, grav: 9 });
  addP(P_GLOW, { x, y, z, vx: 0, vy: 0, vz: 0, life: 0.14, size: 0.9, grow: 0.5, color: '#fff3c4', grav: 0 });
}
const sparkHit = (x, y, z, c) => hitSparks(x, y, z, c);
const poof = (x, y, z, c, n) => burst(x, y, z, c, n);
const dust = (x, z, s = 1) => addP(P_RING, { x, y: 0.07, z, vx: 0, vy: 0, vz: 0, life: 0.6, size: 0.5, grow: 3 * s, color: '#c8b49a', grav: 0, flat: true });
function sparkle(x, y, z, color, n) { for (let i = 0; i < pCount(n); i++) addP(P_GLOW, { x, y, z, vx: (Math.random() - 0.5) * 1.5, vy: 0.5 + Math.random() * 1.2, vz: (Math.random() - 0.5) * 1.5, life: 0.3 + Math.random() * 0.25, size: 0.05 + Math.random() * 0.05, color, grav: 1 }); }
// golden level-up burst around the player
function levelBurst() {
  const h = headPos();
  addP(P_RING, { x: h.x, y: 0.08, z: h.z, vx: 0, vy: 0, vz: 0, life: 1.0, size: 0.8, grow: 9, color: '#ffd23a', grav: 0, flat: true });
  addP(P_RING, { x: h.x, y: 0.1, z: h.z, vx: 0, vy: 0, vz: 0, life: 0.7, size: 0.5, grow: 5, color: '#fff3a8', grav: 0, flat: true });
  for (let i = 0; i < pCount(36); i++) { const a = Math.random() * Math.PI * 2, r = 1.3 + Math.random() * 0.9; addP(P_GLOW, { x: h.x + Math.cos(a) * r, y: 0.1 + Math.random() * 0.4, z: h.z + Math.sin(a) * r, vx: Math.cos(a) * 0.9, vy: 0.8 + Math.random() * 1.6, vz: Math.sin(a) * 0.9, life: 0.9 + Math.random() * 0.5, size: 0.1 + Math.random() * 0.1, color: i % 3 ? '#ffd23a' : '#ffffff', grav: -0.3 }); }
}
function updatePool(pool, dt, camQ) {
  const L = pool.list, im = pool.im; let n = 0;
  for (let i = L.length - 1; i >= 0; i--) {
    const p = L[i]; p.life -= dt;
    if (p.life <= 0) { L[i] = L[L.length - 1]; L.pop(); continue; }
  }
  for (const p of L) {
    p.vy -= p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (pool === P_CHUNK && p.y < 0.06) { p.y = 0.06; p.vy *= -0.3; p.vx *= 0.7; p.vz *= 0.7; }
    const k = p.life / p.max, sz = p.size * (p.grow ? 1 + p.grow * (1 - k) : 1);
    _pp.set(p.x, p.y, p.z);
    if (pool === P_CHUNK) { _pq.setFromEuler(_eul.set(p.rx + (1 - k) * p.spin, p.ry + (1 - k) * p.spin, 0)); _ps.setScalar(sz * Math.min(1, k * 1.6)); _pc.copy(p.col); }
    else { _pq.copy(p.flat ? _flatQ : camQ); _ps.set(sz, sz, sz); _pc.copy(p.col).multiplyScalar(Math.min(1, k * 2)); }
    _pm.compose(_pp, _pq, _ps); im.setMatrixAt(n, _pm); im.setColorAt(n, _pc); n++;
  }
  im.count = n; im.visible = n > 0;
  if (n) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
}
const _eul = new THREE.Euler();
// damage numbers: textures are cached per text+colour, sprites are re-used
const fx = [];
const numTex = new Map(), spritePool = [];
function numberTex(text, color) {
  const k = text + color; let t = numTex.get(k);
  if (t) { numTex.delete(k); numTex.set(k, t); return t; }
  const c = document.createElement('canvas'); c.width = 128; c.height = 64;
  const g = c.getContext('2d'); g.font = 'bold 50px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round'; g.lineWidth = 9; g.strokeStyle = '#1a0f08'; g.strokeText(text, 64, 34); g.fillStyle = color; g.fillText(text, 64, 34);
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; numTex.set(k, t);
  if (numTex.size > 60) { const [ok, ot] = numTex.entries().next().value; if (!fx.some(f => f.o.material.map === ot)) { numTex.delete(ok); ot.dispose(); } }
  return t;
}
function dmgNumber(x, y, z, text, color) {
  const sp = spritePool.pop() || new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, fog: false, transparent: true }));
  sp.material.map = numberTex(text, color); sp.material.opacity = 1; sp.material.needsUpdate = true;
  sp.scale.set(0.6, 0.3, 1); sp.position.set(x + (Math.random() - 0.5) * 0.4, y, z); sp.renderOrder = 900; scene.add(sp);
  fx.push({ o: sp, kind: 'num', vy: 1.3, life: 0.9, max: 0.9 });
  hitSparks(x, y - 0.4, z, color === '#ffffff' ? '#ffe7a0' : color);
}
function updateFX(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.life -= dt;
    f.o.position.y += f.vy * dt; f.o.material.opacity = Math.min(1, f.life / f.max * 2);
    const s = 1 + Math.max(0, f.life - f.max + 0.15) * 4; f.o.scale.set(0.6 * s, 0.3 * s, 1);   // little pop
    if (f.life <= 0) { scene.remove(f.o); spritePool.push(f.o); fx.splice(i, 1); }
  }
  camera.getWorldQuaternion(_pq2);
  updatePool(P_CHUNK, dt, _pq2); updatePool(P_GLOW, dt, _pq2); updatePool(P_RING, dt, _pq2);
}
const _pq2 = new THREE.Quaternion();

// =====================================================================
//  MULTIPLAYER + BOSS FIGHTS
// =====================================================================
const net = createNet({ prefix: 'ss27-bigmoneyyt', maxPlayers: 20 });
const avatars = createAvatars(THREE, scene, SWORDS.map(s => s.blade), { envMap: envTex, gear: GEAR });
const bossFights = {};   // mapId -> { active, b, view, bar, cdUntil, myDmg, emptyT, sendT, hitCd }
const F_ = id => bossFights[id] || (bossFights[id] = { active: false, b: null, view: null, bar: null, cdUntil: 0, myDmg: 0, emptyT: 0, sendT: 0, hitCd: 0, flash: 0 });
const snap = b => ({ x: +b.x.toFixed(2), z: +b.z.toFixed(2), rotY: +b.rotY.toFixed(3), state: b.state, stateT: +b.stateT.toFixed(2), hp: Math.round(b.hp), maxHp: Math.round(b.maxHp), t: +b.t.toFixed(2) });
function netSend(type, data) { try { net.send(type, data); } catch (e) {} }
function playersInArena(mapId) {
  const e = maps[mapId], A = e && e.bossArena, list = []; if (!A) return list;
  if (cur.id === mapId) { const h = headPos(); if (Math.hypot(h.x - A.x, h.z - A.z) < A.r + 1) list.push({ id: net.id || 'me', x: h.x, z: h.z }); }
  try {
    for (const [id, o] of net.others) { const s = o && o.state; if (s && s.map === mapId && s.h && Math.hypot(s.h[0] - A.x, s.h[2] - A.z) < A.r + 1) list.push({ id, x: s.h[0], z: s.h[2] }); }
  } catch (e) {}
  return list;
}
function ensureBossView(mapId) {
  const F = F_(mapId), def = BOSSES[mapId];
  if (F.view || !F.active || cur.id !== mapId || !def) return;
  try {
    F.view = def.build(THREE, mat);
    scene.add(F.view.g);
    F.vmats = (F.view.mats || []).filter(m => m && m.emissive); F.baseEm = F.vmats.map(m => m.emissive.clone()); F.baseEI = F.vmats.map(m => m.emissiveIntensity);
    F.bar = hpBar(3);
  } catch (e) { console.error('boss build failed', e); F.view = null; }
}
function removeBossView(mapId) {
  const F = F_(mapId); if (!F.view) return;
  scene.remove(F.view.g); F.view.g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); if (o.skeleton) o.skeleton.dispose(); } }); (F.view.mats || []).forEach(m => m && m.dispose && m.dispose());
  if (F.bar) scene.remove(F.bar.grp);
  F.view = null; F.bar = null;
}
// host: start a boss
function hostStartBoss(mapId) {
  const F = F_(mapId), def = BOSSES[mapId], e = maps[mapId];
  if (!def || !e || !e.bossArena || F.active || F.cdUntil > Date.now()) return;
  const n = Math.max(1, playersInArena(mapId).length);
  const A = e.bossArena, maxHp = Math.round(def.hp * (1 + 0.7 * (n - 1)));
  const b = { x: A.x, z: A.z, rotY: 0, state: 'idle', stateT: 0, hp: maxHp, maxHp, t: 0, mem: {} };
  try { def.init && def.init(b); } catch (err) { console.error(err); }
  b.hp = maxHp; b.maxHp = maxHp;
  F.b = b; F.emptyT = 0;
  netSend('bossSpawn', { map: mapId, s: snap(b) });
  onBossSpawn({ map: mapId, s: snap(b) }, true);
}
function onBossSpawn({ map, s }, local) {
  const F = F_(map), was = F.active;
  F.active = true;
  if (!net.isHost || !F.b) F.b = { ...s, mem: {} };
  F.target = s;
  if (!was) { F.myDmg = 0; if (cur.id === map) { msg(`⚔ ${BOSSES[map]?.name || 'The boss'} appeared! Go to the boss arena!`); sfx.brute(); } }
  ensureBossView(map); uiDirty = true;
}
function onBossState({ map, s }) {
  const F = F_(map); if (net.isHost && F.b) return;
  if (!F.active) { F.active = true; F.b = { ...s, mem: {} }; ensureBossView(map); }
  const b = F.b; F.target = s;
  if (b.state !== s.state) b.stateT = s.stateT; else if (Math.abs(b.stateT - s.stateT) > 0.5) b.stateT = s.stateT;
  b.state = s.state; b.maxHp = s.maxHp; b.hp = Math.min(b.hp, s.hp);
}
function onBossDead({ map, x, z }) {
  const F = F_(map); if (!F.active) return;
  F.active = false; F.cdUntil = Date.now() + 15000;
  const def = BOSSES[map];
  if (cur.id === map) {
    const h = headPos(), A = maps[map].bossArena;
    const eligible = F.myDmg > 0 || Math.hypot(h.x - A.x, h.z - A.z) < A.r + 2;
    burst(x, 2, z, '#ffd27a', 40, 1.6); sfx.boom();
    if (eligible && def) {
      dropRewards(x, z, def.coins, def.drops, true);
      addXP(def.xp || 0);
      try { questsDone(quests.event('boss', { map })); } catch (e) {}
      setTimeout(() => msg(`🏆 ${def.name} defeated! +${def.xp} XP`), 50);
    } else msg(`${def?.name || 'The boss'} was defeated by other knights!`);
    clearAttacks(); for (const m of monsters) if (m.minion) removeMonster(m);
  }
  removeBossView(map); F.myDmg = 0; uiDirty = true;
}
function onBossEnd({ map }) {
  const F = F_(map); if (!F.active) return;
  F.active = false; removeBossView(map);
  if (cur.id === map) { msg(`${BOSSES[map]?.name || 'The boss'} left the arena`); clearAttacks(); }
  uiDirty = true;
}
// attacks (telegraphs on the ground)
const attacks = [];
const telMat = new THREE.MeshBasicMaterial({ color: '#ff2a2a', transparent: true, opacity: 0.35, depthWrite: false, fog: false, side: THREE.DoubleSide });
const telEdgeMat = new THREE.MeshBasicMaterial({ color: '#ff5a2a', transparent: true, opacity: 0.85, depthWrite: false, fog: false, side: THREE.DoubleSide });
function showAttack({ map, e }) {
  if (cur.id !== map || !e) return;
  const g = new THREE.Group(); g.position.set(e.x, 0.06, e.z); g.rotation.x = -Math.PI / 2;
  const ring = e.kind === 'ring';
  const seg = e.r > 6 ? 48 : 32;
  const edge = new THREE.Mesh(new THREE.RingGeometry(Math.max(0, e.r - 0.15), e.r, seg), telEdgeMat); g.add(edge);
  if (ring && e.r2) { const inner = new THREE.Mesh(new THREE.RingGeometry(Math.max(0, e.r2 - 0.12), e.r2, 48), telEdgeMat); g.add(inner); }
  const fill = new THREE.Mesh(ring ? new THREE.RingGeometry(e.r2 || 0, e.r, 48) : new THREE.CircleGeometry(e.r, 48), telMat.clone()); g.add(fill);
  scene.add(g);
  attacks.push({ e, g, fill, t: 0 });
}
function disposeAttack(a) { scene.remove(a.g); a.fill.material.dispose(); a.g.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); }
function clearAttacks() { for (const a of attacks) disposeAttack(a); attacks.length = 0; }
function updateAttacks(dt) {
  const h = headPos();
  for (let i = attacks.length - 1; i >= 0; i--) {
    const a = attacks[i]; a.t += dt;
    const p = Math.min(1, a.t / Math.max(0.1, a.e.delay || 1));
    a.fill.material.opacity = 0.15 + 0.45 * p;
    if (a.e.kind !== 'ring') a.fill.scale.setScalar(Math.max(0.01, p));
    if (a.t >= (a.e.delay || 1)) {
      const d = Math.hypot(h.x - a.e.x, h.z - a.e.z);
      const inside = a.e.kind === 'ring' ? d < a.e.r && d >= (a.e.r2 || 0) : d < a.e.r;
      if (inside) hurtPlayer(a.e.dmg || 10);
      burst(a.e.x, 0.3, a.e.z, '#ff7a3a', a.e.r > 4 ? 18 : 8, 0.8); if (a.e.r > 3) sfx.boom();
      disposeAttack(a); attacks.splice(i, 1);
    }
  }
}
// host ctx for boss AI
function makeCtx(mapId) {
  const e = maps[mapId];
  return {
    players: playersInArena(mapId), arena: e.bossArena, rand: Math.random,
    setState(b, name) { b.state = name; b.stateT = 0; },
    attack(evt) { const m = { map: mapId, e: { ...evt } }; netSend('bossAtk', m); showAttack(m); },
    spawnMinion(type, x, z) { const m = { map: mapId, type, x, z }; netSend('bossMinion', m); onMinion(m); },
  };
}
function onMinion({ map, type, x, z }) {
  if (cur.id !== map || !TYPES[type] || monsters.filter(m => m.minion).length >= 6) return;
  spawnMonster(type, { x, z, area: cur.bossArena, minion: true });
}
function updateBosses(dt) {
  for (const id of MAP_ORDER) {
    const F = bossFights[id]; if (!F || !F.active || !F.b) continue;
    const def = BOSSES[id], e = maps[id], b = F.b, A = e.bossArena;
    if (net.isHost) {
      const ctx = makeCtx(id);
      if (!ctx.players.length) { F.emptyT += dt; if (F.emptyT > 30) { netSend('bossEnd', { map: id }); onBossEnd({ map: id }); continue; } }
      else F.emptyT = 0;
      b.t += dt; b.stateT += dt;
      if (ctx.players.length) { try { def.think(b, dt, ctx); } catch (err) { console.error('boss think', err); } }
      const lim = A.r - 2, d = Math.hypot(b.x - A.x, b.z - A.z);
      if (d > lim) { b.x = A.x + (b.x - A.x) / d * lim; b.z = A.z + (b.z - A.z) / d * lim; }
      F.sendT -= dt; if (F.sendT <= 0) { F.sendT = 0.1; netSend('bossState', { map: id, s: snap(b) }); }
    } else if (F.target) {
      const k = Math.min(1, dt * 10), s = F.target;
      b.x += (s.x - b.x) * k; b.z += (s.z - b.z) * k;
      let dr = s.rotY - b.rotY; dr = Math.atan2(Math.sin(dr), Math.cos(dr)); b.rotY += dr * k;
      b.t += dt; b.stateT += dt;
    }
    if (F.view && cur.id === id) {
      F.view.g.position.set(b.x, 0, b.z); F.view.g.rotation.y = b.rotY;
      try { def.anim && def.anim(b, F.view, dt); } catch (err) {}
      F.hitCd -= dt;
      if (F.flash > 0) { F.flash -= dt; F.vmats.forEach(m => { m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = 0.6; }); }
      else F.vmats.forEach((m, i) => { m.emissive.copy(F.baseEm[i]); m.emissiveIntensity = F.baseEI[i]; });
      if (F.bar) { F.bar.grp.visible = true; F.bar.grp.position.set(b.x, (def.h || 4) + 0.8, b.z); F.bar.grp.quaternion.copy(tmpQ); F.bar.fill.scale.x = Math.max(0.001, b.hp / b.maxHp); F.bar.fill.material.color.setHex(0xb02cff); }
    }
    if (Math.random() < dt * 4) uiDirty = true;
  }
}
function hitBoss(mapId, dmg) {
  const F = F_(mapId), def = BOSSES[mapId]; if (!F.active || !F.b || F.hitCd > 0) return false;
  F.hitCd = 0.3; F.flash = 0.1; F.myDmg += dmg;
  sfx.hit(); dmgNumber(F.b.x, (def.h || 4) * 0.7, F.b.z, String(dmg), '#ffd23a');
  if (!net.isHost) F.b.hp = Math.max(1, F.b.hp - dmg);
  try { net.sendHost('bossHit', { map: mapId, dmg }); } catch (e) {}
  uiDirty = true; return true;
}
function hostBossHit({ map, dmg }) {
  if (!net.isHost) return;
  const F = F_(map); if (!F.active || !F.b) return;
  F.b.hp -= Math.max(0, Math.min(500, +dmg || 0));
  if (F.b.hp <= 0) { const m = { map, x: F.b.x, z: F.b.z }; netSend('bossDead', m); onBossDead(m); F.cdUntil = Date.now() + 15000; }
}
// wire up network messages
try {
  net.on('bossStart', d => { if (net.isHost && d && maps[d.map]) hostStartBoss(d.map); });
  net.on('bossHit', d => hostBossHit(d || {}));
  net.on('bossSpawn', d => d && onBossSpawn(d));
  net.on('bossState', d => d && onBossState(d));
  net.on('bossAtk', d => d && showAttack(d));
  net.on('bossMinion', d => d && onMinion(d));
  net.on('bossDead', d => d && onBossDead(d));
  net.on('bossEnd', d => d && onBossEnd(d));
  net.on('join', () => { if (net.isHost) for (const id of MAP_ORDER) { const F = bossFights[id]; if (F && F.active && F.b) netSend('bossSpawn', { map: id, s: snap(F.b) }); } uiDirty = true; });
  net.on('leave', () => { uiDirty = true; });
  net.on('status', () => { uiDirty = true; });
  net.on('host', isHost => {
    if (isHost) for (const id of MAP_ORDER) { const F = bossFights[id]; if (F && F.active && F.b) { const keep = { ...F.b }; F.b.mem = {}; try { BOSSES[id].init && BOSSES[id].init(F.b); } catch (e) {} Object.assign(F.b, { x: keep.x, z: keep.z, hp: keep.hp, maxHp: keep.maxHp }); } }
    uiDirty = true;
  });
} catch (e) { console.error(e); }
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _fixQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -1.22).invert();
const r2 = v => Math.round(v * 100) / 100;
function sendMyState() {
  camera.getWorldPosition(_p); const h = [r2(_p.x), r2(_p.y), r2(_p.z)];
  camera.getWorldQuaternion(_q); const hq = [r2(_q.x), r2(_q.y), r2(_q.z), r2(_q.w)];
  let l;
  if (gauntlet.parent && renderer.xr.isPresenting) { gauntlet.getWorldPosition(_p); l = [r2(_p.x), r2(_p.y), r2(_p.z)]; }
  else { _p.set(-0.28, -0.42, -0.35); camera.localToWorld(_p); l = [r2(_p.x), r2(_p.y), r2(_p.z)]; }
  swordHolder.getWorldPosition(_p); const r = [r2(_p.x), r2(_p.y), r2(_p.z)];
  swordHolder.getWorldQuaternion(_q); _q.multiply(_fixQ); const rq = [r2(_q.x), r2(_q.y), r2(_q.z), r2(_q.w)];
  try { net.setMyState({ map: cur.id, name: st.name, level: st.level, sword: st.eq, h, hq, l, r, rq, ar: [st.armor.helmet, st.armor.chest, st.armor.legs], pvp: inPvp() ? 1 : 0, ride: riding ? 1 : 0 }); } catch (e) {}
}

// =====================================================================
//  SWORD FIGHTING
// =====================================================================
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vP = new THREE.Vector3(), prevTip = new THREE.Vector3();
let havePrevTip = false, whooshCd = 0;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);
// ---------- who can be hit: monsters, animals, the boss, other players in the PvP arena ----------
const ARMORED = { goblin: 1, brute: 2, mummy: 1, obsidianKnight: 4 };          // humanoid monsters wear armour
const armorOfTier = t => { const c = k => Math.max(0, Math.min(t, ARMOR[k].length - 1)); return { helmet: c('helmet'), chest: c('chest'), legs: c('legs') }; };
function pvpTargets() {
  const out = []; if (!inPvp()) return out;
  try {
    for (const [id, o] of net.others) {
      const s2 = o && o.state; if (!s2 || s2.map !== cur.id || !s2.h) continue;
      if (Math.hypot(s2.h[0] - PVP.x, s2.h[2] - PVP.z) > PVP.r) continue;
      const q = s2.hq || [0, 0, 0, 1], yaw = Math.atan2(2 * (q[3] * q[1] + q[0] * q[2]), 1 - 2 * (q[1] * q[1] + q[0] * q[0])) + Math.PI;
      out.push({ id, x: s2.h[0], z: s2.h[2], h: s2.h[1] + 0.15, r: 0.35, rotY: yaw, ar: Array.isArray(s2.ar) ? { helmet: s2.ar[0] | 0, chest: s2.ar[1] | 0, legs: s2.ar[2] | 0 } : armorOfTier(0) });
    }
  } catch (e) {}
  return out;
}
const pvpCd = new Map();
function hitPlayerRemote(t, dmg, weak) {
  if ((pvpCd.get(t.id) || 0) > T) return;
  pvpCd.set(t.id, T + 0.45);
  try { net.sendTo ? net.sendTo(t.id, 'pvpHit', { dmg: Math.round(dmg), weak: !!weak }) : net.send('pvpHit', { to: t.id, dmg: Math.round(dmg), weak: !!weak }); } catch (e) {}
  sfx.hit(); au.groan(); dmgNumber(t.x, t.h + 0.3, t.z, String(Math.round(dmg)), weak ? '#ff5a5a' : '#ffffff'); sparkHit(t.x, t.h - 0.4, t.z, weak ? '#ff7a5a' : '#ffe9a0');
}
// stab: blade pushed forward along its own length
let pinned = null;   // { m, t } monster stuck on the sword (weak point, went all the way through)
function tryStab(a, b, thrust) {
  // humanoid monsters with armour
  for (const m of monsters) {
    if (m.dead || m.spawn < 1 || m.falling !== undefined || m.hitCd > 0) continue;
    const tier = ARMORED[m.type]; if (tier === undefined) continue;
    let r; try { r = stabTest(a, b, { x: m.x, z: m.z, rotY: m.g.rotation.y, height: m.T.h }, armorOfTier(tier)); } catch (e) { r = null; }
    if (!r || !r.hit) continue;
    const dmg = Math.round(swordDmg() * (r.dmgMul || 1) * thrust);
    if (r.weak && r.through && !m.T.rare) { pinMonster(m); return true; }
    hitMonster(m, dmg, m.x - head.x, m.z - head.z, r.weak ? 'weak' : 'armor');
    return true;
  }
  // players in the PvP arena
  for (const t of pvpTargets()) {
    let r; try { r = stabTest(a, b, { x: t.x, z: t.z, rotY: t.rotY, height: t.h }, t.ar); } catch (e) { r = null; }
    if (!r || !r.hit) continue;
    hitPlayerRemote(t, swordDmg() * (r.dmgMul || 1) * thrust, r.weak); return true;
  }
  return false;
}
function pinMonster(m) {
  pinned = { m, t: 0 }; m.pinned = true; m.hitCd = 99; m.wind = 0;
  au.stab(); au.groan(); sfx.hit(); buzz('right', 1, 160); sparkHit(m.x, m.T.h * 0.55, m.z, '#ffe9a0');
  dmgNumber(m.x, m.T.h + 0.4, m.z, 'WEAK!', '#ff5a5a');
}
function updatePinned(dt, a, b) {
  if (!pinned) return;
  const m = pinned.m; pinned.t += dt;
  if (m.dead) { pinned = null; return; }
  // still on the blade? (any point of the blade inside the body)
  let inside = false;
  if (a && b) for (let k = 0; k <= 6; k++) { vP.lerpVectors(a, b, k / 6); if (vP.y > 0.1 && vP.y < m.T.h && Math.hypot(vP.x - m.x, vP.z - m.z) < m.T.r + 0.05) { inside = true; break; } }
  if (!inside || pinned.t > 3.5) { au.pullOut(); fallBack(m); pinned = null; }
}
function fallBack(m) { m.pinned = false; m.falling = 0; m.hp = 0; m.bar.grp.visible = false; }
function updateFalling(m, dt) {
  m.falling += dt;
  const p = Math.min(1, m.falling / 0.75);
  m.g.rotation.order = 'YXZ'; m.g.rotation.x = -ease(p) * 1.45;     // tips over backwards, away from you
  m.g.position.y = Math.sin(p * Math.PI) * 0.05;
  if (m.falling > 0.75 && !m.landed) { m.landed = true; au.bodyFall(); dust(m.x, m.z, 1); }
  if (m.falling > 1.3) killMonster(m);
}
function updateSword(dt) {
  whooshCd -= dt;
  if (flying) { swingT = -1; stabT = -1; }
  const inVR = renderer.xr.isPresenting;
  swordHolder.visible = !flying && !(inVR && swordHolder.parent === camera);
  const F = bossFights[cur.id], boss = F && F.active && F.view ? F : null, bdef = BOSSES[cur.id];
  const animals = cur.id && !flying ? wl.targets() : [];
  if (inVR) {
    if (swordHolder.parent === camera) { havePrevTip = false; return; }
    swordObj.localToWorld(vB.set(0, bladeTip, 0));
    swordObj.localToWorld(vA.set(0, bladeBase, 0));
    if (!havePrevTip) { prevTip.copy(vB); havePrevTip = true; return; }
    const speed = vB.distanceTo(prevTip) / Math.max(dt, 1e-3);
    const vx = vB.x - prevTip.x, vy = vB.y - prevTip.y, vz = vB.z - prevTip.z;
    prevTip.copy(vB);
    updatePinned(dt, vA, vB);
    if (pinned) return;
    if (speed > 3.5 && whooshCd <= 0) { sfx.whoosh(); whooshCd = 0.35; }
    if (speed < 1.5) return;
    // a stab = the tip moves mostly along the blade direction
    const ux = vB.x - vA.x, uy = vB.y - vA.y, uz = vB.z - vA.z, ul = Math.hypot(ux, uy, uz) || 1;
    const along = (vx * ux + vy * uy + vz * uz) / ul / Math.max(dt, 1e-3);
    if (along > 1.6 && along > speed * 0.7 && tryStab(vA, vB, Math.min(1.4, along / 2.5))) return;
    const dmg = Math.round(swordDmg() * Math.max(0.7, Math.min(1.6, speed / 3)));
    const touches = (x, z, r, hgt) => { for (let k = 0; k <= 5; k++) { vP.lerpVectors(vA, vB, k / 5); if (vP.y > -0.1 && vP.y < hgt + 0.1 && Math.hypot(vP.x - x, vP.z - z) < r + 0.08) return true; } return false; };
    for (const m of monsters) {
      if (m.dead || m.hitCd > 0 || m.spawn < 1 || m.falling !== undefined) continue;
      if (touches(m.x, m.z, m.T.r, m.T.h)) { hitMonster(m, ARMORED[m.type] !== undefined ? Math.round(dmg * 0.7) : dmg, vx || (m.x - head.x), vz || (m.z - head.z), ARMORED[m.type] !== undefined ? 'armor' : null); buzz('right', 0.9, 70); }
    }
    for (const a of animals) if (!a._cd || a._cd < T) { if (touches(a.x, a.z, a.r, a.h)) { a._cd = T + 0.35; hitAnimal(a, dmg, vx || (a.x - head.x), vz || (a.z - head.z)); buzz('right', 0.8, 60); } }
    for (const t of pvpTargets()) if (touches(t.x, t.z, t.r, t.h)) { hitPlayerRemote(t, dmg * 0.6, false); buzz('right', 0.9, 70); }
    if (boss && boss.hitCd <= 0 && touches(boss.b.x, boss.b.z, bdef.r || 1.5, bdef.h || 4)) { if (hitBoss(cur.id, dmg)) buzz('right', 1, 90); }
    return;
  }
  // ----- computer: click = slash, right-click = stab (aim with the dot: aim at the belly for a weak point!)
  if (stabT >= 0) {
    stabT += dt;
    const p = Math.min(1, stabT / 0.22), back = stabT > 0.55 ? Math.min(1, (stabT - 0.55) / 0.2) : 0;
    swordHolder.position.set(0.12, -0.2, -0.45 - ease(p) * 0.55 + ease(back) * 0.55);
    swordHolder.rotation.set(-1.5, 0, 0.05);
    if (!stabHitDone && p >= 1) {
      stabHitDone = true;
      const h = headPos(); camera.getWorldDirection(lookDir);
      vA.copy(h).addScaledVector(lookDir, 0.3); vB.copy(h).addScaledVector(lookDir, 2.4);
      if (!tryStab(vA, vB, 1)) {
        // stab anything else in front (animals, slimes, the boss) like a normal hit
        const inFront = (x, z, r) => { const dx = x - h.x, dz = z - h.z, d = Math.hypot(dx, dz); return d < r + 2.2 && (dx * lookDir.x + dz * lookDir.z) / (d || 1) > 0.6; };
        for (const m of monsters) if (!m.dead && m.falling === undefined && inFront(m.x, m.z, m.T.r)) { hitMonster(m, swordDmg(), m.x - h.x, m.z - h.z); break; }
        for (const a of animals) if (inFront(a.x, a.z, a.r)) { hitAnimal(a, swordDmg(), a.x - h.x, a.z - h.z); break; }
        if (boss && inFront(boss.b.x, boss.b.z, (bdef.r || 1.5) + 0.8)) hitBoss(cur.id, swordDmg());
      }
    }
    if (pinned && stabT > 0.6) { au.pullOut(); fallBack(pinned.m); pinned = null; }
    if (stabT > 0.8) stabT = -1;
    return;
  }
  let p = swingT >= 0 ? swingT / 0.38 : -1;
  const idle = { rx: -0.75, rz: 0.25, x: 0.33, y: -0.33 }, up = { rx: -0.25, rz: -0.65, x: 0.4, y: -0.22 }, low = { rx: -2.0, rz: 0.95, x: -0.05, y: -0.42 };
  let a = idle, b = idle, t = 0;
  if (p >= 0 && p < 0.25) { a = idle; b = up; t = ease(p / 0.25); }
  else if (p >= 0.25 && p < 0.6) { a = up; b = low; t = ease((p - 0.25) / 0.35); }
  else if (p >= 0.6) { a = low; b = idle; t = ease(Math.min(1, (p - 0.6) / 0.4)); }
  swordHolder.position.set(lerp(a.x, b.x, t), lerp(a.y, b.y, t), -0.55);
  swordHolder.rotation.set(lerp(a.rx, b.rx, t), 0, lerp(a.rz, b.rz, t));
  if (swingT >= 0) {
    swingT += dt;
    if (!swingHitDone && p >= 0.42) {
      swingHitDone = true;
      const h = headPos(), fx_ = -Math.sin(pcYaw), fz_ = -Math.cos(pcYaw);
      const inFront = (x, z, r) => { const dx = x - h.x, dz = z - h.z, d = Math.hypot(dx, dz); return d < r + 2.0 && (d < r + 0.5 || (dx * fx_ + dz * fz_) / d > 0.45); };
      for (const m of monsters) if (!m.dead && m.falling === undefined && inFront(m.x, m.z, m.T.r)) hitMonster(m, ARMORED[m.type] !== undefined ? Math.round(swordDmg() * 0.7) : swordDmg(), m.x - h.x, m.z - h.z, ARMORED[m.type] !== undefined ? 'armor' : null);
      for (const an of animals) if (inFront(an.x, an.z, an.r)) hitAnimal(an, swordDmg(), an.x - h.x, an.z - h.z);
      for (const tg of pvpTargets()) if (inFront(tg.x, tg.z, tg.r)) hitPlayerRemote(tg, swordDmg() * 0.6, false);
      if (boss && inFront(boss.b.x, boss.b.z, (bdef.r || 1.5) + 0.8)) hitBoss(cur.id, swordDmg());
    }
    if (swingT > 0.38) swingT = -1;
  }
}
let stabT = -1, stabHitDone = false;
function hitAnimal(a, dmg, dx, dz) {
  let r = null; try { r = a.hit(dmg, dx, dz); } catch (e) {}
  sfx.hit(); dmgNumber(a.x, a.h + 0.3, a.z, String(dmg), '#ffffff'); sparkHit(a.x, a.h * 0.6, a.z, '#ffe9a0');
  if (a.roar && a.roar !== 'none') au.roar(a.roar);
  if (r && r.killed) {
    if (r.pelt) dropLoot(r.x ?? a.x, r.z ?? a.z, 'pelt:' + r.pelt);
    addXP(r.xp || 5); poof(r.x ?? a.x, a.h * 0.5, r.z ?? a.z, '#c9a27a', 10);
    try { const c = quests.event('hunt', { animal: a.name, map: cur.id }); questsDone(c); } catch (e) {}
  }
}

// ---------- pointing at boards ----------
const ray = new THREE.Raycaster(), center = new THREE.Vector2(0, 0);
function pickBoard(list) {
  const hits = ray.intersectObjects(list.map(b => b.mesh), false);
  if (!hits.length || hits[0].distance > 9) return null;
  const board = list.find(b => b.mesh === hits[0].object), uv = hits[0].uv;
  const px = uv.x * board.cw, py = (1 - uv.y) * board.ch;
  const row = board.rects(board).findIndex(([x, y, w, h]) => px >= x && px < x + w && py >= y && py < y + h);
  return { board, row, dist: hits[0].distance };
}
function updatePointers(dt) {
  const h = headPos();
  const near = boards.filter(b => b.mapId === cur.id && Math.hypot(b.x - h.x, b.z - h.z) < 11);
  const hov = new Map();
  if (renderer.xr.isPresenting) {
    pcHover = null;
    for (const o of ctrls) {
      o.hit = null; o.laser.visible = false;
      if (!o.src || !near.length) continue;
      o.c.updateMatrixWorld(true);
      ray.ray.origin.setFromMatrixPosition(o.c.matrixWorld);
      ray.ray.direction.set(0, 0, -1).transformDirection(o.c.matrixWorld);
      const r = pickBoard(near);
      o.laser.visible = o.hand !== 'right' || !!r;
      o.laser.scale.z = r ? r.dist : 3;
      if (r && r.row >= 0) { o.hit = r; hov.set(r.board, r.row); }
    }
  } else if (mode === 'pc') {
    pcHover = null;
    if (near.length) { ray.setFromCamera(center, camera); const r = pickBoard(near); if (r && r.row >= 0) { pcHover = r; hov.set(r.board, r.row); } }
  }
  for (const b of boards) {
    b.hover = hov.has(b) ? hov.get(b) : -1;
    if (b.noteT > 0) { b.noteT -= dt; if (b.noteT <= 0) b.note = ''; }
    if (b.mapId === cur.id && Math.hypot(b.x - h.x, b.z - h.z) < 18) drawBoard(b);
  }
}

// ---------- the player each frame ----------
const lookDir = new THREE.Vector3();
let armSpeed = 0, sprint = 0;
const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _rel = new THREE.Vector3(), _h0 = new THREE.Vector3();
function updateFlying(dt) {
  const inVR = renderer.xr.isPresenting;
  let speed = keys.ShiftLeft || keys.ShiftRight ? 36 : 12, mx = 0, my = 0, mz = 0;
  camera.getWorldDirection(lookDir);
  const fwd = _fwd.copy(lookDir), right = _right.set(-fwd.z, 0, fwd.x).normalize();
  if (inVR) {
    speed = 9;
    for (const o of ctrls) {
      const gp = o.src?.gamepad; if (!gp) continue;
      const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] || 0, ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] || 0;
      if (o.hand === 'left') { if (Math.hypot(ax, ay) > 0.15) { mx += right.x * ax - fwd.x * ay; my += -fwd.y * ay; mz += right.z * ax - fwd.z * ay; } if (gp.buttons[0]?.pressed) speed = 30; }
      else if (o.hand === 'right') { if (Math.abs(ax) > 0.2) turnAroundHead(-Math.sign(ax) * (Math.abs(ax) - 0.2) / 0.8 * 2.4 * dt); if (Math.abs(ay) > 0.3) my += -ay; }
    }
  } else {
    rig.rotation.y = pcYaw; camera.rotation.set(pcPitch, 0, 0);
    const f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
    const s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
    const u = (keys.Space || keys.KeyE ? 1 : 0) - (keys.ControlLeft || keys.KeyC ? 1 : 0);
    mx = fwd.x * f + right.x * s; my = fwd.y * f + u; mz = fwd.z * f + right.z * s;
  }
  const len = Math.hypot(mx, my, mz); if (len > 1) { mx /= len; my /= len; mz /= len; }
  rig.position.x += mx * speed * dt; rig.position.z += mz * speed * dt;
  rig.position.y = Math.max(-1.2, Math.min(150, rig.position.y + my * speed * dt));
}
function setFlying(on) {
  flying = on;
  $('flyBtn').textContent = on ? 'Fly Mode: ON ✈' : 'Fly Mode: OFF';
  $('flyBtn').classList.toggle('on', on);
  $('flyHelp').style.display = on && mode === 'pc' ? 'block' : 'none';
  if (!on) { rig.position.y = 0; placePlayer(cur.spawn.x, cur.spawn.z, cur.spawn.yaw || 0); }
  uiDirty = true;
}
function updatePlayer(dt) {
  if (flying) { updateFlying(dt); return; }
  const inVR = renderer.xr.isPresenting;
  let h = headPos();
  if (!walkable(h.x, h.z)) { rig.position.x += safeX - h.x; rig.position.z += safeZ - h.z; }
  let mx = 0, mz = 0, speed = 4.2;
  if (inVR) {
    speed = 3.2;
    let handSum = 0, handN = 0;
    for (const o of ctrls) {
      if (!o.src) { o.prevRel = null; continue; }
      const rel = _rel.copy(o.g.position).sub(camera.position);
      if (o.prevRel) { handSum += rel.distanceTo(o.prevRel) / Math.max(dt, 1e-3); handN++; o.prevRel.copy(rel); }
      else o.prevRel = rel.clone();
    }
    armSpeed += ((handN ? handSum / handN : 0) - armSpeed) * Math.min(1, dt * 6);
    const sprintTarget = Math.max(0, Math.min(1, (armSpeed - 0.7) / 1.3));
    sprint += (sprintTarget - sprint) * Math.min(1, dt * (sprintTarget > sprint ? 5 : 2));
    for (const o of ctrls) {
      const gp = o.src?.gamepad; if (!gp) continue;
      const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] || 0, ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] || 0;
      if (o.hand === 'left' || (o.hand !== 'right' && ctrls.filter(c => c.src).length === 1)) {
        if (Math.hypot(ax, ay) > 0.15) {
          camera.getWorldDirection(lookDir); lookDir.y = 0; lookDir.normalize();
          const rx = -lookDir.z, rz = lookDir.x;
          mx = rx * ax - lookDir.x * ay; mz = rz * ax - lookDir.z * ay;
        }
      } else if (o.hand === 'right') {
        if (Math.abs(ax) > 0.2) turnAroundHead(-Math.sign(ax) * (Math.abs(ax) - 0.2) / 0.8 * 2.4 * dt);
      }
      const pressed = !!(gp.buttons[4]?.pressed);
      if (pressed && !o.btn) drinkPotion();
      o.btn = pressed;
      const b5 = !!(gp.buttons[5]?.pressed);
      if (o.hand === 'left' && b5 && !o.btn5) toggleRide();
      if (o.hand === 'right' && b5 !== !!o.btn5) { talking = b5; try { voice()?.setTalking(b5); } catch (e) {} uiDirty = true; }
      o.btn5 = b5;
    }
    if (riding) speed = (riding.speed || 7) * (0.55 + 0.45 * sprint) ;
    else if (mx || mz) speed *= 1 + 1.3 * sprint;
  } else {
    rig.rotation.y = pcYaw; camera.rotation.set(pcPitch, 0, 0);
    const fx_ = -Math.sin(pcYaw), fz_ = -Math.cos(pcYaw), rx = Math.cos(pcYaw), rz = -Math.sin(pcYaw);
    const f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
    const s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
    mx = fx_ * f + rx * s; mz = fz_ * f + rz * s;
    if (keys.ShiftLeft || keys.ShiftRight) speed = 6.5;
    if (riding) speed = (riding.speed || 7) * (keys.ShiftLeft || keys.ShiftRight ? 1 : 0.55);
  }
  const len = Math.hypot(mx, mz); if (len > 1) { mx /= len; mz /= len; }
  movePlayer(mx * speed * dt, mz * speed * dt);
  if (riding) { try { wl.animateRidden(riding.model, Math.min(1, Math.hypot(mx, mz) * speed / (riding.speed || 7)), dt); } catch (e) {} }
  h = headPos(); if (walkable(h.x, h.z)) { safeX = h.x; safeZ = h.z; }
  const MA_ = cur.monsterArea, BA_ = cur.bossArena;
  const fighting = (MA_ && Math.hypot(h.x - MA_.x, h.z - MA_.z) < MA_.r + 3) || (BA_ && Math.hypot(h.x - BA_.x, h.z - BA_.z) < BA_.r + 3);
  if (st.hp < maxHP() && T - lastHurt > 4 && !fighting) {
    const before = Math.ceil(st.hp); st.hp = Math.min(maxHP(), st.hp + 4 * dt); if (Math.ceil(st.hp) !== before) changed();
  }
}

// =====================================================================
//  MAP TRAVEL
// =====================================================================
function applyLook(e) {
  const d = e.def, skyC = new THREE.Color(d.sky || '#9fd4ff');
  scene.fog.color.copy(skyC); setSky(skyC, d.sunColor || '#fff1d6');
  // maps that bring their own sky dome (a big back-side mesh in their live group) don't get ours on top
  if (e.ownSky === undefined) { e.ownSky = false; if (d.live) d.live.traverse(o => { if (o.isMesh && o.material && o.material.side === THREE.BackSide && (o.renderOrder >= 1000 || o.frustumCulled === false)) { e.ownSky = true; e.skyDome = o; } }); }
  sky.visible = !e.ownSky;
  const [near, far] = d.fog || [120, 320]; scene.fog.near = near; scene.fog.far = Math.min(far, 360);
  sun.color.set(d.sunColor || '#fff1d6'); sun.intensity = d.sunIntensity ?? 2.4;
  const hm = d.hemi || ['#cfe6ff', '#3a2a1c', 1.1]; hemi.color.set(hm[0]); hemi.groundColor.set(hm[1]); hemi.intensity = hm[2];
  // remember the daytime look so day/night can blend from it
  dayLook = { fog: skyC.clone(), sun: sun.color.clone(), sunI: sun.intensity, hemiC: hemi.color.clone(), hemiG: hemi.groundColor.clone(), hemiI: hemi.intensity,
    top: skyUni.top.value.clone(), hor: skyUni.hor.value.clone(), bot: skyUni.bot.value.clone(), cloud: skyUni.cloudCol.value.clone(), sunSky: skyUni.sunCol.value.clone(), map: e };
  lastNight = -1;
  followShadow(headPos());
}

// =====================================================================
//  DAY / NIGHT — everyone shares the same clock (based on real time), 20-minute days
// =====================================================================
const DAY_MS = 20 * 60 * 1000;
const timeOverride = (() => { const v = new URLSearchParams(location.search).get('time'); return v === null ? null : Math.max(0, Math.min(1, +v || 0)); })();
let dayLook = null, lastNight = -1, nightAmt = 0;
const dayTime = () => timeOverride !== null ? timeOverride : (Date.now() % DAY_MS) / DAY_MS;   // 0 = midnight, 0.5 = noon
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function nightness(t) { return 1 - smooth(0.2, 0.3, t) * (1 - smooth(0.72, 0.82, t)); }
const NIGHT_FOG = new THREE.Color('#0b1430'), NIGHT_SUN = new THREE.Color('#8fa8ff'), NIGHT_HEMI = new THREE.Color('#33406e'), NIGHT_GROUND = new THREE.Color('#141420');
const NIGHT_TOP = new THREE.Color('#030714'), NIGHT_HOR = new THREE.Color('#14204a'), DUSK = new THREE.Color('#ff8a4a');
const _nc = new THREE.Color();
const starField = (() => {
  const n = 700, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, y = Math.abs(u) * 0.95 + 0.05, r = Math.sqrt(1 - y * y); pos.set([Math.cos(a) * r * 280, y * 280, Math.sin(a) * r * 280], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
  p.renderOrder = 1e6 + 1; p.frustumCulled = false; p.visible = false; scene.add(p);
  p.onBeforeRender = (r, s, cam) => { cam.getWorldPosition(p.position); p.updateMatrixWorld(); };
  return p;
})();
const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: '#e8f0ff', transparent: true, opacity: 0, depthWrite: false, fog: false }));
moon.scale.set(40, 40, 1); moon.renderOrder = 1e6 + 2; moon.frustumCulled = false; scene.add(moon);
moon.onBeforeRender = (r, s, cam) => { cam.getWorldPosition(moon.position); moon.position.addScaledVector(SUN_DIR, 260); moon.updateMatrixWorld(); };
function updateDayNight() {
  if (!dayLook) return;
  const t = dayTime(), n = nightness(t);
  nightAmt = n;
  // a warm glow around sunrise / sunset
  const dusk = Math.max(0, 1 - Math.abs(n - 0.5) * 2) * 0.6;
  if (Math.abs(n - lastNight) < 0.004 && lastNight >= 0) return;
  lastNight = n;
  const L = dayLook;
  _nc.copy(L.fog).lerp(DUSK, dusk * 0.35).lerp(NIGHT_FOG, n * 0.9); scene.fog.color.copy(_nc); renderer.setClearColor(_nc);
  sun.color.copy(L.sun).lerp(DUSK, dusk * 0.5).lerp(NIGHT_SUN, n); sun.intensity = L.sunI * (1 - 0.7 * n);
  hemi.color.copy(L.hemiC).lerp(NIGHT_HEMI, n * 0.85); hemi.groundColor.copy(L.hemiG).lerp(NIGHT_GROUND, n * 0.85); hemi.intensity = L.hemiI * (1 - 0.3 * n);
  skyUni.top.value.copy(L.top).lerp(NIGHT_TOP, n * 0.95); skyUni.hor.value.copy(L.hor).lerp(DUSK, dusk * 0.5).lerp(NIGHT_HOR, n * 0.9);
  skyUni.bot.value.copy(L.bot).lerp(NIGHT_HOR, n * 0.9); skyUni.cloudCol.value.copy(L.cloud).lerp(NIGHT_HOR, n * 0.8); skyUni.sunCol.value.copy(L.sunSky).lerp(NIGHT_SUN, n);
  const dome = L.map.skyDome;
  if (dome && dome.material && dome.material.color) { dome.material.color.setRGB(1, 1, 1).lerp(DUSK, dusk * 0.25).lerp(_nc.setRGB(0.12, 0.15, 0.3), n * 0.92); }
  starField.visible = n > 0.05; starField.material.opacity = Math.min(1, n * 1.3);
  moon.visible = n > 0.05; moon.material.opacity = n;
}
function travelTo(id, silent) {
  const e = maps[id]; if (!e) return;
  for (const m of [...monsters]) removeMonster(m); monsters.length = 0;
  for (const c of drops) scene.remove(c.mesh); drops.length = 0;
  P_CHUNK.list.length = P_GLOW.list.length = P_RING.list.length = 0;
  clearAttacks();
  for (const mid of MAP_ORDER) removeBossView(mid);
  if (riding) dismountHorse(true);
  pinned = null;
  try { wl.clear(); } catch (e) {}
  for (const n of npcs) n.g.visible = n.mapId === id;
  cur = e; if (!flying) st.map = id;
  try { wl.setMap(e); } catch (err) { console.error('wildlife', err); }
  if (!silent) { try { questsDone(quests.event('travel', { map: id })); } catch (err) {} }
  showOnlyMap(id);
  applyLook(e);
  placePlayer(e.spawn.x, e.spawn.z, e.spawn.yaw || 0);
  if (flying) rig.position.y = Math.max(rig.position.y, 8);
  ensureBossView(id);
  spawnT = 0.5;
  for (const b of boards) b._k = '';
  if (!silent) { sfx.portal(); flashT = 0.8; flashCol = 'white'; msg(`Welcome to the ${e.def.name}!`); }
  changed(); save();
}

// =====================================================================
//  SOUNDS, QUESTS, WILDLIFE, HORSES, NPCs, PvP, FOOTSTEPS
// =====================================================================
const au = (() => { try { return createAudio(); } catch (e) { console.error(e); return null; } })() || {};
for (const k of ['step', 'groan', 'roar', 'slice', 'stab', 'pullOut', 'bodyFall', 'speak', 'resume']) if (typeof au[k] !== 'function') au[k] = () => {};
const quests = (() => { try { return createQuests(); } catch (e) { console.error(e); return null; } })() || { list: () => [], event: () => [], claim: () => null, resetsIn: () => ({ daily: 0, weekly: 0 }) };
function questsDone(list) {
  if (!Array.isArray(list) || !list.length) return;
  msg(`📜 Quest complete: ${list[0].text}! Claim it at the QUEST board`); sfx.level(); uiDirty = true;
}
const wl = (() => { try { return createWildlife({ THREE, scene, mat }); } catch (e) { console.error(e); return null; } })() ||
  { setMap() {}, update() {}, targets: () => [], nearestHorse: () => null, mount: () => null, dismount() {}, animateRidden() {}, clear() {} };
wl.onHurtPlayer = (dmg, name) => { if (!flying) hurtPlayer(dmg); };
wl.onRoar = (kind, x, z) => { if (Math.hypot(x - head.x, z - head.z) < 25) au.roar(kind); };

// ---------- shop NPCs that talk ----------
const npcs = [];
function addNPC(kind, mapId, x, z, rotY, voiceP) {
  let built; try { built = buildNPC(THREE, mat, kind); } catch (e) { console.error('npc', e); return null; }
  built.g.position.set(x, 0, z); built.g.rotation.y = rotY; built.g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  scene.add(built.g);
  // speech bubble
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const bub = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false })); bub.scale.set(2.4, 0.6, 1); bub.visible = false; bub.renderOrder = 950;
  scene.add(bub);
  const n = { kind, mapId, g: built.g, upd: built.update, x, z, voice: voiceP, bub, c, tex, talkT: 0, greetT: 0, lastLine: '' };
  npcs.push(n); return n;
}
function bubbleText(n, text) {
  const g = n.c.getContext('2d'); g.clearRect(0, 0, 512, 128);
  g.fillStyle = 'rgba(255,248,232,0.95)'; roundRect(g, 6, 6, 500, 96, 22); g.fill(); g.beginPath(); g.moveTo(236, 100); g.lineTo(256, 124); g.lineTo(276, 100); g.fill();
  g.fillStyle = '#2a1a0c'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = 30; do { g.font = `bold ${fs}px system-ui,sans-serif`; fs -= 2; } while (g.measureText(text).width > 470 && fs > 16);
  if (g.measureText(text).width > 470) { const w = text.split(' '), h = Math.ceil(w.length / 2); g.fillText(w.slice(0, h).join(' '), 256, 36); g.fillText(w.slice(h).join(' '), 256, 72); }
  else g.fillText(text, 256, 54);
  n.tex.needsUpdate = true;
}
function npcSay(kind, cat) {
  const n = npcs.find(o => o.kind === kind && o.mapId === cur.id); if (!n) return;
  const lines = (NPC_LINES[kind] && NPC_LINES[kind][cat]) || []; if (!lines.length) return;
  if (n.talkT > 0 && cat !== 'poor' && cat !== 'greet' && Math.random() < 0.5) return;   // don't chatter on every click
  let line = lines[Math.floor(Math.random() * lines.length)];
  if (line === n.lastLine && lines.length > 1) line = lines[(lines.indexOf(line) + 1) % lines.length];
  n.lastLine = line; bubbleText(n, line); n.talkT = 3.2; n.bub.visible = true;
  au.speak(line, n.voice);
}
function updateNPCs(dt) {
  const h = headPos();
  for (const n of npcs) {
    if (n.mapId !== cur.id) continue;
    const d = Math.hypot(n.x - h.x, n.z - h.z);
    n.greetT -= dt;
    if (d < 5.5 && n.greetT <= 0 && !flying) { n.greetT = 40; npcSay(n.kind, 'greet'); }
    if (d > 9 && n.greetT > 0 && n.greetT < 38) n.greetT = Math.min(n.greetT, 6);
    if (n.talkT > 0) { n.talkT -= dt; if (n.talkT <= 0) n.bub.visible = false; }
    n.bub.position.set(n.x, 2.55, n.z);
    if (d < 25) { try { n.upd(dt, n.talkT > 0, d < 12 ? h : null); } catch (e) {} }
  }
}
{
  const I = maps.island.def.extra;
  const behind = (info, dz) => { const o = new THREE.Vector3(0, 0, dz).applyAxisAngle(Yaxis, info.rotY); return [info.x + o.x, info.z + o.z]; };
  const [sx, sz] = behind(I.smithStall, 0.4); addNPC('smith', 'island', sx, sz, I.smithStall.rotY, 'smith');
  const [tx, tz] = behind(I.traderStall, 0.4); addNPC('trader', 'island', tx, tz, I.traderStall.rotY, 'trader');
  addNPC('room', 'island', I.KIOSK.x + 0.2, I.KIOSK.z + 1.6, -Math.PI / 2, 'keeper');
  addNPC('quest', 'island', QUEST_SPOT.x - 1.9, QUEST_SPOT.z - 0.4, QUEST_SPOT.rotY, 'quest');
  maps.island.cols.push([QUEST_SPOT.x - 1.9, QUEST_SPOT.z - 0.4, 0.4], [I.KIOSK.x + 0.2, I.KIOSK.z + 1.6, 0.4]);
  for (const id of MAP_ORDER) { const e = maps[id]; if (!e || !e.portal) continue;
    const o = new THREE.Vector3(-3.4, 0, 0.6).applyAxisAngle(Yaxis, e.portal.rotY);
    const n = addNPC('portal', id, e.portal.x + o.x, e.portal.z + o.z, e.portal.rotY, 'keeper'); if (n) e.cols.push([n.x, n.z, 0.4]); }
}
// ---------- quest board (next to the quest giver, by the plaza) ----------
{
  const Q = QUEST_SPOT;
  const post = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 0.2), tmat('#6b4226', WOOD_TEX)); post.position.set(Q.x, 3.0, Q.z); post.rotation.y = Q.rotY; scene.add(shadowed(post));
  for (const sx of [-1.2, 1.2]) { const o = new THREE.Vector3(sx, 0, 0).applyAxisAngle(Yaxis, Q.rotY); const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.1, 0.16), tmat('#5a341b', WOOD_TEX)); p.position.set(Q.x + o.x, 1.55, Q.z + o.z); scene.add(shadowed(p)); maps.island.cols.push([Q.x + o.x, Q.z + o.z, 0.25]); }
  const f = new THREE.Vector3(0, 0, 0.05).applyAxisAngle(Yaxis, Q.rotY);
  makeBoard('island', Q.x + f.x, 1.75, Q.z + f.z, Q.rotY, 2.2, 1024, 700, {
    rects: () => quests.list().map((q, i) => (q.done && !q.claimed) ? [800, 112 + i * 88 + (i >= 3 ? 40 : 0), 196, 70] : [0, 0, 0, 0]),
    key: () => JSON.stringify(quests.list().map(q => [q.progress, q.done, q.claimed])) + Math.floor(Date.now() / 60000),
    draw(g, b) {
      boardBg(g, b, 'QUESTS');
      const L = quests.list(), R = quests.resetsIn ? quests.resetsIn() : { daily: 0, weekly: 0 };
      const hm = ms => { const m = Math.max(0, Math.floor(ms / 60000)); return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor(m % 1440 / 60)}h` : `${Math.floor(m / 60)}h ${m % 60}m`; };
      g.textAlign = 'left'; g.font = 'bold 26px system-ui,sans-serif'; g.fillStyle = '#ffd27a';
      g.fillText(`DAILY  (new in ${hm(R.daily)})`, 30, 96); g.fillText(`WEEKLY  (new in ${hm(R.weekly)})`, 30, 96 + 3 * 88 + 40);
      L.forEach((q, i) => {
        const y = 112 + i * 88 + (i >= 3 ? 40 : 0);
        g.fillStyle = q.claimed ? '#2e3a2a' : '#46291a'; roundRect(g, 24, y, 976, 78, 12); g.fill();
        g.fillStyle = q.claimed ? '#8fa88a' : '#fff'; g.font = 'bold 26px system-ui,sans-serif'; g.textAlign = 'left'; g.fillText(q.text, 44, y + 24);
        const frac = Math.min(1, q.progress / Math.max(1, q.goal));
        g.fillStyle = '#20140b'; roundRect(g, 44, y + 44, 420, 18, 9); g.fill(); g.fillStyle = q.done ? '#6dff8a' : '#5fb8ff'; roundRect(g, 44, y + 44, Math.max(18, 420 * frac), 18, 9); g.fill();
        g.fillStyle = '#d9c3a3'; g.font = '20px system-ui,sans-serif'; g.fillText(`${Math.min(q.progress, q.goal)} / ${q.goal}`, 476, y + 54);
        const rw = q.reward || {}; g.fillStyle = '#ffe08a'; g.fillText(`${rw.coins ? rw.coins + ' coins ' : ''}${rw.xp ? rw.xp + ' XP ' : ''}${matsText(rw.mats)}`, 560, y + 54);
        if (q.done && !q.claimed) { btn(g, b, i, 800, y + 4, 186, 70, '#2c6a2a', '#3f8a3a'); g.fillStyle = '#fff'; g.font = 'bold 28px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText('CLAIM', 893, y + 40); }
        else if (q.claimed) { g.fillStyle = '#6dff8a'; g.textAlign = 'right'; g.font = 'bold 24px system-ui,sans-serif'; g.fillText('✓ DONE', 980, y + 24); }
      });
      footer(g, b, 'Quests reset every day and every week');
    },
    click(i, b) {
      const q = quests.list()[i]; if (!q) return;
      const r = quests.claim(q.id); if (!r) return;
      st.coins += r.coins || 0; for (const [k, n] of Object.entries(r.mats || {})) st.mats[k] = (st.mats[k] || 0) + n;
      addXP(r.xp || 0); sfx.buy(); npcSay('quest', 'done'); boardNote(b, 'Reward claimed!'); changed(); save();
    },
  });
}
// ---------- PvP arena warning sign ----------
makeBoard('island', PB.x + 2.4, 1.7, PB.z1 + 0.6, 0, 1.6, 768, 420, {
  rects: () => [], key: () => '',
  draw(g, b) {
    g.fillStyle = '#2a0e0e'; g.fillRect(0, 0, 768, 420); g.fillStyle = '#4a1a1a'; g.fillRect(10, 10, 748, 400);
    g.textAlign = 'center'; g.fillStyle = '#ff6b5b'; g.font = 'bold 64px Georgia, serif'; g.fillText('⚔ PvP ARENA ⚔', 384, 80);
    g.fillStyle = '#ffe2c0'; g.font = '30px system-ui,sans-serif';
    ['Inside the arena, other knights', 'can fight you — and you can fight them.', 'Beat a knight to loot part of their backpack.', 'Outside the arena, everyone is safe.'].forEach((t, i) => g.fillText(t, 384, 160 + i * 52));
  },
});
const inPvp = () => cur.id === 'island' && !flying && Math.hypot(head.x - PVP.x, head.z - PVP.z) < PVP.r;
let lastPvpHitBy = null, lastPvpHitT = -99, wasInPvp = false;
try {
  net.on('pvpHit', (d, from) => {
    if (!d || (d.to && d.to !== net.id) || !inPvp()) return;
    const o = net.others.get(from), s2 = o && o.state;
    if (!s2 || s2.map !== 'island' || !s2.h || Math.hypot(s2.h[0] - head.x, s2.h[2] - head.z) > 4.5) return;   // must really be next to you
    lastPvpHitBy = from; lastPvpHitT = T;
    au.groan(); hurtPlayer(Math.max(0, Math.min(250, +d.dmg || 0)), d.weak ? 0.7 : 0);
  });
  net.on('pvpLoot', (d, from) => {
    if (!d || !d.items || cur.id !== 'island') return;
    let n = 0;
    for (const [kind, cnt] of Object.entries(d.items)) for (let k = 0; k < Math.min(cnt | 0, 8) && n < 24; k++, n++) {
      if (kind === 'coin') dropCoin(+d.x || head.x, +d.z || head.z, Math.min(500, cnt | 0)), k = 99;
      else dropLoot(+d.x || head.x, +d.z || head.z, kind);
    }
    const name = net.others.get(from)?.state?.name;
    msg(`⚔ You beat ${/^Knight \d{4}$/.test(name) ? name : 'a knight'}! Grab their loot!`); sfx.level();
  });
} catch (e) {}
function pvpDeath(killer) {
  // lose about a third of your backpack to the knight who beat you
  const items = {}; let any = false;
  const take = (obj, prefix) => { for (const k in obj) { const n = Math.floor(obj[k] * 0.35); if (n > 0) { obj[k] -= n; items[prefix + k] = n; any = true; } } };
  take(st.items, ''); take(st.pelts, 'pelt:'); take(st.mats, 'mat:');
  const coins = Math.floor(st.coins * 0.1); if (coins > 0) { st.coins -= coins; items.coin = coins; any = true; }
  try { if (any) net.sendTo ? net.sendTo(killer, 'pvpLoot', { items, x: r2(head.x), z: r2(head.z) }) : net.send('pvpLoot', { to: killer, items, x: head.x, z: head.z }); } catch (e) {}
  lastPvpHitBy = null; st.hp = maxHP(); sfx.dead(); au.bodyFall();
  placePlayer(cur.spawn.x, cur.spawn.z, cur.spawn.yaw);
  msg(any ? 'You were beaten in the arena and lost some loot!' : 'You were beaten in the arena!'); changed(); save();
}
// ---------- horses ----------
let riding = null, rideDist = 0;
const RIDE_H = 0.85;
function toggleRide() {
  if (flying) return;
  if (riding) { dismountHorse(false); return; }
  const h = headPos(), hr = wl.nearestHorse(h.x, h.z, 3.2);
  if (!hr) { msg('Walk up to a wild horse to ride it'); return; }
  if (!st.saddle) { sfx.no(); msg('You need a Saddle! Craft one at the BLACKSMITH (Gear tab)'); return; }
  const r = wl.mount(hr.id); if (!r || !r.model) return;
  riding = r; rideDist = 0;
  rig.add(r.model); r.model.position.set(0, -RIDE_H, 0); r.model.rotation.set(0, 0, 0);
  rig.position.y = RIDE_H; sfx.buy(); msg(`🐎 Riding ${r.name || 'a horse'} (speed ${Math.round((r.speed || 7) * 3.6)} km/h). Press F / Y to get off`);
}
function dismountHorse(silent) {
  if (!riding) return;
  const m = riding.model, h = headPos();
  rig.remove(m); rig.position.y = 0;
  const yaw = rig.rotation.y + (renderer.xr.isPresenting ? 0 : 0);
  try { wl.dismount(m, h.x + Math.cos(yaw) * 1.6, h.z - Math.sin(yaw) * 1.6, yaw); } catch (e) {}
  if (rideDist > 1) { try { questsDone(quests.event('ride', { meters: Math.round(rideDist) })); } catch (e) {} }
  riding = null; if (!silent) msg('You got off the horse');
}
// ---------- footsteps (sound depends on the ground) ----------
let stepAcc = 0, lastStepX = 0, lastStepZ = 0;
function surfaceHere(x, z) {
  const d = cur.def, lx = x - cur.ox, lz = z - cur.oz;
  if (d.surfaceAt) { try { return d.surfaceAt(lx, lz); } catch (e) {} }
  const inC = A => A && Math.hypot(x - A.x, z - A.z) < A.r + 2;
  if (cur.id === 'desert') return inC(cur.bossArena) || Math.hypot(x - cur.spawn.x, z - cur.spawn.z) < 9 ? 'stone' : 'sand';
  if (cur.id === 'snow') return inC(cur.monsterArea) ? 'ice' : inC(cur.bossArena) ? 'stone' : 'snow';
  if (cur.id === 'volcano') return 'rock';
  return 'grass';
}
function updateFootsteps(dt) {
  const h = headPos(), d = Math.hypot(h.x - lastStepX, h.z - lastStepZ); lastStepX = h.x; lastStepZ = h.z;
  if (flying || d > 3) { stepAcc = 0; return; }
  stepAcc += d;
  const stride = riding ? 1.6 : 0.8;
  if (stepAcc >= stride) { stepAcc = 0; au.step(riding ? 'dirt' : surfaceHere(h.x, h.z)); if (riding) au.step(riding ? 'dirt' : 'dirt'); }
  if (riding) rideDist += d;
}
// ---------- first-person armour on your hands ----------
let armorFP = null;
function buildFPArmor() {
  if (armorFP) { for (const o of [armorFP.left, armorFP.right]) if (o && o.parent) o.parent.remove(o); }
  try { armorFP = buildArmorFP(THREE, st.armor, GEAR_ENV || envTex); } catch (e) { armorFP = null; }
  if (!armorFP) return;
  gauntlet.add(armorFP.left); swordHolder.add(armorFP.right);
  const hasArmor = st.armor.chest > 0 || st.armor.helmet > 0 || st.armor.legs > 0;
  gauntlet.children.forEach(c => { if (c !== armorFP.left) c.visible = !hasArmor; });
  changed();
}

// =====================================================================
//  MENU / START
// =====================================================================
const menu = $('menu'), vrBtn = $('vrBtn'), pcBtn = $('pcBtn'), vrNote = $('vrNote');
function showMenu(paused) {
  menu.style.display = 'flex'; $('hud').style.display = 'none'; $('cross').style.display = 'none'; $('flyHelp').style.display = 'none';
  pcBtn.textContent = paused ? 'Resume on computer' : 'Preview on computer (no headset)';
}
if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then(ok => {
    vrBtn.disabled = !ok; vrBtn.textContent = ok ? 'ENTER VR' : 'VR not available here';
    if (!ok) vrNote.textContent = 'Open this page in your VR headset\'s browser (like Meta Quest Browser) to play in VR.';
  }).catch(() => { vrBtn.textContent = 'VR not available here'; });
} else { vrBtn.textContent = 'VR not available here'; vrNote.textContent = 'Open this page in your VR headset\'s browser (like Meta Quest Browser) to play in VR.'; }
vrBtn.onclick = async () => {
  audioOn(); au.resume();
  try {
    try { renderer.xr.setFramebufferScaleFactor(fastGfx() ? 0.8 : 1.0); } catch (e) {}
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
    await renderer.xr.setSession(session);
    mode = 'vr'; menu.style.display = 'none'; hudMesh.visible = true; havePrevTip = false; _uiKey = ''; uiDirty = true;
    try { renderer.xr.setFoveation(fastGfx() ? 1 : 0.6); } catch (e) {}
    setupShadow();
    session.addEventListener('end', () => {
      mode = 'menu'; hudMesh.visible = false; save();
      for (const o of ctrls) { o.laser.visible = false; o.hit = null; }
      camera.add(swordHolder); camera.position.set(0, 1.6, 0); camera.rotation.set(0, 0, 0);
      pcYaw = rig.rotation.y; pcPitch = 0; setupShadow();
      showMenu(false);
    });
  } catch (e) { vrNote.textContent = 'Could not start VR: ' + e.message; }
};
$('flyBtn').onclick = () => setFlying(!flying);
// Graphics: High / Fast (saved separately from progress)
function applyGfx() {
  const fast = fastGfx();
  const b = $('gfxBtn'); if (b) { b.textContent = fast ? 'Graphics: FAST ⚡' : 'Graphics: HIGH ✨'; b.classList.toggle('fast', fast); }
  if (!renderer.xr.isPresenting) { renderer.setPixelRatio(Math.min(devicePixelRatio, fast ? 1 : 1.5)); renderer.setSize(innerWidth, innerHeight); }
  if (renderer.shadowMap.enabled === !fast) return;
  renderer.shadowMap.enabled = !fast; sun.castShadow = !fast;
  scene.traverse(o => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
}
if ($('gfxBtn')) $('gfxBtn').onclick = () => { gfx = fastGfx() ? 'high' : 'fast'; try { localStorage.setItem(GFX_KEY, gfx); } catch (e) {} applyGfx(); };
applyGfx();
pcBtn.onclick = () => {
  audioOn(); au.resume();
  mode = 'pc'; menu.style.display = 'none'; $('hud').style.display = 'block'; $('cross').style.display = 'block'; _domKey = ''; uiDirty = true;
  $('flyHelp').style.display = flying ? 'block' : 'none';
  canvas.requestPointerLock?.();
};
$('resetBtn').onclick = () => {
  if (!confirm('Erase all your coins, swords, levels and loot and start over?')) return;
  st.coins = 0; st.owned = SWORDS.map((_, i) => i === 0); st.eq = 0; st.med = 2; st.level = 1; st.xp = 0; st.hp = maxHP();
  for (const it of ITEMS) st.items[it.id] = 0;
  for (const k in st.pelts) st.pelts[k] = 0; for (const k in st.mats) st.mats[k] = 0;
  st.armor = { helmet: 0, chest: 0, legs: 0 }; st.ownedArmor = { helmet: [true], chest: [true], legs: [true] }; st.up = { sword: {}, helmet: {}, chest: {}, legs: {} }; st.saddle = false; st.bag = 0;
  buildSword(); buildFPArmor(); travelTo('island', true); save(); changed(); msg('Progress reset');
};
addEventListener('resize', () => { if (renderer.xr.isPresenting) return; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// ---------- go! ----------
try { GEAR_ENV = makeEnv(THREE, renderer); } catch (e) { GEAR_ENV = null; }
buildSword(); buildFPArmor();
menu.style.display = 'none';
playIntro({ audio: au }).catch(() => {}).then(() => { if (mode === 'menu' && !renderer.xr.isPresenting) menu.style.display = 'flex'; });
travelTo(maps[st.map] && st.level >= MAP_UNLOCK[st.map] ? st.map : 'island', true);
if (flying) setFlying(true);
try { net.start(); } catch (e) {}
const clock = new THREE.Clock();
let netT = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const playing = renderer.xr.isPresenting || mode === 'pc';
  if (playing) {
    T += dt;
    updatePlayer(dt);
    updateSword(dt);
    updatePointers(dt);
    updateSpawner(dt);
    updateMonsters(dt);
    updateDrops(dt);
    updateAttacks(dt);
    updateHeal(dt);
    updateFootsteps(dt);
    const pv = inPvp(); if (pv !== wasInPvp) { wasInPvp = pv; msg(pv ? '⚔ You entered the PvP ARENA — other knights can fight you here!' : 'You left the PvP arena. You are safe.'); uiDirty = true; }
  }
  { const tday = dayTime(); try { wl.update(dt, { px: head.x, pz: head.z, time: tday, night: nightAmt > 0.5, flying }); } catch (e) {} }
  updateNPCs(dt);
  camera.getWorldQuaternion(tmpQ);
  updateBosses(dt);
  sendMyState();
  try { avatars.update(net.others, cur.id, camera, dt); } catch (e) {}
  headPos();
  updateTrail(dt);
  updateFX(dt);
  syncCoins(); syncBlobs();
  if (sun.castShadow) followShadow(head);
  sky.position.copy(head); skyUni.t.value += dt;
  const tt = performance.now() / 1000;
  try { cur.def.update && cur.def.update(dt, tt); } catch (e) {}
  for (const d of portalDiscs) d.rotation.z -= dt * 1.5;
  if (flashT > 0) flashT -= dt;
  flashMesh.visible = flashT > 0;
  if (flashT > 0) { flashMesh.material.color.setHex(flashCol === 'red' ? 0xff0000 : flashCol === 'gold' ? 0xffd23a : 0xffffff); flashMesh.material.opacity = flashT * 0.7; }
  if (msgT > 0) { msgT -= dt; if (msgT <= 0) uiDirty = true; }
  netT += dt; if (netT > 1) { netT = 0; uiDirty = true; }
  if (uiDirty) drawUI();
  saveTimer += dt; if (saveDirty && saveTimer > 2) { saveTimer = 0; save(); }
  updateDayNight();
  renderer.render(scene, camera);
});
window.__ss27 = { renderer, scene, camera,
  // performance numbers for the current view (draw calls, triangles, shader programs, textures, geometries)
  stats() { renderer.info.autoReset = false; renderer.info.reset(); renderer.render(scene, camera); const i = renderer.info; const r = { calls: i.render.calls, triangles: i.render.triangles, programs: i.programs.length, textures: i.memory.textures, geometries: i.memory.geometries }; renderer.info.autoReset = true; return r; },
  get gfx() { return gfx; }, setGfx(v) { gfx = v === 'fast' ? 'fast' : 'high'; applyGfx(); },
  st, maps, monsters, bossFights, travelTo, placePlayer, addXP, get cur() { return cur; }, net, boards, hostStartBoss, set yaw(v) { pcYaw = v; }, set pitch(v) { pcPitch = v; }, swing() { swingT = 0; swingHitDone = false; }, headPos };
