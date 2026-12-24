# Map Maker Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix four things that get in the way in the level editor: the close-up opening view, fussy spawn pins, hard-to-see pins, and gaps in brush drags.

**Architecture:** Each fix sits where the behaviour already lives (`HybridCamera`, `EditorSession`, `EditorRenderer`/`EditorOverlay`) plus one small pure helper for drag samples. `src/main.ts` only gets wiring.

**Tech Stack:** TypeScript, three.js, Vite, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-24-map-maker-fixes-design.md`

## Global Constraints

- Work in `.worktrees/map-maker` on `feat/map-maker-fixes`. For dependencies: `ln -s ../../node_modules node_modules`. Never commit that link: `git add` named paths only.
- `src/sim/` imports no `three` and no DOM.
- Fly mode, Forts tools, Raise and the saved map format do not change.
- Every commit ends with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.
- Do not push or open a PR without the owner's yes.

## Review Focus

- Zoomed-out whole-board view, then playtest and return: the view comes back at the same distance, not clamped closer. (Task 1)
- A narrow or portrait window: the whole board still fits. (Task 1)
- The same cliff face clicked twice: one pin, no stack. (Task 2)
- A side click with no dry spot anywhere above (open seabed): refused with a reason, no pin. (Task 2)
- A pointer that jumps across the screen in one event: bounded work, ends exactly at the pointer. (Task 4)

---

### Task 1: Whole-board view

**Files:**
- Modify: `src/render/HybridCamera.ts` (next to `recenter`), `src/main.ts` (`recenterEditorCamera`, editor entry near the `editorReturnView` check, `onApplyTemplate`, `onRoll`)
- Test: `tests/render/hybrid-camera.test.ts`

**Interfaces:**
- Produces: `HybridCamera.frameBoard(target: Vec3, aspect: number, fovDeg: number): void`. Sets the target (as `recenter` does) and the orbit distance at which all four board corners at `target.y` are within 0.8 of the half-width and 0.9 of the half-height. Keeps yaw and pitch. Raises `maxDistance` to that distance if needed (`setBoardSize` resets it).

- [ ] **Step 1: Write the failing test**

```ts
  it('frameBoard shows the whole board, keeps the angle, and survives a saved-view round trip', () => {
    const cam = new HybridCamera();
    const grid = new VoxelGrid(192, 72, 192);
    for (const aspect of [1.5, 0.7]) {
      const three = new THREE.PerspectiveCamera(44, aspect, 0.15, 3000);
      cam.setBoardSize(192, 72, 192);
      const before = cam.getOrbitView();
      cam.frameBoard({ x: 96, y: 14, z: 96 }, aspect, 44);
      cam.update(three, null, grid, 0.016);
      three.updateMatrixWorld();
      const fill = [[0, 0], [192, 0], [0, 192], [192, 192]].map(([x, z]) => {
        const p = new THREE.Vector3(x, 14, z).project(three);
        return Math.max(Math.abs(p.x) / 0.8, Math.abs(p.y) / 0.9);
      });
      expect(Math.max(...fill)).toBeLessThanOrEqual(1.01);
      expect(Math.max(...fill)).toBeGreaterThan(0.97); // not needlessly far
      const view = cam.getOrbitView();
      expect(view.yaw).toBe(before.yaw);
      expect(view.pitch).toBe(before.pitch);
      cam.setOrbitView(view);
      expect(cam.getOrbitView().distance).toBeCloseTo(view.distance, 5);
    }
  });
