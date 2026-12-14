# CountryBall Warfare Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a complete browser-based 3D Worms artillery game featuring `/r/polandball` countryballs (including non-spherical canon shapes), procedural destructible 3D voxel islands on a wooden tabletop diorama, 8 classic weapons, crates, Sudden Death rising water, time-sliced CPU AI, hybrid camera, and procedural Web Audio SFX.

**Architecture:** Strict separation between a headless deterministic simulation (`src/sim/`, zero Three.js/DOM imports, stepped at `FIXED_DT = 1/60s`) and Three.js rendering/audio/UI (`src/render/`, `src/audio/`, `src/ui/`). Terrain is a `128×64×128` flat `Uint8Array` voxel grid partitioned into `8×8` chunks of `16×64×16` with face-culled vertex-AO meshing and custom swept-substep/3D-DDA physics.

**Tech Stack:** TypeScript 5, Vite 6, Three.js (`three` + `@types/three`), Vitest 3, Web Audio API, HTML5 Canvas 2D.

**Spec:** [docs/superpowers/specs/2026-12-14-countryball-warfare-design.md](file:///Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/docs/superpowers/specs/2026-12-14-countryball-warfare-design.md)

## Global Constraints

- `src/sim/` MUST NOT import `three`, `window`, `document`, or Web Audio APIs.
- Fixed simulation timestep: `FIXED_DT = 1 / 60` seconds; frame delta clamped to `<= 0.1s`.
- Voxel grid dimensions: `128 × 64 × 128`, `8 × 8` chunks of `16 × 64 × 16`, `y >= 64` returns `AIR`, `y = 0` is unbreakable `BEDROCK`, initial `waterLevel = 6.0`.
- Crater dirty-chunk invalidation MUST pad by `+1` voxel around `(radius + 1)` charred rim and prune local isolated 1–2 voxel fragments.
- Authentic `/r/polandball` rules: white-only expressive eyes with black outlines, NO pupils, NO limbs, NO mouths (except Nepalrawr's jagged white teeth), upside-down Poland (red on top).
- GPU resource hygiene: dispose replaced `BufferGeometry` and `CanvasTexture` objects; cache the 16 nation flag textures once globally.
- Input hygiene: no Pointer Lock, suppress `contextmenu` on canvas, `.blur()` HUD buttons on click, reset held keys on `window.blur`, clamp aim pitch to `[-45°, +85°]`, `[Esc]`/right-click cancels charge.
- Audio routed through a master `DynamicsCompressorNode` with voice caps and ±8% pitch variation.

---

### Task 1: Project Scaffold, Tooling, Core Types, 16-Nation Roster & 8 Weapons

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `index.html`
- Create: `src/style.css`
- Create: `src/sim/game/Types.ts`
- Create: `src/sim/game/Roster.ts`
- Create: `src/sim/game/Weapons.ts`
- Test: `tests/sim/roster-weapons.test.ts`

**Interfaces:**
- Produces:
  - `src/sim/game/Types.ts`: `Vec3`, `VoxelMaterial`, `IslandPreset`, `BiomeId`, `TeamColor`, `CpuDifficulty`, `NationShape`, `AccessoryId`, `NationDef`, `WeaponId`, `WeaponDef`, `TurnPhase`, `EyeState`, `UnitState`, `ProjectileState`, `MineState`, `CrateState`, `TeamConfig`, `MatchConfig`, `SimEvent`, `MatchStats`
  - `src/sim/game/Roster.ts`: `ROSTER: readonly NationDef[]`, `getNationDef(id: string): NationDef`, `pickQuip(nationId: string, category: QuipCategory, rng: () => number): string`
  - `src/sim/game/Weapons.ts`: `WEAPONS: Record<WeaponId, WeaponDef>`, `WEAPON_ORDER: readonly WeaponId[]`, `createInitialTeamAmmo(): Record<WeaponId, number>`

- [ ] **Step 1: Initialize `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, and `src/style.css`**

Create `package.json`:
```json
{
  "name": "countryball-warfare",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "three": "^0.174.0"
  },
  "devDependencies": {
    "@types/three": "^0.174.0",
    "typescript": "^5.8.2",
    "vite": "^6.2.2",
    "vitest": "^3.0.9"
  }
}
```

Create `tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "esModuleInterop": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["vitest/globals"]
  },
  "include": ["src", "tests"]
}
```

Create `vite.config.ts`:
```ts
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    open: false,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
```

Create `index.html`:
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>CountryBall Warfare 3D</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
```

Create `src/style.css` with `html, body { margin: 0; padding: 0; overflow: hidden; width: 100%; height: 100%; user-select: none; font-family: 'Trebuchet MS', 'Segoe UI', system-ui, sans-serif; }` plus clean outlined HUD text utility `.hud-outline` (`text-shadow: -1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, 0 2px 4px rgba(0,0,0,0.65);`) and clean overlay styles for Setup, HUD, Speech Bubbles, and End screens.

- [ ] **Step 2: Install npm dependencies**

Run: `npm install`
Expected: Packages `three`, `@types/three`, `typescript`, `vite`, `vitest` install cleanly.

- [ ] **Step 3: Write the failing test `tests/sim/roster-weapons.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { ROSTER, getNationDef, pickQuip } from '../../src/sim/game/Roster';
import { WEAPONS, WEAPON_ORDER, createInitialTeamAmmo } from '../../src/sim/game/Weapons';

describe('Roster & Weapons definitions', () => {
  it('defines exactly 16 canon nations including 4 non-spherical shapes', () => {
    expect(ROSTER).toHaveLength(16);
    const nonSpheres = ROSTER.filter((n) => n.shape !== 'sphere').map((n) => n.id).sort();
    expect(nonSpheres).toEqual(['israel', 'kazakhstan', 'nepal', 'reichtangle']);
  });

  it('enforces Poland upside-down flag rule and valid hitbox proportions', () => {
    const poland = getNationDef('poland');
    expect(poland.upsideDown).toBe(true);
    expect(poland.accessory).toBe('plunger');

    const reichtangle = getNationDef('reichtangle');
    expect(reichtangle.capsuleHeight).toBeGreaterThan(poland.capsuleHeight);
    expect(reichtangle.capsuleHeight).toBeLessThanOrEqual(3.5);
  });

  it('picks quips deterministically with custom rng', () => {
    const quip = pickQuip('poland', 'hurt', () => 0);
    expect(quip.length).toBeGreaterThan(0);
  });

  it('defines 8 weapons with spec-compliant ammo and blast parameters', () => {
    expect(WEAPON_ORDER).toHaveLength(8);
    const ammo = createInitialTeamAmmo();
    expect(ammo.bazooka).toBe(Infinity);
    expect(ammo.grenade).toBe(Infinity);
    expect(ammo.cluster).toBe(3);
    expect(ammo.shotgun).toBe(Infinity);
    expect(ammo.airstrike).toBe(2);
    expect(ammo.dynamite).toBe(2);
    expect(ammo.mine).toBe(3);
    expect(ammo.bat).toBe(Infinity);
    expect(WEAPONS.shotgun.shotsPerTurn).toBe(2);
    expect(WEAPONS.dynamite.retreatSeconds).toBe(5);
    expect(WEAPONS.mine.retreatSeconds).toBe(3);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run tests/sim/roster-weapons.test.ts`
Expected: FAIL with module not found errors for `Roster` and `Weapons`.

- [ ] **Step 5: Implement `src/sim/game/Types.ts`, `src/sim/game/Roster.ts`, and `src/sim/game/Weapons.ts`**

Implement full strongly-typed definitions:
- `Types.ts`:
  - `FIXED_DT = 1 / 60`, `GRID_X = 128`, `GRID_Y = 64`, `GRID_Z = 128`, `CHUNK_SIZE = 16`, `INITIAL_WATER_LEVEL = 6.0`, `UNIT_COLLISION_RADIUS = 1.2`, `UNIT_START_HP = 100`, `UNIT_MAX_HP = 150`, `AIM_PITCH_MIN = -Math.PI / 4`, `AIM_PITCH_MAX = (85 * Math.PI) / 180`
  - `enum VoxelMaterial { AIR = 0, GRASS = 1, DIRT = 2, ROCK = 3, SAND = 4, SNOW = 5, CHARRED = 6, BEDROCK = 7 }`
  - `type WeaponId = 'bazooka' | 'grenade' | 'cluster' | 'shotgun' | 'airstrike' | 'dynamite' | 'mine' | 'bat'`
  - `type TurnPhase = 'CRATE_DROP' | 'TURN_INTRO' | 'ACTING' | 'RETREAT' | 'RESOLVING' | 'TURN_END' | 'MATCH_OVER'`
  - `type EyeState = 'idle' | 'aiming' | 'panic' | 'hurt' | 'dead'`
  - `UnitState`, `ProjectileState`, `MineState`, `CrateState`, `TeamState`, `MatchConfig`, `SimEvent` discriminated union, `MatchStats`.
