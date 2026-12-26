# Modularize the game code: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split `main.ts`, `MatchEngine`, `CpuPlanner` and `EffectsRenderer` into modules with one job each, with the game playing exactly as before.

**Architecture:** Recorded matches pin behaviour first. Then shared types and helpers move to the bottom layer, guarded by an import test. Then each large file is split by moving functions out, one group per commit.

**Tech Stack:** TypeScript 5.8, Three.js 0.174, Vitest 3, Vite 6, Node 24. Nothing added.

**Spec:** [2026-12-25-modularize-design.md](../specs/2026-12-25-modularize-design.md)

## Global Constraints

- Each PR starts from `origin/main` after the one before it is merged. If another branch changes a function after it has moved, make the same change in its new home when rebasing.
- Move code, do not rewrite it. The only edits allowed inside a moved body: `this.` becomes the first parameter, names of moved functions, imports.
- Order of `rng()` calls, `nextId()` calls and `events.push()` must not change.
- A recorded hash (`tests/golden/__snapshots__/`) may change only in a commit that changes gameplay, never on a refactor branch.
- No new dependency. No gameplay, look, network message or saved-map change. Bugs found: write them in the PR description, do not fix them here.
- `src/sim` uses no browser features (the server runs it).
- Existing import paths used by tests keep working through re-exports, so tests change only where a step says so.
- No deploy.
- This plan names functions, not line numbers: the five PRs will have moved the lines. A function they added goes with its nearest relative (shoes: movement; gun game: turn flow).

**Check before every commit** (called *full check* below). Run the two at the same time; both must pass:

```bash
npm run build & b=$!; npm test & t=$!; wait $b && wait $t
```

While working, run only the test files a step names.

**Pull requests,** each merged before the next starts: A = tasks 1–2, B = 3–4, C = 5–9, D = 10–13, E = 14–15, F = 16–17.

## Review Focus

Most likely to bite a player, with the task that owns the check:

1. A key held while the window loses focus must not stay stuck when it returns (Task 2 script, exercised in Tasks 6 and 9).
2. Playtesting a map from the editor, returning, and playtesting again must start fresh, with no leftover balls, graves or paused state (Task 2 script, Tasks 8 and 9).
3. Losing the mouse capture (Esc) while painting in Fly view must end the stroke as one undo step (Task 2 script, Task 8).
4. Reloading the page during an online match must rejoin the same match (Task 2 script, Task 9).
5. With fog on, the CPU passes a filtered copy of the engine around; moved functions must keep using the copy they were given, or the CPU sees through fog (Task 1 fog recording, Task 14).

## Files

```
src/sim/core/        Types.ts  math.ts
src/sim/voxel/       + StripPlane.ts  FortSlotGraph.ts  PadSupport.ts
src/sim/physics/     + Damage.ts  Shoes.ts
src/sim/game/engine/ EngineCore.ts  Blasts.ts  Movement.ts  Items.ts  Projectiles.ts
                     Guns.ts  Melee.ts  Strikes.ts  DigTools.ts  MoveTools.ts  WeaponInput.ts  Spawning.ts
src/sim/ai/          + PlanTypes.ts  Terrain.ts  FortActions.ts  Rollouts.ts  ShotScoring.ts
                     candidates/{tactical,close,sky,critters,lobbed,siege,supers}.ts  candidates/index.ts
src/render/effects/  EffectAssets.ts  Transients.ts  ProjectileModels.ts  CritterModels.ts
                     DisasterModels.ts  ItemModels.ts  AimAndPreviews.ts  vfx/{blasts,weapons,critters,disasters,status}.ts
src/app/             App.ts  NetBanner.ts  MapChoice.ts  PlayerControls.ts  Placement.ts  MatchScene.ts
                     SetupPreview.ts  EditorAim.ts  EditorMode.ts  EditorFrame.ts  OnlineLobby.ts  Modes.ts  Listeners.ts
tests/golden/        record.ts  cpu-matches.test.ts  weapon-sweep.test.ts  __snapshots__/
tests/architecture.test.ts     scripts/smoke.mjs
```

---

### Task 1: Recorded matches

**Files:** Create `tests/golden/record.ts`, `tests/golden/cpu-matches.test.ts`, `tests/golden/weapon-sweep.test.ts`. Vitest writes `tests/golden/__snapshots__/*.snap`; commit those too.

**Interfaces — produces:**
- `recordCpuMatch(cfg: MatchConfig): { hash: string; phase: TurnPhase }`
- `recordWeapon(id: WeaponId): { hash: string; fired: boolean }`

Hashes are stored with vitest's own `toMatchSnapshot()`. Each test file starts with a comment for the next person: if you changed gameplay on purpose, run `npx vitest run tests/golden -u` and commit the new hashes; if you did not, your change altered the game.

