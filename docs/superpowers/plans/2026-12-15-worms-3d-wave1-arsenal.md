# Worms 3D Arsenal Port — Wave 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand CountryBall Warfare 3D from 18 to 26 weapons by porting 8 classic Worms 3D firearms, melee attacks, throwables, and fire/poison hazards with CountryBall-flavored names, renaming `Banana Bomb` → **Potassium Cluster** and `Holy Hand Grenade` → **Sacred Choir Orb**.

**Architecture:** Extract burning napalm embers, toxic gas clouds, and per-turn poison ticks into a new pure-TypeScript module (`src/sim/game/HazardSystem.ts`) consumed by `MatchEngine`. Extend `stepProjectile()` with `hitVoxel` for exact sticky anchoring, wire 8 new weapon handlers into `MatchEngine` and `CpuPlanner`, render pooled zero-light fire/gas/melee VFX in `EffectsRenderer` + poison tint in `CountryballMesh`, synthesize 7 new audio cues in `SoundEngine`, and update `MatchHud` + `main.ts` with unified Napalm Strike placement and zero-spoiler Fog-of-War gating.

**Tech Stack:** TypeScript, Three.js, Web Audio API, Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-worms-3d-wave1-arsenal-design.md`

## Global Constraints

- `src/sim/` MUST remain 100% pure TypeScript (zero `three`, DOM, `btoa`/`atob`, `Buffer`, or Web Audio imports).
- Fixed `FIXED_DT = 1 / 60` deterministic simulation; no `Math.random()` in `src/sim/` (use seeded `Rng`).
- Zero Pointer Lock in live matches (`appMode === 'match'`).
- All 7 new `SimEvent`s and rendered fire embers / gas clouds MUST respect Fog of War (`isPointVisible` / `isUnitVisibleToTeam`).
- Poison ticks `-5 HP` at `TURN_END` and MUST floor at `1 HP` (never directly kills, even in Sudden Death 1-HP mode); Health Crates cure `unit.poisoned = false`.
- Fire embers capped at `36`, single scorch-per-cell `CHARRED` conversion (never modifies `BEDROCK` or `AIR`, zero crater carving), rendered with zero per-ember `THREE.PointLight`s.
- Strict GPU `.dispose()` cleanup on every new geometry/material added to `EffectsRenderer` and `CountryballMesh`.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/sim/game/Types.ts` | Extend `WeaponId` (+8 IDs), `UnitState` (`poisoned`), `ActiveToolState` (`smg`), `ProjectileState` (sticky/fire/gas flags), `FireEmberState`, `GasCloudState`, and 7 new `SimEvent` variants. |
| `src/sim/game/Weapons.ts` | Rename `banana` & `holy_grenade` display names, add 8 new `WeaponDef` entries, update `WEAPON_ORDER` & `WEAPON_CATEGORIES` (26 weapons). |
| `src/sim/physics/PhysicsStepper.ts` | Include `hitVoxel?: Vec3` on `stepProjectile()` terrain impact return value. |
| `src/sim/game/HazardSystem.ts` *(new)* | Pure-TS burning fire embers (max 36, single-scorch-per-cell, water extinguish, unit burn ticks, armed mine chain-trigger) + gas clouds (single-apply poison) + `TURN_END` poison ticks (`floor 1 HP`). |
| `src/sim/game/MatchEngine.ts` | Wire `HazardSystem`, SMG timed burst tool (`turnTimer` paused, steerable recoil), melee handlers (`uppercut`, `poke`, `battle_axe`), `molotov`, `fireNapalmStrike()`, `mustard_gas`, `sticky_clay` (`stuckVoxel` detachment check), Health Crate poison cure, and `RESOLVING_SAFETY_TIMEOUT` hazard clear. |
| `src/sim/ai/CpuPlanner.ts` | Add `weaponId?: 'airstrike' | 'napalm_strike'` to `CpuCommand.triggerAirstrike`, mid-SMG steady recoil hold, and tactical scoring for all 8 Wave 1 weapons. |
| `src/render/EffectsRenderer.ts` | Render new projectiles (`molotov`, `napalm_strike`, `mustard_gas`, `sticky_clay`), pooled fire embers, pulsing gas clouds, SMG/melee VFX, fiery orange Napalm Strike preview, fog visibility gating, and `.dispose()`. |
| `src/render/CountryballMesh.ts` | Render poisoned green emissive tint + subtle toxic bubble/halo on poisoned countryballs (hidden in FPS self-view, properly disposed). |
| `src/render/HybridCamera.ts` | Track active hazard centroid during `RESOLVING` when no projectiles remain. |
| `src/audio/SoundEngine.ts` | Synthesize audio cues for `SMG_TRACE`, `FIRE_SHATTER`, `GAS_RELEASE`, `STICKY_ATTACH`, `MELEE_STRIKE`, and `POISON_TICK`. |
| `src/ui/MatchHud.ts` & `src/style.css` | Add scrollable `max-height` on `.arsenal-drawer` for 26 weapons and display `☠` poison badge next to poisoned unit HP. |
| `src/main.ts` | Add `'napalm_strike'` to `isTabletopForcedWeapon()`, `getPlacementMode()`, `buildHumanTickInput()` `fireHeld` exclusion, CPU `triggerAirstrike` dispatch, and Fog-of-War gating for all 7 new `SimEvent`s. |

