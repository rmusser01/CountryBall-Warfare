# Particle Fire & Gas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fire and mustard gas render only as particles. Each burning ember covers exactly the ground where a standing ball would be burned with flames on the block surface. Gas is drifting haze inside its damage ellipsoid. The PR #5 mesh fire and gas lobes are deleted.

**Architecture:** The trial's `src/render/FireParticles.ts` (CPU-simulated `THREE.Points` ring buffers) becomes `src/render/HazardParticles.ts`, with a third pool for gas and two pure sampling functions:
- a burn spot where a standing ball would be burned;
- a point in the gas haze volume.

`EffectsRenderer` keeps fog gating and calls the module for each visible ember or cloud. All mesh fire code and the gas lobes go.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3 (node env).

**Spec:** `docs/superpowers/specs/2026-12-19-particle-fire-gas-design.md` (read its "How far fire reaches" section).

## Global Constraints

- Render-only: no changes under `src/sim`, `src/net` or `server`. No new dependencies.
- Import, never copy:
  - `FIRE_EMBER_BURN_RADIUS` (1.65) and `GAS_CLOUD_VERTICAL_SCALE` (0.72) from `src/sim/game/HazardSystem.ts`;
  - `UNIT_COLLISION_RADIUS` (1.2) from `src/sim/game/Types.ts`.
- Standing-ball test: a ball standing on block-top height `sy` is burned when `hypot(dx, dz, sy + UNIT_COLLISION_RADIUS - ember.y) <= FIRE_EMBER_BURN_RADIUS`.
- Particles are emitted only for embers and clouds the viewer can see (`viewerTeamIndex === null || engine.fog.isPointVisible(viewerTeamIndex, pos)`). When the viewer changes, all particles are cleared. A paused frame (`update(0)`) emits nothing.
- Every emission rate is per second (`Math.floor(rate * dt + Math.random())` or `Math.random() < rate * dt`), never per frame.
- Pools are fixed-size ring buffers that overwrite their oldest particle: fire 4096, smoke 768, gas 2048.
- `renderOrder`: gas 3, smoke 4, fire 5 (the water is 2 and writes no depth).
- Fire uses `THREE.NormalBlending` (additive washes to white on the bright scene). Zero `PointLight`s.
- Gas shell: keep the `gas-cloud-shell` mesh (BackSide, opacity `0.12 * gasCloudOpacityScale(turnEndsLeft)`) exactly on the damage ellipsoid. Keep the `gas-release-ring` transient.
- `Math.random` is fine in render code. Tests that compare two random runs stub it with a seeded generator.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Verify with `npm run typecheck` and `npx vitest run` from the worktree root.

## Review Focus

1. Ember next to a step up: the higher ground is never burned, so no flames go there. Test in Task 1.
2. Ember on a cliff edge: spots over the drop emit nothing; no floating flames. Test in Task 1.
3. Ember in a cave: flames never land on the roof. Test in Task 1.
4. Falling (not grounded) ember: drawn as a compact fireball, not invisible for lack of ground. Test in Task 1.
5. Fog: hidden embers and clouds, a paused game, and a viewer change on a shared screen all leave no particles. Test in Task 2.

---

### Task 1: HazardParticles module (fire carpet, gas haze, sampling, sprite safety)

**Files:**
- Rename: `src/render/FireParticles.ts` → `src/render/HazardParticles.ts` (`git mv`), class `FireParticles` → `HazardParticles`
- Test: `tests/render/hazard-particles.test.ts` (create)
- Modify: `src/render/EffectsRenderer.ts` only to keep it compiling: the import/class name, and the one `emitEmber` call becomes `emitEmber(ember, engine.grid, engine.waterLevel, dt)`