- [ ] **Step 1: Write `record.ts`.** SHA-256 over, in order:
  - CPU match: `new LocalMatchSession(new MatchEngine(cfg))`, `step(FIXED_DT, null)` until `MATCH_OVER` or 21,600 steps. Every step with events: `JSON.stringify(events)`. Every 30th step: `JSON.stringify([phase, units, projectiles, mines, crates, wind, waterLevel])`. At the end: `grid.rawData()`.
  - Weapon: two human teams, seed `sweep`, small classic map, `turnSeconds: 12`, `crateIntervalTurns: 0`, `superWeapons: 'sandbox'`, fog only for `radar`. Step to `ACTING`, set `ammo[id] = 5`, `selectWeapon(id)`. Hold fire from step 2 to 39, `moveZ: 1` from 61 to 159, `jump` at 100, until the turn count changes (at most 1,500 steps). Hash events every step and `[phase, units, projectiles, mines, activeTool, activeCritters]` every 15th.
  - Set-ups: for `bat uppercut poke battle_axe dynamite mine smg shotgun blowtorch`, first put an enemy 1.9 blocks ahead. `homing` and `falcon`: `setHomingTarget(enemy)`. `airstrike`, `napalm_strike`, `obelisk`, `orbital_laser`, `bomb_500kg`: their fire method on the enemy. `teleport`: the first valid spot 3–19 blocks along +x. `girder`: the first valid spot 2–13 blocks along +x at 0–2 blocks up. `parachute`: lift the ball 14 blocks first. `rope`: aim up 0.7 first.

  - Every weapon must reach its effect, not the sea: aim at land or put the enemy in the path, so shells explode, cluster and banana split, the sniper hits and gas makes a cloud. The sweep checks, for each weapon, that the event which shows its effect was sent.
  - After the last step, hash the state once more, so a change after the last sample is seen.

- [ ] **Step 2: Write the tests**

```ts
// cpu-matches.test.ts
const team = (name: string, color: string, nations: string[]) =>
  ({ name, color, isCpu: true, cpuDifficulty: 'normal' as const, nations });
const base = { preset: 'shattered_archipelago', biome: 'temperate', mapSize: 'small', turnSeconds: 30,
  suddenDeathRound: 4, suddenDeathOneHp: false, crateIntervalTurns: 2, superWeapons: 'sandbox',
  teams: [team('A', '#e63946', ['usa', 'uk']), team('B', '#3a86ff', ['poland', 'germany'])] } as const;
it.each([
  ['classic', { ...base, seed: 'rec-1', gameMode: 'classic', fogOfWar: false }],
  ['fog', { ...base, seed: 'rec-2', gameMode: 'classic', fogOfWar: true }],
  ['side', { ...base, seed: 'rec-3', gameMode: 'side', stripStyle: 'spires' }],
  ['forts', { ...base, seed: 'rec-4', gameMode: 'forts', mapSize: 'medium', fortTemplate: 'twin_citadels' }],
])('%s match replays exactly', (key, cfg) => {
  const r = recordCpuMatch(cfg as unknown as MatchConfig);
  expect(r.phase).toBe('MATCH_OVER');
  expect(r.hash).toMatchSnapshot();
}, 60_000);

// weapon-sweep.test.ts
it.each(Object.keys(WEAPONS) as WeaponId[])('%s fires and replays exactly', (id) => {
  const r = recordWeapon(id);
  expect(r.fired || id === 'teleport').toBe(true); // teleport reports its own event
  expect(r.hash).toMatchSnapshot();
}, 60_000);
```

  Add three matches with `superWeapons: 'off'`, so they last longer and use ordinary weapons: classic with fog off, `side`, and `forts` (seeds `rec-6`, `rec-7`, `rec-8`). Together the matches should fire clearly more than the 13 weapons the first five do; try other seeds if they do not.

  Add one gun-game match (`gun-game`): classic, `gunGame: true`, seed `rec-5`. If it does not reach `MATCH_OVER` in 21,600 steps, assert the phase it does reach; the hash still counts.

  The four kinds of shoes and `pogo` are used on foot like any other weapon. For `ice_shoes`, the small classic map has no ice: setting the ammo directly is enough. If a weapon sends no `WEAPON_FIRED`, look at how the engine reports its use, and list it beside `teleport` with the reason.

- [ ] **Step 3: Record, then run twice without recording**

```bash
npx vitest run tests/golden -u && npx vitest run tests/golden && npx vitest run tests/golden
```

  Expected: all pass, and the second and third runs write nothing. About 10 seconds a run.

- [ ] **Step 4: Prove it catches a change.** Temporarily swap two `events.push` calls in `performPoke`; the `poke` weapon test must fail. Undo it.
- [ ] **Step 5: Full check, commit** `test: pin game behaviour with recorded matches`. Confirm the hashes also pass on GitHub (Linux). **Result:** all 49 weapons and 6 of 8 matches agreed; `forts-plain` and `gun-game` did not (x64 against Apple silicon; three Node versions agree here). The owner chose to run whole matches on Apple silicon only (`describe.runIf`). GitHub therefore does not check them: every full check in this plan must run on this Mac, and Task 14's planner recording follows the same rule.

### Task 2: Browser smoke check

**Files:** Create `scripts/smoke.mjs`

- [ ] **Step 1: Write the script.** `node scripts/smoke.mjs <url>`. Playwright comes from `PLAYWRIGHT_DIR` and Chrome from `CHROME_PATH`; if either is missing, exit 1 and name it. Launch with `--use-angle=metal --enable-gpu`. Collect page errors and `console.error`; any one fails the run. Each scenario gets its own page, and all four run at the same time:
  - **match:** Custom Match, 1v1 local, super weapons off. Hold `F`, release, wait for the next turn. Hold `KeyD`, blur the window, focus it, and check that the ball stops moving. `Escape` opens the pause menu; resume; leave to the title.
  - **editor:** open the editor, place a block, undo, redo. In Fly view, hold the left button and release the pointer lock, then one undo removes the whole stroke. Playtest, return, playtest again: a full turn timer, no pause menu, the same number of name labels both times.
  - **side:** a Side View practice range; fire the bazooka; the ammo or shot count changes.
  - **online:** create a room in one page, join from a second, start, reload the second page during a turn; it is back in the match within 10 seconds.
