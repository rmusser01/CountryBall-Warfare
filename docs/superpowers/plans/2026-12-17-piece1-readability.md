# Piece 1: Readability (Health Bars, Team Panel, Deaths & Graves, Editor Data-Loss Fix) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every match readable at a glance (health bar with damage feedback on each ball, a full roster team panel, a death animation that leaves a grave) without leaking anything hidden by fog, and stop the level editor from losing unsaved work.

**Architecture:** Most of the work is render and UI. Two pieces touch the server or sim, both small and deterministic:
- The server stops sending enemy team totals and the enemy next-ball cursor under fog.
- The sim lengthens the turn end so death animations finish before the camera moves on.

The new files are:
- the team panel (`src/ui/TeamPanel.ts`), a pure model function plus a DOM class;
- the graves (`src/render/GraveField.ts`), a persistent three.js group;
- the editor draft store (`src/storage/EditorDraftStore.ts`).

`main.ts` wires these into the existing event and frame loops.

**Tech Stack:** TypeScript, three.js 0.174, Vite 6, vitest 3 (node env, FakeElement DOM in UI tests), `ws` server.

**Spec:** `docs/superpowers/specs/2026-12-17-readability-teams-radar-editor-design.md` (§4 Piece 1). Read it first.

**Branch / workspace:** create a **new worktree** from `origin/main` (superpowers:using-git-worktrees), branch `feat/readability`. Do not build in `.worktrees/countryball-warfare`: the owner's LAN game server (`npm start`) serves that worktree's `dist/`, and rebuilding there changes the game under LAN players. Copy the spec and this plan into the new worktree and commit them with Task 1.

## Global Constraints

- `src/sim/` stays pure TypeScript and deterministic: `FIXED_DT`, seeded RNG, no `Math.random()`, no DOM/three imports.
- Fog gating on every new event, visual and sound. Nothing new may reveal hidden-enemy positions, HP, or deaths: not the team panel, pop-up numbers, graves, or turn timing.
- Every new three.js geometry/material/texture is disposed (`dispose()` paths, `clear()` between matches).
- User-supplied text only via `textContent`, never `innerHTML`.
- Works offline (one browser, local `MatchEngine` as the view) and online (`RemoteMatchView`, server authoritative).
- Online message limit `MAX_WS_PAYLOAD_BYTES` = 2.5 MB (no new large payloads in this piece).
- Do not lose a player's editor work (spec anti-goal).
- Unit ids are `t{teamIndex}_u{slot}` where `slot` is the index into `config.teams[teamIndex].nations`; a team's units in `view.units` order are in slot order.
- `UNIT_START_HP = 100`, `UNIT_MAX_HP = 150` (health crates can push HP above 100).

## Review Focus

1. **Online rejoin under fog.** A player reconnects mid-match while enemies are hidden. The team panel must show "?" for hidden enemy balls, never stale or full HP; the player's own team stays exact. *Test: Task 4, `shows ? for enemies never seen by this viewer`.*
2. **Hot-seat with fog.** Two humans share a screen. On team B's turn the panel must not show HP that only team A saw. *Test: Task 4, `keeps separate memory per viewer team`.*
3. **Hidden enemy dies, then its spot is seen.** Until the spot is seen, nothing changes: the panel still shows the ball alive at its last-seen HP, there's no grave, and turn timing is the same. Once the spot is seen, the panel shows the ball fallen and a grave appears without animation. *Tests: Task 2 `fog on: turn end is always DEATH_ANIM_SECONDS`, Task 4 `hidden death stays alive until seen`, Task 5 `adds an unanimated grave at rest height`.*
4. **Ball dies over the void or drowns.** No grave floating in the air or sitting under water. *Test: Task 5, `findGraveRestY returns null over the void and at or below the water`.*
5. **Browser storage is full when the editor draft saves.** No exception; the leave prompt still works. *Test: Task 6, `save returns false when storage throws`.*

---

### Task 1: Server stops leaking enemy team HP and next-ball under fog

**Files:**
- Modify: `src/net/Protocol.ts:113-122` (`TeamSnapshot`), `src/net/Protocol.ts:1150-1160` (team validator)
- Modify: `src/net/FogFilter.ts:142-151` (`buildTeamSnapshot` teams map)
- Modify: `src/net/RemoteMatchView.ts:546-557` (`applySnapshot` teams)
- Modify: `src/sim/game/Types.ts:421-429` (doc comment on `TeamState.nextUnitCursor`)
- Test: `tests/net/fog-filter.test.ts`, `tests/net/remote-match-view.test.ts`

**Interfaces:**
- Produces: `TeamSnapshot.totalHp: number | null` and `TeamSnapshot.nextUnitCursor: number | null`; `null` means hidden by fog. On clients, `TeamState.nextUnitCursor === -1` means unknown, and `RemoteMatchView.getTeamTotalHp(i)` returns `0` for unknown. Task 4 relies on `nextUnitCursor < 0` meaning "no next-ball ring".

