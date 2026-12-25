# Structures in 3D Maps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every generated 3D map gets a few spires, arches, overhangs, floating rocks and girder frames.

**Architecture:** A new `Structures3D.ts` turns the existing 2D profiles into 3D shapes and places them on finished terrain. `generateIsland` and `generateFortArena` call it last. The grid remembers which columns got a structure, and the spawn finder skips them.

**Tech Stack:** TypeScript, Vitest. `src/sim/` imports neither three.js nor the DOM.

**Spec:** `docs/superpowers/specs/2026-12-24-3d-structures-design.md`

## Global Constraints

- About 6 structures on a Small map (128), about 12 on a Large one (256); all five kinds appear.
- Deterministic: same seed, identical grid in browser and Node. No `Math.hypot`, `Math.random` or trigonometry in shapes or placement.
- Structures are written only into air; the terrain under them is the same as before.
- Nothing solid at `y >= sizeY - 2`; nothing outside `1 .. size - 2` in x and z.
- Saved custom maps and the `.cbmap` format do not change. No setting to turn structures off.

## Review Focus

- Little dry land (Peninsula Bay, small country maps): fewer structures, generation still finishes and every ball spawns.
- Best land under structures: a 4-a-side match on Small still gives every ball a dry spot, none in a structure column.
- Online: two generations from one seed are byte-identical.
- Forts: every template and team count stays Fort-ready with unchanged slot walkways.
- Editor: Flat Island or Blank Ocean after Random must not keep the old structure columns.

---

### Task 1: Remember structure columns, keep spawns off them

**Files:**
- Modify: `src/sim/voxel/VoxelGrid.ts` (`clear`, `clone`), `src/sim/voxel/SpawnValidator.ts` (3D candidate loop), `src/sim/editor/EditorSession.ts` (`fillBlankOcean`, `fillFlatIsland`)
- Test: `tests/sim/structure-columns.test.ts`

**Interfaces:**
- Produces: `VoxelGrid.structureColumns: Uint8Array | null`, length `sizeX * sizeZ`, indexed `z * sizeX + x`, 1 = a structure is in this column.

