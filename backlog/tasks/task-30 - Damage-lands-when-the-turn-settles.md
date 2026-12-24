---
id: TASK-30
title: Damage lands when the turn settles
status: To Do
created_date: 2026-12-24 13:56
labels:
- gameplay
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Piece 3 of the 2D programme, in both views. Knockback and hit effects still happen at once, but health comes off only when everything has stopped moving, so you watch the outcome. The decided details are in docs/superpowers/specs/2026-12-23-side-view-and-rope-design.md, "Piece 3"; it still needs its own plan.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Health bars show the pending loss after a hit, and the numbers count down when the turn settles
- [ ] #2 A ball whose pending damage reaches its health stays in play, and can be knocked around, until then
- [ ] #3 Drowning, leaving the map and Fort building damage stay instant
- [ ] #4 Pending damage is synced online and survives a reconnect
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
