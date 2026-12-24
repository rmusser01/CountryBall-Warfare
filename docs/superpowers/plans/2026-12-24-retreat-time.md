# Retreat Time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** The attacking ball can move for a configurable time after attacking.

**Architecture:** One timing table in `Weapons.ts`; the engine enters the existing `RETREAT` phase
from three places (shot resolves at once, shot first lands, resolution finished). The setting
travels with `turnSeconds`.

**Tech Stack:** TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-retreat-time-design.md`

## Global Constraints

- Options Off / 3s / 5s / 10s; default 5 in local setup and new rooms.
- `MatchConfig.retreatSeconds?: number`; absent means 0, so saved configs and tests keep today's behaviour.
- Server accepts 0 to 10 only.
- No new HUD or camera modes, no end-early button.

## Review Focus

- Own shot hurts you before the window: no window.
- Attack on the last second of the turn timer (including drill, blowtorch, one shotgun shell): full window.
- The last enemy dies: match ends, no window.
- A thrown shot drops in the water without hitting anything: still a window.
- Setting Off: identical to today (all existing tests pass unchanged).

---

### Task 1: Engine rule

**Files:** `src/sim/game/Types.ts`, `src/sim/game/Weapons.ts`, `src/sim/game/MatchEngine.ts`;
test `tests/sim/retreat.test.ts`.

**Produces:** `MatchConfig.retreatSeconds`; `RETREAT_TIMING: Partial<Record<WeaponId, 'fire' | 'land' | 'done'>>`
(absent = not an attack), rows as in the spec table.

- [ ] Write failing tests, one per spec row plus each Review Focus line.
- [ ] Implement:
  - `canRetreat()`: attack weapon selected, window not yet taken this turn, acting ball alive and
    unhurt, more than one team alive, no pending second shell, seconds > 0.
  - seconds = `max(WEAPONS[w].retreatSeconds, config.retreatSeconds)`; a CPU team with no projectile
    in the air gets only the weapon's own value.
  - `enterResolving()` goes to `RETREAT` for `'fire'`; `stepResolving` does so for `'land'` once a
    projectile has hit, bounced, drowned or detonated; `finishResolving` catches the rest.
  - Turret overwatch waits while `canRetreat()`.
  - `stepRetreat` also steps fire embers.
  - Any loss of the acting ball's HP sets `activeUnitDamagedThisTurn`.
- [ ] `npx vitest run tests/sim` passes. Commit.

### Task 2: The match setting

**Files:** `src/net/Protocol.ts`, `server/GameRoom.ts`, `src/net/RemoteMatchView.ts`,
`src/ui/SetupOverlay.ts`, `src/ui/LobbyOverlay.ts`; tests beside the existing turn-timer ones.

**Consumes:** `MatchConfig.retreatSeconds`.

- [ ] Write failing tests: protocol rejects -1 and 11 and accepts 0; a room patch reaches the match
  config; the lobby renders "Retreat Time" and sends `{ retreatSeconds }`.
- [ ] Mirror `turnSeconds` in each file; `data-retreat-seconds` on the pills; lobby summary row.
- [ ] `npm test` and `npm run typecheck` pass. Commit.
