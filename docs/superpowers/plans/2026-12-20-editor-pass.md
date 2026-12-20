# Editor: Random Levels and Controls Pass (Piece 7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The level editor gets a Generate panel. You pick an island shape (or "Surprise me"), a size and a biome, and press 🎲 Roll; every roll can be undone. The islands save to the shared library as levels. The editor's brushes, camera and keys also stop feeling wonky.

**Architecture:**
- **Sim (pure):**
  - `EditorSession` gains a stroke-start aim grid, brush centres, a time-based Raise, and resizes that can be undone.
  - History snapshots remember the map size.
  - A Roll is the existing undoable `applyProceduralTemplate`.
- **Camera:** `HybridCamera` gains:
  - a pivot that follows the ground;
  - zoom toward the cursor;
  - pan speed that scales with distance;
  - an eased lift over hills;
  - a fly start near the ground;
  - save and restore of the orbit view.
- **UI:**
  - `EditorOverlay` gets the Generate section and an out-of-reach hint.
  - A new `src/ui/editorKeys.ts` holds the single key layout and the hint-bar text.
  - `EditorRenderer` draws Raise as a column.
  - `main.ts` wires everything.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3 (node env, hand-rolled DOM fakes), Node 24 `ws` server.

**Spec:** `docs/superpowers/specs/2026-12-17-readability-teams-radar-editor-design.md`, §4 Piece 7, together with §1 anti-goals and §2 constraints. Backlog TASK-5. Playtest item 7 (Back loses work) was fixed in Piece 1 and is out of scope.

## Rulings (decisions this plan makes; the owner reviews them with the plan)
1. **Saving and listing already work, so they need no code.**
   - `saveEditorMap` calls `mapLibrary.saveMap`. That PUTs to the server library when the server is reachable (Piece 4) and falls back to browser storage when it isn't.
   - Setup (`refreshSetupCustomMaps`) and the lobby (`setCustomMaps(mapLibrary.listMaps())`) read the same cache, which `saveMap` updates.
   - So the "saveable" half of AC #1 and all of AC #2 are existing behaviour. Task 8 proves them end to end.
2. **Generate panel layout.** One "Generate" section at the top of Map Settings, containing in order:
   - Shape pills: Archipelago, Twin Peaks, Atoll, Fortress Mesa, Surprise me.
   - The existing Map Size and Biome pills, moved inside it, with unchanged behaviour.
   - A **🎲 Roll** button.

   Reason: one size control and one biome control, with nothing duplicated.
3. **What a Roll does.**
   - It calls `applyProceduralTemplate(shape, session.biome, generateRandomSeed())` at the session's current size and water level.
   - It clears spawn pins, as today.
   - It keeps the map's name and id, so a Save after a Roll updates the same library map.
   - Toast: `Rolled <Shape> (Ctrl+Z to undo)`.
4. **Surprise me.**
   - It is selected by default.
   - At each Roll, `EditorOverlay` picks one of the four shapes with `Math.random()`. This is in the UI layer, never the sim.
   - The toast names the shape, so the player knows what they got.
5. **Starter pills.** The old "Procedural" starter pill is removed, because Roll replaces it. "Starter Templates" becomes **"Start Over"**, with Flat Island and Blank Ocean.
6. **Resizing can be undone.**
   - Snapshots carry `mapSize`, and undoing across a size change swaps the grid back.
   - `resizeMapSize` commits any open stroke, then pushes one snapshot step. Today it calls `history.clear()` instead.
   - Reason: §1, never lose a player's work. Shrinking crops terrain, and today that crop can't be undone. Picking a size before rolling must not throw away the island or its undo history.
7. **History memory.**
   - The history cap stays at 40 entries, first in first out.
   - One Roll or resize step holds two RLE grids, about 0.1–0.3 MB on Large, so the worst case is about 25 MB.
   - There's no dedupe. Mark this with a `// ponytail:` comment at `pushSnapshot`.
8. **Strokes aim at the ground as it was when they began.**
   - At `beginStroke` the session copies the grid into one reused buffer, `aimGrid`.
   - Every editor raycast during a stroke aims at that copy. This covers both camera modes and every tool, including 1×1 blocks.
   - Reason: it is the spec's own rule, implemented in one place.
   - Consequence: holding a 1×1 break or place in fly mode acts once per click. It no longer tunnels or builds a tower (Open question 3).
9. **"One layer per pass."**
   - A pass is one press–drag–release.
   - A pass cuts once into the ground as it was when the pass began. Going over the same spot again in that pass removes nothing more, and the next pass cuts the next layer.
   - The same rule makes Add lay one even layer per pass, and stops Tunnel boring deeper while you drag (Open question 1).
10. **Brush centres move into the sim** as `EditorSession.brushCenter`, keeping today's offsets:
    - Add: +0.45·r along the normal.
    - Carve: −0.35·r along the normal.
    - Raise: the top of the live column, so its preview sits on the current ground.
11. **Raise is time-based.**
    - While held, it takes one step every `RAISE_STEP_SECONDS = 0.125` s, which is 8 layers per second.
    - Mouse moves only change where it rises.
    - `dt` is clamped to 0.25 s per tick, and nothing rises after the stroke ends.
    - Fly mode keeps its existing 0.16 s held repeat, which is already time-based.
12. **Raise preview.**
    - It is a column standing on the current ground, of radius r and height 2r.
    - It uses the cylinder rig, or the cube rig when the brush shape is Cube.
    - It reuses existing rigs, so it creates no new GPU resources.
13. **Map edge.**
    - A hit on any of these counts as no hit:
      - the outer ring (x or z is 0 or size−1);
      - bedrock (y = 0);
      - anything above the ceiling (y > sizeY−3).
    - No hit means no preview, no click, and the coordinates read "—".
    - This is one guard in `raycastEditorFromNdc`, which every editor raycast passes through. It uses `isEditableVoxelCoord`, which becomes public.
    - Reason: these are exactly the voxels the brush code already refuses to write.
