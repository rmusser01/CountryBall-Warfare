---
id: TASK-24
title: Known limits pass
status: Done
created_date: 2026-12-22 18:30
labels:
- polish
- online
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The code held 15 `ponytail:` comments, each marking a shortcut with a known limit. The owner asked to fix them all. Design: docs/superpowers/specs/2026-12-22-known-limits-design.md. Plan: docs/superpowers/plans/2026-12-22-known-limits.md.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Lobby: fast roster clicks no longer overwrite each other (seq / rosterSeq, a pending copy on the client)
- [x] #2 Lobby: uploads are removed by name (removeMedia); a stale edit can't drop a just-loaded team's uploads
- [x] #3 Pages that send no build id are refused with the reload message (dev servers excepted)
- [x] #4 The map list checks each map's terrain once per file change
- [x] #5 Setup library messages go through one persistent screen-reader announcer
- [x] #6 The country editor's preview country is unregistered on close
- [x] #7 pickQuip needs the match's countries; a test keeps game logic off the browser-only registry
- [x] #8 A ball no camera pitch can see gets the roof cutaway
- [x] #9 Radar arrows spread from the widest empty stretch, so the corner and the wrap no longer overlap
- [x] #10 HUD panel rects are cached 250 ms during a radar scan
- [x] #11 A sound preview waits for a clip that is already loading
- [x] #12 Editor undo history keeps a 64 MiB byte budget
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
All 12 fixes are built, each with tests that fail without it. Two comments marking no real limit were reworded: the single gas wind matches the game logic, and the editor's one reused stroke copy is freed with its session. One narrower limit remains, marked with a `ponytail:` comment in src/ui/LobbyOverlay.ts: add_library_country and load_library_team resolve on the server asynchronously and aren't in the client's pending roster, so a quick pick right after one can drop the added country.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
