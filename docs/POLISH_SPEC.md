You're working on SwordSlash 27 (The Floors of Emberhold), a Meta Quest WebXR VR game built with Three.js:
https://bigmoneyyt.github.io/SwordSlash27/test/

Repo: BIGMONEYYT/SwordSlash27. Only edit files under test/ (test/js/*.js and test/assets/*). Follow docs/RPG_CONTRACT.md, docs/GFX_BRIEF.md, and the existing update briefs.

Rules:
- Stay within the Quest performance budget: about 120 draw calls total (including the shadow pass) and about 300k triangles.
- Textures max 1024 (terrain detail max 2048), with total asset size kept reasonable.
- No expensive post-processing composers.
- Use PBR (albedo + normal + roughness) with anisotropy.
- Original procedural geometry only.

GOAL
Polish the whole game so it feels like a polished, Blade & Sorcery-style medieval VR game: grounded, gritty, and readable in VR. No floating or cut-off geometry, no obvious low-poly jank, no stretched or muddy textures, solid animations, and clean interactions. Look at the live scene and screenshots of the hub and every floor, and fix every visual problem you find.

1. HUB (EMBERHOLD): CRITICAL VISUAL FIXES

Central Barter Stone / monolith:
- The two bright orange vertical bars on the rock look like placeholder or debug geometry. Replace them with real carved, glowing runes set into the rock (slightly inset or in beveled channels), not floating rectangles. The glow should be a subtle emissive effect with soft ember particles, not flat unlit orange boxes.
- Give the stone base and rock body more surface detail, baked vertex AO in the creases and at the base, and consistent texel density.
- The notice board / interact point in front of it must not float or clip.

Half-timber houses:
- They currently look like plain boxes with flat windows and simple roofs. Improve them:
  - Deeper window frames and recesses so openings have real depth in VR.
  - Proper roof overhangs, eave boards, and ridge detail.
  - Timber framing that sticks out slightly from the plaster, with correct wood-grain UVs (no stretched ends).
  - Chimneys with some variation that connect properly to the roof (no floating chimneys).
  - Doors with thickness and a visible threshold, not sunk into walls or floating.
  - Correct normal and roughness maps on plaster, timber, and stone bases, without the soft "noise blob" look.
- Check every house for walls clipping into other buildings, ground poking through floors, and gaps in roofs.

Rift gates / portals (Mossfall Wilds, Rimeholt Peaks, etc.):
- The stone rings and portal pads look flat and unfinished. Give the rings real thickness, carved runes or iron bands, and a solid connection to the round stone platform.
- Make the portal glow columns look volumetric (soft particles plus additive sprites or cheap billboards), not a solid flat cylinder of light.
- Portal labels ("I · Mossfall Wilds", "III · Rimeholt Peaks", etc.) must be clean, readable from a distance, and must not float or clip into the stone.
- Make sure portal trigger volumes match the visible pads.

Street lamps, lantern posts, wall torches, braziers:
- Many are simple cylinders with a generic light. Improve the geometry (post, bracket, lantern body, glass/ember) and add a subtle animated flicker (emissive intensity plus a small particle).
- Torch flames must not clip through walls or float away from their holders.
- Use warm medieval-evening light colors. Avoid pure white or overly bright point lights that blow out the scene.

Banners / flags:
- Check for poles that float above the ground or clip into buildings.
- Keep the gentle wind sway (windMaterial), but make sure the cloth isn't stretched and the pole connection is solid.
- Emblems must stay readable.

Props (barrels, crates, carts/wagons, stalls, benches, well, fences):
- Wagons were wedged between the houses left of spawn (partly fixed in u4). Confirm they're now parked in open, logical spots by the road exits, without intersecting buildings or terrain.
- Stacked barrels must sit flush, with no hovering or sinking.
- Crates must not clip into walls or each other.
- Shop stalls need solid tables, proper awning supports, and goods that don't float.
- Completely remove any remaining floating text that follows the player (world-space labels at shops or anywhere else). Interaction should use the Y button and proximity only, with clean world-locked prompts if needed.

Ground (plaza, cobbles, grass transitions):
- The cobblestone plaza needs clear individual stones and mortar, a good normal map, and no obvious tiling or stretching at the edges.
- The transition from cobbles to the surrounding dirt, grass, and forest must not show hard seams or texture swimming.
- Height sampling (heightAt) must keep every prop and building firmly on the ground, with no floating foundations and no sinking.

2. TEXTURES & MATERIALS (ALL AREAS)

Check and fix every material that still looks soft, stretched, or low-detail:
- Stone, rock, basalt, frostrock, ice
- Plaster, timber, planks, bark
- Roof tiles
- Cobble, dirt, grass, moss, snow, ash, lava
- Leather, steel, and wood (weapons and armor)
- Fabric / banners

Rules:
- Uniform texel density (about 1 tile per 1–2 m on large surfaces).
- Correct UVs on cylinders, lathes, cones, and beams (no polar stretching, no stretched caps).
- Strong, readable normal maps (not soft blobs), with roughness variation so metal, wet stone, dry wood, and fabric each read correctly.
- Anisotropy at max (up to 16), LinearMipmapLinear filtering, and no blurry mip bias.
- Avoid gray "splat mush" from over-blended overlays. Prefer sharp or height-based blends.
- Regenerate any texture that's mostly low-frequency noise. Prefer real structure: individual stones, wood grain and knots, bark ridges, grass blades, snow crystals, metal scratches, etc.
- Keep the total size of test/assets under control.

3. LIGHTING, SHADOWS, ATMOSPHERE

- One directional sun with soft PCF shadows. Shadow map 2048 (1024 in "fast" mode), with a tight frustum that follows the player and is texel-snapped to reduce shimmering.
- Only nearby characters, props, and moving meshes cast shadows. Large terrain mostly just receives shadows.
- Hemisphere light plus subtle