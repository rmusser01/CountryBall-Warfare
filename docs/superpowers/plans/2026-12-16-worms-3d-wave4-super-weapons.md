# Worms 3D Arsenal Port — Wave 4 (Cataclysmic & Super Weapons) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand CountryBall Warfare 3D from 36 to 42 weapons with 6 crate-only super weapons (**Marble Obelisk**, **Tectonic Tremor**, **Fallout Surge**, **Meteor Barrage**, **Orbital Laser** `TASK-1`, **500KG Bomb** `TASK-2`) and a Setup "Super Weapons" option (Rare Crates / Off / Sandbox).

**Architecture:** A new pure-TS `src/sim/game/DisasterSystem.ts` owns multi-stage timed cataclysms stepped inside `MatchEngine.stepResolving`. `applyExplosion` gains optional per-unit remaining-damage caps; `raiseWaterLevel` is extracted from sudden death and reused by Fallout Surge; crates roll super weapons at 6%. `CpuPlanner` uses supers with self-safety guards and a 2-round throttle. Renderer/camera/audio/HUD/`main.ts`/`SetupOverlay` add visuals, placement previews, a 5th drawer column, the Setup select and Fog-of-War gating.

**Tech Stack:** TypeScript, Three.js, Web Audio API, Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-worms-3d-wave4-super-weapons-design.md` (Section 5 "Review Refinements" is binding and overrides earlier sections on conflict).

## Global Constraints

- `src/sim/` stays 100% pure TypeScript (no `three`, DOM, `btoa`/`atob`, `Buffer`, Web Audio); deterministic `FIXED_DT = 1/60`; no `Math.random()` in `src/sim/`.
- No Pointer Lock in matches.
- `y = 0` bedrock is never carved; laser never carves below `max(1, floor(waterLevel) - 1)`.
- All 6 super weapons have `initialAmmo: 0`, `category: 'super'`; default `MatchConfig.superWeapons = 'crates'`; crate super roll chance `0.06`.
- Per-unit caps (Obelisk 95, Laser 85) are post-multiplier (`cap × damageMultiplier`), no `MIN_EXPLOSION_DAMAGE` floor when capped, knockback still applies.
- 500KG carve radius `10.0`; CPU never fires it within `18v` of itself or `14.3v` of an ally.
- Fog-of-War gating for all 6 new events (`EARTHQUAKE_TICK` and `NUKE_DETONATED` are island-wide and always visible); strict GPU `.dispose()`.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/sim/game/Types.ts` | `WeaponId` (+6), `WeaponCategory` `'super'`, `MatchConfig.superWeapons`, `DisasterKind`, `DisasterState`, `ProjectileState.isMeteor`, 6 new `SimEvent`s. |
| `src/sim/game/Weapons.ts` | 6 super `WeaponDef`s, `WEAPON_ORDER` (42), 5th `WEAPON_CATEGORIES` entry, `SUPER_WEAPONS` list, `createInitialTeamAmmo(superWeapons)`. |
| `src/sim/physics/Explosion.ts` | Optional `remainingDamage` per-unit cap parameter. |
| `src/sim/game/DisasterSystem.ts` *(new)* | Obelisk, earthquake, meteor barrage, orbital laser, 500KG bomb state machines; focus point; clear. |
| `src/sim/game/MatchEngine.ts` | `DisasterSystem` wiring, `raiseWaterLevel`, `fireSuperStrike`, instant supers incl. nuke, meteor projectiles, weighted crate roll, sandbox ammo, panic eyes, resolving/safety-timeout integration. |
| `src/sim/ai/CpuPlanner.ts` | Super weapon candidates + guards + 2-round throttle, `CpuCommand.triggerSuperStrike`. |
| `src/render/EffectsRenderer.ts`, `src/render/HybridCamera.ts`, `src/audio/SoundEngine.ts` | Super weapon visuals + previews, disaster focus & meteor exclusion, procedural SFX. |
| `src/ui/MatchHud.ts`, `src/ui/SetupOverlay.ts`, `src/style.css`, `src/main.ts` | 5-column drawer + crate-only tooltips + banners, Setup select, placement/CPU dispatch/shake/Fog gating. |

---

### Task 1: Types, 42-Weapon Roster, Sandbox Ammo, Explosion Caps & `DisasterSystem`

