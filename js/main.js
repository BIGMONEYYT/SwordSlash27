// SwordSlash 27 — VR sword fighting in the forest (multiplayer + training bots)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as models from './models.js';
import { createCombat } from './combat.js';
import { createBots } from './bots.js';
import { createNet } from './net.js';

const $ = (id) => document.getElementById(id);
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
                set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

// ---------- settings (saved) ----------
const S = Object.assign({ gfx: 'high', turn: 'snap', snapDeg: 30, hand: 'right', volume: 80, bots: 2 },
  (() => { try { return JSON.parse(store.get('ss27-settings', '{}')) || {}; } catch (e) { return {}; } })());
const saveSettings = () => store.set('ss27-settings', JSON.stringify(S));

/* ---------- renderer / scene ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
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

let envMap = null;
try { envMap = models.makeEnv(THREE, renderer); } catch (e) { console.error('env', e); }

// ---------- sound ----------
let AC = null, master = null;
function audioCtx() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.connect(AC.destination); } catch (e) { AC = null; } }
  if (master) master.gain.value = S.volume / 100;
  return AC;
}
// combat sounds go through `master` so the volume setting works
const combat = createCombat({ THREE, scene, getAudio: () => audioCtx(), getOutput: () => master });
try { combat.setListener && combat.setListener(camera); } catch (e) {}
function beep(f, dur, vol = 0.08) { const c = audioCtx(); if (!c) return; const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur); o.connect(g).connect(master); o.start(); o.stop(c.currentTime + dur); }

/* ---------- graphics setting ---------- */
let map = null;
function applyGfx() {
  const fast = S.gfx === 'fast';
  $('gfxBtn').textContent = fast ? 'Graphics: FAST ⚡' : 'Graphics: HIGH ✨';
  $('gfxBtn').classList.toggle('fast', fast);
  renderer.setPixelRatio(fast ? 1 : Math.min(devicePixelRatio, 1.5));
  if (renderer.xr.setFoveation) renderer.xr.setFoveation(fast ? 1 : 0.5);
  if (map) for (const n of ['Grass', 'Pebbles']) { const o = map.getObjectByName(n); if (o) o.visible = !fast; }
}
$('gfxBtn').onclick = () => { S.gfx = S.gfx === 'fast' ? 'high' : 'fast'; saveSettings(); applyGfx(); };
applyGfx();

let toastT;
function toast(t) { const el = $('toast'); el.textContent = t; el.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => (el.style.opacity = 0), 2500); wristMsg(t); }

/* ---------- map loading ---------- */
let ground = null, colliders = [], bounds = { x0: -49, x1: 49, z0: -49, z1: 49 }, spawn = new THREE.Vector3();
let mapReady = false;
new GLTFLoader().load('./forest.glb', (gltf) => {
  map = gltf.scene; scene.add(map);
  map.updateMatrixWorld(true);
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
  mapReady = true; updateVrButton();
}, (e) => { if (e.total) { $('vrNote').textContent = 'Loading forest… ' + Math.round(e.loaded / e.total * 100) + '%'; } },
() => { $('vrNote').textContent = 'The map could not load — reload the page'; });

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
const MAXHP = 100;
let hp = MAXHP, dead = 0, mode = null, snapLatch = false;
const myName = (() => { let n = store.get('ss27-name', ''); if (!/^Knight \d{4}$/.test(n)) { n = 'Knight ' + (1000 + Math.floor(Math.random() * 9000)); store.set('ss27-name', n); } return n; })();
function resetPlayer() { const g = ground ? ground(spawn.x, spawn.z) : spawn.y; player.position.set(spawn.x + (Math.random() - 0.5) * 3, g, spawn.z + (Math.random() - 0.5) * 3); hp = MAXHP; dead = 0; updateWrist(); }
function collide(p) {
  for (const c of colliders) {
    const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
    if (d < c.r && d > 1e-4) { p.x = c.x + dx / d * c.r; p.z = c.z + dz / d * c.r; }
  }
  p.x = Math.min(bounds.x1, Math.max(bounds.x0, p.x)); p.z = Math.min(bounds.z1, Math.max(bounds.z0, p.z));
}