- [ ] **Step 1: Write the failing tests.** `spawn points avoid structure columns`: on a flat dry grid, mark every column with `x < 64`; all of `findSpawnPoints(grid, 8, water, rng)` have `x >= 64`. `a clone keeps the columns and clear drops them`. `Flat Island after a random island has no structure columns`: set `session.grid.structureColumns`, call `applyFlatIslandTemplate()`, expect `null`.
- [ ] **Step 2: Run** `npx vitest run tests/sim/structure-columns.test.ts`. Expected: FAIL (property missing).
- [ ] **Step 3: Implement.** Null it in `clear()` and in both fill functions; copy it in `clone()`; in `findSpawnPoints` skip a marked column beside the `ownerFilter` check.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(voxel): keep spawns off structure columns`.

### Task 2: 3D shapes and placement

**Files:**
- Create: `src/sim/voxel/Structures3D.ts`
- Test: `tests/sim/structures-3d.test.ts`

**Interfaces:**
- Consumes: `Profile2D`, `StructureKind`, `spireProfile`, `archProfile`, `overhangProfile`, `floatingProfile`, `girderProfile` from `Structures.ts`; `VoxelGrid.structureColumns`.
- Produces:
  - `interface Shape3D { w: number; h: number; d: number; cells: Uint8Array }`, cells indexed `(y * d + z) * w + x`
  - `revolve(p: Profile2D): Shape3D` (spires, floating rocks: cell solid if `p` is solid at column `cx + round(sqrt(dx² + dz²))`)
  - `extrude(p: Profile2D, depth: number): Shape3D` (arches, overhangs: depth 3)
  - `frame(p: Profile2D, depth: number, deckRow?: number): Shape3D` (girders: the profile on both faces, beams across where `x % 4 == 0 && y % 4 == 0`, the deck row filled across)
  - `structureCount(sizeX: number): number` = `Math.round((sizeX * 3) / 64)`
  - `interface Structure3D { kind: StructureKind; x0: number; y0: number; z0: number; w: number; h: number; d: number }`
  - `placeStructures3D(grid: VoxelGrid, rng: Rng, opts: { waterLevel: number; keepClear?: (x: number, z: number) => boolean }): Structure3D[]`

Placement rules: kinds in turn (`spire, floating, girder, arch, overhang`) until `structureCount` are tried, 60 attempts each, then give that one up. Girder shapes as in `placeStructures`; depth 5 for tower and scaffold, 4 for bridge (deck filled), 1 for crane. Half the time swap x and z. Feet are the columns solid in the shape's bottom layer: all must be dry land, and `y0 = lowest foot ground - 1`. A floating rock hovers `6 + 0..12` above the highest ground under it, with its centre over land. Reject if `y0 + h > sizeY - 2`, if any used column is `keepClear`, or if the x/z box comes within 2 of a placed one.

- [ ] **Step 1: Write the failing tests** (helper: a flat grid with ground at `y <= 14`, water 6):
  - `counts scale with the map`: `structureCount(128) === 6`, `structureCount(256) === 12`.
  - `a revolved spire is round`: its cells are unchanged by swapping x and z and by mirroring x.
  - `a small flat map gets all five kinds`: 6 results, 5 distinct kinds.
  - `floating rocks leave at least 6 blocks of air` below every column they use.
  - `grounded structures stand on the ground`: every foot column is solid from the ground up to the structure's first cell.
  - `terrain is never overwritten`, `nothing solid at the top two layers or the outer wall`.
  - `a map that is all water gets nothing` (returns `[]`).
  - `keepClear columns stay empty`.
  - `the same seed builds the same grid` (compare `rawData()`).
  - `structureColumns marks exactly the columns that changed`.
- [ ] **Step 2: Run** `npx vitest run tests/sim/structures-3d.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the interfaces above. Write cells with `grid.set` only where the grid is air.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(voxel): 3D structure shapes and placement`.

### Task 3: Every generated 3D map gets them

**Files:**
- Modify: `src/sim/voxel/IslandGenerator.ts` (end of `generateIsland`), `src/sim/voxel/FortMapGenerator.ts` (end of `generateFortArena`)
- Test: `tests/sim/generated-structures.test.ts`

**Interfaces:**
- Consumes: `placeStructures3D`, `structureCount`.
- Produces: no new exports. Seeds: `${seed}:structures:${preset}:${biome}` and `${seed}:structures:${template}:${biome}:${mapSize}:${teams}`.

Forts keep-clear: within 14 (square distance) of a Keep slot, 8 of any other slot, 4 of a spawn anchor, and 4 of the straight line between neighbouring slots.

- [ ] **Step 1: Write the failing tests:**
  - `every island preset has structures` (all presets plus `country`, Small): `structureColumns` non-null with at least one mark.
  - `little land still generates` (Peninsula Bay, three seeds): returns, and `findSpawnPoints(grid, 8, …)` gives 8.
  - `a 4-a-side match spawns everyone clear of structures`: `MatchEngine` on Small; every unit is above water and not in a marked column.
  - `Forts arenas stay ready`: every template × 2, 3, 4 teams × every size: `validateCustomFortSlots(...).ready`, slot `neighbors` equal to `recomputeFortSlotNeighbors` on the finished grid, no marked column inside the keep-clear distances, each team still has ≥ 6 anchors.
- [ ] **Step 2: Run** `npx vitest run tests/sim/generated-structures.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the two calls.
- [ ] **Step 4: Run** `npm test`. Expected: PASS. Where an older test assumed bare terrain (surface height or a seeded CPU outcome), change the test's expectation or seed, never the structure rules, and record it as a ruling.
- [ ] **Step 5: Commit** `feat(maps): structures on every generated 3D map`.

### Task 4: The CPU walks under things

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts` (`groundYAt`)
- Test: `tests/sim/cpu-ground.test.ts`

**Interfaces:**
- Produces: `groundYAt(engine, x, z, fromY)` behaves on 3D grids as it does on strips; signature unchanged.

- [ ] **Step 1: Write the failing test** `CPU ground under a floating slab is the ground`: 3D grid, ground at `y <= 10`, slab at `y = 20`; `groundYAt({ grid } as MatchEngine, x, z, 12) === 10`; from `fromY = 21` it is `20`; from inside a wall it is the wall's top.
- [ ] **Step 2: Run** `npx vitest run tests/sim/cpu-ground.test.ts`. Expected: FAIL (returns 20).
- [ ] **Step 3: Implement** by dropping the `!grid.strip` early return and updating the comment above it.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(cpu): see the ground under structures in 3D`.

### Task 5: Check it in the game

- [ ] **Step 1:** `npm run build && npm test`. Expected: exit 0.
- [ ] **Step 2:** In the browser: Quick Play three times, a Custom Match on Large, a country map, a Forts match, the editor's Roll button then Play Map. Look for: structures present and believable, balls on the ground, CPU takes its turn without a stall, camera not jumping near floating rocks, no console errors, load time on Large not noticeably longer. Fix what fails, failing test first where the logic is testable.
- [ ] **Step 3:** Tick acceptance criteria #1 and #4 in `backlog/tasks/task-31 - *.md`, note part B is open, and commit.
