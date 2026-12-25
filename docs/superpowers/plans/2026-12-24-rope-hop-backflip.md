# Rope, Hop and Backflip Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A ninja-style rope, a forward hop and a backflip that work the same in Side View, in 3D and online, plus an optional "Rope Anchors" map setting.

**Architecture:** Two small pure modules hold the physics (`RopePhysics.ts`, `Leap.ts`); `MatchEngine` drives them. The rope is an `ActiveToolState`, like the jetpack, so turn rules, fog and the snapshot already carry it. The browser only sends keys (`reel`, `backflip`) and draws; the server runs everything.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3, Node `ws` server sharing `src/sim`.

**Spec:** `docs/superpowers/specs/2026-12-24-rope-hop-backflip-design.md`

## Global Constraints

- Tuning numbers, each exactly one exported constant: reach **30** blocks, **5** latches per turn, swing push **12** b/s², reel **10** b/s, top speed on the rope **30** b/s, bounce **0.35**, pull until the swing clears the ground by **1.5** blocks (holds at least **30°** up), hop **4** blocks, backflip **5** up and **3** back, double press **0.3** s, rest before letting go **0.3** s.
- `GRAVITY`, `MOVE_SPEED`, `JUMP_SPEED`, the 9-block fall limit, damage and the CPU planner don't change. Balls no faster than 9.5 b/s steer in the air exactly as today.
- The rope is fired from, and attached to, the ball's centre, `unit.pos`. The shot, the ring, pointing, the camera and the anchor check all use that point.
- Yaw convention: forward is `(sin yaw, cos yaw)` in x, z. Facing snaps only on strips (`grid.strip`), never in 3D.
- With Rope Anchors off, every seed gives exactly the map it gives today.
- A hidden ball's rope, its latch count and the fact that it fired never reach an opponent.
- No new sounds or dependencies, no art copied from another game. The CPU never uses the rope.
- Commit trailer: `Co-Authored-By: <the implementer's own model name> <noreply@anthropic.com>`. Never push. Never `git stash`. Never dispatch subagents. Port 8787 is the owner's live game: never use it.
- Run tests with `--testTimeout=60000`. The full suite runs as four shards side by side: `npx vitest run --shard=$i/4 --reporter=dot`.

## Review Focus

1. Time runs out mid-jump with an unfired bazooka and Retreat Time on: the ball lands and the turn ends. The player must not get a free 5-second retreat (Task 1).
2. A backflip while the walk key stays held: it must land behind the take-off, not in front (Task 2).
3. Space mashed on landing (one press in the air, one just after): the second press must hop, not be swallowed as half of a backflip (Task 6).
4. Letting go at the bottom of a swing while the ball skims the ground: no speed may be lost (Task 4).
5. The turn passes to the CPU because the player disconnected mid-swing: the rope lets go and the match goes on (Task 5).

## Before Task 1 (controller)

Merge `origin/main` into `feat/rope` and run the full suite once as the baseline. It merges cleanly at 2e71bf8. That brings four things later tasks build on: `src/ui/spentKeys.ts`, remembered Custom Match settings, hold-Space fast-forward, and the recorded sounds.

A working prototype of the rope and the anchors is in `.superpowers/sdd/2026-12-24-rope-hop-backflip/prototype/` (ignored by git). Tasks 3 and 9 may use it as a reference. It is not product code: names, types and tests follow this plan.

---

### Task 1: Fast balls keep their speed, and turns wait for the landing

**Files:**
- Modify: `src/sim/physics/PhysicsStepper.ts` (`stepUnitMovement`, the airborne `else if (moveMag > 0.01)` branch)
- Modify: `src/sim/game/MatchEngine.ts` (`skipTurn`; the timer exits in `stepActing`, `stepJetpack`, `stepParachute`; the `freeze` case in `handleActingWeaponInput`)
- Test: create `tests/sim/air-control.test.ts`; add to `tests/sim/forts-match-engine.test.ts`

**Interfaces:**
- Produces: `private endTurnIdle(active: UnitState | null): void` in `MatchEngine`. It sets `retreatTaken` and `turnSkippedThisTurn` to true, then calls `enterResolving()` if the ball is alive and not grounded, else `enterTurnEnd()`.

- [ ] **Step 1: Write the failing physics tests** (an airborne ball high over an empty 3D grid, `dt = 1/60`)
  - `a key along the flight never slows a ball faster than the keys can push`: vel.x 20, move +x, 30 ticks, vel.x stays 20.
  - `no key never slows it`: same, no move.
  - `a sideways key bends the flight and keeps its speed`: vel (20, z 0), move +z, 30 ticks: `hypot(vx, vz)` within 0.01 of 20, and vz > 5.
  - `a key against the flight brakes as strongly as today`: vel.x 20, move −x, 10 ticks: vel.x is `29.5 * 0.95 ** 10 - 9.5` to 2 decimals.
  - `ordinary air steering is unchanged`: vel.x 5, move +z, 10 ticks: vel.x is `5 * 0.95 ** 10`.
