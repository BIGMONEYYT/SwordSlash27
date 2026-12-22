// net.js — multiplayer: rooms per area (sharded), presence + avatars, shared enemies, party, trade, duel.  (Helper 3)
// Transport: PeerJS (global `Peer`, free public broker) star topology — room host holds the id `ss27rpg-<area>-<n>` and relays.
//            `?net=bc` = BroadcastChannel transport (two tabs, local testing), `?net=off` = solo.
// See the API object at the bottom; UI events: net:status net:players net:party net:request net:requestClosed net:trade net:duel
const MAX_PER_ROOM = 8, SHARDS = 6, POSE_HZ = 15, SNAP_HZ = 10, TIMEOUT = 9000;
const DUEL_HP = 200;
let game = null, T = null, mode = 'off';
let selfPid = '', room = null, area = null, joining = false, joinSeq = 0;
const remotes = new Map();
let party = null;                 // { id, leader, members:[pid], names:{pid:name} }
let trade = null, duel = null;
const pendingReq = new Map();     // rid -> {kind, to}
const incomingReq = new Map();    // rid -> {kind, from}
const lastHit = new Map();        // enemyId -> pid (host)
let poseT = 0, snapT = 0, infoT = 0, pruneT = 0, origEmit = null, origDamage = null;
const status = { enabled: false, connected: false, room: '', roomLabel: '', isHost: false, peers: 0, text: 'Offline', mode: 'off' };
const AREA_NAMES = { hub: 'Emberhold' };
const r3 = (x) => Math.round(x * 1000) / 1000;
const now = () => performance.now();
let clientPeer = null;
// [u3] PvP Mode: 'normal' | 'pvp'. Part of every room id, so PvP-Mode players only ever meet PvP-Mode players.
let gameMode = 'normal';
const MODE_KEY = 'ss27rpg-mode';
function roomPrefix() { return gameMode === 'pvp' ? 'ss27rpg-pvp' : 'ss27rpg'; }
function modeTag() { return gameMode === 'pvp' ? 'PvP · ' : ''; }

const netLog = [];
function log(...a) { netLog.push((performance.now() / 1000).toFixed(1) + ' ' + a.join(' ')); if (netLog.length > 60) netLog.shift(); }
function emit(evt, data) { (origEmit || game.emit)?.call(game, evt, data); }
function toast(text, kind) { emit('toast', { text, kind }); }
function me() { return game.state || {}; }
function myInfo() {
  const eco = game.economy; const w = eco?.equipped?.('weapon'), a = eco?.equipped?.('armor');
  return { t: 'info', name: me().name || 'Player', level: me().level || 1, weapon: w?.id || null, wupg: w?.upg || 0, armor: a?.id || null, area, partyId: party?.id || null, inDuel: !!duel, mode: gameMode };
}
function setStatus(o) { Object.assign(status, o); status.peers = remotes.size; emit('net:status', status); }
function areaName(a) { return AREA_NAMES[a] || game.data?.FLOORS?.find((f) => f.id === a)?.name || a; }

/* ======================= transports ======================= */
// A room: { isHost, hostPid, label, send(msg) (msg.to optional), close() } with callbacks set by net: onMsg(msg), onGone(pid), onHost(), onLost()
function peerOpts() { return { debug: 0, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:global.stun.twilio.com:3478' }] } }; }
function waitPeer(peer, ms = 9000) {
  return new Promise((res) => {
    let done = false; const fin = (v) => { if (!done) { done = true; clearTimeout(to); res(v); } };
    const to = setTimeout(() => fin({ err: 'timeout' }), ms);
    peer.on('open', () => fin({ ok: true })); peer.on('error', (e) => fin({ err: e?.type || 'error' }));
  });
}
async function getClientPeer() {
  if (clientPeer && !clientPeer.destroyed && !clientPeer.disconnected) return clientPeer;
  try { clientPeer?.destroy(); } catch (_) {}
  for (let i = 0; i < 3; i++) {
    const p = new window.Peer('ss27rpg-p-' + selfPid + (i ? '-' + Math.random().toString(36).slice(2, 6) : ''), peerOpts());
    const r = await waitPeer(p); if (r.ok) { clientPeer = p; p.on('disconnected', () => { try { p.reconnect(); } catch (_) {} }); return p; }
    try { p.destroy(); } catch (_) {}
    if (r.err !== 'unavailable-id') await sleep(800);
  }
  return null;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function hostRoom(peer, label) {
  const conns = new Map();   // pid -> conn
  const R = { isHost: true, hostPid: selfPid, label, closed: false };
  const relay = (msg, exceptPid) => {
    if (msg.to) { if (msg.to === selfPid) return; const c = conns.get(msg.to); if (c?.open) c.send(msg); return; }
    for (const [pid, c] of conns) if (pid !== exceptPid && c.open) c.send(msg);
  };
  peer.on('connection', (conn) => {
    let pid = null;
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (!pid) {
        if (msg.t !== 'hello' || !msg.pid) return;
        if (conns.size >= MAX_PER_ROOM - 1) { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); return; }
        pid = String(msg.pid); const old = conns.get(pid); if (old && old !== conn) try { old.close(); } catch (_) {}
        conns.set(pid, conn); conn.send({ t: 'welcome', hostPid: selfPid, peers: [...conns.keys()] }); return;
      }
      msg.from = pid;   // stamp sender (no spoofing)
      if (!msg.to || msg.to === selfPid) R.onMsg?.(msg);
      if (msg.to !== selfPid) relay(msg, pid);
    });
    conn.on('close', () => { if (pid && conns.get(pid) === conn) { conns.delete(pid); R.onGone?.(pid); relay({ t: 'bye', from: pid }); } });
    conn.on('error', () => {});
  });
  peer.on('disconnected', () => { if (!R.closed) try { peer.reconnect(); } catch (_) {} });
  peer.on('error', (e) => { if (e?.type === 'network' || e?.type === 'server-error') console.warn('[net] host peer', e.type); });
  R.send = (msg) => { msg.from = selfPid; relay(msg, null); };
  R.close = () => { R.closed = true; for (const c of conns.values()) try { c.close(); } catch (_) {} try { peer.destroy(); } catch (_) {} };
  R.count = () => conns.size;
  return R;
}
function clientRoom(conn, hostPid, label) {
  const R = { isHost: false, hostPid, label, closed: false };
  conn.on('data', (msg) => { if (msg && typeof msg === 'object' && msg.t !== 'welcome') R.onMsg?.(msg); });
  conn.on('close', () => { if (!R.closed) { R.closed = true; R.onLost?.(); } });
  conn.on('error', () => {});
  R.send = (msg) => { msg.from = selfPid; if (conn.open) conn.send(msg); };
  R.close = () => { R.closed = true; try { conn.close(); } catch (_) {} };
  return R;
}
function tryJoin(peer, hostId) {
  return new Promise((res) => {
    let done = false; const fin = (v) => { if (!done) { done = true; clearTimeout(to); peer.off?.('error', onErr); res(v); } };
    const conn = peer.connect(hostId, { serialization: 'json', reliable: true });
    const to = setTimeout(() => { try { conn.close(); } catch (_) {} fin({ err: 'gone' }); }, 9000);
    const onErr = (e) => { if (e?.type === 'peer-unavailable') fin({ err: 'gone' }); };
    peer.on('error', onErr);
    conn.on('open', () => conn.send({ t: 'hello', pid: selfPid }));
    conn.on('data', (m) => { if (m?.t === 'welcome') fin({ conn, hostPid: m.hostPid }); else if (m?.t === 'full') { fin({ err: 'full' }); try { conn.close(); } catch (_) {} } });
    conn.on('error', () => fin({ err: 'gone' }));
  });
}
async function joinPeer(areaId, seq) {
  const cp = await getClientPeer(); if (seq !== joinSeq) return null;
  if (!cp) { setStatus({ connected: false, text: 'Cannot reach the multiplayer server' }); return null; }
  let gone = 0;
  for (let n = 1; n <= SHARDS; n++) {
    if (seq !== joinSeq) return null;
    const hostId = `${roomPrefix()}-${areaId}-${n}`; const label = `${modeTag()}${areaName(areaId)} · world ${n}`;
    setStatus({ text: `Joining ${label}…` });
    const hp = new window.Peer(hostId, peerOpts()); const r = await waitPeer(hp);
    if (seq !== joinSeq) { try { hp.destroy(); } catch (_) {} return null; }
    if (r.ok) return hostRoom(hp, label);
    try { hp.destroy(); } catch (_) {}
    if (r.err !== 'unavailable-id') { await sleep(1500); if (++gone < 4) { n--; continue; } return null; }
    const j = await tryJoin(cp, hostId);
    if (seq !== joinSeq) { try { j.conn?.close(); } catch (_) {} return null; }
    if (j.conn) return clientRoom(j.conn, j.hostPid, label);
    if (j.err === 'full') continue;
    // id taken but host unreachable (just left / migrating) -> retry this shard a few times
    if (++gone < 5) { await sleep(600 + Math.random() * 900); n--; continue; }
  }
  setStatus({ text: 'All worlds are full' }); return null;
}

