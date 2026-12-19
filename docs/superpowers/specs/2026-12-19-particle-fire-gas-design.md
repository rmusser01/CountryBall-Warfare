# Particle fire & gas — design

Status: approved by the owner on 2026-12-19, revised the same day after a pre-build review.
Branch `feat/particle-fx`, built on the trial branch `spike/particle-fire` (commit ca581d5)
and stacked on PR #5 (`feat/fire-gas`).

## Intent

The owner played the particle-fire trial next to the PR #5 mesh fire and chose particles. They want:

- particle fire, as the only fire look;
- particles for chemical bombs too;
- flames covering the **entire** burning area, like ground fire in their reference clip
  (a Worms Armageddon weapons video at 2:34). That scene is taken to be a dense carpet of small
  flames over all the ground the fire landed on, not separate torches. The clip is a mood
  reference only: no art, sprites or look are copied.

Why: the PR #5 fire reads as pale cones on flat discs on light ground, and its flames cover
only about 0.4 blocks around each ember. A ball standing on flat ground gets burned out to
about 1.23 blocks. The ground that burns you looks safe.

## How far fire reaches

Damage is checked from the ember to the ball's **centre**: 3D distance ≤
`FIRE_EMBER_BURN_RADIUS` (1.65). Both heights are measured above the top of the block they
stand on:
- An ember rests 0.1 above it.
- A ball's centre rests `UNIT_COLLISION_RADIUS` (1.2) above it.

So a ball standing on block-top height `sy` is burned when
`hypot(dx, dz, sy + 1.2 - ember.y) ≤ 1.65`. That gives these sideways reaches:

| Ball stands on | Sideways reach |
|---|---|
| The ember's own level | ≈ 1.23 |
| One block lower | ≈ 1.65 |
| Two blocks lower | ≈ 1.38 |
| A step up, or three or more blocks lower | 0 |

This "standing ball" test is what decides where flames are drawn.

## Goals

- Every burning ember fills its burn area with flames that sit on the blocks. The burn area is
  the ground where a standing ball would be burned, per the table above. Overlapping areas merge
  into one sheet. A visible gap is truly safe.
- Smoke rises from the whole burning area.
- Napalm canister shatter is a particle burst (flash, burning droplets with trails, sparks, smoke).
- Mustard gas renders as drifting haze inside the damage ellipsoid. The faint shell that
  marks the exact boundary stays, and the haze thins with turns left (`gasCloudOpacityScale`).
- A gas canister release also gets a particle puff.

## Non-goals

- The poison super (Wave 4) is not wired into the game; it gets no particles now.
- No change to sim, damage, durations or the network protocol. This is render-only.
- No GPU-simulated particles and no particle library.

## Anti-goals

- Fire drawn where it does not hurt, or no fire where it does.
- Flames floating in the air over a drop, or hidden inside a slope.
- Particles revealing a hazard the viewer cannot see through the fog of war, including after
  the viewing team changes on a shared screen.
- A full Napalm Strike dropping the frame rate on the owner's slowest machine, or a
  first-person camera inside gas or next to fire filling the screen with huge sprites.

## Approaches

1. **Per-ember burn area (chosen).** Each visible ember emits flames at random ground spots
   around it. A spot counts only where a standing ball would be burned. What you see is where
   you get hurt, by construction: the same rule PR #5 used for the gas shell.
2. Fill the hull around all embers of one splash. Closer to one continuous sheet, but shows
   fire on ground that does not hurt. Rejected (anti-goal 1).
3. GPU-simulated particles (simulation in a shader). Faster at huge counts, but much more
   code; the counts here (a few thousand) are cheap on the CPU. Rejected.

## Decisions

- **Particles replace meshes.** Delete:
  - the pooled flame cones and the ground glow disc;
  - the per-ember smoke and spark meshes;
  - the mesh shatter effects;
  - the gas lobe spheres;
  - the `?particles` switch.

  Keep the gas shell mesh (it marks the boundary) and the gas release ring.
- **Burn spots.**
  1. Pick a random point within 1.65 sideways of the ember.
  2. Look down that block column from the ember's own block-top level to 2 blocks below it, and
     take the first solid block with air above it. Never look upward: a step up is never burned,
     and a cave roof is never chosen.
  3. Keep the spot only if a ball standing there would be burned (the standing-ball test above)
     and the ground is above the water level.
- **Burn-out.** Embers hurt at full strength until they vanish, so their last second is still
  a full flame carpet; the flames just shrink as life runs out. There is no separate
  sparse "smolder" look.
- **Falling embers.** An ember in the air (`grounded` false) is drawn as a compact fireball at
  its position, with no ground snapping.
- **Gas haze.** Puffs spawn at random points inside 0.8 × the cloud ellipsoid (radius × 0.8
  sideways, × 0.72 × 0.8 vertically). Points inside solid blocks are skipped, and puffs drift
  slowly. That keeps the haze, sprite edges included, inside the shell and out of the ground.
  Their alpha is scaled by `gasCloudOpacityScale(turnEndsLeft)`. The shell stays exactly on the
  damage ellipsoid.
- **Fog.**
  - Particles are emitted only for embers and clouds the viewer can currently see. Particles
    already emitted finish their short life (under about 3 s) after a hazard goes out of sight.
    That only shows what the same viewer just saw, so it is accepted.
  - When the viewing team changes (shared-screen hot-seat), all particles are cleared at once.
- **Near-camera safety.** The sprite shader caps a sprite's on-screen size and fades sprites
  out within about 2 units of the camera. This covers the first-person view (camera 0.35 above
  the ball's centre), whether inside a gas cloud or next to fire.
- **Draw order.** The water draws at `renderOrder` 2 and writes no depth, so the particles draw
  after it: gas 3, smoke 4, fire 5.
- **Hard caps.**
  - Each pool is a fixed-size ring buffer that overwrites its oldest particle, so memory and
    per-frame work never grow.
  - Every rate is per second, never per frame. That includes napalm droplet trails, so a 144 Hz
    screen does not flood the pool.
  - Rates are tuned so a steady 12-ember molotov uses under half the fire pool, and a full
    Napalm Strike (36 embers max) fits.
- **Starting values.** Colours, sizes, blending (normal, not additive: additive washes to
  white on the bright scene) and the soft round sprite shader come from the trial
  (`src/render/FireParticles.ts` at ca581d5), which was checked in a real match.
- **PR shape.** Its own PR with base `feat/fire-gas`, retargeted after #5 merges.

## Left to the builder

- Exact emission rates, life times and pool sizes within the caps above, tuned to look dense.
- How tests observe particles: they should assert behaviour, not mesh names. That means
  checking that spots land only where a standing ball burns and on the surface, that hidden
  embers emit nothing, that the caps hold and that `clear()` empties the pools.

## Owner checks (manual)

- A full Napalm Strike plus two gas clouds on the slowest LAN machine. The headless check
  uses a software renderer, so it cannot judge frame rate.
- First-person view (V) standing inside a gas cloud and next to burning ground.
- Whether the flame carpet now reads as "this whole area burns".
