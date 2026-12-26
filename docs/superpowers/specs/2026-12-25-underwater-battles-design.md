# Underwater battles

Status: approved by the owner 2026-12-25. It builds on the shoes (`feat/shoes`), and comes after skipping shots.

## Why

The owner asked for battles under water: underwater weapons, the snorkel and water shoes put to use, and a scuba tank with flippers so balls can swim freely for a time and attack others down there.

## What has to change first: the sea is too shallow

Measured on ready-made maps: every sea is **3 blocks deep**, 2 in Forts. A ball is about 2 blocks tall. There is nothing to swim in. So this piece starts with deep seas:

- A match rule, **Sea: Random / Normal / Deep**, for every map built from a seed: 3D, Side View and Forts. Deep makes the water 15 blocks deep by lifting the land and the surface 12 blocks. **Random**, the usual setting, gives each sea and each lake its own depth of 3 to 15 blocks, drawn from the map's seed (the owner asked for this on 2026-12-25). Two bodies of water of the same size in 3D and Forts get the same depth, so a mirrored Forts map stays fair. The shore goes down one block at a time, so a ball in water shoes can walk in and out.
- Side View has sea only at its two ends, about 15% of the map. It gets a new map style, **Lagoon**: two shores with a deep sea between them.
- Maps from the editor keep the water level their maker set. The editor itself, and Practice, start with a normal sea. The Lagoon is always 15 deep.

## The gear

| | Water Shoes & Snorkel (built) | Scuba Tank & Flippers (new) |
|---|---|---|
| Each team starts with | 1 | 1 |
| Lasts | 2 of the ball's turns | 3 of the ball's turns |
| Depth | 6 blocks | any |
| Moves | walks on the bottom | swims every way, 7 blocks a second |

Swimming: move keys as usual, Space up, Shift down (the same as flying in the map editor). Let go and the ball hangs still. It can't swim out into the air; it climbs ashore. It takes the same single place as shoes, so putting it on replaces them. Both are also in crates.

**One change to the shoes.** Now a ball must be ashore at the end of every turn. For battles, someone has to be down there on the other team's turn. So a ball may stay under between turns, and drowns only if its gear **runs out** while it is under. The "Get ashore" message then shows only on the last turn.

## Fighting

Usable by a ball under water:

| Weapon | Each team | What it does |
|---|---|---|
| Baseball Bat, Dragon Uppercut, Diplomatic Poke, Nordic Battle Axe | as now | as on land |
| **Torpedo** (new) | 2 | Runs straight, any direction, through water only. Same blast as a Bazooka. Fired from land into the sea, it levels out and runs on |
| **Depth Charge** (new) | 2 | Sinks slowly and bursts on a ball or the bottom. Thrown from land, or let go while swimming. A bit stronger than a Grenade, with a wider blast |

Everything else stays shut under water, and its slot is greyed out.

From land, the Torpedo and Depth Charge reach a diver. So do guns and any blast close enough, as they do today. Missiles and grenades still sink or skip. Being under water is good cover, not perfect cover.

A ball hit under water is thrown less far, because water slows it, and takes no fall damage.

## Computer players

They don't dive. They do use Depth Charges and Torpedoes against a ball under water, or three turns of diving would be three turns of safety.

## Approaches considered

1. **Two new weapons plus the hand weapons (recommended).** Few new things to learn, and each does a clear job: Torpedo between divers, Depth Charge from above.
2. Every weapon works under water, slower. More to do down there, but about 40 weapons to rebalance, and the sea stops feeling different.
3. A separate underwater mode. Clean, but the fun is in going from land to sea in one match.

## Calls I made

- Air is counted in turns, like the shoes, not in seconds: a player thinking about a shot shouldn't drown for it.
- No harpoon gun yet. It would do nearly the same job as the Torpedo.
- In a normal 3-deep sea the gear still works, but there is little point to it.

## Order of work

1. Deep seas and the Lagoon map style
2. Scuba gear, swimming, and staying under between turns
3. Torpedo, Depth Charge, and computer players using them

Each can be played and judged on its own.
