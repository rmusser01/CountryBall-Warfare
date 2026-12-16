# Bigger Maps, Tunneling & 18-Weapon Arsenal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scale CountryBall Warfare 3D to selectable Small (`128×64×128`), Medium (`192×72×192`), and Large (`256×80×256`) voxel islands, add full underground tunneling/digging mechanics (Blowtorch, Pneumatic Drill, and Tabletop Roof-Cutaway), and expand the arsenal to 18 `/r/polandball` × Worms 3D weapons with a categorized `[Tab]` Weapon Drawer, VFX/audio, and Fog-aware CPU AI.

**Architecture:** `VoxelGrid`, `IslandGenerator`, `SpawnValidator`, `PhysicsStepper`, and `FogOfWar` become dynamically sized from `MAP_SIZE_PRESETS` while defaulting to `'small'` when `MatchConfig.mapSize` is omitted so existing tests remain 100% backward compatible. `MatchEngine` gains an `activeTool` state for continuous tunneling and Jetpack flight plus 6 new offensive weapon archetypes and top-face cave-safe Teleport validation. On the rendering and UI side, `DioramaScene.resizeBoard`, `VoxelMesher` chunk-dimension reset, `FogTextureController.resize` + Tabletop-only `4×4` Bayer Roof-Cutaway shader, an 8-slot Quick Bar + 4-category `[Tab]` Arsenal drawer, and a unified `getPlacementMode()` controller in `src/main.ts` tie the full experience together cleanly.

