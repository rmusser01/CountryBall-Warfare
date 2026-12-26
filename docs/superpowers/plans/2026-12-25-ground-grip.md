# Ground Grip Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sand slows balls, and new ice and oil blocks make them slide, in 3D and Side View, on generated maps and in the map maker.

**Architecture:** One table in `PhysicsStepper.ts` maps a block type to its grip; `stepUnitMovement` reads the block under the ball each tick. Ice and oil are ordinary `VoxelMaterial` values, so digging, saving and online play need no new code. The generators place patches with the `pocketNoise` value they already compute per column.

**Tech Stack:** TypeScript, vitest 3, three.js (block colours only).

**Spec:** `docs/superpowers/specs/2026-12-25-ground-grip-design.md`

## Global Constraints

- Every ground except sand, ice and oil moves exactly as today, to the last bit. Existing movement and fixed-seed tests pass unchanged.
- Grip values: sand walks at x0.75 with skid x1.6 in both views; ice reaches 90% speed in 0.45 s, slides 3.1 blocks, skid x0.35 in 3D and x0.5 in Side View; oil 0.75 s, 6.2 blocks, x0.15 and x0.25.
- Slippery ground limits how fast walking can change the ball's speed (blocks/s²): ice 19 with keys held and 14.6 without; oil 11.4 and 7.3. So pressing back stops a ball sooner than letting go, but not at once.
- Temperate maps don't change for a given seed. Patches appear where `pocketNoise > 0.3`, one block deep.
- Not in this piece: grenades, mines, crates, animals, the rope, jumping, fall damage, snow, glass and steel.
- Run tests with `--testTimeout=60000`. Never use port 8787. Don't commit or push until the owner says so.

## Review Focus

1. Sliding off an ice patch onto grass: the ball stops as on grass (Task 2).
2. Standing on a cliff's lip with sand far below: normal grip, not the sand's (Task 2).
3. Letting go of the keys on oil when the turn ends: the ball settles within 3 s, so the turn can end (Task 2).
4. A CPU steps from snow onto a narrow ice patch with the sea right behind it: it stops on land (Task 4).
5. Fire on ice: nothing changes, and nothing crashes (Task 3).

---

### Task 1: Ice and oil blocks

**Files:**
- Modify: `src/sim/game/Types.ts:71-89`, `src/render/VoxelMesher.ts:166-190`, `src/render/EditorRenderer.ts:26-40`, `src/ui/EditorOverlay.ts:89-113`, `src/main.ts:236-262`
- Test: `tests/sim/block-building.test.ts`, `tests/render/voxel-mesher.test.ts`

**Interfaces:**
- Produces: `VoxelMaterial.ICE = 13`, `VoxelMaterial.OIL = 14`, `MAX_VOXEL_MATERIAL = VoxelMaterial.OIL`

- [ ] **Step 1:** Add ICE and OIL to the `BUILDING` list of the save-and-load test (its size check becomes 7) and to "pick block". In the mesher test, add "ice and oil have their own colours on every biome": the mean top-face colour of ICE differs from SNOW and GLASS, and OIL from CHARRED, by at least 0.02 on some channel.
- [ ] **Step 2:** Run both files; they fail to compile or fail on `undefined`.
- [ ] **Step 3:** Add the enum values, the same two colours in every biome (ice `#8bdcf8`, oil `#4b3288`, chosen from screenshots in Task 5), the cursor colours, and "Ice" and "Oil" after "Snow" in both editor lists.
- [ ] **Step 4:** Both files and `npm run typecheck` pass.

### Task 2: Grip

**Files:**
- Modify: `src/sim/physics/PhysicsStepper.ts` (constants near 50, `stepUnitMovement` near 345)
- Create: `tests/sim/ground-grip.test.ts`

**Interfaces:**
- Produces, from `PhysicsStepper.ts`:
  - `export interface GroundGrip { speed: number; push: number; brake: number; skid3D: number; skidStrip: number }`
  - `export function gripUnder(grid: VoxelGrid, pos: Vec3): GroundGrip` reads the block under the ball's centre, looking at most 1.5 blocks below its feet; air means normal grip.

