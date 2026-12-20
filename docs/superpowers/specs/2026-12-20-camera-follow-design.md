# Camera follows your ball in Tabletop view — design

Short design for a small change. The owner approved it on 2026-12-20 ("that works").

## Intent
The owner wants the camera to follow the player's ball as it moves, so the ball never walks out of view.

## Current behaviour
In `src/render/HybridCamera.ts`, Behind and FPS Aim already lock onto the active ball.

Tabletop, the default view, eases toward the active ball at the start of each turn. Any `orbit()`, `pan()`, `panWorld()` or `adjustTargetY()` sets `userControlledThisTurn = true`, and following then stops for the rest of the turn. That includes a plain left-drag or right-drag to rotate the view. After that, walking takes the ball off screen until H (`recenter`) is pressed. Zoom doesn't stop the follow.

## Approaches
- **A. Keep following while rotating, and come back when you walk (picked).** Orbit stops breaking the follow. On your own turn, moving your ball turns the follow back on after a pan. It's small, the ball stays centred while you aim, and panning to look around still works while you stand still.
- **B. Edge-follow.** The camera holds still until the ball nears the screen edge, then pushes. It moves the camera less, but the ball isn't centred while you aim, and it needs more code. Not picked.
- **C. Always lock onto the ball in Tabletop.** The simplest option, but it takes away looking around during your turn. Not picked.

## Design (approach A)
1. **Rotating:** `orbit()` no longer sets `userControlledThisTurn`. Orbiting turns around the target, so the ball stays in view.
2. **Walking re-engages the follow:** in Tabletop, while the local player controls the turn (`isLocalPlayerControllingTurn()`) and the phase is ACTING or RETREAT, any movement of the active ball since the last frame clears `userControlledThisTurn`. That covers walking, jumping and jetpack. The camera then eases back with the existing blend.
3. **Standing still:** a pan stays where you put it.
4. **Unchanged:**
   - Turns you don't control (CPU or other players): a pan still holds.
   - Behind, FPS Aim, the action cam, the critter cams, zoom, H and the editor camera.

## Constraints and anti-goals
- **Anti-goal:** a camera that jitters or bobs on a ball that is standing still. Use a small movement threshold so resting jitter doesn't count.
- **Anti-goal:** pulling the view away from something the player panned to look at while their ball is not moving.
- **Code limit:** `src/sim` stays untouched. This is a render-only change.

## Delivery
Branch `feat/camera-follow` from `main`, with its own PR. It doesn't depend on open PRs #4 to #11, and it touches `HybridCamera.ts`, which those PRs don't change.

## Left to the builder
- The exact movement threshold.
- How to track the last position: per active unit, reset when the active unit changes.
