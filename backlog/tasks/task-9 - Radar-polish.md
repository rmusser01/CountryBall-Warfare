---
id: TASK-9
title: 'Radar polish'
status: Done
created_date: 2026-12-20 10:22
labels:
- piece-8
- radar
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Known limits from PR #7.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Using radar with no hidden enemy shows a 'no hidden enemies' hint (it still spends the charge, or doesn't — decide)
- [x] #2 Radar arrows avoid sitting over HUD panels
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
Owner decision 2026-12-20 (2A): with no hidden enemy, show "No hidden enemies" and keep the charge.

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8a. Owner 2A: an empty scan keeps the charge, still locks radar for the turn, and shows "No hidden enemies" (fades after ~3 s) to the scanning team only. Arrows move perpendicular past any HUD panel they overlap, never past the screen centre, and draw under the HUD (so they sit under the open arsenal).
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
