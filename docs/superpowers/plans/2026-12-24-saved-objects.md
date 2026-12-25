# Saved Objects and Map Mirror Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Level Editor, save anything built as a named object and stamp turned or flipped copies of it, and copy one half of a map onto the other with one button.

**Architecture:** Pure logic in `src/sim/editor/` (`EditorObject.ts`, `MapMirror.ts`), thin state and undo wrappers on `EditorSession`, a `localStorage` list in `src/storage/ObjectLibrary.ts`. Capture reuses the Box tool's drag; the placement preview reuses `VoxelMesher`; the mirror is one `history.pushSnapshot`.

**Tech Stack:** TypeScript, three.js, Vite, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-24-saved-objects-design.md`

## Global Constraints

- `src/sim/` imports neither three.js nor the DOM.
- Objects: at most 64 × 64 blocks across and 200 KB once encoded. Blocks only: no spawn pins or fort markers.
- A stamp never digs (empty object cells leave the map alone), never replaces bedrock, places blocks exactly as saved (no auto-grass), is cut at the editable area, and is one undo step.
- A mirror checks everything before changing anything; on refusal the map is untouched. One undo restores it.
- No change to the map format or to matches.

## Review Focus

- Browser storage holds an entry this version cannot read (corrupt, or a newer `v`): the other objects still list, and saving does not erase it.
- A stamp partly off the map, at the ceiling, or on open water: clipped, no error.
- Undo, redo or a tool switch while a capture drag or a mirror pick is active: nothing is captured or mirrored.
- Mirroring a map with no markers, and mirroring twice on the same side: works, second time changes no blocks.
- Typing an object's name must not fire editor hotkeys (`isEditableElementFocused` in `main.ts` already guards this; check it in the browser).

---

### Task 1: The object format

**Files:**
- Create: `src/sim/editor/EditorObject.ts`
- Test: `tests/sim/editor-object.test.ts`

**Interfaces:**
- Consumes: `VoxelGrid`; `BoxRange` (type-only import from `EditorSession`); `encodeVoxelsRle`, `decodeVoxelsRle`, `encodeBase64`, `decodeBase64` from `CustomMapFormat`.
- Produces:
```ts
export const MAX_OBJECT_SPAN = 64;
export const MAX_OBJECT_BYTES = 200 * 1024;
/** voxels index: (y * d + z) * w + x; VoxelMaterial.AIR = empty */
export interface ObjectShape { w: number; h: number; d: number; voxels: Uint8Array }
export interface EditorObject extends ObjectShape { id: string; name: string }
export function captureObject(grid: VoxelGrid, range: BoxRange): { ok: true; shape: ObjectShape } | { ok: false; error: string };
export function turnObject<T extends ObjectShape>(o: T): T;   // quarter turn: w'=d, d'=w, (x,z) -> (d-1-z, x)
export function flipObject<T extends ObjectShape>(o: T): T;   // x -> w-1-x
export function serializeObject(o: EditorObject): { v: 1; id: string; name: string; w: number; h: number; d: number; rle: string };
export function parseObject(data: unknown): EditorObject | null;
```

`captureObject` reads `range`'s x/z rectangle from `range.min.y` up to `sizeY - 3` (`range.max.y` is ignored), skips bedrock, and **trims to the bounds of the solid cells** so the object is centred and sits on the ground when stamped.

- [ ] **Step 1: Write the failing tests**
  - `captures the solid cells from the drag level up, trimmed`: on a Blank Ocean session set BRICK at (20,2,20), (21,5,22); capture rect x 10..30, z 10..30, min.y 2 → `w=2, h=4, d=3`, two solid cells at (0,0,0) and (1,3,2). The sand at y=1 is not included.
  - `refuses an empty rectangle`: error `'Nothing solid in that rectangle.'`.
  - `refuses more than 64 blocks across`: two blocks 65 apart → `'Objects can be at most 64 × 64 blocks.'`; 64 apart (span 64) succeeds.
  - `refuses over 200 KB`: a 64×64×60 rect filled with a material chosen per cell by a fixed pseudo-random formula → `'That object is too detailed to save (over 200 KB).'`.
  - `four turns and two flips give back the original`, and `a turn maps (x,z) to (d-1-z,x)` on an L shape.
  - `survives serialize and parse`; `parseObject` returns `null` for `v: 2`, for a wrong-length `rle`, for `w: 65`, and for `'x'`.
- [ ] **Step 2:** Run `npx vitest run tests/sim/editor-object.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement. The size check is `JSON.stringify(serializeObject({ ...shape, id: '', name: '' })).length > MAX_OBJECT_BYTES`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(editor): saved-object format, capture, turn and flip`.

### Task 2: Capture and stamp in the editor session

**Files:**
- Modify: `src/sim/editor/EditorSession.ts` (beside the box tool), `src/sim/editor/VoxelBrush.ts` (`EditorToolId` gains `'objects'`; a dab with it changes nothing)
- Test: `tests/sim/editor-objects-session.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces on `EditorSession`:
```ts
get capturingObject(): boolean;
startObjectCapture(): void;                 // arms the drag; drops stampShape
cancelCapture(): void;                      // disarms and drops the drag
finishCapture(): ReturnType<typeof captureObject> | null;  // null when nothing was dragged; disarms otherwise
stampShape: EditorObject | null;            // the picked object, as currently turned/flipped
turnStamp(): void;  flipStamp(): void;      // no-op without a shape
stampOrigin(hit: { point: Vec3; normal: Vec3 }): Vec3;     // empty cell beside the face, minus floor(w/2) in x and floor(d/2) in z
stampObject(hit: { point: Vec3; normal: Vec3 }): number;   // cells changed; 0 without a shape
```

