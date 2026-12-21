# Piece 8a — Gameplay & Visuals Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close five backlog follow-ups:
- the Tabletop camera keeps your ball in sight, plus PR #12's two minors;
- fire and gas edge cases;
- radar polish;
- readability limits: graves, damage pop-ups and nameplates;
- the ten new countries in the 3rd- and 4th-team presets, in local setup and in the online lobby.

**Architecture:** Almost everything is render-side and covered by pure or node-testable helpers. There are two sim changes:
- the radar keeps its charge on an empty scan;
- damage events and stats count only the HP actually lost.

Both run unchanged on the authoritative server. They reach online clients through the existing snapshot and event paths, with no protocol change.

**Tech Stack:** Vite 6, TypeScript, three.js 0.174, vitest 3 (node env, `FakeElement` DOM fakes), Node `ws` server.

**Spec:** backlog TASK-6, TASK-8, TASK-9, TASK-10 and TASK-14, plus owner decisions 2A and 3A (recorded in the TASK-9 and TASK-14 implementation notes), and the owner's plan answers of 2026-12-20:
- **1A:** five-ball presets.
- **2A:** the online lobby's 3rd and 4th teams use the same presets.
- **3A:** end-screen damage stats count only HP actually lost.

**Base:** main `ad138c9`, which adds organic and country-shaped maps (TASK-17) on top of #14 and #16. Line numbers are approximate; find the named code.

## Global Constraints
- **Working area:** work only in `/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/piece-8`, on branch `feat/piece-8a`.
- **Git and servers:** never run `git stash`. Subagents start no servers. Only the controller does (Task 9), on port 8791, never 8787.
- **Sim:** `src/sim` stays pure and deterministic. It uses the seeded `rng` only: no `Math.random`, DOM or three.js. The server stays authoritative.
- **Online:** each task says whether its change is render-only, or how it reaches clients through the server → `FogFilter` → `RemoteMatchView` path.
- **User text:** user-facing text is set with `textContent` only.
- **Additions:** no new dependencies and no new source files.
- **Ponytail:** the smallest working diff. A deliberate shortcut gets a `ponytail:` comment naming its ceiling.
- **TDD:** write the failing test, watch it fail, implement, watch it pass.
- **Test runs:**
  - Every task runs `npx vitest run <files> --testTimeout=60000` plus `npm run typecheck`.
  - Tasks 3 and 6 change sim behaviour, so they also run `npx vitest run tests/sim tests/net tests/server --testTimeout=60000`.
  - Task 8 runs the full suite.
- **Commits:** conventional messages ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Order:** tasks run one at a time, in order. Shared files are flagged in each task:
  - `src/main.ts`: Tasks 4, 5 and 6.
  - `src/sim/game/MatchEngine.ts`: Tasks 3 and 6.
  - `tests/ui/ui-overlays.test.ts`: Tasks 1 and 6.
  - `src/render/HybridCamera.ts`: Tasks 7 and 8.

## Review Focus
1. **Ball under a roof or in a tunnel.** No pitch clears the view, so the camera must not swing up. The existing roof cutaway handles it. Pinned by the Task 8 test `does not raise for a ball under a roof`.
2. **Hot-seat with fog and three teams.** A grave seen by team 0 stays hidden for teams 1 and 2 until each sees its spot, and stays visible for team 0. Pinned by the Task 4 test `a grave shows only to teams that have seen its spot`.
3. **Online clients.**
   - An empty radar scan must survive snapshot validation and reach only the active team. Otherwise "No hidden enemies" never shows online. Pinned by Task 6's protocol and fog-filter guards.
   - The damage cap is sim-side, and the server forwards `UNIT_DAMAGED` unchanged. Pinned by the Task 3 engine test.
4. **Large map at max zoom in a short window.** The nameplate stays at least 40 px tall at distance 270 in a 600 px viewport. Pinned by the Task 5 test `is never shorter than 40 px`.
5. **Ember on a lip over water.** Lip flames show only when the perched ball would be above water. Pinned by the Task 2 test `lip flames respect the water`.

## Rulings

**R1 — TASK-6 line of sight: raise the orbit pitch.**
- **Decided:**
  - Each frame, find the smallest extra pitch, in steps of `SIGHT_PITCH_STEP = 0.1` rad from the user's pitch up to `MAX_PITCH` (1.38), at which a `raycastVoxels` ray reaches the unshaken eye unblocked.
    - The eye is the ball's own orbit eye: ball + the orbit offsets at the current yaw, pitch and distance. It is not the eased `target`, so the turn-change pan (TURN_INTRO) doesn't flicker the lift.
    - The ray runs from the ball top, `pos.y + SIGHT_BALL_TOP` (1.0), to the eye.
  - The extra pitch eases in like `orbitLift`: 12/s up, 4/s down.
  - It is 0 when no pitch clears; roofs are left to the existing cutaway.
  - The search and the easing run only in the Tabletop branch, just before its `applyOrbitTransform` call. There, `want` is the search result while following (`activeVisibleToViewer && active && !userControlledThisTurn`), and 0 otherwise.
    - The action and critter cams don't touch `sightLift`. They hold the current lift, so the view doesn't bob down on every shot and back up in RETREAT.
    - A ball hidden in fog never moves the camera, so nothing leaks, and a pan is respected.
  - `applyOrbitTransform` always uses `min(MAX_PITCH, pitch + sightLift)` and gets no new parameter, so the editor path is unchanged. `orbitLift` still runs afterwards, on the raised eye.
- **Why:**
  - Distance (user zoom), yaw and target stay untouched, so follow-after-rotate is unchanged.
  - The search depends only on the target, the view and the voxels, never on its own eased output, so a resting ball cannot jitter.
  - It reuses `raycastVoxels`.
- **Rejected:**
  - Folding a Y lift into `wantLift`: a one-line diff, but it zooms out (fighting the zoom) and tops out near 43° at max zoom.
  - Pulling the eye in, Behind-style: it overrides the zoom and pops.
  - A shader cutaway along the sight line: GPU-only, untestable in node, and the existing cylinder covers only 10.5 around the ball.

**R2 — TASK-6 minors.**
- **Decided:**
  - Re-follow once the ball is more than `FOLLOW_REENGAGE_DIST = 0.25` from where it stood when you panned (`panAnchor`).
  - This check runs in the per-frame turn-tracking block, which runs in every mode.
  - `pan()` and `panWorld()` reset the anchor.
- **Why:** this is the backlog's own suggestion. It is independent of refresh rate and counts slow movers. It also fixes AC #3, because the refresh is no longer Tabletop-only.
- **Rejected:** a dt-scaled speed threshold. It still misses movers slower than the threshold, and AC #3 would need its own fix.