14. **The orbit pivot follows the ground.**
    - `target.y` eases at a rate of 6/s toward the higher of the top solid voxel + 1 and the water level, under the pivot.
    - The manual pivot height on Q/E is removed. X-ray and Fly cover looking inside terrain.
    - Recentring puts the pivot on the ground at the map centre.
15. **Zoom.**
    - It is multiplicative: ×e^(0.02·u), where u is today's clamped wheel units. That is about 12% per mouse notch.
    - It zooms toward the point under the cursor, scaling the pivot about that point so it stays put. With no hit, it zooms about the pivot.
    - Matches keep today's linear `zoom()`.
16. **WASD pan speed** is max(8, 0.65 × distance) units/s, which gives today's 46 at the default distance of 72. Drag-pan already scales with distance.
17. **Smooth lift over hills.**
    - Today's "never inside terrain" lift stays as a hard floor.
    - On top of it, an eased lift heads toward the highest ground + 2.6 within ±6 voxels of the camera. It rises at 12/s and falls at 4/s.
    - The camera therefore starts rising before a hill and settles after it.
    - This lives in `applyOrbitTransform`, so match tabletop views get it too (Open question 2).
18. **One key layout**, defined as a table in `src/ui/editorKeys.ts`.
    - **Same meaning in both modes:**
      - 1–7: tools.
      - Q/E: previous/next material.
      - `[` `]`: brush size.
      - P: pick material.
      - X: X-ray.
      - Del/Backspace: remove the hovered spawn pin.
      - H: home.
      - V: switch mode.
      - Ctrl+Z/Y/S: as today.
      - Wheel: zoom in orbit, move forward/back in fly.
      - WASD: pan in orbit, fly in fly.
    - **Fly only:** Space/Shift for up/down, F to toggle fast, double-tap W to sprint.
    - **Orbit** keeps Shift+drag and middle-drag pan.
    - **Removed:**
      - T (3 is Tunnel);
      - 7 as a spawn toggle (7 is Spawn);
      - digits as materials;
      - Q as fast;
      - the wheel as material.
19. **Fly start and reach.**
    - Fly starts 12 voxels from the pivot toward the orbit camera, 6 voxels up, and at least 3 above the ground at that spot. It looks at the pivot.
    - FOV (68) and reach (48 for 1×1, 72 for brushes) are unchanged.
    - "Out of reach — fly closer" shows under the crosshair when the centre ray finds terrain only beyond reach.
20. **One brush size for both modes.** The orbit/fly radius swap is deleted, so entering fly no longer forces 1×1.
21. **Returning from a play-test.**
    - ▶ Play Map stores the orbit view together with the session object. If you are in fly mode, the view is first converted to its orbit equivalent.
    - Re-entering the editor with that same session restores the view. Any other entry recentres.
22. **Hint bar.** Its text comes from `editorControlsHint(fly)` and may wrap to two lines instead of being cut off with "…".

23. **Owner answers (2026-12-20), all "A":**
    - **Carve, one layer per pass:** each press–drag–release takes one brush-sized bite into the ground as it was when the pass began, and the next pass bites deeper (Ruling 9).
    - **The eased hill lift also applies to the in-match Tabletop camera** (Ruling 17). Matches share `applyOrbitTransform`, so no editor-only switch is needed.
    - **Holding a 1×1 break or place in fly mode acts once per click,** following Ruling 8 with no exemption.

## Global Constraints
- **The sim stays pure.** `src/sim` stays deterministic, with no `Math.random`, no DOM and no timers. Time reaches the sim only as a `dt` argument, in `holdRaise`.
- **GPU resources.** Every three.js geometry, material and texture is disposed. This piece adds none, because the Raise column reuses the brush rigs. If an implementer does add one, `EditorRenderer.dispose` must free it.
- **User text** is set only with `textContent`.
- **Never lose a player's work.**
  - Every Roll, template and resize is one undoable step.
  - Nothing in this piece clears undo history.
  - Piece 1's Back prompt, tab-close warning and draft are left untouched.
- **Offline and online both work.** Offline is `npm run dev` with maps in browser storage. No new server routes or messages.
- **Dependencies and tests.** No new dependencies. Tests run in vitest's node env, and UI tests copy the `FakeEl` harness from `tests/ui/editor-overlay.test.ts`.
- **Commands:** `npm run typecheck`, `npm test`, `npm run build`.
- **Never start anything on port 8787**, the owner's live LAN game. Check servers use port 8791, `HOST=127.0.0.1` and a scratch `DATA_DIR`.
- **Commit trailer:** every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. **Undo and redo across a size change.**
   - The sequence is an edit, then a resize, then a Roll, then undo all the way back and redo. It includes a resize while a stroke is open.
   - Each change must land on a grid of the size it was recorded on.
   - Owned by the Task 3 tests.
2. **Saving a rolled Large island to the server library.**
   - It must stay under the 2 MB map cap (`MAX_CBMAP_BYTES`; the server allows 16 KB more) and save successfully.
   - Owned by the Task 4 size-cap test and the Task 8 Large save.
3. **A held Raise that ends abnormally**, through lost pointer lock, a window blur or a long frame.
   - It must not keep rising, and nothing may rise after release.
   - Owned by the Task 2 tests: `holdRaise` returns 0 after `commitStroke`, and one 5 s tick raises exactly 2.
4. **Zooming with the cursor over sky or off the map, or at the distance limits.**
   - The pivot must not jump, and the distance must clamp.
   - Owned by the Task 5 `zoomToward` test (null focus, and factor 0.001).
