# Medium 3D Push, Side View Button, Weapon Carry-over Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hits in 3D throw balls 5-13 blocks instead of 16-31, Side View starts from the title screen, and each team keeps its own last weapon.

**Architecture:** The push scale and the skid grip depend on `grid.strip`, inside the shared physics, so server and local matches behave the same with no protocol change. The engine remembers one weapon per team. The title button sends an ordinary `MatchConfig`.

**Tech Stack:** TypeScript, vitest 3, three.js (untouched).

**Spec:** `docs/superpowers/specs/2026-12-24-push-and-small-fixes-design.md`

## Global Constraints

- In 3D (`grid.strip` false): ranged push x **0.76**, skid friction angle **50** degrees. On a strip: x1 and **24** degrees, exactly as today.
- Ranged push means `applyExplosion` and the SMG, Sniper and Shotgun hits. Bat, Uppercut, Poke, Battle Axe, Blowtorch, fire embers and the orbital laser keep their push.
- Damage, blast radii, spawns, the CPU planner and the network protocol don't change.
- Quick Play stays one click and stays 3D Classic.
- Commit trailer: `Co-Authored-By: <the implementer's own model name> <noreply@anthropic.com>`. Never push. Never `git stash`. Port 8787 is the owner's live game: never use it.
- Run tests with `--testTimeout=60000`. If `country-composer`, `country-shapes`, `map-sizes` or `polygon-rasterizer` fails, rerun that file alone before treating it as real.

## Review Focus

1. A custom map is selected in Custom Match, then the Side View button is clicked: Side View must start, not the custom map (Task 3, and the browser check in Task 4).
2. A team's remembered weapon ran out of ammo: it must start on the bazooka, not on an empty weapon (Task 2).
3. A crate drops between turns: the weapon shown during the drop must already be the new team's (Task 2).
4. A team is eliminated or skipped in a 3-team match: the next team still gets its own weapon (Task 2).
5. A ball knocked onto a steep 3D slope must come to rest and let the turn end (Task 1).

---

### Task 1: Medium push and more grip in 3D

**Files:**
- Modify: `src/sim/physics/PhysicsStepper.ts` (constants near line 50, `skid` near 308 and its one call near 338)
- Modify: `src/sim/physics/Explosion.ts:119-121`
- Modify: `src/sim/game/MatchEngine.ts` (the three identical `applyKnockback(unitHit.unit, scale3(kbDir, def.knockbackStrength))` lines: SMG, Sniper, Shotgun)
- Test: `tests/sim/skidding.test.ts`, `tests/sim/wave2-critters.test.ts:234`

**Interfaces:**
- Produces, from `PhysicsStepper.ts`:
  - `export const PUSH_SCALE_3D = 0.76;`
  - `export const SKID_FRICTION_ANGLE_3D_DEG = 50;` (`SKID_FRICTION_ANGLE_DEG = 24` stays, now for strips)
  - `export function rangedPush(grid: VoxelGrid, strength: number): number` returns `grid.strip ? strength : strength * PUSH_SCALE_3D`

- [ ] **Step 1: Make the skid tests cover both kinds of grid**

In `skidding.test.ts`, give `terrain` and `flat` a last parameter `strip = false`. When true they build `new VoxelGrid(sizeX, sizeY, 8, { strip: true })` and fill all 8 rows. `standingBall` uses `z = grid.strip ? grid.planeZ : 6.5`.

- [ ] **Step 2: Write the failing tests**

Existing tests keep their assertions but run on a **strip**: "a horizontal knock of 14 slides the ball 4–9 blocks", both "above the friction angle" cases, "a long 1:1 slope takes no fall damage", "knocked off a ledge", and "slides in and drowns". Add their 3D versions:

