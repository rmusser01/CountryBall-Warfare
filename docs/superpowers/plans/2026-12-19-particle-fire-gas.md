# Particle Fire & Gas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fire and mustard gas render only as particles: each burning ember fills its whole 1.65 burn circle with flames on the block surface, gas is drifting haze inside its damage ellipsoid, and the PR #5 mesh fire and gas lobes are deleted.

**Architecture:** The trial's `src/render/FireParticles.ts` (CPU-simulated `THREE.Points` ring buffers) becomes `src/render/HazardParticles.ts` with a third pool for gas and two pure sampling functions (burn spot on the surface, point in the gas ellipsoid). `EffectsRenderer` keeps fog gating and calls it per visible ember/cloud; all mesh fire code and gas lobes go.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3 (node env).

**Spec:** `docs/superpowers/specs/2026-12-19-particle-fire-gas-design.md`

## Global Constraints

- Render-only: no changes under `src/sim`, `src/net` or `server`. No new dependencies.
- Burn circle radius is `FIRE_EMBER_BURN_RADIUS` (1.65), imported from `src/sim/game/HazardSystem.ts`, never copied. The gas ellipsoid is `radius` horizontally and `radius * GAS_CLOUD_VERTICAL_SCALE` (0.72) vertically, also imported.
- Particles are emitted only for embers and clouds the viewer can see (`viewerTeamIndex === null || engine.fog.isPointVisible(viewerTeamIndex, pos)`). A paused frame (`update(0)`) emits nothing.
- Fixed-size ring buffers that overwrite their oldest particle: fire 4096, smoke 768, gas 2048.
- Fire uses `THREE.NormalBlending` (additive washes to white on the bright scene). Zero `PointLight`s.
- Keep the gas shell mesh (`gas-cloud-shell`, BackSide, opacity `0.12 * gasCloudOpacityScale(turnEndsLeft)`) exactly on the damage ellipsoid, and keep the `gas-release-ring` transient.
- `Math.random` is fine in render code.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Verify with `npm run typecheck` and `npx vitest run` from the worktree root.

## Review Focus

1. Ember on a cliff edge: spots over the drop (no surface within 2 blocks) emit nothing; no floating flames. Test in Task 1.
2. Ember in a cave or under an overhang: flames sit on the floor near the ember, not on the roof (`getSurfaceY` would pick the roof). Test in Task 1.
3. Fire at the waterline: no flames on ground at or below `waterLevel`. Test in Task 1.
4. Falling (not grounded) ember: still drawn as a compact fireball at its position, not invisible for lack of ground. Test in Task 1.
5. Fog-hidden embers/clouds and a paused game emit no particles at all. Test in Task 2.

---

### Task 1: HazardParticles module (fire carpet, gas haze, sampling)

**Files:**
- Rename: `src/render/FireParticles.ts` → `src/render/HazardParticles.ts` (`git mv`), class `FireParticles` → `HazardParticles`
- Test: `tests/render/hazard-particles.test.ts` (create)
- Modify: `src/render/EffectsRenderer.ts` only to keep it compiling: the import/class name, and the one `emitEmber` call becomes `emitEmber(ember, look.smoldering, engine.grid, engine.waterLevel, dt)`

