// SwordSlash 27 RPG — core engine (Helper 2): renderer/XR, `game` object, module loading, input, main loop, areas + portals.
import * as THREE from 'three';

const MODULES = ['data', 'textures', 'anim', 'models', 'world', 'gfx', 'audio',  // [gfx] gfx.js = lighting & shadows
  'economy', 'activities', 'ui', 'player', 'combat', 'blood', 'skills', 'animals', 'enemies', 'netsync', 'net', 'body', 'life', 'quests', 'modes', 'versus', 'sandbox', 'trials'];  // [play] activities + the modes that plug into it  // [blood] blood.js  // [anim] animals, life  // [u3] body.js = first-person body (hands/arms/legs)  [u5] netsync.js = interpolation + lag comp
const UPDATE_ORDER = ['player', 'combat', 'skills', 'body', 'enemies', 'activities', 'quests', 'life', 'netsync', 'net', 'blood', 'world', 'gfx', 'ui', 'economy', 'audio'];  // [final] economy = autosave (it was never run: shopping and forging were lost in a crash)  [u5] netsync  // [blood] after net (sees this frame's hits/HP)  // [gfx] [u3] body after combat (hands follow the held weapon)

/* ---------------- renderer / scene ---------------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation?.(1);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1410);
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.03, 300);
camera.position.set(0, 1.65, 0);
const rig = new THREE.Group(); rig.name = 'rig'; rig.add(camera); scene.add(rig);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

/* ---------------- event bus ---------------- */
const listeners = new Map();
function on(evt, fn) { if (!listeners.has(evt)) listeners.set(evt, new Set()); listeners.get(evt).add(fn); return fn; }
function off(evt, fn) { listeners.get(evt)?.delete(fn); }
function emit(evt, data = {}) {
  const set = listeners.get(evt); if (!set) return;
  for (const fn of [...set]) { try { fn(data); } catch (e) { console.error(`[event ${evt}]`, e); } }
}

/* ---------------- input ---------------- */
function makeHand() {
  return { connected: false, grip: null, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), rvel: new THREE.Vector3(),
    trigger: 0, squeeze: 0, a: false, b: false, stick: { x: 0, y: 0 }, stickPress: false,
    pressed: { trigger: false, squeeze: false, a: false, b: false, stick: false },
    _prev: { trigger: 0, squeeze: 0, a: false, b: false, stick: false }, _lastPos: new THREE.Vector3(), _lastLocal: new THREE.Vector3(), _local: new THREE.Vector3(), _has: false, src: null };
}
const input = {
  left: makeHand(), right: makeHand(),
  head: { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), _last: new THREE.Vector3(), _has: false },
  haptic(hand, intensity = 0.5, ms = 40) {
    try {
      const gp = input[hand]?.src?.gamepad; const k = Math.min(1, Math.max(0, intensity)); if (!gp || k <= 0) return;
      const a = gp.hapticActuators?.[0];
      if (a?.pulse) a.pulse(k, ms);
      else gp.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: k, weakMagnitude: k });
    } catch (e) { /* ignore */ }
  },
};
for (let i = 0; i < 2; i++) {
  const grip = renderer.xr.getControllerGrip(i); rig.add(grip);
  const ctrl = renderer.xr.getController(i); rig.add(ctrl);
  grip.userData.index = i;
  const onConn = (e) => { const h = e.data?.handedness; if (h !== 'left' && h !== 'right') return; input[h].grip = grip; input[h].src = e.data; input[h].ray = ctrl; grip.userData.hand = h; emit('controllerConnected', { hand: h }); };
  grip.addEventListener('connected', onConn);
  grip.addEventListener('disconnected', () => { for (const h of ['left', 'right']) if (input[h].grip === grip) { input[h].src = null; input[h].connected = false; } });
}
// debug / test hooks: fake controllers without XR
const debug = {
  fake: false,                          // when true, both hands count as connected and buttons come from debug.buttons
  buttons: { left: {}, right: {} },     // e.g. { trigger:1, squeeze:1, a:true, b:false, stick:{x,y} }
  viewCam: null,                        // render through this camera instead (screenshots)
  setGrip(hand, p, e) {                 // p = rig-local position [x,y,z]; e = euler [x,y,z] or a Quaternion
    const h = input[hand]; const grip = h.grip || rig.children.find((c) => c.userData.index === (hand === 'right' ? 0 : 1));
    h.grip = grip; grip.visible = true; grip.position.set(...p);
    if (e && e.isQuaternion) grip.quaternion.copy(e); else grip.rotation.set(...(e || [0, 0, 0]));
    grip.matrix.compose(grip.position, grip.quaternion, grip.scale); grip.matrixWorldNeedsUpdate = true;
  },
  setHead(p, e) { camera.position.set(...p); if (e) camera.rotation.set(...e); camera.updateMatrix(); },
  step(n = 1) { for (let i = 0; i < n; i++) frame(); },
};

