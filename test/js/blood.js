// SwordSlash 27 RPG — [blood] hit blood (moderate, no gore): pooled droplet spray + drips, wet blade tint, ground splats.
// Budget: droplets = 1 Points draw (only while any is alive), ground splats = 1 InstancedMesh draw (only while any is visible),
// blade tint = 0 draws (the held weapon's own metal materials are cloned and patched at equip time, so no shader compile on a hit).
// Setting: state.settings.blood 'on' (default) | 'off'. Off = no blood at all (combat.js keeps its old sparks exactly).
// Who bleeds: data.js ENEMIES[type].blood = 'red' | 'sap' | 'none' (missing = 'none'); players always 'red'.
// Public API (game.blood):
//   on                        -> bool (setting)
//   kindOf(enemy)             -> 'red' | 'sap' | null (null = no blood: sparks)
//   hitEnemy(e, dealt, opts)  -> spray for a local sword/skill hit (combat.hitEnemy calls it); true if blood was shown
//   hitPlayer(pos, dir, k)    -> spray for my PvP/duel hit on a remote player
//   spray(pos, dir, k, kind)  -> raw spray; splat(x, z, size, kind)
//   wetBlade(pos|null, amt, kind)  -> add blood to my held blade near a world point (null = mid-blade)
//   dressWeapon(w) / undressWeapon(w) -> combat.js weapon build hooks (blade wet tint)
//   finBurst(F, n, speed)     -> combat.js finisher effect hook; true = handled (flesh target, blood on)
let game, THREE;
const api = {};
const N = 640;                       // droplet pool
const DECALS = 56;                   // ground splats
const COLORS = { red: 0x5c0906, sap: 0x3a4214 };
const BLADE_COL = { red: 0x3a0404, sap: 0x26300c };
let pts, pGeo, pPos, pCol, pSize, pVel, pMat;
// particle state (typed arrays, no per-frame allocation)
const P = { x: new Float32Array(N), y: new Float32Array(N), z: new Float32Array(N), vx: new Float32Array(N), vy: new Float32Array(N), vz: new Float32Array(N),
  life: new Float32Array(N), max: new Float32Array(N), delay: new Float32Array(N), size: new Float32Array(N), gy: new Float32Array(N), r: new Float32Array(N), g: new Float32Array(N), b: new Float32Array(N), a: new Float32Array(N), drip: new Uint8Array(N) };
let head = 0, alive = 0;
let dMesh, dFade, dTile, decals = [], dHead = 0, dAny = false;
let _v, _w, _u, _m, _q, _q2, _s, _c, _n;
const blade = { w: null, mats: [], uni: null, bins: new Float32Array(8), any: false };
const lastLocal = new Map();         // enemy id / 'p'+peer -> time of my last local blood hit (remote-hit detection skips these)
const lastHp = new Map();            // enemy id -> hp seen last frame
const lastPHp = new Map();           // peer id -> hp seen last poll
let pollT = 0, finCount = -1, finKind = null, dripT = 0, finSplat = false;

export function init(g) {
  game = g; THREE = g.THREE;
  _v = new THREE.Vector3(); _w = new THREE.Vector3(); _u = new THREE.Vector3(); _n = new THREE.Vector3();
  _m = new THREE.Matrix4(); _q = new THREE.Quaternion(); _q2 = new THREE.Quaternion(); _s = new THREE.Vector3(); _c = new THREE.Color();
  makePoints(); makeDecals();
  Object.defineProperties(api, Object.getOwnPropertyDescriptors({
    get on() { return isOn(); }, get extra() { return extra(); }, cut, drip, landed,
    kindOf, hitEnemy, hitPlayer, spray, splat, wetBlade, dressWeapon, undressWeapon, finBurst, update, clear,
  }));
  game.on('areaChanged', () => clear());
  game.on('settingsChanged', (e) => { if (e?.key === 'blood') { if (!isOn()) clear(); game.combat?.rebuild?.(); } });
  // kills: a splat under fleshy enemies (every peer gets enemyKilled, so everyone sees it)
  game.on('enemyKilled', (e) => {
    if (!isOn() || !e?.pos) return; const k = kindOf(e.enemy || { typeId: e.typeId }); if (!k) return;
    const big = e.isBoss ? 1.5 : Math.min(1.3, 0.6 + (e.enemy?.radius || 0.5) * 0.6);
    splat(e.pos.x + (Math.random() - 0.5) * 0.3, e.pos.z + (Math.random() - 0.5) * 0.3, 0.55 * big, k);
    if (extra()) { pool(e.pos.x, e.pos.z, 1.5 * big, k); for (let i = 0; i < 4; i++) { const a = Math.random() * 6.28, r = (0.6 + Math.random() * 0.9) * big; splat(e.pos.x + Math.cos(a) * r, e.pos.z + Math.sin(a) * r, (0.3 + Math.random() * 0.35) * big, k); } }
  });
  // I got hit by another player's sword (duel / open PvP): a few drops from my chest, mostly out of view
  game.on('playerHit', (e) => {
    if (!isOn() || !String(e?.source || '').startsWith('pvp')) return;
    const h = game.input?.head; if (!h?.pos) return;
    _u.set(0, 0, -1).applyQuaternion(h.quat); _u.y = 0; if (_u.lengthSq() < 1e-6) _u.set(0, 0, -1); _u.normalize();
    _v.copy(h.pos).addScaledVector(_u, 0.22); _v.y -= 0.5;
    _w.copy(_u).multiplyScalar(-0.4); _w.y = 0.2;   // falls back toward me / down
    spray(_v, _w, 0.35, 'red', 0.5);
  });
  return api;
}
export function update(dt) {
  const ts = game.combat?.timeScale ?? 1;
  if (isOn()) { pollRemote(dt); finUpdate(dt); }
  updatePoints(dt * ts);
  updateDecals(dt);
  updateBlade(dt);
}
export default api;