**Interfaces:**
- Produces (exports from `src/render/HazardParticles.ts`):
  - `FIRE_POOL_SIZE = 4096`, `SMOKE_POOL_SIZE = 768`, `GAS_POOL_SIZE = 2048`
  - `sampleBurnSpot(grid: VoxelGrid, center: Vec3, waterLevel: number, u1: number, u2: number, out: Vec3): boolean`: point uniform in the circle of radius `FIRE_EMBER_BURN_RADIUS` around `center` (`r = R * sqrt(u1)`, `θ = 2π * u2`), snapped to the top of a block. In column `(floor(x), floor(z))`, among `y` in `floor(center.y) - 2 … floor(center.y) + 2` with `isSolid(x, y, z) && !isSolid(x, y + 1, z)`, take the one whose top face `y + 1` is closest to the ember's own floor `floor(center.y)` (ties go to the lower one) and set `out.y = y + 1`. Return `false` if none is found or if `out.y <= waterLevel`.
  - `sampleGasPoint(cloud: Pick<GasCloudState, 'pos' | 'radius'>, u1: number, u2: number, u3: number, out: Vec3): void`: uniform inside the damage ellipsoid (random direction from `u1, u2`, distance `cbrt(u3)`, vertical axis × `GAS_CLOUD_VERTICAL_SCALE`).
  - `class HazardParticles` with `readonly group: THREE.Group` (children: Points named `gas-particles`, `fire-smoke-particles`, `fire-particles`; `renderOrder` 1, 2, 3) and:
    - `emitEmber(ember: Pick<FireEmberState, 'pos' | 'grounded'>, smoldering: boolean, grid: VoxelGrid, waterLevel: number, dt: number): void`
    - `emitGasCloud(cloud: Pick<GasCloudState, 'pos' | 'radius'>, fade: number, dt: number): void` (`fade` is the caller's `gasCloudOpacityScale(turnEndsLeft)`, multiplied into each spawned particle's alpha)
    - `burst(pos: Vec3, count: number): void` (napalm shatter, as in the trial)
    - `gasBurst(pos: Vec3, radius: number): void`
    - `update(dt: number): void`, `clear(): void`, `dispose(): void`
    - `liveCounts(): { fire: number; smoke: number; gas: number }`: exact scan of particles with `age < life`.
- Leave `PARTICLE_FIRE` exported as it is; Task 2 deletes it and its uses.

Starting values (tune only in Task 3). The emission count per call is `Math.floor(rate * dt + Math.random())`.
- Grounded, burning: flames 90/s at `sampleBurnSpot` spots (`y = spot.y + rand(0, 0.15)`, vel `(±0.15, 0.9–1.7, ±0.15)`, life 0.45–0.75, size 0.7–1.1); sparks 4/s; smoke 6/s at burn spots, 0.8 above.
- Grounded, smoldering: `Ember` kind 14/s at burn spots; smoke 3/s.
- Airborne (`grounded === false`): the trial's compact fireball, 55/s within 0.38 of `pos`, no surface snapping, no smoke.
- Gas haze: new `Gas` kind, 40/s at `sampleGasPoint`, vel ±0.25 on each axis, life 2.0–2.8, size 1.6–2.6. Colour lerps `#a3e635` → `#65a30d`, alpha `0.22 * fade * min(1, 4t) * (1 - t)`. `gasBurst`: 48 particles moving outward to about `radius`, life 1.2–1.8.
- Add a per-particle `fade` array, set at spawn (default 1).

- [ ] **Step 1: Write the failing tests** in `tests/render/hazard-particles.test.ts`. Use a local flat grid: surface block `y = 14` over x, z in 20..80; an ember stands at `{ x: 40, y: 15.1, z: 40 }`. `u` values come from a fixed 12×12 lattice in `[0, 1)`.

