# Play Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Six changes to the 3D game:
- terrain shapes show under unexplored fog;
- a slower glide chute;
- a CPU that sees only what its team could see;
- a wind compass that turns with the view;
- a closer default zoom;
- balls 25% smaller.

**Architecture:**
- **Fog:** a terrain-only option in the existing fog shader hook.
- **Fair CPU:** one `Proxy` view of the match, created at the CPU planner's two public entry points, that filters units, mines and crates.
- **Smaller balls:** one `BALL_SCALE` constant, applied where a unit is created (sim) and where its mesh is created (render).
- **Compass:** a heading setter on `MatchHud`, fed from the rendered camera.

**Tech Stack:** TypeScript, three.js, vitest (node env), Node `ws` server sharing `src/sim`.

**Spec:** `docs/superpowers/specs/2026-12-22-play-polish-design.md`

## Global Constraints

**Process**
- No new dependencies.
- Implementers never use `git stash` and never dispatch subagents.
- Commit trailer: `Co-Authored-By: Claude <Opus|Sonnet> 5.5 <noreply@anthropic.com>`, naming the model that wrote the commit.

**Tests**
- Run tests with `--testTimeout=60000`. The host is heavily loaded: re-run a timing failure's file alone before calling it real.
- Known timing-sensitive files: country-composer, country-shapes, map-sizes, polygon-rasterizer.
- Never start a server on port 8787. Manual servers use 8791, `HOST=127.0.0.1` and a scratch `DATA_DIR`.

**Pinned values**
- Glide chute top fall speed: **2.5**. It was 4.5.
- Tabletop default camera distance: **24**. It was 72.
- Default minimum camera distance: **16**, in both `HybridCamera` `MIN_DISTANCE` and `main.ts` `DEFAULT_MIN_CAMERA_DIST`. It was 22. The editor's 14 is unchanged.
- `BALL_SCALE = 0.75`. `UNIT_COLLISION_RADIUS = 0.9` (1.2 × 0.75).
- Unit capsule radius and height = the nation's value × 0.75, rounded to 3 decimals.
- Unexplored terrain colour: `vec3(0.11, 0.14, 0.19) * (1.0 + 1.6 * faceShade)`, with `faceShade = max(n.y, 0.0) * 1.0 + abs(n.x) * 0.6 + abs(n.z) * 0.45` on the world-space normal. Only the terrain material gets this. Ocean and underwater keep the plain mist `vec3(0.11, 0.14, 0.19)`.

**Fog rules for the CPU**
- With fog off, the CPU's view is the real match.
- With fog on, the view contains:
  - its own team's units, unchanged;
  - enemies visible now, as the real objects;
  - remembered enemies as copies at their remembered position, with the remembered HP;
  - mines and crates only where `fog.isPointVisible(team, pos)`.

**Code rules**
- Sim changes ship to client and server together. The server's CPU and physics use `src/sim`.
- Remove nothing outside each task's scope.

## Review Focus

1. **Stored objects:** a CPU code path that stores a unit object or the engine between ticks would hold stale or real objects. The planner must key on unit ids (`targetUnitId` already does).
2. **The CPU view:**
   - Writes through it reach the real match. Example: `engine.fuseSeconds = …` in `tickAiming`.
   - Methods called on it see filtered units. Example: `getActiveUnit()` still finds the CPU's own ball.
3. **Smaller balls:** everything drawn relative to a ball lines up. That covers the nameplate, ground ring, active diamond, poison indicator, speech bubble and the FPS eye. Balls don't sink into the ground or hover after spawning.
4. **Compass:**
   - A camera looking almost straight down keeps the last heading.
   - After orbiting in Tabletop, the dial matches the screen.
5. **Fog outlines:**
   - The terrain cutaway still works with outlines on.
   - Explored-but-not-visible terrain looks as before.

---

### Task 1: Slower glide chute; closer default zoom

**Files:**
- Modify: `src/sim/game/MatchEngine.ts:168` (`PARACHUTE_MAX_FALL_SPEED`)
- Modify: `src/render/HybridCamera.ts:27-28` (`DEFAULT_DISTANCE`, `MIN_DISTANCE`)
- Modify: `src/main.ts:104` (`DEFAULT_MIN_CAMERA_DIST`)
- Test: `tests/sim/wave3-utilities.test.ts` (~266-300), `tests/render/hybrid-camera.test.ts` (~677-695)

**Interfaces:** none new.

