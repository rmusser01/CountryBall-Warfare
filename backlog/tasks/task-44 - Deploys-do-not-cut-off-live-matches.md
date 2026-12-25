---
id: TASK-44
title: Deploys do not cut off live matches
status: Done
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
- [x] #1 deploy.sh shows how many matches are live, and stops unless told to go on
- [x] #2 Players in a match are warned before a restart
- [x] #3 After a restart, players get a clear message instead of a failed rejoin
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
/healthz reports the number of matches being played; deploy.sh stops while it is not zero unless DEPLOY_OVER_MATCHES=1. On SIGTERM a server with live matches warns players at 30 s and 10 s before closing. A rejoin after the restart says the match is over. No client change, so old pages get all of this. The first deploy of this cannot protect matches on the server it replaces.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
