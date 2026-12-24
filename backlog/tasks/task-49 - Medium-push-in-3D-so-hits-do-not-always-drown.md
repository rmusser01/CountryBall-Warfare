---
id: TASK-49
title: Medium push in 3D so hits do not always drown
status: In Progress
created_date: 2026-12-24 14:30
labels:
- gameplay
priority: high
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In 3D, one hit throws a ball 16-31 blocks, and knocked balls slide down any steep slope, so nearly any hit drowns it and health hardly matters. The owner chose a medium push with throws of 5-13 blocks. Design: docs/superpowers/specs/2026-12-24-push-and-small-fixes-design.md
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 In Classic and Forts, blasts and guns throw a ball 5-13 blocks on flat ground
- [x] #2 Knocked balls stop on most slopes and still skid on flat ground
- [x] #3 Side View's push and skid are unchanged
- [ ] #4 The owner has playtested the new push
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Built; #4 (owner playtest) is open. In 3D, blasts and guns push at 0.76 of the old strength and knocked balls grip at 50 degrees instead of 24. Throws on flat ground measure 6-13 blocks. In CPU matches (6 per map) a hit on a full-health ball killed it 58-80% of the time, down from 75-97%. Side View keeps its push and grip (26-31%). Also fixed an older bug in every mode: about 1 blast in 200 left a ball bobbing on a block edge, and every later turn then waited 15 seconds.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
