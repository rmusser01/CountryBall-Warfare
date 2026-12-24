---
id: TASK-47
title: Run the tests on every pull request
status: Done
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
- [x] #1 A GitHub workflow runs the typecheck, tests and build on each pull request
- [x] #2 The default test limit is raised in vite.config.ts, and npm test passes on a busy machine
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
Workflow is `.github/workflows/ci.yml` (PR 30). A longer default alone was not enough:
- per-test timeouts below the default override it, so they are removed
- speed budgets use `cpuMs()` from `tests/cpu-time.ts`; a 300 ms busy loop got 17.5 ms of CPU on a loaded machine
- `tests/setup.ts` yields after each test, or vitest fails the run with `Timeout calling "onTaskUpdate"`

`npm test` passed 1447/1447 on 2026-12-24 at load average 124-150 on 18 cores.
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Every pull request now runs the build (typecheck first) and the tests on GitHub; the run passed on PR 30. A busy machine no longer fails the suite.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