5. **Typing the map name.**
   - Digits, Q, E, F and P must type text, not switch tools or materials.
   - The new key dispatch must stay below the existing `isEditableElementFocused` return.
   - Owned by Task 7 (where the dispatch sits) and Task 8 (typing "Q1F" into the name field).

---

### Task 1: Strokes aim at the ground as it was when they began; nothing targets the map edge

**Files:**
- Modify: `src/sim/editor/EditorSession.ts`:
  - `beginStroke` (about :229) fills the aim buffer;
  - new `aimGrid` and `brushCenter`;
  - `isEditableVoxelCoord` (about :323) becomes public and floors its inputs.
- Modify: `src/main.ts`:
  - `raycastEditorFromNdc` (about :871–917) raycasts against `editorSession.aimGrid` and returns null for hits that can't be edited;
  - delete `computeEditorBrushCenter` (about :986–1004);
  - `applyEditorDabAtHit` (about :1048) and the frame-loop brush preview (about :3970) call `session.brushCenter` instead.
- Test: `tests/sim/editor-strokes.test.ts` (new).

**Interfaces (produces):**
- `get aimGrid(): VoxelGrid`. During an open stroke it is the grid as it was at `beginStroke`; otherwise it is `grid` itself.
- `brushCenter(point: Vec3, normal: Vec3): Vec3`, with r = `this.radius`:
  - `add`: point + normal·0.45·r;
  - `carve`: point − normal·0.35·r;
  - `raise`: `{ x: point.x, y: grid.getSurfaceY(point.x, point.z) + 1, z: point.z }`;
  - any other tool: point.
- `isEditableVoxelCoord(x: number, y: number, z: number): boolean`. It floors its inputs and returns true only if 1 ≤ x ≤ sizeX−2, 1 ≤ y ≤ sizeY−3 and 1 ≤ z ≤ sizeZ−2.

- [ ] **Step 1: Write the failing tests.**

  Setup: a flat Small session, with `y = grid.getSurfaceY(64, 64)`. Use `ORIGIN = (64.5, y+30, 84.5)` and `DIR = normalize((64.5, y+0.5, 64.5) − ORIGIN)`.
  ```ts
  function pass(s: EditorSession, dabs: number): void {
    s.beginStroke();
    for (let i = 0; i < dabs; i++) {
      const hit = raycastVoxels(s.aimGrid, ORIGIN, DIR, 200);
      s.applyDab(s.brushCenter(hit.point, hit.normal), hit.normal, DIR, i === 0);
    }
    s.commitStroke();
  }
  const same = (a: EditorSession, b: EditorSession) =>
    Buffer.from(a.grid.rawData()).equals(Buffer.from(b.grid.rawData()));
  ```
  - **aimGrid lifecycle:**
    - Before a stroke, `aimGrid` is `grid`.
    - After `beginStroke` and one Add dab:
      - `grid.getSurfaceY(64,64) > y`;
      - `aimGrid.getSurfaceY(64,64) === y`;
      - `aimGrid !== grid`.
    - After `commitStroke`, `aimGrid === grid`.
    - A new `beginStroke` refreshes it: `aimGrid.getSurfaceY(64,64)` now equals the raised height.
  - **One pass, one cut.**
    - For each tool in `['add', 'carve', 'tunnel']`, with radius 2 and the sphere shape, run `pass(A, 5)` on session A and `pass(B, 1)` on session B. Then `same(A, B)` is true.
    - A second `pass(A, 1)` then changes the grid. For Carve, the surface at (64,64) is lower than after the first pass; for Add, it is higher.
  - **`brushCenter`,** with radius 2, point (10, 5, 10) and normal (0, 1, 0):
    - Add gives y 5.9.
    - Carve gives y 4.3.
    - Tunnel returns the point unchanged.
    - Raise over a column whose top solid voxel is at T gives (10, T+1, 10).
  - **`isEditableVoxelCoord`** on Small (128×64×128):
    - (0,5,64), (127,5,64), (64,5,0), (64,0,64) and (64,62,64) are false.
    - (1,1,1), (126,61,126) and (64.9, 5.2, 64.1) are true.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/sim/editor-strokes.test.ts`. They should FAIL, because `aimGrid` is undefined.
- [ ] **Step 3: Implement.**
  - **Aim buffer:**
    - Add `private strokeStartGrid: VoxelGrid | null`.
    - `beginStroke` copies `grid.rawData()` into it, cloning a new one only when the grid's dimensions differ.
    - Add the comment `// ponytail: one reused copy per session (≤5.2 MB on Large)`.
  - **Edge guard in `raycastEditorFromNdc`:**
    - After choosing the hit (voxel or sea plane), take `v = hit.voxel ?? floor(hit.point)`.
    - Return null when `!editorSession.isEditableVoxelCoord(v.x, v.y, v.z)`.
    - Leave the Flatten plane lock and the sea fallback alone; they still return clamped interior points.