/* [final] recentre (hold the Quest button): the headset's origin moves under us. Keep the player standing on the same spot and
   facing the same way in the world (no jump through walls), and bring an open menu back in front of them. */
let recentred = false;
const _rc = new THREE.Vector3(), _re = new THREE.Euler();
const headYaw = (q) => _re.setFromQuaternion(q, 'YXZ').y;
function applyRecentre(hd) {
  recentred = false; if (!hd._has) return;
  const yaw = headYaw(hd.quat);
  rig.updateMatrixWorld(true); camera.getWorldQuaternion(_hq); rig.rotation.y += yaw - headYaw(_hq);
  rig.updateMatrixWorld(true); _rc.setFromMatrixPosition(camera.matrixWorld);
  rig.position.x += hd.pos.x - _rc.x; rig.position.z += hd.pos.z - _rc.z; rig.updateMatrixWorld(true);
  if (game.player) game.player.teleported = true;   // hands jumped too: not a swing
  input.left._has = input.right._has = false;
  emit('recentred', {});
}
/* [final] left VR (session ended): the world waits. System menu open while playing alone: the game pauses. */
let leftVR = false;
const alone = () => !((game.net?.status?.peers | 0) > 0);

const xrBlurred = () => renderer.xr.isPresenting && renderer.xr.getSession()?.visibilityState === 'visible-blurred';   // [store]
const _v = new THREE.Vector3();
function readHand(h, name, dt) {
  const fake = debug.fake;
  const gp = h.src?.gamepad;
  h.connected = !!(h.grip && (gp || fake));
  if (h.grip) {
    h.grip.updateWorldMatrix(true, false);
    h.grip.matrixWorld.decompose(h.pos, h.quat, _v);
    h._local.setFromMatrixPosition(h.grip.matrix);
  }
  if (h._has && dt > 0) {
    h.vel.subVectors(h.pos, h._lastPos).divideScalar(dt);
    // rig-space velocity (ignores locomotion/turning), expressed in world orientation
    h.rvel.subVectors(h._local, h._lastLocal).divideScalar(dt).applyQuaternion(rig.quaternion);
  }
  h._lastPos.copy(h.pos); h._lastLocal.copy(h._local); h._has = !!h.grip;
  let trig = 0, sq = 0, a = false, b = false, sx = 0, sy = 0, sp = false;
  if (gp) {
    const B = gp.buttons;
    trig = B[0]?.value || 0; sq = B[1]?.value || 0; sp = !!B[3]?.pressed; a = !!B[4]?.pressed; b = !!B[5]?.pressed;
    const ax = gp.axes; sx = ax[2] ?? ax[0] ?? 0; sy = ax[3] ?? ax[1] ?? 0;
  }
  if (xrBlurred()) { trig = sq = sx = sy = 0; a = b = sp = false; }   // [store] a system menu is open over the game: ignore input
  if (fake) {
    const f = debug.buttons[name] || {};
    trig = f.trigger ?? trig; sq = f.squeeze ?? sq; a = f.a ?? a; b = f.b ?? b; sp = f.stickPress ?? sp;
    if (f.stick) { sx = f.stick.x; sy = f.stick.y; }
  }
  if (Math.abs(sx) < 0.12) sx = 0; if (Math.abs(sy) < 0.12) sy = 0;
  h.trigger = trig; h.squeeze = sq; h.a = a; h.b = b; h.stick.x = sx; h.stick.y = sy; h.stickPress = sp;
  const p = h._prev, P = h.pressed;
  P.trigger = trig > 0.55 && p.trigger <= 0.55; P.squeeze = sq > 0.55 && p.squeeze <= 0.55;
  P.a = a && !p.a; P.b = b && !p.b; P.stick = sp && !p.stick;
  p.trigger = trig; p.squeeze = sq; p.a = a; p.b = b; p.stick = sp;
}
const _hq = new THREE.Quaternion(), _hs = new THREE.Vector3();
function readInput(dt) {
  if (renderer.xr.isPresenting) renderer.xr.updateCamera?.(camera);
  rig.updateMatrixWorld(true);
  const hd = input.head;
  if (recentred) applyRecentre(hd);   // [final]
  camera.matrixWorld.decompose(hd.pos, hd.quat, _hs);
  if (hd._has && dt > 0) hd.vel.subVectors(hd.pos, hd._last).divideScalar(dt);
  hd._last.copy(hd.pos); hd._has = true;
  readHand(input.left, 'left', dt); readHand(input.right, 'right', dt);
}

