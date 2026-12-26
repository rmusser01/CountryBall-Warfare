# Retreat time after attacking

## Intent

After attacking, the active ball gets a few seconds to move, usually to reach cover.
The length is a match setting.

## When the window starts

| Weapons | Retreat starts |
|---|---|
| Bazooka, mortar, grenade, cluster, banana, holy grenade, Poland rocket, molotov, mustard gas, sticky clay | as soon as the shot first lands (touches terrain, a ball or water, or bursts in the air), even if its fuse, fire or gas is still going |
| Homing missile, falcon, air strike, napalm strike, super strikes, earthquake, meteor barrage, nuke, Babushka, bison | after it has finished; you watch it |
| Ram, Hussar | after you have steered it and it has finished |
| Shotgun, sniper, SMG, bat, uppercut, poke, battle axe | at once (shotgun: after the second shot; SMG: after the burst) |
| Dynamite, mine, blowtorch, drill | at once, as today |

Teleport, girder, jetpack, parachute, freeze, radar, buffs and skipping are not attacks and
behave as they do today.

## Rules

- **Setting:** "Retreat Time": Off / 3s / **5s** (default) / 10s, next to Turn Timer in local
  setup and in the multiplayer lobby. It is shown in the lobby summary.
- **Separate from the turn timer:** you get the full window even if you fired at the last second.
- **Damage:** any damage to your ball ends the turn's movement. If your own attack hurts you, you
  get no retreat; getting hurt during the window ends it.
- **Existing retreats:** dynamite (5s), mine (3s), blowtorch and drill (2.5s) use the longer of
  their own time and the setting, so "Off" leaves them as they are today.
- **CPU teams:** skip the window when nothing threatens them, so CPU turns don't gain 5 idle
  seconds.

- **Forts mode:** turrets always shoot after your retreat.
- **Ending it early** (since 2026-12-25; first there was no way to): one press of Backspace, or the
  Skip turn button, which reads "End turn" during the window. A shot still in play finishes first.

## Approaches

1. Window starts when you fire: the camera can't follow the shot and you at once. Rejected.
2. Window starts after the shot lands, for every weapon: simplest, but guns have nothing to wait
   for. Rejected.
3. **Depends on the weapon (chosen):** thrown and launched shots on landing, watched weapons when
   they finish, guns and melee at once.

## Non-goals

- No per-weapon retreat settings.
- No new camera modes or HUD elements. The existing RETREAT countdown is used.

## Done means

- Each row of the table behaves as described in a test.
- The setting reaches the match in local play and in a multiplayer room.
- Existing tests pass.
