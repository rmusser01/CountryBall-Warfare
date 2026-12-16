# Worms 3D Arsenal Port — Wave 2 (Walking & Flying Critters) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand CountryBall Warfare 3D from 26 to 31 weapons by porting 5 iconic Worms 3D critter weapons with CountryBall-flavored names (**Woolly Ram**, **Winged Hussar**, **Babushka Walker**, **Bison Stampede**, **Carrier Falcon**), complete with live 3D flight control, Chase Cam, and Fog-of-War scouting.

**Architecture:** Extract ground-hopping, wall-bouncing/wall-ramming, staggered bison spawning, 3D player-steered Hussar flight, and 3-point cliff-clearing Carrier Falcon homing into a pure-TS `src/sim/game/CritterSystem.ts` module mirroring `HazardSystem`. Wire `ActiveToolState` (`kind: 'critter_control'`) and `FogOfWar.update(..., critters)` into `MatchEngine`, teach `CpuPlanner` live critter control and cliff-clearing Falcon selection, render stylized 3D critter models + behind-Hussar Chase Cam + synthesized critter SFX, and wire local-frame flight controls + Falcon beacon persistence in `MatchHud` and `main.ts`.

**Tech Stack:** TypeScript, Three.js, Web Audio API, Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-worms-3d-wave2-critters-design.md`

## Global Constraints

- `src/sim/` MUST remain 100% pure TypeScript (zero `three`, DOM, `btoa`/`atob`, `Buffer`, or Web Audio imports).
- Fixed `FIXED_DT = 1 / 60` deterministic simulation; no `Math.random()` in `src/sim/`.
- Zero Pointer Lock in live matches (`appMode === 'match'`).
- Right-handed yaw steering convention during `critter_control`: `A / ArrowLeft -> +yaw` (LEFT), `D / ArrowRight -> -yaw` (RIGHT), `W / ArrowUp -> +pitch` (CLIMB), `S / ArrowDown -> -pitch` (DIVE).
- Strict rising-edge `[Space]` (`firePressed`) + `0.25s` arming grace after spawn and after wing deploy; `0.45s` owner collision grace; `0.18s` wall-bounce cooldown.
- Flying Winged Hussar scouts `16v` Fog of War live (ground/falcon critters scout `12v`); enemy critters and all 3 new `SimEvent`s (`CRITTER_HOP`, `CRITTER_WING_DEPLOY`, `CRITTER_LAUNCH`) MUST respect Fog of War.
- `HybridCamera` Hussar Chase Cam MUST NOT mutate `this.mode`, MUST run before `fps`/`behind`/`tabletop` branches, and MUST apply `raycastVoxels` terrain pull-in.
- Strict GPU `.dispose()` cleanup for every new geometry/material in `EffectsRenderer.ts`.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/sim/game/Types.ts` | Extend `WeaponId` (+5 IDs: `ram`, `hussar`, `babushka`, `bison`, `falcon`), export `CritterKind`, `CritterState`, add `ActiveToolState` (`critter_control`), and 3 `SimEvent` variants (`CRITTER_HOP`, `CRITTER_WING_DEPLOY`, `CRITTER_LAUNCH`). |
| `src/sim/game/Weapons.ts` | Add the 5 Wave 2 `WeaponDef` entries and update `WEAPON_ORDER` & `WEAPON_CATEGORIES` (31 weapons: 6 / 14 / 7 / 4). |
| `src/sim/game/CritterSystem.ts` *(new)* | Pure-TS autonomous ground walker/hopper, staggered Bison spawner, steerable flying Winged Hussar (with sky-ceiling clamp), and 3-point cliff-clearing Carrier Falcon. |
| `src/sim/game/FogOfWar.ts` | Extend `FogOfWar.update(..., critters = [])` to stamp `16v` vision for flying Winged Hussar and `12v` for other friendly critters. |
| `src/sim/game/MatchEngine.ts` | Wire `CritterSystem`, `critter_control` active tool (`turnTimer` paused, live control), `babushka`/`bison`/`falcon` fire-and-forget launches, unified `setHomingTarget` for `homing` + `falcon`, `RESOLVING` hold + safety timeout clear, `CRATE_WEAPON_POOL` (25), and `fog.update(..., critters)`. |
| `src/sim/ai/CpuPlanner.ts` | Live CPU control of active `Woolly Ram` & `Winged Hussar` during `critter_control`, plus ammo-gated Fog-compliant candidate scoring for `falcon`, `ram`, `hussar`, `babushka`, and `bison`. |
| `src/render/EffectsRenderer.ts` | Stylized 3D critter models in `critterGroup` (fog-gated), feather-burst/hop/launch VFX, and full GPU `.dispose()`. |
| `src/render/HybridCamera.ts` | Non-destructive behind-Hussar Chase Cam (with `raycastVoxels` pull-in), ground controlled critter tracking, and `RESOLVING` critter focus priority. |
| `src/audio/SoundEngine.ts` | Synthesized SFX for `CRITTER_HOP`, `CRITTER_WING_DEPLOY`, and kind-specific `CRITTER_LAUNCH`. |
| `src/ui/MatchHud.ts` & `src/main.ts` | Local-frame flight steering in `buildHumanTickInput()`, `'falcon'` placement mode + `RESOLVING` beacon persistence, live critter control banner in `MatchHud`, and Fog-of-War gating for all 3 new `SimEvent`s. |