/* ---------- controllers, sword, gauntlet ---------- */
const hands = [0, 1].map((i) => {
  const ray = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i);
  player.add(ray); player.add(grip);
  const o = { i, ray, grip, src: null, hand: null, btn: {}, laser: null };
  ray.addEventListener('connected', (e) => { o.src = e.data; o.hand = e.data.handedness; attachHands(); });
  ray.addEventListener('disconnected', () => { o.src = null; o.hand = null; attachHands(); });
  ray.addEventListener('selectstart', () => menuClick(o));
  const laser = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: 0xffe08a }));
  laser.visible = false; ray.add(laser); o.laser = laser;
  return o;
});
const swordHandName = () => (S.hand === 'left' ? 'left' : 'right');
const otherHandName = () => (S.hand === 'left' ? 'right' : 'left');
const handOf = (name) => hands.find((h) => h.hand === name) || null;

// my sword: a holder follows the grip; blocking can turn it so it rests on the other blade
const swordHolder = new THREE.Group(); scene.add(swordHolder);
const mySword = models.buildSword(THREE, { envMap, quality: S.gfx === 'fast' ? 'fast' : 'high' });
swordHolder.add(mySword.group);
swordHolder.visible = false;
const gauntlet = new THREE.Group();
{
  const metal = new THREE.MeshStandardMaterial({ color: 0xc8cdd4, metalness: 0.85, roughness: 0.3, envMap });
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.11), metal); hand.position.z = -0.02; gauntlet.add(hand);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.052, 0.09, 12), metal); cuff.rotation.x = Math.PI / 2; cuff.position.z = 0.08; gauntlet.add(cuff);
}
function attachHands() { const off = handOf(otherHandName()); if (gauntlet.parent) gauntlet.parent.remove(gauntlet); if (off) off.grip.add(gauntlet); }

const SWORD_TILT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -1.22);
const SWORD_TILT_INV = SWORD_TILT.clone().invert();
const hPos = new THREE.Vector3(), hQuat = new THREE.Quaternion(), swQ = new THREE.Quaternion(), hScl = new THREE.Vector3();
const myBase = new THREE.Vector3(), myTip = new THREE.Vector3(), prevTip = new THREE.Vector3(), tipVel = new THREE.Vector3();
let havePrev = false, blockedUntil = 0, T = 0;
const v1 = new THREE.Vector3();

