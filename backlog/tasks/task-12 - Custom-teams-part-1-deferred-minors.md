---
id: TASK-12
title: 'Custom teams part 1: deferred minors'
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
Deferred minors from PR #10 (8-ball teams, names, graves, match-end sounds, team flags).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Lobby: two dropdown edits within one round trip can't undo each other (buildPatch bases fields on last server state)
- [x] #2 Lobby: a name draft with control characters doesn't linger
- [x] #3 Accessibility: Names/Roster toggles get aria-expanded; ▶ and name-box labels name the team
- [x] #4 Setup: over-cap team label ('+ Roster (8/6)'), chip title wording, openNamesTeams keeps Quick-Play-replaced teams
- [x] #5 Tidy: split team-limit constants (TeamRules.ts / Roster.ts), duplicate Types import in Protocol.ts, cpuRolloutsPerTick placement, long graveField.add lines, half-sphere geometry key omits y-scale, teams[winner!] assertion, TeamPanel signature omits flagNationId, server doesn't enforce ballNames.length <= nations.length
- [x] #6 Tests: custom-map crowding, name trim/omit, flag-material caching, out-of-range winner index, team-name focus key
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8c (plan docs/superpowers/plans/2026-12-22-piece-8c-tidy-and-tests.md).
- #1 Lobby roster edits send only the fields they change (R1); the server already merged partial patches, so two quick dropdown edits can't undo each other. Ceiling: two nations edits in one round trip, or a ball-name edit racing a chip remove, follow the later one.
- #2 Team names are cleaned with sanitizeDisplayName before sending; a name that cleans to the current one resets the box; retyping the original name before the echo still sends.
- #3 Names/Roster toggles carry aria-expanded; previews read 'Preview victory/loser sound for <team>'; ball boxes 'Name for <team> ball N' (Lobby and Setup).
- #4 Over-cap label shows min(n, cap); chip titles name the shown ball and add '(sits out: only the first N play)'. "openNamesTeams keeps Quick-Play-replaced teams" closed without code: not real (SetupOverlay.teams is never reassigned).
- #5 MIN_BALLS_PER_TEAM lives in TeamRules; Protocol has one Types import; cpuRolloutsPerTick moved below its constants; graveField.add calls use a hoisted look; half-sphere geometry key includes y-scale; no teams[winner!]; TeamPanel signature includes the flag; the server caps ballNames to the roster.
- #6 Tests: custom-map crowding (both overlays), name trim and partial patches, one texture one flag material, out-of-range winner, team-name focus key.

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
