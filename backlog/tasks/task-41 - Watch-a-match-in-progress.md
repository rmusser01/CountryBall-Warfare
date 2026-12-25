---
id: TASK-41
title: Watch a match in progress
status: In Progress
created_date: 2026-12-24 13:56
labels:
- online
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Someone who opens an invite link after the match has started is refused with "Match is already in progress". They could watch instead.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Joining a running match offers to watch it
- [x] #2 Watchers cannot act, and are listed as watching
- [x] #3 Under fog, watchers never see more than the players do
- [x] #4 Watchers can take a slot in the next match
<!-- AC:END -->

## Implementation Notes

Watching works for matches without fog of war. A fog match is refused ("can't be watched"), because a watcher's feed could be opened in a second window to spy. #1 stays open until the owner decides how watching under fog should work.

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