function bcRoom(areaId, n) {
  return new Promise((res) => {
    const ch = new BroadcastChannel(`${roomPrefix()}-bc-${areaId}-${n}`); const seen = new Map();
    const R = { isHost: false, hostPid: selfPid, label: `${modeTag()}${areaName(areaId)} · world ${n}`, closed: false, bc: true };
    const recompute = () => {
      let h = selfPid; for (const p of seen.keys()) if (p < h) h = p;
      const was = R.hostPid; R.hostPid = h; R.isHost = h === selfPid; if (was !== h) R.onHost?.();
    };
    ch.onmessage = (ev) => {
      const m = ev.data; if (!m || m.from === selfPid || R.closed) return;
      const known = seen.has(m.from); seen.set(m.from, now()); if (!known) recompute();
      if (m.t === 'hb') return; if (m.t === 'bye') { seen.delete(m.from); recompute(); R.onGone?.(m.from); return; }
      if (m.to && m.to !== selfPid) return; R.onMsg?.(m);
    };
    R.send = (msg) => { msg.from = selfPid; if (!R.closed) ch.postMessage(msg); };
    const hb = setInterval(() => {
      R.send({ t: 'hb' }); const t = now();
      for (const [p, ts] of seen) if (t - ts > 8000) { seen.delete(p); recompute(); R.onGone?.(p); }
    }, 1000);
    R.close = () => { if (R.closed) return; R.send({ t: 'bye' }); R.closed = true; clearInterval(hb); ch.close(); };
    R.count = () => seen.size;
    R.send({ t: 'hb' });
    setTimeout(() => { if (seen.size >= MAX_PER_ROOM) { R.close(); res(null); } else { recompute(); res(R); } }, 450);
  });
}
async function joinBC(areaId, seq) {
  for (let n = 1; n <= SHARDS; n++) { const r = await bcRoom(areaId, n); if (seq !== joinSeq) { r?.close(); return null; } if (r) return r; }
  return null;
}

/* ======================= room lifecycle ======================= */
async function joinArea(areaId) {
  if (mode === 'off' || !areaId) return;
  leaveRoom(); area = areaId; const seq = ++joinSeq; joining = true;
  setStatus({ connected: false, text: 'Connecting…', room: '', roomLabel: '' });
  let R = null;
  try { R = mode === 'bc' ? await joinBC(areaId, seq) : await joinPeer(areaId, seq); } catch (err) { console.warn('[net] join failed', err); }
  if (seq !== joinSeq) { R?.close(); return; }
  joining = false;
  if (!R) { setStatus({ connected: false }); setTimeout(() => { if (seq === joinSeq && !room) joinArea(areaId); }, 8000); return; }
  room = R;
  R.onMsg = onMsg; R.onGone = (pid) => dropRemote(pid);
  R.onHost = () => { applyAuthority(); setStatus({ isHost: R.isHost }); };
  R.onLost = () => {   // host left: migrate
    if (room !== R) return; room = null; clearRemotes(); applyAuthority();
    setStatus({ connected: false, text: 'Host left — reconnecting…' });
    setTimeout(() => { if (seq === joinSeq) joinArea(areaId); }, 200 + Math.random() * 900);
  };
  applyAuthority();
  setStatus({ connected: true, room: R.label, roomLabel: R.label, isHost: R.isHost, text: 'Online' });
  send(myInfo());
}
function leaveRoom() {
  joinSeq++;
  if (trade) closeTrade('Trade cancelled');
  if (duel) endDuel(null, 'left');
  if (room) { try { room.send({ t: 'bye' }); } catch (_) {} const r = room; room = null; setTimeout(() => r.close(), 50); }
  clearRemotes(); applyAuthority();
}
function applyAuthority() {
  const auth = !room || room.isHost;
  try { game.enemies?.setAuthority?.(auth); } catch (err) { console.warn('[net] setAuthority', err); }
  status.isHost = !!room?.isHost;
}
function send(msg) { if (room && !room.closed) room.send(msg); }
function sendTo(pid, msg) { msg.to = pid; send(msg); }

/* ======================= remotes / avatars ======================= */
function fallbackAvatar() {
  const g = new T.Group(); const mat = new T.MeshStandardMaterial({ color: 0xd8cfc0, roughness: 0.6 });
  const head = new T.Mesh(new T.SphereGeometry(0.11, 14, 10), mat); const body = new T.Mesh(new T.CylinderGeometry(0.16, 0.12, 0.6, 10), mat);
  const lh = new T.Mesh(new T.BoxGeometry(0.07, 0.09, 0.12), mat), rh = lh.clone();
  g.add(head, body, lh, rh);
  return {
    root: g,
    setPose(hp, hq, lp, lq, rp, rq) { head.position.copy(hp); head.quaternion.copy(hq); body.position.set(hp.x, hp.y - 0.5, hp.z); lh.position.copy(lp); lh.quaternion.copy(lq); rh.position.copy(rp); rh.quaternion.copy(rq); },
    setArmor() {}, setWeapon() {}, dispose() { g.traverse((o) => o.geometry?.dispose?.()); mat.dispose(); },
  };
}
function tagKeyOf(r) { return r.name + r.level + (r.zone === 'pvp' ? '#pvp' : ''); }   // [u3] red tag in PvP zones
function tagFor(r) { return r.zone === 'pvp' ? nameSprite(r.name, '⚔ PvP · Lv ' + r.level, true) : nameSprite(r.name, 'Lv ' + r.level); }
function nameSprite(text, sub, pvp) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d');
  x.fillStyle = pvp ? 'rgba(120,14,14,0.85)' : 'rgba(14,12,20,0.75)'; x.beginPath(); x.roundRect ? x.roundRect(8, 8, 496, 112, 30) : x.rect(8, 8, 496, 112); x.fill();
  x.font = '800 52px "Segoe UI", Roboto, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#f4ecdc'; x.fillText(text, 256, 52);
  x.font = '700 30px "Segoe UI", Roboto, Arial, sans-serif'; x.fillStyle = pvp ? '#ffb0a0' : '#f0c060'; x.fillText(sub, 256, 96);
  if (pvp) { x.strokeStyle = '#ff5a4a'; x.lineWidth = 5; x.beginPath(); x.roundRect ? x.roundRect(8, 8, 496, 112, 30) : x.rect(8, 8, 496, 112); x.stroke(); }
  const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace;
  const s = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false })); s.scale.set(0.5, 0.125, 1); s.renderOrder = 15; return s;
}
function ensureRemote(pid) {
  let r = remotes.get(pid); if (r) return r;
  r = { pid, name: 'Player', level: 1, seen: now(), hp: 100, maxHp: 100, area: null, partyId: null, inDuel: false, weapon: null, armor: null, avatar: null, tag: null,
    tgt: new Float32Array(27), cur: new Float32Array(27), hasPose: false, v: [new T.Vector3(), new T.Vector3(), new T.Vector3()], q: [new T.Quaternion(), new T.Quaternion(), new T.Quaternion()],
    blade: { base: new T.Vector3(), tip: new T.Vector3(), has: false, ptip: new T.Vector3() }, head: new T.Vector3() };
  r.bladeObj = { peerId: pid, base: r.blade.base, tip: r.blade.tip };
  remotes.set(pid, r); return r;
}
function buildAvatarFor(r) {
  if (r.avatar) { r.avatar.root.parent?.remove(r.avatar.root); try { r.avatar.dispose?.(); } catch (_) {} }
  let av = null; const wdef = r.weapon ? game.economy?.def?.(r.weapon) : null;
  try { av = game.models?.buildAvatar?.({ armorId: r.armor, weaponItem: wdef, upg: r.wupg }); } catch (err) { console.warn('[net] buildAvatar', err); }
  if (!av?.root) av = fallbackAvatar();
  r.avatar = av; game.scene.add(av.root); av.root.visible = r.hasPose;
  r.builtArmor = r.armor; r.builtWeapon = r.weapon;
  if (r.tag) r.tag.parent?.remove(r.tag);
  r.tag = tagFor(r); game.scene.add(r.tag); r.tagKey = tagKeyOf(r);
  try { av.nameTag?.(null); } catch (_) {}   // [u3] one tag only: net.js draws it (name, level, red in PvP zones)
}
function dropRemote(pid) {
  const r = remotes.get(pid); if (!r) return; log('drop', pid);
  if (r.avatar) { r.avatar.root.parent?.remove(r.avatar.root); try { r.avatar.dispose?.(); } catch (_) {} }
  if (r.tag) { r.tag.parent?.remove(r.tag); r.tag.material.map.dispose(); r.tag.material.dispose(); }
  remotes.delete(pid);
  if (trade?.with.pid === pid) closeTrade(r.name + ' left');
  if (duel?.opp === pid) endDuel(null, 'left');
  for (const [rid, q] of incomingReq) if (q.from.pid === pid) { incomingReq.delete(rid); emit('net:requestClosed', { id: rid }); }
  status.peers = remotes.size; emit('net:players', {}); emit('net:party', {});
}
function clearRemotes() { for (const pid of [...remotes.keys()]) dropRemote(pid); }

