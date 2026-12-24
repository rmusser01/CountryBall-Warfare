---
id: TASK-33
title: CPU difficulty barely matters without fog
status: To Do
created_date: 2026-12-24 13:56
labels:
- gameplay
- cpu
- bug
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
**Deferred by the owner on 2026-12-24:** too early to tune Easy, Normal and Hard while much of the game is still changing.

Measured on 2026-12-24 with all-CPU 4v4 Classic matches on the small archipelago map, fog off (the default in online rooms), 6 seeds per level:

- Easy: 8.3 turns per match. Normal: 7.3. Hard: 7.3.
- A ball died on turn 1 in every match, at every level.
- About five in six deaths were drownings. The Carrier Falcon and the Sniper Rifle were the weapons most often in use when a ball died.
- With fog on, Normal lasted 22.5 turns (4 seeds). On the medium map without fog, Normal lasted 10.5 (4 seeds).
- Side View (fog off by default) lasted 20 to 26 turns by style, but Spire field also lost a ball on turn 1 in all 6 matches.

Corrected later the same day: Side View's skid made this clearly worse in 3D. On Alpine Ridge, a hit on a full-health ball killed it 48% of the time before Side View and 91% after (4 matches each). The main cause is how far hits throw balls, not how well the CPU aims. The push itself is TASK-49. These are CPU-only matches, so games against people may differ, but a new player on Easy is likely to lose balls just as fast.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A script plays all-CPU matches and reports turns per match, kills per turn and causes of death, so balance can be measured again
- [ ] #2 Easy, Normal and Hard differ clearly in those numbers, with fog on and off
- [ ] #3 Easy rarely kills a healthy ball on its first turn; the owner agrees the targets
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
Findings from 2026-12-24, for when this is picked up:

- Difficulty only adds a small aim error (DIFFICULTY_JITTER in CpuPlanner.ts). The Falcon and Homing Missile ignore it, the Sniper gets a fifth of it, and the Shotgun and SMG about a third.
- First turns that kill a ball, today's aim and push, no fog: Easy 80-85% in 3D and 50% in Side View; Hard about 60% in Side View (40 turns per 3D figure, 24 per Side View figure).
- Trial for Easy: 1.5x angle error, 3x on guns, guided weapons up to 7 blocks off, and shot scores misjudged by up to 60%. With the TASK-49 push that gave 20-25% in 3D, and Hard beat Easy 8-0.
- With fog on, all levels play about alike: mostly a bazooka at a guessed spot, even though they use Radar. Aim error won't separate them there; better scouting might.
- Making Easy avoid edge targets or Overcharge didn't clearly help.
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
