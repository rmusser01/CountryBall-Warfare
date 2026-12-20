---
id: TASK-6
title: 'Tabletop camera keeps line of sight to your ball'
status: To Do
created_date: 2026-12-20 10:22
labels:
- piece-8
- camera
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Tabletop never checks whether terrain blocks the view of the followed ball: the eye is only lifted out of solid voxels (applyOrbitTransform). Since PR #12 the camera follows after you rotate, so a ball walking behind a hill (or down a cliff while zoomed in) shows only its marker and aim line. Also carries PR #12's deferred minors.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 When terrain blocks the line from the Tabletop camera to the active ball, the view still shows the ball (e.g. raise/pull in the eye, or cut away), without jitter on a resting ball
- [ ] #2 PR #12 minor: re-follow threshold is per frame (refresh-rate dependent); if a mover slower than ~4.5 u/s is added, measure distance since the pan instead
- [ ] #3 PR #12 minor: lastFollowPos is only refreshed in Tabletop (no visible effect today)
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
