// SwordSlash 27 — forest map (walk / fly, computer preview and VR)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';

const $ = (id) => document.getElementById(id);
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
                set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

/* ---------- renderer / scene ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const sky = new THREE.Color(0xa9cde3);
scene.background = sky;
scene.fog = new THREE.Fog(sky, 90, 320);
scene.add(new THREE.HemisphereLight(0xdfeeff, 0x4a5a30, 1.3));
const sun = new THREE.DirectionalLight(0xfff0d0, 2.4);
sun.position.set(-50, 90, -40);
scene.add(sun);
const outer = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshLambertMaterial({ color: 0x3b5726 }));
outer.rotation.x = -Math.PI / 2; outer.position.y = -1.5; scene.add(outer);

const player = new THREE.Group(); scene.add(player);
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 600);
camera.position.y = 1.6; player.add(camera);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

/* ---------- graphics setting ---------- */
let fast = store.get('ss27-gfx', 'high') === 'fast';
let map = null;
function applyGfx() {
  $('gfxBtn').textContent = fast ? 'Graphics: FAST ⚡' : 'Graphics: HIGH ✨';
  $('gfxBtn').classList.toggle('fast', fast);
  renderer.setPixelRatio(fast ? 1 : Math.min(devicePixelRatio, 1.5));
  if (renderer.xr.setFoveation) renderer.xr.setFoveation(fast ? 1 : 0.5);
  if (map) for (const n of ['Grass', 'Pebbles']) { const o = map.getObjectByName(n); if (o) o.visible = !fast; }
}
$('gfxBtn').onclick = () => { fast = !fast; store.set('ss27-gfx', fast ? 'fast' : 'high'); applyGfx(); };
applyGfx();

let fly = false;
$('flyBtn').onclick = () => { fly = !fly; $('flyBtn').textContent = 'Fly Mode: ' + (fly ? 'ON' : 'OFF'); $('flyBtn').classList.toggle('on', fly); };
$('resetBtn').onclick = () => { try { Object.keys(localStorage).filter((k) => k.startsWith('ss27')).forEach((k) => localStorage.removeItem(k)); } catch (e) {} fast = false; applyGfx(); toast('Saved progress reset'); };

let toastT;
function toast(t) { const el = $('toast'); el.textContent = t; el.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => (el.style.opacity = 0), 2500); }

/* ---------- map loading ---------- */
let ground = null, colliders = [], bounds = { x0: -49, x1: 49, z0: -49, z1: 49 }, spawn = new THREE.Vector3();
const pcLabel = $('pcBtn').textContent;
$('pcBtn').disabled = true;
new GLTFLoader().load('./forest.glb', (gltf) => {
  map = gltf.scene; scene.add(map);
  map.updateMatrixWorld(true);
  // leaves & grass: double-sided and lit the same from both sides (no dark backs)
  map.traverse((o) => {
    if (!o.isMesh || !o.material || !(o.material.alphaTest > 0)) return;
    o.material.side = THREE.DoubleSide;
    o.material.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
    };
  });
  const terrain = map.getObjectByName('Terrain') || largestMesh(map);
  ground = buildHeightGrid(terrain, 0.5);
  const b = new THREE.Box3().setFromObject(terrain);
  bounds = { x0: b.min.x + 1, x1: b.max.x - 1, z0: b.min.z + 1, z1: b.max.z - 1 };
  map.traverse((o) => {
    const m = /^(Pine|LeafyTree|Boulder)_\d+$/.exec(o.name); if (!m) return;
    const p = new THREE.Vector3(), s = new THREE.Vector3();
    o.getWorldPosition(p); o.getWorldScale(s);
    colliders.push({ x: p.x, z: p.z, r: m[1] === 'Boulder' ? 0.9 * Math.max(s.x, s.z) : Math.max(0.4, 0.12 * s.x) });
  });
  const sp = map.getObjectByName('Spawn');
  if (sp) sp.getWorldPosition(spawn); else spawn.set(0, 0, 0);
  resetPlayer();
  applyGfx();
  $('pcBtn').disabled = false; $('pcBtn').textContent = pcLabel;
}, (e) => { if (e.total) $('pcBtn').textContent = 'Loading forest… ' + Math.round(e.loaded / e.total * 100) + '%'; },
() => { $('pcBtn').textContent = 'The map could not load — reload the page'; });

function largestMesh(root) { let best = null, n = 0; root.traverse((o) => { if (o.isMesh && o.geometry.attributes.position.count > n) { n = o.geometry.attributes.position.count; best = o; } }); return best; }

