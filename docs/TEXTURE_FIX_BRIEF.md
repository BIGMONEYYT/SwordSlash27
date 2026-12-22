# Texture fix brief — "no smudges; textures must look like real life, not smushed into goop"

Read docs/RPG_CONTRACT.md and docs/GFX_BRIEF.md first (rules, ownership, Quest budget, testing harness, no commits, test/ only).
The user saw textures that look smeared/blurry/stretched ("smushed into goop"). Audit EVERY surface in your scope up close
(VR players look at things from 0.3–3 m) and at grazing angles, find every smudge, and fix it so it reads as real material.

Typical causes to look for and fix:
- UV stretching: terrain on slopes/cliffs (use triplanar or slope-aware projection everywhere it stretches), boxes/cylinders/lathes/
  extrusions with UVs not in proportion to real size (texel density must be roughly uniform: ~1 tile per 1–2 m for stone/ground,
  scaled correctly for planks, bricks, bark), seams, UVs in metres on small shapes, stretched caps.
- Texture too soft: generated textures that are mostly low-frequency noise blobs → regenerate with real structure and crisp
  high-frequency detail (individual stones with mortar gaps, grass blades/soil grains/pebbles, wood grain + knots, bark ridges,
  rock strata/cracks/lichen, snow crystals/drifts, scratches), proper contrast, correct normal map strength, roughness variation.
- Filtering: anisotropy = renderer max (≤16) on every color/normal/roughness map, mipmaps on, LinearMipmapLinear; no blurry mip bias.
- Overlays/blends that mush detail: macro color variation, AO/vertex-colour blotches, splat blend zones that average two textures
  into grey mush (use height-based/sharp blends), fog/haze too strong close up.
- Tiling repetition so obvious it reads fake (use two-scale blend or rotation/offset variation).
Keep the Quest budget (draw calls/triangles/texture memory as in GFX_BRIEF; textures ≤1024 except terrain detail ≤2048;
test/assets total ≤ ~14 MB). Don't break any API or behaviour.

Scopes (edit only your files; tiny marked `// [tex]` hooks elsewhere if unavoidable):
- Helper 1 — Hub & props: hub buildings (plaster, timber, roofs, stone walls, cobbles), stalls, signs, Rift Gate, forge, props (barrels, crates, carts, fences, torches, braziers) everywhere — world.js parts for hub/props + their textures in test/assets.
- Helper 2 — Floors & nature: terrain on all 3 floors + hub ground outside the plaza, cliffs/slopes, rocks, trees/bark/leaves, grass, ferns, ruins, lava/basalt/ash, snow/ice, skies — world.js floor/nature parts + textures.js + their textures.
  (Helpers 1 and 2 both edit world.js: re-read before every edit and use small exact Edit replacements only.)
- Helper 3 — Characters & weapons: models.js — weapons (steel, leather, wood), enemies, bosses, NPCs, avatars, gauntlets (the ch_* textures and detail texture, per-part UV scale, baked AO blotches).
Process: screenshot BEFORE (close-up + grazing angle of every material in your scope), list the smudges you found, fix, screenshot AFTER the same views, LOOK at them (Read tool) and iterate until they look real. Measure draw calls/tris after (renderer.info.autoReset=false trick). Report briefly: smudges found → fixes, before/after shot paths, budget numbers.
