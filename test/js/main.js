// SwordSlash 27 — VR (Meta Quest) skeleton sword fighting on the sunset hill.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createWorld } from './world.js';
import { createSkeleton, handGeometry, skeletonMaterials, stepPieces, DIM } from './skeleton.js';

/* ---------------- renderer / scene ---------------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.8;   // same look as the photo
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.03, 400);
camera.position.set(0, 1.6, 0);
const rig = new THREE.Group(); rig.add(camera); scene.add(rig);
const world = createWorld({ renderer, scene });
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

/* ---------------- sword model ---------------- */
// saber.glb: handle along +Y from -0.10 (pommel) to 0.04, guard ~0.05-0.11, blade 0.12 .. 0.84. Thin along X, knuckle-bow side = -Z.
const SABER = { handle: -0.02, base: 0.13, tip: 0.84 };
let saberTemplate = null;
const saberReady = new Promise((res) => new GLTFLoader().load('./assets/saber.glb', (g) => {
  saberTemplate = g.scene; saberTemplate.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.material.envMapIntensity = 1.2; } }); res();
}, undefined, () => res()));

// how a sword sits in a fist, in the hand's own frame (hand: fingers -Y, palm +Z; right hand thumb -X)
const HANDLE_IN_HAND = new THREE.Vector3(0, -0.09, 0.026);
const SABER_IN_HAND_Q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(
  0, -1, 0, 0,
  0, 0, 1, 0,
  -1, 0, 0, 0,
  0, 0, 0, 1));   // saber +Y -> hand -X (out past the index finger), knuckle bow -> knuckles
function armHand(handMesh) {
  if (!saberTemplate) return null;
  const s = saberTemplate.clone(); s.quaternion.copy(SABER_IN_HAND_Q);
  s.position.copy(HANDLE_IN_HAND).sub(new THREE.Vector3(0, SABER.handle, 0).applyQuaternion(SABER_IN_HAND_Q));
  handMesh.add(s); return s;
}
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion();
function bladeOf(saber, base, tip) {
  saber.updateWorldMatrix(true, false);
  base.set(0, SABER.base, 0).applyMatrix4(saber.matrixWorld); tip.set(0, SABER.tip, 0).applyMatrix4(saber.matrixWorld);
}

/* ---------------- controllers + my bony hands ---------------- */
const M = skeletonMaterials();
const grips = {};   // 'left' | 'right' -> { grip, src }
for (let i = 0; i < 2; i++) {
  const grip = renderer.xr.getControllerGrip(i); rig.add(grip);
  grip.addEventListener('connected', (e) => { const h = e.data.handedness; if (h === 'left' || h === 'right') { grips[h] = { grip, src: e.data }; attachHands(); } });
  grip.addEventListener('disconnected', () => { for (const k in grips) if (grips[k].grip === grip) delete grips[k]; });
}
function basisQ(X, Y, Z) { return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z)); }
// right fist around the handle; the controller's handle axis is tilted ~20° up from -Z
const BLADE_DIR = new THREE.Vector3(0, 0.34, -0.94).normalize();
const RIGHT_HAND_Q = (() => { const X = BLADE_DIR.clone().negate(), Z = new THREE.Vector3(-1, 0, 0); const Y = new THREE.Vector3().crossVectors(Z, X); return basisQ(X, Y, Z); })();
const LEFT_HAND_Q = (() => { const Z = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 0.4, 0.92).normalize(); const X = new THREE.Vector3().crossVectors(Y, Z); return basisQ(X, Y, Z); })();
const myRightHand = new THREE.Mesh(handGeometry(-1, 0.85), M.bone);
myRightHand.quaternion.copy(RIGHT_HAND_Q); myRightHand.position.copy(HANDLE_IN_HAND).applyQuaternion(RIGHT_HAND_Q).negate();
const myLeftHand = new THREE.Mesh(handGeometry(1, 0.45), M.bone);
myLeftHand.quaternion.copy(LEFT_HAND_Q); myLeftHand.position.set(0, -0.01, 0.06);
for (const h of [myRightHand, myLeftHand]) h.castShadow = true;
let mySaber = null;
saberReady.then(() => { mySaber = armHand(myRightHand); });
function attachHands() {
  if (grips.right) grips.right.grip.add(myRightHand);
  if (grips.left) grips.left.grip.add(myLeftHand);
}
const WRIST_R = new THREE.Vector3(0, 0, 0).applyQuaternion(RIGHT_HAND_Q).add(myRightHand.position);   // hand origin = wrist
const WRIST_L = myLeftHand.position.clone();