/* ---------------- the game object ---------------- */
const clock = new THREE.Clock();
const game = window.__game = {
  THREE, renderer, scene, camera, rig, clock, time: 0, dt: 0, frameNo: 0,
  on, off, emit, input, debug,
  state: null, player: null, world: null, models: null, data: null, textures: null,
  combat: null, skills: null, enemies: null, ui: null, economy: null, net: null, audio: null,
  modules: {}, loading: false, area: null,
  loadArea, fadeTo, isFloorUnlocked, frame,
};

/* ---------------- fade (sphere around the head) ---------------- */
const fadeMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
const fadeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 8), fadeMat);
fadeMesh.renderOrder = 10000; fadeMesh.frustumCulled = false; fadeMesh.visible = false; camera.add(fadeMesh);
let fadeFrom = 0, fadeTarget = 0, fadeT0 = 0, fadeDur = 0.0001;
function fadeTo(target, secs = 0.25, color) {
  if (color !== undefined) fadeMat.color.set(color);
  fadeFrom = fadeMat.opacity; fadeTarget = target; fadeT0 = performance.now(); fadeDur = Math.max(0.0001, secs * 1000);
  return new Promise((res) => setTimeout(res, secs * 1000 + 16));
}
function updateFade() {
  const k = Math.min(1, (performance.now() - fadeT0) / fadeDur);
  fadeMat.opacity = fadeFrom + (fadeTarget - fadeFrom) * k;
  fadeMesh.visible = fadeMat.opacity > 0.003;
}

