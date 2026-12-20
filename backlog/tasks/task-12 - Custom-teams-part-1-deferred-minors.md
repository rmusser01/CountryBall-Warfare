---
id: TASK-12
title: 'Custom teams part 1: deferred minors'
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
Deferred minors from PR #10 (8-ball teams, names, graves, match-end sounds, team flags).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Lobby: two dropdown edits within one round trip can't undo each other (buildPatch bases fields on last server state)
- [ ] #2 Lobby: a name draft with control characters doesn't linger
- [ ] #3 Accessibility: Names/Roster toggles get aria-expanded; ▶ and name-box labels name the team
- [ ] #4 Setup: over-cap team label ('+ Roster (8/6)'), chip title wording, openNamesTeams keeps Quick-Play-replaced teams
- [ ] #5 Tidy: split team-limit constants (TeamRules.ts / Roster.ts), duplicate Types import in Protocol.ts, cpuRolloutsPerTick placement, long graveField.add lines, half-sphere geometry key omits y-scale, teams[winner!] assertion, TeamPanel signature omits flagNationId, server doesn't enforce ballNames.length <= nations.length
- [ ] #6 Tests: custom-map crowding, name trim/omit, flag-material caching, out-of-range winner index, team-name focus key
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
