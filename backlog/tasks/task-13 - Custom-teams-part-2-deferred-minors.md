---
id: TASK-13
title: 'Custom teams part 2: deferred minors'
status: Done
created_date: 2026-12-20 10:22
labels:
- piece-8
- teams
- tech-debt
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deferred minors from PR #11 (team library, uploaded pictures and clips, hide-others).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Graves: a broken picture falls back to the built-in grave style (not a plain board); no dark board while loading; non-square pictures crop instead of stretching
- [x] #2 Lobby: a full-roster patch in flight can't remove a just-loaded team's media
- [x] #3 Team delete: a failed delete resets the button
- [x] #4 Save: a quick double save can't store a duplicate team
- [x] #5 Tidy: Protocol ↔ TeamLibraryFormat import cycle; existsSync in async library code; failed refresh leaves online true
- [x] #6 Accessibility: status lines get aria-live; show-others checkbox gets data-focus-key
- [x] #7 Tests: WAV/PNG sniff edge cases, grave texture error path, record/busy/offline UI states, lobby hide path
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8b. Picture graves load light, fall back if broken and centre-crop (uploaded flags on graves too); roster patches carry media only for media edits; team delete and save fixed; import cycles and existsSync removed; accessibility and tests added. Known limit: really clearing an upload while a team load is in flight can still drop the loaded media.

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