/* ======================= messages ======================= */
function onMsg(m) {
  const pid = m.from; if (!pid || pid === selfPid) return;
  if (m.t === 'bye') { dropRemote(pid); return; }
  const isNew = !remotes.has(pid); const r = ensureRemote(pid); r.seen = now();
  switch (m.t) {
    case 'info': {
      if ((m.mode || 'normal') !== gameMode) { dropRemote(pid); return; }   // [u3] other game mode
      r.mode = m.mode || 'normal';
      const changedLook = r.armor !== m.armor || r.weapon !== m.weapon || r.wupg !== m.wupg;
      Object.assign(r, { name: String(m.name || 'Player').slice(0, 16), level: m.level | 0 || 1, weapon: m.weapon, wupg: m.wupg | 0, armor: m.armor, area: m.area, partyId: m.partyId || null, inDuel: !!m.inDuel });
      if (!r.avatar) buildAvatarFor(r);
      else if (changedLook) {
        if (r.avatar.setArmor && r.avatar.setWeapon && r.builtArmor !== undefined) { try { if (r.builtArmor !== r.armor) r.avatar.setArmor(r.armor); if (r.builtWeapon !== r.weapon) r.avatar.setWeapon(game.economy?.def?.(r.weapon)); r.builtArmor = r.armor; r.builtWeapon = r.weapon; } catch (_) { buildAvatarFor(r); } }
        else buildAvatarFor(r);
      }
      if (r.tagKey !== tagKeyOf(r)) retag(r);
      if (isNew || m.ask) sendTo(pid, myInfo());
      // party membership sync from leader side
      if (party && party.leader === selfPid && party.members.includes(pid) && m.partyId !== party.id) { /* they left / lost it */ removeMember(pid); }
      emit('net:players', {}); emit('net:party', {});
      break;
    }
    case 'p': {
      const d = m.d; if (!Array.isArray(d) || d.length < 21) break;
      for (let i = 0; i < 21; i++) r.tgt[i] = d[i];
      r.hp = d[21] ?? r.hp; r.maxHp = d[22] ?? r.maxHp;
      if (d.length >= 29) { for (let i = 0; i < 6; i++) r.tgt[21 + i] = d[23 + i]; r.blade.has = true; } else r.blade.has = false;
      if (!r.hasPose) { r.cur.set(r.tgt); r.hasPose = true; if (r.avatar) r.avatar.root.visible = true; }
      if (isNew) sendTo(pid, { t: 'info', ask: true, ...myInfo() });
      break;
    }
    case 'es': if (room && !room.isHost && pid === room.hostPid) { try { game.enemies?.apply?.(m.d); } catch (err) { console.warn('[net] apply', err); } } break;
    case 'dmg': if (room?.isHost) { try { game.enemies?.damage?.(m.id, +m.amt || 0, { from: pid, crit: !!m.crit, part: m.part }); } catch (err) { console.warn('[net] dmg', err); } } break;
    case 'kill': onSharedKill(m.d); break;
    case 'eh': emit('net:enemyHit', { damage: +m.dmg || 0, enemyId: m.eid }); break;
    case 'clash': { const p = m.p ? _seg.c2.set(m.p.x, m.p.y, m.p.z) : null; if (p) { try { game.combat?.sparks?.(p, 16, 0xffd27a, 3); } catch (_) {} game.audio?.play?.('clang', { pos: p }); } game.input?.haptic?.(domHand(), 0.7, 60); emit('net:clash', { from: pid, pos: p }); break; }
    case 'req': onRequest(pid, r, m); break;
    case 'resp': onResponse(pid, r, m); break;
    case 'party': onParty(pid, m); break;
    case 'pleave': if (party && party.members.includes(pid)) { if (party.leader === selfPid) removeMember(pid); } break;
    case 'tr': onTrade(pid, m); break;
    case 'du': onDuel(pid, m); break;
    case 'pvp': onPvpHit(pid, r, m); break;     // [u3]
    case 'zn': break;                            // [u3] informational (zones are computed locally from positions)
    case 'pk': onPvpKill(pid, m); break;        // [u3]
  }
  status.peers = remotes.size;
}

/* ======================= requests ======================= */
function newRid() { return selfPid + ':' + Math.random().toString(36).slice(2, 8); }
function request(kind, pid, extra = {}) {
  const r = remotes.get(pid); if (!r) return toast('Player not found', 'error');
  for (const q of pendingReq.values()) if (q.to === pid && q.kind === kind) return toast('Request already sent', 'error');
  const rid = newRid(); pendingReq.set(rid, { kind, to: pid, t: now() });
  sendTo(pid, { t: 'req', rid, kind, name: me().name, ...extra });
  toast(kind === 'party' ? `Party invite sent to ${r.name}` : kind === 'trade' ? `Trade request sent to ${r.name}` : `Duel challenge sent to ${r.name}`);
  setTimeout(() => pendingReq.delete(rid), 25000);
}
function onRequest(pid, r, m) {
  const busy = (m.kind === 'trade' && (trade || duel)) || (m.kind === 'duel' && (trade || duel)) || (m.kind === 'party' && party && party.members.length > 1);
  if (busy) { sendTo(pid, { t: 'resp', rid: m.rid, ok: false, busy: true }); return; }
  const from = { pid, name: r.name || m.name }; incomingReq.set(m.rid, { kind: m.kind, from, partyId: m.partyId });
  emit('net:request', { id: m.rid, kind: m.kind, from, ttl: 20000 });
}
function respond(rid, ok) {
  const q = incomingReq.get(rid); if (!q) return; incomingReq.delete(rid);
  sendTo(q.from.pid, { t: 'resp', rid, ok: !!ok });
  if (!ok) return;
  if (q.kind === 'trade') openTrade(q.from);
  if (q.kind === 'duel') startDuel(q.from.pid, false);
  // party: the leader adds us and sends the party state
}
function onResponse(pid, r, m) {
  const q = pendingReq.get(m.rid); if (!q || q.to !== pid) return; pendingReq.delete(m.rid);
  if (!m.ok) { toast(m.busy ? `${r.name} is busy` : `${r.name} declined`, 'error'); return; }
  if (q.kind === 'party') addMember(pid);
  if (q.kind === 'trade') openTrade({ pid, name: r.name });
  if (q.kind === 'duel') startDuel(pid, true);
}

