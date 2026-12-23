# Update 5 brief — multiplayer that runs like Gorilla Tag

Read docs/RPG_CONTRACT.md (rules, `game`, harness /home/claude/work/final/game2.py, no commits, test/ only), docs/UPDATE4_BRIEF.md (current state: menu-button inventory, Y interact, NO floating text, remote players use body.js createRemote, PvP combat timer) and the current test/js/net.js fully before starting.
Check every touched file with `cp f.js /tmp/x.mjs && node --check /tmp/x.mjs`. Edit only your files; tiny marked `// [u5]` hooks elsewhere; re-read before each edit; small exact Edit replacements (others edit in parallel). No floating text in the view (UI only inside the world-locked backpack panel).
User: "Make the multiplayer stuff be able to run just like Gorilla Tag."
Gorilla-Tag-like means: you put the headset on and you're instantly in a public room with other people (up to 10 per room, auto-fill); you can join/create a PRIVATE room with a short code to play with friends; other players move perfectly smoothly with no stutter/rubber-banding and almost no delay; hits/clashes feel instant; leaving/joining never breaks the room; it keeps working on bad Wi-Fi / phone hotspots; 10 players in one place still runs at 72 fps on Quest.
Constraints: static hosting only (GitHub Pages) — no own server; PeerJS (CDN, free public broker, WebRTC). Keep Normal vs PvP Mode separation, areas, parties, trade, duels, combat timer, shared enemies working.

## Helper 1 — Transport & rooms (net.js core)
- Rooms: max 10 players, per mode + area; quick-join fills the fullest non-full public room first (like GT); fast discovery (don't serially wait seconds per shard: probe in parallel / use short timeouts; join in < ~2 s when the broker answers).
- Private rooms: 4–6 character code (letters/digits, no confusing chars); create/join/leave API `net.privateRoom(code|null)`, `net.roomCode`, `net.makeCode()`; private code applies across areas (party follows into same private room per area).
- Connections: WebRTC data channels — a reliable-ordered channel for events (hits, trades, party, enemy damage) and an UNRELIABLE-unordered channel (`{ordered:false, maxRetransmits:0}`) for poses/snapshots. PeerJS: check its API for `reliable` option / dataChannel config; if PeerJS can't open two channels, open two connections per peer (labels 'r' and 'u').
- ICE: STUN + TURN fallback for strict NATs/hotspots (free public TURN like openrelay.metered.ca credentials 'openrelayproject' or PeerJS's own default config — check PeerJS 1.5.4 default `config.iceServers`, keep them and add a fallback). Don't hard-fail if TURN is down.
- Robustness: host migration (deterministic next host, rejoin < 2 s, no duplicate avatars/enemies), automatic reconnect to the broker and to the room on drop/visibility change (Quest sleep), heartbeat/timeout of dead peers (~4 s), no ghost players.
- Compact binary pose packets (ArrayBuffer/Float32/Int16 quantized: head pos/quat, both hands pos/quat, held weapon rot, finger curls, flags, speed) at 30 Hz over the unreliable channel; host relays. Sequence numbers + sender timestamps for the interpolator (Helper 2).
- Test with ?net=bc (one shared browser context, see /home/claude/work/h3u3/run.py) and with the mock Peer (/home/claude/work/h3rpg/mockpeer.js): 10 pages quick-join → one room, 11th → new room; private code join; host leaves → migration; packet loss simulation.

## Helper 2 — Smoothness & instant hits (new test/js/netsync.js + net.js receive hook + combat.js hooks)
- netsync.js: per-remote jitter buffer: render other players ~70–100 ms behind using server/sender time offset estimation (clock sync from ts), Hermite/linear interpolation for positions, slerp for rotations, short extrapolation (≤150 ms) when packets are late, then ease; snap on teleport (big jumps); adaptive delay based on measured jitter. Smooth finger curls/flags. Zero allocations per frame.
- Instant hits: client-side prediction — your own hits/clashes show effects immediately (spark, sound, haptic, enemy flinch) and are confirmed by the authority; lag-compensated validation for PvP: the victim (or host) rewinds the attacker's blade/victim's body to the attacker's timestamp (keep ~500 ms pose history) before rejecting a hit; never double-apply.
- Shared enemies: host snapshots at 15–20 Hz over the unreliable channel, interpolated on clients like players; client damage predicted locally.
- Test: two pages with simulated latency/jitter/loss (add a `?netsim=ping,jitter,loss` option in the transport hook) — record remote head trajectory and show it's smooth (no steps); hits register under 150 ms ping.

## Helper 3 — 10-player performance & room UI (body.js remote LOD, models.js remote parts, ui.js backpack "Room" tab)
- Remote player LOD so 9 other players in view stay within the Quest budget (≤150 draw calls total incl. shadows, ≤350k tris): full body < ~8 m, reduced body (merged single mesh, fewer bones/tris, simple hands that still hold the weapon) 8–25 m, impostor/very low LOD > 25 m, remote shadows only nearest 2–3 players, weapon merged into body draw for far LODs; frustum cull; update far players at lower rate. Smooth LOD transitions (no popping). Measure with 9 fake remote players placed around the hub.
- Backpack (world-locked panel): add a "Room" page: shows room (Public room N / Private code ABC12), player count (x/10), list of players; buttons: Quick Join Public, Create Private (shows the code big), Join Private (on-panel keypad to type a code). No floating text elsewhere.
- Test: screenshots of 9 remotes at various distances (LOOK at them), draw calls/tris numbers, Room page screenshots.

Report briefly: what you built, files, tests (what you saw), numbers, known gaps.
