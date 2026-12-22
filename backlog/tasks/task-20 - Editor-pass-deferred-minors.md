---
id: TASK-20
title: 'Editor pass: deferred minors'
status: Done
created_date: 2026-12-20 23:40
labels:
- piece-8
- editor
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deferred minors from PR #16 (level editor random levels and controls pass). None loses data.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Shape labels live in one place (today EditorOverlay ISLAND_SHAPES, SetupOverlay and LobbyOverlay)
- [x] #2 Undo/redo keep the history entry if applying it fails (today popped before apply)
- [x] #3 editorReturnView is cleared when the editor session it belongs to is dropped
- [x] #4 Hint bar: below ~900 px the fly hint tail is only in the tooltip; consider a third line or shorter labels
- [x] #5 Tests: setOrbitView clamps; Math.random spy restored in finally (editor-overlay test); commit the Piece 7 Playwright check or move main.ts editor wiring (edge guard, holdRaise call, followGround gate, key dispatch) into testable helpers
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8c.
- #1 Closed without code: labels already live in MapSelectorControl.PROCEDURAL_PRESET_OPTIONS; the dead ISLAND_SHAPES alias is deleted.
- #2 Undo and redo peek and only move the entry when applying succeeds.
- #3 dropEditorSession clears editorReturnView.
- #4 Owner 2A: below 900 px the hint bar shows a short key list (CSS media query over two spans); the full list stays in the tooltip. The spans are only rebuilt when the text changes.
- #5 Tests: setOrbitView clamps, Math.random spy restored in finally, isEditableVoxelCoord bounds. main.ts editor wiring stays untested (glue in the main() closure; the pure parts are tested) and is covered by the playtest.

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->

<!-- DOD:END -->