/* ---------- multiplayer: other knights ---------- */
const net = createNet({ prefix: 'ss27forest-bigmoneyyt', maxPlayers: 20 });
const remotes = new Map();   // id -> other player
function tintFor(id) { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return '#' + new THREE.Color().setHSL((h % 360) / 360, 0.6, 0.45).getHexString(); }
function remoteOf(id, state) {
  let r = remotes.get(id);
  if (r) return r;
  let knight = null, sword = null;
  try {
    knight = models.createKnight(THREE, { envMap, quality: S.gfx === 'fast' ? 'fast' : 'high', tint: tintFor(id) });
    scene.add(knight.group);
    sword = models.buildSword(THREE, { envMap, quality: 'fast' });
    knight.swordMount.add(sword.group);
  } catch (e) { console.error('remote knight', e); }
  r = { id, knight, sword, base: new THREE.Vector3(), tip: new THREE.Vector3(), prevTip: new THREE.Vector3(), vel: new THREE.Vector3(),
    h: new THREE.Vector3(), hq: new THREE.Quaternion(), l: new THREE.Vector3(), r: new THREE.Vector3(), rq: new THREE.Quaternion(), has: false,
    fx: combat.swordFX('p-' + id), hitCd: 0, label: nameTag(state && state.name) };
  if (knight) scene.add(r.label);
  remotes.set(id, r);
  return r;
}
function nameTag(name) {
  const safe = /^Knight \d{4}$/.test(String(name)) ? String(name) : 'Knight';
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, 8, 256, 48); g.fillStyle = '#fff'; g.font = 'bold 30px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(safe, 128, 33);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })); sp.scale.set(0.8, 0.2, 1); return sp;
}
function dropRemote(id) {
  const r = remotes.get(id); if (!r) return;
  try { r.knight && r.knight.dispose(); r.sword && r.sword.dispose(); } catch (e) {}
  if (r.knight) scene.remove(r.knight.group);
  scene.remove(r.label); r.label.material.map.dispose(); r.label.material.dispose();
  remotes.delete(id);
}
net.on('leave', (id) => dropRemote(id));
const tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3();
function updateRemotes(dt) {
  const k = Math.min(1, dt * 14);
  for (const [id, o] of net.others) {
    const s = o && o.state; if (!s || s.map !== 'forest' || !Array.isArray(s.h) || !Array.isArray(s.hq) || !Array.isArray(s.r) || !Array.isArray(s.rq)) continue;
    const r = remoteOf(id, s); if (!r.knight) continue;
    tmpV.fromArray(s.h);
    if (!r.has || r.h.distanceTo(tmpV) > 3) { r.h.copy(tmpV); r.hq.fromArray(s.hq); r.r.fromArray(s.r); r.rq.fromArray(s.rq); if (Array.isArray(s.l)) r.l.fromArray(s.l); r.tip.set(0, 0, 0); r.has = true; }
    const prevX = r.h.x, prevZ = r.h.z;
    r.h.lerp(tmpV, k); r.hq.slerp(tmpQ.fromArray(s.hq), k);
    r.r.lerp(tmpV.fromArray(s.r), k); r.rq.slerp(tmpQ.fromArray(s.rq), k);
    if (Array.isArray(s.l)) r.l.lerp(tmpV.fromArray(s.l), k);
    const moving = Math.hypot(r.h.x - prevX, r.h.z - prevZ) / Math.max(dt, 1e-3);
    const visible = !s.dead;
    r.knight.setVisible ? r.knight.setVisible(visible) : (r.knight.group.visible = visible);
    r.label.visible = visible; r.label.position.set(r.h.x, r.h.y + 0.45, r.h.z);
    try { r.knight.setPose({ head: { pos: r.h, quat: r.hq }, left: Array.isArray(s.l) ? { pos: r.l, quat: r.hq } : null, right: { pos: r.r, quat: r.rq }, dt, moving }); } catch (e) {}
    // their blade in the world (same hand convention as mine)
    swQ.copy(r.rq).multiply(SWORD_TILT);
    r.base.set(0, mySword.base, 0).applyQuaternion(swQ).add(r.r);
    r.prevTip.copy(r.tip.lengthSq() ? r.tip : r.base);
    r.tip.set(0, mySword.tip, 0).applyQuaternion(swQ).add(r.r);
    r.vel.subVectors(r.tip, r.prevTip).divideScalar(Math.max(dt, 1e-3));
    r.visible = visible;
    r.fx.update(r.base, r.tip, dt);
    r.hitCd -= dt;
  }
  for (const id of [...remotes.keys()]) if (!net.others.has(id)) dropRemote(id);
}
// someone hit me / their sword clashed with mine
net.on('hit', (d, from) => {
  if (!d || training || dead > 0) return;
  const r = remotes.get(from); if (!r || !r.has || r.h.distanceTo(head()) > 4) return;   // must really be next to me
  takeDamage(Math.max(0, Math.min(40, +d.dmg || 0)), d.p);
});
net.on('clash', (d) => { if (d && Array.isArray(d.p) && !training) combat.clash(v1.fromArray(d.p), Math.min(1, +d.s || 0.6)); });