---

### Task 1: Critter Types, 31-Weapon Roster, `FogOfWar` Scouting & `CritterSystem` Module

**Files:**
- Modify: `src/sim/game/Types.ts`
- Modify: `src/sim/game/Weapons.ts`
- Modify: `src/sim/game/FogOfWar.ts`
- Create: `src/sim/game/CritterSystem.ts`
- Modify: `tests/sim/roster-weapons.test.ts`
- Modify: `tests/sim/fog-of-war.test.ts`
- Create: `tests/sim/critter-system.test.ts`

**Interfaces:**
- Consumes: `VoxelGrid`, `raycastVoxels`, `raycastUnits`, `MineState`, `UnitState`, `Vec3`.
- Produces:
  - `WeaponId` extended with `'ram' | 'hussar' | 'babushka' | 'bison' | 'falcon'`
  - `CritterKind`, `CritterState`, `ActiveToolState` (`critter_control`), `SimEvent` (`CRITTER_HOP`, `CRITTER_WING_DEPLOY`, `CRITTER_LAUNCH`)
  - `FogOfWar.update(units, projectiles, waterLevel, dt, critters?: readonly CritterState[])`
  - `CritterSystem` exporting `critters`, `spawnCritter()`, `applyControlInput()`, `step()`, `hasActiveCritters()`, `getCritterById()`, `getFocusPoint()`, `clear()`, plus constants (`CRITTER_FOG_RADIUS = 12`, `HUSSAR_FLYING_FOG_RADIUS = 16`, etc.)

- [ ] **Step 1: Write failing tests in `tests/sim/critter-system.test.ts` and update `tests/sim/roster-weapons.test.ts` & `tests/sim/fog-of-war.test.ts`**
  - `tests/sim/roster-weapons.test.ts`: assert `31` weapons in `WEAPON_ORDER` and `WEAPON_CATEGORIES` (`6 + 14 + 7 + 4 = 31`), verifying all 5 Wave 2 weapon IDs & display names.
  - `tests/sim/fog-of-war.test.ts`: assert `FogOfWar.update(..., critters)` stamps `16v` vision around a flying `hussar` and `12v` around a ground `ram` for `ownerTeamIndex` only (not enemy teams).
  - `tests/sim/critter-system.test.ts`: test 1-voxel step-up, steep-wall yaw reversal with `0.18s` cooldown (`ram`/`babushka`), wall-collision detonation (`bison`), `0.25s` arming grace + rising-edge `[Space]` guard (`ram` remote detonate, `hussar` wing deploy + flight detonate), `0.45s` owner collision grace, `y <= sizeY + 10` Hussar ceiling clamp, water drowning without detonation, armed mine triggering, 3-bison staggered spawning + cancel on owner death, and Carrier Falcon 3-point cliff-clearing climb → cruise → dive.