**Tech Stack:** TypeScript, Three.js (`THREE.DataTexture`, `onBeforeCompile`, `PCFSoftShadowMap`), Web Audio API (`DynamicsCompressorNode`), Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-bigger-maps-tunneling-weapons-design.md`

## Global Constraints

- `src/sim/` MUST NOT import `three`, `window`, `document`, or Web Audio APIs.
- Fixed simulation timestep: `FIXED_DT = 1 / 60` seconds; frame delta clamped to `<= 0.1s`.
- No Pointer Lock anywhere; all HUD/drawer buttons `.blur()` immediately on click; `'Tab'` added to `GAME_PREVENT_DEFAULT_CODES`.
- Strict GPU resource hygiene: dispose old chunk `BufferGeometry`s, tabletop frame/ocean geometries & materials, and Fog `DataTexture` whenever map dimensions change.
- Authentic `/r/polandball` canon preserved across all new weapons and animations.
- `[Esc]` stays reserved strictly for Pause Menu / Charge Cancel; Jetpack detaches via `[X]` (or clicking the active Jetpack pill).
- `uCutawayEnabled` MUST be `0.0` in FPS and Behind-the-Ball modes and `1.0` ONLY in Tabletop Orbit when `hasRoofOverhead(grid, active.pos)` is true.
- All commands execute in worktree `/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/countryball-warfare`.

---

## File Structure Map

| File | Action | Responsibility |
|---|---|---|
| `src/sim/game/Types.ts` | Modify | Add `MapSizeId`, `MapSizePreset`, `MAP_SIZE_PRESETS`, `getMapSizePreset`, `WeaponCategory`, 18 `WeaponId`s, `ActiveToolState`, extended `ProjectileState` & `SimEvent` unions, `MatchConfig.mapSize`. |
| `src/sim/game/Weapons.ts` | Modify | Define all 18 weapons with `category`, raise Bazooka `maxSpeed` `42 → 48`, export `WEAPON_ORDER`, `QUICK_BAR_WEAPONS`, `WEAPON_CATEGORIES`, `WEAPONS`, `createInitialTeamAmmo`. |
| `src/sim/voxel/VoxelGrid.ts` | Modify | Dynamic `(sizeX, sizeY, sizeZ)` constructor + `hasRoofOverhead(grid, pos)` helper. |
| `src/sim/voxel/IslandGenerator.ts` | Modify | Accept dynamic `waterLevel`, scale all 4 presets & biomes to `grid.sizeX/Y/Z`, restrict 3D noise to solid subsurface band (`< 90ms` on `256×80×256`). |
| `src/sim/voxel/SpawnValidator.ts` | Modify | Dynamic bounds from `grid.sizeX/Y/Z` + tactical spread cap `Math.min(grid.sizeX * 0.72, 165)`. |
| `src/sim/physics/PhysicsStepper.ts` | Modify | Dynamic `isOutOfBoard(pos, grid)` + optional projectile `gravityScale` for corkscrew climb / homing steering. |
| `src/sim/game/FogOfWar.ts` | Modify | Dynamic `(sizeX, sizeZ)` grids + `fogVisionScale` support. |
| `src/sim/game/MatchEngine.ts` | Modify | Map size & water level init, `activeTool` (`blowtorch`, `drill`, `jetpack`), `validateTeleportTarget` / `executeTeleport`, `setHomingTarget`, 6 new offensive weapons (`mortar`, `homing`, `sniper`, `banana`, `holy_grenade`, `poland_rocket`), expanded crate pool. |
| `src/sim/ai/CpuPlanner.ts` | Modify | Dynamic board dimensions + Fog-aware planning for `sniper`, `mortar`, `homing`, `holy_grenade`, and `banana` within `8 rollouts/tick`. |
| `src/render/FogShader.ts` | Modify | `resize(sizeX, sizeZ)` + Tabletop-only `uCutawayEnabled`/`uCutawayPos` `4×4` Bayer dither roof cutaway + `+0.18` interior light boost. |
| `src/render/VoxelMesher.ts` | Modify | Track `(lastChunksX, lastChunksZ)` and dispose/clear old chunk meshes when grid dimensions change. |
| `src/render/DioramaScene.ts` | Modify | `resizeBoard(sizeX, sizeY, sizeZ)` disposing & rebuilding frame, seabed, ocean, shadow frustum, `camera.far`, and `scene.fog`. |
| `src/render/HybridCamera.ts` | Modify | Dynamic board clamping, preset max zoom & setup preview orbit distance/center. |
| `src/render/EffectsRenderer.ts` | Modify | Meshes & VFX for all 10 new weapons/tools, Homing lock beacon, Teleport valid/invalid ring, dynamic airstrike raycast height. |
| `src/audio/SoundEngine.ts` | Modify | Procedural synths for Holy Choir (4-voice chord), Sniper rifle crack, Teleport warp chime, Blowtorch/Drill/Jetpack loop/pulses, Poland Rocket sputter. |
| `src/ui/SetupOverlay.ts` | Modify | Add Map Size pill selector (`Small 128`, `Medium 192` [default], `Large 256`) + `PreviewParams.mapSize`. |
| `src/ui/MatchHud.ts` | Modify | 8-slot Quick Bar + `[Tab] Arsenal (18)` 4-category drawer, Fuel/Dig bar, FPS Sniper target distance, Homing/Teleport/Jetpack prompts. |
| `src/style.css` | Modify | Styles for Arsenal drawer, category headers, Fuel/Dig meters, FPS range readout, placement prompts. |
| `src/main.ts` | Modify | Unified `getPlacementMode()`, `'Tab'` preventDefault, `[X]` Jetpack detach, `diorama.resizeBoard`, strict Tabletop-only roof cutaway sync, FPS Sniper distance, CPU `triggerHomingTarget`. |
| `tests/sim/map-sizes.test.ts` | Create | Tests for 128/192/256 grids, Large gen perf, `waterLevel` coastlines, spawn spread, `isOutOfBoard`, `FogOfWar` sizing, `hasRoofOverhead`. |
| `tests/sim/tunneling-tools.test.ts` | Create | Tests for Blowtorch, Drill, Jetpack, and top-face cave-safe Teleport. |
| `tests/sim/expanded-weapons.test.ts` | Create | Tests for Mortar, Homing Missile, Sniper Rifle, Banana Bomb, Holy Hand Grenade, and Poland Space Rocket. |
| `tests/sim/roster-weapons.test.ts` | Modify | Update for 18 weapons, categories, Quick Bar, and Bazooka `maxSpeed = 48`. |
| `tests/sim/cpu-planner.test.ts` | Modify | Add tests for Sniper, Mortar, Homing, and Holy/Banana selection under Fog of War. |
| `tests/render/voxel-mesher.test.ts` | Modify | Test chunk reset on grid resize & `FogTextureController.resize` + cutaway uniform control. |
| `tests/render/effects-renderer.test.ts` | Modify | Test new weapon meshes, `HOLY_CHOIR`, `SNIPER_TRACE`, `TELEPORT`, `TOOL_TICK`, and placement markers. |
| `tests/render/hybrid-camera.test.ts` | Modify | Test dynamic 192/256 board clamping, zoom limits, and setup preview orbit scaling. |
| `tests/audio/sound-engine.test.ts` | Modify | Test new sound events (`HOLY_CHOIR`, `SNIPER_TRACE`, `TELEPORT`, `TOOL_TICK`, `POLAND_ROCKET_APEX`). |
| `tests/ui/ui-overlays.test.ts` | Modify | Test Map Size selector (`medium` default), `[Tab]` Arsenal drawer, 18-weapon selection, Fuel/Dig meter, FPS Sniper range. |

---

### Task 1: Core Types, `MAP_SIZE_PRESETS`, and 18-Weapon Catalog

**Files:**
- Modify: `src/sim/game/Types.ts:1-232`
- Modify: `src/sim/game/Weapons.ts:1-191`
- Test: `tests/sim/roster-weapons.test.ts`

**Interfaces:**
- Produces in `src/sim/game/Types.ts`:
  - `export type MapSizeId = 'small' | 'medium' | 'large'`
  - `export interface MapSizePreset { id: MapSizeId; label: string; sizeX: number; sizeY: number; sizeZ: number; initialWaterLevel: number; fogVisionScale: number; maxOrbitDistance: number; setupOrbitDistance: number }`
  - `export const MAP_SIZE_PRESETS: Record<MapSizeId, MapSizePreset>`
  - `export function getMapSizePreset(id?: MapSizeId): MapSizePreset` (defaults to `'small'` when omitted)
  - `export type WeaponCategory = 'artillery' | 'explosives' | 'precision' | 'utility'`
  - `export type WeaponId` (all 18 ids)
  - `export interface WeaponDef` (adds `category: WeaponCategory`)
  - `export type ActiveToolState` (`blowtorch` | `drill` | `jetpack`)
  - Extended `ProjectileState` optional fields: `isMortarParent?: boolean`, `isBananaParent?: boolean`, `isHolyGrenade?: boolean`, `holySinging?: boolean`, `homingTarget?: Vec3`, `homingElapsed?: number`, `polandPhase?: 'climb' | 'dive'`, `polandTarget?: Vec3`, `polandSpinPhase?: number`, `gravityScale?: number`
  - Extended `MatchConfig`: `mapSize?: MapSizeId`
  - Extended `SimEvent`: `HOLY_CHOIR`, `TOOL_TICK`, `TELEPORT`, `SNIPER_TRACE`, `POLAND_ROCKET_APEX`
- Produces in `src/sim/game/Weapons.ts`:
  - `export const WEAPON_ORDER: readonly WeaponId[]` (18 weapons)
  - `export const QUICK_BAR_WEAPONS: readonly WeaponId[]` (8 quick slots)
  - `export const WEAPON_CATEGORIES: ReadonlyArray<{ id: WeaponCategory; label: string; accent: string; weapons: readonly WeaponId[] }>`
  - `export const WEAPONS: Record<WeaponId, WeaponDef>`
  - `export function createInitialTeamAmmo(): Record<WeaponId, number>`

- [ ] **Step 1: Write the failing test in `tests/sim/roster-weapons.test.ts`**

Replace the final `it(...)` block in `tests/sim/roster-weapons.test.ts` with tests covering `MAP_SIZE_PRESETS`, all 18 weapons, 4 categories, 8-slot quick bar, and Bazooka `maxSpeed === 48`:

```ts
import { describe, it, expect } from 'vitest';
import { ROSTER, getNationDef, pickQuip } from '../../src/sim/game/Roster';
import { MAP_SIZE_PRESETS, getMapSizePreset } from '../../src/sim/game/Types';
import {
  WEAPONS,
  WEAPON_ORDER,
  QUICK_BAR_WEAPONS,
  WEAPON_CATEGORIES,
  createInitialTeamAmmo,
} from '../../src/sim/game/Weapons';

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

  it('defines Small, Medium, and Large map size presets with backward-compatible default', () => {
    expect(MAP_SIZE_PRESETS.small).toMatchObject({ sizeX: 128, sizeY: 64, sizeZ: 128, initialWaterLevel: 6.0 });
    expect(MAP_SIZE_PRESETS.medium).toMatchObject({ sizeX: 192, sizeY: 72, sizeZ: 192, initialWaterLevel: 7.0 });
    expect(MAP_SIZE_PRESETS.large).toMatchObject({ sizeX: 256, sizeY: 80, sizeZ: 256, initialWaterLevel: 8.0 });
    expect(getMapSizePreset(undefined).id).toBe('small');
    expect(getMapSizePreset('large').sizeX).toBe(256);
  });

  it('defines 18 weapons across 4 categories with spec-compliant ammo and quick bar', () => {
    expect(WEAPON_ORDER).toHaveLength(18);
    expect(QUICK_BAR_WEAPONS).toHaveLength(8);
    expect(WEAPON_CATEGORIES).toHaveLength(4);

    const categorizedIds = WEAPON_CATEGORIES.flatMap((c) => [...c.weapons]);
    expect(categorizedIds).toHaveLength(18);
    expect(new Set(categorizedIds).size).toBe(18);

    const ammo = createInitialTeamAmmo();
    expect(ammo.bazooka).toBe(Infinity);
    expect(ammo.mortar).toBe(3);
    expect(ammo.homing).toBe(2);
    expect(ammo.airstrike).toBe(2);
    expect(ammo.grenade).toBe(Infinity);
    expect(ammo.cluster).toBe(3);
    expect(ammo.banana).toBe(1);
    expect(ammo.holy_grenade).toBe(1);
    expect(ammo.poland_rocket).toBe(1);
    expect(ammo.dynamite).toBe(2);
    expect(ammo.mine).toBe(3);
    expect(ammo.shotgun).toBe(Infinity);
    expect(ammo.sniper).toBe(3);
    expect(ammo.bat).toBe(Infinity);
    expect(ammo.blowtorch).toBe(3);
    expect(ammo.drill).toBe(3);
    expect(ammo.jetpack).toBe(2);
    expect(ammo.teleport).toBe(2);

    expect(WEAPONS.bazooka.maxSpeed).toBe(48);
    expect(WEAPONS.mortar.maxSpeed).toBe(58);
    expect(WEAPONS.holy_grenade.blastRadius).toBe(8.5);
    expect(WEAPONS.holy_grenade.maxDamage).toBe(95);
    expect(WEAPONS.shotgun.shotsPerTurn).toBe(2);
    expect(WEAPONS.dynamite.retreatSeconds).toBe(5);
    expect(WEAPONS.mine.retreatSeconds).toBe(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/sim/roster-weapons.test.ts`
Expected: FAIL because `MAP_SIZE_PRESETS`, `QUICK_BAR_WEAPONS`, `WEAPON_CATEGORIES`, and the 10 new weapons are not yet defined.

- [ ] **Step 3: Update `src/sim/game/Types.ts`**

Add `MapSizeId`, `MapSizePreset`, `MAP_SIZE_PRESETS`, `getMapSizePreset`, `WeaponCategory`, all 18 `WeaponId` literals, `ActiveToolState`, extended `ProjectileState`, `MatchConfig.mapSize`, and the 5 new `SimEvent` variants:

```ts
export type MapSizeId = 'small' | 'medium' | 'large';

export interface MapSizePreset {
  id: MapSizeId;
  label: string;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  initialWaterLevel: number;
  fogVisionScale: number;
  maxOrbitDistance: number;
  setupOrbitDistance: number;
}

export const MAP_SIZE_PRESETS: Record<MapSizeId, MapSizePreset> = {
  small: {
    id: 'small',
    label: 'Small (128)',
    sizeX: 128,
    sizeY: 64,
    sizeZ: 128,
    initialWaterLevel: 6.0,
    fogVisionScale: 1.0,
    maxOrbitDistance: 135,
    setupOrbitDistance: 92,
  },
  medium: {
    id: 'medium',
    label: 'Medium (192)',
    sizeX: 192,
    sizeY: 72,
    sizeZ: 192,
    initialWaterLevel: 7.0,
    fogVisionScale: 1.15,
    maxOrbitDistance: 195,
    setupOrbitDistance: 132,
  },
  large: {
    id: 'large',
    label: 'Large (256)',
    sizeX: 256,
    sizeY: 80,
    sizeZ: 256,
    initialWaterLevel: 8.0,
    fogVisionScale: 1.3,
    maxOrbitDistance: 260,
    setupOrbitDistance: 175,
  },
};

export function getMapSizePreset(id?: MapSizeId): MapSizePreset {
  return MAP_SIZE_PRESETS[id ?? 'small'] ?? MAP_SIZE_PRESETS.small;
}
```

Update `WeaponCategory`, `WeaponId`, `WeaponDef`, `ActiveToolState`, `ProjectileState`, `MatchConfig`, and `SimEvent`:

```ts
export type WeaponCategory = 'artillery' | 'explosives' | 'precision' | 'utility';

export type WeaponId =
  | 'bazooka'
  | 'mortar'
  | 'homing'
  | 'airstrike'
  | 'grenade'
  | 'cluster'
  | 'banana'
  | 'holy_grenade'
  | 'poland_rocket'
  | 'dynamite'
  | 'mine'
  | 'shotgun'
  | 'sniper'
  | 'bat'
  | 'blowtorch'
  | 'drill'
  | 'jetpack'
  | 'teleport';

export interface WeaponDef {
  id: WeaponId;
  category: WeaponCategory;
  name: string;
  shortName: string;
  initialAmmo: number;
  blastRadius: number;
  maxDamage: number;
  knockbackStrength: number;
  windFactor: number;
  bounces: boolean;
  bounceRestitution: number;
  hasFuse: boolean;
  defaultFuse: number;
  chargeable: boolean;
  minSpeed: number;
  maxSpeed: number;
  shotsPerTurn: number;
  retreatSeconds: number;
  tip: string;
}

export type ActiveToolState =
  | {
      kind: 'blowtorch';
      timeLeft: number;
      maxTime: number;
      distSinceCarve: number;
      burnCooldowns: Record<string, number>;
    }
  | {
      kind: 'drill';
      timeLeft: number;
      maxTime: number;
      distSinceCarve: number;
    }
  | {
      kind: 'jetpack';
      fuel: number;
      maxFuel: number;
      thrusting: boolean;
    };
```

Extend `ProjectileState`:
```ts
export interface ProjectileState {
  id: string;
  weaponId: WeaponId;
  ownerId: string;
  pos: Vec3;
  vel: Vec3;
  fuse: number;
  age: number;
  bounces: boolean;
  bounceRestitution?: number;
  windFactor: number;
  blastRadius: number;
  maxDamage: number;
  knockbackStrength?: number;
  isClusterParent?: boolean;
  isBomblet?: boolean;
  isMortarParent?: boolean;
  isBananaParent?: boolean;
  isHolyGrenade?: boolean;
  holySinging?: boolean;
  homingTarget?: Vec3;
  homingElapsed?: number;
  polandPhase?: 'climb' | 'dive';
  polandTarget?: Vec3;
  polandSpinPhase?: number;
  gravityScale?: number;
}
```

Add `mapSize?: MapSizeId;` to `MatchConfig` and add the 5 new `SimEvent` variants:
```ts
  | { type: 'HOLY_CHOIR'; pos: Vec3 }
  | { type: 'TOOL_TICK'; tool: 'blowtorch' | 'drill' | 'jetpack'; unitId: string; pos: Vec3; dir: Vec3; active: boolean }
  | { type: 'TELEPORT'; unitId: string; from: Vec3; to: Vec3 }
  | { type: 'SNIPER_TRACE'; from: Vec3; to: Vec3 }
  | { type: 'POLAND_ROCKET_APEX'; pos: Vec3; ownerId: string };
```

- [ ] **Step 4: Update `src/sim/game/Weapons.ts` with all 18 weapons & categories**

```ts
import type { WeaponCategory, WeaponDef, WeaponId } from './Types';

export const WEAPON_ORDER: readonly WeaponId[] = [
  'bazooka',
  'mortar',
  'homing',
  'airstrike',
  'grenade',
  'cluster',
  'banana',
  'holy_grenade',
  'poland_rocket',
  'dynamite',
  'mine',
  'shotgun',
  'sniper',
  'bat',
  'blowtorch',
  'drill',
  'jetpack',
  'teleport',
];

export const QUICK_BAR_WEAPONS: readonly WeaponId[] = [
  'bazooka',
  'grenade',
  'shotgun',
  'sniper',
  'mortar',
  'blowtorch',
  'drill',
  'jetpack',
];

export const WEAPON_CATEGORIES: ReadonlyArray<{
  id: WeaponCategory;
  label: string;
  accent: string;
  weapons: readonly WeaponId[];
}> = [
  {
    id: 'artillery',
    label: 'Artillery',
    accent: '#ef4444',
    weapons: ['bazooka', 'mortar', 'homing', 'airstrike'],
  },
  {
    id: 'explosives',
    label: 'Explosives & Chaos',
    accent: '#f59e0b',
    weapons: ['grenade', 'cluster', 'banana', 'holy_grenade', 'poland_rocket', 'dynamite', 'mine'],
  },
  {
    id: 'precision',
    label: 'Precision & Melee',
    accent: '#3b82f6',
    weapons: ['shotgun', 'sniper', 'bat'],
  },
  {
    id: 'utility',
    label: 'Digging & Mobility',
    accent: '#10b981',
    weapons: ['blowtorch', 'drill', 'jetpack', 'teleport'],
  },
];

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  bazooka: {
    id: 'bazooka',
    category: 'artillery',
    name: 'Bazooka',
    shortName: 'BAZ',
    initialAmmo: Infinity,
    blastRadius: 4.5,
    maxDamage: 45,
    knockbackStrength: 24,
    windFactor: 1.0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: true,
    minSpeed: 12,
    maxSpeed: 48,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Hold Fire to charge rocket speed. Affected by wind.',
  },
  mortar: {
    id: 'mortar',
    category: 'artillery',
    name: 'Mortar',
    shortName: 'MRT',
    initialAmmo: 3,
    blastRadius: 3.5,
    maxDamage: 35,
    knockbackStrength: 22,
    windFactor: 0.4,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: true,
    minSpeed: 18,
    maxSpeed: 58,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Long-range shell (~105v) that bursts into 4 shrapnel fragments.',
  },
  homing: {
    id: 'homing',
    category: 'artillery',
    name: 'Homing Missile',
    shortName: 'HOM',
    initialAmmo: 2,
    blastRadius: 4.5,
    maxDamage: 45,
    knockbackStrength: 24,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: true,
    minSpeed: 14,
    maxSpeed: 42,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Left-click target to lock beacon, then hold [Space] to launch.',
  },
  airstrike: {
    id: 'airstrike',
    category: 'artillery',
    name: 'Airstrike',
    shortName: 'AIR',
    initialAmmo: 2,
    blastRadius: 3.5,
    maxDamage: 30,
    knockbackStrength: 20,
    windFactor: 0.05,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Click target ground to drop 5 bombs from above. [R] rotates sweep.',
  },
  grenade: {
    id: 'grenade',
    category: 'explosives',
    name: 'Grenade',
    shortName: 'GRN',
    initialAmmo: Infinity,
    blastRadius: 4.5,
    maxDamage: 45,
    knockbackStrength: 23,
    windFactor: 0,
    bounces: true,
    bounceRestitution: 0.55,
    hasFuse: true,
    defaultFuse: 3,
    chargeable: true,
    minSpeed: 10,
    maxSpeed: 36,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Bounces on terrain; ignores wind. Press [F] to cycle 1–5s fuse.',
  },
  cluster: {
    id: 'cluster',
    category: 'explosives',
    name: 'Cluster Bomb',
    shortName: 'CLS',
    initialAmmo: 3,
    blastRadius: 2.5,
    maxDamage: 15,
    knockbackStrength: 18,
    windFactor: 0,
    bounces: true,
    bounceRestitution: 0.55,
    hasFuse: true,
    defaultFuse: 3,
    chargeable: true,
    minSpeed: 10,
    maxSpeed: 36,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Splits into 5 explosive bomblets after fuse. Press [F] for 1–5s fuse.',
  },
  banana: {
    id: 'banana',
    category: 'explosives',
    name: 'Banana Bomb',
    shortName: 'BAN',
    initialAmmo: 1,
    blastRadius: 3.5,
    maxDamage: 30,
    knockbackStrength: 24,
    windFactor: 0,
    bounces: true,
    bounceRestitution: 0.78,
    hasFuse: true,
    defaultFuse: 3,
    chargeable: true,
    minSpeed: 10,
    maxSpeed: 38,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'High-bounce chaos! Splits into 6 bouncing mini-bananas.',
  },
  holy_grenade: {
    id: 'holy_grenade',
    category: 'explosives',
    name: 'Holy Hand Grenade',
    shortName: 'HLY',
    initialAmmo: 1,
    blastRadius: 8.5,
    maxDamage: 95,
    knockbackStrength: 40,
    windFactor: 0,
    bounces: true,
    bounceRestitution: 0.38,
    hasFuse: true,
    defaultFuse: 4.5,
    chargeable: true,
    minSpeed: 10,
    maxSpeed: 34,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Sings "Hallelujah!" before carving a massive 8.5-voxel crater.',
  },
  poland_rocket: {
    id: 'poland_rocket',
    category: 'explosives',
    name: 'Poland Space Rocket',
    shortName: 'SPC',
    initialAmmo: 1,
    blastRadius: 7.0,
    maxDamage: 80,
    knockbackStrength: 34,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: true,
    minSpeed: 25,
    maxSpeed: 95,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Hold [Space] to set target range (25–95v). Polan almost into space!',
  },
  dynamite: {
    id: 'dynamite',
    category: 'explosives',
    name: 'Dynamite',
    shortName: 'DYN',
    initialAmmo: 2,
    blastRadius: 6.5,
    maxDamage: 70,
    knockbackStrength: 32,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: true,
    defaultFuse: 5,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 5,
    tip: 'Drops at your feet with a 5s fuse — run away fast!',
  },
  mine: {
    id: 'mine',
    category: 'explosives',
    name: 'Proximity Mine',
    shortName: 'MIN',
    initialAmmo: 3,
    blastRadius: 4.0,
    maxDamage: 45,
    knockbackStrength: 24,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 3,
    tip: 'Drops at feet and arms in 3s. Detonates when any unit comes near.',
  },
  shotgun: {
    id: 'shotgun',
    category: 'precision',
    name: 'Shotgun',
    shortName: 'SHG',
    initialAmmo: Infinity,
    blastRadius: 1.6,
    maxDamage: 25,
    knockbackStrength: 18,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 2,
    retreatSeconds: 0,
    tip: '2 instant hitscan shots per turn. Great for knocking enemies off cliffs.',
  },
  sniper: {
    id: 'sniper',
    category: 'precision',
    name: 'Sniper Rifle',
    shortName: 'SNP',
    initialAmmo: 3,
    blastRadius: 1.2,
    maxDamage: 45,
    knockbackStrength: 20,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Pinpoint 105-voxel hitscan shot. Pair with [V] FPS scope zoom!',
  },
  bat: {
    id: 'bat',
    category: 'precision',
    name: 'Baseball Bat',
    shortName: 'BAT',
    initialAmmo: Infinity,
    blastRadius: 0,
    maxDamage: 30,
    knockbackStrength: 34,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Close-range melee swing with huge knockback into the ocean.',
  },
  blowtorch: {
    id: 'blowtorch',
    category: 'utility',
    name: 'Blowtorch',
    shortName: 'TRC',
    initialAmmo: 3,
    blastRadius: 2.0,
    maxDamage: 15,
    knockbackStrength: 10,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 2.5,
    tip: 'Press [Space] to tunnel forward (±32° pitch) and roast close foes.',
  },
  drill: {
    id: 'drill',
    category: 'utility',
    name: 'Pneumatic Drill',
    shortName: 'DRL',
    initialAmmo: 3,
    blastRadius: 2.2,
    maxDamage: 0,
    knockbackStrength: 0,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 2.5,
    tip: 'Press [Space] to bore straight down into shelter. Stops safely at bedrock/water.',
  },
  jetpack: {
    id: 'jetpack',
    category: 'utility',
    name: 'Jetpack',
    shortName: 'JET',
    initialAmmo: 2,
    blastRadius: 0,
    maxDamage: 0,
    knockbackStrength: 0,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Fly with [Space]/[J] + [WASD]; press [X] to detach and still fire!',
  },
  teleport: {
    id: 'teleport',
    category: 'utility',
    name: 'Teleport',
    shortName: 'TEL',
    initialAmmo: 2,
    blastRadius: 0,
    maxDamage: 0,
    knockbackStrength: 0,
    windFactor: 0,
    bounces: false,
    bounceRestitution: 0,
    hasFuse: false,
    defaultFuse: 0,
    chargeable: false,
    minSpeed: 0,
    maxSpeed: 0,
    shotsPerTurn: 1,
    retreatSeconds: 0,
    tip: 'Click explored dry ground or open cave floor to beam cleanly.',
  },
};

export function createInitialTeamAmmo(): Record<WeaponId, number> {
  const ammo = {} as Record<WeaponId, number>;
  for (const id of WEAPON_ORDER) {
    ammo[id] = WEAPONS[id].initialAmmo;
  }
  return ammo;
}
```

- [ ] **Step 5: Run tests and typecheck**

Run: `npm test -- tests/sim/roster-weapons.test.ts && npx tsc --noEmit`
Expected: PASS (`roster-weapons.test.ts` green; note if `MatchEngine.ts` or `EffectsRenderer.ts` has exhaustive switch warnings, add a safe default branch or defer strict exhaustive error check to `npm test`).

- [ ] **Step 6: Commit**

```bash
git add src/sim/game/Types.ts src/sim/game/Weapons.ts tests/sim/roster-weapons.test.ts
git commit -m "feat(sim): add MapSizeId presets and 18-weapon catalog types"
```

---

### Task 2: Dynamic Multi-Size World (`VoxelGrid`, `IslandGenerator`, `SpawnValidator`, `PhysicsStepper`, `FogOfWar`)

**Files:**
- Modify: `src/sim/voxel/VoxelGrid.ts:1-247`
- Modify: `src/sim/voxel/IslandGenerator.ts:1-349`
- Modify: `src/sim/voxel/SpawnValidator.ts:1-140`
- Modify: `src/sim/physics/PhysicsStepper.ts:1-45,374-385,454-458,530-555,565-630`
- Modify: `src/sim/game/FogOfWar.ts:1-285`
- Modify: `src/sim/game/MatchEngine.ts:128-285,456-477`
- Modify: `src/sim/ai/CpuPlanner.ts:78-86,140-158,668-683,886-930`
- Test: `tests/sim/map-sizes.test.ts`

**Interfaces:**
- Produces in `src/sim/voxel/VoxelGrid.ts`:
  - `constructor(sizeX = GRID_X, sizeY = GRID_Y, sizeZ = GRID_Z)`
  - `export function hasRoofOverhead(grid: VoxelGrid, pos: Vec3): boolean`
- Produces in `src/sim/voxel/IslandGenerator.ts`:
  - `export function generateIsland(grid: VoxelGrid, options: { seed: string; preset: IslandPreset; biome: BiomeId; waterLevel?: number }): void`
- Produces in `src/sim/physics/PhysicsStepper.ts`:
  - `export function isOutOfBoard(pos: Vec3, grid?: VoxelGrid): boolean`
- Produces in `src/sim/game/FogOfWar.ts`:
  - `constructor(teamCount: number, enabled: boolean, baseVisionRadius = DEFAULT_FOG_VISION_RADIUS, sizeX = GRID_X, sizeZ = GRID_Z)`
  - `readonly sizeX: number; readonly sizeZ: number;`

- [ ] **Step 1: Write failing tests in `tests/sim/map-sizes.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { FogOfWar, FOG_VISIBLE } from '../../src/sim/game/FogOfWar';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  MAP_SIZE_PRESETS,
  TEAM_COLORS,
  VoxelMaterial,
  type MapSizeId,
  type MatchConfig,
} from '../../src/sim/game/Types';
import { isOutOfBoard } from '../../src/sim/physics/PhysicsStepper';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { createRng } from '../../src/sim/voxel/Prng';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { VoxelGrid, hasRoofOverhead } from '../../src/sim/voxel/VoxelGrid';

function makeConfig(mapSize: MapSizeId): MatchConfig {
  return {
    seed: 'scale-test-42',
    preset: 'archipelago',
    biome: 'temperate',
    mapSize,
    turnSeconds: 45,
    suddenDeathRound: 10,
    suddenDeathOneHp: false,
    crateIntervalTurns: 2,
    fogOfWar: true,
    fogVisionRadius: 30,
    teams: [
      { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'uk'] },
      { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany', 'france'] },
    ],
  };
}

describe('Dynamic multi-size maps', () => {
  it('allocates Small, Medium, and Large VoxelGrids with accurate chunk dimensions', () => {
    for (const id of ['small', 'medium', 'large'] as const) {
      const p = MAP_SIZE_PRESETS[id];
      const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
      expect(grid.sizeX).toBe(p.sizeX);
      expect(grid.sizeY).toBe(p.sizeY);
      expect(grid.sizeZ).toBe(p.sizeZ);
      expect(grid.chunksX).toBe(p.sizeX / 16);
      expect(grid.chunksZ).toBe(p.sizeZ / 16);
      expect(grid.rawData().length).toBe(p.sizeX * p.sizeY * p.sizeZ);
      expect(grid.get(p.sizeX - 1, p.sizeY, p.sizeZ - 1)).toBe(VoxelMaterial.AIR);
      expect(grid.get(0, -1, 0)).toBe(VoxelMaterial.BEDROCK);
    }
  });

  it('generates Large 256×80×256 islands quickly with dry land and underwater borders', () => {
    const p = MAP_SIZE_PRESETS.large;
    const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
    const t0 = performance.now();
    generateIsland(grid, {
      seed: 'large-perf',
      preset: 'twin_peaks',
      biome: 'alpine',
      waterLevel: p.initialWaterLevel,
    });
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(400);

    // Border must be submerged below waterLevel
    expect(grid.getSurfaceY(2, 128)).toBeLessThan(p.initialWaterLevel);
    expect(grid.getSurfaceY(253, 128)).toBeLessThan(p.initialWaterLevel);

    // SpawnValidator finds well-spaced dry points within tactical spread cap
    const spawns = findSpawnPoints(grid, 4, p.initialWaterLevel, createRng('spawns'));
    expect(spawns).toHaveLength(4);
    for (const sp of spawns) {
      expect(sp.y).toBeGreaterThan(p.initialWaterLevel + 1);
      expect(sp.x).toBeGreaterThan(10);
      expect(sp.x).toBeLessThan(p.sizeX - 10);
    }
  });

  it('scales isOutOfBoard, FogOfWar, and MatchEngine waterLevel to map preset', () => {
    const engine = new MatchEngine(makeConfig('large'));
    expect(engine.grid.sizeX).toBe(256);
    expect(engine.grid.sizeY).toBe(80);
    expect(engine.grid.sizeZ).toBe(256);
    expect(engine.waterLevel).toBe(8.0);
    expect(engine.fog.sizeX).toBe(256);
    expect(engine.fog.sizeZ).toBe(256);
    expect(engine.fog.baseVisionRadius).toBeCloseTo(30 * 1.3, 1);
    expect(isOutOfBoard({ x: 240, y: 15, z: 240 }, engine.grid)).toBe(false);
    expect(isOutOfBoard({ x: 270, y: 15, z: 128 }, engine.grid)).toBe(true);

    const fog = new FogOfWar(2, true, 30, 192, 192);
    expect(fog.getGrid(0)?.length).toBe(192 * 192);
    fog.addTemporaryReveal(0, { x: 180, y: 10, z: 180 }, 10, 2);
    expect(fog.getCellState(0, 180, 180)).toBe(FOG_VISIBLE);
  });

  it('detects overhead solid roofs via hasRoofOverhead', () => {
    const grid = new VoxelGrid(64, 64, 64);
    grid.set(20, 10, 20, VoxelMaterial.ROCK);
    expect(hasRoofOverhead(grid, { x: 20.5, y: 12.2, z: 20.5 })).toBe(false);
    grid.set(20, 16, 20, VoxelMaterial.ROCK);
    expect(hasRoofOverhead(grid, { x: 20.5, y: 12.2, z: 20.5 })).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/sim/map-sizes.test.ts`
Expected: FAIL (`VoxelGrid` ignores constructor args, `hasRoofOverhead` missing, `FogOfWar` hardcoded `128`).

- [ ] **Step 3: Update `src/sim/voxel/VoxelGrid.ts`**

Change class fields to accept `(sizeX = GRID_X, sizeY = GRID_Y, sizeZ = GRID_Z)` in the constructor:

```ts
export class VoxelGrid {
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly chunkSize = CHUNK_SIZE;
  readonly chunksX: number;
  readonly chunksZ: number;

  private readonly data: Uint8Array;
  private readonly dirtyChunks: Uint8Array;

  constructor(sizeX: number = GRID_X, sizeY: number = GRID_Y, sizeZ: number = GRID_Z) {
    this.sizeX = sizeX;
    this.sizeY = sizeY;
    this.sizeZ = sizeZ;
    this.chunksX = Math.ceil(sizeX / CHUNK_SIZE);
    this.chunksZ = Math.ceil(sizeZ / CHUNK_SIZE);
    this.data = new Uint8Array(sizeX * sizeY * sizeZ);
    this.dirtyChunks = new Uint8Array(this.chunksX * this.chunksZ);
  }
```

At the bottom of `src/sim/voxel/VoxelGrid.ts`, export `hasRoofOverhead`:

```ts
/**
 * Returns true if any solid voxel lies overhead within `[pos.y + 2 .. pos.y + 26]`.
 */
export function hasRoofOverhead(grid: VoxelGrid, pos: Vec3): boolean {
  const ix = Math.floor(pos.x);
  const iz = Math.floor(pos.z);
  const startY = Math.max(0, Math.floor(pos.y + 2));
  const endY = Math.min(grid.sizeY - 1, Math.floor(pos.y + 26));
  for (let y = startY; y <= endY; y++) {
    if (grid.isSolid(ix, y, iz)) {
      return true;
    }
  }
  return false;
}
```

- [ ] **Step 4: Update `src/sim/voxel/IslandGenerator.ts` for dynamic `grid.sizeX/Y/Z`, dynamic `waterLevel`, and subsurface-only 3D noise**

Key changes in `src/sim/voxel/IslandGenerator.ts`:
- Accept `options: { seed: string; preset: IslandPreset; biome: BiomeId; waterLevel?: number }`.
- Derive:
  - `sizeX = grid.sizeX`, `sizeY = grid.sizeY`, `sizeZ = grid.sizeZ`
  - `scaleXZ = sizeX / 128`, `scaleY = sizeY / 64`
  - `waterLevel = options.waterLevel ?? INITIAL_WATER_LEVEL`
  - `borderMargin = Math.max(6, Math.round(sizeX * 0.055))`
  - `borderTaper = Math.max(10, Math.round(sizeX * 0.085))`
  - `seabedBase = Math.max(2.2, waterLevel - 3.8)`
- Pass `(sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase)` into `edgeFalloffMask`, `applyMildTerracing`, and all four height builders (`buildArchipelagoHeightFn`, `buildTwinPeaksHeightFn`, `buildAtollHeightFn`, `buildFortressMesaHeightFn`):
  - `Archipelago`: `lobeCount = Math.round((3 + Math.floor(rng() * 3)) * (scaleXZ > 1.3 ? 1.45 : scaleXZ > 1.1 ? 1.2 : 1))`; center `(sizeX * 0.5, sizeZ * 0.5)`; dist `(20 + rng() * 16) * scaleXZ`; radius `(17 + rng() * 5) * Math.min(1.45, scaleXZ)`; height `(11 + rng() * 7) * (1 + (scaleY - 1) * 1.4)`.
  - `Twin Peaks`: `sep = (28 + rng() * 4) * scaleXZ`; `shelf` radii `35 * scaleXZ, 16 * scaleXZ`; `spire` radius `20 * scaleXZ`; peak heights `(30 + rng() * 5) * (1 + (scaleY - 1) * 1.65)` (giving ~32 / ~43 / ~54 peaks on Small/Medium/Large!); strait carve width `(4..13) * scaleXZ`.
  - `Atoll`: `ringRadius = (36 + rng() * 4) * scaleXZ`; `ringWidth = 14 * scaleXZ`; `ringHeight = ringProfile * 13.5 * (1 + (scaleY - 1) * 1.5)`.
  - `Fortress Mesa`: outer ledge `(46..32) * scaleXZ`, inner plateau `(31..20) * scaleXZ`, heights scaled by `(1 + (scaleY - 1) * 1.6)`.
  - Keep noise frequency constant in world space (`x * 0.028`) or lightly scaled (`0.028 / Math.sqrt(scaleXZ)`) so hills feel natural and sweeping on Large maps.
- Pass `waterLevel` into `pickVoxelMaterial(biome, y, topY, slope, pocketNoise, waterLevel)` so beach sand (`topY <= waterLevel + 2`), alpine snowline (`topY < waterLevel + 5`), desert sand (`topY <= waterLevel + 6`), and volcanic coasts (`topY <= waterLevel + 3`) align cleanly with `waterLevel` (`6.0 / 7.0 / 8.0`)!
- Allocate `heights = new Int16Array(sizeX * sizeZ)` and `pocketCache = new Float32Array(sizeX * sizeZ)`.
- Keep 3D cave/overhang noise strictly inside `if (topY >= waterLevel + 6 && y >= minArchY && y <= topY - 3)` using `grid.rawData()` direct index writes for the initial fill (then `grid.markAllDirty()` once at the end) so `256×80×256` generation finishes in `< 90ms` without 5 million per-voxel dirty-chunk checks!

- [ ] **Step 5: Update `src/sim/voxel/SpawnValidator.ts` for dynamic grid bounds & tactical spread cap**

Update `findSpawnPoints(grid, count, waterLevel, rng)`:
- Replace hardcoded `SPAWN_MIN_COORD / SPAWN_MAX_COORD / SPAWN_MAX_SURFACE_Y` with:
  - `const margin = Math.max(8, Math.round(grid.sizeX * 0.065));`
  - `const minX = margin; const maxX = grid.sizeX - 1 - margin;`
  - `const minZ = margin; const maxZ = grid.sizeZ - 1 - margin;`
  - `const maxSurfaceY = grid.sizeY - 8;`
- Cap greedy farthest-point spread using a tactical spread cap `const maxSpread = Math.min(grid.sizeX * 0.72, 165);` (e.g., inside `selectFarthestNext(pool, used, selected, maxSpread)`: clamp each candidate's `minDist` to `maxSpread` or prefer candidates whose max distance to the first selected anchor is `<= maxSpread` when available, falling back to uncapped farthest-point if none exist).

- [ ] **Step 6: Update `src/sim/physics/PhysicsStepper.ts`, `src/sim/game/FogOfWar.ts`, `src/sim/game/MatchEngine.ts`, and `src/sim/ai/CpuPlanner.ts` for dynamic grid dimensions**

1. In `src/sim/physics/PhysicsStepper.ts`:
```ts
export function isOutOfBoard(pos: Vec3, grid?: VoxelGrid): boolean {
  const maxX = grid ? grid.sizeX : GRID_X;
  const maxZ = grid ? grid.sizeZ : GRID_Z;
  return (
    pos.x < -BOARD_OUT_MARGIN ||
    pos.x > maxX + BOARD_OUT_MARGIN ||
    pos.z < -BOARD_OUT_MARGIN ||
    pos.z > maxZ + BOARD_OUT_MARGIN ||
    pos.y < -BOARD_OUT_MARGIN
  );
}
```
Pass `grid` at all `isOutOfBoard(pos, grid)` call sites inside `stepUnitMovement`, `stepProjectile`, and `stepFallingObject`. Also support `const gravScale = proj.gravityScale ?? 1; proj.vel.y -= GRAVITY * gravScale * dt;` inside `stepProjectile`.

2. In `src/sim/game/FogOfWar.ts`:
- Add `readonly sizeX: number; readonly sizeZ: number;`
- Constructor: `(teamCount: number, enabled: boolean, baseVisionRadius = DEFAULT_FOG_VISION_RADIUS, sizeX = GRID_X, sizeZ = GRID_Z)`
- Allocate `new Uint8Array(this.sizeX * this.sizeZ)` and replace all `GRID_X` / `GRID_Z` references inside `stampCircle`, `getCellState`, and `isNearVisibleArea` with `this.sizeX` / `this.sizeZ`.

3. In `src/sim/game/MatchEngine.ts`:
- Resolve `const mapPreset = getMapSizePreset(config.mapSize);`
- Set `this.waterLevel = existingGrid ? (config.mapSize ? mapPreset.initialWaterLevel : INITIAL_WATER_LEVEL) : mapPreset.initialWaterLevel;`
- If `!existingGrid`, construct `new VoxelGrid(mapPreset.sizeX, mapPreset.sizeY, mapPreset.sizeZ)` and call `generateIsland(this.grid, { ...config, waterLevel: this.waterLevel })`.
- Initialize `this.fog = new FogOfWar(this.teams.length, Boolean(config.fogOfWar), (config.fogVisionRadius ?? DEFAULT_FOG_VISION_RADIUS) * mapPreset.fogVisionScale, this.grid.sizeX, this.grid.sizeZ)`.
- Replace `GRID_X` / `GRID_Z` in `spawnInitialUnits` & `fallbackSpawnPoint` with `this.grid.sizeX` / `this.grid.sizeZ`.
- Replace `AIRSTRIKE_SPAWN_Y` constant with `this.grid.sizeY + 14`.

4. In `src/sim/ai/CpuPlanner.ts`:
- Replace `GRID_X` / `GRID_Z` in `isTileDryAndSafe` and airstrike clamping with `engine.grid.sizeX` / `engine.grid.sizeZ`.
- Replace `AIRSTRIKE_SPAWN_Y` in `simulateAirstrikeCandidate` with `engine.grid.sizeY + 14`.

- [ ] **Step 7: Run tests to verify all pass**

Run: `npm test -- tests/sim/map-sizes.test.ts tests/sim/voxel-grid.test.ts tests/sim/island-generator.test.ts tests/sim/fog-of-war.test.ts tests/sim/physics.test.ts`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add src/sim/voxel/VoxelGrid.ts src/sim/voxel/IslandGenerator.ts src/sim/voxel/SpawnValidator.ts src/sim/physics/PhysicsStepper.ts src/sim/game/FogOfWar.ts src/sim/game/MatchEngine.ts src/sim/ai/CpuPlanner.ts tests/sim/map-sizes.test.ts
git commit -m "feat(sim): scale VoxelGrid, IslandGenerator, SpawnValidator, Physics, and FogOfWar to dynamic map sizes"
```

---

### Task 3: Tunneling & Mobility Tools (`Blowtorch`, `Drill`, `Jetpack`, `Teleport`) in `MatchEngine`

**Files:**
- Modify: `src/sim/game/MatchEngine.ts`
- Test: `tests/sim/tunneling-tools.test.ts`

**Interfaces:**
- Produces on `MatchEngine`:
  - `activeTool: ActiveToolState | null`
  - `jetpackUsedThisTurn: boolean`
  - `detachJetpack(): boolean` (detaches Jetpack cleanly back to `ACTING`, suppresses immediate fire until `[Space]` released, keeps `jetpackUsedThisTurn = true`)
  - `validateTeleportTarget(hitPoint: Vec3, hitNormal: Vec3, viewerTeam: number | null): { valid: boolean; landingPos: Vec3 }` (validates directly at the raycast hit top face: `hitNormal.y > 0.5`, `gy >= this.waterLevel + 0.5`, solid voxel at `(gx, gy - 1, gz)`, `3` clear `AIR` voxels at `gy, gy+1, gy+2`, and explored/visible under Fog of War)
  - `executeTeleport(hitPoint: Vec3, hitNormal: Vec3): boolean`

- [ ] **Step 1: Write failing tests in `tests/sim/tunneling-tools.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function makeSolidHillGrid(): VoxelGrid {
  const grid = new VoxelGrid(128, 64, 128);
  for (let z = 20; z <= 108; z++) {
    for (let x = 20; x <= 108; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      const topY = x >= 66 && x <= 82 ? 28 : 16;
      for (let y = 1; y <= topY; y++) {
        grid.set(x, y, z, y === topY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeConfig(fogOfWar = false): MatchConfig {
  return {
    seed: 'tunnel-1',
    preset: 'archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar,
    teams: [
      { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      { name: 'Blue', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany'] },
    ],
  };
}

function advanceToActing(engine: MatchEngine): void {
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  engine.drainEvents();
}

describe('Tunneling & Mobility Tools', () => {
  it('Blowtorch carves an uphill tunnel with pitch clamped to ±32°, roasts nearby enemy on cooldown, and enters RETREAT', () => {
    const grid = makeSolidHillGrid();
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    active.pos = { x: 64.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    active.aimYaw = Math.PI / 2; // +X into the mountain wall at x=66..82
    active.aimPitch = (60 * Math.PI) / 180; // steeper than 32° -> should clamp to +32°

    enemy.pos = { x: 67.0, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    const enemyHpBefore = enemy.hp;

    engine.selectWeapon('blowtorch');
    // Edge-trigger ignition
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('blowtorch');

    // Run 1.2s of tunneling
    for (let i = 0; i < 72; i++) {
      engine.step(IDLE, FIXED_DT);
    }

    expect(active.pos.x).toBeGreaterThan(68);
    expect(active.pos.y).toBeGreaterThan(17 + UNIT_COLLISION_RADIUS + 1.5);
    expect(grid.isSolid(68, Math.floor(active.pos.y), 64)).toBe(false);
    expect(enemy.hp).toBeLessThan(enemyHpBefore);

    // Stop early via second edge-triggered Space press -> RETREAT
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('RETREAT');
  });

  it('Pneumatic Drill bores straight down with zero fall damage and stops safely before water', () => {
    const grid = makeSolidHillGrid();
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 50.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    const hpBefore = active.hp;

    engine.selectWeapon('drill');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('drill');

    for (let i = 0; i < 180 && engine.activeTool !== null; i++) {
      engine.step(IDLE, FIXED_DT);
    }

    expect(active.pos.y).toBeLessThan(14);
    expect(active.pos.y).toBeGreaterThanOrEqual(engine.waterLevel + 1.3);
    expect(active.hp).toBe(hpBefore); // zero phantom fall damage
    expect(engine.phase).toBe('RETREAT');
  });

  it('Jetpack thrusts upward, allows soft landings, and detaches back to ACTING so another weapon can fire', () => {
    const grid = makeSolidHillGrid();
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 50.5 };
    active.grounded = true;
    const startY = active.pos.y;

    engine.selectWeapon('jetpack');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('jetpack');

    // Thrust upward + steer forward for 0.8s
    for (let i = 0; i < 48; i++) {
      engine.step({ ...IDLE, fireHeld: true, moveX: 1 }, FIXED_DT);
    }
    expect(active.pos.y).toBeGreaterThan(startY + 4);
    expect(active.pos.x).toBeGreaterThan(52);

    // Detach via detachJetpack() while Space still held -> remains ACTING and suppresses accidental fire
    expect(engine.detachJetpack()).toBe(true);
    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('ACTING');
    expect(engine.jetpackUsedThisTurn).toBe(true);

    // Can now switch to bazooka and still act on the same turn
    engine.selectWeapon('bazooka');
    expect(engine.selectedWeapon).toBe('bazooka');
  });

  it('Teleport validates top-face cave floors without snapping to the roof and respects Fog of War', () => {
    const grid = makeSolidHillGrid();
    // Carve an interior cave room inside the hill at y=12..16 under roof y=17..28
    for (let x = 70; x <= 78; x++) {
      for (let z = 60; z <= 68; z++) {
        for (let y = 12; y <= 16; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }

    const engine = new MatchEngine(makeConfig(true), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    engine.selectWeapon('teleport');

    // Valid cave floor hit (normal.y === 1, floor solid at y=11, y=12..14 AIR, inside fog radius)
    const caveCheck = engine.validateTeleportTarget(
      { x: 74.5, y: 12.0, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      active.teamIndex,
    );
    expect(caveCheck.valid).toBe(true);
    expect(caveCheck.landingPos.y).toBeCloseTo(12 + UNIT_COLLISION_RADIUS, 2);

    // Side wall hit (normal.y === 0) must be invalid
    const wallCheck = engine.validateTeleportTarget(
      { x: 70.0, y: 14.0, z: 64.5 },
      { x: 1, y: 0, z: 0 },
      active.teamIndex,
    );
    expect(wallCheck.valid).toBe(false);

    // Unexplored distant ground must be invalid under Fog of War
    const fogCheck = engine.validateTeleportTarget(
      { x: 25.5, y: 17.0, z: 25.5 },
      { x: 0, y: 1, z: 0 },
      active.teamIndex,
    );
    expect(fogCheck.valid).toBe(false);

    // Executing valid cave teleport moves ball inside cave and enters TURN_END
    expect(engine.executeTeleport({ x: 74.5, y: 12.0, z: 64.5 }, { x: 0, y: 1, z: 0 })).toBe(true);
    expect(active.pos.y).toBeCloseTo(12 + UNIT_COLLISION_RADIUS, 2);
    expect(engine.phase).toBe('TURN_END');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/sim/tunneling-tools.test.ts`
Expected: FAIL (`activeTool`, `detachJetpack`, `validateTeleportTarget`, `executeTeleport` do not exist).

- [ ] **Step 3: Implement `activeTool` (`blowtorch`, `drill`, `jetpack`) and `teleport` in `src/sim/game/MatchEngine.ts`**

Add constants and state fields on `MatchEngine`:
```ts
const BLOWTORCH_DURATION = 2.6;
const BLOWTORCH_SPEED = 6.5;
const BLOWTORCH_RADIUS = 2.0;
const BLOWTORCH_CARVE_STEP = 0.75;
const BLOWTORCH_MAX_PITCH = (32 * Math.PI) / 180;
const BLOWTORCH_BURN_RANGE = 3.0;
const BLOWTORCH_BURN_COOLDOWN = 0.55;

const DRILL_DURATION = 2.6;
const DRILL_SPEED = 5.5;
const DRILL_RADIUS = 2.2;
const DRILL_CARVE_STEP = 0.75;

const JETPACK_MAX_FUEL = 4.5;
const JETPACK_THRUST_ACCEL = 48; // offsets GRAVITY=32 for crisp +16 upward climb
const JETPACK_MAX_UP_SPEED = 11.5;
const JETPACK_STEER_SPEED = 11.5;
```

State fields:
```ts
activeTool: ActiveToolState | null = null;
jetpackUsedThisTurn = false;
```

Reset `this.activeTool = null; this.jetpackUsedThisTurn = false;` in `beginTurnIntro()`, and `this.activeTool = null;` in `enterRetreat()`, `enterResolving()`, `enterTurnEnd()`, `skipTurn()`. Lock weapon switching in `isWeaponSwitchLocked()` whenever `this.activeTool !== null`.

Implement `detachJetpack()`:
```ts
detachJetpack(): boolean {
  if (this.phase !== 'ACTING' || this.activeTool?.kind !== 'jetpack') {
    return false;
  }
  this.activeTool = null;
  if (this.prevFireHeld) {
    this.chargeSuppressed = true;
  }
  const team = this.teams[this.activeTeamIndex];
  if (team && this.selectedWeapon === 'jetpack') {
    this.selectedWeapon = 'bazooka';
  }
  return true;
}
```

Implement `validateTeleportTarget` and `executeTeleport`:
```ts
validateTeleportTarget(
  hitPoint: Vec3,
  hitNormal: Vec3,
  viewerTeam: number | null,
): { valid: boolean; landingPos: Vec3 } {
  const gx = Math.floor(hitPoint.x);
  const gy = Math.round(hitPoint.y);
  const gz = Math.floor(hitPoint.z);
  const landingPos: Vec3 = {
    x: gx + 0.5,
    y: gy + UNIT_COLLISION_RADIUS,
    z: gz + 0.5,
  };

  if (hitNormal.y <= 0.5) return { valid: false, landingPos };
  if (gx < 2 || gx >= this.grid.sizeX - 2 || gz < 2 || gz >= this.grid.sizeZ - 2) {
    return { valid: false, landingPos };
  }
  if (gy < this.waterLevel + 0.5 || gy + 3 >= this.grid.sizeY) {
    return { valid: false, landingPos };
  }
  if (!this.grid.isSolid(gx, gy - 1, gz)) {
    return { valid: false, landingPos };
  }
  for (let dy = 0; dy < 3; dy++) {
    if (this.grid.isSolid(gx, gy + dy, gz)) {
      return { valid: false, landingPos };
    }
  }
  if (this.fog.enabled && !this.fog.isPointExplored(viewerTeam, landingPos)) {
    return { valid: false, landingPos };
  }

  return { valid: true, landingPos };
}

executeTeleport(hitPoint: Vec3, hitNormal: Vec3): boolean {
  if (this.phase !== 'ACTING' || this.selectedWeapon !== 'teleport' || this.activeTool !== null) {
    return false;
  }
  const active = this.getActiveUnit();
  const team = this.teams[this.activeTeamIndex];
  if (!active || !active.alive || !team || team.ammo.teleport <= 0) {
    return false;
  }
  const check = this.validateTeleportTarget(hitPoint, hitNormal, active.teamIndex);
  if (!check.valid) return false;

  if (Number.isFinite(team.ammo.teleport)) {
    team.ammo.teleport--;
  }

  const from = { ...active.pos };
  active.pos = { ...check.landingPos };
  active.vel = { x: 0, y: 0, z: 0 };
  active.grounded = true;
  active.settled = true;
  active.fallStartY = active.pos.y;

  this.stats.shotsFired++;
  this.events.push({
    type: 'TELEPORT',
    unitId: active.id,
    from,
    to: { ...active.pos },
  });
  this.emitQuip(active, 'fire');
  this.enterTurnEnd();
  return true;
}
```

In `handleActingWeaponInput`:
- When `firePressed` and `weaponId === 'blowtorch'`: consume 1 ammo, set `this.activeTool = { kind: 'blowtorch', timeLeft: BLOWTORCH_DURATION, maxTime: BLOWTORCH_DURATION, distSinceCarve: BLOWTORCH_CARVE_STEP, burnCooldowns: {} }`, emit `WEAPON_FIRED`, return.
- When `firePressed` and `weaponId === 'drill'`: consume 1 ammo, set `this.activeTool = { kind: 'drill', timeLeft: DRILL_DURATION, maxTime: DRILL_DURATION, distSinceCarve: DRILL_CARVE_STEP }`, emit `WEAPON_FIRED`, return.
- When `firePressed` and `weaponId === 'jetpack'` and `!this.jetpackUsedThisTurn`: consume 1 ammo, set `this.jetpackUsedThisTurn = true`, set `this.activeTool = { kind: 'jetpack', fuel: JETPACK_MAX_FUEL, maxFuel: JETPACK_MAX_FUEL, thrusting: true }`, emit `WEAPON_FIRED`, return.

In `stepActing(input, dt)`:
- If `this.activeTool !== null`, route through `this.stepActiveTool(active, input, dt)` instead of standard ground movement:
  - **Blowtorch:**
    - If `input.fireHeld && !this.prevFireHeld`, stop early (`this.activeTool = null; this.enterRetreat(WEAPONS.blowtorch.retreatSeconds); return;`).
    - Allow steering yaw (`input.aimDeltaYaw` + subtle `input.moveX` turn) and clamp `active.aimPitch` to `[-BLOWTORCH_MAX_PITCH, +BLOWTORCH_MAX_PITCH]`.
    - Advance `active.pos` along `dir = getAimDirection(active.aimYaw, active.aimPitch)` at `BLOWTORCH_SPEED * dt` (overriding gravity so uphill tunnels climb smoothly), clamping `y` above `1 + UNIT_COLLISION_RADIUS` and inside board margins. Set `active.vel = { x: 0, y: 0, z: 0 }`, `active.fallStartY = active.pos.y`, `active.grounded = true`.
    - Accumulate `distSinceCarve += BLOWTORCH_SPEED * dt`. Whenever `distSinceCarve >= BLOWTORCH_CARVE_STEP`: subtract step, carve `const { carvedCount } = this.grid.carveCrater(nozzleCenter, BLOWTORCH_RADIUS)` where `nozzleCenter = active.pos + dir * 1.15`.
      - Open-air breakout check: if `carvedCount === 0` and neither `grid.isSolid(active.pos.x, active.pos.y - UNIT_COLLISION_RADIUS - 0.6, active.pos.z)` nor `grid.isSolid(active.pos.x, active.pos.y - UNIT_COLLISION_RADIUS - 1.5, active.pos.z)` is solid, clear `this.activeTool = null`, set `active.grounded = false`, `active.fallStartY = active.pos.y`, `this.enterResolving()`, return.
    - Offensive roast: decrement all `burnCooldowns` by `dt`; for each alive other unit within `BLOWTORCH_BURN_RANGE` with `dot > 0.35`, if `(burnCooldowns[u.id] ?? 0) <= 0`, apply `15` direct damage + light push (`10` along `dir + 0.35 up`), set `burnCooldowns[u.id] = BLOWTORCH_BURN_COOLDOWN`.
    - Emit `TOOL_TICK` (`tool: 'blowtorch'`).
    - Step other non-active units, crates, mines; check drowning/damage/mine trigger/timeout (`timeLeft <= 0` -> `enterRetreat(WEAPONS.blowtorch.retreatSeconds)`).
  - **Drill:**
    - If `input.fireHeld && !this.prevFireHeld`, stop early -> `enterRetreat(WEAPONS.drill.retreatSeconds)`.
    - Descend `active.pos.y -= DRILL_SPEED * dt`; keep `active.vel = { x: 0, y: 0, z: 0 }`, `active.fallStartY = active.pos.y`, `active.grounded = true`.
    - Every `DRILL_CARVE_STEP`, carve `this.grid.carveCrater({ x: active.pos.x, y: active.pos.y - 0.6, z: active.pos.z }, DRILL_RADIUS)`.
    - Safety auto-stops:
      - If `active.pos.y <= 1 + UNIT_COLLISION_RADIUS` (bedrock) or `active.pos.y <= this.waterLevel + 1.5` (water buffer): clamp `y`, clear `this.activeTool`, `enterRetreat(WEAPONS.drill.retreatSeconds)`, return.
      - If `carvedCount === 0` and air extends `> 1.5` voxels below feet (punched through arch bottom): clear `this.activeTool`, set `active.grounded = false`, `active.fallStartY = active.pos.y`, `enterResolving()`, return.
    - Emit `TOOL_TICK` (`tool: 'drill'`). On `timeLeft <= 0`: clear `this.activeTool`, `enterRetreat(WEAPONS.drill.retreatSeconds)`.
  - **Jetpack:**
    - Apply look & heading (`applyUnitLookAndHeading`).
    - Thrust active when `(input.fireHeld || input.jump) && tool.fuel > 0`.
    - When thrusting: `tool.fuel = Math.max(0, tool.fuel - dt)`, `active.vel.y = Math.min(JETPACK_MAX_UP_SPEED, active.vel.y + JETPACK_THRUST_ACCEL * dt)`, `active.grounded = false`, `active.settled = false`.
    - Steer horizontally using `input.moveX / input.moveZ` up to `JETPACK_STEER_SPEED`.
    - Soft-landing protection: whenever `active.vel.y >= -4`, reset `active.fallStartY = active.pos.y`.
    - Step all units normally with `stepAllUnits({ x: 0, z: 0 }, false, dt)` (letting gravity & collision resolve cleanly while jetpack modifies `active.vel` before `stepAllUnits`).
    - Emit `TOOL_TICK` (`tool: 'jetpack', active: tool.thrusting`).
    - Check crates, mines, damage/drown (terminates jetpack -> `enterResolving()` / `enterRetreat()`).
    - If `tool.fuel <= 0`: call `this.detachJetpack()` so the player smoothly returns to normal `ACTING` and can still shoot that turn!

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- tests/sim/tunneling-tools.test.ts tests/sim/match-engine.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/sim/game/MatchEngine.ts tests/sim/tunneling-tools.test.ts
git commit -m "feat(sim): add Blowtorch, Pneumatic Drill, Jetpack, and cave-safe Teleport to MatchEngine"
```

---

### Task 4: 6 New Offensive Weapons (`Mortar`, `Homing Missile`, `Sniper Rifle`, `Banana Bomb`, `Holy Hand Grenade`, `Poland Space Rocket`)

**Files:**
- Modify: `src/sim/game/MatchEngine.ts`
- Test: `tests/sim/expanded-weapons.test.ts`

**Interfaces:**
- Produces on `MatchEngine`:
  - `homingTarget: Vec3 | null`
  - `setHomingTarget(target: Vec3): void`
  - `clearHomingTarget(): void`
  - Expanded `CRATE_WEAPON_POOL` containing all 14 limited weapons/tools (`cluster`, `mortar`, `homing`, `airstrike`, `sniper`, `banana`, `holy_grenade`, `poland_rocket`, `dynamite`, `mine`, `blowtorch`, `drill`, `jetpack`, `teleport`).

- [ ] **Step 1: Write failing tests in `tests/sim/expanded-weapons.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function makeFlatGrid(): VoxelGrid {
  const grid = new VoxelGrid(192, 72, 192);
  for (let z = 12; z < 180; z++) {
    for (let x = 12; x < 180; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y <= 16; y++) {
        grid.set(x, y, z, y === 16 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeConfig(): MatchConfig {
  return {
    seed: 'arsenal-test',
    preset: 'archipelago',
    biome: 'temperate',
    mapSize: 'medium',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    teams: [
      { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      { name: 'Blue', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany'] },
    ],
  };
}

function setupBattle(): { engine: MatchEngine; grid: VoxelGrid } {
  const grid = makeFlatGrid();
  const engine = new MatchEngine(makeConfig(), grid);
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.id !== active.id)!;
  active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 96.5 };
  active.vel = { x: 0, y: 0, z: 0 };
  active.grounded = true;
  enemy.pos = { x: 120.5, y: 17 + UNIT_COLLISION_RADIUS, z: 96.5 };
  enemy.vel = { x: 0, y: 0, z: 0 };
  enemy.grounded = true;
  engine.drainEvents();
  return { engine, grid };
}

describe('Expanded Offensive Arsenal', () => {
  it('Sniper Rifle hits an enemy 80 voxels away with 45 dmg and emits SNIPER_TRACE', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = 0;

    engine.selectWeapon('sniper');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);

    const events = engine.drainEvents();
    expect(events.some((e) => e.type === 'SNIPER_TRACE')).toBe(true);
    expect(enemy.hp).toBe(55);
  });

  it('Mortar splits into 4 shrapnel shells on impact', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (40 * Math.PI) / 180;

    engine.selectWeapon('mortar');
    for (let i = 0; i < 20; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let sawFourShrapnel = false;
    for (let i = 0; i < 400 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE, FIXED_DT);
      const bomblets = engine.projectiles.filter((p) => p.weaponId === 'mortar' && p.isBomblet);
      if (bomblets.length === 4) sawFourShrapnel = true;
    }
    expect(sawFourShrapnel).toBe(true);
  });

  it('Homing Missile climbs then steers toward locked target and detonates near it', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (55 * Math.PI) / 180;

    engine.selectWeapon('homing');
    engine.setHomingTarget({ ...enemy.pos });
    for (let i = 0; i < 30; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let explosionNearEnemy = false;
    for (let i = 0; i < 420 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE, FIXED_DT);
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'EXPLOSION') {
          const d = Math.hypot(ev.pos.x - enemy.pos.x, ev.pos.z - enemy.pos.z);
          if (d < 6) explosionNearEnemy = true;
        }
      }
    }
    expect(explosionNearEnemy).toBe(true);
    expect(enemy.hp).toBeLessThan(100);
  });

  it('Banana Bomb spawns 6 bouncing mini-bananas with staggered fuses', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (35 * Math.PI) / 180;

    engine.selectWeapon('banana');
    engine.fuseSeconds = 1;
    for (let i = 0; i < 15; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let miniCount = 0;
    for (let i = 0; i < 360 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE, FIXED_DT);
      const minis = engine.projectiles.filter((p) => p.weaponId === 'banana' && p.isBomblet);
      if (minis.length > miniCount) miniCount = minis.length;
    }
    expect(miniCount).toBe(6);
  });

  it('Holy Hand Grenade emits HOLY_CHOIR before exploding with R=8.5, 95 maxDamage', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (20 * Math.PI) / 180;

    engine.selectWeapon('holy_grenade');
    for (let i = 0; i < 12; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let choirTick = -1;
    let blastTick = -1;
    let blastRadius = 0;
    for (let t = 0; t < 480 && engine.phase === 'RESOLVING'; t++) {
      engine.step(IDLE, FIXED_DT);
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'HOLY_CHOIR' && choirTick === -1) choirTick = t;
        if (ev.type === 'EXPLOSION' && blastTick === -1) {
          blastTick = t;
          blastRadius = ev.radius;
        }
      }
    }
    expect(choirTick).toBeGreaterThanOrEqual(0);
    expect(blastTick).toBeGreaterThan(choirTick + 60); // >= ~1.0s singing before blast
    expect(blastRadius).toBe(8.5);
  });

  it('Poland Space Rocket corkscrews skyward, sputters at apex, and nose-dives onto aimed zone', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = 0;

    engine.selectWeapon('poland_rocket');
    for (let i = 0; i < 45; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let sawApex = false;
    let blastX = 0;
    let blastRadius = 0;
    for (let t = 0; t < 480 && engine.phase === 'RESOLVING'; t++) {
      engine.step(IDLE, FIXED_DT);
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'POLAND_ROCKET_APEX') sawApex = true;
        if (ev.type === 'EXPLOSION') {
          blastX = ev.pos.x;
          blastRadius = ev.radius;
        }
      }
    }
    expect(sawApex).toBe(true);
    expect(blastRadius).toBe(7.0);
    expect(blastX).toBeGreaterThan(75);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/sim/expanded-weapons.test.ts`
Expected: FAIL because the 6 weapons are not yet implemented in `MatchEngine`.

- [ ] **Step 3: Implement all 6 offensive weapons & expanded crate pool in `src/sim/game/MatchEngine.ts`**

1. Expand `CRATE_WEAPON_POOL`:
```ts
const CRATE_WEAPON_POOL: readonly WeaponId[] = [
  'cluster',
  'mortar',
  'homing',
  'airstrike',
  'sniper',
  'banana',
  'holy_grenade',
  'poland_rocket',
  'dynamite',
  'mine',
  'blowtorch',
  'drill',
  'jetpack',
  'teleport',
];
```

2. Add constants & Homing lock state:
```ts
const SNIPER_RANGE = 105;
const MORTAR_SHRAPNEL_COUNT = 4;
const MORTAR_SHRAPNEL_RADIUS = 2.4;
const MORTAR_SHRAPNEL_DAMAGE = 18;
const MORTAR_SHRAPNEL_KNOCKBACK = 15;
const BANANA_MINI_COUNT = 6;
const BANANA_MINI_RADIUS = 3.8;
const BANANA_MINI_DAMAGE = 40;
const BANANA_MINI_KNOCKBACK = 26;
const HOLY_CHOIR_DURATION = 1.4;
const HOMING_CLIMB_SECONDS = 0.35;
const HOMING_MAX_STEER_SECONDS = 3.5;
const HOMING_TURN_RATE = 4.5;
const HOMING_PROXIMITY_DETONATE = 1.4;
const POLAND_CLIMB_SECONDS = 1.1;
const POLAND_DIVE_SPEED = 52;
```
State: `homingTarget: Vec3 | null = null;` with `setHomingTarget(target: Vec3)` and `clearHomingTarget()`, cleared on `beginTurnIntro()`.

3. In `handleActingWeaponInput`:
- Add `case 'sniper': this.fireSniper(active, team); break;`
- `fireSniper(active, team)`: consumes 1 ammo, casts `raycastVoxels` & `raycastUnits` out to `SNIPER_RANGE = 105` from `{ x: active.pos.x, y: active.pos.y + 0.35, z: active.pos.z }`, emits `WEAPON_FIRED` + `SNIPER_TRACE`, deals `45` direct damage + `20` knockback + `R=1.2` micro-crater on unit hit (or `triggerExplosion` on terrain hit), then `enterResolving()`.

4. In `releaseChargedWeapon(active)`:
- **Poland Space Rocket (`weaponId === 'poland_rocket'`):**
  - Target distance `dist = def.minSpeed + (def.maxSpeed - def.minSpeed) * clamp(this.chargeRatio, 0, 1)` (`25..95`).
  - Aimed target XZ along `active.aimYaw` with deterministic `±3` voxel wobble via `this.rng()`.
  - Spawns projectile above unit (`pos.y + 1.2`) with `vel: { x: 0, y: 26, z: 0 }`, `polandPhase: 'climb'`, `polandTarget`, `polandSpinPhase: 0`, `gravityScale: 0`.
  - Emits `SPEECH` (`"POLAN CAN INTO SPACE?!"`).
- **Holy Hand Grenade (`weaponId === 'holy_grenade'`):**
  - Always uses `fuse: def.defaultFuse` (`4.5s`), `isHolyGrenade: true`, `holySinging: false`.
- **Homing Missile (`weaponId === 'homing'`):**
  - Copies `homingTarget: this.homingTarget ? { ...this.homingTarget } : undefined`, `homingElapsed: 0`, clears `this.homingTarget = null`.
- **Mortar (`weaponId === 'mortar'`):** sets `isMortarParent: true`.
- **Banana Bomb (`weaponId === 'banana'`):** sets `isBananaParent: true`.

5. In `stepProjectiles(dt)`:
- **Homing Missile guidance:** if `proj.weaponId === 'homing' && proj.homingTarget && proj.age >= HOMING_CLIMB_SECONDS`:
  - `proj.homingElapsed = (proj.homingElapsed ?? 0) + dt;`
  - If `proj.homingElapsed <= HOMING_MAX_STEER_SECONDS`:
    - Check proximity `distance3(proj.pos, proj.homingTarget) <= HOMING_PROXIMITY_DETONATE` -> detonate immediately!
    - Steer `proj.vel` direction toward `normalize3(proj.homingTarget - proj.pos)` by at most `HOMING_TURN_RATE * dt` radians while maintaining cruise speed `Math.max(24, hypot(proj.vel))` and setting `proj.gravityScale = 0.08` while actively homing; once `homingElapsed > HOMING_MAX_STEER_SECONDS`, restore `proj.gravityScale = 1` so it drops ballistically and never orbits forever!
- **Poland Space Rocket:**
  - During `polandPhase === 'climb'`: `proj.gravityScale = 0`, advance `polandSpinPhase += dt * 16`, set corkscrew horizontal velocity `cos/sin(polandSpinPhase) * 3.5` and upward `y = 26`. At `proj.age >= POLAND_CLIMB_SECONDS`: switch to `polandPhase = 'dive'`, emit `POLAND_ROCKET_APEX` + `SPEECH` (`"oh kurwa..."`), aim `proj.vel` directly at `proj.polandTarget` (with surface Y lookup) at `POLAND_DIVE_SPEED`, `gravityScale = 0.25`.
- **Holy Hand Grenade singing phase:**
  - After stepping physics, if `proj.isHolyGrenade && !proj.holySinging`:
    - Check if settled (`hypot(proj.vel) < 1.2 && this.grid.isSolid(proj.pos.x, proj.pos.y - 0.5, proj.pos.z)`) OR `proj.fuse <= HOLY_CHOIR_DURATION`.
    - When triggered: `proj.holySinging = true`, `proj.fuse = HOLY_CHOIR_DURATION`, `this.events.push({ type: 'HOLY_CHOIR', pos: { ...proj.pos } })`, `this.resolveIdleTimer = 0`.
  - Once `proj.fuse <= 0`, `detonateProjectile` explodes with `R = 8.5, 95 dmg`.

6. In `detonateProjectile(proj, newlySpawned)`:
- **Mortar (`proj.isMortarParent`):** spawn `4` upward shrapnel shells (`weaponId: 'mortar', isBomblet: true, bounces: false, blastRadius: 2.4, maxDamage: 18, knockbackStrength: 15`) evenly spaced in azimuth with `55°–72°` pitch and `10–14` speed.
- **Banana Bomb (`proj.isBananaParent`):** spawn `6` high-bounce mini-bananas (`weaponId: 'banana', isBomblet: true, bounces: true, bounceRestitution: 0.78, blastRadius: 3.8, maxDamage: 40, knockbackStrength: 26`, staggered `fuse = 0.6 + i * 0.14`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- tests/sim/expanded-weapons.test.ts tests/sim/match-engine.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/sim/game/MatchEngine.ts tests/sim/expanded-weapons.test.ts
git commit -m "feat(sim): implement Mortar, Homing Missile, Sniper, Banana Bomb, Holy Grenade, and Poland Space Rocket"
```

---

### Task 5: Fog-Aware `CpuPlanner` Support for Expanded Arsenal

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts`
- Test: `tests/sim/cpu-planner.test.ts`

**Interfaces:**
- Produces on `CpuCommand`:
  - `triggerHomingTarget?: Vec3` (so `src/main.ts` calls `engine.setHomingTarget(cmd.triggerHomingTarget)` cleanly, or `CpuPlanner` calls `engine.setHomingTarget` during `AIMING` just like `engine.selectWeapon`!) — calling `engine.setHomingTarget(plan.homingTarget)` right inside `tickAiming` alongside `engine.selectWeapon` keeps `CpuCommand` simple and guarantees headless tests work identically to `main.ts`!

- [ ] **Step 1: Add failing tests to `tests/sim/cpu-planner.test.ts`**

Append to `tests/sim/cpu-planner.test.ts`:

```ts
describe('CpuPlanner expanded arsenal (Sniper, Mortar, Homing, Fog compliance)', () => {
  it('selects Sniper Rifle for a visible enemy 65 voxels away with clear LOS', () => {
    const grid = new VoxelGrid(192, 72, 192);
    for (let z = 20; z < 170; z++) {
      for (let x = 20; x < 170; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const cfg = makeCpuConfig('hard', { seed: 'cpu-sniper-1', mapSize: 'medium', fogOfWar: false });
    const engine = new MatchEngine(cfg, grid);
    const planner = new CpuPlanner();
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    active.pos = { x: 40.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    enemy.pos = { x: 105.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    active.grounded = enemy.grounded = true;
    active.vel = { x: 0, y: 0, z: 0 };
    enemy.vel = { x: 0, y: 0, z: 0 };

    let usedSniper = false;
    for (let i = 0; i < 240 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      if (engine.selectedWeapon === 'sniper') usedSniper = true;
      engine.step(cmd, FIXED_DT);
    }
    expect(usedSniper).toBe(true);
    expect(enemy.hp).toBeLessThan(100);
  });

  it('uses Homing Missile when visible enemy is behind a tall cover wall with clear sky', () => {
    const grid = new VoxelGrid(128, 64, 128);
    for (let z = 20; z < 108; z++) {
      for (let x = 20; x < 108; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        const topY = x >= 60 && x <= 68 ? 38 : 14;
        for (let y = 1; y <= topY; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const cfg = makeCpuConfig('hard', { seed: 'cpu-homing-1', fogOfWar: false });
    const engine = new MatchEngine(cfg, grid);
    engine.teams[engine.activeTeamIndex].ammo.airstrike = 0; // force Homing over Airstrike
    const planner = new CpuPlanner();
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    active.pos = { x: 48.5, y: 15 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemy.pos = { x: 80.5, y: 15 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.grounded = enemy.grounded = true;

    let selectedHoming = false;
    for (let i = 0; i < 260 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      if (engine.selectedWeapon === 'homing' && engine.homingTarget !== null) {
        selectedHoming = true;
      }
      engine.step(cmd, FIXED_DT);
    }
    expect(selectedHoming).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/sim/cpu-planner.test.ts`
Expected: FAIL (CPU never selects `sniper`, `mortar`, or `homing`).

- [ ] **Step 3: Extend `src/sim/ai/CpuPlanner.ts`**

Inside `buildCandidateQueue`:
1. **Sniper Rifle (`team.ammo.sniper > 0`):** for visible enemies at `dist` in `[36, 102]`, add `evaluateSniperCandidate(engine, active, enemy)` (same LOS raycast as `evaluateShotgunCandidate` with `SNIPER_RANGE = 105`, scores `45 + killBonus + cliffBonus`).
2. **Mortar (`team.ammo.mortar > 0`):** when `horizDist > 42` (or `ti === 0`), enqueue 6 high-arc Mortar ballistic samples (`pitches [45, 60, 72]`, `powers [0.65, 0.90]`, wind factor `0.4`).
3. **Homing Missile (`team.ammo.homing > 0`):** when target is covered (`!hasClearLos`) and `!hasRoofOverhead(engine.grid, active.pos)` and `!hasRoofOverhead(engine.grid, enemy.pos)`, enqueue a `homing` candidate aimed skyward (`pitch = 62°`, `power = 0.7`, `homingTarget: { ...enemy.pos }`, `preScored` via `scoreExplosionImpact` minus minor ammo conservation `-6`).
4. **Holy Hand Grenade (`team.ammo.holy_grenade > 0`) & Banana Bomb (`team.ammo.banana > 0`):** when `enemy` has `>= 1` other visible enemy within `8` voxels (`nearbyEnemy`), enqueue 4 ballistic samples (`pitches [35, 55]`, `powers [0.55, 0.85]`, fuse `4.5` for Holy / `3` for Banana).
5. In `simulateBallisticCandidate`: handle `mortar` (adds bonus `+22` for shrapnel spread when impacting near enemy) and `holy_grenade` / `banana` (simulate bouncing up to `fuse` seconds and score explosion impact).
6. In `tickAiming`: when `plan.weaponId === 'homing' && plan.homingTarget`, call `engine.setHomingTarget(plan.homingTarget)`.
7. Keep `MAX_CANDIDATES = MAX_THINK_TICKS * ROLLOUTS_PER_TICK` (`160`) so think time stays strictly bounded.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- tests/sim/cpu-planner.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/sim/ai/CpuPlanner.ts tests/sim/cpu-planner.test.ts
git commit -m "feat(ai): teach CpuPlanner Sniper, Mortar, Homing, Holy Grenade, and Banana Bomb under Fog of War"
```

---

### Task 6: Dynamic Rendering, Tabletop Roof-Cutaway Shader, New Weapon VFX & Synth Audio

**Files:**
- Modify: `src/render/FogShader.ts:1-174`
- Modify: `src/render/VoxelMesher.ts:230-275`
- Modify: `src/render/DioramaScene.ts:1-378`
- Modify: `src/render/HybridCamera.ts:1-526`
- Modify: `src/render/EffectsRenderer.ts`
- Modify: `src/audio/SoundEngine.ts`
- Test: `tests/render/voxel-mesher.test.ts`, `tests/render/effects-renderer.test.ts`, `tests/render/hybrid-camera.test.ts`, `tests/audio/sound-engine.test.ts`

**Interfaces:**
- Produces on `FogTextureController`:
  - `resize(sizeX: number, sizeZ: number): void`
  - `setCutaway(enabled: boolean, focusPos?: Vec3): void`
  - `isCutawayEnabled(): boolean`
  - `applyToMaterial(material: THREE.Material, cacheKeySuffix: string, enableCutaway?: boolean): void`
- Produces on `DioramaScene`:
  - `resizeBoard(sizeX: number, sizeY: number, sizeZ: number): void`
  - `getBoardSize(): { sizeX: number; sizeY: number; sizeZ: number }`
- Produces on `HybridCamera`:
  - `setBoardSize(sizeX: number, sizeY: number, sizeZ: number, maxOrbitDistance?: number, setupOrbitDistance?: number): void`
- Produces on `EffectsRenderer`:
  - `setHomingBeacon(visible: boolean, pos: Vec3 | null): void`
  - `setTeleportPreview(visible: boolean, pos: Vec3 | null, valid: boolean): void`
- Produces on `SoundEngine`:
  - Handles `HOLY_CHOIR`, `SNIPER_TRACE`, `TELEPORT`, `TOOL_TICK`, `POLAND_ROCKET_APEX` inside `handleEvents(events)`.

- [ ] **Step 1: Write failing tests across render & audio test files**

1. Append to `tests/render/voxel-mesher.test.ts`:
```ts
it('clears and disposes chunk meshes when switching VoxelGrid dimensions', () => {
  const mesher = new VoxelMesher('temperate');
  const small = new VoxelGrid(128, 64, 128);
  small.set(10, 5, 10, VoxelMaterial.GRASS);
  mesher.syncDirtyChunks(small);
  expect(mesher.group.children.length).toBe(1);

  const medium = new VoxelGrid(192, 72, 192);
  medium.set(180, 5, 180, VoxelMaterial.ROCK);
  mesher.syncDirtyChunks(medium);
  expect(mesher.group.children.length).toBe(1);
  expect(mesher.group.children[0].name).toBe('voxel-chunk-11-11');
  mesher.dispose();
});

it('resizes FogTextureController and toggles Tabletop roof cutaway cleanly', () => {
  const fogTex = new FogTextureController();
  fogTex.resize(192, 192);
  expect(fogTex.texture.image.width).toBe(192);
  expect(fogTex.texture.image.height).toBe(192);
  expect(fogTex.isCutawayEnabled()).toBe(false);
  fogTex.setCutaway(true, { x: 50, y: 12, z: 50 });
  expect(fogTex.isCutawayEnabled()).toBe(true);
  fogTex.setCutaway(false);
  expect(fogTex.isCutawayEnabled()).toBe(false);
  fogTex.dispose();
});
```

2. Append to `tests/render/hybrid-camera.test.ts`:
```ts
it('scales zoom limits and setup preview orbit to Large 256×80×256 board', () => {
  const cam = new HybridCamera();
  const threeCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 600);
  const largeGrid = new VoxelGrid(256, 80, 256);
  cam.setBoardSize(256, 80, 256, 260, 175);
  cam.setSetupPreview(true);
  cam.update(threeCam, null, largeGrid, 0.016);
  expect(threeCam.position.distanceTo(new THREE.Vector3(128, 18, 128))).toBeCloseTo(175, 0);
});
```

3. Append to `tests/render/effects-renderer.test.ts`:
```ts
it('renders new weapon VFX events, Homing beacon, and Teleport preview without leaking', () => {
  const fx = new EffectsRenderer();
  fx.setHomingBeacon(true, { x: 64, y: 18, z: 64 });
  fx.setTeleportPreview(true, { x: 70, y: 16, z: 70 }, true);
  fx.handleEvents([
    { type: 'HOLY_CHOIR', pos: { x: 60, y: 15, z: 60 } },
    { type: 'SNIPER_TRACE', from: { x: 20, y: 16, z: 20 }, to: { x: 95, y: 16, z: 20 } },
    { type: 'TELEPORT', unitId: 'u1', from: { x: 20, y: 16, z: 20 }, to: { x: 70, y: 16, z: 70 } },
    { type: 'TOOL_TICK', tool: 'blowtorch', unitId: 'u1', pos: { x: 30, y: 16, z: 30 }, dir: { x: 1, y: 0, z: 0 }, active: true },
    { type: 'POLAND_ROCKET_APEX', pos: { x: 50, y: 48, z: 50 }, ownerId: 'u1' },
  ]);
  fx.update(0.05);
  expect(() => fx.dispose()).not.toThrow();
});
```

4. Append to `tests/audio/sound-engine.test.ts`:
```ts
it('synthesizes Holy Choir, Sniper, Teleport, Tool Tick, and Rocket Sputter without error', () => {
  const sound = new SoundEngine();
  sound.unlock();
  expect(() =>
    sound.handleEvents([
      { type: 'HOLY_CHOIR', pos: { x: 60, y: 15, z: 60 } },
      { type: 'SNIPER_TRACE', from: { x: 20, y: 16, z: 20 }, to: { x: 95, y: 16, z: 20 } },
      { type: 'TELEPORT', unitId: 'u1', from: { x: 20, y: 16, z: 20 }, to: { x: 70, y: 16, z: 70 } },
      { type: 'TOOL_TICK', tool: 'drill', unitId: 'u1', pos: { x: 30, y: 16, z: 30 }, dir: { x: 0, y: -1, z: 0 }, active: true },
      { type: 'POLAND_ROCKET_APEX', pos: { x: 50, y: 48, z: 50 }, ownerId: 'u1' },
    ]),
  ).not.toThrow();
  sound.dispose();
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- tests/render/voxel-mesher.test.ts tests/render/hybrid-camera.test.ts tests/render/effects-renderer.test.ts tests/audio/sound-engine.test.ts`
Expected: FAIL on missing methods.

- [ ] **Step 3: Implement `FogTextureController.resize` + `4×4` Bayer Roof-Cutaway in `src/render/FogShader.ts`**

- Add mutable `texture: THREE.DataTexture`, `smoothValues: Float32Array`, `gpuBytes: Uint8Array`, `sizeX`, `sizeZ`.
- Add cutaway uniforms to `this.uniforms`:
  - `uCutawayEnabled: { value: 0.0 }`
  - `uCutawayPos: { value: new THREE.Vector3(0, 0, 0) }`
- `resize(sizeX: number, sizeZ: number)`:
  - If `sizeX === this.sizeX && sizeZ === this.sizeZ` return.
  - Dispose old `this.texture`.
  - Allocate new `Float32Array(sizeX * sizeZ).fill(TARGET_VISIBLE)`, `Uint8Array(sizeX * sizeZ).fill(255)`, and new `THREE.DataTexture(..., sizeX, sizeZ, THREE.RedFormat, THREE.UnsignedByteType)` (`flipY = false`, `LinearFilter`, `ClampToEdgeWrapping`).
  - Atomically update `this.uniforms.uFogMap.value = this.texture` and `this.uniforms.uFogGridSize.value.set(sizeX, sizeZ)`.
- `setCutaway(enabled: boolean, focusPos?: Vec3)`:
  - Sets `uCutawayEnabled.value = enabled ? 1.0 : 0.0` and updates `uCutawayPos.value`.
- In `applyToMaterial(material, cacheKeySuffix, enableCutaway = false)`:
  - When `enableCutaway` is true (`terrain`), bind `uCutawayEnabled` and `uCutawayPos` and inject in fragment shader before `#include <tonemapping_fragment>`:
    - If `uCutawayEnabled > 0.5`:
      - Compute `float horizDist = length(vFogWorldPos.xz - uCutawayPos.xz);`
      - If `horizDist < 10.5`:
        - If `vFogWorldPos.y > uCutawayPos.y + 2.8`: compute `4×4` Bayer threshold on `mod(floor(gl_FragCoord.xy), 4.0)` and `discard` ~85% of fragments (softening near radius edge `8.0..10.5`), adding a subtle warm rim tint where `vFogWorldPos.y < uCutawayPos.y + 3.4`.
        - Else (`vFogWorldPos.y <= uCutawayPos.y + 2.8`): boost `gl_FragColor.rgb += gl_FragColor.rgb * 0.22 + vec3(0.05, 0.055, 0.06);` so tunnel interiors stay warmly legible!

- [ ] **Step 4: Implement `VoxelMesher` chunk-dim reset & `DioramaScene.resizeBoard`**

1. In `src/render/VoxelMesher.ts`:
   - Track `private lastChunksX = -1; private lastChunksZ = -1;`.
   - At the start of `syncDirtyChunks(grid)`: if `grid.chunksX !== this.lastChunksX || grid.chunksZ !== this.lastChunksZ`, remove & dispose every mesh in `this.chunkMeshes`, clear the map, update `lastChunksX / lastChunksZ`, and call `grid.markAllDirty()`.
2. In `src/render/DioramaScene.ts`:
   - Store `private sunLight!: THREE.DirectionalLight; private rimLight!: THREE.DirectionalLight; private boardGroup: THREE.Group | null = null; private boardDisposables: Array<{ dispose(): void }> = []; private boardSizeX = GRID_X; private boardSizeY = GRID_Y; private boardSizeZ = GRID_Z;`.
   - Pass `enableCutaway = true` when calling `this.fogTexture.applyToMaterial(this.mesher.getMaterial(), 'terrain', true)`.
   - Refactor `buildTabletopFrame()` & `buildOcean()` to attach into `this.boardGroup` and register their geometries/materials in `this.boardDisposables`.
   - Implement `resizeBoard(sizeX: number, sizeY: number, sizeZ: number)`:
     - Dispose every item in `this.boardDisposables`, remove `this.boardGroup` from `this.scene`, clear array.
     - Rebuild tabletop frame (`sizeX × sizeZ`), seabed slab, turquoise under-layer, and animated ocean (`WATER_SEGMENTS = Math.min(72, Math.round(sizeX * 0.375))`) inside a fresh `boardGroup`.
     - Resize `this.fogTexture.resize(sizeX, sizeZ)`.
     - Update `diag = Math.hypot(sizeX, sizeZ)`:
       - `this.camera.far = Math.max(500, diag * 2.4); this.camera.updateProjectionMatrix();`
       - `(this.scene.fog as THREE.Fog).near = diag * 1.15; (this.scene.fog as THREE.Fog).far = diag * 2.25;`
       - Reposition `sunLight` & `rimLight` targets to `(sizeX * 0.5, 12 + (sizeY - 64) * 0.25, sizeZ * 0.5)`, set `halfDiag = Math.ceil(diag * 0.54)`, update `sunLight.shadow.camera` bounds `[-halfDiag, halfDiag]`, `far = Math.max(280, diag * 1.75)`, and call `sunLight.shadow.camera.updateProjectionMatrix()`.

- [ ] **Step 5: Update `HybridCamera`, `EffectsRenderer`, and `SoundEngine`**

1. In `src/render/HybridCamera.ts`:
   - Replace `GRID_X / GRID_Z / MAX_DISTANCE / SETUP_DISTANCE / SETUP_CENTER_*` constants with dynamic fields `boardSizeX`, `boardSizeY`, `boardSizeZ`, `maxDistance`, `setupDistance` updated via `setBoardSize(sizeX, sizeY, sizeZ, maxOrbitDistance, setupOrbitDistance)` (and auto-synced from `grid` in `update`).
2. In `src/render/EffectsRenderer.ts`:
   - Add projectile visual builders for:
     - `mortar`: stout olive mortar shell with brass collar & tail fins.
     - `homing`: sleek cyan-tipped guided missile with glowing thruster.
     - `banana`: curved bright-yellow crescent banana (scaled `0.62` for mini-bananas).
     - `holy_grenade`: golden orb topped with an iconic golden cross + pulsing radiant halo ring when `proj.holySinging` is true!
     - `poland_rocket`: red/white upside-down Polish bottle-rocket with finned tail & bright flame cone.
   - Add `homingBeaconGroup` (pulsing green lock-on reticle + vertical pin) controlled by `setHomingBeacon(visible, pos)`.
   - Add `teleportPreviewGroup` (glowing ring + upward beam column toggling cyan `#22d3ee` when valid / red `#ef4444` when invalid) controlled by `setTeleportPreview(visible, pos, valid)`.
   - Update `setAirstrikePreview` raycast start Y from `75` to `grid.sizeY + 24` and max dist to `grid.sizeY + 34`.
   - Handle new `SimEvent`s in `handleEvents`:
     - `HOLY_CHOIR`: golden expanding light ring + rising sparkle motes.
     - `SNIPER_TRACE`: crisp high-contrast crimson-white laser trace fading over `0.45s`.
     - `TELEPORT`: twin cyan particle columns at `from` and `to`.
     - `TOOL_TICK`: orange flame cone puff for `blowtorch`, brown rock dust burst for `drill`, twin fiery exhaust puffs below unit for `jetpack` (when `active`).
     - `POLAND_ROCKET_APEX`: black sputter smoke puff at apex.
3. In `src/audio/SoundEngine.ts`:
   - Add synth methods routed cleanly through `this.masterGain`:
     - `playHolyChoir()`: 4-voice detuned triangle/sawtooth choir chord (C4-E4-G4-C5 resolving to F4-A4-C5-F5 over `1.35s` through warm lowpass filter).
     - `playSniperCrack()`: sharp supersonic snap + short tail.
     - `playTeleportWarp()`: rising/shimmering dual-sine sci-fi warp chime.
     - `playToolTick(tool)` (throttled to `0.12s` cooldown so 60Hz ticks sound like crisp rhythmic torch hiss / drill jackhammer / jetpack roar without voice spam).
     - `playRocketSputter()`: descending comedy whistle + cough sputter.

- [ ] **Step 6: Run tests to verify all pass**

Run: `npm test -- tests/render/ tests/audio/`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/render/FogShader.ts src/render/VoxelMesher.ts src/render/DioramaScene.ts src/render/HybridCamera.ts src/render/EffectsRenderer.ts src/audio/SoundEngine.ts tests/render/ tests/audio/
git commit -m "feat(render,audio): add dynamic board resize, Tabletop roof cutaway, new weapon VFX, and synth audio"
```

---

### Task 7: Map Size Setup UI, Categorized `[Tab]` Weapon Drawer, Unified Placement Controls & Live Browser Verification

**Files:**
- Modify: `src/ui/SetupOverlay.ts`
- Modify: `src/ui/MatchHud.ts`
- Modify: `src/style.css`
- Modify: `src/main.ts`
- Test: `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- Produces on `SetupOverlay`:
  - `PreviewParams` adds `mapSize: MapSizeId`
  - Default `this.mapSize = 'medium'` in `SetupOverlay`
- Produces on `MatchHud`:
  - `MatchHudCallbacks` adds optional `onDetachJetpack?: () => void`
  - `toggleArsenalDrawer(): boolean` / `closeArsenalDrawer(): void` / `isArsenalDrawerOpen(): boolean`
  - `update(engine, camMode, muted, fpsActive, fpsTargetDistance?: number | null)`
- Produces in `src/main.ts`:
  - `getPlacementMode(): 'airstrike' | 'homing' | 'teleport' | null` (replaces `isAirstrikePlacementActive()`)
  - `'Tab'` in `GAME_PREVENT_DEFAULT_CODES`
  - `[X]` calls `engine.detachJetpack()`

- [ ] **Step 1: Add failing UI tests in `tests/ui/ui-overlays.test.ts`**

Append to `tests/ui/ui-overlays.test.ts`:

```ts
describe('Map Size selector and 4-category Arsenal Drawer', () => {
  it('SetupOverlay defaults mapSize to medium and emits preview/start changes', () => {
    const root = new FakeElement('div');
    const onPreviewChange = vi.fn();
    const onStartMatch = vi.fn();
    const overlay = new SetupOverlay(root as unknown as HTMLElement, {
      onPreviewChange,
      onStartMatch,
    });

    expect(overlay.getPreviewParams().mapSize).toBe('medium');
    const largeBtn = findAll(root, (el) => el.dataset.mapSize === 'large')[0];
    expect(largeBtn).toBeDefined();
    largeBtn.click();
    expect(onPreviewChange).toHaveBeenCalledWith(expect.objectContaining({ mapSize: 'large' }));
    expect(largeBtn.blurCount).toBeGreaterThan(0);

    const startBtn = findAll(root, (el) => el.className.includes('setup-start-btn'))[0];
    startBtn.click();
    expect(onStartMatch).toHaveBeenCalledWith(expect.objectContaining({ mapSize: 'large' }));
  });

  it('MatchHud renders 8 quick-bar slots, toggles 18-weapon Arsenal drawer, and displays FPS Sniper range', () => {
    const root = new FakeElement('div');
    const onSelectWeapon = vi.fn();
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon,
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
      onDetachJetpack: vi.fn(),
    });

    const quickSlots = findAll(root, (el) => el.className.includes('weapon-slot'));
    expect(quickSlots).toHaveLength(8);

    expect(hud.isArsenalDrawerOpen()).toBe(false);
    hud.toggleArsenalDrawer();
    expect(hud.isArsenalDrawerOpen()).toBe(true);

    const drawerItems = findAll(root, (el) => el.className.includes('arsenal-item'));
    expect(drawerItems).toHaveLength(18);

    const holyBtn = drawerItems.find((el) => el.dataset.weaponId === 'holy_grenade')!;
    holyBtn.click();
    expect(onSelectWeapon).toHaveBeenCalledWith('holy_grenade');
    expect(holyBtn.blurCount).toBeGreaterThan(0);
    expect(hud.isArsenalDrawerOpen()).toBe(false);

    const engine = new MatchEngine({
      seed: 'hud-sniper',
      preset: 'archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    });
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, 1 / 60);
    }
    engine.selectWeapon('sniper');
    hud.update(engine, 'fps', false, true, 74.2);
    const rangeEl = findAll(root, (el) => el.className.includes('fps-range-readout'))[0];
    expect(rangeEl.textContent).toContain('74m');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/ui/ui-overlays.test.ts`
Expected: FAIL on missing Map Size pills and Arsenal drawer.

- [ ] **Step 3: Update `src/ui/SetupOverlay.ts`**

- Extend `PreviewParams` with `mapSize: MapSizeId;`.
- Default `private mapSize: MapSizeId = 'medium';`.
- Add `Map Size` pill group (`Small (128)`, `Medium (192)`, `Large (256)`) inside `buildMapRulesSection()` right under Island Preset.
- Include `mapSize: this.mapSize` in `getPreviewParams()` and `getCurrentConfig()`.

- [ ] **Step 4: Update `src/ui/MatchHud.ts` and `src/style.css`**

1. **8-Slot Quick Bar + `[Tab] Arsenal (18)` Toggle:**
   - Build the bottom hotbar from `QUICK_BAR_WEAPONS` (8 slots mapped to keys `1..8`), plus a dedicated `Arsenal [Tab]` toggle button (`className = 'btn hud-action-btn arsenal-toggle-btn'`).
   - Build a translucent floating 4-category drawer (`className = 'arsenal-drawer hud-interactive'`) above the bottom bar using `WEAPON_CATEGORIES` (*Artillery*, *Explosives & Chaos*, *Precision & Melee*, *Digging & Mobility*), displaying all 18 weapons with category color accent bars, ammo counts, active highlight, disabled state when out of ammo or locked, and instant `.blur()` + auto-close on selection.
   - If the currently selected weapon is NOT in `QUICK_BAR_WEAPONS` (e.g. `holy_grenade`), highlight the `Arsenal [Tab]` button with its active short name badge (e.g. `Arsenal · HLY`) so the player always sees what's equipped!
2. **Fuel / Dig Timer Meter & Contextual Prompts:**
   - Reuse the bottom meter bar cleanly:
     - When `engine.activeTool?.kind === 'jetpack'`: show green-cyan Fuel Bar (`fuel / maxFuel`), plus top-center prompt `JETPACK FUEL ${pct}% · [Space]/[J] thrust · [WASD] steer · [X] detach` (and clicking the active Jetpack quick-slot calls `callbacks.onDetachJetpack?.()`).
     - When `engine.activeTool?.kind === 'blowtorch' || 'drill'`: show amber Dig Timer Bar (`timeLeft / maxTime`) and prompt `TUNNELING · [Arrows] steer · [Space] stop early`.
     - When `selectedWeapon === 'homing'` (human acting): show prompt `HOMING MISSILE · Left-click target to lock (${engine.homingTarget ? 'LOCKED' : 'unlocked'}) · [Space] launch`.
     - When `selectedWeapon === 'teleport'` (human acting): show prompt `TELEPORT · Click explored dry ground or cave floor (cyan = valid)`.
3. **FPS Sniper Distance Readout:**
   - Add `<span class="fps-range-readout">` in FPS reticle telemetry; when `fpsActive && engine.selectedWeapon === 'sniper' && fpsTargetDistance !== null`, show `RNG ${Math.round(fpsTargetDistance)}m` (otherwise hide it).
4. **Controls Legend:** Update second line to mention `[Tab] arsenal` and `[X] detach jetpack`.
5. **CSS (`src/style.css`):** Add crisp styling for `.arsenal-drawer`, `.arsenal-grid`, `.arsenal-category`, `.arsenal-item`, `.charge-bar-fill.fuel-mode`, `.charge-bar-fill.dig-mode`, and `.fps-range-readout`.

- [ ] **Step 5: Update `src/main.ts`**

1. Add `'Tab'` to `GAME_PREVENT_DEFAULT_CODES`.
2. Replace `isAirstrikePlacementActive()` with:
```ts
type PlacementMode = 'airstrike' | 'homing' | 'teleport' | null;

const getPlacementMode = (): PlacementMode => {
  if (!isHumanActing() || !engine || engine.activeTool !== null) return null;
  if (engine.selectedWeapon === 'airstrike') return 'airstrike';
  if (engine.selectedWeapon === 'homing') return 'homing';
  if (engine.selectedWeapon === 'teleport') return 'teleport';
  return null;
};
```
3. Add `raycastPlacementSurface(clientX, clientY)` using `raycastVoxels` + `raycastUnits` (so Homing can lock onto visible enemies or terrain, and Teleport receives `{ point, normal }` directly from `raycastVoxels` with `maxDist = 420`).
4. On weapon select (`onSelectWeapon`, `Digit1..8` mapped to `QUICK_BAR_WEAPONS`, `KeyQ`/`KeyE`):
   - Auto-switch to `'tabletop'` when selecting `'airstrike'` or `'teleport'` (NOT `'homing'`, which works in Tabletop, Behind, and FPS!).
   - Block entering FPS mode when `airstrike` or `teleport` is equipped.
5. Keyboard handlers:
   - `e.code === 'Tab' && !e.repeat && isHumanTurn()`: toggle `matchHud.toggleArsenalDrawer()`.
   - `e.code === 'KeyX' && !e.repeat && isHumanActing()`: if `engine.activeTool?.kind === 'jetpack'`, call `engine.detachJetpack()` and set `spaceReleaseSuppressed = heldKeys.has('Space')`.
   - `Escape`: close Arsenal drawer first if open; otherwise cancel charge; otherwise toggle Pause Menu (never detaches Jetpack!).
6. Pointer handling:
   - Short left-click (`totalDist <= 6px`):
     - `'airstrike'` -> `engine.fireAirstrike(hit.point, airstrikeSweepYaw)`
     - `'homing'` -> `engine.setHomingTarget(hit.point)` (does not fire yet — player charges `[Space]`!)
     - `'teleport'` -> `engine.executeTeleport(hit.point, hit.normal)`
   - Dragging (`totalDist > 6px`) still orbits cleanly in Tabletop mode even while in `'homing'` or `'teleport'` placement mode!
7. Dynamic board resize in `buildPreviewIsland` & `startMatch`:
   - Resolve `preset = getMapSizePreset(params.mapSize)`.
   - Allocate `new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ)`, call `diorama.resizeBoard(preset.sizeX, preset.sizeY, preset.sizeZ)`, call `hybridCamera.setBoardSize(preset.sizeX, preset.sizeY, preset.sizeZ, preset.maxOrbitDistance, preset.setupOrbitDistance)`, and pass `waterLevel: preset.initialWaterLevel` into `generateIsland` + `diorama.setWaterLevel(..., true)`.
   - Include `previewParams.mapSize === (safeConfig.mapSize ?? 'small')` in `canReusePreview`.
8. Strict Roof-Cutaway update in `frame()`:
   - `const active = engine.getActiveUnit();`
   - `const cutawayAllowed = hybridCamera.mode === 'tabletop' && !fpsActive && active !== null && active.alive && engine.fog.isUnitVisibleToTeam(viewerTeam, active) && hasRoofOverhead(engine.grid, active.pos);`
   - `diorama.fogTexture.setCutaway(cutawayAllowed, active?.pos);`
   - In Setup Preview (`engine === null`): `diorama.fogTexture.setCutaway(false);`.
9. Update `isSimEventVisuallyRevealed` to handle `HOLY_CHOIR`, `TOOL_TICK`, `TELEPORT`, `SNIPER_TRACE`, `POLAND_ROCKET_APEX`.
10. Update `buildHumanTickInput`:
    - `fireHeld`: allow `Space` when `activeEngine.selectedWeapon !== 'airstrike' && activeEngine.selectedWeapon !== 'teleport'`.
    - `jump`: `pendingJump || (activeEngine.activeTool?.kind === 'jetpack' && heldKeys.has('KeyJ'))` so holding either `[Space]` or `[J]` smoothly thrusts Jetpack upward continuously!
11. Compute live `fpsTargetDistance` when `fpsActive && engine.selectedWeapon === 'sniper' && active` by raycasting `raycastVoxels` + `raycastUnits` out to `105` voxels and passing it to `matchHud.update(...)`.

- [ ] **Step 6: Run full test suite & production build**

Run: `npm test && npm run build`
Expected: ALL Vitest suites green, `tsc --noEmit && vite build` exits 0 with zero errors.

- [ ] **Step 7: Live Browser Verification**

Start Vite dev server (`npx vite --port 5179 --strictPort`) and delegate to the `browser` subagent (`Model: "flash"`) to verify:
- Setup Overlay shows `Small (128)`, `Medium (192)` [default], `Large (256)` — switching to `Large (256)` updates the 3D diorama cleanly.
- Start a `Medium (192)` match, press `[Tab]` to open the 4-category 18-weapon Arsenal drawer, select Blowtorch and tunnel into terrain (verifying tunnel carving + Tabletop Roof-Cutaway + `[V]` FPS inside tunnel), test Pneumatic Drill, Jetpack (`[Space]` fly + `[X]` detach), Holy Hand Grenade / Poland Space Rocket, and verify 0 console / WebGL errors.

- [ ] **Step 8: Commit & Push to PR #1**

```bash
git add src/ui/SetupOverlay.ts src/ui/MatchHud.ts src/style.css src/main.ts tests/ui/ui-overlays.test.ts
git commit -m "feat(ui,app): add Map Size selector, 4-category Arsenal drawer, unified placement controls, and Roof-Cutaway wiring"
```
