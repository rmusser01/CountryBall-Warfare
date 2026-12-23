# Side view, rope and structures (programme design)

Date: 2026-12-23. Branch `feat/side-view` from main 4ea4acc. Covers four pieces built in order, one branch and PR each. Piece 1 is specified in full; pieces 2–4 record what is decided so far and get their own plan when their turn comes.

## Why

The owner wants the nostalgia of classic 2D turn-based artillery games (their reference: a gameplay video of Worms Armageddon). What they miss is the play, not the look. Of the play points discussed, the owner marked four as important:

- **Movement is half the game.** Walking, hopping onto ledges, sliding down slopes, hiding in holes, and a rope to swing across gaps. Getting to the right spot often matters more than the shot.
- **Shots you can learn.** In one plane you choose only angle and power. The same shot in the same wind lands in the same place. Grenades get banked off walls, dropped into trenches and rolled down hills, with the fuse timed to blow when they arrive.
- **Position beats damage.** Knocking someone into the sea often beats doing lots of damage. The ground, the edges and the water are weapons.
- **Damage lands when the turn settles.** Health numbers drop after everything stops moving, so you watch the outcome.

The owner also wants the rope, the bounces and the new map structures in the 3D game, not only in the side view. A true 2D engine comes later; this programme builds the side view on today's engine.

## Goals

1. A **Side View** match type, picked in setup, on thin strip-shaped maps seen from the side. Left/right movement and angle-only aim. Teams, turns, weapons, crates, CPU, LAN and online play all carry over.
2. **Slope-aware bounces and sliding** in both views. Grenades glance off slopes at the slope's angle and roll downhill. A ball that lands moving on a slope skids along it.
3. **Map structures** in both views, built for roping: spires and rock needles, overhangs, arches and caves big enough to swing through, floating rocks and islets, and **girder frames** (open steel lattices shaped as towers, cranes, scaffolds and half-built bridges). This needs a new **steel** block.
4. **Rope reach everywhere, as an option.** A setup toggle makes generated maps ensure every stretch of walkable ground has something overhead within rope reach. It is not mandatory (owner): off by default, when the style alone decides how much hangs overhead.
5. A **rope**, a forward **hop** and a **backflip**, in both views.
6. **Damage when the turn settles**, in both views.

## Non-goals

- A true 2D engine (later, per the owner).
- Smaller blocks. Today a block is one unit and a ball is about two blocks tall. Decide after the owner has played the side view.
- Forts Mode in the side view.
- Time to run for cover after every shot. The owner did not pick that point. Weapons that have retreat time today (dynamite 5 s, mine 3 s, blowtorch and drill 2.5 s) keep it.
- Commentary lines after hits or misses.
- The CPU using the rope, and firing weapons from the rope. Both are possible follow-ups.
- Ball cosmetics (parked by the owner).

## Anti-goals

- **Recreating Worms Armageddon.** No copying its art, map look, weapon names, voices, music, levels, menus or commentary. The game keeps its own countryballs, weapons, art and sounds; only genre mechanics carry over.
- **Making the 3D game worse.** No drop in frame rate, no slower CPU planning (today 12–28 ms per turn), no broken existing maps.
- **Client/server mismatch.** The server stays the authority. Every new rule lives in the shared `src/sim` and runs the same on the server and in local play.

## Approaches

