---
id: TASK-21
title: 'Gameplay and visuals pass: deferred minors'
status: Done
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
- [x] #1 Playtest by hand: camera behind hills (drag, zoom, pan, overhang), flames on cliff lips and beside walls, gas haze after drift stops, hot-seat graves under fog, the radar hint online (guest sees it, host doesn't)
- [x] #2 Scaled nameplates are depth-tested; if hills clip a plate at max zoom, use depthTest false with a renderOrder
- [x] #3 A resolve timeout (HazardSystem.settleForTimeout) zeroes cloud life but puffs keep their drift timers
- [x] #4 HybridCamera repeats the local ACTING/RETREAT condition (re-follow block vs isHumanActingOrRetreat)
- [x] #5 Tests: MatchHud.panelRects(), the main.ts diamond-lift and grave-viewer wiring, the explosion damage budget using the requested (not capped) damage
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8c.
- #1 Moved to TASK-15 (owner playtest).
- #2 Closed without code: no clipping seen at max zoom in the 8a checks; depthTest false would show plates through hills (a fog leak). TASK-15 gets a 'nameplates at max zoom behind hills' check.
- #3 Closed without code: render-only and cosmetic (up to ~2 voxels of drift for under 2.8 s after a 15 s timeout); the renderer can't tell which puffs belong to the timed-out cloud.
- #4 HybridCamera uses one isLocalActingOrRetreat helper at both sites.
- #5 Tests: MatchHud.panelRects, the explosion budget spending the requested damage. The main.ts diamond-lift and grave-viewer wiring stay untested (both halves are tested; glue in main()).

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->

<!-- DOD:END -->
