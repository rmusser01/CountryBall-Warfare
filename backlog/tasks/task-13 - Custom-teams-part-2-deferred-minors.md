---
id: TASK-13
title: 'Custom teams part 2: deferred minors'
status: To Do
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
- [ ] #1 Graves: a broken picture falls back to the built-in grave style (not a plain board); no dark board while loading; non-square pictures crop instead of stretching
- [ ] #2 Lobby: a full-roster patch in flight can't remove a just-loaded team's media
- [ ] #3 Team delete: a failed delete resets the button
- [ ] #4 Save: a quick double save can't store a duplicate team
- [ ] #5 Tidy: Protocol ↔ TeamLibraryFormat import cycle; existsSync in async library code; failed refresh leaves online true
- [ ] #6 Accessibility: status lines get aria-live; show-others checkbox gets data-focus-key
- [ ] #7 Tests: WAV/PNG sniff edge cases, grave texture error path, record/busy/offline UI states, lobby hide path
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