```ts
describe('in 3D a knocked ball grips more', () => {
  it('a horizontal knock of 14 slides it 2–4 blocks on flat ground', () => {
    const grid = flat();
    const d = skid(grid, standingBall(grid, 20.5), { x: 14, y: 0, z: 0 });
    expect(d).toBeGreaterThan(2);
    expect(d).toBeLessThan(4);
  });

  it.each([['2:3', 2, 3], ['1:1', 1, 1]])('a gentle knock on a %s slope stops within 4 blocks', (_n, rise, run) => {
    const grid = terrain(stairs(rise, run, 80, 20));
    const u = standingBall(grid, 5.5);
    expect(skid(grid, u, { x: 4, y: 0, z: 0 })).toBeLessThan(4);
    expect(u.settled).toBe(true);
    expect(u.moveState).toBe('normal');
  });

  it('a gentle knock on a 1:1 slope above the sea does not drown it', () => {
    const grid = terrain(stairs(1, 1, 40, 2), 64, 50);
    const u = standingBall(grid, 5.5);
    skid(grid, u, { x: 4, y: 0, z: 0 }, 12);
    expect(u.alive).toBe(true);
  });

  it('a hard knock off a tall ledge still takes fall damage', () => {
    const grid = terrain((x) => (x < 30 ? 40 : 15));
    const u = standingBall(grid, 26.5);
    skid(grid, u, { x: 20, y: 0, z: 0 });
    expect(u.pos.x).toBeGreaterThan(30);
    expect(u.hp).toBeLessThan(100);
  });
});

describe('how far a blast throws a ball on flat ground', () => {
  /** Blast `off` blocks beside a standing ball: how far the ball ends up from where it stood. */
  function thrown(strip: boolean, id: 'falcon' | 'grenade', off: number): number {
    const grid = terrain(() => 20, 128, 60, 24, strip);
    const u = standingBall(grid, 40.5);
    const x0 = u.pos.x;
    const w = WEAPONS[id];
    applyExplosion(grid, [u], { x: x0 - off, y: u.pos.y - 0.4, z: u.pos.z }, w.blastRadius, w.maxDamage, w.knockbackStrength);
    for (let i = 0; i < ticks(30) && !u.settled; i++) stepUnitMovement(grid, u, STILL, false, 0, FIXED_DT);
    return u.pos.x - x0;
  }

  it('is 5–13 blocks in 3D (owner figure)', () => {
    for (const [id, off] of [['falcon', 1.6], ['falcon', 3.5], ['grenade', 1.6], ['grenade', 3.5]] as const) {
      const d = thrown(false, id, off); // measured: 13.4, 8.9, about 10, about 6
      expect(d).toBeGreaterThanOrEqual(5);
      expect(d).toBeLessThan(13.5);
    }
  });

  it('is unchanged in Side View', () => {
    expect(thrown(true, 'falcon', 1.6)).toBeCloseTo(31.9, 0);
    expect(thrown(true, 'falcon', 3.5)).toBeCloseTo(22.6, 0);
  });
});

it('guns push at 0.76 in 3D, melee at full strength', () => {
  // arena(gap) is the existing helper; fire once and read the enemy's speed on the tick it becomes knocked.
  expect(speedWhenKnockedBy('sniper', 12)).toBeCloseTo(WEAPONS.sniper.knockbackStrength * 0.76, 0);
  expect(speedWhenKnockedBy('poke', 2)).toBeCloseTo(WEAPONS.poke.knockbackStrength, 0);
});
```

`speedWhenKnockedBy(weapon, gap)` is `knockedBy`'s loop, returning `Math.hypot(vel.x, vel.y, vel.z)`; share the loop rather than copying it.

Two more existing tests change because balls settle sooner in 3D:
- "RESOLVING does not finish while any unit is knocked": `ticks(0.8)` becomes `ticks(0.5)` (36 ticks measured).
- "a Forts engine slides a knocked ball as far as plain flat ground does": `toBeGreaterThan(4)` becomes `toBeGreaterThan(2)`.

- [ ] **Step 3: Run them to see them fail**

Run: `npx vitest run tests/sim/skidding.test.ts --testTimeout=60000`
Expected: the new 3D tests FAIL (the ball goes too far); the strip tests PASS.

- [ ] **Step 4: Implement**

Add the constants and `rangedPush`. `skid` takes the friction coefficient as a parameter, chosen by the caller from `grid.strip`. Use `rangedPush` in `applyExplosion` and in the three gun lines. Update the comments that say 24 degrees so they name both angles.

- [ ] **Step 5: Fix the Winged Hussar test's timing**

It steps 90 ticks and then expects `RESOLVING`, but the turn now ends sooner. Step one tick at a time, up to 90, until the `EXPLOSION` of radius 7.0 appears, then assert `activeTool` is null and `phase` is `'RESOLVING'`.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run tests/sim --testTimeout=60000` and `npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 7: Commit** as `feat(physics): medium push and more grip in 3D (TASK-49)`

---

### Task 2: Each team keeps its own last weapon

**Files:**
- Modify: `src/sim/game/MatchEngine.ts` (`enterTurnEnd` near 1087, `enterActing` near 1053, the turn change near 4142 just after `pickNextAliveUnit`)
- Test: `tests/sim/match-engine.test.ts`

**Interfaces:**
- Produces: `private readonly lastWeaponByTeam = new Map<number, WeaponId>()` in `MatchEngine`. Nothing outside the engine uses it; `selectedWeapon` stays the only public field.

- [ ] **Step 1: Write the failing tests**

A `describe('each team keeps its own weapon')` block, using the file's existing config and stepping helpers. End turns with `engine.skipTurn()` and step to the next `ACTING`:

