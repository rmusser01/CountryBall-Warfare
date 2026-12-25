# Side View Maps in the Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make, draw, save and play side-view (strip) maps in the Level Editor.

**Architecture:** A side-view map is a `VoxelGrid` with `strip: true`, the grid the match already uses; `grid.strip` is the only switch every layer reads. The existing editor edits it through the match's side camera, with the pointer read on the strip's middle plane.

**Tech Stack:** TypeScript, three.js, Vite, Vitest.

**Spec:** docs/superpowers/specs/2026-12-24-strip-maps-design.md

## Global Constraints

- `src/sim/` imports neither three.js nor DOM.
- After any editor operation or load, a strip grid's depth slices are identical.
- Side-view maps are saved as version 3 with `view: 'side'`; 3D maps are still written as version 2; versions 1 and 2 load as 3D.
- Strip sizes: `getBoardPreset('side', size)` (192×72, 256×80, 352×96, 8 deep).
- 3D editing and 3D saved maps behave as before. Existing tests change only where they assert "Side View cannot use a custom map".
- Hidden on strips: Tunnel, Keep, Slot, Bridge tools, Fort starter, Playtest Forts, orbit, fly mode, Box height.

## Review Focus

- A strip file whose depth slices differ (hand-edited or corrupt): loads with identical slices, no crash.
- Undo and redo across a 3D / Side View switch: the old map comes back exactly and no hidden tool stays selected.
- Tools at the strip's ends, in the sky and in the sea: edits are clipped, bedrock stays, slices stay identical.
- A picked map that does not fit the mode (setup, lobby, server, saved setup choices): never starts a 3D map in Side View or the reverse.
- A saved strip with no pins, or only sea: balls spawn on dry land, or Play is refused with the existing "Add dry terrain" message.

---

### Task 1: Side-view maps in the save format

**Files:**
- Modify: `src/sim/editor/CustomMapFormat.ts`, `src/storage/CustomMapStore.ts`, `server/Library.ts`
- Test: `tests/sim/strip-map-format.test.ts`

**Interfaces:**
- Produces: `CUSTOM_STRIP_VERSION = 3`; `CustomMapData.version: 2 | 3`; `CustomMapData.view?: 'side'`; `CustomMapMeta.view?: 'side'`. `serializeCustomMap` reads `params.grid.strip` (no new parameter). `parseCustomMapJson` returns a grid with `strip === true` for side maps.

- [ ] **Step 1: Write the failing tests**

```ts
const strip = () => {
  const g = new VoxelGrid(192, 72, 8, { strip: true });
  for (let x = 20; x < 170; x++) for (let y = 0; y < 14; y++) g.set(x, y, 0, VoxelMaterial.ROCK);
  g.set(30, 14, 0, VoxelMaterial.STEEL);
  return g;
};
const save = (grid: VoxelGrid) => serializeCustomMap({ id: 'a', name: 'A', mapSize: 'small', biome: 'temperate', waterLevel: 6, spawns: [], grid });

it('a side map round-trips as version 3', () => {
  const data = save(strip());
  expect([data.version, data.view]).toEqual([3, 'side']);
  const parsed = parseCustomMapJson(JSON.stringify(data));
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.grid.strip).toBe(true);
  expect(parsed.grid.rawData()).toEqual(strip().rawData());
});
it('a 3D map is still version 2 with no view', () => { /* version 2, view undefined, grid.strip false */ });
it('uneven slices load even', () => { /* write one cell into rawData() at z=1 only, save, parse: every z equals z = 4 */ });
it('version 3 without view is refused', () => { /* ok false */ });
it('the map list keeps the view', () => { /* CustomMapStore save then listMaps()[0].view === 'side' */ });
it('the server library keeps a side map', () => { /* LibraryStore add + list returns it with view 'side' */ });
```