/* ---------------- fallback world (only if world.js is missing / broken) ---------------- */
function makeFallbackWorld() {
  let group = null;
  const w = {
    area: null, portals: [], npcs: [], enemySpawns: [], bossArena: null, fallback: true,
    async load(id) {
      if (group) { scene.remove(group); group.traverse((o) => { o.geometry?.dispose?.(); }); }
      group = new THREE.Group(); scene.add(group); w.area = id;
      const col = { hub: 0x6a5a48, floor1: 0x3f5a2e, floor2: 0x3a2a24, floor3: 0xd8e2ea }[id] || 0x555555;
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: col, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2; group.add(ground);
      group.add(new THREE.HemisphereLight(0xfff2dd, 0x443322, 1.6));
      const sun = new THREE.DirectionalLight(0xffe2b0, 1.6); sun.position.set(20, 30, 10); group.add(sun);
      scene.fog = new THREE.Fog(0x9aa4ae, 30, 120); scene.background = new THREE.Color(0x9aa4ae);
      const pad = (x, z, target, label) => {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.08, 24), new THREE.MeshBasicMaterial({ color: 0x66aaff }));
        m.position.set(x, 0.04, z); group.add(m); w.portals.push({ pos: new THREE.Vector3(x, 0, z), radius: 1, target, label });
      };
      w.portals = []; w.enemySpawns = []; w.bossArena = null; w.npcs = [];
      if (id === 'hub') { pad(-3, -8, 'floor1', 'Mossfall Wilds'); pad(0, -8, 'floor2', 'Cindervale'); pad(3, -8, 'floor3', 'Rimeholt Peaks'); }
      else {
        pad(0, 6, 'hub', 'Emberhold');
        for (let i = 0; i < 5; i++) w.enemySpawns.push({ pos: new THREE.Vector3(-14 + i * 7, 0, -14 - (i % 2) * 6), radius: 4 });
        w.bossArena = { pos: new THREE.Vector3(0, 0, -45), radius: 12, gate: null };
        const n = +id.slice(5); if (n < 3) pad(0, -60, 'floor' + (n + 1), 'Next floor');
      }
    },
    heightAt() { return 0; },
    collide(pos) { return pos; },
    spawn(id) { return { pos: new THREE.Vector3(0, 0, id === 'hub' ? 0 : 3), yaw: 0 }; },
    update() {},
  };
  return w;
}

/* ---------------- areas + portals ---------------- */
function isFloorUnlocked(areaId) {
  if (!areaId || !areaId.startsWith('floor')) return true;
  return (+areaId.slice(5) || 1) <= (game.state?.unlockedFloor || 1);
}
let portalArmed = false, portalToastT = 0, loadSeq = 0;
async function loadArea(areaId, opts = {}) {
  if (game.loading && !opts.force) return false;
  if (!opts.activity && !isFloorUnlocked(areaId)) { emit('toast', { text: 'That floor is sealed. Defeat the previous floor\'s boss first.' }); return false; }
  const seq = ++loadSeq; game.loading = true;
  try {
    if (!opts.instant) await fadeTo(1, 0.22);
    emit('areaLeaving', { area: game.area, next: areaId });
    try { await game.world.load(areaId); }
    catch (e) { console.error('[world.load]', areaId, e); if (!game.world.fallback) { game.world = makeFallbackWorld(); await game.world.load(areaId); } }
    game.area = areaId;
    const sp = (opts.spawn) || game.world.spawn?.(areaId) || { pos: new THREE.Vector3(), yaw: 0 };
    if (game.player?.teleport) game.player.teleport(sp.pos, sp.yaw || 0);
    else { rig.position.copy(sp.pos); rig.rotation.y = sp.yaw || 0; }
    if (game.player) game.player.area = areaId;
    portalArmed = false;
    emit('areaChanged', { area: areaId });
    try { await game.gfx?.warm?.(); } catch (e) { console.warn('[warm]', e); }   // [final] compile + upload everything while it is still dark
  } finally {
    if (seq === loadSeq) game.loading = false;
    fadeTo(0, 0.35);
  }
  return true;
}
const _hp = new THREE.Vector3();
function checkPortals(dt) {
  portalToastT -= dt;
  if (game.ui?.interactTravel) return;   // [u4] travel only by pressing Y while standing on the pad (ui.js updateInteract)
  const portals = game.world?.portals; if (!portals || game.loading || !game.player?.alive) return;
  _hp.copy(input.head.pos);
  let inside = null;
  for (const p of portals) { const dx = _hp.x - p.pos.x, dz = _hp.z - p.pos.z; if (dx * dx + dz * dz < p.radius * p.radius) { inside = p; break; } }
  if (!inside) { portalArmed = true; return; }
  if (!portalArmed) return;
  if (!isFloorUnlocked(inside.target)) {
    if (portalToastT <= 0) { emit('toast', { text: `${inside.label || inside.target} is sealed — defeat the boss of the floor before it.` }); portalToastT = 4; }
    return;
  }
  portalArmed = false;
  loadArea(inside.target);
}

