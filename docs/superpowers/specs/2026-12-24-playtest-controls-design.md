# Playtest controls: torch fuel, ball select, look keys

From the owner's playtest of 2026-12-24. Approved in chat (aim keys: I J K L).

## 1. Blowtorch burns until its fuel is used

- Breaking into open air no longer ends it. It ends when the 2.6 s of fuel run
  out, on a second F press, or when the ball is hurt (long fall, water, fort).
- While the flame is cutting nothing, the ball walks and falls by the normal
  physics in the direction the torch points, so it never hovers or flies. When
  the flame bites terrain again, the torch drives the ball as before.
- The drill is unchanged.

## 2. Tab picks your ball (match setting, on by default)

- Tab selects the next living ball of your team, until you first move, jump or
  attack. Aiming and choosing a weapon do not lock the choice.
- The turn order for later turns is unchanged.
- Setting "Ball select" in Custom Match and the online lobby.
- CPU teams do not use it.
- The weapon drawer moves from Tab to T.

## 3. Looking around

- In the overview and Side View cameras, the arrows and left-drag slide the
  view. It snaps back to the ball when the ball moves (existing pan rule).
- Right-drag still rotates the overview, and still aims in Side View.
- I / K tilt the aim and J / L turn it, everywhere. They also steer the torch
  and the guided critter.
- Behind-the-ball and first-person cameras cannot slide, so arrows and drag
  keep aiming there.
- Side View: walk with A / D, tilt with W / S or I / K.

## Approaches considered

- Aim keys: separate I J K L (picked) or Shift+arrows to look. Shift+arrows
  needs no new keys but leaves the plain arrows not looking around.
- Torch in the open: normal physics (picked), or keep flying along the aim,
  which would turn the torch into a jetpack.
