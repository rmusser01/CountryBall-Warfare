---
id: TASK-5
title: 'Piece 7: Editor random levels and controls pass'
status: To Do
created_date: 2026-12-20 10:22
labels:
- roadmap
- piece-7
- editor
priority: high
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Generate panel in the level editor (island shape or 'surprise me', size, biome; Roll until happy; edit with brushes; Save to the shared library so it appears as a level in setup and the lobby), plus the controls/UX fixes from the editor playtest. Design: §4 Piece 7 of the roadmap spec.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Generate panel: shape or surprise-me, size, biome, Roll; result editable and saveable to the shared library
- [ ] #2 Saved generated levels appear as level choices in setup and the lobby
- [ ] #3 Strokes follow the ground as it was at stroke start; Carve removes one layer per pass; Raise rises steadily with a column preview
- [ ] #4 Orbit camera pivots on terrain, zooms toward the cursor, speed scales with distance, slides smoothly over hills
- [ ] #5 One key layout in both camera modes; number keys always pick tools
- [ ] #6 Fly mode starts near the ground, shows an out-of-reach hint, keeps brush size
- [ ] #7 Hint bar lists every key for the mode; play-test return restores the camera; no brush preview where a click does nothing
- [ ] #8 npm run typecheck, npm test and npm run build pass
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
