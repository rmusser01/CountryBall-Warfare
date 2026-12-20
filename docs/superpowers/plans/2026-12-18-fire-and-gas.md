# Fire & Gas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fire burns for 6 s with a splashy look. Mustard gas leaves a cloud that stays for the throw turn plus 3 more and hurts balls inside at every turn end.

**Architecture:** The sim changes live in `HazardSystem` (a pure, deterministic module) and its call sites in `MatchEngine`.
- Gas gets a turn-end counter, an ellipsoid "inside" test shared with the renderer, and its own per-tick step outside the resolve phase.
- Online play carries the new field through the protocol validator and shares the hazard-focus function.
- The render work rebuilds the pooled ember visuals and the fire-shatter effect in `EffectsRenderer`.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3 (node env).

**Spec:** `docs/superpowers/specs/2026-12-18-fire-and-gas-design.md`

## Global Constraints

- **Work location.** Work only in `/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/fire-gas`, on branch `feat/fire-gas`. Prefix every shell command with `cd <that path> && `.
  - Never touch `.worktrees/countryball-warfare` or `.worktrees/readability`.
  - Do not push. Do not run `npm run build`.
- **Pure sim.** `src/sim/` stays pure, deterministic TS: no DOM, no three, no `Math.random`. The sim steps at `FIXED_DT`.
- **Fog.** Nothing a viewer can't see is drawn, sounded or announced. TURN_END under fog stays exactly `DEATH_ANIM_SECONDS`.
- **Gas never kills.** All gas damage floors at 1 HP.
- **Values:**
  - `FIRE_EMBER_LIFETIME = 6.0` (jitter ±0.35 unchanged)
  - `GAS_CLOUD_TURN_ENDS = 4`
  - `GAS_CLOUD_TURN_DAMAGE = 5`
  - `GAS_CLOUD_VERTICAL_SCALE = 0.72`
  - `GAS_CLOUD_LIFETIME = 3.2`: now the drift/settle window, not the lifespan
- **Render.**
  - Pooled meshes are built once in the constructor. Nothing is allocated per frame for pooled fire.
  - Effects keep zero `PointLight`s.
  - Shared geometry and materials go through `this.track(...)`; a transient's own materials are disposed in `disposeResources`.
- **Commits.** Each commit message body ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Setup (controller, before Task 1).** The worktree has no `node_modules`. Run `npm ci` once; the lockfile is identical to `feat/readability`'s.
- **Load.** The machine is heavily loaded. If the full suite shows 5 s timeouts in unrelated heavy sim tests, re-run those files alone, and say so in the report.

## Review Focus

1. A frozen ball inside a cloud at turn end takes no gas damage, as with entry today. Test: Task 1.
2. A ball cured by a Health Crate while still inside a cloud is not re-poisoned by that cloud, but still takes the 5 at each turn end it is inside. Test: Task 1, in the existing wave-1 mustard test.
3. A gas damage tick on a hidden enemy produces no `UNIT_DAMAGED` or `POISON_TICK` for a viewer who can't see that ball. Test: Task 2.
4. A Napalm Strike (5 canisters at once) keeps live fire smoke puffs at or under the cap. Test: Task 4.
5. A ball at 1 HP standing in a cloud gets no damage event at turn end (no "−0" pop-ups). Test: Task 1.

---

### Task 1: Sim — 6-second fire and 3-turn gas clouds

**Files:**
- Modify: `src/sim/game/HazardSystem.ts`
- Modify: `src/sim/game/Types.ts:383-391`: `GasCloudState`
- Modify: `src/sim/game/MatchEngine.ts`:
  - `step()` phase switch (~1395);
  - `enterTurnEnd` (~757);
  - `stepHazards` (~3290);
  - `forceSettleResolving` (~3352).
- Modify: `src/sim/game/Weapons.ts:432`: the mustard gas `tip`
- Test: `tests/sim/hazard-system.test.ts`, `tests/sim/wave1-weapons.test.ts`
- Fixtures: add `turnEndsLeft: 4` to every `GasCloudState` literal that `npm run typecheck` flags (tests under `tests/net`, `tests/render`).

