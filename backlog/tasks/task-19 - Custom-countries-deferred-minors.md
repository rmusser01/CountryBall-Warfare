---
id: TASK-19
title: 'Custom countries: deferred minors'
status: To Do
created_date: 2026-12-20 23:40
labels:
- piece-8
- countries
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deferred minors from PR #14 (custom countries). None loses data.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Country delete: a rejected or failed delete re-arms the × and says so
- [ ] #2 Saving a country when the target team is already full tells the player it was saved but not added
- [ ] #3 LobbyOverlay.hide() clears the hidden-flag set; the placeholder id c_hidden becomes a named constant
- [ ] #4 Tidy: one default-nations fallback in GameRoom (today :188 and :206); refreshLibraryFor renders once
- [ ] #5 Tests: TEAM_FULL cap length, slot-reset paths (removePlayerRecord, claim-from-empty, ballNames trim), match-config prune, no-flag country 400, flag image onload/onerror, createCountryPreview with no document, deleted country still renders its chip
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
