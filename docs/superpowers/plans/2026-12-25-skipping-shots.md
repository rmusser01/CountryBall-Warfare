# Skipping Shots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Missiles and grenades fired low and fast skip up to 4 times across water, then sink.

**Architecture:** The rule lives in `stepProjectile`, which both the match and the computer players' planning already fly every shot through. A shot carries its own skip count, set at launch for the nine weapons that can skip, so bomblets, turret shells and bombs never skip.

**Tech Stack:** TypeScript, vitest, three.js, Web Audio. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-25-skipping-shots-design.md` (approved 2026-12-25; the file arrives with pull request 79).

## Global Constraints

- Skips at 30° or flatter to the water, at 18 blocks a second or faster (whole speed, at the touch).
- Keeps 85% of its forward speed and 65% of its bounce; 4 skips, then sinks.
- Skips: bazooka, mortar, homing, poland_rocket, grenade, cluster, banana, holy_grenade, mustard_gas. Nothing else.
- Fuse and wind work between skips. A skip is not a landing: retreat time starts when the shot lands, bursts or sinks.
- The aiming dots don't show skips.

## Review Focus

- Land or a ball standing at the waterline, met in the same step as the water: whichever comes first wins.
- Rising water during a skip run: the shot must not get stuck on or under the surface.
- A computer player's planned flight running out of time in mid-skip and being scored as a burst in the air.
- A grenade whose fuse ends at the water: it bursts there and is not lost.
- An online message with a nonsense skip number.

---

### Task 1: The rule

**Files:** Modify `src/sim/game/Types.ts`, `src/sim/game/Weapons.ts`, `src/sim/physics/PhysicsStepper.ts`, `src/sim/game/MatchEngine.ts`, `src/sim/ai/CpuPlanner.ts`. Test: `tests/sim/skipping-shots.test.ts`.

**Interfaces — Produces:** `ProjectileState.skips?: number` (skips so far; absent = never skips), `SKIPPING_WEAPONS: ReadonlySet<WeaponId>`, `MAX_SKIPS = 4`, `stepProjectile(...)` result gains `skipped?: boolean`, event `{ type: 'SPLASH'; pos: Vec3; skip?: number }` (1 to 4).

- [ ] Failing tests: 29° skips and 31° sinks; 18.1 skips and 17.9 sinks; speeds after a skip are 85% and 65%; 4 skips and no fifth; a shot without `skips` sinks; land just before the water is hit first; each of the nine weapons skips when fired in a real match, and molotov and sticky clay don't; bomblets don't; a skip doesn't start retreat time; the same in Side View; the computer player's planned landing point equals the real one.
- [ ] Run them, watch them fail for want of the rule.
- [ ] Implement in `stepProjectile`: when a substep goes down through `waterLevel` before it meets land or a ball, and the shot may skip, stop it on the surface and turn it up.
- [ ] Run them, and the physics, rolling, retreat and cpu-planner tests: all pass. Commit.

### Task 2: Splash, sound and online

**Files:** Modify `src/render/EffectsRenderer.ts`, `src/audio/SoundEngine.ts`, `src/net/Protocol.ts`. Test: `effects-renderer.test.ts`, `sound-engine.test.ts`, `protocol.test.ts`.

**Interfaces — Consumes:** `SPLASH.skip` from Task 1.

- [ ] Failing tests: a skip throws fewer drops than a splash; skips 1 to 4 play rising tones; the protocol takes `skip` 1 to 4 and `skips` 0 to 4 and refuses 0, 5, 1.5 and text.
- [ ] Implement; run; commit.

### Task 3: Whole check

- [ ] Typecheck, build, whole suite in four parts; play it in the real game in 3D and Side View; one fresh review; one fix pass.