// Rasterise the terrain once into a height grid so ground lookups are instant (good for VR).
function buildHeightGrid(mesh, cell) {
  const box = new THREE.Box3().setFromObject(mesh);
  const W = Math.ceil((box.max.x - box.min.x) / cell) + 1, D = Math.ceil((box.max.z - box.min.z) / cell) + 1;
  const h = new Float32Array(W * D).fill(-1e9);
  const g = mesh.geometry, pos = g.attributes.position, idx = g.index, m = mesh.matrixWorld;
  const a = new THREE.Vector3(), b2 = new THREE.Vector3(), c = new THREE.Vector3();
  const tri = idx ? idx.count / 3 : pos.count / 3;
  for (let t = 0; t < tri; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0).applyMatrix4(m); b2.fromBufferAttribute(pos, i1).applyMatrix4(m); c.fromBufferAttribute(pos, i2).applyMatrix4(m);
    const gx0 = Math.max(0, Math.floor((Math.min(a.x, b2.x, c.x) - box.min.x) / cell)), gx1 = Math.min(W - 1, Math.ceil((Math.max(a.x, b2.x, c.x) - box.min.x) / cell));
    const gz0 = Math.max(0, Math.floor((Math.min(a.z, b2.z, c.z) - box.min.z) / cell)), gz1 = Math.min(D - 1, Math.ceil((Math.max(a.z, b2.z, c.z) - box.min.z) / cell));
    const den = (b2.z - c.z) * (a.x - c.x) + (c.x - b2.x) * (a.z - c.z); if (Math.abs(den) < 1e-9) continue;
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
      const x = box.min.x + gx * cell, z = box.min.z + gz * cell;
      const w1 = ((b2.z - c.z) * (x - c.x) + (c.x - b2.x) * (z - c.z)) / den, w2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / den, w3 = 1 - w1 - w2;
      if (w1 < -1e-4 || w2 < -1e-4 || w3 < -1e-4) continue;
      const y = w1 * a.y + w2 * b2.y + w3 * c.y, k = gz * W + gx; if (y > h[k]) h[k] = y;
    }
  }
  for (let k = 0; k < h.length; k++) if (h[k] < -1e8) h[k] = 0;
  return (x, z) => {
    const fx = Math.min(W - 1.001, Math.max(0, (x - box.min.x) / cell)), fz = Math.min(D - 1.001, Math.max(0, (z - box.min.z) / cell));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * W + i;
    return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + W] * (1 - u) + h[k + W + 1] * u) * v;
  };
}

/* ---------- player state ---------- */
let mode = null, yaw = 0, pitch = 0, vy = 0, onGround = true;
function resetPlayer() { player.position.set(spawn.x, ground ? ground(spawn.x, spawn.z) : spawn.y, spawn.z); yaw = 0; pitch = 0; vy = 0; }
function collide(p) {
  for (const c of colliders) {
    const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
    if (d < c.r && d > 1e-4) { p.x = c.x + dx / d * c.r; p.z = c.z + dz / d * c.r; }
  }
  p.x = Math.min(bounds.x1, Math.max(bounds.x0, p.x)); p.z = Math.min(bounds.z1, Math.max(bounds.z0, p.z));
}

/* ---------- menu / starting ---------- */
function startPlay(m) {
  mode = m; $('menu').style.display = 'none'; $('cross').style.display = m === 'pc' ? 'block' : 'none';
  $('flyHelp').style.display = fly && m === 'pc' ? 'block' : 'none';
  toast(fly ? 'Fly Mode — explore the forest' : 'Welcome to the forest');
}
function showMenu() { mode = null; $('menu').style.display = 'flex'; $('cross').style.display = 'none'; $('flyHelp').style.display = 'none'; }

$('pcBtn').onclick = () => {
  startPlay('pc');
  const p = renderer.domElement.requestPointerLock && renderer.domElement.requestPointerLock();
  if (p && p.catch) p.catch(() => {});
};
renderer.domElement.addEventListener('click', () => { if (mode === 'pc' && document.pointerLockElement !== renderer.domElement) renderer.domElement.requestPointerLock(); });
document.addEventListener('pointerlockchange', () => { if (mode === 'pc' && !document.pointerLockElement) showMenu(); });
document.addEventListener('mousemove', (e) => {
  if (mode !== 'pc' || document.pointerLockElement !== renderer.domElement) return;
  yaw -= e.movementX * 0.0022; pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.0022));
});
const keys = new Set();
addEventListener('keydown', (e) => { keys.add(e.code); if (e.code === 'Space' && mode) e.preventDefault(); if (e.code === 'Space' && mode === 'pc' && !fly && onGround) { vy = 5.2; onGround = false; } });
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

