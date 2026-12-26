# Level editor: Move tool (design)

Date: 2026-12-25. Follows the editor controls piece (PR 71).

## Why

Placing a box or an object in the wrong spot today means undoing it (and everything after it) and building it again. The owner wants to move something already placed.

## Approaches

- **A, a Move tool (chosen by the owner).** Drag around something, it lifts, click to drop it. Works on anything on the map, however old. Costs: hillside inside the rectangle comes along, and something sunk into a hill leaves a notch.
- **B, adjust only the last thing placed.** Puts the ground underneath back exactly, but cannot touch anything older.
- **Remembering every placed thing in the map** was dropped: it changes the map format, and digging into a "house" would make the record wrong.

## How it works

A new tool button, **Move**, hotkey `G`, in 3D and Side View maps. It works in the orbit view; picking it in Fly view switches back, as Box does.

1. **Drag a rectangle** around the thing, exactly like New object. The preview shows what will be lifted.
   - 3D: every solid block in the rectangle, from the level the drag started on up. The ground below that level stays.
   - Side View: every solid block in the rectangle drawn on the picture, top and bottom included.
2. **It lifts.** A see-through copy follows the pointer, and an outline marks the old spot. `R` turns it a quarter, `T` flips it. The pointer reaches through the blocks being moved, so a thing can move by one block without landing on its own roof.
3. **Click to drop.** The old spot becomes air and the blocks land at the new one, as one undo step. The tool is then ready for the next rectangle.

`Esc` or a short right click cancels. **The map is not changed until the drop**, so a cancel, a tool switch or an autosave while carrying loses nothing.

The help line says `Left drag: around what to move`, then `Left: drop · R: turn · T: flip · Esc: cancel` while carrying.

## Details (designer's calls)

- Dropping follows stamping: blocks replace what they overlap, never bedrock; empty spaces dig nothing; parts outside the map are cut off (undo brings them back).
- The new spot may overlap the old one.
- In Side View a carried thing flips (`T`) but does not turn: a quarter turn would leave one column of blocks of it. The help line leaves `R` out there. (Found while building.)
- Dropping it where it was changes nothing and adds no undo step.
- Same limits as saved objects: 64 × 64 blocks across, 200 KB. A moved thing is not added to the saved objects.
- Spawn pins and fort markers stay where they are.
- Undo, redo and anything that replaces the whole map (template, resize, mirror) end the carry.

## Not in this piece

- Leaving terrain behind by block type: the ready-made pieces use rock and grass too.
- Copying (New object does that), resizing, nudging with keys, moving pins along with a building.

## Checks

- Tests: lift and drop in 3D and Side View; ground below stays; overlapping move; turn and flip; one undo and redo; cancel leaves the map unchanged; undo while carrying ends it; aiming through the lifted blocks; key and help line.
- `npm test`, `npm run build`, and a try in a real browser on a 3D map and a Side View map.

## Left to the builder

Names, how the carry is stored, and how the outline is drawn (the Box preview will do).
