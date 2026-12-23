# Play polish: fog outlines, fair CPU, chute, compass, zoom, smaller balls (short design)

Date: 2026-12-22. Branch `feat/play-polish` from main e1816a6. Revised after the plan review.

## Why

The owner played a match and wants six changes to the 3D game. They come before the planned 2D side-view mode.

## What (agreed in conversation)

1. **Terrain shapes under fog.**
   - Unexplored areas keep the dark mist, but terrain there is drawn with its shape (light and shadow) in the mist colour, so islands and cliffs are visible.
   - **Only terrain** (owner's choice). Ground colour, balls, crates and effects stay hidden. Water stays flat mist.
   - Explored-but-not-in-view is unchanged.
   - **Forts Mode keeps today's flat mist** (owner's choice, 1A). Fort buildings are built from the same rock and sand blocks as the ground, so outlines would show enemy bases. Masking them would leave building-shaped patches.
   - In matches with outlines, craters and tunnels made in unexplored areas show as they happen. That already happens in explored-but-not-visible areas.
2. **Slower glide chute.**
   - The chute's speed cap goes from 4.5 to 2.5 blocks a second.
   - Gravity is applied before the cap each frame, so the real descent goes from about 5 to about 3 blocks a second.
   - Steering, wind drift and auto-deploy are unchanged.
3. **Fair CPU.** The CPU plans from what a player on its team could see:
   - its own balls;
   - enemies in view now;
   - enemies where it last saw them (the game's existing per-team memory, up to 3 minutes);
   - mines and crates in view now (the same rule the renderer uses for players).

   Positions of other enemies, mines and crates are unknown to it. *That* enemies exist is known, as the team panel shows players. So the CPU still acts (scouts, radar, freeze) when it sees no one. Terrain stays known, which is fair now that players see terrain outlines. With fog off, nothing changes.
4. **Wind compass turns with the view.**
   - The top of the dial is the direction the camera looks: the ball's aim in FPS Aim, the screen in Tabletop.
   - The arrow shows the wind relative to that view.
   - The "N" mark moves around the ring.
   - The text keeps the strength and compass label.
5. **Closer default zoom.** Matches open with the Tabletop camera 24 blocks from the ball instead of 72, matching the owner's screenshot. Zooming out still reaches the same maximum.
6. **Balls 25% smaller.**
   - The size the game uses for hits, movement and heights shrinks to 0.75×: radius 1.2 → 0.9, with each nation's capsule scaled the same.
   - The drawn ball, its hat, ring and indicator shrink with it.
   - Terrain, blasts, weapons and graves keep their size, so the world looks bigger around the balls.
   - Effects on play:
     - direct hits get harder;
     - splash is relatively stronger;
     - balls still climb one-block steps;
     - balls now fit through two-block-high gaps.
   - **The drowning line stays where it was above a ball's feet** (owner's choice, 2A), so the maps' shallows play as before. A ball drowns when `pos.y − UNIT_COLLISION_RADIUS + 1.2 < waterLevel`.

## Approaches

- **Fog.** Shade unexplored terrain by face direction in the terrain material's fog code, switched by a uniform that is off in Forts Mode.
  - Rejected: a separate outline render pass, which costs more on weak machines.
  - Rejected: masking fort buildings, which leaves revealing patches.
- **Fair CPU.** One filtered view of the match, built where the CPU starts each tick, that every read goes through.
  - Rejected: patching each of the ~30 places that read balls, because it is easy to miss one.
- **Smaller balls.** One scale constant applied at the source (the collision radius and the unit's capsule, set when a unit is created), plus one scale on the drawn ball.
  - Rejected: a drawn-only shrink, because balls would hover.
  - Rejected: bigger maps, which cost performance without changing proportions.

## Decided by Claude (owner may override)

- **Girders and bridges.** Players place them as ordinary rock blocks, so their outlines show under fog like terrain.
- **Fog shading values.**
  - Unexplored terrain colour = mist × (0.7 + 0.9 × face shade).
  - Face shade = 1.0 for tops, 0.6 for ±X sides, 0.45 for ±Z sides, from the world-space normal.
  - At these values tops are 1.6× the mist and sides 1.1–1.24×.
  - The browser check confirms unexplored terrain reads darker than explored ground and clearly lighter than unexplored water. If not, it tunes those two numbers.
  - Water and underwater materials are untouched.
- **Ghost enemies.** A remembered enemy appears at its last-seen spot, never frozen or poisoned. No HP is tracked for it, because every CPU read of HP is already limited to visible enemies.
- **Minimum zoom.** It goes from 22 to 16, scaled with the ball. The editor's own minimum (14) is unchanged.
- **Default zoom distance.** 24 is the camera distance from the screenshot (the ball filled about 15% of the screen height there; 5% at 72). The smaller balls look about 25% smaller than in the screenshot at that distance, by design.
- **Compass heading.** It comes from the camera's existing heading (`getCameraYaw`), which is right in every camera mode and already holds steady when looking straight down.
- **Compass text.** It shows the strength and compass label ("49% N") without its arrow glyph, which would disagree with a turning dial.
- **Compass animation.** The dial's arrow no longer animates its turning, so it follows the view without lag or spinning the long way round.
- **Ball model.** Offsets inside it keep their model-space values, and the drawn ball is scaled by 0.75. The gap between the active diamond and the nameplate is kept in world units, so they don't overlap.
- **FPS eye height.** It stays 0.35 above the ball's centre, which is still inside the smaller ball.

## Left to the builder

- How each CPU code path is routed through the filtered view. The rule: every read of units, mines or crates while the CPU plans goes through the view, except the checks for whether enemies exist.
- Which existing tests encoded the old ball size. Update them to read the constants.

## Non-goals

- The 2D side-view mode, which is next.
- Ball cosmetics, which the owner parked.
- Fog outlines for buildings, which the owner chose against.