// wrist display: HP + kills
const hudCanvas = document.createElement('canvas'); hudCanvas.width = 256; hudCanvas.height = 96;
const hudTex = new THREE.CanvasTexture(hudCanvas); hudTex.colorSpace = THREE.SRGBColorSpace;
const hud = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.0375), new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, toneMapped: false, side: THREE.DoubleSide }));
hud.scale.x = -1;
hud.position.set(0.035, 0.02, 0.09); hud.rotation.set(-0.9, 1.25, 0.9); myLeftHand.add(hud);
function drawHud() {
  const g = hudCanvas.getContext('2d'); g.clearRect(0, 0, 256, 96);
  g.fillStyle = 'rgba(20,12,8,0.7)'; g.beginPath(); g.roundRect(0, 0, 256, 96, 14); g.fill();
  g.fillStyle = '#3a1a14'; g.fillRect(14, 14, 228, 26); g.fillStyle = hp > 35 ? '#d8cdb0' : '#e0533a'; g.fillRect(14, 14, 228 * Math.max(0, hp) / 100, 26);
  g.fillStyle = '#f0e6cc'; g.font = 'bold 34px system-ui,sans-serif'; g.fillText('Kills ' + kills, 16, 82);
  hudTex.needsUpdate = true;
}

/* ---------------- my skeleton body ---------------- */
const me = createSkeleton({ withSkull: false, withHands: false });
me.joints.neckMesh.visible = false;
scene.add(me.root);
let bodyYaw = 0;
const ikA = new THREE.Vector3(), ikB = new THREE.Vector3(), ikC = new THREE.Vector3(), ikE = new THREE.Vector3(), pole = new THREE.Vector3(), DOWN = new THREE.Vector3(0, -1, 0);
const pq = new THREE.Quaternion(), wq = new THREE.Quaternion();
function aimJoint(j, dir) {   // point the joint's -Y at dir (world)
  wq.setFromUnitVectors(DOWN, dir); j.parent.getWorldQuaternion(pq); j.quaternion.copy(pq.invert().multiply(wq)); j.updateMatrixWorld(true);
}
function armIK(side, wristWorld, scale) {
  const sh = me.joints['sh' + side], el = me.joints['el' + side];
  sh.getWorldPosition(ikA); ikC.copy(wristWorld);
  const a = DIM.upper * scale, b = DIM.fore * scale;
  const d = Math.min(ikA.distanceTo(ikC), a + b - 1e-4), dir = _v.subVectors(ikC, ikA).normalize();
  // elbow drops down, out and back
  pole.set(side === 'L' ? 0.5 : -0.5, -1, -0.35).applyAxisAngle(THREE.Object3D.DEFAULT_UP, bodyYaw); pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  const x = (a * a - b * b + d * d) / (2 * d), hgt = Math.sqrt(Math.max(0, a * a - x * x));
  ikE.copy(ikA).addScaledVector(dir, x).addScaledVector(pole, hgt);
  aimJoint(sh, _v2.subVectors(ikE, ikA).normalize());
  aimJoint(el, _v2.subVectors(ikC, ikE).normalize());
}