/* ---------- training: a private session on the same map, with bots that fight back ---------- */
let training = false, bots = null;
function getBots() {
  if (!bots) bots = createBots({ THREE, scene, models, combat, envMap, ground: (x, z) => (ground ? ground(x, z) : 0), colliders, bounds });
  return bots;
}
function startTraining() {
  if (training) return;
  training = true;
  try { net.leave(); } catch (e) {}
  for (const id of [...remotes.keys()]) dropRemote(id);
  resetPlayer();
  try { getBots().spawn(S.bots, player.position); } catch (e) { console.error(e); }
  toast('Training: the bots will fight back!');
}
function stopTraining() {
  if (!training) return;
  training = false;
  try { bots && bots.clear(); } catch (e) {}
  resetPlayer();
  try { net.goPublic(); } catch (e) {}
  toast('Back in the public server');
}

/* ---------- health ---------- */
const flash = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 10), new THREE.MeshBasicMaterial({ color: 0xff0000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
flash.renderOrder = 999; flash.visible = false; camera.add(flash);
let flashT = 0;
const headV = new THREE.Vector3();
function head() { camera.getWorldPosition(headV); return headV; }
function takeDamage(dmg, p) {
  if (dead > 0) return;
  hp -= dmg; flashT = 0.45; buzz('left', 0.6, 120); buzz('right', 0.6, 120);
  if (hp <= 0) { hp = 0; dead = 3; toast('You were knocked out!'); beep(180, 0.6, 0.12); }
  updateWrist();
}
function buzz(handName, v, ms) {
  const s = renderer.xr.getSession(); if (!s) return;
  for (const src of s.inputSources) if (src.handedness === handName) { try { src.gamepad?.hapticActuators?.[0]?.pulse(v, ms); } catch (e) {} }
}

/* ---------- wrist display (health + messages) on the other hand ---------- */
const wristC = document.createElement('canvas'); wristC.width = 512; wristC.height = 192;
const wristTex = new THREE.CanvasTexture(wristC); wristTex.colorSpace = THREE.SRGBColorSpace;
const wrist = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.06), new THREE.MeshBasicMaterial({ map: wristTex, transparent: true, depthWrite: false }));
wrist.position.set(0, 0.045, 0.06); wrist.rotation.x = -Math.PI / 2 + 0.5; gauntlet.add(wrist);
let wristText = '', wristT = 0;
function wristMsg(t) { wristText = t; wristT = 3; updateWrist(); }
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function updateWrist() {
  const g = wristC.getContext('2d'); g.clearRect(0, 0, 512, 192);
  g.fillStyle = 'rgba(15,18,28,0.85)'; rr(g, 4, 4, 504, 184, 26); g.fill();
  g.fillStyle = '#2a0e10'; rr(g, 24, 22, 464, 44, 20); g.fill();
  g.fillStyle = hp > 30 ? '#e8414a' : '#ff8a1f'; rr(g, 24, 22, Math.max(40, 464 * hp / MAXHP), 44, 20); g.fill();
  g.fillStyle = '#fff'; g.font = 'bold 30px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(dead > 0 ? 'KNOCKED OUT' : `${Math.ceil(hp)} / ${MAXHP}`, 256, 45);
  g.font = 'bold 26px system-ui,sans-serif'; g.fillStyle = wristT > 0 ? '#ffe9a8' : '#9fb0cc';
  g.fillText(wristT > 0 ? wristText : training ? 'TRAINING · Y = menu' : `${netLabel()} · Y = menu`, 256, 120);
  wristTex.needsUpdate = true;
}
function netLabel() { try { const s = net.status; return s.kind === 'offline' ? 'Offline' : `${s.label}${s.count ? ` (${s.count})` : ''}`; } catch (e) { return ''; } }
net.on('status', () => updateWrist());