// VR
const vrBtn = $('vrBtn');
if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    if (ok) { vrBtn.disabled = false; vrBtn.textContent = 'Play in VR'; }
    else { vrBtn.textContent = 'No VR headset found'; $('vrNote').textContent = 'Open this page in the Meta Quest browser to play in VR.'; }
  }).catch(() => { vrBtn.textContent = 'No VR headset found'; });
} else { vrBtn.textContent = 'No VR headset found'; $('vrNote').textContent = 'Open this page in the Meta Quest browser to play in VR.'; }
vrBtn.onclick = async () => {
  try {
    const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    await renderer.xr.setSession(s);
    camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0);
    startPlay('vr');
    s.addEventListener('end', () => { camera.position.set(0, 1.6, 0); showMenu(); });
  } catch (e) { $('vrNote').textContent = 'Could not start VR: ' + (e && e.message ? e.message : 'unknown error'); }
};
const ctrlFactory = new XRControllerModelFactory();
for (let i = 0; i < 2; i++) { const grip = renderer.xr.getControllerGrip(i); grip.add(ctrlFactory.createControllerModel(grip)); player.add(grip); }

/* ---------- loop ---------- */
const clock = new THREE.Clock(), fwd = new THREE.Vector3(), right = new THREE.Vector3(), q = new THREE.Quaternion();
let snapLatch = false;
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  if (mode === 'pc') {
    player.rotation.y = yaw; camera.rotation.set(pitch, 0, 0, 'YXZ');
    const k = (c) => (keys.has(c) ? 1 : 0), run = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const f = k('KeyW') - k('KeyS'), s = k('KeyD') - k('KeyA');
    if (fly) {
      const sp = run ? 30 : 12;
      camera.getWorldDirection(fwd); right.set(Math.cos(yaw), 0, -Math.sin(yaw));
      player.position.addScaledVector(fwd, f * sp * dt).addScaledVector(right, s * sp * dt);
      player.position.y += (k('Space') + k('KeyE') - k('ControlLeft') - k('KeyC')) * sp * dt;
      if (ground) player.position.y = Math.max(player.position.y, ground(player.position.x, player.position.z));
    } else {
      const sp = run ? 8 : 4.5, sy = Math.sin(yaw), cy = Math.cos(yaw);
      const len = Math.hypot(f, s) || 1;
      player.position.x += (-sy * f + cy * s) / len * sp * dt; player.position.z += (-cy * f - sy * s) / len * sp * dt;
      collide(player.position);
      vy -= 14 * dt; player.position.y += vy * dt;
      const g = ground ? ground(player.position.x, player.position.z) : 0;
      if (player.position.y <= g) { player.position.y = g; vy = 0; onGround = true; }
    }
  } else if (mode === 'vr') {
    const s = renderer.xr.getSession();
    let mx = 0, mz = 0, turn = 0, up = 0;
    if (s) for (const src of s.inputSources) {
      const gp = src.gamepad; if (!gp || gp.axes.length < 4) continue;
      if (src.handedness === 'left') { mx = gp.axes[2]; mz = gp.axes[3]; }
      if (src.handedness === 'right') { turn = gp.axes[2]; up = -gp.axes[3]; }
    }
    if (Math.abs(mx) < 0.15) mx = 0; if (Math.abs(mz) < 0.15) mz = 0;
    const xrCam = renderer.xr.getCamera(); xrCam.getWorldQuaternion(q);
    fwd.set(0, 0, -1).applyQuaternion(q); fwd.y = 0; fwd.normalize(); right.set(-fwd.z, 0, fwd.x);
    const sp = fly ? 10 : 3.2;
    player.position.addScaledVector(fwd, -mz * sp * dt).addScaledVector(right, mx * sp * dt);
    if (Math.abs(turn) > 0.7) { if (!snapLatch) { player.rotation.y -= Math.sign(turn) * Math.PI / 6; snapLatch = true; } } else if (Math.abs(turn) < 0.3) snapLatch = false;
    const g = ground ? ground(player.position.x, player.position.z) : 0;
    if (fly) { if (Math.abs(up) > 0.2 && Math.abs(turn) < 0.5) player.position.y += up * sp * dt; player.position.y = Math.max(player.position.y, g); }
    else { collide(player.position); player.position.y = g; }
  }
  renderer.render(scene, camera);
});
