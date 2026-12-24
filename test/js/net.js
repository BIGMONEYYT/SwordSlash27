// net.js — multiplayer: rooms per area (sharded), presence + avatars, shared enemies, party, trade, duel.  (Helper 3)
// Transport: PeerJS (global `Peer`, free public broker) star topology — room host holds the id `ss27rpg-<area>-<n>` and relays.
//            `?net=bc` = BroadcastChannel transport (two tabs, local testing), `?net=off` = solo.
// See the API object at the bottom; UI events: net:status net:players net:party net:request net:requestClosed net:trade net:duel
// [u5] Gorilla-Tag-style transport (Helper 1). Rooms: max 10, per mode + area, quick-join fills the fullest public room;
//   private rooms by code. API (for ui.js "Room" page):
//     net.roomInfo -> { private:bool, code:'AB12C'|null, label, shard:n|null, count, max:10, isHost, connected, players:[{pid,name,me}] }
//     net.quickJoin()            leave private room (if any) and quick-join a public room in this area
//     net.privateRoom(code|null) join/create private room CODE (applies in every area; party members follow); null = back to public
//     net.roomCode               current private code or null;  net.makeCode() -> new random 5-char code (no 0/O/1/I/L)
//     event 'net:room' (roomInfo) whenever the room / its players change
//   Channels: reliable-ordered (JSON events) + unreliable-unordered (binary poses, net.sendFast JSON). Poses: compact binary,
//   30 Hz, seq + sender ts. Receive hook for the interpolator: if game.netsync exists, net.js calls
//     game.netsync.push(r, snap /*Float32Array SNAP_N*/, ts /*sender ms*/, seq) and game.netsync.sample(r, out, nowMs) -> bool
//   (falls back to the built-in 100 ms snapshot interpolation). `?netsim=ping,jitter,loss` (ms, ms, %) simulates a bad network
//   on everything this page receives (reliable: delayed in order; unreliable: delayed, reordered, dropped).
// [play] activity rooms (modes with an arena of their own):
//   Entering an arena through activities.enter() leaves the normal room. Playing alone = no room at all. With a party, the leader's start
//   makes a private room (opts.room) and asks the party members ("Come along?"); they start the same activity with
//   opts = { ...leaderOpts, guest: true, room, host: leaderPid }. Again: members still in the arena follow without being asked.
//     net.act.guest  -> true while I follow someone else's run      net.act.host -> pid of the leader (or null)
//     net.act.players() -> [{pid,name,level,hp,maxHp,head}] others in my arena        net.act.shared -> true if anybody else can be here
//     net.act.send(data, toPid?) -> event 'net:act' { from, name, d: data } for everybody running the same activity (reliable; plain JSON)
//   Enemies are simulated by the leader (even if somebody else hosts the room); guests get them from the usual snapshots: guests never spawn.
const POSE_HZ = 30, SNAP_HZ = 15, TIMEOUT = 6000;   // [u5] 30 Hz binary poses, 15 Hz enemy snapshots (unreliable)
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
// [u3] PvP Mode: 'normal' | 'pvp'. Part of every room id, so PvP-Mode players only ever meet PvP-Mode players.
let gameMode = 'normal';
const MODE_KEY = 'ss27rpg-mode';
// [store] the /test/ copy gets its own rooms, so test builds never mix with store players
const CHANNEL = /\/test(\/|$)/.test(location.pathname) ? 'ss27rpg-test' : 'ss27rpg';
function roomPrefix() { return gameMode === 'pvp' ? CHANNEL + '-pvp' : CHANNEL; }
function modeTag() { return gameMode === 'pvp' ? 'PvP · ' : ''; }

// [final] player safety: hide a player (remembered by their install id, not their name). Hidden = not drawn, no name tag, their
// blade doesn't touch me, no PvP either way, and their party / trade / duel requests are declined for me.
const hidden = new Map(); let myUid = '';
const skey = (k) => { const s = new URLSearchParams(location.search).get('save'); return 'ss27rpg-' + k + (s ? '-' + s : ''); };
function loadSafety() {
  try { myUid = localStorage.getItem(skey('uid')) || ''; if (!/^[a-z0-9]{12,40}$/.test(myUid)) { const a = new Uint32Array(4); crypto.getRandomValues(a); myUid = [...a].map((v) => v.toString(36).padStart(7, '0')).join(''); localStorage.setItem(skey('uid'), myUid); } } catch (_) { /* no storage: hiding lasts for this session */ }
  try { for (const [u, n] of JSON.parse(localStorage.getItem(skey('hidden')) || '[]')) if (typeof u === 'string') hidden.set(u, String(n || 'Player').slice(0, 16)); } catch (_) { /* ignore */ }
}
function saveHidden() { try { localStorage.setItem(skey('hidden'), JSON.stringify([...hidden].slice(-200))); } catch (_) { /* ignore */ } }
function hideKey(r) { return r.uid || 'p:' + r.pid; }
function isHidden(pid) { const r = remotes.get(pid); return !!r && hidden.has(hideKey(r)); }
function hidePlayer(pid, on = true) {
  const r = remotes.get(pid); if (!r) return false;
  if (!on) { hidden.delete(hideKey(r)); saveHidden(); emit('net:players', {}); return true; }
  hidden.set(hideKey(r), r.name); saveHidden();
  if (trade?.with.pid === pid) tradeCancel(true);
  if (duel?.opp === pid) { sendTo(pid, { t: 'du', op: 'yield' }); endDuel(null, 'left'); }
  if (party?.members.includes(pid)) { if (party.leader === selfPid) removeMember(pid); else leaveParty(); }
  for (const [rid, q] of incomingReq) if (q.from.pid === pid) { incomingReq.delete(rid); emit('net:requestClosed', { id: rid }); }
  emit('net:players', {}); return true;
}
function unhideAll() { hidden.clear(); saveHidden(); emit('net:players', {}); }

const netLog = [];
function log(...a) { netLog.push((performance.now() / 1000).toFixed(1) + ' ' + a.join(' ')); if (netLog.length > 60) netLog.shift(); }
function emit(evt, data) { (origEmit || game.emit)?.call(game, evt, data); }
function toast(text, kind) { emit('toast', { text, kind }); }
function me() { return game.state || {}; }
function myInfo() {
  const eco = game.economy; const w = eco?.equipped?.('weapon'), a = eco?.equipped?.('armor');
  return { t: 'info', name: me().name || 'Player', level: me().level || 1, weapon: game.player?.loan?.weapon?.id || w?.id || null, wupg: (game.player?.loan?.weapon ? game.player.loan.weapon.upg : w?.upg) || 0, armor: a?.id || null, area, partyId: party?.id || null, inDuel: !!duel, mode: gameMode, u: myUid || undefined, dom: me().settings?.dominant === 'left' ? 'left' : 'right', lk: game.looks?.wire?.() };   // [play] lk = bought looks + title
}
function setStatus(o) { Object.assign(status, o); status.peers = remotes.size; emit('net:status', status); }
function areaName(a) { return AREA_NAMES[a] || game.data?.FLOORS?.find((f) => f.id === a)?.name || a; }

/* ======================= [u5] transports (Gorilla-Tag-style rooms) ======================= */
// PeerJS star per room: the room host holds the broker id `<prefix>-<area>-<n>` (public shard n) or `<prefix>-x<CODE>-<area>`
// (private) and relays. Every player also owns a personal broker id `ss27rpg-p-<pid>` (mePeer) used to probe/join rooms and
// as the deterministic migration target: when the host leaves, the first member of the host's roster (join order) becomes
// host on its mePeer immediately (others connect straight to it, < 2 s) and re-claims the room id in the background.
// Each link = PeerJS reliable-ordered DataConnection (JSON events) + a negotiated unreliable-unordered RTCDataChannel on the
// same RTCPeerConnection ({ordered:false, maxRetransmits:0}) for binary poses / net.sendFast; if that channel can't open
// (old browser, mock), poses fall back to the reliable channel (base64).
const ROOM_MAX = 10, SHARDS = 12, BATCH = 4, HB_MS = 1000, DEAD_MS = 4000, U_ID = 37, FAR2 = 20 * 20;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I/L
let privCode = null, myPeerId = '', mePeer = null, mePeerP = null, netsim = null, hiddenAt = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function iceServers() {
  return [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },   // PeerJS 1.5 default TURN
    { urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443?transport=tcp'], username: 'openrelayproject', credential: 'openrelayproject' },   // fallback (TCP 443 passes strict hotspots); ICE just skips dead servers
  ];
}
function peerOpts() { return { debug: 0, pingInterval: 3000, config: { iceServers: iceServers(), sdpSemantics: 'unified-plan' } }; }
function waitPeer(peer, ms = 6000) {
  return new Promise((res) => {
    let done = false; const fin = (v) => { if (!done) { done = true; clearTimeout(to); res(v); } };
    const to = setTimeout(() => fin({ err: 'timeout' }), ms);
    peer.on('open', () => fin({ ok: true })); peer.on('error', (e) => fin({ err: e?.type || 'error' }));
  });
}
function cleanCode(c) { c = String(c || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^A-Z0-9]/g, ''); c = [...c].filter((ch) => CODE_CHARS.includes(ch)).join(''); return c.length >= 4 && c.length <= 6 ? c : null; }
function makeCode() { let s = ''; const a = new Uint32Array(5); crypto.getRandomValues(a); for (const v of a) s += CODE_CHARS[v % CODE_CHARS.length]; return s; }
function roomLabel(areaId, info) { if (info.code?.length > 6) return `Arena · ${areaName(areaId)}`; return info.code ? `${modeTag()}Private room ${info.code}` : `${modeTag()}${areaName(areaId)} · Room ${info.shard}`; }

// ---- ?netsim=ping,jitter,loss : everything this page RECEIVES is delayed (ping/2 + rand*jitter ms); unreliable is also dropped
function parseNetsim() {
  const q = new URLSearchParams(location.search).get('netsim'); if (!q) return null;
  const [p, j, l] = q.split(',').map(Number); return { ping: p || 0, jitter: j || 0, loss: (l || 0) / 100, relT: 0 };
}
function inbound(reliable, fn) {
  const S = netsim; if (!S) { fn(); return; }
  if (!reliable && Math.random() < S.loss) return;
  const t = now(); let at = t + S.ping / 2 + Math.random() * S.jitter;
  if (reliable) { at = Math.max(at, S.relT); S.relT = at; }
  setTimeout(fn, at - t);
}

// ---- my personal broker peer
async function getMePeer() {
  if (mePeer && !mePeer.destroyed) { if (mePeer.disconnected) try { mePeer.reconnect(); } catch (_) {} return mePeer; }
  if (mePeerP) return mePeerP;
  mePeerP = (async () => {
    for (let i = 0; i < 4; i++) {
      const id = 'ss27rpg-p-' + selfPid + (i ? '-' + Math.random().toString(36).slice(2, 6) : '');
      const p = new window.Peer(id, peerOpts()); const r = await waitPeer(p, 6000);
      if (r.ok) { mePeer = p; myPeerId = id; wireMePeer(p); log('mePeer', id); return p; }
      try { p.destroy(); } catch (_) {}
      if (r.err !== 'unavailable-id') await sleep(500 * (i + 1));
    }
    return null;
  })();
  try { return await mePeerP; } finally { mePeerP = null; }
}
function wireBroker(p, isAlive) {   // keep the broker websocket up (only needed for discovery / new joins; links are P2P)
  let tries = 0;
  const kick = () => {
    if (p.destroyed || !isAlive()) return; if (!p.disconnected) { tries = 0; return; }
    try { p.reconnect(); } catch (_) {}
    setTimeout(kick, Math.min(8000, 700 * 2 ** tries++));
  };
  p.on('disconnected', () => setTimeout(kick, 200));
  p.on('error', (e) => { if (/network|server-error|socket/.test(e?.type || '')) setTimeout(kick, 500); });
  return kick;
}
function wireMePeer(p) {
  p.on('connection', (conn) => onIncoming(conn));
  p.kick = wireBroker(p, () => mePeer === p);
  p.on('close', () => { if (mePeer === p) mePeer = null; });
}
// someone connected to my personal id: if I host, accept; otherwise answer probes/hellos (redirect to my host)
function onIncoming(conn) {
  if (room && room.isHost && !room.closed && room.accept) { room.accept(wrapLink(conn)); return; }
  const L = wrapLink(conn);
  L.onMsg = (m) => {
    if (room && room.isHost && !room.closed && room.accept) { room.accept(L, m); return; }   // became host meanwhile
    if (m.t === 'probe') L.send({ t: 'count', n: 0, max: ROOM_MAX, notHost: true });
    else if (m.t === 'hello') L.send(room && !room.closed && room.hostPeerId ? { t: 'redirect', to: room.hostPeerId } : { t: 'notyet' });
    else return;
    setTimeout(() => L.close(), 400);
  };
}

