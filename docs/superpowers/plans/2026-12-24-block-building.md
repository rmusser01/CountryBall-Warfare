# Map Maker Block Building Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the map maker build real structures: brush sizes counted in blocks, a Box tool for floors and walls, and building materials.

**Architecture:** All rules (sizes, the locked drag plane, the box) live in pure TS in `EditorSession`, so they are unit-tested; `src/main.ts` only forwards pointer rays to them. `session.radius` stays the stored value and Size is `radius * 2`, so existing sculpting code and tests keep working.

**Tech Stack:** TypeScript, three.js, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-block-building-design.md`

## Global Constraints

- `src/sim/` imports neither three.js nor the DOM.
- Size runs 1 to 20 blocks, default 6 (= `radius` 3). `[` and `]` step by 1 block (0.5 radius).
- Box height 1 to 40, default 5. Box hotkey **B**.
- New materials: brick, concrete, glass, wood; steel joins the palette. New ones behave like rock in a match: **no change** to `carveCrater` or `isScorchableMaterial`.
- Voxel material ids stay below 16 (undo packs them in 4 bits).
- Saved-map version becomes 2; version 1 still loads.
- The sphere brush stays the default and existing maps look the same.
- Worktree: `.worktrees/map-maker`, branch `feat/block-building`. Once, before testing: `ln -s ../../node_modules node_modules`. Never commit that link (`git add` named paths only); remove it at the end.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.

## Review Focus

1. Box drag where the pointer ray misses the box's level (camera near level, pointer on sky): keeps the last corner; no jump, no crash. (Task 4)
2. Box partly outside the map or above the ceiling: cut off, never wrapped. (Task 4)
3. Tool hotkey, undo or Fly toggle in the middle of a box drag: the box is cancelled and nothing is written. (Tasks 4, 5)
4. A box covering the whole map at full height: finishes, and one undo removes it. (Task 4, plus a Large map by hand in Task 6)
5. Even-sized cube clicked on a side face that points toward −x or −z: sits flush against the face, not buried. (Task 2)

---

### Task 1: Building materials and saved-map version 2

**Files:**
- Modify: `src/sim/game/Types.ts` (enum, `MAX_VOXEL_MATERIAL`), `src/render/VoxelMesher.ts` (`buildPalette` + 4 biome palettes), `src/render/EditorRenderer.ts` (`MATERIAL_CURSOR_COLORS`), `src/ui/EditorOverlay.ts` (`MATERIALS`, `SWATCH_COLORS_BY_BIOME`), `src/main.ts` (`EDITOR_MATERIALS`, `EDITOR_MATERIAL_NAMES`), `src/sim/editor/EditorSession.ts` (`pickMaterialAt`), `src/sim/editor/CustomMapFormat.ts`
- Test: `tests/sim/block-building.test.ts` (new), `tests/sim/custom-map-format.test.ts`

**Interfaces:**
- Produces: `VoxelMaterial.BRICK = 9`, `CONCRETE = 10`, `GLASS = 11`, `WOOD = 12`; `MAX_VOXEL_MATERIAL = VoxelMaterial.WOOD`; `CUSTOM_MAP_VERSION = 2`.

- [ ] **Step 1: Write the failing tests**
  - `block-building.test.ts`, "new materials survive save and load": set one voxel each of BRICK, CONCRETE, GLASS, WOOD, STEEL in a `starter: 'ocean'` small session, `serializeCustomMap`, `parseCustomMapJson`; each comes back at its cell; `version` is 2.
  - Same file, "a version 1 map still loads, version 3 is refused": rewrite `version` in the JSON to 1 → `ok`; to 3 → error `Unsupported map version: 3.`
  - Same file, "pick block takes every buildable material": `pickMaterialAt` returns BRICK, WOOD and STEEL, and `null` for bedrock.
  - Same file, "a blast treats brick like rock": `carveCrater` next to a brick wall leaves CHARRED on the rim and AIR inside.
- [ ] **Step 2: Run** `npx vitest run tests/sim/block-building.test.ts` — expected: FAIL (`BRICK` is undefined).
- [ ] **Step 3: Implement.** Colours, same in all biomes: brick `#b5543f`, concrete `#b9bcc0`, glass `#9fd0e8`, wood `#a9743f`; steel swatches copy the mesher's per-biome steel. Palette order everywhere: grass, dirt, rock, sand, snow, charred, brick, concrete, glass, wood, steel. `pickMaterialAt` accepts anything but AIR and BEDROCK. `parseCustomMapJson` accepts versions 1 and 2 and returns 2.
- [ ] **Step 4: Run** `npx vitest run tests/sim tests/ui/editor-overlay.test.ts && npm run typecheck` — expected: PASS (update any test that asserts version 1 or six swatches).
- [ ] **Step 5: Commit** `feat(editor): brick, concrete, glass, wood and steel to build with`

### Task 2: Brush sizes counted in blocks

