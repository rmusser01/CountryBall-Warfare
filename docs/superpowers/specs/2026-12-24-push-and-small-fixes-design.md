# Medium push in 3D, Side View button, weapon carry-over (TASK-49, 34, 28)

Status: approved by the owner on 2026-12-24. One branch (`feat/cpu-balance`), one pull request.

## Why

- **Push:** in 3D, nearly any hit throws a ball into the sea, so health hardly matters. On the small default map balls start about 3 blocks from the sea, and one hit throws them 16-31 blocks on flat ground (7-18 before Side View). Since Side View, a knocked ball also keeps sliding on any slope steeper than 24 degrees, and most coasts are steeper than that.
- **Button:** Side View is hidden inside Custom Match.
- **Carry-over:** a turn can start with the other team's weapon selected.

## Approaches for the push

- **A. Keep today's push** (16-31 blocks): in CPU matches on four maps, 75-97% of hits on a full-health ball killed it.
- **B. Medium push, more grip:** picked by the owner, with throws of 5-13 blocks. 56-80% of those hits killed.
- **C. Gentle push, more grip** (1-4 blocks): 26-48% killed, but knocks feel weak.

## Design

### Push in 3D (Classic and Forts), TASK-49

- Blasts, Shotgun, Sniper and SMG push at **0.76** of today's strength.
- A knocked ball grips at **50 degrees** instead of 24, so it stops on most slopes and still skids on flat ground. Measured throws: 6-13 blocks.
- The Bat, Uppercut, Poke and Battle Axe keep their full push. The extra grip shortens their throws too: the Bat goes from about 60 blocks to about 40, the Poke from 13 to 8.
- **Side View keeps today's push and grip.** Only about 3 in 10 hits kill a full-health ball there.
- Damage, blast sizes, starting positions and the CPU don't change.
- Expect longer matches: in CPU matches without fog, about 9 turns instead of 7 on the default map, and 16-17 instead of 9 on Alpine Ridge.

### Side View button, TASK-34

- A "Side View" button sits under Quick Play on the title screen. It starts the Quick Play teams against a Normal CPU, on a random strip style, with fog off.
- Quick Play stays one click and stays 3D.
- A custom map or Forts setting left in Custom Match doesn't affect it.

### Weapon carry-over, TASK-28

- Each team starts its turn with the weapon it had selected when its last turn ended, or the bazooka if that has no ammo left. Every team starts the match on the bazooka.
- The engine keeps this, so it works the same online.

## Not in this piece

- **CPU levels (TASK-33).** The owner ruled on 2026-12-24 that it is too early to tune Easy, Normal and Hard. The findings are in the task.
- Starting health and ammo options (TASK-39).
- Moving starting positions inland. It did nothing on the default map, which has almost no inland.

## Tests

- Push and grip: a set knock on flat ground and on a 1:1 slope, in 3D and in Side View. The existing 3D skid tests change to the new distances; the Side View ones must not change.
- Weapon carry-over: a CPU's choice never reaches the next team, and a spent weapon falls back to the bazooka.
- Title screen: the button starts Side View whatever Custom Match was set to.

## Decided by Claude (owner may override)

- 0.76 and 50 degrees, chosen to give 5-13 blocks.
- Melee weapons keep their full push.
- Each team remembers its weapon, not each ball.

## Limits of the numbers

The kill rates come from small CPU-only samples (4 to 6 matches per map, with today's CPU aim), so the push still needs the owner's playtest.