// ---- link = reliable PeerJS DataConnection + negotiated unreliable channel
function b64(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
function unb64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; }
function wrapLink(conn) {
  const L = { conn, u: null, last: now(), closed: false, onMsg: null, onBin: null, onClose: null, peer: conn.peer };
  const fail = () => { if (L.closed) return; L.closed = true; try { L.u?.close(); } catch (_) {} try { conn.close(); } catch (_) {} const f = L.onClose; L.onClose = null; f?.(); };
  conn.on('data', (m) => {
    L.last = now(); if (!m || typeof m !== 'object') return;
    inbound(true, () => {
      if (L.closed) return;
      if (m.t === 'pb') { if (typeof m.b === 'string') try { L.onBin?.(unb64(m.b)); } catch (_) {} return; }
      if (m.t === 'fj') { try { const j = JSON.parse(m.j); if (j && typeof j === 'object') L.onMsg?.(j, true); } catch (_) {} return; }
      L.onMsg?.(m, false);
    });
  });
  conn.on('close', fail); conn.on('error', () => {});
  const setupU = () => {
    const pc = conn.peerConnection; if (L.u || L.closed || !pc?.createDataChannel) return;
    try {
      const u = pc.createDataChannel('u', { negotiated: true, id: U_ID, ordered: false, maxRetransmits: 0 });
      u.binaryType = 'arraybuffer'; L.u = u;
      u.onmessage = (ev) => {
        L.last = now(); const d = ev.data;
        inbound(false, () => {
          if (L.closed) return;
          if (typeof d === 'string') { try { const j = JSON.parse(d); if (j && typeof j === 'object') L.onMsg?.(j, true); } catch (_) {} }
          else if (d instanceof ArrayBuffer) L.onBin?.(d);
        });
      };
      u.onclose = () => { if (L.u === u) L.u = null; };
    } catch (err) { log('u-channel', err?.message || err); }
  };
  if (conn.open) setupU(); else conn.on('open', setupU);
  L.send = (m) => { if (!L.closed && conn.open) try { conn.send(m); } catch (_) {} };
  L.sendU = (data) => {   // ArrayBuffer (binary pose) or string (JSON); unreliable when possible
    if (L.closed) return;
    const u = L.u;
    if (u && u.readyState === 'open') { if (u.bufferedAmount < 24000) try { u.send(data); } catch (_) {} return; }   // congested -> drop (never queue stale poses)
    if (!conn.open || (conn.dataChannel?.bufferedAmount || 0) > 65536) return;
    try { conn.send(typeof data === 'string' ? { t: 'fj', j: data } : { t: 'pb', b: b64(data) }); } catch (_) {}
  };
  L.close = fail;
  return L;
}
function connectTo(peer, id, ms = 3000) {
  return new Promise((res) => {
    let done = false; const fin = (v) => { if (!done) { done = true; clearTimeout(to); peer.off?.('error', onErr); res(v); } };
    let conn; try { conn = peer.connect(id, { serialization: 'json', reliable: true, label: 'r' }); } catch (_) { res({ err: 'error' }); return; }
    if (!conn) { res({ err: 'error' }); return; }
    const to = setTimeout(() => { try { conn.close(); } catch (_) {} fin({ err: 'timeout' }); }, ms);
    const onErr = (e) => { if (e?.type === 'peer-unavailable' && (!e.message || String(e.message).endsWith(' ' + id))) { try { conn.close(); } catch (_) {} fin({ err: 'none' }); } };
    peer.on('error', onErr);
    conn.on('open', () => fin({ L: wrapLink(conn) }));
    conn.on('error', () => fin({ err: 'error' }));
  });
}
function ask(L, msg, types, ms) {
  return new Promise((res) => {
    let done = false; const prev = L.onClose;
    const fin = (v) => { if (done) return; done = true; clearTimeout(to); L.onMsg = null; L.onClose = prev; res(v); };
    const to = setTimeout(() => fin(null), ms);
    L.onMsg = (m) => { if (types.includes(m.t)) fin(m); };
    L.onClose = () => { fin(null); };
    L.send(msg);
  });
}
const helloMsg = () => ({ t: 'hello', pid: selfPid, peerId: myPeerId, name: me().name || 'Player' });

// ---- host side
function makeHost(areaId, info, prevRoster) {
  const R = { isHost: true, hostPid: selfPid, hostPeerId: myPeerId, label: roomLabel(areaId, info), code: info.code || null, shard: info.shard || null, roomId: info.roomId, closed: false, members: new Map(), claim: null, slot: 0, hx: 0, hz: 0 };
  const prevSlot = new Map((prevRoster || []).map((e) => [e[0], e[2]])); const used = new Set();
  R.slot = prevSlot.get(selfPid) ?? 0; used.add(R.slot);
  const freeSlot = (pid) => { const s = prevSlot.get(pid); if (s != null && !used.has(s)) return s; for (let i = 0; i < 64; i++) if (!used.has(i)) return i; return 63; };
  R.rosterList = () => { const l = [[selfPid, myPeerId, R.slot, me().name || 'Player']]; for (const m of R.members.values()) l.push([m.pid, m.peerId, m.slot, m.name]); return l; };
  const rosterMsg = () => ({ t: 'roster', host: selfPid, hostPeerId: myPeerId, list: R.rosterList(), code: R.code, shard: R.shard, roomId: R.roomId });
  R.roster = R.rosterList();
  const changed = () => { R.roster = R.rosterList(); const m = rosterMsg(); for (const x of R.members.values()) x.link.send(m); R.onRoster?.(); };
  const relay = (msg, exceptPid) => {
    if (msg.to) { if (msg.to === selfPid) return; R.members.get(msg.to)?.link.send(msg); return; }
    for (const m of R.members.values()) if (m.pid !== exceptPid) m.link.send(msg);
  };
  const relayU = (data, from, hx, hz) => {   // interest management: far players (> 20 m) are relayed at ~10 Hz instead of 30
    const t = now();
    for (const m of R.members.values()) {
      if (m.pid === from?.pid) continue;
      if (from) { const dx = m.hx - hx, dz = m.hz - hz; if (dx * dx + dz * dz > FAR2) { const lt = from.relayT.get(m.pid) || 0; if (t - lt < 90) continue; from.relayT.set(m.pid, t); } }
      m.link.sendU(data);
    }
  };
  const drop = (mem, why) => {
    if (R.members.get(mem.pid) !== mem) return;
    R.members.delete(mem.pid); used.delete(mem.slot); mem.link.onClose = null; mem.link.close();
    log('host drop', mem.pid, why || ''); R.onGone?.(mem.pid); relay({ t: 'bye', from: mem.pid }); changed();
  };
  R.accept = (L, firstMsg) => {
    let mem = null;
    L.onMsg = (m, viaU) => {
      if (R.closed) return;
      if (!mem) {
        if (m.t === 'probe') { L.send({ t: 'count', n: R.members.size + 1, max: ROOM_MAX, host: selfPid, code: R.code }); return; }
        if (m.t !== 'hello' || !m.pid) return;
        const pid = String(m.pid); if (pid === selfPid) return;
        const old = R.members.get(pid);
        if (!old && R.members.size >= ROOM_MAX - 1) { L.send({ t: 'full' }); setTimeout(() => L.close(), 300); return; }
        if (old) { R.members.delete(pid); used.delete(old.slot); old.link.onClose = null; old.link.close(); }   // same player reconnecting: replace, never duplicate
        mem = { pid, peerId: String(m.peerId || L.peer || ''), name: String(m.name || 'Player').slice(0, 16), slot: 0, link: L, hx: 0, hz: 0, relayT: new Map() };
        mem.slot = freeSlot(pid); used.add(mem.slot); R.members.set(pid, mem);
        L.send({ ...rosterMsg(), t: 'welcome', hostPid: selfPid, slot: mem.slot });
        log('host accept', pid, 'slot', mem.slot); changed(); R.onJoin?.(pid);
        return;
      }
      if (m.t === 'hb') return;
      if (m.t === 'bye') { drop(mem, 'bye'); return; }
      m.from = mem.pid;   // stamp sender (no spoofing)
      if (!m.to || m.to === selfPid) R.onMsg?.(m);
      if (m.to === selfPid) return;
      if (viaU) { const s = JSON.stringify(m); if (m.to) R.members.get(m.to)?.link.sendU(s); else for (const x of R.members.values()) if (x !== mem) x.link.sendU(s); }
      else relay(m, mem.pid);
    };
    L.onBin = (buf) => {
      if (!mem || R.closed || buf.byteLength < PKT) return;
      const D = new DataView(buf); D.setUint8(1, mem.slot); mem.hx = D.getFloat32(8, true); mem.hz = D.getFloat32(16, true);
      R.onPose?.(mem.pid, buf); relayU(buf, mem, mem.hx, mem.hz);
    };
    L.onClose = () => { if (mem) drop(mem, 'closed'); };
    if (firstMsg) L.onMsg(firstMsg, false);
  };
  const attachClaim = (p) => { R.claim = p; p.on('connection', (conn) => { if (!R.closed) R.accept(wrapLink(conn)); else try { conn.close(); } catch (_) {} }); wireBroker(p, () => R.claim === p && !R.closed); };
  if (info.claim) attachClaim(info.claim);
  // migrated host: take the room id back as soon as the broker frees it (new players can then find this room)
  R.reclaim = async () => {
    for (let i = 0; i < 40 && !R.closed && !R.claim; i++) {
      const p = new window.Peer(R.roomId, peerOpts()); const r = await waitPeer(p, 5000);
      if (R.closed) { try { p.destroy(); } catch (_) {} return; }
      if (r.ok) { attachClaim(p); log('reclaimed', R.roomId); return; }
      try { p.destroy(); } catch (_) {} await sleep(1500);
    }
  };
  R.hb = setInterval(() => {
    if (R.closed) return; const t = now();
    for (const m of [...R.members.values()]) { if (t - m.link.last > DEAD_MS) drop(m, 'timeout'); else m.link.send({ t: 'hb' }); }
    if ((R.hbN = (R.hbN || 0) + 1) % 3 === 0) changed();   // periodic roster (heals anyone who missed one)
    if (R.claim && R.claim.destroyed) { R.claim = null; R.reclaim(); }
  }, HB_MS);
  R.send = (msg) => { msg.from = selfPid; relay(msg, null); };
  R.sendU = (data, to) => {
    if (typeof data !== 'string') { const D = new DataView(data); D.setUint8(1, R.slot); R.hx = D.getFloat32(8, true); R.hz = D.getFloat32(16, true); relayU(data, null, R.hx, R.hz); return; }
    if (to) R.members.get(to)?.link.sendU(data); else for (const m of R.members.values()) m.link.sendU(data);
  };
  R.close = () => {
    if (R.closed) return; R.closed = true; clearInterval(R.hb);
    for (const m of R.members.values()) { m.link.send({ t: 'bye', from: selfPid }); m.link.onClose = null; const L = m.link; setTimeout(() => L.close(), 80); }
    R.members.clear(); const c = R.claim; R.claim = null; if (c) setTimeout(() => { try { c.destroy(); } catch (_) {} }, 100);
  };
  R.count = () => R.members.size;
  return R;
}

// ---- client side
function makeClient(L, w, areaId, info) {
  const R = { isHost: false, hostPid: w.hostPid || w.host, hostPeerId: w.hostPeerId || L.peer, label: roomLabel(areaId, info), code: info.code || null, shard: info.shard || null, roomId: info.roomId, closed: false, link: L, slot: w.slot | 0, roster: [], slotPid: new Map() };
  const setRoster = (m) => {
    if (!Array.isArray(m.list)) return;
    R.roster = m.list.filter((e) => Array.isArray(e) && e[0]).map((e) => [String(e[0]), String(e[1] || ''), e[2] | 0, String(e[3] || 'Player').slice(0, 16)]);
    R.slotPid.clear(); for (const e of R.roster) R.slotPid.set(e[2], e[0]);
    if (m.host) R.hostPid = String(m.host); if (m.hostPeerId) R.hostPeerId = String(m.hostPeerId);
    const mine = R.roster.find((e) => e[0] === selfPid); if (mine) R.slot = mine[2];
    R.onRoster?.();
  };
  setRoster(w);
  const lost = (why) => { if (R.closed) return; R.closed = true; clearInterval(R.hb); L.onClose = null; L.close(); log('host lost', why || ''); R.onLost?.(); };
  L.onMsg = (m) => {
    if (R.closed) return;
    if (m.t === 'hb' || m.t === 'welcome' || m.t === 'count') return;
    if (m.t === 'roster') { setRoster(m); return; }
    if (m.t === 'bye' && (m.from === R.hostPid || !m.from)) { lost('host bye'); return; }
    R.onMsg?.(m);
  };
  L.onBin = (buf) => { if (R.closed || buf.byteLength < PKT) return; const pid = R.slotPid.get(new Uint8Array(buf, 1, 1)[0]); if (pid && pid !== selfPid) R.onPose?.(pid, buf); };
  L.onClose = () => lost('closed');
  R.hb = setInterval(() => { if (R.closed) return; if (now() - L.last > DEAD_MS) { lost('timeout'); return; } L.send({ t: 'hb' }); }, HB_MS);
  R.send = (m) => { m.from = selfPid; L.send(m); };
  R.sendU = (data) => { if (typeof data !== 'string') new DataView(data).setUint8(1, R.slot); L.sendU(data); };
  R.close = () => { if (R.closed) return; R.closed = true; clearInterval(R.hb); L.send({ t: 'bye' }); L.onClose = null; setTimeout(() => L.close(), 80); };
  R.count = () => Math.max(0, R.roster.length - 1);
  R.checkAlive = () => { if (!R.closed && now() - L.last > DEAD_MS) lost('timeout'); };
  return R;
}
// hello on an open link -> client room, or follow one redirect
async function helloJoin(cp, L, areaId, info, depth = 0) {
  const a = await ask(L, helloMsg(), ['welcome', 'full', 'redirect', 'notyet'], 3000);
  if (a?.t === 'welcome') return { R: makeClient(L, a, areaId, info) };
  L.close();
  if (a?.t === 'redirect' && a.to && depth < 2) { const c = await connectTo(cp, String(a.to), 2500); if (c.L) return helloJoin(cp, c.L, areaId, info, depth + 1); return { err: 'gone' }; }
  return { err: a?.t || 'gone' };
}