---

### Task 1: Weapon Types, 26-Weapon Roster, Renames & `HazardSystem` Module

**Files:**
- Modify: `src/sim/game/Types.ts:122-350`
- Modify: `src/sim/game/Weapons.ts:1-457`
- Modify: `src/sim/physics/PhysicsStepper.ts:435-560`
- Create: `src/sim/game/HazardSystem.ts`
- Modify: `tests/sim/roster-weapons.test.ts`
- Create: `tests/sim/hazard-system.test.ts`

**Interfaces:**
- Consumes: `VoxelGrid`, `VoxelMaterial`, `MineState`, `UnitState`, `Vec3`, `Rng` (`createRng`).
- Produces:
  - `WeaponId` extended with `'smg' | 'uppercut' | 'poke' | 'battle_axe' | 'molotov' | 'napalm_strike' | 'mustard_gas' | 'sticky_clay'`
  - `FireEmberState`, `GasCloudState`, `UnitState.poisoned`, `ActiveToolState` (`kind: 'smg'`), `ProjectileState` (`stuck`, `stuckVoxel`, `isMolotov`, `isNapalmCanister`, `isMustardGas`, `isStickyClay`)
  - `SimEvent` extended with `SMG_TRACE`, `MELEE_STRIKE`, `FIRE_SHATTER`, `GAS_RELEASE`, `FIRE_TICK`, `POISON_TICK`, `STICKY_ATTACH`
  - `stepProjectile()` returns `{ hit, hitPoint?, normal?, hitVoxel?, bounced, drowned }`
  - `HazardSystem` class exporting `fireEmbers`, `gasClouds`, `spawnFireBurst()`, `spawnGasCloud()`, `step()`, `applyTurnEndPoisonTicks()`, `hasActiveHazards()`, `getFocusCentroid()`, `clear()`

- [ ] **Step 1: Write failing tests in `tests/sim/hazard-system.test.ts` and update `tests/sim/roster-weapons.test.ts`**

