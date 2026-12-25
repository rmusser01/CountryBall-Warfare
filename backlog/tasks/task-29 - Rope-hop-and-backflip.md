---
id: TASK-29
title: Rope, hop and backflip
status: Done
created_date: 2026-12-24 13:56
labels:
- gameplay
- side-view
priority: high
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Piece 2 of the 2D programme, in both views. The decided details are in docs/superpowers/specs/2026-12-23-side-view-and-rope-design.md, "Piece 2"; it still needs its own plan. The CPU does not use the rope and weapons can't be fired from it in this piece; both are possible follow-ups. TASK-27 #9 asks us to watch the CPU's planning time here.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The rope sticks to solid blocks within reach, swings, reels in and out, and lets go with its momentum kept
- [x] #2 Firing it again in mid-air re-latches, up to 5 latches per turn, and using it does not end the turn
- [x] #3 Space hops forward; Space twice quickly does a high backflip
- [x] #4 The "rope anchors everywhere" setup toggle works locally and online, and is off by default
- [x] #5 It runs on the server in online play, and works in Side View and in 3D
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The rope is weapon slot 9: it reaches 30 blocks, swings, reels, bends round corners and keeps its speed on letting go, with 5 latches a turn. A miss costs nothing and using it does not end the turn. A single Space press hops forward and a quick second press does a backflip, on every map. The Rope Anchors setup option (Off / Everywhere, off by default) adds small floating rocks to Side View maps so there is always something to hold; balls and crates never start on them. It all runs on the server online. Design: docs/superpowers/specs/2026-12-24-rope-hop-backflip-design.md, plan: docs/superpowers/plans/2026-12-24-rope-hop-backflip.md.

Checked with the unit tests, in a headless browser (Side View, 3D, under the new 3D structures) and with two players on a local server, with and without fog.

Left over: Rope Anchors in 3D maps (TASK-50). The CPU does not rope, and weapons can't be fired while hanging. The numbers (reach, push, reel speed, hop and flip height) are waiting for the owner's playtest.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