**Files:**
- Modify: `src/sim/editor/EditorSession.ts` (`singleBlock`, `brushCenter`, `applyDab`), `src/ui/EditorOverlay.ts` (slider and readouts), `src/main.ts` (`onRadiusChange`, the `radius` key action, every `radius <= 0` check, `updateBrushCursor` radius)
- Test: `tests/sim/block-building.test.ts`, `tests/ui/editor-overlay.test.ts`

**Interfaces:**
- Produces: `get singleBlock(): boolean` (`radius <= 0.5`). `brushCenter(point, normal): Vec3` with these rules, in order:
  1. single block, Add or Carve → `point` unchanged (the single-voxel path wants the surface point);
  2. single block Paint, or cube shape with Add/Carve/Paint → centre of a grid-aligned cube of `N = round(radius * 2)` blocks. Anchor block = `floor(point + 0.5·normal)` for Add, `floor(point − 0.5·normal)` otherwise. On the normal's axis the cube runs N cells from the anchor along `+normal` (Add) or `−normal`; on the other two axes it starts at `anchor − floor((N−1)/2)`. Centre = min cell + N/2;
  3. otherwise as today.

- [ ] **Step 1: Write the failing tests** (ocean starter, sand top face at y = 2)
  - "cube Add of size N places exactly N×N×N flush on the floor", for N = 1, 2, 3, 6: `applyDab(brushCenter(hit, up), up, down, true)` adds `N**3` brick, lowest y = 2, highest y = N + 1.
  - "cube Add on a −x face sits flush against it": hit on the −x face of a placed block; all new cells have x below that face and the highest is adjacent to it (N = 4).
  - "cube Carve goes straight in": solid region, N = 3 from the top face removes exactly 27 including the top layer.
  - "Paint at size 1 changes exactly one block", for `sphere` and `cube`.
  - Overlay: after `sync` with `radius = 3` the slider is `min 1`, `max 20`, `value '6'`, readout `6 blocks`; with `radius = 0.5` readout `1 block`; moving the slider to 8 calls `onRadiusChange(4)`.
- [ ] **Step 2: Run** `npx vitest run tests/sim/block-building.test.ts tests/ui/editor-overlay.test.ts` — expected: FAIL (cube counts too high; slider max 10).
- [ ] **Step 3: Implement.** Label `Size [ / ]`; aria-label `Brush Size`; the hotbar tag uses the size too. In `applyDab`, Add/Carve/Paint pass `max(0.5, radius)` to the brush; tunnel, raise, flatten keep `max(1, radius)`. Main clamps radius to `[0.5, 10]` in steps of 0.5.
- [ ] **Step 4: Run** `npx vitest run tests/sim tests/ui && npm run typecheck` — expected: PASS (update tests that expect the `3v` readout).
- [ ] **Step 5: Commit** `feat(editor): brush sizes counted in blocks`

### Task 3: Cube drags stay on the first plane

**Files:**
- Modify: `src/sim/editor/EditorSession.ts`, `src/main.ts` (`raycastEditorFromNdc`, pointerdown)
- Test: `tests/sim/block-building.test.ts`

**Interfaces:**
- Produces:
  - `lockStrokePlane(hit: { point: Vec3; normal: Vec3 }): void` — call after `beginStroke`; does nothing unless shape is cube and tool is Add or Carve.
  - `get strokePlaneLocked(): boolean`
  - `strokePlaneHit(origin: Vec3, dir: Vec3): { point: Vec3; normal: Vec3; voxel: Vec3 } | null` — ray against the axis plane of the first hit; `voxel = floor(point − 0.5·normal)`; `null` when parallel or behind the origin. `commitStroke` clears the lock.

- [ ] **Step 1: Write the failing tests**
  - "a locked plane returns hits on the first click's plane": lock a top face at y = 2; a ray straight down from (70.5, 30, 70.5) gives point y 2 and voxel y 1; a level ray and a ray pointing up give `null`; after `commitStroke`, `strokePlaneLocked` is false.
  - "a cube drag lays one flat layer": size 2, two dabs, the second aimed through the cube just placed; every brick is at y 2 or 3.
  - "sphere does not lock".
- [ ] **Step 2: Run** `npx vitest run tests/sim/block-building.test.ts` — expected: FAIL (`lockStrokePlane` is not a function).
- [ ] **Step 3: Implement.** In main, when `strokePlaneLocked`, `raycastEditorFromNdc` returns `strokePlaneHit` (through `editableOrNull`) and never falls back to the surface.
- [ ] **Step 4: Run** `npx vitest run tests/sim && npm run typecheck` — expected: PASS.
- [ ] **Step 5: Commit** `feat(editor): cube drags stay on the first plane`

### Task 4: The box, in the session

**Files:**
- Modify: `src/sim/editor/VoxelBrush.ts` (`EditorToolId` gains `'box'`; exclude it from `BrushDabParams.tool`), `src/sim/editor/EditorSession.ts`
- Test: `tests/sim/block-building.test.ts`