/* ---------------- audio ---------------- */
let AC = null, master = null;
function audio() {
  if (AC) return AC;
  try { AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = 0.8; master.connect(AC.destination); } catch (e) { AC = null; }
  return AC;
}
let noiseBuf = null;
function noise() { if (!noiseBuf) { noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } const s = AC.createBufferSource(); s.buffer = noiseBuf; return s; }
function volAt(pos) { const d = pos ? pos.distanceTo(headPos) : 0; return 1 / (1 + d * 0.35); }
function sClang(pos, k = 1) {
  if (!audio()) return; const t = AC.currentTime, v = volAt(pos) * Math.min(1, 0.35 + 0.65 * k);
  for (const f of [1180, 1730, 2630, 3910]) { const o = AC.createOscillator(), g = AC.createGain(); o.type = 'sine'; o.frequency.value = f * (0.97 + Math.random() * 0.06); g.gain.setValueAtTime(0.18 * v, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.5 + Math.random() * 0.4); o.connect(g).connect(master); o.start(t); o.stop(t + 1); }
  const n = noise(), bp = AC.createBiquadFilter(), g = AC.createGain(); bp.type = 'highpass'; bp.frequency.value = 2500; g.gain.setValueAtTime(0.5 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.08); n.connect(bp).connect(g).connect(master); n.start(t); n.stop(t + 0.1);
}
function sBone(pos, k = 1) {   // dry crack of a blade on bone
  if (!audio()) return; const t = AC.currentTime, v = volAt(pos);
  for (let i = 0; i < 2; i++) { const n = noise(), bp = AC.createBiquadFilter(), g = AC.createGain(); bp.type = 'bandpass'; bp.frequency.value = 900 + Math.random() * 1400; bp.Q.value = 3; const tt = t + i * 0.025; g.gain.setValueAtTime(0.9 * v * k, tt); g.gain.exponentialRampToValueAtTime(0.001, tt + 0.07); n.connect(bp).connect(g).connect(master); n.start(tt); n.stop(tt + 0.08); }
  const o = AC.createOscillator(), g = AC.createGain(); o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.12); g.gain.setValueAtTime(0.4 * v * k, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.14); o.connect(g).connect(master); o.start(t); o.stop(t + 0.15);
}
function sRattle(pos) {   // bones clattering to the ground
  if (!audio()) return; const t = AC.currentTime, v = volAt(pos);
  for (let i = 0; i < 26; i++) { const n = noise(), bp = AC.createBiquadFilter(), g = AC.createGain(); bp.type = 'bandpass'; bp.frequency.value = 1200 + Math.random() * 2600; bp.Q.value = 6; const tt = t + 0.05 + Math.random() * 0.9 * Math.random(); g.gain.setValueAtTime(0.35 * v, tt); g.gain.exponentialRampToValueAtTime(0.001, tt + 0.04); n.connect(bp).connect(g).connect(master); n.start(tt); n.stop(tt + 0.05); }
}
function sWhoosh(pos, k) {
  if (!audio()) return; const t = AC.currentTime, v = volAt(pos) * Math.min(1, k);
  const n = noise(), bp = AC.createBiquadFilter(), g = AC.createGain(); bp.type = 'bandpass'; bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(1800, t + 0.12); bp.frequency.exponentialRampToValueAtTime(400, t + 0.3);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5 * v, t + 0.07); g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
  n.connect(bp).connect(g).connect(master); n.start(t); n.stop(t + 0.35);
}
function sHurt() {
  if (!audio()) return; const t = AC.currentTime; const o = AC.createOscillator(), g = AC.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.25); g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.connect(g).connect(master); o.start(t); o.stop(t + 0.32);
}
function haptic(hand, k, ms) { const g = grips[hand] && grips[hand].src && grips[hand].src.gamepad; const a = g && g.hapticActuators && g.hapticActuators[0]; if (a && a.pulse) a.pulse(Math.min(1, k), ms); }

/* ---------------- sparks ---------------- */
const SPARK_N = 160;
const sparkGeo = new THREE.BufferGeometry(); sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARK_N * 3), 3));
const sparkPts = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ color: 0xffc070, size: 0.012, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
sparkPts.frustumCulled = false; scene.add(sparkPts);
const sparks = Array.from({ length: SPARK_N }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 }));
let sparkHead = 0;
function burst(at, n = 14, color = 0xffc070) {
  sparkPts.material.color.setHex(color);
  for (let i = 0; i < n; i++) { const s = sparks[sparkHead = (sparkHead + 1) % SPARK_N]; s.p.copy(at); s.v.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(1.5 + Math.random() * 3); s.life = 0.25 + Math.random() * 0.3; }
}
function updateSparks(dt) {
  const a = sparkGeo.attributes.position.array;
  for (let i = 0; i < SPARK_N; i++) { const s = sparks[i]; if (s.life > 0) { s.life -= dt; s.v.y -= 9.8 * dt; s.p.addScaledVector(s.v, dt); } a[i * 3] = s.p.x; a[i * 3 + 1] = s.life > 0 ? s.p.y : -50; a[i * 3 + 2] = s.p.z; }
  sparkGeo.attributes.position.needsUpdate = true;
}

