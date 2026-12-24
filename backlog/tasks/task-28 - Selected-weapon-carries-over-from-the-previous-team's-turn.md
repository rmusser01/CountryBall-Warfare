---
id: TASK-28
title: Selected weapon carries over from the previous team's turn
status: To Do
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
- [ ] #1 Each turn starts on the team's own last weapon, or the bazooka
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
