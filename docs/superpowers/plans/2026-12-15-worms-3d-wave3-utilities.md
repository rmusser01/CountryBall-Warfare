# Worms 3D Arsenal Port — Wave 3 (Tactical Utilities & Buffs) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand CountryBall Warfare 3D from 31 to 36 weapons by porting 5 iconic Worms 3D utilities & buffs (**Steel Bridge**, **Glide Chute**, **Permafrost Shell**, **Lunar Boots**, **Overcharge**) with free-action building/buffing, full destructible voxel bridge placement, and team-wide freeze immunity.

**Architecture:** Add a pure-TS `src/sim/game/BridgeBuilder.ts` module computing rotatable 3D voxel footprints (`flat`, `ramp`, `wall`), unit-burial/fog validation, and `ROCK` stamping shared between simulation and 3D preview. Extend `PhysicsStepper.stepUnitMovement` with optional `gravityScale`, guard frozen units across `Explosion`, `HazardSystem`, and `MatchEngine`, wire `ActiveToolState` (`kind: 'parachute'`) + single-source-of-truth `damageMultiplier` + turn-buff flags into `MatchEngine` and `CpuPlanner`, render 1-to-1 bridge previews / parachute canopy / ice shell / buff auras + procedural SFX, and wire `[R]`/`[F]` bridge placement, `[X]` chute detach, buff badges, and Fog-of-War event gating in `MatchHud` and `main.ts`.