/* ---------------- geometry helpers ---------------- */
function segSegDist(p1, q1, p2, q2, outA, outB) {   // closest points between segments
  const d1 = _sa.subVectors(q1, p1), d2 = _sb.subVectors(q2, p2), r = _sc.subVectors(p1, p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r); let s, t;
  if (a < 1e-9 && e < 1e-9) { s = t = 0; } else if (a < 1e-9) { s = 0; t = THREE.MathUtils.clamp(f / e, 0, 1); }
  else { const c = d1.dot(r); if (e < 1e-9) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); } else { const b = d1.dot(d2), den = a * e - b * b; s = den !== 0 ? THREE.MathUtils.clamp((b * f - c * e) / den, 0, 1) : 0; t = (b * s + f) / e; if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((b - c) / a, 0, 1); } } }
  outA.copy(p1).addScaledVector(d1, s); outB.copy(p2).addScaledVector(d2, t); return outA.distanceTo(outB);
}
const _sw = new THREE.Vector3(), _sa = new THREE.Vector3(), _sb = new THREE.Vector3(), _sc = new THREE.Vector3(), cA = new THREE.Vector3(), cB = new THREE.Vector3();

/* ---------------- enemies ---------------- */
const enemies = [], debris = [];
let kills = 0, hp = 100, dead = 0, hurtFlash = 0;
const ARENA_R = 40;
function spawnEnemy() {
  const sk = createSkeleton();
  const ang = Math.random() * Math.PI * 2, dist = 11 + Math.random() * 6;
  sk.root.position.set(headPos.x + Math.cos(ang) * dist, 0, headPos.z + Math.sin(ang) * dist);
  const len = sk.root.position.length(); if (len > ARENA_R) sk.root.position.multiplyScalar(ARENA_R / len);
  scene.add(sk.root);
  const saber = armHand(sk.joints.handMeshR);
  const e = { sk, saber, hp: 100, state: 'walk', t: 0, atk: -1, atkCd: 1 + Math.random(), hitCd: 0, didHit: false, yaw: 0, speed: 0, run: 0, guard: 0,
    base: new THREE.Vector3(), tip: new THREE.Vector3(), prevTip: new THREE.Vector3(), side: Math.random() < 0.5 ? 1 : -1, sideT: 0 };
  enemies.push(e); return e;
}
function enemyCapsules(e) {   // [a, b, r, part]
  const J = e.sk.joints, w = (j, v = new THREE.Vector3()) => j.getWorldPosition(v);
  if (!e.caps) e.caps = Array.from({ length: 8 }, () => [new THREE.Vector3(), new THREE.Vector3(), 0, '']);
  const c = e.caps;
  w(J.head, c[0][0]).y += 0.1; c[0][1].copy(c[0][0]); c[0][2] = 0.11; c[0][3] = 'head';
  w(J.chest, c[1][0]); w(J.neck, c[1][1]); c[1][2] = 0.16; c[1][3] = 'body';
  w(J.hips, c[2][0]); w(J.chest, c[2][1]); c[2][2] = 0.13; c[2][3] = 'body';
  w(J.hipL, c[3][0]); w(J.anL, c[3][1]); c[3][2] = 0.07; c[3][3] = 'leg';
  w(J.hipR, c[4][0]); w(J.anR, c[4][1]); c[4][2] = 0.07; c[4][3] = 'leg';
  w(J.shL, c[5][0]); w(J.haL, c[5][1]); c[5][2] = 0.06; c[5][3] = 'arm';
  w(J.shR, c[6][0]); w(J.elR, c[6][1]); c[6][2] = 0.06; c[6][3] = 'arm';
  w(J.elR, c[7][0]); w(J.haR, c[7][1]); c[7][2] = 0.05; c[7][3] = 'arm';
  return c;
}
function killEnemy(e, dir) {
  const pieces = e.sk.collapse(scene, _v.copy(dir).setY(0).normalize().multiplyScalar(1.6));
  if (e.saber) { /* the sword falls too */ }
  debris.push({ pieces, t: 0 });
  sRattle(e.sk.root.position);
  enemies.splice(enemies.indexOf(e), 1);
  kills++; drawHud();
  setTimeout(() => { if (!dead) spawnEnemy(); }, 2500);
  if (kills % 3 === 0 && enemies.length < 4) setTimeout(() => { if (!dead) spawnEnemy(); }, 4000);
}
function updateEnemies(dt) {
  for (const e of [...enemies]) {
    const R = e.sk.root, to = _v.set(headPos.x - R.position.x, 0, headPos.z - R.position.z), dist = to.length();
    e.t += dt; e.hitCd -= dt; e.atkCd -= dt;
    const wantYaw = Math.atan2(to.x, to.z);
    let dy = wantYaw - e.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); e.yaw += dy * Math.min(1, dt * (e.state === 'attack' ? 2 : 5));
    let move = 0, runT = 0, guardT = 0;
    if (dead > 0) { e.state = 'walk'; move = 0; }
    else if (e.state === 'stagger') { move = -0.6; if (e.t > 0.8) { e.state = 'walk'; e.t = 0; } }
    else if (e.state === 'attack') {
      e.atk = Math.min(1, e.t / 1.15);
      if (e.atk < 0.45 && dist > 1.0) move = 0.5;
      if (e.atk >= 1) { e.state = 'walk'; e.t = 0; e.atk = -1; e.atkCd = 1.2 + Math.random() * 1.4; }
    } else {
      if (dist > 7) { move = 2.7; runT = 1; } else if (dist > 1.45) { move = 1.2; guardT = dist < 4 ? 1 : 0; }
      else { guardT = 1; move = dist < 1.0 ? -0.5 : 0; e.sideT -= dt; if (e.sideT < 0) { e.side = -e.side; e.sideT = 1 + Math.random() * 2; } }
      if (dist < 1.7 && e.atkCd <= 0) { e.state = 'attack'; e.t = 0; e.atk = 0; e.didHit = false; }
    }
    e.run += (runT - e.run) * Math.min(1, dt * 3); e.guard += (guardT - e.guard) * Math.min(1, dt * 4);
    e.speed += (Math.abs(move) - e.speed) * Math.min(1, dt * 5);
    // move (forward/back + a little circling when close)
    const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
    R.position.x += fx * move * dt; R.position.z += fz * move * dt;
    if (e.state === 'walk' && dist < 2.2 && dead <= 0) { R.position.x += fz * e.side * 0.5 * dt; R.position.z -= fx * e.side * 0.5 * dt; }
    // keep apart from each other
    for (const o of enemies) if (o !== e) { const dx = R.position.x - o.sk.root.position.x, dz = R.position.z - o.sk.root.position.z, d = Math.hypot(dx, dz); if (d < 0.8 && d > 1e-4) { R.position.x += dx / d * (0.8 - d) * 0.5; R.position.z += dz / d * (0.8 - d) * 0.5; } }
    R.rotation.y = e.yaw;
    e.sk.pose({ speed: e.speed, run: e.run, guard: e.guard, attack: e.state === 'attack' ? e.atk : -1, dt });
    R.updateMatrixWorld(true);
    if (e.saber && (e.state === 'attack' || e.guard > 0.05)) aimEnemyBlade(e, fx, fz);
    if (e.saber) {
      e.prevTip.copy(e.tip); bladeOf(e.saber, e.base, e.tip);
      // their swing hits me?
      if (e.state === 'attack' && e.atk > 0.44 && e.atk < 0.66 && !e.didHit && dead <= 0) {
        const r = segSegDist(e.base, e.tip, headPos, bodyLow, cA, cB);
        if (r < 0.2) { e.didHit = true; damageMe(12 + Math.random() * 7, cA); }
      }
    }
  }
}

