---
id: TASK-8
title: 'Fire and gas visual edge cases'
status: Done
created_date: 2026-12-20 10:22
labels:
- piece-8
- fire
- visuals
priority: low
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Known limits from PR #6 (particle fire & gas).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Draw flames on the lip when an ember sits next to a drop of 4+ blocks (today up to ~1/3 of the burn area shows no flame)
- [x] #2 Flames sit 1.2 (not ~0.9) from walls 2+ blocks high
- [x] #3 Gas haze no longer pokes past the shell (≤0.26 for ~1 s) after drift stops
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:IMPLEMENTATION_NOTES:BEGIN -->

<!-- SECTION:IMPLEMENTATION_NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piece 8a. Lip flames over drops of 3+ blocks at the perch block's top (or the water surface); the ball rest scan starts at topBlockY+1, so flames sit 1.2 from 2+-high walls; gas puffs drift only for their cloud's remaining life, never backwards.
<!-- SECTION:FINAL_SUMMARY:END -->

## Definition of Done
<!-- DOD:BEGIN -->
<!-- DOD:END -->
