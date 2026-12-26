# 2D map layouts and the map check: implementation plan

**Goal:** 18 new layouts for the eight Side View styles, picked by the seed, and a check that redraws poor maps.

**Architecture:** `StripShapes.ts` keeps today's picture styles and the drawing helpers. A new `StripLayouts.ts` holds the
new layouts and the table of all of them. `generateStrip` picks a layout, draws, checks, and redraws up to 6 times.

> Changed after building: the layouts became named maps (`STRIP_MAPS` in `core/Types.ts`), so there is no
> `LAYOUTS`, `pickLayout` or `layout` option, only named maps are checked, and no recorded match changes.

**Spec:** `docs/superpowers/specs/2026-12-25-map-layouts-design.md`, Part 1. Built in the owner's session (native).

## Constraints

- Layout 0 without the check is today's map, block for block (hashes taken before the first change).
- The practice range uses layout 0 without the check. The spawn finder does not change.
- Every layout: all sizes, biomes and seas; 24 starts; steps of 2 at most on the main ground; no roof except Grotto.
- A large map, redraws included, in under 100 ms.

## Tasks

1. **Table and pick.** `LAYOUTS: Record<StripStyleId, (Draw | null)[]>` (`null`: today's height profile),
   `pickLayout(style, seed): number`; `StripOptions.layout?: number`, `StripOptions.check?: boolean`. Tests: layout 0
   hashes unchanged; the pick is even and stable; the practice range asks for layout 0, unchecked.
2. **The check.** `StripCheck.ts`: `stripFaults(grid, bare, waterLevel, seed): number`, 0 for a pass: 24 starts spread over
   half the width, at most 6 on ledges under 10 columns, no level stretch over a fifth of the width. Tests: a
   hand-made flat slab, a map of ledges and a one-corner map each fail; every layout passes 3 of 4 first draws.
3. **Layouts**, one style at a time, each looked at as a picture for all sizes.
4. **Tests over every layout:** sound map, starts, seas, rope anchors, mirrored forts with a walk from cellar to roof,
   closed Grottos, reef under water.
5. **Play:** a computer match on each layout; a look at each in the game; re-record `side` and `side-plain` only.

## Review focus

- Two players online, or preview and match, draw different maps: same seed, same options, same bytes.
- A ball stuck in a pocket: every start piece is 10 wide or has a rope hold.
- A saved Grotto of a new layout stays an inside map after resizing in the editor.
- The practice range changes under a saved seed.
- Deep and random seas on layouts with thin gaps.
