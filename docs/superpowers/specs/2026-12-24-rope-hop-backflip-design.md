# Rope, hop and backflip (TASK-29)

Date: 2026-12-24. Branch `feat/rope` from main 4929a6d.

This is piece 2 of the 2D programme. The owner approved its outline in
`2026-12-23-side-view-and-rope-design.md`; this fills in the details. Where the two differ, this one
wins, and the differences are listed under "Changes from the outline".

## Why

Movement should be half the game: getting to the right spot matters more than the shot. The rope lets
a player cross gaps, climb, and drop in somewhere unexpected, in Side View and in 3D.

## The rope

**Getting it.** A weapon-panel item, "Rope", for every team in every mode, Forts included, with
unlimited ammo. It isn't in crates. It is also the ninth slot of the quick bar, on key 9, so you can
switch between the rope and a weapon without opening the panel. Using it doesn't end the turn, and the
turn timer keeps running. It stays selected until you pick something else.

**Firing.** F fires it along the aim: the angle in Side View, yaw and pitch in 3D.
- It sticks at once to the first solid block within 30 blocks. It passes through balls, crates and mines.
- With nothing in reach it snaps back, and that try costs nothing.
- Each time it sticks uses one of **5 latches per turn**. Missing or letting go uses none.
- While the rope is selected, a small ring marks the block it would stick to. No ring means out of reach.
- Fired from the ground at a hold 30° or more above level, it reels you in until the bottom of your swing
  is about 1.5 blocks off the ground, if there is room. Straight up, that is a short lift. At 45° it pulls
  you off your feet and into a swing. Pressing a reel key stops the pull.
- With a lower hold (level with you, say, across a gap) you stay standing. You can walk with the rope
  attached, as far as it reaches, and step off the edge into a swing.

**Swinging.** The ball hangs under gravity and swings. The rope reels out to at most 30 blocks in
total, counted along its bends.

| | Side View | 3D, Tabletop view | 3D, Behind and FPS views |
|---|---|---|---|
| Swing | A/D or ←/→ | W/A/S/D, relative to the camera | W/A/S/D, relative to the aim |
| Climb / go down | Q/E, W/S or ↑/↓ | Q/E or ↑/↓ | Q/E or ↑/↓ |
| Aim | I/K or right-drag, at any time; W/S when not hanging. The shot goes the way you last pressed A/D | Point at a block with the mouse, or I/J/K/L, at any time | I/J/K/L, mouse drag or ←/→, at any time |
| Let go | Space or F | Space or F | Space or F |

- **Climbing takes you onto the ledge** (added 2026-12-25). Keep holding "up" at the top and the ball hops onto
  the edge by itself, if the rock ends within 2.5 blocks above the hold and there is room to stand. An
  edge in the way doesn't stop the climb: the ball slides out from under it.
- **Climbing keeps the swing calm** (2026-12-25). A shorter rope would swing the ball faster and faster; that
  extra speed is taken off again.
- **No slack in the way** (2026-12-25): "up" takes in a loose rope at once, and "down" pays out only a tight
  one, so neither key seems dead and the ball isn't dropped and jerked.
- **The hop onto a ledge ends where it lands** (2026-12-25): a swing key still down after it does nothing
  until it is pressed again, so it doesn't roll the ball off again.
- **Views** (2026-12-25): on a rope the behind view glides in front of a wall that swings past instead of
  jumping there; in first person the rope starts 1.5 blocks ahead of the eye.
- **Going down is as steady as going up** (2026-12-25): the ball keeps up with the rope instead of falling
  after it. Going down doesn't let go, and holding "up" never does unless it ends on a ledge.
- **The arrows look around, except while you hang** (updated for the controls of 2026-12-24). The view
  snaps back whenever the ball moves, so sliding it during a swing would do nothing anyway.
- **Pointing in Tabletop:** with the rope selected, the ball aims at the block under the mouse pointer
  and keeps aiming at it while it swings or flies. Dragging still moves the camera. If the pointer
  isn't over a block, the aim keys work as today.