- [ ] **Step 2: Run it against the unsplit game**

```bash
npm run build && PORT=8791 HOST=127.0.0.1 DATA_DIR="$(mktemp -d)" npm start
```

  Then `node scripts/smoke.mjs http://127.0.0.1:8791`. Expected: `4 scenarios passed`, in about a minute. Never use port 8787.
- [ ] **Step 3: Full check, commit** `test: browser smoke script for main.ts`. **Open PR A** (it also carries the spec and this plan).

### Task 3: `sim/core` and the import test

**Files:** Create `src/sim/core/Types.ts`, `src/sim/voxel/PadSupport.ts`, `tests/architecture.test.ts`. Move `game/Damage.ts` and `game/Shoes.ts` → `physics/`, `game/StripPlane.ts` → `voxel/`, `editor/FortSlotGraph.ts` → `voxel/`. Modify `src/sim/game/Types.ts` and the importers of the moved files, in `src`, `server` and `tests` (paths only; leave no forwarding file behind).

- [ ] **Step 1: Write the failing test**

```ts
const RANK: Record<string, number> = { core: 0, voxel: 1, physics: 1, game: 2, editor: 3, ai: 3 };
// layerOf('src/sim/voxel/X.ts') → 'voxel'; imports are read with a regex over every src/**/*.ts, `import type` included
it('src/sim imports nothing outside src/sim', …);          // expect(offenders).toEqual([])
it('no sim layer imports a higher one', …);                 // RANK[to] > RANK[from] is an offender
it('net, storage, render and audio import neither ui nor app', …);
it('nothing imports main.ts', …);
it('src/sim has no runtime import cycles', …);              // `import type` ignored
```

  `game` and `core` types that mention `VoxelGrid` need no exception: `MatchView` stays in `game`.
- [ ] **Step 2: Run it.** `npx vitest run tests/architecture.test.ts`. Expected: the layer test and the cycle test fail, listing about 30 imports and the cycles IslandGenerator → RopeAnchors → StripGenerator → IslandGenerator and RopeAnchors ↔ StripGenerator.
- [ ] **Step 3: Move.**
  - Everything in `game/Types.ts` goes to `core/Types.ts`, except `ActiveToolState`, `MatchConfig`, `MatchView` and any type that mentions them. `game/Types.ts` starts with `export * from '../core/Types';`.
  - `CUSTOM_WATER_MIN` and `CUSTOM_WATER_MAX` go to `core/Types.ts`; `CustomMapFormat` re-exports them.
  - `measurePadSupport` and `PadSupportResult` go to `voxel/PadSupport.ts`; `FortBlueprints` re-exports them.
  - `type Rng` goes to `voxel/Prng.ts`; both copies in `game` go away.
  - `TORPEDO_SPEED` goes from `game/Weapons.ts` to `physics/PhysicsStepper.ts`; `MatchEngine` imports it from there.
  - `seaOf` stays in `game/Types.ts` (it reads `MatchConfig`); `SeaDepth`, `SEA_LABELS`, `DEEP_SEA_*` and `getBoardPreset` go to `core/Types.ts`.
  - `STRIP_SEA_MARGIN` goes to `voxel/StripPlane.ts`. That breaks the cycle.
  - Files in `voxel` and `physics` import from `../core/Types`. Leave every other importer alone.
- [ ] **Step 4:** `npx vitest run tests/architecture.test.ts tests/golden`. Expected: pass.
- [ ] **Step 5: Full check, commit** `refactor(sim): shared types at the bottom, layers guarded by a test`

### Task 4: One copy of the maths helpers

**Files:** Create `src/sim/core/math.ts`, `tests/sim/math.test.ts`. Modify every file that defines one of them.

**Interfaces — produces:** `clamp(v, lo, hi)`, `distance3(a, b)`, `scale3(v, k)`, `normalize3(v)`, `wrapAngle(a)`, `getAimDirection(yaw, pitch)`, `rotateDirectionToward(cur, target, maxAngle)`, all with the bodies now in `MatchEngine.ts`.

- [ ] **Step 1: Test the edges that differ between copies**

```ts
expect(clamp(NaN, 0, 1)).toBeNaN();
expect(clamp(5, 3, 1)).toBe(1);
expect(wrapAngle(-Math.PI)).toBe(Math.PI);
expect(wrapAngle(NaN)).toBe(0);
expect(normalize3({ x: 0, y: 0, z: 0 })).toEqual({ x: 0, y: 1, z: 0 });
```

- [ ] **Step 2: Create `math.ts`,** run the test.
- [ ] **Step 3: Replace copies whose result is the same for every input.** A copy that differs stays where it is, with a comment saying how: `wrapAngle` in `CritterSystem`, `CpuPlanner`, `RenderInterpolator`, `CountryballMesh` and `HybridCamera` (rounding and the ±π edge), and any `clamp` that uses `Math.min`/`Math.max` if it can receive `lo > hi`. `MatchEngine` re-exports `getAimDirection`.
- [ ] **Step 4: Full check, commit** `refactor: one copy of the shared maths helpers`. **Open PR B.**