- [ ] **Step 2:** `npx vitest run tests/sim/strip-map-format.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** Preset is `getBoardPreset('side', mapSize)` for strips. Parse: copy the slice at `z = planeZ` over every z after decoding; drop `fortSlots`; set every pin's `z` to `grid.planeZ`. `extractMeta` / `isValidMeta` carry `view` (absent or `'side'`); `validLibraryData` accepts the same two.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `feat(maps): side view maps in the save format`.

### Task 2: The editor session holds a strip map

**Files:**
- Modify: `src/sim/editor/EditorSession.ts`, `src/sim/editor/EditorHistory.ts`
- Test: `tests/sim/editor-strip-session.test.ts`

**Interfaces:**
- Consumes: Task 1's serialize/parse.
- Produces:
  - `EditorSessionOptions.view?: 'side'` (with no `grid`: a flat strip of `mapSize`; `starter: 'ocean'` gives sea).
  - `setView(view: 'side' | '3d', seed: string): void` — one undo step; side: generated strip (style `'random'`); 3D: generated island with `DEFAULT_ISLAND_PRESET`; keeps `mapSize` and biome, takes the preset's initial water level, clears pins and Fort markers, resets a tool hidden on strips to `'add'`.
  - `applyStripTemplate(style: StripStyleId | 'random', seed: string): void` — Roll on a strip, one undo step, clears pins.
  - `applyFlatIslandTemplate` / `applyBlankOceanTemplate` / `resizeMapSize` work on strips.
  - `setTool` ignores `tunnel`, `fort_keep`, `fort_slot`, `fort_bridge` on strips.
  - `EditorSnapshot.strip: boolean`; `HistoryApplyResult.sizeChanged` is true when size or view changed.

- [ ] **Step 1: Write the failing tests** (`uneven(grid)` counts cells differing from slice 0)

```ts
it('switching view is one undo step both ways', () => {
  const s = new EditorSession({ mapSize: 'small', biome: 'temperate' });
  const before = s.grid.rawData().slice();
  s.setView('side', 'v1');
  expect([s.grid.strip, s.grid.sizeX, s.grid.sizeZ]).toEqual([true, 192, 8]);
  s.undo();
  expect(s.grid.strip).toBe(false);
  expect(s.grid.rawData()).toEqual(before);
  s.redo();
  expect(s.grid.strip).toBe(true);
});
it('resize stays a strip and keeps the middle', () => { /* side, set a STEEL block at x=96,y=20; resizeMapSize('medium'): strip, sizeX 256, block at x=128, uneven 0; pin x shifts by 32; undo restores 192 */ });
it('flat and ocean templates are even; flat has sea at both ends', () => { /* getSurfaceY(5,4) < waterLevel, getSurfaceY(96,4) === 12, getSurfaceY(186,4) < waterLevel */ });
it('roll generates the asked style', () => { /* applyStripTemplate('construction','r'): grid equals generateStrip with that seed/style/biome/water */ });
it('hidden tools cannot be picked', () => { /* setTool('tunnel'), setTool('fort_keep') leave 'add' */ });
it('a saved strip comes back as a strip', () => { /* toCustomMapData -> parse -> fromCustomMap: grid.strip */ });
```

- [ ] **Step 2:** `npx vitest run tests/sim/editor-strip-session.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** Flat strip: columns `STRIP_SEA_MARGIN <= x < sizeX - STRIP_SEA_MARGIN` filled to `floor(water) + 6` with `pickFlatIslandMaterial`; the rest `SAND` at y 1; write every z. Resize copies all z rows on strips (3D keeps the 1-block border) and `wouldCropSolidTerrain` never counts z on strips. `applySnapshot` builds the grid with `getBoardPreset(target.strip ? 'side' : undefined, target.mapSize)` and `{ strip: target.strip }`.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `feat(editor): hold and generate side view maps`.

### Task 3: The tools on a strip