/* ---------- the left-hand menu: opens where you are, stays there; press again to hide ---------- */
const menuC = document.createElement('canvas'); menuC.width = 768; menuC.height = 640;
const menuTex = new THREE.CanvasTexture(menuC); menuTex.colorSpace = THREE.SRGBColorSpace;
const menu = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.6), new THREE.MeshBasicMaterial({ map: menuTex, transparent: true }));
menu.visible = false; scene.add(menu);
let page = 'main', hover = -1;
const BTN = (x, y, w, h, label, act, color) => ({ x, y, w, h, label, act, color });
function buttons() {
  if (page === 'main') return [
    training ? BTN(84, 140, 600, 110, '⚔ LEAVE TRAINING', stopTraining, '#5a3a22') : BTN(84, 140, 600, 110, '⚔ TRAINING (bots)', startTraining, '#8a1f1f'),
    BTN(84, 280, 600, 110, '⚙ SETTINGS', () => { page = 'settings'; }, '#2f4f8a'),
    BTN(84, 420, 600, 100, 'CLOSE', () => toggleMenu(false), '#3a3a3a'),
  ];
  const row = (y, label, val, act) => BTN(60, y, 648, 66, `${label}:  ${val}`, act, '#46291a');
  return [
    row(104, 'Graphics', S.gfx === 'fast' ? 'FAST' : 'HIGH', () => { S.gfx = S.gfx === 'fast' ? 'high' : 'fast'; applyGfx(); }),
    row(180, 'Turning', S.turn === 'snap' ? 'SNAP' : 'SMOOTH', () => { S.turn = S.turn === 'snap' ? 'smooth' : 'snap'; }),
    row(256, 'Snap angle', `${S.snapDeg}°`, () => { S.snapDeg = S.snapDeg === 30 ? 45 : S.snapDeg === 45 ? 15 : 30; }),
    row(332, 'Sword hand', S.hand === 'left' ? 'LEFT' : 'RIGHT', () => { S.hand = S.hand === 'left' ? 'right' : 'left'; attachHands(); havePrev = false; }),
    row(408, 'Volume', `${S.volume}%`, () => { S.volume = (S.volume + 20) % 120; audioCtx(); }),
    row(484, 'Training bots', `${S.bots}`, () => { S.bots = S.bots % 4 + 1; }),
    BTN(250, 564, 268, 56, '◀ BACK', () => { page = 'main'; }, '#3a3a3a'),
  ];
}
function drawMenu() {
  const g = menuC.getContext('2d'); g.clearRect(0, 0, 768, 640);
  g.fillStyle = 'rgba(20,24,38,0.94)'; rr(g, 4, 4, 760, 632, 32); g.fill();
  g.strokeStyle = 'rgba(255,214,120,0.6)'; g.lineWidth = 4; g.stroke();
  g.fillStyle = '#ffcc33'; g.font = 'bold 54px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(page === 'main' ? 'MENU' : 'SETTINGS', 384, 58);
  buttons().forEach((b, i) => {
    g.fillStyle = hover === i ? '#c8893f' : b.color; rr(g, b.x, b.y, b.w, b.h, 18); g.fill();
    if (hover === i) { g.strokeStyle = '#ffd27a'; g.lineWidth = 4; g.stroke(); }
    g.fillStyle = '#fff'; g.font = `bold ${b.h > 80 ? 44 : 30}px system-ui,sans-serif`; g.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 2);
  });
  menuTex.needsUpdate = true;
}
function toggleMenu(show = !menu.visible) {
  if (show) {
    // placed once, in front of your face — it stays there until you close it
    const h = head(); camera.getWorldDirection(v1); v1.y = 0; if (v1.lengthSq() < 1e-6) v1.set(0, 0, -1); v1.normalize();
    menu.position.copy(h).addScaledVector(v1, 0.75); menu.position.y = h.y - 0.1;
    menu.lookAt(h.x, menu.position.y, h.z);
    page = 'main'; hover = -1; drawMenu();
  }
  menu.visible = show; beep(show ? 880 : 520, 0.06);
  for (const o of hands) o.laser.visible = false;
}
const ray = new THREE.Raycaster();
function menuHit(o) {
  o.ray.updateMatrixWorld(true);
  ray.ray.origin.setFromMatrixPosition(o.ray.matrixWorld);
  ray.ray.direction.set(0, 0, -1).transformDirection(o.ray.matrixWorld);
  const hit = ray.intersectObject(menu, false)[0]; if (!hit) return { i: -1, d: 0 };
  const px = hit.uv.x * 768, py = (1 - hit.uv.y) * 640;
  return { i: buttons().findIndex((b) => px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h), d: hit.distance };
}
function menuClick(o) {
  if (!menu.visible) return;
  const { i } = menuHit(o); const b = buttons()[i]; if (!b) return;
  b.act(); saveSettings(); beep(700, 0.05); buzz(o.hand, 0.3, 30); if (menu.visible) drawMenu(); updateWrist();
}
function updateMenuPointer() {
  let h = -1;
  for (const o of hands) {
    if (!o.src || !menu.visible) { o.laser.visible = false; continue; }
    const r = menuHit(o); o.laser.visible = r.d > 0; o.laser.scale.z = r.d > 0 ? r.d : 1;
    if (r.i >= 0) h = r.i;
  }
  if (h !== hover) { hover = h; drawMenu(); }
}