**R3 — TASK-8 values.**
- **Lip:**
  - **Decided:** when the spot's own column has no ground within 3 blocks below the ember's level (any drop of 3 or more, so 4+ is included), draw the flame at the nearest point of the top face of the block the ball would perch on. Its y is that top, or the water surface if higher.
- **Walls:**
  - **Decided:** `ballRestY` scans from `topBlockY + 1` instead of `topBlockY`, so a wall's second block counts.
  - **Effect:** flames stop exactly at `UNIT_COLLISION_RADIUS` (1.2) from walls 2 or more blocks high, instead of about 0.9–1.0.
- **Gas:**
  - **Decided:**
    - Each puff gets a drift timer equal to `cloud.life` at spawn.
    - While the timer runs, the puff moves with the undamped `wind × GAS_WIND_DRIFT_FACTOR` (0.12).
    - The ±0.12 jitter keeps its 0.3/s drag.
  - **Effect:** drift overshoot after the cloud stops goes from up to 0.26 (measured) to 0. Leftover jitter travel is at most about 0.23 over a puff's 2.8 s life (≤ 0.104 in the first second), inside the unchanged `GAS_HAZE_INSET` (1.5).
  - **Accepted:** lip samples clamp to the edge, so up to a third of the flame samples sit on a one-voxel strip. If the browser check shows a wall of fire, jitter the lip point inward by up to 0.3.
  - **Rejected:** raising `GAS_HAZE_INSET`. It shrinks the haze for all 4 turns to fix a 1 s glitch, and it doesn't bound a wind-10 overshoot (about 0.8).

**R4 — TASK-9 #1 (owner 2A).**
- **Decided:**
  - The sim stores the empty scan, which locks radar for the rest of the turn like any used free action.
  - It skips `ammo.radar--` only when `pings.length === 0`.
  - `WEAPON_FIRED` and `BUFF_ACTIVATED` still fire.
  - The hint comes from `visibleRadarScan(...)?.pings.length === 0` in `RadarOverlay`. That gives hot-seat and CPU gating and online delivery for free, since the snapshot already carries `radarScan` to the active team only.
- **Rejected:**
  - A new `RADAR_EMPTY` event: protocol, validator and filter work for the same information.
  - Not storing the scan: radar could be spammed, and the UI would have nothing to show.

**R5 — TASK-9 #2.**
- **Decided:**
  - Read the `getBoundingClientRect()` of MatchHud's six corner containers through `MatchHud.panelRects()`, only on frames where an arrow shows.
  - After `spreadAlongEdge`, push each arrow perpendicular to its edge, past any panel its 56×68 px box overlaps. Repeat up to `panels.length` times, and keep the box on screen.
- **Why:** panels change size. The team panel can be up to `100vh − 200` tall, and there are also the arsenal drawer and the controls legend.
- **Rejected:** a fixed inset. The left side would need about 260 px.
- **Cost:** `matchHud.update` writes the DOM and `panelRects()` then reads it, forcing one reflow per frame for the rest of a turn after a scan. It gets a `ponytail:` comment: cache the rects every N frames if it ever profiles hot.

