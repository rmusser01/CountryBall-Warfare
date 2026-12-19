# Particle Fire & Gas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fire and mustard gas render only as particles:
- each burning ember covers with flames exactly the ground where a resting ball would be burned, plus a small core flame on the ember;
- gas is drifting haze inside its damage ellipsoid;
- the PR #5 mesh fire and gas lobes are deleted.

**Architecture:** The trial's `src/render/FireParticles.ts` (CPU-simulated `THREE.Points` ring buffers) becomes `src/render/HazardParticles.ts`. It gains a third pool for gas and pure helpers:
- where a ball would rest;
- a burn spot;
- a haze point.

`EffectsRenderer` keeps fog gating and calls the module for each visible ember or cloud. All mesh fire code and the gas lobes go.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3 (node env).

**Spec:** `docs/superpowers/specs/2026-12-19-particle-fire-gas-design.md` (read "How far fire reaches" first).

## Global Constraints

- **Render-only.** The single exception is adding `export` to the existing `GAS_WIND_DRIFT_FACTOR` in `src/sim/game/HazardSystem.ts`. Nothing else changes under `src/sim`, `src/net` or `server`. No new dependencies.
- **Import, never copy:**
  - `FIRE_EMBER_BURN_RADIUS` (1.65), `GAS_CLOUD_VERTICAL_SCALE` (0.72) and `GAS_WIND_DRIFT_FACTOR` (0.12) from `HazardSystem.ts`;
  - `UNIT_COLLISION_RADIUS` (1.2) from `src/sim/game/Types.ts`.
- **Burn test.** A spot `(x, z)` burns when `hypot(x - ember.x, z - ember.z, ballRestY(...) - ember.y) <= FIRE_EMBER_BURN_RADIUS`. The ball must also not be drowned: `ballRestY > waterLevel`.
- **Fog.** Particles are emitted only for embers and clouds the viewer can see (`viewerTeamIndex === null || engine.fog.isPointVisible(viewerTeamIndex, pos)`). A viewer change clears everything. A paused frame (`update(0)`) emits nothing.
- **Rates.** Every emission rate is per second, never per frame, and is multiplied by `PARTICLE_DENSITY`.
- **Pools.** Fixed-size ring buffers that overwrite their oldest particle: fire 4096, smoke 768, gas 2048. `renderOrder` is gas 3, smoke 4, fire 5 (the water is 2 and writes no depth).
- **Fire look.** Fire uses `THREE.NormalBlending`. Zero `PointLight`s.
- **Gas shell.** Keep the `gas-cloud-shell` mesh (BackSide, opacity `0.12 * gasCloudOpacityScale(turnEndsLeft)`) exactly on the damage ellipsoid. Keep the `gas-release-ring` transient.
- **Randomness.** `Math.random` is fine in render code. Tests that compare two random runs stub it with a seeded generator.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Verify** with `npm run typecheck` and `npx vitest run` from the worktree root. Keep every test under vitest's 5 s default.

## Review Focus

1. Steps, ledges, stairs, pillars and walls: the drawn area matches where a dropped ball actually burns. This is checked against real `stepFallingObject` drops in Task 1.
2. An ember against a wall, or falling: it still shows a core flame. Test in Task 1.
3. Shoreline: burnable shallow ground shows flames on the water surface; ground where the ball drowns shows none. Test in Task 1.
4. Gas haze: it stays inside the shell, out of the ground and the water, and moves with a drifting cloud. Test in Task 1.
5. Fog: hidden hazards, a paused game, and a viewer change on a shared screen leave no particles, with no 1-pixel leftovers. Test in Tasks 1 and 2.

---

### Task 1: HazardParticles module

**Files:**
- Rename: `src/render/FireParticles.ts` → `src/render/HazardParticles.ts` (`git mv`), class `FireParticles` → `HazardParticles`
- Modify: `src/sim/game/HazardSystem.ts` (add `export` to `GAS_WIND_DRIFT_FACTOR`, nothing else)
- Modify: `src/render/EffectsRenderer.ts`, only to keep it compiling:
  - the import and class name;
  - the `emitEmber` call becomes `emitEmber(ember, engine.grid, engine.waterLevel, dt)`.
- Test: `tests/render/hazard-particles.test.ts` (create)

