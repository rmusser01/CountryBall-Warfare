# Custom Teams, Part 1 (Piece 5a): Team Size, Ball Names, Graves and Match-End Sounds

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every team, local or online, can have up to 8 balls (24 in a match), a name on each ball, one of six grave styles, and its own built-in victory and loser sounds. Its flag shows in the team panel, the lobby and on the victory screen.

**Architecture:**
- **Data:** a team's identity lives as optional fields on the sim's `TeamConfig`, and one pure rules module owns the size cap.
- **Online:** the fields travel through the existing paths with no new message type: setup to `MatchConfig`, and lobby to `update_team_roster` to the room slot to `match_init`.
- **Rendering and sound:** graves and sounds read the team's config at render time. Nothing in the sim changes behaviour except unit names, how many balls are spawned, and how the computer player paces its thinking when many balls are alive (the same candidates are tried).

**Tech Stack:** TypeScript, three.js 0.174, Web Audio (synthesized in code), vitest 3 (node env, hand-rolled DOM fakes), Node `ws` server.

**Spec:** `docs/superpowers/specs/2026-12-17-readability-teams-radar-editor-design.md` §4 Piece 5 (team size, names, sounds) and Piece 1 "Grave styles", with §1 Intent and §2 Constraints.

## Decisions made in this plan (rulings; the owner can override)
1. **Piece 5 is split into two PRs.**
   - **This one (5a)** needs no server storage and works offline.
   - **The next one (5b)** builds on it:
     - the team library (save and pick teams);
     - uploaded team flag and grave pictures;
     - uploaded or recorded sound clips;
     - the "hide other players' custom pictures and sounds" setting;
     - by-id team copies into online rooms.
2. **Optional fields with defaults.** The new `TeamConfig` fields are optional:
   - grave `headstone`
   - victory `fanfare`
   - loser `trombone`
   - default ball names

   So rematch configs, editor play-tests and older rooms keep working unchanged.
3. **Ball names:**
   - at most 14 characters, which is what the nameplate shows;
   - blank means the default name;
   - default numbering counts only the unnamed balls of that country, so `Bolek`, `Poland`, `Poland 2`. With no custom names the output is identical to today's `ballNames`.
4. **Over the cap.**
   - **Which balls play:** setup and the room keep a team's full roster, but only the first `cap` balls play (`capTeamRoster` at match start), and the team card shows a note. Removing a team restores the cut balls.
   - **Server enforcement** is that slicing at match start; the protocol accepts up to 8 balls.
5. **Planted-flag grave** shows the ball's own country flag, as the Piece 1 grave list says. 5b adds the team's uploaded flag.
6. **Stone statue:**
   - a grey sphere on a plinth for sphere-shaped countries;
   - a grey cube on a plinth for the others (`cube`, `brick`, `slab`, `pennant`).
7. **Match-end sounds:**
   - **Winner:** the winner's victory sound plays at once.
   - **Losers:** each distinct loser sound among the other teams follows, from 1.6 s, 0.4 s apart, in team order.
   - **Draw:** each distinct loser sound, 0.4 s apart from 0 s.
   - **No team list:** with no team list passed, today's fanfare plays.
8. **Crowding warning:** shown when a Small map would hold more than 16 playing balls. It never blocks the match.
9. **CPU slots online** keep the server's defaults (nobody owns them), as their rosters do today.
10. **Team flag:** the flag of the team's first country until 5b. It shows in the team panel header, each lobby slot header and the victory banner.
11. **Computer-player thinking spreads out with many balls.**
    - **The problem:** each trial shot is checked against every ball. Measured here with 24 balls, each planning step cost about 3× what it does with 8, up to 450 ms on this loaded machine. On the server that pause freezes every match in every room.
    - **The fix:** per turn, trial shots per step = `clamp(round(64 / living balls), 2, 8)`, and the step limit grows so all 160 candidates are still tried.
    - **Result:** the same 160 candidates are tried, spread over up to about 1 s. Matches with 8 or fewer living balls are unchanged.