**Interfaces:**
- **Produces, in `HazardSystem.ts`:**
  - `export const GAS_CLOUD_TURN_ENDS = 4`
  - `export const GAS_CLOUD_TURN_DAMAGE = 5`
  - `export const GAS_CLOUD_VERTICAL_SCALE = 0.72`
  - `export function isInsideGasCloud(cloud: Pick<GasCloudState, 'pos' | 'radius'>, p: Vec3): boolean`: the ellipsoid `(dx/r)² + (dy/(0.72r))² + (dz/r)² <= 1`.
  - `export function hazardFocusPoint(embers: readonly { pos: Vec3 }[], clouds: readonly { pos: Vec3; life: number }[]): Vec3 | null`: the centroid of all embers plus clouds with `life > 0`; `null` if none.
  - `export interface GasCloudCredit { ownerTeamIndex: number; damage: number }`
  - `HazardSystem.stepGasClouds(dt, units, wind, callbacks)` becomes **public**; the signature is unchanged. `HazardSystem.step(...)` now steps **fire only**: same parameters, returns early when there are no embers.
  - `HazardSystem.settleForTimeout(): void` empties `fireEmbers`, sets `life = 0` on every cloud and keeps the clouds. It does **not** reset `nextIdCounter`, because `RemoteMatchView` interpolation tracks are keyed by id.
  - `applyTurnEndPoisonTicks(units, onTick: (unit: UnitState, damage: number, cloudCredit: GasCloudCredit | null) => void): void`
- **Produces, in `Types.ts`:** `GasCloudState.turnEndsLeft: number`.

- [ ] **Step 1: Write the failing tests** in `tests/sim/hazard-system.test.ts`.
  - `'fire embers burn about 6 s'`: `FIRE_EMBER_LIFETIME === 6`. A burst of 4 on solid ground (water far below) still has 4 embers after `Math.round(5.6 / FIXED_DT)` steps, and 0 after `Math.round(6.4 / FIXED_DT)`.
  - `'a gas cloud lasts exactly 4 turn ends and hurts balls inside at each'`:
    - setup: cloud at (40,11,40), `inside` unpoisoned at 100 HP, `outside` at (80,11,80);
    - after each of 4 `applyTurnEndPoisonTicks` calls, `inside.hp` is 95, 90, 85, 80, and `gasClouds.length` is 3, 2, 1, 0 (counted by `turnEndsLeft` reaching 0);
    - a 5th call changes nothing; `outside.hp` stays 100;
    - `onTick` receives `{ ownerTeamIndex: 1, damage: 5 }` as `cloudCredit`.
  - `'a poisoned ball inside a cloud gets one combined tick, floored at 1 HP'`:
    - a poisoned ball at 100 HP inside gets exactly one `onTick` call, with damage 10;
    - at 4 HP it gets one call with damage 3 and ends at 1 HP, with `cloudCredit.damage === 3`;
    - at 1 HP, `onTick` is not called.
  - `'overlapping clouds do not stack'`: two clouds at the same spot plus an unpoisoned ball inside give damage 5, credited to the older cloud's owner.
  - `'a frozen ball inside a cloud takes no turn-end damage'`.
  - `'isInsideGasCloud matches the drawn ellipsoid'`:
    - with `r = GAS_CLOUD_RADIUS`, (0, 0.72r − 0.1, 0) is inside and (0, 0.72r + 0.1, 0) is outside;
    - (r − 0.1, 0, 0) is inside and (r + 0.1, 0, 0) is outside (offsets from the cloud center).
  - `'a cloud drifts only while settling and then stays, without counting as active'`:
    - with wind (10, 0), `pos.x` grows during the first `GAS_CLOUD_LIFETIME`;
    - after `Math.round(4 / FIXED_DT)` steps the cloud is still there, `pos.x` no longer changes over 60 more steps, `hasActiveHazards() === false`, and `getFocusCentroid() === null`.
  - Update `'applies gas cloud poison only once per unit per cloud…'`:
    - `onGasPoison` is now called with amount `0` for all three units, and no `hp` changes;
    - it calls `hs.stepGasClouds(...)` instead of `hs.step(...)`, as must any other gas test that used `hs.step`.
  - `'settleForTimeout puts fire out but keeps clouds'`: after a burst and a cloud, `settleForTimeout()` leaves 0 embers and 1 cloud with `life === 0` and `turnEndsLeft` unchanged. The next spawned cloud's id differs from the first's.
  - Existing tests that 6 s fire or the new callback break:
    - `'applies gravity and wind… expires cleanly'` (~181-216): step 6.5 s in total before expecting 0 embers;
    - the `applyTurnEndPoisonTicks` test (~476-477): `toHaveBeenCalledWith(normal, 5)` becomes `toHaveBeenCalledWith(normal, 5, null)`.