- [ ] **Step 4: Run the tests.** Run the file, then `npx vitest run tests/sim tests/ui/editor-overlay.test.ts && npm run typecheck`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(editor): strokes aim at the ground as it was when they began; no targets on the map edge`.

### Task 2: Raise rises at a steady rate while held, with a column preview

**Files:**
- Modify: `src/sim/editor/EditorSession.ts`: add `RAISE_STEP_SECONDS` and `holdRaise`; `beginStroke` resets the raise clock.
- Modify: `src/render/EditorRenderer.ts`: a `raise` branch in `updateBrushCursor` (about :306–347).
- Modify: `src/main.ts`:
  - the pointermove sculpt dab (about :2954) skips Raise;
  - in the editor-orbit frame branch, after the hover raycast (about :3942–3946), call `holdRaise` while `editorSculpting` and sync dirty chunks.
- Test: `tests/sim/editor-strokes.test.ts` and `tests/render/editor-renderer.test.ts`.

**Interfaces:**
- Consumes `brushCenter` and `aimGrid` from Task 1.
- Produces:
  - `export const RAISE_STEP_SECONDS = 0.125`.
  - `holdRaise(dt: number, center: Vec3, normal: Vec3, cameraDir: Vec3): number`:
    - returns 0 unless a stroke is open and `tool === 'raise'`;
    - otherwise adds `min(dt, 0.25)` to a clock that `beginStroke` resets;
    - applies one Raise dab per `RAISE_STEP_SECONDS` on that clock;
    - returns the number of voxels changed.

- [ ] **Step 1: Write the failing tests.** Use a flat Small session with tool `raise`, radius 1, and P = (64.5, y+1, 64.5).
  - **Rate:**
    - After `beginStroke`, 64 calls of `holdRaise(1/64, P, up, down)` leave the surface at (64,64) at y+8.
    - At (40.5, ·, 40.5), 4 calls of `holdRaise(0.25, …)` also raise it by 8.
  - **Long frame:** in a fresh stroke, a single `holdRaise(5, …)` raises it by exactly 2.
  - **Stroke ended or wrong tool:**
    - After `commitStroke`, `holdRaise(1, …)` returns 0 and the surface is unchanged.
    - With tool `add` and an open stroke, it returns 0.
  - **Undo:** one held stroke is one undo step, and `undo()` restores the surface to y.
  - **Renderer:**
    - `updateBrushCursor(true, {x:30,y:12,z:40}, 'sphere', 3, 'raise', GRASS)` shows `editor-brush-cylinder` and hides `editor-brush-sphere`.
    - The brush group's `position.y` is 15 and its scale is (3, 3, 3).
    - With `'cube'` it shows `editor-brush-cube` instead.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/sim/editor-strokes.test.ts tests/render/editor-renderer.test.ts`. They should FAIL.
- [ ] **Step 3: Implement.**
  - **Raise branch in the renderer:**
    - Use `cube` when the brush is Cube, otherwise `cylinder`.
    - Position: `(pos.x, pos.y + r, pos.z)`. Scale: `(r, r, r)`.
  - **main.ts:**
    - The pointerdown dab stays as the immediate first step.
    - The orbit frame branch runs `editorSession.holdRaise(frameDt, editorSession.brushCenter(hit.point, hit.normal), hit.normal, getEditorCameraDir())` when `editorSculpting && tool === 'raise' && editorHoverHit`.
- [ ] **Step 4: Run the tests.** Run the files, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(editor): Raise rises steadily while held and previews as a column`.

### Task 3: Resizing can be undone; history snapshots remember the map size

**Files:**
- Modify: `src/sim/editor/EditorHistory.ts`:
  - `mapSize` on `EditorSnapshot` and on `EditorHistoryState`;
  - `sizeChanged` on `HistoryApplyResult`;
  - `applySnapshot` swaps the grid when the size differs.
- Modify: `src/sim/editor/EditorSession.ts`: `resizeMapSize` (about :796–868).
- Modify: `src/main.ts`:
  - new `refreshEditorBoard()`, built from the body now repeated in `onSelectMapSize` (about :2471–2482) and `onImportFile` (about :2566–2577);
  - `performEditorUndo` and `performEditorRedo` (about :1121–1147) call it when `res.sizeChanged` is true;
  - the resize toast.
- Test: `tests/sim/voxel-editor.test.ts`.

**Interfaces (produces):**
- `EditorSnapshot.mapSize: MapSizeId`.
- `EditorHistoryState.mapSize: MapSizeId`. `EditorSession` already has this field.
- `HistoryApplyResult.sizeChanged: boolean`. It is false everywhere except when a snapshot swaps the size.
- `resizeMapSize(next)` calls `commitStroke()` and then pushes one snapshot step. It no longer clears history.
- `refreshEditorBoard(): void`, local to main.ts. It:
  - calls `ensureBoardSize`;
  - sets the mesher biome;
  - calls `markAllDirty` and syncs;
  - sets the water;
  - calls `recenterEditorCamera` at the map centre (Task 5 moves this onto the ground);
  - clears `editorHoverHit` and `editorFlattenY`.

- [ ] **Step 1: Write the failing tests.**
  - **Existing test (about :222):** change its assertion to `expect(session.history.canUndo).toBe(true)`.
  - **New test, `'resize is one undo step and undo/redo swap the grid size back'`.** On a flat Small session:
    1. Paint SNOW at (40, top, 40) in one stroke.
    2. Place a spawn pin at the centre.
    3. Call `resizeMapSize('medium')`.
    4. The first `undo()` returns `sizeChanged: true`. After it:
       - `grid.sizeX` is 128;
       - `mapSize` is `'small'`;
       - `spawns[0].x` is 64.5;
       - the surface at (64,64) equals `topY`.
    5. The second `undo()` puts GRASS back at (40, top, 40). This shows the paint change landed on the small grid.
    6. Two `redo()` calls give `sizeX` 192, `spawns[0].x` 96.5, and SNOW at (72, top, 72).
  - **Resize during an open stroke:**
    1. Call `beginStroke()`, apply one Add dab, then call `resizeMapSize('medium')`.
    2. Expect `history.undoCount` to be 2.
    3. Two undos restore the original Small surface at (64,64).
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/sim/voxel-editor.test.ts`. They should FAIL.
- [ ] **Step 3: Implement.**
  - **`applySnapshot`:** when `target.mapSize !== state.mapSize`, first set `state.grid = new VoxelGrid(<preset dims>)` and `state.mapSize`, then decode into the new grid.
  - **`pushSnapshot`:** add the `// ponytail:` comment from Ruling 7.
  - **Resize toast:** `Resized to <label>`, then ` (outer terrain cropped)` if terrain was cropped, then ` (Ctrl+Z to undo)`.
