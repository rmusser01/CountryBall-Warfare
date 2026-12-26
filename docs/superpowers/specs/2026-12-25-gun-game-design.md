# Gun game — short design (2026-12-25)

## Intent
A switch that turns an ordinary 3D or Side View match into a race up a ladder of weapons.
The owner chose: a kill moves you up, and beaten balls come back. Everything else below is a
proposal until the owner approves it.

## Approaches
- **A switch on top of the normal modes (picked).** One `gunGame` flag in the match setup; maps,
  turns, CPU and online stay as they are.
- A fourth game mode beside 3D, Forts and Side View. It would need its own flat and side variants
  and setup screens, for the same rules.
- A built-in rule set. Rule sets only hold health and ammo; they cannot express a ladder or a ball
  coming back.

## Rules
- Ladder, per team: Bazooka, Grenade, Shotgun, Mortar, Sticky Clay, Sniper Rifle, Dynamite,
  Baseball Bat. A team holds only its current weapon, with unlimited ammo.
- Movement tools stay, with their usual ammo: Blowtorch, Drill, Jetpack, Rope, Teleport,
  Steel Bridge, Glide Chute. Everything else is empty.
  Changed while building: Teleport is unlimited (it still costs the turn). With two a match, balls
  on separate islands or ledges never met and a computer team stalled for good.
- An enemy ball beaten during your turn (blast, fall or sea) moves you up one step, at most one
  step a turn, so no weapon is skipped.
- Losing one of your own balls on your turn moves you back one step.
- Winning: beat an enemy ball while you hold the Baseball Bat. There is no win by wiping a team out.
- A beaten ball comes back at full health at the start of its team's next turn, on open ground
  as far from enemy balls as it can find, so it acts before it can be hit again.
- Starting health: turning gun game on sets it to 50 (still changeable). Most hits then need two
  to finish a ball: about 16 good hits to win.
- Off in gun game: sudden death, super weapons, weapon crates (health crates still drop),
  the match's own ammo changes.

## Where it shows
- A "Gun game" checkbox in match setup and in the online lobby, for 3D and Side View.
  Not Forts or the practice range.
- Each team's panel shows its step and weapon, e.g. "3/8 Shotgun". The number keys, weapon list
  and touch buttons need nothing new: the other weapons are simply empty.

## Not doing
Editing the ladder, per-ball ladders, knife-style "steal a level", respawn protection, a round
limit, Forts support.

## To check while building
- The computer player has all eight weapons in its plans, but the last two need it close. Watch a
  CPU match reach the Dynamite and Bat steps; if it stands still, it needs to walk or teleport in.
- Jetpack has limited ammo, which a long match may use up.

## Left to the builder
Field names, where the checkbox sits, the wording of the step line.