**Files:**
- Modify: `src/sim/editor/EditorSession.ts`, `src/sim/editor/VoxelBrush.ts`, `src/sim/editor/EditorObject.ts`
- Test: `tests/sim/editor-strip-tools.test.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `planeHit(origin: Vec3, dir: Vec3): { point: Vec3; normal: Vec3; voxel: Vec3 } | null` — where the ray meets `z = planeZ`, `normal` all zero, `voxel` the floored point; null off the strip or the ray parallel.
  - `flattenShape(shape, depth): ` same type — each (x, y) takes the non-air voxel with the largest z, repeated over `depth`.
  - `get placedShape()` — `stampShape`, flattened to `grid.sizeZ` on strips. `stampOrigin` / `stampObject` use it; on strips origin `z` is 0.
  - `captureObject(grid, range, top = grid.sizeY - 3)`.

- [ ] **Step 1: Write the failing tests**

```ts
it('the pointer works in empty sky', () => { /* planeHit({x:50.5,y:40.5,z:100},{x:0,y:0,z:-1}) -> point {50.5,40.5,4}; radius 3 add dab there makes (50,40) solid, uneven 0 */ });
it('cube and single block are centred on the pointer', () => { /* brushCenter with zero normal; single add at (50,40) places exactly that column-row */ });
it('raise works on a cave floor and leaves the roof', () => { /* floor y<=10, roof y 20..22; raise at point y 14: floor becomes 11, roof unchanged */ });
it('flatten removes only what stands on the ground', () => { /* floor y<=10, bump to 13, roof 20..22; stroke starting at y 10: bump gone, roof unchanged; stroke at y 12 fills to 12 */ });
it('box is a rectangle in the picture; hollow is its outline', () => { /* startBox at (50,30), dragBox with a ray at (55,34): 6 x 5 filled; boxHollow: only border; one undo step */ });
it('capture saves exactly the rectangle', () => { /* solid above the rectangle is not in the shape */ });
it('a stamp is pressed flat and undoes cleanly', () => { /* 2-deep shape: ROCK at z0, BRICK at z1 (nearer) -> strip cell BRICK, uneven 0; undo restores exactly */ });
it('a spawn pin clicked in the sky lands on the ground below', () => { /* placed pin y = ground + 1, z = 4.5 */ });
it('every tool stays even at the edges', () => { /* dabs, box, stamp at x = 0.5 and sizeX - 0.5, y = 0.5 and sizeY - 0.5: uneven 0, y=0 all BEDROCK */ });
```

- [ ] **Step 2:** `npx vitest run tests/sim/editor-strip-tools.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** On strips: `brushCenter` returns the point (cube: centred with the zero normal); `applyRaise` / `applyFlatten` loop x only at `floor(planeZ)` with footprint `|dx| <= radius`; ground is `grid.groundAt(x, center.y, z)` for Raise and `grid.groundAt(x, targetY, z)` for Flatten, which removes up from `targetY + 1` to that ground's top or fills from ground + 1 to `targetY`. Box drag reads the ray on `z = planeZ`, ranges over x and y, writes one z (the grid fills the depth), ignores `boxHeight`, walls are the rectangle's outline; capture passes z `0..sizeZ-1` and `top = range.max.y`. `placeOrToggleSpawn` first turns a strip click into the top of `groundAt` under it.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `feat(editor): draw on side view maps`.

### Task 4: A match on a saved strip

**Files:**
- Modify: `src/sim/game/MatchEngine.ts`
- Test: `tests/sim/strip-custom-match.test.ts`

**Interfaces:**
- Produces: `new MatchEngine({ gameMode: 'side', mapSize, customWaterLevel, customSpawns }, stripGrid)` plays on `stripGrid` with `stripStyle === null`. A non-strip grid is still ignored.

- [ ] **Step 1: Write the failing tests**

```ts
it('uses the given strip, its water and its pins', () => { /* engine.grid === grid; waterLevel 9; a pinned ball at the pin with pos.z === grid.planeZ */ });
it('balls without pins spawn on dry land on the plane', () => { /* 4 v 4, no pins: all y > water, z === planeZ */ });
it('a CPU turn runs on it', () => { /* two CPU teams, step until turnCount 2, within 60 s of sim time */ });
```

