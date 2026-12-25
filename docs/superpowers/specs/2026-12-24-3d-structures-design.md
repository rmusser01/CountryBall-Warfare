# Structures in 3D maps (TASK-31, part A)

Builds on "Piece 4" of `2026-12-23-side-view-and-rope-design.md`, which decided the shapes and which maps get them.
Approved by the owner 2026-12-24.

## Intent
Every generated 3D map gets a few tall things to shoot around and, once the rope lands, to swing from.

## Goals
- Spires, arches, overhangs, floating rocks and girder frames on every generated 3D map: Quick Play,
  the five landforms, country maps, Forts arenas and the editor's random maps.
- **A few landmarks**: about 6 on a Small map, up to about 12 on a Large one.
- Spires and floating rocks are round; arches and overhangs are a few blocks thick; girder towers,
  cranes, scaffolds and bridges are open steel frames. All come from the Side View shape profiles.
- Balls, crates and disasters never start on a structure. Forts keeps, build slots, spawn anchors and the
  walkways between slots stay clear.
- The same seed gives the same terrain as before, plus the structures, on every machine.

## Non-goals
- Strip maps in the editor and Side View picking them (part B, later).
- A switch to turn structures off.
- Changing saved custom maps or their format.

## Approaches
- **Revolve or extrude the existing 2D profiles (chosen; decided in the programme design).** One set of
  shapes for both views.
- New hand-made 3D shapes: nicer, but a second set to keep.

## Known limit
The list of structure columns is not saved in `.cbmap` files. In an editor random map that is saved and
played again, a ball with no spawn pin can start on top of a structure.