// ---- quick join (public): claim/probe shards in parallel, join the FULLEST non-full room, else host the lowest free shard
async function joinPublic(areaId, seq, cp) {
  const pre = `${roomPrefix()}-${areaId}-`; let tries = 0;
  for (let b = 0; b < SHARDS; b += BATCH) {
    const ns = []; for (let n = b + 1; n <= Math.min(SHARDS, b + BATCH); n++) ns.push(n);
    const claims = new Map(), found = []; let decided = false, brokerTrouble = 0, pending = 0;
    const settle = Promise.all(ns.map(async (n) => {
      const id = pre + n;
      const p = new window.Peer(id, peerOpts()); const r = await waitPeer(p, 5000);
      if (r.ok) { if (decided) try { p.destroy(); } catch (_) {} else claims.set(n, p); return; }
      try { p.destroy(); } catch (_) {}
      if (r.err !== 'unavailable-id') { brokerTrouble++; return; }
      if (decided) return;
      pending++; const c = await connectTo(cp, id, 4000); if (!c.L) { pending--; return; }
      if (decided) { pending--; c.L.close(); return; }
      const a = await ask(c.L, { t: 'probe' }, ['count'], 2000); pending--;
      if (decided || !a || a.notHost || !(a.n < ROOM_MAX)) { c.L.close(); return; }
      found.push({ n, L: c.L, count: a.n });
    }));
    await Promise.race([settle, sleep(2600)]);   // decide fast: anything slower than ~2.6 s (ghost ids) is ignored
    if (!found.length && (pending > 0 || !claims.size)) await Promise.race([settle, sleep(3500)]);   // slow links (TURN): don't split off into an empty room while a real room is still answering
    decided = true;
    const release = (keepN) => { for (const [n, p] of claims) if (n !== keepN) try { p.destroy(); } catch (_) {} };
    if (seq !== joinSeq) { release(-1); for (const f of found) f.L.close(); return null; }
    found.sort((x, y) => y.count - x.count || x.n - y.n);
    for (let i = 0; i < found.length; i++) {
      const f = found[i]; const j = await helloJoin(cp, f.L, areaId, { shard: f.n, roomId: pre + f.n });
      if (seq !== joinSeq) { j.R?.close(); release(-1); for (const g of found.slice(i + 1)) g.L.close(); return null; }
      if (j.R) { release(-1); for (const g of found.slice(i + 1)) g.L.close(); log('joined shard', f.n, 'with', f.count); return j.R; }
    }
    if (claims.size) {
      const n = Math.min(...claims.keys()); release(n); log('hosting shard', n);
      return makeHost(areaId, { shard: n, roomId: pre + n, claim: claims.get(n) });
    }
    if (brokerTrouble >= ns.length) { if (++tries > 2) return null; await sleep(1200); b -= BATCH; continue; }   // broker down: retry this batch
  }
  return null;
}
async function joinPrivate(areaId, seq, cp, code) {
  const id = `${roomPrefix()}-x${code}-${areaId}`;
  for (let i = 0; i < 6; i++) {
    const p = new window.Peer(id, peerOpts()); const r = await waitPeer(p, 5000);
    if (seq !== joinSeq) { try { p.destroy(); } catch (_) {} return null; }
    if (r.ok) { log('hosting private', code); return makeHost(areaId, { code, roomId: id, claim: p }); }
    try { p.destroy(); } catch (_) {}
    if (r.err !== 'unavailable-id') { await sleep(1000); continue; }
    const c = await connectTo(cp, id, 3000); if (seq !== joinSeq) { c.L?.close(); return null; }
    if (c.L) { const j = await helloJoin(cp, c.L, areaId, { code, roomId: id }); if (seq !== joinSeq) { j.R?.close(); return null; } if (j.R) return j.R; if (j.err === 'full') return { full: true }; }
    await sleep(400 + Math.random() * 600);
  }
  return null;
}
async function joinPeerRoom(areaId, seq) {
  const cp = await getMePeer(); if (seq !== joinSeq) return null;
  if (!cp) { setStatus({ connected: false, text: 'Cannot reach the multiplayer server' }); return null; }
  const code = actKey || privCode; return code ? joinPrivate(areaId, seq, cp, code) : joinPublic(areaId, seq, cp);   // [play]
}
// ---- host migration: the first member of the old roster (join order) that is still alive becomes host
async function migrate(old, areaId, seq) {
  const cp = await getMePeer(); if (!cp || seq !== joinSeq) return null;
  const info = { code: old.code, shard: old.shard, roomId: old.roomId };
  const cands = old.roster.filter((e) => e[0] !== old.hostPid);
  const deadline = now() + 9000;
  while (now() < deadline) {
    for (const [pid, peerId] of cands) {
      if (seq !== joinSeq) return null;
      if (pid === selfPid) { const R = makeHost(areaId, info, old.roster); R.reclaim(); log('migrated: I host'); return R; }
      if (!peerId) continue;
      const c = await connectTo(cp, peerId, 2000); if (seq !== joinSeq) { c.L?.close(); return null; }
      if (!c.L) continue;   // that candidate is gone too -> next one
      const a = await ask(c.L, helloMsg(), ['welcome', 'full', 'redirect', 'notyet'], 2500);
      if (a?.t === 'welcome') { log('migrated to', pid); return makeClient(c.L, a, areaId, info); }
      c.L.close();
      if (a?.t === 'redirect' && a.to && a.to !== old.hostPeerId) {   // my link broke but the room is fine: go back to the real host
        const d = await connectTo(cp, String(a.to), 2500); if (d.L) { const j = await helloJoin(cp, d.L, areaId, info); if (j.R) return j.R; }
      }
      break;   // candidate alive but not hosting yet: wait for it (never skip an alive candidate -> no split brain)
    }
    await sleep(350);
  }
  return null;
}

// ---- ?net=bc : BroadcastChannel transport (one browser, many tabs) with the same room rules (10 max, fullest first, codes)
function bcName(areaId, n) { const code = actKey || privCode; return code ? `${roomPrefix()}-bc-x${code}-${areaId}` : `${roomPrefix()}-bc-${areaId}-${n}`; }
function bcCount(name, ms) {
  return new Promise((res) => {
    const ch = new BroadcastChannel(name), seen = new Set();
    ch.onmessage = (ev) => { const m = ev.data; if (m?.from && m.from !== selfPid && m.t === 'hb') seen.add(m.from); };
    ch.postMessage({ t: 'q', from: selfPid });
    setTimeout(() => { ch.close(); res(seen.size); }, ms);
  });
}
async function joinBC(areaId, seq) {
  if (actKey || privCode) { const c = await bcCount(bcName(areaId, 0), 350); if (seq !== joinSeq) return null; if (c >= ROOM_MAX) return { full: true }; return bcRoom(areaId, { code: actKey || privCode, roomId: bcName(areaId, 0) }); }
  const counts = await Promise.all(Array.from({ length: SHARDS }, (_, i) => bcCount(bcName(areaId, i + 1), 350)));
  if (seq !== joinSeq) return null;
  let best = -1; for (let i = 0; i < SHARDS; i++) if (counts[i] > 0 && counts[i] < ROOM_MAX && (best < 0 || counts[i] > counts[best])) best = i;
  if (best < 0) best = counts.findIndex((c) => c === 0);
  if (best < 0) return null;
  return bcRoom(areaId, { shard: best + 1, roomId: bcName(areaId, best + 1) });
}
function bcRoom(areaId, info) {
  const ch = new BroadcastChannel(info.roomId); const seen = new Map(); const jt = Date.now() + Math.random();
  const R = { isHost: false, hostPid: selfPid, hostPeerId: '', label: roomLabel(areaId, info), code: info.code || null, shard: info.shard || null, roomId: info.roomId, closed: false, bc: true, roster: [] };
  const recompute = () => {
    const l = [[selfPid, '', 0, me().name || 'Player', jt]]; for (const [p, s] of seen) l.push([p, '', 0, s.name, s.jt]);
    l.sort((a, b) => a[4] - b[4] || (a[0] < b[0] ? -1 : 1)); l.forEach((e, i) => { e[2] = i; });
    R.roster = l;
    const h = l[0][0]; const was = R.hostPid; R.hostPid = h; R.isHost = h === selfPid; if (was !== h) R.onHost?.();
    if (l.findIndex((e) => e[0] === selfPid) >= ROOM_MAX && !R.closed) { log('bc overflow -> rejoin'); R.close(); R.onLost?.(); return; }   // lost a join race: move on
    R.onRoster?.();
  };
  ch.onmessage = (ev) => {
    const m = ev.data; if (!m || m.from === selfPid || R.closed) return;
    if (m.t === 'q') { ch.postMessage({ t: 'hb', from: selfPid, jt, name: me().name || 'Player' }); return; }
    if (m.to && m.to !== selfPid) return;
    inbound(m.t !== 'pbin' && m.t !== 'fjs', () => {
      if (R.closed) return;
      const known = seen.has(m.from); const s = seen.get(m.from) || { t: 0, jt: m.jt ?? Date.now(), name: 'Player' }; s.t = now(); const jtCh = !!m.jt && s.jt !== m.jt; if (m.jt) s.jt = m.jt; if (m.name) s.name = String(m.name).slice(0, 16); seen.set(m.from, s);
      if (!known || jtCh) recompute();   // [u5] (Helper 2) re-elect when the real join time arrives — a pose packet first gave a guessed jt → two hosts
      if (m.t === 'hb') return;
      if (m.t === 'bye') { seen.delete(m.from); recompute(); R.onGone?.(m.from); return; }
      if (m.t === 'pbin') { if (m.b instanceof ArrayBuffer) R.onPose?.(m.from, m.b); return; }
      if (m.t === 'fjs') { try { const j = JSON.parse(m.j); j.from = m.from; R.onMsg?.(j); } catch (_) {} return; }
      R.onMsg?.(m);
    });
  };
  R.send = (msg) => { msg.from = selfPid; if (!R.closed) ch.postMessage(msg); };
  R.sendU = (data, to) => { if (R.closed) return; if (typeof data === 'string') ch.postMessage({ t: 'fjs', from: selfPid, to, j: data }); else ch.postMessage({ t: 'pbin', from: selfPid, b: data }); };
  const beat = () => { if (!R.closed) ch.postMessage({ t: 'hb', from: selfPid, jt, name: me().name || 'Player' }); };
  R.hb = setInterval(() => { beat(); const t = now(); for (const [p, s] of seen) if (t - s.t > DEAD_MS) { seen.delete(p); recompute(); R.onGone?.(p); } }, HB_MS);
  R.close = () => { if (R.closed) return; ch.postMessage({ t: 'bye', from: selfPid }); R.closed = true; clearInterval(R.hb); ch.close(); };
  R.count = () => seen.size;
  beat(); recompute();
  return R;
}

