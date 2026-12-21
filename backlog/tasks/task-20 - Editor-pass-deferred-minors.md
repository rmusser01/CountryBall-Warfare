---
id: TASK-20
title: 'Editor pass: deferred minors'
status: To Do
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
- [ ] #1 Shape labels live in one place (today EditorOverlay ISLAND_SHAPES, SetupOverlay and LobbyOverlay)
- [ ] #2 Undo/redo keep the history entry if applying it fails (today popped before apply)
- [ ] #3 editorReturnView is cleared when the editor session it belongs to is dropped
- [ ] #4 Hint bar: below ~900 px the fly hint tail is only in the tooltip; consider a third line or shorter labels
- [ ] #5 Tests: setOrbitView clamps; Math.random spy restored in finally (editor-overlay test); commit the Piece 7 Playwright check or move main.ts editor wiring (edge guard, holdRaise call, followGround gate, key dispatch) into testable helpers
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->

<!-- DOD:END -->