**Interfaces:**
- Produces (exports from `src/render/HazardParticles.ts`):
  - `FIRE_POOL_SIZE = 4096`, `SMOKE_POOL_SIZE = 768`, `GAS_POOL_SIZE = 2048`, `GAS_HAZE_FILL = 0.8`
  - `sampleBurnSpot(grid: VoxelGrid, center: Vec3, waterLevel: number, u1: number, u2: number, out: Vec3): boolean`
    1. Take `x, z` at `r = FIRE_EMBER_BURN_RADIUS * sqrt(u1)`, `θ = 2π * u2` around `center`.
    2. In column `(floor(x), floor(z))`, scan `y` from `floor(center.y) - 1` down to `floor(center.y) - 3`. The first `y` with `isSolid(x, y, z) && !isSolid(x, y + 1, z)` gives `sy = y + 1`.
    3. Return `true` with `out = (x, sy, z)` only if the standing-ball test passes and `sy > waterLevel`. Otherwise return `false`.
  - `sampleGasPoint(cloud: Pick<GasCloudState, 'pos' | 'radius'>, u1: number, u2: number, u3: number, out: Vec3): void`: a point uniform inside the cloud ellipsoid scaled by `GAS_HAZE_FILL`. The direction comes from `u1, u2`, the distance is `cbrt(u3)`, and the vertical axis is × `GAS_CLOUD_VERTICAL_SCALE`.
  - `class HazardParticles` has `readonly group: THREE.Group`. Its children are Points named `gas-particles`, `fire-smoke-particles` and `fire-particles`, with `renderOrder` 3, 4 and 5. Methods:
    - `emitEmber(ember: Pick<FireEmberState, 'pos' | 'grounded' | 'life'>, grid: VoxelGrid, waterLevel: number, dt: number): void`
    - `emitGasCloud(cloud: Pick<GasCloudState, 'pos' | 'radius'>, fade: number, grid: VoxelGrid, dt: number): void`. `fade` is the caller's `gasCloudOpacityScale(turnEndsLeft)`, multiplied into each spawned particle's alpha. Points inside solid blocks are skipped.
    - `burst(pos: Vec3, count: number): void` (the napalm shatter, as in the trial)
    - `gasBurst(pos: Vec3, radius: number): void`
    - `update(dt: number): void`, `clear(): void`, `dispose(): void`
    - `liveCounts(): { fire: number; smoke: number; gas: number }`: return each pool's tracked `live` count. It goes up on a spawn into a dead slot, is recounted in `update`, and is zeroed in `clear`.
- Leave `PARTICLE_FIRE` exported as it is; Task 2 deletes it and its uses.

Starting values (tune only in Task 3):
- Grounded ember:
  - flames: 90 `sampleBurnSpot` attempts per second; a rejected attempt emits nothing. Each flame starts at `y = spot.y + rand(0, 0.15)`, with velocity `(±0.15, 0.9–1.7, ±0.15)`, life 0.45–0.75 and size `rand(0.7, 1.1) * min(1, life)`. That size factor is the whole burn-out; there is no `Ember`/smolder kind (delete it);
  - sparks: 4/s;
  - smoke: 6 attempts per second at burn spots, 0.8 above.
- Airborne ember (`grounded === false`): the trial's compact fireball, 55/s within 0.38 of `pos`, with no snapping and no smoke.
- Droplet trails: `Math.random() < 30 * dt` per droplet per update (it was 0.55 per frame).
- Gas haze: a new `Gas` kind.
  - 40/s at `sampleGasPoint`, skipping solid points;
  - velocity ±0.12 on each axis, life 2.0–2.8, size 1.4–2.2;
  - colour lerps `#a3e635` → `#65a30d`;
  - alpha `0.22 * fade * min(1, 4t) * (1 - t)`.
- `gasBurst`: 48 particles moving outward to about `0.8 * radius`, life 1.2–1.8.
- A per-particle `fade` array, set at spawn (default 1).
- Shader:
  - vertex: `vColor.a *= smoothstep(0.6, 2.0, -mv.z)`;
  - `gl_PointSize = min(<current formula>, uHalfHeight * 0.6)`.

- [ ] **Step 1: Write the failing tests** in `tests/render/hazard-particles.test.ts`.
  - Grid: a local flat grid with surface block `y = 14` over x, z in 20..80.
  - Ember: stands at `{ x: 40, y: 15.1, z: 40 }`.
  - `u` values: a fixed 16×16 lattice in `[0, 1)`.
  - `REACH`: `Math.sqrt(1.65 ** 2 - 1.1 ** 2)` (≈ 1.2298).
  - Gas tests use an empty `new VoxelGrid()`.