**Interfaces:**
- Produces:
  - `export interface BoxRange { min: Vec3; max: Vec3 }` (integer cells, inclusive)
  - `boxHeight = 5; boxHollow = false;`
  - `startBox(hit: { point: Vec3; normal: Vec3 }): void` — first corner = `floor(point + 0.5·normal)`.
  - `dragBox(origin: Vec3, dir: Vec3): void` — second corner from the ray on the horizontal plane `y = first.y`; keeps the last corner when the ray misses.
  - `get boxDragging(): boolean`
  - `get boxPreview(): BoxRange | null` — the cells that would be filled, cut to the editable area.
  - `finishBox(): number` — fills, returns cells changed, one undo step.
  - `cancelBox(): void`; `setTool` calls it.

- [ ] **Step 1: Write the failing tests** (drive with `startBox` on the sand floor and `dragBox` with a ray straight down)
  - "solid box": 4 × 3, height 5 → 60 cells, same count dragged in either direction; `boxPreview` has those bounds.
  - "hollow box is four walls": 5 × 5, height 3 → 48 cells; the inside stays air; a 2 × 6 hollow box is fully filled.
  - "a box past the edge is cut off": corners beyond x = 0 and the ceiling fill only editable cells (`x ≥ 1`, `y ≤ sizeY − 3`), with no wall added at the cut side.
  - "replaces blocks but not bedrock, and uses the chosen material only": over sand with grass selected, cells are GRASS (no dirt); y = 0 is still bedrock.
  - "one undo removes the whole box", including a box over the whole map at height 40.
  - "a level ray keeps the last corner".
  - "switching tool or cancel drops the box": then `finishBox()` returns 0 and the grid is unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/sim/block-building.test.ts` — expected: FAIL (`startBox` is not a function).
- [ ] **Step 3: Implement.** `applyDab` returns 0 for `'box'`. `finishBox` writes through the stroke deltas (`beginStroke` … `commitStroke`) and clears the cached Fort validation. Hollow walls are decided from the uncut corners.
- [ ] **Step 4: Run** `npx vitest run tests/sim && npm run typecheck` — expected: PASS.
- [ ] **Step 5: Commit** `feat(editor): fill floors and walls as a box`

### Task 5: The Box tool on screen

**Files:**
- Modify: `src/ui/editorKeys.ts`, `src/ui/EditorOverlay.ts`, `src/render/EditorRenderer.ts`, `src/main.ts`, `src/style.css` (only if the rail or Fly hotbar overflows)
- Test: `tests/ui/editor-overlay.test.ts`, `tests/render/editor-renderer.test.ts`

**Interfaces:**
- Consumes: Task 4's methods.
- Produces: overlay callbacks `onBoxHeightChange(height: number)`, `onBoxHollowChange(hollow: boolean)`; `EditorRenderer.updateBoxPreview(range: BoxRange | null): void`.

- [ ] **Step 1: Write the failing tests**
  - `editorKeyAction('KeyB')` is `{ kind: 'tool', tool: 'box' }`; the controls hints mention `B Box`.
  - Overlay: a `Box` tool button exists; with tool `box`, the Height slider (1–40, `boxHeight`) and Hollow button show and Shape and Size are hidden; with `add`, the reverse. Each control calls its callback.
  - Renderer: `updateBoxPreview({ min: {x:2,y:3,z:4}, max: {x:5,y:3,z:6} })` shows a box scaled 4 × 1 × 3 centred at (4, 3.5, 5.5); `null` hides it; `dispose` frees it.
- [ ] **Step 2: Run** `npx vitest run tests/ui/editor-overlay.test.ts tests/render/editor-renderer.test.ts` — expected: FAIL.
- [ ] **Step 3: Implement.** In main:
  - `box` uses the sea-level fallback like `add`; left press calls `startBox`, pointermove calls `dragBox`, left release calls `finishBox` **before** `commitActiveEditorStroke` and syncs the mesher.
  - `commitActiveEditorStroke` and `Escape` call `cancelBox`. Right button during a drag arrives as a `pointermove` with `e.buttons & 2`, not a new `pointerdown`: cancel there.
  - Picking Box in Fly view returns to orbit, and entering Fly with Box selected switches to Add (the same places as the Fort tools).
  - Each frame: preview the dragged box, or the single first-corner cell on hover; hide the brush cursors; show `W × H × D` in the existing hover hint while dragging.
- [ ] **Step 4: Run** `npx vitest run tests/ui tests/render && npm run typecheck` — expected: PASS.
- [ ] **Step 5: Commit** `feat(editor): Box tool`

### Task 6: Check the whole thing

- [ ] **Step 1: Run** `npm run build` then `npm test` — expected: both pass.
- [ ] **Step 2: In the browser** (`npx vite --port 5179` from the worktree): build a tower and a house with the Box tool; cut a door and windows at size 1; drag a cube floor; cancel a box with Esc and with right-click; press a tool hotkey mid-drag; fill a big box on a Large map and undo it; check the Fly hotbar fits 11 materials; playtest the map and blow up a brick wall.
- [ ] **Step 3:** Fix what that turns up (failing test first), then report and ask before pushing or opening a PR.
