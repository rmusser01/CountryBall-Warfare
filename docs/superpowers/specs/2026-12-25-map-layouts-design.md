# More layouts for 2D maps, and new 3D maps

Date: 2026-12-25. Branch `feat/map-layouts`, on top of `feat/map-styles` (PR #90).

## Why

The owner wants more variety and better quality in generated maps. Six seeds of each random 2D style and each 3D
kind, drawn side by side, showed:

- 2D maps of one style look alike. Construction site and Cavern are one long slab, the Grotto always has the same
  three levels, and Twin forts mostly differ in height and colour.
- The outlines of the five 3D kinds vary well, but there are only five, and a match uses Shattered archipelago
  unless somebody changes it. There is no Random for 3D.

## Decided by the owner

- Several layouts for each 2D style. No new 2D styles.
- 3D gets new layouts and maps as well, with real closed caves where balls start underground.
- Changed 2026-12-25: the new 2D layouts are **named maps**, picked by name in the map list. Random and the eight
  styles stay as they were. A rule-based generator, designed in another session, is to make the random maps later.
- Landmarks (trees, ruins, wrecks and so on, in 2D and 3D) come after this, with a design of their own.

## Order

Three pull requests, each useful alone: **1.** 2D layouts and the map check. **2.** The new open 3D maps and Random.
**3.** Closed 3D caves.

## Part 1: 2D layouts

Each new layout is a named map with its own entry in the list, under Named Maps. The seed still varies its shape and
its details. A named map follows the rules of the style it is built from: the Grotto ones are inside maps, and the
Lagoon ones always have a deep sea. Random never picks one, and today's styles do not change.

| Style | Today's | New |
|---|---|---|
| Spire field | Rolling field | **Great peak**: one mountain in the middle, low shores. **Valley**: high at both ends, a low middle under a natural rock bridge |
| Construction site | Flat yard | **Pit**: a deep dig with stepped sides and girders across it. **Tower**: a half-built block of concrete floors on columns. **Split yard**: two yards at different heights, a gap to the sea, a crane bridge over it |
| Cavern | One long tunnel | **Chambers**: round caves on two levels, joined by tunnels. **Sinkhole**: the roof has fallen in at the middle, with a tunnel to each side |
| Sea stacks | A row of stacks | **Bridged**: neighbouring stacks joined high up by rock bridges. **Lone giant**: one huge stack among small ones |
| Split islands | Islands in a row | **Mainland**: one big island between two islets. **Arches**: islands joined by rock arches over the water |
| Grotto | Broken deck | **Shafts**: tall chambers side by side, with openings at different heights. **Great hall**: one high hall with terraces up both walls. **Flooded**: mostly water, with rock islands and wall ledges |
| Twin forts | Stacked storeys | **Keeps**: a tall narrow tower behind a courtyard and a curtain wall. **Bunkers**: low rooms dug into a hill, with earth on top |
| Lagoon | One open bay | **Two bays**: an island in the middle. **Reef**: rock pillars that end just under the surface |

```
Valley                           Pit                              Tower
 ##_                    _##       ______            ______              =======
 ####\    _______     /####       ######|_        _|######              |  |  |
 ######\_/       \___/#####       ########|_====_|########        ___  =======  ____
 ##########      ##########       ##########|__|##########       ####  |  |  |  ####
~~########################~~     ~~######################~~     ~~##################~~

Sinkhole                         Bridged                          Arches
  ________        ________        ____        ____                       ____
 /########\      /########\       \##/========\##/  ___           ___ __/    \__ ___
 #####             ######         |#|          |#|  \#/          /###\          /###\
 ##      ________      ###       _|#|__________|#|__|#|_        /#####\        /#####\
~~########################~~     ~~####################~~      ~~#######~~~~~~~~#######~~

Shafts                           Great hall                       Keeps (left half)
 ##########################      ##########################             _#_#_
 ###   ####   ####     ####      ##                      ##             |   |
 ##     ##     ##       ###      ##==                  ==##      _#     |===|
 ##     __     ##   __  ###      ##=====            =====##      |#_____|   |
 ##__####__________####__##      ##__________~~__________##     ~~###########~~~
```

Rules for every layout:

- Works in every size, biome and sea depth, with 24 good starting spots.
- Low ground always has a way up: walk, jump or rope. Steps on the main ground are at most 2 blocks.
- Every Grotto layout keeps the unbreakable shell, so all of them are inside maps. No other style is roofed.
- Twin forts stay mirrored. A ball can walk from the lowest room to the roof.
- Every layout still has its style's own structures, apart from Grotto and Twin forts, which have none.

### The map check

A named map is drawn, checked, and drawn again if it fails, up to 6 times with the same layout. The best one is kept,
so a match always gets a map. It fails when:

- the spawn finder gives fewer than 24 spots, or they all sit within a quarter of the map's width (on large maps it
  keeps them within 165 columns on purpose);