- [ ] **Step 2: Write the failing engine tests**
  - `time running out mid-jump waits for the landing`: `turnTimer` expires one tick after a jump. `phase` is `RESOLVING` on every tick until the ball is grounded, then the turn passes within 5 s. (Today's `TURN_END` lasts 1.2 s and hides the bug for short jumps, so check the phase, not only who is next.)
  - `skipping mid-jump waits too`, and `so do Freeze, the jetpack and the glide chute`.
  - `a long fall hurts during the jumper's own turn`: **26-block** drop, timer expires at its start. The `UNIT_DAMAGED` event (`source: 'fall'`) comes before the next `TURN_STARTED`.
  - `waiting gives no retreat window`: `retreatSeconds: 5`, for both `bazooka` and `shotgun` selected and unfired. `phase` is never `RETREAT`.
  - In the Forts file, `a turret does not fire at a ball that ran out of time in the air`: no `FORT_TURRET_FIRE`, for a jump and for the jetpack.
- [ ] **Step 3: Run them.** `npx vitest run tests/sim/air-control.test.ts tests/sim/forts-match-engine.test.ts --testTimeout=60000`. Expected: the new tests fail, except the retreat test and the turret test for a jump. Those two pass today and are there to catch a wrong fix.
- [ ] **Step 4: Implement.** Air steering: compute today's blended velocity. If the horizontal speed before it was above `MOVE_SPEED` and the key isn't against the flight (`dot(vel, move) >= 0`), rescale the result to the old speed. Leave the blowtorch, the drill and the "shotgun shell already fired" branch as they are: those players did attack and keep their retreat.
- [ ] **Step 5: Run the same command plus `tests/sim/retreat.test.ts tests/sim/match-engine.test.ts tests/sim/physics.test.ts`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(sim): fast balls keep their speed in the air; turns wait for the landing`

### Task 2: Hop and backflip

**Files:**
- Create: `src/sim/game/Leap.ts`
- Modify: `src/sim/game/Types.ts` (`PlayerInput.backflip?: boolean`; the `JUMP` event gains `flipUnitId?: string`), `src/sim/game/MatchEngine.ts` (`stepActing`, `stepRetreat`, turn reset)
- Test: create `tests/sim/leap.test.ts`

**Interfaces:**
- Produces, from `Leap.ts`:
  - `HOP_DISTANCE = 4`, `BACKFLIP_HEIGHT = 5`, `BACKFLIP_BACK = 3`
  - `interface Leap { takeoff: Vec3; face: { x: number; z: number }; push: { x: number; z: number } | null; flipped: boolean; ignoreHeld: boolean }`
  - `startLeap(unit: UnitState, move: { x: number; z: number }): Leap`. With no move key, `push` is the facing times `HOP_DISTANCE * GRAVITY / (2 * JUMP_SPEED)`; with one, `null`.
  - `backflip(leap: Leap, unit: UnitState, keyHeld: boolean, gravityScale: number): boolean`. False if already flipped. Sets `ignoreHeld = keyHeld`.
  - `steerLeap(leap: Leap, unit: UnitState, move: { x: number; z: number }): { x: number; z: number }`. Applies `push` to the ball's horizontal velocity and returns the move to pass on.
- Engine: `private leap: Leap | null`. It starts on the tick a grounded, unknocked active ball jumps. It ends on landing, on a knock, when a tool starts, and at the turn reset. It carries over from `ACTING` into `RETREAT`.
- Engine rule for `input.backflip`: with a leap that hasn't flipped, flip it. Otherwise treat it as `jump`. When `jump` and `backflip` arrive in one step, start the leap and flip it in that step. While charging, both are ignored.

- [ ] **Step 1: Write the failing tests** (engine-level, flat ground, both a strip and a 3D grid unless said otherwise)
  - `standing hop lands 3.6–4.2 blocks ahead, the way the ball faces`
  - `a jump while walking is the same as before`: position track equals plain `stepUnitMovement` with the same keys.
  - `a standing hop climbs a 2-block step`
  - `a movement key during the hop takes over for good`: the push doesn't come back after the key is released.
  - `backflip peaks 4.6–5.1 up and lands 2.8–3.2 behind the take-off`: second press after 1, 9 and 18 ticks, each standing and walking, **with the walk key held until landing**.
  - `a backflip reaches a 4-block ledge 3 blocks behind`
  - `a key pressed during the flip does nothing before the top and steers after it; one held since before the flip does nothing until pressed again`
  - `no second flip, and none while knocked or charging`
  - `a backflip press with no hop to turn does what Space does`
  - `jump and backflip in one step make a backflip`: peak above 4.5
  - `neither move hurts on level ground`
  - `both work in the retreat window`
  - `a flip sends JUMP with flipUnitId; a hop sends JUMP without it`
- [ ] **Step 2: Run** `npx vitest run tests/sim/leap.test.ts --testTimeout=60000`. Expected: FAIL.
- [ ] **Step 3: Implement.** The flip's speeds, with `g = GRAVITY * gravityScale` and `h` = height above take-off now:

```ts
const vy = Math.sqrt(Math.max(0, 2 * GRAVITY * BACKFLIP_HEIGHT - 2 * g * h));
const t = (vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, h))) / g; // time to fall back to take-off height
// push = (takeoff - face * BACKFLIP_BACK - position) / t, horizontally
```

  In `steerLeap`, `ignoreHeld` clears on the first tick without a movement key. A flipped ball ignores the keys while it is still rising or `ignoreHeld` is set. Otherwise a held key sets `push` to null and is returned.
- [ ] **Step 4: Run it again, plus** `tests/sim/match-engine.test.ts tests/sim/retreat.test.ts tests/sim/side-facing.test.ts tests/sim/wave3-utilities.test.ts tests/sim/tunneling-tools.test.ts tests/net/remote-match-view.test.ts`. Expected: PASS. If an older test relied on a standing jump going straight up, change its position numbers only.
- [ ] **Step 5: Commit** `feat(sim): Space hops forward, Space twice does a backflip`

### Task 3: Rope physics

**Files:**
- Create: `src/sim/physics/RopePhysics.ts`
- Modify: `src/sim/physics/PhysicsStepper.ts` (export `overlapsSolid` and `GROUND_PROBE_DIST`)
- Test: create `tests/sim/rope-physics.test.ts`

**Interfaces:**
- Produces:
  - `ROPE_REACH = 30`, `ROPE_SWING_PUSH = 12`, `ROPE_REEL_SPEED = 10`, `ROPE_MAX_SPEED = 30`, `ROPE_BOUNCE = 0.35`, `ROPE_CLEARANCE = 1.5`, `ROPE_MIN_LENGTH = 1.5`, `ROPE_MAX_PIVOTS = 16`
  - `interface RopeLine { pivots: Vec3[]; length: number; pull: number; reeling: boolean }`. `pivots[0]` is the anchor; `length` is the free part, from the last pivot to the ball; `pull` is what is left of the pull after firing; `reeling` says whether the last tick shortened the rope.
  - `findRopeHold(grid: VoxelGrid, unit: Pick<UnitState, 'pos' | 'aimYaw' | 'aimPitch'>): { point: Vec3; normal: Vec3; distance: number } | null`. First solid block within reach of `unit.pos` along its aim; the direction goes through `planarDir` on a strip.
  - `attachRope(hold, unit: UnitState): RopeLine`. The anchor sits 0.05 outside the face it hit. If the ball is grounded and the anchor is at least 30° above level, `pull` is `distance - rise + ROPE_CLEARANCE`, where `rise` is how far the anchor is above the ball. Else 0. It also sets `unit.fallStartY = unit.pos.y`, so a new latch wipes out the fall so far.
  - `lineIsClear(grid: VoxelGrid, a: Vec3, b: Vec3): boolean`
  - `ropeTotal(rope: RopeLine, ball: Vec3): number`
  - `stepRope(grid: VoxelGrid, unit: UnitState, rope: RopeLine, push: { x: number; z: number }, reel: number, waterLevel: number, dt: number, gravityScale?: number): { drowned: boolean; standing: boolean }`. `reel` is +1 in, −1 out.

- [ ] **Step 1: Write the failing tests**
  - `a hanging ball swings and keeps its height`: on a 15-block rope released at 45° with no keys, it reaches the far side no more than 0.6 blocks lower.
  - `pushing with the swing builds it up, and speed never passes 30`
  - `reels 10 blocks a second, no shorter than 1.5 and no longer than 30 in total, bends included`
  - `stopping a reel stops the ball`: reel in for 0.5 s from a dead hang, stop, and it rises less than 0.1 more.
  - `a shot straight up lifts the ball 1.4–1.6 blocks`, both at its highest and at rest; `under a low roof it lifts only as far as there is room`
  - `a shot at 45° or 60° at a roof 8, 15 or 22 up lifts the ball off flat ground into a swing`: after the first second it never touches the ground, with or without pumping.
  - `a reel key stops the pull`
  - `a level hold leaves the ball standing: it can walk to the end of the rope and no further, and off an edge it swings`
  - `bends around a ledge corner and straightens again on the way back`: pivots go 1, 2, 1, and the total length is the same before and after.
  - `a wall gives back 35% of the speed and no damage`
  - `skimming flat ground at speed keeps swinging`
  - `fired at the ground underfoot, or in a tunnel one ball high, nothing launches the ball`: 120 ticks, all speeds stay under 12 b/s and the ball stays out of rock.
  - `touching the sea drowns the ball`
  - `random swings never put the ball or the rope inside rock`: the three strip styles and three 3D presets including `alpine_ridge` and `canyon_mesa`, medium size, fixed seeds, at least 40 ropes each and 300 ticks each, a mix of standing and airborne starts aimed −60° to 85°, with changing push and reel. Only about 1 random try in 12 hits something on `alpine_ridge`, so loop until 40 rather than for a fixed number of tries. Every tick: `overlapsSolid` is false, `lineIsClear` holds for every segment, `ropeTotal <= 30.5`, all numbers finite.
- [ ] **Step 2: Run** `npx vitest run tests/sim/rope-physics.test.ts --testTimeout=60000`. Expected: FAIL.
- [ ] **Step 3: Implement `stepRope`.** This order ran on 18,157 random ropes in the prototype with zero failures:
  1. Reel first. A `reel` key sets `pull` to 0. Apply `reel`, or `pull` at reel speed until it is used up. Reeling in stops at 1.5 (a rope that starts shorter keeps its length). Reeling out stops when `ropeTotal` reaches 30. If the last tick shortened the rope and this one doesn't, take up to `ROPE_REEL_SPEED` of the ball's speed towards the last pivot away: that part was the reel, not the swing.
  2. **Standing** means ground within `GROUND_PROBE_DIST`, horizontal speed at most `MOVE_SPEED + 0.5`, and the ball no further than `length`. Then call `stepUnitMovement` with the push as the walk and no jump. If that takes the ball past `length`, restore its position and zero its horizontal speed. Go to 6.
  3. **Hanging:** if the rope is taut (within 0.05 of `length`), add the swing push. Add gravity; `holdOnPlane`.
  4. Find the next position. If it is further than `length` from the last pivot, move it onto that sphere and take the velocity from the move made. Cap the speed.
  5. Move there in sub-steps of at most 0.3 blocks, one axis at a time. A blocked axis stops and its velocity is multiplied by −0.35. If anything was hit, `length` grows to the actual distance.
  6. **Bend:** if the line from the last pivot to the ball is blocked, cast it from both ends. For each of the two blocks hit, try the points 0.05 outside its edges: on a strip its four corners on the plane, in 3D the shortest-path point on each of its 12 edges. Of those with a clear line to both the pivot and the ball, take the one giving the shortest path. Push it as a pivot and take its distance off `length`. If none works, or 16 pivots are in use, put the ball back where it was this tick with its velocity times −0.35.
  7. **Unbend:** while the line from the last-but-one pivot to the ball is clear, drop the last pivot and add its segment back to `length`.
  8. Set `fallStartY` to the ball's height, `settled` false, `grounded` from the ground probe. Report drowning with `isUnderWaterline` or `isOutOfBoard`, and whether this tick took the standing branch.
- [ ] **Step 4: Run it again.** Expected: PASS, in under 30 s.
- [ ] **Step 5: Commit** `feat(sim): rope physics that swings, reels and bends around corners`

### Task 4: The rope as a weapon-panel item

**Files:**
- Modify: `src/sim/game/Types.ts` (`WeaponId`, `ActiveToolState`, `PlayerInput.reel?: number`), `src/sim/game/Weapons.ts`, `src/sim/game/MatchEngine.ts`, `src/ui/MatchHud.ts` (icon `rope: '🪢'` only)
- Test: create `tests/sim/rope-tool.test.ts`; update counts in `tests/sim/roster-weapons.test.ts` (43 → 44, quick bar 8 → 9, and `WEAPON_ORDER.slice(37)` → `slice(38)`) and `tests/ui/ui-overlays.test.ts` (quick slots 8 → 9)

**Interfaces:**
- Consumes: everything in Task 3's block; `endTurnIdle` (Task 1); `leap` (Task 2).
- Produces:
  - `ActiveToolState` member `{ kind: 'rope'; swung: boolean; standing: boolean; restTime: number } & RopeLine`
  - `ROPE_LATCHES = 5` and `ROPE_REST_SECONDS = 0.3`, exported from `Weapons.ts`
  - on `MatchEngine`: `ropeLatchesLeft: number`, `releaseRope(): boolean`

- [ ] **Step 1: Write the failing tests**
  - `every team has unlimited rope in Classic, Forts and Side View; crates never hold it`
  - `F sticks it and uses a latch; a miss uses none; the sixth latch is refused`
  - `latches are back to 5 next turn`
  - `it passes through balls, crates and mines`
  - `Space or F lets go with all speed kept` (velocity unchanged but for one tick of gravity), and `the same press doesn't hop, flip or fire again`: hold the key 10 more ticks.
  - `letting go at 20 b/s while the ball touches flat ground keeps 20 b/s`, and `time running out at that moment waits for the landing`
  - `F again in mid-air latches again; a new latch resets the fall`
  - `fall damage counts from the release point or the top of the arc after it`
  - `no weapon change or shot while hanging; both work in mid-air after letting go`
  - `in 3D neither swinging nor steering after letting go turns the aim; on a strip A/D turns it`
  - `lets go after resting 0.3 s, but only after it has swung`; `walking with it attached doesn't count as resting`
  - `hurt, or a mine set off: lets go and the turn moves on as with the jetpack`; in 3D, steering in the retreat after the mine doesn't turn the aim
  - `time running out or skipping while hanging: the ball lands, then the turn passes, with no retreat window`
  - `using it doesn't end the turn and isn't counted in shotsFired`
  - `it can't be fired in the retreat window`
