---
id: TASK-3
title: 'Game Mode: Forts Mode (Enhanced Siege & Stronghold Warfare)'
status: To Do
created_date: 2026-12-15 22:19
labels:
- game-mode
- forts
- siege
- editor
priority: high
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add a Forts game mode inspired by Worms Forts: Under Siege, redesigned and improved for destructible 3D voxel terrain. Teams begin at opposing fortified voxel strongholds and construct tactical buildings (Watchtowers, Artillery Turrets, Supply Depots, Bunkers, Bridges, Wonders) on connected territory slots to unlock siege weaponry and turn bonuses. Key improvements over classic Worms Forts: (1) Fully destructible voxel fort architecture so players can blast wall breaches, tunnel beneath enemy keeps with Blowtorch/Drill, or collapse tower foundations rather than fighting static invincible props; (2) Fog-of-War synergy where Watchtowers extend shared allied vision and Scout/Mortar roles matter; (3) Anti-stalemate pacing with build-slot caps, repair cooldowns, escalating siege ammo, and Sudden Death siege degradation; (4) Dual win conditions (destroy the enemy Keep/Citadel, eliminate all enemy countryballs, or hold a completed Wonder for 3 turns); (5) Full Level Editor support for custom symmetrical/asymmetrical Fort arenas.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Mode selector in SetupOverlay (Classic Skirmish vs Forts Siege) with symmetrical/asymmetrical voxel Fort map templates and Keep/Citadel health
- [ ] #2 Build phase & connected territory slots in headless MatchEngine simulation supporting upgradable structures (Tower, Turret, Depot, Bunker, Bridge, Wonder) that unlock siege weapons and bonuses
- [ ] #3 True destructible voxel fort walls & foundations (tunneling/breaching works cleanly) with building structural integrity, collapse damage, and anti-stalemate caps
- [ ] #4 Fog of War integration (Watchtowers grant expanded allied vision) and Forts-aware CPU AI capable of building, defending, and sieging enemy structures
- [ ] #5 Level Editor support for placing Fort Stronghold / Build Slot markers in .cbmap files plus unit tests covering building placement, unlocks, collapse, and win conditions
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