- [ ] **Step 2: Run** `npx vitest run tests/sim/hazard-system.test.ts`. Expected: the new tests FAIL (missing exports or wrong values).

- [ ] **Step 3: Implement in `HazardSystem.ts`.**
  - `FIRE_EMBER_LIFETIME = 6.0`.
  - `spawnGasCloud` sets `turnEndsLeft: GAS_CLOUD_TURN_ENDS`.
  - `stepGasClouds`:
    - `life = Math.max(0, life - dt)`; drift only while `life > 0`; never remove a cloud by `life`;
    - "inside" uses `isInsideGasCloud`;
    - entry calls `onGasPoison(unit, 0, …)`: status only, so a ball walking in on its own turn keeps its turn.
  - `hasActiveHazards()`: embers exist, or any cloud has `life > 0`.
  - `getFocusCentroid()` returns `hazardFocusPoint(this.fireEmbers, this.gasClouds)`.
  - `applyTurnEndPoisonTicks`:
    - per alive, unfrozen unit: requested = `(poisoned ? POISON_TICK_DAMAGE : 0) + (inside any cloud ? GAS_CLOUD_TURN_DAMAGE : 0)`;
    - `damage = min(requested, hp - 1)`;
    - if `damage > 0`: subtract it, set `hurtTimer`, and call `onTick` once with `cloudCredit = { owner of the first cloud containing it, min(GAS_CLOUD_TURN_DAMAGE, damage) }`, or `null` when it is in no cloud;
    - then decrement every cloud's `turnEndsLeft` and drop the clouds at 0.

- [ ] **Step 4: Engine wiring in `MatchEngine.ts`.**
  - `stepHazards` (fire only now) keeps its early return, now on `this.hazards.fireEmbers.length === 0`. Its two callers (`stepResolving`, `stepCritterControl`) are unchanged.
  - In `step()`, right **after** the phase switch, call `this.hazards.stepGasClouds(dt, this.units, this.wind, <callbacks>)` once per tick in every phase. Hoist the callbacks object `stepHazards` builds into one private method, shared by both, so they are not duplicated. The one-tick lag at resolve end is fine.
  - `forceSettleResolving`: replace `this.hazards.clear()` with `this.hazards.settleForTimeout()`. Otherwise the 15 s safety timeout would wipe clouds that still have turns left.
  - In `enterTurnEnd`'s `onTick`, add `cloudCredit.damage` to `this.stats.totalDamageByTeam[owner]` when `owner >= 0`, owner is in range, and `owner !== unit.teamIndex`. The events emitted are unchanged.
  - Mustard gas `tip`: `'Bouncing gas canister ([G] 1–5s fuse). Cloud lingers 3 turns: poisons anyone who enters, -5 HP to anyone inside at each turn end.'`