- [ ] **Step 2: Run** `npx vitest run tests/sim/rope-tool.test.ts --testTimeout=60000`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Weapon entry: copy the jetpack's shape. `id: 'rope'`, name `Rope`, short name `ROPE`, `initialAmmo: Infinity`, tip `Fire with [F] at rock above, swing, and let go with [Space]. 5 latches a turn.` It goes after `jetpack` in `WEAPON_ORDER` and the utility category, last in `QUICK_BAR_WEAPONS`, and in `FORTS_UNLIMITED_WEAPONS`. Leave it out of `CRATE_WEAPON_POOL` and `RETREAT_TIMING`.
  - `handleActingWeaponInput` gets a `'rope'` case calling `fireRope(active)`. It always pushes `WEAPON_FIRED`. It pushes no `BOUNCE` or other event at the anchor: that would show a hidden player's rope.
  - `stepActiveTool` gets a `'rope'` case, `stepRopeTool`, modelled on `stepJetpack`: `stepAllUnits` with `skipActiveUnit`, then `stepRope`, then crates and mines (mine retreat time from `mineRetreatSeconds(false)`), then damage, rest and timer checks.
  - Every way the rope can end (Space, F, rest, timer, skip, hurt, mine, CPU takeover) first calls one helper, `endRope(active)`. It clears the tool, sets `ropeFlight` and the two suppress flags below, and sets `active.grounded = false` unless the last tick was standing. Without that last part, the next step treats a skimming ball as walking and takes a fifth of its speed.
  - Letting go needs a new press: keep `prevJump` next to `prevFireHeld`. After letting go with Space, a `jumpSuppressed` flag blocks jumping until `input.jump` is false, as `chargeSuppressed` does for F.
  - A `ropeFlight` flag, set on letting go and cleared on landing or at the turn reset, turns off "movement turns the aim" in 3D.
  - The rope stays selectable with 0 latches; the prompt says there are none left. Firing then does nothing.
