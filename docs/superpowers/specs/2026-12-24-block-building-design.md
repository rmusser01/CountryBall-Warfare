# Map maker: block building (design)

Date: 2026-12-24. Branch `feat/block-building` from main f2148bb.

## Why

The owner wants to build real places in the map maker (a city with skyscrapers, a valley with suburbs, a fort). Today the brush mostly drops rounded clumps, and there are no building materials.

This is the first of three pieces, in this order:

1. **Block building** (this document).
2. **Your own objects:** select what you built, save it, place copies. Includes mirroring.
3. **A ready-made library**, in the same format as saved objects: buildings, fort pieces, hills, arches and so on.

## Approaches

- **A, brush only.** Sizes counted in blocks. Least to build and learn; a skyscraper still takes many clicks.
- **B, brush plus a Box tool (chosen by the owner).** A, plus dragging out floors and walls. Costs one new tool and its preview. Chosen because towers, suburbs and forts are mostly walls and floors.
- **C, block by block in Fly view.** Good for detail, slow for a city, and Fly view already does much of it.

## Brush sizes, counted in blocks

- The slider is labelled **Size** and runs from **1 to 20 blocks across**. The default is 6, which matches today's default brush. `[` and `]` step by 1.
- **Size 1 is exactly one block** for Add, Carve and Paint.
- With the **cube** shape, Add and Carve change exactly Size × Size × Size blocks, lined up with the grid. Add sits flush on the face you clicked; Carve goes straight into it.
- **Dragging the cube brush stays on the plane of the first click**, so it lays or removes one flat layer instead of climbing or diving.
- Sphere and cylinder behave as today at the matching size.
- Tools that need a minimum footprint (tunnel, raise, flatten) keep it at small sizes.

## Box tool

- A new tool button, hotkey **B**.
- **Press** on a surface: the empty block next to that face is the first corner. **Drag** to the opposite corner on the same level. **Release** to fill.
- **Height** slider, 1 to 40 blocks, building upward from that level. 1 is a floor.
- **Hollow** switch: on fills only the four walls (no floor or roof), off fills solid.
- While dragging, a see-through preview shows the box with its size (for example `12 × 8 × 10`). `Esc` or right-click cancels.
- The box fills with the selected material and replaces whatever blocks it overlaps. It keeps to the same editable area as the brush, and never touches bedrock. The part outside is cut off.
- One box is **one undo step**.
- To cut doors and windows, use Carve or Paint at Size 1. The Box tool only adds.
- The Box tool works in the orbit view. Picking it in Fly view switches back, as the Fort tools do.

## Materials

- Four new ones: **brick, concrete, glass, wood**.
- **Steel** joins the palette too. The game already has it, and it keeps its current rules.
- In a match the four new materials **behave like rock** in every way (blasts, charring at a crater's rim, fire, loose specks).
- Glass is a solid pale blue, not see-through.
- One colour each across all biomes.
- Pick-block, `Q`/`E` cycling and the Fly view handle them like any other material.

## Saved maps and online play

- Older saved maps load unchanged.
- The saved-map version goes up by one, so a copy of the game without these materials refuses a new map with a version message instead of calling it damaged.
- Online matches on a custom map carry the new materials.

## Not in this piece

- Saved objects, the library and mirroring.
- See-through glass, burning wood, slopes, stairs or half blocks.
- Automatic structures in generated maps (TASK-31).

It must not make today's terrain sculpting harder: the sphere brush stays the default, and existing maps look the same.

## Left to the builder

Exact colours, the preview's look, and where the Height and Hollow controls sit.
