# Play Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Six changes to the 3D game:
- terrain shapes show under unexplored fog (not in Forts Mode);
- a slower glide chute;
- a CPU that sees only what its team could see;
- a wind compass that turns with the view;
- a closer default zoom;
- balls 25% smaller, with the old waterline.

**Architecture:**
- **Fog:** a uniform-switched, terrain-only option in the existing fog shader hook.
- **Fair CPU:** one `Proxy` view of the match, made at the CPU planner's two public entry points, that filters units, mines and crates.
- **Smaller balls:** one `BALL_SCALE` constant, applied where a unit is created (sim) and where its mesh is created (render), plus a shared drowning test.
- **Compass:** a yaw setter on `MatchHud`, fed from the camera's existing heading.

**Tech Stack:** TypeScript, three.js 0.174, vitest (node env), Node `ws` server sharing `src/sim`.

**Spec:** `docs/superpowers/specs/2026-12-22-play-polish-design.md` (revised after plan review; owner chose 1A Forts Mode keeps flat mist, 2A the old waterline).

## Global Constraints

**Process**
- No new dependencies.
- Implementers never use `git stash` and never dispatch subagents.
- Commit trailer: `Co-Authored-By: Claude <Opus|Sonnet> 5.5 <noreply@anthropic.com>`, naming the model that wrote the commit.

**Tests**
- Run tests with `--testTimeout=60000`. The host is heavily loaded: re-run a timing failure's file alone before calling it real.
- Known timing-sensitive files: country-composer, country-shapes, map-sizes, polygon-rasterizer.
- Every task ends with the full suite (`npx vitest run --testTimeout=60000`), because pins cross files.
- Never start a server on port 8787. Manual servers use 8791, `HOST=127.0.0.1` and a scratch `DATA_DIR`.

**Pinned values**
- `PARACHUTE_MAX_FALL_SPEED = 2.5`. It was 4.5.
- Tabletop `DEFAULT_DISTANCE = 24`. It was 72.
- `MIN_DISTANCE = 16` and `main.ts` `DEFAULT_MIN_CAMERA_DIST = 16`. Both were 22. The editor's 14 is unchanged.
- `BALL_SCALE = 0.75`. `UNIT_COLLISION_RADIUS = 0.9` (1.2 × 0.75).
- Unit capsule = the nation's value × 0.75, rounded to 3 decimals.
- Drowning: `isUnderWaterline(pos, waterLevel)` is `pos.y - UNIT_COLLISION_RADIUS + 1.2 < waterLevel`.
- Unexplored terrain colour, when the outline uniform is on: `vec3(0.11, 0.14, 0.19) * (0.7 + 0.9 * faceShade)`, with `faceShade = max(n.y, 0.0) * 1.0 + abs(n.x) * 0.6 + abs(n.z) * 0.45` on the world normal.
  - Ocean and underwater keep `vec3(0.11, 0.14, 0.19)`.
  - The outline is off in Forts Mode.

**Fog rules for the CPU**
- With fog off, the view is the real match.
- With fog on, the view contains:
  - own-team units, unchanged;
  - enemies visible now, as the real objects;
  - remembered enemies as copies at the remembered position, with `frozen: false` and `poisoned: false`;
  - mines and crates only where `fog.isPointVisible(team, pos)`.
- Whether enemies exist is public. Checks that ask "is any enemy alive" or "how many enemies are alive" don't go through the view.

**Code rules**
- Sim changes ship to client and server together. The server's CPU and physics use `src/sim`.
- Remove nothing outside each task's scope.

## Review Focus

1. **Stored objects:** the CPU keeps `topTargets` (`ScoredEnemy.unit`) across ticks. That is safe only because they are visible, real objects. No other unit object or engine is stored. Future code must key on unit ids.
2. **The CPU view:**
   - Writes through it reach the real match. Example: `engine.fuseSeconds = …` (~4711).
   - Methods called on it see filtered units.
   - The view is not wrapped twice: `tick` calls `resetForTurn` (~1429).