Update `tests/sim/roster-weapons.test.ts` to assert `26` weapons and verify the renames (`Potassium Cluster`, `Sacred Choir Orb`) and 8 new Wave 1 weapon IDs. Create `tests/sim/hazard-system.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { HazardSystem, MAX_ACTIVE_FIRE_EMBERS } from '../../src/sim/game/HazardSystem';
import { UNIT_COLLISION_RADIUS, VoxelMaterial, type MineState, type UnitState } from '../../src/sim/game/Types';
import { createRng } from '../../src/sim/voxel/Prng';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function makeUnit(id: string, x: number, y: number, z: number, hp = 100): UnitState {
  return {
    id,
    teamIndex: 0,
    nationId: 'poland',
    name: id,
    hp,
    maxHp: 150,
    alive: true,
    poisoned: false,
    pos: { x, y, z },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: true,
    settled: true,
    sleepTimer: 0,
    fallStartY: y,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: UNIT_COLLISION_RADIUS,
    capsuleHeight: UNIT_COLLISION_RADIUS * 2,
  };
}

describe('HazardSystem', () => {
  it('caps active fire embers at MAX_ACTIVE_FIRE_EMBERS (36) via FIFO eviction', () => {
    const hazards = new HazardSystem();
    const rng = createRng('ember-cap');
    hazards.spawnFireBurst({ x: 32, y: 20, z: 32 }, 25, 0, rng);
    hazards.spawnFireBurst({ x: 34, y: 20, z: 32 }, 25, 0, rng);
    expect(hazards.fireEmbers.length).toBe(MAX_ACTIVE_FIRE_EMBERS);
  });

  it('scorches surface terrain to CHARRED once per cell, preserves BEDROCK, and burns nearby units', () => {
    const grid = new VoxelGrid(64, 48, 64);
    for (let x = 20; x <= 44; x++) {
      for (let z = 20; z <= 44; z++) {
        grid.setVoxel(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 12; y++) {
          grid.setVoxel(x, y, z, y === 12 ? VoxelMaterial.GRASS : VoxelMaterial.DIRT);
        }
      }
    }

    const hazards = new HazardSystem();
    const rng = createRng('burn-test');
    const target = makeUnit('u1', 32, 14.2, 32, 100);
    hazards.spawnFireBurst({ x: 32, y: 14, z: 32 }, 8, 1, rng);

    let totalBurnDamage = 0;
    let mineTriggered = false;
    const mines: MineState[] = [
      {
        id: 'm1',
        ownerId: 'u0',
        pos: { x: 32.5, y: 13.5, z: 32.5 },
        vel: { x: 0, y: 0, z: 0 },
        armed: true,
        armTimer: 0,
        triggered: false,
        fuseTimer: 1.5,
        grounded: true,
      },
    ];

    for (let i = 0; i < 120; i++) {
      hazards.step(1 / 60, grid, [target], mines, 6, { x: 0, z: 0 }, {
        onFireDamage: (unit, amount) => {
          unit.hp = Math.max(0, unit.hp - amount);
          totalBurnDamage += amount;
        },
        onGasPoison: () => {},
        onMineTriggered: () => {
          mineTriggered = true;
        },
      });
    }

    expect(totalBurnDamage).toBeGreaterThan(0);
    expect(mineTriggered).toBe(true);
    let charredCount = 0;
    for (let x = 22; x <= 42; x++) {
      for (let z = 22; z <= 42; z++) {
        if (grid.getVoxel(x, 12, z) === VoxelMaterial.CHARRED) charredCount++;
        expect(grid.getVoxel(x, 0, z)).toBe(VoxelMaterial.BEDROCK);
      }
    }
    expect(charredCount).toBeGreaterThan(0);
  });

  it('extinguishes fire embers in water and applies poison once per gas cloud flooring at 1 HP', () => {
    const grid = new VoxelGrid(64, 48, 64);
    const hazards = new HazardSystem();
    const rng = createRng('water-gas');
    hazards.spawnFireBurst({ x: 32, y: 5, z: 32 }, 6, 0, rng);
    hazards.spawnGasCloud({ x: 32, y: 15, z: 32 }, 0);

    const lowUnit = makeUnit('low', 32, 15, 32, 3);
    let poisonHits = 0;
    for (let i = 0; i < 30; i++) {
      hazards.step(1 / 60, grid, [lowUnit], [], 6, { x: 0, z: 0 }, {
        onFireDamage: () => {},
        onGasPoison: (unit, dmg) => {
          unit.hp -= dmg;
          poisonHits++;
        },
        onMineTriggered: () => {},
      });
    }

    expect(hazards.fireEmbers.length).toBe(0);
    expect(lowUnit.poisoned).toBe(true);
    expect(poisonHits).toBe(1);
    expect(lowUnit.hp).toBe(1);

    let turnEndHits = 0;
    hazards.applyTurnEndPoisonTicks([lowUnit], (_unit, dmg) => {
      turnEndHits += dmg;
    });
    expect(turnEndHits).toBe(0);
    expect(lowUnit.hp).toBe(1);
  });
});
```

