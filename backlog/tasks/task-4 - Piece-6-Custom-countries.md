---
id: TASK-4
title: 'Piece 6: Custom countries'
status: Done
created_date: 2026-12-20 10:22
labels:
- roadmap
- piece-6
- countries
priority: high
updated_date: 2026-12-20 23:40
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Players create their own country: a name, an uploaded flag painted onto the ball, a prop picked from the game's existing props, sphere shape, and their own quips (or a generic set if left blank). Stored in the shared server library and usable on any team. Builds on Piece 5's uploads and library (PR #11). Design: docs/superpowers/specs/2026-12-17-readability-teams-radar-editor-design.md §4 Piece 6.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Create, edit, save and delete custom countries in the shared server library
- [x] #2 Uploaded flag painted onto the ball; prop chosen from existing props; sphere shape
- [x] #3 Player-written quips, or a generic set when left blank
- [x] #4 Custom countries can be picked on any team, locally and online (server stays authoritative; no fog leaks)
- [x] #5 A missing or broken custom flag falls back without stalling a match
- [x] #6 npm run typecheck, npm test and npm run build pass
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Merged in PR #14 (fbe91bb). Leftover minors moved to TASK-19.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