- [ ] **Step 4: Run the tests.** Run the file, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(editor): map resize is undoable; history snapshots carry the map size`.

### Task 4: Generate panel — shape or Surprise me, size, biome, 🎲 Roll

**Files:**
- Modify: `src/ui/EditorOverlay.ts`:
  - add `ISLAND_SHAPES` and the `onRoll` callback;
  - add the Generate section, holding the shape pills, the moved Map Size and Biome rows, and the Roll button;
  - remove `procedural` from `TEMPLATES` and rename the section heading to "Start Over";
  - change the Save button title to `Save to the map library (Ctrl+S)`.
- Modify: `src/main.ts`:
  - add `onRoll`;
  - delete the `procedural` branch and its toast from `onApplyTemplate` (about :2509–2514 and :2528).
- Test: `tests/ui/editor-overlay.test.ts` and `tests/sim/voxel-editor.test.ts`.

**Interfaces:**
- Consumes the undoable resize from Task 3.
- Produces:
  - `export const ISLAND_SHAPES: ReadonlyArray<{ id: IslandPreset; label: string }>`, using Setup's labels: Archipelago, Twin Peaks, Atoll, Fortress Mesa.
  - `EditorOverlayCallbacks.onRoll: (preset: IslandPreset) => void`.
  - DOM hooks:
    - `.editor-generate-section`;
    - five `[data-editor-shape]` elements: the four ids plus `surprise`;
    - `button.editor-roll-btn`, with text `🎲 Roll`.

- [ ] **Step 1: Write the failing tests.** Add `onRoll: vi.fn()` to `makeCallbacks`.
  - **Default state:** there are five shape pills, and `surprise` has the `active` class.
  - **Section contents:** `.editor-generate-section` contains the 3 `[data-editor-map-size]` pills and the 4 `[data-editor-biome]` pills.
  - **Picking a shape:**
    - Clicking `atoll` makes it active and `surprise` inactive.
    - Roll then calls `onRoll('atoll')`, and the Roll button is blurred.
  - **Surprise me:** click `surprise`.
    - With `vi.spyOn(Math, 'random').mockReturnValue(0.99)`, Roll calls `onRoll('fortress_mesa')`.
    - With `0`, it calls `onRoll('archipelago')`.
  - **Templates:**
    - No `[data-editor-template="procedural"]` element exists.
    - `flat` and `ocean` exist.
    - The root's text contains `Start Over`.
  - **Size cap (sim):** for each of the 4 presets, build `new EditorSession({ mapSize: 'large', starter: 'procedural', preset, seed: 'cap-' + preset })`. Then `JSON.stringify(s.toCustomMapData('cap')).length < MAX_CBMAP_BYTES`.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/ui/editor-overlay.test.ts tests/sim/voxel-editor.test.ts`. They should FAIL.
- [ ] **Step 3: Implement.**
  - **Overlay:**
    - Keep `rollShape: IslandPreset | 'surprise'` as local state.
    - The pills reuse `pill-btn editor-pill-sm`, and Roll uses `btn btn-primary btn-sm`.
    - Bind every one with `bindButtonClick`.
  - **main `onRoll(preset)`:**
    - call `applyProceduralTemplate(preset, editorSession.biome, generateRandomSeed())`;
    - set the mesher biome, `markAllDirty` and sync, as `onApplyTemplate` does;
    - show the toast `Rolled ${label} (Ctrl+Z to undo)`, taking the label from `ISLAND_SHAPES`.