```ts
it('burn spots fill the whole burn circle on the block surface', () => {
  // every spot: true, y === 15, horizontal distance <= FIRE_EMBER_BURN_RADIUS + 1e-9
  // and the farthest spot is > 1.2 from the centre (the circle is covered, not just the middle)
});
it('a spot over a cliff edge emits nothing', () => {
  // clear columns x >= 41 down to y = 10 → spots with floor(x) >= 41 return false
});
it('in a cave the flames sit on the floor, not the roof', () => {
  // add a 1-block roof slab at y = 17 (air above it) over the circle, inside the scan range
  // → every true spot has y === 15 (nearest surface to the ember, not the roof top at 18)
});
it('no flames on ground at or below the water line', () => {
  // waterLevel 15 → every spot returns false; waterLevel 14.5 → spots return true
});
it('gas points stay inside the damage ellipsoid', () => {
  // for the lattice of (u1, u2, u3): isInsideGasCloud({ pos, radius: 5.5 }, out) === true,
  // and some point has |dy| > 0.5 * 5.5 * GAS_CLOUD_VERTICAL_SCALE (it fills vertically too)
});
it('a grounded ember spawns its flames across the burn circle', () => {
  // new HazardParticles(); emitEmber(ember, false, grid, 0, 1 / 30) ten times WITHOUT update();
  // read the 'fire-particles' Points position attribute for the first liveCounts().fire slots:
  // every one has horizontal distance <= 1.65 + 0.01 and 15 <= y <= 15.2 (flames and sparks;
  // sparks spawn 0.4 above the ember: allow y <= 15.6). Max distance > 1.2.
});
it('a falling ember still burns as a fireball', () => {
  // ember { pos: { x: 40, y: 30, z: 40 }, grounded: false }: emitEmber with dt 1/30, 10× → liveCounts().fire > 0
});
it('thinner gas for fewer turns left', () => {
  // two HazardParticles; emitGasCloud(cloud, 1, 0.5) vs emitGasCloud(cloud, 0.4, 0.5); update(0.3);
  // max alpha in the 'gas-particles' rgba attribute: ratio ≈ 0.4 (toBeCloseTo(0.4, 1))
});
it('pools never grow past their caps, and clear() empties them', () => {
  // 36 grounded embers × 300 frames of emitEmber + update(1/60), plus 12 clouds and 5 burst()s:
  // fire <= FIRE_POOL_SIZE, smoke <= SMOKE_POOL_SIZE, gas <= GAS_POOL_SIZE, all > 0;
  // clear() → { fire: 0, smoke: 0, gas: 0 }; dispose() twice does not throw
});
```

- [ ] **Step 2: Run** `npx vitest run tests/render/hazard-particles.test.ts`. Expected: FAIL (module/exports missing).
- [ ] **Step 3: Implement** the rename, the exports above and the starting values in `src/render/HazardParticles.ts`.
- [ ] **Step 4: Run** `npx vitest run tests/render/hazard-particles.test.ts && npm run typecheck`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `feat(render): HazardParticles with fire carpet and gas haze`.

### Task 2: EffectsRenderer renders fire and gas only through particles

**Files:**
- Modify: `src/render/EffectsRenderer.ts`
- Modify: `tests/render/effects-renderer.test.ts`

**Interfaces:**
- Consumes: Task 1's `HazardParticles` API.
- Produces: `EffectsRenderer.particles: HazardParticles` (public readonly; its `group` is a child of `effects-root`, not of `hazards`).

- [ ] **Step 1: Update the tests first** in `tests/render/effects-renderer.test.ts`:
  - Delete the tests `emberLook burns, then smolders out…`, `each pooled ember draws 3 flame layers…`, `the ground glow is only shown under grounded embers`, `fire smoke stays under the cap…`, and the `emberLook`, `FIRE_SMOLDER_SECONDS` and `MAX_FIRE_SMOKE_PUFFS` imports.
  - `a settled gas cloud stays visible and is drawn as the damage ellipsoid`: the group scale is exactly `(5.5, 5.5 * GAS_CLOUD_VERTICAL_SCALE, 5.5)` and the shell scale is 1. The shell is the group's only child and is still `BackSide`. Drop the pulse and inner-lobe assertions.
  - `syncs Wave 1 projectiles, pooled fire embers & gas clouds…`: drop the `fire-ember-*` visibility assertions and keep the gas cloud ones. After `fx.clear()`, also expect `fx.particles.liveCounts()` to equal `{ fire: 0, smoke: 0, gas: 0 }`.
  - Wave 1 SimEvents test: replace `fire-shatter-flash` with `expect(fx.particles.liveCounts().fire).toBeGreaterThan(0)` and add `expect(fx.particles.liveCounts().gas).toBeGreaterThan(0)` (gas burst). Keep the `gas-release-ring` assertion.
  - Replace `fire shatter throws a fireball…` with `fire shatter bursts particles that burn out`: `FIRE_SHATTER` with count 6 → `fire >= 80`, `smoke >= 10`. After 30 × `update(0.1)` with no embers: `fire === 0 && smoke === 0`.
  - New: `hazard particles never come from fog-hidden fire or gas, and a pause emits nothing`. Use the fog setup of the old smoke test (viewer team 0 at (40, 16, 40), vision 18). Place 36 embers and one cloud, running 120 frames of `update(dt)` then `syncEntities`:
    - all at (96, 16, 96) with viewer 0 → all counts 0;
    - visible with `update(0)` → all counts 0;
    - visible at (30 + 2i, 15.1, 40) plus the cloud at (40, 16, 40) with viewer 0 → `fire`, `smoke` and `gas` all > 0.
