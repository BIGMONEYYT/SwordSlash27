# Update 3 brief — player body like Blade & Sorcery, slash FX, wrist button labels, menu→backpack, PvP Mode

Read docs/RPG_CONTRACT.md (rules, `game` object, testing harness /home/claude/work/h1rpg/game.py, no commits, test/ only) and docs/GFX_BRIEF.md (Quest budget — keep it!).
User's requests (verbatim intent):
- Player body like Blade and Sorcery: hands look like REAL hands; show my real ARMS (right now they look bad); hands actually GRIP the sword's handle; show my LEGS and let me see them move as I walk.
- Add a slash effect when I swing my sword — less white and more see-through.
- When I look at my wrist to see my attacks, also show which BUTTONS do each attack.
- Pressing the MENU button opens my backpack (see all items).
- PvP Mode: a multiplayer mode called "PvP Mode": same game, but the map has PvP zones where you can fight other players and non-PvP (safe) zones where you can't, like Animal Company.
Edit only your files; tiny hooks elsewhere marked `// [u3]`, re-read before each edit, small exact Edit replacements (others edit in parallel).

## Helper 1 — Player body (new test/js/body.js + models.js hand/arm parts + small hooks in player.js/combat.js)
- Realistic first-person hands: anatomically shaped hand (palm, 5 fingers with 3 segments + thumb, knuckles, nails), skinned or segmented with smooth joints, skin or the equipped armor's glove/gauntlet material (realistic PBR, per armor look). Fingers posed per state: open/relaxed, pointing (UI laser), fist, and GRIP — wrapped around the actual handle of the held weapon (use the weapon's grip radius/axis from models.buildWeapon; fingers curl until touching the handle cylinder, thumb over the index), also the off hand on a two-hander's second grip. Analog finger curl from trigger/squeeze when empty-handed.
- Arms: forearm + upper arm from the hand to a shoulder estimated from the head (2-bone IK with sensible elbow pole, no popping), realistic shape and material (sleeves/armor per equipped armor), elbows that look right; never in the face (hide/shorten near camera).
- Body + legs: torso, hips and legs under the head (body yaw follows head/movement smoothly), procedural walk/run cycle driven by actual locomotion speed and direction (forward/back/strafe), feet planted on the ground (world.heightAt), crouch when the head goes low. Visible when looking down, never clipping into the camera (hide head/neck).
- Must also cast shadows (cheap). Budget: whole body ≤ 4 draw calls, ≤ 25k tris. Replace the current gauntlet hands from buildArmorHands for the local player.
- Test: screenshots looking down while walking, hands gripping each weapon type (sword, greatsword two-hand, spear, dagger, axe, katana, rapier), pointing at UI, arms at various controller positions. LOOK at them; iterate.

## Helper 2 — Combat FX & menus (combat.js, skills.js, ui.js)
- Slash effect on swings: a ribbon/arc trail following the blade, only above a swing-speed threshold, fading quickly; NOT bright white: subtle, semi-transparent, slightly tinted (weapon rarity tint at low alpha), soft edges (gradient texture), additive or normal blending tuned so it's see-through; replaces/updates any existing white trail. Cheap (1 draw call, preallocated buffers).
- Wrist skill display: when the wrist is turned toward the face, show each skill with its name, cooldown AND the exact button(s) to use it (e.g. "A — Rising Slash", "B — Whirlwind", "Trigger + hard swing" etc., using the real mapping in skills.js and the actual hand/dominant setting — left hand shows X/Y). Readable in VR.
- Menu button opens the backpack (inventory with all items): the left controller's menu (☰) button (WebXR gamepad button index — check what Quest exposes; typically the left menu button is not exposed on all versions, so ALSO keep the shoulder-reach gesture and add Y-long-press or whichever button is free as a fallback; document the mapping on the start screen/controls guide). Toggle open/close.
- Test with the harness: trail screenshots (look at them: see-through, not white), wrist panel shot, menu-button toggling the backpack.

## Helper 3 — PvP Mode (net.js, ui.js mode select bits, world.js zone data marked // [u3], player.js/combat.js rule hooks)
- Start screen: choose "Normal" or "PvP Mode" before PLAY IN VR (also switchable in the hub, e.g. a sign/portal or settings). Mode is part of room ids so PvP-Mode players only meet PvP-Mode players.
- Zones: in PvP Mode, each area has SAFE zones (hub plaza/town, floor spawn areas, near portals) and PvP zones (most of each floor's wilds; e.g. the hub outskirts can be PvP too). Define zones as data in world.js (circles/polygons per area) with an API world.zoneAt(pos) -> 'safe'|'pvp'. Visible borders: subtle glowing ground line / banners at the edges, and a HUD indicator + toast + sound when entering/leaving ("PvP Zone — players can attack you" / "Safe Zone").
- Rules: in a PvP zone, both attacker and victim must be in PvP zones for damage to apply (validated by the victim's client); party members can't hurt each other; on death in PvP you respawn at the nearest safe spot (no item loss); short spawn protection. Blade clashes between players work everywhere in PvP zones. Normal mode stays as today (duels only).
- Kill feed toast, and player name tags turn red for players in a PvP zone.
- Test with two pages in one browser context with ?net=bc (see Helper 3's old harness /home/claude/work/h3rpg/ notes: use one shared context), both in PvP Mode: hits apply in pvp zone, are blocked in safe zone; normal-mode players don't see PvP-mode players.

Report briefly: what you built, files, how you tested (what you saw), budget numbers, known gaps.