- [ ] **Step 1: Set up the worktree and branch** (see header). Commit the spec and plan: `git add docs/superpowers && git commit -m "docs: Piece 1 readability spec and plan"`.

- [ ] **Step 2: Write the failing tests** in `tests/net/fog-filter.test.ts` (reuse `makeFogEngine`; the team-1 unit at (100,100) is outside team 0's vision radius 20):

```ts
it('hides enemy totalHp and nextUnitCursor under fog but keeps the viewer team', () => {
  const engine = makeFogEngine(true);
  engine.phase = 'ACTING';
  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
  const snap = buildTeamSnapshot(engine, 0);
  expect(snap.teams[0].totalHp).toBe(engine.getTeamTotalHp(0));
  expect(snap.teams[0].nextUnitCursor).toBe(engine.teams[0].nextUnitCursor);
  expect(snap.teams[1].totalHp).toBeNull();
  expect(snap.teams[1].nextUnitCursor).toBeNull();
  expect(parseServerMessage(JSON.stringify({ type: 'match_tick', tick: 1, snapshot: snap, events: [] })).ok).toBe(true);
});

it('sends every team total when fog is off or the match is over', () => {
  const off = makeFogEngine(false);
  expect(buildTeamSnapshot(off, 0).teams[1].totalHp).toBe(off.getTeamTotalHp(1));
  const over = makeFogEngine(true);
  over.phase = 'MATCH_OVER';
  expect(buildTeamSnapshot(over, 0).teams[1].nextUnitCursor).toBe(over.teams[1].nextUnitCursor);
});

it('rejects a non-number, non-null team totalHp', () => {
  const engine = makeFogEngine(false);
  const snap = buildTeamSnapshot(engine, 0) as unknown as { teams: { totalHp: unknown }[] };
  snap.teams[1].totalHp = 'lots';
  expect(parseServerMessage(JSON.stringify({ type: 'match_tick', tick: 1, snapshot: snap, events: [] })).ok).toBe(false);
});
```

In `tests/net/remote-match-view.test.ts`, following that file's existing snapshot fixture, add `treats null team totals as unknown`. Apply a tick whose `teams[1]` has `totalHp: null, nextUnitCursor: null`, then assert `view.getTeamTotalHp(1) === 0` and `view.teams[1].nextUnitCursor === -1`.

- [ ] **Step 3: Run them and confirm they fail**

Run: `npx vitest run tests/net/fog-filter.test.ts tests/net/remote-match-view.test.ts`
Expected: the new tests FAIL (totals are numbers; the null fixture fails validation).

- [ ] **Step 4: Implement.**
  - In `buildTeamSnapshot`, compute `const hidden = fogActive && team.index !== viewerTeamIndex`, then set `nextUnitCursor: hidden ? null : team.nextUnitCursor` and `totalHp: hidden ? null : engine.getTeamTotalHp(team.index)`.
  - In the validator, accept `null` or a finite number for both fields.
  - In `RemoteMatchView.applySnapshot`, skip `teamTotalHp.set` when the value is null, and use `nextUnitCursor: t.nextUnitCursor ?? -1`.
  - Document `-1` on `TeamState.nextUnitCursor`.

- [ ] **Step 5: Run the net tests and confirm they pass**

Run: `npx vitest run tests/net tests/server`
Expected: all PASS.

- [ ] **Step 6: Commit**: `git commit -am "fix(fog): stop sending enemy team HP totals and next-ball cursor under fog"`

---

### Task 2: Turn end waits for death animations (sim)

**Files:**
- Modify: `src/sim/game/Types.ts` (export the constant next to `UNIT_START_HP`)
- Modify: `src/sim/game/MatchEngine.ts`: `enterTurnEnd` (~line 754), `stepTurnEnd` (~line 3395), `step` (~line 1385), `drownUnit` (~line 3596), `applyDirectDamage` (~line 4282)
- Test: `tests/sim/match-engine.test.ts`

**Interfaces:**
- Produces: `export const DEATH_ANIM_SECONDS = 2.0` in `src/sim/game/Types.ts`. Task 5's render timeline must fit inside it.

Rules:
- **Fog off:** every death sets a private `deathHoldTimer = DEATH_ANIM_SECONDS`. `step()` decrements it by `dt`, floored at 0. `stepTurnEnd` does not advance while `phaseTimer > 0 || deathHoldTimer > 0`.
- **Fog on:** `enterTurnEnd` sets `phaseTimer = DEATH_ANIM_SECONDS` for every turn and ignores `deathHoldTimer`. This way a hidden death never changes turn timing.
- `TURN_END_DURATION` (1.2) stays as the fog-off base.

- [ ] **Step 1: Write the failing tests**

```ts
it('fog off: next turn starts no sooner than DEATH_ANIM_SECONDS after a kill', () => {
  const engine = new MatchEngine(makeConfig(), makeFlatIslandGrid(16));
  stepUntil(engine, () => engine.phase === 'ACTING', 3);
  const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
  active.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 60 };
  active.aimYaw = 0; active.aimPitch = 0;
  enemy.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 62.5 };
  enemy.hp = 5;
  engine.selectWeapon('bat');
  engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
  expect(enemy.alive).toBe(false);
  let elapsed = 0;
  while (engine.phase !== 'TURN_INTRO' && elapsed < 20) { engine.step(IDLE_INPUT, FIXED_DT); elapsed += FIXED_DT; }
  expect(engine.phase).toBe('TURN_INTRO');
  expect(elapsed).toBeGreaterThanOrEqual(DEATH_ANIM_SECONDS - FIXED_DT);
});

it('fog on: turn end is always DEATH_ANIM_SECONDS, death or not', () => {
  const engine = new MatchEngine(makeConfig({ fogOfWar: true }), makeFlatIslandGrid(16));
  stepUntil(engine, () => engine.phase === 'ACTING', 3);
  engine.skipTurn();
  stepUntil(engine, () => engine.phase === 'TURN_END', 20);
  expect(engine.phase).toBe('TURN_END');
  let elapsed = 0;
  while (engine.phase === 'TURN_END') { engine.step(IDLE_INPUT, FIXED_DT); elapsed += FIXED_DT; }
  expect(elapsed).toBeCloseTo(DEATH_ANIM_SECONDS, 1);
});
```

The first test uses the bat (30 damage) on a 5 HP enemy. `makeConfig` gives each team two units, so the match keeps going.

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx vitest run tests/sim/match-engine.test.ts -t "DEATH_ANIM"`
Expected: FAIL (`DEATH_ANIM_SECONDS` not exported).

- [ ] **Step 3: Implement** the rules above. Set `deathHoldTimer` in both kill paths: `applyDirectDamage` when `killed`, and `drownUnit`. Every other kill path goes through one of these two.

- [ ] **Step 4: Run the whole sim suite and confirm it passes**

Run: `npx vitest run tests/sim tests/server`
Expected: all PASS. If an existing test hard-codes a 1.2 s turn end with fog on, update it to `DEATH_ANIM_SECONDS` and say so in the commit message.

- [ ] **Step 5: Commit**: `git commit -am "feat(sim): hold turn end for death animations (fixed length under fog)"`

---

### Task 3: Health bar on the nameplate, plus green poison pop-ups

**Files:**
- Modify: `src/render/NameplateSprite.ts` (layout export + animated bake)
- Modify: `src/main.ts:668` (`visual.nameplate.update(unit.hp, isActive, time)`)
- Modify: `src/render/EffectsRenderer.ts:2098-2100, 2455-2475` (pop-up color by source)
- Test: `tests/render/nameplate-layout.test.ts` (new)

**Interfaces:**
- Produces: `export function healthBarLayout(hp: number, ghostHp: number): { scale: number; fill: number; ghost: number; ticks: number[]; critical: boolean }`.
  - `scale = max(UNIT_START_HP, hp, ghostHp)`.
  - `fill = clamp(hp / scale, 0, 1)`; `ghost = clamp(max(hp, ghostHp) / scale, 0, 1)`.
  - `ticks` = fractions at every 10 HP strictly between 0 and `scale`.
  - `critical = hp > 0 && hp < 25`.
- Produces: `NameplateSprite.update(hp: number, isActive: boolean, now: number): void`, where `now` is the seconds clock already passed to `syncAllUnitVisuals` as `time`.

Visual spec (from the spec, "Health bar"):
- Name on top as today.
- Under it, a bar about 170 px wide on the 256 px canvas: dark track, fill in the team color (`#ff2d2d` when `critical`), dark tick lines.
- The HP number sits right of the bar.
- On an HP drop:
  - the lost chunk flashes white for `0.15` s;
  - it then shows as a yellow (`#ffd166`) ghost held for `1.0` s;
  - the ghost then shrinks to the new HP over `0.3` s.
- Heals have no ghost.
- Re-bake every frame only while flash or ghost is animating; otherwise re-bake only on HP or active change, as today.
- Keep disposing the replaced texture.

- [ ] **Step 1: Write the failing test**

```ts
import { healthBarLayout } from '../../src/render/NameplateSprite';
it('lays out a full bar with a tick every 10 HP', () => {
  const l = healthBarLayout(100, 100);
  expect(l.fill).toBe(1); expect(l.ticks).toHaveLength(9); expect(l.ticks[0]).toBeCloseTo(0.1);
});
it('shows the lost chunk as ghost', () => {
  const l = healthBarLayout(60, 100);
  expect(l.fill).toBeCloseTo(0.6); expect(l.ghost).toBe(1);
});
it('extends the scale above 100 HP and flags critical below 25', () => {
  expect(healthBarLayout(130, 130).ticks).toHaveLength(12);
  expect(healthBarLayout(24, 24).critical).toBe(true);
  expect(healthBarLayout(0, 0).critical).toBe(false);
  expect(healthBarLayout(0, 0).fill).toBe(0);
});
```

- [ ] **Step 2: Run it and confirm it fails**: `npx vitest run tests/render/nameplate-layout.test.ts` → FAIL (not exported).
- [ ] **Step 3: Implement** `healthBarLayout`, the animated bake in `NameplateSprite`, and the `main.ts` call. Then pass `event.source` to `spawnDamagePopupVfx(pos, damage, source)`; its fill is `#3ddc84` when `source === 'poison'`, else `#ff3b30`.
- [ ] **Step 4: Run tests**: `npx vitest run tests/render && npm run typecheck` → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat(hud): ticked health bar with white flash and yellow ghost; green poison pop-ups"`

---

### Task 4: Team panel (full roster, fog-honest)

**Files:**
- Create: `src/ui/TeamPanel.ts`
- Modify: `src/sim/game/Roster.ts` (add `ballNames`), `src/sim/game/MatchEngine.ts:624` (`name: names[entry.slot]` from `ballNames(config.teams[entry.teamIndex].nations)`)
- Modify: `src/ui/MatchHud.ts`
  - Replace the bottom-left team summary with the panel: remove `TeamSummaryNode`, `teamSummary*`, `teamBarScale`, `ensureTeamSummaryNodes`, and the update block at ~line 900.
  - Add `resetForNewMatch()`.
  - Add `teamControllers?: readonly (string | null)[]` to `MatchHudNetStatus`.
- Modify: `src/main.ts`
  - Call `matchHud.resetForNewMatch()` in `initMatchPresentation`.
  - Online, fill `teamControllers` from `networkClient.getRoomState()?.players`: the name of the connected player whose `teamIndex` matches.
- Modify: `src/style.css`: remove the `.hud-team-row` / `.htr-*` rules, add the `.tp-*` rules.
- Test: `tests/ui/team-panel.test.ts` (new)

**Interfaces:**
- Consumes: `TeamState.nextUnitCursor` (`-1` = unknown, from Task 1); `getMiniFlagDataUrl(nationId)`; `getNationDef(id).name`.
- Produces: `export function ballNames(nationIds: readonly string[]): string[]` in `Roster.ts`. Each ball gets its nation's name; a repeated nation gets a number from its second occurrence: `['poland','usa','poland','poland']` → `['Poland','USA','Poland 2','Poland 3']`. Piece 5 will let players override these.
- Produces:

```ts
export interface BallRow { unitId: string; nationId: string; name: string; hp: number | null; alive: boolean; isNext: boolean; isActive: boolean }
export interface TeamRow { teamIndex: number; name: string; color: string; controller: string; total: number; totalKnown: boolean; balls: BallRow[]; eliminated: boolean; expanded: boolean }
export type BallMemory = Map<string, { hp: number; alive: boolean }>; // key `${viewerTeam ?? 'all'}|${unitId}`
export function buildTeamPanelModel(view: MatchView, memory: BallMemory, controllers: readonly (string | null)[], expandOverrides: ReadonlyMap<number, boolean>): TeamRow[]
export class TeamPanel { readonly root: HTMLDivElement; constructor(); update(view: MatchView, controllers: readonly (string | null)[]): void; reset(): void; dispose(): void }
```

Model rules. Let `viewer = view.getViewerTeamIndex()`.
- **Roster.** For team `t`, the rows come from `view.config.teams[t].nations`: `unitId = t${t}_u${slot}`; `name = ballNames(nations)[slot]`. Every ball is always listed by name, hidden or not **(user)**; fog only hides HP and fallen state.
- **Seen now** means the unit is in `view.units` and one of these holds: `viewer === null`, `unit.teamIndex === viewer`, or `view.fog.isUnitVisibleToTeam(viewer, unit)`.
  - A seen ball writes `{ hp: alive ? unit.hp : 0, alive }` to memory and is shown from the live unit.
  - A ball not seen shows the memory entry, or `hp: null, alive: true` when there is none (renders "?").
- **`isNext`.** Only when `team.nextUnitCursor >= 0` and (`viewer === null` or `t === viewer`). It marks the first displayed-alive ball starting at slot `nextUnitCursor`, wrapping around.
- **`isActive`.** `unitId === view.activeUnitId`.
- **Totals.** `total` = sum of known HP of displayed-alive balls. `totalKnown` = no displayed-alive ball has `hp === null`; render as `${total}` or `${total}+?`.
- **`eliminated`.** Every ball is displayed dead.
- **`controller`.** `'CPU'` when `isCpu`, else `controllers[t] ?? ''`.
- **`expanded`.** Every team is expanded when there are 2 or fewer. Otherwise only `t === (view.getLocalTeamIndex() ?? viewer)` and `t === view.activeTeamIndex` are expanded, unless `expandOverrides` has the team. Clicking a team header toggles its override.

DOM: rebuild nodes only when the roster signature (team names, colors, unit ids) changes; otherwise update text, widths and classes in place. Each ball row has:
- flag `<img>`;
- name;
- a mini bar `.tp-fill` with width `hp/100` (capped at 100%), in the team color;
- HP text (`?` when null);
- classes `.fallen` (gray, ✕, struck-through name), `.next` (gold ring) and `.active`.

Team headers are `<button class="tp-head">`, rendered only when there are more than 2 teams. That keeps the existing 2-team MatchHud button-count test valid. Match the look of the "B" mockup in `.superpowers/brainstorm/46457-1797550499/content/team-panel.html` if it is present locally; otherwise follow the spec text.

- [ ] **Step 1: Write the failing tests** in `tests/ui/team-panel.test.ts`, using real `MatchEngine` instances (copy `makeFlatIslandGrid` and the fog config from `tests/net/fog-filter.test.ts`; give each team two nations):

```ts
it('lists every ball with live HP when fog is off', () => {
  const engine = makeEngine({ fogOfWar: false });
  const rows = buildTeamPanelModel(engine, new Map(), [], new Map());
  expect(rows.map((r) => r.balls.length)).toEqual([2, 2]);
  expect(rows[1].balls[0].hp).toBe(100);
  expect(rows[1].totalKnown).toBe(true);
});
it('shows ? for enemies never seen by this viewer', () => {
  const engine = makeEngine({ fogOfWar: true }); // enemies spawned out of vision
  engine.phase = 'ACTING'; engine.activeTeamIndex = 0;
  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
  const rows = buildTeamPanelModel(engine, new Map(), [], new Map());
  expect(rows[0].balls.every((b) => b.hp !== null)).toBe(true);
  expect(rows[1].balls.every((b) => b.hp === null && b.alive)).toBe(true);
  expect(rows[1].balls.some((b) => b.isNext)).toBe(false);
  expect(rows[1].totalKnown).toBe(false);
  expect(rows[1].balls.map((b) => b.name)).toEqual(['UK', 'France']); // names are never hidden
});
it('numbers repeated countries', () => {
  expect(ballNames(['poland', 'usa', 'poland', 'poland'])).toEqual(['Poland', 'USA', 'Poland 2', 'Poland 3']);
  const engine = makeEngine({ fogOfWar: false, nations: [['poland', 'poland'], ['uk', 'france']] });
  expect(engine.units.filter((u) => u.teamIndex === 0).map((u) => u.name)).toEqual(['Poland', 'Poland 2']);
});
it('hidden death stays alive at last-seen HP until seen', () => {
  // see enemy (move it next to team 0, fog.update, build model → memory filled at 100),
  // move it back out of vision, set alive=false/hp=0, fog.update, build again:
  // expect rows[1].balls[0] to equal { hp: 100, alive: true } (fields).
  // move the dead unit back into vision, fog.update, build: expect alive false.
});
it('keeps separate memory per viewer team', () => {
  // with two human teams: on team 0's turn the enemy ball is seen (memory under viewer 0);
  // switch engine.activeTeamIndex to 1 with team 0's units out of team 1's vision:
  // expect team 0 balls hp === null for viewer 1 despite the shared memory map.
});
it('collapses non-viewer, non-active teams when there are more than 2', () => {
  // 4-team config, fog off: expanded = [true for active team, false for the others]
  // then with expandOverrides new Map([[2, true]]): team 2 expanded.
});
```

`makeEngine({ fogOfWar, nations? })` is a local helper: two teams, default nations `[['poland','usa'],['uk','france']]`, team 1 spawned out of team 0's vision when fog is on. Write the three outlined tests in full, using the steps in their comments. Add one DOM test with the `FakeElement` document from `tests/ui/ui-overlays.test.ts` (copy the helper). `new TeamPanel().update(engine, [])` renders 2 team blocks with 4 `.tp-ball` rows. After setting an enemy's `alive = false` with fog off, that row has class `fallen`.

- [ ] **Step 2: Run them and confirm they fail**: `npx vitest run tests/ui/team-panel.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `TeamPanel.ts`, the MatchHud swap, the CSS and the `main.ts` wiring.
- [ ] **Step 4: Run tests**: `npx vitest run tests/ui && npm run typecheck` → PASS. The existing MatchHud button-count test must still pass unchanged.
- [ ] **Step 5: Commit**: `git add -A src tests && git commit -m "feat(hud): full-roster team panel with fog-honest last-seen HP; number repeated countries"`

---

### Task 5: Death poof, ghost and headstone graves

**Files:**
- Create: `src/render/GraveField.ts`
- Modify: `src/render/FlagCanvas.ts` (palette helper)
- Modify: `src/render/EffectsRenderer.ts` (two public spawners)
- Modify: `src/audio/SoundEngine.ts` (two synthesized one-shots)
- Modify: `src/main.ts`
  - death tracking in `processSimEvents` (~line 1162);
  - the dying-ball render in `syncAllUnitVisuals` (~line 625);
  - grave updates in the frame loop;
  - `graveField.clear()` wherever `effects.clear()` is called;
  - `knock` on visible `EXPLOSION`.
- Test: `tests/render/grave-field.test.ts` (new), `tests/audio/sound-engine.test.ts`

**Interfaces:**
- Consumes: `DEATH_ANIM_SECONDS` (Task 2).
- Produces:

```ts
// GraveField.ts
export const DEATH_EYES_SECONDS = 0.3;   // ball shows X eyes, then poofs
export const GRAVE_DROP_SECONDS = 0.35;  // grave falls in after the poof
export const GHOST_SECONDS = 1.3;        // ghost rises after the thud; 0.3 + 0.35 + 1.3 <= DEATH_ANIM_SECONDS
export function findGraveRestY(grid: VoxelGrid, x: number, y: number, z: number, waterLevel: number): number | null;
export class GraveField {
  readonly root: THREE.Group;
  has(unitId: string): boolean;
  add(unitId: string, pos: Vec3, grid: VoxelGrid, waterLevel: number, animate: boolean): boolean; // false = no rest spot, nothing added
  knock(center: Vec3, radius: number): void;
  update(dt: number, grid: VoxelGrid, waterLevel: number): { landed: { unitId: string; pos: Vec3 }[] };
  clear(): void;
  dispose(): void;
}
// FlagCanvas.ts
export function getFlagPalette(nationId: string, max = 3): string[]; // [] when canvas pixels are unavailable
// EffectsRenderer.ts
spawnDeathPoofVfx(pos: Vec3, colors: readonly string[]): void;
spawnGhostVfx(pos: Vec3): void;
// SoundEngine.ts
playDeathPoof(): void;
playGraveThud(): void;
```

**`findGraveRestY`** scans down the voxel column at `(floor x, floor z)` from `floor(y)` to `y = 1`. It returns the top face (`voxelY + 1`) of the first solid voxel. It returns `null` when it finds none, or when that top is `<= waterLevel`.

**`GraveField`**
- Headstone only in this piece: a rounded-top grey slab built from a shared box and half-cylinder geometry and one shared `MeshToonMaterial` with `getToonGradientMap()`. These are disposed in `dispose()`.
- **Drop.** When `add` is called with `animate`, the grave starts 4 units above its rest Y, falls in over `GRAVE_DROP_SECONDS` with ease-in, and on landing appears once in `update().landed`. When called without `animate`, it is placed at rest immediately and is never reported in `landed`.
- **Re-settle.** Each `update` re-runs `findGraveRestY` from the grave's current Y. If the ground dropped, the grave falls under gravity 30 u/s². If the result is `null` (void or water), the grave sinks at 1 u/s while fading out and is removed after 1.5 s.
- **`knock`.** Graves within `radius` move outward horizontally by `(1 - d / radius) * 2.0` and get a random tilt up to 0.5 rad. Decoration, so `Math.random` is fine here (`src/render`, not `src/sim`). After that they re-settle.
- Graves never block movement or shots. They live only in the render scene.

**`getFlagPalette`** samples a 4×3 grid of `getFlatFlagTexture(nationId).image` via `getImageData`. It returns up to `max` distinct `#rrggbb` colors, most frequent first. It returns `[]` if a 2D context or `getImageData` is unavailable. The caller then falls back to `[teamColor, '#ffffff']`.

**Effects**
- `spawnDeathPoofVfx`: 6 grey smoke puffs, built like the explosion smoke at `EffectsRenderer.ts:2243`, plus 18 small confetti quads in `colors`, with gravity and spin, lifetime 1.2 s.
- `spawnGhostVfx`: a small white translucent sphere with a gold torus halo. It rises 3 units over `GHOST_SECONDS` while fading.
- Both go through `addTransient` with `disposeResources`.

**Sounds:** short synthesized one-shots built from SoundEngine's existing noise and oscillator helpers. The poof is a soft noise puff of about 0.25 s; the thud is a low sine drop, about 110→60 Hz over 0.15 s.

**`main.ts` timeline.** Keep `deathAnims: Map<string, { t: number; drowned: boolean; poofed: boolean; pos: Vec3 }>` and advance it by the frame `dt` (not paused).
- **Start.** In the fog-revealed loop of `processSimEvents`, `UNIT_DAMAGED` with `killed` or `UNIT_DROWNED` sets an entry, with `drowned` from the event type. These are events already filtered for the viewer, so a hidden death never animates.
- **X eyes.** In `syncAllUnitVisuals`, while an entry has `t < DEATH_EYES_SECONDS` and is not drowned, render the dead unit with `visual.mesh.sync({ ...unit, alive: true, eyeState: 'dead' }, false, time, 1, true, { overcharge: false, lowGravity: false })` and hide its nameplate. Otherwise keep today's hiding.
- **Poof.** When `t` crosses `DEATH_EYES_SECONDS` (once):
  - not drowned: call `effects.spawnDeathPoofVfx(pos, palette)`, `sound.playDeathPoof()` and `graveField.add(id, pos, view.grid, view.waterLevel, true)`. If `add` returns false, call `effects.spawnGhostVfx(pos)` immediately.
  - drowned: call `effects.spawnGhostVfx(pos)` only. Drowned balls get no grave.
- **Landing.** For each `graveField.update(...).landed` entry, call `effects.spawnGhostVfx(pos)`, `sound.playGraveThud()` and `hybridCamera.addShake(0.15)`.
- **Unseen deaths.** Every frame, any unit in `view.units` that meets all of these gets `graveField.add(..., false)`:
  - `!alive`;
  - not in `deathAnims`;
  - not `graveField.has(id)`;
  - its position is visible to the viewer (`viewer === null || view.fog.isPointVisible(viewer, unit.pos)`).

  This covers enemy deaths that happened in fog. Online, the server only sends dead units whose spot is visible.
- **Explosions.** A visible `EXPLOSION` calls `graveField.knock(ev.pos, ev.radius)`.

- [ ] **Step 1: Write the failing tests** in `tests/render/grave-field.test.ts` (three runs in node; build grids with `VoxelGrid` as `tests/net/fog-filter.test.ts` does):

```ts
it('findGraveRestY returns the top of the first solid voxel below', () => {
  const grid = flatGrid(16); // solid y=0..16 inside the island
  expect(findGraveRestY(grid, 40.5, 20, 40.5, 6)).toBe(17);
});
it('findGraveRestY returns null over the void and at or below the water', () => {
  const grid = flatGrid(16);
  expect(findGraveRestY(grid, 2.5, 20, 2.5, 6)).toBeNull();   // outside the island: only bedrock at y=0 → top 1 <= water 6
  expect(findGraveRestY(grid, 40.5, 20, 40.5, 17)).toBeNull(); // top 17 <= water 17
});
it('adds an unanimated grave at rest height and never reports it as landed', () => {
  const f = new GraveField(); const grid = flatGrid(16);
  expect(f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, false)).toBe(true);
  expect(f.has('t1_u0')).toBe(true);
  expect(f.update(0.1, grid, 6).landed).toHaveLength(0);
  expect(f.root.children[0].position.y).toBeCloseTo(17);
  f.dispose();
});
it('an animated grave lands once after GRAVE_DROP_SECONDS', () => {
  const f = new GraveField(); const grid = flatGrid(16);
  f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, true);
  let landed = 0;
  for (let i = 0; i < 60; i++) landed += f.update(1 / 60, grid, 6).landed.length;
  expect(landed).toBe(1);
});
it('falls when the ground is removed and sinks away under rising water', () => {
  // remove the column under a placed grave → after updates its y < 17;
  // then call update with waterLevel 30 for 2 s → f.has(...) is false and root has no children.
});
it('knock pushes nearby graves outward and leaves far ones alone', () => {
  // two graves at distance 1 and 20 from center, radius 5: the near one's xz distance grows, the far one is unchanged.
});
it('returns false and adds nothing over the void', () => { /* add at (2.5, 20, 2.5) with water 6 → false, has() false */ });
```

In `tests/audio/sound-engine.test.ts`, following the file's existing `new SoundEngine()` pattern, add `death poof and grave thud play without throwing`.

- [ ] **Step 2: Run them and confirm they fail**: `npx vitest run tests/render/grave-field.test.ts tests/audio` → FAIL (module missing).
- [ ] **Step 3: Implement** `GraveField`, the palette helper, the two effect spawners, the two sounds and the `main.ts` timeline.
- [ ] **Step 4: Run tests**: `npx vitest run tests/render tests/audio && npm run typecheck` → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat(fx): death poof with flag confetti, ghost, and headstone graves"`

---

### Task 6: Editor never loses unsaved work

**Files:**
- Create: `src/storage/EditorDraftStore.ts`
- Modify: `src/storage/CustomMapStore.ts:33` (export `resolveDefaultStorage` and `StorageLike` for reuse)
- Modify: `src/ui/EditorOverlay.ts` (in-page choice modal)
- Modify: `src/main.ts`
  - `saveEditorMap` (~line 1058) returns `boolean` and clears the draft on success.
  - Editor `onBackToSetup` (~line 2282) asks before leaving.
  - Every `editorSession = null` (lines ~1678, ~1704, ~1912, ~1961) goes through one `dropEditorSession()` helper that saves a draft first when dirty.
  - Add a `beforeunload` listener.
  - Add a `visibilitychange` (hidden) draft save.
  - Offer to resume in `enterEditorMode` (~line 1377).
- Test: `tests/storage/editor-draft-store.test.ts` (new), `tests/ui/editor-overlay.test.ts`

**Interfaces:**

```ts
// EditorDraftStore.ts
export const EDITOR_DRAFT_KEY = 'cbw:editor-draft:v1';
export const UNSAVED_DRAFT_ID = 'unsaved-draft'; // id used when the map was never saved
export class EditorDraftStore {
  constructor(storage?: StorageLike | null);
  save(map: CustomMapData): boolean;                          // false on any storage error (quota), never throws
  load(): { map: CustomMapData; grid: VoxelGrid } | null;     // via parseCustomMapJson; invalid → clears key, returns null
  clear(): void;
}
// EditorOverlay.ts
askChoice(message: string, choices: readonly { id: string; label: string; primary?: boolean }[], onChoice: (id: string) => void): void;
```

**Behavior**
- `askChoice` shows a modal. Use the existing `panel-card modal-card` classes; the message is set via `textContent`. It has one button per choice; clicking one removes the modal and then calls `onChoice(id)`.
- **Back with unsaved edits** (`editorSession.dirty`): `askChoice('You have unsaved changes.', [Save, Discard, Cancel])`.
  - Save: if `saveEditorMap()` returns true, `returnToSetup()`; on failure the existing error toast shows and the editor stays open.
  - Discard: `draftStore.clear()`, set `dirty = false`, then `returnToSetup()`.
  - Cancel: do nothing.

  Back with no unsaved edits behaves as today.
- **Draft writes.** Whenever a dirty session is about to be dropped (`dropEditorSession`), and on `beforeunload` / `visibilitychange` → hidden while dirty, call `draftStore.save(editorSession.toCustomMapData(editorSession.mapId ?? UNSAVED_DRAFT_ID))`. `beforeunload` also calls `e.preventDefault(); e.returnValue = ''` while dirty, so the browser shows its own warning.
- **Resume.** When `enterEditorMode` is about to create or load a session (not the branch that reuses a live session) and `draftStore.load()` returns a draft, `askChoice` "Resume your unsaved map “NAME”?" with Resume / Discard.
  - Resume: `EditorSession.fromCustomMap(map, grid)` with `dirty = true`, and `mapId = null` when `map.id === UNSAVED_DRAFT_ID`. Then re-enter with `enterEditorMode()` (undefined → reuses the live session).
  - Discard: `draftStore.clear()`.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/storage/editor-draft-store.test.ts (in-memory StorageLike as in tests/storage/custom-map-store.test.ts)
it('round-trips a draft', () => {
  const store = new EditorDraftStore(memStorage());
  expect(store.load()).toBeNull();
  expect(store.save(sampleMap())).toBe(true);
  const back = store.load()!;
  expect(back.map.name).toBe(sampleMap().name);
  expect(back.grid.rawData().length).toBeGreaterThan(0);
  store.clear();
  expect(store.load()).toBeNull();
});
it('save returns false when storage throws', () => {
  const s = memStorage(); s.setItem = () => { throw new Error('QuotaExceededError'); };
  expect(new EditorDraftStore(s).save(sampleMap())).toBe(false);
});
it('drops a corrupt draft', () => {
  const s = memStorage(); s.setItem(EDITOR_DRAFT_KEY, '{nope');
  const store = new EditorDraftStore(s);
  expect(store.load()).toBeNull();
  expect(s.getItem(EDITOR_DRAFT_KEY)).toBeNull();
});
```

`sampleMap()` = `serializeCustomMap({ id: 'm1', name: 'Test Isle', mapSize: <smallest MapSizeId>, biome: 'temperate', waterLevel: 6, spawns: [], grid: <grid of that size> })`.

In `tests/ui/editor-overlay.test.ts`, add `askChoice renders one button per choice and reports the click`. Assert the modal shows the three labels Save / Discard / Cancel; after clicking Discard, `onChoice` was called with `'discard'` and no button with those labels remains.

- [ ] **Step 2: Run them and confirm they fail**: `npx vitest run tests/storage tests/ui/editor-overlay.test.ts` → FAIL.
- [ ] **Step 3: Implement** the store, `askChoice` and the `main.ts` wiring above.
- [ ] **Step 4: Run tests**: `npx vitest run tests/storage tests/ui && npm run typecheck` → PASS.
- [ ] **Step 5: Commit**: `git commit -am "fix(editor): ask before leaving with unsaved edits, warn on tab close, offer to resume a draft"`

---

### Task 7: Verify the whole piece

- [ ] **Step 1: Run full local CI**: `npm run typecheck && npm test && npm run build`. Expected: all pass, with the test count above the 418 baseline. A Vite chunk-size warning is pre-existing and fine.
- [ ] **Step 2: Play it.** Run `npm run dev:mp` in the new worktree; use a different `WS_PORT`/`PORT` if 8787 is taken by the owner's LAN server. Check each item, with screenshots via the `run` skill or the scratchpad CDP driver:
  1. Hit a ball: white flash → yellow ghost → shrink. "−N" floats up; poison shows green.
  2. Below 25 HP the bar turns red.
  3. Kill a ball: X eyes → poof with confetti in its flag colors → headstone drops and thuds → ghost rises. The next turn starts after it.
  4. Explode next to a grave: it gets knocked. Dig under it: it falls.
  5. Two browser windows online with fog. The enemy balls you can't see show "?". Kill a hidden enemy from the other window: the first window sees no change until the spot comes into view, then a grave without animation and ✕ in the panel.
  6. A 4-team local match: compact panel with collapse/expand.
  7. Editor: make an edit, press Back → Save/Discard/Cancel. Make an edit, close the tab → warning. Reopen, then enter the editor → resume offer. Play-test → Back to Setup → enter the editor → resume offer.
- [ ] **Step 3: Report** the results to the owner, with any check that didn't pass. Opening the PR waits for the owner's go-ahead.