**Order (owner's choice: A).**
- **A, side view first:** piece 1 side view, piece 2 rope and moves, piece 3 damage timing, piece 4 structures in 3D maps and the editor. Chosen: the owner gets the side view after piece 1 and the rope after piece 2.
- Rejected, B (rules first in 3D): the side view comes last, and testing the rope in 3D before anything hangs overhead tells you little.
- Rejected, C (3D maps first): the structures are made for roping and can't be judged without the rope.

**Side view on today's engine.** The strip is an ordinary voxel grid that is very thin in z and **the same at every z**: the map is a 2D picture pushed through the strip's depth. Everything that moves is held on the strip's centre plane.
- Rejected for now: a true 2D engine (the owner's later goal).

**Slopes from neighbouring blocks.** Estimate the ground's angle from which blocks around the contact point are solid. This gives slope-aware bounces and sliding on today's blocks.
- Rejected for now: smaller blocks (see non-goals).

**One shared structure set.** One module stamps structures onto whatever ground a map maker produced. The strip maker and every 3D map maker call it. In the strip the shapes are simply drawn in 2D and pushed through the depth.
- Rejected: separate shapes per map maker, which drift apart.

**Rules in the shared game rules, both views.** Rope, moves, slopes and damage timing are game rules in `src/sim`, so they behave the same in both views, online and for the CPU.
- Rejected: side-view-only rules. The owner wants them in 3D.

## Piece 1: Side View match type

### Match type and setup

- `GameMode` gains `'side'`, shown in setup as **Side View** next to Quick Play and Forts Mode.
- The mode travels the same way `'forts'` does:
  - `MatchConfig.gameMode`;
  - the online `RoomConfigPatch` and its validator;
  - `GameRoom.configSummary` and the server's match-config builder;
  - the two local config builders in `main.ts`.
- Setup options that apply: teams (up to 4 teams, 24 balls), map size (small, medium, large), turn time, sudden death, crate interval, super weapons, fog.
- **Fog defaults to off** in Side View, because the genre has none. It can still be turned on. Fog today is a flat circle around each ball, so on the strip it becomes a left/right range.
- **Forts options are hidden** in Side View.
- **Map choice** in Side View is a strip style, not a 3D preset (see below). Custom saved maps are not offered in piece 1.

### Strip maps

- **Shape.** A long strip of land over the sea. The x axis is along the strip, y is up, z is the thin depth. The sea is the existing water.
- **Sizes.** Same small/medium/large pills, mapped to strip dimensions when the mode is Side View:
  - small 192 × 72;
  - medium 256 × 80;
  - large 352 × 96;
  - (width × height in blocks), all **8 blocks deep**.
  - Builder may tune these after seeing them, keeping small < medium < large and the depth thin.
- **Same at every z (an invariant).** These all cover the strip's full depth:
  - generation;
  - every crater, carve, drill and blowtorch tunnel;
  - every placed block (girder, bridge);
  - crater speck pruning, which today counts z-neighbours and would treat the front and back faces differently;
  - fire scorching, which today changes single blocks.
  - In Side View, a blast carves a **circle in x–y pushed through the depth**, not a sphere.
  - So every hole shows from the side, whatever the blast size.
  - A test checks the grid is identical at every z after a match's worth of blasts.
- **Strip maker.** A new generator draws the land profile: hills, valleys and cliffs, plus caves and tunnels inside the land. It then adds structures (below).
- **Styles** (picked in setup, plus a "Random" option that is the default):
  - **Spire field:** jagged ground with many tall spires and needles and some floating rocks.
  - **Construction site:** flatter ground with many girder frames (towers, cranes, scaffolds, half-built bridges).
  - **Cavern:** a land mass with a rock ceiling over much of the strip, big caves and hanging rock.
  - Each style uses every structure kind somewhere; the style only changes the mix.
- **Biomes** (the existing ground colours) carry over.
- **Seeded.** Same seed, same map, as today.
- **Clients build the same strip.** The procedural match-start message carries the mode and the strip style, so a client rebuilds the strip, not a 3D island.

### Structures (the shared set)

- New block `VoxelMaterial.STEEL = 8`, used for girder frames.
  - It **breaks like rock**: same crater and damage rules, not tougher.
  - It **does not burn**.
  - It has its own look in all four biome palettes, the editor cursor and the editor palette.
- **The 3-bit block format.** Saved custom maps store materials in 3 bits today. So does the full grid the server sends at match start and on every reconnect (`encodeVoxelsRle` in `CustomMapFormat`, used by `GameRoom`, `FogFilter` and `RemoteMatchView`). Without a change, steel arrives as air.
  - The encoding gets a **new version with a wider material field**, used by saved maps and the network grid alike.
  - Version 1 maps keep loading.
  - New saves use the new version.
  - Network voxel deltas already carry a full byte and need no change.
- **Structure kinds:**
  - **spire / needle:** a tall, thin rock column, sometimes leaning, sometimes with a ledge.
  - **arch:** a rock span over a gap or valley, with room to swing under.
  - **overhang:** rock jutting out from a cliff or spire.
  - **floating rock / islet:** a lump in the sky, sometimes with a grass top you can stand on.
  - **girder frame:** a lattice of 1-block steel beams, open enough to see and swing through: tower, crane (mast plus jib), scaffold, half-built bridge.
- **Placement rules:**
  - inside the grid;
  - above the water;
  - never overlapping spawn points or each other;
  - leave a clear path along the ground, so balls can still walk most of the strip.
- **Rope reach check (optional).**
  - It runs only when the setup toggle **Rope anchors everywhere** is on. It is **off by default** (owner: not mandatory). When off, the style alone decides how much hangs overhead.
  - The toggle travels with the match config like the other map options.
  - A named constant `ROPE_REACH` (proposed 30 blocks; piece 2 may tune it) is defined in piece 1.
  - **Overhead** means a solid block within `ROPE_REACH` at least 30° above horizontal, i.e. within 60° of straight up. Blocks level with the ball don't count, because they give no swing.
  - After placing structures, the maker checks every walkable ground column. A column passes if something is overhead.
  - **Exempt:**
    - the tops of structures (spires, islets, girder frames);
    - ground within 20 blocks of the grid's top, where nothing fits above.
  - Where a column fails, the maker adds a floating rock or a girder above it. The new structure's top is exempt, so the process ends.
  - With the toggle on, the test asserts that every non-exempt walkable column passes. With it off, the check doesn't run and the map is exactly what the style made.
- Ground cut loose by blasts **stays where it is**, as today. That suits the rope: blow out a spire's base and its top still hangs there.

### Spawns, crates and mines

- `findSpawnPoints` uses a margin based on the map's width in both x and z, so it finds nothing on a thin strip. In Side View, spawns:
  - use an x margin only;
  - sit on the centre plane;
  - need head room;
  - keep the farthest-first spread.
- Spawns may be on structures (a floating islet, a scaffold deck) if there's room.
- Crate drops use the same spawn search, so they also land on the centre plane. Mines are still only placed by players.

### Movement, aim and the centre plane

- **Held to the centre plane.** In Side View the sim holds every unit, critter, crate, mine and projectile on the strip's centre plane (z fixed, z speed zero). The server enforces this whatever the client sends.
- **Facing** is +x or −x. A unit faces the way it last walked.
- **Keys:**
  - A/D or ←/→ walk;
  - W/S or ↑/↓ change the aim angle;
  - F fire (hold to charge);
  - Space jump;
  - G fuse;
  - Q/E weapons;
  - the mouse's up/down movement also changes the aim angle.
- **Aim** is the angle only, from 85° down to 85° up in front of the unit. Today's 3D range is 45° down to 85° up; the side view widens the downward part so grenades can be dropped off ledges.
- **Wind** in Side View blows only left or right: rolled as today, with its z part zero. The wind compass shows it as left or right, because the side camera never turns.
- **Weapons that pick a spot by clicking** (airstrike, napalm strike, the super strikes) pick a point on the strip. A strike comes in from the left or right, chosen as it is today from the wind or the click.
- All weapons carry over. Homing weapons, critters and walkers stay on the plane because everything does.

### Camera

- A new `HybridCamera` mode `'side'` looks straight at the strip from the front.
- It follows the active ball and then its projectile left and right. It can pan and zoom, and can zoom out to show the whole strip.
- It uses a narrow field of view so it looks nearly flat. No new orthographic camera.
- The other camera modes are not offered in Side View.

### CPU

- The sim keeps the CPU on the plane like everyone else.
- All targets sit on the plane and wind has no z part, so the planner's existing yaw maths already produces ±x. The planner is **not** rewritten.
- **Targeted fixes.** The planner's terrain probes (`hasCliffOrWaterNear`, `isTileDryAndSafe`) treat positions within 2 blocks of the grid's z edges as unsafe. On an 8-deep strip that is everywhere, so in Side View these probes ignore the z edges.
- A test runs full all-CPU Side View matches (several seeds) and checks:
  - every CPU shot is fired in the plane;
  - CPU turns finish;
  - CPU planning time stays within today's range.
- Any planner spot that still produces an off-plane yaw is fixed where the plan is applied.

### Slope-aware bounces and sliding (both views)

- **Ground normal.** A shared function estimates the surface normal at a point from which blocks around it are solid. It is used for projectile bounces and for unit ground contact.
  - In the strip, the "same at every z" rule makes its z part zero automatically.
  - Projectile bounces reflect on this normal instead of the cube face normal. Restitution, tangential damping and the fuse are unchanged.
  - On flat ground and straight walls the result matches today.
- **Rolling.** The owner approved grenades that roll downhill, and with today's bounce constants a grenade on a slope only creeps in tiny hops. So bouncing projectiles get a **rolling contact**:
  - When a bounce leaves too little speed along the normal, the projectile stays on the surface.
  - It rolls under gravity along the slope, with rolling friction.
  - It slows to a stop within a short distance on flat ground, about where it stops today.
  - It keeps rolling down slopes, faster on steeper ones.
  - Bounces at speed are unchanged.
- **Sliding (owner's choice: B, flat ground too).**
  - A ball that is knocked, or lands moving faster than a threshold, skids along the ground instead of stopping almost dead as today.
  - On flat ground a hard knock slides it a few blocks.
  - On slopes, gravity along the slope adds to the skid, so it goes much further, and further the steeper the slope. The skid grows smoothly with steepness, with no sudden jump at any angle.
  - A ball standing still, or walking under the player's control, does not creep.
  - This changes every 3D mode, Forts included: more balls end up in the sea. That is intended (owner).
  - Sliding counts as moving, so the turn does not settle until it stops.
  - Sliding can carry a ball off an edge or into the sea, which is the point.
- These rules change the 3D game too. That is intended (owner).
- The CPU's shot predictions use the same physics, so they stay right.

### Repeatable shot power online (both views)

- Today the server measures how long fire is held, so 20–40 ms of network jitter moves power by about ±2–4%, and the same shot can land several blocks off online.
- **Change:** on release the client reports its own charge. The server uses it only if it is within a small window of the server's own measurement (proposed ±80 ms of hold time). Otherwise it uses its own.
- The server stays the authority. The client can only pick a power the server measured it could plausibly have held.
- Local play is unchanged.

### HUD

- The team panel, names and health over balls, turn clock, weapon panel and wind compass carry over.
- The wind compass shows left or right in Side View.

### Tests and checks for piece 1

- **Strip maker:**
  - same at every z;
  - seeded repeatability;
  - every style places every structure kind;
  - spawns exist for 24 balls on every size;
  - with Rope anchors everywhere on, the rope reach check holds for every walkable column; with it off, no structures are added for reach.
- **Centre plane:** units, projectiles, critters and crates stay on it through a scripted match; a client sending z movement is ignored by the server.
- **Blasts carve through the full depth** in Side View.
- **Ground normal:** flat, wall, 45° staircase, and a lone block edge.
- **Bounces and sliding:**
  - grenade bounces off a staircase slope go downhill;
  - a knocked ball skids off a slope into the water;
  - a hard knock on flat ground slides a ball a few blocks, and a light one barely moves it;
  - a still ball on a slope does not creep;
  - 3D grenade bounces on flat ground are unchanged.
- **CPU:** the all-CPU Side View matches above.
- **Online:**
  - a Side View room through the real server: config and style travel, the match plays, voxel deltas match;
  - a reconnect mid-match rebuilds a grid with steel in it;
  - a reported charge inside the window is used, and one outside it is replaced by the server's.
- **Steel:**
  - custom map format round trip with steel;
  - version 1 maps still load;
  - steel does not burn.
- **Browser check:** Side View match screenshots, camera follow, no page errors, and frame rate on the large strip.

## Piece 2: rope, hop and backflip (decided so far)

- **Rope:**
  - An item in the weapon panel with unlimited uses. Using it does not end the turn.
  - Fired along the aim (angle in Side View; yaw and pitch in 3D). It sticks to the first solid block within `ROPE_REACH`, or snaps back if nothing is in reach.
  - While attached, the ball swings under gravity. Left/right pumps the swing (in 3D, relative to the camera) and up/down reels in or out within reach.
  - Jump lets go and keeps the momentum. Firing the rope again in mid-air re-latches, up to **5 latches per turn** (Claude's proposal).
  - Landing ends the rope.
- **Hop and backflip:** Space hops forward in the facing direction. Space pressed twice quickly does a high backflip. Exact speeds go in the plan.
- **Online and CPU:** rope state is part of the unit's synced state and runs on the server. The CPU does not use the rope in this piece.

## Piece 3: damage when the turn settles (decided so far)

- **When a hit happens:** knockback, the damage number and the effects happen as now. The ball's health bar shows the pending loss, but health does not drop yet.
- **When the turn settles** (the existing "everything has stopped" check): all pending damage comes off at once and the health numbers count down. Balls at zero then die, with the death poof and grave as today.
- **What waits:** explosions, direct hits, fall damage, and fire and gas during the turn.
- **What doesn't wait:**
  - Drowning and leaving the map stay instant.
  - Poison already ticks at turn end.
  - Fort building damage stays instant.
- **Before the turn settles:** a ball whose pending damage reaches its health stays in play until the settle and can still be knocked around. Game over is checked after the settle, as it already is.
- **Online:** pending damage is part of the synced unit state.

## Piece 4: structures in 3D maps and the editor (decided so far)

- **Which maps get structures:** every generated 3D map, using the shared structure set in 3D shapes:
  - Quick Play islands;
  - the five landform presets;
  - country-shaped maps;
  - Forts maps;
  - the editor's random button.
- **3D shapes:** round spires, arches over gaps and channels, floating rocks, and girder towers, cranes and bridges between islands.
- **Kept clear of:** spawn points, Forts keeps and build slots. Saved custom maps are unchanged.
- **Rope reach check in 3D:** the same optional toggle, off by default. When on, walkable ground has something overhead within `ROPE_REACH`.
- **Editor:**
  - steel in the palette;
  - random generation in both views;
  - strip maps can be generated, painted (each stroke goes through the full depth) and saved;
  - Side View can then pick saved strip maps.

## Decided by Claude (owner may override)

- Fog defaults to off in Side View.
- The rope reach rule, when its toggle is on: overhead means at least 30° above horizontal; structure tops and ground near the grid top are exempt. The toggle is a setup option, off by default.
- A rolling contact for grenades, stopping about as today on flat ground.
- The client reports its charge on release, accepted within ±80 ms of the server's measurement.
- Strip sizes 192/256/352 × 72/80/96, 8 deep.
- Three styles plus Random.
- `ROPE_REACH` 30 blocks.
- Steel breaks like rock and does not burn.
- Side aim from 85° down to 85° up.
- Narrow-field perspective camera rather than an orthographic one.
- No planner rewrite for the CPU; the sim holds the plane.
- The editor and saved strip maps come in piece 4, not piece 1.
- 5 rope latches per turn; double-tap Space for the backflip.

## Left to the builder

- Exact generator noise and shapes.
- How the ground normal is estimated (neighbourhood size, weighting).
- Sliding threshold and friction.
- Steel colours.
- Camera follow smoothing and zoom limits.
- How the rope reach check adds the missing structures.