- too many of the 24 are on small ledges: natural ground less than 10 columns wide, measured before structures are
  placed. The aim is at most 6 of 24; or
- more than 22% of its width is one level stretch (tops within 3 blocks of each other). Structures and water
  end a stretch. It is measured on the outline seen from above, or on the cave floor in a Grotto.

The limits are tuned by drawing many seeds: at least 3 of 4 first draws of every layout must pass, or the limit or the
layout is changed. A check that rejects nearly everything, or nothing, is no use. The spawn finder itself does not
change, as saved maps and the practice range use it too.

The redraws use fixed variations of the seed, so every player online gets the same map. Making a map must stay
under 100 ms on the large size.

### What stays the same

- The practice range uses three of today's styles, so saved ranges stay the same ground.
- Saved maps hold their own blocks and do not change.
- An old seed gives the same map as before, and no recorded match changes. The session splitting the big files is told first.

## Part 2: new open 3D maps

Four new kinds, each with three layouts picked by the seed, in setup, online lobbies and the editor:

| Kind | Layouts |
|---|---|
| **Volcano** | **Crater lake**: a cone with water inside the rim. **Breached**: one side has fallen open to the sea. **Twin craters**: two cones with a saddle between |
| **Sky islands** | Floating islands over low ground. **Ring**: round an open middle. **Staircase**: climbing from low to high. **Mothership**: one big island with small ones round it |
| **Hollow mountain** | Caves big enough to fight in. **Tunnel**: one wide way through. **Crossing**: two tunnels meeting in a hall. **Open top**: a hall with a hole in its roof |
| **Lakeland** | One broad land cut by water. **Delta**: rivers fanning out to the sea. **Ring lake**: a lake round a central hill. **Chain**: lakes joined by fords and rock bridges |

- **Random** joins the 3D map list and picks among all the generated kinds (nine, and ten after Part 3), not country maps. The default stays Shattered
  archipelago.
- Each works in every size, biome and sea depth, with 24 starting spots.
- Sky islands: a low island lies under at least half of the floating land, so many falls end on ground, not in the
  sea. Balls start on the floating islands and on low ground open to the sky. Neighbouring islands are close enough to
  rope across (30 blocks).
- Hollow mountain is an open map you can go into; the closed one is Part 3. Its tunnels are at least 14 wide
  and 10 high, for the camera. Balls start and crates land on the
  mountain, round it, and on the floor of the Open top hall. The caves are for cover and short cuts. Airstrikes stay,
  and hit the outside.
- The map check runs on the new kinds' ground heights, before the blocks are filled in: 24 starting spots, at most 6
  of them on ground under 40 columns, tuned as in Part 1. Making a large 3D map must stay under 1 second, the limit
  the tests already set.
- The five kinds of today do not change, seed for seed. Their outlines already vary, and the recorded matches and
  shared seeds depend on them.

## Part 3: closed 3D caves

One more 3D kind, **Underground**, with three layouts:

