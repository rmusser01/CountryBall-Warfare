---
id: TASK-28
title: Selected weapon carries over from the previous team's turn
status: Done
created_date: 2026-12-24 12:00
labels:
- gameplay
- bug
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
MatchEngine resets to the bazooka at turn start only when the new team has no ammo for the selected weapon (MatchEngine.ts ~1064-1067, since 2026-12-14). So a CPU's Winged Hussar choice carried into the human's turn, and F launched it. Pre-existing; not part of Side View.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each turn starts on the team's own last weapon, or the bazooka
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
MatchEngine remembers each team's weapon when its turn ends and restores it at the turn change, or the bazooka if it has run out. The right weapon already shows while a crate drops. If the restored weapon is a strike, the camera goes overhead even when C or V was pressed during another team's turn.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