- **When you stop reeling in, you stop there.** The reel's speed doesn't throw you further up.
- **Swinging never turns the aim** in 3D, and neither does steering in the air after letting go.
- **Q/E climb only while you hang** (2026-12-25, the owner's choice of keys); off the rope they turn the camera.
- **A climbing key still held when you let go** does nothing until you press it again. Otherwise it would
  start tilting your aim or turning the camera.
- **In Side View, ←/→ still held when you let go** do nothing until you press them again. Otherwise the view
  would slide away from the flying ball. A and D keep steering.

**Corners.** When the rope meets a corner it bends around it, and you swing from the corner. It
straightens again when you swing back. It never passes through rock.

**On screen.** The usual prompt line shows the latches left and the keys: swing, up and down, let go. A
first-time player's hint says the same while they hang. The Controls panel lists the rope, climbing it, the hop
and the backflip.

**Bumping into things.** Hitting a wall, ceiling or the ground bounces the ball off softly, without
damage. Skimming the ground doesn't end the swing.

**Letting go.** Space or F lets go and keeps all the ball's speed. F again in mid-air fires a new
latch. In the air after that:
- pressing nothing, or the way you are flying, never slows you;
- pressing sideways in 3D bends the flight without losing speed;
- pressing against the flight brakes, as strongly as air steering does today.

Ordinary jumps feel as they do now, because they are never faster than the keys can push.

**It also lets go when:**
- the ball has swung and then come to rest on the ground for 0.3 seconds;
- the turn timer runs out, you skip the turn, the ball is hurt, or it sets off a mine.

**Landing before the next turn.** If the turn ends while the ball is in the air, on the rope or not,
the next turn waits until it has landed. Today a ball that is in the air when time runs out can land,
and be hurt, during the next player's turn. Waiting for the landing gives no Retreat Time and draws no
turret fire in Forts, because the player didn't attack. The same goes for a jetpack or glide chute that
is still in the air when time runs out.

**Falling.** Fall damage counts from where you let go, or from the top of the arc after that. The
existing 9-block limit and the rule that hurting yourself ends your turn both stay. A new latch before
you land saves you. Touching the sea drowns you, on the rope or off it, as today.

**Not while hanging:** changing weapon, or firing one. Both work as soon as you let go, also in
mid-air, as they do after a jump today.

**Camera in Side View.** While the rope is selected or in use, the view widens just enough to show the
ball and the ring or the anchor, clear of the timer and the weapon bar, then goes back to the player's own zoom. At the normal zoom only about
16 blocks above the ball fit on screen, so a long rope would stick somewhere you can't see.

**Not in Retreat Time:** the rope can't be used then, like every other weapon-panel item. The hop
and the backflip can.

## Hop and backflip

Both views, active ball only, whenever it can jump today (so not while knocked, charging a shot or
picking a target).

- **Space while walking:** jumps the way you are walking, as today.
- **Space while standing:** hops forward the way the ball faces, about 4 blocks on flat ground.
  Today this is a jump straight up. You can still steer in the air. The hop keeps pushing forward until
  it lands, so it climbs a step up to 2 blocks high.
- **Space twice within 0.3 seconds:** a backflip, from standing or walking. It peaks about 5 blocks
  above the take-off point (a jump peaks at about 3) and lands about 3 blocks behind it. The hop starts
  at once and turns into the backflip on the second press, so a single press never feels late. The
  movement keys do nothing until the top of the flip. A key you were already holding stays off until you
  let go of it and press it again; otherwise a flip while walking would carry you forward. Like the hop,
  it keeps pushing until it lands, so it can put you on a ledge behind you up to 4 blocks high.
- A press only counts as the first of the two when the ball is on the ground. Pressing Space just before
  you land and again just after gives a normal hop.
- A second press that comes when there is no hop to turn around does what Space does. No press is lost.
- **Tapping Shift** also jumps today. It keeps doing that, but it does nothing while hanging and never
  counts towards a backflip, so moving the camera can't drop you.
- The Space press that lets go of the rope never starts a hop or counts towards a backflip.
- Neither move causes fall damage on level ground.
- With the jetpack on, Space is thrust, as today.

## Rope Anchors setting

"Rope Anchors": **Off** (default) / Everywhere, in local setup and the multiplayer lobby, shown when
the match type is Side View.

With **Everywhere**, the map maker adds floating rocks or girders until every stretch of walkable
ground has a solid block within 30 blocks at 30° or more above level. These places are exempt: the tops
of structures, and ground within 20 blocks of the top of the map. The same seed gives the same map
for everyone in a match. The added pieces are small, and only as many as needed, so high shots and
falling crates still get through. A block closer than 3 blocks doesn't count as a hold, and tunnels too
low to have one are exempt too. Land under a structure counts as ground. Balls and crates never start on
the added rocks, or on the ground right under them. Custom Match remembers the setting like its other settings. With
**Off**, a seed gives exactly the map it gives today.

The setting works in Side View only. 3D maps get it later (TASK-50); their structures (TASK-31) are there with it on or off.

## Online and fog

- The server runs the rope; players' browsers draw it. Swinging therefore has the same delay as
  walking and the jetpack online.
- The player's browser spots the double press and tells the server, which checks that the ball is still
  in that hop. Network delay then can't turn a backflip into a hop off a ledge.
- In fog, a hidden ball's rope is hidden too, and so is the fact that it was fired. A visible ball's
  whole rope is drawn.
- The ring is shown only to the player aiming.

## What I measured

Rough throwaway tests on today's code:

| Map (medium) | Ground with an anchor within 30 blocks |
|---|---|
| Side View: Spires / Construction / Cavern | 73% / 75% / 81% |
| 3D: Alpine Ridge / Archipelago / Canyon Mesa | 81% / 65% / 59% |
| 3D: Fjord Strait / Peninsula | 52% / 38% |

- **The rope is useful in 3D now,** before the 3D structures exist: cliffs and hills give it holds.
- **Swings:** pumping from a dead hang takes 3–5 seconds to swing wide. Letting go at the best moment
  throws the ball about 20–45 blocks, depending on rope length. A medium strip is 256 blocks wide.
- **Landing:** with today's fall limit, the best throw that doesn't hurt you is 37–44 blocks on a 15–25
  block rope. Only the most extreme throws hurt, so the limit stays.
- **Hops:** a single push can't climb a 2-block step, because the wall stops it. A hop that keeps
  pushing can.
- **Corners:** a first version let the rope cross rock in under 0.4% of steps. The version in the plan
  picks the exact corner to bend around. With standing, walking and the pull included, 18,157 random
  ropes on six kinds of map bent 38,333 times, and neither the ball nor the rope was ever inside rock.
- **Diagonal shots:** a fixed 1.5-block pull left you standing on the ground with a slack rope after a
  45–60° shot. Reeling in until the swing clears the ground gives a swing 9–39 blocks wide straight away.
- **Rope Anchors:** on 360 generated strips, 1–6 added rocks per map were enough, over at most 15% of the
  width, and no ground was left without a hold.
- **Backflip:** it peaks at 4.9 blocks and lands 3.0 behind, whether the second press comes at once or
  after 0.3 seconds, standing or walking.
- **Cost:** about 0.002–0.01 ms per step.

## Approaches

**Corners.**
1. **Bend around them (chosen).** It is how roping in the classics works, and lets you swing in under
   a ledge.
2. Break the rope when something blocks it. Simplest, but every overhang lip would drop you.
3. Let the rope pass through rock. It looks broken, and you could swing from places you shouldn't reach.

**Backflip timing.**
1. **Hop at once, turn it into a backflip on the second press (chosen).**
2. Wait 0.3 seconds to see whether a second press comes. Every hop would feel late.

**Aiming in 3D's Tabletop view while hanging.**
1. **Point at a block (chosen).** The other weapons that need a spot already work this way.
2. Arrow keys only. ↑/↓ are taken by reeling, so you could turn but not tilt until you let go.
3. Switch to the Behind view when the rope is picked. You would lose sight of where you are going.

**Where the rope lives in the code.**
1. **An active tool, like the jetpack and the glide chute (chosen).** Turn rules, fog and the online
   snapshot already have a place for one. The rope still needs its own checks there, its own on-screen
   prompt, and a new "reel" input.
2. A movement state on the ball, as the outline said. It would need its own version of all of that.

## Changes from the outline

- F lets go too, not only Space, so one key can fire, let go and fire again.
- Touching the ground doesn't end the rope; coming to rest on it does.
- The rope bends around corners. The outline didn't say.
- In 3D all four movement keys swing. The outline only had left and right for swinging. Q/E climb since
  2026-12-25; before that only ↑/↓ did, which still work and are the controller's right stick.
- The ring that marks where the rope would stick is new, and so is pointing at a block in Tabletop.
- The Side View camera widens for the rope.
- The rope has its own quick-bar slot, key 9.
- A turn that ends in mid-air waits for the landing, for every jump and not only the rope.
- The rope is an active tool in the code instead of a movement state.

## Numbers to tune by playing

Reach 30 blocks, 5 latches, swing push 12 blocks/s², reel speed 10 blocks/s, top speed 30 blocks/s,
bounce 35%, hop 4 blocks, backflip 5 high and 3 back, double press 0.3 s. Each is one named constant.

## Known limits

- **Online, letting go takes effect after the network delay.** At top speed that is about 1.5 blocks for
  every 50 ms, so long-distance games need a little anticipation. On a local network you won't notice.
- **Online, pointing at a block while you fly** aims from where you see the ball, which is slightly behind
  where the server has it. A shot at top speed can miss the marked block.
- **Online, letting go with F and firing again very fast** can arrive together and count as one long press.
  Space and F that reach the server in the same tick lose the F press too.
- **In Forts, walls no longer keep a ball out,** because it can swing over them. The jetpack already
  does this twice per match. Watch it in the playtest.
- **CPU teams don't rope,** so a player who does has an edge over them.

## Non-goals

- The CPU using the rope.
- Firing or dropping weapons while hanging.
- Forts maps getting extra anchors. The rope itself works there.
- New sounds: those belong to the sounds branch. The rope reuses existing ones.
- New art copied from any other game.

## Anti-goals

- Slower CPU turns or a lower frame rate.
- Any change to existing maps or seeds when Rope Anchors is off.
- Different behaviour locally and online.

## Done means

- Every rule above has a test, including: the ball is never inside rock after random swings on every
  strip style and several 3D maps; speed is kept on letting go; the sixth latch is refused; the timer
  running out or skipping in mid-air waits for the landing, and the turn still ends.
- Random swings never leave the rope passing through rock.
- Maps with Rope Anchors on pass the overhead check for many seeds, and maps with it off are
  identical to today's.
- A match over the real server shows the same swing to both players, and nothing of it to an opponent
  in fog.
- In a real browser: crossing a gap by rope in Side View and in 3D, a hop, a backflip, no page errors.
- The owner has played it and tuned the numbers.

## Left to the builder

How bends are detected, how the anchors are placed, the rope's and ring's exact look, the item's icon
and place in the panel.
