---
id: TASK-35
title: Remember volume, mute and the last match setup
status: Done
created_date: 2026-12-24 13:56
labels:
- ui
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
None of these survive a page reload, so players set them again on every visit. The player name, saved teams and saved maps are already remembered.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Volume and mute are restored on the next visit
- [x] #2 Custom Match opens with the last teams, mode, map and rules, with a way back to the defaults
- [x] #3 A saved setup from an older version, or one naming a deleted team or map, never breaks the screen
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Volume and mute are restored at page load. Custom Match is saved on Start and on Back, and applied when Custom Match is first opened, so Quick Play and Side View are unchanged on a fresh visit. Rules are checked one by one with the lobby's validator; teams are all kept or none; a deleted map falls back to the generated island. A "Reset to defaults" button sits in the header. The online lobby is not remembered.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