### Task 5: `main.ts`: the app object and the first two modules

**Files:** Create `src/app/App.ts`, `NetBanner.ts`, `MapChoice.ts`, `tests/app/net-banner.test.ts`. Modify `src/main.ts`.

**Interfaces — produces:**

```ts
// App.ts: this interface and Pointer. main.ts fills it in before the first frame.
export interface App {
  // long-lived parts, unchanged classes
  diorama: DioramaScene; effects: EffectsRenderer; fortRenderer: FortRenderer; graveField: GraveField;
  shotGhost: ShotGhost; editorRenderer: EditorRenderer; camera: HybridCamera; sound: SoundEngine;
  speechBubbles: SpeechBubbles; radarOverlay: RadarOverlay; renderInterp: RenderInterpolator;
  mapLibrary: MapLibrary; teamLibrary: TeamLibrary; countryLibrary: CountryLibrary;
  objectLibrary: ObjectLibrary; draftStore: EditorDraftStore;
  setupOverlay: SetupOverlay; lobbyOverlay: LobbyOverlay; editorOverlay: EditorOverlay;
  matchHud: MatchHud; endOverlay: EndOverlay; practicePanel: PracticePanel;
  // modules, added by the task that creates each
  banner: NetBanner; mapChoice: MapChoice; pointer: Pointer;
}
/** Where the mouse was last seen, and whether it is over the canvas. */
export class Pointer { at: { x: number; y: number } | null; over: boolean }
// NetBanner.ts
export class NetBanner { text: string | null; warn: boolean; clear(): void; showFor(text: string, warn?: boolean): void; hold(text: string, warn?: boolean): void }
// MapChoice.ts
export interface CustomMapChoice { grid: VoxelGrid; spawns: CustomSpawnPin[] | null; fortSlots: FortSlotDef[] | null; waterLevel?: number; id?: string; name?: string; biome?: BiomeId; mapSize?: MapSizeId }
export class MapChoice { selectedId: string | null; active: CustomMapChoice | null; clear(): void }
```

**Rule for tasks 5–9:** a module is `createX(app: App)` or a class. Its state is private; others call its functions. If two modules write one variable today, it belongs to the one named here and the other calls a function.

**Homes for newer code (tasks 5–9):**

- `App.ts`: `pointerRay` with its `raycaster` and `pointerNdc`, as a function that takes the diorama; placement and the editor both use it. `dragState` becomes `app.drag`: the camera, the listeners and the editor all use it.
- `PlayerControls`: `isSwimming isShotgunMidBurst skipOwnTurn skipAsked isPointerLocked requestPointerLockSafe exitPointerLockSafe lookDelta`.
- `Placement`: `getPlacementMode` (as `mode()`), `sweepYawFor getCurrentBridgeShape isTabletopForced forceTabletopIfNeeded applyPostWeaponSelect`.
- `MatchScene`: `unitGroup surfacePos`.
- `EditorMode`: `lastFlyTool` and every function whose name contains `Editor`, except those listed for `EditorAim`; also `setsBoxHeight executeCreativeAction`. `editableOrNull` goes to `EditorAim`.
- `OnlineLobby`: `isLocalHost connectAndSend clearJoinParamFromUrl joinParamRaw`.
- `Modes`: `newSkins countedSessions countForSkins startRange inTestMatch initMatchPresentation preloadTeamClips startPracticeControls clearMatchSession`.
- `Listeners`: `useTouch touchControls`.
- Stay in `main.ts`: overlay construction, with callbacks that only call the owner; `rememberAudio`, `uploadAsset`, and `landPack` with `showLandPack`.

- [ ] **Step 1: Test `NetBanner`** with fake timers: `showFor('hi')` clears after 5,000 ms; `hold('hi')` is still there after 60,000 ms; `hold` after `showFor` cancels the timer; `clear()` resets `text` to null and `warn` to false.
- [ ] **Step 2: Implement both, use them in `main.ts`.** The three `netBanner*` variables and nine map-choice variables (`selectedSetupCustomMapId`, eight `activeCustom*`) disappear; `lastPointerClient` and `pointerOverCanvas` become `app.pointer`.
- [ ] **Step 3: Full check, smoke script, commit** `refactor(app): app object, net banner, map choice`

### Task 6: Player controls

**Files:** Create `src/app/PlayerControls.ts`, `tests/app/player-controls.test.ts`. Modify `src/main.ts`.

**Interfaces — produces:** `createPlayerControls(app)` returning
`{ held: ReadonlySet<string>; keyDown(e): boolean; keyUp(e): void; blur(): void; look(dx, dy): void; wheel(delta): void; buildInput(session, dt): PlayerInput; drop(view): void; perFrame(view, dt): void; reset(): void; cancelCharge(): void; setFreeLook(on): void; canFreeLook(): boolean; isHumanTurn(): boolean; isHumanActing(): boolean; isHumanControlling(): boolean; isTargetNeeded(): boolean; isAwaitingPick(): boolean }`