**Tech Stack:** TypeScript, Three.js, Web Audio API, Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-worms-3d-wave3-utilities-design.md`

## Global Constraints

- `src/sim/` MUST remain 100% pure TypeScript (zero `three`, DOM, `btoa`/`atob`, `Buffer`, or Web Audio imports).
- Fixed `FIXED_DT = 1 / 60` deterministic simulation; no `Math.random()` in `src/sim/`.
- Zero Pointer Lock in live matches (`appMode === 'match'`).
- Free-action per-turn cap (1/turn, non-turn-ending) for `girder`, `parachute`, `low_gravity`, `double_damage` (mirroring `jetpackUsedThisTurn`); `freeze` ends the turn immediately.
- Single source of truth for `Overcharge` (`2×`): multiply inside `applyDirectDamage` (excluding `'fall'`/`'poison'`) and `triggerExplosion` ONLY — NEVER mutate `proj.maxDamage` at spawn (prevents `4×` double-stacking).
- `Permafrost Shell` (`unit.frozen`): `0` damage AND `0` knockback from explosions, firearms, melee, blowtorch, fire embers, gas poison, and fall damage (drowning still kills; global `suddenDeathOneHp` still applies; thaws automatically on team's next `beginTurnIntro()`).
- Strict Fog-of-War gating on all 4 new `SimEvent`s (`BRIDGE_PLACED`, `CHUTE_DEPLOYED`, `BUFF_ACTIVATED`, `UNIT_THAWED`) and strict GPU `.dispose()` cleanup on all new meshes/materials.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/sim/game/Types.ts` | Extend `WeaponId` (+5: `girder`, `parachute`, `freeze`, `low_gravity`, `double_damage`), export `BridgeShape`, add `UnitState.frozen`, `ActiveToolState` (`parachute`), and 4 `SimEvent` variants (`BRIDGE_PLACED`, `CHUTE_DEPLOYED`, `BUFF_ACTIVATED`, `UNIT_THAWED`). |
| `src/sim/game/Weapons.ts` | Add the 5 Wave 3 `WeaponDef` entries and update `WEAPON_ORDER` & `WEAPON_CATEGORIES` (36 weapons: 6 / 14 / 7 / 9). |
| `src/sim/game/BridgeBuilder.ts` *(new)* | Pure-TS `computeBridgeVoxels`, `validateBridgePlacement` (cantilever cliff overlap allowed, `emptyCount >= 1`, unit-burial & bedrock & fog-explored guards), and `stampBridgeVoxels` (`ROCK`). |
| `src/sim/physics/PhysicsStepper.ts` | Add optional `gravityScale = 1.0` to `stepUnitMovement`, scale fall impact by `gravityScale`, and return `fallDamage: 0` when `unit.frozen`. |
| `src/sim/physics/Explosion.ts` | Guard `if (!unit.alive || unit.frozen) continue;` in `applyExplosion()`. |
| `src/sim/game/HazardSystem.ts` | Guard `if (!unit.alive || unit.frozen) continue;` in `stepFireEmbers`, `stepGasClouds`, and `applyTurnEndPoisonTicks`. |
| `src/sim/game/MatchEngine.ts` | Wire `placeSteelBridge`, Glide Chute arm/auto-deploy/step/`detachParachute`, `freeze` + `beginTurnIntro` thaw, `low_gravity` (`0.48×` unit & ballistic projectile gravity), `double_damage` (`2×` single source of truth), frozen knockback guards across all direct/melee weapons, spent free-action lockouts in `selectWeapon()`, and `CRATE_WEAPON_POOL` (30). |
| `src/sim/ai/CpuPlanner.ts` | Free-action buff chaining (`double_damage` / `low_gravity` → re-think & attack in same turn), defensive `freeze`, and skipping immune `unit.frozen` enemies in damage scoring. |
| `src/render/EffectsRenderer.ts` | `setBridgePreview(visible, voxels, valid)` pooled voxel preview, Glide Chute striped canopy + suspension lines, transient VFX for all 4 new events, and full `.dispose()`. |
| `src/render/CountryballMesh.ts` | Translucent crystalline `ice-shell` when `unit.frozen`, golden `overcharge-aura` & cyan `lowg-aura` via optional `activeBuffs`, hidden when `hideActiveIndicators`, full `.dispose()`. |
| `src/audio/SoundEngine.ts` | Procedural Web Audio cues for `BRIDGE_PLACED`, `CHUTE_DEPLOYED`, `BUFF_ACTIVATED` (3 kinds), and `UNIT_THAWED`. |
| `src/ui/MatchHud.ts`, `src/style.css`, `src/main.ts` | Active buff pills (`2× DMG`, `LOW-G`, `❄ ICE`, `CHUTE ARMED`), spent utility slot lockouts, `[R]`/`[F]` Steel Bridge placement & immediate chunk sync, `[X]` parachute detach, and Fog-of-War gating for all 4 new `SimEvent`s. |

---

### Task 1: Utility Types, 36-Weapon Roster, `BridgeBuilder`, & Frozen/Low-G Physics Hooks

**Files:**
- Modify: `src/sim/game/Types.ts`
- Modify: `src/sim/game/Weapons.ts`
- Create: `src/sim/game/BridgeBuilder.ts`
- Modify: `src/sim/physics/PhysicsStepper.ts`
- Modify: `src/sim/physics/Explosion.ts`
- Modify: `src/sim/game/HazardSystem.ts`
- Modify: `src/sim/game/MatchEngine.ts` (ONLY initialize `frozen: false` on unit spawn so `tsc --noEmit` stays green; Wave 3 gameplay logic goes in Task 2)
- Modify: any existing test fixtures constructing `UnitState` directly (add `frozen: false`)
- Modify: `tests/sim/roster-weapons.test.ts`
- Create: `tests/sim/bridge-builder.test.ts`

**Interfaces:**
- Consumes: `VoxelGrid`, `VoxelMaterial`, `FogOfWar`, `UnitState`, `Vec3`.
- Produces:
  - `WeaponId` (+5), `BridgeShape = 'flat' | 'ramp' | 'wall'`, `UnitState.frozen`, `ActiveToolState` (`parachute`), 4 new `SimEvent` variants.
  - `BridgeBuilder`: `computeBridgeVoxels()`, `validateBridgePlacement()`, `stampBridgeVoxels()`, `BRIDGE_SHAPE_ORDER`, `BRIDGE_SHAPE_LABELS`.
  - `stepUnitMovement(..., gravityScale = 1.0)` with low-G soft landing & frozen fall-damage immunity.
  - `applyExplosion()` & `HazardSystem` frozen-unit immunity (`0` damage, `0` knockback, `0` poison).

