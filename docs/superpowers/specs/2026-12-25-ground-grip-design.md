# Ground grip: ice, oil and sand

Status: approved by the owner on 2026-12-25, built the same day. Branch `feat/ground-grip`, one pull request.

## Why

The owner asked for terrain types to resist movement differently, and for ice, oil and sand. Today the ground type is only a colour: every block gives the same walking speed and the same slide after a hit.

This is the first of three pieces:

1. **Grip** (this document).
2. **Shoes** (running, ice, water, climbing). Ice shoes need the ice from this piece.
3. **Toughness** (how well each ground stands up to explosions).

## Approaches

- **A. Each block type has its own grip.** The block under the ball decides. Ice and oil are ordinary blocks, so digging, the map maker, saving and online play work as they do for the other blocks. Oil is a solid dark block, not a puddle. **Picked by the owner on 2026-12-25.**
- **B. A thin coating on top of any block.** Looks more like a spill, but needs a second map layer to save, send online, draw and clear when craters open, for nearly the same play.

## Design

### Numbers

| Ground | Walking speed | Time to 90% speed | Slide after letting go | Skid grip in 3D | Skid grip in Side View |
|---|---|---|---|---|---|
| Everything else | 9.5 blocks/s (as now) | 0.12 s | 0.6 blocks | x1 (as now) | x1 (as now) |
| Sand | x0.75 | 0.12 s | under 0.5 | x1.6 | x1.6 |
| Ice | x1 | 0.45 s | 3.1 blocks | x0.35 | x0.5 |
| Oil | x1 | 0.75 s | 6.2 blocks | x0.15 | x0.25 |

A bazooka rocket landing 2.2 blocks from a ball, on endless flat ground of one type, throws it:

| Ground | 3D | Side View |
|---|---|---|
| Everything else | 9.5 blocks | 22 |
| Sand | 8.8 | 19 |
| Ice | 12.9 | 31 |
| Oil | 20 | 48 |

- These are measured in a throwaway copy of the game. Most of a throw is in the air, which grip doesn't touch, so sand shortens it only a little.
- Real patches are usually 4 to 8 blocks across, so a ball often slides off one before it has gone this far.
- Side View has gentler numbers because balls already skid much further there.
- All of these live in one table, so a playtest can change them in one place.

### How a ball behaves

- The block under the ball's centre sets the grip, on every tick, for walking and for skidding after a hit.
- Past the lip of a drop, where nothing is under the centre, the block the ball still rests on sets it. So ice and oil carry a ball over a cliff. (Added after the review; before, every ledge of 2 or more blocks stopped a slide.)
- When a turn runs out while the ball is sliding on ice or oil, the turn waits for it to stop, so a fall counts in that turn. (Added after the review.)
- Standing still never starts a slide, on any slope.
- After a hit, ice carries a ball to the bottom of a 1-in-2 slope, and oil to the bottom of a 1-in-4 slope.
- Jumping, flying, the rope and fall damage don't change.
- A ball can still charge and fire while it slides.

### Where the blocks appear

- **Ice:** patches in the snow on alpine maps.
- **Oil:** patches in the top layer on desert and volcanic maps, above the beach.
- **Sand:** where it is now.
- Patches cover about 17% of that ground and are one block deep. They use a noise value the generators already work out for each column.
- This covers 3D islands, country maps, Forts and Side View. Temperate maps get no ice or oil, and their terrain for a given seed doesn't change.
- Alpine, desert and volcanic maps keep their shape for a given seed. Only the top blocks change.
- The map maker gets Ice and Oil in its block list.

### Fire and craters

- Fire that touches oil burns that block to charred ground. It doesn't spread across the patch.
- The charred rim of a crater replaces ice and oil, as it does other blocks, so blasting a patch makes it safe to walk on.

### Looks

- **Ice:** pale cyan, clearly bluer than snow and lighter than glass.
- **Oil:** very dark with a violet tint. Volcanic ground is already nearly black, so plain black oil would be invisible there.
- Final colours are picked from screenshots of each map type.

### CPU players

- On ice and oil they look further ahead for water and drops, by the distance they need to stop.
- They wait until they have stopped sliding before they aim.

## What this changes for existing maps

- Sand slows walking to three quarters on maps people already have. Nearly all desert ground is sand, so desert maps play slower. Beaches slow you too.
- Forts use sand blocks as trim on some walls and towers, and those slow you as well.
- Maps saved with ice or oil can't be opened by an older version of the game.

## Not in this piece

- Shoes and toughness (the next two pieces).
- Different grip for snow, glass or steel. Wait for the owner's playtest.
- Weapons that spill oil or freeze ground, and fire spreading across oil.
- Grenades, mines, crates and animals. They move as they do now on every ground.

## Tests

- Walking: speed on sand, and stopping distance on ice and oil, against the table.
- Skidding: the bazooka throw on each ground, in 3D and Side View. The existing skid tests must pass unchanged.
- A ball standing still on an ice slope stays put.
- Fire turns oil into charred ground.
- Generators: alpine maps have ice, desert and volcanic maps have oil, temperate maps have neither, and the existing fixed-seed checks pass unchanged.
- A map with ice and oil saves and loads.
- CPU: walking on ice towards the sea, it stops on land.
- In the running game: screenshots of each map type, and a walk and a hit on each ground.

## Decided by Claude (owner may override)

- All the numbers in the tables, and the 17% patch cover.
- Which maps get ice and oil.
- Oil burns block by block, without spreading.
- Snow, glass and steel stay as they are for now.