3. **Smaller balls:** everything drawn relative to a ball lines up. That covers the nameplate, ground ring, active diamond (world gap kept), poison indicator, speech bubble and the FPS eye. No sinking or hovering after spawning.
4. **Compass:**
   - It follows the view without lag.
   - It never spins the long way round when the angle wraps at ±180.
5. **Fog outlines:**
   - The terrain cutaway still works.
   - Explored-not-visible terrain is unchanged.
   - Forts Mode shows flat mist.
   - The seabed shows only faintly through unexplored water.

---

### Task 1: Slower glide chute; closer default zoom

**Files:**
- Modify: `src/sim/game/MatchEngine.ts:168`
- Modify: `src/render/HybridCamera.ts:27-28`
- Modify: `src/main.ts:104`
- Test:
  - `tests/sim/wave3-utilities.test.ts:253` and `:284`
  - `tests/render/hybrid-camera.test.ts`: `:69-79`, `:677-695`, `:1010`, `:1057`, `:1174`

**Interfaces:** none new.

- [ ] **Step 1: Update the tests to the new values**
  - `wave3-utilities.test.ts:253`: `expect(maxAbsFallSpeed).toBeLessThanOrEqual(2.51)` and `expect(maxAbsFallSpeed).toBeGreaterThan(2.4)`, so the cap is really reached.
  - `wave3-utilities.test.ts:284`: change `-4.51` to `-2.51`.
  - `hybrid-camera.test.ts:69-79`:
    - rename the test to "clamps tabletop zoom [16, 135] …";
    - expect `toBeCloseTo(16, 1)` after `zoom(-500)`.
  - `hybrid-camera.test.ts:677-695` (`resetOrbit`):
    - expect `toBeCloseTo(24, 1)`;
    - use `elev = Math.asin((cam.position.y - 15) / 24)`.
  - `hybrid-camera.test.ts:1010` and `:1057`: 22 becomes 16.
  - `hybrid-camera.test.ts:1174`: `zoom(16) // distance = 24 + 16 = 40`.
  - Check each of these tests still means what its name says. Several set their own minimum distance; keep those.
- [ ] **Step 2: Run and see them fail**
  - Run: `npx vitest run tests/sim/wave3-utilities.test.ts tests/render/hybrid-camera.test.ts --testTimeout=60000`.
- [ ] **Step 3: Implement** `PARACHUTE_MAX_FALL_SPEED = 2.5`, `DEFAULT_DISTANCE = 24`, `MIN_DISTANCE = 16`, `DEFAULT_MIN_CAMERA_DIST = 16`.
- [ ] **Step 4: Run and see them pass**
  - Same command as step 2.
  - Then the full suite and `npx tsc --noEmit -p tsconfig.json`.
- [ ] **Step 5: Commit** `feat(match): slower glide chute; matches open zoomed in`

### Task 2: Wind compass turns with the view

**Files:**
- Modify: `src/ui/MatchHud.ts`
  - dial build ~430-445;
  - wind update ~1104-1111;
  - `formatWindDirection` ~173.
- Modify: `src/style.css`
  - `.hud-wind-dial::before` (~1286): remove it;
  - `.hud-wind-arrow` (~1294): remove `transform` from its transition, keep opacity;
  - add `.hud-wind-north` with no transition.
- Modify: `src/main.ts`, just before `matchHud.update(` (~4663).
- Test: `tests/ui/ui-overlays.test.ts`, in the MatchHud describe, following how it builds a HUD and a fake view.

**Interfaces:**
- Produces: `MatchHud.setViewYaw(yaw: number): void`.
  - The convention is `HybridCamera.getCameraYaw()`: forward = `(sin(yaw), cos(yaw))` on world X/Z, where +X is east and +Z is south.
  - The default yaw is `Math.PI`, which is forward `(0, -1)`: facing north.

