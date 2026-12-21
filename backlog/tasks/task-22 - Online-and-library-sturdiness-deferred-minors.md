---
id: TASK-22
title: 'Online and library sturdiness: deferred minors'
status: To Do
created_date: 2026-12-21 10:00
labels:
- piece-8
- polish
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deferred minors from Piece 8b. None affects normal play.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 deploy.sh syncs dist before npm ci and restart: a failed npm ci leaves online play refused until the service restarts
- [ ] #2 deploy.sh smoke test sends the build id, so it can see a version mismatch
- [ ] #3 TeamLibrary has the delete-during-refresh race that MapLibrary no longer has
- [ ] #4 A version mismatch during the silent rejoin on page load shows nothing until the next create or join
- [ ] #5 A map saved while its browser copy uploads is replaced in the cache by the late upload answer
- [ ] #6 A team delete failure message is lost if the cards re-render meanwhile; re-created status lines may not be announced
- [ ] #7 A grave that starts sinking before its picture loads stays blank
- [ ] #8 Tests: main.ts reload wiring, the default-URL reconnect frame carries the build id, the fmtSize 14 sniff case isolates its guard, built-in grave over an upload asserts media equals {}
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