/* ======================= party ======================= */
function partyNames() { const n = {}; for (const p of party.members) n[p] = p === selfPid ? me().name : remotes.get(p)?.name || party.names?.[p] || 'Player'; return n; }
function broadcastParty() { if (!party) return; party.names = partyNames(); for (const p of party.members) if (p !== selfPid) sendTo(p, { t: 'party', party }); send(myInfo()); emit('net:party', {}); }
function invite(pid) {
  if (party && party.leader !== selfPid) return toast('Only the party leader can invite', 'error');
  if (party && party.members.length >= 4) return toast('Party is full (4)', 'error');
  const r = remotes.get(pid); if (r?.partyId && r.partyId !== party?.id) return toast(`${r.name} is already in a party`, 'error');
  if (!party) party = { id: 'pt-' + selfPid + '-' + Date.now().toString(36), leader: selfPid, members: [selfPid], names: {} };
  request('party', pid, { partyId: party.id });
}
function addMember(pid) {
  if (!party) party = { id: 'pt-' + selfPid + '-' + Date.now().toString(36), leader: selfPid, members: [selfPid], names: {} };
  if (party.members.length >= 4) return toast('Party is full', 'error');
  if (!party.members.includes(pid)) party.members.push(pid);
  toast(`${remotes.get(pid)?.name || 'Player'} joined the party`); broadcastParty();
}
function removeMember(pid) {
  if (!party) return; party.members = party.members.filter((p) => p !== pid);
  sendTo(pid, { t: 'party', party: null });
  if (party.members.length <= 1) { party = null; send(myInfo()); emit('net:party', {}); toast('Party disbanded'); return; }
  broadcastParty();
}
function leaveParty() {
  if (!party) return;
  const old = party; party = null;
  if (old.leader === selfPid) {
    const rest = old.members.filter((p) => p !== selfPid);
    if (rest.length >= 2) { const np = { ...old, leader: rest[0], members: rest }; for (const p of rest) sendTo(p, { t: 'party', party: np }); }
    else for (const p of rest) sendTo(p, { t: 'party', party: null });
  } else sendTo(old.leader, { t: 'pleave' });
  send(myInfo()); emit('net:party', {}); toast('You left the party');
}
function onParty(pid, m) {
  const p = m.party;
  if (!p) { if (party && (party.leader === pid || pid === party.leader)) { party = null; toast('Party disbanded'); send(myInfo()); emit('net:party', {}); } return; }
  if (!Array.isArray(p.members) || !p.members.includes(selfPid)) { if (party?.id === p.id) { party = null; send(myInfo()); emit('net:party', {}); } return; }
  if (p.leader !== pid && !(party && party.leader === pid)) return;   // only the (old) leader may update
  const joined = !party || party.id !== p.id;
  party = { id: String(p.id), leader: p.leader, members: p.members.slice(0, 4).map(String), names: p.names || {} };
  if (joined) toast('Joined ' + (p.names?.[p.leader] || 'the') + "'s party");
  if (party.leader === selfPid) broadcastParty(); else { send(myInfo()); emit('net:party', {}); }
}
function partyView() {
  if (!party) return null;
  return { id: party.id, leader: party.leader, members: party.members.map((pid) => {
    if (pid === selfPid) { const p = game.player || {}; return { pid, name: me().name, me: true, leader: party.leader === pid, present: true, hp: p.hp ?? 100, maxHp: p.maxHp ?? 100 }; }
    const r = remotes.get(pid); const present = !!r && r.partyId === party.id;
    return { pid, name: r?.name || party.names?.[pid] || 'Player', leader: party.leader === pid, present, hp: r?.hp ?? 0, maxHp: r?.maxHp ?? 100, areaName: r ? null : null };
  }) };
}
function recipientsFor(killerPid) {
  // killer + party members present in this room
  const out = new Set([killerPid]);
  const kp = killerPid === selfPid ? party?.id : remotes.get(killerPid)?.partyId;
  if (kp) { if (party?.id === kp) out.add(selfPid); for (const r of remotes.values()) if (r.partyId === kp) out.add(r.pid); }
  return out;
}

/* ======================= trade ======================= */
function offerKey(o) { return JSON.stringify([(o.items || []).map((i) => i.id + '+' + i.upg + '#' + i.uid).sort(), o.money | 0]); }
function tradeHash() { const a = offerKey(trade.mine), b = offerKey(trade.theirs); return selfPid < trade.with.pid ? a + '|' + b : b + '|' + a; }
function openTrade(withP) {
  if (trade) return; trade = { with: withP, mine: { items: [], money: 0 }, theirs: { items: [], money: 0 }, myReady: false, theirReady: false, myConfirm: false, theirConfirm: false, myCommit: null, theirCommit: null, done: false, status: '' };
  emit('net:trade', { opened: true });
}
function resetReady() { trade.myReady = trade.theirReady = trade.myConfirm = trade.theirConfirm = false; trade.myCommit = trade.theirCommit = null; }
function tradeOffer(items, money) {
  if (!trade || trade.done) return;
  trade.mine = { items: (items || []).slice(0, 8).map((i) => ({ uid: i.uid, id: i.id, upg: i.upg | 0 })), money: Math.max(0, Math.floor(money || 0)) };
  resetReady(); sendTo(trade.with.pid, { t: 'tr', op: 'offer', offer: trade.mine }); trade.status = ''; emit('net:trade', {});
}
function tradeReady(v) { if (!trade || trade.done) return; trade.myReady = !!v; if (!v) { trade.myConfirm = false; } sendTo(trade.with.pid, { t: 'tr', op: 'ready', v: !!v, h: tradeHash() }); emit('net:trade', {}); }
function tradeConfirm() {
  if (!trade || trade.done || !trade.myReady || !trade.theirReady) return;
  trade.myConfirm = true; sendTo(trade.with.pid, { t: 'tr', op: 'confirm', h: tradeHash() }); trade.status = 'Waiting for ' + trade.with.name + '…'; maybeCommit(); emit('net:trade', {});
}
function maybeCommit() {
  if (!trade || !trade.myConfirm || !trade.theirConfirm || trade.myCommit !== null) return;
  const ok = !!game.economy?.validateOffer?.(trade.mine);
  trade.myCommit = ok; sendTo(trade.with.pid, { t: 'tr', op: 'commit', ok, h: tradeHash() });
  if (!ok) { trade.status = 'Your offer is no longer valid'; resetReady(); emit('net:trade', {}); return; }
  maybeFinish();
}
function maybeFinish() {
  if (!trade || trade.done || trade.myCommit !== true || trade.theirCommit !== true) return;
  trade.done = true;
  const res = game.economy?.applyTrade?.(trade.mine, trade.theirs) || { ok: false, reason: 'Economy missing' };
  const name = trade.with.name; trade = null;
  emit('net:trade', { closed: true });
  if (res.ok) { toast('Trade with ' + name + ' complete!'); game.audio?.play?.('coin'); } else toast('Trade failed: ' + res.reason, 'error');
}
function tradeCancel(silent) { if (!trade) return; sendTo(trade.with.pid, { t: 'tr', op: 'cancel' }); closeTrade(silent ? null : 'Trade cancelled'); }
function closeTrade(msg) { if (!trade) return; trade = null; emit('net:trade', { closed: true }); if (msg) toast(msg, 'error'); }
function onTrade(pid, m) {
  if (m.op === 'cancel') { if (trade?.with.pid === pid) closeTrade(remotes.get(pid)?.name + ' cancelled the trade'); return; }
  if (!trade || trade.with.pid !== pid || trade.done) return;
  if (m.op === 'offer') {
    const o = m.offer || {}; const items = Array.isArray(o.items) ? o.items.slice(0, 8).filter((i) => i && game.economy?.def?.(i.id)).map((i) => ({ uid: String(i.uid), id: i.id, upg: i.upg | 0 })) : [];
    trade.theirs = { items, money: Math.max(0, Math.floor(+o.money || 0)) }; resetReady(); trade.status = trade.with.name + ' changed their offer';
  } else if (m.op === 'ready') { trade.theirReady = !!m.v && m.h === tradeHash(); if (!m.v) trade.theirConfirm = false; }
  else if (m.op === 'confirm') { if (m.h === tradeHash()) { trade.theirConfirm = true; maybeCommit(); } }
  else if (m.op === 'commit') {
    if (m.h !== tradeHash()) return;
    trade.theirCommit = !!m.ok; if (!m.ok) { trade.status = trade.with.name + "'s offer is no longer valid"; resetReady(); }
    else maybeFinish();
  }
  emit('net:trade', {});
}

