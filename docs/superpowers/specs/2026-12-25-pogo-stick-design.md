# Pogo Stick

Date: 2026-12-25. Branch `feat/pogo-stick` from main 3266f5b. Approved by the owner in chat.

## Why

The owner asked for a Pogo Stick that is movement and attack in one: "Bounce around freely and keep your
shot, unless you land on an enemy". Landing on someone does nothing today, so this is also the game's first
stomp.

## Approaches

- **A. Bounces by itself; holding Space on landing makes the next bounce higher. Picked by the owner.**
  Easy to pick up, and network delay hardly matters because the key is held, not timed.
- **B. Tap Space at the moment of landing.** Rewards skill most, but online the tap reaches the server late.
- **C. Stand still, charge and launch each bounce.** Most precise, but no longer bouncing around freely.

In the code it is an active tool, like the jetpack and the rope: turn rules, fog and online play already
have a place for one.

## Decided by the owner

- Using it leaves you your shot. Landing on an enemy is your attack and ends your turn.
- It bounces by itself, and holding Space on landing makes the next bounce higher.

## Proposed (Claude's calls)

**Riding it**
- F gets on, X gets off, in mid-air too. After that you can use any weapon as normal.
- Bounces go 3, 5, 7, then 9 blocks high while Space is held on each landing. A landing without Space
  goes back to 3. (A jump is about 3, a backflip 5.)
- The movement keys steer at walking speed. In Side View that is A/D.
- You can't fire a weapon while on it.
- It lasts until you get off or the turn timer runs out. There is no limit on bounces.
- Landing on the stick never causes fall damage, from any height. Once you get off, a fall counts from there.
- The sea still drowns you, mines still go off, and crates are picked up on the way.

**Landing on an enemy**
- It counts when you come down on top of them. Brushing past their side does nothing.
- Damage grows with how far you dropped: 15 from 3 blocks, 35 from 9, at most 45 from 12 or more.
  (The bat does 30.) Overcharge doubles it, as for other attacks.
- The drop is measured down to the level the enemy stands on, so a 9-block bounce on flat ground does 35.
- They are knocked away from you, harder than the Diplomatic Poke and softer than the bat.
- You bounce off once, the stick is gone, and you get the usual Retreat Time.
- With two enemies under you, only the nearer one is hit.
- Landing on a teammate hurts nobody: you just bounce again.

**Getting it**
- 2 per team per match, one use a turn, like the jetpack. Also 2 in Forts, and it can come in crates.
- It sits next to the jetpack in the weapon panel, under Digging & Mobility. The quick bar doesn't change.

**On screen**
- A stick with a spring under the ball that squashes on landing, and a "boing" that rises with the height.
- The prompt line shows the keys: `POGO STICK · hold [Space] higher · [WASD] steer · [X] get off`.

**Fog and online**
- The server runs it. In fog, a hidden ball's stick is hidden too.

## Not in this piece

- The CPU doesn't use it.
- It doesn't damage fort buildings or the ground.

## Known limits

- Adding it to the crate pool changes which weapons crates hold for a given seed.
- `feat/long-jump` also changes how Space is handled. Whichever merges second needs a small merge.

## Numbers to tune by playing

Bounce heights, stomp damage, knockback and uses per match. Each is one named constant.

## Checks

Tests for: bounce heights with and without Space, no fall damage, keeping your shot after getting off,
the stomp (damage, knockback, turn ends), passing beside an enemy, teammates, the timer running out in
mid-air, the online message check, and fog. Then a look at it in the browser in 3D and in Side View.