- [ ] **Step 4: Run it again, plus the two updated test files and `tests/sim/forts-match-engine.test.ts tests/sim/expanded-weapons.test.ts`, and `npm run typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(sim): the rope, with 5 latches a turn`

### Task 5: Online play and fog

**Files:**
- Modify: `src/net/Protocol.ts`, `src/net/FogFilter.ts`, `src/net/RemoteMatchView.ts`, `src/net/MatchSession.ts`, `server/GameRoom.ts`, `src/sim/game/Types.ts` (`MatchView.ropeLatchesLeft`)
- Test: `tests/net/protocol.test.ts`, `tests/net/fog-filter.test.ts`, `tests/net/match-session.test.ts`, `tests/server/multiplayer-integration.test.ts`

**Interfaces:**
- Consumes: `reel`, `backflip`, the rope tool state, `ropeLatchesLeft`, `releaseRope()`.
- Produces: `ClientInputPayload.reel?: number` (−1 to 1) and `.backflipPressed?: boolean`; snapshot field `ropeLatchesLeft`; `readonly ropeLatchesLeft: number` on `MatchView`.

- [ ] **Step 1: Write the failing tests**
  - Protocol: `accepts input with and without reel and backflipPressed; refuses reel 2 and a string`; `accepts a rope tool with 1–16 pivots; refuses 0, 17, NaN and a missing `reeling``.
  - Fog filter: `an opponent who can't see the ball gets no rope tool and no WEAPON_FIRED`, `ropeLatchesLeft is 5 for every opponent under fog`, `one who sees the ball gets every pivot`, `changing the engine's pivots doesn't change a snapshot already made`.
  - Session: `a local frame of several steps keeps reeling but flips once`; `online, a reel change is sent at once, and one double press sends backflipPressed once`.
  - Server: `a rope swing looks the same to both players`. Put solid blocks 10 above the active ball through `room.engine.grid` (as test 9 reaches it), fire, reel, let go. Both clients' snapshots show the same pivots, then no tool.
  - Server: `with fog on, the opponent's raw messages never contain "kind":"rope" or "weaponId":"rope"`.
  - Server: `jump and backflip in one batch still make a backflip`: peak above 4.5. The engine rule from Task 2 covers it.
  - Server: `a player dropping out mid-swing: the CPU takes over, the rope lets go, the turn ends`.