- [ ] **Step 4: Run the tests.** Run the files, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(editor): Generate panel with shape, Surprise me, size, biome and Roll`.

### Task 5: Orbit camera — ground pivot, zoom to cursor, pan scaled by distance, smooth over hills

**Files:**
- Modify: `src/render/HybridCamera.ts`:
  - add `getTarget`, `followGround`, `zoomToward` and `panByInput`;
  - add the eased lift to `applyOrbitTransform` (about :869), which gains a `dt` parameter;
  - delete `adjustTargetY` (about :383).
- Modify: `src/main.ts`:
  - **Wheel** (about :3134–3158): editor orbit calls `zoomToward`; matches keep `zoom`.
  - **WASD and Q/E:**
    - the WASD block (about :3914–3936) becomes `panByInput`;
    - delete the Q/E elevation block, plus `EDITOR_PAN_SPEED` and `EDITOR_ELEV_SPEED` (about :80–81).
  - **Ground follow:** call `followGround` before `hybridCamera.update` in the editor-orbit branch.
  - **Home target:** add `editorHomeTarget()`. It is used in `enterEditorMode` (about :1724–1728), in `refreshEditorBoard` (from Task 3), and for the H key (about :3303–3309).
- Test: `tests/render/hybrid-camera.test.ts`.

**Interfaces (produces):**
- `getTarget(): Vec3`. Returns a copy.
- `followGround(grid: VoxelGrid, waterLevel: number, dt: number): void`. Eases `target.y` toward `max(grid.getSurfaceY(target.x, target.z) + 1, waterLevel)` with a blend of `1 − exp(−6·min(dt, 0.1))`.
- `zoomToward(factor: number, focus: Vec3 | null): void`.
  - It computes `next = clamp(distance·factor, min, max)` and `s = next / distance`.
  - With a focus, it sets `target = focus + (target − focus)·s`, clamped to the board.
  - It ignores factors that are not finite or not positive.
- `panByInput(forward: number, right: number, dt: number): void`. Uses today's heading maths from main.ts (about :3919–3928) at `max(8, 0.65·distance)` units per second.
- `editorHomeTarget(): Vec3`, local to main.ts: `{ x: sizeX/2, y: max(surfaceY(centre) + 1, waterLevel), z: sizeZ/2 }`.

- [ ] **Step 1: Write the failing tests.**
  - **`followGround`:**
    - On `createFlatGrid(14)` with `recenter({64, 40, 64})`, the first `followGround(grid, 6, 1/60)` moves `target.y` by less than 3.
    - After 120 calls, `target.y` is close to 15 (±0.1).
    - Recentred at (5, 40, 5), outside the land, it settles at 6.
  - **`zoomToward`:**
    - Setup: `recenter(64, 15, 64)`, then `update`. Let `focus = {80, 15, 70}` and `p0 = onScreen(cam, focus)`.
    - `zoomToward(0.5, focus)` then `update`:
      - `onScreen(cam, focus)` is within 1e-3 of p0;
      - the camera's distance to `getTarget()` is 36.
    - `zoomToward(0.5, null)` leaves `getTarget()` unchanged.
    - `zoomToward(0.001, focus)` clamps the distance to 22.
  - **`panByInput`:**
    - After `update` at distance 72, `panByInput(1, 0, 0.1)` moves the target 4.68 (±0.01) along the camera's forward heading.
    - At distance 36 it moves half as far.
    - At distance 8 (after `setMinDistance(8)`), it moves 0.8.
  - **Eased lift:**
    - Setup: `createFlatGrid(14)`, plus a wall that is solid for every x, for z ≥ 100 and y from 0 to 34. Call `zoom(-50)` (distance 22) and `orbit(0, -1000)` (minimum pitch). The raw camera height is about 19.9.
    - **Before the hill:** recenter (40, 16, 79), which puts the camera at z ≈ 96, not yet over the wall. After 10 updates of 0.016, `cam.position.y > 21`, so the lift has started before the hill.
    - **After the hill:** after 60 more updates, recenter (40, 16, 60).
      - One update later, `cam.position.y` is still more than 10 above the raw height.
      - After 2 s, it is within 0.5 of the raw height.
    - **Never inside terrain:** at every frame, `grid.isSolid(cam.position)` is false.
  - **Existing tests:**
    - `'lifts Tabletop camera clear of solid voxel hills'` still passes unchanged.
    - In the test at about :270, drop the `adjustTargetY` calls and their y-clamp assertions. Its expected centres become (106, 14, 91) and (192, 14, 0).
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/render/hybrid-camera.test.ts`. They should FAIL.
- [ ] **Step 3: Implement.**
  - **Eased lift:**
    - Add a private `orbitLift`, set to zero by `resetOrbit`.
    - The soft target is the highest `getSurfaceY + 2.6`, sampled at offsets {−6, 0, 6}² around the camera's XZ.
    - `orbitLift` eases toward `max(0, soft − rawY)` at 12/s going up and 4/s going down.
    - Today's narrow ±0.55 check still runs afterwards, unchanged.
  - **Editor wheel in main.ts:** `zoomToward(Math.exp(clamp(rawDelta * zoomScale, -16, 16) * 0.02), raycastEditorCursor(e.clientX, e.clientY)?.point ?? null)`.
  - **Leftovers:** grep for any remaining `adjustTargetY` callers.
- [ ] **Step 4: Run the tests.** Run the file, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(editor): orbit pivots on the ground, zooms to the cursor, pans by distance, eases over hills`.

### Task 6: Fly starts near the ground, says when out of reach, keeps brush size; returning from a play-test restores the camera

**Files:**
- Modify: `src/render/HybridCamera.ts`:
  - `setEditorFlyMode(enabled, grid?)` (about :161) with the near-ground start;
  - add `OrbitView`, `getOrbitView` and `setOrbitView`.
- Modify: `src/ui/EditorOverlay.ts`: add `.editor-reach-hint` in `buildCreativeHud` (about :814), and an `outOfReach` parameter to `sync`.
- Modify: `src/main.ts`:
  - **Radius swap:** delete `orbitRadius` and `creativeRadius` (about :294–295) and every use of them:
    - about :571–577;
    - about :1708–1709;
    - about :2436–2440;
    - about :3212–3228;
    - about :2564, where import now keeps the previous session's radius.
  - **Fly mode calls:** `setEditorCreativeMode` and `recenterEditorCamera` pass `editorSession.grid` when enabling fly. Other calls drop the camera argument.
  - **Out-of-reach:** compute it in the fly frame branch (about :3912).
  - **Play-test view:** `editorReturnView` is set in `onPlayMap` (about :2581) and read in `enterEditorMode` (about :1720–1728).
- Modify: `src/style.css`: position `.editor-reach-hint` under the crosshair, reusing `hud-outline`.
- Test: `tests/render/hybrid-camera.test.ts` and `tests/ui/editor-overlay.test.ts`.

**Interfaces:**
- Consumes `getTarget` and `editorHomeTarget` from Task 5.
- Produces:
  - `setEditorFlyMode(enabled: boolean, grid?: VoxelGrid): void`.
    - Enabling sets `flyPos = target + (sin yaw·12, 6, cos yaw·12)`.
    - When a grid is given, y is raised to at least `grid.getSurfaceY(x, z) + 4`.
    - It also sets `flyYaw = yaw + π` and `flyPitch = −atan2(6, 12)`.
    - Disabling works as today.
  - `export interface OrbitView { target: Vec3; yaw: number; pitch: number; distance: number }`.
  - `getOrbitView(): OrbitView`.
  - `setOrbitView(view: OrbitView): void`. It clamps the target and distance the way `recenter` and `setBoardSize` do, and zeroes `orbitLift`.
  - `EditorOverlay.sync(session, xray, cursorPos, creativeFly = false, pointerLocked = false, fastFly = false, outOfReach = false)`.

- [ ] **Step 1: Write the failing tests.**
  - **Fly start:**
    - Setup: `createFlatGrid(14)`, `recenter({64, 15, 64})`, `update`, then `setEditorFlyMode(true, grid)`.
    - `getEditorFlyPosition()` has y in [18, 23], and its horizontal distance from (64, 64) is between 11 and 13.
    - After `update`:
      - the camera looks down (`lookDir.y < 0`);
      - it looks toward the pivot (the horizontal dot product is positive);
      - its FOV is 68.
    - With a column solid up to y 40 at the start cell (71, 73), y ≥ 44.
  - **Existing fly test (about :297):**
    - Replace its "starts at the current camera position" assertion with `getEditorFlyPosition().y ≈ 22`. That test's grid is empty.
    - Drop the camera argument from its `setEditorFlyMode` calls.
  - **Orbit view round trip:**
    - `recenter(50, 15, 70)`, `orbit(100, 50)`, `zoom(-20)`, `update`. Record the camera position as A and take `v = getOrbitView()`.
    - Then `resetOrbit()`, `recenter(10, 15, 10)`, `setOrbitView(v)`, `update`. The camera position is within 1e-6 of A.
  - **Overlay:**
    - `sync(…, true, true, false, true)` shows `.editor-reach-hint` (`display` is `block`) with the text `Out of reach — fly closer`.
    - When `outOfReach` is false, or when the pointer isn't locked, its `display` is `none`.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/render/hybrid-camera.test.ts tests/ui/editor-overlay.test.ts`. They should FAIL.