/* ======================= duel ======================= */
function startDuel(oppPid, iAmChallenger) {
  const r = remotes.get(oppPid); if (!r || duel) return;
  if (trade) tradeCancel(true);
  duel = { opp: oppPid, oppName: r.name, state: 'countdown', t: 3.999, myHp: DUEL_HP, oppHp: DUEL_HP, maxHp: DUEL_HP, hitCd: 0, clashCd: 0, last: 4, prevTip: new T.Vector3(), hasPrev: false };
  // heal up so both start full (player.js handles real HP; duel deaths respawn in place, no item loss)
  if (game.player) { if (game.player.alive !== false) game.player.hp = game.player.maxHp ?? game.player.hp; game.player.inDuel = null; }
  send(myInfo()); emit('net:duel', { started: true, countdown: 3, oppName: r.name });
  game.audio?.play?.('duelBell');
}
function endDuel(winnerPid, reason) {
  if (!duel) return; const d = duel; duel = null; log('endDuel', winnerPid, reason || ''); if (game.player) game.player.inDuel = null;
  send(myInfo());
  if (reason === 'left') { toast('Duel cancelled', 'error'); emit('net:duel', { cancelled: true }); return; }
  const won = winnerPid === selfPid;
  emit('net:duel', { over: true, won, oppName: d.oppName });
  game.audio?.play?.(won ? 'levelup' : 'death');
  emit('toast', { text: won ? `You defeated ${d.oppName} in a duel!` : `${d.oppName} won the duel`, kind: won ? 'legendary' : 'error' });
}
function onDuel(pid, m) {
  if (!duel || duel.opp !== pid) return;
  if (m.op === 'hit' && duel.state === 'fight' && ownDuelHits()) {
    duel.myHp = Math.max(0, duel.myHp - Math.min(60, Math.max(0, +m.dmg || 0)));
    game.input?.haptic?.('left', 0.6, 60); game.input?.haptic?.('right', 0.6, 60); game.audio?.play?.('hurt');
    sendTo(pid, { t: 'du', op: 'hp', hp: duel.myHp });
    if (duel.myHp <= 0) { sendTo(pid, { t: 'du', op: 'end', winner: pid }); endDuel(pid); return; }
    emit('net:duel', {});
  } else if (m.op === 'hit' && duel.state === 'fight') {
    emit('net:hit', { from: pid, peerId: pid, damage: Math.min(500, Math.max(0, +m.dmg || 0)), head: !!m.head });
  } else if (m.op === 'hp') { duel.oppHp = Math.max(0, +m.hp || 0); emit('net:duel', {}); }
  else if (m.op === 'end') endDuel(m.winner === selfPid ? selfPid : pid);
  else if (m.op === 'yield') endDuel(selfPid);
}
const _b = { base: null, tip: null }, _seg = {};
function ownDuelHits() { return !(game.combat && typeof game.combat.update === 'function'); }
function myBlade() {
  try {
    const C = game.combat;
    if (C?.weapon && C.base && C.tip) { _b.base.copy(C.base); _b.tip.copy(C.tip); return _b; }
    if (C) return null;
  } catch (_) {}
  const h = game.input?.[domHand()]; if (!h?.pos || !h?.quat) return null;
  _seg.d.set(0, 0.34, -0.94).applyQuaternion(h.quat);
  _b.base.copy(h.pos).addScaledVector(_seg.d, 0.15); _b.tip.copy(h.pos).addScaledVector(_seg.d, 0.95); return _b;
}
function domHand() { return (me().settings?.dominant || 'right'); }
function segSegDist(p1, q1, p2, q2) {
  const d1 = _seg.a.subVectors(q1, p1), d2 = _seg.b.subVectors(q2, p2), r = _seg.c.subVectors(p1, p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r); let s, t;
  if (a < 1e-9 && e < 1e-9) return p1.distanceTo(p2);
  if (a < 1e-9) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else { const c = d1.dot(r); if (e < 1e-9) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else { const b = d1.dot(d2), den = a * e - b * b; s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0; t = (b * s + f) / e; if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); } } }
  _seg.p.copy(p1).addScaledVector(d1, s); _seg.q.copy(p2).addScaledVector(d2, t); return _seg.p.distanceTo(_seg.q);
}
function updateDuel(dt) {
  if (!duel) return;
  if (duel.state === 'countdown') {
    duel.t -= dt; const c = Math.ceil(duel.t);
    if (c !== duel.last && c >= 0) { duel.last = c; emit('net:duel', { countdown: c, oppName: duel.oppName }); game.audio?.play?.(c > 0 ? 'beep' : 'fight'); }
    if (duel.t <= 0) { duel.state = 'fight'; if (game.player) game.player.inDuel = duel.opp; emit('net:duel', {}); }
    return;
  }
  if (!ownDuelHits()) return;   // combat.js does PvP hits/clashes through duelTarget()/sendHit()/remoteBlades()
  const r = remotes.get(duel.opp); if (!r || !r.hasPose) return;
  duel.hitCd -= dt; duel.clashCd -= dt;
  const b = myBlade(); if (!b) return;
  const speed = duel.hasPrev ? _seg.v.subVectors(b.tip, duel.prevTip).length() / Math.max(1e-3, dt) : 0; duel.prevTip.copy(b.tip); duel.hasPrev = true;
  // clash with their blade
  if (r.blade.has && duel.clashCd <= 0) {
    const d = segSegDist(b.base, b.tip, r.blade.base, r.blade.tip);
    if (d < 0.06) {
      duel.clashCd = 0.3; duel.hitCd = Math.max(duel.hitCd, 0.25);
      game.audio?.play?.('clang', { pos: _seg.p }); game.input?.haptic?.(domHand(), 0.9, 50);
      emit('duelClash', { pos: _seg.p.clone(), with: duel.opp });
    }
  }
  if (duel.hitCd > 0 || speed < 2.5) return;
  // their body: head sphere + torso capsule under the head
  const head = r.head; const torsoTop = _seg.t1.set(head.x, head.y - 0.25, head.z), torsoBot = _seg.t2.set(head.x, head.y - 0.85, head.z);
  const dh = segSegDist(b.base, b.tip, head, head), dt2 = segSegDist(b.base, b.tip, torsoTop, torsoBot);
  const isHead = dh < 0.14; if (!isHead && dt2 > 0.2) return;
  const f = Math.min(1, (speed - 2.5) / 6); const w = game.economy?.weaponDamage?.() || 10;
  const dmg = Math.round((8 + 16 * f) * (1 + Math.min(0.5, Math.sqrt(w) / 40)) * (isHead ? 1.4 : 1));
  duel.hitCd = 0.45; sendTo(duel.opp, { t: 'du', op: 'hit', dmg, head: isHead });
  game.audio?.play?.('hit', { pos: isHead ? head : _seg.q }); game.input?.haptic?.(domHand(), 0.8, 40);
}