- [ ] **Step 2: Run the four files.** Expected: the new tests fail.
- [ ] **Step 3: Implement.**
  - Copy the rope's pivots in both `cloneActiveTool` functions.
  - `MatchSession`: later local sub-steps keep `reel` and drop `backflip`. Online, a reel change sends at once, like a fire edge. Movement doesn't clear the local aim while the rope is the active tool.
  - `GameRoom`: `reel` is held state and `backflip` is latched. The CPU takeover when the reconnect time runs out (line 729) and leaving on purpose (line 690) call `releaseRope()` next to `cancelCharge()`.
- [ ] **Step 4: Run the four files and `npm run typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(net): rope, hop and backflip online, hidden in fog`

### Task 6: Keys and pointing

**Files:**
- Create: `src/ui/ropeKeys.ts`
- Modify: `src/main.ts` (Space keydown, Shift keyup, `noteTorchBurn`, `buildHumanInput`, `resetInputState`), `src/ui/spentKeys.ts`
- Test: create `tests/ui/rope-keys.test.ts`; add to `tests/ui/spent-keys.test.ts`

**Interfaces:**
- Produces:
  - `BACKFLIP_TAP_SECONDS = 0.3`
  - `class JumpTaps { press(nowMs: number, canHop: boolean): 'jump' | 'backflip'; reset(): void }`. A press with `canHop` is a first press; the next one within 0.3 s is a backflip, and then it starts over.
  - `reelKeys(side: boolean): readonly string[]`: ↑/↓ in every view, plus W/S when `side`. `reelInput(held: ReadonlySet<string>, side: boolean): -1 | 0 | 1`, +1 is in.
  - `aimAtPoint(from: Vec3, to: Vec3): { yaw: number; pitch: number }`