- [ ] **Step 3: Implement.**
  - **Out-of-reach:** `outOfReach = pointerLocked && editorHoverHit === null && raycastEditorFromNdc(0, 0, EDITOR_RAY_MAX_DIST, false) !== null`.
  - **`editorReturnView: { session: EditorSession; view: OrbitView } | null`:**
    - **`onPlayMap`:** call `hybridCamera.setEditorFlyMode(false)` first, then capture the view.
    - **`enterEditorMode`:** after `ensureBoardSize` and `setMinDistance`:
      - if `editorReturnView` holds `activeEditor`, call `setOrbitView`;
      - otherwise, recenter to `editorHomeTarget()`;
      - either way, reset `editorReturnView` to null.
- [ ] **Step 4: Run the tests.** Run the files, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(editor): fly starts near the ground, shows out-of-reach, keeps brush size; play-test return restores the view`.

### Task 7: One key layout in both modes; a hint bar that lists every key

**Files:**
- Create: `src/ui/editorKeys.ts`.
- Modify: `src/ui/EditorOverlay.ts`:
  - the hint text, both initially and in `sync`, comes from `editorControlsHint`;
  - hotbar slots drop their digit key span and get the title `<Material> (Q / E)`;
  - the material label becomes `Material [Q / E]`.
- Modify: `src/main.ts`:
  - the editor keydown branch (about :3180–3313) dispatches on `editorKeyAction`;
  - the fly wheel branch (about :3143–3151) moves forward and back;
  - delete `EDITOR_TOOL_HOTKEYS` (about :90–98), which moves to the new module.
- Modify: `src/style.css`: `.editor-controls-hint` (about :2805) uses `white-space: normal; line-height: 1.25; max-height: 32px; text-align: right` in place of the ellipsis.
- Test: `tests/ui/editor-keys.test.ts` (new) and `tests/ui/editor-overlay.test.ts`.

**Interfaces:**
- Consumes `editorHomeTarget` (Task 5) and `setEditorCreativeMode` (Task 6).
- Produces:
  - `EDITOR_TOOL_KEYS: readonly EditorToolId[] = ['add','carve','tunnel','paint','raise','flatten','spawn']`.
  - `type EditorKeyAction = { kind: 'tool'; tool: EditorToolId } | { kind: 'material'; step: 1 | -1 } | { kind: 'radius'; step: 1 | -1 } | { kind: 'pick' } | { kind: 'xray' } | { kind: 'deletePin' } | { kind: 'home' } | { kind: 'toggleFly' } | { kind: 'fastFly' }`.
  - `editorKeyAction(code: string): EditorKeyAction | null`. It takes no mode argument; that is what makes it one layout.
  - `editorControlsHint(fly: boolean): string`, which returns exactly:
    - **Orbit:** `1–7 Tools · Q/E Material · [ ] Size · LMB Sculpt · RMB Orbit · MMB/Shift+Drag Pan · WASD Pan · Wheel Zoom · P Pick · X X-ray · Del Pin · H Home · V Fly · Ctrl+Z/Y Undo/Redo · Ctrl+S Save`
    - **Fly:** `1–7 Tools · Q/E Material · [ ] Size · WASD Fly · W×2 Sprint · Space/Shift Up/Down · F Fast · Wheel Forward/Back · LMB Break · RMB Place · MMB/P Pick · X X-ray · Del Pin · H Home · V Orbit · Esc Cursor · Ctrl+Z/Y Undo/Redo · Ctrl+S Save`

- [ ] **Step 1: Write the failing tests.**
  - **Tools:** `Digit1`…`Digit7` map to `{ kind: 'tool', tool: EDITOR_TOOL_KEYS[i] }`.
  - **Other keys:**
    - `KeyQ` → material −1; `KeyE` → material +1.
    - `BracketLeft` → radius −1; `BracketRight` → radius +1.
    - `KeyP` → pick; `KeyX` → xray.
    - `Delete` and `Backspace` → deletePin.
    - `KeyH` → home; `KeyV` → toggleFly; `KeyF` → fastFly.
  - **Unbound keys:** `Digit8`, `Digit0`, `KeyT`, `KeyW`, `Space` and `KeyZ` give null.
  - **Hint strings:** `editorControlsHint(false)` and `editorControlsHint(true)` equal the two strings above.
  - **Overlay:**
    - `sync(session, false, null, false)` sets the hint text to `editorControlsHint(false)`, and `sync(…, true)` sets it to `editorControlsHint(true)`.
    - No hotbar slot has a child with the class `editor-hotbar-key`.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/ui/editor-keys.test.ts tests/ui/editor-overlay.test.ts`. They should FAIL.