**Dial maths (pin exactly)**
- Forward `f = (sin(yaw), cos(yaw))`, right `r = (-f.z, f.x)`. A world vector `v` maps to `dx = v·r`, `dy = -(v·f)`, in CSS coordinates (x right, y down).
- `deg = Math.round(atan2(dy, dx) * 180 / π)`, then `if (deg === -180) deg = 180`. 0 points right; positive angles turn clockwise.
- Wind arrow: `transform = rotate(${deg(wind)}deg)`. The opacity rule is unchanged.
- North mark: `span.hud-wind-north` with the text "N", inside the dial.
  - `transform = rotate(${n}deg) translateX(var(--wind-north-r)) rotate(${-n}deg)`, where `n = deg((0, -1))`.
  - `--wind-north-r` is the dial's inner radius.
- `formatWindDirection` returns the label only (`"N"`, `"SE"`…). `'· Calm'` is unchanged.

- [ ] **Step 1: Write the failing tests**
  - `'the compass is north-up by default'`
    - wind `(1, 0)` → arrow `rotate(0deg)`;
    - north transform starts with `rotate(-90deg)`.
  - `'facing east, an east wind points up and north sits on the left'`
    - `setViewYaw(Math.PI / 2)`, wind `(1, 0)`;
    - arrow `rotate(-90deg)`;
    - north starts with `rotate(180deg)`.
  - `'facing south, an east wind points left and north sits at the bottom'`
    - `setViewYaw(0)`;
    - arrow `rotate(180deg)`;
    - north starts with `rotate(90deg)`.
  - `'the wind text shows strength and compass label without an arrow'`
    - wind `(0, -1)` at full strength → text `"100% N"`.
- [ ] **Step 2: Run and see them fail**
  - Run: `npx vitest run tests/ui/ui-overlays.test.ts --testTimeout=60000`.
- [ ] **Step 3: Implement** `setViewYaw` and the maths above. Make the CSS changes.
- [ ] **Step 4: Wire the camera**
  - In `main.ts`, before `matchHud.update(`, add `matchHud.setViewYaw(hybridCamera.getCameraYaw())`.
- [ ] **Step 5: Run and see them pass**
  - Run the full suite and `npx tsc --noEmit -p tsconfig.json`.
- [ ] **Step 6: Commit** `feat(hud): the wind compass turns with the view`

### Task 3: Terrain shapes show under unexplored fog (not in Forts Mode)

**Files:**
- Modify: `src/render/FogShader.ts`
  - uniforms and setters ~92-106;
  - `applyToMaterial` ~181-255.
- Modify: `src/render/DioramaScene.ts:99`
- Modify: `src/main.ts`, where fog is enabled for a match (~2173).
- Test: `tests/render/voxel-mesher.test.ts`, following the shader-string pattern at ~280-298.

**Interfaces:**
- Produces: `applyToMaterial(material, cacheKeySuffix, enableCutaway = false, terrainOutline = false)`.
  - The cache key adds `outline-` when `terrainOutline` is set.
  - `DioramaScene` passes `true` for terrain only.
- Produces: `FogTextureController.setTerrainOutline(enabled: boolean): void` and `isTerrainOutlineEnabled(): boolean`.
  - They drive a shared uniform `uFogOutline` (default `1.0`).
- In `main.ts` at match start, next to `setEnabled`, add `diorama.fogTexture.setTerrainOutline(view.forts === null)`.
  - `view.forts` is null outside Forts Mode (MatchEngine `get forts` ~1571). Confirm the remote view behaves the same.

**Shader, when `terrainOutline` is set**
- Vertex:
  - declare `varying vec3 vFogWorldNormal;`;
  - after `#include <begin_vertex>`, add `vFogWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`.
  - `objectNormal` comes from `beginnormal_vertex`, which runs earlier in `meshlambert_vert`.
- Fragment:
  - declare the varying and `uniform float uFogOutline;`;
  - add `vec3 fogN = normalize(vFogWorldNormal); float faceShade = max(fogN.y, 0.0) * 1.0 + abs(fogN.x) * 0.6 + abs(fogN.z) * 0.45;`;
  - add `vec3 unexploredMist = vec3(0.11, 0.14, 0.19) * mix(1.0, 0.7 + 0.9 * faceShade, uFogOutline);`;
  - the rest of the fog mix is unchanged.