/* ======================= room lifecycle ======================= */
function noNet() { return navigator.onLine === false ? 'No internet — playing solo' : ''; }   // [final]
const SOLO = 'Playing solo — retrying…'; let joinFails = 0;   // [final]
async function joinArea(areaId) {
  if (mode === 'off' || !areaId) return;
  leaveRoom(); area = areaId; rewarded.clear(); const seq = ++joinSeq; joining = true;
  setStatus({ connected: false, text: noNet() || (joinFails ? SOLO : 'Connecting…'), room: '', roomLabel: '' }); emitRoom();
  setTimeout(() => { if (seq === joinSeq && !room) { joinFails++; setStatus({ text: noNet() || SOLO }); emitRoom(); } }, 6000);   // [final] say so instead of "Connecting…" forever
  let R = null; const t0 = now();
  try { R = mode === 'bc' ? await joinBC(areaId, seq) : await joinPeerRoom(areaId, seq); } catch (err) { console.warn('[net] join failed', err); }
  if (seq !== joinSeq) { R?.close?.(); return; }
  joining = false;
  if (!R || R.full) {
    setStatus({ connected: false, text: R?.full ? 'Private room is full' : noNet() || SOLO }); emitRoom(); joinFails++;
    setTimeout(() => { if (seq === joinSeq && !room) joinArea(areaId); }, R?.full ? 6000 : 3000); return;
  }
  log('join', R.label, 'host=' + R.isHost, Math.round(now() - t0) + 'ms'); status.joinMs = Math.round(now() - t0);
  attachRoom(R, areaId);
}
function attachRoom(R, areaId) {
  room = R;
  R.onMsg = onMsg; R.onPose = onPose; R.onGone = (pid) => dropRemote(pid); R.onRoster = onRoster;
  R.onHost = () => { applyAuthority(); setStatus({ isHost: R.isHost }); emitRoom(); };
  R.onLost = async () => {   // host left / link died: migrate (keep remotes so avatars don't blink)
    if (room !== R) return; room = null; applyAuthority();
    setStatus({ connected: false, text: 'Host left — reconnecting…' }); emitRoom();
    const seq = ++joinSeq; joining = true; const t0 = now(); let N = null;
    try { if (mode === 'peer') N = await migrate(R, areaId, seq); } catch (err) { console.warn('[net] migrate', err); }
    if (seq !== joinSeq) { N?.close(); return; }
    joining = false;
    if (N) { status.migrateMs = Math.round(now() - t0); log('migrate ok', status.migrateMs + 'ms'); attachRoom(N, areaId); } else joinArea(areaId);
  };
  applyAuthority();
  joinFails = 0; setStatus({ connected: true, room: R.label, roomLabel: R.label, isHost: R.isHost, text: 'Online', code: privCode }); emitRoom();
  send(myInfo());
}
function leaveRoom() {
  joinSeq++; joining = false;
  if (trade) closeTrade('Trade cancelled');
  if (duel) endDuel(null, 'left');
  if (room) { const r = room; room = null; try { r.close(); } catch (_) {} }
  rosterSet = null; clearRemotes(); applyAuthority();
}
// [play] who runs the enemies: the room host, or in an activity arena its leader
function simPid() { return actKey && actLead && (actLead === selfPid || remotes.has(actLead)) ? actLead : room?.hostPid; }
function isSim() { return !room || simPid() === selfPid; }
function applyAuthority() {
  const auth = isSim();
  try { game.enemies?.setAuthority?.(auth); } catch (err) { console.warn('[net] setAuthority', err); }
  status.isHost = !!room?.isHost;
}
function send(msg) { if (room && !room.closed) room.send(msg); }
function sendTo(pid, msg) { msg.to = pid; send(msg); }
function sendFast(msg, to) { if (!room || room.closed) return; msg.from = selfPid; if (to) msg.to = to; room.sendU(JSON.stringify(msg), to); }
function rosterPids() { return room?.roster ? room.roster.map((e) => e[0]) : []; }
let rosterSet = null;   // pids in the current room (null = unknown): packets from anyone else are late leftovers -> ignored (no ghosts)
function inRoom(pid) { return !rosterSet || rosterSet.has(pid); }
function onRoster() {
  const ids = new Set(rosterPids()); rosterSet = room && !room.bc && ids.size ? ids : null;
  for (const r of [...remotes.values()]) if (!ids.has(r.pid) && now() - r.seen > 2500) dropRemote(r.pid);   // ghosts: not in the room any more
  emitRoom();
}
function roomInfo() {
  const R = room && !room.closed ? room : null; const players = [{ pid: selfPid, name: me().name || 'Player', me: true, level: me().level || 1 }];
  const seenP = new Set([selfPid]);
  for (const r of remotes.values()) { seenP.add(r.pid); players.push({ pid: r.pid, name: r.name, me: false, level: r.level }); }
  if (R?.roster) for (const e of R.roster) if (!seenP.has(e[0])) players.push({ pid: e[0], name: e[3] || 'Player', me: false, level: null });
  return { private: !!privCode, code: privCode, label: R?.label || '', shard: R?.shard ?? null, count: R ? players.length : 0, max: ROOM_MAX, isHost: !!R?.isHost, connected: !!R, joining, area, players };
}
let roomSig = '';
function emitRoom() { const i = roomInfo(); const sig = [i.label, i.count, i.isHost, i.connected, i.joining, i.code, i.players.map((p) => p.pid + p.name).join()].join('|'); if (sig === roomSig) return; roomSig = sig; emit('net:room', i); }
function privateRoom(code) {
  const c = code == null || code === '' ? null : cleanCode(code);
  if (code != null && code !== '' && !c) { game.audio?.play?.('error'); return false; }
  if (c === privCode && (room || joining)) return true;
  privCode = c; status.code = c;
  if (party && party.leader === selfPid) for (const pid of party.members) if (pid !== selfPid) sendTo(pid, { t: 'pcode', code: c, party: party.id });   // party follows
  if (mode !== 'off' && area && !actSolo && !actKey) setTimeout(() => joinArea(area), 60);   // let the party message flush first
  emitRoom(); return true;
}
function onPcode(pid, m) {
  if (!party || m.party !== party.id || party.leader !== pid) return;
  const c = m.code == null ? null : cleanCode(m.code); if (c === privCode) return;
  privCode = c; status.code = c; if (mode !== 'off' && area && !actSolo && !actKey) joinArea(area); emitRoom();
}
function quickJoin() { privCode = null; status.code = null; if (mode !== 'off' && area && !actSolo && !actKey) joinArea(area); emitRoom(); return true; }
// Quest sleep / tab hidden / Wi-Fi back: check the broker + room, rejoin if needed
function healthCheck() {
  if (mode === 'off' || !area || actSolo) return;   // [play] actSolo
  if (mode === 'peer') getMePeer().catch(() => {});
  if (room && !room.closed) { room.checkAlive?.(); return; }
  if (!room && !joining) joinArea(area);
}

/* ======================= remotes / avatars ======================= */
// [polish] last resort (models.js / body.js both failed): still a person in simple clothes with a face, hair, belt, arms, legs and the weapon
// in the hand, never a ball on a tube. Everything hangs on the tracked head and hands.
function fallbackAvatar() {
  const g = new T.Group(), M = (c, r = 0.85) => new T.MeshStandardMaterial({ color: c, roughness: r }), geos = [], mats = [];
  const skin = M(0xc99272, 0.6), cloth = M(0x5d6f58), dark = M(0x3a3028), boot = M(0x2e2119, 0.7), hair = M(0x3b2a1c); mats.push(skin, cloth, dark, boot, hair);
  const add = (par, geo, m, p, s) => { geos.push(geo); const o = new T.Mesh(geo, m); if (p) o.position.set(...p); if (s) o.scale.set(...s); o.castShadow = true; o.userData.castShadow = true; par.add(o); return o; };
  const ball = (par, m, p, s) => add(par, new T.SphereGeometry(1, 16, 12), m, p, s);
  const head = new T.Group(), trunk = new T.Group(); g.add(head, trunk);
  ball(head, skin, [0, 0.03, 0.06], [0.078, 0.1, 0.098]); ball(head, skin, [0, -0.045, 0.03], [0.062, 0.062, 0.068]); ball(head, hair, [0, 0.05, 0.072], [0.085, 0.092, 0.1]); ball(head, skin, [0, -0.03, -0.045], [0.012, 0.018, 0.014]);
  for (const s of [-1, 1]) { ball(head, dark, [s * 0.031, 0, -0.034], [0.009, 0.007, 0.005]); ball(head, skin, [s * 0.077, -0.01, 0.07], [0.01, 0.026, 0.018]); }
  add(head, new T.CylinderGeometry(0.05, 0.058, 0.14, 12), skin, [0, -0.13, 0.078]);
  // trunk: origin at the neck, hangs down
  ball(trunk, cloth, [0, -0.13, 0], [0.19, 0.16, 0.115]); add(trunk, new T.CylinderGeometry(0.165, 0.15, 0.34, 16), cloth, [0, -0.27, 0], [1, 1, 0.66]);
  add(trunk, new T.CylinderGeometry(0.155, 0.158, 0.05, 16), dark, [0, -0.42, 0], [1, 1, 0.68]); add(trunk, new T.CylinderGeometry(0.15, 0.2, 0.18, 16), cloth, [0, -0.52, 0], [1, 1, 0.7]);
  const seg = (m, r1, r2) => add(g, new T.CylinderGeometry(r2, r1, 1, 12), m), joint = (m, r) => ball(g, m, null, [r, r, r]);
  const limbs = [-1, 1].map((s) => ({ s, up: seg(cloth, 0.052, 0.044), fo: seg(skin, 0.04, 0.03), el: joint(cloth, 0.045), sh: joint(cloth, 0.06), th: seg(dark, 0.082, 0.058), sn: seg(boot, 0.057, 0.042), kn: joint(dark, 0.058), ft: ball(g, boot, null, [0.045, 0.04, 0.12]) }));
  const hand = (s) => { const h = new T.Group(); g.add(h); ball(h, skin, [s * 0.014, 0, 0.012], [0.03, 0.045, 0.05]); for (let i = 0; i < 4; i++) add(h, new T.TorusGeometry(0.026, 0.0105, 6, 10, Math.PI * 1.3), skin, [0, 0, -0.03 + i * 0.021]); ball(h, skin, [-s * 0.012, 0.032, -0.026], [0.012, 0.014, 0.03]); return h; };
  const lh = hand(-1), rh = hand(1), v = () => new T.Vector3(), A = v(), B = v(), E = v(), D = v(), pole = v(), Y = v().set(0, 1, 0), eu = new T.Euler(), qy = new T.Quaternion(); let weapon = null;
  const span = (o, a, b) => { D.subVectors(b, a); const l = D.length() || 1e-3; o.position.copy(a).addScaledVector(D, 0.5); o.quaternion.setFromUnitVectors(Y, D.divideScalar(l)); o.scale.set(1, l, 1); };
  const bend = (a, b, p, l1, l2) => { D.subVectors(b, a); let d = D.length() || 1e-3; D.divideScalar(d); if (d > (l1 + l2) * 0.98) { l1 = l2 = d * 0.51; } const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - x * x)); p.addScaledVector(D, -p.dot(D)).normalize(); return E.copy(a).addScaledVector(D, x).addScaledVector(p, h); };
  let ph = 0, lx = null, lz = 0, amp = 0;
  return {
    root: g,
    setPose(hp, hq, lp, lq, rp, rq) {
      head.position.copy(hp); head.quaternion.copy(hq); eu.setFromQuaternion(hq, 'YXZ'); qy.setFromAxisAngle(Y, eu.y);
      trunk.quaternion.copy(qy); trunk.position.set(0, 0, 0.085).applyQuaternion(qy).add(hp); trunk.position.y -= 0.17;
      const gy = game.world?.groundAt?.(hp.x, hp.z) ?? game.world?.heightAt?.(hp.x, hp.z) ?? hp.y - 1.62;
      if (lx !== null) { const d = Math.hypot(hp.x - lx, hp.z - lz); if (d < 0.5) { ph += d * 4.2; amp += (Math.min(1, d * 60) - amp) * 0.15; } } lx = hp.x; lz = hp.z;
      for (const L of limbs) {
        A.set(L.s * 0.18, -0.06, 0).applyQuaternion(qy).add(trunk.position); B.set(L.s * 0.012, -0.01, 0.075).applyQuaternion(L.s < 0 ? lq : rq).add(L.s < 0 ? lp : rp);
        bend(A, B, pole.set(L.s * 0.6, -0.7, 0.4).applyQuaternion(qy), 0.29, 0.26); L.sh.position.copy(A); L.el.position.copy(E); span(L.up, A, E); span(L.fo, E, B);
        A.set(L.s * 0.09, -0.58, 0).applyQuaternion(qy).add(trunk.position); const c = Math.sin(ph + (L.s > 0 ? Math.PI : 0)) * amp;
        B.set(L.s * 0.11, 0, -0.26 * c).applyQuaternion(qy).add(trunk.position); B.y = gy + 0.08 + Math.max(0, Math.cos(ph + (L.s > 0 ? Math.PI : 0))) * 0.1 * amp;
        bend(A, B, pole.set(0, 0, -1).applyQuaternion(qy), 0.44, 0.42); L.kn.position.copy(E); span(L.th, A, E); span(L.sn, E, B); L.ft.position.set(0, -0.04, -0.06).applyQuaternion(qy).add(B); L.ft.quaternion.copy(qy);
      }
      lh.position.copy(lp); lh.quaternion.copy(lq); rh.position.copy(rp); rh.quaternion.copy(rq);
    },
    setArmor() {},
    setWeapon(def) {
      if (weapon) { try { weapon.dispose?.(); } catch (_) {} weapon.group.removeFromParent(); weapon = null; } if (!def) return;
      try { weapon = game.models?.buildWeapon?.(def, {}); } catch (_) { weapon = null; } if (!weapon?.group) { weapon = null; return; }
      weapon.group.quaternion.setFromUnitVectors(Y, D.set(0, 0.34, -0.94).normalize()); weapon.group.position.copy(weapon.gripOffset).negate().applyQuaternion(weapon.group.quaternion); rh.add(weapon.group);
    },
    dispose() { try { weapon?.dispose?.(); } catch (_) {} for (const o of geos) o.dispose(); for (const m of mats) m.dispose(); },
  };
}
function tagKeyOf(r) { return r.name + r.level + (r.lk?.n || '') + (r.zone === 'pvp' ? '#pvp' : ''); }   // [u3] red tag in PvP zones
function tagFor(r) { return r.zone === 'pvp' ? nameSprite(r.name, '⚔ PvP · Lv ' + r.level, true) : nameSprite(r.name, 'Lv ' + r.level + (r.lk?.n ? ' · ' + game.looks.titleOf(r.lk) : '')); }   // [play] title
function nameSprite(text, sub, pvp) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d');
  x.fillStyle = pvp ? 'rgba(120,14,14,0.85)' : 'rgba(14,12,20,0.75)'; x.beginPath(); x.roundRect ? x.roundRect(8, 8, 496, 112, 30) : x.rect(8, 8, 496, 112); x.fill();
  x.font = '800 52px "Segoe UI", Roboto, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#f4ecdc'; x.fillText(text, 256, 52);
  x.font = '700 30px "Segoe UI", Roboto, Arial, sans-serif'; x.fillStyle = pvp ? '#ffb0a0' : '#f0c060'; x.fillText(sub, 256, 96, 470);
  if (pvp) { x.strokeStyle = '#ff5a4a'; x.lineWidth = 5; x.beginPath(); x.roundRect ? x.roundRect(8, 8, 496, 112, 30) : x.rect(8, 8, 496, 112); x.stroke(); }
  const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace;
  const s = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false })); s.scale.set(0.28, 0.07, 1); s.renderOrder = 15; return s;   // [u4] tiny, world-anchored above the head
}
function dropTag(t) { t.parent?.remove(t); try { t.material.map.dispose(); t.material.dispose(); } catch (_) {} }
/* [polish] name tag: follows the head softly (no shake from tracking noise), keeps a readable size up to ~10 m, fades out far away.
   Depth policy of world-anchored tags: tested against the world, never written, renderOrder 15 (nothing else shares that plane). */