/** [gore] 'more' = Extra: bigger sprays, spreading pools, blood that stays on the body and the ground longer (still no wounds or insides) */
function extra() { return game.state?.settings?.blood === 'more'; }
function isOn() { return (game.state?.settings?.blood ?? 'on') !== 'off'; }
function kindOf(e) {
  if (!e) return null;
  const def = e.def || game.data?.ENEMIES?.[e.typeId];
  const b = def?.blood;
  return b === 'red' || b === 'sap' ? b : null;
}
function groundY(x, z) { const W = game.world; return W?.groundAt ? W.groundAt(x, z) : (W?.heightAt ? W.heightAt(x, z) : 0); }

/* ---------------- droplets: one Points draw, soft round drops with a tiny wet highlight, normal blending, fogged ---------------- */
function makePoints() {
  pGeo = new THREE.BufferGeometry();
  pPos = new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage);
  pCol = new THREE.BufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage);
  pSize = new THREE.BufferAttribute(new Float32Array(N), 1).setUsage(THREE.DynamicDrawUsage);
  pVel = new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage); pGeo.setAttribute('aVel', pVel);   // [feel] flying drops are drawn as short streaks along their path
  pGeo.setAttribute('position', pPos); pGeo.setAttribute('aCol', pCol); pGeo.setAttribute('aSize', pSize);
  pMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uPx: { value: 800 } }]),
    vertexShader: `attribute vec4 aCol; attribute float aSize; attribute vec3 aVel; uniform float uPx; varying vec4 vCol; varying vec4 vStk;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  float px = aSize * projectionMatrix[1][1] * uPx * 0.5 / max(0.05, -mvPosition.z);
  vec3 v = (modelViewMatrix * vec4(aVel, 0.0)).xyz; vec2 sv = v.xy - mvPosition.xy / min(-0.05, mvPosition.z) * v.z; float sp = length(sv);
  float soft = step(0.032, aSize), st = 1.0 + min(2.2, sp * 0.75) * (1.0 - soft); vStk = vec4(sp > 1e-3 ? sv / sp : vec2(0.0, -1.0), st, soft); px *= sqrt(st);
  vCol = aCol; if (px < 1.6) { vCol.a *= px / 1.6; px = 1.6; }
  gl_PointSize = min(px, 48.0);
  #include <fog_vertex>
}`,
    fragmentShader: `varying vec4 vCol; varying vec4 vStk;
#include <fog_pars_fragment>
void main() {
  vec2 c = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) * 2.0 - 1.0; float u = dot(c, vStk.xy), w = c.x * vStk.y - c.y * vStk.x;
  w *= vStk.z / mix(1.0, 0.3 + 0.7 * smoothstep(-1.0, 0.5, u), min(1.0, vStk.z - 1.0));   // round when slow, a teardrop with a thin tail when fast
  float r = u * u + w * w; if (r > 1.0) discard;
  float a = vCol.a * mix(1.0 - smoothstep(0.55, 1.0, r), (1.0 - r) * (1.0 - r), vStk.w);
  vec3 col = vCol.rgb * (0.82 + 0.18 * (1.0 - r)) + vec3(0.06, 0.03, 0.03) * smoothstep(0.3, 0.0, length(c - vec2(-0.3, 0.35))) * (1.0 - vStk.w);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`,
    transparent: true, depthWrite: false, blending: THREE.NormalBlending, fog: true,
  });
  pts = new THREE.Points(pGeo, pMat); pts.name = 'bloodDrops'; pts.frustumCulled = false; pts.renderOrder = 5; pts.visible = false;
  game.scene.add(pts);
  for (let i = 0; i < N; i++) { P.life[i] = 0; pPos.array[i * 3 + 1] = -999; }
}
function emit(x, y, z, vx, vy, vz, life, size, col, delay = 0, drip = 0, alpha = 0.95) {
  const i = head = (head + 1) % N;
  alive++;
  P.x[i] = x; P.y[i] = y; P.z[i] = z; P.vx[i] = vx; P.vy[i] = vy; P.vz[i] = vz;
  P.life[i] = P.max[i] = life; P.size[i] = size; P.delay[i] = delay; P.drip[i] = drip; P.a[i] = alpha;
  const v = 0.72 + Math.random() * 0.38; P.r[i] = col.r * v; P.g[i] = col.g * v; P.b[i] = col.b * v;
  P.gy[i] = groundY(x, z);
}
/** pos: world contact point; dir: swing / outward direction (any length); k: 0..1 hit strength */
function spray(pos, dir, k = 0.5, kind = 'red', scale = 1) {
  if (!isOn() || !pos) return;
  k = Math.max(0.05, Math.min(1, k));
  _c.setHex(COLORS[kind] || COLORS.red);
  const col = { r: _c.r, g: _c.g, b: _c.b };
  _n.copy(dir && dir.lengthSq() > 1e-8 ? dir : _w.set(Math.random() - 0.5, 0.3, Math.random() - 0.5)).normalize();
  const X = extra() ? 1 : 0, n = Math.round((12 + 26 * k) * scale * (1 + 1.6 * X)), sp = (1.0 + 2.4 * k) * (1 + 0.35 * X);
  for (let i = 0; i < n; i++) {
    // a cohesive fan along the swing: most drops close to the main direction, a few strays
    const stray = Math.random() < 0.2, s = sp * (0.3 + Math.random() * 0.8), j = stray ? 0.7 : 0.28;
    const vx = _n.x * s + (Math.random() - 0.5) * sp * j, vy = _n.y * s + (Math.random() - 0.35) * sp * j + 0.45, vz = _n.z * s + (Math.random() - 0.5) * sp * j;
    const big = Math.random() < 0.22 + 0.2 * X;
    emit(pos.x + (Math.random() - 0.5) * 0.04, pos.y + (Math.random() - 0.5) * 0.04, pos.z + (Math.random() - 0.5) * 0.04, vx, vy, vz,
      0.45 + Math.random() * (0.5 + 0.5 * X), big ? 0.016 + Math.random() * (0.01 + 0.005 * X) : 0.007 + Math.random() * 0.008, col);
  }
  // a short, faint mist puff at the wound (larger, slow, short-lived; soft edges from 0.032 m up)
  for (let i = 0, m = Math.round(2 + 3 * k * scale); i < m; i++) {
    emit(pos.x, pos.y, pos.z, _n.x * 0.6 * sp * 0.4 + (Math.random() - 0.5) * 0.4, 0.15 + Math.random() * 0.25, _n.z * 0.6 * sp * 0.4 + (Math.random() - 0.5) * 0.4, 0.2 + Math.random() * 0.12, 0.05 + Math.random() * 0.05, col, 0, 0, 0.3);
  }
  drips(pos, Math.round((1 + 3 * k * scale) * (1 + 2 * X)), kind);
}
function drips(pos, n, kind = 'red', spread = 0.05, maxDelay = 0.6) {
  _c.setHex(COLORS[kind] || COLORS.red); const col = { r: _c.r * 0.85, g: _c.g * 0.85, b: _c.b * 0.85 };
  for (let i = 0; i < n; i++) {
    emit(pos.x + (Math.random() - 0.5) * spread, pos.y - Math.random() * 0.04, pos.z + (Math.random() - 0.5) * spread, 0, -0.15 - Math.random() * 0.2, 0,
      1.4, 0.008 + Math.random() * 0.005, col, Math.random() * maxDelay, 1);
  }
}
function updatePoints(dt) {
  if (alive === 0 && !anyPending()) { if (pts.visible) pts.visible = false; return; }
  const A = pPos.array, C = pCol.array, S = pSize.array; let n = 0;
  for (let i = 0; i < N; i++) {
    if (P.life[i] <= 0) { if (A[i * 3 + 1] !== -999) { A[i * 3 + 1] = -999; C[i * 4 + 3] = 0; } continue; }
    if (P.delay[i] > 0) { P.delay[i] -= dt; A[i * 3 + 1] = -999; n++; continue; }
    P.life[i] -= dt; n++;
    const drag = P.drip[i] ? 0.2 : 1.4;
    P.vx[i] -= P.vx[i] * drag * dt; P.vz[i] -= P.vz[i] * drag * dt; P.vy[i] -= 9.8 * dt;
    P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.z[i] += P.vz[i] * dt;
    if (P.y[i] < P.gy[i] + 0.005) { P.life[i] = 0; if (P.size[i] > 0.012 && P.size[i] < 0.032 && P.a[i] > 0.5 && Math.random() < (extra() ? 0.5 : 0.3)) spot(P.x[i], P.z[i], P.r[i] > P.g[i] * 2 ? 'red' : 'sap'); }   // soaked into the ground; a big drop leaves a small spot
    const k = P.life[i] / P.max[i], a = P.life[i] <= 0 ? 0 : Math.min(1, k * 3.5) * P.a[i];
    A[i * 3] = P.x[i]; A[i * 3 + 1] = P.life[i] > 0 ? P.y[i] : -999; A[i * 3 + 2] = P.z[i];
    C[i * 4] = P.r[i]; C[i * 4 + 1] = P.g[i]; C[i * 4 + 2] = P.b[i]; C[i * 4 + 3] = a;
    const Ve = pVel.array; Ve[i * 3] = P.vx[i]; Ve[i * 3 + 1] = P.vy[i]; Ve[i * 3 + 2] = P.vz[i]; S[i] = P.size[i];
  }
  alive = n;
  pPos.needsUpdate = true; pCol.needsUpdate = true; pSize.needsUpdate = true; pVel.needsUpdate = true;
  pts.visible = n > 0;
  const r = game.renderer; let h = 800;
  if (r.xr?.isPresenting) h = r.xr.getBaseLayer?.()?.framebufferHeight || 1800; else h = r.getContext().drawingBufferHeight || 800;
  pMat.uniforms.uPx.value = h;
}
function anyPending() { return false; }

