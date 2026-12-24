---
id: TASK-44
title: Deploys do not cut off live matches
status: To Do
created_date: 2026-12-24 13:56
labels:
- online
- deploy
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Rooms live only in the server's memory. A deploy restarts the server, so every match being played on rmusser.net ends without warning and Rejoin cannot bring it back.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 deploy.sh shows how many matches are live, and stops unless told to go on
- [ ] #2 Players in a match are warned before a restart
- [ ] #3 After a restart, players get a clear message instead of a failed rejoin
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