- `Roster.ts`: All 16 nations (`poland`, `usa`, `uk`, `france`, `germany`, `russia`, `japan`, `italy`, `brazil`, `canada`, `sweden`, `ukraine`, `israel`, `kazakhstan`, `nepal`, `reichtangle`), shapes, balanced capsule hitboxes (`capsuleRadius`, `capsuleHeight`), accessories, `upsideDown: true` on Poland, and categorized comic quips (`fire`, `hurt`, `drown`, `victory`, `crate`).
- `Weapons.ts`: All 8 weapon definitions matching Section 5 of the spec (blast radii, max damage, knockback, fuse support, retreatSeconds, shotsPerTurn, windFactor, bounceRestitution, description tips).

- [ ] **Step 6: Run test and typecheck**

Run: `npx vitest run tests/sim/roster-weapons.test.ts && npm run typecheck`
Expected: PASS (4 tests passing, 0 TypeScript errors).

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json tsconfig.json vite.config.ts index.html src/style.css src/sim/game/Types.ts src/sim/game/Roster.ts src/sim/game/Weapons.ts tests/sim/roster-weapons.test.ts
git commit -m "feat: scaffold Vite+TS project with core types, 16-nation roster, and weapons"
```

---

### Task 2: VoxelGrid — 3D Storage, Crater Carving, +1 Border Padding & Speck Pruning

**Files:**
- Create: `src/sim/voxel/VoxelGrid.ts`
- Test: `tests/sim/voxel-grid.test.ts`

**Interfaces:**
- Consumes: `GRID_X`, `GRID_Y`, `GRID_Z`, `CHUNK_SIZE`, `VoxelMaterial`, `Vec3` from `src/sim/game/Types.ts`
- Produces:
  - `class VoxelGrid`:
    - `readonly sizeX = 128`, `readonly sizeY = 64`, `readonly sizeZ = 128`, `readonly chunksX = 8`, `readonly chunksZ = 8`
    - `get(x: number, y: number, z: number): VoxelMaterial` (`y >= 64` returns `AIR`, out-of-bounds `x/z` returns `AIR`, `y < 0` returns `BEDROCK`)
    - `set(x: number, y: number, z: number, mat: VoxelMaterial): void`
    - `isSolid(x: number, y: number, z: number): boolean`
    - `getSurfaceY(x: number, z: number): number` (highest solid y, or `-1`)
    - `carveCrater(center: Vec3, radius: number): { carvedCount: number; rubble: Vec3[] }`
    - `markChunkDirty(cx: number, cz: number): void`
    - `markAllDirty(): void`
    - `drainDirtyChunks(): Array<{ cx: number; cz: number }>`
    - `rawData(): Uint8Array`
    - `clear(): void`

- [ ] **Step 1: Write the failing test `tests/sim/voxel-grid.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { VoxelMaterial, GRID_Y } from '../../src/sim/game/Types';