```

- [ ] **Step 2: Run it, expect failure**

Run: `npx vitest run tests/render/hybrid-camera.test.ts -t frameBoard`
Expected: FAIL, `frameBoard is not a function`.

- [ ] **Step 3: Implement `frameBoard`**

With `e` the unit vector from target to eye (same yaw/pitch formula `update` uses), `f = -e`, `r = normalize(f × up)`, `u = r × f`, and `q = corner - target`, the distance is the maximum over corners of `max(|q·r| / (tanH * 0.8), |q·u| / (tanV * 0.9)) - q·f`, where `tanV = tan(fovDeg/2)` and `tanH = tanV * aspect`.

- [ ] **Step 4: Run it, expect PASS.**

- [ ] **Step 5: Wire it in `src/main.ts`**

- `recenterEditorCamera`: the orbit (not fly) branch calls `frameBoard(center, diorama.camera.aspect, diorama.camera.fov)`.
- Editor entry: always call `recenterEditorCamera(editorHomeTarget())`, then `setOrbitView(editorReturnView.view)` if it belongs to this session. This order raises the limit before the saved view is applied.
- `onRoll` and `onApplyTemplate`: call `recenterEditorCamera(editorHomeTarget())` when not in fly mode.
- `loadFortTemplate`, import, size change and H already go through `recenterEditorCamera`.

- [ ] **Step 6: `npm run typecheck`, then commit** `feat(editor): open and home on the whole map`

---

### Task 2: Pins snap up from a side click

**Files:**
- Modify: `src/sim/editor/EditorSession.ts` (`placeOrToggleSpawn`)
- Test: `tests/sim/voxel-editor.test.ts`

**Interfaces:**
- `placeOrToggleSpawn(hitPoint: Vec3, hitNormal: Vec3): SpawnToggleResult` keeps its signature.
- When `|hitNormal.y| <= 0.5`, the clicked voxel is `floor(hitPoint - hitNormal * 0.5)`. If it is solid, the pin goes at the lowest `y` above it in that column for which `validateSpawnPin` returns `'valid'`. If none, reject with `'No room for a spawn pin above that block.'`. If the voxel is not solid, or `hitNormal.y < -0.5`, reject with the existing top-surface message. Toggle-off, spacing and cap checks stay as they are.

- [ ] **Step 1: Write the failing tests**

```ts
  it('a side-face click puts the pin on the first valid spot above that column, once', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = s.grid.getSurfaceY(64, 64);
    const side = { x: 65, y: topY - 2.5, z: 64.5 };
    const res = s.placeOrToggleSpawn(side, { x: 1, y: 0, z: 0 });
    expect(res.action).toBe('placed');
    expect(res.pin).toMatchObject({ x: 64.5, y: topY + 1, z: 64.5 });
    expect(s.placeOrToggleSpawn(side, { x: 1, y: 0, z: 0 }).action).toBe('rejected');
    expect(s.spawns).toHaveLength(1);
  });

  it('a side click with no dry spot above, or a ceiling click, places nothing', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = s.grid.getSurfaceY(64, 64);
    expect(s.placeOrToggleSpawn({ x: 64.5, y: topY - 2, z: 64.5 }, { x: 0, y: -1, z: 0 }).action).toBe('rejected');
    s.applyBlankOceanTemplate();
    const res = s.placeOrToggleSpawn({ x: 65, y: 0.5, z: 64.5 }, { x: 1, y: 0, z: 0 });
    expect(res).toMatchObject({ action: 'rejected', reason: 'No room for a spawn pin above that block.' });
    expect(s.spawns).toHaveLength(0);
  });
```

- [ ] **Step 2: Run `npx vitest run tests/sim/voxel-editor.test.ts`.** Expect the two new tests to FAIL.
- [ ] **Step 3: Implement** as specified above. The existing "Side face rejected" assertion still holds, because its clicked voxel is air.
- [ ] **Step 4: Run the file again, expect all PASS.**
- [ ] **Step 5: Commit** `feat(editor): spawn pins snap up from a side click`

---

### Task 3: Pins you can find

**Files:**
- Modify: `src/render/EditorRenderer.ts` (`syncSpawnPins`), `src/main.ts` (both `syncSpawnPins` calls), `src/ui/EditorOverlay.ts` (move the `editor-spawn-section` build into the Spawn Team group in the left rail), `src/style.css` (only if the rail overflows)
- Test: `tests/render/editor-renderer.test.ts`, `tests/ui/editor-overlay.test.ts`

**Interfaces:**
- Produces: `syncSpawnPins(spawns, validate, hoveredPinId, time, eye?: Vec3)`. Each pin's root scale is `clamp(distance(eye, pin) / 80, 1, 4)`; without `eye` it is 1. `main.ts` passes `diorama.camera.position`.

- [ ] **Step 1: Write the failing tests**

In `tests/render/editor-renderer.test.ts`:

```ts
  it('grows spawn pins with camera distance', () => {
    const r = new EditorRenderer();
    const pins = [{ id: 'a', x: 10.5, y: 8, z: 10.5, teamIndex: null }];
    const scale = (away?: number) => {
      const eye = away === undefined ? undefined : { x: 10.5, y: 8, z: 10.5 + away };
      r.syncSpawnPins(pins, () => 'valid', null, 0, eye);
      return r.group.getObjectByName('spawn-pin-a')!.scale.x;
    };
    expect(scale(20)).toBe(1);
    expect(scale(240)).toBeCloseTo(3);
    expect(scale(10000)).toBe(4);
    expect(scale()).toBe(1);
    r.dispose();
  });
