---
id: TASK-27
title: Side View piece 1 deferred minors
status: To Do
created_date: 2026-12-24 12:00
labels:
- side-view
- tidy
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Minor findings from the final whole-branch review of Side View piece 1 that were deferred rather than fixed. Review notes live in the git-ignored .superpowers folder, so they are summarized in the checklist below.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The CPU's one-tick facing turn walks about 0.2 blocks; it needs an engine "turn without walking" tick
- [ ] #2 The aim readout overlaps the active ball at default zoom
- [ ] #3 Dead balls keep moveState 'knocked'
- [ ] #4 Zoom-out is not re-pinned on window resize in Side View
- [ ] #5 `sideReturning` is left stale in tabletop
- [ ] #6 +/- angle formatting is duplicated (HUD vs FPS readout)
- [ ] #7 The steel-burn test lacks a positive control; several tests are thin (girder, deck, cavern roof, earthquake exact toEqual)
- [ ] #8 Strip `ownerFilter` is ignored; it needs a comment
- [ ] #9 Side View CPU plans about 5x longer per turn than Classic (spread over ticks, no hitch); watch the budget in piece 2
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