function placeTag(r, dt) {
  const t = r.tag, h = r.v[0], cam = game.input?.head?.pos, d = cam ? cam.distanceTo(h) : 3, k = Math.min(3, Math.max(1, d / 3.2));
  t.scale.set(0.28 * k, 0.07 * k, 1); const y = h.y + 0.265 + 0.035 * k, p = t.position;
  if (dt <= 0 || !t.userData.on || Math.abs(p.x - h.x) + Math.abs(p.z - h.z) + Math.abs(p.y - y) > 0.8) { p.set(h.x, y, h.z); t.userData.on = true; }
  else { p.x = h.x; p.z = h.z; const e = y - p.y; p.y += e * (1 - Math.exp(-dt * (4 + 120 * Math.abs(e)))); }
  const o = Math.min(1, Math.max(0, (42 - d) / 10)); t.material.opacity = o; if (o <= 0) t.visible = false;
}
function ensureRemote(pid) {
  let r = remotes.get(pid); if (r) return r;
  r = { pid, name: 'Player',   // [u4] buf/off/flags/ext: snapshot interpolation + body extras
    level: 1, seen: now(), hp: 100, maxHp: 100, area: null, partyId: null, inDuel: false, weapon: null, armor: null, avatar: null, tag: null,
    tgt: new Float32Array(27), cur: new Float32Array(SNAP_N), hasPose: false, buf: [], off: null, flags: 0, ext: false, v: [new T.Vector3(), new T.Vector3(), new T.Vector3()], q: [new T.Quaternion(), new T.Quaternion(), new T.Quaternion()],
    blade: { base: new T.Vector3(), tip: new T.Vector3(), has: false, ptip: new T.Vector3() }, head: new T.Vector3() };
  r.bladeObj = { peerId: pid, base: r.blade.base, tip: r.blade.tip };
  remotes.set(pid, r); return r;
}
function buildAvatarFor(r) {
  if (r.avatar) { r.avatar.root.parent?.remove(r.avatar.root); try { r.avatar.dispose?.(); } catch (_) {} }
  let av = null; const wdef = r.weapon ? game.economy?.def?.(r.weapon) : null;
  if (!r.noBody) try { av = bodyAvatar(r, wdef); } catch (err) { console.warn('[net] remote body', err); av = null; }   // [u4] same body as the local player
  if (!av) try { av = game.models?.buildAvatar?.({ armorId: r.armor, weaponItem: wdef, upg: r.wupg }); } catch (err) { console.warn('[net] buildAvatar', err); }
  if (!av?.root) { av = fallbackAvatar(); av.setWeapon(wdef); }
  r.avatar = av; if (!av.root.parent) game.scene.add(av.root); av.root.visible = r.hasPose;
  r.builtArmor = r.armor; r.builtWeapon = r.weapon;
  if (r.tag) dropTag(r.tag);
  r.tag = tagFor(r); r.tag.visible = false; game.scene.add(r.tag); r.tagKey = tagKeyOf(r);
  try { av.nameTag?.(null); } catch (_) {}   // [u3] one tag only: net.js draws it (name, level, red in PvP zones)
}
// [u4] other players use the SAME body as the local player (body.js instance: hands gripping the weapon, IK arms, walking legs)
function bodyAvatar(r, wdef) {
  const BD = game.body; if (!BD?.createRemote || !game.models?.buildPlayerBody) return null;
  let fh = 0; for (const c of String(r.uid || r.pid)) fh = (fh * 31 + c.charCodeAt(0)) >>> 0;   // [vis] everyone keeps their own face
  const rb = BD.createRemote({ armorId: r.armor ?? null, face: fh % 5 });
  rb.setWeapon(wdef, r.wupg | 0, r.dom);
  const root = new T.Group(); root.name = 'remotePlayer:' + r.pid;
  return {
    root, rb, isBody: true,
    setArmor(id) { rb.setArmor(id ?? null); },
    setWeapon(def) { rb.setWeapon(def || null, r.wupg | 0, r.dom); },
    setPose() {}, nameTag() {},
    dispose() { rb.dispose(); root.removeFromParent(); },
  };
}
function dropRemote(pid) {
  const r = remotes.get(pid); if (!r) return; log('drop', pid);
  try { game.netsync?.forget?.(r); } catch (_) {}   // [u5]
  if (r.avatar) { r.avatar.root.parent?.remove(r.avatar.root); try { r.avatar.dispose?.(); } catch (_) {} }
  if (r.tag) dropTag(r.tag);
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
  if (!inRoom(pid)) return;   // [u5] late leftover from someone who left this room
  const isNew = !remotes.has(pid); const r = ensureRemote(pid); r.seen = now();
  switch (m.t) {
    case 'info': {
      if ((m.mode || 'normal') !== gameMode) { dropRemote(pid); return; }   // [u3] other game mode
      r.mode = m.mode || 'normal'; if (typeof m.u === 'string') r.uid = m.u.slice(0, 40);
      const dom = m.dom === 'left' ? 'left' : 'right';
      const changedLook = r.armor !== m.armor || r.weapon !== m.weapon || r.wupg !== (m.wupg | 0) || r.dom !== dom;
      Object.assign(r, { name: String(m.name || 'Player').slice(0, 16), level: m.level | 0 || 1, weapon: m.weapon, wupg: m.wupg | 0, armor: m.armor, area: m.area, partyId: m.partyId || null, inDuel: !!m.inDuel, dom, lk: game.looks?.parse?.(m.lk) || null });
      if (!r.avatar) buildAvatarFor(r);
      else if (changedLook && r.avatar.isBody) { r.avatar.setArmor(r.armor); r.avatar.setWeapon(r.weapon ? game.economy?.def?.(r.weapon) : null); r.builtArmor = r.armor; r.builtWeapon = r.weapon; }   // [u4]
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
      for (let i = 0; i < 21; i++) r.tgt[i] = +d[i] || 0;
      r.hp = d[21] ?? r.hp; r.maxHp = d[22] ?? r.maxHp;
      if (d.length >= 29) { for (let i = 0; i < 6; i++) r.tgt[21 + i] = d[23 + i]; r.blade.has = true; } else r.blade.has = false;
      pushSnap(r, m);   // [u4]
      if (!r.hasPose) { r.cur.set(r.buf[r.buf.length - 1].s); r.hasPose = true; if (r.avatar) r.avatar.root.visible = true; }
      if (isNew) sendTo(pid, { t: 'info', ask: true, ...myInfo() });
      break;
    }
    case 'es': if (room && !isSim() && pid === simPid()) { try { if (game.netsync?.enemySnap?.(pid, m.ts, m.d) !== false) game.enemies?.apply?.(m.d); } catch (err) { console.warn('[net] apply', err); } } break;   // [u5] timestamped → interpolated; stale (reordered) ones skipped
    case 'dmg': if (room && isSim()) { try { game.enemies?.damage?.(m.id, +m.amt || 0, { from: pid, crit: !!m.crit, part: m.part }); } catch (err) { console.warn('[net] dmg', err); } } break;
    case 'kill': onSharedKill(m.d); break;
    case 'eh': emit('net:enemyHit', { damage: +m.dmg || 0, enemyId: m.eid }); break;
    case 'clash': { if (isHidden(pid)) break; const p = m.p ? _seg.c2.set(m.p.x, m.p.y, m.p.z) : null; if (p) { try { game.combat?.sparks?.(p, 16, 0xffd27a, 3); } catch (_) {} game.audio?.play?.('clang', { pos: p }); } game.input?.haptic?.(domHand(), 0.7, 60); emit('net:clash', { from: pid, pos: p }); break; }
    case 'req': onRequest(pid, r, m); break;
    case 'resp': onResponse(pid, r, m); break;
    case 'party': onParty(pid, m); break;
    case 'pleave': if (party && party.members.includes(pid)) { if (party.leader === selfPid) removeMember(pid); } break;
    case 'tr': onTrade(pid, m); break;
    case 'du': onDuel(pid, m); break;
    case 'pvp': onPvpHit(pid, r, m); break;     // [u3]
    case 'zn': break;                            // [u3] informational (zones are computed locally from positions)
    case 'pk': onPvpKill(pid, m); break;        // [u3]
    case 'pcode': onPcode(pid, m); break;       // [u5] party leader moved to a private room
    case 'act': onAct(pid, r, m); break;         // [play] activities: invitations + their own data
    case 'fin': onFinisher(pid, r, m); break;   // [u6] someone's final-hit finisher
  }
  status.peers = remotes.size;
}

/* ======================= requests ======================= */
function newRid() { return selfPid + ':' + Math.random().toString(36).slice(2, 8); }
function request(kind, pid, extra = {}) {
  const r = remotes.get(pid); if (!r) return toast('Player not found', 'error');
  if (isHidden(pid)) return toast('You have hidden this player', 'error');
  for (const q of pendingReq.values()) if (q.to === pid && q.kind === kind) return toast('Request already sent', 'error');
  const rid = newRid(); pendingReq.set(rid, { kind, to: pid, t: now() });
  sendTo(pid, { t: 'req', rid, kind, name: me().name, ...extra });
  toast(kind === 'party' ? `Party invite sent to ${r.name}` : kind === 'trade' ? `Trade request sent to ${r.name}` : `Duel challenge sent to ${r.name}`);
  setTimeout(() => pendingReq.delete(rid), 25000);
}
function onRequest(pid, r, m) {
  const busy = isHidden(pid) || (m.kind === 'trade' && (trade || duel)) || (m.kind === 'duel' && (trade || duel)) || (m.kind === 'party' && party && party.members.length > 1);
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
  trade.done = true; lastTrade = { pid: trade.with.pid, h: tradeHash(), t: now() };   // [final]
  const res = game.economy?.applyTrade?.(trade.mine, trade.theirs) || { ok: false, reason: 'Economy missing' };
  const name = trade.with.name; trade = null;
  emit('net:trade', { closed: true });
  if (res.ok) { toast('Trade with ' + name + ' complete!'); game.audio?.play?.('coin'); } else toast('Trade failed: ' + res.reason, 'error');
}
let lastTrade = null, commitT = 0;
function updateTrade(dt) {   // [final] my commit is out, theirs isn't here yet: ask again (the link may have moved to a new host)
  if (!trade || trade.done || trade.myCommit !== true) { commitT = 0; return; }
  commitT += dt; if (commitT > 1) { commitT = 0; sendTo(trade.with.pid, { t: 'tr', op: 'commit', ok: true, h: tradeHash() }); }
}
function tradeCancel(silent) { if (!trade || trade.myCommit === true) return;   // [final] past the point of no return: they may already have swapped
  sendTo(trade.with.pid, { t: 'tr', op: 'cancel' }); closeTrade(silent ? null : 'Trade cancelled'); }