/* ======================= damage on the local player ======================= */
function applyLocalDamage(dmg, src) {
  const p = game.player; if (!p || dmg <= 0) return;
  try {
    if (p.damage) p.damage(dmg, src || 'enemy');
    else if (p.takeDamage) p.takeDamage(dmg, src || 'enemy');
    else if (p.hit) p.hit(dmg, src || 'enemy');
    else { p.hp = Math.max(0, (p.hp ?? 100) - dmg); emit('playerHit', { damage: dmg, source: src }); }
  } catch (err) { console.warn('[net] damage', err); }
}

/* ======================= hooks into game ======================= */
// Kill rewards in multiplayer (enemies.js rules): the host's kill() and a client's apply() emit 'enemyKilled' with
// `contrib` = local damage dealt. I pass it through only if I helped (contrib > 0), once per enemy, and forward it to my
// party members in this room (they get the same XP/money even if they didn't hit it). bossDefeated follows the same rule.
const rewarded = new Map(); let bossPass = false;
function rewardKey(id) { return area + ':' + id; }
function markRewarded(id) { const t = now(); rewarded.set(rewardKey(id), t); if (rewarded.size > 200) for (const [k, v] of rewarded) if (t - v > 120000) rewarded.delete(k); }
function onSharedKill(d) {
  if (!d || d.id == null || rewarded.has(rewardKey(d.id))) return;
  markRewarded(d.id);
  const pos = d.pos ? new T.Vector3(d.pos.x, d.pos.y, d.pos.z) : null;
  emit('enemyKilled', { ...d, pos, net: true, shared: true });
  if (d.isBoss) emit('bossDefeated', { floor: d.floor, typeId: d.typeId, net: true });
}
function installHooks() {
  if (!game.emit || origEmit) return;
  origEmit = game.emit;
  game.emit = function (evt, d) {
    if (d && !d.net && room && !room.closed && remotes.size > 0) {
      if (evt === 'enemyKilled') {
        bossPass = false;
        if (d.contrib !== undefined && !(d.contrib > 0)) return;          // I didn't help
        if (d.id != null) { if (rewarded.has(rewardKey(d.id))) return; markRewarded(d.id); }
        bossPass = !!d.isBoss;
        if (party) {
          const pl = { id: d.id, typeId: d.typeId, xp: d.xp, money: d.money, isBoss: !!d.isBoss, floor: d.floor, pos: d.pos ? { x: r3(d.pos.x), y: r3(d.pos.y), z: r3(d.pos.z) } : null, by: selfPid };
          for (const r of remotes.values()) if (r.partyId === party.id) sendTo(r.pid, { t: 'kill', d: pl });
        }
      } else if (evt === 'bossDefeated') {
        if (!bossPass) return; bossPass = false;
      }
    }
    return origEmit.call(game, evt, d);
  };
  game.on?.('playerDied', (e) => {
    if (duel && e?.duel && e.duel === duel.opp) { sendTo(duel.opp, { t: 'du', op: 'end', winner: duel.opp }); endDuel(duel.opp); }
  });
}
function hookEnemies() {}

