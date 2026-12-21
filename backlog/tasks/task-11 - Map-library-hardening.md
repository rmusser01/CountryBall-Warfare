---
id: TASK-11
title: 'Map library hardening'
status: Done
created_date: 2026-12-20 10:22
labels:
- piece-8
- library
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Left for later from PR #9 (shared server map library). None loses data.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Map list doesn't briefly look stale when a delete lands mid-refresh
- [x] #2 A malformed hand-edited file in the data folder can't break the map list
- [x] #3 Editor: choosing Save when leaving, then editing during the save, doesn't still leave
- [x] #4 More tests around the main.ts save flow
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8b. Writes made during a list refresh win; the server skips malformed library files; Save-on-leave stays (with a toast) if you edited during the save; the save flow is in src/ui/editorSaveFlow.ts with tests.

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
