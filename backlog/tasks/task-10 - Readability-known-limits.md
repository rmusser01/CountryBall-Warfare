---
id: TASK-10
title: 'Readability known limits'
status: Done
created_date: 2026-12-20 10:22
labels:
- piece-8
- hud
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Accepted limits from PR #4.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Hot-seat with fog: a grave seen by one team doesn't stay visible to the next team
- [x] #2 Damage pop-ups cap at the HP actually lost
- [x] #3 Nameplates stay readable in the zoomed-out overview camera
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8a. #1 graves keep the set of teams that saw their spot, seeded with the viewer when the death was revealed. #2 damage events and stats use min(damage, HP) for direct hits, explosions and falls (owner accepted end-screen stats without overkill). #3 nameplates never shorter than 40 CSS px (bottom-anchored scale); the active diamond lifts with the plate.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
