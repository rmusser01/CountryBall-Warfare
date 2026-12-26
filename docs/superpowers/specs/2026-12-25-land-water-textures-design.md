# Better land and water, and your own land textures

Date: 2026-12-25. Branch `feat/land-water-look`.

## Why

Every block is one flat colour and the sea is one flat sheet. The owner wants both to look better, and wants players
to bring their own land textures the way Minecraft resource packs work.

## Decided by the owner (2026-12-25)

- An imported pack is **personal**: this device only, on every map and mode, online too. It is never sent to anyone.
- Everything below was approved as described.

## Land

- Each block type has its own pixel-style texture, drawn by the game. No Minecraft art ships with it.
- Grass has a green top, dirt sides with a green lip, and a dirt underside. Grass with a block on top shows as dirt
  on its sides, as in Minecraft.
- The four biomes keep their colours.

## Water

- Pale turquoise in the shallows to deep blue, foam where it meets land, moving ripples, sun glints.
- Side View's sea gets the same: lighter near the surface, darker down, a foam line on top.

## Import

- "Land textures" in Custom Match: a preview tile per block type, **Import pack**, and **Reset**.
- Import pack takes a Minecraft Java resource pack (.zip), new (`textures/block`) or old (`textures/blocks`) names.
- Clicking one preview tile picks a single picture for that block type.
- Anything the pack lacks keeps the built-in texture. Grey grass is tinted with the biome's green. See-through
  pixels (glass) show the block's own colour. An animated texture shows its first frame.

## Rules that matter

- Looks only: nothing in `src/sim` or on the wire changes.
- Fog hides what it hid before. The water must not draw unexplored coastlines in Forts, where they are secret.
- Water over deep ground is never harder to see through than before (divers), so its opacity stays at 0.78 at most;
  only foam is denser.
- Ice and oil keep part of their own colour under any imported picture.
- It must stay smooth on phones: one texture for all blocks, no extra render passes.
- A bad or huge file gives a clear message and changes nothing.

## Non-goals

Custom water, animated textures, Bedrock packs, sharing packs.

## Approaches

- **One stacked texture, one layer per block face, with biome colours painted into it (chosen).** Changing the biome
  or pack repaints a small texture and leaves the meshes alone. No bleeding between tiles.
- One big sheet of tiles. Works everywhere, but tiles bleed into each other at a distance.
- A material per block type. Simple, but up to 15 times the draw calls.
- For water: a ready-made reflecting water. It draws the scene twice, too slow for phones.
