---
id: TASK-50
title: Rope Anchors in 3D maps
status: Done
created_date: 2026-12-24 21:50
labels:
- maps
- gameplay
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The Rope Anchors setup option (TASK-29) only works in Side View. The 2D programme also asks for it in 3D (docs/superpowers/specs/2026-12-23-side-view-and-rope-design.md, "Piece 4"). Generated 3D maps now have structures to hang from (TASK-31), but nothing promises one within reach of every stretch of ground. Worth deciding after playing with the rope in 3D: the structures may be enough.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 With the option on, walkable ground on a generated 3D map has a hold within the rope's reach
- [x] #2 Balls and crates never start on an added rock
- [x] #3 With the option off, every seed gives the same map as before
- [x] #4 It works locally and online, and is off by default
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
The setting now shows in every mode. Generated islands and forts arenas get floating rocks above dry ground that has nothing to rope to (`addRopeAnchors3D` in `src/sim/voxel/RopeAnchors.ts`). Online, the server sends the finished map when the setting is on.

Limits:
- #1: in large forts arenas under 1% of ground stays out of reach, all of it near keeps, where nothing may hang overhead.
- The level editor has no such option.
- Generating a large map takes up to about 1 s of CPU longer (measured on a loaded machine); the server pauses for that once per match start.
- How the rocks look and play has not been judged by a person.
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