While capturing: `startBox` uses a zero face normal (the drag may cover what it starts beside); `boxPreview.max.y` is the highest solid cell in the rectangle (at least `a.y`; stays `a.y` when a side exceeds 64); `finishBox` returns 0 and fills nothing. `setTool` cancels capture. `cancelBox` (undo/redo) drops the drag only.

`stampObject` follows `finishBox`: `commitStroke`, `beginStroke`, write and `recordStrokeDelta`, null `cachedFortValidation`, `commitStroke`.

- [ ] **Step 1: Write the failing tests** (ground hit: `{ point: {x:20.5,y:2,z:20.5}, normal: {x:0,y:1,z:0} }`)
  - `a capture drag returns the shape and fills nothing`: build a 3×4×3 hollow hut, `startObjectCapture`, `startBox`/`dragBox` around it, check `boxPreview.max.y` is the roof, `finishBox()` is 0, `finishCapture()` gives the hut; grid unchanged; `capturingObject` false after.
  - `a drag started on the building's side face still covers the building`.
  - `stamp centres on the pointed block and sits on it`: 3×2×3 shape at the ground hit occupies x 19..21, y 2..3, z 19..21.
  - `empty cells never dig` (pre-placed rock inside the hut's hollow stays); `bedrock is never replaced`; `one undo removes a whole stamp, redo restores it`.
  - `a stamp at the map corner or under the ceiling is cut, not wrapped`: changed count equals the cells inside the editable area; border columns stay as they were.
  - `tool switch or undo mid-capture captures nothing`: `finishCapture()` is `null`.
  - `applyDab with the objects tool changes nothing`.
- [ ] **Step 2:** Run `npx vitest run tests/sim/editor-objects-session.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it, then `npx vitest run tests/sim`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(editor): capture and stamp objects`.

### Task 3: Keeping objects in the browser

**Files:**
- Create: `src/storage/ObjectLibrary.ts`
- Test: `tests/storage/object-library.test.ts`

**Interfaces:**
- Consumes: Task 1; `StorageLike`, `resolveDefaultStorage` from `CustomMapStore`.
- Produces:
```ts
export class ObjectLibrary {
  constructor(storage: StorageLike | null = resolveDefaultStorage());
  list(): EditorObject[];                       // oldest first; unreadable entries skipped
  add(shape: ObjectShape): { ok: true; object: EditorObject } | { ok: false; error: string };
  rename(id: string, name: string): { ok: true } | { ok: false; error: string };  // trimmed, max 40; blank keeps the old name
  remove(id: string): { ok: true } | { ok: false; error: string };
}
```
One key, `cbw:editor-objects:v1`, holding the array of serialized objects. Writes edit the **raw** array, so entries this version cannot parse are carried through. New names are `Object N` with the lowest unused N.

- [ ] **Step 1: Write the failing tests** with a `Map`-backed `StorageLike`: add/list/rename/remove round trip across two `ObjectLibrary` instances; names `Object 1`, `Object 2`, and `Object 1` again after removing it; `setItem` throwing gives `'Browser storage is full. The object was not saved.'` with the earlier list intact; an unreadable entry and non-JSON at the key do not throw, and the unreadable entry is still stored after an `add`; `null` storage lists nothing and refuses `add`.
- [ ] **Step 2:** Run `npx vitest run tests/storage/object-library.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit `feat(editor): keep saved objects in the browser`.

### Task 4: Mirroring the map

**Files:**
- Create: `src/sim/editor/MapMirror.ts`
- Modify: `src/sim/editor/EditorSession.ts`
- Test: `tests/sim/map-mirror.test.ts`

**Interfaces:**
- Consumes: `mirrorSlotAcrossX`, `swapMirroredTeamIndex`, `getFortMaxBridgeSpan`, `MAX_CUSTOM_FORT_SLOTS` (`FortSlotGraph`); `MAX_CUSTOM_SPAWNS`.
- Produces:
```ts
export type MirrorKeep = 'low' | 'high';   // which half of x is kept
export function mirrorVoxels(grid: VoxelGrid, keep: MirrorKeep): void;   // row by row on rawData, then markAllDirty
export function mirrorMarkers(args: {
  keep: MirrorKeep; sizeX: number; spawns: readonly CustomSpawnPin[]; fortSlots: readonly FortSlotDef[];
  nextSpawnId: () => string;
}): { ok: true; spawns: CustomSpawnPin[]; fortSlots: FortSlotDef[] } | { ok: false; reason: string };
// EditorSession
mirrorPicking: boolean;                    // setTool clears it
mirrorMap(keep: MirrorKeep): { ok: true } | { ok: false; reason: string };
```

Marker rules (`sizeX` is even; a marker is on the low half when `floor(x) < sizeX / 2`):
- **Shared:** a neutral pin with `|sizeX - 2x| < 2.5`, or a neutral non-Keep slot with `|2x - (sizeX - 1)| < 8`, is kept **whichever side it is on** and not copied (Fort "Mirror X" centres such a slot just right of the middle).
- **Copies:** pins go to `sizeX - x`, slots through `mirrorSlotAcrossX`; teams swap 1↔2, 3↔4. Keep ids are `t{team}_keep`; other slot ids are new and unused.
- **Refusals**, in this order, comparing copies with kept and shared markers only: two Keeps for a team → `'Copying that half would give a team two Keeps.'`; a copy too close (pins: 3D distance < 2.5; slots: Chebyshev < 11 if either is a Keep, else < 8) → `'A marker is too close to the middle to copy.'`; `'Mirroring would pass the limit of 20 spawn pins.'`; `'Mirroring would pass the limit of 36 Fort slots.'`
- **Bridges:** links between surviving (kept or shared) slots stay and are copied. A link with one surviving end `k` is re-pointed to a slot `c` (copy or shared) within 2.5 of the removed end, if `c ≠ k` and the span is within `getFortMaxBridgeSpan`; its mirror image is linked too. Otherwise it is dropped. A link is stored on whichever end is not a Keep and has no outgoing link; if neither can hold it, it is dropped.

`mirrorMap`: `commitStroke`, `cancelBox`, `mirrorMarkers` first (return on refusal), then snapshot, `mirrorVoxels`, assign markers, sync fort slots, `pushSnapshot`, `dirty = true`, `mirrorPicking = false`.

- [ ] **Step 1: Write the failing tests**
  - `the kept half is copied mirrored, both ways`: brick at (10,5,20) appears at (117,5,20) for `'low'`; a block only on the high half is gone; `'high'` is the reverse. Whole-grid comparisons use `Buffer.compare`.
  - `mirroring twice changes no more blocks`; `a map without markers mirrors`.
  - `pins and Keeps swap teams`; `markers on the replaced half are removed`; `a shared neutral slot on either side survives once`.
  - One test per refusal string, each asserting the grid and markers are unchanged and `history.canUndo` is unchanged.
  - Bridges: internal link copied; crossing link re-pointed to the copy (and its mirror image exists); crossing link with no copy at the far end dropped; a link whose only holder is a Keep is dropped.
  - `one undo restores blocks, pins and slots`; `a tool switch clears mirrorPicking`.
  - `a Large map mirrors in under 2 seconds`.
- [ ] **Step 2:** Run `npx vitest run tests/sim/map-mirror.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it, then `npx vitest run tests/sim`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(editor): mirror one half of a map onto the other`.

### Task 5: Panel, button and keys

**Files:**
- Modify: `src/ui/EditorOverlay.ts`, `src/ui/editorKeys.ts`, `src/style.css`
- Test: `tests/ui/editor-overlay.test.ts`, `tests/ui/editor-keys.test.ts`

**Interfaces:**
- Consumes: `session.tool`, `capturingObject`, `stampShape?.id`, `mirrorPicking`.
- Produces: callbacks `onNewObject()`, `onPickObject(id)`, `onRenameObject(id, name)`, `onDeleteObject(id)`, `onTurnObject()`, `onFlipObject()`, `onMirrorMap()`; `EditorOverlay.setObjects(list: readonly EditorObject[])`; key actions `{ kind: 'turnObject' }` (KeyR), `{ kind: 'flipObject' }` (KeyT), KeyO → tool `'objects'`.

Rail: tool button `O · Objects · 'Save and stamp your own objects (Hotkey O)'`; with it selected, a group (in place of Shape/Size/Material) holds **New object** (pressed while capturing), the list (name input, **Use**, **Delete** → **Sure?** → removes), **Turn [R]** and **Flip [T]**. Empty list reads `No objects yet. Press New object, then drag around something you built.` Map Settings gets a **Mirror map** button, pressed while picking. `setObjects` rebuilds the list only when called, never in `sync`, so typing a name is not interrupted.

- [ ] **Step 1: Write the failing tests:** the three key mappings; the group shows only for `'objects'`; each button calls its callback with the right id; Delete needs the second click; `sync` does not replace the name inputs.
- [ ] **Step 2:** Run `npx vitest run tests/ui`. Expected: FAIL.
- [ ] **Step 3:** Implement; add `O Objects` to the orbit hints.
- [ ] **Step 4:** Run `npx vitest run tests/ui`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(editor): Objects panel and Mirror map button`.

### Task 6: Pointer wiring and previews

**Files:**
- Modify: `src/main.ts`, `src/render/EditorRenderer.ts`
- Test: `tests/render/editor-renderer.test.ts`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces on `EditorRenderer`: `updateObjectPreview(shape: ObjectShape | null, origin: Vec3 | null, biome: BiomeId): void` (re-meshes only when `shape` is a different object; see-through material) and `updateMirrorGuide(guide: { sizeX: number; sizeZ: number; y: number; replace: MirrorKeep | null } | null): void` (middle line plus the tinted half to be replaced).

`main.ts`:
- Camera drags stay as they are (right-drag orbits, Shift/middle-drag pans); a plain left drag never stamps.
- `needsOrbitView` includes `'objects'`; the objects tool also reads the sea-level plane; no brush cursor or box hover for it.
- Left press: capturing → `startBox`; otherwise nothing sculpts (like the Fort tools). Release: `finishCapture` → `library.add` → `setObjects`, pick the new one, toast on error. A short left click with a `stampShape` → `stampObject`, sync dirty chunks, `saveEditorDraft`.
- Mirror picking takes the pointer before any tool: hover tints the half opposite the pointer; short left click → `mirrorMap(pointedHalf)`, toast on refusal, else sync chunks and save the draft. Short right click, `Esc`, or the button cancels; drags still orbit and pan.
- `Esc` / right-press cancels a capture. Entering Fly clears `mirrorPicking`.
- `onPickObject` selects the objects tool and sets `stampShape`; deleting the picked object clears it.

- [ ] **Step 1: Write the failing renderer tests:** preview hidden for `null`; positioned at the origin; same shape object does not re-mesh; a different one does; the mirror guide tints the low or high side; `dispose` releases both.
- [ ] **Step 2:** Run `npx vitest run tests/render/editor-renderer.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement renderer and wiring.
- [ ] **Step 4:** Run `npm run build` and `npm test`. Expected: both exit 0.
- [ ] **Step 5:** Commit `feat(editor): stamp objects and mirror the map by pointer`.
- [ ] **Step 6: Check in the browser** (dev server, editor, Blank Ocean): save a hut with the Box tool's walls; stamp three, one turned, one flipped; undo one; reload the page and the object is still listed; rename it (no hotkeys fire); delete needs two clicks; new object with `Esc` saves nothing; mirror a half-built island each way and undo; playtest the mirrored map. Fix what fails, with a failing test first where the logic is testable.
