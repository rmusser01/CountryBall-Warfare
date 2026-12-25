# Side View maps in the editor (TASK-31 part B)

Date: 2026-12-24. Branch `feat/strip-maps` from main c3b0f94.
Follows "Piece 4" of `2026-12-23-side-view-and-rope-design.md`; this document is the authority for part B.

## Why

The owner builds their own maps in the Level Editor. Side View matches can only be played on generated
strips. This lets them make, save and play their own side-view maps.

## Goals

1. In the editor: generate a side-view map, draw on it, save it, export and import it, play it.
2. In setup (local, LAN and online): a Side View match can use a saved side-view map.
3. Saved objects work on side-view maps, stamped flat (owner's choice).

Backlog: TASK-31 acceptance criteria #2 and #3. #4 (older saved maps still load) must stay true.
Already done earlier: steel in the palette, and the Roll button for 3D maps.

## Non-goals

- Turning a 3D map into a side-view one, or back.
- Forts Mode on side-view maps.
- New strip styles, or any change to the three generators.
- The rope reach toggle.

## Anti-goals

- Changing how 3D editing or 3D saved maps behave.
- A saved map that an older build loads wrongly without saying so.

## Approaches

- **A, the same editor with a side-on camera (chosen).** A side-view map is the grid the match already
  uses (`VoxelGrid` with `strip: true`, every depth slice identical), so mirror and undo already work
  on it, and there is one set of tools.
- **B, a separate 2D drawing screen.** Feels most like a paint program, but rebuilds every tool.
- **C, the current orbit camera on a thin strip.** Least work, but drawing an 8-deep slab from an angle
  is fiddly and does not show what the match will show.

## Editor

- **Choosing the view.** Map Settings gets **3D / Side View** above the generate controls. Switching
  replaces the map with a newly generated one of that kind, at the same size letter and biome, as one
  undoable step. Spawn pins and Fort markers are cleared (undo brings them back).
- **Camera.** The match's side camera and look. Pan with WASD or middle / Shift drag, zoom with the wheel.
  No orbit and no fly mode.
- **Pointer.** The brush and tools work at the point of the pointer on the strip's middle plane, **in empty
  sky too**, like drawing a picture. (3D editing still needs a surface to aim at.)
- **Tools.** Add, Carve, Paint, Raise, Flatten, Box, Spawn, Objects, plus materials and sizes. Hidden:
  Tunnel (Carve does the same here) and the Fort tools, Fort starter and Playtest Forts.
- **Box.** Drag a rectangle corner to corner in the picture; it fills the strip's depth. Hollow draws the
  outline only. There is no Height setting. (The 3D drag, a footprint on flat ground raised by Height, is
  seen edge-on from the side.)
- **Raise and Flatten** work on the ground under the pointer, not on the highest block in the column, so
  they work on a cave floor. Flatten removes only what stands on that ground, up to the next air gap: roofs,
  arches and floating rocks stay.
- **Generate.** The three styles (spires, construction site, cavern), Roll and Surprise.
- **Start Over.** Flat Island gives level ground with sea at both ends; Blank Ocean gives sea only.
- **Sizes.** Small, medium and large are the strip sizes (192×72, 256×80, 352×96, 8 deep). Changing size
  keeps the middle of the picture and stays a side-view map. (Today it turns a strip into a 3D map.)
- **Mirror** and the water level slider work as they do now.
- **Play Map** starts a Side View match on the map.

## Saved objects

- Stamping on a side-view map presses the object flat: each column-and-height takes the block nearest the
  camera, and the grid fills the strip's depth with it. Turn and flip still work, so the player picks which
  side of an object shows. The preview under the pointer shows the flat shape.
- Saving an object from a side-view map: drag a rectangle as for Box; what is inside it is saved, as a slab
  as deep as the strip.

## Saved maps

- A side-view map is marked `view: 'side'` and saved as **version 3**; its `mapSize` letter means the strip
  size. 3D maps are still written as version 2, so older builds keep reading them. An older build refuses a
  version 3 file as unsupported instead of misreading it.
- Versions 1 and 2 load as 3D maps, as today.
- The draft autosave, export / import and the server's shared library carry side-view maps the same way.
- Map lists mark side-view maps as such.

## Playing one

- **Setup.** In Side View the custom maps list offers "Generated strip" and the saved side-view maps. Other
  modes list only 3D maps. Changing mode drops a selected map that does not fit.
- **The match** uses the saved blocks, water level and spawn pins. Balls without a pin spawn as they do on
  generated strips. The saved size wins over the size pills, and the style choice does not apply.
- **Online.** The server accepts a side-view map in Side View and refuses a map of the wrong kind. It
  already sends the whole strip to clients at match start.

## Decided by Claude (owner may override)

Everything above except "stamp them flat" and what Piece 4 had already settled; in particular drawing in
empty sky, how Box, Raise and Flatten behave, hiding Tunnel, version 3 only for side-view maps, and switching view replacing the map.

## Left to the builder

Layout of the new controls, how the list marks a side-view map, and how the flat preview is drawn.
