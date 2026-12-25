# Looking around with the mouse in 3D

From the owner's playtest of 2026-12-25: "looking while in 3d is painful, the camera should be
centered on the current ball and the mouse should be able to rotate the camera around the ball, and
allow the user to use the mouse to move the camera if a target select weapon is being used.
Otherwise, the player should be able to press a button to allow for free mouse look + rotating the camera."

This replaces "left-drag slides the view" of 2026-12-24-playtest-controls-design.md in 3D. Side View keeps it.

## What was wrong

- Left-drag slid the map: 300 px threw the ball 475 px off centre, and a rotation after that turned
  round empty ground.
- With an airstrike, napalm or super strike selected, left-drag did nothing.
- Behind the ball and in first person every drag aims, so there was no way to just look.
- Turning past a hill made the view rise by itself, at up to 200° per second.

## Design

- **Tabletop:** left-drag and right-drag both turn the view around the ball, which stays centred.
  Arrows, middle-drag and Shift-drag still slide it; it snaps back once the ball moves, or on H.
- **Picking a target** (airstrike, napalm, supers, teleport, bridge, fort slots, homing and falcon until
  they are locked): left-drag moves the map, right-drag turns it. Up to 6 px still counts as a click.
- **Homing and falcon in first person** (owner, 2026-12-25): the view changes to Tabletop to pick the target,
  and stays there. First person can be chosen again once the target is set.
- **Free look, Z or the eye button:** the mouse turns the view with no button held, and the pointer is
  captured. Z or Esc ends it.
  - Tabletop and behind: circles the ball. First person: turns on the spot.
  - It never changes the aim. In the two aiming views the view eases back when it ends, and firing ends it.
  - It ends by itself whenever the pointer is needed: weapon drawer, build tray, menus, picking a target.
  - It is off while a hussar flies, which has its own view.
- **Behind view in fog:** it no longer follows a ball you cannot see (it showed where a hidden CPU ball was).
- The rise behind hills is a third slower.
- **Q / E turn the camera** left and right, on any turn (owner, 2026-12-25). In the behind and first-person views
  they turn the aim with it, as the arrows do there; in free look, or on another team's turn, only the view.
  Side View cannot turn. They no longer change weapon: 1-9 and the drawer do.
- **Tab opens the weapon drawer again** and T switches ball, swapping the two keys of
  2026-12-24-playtest-controls-design.md.

## Approaches considered

- Free look as a toggle (picked), or only while a key is held. A toggle leaves the hand free to walk and aim.
- Capturing the pointer (picked), or following the visible one, which stops at the edge of the window. If the
  browser refuses the capture, free look still works that way.
- In first person, turning on the spot (picked), or switching to the outside view.