- [ ] **Step 3: Implement the main.ts dispatch.**
  - **Unchanged:**
    - the Ctrl/Meta branch;
    - `preventDefault` for Space, Backspace and Delete;
    - `heldKeys.add`;
    - the double-tap-W sprint in fly mode, which stays before the dispatch.
  - **Key repeat:** `radius` also acts on key repeat (clamped to 0–10). Every other action ignores `e.repeat`.
  - **What each action does:**
    - `tool`: call `commitActiveEditorStroke()`, then set the tool.
    - `material`: call `stepEditorMaterial(step)`, which is the cycling code from the old fly wheel.
    - `pick`: call `pickEditorBlockUnderCrosshair()`. It already handles both modes.
    - `xray` and `deletePin`: as today.
    - `home`: call `recenterEditorCamera(editorHomeTarget())`.
    - `toggleFly`: call `setEditorCreativeMode(!editorCreativeFly)`.
    - `fastFly`: toggle `editorFastFly`, only in fly mode.
  - **Fly wheel:** compute `rawDelta` first, then call `hybridCamera.moveEditorFly(-Math.sign(rawDelta), 0, 0, false, Math.min(0.1, Math.abs(rawDelta) * 0.001))`.
  - **Placement:** the dispatch stays below the `isEditableElementFocused` early return.
- [ ] **Step 4: Run the tests.** Run the files, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(editor): one key layout in orbit and fly; hint bar lists every key`.

### Task 8: Controller-run browser check

The controller runs this itself; it is not dispatched.

- [ ] **Build and start.**
  1. Run `npm run typecheck && npm test && npm run build`. All should pass (AC #8).
  2. Start `PORT=8791 HOST=127.0.0.1 DATA_DIR=<scratch dir> node dist-server/index.js` in the background.
  3. Drive headless Chromium (Playwright, as in earlier checks) at `http://127.0.0.1:8791`.
  4. Record console errors throughout.
- [ ] **Generate → Roll → Undo.** Open the Level Editor from setup.
  1. Pick Atoll and press 🎲 Roll.
     - Expected: the toast reads `Rolled Atoll (Ctrl+Z to undo)`, and the Undo count goes up by one.
  2. Roll again.
     - Expected: the screenshot differs.
  3. Press Ctrl+Z.
     - Expected: the screenshot matches the first roll.
  4. Pick Large in the Generate section, then Roll.
  5. Press Ctrl+Z twice.
     - Expected: the Medium pill is active again and the screenshot shows the island from before the resize.
  6. Pick Surprise me and Roll.
     - Expected: the toast names one of the four shapes.
- [ ] **Edit and save.**
  1. Roll a Medium Atoll, add one stroke, name it `Rolled Atoll`, and press Save.
     - Expected: the toast reads `Saved!`.
     - Expected: `curl -s http://127.0.0.1:8791/api/library/maps` lists `Rolled Atoll`.
  2. Roll a Large island and save it as `Big Roll`.
     - Expected: it saves (size cap).
- [ ] **Pick it as a level.**
  1. Go ← Back to setup.
     - Expected: the custom map list shows `Rolled Atoll`.
  2. Select it and press Start.
     - Expected: the match runs on that island (screenshot).
  3. Open Multiplayer.
     - Expected: the lobby's map choices include `Rolled Atoll`.
- [ ] **Brush feel.** In the editor, choose Start Over → Flat Island and set radius 2. Keep the camera fixed, and read Y from `.editor-cursor-coords`.
  - **Add:** drag 200 px across the plateau, then hover 5 points along the path.
    - Expected: their Y values are within 1 of each other (no ramp).
  - **Carve:** at point P, read Y0. In one pass, scrub ±40 px six times, then read Y1.
    - Expected: 0 < Y0−Y1 ≤ 4.
    - Expected: a second pass gives Y2 < Y1.
  - **Raise:** hold at a fresh point for 1.0 s without moving.
    - Expected: Y rises by 6–12.
  - **Edge:** hover the map's outer ring with Carve.
    - Expected: the coordinates read `XYZ: —`, and the screenshot shows no brush cursor.
- [ ] **Camera feel.**
  - **Zoom toward the cursor:**
    1. Hover a terrain point near a screen corner and read its XYZ.
    2. Scroll in 3 notches.
    3. Expected: the XYZ at the same screen point is within 2 voxels of the first reading.
  - **Play-test return:**
    1. Orbit and zoom to a distinctive view, then read the XYZ at a fixed screen point.
    2. Press ▶ Play Map, then Esc → Edit Map → confirm.
    3. Expected: the same XYZ at that point (±1) and a matching screenshot.
- [ ] **Keys and hints.**
  1. Type `Q1F` into the map name.
     - Expected: the name contains `Q1F`, and the tool and material are unchanged.
  2. In orbit, press 3.
     - Expected: Tunnel is active.
  3. Press V to go to fly mode.
     - Expected: the radius readout is unchanged.
  4. Press 2.
     - Expected: Carve is active.
  5. Press E.
     - Expected: the next material is active.
  6. In both modes, check the hint bar.
     - Expected: its text equals `editorControlsHint(mode)`.
     - Expected: the hint element's `scrollHeight` is at most `clientHeight` + 1, so it isn't cut off.
  7. If headless pointer lock works, aim at terrain beyond reach.
     - Expected: `.editor-reach-hint` is visible.
     - If headless pointer lock does not work, record that instead.
- [ ] **Finish.**
  1. Press ← Back and choose Discard.
  2. Expected: no page errors across the run.
  3. Stop the check server by its id.