- [ ] **Step 2:** `npx vitest run tests/sim/strip-custom-match.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** In the `isSideMode` branch, take `existingGrid` when `existingGrid?.strip`; water is the clamped `customWaterLevel` or the preset's. `validateCustomSpawnPin` returns `z: grid.planeZ` on strips.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `feat(side): play a saved side view map`.

### Task 5: The server takes side-view maps

**Files:**
- Modify: `server/GameRoom.ts`, `src/net/Protocol.ts` (`CustomMapSummary.view?: 'side'`)
- Test: the existing GameRoom test file that covers custom maps (`tests/server/`)

- [ ] **Step 1: Write the failing tests:** `a side room accepts a side map and starts on it` (engine grid equals the file's, `config.gameMode === 'side'`); `a map of the wrong kind is refused` (both directions, `INVALID_MAP`, "That map is for a different game mode."); `changing mode drops a map that does not fit` (both directions).
- [ ] **Step 2:** run that file — expect FAIL.
- [ ] **Step 3: Implement.** Refuse on upload when `(map.view === 'side') !== (gameMode === 'side')`; on a `gameMode` patch drop a map that no longer fits; replace the start-time "Side View cannot use a custom map" refusal with the mismatch check; a side map starts with `gameMode: 'side'` and `mapSize` from the file. Replace the old refusal test.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `feat(net): side view rooms take side view maps`.

### Task 6: The editor screen

**Files:**
- Modify: `src/ui/EditorOverlay.ts`, `src/main.ts`, `src/render/EditorRenderer.ts` (only if the preview needs it)
- Test: `tests/ui/` (the existing EditorOverlay test file)

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces: callbacks `onSelectView(view: 'side' | '3d')`, `onRollStrip(style: StripStyleId | 'random')`.

- [ ] **Step 1: Write the failing test:** `sync on a strip session shows 3D / Side View pills and strip styles, and hides Tunnel, the Fort tools, Fort starter, Playtest Forts and Box height`.
- [ ] **Step 2:** run it — expect FAIL.
- [ ] **Step 3: Implement.** Panel: **3D / Side View** pills above Generate; on strips, pills Spires / Construction / Cavern / Random with Roll and Surprise (random style). `main.ts` on strips: size the board with `ensureBoardSize(size, water, 'side')` and frame with `hybridCamera.setSideBoard(sizeX, sizeY, planeZ)`; pick with `session.planeHit` (no voxel raycast); wheel uses `hybridCamera.zoom`; skip `followGround`, fly mode and X-ray; object preview gets `session.placedShape`; `onPlayMap` uses `gameMode: 'side'`. A view or size change goes through `refreshEditorBoard`.
- [ ] **Step 4:** `npm run build && npm test` — PASS.
- [ ] **Step 5:** Commit `feat(editor): side view mode on screen`.

### Task 7: Picking a side-view map

**Files:**
- Modify: `src/ui/SetupOverlay.ts`, `src/ui/LobbyOverlay.ts`, `src/main.ts`
- Test: `tests/ui/` (the existing SetupOverlay and LobbyOverlay test files)

- [ ] **Step 1: Write the failing tests:** `Side View lists only side maps under "Generated strip"`; `the other modes list only 3D maps`; `changing mode drops a picked map that does not fit`; `a lobby host in Side View is offered only side maps`.
- [ ] **Step 2:** run them — expect FAIL.
- [ ] **Step 3: Implement.** Filter both lists on `(map.view === 'side') === (mode === 'side')`; size labels use `getBoardPreset(map.view, map.mapSize).label`, side maps tagged "Side View". `onStartMatch` keeps the picked id in Side View and uses the map's size; the setup preview shows the picked strip instead of generating one; a saved setup choice that does not fit its mode is cleared.
- [ ] **Step 4:** `npm run build && npm test` — PASS.
- [ ] **Step 5:** Commit `feat(side): pick a saved side view map`.

### Task 8: Check it in the game

- [ ] **Step 1:** `npm run build && npm test` — exit 0.
- [ ] **Step 2:** In a browser: make a side map (switch view, roll each style, draw with each tool, stamp an object, pin spawns, change size, undo), save, reload, Play Map with a CPU turn, pick it from setup in Side View, and pick it in a two-window online room. Check no console errors and that 3D editing still behaves. Fix what fails, failing test first where testable.
- [ ] **Step 3:** Tick TASK-31 criteria #2 and #3 in `backlog/tasks/task-31 - *.md`, set it Done, commit.
