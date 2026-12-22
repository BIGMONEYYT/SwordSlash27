# Update 4 brief

Read docs/RPG_CONTRACT.md (rules, `game`, harness /home/claude/work/h1rpg/game.py or /home/claude/work/final/game2.py — longer screenshot timeout, no commits, test/ only) and docs/GFX_BRIEF.md (Quest budget — keep it).
Before finishing, check every file you touched with: `cp f.js /tmp/x.mjs && node --check /tmp/x.mjs` (plain .js check misses module errors).
Edit only your files; tiny marked `// [u4]` hooks elsewhere, re-read before each edit, small exact Edit replacements (others edit in parallel).
The lead is rebuilding the HTML start screen in test/index.html (game-mode picker) — do NOT touch test/index.html or ui.js's setupModeSelect.

User's requests (verbatim intent):
Menus and inventory:
- Completely remove the menu on my wrist.
- Right now, pressing Y opens the same menu as the menu button. Remove that. The ONLY way to open the inventory should be the MENU button (left controller ☰; the user confirmed it works on their Quest).
- Show my stats (health, level, etc.) on the same page as my inventory. Keep the other options on their own pages like they are now.
Shops and interacting:
- When I walk up to a shop, pressing Y opens that shop.
- Remove the weird floating text that follows me around, at shops and everywhere else it shows up.
- Use Y as the button to interact with or enter anything instead.
Not done yet:
- Add more levels/areas, each with its own portal.
- The wagon is still stuck between the two houses to the left of spawn. Move it to a proper spot.
Multiplayer:
- Other players should look the same as my player does (friend's character looked really bad).
- Combat timer like Donut SMP: when a player gets hit they're "in combat" for 3 s; while in combat they can't enter a safe (non-PvP) zone; getting hit again resets the 3 s timer.
Keep everything else working the same.

## Helper 1 — Menus, inventory, interaction (ui.js, player.js/main.js hooks, skills.js only if needed)
- Remove the wrist HUD, the wrist skills card and the wrist PvP badge entirely (nothing attached to the wrist).
- Inventory (backpack) opens/closes ONLY with the menu button: left controller ☰ (WebXR gamepad button index — on Quest the left menu button is typically exposed as a high index; accept any index ≥ 6 that isn't trigger/squeeze/stick/A/B/X/Y; log which index fires) — remove the Y toggle and the shoulder-reach gesture. Opens world-locked in front of you (as now).
- Items page shows the stats too (HP/max, level, XP bar, money, weapon damage, armor HP, crystals summary) next to the item grid; other tabs (crystals, party, settings…) stay their own pages.
- Interact = Y (left hand; if dominant hand is left, still Y? — use Y on the left controller; also allow B on the right controller only if left-handed): near a shop NPC → opens that shop; near the forge → forge; Barter Stone → social; Rift Gate pads and every portal → travel ONLY when you press Y while standing on the pad (no more walk-in travel; coordinate with main.js portal code via a `// [u4]` hook; keep the fade/lock rules). Any other interactables likewise.
- Remove ALL head-following floating text: interaction prompts, toasts, area-name banners, level-up banners, boss HP bar that follows the view, etc. Replace cues with non-text: a short haptic tick + soft sound when you come into range of something you can interact with; a subtle glow/outline/pulse on the interactable itself (world-anchored, not text). Necessary modal panels (death screen, trade/duel request popups, trade window) must NOT follow the head: spawn world-locked in front of you once. Bosses keep a health bar above the boss (world-anchored), not on the view.
- Make sure skills still trigger with their buttons (A/X skill 1, B/Y skill 2 on the WEAPON hand) — if Y is now interact on the left hand and the player is right-handed, nothing conflicts; if left-handed, weapon hand is left: then interact moves to B on the right hand. Document this in the controls the lead will put nowhere visible (no extra text on screen) — just report the mapping.
- Test: menu button toggles inventory (fake a gamepad button index), Y does NOT; stats visible on items page (screenshot, look at it); Y opens each shop near it; Y on a portal pad travels, walking onto it doesn't; no floating text anywhere (check after area change, level up, PvP zone change, shop approach).

## Helper 2 — More levels + wagon (world.js, data.js, models.js new creatures, enemies.js boss patterns, economy hooks if needed)
- Add 2 new floors, each a full area with its own look, enemies, boss, and its own portal:
  - Floor 4 **Drowned Reach** (lvl 30–40): misty marsh/flooded ruins, reeds, dead willows, shallow water. Enemies: *Bog Lurker*, *Reedwraith*, *Mirefang Croc*; Boss: **Old Sallow, the Drowned Bell-Warden**.
  - Floor 5 **Stormspire Bastion** (lvl 40–50): ruined fortress on wind-blasted crags, storm sky, lightning flashes. Enemies: *Storm Knight* (blocks), *Gale Harpy*, *Thunder Golem*; Boss: **Lord Caeric the Stormbound** (sword duel + lightning).
  - Each: 3 new enemy types + boss models (same quality/style rules as existing, Quest budget), spawn zones, boss arena with gate, exit portal to hub, next-floor portal chain (floor3 → floor4 → floor5 → hub), unlock after previous boss.
  - Hub Rift Gate: one pad per floor (5) laid out so EVERY podium sits fully on solid ground/the dais (enlarge/reshape the dais if needed) — no podium cut off by edges, walls or terrain. Check all portals in all areas at player height (screenshots).
  - data.js: floors 4–5, enemies, bosses, level cap 50, XP curve extended, new weapons/armor for lvl 30–50 (all types, rarities), shop lists, loot tables.
- Wagon/cart: the one stuck between the two houses to the left of the hub spawn → move it to a proper open spot (e.g. next to a stall or by the town edge), not clipping anything. Check all other carts/props in all areas for clipping into buildings/rocks too.
- Test: every floor loads, enemies + boss spawn, portals chain correctly, budget numbers per new area (shadows on), screenshots LOOKED at.

## Helper 3 — Multiplayer looks + combat timer (net.js, body.js/models.js remote body bits, player.js/combat.js hooks)
- Remote players must look exactly like the local player's body (models.buildPlayerBody + body.js posing): same hands, arms, torso, legs, armor look, held weapon with gripping fingers, walking legs. Drive it from networked head + both hands (+ grip/trigger finger curl values, weapon id, two-hand grip state, locomotion velocity derived from head motion). Add the needed fields to the pose sync (compact). Interpolate smoothly. Name tag: keep it tiny and world-anchored above the head (it's not following the viewer's head, that's fine) — but no other floating text.
- Combat timer (PvP): when a player takes PvP damage (open-world PvP or duel), they're "in combat" for 3 s; each new hit resets it to 3 s. While in combat they cannot enter a safe zone: the safe-zone border acts as a wall for them (push back out, haptic buzz, the border glows red near them). Leaving combat (timer ends) → can enter. Applies to both attacker and victim? — Donut SMP tags both: tag both the attacker and the victim. No on-screen text; a subtle red tint pulse on the controllers/hands or a heartbeat haptic while in combat is fine.
- Test with ?net=bc two pages in one browser context (see /home/claude/work/h3u3/run.py): remote body looks like local (screenshot, look at it), combat tag blocks entering safe zone for 3 s and resets on new hit.

Report briefly: what you built, files, tests (what you saw), budget numbers, known gaps.