- [ ] **Step 2: Run targeted tests to verify they fail**
  - Run: `npm --prefix .worktrees/countryball-warfare test -- tests/sim/critter-system.test.ts tests/sim/roster-weapons.test.ts tests/sim/fog-of-war.test.ts`
- [ ] **Step 3: Implement `Types.ts`, `Weapons.ts`, `FogOfWar.ts`, and `CritterSystem.ts`**
- [ ] **Step 4: Run tests + `npx tsc --noEmit` to verify Task 1 passes**
- [ ] **Step 5: Commit Task 1 cleanly on `feat/countryball-warfare`**

---

### Task 2: `MatchEngine` Integration for All 5 Wave 2 Critters & Live Control

**Files:**
- Modify: `src/sim/game/MatchEngine.ts`
- Modify: `tests/sim/expanded-weapons.test.ts` (update crate pool count `20 → 25`)
- Create: `tests/sim/wave2-critters.test.ts`

**Interfaces:**
- Consumes: `CritterSystem`, `FogOfWar.update(..., critters)`, `WEAPONS` (`ram`, `hussar`, `babushka`, `bison`, `falcon`).
- Produces:
  - `engine.activeCritters: readonly CritterState[]`
  - `engine.getControlledCritter(): CritterState | null`
  - `engine.getCritterFocusPoint(): Vec3 | null`
  - `engine.setHomingTarget(pos)` works for BOTH `'homing'` and `'falcon'`
  - Live `ACTING` `critter_control` for `ram` & `hussar` (`turnTimer` paused, Fog scouting updated every tick, clean exit to `RESOLVING`)
  - Fire-and-forget `RESOLVING` support for `babushka`, `bison` (3 staggered), and `falcon` (no-op without lock, never wastes ammo)
  - `RESOLVING_SAFETY_TIMEOUT` clears `this.critters.clear()`.

- [ ] **Step 1: Write failing integration tests in `tests/sim/wave2-critters.test.ts` and update crate pool count in `tests/sim/expanded-weapons.test.ts`**
- [ ] **Step 2: Run targeted tests to verify they fail**
- [ ] **Step 3: Implement `CritterSystem` wiring in `src/sim/game/MatchEngine.ts`**
- [ ] **Step 4: Run `tests/sim/wave2-critters.test.ts`, `tests/sim/match-engine.test.ts`, `tests/sim/expanded-weapons.test.ts` + `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 2 cleanly on `feat/countryball-warfare`**

---

### Task 3: `CpuPlanner` Heuristics & Live Critter Control

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts`
- Modify: `tests/sim/cpu-planner.test.ts`

**Interfaces:**
- Consumes: `MatchEngine.activeTool` (`critter_control`), `engine.getControlledCritter()`, `engine.setHomingTarget()`, `WEAPONS` (`ram`, `hussar`, `babushka`, `bison`, `falcon`).
- Produces: Ammo-gated, Fog-of-War compliant AI planning for all 5 Wave 2 critters + live `tick()` steering & remote detonation for CPU-controlled `ram` and `hussar`.

- [ ] **Step 1: Write failing tests in `tests/sim/cpu-planner.test.ts`**
  - CPU remote-detonates controlled `Woolly Ram` when closing within `3.8v` of a visible enemy (away from allies).
  - CPU unfolds `Winged Hussar` wings (`age >= 0.4s`), steers toward a visible enemy via `aimDeltaYaw` / `aimDeltaPitch`, and detonates on approach.
  - CPU selects `Carrier Falcon` against a visible enemy sheltered behind a tall blocking wall (blocked straight-line LOS) when other high-arc weapons have 0 ammo.
  - CPU evaluates ground critters (`ram`/`babushka`/`bison`) safely without walking straight into immediate water.
