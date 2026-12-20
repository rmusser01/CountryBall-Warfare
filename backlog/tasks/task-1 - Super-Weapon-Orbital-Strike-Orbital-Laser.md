---
id: TASK-1
title: 'Super Weapon: Orbital Strike / Orbital Laser'
status: Done
created_date: 2026-12-15 21:54
labels:
- weapon
- super-weapon
- artillery
priority: high
updated_date: 2026-12-20 20:27
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add an Orbital Strike / Orbital Laser super weapon to the CountryBall Warfare 3D arsenal. Players call down a high-energy orbital satellite beam onto a target location on the island, firing a dramatic charge-up targeting lock followed by a searing vertical/sweeping laser column that vaporizes voxel terrain deep toward bedrock and deals heavy damage + scorched charring to caught countryballs.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Weapon defined in src/sim/game/Types.ts and src/sim/game/Weapons.ts (rare ammo / crate pool) and selectable in the 4-category [Tab] Arsenal drawer
- [ ] #2 Target placement integrated with unified getPlacementMode() in src/main.ts with Tabletop preview marker and Fog of War zero-spoiler rules
- [ ] #3 Headless simulation in MatchEngine.ts executes charge-up lock delay followed by deep vertical/sweeping voxel column carving (preserving y=0 bedrock) and radial beam damage + knockback
- [ ] #4 3D beam VFX (orbital charge reticle, glowing laser column, scorched particles, camera shake) in EffectsRenderer.ts and synthesized orbital charge-up + discharge audio in SoundEngine.ts
- [ ] #5 Unit tests in tests/sim/ covering carving, bedrock preservation, damage, and Fog of War reveal, with npm test and npm run build passing
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
Implemented Orbital Laser (LSR) in Wave 4: DisasterSystem lock/beam state machine, MatchEngine fireSuperStrike, CpuPlanner safety heuristics, EffectsRenderer reticle/beam VFX, HybridCamera focus, procedural SoundEngine SFX, HUD/Setup/Lobby/multiplayer wiring, verified via 705 unit tests and live browser playtest.
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