- [ ] **Step 5: Engine tests in `tests/sim/wave1-weapons.test.ts`.**
  - Update `'bounces, releases gas cloud…'`. These assertions stay as they are:
    - `enemy.hp === 90` after the throw turn (now cloud 5 plus poison 5, both at turn end);
    - the floor at 1 HP;
    - the Health Crate cure.
  - In that same test, add:
    - `engine.stats.totalDamageByTeam[thrower team] === 5` after the first turn end;
    - after the cure, `enemy.poisoned` stays false for the rest of the test (the same cloud never re-poisons);
    - before the final `skipTurn`, move `enemy.pos` 20 voxels away from the cloud, so "no poison tick after cure" stays a poison-only check.
    - narrow its in-loop assertion `expect(engine.getHazardFocusPoint()).not.toBeNull()` to run only while a cloud has `life > 0`. A settled cloud no longer counts toward focus, and resolve can outlast the settle while balls are still moving.
  - Molotov engine test (~397): raise its RESOLVING step cap from 420 to 600 (6 s fire leaves resolve at about step 408).
  - Next to the resolve-timeout test (~771): push a settled cloud (`life: 0`, `turnEndsLeft: 3`) before forcing the timeout, and assert it is still there afterwards.
  - New test `'a settled gas cloud never stalls the resolve phase'`: after the release, the phase leaves `RESOLVING` within `Math.round(6 / FIXED_DT)` steps while `engine.gasClouds.length === 1`.
  - New test `'walking into a cloud on your own turn poisons without ending the turn'`:
    - in `ACTING`, spawn a cloud on the active ball via `(engine as unknown as { hazards: HazardSystem }).hazards.spawnGasCloud(active.pos, 1)`;
    - after one `engine.step(IDLE, FIXED_DT)`: `active.poisoned === true`, its HP is unchanged, and `engine.phase === 'ACTING'`.

- [ ] **Step 6: Run** `npx vitest run tests/sim/hazard-system.test.ts tests/sim/wave1-weapons.test.ts`, then `npm run typecheck` (fix the flagged fixtures). Expected: PASS, and typecheck clean.

- [ ] **Step 7: Commit** with `feat(sim): 6-second fire; gas clouds linger 3 turns and hurt balls inside at turn end`.

### Task 2: Online — protocol field and shared hazard focus

**Files:**
- Modify: `src/net/Protocol.ts:1014-1025`: `validateGasCloudState`
- Modify: `src/net/RemoteMatchView.ts:445-465`: `getHazardFocusPoint`
- Test: `tests/net/protocol.test.ts`, `tests/net/remote-match-view.test.ts`, `tests/net/fog-filter.test.ts`

**Interfaces:**
- Consumes: from Task 1, `hazardFocusPoint`, `GAS_CLOUD_TURN_ENDS` and `GasCloudState.turnEndsLeft`.

- [ ] **Step 1: Write the failing tests.**
  - Protocol: `'accepts a gas cloud with turnEndsLeft and rejects one without'`.
    - Build a `match_tick` with `makeSnapshot({ gasClouds: [cloud] })`, where `cloud` has `turnEndsLeft: 3`; `parseServerMessage(JSON.stringify(msg)).ok === true`.
    - The same message with `turnEndsLeft` deleted gives `ok === false`, and so does `turnEndsLeft: 9`.
  - Remote view: `'hazard focus ignores settled gas clouds'`. A snapshot with one settled cloud (`life: 0`) and no embers gives `getHazardFocusPoint() === null`. Adding one ember at x=17 gives `focus.x` = 17.
  - FogFilter: `'turn-end gas damage on a hidden enemy is filtered out'`.
    - Fog on; an enemy ball outside the viewer's vision.
    - `filterTeamEvents` drops both `{ type: 'UNIT_DAMAGED', unitId: enemy, source: 'poison', damage: 5, killed: false }` and `{ type: 'POISON_TICK', unitId: enemy, amount: 5 }` for the viewer.
    - Both are kept for the enemy's own team.
    - Use the file's existing setup helpers.

- [ ] **Step 2: Run** `npx vitest run tests/net`. Expected: the protocol and remote-view tests FAIL. The fog test may already pass, since it pins existing filtering. If it passes, say so in the report.

- [ ] **Step 3: Implement.**
  - Add `isIntInRange(raw.turnEndsLeft, 0, GAS_CLOUD_TURN_ENDS)` to `validateGasCloudState`.
  - `RemoteMatchView.getHazardFocusPoint()` returns `hazardFocusPoint(this.fireEmbers, this.gasClouds)`.

