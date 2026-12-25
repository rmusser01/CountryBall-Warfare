# Level editor: saved objects and map mirroring

## Why

The editor can now build a house block by block (see `2026-12-24-block-building-design.md`), but a city, a suburb or a fort needs many of them. The owner wants to "create an object to then place out repeatedly". Fort battles also need both sides to get the same ground.

This is the second of three pieces. The third is a ready-made library in the same object format.

## Goals

- Save anything built in the editor as a named object.
- Stamp copies of it, turned or flipped, on any map.
- Copy one half of a map onto the other with one button.

## Not in this piece

- Sharing objects through the server, or exporting and importing them.
- The ready-made library.
- Live mirroring while building, or mirroring front to back.
- Objects that follow slopes. A stamped object keeps its own flat bottom.
- Spawn pins or fort markers inside objects. Objects are blocks only.
- Any change to the map format or to matches. A stamped or mirrored map is ordinary blocks.

## Approaches

**Objects.** Keep each object as a small block of voxels with a name. The alternative, recording the build steps and replaying them, would be harder to turn and flip and would break when a tool changes. Voxels it is.

**Map mirror.** (A) one button that copies one half onto the other; (B) a switch that mirrors every edit as you make it. B feels nicer but every tool writes blocks its own way, so it is more code and more places for bugs. **The owner picked A.**

## Saved objects

A new tool, **Objects** (hotkey `O`), in the left rail. It works in the orbit view; picking it in Fly view switches back, as Box does. Its panel lists the saved objects and has a **New object** button.

### Saving

1. Press **New object**, then drag a rectangle on the ground beside what you built (like a Box drag). A preview shows the volume being captured.
2. Release. Every solid block inside the rectangle, **from the level the drag started on up to the highest block**, is saved. There is no height to set. Ground below that level is left out; a hill rising above it inside the rectangle is included.
3. It is saved at once as "Object 1", "Object 2", …; the name can be edited in the list.

`Esc` or right-click cancels. A rectangle with nothing solid in it saves nothing and says so.

Limits: at most 64 × 64 blocks across, and 200 KB once encoded. Over either, nothing is saved and a message says why.

### Placing

- Pick an object in the list. A see-through preview of its real shape follows the pointer, centred on the pointed block, with its bottom on it.
- `R` turns it a quarter turn. `T` flips it left to right. Both also have buttons in the panel.
- A short left click stamps it. It stays selected, so keep clicking. Dragging moves the camera, as with the Fort tools.
- The object's blocks replace whatever they overlap (never bedrock). Its empty spaces leave the map as it is, so stamping never digs.
- Parts outside the map or above the ceiling are cut off.
- One click is one undo step.
- Blocks are stamped exactly as saved (no auto-grass).

### Keeping

Objects are stored in this browser and are available on every map. Delete needs a second click to confirm. If browser storage is full, the save says so and keeps what was already there. The stored format carries a version number; the ready-made library will use the same format.

## Mirror map

A **Mirror map** button in Map Settings (orbit view).

1. Press it. A line appears down the middle of the map, splitting it left and right.
2. Point at a half: the **other** half is highlighted as the part that will be replaced.
3. Click the half to keep. `Esc`, right-click or pressing the button again cancels.

The kept half is copied, mirrored, over the other: blocks, spawn pins, and fort Keeps, slots and bridges. Copied pins and markers switch sides with the same team pairing Fort "Mirror X" uses (1↔2, 3↔4); those on the replaced half are removed first. Water level, biome and size stay. One undo restores the map as it was.

The split runs across the same axis as Fort "Mirror X".

### Fort markers and limits (designer's calls)

The mirror checks everything before changing anything. If it cannot give a valid result, it changes nothing and says why:

- the kept half holds the Keeps of both teams in a pair, so copying would give a team two Keeps;
- a Keep or a team-owned slot sits so close to the middle that it would overlap its own copy;
- the result would exceed the existing limits on spawn pins or Fort slots.

A neutral slot close to the middle, on the kept half, is one shared slot and is not copied (as Fort "Mirror X" treats it).

Bridges: links wholly on the kept half are kept and copied. A link that crosses the middle is joined to the copy that lands where its far end was; if there is none, it is dropped. Links wholly on the replaced half go with it.

## Constraints

- `src/sim/` imports neither three.js nor the DOM.
- The preview and a stamp must stay usable with the largest allowed object.

## Left to the builder

File layout, how the preview is drawn, the object encoding, and the panel's styling.