- [ ] **Step 1: Update the tests to the new values**
  - In the parachute test that asserts `active.vel.y` is `toBeGreaterThanOrEqual(-4.51)` (~284), assert `>= -2.51`.
  - In the same `describe`, add: `'a gliding ball never falls faster than 2.5 blocks a second'`.
    - Set up: arm the chute and drop off a high cliff, like the auto-deploy test (~211).
    - Step 120 times at `FIXED_DT` while it glides.
    - Each step: assert `active.vel.y >= -2.5 - 1e-9`.
    - At least one step: assert `active.vel.y < -2.4`, so it really reaches the cap.
  - In `'resetOrbit restores default tabletop framing…'`: expect distance `toBeCloseTo(24, 1)` and `elev = Math.asin((cam.position.y - 15) / 24)` `toBeCloseTo(0.58, 2)`.
  - Add `'the default minimum zoom lets the camera come to 16'`:
    - `new HybridCamera()`, `recenter`, `zoom(-500)`, `update`.
    - Camera distance to the target is `toBeCloseTo(16, 1)` on a flat grid with no terrain in the way.
    - Use the same grid helper as the neighbouring tests.
- [ ] **Step 2: Run the tests and see them fail**
  - Run: `npx vitest run tests/sim/wave3-utilities.test.ts tests/render/hybrid-camera.test.ts --testTimeout=60000`
  - Expected: the changed and new tests FAIL (4.5 vs 2.5; 72 vs 24; 22 vs 16).
- [ ] **Step 3: Implement**
  - `PARACHUTE_MAX_FALL_SPEED = 2.5`.
  - `DEFAULT_DISTANCE = 24`.
  - `MIN_DISTANCE = 16`.
  - `DEFAULT_MIN_CAMERA_DIST = 16`.
- [ ] **Step 4: Run the tests and see them pass**
  - Same command as step 2.
  - Then: `npx vitest run tests/render tests/sim/wave3-utilities.test.ts --testTimeout=60000` (any other test that pinned 72 or 22 must now read 24 or 16).
- [ ] **Step 5: Commit**: `feat(match): slower glide chute; matches open zoomed in`

### Task 2: Wind compass turns with the view

**Files:**
- Modify: `src/ui/MatchHud.ts` (wind dial ~430-445, update ~1104-1111, `formatWindDirection` ~173)
- Modify: `src/style.css` (`.hud-wind-dial::before` ~1286; add `.hud-wind-north`)
- Modify: `src/main.ts` (just before `matchHud.update(` ~4663)
- Test: `tests/ui/ui-overlays.test.ts` (the MatchHud describe; follow how it builds a HUD and a fake `MatchView`)

**Interfaces:**
- Produces: `MatchHud.setViewHeading(forwardX: number, forwardZ: number): void`.
  - The arguments are the camera's world-space forward direction on X/Z: +X is east, +Z is south.
  - A vector shorter than `1e-4` is ignored, and the last heading is kept.
  - The default heading is `(0, -1)`, looking north.

**Dial maths (pin exactly)**
- With forward `f` normalised and right `r = (-f.z, f.x)`, a world vector `v` maps to dial coordinates `dx = v·r`, `dy = -(v·f)`. These are CSS coordinates: x right, y down.
- Its angle is `deg = Math.round(atan2(dy, dx) * 180 / π)`. 0 points right; positive angles turn clockwise.
- Wind arrow: `transform = rotate(${deg(wind)}deg)`. This is the same format as today, and its opacity rule is unchanged.
- North mark: a new `span.hud-wind-north` with the text "N", inside the dial.
  - Its transform is `rotate(${n}deg) translateX(var(--wind-north-r)) rotate(${-n}deg)`, where `n = deg((0, -1))`. That places it on the ring with the letter upright.
  - The CSS `::before` "N" is removed.
  - `--wind-north-r` is the dial's inner radius. Pick the value that sits on the ring.
- Text: `formatWindDirection` returns the compass label only (`"N"`, `"SE"`…). The arrow glyph is dropped because it would disagree with a turning dial. `'· Calm'` is unchanged.