- [ ] **Step 2: Run targeted tests to confirm they fail**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/sim/hazard-system.test.ts tests/sim/roster-weapons.test.ts`
Expected: FAIL (module `HazardSystem` not found, `WEAPON_ORDER` length 18 ≠ 26).

- [ ] **Step 3: Implement `Types.ts`, `Weapons.ts`, `PhysicsStepper.ts` (`hitVoxel`), and `HazardSystem.ts`**

1. In `src/sim/game/Types.ts`:
   - Add the 8 new `WeaponId` union members (`'smg' | 'uppercut' | 'poke' | 'battle_axe' | 'molotov' | 'napalm_strike' | 'mustard_gas' | 'sticky_clay'`).
   - Add `{ kind: 'smg'; shotsRemaining: number; shotCooldown: number; shotsFired: number }` to `ActiveToolState`.
   - Add `poisoned: boolean` to `UnitState`.
   - Add `stuck?: boolean; stuckVoxel?: Vec3; isMolotov?: boolean; isNapalmCanister?: boolean; isMustardGas?: boolean; isStickyClay?: boolean;` to `ProjectileState`.
   - Export `FireEmberState` and `GasCloudState`.
   - Add `SMG_TRACE`, `MELEE_STRIKE`, `FIRE_SHATTER`, `GAS_RELEASE`, `FIRE_TICK`, `POISON_TICK`, `STICKY_ATTACH` to `SimEvent`.
2. In `src/sim/game/Weapons.ts`:
   - Rename `banana` display name to `'Potassium Cluster'` (`shortName: 'POT'`) and `holy_grenade` to `'Sacred Choir Orb'` (`shortName: 'ORB'`).
   - Add the 8 new weapon definitions matching Section 2.2 of the spec and include them in `WEAPON_ORDER` and `WEAPON_CATEGORIES` (total 26).
3. In `src/sim/physics/PhysicsStepper.ts`:
   - Extend `stepProjectile()` return type with `hitVoxel?: Vec3` and pass `hitVoxel: voxelHit.voxel` on line 541.
4. Create `src/sim/game/HazardSystem.ts` implementing `MAX_ACTIVE_FIRE_EMBERS = 36`, `spawnFireBurst()`, `spawnGasCloud()`, `step()`, `applyTurnEndPoisonTicks()`, `hasActiveHazards()`, `getFocusCentroid()`, and `clear()`.

- [ ] **Step 4: Run tests to verify Task 1 passes**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/sim/hazard-system.test.ts tests/sim/roster-weapons.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 1**

```bash
git -C .worktrees/countryball-warfare add src/sim/game/Types.ts src/sim/game/Weapons.ts src/sim/physics/PhysicsStepper.ts src/sim/game/HazardSystem.ts tests/sim/roster-weapons.test.ts tests/sim/hazard-system.test.ts
git -C .worktrees/countryball-warfare commit -m "feat(sim): add Wave 1 weapon roster, renames, hitVoxel, and HazardSystem"
```

---

### Task 2: `MatchEngine` Simulation for All 8 Wave 1 Weapons & Poison Turn Ticks

**Files:**
- Modify: `src/sim/game/MatchEngine.ts`
- Create: `tests/sim/wave1-weapons.test.ts`

**Interfaces:**
- Consumes: `HazardSystem`, `WEAPONS`, `stepProjectile().hitVoxel`, `FireEmberState`, `GasCloudState`, all 7 new `SimEvent`s.
- Produces:
  - `engine.fireEmbers: readonly FireEmberState[]`
  - `engine.gasClouds: readonly GasCloudState[]`
  - `engine.getHazardFocusPoint(): Vec3 | null`
  - `engine.fireNapalmStrike(target: Vec3, sweepYaw: number): boolean`
  - Full `ACTING` / `RESOLVING` / `TURN_END` support for `smg`, `uppercut`, `poke`, `battle_axe`, `molotov`, `napalm_strike`, `mustard_gas`, `sticky_clay`, Health Crate poison cure, and `TURN_END` poison ticks.

- [ ] **Step 1: Write failing tests in `tests/sim/wave1-weapons.test.ts`**

Create `tests/sim/wave1-weapons.test.ts` covering:
1. `smg`: fires all 10 rounds even when `turnTimer = 0.2`, pauses timer during burst, deals damage + emits 10 `SMG_TRACE` events, transitions to `RESOLVING`.
2. `uppercut`: leaps upward without self-fall-damage on flat terrain, carves overhead clearance preserving `y = 0` bedrock, deals `30 dmg` + upward knockback to enemy in front cone, ignores enemy directly behind.
3. `poke`: deals `0 dmg` (no `UNIT_DAMAGED`), shoves adjacent target horizontally (`vel` boost) and emits `MELEE_STRIKE`.
4. `battle_axe`: halves target HP (`100 -> 50`, `51 -> 26`, `1 -> 0`) and decrements ammo.
5. `molotov` & `napalm_strike`: shatter into fire embers on impact, scorch terrain to `CHARRED`, hold `RESOLVING` until embers finish, and `napalm_strike` drifts with wind.
6. `mustard_gas`: releases gas cloud after fuse, poisons unit (`unit.poisoned === true`), deals `-5 HP` at `TURN_END` flooring at `1 HP`, and Health Crate cures `unit.poisoned = false`.
7. `sticky_clay`: sticks to a vertical wall (`stuck === true`, `stuckVoxel` set), unsticks and falls when `stuckVoxel` is carved to `AIR`, and detonates on fuse expiry with `5.0v` crater.

- [ ] **Step 2: Run targeted test to verify it fails**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/sim/wave1-weapons.test.ts`
Expected: FAIL (weapons not yet handled in `MatchEngine`).