function closeTrade(msg) { if (!trade) return; trade = null; emit('net:trade', { closed: true }); if (msg) toast(msg, 'error'); }
function onTrade(pid, m) {
  if (m.op === 'cancel') { if (trade?.with.pid === pid) closeTrade(remotes.get(pid)?.name + ' cancelled the trade'); return; }
  if (m.op === 'commit' && lastTrade && lastTrade.pid === pid && lastTrade.h === m.h && now() - lastTrade.t < 60000 && !(trade && trade.with.pid === pid)) { sendTo(pid, { t: 'tr', op: 'commit', ok: true, h: m.h }); return; }   // [final] I already swapped: tell them again
  if (!trade || trade.with.pid !== pid || trade.done) return;
  if (trade.myCommit === true && m.op !== 'commit') return;   // [final]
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
  if (m.op === 'hit' && duel.state === 'fight' && game.netsync?.validateHit && !game.netsync.validateHit(pid, m)) { log('duel hit rejected', pid); return; }   // [u5] lag-compensated check + no double-apply
  if (m.op === 'hit' && duel.state === 'fight') tagCombat('duelHit');   // [u4]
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
  duel.hitCd = 0.45; sendTo(duel.opp, { t: 'du', op: 'hit', dmg, head: isHead }); tagCombat('duelAttack');   // [u4]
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
const rewarded = new Map(); let bossPass = false;   // [final] cleared in joinArea: another host's enemy ids start over, and a kill could give nothing
function rewardKey(id) { return area + ':' + id; }
function markRewarded(id) { const t = now(); rewarded.set(rewardKey(id), t); if (rewarded.size > 200) for (const [k, v] of rewarded) if (t - v > 120000) rewarded.delete(k); }
function onSharedKill(d) {
  if (!d || d.id == null || rewarded.has(rewardKey(d.id))) return;
  markRewarded(d.id);
  const pos = d.pos ? new T.Vector3(d.pos.x, d.pos.y, d.pos.z) : null;
  emit('enemyKilled', { ...d, pos, net: true, shared: true });
  if (d.isBoss && !game.activities?.loadingArena) /* [play] a boss in a game mode opens no floor */ emit('bossDefeated', { floor: d.floor, typeId: d.typeId, net: true });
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
let myZone = null, zoneT = 0, pvpProt = 0, pvpDeath = null;
const _zp = { x: 0, z: 0 };
function zoneOf(pos) { if (gameMode !== 'pvp' || !pos) return 'safe'; try { return game.world?.zoneAt?.(pos) || 'safe'; } catch (_) { return 'safe'; } }
function myHeadPos() { return game.input?.head?.pos || game.player?.headPos || null; }
function retag(r) {
  if (!r.tag) return; const vis = r.tag.visible; dropTag(r.tag);
  r.tag = tagFor(r); game.scene.add(r.tag); r.tagKey = tagKeyOf(r);
  r.tag.visible = vis; if (r.hasPose) placeTag(r, 0);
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
// [u4] the wrist PvP badge is gone (no wrist UI); zone changes are felt (haptic + sound) and seen on the world border.
function updateBadge() {}
function updateZones(dt) {
  if (pvpProt > 0) pvpProt -= dt;
  zoneT -= dt; if (zoneT > 0) { updateBadge(); return; } zoneT = 0.2;
  const z = gameMode === 'pvp' && !game.loading && game.world?.area && !game.activities?.inArena ? zoneOf(myHeadPos()) : null;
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
  const V = game.versus; if (V?.on) { if (V.fighting && room && game.player?.alive !== false) for (const r of remotes.values()) if (r.hasPose && !isHidden(r.pid) && V.canHit(r.pid)) out.push(targetOf(r)); return out; }   // [play] arena matches bring their own rules
  if (gameMode !== 'pvp' || !room || myZone !== 'pvp' || duel || game.player?.alive === false) return out;
  for (const r of remotes.values()) {
    if (!r.hasPose || r.hp <= 0 || isPartyMate(r) || r.inDuel || isHidden(r.pid)) continue;
    if (zoneOf(r.head) !== 'pvp') continue;
    out.push(targetOf(r));
  }
  return out;
}
const _pt = [];
function sendPvpHit(peerId, amount, opts = {}) {
  const r = remotes.get(peerId); if (!r) return false;
  if (game.versus?.on) { const vm = { t: 'act', op: 'd', id: 'versus', d: { op: 'hit', dmg: Math.round(Math.max(0, amount)), head: !!opts.head, rd: game.versus.round } }; game.netsync?.stampHit?.(peerId, vm, opts.pos); sendTo(peerId, vm); return true; }   // [play]
  if (gameMode !== 'pvp' || myZone !== 'pvp') return false;
  if (pvpProt > 0) pvpProt = 0;   // attacking ends your spawn protection
  const hm = { t: 'pvp', dmg: Math.round(Math.max(0, amount)), head: !!opts.head }; game.netsync?.stampHit?.(peerId, hm, opts.pos);   // [u5] vt/at/px/hid for lag compensation
  sendTo(peerId, hm);
  tagCombat('attack');   // [u4]
  return true;
}
function onPvpHit(pid, r, m) {
  if (gameMode !== 'pvp' || r.mode && r.mode !== 'pvp') return;
  const p = game.player; if (!p || p.alive === false || duel || game.loading) return;
  if (pvpProt > 0) return;                                     // spawn protection
  if (isPartyMate(r) || isHidden(pid)) return;                 // no friendly fire, nothing from hidden players
  if (zoneOf(myHeadPos()) !== 'pvp') return;                   // I'm in a safe zone
  const NS = game.netsync; if (NS?.validateHit && !NS.validateHit(pid, m)) { log('pvp hit rejected', pid); return; }   // [u5] rewind both bodies to the swing time
  _zp.x = r.tgt[0]; _zp.z = r.tgt[2];                          // attacker's latest reported head position
  if (NS?.rewound?.ok) { _zp.x = NS.rewound.x; _zp.z = NS.rewound.z; }   // [u5] ...or where they stood when they swung
  if (!r.hasPose || zoneOf(_zp) !== 'pvp') return;            // they're in a safe zone
  const t = now(); if (t - (r.lastPvpHit || 0) < 250) return; r.lastPvpHit = t;
  const dmg = Math.min(PVP_MAX_HIT, Math.max(0, +m.dmg || 0)); if (!(dmg > 0)) return;
  pvpLastHitBy = { pid, name: r.name, t };
  tagCombat('hit');   // [u4]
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
  if (consume) { pvpDeath = null; pvpProt = PVP_PROT; toast('Spawn protection: 5 s', 'uncommon'); }
  return sp;
}

/* ======================= [u4] combat tag (Donut-SMP style) ======================= */
// Any PvP hit (open-world PvP or duel) tags BOTH the attacker and the victim "in combat" for 3 s; every new hit resets it.
// While tagged, the border of a SAFE zone is a wall for you (PvP Mode): you're pushed back out, the controllers buzz and
// the border glows red where you are. No text: a heartbeat haptic while tagged. Each client tags itself (attacker when it
// sends a hit, victim when it accepts one), so no extra network traffic.
const COMBAT_TAG = 3, GLOW_NEAR = 3.5;
let combatT = 0, wasOut = false, beatT = 0, beat2 = -1, buzzT = 0, glow = null, glowA = 0, flash = 0;
const _lastOut = { x: 0, z: 0 }, _cp = { x: 0, z: 0 };
function tagCombat(why) {
  const was = combatT > 0; combatT = COMBAT_TAG;
  if (!was) { beatT = 0; emit('pvp:combat', { inCombat: true, why }); log('combat tag', why); }
}
function clearCombat() { if (combatT > 0) { combatT = 0; emit('pvp:combat', { inCombat: false }); } }
function makeGlow() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128; const x = c.getContext('2d');
  const img = x.createImageData(128, 128);
  for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
    const u = i / 127 * 2 - 1, v = 1 - j / 127;                                 // v = 0 ground .. 1 top
    const side = Math.max(0, 1 - u * u) ** 1.5, up = (0.35 + 0.65 * Math.pow(1 - v, 0.85)) * Math.min(1, (1 - v) / 0.18) * (0.75 + 0.25 * Math.sin(v * 40 + u * 6) ** 2);
    const k = side * up, o = (j * 128 + i) * 4;
    img.data[o] = 255; img.data[o + 1] = 40 + 50 * k; img.data[o + 2] = 30; img.data[o + 3] = Math.round(255 * Math.min(1, k * 1.2));
  }
  x.putImageData(img, 0, 0);
  const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace;
  const m = new T.Mesh(new T.PlaneGeometry(4, 2.2).translate(0, 1.1, 0), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, toneMapped: false, opacity: 0 }));
  m.name = 'combatWallGlow'; m.renderOrder = 4; m.frustumCulled = false; m.visible = false;
  return m;
}
function safeCircles() { if (game.activities?.inArena) return null; const zs = game.world?.zones; return gameMode === 'pvp' && Array.isArray(zs) ? zs : null; }
function updateCombat(dt) {
  if (combatT > 0) {
    combatT -= dt;
    if (combatT <= 0) { combatT = 0; emit('pvp:combat', { inCombat: false }); game.input?.haptic?.('left', 0.15, 25); game.input?.haptic?.('right', 0.15, 25); }
    else {   // heartbeat: lub-dub every 0.8 s
      beatT -= dt; if (beatT <= 0) { beatT = 0.8; beat2 = 0.16; game.input?.haptic?.('left', 0.3, 35); game.input?.haptic?.('right', 0.3, 35); }
      if (beat2 > 0) { beat2 -= dt; if (beat2 <= 0) { beat2 = -1; game.input?.haptic?.('left', 0.18, 30); game.input?.haptic?.('right', 0.18, 30); } }
    }
  }
  if (buzzT > 0) buzzT -= dt;
  const zs = safeCircles(), hp = myHeadPos(), alive = game.player?.alive !== false;
  if (!zs || !hp || game.loading || !alive) { wasOut = false; setGlow(0, dt); return; }
  let inside = null;
  for (const z of zs) { if (z.r > 1e4) continue; const dx = hp.x - z.x, dz = hp.z - z.z; if (dx * dx + dz * dz <= z.r * z.r) { inside = z; break; } }
  if (inside && combatT > 0 && wasOut) {
    // the border is a wall while tagged: push the rig back out, toward the side you came from
    let px = hp.x, pz = hp.z;
    for (let it = 0; it < 4; it++) {
      let moved = false;
      for (const z of zs) {
        if (z.r > 1e4) continue; let dx = px - z.x, dz = pz - z.z; const d2 = dx * dx + dz * dz; if (d2 > z.r * z.r) continue;
        let ax = _lastOut.x - z.x, az = _lastOut.z - z.z; let L = Math.hypot(ax, az);
        if (L < 1e-3) { ax = dx; az = dz; L = Math.hypot(ax, az) || 1; if (L < 1e-3) { ax = 1; az = 0; L = 1; } }
        px = z.x + ax / L * (z.r + 0.06); pz = z.z + az / L * (z.r + 0.06); moved = true;
      }
      if (!moved) break;
    }
    const rig = game.rig; if (rig) { rig.position.x += px - hp.x; rig.position.z += pz - hp.z; rig.updateMatrixWorld?.(true); }
    hp.x = px; hp.z = pz; inside = null;
    if (buzzT <= 0) { buzzT = 0.18; game.input?.haptic?.('left', 0.8, 80); game.input?.haptic?.('right', 0.8, 80); game.audio?.play?.('error', { vol: 0.4 }); }
    flash = 1; emit('pvp:blocked', {});
  }
  wasOut = !inside; if (wasOut) { _lastOut.x = hp.x; _lastOut.z = hp.z; }
  // red glow on the nearest safe-zone border while tagged
  let best = null, bd = 1e9;
  if (combatT > 0 && !inside) for (const z of zs) {
    if (z.r > 1e4) continue; const dx = hp.x - z.x, dz = hp.z - z.z, L = Math.hypot(dx, dz) || 1, d = L - z.r;
    if (d < bd) { bd = d; best = z; _cp.x = dx / L; _cp.z = dz / L; }
  }
  if (best && bd < GLOW_NEAR) {
    if (!glow) glow = makeGlow();
    if (glow.parent !== game.scene) game.scene.add(glow);
    const gx = best.x + _cp.x * best.r, gz = best.z + _cp.z * best.r;
    glow.position.set(gx, game.world?.heightAt?.(gx, gz) ?? 0, gz); glow.rotation.set(0, Math.atan2(_cp.x, _cp.z), 0);
    const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 1000 * 7.5);
    flash = Math.max(0, flash - dt * 2.5);
    setGlow(Math.max(flash, (1 - Math.max(0, bd) / GLOW_NEAR) * pulse), dt);
  } else setGlow(0, dt);
}
function setGlow(a, dt) {
  if (!glow) return; glowA += (a - glowA) * Math.min(1, dt * 12 || 1);
  glow.material.opacity = glowA; glow.visible = glowA > 0.01;
}

/* ======================= [u6] final-hit finisher events ======================= */
// {t:'fin', e: enemyId} or {t:'fin', v: victimPid}, d = seconds the target stays skewered. The attacker's blade/hand already
// travel in the pose stream (encodePose uses the guided holder position), so peers only need to animate the target.
const _fq = { q: null, ax: null, dir: null };
function sendFinisher(o) {
  const d = Math.round(Math.max(0.3, Math.min(2, +o.d || 0.9)) * 100) / 100;
  if (o.v) { const v = remotes.get(o.v); if (v) startHunch(v, d, game.input?.head?.pos); }
  if (!room || room.closed) return;
  const L = o.look, a3 = (v) => [v.x, v.y, v.z].map((x) => Math.round(x * 100) / 100);
  send(o.e != null ? { t: 'fin', e: o.e, d, ...(L ? { k: L.k, n: a3(L.n), c: a3(L.c), s: a3(L.s), a: a3(L.d) } : null) } : { t: 'fin', v: o.v, d });   // [kills] + which finishing move and how the cut lies
}
function onFinisher(pid, r, m) {
  const d = Math.max(0.3, Math.min(2, +m.d || 0.9)), from = r?.head;
  if (m.e != null) { try { const v3 = (a) => (Array.isArray(a) && a.length === 3 && a.every((x) => Number.isFinite(x) && Math.abs(x) < 1e4) ? new T.Vector3(a[0], a[1], a[2]) : null); game.enemies?.finisher?.(+m.e, { dur: d, from, k: typeof m.k === 'string' ? m.k.slice(0, 12) : null, n: v3(m.n), c: v3(m.c), s: v3(m.s), d: v3(m.a), hex: game.looks?.killHex?.(pid) ?? undefined }); } catch (err) { console.warn('[net] fin', err); } return; }
  if (!m.v || isHidden(pid)) return;
  if (m.v === selfPid) { try { game.combat?.finisherVictim?.(d, from); } catch (_) {} return; }
  const v = remotes.get(m.v); if (v) startHunch(v, d, from);
}
function startHunch(v, d, from) { v.finT = v.finD = d; v.finK = v.finK || 0; if (!v.finFrom) v.finFrom = new T.Vector3(); if (from) v.finFrom.copy(from); else v.finFrom.copy(v.head); }
function finHunch(r, S, dt) {   // bend the remote body over the blade: head drops and pitches toward the attacker, then eases back
  if (!_fq.q) { _fq.q = new T.Quaternion(); _fq.ax = new T.Vector3(); _fq.dir = new T.Vector3(); }
  let want = 0;
  if (r.finT > 0) { r.finT -= dt; const el = r.finD - r.finT; want = Math.min(1, el / 0.25); }
  r.finK += (want - r.finK) * Math.min(1, dt * (want > r.finK ? 14 : 5)); if (r.finT <= 0 && r.finK < 0.01) { r.finK = 0; return; }
  const k = r.finK, dir = _fq.dir.subVectors(r.finFrom, S.head.pos); dir.y = 0; if (dir.lengthSq() < 1e-6) return; dir.normalize();
  S.head.pos.y -= 0.17 * k; S.head.pos.addScaledVector(dir, 0.08 * k);
  _fq.ax.set(dir.z, 0, -dir.x);   // horizontal axis ⟂ to the attacker direction: pitch the head down toward them
  S.head.quat.premultiply(_fq.q.setFromAxisAngle(_fq.ax, 0.55 * k));
}