/* ---------- 2D page: VR only ---------- */
let vrOK = false;
function updateVrButton() {
  if (!vrOK) return;
  $('vrBtn').disabled = !mapReady; $('vrBtn').textContent = mapReady ? 'PLAY IN VR' : 'Loading forest…';
  if (mapReady) $('vrNote').textContent = '';
}
const needVR = () => { $('vrBtn').textContent = 'VR headset needed'; $('vrNote').textContent = 'SwordSlash 27 is a VR game — open this page in the Meta Quest browser.'; };
if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => { vrOK = ok; if (ok) updateVrButton(); else needVR(); }).catch(needVR);
} else needVR();
$('vrBtn').onclick = async () => {
  audioCtx(); if (AC && AC.state === 'suspended') AC.resume();
  try {
    const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
    await renderer.xr.setSession(s);
    camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0);
    mode = 'vr'; $('menu').style.display = 'none';
    havePrev = false; updateWrist();
    if (!training) { try { net.start(); } catch (e) {} }
    s.addEventListener('end', () => { mode = null; swordHolder.visible = false; menu.visible = false; camera.position.set(0, 1.6, 0); $('menu').style.display = 'flex'; if (training) stopTraining(); });
  } catch (e) { $('vrNote').textContent = 'Could not start VR: ' + (e && e.message ? e.message : 'unknown error'); }
};

