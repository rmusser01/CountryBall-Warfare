# Unlockable skins (2026-12-25)

Asked for: unlockable skins for teams, balls and countries. The owner said "dive in", so the choices below are
Claude's and are open to change.

## What a skin is

A look painted in code over a ball's flag (no image files, no new art assets). The flag stays readable.

| Skin | How to unlock | Look |
|---|---|---|
| Classic | always | the plain flag |
| Camo | finish 1 match | green and brown blotches |
| War Paint | deal 500 damage in total | red and black zigzag band with a cream edge |
| Frost | win 1 match | snow cap and flakes |
| Tiger | finish 10 matches | black tiger stripes |
| Midnight | win 5 matches | night blue with stars |
| Golden | per country: win a match with that country on your team | the flag in gold |

## Picking

- Per ball, beside its name in the team card (the names drawer), in Custom Match and in the multiplayer lobby.
- Per team: one "Team skin" picker sets every ball that has that skin unlocked.
- Locked skins are listed, greyed, with how to unlock them.
- Everything that was free before stays free.

## Progress

- Saved in this browser (`cbw:skins:v1`): matches finished, matches won, damage dealt, countries won with.
- Counted when a match ends, for the teams you play: human teams on this computer, or your own slot online.
- Not counted: practice range, map playtests, watching, CPU-only matches, matches you quit.
- The end screen names anything newly unlocked.

## Limits (accepted)

- No accounts, so clearing browser data loses unlocks, and unlocks can be edited by hand. Skins change looks only,
  so the server accepts any skin it knows and does not check who earned it.
- A saved team from the team library brings its skins with it.
- A CPU team can wear any skin you have unlocked.
- The first win before this shipped does not count; everyone starts from zero.

## Data

`ballSkins?: SkinId[]` sits beside `ballNames` (team config, saved team, lobby slot, roster patch) and each unit
carries `skin` when it is not classic.