- [ ] **Step 3: Implement Wave 1 weapons & `HazardSystem` integration in `src/sim/game/MatchEngine.ts`**

1. Initialize `private readonly hazards = new HazardSystem()`, expose `get fireEmbers()`, `get gasClouds()`, `getHazardFocusPoint()`, and initialize `poisoned: false` on spawned units.
2. Add the 6 finite-ammo Wave 1 weapons (`smg`, `battle_axe`, `molotov`, `napalm_strike`, `mustard_gas`, `sticky_clay`) to `CRATE_WEAPON_POOL`.
3. In `stepActing()`:
   - Only decrement `this.turnTimer` when `this.activeTool?.kind !== 'smg'`.
   - In `stepActiveTool()`, add `case 'smg':` firing 1 hitscan round every `0.08s` (`SMG_RANGE = 55`, deterministic `±0.032 rad` spread, `+0.014 rad` recoil kick, `5 dmg`, `6` knockback, `0.9v` micro-chip on terrain hit, `SMG_TRACE` event), keeping `applyUnitLookAndHeading(active, input, dt, false)` active while locking movement, entering `RESOLVING` on completion or self-damage.
4. In `handleActingWeaponInput()`:
   - Add cases `'smg'` (starts `activeTool` + decrements ammo), `'uppercut'` (`executeUppercut`), `'poke'` (`executePoke`), `'battle_axe'` (`executeBattleAxe`).
5. In `releaseChargedWeapon()`:
   - Support `'molotov'` (`isMolotov: true`, `windFactor: 0.15`), `'mustard_gas'` (`isMustardGas: true`, `bounces: true`, fuse), and `'sticky_clay'` (`isStickyClay: true`, fuse).
6. Add `fireNapalmStrike(target: Vec3, sweepYaw: number): boolean` dropping 5 `isNapalmCanister` projectiles (`windFactor: 0.75`) along `sweepYaw` at `y = this.grid.sizeY - 2`.
7. In `stepProjectiles()`:
   - Handle `proj.isStickyClay && proj.stuck`: verify `grid.isSolid(stuckVoxel)` each tick (unstick if destroyed), tick fuse, detonate at `<= 0`.
   - When `proj.isStickyClay` hits terrain (`res.hit`), attach (`stuck = true`, `stuckVoxel = res.hitVoxel`, `vel = {0,0,0}`, snap `pos = hitPoint + normal * 0.28`, emit `STICKY_ATTACH`); on direct unit hit while flying, detonate immediately.
   - In `detonateProjectile()`:
     - `isMolotov`: emit `FIRE_SHATTER` (12), spawn 12 fire embers via `hazards.spawnFireBurst()`, plus `1.8v` (`10 dmg`) pop.
     - `isNapalmCanister`: emit `FIRE_SHATTER` (6), spawn 6 fire embers via `hazards.spawnFireBurst()`, plus `2.0v` (`12 dmg`) pop.
     - `isMustardGas`: emit `GAS_RELEASE`, spawn gas cloud via `hazards.spawnGasCloud()`.
8. In `stepResolving()`:
   - Step `this.hazards.step(...)` with callbacks forwarding `onFireDamage` (`applyDirectDamage` + `FIRE_TICK`), `onGasPoison` (`applyDirectDamage` floor-1 + `POISON_TICK`), and `onMineTriggered` (`MINE_TRIGGERED`).
   - Include `!this.hazards.hasActiveHazards()` in `allCalm`; call `this.hazards.clear()` on `RESOLVING_SAFETY_TIMEOUT`.