- [ ] **Step 1: Write failing tests in `tests/sim/bridge-builder.test.ts` and update `tests/sim/roster-weapons.test.ts` (`31 -> 36`)**
- [ ] **Step 2: Run targeted tests to verify they fail**
- [ ] **Step 3: Implement `Types.ts`, `Weapons.ts`, `BridgeBuilder.ts`, `PhysicsStepper.ts`, `Explosion.ts`, `HazardSystem.ts`, and `frozen: false` fixture init**
- [ ] **Step 4: Run `tests/sim/bridge-builder.test.ts`, `tests/sim/roster-weapons.test.ts`, `tests/sim/physics.test.ts`, `tests/sim/hazard-system.test.ts`, and `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 1 cleanly on `feat/countryball-warfare`**

---

### Task 2: `MatchEngine` Simulation for All 5 Wave 3 Utilities & Buffs

**Files:**
- Modify: `src/sim/game/MatchEngine.ts`
- Modify: `tests/sim/expanded-weapons.test.ts` (update crate weapon pool `25 -> 30`)
- Create: `tests/sim/wave3-utilities.test.ts`

**Interfaces:**
- Consumes: `BridgeBuilder`, `stepUnitMovement(..., gravityScale)`, `applyExplosion`, `HazardSystem`.
- Produces:
  - Public fields: `bridgeUsedThisTurn`, `parachuteUsedThisTurn`, `parachuteArmed`, `lowGravityActive`, `lowGravityUsedThisTurn`, `damageMultiplier`, `doubleDamageUsedThisTurn`.
  - Public methods: `placeSteelBridge(hitPoint: Vec3, yaw: number, shape: BridgeShape): boolean`, `detachParachute(): boolean`.
  - Full free-action turn logic, single-source-of-truth `2×` damage, frozen knockback guards across all direct/melee weapons, `beginTurnIntro()` team thaw, and `selectWeapon()` / `skipTurn()` guards.

- [ ] **Step 1: Write failing tests in `tests/sim/wave3-utilities.test.ts` and update crate pool count in `tests/sim/expanded-weapons.test.ts`**
- [ ] **Step 2: Run targeted tests to verify they fail**
- [ ] **Step 3: Implement all 5 Wave 3 utilities & guards in `src/sim/game/MatchEngine.ts`**
- [ ] **Step 4: Run `tests/sim/wave3-utilities.test.ts`, `tests/sim/match-engine.test.ts`, `tests/sim/expanded-weapons.test.ts`, `tests/sim/wave1-weapons.test.ts`, `tests/sim/wave2-critters.test.ts`, and `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 2 cleanly on `feat/countryball-warfare`**

---

### Task 3: `CpuPlanner` Free-Action Buff Chaining & Frozen Enemy Awareness

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts`
- Modify: `tests/sim/cpu-planner.test.ts`

**Interfaces:**
- Consumes: `MatchEngine` (`doubleDamageUsedThisTurn`, `lowGravityUsedThisTurn`, `lowGravityActive`, `damageMultiplier`, `units[].frozen`).
- Produces: CPU combos `Overcharge -> Attack` and `Lunar Boots -> Long Shot` in a single turn without looping, defensive `Permafrost Shell`, and skipping immune `unit.frozen` targets in direct/blast damage scoring.

- [ ] **Step 1: Write failing tests in `tests/sim/cpu-planner.test.ts`**
- [ ] **Step 2: Run targeted tests to verify they fail**
- [ ] **Step 3: Implement buff chaining, defensive freeze, and frozen-enemy skipping in `src/sim/ai/CpuPlanner.ts`**
- [ ] **Step 4: Run `tests/sim/cpu-planner.test.ts` + `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 3 cleanly on `feat/countryball-warfare`**