```ts
it('burn spots cover exactly where a standing ball burns', () => {
  // flat: every true spot has y === 15 and horizontal distance <= REACH + 1e-6;
  // every lattice point with horizontal distance <= REACH - 0.01 returns true;
  // every lattice point with horizontal distance > REACH + 0.01 returns false
});
it('a step up never burns, one block down reaches further', () => {
  // step: set y = 15 solid for x >= 41 → every spot with floor(x) >= 41 is false;
  // drop: clear y = 14 for x >= 41 (surface 13) → true spots there have y === 14,
  // and some true spot has horizontal distance > 1.4
});
it('a spot over a cliff edge emits nothing', () => {
  // clear columns x >= 41 down to y = 10 → spots with floor(x) >= 41 are false;
  // some spot with floor(x) <= 39 is still true
});
it('a cave roof above the ember is never chosen', () => {
  // 1-block roof slab at y = 17 over the circle → every true spot has y === 15, and some are true
});
it('no flames on ground at or below the water line', () => {
  // waterLevel 15 → every spot is false; waterLevel 14.5 → some spot is true
});
it('gas points stay inside the haze volume', () => {
  // lattice (u1, u2, u3): isInsideGasCloud({ pos, radius: 5.5 * GAS_HAZE_FILL }, out) === true,
  // and some point has |dy| > 0.5 * 5.5 * GAS_HAZE_FILL * GAS_CLOUD_VERTICAL_SCALE
});
it('a grounded ember spawns its flames across its burn area', () => {
  // emitEmber(ember life 4, grid, 0, 1 / 30) 30 times WITHOUT update(). For the first
  // liveCounts().fire slots of the 'fire-particles' position attribute: horizontal distance
  // <= REACH + 0.01 and 15 <= y <= 15.6 (sparks start 0.4 above the ember); max distance > 1.0
});
it('a dying ember keeps its carpet with smaller flames', () => {
  // seeded Math.random; same emission for life 4 and life 0.5, then update(0.001):
  // live fire counts equal; mean of the 'size' attribute over live slots: dying / healthy < 0.7
});
it('a falling ember still burns as a fireball', () => {
  // { pos: { x: 40, y: 30, z: 40 }, grounded: false, life: 4 }: 10 × emitEmber(dt 1/30) → fire > 0
});
it('thinner gas for fewer turns left', () => {
  // the same seeded Math.random sequence for each of two instances: emitGasCloud(cloud, 1, …, 0.5)
  // vs emitGasCloud(cloud, 0.4, …, 0.5), update(0.3); max 'gas-particles' alpha ratio toBeCloseTo(0.4, 3)
});
it('gas puffs never start inside the ground', () => {
  // cloud at (40, 15, 40) over the flat grid: after one emit, no live gas position is inside a solid block
});
it('droplet trails do not depend on frame rate', () => {
  // burst() once, no embers; peak liveCounts().fire over 1.5 s at update(1/60) vs update(1/144):
  // ratio within [0.75, 1.33]
});
it('a steady molotov uses under half the fire pool, and clear() empties every pool', () => {
  // 12 grounded embers 2 apart, 300 frames of emitEmber + update(1/60): fire < FIRE_POOL_SIZE / 2,
  // smoke < SMOKE_POOL_SIZE; clear() → { fire: 0, smoke: 0, gas: 0 }; dispose() twice does not throw
});
```

- [ ] **Step 2: Run** `npx vitest run tests/render/hazard-particles.test.ts`. Expected: FAIL (module/exports missing).
- [ ] **Step 3: Implement** the rename, the exports above, the starting values and the shader change in `src/render/HazardParticles.ts`.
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
  - Delete these tests:
    - `emberLook burns, then smolders out…`;
    - `each pooled ember draws 3 flame layers…`;
    - `the ground glow is only shown under grounded embers`;
    - `fire smoke stays under the cap…`.

    Also delete the `emberLook`, `FIRE_SMOLDER_SECONDS` and `MAX_FIRE_SMOKE_PUFFS` imports.
  - `a settled gas cloud stays visible and is drawn as the damage ellipsoid`:
    - the group scale is exactly `(5.5, 5.5 * GAS_CLOUD_VERTICAL_SCALE, 5.5)` and the shell scale is 1;
    - the shell is the group's only child and is still `BackSide`;
    - drop the pulse and inner-lobe assertions.
  - `syncs Wave 1 projectiles, pooled fire embers & gas clouds…`:
    - drop the `fire-ember-*` visibility assertions and keep the gas cloud ones;
    - after `fx.clear()`, also expect `fx.particles.liveCounts()` to equal `{ fire: 0, smoke: 0, gas: 0 }`.
  - Wave 1 SimEvents test:
    - replace the `fire-shatter-flash` assertion with `expect(fx.particles.liveCounts().fire).toBeGreaterThan(0)`;
    - add `expect(fx.particles.liveCounts().gas).toBeGreaterThan(0)` (the gas burst);
    - keep the `gas-release-ring` assertion.
  - Replace `fire shatter throws a fireball…` with `fire shatter bursts particles that burn out`:
    - `FIRE_SHATTER` with count 6 → `fire >= 80` and `smoke >= 10`;
    - after 30 × `update(0.1)` with no embers → `fire === 0 && smoke === 0`.
  - New test: `hazard particles never come from fog-hidden fire or gas, a pause emits nothing, and a viewer change clears them`.
    - Setup: copy the old smoke test's fog setup (team 0 unit at (40, 16, 40), team 1 unit at (96, 16, 96), vision 18).
    - Each frame is `update(dt)` then `syncEntities(engine, time, false, viewer)`, for 120 frames.
    - Cases:
      1. 36 embers and one cloud, all at (96, 16, 96), viewer 0 → all counts 0;
      2. visible embers at (30 + 2i, 15.1, 40) plus a cloud at (40, 16, 40), viewer 0, `update(0)` → all counts 0;
      3. the same with `update(1/60)` → `fire`, `smoke` and `gas` all > 0;
      4. then one `syncEntities` with viewer 1, without `update` → all counts 0.
