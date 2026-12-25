# Ready-made objects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** Twelve ready-made pieces in the editor's Objects tool.

**Architecture:** A new module builds each piece as an `EditorObject` from box fills; the Objects panel lists them and picking one reuses the existing stamp path. Nothing else changes.

**Spec:** docs/superpowers/specs/2026-12-25-ready-made-library-design.md

## Global Constraints

- `src/sim/` imports neither three.js nor the DOM.
- Doors 4×6, walls 2 thick, floor 8, skyscraper 60 tall, no side over 64.

## Review Focus

- A Large map covered in pieces must still save (2 MB limit).
- Deleting a saved object must not drop a picked ready-made piece.
- A tall piece on a Small map is cut at the sky, not an error.
- On a side view map each building still looks like itself (windows or openings on the front).

---

### Task 1: The pieces

**Files:** Create `src/sim/editor/ReadyMadeObjects.ts`; Test `tests/sim/ready-made-objects.test.ts`.

**Interfaces:** Produces `READY_MADE: readonly (EditorObject & { group: 'City' | 'Suburb' | 'Fort' })[]`, ids `ready_<name>`; `EditorObject.voxels` index `(y * d + z) * w + x`.

- [ ] Test: twelve pieces, 3/5/4 by group, unique ids; every side ≤ 64 and matching `w*h*d`; each touches all six faces of its box (so it stamps onto the ground); skyscraper `h === 60`; every building has a 4×6 opening at ground level in its front face; flattened (`flattenShape(o, 8)`) each house and city block shows GLASS; a Large map stamped all over with the biggest pieces passes `mapSizeError`.
- [ ] Run, expect fail (module missing). Implement. Run, expect pass. Commit.

### Task 2: The panel

**Files:** Modify `src/ui/EditorOverlay.ts`, `src/main.ts` (`onPickObject` looks in `READY_MADE` too), `src/style.css`; Test `tests/ui/editor-overlay` (the file that already tests the objects panel).

- [ ] Test: the Objects panel has a button per ready-made piece under its group heading, clicking it calls `onPickObject` with its id, it is marked while picked, and `setObjects` leaves them in place.
- [ ] Run, expect fail. Implement. Run, expect pass. Commit.