/* ---------------- ground splats: one InstancedMesh (24), lit, wet sheen, polygonOffset, per-instance fade + 4 shapes ---------------- */
function splatTexture() {
  const S = 256, H = 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d'); let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  c.clearRect(0, 0, S, S);
  for (let t = 0; t < 4; t++) {
    const ox = (t % 2) * H, oy = (t >> 1) * H, cx = ox + H / 2, cy = oy + H / 2;
    c.save(); c.beginPath(); c.rect(ox + 2, oy + 2, H - 4, H - 4); c.clip();
    const blob = (x, y, r, a) => { const g = c.createRadialGradient(x, y, r * 0.2, x, y, r); g.addColorStop(0, `rgba(150,150,150,${a})`); g.addColorStop(0.75, `rgba(200,200,200,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };
    // main pool: a few overlapping lobes
    const R = H * (0.16 + 0.04 * rnd());
    for (let i = 0; i < 6; i++) { const a = rnd() * 6.28, d = R * 0.5 * rnd(); blob(cx + Math.cos(a) * d, cy + Math.sin(a) * d, R * (0.55 + 0.4 * rnd()), 0.95); }
    // a directional streak of drops (thrown blood) + satellites
    const dirA = rnd() * 6.28;
    for (let i = 0; i < 9; i++) { const d = R * (0.9 + i * 0.32 + rnd() * 0.2), rr = R * (0.32 - i * 0.03) * (0.6 + 0.5 * rnd()); if (rr < 1.5) break; blob(cx + Math.cos(dirA + (rnd() - 0.5) * 0.35) * d, cy + Math.sin(dirA + (rnd() - 0.5) * 0.35) * d, rr, 0.9); }
    for (let i = 0; i < 14; i++) { const a = rnd() * 6.28, d = R * (1.1 + 1.6 * rnd()); blob(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1.5 + 3.5 * rnd(), 0.85); }
    c.restore();
  }
  // alpha from coverage: sharpen the soft blobs into liquid edges (centre darker = thicker)
  const img = c.getImageData(0, 0, S, S), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255, edge = Math.min(1, Math.max(0, (a - 0.28) / 0.22));
    const thick = Math.min(1, a * 1.15);
    d[i] = d[i + 1] = d[i + 2] = Math.round(255 * (1 - 0.35 * thick)); d[i + 3] = Math.round(255 * edge * 0.92);
  }
  c.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = true; tex.anisotropy = 4;
  return tex;
}
function makeDecals() {
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  dFade = new THREE.InstancedBufferAttribute(new Float32Array(DECALS), 1).setUsage(THREE.DynamicDrawUsage);
  dTile = new THREE.InstancedBufferAttribute(new Float32Array(DECALS * 2), 2);
  geo.setAttribute('aFade', dFade); geo.setAttribute('aTile', dTile);
  const mat = new THREE.MeshStandardMaterial({ map: splatTexture(), roughness: 0.42, metalness: 0, envMapIntensity: 0.35, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aFade; attribute vec2 aTile; varying float vFade;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = vMapUv * 0.5 + aTile;\n#endif\n vFade = aFade;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\n diffuseColor.a *= vFade; diffuseColor.rgb *= mix(0.55, 1.0, vFade);');
  };
  mat.customProgramCacheKey = () => 'ss27bloodsplat';
  dMesh = new THREE.InstancedMesh(geo, mat, DECALS); dMesh.name = 'bloodSplats';
  dMesh.frustumCulled = false; dMesh.castShadow = false; dMesh.receiveShadow = true; dMesh.renderOrder = 1; dMesh.visible = false;
  _m.makeScale(0, 0, 0); for (let i = 0; i < DECALS; i++) { dMesh.setMatrixAt(i, _m); dMesh.setColorAt(i, _c.setHex(0x6a0b08)); decals.push({ t: 0, life: 0, size: 0 }); }
  dMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  game.scene.add(dMesh);
}
/** small spots from drops that land: only into free or old places, so they never push out the splat of a kill */
function spot(x, z, kind) { const D = decals[(dHead + 1) % DECALS]; if (D.life > 0 && D.t < 6) return; splat(x, z, 0.07 + Math.random() * 0.08, kind); }
function splat(x, z, size = 0.4, kind = 'red') {
  if (!isOn()) return;
  const W = game.world; const y = groundY(x, z), ht = W?.heightAt ? W.heightAt(x, z) : y;
  // terrain normal from height samples (on walkable tops: flat)
  if (W?.heightAt && Math.abs(y - ht) < 0.02) {
    const e = 0.25; _n.set(W.heightAt(x - e, z) - W.heightAt(x + e, z), 2 * e, W.heightAt(x, z - e) - W.heightAt(x, z + e)).normalize();
    if (_n.y < 0.6) _n.set(0, 1, 0);
  } else _n.set(0, 1, 0);
  const i = dHead = (dHead + 1) % DECALS, D = decals[i];
  D.t = 0; D.life = extra() ? 90 : 30; D.hold = extra() ? 45 : 8; D.grow = 0; D.size = size * (0.85 + Math.random() * 0.3) * (extra() && size > 0.2 ? 1.35 : 1);
  _q.setFromUnitVectors(_u.set(0, 1, 0), _n).multiply(_q2.setFromAxisAngle(_u, Math.random() * Math.PI * 2));
  _m.compose(_v.set(x, y + 0.012, z), _q, _s.set(D.size, 1, D.size)); dMesh.setMatrixAt(i, _m); dMesh.instanceMatrix.needsUpdate = true;
  dTile.setXY(i, (Math.random() < 0.5 ? 0 : 0.5), (Math.random() < 0.5 ? 0 : 0.5)); dTile.needsUpdate = true;
  dFade.setX(i, 1); dFade.needsUpdate = true;
  dMesh.setColorAt(i, _c.setHex(kind === 'sap' ? 0x3a4416 : 0x6a0b08)); dMesh.instanceColor.needsUpdate = true;   // [vis] each splat its own colour (sap used to turn old blood green)
  dAny = true; dMesh.visible = true; return i;
}
/** [gore] a pool that spreads slowly under a fallen body */
function pool(x, z, size, kind) { const i = splat(x, z, size, kind); if (i == null) return; const D = decals[i]; D.grow = 3.2; dMesh.getMatrixAt(i, D.m || (D.m = new THREE.Matrix4())); D.gs = 0.25; dMesh.setMatrixAt(i, _m.copy(D.m).scale(_s.set(0.25, 1, 0.25))); dMesh.instanceMatrix.needsUpdate = true; }
/** [halves] drops from an open cut ; a half hits the ground */
function drip(p, kind, spread) { if (isOn()) drips(p, extra() ? 4 : 1, kind, spread, 0.05); }
function landed(p, kind, k) { if (!isOn()) return; if (extra()) { pool(p.x, p.z, 1.1 * k, kind); _v.set(p.x, groundY(p.x, p.z) + 0.08, p.z); _w.set(Math.random() - 0.5, 0.7, Math.random() - 0.5); spray(_v, _w, 0.5, kind, 0.6); } else splat(p.x, p.z, 0.55 * k, kind); }
/** [halves] a body comes apart (axe, katana): a burst along the cut */
function cut(e, c, slide, d) {
  if (!isOn()) return; const kind = kindOf(e); if (!kind || !c) return;
  if (!extra()) { _w.copy(slide); _w.y += 0.35; spray(c, _w, 0.8, kind, 1); return; }
  _w.copy(slide); _w.y += 0.35; spray(c, _w, 1, kind, 1.3); _w.copy(slide).multiplyScalar(-0.5).addScaledVector(d, 0.8); _w.y += 0.5; spray(c, _w, 0.8, kind, 0.8);
}
function updateDecals(dt) {
  if (!dAny) return;
  let any = false;
  for (let i = 0; i < DECALS; i++) {
    const D = decals[i]; if (D.life <= 0) continue;
    D.t += dt;
    if (D.grow > 0) { D.grow -= dt; const g = 1 - Math.max(0, D.grow) / 3.2, s = 0.25 + 0.75 * (1 - (1 - g) * (1 - g)); dMesh.setMatrixAt(i, _m.copy(D.m).scale(_s.set(s, 1, s))); dMesh.instanceMatrix.needsUpdate = true; }
    const f = D.t < D.hold ? 1 : Math.max(0, 1 - (D.t - D.hold) / (D.life - D.hold));   // holds 8 s, gone by 30 s
    dFade.setX(i, f);
    if (f <= 0) { D.life = 0; _m.makeScale(0, 0, 0); dMesh.setMatrixAt(i, _m); dMesh.instanceMatrix.needsUpdate = true; } else any = true;
  }
  dFade.needsUpdate = true; dAny = any; dMesh.visible = any;
}

/* ---------------- wet blade: patch clones of the held weapon's metal materials (blade, fuller, fittings) ---------------- */
function dressWeapon(w) {
  undressWeapon();
  if (!isOn() || !w?.group) return;
  const uni = { uBW: { value: new Float32Array(8) }, uBB: { value: new THREE.Vector3() }, uBT: { value: new THREE.Vector3(0, 1, 0) }, uBC: { value: new THREE.Color(BLADE_COL.red) } };
  blade.w = w; blade.uni = uni; blade.bins.fill(0); blade.any = false; blade.mats.length = 0;
  const cache = new Map();
  w.group.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const swap = (m) => {
      if (!m || !m.isMeshStandardMaterial || (m.metalness ?? 0) < 0.5) return m;
      if (cache.has(m)) return cache.get(m);
      const c = m.clone(); const orig = m.onBeforeCompile, key = m.customProgramCacheKey?.call(m) || '';
      c.onBeforeCompile = (sh, r) => { try { orig?.call(c, sh, r); } catch (_) {} patchBlade(sh, uni); };
      c.customProgramCacheKey = () => key + '|ss27blood';
      cache.set(m, c); blade.mats.push({ mesh: o, orig: m, clone: c }); return c;
    };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
}
function undressWeapon() {
  if (!blade.w) return;
  for (const e of blade.mats) { try { e.clone.dispose(); } catch (_) {} }
  blade.mats.length = 0; blade.w = null; blade.uni = null; blade.any = false;
}
function patchBlade(sh, uni) {
  Object.assign(sh.uniforms, uni);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBldW; varying vec3 vBldO;')
    .replace('#include <project_vertex>', '#include <project_vertex>\n vBldW = (modelMatrix * vec4(transformed, 1.0)).xyz; vBldO = transformed;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vBldW; varying vec3 vBldO; uniform float uBW[8]; uniform vec3 uBB; uniform vec3 uBT; uniform vec3 uBC;
float bldH(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float bldN(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bldH(i), bldH(i + vec3(1,0,0)), f.x), mix(bldH(i + vec3(0,1,0)), bldH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(bldH(i + vec3(0,0,1)), bldH(i + vec3(1,0,1)), f.x), mix(bldH(i + vec3(0,1,1)), bldH(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 bAx = uBT - uBB; float bT = dot(vBldW - uBB, bAx) / max(1e-5, dot(bAx, bAx));
  float bF = clamp(bT, 0.0, 1.0) * 7.0; int bI = int(floor(bF)); int bJ = min(bI + 1, 7);
  float bW = mix(uBW[bI], uBW[bJ], fract(bF)) * step(-0.02, bT) * step(bT, 1.04);
  float bN = 0.5; if (bW > 0.001) bN = bldN(vBldO * vec3(160.0, 34.0, 160.0)) * 0.65 + bldN(vBldO * vec3(420.0, 90.0, 420.0)) * 0.35;   // [perf] a clean blade pays nothing
  float bloodK = bW > 0.001 ? smoothstep(0.34, 0.6, bW * (0.45 + 0.55 * bN) + (bN - 0.5) * 0.55) : 0.0;
#ifdef USE_COLOR
  bloodK *= 1.0 - 0.55 * smoothstep(0.92, 1.0, vColor.r);   // the sharp edge wipes cleaner than the flats
#endif
  diffuseColor.rgb = mix(diffuseColor.rgb, uBC * (0.55 + 0.6 * bN), bloodK * 0.95);`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, 0.3, bloodK); metalnessFactor = mix(metalnessFactor, 0.04, bloodK * 0.92);`);
}
/** add blood to my blade around a world point (null = middle/upper blade); amt 0..1 */
function wetBlade(pos, amt = 0.35, kind = 'red') {
  if (!isOn() || !blade.uni) return;
  const C = game.combat; if (!C?.base || !C?.tip) return;
  let t = 0.62;
  if (pos) { _v.subVectors(C.tip, C.base); const L = _v.lengthSq(); t = L > 1e-6 ? Math.max(0, Math.min(1, _w.subVectors(pos, C.base).dot(_v) / L)) : 0.6; }
  let tot = 0; for (let i = 0; i < 8; i++) tot += blade.bins[i];
  _c.setHex(BLADE_COL[kind] || BLADE_COL.red); blade.uni.uBC.value.lerp(_c, Math.min(1, amt * 3 / (tot + amt * 3 + 1e-3)));
  for (let i = 0; i < 8; i++) { const d = (i / 7 - t) / 0.17; blade.bins[i] = Math.min(1, blade.bins[i] + amt * Math.exp(-d * d)); }
  blade.any = true;
}
function updateBlade(dt) {
  if (!blade.uni) return;
  const C = game.combat; if (C?.base && C?.tip) { blade.uni.uBB.value.copy(C.base); blade.uni.uBT.value.copy(C.tip); }
  if (!blade.any) return;
  let any = false; const B = blade.uni.uBW.value;
  for (let i = 0; i < 8; i++) { blade.bins[i] = Math.max(0, blade.bins[i] - dt * (extra() ? 0.018 : 0.05)); B[i] = blade.bins[i]; if (blade.bins[i] > 0) any = true; }   // ~20 s from fully wet to clean
  blade.any = any;
}

/* ---------------- hits ---------------- */
/** local sword / skill hit on an enemy (called by combat.hitEnemy after the damage was applied) */
function hitEnemy(e, dealt, opts = {}) {
  if (!e) return false;
  lastLocal.set(e.id, game.time); lastHp.set(e.id, e.hp);
  if (!isOn() || !(dealt > 0) || opts.source === 'venom') return false;
  const kind = kindOf(e); if (!kind) return false;
  const skill = opts.source === 'skill';
  const k = skill ? 0.6 : Math.max(0.15, Math.min(1, opts.factor ?? 0.5));
  const pos = opts.pos || _u.set(e.pos.x, e.pos.y + (e.height || 1.4) * 0.6, e.pos.z);
  _w.copy(opts.dir || _v.set(0, 0, 0)); if (_w.lengthSq() < 1e-6) _w.set(pos.x - game.input.head.pos.x, 0, pos.z - game.input.head.pos.z);
  _w.normalize();
  // out of the wound: blend the follow-through with the surface normal (body axis -> contact) so drops don't start inside the body
  _n.set(pos.x - e.pos.x, 0, pos.z - e.pos.z); if (_n.lengthSq() > 1e-6) { _n.normalize(); _w.multiplyScalar(0.6).addScaledVector(_n, 0.7); }
  _w.y = Math.max(_w.y, -0.15) + 0.3; _w.normalize();
  _v.copy(pos).addScaledVector(_n, 0.03);
  spray(_v, _w, k * (opts.crit ? 1.15 : 1), kind);
  if (extra()) { try { e.model?.stain?.(pos, Math.min(0.3, (0.08 + 0.1 * k) * Math.max(1, (e.height || 1.6) / 1.8)), kind === 'sap' ? 0x46591a : 0x560705); } catch (_) { /* a mark only */ } }
  if (!skill) wetBlade(pos, (0.18 + 0.3 * k) * (extra() ? 1.8 : 1), kind); else wetBlade(null, 0.25, kind);
  if (k > 0.65 || (opts.crit && k > 0.4)) splat(pos.x + _w.x * 0.35 + (Math.random() - 0.5) * 0.2, pos.z + _w.z * 0.35 + (Math.random() - 0.5) * 0.2, 0.22 + 0.2 * k, kind);
  return true;
}
/** my hit on a remote player (duel / PvP) */
function hitPlayer(pos, dir, k = 0.6, peerId) {
  if (peerId != null) lastLocal.set('p' + peerId, game.time);
  if (!isOn() || !pos) return false;
  _w.copy(dir || _v.set(0, 0, 0)); if (_w.lengthSq() < 1e-6) _w.set(0, 0.2, 1); _w.normalize(); _w.y += 0.15;
  spray(pos, _w, k, 'red'); wetBlade(pos, 0.2 + 0.3 * k, 'red');
  if (k > 0.65) splat(pos.x + _w.x * 0.3, pos.z + _w.z * 0.3, 0.3, 'red');
  return true;
}

/* ---------------- other players' hits (no new traffic: derived from enemy HP in snapshots / host damage, and remote HP in pose packets) ---------------- */
function pollRemote(dt) {
  const E = game.enemies, list = E?.list?.();
  if (list) {
    for (const e of list) {
      const was = lastHp.get(e.id); lastHp.set(e.id, e.hp);
      if (was == null || e.dead || !(e.hp < was - Math.max(0.5, (e.maxHp || 100) * 0.004))) continue;
      if (game.time - (lastLocal.get(e.id) ?? -9) < 0.7) continue;   // my own hit (or its host confirmation)
      if (e.burnT > 0) continue;                                     // lava tick, not a blade
      const kind = kindOf(e); if (!kind) continue;
      const k = Math.min(1, 0.3 + (was - e.hp) / (e.maxHp || 100) * 5);
      _v.set(e.pos.x, e.pos.y + (e.height || 1.4) * 0.6, e.pos.z);
      _w.set(Math.random() - 0.5, 0.25, Math.random() - 0.5);
      spray(_v, _w, k, kind, 0.8);
    }
    if (lastHp.size > list.length + 32) { const ids = new Set(list.map((e) => e.id)); for (const id of lastHp.keys()) if (!ids.has(id)) lastHp.delete(id); }
  }
  // remote players: HP drop while some blade (another player's, or mine) is at their body -> a sword hit someone else saw
  pollT -= dt; if (pollT > 0) return; pollT = 0.1;
  const N2 = game.net; if (!N2?.remoteTargets || !N2.remoteHp) return;
  let ts; try { ts = N2.remoteTargets(); } catch (_) { return; }
  const blades = N2.remoteBlades?.() || [];
  for (const t of ts) {
    const hp = N2.remoteHp(t.peerId); if (hp == null) continue;
    const was = lastPHp.get(t.peerId); lastPHp.set(t.peerId, hp);
    if (was == null || !(hp < was) || hp <= 0 && was <= 0) continue;
    if (game.time - (lastLocal.get('p' + t.peerId) ?? -9) < 0.7) continue;
    const caps = t.capsules?.(); const body = caps?.find?.((c) => c.part === 'body'); if (!body) continue;
    _v.addVectors(body.a, body.b).multiplyScalar(0.5);
    let near = false;
    for (const b of blades) if (b && b.peerId !== t.peerId && b.base && b.tip && game.combat?.segSegDist && game.combat.segSegDist(b.base, b.tip, body.a, body.b, _u, _n) < body.r + 0.45) { near = true; break; }
    if (!near) continue;
    _w.subVectors(_v, _u); _w.y = 0.2;
    spray(_v, _w, Math.min(1, 0.4 + (was - hp) / 60), 'red', 0.8);
  }
}

/* ---------------- finisher (combat.js F state): blood at entry/exit, drips from the blade during the hold ---------------- */
function finKindOf(F) { if (!F || F.clean) return null;return F.kind === 'player' ? 'red' : kindOf(F.tgt); }
function finBurst(F, n, speed) {
  if (!isOn() || !F) return false;
  const kind = finKindOf(F); if (!kind) return false;
  const d = F.d;
  if (n >= 10) {
    _w.copy(d).multiplyScalar(-0.45); _w.y += 0.2;                       // out of the entry wound, back along the blade
    spray(F.entry, _w, 0.45, kind, 0.7);
    if (extra() && F.kind === 'enemy') { try { F.tgt?.model?.stain?.(F.entry, 0.2 * Math.max(1, F.r * 1.4), kind === 'sap' ? 0x46591a : 0x560705); if (F.ev === 2) F.tgt?.model?.stain?.(_u.copy(F.C).addScaledVector(d, F.r), 0.2 * Math.max(1, F.r * 1.4)); } catch (_) { /* a mark only */ } }
    if (F.ev === 2) {                                                     // hold: blade through -> exit side
      _v.copy(F.C).addScaledVector(d, F.r + 0.02); _w.copy(d); _w.y += 0.1;
      spray(_v, _w, 0.4, kind, 0.6);
      wetBlade(_v, 0.9, kind); wetBlade(F.entry, 0.7, kind);
      if (!finSplat) { finSplat = true; splat(F.C.x + d.x * 0.15, F.C.z + d.z * 0.15, F.isBoss ? 0.8 : 0.5, kind); }
    }
  } else drips(F.entry, 1, kind, 0.04, 0.1);
  return true;
}
function finUpdate(dt) {
  const C = game.combat, F = C?.finisher; if (!F) return;
  if (F.count !== finCount) { finCount = F.count; finKind = F.active ? finKindOf(F) : null; finSplat = false; dripT = 0; }
  if (!F.active || !finKind) return;
  if (F.ev >= 1) wetBlade(F.entry, dt * 1.5, finKind);
  if (F.ev >= 2 && C.tip) {   // drip from the blade (the part out the far side) during the hold and the pull
    dripT -= dt * (C.timeScale ?? 1);
    if (dripT <= 0) { dripT = 0.11; _v.copy(F.C).addScaledVector(F.d, F.r + 0.02); _u.copy(_v).lerp(C.tip, Math.random() * 0.6); drips(_u, 1, finKind, 0.01, 0); }
  }
}
function clear() {
  for (let i = 0; i < N; i++) P.life[i] = 0; alive = 0; pPos.array.fill(0); for (let i = 0; i < N; i++) pPos.array[i * 3 + 1] = -999; pPos.needsUpdate = true; pts.visible = false;
  for (const D of decals) D.life = 0; _m.makeScale(0, 0, 0); for (let i = 0; i < DECALS; i++) dMesh.setMatrixAt(i, _m); dMesh.instanceMatrix.needsUpdate = true; dAny = false; dMesh.visible = false;
  blade.bins.fill(0); if (blade.uni) blade.uni.uBW.value.fill(0); blade.any = false;
  lastHp.clear(); lastPHp.clear(); lastLocal.clear();
}
