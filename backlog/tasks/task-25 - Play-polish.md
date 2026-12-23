---
id: TASK-25
title: Play polish
status: Done
created_date: 2026-12-22 20:00
labels:
- polish
- gameplay
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Six changes to the 3D game the owner asked for after a match. Design: docs/superpowers/specs/2026-12-22-play-polish-design.md. Plan: docs/superpowers/plans/2026-12-22-play-polish.md. Not in scope: the 2D side-view mode (next piece) and ball cosmetics (parked).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Fog: terrain shapes show under unexplored fog (face-shaded mist); water stays flat; Forts Mode keeps today's flat mist
- [x] #2 Glide chute falls slower (cap 2.5, was 4.5)
- [x] #3 The CPU plans only from what its team can see: hidden enemies, mines and crates are unknown; remembered enemies sit where last seen; that enemies exist stays public
- [x] #4 The wind compass turns with the view: the top is where the camera looks, the N moves round the ring
- [x] #5 Matches open zoomed in (camera distance 24, closest 16)
- [x] #6 Balls are 25% smaller (draw, hit size, collision); the waterline stays 1.2 above a ball's feet
- [x] #7 The CPU skips the homing missile when a wall blocks its launch climb (found while shrinking the balls)
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
All six changes are built with tests; the CPU's fog view adds no measurable planning time. Smaller balls make blasts relatively stronger: knockback is more sideways and fire embers reach a little further.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