- [ ] **Step 1: Write the failing tests**
  - `'the compass points north-up when the view faces north'`
    - With no `setViewHeading` call, wind `(1, 0)` gives arrow `rotate(0deg)`, and the north mark's transform starts with `rotate(-90deg)`.
  - `'facing east, an east wind points up and north sits on the left'`
    - `setViewHeading(1, 0)`, wind `(1, 0)`: arrow `rotate(-90deg)`, north starts with `rotate(180deg)`.
  - `'facing south, an east wind points left and north sits at the bottom'`
    - `setViewHeading(0, 1)`: arrow `rotate(180deg)`, north starts with `rotate(90deg)`.
  - `'a straight-down view keeps the last heading'`
    - `setViewHeading(1, 0)`, then `setViewHeading(0, 0)`. Same results as the east case.
  - `'the wind text shows strength and compass label without an arrow'`
    - Wind `(0, -1)` at full strength: the text is `"100% N"`.
- [ ] **Step 2: Run and see them fail**
  - Run: `npx vitest run tests/ui/ui-overlays.test.ts --testTimeout=60000`
  - Expected: FAIL (no `setViewHeading`; no north element; the text has a glyph).
- [ ] **Step 3: Implement** `setViewHeading` and the dial maths above in `MatchHud`.
- [ ] **Step 4: Wire the camera in `main.ts`**
  - Before `matchHud.update(` (~4663), call `diorama.camera.getWorldDirection(tmpVec)`, then `matchHud.setViewHeading(tmpVec.x, tmpVec.z)`.
  - Reuse one module-level `THREE.Vector3`, so nothing is allocated per frame.
- [ ] **Step 5: Run and see them pass**
  - Run: `npx vitest run tests/ui --testTimeout=60000` and `npx tsc --noEmit -p tsconfig.json`.
- [ ] **Step 6: Commit**: `feat(hud): the wind compass turns with the view`

### Task 3: Terrain shapes show under unexplored fog

**Files:**
- Modify: `src/render/FogShader.ts` (`applyToMaterial` ~181-255)
- Modify: `src/render/DioramaScene.ts:99` (the terrain call)
- Test: `tests/render/voxel-mesher.test.ts` (~280-298, the shader-string test pattern)

**Interfaces:**
- Produces: `applyToMaterial(material, cacheKeySuffix, enableCutaway = false, terrainOutline = false): void`.
  - The cache key adds `outline-` when `terrainOutline` is set.
  - `DioramaScene` passes `true` for terrain only.

**Shader changes when `terrainOutline` is set**
- Vertex: declare `varying vec3 vFogWorldNormal;`, and after `#include <begin_vertex>` add `vFogWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`.
- Fragment:
  - Declare the varying.
  - Compute `vec3 fogN = normalize(vFogWorldNormal); float faceShade = max(fogN.y, 0.0) * 1.0 + abs(fogN.x) * 0.6 + abs(fogN.z) * 0.45;`.
  - Use `vec3 unexploredMist = vec3(0.11, 0.14, 0.19) * (1.0 + 1.6 * faceShade);` in place of the plain mist line.
  - The rest of the fog mix is unchanged.

- [ ] **Step 1: Write the failing test**
  - `'terrain fog draws unexplored shapes; ocean and underwater keep plain mist'`
  - Follow the existing mock-shader pattern (~286-292) for terrain with `terrainOutline` true, and for ocean.
  - Terrain fragment contains `vFogWorldNormal` and `1.6 * faceShade`.
  - Terrain vertex contains `objectNormal`.
  - Terrain cache key contains `outline`.
  - Ocean fragment does not contain `vFogWorldNormal`, and still contains `vec3(0.11, 0.14, 0.19)`.
  - The existing cutaway assertions still pass for terrain.
- [ ] **Step 2: Run and see it fail**
  - Run: `npx vitest run tests/render/voxel-mesher.test.ts --testTimeout=60000`
- [ ] **Step 3: Implement** as above. Then set `DioramaScene.ts:99` to `applyToMaterial(this.mesher.getMaterial(), 'terrain', true, true)`.
- [ ] **Step 4: Run and see it pass**
  - Run: `npx vitest run tests/render --testTimeout=60000` and `npx tsc --noEmit -p tsconfig.json`.
- [ ] **Step 5: Commit**: `feat(fog): terrain shapes show under unexplored fog`

### Task 4: The CPU sees only what its team could see

**Files:**
- Create: `src/sim/ai/CpuView.ts`
- Modify: `src/sim/game/FogOfWar.ts`
  - the memory entry type and `mem.set` (~277): add `hp`;
  - `getLastKnownEnemyPositions` (~398): return `hp` too.