**Interfaces** (exports from `src/render/HazardParticles.ts`):
- Constants: `FIRE_POOL_SIZE = 4096`, `SMOKE_POOL_SIZE = 768`, `GAS_POOL_SIZE = 2048`, `GAS_HAZE_INSET = 1.5`, `PARTICLE_DENSITY = 1`.
- `ballRestY(grid: VoxelGrid, x: number, z: number, topBlockY: number): number`. This mirrors the sim's resting rule (`resolveLandingY`):
  - consider each column whose footprint `[ix, ix+1] × [iz, iz+1]` lies within sideways distance `h < UNIT_COLLISION_RADIUS` of `(x, z)`;
  - take that column's highest solid `y` in `[topBlockY - 3, topBlockY]` and score it `y + 1 + sqrt(R² − h²)`;
  - return the maximum score, or `-Infinity` if no column has a solid block in range.
- `sampleBurnSpot(grid: VoxelGrid, center: Vec3, waterLevel: number, u1: number, u2: number, out: Vec3): boolean`:
  1. Take `x, z` at `r = FIRE_EMBER_BURN_RADIUS * sqrt(u1)`, `θ = 2π * u2` around `center`. Let `fy = floor(center.y)`.
  2. Find the ground: in column `(floor(x), floor(z))`, scan `y` from `fy - 1` down to `fy - 3`. The first `y` with `isSolid(x, y, z) && !isSolid(x, y + 1, z)` gives `sy = y + 1`. If there is none, return `false`.
  3. Compute `restY = ballRestY(grid, x, z, fy)`. Return `true` with `out = (x, max(sy, waterLevel), z)` only if the burn test passes and `restY > waterLevel`.
- `sampleGasPoint(cloud: Pick<GasCloudState, 'pos' | 'radius'>, u1: number, u2: number, u3: number, out: Vec3): void`: a point uniform inside the ellipsoid with sideways radius `max(0.5, radius − GAS_HAZE_INSET)` and vertical radius `max(0.5, radius * GAS_CLOUD_VERTICAL_SCALE − GAS_HAZE_INSET)`. The direction comes from `u1, u2` and the distance is `cbrt(u3)`.
- `class HazardParticles`:
  - `readonly group: THREE.Group`, whose children are Points named `gas-particles`, `fire-smoke-particles` and `fire-particles`, with `renderOrder` 3, 4 and 5;
  - `emitEmber(ember: Pick<FireEmberState, 'pos' | 'grounded' | 'life'>, grid: VoxelGrid, waterLevel: number, dt: number): void`
  - `emitGasCloud(cloud: Pick<GasCloudState, 'pos' | 'radius' | 'life'>, fade: number, wind: { x: number; z: number }, grid: VoxelGrid, waterLevel: number, dt: number, prewarm = false): void`
  - `burst(pos: Vec3, count: number): void` and `gasBurst(pos: Vec3, radius: number): void`
  - `update(dt: number): void`, `clear(): void`, `dispose(): void`
  - `liveCounts(): { fire: number; smoke: number; gas: number }`: each pool's tracked `live` count. It goes up on a spawn into a dead slot, is recounted in `update` and is zeroed in `clear`.
- Leave `PARTICLE_FIRE` exported as it is; Task 2 deletes it.

**Starting values** (tune only in Task 3; all rates are per second × `PARTICLE_DENSITY`):
- **Core flame, every ember:** 40/s within 0.38 of `pos`, at `y = pos.y + rand(0, 0.15)`, using the trial's flame values. There is no smoke from the core.
- **Grounded carpet:**
  - flames: 90 `sampleBurnSpot` attempts per second; a rejected attempt emits nothing. Each flame starts at `y = spot.y + rand(0, 0.15)`, with velocity `(±0.15, 0.9–1.7, ±0.15)`, life 0.45–0.75 and size `rand(0.7, 1.1) * min(1, life)`;
  - smoke: 6 attempts per second at burn spots, 0.8 above;
  - sparks: 4/s.
  - Burn-out is the `min(1, life)` size factor alone. Delete the `Ember` kind.
