# Particle fire & gas — design

Status: approved by the owner on 2026-12-19. Branch `feat/particle-fx`, built on the trial
branch `spike/particle-fire` (commit ca581d5) and stacked on PR #5 (`feat/fire-gas`).

## Intent

The owner played the particle-fire trial next to the PR #5 mesh fire and chose particles. They want:

- particle fire, as the only fire look;
- particles for chemical bombs too;
- flames covering the **entire** burning area, like ground fire in their reference clip
  (a Worms Armageddon weapons video at 2:34). That scene is taken to be a dense carpet of small
  flames over all the ground the fire landed on, not separate torches. The clip is a mood
  reference only: no art, sprites or look are copied.

Why: the PR #5 fire reads as pale cones on flat discs on light ground, and its flames cover
about 0.4 blocks around each ember while the fire hurts out to 1.65 blocks. The ground that
burns you looks safe.

## Goals

- Every burning ember fills its whole burn circle (`FIRE_EMBER_BURN_RADIUS`, 1.65) with flames
  that sit on the blocks. Overlapping circles merge into one sheet. A visible gap is truly safe.
- Smoke rises from the whole burning area.
- Napalm canister shatter is a particle burst (flash, burning droplets with trails, sparks, smoke).
- Mustard gas renders as drifting haze filling the damage ellipsoid. The faint shell that
  marks the exact boundary stays, and the haze thins with turns left (`gasCloudOpacityScale`).
- A gas canister release also gets a particle puff.

## Non-goals

- The poison super (Wave 4) is not wired into the game; it gets no particles now.
- No change to sim, damage, durations or the network protocol. This is render-only.
- No GPU-simulated particles and no particle library.

## Anti-goals

- Fire drawn where it does not hurt, or no fire where it does.
- Flames floating in the air over a drop, or hidden inside a slope.
- Particles revealing a hazard the viewer has never seen through the fog of war.
- A full Napalm Strike dropping the frame rate on the owner's slowest machine.

## Approaches

1. **Per-ember burn circle (chosen).** Each visible ember emits flames at random points of its
   1.65 circle, snapped to the block surface. Visual area = damage area by construction, the
   same rule PR #5 used for the gas shell.
2. Fill the hull around all embers of one splash. Closer to one continuous sheet, but shows
   fire on ground that does not hurt. Rejected (anti-goal 1).
3. GPU-simulated particles (simulation in a shader). Faster at huge counts, but much more
   code; the counts here (a few thousand) are cheap on the CPU. Rejected.

## Decisions

- **Particles replace meshes.** Delete the pooled flame cones, the ground glow disc, the
  per-ember smoke/spark meshes, the mesh shatter VFX and the gas lobe spheres. Delete the
  `?particles` switch. Keep the gas shell mesh (boundary) and the gas release ring.
- **Surface snapping.** For a flame spot at `(x, z)`, look in that column from 2 blocks above
  the ember down to 2 blocks below it, and use the top of the first solid block that has air
  above it. Look only near the ember: `getSurfaceY` returns the top of the whole column, which
  is wrong under overhangs. If no surface is found, emit nothing there. Water: no flame below the
  water level (embers in water are already removed by the sim).
- **Gas haze.** Puffs are spawned uniformly inside the cloud ellipsoid (radius × 1, × 0.72
  vertical) and drift slowly. Their alpha is scaled by `gasCloudOpacityScale(turnEndsLeft)`. The
  shell stays exactly on the damage ellipsoid.
- **Fog.** Particles are emitted only for embers and clouds the viewer can currently see. Already
  emitted particles finish their short life (under about 2.5 s) after a hazard goes out of
  sight. That only shows what the viewer just saw, so it is accepted.
- **Hard caps.** Each pool is a fixed-size ring buffer that overwrites its oldest particle, so
  memory and per-frame work never grow. Emission rates are tuned so one molotov's 12 embers stay
  well under the fire pool size, and a full Napalm Strike (36 embers max) saturates gracefully
  instead of growing.
- **Starting values.** Colours, sizes, blending (normal, not additive: additive washes to
  white on the bright scene) and the soft round sprite shader come from the trial
  (`src/render/FireParticles.ts` at ca581d5), which was checked in a real match.
- **PR shape.** Its own PR with base `feat/fire-gas`, retargeted after #5 merges.

## Left to the builder

- Exact emission rates, life times and pool sizes within the caps above, tuned to look dense.
- How tests observe particles: they should assert behaviour (emits within the burn circle, on
  the surface, nothing for hidden embers, caps hold, `clear()` empties), not mesh names.

## Owner checks (manual)

- A full Napalm Strike plus two gas clouds on the slowest LAN machine.
- Whether the flame carpet now reads as "this whole area burns".
