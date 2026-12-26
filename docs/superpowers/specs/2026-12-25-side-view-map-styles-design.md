# Four more Side View map styles, one of them indoors

Date: 2026-12-25. Branch `feat/map-styles`, built on `feat/underwater` (PR #88), which changes the same generator.

## Why

The owner wants 2D matches that play differently from each other, taking the map types in a Steam guide to good
Worms W.M.D seeds as the pattern (single island, multiple islands, caverns, fort like, best for Shopper). Our
styles all make one island with gentle slopes. The layouts are our own; no Worms map is copied.

## Decided by the owner

- New random styles, not a set of fixed maps: every match draws a fresh map.
- There must be cave ("inside") maps where air strikes and the like cannot be used.

## The styles

| Id | Name | Shape |
|----|------|-------|
| `stacks` | Sea stacks | One low island with 3 (small) to 5 (large) top-heavy pillars of different heights, each with side ledges |
| `islands` | Split islands | 2 to 4 islands of different heights, open water between them |
| `grotto` | Grotto | Closed rock walls and roof, a cave floor with a pool, and a broken upper deck |
| `twin_forts` | Twin forts | Two mirrored bases with rooms, stairs and windows, facing each other over water |

All four work in every size, biome and sea depth, with 24 good starting spots, and are offered in setup, in online
lobbies and in the editor. Random includes them, so an old seed played on Random can give a different map.

## Inside maps

- A side view map is **inside** when its whole top row is solid. The Grotto's outer shell (top row and both end
  columns) is bedrock, which nothing breaks, so an inside map stays inside for the whole match.
- The rule reads the map, not the style name, so a Grotto edited and saved in the editor is still inside.
- Weapons that need open sky are out of every arsenal and every crate, whatever the ammo rules say: Airstrike,
  Napalm Strike, Poland Rocket, Meteor Barrage, Orbital Laser, Marble Obelisk, 500KG Bomb.
- Balls start on the cave floors, and crates come down from the roof.
- The weapon panel says why such a weapon is missing; setup and the lobby say it when Grotto is picked.

## Practice range

It keeps the three styles it had, so a saved range is the same ground as before, its targets stand on level land,
and every weapon still works there.

## Non-goals

Fixed maps; 3D styles; inside maps drawn from nothing in the editor (its tools stop two rows below the top, so
start from a rolled Grotto); changing the four existing styles.

## Approaches

- **Draw each style as a picture of solid cells, then colour it (chosen).** Caps, decks and rooms need rock over
  air, which the present one-height-per-column profile cannot say.
- Add the shapes as more stamped structures on the present island. Less code, but the land stays one gentle island.
- Fixed hand-made maps. Turned down by the owner.
- For the sky rule: a match setting instead of reading the map. One more thing to send, save and forget to set.