- [ ] **Step 1: Write the failing tests**
  - `'terrain fog can draw unexplored shapes; ocean keeps plain mist'`, using the mock-shader pattern:
    - the terrain fragment contains `vFogWorldNormal`, `0.9 * faceShade` and `uFogOutline`;
    - the terrain vertex contains `objectNormal`;
    - the terrain cache key contains `outline`;
    - the ocean fragment does not contain `vFogWorldNormal` and still contains `vec3(0.11, 0.14, 0.19)`;
    - the existing cutaway assertions still hold.
  - `'the outline switch drives the shared uniform'`:
    - `setTerrainOutline(false)` → `isTerrainOutlineEnabled() === false`, and the uniform value is 0;
    - `true` → 1.
- [ ] **Step 2: Run and see them fail**
  - Run: `npx vitest run tests/render/voxel-mesher.test.ts --testTimeout=60000`.
- [ ] **Step 3: Implement** as above, plus the `DioramaScene` and `main.ts` lines.
- [ ] **Step 4: Run and see them pass**
  - Run the full suite and `tsc`.
- [ ] **Step 5: Commit** `feat(fog): terrain shapes show under unexplored fog, except in Forts Mode`

### Task 4: The CPU sees only what its team could see

**Files:**
- Create: `src/sim/ai/CpuView.ts`
- Modify: `src/sim/ai/CpuPlanner.ts`
  - `resetForTurn` ~1194;
  - `tick` ~1356 and its `resetForTurn` call ~1429;
  - the enemy-exists checks ~1302 and ~1469-1477.
- Test: create `tests/sim/cpu-view.test.ts`; add to `tests/sim/cpu-planner.test.ts`. Reuse the fog setup at ~753 and ~806: a flat grid, `makeCpuConfig`, step to ACTING, place units.

**Interfaces:**
- Produces: `export function cpuViewOf(engine: MatchEngine, teamIndex: number): MatchEngine`.
  - With `!engine.fog.enabled`, it returns `engine`.
  - A view it already made is returned as is. Track views in a module `WeakSet`.
  - Otherwise it returns `new Proxy(engine, { get(t, p, receiver) {…} })`:
    - `units`, `mines` and `crates` are the arrays filtered by the fog rules above, built once per call;
    - every other property is `Reflect.get(t, p, receiver)`;
    - there is no `set` trap, so writes reach the real engine.
- Produces: `export function engineOf(view: MatchEngine): MatchEngine`. It returns the real engine behind a view, or the argument itself. Track this in a module `WeakMap`.
- In `CpuPlanner`:
  - `tick(engine)` and `resetForTurn(engine)` start with `engine = cpuViewOf(engine, engine.activeTeamIndex)`.
  - The enemy-exists checks use `engineOf(engine).units`. These are the `anyEnemyAlive` check (~1302) and the `aliveEnemies` count in `canUseDefensiveFreeze` (~1469-1477).
  - The planner already reads `hp` only for visible enemies, so ghosts carry no remembered HP.
  - `FogOfWar` is not changed.

- [ ] **Step 1: Write the failing `cpu-view.test.ts`**
  - `'with fog off the view is the match itself'`
  - `'a never-seen hidden enemy is not in the view; the match still has it'`
    - After placing, clear the team's memory: `(engine.fog as any).lastKnownByTeam[t].clear()`.
  - `'an enemy in view is the real object'`
  - `'a remembered enemy appears where it was last seen, never frozen or poisoned'`
    1. Put the enemy in vision and run `fog.update(...)`.
    2. Move the enemy, and every ball on the CPU's team, so the old spot is out of every CPU ball's vision. Set `enemy.frozen = true`, then run `fog.update(...)` again.
    3. The view's copy has the old position and `frozen === false`. The real unit has the new ones.
  - `'mines and crates out of view are not in the view'`: one of each in vision and one of each out of vision.
  - `'writes through the view reach the match'`: `view.fuseSeconds = 4` → `engine.fuseSeconds === 4`.
  - `'methods on the view see the view'`: with a hidden never-seen enemy team, `view.getTeamTotalHp(enemyTeam)` (or `getAliveTeamIndices()`, whichever exists) differs from `engine`'s.
  - `'a view is not wrapped twice'`: `cpuViewOf(view, t) === view`, and `engineOf(view) === engine`.