// steer the skeleton's sword: guard = up and forward; attack = raised over the shoulder, then slashed down through the target
const BLADE_LOCAL = new THREE.Vector3(0, 1, 0).applyQuaternion(SABER_IN_HAND_Q);
const dA = new THREE.Vector3(), dB = new THREE.Vector3(), dC = new THREE.Vector3(), dW = new THREE.Vector3(), cur = new THREE.Vector3(), hq = new THREE.Quaternion(), jq = new THREE.Quaternion();
function aimEnemyBlade(e, fx, fz) {
  const ha = e.sk.joints.haR, rx = -fz, rz = fx;   // skeleton's right side is -X local => world (-fz, fx)?  right = (−fz, 0, fx)
  const guardDir = dA.set(fx * 0.45 + rx * -0.15, 0.88, fz * 0.45 + rz * -0.15).normalize();
  let want = guardDir;
  if (e.state === 'attack' && e.atk >= 0) {
    const t = e.atk;
    const up = dB.set(-fx * 0.55 + rx * -0.35, 0.75, -fz * 0.55 + rz * -0.35).normalize();          // over the right shoulder
    ha.getWorldPosition(dW); const toMe = dC.set(headPos.x, headPos.y - 0.25, headPos.z).sub(dW).normalize();   // at my head / neck
    if (t < 0.45) { const u = t / 0.45; want = cur.copy(guardDir).lerp(up, u * u * (3 - 2 * u)).normalize(); }
    else if (t < 0.62) {
      const u = (t - 0.45) / 0.17;
      if (u < 0.55) want = cur.copy(up).lerp(toMe, u / 0.55).normalize();
      else want = cur.copy(toMe).lerp(_v.set(fx * 0.5 + rx * 0.5, -0.7, fz * 0.5 + rz * 0.5).normalize(), (u - 0.55) / 0.45).normalize();
    } else { const u = (t - 0.62) / 0.38; want = cur.copy(_v.set(fx * 0.5 + rx * 0.5, -0.7, fz * 0.5 + rz * 0.5).normalize()).lerp(guardDir, u * u * (3 - 2 * u)).normalize(); }
  } else want = cur.copy(guardDir);
  // rotate the hand joint so the blade points along `want` (blend by guard amount when not attacking)
  ha.getWorldQuaternion(jq); const now = _v2.copy(BLADE_LOCAL).applyQuaternion(e.sk.joints.handMeshR.quaternion).applyQuaternion(jq);
  hq.setFromUnitVectors(now, want);
  if (e.state !== 'attack') hq.slerp(_q.identity(), 1 - e.guard);
  jq.premultiply(hq); ha.parent.getWorldQuaternion(_q); ha.quaternion.copy(_q.invert().multiply(jq)); ha.updateMatrixWorld(true);
}