```

In `tests/ui/editor-overlay.test.ts`, inside the main `describe`:

```ts
  it('lists spawn pins in the left rail, not the right panel', () => {
    const root = new FakeEl('DIV');
    new EditorOverlay(root as unknown as HTMLElement, makeCallbacks());
    const find = (el: FakeEl, cls: string): FakeEl | undefined =>
      el.classList.contains(cls) ? el : el.children.map((c) => find(c, cls)).find(Boolean);
    expect(find(find(root, 'editor-left-rail')!, 'editor-spawn-section')).toBeDefined();
    expect(find(find(root, 'editor-right-panel')!, 'editor-spawn-section')).toBeUndefined();
  });
```

- [ ] **Step 2: Run both files, expect the new tests to FAIL.**
- [ ] **Step 3: Implement.** The section inherits the group's existing show-when-Spawn toggle.
- [ ] **Step 4: Run both files, expect PASS.**
- [ ] **Step 5: `npm run typecheck`, then commit** `feat(editor): bigger far-off pins, pin list beside the Spawn tool`

---

### Task 4: No gaps when dragging

**Files:**
- Create: `src/ui/strokeSamples.ts`, `tests/ui/stroke-samples.test.ts`
- Modify: `src/main.ts` (the `editorSculpting` branch of the `pointermove` listener)

**Interfaces:**
- Produces: `strokeSamples(from: { x: number; y: number }, to: { x: number; y: number }, stepPx = 4, maxSamples = 64): { x: number; y: number }[]`. Evenly spaced points after `from`, ending exactly at `to`: `clamp(ceil(distance / stepPx), 1, maxSamples)` of them.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { strokeSamples } from '../../src/ui/strokeSamples';

describe('strokeSamples', () => {
  it('fills the gap between two pointer positions', () => {
    expect(strokeSamples({ x: 0, y: 0 }, { x: 12, y: 0 })).toEqual([
      { x: 4, y: 0 }, { x: 8, y: 0 }, { x: 12, y: 0 },
    ]);
  });
  it('gives the end point for no movement', () => {
    expect(strokeSamples({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual([{ x: 5, y: 5 }]);
  });
  it('caps a huge jump and still ends at the pointer', () => {
    const s = strokeSamples({ x: 0, y: 0 }, { x: 3000, y: 0 });
    expect(s).toHaveLength(64);
    expect(s[63]).toEqual({ x: 3000, y: 0 });
  });
});
```

- [ ] **Step 2: Run `npx vitest run tests/ui/stroke-samples.test.ts`,** expect FAIL (module not found).
- [ ] **Step 3: Implement `strokeSamples`.**
- [ ] **Step 4: Run it, expect PASS.**
- [ ] **Step 5: Wire it.** In the sculpting branch (still skipped for Raise), sample from the previous `dragState.lastX/lastY` (read before they are overwritten) to the event position. For each sample, `raycastEditorCursor` and, if it hits, `applyEditorDabAtHit(editorSession, hit, false)`. Call `syncDirtyChunks` once after the loop.
- [ ] **Step 6: `npm run typecheck`, then commit** `fix(editor): no gaps in fast brush drags`

---

### Task 5: Full check

- [ ] **Step 1:** `npm run typecheck && npm test && npm run build`. All pass.
- [ ] **Step 2: Hands-on in the browser** (dev server on a spare port; leave port 8787 alone):
  - the editor opens with the whole map; H returns to it; zoom in, playtest, Edit Map (click twice) keeps the view; also zoomed fully out;
  - clicking a cliff side places a pin on top; pins readable from far out;
  - the pin list shows on the left with the Spawn tool, and the rail fits a 1024×768 window with 20 pins;
  - a fast drag on Blank Ocean leaves one unbroken strip;
  - no console errors.
- [ ] **Step 3:** Report results to the owner and ask before pushing and opening the PR.
