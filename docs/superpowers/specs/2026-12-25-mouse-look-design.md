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

## Feel fixes (playtest of 2026-12-25)

- **Shotgun:** one press fires one shell. F still held when the first had landed fired the second about 34 ms later.
- **Your own hits:** the view stays where your shot landed for 1.5 s of your retreat, then goes back to your ball.
  A grenade or mortar is followed until it has gone off. Moving, sliding the view or H ends it at once. An instant shot does this only from Tabletop and Side View;
  in the behind and first-person views you already look at the hit.
- **Behind view** looks over the ball instead of up along the aim, which hid the ball under the weapon bar and
  showed only sky for a lob.
  Where the ground behind the ball would hide it, the view rises until the ball shows, and comes down again only
  as far as the ball stays in sight. If the ball gets hidden and the normal height shows it, it goes back to that.
- **Tabletop hides your own name tag and marker while you aim**, because they covered the aim arrow. Other players
  still see them, and your health is on the card at the top left.
- **Aim keys** start at a fifth of their speed and reach full speed after 0.35 s, so a tap turns about 1°.
- **Q / E and the wheel** ease in and out. A wheel notch zooms by about 15 % of the distance, near or far.
- **The view sets off gently** when what it follows jumps more than 6 blocks: another ball, a crate, a far explosion.
- **Space up to 0.15 s before landing** hops on landing. The shared engine remembers it, so it works online too.

## Approaches considered

- Free look as a toggle (picked), or only while a key is held. A toggle leaves the hand free to walk and aim.
- Capturing the pointer (picked), or following the visible one, which stops at the edge of the window. If the
  browser refuses the capture, free look still works that way.
- In first person, turning on the spot (picked), or switching to the outside view.
