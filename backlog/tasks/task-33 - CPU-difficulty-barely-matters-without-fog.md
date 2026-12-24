---
id: TASK-33
title: CPU difficulty barely matters without fog
status: To Do
created_date: 2026-12-24 13:56
labels:
- gameplay
- cpu
- bug
priority: high
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Measured on 2026-12-24 with all-CPU 4v4 Classic matches on the small archipelago map, fog off (the default in online rooms), 6 seeds per level:

- Easy: 8.3 turns per match. Normal: 7.3. Hard: 7.3.
- A ball died on turn 1 in every match, at every level.
- About five in six deaths were drownings. The Carrier Falcon and the Sniper Rifle were the weapons most often in use when a ball died.
- With fog on, Normal lasted 22.5 turns (4 seeds). On the medium map without fog, Normal lasted 10.5 (4 seeds).
- Side View (fog off by default) lasted 20 to 26 turns by style, but Spire field also lost a ball on turn 1 in all 6 matches.

Mostly older than Side View: the same 6 Normal seeds lasted 9.7 turns before it, so the new skid may add a little. These are CPU-only matches, so games against people may differ, but a new player on Easy is likely to lose balls just as fast.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A script plays all-CPU matches and reports turns per match, kills per turn and causes of death, so balance can be measured again
- [ ] #2 Easy, Normal and Hard differ clearly in those numbers, with fog on and off
- [ ] #3 Easy rarely kills a healthy ball on its first turn; the owner agrees the targets
- [ ] #4 Skid distance is checked against the share of drownings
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
