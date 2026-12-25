---
id: TASK-40
title: Fast-forward CPU turns
status: Done
created_date: 2026-12-24 13:56
labels:
- gameplay
- cpu
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A CPU turn takes about 6 to 7 seconds (measured 2026-12-24), so a match with three CPU teams means about 20 seconds of waiting between your turns.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Holding a key speeds up CPU turns in local matches; letting go returns to normal speed
- [x] #2 The result is the same as at normal speed
- [x] #3 Not offered online
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Holding Space during a CPU turn in a local match runs it at 4x: the same fixed steps, more per frame, so the result is unchanged. The first human step after it is at normal speed. The CPU turn banner and the Controls list say so. Online is not affected. Measured in Chrome: about 8 s per CPU turn down to about 2 s. No touch or gamepad control (TASK-46).
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
