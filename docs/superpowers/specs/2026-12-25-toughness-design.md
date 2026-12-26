# Toughness: how well each block stands up to explosions

Status: approved by the owner on 2026-12-25, after a review. With the approval the owner added: "sand should also act like sand in collapsing/filling space/crushing balls". That is the Falling sand part below; its details are Claude's calls.

## Why

The owner asked for terrain types to resist differently. Grip was the first half (how the ground resists movement). This is the second half: how it resists explosions. The owner chose this order on 2026-12-25, and described it as the step "that changes craters".

Today every block breaks the same way. A bazooka makes the same hole in steel as in sand. So it makes no difference what you hide behind, and the map maker's brick, concrete and steel are only colours.

## Approaches

- **A. Each block type has its own crater size (recommended).** A blast reaches less far into tough blocks and further into soft ones. Easy to predict, and saving, maps and online play stay as they are. The weak spot: a blast doesn't notice a wall in its way, so soft ground close behind a tough wall can still be dug out.
- **B. A blast is used up by what it passes through.** Walls shield what is behind them. More lifelike, but harder for a player to predict, slower to work out, and a much bigger change. Damage to balls ignores walls today, so the two would disagree unless that changed too.
- **C. Blocks take damage and break after several hits.** Clear to understand, but every block then needs a health value to save, send online and draw as cracks.

## Design

### Numbers

How wide a bazooka's crater is, in blocks. The same in 3D, Side View and Forts:

| Block | Today | New | Reach of a blast |
|---|---|---|---|
| Glass | 9 | 12 | 1.33 times |
| Sand, snow | 9 | 10.6 | 1.18 times |
| Grass, dirt, wood, ice, oil, charred | 9 | 9 | as now |
| Rock, brick | 9 | 6.9 | 0.77 times |
| Concrete | 9 | 5.6 | 0.63 times |
| Steel | 9 | 4.5 | half |

Every blast shrinks or grows by the same factor. All of the numbers live in one table, so a playtest can change them in one place.

### What that does to walls

Bazooka hits to get through a wall, the same in 3D and Side View:

| Wall | 4 blocks thick | 8 blocks thick | 12 blocks thick |
|---|---|---|---|
| Everything today, and dirt | 1 | 2 | 3 |
| Rock, brick, concrete | 2 | 3 | 4 |
| Steel | 2 | 4 | 6 |

Concrete is stronger than rock against the Mortar and Dynamite: a wall 3 blocks thick takes two mortar hits instead of one, and one 5 blocks thick takes two dynamites instead of one.

### What that does to real maps

Measured in a throwaway copy of the game: one bazooka hit where a ball starts, and how many hits on the same spot dig down to the water.

| Map | Blocks dug out, today → new | Hits to reach the water, today → new |
|---|---|---|
| 3D temperate | 135 → 127 | 3 → 4 |
| 3D alpine | 145 → 146 | 4 → 7 |
| 3D desert | 177 → 204 | 4 → 6 |
| 3D volcanic | 120 → 89 | 3 → 4 |
| Forts | 204 → 204 | 3 → 4 |
| Side View, Spire field | 256 → 160 | 6 → 8 |
| Side View, Construction site | 248 → 216 | 3 → 5 |
| Side View, Cavern | 248 → 160 | 2 → 3 |

Bigger blasts reach the rock below the soil, so they lose more:

| Map | Bazooka | Dynamite | Holy Grenade |
|---|---|---|---|
| 3D temperate | -8% | -19% | -25% |
| 3D volcanic | -28% | -36% | -40% |
| Forts | the same | -9% | -22% |
| Side View, Spire field | -29% | -34% | -35% |

So on soft 3D ground a bazooka feels as it does now. On rocky maps, and with big weapons, players will see smaller holes.

### Rules