**R6 — TASK-10 #1.**
- **Decided:** each grave keeps the set of viewer teams that have seen its spot. It is visible when the viewer is `null` or is in the set.
  - The set starts with the team that was viewing when the grave was added, because every `add` call runs only after that viewer saw the death (your own team's deaths always show). Without this, a lone ball's grave would vanish for its own team, since dead balls give no vision, and the ghost would thud from nothing.
  - **Accepted:** a knocked grave keeps its set, so a team that saw the old spot sees it at the new one.
- **Rejected:** rebuilding graves when the viewer changes. That loses graves a team saw earlier.

**R7 — TASK-10 #2.**
- **Decided:** cap damage in the sim at the three places HP drops: `applyDirectDamage`, `applyExplosion`, and fall damage in `stepUnitMovement`.
  - The event and the stats use the same capped number.
  - Online clients get the identical value, because the server runs this engine and forwards `UNIT_DAMAGED`.
  - **Side effect:** the end screen's total damage and biggest hit no longer count overkill. The owner accepted this (answer 3A).
- **Rejected:**
  - A render-side cap from the nameplate's last HP: stale under fog, and different per client.
  - An event-only cap: it needs two damage values threaded through `recordDamageOutcome`.

**R8 — TASK-10 #3.**
- **Decided:** "readable" means the nameplate is never shorter than `NAMEPLATE_MIN_PX = 40` CSS px on screen. That makes the name about 11.7 px and the HP digits about 10.8 px, at any zoom, map size or window height.
  - Up close, the plate keeps its 4.8×1.8 world size.
  - The scale is `k = max(1, 40·2d·tan(fov/2) / (max(1, viewportPx)·1.8))`.
  - The sprite is anchored at its bottom (`center (0.5, 0)`), so it grows upward, away from the ball.
  - **Accepted:** zoomed out, plates of balls closer than about 12 units overlap, and above k ≈ 1.2 a speech bubble (HTML, on top) covers the plate's top.
- **Rejected:**
  - `sizeAttenuation: false`: a constant pixel size, which loses the world scale up close.
  - HTML labels: a new DOM layer per ball.

**R9 — TASK-14 composition.**
- **Decided:**

  | Preset | Countries |
  |---|---|
  | 3rd team, `Coalition` | spain, netherlands, switzerland, greece, turkey |
  | 4th team, `Entente` | mexico, egypt, india, australia, south_korea |

- **Why:**
  - `MAX_TEAMS` is 4 in both Setup and Lobby, so only two presets can be reached, and five each is the minimum that features all ten.
  - 5 ≤ `teamSizeCap(4)` = 6.
  - Default totals are 13 balls with 3 teams and 18 with 4, both ≤ 24.
  - The third template (`Alliance`) is deleted because it can't be reached.
  - **Side effect:** 4 teams on a Small map now show the crowding warning (18 > 16).
- **Owner answers:**
  - **1A:** five per preset, accepting the Small-map crowding warning with 4 teams.
  - **2A:** the online lobby's default slots 3 and 4 (`server/GameRoom.ts` `DEFAULT_TEAM_NATIONS`) get the same two lists. The server keeps its own team names (Gold Squad, Teal Squad).
- **Shared list:** both places read one list, `EXTRA_TEAM_NATIONS` in `src/sim/game/TeamRules.ts`, so local and online can't drift.
- **Rejected:**
  - Four per preset: balanced with Quick Play and no warning, but only 8 of the 10 appear.
  - Keeping the old nations: this either exceeds 6 or drops new ones.

## File Structure

**Source files modified:**
- `src/ui/SetupOverlay.ts`
- `src/ui/RadarOverlay.ts`
- `src/ui/MatchHud.ts`
- `src/style.css`
- `src/render/HazardParticles.ts`
- `src/render/GraveField.ts`
- `src/render/NameplateSprite.ts`
- `src/render/HybridCamera.ts`
- `src/sim/game/MatchEngine.ts`
- `src/sim/physics/Explosion.ts`
- `src/sim/physics/PhysicsStepper.ts`
- `src/main.ts`
- `src/sim/game/TeamRules.ts`
- `server/GameRoom.ts`

**Test files modified:**
- `tests/ui/ui-overlays.test.ts`
- `tests/ui/radar-overlay.test.ts`
- `tests/render/hazard-particles.test.ts`
- `tests/render/grave-field.test.ts`
- `tests/render/nameplate-layout.test.ts`
- `tests/render/hybrid-camera.test.ts`
- `tests/sim/radar.test.ts`
- `tests/sim/wave4-super-weapons.test.ts`
- `tests/sim/physics.test.ts`
- `tests/net/protocol.test.ts`
- `tests/net/fog-filter.test.ts`
- `tests/server/game-room-countries.test.ts`

No files are created.

## Tasks

### Task 1: New countries in the 3rd- and 4th-team presets, local and online (TASK-14)

**Files:**
- Modify:
  - `src/sim/game/TeamRules.ts`: a new export.
  - `src/ui/SetupOverlay.ts:139-143` (`EXTRA_TEAM_TEMPLATES`).
  - `server/GameRoom.ts:61-66` (`DEFAULT_TEAM_NATIONS` rows 2 and 3).
- Test:
  - `tests/ui/ui-overlays.test.ts`. The `team identity` describe is at about line 670, the crowding test at about 766, and a stale comment in the Quick Play test at about 350.
  - `tests/server/game-room-countries.test.ts`.
- Quick Play (`createQuickPlayTeams`) is unchanged.
- Online: the server's default slots change, and they reach clients in `room_state` as today.

**Interfaces:**
- Consumes: `teamSizeCap` and `MAX_TOTAL_BALLS` from `src/sim/game/TeamRules.ts`.
- Produces:
  - In `TeamRules.ts`: `export const EXTRA_TEAM_NATIONS: readonly (readonly string[])[] = [['spain', 'netherlands', 'switzerland', 'greece', 'turkey'], ['mexico', 'egypt', 'india', 'australia', 'south_korea']];`
  - `EXTRA_TEAM_TEMPLATES` becomes `[{ name: 'Coalition', nations: [...EXTRA_TEAM_NATIONS[0]] }, { name: 'Entente', nations: [...EXTRA_TEAM_NATIONS[1]] }]`.
  - `DEFAULT_TEAM_NATIONS` keeps rows 0 and 1 and uses `EXTRA_TEAM_NATIONS[0]` and `[1]` for rows 2 and 3.

- [ ] **Step 1: Failing test.** Add this test inside `describe('team identity')`, importing `teamSizeCap` and `MAX_TOTAL_BALLS` from `../../src/sim/game/TeamRules`:
```ts
it('3rd and 4th team presets field the ten new countries within the caps', () => {
  const { parent, setup } = mk();
  add(parent); add(parent);
  const t = setup.getCurrentConfig().teams;
  expect(t[2]).toMatchObject({ name: 'Coalition', nations: ['spain', 'netherlands', 'switzerland', 'greece', 'turkey'] });
  expect(t[3]).toMatchObject({ name: 'Entente', nations: ['mexico', 'egypt', 'india', 'australia', 'south_korea'] });
  expect(t.every((team) => team.nations.length <= teamSizeCap(4))).toBe(true);
  expect(t.reduce((s, team) => s + team.nations.length, 0)).toBeLessThanOrEqual(MAX_TOTAL_BALLS);
});
```
  In `game-room-countries.test.ts`, using the file's existing `setup(second, slots)` helper:
```ts
it('lobby teams 3 and 4 default to the new-country presets (owner 2A)', () => {
  const { room, state } = setup('cpu', 4);
  expect(state().teamSlots[2].nations).toEqual(['spain', 'netherlands', 'switzerland', 'greece', 'turkey']);
  expect(state().teamSlots[3].nations).toEqual(['mexico', 'egypt', 'india', 'australia', 'south_korea']);
  expect(state().teamSlots[0].nations).toEqual(['poland', 'usa', 'uk']);
  room.close();
});
```
- [ ] **Step 2: Run it.** Run `npx vitest run tests/ui/ui-overlays.test.ts tests/server/game-room-countries.test.ts --testTimeout=60000`. Expected failures:
  - `t[2].nations` is `['france','japan','kazakhstan']`;
  - the lobby's slot 2 is `['italy','brazil','canada']`.

  Also add to `team identity`:
```ts
it('adding a team after removing Coalition brings Coalition back, not a second Entente', () => {
  const { parent, setup } = mk();
  add(parent); add(parent);
  removeTeam(parent, 2); // the test file's existing remove helper; use the Coalition card's remove button if it has none
  add(parent);
  expect(setup.getCurrentConfig().teams.map((t) => t.name).slice(2).sort()).toEqual(['Coalition', 'Entente']);
});
```
- [ ] **Step 3: Implement.**
  - Add `EXTRA_TEAM_NATIONS` to `TeamRules.ts`.
  - Point `EXTRA_TEAM_TEMPLATES` and `DEFAULT_TEAM_NATIONS` rows 2 and 3 at it, per the Interfaces block.
  - In `addTeam` (about line 936), replace the modulo pick with the first unused preset: `EXTRA_TEAM_TEMPLATES.find((t) => !this.teams.some((x) => x.name === t.name)) ?? EXTRA_TEAM_TEMPLATES[0]`.
  - In the crowding test, change `grow(parent, 2, 3)` to `grow(parent, 2, 1)`, so the total stays 18.
  - Change the Quick Play comment to "team 4 started with 5 nations".
- [ ] **Step 4: Run it again.** Re-run both test files, then `npx vitest run tests/server tests/ui --testTimeout=60000` and `npm run typecheck`. Expected PASS. If a server or lobby test pins the old slot-2 or slot-3 nations, update it to the new lists.
- [ ] **Step 5: Commit.** `feat(setup,server): 3rd and 4th team presets field the ten new countries, local and online (TASK-14)`

### Task 2: Fire and gas edge cases (TASK-8)

**Files:**
- Modify `src/render/HazardParticles.ts`:
  - `ParticlePool` fields, `spawn` and `update` (69-213);
  - `ballRestY` (285-303);
  - `sampleBurnSpot` (311-339);
  - `emitGasCloud` (427-456).
- Test: `tests/render/hazard-particles.test.ts`.
- Render-only.

**Interfaces:**
- Consumes: `GAS_WIND_DRIFT_FACTOR` (0.12) and `UNIT_COLLISION_RADIUS` (1.2).
- Produces:
  - `ballRestY(grid: VoxelGrid, x: number, z: number, topBlockY: number, support?: Vec3): number`.
    - It scans `[topBlockY − 3, topBlockY + 1]`.
    - When `support` is given, it receives the nearest point of the winning column's top face: `(clamp(x, ix, ix+1), y+1, clamp(z, iz, iz+1))`.
  - `sampleBurnSpot` keeps its signature.
  - Private `ParticlePool` changes: new `driftX` and `driftZ` fields, a new `drift` parameter in `spawn(..., fade = 1, age = 0, drift = 0)`, and a per-particle `drift` seconds array.

- [ ] **Step 1: Failing tests.**
  - **Drop table:** in `match where a dropped ball actually burns`, add `drop?: number` to the case type and use `ey + (drop ?? 2.5)` for the truth drop. Add these cases, each expecting `{ over: 0, miss: 0, badY: 0 }`:
```ts
{ name: '3-drop', g: heights((x) => (x >= 41 ? 12 : 15)), ex: 40.5, h: 15 },
{ name: '4-drop', g: heights((x) => (x >= 41 ? 11 : 15)), ex: 40.5, h: 15 },
{ name: '2-high wall', g: heights((x) => (x <= 39 ? 17 : 15)), ex: 40.5, h: 15, drop: 3.5 }, // 2.5 would start inside the wall top
```
  - **Burn spots:** add these to `describe('burn spots')`:
```ts
it('a drop of 4+ blocks draws its flames on the lip', () => {
  const g = heights((x) => (x >= 41 ? 11 : 15)); const c = { x: 40.5, y: 15.1, z: 40.5 }; const out = { x: 0, y: 0, z: 0 };
  let lip = 0;
  for (const [dx, dz] of lattice()) { const [u1, u2] = toU(dx, dz);
    if (sampleBurnSpot(g, c, 0, u1, u2, out) && 40.5 + dx >= 41) { lip++; expect(out.x).toBeLessThanOrEqual(41); expect(out.y).toBe(15); } }
  expect(lip).toBeGreaterThan(0);
});
it('lip flames respect the water', () => { // Review Focus 5
  const g = heights((x) => (x >= 41 ? 11 : 15)); const c = { x: 40.5, y: 15.1, z: 40.5 }; const out = { x: 0, y: 0, z: 0 };
  let wet = 0;
  for (const [dx, dz] of lattice()) { const [u1, u2] = toU(dx, dz);
    if (sampleBurnSpot(g, c, 14.5, u1, u2, out) && 40.5 + dx >= 41) { wet++; expect(out.y).toBe(15); }
    expect(sampleBurnSpot(g, c, 16.5, u1, u2, out)).toBe(false); }
  expect(wet).toBeGreaterThan(0);
});
it('flames keep 1.2 from a wall 2+ blocks high', () => {
  const g = heights((x) => (x <= 39 ? 17 : 15)); const c = { x: 40.5, y: 15.1, z: 40.5 }; const out = { x: 0, y: 0, z: 0 };
  let nearest = Infinity;
  for (const [dx, dz] of lattice()) { const [u1, u2] = toU(dx, dz);
    if (sampleBurnSpot(g, c, 0, u1, u2, out)) nearest = Math.min(nearest, out.x - 40); }
  expect(nearest).toBeGreaterThanOrEqual(1.2 - 1e-9);
  expect(nearest).toBeLessThan(1.4);
});
```
  - **Gas:** add this to `describe('gas')`:
```ts
it('haze stops with its cloud when the drift ends', () => {
  seeded(7);
  const g = new HazardParticles();
  g.emitGasCloud({ pos: { x: 40, y: 15, z: 40 }, radius: 5.5, life: 0.5 }, 1, { x: 10, z: 0 }, new VoxelGrid(), 0, 0.5);
  const n = g.liveCounts().gas; const before = Float32Array.from(attr(g, 'gas-particles', 'position'));
  for (let i = 0; i < 60; i++) g.update(1 / 60);
  const after = attr(g, 'gas-particles', 'position'); let max = -Infinity;
  let min = Infinity;
  for (let i = 0; i < n; i++) { const dx = after[i * 3] - before[i * 3]; max = Math.max(max, dx); min = Math.min(min, dx); }
  expect(max).toBeLessThanOrEqual(0.6 + 0.12); // cloud moves 10·0.12·0.5 = 0.6; jitter adds ≤ 0.104
  expect(min).toBeGreaterThanOrEqual(0.6 - 0.12); // puffs never drift back once the timer runs out
  g.dispose();
});
```
- [ ] **Step 2: Run it.** Run `npx vitest run tests/render/hazard-particles.test.ts --testTimeout=60000`. Expected failures:
  - in the drop table, `3-drop` and `4-drop` have `miss > 0`, and `2-high wall` has `over > 0`;
  - `lip` is 0;
  - `nearest` is about 1.15;
  - `max` is about 1.14.
- [ ] **Step 3: Implement.**
  - **`ballRestY`:** start the scan at `topBlockY + 1`, and fill `support` whenever `best` improves.
  - **`sampleBurnSpot`:** compute `restY` with a module-scratch `lip` support *before* the "no ground" exit, keeping the burn and water checks. If `sy` is NaN, write `out = (lip.x, max(lip.y, waterLevel), lip.z)`; otherwise write today's output.
  - **Gas:**
    - In `emitGasCloud`, set `this.gas.driftX/Z = wind.x/z * GAS_WIND_DRIFT_FACTOR`.
    - Drop the wind term from the velocity, and pass `drift = Math.max(0, cloud.life)`.
    - In `ParticlePool.update`, after integrating: `const d = Math.min(dt, this.drift[i]); if (d > 0) { x += driftX * d; z += driftZ * d; this.drift[i] -= d; }`. Never apply a negative step.
    - Add the comment `// ponytail: one wind for every cloud, as in the sim (global wind, fixed during a turn)`.
- [ ] **Step 4: Run it again.** Re-run the tests, plus `npm run typecheck`. Expected PASS. The existing `shift(2) > 0.8` check now gives about 1.2.
- [ ] **Step 5: Commit.** `fix(render): lip flames over drops, 1.2 wall gap, gas haze stops with its cloud (TASK-8)`

### Task 3: Damage counts only HP actually lost (TASK-10 #2)

**Files:**
- Modify:
  - `src/sim/game/MatchEngine.ts:~4381` (`applyDirectDamage`);
  - `src/sim/physics/Explosion.ts:61-67` (`lost` before `unit.hp` changes; the hit's `damage`);
  - `src/sim/physics/PhysicsStepper.ts:399-404` (`fallDamage`).
- Test:
  - `tests/sim/wave4-super-weapons.test.ts`, next to `triggerExplosion skips UNIT_DAMAGED…` (about line 312). Add `applyDirectDamage` to `EngineInternals` (about line 117).
  - `tests/sim/physics.test.ts`, next to the skydiver check (about line 427).
- Online: this is a sim change. The server forwards `UNIT_DAMAGED` unchanged, so clients get the same number.

**Interfaces:**
- Produces:
  - `ExplosionHit.damage` is the HP actually removed. Update its doc comment.
  - `stepUnitMovement(...).fallDamage` is the HP actually removed.
  - `recordDamageOutcome` gets the capped value at all three sites.
  - No signature changes.

- [ ] **Step 1: Failing tests.**
```ts
it('UNIT_DAMAGED and damage stats count only the HP actually lost', () => {
  const { engine, active, enemy } = setupArena();
  enemy.hp = 7;
  internals(engine).triggerExplosion({ ...enemy.pos }, 3, 50, 12, active.teamIndex, 'bazooka');
  expect(engine.drainEvents().find((e) => e.type === 'UNIT_DAMAGED' && e.unitId === enemy.id)).toMatchObject({ damage: 7, killed: true });
  expect(engine.stats.totalDamageByTeam[active.teamIndex]).toBe(7);
  expect(engine.stats.biggestSingleHit.damage).toBe(7);
  const b = setupArena(); b.enemy.hp = 10;
  internals(b.engine).applyDirectDamage(b.enemy, 45, b.active.teamIndex, 'sniper');
  expect(b.engine.drainEvents().find((e) => e.type === 'UNIT_DAMAGED')).toMatchObject({ damage: 10, killed: true });
});
```
  In `physics.test.ts`, copy the skydiver block with `hp: 10`, then add `expect(maxFallDmg).toBe(10); expect(skydiver.hp).toBe(0); expect(skydiver.alive).toBe(false);`.
- [ ] **Step 2: Run it.** Run `npx vitest run tests/sim/wave4-super-weapons.test.ts tests/sim/physics.test.ts --testTimeout=60000`. Expected FAIL: damage `50 ≠ 7`, `45 ≠ 10` and `35 ≠ 10`.
- [ ] **Step 3: Implement.** At each site:
  - compute `const lost = Math.min(dmg, unit.hp)`, then `unit.hp -= lost`;
  - report `lost`;
  - `killed` stays `unit.hp === 0`.

  The `remainingDamage` budget in `Explosion.ts` keeps using the requested, budget-capped damage.
- [ ] **Step 4: Run it again.** Re-run the tests, then `npx vitest run tests/sim tests/net tests/server --testTimeout=60000` and `npm run typecheck`. Expected PASS. If a test asserts overkill damage, fix that test only when it set HP below the hit.
- [ ] **Step 5: Commit.** `fix(sim): damage events and stats count only the HP actually lost (TASK-10)`

### Task 4: Graves respect each hot-seat viewer's fog (TASK-10 #1)

**Files:**
- Modify:
  - `src/render/GraveField.ts`: `Grave` (35-42), `add` (264-290), and a new method.
  - `src/main.ts` `updateDeathsAndGraves`:
    - move `const viewer = view.getViewerTeamIndex()` above the death-animation loop;
    - pass `viewer` to both `graveField.add` calls (about lines 1495 and 1509);
    - call `syncVisibility` after the quiet-grave loop (about line 1513), before `graveField.update` (about 1515).

    Shared with Tasks 5 and 6.
- Test: `tests/render/grave-field.test.ts`.
- Render-only. Online, each client has one fixed viewer, so the same rule holds.

**Interfaces:**
- Consumes: `view.fog.isPointVisible(team: number | null, pos)`.
- Produces:
  - `GraveField.add(...existing params, viewer: number | null = null)`: a new last parameter that seeds `seenBy`.
  - `GraveField.syncVisibility(viewer: number | null, canSee: (pos: Vec3) => boolean): void`. It is passed the grave's current position, after knocks.

- [ ] **Step 1: Failing test.**
```ts
it('a grave shows only to teams that have seen its spot', () => { // Review Focus 2
  const f = new GraveField(); const grid = flatGrid(16);
  f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, false);
  const g = () => f.root.children[0]; const seen: Array<{ x: number; y: number; z: number }> = [];
  f.syncVisibility(0, (p) => (seen.push({ x: p.x, y: p.y, z: p.z }), true)); expect(g().visible).toBe(true);
  expect(seen[0]).toEqual({ x: 40.5, y: 17, z: 40.5 });
  f.syncVisibility(1, () => false); expect(g().visible).toBe(false);
  f.syncVisibility(2, () => false); expect(g().visible).toBe(false);
  f.syncVisibility(0, () => false); expect(g().visible).toBe(true);
  f.syncVisibility(1, () => true); expect(g().visible).toBe(true);
  f.syncVisibility(null, () => false); expect(g().visible).toBe(true);
  // the team that watched its own ball die keeps the grave even though dead balls give no vision
  f.add('t1_u1', { x: 60.5, y: 18, z: 60.5 }, grid, 6, false, undefined, 1);
  f.syncVisibility(1, () => false); expect(f.root.children[1].visible).toBe(true);
  f.syncVisibility(0, () => false); expect(f.root.children[1].visible).toBe(false);
  f.dispose();
});
```
- [ ] **Step 2: Run it.** Run `npx vitest run tests/render/grave-field.test.ts --testTimeout=60000`. Expected FAIL: `f.syncVisibility is not a function`.
- [ ] **Step 3: Implement.**
  - Add `seenBy: Set<number>` to `Grave`. `add` initialises it to `new Set(viewer === null ? [] : [viewer])`.
  - If `add`'s optional look parameter isn't the 6th, adjust the test's `undefined` placeholder to match the real signature.
  - In `syncVisibility`: if `viewer !== null && canSee(obj.position)`, add the viewer. Then set `obj.visible = viewer === null || seenBy.has(viewer)`.
  - In `main.ts`, call `graveField.syncVisibility(viewer, (p) => view.fog.isPointVisible(viewer, p));`.
- [ ] **Step 4: Run it again.** Re-run the test, plus `npm run typecheck`. Expected PASS.
- [ ] **Step 5: Commit.** `fix(render): graves show only to teams that have seen them in hot-seat fog (TASK-10)`

### Task 5: Nameplates readable in the zoomed-out camera (TASK-10 #3)

**Files:**
- Modify:
  - `src/render/NameplateSprite.ts`: constants (4-7), the constructor (about 96-98), and a new export and method.
  - `src/main.ts` `syncAllUnitVisuals` (about 758-833, offset at about 817-821): the offset `+ 1.15` becomes `+ 0.25`, and add the scale call. Shared with Tasks 4 and 6.
- Test: `tests/render/nameplate-layout.test.ts`.
- Render-only.

**Interfaces:**
- Produces:
  - `export const NAMEPLATE_MIN_PX = 40;`
  - `export function nameplateScale(distance: number, fovDeg: number, viewportPx: number): number`, using the R8 formula.
  - `NameplateSprite.setScale(k: number): void`, which sets the sprite scale to `(4.8k, 1.8k, 1)`.
  - The constructor sets `sprite.center.set(0.5, 0)`.

- [ ] **Step 1: Failing test.**
```ts
describe('nameplateScale', () => {
  const px = (d: number, vh: number) => (1.8 * nameplateScale(d, 44, vh) * vh) / (2 * d * Math.tan((22 * Math.PI) / 180));
  it('keeps world size up close', () => expect(nameplateScale(20, 44, 1000)).toBe(1));
  it('grows to 40 px at the default max zoom', () => expect(nameplateScale(135, 44, 1000)).toBeCloseTo(2.424, 2));
  it('is never shorter than 40 px', () => { // Review Focus 4: 270 = Large-map max zoom
    for (const d of [22, 72, 135, 270]) for (const vh of [600, 1000, 1440]) expect(px(d, vh)).toBeGreaterThanOrEqual(NAMEPLATE_MIN_PX - 1e-9);
    expect(Number.isFinite(nameplateScale(135, 44, 0))).toBe(true);
  });
});
```
- [ ] **Step 2: Run it.** Run `npx vitest run tests/render/nameplate-layout.test.ts --testTimeout=60000`. Expected FAIL: `nameplateScale` is not exported.
- [ ] **Step 3: Implement.**
  - Add the export and `setScale`.
  - In `syncAllUnitVisuals`, read `const viewH = diorama.canvas.clientHeight || window.innerHeight || 1` once.
  - After positioning each plate, call `visual.nameplate.setScale(nameplateScale(diorama.camera.position.distanceTo(visual.nameplate.sprite.position), diorama.camera.fov, viewH))`.
- [ ] **Step 4: Run it again.** Re-run the test, plus `npm run typecheck`. Expected PASS.
- [ ] **Step 5: Commit.** `feat(render): nameplates keep a 40 px minimum height when zoomed out (TASK-10)`

### Task 6: Radar polish (TASK-9)

**Files:**
- Modify:
  - `src/sim/game/MatchEngine.ts:~1926`, the radar case. Shared with Task 3.
  - `src/ui/RadarOverlay.ts`: constants, a new export, the constructor, `update` and `clear`.
  - `src/ui/MatchHud.ts`: `panelRects()`.
  - `src/main.ts:~3995`, the radar update. Shared with Tasks 4 and 5.
  - `src/style.css:~2078`, `.radar-hint`.
- Test:
  - `tests/sim/radar.test.ts`;
  - `tests/ui/ui-overlays.test.ts`, next to the RadarOverlay test at about line 2535 (shared with Task 1);
  - `tests/ui/radar-overlay.test.ts`;
  - `tests/net/protocol.test.ts` (about line 1027).
- Online: the empty scan rides the existing per-team snapshot, so there is no protocol change.

**Interfaces:**
- Produces, in `RadarOverlay.ts`:
  - `export interface ScreenRect { left: number; top: number; right: number; bottom: number }`
  - `export function avoidPanels(p: { x: number; y: number }, panels: readonly ScreenRect[], width: number, height: number, margin: number): { x: number; y: number }`, with the arrow half-box `ARROW_HALF_W = 28`, `ARROW_HALF_H = 34`.
  - `RadarOverlay.update(scan, camera, width, height, panels: readonly ScreenRect[] = [])`.
  - A `.radar-hint` node whose `textContent` is `'No hidden enemies'`. It is shown only for an empty scan, and `clear()` hides it.
- Produces, in `MatchHud.ts`: `MatchHud.panelRects(): DOMRect[]`, the rects of the HUD root's children except the turn banner and the FPS reticle, with zero-area ones dropped.

- [ ] **Step 1: Failing tests.**
  - In `radar.test.ts`:
```ts
it('with no hidden enemy: empty scan, charge kept, once per turn (owner 2A)', () => {
  const { engine } = fogArena(); const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
  enemy.pos = { ...enemy.pos, x: 40.5 }; // 10 away, inside fogVisionRadius 16
  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0, engine.activeCritters);
  const events = useRadar(engine);
  expect(engine.radarScan!.pings).toEqual([]);
  expect(engine.teams[active.teamIndex].ammo.radar).toBe(2);
  expect(engine.phase).toBe('ACTING');
  expect(events.some((e) => e.type === 'BUFF_ACTIVATED' && e.kind === 'radar')).toBe(true);
  stepTicks(engine, 1); engine.selectWeapon('radar'); expect(engine.selectedWeapon).not.toBe('radar');
});
```
  - In `ui-overlays.test.ts`:
```ts
it('RadarOverlay says "No hidden enemies" only for an empty scan; clear() hides it', () => {
  const parent = new FakeElement('div'); const overlay = new RadarOverlay(parent as unknown as HTMLElement);
  const cam = new THREE.PerspectiveCamera(44, 16 / 10); cam.lookAt(0, 0, -1); cam.updateMatrixWorld(true);
  const o = { x: 0, y: 0, z: 0 }; const hint = () => parent.find((el) => el.className === 'radar-hint')!;
  overlay.update({ origin: o, pings: [] }, cam, 1600, 1000);
  expect(hint().style.display).toBe(''); expect(hint().textContent).toBe('No hidden enemies');
  overlay.update({ origin: o, pings: [{ bearing: 0, distance: 40 }] }, cam, 1600, 1000); expect(hint().style.display).toBe('none');
  overlay.update({ origin: o, pings: [] }, cam, 1600, 1000); overlay.clear(); expect(hint().style.display).toBe('none');
});
```
  - In `radar-overlay.test.ts`, with W=1600, H=1000 and M=40:
```ts
describe('avoidPanels', () => {
  const team = { left: 14, top: 400, right: 254, bottom: 986 };
  it('left arrow clears the team panel', () => expect(avoidPanels({ x: M, y: 600 }, [team], W, H, M)).toEqual({ x: 282, y: 600 }));
  it('top arrow clears the timer', () => expect(avoidPanels({ x: 800, y: M }, [{ left: 700, top: 12, right: 900, bottom: 110 }], W, H, M)).toEqual({ x: 800, y: 144 }));
  it('clears stacked panels', () => expect(avoidPanels({ x: W - M, y: 300 },
    [{ left: 1400, top: 14, right: 1586, bottom: 330 }, { left: 1300, top: 250, right: 1586, bottom: 420 }], W, H, M)).toEqual({ x: 1272, y: 300 }));
  it('leaves a clear arrow alone', () => expect(avoidPanels({ x: M, y: 200 }, [team], W, H, M)).toEqual({ x: M, y: 200 }));
  it('an open arsenal drawer lifts a bottom arrow above it', () =>
    expect(avoidPanels({ x: 800, y: H - M }, [{ left: 0, top: 300, right: 1600, bottom: 1000 }], W, H, M)).toEqual({ x: 800, y: 266 }));
});
```
  - Guard for Review Focus 3, which already passes and must stay green: in the protocol test, `expect(ok({ origin, pings: [] })).toBe(true);`. Delivery to the active team only is already covered by `fog-filter.test.ts:721-737`, and empty pings take the same path.
- [ ] **Step 2: Run it.** Run `npx vitest run tests/sim/radar.test.ts tests/ui/ui-overlays.test.ts tests/ui/radar-overlay.test.ts tests/net/protocol.test.ts --testTimeout=60000`. Expected failures: ammo `1 ≠ 2`; `hint()` is undefined; `avoidPanels` is not exported. The guard PASSES.
- [ ] **Step 3: Implement.**
  - **Sim:** assign `this.radarScan = scanRadar(...)` first. Then decrement only if `pings.length > 0 && Number.isFinite(...)`, with the comment `// owner 2A: an empty scan keeps the charge`.
  - **`avoidPanels`:**
    - Pick the edge by the nearest inset side, using `spreadAlongEdge`'s tie order (top, right, bottom, left).
    - Up to `panels.length` times, find a panel that strictly overlaps the box `[x±28, y±34]` and move the arrow past it, perpendicular to the edge: left `x = right + 28`, right `x = left − 28`, top `y = bottom + 34`, bottom `y = top − 34`.
    - Finally clamp to `[28, W−28] × [34, H−34]`.
  - **`update`:** map the spread positions through `avoidPanels`. The hint's display is `scan && scan.pings.length === 0 ? '' : 'none'`.
  - **`panelRects`:** `Array.from(this.root.children).filter((c) => c !== this.turnBannerEl && c !== this.fpsReticleEl).map((c) => c.getBoundingClientRect()).filter((r) => r.right > r.left && r.bottom > r.top)`. Use the real field names for the banner and reticle (`MatchHud.ts` about lines 277 and 462).
  - Add `// ponytail: forced reflow per frame while a scan shows; cache the rects every N frames if it profiles hot`.
  - **`main.ts`:**
```ts
const scan = visibleRadarScan(view, viewerTeam);
radarOverlay.update(scan, diorama.camera, viewW, viewH, scan && scan.pings.length > 0 ? matchHud.panelRects() : []);
```
  - **CSS `.radar-hint`:**
    - absolute, `top: 120px; left: 50%; transform: translateX(-50%)`, in the radar's green and dark badge style;
    - `animation: radar-hint-fade 3s ease-in forwards`, with keyframes `0%, 75% { opacity: 1 } 100% { opacity: 0 }`.

    The animation restarts each time `display` leaves `none`.
- [ ] **Step 4: Run it again.** Re-run the tests, then `npx vitest run tests/sim tests/net tests/server --testTimeout=60000` and `npm run typecheck`. Expected PASS. If a CPU fog sim test shifts because the charge is kept, re-pin only an outcome that is sensitive to the seed.
- [ ] **Step 5: Commit.** `feat(radar): "No hidden enemies" keeps the charge; arrows clear HUD panels (TASK-9)`

### Task 7: Re-follow measured since the pan, in every mode (TASK-6 AC #2, #3)

**Files:**
- Modify `src/render/HybridCamera.ts`:
  - lines 60-61: `FOLLOW_MOVE_EPSILON` becomes `FOLLOW_REENGAGE_DIST = 0.25`;
  - line 114: `lastFollowPos` becomes `panAnchor`;
  - lines 346-374: `pan` and `panWorld` set `panAnchor = null`;
  - lines 524-534: the check moves into the turn-tracking block;
  - delete lines 795-806.
- Test: `tests/render/hybrid-camera.test.ts`, `describe('Tabletop follow')` (about line 773).
- Shared with Task 8. Render-only.

**Interfaces:**
- Produces: no public change. The rule:
  - While `userControlledThisTurn && engine.isLocalPlayerControllingTurn() && phase ∈ {ACTING, RETREAT} && active?.alive`:
    - if the anchor is null, set it;
    - otherwise, once `hypot(active.pos − panAnchor) > 0.25`, clear both `userControlledThisTurn` and the anchor.
  - At all other times the anchor is null.

- [ ] **Step 1: Failing test.**
```ts
it('re-follows a slow walk at any refresh rate (distance since the pan)', () => {
  const { grid, engine, active, cam, hybrid } = setup();
  hybrid.pan(400, 0); hybrid.update(cam, engine, grid, 1 / 240);
  for (let i = 0; i < 240; i++) { // 1 u/s at 240 Hz: 0.0042 per frame, under the old 0.01
    active.pos = { x: active.pos.x + 1 / 240, y: active.pos.y, z: active.pos.z };
    hybrid.update(cam, engine, grid, 1 / 240);
  }
  for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
  const p = onScreen(cam, active.pos);
  expect(Math.abs(p.x)).toBeLessThan(0.1); expect(Math.abs(p.y)).toBeLessThan(0.1);
});
```
  AC #3 has no observable behaviour, as the backlog notes, so it gets no test. It is met because the check now lives in the shared per-frame block; the reviewer confirms that from the diff.
- [ ] **Step 2: Run it.** Run `npx vitest run tests/render/hybrid-camera.test.ts --testTimeout=60000`. Expected FAIL: `|p.x| > 0.1`.
- [ ] **Step 3: Implement** the rule above. The existing pan, rotate and CPU-turn follow tests must still pass.
- [ ] **Step 4: Run it again.** Re-run the test, plus `npm run typecheck`. Expected PASS.
- [ ] **Step 5: Commit.** `fix(camera): re-follow measures distance since the pan, in every mode (TASK-6)`

### Task 8: Tabletop keeps line of sight to your ball (TASK-6 AC #1)

**Files:**
- Modify `src/render/HybridCamera.ts`:
  - fields (about line 135);
  - `resetOrbit` (326-333) and `setOrbitView` (380-391), which zero the new lift;
  - the Tabletop branch, just before its `applyOrbitTransform` call (about line 815): search and ease `sightLift`;
  - `applyOrbitTransform` (970-1032): use `min(MAX_PITCH, this.pitch + this.sightLift)`, with no new parameter. The action-cam (about 589), critter-cam (about 693) and editor calls are unchanged.
- Test: `tests/render/hybrid-camera.test.ts`, importing `raycastVoxels`.
- Shared with Task 7. Render-only.

**Interfaces:**
- Consumes: `raycastVoxels(grid, origin, dir, maxDist)`.
- Produces:
  - a private field `sightLift = 0`;
  - module constants `SIGHT_PITCH_STEP = 0.1` and `SIGHT_BALL_TOP = 1.0`;
  - a module function `sightPitch(grid: VoxelGrid, ball: Vec3, yaw: number, pitch: number, distance: number): number`. It returns the smallest `k·0.1`, with `pitch + k·0.1 ≤ MAX_PITCH + 1e-9`, whose eye `ball + (sin yaw·cos p·d, sin p·d, cos yaw·cos p·d)` has an unblocked ray from `ball + (0, SIGHT_BALL_TOP, 0)`. If none does, it returns 0.
  - In the Tabletop branch: `const want = activeVisibleToViewer && active && !this.userControlledThisTurn ? sightPitch(grid, active.pos, this.yaw, this.pitch, this.distance) : 0;`, eased into `sightLift` at `rate = want > sightLift ? 12 : 4`.

- [ ] **Step 1: Failing test.** Add both inside `describe('Tabletop follow')`:
```ts
it('raises its pitch until terrain no longer hides your ball, keeps the zoom, holds still at rest', () => {
  const { grid, engine, cam, hybrid } = setup();
  const ridge = (m: VoxelMaterial) => { for (let x = 20; x < 108; x++) for (let z = 70; z <= 73; z++) for (let y = 15; y <= 24; y++) grid.set(x, y, z, m); };
  ridge(VoxelMaterial.ROCK); // blocks pitch 0.58; 0.88 clears
  for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
  const top = { x: 64, y: 17, z: 64 }; const d = cam.position.clone().sub(new THREE.Vector3(64, 17, 64));
  expect(raycastVoxels(grid, top, { x: d.x, y: d.y, z: d.z }, d.length()).hit).toBe(false);
  expect(cam.position.distanceTo(new THREE.Vector3(64, 16, 64))).toBeCloseTo(72, 1);
  const rest = cam.position.clone();
  for (let i = 0; i < 60; i++) hybrid.update(cam, engine, grid, 1 / 60);
  expect(cam.position.distanceTo(rest)).toBeLessThan(1e-3);
  ridge(VoxelMaterial.AIR);
  for (let i = 0; i < 180; i++) hybrid.update(cam, engine, grid, 1 / 60);
  expect(Math.asin((cam.position.y - 16) / 72)).toBeCloseTo(0.58, 2);
});
it('does not raise for a ball under a roof', () => { // Review Focus 1 (guard: passes before and after)
  const { grid, engine, cam, hybrid } = setup();
  for (let x = 54; x <= 74; x++) for (let z = 54; z <= 74; z++) grid.set(x, 22, z, VoxelMaterial.ROCK);
  for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
  expect(Math.asin((cam.position.y - 16) / 72)).toBeCloseTo(0.58, 2);
});
```
- [ ] **Step 2: Run it.** Run `npx vitest run tests/render/hybrid-camera.test.ts --testTimeout=60000`. Expected FAIL: the ridge test's `hit` is true. The roof guard PASSES.
- [ ] **Step 3: Implement** per the Interfaces and R1:
  - The search uses the ball's unshaken orbit eye, never the eased `target`.
  - Add the comment `// ponytail: a ball hidden at every pitch (deep shaft under no roof column) still shows only its marker; enable the shader cutaway on a blocked sight line if playtests hit it`.
- [ ] **Step 4: Run it again.** Re-run the test, then the full `npx vitest run --testTimeout=60000` and `npm run typecheck`. Expected: all PASS.
- [ ] **Step 5: Commit.** `feat(camera): Tabletop raises its pitch to keep your ball in sight (TASK-6)`

### Task 9: Controller browser check (controller-run, not a subagent)

- [ ] **Build and start.**
  - Run `npm run typecheck && npx vitest run --testTimeout=60000 && npm run build`.
  - Start `PORT=8791 HOST=127.0.0.1 DATA_DIR=<scratch> node dist-server/index.js` in the background.
  - Drive headless Chromium at `http://127.0.0.1:8791`, recording console errors throughout.
- [ ] **Presets (TASK-14).**
  - In Setup, press `+ Add Team` twice. Expected:
    - team 3 is Coalition (Spain, Netherlands, Switzerland, Greece, Turkey);
    - team 4 is Entente (Mexico, Egypt, India, Australia, South Korea);
    - all flags are drawn.
  - Expected: Quick Play still gives Allies vs Axis.
  - Start the 4-team match. Expected: it runs, with 18 balls.
  - Start a 4-team match on a country-shaped map. Expected: it starts with no page errors.
  - In the online lobby, set 4 team slots. Expected: slots 3 and 4 list the same countries.
- [ ] **Line of sight (TASK-6).**
  - In Tabletop, walk the ball behind a hill that sits between it and the camera. Expected:
    - the camera tilts up and the ball stays visible (screenshot);
    - once the ball stops, two screenshots 1 s apart match, with no bob.
  - Rotate with a drag. Expected: it keeps following.
  - Use the wheel zoom. Expected: the zoom holds.
  - Pan away while standing still. Expected: the pan holds.
  - Walk under an overhang. Expected: no swing up, and the roof cutaway shows.
- [ ] **Fire and gas (TASK-8).**
  - Throw a molotov onto a cliff lip of 4 or more blocks. Expected: flames line the lip edge (screenshot).
  - Throw one beside a 2-high wall. Expected: the flames stop about one ball radius from the wall.
  - Throw mustard gas in strong wind, then watch for 3 s after its drift stops. Expected: the haze stays inside the shell.
- [ ] **Radar (TASK-9).**
  - On a Small map with fog Wide and one ball per team, walk until the enemy is visible, then use radar. Expected:
    - the toast `No hidden enemies` appears and fades after about 3 s;
    - the arsenal still shows radar ×2;
    - the radar slot is locked for the rest of the turn.
  - On a Medium map with fog Tight and 4 teams, use radar. Expected: no arrow overlaps the team panel, the wind/controls panel, the timer or the weapon card.
  - Open the arsenal (Tab). Expected: the bottom arrows sit above the drawer.
- [ ] **Readability (TASK-10).**
  - In hot-seat with 2 humans and fog on, team A kills a ball in its own view and ends the turn. Expected: team B sees no grave there until B's fog shows the spot.
  - Bring a ball to about 10 HP (two bazooka hits, or Sandbox), then hit it hard. Expected: the pop-up reads the HP it had left. If that's impractical headless, rely on the Task 3 unit test.
  - Zoom to max on a Large map. Expected: nameplates are at least 40 px tall and the names read (screenshot).
- [ ] **Online.** Run a host and a guest in two browser contexts on 8791, with fog on.
  - The guest uses radar with an enemy in view. Expected: the guest sees the toast and the host does not.
  - Kill a ball by overkill. Expected: both see the capped pop-up.
- [ ] **Close out.** Stop only the server started here, delete the scratch `DATA_DIR`, and report the results with screenshots.