/* ======================= update ======================= */
// [u5] compact binary pose packet (92 bytes, little-endian), sent 30 Hz over the unreliable channel; the host relays it.
//  0 u8 type=1 | 1 u8 sender slot (stamped by host/self) | 2 u16 seq | 4 u32 sender time ms
//  8 f32x3 head pos | 20 i16x4 head quat | 28 i16x3 L pos (mm, rel. head) | 34 i16x4 L quat | 42 i16x3 R pos | 48 i16x4 R quat
// 56 i16x3 blade base (mm rel. head) | 62 i16x3 blade tip | 68 i16x4 held-weapon (holder) quat | 76 u8x4 curls lTrig lGrip rTrig rGrip
// 80 u16 flags (1 L tracked, 2 R tracked, 4 L pointing, 8 R pointing, 16 holding, 32 two-hand grip, 64 left-handed, 128 blade, 256 holder quat, 512 second hand in front of the main hand)
// 82 i16x2 head velocity x,z (cm/s) | 86 u16 hp | 88 u16 maxHp | 90 u16 reserved
const PKT = 92, _pkt = new ArrayBuffer(PKT), _pd = new DataView(_pkt); let poseSeq = 0;
const q16 = (v) => Math.max(-32767, Math.min(32767, Math.round((v || 0) * 32767)));
const mm16 = (v) => Math.max(-32767, Math.min(32767, Math.round((v || 0) * 1000)));
function wq(o, q) { _pd.setInt16(o, q16(q.x), true); _pd.setInt16(o + 2, q16(q.y), true); _pd.setInt16(o + 4, q16(q.z), true); _pd.setInt16(o + 6, q16(q.w), true); }
function wrel(o, v, h) { _pd.setInt16(o, mm16(v.x - h.x), true); _pd.setInt16(o + 2, mm16(v.y - h.y), true); _pd.setInt16(o + 4, mm16(v.z - h.z), true); }
function encodePose() {
  const inp = game.input || {}, h = inp.head, l = inp.left, rr = inp.right, C = game.combat, ui = game.ui, D = _pd;
  if (!h?.pos) return null; const hp = h.pos;
  D.setUint8(0, 1); D.setUint8(1, 0); poseSeq = (poseSeq + 1) & 0xffff; D.setUint16(2, poseSeq, true); D.setUint32(4, Math.round(now()) >>> 0, true);
  D.setFloat32(8, hp.x, true); D.setFloat32(12, hp.y, true); D.setFloat32(16, hp.z, true); wq(20, h.quat);
  const fo = (C?.finisherActive || C?.pushed) && C.holder ? C.holder.position : null;   // [u6] during a finisher the weapon hand follows the guided blade
  wrel(28, (fo && C.mainHand === 'left' ? fo : l?.pos) || hp, hp); wq(34, l?.quat || h.quat); wrel(42, (fo && C.mainHand === 'right' ? fo : rr?.pos) || hp, hp); wq(48, rr?.quat || h.quat);
  let f = 0; if (l?.connected && l.grip) f |= 1; if (rr?.connected && rr.grip) f |= 2;
  const pt = (hd) => !!(ui && ((ui.wantsInput && ui.wantsInput(hd)) || (ui.isOpen && ui.isOpen())));
  try { if (pt('left')) f |= 4; if (pt('right')) f |= 8; } catch (_) {}
  const holding = !!(C?.weapon && C.holder?.visible);
  if (holding) f |= 16; if (C?.twoHanded && C.gripped) { f |= 32; if (C.weapon?.grips && C.weapon.secondGrip.y > 0) f |= 512; } if (me().settings?.dominant === 'left') f |= 64;
  const b = myBlade(); if (b) { wrel(56, b.base, hp); wrel(62, b.tip, hp); f |= 128; } else for (let o = 56; o < 68; o += 2) D.setInt16(o, 0, true);
  if (holding) { wq(68, C.holder.quaternion); f |= 256; } else for (let o = 68; o < 76; o += 2) D.setInt16(o, 0, true);
  const c8 = (v) => Math.max(0, Math.min(255, Math.round((v || 0) * 255)));
  D.setUint8(76, c8(l?.trigger)); D.setUint8(77, c8(l?.squeeze)); D.setUint8(78, c8(rr?.trigger)); D.setUint8(79, c8(rr?.squeeze));
  D.setUint16(80, f, true);
  const hv = h.vel; D.setInt16(82, Math.max(-32767, Math.min(32767, Math.round((hv?.x || 0) * 100))), true); D.setInt16(84, Math.max(-32767, Math.min(32767, Math.round((hv?.z || 0) * 100))), true);
  const p = game.player || {}; D.setUint16(86, Math.max(0, Math.min(65535, Math.round(p.hp ?? 100))), true); D.setUint16(88, Math.max(0, Math.min(65535, Math.round(p.maxHp ?? 100))), true); D.setUint16(90, 0, true);
  return _pkt;
}
const _px = [0, 0, 0, 0, 0, 0, 0, 0, 0], _pm = { ts: 0, seq: 0, x: _px };
function onPose(pid, buf) {   // binary pose from another player (unreliable; may arrive late, duplicated or out of order)
  if (!pid || pid === selfPid || buf.byteLength < PKT || !inRoom(pid)) return;
  const D = new DataView(buf); if (D.getUint8(0) !== 1) return;
  const isNew = !remotes.has(pid); const r = ensureRemote(pid); r.seen = now();
  const seq = D.getUint16(2, true);
  if (r.seqOk && (((seq - r.seq) & 0xffff) === 0 || ((seq - r.seq) & 0xffff) > 0x8000)) { r.dupes = (r.dupes || 0) + 1; return; }   // older / duplicate
  if (r.seqOk) r.lost = (r.lost || 0) + Math.max(0, ((seq - r.seq) & 0xffff) - 1);
  r.seq = seq; r.seqOk = true; r.rx = (r.rx || 0) + 1;
  const t = r.tgt, hx = D.getFloat32(8, true), hy = D.getFloat32(12, true), hz = D.getFloat32(16, true);
  const rq = (o, i) => { t[i] = D.getInt16(o, true) / 32767; t[i + 1] = D.getInt16(o + 2, true) / 32767; t[i + 2] = D.getInt16(o + 4, true) / 32767; t[i + 3] = D.getInt16(o + 6, true) / 32767; };
  const rp = (o, i) => { t[i] = hx + D.getInt16(o, true) / 1000; t[i + 1] = hy + D.getInt16(o + 2, true) / 1000; t[i + 2] = hz + D.getInt16(o + 4, true) / 1000; };
  t[0] = hx; t[1] = hy; t[2] = hz; rq(20, 3); rp(28, 7); rq(34, 10); rp(42, 14); rq(48, 17); rp(56, 21); rp(62, 24);
  const f = D.getUint16(80, true); r.blade.has = !!(f & 128);
  _px[0] = D.getUint8(76) / 255; _px[1] = D.getUint8(77) / 255; _px[2] = D.getUint8(78) / 255; _px[3] = D.getUint8(79) / 255; _px[4] = f & 639;
  if (f & 256) { _px.length = 9; _px[5] = D.getInt16(68, true) / 32767; _px[6] = D.getInt16(70, true) / 32767; _px[7] = D.getInt16(72, true) / 32767; _px[8] = D.getInt16(74, true) / 32767; } else _px.length = 5;
  r.velX = D.getInt16(82, true) / 100; r.velZ = D.getInt16(84, true) / 100;
  r.hp = D.getUint16(86, true); r.maxHp = D.getUint16(88, true) || r.maxHp;
  _pm.ts = D.getUint32(4, true); _pm.seq = seq;
  pushSnap(r, _pm);
  if (!r.hasPose && r.buf.length) { r.cur.set(r.buf[r.buf.length - 1].s); r.hasPose = true; if (r.avatar) r.avatar.root.visible = true; }
  if (isNew) sendTo(pid, { t: 'info', ask: true, ...myInfo() });
}
// ---- [u4] snapshot interpolation: render other players ~100 ms in the past between two received poses (smooth at 15 Hz)
const SNAP_N = 35, SNAP_MAX = 10, INTERP_DELAY = 100, QOFF = [3, 10, 17, 31];
function pushSnap(r, m) {
  const t = now(), ts = typeof m.ts === 'number' && isFinite(m.ts) ? m.ts : t;
  const off = t - ts; r.off = r.off === null ? off : Math.min(off, r.off + 3);   // min one-way offset, relaxes slowly
  const last = r.buf[r.buf.length - 1];
  if (last && ts <= last.ts) { if (ts < last.ts - 2000) { r.buf.length = 0; r.off = off; } else return; }   // stale / their page reloaded
  const sn = r.buf.length >= SNAP_MAX ? r.buf.shift() : { ts: 0, s: new Float32Array(SNAP_N) };
  const s = sn.s; sn.ts = ts;
  for (let i = 0; i < 27; i++) s[i] = r.tgt[i];
  const x = Array.isArray(m.x) ? m.x : null; r.ext = !!x;
  if (x) { for (let i = 0; i < 4; i++) s[27 + i] = Math.min(1, Math.max(0, +x[i] || 0)); r.flags = x[4] | 0; }
  else { s.fill(0, 27, 31); r.flags = 3 | (r.weapon ? 16 : 0); }
  if (x && x.length >= 9) { for (let i = 0; i < 4; i++) s[31 + i] = +x[5 + i] || 0; r.hasHQ = true; } else { r.hasHQ = false; if (last) for (let i = 31; i < 35; i++) s[i] = last.s[i]; }
  if (last) for (const o of QOFF) {   // keep quaternions on the same hemisphere as the previous snapshot (no flips while blending)
    if (s[o] * last.s[o] + s[o + 1] * last.s[o + 1] + s[o + 2] * last.s[o + 2] + s[o + 3] * last.s[o + 3] < 0) for (let k = 0; k < 4; k++) s[o + k] = -s[o + k];
  }
  r.buf.push(sn);
  try { game.netsync?.push?.(r, s, ts); } catch (_) {}   // [u5] jitter buffer / interpolator
}
function sampleSnaps(r, out) {
  try { if (game.netsync?.sample?.(r, out)) return; } catch (_) {}   // [u5]
  const B = r.buf, n = B.length; if (!n) return;
  const rt = now() - (r.off || 0) - INTERP_DELAY;
  let a = B[0], b = B[0];
  if (rt >= B[n - 1].ts) a = b = B[n - 1];
  else if (rt > B[0].ts) for (let i = 0; i < n - 1; i++) if (B[i + 1].ts > rt) { a = B[i]; b = B[i + 1]; break; }
  const k = a === b ? 0 : (rt - a.ts) / (b.ts - a.ts);
  const A = a.s, C = b.s;
  for (let i = 0; i < SNAP_N; i++) out[i] = A[i] + (C[i] - A[i]) * k;
  for (const o of QOFF) { const L = Math.hypot(out[o], out[o + 1], out[o + 2], out[o + 3]) || 1; for (let j = 0; j < 4; j++) out[o + j] /= L; }
}
function updateRemotes(dt) {
  for (const r of remotes.values()) {
    if (!r.hasPose || !r.avatar) continue;
    const c = r.cur; sampleSnaps(r, c);
    for (let j = 0; j < 3; j++) { const o = j * 7; r.v[j].set(c[o], c[o + 1], c[o + 2]); r.q[j].set(c[o + 3], c[o + 4], c[o + 5], c[o + 6]); }
    r.head.copy(r.v[0]);
    if (r.blade.has) { r.blade.base.set(c[21], c[22], c[23]); r.blade.tip.set(c[24], c[25], c[26]); }
    const av = r.avatar, hid = isHidden(r.pid);
    av.root.visible = !hid; if (r.tag) r.tag.visible = !hid;   // [final]
    if (av.isBody) {   // [u4]
      const S = av.rb.state, f = r.flags;
      S.visible = av.root.visible !== false;
      S.head.pos.copy(r.v[0]); S.head.quat.copy(r.q[0]);
      const L = S.hands.left, R = S.hands.right;
      L.pos.copy(r.v[1]); L.quat.copy(r.q[1]); R.pos.copy(r.v[2]); R.quat.copy(r.q[2]);
      L.connected = !!(f & 1); R.connected = !!(f & 2); L.point = !!(f & 4); R.point = !!(f & 8);
      L.trigger = c[27]; L.squeeze = c[28]; R.trigger = c[29]; R.squeeze = c[30];
      S.holding = !!(f & 16); S.gripped = !!(f & 32); S.hasHolderQuat = !!r.hasHQ;
      if (r.hasHQ) S.holderQuat.set(c[31], c[32], c[33], c[34]);
      const dom = f & 64 ? 'left' : 'right'; if (r.ext && dom !== r.dom) { r.dom = dom; av.setWeapon(r.weapon ? game.economy?.def?.(r.weapon) : null); }
      if (r.finT > 0 || r.finK) finHunch(r, S, dt);   // [u6] victim of a finisher: hunches over the blade
      S.front = !!(f & 512);   // [polish] second hand in front of the main hand (spears)
      let ok = true; try { av.rb.update(dt); ok = !!av.rb.mesh; } catch (err) { ok = false; if (!r.bodyErr) console.warn('[net] remote body', err); }
      if (ok) r.bodyErr = 0; else if ((r.bodyErr = (r.bodyErr || 0) + 1) > 30) { r.noBody = true; r.bodyErr = 0; buildAvatarFor(r); }   // [polish] a body that keeps failing is replaced, not left frozen or invisible
    } else { try { av.setPose(r.v[0], r.q[0], r.v[1], r.q[1], r.v[2], r.q[2]); } catch (_) {} }
    if (r.tag) placeTag(r, dt);
  }
}
export function update(dt) {
  try { updateCombat(dt); } catch (err) { console.warn('[net] combat tag', err); }   // [u4] before zones: the wall push happens first
  updateZones(dt);   // [u3]
  try { game.versus?.tick?.(dt); } catch (err) { console.warn('[net] versus', err); }   // [play] looking for opponents
  if (mode === 'off') return;
  updateRemotes(dt); updateDuel(dt); updateTrade(dt);
  if (!room || room.closed) return;
  const others = remotes.size > 0 || (room.count?.() || 0) > 0;
  poseT -= dt; if (poseT <= 0 && others) { poseT = Math.max(0, poseT + 1 / POSE_HZ); let b = null; try { b = encodePose(); } catch (err) { console.warn('[net] pose', err); } if (b) room.sendU(b); }   // [u5] binary 30 Hz, unreliable
  snapT -= dt;
  if (isSim() && snapT <= 0 && remotes.size > 0) { snapT = Math.max(0, snapT + 1 / 15); try { const s = game.enemies?.serialize?.(); if (s) { const em = { t: 'es', d: s, ts: Math.round(now()) }; if (room.sendU) sendFast(em); else send(em); } } /* [u5] 15 Hz on the unreliable channel, sender time → clients interpolate; reordered ones skipped */ catch (err) { console.warn('[net] serialize', err); } }
  infoT -= dt; if (infoT <= 0) { infoT = 5; send(myInfo()); }
  pruneT -= dt; if (pruneT <= 0) { pruneT = 1; const t = now(), ids = new Set(rosterPids()); for (const r of [...remotes.values()]) if (t - r.seen > (ids.has(r.pid) ? 30000 : TIMEOUT)) dropRemote(r.pid); status.peers = remotes.size; emitRoom(); }   // [u5] roster-aware
}

