# Side View (piece 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Side View match type on thin strip maps (steel girders, spires, arches, floating rocks), plus slope-aware bounces, rolling grenades, knocked balls skidding, repeatable online shot power, and two HUD aids. The physics and HUD changes apply in both views.

**Architecture:**
- A strip is an ordinary `VoxelGrid` built with a `strip` flag. The grid makes every write and every crater cover the full depth, and the physics step functions hold everything on the strip's centre plane.
- A new strip maker draws a 2D land profile and stamps structures from a shared 2D-profile structure set.
- Slope normals, rolling and the `knocked` movement state are shared physics used by both views.
- The server sends strips as a full grid, as Forts already does.

**Tech Stack:** TypeScript, three.js 0.174, Vite 6, vitest 3, Node `ws` server sharing `src/sim`.

**Spec:** `docs/superpowers/specs/2026-12-23-side-view-and-rope-design.md` (piece 1 section, plus Goals, Anti-goals and "Decided by Claude").

## Global Constraints

**Side View only (owner's condition):**
- Facing snaps to exactly ±x **only in Side View**. 3D facing keeps today's gradual blend toward the walk direction.
- Holding things on the centre plane, the x-only CPU loops and the wide downward aim are also Side View only.

**Both views:**
- slope-aware bounces and rolling;
- knocked balls skid, on flat ground too and in every mode including Forts (owner's choice B);
- repeatable online shot power;
- the HUD aim angle in degrees and the last-shot power mark.

**Strip maps:**
- **Sizes:** small 192 × 72, medium 256 × 80, large 352 × 96 (width × height), all 8 deep.
- **`MapSizeId` gains no new keys.** Strip sizes come from `getBoardPreset(mode, size)`.

**Steel:**
- `VoxelMaterial.STEEL = 8`.
- It breaks like rock, does not burn, is never charred by a crater rim and is never pruned as a speck.

**Aim and wind:**
- Side View aim runs from −85° to +85°. 3D stays at `AIM_PITCH_MIN` = −45° to `AIM_PITCH_MAX` = +85°.
- Side View wind is a signed x strength with the same maximum, `MAX_WIND_STRENGTH = 10`, and z = 0.

**Online shot power:**
- A client-reported charge is accepted only within ±0.08 s of hold time of the server's measurement. `CHARGE_DURATION` is 1.1 s, so that is a ratio window of 0.08 / 1.1.
- Local play is unchanged.

**Setup:**
- **Fog defaults to off** in Side View.
- **Side View can't be combined with a custom map.**
- **Forts options are hidden** in Side View.

**UI text:**
- **Mode name:** "Side View".
- **Style names:** "Random" (the default), "Spire field", "Construction site", "Cavern".
- **No Worms Armageddon names, art, sounds, levels or menus** anywhere.

**Architecture:**
- **Server authority:** every rule lives in `src/sim` and runs the same on the server and in local play. The server ignores client z movement and client yaw in Side View.

**Performance:**
- No 3D frame-rate drop.
- CPU planning time per turn stays within today's range (12–28 ms; worst tick ≤ 37 ms) in 3D and Side View. Measured in Task 18.

**Process rules:**
- **Tests:**
  - Run with `npx vitest run <file> --testTimeout=60000`.
  - Re-run timing-sensitive files alone: country-composer, country-shapes, map-sizes, polygon-rasterizer.
  - The typecheck is `npm run typecheck`.
- **Servers:**
  - Never use port 8787, which is the live LAN game.
  - Check servers use port 8791, `HOST=127.0.0.1` and a scratch `DATA_DIR`.
- **Git and workers:**
  - Commit at the end of each task with the trailer `Co-Authored-By: <your model name> <noreply@anthropic.com>`.
  - Never `git stash`.
  - Never dispatch subagents.
- **Backlog:** edit files under `backlog/tasks/` by hand. The backlog CLI rewrites `config.yml`.

## Review Focus

1. **A ball knocked or skidding off the end of a strip drowns**, as in 3D. Both strip ends are open sea. Test in Task 9.
2. **A player who reconnects mid-match in Side View** gets the strip with its steel, the strip flag and the plane hold. Test in Task 11.
3. **In a 3D match**, a quick tap of the opposite direction still leaves facing part-way round, as today. This is the owner's condition. Test in Task 7.
4. **Side View with fog turned on** hides out-of-range enemies' positions, but every ball's name still shows in the team panel. Test in Task 11.
5. **Sudden-death water rising in Side View** drowns balls on low ground and doesn't crash the match. Test in Task 6.

---

### Task 1: Steel block and the wider block encoding

**Files:**
- Modify:
  - `src/sim/game/Types.ts` (the `VoxelMaterial` enum)
  - `src/sim/voxel/VoxelGrid.ts` (`carveCrater` rim and prune)
  - `src/sim/editor/CustomMapFormat.ts` (`encodeVoxelsRle` / `decodeVoxelsRle`)
  - `src/render/VoxelMesher.ts` (four biome palettes)
  - `src/render/EditorRenderer.ts` and `src/ui/EditorOverlay.ts`: colour maps only, if they are typed over every material. Do **not** add steel to the editor swatch list; that is piece 4.
- Test:
  - `tests/sim/custom-map-format.test.ts`
  - `tests/sim/voxel-grid.test.ts`
  - `tests/sim/hazard-system.test.ts`

**Interfaces:**
- Produces:
  - `VoxelMaterial.STEEL = 8`
  - `MAX_VOXEL_MATERIAL = VoxelMaterial.STEEL`, exported from `Types.ts`

- [ ] **Step 1: Write the failing tests**
  - `encodeVoxelsRle/decodeVoxelsRle round-trips steel runs of length 1, 17 and 3000 mixed with rock`: decoded equals the input byte-for-byte.
  - `decodes an encoding made before steel existed`: a fixed byte array from today's encoder (short runs, plus a long run of `ROCK`) decodes to the same voxels.
  - `rejects material above MAX_VOXEL_MATERIAL`: returns `null`.
  - `carveCrater never chars or prunes steel`:
    - a steel beam 1 block thick passing just outside a blast's radius is still `STEEL`, not `CHARRED`;
    - a lone steel block left with one neighbour after a blast is still there;
    - rock in the same spots is charred or pruned as today.
  - `steel does not burn`: a fire burst over steel leaves it `STEEL`. Steel is already absent from the scorch list; this test pins it.
- [ ] **Step 2: Run the tests and see them fail**
  - Run: `npx vitest run tests/sim/custom-map-format.test.ts tests/sim/voxel-grid.test.ts tests/sim/hazard-system.test.ts --testTimeout=60000`
  - Expected: FAIL. `STEEL` is undefined.
- [ ] **Step 3: Implement**
  - **The enum:** add `STEEL = 8` and `MAX_VOXEL_MATERIAL`.
  - **Encoder:** materials 0–7 keep today's short and long runs. Materials ≥ 8 are always written as long runs, with header `0x80 | mat` (bits 0–6 carry the material). Run matching compares the full byte, not `& 0x07`.
  - **Decoder:** reads a long-run material as `header & 0x7F`, and rejects `mat > MAX_VOXEL_MATERIAL`.
  - **`carveCrater`:** steel skips the char rim and the speck prune, in both modes.
  - **Palettes:** add a steel colour to each biome palette. The colour is the builder's call: a cool grey-blue that reads as metal against rock.
- [ ] **Step 4: Run the tests and see them pass.** Same command. Expected: PASS. Then run `npm run typecheck`, expecting no errors.
- [ ] **Step 5: Commit**: `feat(voxel): steel block; block encoding carries materials above 7`

### Task 2: Strip grid: the same at every z

**Files:**
- Modify: `src/sim/voxel/VoxelGrid.ts`
- Test: `tests/sim/voxel-grid.test.ts`, `tests/sim/bridge-builder.test.ts`

**Interfaces:**
- Consumes: Task 1's `STEEL`.
- Produces:
  - `new VoxelGrid(sizeX, sizeY, sizeZ, options?: { strip?: boolean })`
  - `readonly strip: boolean`
  - `readonly planeZ: number`, which is `sizeZ / 2`
  - Every later task reads `grid.strip` to mean "Side View".

- [ ] **Step 1: Write the failing tests**
  - `strip set() writes the whole depth`: on `new VoxelGrid(32, 16, 8, { strip: true })`, `set(5, 3, 0, ROCK)` makes `get(5, 3, z) === ROCK` for every z from 0 to 7.
  - `strip carveCrater carves a circle through the full depth`:
    - after a blast of radius 2 at `(16, 8, planeZ)` in solid rock, every z has the same pattern;
    - `(16 + 1.9, 8, 0)` is air, while in a non-strip grid the same blast leaves z = 0 solid.
  - `strip speck pruning uses x–y neighbours`: after blasts, fire and girders, the grid is identical at every z. The test runs 30 random-seeded blasts of radius 1–5, a fire burst through `HazardSystem` and a `BridgeBuilder` girder, then compares every z slice to slice 0.
  - `non-strip grids are unchanged`: today's `carveCrater` voxel-count test still passes untouched.
- [ ] **Step 2: Run the tests and see them fail.** Expected: FAIL; the options argument doesn't exist.
- [ ] **Step 3: Implement.** When `strip` is true:
  - `set()` writes every z in the column;
  - `carveCrater` loops z over `0..sizeZ-1` and measures `d = Math.hypot(dx, dy)`;
  - `countSolidNeighbors` counts only the four x–y neighbours.

  Non-strip behaviour is unchanged.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(voxel): strip grids stay the same at every depth`

### Task 3: The shared structure set

**Files:**
- Create: `src/sim/voxel/Structures.ts`
- Test: `tests/sim/structures.test.ts`

**Interfaces:**
- Consumes: `VoxelGrid` with `strip` (Task 2), `VoxelMaterial.STEEL`, `createRng`/`Rng` from `src/sim/voxel/Prng.ts`.
- Produces:
  - `type StructureKind = 'spire' | 'arch' | 'overhang' | 'floating' | 'girder'`
  - `type GirderShape = 'tower' | 'crane' | 'scaffold' | 'bridge'`
  - `interface Profile2D { width: number; height: number; cells: Uint8Array }`. The cells are row-major, `cells[y * width + x]`, with y up and 0 meaning air.
  - Profile makers, which never return an empty profile:
    - `spireProfile(rng: Rng, height: number): Profile2D`
    - `archProfile(rng: Rng, span: number, height: number): Profile2D`
    - `overhangProfile(rng: Rng, reach: number, facing: 1 | -1): Profile2D`
    - `floatingProfile(rng: Rng, width: number): Profile2D`
    - `girderProfile(rng: Rng, shape: GirderShape, width: number, height: number): Profile2D`
  - `stampProfile(grid: VoxelGrid, p: Profile2D, originX: number, originY: number, z?: number): void`. It writes the non-air cells with `grid.set`. In a strip, `z` is ignored.
  - `interface PlacedStructure { kind: StructureKind; x0: number; y0: number; width: number; height: number }`
  - `placeStructures(grid: VoxelGrid, rng: Rng, mix: Partial<Record<StructureKind, number>>, opts: { waterLevel: number; groundY: (x: number) => number }): PlacedStructure[]`
- Piece 4 will extrude or revolve these same profiles. Keep profiles free of strip assumptions.

- [ ] **Step 1: Write the failing tests**
  - `each profile maker returns a non-empty profile in bounds`, for 20 seeds each.
  - `girder profiles are steel lattices`:
    - every non-air cell is `STEEL`;
    - beams are 1 cell thick;
    - at least 30% of the bounding box is air, so it's open enough to swing through;
    - all four shapes are covered.
  - `arch leaves room to swing under`: at least 5 air cells under the span's middle, between the span and the profile's bottom row.
  - `stampProfile on a strip writes the full depth`.
  - `placeStructures obeys the rules`, for 20 seeds on a 256 × 80 × 8 strip with a flat ground at y = 20 and water at 7:
    - every structure's box is inside the grid and above `waterLevel`;
    - no two boxes overlap;
    - no solid block is placed at y ≥ `sizeY − 2`;
    - at least 85% of ground columns keep 3 air blocks directly above the ground;
    - every kind requested with count ≥ 1 appears.
- [ ] **Step 2: Run the tests and see them fail.** Expected: FAIL; the module doesn't exist.
- [ ] **Step 3: Implement** the profiles and the placement. Exact shapes and noise are the builder's call. Placement tries random x positions with rejection, and anchors spires, arches and girders on `groundY(x)`.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(voxel): shared structure set (spires, arches, overhangs, floating rocks, girders)`

### Task 4: The strip maker and its styles

**Files:**
- Create: `src/sim/voxel/StripGenerator.ts`
- Modify: `src/sim/game/Types.ts`
- Test: `tests/sim/strip-generator.test.ts`

**Interfaces:**
- Consumes:
  - Task 3's `placeStructures` and `PlacedStructure`;
  - the biome top-material choice in `IslandGenerator.ts`. Export `pickVoxelMaterial` if needed; don't copy it.
- Produces:
  - `type StripStyleId = 'spires' | 'construction' | 'cavern'`
  - `type StripStyleChoice = StripStyleId | 'random'`, in `Types.ts`
  - `STRIP_STYLE_LABELS: Record<StripStyleChoice, string>`, with exactly: `random: 'Random'`, `spires: 'Spire field'`, `construction: 'Construction site'`, `cavern: 'Cavern'`
  - `resolveStripStyle(choice: StripStyleChoice | undefined, seed: string): StripStyleId`. It is deterministic from the seed; `undefined` means `'random'`.
  - `generateStrip(grid: VoxelGrid, opts: { seed: string; style: StripStyleId; biome: BiomeId; waterLevel: number }): { structures: PlacedStructure[] }`. The grid must have `strip: true`.

- [ ] **Step 1: Write the failing tests**, for every size × style × 3 seeds:
  - **Grid shape:** the grid is identical at every z.
  - **Seeds:** the same seed and style give equal `rawData()`, and different seeds differ.
  - **Structures:** every style places every `StructureKind` at least once, and `construction` places at least 4 girders.
  - **Land and sea:**
    - the land rises above the water;
    - the first and last 12 columns have no solid block above `waterLevel`, so both ends are open sea;
    - nothing solid sits at y ≥ `sizeY − 2`.
  - **Caves:** `cavern` has a solid roof over at least 40% of the land columns, with a walkable air pocket of at least 4 blocks under it.
  - **`resolveStripStyle`** is stable for a seed and covers all three styles over 60 seeds.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - Draw a height profile `h(x)` per style: jagged for spires, flatter for construction, a thick mass with a ceiling for cavern.
  - Carve caves and tunnels with 2D noise inside the land.
  - Fill with the biome's materials, then call `placeStructures` with a per-style mix.
  - The mix numbers are the builder's call, within the rules above.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(voxel): strip maker with spire field, construction site and cavern styles`

### Task 5: Floors and strip spawns

**Files:**
- Modify: `src/sim/voxel/VoxelGrid.ts`, `src/sim/voxel/SpawnValidator.ts`
- Test: `tests/sim/strip-spawns.test.ts`

**Interfaces:**
- Consumes: Task 4's `generateStrip`.
- Produces:
  - `VoxelGrid.floorBelow(x: number, y: number, z: number): number`. It returns the highest solid y at or below `floor(y)` that has air directly above it, or −1. This is the floor-aware counterpart to `getSurfaceY`.
  - `findSpawnPoints` handles `grid.strip` internally. Callers don't change.

- [ ] **Step 1: Write the failing tests**
  - `floorBelow`:
    - in a column with an islet at y = 40 and ground at y = 12, `floorBelow(x, 30, z) === 12` and `floorBelow(x, 45, z) === 40`;
    - with nothing below, it returns −1.
  - `strip spawns`, for every size × style × 3 seeds:
    - `findSpawnPoints(grid, 24, water, rng)` returns 24 points;
    - each has `z === grid.planeZ`;
    - each has a solid floor, 4 air blocks of head room, and `y ≥ waterLevel + 2`;
    - each is at least `max(8, round(sizeX × 0.065))` blocks from both x ends.
  - `strip spawns can be in caves and on decks`: a hand-built strip with a sealed-roof cave and a girder deck gets spawns in both when those are the only dry spots.
  - `3D spawns unchanged`: today's spawn results for a fixed 3D seed are identical.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** When `grid.strip` is set, `findSpawnPoints` scans x within the x margin at `z = floor(planeZ)`, and every y with a solid block and head room above. It uses a 3-wide footprint in x only and keeps the farthest-first selection.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(voxel): floor-aware spawns on strips`

### Task 6: Side View in the sim

**Files:**
- Modify:
  - `src/sim/game/Types.ts`
  - `src/sim/game/MatchEngine.ts` (constructor ~462–620, `rollWind` ~938)
  - `src/sim/editor/EditorSession.ts` and `src/sim/editor/EditorHistory.ts`, only if typing forces it. They keep `getMapSizePreset`.
- Test: `tests/sim/side-view-match.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 4 and 5.
- Produces:
  - `GameMode = 'classic' | 'forts' | 'side'`
  - `MatchConfig.stripStyle?: StripStyleChoice`
  - `STRIP_SIZE_PRESETS: Record<MapSizeId, MapSizePreset>`, with sizes from the Global Constraints. Water levels are 6, 7 and 8, and fog vision scales 1.0, 1.15 and 1.3. `maxOrbitDistance` and `setupOrbitDistance` are placeholders that Task 14 sets.
  - `getBoardPreset(mode: GameMode | undefined, size?: MapSizeId): MapSizePreset`, which returns the strip preset for `'side'` and `getMapSizePreset(size)` otherwise.
  - `MatchEngine.stripStyle: StripStyleId | null`

- [ ] **Step 1: Write the failing tests**
  - `a side match builds a strip`:
    - with `gameMode: 'side', mapSize: 'medium'`, `engine.grid.strip === true`, and the grid is 256 × 80 × 8;
    - `engine.stripStyle` is one of the three styles;
    - every unit spawns with `pos.z === grid.planeZ`.
  - `side wind blows along x`: over 200 `rollWind` turns, `wind.z === 0`, `|wind.x| ≤ 10`, both signs occur, and the mean `|wind.x|` is within 15% of the mean 3D strength for the same rng.
  - `the same seed and style gives the same strip`.
  - `classic and forts are unchanged`: grids and spawns for fixed seeds are identical to before. Snapshot a hash before changing the code.
  - `sudden death in Side View`: an all-CPU 2v2 small-strip match with `suddenDeathRound: 1` runs 12 turns without throwing; water rises, and any ball under it drowns. This is Review Focus 5.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The constructor's `'side'` branch:**
    - `new VoxelGrid(sx, sy, sz, { strip: true })`;
    - `generateStrip` with `resolveStripStyle(config.stripStyle, config.seed)`;
    - `countryOwnerMask = null`;
    - the water level from the board preset.
  - **`MatchEngine` uses `getBoardPreset(config.gameMode, config.mapSize)`** where it used `getMapSizePreset`.
  - **`rollWind` when `grid.strip`:** strength and sign from the rng, `x = sign × strength`, `z = 0`, and `angle` consistent with today's convention for ±x.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(match): Side View match type builds a strip with left/right wind`

### Task 7: The centre plane and facing (Side View only)

**Files:**
- Create: `src/sim/game/StripPlane.ts`
- Modify:
  - `src/sim/physics/PhysicsStepper.ts`: `stepUnitMovement`, `stepProjectile`, `stepFallingObject`
  - `src/sim/game/MatchEngine.ts`:
    - `applyUnitLookAndHeading` (~2065);
    - `setActiveAim` (~1831);
    - the cluster split (~4590);
    - every `AIM_PITCH_MIN` use.
  - `src/sim/game/HazardSystem.ts`: `spawnFireBurst`, `stepFireEmbers`, the ember push (~385)
  - `src/sim/game/CritterSystem.ts`:
    - `applyControlInput`;
    - `stepGroundCritter`;
    - `stepFlyingHussar`;
    - `stepFalcon`.
  - `src/sim/game/DisasterSystem.ts`: obelisk fall direction, plus any random XZ spawn or target point
  - `src/sim/ai/CpuPlanner.ts`: `AIM_PITCH_MIN` uses only
  - `src/net/RemoteMatchView.ts`:
    - aim prediction at ~471 and ~702;
    - local aim yaw ignored in Side View.
  - `src/sim/game/Types.ts`
- Test: `tests/sim/strip-plane.test.ts`

**Interfaces:**
- Consumes: `grid.strip` and `grid.planeZ` (Task 2), the side match (Task 6).
- Produces:
  - `holdOnPlane(grid: VoxelGrid, pos: Vec3, vel: Vec3): void`. If `grid.strip`, it sets `pos.z = grid.planeZ` and `vel.z = 0`.
  - `planarDir(grid: VoxelGrid, dir: Vec3): Vec3`. If `grid.strip`, z goes to 0 and the vector is renormalised. A zero result falls back to `+x`, or `−x` if `dir.x < 0`.
  - `snapYawToPlane(yaw: number): number`, which gives `Math.PI / 2` when `Math.sin(yaw) ≥ 0` and `−Math.PI / 2` otherwise.
  - `SIDE_AIM_PITCH_MIN = (-85 * Math.PI) / 180` and `aimPitchMinFor(strip: boolean): number`, both in `Types.ts`.

- [ ] **Step 1: Write the failing tests**
  - `everything stays on the plane`. In a side match, a scripted 6-turn local session fires bazooka, grenade, cluster, napalm strike, molotov, a walker critter and a hussar, and drops a crate. After every tick:
    - every unit, projectile, critter, ember, cluster fragment, crate and mine has `pos.z === planeZ`;
    - every velocity has `z === 0`.
  - `side facing snaps`:
    - with `moveX: -1` for one tick from facing +x, `unit.yaw === -Math.PI / 2` and `aimYaw === -Math.PI / 2`;
    - input `aimDeltaYaw: 0.4` leaves yaw at ±π/2.
  - `3D facing still blends` (owner's condition; Review Focus 3): in a classic match, one tick of `moveX: -1` from yaw +π/2 leaves `unit.yaw` strictly between −π/2 and +π/2, as today.
  - `side aim reaches −85°`: in a side match, `aimDeltaPitch` far negative clamps `aimPitch` to `SIDE_AIM_PITCH_MIN`. In classic it still clamps to `AIM_PITCH_MIN`. Blowtorch keeps its own limit.
  - `the server ignores client z and yaw`: a `ClientInputPayload` with `moveZ: 1` and `aimYaw: 0.3` applied to a side engine leaves z at `planeZ` and yaw at ±π/2.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The plane hold** goes inside the three step functions. Critter and ember steps call `holdOnPlane`.
  - **Full-circle random directions** become `planarDir`: bursts, fragments, obelisk fall, critter steering.
  - **Facing:** in `applyUnitLookAndHeading` and `setActiveAim`, when `this.grid.strip`, yaw = `snapYawToPlane` of the walk direction, or of the current yaw when not walking. Yaw deltas are ignored there.
  - **Aim limit:** replace every `AIM_PITCH_MIN` use with `aimPitchMinFor(grid.strip)`.
  - **3D paths** are untouched.
- [ ] **Step 4: Run the tests and see them pass.** Also run `tests/sim/match-engine.test.ts`, `tests/sim/critter-system.test.ts`, `tests/sim/hazard-system.test.ts` and `tests/sim/disaster-system.test.ts` to confirm 3D is unchanged, then `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(match): Side View holds everything on the strip and snaps facing; 3D unchanged`

### Task 8: Ground normal, slope bounces and rolling (both views)

**Files:**
- Create: `src/sim/physics/SurfaceNormal.ts`
- Modify:
  - `src/sim/physics/PhysicsStepper.ts`: the `stepProjectile` bounce at ~509–536
  - `src/sim/game/Types.ts`: `ProjectileState`
  - `src/sim/game/MatchEngine.ts`: the BOUNCE event at ~4408
- Test: `tests/sim/surface-normal.test.ts`, `tests/sim/rolling.test.ts`

**Interfaces:**
- Produces:
  - `estimateSurfaceNormal(grid: VoxelGrid, point: Vec3, faceNormal: Vec3): Vec3`. It returns a unit vector. In a strip its z is 0.
  - `ProjectileState` gains `rolling?: boolean`, `contactVoxel?: number` (the grid index) and `contactNormal?: Vec3`. Server-side only, not in snapshots.
  - `stepProjectile`'s result keeps `bounced`, which is true only for real bounces and never for rolling ticks.

- [ ] **Step 1: Record today's flat-ground baseline, then write the failing tests**
  - **Before changing code:** measure where a grenade thrown at 20° and 40% power comes to rest on flat 3D ground (fuse 5). Write the value into the test as a constant.
  - **`estimateSurfaceNormal`:**
    - flat ground gives `(0, 1, 0)` within 0.05;
    - a wall gives the face normal;
    - a 1:1 staircase gives about 45° (within 10°);
    - 1:2 gives about 26.6°, and 1:3 about 18.4°;
    - an inside corner where a riser meets the floor never points into solid;
    - a lone block edge gives a unit vector.
  - **`rolling.test.ts`:**
    - **Rolling downhill:** on 1:1, 1:2 and 1:3 staircases, a grenade released at rest one block above the slope rolls downhill. After 2 s its downhill distance is ordered `d(1:1) > d(1:2) > d(1:3) > 0`.
    - **Flat ground:** the 3D baseline grenade rests within 1.5 blocks of the recorded value.
    - **Inside corners:** no grenade thrown into an inside corner from 12 angles ends inside solid, gets stuck (speed > 1 for over 3 s without moving 0.5 blocks), or comes back past its throw point.
    - **Events:** BOUNCE events while rolling down a 1:2 slope number at most the real impacts. That means no event per rolling tick.
    - **Strips:** a strip grenade's normals have z = 0.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The estimate:** from which blocks around the point are solid; neighbourhood and weighting are the builder's call. It falls back to `faceNormal` when unclear.
  - **Bounces:** reflect on the estimate only if the reflected velocity still leaves through the face that was hit; otherwise use `faceNormal`. The nudge always uses `faceNormal`.
  - **Entering a roll:** when the outgoing speed along the normal is below a threshold (the builder's call), enter rolling.
  - **While rolling:**
    - velocity stays in the surface's plane, gravity acts along the slope, and rolling friction slows it;
    - the normal is reused while `contactVoxel` is unchanged;
    - leaving the ground ends rolling.
- [ ] **Step 4: Run the tests and see them pass.** Also run `tests/sim/physics.test.ts` and `tests/sim/cpu-planner.test.ts`, then `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(physics): slope-aware bounces and rolling grenades`

### Task 9: The knocked state and skidding (both views)

**Files:**
- Modify:
  - `src/sim/game/Types.ts`: `UnitState`, and the snapshot unit fields wherever `settled` is serialised
  - `src/sim/physics/PhysicsStepper.ts`: `stepUnitMovement` ~259–424
  - `src/sim/physics/Explosion.ts`: ~112–128
  - `src/sim/game/MatchEngine.ts`: the hitscan and melee knockback at ~2696 and ~3296, the blowtorch push at ~2852, and any other site that adds to a unit's `vel`
  - `src/sim/game/HazardSystem.ts`: the ember push
- Test: `tests/sim/skidding.test.ts`

**Interfaces:**
- Consumes: Task 8's `estimateSurfaceNormal` for ground slope.
- Produces:
  - `UnitState.moveState: 'normal' | 'knocked'`. Piece 2 adds `'roped'`. It is synced in snapshots.
  - `applyKnockback(unit: UnitState, impulse: Vec3): void`, exported from `PhysicsStepper.ts`. It is the single way to push a unit: it adds `impulse` to `vel`, clears `grounded`, `settled` and `sleepTimer`, sets `fallStartY`, and sets `moveState = 'knocked'`.

- [ ] **Step 1: Write the failing tests**
  - **Flat ground:**
    - a horizontal impulse of 14 on flat 3D ground slides the ball 3–7 blocks before it settles;
    - an impulse of 4 moves it less than 1.2 blocks;
    - today both stop within about 0.5 blocks, which the test notes.
  - **Slopes:**
    - the same knock downhill on 1:3, 1:2 and 1:1 slopes gives distances in increasing order;
    - the distances rise smoothly below the friction angle: on long ramps of 0°, 10° and 20°, distances increase and no adjacent pair differs by more than 3×;
    - on 30° and 40° ramps (above the friction angle) the ball slides to the ramp's bottom;
    - a knocked ball on a 1:1 slope above the sea slides into the water and drowns.
  - **Strip ends:** in Side View, a ball knocked toward an open-sea strip end skids off and drowns (Review Focus 1).
  - **Not knocked:**
    - a jump landing at 9.5 sideways stops as today, with no skid;
    - a still ball on a 1:1 slope doesn't creep over 5 s;
    - a walking ball on a slope behaves as today.
  - **While knocked:** `moveX` input doesn't change the ball's velocity until it settles, then walking works again.
  - **The turn waits:** RESOLVING doesn't finish while any unit is knocked and moving.
  - **Every knock site sets `knocked`:** explosion, hitscan, melee, blowtorch and ember push.
  - **Forts too:** a Forts-mode engine applies the same skid (owner's choice B).
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **One knockback path:** route every knockback site through `applyKnockback`.
  - **While grounded and `knocked`:**
    - friction decelerates horizontal speed by about 18 blocks/s² on flat ground (the builder may tune within the test ranges);
    - gravity along the slope from the ground normal adds to the skid;
    - walk input is ignored.
  - **Leaving `knocked`:** `moveState` returns to `'normal'` where `settled` becomes true.
  - **Unchanged:** non-knocked grounded behaviour.
- [ ] **Step 4: Run the tests and see them pass.** Also run `tests/sim/physics.test.ts`, `tests/sim/forts-match-engine.test.ts`, `tests/sim/full-match-simulation.test.ts` and `tests/server/multiplayer-integration.test.ts`, then `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(physics): knocked balls skid, further down slopes`

### Task 10: The CPU on strips

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts`:
  - `isTileDryAndSafe` (418);
  - `hasCliffOrWaterNear` (453);
  - the loops at 455, 552 and 5095;
  - `getEdgeProximity` (926);
  - the scouting loop (~4500–4530);
  - the yaw jitter (~4321);
  - the planner's terrain `getSurfaceY` probes.
- Test: `tests/sim/cpu-side-view.test.ts`

**Interfaces:**
- Consumes: `grid.strip`, `grid.floorBelow` (Task 5), `snapYawToPlane` (Task 7).
- Produces: `groundYAt(engine: MatchEngine, x: number, z: number, fromY: number): number`, a module-local planner helper. On strips it returns `engine.grid.floorBelow(x, fromY, z)`; elsewhere it returns `engine.grid.getSurfaceY(x, z)`.

- [ ] **Step 1: Write the failing tests**
  - **Full matches:** all-CPU 2v2 Side View matches on the small strip, three styles × 2 seeds, capped at 16 turns:
    - every launched projectile starts with `pos.z === planeZ` and `vel.z === 0`;
    - every CPU turn reaches TURN_END before `forceSettleResolving` fires;
    - no CPU unit drowns during its own ACTING phase unless it was knocked.
  - **Dynamite:** a CPU ball that just lit dynamite moves away from it along x; its distance after the retreat is at least 4.
  - **Edges:** `getEdgeProximity` on the strip's middle land is more than 5, so the strip's z edges aren't read as water.
  - **Over the sea:** on a strip with a girder bridge over the sea, the CPU never walks off the bridge's end into the water (5 seeded turns).
  - **Jitter:** easy-CPU shots in Side View still spread. Over 40 identical easy shots from the same rng seeds, the Side View pitch standard deviation is at least 1.6× the 3D one.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** In Side View:
  - the direction loops use only `±x`;
  - `getEdgeProximity` probes along x only;
  - the terrain probes use `groundYAt`;
  - the z-edge checks are skipped;
  - yaw jitter is dropped, the pitch jitter amplitude doubles, and power jitter is unchanged.

  3D paths are unchanged.
- [ ] **Step 4: Run the tests and see them pass.** Also run `tests/sim/cpu-planner.test.ts` and `tests/sim/cpu-view.test.ts`, then `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(cpu): the CPU plays Side View strips`

### Task 11: Side View online

**Files:**
- Modify:
  - `src/net/Protocol.ts`: `VALID_GAME_MODES` (339), `RoomConfigPatch` (96), `RoomConfigSummary` (114), the patch validator (~650), the config validators (~1100 and ~1202)
  - `server/GameRoom.ts`:
    - `configSummary` default (258) and merge (797);
    - the custom-map rule (1184–1206);
    - the match-config builder (1202–1232);
    - the terrain init (1282).
  - `src/net/RemoteMatchView.ts`: the RLE branch (~356) and `getMapSizePreset` at 344 and 369
- Test:
  - `tests/net/protocol.test.ts`
  - `tests/net/remote-match-view.test.ts`
  - `tests/server/multiplayer-integration.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 6 and 7.
- Produces:
  - `RoomConfigPatch.stripStyle?: StripStyleChoice`, and `RoomConfigSummary.stripStyle: StripStyleChoice` with default `'random'`.
  - The server sends `kind: 'rle'` terrain for `'side'`.
  - The client builds its grid with `{ strip: init.config.gameMode === 'side' }`.

- [ ] **Step 1: Write the failing tests**
  - **`tests/net/protocol.test.ts`:**
    - the patch accepts `gameMode: 'side'` and each `stripStyle`;
    - it rejects an unknown style;
    - a match config with `gameMode: 'side'` validates.
  - **`tests/net/remote-match-view.test.ts`:** an RLE init with `gameMode: 'side'` gives `grid.strip === true` and steel voxels intact.
  - **`tests/server/multiplayer-integration.test.ts`:**
    - **A full match:** a two-player Side View room through the real server:
      - the config and style travel;
      - the init terrain is `rle` and decodes to a strip;
      - a shot changes voxels;
      - both clients' grids stay equal after the deltas.
    - **Reconnect (Review Focus 2):** Player 2 disconnects and reconnects mid-match, and gets a strip grid with the steel intact and `grid.strip === true`.
    - **Custom maps:** a room with a custom map selected that switches to Side View has its custom map cleared, and a start request combining them is refused.
    - **Fog (Review Focus 4):** a fog-on Side View room's filtered snapshot hides enemies outside vision range, while the team panel data still names every ball.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement**, following how `'forts'` travels today:
  - in `GameRoom`, `isCustom || gameMode === 'forts' || gameMode === 'side'` sends RLE;
  - `RemoteMatchView` uses `getBoardPreset(init.config.gameMode, init.config.mapSize)`.
- [ ] **Step 4: Run the tests and see them pass.** Run the server file alone. Then `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(net): Side View rooms online, strips sent whole`

### Task 12: Repeatable shot power online (both views)

**Files:**
- Modify:
  - `src/sim/game/Types.ts`: `PlayerInput`
  - `src/sim/game/MatchEngine.ts`: the charge and release in `stepActing`; `CHARGE_DURATION` is at 70
  - `src/net/Protocol.ts`: `ClientInputPayload` (255) and its validator
  - `server/GameRoom.ts`: input mapping
  - `src/main.ts` and/or `src/net/RemoteMatchView.ts`: wherever the client tracks its own charge
- Test: `tests/sim/match-engine.test.ts`, `tests/net/protocol.test.ts`, `tests/server/multiplayer-integration.test.ts`

**Interfaces:**
- Produces:
  - `PlayerInput.reportedCharge?: number` and `ClientInputPayload.releaseCharge?: number`. Both are finite and clamped to 0–1, sent only on the input where fire goes from held to released.
  - `CHARGE_REPORT_WINDOW_SECONDS = 0.08`, exported from `MatchEngine.ts`.

- [ ] **Step 1: Write the failing tests**
  - **Engine, inside the window:** with the server's charge at 0.50, a release reporting 0.53 fires at 0.53, because 0.03 ≤ 0.08 / 1.1.
  - **Engine, outside the window:** a report of 0.62 fires at 0.50.
  - **Engine, no report:** fires at the server's charge, as today.
  - **Protocol:** `releaseCharge` that isn't finite or is outside 0–1 is rejected or clamped, following the file's existing style for numbers.
  - **Integration:** a client releasing at a known local charge fires at that charge when the server's measurement is within the window.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The client:** measures its own hold time, as its charge display already does, and sends `releaseCharge` on release.
  - **The server:** passes it through as `reportedCharge`.
  - **The engine:** uses it only within the window.
  - **Local play** sends nothing and is unchanged.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(net): online shots use the client's charge when it matches the server's`

### Task 13: Setup screen and local matches

**Files:**
- Modify:
  - `src/ui/SetupOverlay.ts`: the mode list (~97), mode buttons (~579–610), visibility rules (~1339), params (~46, ~2087, ~2104)
  - `src/main.ts`: the local config builders (~2238 and ~2332), the setup preview (~2029–2044), the camera distances (~685), and the room patch sending (~2826)
- Test: `tests/ui/ui-overlays.test.ts`, or the file that already covers `SetupOverlay`

**Interfaces:**
- Consumes: `GameMode 'side'`, `StripStyleChoice`, `STRIP_STYLE_LABELS`, `getBoardPreset`, `generateStrip`, `resolveStripStyle`.
- Produces: setup params with `gameMode` and `stripStyle`.

- [ ] **Step 1: Write the failing tests**
  - **The new mode:** the mode buttons include "Side View".
  - **Selecting Side View:**
    - shows the four style pills, with Random active;
    - hides the 3D map choices and the Forts options;
    - turns fog off;
    - fog can still be turned back on.
  - **Leaving Side View:** switching back to Quick Play restores the map choices.
  - **The params:** they carry `gameMode: 'side'` and the chosen `stripStyle`.
  - **Custom maps:** selecting Side View with a custom map selected clears the selection.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The setup screen:** wire the new mode and its pills.
  - **The local config builders** pass `gameMode` and `stripStyle`.
  - **`main.ts`** uses `getBoardPreset` where it used `getMapSizePreset`.
  - **The setup preview** draws the strip for Side View.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(ui): Side View in setup with strip styles`

### Task 14: The side camera and scene

**Files:**
- Modify:
  - `src/render/HybridCamera.ts`: `CameraMode` (13), `setMode` (333), `getCameraYaw` (510), `update` (514)
  - `src/render/DioramaScene.ts`: `resizeBoard` (191), `buildTabletopFrame` (261), `buildOcean` (335), the fog (82, 203)
  - `src/sim/game/Types.ts`: the orbit distances in `STRIP_SIZE_PRESETS`
  - `src/main.ts`: mode wiring
- Test: `tests/render/hybrid-camera.test.ts`

**Interfaces:**
- Produces:
  - `CameraMode` gains `'side'`.
  - `HybridCamera.setSideBoard(sizeX: number, sizeY: number, planeZ: number): void`
  - In side mode, `getCameraYaw()` returns `Math.PI`. The camera sits on the +z side looking toward −z, so screen-right is +x.
  - `DioramaScene.resizeBoard(sizeX, sizeY, sizeZ, baseWaterLevel?, style: 'tabletop' | 'side' = 'tabletop')`
  - `DioramaScene.setFogRange(near: number, far: number): void`

- [ ] **Step 1: Write the failing tests**
  - **Pose:** side mode looks along −z with up +y, and `getCameraYaw() === Math.PI`.
  - **Following:** it follows its target's x while y stays framed.
  - **Zoom:** zooming fully out frames the strip's whole width (both x ends inside the view frustum). Zoom-in is limited.
  - **Field of view:** at most 30°.
  - **Panning:** stays within the strip.
  - **Tabletop:** unchanged; today's tests pass.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **The scene's `'side'` style:**
    - no tabletop frame;
    - the ocean gets a visible front face toward +z, or is deep enough in z;
    - a dark backdrop plane sits behind the strip, at z below 0 (render only).
  - **Fog:** in Side View, `main.ts` sets the scene fog's near and far from the camera distance every frame.
  - **Camera setup:** Side View matches use only the side camera, and `setSideBoard` is called on match start.
  - **The setup preview:** use whatever framing shows the strip.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(render): side camera and side-on scene`

### Task 15: Side controls, click targets and the drawn turn

**Files:**
- Create: `src/ui/sideControls.ts`
- Modify: `src/main.ts`:
  - input at ~4194–4321;
  - click targets at ~562–573 and ~3798;
  - `isTabletopForcedWeapon` (268);
  - the girder rotate key;
  - the unit mesh yaw update.
- Test: `tests/ui/side-controls.test.ts`

**Interfaces:**
- Produces:
  - `mapSideViewKeys(held: ReadonlySet<string>): { moveX: -1 | 0 | 1; aimPitchDir: -1 | 0 | 1 }`. A/←, which is `KeyA` and `ArrowLeft`, gives −1; D/→ gives +1; W/↑ gives pitch +1; S/↓ gives pitch −1.
  - `clickToPlane(origin: Vec3, dir: Vec3, planeZ: number): Vec3 | null`
  - `easeYaw(current: number, target: number, dt: number, rate?: number): number`, with a default rate of 12, matching today's sim blend.

- [ ] **Step 1: Write the failing tests**
  - **`mapSideViewKeys`:**
    - covers each key and combinations;
    - opposite keys together give 0;
    - unrelated keys give 0.
  - **`clickToPlane`:**
    - a ray from `(10, 20, 100)` toward `(0, 0, −1)` hits `(10, 20, planeZ)`;
    - a ray parallel to the plane gives `null`;
    - a ray pointing away gives `null`.
  - **`easeYaw`:**
    - reaches within 0.01 of the target from +π/2 to −π/2 in 0.5 s of 60 Hz steps;
    - never overshoots;
    - takes the short way round.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** In Side View, `main.ts`:
  - **Input:**
    - builds `moveX` and the aim pitch from `mapSideViewKeys`, with `moveZ = 0`;
    - uses the mouse's vertical movement for pitch only;
    - keeps F fire, Space jump, G fuse and Q/E weapons.
  - **Click targets:** sets them from `clickToPlane` for every click-target weapon:
    - the strikes and super strikes;
    - teleport;
    - girder;
    - homing missile;
    - falcon.
  - **Camera:** never forces the tabletop camera.
  - **Girder:** the rotate key cycles its shapes with yaw held to ±x.
  - **Drawn turn:** draws each ball's yaw eased with `easeYaw`. This is render only; the sim yaw already snaps.

  3D input is unchanged.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(ui): Side View controls and click targets on the strip`

### Task 16: HUD aids (both views) and the side compass

**Files:**
- Modify:
  - `src/sim/game/Types.ts`: `UnitState.lastShotPower?`, plus its snapshot field
  - `src/sim/game/MatchEngine.ts`: set it when a chargeable weapon fires
  - `src/ui/MatchHud.ts`: the charge meter at ~1274 and the wind dial
  - `src/main.ts`: `setViewYaw` in Side View
- Test: the existing `MatchHud` test file, plus `tests/sim/match-engine.test.ts`

**Interfaces:**
- Produces: `UnitState.lastShotPower?: number` (0–1), synced in snapshots.

- [ ] **Step 1: Write the failing tests**
  - **Recording the power:**
    - firing a bazooka at charge 0.6 sets the shooter's `lastShotPower` to 0.6;
    - a non-chargeable weapon leaves it unchanged.
  - **The aim angle:** the HUD shows it in whole degrees with a sign (for example "+32°") next to the charge meter while the local player is aiming, in every camera mode.
  - **The last-shot mark:** the HUD draws a mark on the charge meter at `lastShotPower` for the active unit, and hides it when the unit has none.
  - **The side compass:** with the view yaw at `Math.PI`, a wind of `{ x: 5, z: 0 }` points the dial arrow right (90° clockwise from the top), and `{ x: −5, z: 0 }` points it left.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement**, reusing the HUD's existing charge-meter elements and FPS pitch formatting.
- [ ] **Step 4: Run the tests and see them pass**, then run `npm run typecheck`.
- [ ] **Step 5: Commit**: `feat(hud): aim angle in degrees and a last-shot power mark`

### Task 17: Backlog

**Files:**
- Create: `backlog/tasks/task-26 - Side-View-match-type.md`
- Modify: `backlog/tasks/task-15 - *.md`

- [ ] **Step 1: Write TASK-26.** Use the same front matter and sections as TASK-25: status Done, labels `gameplay` and `side-view`. The description points at the spec and this plan, and says pieces 2–4 follow. Add one ticked criterion per spec piece 1 section:
  - setup and mode;
  - strip maps and styles;
  - structures and steel;
  - floors and spawns;
  - centre plane and facing (Side View only);
  - slope bounces and rolling;
  - knocked skid;
  - CPU on strips;
  - online;
  - shot power;
  - side camera and scene;
  - side controls;
  - HUD aids.
- [ ] **Step 2: Add the owner's playtest checks to TASK-15**, unticked:
  - **#15** Side View feel: walking, aiming, the camera, the sea at the ends.
  - **#16** Grenades bounce off slopes and roll downhill; bank shots feel learnable.
  - **#17** Knocked balls skid, in 3D and Forts too: is the balance right?
  - **#18** Online shots land where the same local shot does.
  - **#19** The aim angle in degrees and the last-shot mark help.
- [ ] **Step 3: Commit**: `chore(backlog): TASK-26 Side View; TASK-15 checks`

### Task 18: Browser check and timing (run by the controller)

- [ ] **Step 1: Build.** Run `npm run build`; expect success.
- [ ] **Step 2: Start a check server**: port 8791, `HOST=127.0.0.1`, a scratch `DATA_DIR`, serving this worktree's `dist-server`. Never port 8787.
- [ ] **Step 3: Check in headless Playwright, recording each result:**
  - **Quick Play:** still starts and plays a turn.
  - **A local Side View match, medium strip:**
    - screenshots show the sea and waterline at both ends, no wooden frame, the dark backdrop behind the caves, steel girders, and the aim degrees and last-shot mark;
    - the camera follows a shot;
    - zooming out shows the whole strip.
  - **Page errors:** none in Quick Play, Side View or Forts.
  - **Frame rate:** on a large strip, count `requestAnimationFrame` frames over 5 s, and compare with Quick Play large on the same machine.
- [ ] **Step 4: Time the CPU planner.** Use an all-CPU 4v4 run of 300 s each: classic fog-on (seeds pp1–pp3) and Side View small (three styles). Planning time per turn must be within 12–28 ms, and the worst tick ≤ 37 ms, allowing for host load. Report the numbers.
- [ ] **Step 5: Stop the check server by its process id**, and record the results for the final review.