**Moves:** `heldKeys spentKeys jumpTaps aimYawRamp aimPitchRamp gunLock`; the variables `pending* cameraTurnSpeed zoomLeft pointingPaused fireReleaseSuppressed prevOwnTool onlineHold* pointerLockedAtMs`; `buildHumanInput dropInput noteToolEnd lookWithArrows turnWithKeys easeZoom turnAims isHanging arrowsAim resetInputState cancelActiveCharge` and the `isHuman*` checks; the pointer-lock helpers.

- [ ] **Step 1: Test with a stub `App`:** `KeyD` down then `buildInput` gives a nonzero move; after `blur()` it gives zero; a jump press is delivered once, not twice; `reset()` clears a pending jump; a view that is not the local player's turn gives `isHumanControlling() === false`.
- [ ] **Step 2: Move, wire, run** `npx vitest run tests/app tests/ui`.
- [ ] **Step 3: Full check, smoke script, commit** `refactor(app): player controls`

### Task 7: Placement and match drawing

**Files:** Create `src/app/Placement.ts`, `src/app/MatchScene.ts`. Modify `src/main.ts`.

**Interfaces — produces:**
- `createPlacement(app)`: `mode(): PlacementMode; fort: FortPlacementMode | null; enterFort(mode); clearFort(); hoverAt(x, y); click(x, y): boolean; turn(dir); cycleBridge(); resetForMatch(); drawPreviews(view, viewerTeam): void`. Owns `placementHoverHit fortPlacement hoveredFortBuildingId bridgeYaw bridgeShapeIdx airstrikeSweepYaw`, `raycastPlacementSurface`, and the preview part of `frame` (from the Forts preview to the homing beacon).
- `createMatchScene(app)`: `handleEvents(events): void; draw(view, dt, frozen): void; clear(): void`. Owns `unitVisuals deathAnims lastViewerTeamIndex shotGhostOn` (the pause menu switches it through `setShotGhost(on)`), `syncAllUnitVisuals`, `isSimEventVisuallyRevealed`, `processSimEvents`, `updateDeathsAndGraves`, `disposeUnitVisuals`, and the drawing half of `frame` (dirty chunks to speech bubbles).

- [ ] **Step 1: Move `Placement`,** full check, smoke script, commit `refactor(app): placement`
- [ ] **Step 2: Move `MatchScene`.** The smoke script cannot see graves, so add `tests/app/match-scene.test.ts`: after `clear()`, the balls, death animations and graves are all gone (`graveField.clear` was called). Order inside `draw` stays exactly as in `frame`: the camera update must come before the unit sync, which uses its opacity result. Full check, smoke script, commit `refactor(app): match drawing`

### Task 8: Setup preview and editor

**Files:** Create `src/app/SetupPreview.ts`, `EditorAim.ts`, `EditorMode.ts`, `EditorFrame.ts`. Modify `src/main.ts`.

**Interfaces — produces:**
- `createSetupPreview(app)`: `build(params); loadCustom(id); refreshMaps(); refreshLibraryFor(mode); markDirty(); ensureBoardSize(...); grid: VoxelGrid; params: PreviewParams`. Owns the four `preview*` variables.
- `EditorAim.ts`, functions without state: `intersectHorizontalPlane computeBlockTargets computeEditorTunnelDir raycastEditorFromNdc raycastEditorCursor raycastEditorCenter drawnEditorPin mirrorHalfAt`. They receive the session, camera and canvas they need.
- `createEditorMode(app)`: `session: EditorSession | null; enter(source); leave(); pointerDown/Move/Up(e); wheel(e); keyDown/keyUp(e); blur(); pointerLockLost(); callbacks: EditorOverlayCallbacks; state: Readonly<EditorViewState>`. Owns every `editor*`, `creative*`, `wSprintActive`, `lastWTapMs` and `draftSaveFailed` variable.
- `drawEditorFrame(app, dt): void`: the editor branch of `frame`.

- [ ] **Step 1: `SetupPreview`,** full check, smoke, commit `refactor(app): setup preview`
- [ ] **Step 2: `EditorAim`.** Add `tests/app/editor-aim.test.ts`: on a flat grid, a hit on a block's top face gives that block to break and the one above to place; a hit on the water plane gives nothing to break. Commit `refactor(app): editor aiming`
- [ ] **Step 3: `EditorMode` and `EditorFrame`.** Losing the pointer lock mid-stroke calls `commitActiveEditorStroke`. Full check, smoke, commit `refactor(app): editor mode`
- [ ] **Step 4: Cut `EditorMode.ts`** (1,488 lines) into three files, each about one thing:
  - `EditorFiles.ts`, `createEditorFiles(app)`: maps in and out. Save, drafts (`saveEditorDraft`, `offerDraft`, `draftSaveFailed`), export, import, delete, both playtests, `buildPlaytestFortTeams`.
  - `EditorCallbacks.ts`, `createEditorCallbacks(app): EditorOverlayCallbacks`: what the overlay's buttons do; file buttons call `EditorFiles`.
  - `EditorMode.ts` keeps the state, enter and leave, undo and redo, and the pointer and key handlers. The other two change its state only through its functions.

  Commit `refactor(app): editor files and panel callbacks`

### Task 9: Lobby, modes, listeners

**Files:** Create `src/app/OnlineLobby.ts`, `Modes.ts`, `Listeners.ts`. Modify `src/main.ts`.