/* ---------------- me: hits, blocks, damage ---------------- */
const headPos = new THREE.Vector3(), bodyLow = new THREE.Vector3(), myBase = new THREE.Vector3(), myTip = new THREE.Vector3(), myPrevTip = new THREE.Vector3(), tipVel = new THREE.Vector3();
let tipSpeed = 0, whooshArmed = true, blockCd = 0;
function damageMe(d, at) {
  hp -= d; hurtFlash = 1; sHurt(); burst(at, 8, 0xe8dcc0); haptic('left', 0.8, 120); haptic('right', 0.8, 120); drawHud();
  if (hp <= 0) { dead = 3.5; hp = 0; drawHud(); }
}
function updateCombat(dt) {
  if (!mySaber || !mySaber.parent || !mySaber.parent.parent) return;
  myPrevTip.copy(myTip); bladeOf(mySaber, myBase, myTip);
  tipVel.subVectors(myTip, myPrevTip).divideScalar(Math.max(dt, 1e-3)); const sp = tipVel.length();
  tipSpeed += (sp - tipSpeed) * Math.min(1, dt * 20);
  if (whooshArmed && tipSpeed > 4.5) { whooshArmed = false; sWhoosh(myTip, tipSpeed / 8); } else if (tipSpeed < 2) whooshArmed = true;
  blockCd -= dt;
  for (const e of [...enemies]) {
    // blade on blade: block / clash
    if (e.saber && blockCd <= 0) {
      // swept: also test where their blade was part-way through this frame (fast swings would skip past)
      let d = 9;
      for (let k = 0; k <= 3 && d >= 0.05; k++) { _sw.copy(e.prevTip).lerp(e.tip, k / 3); if (e.prevTip.lengthSq() === 0) _sw.copy(e.tip); d = Math.min(d, segSegDist(myBase, myTip, e.base, _sw, cA, cB)); }
      if (d < 0.05) {
        blockCd = 0.25; const k = Math.min(1, tipSpeed / 6 + 0.3);
        burst(cA, 10 + Math.round(12 * k)); sClang(cA, k); haptic('right', 0.6 + 0.4 * k, 70);
        if (e.state === 'attack' && e.atk < 0.68) { e.state = 'stagger'; e.t = 0; e.atk = -1; e.sk.flinch(1, 0.8); }
        continue;
      }
    }
    // blade on bone
    if (e.hitCd > 0 || tipSpeed < 2.0) continue;
    const caps = enemyCapsules(e); let best = null, bd = 1e9;
    for (const c of caps) { const d = segSegDist(myBase, myTip, c[0], c[1], cA, cB) - c[2]; if (d < bd) { bd = d; best = c; } }
    if (bd < 0) {
      segSegDist(myBase, myTip, best[0], best[1], cA, cB);
      let dmg = THREE.MathUtils.clamp((tipSpeed - 1.5) * 12, 8, 45) * (best[3] === 'head' ? 1.7 : best[3] === 'body' ? 1 : 0.7);
      e.hp -= dmg; e.hitCd = 0.35;
      burst(cB, 10, 0xf2e8d0); sBone(cB, Math.min(1, tipSpeed / 6)); haptic('right', Math.min(1, 0.3 + tipSpeed / 8), 60);
      if (e.hp <= 0) killEnemy(e, tipVel);
      else { e.sk.flinch(1, Math.min(1, dmg / 30)); if (dmg > 22 && e.state !== 'attack') { e.state = 'stagger'; e.t = 0; } }
    }
  }
}

