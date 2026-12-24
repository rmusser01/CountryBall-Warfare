# Side view, rope and structures (programme design)

Date: 2026-12-23. Branch `feat/side-view` from main 4ea4acc. Revised after the design review.

This covers four pieces built in order, one branch and PR each. Piece 1 is specified in full. Pieces 2–4 record what is decided so far, and each gets its own plan when its turn comes.

## Why

The owner wants the nostalgia of classic 2D turn-based artillery games (their reference: a gameplay video of Worms Armageddon). What they miss is the play, not the look. Of the play points discussed, the owner marked four as important:

- **Movement is half the game.** Walking, hopping onto ledges, sliding down slopes, hiding in holes, and a rope to swing across gaps. Getting to the right spot often matters more than the shot.
- **Shots you can learn.** In one plane you choose only angle and power. The same shot in the same wind lands in the same place. Grenades get banked off walls, dropped into trenches and rolled down hills, with the fuse timed to blow when they arrive.
- **Position beats damage.** Knocking someone into the sea often beats doing lots of damage. The ground, the edges and the water are weapons.
- **Damage lands when the turn settles.** Health numbers drop after everything stops moving, so you watch the outcome.

The owner also wants the rope, the bounces and the new map structures in the 3D game, not only in the side view. A true 2D engine comes later; this programme builds the side view on today's engine.

## Goals

1. A **Side View** match type, picked in setup, on thin strip-shaped maps seen from the side.
   - Left/right movement and angle-only aim.
   - Teams, turns, weapons, crates, CPU, LAN and online play all carry over.
2. **Slope-aware bounces, rolling and sliding** in both views.
   - Grenades glance off slopes at the slope's angle and roll downhill.
   - Knocked balls skid, on flat ground too, and much further down slopes.
3. **Map structures** in both views, built for roping:
   - spires and rock needles;
   - overhangs;
   - arches and caves big enough to swing through;
   - floating rocks and islets;
   - **girder frames:** open steel lattices shaped as towers, cranes, scaffolds and half-built bridges. These need a new **steel** block.
4. **Rope reach everywhere, as an option** (piece 2).
   - A setup toggle makes generated maps ensure every stretch of walkable ground has something overhead within rope reach.
   - It is not mandatory (owner). It is off by default; then the map style alone decides how much hangs overhead.
5. A **rope**, a forward **hop** and a **backflip**, in both views.
6. **Damage when the turn settles**, in both views.

## Non-goals

- A true 2D engine (later, per the owner).
- **Smaller blocks.** Today a block is one unit and a ball is about two blocks tall. Decide after the owner has played the side view.
- Forts Mode in the side view.
- **Time to run for cover after every shot.** The owner did not pick that point. Weapons that have retreat time today keep it: dynamite 5 s, mine 3 s, blowtorch and drill 2.5 s.
- Commentary lines after hits or misses.
- The CPU using the rope, and firing weapons from the rope. Both are possible follow-ups.
- Ball cosmetics (parked by the owner).

## Anti-goals

- **Recreating Worms Armageddon.**
  - No copying its art, map look, weapon names, voices, music, levels, menus or commentary.
  - The game keeps its own countryballs, weapons, art and sounds. Only genre mechanics carry over.
- **Making the 3D game worse.**
  - No drop in frame rate.
  - No slower CPU planning (today 12–28 ms per turn).
  - No broken existing maps.
- **Client/server mismatch.**
  - The server stays the authority.
  - Every new rule lives in the shared `src/sim` and runs the same on the server and in local play.

## Approaches