**Interfaces — produces:**
- `createOnlineLobby(app)`: `client: NetworkClient; callbacks: LobbyOverlayCallbacks; connect(...); syncPreview(room); netStatus(): MatchHudNetStatus | null; isHost(): boolean; cancelRejoin(); joinFromUrl()`. Owns the `lobby*`, `lastLobbyPreviewKey`, `suppressLobbyDisconnectNotice`, `silentAutoRejoinInFlight` and `lastJoin` variables.
- `createModes(app)`: `mode: AppMode; session: ActiveMatchSession | null; paused: boolean; toSetup(); toEditor(source); toLobby(); backToLobby(); startMatch(config); startOnline(init); restart(); newIsland(); pause(); resume(); matchOver(view)`. Owns `appMode session onlineRemoteView paused matchOverShown lastMatchConfig returnToEditorAfterMatch wasCpuThinking simAccumulator`. The block repeated in `openLobbyMode`, `returnToOnlineLobby`, `enterEditorMode` and `returnToSetup` (clear session, banner, visuals, effects, bubbles, radar, pause and clock) becomes one private `leaveMatch()`; keep each caller's differences as separate lines after it.
- `installListeners(app)`: every `window`, `document` and canvas listener; each looks at `modes.mode` and calls the owner. Owns `touching`, and moves `pollGamepad`, `padMode` and the touch controls.

- [ ] **Step 1: `OnlineLobby`,** full check, smoke, commit `refactor(app): online lobby`
- [ ] **Step 2: `Modes`,** full check, smoke, commit `refactor(app): modes`
- [ ] **Step 3: `Listeners`.** `main.ts` now builds the parts, fills in `app`, calls `installListeners`, and runs `frame`: clock and input, session step, then `matchScene.draw`, `drawEditorFrame` or the setup turntable, then render. No `let` other than the frame clock (`lastFrameMs`, `elapsedTime`) and `landPack`.
- [ ] **Step 4: Full check, smoke, commit** `refactor(app): listeners; main.ts is wiring`. **Open PR C.**

### Task 10: Engine core, blasts, movement, items

**Files:** Create `src/sim/game/engine/EngineCore.ts`, `Blasts.ts`, `Movement.ts`, `Items.ts`. Modify `MatchEngine.ts`, `tests/sim/side-facing.test.ts`, `side-view-match.test.ts`, `rope-anchors.test.ts`.

**Interfaces — produces:**

```ts
// EngineCore.ts: what engine modules may use. A Pick, so signatures live in one place.
export type EngineCore = Pick<MatchEngine,
  | 'grid' | 'config' | 'fog' | 'teams' | 'units' | 'projectiles' | 'mines' | 'crates' | 'phase' | 'stats' | 'wind' | 'waterLevel'
  | 'activeTeamIndex' | 'activeUnitId' | 'selectedWeapon' | 'activeTool' | 'fuseSeconds' | 'turnTimer' | 'homingTarget' | 'radarScan'
  | 'rng' | 'events' | 'hazards' | 'critters' | 'critterCallbacks' | 'disasters' | 'fortSystem' /* … */
  | 'getActiveUnit' | 'enterResolving' | 'enterRetreat' | 'enterTurnEnd' | 'endTurnIdle' | 'attackRetreatSeconds' | 'mineRetreatSeconds'
  | 'emitQuip' | 'nextId' | 'onPlane' | 'updateFog' | 'selectTurnWeapon' | 'selectPostFreeActionWeapon' | 'cancelCharge'
  | 'stepHazards' | 'stepCritters'>;
```

Add a name to the list only when a moved function uses it. Those members lose `private` and sit under one comment: `// Used by engine/*. Not for UI, net or AI.`

Every moved function takes `m: EngineCore` first and keeps its name and other parameters. Engine modules import each other's functions directly. A method called from outside the engine keeps a one-line method on the class.

- `Blasts.ts`: `triggerExplosion triggerChainReactions collectChainReactions revealExplosionToTeams applyDirectDamage recordDamageOutcome settleDamage processFortDamageResult eliminateTeamUnitsFromKeepCollapse reconcileFortTerrain getProtectedKeepVoxelPredicate`
- `Movement.ts`: `stepAllUnits stepLeaping applyUnitLookAndHeading keysTurnAim drownUnit raiseWaterLevel`
- `Items.ts`: `stepMines stepCrates stepCrateDrop checkCratePickups spawnParachuteCrate crateWeaponPool`, with `CRATE_WEAPON_POOL*` (re-exported from `MatchEngine`)

- [ ] **Step 1: `EngineCore` and `Blasts`.** The callback objects on the class call the functions. `npx vitest run tests/golden`, full check, commit `refactor(engine): blasts`
- [ ] **Step 2: `Movement`,** same checks, commit `refactor(engine): movement`
- [ ] **Step 3: `Items`,** same checks, commit `refactor(engine): mines and crates`
- [ ] In each step, a test that reached a private method through a cast now imports the function and passes the engine.

### Task 11: Weapons

**Files:** Create `engine/Projectiles.ts`, `Guns.ts`, `Melee.ts`, `Strikes.ts`. Modify `MatchEngine.ts`.

