---
id: TASK-2
title: 'Super Weapon: 500KG Bomb'
status: Done
created_date: 2026-12-15 21:54
labels:
- weapon
- super-weapon
- explosives
priority: high
updated_date: 2026-12-20 20:27
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add a Helldivers-inspired 500KG Bomb super weapon to the CountryBall Warfare 3D arsenal. Players call in a red targeting beacon on the island; a massive finned 500KG warhead screeches down at an angle from high altitude, embeds dramatically into the terrain for a brief tense pause (triggering panic eyes and a warning glint), then erupts in a towering mushroom-cloud detonation carving a huge crater with heavy knockback and camera trauma shake.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Weapon defined in src/sim/game/Types.ts and src/sim/game/Weapons.ts (1 ammo / rare crate pool) and selectable in the 4-category [Tab] Arsenal drawer
- [ ] #2 Target beacon placement integrated with unified getPlacementMode() in src/main.ts with Tabletop preview marker and Fog of War zero-spoiler rules
- [ ] #3 Headless simulation in MatchEngine.ts simulates high-altitude angled dive, dramatic embedded impact pause (~0.75s), and massive detonation (large crater radius ~11-12v, high max damage, heavy knockback, preserving y=0 bedrock)
- [ ] #4 3D warhead mesh, red beacon beam, embedded fuse glint, towering mushroom cloud + shockwave ring VFX + heavy trauma shake in EffectsRenderer.ts, and jet screech + deep sub-bass boom audio in SoundEngine.ts
- [ ] #5 Unit tests in tests/sim/ covering angled dive, embedded pause timing, crater carving, damage falloff, and Fog of War reveal, with npm test and npm run build passing
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
Implemented 500KG Bomb (500) in Wave 4: DisasterSystem beacon/dive/embed/detonation state machine, MatchEngine fireSuperStrike, CpuPlanner self/ally safety heuristics, EffectsRenderer beacon/warhead/mushroom-cloud VFX, HybridCamera focus & trauma shake, procedural SoundEngine SFX, HUD/Setup/Lobby/multiplayer wiring, verified via 705 unit tests and live browser playtest.
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->

<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
