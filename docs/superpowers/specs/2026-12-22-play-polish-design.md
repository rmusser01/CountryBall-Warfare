# Play polish: fog outlines, fair CPU, chute, compass, zoom, smaller balls (short design)

Date: 2026-12-22. Branch `feat/play-polish` from main e1816a6.

## Why

The owner played a match and wants six changes to the 3D game. These come before the planned 2D side-view mode.

## What (agreed in conversation)

1. **Terrain shapes under fog.**
   - Unexplored areas keep the dark mist, but terrain there is drawn with its shape (light and shadow) in the mist colour, so islands and cliffs are visible.
   - Only terrain, by the owner's choice. Ground colour, balls, fort buildings, crates and effects stay hidden. Water stays flat mist.
   - Explored-but-not-in-view is unchanged.
2. **Slower glide chute.** The chute's top fall speed goes from 4.5 to 2.5 blocks a second. Steering, wind drift and auto-deploy are unchanged.
3. **Fair CPU.**
   - The CPU plans from what a player on its team could see:
     - its own balls;
     - enemies in view now;
     - enemies where it last saw them (the game's existing per-team memory, up to 3 minutes), with the HP they had then;
     - mines and crates in view now (the same rule the renderer uses for players).
   - Never-seen hidden enemies, mines and crates don't exist for it.
   - Terrain stays known, which is fair now that players see terrain outlines.
   - With fog off, nothing changes.
4. **Wind compass turns with the view.**
   - The top of the dial is the direction the camera looks: the ball's aim in FPS Aim, the screen in Tabletop.
   - The arrow shows the wind relative to that view.
   - The "N" mark moves around the ring.
   - The text keeps the strength and compass direction.
5. **Closer default zoom.** Matches open with the Tabletop camera 24 blocks from the ball instead of 72, matching the owner's screenshot. Zooming out still reaches the same maximum.
6. **Balls 25% smaller.**
   - The size the game uses for hits, movement and heights shrinks to 0.75×: radius 1.2 → 0.9, with each nation's capsule scaled the same.
   - The drawn ball, its hat, ring and indicator shrink with it.
   - Everything else (terrain, blasts, weapons) keeps its size, so the world looks bigger around the balls.
   - Effects on play:
     - direct hits get harder;
     - splash is relatively stronger;
     - balls still climb one-block steps.

## Approaches

- **Fog.** Shade unexplored terrain by face direction in the terrain material's fog code.
  - Rejected: a separate outline render pass. It costs more on weak machines and adds nothing.
- **Fair CPU.** One filtered view of the match, built where the CPU starts each tick, that every read goes through.
  - Rejected: patching each of the ~30 places that read balls. It is too easy to miss one.
- **Smaller balls.** One scale constant applied at the source (the collision radius and the unit's capsule, set when a unit is created), plus one scale on the drawn ball.
  - Rejected: a drawn-only shrink, because balls would hover.
  - Rejected: bigger maps, which cost performance without changing proportions.

## Decided by Claude (owner may override)

- **Girders and bridges.** Players place them as ordinary rock blocks, so their outlines show under fog like terrain. Hiding them would mean tracking who placed every block.
- **Fog shading values.** Unexplored terrain colour = mist × (1 + 1.6 × face shade). Face shade = 1.0 for tops, 0.6 for ±X sides, 0.45 for ±Z sides, from the world-space normal. Water and underwater materials are untouched.
- **Ghost HP.** A remembered enemy carries the HP it had when last seen. The fog memory records HP alongside position.
- **Minimum zoom.** It goes from 22 to 16, scaled with the ball, so you can still zoom as close relative to a ball as before. The editor's own minimum (14) is unchanged.
- **Default zoom distance.** 24 is the camera distance from the screenshot (the ball filled about 15% of the screen height there; 5% at 72). The smaller balls will look about 25% smaller than in the screenshot at that distance, by design.
- **Compass heading.** Taken from the rendered camera's world direction, so it is right in every camera mode without per-mode code.
- **Compass text.** The wind text shows the strength and compass label ("49% N") without its arrow glyph, which would disagree with a turning dial.
- **FPS eye height.** It stays 0.35 above the ball's centre, which is still inside the smaller ball.
- **Hard-coded offsets inside the ball model** (the hat, ring and indicator heights) keep their model-space values. The whole drawn ball is scaled by 0.75.

## Left to the builder

- How each CPU code path is routed through the filtered view, given one rule: every read of units, mines or crates while the CPU plans goes through the view.
- Which existing tests encoded the old ball size; update them to read the constants.

## Non-goals

- The 2D side-view mode. It is next, after this piece.
- Ball cosmetics, which the owner parked.
- Fog outlines for buildings, which the owner chose against.