**Order (owner's choice: A).**
- **A, side view first (chosen).** Piece 1 is the side view, piece 2 the rope and moves, piece 3 damage timing, and piece 4 structures in 3D maps and the editor. The owner gets the side view after piece 1 and the rope after piece 2.
- **Rejected, B (rules first in 3D).** The side view comes last, and testing the rope in 3D before anything hangs overhead tells you little.
- **Rejected, C (3D maps first).** The structures are made for roping and can't be judged without the rope.

**Side view on today's engine.**
- The strip is an ordinary voxel grid that is very thin in z and **the same at every z**. In other words, the map is a 2D picture pushed through the strip's depth.
- The grid itself enforces this, so no caller can break it.
- Everything that moves is held on the strip's centre plane.
- Rejected for now: a true 2D engine (the owner's later goal).

**Slopes from neighbouring blocks.**
- Estimate the ground's angle from which blocks around the contact point are solid. This gives slope-aware bounces, rolling and sliding on today's blocks.
- Rejected for now: smaller blocks (see non-goals).

**One shared structure set.**
- One module stamps structures onto whatever ground a map maker produced. The strip maker and every 3D map maker call it.
- Structures are written as 2D profiles plus a placement, so the strip pushes them through its depth, and piece 4 can extrude or revolve them into 3D.
- Rejected: separate shapes per map maker, which drift apart.

**Rules in the shared game rules, both views.**
- Rope, moves, slopes and damage timing are game rules in `src/sim`, so they behave the same in both views, online and for the CPU.
- Rejected: side-view-only rules. The owner wants them in 3D.

## Piece 1: Side View match type

### Match type and setup

- **The mode.** `GameMode` gains `'side'`, shown in setup as **Side View** next to Quick Play and Forts Mode.
- **How it travels.** The same way `'forts'` does:
  - `MatchConfig.gameMode`;
  - the online `RoomConfigPatch` and its validator;
  - `GameRoom.configSummary` and the server's match-config builder;
  - the two local config builders in `main.ts`.
- **Setup options that apply:**
  - teams (up to 4 teams, 24 balls);
  - map size (small, medium, large);
  - turn time, sudden death and crate interval;
  - super weapons;
  - fog.
- **Fog defaults to off** in Side View, because the genre has none. It can still be turned on. Fog today is a flat circle around each ball, so on the strip it becomes a left/right range.
- **Hidden in Side View:** Forts options.
- **Map choice** in Side View is a strip style, not a 3D preset (see below).
- **Custom saved maps** are not offered in piece 1:
  - Switching to Side View clears any custom map selection.
  - The server's validator rejects Side View with a custom map. Today `GameRoom` would quietly start a Classic match instead.

### Strip maps

- **Shape.** A long strip of land over the sea. The x axis is along the strip, y is up, and z is the thin depth. The sea is the existing water.
- **Sizes.** The same small/medium/large pills, mapped to strip dimensions in Side View. All strips are **8 blocks deep**.

  | Size | Width × height (blocks) |
  |---|---|
  | small | 192 × 72 |
  | medium | 256 × 80 |
  | large | 352 × 96 |

  - The builder may tune these after seeing them, keeping small < medium < large and the depth thin.
  - One helper, `getBoardPreset(mode, size)`, gives the dimensions, water level, fog vision scale and camera distances. It replaces the direct `getMapSizePreset` calls in `MatchEngine`, `RemoteMatchView` and `main.ts`.
  - `MapSizeId` does **not** gain strip sizes. Saved maps, the server map library and the lobby all validate against its keys.
- **Same at every z, enforced by the grid.** `VoxelGrid` gets a strip flag. When it is set:
  - `set()` writes the whole depth;
  - `carveCrater` measures distance in x–y only and carves through the full depth, so a blast makes a **circle pushed through the depth**, not a sphere, and every hole shows from the side, whatever the blast size;
  - crater speck pruning counts x–y neighbours only.

  Every writer goes through these functions: generation, craters, drills, blowtorch, fire scorching, girders, bridges and disasters. So nothing else needs to change, and future code can't break the rule. A test checks the grid is identical at every z after a match's worth of blasts, fire and girders.
- **Strip maker.** A new generator draws the land profile:
  - hills, valleys and cliffs;
  - caves and tunnels inside the land.

  It then adds structures (below).
- **Styles.** Picked in setup, plus a "Random" option that is the default:
  - **Spire field:** jagged ground with many tall spires and needles, and some floating rocks.
  - **Construction site:** flatter ground with many girder frames (towers, cranes, scaffolds, half-built bridges).
  - **Cavern:** a land mass with a rock ceiling over much of the strip, big caves and hanging rock.

  Each style uses every structure kind somewhere; the style only changes the mix.
- **Biomes.** The existing ground colours carry over.
- **Seeded.** Same seed, same map, as today.
- **Sent whole online.** At match start the server sends the strip as a full grid, as Forts already does.
  - The procedural match-start message and the client's procedural branch stay as they are.
  - There's no risk of a browser and Node rounding differently and flipping a one-block girder.
  - A strip is about 270k blocks, smaller than the Forts grids already sent this way.

### Structures (the shared set)

- **Steel.** New block `VoxelMaterial.STEEL = 8`, used for girder frames.
  - It **breaks like rock**: same crater and damage rules, not tougher.
  - It **does not burn**. The scorch list already leaves it out.
  - It **is not charred by the crater rim**. Today the rim turns every block near a blast into charred rock, which would turn girders into rock around every hit.
  - It **is never pruned as a speck**, so lone beam ends stay up as rope anchors.
  - It has its own look in all four biome palettes, the editor cursor and the editor palette.
- **The 3-bit block encoding.**
  - Saved custom maps store materials in 3 bits today. So does the full grid the server sends at match start and on every reconnect (`encodeVoxelsRle` in `CustomMapFormat`, used by `GameRoom`, `FogFilter` and `RemoteMatchView`). Without a change, steel arrives as air.
  - **Widen it in place.** The long-run header byte has four unused bits (bits 3–6). Materials of 8 and above are written as long runs, with their high bits there.
  - One decoder reads old and new data. Only its "material above 7" rejection changes.
  - Network grids need no version field.
  - The saved-map version is bumped in piece 4, when saved maps can first contain steel.
  - Network voxel deltas already carry a full byte and need no change.
- **Structure kinds:**
  - **spire / needle:** a tall, thin rock column, sometimes leaning, sometimes with a ledge.
  - **arch:** a rock span over a gap or valley, with room to swing under.
  - **overhang:** rock jutting out from a cliff or spire.
  - **floating rock / islet:** a lump in the sky, sometimes with a grass top you can stand on.
  - **girder frame:** a lattice of 1-block steel beams, open enough to see and swing through. Shapes: tower, crane (mast plus jib), scaffold, half-built bridge.
- **Placement rules:**
  - inside the grid;
  - above the water;
  - never overlapping spawn points or each other;
  - leaving a clear path along the ground, so balls can still walk most of the strip.
- **Loose ground stays put.** Ground cut loose by blasts stays where it is, as today. That suits the rope: blow out a spire's base and its top still hangs there.
- **Rope reach check:** moved to piece 2, with its toggle. Anchors can't be judged without the rope.

### Floors, spawns, crates and mines

- **A floor helper.** Today spawns and the CPU's terrain probes use `getSurfaceY`, the highest solid block in a column. With caves, decks and islets, that is wrong:
  - no ball ever spawns in a cave;
  - under a bridge or islet over the sea, the CPU sees dry ground and walks into the water.

  A new `floorBelow(x, y, z)` finds the floor under a point. Spawns and the CPU probes use it. Piece 4 needs it in 3D too.
- **Spawns in Side View.** `findSpawnPoints` today uses a margin based on the map's width in both x and z, so it finds nothing on a thin strip. In Side View, spawns:
  - scan every solid block that has air and head room above it, including caves, decks and islets;
  - use an x margin only;
  - sit on the centre plane;
  - keep the farthest-first spread.
- **Crates** use the same spawn search, so they also land on the centre plane.
- **Mines** are still only placed by players.

### Movement, aim and the centre plane

- **Held to the centre plane.** In Side View the sim holds everything that moves on the strip's centre plane: units, critters, crates, mines, projectiles and falling objects.
  - The z clamp lives inside the shared step functions: `stepUnitMovement`, `stepProjectile`, `stepFallingObject`, and the ember and critter steps. So the CPU's shot rollouts match the real game.
  - Effects that spread in a full circle today spread in the x–y plane instead: fire and napalm embers, cluster fragments, the obelisk's fall direction, and walker and hussar steering.
  - The server enforces all of this, whatever the client sends.
- **Facing** is exactly +x or −x. The sim snaps yaw to ±90°, in `applyUnitLookAndHeading`, `setActiveAim` and critters. Today facing blends toward the walk direction, so a quick tap would leave the aim between the two, and holding the plane would then quietly remove part of the shot's speed. A unit faces the way it last walked. The drawn ball still turns round smoothly over a fraction of a second (render only), so turning doesn't look jerky; only the rule snaps. 3D facing is unchanged.
- **Keys:**
  - A/D or ←/→ walk;
  - W/S or ↑/↓ change the aim angle;
  - the mouse's up/down movement also changes the aim angle;
  - F fire (hold to charge);
  - Space jump;
  - G fuse;
  - Q/E weapons.
- **Aim** is the angle only, from 85° down to 85° up in front of the unit.
  - Today's 3D range is 45° down to 85° up. The side view widens the downward part so grenades can be dropped off ledges.
  - The lower limit becomes a function of the mode. It replaces the `AIM_PITCH_MIN` constant at all its uses, including the online client's aim prediction and the CPU, so client and server agree.
- **Wind** in Side View blows only left or right. The sim rolls a signed strength along x directly, with the same maximum as today. Taking the x part of today's roll would cut the average wind by about a third.
- **Weapons that pick a spot by clicking** use the point where the click meets the strip's centre plane. These are: airstrike, napalm strike, the super strikes, teleport, girder, homing missile and falcon.
  - The side camera stays; today some of these switch to the tabletop camera.
  - A strike comes in from the left or right, chosen as today from the wind or the click.
  - The girder's rotate key turns it within the plane.
- **All weapons carry over.**

### Camera and scene

- **The camera.** A new `HybridCamera` mode `'side'` looks straight at the strip from the front.
  - It follows the active ball, then its projectile, left and right.
  - It can pan and zoom, and can zoom out to show the whole strip.
  - It uses a narrow field of view so it looks nearly flat. No new orthographic camera.
  - The other camera modes are not offered in Side View.
- **The scene in Side View:**
  - **No front frame.** The tabletop's wooden frame rail rises above the waterline and would hide the sea.
  - **The sea is visible from the front.** Water gets a visible front face, or a plane deep enough in z.
  - **Scene fog and the near/far planes are set from the camera distance.** Today they come from the board's diagonal, and a camera far enough out to show the whole large strip would see it all fogged out.
  - **A dark backdrop sits behind the strip** (render only), so caves and tunnels cut through the depth read as holes rather than showing sky.

### CPU

- **No rewrite.** The sim keeps the CPU on the plane like everyone else.
- **Direction loops use only ±x** in Side View. The planner's 8- and 16-direction loops probe in z. On a strip the z moves do nothing, but retreat scoring would rate them as moving away from danger, so the CPU would stand on its own dynamite.
- **Edge distance uses x only** in Side View. `getEdgeProximity` reads off-grid z as water, so every unit would look 5 blocks from an edge, and the scouting loop would never run.
- **Terrain probes use `floorBelow`** (see above). They also ignore the strip's z edges (`hasCliffOrWaterNear`, `isTileDryAndSafe`).
- **Yaw jitter.** The CPU's yaw jitter vanishes once yaw snaps to ±x, which would make the easy CPU noticeably sharper. In Side View that jitter moves into pitch and power.
- **Tests:**
  - full all-CPU Side View matches (several seeds) where every CPU shot is fired in the plane and CPU turns finish;
  - no CPU drowns by walking during its own turn;
  - a CPU ball moves away from its own dynamite along x;
  - CPU planning time stays within today's range, checked for **3D matches as well**, since rolling and sliding change 3D physics.

### Slope-aware bounces, rolling and sliding (both views)

- **Ground normal.** A shared function estimates the surface normal at a point from which blocks around it are solid. Projectile bounces and unit ground contact both use it.
  - In the strip, the "same at every z" rule makes its z part zero automatically.
  - On flat ground and straight walls the result matches today.
- **Bounces.**
  - A bounce reflects on the estimated normal only if the reflected velocity still leaves through the face that was hit. Otherwise it uses the cube face normal.
  - The nudge off the surface always uses the cube face normal.
  - This avoids grenades boomeranging or sticking in inside corners, where a step's riser meets the floor and the estimate can point into the ground.
  - Restitution, tangential damping and the fuse are unchanged.
- **Rolling.** The owner approved grenades that roll downhill, but with today's bounce settings a grenade on a slope only creeps down in tiny hops. So bouncing projectiles get a **rolling contact**:
  - When a bounce leaves too little speed along the normal, the projectile stays on the surface.
  - It rolls under gravity along the slope, with rolling friction.
  - It slows to a stop within a short distance on flat ground, about where it stops today.
  - It keeps rolling down slopes, faster on steeper ones.
  - Bounces at speed are unchanged.
  - The normal is cached per contact block, so the CPU's shot rollouts stay cheap.
  - Rolling ticks don't emit bounce events or sounds; only real bounces do.
- **Sliding (owner's choice: B, flat ground too).**
  - **A `knocked` state.** Balls get a movement state, set wherever knockback is applied (explosions, melee, the fire push) and cleared when the ball settles. Piece 2 adds "roped" as another value of the same field.
  - **Only knocked balls skid.** They skid along the ground instead of stopping almost dead as today. Ordinary jump landings, and piece 2's hops and backflips, don't skid.
  - **Walk input is ignored while knocked**, so the active ball can't cancel its own skid during retreat.
  - **On flat ground** a hard knock slides a ball a few blocks.
  - **On slopes,** gravity along the slope adds to the skid, so the ball goes much further, and further the steeper the slope. The skid grows smoothly with steepness, with no sudden jump at any angle.
  - **Standing balls stay put.** A ball standing still, or walking under the player's control, does not creep.
  - **The turn waits.** Sliding counts as moving, so the turn doesn't settle until it stops.
  - **Edges and the sea.** Sliding can carry a ball off an edge or into the sea, which is the point.
  - **Every mode changes.** This changes every 3D mode, Forts included: more balls end up in the sea. That is intended (owner).
- **CPU predictions.** The CPU's shot predictions use the same physics, so they stay right.

### Free targeting camera (both views; owner request 2026-12-23)

- **Today**, picking a weapon that needs a target (airstrike, napalm strike, super strikes, teleport, girder; homing missile and falcon until their target is placed) switches to the tabletop camera. But the camera stays on the ball: WASD still walks the ball and pulls the camera back, and only middle- or shift-drag pans away.
- **Change:** while such a weapon is waiting for its target, the camera is free of the ball.
  - WASD and the arrow keys pan the camera, and the ball stands still. In Side View, left/right pan along the strip and up/down pan up and down.
  - Moving the cursor to the screen edge scrolls the camera.
  - Drag-pan and zoom work as today.
  - The cursor picks the target anywhere on the map, as today.
- **The camera goes back to the ball** when the target is used or placed, when the weapon is switched, or when the turn ends.
- **Client only.** The camera and keys change; the sim, the server and the CPU don't.

### Repeatable shot power online (both views)

- **Today** the server measures how long fire is held. So 20–40 ms of network jitter moves power by about ±2–4%, and the same shot can land several blocks off online.
- **Change:** on release the client reports its own charge. The server uses it only if it is within a small window of the server's own measurement (proposed ±80 ms of hold time). Otherwise it uses its own.
- **The server stays the authority.** The client can only pick a power the server measured it could plausibly have held.
- **Local play is unchanged.**

### HUD

- **Carried over:** the team panel, names and health over balls, turn clock, weapon panel and wind compass.
- **Wind compass:** shows left or right in Side View.
- **Learnable shots** (both views):
  - the aim angle shows in degrees;
  - the power bar marks the power of this ball's last shot.

### Tests and checks for piece 1

- **Strip maker:**
  - same at every z after a match's worth of blasts, fire and girders;
  - seeded repeatability;
  - every style places every structure kind;
  - spawns exist for 24 balls on every size;
  - spawns can land in caves and on decks.
- **Centre plane:**
  - units, projectiles, critters, embers, cluster fragments and crates stay on it through a scripted match;
  - facing is always exactly ±x;
  - a client sending z movement is ignored by the server.
- **Blasts carve through the full depth** in Side View.
- **Ground normal:** flat, wall, 1:1, 1:2 and 1:3 staircases, an inside corner, and a lone block edge.
- **Bounces, rolling and sliding:**
  - grenades bounce off staircase slopes downhill, and roll further the steeper the slope;
  - no grenade boomerangs or sticks in an inside corner;
  - a knocked ball skids off a slope into the water;
  - a hard knock on flat ground slides a ball a few blocks, and a light one barely moves it;
  - a jump landing doesn't skid;
  - a still ball on a slope doesn't creep;
  - 3D grenade bounces on flat ground are unchanged.
- **CPU:** the CPU tests above.
- **Online:**
  - a Side View room through the real server: config and style travel, the strip arrives whole, the match plays, and voxel deltas match;
  - a reconnect mid-match rebuilds a grid with steel in it;
  - a reported charge inside the window is used, and one outside it is replaced by the server's;
  - Side View with a custom map is rejected.
- **Steel:**
  - an encoding round trip with steel;
  - old encodings still decode;
  - steel doesn't burn, isn't charred and isn't pruned.
- **Browser check:**
  - Side View match screenshots, with the sea and the waterline visible;
  - camera follow;
  - no page errors;
  - frame rate on the large strip.

## Piece 2: rope, hop and backflip (decided so far)

- **Rope:**
  - **In the panel.** An item in the weapon panel with unlimited uses. Using it does not end the turn.
  - **Firing.** It fires along the aim (the angle in Side View; yaw and pitch in 3D). It sticks to the first solid block within `ROPE_REACH`, or snaps back if nothing is in reach.
  - **Swinging.** While attached, the ball swings under gravity. Left/right pumps the swing (in 3D, relative to the camera) and up/down reels in or out within reach.
  - **Letting go.** Jump lets go and keeps the momentum. Firing the rope again in mid-air re-latches, up to **5 latches per turn** (Claude's proposal).
  - **Landing** ends the rope.
  - **State.** "Roped" is a value of the movement state added in piece 1.
- **`ROPE_REACH`:** proposed 30 blocks, tuned when the rope can be played.
- **Rope anchors everywhere (optional setup toggle, off by default).** When it is on, generated maps ensure every stretch of walkable ground has something overhead:
  - **Overhead** means a solid block within `ROPE_REACH` at least 30° above horizontal, i.e. within 60° of straight up. Blocks level with the ball don't count, because they give no swing.
  - **Exempt:** the tops of structures, and ground within 20 blocks of the grid's top, where nothing fits above.
  - **Filling gaps.** Where a column fails, the maker adds a floating rock or a girder above it. The new structure's top is exempt, so the process ends.
  - **When off,** the map is exactly what the style made.
  - **Plumbing.** The toggle travels with the match config like the other map options.
- **Hop and backflip.** Space hops forward in the facing direction. Space pressed twice quickly does a high backflip. Exact speeds go in the plan.
- **Online and CPU.** Rope state is part of the unit's synced state and runs on the server. The CPU does not use the rope in this piece.

## Piece 3: damage when the turn settles (decided so far)

- **When a hit happens:** knockback, the damage number and the effects happen as now. The ball's health bar shows the pending loss, but health doesn't drop yet.
- **When the turn settles** (the existing "everything has stopped" check):
  - All pending damage comes off at once, and the health numbers count down.
  - Balls at zero then die, with the death poof and grave as today.
- **What waits:** explosions, direct hits, fall damage, and fire and gas during the turn.
- **What doesn't wait:**
  - Drowning and leaving the map stay instant.
  - Poison already ticks at turn end.
  - Fort building damage stays instant.
- **Before the turn settles:**
  - A ball whose pending damage reaches its health stays in play until the settle, and can still be knocked around.
  - Game over is checked after the settle, as it already is.
- **Online:** pending damage is part of the synced unit state.

## Piece 4: structures in 3D maps and the editor (decided so far)

- **Which maps get structures:** every generated 3D map, using the shared structure set in 3D shapes:
  - Quick Play islands;
  - the five landform presets;
  - country-shaped maps;
  - Forts maps;
  - the editor's random button.
- **3D shapes:** round spires, arches over gaps and channels, floating rocks, and girder towers, cranes and bridges between islands. They come from the same 2D profiles, extruded or revolved.
- **Kept clear of:** spawn points, Forts keeps and build slots. Saved custom maps are unchanged.
- **3D spawns and CPU probes** use `floorBelow`.
- **Rope anchors everywhere in 3D:** the same optional toggle, off by default.
- **Editor:**
  - steel in the palette;
  - random generation in both views;
  - strip maps can be generated, painted (each stroke goes through the full depth) and saved;
  - Side View can then pick saved strip maps;
  - the saved-map format version is bumped here, since saved maps can now contain steel.

## Decided by Claude (owner may override)

- **Setup:**
  - Fog defaults to off in Side View.
  - Side View can't be combined with a custom map in piece 1.
- **Strip maps:**
  - Strip sizes 192/256/352 × 72/80/96, 8 deep.
  - Three styles plus Random.
  - Online, the server sends the strip as a full grid at match start.
- **Steel:**
  - Steel breaks like rock, doesn't burn, isn't charred and isn't pruned.
  - The block encoding is widened in place; the saved-map version is bumped in piece 4.
- **Movement and aim:**
  - Side aim from 85° down to 85° up.
  - Wind in Side View is a signed left/right strength with today's maximum.
- **Camera and scene:**
  - A narrow-field perspective camera rather than an orthographic one.
  - No front frame, a visible sea, and a dark backdrop in Side View.
- **CPU:**
  - No planner rewrite. The sim holds the plane; the direction loops and edge checks use only x.
  - CPU yaw jitter moves to pitch and power in Side View.
- **Physics:**
  - A rolling contact for grenades, stopping about as today on flat ground.
  - Skids only for knocked balls, with walk input ignored while knocked.
- **Online shot power:** the client reports its charge on release, accepted within ±80 ms of the server's measurement.
- **HUD:** the aim angle in degrees, and a last-shot power mark on the power bar, in both views.
- **Rope (piece 2):**
  - The rope reach toggle comes with the rope.
  - `ROPE_REACH` 30 blocks.
  - 5 rope latches per turn.
  - Double-tap Space for the backflip.
- **Editor:** the editor and saved strip maps come in piece 4, not piece 1.

## Left to the builder

- Exact generator noise and shapes.
- How the ground normal is estimated (neighbourhood size, weighting).
- Sliding threshold and friction, and rolling friction.
- Steel colours, and the backdrop's colour.
- Camera follow smoothing and zoom limits.
- How the rope reach check adds the missing structures (piece 2).