**Files:** Modify `Types.ts`, `Weapons.ts`, `Explosion.ts`; Create `DisasterSystem.ts`; Modify `tests/sim/roster-weapons.test.ts`; Create `tests/sim/disaster-system.test.ts`; plus any `tsc`-required fixture/exhaustive-switch touches (no Wave 4 gameplay in `MatchEngine` yet).

**Produces:** all types above; `SUPER_WEAPONS`; `createInitialTeamAmmo(superWeapons = 'crates')`; `applyExplosion(..., remainingDamage?)`; `DisasterSystem` with `disasters`, `start(kind, owner, target, grid, waterLevel, rng, damageMultiplier)`, `step(dt, grid, units, waterLevel, rng, damageMultiplier, callbacks)`, `hasActiveDisasters()`, `getFocusPoint(grid)`, `getDangerZones()`, `clear()`.

- [ ] Write failing tests (roster 36→42 + 5 categories; explosion caps; each disaster's phases, timings, bedrock/water-line limits, earthquake waking, 500KG clamp + swept embed, meteor land targets + count per map size).
- [ ] Run to confirm failure.
- [ ] Implement.
- [ ] Run targeted tests + `npx tsc --noEmit`.
- [ ] Commit.

### Task 2: `MatchEngine` Super Weapon Integration

**Files:** Modify `MatchEngine.ts`; Create `tests/sim/wave4-super-weapons.test.ts`; update existing crate/sudden-death tests only if required.

**Produces:** `activeDisasters`, `getDisasterFocusPoint()`, `fireSuperStrike(target): boolean`, `raiseWaterLevel(delta)`, instant `earthquake` / `meteor_barrage` / `nuke`, `isMeteor` projectile detonation (explosion + 2 embers), weighted crate roll, sandbox ammo from config, panic eyes from disaster danger zones, RESOLVING wait + safety-timeout clear.

- [ ] Write failing tests. - [ ] Confirm failure. - [ ] Implement. - [ ] Run `wave4-super-weapons`, `match-engine`, `expanded-weapons`, `wave1..3` tests + `tsc`. - [ ] Commit.

### Task 3: `CpuPlanner` Super Weapon Heuristics

**Files:** Modify `CpuPlanner.ts`, `tests/sim/cpu-planner.test.ts`.

**Produces:** `CpuCommand.triggerSuperStrike?: { target: Vec3; weaponId: 'obelisk' | 'orbital_laser' | 'bomb_500kg' }`; guarded candidates for all 6; 2-round per-team throttle; ammo-gated & Fog-compliant.

- [ ] Write failing tests. - [ ] Confirm failure. - [ ] Implement. - [ ] Run `cpu-planner` + `tsc`. - [ ] Commit.

### Task 4: Visuals, Previews, Camera Focus & Audio

**Files:** Modify `EffectsRenderer.ts`, `HybridCamera.ts`, `SoundEngine.ts` and their tests.

**Produces:** `EffectsRenderer.setSuperStrikePreview(visible, kind, target)`; disaster meshes synced from `engine.activeDisasters` (fog-gated); meteor mesh/trail; mushroom cloud / nuke flash / laser column VFX on events; `HybridCamera` disaster focus with `isMeteor` exclusion; SFX for all 6 events.

- [ ] Write failing tests. - [ ] Confirm failure. - [ ] Implement. - [ ] Run render/audio tests + `tsc`. - [ ] Commit.

### Task 5: HUD, Setup, `main.ts` Wiring, Full Verification & Backlog Closure

**Files:** Modify `MatchHud.ts`, `SetupOverlay.ts`, `style.css`, `main.ts`, `tests/ui/ui-overlays.test.ts`.

**Produces:** 5-column drawer (42 weapons), crate-only tooltips + `SUPER` tags, super-strike banners, Setup "Super Weapons" select → `MatchConfig.superWeapons`, placement mode `'super_strike'`, CPU `triggerSuperStrike` dispatch, camera shake on events, Fog gating for 6 events.

- [ ] Write failing UI tests. - [ ] Confirm failure. - [ ] Implement. - [ ] Full `npm test && npm run build`. - [ ] Browser verification in Sandbox mode (Large map). - [ ] Commit. - [ ] Mark backlog `TASK-1` / `TASK-2` Done.
