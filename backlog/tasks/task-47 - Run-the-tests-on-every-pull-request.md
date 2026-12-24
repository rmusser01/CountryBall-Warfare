---
id: TASK-47
title: Run the tests on every pull request
status: To Do
created_date: 2026-12-24 13:56
labels:
- tidy
- deploy
priority: medium
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Pull requests run no automatic checks. The default test limit is also 5 seconds, which a busy machine can exceed: on 2026-12-24 two tests timed out and stopped a deploy. PR #27 fixed one of them; the other (the crate weapon pool test in expanded-weapons) can still trip.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A GitHub workflow runs the typecheck, tests and build on each pull request
- [ ] #2 The default test limit is raised in vite.config.ts, and npm test passes on a busy machine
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