---

### Task 4: Bridge Ghost Preview, Glide Chute Canopy, Ice Shell & Buff Auras + Procedural Audio

**Files:**
- Modify: `src/render/EffectsRenderer.ts`
- Modify: `src/render/CountryballMesh.ts`
- Modify: `src/audio/SoundEngine.ts`
- Modify: `tests/render/effects-renderer.test.ts`
- Modify: `tests/render/countryball-render.test.ts`
- Modify: `tests/audio/sound-engine.test.ts`

**Interfaces:**
- Consumes: `BridgeBuilder` voxels, `UnitState.frozen`, `MatchEngine.activeTool` (`parachute`), `SimEvent` (`BRIDGE_PLACED`, `CHUTE_DEPLOYED`, `BUFF_ACTIVATED`, `UNIT_THAWED`).
- Produces:
  - `EffectsRenderer.setBridgePreview(visible: boolean, voxels: readonly Vec3[], valid: boolean)`
  - `EffectsRenderer.syncEntities(...)` renders Glide Chute canopy when `activeTool?.kind === 'parachute'` (hidden when `hideActiveAim` / fog-hidden)
  - `CountryballMesh.sync(..., activeBuffs?: { overcharge: boolean; lowGravity: boolean })` renders `ice-shell`, `overcharge-aura`, `lowg-aura` with full `.dispose()`
  - `SoundEngine.handleEvents(...)` synthesizes all 4 new audio cues.

- [ ] **Step 1: Write failing tests in `tests/render/effects-renderer.test.ts`, `tests/render/countryball-render.test.ts`, and `tests/audio/sound-engine.test.ts`**
- [ ] **Step 2: Run targeted tests to verify they fail**
- [ ] **Step 3: Implement `EffectsRenderer.ts`, `CountryballMesh.ts`, and `SoundEngine.ts` updates**
- [ ] **Step 4: Run render & audio tests + `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 4 cleanly on `feat/countryball-warfare`**

---

### Task 5: `MatchHud`, `style.css`, `main.ts` Bridge/Chute/Buff Wiring & Full Verification

**Files:**
- Modify: `src/ui/MatchHud.ts`
- Modify: `src/style.css`
- Modify: `src/main.ts`
- Modify: `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- Consumes: `MatchEngine.placeSteelBridge()`, `MatchEngine.detachParachute()`, `validateBridgePlacement()`, `EffectsRenderer.setBridgePreview()`, `CountryballMesh.sync(..., activeBuffs)`, all 4 new `SimEvent`s.
- Produces: Complete playable 36-weapon Wave 3 arsenal with `[R]`/`[F]` Steel Bridge placement + instant voxel chunk remeshing, `[X]` Glide Chute detach, active buff HUD badges, spent utility lockouts, and zero-spoiler Fog-of-War event gating.

- [ ] **Step 1: Update `tests/ui/ui-overlays.test.ts` (`31 -> 36` drawer items, buff badges, spent lockouts, Steel Bridge & Glide Chute banners)**
- [ ] **Step 2: Run UI tests to verify they fail**
- [ ] **Step 3: Implement `MatchHud.ts`, `style.css`, and `main.ts` wiring**
- [ ] **Step 4: Run FULL test suite & production build (`npm test && npm run build`)**
- [ ] **Step 5: Live browser verification (`ARSENAL (36)`, Overcharge `2× DMG` free-action buff, Steel Bridge `[R]`/`[F]` ghost preview & placement, Permafrost Shell ice shell, 0 console/WebGL errors)**
- [ ] **Step 6: Commit Task 5 cleanly on `feat/countryball-warfare`**