- [ ] **Step 1:** Write the tests, each on flat ground of one block type:
  - walking for 1 s on sand gives 7.125 blocks/s (±0.05), on grass 9.5
  - time to 8.55 blocks/s: ice 0.40-0.50 s, oil 0.70-0.80 s
  - slide after letting go at 9.5: grass 0.5-0.8, ice 2.8-3.4, oil 5.6-6.8 blocks, settled within 3 s
  - pressing back at 9.5 on ice stops in fewer blocks than letting go, but more than 1.5
  - knock of 14: 3D sand < 2, ice 6.5-8.5, oil 15-19; Side View sand < 5, ice 12.5-15.5, oil 25-30
  - bazooka blast 2.2 blocks away: in both views sand < grass < ice < oil
  - a ball standing on a 1:2 ice slope for 5 s doesn't move
  - Review Focus 1 and 2
- [ ] **Step 2:** Run; the sand, ice and oil cases fail.
- [ ] **Step 3:** Implement. Walking keeps today's formulas with the target speed times `speed`, then limits the change in horizontal velocity to `push * dt` (keys held) or `brake * dt` (not). Normal ground and sand use `Infinity` and skip the limit. Skidding multiplies `mu` by `skid3D` or `skidStrip`.
- [ ] **Step 4:** The new file passes, and so do `skidding`, `physics`, `air-control`, `leap`, `rope-physics` and `bridge-builder` unchanged.

### Task 3: Ice and oil on maps, and burning oil

**Files:**
- Modify: `src/sim/voxel/IslandGenerator.ts:61` (`pickVoxelMaterial`, also used by Side View), `src/sim/voxel/FortMapGenerator.ts:65` (`pickBiomeMaterial`), `src/sim/game/HazardSystem.ts:88`
- Test: `tests/sim/ground-grip.test.ts`, `tests/sim/hazard-system.test.ts`

**Interfaces:**
- Consumes: `VoxelMaterial.ICE`, `VoxelMaterial.OIL`
- Produces: `export const PATCH_NOISE = 0.3` from `IslandGenerator.ts`

- [ ] **Step 1:** Tests, for a 3D island, a Forts map and a Side View strip: alpine has ice and no oil; desert and volcanic have oil and no ice; temperate has neither. Every ice or oil block has a different block under it. On 3D islands, ice is 8-28% of the snow-line surface. In the hazard test, an ember on OIL leaves CHARRED, and one on ICE leaves ICE.
- [ ] **Step 2:** Run; they fail.
- [ ] **Step 3:** At `depth === 0`, where the pickers return SNOW, desert SAND above `waterLevel + 2`, or CHARRED above `waterLevel + 3`, return ICE or OIL when `pocketNoise > PATCH_NOISE`. Add OIL to `isScorchableMaterial`.
- [ ] **Step 4:** These pass, with every generator, rope-anchor and Forts test unchanged.

### Task 4: CPU players brake early

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts:514` (`isStepDirectionSafe`), `:4685` (`tickMoving`)
- Test: `tests/sim/cpu-ground.test.ts`

**Interfaces:**
- Consumes: `gripUnder`
- Produces: `isStepDirectionSafe` is exported and takes the walking ball's velocity as a last, optional parameter

- [ ] **Step 1:** Tests: walking at full speed on ice with the sea 4 blocks ahead is unsafe, and 8 blocks ahead is safe; the same on rock is safe at 4. Driving a ball with `isStepDirectionSafe` each tick over snow, then 3 blocks of ice, then sea, leaves it alive and on land.
- [ ] **Step 2:** Run; they fail.
- [ ] **Step 3:** After today's checks at 1, 2 and 2.6 blocks, look on, one block at a time, to `1.9 + v² / (2 * brake)`, where `brake` is the lowest of the ground under the ball and at the checked spots. Normal ground never looks further than today. The brake wait ends as today at 10 ticks once the ball is under 1 block/s, or at 120 ticks.
- [ ] **Step 4:** These and all `cpu-*` tests pass.

### Task 5: Check the whole thing

- [ ] **Step 1:** `npm run build`, and the full test suite.
- [ ] **Step 2:** In the running game on a free port: screenshots of alpine, desert and volcanic maps in 3D and Side View, and of the map maker's block list. Adjust the two colours if they don't stand out.
- [ ] **Step 3:** Walk and take a hit on sand, ice and oil in the running game.
- [ ] **Step 4:** One fresh reviewer reads the whole change; fix what holds up.
