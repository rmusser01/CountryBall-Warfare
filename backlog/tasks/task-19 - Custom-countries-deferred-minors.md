---
id: TASK-19
title: 'Custom countries: deferred minors'
status: Done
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
- [x] #1 Country delete: a rejected or failed delete re-arms the × and says so
- [x] #2 Saving a country when the target team is already full tells the player it was saved but not added
- [x] #3 LobbyOverlay.hide() clears the hidden-flag set; the placeholder id c_hidden becomes a named constant
- [x] #4 Tidy: one default-nations fallback in GameRoom (today :188 and :206); refreshLibraryFor renders once
- [x] #5 Tests: TEAM_FULL cap length, slot-reset paths (removePlayerRecord, claim-from-empty, ballNames trim), match-config prune, no-flag country 400, flag image onload/onerror, createCountryPreview with no document, deleted country still renders its chip
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8c.
- #1 A failed or rejected country delete re-arms the × and shows 'Delete failed.' in Setup's notice line.
- #2 Saving a country into a full team shows 'Saved to your library, but the team is full.'
- #3 c_hidden is the named constant HIDDEN_FLAG_ID. "hide() clears the hidden-flag set" closed without code: it must not, because the lobby is hidden at match start after match_init sets the flags; they are reset on return to Setup and at match start.
- #4 One defaultNations() fallback in GameRoom; refreshLibraryFor renders once after both refreshes.
- #5 Tests: TEAM_FULL cap at 3 and 4 teams, leave and slot-switch resets, match-config prune, no-flag country 400, ballNames cleaned on the wire, custom flag repaints on load, createCountryPreview with no document, deleted country still renders its chip. Not written: claim-from-empty (defensive branch no message sequence can reach) and the flag onerror test (drawCustomFlag sets no onerror; the placeholder stays by design).

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->

<!-- DOD:END -->