9. In `checkCratePickups()`: clear `unit.poisoned = false` on Health Crate pickup.
10. In `enterTurnEnd()`: call `this.hazards.applyTurnEndPoisonTicks(this.units, ...)` applying `-5 HP` (flooring at `1 HP`) and emitting `UNIT_DAMAGED` (`source: 'poison'`) + `POISON_TICK`.

- [ ] **Step 4: Run tests to verify Task 2 passes**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/sim/wave1-weapons.test.ts tests/sim/match-engine.test.ts tests/sim/expanded-weapons.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 2**

```bash
git -C .worktrees/countryball-warfare add src/sim/game/MatchEngine.ts tests/sim/wave1-weapons.test.ts
git -C .worktrees/countryball-warfare commit -m "feat(sim): implement Wave 1 weapon mechanics, fire embers, and poison ticks in MatchEngine"
```

---

### Task 3: `CpuPlanner` Heuristics for Wave 1 Arsenal

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts`
- Modify: `tests/sim/cpu-planner.test.ts`

**Interfaces:**
- Consumes: `MatchEngine` Wave 1 weapons (`smg`, `uppercut`, `poke`, `battle_axe`, `molotov`, `napalm_strike`, `mustard_gas`, `sticky_clay`), `engine.activeTool`.
- Produces: `CpuCommand.triggerAirstrike?: { target: Vec3; sweepYaw: number; weaponId?: 'airstrike' | 'napalm_strike' }`.

- [ ] **Step 1: Write failing tests in `tests/sim/cpu-planner.test.ts`**

Add tests verifying:
1. CPU holds steady recoil-compensating aim while `engine.activeTool?.kind === 'smg'` without re-entering thinking.
2. CPU chooses `battle_axe` against an adjacent `>= 65 HP` enemy when ammo is available, or `uppercut` / `poke` in melee range.
3. CPU never throws `molotov` or `mustard_gas` at point-blank self-harm distance (`< 9v`), and can trigger `napalm_strike` (`weaponId: 'napalm_strike'`) on clustered visible enemies.

- [ ] **Step 2: Run targeted test to verify it fails**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/sim/cpu-planner.test.ts`
Expected: FAIL on the new Wave 1 AI assertions.

- [ ] **Step 3: Implement Wave 1 AI planning in `src/sim/ai/CpuPlanner.ts`**

1. Extend `CpuCommand.triggerAirstrike` with `weaponId?: 'airstrike' | 'napalm_strike'`.
2. At the top of `tick(engine)`: if `engine.activeTool?.kind === 'smg'`, return a steady-aim recoil-counter command (`aimDeltaPitch: -0.004`, zero movement, `fireHeld: false`).
3. In candidate generation:
   - Melee (`dist <= 2.7v`): score `battle_axe` (bonus when `target.hp >= 65`), `poke` (bonus when drop-off/water lies behind target), and `uppercut`.
   - Clear mid-range LOS (`dist <= 45v`): add `smg` candidate.
   - Parabolic arcs (`dist >= 12v`, safe from self `>= 9v`): add `molotov`, `mustard_gas` (bonus when `!target.poisoned`), and `sticky_clay`.
   - Clustered visible targets (`>= 2`): add `napalm_strike` candidate emitting `triggerAirstrike: { target, sweepYaw, weaponId: 'napalm_strike' }`.

- [ ] **Step 4: Run tests to verify Task 3 passes**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/sim/cpu-planner.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 3**

```bash
git -C .worktrees/countryball-warfare add src/sim/ai/CpuPlanner.ts tests/sim/cpu-planner.test.ts
git -C .worktrees/countryball-warfare commit -m "feat(ai): teach CpuPlanner Wave 1 melee, firearm, hazard, and napalm weapons"
```

---

### Task 4: 3D VFX, Poisoned Countryball Tint, Camera Focus & Synthesized Audio

**Files:**
- Modify: `src/render/EffectsRenderer.ts`
- Modify: `src/render/CountryballMesh.ts`
- Modify: `src/render/HybridCamera.ts`
- Modify: `src/audio/SoundEngine.ts`
- Modify: `tests/render/effects-renderer.test.ts`
- Modify: `tests/render/countryball-render.test.ts`
- Modify: `tests/audio/sound-engine.test.ts`

