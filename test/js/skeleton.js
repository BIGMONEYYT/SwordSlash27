// Procedural anatomical skeleton: rigid bones on a joint hierarchy (a skeleton IS rigid bones, so no skinning).
// Faces +Z, feet at y=0, ~1.75 m tall. Walk / run / sword attack poses, and collapse into loose bones.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/* ---------------- materials ---------------- */
let MATS = null;
function boneTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#ddd2b8'; g.fillRect(0, 0, 256, 256);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1400; i++) {   // aged-bone mottling, pores and grime
    const x = rnd() * 256, y = rnd() * 256, r = 1 + rnd() * (i < 120 ? 26 : 3);
    const d = rnd(); g.fillStyle = d < 0.5 ? `rgba(120,96,64,${0.03 + rnd() * 0.08})` : d < 0.8 ? `rgba(255,248,230,${0.04 + rnd() * 0.08})` : `rgba(60,45,30,${0.05 + rnd() * 0.12})`;
    g.beginPath(); g.ellipse(x, y, r, r * (0.4 + rnd()), rnd() * 3, 0, 7); g.fill();
  }
  for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(70,52,34,${0.08 + rnd() * 0.1})`; g.lineWidth = 0.6; g.beginPath(); let x = rnd() * 256, y = rnd() * 256; g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (rnd() - 0.5) * 30; y += (rnd() - 0.5) * 30; g.lineTo(x, y); } g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
export function skeletonMaterials() {
  if (MATS) return MATS;
  const map = boneTexture();
  MATS = {
    bone: new THREE.MeshStandardMaterial({ color: 0xffffff, map, vertexColors: true, roughness: 0.68, metalness: 0, bumpMap: map, bumpScale: 0.6 }),
    teeth: new THREE.MeshStandardMaterial({ color: 0xd8ccb0, roughness: 0.5, metalness: 0 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x140d08, roughness: 1, metalness: 0 }),
  };
  return MATS;
}

/* ---------------- geometry helpers (all return indexed geometry with position/normal/uv) ---------------- */
function longBone(L, r0, rs, r1, seg = 12) {
  // lathe along -Y from 0 to -L, knobbly at both ends, rounded caps
  const pts = [], N = 16, e = Math.min(0.18, 0.025 / L + 0.06);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    let r = rs + (r0 - rs) * Math.exp(-((t / 0.13) ** 2)) + (r1 - rs) * Math.exp(-(((1 - t) / 0.13) ** 2));
    const ce = Math.min(t, 1 - t);
    if (ce < e) r *= Math.sqrt(Math.max(0, 1 - ((e - ce) / e) ** 2));
    pts.push(new THREE.Vector2(Math.max(r, 0.0005), -t * L));
  }
  return new THREE.LatheGeometry(pts.reverse(), seg);
}
function ell(rx, ry, rz, ws = 14, hs = 10) { const g = new THREE.SphereGeometry(1, ws, hs); g.scale(rx, ry, rz); return g; }
function tube(points, r, seg = 12, rs = 6) { return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), seg, r, rs, false); }
function at(g, x, y, z, rx = 0, ry = 0, rz = 0) { if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz))); g.translate(x, y, z); return g; }
function vertebra(y, r = 0.02, z = 0) {
  return [at(new THREE.CylinderGeometry(r, r * 1.05, r * 1.05, 10), 0, y, z),
    at(new THREE.BoxGeometry(r * 0.45, r * 0.55, r * 1.6), 0, y - r * 0.15, z - r * 1.5, 0.35),
    at(new THREE.BoxGeometry(r * 3.2, r * 0.4, r * 0.5), 0, y, z - r * 0.6)];
}
function withColor(g) {
  if (!g.attributes.color) { const c = new Float32Array(g.attributes.position.count * 3).fill(1); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
  return g;
}
function merge(list) { return mergeGeometries(list.map(withColor), false); }
// press a smooth hollow into the front of a mesh and darken it (eye sockets, nose)
function carve(g, cx, cy, rx, ry, depth, dark = 0.12, minZ = 0.03) {
  withColor(g); const P = g.attributes.position, C = g.attributes.color;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i); if (z < minZ) continue;
    const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2; if (d >= 1) continue;
    const f = (1 - d) ** 1.5; P.setZ(i, z - depth * f);
    const c = 1 - (1 - dark) * Math.min(1, f * 4.0); C.setXYZ(i, C.getX(i) * c, C.getY(i) * c, C.getZ(i) * c);
  }
  g.computeVertexNormals(); return g;
}

/* ---------------- hand (fingers along -Y, palm faces +Z, thumb toward +X*s; s=+1 is a LEFT hand, s=-1 a RIGHT hand) ---------------- */
export function handGeometry(s = 1, curl = 0.35) {
  const parts = [];
  parts.push(at(ell(0.028, 0.02, 0.017), 0, -0.012, 0));                                   // carpals
  const fx = [-0.024, -0.008, 0.008, 0.023], fl = [0.046, 0.058, 0.062, 0.052];   // pinky .. index (index next to the thumb)
  fx.forEach((x, i) => {
    x *= s;
    parts.push(at(longBone(0.06, 0.0065, 0.0042, 0.0062, 8), x * 0.8, -0.025, 0.002, 0, 0, -x * 1.2));   // metacarpals
    // three phalanges, curling toward +Z (into the palm)
    let p = V3(x, -0.083, 0.003), a = 0; const L = [fl[i] * 0.45, fl[i] * 0.32, fl[i] * 0.25];
    for (let k = 0; k < 3; k++) {
      a += curl * (k === 0 ? 0.9 : 1.15);
      const g = longBone(L[k], 0.0058 - k * 0.0007, 0.0038 - k * 0.0005, 0.0052 - k * 0.0008, 7);
      g.applyMatrix4(new THREE.Matrix4().makeRotationX(-a)); g.translate(p.x, p.y, p.z); parts.push(g);
      p = p.clone().add(V3(0, -Math.cos(a) * L[k], Math.sin(a) * L[k]));
    }
  });
  // thumb
  let p = V3(0.03 * s, -0.018, 0.012), dir = V3(0.55 * s, -0.75, 0.45).normalize(); const TL = [0.04, 0.032, 0.026];
  for (let k = 0; k < 3; k++) {
    const g = longBone(TL[k], 0.0066 - k * 0.0008, 0.0045 - k * 0.0005, 0.006 - k * 0.0008, 7);
    const q = new THREE.Quaternion().setFromUnitVectors(V3(0, -1, 0), dir); g.applyQuaternion(q); g.translate(p.x, p.y, p.z); parts.push(g);
    p = p.clone().addScaledVector(dir, TL[k]);
    dir.applyAxisAngle(V3(1, 0, 0), -curl * 0.8).applyAxisAngle(V3(0, 0, 1), -0.25 * s * curl).normalize();
  }
  return merge(parts);
}

/* ---------------- skull (in head-joint space: joint = skull base) ---------------- */
function skullGeometry() {
  const bone = [], teeth = [];
  const g = new THREE.SphereGeometry(1, 120, 84), P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    let x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const lo = Math.max(0, -y), fr = Math.max(0, z);
    if (y < 0) y *= z < 0 ? 0.5 + 0.35 * fr : 0.88; else y *= 0.9;                // flat skull base at the back, full face at the front
    x *= 1 - 0.4 * lo * Math.max(0, z + 0.25);                       // face narrower than the cranium
    z += 0.16 * lo * fr - 0.05 * Math.max(0, y) * fr;                // upper jaw juts forward, forehead slopes back
    x *= 1 + 0.06 * Math.max(0, -z) * Math.max(0, y);                // wide back of the head
    x *= 1 + 0.16 * Math.exp(-(((y + 0.32) / 0.14) ** 2)) * Math.max(0, z + 0.2);   // cheekbones
    z += 0.035 * Math.exp(-(((y - 0.12) / 0.07) ** 2)) * fr * fr;    // brow ridge
    P.setXYZ(i, x * 0.074, y * 0.097, z * 0.097);
  }
  g.computeVertexNormals(); at(g, 0, 0.108, -0.006);
  for (const s of [-1, 1]) carve(g, 0.031 * s, 0.1, 0.025, 0.022, 0.036, 0.04, 0.02);     // eye sockets
  carve(g, 0, 0.065, 0.0105, 0.017, 0.02, 0.07, 0.02);                                    // nose
  for (const s of [-1, 1]) carve(g, 0.056 * s, 0.11, 0.012, 0.018, 0.006, 0.85, -1);      // temples (subtle)
  bone.push(g);
  for (let i = 0; i < 12; i++) {                                                           // upper teeth
    const a = (i - 5.5) / 5.5 * 1.0, r = 0.033, wide = Math.abs(i - 5.5) > 3.5;
    teeth.push(at(new THREE.CylinderGeometry(wide ? 0.0042 : 0.0034, 0.0028, 0.012, 6), Math.sin(a) * r, 0.022, 0.042 + Math.cos(a) * r * 0.8, 0, a));
  }
  return { bone: merge(bone), teeth: merge(teeth) };
}
function jawGeometry() {   // in jaw-joint space (hinge at 0,0,0 below the ears)
  const bone = [], teeth = [];
  for (const s of [-1, 1]) for (const dy of [0, 0.008, 0.015]) bone.push(tube([V3(0.05 * s, 0.004 + dy * 0.3, -0.008), V3(0.047 * s, -0.034 + dy, 0.0), V3(0.037 * s, -0.045 + dy, 0.03), V3(0.013 * s, -0.05 + dy, 0.054), V3(0, -0.051 + dy, 0.057)], 0.0075, 12, 6));
  bone.push(at(ell(0.016, 0.012, 0.009), 0, -0.048, 0.056));   // chin
  for (let i = 0; i < 12; i++) { const a = (i - 5.5) / 5.5 * 0.95, r = 0.029; teeth.push(at(new THREE.CylinderGeometry(0.0033, 0.0026, 0.011, 6), Math.sin(a) * r, -0.035, 0.034 + Math.cos(a) * r * 0.8, 0, a)); }
  return { bone: merge(bone), teeth: merge(teeth) };
}

/* ---------------- whole skeleton ---------------- */
// rest heights (m): hips 0.95, spine 1.0, chest (bottom of ribcage) 1.2, neck 1.47, head (skull base) 1.56
export const DIM = { hips: 0.95, spineUp: 0.05, chestUp: 0.2, neckUp: 0.27, headUp: 0.09, shX: 0.175, shY: 0.235, upper: 0.29, fore: 0.255, hipX: 0.088, thigh: 0.44, shin: 0.43, ankleY: 0.08 };

export function createSkeleton({ withSkull = true, withHands = true, swordHandCurl = 0.85 } = {}) {
  const M = skeletonMaterials();
  const root = new THREE.Group(); root.name = 'Skeleton';
  const J = {};
  const joint = (name, parent, x, y, z) => { const o = new THREE.Object3D(); o.name = name; o.position.set(x, y, z); (parent || root).add(o); J[name] = o; return o; };
  const meshes = [];
  const add = (j, geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; j.add(m); meshes.push(m); return m; };

  joint('hips', null, 0, DIM.hips, 0);
  joint('spine', J.hips, 0, DIM.spineUp, -0.02);
  joint('chest', J.spine, 0, DIM.chestUp, 0);
  joint('neck', J.chest, 0, DIM.neckUp, -0.01);
  joint('head', J.neck, 0, DIM.headUp, 0.012);
  joint('jaw', J.head, 0, 0.052, 0.008);
  for (const [n, s] of [['L', 1], ['R', -1]]) {
    joint('sh' + n, J.chest, DIM.shX * s, DIM.shY, -0.025);
    joint('el' + n, J['sh' + n], 0, -DIM.upper, 0);
    joint('ha' + n, J['el' + n], 0, -DIM.fore, 0);
    joint('hip' + n, J.hips, DIM.hipX * s, -0.045, 0.005);
    joint('kn' + n, J['hip' + n], 0, -DIM.thigh, 0);
    joint('an' + n, J['kn' + n], 0, -DIM.shin, 0);
  }

  // pelvis
  {
    const g = [];
    for (const s of [-1, 1]) {
      g.push(at(ell(0.072, 0.062, 0.01, 18, 12), 0.088 * s, 0.04, -0.02, -0.2, 1.05 * s, 0.32 * s));   // iliac wings (thin fans)
      g.push(tube([V3(0.035 * s, 0.075, -0.07), V3(0.1 * s, 0.09, -0.04), V3(0.135 * s, 0.07, 0.02), V3(0.12 * s, 0.03, 0.045)], 0.009, 10, 6));   // iliac crest
      g.push(at(new THREE.TorusGeometry(0.03, 0.009, 6, 14, Math.PI * 1.4), 0.07 * s, -0.045, 0.03, 0, Math.PI / 2 * s, 0.5));   // obturator ring
      g.push(at(ell(0.026, 0.026, 0.026), DIM.hipX * s, -0.045, 0.005));   // acetabulum
    }
    g.push(at(ell(0.04, 0.012, 0.016), 0, -0.07, 0.065));                            // pubic symphysis
    { const sc = new THREE.ConeGeometry(0.045, 0.12, 10); sc.scale(1, 1, 0.45); g.push(at(sc, 0, -0.005, -0.065, Math.PI - 0.35)); } // sacrum
    add(J.hips, merge(g), M.bone);
  }
  // lumbar column (spine joint up to chest)
  { const g = []; for (let i = 0; i < 5; i++) g.push(...vertebra(0.02 + i * 0.04, 0.024, -0.035)); add(J.spine, merge(g), M.bone); }
  // thoracic column + ribcage + sternum + clavicles + scapulae
  {
    const g = [];
    for (let i = 0; i < 9; i++) g.push(...vertebra(0.01 + i * 0.03, 0.019, -0.075));
    for (let i = 0; i < 10; i++) {
      const y = 0.25 - i * 0.025, f = Math.sin(Math.PI * (i + 1.2) / 11.5);
      const a = 0.075 + 0.075 * f, b = 0.075 + 0.03 * f, float = i >= 8, end = float ? 0.6 : 0.93;
      for (const s of [-1, 1]) {
        const pts = [];
        for (let k = 0; k <= 8; k++) {
          const th = (k / 8) * Math.PI * end;
          pts.push(V3(s * (0.018 + a * Math.sin(th)), y - 0.075 * Math.pow(th / Math.PI, 1.4) + (k === 1 ? 0.012 : 0), -0.075 + b * (1 - Math.cos(th))));
        }
        g.push(tube(pts, i < 2 ? 0.0065 : 0.0075, 16, 5));
      }
    }
    g.push(at(new THREE.BoxGeometry(0.03, 0.16, 0.012), 0, 0.17, 0.088, -0.22));   // sternum
    g.push(at(ell(0.022, 0.016, 0.008), 0, 0.255, 0.075));                           // manubrium
    for (const s of [-1, 1]) {
      g.push(tube([V3(0.018 * s, 0.262, 0.07), V3(0.08 * s, 0.27, 0.05), V3(0.155 * s, 0.258, -0.005)], 0.0075, 8, 6));   // clavicle
      g.push(at(ell(0.05, 0.07, 0.008, 12, 8), 0.1 * s, 0.17, -0.105, 0.15, 0.4 * s, 0.2 * s));                           // scapula
    }
    add(J.chest, merge(g), M.bone);
  }
  // cervical column
  { const g = []; for (let i = 0; i < 5; i++) g.push(...vertebra(0.01 + i * 0.018, 0.015, -0.005)); J.neckMesh = add(J.neck, merge(g), M.bone); }
  // skull + jaw
  if (withSkull) {
    const sk = skullGeometry(), jw = jawGeometry();
    J.skullMeshes = [add(J.head, sk.bone, M.bone), add(J.head, sk.teeth, M.teeth), add(J.jaw, jw.bone, M.bone), add(J.jaw, jw.teeth, M.teeth)];
  }
  // arms
  for (const [n, s] of [['L', 1], ['R', -1]]) {
    add(J['sh' + n], merge([longBone(DIM.upper, 0.024, 0.011, 0.02), at(ell(0.026, 0.026, 0.026), 0, -0.004, 0)]), M.bone);   // humerus + head
    add(J['el' + n], merge([at(longBone(DIM.fore, 0.014, 0.0075, 0.011), 0.008 * s, 0, -0.004), at(longBone(DIM.fore * 0.98, 0.009, 0.0065, 0.016), -0.01 * s, -0.005, 0.006)]), M.bone);   // ulna + radius
    if (withHands) {
      const curl = n === 'R' ? swordHandCurl : 0.35;
      const h = add(J['ha' + n], handGeometry(n === 'L' ? 1 : -1, curl), M.bone);
      // palm toward the body's mid-line, thumb forward
      h.rotation.y = -s * Math.PI / 2; J['handMesh' + n] = h;
    }
    // legs
    add(J['hip' + n], merge([longBone(DIM.thigh, 0.026, 0.014, 0.026), at(ell(0.025, 0.025, 0.025), -0.012 * s, 0.01, 0), at(ell(0.016, 0.022, 0.016), 0.028 * s, -0.02, -0.005)]), M.bone);   // femur, head, trochanter
    add(J['kn' + n], merge([longBone(DIM.shin, 0.026, 0.013, 0.02), at(longBone(DIM.shin * 0.96, 0.009, 0.0055, 0.01), 0.026 * s, -0.012, -0.012), at(ell(0.018, 0.02, 0.01), 0, 0.012, 0.03)]), M.bone);   // tibia, fibula, patella
    {
      const g = [at(ell(0.018, 0.016, 0.03), 0, -0.035, -0.012), at(ell(0.02, 0.02, 0.022), 0, -0.012, 0.0)];   // heel + talus
      for (let k = 0; k < 5; k++) {
        const x = (k - 2) * 0.012 * -s * 1.0, len = 0.075 - Math.abs(k - 1) * 0.006;
        const mt = longBone(len, 0.006, 0.0038, 0.0055, 7); mt.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2 + 0.35)); mt.translate(x * 0.7, -0.02, 0.025); g.push(mt);
        const toe = longBone(0.03 - Math.abs(k) * 0.002, 0.0048, 0.0032, 0.004, 6); toe.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2 + 0.05)); toe.translate(x, -0.046, 0.095 + 0.0); g.push(toe);
      }
      add(J['an' + n], merge(g), M.bone);
    }
  }

  // rest pose: record bases
  const all = Object.values(J).filter((o) => o && o.isObject3D);
  const restPos = new Map(all.map((o) => [o, o.position.clone()]));

  /* ---------------- posing ---------------- */
  const E = new THREE.Euler();
  const setR = (j, x = 0, y = 0, z = 0) => { E.set(x, y, z, 'YXZ'); j.quaternion.setFromEuler(E); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const st = { phase: 0, attack: -1, flinch: 0, flinchDir: 1, guard: 0, jawT: 0 };

  // speed in m/s, run 0..1, guard 0..1 (sword up), attack 0..1 progress or -1, dt
  function pose({ speed = 0, run = 0, guard = 0, attack = -1, dt = 1 / 72, look = 0 } = {}) {
    const cyc = lerp(1.35, 2.3, run);
    st.phase += (speed / cyc) * Math.PI * 2 * dt;
    const p = st.phase, w = Math.min(1, speed / 1.0), sp = Math.sin(p), cp = Math.cos(p);
    st.flinch = Math.max(0, st.flinch - dt * 3.5);
    st.jawT += dt;
    const fl = st.flinch * st.flinchDir;

    // body
    J.hips.position.copy(restPos.get(J.hips)); J.hips.position.y += (-0.025 - 0.035 * run) * w * (1 - Math.abs(sp)) + 0.01 * w;
    setR(J.hips, 0, 0.12 * sp * w, 0.035 * cp * w);
    setR(J.spine, (0.05 + 0.28 * run) * w + 0.06 + fl * -0.3, -0.06 * sp * w, 0);
    setR(J.chest, 0.04 + 0.05 * run * w - fl * 0.15, -0.14 * sp * w + look * 0.3, 0);
    setR(J.neck, -0.08 - 0.15 * run * w + fl * 0.2, look * 0.3, 0);
    setR(J.head, -0.05 - 0.12 * run * w + fl * 0.25, look * 0.4, 0.04 * Math.sin(st.jawT * 0.7));
    setR(J.jaw, 0.06 + 0.06 * Math.max(0, Math.sin(st.jawT * 9)) * (attack >= 0 ? 1.6 : 0.4), 0, 0);

    // legs
    const S = lerp(0.42, 0.75, run) * w, K = lerp(0.6, 1.5, run) * w;
    for (const [n, sg] of [['L', 1], ['R', -1]]) {
      const s2 = sp * sg, c2 = cp * sg;
      const swingFwd = Math.max(0, c2);                       // leg passing forward
      setR(J['hip' + n], -s2 * S - 0.04 * run * w, 0, 0.02 * sg);
      setR(J['kn' + n], 0.06 + K * Math.pow(swingFwd, 1.4) + 0.12 * run * w * (1 - swingFwd), 0, 0);
      setR(J['an' + n], -0.1 * K * swingFwd + 0.25 * s2 * S, 0, 0);
    }
    // arms
    const A = lerp(0.3, 0.75, run) * w;
    for (const [n, sg] of [['L', 1], ['R', -1]]) {
      const s2 = sp * sg;
      let shx = s2 * A + 0.05, shz = 0.1 * sg + 0.05 * sg * run, shy = 0, elx = -(0.2 + 1.2 * run * w) - 0.1 * Math.max(0, -s2) * A;
      if (n === 'R' && (guard > 0 || attack >= 0)) {
        // sword arm: guard = forearm up, blade forward and up; attack = big overhead diagonal slash
        let gx = -0.75, gz = -0.35, gy = 0.3, ge = -1.25; st.wrist = -0.35;
        if (attack >= 0) {
          const t = attack;
          if (t < 0.45) { const u = t / 0.45, e = u * u * (3 - 2 * u); gx = lerp(-0.75, -2.7, e); gz = lerp(-0.35, -0.55, e); gy = lerp(0.3, -0.2, e); ge = lerp(-1.25, -1.9, e); st.wrist = lerp(-0.35, -0.6, e); }
          else if (t < 0.62) { const u = (t - 0.45) / 0.17, e = u * u; gx = lerp(-2.7, -0.55, e); gz = lerp(-0.55, 0.3, e); gy = lerp(-0.2, 0.6, e); ge = lerp(-1.9, -0.15, e); st.wrist = lerp(-0.6, -1.15, Math.min(1, u * 1.3)); }
          else { const u = (t - 0.62) / 0.38, e = u * u * (3 - 2 * u); gx = lerp(-0.55, -0.75, e); gz = lerp(0.3, -0.35, e); gy = lerp(0.6, 0.3, e); ge = lerp(-0.15, -1.25, e); st.wrist = lerp(-1.15, -0.35, e); }
        }
        const k = attack >= 0 ? 1 : guard;
        shx = lerp(shx, gx, k); shz = lerp(shz, gz, k); shy = lerp(0, gy, k); elx = lerp(elx, ge, k);
      }
      setR(J['sh' + n], shx + fl * 0.4, shy, shz);
      setR(J['el' + n], elx, 0, 0);
      setR(J['ha' + n], n === 'R' && (guard > 0 || attack >= 0) ? lerp(0.1, attack >= 0 ? st.wrist : -0.35, attack >= 0 ? 1 : guard) : 0.1, 0, 0);
    }
  }
  pose({ speed: 0, dt: 0 });

  /* ---------------- collapse into loose bones ---------------- */
  function collapse(scene, impulse = V3(0, 0, 0)) {
    root.updateMatrixWorld(true);
    const pieces = [];
    for (const m of meshes) {
      if (!m.visible || !m.parent || !m.parent.visible) continue;
      const wm = m.matrixWorld.clone(); scene.attach(m);
      m.matrix.copy(wm); m.matrix.decompose(m.position, m.quaternion, m.scale);
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      const c = m.geometry.boundingSphere.center.clone().applyMatrix4(m.matrixWorld);
      pieces.push({ m, v: V3((Math.random() - 0.5) * 1.2, Math.random() * 1.2, (Math.random() - 0.5) * 1.2).add(impulse), w: V3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9), r: Math.min(0.06, m.geometry.boundingSphere.radius * 0.35), c, rest: false });
    }
    root.visible = false;
    return pieces;
  }

  return { root, joints: J, meshes, pose, state: st, collapse, flinch(dir = 1, amt = 1) { st.flinch = Math.min(1, amt); st.flinchDir = dir; } };
}

// step loose bones (gravity, ground at y=0, friction). returns true while still moving/visible
const _q = new THREE.Quaternion(), _a = new THREE.Vector3();
export function stepPieces(pieces, dt, t) {
  for (const p of pieces) {
    if (p.rest) continue;
    p.v.y -= 9.8 * dt;
    p.m.position.addScaledVector(p.v, dt);
    const ang = p.w.length() * dt; if (ang > 0) { _a.copy(p.w).normalize(); _q.setFromAxisAngle(_a, ang); p.m.quaternion.premultiply(_q); }
    // ground contact on the lowest point of the piece (approximate with its bounding sphere centre)
    p.c.copy(p.m.geometry.boundingSphere.center).applyMatrix4(p.m.matrixWorld);
    const low = p.c.y - p.r;
    if (low < 0) {
      p.m.position.y -= low;
      if (p.v.y < 0) p.v.y *= -0.25;
      p.v.x *= 0.82; p.v.z *= 0.82; p.w.multiplyScalar(0.78);
      if (p.v.lengthSq() < 0.01 && p.w.lengthSq() < 0.2) p.rest = true;
    }
    p.m.updateMatrixWorld();
  }
}
