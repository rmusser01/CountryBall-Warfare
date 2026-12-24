# Map maker fixes (design)

Date: 2026-12-24. Branch `feat/map-maker-fixes` from main a8d0e04. Approved by the owner in chat.

## Why

A hands-on try of the map maker found four things that get in the way of building. These come first. One-click shapes (hill, island, spire, arch, floating rock, girder tower) and a terrain mirror are the next piece, with their own design.

## Goals

1. **See the whole map.** Opening the map maker, generating or loading a new map, and pressing H in orbit view pull the camera back far enough to show the whole board, keeping the current viewing angle. Returning from a playtest keeps the view you left. Fly mode does not change.
2. **Pins go where you click.** With the Spawn tool, clicking the side of a block places the pin on the first spot above it, in that column, that is a valid spawn (solid floor, 3 air blocks, dry, in bounds). Clicking a floor, including inside a cave, works as before. Underwater and too-close pins are still refused, and clicking an existing pin still removes it.
3. **Pins you can find.** Pin flags grow as the camera zooms out, so they stay readable over the whole board. The pin list moves to the left rail, under "Spawn Team", and shows while the Spawn tool is picked.
4. **No gaps when dragging.** A brush drag also applies at points between two mouse positions. Raise is unchanged (it builds while held).

## Non-goals

Shape stamps, terrain mirror, Side View maps, Forts tools, playtest options, saved map format.

## Approaches

- **Camera:** angled whole-map view (chosen) or straight top-down. Top-down hides cliffs and caves.
- **Pins:** snap up to a valid spot (chosen) or a clearer error message. A message still leaves you hunting for a flat spot.
- **Pin list:** left rail (chosen; it is empty below Spawn Team) or a collapsible section in the right panel.
- **Gaps:** fill in between pointer positions on screen (chosen), so every point uses the normal ground hit, or join dabs in world space, which would cut through air between hills.

## Checks

A test for each fix where the logic can be tested, `npm run typecheck`, `npm test`, `npm run build`, and a hands-on check in the browser. One branch, one PR.
