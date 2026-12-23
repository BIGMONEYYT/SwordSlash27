# Final quality pass before the Meta Quest store release

User: "make it really good, for the final quest store version". This is polish and fixing, NOT new features or redesign. Keep every existing feature, control and look the user approved.
Read docs/RPG_CONTRACT.md (rules, harness /home/claude/work/final/game2.py, test/ only, NO commits/pushes), docs/UPDATE4_BRIEF.md (Y = interact, menu button = inventory, no text following the view), docs/UPDATE5_BRIEF.md, docs/UPDATE6_BRIEF.md, docs/POLISH_BRIEF.md.
A simulated headset exists: /home/claude/work/iw/t.py (IWER, forceInstall) runs the game inside a real WebXR session, both as installed app and in the browser.
Check each touched file: `cp f.js /tmp/x.mjs && node --check /tmp/x.mjs`. Others edit in parallel: re-read right before each edit, small exact Edits, mark `// [final]`. Static server on :8100 (start only if down; do not kill it).
Report honestly: say what you measured and what you could not test. Never report something as working that you did not run. Keep it brief.
Stay focused: fix what matters most to a player first; don't chase perfection in tiny things.

## Helper 1 — Smooth on Quest
Goal: every area comfortably inside budget (≤100 draw calls and ≤250k tris incl. shadow pass in the worst realistic view; Quest renders both eyes). Floor 1 and the hub first (floor 1 was ~310k+, hub worst ~110 calls / ~290k).
- Find the biggest costs with numbers (per-object calls/tris, shadow pass, grass, trees, townsfolk, animals, name tags) and cut them without visible quality loss: LOD/distance culling, fewer shadow casters, merged meshes, lower far detail, shorter grass range, cheaper shaders in the terrain/rock materials (texture reads per pixel matter most on Quest).
- CPU: profile update() per module in a 60 s scripted fight; remove per-frame allocations, long frames (>8 ms on this machine outside rendering), and shader compiles or texture uploads mid-play (precompile with renderer.compile during loading; first hit, first blood, first enemy type, first skill must not hitch).
- Memory: travel hub→1→2→3→4→5→hub twice; renderer.info.memory geometries/textures must not keep growing. Dispose leaks.
- Loading: cut start-up time and download size where cheap (parallel module/texture loading, remove unused assets).
- Quest: check foveation, framebuffer scale, and add automatic quality: if the real frame time in XR stays over budget for several seconds, step down (shadow size/distance, grass, far detail) and don't flap. Don't change the user's saved setting.
Files: gfx.js, world.js (perf side), textures.js, main.js (loop), animals.js/life.js LOD, body.js remote LOD.

## Helper 2 — Bugs, full playthrough, store rules
- Play the entire game by script, as a real new player would: new save → starter gear → every shop, sell, forge salvage/upgrade/fuse → each floor: kill enemies, loot, level, boss, finisher, gate opens, next floor by Y → floor 5 boss → hub. Also: death/respawn in every area, all 14 skills, two-handers, left-handed mode, snap/smooth turn, stairs/vault, lava, NPC dialogue, animals, PvP zones and combat timer, duels, trade, party, private rooms, host leaving (?net=bc). Fix every bug you find at the root cause.
- Never stuck: no spot where the player can get trapped or fall out of the world (sample walkable points and walk into walls/corners in each area); an always-available way back to town (if none exists, add a "Return to Emberhold" button on the backpack Settings page; blocked during the PvP combat timer).
- Saves: survive crash/quit at any moment, corrupted data, and old saves; no lost items (trade, finisher, area change).
- Economy/balance sanity: simulate progression 1→50 with real numbers; no wall where levelling stalls for ages, no trivially broken items, every floor's shop gear is affordable around its level. Adjust data.js numbers modestly.
- Store rules (Meta VRCs): head-tracked picture or loading indicator within 4 s; system menu open → input ignored, hands hidden (done in main.js, verify); recentre works (reference space reset event: player keeps facing properly); headset sleep/wake and network loss recover, offline play works with a clear state in the Room page; ending the VR session and re-entering works; audio suspends when the app is hidden and resumes.
- Player safety online: there is no chat; add "Hide player" (client-side mute/hide + block their PvP/duel/trade/party requests, remembered) and "Report" (copies nothing, just shows the support address) on the backpack Room/Party player list.
Files: any logic file, ui.js, economy.js, net.js, data.js, player.js, enemies.js.

## Helper 3 — Look, sound and feel
- Walk every area at player height with the camera on the paths, shops, arenas and portals; screenshot, LOOK, and fix what looks worst first: clipping, floating, stretched/dark/blown-out materials, ugly silhouettes. Known weak spots: Vharka close up (blobby neck/head, muddy face), Thornwolf seen from above, Mossling shape, Gale Harpy, knights' plain visor/tabard blocks, the pine at the floor 1 spawn that covers a third of the view, very dark right side of the hub in evening light, the portal label clutter on the dais, pad glow colours washing the pillars rainbow.
- Enemy models/animations: improve the weakest ones within ≤2 draw calls each; attacks must be readable (clear wind-up).
- First-person hands/arms: check wrist and forearm look natural in common poses with each weapon type.
- Combat feel: clear difference between light and heavy hits (haptics, sound layers, enemy reaction, small hit-stop ≤60 ms on heavy hits only — never freeze the view), satisfying block/parry, level-up and boss-defeat moments (sound + particles, no floating text).
- Sound: dedicated ambience and thunder for floors 4–5 (they reuse floor 1's), footsteps by surface, vault/step sounds, volume balance; no clipping when many play.
- Don't add draw calls/tris without removing as many elsewhere (Helper 1 is cutting).
Files: models.js, world.js (visual side), combat.js (feel), audio.js, blood.js, gfx.js colours only.