- [ ] **Step 2: Add the failing planner tests**
  - `'the CPU never reads a hidden, never-seen enemy or mine'`:
    - **Setup.** Fog on. One visible enemy (as at ~806), one hidden enemy 70 blocks away, and an enemy mine with `armed: true` 60 blocks away, both out of vision. Clear the memory as above.
    - **Counting.** Give the hidden enemy and the mine a `pos` getter that counts reads (`Object.defineProperty`). Pause counting inside `engine.fog.isPointVisible`, `isUnitVisibleToTeam` and `getCellState`: wrap each with `vi.spyOn(...).mockImplementation` that sets a paused flag around the original. This exempts the view's own filtering.
    - **Run.** `resetForTurn`, then up to 240 `tick`s, applying commands with the file's `applyCpuCommand`. Step the engine with the getters in place. Count only during planner calls.
    - **Assert.** Both counts are 0.
  - `'the CPU still scouts when it sees no enemy'`: the existing radar and scout tests (~859-938) must still pass unchanged. Run them; no new test is needed.
- [ ] **Step 3: Run and see them fail**
  - Run: `npx vitest run tests/sim/cpu-view.test.ts tests/sim/cpu-planner.test.ts --testTimeout=60000`.
  - Expected: `cpu-view` fails to import. The planner read test fails with reads > 0 (rollouts, raycasts and mine scans).
- [ ] **Step 4: Implement** `CpuView.ts`, the two wraps, and the two enemy-exists checks.
- [ ] **Step 5: Run and see them pass**
  - Run: `npx vitest run tests/sim tests/server tests/net --testTimeout=60000`.
  - Then the full suite and `tsc`.
- [ ] **Step 6: Commit** `feat(cpu): the CPU plans from what its team can see`

### Task 5: Balls 25% smaller, with the old waterline

**Files:**
- Modify: `src/sim/game/Types.ts:10`
  - `export const BALL_SCALE = 0.75;`
  - `export const UNIT_COLLISION_RADIUS = 0.9; // 1.2 × BALL_SCALE`
  - `export function scaleBallSize(v: number): number` → `Math.round(v * BALL_SCALE * 1000) / 1000`
  - `export function isUnderWaterline(pos: Vec3, waterLevel: number): boolean` → `pos.y - UNIT_COLLISION_RADIUS + 1.2 < waterLevel`
- Modify: `src/sim/game/MatchEngine.ts`
  - `:920-921`: unit capsule = `scaleBallSize(nation.…)`;
  - drowning checks at `:1551` and `:2872` use `isUnderWaterline`.
- Modify: `src/sim/physics/PhysicsStepper.ts:378`: use `isUnderWaterline(unit.pos, waterLevel)` (keep `isOutOfBoard`).
- Modify: `src/render/CountryballMesh.ts`
  - Add an exported `BALL_MODEL_RADIUS = 1.2`. It replaces every `UNIT_COLLISION_RADIUS` use in the file (~309, 312, 342, 348, 355, 1606, 1641); these are model-space values.
  - New constructor parameter `scale = 1`: `this.root.scale.setScalar(scale)`, stored as `this.scale`.
  - The diamond's clearance becomes `2.85 / scale` (~347-349).
  - `sync` applies `this.indicatorLift / scale`, so the diamond-to-nameplate gap stays in world units.