/* ---------- my sword each frame: follow the hand, get blocked by other blades, hit things ---------- */
const others = [];
const mySwordFX = combat.swordFX('me');
function updateMySword(dt) {
  const h = handOf(swordHandName());
  if (!h || !h.src || dead > 0) { swordHolder.visible = false; havePrev = false; return; }
  swordHolder.visible = true;
  h.grip.updateMatrixWorld(true);
  h.grip.matrixWorld.decompose(hPos, hQuat, hScl);
  swQ.copy(hQuat).multiply(SWORD_TILT);
  myBase.set(0, mySword.base, 0).applyQuaternion(swQ).add(hPos);
  myTip.set(0, mySword.tip, 0).applyQuaternion(swQ).add(hPos);
  if (!havePrev) { prevTip.copy(myTip); havePrev = true; }
  // the other blades nearby: players (public server) or bots (training)
  others.length = 0;
  if (training && bots) { for (const b of bots.blades()) others.push(b); }
  else for (const r of remotes.values()) if (r.has && r.visible) others.push({ id: 'p-' + r.id, base: r.base, tip: r.tip, vel: r.vel });
  tipVel.subVectors(myTip, prevTip).divideScalar(Math.max(dt, 1e-3));
  let res = null;
  try { res = combat.resolveBlade({ id: 'me', hand: { pos: hPos, quat: hQuat }, base: myBase, tip: myTip, others, dt, selfVel: tipVel }); } catch (e) { res = null; }
  swordHolder.position.copy(hPos);
  if (res && res.quat) swordHolder.quaternion.copy(res.quat); else swordHolder.quaternion.copy(swQ);
  if (res && res.base && res.tip) { myBase.copy(res.base); myTip.copy(res.tip); }
  tipVel.subVectors(myTip, prevTip).divideScalar(Math.max(dt, 1e-3));
  if (res && res.contact) {
    // combat already made the sparks + clang/clink; here: rumble, tell the bot / the other player
    const c = res.contact; blockedUntil = T + 0.35;
    if (c.fresh) {
      buzz(swordHandName(), c.clash ? 1 : 0.6, c.clash ? 90 : 40);
      if (c.clash && !training) { try { net.send('clash', { p: [r2(c.point.x), r2(c.point.y), r2(c.point.z)], s: r2(c.strength) }); } catch (e) {} }
      if (training && bots) { try { bots.notifyBlocked(c.id); } catch (e) {} }
    } else buzz(swordHandName(), 0.15, 15);
  }
  mySwordFX.update(myBase, myTip, dt);
  prevTip.copy(myTip);
  // hits on bodies (not if your swing was just blocked)
  if (T < blockedUntil || tipVel.length() < 1.8) return;
  const blade = { id: 'me', base: myBase, tip: myTip, vel: tipVel };
  if (training && bots) {
    let r = null; try { r = bots.playerSwordHit(blade); } catch (e) {}
    if (r) { combat.hit(r.point, '#ffffff'); buzz(swordHandName(), 0.8, 60); }
  } else {
    for (const r of remotes.values()) {
      if (!r.knight || !r.visible || r.hitCd > 0) continue;
      let hit = null; try { hit = combat.bodyHit(blade, r.knight.capsules()); } catch (e) {}
      if (!hit) continue;
      r.hitCd = 0.5;
      const dmg = Math.round(Math.min(30, 6 + hit.speed * 2.2) * (hit.part === 'head' ? 1.3 : 1));
      try { net.sendTo(r.id, 'hit', { dmg, p: [r2(hit.point.x), r2(hit.point.y), r2(hit.point.z)] }); } catch (e) {}
      combat.hit(hit.point, '#ffffff'); try { r.knight.flash('#ffffff'); } catch (e) {}
      buzz(swordHandName(), 0.8, 60);
    }
  }
}

/* ---------- send my pose to the others ---------- */
const r2 = (v) => Math.round(v * 100) / 100;
const _p = new THREE.Vector3(), _q = new THREE.Quaternion();
function sendState() {
  if (training) return;
  camera.getWorldPosition(_p); camera.getWorldQuaternion(_q);
  const st = { map: 'forest', name: myName, h: [r2(_p.x), r2(_p.y), r2(_p.z)], hq: [r2(_q.x), r2(_q.y), r2(_q.z), r2(_q.w)], dead: dead > 0 ? 1 : 0 };
  const sh = handOf(swordHandName()), oh = handOf(otherHandName());
  if (sh && sh.src) { st.r = [r2(hPos.x), r2(hPos.y), r2(hPos.z)]; _q.copy(swordHolder.quaternion).multiply(SWORD_TILT_INV); st.rq = [r2(_q.x), r2(_q.y), r2(_q.z), r2(_q.w)]; }
  if (oh && oh.src) { oh.grip.getWorldPosition(_p); st.l = [r2(_p.x), r2(_p.y), r2(_p.z)]; }
  try { net.setMyState(st); } catch (e) {}
}