/* ======================= [u3] PvP Mode: zones, open-world PvP rules, kill feed ======================= */
// Rules (PvP Mode only): a hit counts only if BOTH players stand in a PvP zone (world.zoneAt) — checked by the attacker
// (pvpTargets) and validated again by the victim's client (onPvpHit) from the attacker's last known position; party members
// can't hurt each other; 5 s spawn protection after a PvP death (ends early if you attack); PvP death = respawn at the
// nearest safe spot in the same area, no item loss. Duels keep their own rules everywhere. Normal mode: unchanged (duels only).
const PVP_PROT = 5, PVP_MAX_HIT = 400;
let myZone = null, zoneT = 0, pvpProt = 0, pvpDeath = null, badge = null;
const _zp = { x: 0, z: 0 };
function zoneOf(pos) { if (gameMode !== 'pvp' || !pos) return 'safe'; try { return game.world?.zoneAt?.(pos) || 'safe'; } catch (_) { return 'safe'; } }
function myHeadPos() { return game.input?.head?.pos || game.player?.headPos || null; }
function retag(r) {
  if (!r.tag) return; r.tag.parent?.remove(r.tag); try { r.tag.material.map.dispose(); r.tag.material.dispose(); } catch (_) {}
  r.tag = tagFor(r); game.scene.add(r.tag); r.tagKey = tagKeyOf(r);
  if (r.hasPose) r.tag.position.set(r.head.x, r.head.y + 0.38, r.head.z);
}
function loadMode() {
  const q = new URLSearchParams(location.search).get('mode');
  let m = q === 'pvp' || q === 'normal' ? q : null;
  if (!m) try { m = localStorage.getItem(MODE_KEY); } catch (_) {}
  gameMode = m === 'pvp' ? 'pvp' : 'normal'; game.mode = gameMode;
}
function setMode(m) {
  m = m === 'pvp' ? 'pvp' : 'normal'; if (m === gameMode) return true;
  if (game.area && game.area !== 'hub') { toast('Switch game mode in Emberhold (the hub)', 'error'); game.audio?.play?.('error'); return false; }
  if (trade) tradeCancel(true); if (duel) endDuel(null, 'left'); if (party) leaveParty();
  gameMode = m; game.mode = m; status.gameMode = m;
  try { localStorage.setItem(MODE_KEY, m); } catch (_) {}
  try { game.world?.showZones?.(m === 'pvp'); } catch (err) { console.warn('[net] showZones', err); }
  myZone = null; zoneT = 0; pvpProt = 0; pvpDeath = null;
  if (mode !== 'off' && area) joinArea(area);   // rooms are per mode: leave this one, join the other mode's
  emit('modeChanged', { mode: m });
  toast(m === 'pvp' ? 'PvP Mode — players can fight in PvP zones' : 'Normal mode — duels only');
  game.audio?.play?.('click');
  return true;
}
// ---- wrist badge (child of the wrist HUD panel; no ui.js change needed) ----
function makeBadge() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false });
  const mesh = new T.Mesh(new T.PlaneGeometry(1, 0.25), mat); mesh.name = 'ui:pvpBadge'; mesh.renderOrder = 26; mesh.frustumCulled = false; mesh.visible = false;
  return { mesh, c, tex, state: '' };
}
function drawBadge(z) {
  if (!badge) badge = makeBadge();
  const key = z + (pvpProt > 0 ? 'p' : ''); if (badge.state === key) return; badge.state = key;
  const x = badge.c.getContext('2d'); x.clearRect(0, 0, 256, 64);
  const pvp = z === 'pvp';
  x.fillStyle = pvp ? 'rgba(130,16,16,0.95)' : 'rgba(16,70,34,0.95)'; x.strokeStyle = pvp ? '#ff6a50' : '#6ee08a'; x.lineWidth = 5;
  x.beginPath(); x.roundRect ? x.roundRect(4, 4, 248, 56, 26) : x.rect(4, 4, 248, 56); x.fill(); x.stroke();
  x.fillStyle = '#fff4e4'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '800 30px "Segoe UI", Roboto, Arial, sans-serif';
  x.fillText(pvp ? (pvpProt > 0 ? '⚔ PvP · protected' : '⚔ PvP ZONE') : '🛡 SAFE ZONE', 128, 34);
  badge.tex.needsUpdate = true;
}
function updateBadge() {
  const hud = game.ui?.panels?.hud;
  const show = gameMode === 'pvp' && !!hud?.mesh?.parent && hud.visible;
  if (!show) { if (badge) badge.mesh.visible = false; return; }
  drawBadge(myZone || 'safe');
  if (badge.mesh.parent !== hud.mesh) hud.mesh.add(badge.mesh);
  const w = hud.mw * 0.5; badge.mesh.scale.set(w, w, 1); badge.mesh.position.set(0, -(hud.mh / 2 + w * 0.14), 0.001);   // under the wrist HUD (the attacks list sits above it)
  badge.mesh.visible = true;
}
function updateZones(dt) {
  if (pvpProt > 0) { pvpProt -= dt; if (pvpProt <= 0 && myZone === 'pvp') { badge && (badge.state = ''); } }
  zoneT -= dt; if (zoneT > 0) { updateBadge(); return; } zoneT = 0.2;
  const z = gameMode === 'pvp' && !game.loading && game.world?.area ? zoneOf(myHeadPos()) : null;
  if (z !== myZone) {
    const was = myZone; myZone = z;
    if (z && was) {   // crossing a border (not on arrival)
      if (z === 'pvp') { toast('⚔ PvP Zone — players can attack you', 'error'); game.audio?.play?.('duelBell', { vol: 0.6 }); game.input?.haptic?.('left', 0.4, 60); game.input?.haptic?.('right', 0.4, 60); }
      else { toast('🛡 Safe Zone', 'uncommon'); game.audio?.play?.('toast'); }
    } else if (z === 'pvp' && !was) toast('⚔ You are in a PvP Zone', 'error');
    send({ t: 'zn', z: z || 'safe' }); emit('pvp:zone', { zone: z || 'safe' });
  }
  // remote players: tag colour from their position (same map → computed locally, no trust needed)
  for (const r of remotes.values()) {
    if (!r.hasPose) continue; const rz = zoneOf(r.head);
    if (rz !== r.zone) { const was = r.zone === 'pvp'; r.zone = rz; if (r.tag && was !== (rz === 'pvp')) retag(r); }
  }
  updateBadge();
}
function isPartyMate(r) { return !!(party && r && r.partyId && r.partyId === party.id); }
function pvpTargets() {   // for combat.js: remote players this client may hit right now
  const out = _pt; out.length = 0;
  if (gameMode !== 'pvp' || !room || myZone !== 'pvp' || duel || game.player?.alive === false) return out;
  for (const r of remotes.values()) {
    if (!r.hasPose || r.hp <= 0 || isPartyMate(r) || r.inDuel) continue;
    if (zoneOf(r.head) !== 'pvp') continue;
    out.push(targetOf(r));
  }
  return out;
}
const _pt = [];
function sendPvpHit(peerId, amount, opts = {}) {
  const r = remotes.get(peerId); if (!r || gameMode !== 'pvp' || myZone !== 'pvp') return false;
  if (pvpProt > 0) { pvpProt = 0; if (badge) badge.state = ''; }   // attacking ends your spawn protection
  sendTo(peerId, { t: 'pvp', dmg: Math.round(Math.max(0, amount)), head: !!opts.head });
  return true;
}
function onPvpHit(pid, r, m) {
  if (gameMode !== 'pvp' || r.mode && r.mode !== 'pvp') return;
  const p = game.player; if (!p || p.alive === false || duel || game.loading) return;
  if (pvpProt > 0) return;                                     // spawn protection
  if (isPartyMate(r)) return;                                  // no friendly fire
  if (zoneOf(myHeadPos()) !== 'pvp') return;                   // I'm in a safe zone
  _zp.x = r.tgt[0]; _zp.z = r.tgt[2];                          // attacker's latest reported head position
  if (!r.hasPose || zoneOf(_zp) !== 'pvp') return;            // they're in a safe zone
  const t = now(); if (t - (r.lastPvpHit || 0) < 250) return; r.lastPvpHit = t;
  const dmg = Math.min(PVP_MAX_HIT, Math.max(0, +m.dmg || 0)); if (!(dmg > 0)) return;
  pvpLastHitBy = { pid, name: r.name, t };
  applyLocalDamage(dmg, 'pvp:' + pid);
  log('pvp hit from', pid, dmg);
}
let pvpLastHitBy = null;
function onPvpKill(pid, m) {
  const victim = String(m.vn || remotes.get(pid)?.name || 'Someone').slice(0, 16);
  if (m.k === selfPid) { toast(`⚔ You defeated ${victim}!`, 'legendary'); game.audio?.play?.('fight'); emit('pvp:kill', { victim, me: true }); }
  else { const killer = String(m.kn || remotes.get(m.k)?.name || 'Someone').slice(0, 16); toast(`⚔ ${killer} defeated ${victim}`, 'error'); emit('pvp:kill', { killer, victim }); }
}
function onLocalDeath(e) {
  const src = String(e?.source || '');
  if (gameMode !== 'pvp' || e?.duel || !src.startsWith('pvp:')) return;
  const kpid = src.slice(4); const kname = remotes.get(kpid)?.name || pvpLastHitBy?.name || 'A player';
  pvpDeath = { killer: kpid, at: myHeadPos()?.clone?.() || null };
  send({ t: 'pk', k: kpid, kn: kname, vn: me().name || 'Player' });
  toast(`⚔ ${kname} defeated you`, 'error'); emit('pvp:kill', { killer: kname, victim: me().name, died: true });
}
function pvpRespawnSpot(consume) {   // player.js respawn hook: nearest safe spot in THIS area after a PvP death
  if (!pvpDeath || gameMode !== 'pvp') return null;
  const at = pvpDeath.at || myHeadPos(); let sp = null;
  try { sp = game.world?.nearestSafe?.(at) || null; } catch (_) {}
  if (consume) { pvpDeath = null; pvpProt = PVP_PROT; if (badge) badge.state = ''; toast('Spawn protection: 5 s', 'uncommon'); }
  return sp;
}

/* ======================= update ======================= */
const _poseArr = new Array(29).fill(0);
function packPose() {
  const inp = game.input || {}; const h = inp.head, l = inp.left, r = inp.right;
  if (!h?.pos) return null; let i = 0;
  const pv = (v) => { _poseArr[i++] = r3(v.x); _poseArr[i++] = r3(v.y); _poseArr[i++] = r3(v.z); };
  const pq = (q) => { _poseArr[i++] = r3(q.x); _poseArr[i++] = r3(q.y); _poseArr[i++] = r3(q.z); _poseArr[i++] = r3(q.w); };
  pv(h.pos); pq(h.quat);
  pv(l?.pos || h.pos); pq(l?.quat || h.quat); pv(r?.pos || h.pos); pq(r?.quat || h.quat);
  const p = game.player || {}; _poseArr[i++] = Math.round(p.hp ?? 100); _poseArr[i++] = Math.round(p.maxHp ?? 100);
  { const b = myBlade(); if (b) { pv(b.base); pv(b.tip); } }
  return _poseArr.slice(0, i);
}
function updateRemotes(dt) {
  const k = 1 - Math.exp(-dt * 14);
  for (const r of remotes.values()) {
    if (!r.hasPose || !r.avatar) continue;
    const c = r.cur, t = r.tgt;
    for (let i = 0; i < 27; i++) c[i] += (t[i] - c[i]) * k;
    for (let j = 0; j < 3; j++) { const o = j * 7; r.v[j].set(c[o], c[o + 1], c[o + 2]); r.q[j].set(c[o + 3], c[o + 4], c[o + 5], c[o + 6]).normalize(); }
    r.head.copy(r.v[0]);
    if (r.blade.has) { r.blade.base.set(c[21], c[22], c[23]); r.blade.tip.set(c[24], c[25], c[26]); }
    try { r.avatar.setPose(r.v[0], r.q[0], r.v[1], r.q[1], r.v[2], r.q[2]); } catch (_) {}
    if (r.tag) r.tag.position.set(r.v[0].x, r.v[0].y + 0.38, r.v[0].z);
  }
}
export function update(dt) {
  updateZones(dt);   // [u3]
  if (mode === 'off') return;
  updateRemotes(dt); updateDuel(dt);
  if (!room || room.closed) return;
  const others = remotes.size > 0 || (room.count?.() || 0) > 0;
  poseT -= dt; if (poseT <= 0 && others) { poseT = 1 / POSE_HZ; const d = packPose(); if (d) send({ t: 'p', d }); }
  snapT -= dt;
  if (room.isHost && snapT <= 0 && remotes.size > 0) { snapT = 1 / SNAP_HZ; try { const s = game.enemies?.serialize?.(); if (s) send({ t: 'es', d: s }); } catch (err) { console.warn('[net] serialize', err); } }
  infoT -= dt; if (infoT <= 0) { infoT = 5; send(myInfo()); }
  pruneT -= dt; if (pruneT <= 0) { pruneT = 1; const t = now(); for (const r of [...remotes.values()]) if (t - r.seen > TIMEOUT) dropRemote(r.pid); status.peers = remotes.size; }
}

