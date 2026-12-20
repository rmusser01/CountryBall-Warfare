---
id: TASK-17
title: 'New generated terrain kinds'
status: Done
created_date: 2026-12-20 10:22
updated_date: 2026-12-20 14:05
labels:
- backlog
- terrain
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the roadmap spec §5 Backlog.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Add new island/terrain kinds to the generator (complements Piece 7's Generate panel)
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->
- Replaced the 4 legacy radial circular presets (`archipelago`, `twin_peaks`, `atoll`, `fortress_mesa`) with 5 non-circular organic landforms (`shattered_archipelago`, `fjord_strait`, `alpine_ridge`, `canyon_mesa`, `peninsula_bay`) built with 2D domain warping, ridged multifractal spines, and curved channel/canyon polylines.
- Added recognizable country-shaped voxel maps for all 25 real roster nations (single country + 2–4 country mix-and-match `islands` and `joined` layouts + `Match Team Countries` with homeland spawns) backed by a linear-time scanline + exact 2D Euclidean Distance Transform rasterizer and geography-inspired regional relief.
- Integrated via a shared pure-DOM `MapSelectorControl` across Local Match Setup, Online Multiplayer Lobby (zero-upload deterministic sync), and the Level Editor's `234px` Generate panel with `Ctrl+Z` undo.
<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Completed on branch `feat/country-and-organic-maps` with full unit, integration, and live 3D browser verification across Setup, Online Multiplayer, and Level Editor.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
