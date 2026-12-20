---
id: TASK-7
title: 'Client/server build-id check'
status: To Do
created_date: 2026-12-20 10:22
labels:
- piece-8
- multiplayer
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A browser tab left open from an older build errors on newer protocol messages (new countries, media fields, …) until reloaded. This has applied to every protocol change so far (PR #5, #8, #10, #11).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Client and server exchange a build id on connect
- [ ] #2 A mismatched client gets a clear 'new version, reload' prompt instead of errors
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
