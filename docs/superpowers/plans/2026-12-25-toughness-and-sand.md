# Toughness and falling sand: build plan

**Goal:** Blocks differ in how well they stand up to blasts, and loose sand falls, fills holes and hurts balls.

**Spec:** docs/superpowers/specs/2026-12-25-toughness-design.md (all numbers and rules are there).

**Architecture:** Toughness is one table read by `VoxelGrid.carveCrater`, the one function that makes every crater. Sand is a small simulation of its own (`FallingSand`) that the engine steps on every tick. The grid tells it which blocks went away, and it moves blocks through `grid.set`, so drawing and online updates work as they do for craters.

## Constraints

- Tests first: watch each fail, then pass. No new packages.
- No key names on game screens.
- `MatchEngine.ts` edits stay small; another session is splitting that file.
- The match's random numbers aren't used by sand, so matches without sand play out as before.

## Task 1: Toughness

**Files:** `src/sim/voxel/VoxelGrid.ts`, `src/sim/physics/Explosion.ts`, `src/sim/game/FortSystem.ts`, `src/sim/game/DisasterSystem.ts`, `src/sim/game/MatchEngine.ts`. Test: `tests/sim/toughness.test.ts`.

**Produces:**
- `BLAST_REACH: Partial<Record<VoxelMaterial, number>>` in `VoxelGrid.ts`
- `carveCrater(center, radius, isProtectedVoxel?, breaksAsUsual?: true | ((x, y, z) => boolean))`
- `FortSystem.isBuildingVoxel(x, y, z): boolean`

- [ ] Tests: crater width per block in 3D and Side View; nothing cut off at the edges in glass and sand (compare with a plain distance count); mixed blocks; damage and throw equal on every block; Blowtorch, Drill, Dragon Uppercut, Orbital Laser and super weapons break steel as before; every Forts building falls after the same number of hits as with plain craters.
- [ ] Build it. Move the two old tests (`voxel-grid`, `rolling`) to dirt.

## Task 2: Map maker tooltips

**Files:** `src/ui/EditorOverlay.ts` and its test.

- [ ] Each block button's tooltip says how it stands up to blasts; Sand's also says that it falls.

## Task 3: Sand that falls and fills

**Files:** create `src/sim/physics/FallingSand.ts`; `VoxelGrid.ts` (a list of emptied blocks); `HazardSystem.ts` (fire no longer blackens sand). Test: `tests/sim/falling-sand.test.ts`.

**Produces:** `class FallingSand { readonly quiet: boolean; step(dt, grid, units, isFixed?): Array<{ unit: UnitState; blocks: number }> }`

- [ ] Tests: drops, slides to a one-in-one slope, amount kept, untouched sand stays, both views, fixed sand stays.

## Task 4: Sand and balls, in the match

**Files:** `FallingSand.ts` (`climbOut(grid, unit)`), `MatchEngine.ts`.

- [ ] Tests: hurts by amount from 3 blocks up, at most 35; lands on a ball and not in it; buried ball climbs out on its turn; a ball under a sand roof stays; the turn waits; crates and mines come out on top; Forts sand stays; two online players see the same blocks.

## Task 5: Check it for real

- [ ] Whole test suite, build and typecheck.
- [ ] Repeat the measurements from the design: Forts hits, match length, plus desert maps with sand; time one big collapse.
- [ ] Play it in the browser: 3D desert, Side View, Forts, a wall of each block, and online.
- [ ] Independent review of the whole branch; fix what matters; pull request.

## Watch for

- A blast of a super weapon in a desert: many blocks at once; must stay smooth and end the turn.
- Sand sliding from under the ball that is playing.
- A ball buried under rock and sand together: must not break the turn.
- Blowtorch and Drill through sand: the tunnel falls in behind the ball.
- Sand at the edge of the board and in the sea.
