# Fire & Gas — design (short)

Status: approved 2026-12-18 with review fixes; owner answers 1A, 2A, 3A. Branch `feat/fire-gas`, stacked on `feat/readability` (PR #4), with its own PR (base `feat/readability`, retargeted to `main` once #4 merges).

## Intent
Fire (Molotov, Napalm Strike, meteor embers) should look splashy and burn about 6 s. Mustard gas should become an area-denial weapon: the cloud stays on the map for 3 more turns and hurts balls that stay in it.

## Goals
- Fire: 6 s ground fire, with a much bigger impact and burning look.
- Gas: the cloud stays for the turn it is thrown in plus the next 3 turns (by anyone). At every turn end it is present, each ball inside takes 5 HP, on top of poison (owner picked option B).
- Players can read the cloud's remaining life at a glance.

## Non-goals
- CPU players do not learn to avoid gas or fire (later).
- No new weapons, no new damage for fire (burn stays 4 HP per tick with the shove), no changes to poison itself.

## Anti-goals (failure even if it works)
- A cloud or fire the viewer can't see under fog is drawn, or its damage is shown. The existing fog gating and event filtering must cover the new turn-end cloud damage.
- Gas stalls a turn. Only fire may hold the shot's resolve phase, as today.
- Frame drops on weaker LAN machines.

## Approaches (owner chose)
- **Gas: turn-counted cloud (the only sensible way).** A long timer would last a different number of turns each time, and resolve waits for active hazards, so it would stall turns.
- **Fire look: upgrade the existing pooled effects (chosen)** over a new particle system. It needs no new subsystem, keeps fog gating as is and is cheap on the GPU. A particle system gets a separate throwaway trial afterwards (see Follow-up).

## Decided how
**Fire**
- `FIRE_EMBER_LIFETIME` changes from 3.0 to 6.0, keeping the ±0.35 jitter. Owner pick 2A: full strength for all 6 s. Napalm and Molotov turns get about 3 s longer, and a ball left in fire can take roughly twice the burn.
- Impact:
  - a big expanding fireball that darkens into smoke;
  - 10–16 burning droplets arcing out with short trails;
  - a smoke plume lingering about 2 s;
  - a ground shock ring.
- Each ground fire:
  - 2–3 stacked flickering flame layers (additive: yellow core, orange body, red tips);
  - an orange ground-glow disc;
  - occasional rising smoke puffs and sparks.
- End of life: in the last ~1 s it smolders (dim red, smoke only). The smolder smoke covers the burn-out, so there is no separate final puff (simplified after plan review).
- Smoke and sparks come only from embers the viewer can see. Spawn them inside the existing fog check in `syncHazards`. Flame layers stay small enough that a camera inside a fire doesn't fill the screen with additive overdraw.

**Gas**
- `GasCloudState` gains `turnEndsLeft` (starts at 4: the throw turn's end plus 3 more).
- At each turn end, in `enterTurnEnd`, next to the poison ticks:
  - every alive, unfrozen ball inside a cloud takes 5, using the same floor at 1 HP as poison: gas never kills, so no death-timing effects;
  - this emits `UNIT_DAMAGED` (source `poison`);
  - then the counter drops, and the cloud is removed at 0.
- It hurts everyone inside, the thrower's team included, as today.
- Entering a cloud poisons a ball (status only, once per cloud), with **no immediate HP loss**. Owner pick 1A: a ball that walks in on its own turn keeps its turn, whereas this game ends your turn on any damage. All gas damage lands at turn end.
  - Totals for a ball caught at the throw are unchanged (today: −5 on release + −5 tick; new: −5 cloud + −5 tick, both at turn end). The −5 just moves from release to turn end. My call: one rule, no special case for the release moment.
- The cloud also steps during players' turns, so walking in poisons. Today it only steps during the shot's resolve phase.
- It drifts with the wind only during its first `GAS_CLOUD_LIFETIME` (3.2 s), then stays put.
- Only fire (and a still-drifting cloud) counts toward "the turn waits for hazards" and the camera's hazard focus. This applies in both `HazardSystem.getFocusCentroid` and `RemoteMatchView.getHazardFocusPoint`; otherwise old clouds drag the resolve camera away from new fire. Split it: `stepHazards` must still step a settled cloud, so its early return can't use the narrowed check.
- "Inside" uses the shape that is drawn: an ellipsoid whose vertical radius is 0.72 × the radius, matching `entry.group.scale` in `EffectsRenderer.syncHazards`. Today damage uses a full sphere, so a ball can be hit while it looks clear of the cloud. With 3 turns of denial, the edge has to read true. Entry poisoning uses the same check.
- At turn end, a ball both poisoned and inside a cloud gets one combined damage event (−10). Two pop-ups on the same spot would overlap. Cloud damage counts toward the thrower's team stats, as entry poisoning already does (not for its own team).
- Overlapping clouds don't stack. A ball inside two clouds takes 5, credited to the older cloud (shown to the owner in the plan summary).
- The resolve phase's 15 s safety timeout puts fire out and settles drifting clouds, but keeps clouds with turns left. Today it clears all hazards.
- Turn-end cloud damage does not count toward "biggest single hit" on the end screen. My call: it is at most 10.
- Look: the existing cloud, plus one faint outer shell lobe so the drawn outline is exactly the damage ellipsoid (the existing lobes don't fill it). Its opacity steps down as turns run out, so a thin cloud means it is about to go. The fade by `life` in `syncHazards` (which would hide the cloud after 3.2 s) is replaced by this.
- Fog: no new leak. `affectedUnitIds` is already stripped under fog, and the turn-end damage events go through the existing `UNIT_DAMAGED` / `POISON_TICK` filtering.
- Protocol: the validator accepts `turnEndsLeft`. PR #4's "reload after server redeploy" note covers it.
- Tooltips are updated: Mustard Canister says the cloud lingers 3 turns and hurts anyone inside at each turn end; the fire weapons get no number change.

## Left to the builder
- Exact colors, sizes and counts within the look above, provided there are no per-frame allocations for pooled fire and transient effects are capped.
- Whether `MAX_POOLED_GAS_CLOUDS` (12) needs raising.
- Test shapes. Required: a cloud lasts exactly 4 turn ends; turn-end damage happens inside and not outside the cloud; gas never stalls resolve; 6 s fire.

## Follow-up (separate, throwaway)
After this lands in PR #4, a particle-system fire trial goes on its own branch (not PR #4), so the two can be compared in play. Keeping it is a separate decision.