- Consumes: `aimKeys`, `mapSideViewKeys` and `lookWithArrows` as they are since main's new controls (arrows and left-drag look around, I/J/K/L aim; Behind and FPS arrows aim); `spentKeys` in `main.ts` and `spendDirectionKeys` in `src/ui/spentKeys.ts`, which gains an optional third parameter `keys = DIRECTION_KEYS`.

- [ ] **Step 1: Write the failing tests**
  - `two presses within 0.3 s: jump, then backflip; a third is a jump again`; `0.31 s apart: two jumps`
  - `a press in the air is never a first press`: `press(0, false)`, `press(100, true)` gives `'jump'`, `press(200, false)` gives `'backflip'`.
  - `spending only the reel keys leaves A and D held`; `in 3D, W and S never reel`; `opposite reel keys cancel`
  - `while hanging, I/K aim, W/S and ↑/↓ only reel, and ←/→ swing in Side View`; `not hanging, the keys are main's`
  - `aimAtPoint gives the engine's yaw and pitch`: rebuild the direction from them for 20 points.
- [ ] **Step 2: Run** `npx vitest run tests/ui/rope-keys.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement and wire into `main.ts`.**
  - Space: `canHop` is grounded, no active tool, not charging, not knocked and not picking a target. While the rope is the active tool, Space always sets `pendingJump` and calls `JumpTaps.reset()`. The result sets `pendingJump` or a new `pendingBackflip`, which is cleared everywhere `pendingJump` is.
  - A Shift tap does nothing while the rope is the active tool, and never goes through `JumpTaps`.
  - While hanging, the reel keys give `reel` and nothing else: no aim, and `lookWithArrows` does nothing. I/K, and J/L in 3D, still aim. In Side View ←/→ swing like A/D. In Behind and FPS ←/→ still aim. When not hanging, every key does what it does on main.
  On the frame the rope lets go, move the held reel keys into `spentKeys`, next to where `noteTorchBurn` does it for the blowtorch. A/D and W/A/S/D stay movement.
  - Pointing: in Tabletop with the rope selected in `ACTING`, no drag in progress, `pointerOverCanvas` true and the pointer over a block, set the aim deltas to face a point 0.25 inside that block and set `strafe: true` so walking doesn't pull the aim away. Split the camera-ray part of `raycastPlacementSurface` into `terrainUnderPointer(clientX, clientY): Vec3 | null` and reuse it.
- [ ] **Step 4: Run it again, plus `tests/ui/side-controls.test.ts` and `npm run build`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): rope, hop and backflip keys, and pointing at a block in Tabletop`

