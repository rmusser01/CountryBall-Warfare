---
id: TASK-22
title: 'Online and library sturdiness: deferred minors'
status: Done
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
- [x] #1 deploy.sh syncs dist before npm ci and restart: a failed npm ci leaves online play refused until the service restarts
- [x] #2 deploy.sh smoke test sends the build id, so it can see a version mismatch
- [x] #3 TeamLibrary has the delete-during-refresh race that MapLibrary no longer has
- [x] #4 A version mismatch during the silent rejoin on page load shows nothing until the next create or join
- [x] #5 A map saved while its browser copy uploads is replaced in the cache by the late upload answer
- [x] #6 A team delete failure message is lost if the cards re-render meanwhile; re-created status lines may not be announced
- [x] #7 A grave that starts sinking before its picture loads stays blank
- [x] #8 Tests: main.ts reload wiring, the default-URL reconnect frame carries the build id, the fmtSize 14 sniff case isolates its guard, built-in grave over an upload asserts media equals {}
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8c.
- #1 deploy.sh syncs dist last, just before the restart; a failed npm ci leaves the old dist and server together. New pages can still meet the old server for the seconds between the dist rsync and the restart.
- #2 The deploy checks dist/build-id.txt exists and is non-empty right after the build; the smoke test sends the build id and fails on any server error frame.
- #3 TeamLibrary has MapLibrary's pendingWrites: saves and deletes during a refresh win; a newer fetched copy beats an older pending save.
- #4 Owner 1A: a version mismatch during the page-load silent rejoin opens the lobby with the version message and Reload. Checked in the browser (not automated).
- #5 A save made while the browser copy uploads is no longer replaced by the late upload answer.
- #6 Team-library status ('Saving…', errors) survives re-renders and is written to the live row; 'Saved ✓' clears on the next re-render. Restored text is not re-announced (ponytail ceiling).
- #7 A grave that starts sinking before its picture loads gets the picture.
- #8 Tests: default-URL reconnect carries the build id; the fmtSize 14 sniff case isolates its guard (mutation-checked); built-in grave over an upload asserts media equals {}. main.ts reload wiring stays untested (both halves are tested); checked in the browser.

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->

<!-- DOD:END -->