- **Droplet trails:** `Math.random() < 30 * dt` per droplet per update.
- **Gas `Gas` kind:**
  - spawning: 40/s at `sampleGasPoint`, skipping points inside a solid block or below `waterLevel`;
  - velocity: ±0.12 on each axis, plus `wind × GAS_WIND_DRIFT_FACTOR` while `cloud.life > 0`;
  - motion: an own update branch with drag `1 − 0.3·dt` and no buoyancy;
  - look: life 2.0–2.8, size 1.4–2.2; colour lerps `#a3e635` → `#65a30d`; alpha `0.22 * fade * min(1, 4t) * (1 - t)`;
  - `prewarm`: spawn `round(40 × 2.4 × PARTICLE_DENSITY)` puffs at once with starting age `rand × life`, ignoring `dt`.
- **`gasBurst`:** 48 particles moving outward to about `radius − GAS_HAZE_INSET`, life 1.2–1.8.
- **Per-particle fade:** a `fade` array, set at spawn (default 1).
- **`clear()`:** also zero `rgba` and mark both `rgba` and `size` for upload.
- **Shader:**
  - vertex: `vColor.a *= smoothstep(0.6, 2.0, -mv.z)`;
  - `gl_PointSize = min(<current formula>, uHalfHeight * 0.3)`.

- [ ] **Step 1: Write the failing tests** in `tests/render/hazard-particles.test.ts`.
  - Grids: build terrain with a local `heights(h: (x, z) => number)` helper that fills columns `0..h−1` for x, z in 20..60.
  - The ember sits at `(40.5, h + 0.1, 40.5)` unless a test says otherwise.
  - `REACH`: `Math.sqrt(1.65 ** 2 - 1.1 ** 2)`.
  - Gas tests use an empty `new VoxelGrid()` unless they say otherwise.

```ts
it('burn spots match where a dropped ball actually burns', () => {
  // Terrains:
  //   flat 15
  //   1-drop (x >= 41 → 14)
  //   2-drop (x >= 41 → 13)
  //   step up (x <= 39 → 16)
  //   slid to a wall (step up, ember at x = 40.02)
  //   1-wide stairs (15 − max(0, x − 40))
  //   pillar 1 (x = z = 40 → 16, else 15)
  //   pillar 2 (x = z = 40 → 16, else 14)
  //   cave roof (flat 15 plus a solid slab at y = 19 over x, z 37..44: y = 18 would overlap the drop start)
  // Lattice: x, z = ember + (i + 0.25) * 0.2 for i = -9..8 (never on a block boundary). Skip points beyond 1.65 sideways.
  // Map each point to (u1, u2) = ((r / 1.65)², atan2 / 2π mod 1) and call sampleBurnSpot(waterLevel 0).
  // Truth: drop a ball (radius UNIT_COLLISION_RADIUS) from ember.y + 2.5 at (x, z) with
  //   stepFallingObject(grid, pos, vel, R, -100, 1 / 60) until grounded, at most 400 steps;
  //   it burns if hypot(pos − ember) <= 1.65.
  // Expect, per terrain: drawn-but-not-burned === 0 and burned-but-not-drawn === 0, and on flat ground every
  // true spot has out.y === 15. (Known limit, not tested: a ball perched > 3 blocks above the ground.)
});
it('shoreline: shallow underwater ground burns on the water surface, drowning ground does not', () => {
  // 1-drop terrain, waterLevel 14.5 → some spot with floor(x) >= 41 is true, and all of those have out.y === 14.5;
  // waterLevel 16.5 → every spot is false (the ball would drown)
});
it('gas points stay inside the inset haze volume', () => {
  // lattice (u1, u2, u3), radius 5.5: (dx/4)² + (dy/2.46)² + (dz/4)² <= 1 + 1e-9, and some |dy| > 1.2
});
it('gas puffs never start inside the ground or under water, and move with a drifting cloud', () => {
  // flat 15, cloud { pos: (40, 15, 40), radius: 5.5, life: 0 }, waterLevel 0, dt 0.5 → gas > 0;
  //   no live gas position is inside a solid block;
  //   with waterLevel 16 → no live gas position has y < 16.
  // Seeded random, empty grid: cloud life 2, wind { x: 10, z: 0 } vs life 0, emit dt 0.5,
  //   then 60 × update(1/60) → the mean x shift of live gas exceeds 0.8 vs |shift| < 0.3
});
it('prewarm fills a cloud at once', () => {
  // emitGasCloud(..., dt 0, prewarm true) → gas === Math.round(40 * 2.4);
  // after update(1.5) gas is > 0 and < that number
});
it('every ember shows a core flame, even against a wall or in the air', () => {
  // slid-to-wall terrain; ember at (40.02, 15.1, 40.5) grounded, and
  // { pos: (40, 30, 40), grounded: false }: 30 × emitEmber(dt 1/30) each → fire > 0
});
it('a grounded ember spawns its flames across its burn area', () => {
  // flat 15, 30 × emitEmber(life 4, dt 1/30) WITHOUT update(). The first liveCounts().fire slots of
  // 'fire-particles' all have horizontal distance <= REACH + 0.01 and 15 <= y <= 15.6;
  // the max horizontal distance is > 1.0
});
it('a dying ember keeps its carpet with smaller flames', () => {
  // seeded random, life 4 vs life 0.5, then update(0.001): equal live fire counts;
  // mean 'size' over live slots, dying / healthy < 0.7
});
it('thinner gas for fewer turns left', () => {
  // the same seeded sequence: fade 1 vs fade 0.4, dt 0.5, update(0.3) → max gas alpha ratio toBeCloseTo(0.4, 3)
});
it('droplet trails do not depend on frame rate', () => {
  // burst() once; peak liveCounts().fire over 1.5 s, update(1/60) vs update(1/144) → ratio within [0.75, 1.33]
});
it('a steady molotov uses under half the fire pool; clear() leaves nothing, not even alpha', () => {
  // 12 grounded embers 2 apart, 300 frames of emitEmber + update(1/60) → fire < FIRE_POOL_SIZE / 2;
  // plus a cloud; clear() → counts all 0 and every 'rgba' alpha in all three Points is 0;
  // dispose() twice does not throw
});
```