/* ---------------- main loop ---------------- */
function frame() {
  let dt = window.__dt != null ? window.__dt : clock.getDelta();
  if (window.__dt != null) clock.getDelta();
  dt = Math.min(0.05, Math.max(0, dt));
  game.dt = dt; game.time += dt; game.frameNo++;
  readInput(dt);
  if ((leftVR || xrBlurred()) && alone()) {   // [final] paused; the room connection and the way back stay alive
    try { game.net?.update?.call(game.net, dt); game.modules.net?.update?.(dt); } catch (e) { /* logged by net */ }
    game.time -= dt;   // cooldowns and buffs wait too
    updateFade(); renderHands(); return;
  }
  if (leftVR && game.player) game.player.invuln = Math.max(game.player.invuln, 1);
  for (const name of UPDATE_ORDER) {
    const api = game[name]; const mod = game.modules[name];
    const fn = (api && typeof api.update === 'function') ? api.update : (mod && typeof mod.update === 'function' ? mod.update : null);
    if (!fn) continue;
    try { fn.call(api || mod, dt); } catch (e) { if (!fn._err || fn._err++ < 3) { fn._err = fn._err || 1; console.error(`[${name}.update]`, e); } }
    if (name === 'player') checkPortals(dt);
  }
  updateFade();
  renderHands();
}
function renderHands() {
  // [store] Quest menu open over the game: keep drawing, but without the player's own hands and weapon
  if (xrBlurred()) {
    const hide = [game.body?.mesh, game.combat?.weapon?.group].filter((o) => o && o.visible);
    for (const o of hide) o.visible = false;
    renderer.render(scene, camera);
    for (const o of hide) o.visible = true;
    return;
  }
  renderer.render(scene, debug.viewCam || camera);
}

