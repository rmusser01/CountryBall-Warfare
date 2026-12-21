---
id: TASK-21
title: 'Gameplay and visuals pass: deferred minors'
status: To Do
created_date: 2026-12-21 10:00
labels:
- piece-8
- polish
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deferred minors from Piece 8a (camera line of sight, fire and gas edges, radar polish, readability limits, new-country presets). None affects play today.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Playtest by hand: camera behind hills (drag, zoom, pan, overhang), flames on cliff lips and beside walls, gas haze after drift stops, hot-seat graves under fog, the radar hint online (guest sees it, host doesn't)
- [ ] #2 Scaled nameplates are depth-tested; if hills clip a plate at max zoom, use depthTest false with a renderOrder
- [ ] #3 A resolve timeout (HazardSystem.settleForTimeout) zeroes cloud life but puffs keep their drift timers
- [ ] #4 HybridCamera repeats the local ACTING/RETREAT condition (re-follow block vs isHumanActingOrRetreat)
- [ ] #5 Tests: MatchHud.panelRects(), the main.ts diamond-lift and grave-viewer wiring, the explosion damage budget using the requested (not capped) damage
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