12. **Older open tabs:** an `update_team_roster` that changes `nations` without `ballNames` clears the slot's names. That way names never land on the wrong balls when an old tab edits a roster.
13. **Typing in the lobby:**
    - Room updates from other players redraw the lobby. Today that drops the cursor out of the team-name box.
    - Fix: the lobby puts focus and the caret back into the same text box after each redraw.
    - Ball names, like the team name, are sent when a box is left (`change`), not on every keystroke.

## Global Constraints
- "`src/sim/` stays pure TypeScript and deterministic (`FIXED_DT`, seeded RNG, no `Math.random()`)"; "every new three.js geometry/material/texture is disposed"; "user-supplied text is only ever set with `textContent`".
- "Everything works both offline (one browser) and online (LAN server), with the server authoritative online."
- Team size: "total cap of 24 balls; per-team cap = min(8, floor(24 / number of teams)) → 8 each for 2–3 teams, 6 each for 4 teams. The setup screen and lobby show the current cap; the server enforces it."
- "Team colors stay tied to the slot (red, blue, yellow, teal)".
- Owner: "all balls should be named in multiplayer, even with fog of war". Names, grave styles and sounds are public team config. Nothing position-, HP- or death-related goes into `MatchConfig`. Graves still appear only where the viewer can see.
- Built-in sounds are made in code: victory = crowd cheer, air horn, brass fanfare; loser = crowd boo, sad trombone, raspberry.
- Exact ids and labels:
  - graves `headstone` "Headstone", `cross` "Wooden cross", `flag` "Planted flag", `statue` "Stone statue", `obelisk` "Obelisk", `helmet` "Helmet & mound";
  - victory `fanfare` "Brass fanfare", `cheer` "Crowd cheer", `airhorn` "Air horn";
  - loser `trombone` "Sad trombone", `boo` "Crowd boo", `raspberry` "Raspberry".
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Dev and check servers use port 8791 with `WS_PORT` set and a scratch `DATA_DIR`, never 8787 (the owner's live LAN server and library).

## Review Focus
1. **Configs without the new fields:**
   - Covers a rematch, an editor play-test and a stale room.
   - Expected: they play exactly as today, with the same names, headstones and the default sounds.
   - Tests: Task 1 `config without identity fields keeps today's names`; Task 4 `no team list plays the old fanfare`.
2. **Adding a team after filling rosters to 8:**
   - Expected: only the first 6 balls of each team play, and the card says so. Removing the team brings all 8 back. Online, the server cuts a roster to the cap at match start.
   - Tests: Task 1 `start_match cuts rosters to the 4-team cap`; Task 5 `adding a 4th team caps 8-ball rosters and removing it restores them`.
3. **Removing a ball from the middle of a named roster:**
   - Expected: the other names stay on their balls. In the lobby, a room update while you type doesn't lose your text or your cursor.
   - Tests: Task 5 `removing a middle ball keeps the other names in place`; Task 6 `removing a middle ball sends names shifted with it` and `a room update keeps focus and caret in a ball-name box`.
4. **Hostile names from the network:**
   - Inputs: control characters, 200 characters, non-strings, more names than balls.
   - Expected: cleaned or refused, and shown with `textContent` only.
   - Test: Task 1 `update_team_roster cleans and limits ball names`.
5. **A computer-player turn with 24 balls:**
   - Expected: no single planning step does more than 3 trial shots; the turn still picks a shot.
   - Test: Task 2 `24 living balls think in 3-rollout steps and still decide`. Task 7 also measures it.

---

### Task 1: Team identity data through sim, protocol and server

**Files:**
- Modify: `src/sim/game/Types.ts` (`TeamConfig` at :439; add ids and types beside `TEAM_COLORS` at :18)
- Create: `src/sim/game/TeamRules.ts`
- Modify: `src/sim/game/Roster.ts` (`ballNames` at :429)
- Modify: `src/sim/game/MatchEngine.ts:621` (`namesByTeam`)
- Modify: `src/ui/TeamPanel.ts:47` (its `ballNames` call)
- Modify: `src/net/Protocol.ts`:
  - `RoomTeamSlotState` :83
  - `update_team_roster` type :223 and parse :653-672
  - `validateRoomState` :790-805
  - `validateMatchConfig` :872-885
- Modify: `server/GameRoom.ts`:
  - `createDefaultSlot` :167
  - `handleUpdateTeamRoster` :846
  - the `update_team_roster` dispatch :473
  - `handleStartMatch` teams :1012
- Test: `tests/sim/team-rules.test.ts` (new), `tests/ui/team-panel.test.ts`, `tests/net/protocol.test.ts`, `tests/server/game-room-guards.test.ts`

**Interfaces:**
- Produces:
```ts
// Types.ts
export const GRAVE_STYLES = ['headstone', 'cross', 'flag', 'statue', 'obelisk', 'helmet'] as const;
export type GraveStyle = (typeof GRAVE_STYLES)[number];
export const VICTORY_SOUNDS = ['fanfare', 'cheer', 'airhorn'] as const;
export type VictorySoundId = (typeof VICTORY_SOUNDS)[number];
export const LOSER_SOUNDS = ['trombone', 'boo', 'raspberry'] as const;
export type LoserSoundId = (typeof LOSER_SOUNDS)[number];
// TeamConfig gains (all optional):
//   ballNames?: string[]  (parallel to nations; '' = default)
//   graveStyle?: GraveStyle
//   victorySound?: VictorySoundId
//   loserSound?: LoserSoundId

// TeamRules.ts
export const MAX_TOTAL_BALLS = 24;
export const MAX_BALLS_PER_TEAM = 8;
export function teamSizeCap(teamCount: number): number;                      // min(8, floor(24 / max(1, teamCount)))
export function capTeamRoster(team: TeamConfig, teamCount: number): TeamConfig; // new object; nations and ballNames sliced to the cap

// Roster.ts
export const MAX_BALL_NAME_LEN = 14;
export function ballNames(nationIds: readonly string[], custom?: readonly (string | undefined)[]): string[];

// Protocol.ts
export interface TeamIdentityPatch {
  name: string; nations: string[]; ballNames: string[];
  graveStyle: GraveStyle; victorySound: VictorySoundId; loserSound: LoserSoundId;
}
// client message: { type: 'update_team_roster' } & Partial<TeamIdentityPatch>
// RoomTeamSlotState gains: ballNames: string[]; graveStyle; victorySound; loserSound (required)
```
- **`ballNames` rule:**
  - each custom entry is trimmed and cut to `MAX_BALL_NAME_LEN`;
  - a non-empty result is used as is;
  - every other ball gets `getNationDef(id).name`, numbered `" 2"`, `" 3"`, … only among the unnamed balls of the same country;
  - missing or extra custom entries are ignored.

- [ ] **Step 1: Write the failing tests**
  - **`tests/sim/team-rules.test.ts`:**
    - `teamSizeCap(2) === 8`, `teamSizeCap(3) === 8`, `teamSizeCap(4) === 6`.
    - `capTeamRoster` on a 4-team match:
      - 8 nations and 8 names come back as 6 and 6;
      - a 3-ball team comes back unchanged;
      - the input object is not mutated.
    - `ballNames(['poland','usa','poland'])` equals `['Poland','USA','Poland 2']`.
    - `ballNames(['poland','poland','poland'], ['Bolek','',''])` equals `['Bolek','Poland','Poland 2']`.
    - `'   '` counts as blank. A 20-character name is cut to 14.
    - `ballNames(['usa'], ['A','B'])` equals `['A']`.
    - **`config without identity fields keeps today's names`:** a `MatchEngine` built from a 2-team config with no new fields gives each unit `ballNames(nations)[slot]`.
    - The same config with `ballNames: ['Bolek']` on team 0 names unit `t0_u0` "Bolek".
  - **`tests/ui/team-panel.test.ts`:** `buildTeamPanelModel` uses the custom names.
  - **`tests/net/protocol.test.ts`:**
    - `update_team_roster` accepts 8 nations and rejects 9.
    - **`update_team_roster cleans and limits ball names`:**
      - control characters are stripped and each name is cut to 14;
      - a non-string entry is rejected;
      - more than 8 entries are rejected.
    - `graveStyle: 'obelisk'` is accepted and `'lava'` is rejected. `victorySound` and `loserSound` are checked against their lists.
    - `validateRoomState` rejects a slot whose `graveStyle` isn't in `GRAVE_STYLES`.
    - `validateMatchConfig` accepts teams with or without the new fields, and rejects `ballNames: 5`.
  - **`tests/server/game-room-guards.test.ts`:**
    - **Default slot:** `ballNames: []`, `graveStyle: 'headstone'`, `victorySound: 'fanfare'`, `loserSound: 'trombone'`.
    - **Applying an update:** `update_team_roster` with all the fields updates the owner's slot and broadcasts.
    - **`an old tab's nations-only update clears ball names`.**
    - **`start_match cuts rosters to the 4-team cap`:**
      - setup: 4 slots, the host's slot holding 8 nations and 8 names;
      - result: `match_init.config.teams[0]` has 6 nations, the first 6 names, and the slot's grave and sounds.
- [ ] **Step 2: Run them to verify they fail**
  - Run: `npx vitest run tests/sim/team-rules.test.ts tests/ui/team-panel.test.ts tests/net/protocol.test.ts tests/server/game-room-guards.test.ts`
  - Expected: FAIL (missing exports and fields).
- [ ] **Step 3: Implement the interfaces above.**
  - **Protocol parse:**
    - names go through `sanitizeDisplayName(raw, '', MAX_BALL_NAME_LEN)`;
    - the nations limit becomes `MAX_BALLS_PER_TEAM`;
    - `VALID_NATION_IDS` is unchanged.
  - **`handleUpdateTeamRoster`** takes the parsed message and sets each field that is present. If `nations` is present and `ballNames` is not, it sets `slot.ballNames = []` (ruling 12).
  - **`handleStartMatch`** builds each team with all the identity fields, then applies `capTeamRoster(team, this.teamSlots.length)`.
- [ ] **Step 4: Run the tests to verify they pass, then `npm run typecheck`**
  - Expected: PASS; 0 errors.
- [ ] **Step 5: Commit**: `feat(teams): team size cap, ball names, grave and sound ids through sim, protocol and server`

### Task 2: Computer-player thinking spreads out with many balls

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts`:
  - constants at :75-77
  - rollout slice at :2826
  - think-done check at :2842
  - `resetForTurn` at :842
- Test: `tests/sim/cpu-planner.test.ts`

**Interfaces:**
- Produces:
```ts
export function cpuRolloutsPerTick(livingUnitCount: number): number  // clamp(Math.round(64 / max(1, n)), 2, 8)
```
- **Per turn:** `resetForTurn` sets `rolloutsPerTick = cpuRolloutsPerTick(living units)` and `maxThinkTicks = Math.ceil(MAX_CANDIDATES / rolloutsPerTick)`.
- **Per step:** the two use sites read those fields instead of the constants. `MAX_CANDIDATES` stays 160.

- [ ] **Step 1: Write the failing tests**
  - **`cpuRolloutsPerTick`:** `cpuRolloutsPerTick(4) === 8`, `(8) === 8`, `(16) === 4`, `(24) === 3`.
  - **`24 living balls think in 3-rollout steps and still decide`:**
    - setup: a 3-team CPU match with 8 balls each, stepped to the first `ACTING` phase (the planner test file's existing helper style);
    - expect thinking to finish within 54 steps and the planner to produce a command;
    - count rollouts with a spy on the planner's rollout routine if it is reachable, else on `MatchEngine` trajectory sims, and expect at most 3 per step.
  - **Existing planner tests:** they still pass unchanged. Their small matches keep 8 per step.
- [ ] **Step 2: Run `npx vitest run tests/sim/cpu-planner.test.ts`**
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the same file, then `npm run typecheck`**
  - Expected: PASS; 0 errors.
- [ ] **Step 5: Commit**: `perf(cpu): spread planning over more steps when many balls are alive`

### Task 3: Six grave styles

**Files:**
- Modify: `src/render/GraveField.ts`
- Modify: `src/main.ts`, the two `graveField.add` calls at about :1374 and :1388
- Test: `tests/render/grave-field.test.ts`

**Interfaces:**
- Consumes: `GraveStyle` (Task 1).
- Produces:
```ts
export interface GraveLook { style: GraveStyle; nationId: string }
constructor(opts?: { flagTexture?: (nationId: string) => THREE.Texture | null })
// default flagTexture: getFlatFlagTexture(nationId), or null if it throws
add(unitId: string, pos: Vec3, grid: VoxelGrid, waterLevel: number, animate: boolean, look?: GraveLook): boolean
// the grave group's userData.style holds the style actually built
```
- **Looks.** All sizes are in world units and every grave stands on its rest Y.
  - **Headstone:** today's slab and cap.
  - **Wooden cross:** brown `#8b5a2b` post 0.18×1.3×0.14, with a 0.8×0.16×0.14 bar centred at y 0.9.
  - **Planted flag:** a 1.6-tall grey pole and a 0.75×0.75 double-sided plane at the pole top, using the flag texture.
  - **Stone statue:** a 0.9×0.3×0.9 plinth, then a 0.45-radius grey sphere for `shape === 'sphere'` nations, else a 0.8 grey cube. An unknown nation id (`getNationDef` throws) gets the sphere.
  - **Obelisk:** a 4-sided tapered shaft, base radius 0.3, top 0.15, height 1.6, with a 4-sided 0.3-tall cap.
  - **Helmet & mound:** a brown `#6b4a2b` half-sphere mound (radius 0.6, flattened to height 0.35), with an olive `#5a6b3a` half-sphere helmet (radius 0.32) and a thin brim (radius 0.42, height 0.04) on top.
- **Sharing and ownership:**
  - Geometries and plain materials are shared and created once.
  - Flag materials are cached per nation and disposed in `dispose()`.
  - Flag textures are never disposed here, because `FlagCanvas` owns them.
- **Sinking.** When a grave sinks, each mesh gets its own transparent clone of its material. The clones are disposed when the grave is removed.
- **main.ts** passes:
  `{ style: view.config.teams[unit.teamIndex]?.graveStyle ?? 'headstone', nationId: unit.nationId }`
  when `unit` is known; otherwise it passes nothing.

- [ ] **Step 1: Write the failing tests**
  - **`builds every grave style`:**
    - each of the 6 styles adds, `userData.style` equals the style, and the group has at least 2 meshes;
    - `flag` uses the injected texture as a mesh material's `map`.
  - **`flag grave falls back to a headstone without a texture`:** `flagTexture` returns null, so `userData.style` is `'headstone'`.
  - **`a statue of a cube nation is a cube`:** use `reichtangle`, or any non-sphere `ROSTER` entry.
  - **`sinking gives each mesh its own material and removal disposes it`:** a multi-material style, with a spy on the clone's `dispose`.
  - **`dispose never disposes flag textures`:** a spy on the injected texture's `dispose`, which must not be called.
- [ ] **Step 2: Run `npx vitest run tests/render/grave-field.test.ts`**
  - Expected: FAIL.
- [ ] **Step 3: Implement it, and update the two `main.ts` calls.**
- [ ] **Step 4: Run the test file again, then `npm run typecheck`**
  - Expected: PASS (including the existing 9 grave tests); 0 errors.
- [ ] **Step 5: Commit**: `feat(graves): six grave styles chosen per team`

### Task 4: Match-end sounds and the team flag in the match

**Files:**
- Modify: `src/audio/SoundEngine.ts` (the `MATCH_ENDED` case at :186; `playMatchFanfare` at :756 is the style to follow)
- Modify: `src/main.ts:1306`, which becomes `sound.handleEvents(visibleEvents, view.config.teams)`
- Modify: `src/ui/TeamPanel.ts`: `TeamRow` gains `flagNationId: string | null`, and the header shows `img.tp-team-flag`
- Modify: `src/ui/EndOverlay.ts`, the winner banner near :217-246
- Modify: `src/style.css`, adding `.tp-team-flag` and `.victory-team-flag`
- Test: `tests/audio/sound-engine.test.ts`, `tests/ui/team-panel.test.ts`, `tests/ui/ui-overlays.test.ts` (EndOverlay)

**Interfaces:**
- Consumes: `VictorySoundId`, `LoserSoundId`, `TeamConfig` (Task 1).
- Produces:
```ts
playVictorySound(id: VictorySoundId, delaySeconds?: number): void  // public, guarded like playDeathPoof
playLoserSound(id: LoserSoundId, delaySeconds?: number): void
handleEvents(events: readonly SimEvent[], teams?: readonly TeamConfig[]): void
```
- **Sound shapes.** Each sound lasts at most 1.6 s. Build them from the existing patterns:
  - **Fanfare:** sawtooth through a lowpass filter, C–E–G–C, rising.
  - **Cheer:** bandpassed noise with an 8–12 Hz wobble.
  - **Air horn:** three blasts of a 440 and 554 Hz sawtooth pair.
  - **Boo:** lowpassed noise plus a low sawtooth sliding down.
  - **Sad trombone:** four falling notes (G3, F#3, F3, E3), the last held with vibrato.
  - **Raspberry:** a 90 Hz sawtooth with a 30 Hz wobble, plus noise.
- **Timing** follows ruling 7. An empty team list counts as no list, so it plays the old fanfare.
- **Panel height:** `.tp-panel` gets `max-height: calc(100vh - 200px); overflow-y: auto`. With two teams of 8 the panel is about 16 rows tall and would otherwise run into the top-left ball card on short screens.
- **Team flag.** `TeamRow.flagNationId` is the team's first nation. The header image uses the same safe mini-flag call as the ball rows and is left out if that fails. The victory banner adds `img.victory-team-flag` beside a text span; the banner text still comes from `textContent`.

- [ ] **Step 1: Write the failing tests**
  - **`synthesizes all six team sounds`:** each id starts at least one oscillator or buffer source without throwing.
  - **`winner cheers first, then each distinct loser sound`:**
    - spy on `playVictorySound` and `playLoserSound`;
    - `MATCH_ENDED { winnerTeamIndex: 0, isDraw: false }` with teams whose (victory, loser) pairs are `airhorn/trombone`, `fanfare/boo`, `fanfare/boo` and `cheer/raspberry`;
    - expect calls `('airhorn', 0)`, `('boo', 1.6)` and `('raspberry', 2.0)`, and no other calls.
  - **`a draw plays each distinct loser sound`:** for two teams with `trombone`, expect `('trombone', 0)` once and no victory call.
  - **`no team list plays the old fanfare`:** expect 3 triangle oscillators.
  - **Team panel:** `buildTeamPanelModel` sets `flagNationId` to each team's `nations[0]`.
  - **EndOverlay:** the winner banner's text is still `🏆 <name> WINS!`.
- [ ] **Step 2: Run them, then expect FAIL**
  - Run: `npx vitest run tests/audio/sound-engine.test.ts tests/ui/team-panel.test.ts tests/ui/ui-overlays.test.ts`
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the same files, then `npm run typecheck`**
  - Expected: PASS; 0 errors.
- [ ] **Step 5: Commit**: `feat(teams): victory and loser sounds at match end, team flag in panel and victory banner`

### Task 5: Setup screen — size cap, ball names, grave and sound pickers, crowding warning

**Files:**
- Modify: `src/ui/SetupOverlay.ts`:
  - limits at :37-40
  - roster row at :1132-1240
  - team header at :1073
  - `getCurrentConfig` at :1306
- Modify: `src/main.ts`: wire the preview callback next to the other `SetupOverlay` callbacks
- Modify: `src/style.css`
- Test: `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- Consumes:
  - from Task 1: `teamSizeCap`, `capTeamRoster`, `MAX_BALLS_PER_TEAM`, `ballNames`, `MAX_BALL_NAME_LEN`, and the id lists;
  - from Task 4: `sound.playVictorySound` and `sound.playLoserSound`.
- Produces: `SetupOverlayCallbacks.onPreviewTeamSound?: (kind: 'victory' | 'loser', id: VictorySoundId | LoserSoundId) => void`
- **Behaviour:**
  - **Cap:**
    - With `cap = teamSizeCap(teams.length)`, the toggle reads `+ Roster (n/cap)`.
    - Picking stops at the cap, with the tooltip `Team full (${cap} max with ${n} teams)`.
    - A team over the cap shows `.team-over-cap-note` with `Only the first ${cap} play with ${n} teams.`
  - **Names:**
    - Chips show resolved ball names, with the country name as the tooltip.
    - A `✎ Names` toggle reveals one `input` per ball: `placeholder` is that ball's default name, `maxLength` is `MAX_BALL_NAME_LEN`.
    - Removing a chip removes its name at the same index, and adding a ball appends `''`.
    - A name box updates the team on `input` without redrawing, like the team-name box. Chips refresh on `change`.
    - Each team's open or closed Names state survives redraws.
  - **Pickers:** an options row holds the Grave `select` (6 labels), the Win `select` with a ▶ button and the Lose `select` with a ▶ button. ▶ calls `onPreviewTeamSound`.
  - **Accessibility:** every new control has an `aria-label`: `Name for ball ${i + 1}`, `Grave style for ${team}`, `Victory sound for ${team}`, `Loser sound for ${team}`, `Preview victory sound`, `Preview loser sound`.
  - **Output:** `getCurrentConfig` puts all four fields on each team and applies `capTeamRoster`.
  - **Crowding:**
    - Count the balls that will actually play.
    - When the selected map size, or the selected custom map's size, is `small` and that count is over 16, show `.crowding-warning` reading `⚠ Crowded: ${total} balls on a Small map`. Otherwise hide it.
- **main.ts** wires `onPreviewTeamSound` to `sound.unlock()`, then the matching play call.

- [ ] **Step 1: Write the failing tests**
  - **Roster cap:** a 2-team roster grows to 8 and shows `(8/8)`, and a 9th pick does nothing. Update the existing test at :353, whose 4-team cap is now 6.
  - **`adding a 4th team caps 8-ball rosters and removing it restores them`:**
    - after adding the team: the note text is shown and `getCurrentConfig().teams[0].nations` has length 6;
    - after removing it: length 8 and no note.
  - **`removing a middle ball keeps the other names in place`:** name balls 1 and 3, remove ball 2; config `ballNames` is `['A', 'C']` with the right nations.
  - **Picker values:** the selects set `graveStyle`, `victorySound` and `loserSound` in the config. ▶ calls `onPreviewTeamSound('victory', 'airhorn')`.
  - **Crowding:** a Small map with 3 teams of 6 shows the warning text with 18. Medium shows none.
- [ ] **Step 2: Run `npx vitest run tests/ui/ui-overlays.test.ts`**
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the same file, then `npm run typecheck`**
  - Expected: PASS; 0 errors.
- [ ] **Step 5: Commit**: `feat(setup): 8-ball teams, ball names, grave and sound pickers, crowding warning`

### Task 6: Lobby — the same choices online

**Files:**
- Modify: `src/ui/LobbyOverlay.ts`:
  - limits at :39-41
  - own-slot name input at :1329-1356
  - roster row at :1461-1575
  - slot header
- Modify: `src/main.ts:2306`, which becomes `networkClient.send({ type: 'update_team_roster', ...patch })`
- Modify: `src/style.css`
- Test: `tests/ui/lobby-overlay.test.ts`

**Interfaces:**
- Consumes: Task 1 (`TeamIdentityPatch`, the slot fields, the rules) and Task 5's labels. Export the label maps from one place, e.g. `src/ui/teamIdentityLabels.ts`, if both overlays need them.
- Produces:
  - `LobbyOverlayCallbacks.onUpdateTeamRoster: (patch: TeamIdentityPatch) => void`, which replaces `(name, nations)`;
  - `onPreviewTeamSound?` with the same shape as Task 5.
- **Behaviour:**
  - **Cap:** `cap = teamSizeCap(room.teamSlots.length)`. Use the same toggle text, tooltip and over-cap note as setup.
  - **Own slot:**
    - names toggle and inputs, grave select, and Win and Lose selects with ▶;
    - every edit sends the whole patch, with names shifted on removal as in setup;
    - ball-name boxes keep a draft per box across redraws, exactly like `teamNameDraft` (:260, :337-346, :1330-1356), and send on `change`;
    - the patch is built from the slot's server values with any pending drafts applied;
    - the same `aria-label`s as setup.
  - **Other slots:**
    - chips show resolved names;
    - a read-only `.lobby-team-identity` line reads `${graveLabel} · ${victoryLabel} / ${loserLabel}`;
    - no inputs.
  - **Every slot header** shows its team flag (the first nation's mini flag, left out if that fails).
  - **Focus across redraws:** before `render()` the lobby notes the focused text box (by a `data-focus-key` such as `team-name-${i}` or `ball-name-${i}-${j}`) and its selection. Afterwards it focuses the same box and restores the selection. This applies to the team-name box too.
  - **Crowding:**
    - map size: from `customMapSummary.mapSize` when a custom map is set, else `configSummary.mapSize`;
    - ball count: the capped rosters;
    - text and class: the same as setup.

- [ ] **Step 1: Write the failing tests**
  - **Patch on edit:** editing a name or picking a grave on the own slot calls `onUpdateTeamRoster` with the full patch.
  - **`removing a middle ball sends names shifted with it`.**
  - **`a room update keeps focus and caret in a ball-name box`:** extend the fake document with `activeElement`, `focus()` and selection fields as needed.
  - **Another player's slot:** it shows `.lobby-team-identity` text and no inputs.
  - **Cap display with 4 slots:** the toggle reads `(n/6)`, and an 8-ball slot shows the over-cap note.
  - **Existing test:** update the one at :498 to the new callback.
- [ ] **Step 2: Run `npx vitest run tests/ui/lobby-overlay.test.ts`**
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the same file, then `npm test` and `npm run typecheck`**
  - Expected: PASS; 0 errors.
- [ ] **Step 5: Commit**: `feat(lobby): team size cap, ball names, grave and sound choices online`

### Task 7: In-browser check (controller-run)

The controller runs this check with Playwright. The setup is:
- the built server on port 8791, with a scratch `DATA_DIR`;
- the Vite pages for offline, with `WS_PORT` set;
- two origins, `localhost` and `127.0.0.1`.

- [ ] **Local**
  - Build 3 teams of 8 with some custom names and different graves and sounds. Each ▶ plays without errors.
  - A Small map shows the crowding warning; a Medium map does not.
  - Start the match. Checks, with a screenshot:
    - 24 balls with the custom names on their nameplates;
    - the team panel lists the names and shows team flags.
  - Add a 4th team in setup: the note appears and the match plays 6 per team.
  - At a 1280×720 window with two teams of 8, the team panel doesn't overlap the top-left ball card (screenshot).
  - **Computer-player timing:** the scratch script times every planning step of a CPU turn with 8 and with 24 balls, run back to back. Steps after the first stay within about 1.5× of the 8-ball case, and the step times are logged in the ledger.
- [ ] **Online**
  - Browser A hosts and B joins. B edits names, grave and sounds, and A sees B's read-only identity line and names.
  - The host sets 4 slots with an 8-ball roster.
  - Start: every team plays at most 6 balls, and B's custom names show for B's balls on A's screen.
- [ ] **No errors:** no page errors or console errors throughout. Any death that happens during the check shows a grave in its team's style (screenshot). Grave looks otherwise rest on the Task 3 tests.
- [ ] **Bugs:** any defect goes to a fix dispatch and re-review, with a ledger entry.