- **Damage to balls doesn't change.** A blast hurts and throws balls exactly as far as now, whatever it lands on.
- **Digging tools cut everything as they do now:** Blowtorch, Drill and Dragon Uppercut. A ball driving a tunnel must always fit through it.
- **Super weapons break everything as they do now.** Otherwise the 500 kg Bomb would lose 27 to 40% of its hole on most maps.
- **Bullets** make smaller holes in tough blocks. SMG bullets don't mark steel at all, and are only a little weaker against rock.
- **A blast still blackens the edge of its crater**, except on steel and sand. Blackened rock breaks like dirt, so a second hit on the same spot makes the hole wider. It doesn't go deeper than the first did.
- The bottom layer of the map still can't be broken.
- Bridges that players build are made of rock blocks, so they get tougher too.

### Falling sand

**When it falls**
- Sand with nothing under it drops, 20 blocks a second. Sand on a slope steeper than one block down per block across slides down it. So sand flows into craters and tunnels, and comes to rest in a heap.
- A collapse slides for at most 3 seconds. Untouched slopes on desert maps are often a little too steep already, so without a limit one hit could set off a slide that creeps right across the map while everyone waits. After 3 seconds only sand with nothing under it still drops, so none is left hanging. The 3 seconds start again when something other than sand goes, such as at the next hit, but not when a buried ball climbs out: otherwise the ball could set off a new slide and lose its turn to it.
- It only starts when a block next to it goes away. A map never collapses by itself at the start of a match, and a sand roof in a player's own map holds until something hits it.
- The same in 3D and Side View, on land and under water. No sand is lost or made: it only moves.
- Sand no longer turns black, from blasts or from fire. A black crust would hold the sand up.
- Other blocks still stay where they are when the ground under them goes, as today.

**Balls**
- Sand doesn't pass through a ball. It lands on it, piles up round it and can bury it.
- Sand that came down 3 blocks or more, falling or sliding, hurts the ball it lands on: 1 health for each block of sand in 3D, 2 in Side View (where a layer over a ball has half as many blocks). At most 35 for one collapse, the same as the most a fall can cost. The number appears when the sand stops.
- A buried ball climbs out on top of the sand when its turn comes, so nobody misses a turn. "Buried" means sand right above it and no way to move a whole block. It can't climb through rock or other blocks.
- The hole it leaves can bring down a slope beside it. That slide doesn't hurt the ball that climbed out, so it keeps its turn. It hurts other balls as usual, and the next hit or blast makes sand dangerous to everyone again.
- A ball that digs with the Drill or the Blowtorch isn't hurt by the sand it brings down on itself, in that turn. Without this the Drill cost its own user up to 31 health on desert maps. Other balls are hurt as usual.
- A turn ends only once the sand has stopped, however it ends (Teleport and running out of time included), so nobody is hurt in the next player's turn.

**Other things**
- Crates and mines end up on top of the sand that lands on them.
- Sand in Forts buildings and Keeps is masonry: it doesn't fall, and loose sand doesn't fill the holes in a building.
- Computer players don't plan for falling sand.

### Forts

- **Buildings and Keeps break exactly as they do now**, whatever they are made of. The ground around them gets the new toughness.
- Why: buildings fall when they lose too many blocks, often before their health runs out. With tougher rock a Watchtower would take 3 mortar hits instead of 1, and a Wonder 4 bazookas instead of 2.
- Tried in the throwaway copy with bazooka, mortar, shotgun and dynamite on every building: with this rule each one takes the same number of hits as today.
- The cost: a castle wall breaks more easily than the same rock in a cliff.

### Map maker

- Brick, concrete, steel, glass and wood finally differ in play. Each block's tooltip says how tough it is.

### Computer players