- [ ] **Step 4: Run** `npx vitest run tests/net && npm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit** with `feat(net): carry gas cloud turns online; camera ignores settled clouds`.

### Task 3: Render — gas cloud shape and turns-left fade

**Files:**
- Modify: `src/render/EffectsRenderer.ts:911-934`: the gas half of `syncHazards`
- Test: `tests/render/effects-renderer.test.ts`

**Interfaces:**
- Consumes: from Task 1, `GAS_CLOUD_VERTICAL_SCALE` and `GAS_CLOUD_TURN_ENDS`.
- Produces: `export function gasCloudOpacityScale(turnEndsLeft: number): number`, which returns 1, 0.8, 0.6, 0.4 for 4, 3, 2, 1, clamps outside that range and returns 1 for a non-finite input.

- [ ] **Step 1: Write the failing tests.**
  - `'gas cloud opacity steps down with turns left'`: checks the four values above.
  - `'a settled gas cloud stays visible and is drawn as the damage ellipsoid'`:
    - a cloud with `life: 0`, `turnEndsLeft: 2` and `radius: 5.5`;
    - after `syncEntities(engine, 1, false, null)`, the pooled `gas-cloud-*` group is visible;
    - `scale.y / scale.x` ≈ `GAS_CLOUD_VERTICAL_SCALE` (to 3 places);
    - the inner material opacity is ≈ `0.36 * 0.6`;
    - the group contains one `gas-cloud-shell` mesh at the origin with scale 1, so the drawn outline is exactly the damage ellipsoid. The existing lobes don't fill it: they span −0.39r…+0.65r vertically and 0.63–1.06r across.
  - The existing fog-gating test's gas fixtures (~671-697) are cast through `unknown`, so typecheck won't flag them. Add `turnEndsLeft: 4` to them by hand.

- [ ] **Step 2: Run** `npx vitest run tests/render/effects-renderer.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Replace the `lifeFrac` fade with `gasCloudOpacityScale(cloud.turnEndsLeft)`.
  - Use `GAS_CLOUD_VERTICAL_SCALE` for the y scale instead of the literal 0.72.
  - Keep the pulse and the rotation, but take their phase from the cloud's id (a small string hash), not the pool index `i`. Otherwise the remaining clouds visibly jump when one is removed.
  - Add the `gas-cloud-shell` lobe to each pooled cloud: radius 1.0 at the origin, on one shared tracked material (`#84cc16`, about 0.12 base opacity, also scaled by `gasCloudOpacityScale`).

- [ ] **Step 4: Run** the same file. Expected: PASS.

- [ ] **Step 5: Commit** with `feat(fx): gas cloud thins each turn and matches its damage shape`.

### Task 4: Render — splashy fire

**Files:**
- Modify: `src/render/EffectsRenderer.ts`:
  - the ember pool construction (~495-512);
  - the ember half of `syncHazards` (~888-909);
  - `spawnFireShatterVfx` (~3079-3137).
- Test: `tests/render/effects-renderer.test.ts`

**Interfaces:**
- Consumes: `FIRE_EMBER_LIFETIME` (Task 1).
- Produces:
  - `export const FIRE_SMOLDER_SECONDS = 1.0`
  - `export const MAX_FIRE_SMOKE_PUFFS = 24`
  - Smoke spawning uses the `dt` last passed to `update(dt)`, clamped to 0.1 s, not `time` deltas. A pause (`update(0)`) spawns nothing, and the first sync after `clear()` or a reconnect doesn't spawn a burst. `clear()` resets the fire trackers.
  - `export function emberLook(life: number, time: number, index: number): { flameScale: number; glowOpacity: number; smoldering: boolean }`