- [ ] **Step 2: Run** `npx vitest run tests/render/effects-renderer.test.ts`. Expected: FAIL (no `particles`, lobes still present).
- [ ] **Step 3: Implement** in `src/render/EffectsRenderer.ts`:
  - Delete the ember pool and everything that only served mesh fire:
    - `EmberPoolEntry`, `emberPool`, flame cones, ground glow and their materials;
    - `emberLook` and `EmberLook`, `FLAME_LAYERS`, `MAX_POOLED_EMBERS`, `MAX_FIRE_SMOKE_PUFFS`, `FIRE_SMOKE_PER_SECOND`, `FIRE_SPARKS_PER_SECOND`, `SHATTER_*`;
    - `fireAmbientLive`, `fireSpawnStart`, `emberLookScratch`;
    - `spawnFireShatterVfx`, `spawnFireSmokePuff`, `spawnFireSpark`;
    - `hash01`, the gas lobes, `outerMat` and `innerMat`, the pulse and the rotation;
    - `PARTICLE_FIRE`.

    Keep `FIRE_SMOLDER_SECONDS = 1.0` as a module-local constant.
  - `syncHazards`: for each visible ember, call `this.particles.emitEmber(ember, ember.life < FIRE_SMOLDER_SECONDS, engine.grid, engine.waterLevel, this.fireSpawnDt)`. For each visible cloud, show its pool group at `cloud.pos` with scale `(r, r * GAS_CLOUD_VERTICAL_SCALE, r)`, set the shell opacity, and call `emitGasCloud(cloud, gasCloudOpacityScale(cloud.turnEndsLeft), this.fireSpawnDt)`.
  - `handleEvents`: on `FIRE_SHATTER` call `this.particles.burst(pos, count)`. On `GAS_RELEASE`, keep `spawnGasReleaseVfx` and also call `this.particles.gasBurst(pos, radius)`.
  - `update`, `clear` and `dispose` call through to `particles`, as the trial already does.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck`. Expected: all tests pass (count = previous 479 − deleted + added), no type errors; `grep -n "PARTICLE_FIRE\|emberLook\|fire-flame-layer\|hash01" src` finds nothing.
- [ ] **Step 5: Commit** `feat(render): fire and gas render only through particles`.

### Task 3: Check it in a real match (controller)

**Files:** constants in `src/render/HazardParticles.ts` only, if tuning is needed.

- [ ] **Step 1:** `npm run build`, then `PORT=8791 npm start` in the background.
- [ ] **Step 2:** Run the headless Playwright script `/private/tmp/claude-501/s/412035665528/scratchpad/pw/fire.cjs`, pointed at port 8791 with no query string. Capture the molotov and napalm strike frames, and a mustard gas throw.
- [ ] **Step 3:** Check the frames:
  - each fire patch reads as a filled circle about 3.3 blocks wide, and the patches merge;
  - no flames float over the cliff edge;
  - gas haze fills the cloud inside the shell;
  - no `pageerror` or console errors.

  If density or size is off, adjust only the starting-value constants, then rerun Task 1's tests.
- [ ] **Step 4:** If anything changed, commit `tune(render): particle fire/gas density`. Stop the 8791 server by its task id.
