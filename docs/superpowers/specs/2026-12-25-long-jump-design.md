# Long jump

Date: 2026-12-25. Approved by the owner in chat ("Build it").

The backflip (Space twice) is already in the game (2026-12-24-rope-hop-backflip-design.md). This adds
Mario 64's other two crouch jumps on **Shift+Space**, in 3D and Side View:

- **While walking:** a long jump. About 13 blocks on flat ground (12 in the air, 1 skidding), about 2
  high. A running jump today is about 8 far and 3 high.
- **While standing:** a backflip, the same one as Space twice.

The long jump is committed: the walking keys neither steer nor turn the ball until it is over. It
ends in a half-second skid with no walking or jumping, so chaining long jumps does not replace walking.
It goes the way the ball is walking. A press just before landing waits, like an ordinary jump.

Also:
- **Tapping Shift no longer jumps.** Shift now means "crouch", and releasing it after a long jump
  would have hopped again.
- **Controller:** hold the left trigger and press A. **Phone:** a Long button beside Jump.
- The CPU does not use it.

On the wire a long jump is an ordinary jump press with one more flag (`longJumpPressed`), so letting
go of the rope, charging a shot and turn resets treat it as any other jump.