- [ ] **Step 1: Write the failing tests.**
  - `'emberLook burns, then smolders out in the last second'`:
    - `emberLook(4, t, 0).smoldering === false` and `flameScale > 0.3`;
    - `emberLook(0.5, t, 0).smoldering === true`, with a `flameScale` below the life-4 value;
    - `emberLook(0, t, 0).flameScale === 0`;
    - all values are finite for `t` in [0, 10].
  - `'each pooled ember draws 3 flame layers and a ground glow'`: one visible ember gives a `fire-ember-0` group whose children include 3 named `fire-flame-layer` and 1 named `fire-ground-glow`.
  - `'fire shatter throws a fireball, 10–16 droplets, a smoke plume and a ring, then cleans up'`:
    - after `handleEvents([{ type: 'FIRE_SHATTER', pos, count: 6 }])`, the vfx group holds 1 `fire-shatter-flash` (the fireball keeps this name), 10 `fire-shatter-droplet`, 3 `fire-shatter-smoke` and 1 `fire-shatter-ring`;
    - with `count: 30` there are 16 droplets;
    - after `fx.update(0.1)` × 40, none remain.
  - `'fire smoke stays under the cap and never comes from fog-hidden fire'`:
    - 36 visible embers over 120 frames, each frame `fx.update(1/60)` then `syncEntities` with time += 1/60: at most `MAX_FIRE_SMOKE_PUFFS` `fire-smoke-puff` objects are ever live, and puffs come from more than 10 distinct embers (the start index rotates each frame);
    - with `fx.update(0)` each frame (paused), no puffs spawn;
    - the same with all embers hidden under fog (viewer 0, embers at (96,16,96)): zero puffs.
  - Keep the existing fog-gating test green. It counts `fire-ember-*` by name and `visible`, so the pool entry must be a group with that name.

- [ ] **Step 2: Run** `npx vitest run tests/render/effects-renderer.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the ember pool.**
  - Each entry is a `THREE.Group` named `fire-ember-${i}`. It holds:
    - 3 `fire-flame-layer` meshes on one tracked shared `ConeGeometry`: yellow core `#fff3b0`, orange body `#ff9f1c` and red tip `#e63946`;
    - 1 `fire-ground-glow` disc on a tracked shared `CircleGeometry`, laid flat.
  - Materials are **shared** across all embers: 3 layer materials, 1 glow (`#ff6b00`) and 1 smolder glow (`#7f1d1d`), all additive, `transparent`, `depthWrite: false`, and tracked. Flicker and fade are done by scale only, and a smoldering glow mesh swaps to the smolder material.
  - `syncHazards` applies `emberLook` per ember:
    - layers flicker on different phases and are scaled by `flameScale`;
    - while smoldering, the glow mesh uses the smolder material;
    - keep the max layer height around 1.2 voxels, so a camera inside the fire doesn't fill the screen.

- [ ] **Step 4: Implement smoke and sparks.**
  - **Puffs and sparks.**
    - In `syncHazards`, only for embers that pass the existing fog check, spawn `fire-smoke-puff` transients (dark grey, rising and expanding, about 1.2 s) and occasional sparks.
    - The rate is about 3 per second per ember, using the time since the last sync. `Math.random` is fine here.
  - **Cap.** Keep a live-puff counter that `disposeResources` decrements, and spawn nothing while it is at `MAX_FIRE_SMOKE_PUFFS`.
  - **Spread.** Rotate the ember index that spawning starts from each frame, so the cap doesn't always favour low-index embers.
  - No separate "final puff": smoldering embers keep spawning smoke, and that covers the burn-out.

- [ ] **Step 5: Implement `spawnFireShatterVfx`.**
  - **Fireball.** `fire-shatter-flash`: it grows from 0.6 to about 3 and blends from orange to dark grey over 0.6 s.
  - **Droplets.**
    - `clamp(count, 10, 16)` meshes named `fire-shatter-droplet`, flying in gravity arcs.
    - Each is stretched along its velocity as a short trail, over about 0.7 s.
  - **Smoke.** 3 `fire-shatter-smoke` puffs that rise and expand over at most 1.8 s.
    - The existing test (~767/786-789) expects every transient gone 2.0 s after a shatter.
    - 3 rather than 5 because all 5 Napalm canisters shatter on the same tick, each next to an explosion effect, and `MAX_TRANSIENT_EFFECTS` (220) would start evicting the new fireballs.
  - **Ring.** One `fire-shatter-ring` on `shockwaveRingGeo`, orange, about 0.4 s.
  - All of these go through `addTransient`, with their materials disposed in `disposeResources`.

- [ ] **Step 6: Run** `npx vitest run tests/render && npm run typecheck`. Expected: PASS.

- [ ] **Step 7: Commit** with `feat(fx): splashy fire — fireball, droplets, layered flames, smoke and smolder`.

### Task 5: Full check

- [ ] **Step 1: Run** `npx vitest run && npm run typecheck`. Expected: every test passes and typecheck is clean. No commit unless something needed fixing.