- [ ] **Step 2: Run targeted tests to verify they fail**
- [ ] **Step 3: Implement live critter control & candidate generation in `src/sim/ai/CpuPlanner.ts`**
- [ ] **Step 4: Run `tests/sim/cpu-planner.test.ts` + `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 3 cleanly on `feat/countryball-warfare`**

---

### Task 4: 3D Critter Models, Winged Hussar Chase Cam & Synthesized Critter Audio

**Files:**
- Modify: `src/render/EffectsRenderer.ts`
- Modify: `src/render/HybridCamera.ts`
- Modify: `src/audio/SoundEngine.ts`
- Modify: `tests/render/effects-renderer.test.ts`
- Modify: `tests/render/hybrid-camera.test.ts`
- Modify: `tests/audio/sound-engine.test.ts`

**Interfaces:**
- Consumes: `MatchEngine.activeCritters`, `MatchEngine.getControlledCritter()`, `MatchEngine.getCritterFocusPoint()`, `SimEvent` (`CRITTER_HOP`, `CRITTER_WING_DEPLOY`, `CRITTER_LAUNCH`).
- Produces:
  - Stylized 3D critter models in `EffectsRenderer.critterGroup` (fog-gated, animated flapping wings on flying `hussar` & `falcon`, feather burst on `CRITTER_WING_DEPLOY`, full `.dispose()`).
  - Non-destructive `HybridCamera` Chase Cam behind flying `Winged Hussar` (checked before `fps`/`behind`/`tabletop`, `raycastVoxels` terrain pull-in) + ground controlled critter tracking + `RESOLVING` critter focus.
  - Procedural Web Audio cues in `SoundEngine` for `CRITTER_HOP`, `CRITTER_WING_DEPLOY`, and kind-specific `CRITTER_LAUNCH`.

- [ ] **Step 1: Write failing tests in `tests/render/effects-renderer.test.ts`, `tests/render/hybrid-camera.test.ts`, and `tests/audio/sound-engine.test.ts`**
- [ ] **Step 2: Run targeted tests to verify they fail**
- [ ] **Step 3: Implement `EffectsRenderer.ts`, `HybridCamera.ts`, and `SoundEngine.ts` updates**
- [ ] **Step 4: Run render & audio tests + `npx tsc --noEmit`**
- [ ] **Step 5: Commit Task 4 cleanly on `feat/countryball-warfare`**

---

### Task 5: `MatchHud`, `main.ts` Flight Steering & Falcon Beacon Wiring + Full Verification

**Files:**
- Modify: `src/ui/MatchHud.ts`
- Modify: `src/main.ts`
- Modify: `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- Consumes: `MatchEngine.activeTool` (`critter_control`), `MatchEngine.getControlledCritter()`, `MatchEngine.activeCritters`, `SimEvent` (`CRITTER_HOP`, `CRITTER_WING_DEPLOY`, `CRITTER_LAUNCH`).
- Produces: Complete playable 31-weapon Wave 2 arsenal with local-frame Hussar flight steering, Falcon lock beacon persistence during `RESOLVING`, live critter HUD banners, and Fog-of-War event gating.

- [ ] **Step 1: Update `tests/ui/ui-overlays.test.ts`** (`26 → 31` drawer items, all 5 Wave 2 critter names, live critter control banner, Falcon lock banner).
- [ ] **Step 2: Run UI tests to verify they fail**
- [ ] **Step 3: Implement `MatchHud.ts` and `main.ts` wiring**
  - Local-frame steering in `buildHumanTickInput()` when `activeTool?.kind === 'critter_control'` (`A/Left -> +2.4`, `D/Right -> -2.4`, `W/Up -> +1.9`, `S/Down -> -1.9`).
  - Add `'falcon'` to `getPlacementMode()` (`'homing'`), `setHomingBeacon` (including scanning `engine.activeCritters` during `RESOLVING`), and `MatchHud` banner.
  - Gate `CRITTER_HOP`, `CRITTER_WING_DEPLOY`, and `CRITTER_LAUNCH` in `isSimEventVisuallyRevealed()`.
- [ ] **Step 4: Run FULL test suite & production build (`npm test && npm run build`)**
- [ ] **Step 5: Live browser verification (`ARSENAL (31)`, Winged Hussar launch → wing deploy → Chase Cam + control banner, zero JS/WebGL errors)**
- [ ] **Step 6: Commit Task 5 cleanly on `feat/countryball-warfare`**