/* ---------------- boot ---------------- */
const menu = document.getElementById('menu'), btn = document.getElementById('vrBtn'), note = document.getElementById('vrNote');
const bar = document.querySelector('#loadBar > div');
async function boot() {
  let i = 0;
  const files = {}; for (const name of MODULES) { files[name] = import(`./${name}.js`); files[name].catch(() => {}); }   // [final] download all modules at once, start them in order
  for (const name of MODULES) {
    i++; bootFrac = i / (MODULES.length + 2); if (bar) bar.style.width = Math.round((i / MODULES.length) * 100) + '%';
    let mod;
    try { mod = await files[name]; }
    catch (e) { console.warn(`[boot] module ${name} not loaded:`, e?.message || e); continue; }
    game.modules[name] = mod;
    if (name === 'data') game.data = mod;
    try {
      const ret = typeof mod.init === 'function' ? await mod.init(game) : undefined;
      if (ret && typeof ret === 'object') game[name] = ret;
      else if (!game[name]) game[name] = mod;
    } catch (e) { console.error(`[boot] ${name}.init failed:`, e); if (!game[name]) game[name] = null; }
    if (name === 'economy' || (name === 'ui' && !game.state)) ensureState();
    if (name === 'world' && !game.world?.load) game.world = null;
  }
  ensureState();
  if (!game.world || !game.world.load) { console.warn('[boot] using fallback world'); game.world = makeFallbackWorld(); }
  game.booted = true;
  emit('booted', {});
  await loadArea('hub', { instant: true, force: true });
  renderer.setAnimationLoop(frame);
  game.ready = true; if (xrSession) emit('vrStart', {});   // [store] already in VR (installed app)
  note.textContent = 'Meta Quest';
  setupVR();
}
function ensureState() {
  if (game.state) return;
  game.state = game.data?.defaultState ? game.data.defaultState() : { name: 'Wanderer', level: 1, xp: 0, money: 50, unlockedFloor: 1, bossesBeaten: [], inventory: [], equipped: {}, crystals: {}, settings: { turn: 'snap', snapDeg: 30, vol: 0.8, gfx: 'high', dominant: 'right' } };
}
/* [store] The installed Quest app has no page to tap: it goes into VR by itself and shows a loading screen there. */
const IN_APP = window.getDigitalGoodsService !== undefined;
let xrSession = null, bootFrac = 0;
const loading = (() => {
  const sc = new THREE.Scene(); sc.background = new THREE.Color(0x14100d);
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256; const g = cv.getContext('2d');
  g.textAlign = 'center'; g.fillStyle = '#fbf1dc'; g.font = '800 104px system-ui, sans-serif'; g.fillText('SWORDSLASH 27', 512, 120);
  g.fillStyle = '#d8cbb0'; g.font = '500 44px system-ui, sans-serif'; g.fillText('THE FLOORS OF EMBERHOLD', 512, 200);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  const mat = (o) => new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, ...o });
  const title = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.5), mat({ map: t, transparent: true })); title.position.set(0, 1.65, -2.6);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.05), mat({ color: 0x3a2f27 })); back.position.set(0, 1.28, -2.6);
  const geo = new THREE.PlaneGeometry(1.5, 0.05); geo.translate(0.75, 0, 0);
  const fill = new THREE.Mesh(geo, mat({ color: 0xf3c13c })); fill.position.set(-0.75, 1.28, -2.59); fill.scale.x = 0.001;
  sc.add(title, back, fill);
  return { frame() { fill.scale.x += (Math.max(0.02, bootFrac) - fill.scale.x) * 0.12; renderer.render(sc, camera); } };
})();
let entering = false;   // [final] a second tap while VR is starting broke the first one
async function enterVR() {
  if (xrSession || entering) return;
  entering = true;
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'layers'] });
    xrSession = session;
    session.addEventListener('end', () => { xrSession = null; if (game.ready) leftVR = true; menu.style.display = 'flex'; btn.textContent = 'PLAY IN VR'; });
    let gfx = game.state?.settings?.gfx;
    if (!gfx) { try { gfx = JSON.parse(localStorage.getItem('ss27rpg-save') || '{}').settings?.gfx; } catch (e) { /* first run */ } }
    renderer.xr.setFramebufferScaleFactor?.(gfx === 'fast' ? 0.85 : 1.0);
    await renderer.xr.setSession(session);
    renderer.xr.setFoveation?.(1);   // [final] a new session starts at the browser's default
    try { if (session.supportedFrameRates && [...session.supportedFrameRates].includes(72)) await session.updateTargetFrameRate(72); } catch (e) { /* keep the headset's rate */ }   // [final] Quest 3 starts at 90 Hz: 72 leaves 25% more time per frame
    renderer.xr.getReferenceSpace()?.addEventListener('reset', () => { recentred = true; });   // [final]
    leftVR = false;
    menu.style.display = 'none'; btn.textContent = 'EXIT VR';
    if (game.ready) emit('vrStart', {});
  } catch (e) { console.error(e); note.textContent = 'Could not start VR: ' + (e.message || e); xrSession = null; }
  entering = false;
}
if (IN_APP && navigator.xr) { renderer.setAnimationLoop(loading.frame); enterVR(); }
async function setupVR() {
  const xr = navigator.xr;
  const ok = xr && await xr.isSessionSupported('immersive-vr').catch(() => false);
  if (!ok) { btn.disabled = true; note.textContent = 'Open this page in the Meta Quest browser to play in VR.'; return; }
  btn.disabled = false;
  btn.onclick = () => { if (xrSession) xrSession.end(); else enterVR(); };
}
boot().catch((e) => { console.error('[boot]', e); note.textContent = 'Error while loading: ' + (e.message || e); });