1. `a team never starts on the other team's weapon`: team 0 selects `mortar` and skips. Team 1 starts on `'bazooka'`, selects `hussar` and skips. Team 0 starts on `'mortar'`; after it skips, team 1 starts on `'hussar'`.
2. `a weapon that ran out falls back to the bazooka`: team 0 selects `mortar`, then `engine.teams[0].ammo.mortar = 0`, then skips. On team 0's next turn, `selectedWeapon` is `'bazooka'`.
3. `the new team's weapon already shows while a crate drops`: `crateIntervalTurns: 1`; team 0 selects `mortar` and skips; step until `phase === 'CRATE_DROP'`; `selectedWeapon` is `'bazooka'`.
4. `with three teams, an eliminated team does not shift the others' weapons`: teams 0, 1 and 2 pick `mortar`, `cluster` and `sniper` in turn. Kill team 1's balls. Team 0 starts on `'mortar'`, then team 2 on `'sniper'`.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/sim/match-engine.test.ts -t "keeps its own weapon" --testTimeout=60000`
Expected: FAIL (a team starts on the previous team's weapon).

- [ ] **Step 3: Implement**

`enterTurnEnd` stores `selectedWeapon` for `activeTeamIndex`. At the turn change, right after `pickNextAliveUnit`, set `selectedWeapon` to the stored weapon if that team still has ammo for it, else `'bazooka'`. Delete the ammo check in `enterActing`: the turn change now covers it, and `selectWeapon` already refuses empty weapons.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/sim tests/net tests/server --testTimeout=60000`
Expected: PASS.

- [ ] **Step 5: Commit** as `fix(engine): each team starts on its own last weapon (TASK-28)`

---

### Task 3: Side View on the title screen

**Files:**
- Modify: `src/ui/SetupOverlay.ts:477-493` (title menu, after Quick Play)
- Modify: `src/main.ts:2695` (`onStartMatch`)
- Test: `tests/ui/ui-overlays.test.ts` (beside the Quick Play test near line 438)

**Interfaces:**
- Consumes: `menuButton`, `createQuickPlayTeams()`, `getCurrentConfig()`, `callbacks.onStartMatch`, all in `SetupOverlay.ts`.
- Produces: a button with class `setup-sideview-btn`, label `⛰ Side View`, subtitle `You vs CPU · Seen from the side, 4 on 4`.

- [ ] **Step 1: Write the failing test**

`starts Side View from the title screen whatever Custom Match is set to`. Click `.setup-sideview-btn` three times: on a fresh overlay, after choosing Forts in Custom Match, and after selecting a custom map with `setCustomMaps` (as the test near line 3462 does). Each time the config passed to `onStartMatch` must match:

```ts
expect.objectContaining({ gameMode: 'side', stripStyle: 'random', fogOfWar: false })
```

It must also have the Quick Play teams (`['poland', 'uk', 'usa', 'israel']` for the human, `['germany', 'russia', 'nepal', 'reichtangle']` for a `'normal'` CPU) and no `customMapId`, `customMapName` or `customWaterLevel`. After the clicks, the Custom Match settings must be unchanged: `getCurrentConfig().gameMode` is still what was chosen there.

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run tests/ui/ui-overlays.test.ts -t "Side View from the title" --testTimeout=60000`
Expected: FAIL (no such button).

- [ ] **Step 3: Implement**

Add the button after Quick Play. Its config is `getCurrentConfig()` without the three custom-map fields, plus the values above.

In `main.ts`, a custom map selected in setup wins over the config, so Side View must skip that: `targetCustomId` is `null` when `config.gameMode === 'side'`. The selection itself stays, so Custom Match still shows it afterwards.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/ui --testTimeout=60000` and `npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit** as `feat(ui): Side View on the title screen (TASK-34)`

---

### Task 4: Whole-branch check (run by the controller, not a subagent)

- [ ] **Step 1:** Run the full suite as four shards side by side (`npx vitest run --shard=N/4 --testTimeout=60000`), then `npm run typecheck` and `npm run build`. Expected: all pass.
- [ ] **Step 2:** Rerun the CPU matches on the finished code (four 3D maps and Side View, 6 matches each). Expected: 3D near 56-80% and Side View near 30% of hits on a full-health ball killing it. Put the numbers in the pull request.
- [ ] **Step 3:** Browser check of the built server on port 8791 (`HOST=127.0.0.1`, scratch `DATA_DIR`):
  - The title menu fits at 1280x720 with the new button.
  - Side View starts from it, also with a custom map selected in Custom Match.
  - Quick Play still starts 3D.
  - After a CPU turn, the human's turn shows the human's own weapon.
  - No page errors.
- [ ] **Step 4:** Tick the finished criteria in TASK-28, TASK-34 and TASK-49 and add their final summaries. TASK-49 #4 (the owner's playtest) stays open. Commit as `chore(backlog): TASK-28, 34 and 49 built`.