| Layout | Shape |
|---|---|
| **Great cavern** | One high hall with rock pillars, a lake and ledges along the walls |
| **Galleries** | Four to six rooms at different heights, joined by wide passages |
| **Chasm** | Two sides of a deep rift with water at the bottom, joined by rock bridges |

```
Great cavern (cut through)     Galleries                      Chasm
 ##########################     ##########################     ##########################
 ##    ####      ##      ##     ##       ####          ###     ##                      ##
 ##     ##               ##     ##        __            ##     ##                      ##
 ##==   ##    __       ==##     ##____         ___      ##     #######==============#####
 ##     ##___/  \__      ##     #######\____/####\_____##     #######              #####
 ##____/###########~~~~__##     ##########################     ########~~~~~~~~~~~~######
```

- **Closed for the whole match.** Bedrock along the top and all four sides. The meaning of an inside map is widened:
  any map whose whole top layer is solid, 2D or 3D. So the sky weapons are out of its arsenals and crates, and the
  weapon panel, setup and the lobby say why, all as in the Grotto.
- **Starts, crates and computer players are underground.** On an inside map "the ground" already means the highest
  floor under the roof. That rule now also holds for closed 3D maps, and everything that asks for the ground follows:
  starts, crates, teleports, the computer players' search. Open maps answer exactly as before. Where one floor is
  above another, balls start and crates land on the upper one; the lower one is reached by walking.
- **Seeing inside.** From above, the roof is not drawn and casts no shadow, so the usual camera looks down into the
  cave. The roof shows when the camera is below it: first person and behind the ball. As a shot can hit a roof you do
  not see, the roof shows faintly around a flying shot near it. The camera does not go outside the walls so far that
  they hide the ball.
- **Room to play.** Halls are at least 24 high and passages 14 wide and 10 high, so lobbed shots and the camera fit.
- 24 starting spots, every size, biome and sea depth, the map check and the 1 second limit, as in Part 2.
- In the editor an Underground map can be rolled, edited, resized and saved, with the roof not drawn. It stays an
  inside map. As in 2D, a closed map cannot be drawn from nothing.

**First step: one hand-made hall in the real game**, before any layout is built, to judge the view from above, behind the
ball and in first person. The owner sees pictures of it. If it does not work, Part 3 stops there and the owner decides.

## Left to the builder

Exact sizes and noise inside each layout, how a layout is drawn, and the scoring that picks the best of 6 draws.

## Non-goals

Changes to today's 2D styles or to Random in 2D; landmarks; new structures; changes to the five 3D kinds, country maps or forts maps;
better computer players.

## Risks

- Computer players may be weak in caves and on sky islands. Whole computer matches are played on every layout; a
  layout where they mostly drown or never hit is changed or dropped, and the owner is told.
- The 3D camera inside Hollow mountain. One tunnel is tried in the game first. If the view is poor, the kind is
  dropped and Part 2 ships with three; camera changes are not part of this.

- Closed 3D caves are the largest risk: a match is played mostly through the camera, and ours was made for open
  islands. This is why Part 3 is last and starts with one test hall.
- The big files are being split in another session. Part 3 touches the camera and terrain drawing, so it waits for
  any of its files that are being split at the time.

## Approaches

- **Named maps next to the styles (chosen 2026-12-25).** Players pick the one they want, and Random is left to rules.
- Several layouts inside each style, picked by the seed. Chosen first and built, then replaced by the line above.
- More styles with one layout each. A longer list, and each name soon feels repetitive.
- More noise in today's layouts. Little work, but the outline stays the same, and that is what looks alike.
- For 3D: new layouts for the five kinds. This changes old seeds and recordings, for kinds that already vary.
- For closed 3D caves: not drawing the roof from above (chosen). The normal camera and controls keep working.
  Keeping the camera inside the cave would make aiming and finding balls hard in narrow places, and a see-through
  roof all the time hides the balls under a haze.