- Modify: `src/main.ts:982`: `new CountryballMesh(unit.nationId, teamColor, BALL_SCALE)`. Setup previews keep scale 1. Graves keep their size.
- Test:
  - `tests/render/countryball-render.test.ts` (~455-473);
  - the physics and engine tests;
  - fixtures that build units with `capsuleRadius: 1.2, capsuleHeight: 2.4` (about 13 files): use `scaleBallSize`.

**Interfaces:**
- Produces: `BALL_SCALE`, `scaleBallSize`, `isUnderWaterline`, `BALL_MODEL_RADIUS`, and the `CountryballMesh` constructor's `scale` parameter.

- [ ] **Step 1: Write the failing tests**
  - `'a match ball is drawn 0.75 size with its feet on the collision sphere'`
    - `new CountryballMesh('poland', '#ffffff', BALL_SCALE)`;
    - `root.scale.x === 0.75`;
    - `root.scale.y * -root.getObjectByName('body-group')!.position.y` is `toBeCloseTo(UNIT_COLLISION_RADIUS, 9)`.
  - `'a setup preview ball stays full size'`: the default scale is 1.
  - Rewrite the diamond and ring checks (~455-473) to build the mesh with `BALL_SCALE` and compare in **world** units:
    - diamond world y = `root.scale.y * indicator.position.y`;
    - the nameplate world y = `unit.capsuleHeight - UNIT_COLLISION_RADIUS + 1.15`;
    - their gap is ≥ 1.6;
    - the lift moves the diamond by `1.8 * 1.4` in world units;
    - the ring's world y = `root.scale.y * ring.position.y` ≈ `-UNIT_COLLISION_RADIUS + 0.06 * BALL_SCALE`.
  - `'units are created at 0.75 size'`: in a fresh `MatchEngine`, a Poland unit has `capsuleRadius` 0.9 and `capsuleHeight` 1.8.
  - `'a ball standing on ground one block under the water does not drown'`
    - Ground top at `waterLevel - 1`; the unit rests on it with `pos.y = groundTop + UNIT_COLLISION_RADIUS`.
    - Step the engine for 1 second: it stays alive.
    - `isUnderWaterline` is true at `pos.y = waterLevel - 1.3 + UNIT_COLLISION_RADIUS`.
- [ ] **Step 2: Run and see them fail**
  - Run: `npx vitest run tests/render/countryball-render.test.ts tests/sim --testTimeout=60000`.
- [ ] **Step 3: Implement** the changes above.
- [ ] **Step 4: Run the full suite**
  - Run: `npx vitest run --testTimeout=60000`.
  - Update tests that hard-coded the old size so they read the constants. Don't change a test's intent. If one fails for any reason other than size, stop and report it.
  - Run `tsc`.
- [ ] **Step 5: Commit** `feat(balls): balls are 25% smaller; the waterline stays where it was`

### Task 6: Backlog, full checks, browser check (controller)

- [ ] Add backlog `TASK-25 - Play-polish.md` by hand (the CLI rewrites `config.yml`).
  - Status: Done.
  - One ticked criterion per change.
  - Non-goals: the 2D mode is next; cosmetics are parked.
- [ ] Add TASK-15 checks:
  - "#12 Fog: terrain outlines in unexplored areas, flat mist in Forts Mode; no buildings or balls show";
  - "#13 CPU under fog: it hunts where it last saw you, never where it can't see";
  - "#14 Smaller balls: aiming, climbing, nameplates and the roof cutaway feel right".
- [ ] Run the full suite and `npm run build`.
- [ ] Headless browser check against a built server on 127.0.0.1:8791 with a scratch `DATA_DIR`:
  - a Quick Play match with fog starts with no page errors;
  - a screenshot shows terrain outlines in unexplored fog, darker than explored ground and lighter than unexplored water. If not, tune `0.7`/`0.9` and note it;
  - a Forts Mode match shows flat mist;
  - orbiting moves the compass "N" with no lag;
  - the opening camera distance is about 24;
  - the balls are smaller, and the diamond clears the nameplate;
  - a CPU turn under fog runs with no page errors.
- [ ] Commit `chore(backlog): TASK-25 play polish; TASK-15 checks`
