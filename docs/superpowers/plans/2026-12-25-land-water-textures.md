# Land and Water Look Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Textured blocks, sea with depth, foam and ripples, and a personal land texture pack.

**Architecture:** `VoxelMesher` keeps its shading in vertex colours and gains one `tile` number per vertex; its material samples a `DataArrayTexture` with one layer per tile, UVs taken from world position. `LandTiles` paints that texture from biome colours, built-in patterns and the pack. The ocean material gets a shader patch fed by a small per-column depth and shore texture.

**Tech Stack:** TypeScript, three.js 0.174 (WebGL2), vitest. No new packages; zip reading uses the browser's `DecompressionStream`.

**Spec:** `docs/superpowers/specs/2026-12-25-land-water-textures-design.md`

## Global Constraints

- Nothing in `src/sim` or `src/net` changes. A pack is never sent to anyone.
- Water opacity 0.78 at most, except foam. Unexplored fog looks the same whatever is under it.
- Ice and oil keep 35% of their own colour under an imported picture.
- Tiles are 64×64. A pack file is 256 MB at most, one picture 4 MB and 4096 px a side at most.
- No key names on screen.

## Review Focus

- A zip that is cut short, encrypted, or whose pictures unpack to far more than they claim: a message, pack unchanged.
- A pack zipped inside an extra folder, or a zip that is not a resource pack.
- Saved data that is damaged, or a full localStorage: the game still starts; the player is told it won't be remembered.
- Water rising or land blown up mid-match: foam and shallows follow.
- Forts fog: no foam, no shallows, no change in opacity over unexplored sea.

---

### Task 1: Textured blocks

**Files:** Create `src/render/LandTiles.ts`. Modify `src/render/VoxelMesher.ts`, `src/render/FogShader.ts`. Test: `tests/render/land-tiles.test.ts`, `tests/render/voxel-mesher.test.ts`.

**Produces:** `TILE_PX = 64`, `GRASS_SIDE_TILE = 0` (air's unused id; every other tile is its `VoxelMaterial`), `TILE_COUNT`, `type LandPack = Partial<Record<number, Uint8Array>>` (RGBA, top row first, already opaque or see-through), `paintTiles(biome, pack): Uint8Array`, `VoxelMesher.setPack(pack: LandPack)`, `chainShaderPatch(material, key, patch)` in `FogShader`.

- [ ] Failing tests: each built-in tile averages within 0.03 of its biome colour; ice against snow and glass, and oil against charred, stay 0.02 apart on every biome, with a white pack too; a grey grass pack picture comes out green and a coloured one is unchanged; see-through pixels show the block colour; grass sides use tile 0, with a block on top tile 2, the underside tile 2; changing biome or pack leaves geometry alone.
- [ ] Implement, run, commit.

### Task 2: Water

**Files:** Create `src/render/WaterLook.ts`. Modify `src/render/DioramaScene.ts`, `src/main.ts` (only if the grid has to be handed over). Test: `tests/render/water-look.test.ts`.

**Produces:** `computeShore(grid, waterLevel, out: Uint8Array): void` (two bytes a column: depth over 12 blocks, and distance to shore over 4), `class WaterLook { update(grid, waterLevel, time); applyTo(material, fog); dispose() }`.

- [ ] Failing tests: open sea is far from shore and has its depth; a column that reaches the surface is shore; a floating rock above the sea is not shore; carving land or raising the water changes the result; no recompute while nothing changed.
- [ ] Implement, run, commit.

### Task 3: Import

**Files:** Create `src/ui/ResourcePack.ts` (zip and names), `src/storage/LandPackStore.ts`, `src/ui/LandTexturesControl.ts`. Modify `src/ui/SetupOverlay.ts`, `src/main.ts`, `src/style.css`. Tests beside each.

**Produces:** `readZip(file: Blob, want: (name: string) => string | null): Promise<Map<string, Blob>>`, `packFromZip(file, decode)`, `loadLandPack(storage)`, `saveLandPack(pack, storage): boolean`, `buildLandTexturesControl(deps): HTMLElement`.

- [ ] Failing tests for every Review Focus line that touches files, old and new names, stored and deflated entries, overlay grass sides, and save, load and reset.
- [ ] Implement, run, commit.

### Task 4: Whole check

- [ ] Typecheck, build, whole suite; before and after pictures in all biomes, 3D, Side View and Forts fog; frame time before and after; one fresh review; one fix pass; pull request.