### Task 7: Drawing the rope, and the on-screen text

**Files:**
- Modify: `src/render/EffectsRenderer.ts` (new `syncRope`, called from `syncEntities`), `src/render/CountryballMesh.ts` (`playBackflip(): void`), `src/main.ts` (`JUMP` with `flipUnitId` calls it), `src/ui/MatchHud.ts`, `src/audio/SoundEngine.ts`
- Test: `tests/render/effects-renderer.test.ts`, `tests/render/countryball-render.test.ts`, `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- Consumes: `findRopeHold`, `ropeLatchesLeft`, the rope tool state, `flipUnitId`.

- [ ] **Step 1: Write the failing tests**
  - `draws one piece per rope segment, ending at the ball, and hides them when it lets go`
  - `the ring shows only on the aiming player's screen, only with the rope selected, a latch left and a block in reach`
  - `a ball hidden in fog draws no rope`
  - `playBackflip turns the ball once backwards and ends upright`
  - HUD prompts, exact text (`n` = latches left, "latch" when 1):
    - hanging, Side View: `ROPE · n latches left · [A/D] swing · [W/S] reel · [Space] let go`
    - hanging, 3D: `ROPE · n latches left · [WASD] swing · [↑/↓] reel · [Space] let go`
    - selected, Side View: `ROPE · n latches left · [F] fire`
    - selected, 3D: `ROPE · n latches left · point at a block · [F] fire`
    - none left: `ROPE · no latches left this turn`
  - The Controls panel lists `Space` as `Hop / jump`, `Space ×2` as `Backflip` and `9` as `Rope`, and keeps `Hold Space`, `Arrows / drag` and `I J K L`.
- [ ] **Step 2: Run the three files.** Expected: the new tests fail.
- [ ] **Step 3: Implement.** Rope: a pool of 16 thin cylinders, stretched between points like the chute's strings, plus a small knob at the anchor. Ring: a flat torus on the block's face. The flip adds one full turn to the body's pitch over 0.9 s. Sound: `WEAPON_FIRED` for the rope plays the existing bat-swing whoosh. Update the "8-slot" comment and check that nine slots fit a 1280-wide window.
- [ ] **Step 4: Run the three files and `npm run build`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): draw the rope, its ring and the backflip`

### Task 8: The Side View camera makes room for the rope

**Files:**
- Modify: `src/render/HybridCamera.ts` (`updateSide`), `src/main.ts`
- Test: `tests/render/hybrid-camera.test.ts`

**Interfaces:**
- Produces: `setRopePoint(point: Vec3 | null): void`. `main.ts` calls it each frame: the anchor (`pivots[0]`) while hanging, else the hold under the aim while the rope is selected, else null. Only for the local player's own turn.

- [ ] **Step 1: Write the failing tests**
  - `an anchor 28 blocks above the ball comes into view with it`: within 1.5 s both are inside the free part of the screen: no higher than 0.65 of the half-height above the centre (the timer and prompt), no lower than 0.6 of it below (the weapon bar), and within 0.85 of the half-width.
  - `a point already in view moves nothing`
  - `with the point gone, the player's own zoom and height are back within 1.5 s`, also when they zoomed meanwhile.
  - `it never zooms out past the normal limit`
  - `after the player pans away, the rope doesn't pull the view back`
- [ ] **Step 2: Run** `npx vitest run tests/render/hybrid-camera.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep `distance` as the player's own zoom and add a separate eased `sideWiden`, used only in `updateSide`. Widen just enough for the box around the ball and the point to fit the free part of the screen. Then shift the view the least that brings both in, as a separate eased offset that never changes `target`, so the player's own height comes back by itself. Where the zoom limit or the strip's edge stops both from fitting, the ball wins.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(camera): Side View widens to show the rope`

### Task 9: Rope anchors in the map maker

**Files:**
- Create: `src/sim/voxel/RopeAnchors.ts`
- Modify: `src/sim/voxel/StripGenerator.ts` (`StripOptions.ropeAnchors?: boolean`)
- Test: create `tests/sim/rope-anchors.test.ts`

**Interfaces:**
- Produces:
  - `groundWithoutAnchor(grid: VoxelGrid, waterLevel: number, structures: readonly PlacedStructure[]): Array<{ x: number; y: number }>`
  - `addRopeAnchors(grid: VoxelGrid, rng: Rng, waterLevel: number, structures: readonly PlacedStructure[]): PlacedStructure[]`

