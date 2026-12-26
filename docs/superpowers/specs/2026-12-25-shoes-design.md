# Shoes: running, ice, water and climbing

Status: approved by the owner 2026-12-25 and built on `feat/shoes`. Underwater battles and shots that skip across water come next, as their own design. It gets its own branch and pull request, on top of ground grip (PR #77), because ice shoes need the ice block.

## Why

The owner asked for four pairs of shoes that let a ball go where it otherwise can't, or get there sooner:

- running shoes: faster for a number of turns
- ice shoes: no slipping on ice
- water shoes and a snorkel: walk up to 6 blocks under water
- climbing shoes: up hills and walls

This is the second of three pieces: grip (built), **shoes**, then how tough each block is against explosions.

## How it plays

1. Open the arsenal, pick a pair under **Digging & Mobility**, and press Fire. The ball puts them on. It costs one pair from the team's stock and no shot, so the ball can still attack this turn.
2. The ball wears them for **2 of its own turns**: this one and its next. They stay on during everyone else's turns in between.
3. A ball wears one pair at a time. A new pair replaces the old one, which is lost. Pressing Fire on the pair it is already wearing does nothing.
4. A badge beside the ball's name shows the pair and the turns left, for example `👟 2`. Everyone who can see the ball can see its shoes.

Why 2 turns: in five simulated 4 v 4 matches (4 to 15 rounds long), 32 of the 40 balls got 3 turns of their own or fewer. Three turns would usually mean "for the rest of the match".

## The four pairs

| Pair | Each team starts with | What it does |
|---|---|---|
| 👟 Running Shoes | 2 | Half as fast again on foot |
| ⛸️ Ice Shoes | 1, only on maps with ice | Ice is like grass |
| 🤿 Water Shoes & Snorkel | 1 | Walk on the seabed, up to 6 blocks deep |
| 🧗 Climbing Shoes | 2 | Walk straight up walls |

All four can also turn up in crates (ice shoes only on maps with ice). In Forts, teams start with none.

### Running Shoes

- Walking speed × 1.5 on every kind of ground. Sand still slows the ball, by the same quarter. On ice and oil the ball reaches a higher speed but is no better at stopping, so it slides further.
- Jumps made while walking carry further, because the ball takes off faster: about 12 blocks instead of 8. A long jump (Shift+Space) goes 18 blocks instead of 12.
- A standing hop, a backflip, the rope, the jetpack, the Pogo Stick and being knocked about are unchanged.

Speed alone matters less than it sounds. With a 45-second turn a ball can already cross a small map three times. The real gains are the longer jumps and the 5 seconds to get away after a shot: about 71 blocks instead of 48.

### Ice Shoes

- On ice, the ball walks, stops and skids after a hit as it does on grass.
- They do nothing on oil. Oil stays the ground nobody can stand firm on.

### Water Shoes & Snorkel

- The ball walks and jumps on the seabed as it does on land. It drowns only when its feet are more than 6 blocks below the surface.
- Being knocked into the sea no longer kills it.
- **It must be ashore when its own turn ends, or it drowns.** Knocked in during someone else's turn, it has until the end of its own next turn.
- **Weapons and gear don't work under water.** Only walking and jumping do. A rope, jetpack or other gear still running when the ball goes under switches off.
- While the ball is under water, a warning reads "Get ashore before your turn ends".

The ashore rule is there because shells vanish at the surface. Without it, the seabed would be the safest place on the map. Guns and blasts near the shore can still reach a ball down there.

The seas on generated maps are 3 to 4 blocks deep, so 6 covers all of them at the start. It stops being enough when the sea rises: 2.5 blocks a round in sudden death, 3.5 from a Nuke. In 3D the ball can walk ashore from anywhere. In Side View about a third of the seabed needs a jump to get out. The furthest point from land was 82 blocks, under 9 seconds of walking.

A ball 6 blocks down is easy to see in both views, so the sea needs no new artwork.

### Climbing Shoes

- Walk into a wall and the ball goes straight up it at 5 blocks a second, for as long as the key is held. At the top it carries on over the edge. A 12-block wall takes about 3 seconds and a 30-block one about 7.
- Brushing along a wall at a shallow angle doesn't start a climb. The wall has to block more than half of the movement.
- Jumping at a wall and holding the key catches it.
- Letting go drops the ball. The fall counts from where it let go, and up to 14 blocks is free, as now.
- Charging a shot lets go of the wall, because a ball stands still to charge.
- Overhangs stop the climb. A hit knocks the ball off.

On generated maps, walking got a ball up almost none of the walls of 3 or more blocks, jumping got it up some, and climbing shoes got it up most:

| Walls of 3+ blocks | Jumping | Climbing shoes |
|---|---|---|
| 3D (153 walls) | 49% | 78% |
| Side View (1,021 walls) | 11% | 52% |

Nearly all the rest had an overhang or a hole in the way.

## Looks and sound

- A small pair of shoes at the foot of the ball: red trainers, pale blue ice boots with spikes, brown climbing boots. Water shoes are yellow flippers with a snorkel. One shoe shape in four colours, plus the snorkel.
- Putting a pair on uses the sound and sparkle the other one-turn gear has.

## Approaches

- **A. Items in the arsenal, worn by one ball for 2 turns.** Works like Lunar Boots: a free action from the weapon bar. The player decides when a pair is worth it, and crates, custom match settings and online play already handle such items. It adds four more slots to a group that has eleven. **Recommended, and what this document describes.**
- **B. Each ball picks a pair before the match and wears it throughout.** No turns to count, but it needs a new screen before every match, players choose before seeing the map, and "for x turns" is lost.
- **C. Pairs lie on the map and a ball puts one on by walking over it.** Gives the map points of interest, but luck decides who gets them, and most maps would need places chosen for them.

## Not in this piece

- **CPU players don't put shoes on.** They play as they do now. Teaching them when a pair is worth it is its own job.
- No swimming, no hanging on a wall without holding the key, no shoes that work on oil.
- Shoes don't change the rope, the jetpack, the Pogo Stick or falls on land. For a ball in water shoes, water breaks the fall: without that, dropping 7 blocks into the sea hurt a little, which ends the turn, and the ball drowned there and then.

## For the builder

- The pair and its turns left belong to the ball, optional like `moveState`, and are sent online with the rest of it.
- Everything about walking and climbing happens in `stepUnitMovement`. Climbing belongs where a blocked move sets the speed to 0. There it can already tell a wall from a one-block step. A first try outside that place fired on every small step and made hills harder.
- "Does this ball drown here" is asked in four places: walking (which the jetpack and glide chute also use), the rope, the blowtorch, and the rising sea. All four must know about the shoes, so it should be one question about the ball, not about a height.
- The end of the ball's own turn is one place, `enterTurnEnd`. The drowning check there comes before the turn count goes down.
- Without shoes, everything must stay exactly as it is.
- Adding to the crate list changes which crates an existing seed gives.

## How we know it works

- Running: a ball walks at 14.25 blocks a second, a walking jump carries about 12 blocks and a long jump about 18.
- Ice: a ball in ice shoes stops on ice within a block, walking or after a hit. On oil it slides as before.
- Water: a ball walks across a sea 6 deep and out again. At 7 deep it drowns. Still under water when its turn ends, it drowns. Knocked in on someone else's turn, it lives until its own.
- Water: Fire and gear do nothing under water.
- Climbing: over a 12-block wall in about 3 seconds, stopped by an overhang, not triggered by one-block steps or by brushing a wall, dropped by letting go.
- Turns: on for this turn and the next one of the same ball, off after that, replaced by a new pair.
- A ball without shoes moves exactly as before.
- In the running game, in 3D and Side View: each pair put on, used and worn out, and one online match with each pair.

## Calls I made, to check while reading

1. **2 turns**, not the 3 I first suggested, because most balls get 3 turns or fewer in a whole match.
2. **Ashore by the end of your own turn**, and no weapons under water.
3. **Ice shoes only on maps with ice**, so nobody carries a pair that does nothing.
4. **The starting numbers**: 2 running, 1 ice, 1 water, 2 climbing.
5. **Running shoes stretch jumps too**, including the long jump.
6. **CPU players don't use shoes** for now.