- They choose shots by the damage to balls, which doesn't change. They never plan around craters.
- 68 pairs of matches between computer players, today's craters against the new ones, with the usual sudden death. The middle match took 14 → 16 turns on Spire field, 21 → 21 on Cavern, 8 → 7 on volcanic 3D and 9 → 9 in Forts. (Played in the throwaway copy, before the rules for super weapons and Forts buildings and before falling sand.) Repeated with everything built: 14 → 18 turns on Spire field, 6 → 6 on volcanic 3D, 8 → 8 on temperate 3D, 14 → 12 on desert 3D and 9 → 9 in Forts. Every match ended.
- With sudden death switched off, some Side View matches between computer players never get anywhere: 2 of 40 today, 4 of 40 with the new numbers. They shell each other through rock, or find no shot and skip. A person in the match can dig or move, so this piece leaves it alone.

### For the builder

- The crater code sizes the area it searches, tidies and redraws from the weapon's radius. Glass and sand reach further than that, so all three areas must use the longest reach.
- The digging tools, super weapons and Forts buildings each need a way to say "break as now".
- Damage, throws, online play and saved maps need no change: damage uses the weapon's radius, and online players receive the changed blocks from the server.
- Two existing tests use rock or brick where a crater's exact edge matters (`voxel-grid` and `rolling`). They need new positions, or dirt.

## What this changes for existing maps

- Saved maps open as before and keep their look. Rock, brick, concrete and steel in them get tougher, and sand, snow and glass softer.
- Matches may last a little longer in Side View.
- Desert maps keep more thin overhangs, because sand now breaks away further than the rock and oil above it. After 16 hits I counted about 53 more thin blocks, against 24 more today.

## Not in this piece

- Walls that shield what is behind them (approach B).
- New sounds or sparks for tough blocks.
- Weapons made for breaking rock.
- Computer players that dig their way out of a standoff.
- Snow, dirt and other blocks that fall.
- A sound or dust of its own for falling sand.
- Different toughness for fire. It only burns oil, as now.

## Tests

- Crater size for every block against the table, in 3D and Side View, with nothing cut off at the edges in glass and sand.
- A crater across two kinds of block is wide in the soft one and narrow in the tough one.
- Damage and throw are the same on every block.
- The digging tools and super weapons break every block as they do today.
- Every Forts building, the Wonder included, takes as many hits as today.
- A ball gets out of a single crater in every kind of block. (Tried in the copy: it does, sooner in tough blocks. After two or more hits on one spot it is mostly trapped, as it is today.)
- Two online players see the same crater, and the same sand.
- Sand drops, slides to a one-in-one slope, fills a crater, keeps its amount, and leaves untouched sand alone, in 3D and Side View.
- Sand from 3 blocks up or more hurts by its amount and never more than 35; a shorter drop doesn't hurt.
- A buried ball climbs out on its turn; one under a sand roof with room to walk stays where it is.
- A turn waits for the sand. Sand in a Forts building stays put.
- In the running game: a hit on each kind of block, and a wall of each building block.

## Decided by Claude (owner may override)

- All the numbers in the first table, and one set of numbers for 3D and Side View instead of two.
- Super weapons ignore toughness, and Forts buildings keep today's.
- Wood, ice and oil break like dirt.
- Which tools ignore toughness.
- Built bridges count as rock, although one is called Steel Bridge.

## Order of work

1. After underwater battles is merged, on its own branch with its own pull request.
2. Another session is splitting the big code files and is waiting for that same merge. Toughness mostly touches one other file (the map grid), so both can go on side by side.

## What the review changed

- One set of numbers instead of two. The gentler Side View numbers gave rock walls no extra protection there.
- Forts buildings keep today's toughness. The earlier limit of "a third more hits" couldn't be met, because most buildings fall after one or two.
- Super weapons ignore toughness.
- Corrected: a second hit makes a hole wider, not deeper. In Side View, SMG bullets could still have marked steel with the old numbers.
- Added: big weapons lose more than a bazooka, the wider search area, and the standoffs between computer players.
- Considered and left out: treating concrete the same as rock. They match against a bazooka, but not against the Mortar or Dynamite.