- [ ] **Step 1: Record today's maps.** Before changing any code, hash `rawData()` for each style at small and medium size with seeds `a`, `b`, `c`. Put the hashes in the test `off, or not given, is exactly today's map`.
- [ ] **Step 2: Write the failing tests**
  - `with anchors on, no walkable ground is out of reach`: 3 styles, 3 sizes, 10 seeds each: `groundWithoutAnchor` is empty.
  - `the same seed gives the same map`
  - `the added rocks are at most 7 wide and cover at most 20% of the strip's width`
  - `every added rock has at least 4 clear rows beneath it, and the top 3 rows of the map stay empty`
  - `spawns still work`: as the "strip spawns" tests, with anchors on.
  - `the largest strip takes under 1 s of CPU time`, with `cpuMs()`.
- [ ] **Step 3: Run** `npx vitest run tests/sim/rope-anchors.test.ts --testTimeout=60000`. Expected: only the "today's map" test passes.
- [ ] **Step 4: Implement.** Walkable ground is a solid block with two clear rows above it, above the water, inside the sea margins. Skip the cells of `structures` and anything within 20 rows of the map top. An anchor is a hit 3 to 30 blocks from the ball's centre at 30° or more above level. Ground where every such ray hits something closer than 3 (a low tunnel) is exempt. While ground is left over, take the first such spot and try 60 random rocks (`floatingProfile`, 5–7 wide) 10–24 rows above it and up to 14 columns to either side, with 8 clear rows beneath. Place the one that covers the most leftover ground. If none fits, scan every position 4–24 rows up and 22 columns to either side with a 5-wide rock and 4 clear rows beneath. The scan is needed: random tries alone left one spot on 1 map in 180. Add each rock to `structures` at once, so its top never counts as ground; `generateStrip` returns them too. Use its own random stream, `${seed}:rope-anchors:${style}`, after everything else is drawn.
- [ ] **Step 5: Run it again, plus `tests/sim/strip-generator.test.ts tests/sim/structures.test.ts tests/sim/strip-spawns.test.ts`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(maps): optional rope anchors over all walkable ground`

### Task 10: The Rope Anchors setting

**Files:**
- Modify: `src/sim/game/Types.ts` (`MatchConfig.ropeAnchors?: boolean`), `src/sim/game/MatchEngine.ts` (the `generateStrip` call), `src/net/Protocol.ts`, `server/GameRoom.ts`, `src/ui/SetupOverlay.ts`, `src/ui/LobbyOverlay.ts`, `src/ui/lobbyPreview.ts`, `src/main.ts`. Follow `stripStyle` (when it shows, the preview, the generator) and `ballSelect` (an on/off setting) through every one of them, including `snapshotSetup` and `applySetup` in `SetupOverlay.ts`, which remember Custom Match.
- Test: `tests/net/protocol.test.ts`, `tests/ui/ui-overlays.test.ts`, `tests/ui/lobby-overlay.test.ts`, `tests/ui/lobby-preview.test.ts`, `tests/storage/setup-prefs.test.ts`, `tests/server/multiplayer-integration.test.ts`

- [ ] **Step 1: Write the failing tests**
  - Setup and lobby: `Rope Anchors (Off / Everywhere) shows only for Side View, starts Off, and reaches the match config`. In the lobby only the host can change it, and the summary lists it.
  - `Custom Match remembers it, and Reset to defaults turns it off`
  - `the map preview changes when it does`: both preview keys differ.
  - `the title screen's Side View button starts with it off`
  - Protocol: `ropeAnchors must be a boolean`.
  - Server: `with it on, both clients and the server have the same strip`, and it equals `generateStrip` run again in the test with the same options, whose returned structures leave no ground without a hold.
- [ ] **Step 2: Run the six files.** Expected: the new tests fail.
- [ ] **Step 3: Implement** with the pill-button pattern of Strip Style. It is sent only when the mode is `side`.
- [ ] **Step 4: Run the six files and `npm run build`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Rope Anchors setting for Side View`

### Task 11: Whole-game check (controller)

- [ ] **Step 1:** Full suite in four shards, `npm run build`, and the final Opus review with one fix wave.
- [ ] **Step 2: Real browser** (built server on port 8791, `HOST=127.0.0.1`, scratch `DATA_DIR`): cross a gap by rope in Side View and in 3D Tabletop, a hop, a backflip, the ring, the wider camera, key 9, the Controls panel, Rope Anchors on, and Space held from the CPU's turn into yours, which must not hop. No page errors.
- [ ] **Step 3: Two browsers in one room:** both show the same swing. With fog on, the opponent sees nothing of it.
- [ ] **Step 4:** Measure a frame and a server tick while swinging against main: no slower than 5%.
- [ ] **Step 5:** Tick TASK-29's boxes by hand; add a backlog entry only for what is left over. Commit `docs: tick TASK-29`.
- [ ] **Step 6:** Offer the finishing menu. No push, pull request, merge or deploy without the owner's OK.
