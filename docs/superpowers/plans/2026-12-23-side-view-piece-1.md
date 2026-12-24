# Side View (piece 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Side View match type on thin strip maps (steel girders, spires, arches, floating rocks). Also add four changes that apply in both views: slope-aware bounces, rolling grenades, knocked balls skidding, and repeatable online shot power, plus two HUD aids.

**Architecture:**
- A strip is an ordinary `VoxelGrid` built with a `strip` flag. The grid makes every write and every crater cover the full depth.
- The physics step functions and a projectile spawn helper hold everything on the strip's centre plane.
- A new strip maker draws a 2D land profile and stamps structures from a shared 2D-profile structure set.
- Slope normals, rolling and the `knocked` movement state are shared physics used in both views.
- The server sends strips as a full grid, as Forts already does.

**Tech Stack:** TypeScript, three.js 0.174, Vite 6, vitest 3, a Node `ws` server sharing `src/sim`.

**Spec:** `docs/superpowers/specs/2026-12-23-side-view-and-rope-design.md`. Use the piece 1 section, plus Goals, Anti-goals and "Decided by Claude". Revised after the plan review.

## Global Constraints

**Which view each change applies to:**
- **Side View only (owner's condition):** facing snaps to exactly ±x **only in Side View**. 3D facing keeps today's gradual blend toward the walk direction.
- **Also Side View only:** the plane hold, the x-only CPU loops, the wide downward aim and the action-payload snapping.
- **Both views:**
  - slope-aware bounces and rolling;
  - knocked balls skid, on flat ground too, in every mode including Forts (owner's choice B);
  - repeatable online shot power;
  - the HUD aim angle in degrees and the last-shot power mark.
  - the free targeting camera while a weapon waits for its target (client only).

**Strip maps:**
- Sizes (width × height) are small 192 × 72, medium 256 × 80 and large 352 × 96, all 8 deep.
- `MapSizeId` gains no new keys. Strip sizes come from `getBoardPreset(mode, size)`.

**Steel:**
- `VoxelMaterial.STEEL = 8`.
- It breaks like rock.
- It does not burn.
- It is never charred by a crater rim.
- It is never pruned as a speck.

**Aim and wind:**
- Side View aim runs from −85° to +85°. 3D stays at `AIM_PITCH_MIN` = −45° to `AIM_PITCH_MAX` = +85°.
- Side View wind is a signed x strength with the same maximum, `MAX_WIND_STRENGTH = 10`, and z = 0.

**Online shot power:**
- A client-reported charge is accepted only if it is within 0.08 s of hold time of the server's measurement.
- `CHARGE_DURATION` is 1.1 s, so the window in charge-ratio terms is 0.08 / 1.1.
- Local play is unchanged.

**Setup:**
- Fog defaults to off in Side View.
- Side View can't be combined with a custom map.
- Forts options are hidden in Side View.

**UI text:**
- The mode name is "Side View". The existing modes are labelled "Classic Skirmish" and "Forts Siege".
- The style names are "Random" (the default), "Spire field", "Construction site" and "Cavern".
- No Worms Armageddon names, art, sounds, levels or menus anywhere.

**Server authority:**
- Every rule lives in `src/sim` and runs the same on the server and in local play.
- In Side View the server ignores client z movement, client yaw, and off-plane yaws or targets in action payloads.

**Performance:**
- No 3D frame-rate drop.
- CPU planning time per turn stays within today's range (12–28 ms; worst tick ≤ 37 ms) in 3D and in Side View. This is measured in Task 21, not in unit tests.

**Tests:**
- Floating-point plane checks use `Math.abs(v - expected) < 1e-9`.
- Every randomised test uses fixed seeds.
- Run `npx vitest run <file> --testTimeout=60000`.
- Re-run these timing-sensitive files alone: country-composer, country-shapes, map-sizes, polygon-rasterizer.
- The typecheck command is `npm run typecheck`. It covers the test files too.

**Process:**
- **Ports:** never use 8787 (the live LAN game). Check servers use 8791, `HOST=127.0.0.1` and a scratch `DATA_DIR`.
- **Commits:** commit at the end of each task with the trailer `Co-Authored-By: <your model name> <noreply@anthropic.com>`.
- **Never** `git stash`. **Never** dispatch subagents.
- **Backlog:** edit `backlog/tasks/` files by hand. The backlog CLI rewrites `config.yml`.

## Review Focus

1. **A ball knocked or skidding off the end of a strip drowns**, as in 3D. Both strip ends are open sea. Test in Task 10.
2. **A player who reconnects mid-match in Side View** gets the strip with its steel, the strip flag and the plane hold. Test in Task 12.
3. **In a 3D match, a quick tap of the opposite direction still turns facing gradually**, exactly as today's formula. This is the owner's condition. Test in Task 8.
4. **Side View with fog on** hides out-of-range enemies' positions, while every ball's name still shows in the team panel. Test in Task 12.
5. **Sudden-death water rising in Side View** drowns balls on low ground without crashing the match. Test in Task 11.

---

### Task 1: Steel block and the wider block encoding

**Files:**
- Modify:
  - `src/sim/game/Types.ts`: the `VoxelMaterial` enum.
  - `src/sim/voxel/VoxelGrid.ts`: the `carveCrater` rim and prune.
  - `src/sim/editor/CustomMapFormat.ts`: `encodeVoxelsRle` at 344 and `decodeVoxelsRle` at 379.
  - `src/render/VoxelMesher.ts`: the four biome palettes at 179–214.
  - `src/render/EditorRenderer.ts` and `src/ui/EditorOverlay.ts`: their colour maps, only if they are typed over every material. Do **not** add steel to the editor swatch list; that is piece 4.
- Test: `tests/sim/custom-map-format.test.ts`, `tests/sim/voxel-grid.test.ts`, `tests/sim/hazard-system.test.ts`

**Interfaces:**
- Produces:
  - `VoxelMaterial.STEEL = 8`.
  - `MAX_VOXEL_MATERIAL = VoxelMaterial.STEEL`, exported from `Types.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `encodeVoxelsRle/decodeVoxelsRle round-trips steel runs of length 1, 17 and 3000 mixed with rock`. The decoded bytes equal the input. Include an all-steel buffer of 1000 single-length runs alternating with rock, which tests the buffer size.
  - `decodes an encoding made before steel existed`. A fixed byte array from today's encoder (short runs plus a long `ROCK` run) decodes to the same voxels.
  - `rejects material above MAX_VOXEL_MATERIAL`: the decoder returns `null`.
  - `carveCrater never chars or prunes steel`.
    - A 1-thick steel beam just outside a blast radius stays `STEEL`.
    - A lone steel block left with one neighbour stays.
    - Rock in the same spots is charred or pruned, as today.
  - `steel does not burn`. A fire burst over steel leaves it `STEEL`.
- [ ] **Step 2: Run the tests and see them fail.** Expected: FAIL (`STEEL` undefined).
- [ ] **Step 3: Implement.**
  - **Encoder buffer:** size it for the worst case of `3 * n` bytes. Today's `new Uint8Array(n)` silently drops writes.
  - **Materials 0–7:** keep today's short and long runs.
  - **Materials ≥ 8:** always write long runs, with header `0x80 | mat`.
  - **Run matching:** compare the full byte.
  - **Decoder:** read the long-run material as `header & 0x7F`, and reject `mat > MAX_VOXEL_MATERIAL`.
  - **`carveCrater`:** steel skips the char rim and the prune, in both modes.
  - **Palettes:** give steel a cool grey-blue in each biome palette. The exact shade is the builder's call.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck` (no errors).
- [ ] **Step 5: Commit** `feat(voxel): steel block; block encoding carries materials above 7`.

### Task 2: Strip grid, the same at every z

**Files:**
- Modify: `src/sim/voxel/VoxelGrid.ts`. That is the constructor at 22, `set` at 124, `countSolidNeighbors` at ~158, `carveCrater` at 176 and `clone` at ~322.
- Test: `tests/sim/voxel-grid.test.ts`, `tests/sim/bridge-builder.test.ts`

**Interfaces:**
- Consumes: Task 1's `STEEL`.
- Produces:
  - `new VoxelGrid(sizeX, sizeY, sizeZ, options?: { strip?: boolean })`.
  - `readonly strip: boolean`.
  - `readonly planeZ: number`, equal to `sizeZ / 2`.
  - `clone()` keeps both.
  - Every later task reads `grid.strip` to mean "Side View".

- [ ] **Step 1: Write the failing tests.**
  - `strip set() writes the whole depth`. On `new VoxelGrid(32, 16, 8, { strip: true })`, `set(5, 3, 0, ROCK)` makes `get(5, 3, z) === ROCK` for z = 0..7.
  - `strip carveCrater carves a circle through the full depth`. After a radius-2 blast at `(16, 8, planeZ)` in solid rock, every z slice is identical, and `(17.9, 8, 0)` is air. In a non-strip grid, that z = 0 point stays solid.
  - `strip grids stay the same at every z`. Run 30 seeded blasts of radius 1–5, a `HazardSystem` fire burst and a `BridgeBuilder` girder. Then every z slice equals slice 0.
  - `clone keeps the strip flag`.
  - **Non-strip grids:** today's `carveCrater` tests pass untouched.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** When `strip` is set:
  - `set()` writes every z in the column;
  - `carveCrater` loops z over `0..sizeZ-1`, using `d = Math.hypot(dx, dy)`;
  - `countSolidNeighbors` counts only the four x–y neighbours.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(voxel): strip grids stay the same at every depth`.

### Task 3: The shared structure set

**Files:**
- Create: `src/sim/voxel/Structures.ts`
- Test: `tests/sim/structures.test.ts`

**Interfaces:**
- Consumes:
  - `VoxelGrid` with `strip` (Task 2), and `VoxelMaterial.STEEL`.
  - `createRng` from `src/sim/voxel/Prng.ts`.
  - `type Rng` from `src/sim/game/HazardSystem.ts:12`.
- Produces:
  - **Types:**
    - `type StructureKind = 'spire' | 'arch' | 'overhang' | 'floating' | 'girder'`.
    - `type GirderShape = 'tower' | 'crane' | 'scaffold' | 'bridge'`.
    - `interface Profile2D { width: number; height: number; cells: Uint8Array }`. Cells are row-major, `cells[y * width + x]`, with y up. 0 means air.
  - **Profile makers.** None of them ever returns an empty profile.
    - `spireProfile(rng: Rng, height: number): Profile2D`
    - `archProfile(rng: Rng, span: number, height: number): Profile2D`
    - `overhangProfile(rng: Rng, reach: number, facing: 1 | -1): Profile2D`
    - `floatingProfile(rng: Rng, width: number): Profile2D`
    - `girderProfile(rng: Rng, shape: GirderShape, width: number, height: number): Profile2D`
  - **`stampProfile(grid: VoxelGrid, p: Profile2D, originX: number, originY: number, z?: number): void`.** It writes non-air cells with `grid.set`. In a strip, `z` is ignored.
  - **`interface PlacedStructure { kind: StructureKind; x0: number; y0: number; width: number; height: number }`.**
  - **`placeStructures(grid: VoxelGrid, rng: Rng, mix: Partial<Record<StructureKind, number>>, opts: { waterLevel: number; groundY: (x: number) => number; keepClearX?: Array<[number, number]> }): PlacedStructure[]`.**
  - **Note for piece 4:** it will extrude or revolve these profiles, so keep them free of strip assumptions.

- [ ] **Step 1: Write the failing tests.**
  - **Profile makers:** each returns a non-empty, in-bounds profile, for 20 seeds each.
  - **Girder profiles**, for all four shapes:
    - only `STEEL` cells;
    - beams 1 cell thick;
    - at least 30% of the bounding box is air.
  - **Arches:** at least 5 air cells under the middle of the span.
  - **`stampProfile`** on a strip writes the full depth.
  - **`placeStructures`.** Run 20 seeds on a 256 × 80 × 8 strip, with flat ground at y = 20, water at 7 and `keepClearX` `[[0, 11], [244, 255]]`:
    - every box is inside the grid, above `waterLevel`, and outside `keepClearX`;
    - no two boxes overlap;
    - nothing solid sits at y ≥ `sizeY − 2`;
    - at least 85% of the ground columns keep 3 air blocks above the ground;
    - every kind requested with a count ≥ 1 appears.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement** the profiles and the placement. Shapes and noise are the builder's call. Placement does rejection sampling over x, anchored on `groundY(x)`.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(voxel): shared structure set (spires, arches, overhangs, floating rocks, girders)`.

### Task 4: The strip maker and its styles

**Files:**
- Create: `src/sim/voxel/StripGenerator.ts`
- Modify: `src/sim/game/Types.ts`, and `src/sim/voxel/IslandGenerator.ts` only to export `pickVoxelMaterial` if needed.
- Test: `tests/sim/strip-generator.test.ts`

**Interfaces:**
- Consumes: Task 3.
- Produces:
  - **In `Types.ts`:**
    - `type StripStyleId = 'spires' | 'construction' | 'cavern'`.
    - `type StripStyleChoice = StripStyleId | 'random'`.
    - `STRIP_STYLE_LABELS: Record<StripStyleChoice, string>`, exactly: `random: 'Random'`, `spires: 'Spire field'`, `construction: 'Construction site'`, `cavern: 'Cavern'`.
  - **`STRIP_SEA_MARGIN = 12`.**
  - **`resolveStripStyle(choice: StripStyleChoice | undefined, seed: string): StripStyleId`.** Deterministic; `undefined` means `'random'`.
  - **`generateStrip(grid: VoxelGrid, opts: { seed: string; style: StripStyleId; biome: BiomeId; waterLevel: number }): { structures: PlacedStructure[] }`.** It requires `grid.strip`.

- [ ] **Step 1: Write the failing tests**, for every size × style × 3 seeds.
  - **Grid shape:** identical at every z.
  - **Seeds:**
    - the same seed and style give equal `rawData()`;
    - different seeds differ.
  - **Structures:**
    - every style places every `StructureKind`;
    - `construction` places at least 4 girders.
  - **Land and sea:**
    - land rises above the water;
    - the first and last `STRIP_SEA_MARGIN` columns have nothing solid above `waterLevel`;
    - nothing solid sits at y ≥ `sizeY − 2`.
  - **Cavern:** a solid roof over at least 40% of the land columns, with a walkable air pocket of at least 4 blocks under it.
  - **`resolveStripStyle`:**
    - stable for a given seed;
    - covers all three styles over 60 seeds.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **Land:** draw a per-style height profile `h(x)`.
  - **Caves:** carve them with 2D noise.
  - **Materials:** fill with the biome's materials.
  - **Structures:** call `placeStructures` with a per-style mix, and `keepClearX` set to both sea margins.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(voxel): strip maker with spire field, construction site and cavern styles`.

### Task 5: Floors and strip spawns

**Files:**
- Modify: `src/sim/voxel/VoxelGrid.ts`, `src/sim/voxel/SpawnValidator.ts` (92–170)
- Test: `tests/sim/strip-spawns.test.ts`

**Interfaces:**
- Consumes: Task 4.
- Produces:
  - **`VoxelGrid.floorBelow(x: number, y: number, z: number): number`.** It returns the highest solid y at or below `floor(y)` that has air directly above it, or −1 if there is none.
  - **`findSpawnPoints` handles `grid.strip` internally**, and returns `z === grid.planeZ` in strips. Its callers don't change.

- [ ] **Step 1: Write the failing tests.**
  - **`floorBelow`:**
    - With an islet at y = 40 and ground at y = 12, `floorBelow(x, 30, z) === 12` and `floorBelow(x, 45, z) === 40`.
    - With nothing below, it returns −1.
  - **Strip spawns**, for every size × style × 3 seeds, asking for 24:
    - it returns 24 points;
    - each has `z === planeZ`;
    - each has a solid floor, 4 air blocks of head room, and `y ≥ waterLevel + 2`;
    - each is at least `max(8, round(sizeX × 0.065))` from both x ends.
  - **Caves and decks:** a hand-built strip whose only dry spots are a sealed-roof cave and a girder deck gets spawns in both.
  - **3D spawns:** unchanged for a fixed seed.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** When `grid.strip` is set, scan:
  - x within the x margin only;
  - at `z = Math.floor(planeZ)`;
  - every y with a solid block and head room;
  - with a 3-wide footprint in x.

  Keep farthest-first. Return `z = planeZ`.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(voxel): floor-aware spawns on strips`.

### Task 6: Side View in the sim

**Files:**
- Modify:
  - `src/sim/game/Types.ts`.
  - `src/sim/game/MatchEngine.ts`: the constructor at ~462–620 (including `resolvedCountryMap` at 470), `fallbackSpawnPoint` at 931, `rollWind` at 938 and `spawnParachuteCrate` at ~4142.
- Test: `tests/sim/side-view-match.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 4 and 5.
- Produces:
  - `GameMode = 'classic' | 'forts' | 'side'`.
  - `MatchConfig.stripStyle?: StripStyleChoice`.
  - **`STRIP_SIZE_PRESETS: Record<MapSizeId, MapSizePreset>`.** Sizes come from the Global Constraints.
    - Water levels: 6, 7, 8.
    - Fog vision scales: 1.0, 1.15, 1.3.
    - Orbit distances: placeholders until Task 16.
  - **`getBoardPreset(mode: GameMode | undefined, size?: MapSizeId): MapSizePreset`.**
  - **`MatchEngine.stripStyle: StripStyleId | null`.**

- [ ] **Step 1: Write the failing tests.**
  - **A side match builds a strip.** With `gameMode: 'side', mapSize: 'medium'`:
    - `engine.grid.strip === true`, and the grid is 256 × 80 × 8;
    - `engine.stripStyle` is set;
    - every unit's `pos.z === planeZ`.
  - **The strip comes from the engine.** A non-strip `existingGrid` passed with `gameMode: 'side'` is ignored.
  - **Side wind blows along x.** Over 200 rolls:
    - `wind.z === 0` and `|wind.x| ≤ 10`;
    - both signs occur;
    - the mean `|wind.x|` is within 15% of the mean 3D strength for the same rng.
  - **Crates in Side View** start in open sky. On a cavern strip, over 30 crate drops, the start point is never inside solid, and every crate lands on a floor.
  - **The same seed and style give the same strip.**
  - **Classic and Forts are unchanged.** Hash the grids and spawns for fixed seeds **before** changing code, and assert the hashes after.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The constructor's `'side'` branch:**
    - builds `new VoxelGrid(sx, sy, sz, { strip: true })`;
    - calls `generateStrip` with `resolveStripStyle(config.stripStyle, config.seed)`;
    - sets no country map and `countryOwnerMask = null`;
    - takes the water level from `getBoardPreset`.
  - **`getBoardPreset`** replaces `getMapSizePreset` in `MatchEngine`.
  - **`fallbackSpawnPoint`** uses `planeZ` on strips.
  - **`rollWind` on strips:** `x = sign × strength`, with `z = 0` and a matching `angle`.
  - **`spawnParachuteCrate` on strips** picks spots whose column is open to the sky (`getSurfaceY(x, z)` equals the spot's floor).
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(match): Side View match type builds a strip with left/right wind`.

### Task 7: The centre plane (Side View only)

**Files:**
- Create: `src/sim/game/StripPlane.ts`
- Modify:
  - `src/sim/physics/PhysicsStepper.ts`: `stepUnitMovement` at 243, `stepProjectile` at 430 and `stepFallingObject` at 568.
  - `src/sim/game/MatchEngine.ts`: route all 7 `projectiles.push` sites through one spawn helper, and the cluster split at ~4590.
  - `src/sim/game/HazardSystem.ts`: `spawnFireBurst` at 111, `stepFireEmbers` at 224, and the ember push at ~385.
  - `src/sim/game/CritterSystem.ts`: `stepGroundCritter` at 691, `stepFlyingHussar` at 834, `stepFalcon` at 918, and steering in `applyControlInput` at 454.
  - `src/sim/game/DisasterSystem.ts`: the obelisk fall direction (`beginBombDive` ~559, `stepObelisk`), and any random XZ spawn or target point.
- Test: `tests/sim/strip-plane.test.ts`

**Interfaces:**
- Consumes: `grid.strip` and `grid.planeZ` (Task 2), and the side match (Task 6).
- Produces:
  - `holdOnPlane(grid: VoxelGrid, pos: Vec3, vel: Vec3): void`. If the grid is a strip, it sets `pos.z = grid.planeZ` and `vel.z = 0`.
  - `planarDir(grid: VoxelGrid, dir: Vec3): Vec3`. If the grid is a strip, it zeroes z and renormalises. A zero vector falls back to +x, or −x when `dir.x < 0`.
  - `snapYawToPlane(yaw: number): number`. It returns `Math.PI / 2` when `Math.sin(yaw) ≥ 0`, and `−Math.PI / 2` otherwise.
  - `MatchEngine.addProjectile(p: ProjectileState): void`, the single spawn path. It calls `holdOnPlane`.

- [ ] **Step 1: Write the failing test: everything stays on the plane.**
  - **Setup:** a scripted 6-turn side match. Give ammo directly, then fire a bazooka, a grenade, a cluster, a napalm strike and a molotov, release a walker critter and a hussar, and drop a crate.
  - **After every tick:** every unit, projectile (including the spawn tick), critter, ember, cluster fragment, crate and mine has `|pos.z − planeZ| < 1e-9` and `|vel.z| < 1e-9`.
- [ ] **Step 2: Run the test and see it fail.**
- [ ] **Step 3: Implement.**
  - **The plane hold** goes inside the three step functions and the spawn helper. Critter and ember steps call `holdOnPlane`.
  - **Effects that spread in a full circle** (bursts, fragments, obelisk fall, critter steering) use `planarDir`.
  - **3D paths are untouched.**
- [ ] **Step 4: Run the tests and see them pass.** Then run `tests/sim/critter-system.test.ts`, `tests/sim/hazard-system.test.ts`, `tests/sim/disaster-system.test.ts` and `tests/sim/match-engine.test.ts` (3D unchanged), and `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(match): Side View holds everything on the strip's centre plane`.

### Task 8: Facing, aim and action payloads (Side View only)

**Files:**
- Modify:
  - `src/sim/game/Types.ts`.
  - `src/sim/game/MatchEngine.ts`:
    - `step` at 1846;
    - `setActiveAim` at 1831;
    - `applyUnitLookAndHeading` at 2065;
    - `fireAirstrike` / `fireNapalmStrike` at ~1384–1474;
    - the blowtorch steer at ~2752–2759;
    - the `place_bridge`, teleport and homing-target handlers;
    - every `AIM_PITCH_MIN` use.
  - `src/sim/ai/CpuPlanner.ts`: the `AIM_PITCH_MIN` uses only (2160, 3397, 3461, 3529, 3609, 4326, 4754, 5024, 5036).
  - `src/net/RemoteMatchView.ts`: the aim prediction at ~471 and ~702.
- Test: `tests/sim/side-facing.test.ts`

**Interfaces:**
- Consumes: Task 7's `snapYawToPlane`.
- Produces:
  - `SIDE_AIM_PITCH_MIN = (-85 * Math.PI) / 180` and `aimPitchMinFor(strip: boolean): number`, both in `Types.ts`.
  - In Side View, the engine turns a unit round **only** when walk input changes direction. Yaw deltas are ignored (Task 11 relies on this).

- [ ] **Step 1: Write the failing tests.**
  - **Side facing snaps.**
    - One tick of `moveX: -1` from facing +x makes `yaw === aimYaw === -Math.PI / 2`.
    - `aimDeltaYaw: 0.4` leaves yaw at ±π/2.
  - **3D facing still blends (owner's condition; Review Focus 3).** In a classic match, one tick of `moveX: -1` from yaw π/2 gives exactly today's result: `wrapAngle(y0 + wrapAngle(atan2(-1, 0) - y0) * Math.min(1, 12 * dt))`. It must also satisfy `Math.abs(Math.sin(yaw)) < 0.95`, which shows it didn't snap.
  - **Side aim reaches −85°.**
    - A large negative `aimDeltaPitch` clamps to `SIDE_AIM_PITCH_MIN`.
    - In classic it clamps to `AIM_PITCH_MIN`.
    - The blowtorch keeps its own limit.
  - **The server ignores off-plane input.** A side engine given `moveZ: 1` and `aimYaw: 0.3` keeps `pos.z` on the plane and yaw at ±π/2. Zero `input.moveZ` on entry to `step()` in strips.
  - **Action payloads are snapped.**
    - An airstrike or napalm strike with sweep yaw 0 (along z) sweeps along ±x, and its bombs land at distinct x.
    - `place_bridge` with yaw 0.3 builds along ±x.
    - A teleport or homing target with z = 0 is moved to `planeZ`.
    - The blowtorch ignores `aimDeltaYaw`.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** On strips, inside the methods listed under Files:
  - snap yaw with `snapYawToPlane`;
  - set every target's z to `planeZ`;
  - replace `AIM_PITCH_MIN` with `aimPitchMinFor(grid.strip)` everywhere.

  3D paths are untouched.
- [ ] **Step 4: Run the tests and see them pass.** Then run `tests/sim/match-engine.test.ts`, `tests/sim/wave4-super-weapons.test.ts`, `tests/sim/tunneling-tools.test.ts` and `tests/net/remote-match-view.test.ts`, and `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(match): Side View facing snaps to left/right and payloads stay on the strip; 3D unchanged`.

### Task 9: Ground normal, slope bounces and rolling (both views)

**Files:**
- Create: `src/sim/physics/SurfaceNormal.ts`
- Modify:
  - `src/sim/physics/PhysicsStepper.ts`: the bounce at ~509–536.
  - `src/sim/game/Types.ts`: `ProjectileState`.
  - `src/sim/game/MatchEngine.ts`: the BOUNCE event at ~4408.
- Test: `tests/sim/surface-normal.test.ts`, `tests/sim/rolling.test.ts`

**Interfaces:**
- Produces:
  - `estimateSurfaceNormal(grid: VoxelGrid, point: Vec3, faceNormal: Vec3): Vec3`. It returns a unit vector, with z = 0 in strips.
  - `ProjectileState` gains `rolling?: boolean`, `contactVoxel?: number` and `contactNormal?: Vec3`. `cloneProjectile` (FogFilter.ts:39) spreads these into snapshots, which is harmless.
  - `stepProjectile`'s `bounced` is true only for real bounces, never for rolling ticks.

- [ ] **Step 1: Record the flat-ground baseline, then write the failing tests.**
  - **Before changing any code,** measure where a grenade thrown at 20° and 40% power (fuse 5) comes to rest on flat 3D ground. Put that value in the test as a constant.
  - **`estimateSurfaceNormal`:**
    - flat ground gives `(0, 1, 0)` ±0.05;
    - a wall gives the face normal;
    - staircases give about 45° (1:1), 26.6° (1:2) and 18.4° (1:3), each ±10°;
    - at an inside corner it never points into solid;
    - on a lone block edge it returns a unit vector.
  - **`rolling.test.ts`:**
    - On 1:1, 1:2 and 1:3 staircases, a grenade released at rest 1 block above the slope rolls downhill. Its downhill distance after 2 s satisfies `d(1:1) > d(1:2) > d(1:3) > 0`.
    - The 3D baseline grenade rests within 1.5 blocks of the recorded value.
    - For grenades thrown into an inside corner from 12 angles:
      - at every bounce, outgoing velocity · face normal > 0;
      - none ends inside solid;
      - none gets stuck (speed > 1 for over 3 s without moving 0.5 blocks).
    - On a 1:2 slope, there are no more BOUNCE events than real impacts.
    - In a strip, normals have z = 0.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The estimate** comes from which neighbouring blocks are solid; the method is the builder's call. Fall back to `faceNormal` when it's unclear.
  - **Bounces:**
    - reflect on the estimate only if the reflected velocity still leaves through the hit face; otherwise use `faceNormal`;
    - the nudge always uses `faceNormal`.
  - **Entering a roll:** when the outgoing normal speed falls below a threshold (the builder's call), the grenade starts rolling.
  - **While rolling:**
    - velocity stays in the surface's plane;
    - gravity acts along the slope, and rolling friction slows it;
    - the normal is reused while `contactVoxel` is unchanged;
    - leaving the ground ends rolling.
- [ ] **Step 4: Run the tests and see them pass.** Then run `tests/sim/physics.test.ts` and `tests/sim/cpu-planner.test.ts`, and `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(physics): slope-aware bounces and rolling grenades`.

### Task 10: The knocked state and skidding (both views)

**Files:**
- Modify:
  - `src/sim/game/Types.ts`: `UnitState`, plus the snapshot unit fields wherever `settled` is serialised.
  - `src/sim/physics/PhysicsStepper.ts`: `stepUnitMovement` at ~259–424.
  - `src/sim/physics/Explosion.ts`: ~120.
  - `src/sim/game/MatchEngine.ts`, every knock site:
    - `stepSmg` ~2700;
    - the blowtorch ~2856;
    - `fireSniper` ~3300;
    - `fireShotgun` ~3381;
    - `swingBat` ~3526;
    - `performUppercut` ~3626;
    - `performPoke` ~3696;
    - `performBattleAxe` ~3742.
  - `src/sim/game/HazardSystem.ts`: ~384.
  - `src/sim/game/DisasterSystem.ts`: ~359 and ~484.
- Test: `tests/sim/skidding.test.ts`

**Interfaces:**
- Consumes: Task 9's `estimateSurfaceNormal`, for the ground slope.
- Produces:
  - `UnitState.moveState?: 'normal' | 'knocked'`. Undefined means normal. Piece 2 adds `'roped'`. It is synced in snapshots.
  - `applyKnockback(unit: UnitState, impulse: Vec3): void` in `PhysicsStepper.ts`, the single way to push a unit. It:
    - adds `impulse` to `vel`;
    - clears `grounded`, `settled` and `sleepTimer`;
    - sets `fallStartY`;
    - sets `moveState = 'knocked'`.
  - `SKID_FRICTION_ANGLE_DEG = 24`, so μ = tan 24° ≈ 0.445.

**The model:** a grounded knocked ball decelerates along its skid by `GRAVITY × (μ cos θ − sin θ)` going downhill, and by `GRAVITY × (μ cos θ + sin θ)` going uphill. On flat ground that is about 14.2 blocks/s².

- [ ] **Step 1: Write the failing tests.**
  - **Flat ground:**
    - a horizontal impulse of 14 slides the ball 4–9 blocks before it settles;
    - an impulse of 4 moves it less than 1.2 blocks.
  - **Slopes below the friction angle:** on long staircase slopes of flat, 1:6 and 1:3, the same downhill knock travels increasing distances, and no adjacent pair differs by more than 3×.
  - **Slopes above the friction angle:** on 2:3 and 1:1, a knocked ball slides to the slope's bottom.
  - **The sea:** a knocked ball on a 1:1 slope above the sea slides in and drowns.
  - **Strip ends (Review Focus 1):** in Side View, a ball knocked toward an open-sea end skids off and drowns.
  - **No skid when not knocked:**
    - a jump landing at 9.5 sideways stops as today;
    - a still ball on a 1:1 slope doesn't creep over 5 s;
    - a walking ball on a slope behaves as today.
  - **While knocked,** `moveX` doesn't change velocity until the ball settles. After that, walking works.
  - **RESOLVING** doesn't finish while any unit is knocked and moving.
  - **Every listed knock site sets `knocked`.** One test per site.
  - **Forts too:** a Forts engine applies the same skid (owner's choice B).
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **Routing:** every knock site goes through `applyKnockback`.
  - **Knocked and grounded:**
    - apply the friction model, using the ground normal for θ;
    - ignore walk input;
    - `moveState` returns to `'normal'` where `settled` becomes true.
  - **Everything else is unchanged,** including non-knocked grounded balls.
- [ ] **Step 4: Run the tests and see them pass.**
  - Also run `tests/sim/physics.test.ts`, `tests/sim/forts-match-engine.test.ts` and `tests/sim/full-match-simulation.test.ts`.
  - Run `tests/server/multiplayer-integration.test.ts` alone.
  - Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(physics): knocked balls skid, further down slopes`.

### Task 11: The CPU on strips

**Files:**
- Modify `src/sim/ai/CpuPlanner.ts`:
  - `isTileDryAndSafe` at 418;
  - `hasCliffOrWaterNear` at 453;
  - the loops at 455, 552 and 5095;
  - `getEdgeProximity` at 926 (export it);
  - scouting at ~4500–4530;
  - jitter at ~4316–4327;
  - aim steering at ~4750–4790;
  - the terrain `getSurfaceY` probes.
- Test: `tests/sim/cpu-side-view.test.ts`

**Interfaces:**
- Consumes:
  - `grid.strip` and `grid.floorBelow` (Task 5);
  - `snapYawToPlane` (Task 7);
  - Side View turns units only by walk input (Task 8).
- Produces:
  - `groundYAt(engine: MatchEngine, x: number, z: number, fromY: number): number`, module-local. Strip → `floorBelow(x, fromY, z)`; else → `getSurfaceY(x, z)`.
  - `export function getEdgeProximity(...)`.

- [ ] **Step 1: Write the failing tests.**
  - **The CPU turns round.** A CPU ball facing +x whose only enemy is at −x fires a projectile with `vel.x < 0`.
  - **Full matches.** Run all-CPU 2v2 small-strip matches, three styles × 2 seeds, for 16 turns or until MATCH_OVER:
    - every launched projectile has `|pos.z − planeZ| < 1e-9` and `|vel.z| < 1e-9`;
    - every CPU turn reaches TURN_END without `forceSettleResolving`;
    - no CPU unit drowns during its own ACTING phase unless it was knocked.
  - **Sudden death (Review Focus 5).** With `suddenDeathRound: 1` and the same setup, run 12 turns or until MATCH_OVER. Nothing throws, the water rises, and balls under it drown.
  - **Escaping dynamite.** A CPU ball that just lit dynamite ends its retreat at least 4 blocks away along x.
  - **Edge proximity.** `getEdgeProximity` on the strip's middle land is more than 5.
  - **Over the sea.** On a strip with a girder bridge over the sea, the CPU never walks off the bridge's end (5 seeded turns).
  - **Easy-CPU jitter.** Over 40 identical easy shots with fixed seeds, the Side View standard deviations of pitch and of power are each at least 1.3× the 3D ones.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** In Side View:
  - **Aiming:** send `aimDeltaYaw: 0`. When `snapYawToPlane(plan.aimYaw) !== active.yaw`, send one tick of `moveX = Math.sign(Math.sin(plan.aimYaw))` before aiming.
  - **Direction loops:** use ±x only.
  - **`getEdgeProximity`:** probe along x only.
  - **Terrain probes:** use `groundYAt`, and skip the z-edge checks.
  - **Jitter:** drop yaw jitter, and scale pitch and power jitter by 1.5.

  3D is unchanged.
- [ ] **Step 4: Run the tests and see them pass.** Then run `tests/sim/cpu-planner.test.ts` and `tests/sim/cpu-view.test.ts`, and `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(cpu): the CPU plays Side View strips`.

### Task 12: Side View online (protocol, server, client)

**Files:**
- Modify:
  - `src/net/Protocol.ts`:
    - `VALID_GAME_MODES` at 339;
    - `RoomConfigPatch` at 96;
    - `RoomConfigSummary` at 114;
    - the patch validator at ~650;
    - the config validators at ~1100 and ~1202.
  - `server/GameRoom.ts`:
    - the default at 258;
    - the merge at 797, which turns fog off when the mode becomes `'side'`;
    - `handleSetCustomMap` at ~847;
    - the custom rule at 1184–1206;
    - the builder at 1202–1232;
    - the terrain init at 1282.
  - `src/net/RemoteMatchView.ts`: the RLE branch at ~356, and `getMapSizePreset` at 344 and 369.
- Test: `tests/net/protocol.test.ts`, `tests/net/remote-match-view.test.ts`, `tests/server/multiplayer-integration.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 6, 7 and 8.
- Produces:
  - `RoomConfigPatch.stripStyle?: StripStyleChoice`.
  - `RoomConfigSummary.stripStyle: StripStyleChoice`, defaulting to `'random'`.
  - The server sends `kind: 'rle'` terrain for `'side'`.
  - The client builds its grid with `{ strip: init.config.gameMode === 'side' }`.

- [ ] **Step 1: Write the failing tests.**
  - **Protocol:**
    - the patch accepts `gameMode: 'side'` and each style, and rejects an unknown style;
    - a side match config validates.
  - **RemoteMatchView:** an RLE init with `gameMode: 'side'` gives `grid.strip === true`, with the steel voxels intact.
  - **Integration:**
    - A two-player Side View room:
      - the config and style travel;
      - the init terrain is `rle` and decodes to a strip;
      - a shot changes voxels;
      - both clients' grids stay equal after the deltas.
    - **Reconnect (Review Focus 2):** Player 2 reconnects mid-match and gets a strip grid with steel intact and `grid.strip === true`.
    - **Fog off:** switching a room to Side View turns fog off in the summary.
    - **Custom maps:**
      - selecting a custom map while in Side View is refused;
      - switching to Side View with a custom map selected clears it;
      - a start request combining them is refused.
    - **Fog on (Review Focus 4):** in a fog-on Side View room, the filtered snapshot hides out-of-range enemies, and the team panel data still names every ball.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement,** following how `'forts'` travels today.
  - `GameRoom` sends RLE when `isCustom || gameMode === 'forts' || gameMode === 'side'`.
  - `RemoteMatchView` uses `getBoardPreset(init.config.gameMode, init.config.mapSize)`.
- [ ] **Step 4: Run the tests and see them pass.** Run the server file alone. Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(net): Side View rooms online, strips sent whole`.

### Task 13: Setup screen and local matches

**Files:**
- Modify:
  - `src/ui/SetupOverlay.ts`:
    - `GAME_MODES` at ~97;
    - the mode buttons at ~579–610;
    - visibility at ~1339;
    - the param types at ~46;
    - `getPreviewParams` / `getCurrentConfig` at ~2079–2121;
    - `computePreviewKey` at ~2034.
  - `src/main.ts`:
    - `ensureBoardSize` at ~684, which gains a `gameMode` parameter and uses `getBoardPreset`;
    - `buildPreviewIsland` at ~799–895, which draws the strip in Side View;
    - `startMatch` at ~2220–2330, which routes `'side'` like the Forts branch: the engine builds the grid, then `markAllDirty`, then `previewGrid = engine.grid`.
- Test: the test file that already covers `SetupOverlay` (`tests/ui/ui-overlays.test.ts`, if that is the one).

**Interfaces:**
- Consumes: `GameMode 'side'`, `StripStyleChoice`, `STRIP_STYLE_LABELS`, `getBoardPreset`, `generateStrip`, `resolveStripStyle`.
- Produces: setup params with `gameMode` and `stripStyle`.

- [ ] **Step 1: Write the failing tests.**
  - The mode buttons are "Classic Skirmish", "Forts Siege" and "Side View".
  - Selecting Side View:
    - shows the four style pills, with Random active;
    - hides the 3D map choices and the Forts options;
    - turns fog off, and fog can still be turned back on.
  - Switching back to Classic Skirmish restores the map choices.
  - The params carry `gameMode: 'side'` and `stripStyle`.
  - Selecting Side View clears a selected custom map.
  - `computePreviewKey` differs between classic and side, and between two styles.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement the wiring above.** A local Side View match then starts on a strip.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(ui): Side View in setup with strip styles`.

### Task 14: The online lobby

**Files:**
- Modify:
  - `src/ui/LobbyOverlay.ts`: `GAME_MODES` at 85–88, and the mode buttons at ~1019–1045.
  - `src/main.ts`: the lobby preview at ~1790–1841, and the room patch at ~2826.
- Test: `tests/ui/lobby-overlay.test.ts`

**Interfaces:**
- Consumes: Task 12's patch fields and Task 13's preview code.

- [ ] **Step 1: Write the failing tests.**
  - The lobby shows "Side View".
  - Choosing it sends a patch with `gameMode: 'side'`, shows the style pills and hides the Forts and preset fields.
  - Choosing a style sends `stripStyle`.
  - The lobby preview key changes with the mode and the style.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** The lobby preview draws the strip for Side View.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(ui): Side View in the online lobby`.

### Task 15: Repeatable shot power online (both views)

**Files:**
- Modify:
  - `src/sim/game/Types.ts`: `PlayerInput`.
  - `src/sim/game/MatchEngine.ts`: the charge and release (`CHARGE_DURATION` is at 70).
  - `src/net/Protocol.ts`: `ClientInputPayload` at 255, and its validator.
  - `server/GameRoom.ts`: `handleInput` at ~1363–1386 and `consumeHumanTickInput`.
  - `src/main.ts`: local hold timing for online play. This is new; the online client only copies `chargeRatio` from snapshots (RemoteMatchView.ts:661).
- Test: `tests/sim/match-engine.test.ts`, `tests/net/protocol.test.ts`, `tests/server/multiplayer-integration.test.ts`

**Interfaces:**
- Produces:
  - `releaseCharge?: number` on both `PlayerInput` and `ClientInputPayload`, under the same name. It must be finite and within 0–1, and is sent only on the input where fire goes from held to released.
  - `CHARGE_REPORT_WINDOW_SECONDS = 0.08`, exported from `MatchEngine.ts`.

- [ ] **Step 1: Write the failing tests.**
  - **Engine:**
    - at a server charge of 0.50, a release reporting 0.53 fires at 0.53;
    - a report of 0.62 fires at 0.50;
    - with no report, it fires at the server's charge.
  - **Protocol:** a non-finite or out-of-range `releaseCharge` is rejected or clamped, in the file's existing style.
  - **Server:** a `releaseCharge` followed by another input before the next tick is not lost.
  - **Integration:** a client releasing with `releaseCharge` = the last snapshot's `chargeRatio` + 0.02 fires at that value.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **Client (`main.ts`):** time the fire press and the release with `performance.now()`. Send `releaseCharge = clamp(heldSeconds / 1.1, 0, 1)` on release.
  - **Server (`GameRoom`):** latch the value like `latchedFirePressed`, and clear it in `consumeHumanTickInput`.
  - **Engine:** use the reported charge only within the window.
  - **Local play** is unchanged.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(net): online shots use the client's charge when it matches the server's`.

### Task 16: The side camera and scene

**Files:**
- Modify:
  - `src/render/HybridCamera.ts`: `CameraMode` at 13, `setMode` at 333, `getCameraYaw` at 510 and `update` at 514.
  - `src/render/DioramaScene.ts`:
    - `resizeBoard` at 191, with the style stored in a field so that `setBaseWaterLevel` at 177 keeps it;
    - `buildTabletopFrame` at 261;
    - `buildOcean` at 335;
    - the fog at 82 and 203.
  - `src/sim/game/Types.ts`: the orbit distances in `STRIP_SIZE_PRESETS`.
  - `src/main.ts`: mode wiring, and the per-frame fog range in Side View.
- Test: `tests/render/hybrid-camera.test.ts`

**Interfaces:**
- Produces:
  - `CameraMode` gains `'side'`.
  - `HybridCamera.setSideBoard(sizeX: number, sizeY: number, planeZ: number): void`.
  - In side mode, `getCameraYaw()` returns `Math.PI`. The camera sits on the +z side looking toward −z, so screen-right is +x.
  - `DioramaScene.resizeBoard(sizeX, sizeY, sizeZ, baseWaterLevel?, style: 'tabletop' | 'side' = 'tabletop')`.
  - `DioramaScene.setFogRange(near: number, far: number): void`.

- [ ] **Step 1: Write the failing camera tests.**
  - **Pose:** side mode looks along −z with up +y, and `getCameraYaw() === Math.PI`.
  - **Follow:** the camera follows its target's x.
  - **Zoom:**
    - fully zoomed out, both x ends of the strip are inside the view frustum;
    - zoom-in is limited;
    - the field of view is at most 30°.
  - **Pan:** stays within the strip.
  - **Tabletop:** today's tests pass.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The `'side'` scene:**
    - no tabletop frame;
    - an ocean with a visible front face toward +z;
    - a dark backdrop plane behind the strip at z below 0, render only.
  - **Fog:** in Side View, `main.ts` calls `setFogRange` every frame from the camera distance.
  - **Camera:** Side View uses only the side camera, and calls `setSideBoard` at match start.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(render): side camera and side-on scene`.

### Task 17: Side controls and click targets

**Files:**
- Create: `src/ui/sideControls.ts`
- Modify: `src/main.ts`:
  - input at ~4194–4321;
  - click targets at ~562–573 and ~3798;
  - `isTabletopForcedWeapon` at 268;
  - the girder rotate key.
- Test: `tests/ui/side-controls.test.ts`, `tests/render/countryball-render.test.ts`

**Interfaces:**
- Consumes: `grid.floorBelow` (Task 5).
- Produces:
  - `mapSideViewKeys(held: ReadonlySet<string>): { moveX: -1 | 0 | 1; aimPitchDir: -1 | 0 | 1 }`.
    - `KeyA` and `ArrowLeft` give moveX −1; `KeyD` and `ArrowRight` give +1.
    - `KeyW` and `ArrowUp` give pitch +1; `KeyS` and `ArrowDown` give −1.
  - `clickToPlane(origin: Vec3, dir: Vec3, planeZ: number): Vec3 | null`.

- [ ] **Step 1: Write the failing tests.**
  - **`mapSideViewKeys`:**
    - each key and combinations;
    - opposite keys together give 0;
    - unrelated keys give 0.
  - **`clickToPlane`:**
    - a ray from `(10, 20, 100)` along `(0, 0, −1)` hits `(10, 20, planeZ)`;
    - a ray parallel to the plane gives `null`;
    - a ray pointing away gives `null`.
  - **Drawn turn (regression):** after a unit's yaw snaps from +π/2 to −π/2, `CountryballMesh` moves its drawn yaw gradually over several frames, not in one. CountryballMesh.ts:1616–1623 already eases the drawn yaw.
- [ ] **Step 2: Run the tests and see them fail.** The regression test should already pass.
- [ ] **Step 3: Implement.** In Side View, `main.ts`:
  - **Input:**
    - builds `moveX` and aim pitch from `mapSideViewKeys`, with `moveZ = 0`;
    - uses only the mouse's vertical motion, for pitch;
    - keeps F, Space, G and Q/E.
  - **Click targets:**
    - sets every click target with `clickToPlane`: the strikes, the super strikes, the girder, the homing missile and the falcon;
    - for teleport, uses `clickToPlane`, then `floorBelow`, and sends the point on top of that floor with normal `(0, 1, 0)`. `validateTeleportTarget` requires `normal.y > 0.5` (MatchEngine.ts:1327).
  - **Camera:** never forces the tabletop camera.
  - **Girder:** the rotate key cycles its shapes, with yaw held to ±x.

  3D input is unchanged.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(ui): Side View controls and click targets on the strip`.

### Task 18: Free targeting camera (both views; owner request)

**Files:**
- Create: `src/ui/targetPan.ts`
- Modify:
  - `src/render/HybridCamera.ts`: the re-follow rule at ~575–600, and `panByInput` at 459 (its side-mode mapping).
  - `src/main.ts`:
    - move `isSuperStrikeWeapon` and `isTabletopForcedWeapon` (~255–276) into `targetPan.ts` and import them;
    - the match input at ~4194–4330;
    - the per-frame camera update at ~4438.
- Test: `tests/ui/target-pan.test.ts`, `tests/render/hybrid-camera.test.ts`

**Interfaces:**
- Consumes: Task 16's side camera mode.
- Produces:
  - `isAwaitingTarget(weaponId: WeaponId, homingTarget: Vec3 | null | undefined): boolean`. True for every `isTabletopForcedWeapon` weapon, and for `'homing'` and `'falcon'` while `homingTarget` is unset.
  - `edgePanInput(x: number, y: number, width: number, height: number, margin = 24): { forward: -1 | 0 | 1; right: -1 | 0 | 1 }`. Within `margin` pixels of the left edge gives right −1, the right edge +1, the top edge forward +1, the bottom edge −1.
  - `HybridCamera.setFreeTarget(on: boolean): void`. While on, the camera never re-follows the active ball. Turning it off re-follows on the next update.
  - In side mode, `panByInput(forward, right, dt)` moves the target up/down by `forward` and along +x by `right`, kept within the strip.

- [ ] **Step 1: Write the failing tests.**
  - **`isAwaitingTarget`:**
    - true for airstrike, napalm strike, teleport, girder and a super strike;
    - false for bazooka;
    - for homing and falcon, true without a target and false with one.
  - **`edgePanInput`** on an 800 × 600 screen:
    - `(5, 300)` gives `{ forward: 0, right: -1 }`;
    - `(795, 300)` gives right +1;
    - `(400, 5)` gives forward +1;
    - `(400, 595)` gives forward −1;
    - the centre gives zeros.
  - **The camera:**
    - With `setFreeTarget(true)` and the local player acting, a tabletop camera panned away stays put when the active ball moves 3 blocks. Today it would re-follow after 0.25.
    - After `setFreeTarget(false)`, it follows the ball on the next updates.
    - In side mode, `panByInput(1, 0, 0.5)` raises the target's y, and `panByInput(0, 1, 0.5)` raises its x. Both stay inside the strip.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** In `main.ts`, compute once per frame:

  ```ts
  awaiting = local player's turn && phase === 'ACTING' && isAwaitingTarget(view.selectedWeapon, view.homingTarget)
  ```

  Then call `hybridCamera.setFreeTarget(awaiting)`. Because it runs every frame, the camera goes back to the ball when the target is used, the weapon changes or the turn ends. While `awaiting`:
  - **Walk keys pan the camera.** WASD and the arrow keys go to `panByInput`. In Side View: A/D and ←/→ pan along x, and W/S and ↑/↓ pan up and down.
  - **The ball doesn't walk or aim:** `moveX`, `moveZ` and both aim deltas are 0.
  - **Edge scrolling:** while the pointer is over the canvas, `edgePanInput` from `lastPointerClient` adds to the pan.

  Drag-pan, zoom and click-to-target are unchanged.
- [ ] **Step 4: Run the tests and see them pass.** Then run `tests/render/hybrid-camera.test.ts` in full, and `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(ui): free camera while picking a target`.

### Task 19: HUD aids (both views)

**Files:**
- Modify:
  - `src/sim/game/Types.ts`: `UnitState.lastShotPower?`, plus its snapshot field.
  - `src/sim/game/MatchEngine.ts`: set it when a chargeable weapon fires.
  - `src/ui/MatchHud.ts`: the charge meter at ~1274.
- Test: the existing `MatchHud` test file, and `tests/sim/match-engine.test.ts`

**Interfaces:**
- Produces: `UnitState.lastShotPower?: number` (0–1), synced in snapshots.

- [ ] **Step 1: Write the failing tests.**
  - **`lastShotPower`:**
    - a bazooka fired at charge 0.6 sets the shooter's `lastShotPower` to 0.6;
    - a non-chargeable weapon leaves it unchanged.
  - **Aim angle:** while the local player is aiming, in every camera mode, the HUD shows the angle in whole degrees with a sign (for example "+32°") next to the charge meter.
  - **Last-shot mark:**
    - the HUD draws a mark on the charge meter at the active unit's `lastShotPower`;
    - the mark is hidden when the unit has none.
  - **Side compass (regression).** It needs no code: `dialDeg` at MatchHud.ts:140 with view yaw π, and `main.ts:4665` already passes `getCameraYaw()`.
    - With view yaw π, wind `{x: 5, z: 0}` and wind `{x: −5, z: 0}` give arrow rotations that differ by 180°.
    - The +x one equals the dial's own value for wind pointing to screen-right. The ➜ glyph points right at `rotate(0deg)`.
- [ ] **Step 2: Run the tests and see them fail.** The compass test should already pass.
- [ ] **Step 3: Implement.** Reuse the charge-meter elements and the FPS pitch formatting.
- [ ] **Step 4: Run the tests and see them pass.** Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(hud): aim angle in degrees and a last-shot power mark`.

### Task 20: Backlog

**Files:**
- Create: `backlog/tasks/task-26 - Side-View-match-type.md`
- Modify: `backlog/tasks/task-15 - *.md`

- [ ] **Step 1: Write TASK-26.**
  - **Front matter and sections:** the same as TASK-25, with status Done and labels `gameplay` and `side-view`.
  - **The description** points at the spec and this plan, and says pieces 2–4 follow.
  - **One ticked criterion for each:**
    - setup, lobby and mode;
    - strip maps and styles;
    - structures and steel;
    - floors and spawns;
    - centre plane;
    - facing, which snaps in Side View only;
    - slope bounces and rolling;
    - knocked skid;
    - CPU on strips;
    - online;
    - shot power;
    - side camera and scene;
    - side controls;
    - free targeting camera;
    - HUD aids.
- [ ] **Step 2: Add the owner's playtest checks to TASK-15, unticked.**
  - #15: Side View feel. Walking, aiming, the camera, the sea at the ends.
  - #16: Grenades bounce off slopes and roll downhill; bank shots feel learnable.
  - #17: Knocked balls skid, in 3D and Forts too. Is the balance right?
  - #18: Online shots land where the same local shot does.
  - #19: The aim angle in degrees and the last-shot mark help.
  - #20: Picking a target: the camera moves freely with the keys and screen edges, then returns to the ball.
- [ ] **Step 3: Commit** `chore(backlog): TASK-26 Side View; TASK-15 checks`.

### Task 21: Browser check and timing (run by the controller)

- [ ] **Step 1: Build.** `npm run build` succeeds.
- [ ] **Step 2: Start a check server.** Port 8791, `HOST=127.0.0.1`, a scratch `DATA_DIR`, serving this worktree's `dist-server`. Never port 8787.
- [ ] **Step 3: Check it in headless Playwright.**
  - **Classic Skirmish:** still starts and plays a turn.
  - **A local Side View match on the medium strip:** screenshots show:
    - the sea and the waterline at both ends;
    - no wooden frame;
    - the dark backdrop behind the caves;
    - steel girders;
    - the aim degrees and the last-shot mark.

    The camera follows a shot, and zooming out shows the whole strip.
  - **Targeting:** with an airstrike selected, in Classic and in Side View, the walk keys and the screen edge move the camera away from the ball, and the ball stays put. Switching back to the bazooka returns the camera to the ball.
  - **Online:** a Side View room through the check server starts and shows a strip.
  - **Errors:** no page errors in Classic, Side View or Forts.
  - **Frame rate:** count `requestAnimationFrame` frames over 5 s on a large strip, and compare with Classic large on the same machine.
- [ ] **Step 4: Time the CPU planner.** Run all-CPU 4v4 for 300 s each:
  - Classic with fog on, seeds pp1–pp3;
  - Side View small, all three styles.

  Planning time must be within 12–28 ms per turn, and the worst tick ≤ 37 ms, allowing for host load. Report the numbers.
- [ ] **Step 5: Stop the check server** by its process id, and record the results for the final review.