/* ---------------- locomotion: stick walk, arm-swing sprint, snap turn ---------------- */
let sprint = 0, armSwing = 0, snapReady = true, stepPhase = 0;
const prevHand = { left: new THREE.Vector3(), right: new THREE.Vector3() }, prevHead = new THREE.Vector3(), handRel = new THREE.Vector3();
let havePrev = false, moveSpeed = 0;
function readStick(hand) {
  const g = grips[hand] && grips[hand].src && grips[hand].src.gamepad; if (!g) return [0, 0];
  const ax = g.axes; return ax.length >= 4 ? [ax[2], ax[3]] : [ax[0] || 0, ax[1] || 0];
}
const fwd = new THREE.Vector3(), right = new THREE.Vector3();
function updateMove(dt) {
  const [lx, ly] = window.__stick || readStick('left');
  const [rx] = window.__stickR || readStick('right');
  camera.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1); fwd.normalize(); right.set(-fwd.z, 0, fwd.x);
  // arm swing: how fast the hands move relative to the head
  let swing = 0;
  if (havePrev) {
    for (const h of ['left', 'right']) {
      if (!grips[h]) continue; grips[h].grip.getWorldPosition(handRel);
      const v = _v.subVectors(handRel, prevHand[h]).sub(_v2.subVectors(headPos, prevHead)); swing += v.length() / Math.max(dt, 1e-3);
      prevHand[h].copy(handRel);
    }
    swing /= 2;
  } else for (const h of ['left', 'right']) if (grips[h]) grips[h].grip.getWorldPosition(prevHand[h]);
  armSwing += (swing - armSwing) * Math.min(1, dt * 6);
  const mag = Math.hypot(lx, ly), forward = -ly;
  const wantSprint = mag > 0.3 && forward > 0.5 && armSwing > 0.9 ? 1 : 0;
  sprint += (wantSprint - sprint) * Math.min(1, dt * (wantSprint ? 3 : 2));
  const dz = mag > 0.15 ? 1 : 0;
  const speed = dz * mag * (2.1 + 3.4 * sprint);
  if (dz && dead <= 0) {
    const mx = (right.x * lx - fwd.x * ly) / Math.max(mag, 1), mz = (right.z * lx - fwd.z * ly) / Math.max(mag, 1);
    rig.position.x += mx * speed * dt; rig.position.z += mz * speed * dt;
    const r = Math.hypot(headPos.x, headPos.z); if (r > ARENA_R) { rig.position.x -= headPos.x / r * (r - ARENA_R); rig.position.z -= headPos.z / r * (r - ARENA_R); }
  }
  moveSpeed += ((dead > 0 ? 0 : speed) - moveSpeed) * Math.min(1, dt * 8);
  // snap turn around the head
  if (Math.abs(rx) > 0.7 && snapReady) {
    snapReady = false; const a = -Math.sign(rx) * Math.PI / 6;
    _v.copy(headPos); rig.position.sub(_v).applyAxisAngle(THREE.Object3D.DEFAULT_UP, a).add(_v); rig.rotation.y += a;
  } else if (Math.abs(rx) < 0.3) snapReady = true;
}