- [ ] **Step 2: Run** `npx vitest run tests/render/effects-renderer.test.ts`. Expected: FAIL (no `particles`, lobes still present).
- [ ] **Step 3: Implement** in `src/render/EffectsRenderer.ts`:
  - Delete the ember pool and everything that only served the mesh fire:
    - `EmberPoolEntry`, `emberPool`, the flame cones, the ground glow and their materials;
    - `emberLook`/`EmberLook`, `FIRE_SMOLDER_SECONDS`, `FLAME_LAYERS`, `MAX_POOLED_EMBERS`, `MAX_FIRE_SMOKE_PUFFS`, `FIRE_SMOKE_PER_SECOND`, `FIRE_SPARKS_PER_SECOND`, `SHATTER_*`;
    - `fireAmbientLive`, `fireSpawnStart`, `emberLookScratch`;
    - `spawnFireShatterVfx`, `spawnFireSmokePuff`, `spawnFireSpark`;
    - `hash01`, the gas lobes, `outerMat`/`innerMat`, the pulse and the rotation;
    - `PARTICLE_FIRE` (delete it from `HazardParticles.ts` as well).
  - `syncHazards`:
    - Clearing: track `private lastViewer: number | null | undefined`. If `viewerTeamIndex !== this.lastViewer`, call `this.particles.clear()` before emitting, then store `viewerTeamIndex` in `lastViewer`.
    - Each visible ember: call `this.particles.emitEmber(ember, engine.grid, engine.waterLevel, this.fireSpawnDt)`.
    - Each visible cloud:
      - place its pool group at `cloud.pos` with scale `(r, r * GAS_CLOUD_VERTICAL_SCALE, r)`;
      - set the shell opacity;
      - call `emitGasCloud(cloud, gasCloudOpacityScale(cloud.turnEndsLeft), engine.grid, this.fireSpawnDt)`.
  - `handleEvents`:
    - `FIRE_SHATTER`: call `this.particles.burst(pos, count)`;
    - `GAS_RELEASE`: keep `spawnGasReleaseVfx`, and also call `this.particles.gasBurst(pos, radius)`.
  - `update`, `clear` and `dispose` call through to `particles`, as the trial already does.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck`. Expected:
  - all tests pass, with count = previous 479 − deleted + added;
  - no type errors;
  - `grep -n "PARTICLE_FIRE\|emberLook\|fire-flame-layer\|hash01\|FIRE_SMOLDER" src` finds nothing.
- [ ] **Step 5: Commit** `feat(render): fire and gas render only through particles`.

### Task 3: Check it in a real match (controller)

**Files:** constants in `src/render/HazardParticles.ts` only, if tuning is needed.

- [ ] **Step 1:** Run `npm run build`, then `PORT=8791 npm start` in the background.
- [ ] **Step 2:** Copy `/private/tmp/claude-501/s/412035665528/scratchpad/pw/fire.cjs`, set the port to 8791, and drop the `?particles` query. Capture frames for:
  - a molotov;
  - a napalm strike;
  - a mustard gas throw;
  - first-person view (press V) inside the gas cloud;
  - a shoreline fire.
- [ ] **Step 3:** Check the frames:
  - each fire patch reads as a filled area about 2.5 blocks wide on flat ground, and patches merge;
  - no flames on the step above an ember or floating over a cliff edge;
  - the gas haze stays inside the shell and above the ground;
  - inside the gas, the first-person view stays readable (no giant blotches);
  - no `pageerror` or console errors.

  Frame rate is not judged here (software renderer). If density or size is off, adjust only the starting-value constants, then rerun Task 1's tests.
- [ ] **Step 4:** If anything changed, commit `tune(render): particle fire/gas density`. Stop the 8791 server by its task id.
