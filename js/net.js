// SwordSlash 27 — multiplayer lobbies + other players' knight avatars.
//
//   import { createNet, createAvatars } from './net.js';
//   const net = createNet({ prefix: 'ss27-bigmoneyyt', maxPlayers: 20 });
//   net.start();                                  // never throws, resolves even when offline
//   net.setMyState({ map, name, level, sword, h, hq, l, r, rq });   // every frame
//   const avatars = createAvatars(THREE, scene, SWORDS.map(s => s.blade));
//   avatars.update(net.others, myMap, camera, dt);                  // every frame
//
// Transport: PeerJS cloud broker (star topology, the host owns the lobby's well-known peer id
// and relays everything). URL ?net=bc swaps in a BroadcastChannel + Web Locks emulation of the
// broker so several tabs on one computer can play together (for testing). ?net=off = solo.

const PEERJS_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/+esm';
const PROTO = 1;
const POSE_KEYS = ['h', 'hq', 'l', 'r', 'rq'];

// ---------------------------------------------------------------------------------------
// tiny event emitter (same shape as the bits of eventemitter3 that PeerJS objects expose)
class Emitter {
  constructor() { this._h = new Map(); }
  on(t, f) { if (!this._h.has(t)) this._h.set(t, new Set()); this._h.get(t).add(f); return this; }
  off(t, f) { const s = this._h.get(t); if (s) s.delete(f); return this; }
  removeAllListeners() { this._h.clear(); return this; }
  emit(t, ...a) {
    const s = this._h.get(t); if (!s || !s.size) return false;
    for (const f of [...s]) { try { f(...a); } catch (e) { console.error('[net] handler error', e); } }
    return true;
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => performance.now();
const r2 = v => (typeof v === 'number' && isFinite(v)) ? Math.round(v * 100) / 100 : v;
function roundVal(v) { return Array.isArray(v) ? v.map(r2) : r2(v); }
function same(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function randId(n = 6) {
  const c = 'abcdefghijklmnopqrstuvwxyz0123456789'; let s = '';
  for (let i = 0; i < n; i++) s += c[Math.floor(Math.random() * c.length)];
  return s;
}
function safeCall(f) { try { return f(); } catch (e) { return undefined; } }

// ---------------------------------------------------------------------------------------
// Test transport: a fake "PeerJS" built on BroadcastChannel (messages between tabs) and
// navigator.locks (unique peer ids, released automatically when a tab closes).
// API subset matches PeerJS: new Peer(id) -> on('open'|'error'|'connection'|'close'|'disconnected'),
// peer.connect(id) -> conn.on('open'|'data'|'close'|'error'), conn.send/close, peer.destroy().
function makeBcPeerClass(opts = {}) {
  const CH = 'ss27-net-bc';
  const LOCK = 'ss27peer:';
  const expireMs = opts.expireMs ?? 400;        // like the broker's EXPIRE for unknown ids (real: ~5 s)
  const local = new Map();                        // peers living in THIS tab: id -> Set<FakePeer>
  let bc = null;
  const chan = () => bc || (bc = (() => { const b = new BroadcastChannel(CH); b.onmessage = e => route(e.data); return b; })());
  function post(m) {
    chan().postMessage(m);
    if (local.has(m.to)) setTimeout(() => route(m), 0);   // BroadcastChannel skips its own sender
  }
  function route(m) { const s = local.get(m && m.to); if (s) for (const p of [...s]) p._onMsg(m); }

  class FakeConn extends Emitter {
    constructor(peer, remote, cid, metadata) {
      super(); this.provider = peer; this.peer = remote; this.connectionId = cid;
      this.metadata = metadata; this.open = false; this.serialization = 'json'; this.reliable = true;
    }
    _setOpen() { if (this.open || !this.provider) return; this.open = true; this.emit('open'); }
    send(d) {
      if (!this.open) { this.emit('error', { type: 'not-open-yet', message: 'Connection is not open' }); return; }
      post({ k: 'd', to: this.peer, cid: this.connectionId, d: JSON.stringify(d) });
    }
    close(silent) {
      const p = this.provider; if (!p) return;
      this.provider = null; p._conns.delete(this.connectionId);
      if (!silent) post({ k: 'c', to: this.peer, cid: this.connectionId });
      if (!this.open) return;
      this.open = false; this.emit('close');
    }
  }

  class FakePeer extends Emitter {
    constructor(id) {
      super(); this.id = id; this.open = false; this.destroyed = false; this.disconnected = false;
      this._conns = new Map(); this._release = null;
      if (!navigator.locks || typeof BroadcastChannel === 'undefined') {
        setTimeout(() => this._fail('browser-incompatible', 'no locks/BroadcastChannel'), 0); return;
      }
      navigator.locks.request(LOCK + id, { ifAvailable: true }, lock => {
        if (!lock) { this._fail('unavailable-id', `ID "${id}" is taken`); return; }
        if (this.destroyed) return;
        if (!local.has(id)) local.set(id, new Set());
        local.get(id).add(this); chan();
        this.open = true; this.emit('open', id);
        return new Promise(r => { this._release = r; });
      }).catch(() => this._fail('server-error', 'lock failed'));
    }
    _fail(type, message) {
      if (this.destroyed) return;
      this.emit('error', { type, message });
      this.destroy();
    }
    connect(target, o = {}) {
      if (this.destroyed || !this.open) { this.emit('error', { type: 'disconnected', message: 'not open' }); return undefined; }
      const cid = 'dc_' + randId(10);
      const conn = new FakeConn(this, target, cid, o.metadata);
      this._conns.set(cid, conn);
      navigator.locks.query().then(q => {
        if (this.destroyed || !conn.provider) return;
        const alive = (q.held || []).some(l => l.name === LOCK + target);
        if (!alive) {
          setTimeout(() => { if (!this.destroyed) this.emit('error', { type: 'peer-unavailable', message: `Could not connect to peer ${target}` }); }, expireMs);
          return;
        }
        post({ k: 'o', to: target, from: this.id, cid, md: o.metadata ?? null });
      });
      return conn;
    }
    _onMsg(m) {
      if (this.destroyed) return;
      if (m.k === 'o') {
        if (!this.open) return;                    // not registered with the broker any more
        const conn = new FakeConn(this, m.from, m.cid, m.md);
        this._conns.set(m.cid, conn);
        this.emit('connection', conn);
        setTimeout(() => { if (!conn.provider) return; conn._setOpen(); post({ k: 'a', to: m.from, cid: m.cid }); }, 5);
      } else {
        const conn = this._conns.get(m.cid); if (!conn) return;
        if (m.k === 'a') conn._setOpen();
        else if (m.k === 'd') { if (conn.open) { let d; try { d = JSON.parse(m.d); } catch (e) { return; } conn.emit('data', d); } }
        else if (m.k === 'c') conn.close(true);
      }
    }
    // emulate losing the broker: the id is released, open connections keep working.
    // reconnect() does nothing, like PeerJS when its socket was closed by the server.
    disconnect() {
      if (this.destroyed || this.disconnected) return;
      this.disconnected = true; this.open = false;
      if (this._release) { this._release(); this._release = null; }
      this.emit('disconnected', this.id);
    }
    reconnect() {}
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true; this.disconnected = true; this.open = false;
      for (const c of [...this._conns.values()]) c.close();
      const set = local.get(this.id);
      if (set) { set.delete(this); if (!set.size) local.delete(this.id); }
      if (this._release) { this._release(); this._release = null; }
      this.emit('close');
    }
  }
  return FakePeer;
}

// ---------------------------------------------------------------------------------------
export function createNet(opts = {}) {
  const prefix = opts.prefix || 'ss27-bigmoneyyt';
  const maxPlayers = Math.max(2, opts.maxPlayers || 20);
  const params = safeCall(() => new URLSearchParams(location.search)) || new URLSearchParams();
  const transport = opts.transport || (params.get('net') === 'bc' ? 'bc' : params.get('net') === 'off' ? 'off' : 'peer');
  const T = Object.assign({
    sendHz: 12,           // state sends per second
    fullEveryMs: 2000,    // resend the whole state (map/name/level/sword) this often
    hbMs: 2000,           // heartbeat / ping period
    timeoutMs: 10000,     // nothing heard for this long -> peer is gone
    staleMs: 15000,       // other player with no state for this long -> removed
    connectMs: 12000,     // give up on a connection attempt (WebRTC + TURN can be slow)
    openMs: 12000,        // give up waiting for the broker to say 'open'
    maxPub: 50,           // highest public lobby number we try
    claimTries: 4,        // connect/claim rounds on one lobby before moving on
    retryOfflineMs: 30000,
    reclaimMs: 8000,      // host lost the broker this long -> register the lobby id again
  }, opts.timing || {});

  const ev = new Emitter();
  const others = new Map();                    // id -> { state, t }
  let PeerCtor = null, loading = null;
  let gen = 0;                                  // bumps whenever we change lobby; stale async work bails out
  let clientPeer = null;                        // my own random-id peer (used to dial hosts)
  let hostPeer = null;                          // peer that owns the lobby id while I am host
  let hostConn = null, hostId = null, hostSeen = 0;
  const clients = new Map();                    // host only: playerId -> { conn, seen, map, pend: Map }
  let roster = [];                              // join order, host first (used to pick the next host)
  let lobby = null;                             // { kind:'public'|'room', n, code }
  let pendingDial = null;                       // { lid, fail(reason) }
  let myState = null, lastSent = {}, lastSendT = -1e9, lastFullT = -1e9, lastFlushT = 0;
  let offlineTimer = 0, offlineBackoff = T.retryOfflineMs, startP = null;
  let oldHostPeers = [], hostDownSince = 0, reclaiming = false;

  const net = {
    id: null,
    isHost: true,
    transport,
    others,
    status: { kind: 'connecting', label: 'Connecting…', count: 1, max: maxPlayers, code: null },
    start, joinRoom, goPublic, setMyState, send, sendHost, sendTo, on, off,
    leave: () => { gen++; leaveLobby(false); setOffline('Offline (solo)', false); },
    get roster() { return roster.slice(); },
    get _peers() { return { client: clientPeer, host: hostPeer, old: oldHostPeers.length }; },   // debugging/tests
  };

  // ---------------- events / status ----------------
  function on(type, fn) { ev.on(type, fn); return () => ev.off(type, fn); }
  function off(type, fn) { ev.off(type, fn); }
  function emitAsync(type, ...a) { setTimeout(() => ev.emit(type, ...a), 0); }
  function setHost(v) { if (net.isHost !== v) { net.isHost = v; ev.emit('host', v); } }
  function count() {
    if (net.isHost && lobby && hostPeer) return clients.size + 1;
    if (hostConn && roster.length) return roster.length;
    return others.size + 1;
  }
  function setStatus(kind, label) {
    const s = { kind, label, count: count(), max: maxPlayers, code: lobby && lobby.kind === 'room' ? lobby.code : null };
    if (kind === 'public' && lobby) s.lobby = lobby.n;
    const o = net.status;
    if (o.kind === s.kind && o.label === s.label && o.count === s.count && o.code === s.code) return;
    net.status = s; ev.emit('status', s);
  }
  function lobbyLabel() { return !lobby ? 'Offline (solo)' : lobby.kind === 'room' ? `Room ${lobby.code}` : `Public lobby ${lobby.n}`; }
  function refreshStatus() { if (net.status.kind === 'public' || net.status.kind === 'room') setStatus(net.status.kind, lobbyLabel()); }
  function lobbyId(l) { return l.kind === 'room' ? `${prefix}-room-${l.code}` : `${prefix}-pub-${l.n}`; }

  // ---------------- others ----------------
  function mergeState(id, delta) {
    if (!id || id === net.id || !delta || typeof delta !== 'object') return;
    let o = others.get(id);
    if (!o) {
      if (!('map' in delta)) return;            // wait for a full state before showing anyone
      o = { state: {}, t: 0 }; others.set(id, o);
      o.state = Object.assign({}, delta); o.t = now();
      ev.emit('join', id); refreshStatus(); return;
    }
    o.state = Object.assign({}, o.state, delta); o.t = now();
  }
  function removeOther(id) {
    if (others.delete(id)) { ev.emit('leave', id); refreshStatus(); }
  }

  // ---------------- PeerJS loading + peers ----------------
  async function loadPeer() {
    if (PeerCtor) return PeerCtor;
    if (transport === 'off') return null;
    if (transport === 'bc') return (PeerCtor = makeBcPeerClass(opts.bc));
    if (!loading) loading = Promise.race([
      import(/* @vite-ignore */ PEERJS_URL).then(m => m.Peer || (m.default && (m.default.Peer || m.default))),
      sleep(15000).then(() => null),
    ]).catch(e => { console.warn('[net] PeerJS failed to load', e); return null; });
    const P = await loading;
    if (typeof P === 'function') PeerCtor = P; else loading = null;   // allow a later retry
    return PeerCtor;
  }
  function openPeer(id) {
    return new Promise(res => {
      let p = null, done = false;
      const fin = (ok, type) => { if (done) return; done = true; clearTimeout(to); res(ok ? { peer: p } : { err: type || 'error' }); };
      const to = setTimeout(() => { safeCall(() => p && p.destroy()); fin(false, 'timeout'); }, T.openMs);
      try { p = new PeerCtor(id, Object.assign({ debug: 0 }, opts.peerOptions || {})); }
      catch (e) { fin(false, 'exception'); return; }
      p.on('open', () => fin(true));
      p.on('error', e => { if (!done) { safeCall(() => p.destroy()); fin(false, e && e.type); } });
    });
  }
  // keep a peer registered with the broker (PeerJS drops the socket on network hiccups)
  function keepAlive(p, onLostId) {
    let tries = 0;
    p.on('disconnected', () => {
      if (p.destroyed) return;
      const delay = Math.min(15000, 1000 + tries * 2000); tries++;
      setTimeout(() => { if (!p.destroyed && p.disconnected) safeCall(() => p.reconnect()); }, delay);
    });
    p.on('open', () => { tries = 0; });
    p.on('error', e => { if (e && e.type === 'unavailable-id') onLostId(); });
  }

  async function ensureClientPeer(g) {
    if (clientPeer && clientPeer.open && !clientPeer.destroyed && !clientPeer.disconnected) return true;
    if (clientPeer && !clientPeer.destroyed && clientPeer.disconnected) {
      // a reconnect may already be underway; give it a moment, else start fresh
      for (let i = 0; i < 6 && g === gen; i++) { await sleep(500); if (clientPeer && clientPeer.open && !clientPeer.disconnected) return true; }
    }
    if (g !== gen) return false;
    const P = await loadPeer();
    if (!P || g !== gen) return false;
    if (clientPeer) { safeCall(() => clientPeer.destroy()); clientPeer = null; }
    for (let attempt = 0; attempt < 3; attempt++) {
      const pid = attempt === 0 && net.id ? net.id : randId(6);
      const r = await openPeer(`${prefix}-p-${pid}`);
      if (r.peer) {
        if (g !== gen) { safeCall(() => r.peer.destroy()); return false; }
        net.id = pid; clientPeer = r.peer;
        const p = clientPeer;
        p.on('error', e => {
          const type = e && e.type;
          if (type === 'peer-unavailable' && pendingDial) {
            const msg = String((e && e.message) || '');
            const target = msg.trim().split(/\s+/).pop();
            if (!msg.includes(prefix) || target === pendingDial.lid) pendingDial.fail('none');
          }
        });
        keepAlive(p, () => { if (clientPeer === p) { safeCall(() => p.destroy()); } });
        return true;
      }
      if (r.err !== 'unavailable-id' && r.err !== 'timeout') return false;   // network / server / browser trouble
      if (g !== gen) return false;
    }
    return false;
  }

  // ---------------- joining a lobby ----------------
  function leaveLobby(keepOthers) {
    if (pendingDial) pendingDial.fail('cancel');
    if (hostConn) { const c = hostConn; hostConn = null; c.removeAllListeners(); safeCall(() => c.close()); }
    hostId = null;
    for (const [, c] of clients) { c.conn.removeAllListeners(); safeCall(() => c.conn.close()); }
    clients.clear();
    if (hostPeer) { const p = hostPeer; hostPeer = null; p.removeAllListeners(); safeCall(() => p.destroy()); }
    for (const p of oldHostPeers) { p.removeAllListeners(); safeCall(() => p.destroy()); }
    oldHostPeers = []; hostDownSince = 0;
    roster = [];
    if (!keepOthers) for (const id of [...others.keys()]) removeOther(id);
  }
  function setOffline(label, autoRetry) {
    lobby = null; setHost(true);
    setStatus('offline', label || 'Offline (solo)');
    clearTimeout(offlineTimer);
    if (autoRetry && transport !== 'off') {
      offlineTimer = setTimeout(() => { if (net.status.kind === 'offline') goPublic(); }, offlineBackoff);
      offlineBackoff = Math.min(offlineBackoff * 2, 5 * 60000);
    }
  }

  // kind: 'public'|'room'. o.n: public lobby number, o.code: room code,
  // o.keepOthers: keep avatars during host migration, o.claimFirst: try to become host first, o.delay
  async function enter(kind, o = {}) {
    const g = ++gen;
    clearTimeout(offlineTimer);
    leaveLobby(!!o.keepOthers);
    lobby = { kind, n: o.n || 1, code: o.code || null };
    setStatus('connecting', 'Connecting…');
    if (o.delay) { await sleep(o.delay); if (g !== gen) return false; }
    if (!(await ensureClientPeer(g))) { if (g === gen) setOffline('Offline (solo)', true); return false; }
    let tries = 0, claimFirst = !!o.claimFirst;
    while (g === gen) {
      const lid = lobbyId(lobby);
      let r = claimFirst ? 'none' : await dial(lid, g);
      claimFirst = false;
      if (g !== gen) return false;
      if (r === 'ok') { offlineBackoff = T.retryOfflineMs; return true; }
      if (r === 'full') {
        if (kind === 'public' && lobby.n < T.maxPub) { lobby.n++; tries = 0; setStatus('connecting', 'Connecting…'); continue; }
        lobby = null; return 'full';
      }
      if (r === 'dead') {
        if (!(await ensureClientPeer(g))) { if (g === gen) setOffline('Offline (solo)', true); return false; }
        continue;
      }
      // 'none' (nobody hosts it) or 'timeout' (host not answering): try to become the host
      const c = await claim(lid, g);
      if (g !== gen) return false;
      if (c === 'ok') { offlineBackoff = T.retryOfflineMs; return true; }
      if (c === 'fail') { setOffline('Offline (solo)', true); return false; }
      tries++;                                   // 'taken': someone else is (or just became) host
      if (tries >= T.claimTries) {
        if (kind === 'public' && lobby.n < T.maxPub) { lobby.n++; tries = 0; continue; }
        setOffline('Offline (solo)', true); return false;
      }
      await sleep(200 + Math.random() * 600 * tries);
    }
    return false;
  }

  // connect to the lobby host. -> 'ok' | 'full' | 'none' | 'timeout' | 'dead' | 'cancel'
  function dial(lid, g) {
    return new Promise(res => {
      let done = false, conn = null;
      const fin = r => {
        if (done) return; done = true; clearTimeout(to);
        if (pendingDial && pendingDial.fail === fin) pendingDial = null;
        if (r !== 'ok' && conn) { conn.removeAllListeners(); safeCall(() => conn.close()); }
        res(r);
      };
      const to = setTimeout(() => fin('timeout'), T.connectMs);
      if (!clientPeer || clientPeer.destroyed || clientPeer.disconnected) { fin('dead'); return; }
      pendingDial = { lid, fail: fin };
      try { conn = clientPeer.connect(lid, { reliable: true, serialization: 'json', metadata: { v: PROTO } }); }
      catch (e) { conn = null; }
      if (!conn) { fin('dead'); return; }
      conn.on('open', () => {
        if (done) return;
        safeCall(() => conn.send({ t: 'hi', id: net.id, v: PROTO, s: fullState() }));
      });
      conn.on('data', m => {
        if (done || !m) return;
        if (m.t === 'wel') { fin('ok'); if (g === gen) becomeClient(conn, m, g); else safeCall(() => conn.close()); }
        else if (m.t === 'full') fin('full');
      });
      conn.on('close', () => fin('none'));
      conn.on('error', () => {});
    });
  }

  // try to own the lobby id -> 'ok' | 'taken' | 'fail'
  async function claim(lid, g) {
    const r = await openPeer(lid);
    if (g !== gen) { if (r.peer) safeCall(() => r.peer.destroy()); return 'cancel'; }
    if (r.peer) { becomeHost(r.peer, g); return 'ok'; }
    if (r.err === 'unavailable-id' || r.err === 'timeout') return 'taken';
    return 'fail';
  }

  // ---------------- client side ----------------
  function becomeClient(conn, wel, g) {
    hostConn = conn; hostId = wel.h; hostSeen = now();
    roster = Array.isArray(wel.r) ? wel.r : [];
    conn.removeAllListeners();
    conn.on('data', m => onHostData(m, g));
    conn.on('close', () => { if (hostConn === conn) onHostLost(g); });
    conn.on('error', () => {});
    setHost(false);
    // drop leftovers from a previous lobby / previous host that are not in this lobby
    for (const id of [...others.keys()]) if (!roster.includes(id)) removeOther(id);
    setStatus(lobby.kind, lobbyLabel());
    lastFullT = -1e9;                            // next send carries everything
  }
  function onHostData(m, g) {
    if (g !== gen || !m) return;
    hostSeen = now();
    switch (m.t) {
      case 'S': if (Array.isArray(m.a)) for (const [id, d] of m.a) mergeState(id, d); break;
      case 'm': if (typeof m.y === 'string') ev.emit(m.y, m.d, m.f); break;
      case 'l': removeOther(m.i); if (roster.includes(m.i)) roster = roster.filter(x => x !== m.i); refreshStatus(); break;
      case 'p': if (Array.isArray(m.r)) { roster = m.r; refreshStatus(); } break;
      case 're': onHostLost(g, true); break;        // host lost its lobby id: everybody rejoin
    }
  }
  function onHostLost(g, rejoinOnly) {
    if (g !== gen || !lobby) return;
    const oldHost = hostId;
    const cands = roster.filter(id => id !== oldHost);
    let rank = cands.indexOf(net.id); if (rank < 0) rank = 8;
    if (hostConn) { const c = hostConn; hostConn = null; c.removeAllListeners(); safeCall(() => c.close()); }
    if (oldHost) removeOther(oldHost);
    const l = lobby;
    const delay = rejoinOnly ? 300 + Math.random() * 1500
      : rank === 0 ? 0 : 1200 + Math.min(rank, 10) * 250 + Math.random() * 700;
    enter(l.kind, { n: l.n, code: l.code, keepOthers: true, claimFirst: !rejoinOnly && rank === 0, delay });
  }

  // ---------------- host side ----------------
  function becomeHost(p, g) {
    hostId = net.id; roster = [net.id];
    attachHostPeer(p, g);
    setHost(true);
    setStatus(lobby.kind, lobbyLabel());
    lastFullT = -1e9;
  }
  function attachHostPeer(p, g) {
    hostPeer = p; hostDownSince = 0;
    p.on('connection', c => onClientConn(c, g));
    keepAlive(p, () => { if (hostPeer === p) lostLobbyId(g); });
  }
  // someone else owns our lobby id now (we were cut off from the broker): everybody rejoin
  function lostLobbyId(g) {
    if (g !== gen || !lobby) return;
    for (const [, c] of clients) safeCall(() => c.conn.send({ t: 're' }));
    const l = lobby;
    setTimeout(() => { if (g === gen) enter(l.kind, { n: l.n, code: l.code, keepOthers: true, delay: 500 }); }, 300);
  }
  // PeerJS's reconnect() can silently do nothing after the server closed the socket, so if the
  // host stays unregistered we register the lobby id again with a fresh Peer. The old Peer is
  // kept (not destroyed) because the players' open connections still live on it.
  async function reclaimHostId(g) {
    reclaiming = true;
    const old = hostPeer;
    const r = await openPeer(lobbyId(lobby));
    reclaiming = false;
    if (g !== gen || hostPeer !== old) { if (r.peer) safeCall(() => r.peer.destroy()); return; }
    if (r.peer) {
      old.removeAllListeners();                   // its connections keep their own listeners
      oldHostPeers.push(old);
      attachHostPeer(r.peer, g);
    } else if (r.err === 'unavailable-id') lostLobbyId(g);
    else hostDownSince = now();                   // still offline: try again later
  }
  function onClientConn(conn, g) {
    let pid = null;
    const kill = setTimeout(() => { if (!pid) safeCall(() => conn.close()); }, T.connectMs);
    conn.on('error', () => {});
    conn.on('data', m => {
      if (g !== gen || !m) return;
      if (!pid) {
        if (m.t !== 'hi' || typeof m.id !== 'string' || m.id.length > 16 || m.id === net.id) return;
        clearTimeout(kill);
        const old = clients.get(m.id);
        if (!old && clients.size + 1 >= maxPlayers) {
          safeCall(() => conn.send({ t: 'full' }));
          setTimeout(() => safeCall(() => conn.close()), 800);
          return;
        }
        pid = m.id;
        if (old) { old.conn.removeAllListeners(); safeCall(() => old.conn.close()); }
        else roster.push(pid);
        const s = (m.s && typeof m.s === 'object') ? m.s : {};
        clients.set(pid, { conn, seen: now(), map: s.map, pend: new Map() });
        safeCall(() => conn.send({ t: 'wel', h: net.id, r: roster, mx: maxPlayers }));
        // everything we know, in small batches
        const all = [];
        if (myState) all.push([net.id, fullState()]);
        for (const [id, o] of others) if (id !== pid && clients.has(id)) all.push([id, o.state]);
        for (let i = 0; i < all.length; i += 8) safeCall(() => conn.send({ t: 'S', a: all.slice(i, i + 8) }));
        if ('map' in s) { mergeState(pid, s); queueRelay(pid, s); }
        sendRoster(); refreshStatus();
        return;
      }
      const c = clients.get(pid); if (!c || c.conn !== conn) return;
      c.seen = now();
      switch (m.t) {
        case 's':
          if (m.d && typeof m.d === 'object') {
            if ('map' in m.d) c.map = m.d.map;
            mergeState(pid, m.d); queueRelay(pid, m.d);
            if (now() - lastFlushT > 1000 / T.sendHz) flush();
          }
          break;
        case 'm':
          if (typeof m.y !== 'string') break;
          ev.emit(m.y, m.d, pid);
          for (const [id, o] of clients) if (id !== pid) safeCall(() => o.conn.send({ t: 'm', y: m.y, d: m.d, f: pid }));
          break;
        case 'mh': if (typeof m.y === 'string') ev.emit(m.y, m.d, pid); break;
        case 'mt':
          if (typeof m.y !== 'string') break;
          if (m.to === net.id) ev.emit(m.y, m.d, pid);
          else { const o = clients.get(m.to); if (o) safeCall(() => o.conn.send({ t: 'm', y: m.y, d: m.d, f: pid })); }
          break;
      }
    });
    conn.on('close', () => { clearTimeout(kill); if (pid && clients.get(pid) && clients.get(pid).conn === conn) dropClient(pid); });
  }
  function dropClient(pid) {
    const c = clients.get(pid); if (!c) return;
    clients.delete(pid); c.conn.removeAllListeners(); safeCall(() => c.conn.close());
    roster = roster.filter(x => x !== pid);
    removeOther(pid);
    for (const [, o] of clients) { o.pend.delete(pid); safeCall(() => o.conn.send({ t: 'l', i: pid })); }
    sendRoster(); refreshStatus();
  }
  function sendRoster() {
    for (const [, c] of clients) safeCall(() => c.conn.send({ t: 'p', r: roster }));
  }
  // queue a state delta from `from` for every other client (only same-map players get every pose;
  // others get the periodic full states, which always contain `map`)
  function queueRelay(from, d) {
    const fromMap = from === net.id ? (myState && myState.map) : (clients.get(from) || {}).map;
    const hasMap = 'map' in d;
    for (const [id, c] of clients) {
      if (id === from) continue;
      if (!hasMap && c.map !== fromMap) continue;
      const p = c.pend.get(from);
      if (p) Object.assign(p, d); else c.pend.set(from, Object.assign({}, d));
    }
  }
  function flush() {
    lastFlushT = now();
    for (const [, c] of clients) {
      if (!c.pend.size) continue;
      const a = [...c.pend.entries()]; c.pend.clear();
      for (let i = 0; i < a.length; i += 10) safeCall(() => c.conn.send({ t: 'S', a: a.slice(i, i + 10) }));
    }
  }

  // ---------------- my state ----------------
  function fullState() {
    const s = {};
    if (myState) for (const k in myState) s[k] = roundVal(myState[k]);
    return s;
  }
  function setMyState(obj) {
    if (!obj || typeof obj !== 'object') return;
    myState = obj;
    const t = now();
    if (t - lastSendT >= 1000 / T.sendHz - 2) sendState(t);
    else if (net.isHost && clients.size && t - lastFlushT >= 1000 / T.sendHz) flush();
  }
  function sendState(t) {
    if (!myState) return;
    lastSendT = t;
    const full = t - lastFullT >= T.fullEveryMs;
    const d = {}; let any = false;
    for (const k in myState) {
      const v = roundVal(myState[k]);
      if (full || !same(v, lastSent[k])) { d[k] = v; lastSent[k] = v; any = true; }
    }
    if (full) { lastFullT = t; if (!('map' in d)) d.map = myState.map; }
    if (!any) return;
    if (net.isHost) { if (clients.size) { queueRelay(net.id, d); flush(); } }
    else if (hostConn && hostConn.open) safeCall(() => hostConn.send({ t: 's', d }));
  }

  // ---------------- custom messages ----------------
  function send(type, data) {
    if (typeof type !== 'string') return;
    if (net.isHost) { for (const [, c] of clients) safeCall(() => c.conn.send({ t: 'm', y: type, d: data, f: net.id })); }
    else if (hostConn && hostConn.open) safeCall(() => hostConn.send({ t: 'm', y: type, d: data }));
  }
  function sendHost(type, data) {
    if (typeof type !== 'string') return;
    if (net.isHost) emitAsync(type, data, net.id);
    else if (hostConn && hostConn.open) safeCall(() => hostConn.send({ t: 'mh', y: type, d: data }));
  }
  function sendTo(id, type, data) {           // extra: one specific player (host relays)
    if (typeof type !== 'string') return;
    if (id === net.id) { emitAsync(type, data, net.id); return; }
    if (net.isHost) { const c = clients.get(id); if (c) safeCall(() => c.conn.send({ t: 'm', y: type, d: data, f: net.id })); }
    else if (hostConn && hostConn.open) {
      if (id === hostId) safeCall(() => hostConn.send({ t: 'mh', y: type, d: data }));
      else safeCall(() => hostConn.send({ t: 'mt', to: id, y: type, d: data }));
    }
  }

  // ---------------- lobby API ----------------
  function start() {
    if (!startP) startP = goPublic();
    return startP;
  }
  async function goPublic() {
    try { await enter('public', { n: 1 }); } catch (e) { console.warn('[net]', e); setOffline('Offline (solo)', true); }
  }
  async function joinRoom(code) {
    code = String(code ?? '').trim();
    if (!/^\d{4}$/.test(code)) return false;
    let r = false;
    try { r = await enter('room', { code }); } catch (e) { r = false; }
    if (r === true) return true;
    if (r === 'full') { setStatus('connecting', 'Room is full'); }
    // could not get into the room: back to the public lobbies (unless something else took over)
    if (r === 'full' || net.status.kind === 'offline') goPublic();
    return false;
  }

  // ---------------- heartbeat ----------------
  setInterval(() => {
    try {
      const t = now();
      if (myState && t - lastSendT > T.hbMs * 0.9) { lastFullT = -1e9; sendState(t); }   // keep-alive = full state
      if (net.isHost && hostPeer) {
        if (hostPeer.open && !hostPeer.disconnected) hostDownSince = 0;
        else if (!hostDownSince) hostDownSince = t;
        else if (t - hostDownSince > T.reclaimMs && !reclaiming && lobby) reclaimHostId(gen);
        for (const [id, c] of clients) if (t - c.seen > T.timeoutMs) dropClient(id);
        sendRoster();
        if (clients.size && t - lastFlushT > 1000 / T.sendHz) flush();
      } else if (hostConn && t - hostSeen > T.timeoutMs) {
        onHostLost(gen);
      }
      for (const [id, o] of others) if (t - o.t > T.staleMs) removeOther(id);
      refreshStatus();
    } catch (e) { console.warn('[net] heartbeat', e); }
  }, T.hbMs);
  // backup relay pump for when the page's frame loop is paused (tab hidden, headset off)
  setInterval(() => { if (net.isHost && clients.size && now() - lastFlushT > 1000 / T.sendHz) safeCall(flush); }, Math.round(1000 / T.sendHz));

  // leave cleanly so others notice right away and the lobby id is freed quickly
  safeCall(() => addEventListener('pagehide', () => {
    for (const [, c] of clients) safeCall(() => c.conn.close());
    safeCall(() => hostConn && hostConn.close());
    safeCall(() => hostPeer && hostPeer.destroy());
    for (const p of oldHostPeers) safeCall(() => p.destroy());
    safeCall(() => clientPeer && clientPeer.destroy());
  }));
  safeCall(() => addEventListener('online', () => { if (net.status.kind === 'offline' && lobby === null && startP) { offlineBackoff = T.retryOfflineMs; goPublic(); } }));

  if (transport === 'off') { setOffline('Offline (solo)', false); startP = Promise.resolve(); }
  return net;
}

// =======================================================================================
// Avatars of the other players
// =======================================================================================
const SWORD_LEN = [0.8, 0.85, 0.9, 0.95, 1.0, 1.1];
const TABARD = ['#d63a3a', '#2f7de1', '#2fb55a', '#e1a12f', '#8e4fd6', '#1fb8b0', '#e0569a', '#6b7a8f'];

export function createAvatars(THREE, scene, swordColors = []) {
  const avs = new Map();
  const steel = new THREE.MeshStandardMaterial({ color: '#c9cfd6', metalness: 0.35, roughness: 0.38 });
  const dark = new THREE.MeshStandardMaterial({ color: '#15171c', roughness: 0.8 });
  const grip = new THREE.MeshStandardMaterial({ color: '#3a2414', roughness: 0.9 });
  const gold = new THREE.MeshStandardMaterial({ color: '#c9a23a', metalness: 0.7, roughness: 0.35 });
  const legMat = new THREE.MeshStandardMaterial({ color: '#4a4f5a', metalness: 0.4, roughness: 0.6 });
  const tabardMats = TABARD.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }));
  const crestMats = TABARD.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, flatShading: true }));
  const bladeMats = SWORD_LEN.map((_, i) => {
    const c = swordColors[i] || '#c0c6ce', glow = i >= 4;
    return new THREE.MeshStandardMaterial({ color: c, metalness: i === 0 ? 0 : 0.3, roughness: 0.35, flatShading: true,
      emissive: glow ? c : '#000000', emissiveIntensity: i === 5 ? 1.2 : glow ? 0.4 : 0 });
  });
  // geometries (shared by all avatars)
  const G = {
    helmet: new THREE.CylinderGeometry(0.13, 0.12, 0.27, 14, 1),
    dome: null,
    visor: new THREE.BoxGeometry(0.2, 0.035, 0.03),
    crest: new THREE.BoxGeometry(0.03, 0.1, 0.22),
    torso: new THREE.CylinderGeometry(0.2, 0.15, 0.62, 12, 1),
    legs: new THREE.CylinderGeometry(0.13, 0.11, 1, 10, 1),
    hand: new THREE.BoxGeometry(0.085, 0.06, 0.12),
    grip: new THREE.CylinderGeometry(0.022, 0.026, 0.2, 8),
    guard: new THREE.BoxGeometry(0.24, 0.04, 0.06),
    blade: SWORD_LEN.map(len => { const g = new THREE.BoxGeometry(0.06, len, 0.016); g.translate(0, 0.14 + len / 2, 0); return g; }),
    tip: SWORD_LEN.map(len => { const g = new THREE.ConeGeometry(0.0425, 0.1, 4); g.rotateY(Math.PI / 4); g.scale(1, 1, 0.27); g.translate(0, 0.14 + len + 0.05, 0); return g; }),
  };
  G.legs.translate(0, 0.5, 0);                         // origin at the feet, scaled to leg height
  // rounded top on the helmet: merge a half sphere into the cylinder by hand (keeps 1 mesh)
  G.helmet = mergeSimple(THREE, [G.helmet, (() => { const s = new THREE.SphereGeometry(0.13, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2); s.translate(0, 0.135, 0); return s; })()]);

  const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), camPos = new THREE.Vector3();
  const swordTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -1.22);
  const yAxis = new THREE.Vector3(0, 1, 0);

  function hashIdx(id, n) { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h) % n; }
  function mesh(geo, mat, parent, shadow) { const m = new THREE.Mesh(geo, mat); m.castShadow = !!shadow; parent.add(m); return m; }

  function build(id) {
    const ci = hashIdx(id, TABARD.length);
    const root = new THREE.Group(); root.name = 'avatar-' + id;
    const head = new THREE.Group(); root.add(head);
    const helm = mesh(G.helmet, steel, head, true); helm.position.y = 0.0;
    const visor = mesh(G.visor, dark, head); visor.position.set(0, 0.01, -0.125);
    const crest = mesh(G.crest, crestMats[ci], head); crest.position.set(0, 0.29, 0.01);
    const body = new THREE.Group(); root.add(body);
    const torso = mesh(G.torso, tabardMats[ci], body, true); torso.position.y = -0.53;
    const legs = mesh(G.legs, legMat, root, true);
    const lh = mesh(G.hand, steel, root);
    const right = new THREE.Group(); root.add(right);
    mesh(G.hand, steel, right);
    const sword = new THREE.Group(); sword.quaternion.copy(swordTilt); right.add(sword);
    mesh(G.grip, grip, sword);
    const guard = mesh(G.guard, gold, sword); guard.position.y = 0.12;
    const blade = mesh(G.blade[0], bladeMats[0], sword);
    const tip = mesh(G.tip[0], bladeMats[0], sword);
    // name tag
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 96;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
    tag.scale.set(0.96, 0.18, 1); root.add(tag);
    scene.add(root);
    return {
      root, head, body, legs, lh, right, sword, blade, tip, tag, cv, tex,
      tagText: '', tier: -1, init: false,
      h: new THREE.Vector3(), hq: new THREE.Quaternion(), l: new THREE.Vector3(), r: new THREE.Vector3(), rq: new THREE.Quaternion(),
      yaw: 0,
    };
  }
  function drawTag(a, text) {
    a.tagText = text;
    const g = a.cv.getContext('2d'), W = a.cv.width, H = a.cv.height;
    g.clearRect(0, 0, W, H);
    g.font = 'bold 48px system-ui, sans-serif';
    const w = Math.min(W - 8, g.measureText(text).width + 44);
    g.fillStyle = 'rgba(20,24,34,0.72)';
    const x = (W - w) / 2, y = 10, h = H - 20, r = 26;
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); g.fill();
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, W / 2, H / 2 + 2, W - 40);
    a.tex.needsUpdate = true;
  }
  function dispose(a) {
    scene.remove(a.root);
    a.tex.dispose(); a.tag.material.dispose();
  }
  const setV = (v, arr) => { if (Array.isArray(arr) && arr.length >= 3) v.set(+arr[0] || 0, +arr[1] || 0, +arr[2] || 0); return v; };
  const setQ = (q, arr) => { if (Array.isArray(arr) && arr.length >= 4) { q.set(+arr[0] || 0, +arr[1] || 0, +arr[2] || 0, +arr[3]); if (!isFinite(q.w)) q.set(0, 0, 0, 1); q.normalize(); } return q; };

  function update(others, myMap, camera, dt = 1 / 60) {
    if (camera) camera.getWorldPosition(camPos);
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 14);
    for (const [id, a] of avs) if (!others || !others.has(id)) { dispose(a); avs.delete(id); }
    if (!others) return;
    for (const [id, o] of others) {
      const s = o && o.state;
      const show = s && s.map === myMap && Array.isArray(s.h);
      let a = avs.get(id);
      if (!show) { if (a) a.root.visible = false; continue; }
      if (!a) { a = build(id); avs.set(id, a); }
      a.root.visible = true;
      // targets
      const th = setV(tmpV, s.h);
      const snap = !a.init || a.h.distanceTo(th) > 3;
      if (snap) {
        a.h.copy(th); setQ(a.hq, s.hq); setV(a.l, s.l || s.h); setV(a.r, s.r || s.h); setQ(a.rq, s.rq); a.init = true;
      } else {
        a.h.lerp(th, k);
        a.l.lerp(setV(tmpV, s.l || s.h), k);
        a.r.lerp(setV(tmpV, s.r || s.h), k);
        a.hq.slerp(setQ(tmpQ.set(0, 0, 0, 1), s.hq), k);
        a.rq.slerp(setQ(tmpQ.set(0, 0, 0, 1), s.rq), k);
      }
      // head
      a.head.position.copy(a.h); a.head.quaternion.copy(a.hq);
      // body follows head yaw only
      tmpV.set(0, 0, -1).applyQuaternion(a.hq);
      const yaw = Math.atan2(-tmpV.x, -tmpV.z);
      a.body.position.copy(a.h); a.body.quaternion.setFromAxisAngle(yAxis, yaw);
      const legTop = Math.max(0.15, a.h.y - 0.84);
      a.legs.position.set(a.h.x, 0, a.h.z); a.legs.scale.set(1, legTop, 1); a.legs.rotation.y = yaw;
      a.legs.visible = a.h.y > 0.9;
      // hands + sword
      a.lh.position.copy(a.l); a.lh.quaternion.setFromAxisAngle(yAxis, yaw);
      a.right.position.copy(a.r); a.right.quaternion.copy(a.rq);
      const tier = Math.max(0, Math.min(5, Math.round(+s.sword || 0)));
      if (tier !== a.tier) {
        a.tier = tier;
        a.blade.geometry = G.blade[tier]; a.tip.geometry = G.tip[tier];
        a.blade.material = a.tip.material = bladeMats[tier];
      }
      // name tag
      const safeName = /^Knight \d{4}$/.test(String(s.name)) ? String(s.name) : 'Knight'; // only game-made names are ever shown
      const text = `${safeName} · Lv ${Math.max(1, Math.min(99, Math.round(+s.level || 1)))}`;
      if (text !== a.tagText) drawTag(a, text);
      a.tag.position.set(a.h.x, a.h.y + 0.42, a.h.z);
      a.tag.visible = !camera || camPos.distanceTo(a.h) < 40;
    }
  }
  function clear() { for (const [, a] of avs) dispose(a); avs.clear(); }
  return { update, clear, get count() { return avs.size; }, avatars: avs };
}

// merge non-indexed/indexed BufferGeometries that share position/normal/uv (no addons import needed)
function mergeSimple(THREE, geos) {
  const parts = geos.map(g => g.index ? g.toNonIndexed() : g);
  const names = ['position', 'normal', 'uv'];
  const out = new THREE.BufferGeometry();
  for (const n of names) {
    const size = parts[0].attributes[n].itemSize;
    let len = 0; for (const p of parts) len += p.attributes[n].array.length;
    const arr = new Float32Array(len); let o = 0;
    for (const p of parts) { arr.set(p.attributes[n].array, o); o += p.attributes[n].array.length; }
    out.setAttribute(n, new THREE.BufferAttribute(arr, size));
  }
  return out;
}