**Interfaces:**
- Consumes: `MatchEngine.fireEmbers`, `MatchEngine.gasClouds`, `MatchEngine.getHazardFocusPoint()`, `UnitState.poisoned`, all 7 new `SimEvent`s.
- Produces:
  - `EffectsRenderer.setAirstrikePreview(visible, target, sweepYaw, grid, waterLevel, isNapalm?: boolean)`
  - `EffectsRenderer.syncEntities(engine, time, ..., viewerTeam)` renders fog-gated fire embers (pooled, zero `PointLight`s), pulsing gas clouds, and new projectile meshes (`molotov`, `napalm_strike`, `mustard_gas`, `sticky_clay`).
  - `EffectsRenderer.handleEvents()` handles `SMG_TRACE`, `MELEE_STRIKE`, `FIRE_SHATTER`, `GAS_RELEASE`, `FIRE_TICK`, `POISON_TICK`, `STICKY_ATTACH`.
  - `CountryballMesh.sync()` displays green toxic tint & floating poison halo when `unit.poisoned && !hideActiveIndicators`.
  - `SoundEngine.handleEvents()` synthesizes all 7 new sound effects.

- [ ] **Step 1: Write failing tests in `tests/render/effects-renderer.test.ts`, `tests/render/countryball-render.test.ts`, and `tests/audio/sound-engine.test.ts`**

Add tests verifying:
1. `EffectsRenderer` handles all 7 new `SimEvent`s, renders fire embers & gas clouds with zero `PointLight`s, respects fog visibility, tints Napalm preview orange, and disposes cleanly.
2. `CountryballMesh` shows poison indicator when `unit.poisoned === true`, hides it when cured or in FPS self-view, and disposes cleanly.
3. `SoundEngine.handleEvents()` handles all 7 new `SimEvent`s without throwing when unlocked/muted.

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/render/effects-renderer.test.ts tests/render/countryball-render.test.ts tests/audio/sound-engine.test.ts`
Expected: FAIL on new poison indicator / hazard rendering assertions.

- [ ] **Step 3: Implement rendering, camera focus, and audio updates**

1. **`src/render/EffectsRenderer.ts`:**
   - Add projectile mesh builders for `'molotov'`, `'napalm_strike'`, `'mustard_gas'`, `'sticky_clay'` using tracked shared geometries/materials.
   - Add `hazardGroup` containing pooled fire ember meshes (up to 36 emissive orange/gold spheres — zero `THREE.PointLight`s) and translucent green gas cloud cluster meshes synced from `engine.fireEmbers` and `engine.gasClouds` (filtered by `fog.isPointVisible(viewerTeam, pos)`).
   - Add transient VFX in `handleEvents()` for `SMG_TRACE`, `MELEE_STRIKE` (`uppercut`/`poke`/`battle_axe`), `FIRE_SHATTER`, `GAS_RELEASE`, `FIRE_TICK`, `POISON_TICK`, `STICKY_ATTACH`.
   - Extend `setAirstrikePreview(..., isNapalm = false)` to tint corridor & drop markers fiery orange when `isNapalm` is true.
   - Clear `hazardGroup` on `clear()` and dispose all new shared assets in `dispose()`.
2. **`src/render/CountryballMesh.ts`:**
   - Add a small shared green toxic halo/bubble ring (`poisonIndicator`) toggled visible when `unit.alive && unit.poisoned && !hideActiveIndicators`, plus subtle green emissive tint on body material when poisoned, cleaned up in `dispose()`.
3. **`src/render/HybridCamera.ts`:**
   - During `RESOLVING`, if `engine.projectiles.length === 0`, check `engine.getHazardFocusPoint()` and smoothly track it when visible.
4. **`src/audio/SoundEngine.ts`:**
   - Add synthesized procedural audio cues for `SMG_TRACE`, `FIRE_SHATTER`, `GAS_RELEASE`, `STICKY_ATTACH`, `MELEE_STRIKE` (`uppercut`/`poke`/`battle_axe`), and `POISON_TICK`.

- [ ] **Step 4: Run tests to verify Task 4 passes**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/render/effects-renderer.test.ts tests/render/countryball-render.test.ts tests/render/hybrid-camera.test.ts tests/audio/sound-engine.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 4**

```bash
git -C .worktrees/countryball-warfare add src/render/EffectsRenderer.ts src/render/CountryballMesh.ts src/render/HybridCamera.ts src/audio/SoundEngine.ts tests/render/effects-renderer.test.ts tests/render/countryball-render.test.ts tests/audio/sound-engine.test.ts
git -C .worktrees/countryball-warfare commit -m "feat(render,audio): add Wave 1 VFX, poison visuals, camera focus, and synthesized SFX"
```

---

### Task 5: `MatchHud`, `style.css`, `main.ts` Wiring & Full End-to-End Verification

**Files:**
- Modify: `src/ui/MatchHud.ts`
- Modify: `src/style.css`
- Modify: `src/main.ts`
- Modify: `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- Consumes: `MatchEngine.fireNapalmStrike()`, `CpuCommand.triggerAirstrike.weaponId`, `UnitState.poisoned`, all 7 new `SimEvent`s, `EffectsRenderer.setAirstrikePreview(..., isNapalm)`.
- Produces: Complete playable 26-weapon arsenal in live browser with zero JS/WebGL errors.

