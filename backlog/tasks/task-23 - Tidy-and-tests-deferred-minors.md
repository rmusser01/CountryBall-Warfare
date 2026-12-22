---
id: TASK-23
title: 'Tidy and tests: deferred minors'
status: Done
created_date: 2026-12-22 12:00
labels:
- piece-8
- polish
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deferred minors from Piece 8c's final review. None affects normal play.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Two lobby dropdown edits that each drop an uploaded file within one round trip: the second is refused with MEDIA_NOT_ALLOWED (already true before 8c). Idea: the server drops media keys that don't match its current values instead of refusing, so it still never adds or swaps media
- [x] #2 Setup's 'Delete failed.' and 'Saved to your library, but the team is full.' notices show in the custom-maps field, which can be off-screen while working in a lower team card; show them on the tile or team card instead
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Branch feat/lan-https.
- #1 A lobby roster edit whose media still names an upload the server already dropped is applied without that key instead of refused; a swap is still refused with MEDIA_NOT_ALLOWED, and media still only enters through load_library_team.
- #2 'Country delete failed.' (renamed from 'Delete failed.') and 'Saved to your library, but the team is full.' show in a .nation-picker-notice right under that team card's country tiles, styled like the custom-maps notice (red for errors), cleared on the next re-render; the custom-maps notice remains the fallback when the picker isn't built. The team card's library status line was tried first and rejected: with the picker open it sits ~440 px above the viewport.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