- [ ] **Step 2: Run** `npx vitest run tests/render/hazard-particles.test.ts`. Expected: FAIL (module/exports missing).
- [ ] **Step 3: Implement** the rename, the export in `HazardSystem.ts`, the API, the starting values and the shader change. If the oracle test runs over 5 s, coarsen its lattice; do not raise the timeout.
- [ ] **Step 4: Run** `npx vitest run tests/render/hazard-particles.test.ts && npm run typecheck`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `feat(render): HazardParticles with fire carpet and gas haze`.

### Task 2: EffectsRenderer renders fire and gas only through particles

**Files:**
- Modify: `src/render/EffectsRenderer.ts`
- Modify: `tests/render/effects-renderer.test.ts`

**Interfaces:**
- Consumes: Task 1's `HazardParticles` API.
- Produces: `EffectsRenderer.particles: HazardParticles` (public readonly). Its `group` is a child of `effects-root`, not of `hazards`.

- [ ] **Step 1: Update the tests first** in `tests/render/effects-renderer.test.ts`:
  - **Delete** these tests:
    - `emberLook burns, then smolders out…`;
    - `each pooled ember draws 3 flame layers…`;
    - `the ground glow is only shown under grounded embers`;
    - `fire smoke stays under the cap…`.

    Also delete the `emberLook`, `FIRE_SMOLDER_SECONDS` and `MAX_FIRE_SMOKE_PUFFS` imports.
  - **`a settled gas cloud stays visible and is drawn as the damage ellipsoid`:**
    - the group scale is exactly `(5.5, 5.5 * GAS_CLOUD_VERTICAL_SCALE, 5.5)` and the shell scale is 1;
    - the shell is the group's only child and is still `BackSide`;
    - drop the pulse and inner-lobe assertions.
  - **`syncs Wave 1 projectiles, pooled fire embers & gas clouds…`:**
    - drop the `fire-ember-*` visibility assertions and keep the gas cloud ones;
    - after `fx.clear()`, `fx.particles.liveCounts()` equals `{ fire: 0, smoke: 0, gas: 0 }`.
  - **Wave 1 SimEvents test:**
    - replace the `fire-shatter-flash` assertion with `fire > 0`;
    - add `gas > 0` (the gas burst);
    - keep the `gas-release-ring` assertion.
  - **Replace `fire shatter throws a fireball…`** with `fire shatter bursts particles that burn out`:
    - `FIRE_SHATTER` with count 6 → `fire >= 80` and `smoke >= 10`;
    - after 30 × `update(0.1)` → both 0.
  - **New test:** `hazard particles never come from fog-hidden fire or gas, a pause emits nothing, and a viewer change clears them`.
    - Setup: the old smoke test's fog setup (team 0 at (40, 16, 40), team 1 at (96, 16, 96), vision 18). Embers are pushed with `grounded: true`.
    - Each frame runs in the real loop order: `syncEntities(engine, time, false, viewer)`, then `update(dt)`, for 120 frames.
    - Cases:
      1. 36 embers and a cloud, all at (96, 16, 96), viewer 0 → all counts 0;
      2. visible embers at (30 + 2i, 15.1, 40) and a cloud at (40, 16, 40), viewer 0, `dt = 0` from frame 0 → all counts 0;
      3. the same with `dt = 1/60` → `fire`, `smoke` and `gas` > 0;
      4. then one `syncEntities` with viewer 1 → all counts 0.