- Modify: `src/sim/ai/CpuPlanner.ts`. Wrap at `resetForTurn(engine)` (~1194) and `tick(engine)` (~1356).
- Test: create `tests/sim/cpu-view.test.ts`; add to `tests/sim/cpu-planner.test.ts`. Reuse the fog test setup at ~753: a flat grid, `makeCpuConfig`, step to ACTING, then place units.

**Interfaces:**
- Produces: `export function cpuViewOf(engine: MatchEngine, teamIndex: number): MatchEngine`.
  - With `!engine.fog.enabled`, it returns `engine` itself.
  - Otherwise it returns `new Proxy(engine, { get(t, p, receiver) { … } })`:
    - `units`, `mines` and `crates` are the filtered arrays, built once per call;
    - every other property is `Reflect.get(t, p, receiver)`. Getters and methods run with `this` = the view, so they see the filtered arrays.
  - There is no `set` trap, so writes reach the real engine.
- Produces: `FogOfWar.getLastKnownEnemyPositions(teamIndex, units): Array<{ unitId: string; pos: Vec3; hp: number }>`.
- Ghost unit: `{ ...unit, pos: { ...remembered.pos }, vel: { x: 0, y: 0, z: 0 }, hp: remembered.hp }`. The other fields (name, nation, team, size) are public.
- In `CpuPlanner`:
  - `tick(engine)` and `resetForTurn(engine)` first do `engine = cpuViewOf(engine, engine.activeTeamIndex)`.
  - Every private method already receives `engine` from these two, so nothing else changes. Confirm that no code stores the engine on `this`.

- [ ] **Step 1: Write the failing `cpu-view.test.ts`**
  - `'with fog off the view is the match itself'`: `cpuViewOf(engine, 0) === engine`.
  - `'a never-seen hidden enemy is not in the view; the match still has it'`:
    - Clear the team's memory with `(engine.fog as any).lastKnownByTeam[t].clear()` after placing.
    - The view's units exclude the enemy's id, and `engine.units.length` is unchanged.
  - `'an enemy in view is the real object'`: `view.units.find(u => u.id === id) === engine.units.find(u => u.id === id)`.
  - `'a remembered enemy appears where and as it was last seen'`:
    - Put the enemy in vision, then `fog.update(...)`.
    - Move it far out of vision and set `hp = 40`, then `fog.update(...)` again.
    - The view's copy has the old position and the old HP. The real unit has the new ones.
  - `'mines and crates out of view are not in the view'`: push one mine and one crate in vision and one of each out of vision (shapes as in existing mine and crate tests). Only the visible two remain.
  - `'writes through the view reach the match'`: `view.fuseSeconds = 4` → `engine.fuseSeconds === 4`.
  - `'methods on the view see the view'`: `view.getActiveUnit()?.id === engine.getActiveUnit()?.id`.
- [ ] **Step 2: Add the failing planner test** to `cpu-planner.test.ts`
  - `'the CPU never reads a hidden, never-seen enemy or mine'`:
    - Fog on. Place the enemy 70 blocks away and an enemy mine 60 blocks away, both out of vision. Clear the memory as above.
    - Replace the enemy's `pos` and the mine's `pos` with getters that count reads (`Object.defineProperty`).
    - Reset the counters, then run `planner.resetForTurn(engine)` and up to 240 `planner.tick(engine)` calls. Count reads only during planner calls: reset before each call, add after. Apply commands with the file's `applyCpuCommand`.
    - Assert both counts are 0.
    - Restore plain `pos` properties before stepping the engine between ticks, or step with the getters in place, whichever the engine allows.
- [ ] **Step 3: Run and see them fail**
  - Run: `npx vitest run tests/sim/cpu-view.test.ts tests/sim/cpu-planner.test.ts --testTimeout=60000`
  - Expected: `cpu-view` fails to import. The planner test fails with reads > 0.
- [ ] **Step 4: Implement**
  - Fog memory HP: store and return it.
  - `CpuView.ts`.
  - The two wraps in `CpuPlanner`.
- [ ] **Step 5: Run and see them pass**
  - Run: `npx vitest run tests/sim/cpu-view.test.ts tests/sim/cpu-planner.test.ts tests/sim/fog-of-war.test.ts tests/net/match-session.test.ts tests/sim/full-match-simulation.test.ts --testTimeout=60000` and `npx tsc --noEmit -p tsconfig.json`.
- [ ] **Step 6: Commit**: `feat(cpu): the CPU plans from what its team can see`

### Task 5: Balls 25% smaller