describe('VoxelGrid', () => {
  it('treats y >= 64 as open AIR and preserves y = 0 BEDROCK during carving', () => {
    const grid = new VoxelGrid();
    expect(grid.get(10, GRID_Y, 10)).toBe(VoxelMaterial.AIR);
    expect(grid.get(10, 999, 10)).toBe(VoxelMaterial.AIR);

    grid.set(10, 0, 10, VoxelMaterial.BEDROCK);
    grid.set(10, 1, 10, VoxelMaterial.ROCK);
    grid.set(10, 2, 10, VoxelMaterial.GRASS);
    grid.carveCrater({ x: 10, y: 1, z: 10 }, 4);

    expect(grid.get(10, 0, 10)).toBe(VoxelMaterial.BEDROCK);
    expect(grid.get(10, 1, 10)).toBe(VoxelMaterial.AIR);
    expect(grid.get(10, 2, 10)).toBe(VoxelMaterial.AIR);
  });

  it('pads dirty chunk invalidation by +1 voxel across chunk boundaries', () => {
    const grid = new VoxelGrid();
    // Fill solid block around chunk boundary x = 15 | 16
    for (let x = 12; x <= 20; x++) {
      for (let y = 1; y <= 12; y++) {
        for (let z = 12; z <= 20; z++) {
          grid.set(x, y, z, VoxelMaterial.DIRT);
        }
      }
    }
    grid.drainDirtyChunks();

    // Carve right next to x = 16 inside chunk (0, 0) so radius+charRim touches x=15, +1 padding hits x=16 (chunk 1,0)
    grid.carveCrater({ x: 13.5, y: 6, z: 16 }, 1.5);
    const dirty = grid.drainDirtyChunks().map((c) => `${c.cx},${c.cz}`);
    expect(dirty).toContain('0,0');
    expect(dirty).toContain('1,0');
    expect(dirty).toContain('0,1');
  });

  it('prunes isolated 1-2 voxel floating specks inside the crater box and emits rubble', () => {
    const grid = new VoxelGrid();
    // Place an isolated 1-voxel speck and a 2-voxel floating pair
    grid.set(30, 20, 30, VoxelMaterial.ROCK);
    grid.set(32, 20, 30, VoxelMaterial.ROCK);
    grid.set(33, 20, 30, VoxelMaterial.ROCK);

    const res = grid.carveCrater({ x: 31, y: 16, z: 30 }, 3.5);
    expect(grid.get(30, 20, 30)).toBe(VoxelMaterial.AIR);
    expect(grid.get(32, 20, 30)).toBe(VoxelMaterial.AIR);
    expect(grid.get(33, 20, 30)).toBe(VoxelMaterial.AIR);
    expect(res.rubble.length).toBeGreaterThanOrEqual(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sim/voxel-grid.test.ts`
Expected: FAIL (`Cannot find module '../../src/sim/voxel/VoxelGrid'`).

- [ ] **Step 3: Implement `src/sim/voxel/VoxelGrid.ts`**

Implement flat `Uint8Array(128 * 64 * 128)` with index `(y * 128 + z) * 128 + x`, `dirtyChunks: Uint8Array(64)`, `carveCrater(center, radius)`:
1. Loop `x, y, z` over `floor(center - radius - 2)` to `ceil(center + radius + 2)` clamped to grid bounds (`y >= 1`).
2. Voxels within `dist <= radius` become `AIR` (skip `BEDROCK` at `y === 0`), counting `carvedCount` and sampling rubble positions.
3. Solid voxels in `radius < dist <= radius + 1.15` (except `BEDROCK`) become `VoxelMaterial.CHARRED`.
4. Run 2 passes over the expanded box (`radius + 3`): any non-`BEDROCK` solid voxel with `<= 1` solid 6-neighbors is pruned to `AIR` and added to `rubble`.
5. Flag all chunks intersecting `[floor(center.x - radius - 2) .. ceil(center.x + radius + 2)] × [floor(center.z - radius - 2) .. ceil(center.z + radius + 2)]` as dirty (strict `+1` border padding beyond the charred rim!).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sim/voxel-grid.test.ts`
Expected: PASS (3 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/sim/voxel/VoxelGrid.ts tests/sim/voxel-grid.test.ts
git commit -m "feat: add 3D VoxelGrid with crater carving, +1 chunk padding, and speck pruning"
```

---

### Task 3: Seeded Procedural Island Generator & Spawn Validator

**Files:**
- Create: `src/sim/voxel/Prng.ts`
- Create: `src/sim/voxel/IslandGenerator.ts`
- Create: `src/sim/voxel/SpawnValidator.ts`
- Test: `tests/sim/island-generator.test.ts`

**Interfaces:**
- Consumes: `VoxelGrid` from `src/sim/voxel/VoxelGrid.ts`, `IslandPreset`, `BiomeId`, `VoxelMaterial`, `Vec3`, `INITIAL_WATER_LEVEL` from `src/sim/game/Types.ts`
- Produces:
  - `src/sim/voxel/Prng.ts`: `hashSeed(seed: string): number`, `createRng(seed: string | number): () => number`, `createSimplex2D(rng: () => number): (x: number, y: number) => number`, `createSimplex3D(rng: () => number): (x: number, y: number, z: number) => number`
  - `src/sim/voxel/IslandGenerator.ts`: `generateIsland(grid: VoxelGrid, options: { seed: string; preset: IslandPreset; biome: BiomeId }): void`
  - `src/sim/voxel/SpawnValidator.ts`: `findSpawnPoints(grid: VoxelGrid, count: number, waterLevel: number, rng: () => number): Vec3[]`

- [ ] **Step 1: Write the failing test `tests/sim/island-generator.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { createRng } from '../../src/sim/voxel/Prng';
import { IslandPreset, BiomeId, INITIAL_WATER_LEVEL, VoxelMaterial } from '../../src/sim/game/Types';

const PRESETS: IslandPreset[] = ['archipelago', 'twin_peaks', 'atoll', 'fortress_mesa'];
const BIOMES: BiomeId[] = ['temperate', 'alpine', 'desert', 'volcanic'];

describe('IslandGenerator & SpawnValidator', () => {
  it('generates bit-for-bit identical islands for the same seed', () => {
    const a = new VoxelGrid();
    const b = new VoxelGrid();
    generateIsland(a, { seed: 'polan-42', preset: 'archipelago', biome: 'temperate' });
    generateIsland(b, { seed: 'polan-42', preset: 'archipelago', biome: 'temperate' });
    expect(a.rawData()).toEqual(b.rawData());
  });

  it('keeps an open water margin around all 4 wooden diorama borders and valid spawns for every preset × biome', () => {
    for (const preset of PRESETS) {
      for (const biome of BIOMES) {
        const grid = new VoxelGrid();
        generateIsland(grid, { seed: `test-${preset}-${biome}`, preset, biome });

        // Border margin: x=0..3 and x=124..127 must be underwater (<= waterLevel - 1)
        for (let z = 0; z < 128; z += 4) {
          expect(grid.getSurfaceY(2, z)).toBeLessThan(INITIAL_WATER_LEVEL);
          expect(grid.getSurfaceY(125, z)).toBeLessThan(INITIAL_WATER_LEVEL);
        }

        // Must find 12 valid dry, well-spaced spawns with clear headroom
        const spawns = findSpawnPoints(grid, 12, INITIAL_WATER_LEVEL, createRng('spawn'));
        expect(spawns).toHaveLength(12);
        for (const p of spawns) {
          expect(p.y).toBeGreaterThanOrEqual(INITIAL_WATER_LEVEL + 2);
          const gx = Math.floor(p.x);
          const gy = Math.floor(p.y);
          const gz = Math.floor(p.z);
          expect(grid.isSolid(gx, gy - 1, gz)).toBe(true);
          expect(grid.get(gx, gy, gz)).toBe(VoxelMaterial.AIR);
          expect(grid.get(gx, gy + 1, gz)).toBe(VoxelMaterial.AIR);
          expect(grid.get(gx, gy + 2, gz)).toBe(VoxelMaterial.AIR);
        }
      }
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sim/island-generator.test.ts`
Expected: FAIL (missing modules).

- [ ] **Step 3: Implement `Prng.ts`, `IslandGenerator.ts`, and `SpawnValidator.ts`**

- `Prng.ts`: Clean FNV-1a `hashSeed`, `Mulberry32` PRNG, and self-contained seeded 2D/3D gradient noise (zero external dependencies).
- `IslandGenerator.ts`:
  - Clears `grid`, writes `BEDROCK` at `y = 0`.
  - Computes radial/box edge falloff mask ensuring `x < 6 || x > 121 || z < 6 || z > 121` always falls below `INITIAL_WATER_LEVEL - 1`.
  - Shapes elevation per preset:
    - `archipelago`: 4 randomized island lobe centers with smooth bridges/channels.
    - `twin_peaks`: Two tall peaks on opposite sides of a central sea channel.
    - `atoll`: Ring radius `~38` with central lagoon and slight coastal break.
    - `fortress_mesa`: Broad terraced central plateau with stepped ramps and cliff ledges.
  - Applies mild slope terracing so hills form climbable 1-voxel steps, plus targeted 3D noise to carve occasional mid-elevation arches/coves without collapsing tops.
  - Paints top/subsurface/shore/peak materials per biome (`temperate`: grass/dirt/sand/rock; `alpine`: snow/rock/dirt; `desert`: sand/dirt/rock; `volcanic`: charred/rock/dirt).
  - Calls `grid.markAllDirty()`.
- `SpawnValidator.ts`:
  - Collects all `(x, z)` where `y = getSurfaceY(x, z) >= waterLevel + 2`, solid `3×3` support within `±1` height, and `3×4×3` clear headroom above.
  - Uses greedy farthest-point sampling (starting from a deterministic RNG pick) so spawned countryballs spread evenly across all islands; falls back gracefully to relaxed support radius if an island is tiny.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sim/island-generator.test.ts`
Expected: PASS (all 16 preset × biome combinations verified!).

- [ ] **Step 5: Commit**

```bash
git add src/sim/voxel/Prng.ts src/sim/voxel/IslandGenerator.ts src/sim/voxel/SpawnValidator.ts tests/sim/island-generator.test.ts
git commit -m "feat: add seeded procedural voxel island generator and spawn validator"
```

---

### Task 4: Physics Core — 3D DDA Raycast, Swept Movement, Step-Up, Fall Damage & Explosions

**Files:**
- Create: `src/sim/physics/VoxelRaycast.ts`
- Create: `src/sim/physics/PhysicsStepper.ts`
- Create: `src/sim/physics/Explosion.ts`
- Test: `tests/sim/physics.test.ts`

**Interfaces:**
- Consumes: `VoxelGrid`, `UnitState`, `ProjectileState`, `Vec3`, `FIXED_DT`, `UNIT_COLLISION_RADIUS`
- Produces:
  - `src/sim/physics/VoxelRaycast.ts`:
    - `raycastVoxels(grid: VoxelGrid, origin: Vec3, dir: Vec3, maxDist: number): { hit: boolean; point: Vec3; voxel: Vec3; normal: Vec3; distance: number }`
    - `raycastUnits(units: readonly UnitState[], origin: Vec3, dir: Vec3, maxDist: number, ignoreUnitId?: string): { unit: UnitState; distance: number; point: Vec3 } | null`
  - `src/sim/physics/PhysicsStepper.ts`:
    - `GRAVITY = 32`
    - `stepUnitMovement(grid: VoxelGrid, unit: UnitState, moveDir: { x: number; z: number }, jump: boolean, waterLevel: number, dt: number): { landedFallDist: number; drowned: boolean }`
    - `stepProjectile(grid: VoxelGrid, units: readonly UnitState[], proj: ProjectileState, wind: { x: number; z: number }, waterLevel: number, dt: number): { hit: boolean; hitPoint?: Vec3; bounced: boolean; drowned: boolean; hitUnitId?: string }`
    - `stepFallingObject(grid: VoxelGrid, pos: Vec3, vel: Vec3, radius: number, waterLevel: number, dt: number): { grounded: boolean; drowned: boolean }`
  - `src/sim/physics/Explosion.ts`:
    - `applyExplosion(grid: VoxelGrid, units: UnitState[], center: Vec3, radius: number, maxDamage: number, knockbackStrength: number): { carvedCount: number; rubble: Vec3[]; hits: Array<{ unitId: string; damage: number; killed: boolean }> }`

- [ ] **Step 1: Write the failing test `tests/sim/physics.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { raycastVoxels } from '../../src/sim/physics/VoxelRaycast';
import { stepUnitMovement, stepProjectile } from '../../src/sim/physics/PhysicsStepper';
import { applyExplosion } from '../../src/sim/physics/Explosion';
import { VoxelMaterial, FIXED_DT, UnitState, ProjectileState } from '../../src/sim/game/Types';

function makeFlatGrid(floorY = 10): VoxelGrid {
  const g = new VoxelGrid();
  for (let x = 10; x < 60; x++) {
    for (let z = 10; z < 60; z++) {
      for (let y = 0; y <= floorY; y++) {
        g.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : VoxelMaterial.GRASS);
      }
    }
  }
  return g;
}

function makeUnit(id: string, x: number, y: number, z: number): UnitState {
  return {
    id, teamIndex: 0, nationId: 'poland', name: 'Poland',
    hp: 100, maxHp: 150, alive: true,
    pos: { x, y, z }, vel: { x: 0, y: 0, z: 0 },
    yaw: 0, aimYaw: 0, aimPitch: 0.3,
    grounded: true, settled: true, sleepTimer: 0,
    fallStartY: y, eyeState: 'idle', hurtTimer: 0,
    capsuleRadius: 1.2, capsuleHeight: 2.4,
  };
}

describe('PhysicsStepper, VoxelRaycast & Explosion', () => {
  it('3D DDA raycast hits a 1-voxel-thick wall without tunneling', () => {
    const g = makeFlatGrid(10);
    for (let y = 11; y <= 20; y++) g.set(30, y, 30, VoxelMaterial.ROCK);
    const hit = raycastVoxels(g, { x: 20, y: 15, z: 30.5 }, { x: 1, y: 0, z: 0 }, 30);
    expect(hit.hit).toBe(true);
    expect(hit.voxel.x).toBe(30);
    expect(hit.normal.x).toBe(-1);
  });

  it('auto-climbs a 1-voxel step when rolling forward', () => {
    const g = makeFlatGrid(10);
    for (let x = 25; x < 35; x++) {
      for (let z = 25; z < 35; z++) g.set(x, 11, z, VoxelMaterial.GRASS);
    }
    const u = makeUnit('u1', 23.5, 11 + 1.2, 30); // standing on y=10 floor (top at 11)
    for (let i = 0; i < 60; i++) {
      stepUnitMovement(g, u, { x: 1, z: 0 }, false, 6, FIXED_DT);
    }
    expect(u.pos.x).toBeGreaterThan(25.5);
    expect(u.pos.y).toBeGreaterThanOrEqual(12.9);
  });

  it('swept projectile never tunnels through a 1-voxel wall at high velocity', () => {
    const g = makeFlatGrid(10);
    for (let y = 11; y <= 25; y++) {
      for (let z = 25; z <= 35; z++) g.set(30, y, z, VoxelMaterial.ROCK);
    }
    const proj: ProjectileState = {
      id: 'p1', weaponId: 'bazooka', ownerId: 'u1',
      pos: { x: 28, y: 15, z: 30 }, vel: { x: 90, y: 0, z: 0 },
      fuse: 10, age: 0.5, bounces: false, windFactor: 0, blastRadius: 4.5, maxDamage: 45,
    };
    const res = stepProjectile(g, [], proj, { x: 0, z: 0 }, 6, FIXED_DT);
    expect(res.hit).toBe(true);
    expect(res.hitPoint!.x).toBeLessThanOrEqual(30.2);
  });

  it('explosion deals radial falloff damage and launches unit upward with +0.45 bias', () => {
    const g = makeFlatGrid(10);
    const u = makeUnit('u1', 32, 12.2, 30);
    const res = applyExplosion(g, [u], { x: 30, y: 11.5, z: 30 }, 5, 50, 22);
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0].damage).toBeGreaterThan(20);
    expect(u.vel.y).toBeGreaterThan(8);
    expect(u.vel.x).toBeGreaterThan(5);
    expect(u.grounded).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sim/physics.test.ts`
Expected: FAIL (missing physics modules).

- [ ] **Step 3: Implement `VoxelRaycast.ts`, `PhysicsStepper.ts`, and `Explosion.ts`**

- `VoxelRaycast.ts`: Exact Amanatides & Woo 3D DDA algorithm stepping voxel-by-voxel along `dir`, returning hit point, hit voxel coords, face normal, and distance; plus `raycastUnits` testing ray-vs-vertical-capsule intersection per alive unit.
- `PhysicsStepper.ts`:
  - `stepUnitMovement`: applies ground friction when no input, horizontal velocity (`9.5 v/s`) when moving, jump (`vy = 13.5`) when grounded, gravity (`32 v/s²`), and swept substeps (splitting whenever `stepDist > 0.4`) checking sphere-vs-voxel overlaps. When horizontal motion hits a 1-voxel obstacle (`topY <= footY + 1.05`) with clear headroom above, smoothly steps up onto `topY + radius`. Tracks `fallStartY` while airborne and returns `landedFallDist` on landing; tracks `sleepTimer` (`speed < 0.08 && grounded` for `0.25s` → `settled = true`); detects drowning (`pos.y < waterLevel` or out-of-board margin `> 12` voxels).
  - `stepProjectile`: swept substeps (`<= 0.4` voxels), applies gravity + `wind * windFactor`, ignores `ownerId` for `age < 0.15s`, bounces off hit normal (`restitution = 0.55`) when `proj.bounces` is true (emitting `bounced: true`), or returns `hit: true` on voxel/unit contact; returns `drowned: true` when `pos.y < waterLevel`.
  - `stepFallingObject`: gravity + ground settle + water drown for Mines and Crates.
- `Explosion.ts`: Calls `grid.carveCrater(center, radius)`, computes radial falloff `round(maxDamage * (1 - 0.85 * dist / radius))` (min `5` inside `radius`) for every alive unit whose capsule distance is within `radius`, applies knockback direction `normalize(dir + {0, 0.45, 0})` scaled by `(1 - 0.65 * dist / radius) * knockbackStrength`, marks unit `grounded = false, settled = false, sleepTimer = 0, fallStartY = unit.pos.y`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sim/physics.test.ts`
Expected: PASS (4 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/sim/physics/VoxelRaycast.ts src/sim/physics/PhysicsStepper.ts src/sim/physics/Explosion.ts tests/sim/physics.test.ts
git commit -m "feat: add 3D DDA voxel raycast, swept physics stepper, and explosion solver"
```

---

### Task 5: MatchEngine — Full Turn State Machine, 8 Weapons, Crates & Sudden Death

**Files:**
- Create: `src/sim/game/MatchEngine.ts`
- Test: `tests/sim/match-engine.test.ts`

**Interfaces:**
- Consumes: `VoxelGrid`, `generateIsland`, `findSpawnPoints`, `PhysicsStepper`, `VoxelRaycast`, `Explosion`, `Roster`, `Weapons`, `Types`
- Produces:
  - `class MatchEngine`:
    - `readonly grid: VoxelGrid`
    - `readonly config: MatchConfig`
    - `phase: TurnPhase`, `roundNumber: number`, `waterLevel: number`, `wind: { x: number; z: number; strength: number; angle: number }`
    - `teams: TeamState[]`, `units: UnitState[]`, `projectiles: ProjectileState[]`, `mines: MineState[]`, `crates: CrateState[]`
    - `activeTeamIndex: number`, `activeUnitId: string | null`, `selectedWeapon: WeaponId`, `fuseSeconds: number`, `turnTimer: number`, `retreatTimer: number`, `chargeRatio: number`, `isCharging: boolean`, `shotgunShotsLeft: number`, `suddenDeathActive: boolean`, `winnerTeamIndex: number | null`, `isDraw: boolean`, `stats: MatchStats`
    - `constructor(config: MatchConfig, existingGrid?: VoxelGrid)` (supports reusing the Setup screen's live `VoxelGrid`!)
    - `step(input: PlayerInput, dt?: number): void`
    - `selectWeapon(weapon: WeaponId): void`, `cycleWeapon(delta: number): void`, `cycleFuse(): void`, `skipTurn(): void`, `cancelCharge(): void`, `fireAirstrike(target: Vec3, sweepYaw: number): void`
    - `drainEvents(): SimEvent[]`
    - `getActiveUnit(): UnitState | null`
    - `getTeamTotalHp(teamIndex: number): number`

- [ ] **Step 1: Write the failing test `tests/sim/match-engine.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { MatchConfig, FIXED_DT } from '../../src/sim/game/Types';

const BASE_CONFIG: MatchConfig = {
  seed: 'engine-test-1',
  preset: 'fortress_mesa',
  biome: 'temperate',
  turnSeconds: 45,
  suddenDeathRound: 2,
  suddenDeathOneHp: false,
  crateIntervalTurns: 2,
  teams: [
    { name: 'Allies', color: '#3a86ff', isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'uk'] },
    { name: 'Axis', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['germany', 'reichtangle'] },
  ],
};

const IDLE_INPUT = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };

function advanceToActing(engine: MatchEngine) {
  for (let i = 0; i < 400 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE_INPUT, FIXED_DT);
  }
}

describe('MatchEngine turn loop, weapons, mines, crates & sudden death', () => {
  it('reaches ACTING, alternates teams on skip, and triggers Sudden Death on round wrap even if Team 0 dies', () => {
    const engine = new MatchEngine(BASE_CONFIG);
    advanceToActing(engine);
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTeamIndex).toBe(0);

    // Team 0 skips -> Team 1 acts
    engine.skipTurn();
    advanceToActing(engine);
    expect(engine.activeTeamIndex).toBe(1);

    // Team 1 skips -> Round 2 starts -> Sudden Death activates and raises water!
    const initialWater = engine.waterLevel;
    engine.skipTurn();
    advanceToActing(engine);
    expect(engine.roundNumber).toBe(2);
    expect(engine.suddenDeathActive).toBe(true);
    expect(engine.waterLevel).toBeGreaterThan(initialWater);
  });

  it('enforces Shotgun 2-shot lock before ending turn', () => {
    const engine = new MatchEngine(BASE_CONFIG);
    advanceToActing(engine);
    engine.selectWeapon('shotgun');
    expect(engine.shotgunShotsLeft).toBe(2);

    // Fire Shot 1
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.step(IDLE_INPUT, FIXED_DT);
    advanceToActing(engine);
    expect(engine.activeTeamIndex).toBe(0); // Still same unit!
    expect(engine.shotgunShotsLeft).toBe(1);
    // Attempting to switch weapon mid-shotgun is blocked
    engine.selectWeapon('dynamite');
    expect(engine.selectedWeapon).toBe('shotgun');

    // Fire Shot 2 -> turn advances to Team 1
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.step(IDLE_INPUT, FIXED_DT);
    advanceToActing(engine);
    expect(engine.activeTeamIndex).toBe(1);
  });

  it('Dynamite enters 5s RETREAT, carves crater, and cancels retreat if damaged', () => {
    const engine = new MatchEngine(BASE_CONFIG);
    advanceToActing(engine);
    engine.selectWeapon('dynamite');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');
    expect(engine.retreatTimer).toBeCloseTo(5, 0);

    // Let fuse burn and resolve
    for (let i = 0; i < 600 && engine.activeTeamIndex === 0; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
    }
    const events = engine.drainEvents();
    expect(events.some((e) => e.type === 'EXPLOSION')).toBe(true);
  });

  it('Cluster Bomb splits into 5 bomblets on detonation', () => {
    const engine = new MatchEngine(BASE_CONFIG);
    advanceToActing(engine);
    engine.selectWeapon('cluster');
    engine.fuseSeconds = 1;
    // Charge briefly & release
    for (let i = 0; i < 15; i++) engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.step(IDLE_INPUT, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');

    let maxProjectiles = 0;
    for (let i = 0; i < 400 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
      maxProjectiles = Math.max(maxProjectiles, engine.projectiles.length);
    }
    expect(maxProjectiles).toBeGreaterThanOrEqual(5);
  });

  it('Proximity Mine persists across turns and triggers when a unit approaches', () => {
    const engine = new MatchEngine(BASE_CONFIG);
    advanceToActing(engine);
    engine.selectWeapon('mine');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');
    // Walk away from the mine during retreat
    for (let i = 0; i < 250 && engine.phase !== 'TURN_INTRO' && engine.activeTeamIndex === 0; i++) {
      engine.step({ ...IDLE_INPUT, moveX: 1 }, FIXED_DT);
    }
    expect(engine.mines.length).toBeGreaterThanOrEqual(1);
    expect(engine.mines[0].armed).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sim/match-engine.test.ts`
Expected: FAIL (`Cannot find module '../../src/sim/game/MatchEngine'`).

- [ ] **Step 3: Implement `src/sim/game/MatchEngine.ts`**

Implement the complete turn state machine strictly matching Section 5 of the spec:
- Team-alternating round-robin unit queues, round-wrap detection via `nextAliveTeamIndex <= prevTeamIndex` (works even after Team 0 is eliminated).
- `CRATE_DROP` (`landingY + 18`, descending `12 v/s`) every `crateIntervalTurns` turns (cap 4 active crates, only if dry tiles exist above `waterLevel + 2`).
- `TURN_INTRO` (`1.2s`), `ACTING` (`config.turnSeconds`), `RETREAT` (Dynamite `5s`, Mine `3s`), `RESOLVING` (with `15s` safety timeout since last explosion/spawn), `TURN_END` (`1.2s`), `MATCH_OVER`.
- All 8 weapons:
  - Bazooka & Grenade: charge `0..1` over `1.1s`, fire on release (or turn timeout), muzzle offset `radius + 0.6` with `0.15s` shooter-ignore.
  - Cluster Bomb: bounces with `1–5s` fuse, primary mini-blast (`R=2.5, 15 dmg`) then spawns 5 bomblets at `pos + (0, 0.8, 0)` in a `50°–75°` upward cone with `0.12s` arm grace.
  - Shotgun: 2 shots/turn locked to Shotgun after Shot 1, 3D DDA raycast (`45` range), `R=1.6, 25 dmg` + crisp knockback.
  - Airstrike: `fireAirstrike(target, sweepYaw)` spawns 5 bombs at `y = 75` spaced `3.8` voxels along `sweepYaw`, slightly wind-affected (`windFactor: 0.25`), each `R=3.5, 30 dmg`.
  - Dynamite: drops at feet, `5s` fuse, `R=6.5, 70 dmg`, enters `5s` `RETREAT`.
  - Proximity Mine: drops at feet, `3s` arm timer (`3s` `RETREAT`), persists across turns, falls with gravity when terrain disappears, splashes out in water, triggers within `3.2` voxels (`1.5s` fuse), `R=4.0, 45 dmg`, chain-detonates when hit by another explosion!
  - Baseball Bat: melee cone (`3.5` reach), `30` dmg + massive upward-biased knockback along aim vector.
- Crate pickup on proximity (`<= 2.2` voxels) during movement/settling (`+25 HP` capped at `150`, or `+1` limited weapon ammo), and crate detonation (`R=2.5, 20 dmg`) when caught in an explosion or shotgun blast.
- Sudden Death: triggers when `roundNumber >= config.suddenDeathRound` (if `> 0`), optional 1-HP drop on trigger, raises `waterLevel += 2.5` on every round wrap with simultaneous drowning check (clean Draw if last two teams drown together).
- Aim pitch clamped to `[-45°, +85°]`, active self-damage interrupts `ACTING`/`RETREAT` immediately into `RESOLVING`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sim/match-engine.test.ts`
Expected: PASS (all 5 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/sim/game/MatchEngine.ts tests/sim/match-engine.test.ts
git commit -m "feat: implement MatchEngine turn state machine, 8 weapons, mines, crates, and Sudden Death"
```

---

### Task 6: Time-Sliced CPU AI Planner

**Files:**
- Create: `src/sim/ai/CpuPlanner.ts`
- Test: `tests/sim/cpu-planner.test.ts`

**Interfaces:**
- Consumes: `MatchEngine`, `stepProjectile`, `raycastVoxels`, `raycastUnits`, `CpuDifficulty`, `WeaponId`, `Vec3`, `FIXED_DT`
- Produces:
  - `class CpuPlanner`:
    - `resetForTurn(engine: MatchEngine): void`
    - `tick(engine: MatchEngine): PlayerInput & { triggerAirstrike?: { target: Vec3; sweepYaw: number }; triggerSkip?: boolean }`
    - `isThinking(): boolean`

- [ ] **Step 1: Write the failing test `tests/sim/cpu-planner.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { MatchConfig, FIXED_DT } from '../../src/sim/game/Types';

describe('CpuPlanner', () => {
  it('plans within ~25 frames without stalling and fires a valid shot on CPU turns', () => {
    const config: MatchConfig = {
      seed: 'cpu-test-7',
      preset: 'archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 10,
      suddenDeathOneHp: false,
      crateIntervalTurns: 2,
      teams: [
        { name: 'CPU Blue', color: '#3a86ff', isCpu: true, cpuDifficulty: 'hard', nations: ['usa', 'france'] },
        { name: 'CPU Red', color: '#e63946', isCpu: true, cpuDifficulty: 'normal', nations: ['russia', 'poland'] },
      ],
    };
    const engine = new MatchEngine(config);
    const planner = new CpuPlanner();

    let fired = false;
    let lastUnitId: string | null = null;
    for (let tick = 0; tick < 900; tick++) {
      if (engine.phase === 'ACTING') {
        if (engine.activeUnitId !== lastUnitId) {
          lastUnitId = engine.activeUnitId;
          planner.resetForTurn(engine);
        }
        const cmd = planner.tick(engine);
        if (cmd.triggerAirstrike) {
          engine.fireAirstrike(cmd.triggerAirstrike.target, cmd.triggerAirstrike.sweepYaw);
          fired = true;
        } else if (cmd.triggerSkip) {
          engine.skipTurn();
        } else {
          engine.step(cmd, FIXED_DT);
          if (engine.phase === 'RESOLVING' || engine.phase === 'RETREAT') fired = true;
        }
      } else {
        engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, FIXED_DT);
      }
      if (fired) break;
    }
    expect(fired).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sim/cpu-planner.test.ts`
Expected: FAIL (`Cannot find module '../../src/sim/ai/CpuPlanner'`).

- [ ] **Step 3: Implement `src/sim/ai/CpuPlanner.ts`**

Implement a clean 4-stage per-turn AI state machine:
1. `THINKING` (~15–20 ticks): Time-slices ballistic search (evaluates 8 candidate pitch/power rollouts per tick via `stepProjectile` through `engine.grid` + `engine.wind`). Scores every enemy target by `lowHP bonus + ocean-edge knockoff bonus + cluster bonus - friendly-fire penalty`. Evaluates:
   - Point-blank (`< 3.5` voxels): **Baseball Bat** (or **Dynamite** if safe escape path exists)
   - Clear line-of-sight (`raycastVoxels` + `raycastUnits`, `< 38` voxels): **Shotgun**
   - Covered / high-cluster target (if ammo > 0): **Airstrike**
   - Otherwise: best simulated **Bazooka** or **Grenade** / **Cluster Bomb** solution!
   - Applies skill-tier jitter (`easy`: ±12° yaw/pitch & ±18% power; `normal`: ±5° & ±8%; `hard`: ±1.5° & ±3%).
2. `MOVING` (optional, up to `0.6s`): If a safe nearby health/weapon crate is within `7` voxels (no cliff drop > 4 voxels and no armed mine within `4.5` voxels along the step), hops toward it.
3. `AIMING`: Smoothly steers `aimDeltaYaw` / `aimDeltaPitch` toward the chosen aim vector (`~0.5s`) so the player sees the CPU line up its shot!
4. `FIRING`: Selects the chosen weapon/fuse, holds `fireHeld: true` until `engine.chargeRatio >= targetPower`, then releases (or invokes `triggerAirstrike` / `triggerSkip`). During `RETREAT` (if Dynamite/Mine placed), runs away from the explosive while checking cliff safety!

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sim/cpu-planner.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sim/ai/CpuPlanner.ts tests/sim/cpu-planner.test.ts
git commit -m "feat: add time-sliced CpuPlanner with ballistic rollouts and cliff/mine safety"
```

---

### Task 7: Chunked Voxel Mesher & Tabletop Diorama Scene

**Files:**
- Create: `src/render/VoxelMesher.ts`
- Create: `src/render/DioramaScene.ts`

**Interfaces:**
- Consumes: `VoxelGrid`, `BiomeId`, `VoxelMaterial`, `GRID_X`, `GRID_Y`, `GRID_Z`, `CHUNK_SIZE`
- Produces:
  - `class VoxelMesher`:
    - `readonly group: THREE.Group`
    - `setBiome(biome: BiomeId): void`
    - `syncDirtyChunks(grid: VoxelGrid): number` (re-meshes dirty chunks, disposing old `BufferGeometry` before replacing, returns count rebuilt)
    - `dispose(): void`
  - `class DioramaScene`:
    - `readonly renderer: THREE.WebGLRenderer`, `readonly scene: THREE.Scene`, `readonly camera: THREE.PerspectiveCamera`, `readonly mesher: VoxelMesher`
    - `constructor(container: HTMLElement)`
    - `setWaterLevel(y: number, dt: number): void`
    - `update(time: number, dt: number): void`
    - `resize(): void`
    - `dispose(): void`

- [ ] **Step 1: Implement `src/render/VoxelMesher.ts`**

- Biome material palettes (`temperate`, `alpine`, `desert`, `volcanic`) with crisp vibrant tabletop colors matching the reference screenshot's aesthetic.
- For each dirty `(cx, cz)` chunk (`16 × 64 × 16`):
  - Iterates solid voxels; for each of the 6 cardinal faces whose neighbor is `AIR`, emits 2 triangles (4 vertices, 6 indices) with exact face normal, deterministic per-voxel lightness jitter (±4% from integer hash of `x,y,z`), and 4-corner voxel ambient occlusion (`side1 + side2 + corner` → AO shade factor `[1.0, 0.84, 0.70, 0.56]`, flipping quad diagonal when `ao0 + ao2 > ao1 + ao3` to eliminate AO anisotropy!).
  - Disposes previous `THREE.BufferGeometry` on that chunk slot before assigning the new one; removes mesh if chunk is empty.
  - All chunk meshes share a single `THREE.MeshLambertMaterial({ vertexColors: true })` with `castShadow = true`, `receiveShadow = true`.

- [ ] **Step 2: Implement `src/render/DioramaScene.ts`**

- Warm matte studio backdrop (`#e7d3be`, matching the reference screenshot's clean tabletop feel) with subtle matching distance fog.
- Soft `HemisphereLight` + warm shadow-casting `DirectionalLight` (`2048×2048` PCFSoftShadowMap covering the `128×128` board) + cool rim fill light.
- Wooden tabletop diorama border (`4` beveled walnut-wood frame rails surrounding `[0..128] × [0..128]` plus a clean tabletop base underneath `y = 0`).
- Stylized translucent animated water plane (`THREE.MeshPhongMaterial` / vertex-wave animation in `update()`, crisp turquoise-azure water like the screenshot) that smoothly interpolates `waterMesh.position.y` toward `targetWaterLevel` during Sudden Death.
- Listens for `webglcontextlost` on `renderer.domElement` to display a clean recovery notice overlay.

- [ ] **Step 3: Run typecheck**

Run: `npm run typecheck`
Expected: PASS (0 errors).

- [ ] **Step 4: Commit**

```bash
git add src/render/VoxelMesher.ts src/render/DioramaScene.ts
git commit -m "feat: add chunked AO VoxelMesher and wooden tabletop DioramaScene"
```

---

### Task 8: Procedural MS-Paint Flags, 16 Canon Countryball Meshes & Nameplates

**Files:**
- Create: `src/render/FlagCanvas.ts`
- Create: `src/render/CountryballMesh.ts`
- Create: `src/render/NameplateSprite.ts`

**Interfaces:**
- Consumes: `NationDef`, `ROSTER`, `getNationDef`, `UnitState`, `EyeState`
- Produces:
  - `src/render/FlagCanvas.ts`:
    - `getFlagTexture(nationId: string): THREE.CanvasTexture` (globally cached!)
    - `getFlagBoxMaterials(nationId: string): THREE.MeshToonMaterial[]` (per-face UV textures for Israel, Kazakhstan, Reichtangle, cached!)
    - `getMiniFlagDataUrl(nationId: string): string` (for the Setup UI roster picker!)
  - `src/render/CountryballMesh.ts`:
    - `class CountryballMesh`:
      - `readonly root: THREE.Group`
      - `constructor(nationId: string, teamColor: string)`
      - `sync(unit: UnitState, isActive: boolean, time: number, opacity: number): void`
      - `dispose(): void`
  - `src/render/NameplateSprite.ts`:
    - `class NameplateSprite`:
      - `readonly sprite: THREE.Sprite`
      - `constructor(name: string, hp: number, teamColor: string)`
      - `update(hp: number, isActive: boolean): void`
      - `dispose(): void`

- [ ] **Step 1: Implement `src/render/FlagCanvas.ts`**

- Draws all 16 nation flags onto offscreen `<canvas>` with a helper `wobblyLine` / `wobblyRect` for subtle hand-drawn `/r/polandball` MS-Paint charm:
  - **Poland**: Upside-down (red top half, white bottom half — strictly canon!).
  - **USA**: 13 red/white stripes + blue canton + crisp white star dots (centered in front equatorial band!).
  - **UK**: Blue field + red/white St. George & St. Andrew/Patrick crosses (equatorial-safe!).
  - **France, Italy, Germany, Russia, Ukraine, Sweden, Japan, Brazil, Canada**: Clean authentic colors & centered emblems (Brazil green/yellow diamond/blue globe; Canada red/white/red + maple leaf; Japan crisp red disc; Sweden Nordic cross).
  - **Israel**: White with top/bottom blue stripes + Star of David on all faces.
  - **Kazakhstan**: Sky-blue brick with golden sun + steppe eagle + left ornamental pattern.
  - **Nepal**: Crimson double-pennant with dark blue border + white crescent moon & sun.
  - **Reichtangle**: Black-white-red horizontal tricolor across tall slab faces.
- Caches textures in module-level `Map`s so they are allocated once for the lifetime of the app, plus exports `getMiniFlagDataUrl(nationId)` for Setup UI badges.

- [ ] **Step 2: Implement `src/render/CountryballMesh.ts`**

- Builds each canon shape:
  - **Spheres (12):** `SphereGeometry(1.2, 24, 18)` with slightly squashed organic Polandball proportions (`scale(1.04, 0.96, 1.04)`).
  - **Israel:** Slightly beveled cube (`1.9 × 1.9 × 1.9`) + faint translucent cyan outer hypercube wireframe cube (`2.35 × 2.35 × 2.35`) slowly counter-tilting.
  - **Kazakhstan:** Slightly beveled wide brick (`2.85 × 1.55 × 1.35`).
  - **Nepal:** Extruded double-pennant jagged shape (`ExtrudeGeometry` with bevel) + crisp white triangular teeth row along the open jaw edge!
  - **Reichtangle:** Slightly beveled tall vertical slab (`1.45 × 3.1 × 1.05`).
- **Smooth-Normal Ink Outlines:** Helper `createOutlineMesh(geom, thickness)` computes averaged vertex normals by welded vertex position and extrudes vertices along those smooth normals (`THREE.BackSide`, `#111111`), ensuring zero split corners on cubes/bricks/Reichtangle/Nepal!
- **Dynamic White-Only Eyes:** Two white oval eye meshes with crisp black outlines mounted on the front face (except Reichtangle's tiny glowing white pinprick eyes and USA's cool black sunglasses!). Switches geometry/rotation per `EyeState` (`idle` + periodic blink, `aiming` angry angled brow slant, `panic` wide scaled-up eyes, `hurt` uneven dizzy eyes, `dead` X-eyes). Strictly zero pupils, zero limbs!
- **Signature Accessories:** Built from crisp low-poly Three.js primitives with comic ink tinting: Poland plunger, USA sunglasses, UK top hat + gold monocle, France tilted beret, Germany pickelhaube spike helmet, Russia grey ushanka, Japan white hachimaki headband, Italy puffy chef hat, Canada coonskin cap, Sweden Viking horned helmet.
- **Upright Wobble & Squash-Hop Animation:** `sync()` smoothly rotates yaw toward `unit.aimYaw` / velocity, adds cute squash-and-stretch bounce when moving/jumping and velocity tilt, renders a team-colored ground halo ring beneath the ball (pulsing brightly + floating red diamond marker above when `isActive`), and supports smooth `opacity` fading (for close crater camera!).

- [ ] **Step 3: Implement `src/render/NameplateSprite.ts`**

- Renders bold outlined `Name` + `HP` + team color pill onto a `256×96` canvas `THREE.Sprite`, only redrawing & disposing the old texture when `hp` or `isActive` changes.

- [ ] **Step 4: Run typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/render/FlagCanvas.ts src/render/CountryballMesh.ts src/render/NameplateSprite.ts
git commit -m "feat: add procedural MS-Paint flags, 16 canon countryball meshes, accessories, and nameplates"
```

---

### Task 9: Effects Renderer, Hybrid Camera & Procedural Web Audio

**Files:**
- Create: `src/render/EffectsRenderer.ts`
- Create: `src/render/HybridCamera.ts`
- Create: `src/audio/SoundEngine.ts`

**Interfaces:**
- Consumes: `MatchEngine`, `SimEvent`, `VoxelGrid`, `raycastVoxels`, `Vec3`, `WeaponId`
- Produces:
  - `class EffectsRenderer`:
    - `readonly group: THREE.Group`
    - `syncEntities(engine: MatchEngine, time: number): void` (projectiles, mines with blinking armed LED, parachuting/landed crates, 3D aim arrow + launch-tangent dots, active Airstrike surface reticle + 5-dot sweep preview)
    - `handleEvents(events: readonly SimEvent[]): void` (explosions, smoke rings, falling voxel rubble cubes, water splashes, shotgun tracer line, bat swing arc, floating `-45` damage popups)
    - `update(dt: number): void`
    - `setAirstrikePreview(visible: boolean, target: Vec3 | null, sweepYaw: number, grid: VoxelGrid): void`
    - `dispose(): void`
  - `class HybridCamera`:
    - `mode: 'tabletop' | 'behind'`
    - `toggleMode(): void`, `recenter(target: Vec3): void`, `orbit(dx: number, dy: number): void`, `pan(dx: number, dy: number): void`, `zoom(delta: number): void`, `addShake(intensity: number): void`
    - `getCameraYaw(): number`
    - `update(camera: THREE.PerspectiveCamera, engine: MatchEngine, grid: VoxelGrid, dt: number): { activeUnitOpacity: number }`
  - `class SoundEngine`:
    - `unlock(): void`, `setMuted(muted: boolean): void`, `setVolume(v: number): void`, `isMuted(): boolean`, `getVolume(): number`
    - `handleEvents(events: readonly SimEvent[]): void`, `updateChargeHum(charging: boolean, chargeRatio: number): void`

- [ ] **Step 1: Implement `src/render/EffectsRenderer.ts`**

- Renders all dynamic world entities:
  - **Projectiles**: Bazooka rocket (olive tube + glowing exhaust), Grenade (pineapple sphere), Cluster Bomb (orange-striped bomb + 5 mini bomblets), Airstrike bombs (dark finned bombs), Dynamite (bundle of 3 red sticks + sparkling fuse tip!).
  - **Proximity Mines**: Flat dark disc with glowing LED (slow green/amber blink when armed, rapid red flash when triggered!).
  - **Crates**: Wooden box with red cross (`health`) or yellow ammo star (`weapon`), plus a crisp white parachute canopy that disappears on touchdown.
  - **3D Aim Arrow & Launch-Tangent Dots**: Bright yellow 3D arrow (matching your screenshot!) + 6 subtle white trajectory tangent dots showing initial aim arc during `ACTING`.
  - **Airstrike Preview**: Glowing red ground ring + 5 surface-projected drop dots (using `raycastVoxels` downward from `y = 75` so cave roofs visibly catch the dots!).
- Pooled/lightweight transient particles: expanding fiery explosion spheres + shockwave ring + rising smoke puffs + tumbling voxel rubble cubes + cyan water splash droplets + brief white shotgun tracer beam + comic floating `-35` damage numbers.

- [ ] **Step 2: Implement `src/render/HybridCamera.ts`**

- **Setup Preview Orbit Mode**: Gentle automatic turntable rotation around the center of the island `(64, 14, 64)` when on the Setup screen!
- **Tabletop Orbit (`'tabletop'`)**: Smoothly pans target toward active countryball on `TURN_INTRO`, allows free orbit/pan/zoom anytime, `[H]` recenters.
- **Behind-the-Ball (`'behind'`)**: Tracks smoothly behind `activeUnit.pos` along `-aimYaw`, performs padded `raycastVoxels` along camera arm (`minDist = 2.4`), and returns `activeUnitOpacity = 0.35` whenever arm distance `< 3.0` so crater walls never block sightlines!
- **Action Follow-Cam (automatic in `RESOLVING` / `CRATE_DROP`)**: Tracks the active projectile / cluster centroid / falling crate / last explosion with brief `0.8s` post-blast hold and decaying trauma screen shake.

- [ ] **Step 3: Implement `src/audio/SoundEngine.ts`**

- Lazy-creates `AudioContext` on `unlock()`, routes all voices into `masterGain -> DynamicsCompressorNode -> destination`.
- Tracks active voice counts (`maxExplosions = 3`) and adds ±8% pitch variation so Cluster Bombs and Airstrikes sound thunderous without clipping.
- Synthesizes: `explosion(radius)`, `shotgun()`, `bat()`, `bounce()`, `mineBeep()`, `splash()`, `cratePickup()`, `jump()`, `suddenDeathHorn()`, `turnChime()`, `victoryFanfare()`, and continuous `updateChargeHum(charging, ratio)`.

- [ ] **Step 4: Run typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/render/EffectsRenderer.ts src/render/HybridCamera.ts src/audio/SoundEngine.ts
git commit -m "feat: add EffectsRenderer, HybridCamera with crater occlusion fade, and Web Audio SoundEngine"
```

---

### Task 10: UI Overlays — Setup Screen, Screenshot-Style HUD, Speech Bubbles & End/Pause Screens

**Files:**
- Create: `src/ui/SetupOverlay.ts`
- Create: `src/ui/MatchHud.ts`
- Create: `src/ui/SpeechBubbles.ts`
- Create: `src/ui/EndOverlay.ts`

**Interfaces:**
- Consumes: `MatchConfig`, `MatchEngine`, `ROSTER`, `WEAPONS`, `WEAPON_ORDER`, `getMiniFlagDataUrl`, `SimEvent`
- Produces:
  - `class SetupOverlay`:
    - `constructor(parent: HTMLElement, callbacks: { onPreviewChange: (cfg: { seed: string; preset: IslandPreset; biome: BiomeId }) => void; onStartMatch: (config: MatchConfig) => void })`
    - `show(): void`, `hide(): void`, `getCurrentConfig(): MatchConfig`
  - `class MatchHud`:
    - `constructor(parent: HTMLElement, callbacks: { onSelectWeapon: (w: WeaponId) => void; onToggleCamera: () => void; onSkipTurn: () => void; onOpenPause: () => void; onToggleMute: () => void })`
    - `show(): void`, `hide(): void`, `update(engine: MatchEngine, camMode: 'tabletop' | 'behind', muted: boolean): void`
  - `class SpeechBubbles`:
    - `constructor(parent: HTMLElement)`
    - `push(unitId: string, text: string, teamColor: string): void`
    - `update(dt: number, units: readonly UnitState[], camera: THREE.PerspectiveCamera, width: number, height: number): void`
    - `clear(): void`
  - `class EndOverlay`:
    - `constructor(parent: HTMLElement, callbacks: { onResume: () => void; onRestartSameSeed: () => void; onNewIsland: () => void; onBackToSetup: () => void; onVolumeChange: (v: number) => void; onMuteToggle: () => void })`
    - `showPause(volume: number, muted: boolean): void`, `showMatchOver(engine: MatchEngine): void`, `hide(): void`, `isOpen(): boolean`

- [ ] **Step 1: Implement `src/ui/SetupOverlay.ts`**

- Clean translucent dark-glass card floating on the left/center over the live rotating 3D island preview so you immediately see the voxel world!
- Prominent **Quick Play (Human vs. CPU)** button at top for instant 1-click fun.
- **Map & Rules** section: Island Preset (`Archipelago`, `Twin Peaks`, `Atoll`, `Fortress Mesa`), Biome (`Temperate`, `Alpine`, `Desert`, `Volcanic`), Seed text input (debounced `250ms`!) + 🎲 Randomize button, Turn Timer (`30s / 45s / 60s`), Sudden Death Round (`6 / 10 / 15 / Off`), Sudden Death 1-HP checkbox.
- **Team Builder** section: Add/remove teams (`2–4`), edit team name, toggle `Human` / `CPU Easy` / `CPU Normal` / `CPU Hard`, pick `1–5` countryballs per team from a visual grid of all 16 nations showing mini MS-Paint flags (`getMiniFlagDataUrl`) and non-spherical badges (`CUBE`, `BRICK`, `RAWR`, `SLAB`).
- **Start Custom Match** button.

- [ ] **Step 2: Implement `src/ui/MatchHud.ts`**

- High-contrast outlined HUD directly honoring the reference screenshot's clean, unobstructed aesthetic:
  - **Top-Left:**
    - `TEAM · CountryName (CPU)  HP 100`
    - `> Grenade (fuse 3 s)  x∞`
    - Weapon 1-line tip (`Bounces. Fuse 1-5 s [F].`)
    - `Wind 24% NE` with directional arrow indicator
    - Team HP totals bar (e.g. `Allies 300 | Axis 275` in team colors)
    - Collapsible controls legend (`[WASD] roll [J] jump [Arrows] aim [Space] hold to fire` / `[Q/E] weapon [F] fuse [C] cam [Esc] menu [Drag] orbit [Wheel] zoom`) with `[?]` toggle button.
  - **Top-Center:** Round badge + large turn timer (pulses red `< 10s`) + Sudden Death warning/active banner + Airstrike instruction toast when Airstrike is selected.
  - **Bottom-Center:** Slim clickable weapon hotbar (`1–8` with ammo counts & active highlight), live charge power bar when charging, plus `[C] Cam`, `Skip`, Mute, and Menu buttons. Every button calls `(e.currentTarget as HTMLElement).blur()` on click!

- [ ] **Step 3: Implement `src/ui/SpeechBubbles.ts` and `src/ui/EndOverlay.ts`**

- `SpeechBubbles.ts`: Comic white bubbles with thick black border & speech pointer, capped at **3 concurrent bubbles** (replacing oldest if full), `2.2s` lifetime with pop-in & fade-out, projected from unit's 3D world position and clamped inside viewport margins (`16px`).
- `EndOverlay.ts`:
  - Pause modal (`Resume`, Volume slider, Mute toggle, `Restart Same Seed`, `New Island`, `Back to Setup`).
  - Match Over modal (Winner team banner + surviving hero's victory quip or Draw banner, match stats: total damage dealt, biggest single hit, drownings, shots fired, crates collected, plus `Rematch (New Island)` and `Back to Setup`).

- [ ] **Step 4: Run typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/SetupOverlay.ts src/ui/MatchHud.ts src/ui/SpeechBubbles.ts src/ui/EndOverlay.ts
git commit -m "feat: add SetupOverlay, screenshot-inspired MatchHud, comic SpeechBubbles, and EndOverlay"
```

---

### Task 11: Main App Wiring, Input Controller, Endurance Test & Live Browser Verification

**Files:**
- Create: `src/main.ts`
- Create: `tests/sim/full-match-simulation.test.ts`

**Interfaces:**
- Consumes: All modules from Tasks 1–10.
- Produces: Complete runnable CountryBall Warfare web application.

- [ ] **Step 1: Write headless full-match endurance test `tests/sim/full-match-simulation.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { MatchConfig, FIXED_DT } from '../../src/sim/game/Types';

describe('Full CPU-vs-CPU match endurance', () => {
  it('completes a full match cleanly with Sudden Death and never throws or soft-locks', () => {
    const config: MatchConfig = {
      seed: 'endurance-99',
      preset: 'atoll',
      biome: 'volcanic',
      turnSeconds: 20,
      suddenDeathRound: 3,
      suddenDeathOneHp: true,
      crateIntervalTurns: 2,
      teams: [
        { name: 'Red', color: '#e63946', isCpu: true, cpuDifficulty: 'hard', nations: ['poland', 'israel'] },
        { name: 'Blue', color: '#3a86ff', isCpu: true, cpuDifficulty: 'hard', nations: ['kazakhstan', 'nepal'] },
      ],
    };
    const engine = new MatchEngine(config);
    const planner = new CpuPlanner();
    let lastTurnUnit: string | null = null;
    let lastPhase = engine.phase;

    // Simulate up to 180 seconds of game time (10,800 ticks)
    for (let tick = 0; tick < 10800 && engine.phase !== 'MATCH_OVER'; tick++) {
      if (engine.phase === 'ACTING' || engine.phase === 'RETREAT') {
        if (engine.phase === 'ACTING' && (engine.activeUnitId !== lastTurnUnit || lastPhase !== 'ACTING')) {
          lastTurnUnit = engine.activeUnitId;
          planner.resetForTurn(engine);
        }
        const cmd = planner.tick(engine);
        if (engine.phase === 'ACTING' && cmd.triggerAirstrike) {
          engine.fireAirstrike(cmd.triggerAirstrike.target, cmd.triggerAirstrike.sweepYaw);
        } else if (engine.phase === 'ACTING' && cmd.triggerSkip) {
          engine.skipTurn();
        } else {
          engine.step(cmd, FIXED_DT);
        }
      } else {
        engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, FIXED_DT);
      }
      lastPhase = engine.phase;
      engine.drainEvents();
    }

    expect(engine.phase).toBe('MATCH_OVER');
    expect(engine.winnerTeamIndex !== null || engine.isDraw).toBe(true);
  });
});
```

- [ ] **Step 2: Run full Vitest suite**

Run: `npm test`
Expected: ALL tests across `roster-weapons`, `voxel-grid`, `island-generator`, `physics`, `match-engine`, `cpu-planner`, and `full-match-simulation` PASS!

- [ ] **Step 3: Implement `src/main.ts`**

Wire together:
1. `DioramaScene` + live preview `VoxelGrid` generated immediately on page load so the Setup screen floats over a gorgeous live rotating 3D voxel island!
2. Zero-stutter handoff: clicking **Quick Play** or **Start Match** reuses the live `VoxelGrid` when seed/preset/biome match (or regenerates once if changed), creates `MatchEngine(config, previewGrid)` + `CountryballMesh` + `NameplateSprite` per unit + `EffectsRenderer` + `HybridCamera` + `CpuPlanner` + `SoundEngine`.
3. Clean Input Manager:
   - Suppresses `contextmenu` on canvas.
   - Left-drag or Right-drag orbits in `tabletop` mode, or rotates aim yaw & pitch in `behind` mode; `Shift+drag` or middle-drag pans in `tabletop`; wheel/pinch zooms.
   - In Airstrike mode (`selectedWeapon === 'airstrike'` & human `ACTING`), moving mouse raycasts from camera onto `engine.grid` to update the 5-dot preview; Left-click confirms Airstrike drop; `[R]` rotates `airstrikeSweepYaw` by `45°`.
   - `[Space]` charges/fires; `[Esc]` or Right-click while charging cancels charge; otherwise `[Esc]` toggles Pause Menu.
   - `window.blur` clears all held keys; game key `preventDefault()` skips when `document.activeElement?.tagName === 'INPUT'`.
   - First pointer/key event calls `soundEngine.unlock()`.
4. Fixed-timestep loop (`FIXED_DT = 1/60s`, clamped `frameDt <= 0.1s`):
   - Drives human or `CpuPlanner` input into `MatchEngine.step()`.
   - Re-meshes dirty voxel chunks via `diorama.mesher.syncDirtyChunks(engine.grid)`.
   - Drains `SimEvent[]` into `effects.handleEvents()`, `sound.handleEvents()`, and `speechBubbles.push()`.
   - Updates `CountryballMesh`es, `NameplateSprite`s, `HybridCamera`, `DioramaScene` water level, `MatchHud`, and `SpeechBubbles`, then renders.
   - Properly disposes unit meshes/nameplates on Rematch or Back to Setup.

- [ ] **Step 4: Run full verification (tests + strict typecheck + production build)**

Run: `npm test && npm run build`
Expected: All Vitest tests pass, `tsc --noEmit` passes with 0 errors, `vite build` produces a clean `dist/` bundle.

- [ ] **Step 5: Live Browser Verification**

Start Vite dev server (`npm run dev`) and verify in the browser:
- Setup screen renders cleanly over rotating 3D voxel island with zero console errors.
- Quick Play launches instantaneously with zero stutter; all countryballs (including non-spherical Israel/Kazakhstan/Nepal/Reichtangle when selected) display crisp flags, ink outlines, accessories, white eyes, ground rings, and nameplates.
- Moving, jumping, aiming, switching weapons, firing Bazooka/Grenade/Airstrike carves visible 3D voxel craters with charred rims and updates HUD/speech bubbles.
- `[C]` toggles smoothly between Tabletop Orbit and Behind-the-Ball Aim cam.
- CPU turn visibly thinks, aims, charges, and fires without frame hitching.

- [ ] **Step 6: Commit**

```bash
git add src/main.ts tests/sim/full-match-simulation.test.ts
git commit -m "feat: wire CountryBall Warfare main loop, input handling, and endurance test"
```
