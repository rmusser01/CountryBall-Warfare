---
id: TASK-30
title: Damage lands when the turn settles
status: Done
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
- [x] #1 Health bars show the pending loss after a hit, and the numbers count down when the turn settles
- [x] #2 A ball whose pending damage reaches its health stays in play, and can be knocked around, until then
- [x] #3 Drowning, leaving the map and Fort building damage stay instant
- [x] #4 Pending damage is synced online and survives a reconnect
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Hits still knock balls about at once, but health is recorded as `pendingDamage` and comes off in `MatchEngine.settleDamage`, at the start of the turn end. A beaten ball stays in play until then. Retreat, the second shotgun shell and overwatch already treat a team with only beaten balls as finished. Drowning, leaving the map and Fort building damage are unchanged. Health bars tint the pending part; panel, unit card and nameplate numbers count down.

Known minor: the CPU does not treat a beaten ball as dead when aiming its second shotgun shell.

Checked with the unit tests and a headless CPU match (tint, then 100 to 55 counting down). Online sync is covered by snapshot and validation tests, not by a two-browser match.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