/* ======================= API ======================= */
const _rb = [];
function targetOf(r) {
  if (!r.target) {
    const caps = [{ a: new T.Vector3(), b: new T.Vector3(), r: 0.13, part: 'head' }, { a: new T.Vector3(), b: new T.Vector3(), r: 0.2, part: 'body' }, { a: new T.Vector3(), b: new T.Vector3(), r: 0.06, part: 'arm' }, { a: new T.Vector3(), b: new T.Vector3(), r: 0.06, part: 'arm' }];
    r.target = { peerId: r.pid, pid: r.pid, pos: r.head, caps, capsules() {
      const h = r.head; caps[0].a.copy(h); caps[0].b.copy(h);
      caps[1].a.set(h.x, h.y - 0.3, h.z); caps[1].b.set(h.x, h.y - 0.95, h.z);
      caps[2].a.set(h.x, h.y - 0.3, h.z); caps[2].b.copy(r.v[1]); caps[3].a.set(h.x, h.y - 0.3, h.z); caps[3].b.copy(r.v[2]);
      return caps;
    } };
  }
  return r.target;
}
function duelView() {
  if (!duel) return null; const r = remotes.get(duel.opp); const p = game.player || {};
  if (!ownDuelHits()) { duel.myHp = p.hp ?? duel.myHp; duel.maxHp = p.maxHp ?? duel.maxHp; duel.oppHp = r?.hp ?? duel.oppHp; duel.oppMax = r?.maxHp ?? duel.maxHp; }
  else duel.oppMax = duel.maxHp;
  return duel;
}

const api = {
  get log() { return netLog; }, get status() { return status; }, get selfPid() { return selfPid; }, get mode() { return mode; }, get room() { return room; },
  get party() { return partyView(); }, get trade() { return trade; }, get duel() { return duelView(); },
  players() {
    const out = []; for (const r of remotes.values()) out.push({ pid: r.pid, name: r.name, level: r.level, partyId: r.partyId, inMyParty: !!party && r.partyId === party.id, inDuel: r.inDuel, hp: r.hp, maxHp: r.maxHp, area: r.area });
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
  // for enemies.js (host): other players to target, and damage them
  remotePlayers() { const out = []; for (const r of remotes.values()) if (r.hasPose) out.push({ peerId: r.pid, id: r.pid, pid: r.pid, name: r.name, head: r.head, pos: r.head, alive: r.hp > 0, hp: r.hp, area: r.area }); return out; },
  isAreaHost() { return !room || room.isHost; }, isAuthority() { return !room || room.isHost; },
  sendEnemyDamage(id, amount, opts = {}) { if (room && !room.isHost) send({ t: 'dmg', to: room.hostPid, id, amt: Math.round(amount * 10) / 10, crit: !!opts.crit, part: opts.part }); },
  sendEnemyHit(peerId, dmg, enemyId) { if (peerId === selfPid) emit('net:enemyHit', { damage: dmg, enemyId }); else sendTo(peerId, { t: 'eh', dmg: Math.round(dmg * 10) / 10, eid: enemyId }); },
  damagePlayer(pid, dmg, source) { api.sendEnemyHit(pid, dmg, source); },
  remoteBlades() { const out = _rb; out.length = 0; for (const r of remotes.values()) if (r.blade.has) { r.bladeObj.peerId = r.pid; out.push(r.bladeObj); } return out; },
  remoteTargets() { const out = []; for (const r of remotes.values()) if (r.hasPose) out.push(targetOf(r)); return out; },
  duelTarget() { if (!duel || duel.state !== 'fight') return null; const r = remotes.get(duel.opp); return r?.hasPose ? targetOf(r) : null; },
  sendHit(peerId, amount, opts = {}) { if (!duel || duel.opp !== peerId || duel.state !== 'fight') return; sendTo(peerId, { t: 'du', op: 'hit', dmg: Math.round(amount), head: !!opts.head }); },
  sendClash(peerId, pt) { sendTo(peerId, { t: 'clash', p: pt ? { x: r3(pt.x), y: r3(pt.y), z: r3(pt.z) } : null }); },
  invite, leaveParty, requestTrade: (pid) => request('trade', pid), requestDuel: (pid) => request('duel', pid), respond,
  tradeOffer, tradeReady, tradeConfirm, tradeCancel, yieldDuel() { if (duel) { sendTo(duel.opp, { t: 'du', op: 'yield' }); endDuel(duel.opp); } },
  // [u3] PvP Mode
  get gameMode() { return gameMode; }, setMode, get zone() { return myZone || 'safe'; }, get spawnProtected() { return pvpProt > 0; },
  pvpTargets, sendPvpHit, pvpRespawnSpot, get pvpDeath() { return !!pvpDeath; }, zoneOf,
  refreshMe() { send(myInfo()); }, rejoin() { if (area) joinArea(area); }, leave: leaveRoom,
  send: (msg) => send(msg), sendTo,
};

export function init(g) {
  game = g; T = g.THREE; g.net = api;
  loadMode(); status.gameMode = gameMode;   // [u3]
  g.on?.('playerDied', onLocalDeath);       // [u3]
  g.on?.('areaChanged', () => { myZone = null; zoneT = 0; try { g.world?.showZones?.(gameMode === 'pvp'); } catch (_) {} });   // [u3]
  try { g.world?.showZones?.(gameMode === 'pvp'); } catch (_) {}
  _b.base = new T.Vector3(); _b.tip = new T.Vector3();
  Object.assign(_seg, { c2: new T.Vector3(), a: new T.Vector3(), b: new T.Vector3(), c: new T.Vector3(), d: new T.Vector3(), p: new T.Vector3(), q: new T.Vector3(), v: new T.Vector3(), t1: new T.Vector3(), t2: new T.Vector3() });
  const q = new URLSearchParams(location.search).get('net');
  mode = q === 'off' ? 'off' : q === 'bc' ? 'bc' : (typeof window.Peer === 'function' ? 'peer' : 'off');
  if (mode === 'off' && q !== 'off') console.warn('[net] PeerJS (window.Peer) missing — multiplayer disabled');
  try { selfPid = sessionStorage.getItem('ss27rpg-pid') || ''; } catch (_) {}
  if (!selfPid) { selfPid = Math.random().toString(36).slice(2, 10); try { sessionStorage.setItem('ss27rpg-pid', selfPid); } catch (_) {} }
  status.enabled = mode !== 'off'; status.mode = mode; status.text = mode === 'off' ? (q === 'off' ? 'Offline (solo)' : 'Multiplayer unavailable') : 'Connecting…';
  if (mode === 'off') return api;
  installHooks();
  g.on?.('areaChanged', (e) => { if (e?.area && e.area !== area) joinArea(e.area); });
  g.on?.('equip', () => send(myInfo())); g.on?.('levelUp', () => send(myInfo())); g.on?.('settingsChanged', () => send(myInfo()));
  addEventListener('pagehide', () => { try { room?.send({ t: 'bye' }); room?.close(); clientPeer?.destroy(); } catch (_) {} });
  if (g.world?.area) joinArea(g.world.area);
  return api;
}
export default { init, update };