**Consumes:** Task 10. **Produces,** same names, `m` first:
- `Projectiles.ts`: `addProjectile stepProjectiles detonateProjectile releaseChargedWeapon`
- `Guns.ts`: `fireSniper fireShotgun stepSmg`
- `Melee.ts`: `swingBat performUppercut findNearestFrontUnit performPoke performBattleAxe dropDynamite dropMine`
- `Strikes.ts`: `fireAirstrike fireNapalmStrike fireSuperStrike launchDisaster fireFalloutSurge validateTeleportTarget executeTeleport placeSteelBridge`

Constants used by one module move with it. `MUZZLE_OFFSET`, `AIM_ORIGIN_HEIGHT`, `HOMING_CLIMB_SECONDS` and `SMG_RECOIL_PITCH` go to `Projectiles.ts` or `Guns.ts` and are re-exported.

- [ ] One commit per file, in the order above, each after `npx vitest run tests/golden` and a full check: `refactor(engine): <projectiles|guns|melee|strikes>`

### Task 12: Tools and weapon input

**Files:** Create `engine/DigTools.ts`, `MoveTools.ts`, `WeaponInput.ts`. Modify `MatchEngine.ts`.

**Produces:**
- `DigTools.ts`: `stepBlowtorch stepDrill`
- `MoveTools.ts`: `stepParachute deployParachute stepJetpack stepPogo bouncePogo stomp ballUnder fireRope stepRopeTool endRope stepCritterControl`
- `WeaponInput.ts`: `handleActingWeaponInput(m, active, input, dt)`, `stepActiveTool(m, active, input, dt)`, `putOnShoes`, and one repeated block pulled out: `noteShot(m, active, weaponId, { counted }: { counted: boolean })`, which pushes `WEAPON_FIRED` and, when counted, adds to `stats.shotsFired`. Jetpack and pogo pass `counted: false`; they do not count today.

- [ ] One commit per file, same checks: `refactor(engine): <dig tools|movement tools|weapon input>`

### Task 13: Spawning

**Files:** Create `engine/Spawning.ts`. Modify `MatchEngine.ts`.

**Produces:** `spawnInitialUnits validateCustomSpawnPin isInsideKeepSpawnExclusion fallbackSpawnPoint layOutRange restockPractice putBack returnBeatenBalls`

- [ ] **Step 1: Move.** Constructor order stays: spawning draws random numbers before the first wind roll. What is left in `MatchEngine` (about 1,900 lines) is state, the callback objects, the phase machine, falling sand (`stepSand`), eyes, gun game scoring, unit and weapon choice, Forts actions, sudden death and the winner.
- [ ] **Step 2:** `npx vitest run tests/golden`, full check, commit `refactor(engine): spawning`. **Open PR D.**

### Task 14: Planner: shared parts

- [ ] **Before Step 0,** commit `test: engine internals stay inside the engine`: `tests/architecture.test.ts` reads the names marked `// engine/*` in `MatchEngine.ts` and fails when a file in `src` or `server` outside `src/sim/game` uses one of them on an engine. `EngineCore.ts` says it is about half the class, not a protective boundary. In `Spawning.ts` the mine in `returnBeatenBalls` is called `mine`. The header of `MatchEngine` also names releasing tools and queries.

**Files:** Create `src/sim/ai/PlanTypes.ts`, `Terrain.ts`, `FortActions.ts`, `Rollouts.ts`, `ShotScoring.ts`. Modify `CpuPlanner.ts`.

**Produces:**
- `PlanTypes.ts`: `CpuCommand Candidate ScoredEnemy ScoredBuilding` and `interface PlanContext { engine: MatchEngine; active: UnitState; targets: ScoredEnemy[]; buildings: readonly ScoredBuilding[]; fortBuildings: readonly FortBuildingState[] | undefined; lastSuperRoundByTeam: ReadonlyMap<number, number> }`
- `Terrain.ts`: the free functions from `groundYAt` to `hasSafeRetreatPath`, `getEdgeProximity`, `isSteepTerrainAt`, `hasBlockedTerrainLos`
- `FortActions.ts`: `decideFortAction collectVisibleEnemyBuildings computeBuildingExteriorAimPoint` and the fort-bounds helpers
- `Rollouts.ts`: `rolloutProjectileImpact simulateAirstrikeCandidate simulateNapalmStrikeCandidate simulateBallisticCandidate scoreExplosionImpact`
- `ShotScoring.ts`: `scoreEnemies`, the four `score*Candidate` and the four `evaluate*Candidate` methods for guns and buildings

`ctx.engine` is the fog view the planner was given. No module calls `engineOf` except where the code does today. `CpuPlanner` keeps `evaluateCandidate` as a method (a test replaces it) and re-exports today's exports.

- [ ] **Step 0, before moving anything: record what the planner considers.** The recorded matches fire only about a third of the weapons, so they miss most candidate code. In a new `tests/golden/cpu-candidates.test.ts`, hash every queue `buildCandidateQueue` returns (each candidate in order, with its weapon, aim, power and score) and the score `evaluateCandidate` gives each one. Add set positions until every weapon the planner has candidate code for appears in a queue at least once; the test lists those weapons. Include a computer player that starts in scuba gear under water: it never puts gear on by itself, so no match covers its swimming. Commit `test: pin what the computer player considers`.
- [ ] One commit per file, each after `npx vitest run tests/golden tests/sim/cpu-planner.test.ts tests/sim/cpu-side-view.test.ts tests/sim/cpu-view.test.ts` and a full check: `refactor(ai): <plan types and terrain|fort actions|rollouts|shot scoring>`