- [ ] **Step 1: Update `tests/ui/ui-overlays.test.ts` for 26 weapons & poison HUD indicator**

Update `expect(drawerItems).toHaveLength(26)` and add a test confirming the active unit HUD renders a poison indicator (`☠`) when `activeUnit.poisoned === true` and hides it when `false`.

- [ ] **Step 2: Run UI tests to verify they fail**

Run: `npm --prefix .worktrees/countryball-warfare test -- tests/ui/ui-overlays.test.ts`
Expected: FAIL (drawer count / poison indicator).

- [ ] **Step 3: Implement `MatchHud.ts`, `style.css`, and `main.ts` updates**

1. **`src/style.css`:** Add `max-height: calc(100vh - 140px); overflow-y: auto;` to `.arsenal-drawer` and green styling for `.hud-poison-badge`.
2. **`src/ui/MatchHud.ts`:** Show a `☠` badge next to active unit HP whenever `active.poisoned` is true.
3. **`src/main.ts`:**
   - Update `PlacementMode` to `'airstrike' | 'napalm_strike' | 'homing' | 'teleport' | null`.
   - Include `'napalm_strike'` in `isTabletopForcedWeapon()`, `getPlacementMode()`, `[R]` sweep rotation, `buildHumanTickInput()` `fireHeld` exclusion, `pointerup` click handler (calling `engine.fireNapalmStrike(hit.point, airstrikeSweepYaw)`), and `effects.setAirstrikePreview(..., placementMode === 'napalm_strike')`.
   - Update CPU `cmd.triggerAirstrike` dispatch to call `engine.fireNapalmStrike(...)` when `cmd.triggerAirstrike.weaponId === 'napalm_strike'`.
   - Gate `SMG_TRACE`, `MELEE_STRIKE`, `FIRE_SHATTER`, `GAS_RELEASE`, `FIRE_TICK`, `POISON_TICK`, and `STICKY_ATTACH` inside `isSimEventVisuallyRevealed(ev, viewerTeam)`.

- [ ] **Step 4: Run full test suite & production build**

Run: `npm --prefix .worktrees/countryball-warfare test && npm --prefix .worktrees/countryball-warfare run build`
Expected: ALL test files pass under default timeout, `tsc --noEmit && vite build` exits 0.

- [ ] **Step 5: Live browser verification**

Start Vite (`vite .worktrees/countryball-warfare --port 5179 --strictPort`, `IsDaemon: true`) and invoke the `browser` subagent (`Model: "flash"`) to:
1. Start a match and press `[Tab]` to open the Arsenal drawer — verify all 26 weapons render cleanly without clipping, including renamed **Potassium Cluster** and **Sacred Choir Orb** and all 8 new Wave 1 weapons.
2. Select **Napalm Strike** and verify Tabletop placement preview activates cleanly; select **Molotov Cocktail** / **Submachine Gun** and fire a shot, confirming VFX + HUD + zero console/WebGL errors.
3. Inspect the host-verified screenshot via `read_file` and stop the Vite daemon.

- [ ] **Step 6: Commit Task 5**

```bash
git -C .worktrees/countryball-warfare add src/ui/MatchHud.ts src/style.css src/main.ts tests/ui/ui-overlays.test.ts
git -C .worktrees/countryball-warfare commit -m "feat(ui,main): wire Wave 1 arsenal, Napalm placement, poison badge, and fog gating"
```