/* ---------------- my body follows the head ---------------- */
function updateMyBody(dt) {
  const yawNow = Math.atan2(fwd.x, fwd.z);
  let d = yawNow - bodyYaw; d = Math.atan2(Math.sin(d), Math.cos(d));
  if (moveSpeed > 0.3 || Math.abs(d) > 0.6) bodyYaw += d * Math.min(1, dt * 6);
  const scale = THREE.MathUtils.clamp(headPos.y / 1.64, 0.75, 1.2);
  const R = me.root; R.scale.setScalar(scale); R.rotation.y = bodyYaw;
  R.position.set(headPos.x - Math.sin(bodyYaw) * 0.13, 0, headPos.z - Math.cos(bodyYaw) * 0.13);
  me.pose({ speed: moveSpeed, run: sprint, dt });
  R.updateMatrixWorld(true);
  for (const [side, hand, wrist] of [['L', 'left', WRIST_L], ['R', 'right', WRIST_R]]) {
    const show = !!grips[hand]; me.joints['sh' + side].visible = show;
    if (show) { grips[hand].grip.updateWorldMatrix(true, false); armIK(side, _v2.copy(wrist).applyMatrix4(grips[hand].grip.matrixWorld), scale); }
  }
  bodyLow.set(R.position.x, headPos.y * 0.55, R.position.z);
}

/* ---------------- hurt / death overlay ---------------- */
const veil = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), new THREE.MeshBasicMaterial({ color: 0x8a0d05, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, toneMapped: false }));
veil.renderOrder = 999; camera.add(veil);
function updateVeil(dt) {
  hurtFlash = Math.max(0, hurtFlash - dt * 2.5);
  const o = dead > 0 ? 0.75 : hurtFlash * 0.45; veil.material.opacity = o; veil.visible = o > 0.01;
  veil.material.color.setHex(dead > 0 ? 0x200806 : 0x8a0d05);
}
function respawn() {
  hp = 100; dead = 0; drawHud();
  for (const e of enemies) scene.remove(e.sk.root); enemies.length = 0;
  rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0);
  spawnEnemy(); setTimeout(spawnEnemy, 3000);
}

/* ---------------- loop ---------------- */
const clock = new THREE.Clock();
let started = false;
function frame() {
  const dt = window.__dt || Math.min(0.05, clock.getDelta());
  camera.getWorldPosition(headPos);
  updateMove(dt);
  camera.getWorldPosition(headPos);
  updateMyBody(dt);
  if (started) {
    updateEnemies(dt); updateCombat(dt);
    if (dead > 0) { dead -= dt; if (dead <= 0) respawn(); }
  }
  for (const d of [...debris]) { d.t += dt; stepPieces(d.pieces, dt, d.t); if (d.t > 7) { for (const p of d.pieces) scene.remove(p.m); debris.splice(debris.indexOf(d), 1); } }
  updateSparks(dt); updateVeil(dt);
  world.update(headPos);
  prevHead.copy(headPos); havePrev = true;
  renderer.render(scene, window.__cam || camera);
}
renderer.setAnimationLoop(frame);

/* ---------------- start ---------------- */
function startGame() {
  if (started) return; started = true; audio(); if (AC && AC.state === 'suspended') AC.resume();
  hp = 100; kills = 0; drawHud();
  saberReady.then(() => { spawnEnemy(); setTimeout(spawnEnemy, 4000); });
}
const btn = document.getElementById('vrBtn'), note = document.getElementById('vrNote');
if (navigator.xr) navigator.xr.isSessionSupported('immersive-vr').then((ok) => { if (!ok) { btn.disabled = true; note.textContent = 'Open this page in the Meta Quest browser to play.'; } });
else { btn.disabled = true; note.textContent = 'Open this page in the Meta Quest browser to play.'; }
btn.addEventListener('click', async () => {
  audio(); if (AC && AC.state === 'suspended') AC.resume();
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
    await renderer.xr.setSession(session);
    document.getElementById('menu').style.display = 'none';
    startGame();
    session.addEventListener('end', () => { document.getElementById('menu').style.display = 'flex'; });
  } catch (e) { note.textContent = 'Could not start VR: ' + e.message; }
});
drawHud();
window.__g = { THREE, scene, camera, rig, grips, me, enemies, startGame, spawnEnemy, get hp() { return hp; }, get kills() { return kills; }, myRightHand, myLeftHand, get mySaber() { return mySaber; }, attachHands, renderer, debris, frame, world };