### Task 15: Planner: candidates by weapon family

**Files:** Create `src/sim/ai/candidates/*.ts`. Modify `CpuPlanner.ts`.

**Produces:**

```ts
export interface CandidateLists { tactical: Candidate[]; specialBallistic: Candidate[]; siegeBallistic: Candidate[]; ballistic: Candidate[] }
export function buildCandidateQueue(ctx: PlanContext): Candidate[]; // candidates/index.ts
```

| File | Sections of today's `buildCandidateQueue` |
|---|---|
| `tactical.ts` | 0 |
| `close.ts` | 1, 2, 2b |
| `sky.ts` | 3, 4, 4b |
| `critters.ts` | 3b, 3c, 3d |
| `lobbed.ts` | 5, 6, 6b, 7, 8, 9 |
| `siege.ts` | 10a–10g |
| `supers.ts` | `buildSuperCandidates findBestPlacementTarget passesSuperValueGate` |

- [ ] **Step 1: Turn each numbered section into its own function** `(ctx, target, ti, lists) => void`. `index.ts` keeps the loop over targets and calls them **in today's order** (1, 2, 2b, 3, 3b, 3c, 3d, 4, 4b, 5 …), even though that alternates between files. The planner checks a limited number of candidates, so order decides what it finds. Values shared by sections (`dist`, `horizDist`, yaw) are computed once in the loop and passed on `target`.
A helper that only one family uses goes to that family's file (`depthChargePower`, `isHomingLaunchBlocked`, `evaluateGroundCritterPath`, `hasAllyOnCritterCorridor`, `isSafeHazardLanding`, `pickNearestFuses`, `findNearestMeleeTarget` …).

- [ ] **Step 2: Same tests as Task 14,** full check, commit `refactor(ai): candidates by weapon family`.
- [ ] **Step 3: `src/sim/ai/Search.ts`:** what the computer player does without a shot: `planTeleport landingAt teleportSpot clearLine searchForEnemy searchTarget teleportToSearch buildSafeFallback buildFogScoutPlan findSafeNearbyCrate`. They return a plan or a place; `CpuPlanner` stores it. What is left there is state, the stages (thinking, moving, aiming, firing, retreat) and choosing the plan. Same tests, full check, commit `refactor(ai): searching and fallbacks`. **Open PR E.**

### Task 16: Effects: assets and models

**Files:** Create `src/render/effects/EffectAssets.ts`, `ProjectileModels.ts`, `CritterModels.ts`, `DisasterModels.ts`, `ItemModels.ts`, `AimAndPreviews.ts`. Modify `EffectsRenderer.ts`.

**Produces:**
- `class EffectAssets { readonly unitSphereGeo …; track<T extends { dispose(): void }>(r: T): T; dispose(): void }`: every shared geometry and material from the constructor, same names
- `buildProjectileVisual(a: EffectAssets, p)`, `createCritterMesh(a, kind)`, `animateCritterMesh`, `buildDisasterVisual(a, d)`, `buildMineVisual(a)`, `buildCrateVisual(a, c)`
- `class AimAndPreviews`: `syncAimIndicator syncGunSight setAirstrikePreview setTeleportPreview setBridgePreview setSuperStrikePreview setHomingBeacon update clear`

`EffectsRenderer` keeps its public methods and passes calls on.

- [ ] **Step 1: Add a leak test** to `effects-renderer.test.ts`: count `dispose` events on every geometry and material reachable from `effects.group` after one of each entity is synced; after `dispose()`, none is missed. Run it before moving anything.
- [ ] **Step 2: One commit per file,** each after `npx vitest run tests/render` and a full check: `refactor(effects): <assets|projectile models|critter models|disaster models|item models|aim and previews>`. Smoke script after the last.

### Task 17: Effects: the short-lived ones

**Files:** Create `src/render/effects/Transients.ts`, `vfx/blasts.ts`, `weapons.ts`, `critters.ts`, `disasters.ts`, `status.ts`. Modify `EffectsRenderer.ts`.

**Produces:** `class Transients { add(e: TransientEffect): void; update(dt): void; clear(): void }` and `interface VfxContext { assets: EffectAssets; transients: Transients; boardCenter: { x: number; z: number } }`. Each `spawnXVfx` becomes a function with `v: VfxContext` first.

- `blasts.ts`: explosion, mushroom cloud, nuke flash, fireworks, splash, Poland apex, bomb embedded
- `weapons.ts`: shotgun, sniper and SMG traces, bat swing, melee strike, holy choir, tool tick, teleport, bridge placed, sticky attach
- `critters.ts`: hop, wing deploy, launch
- `disasters.ts`: warning, obelisk slam, laser tick
- `status.ts`: death poof, ghost, damage popup, gas release, fire and poison tick, chute deployed, buff, thaw

- [ ] **Step 1: `Transients` and `blasts`,** then one commit per remaining file; checks as in Task 16. `handleEvents` keeps its `switch`.
- [ ] **Step 2: Smoke script; look at one explosion, one critter and one super weapon in the browser** beside the version on `main`. **Open PR F.**

## Done when

- The recorded hashes are the ones from Task 1, unless gameplay was changed on `main` in between.
- `tests/architecture.test.ts` passes with no exceptions listed.
- `main.ts` holds wiring and the frame loop; the other three files each hold the one job the spec gives them.
