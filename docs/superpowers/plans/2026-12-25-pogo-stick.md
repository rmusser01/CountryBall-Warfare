# Pogo Stick Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A Pogo Stick you bounce around on for free, whose landing on an enemy is your attack.

**Architecture:** One more `ActiveToolState`, like the jetpack, stepped by `MatchEngine`. Its numbers and pure
rules live in `src/sim/game/Pogo.ts`. The server runs it; browsers send the held jump key and draw the stick.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-25-pogo-stick-design.md`

## Global Constraints

- Bounce heights 3, 5, 7, 9 blocks. Stomp damage 15 at a 3-block drop, 35 at 9, at most 45.
- Knockback 24: above the Diplomatic Poke (16), below the bat (34).
- 2 per team, also in Forts; one use a turn; in the crate pool; not in the quick bar.
- `GRAVITY`, `MOVE_SPEED`, `JUMP_SPEED`, the fall limit and the CPU planner don't change.
- A hidden ball's stick, and the fact that it was used, never reach an opponent.
- Commit only when the owner asks. Never push. Port 8787 is the owner's: never use it.
- Full suite: four shards side by side, `npx vitest run --shard=$i/4 --reporter=dot --testTimeout=60000`.

## Review Focus

1. Space still held when you get off: the ball must not hop by itself (Task 1).
2. An enemy standing in a tunnel under the floor you land on: not hit (Task 1).
3. The player disconnects mid-bounce and the CPU takes over: the stick goes and the match carries on (Task 2).
4. A slow frame that runs several steps: Space must count as held in all of them (Task 2).
5. A mine goes off on the landing that stomps someone: the attack's Retreat Time still applies (Task 1).

---

### Task 1: The rules

**Files:** Create `src/sim/game/Pogo.ts`, `tests/sim/pogo.test.ts`. Modify `src/sim/game/Types.ts`,
`src/sim/game/Weapons.ts`, `src/sim/game/MatchEngine.ts`, and the weapon-list tests
(`roster-weapons`, `expanded-weapons`, `fort-blueprints`).

**Interfaces (produces):**
- `WeaponId` gains `'pogo'`. `ActiveToolState` gains `{ kind: 'pogo'; bounce: number; topY: number }`
  (`bounce` indexes `POGO_HEIGHTS`, `topY` is the highest point since the last bounce).
- `SimEvent`: `JUMP` gains `pogo?: number` (the bounce index); `MELEE_STRIKE.kind` gains `'stomp'`.
- `MatchView.pogoUsedThisTurn: boolean`; `MatchEngine.detachPogo(): boolean`.
- `Pogo.ts`: `POGO_HEIGHTS`, `nextBounce(bounce, held): number`, `bounceSpeed(bounce): number`,
  `stompDamage(drop): number`, `landsOn(rider: Vec3, other: Vec3): boolean`.

- [x] **Step 1:** Write `tests/sim/pogo.test.ts`, each in 3D and Side View where it makes sense:
  - held Space peaks at 3, 5, 7, 9, 9 blocks (within 0.4); no Space stays at 3; letting go drops back to 3
  - a landing from 30 blocks up does no damage; after `detachPogo()` at 30 up it does
  - using it takes one of 2, and a second use in the turn is refused
  - after `detachPogo()` the phase is still `ACTING`, a shotgun fires, and held Space doesn't hop
  - landing on an enemy: damage 15 from 3 blocks, thrown away from the rider, tool gone, phase `RETREAT`
  - `stompDamage`: 3 → 15, 9 → 35, 12 → 45, 40 → 45, 1 → 15
  - Overcharge doubles it
  - standing beside an enemy, or above one in a tunnel under the floor: no damage
  - a teammate takes no damage and the rider bounces again
  - two enemies underneath: only the nearer is hit
  - the timer runs out in mid-air: the turn ends only after landing, with no `RETREAT` and no damage
  - landing in the sea drowns
- [x] **Step 2:** Run `npx vitest run tests/sim/pogo.test.ts`. Expected: fails, no such module.
- [x] **Step 3:** Implement. Steering eases the horizontal speed towards keys × `MOVE_SPEED`, or towards 0
  with no keys. `fallStartY` follows the ball, as with the glide chute. `landsOn`: centres within two
  collision radii, and the rider at least 60% of that distance above.
- [x] **Step 4:** Run the file again, then `npx tsc --noEmit`. Expected: tests pass; the compiler names every
  place left for Tasks 2 and 3.

### Task 2: Online, fog and keys

**Files:** Modify `src/net/{Protocol,FogFilter,RemoteMatchView,MatchSession}.ts`, `server/GameRoom.ts`,
`src/main.ts`. Test: `tests/net/{protocol,fog-filter,remote-match-view}.test.ts`, `tests/sim/pogo.test.ts`.

**Interfaces:** Consumes Task 1. Produces the action `{ kind: 'detach_pogo' }` and `detachPogo(): boolean`
on both match sessions.

- [x] **Step 1:** Tests: the snapshot check takes `bounce` 0–3 with a finite `topY` and refuses -1, 4, 1.5,
  NaN; `pogoUsedThisTurn` must be a boolean; `detach_pogo` parses; fog hides the tool and
  `pogoUsedThisTurn`; `detachPogo()` sends the action online; Space held through a 3-step frame still
  counts on landing.
- [x] **Step 2:** Run them. Expected: fail.
- [x] **Step 3:** Implement next to the jetpack's lines. Where `GameRoom` calls `releaseRope()`, also call
  `detachPogo()`.
- [x] **Step 4:** Run them. Expected: pass.

### Task 3: What you see and hear

**Files:** Modify `src/ui/MatchHud.ts`, `src/render/EffectsRenderer.ts`, `src/audio/SoundEngine.ts`,
`src/main.ts`. Test: `tests/ui/ui-overlays.test.ts`, `tests/render/effects-renderer.test.ts`,
`tests/audio/sound-engine.test.ts`.

**Interfaces:** Consumes Task 1. Produces the scene group named `pogo-stick`.

- [x] **Step 1:** Tests: the prompt reads `POGO STICK · hold [Space] higher · [WASD] steer · [X] get off`
  (`[A/D]` in Side View); clicking the weapon while riding gets off; the slot locks after use; the stick
  shows only while a visible ball rides it, and its foot never goes below the ground; a higher bounce
  sounds higher.
- [x] **Step 2:** Run them. Expected: fail.
- [x] **Step 3:** Implement. The pole slides up through the ball as the spring squashes against the ground.
- [x] **Step 4:** Run them, then `npm run typecheck`. Expected: pass, no errors.

### Task 4: Check it for real

- [x] Full suite in four shards and `npm run build`. Expected: all pass.
- [x] Play it in the browser in 3D and in Side View: bounce, steer, get off and shoot, stomp an enemy.