- [ ] **Step 2: Run** `npx vitest run tests/render/effects-renderer.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in `src/render/EffectsRenderer.ts`:
  - Delete everything that only served the mesh fire and gas lobes:
    - `EmberPoolEntry`, `emberPool`, the flame cones, the ground glow and their materials;
    - `emberLook`/`EmberLook`, `FIRE_SMOLDER_SECONDS`, `FLAME_LAYERS`, `MAX_POOLED_EMBERS`, `MAX_FIRE_SMOKE_PUFFS`, `FIRE_SMOKE_PER_SECOND`, `FIRE_SPARKS_PER_SECOND`, `SHATTER_*`;
    - `fireAmbientLive`, `fireSpawnStart`, `emberLookScratch`;
    - `spawnFireShatterVfx`, `spawnFireSmokePuff`, `spawnFireSpark`;
    - `hash01`, the gas lobes, `outerMat`/`innerMat`, the pulse and the rotation;
    - `PARTICLE_FIRE` (in `HazardParticles.ts` too).
  - **`syncHazards`:**
    - Viewer change: `const viewerChanged = viewerTeamIndex !== this.lastViewer`, with `private lastViewer: number | null | undefined`. If it changed, call `this.particles.clear()`, then store `viewerTeamIndex` in `lastViewer`.
    - Each visible ember: `this.particles.emitEmber(ember, engine.grid, engine.waterLevel, this.fireSpawnDt)`.
    - Each visible cloud:
      - place the pool group at `cloud.pos` with scale `(r, r * GAS_CLOUD_VERTICAL_SCALE, r)`;
      - set the shell opacity;
      - call `emitGasCloud(cloud, gasCloudOpacityScale(cloud.turnEndsLeft), engine.wind, engine.grid, engine.waterLevel, this.fireSpawnDt, viewerChanged)`.
  - **`handleEvents`:**
    - `FIRE_SHATTER`: call `burst`;
    - `GAS_RELEASE`: keep `spawnGasReleaseVfx` and add `gasBurst`.
  - **`update`, `clear`, `dispose`** call through to `particles`.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck`. Expected:
  - all tests pass;
  - `grep -n "PARTICLE_FIRE\|emberLook\|fire-flame-layer\|hash01\|FIRE_SMOLDER" src` finds nothing.
- [ ] **Step 5: Commit** `feat(render): fire and gas render only through particles`.

### Task 3: Check it in a real match (controller)

**Files:** constants in `src/render/HazardParticles.ts` only, if tuning is needed.

- [ ] **Step 1:** Run `npm run build`, then `PORT=8791 npm start` in the background.
- [ ] **Step 2:** Copy `/private/tmp/claude-501/s/412035665528/scratchpad/pw/fire.cjs`, set the port to 8791, and drop the `?particles` query. Capture:
  - a molotov;
  - a napalm strike;
  - a mustard gas throw;
  - first-person view (V) inside gas;
  - a shoreline fire.
- [ ] **Step 3:** Check the frames:
  - fire patches read as filled areas about 2.5 blocks wide on flat ground, and they merge;
  - no flames on a step above an ember, and an ember against a wall still shows its core flame;
  - the haze stays inside the shell;
  - the first-person view inside gas is readable;
  - no `pageerror` or console errors.

  Frame rate is not judged (software renderer). Tune only the constants, then rerun Task 1's tests.
- [ ] **Step 4:** Commit any tuning as `tune(render): particle fire/gas density`. Stop the 8791 server by its task id.