/* ======================= [play] rooms for activities ======================= */
let actKey = null, actLead = null, actSolo = false, actFor = null, lastJoin = '';
function newActKey() { return makeCode() + makeCode().slice(0, 3); }
function othersOfParty() { return party ? [...remotes.values()].filter((r) => party.members.includes(r.pid) && !isHidden(r.pid)) : []; }
/** the leader starts something for the whole party: make the arena room and ask the others */
function actPrepare(a) {
  if (!a || actFor === a) return; actFor = a; const o = a.opts || (a.opts = {});
  if (mode === 'off' || a.def.players !== 'party' || o.guest) return;
  const mates = othersOfParty(); if (!mates.length) { if (!actKey) o.room = null; return; }
  if (!o.room) o.room = newActKey();
  let clean = {}; try { clean = JSON.parse(JSON.stringify(o)); } catch (_) { /* odd option: they get the defaults */ } delete clean.guest;
  for (const r of mates) sendTo(r.pid, { t: 'act', op: 'inv', id: a.def.id, room: o.room, o: clean });
}
function actRoomFor() {   // called when an area has loaded: which room does it need?
  const A = game.activities, a = A?.loadingArena ? A.active : null;
  if (!A?.loadingArena) { actKey = actLead = null; actSolo = false; return; }
  const o = a?.opts || {}; actKey = typeof o.room === 'string' && /^[A-Z0-9]{7,12}$/.test(o.room) ? o.room : null;
  actLead = actKey && a?.def.players === 'party' ? (o.guest ? String(o.host || '') : selfPid) : null; actSolo = !actKey;
}
function onAct(pid, r, m) {
  if (m.op === 'd') { if (game.activities?.active?.def.id === m.id || (m.id === 'versus' && game.versus)) emit('net:act', { from: pid, name: r.name, id: m.id, d: m.d, m }); return; }
  if (m.op !== 'inv' || isHidden(pid) || !party?.members.includes(pid)) return;
  const A = game.activities, def = A?.get?.(String(m.id)); if (!def || typeof m.room !== 'string') return;
  const go = () => A.start(def.id, { ...(m.o && typeof m.o === 'object' ? m.o : {}), guest: true, room: m.room, host: pid });
  if (actKey && actKey === m.room) { if (!A.active || A.active.def.id === def.id) go(); return; }      // the same company once more
  if (A.active || A.busy || game.loading || duel || trade) { sendTo(pid, { t: 'act', op: 'no', id: def.id }); return; }
  if (!game.ui?.choose) { go(); return; }
  game.audio?.play?.('duelBell', { vol: 0.5 });
  game.ui.choose({ title: `${r.name} begins ${def.name}`, text: 'Your party is going in. Come along?', options: [{ id: 'go', name: 'Join in', desc: 'Travel to their arena and fight side by side.', icon: 'party', color: '#5fdc7a' }, { id: 'no', name: 'Stay here', desc: 'You can still ask for the next round.', icon: 'x', color: '#b3a9c0' }],
    onPick: (k) => { if (k === 'go') go(); }, onCancel: () => {} });
}
const act = {
  get room() { return actKey; }, get host() { return actLead; }, get guest() { return !!game.activities?.active?.opts?.guest; }, get shared() { return !!actKey; }, newKey: newActKey,
  players() { return room && actKey ? [...remotes.values()].filter((r) => r.hasPose).map((r) => ({ pid: r.pid, name: r.name, level: r.level, hp: r.hp, maxHp: r.maxHp, head: r.head })) : []; },
  send(d, to) { const m = { t: 'act', op: 'd', id: game.activities?.active?.def.id, d }; if (!m.id) return; if (to) sendTo(to, m); else send(m); },
};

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
  act,   // [play]
  remote: (pid) => remotes.get(pid) || null,   // [play]
  get log() { return netLog; }, get status() { return status; }, get selfPid() { return selfPid; }, get mode() { return mode; }, get room() { return room; },
  get party() { return partyView(); }, get trade() { return trade; }, get duel() { return duelView(); },
  players() {
    const out = []; for (const r of remotes.values()) out.push({ pid: r.pid, name: r.name, level: r.level, partyId: r.partyId, inMyParty: !!party && r.partyId === party.id, inDuel: r.inDuel, hp: r.hp, maxHp: r.maxHp, area: r.area, hidden: isHidden(r.pid) });
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
  // for enemies.js (host): other players to target, and damage them
  remotePlayers() { const out = []; for (const r of remotes.values()) if (r.hasPose) out.push({ peerId: r.pid, id: r.pid, pid: r.pid, name: r.name, head: r.head, pos: r.head, alive: r.hp > 0, hp: r.hp, area: r.area }); return out; },
  isAreaHost() { return isSim() || (!!game.area && area !== game.area); }   /* [final] still in the old area's room while a new area starts: nobody else runs these enemies */, isAuthority() { return isSim(); },
  sendEnemyDamage(id, amount, opts = {}) { if (!isSim()) { try { game.netsync?.predictEnemyDamage?.(id, amount); } catch (_) {} } /* [u5] predicted HP */ if (!isSim()) send({ t: 'dmg', to: simPid(), id, amt: Math.round(amount * 10) / 10, crit: !!opts.crit, part: opts.part }); },
  sendEnemyHit(peerId, dmg, enemyId) { if (peerId === selfPid) emit('net:enemyHit', { damage: dmg, enemyId }); else sendTo(peerId, { t: 'eh', dmg: Math.round(dmg * 10) / 10, eid: enemyId }); },
  damagePlayer(pid, dmg, source) { api.sendEnemyHit(pid, dmg, source); },
  remoteBlades() { const out = _rb; out.length = 0; for (const r of remotes.values()) if (r.blade.has && !isHidden(r.pid)) { r.bladeObj.peerId = r.pid; out.push(r.bladeObj); } return out; },
  remoteTargets() { const out = []; for (const r of remotes.values()) if (r.hasPose && !isHidden(r.pid)) out.push(targetOf(r)); return out; },
  duelTarget() { if (!duel || duel.state !== 'fight') return null; const r = remotes.get(duel.opp); return r?.hasPose ? targetOf(r) : null; },
  sendHit(peerId, amount, opts = {}) { if (!duel || duel.opp !== peerId || duel.state !== 'fight') return; sendTo(peerId, game.netsync?.stampHit ? game.netsync.stampHit(peerId, { t: 'du', op: 'hit', dmg: Math.round(amount), head: !!opts.head }, opts.pos) : { t: 'du', op: 'hit', dmg: Math.round(amount), head: !!opts.head }); tagCombat('duelAttack'); },   // [u4] tag  [u5] stamped for lag compensation
  sendClash(peerId, pt) { sendTo(peerId, { t: 'clash', p: pt ? { x: r3(pt.x), y: r3(pt.y), z: r3(pt.z) } : null }); },
  hidePlayer, isHidden, unhideAll, get hiddenCount() { return hidden.size; },   // [final]
  invite, leaveParty, requestTrade: (pid) => request('trade', pid), requestDuel: (pid) => request('duel', pid), respond,
  tradeOffer, tradeReady, tradeConfirm, tradeCancel, yieldDuel() { if (duel) { sendTo(duel.opp, { t: 'du', op: 'yield' }); endDuel(duel.opp); } },
  // [u3] PvP Mode
  get gameMode() { return gameMode; }, setMode,
  get inCombat() { return combatT > 0; }, get combatTime() { return combatT; }, tagCombat, clearCombat,   // [u4] combat tag
  get zone() { return myZone || 'safe'; }, get spawnProtected() { return pvpProt > 0; },
  pvpTargets, sendPvpHit, pvpRespawnSpot, get pvpDeath() { return !!pvpDeath; }, zoneOf,
  refreshMe() { send(myInfo()); }, rejoin() { if (area) joinArea(area); }, leave: leaveRoom,
  send: (msg) => send(msg), sendTo,
  // [u5] rooms (Gorilla-Tag style) + unreliable fast channel
  get roomInfo() { return roomInfo(); }, get roomCode() { return privCode; }, makeCode, privateRoom, quickJoin, maxPlayers: ROOM_MAX,
  sendFast, get netsim() { return netsim; }, encodePose, onPose,
  remoteHp(pid) { const r = remotes.get(pid); return r && r.hasPose ? r.hp : null; },   // [u6] lethal-hit check for finishers
  sendFinisher,   // [u6]
  stats() { const o = {}; for (const r of remotes.values()) o[r.pid] = { rx: r.rx || 0, lost: r.lost || 0, dupes: r.dupes || 0, u: !!(room?.members?.get?.(r.pid)?.link?.u?.readyState === 'open' || room?.link?.u?.readyState === 'open') }; return { joinMs: status.joinMs, migrateMs: status.migrateMs, room: roomInfo(), remotes: o }; },
};

export function init(g) {
  game = g; T = g.THREE; g.net = api;
  loadSafety();   // [final]
  loadMode(); status.gameMode = gameMode;   // [u3]
  g.on?.('playerDied', onLocalDeath);       // [u3]
  g.on?.('playerDied', () => { clearCombat(); wasOut = false; });   // [u4]
  g.on?.('playerRespawn', () => { wasOut = false; });
  g.on?.('areaChanged', () => { myZone = null; zoneT = 0; wasOut = false; try { g.world?.showZones?.(gameMode === 'pvp'); } catch (_) {} });   // [u3]
  try { g.world?.showZones?.(gameMode === 'pvp'); } catch (_) {}
  _b.base = new T.Vector3(); _b.tip = new T.Vector3();
  Object.assign(_seg, { c2: new T.Vector3(), a: new T.Vector3(), b: new T.Vector3(), c: new T.Vector3(), d: new T.Vector3(), p: new T.Vector3(), q: new T.Vector3(), v: new T.Vector3(), t1: new T.Vector3(), t2: new T.Vector3() });
  const q = new URLSearchParams(location.search).get('net');
  mode = q === 'off' ? 'off' : q === 'bc' ? 'bc' : (typeof window.Peer === 'function' ? 'peer' : 'off');
  if (mode === 'off' && q !== 'off') console.warn('[net] PeerJS (window.Peer) missing — multiplayer disabled');
  netsim = parseNetsim(); if (netsim) console.warn('[net] netsim', JSON.stringify(netsim));   // [u5]
  try { selfPid = sessionStorage.getItem('ss27rpg-pid') || ''; } catch (_) {}
  if (!selfPid) { selfPid = Math.random().toString(36).slice(2, 10); try { sessionStorage.setItem('ss27rpg-pid', selfPid); } catch (_) {} }
  status.enabled = mode !== 'off'; status.mode = mode; status.text = mode === 'off' ? (q === 'off' ? 'Offline (solo)' : 'Multiplayer unavailable') : 'Connecting…';
  if (mode === 'off') return api;
  installHooks();
  g.on?.('areaLeaving', () => { if (g.activities?.loadingArena) actPrepare(g.activities.active); });   // [play] ask the party while we are still in the same room
  g.on?.('activityStart', () => actPrepare(g.activities?.active));
  g.on?.('areaChanged', (e) => {   // [play] an activity arena has a room of its own (or none), never the one of the people playing that floor
    if (!e?.area) return; actRoomFor(); const want = e.area + '|' + (actSolo ? 'solo' : actKey || '');
    if (want === lastJoin && e.area === area) return; lastJoin = want;
    if (actSolo) { leaveRoom(); area = e.area; setStatus({ connected: false, text: 'Your own arena', room: '', roomLabel: '' }); emitRoom(); } else joinArea(e.area);
  });
  g.on?.('equip', () => send(myInfo())); g.on?.('levelUp', () => send(myInfo())); g.on?.('settingsChanged', () => send(myInfo()));
  addEventListener('pagehide', () => { try { room?.close(); mePeer?.destroy(); } catch (_) {} });   // [u5]
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { hiddenAt = now(); return; } healthCheck(); });   // [u5] Quest sleep / resume
  addEventListener('online', () => setTimeout(healthCheck, 300));
  setInterval(healthCheck, 3000);
  if (mode === 'peer') getMePeer().catch(() => {});   // [u5] register with the broker while the world loads
  if (g.world?.area) { lastJoin = g.world.area + '|'; joinArea(g.world.area); }
  return api;
}
export default { init, update };