**Files:**
- Modify: `src/sim/game/Types.ts:10`
  - `export const BALL_SCALE = 0.75;`
  - `export const UNIT_COLLISION_RADIUS = 0.9; // 1.2 × BALL_SCALE`
  - `export function scaleBallSize(v: number): number` = `Math.round(v * BALL_SCALE * 1000) / 1000`
- Modify: `src/sim/game/MatchEngine.ts:920-921`. The unit's `capsuleRadius` and `capsuleHeight` = `scaleBallSize(nation.…)`. Roster data stays as it is.
- Modify: `src/render/CountryballMesh.ts`
  - A file-local `MODEL_RADIUS = 1.2` replaces every `UNIT_COLLISION_RADIUS` use (~309, 312, 342, 348, 355, 1606, 1641). These are model-space values.
  - New constructor parameter `scale = 1`, applied as `this.root.scale.setScalar(scale)`.
- Modify: `src/main.ts:982`. `new CountryballMesh(unit.nationId, teamColor, BALL_SCALE)`. Setup previews (`CountryPreview`) keep the default 1.
- Test: `tests/render/countryball-render.test.ts`, the physics or engine tests, and any test that encoded the old size.

**Interfaces:**
- Produces: `BALL_SCALE`, `scaleBallSize`, the `CountryballMesh` constructor `scale` parameter.

- [ ] **Step 1: Write the failing tests**
  - `'a match ball is drawn 0.75 size with its feet on the collision sphere'`:
    - `const m = new CountryballMesh('poland', '#ffffff', BALL_SCALE)`.
    - `m.root.scale.x === 0.75`.
    - `m.root.scale.y * -m.bodyGroup.position.y` is `toBeCloseTo(UNIT_COLLISION_RADIUS, 9)`. Use the field's real name; if it is private, add a test-visible getter or read it via a cast.
  - `'a setup preview ball stays full size'`: `new CountryballMesh('poland', '#ffffff').root.scale.x === 1`.
  - `'units are created at 0.75 size'`:
    - Make a fresh `MatchEngine`.
    - A Poland unit's `capsuleRadius` is `0.9` and its `capsuleHeight` is `1.8`.
    - `UNIT_COLLISION_RADIUS === 0.9`.
  - `'a smaller ball still climbs a one-block step'`:
    - Flat ground with a one-block ledge.
    - Walk a unit at it with `stepUnitMovement` (see `tests/sim/bridge-builder.test.ts:318` for its use) for 2 seconds.
    - It ends on top: `pos.y` is about `ledgeTop + UNIT_COLLISION_RADIUS`, and `x` is past the ledge.
- [ ] **Step 2: Run and see them fail**
  - Run: `npx vitest run tests/render/countryball-render.test.ts tests/sim --testTimeout=60000`
- [ ] **Step 3: Implement** the four file changes above.
- [ ] **Step 4: Run the full suite**
  - Run: `npx vitest run --testTimeout=60000`.
  - Tests that hard-coded the old size (positions like `y + 1.2`, distances tuned to 1.2) must be updated to read `UNIT_COLLISION_RADIUS` or `scaleBallSize`.
  - Don't change a test's intent. If one fails for a reason other than size, stop and report it.
  - Then run `npx tsc --noEmit -p tsconfig.json`.
- [ ] **Step 5: Commit**: `feat(balls): balls are 25% smaller`

### Task 6: Backlog, full checks, browser check (controller)

- [ ] Add backlog `TASK-25 - Play-polish.md` by hand (the backlog CLI rewrites `config.yml`).
  - Status Done.
  - One acceptance criterion per change, all ticked.
  - Non-goals: the 2D mode is next; cosmetics are parked.
- [ ] Add TASK-15 checks:
  - "#12 Fog: terrain outlines in unexplored areas; no buildings or balls show";
  - "#13 CPU under fog: it hunts where it last saw you, never where it can't see";
  - "#14 Smaller balls: aiming, climbing and nameplates feel right".
- [ ] Run: `npx vitest run --testTimeout=60000` and `npm run build`.
- [ ] Headless browser check against a built server on 127.0.0.1:8791, scratch `DATA_DIR`:
  - a Quick Play match with fog starts with no page errors;
  - a screenshot shows terrain outlines in unexplored fog;
  - orbiting the camera moves the compass "N";
  - the opening camera distance is about 24;
  - the balls are smaller;
  - a CPU turn under fog runs with no page errors.
- [ ] Commit: `chore(backlog): TASK-25 play polish; TASK-15 checks`