// my body, for bot hits: a head capsule and a torso capsule under the headset
const capHead = { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.14, part: 'head' }, capBody = { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.22, part: 'torso' };
const capList = [capHead, capBody];
function playerCapsules() {
  const h = head();
  capHead.a.set(h.x, h.y - 0.08, h.z); capHead.b.set(h.x, h.y + 0.1, h.z);
  capBody.a.set(h.x, h.y - 0.25, h.z); capBody.b.set(h.x, Math.max(h.y - 1.0, player.position.y + 0.5), h.z);
  return capList;
}
const botPlayer = { head: { pos: new THREE.Vector3(), quat: new THREE.Quaternion() }, blade: { base: myBase, tip: myTip, vel: tipVel }, capsules: capList, alive: true };

/* ---------- loop ---------- */
const clock = new THREE.Clock(), fwd = new THREE.Vector3(), right = new THREE.Vector3(), q = new THREE.Quaternion();
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  T += dt;
  if (mode === 'vr') {
    const s = renderer.xr.getSession();
    let mx = 0, mz = 0, turn = 0;
    if (s) for (const src of s.inputSources) {
      const gp = src.gamepad; if (!gp || gp.axes.length < 4) continue;
      if (src.handedness === 'left') { mx = gp.axes[2]; mz = gp.axes[3]; }
      if (src.handedness === 'right') turn = gp.axes[2];
      // menu: the left controller's menu button if the headset passes it to games, otherwise Y
      if (src.handedness === 'left') {
        const o = hands.find((h) => h.src === src);
        if (o) { const pressed = gp.buttons.some((b, i) => i >= 5 && b && b.pressed); if (pressed && !o.btn.menu) toggleMenu(); o.btn.menu = pressed; }
      }
    }
    if (dead > 0) mx = mz = 0;
    if (Math.abs(mx) < 0.15) mx = 0; if (Math.abs(mz) < 0.15) mz = 0;
    const xrCam = renderer.xr.getCamera(); xrCam.getWorldQuaternion(q);
    fwd.set(0, 0, -1).applyQuaternion(q); fwd.y = 0; fwd.normalize(); right.set(-fwd.z, 0, fwd.x);
    player.position.addScaledVector(fwd, -mz * 3.2 * dt).addScaledVector(right, mx * 3.2 * dt);
    if (S.turn === 'snap') {
      if (Math.abs(turn) > 0.7) { if (!snapLatch) { player.rotation.y -= Math.sign(turn) * S.snapDeg * Math.PI / 180; snapLatch = true; } } else if (Math.abs(turn) < 0.3) snapLatch = false;
    } else if (Math.abs(turn) > 0.2) player.rotation.y -= Math.sign(turn) * (Math.abs(turn) - 0.2) / 0.8 * 2.2 * dt;
    collide(player.position);
    player.position.y = ground ? ground(player.position.x, player.position.z) : 0;
    if (dead > 0) { dead -= dt; if (dead <= 0) { resetPlayer(); toast('Back in the fight!'); } }
    updateMySword(dt);
    updateMenuPointer();
    if (training && bots) {
      botPlayer.head.pos.copy(head()); camera.getWorldQuaternion(botPlayer.head.quat);
      playerCapsules(); botPlayer.alive = dead <= 0;
      let ev = [];
      try { ev = bots.update(dt, botPlayer) || []; } catch (e) { console.error(e); }
      for (const e of ev) if (e.type === 'hitPlayer') takeDamage(Math.max(0, Math.min(40, e.dmg || 10)), null);
    } else updateRemotes(dt);
    sendState();
    if (wristT > 0) { wristT -= dt; if (wristT <= 0) updateWrist(); }
  }
  if (flashT > 0) flashT -= dt;
  flash.material.opacity = Math.max(0, flashT) * 0.6; flash.visible = flashT > 0;
  combat.update(dt);
  renderer.render(scene, camera);
});
