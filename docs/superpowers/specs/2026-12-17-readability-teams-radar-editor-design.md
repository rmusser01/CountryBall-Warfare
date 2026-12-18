# Readability, Custom Teams, Radar, Countries & Editor — Design

**Date:** 2026-12-17
**Base:** `main` after PR #3 (UI redesign, network multiplayer, smoothing, F/Space/G controls)
**Status:** Approved 2026-12-17 (owner), with the amendment that the server is the authoritative source for the saved library

Decisions marked **(user)** were made by the owner in conversation. Decisions marked **(my call)** were proposed by Claude and not objected to; they can be revisited.

---

## 1. Intent

The game is played two ways **(user)**: friends on their own computers joining the owner's LAN server (`npm start`, port 8787), and people sharing one computer (hot-seat or against the CPU). This batch makes matches easier to read at a glance (who is alive, how hurt everyone is, what just died), adds a way to fight back against fog of war, lets players make the game their own (custom teams, flags, graves, sounds, their own countries, more countries), and fixes a level editor that currently feels "wonky".

### Goals
1. Health bar on every ball with damage feedback.
2. Team panel listing every ball on every team.
3. Death animation and graves, with grave styles chosen per team.
4. Radar item that hints where hidden enemies are.
5. Ten more countries, then player-made custom countries.
6. One shared library on the server: teams, maps, custom countries, pictures and sounds, the same for every player on every computer.
7. Custom teams: name, flag, grave, victory and loser sounds, per-ball names, duplicate countries, bigger teams.
8. Editor: random island generation you can reroll and save, and a controls/UX pass.

### Non-goals (this batch)
- Recording sound clips on LAN players' browsers. It needs HTTPS; they upload a clip instead **(user)**.
- Accounts or per-player ownership in the shared library. It's the owner's LAN.
- New kinds of generated terrain (caves, floating islands, ruins). Random generation uses the four existing island shapes **(my call, user said "looks good")**.
- Moderating uploaded pictures or sounds. It's the owner's LAN.
- Custom country shapes other than a sphere **(my call)**.

### Anti-goals (would make this a failure even if it works)
- Any new feature leaking hidden-enemy information under fog (positions, HP, deaths seen through the team panel, pop-up numbers, graves, radar).
- A player's custom team or map breaking or stalling an online match for everyone else.
- Losing a player's work (editor edits, saved teams, saved maps).

---

## 2. Constraints

- Keep the existing invariants: `src/sim/` stays pure TypeScript and deterministic (`FIXED_DT`, seeded RNG, no `Math.random()`); fog gating on every new event, visual and sound; every new three.js geometry/material/texture is disposed; user-supplied text is only ever set with `textContent`.
- Everything works both offline (one browser) and online (LAN server), with the server authoritative online.
- The LAN server is plain `http://` on an IP address, which is **not a secure context**. Browser APIs that require one (`navigator.mediaDevices.getUserMedia`, `crypto.subtle`, `navigator.clipboard`, `crypto.randomUUID`) are unavailable to LAN players. `localhost` is a secure context, so this only shows up for the other players, not the host.
- Browser storage is per origin: `http://localhost:8787`, `http://192.168.2.210:8787` and `http://Roberts-MacBook-Pro-2.local:8787` each get separate browser storage. The library lives on the server for this reason **(user)**; only per-browser settings and the editor's unsaved draft stay in the browser.
- Everything a browser sends the server is untrusted: the server validates JSON shape and field limits, sniffs picture and sound types, caps sizes, and names stored files itself (content hash), never from a client-supplied path.
- `npm run dev` alone has no server. `npm run dev:mp` runs both, and Vite's proxy must forward the library's HTTP routes as it does `/ws`.
- Online message limit is `MAX_WS_PAYLOAD_BYTES` = 2.5 MB.

---

## 3. Approaches considered

| Question | Options | Chosen |
|---|---|---|
| Where custom teams and levels live | (a) each browser's own library, sent to others for the match; (b) shared library on the server; (c) both | **(b)**: the server is the authoritative source **(user)**. Drops per-browser picture storage, "copy to my library", team export/import and sending assets to each room |
| Health bar | A ticked bar (10 HP ticks, white flash); B four 25-HP blocks; C bar with yellow ghost and pop-up number | **A + C** **(user)** |
| Team panel | A flag pips; B full roster with per-ball HP; C versus strip by the timer | **B** **(user)** |
| Death | A poof + confetti; B ghost floats up; C both | **C** **(user)** |
| Radar look | A fuzzy zones on terrain; B edge-of-screen direction pings; C HUD radar screen | **B** **(user)** |
| Victory/loser sounds | A built-in sounds made in code; B record/upload your own clip; C bundled recorded files | **A + B** **(user)** |
| Uploaded flag | team flag; custom country painted on balls | **both, team flag first** **(user)** |
| Fog and team HP | fix the leak (server stops sending enemy totals and next-ball under fog); accept it | **fix it** **(user)** |
| Recording on LAN http | upload-only for LAN players, HTTPS later; HTTPS now with a self-signed certificate | **upload-only, HTTPS backlog** **(user)** |

---

## 4. The pieces, in build order

Each piece ships as its own branch and PR.

### Piece 1 — Readability: health bars, team panel, deaths and graves; editor data-loss fix

**Health bar (nameplate)** **(user)**
- Under the name: a bar in the team color, a tick every 10 HP, the number beside it.
- On damage: the lost chunk flashes white, a red "−N" pops up and floats away, the chunk lingers as a yellow ghost for about 1 s, then shrinks away. Poison damage pops up green. Below 25 HP the bar turns bright red.
- Pop-ups only for damage events the viewer is allowed to see (online `filterTeamEvents` already drops damage to hidden enemies).

**Team panel (bottom left)** **(user: option B)**
- Per team: color stripe, team name, controller (player name or "CPU"), team total HP.
- Per ball: flag, ball name, mini health bar, HP.
- Every ball on every team is listed by name, online and offline, even under fog **(user)**. Fog hides HP, fallen state and position, never names. Two balls of the same country are told apart from this piece on: "Poland", "Poland 2", … (the default naming moved here from Piece 5). Gold ring on the next ball up. Fallen balls grayed with ✕ and struck-through name.
- More than 2 teams: compact rows; only the viewer's team and the team whose turn it is stay expanded, the others collapse to their totals; clicking a team name toggles it **(my call)**.
- Fog on **(user: fix the leak)**: online, the server stops sending enemy team totals and the enemy next-ball cursor under fog (today `buildTeamSnapshot` sends `totalHp` and `nextUnitCursor` for every team). Enemy balls you can't currently see show the HP you last saw, or "?" if never seen; enemy totals add up only what you've seen. No gold ring on enemy balls. Local hot-seat with fog follows the same rule from the viewer team's fog.

**Deaths and graves** **(user: option C)**
- X eyes → smoke puff with confetti in the ball's flag colors → grave drops in and thuds → small ghost with halo floats up out of the grave. About 2 s total.
- Grave styles **(user: all six)**: headstone, wooden cross, the ball's own flag planted, stone statue of the ball, obelisk, helmet on a dirt mound. Plus a custom uploaded picture printed on a headstone (Piece 5).
- Graves are decoration only **(my call)**: sit where the ball died, fall when the ground under them is removed, get knocked around by explosions, sink with rising water; never block movement or shots.
- The next turn starts after the death animation finishes **(my call)**.
- Enemy deaths in fog: no animation; the grave appears once the viewer's team has seen that spot **(my call)**.
- Until custom teams land (Piece 5), every team uses the headstone.

**Editor data-loss fix** **(user: in Piece 1)**: Back asks Save / Discard / Cancel; closing the tab with unsaved edits warns; the last unsaved map is kept as a draft in this browser and offered when the editor opens. The rest of the editor work stays in Piece 7.

### Piece 2 — Radar

- A utility item in the arsenal; hidden when fog is off **(my call)**. Free action (does not end the turn), once per turn, 2 per match plus crate drops; effect lasts for the rest of the user's turn **(my call)**.
- Look **(user: option B)**: an arrow at the screen edge per living hidden enemy, pointing toward it, with a rough distance. Vagueness **(my call)**: distance rounded to the nearest 10, direction off by up to about 10°.
- Online, the server computes the pings and sends them only to the radar user's team; the client never receives hidden positions.
- The CPU uses radar when it can't see any enemy **(my call)**; it already plays fair under fog.

### Piece 3 — Ten more countries

**Ten new countries** **(user)**, each with flag art drawn in code, a prop, and quips:
Spain (matador hat), Mexico (sombrero), Netherlands (tulip and clogs), Switzerland (Swiss army knife), Greece (laurel wreath), Turkey (fez), Egypt (pharaoh headdress), India (cricket bat), Australia (cork hat, upside down like Poland), South Korea (gaming headset).

### Piece 4 — Shared library on the server

**(user: the server is the authoritative source)**
- The server saves teams, maps and custom countries as JSON files, and uploaded pictures and sound clips as files named by content hash, in a data folder next to it (gitignored). Every browser on any address sees the same library. Served over HTTP on the same port as the game.
- Anyone on the LAN can add, edit and delete **(my call)**. Delete moves the item to a trash folder on the server rather than erasing it, so nobody loses work by accident. Each item shows who saved it (the player name).
- Maps move here: the editor's Save writes to the server library, setup and lobby list maps from it. On the first visit with the server reachable, maps saved in that browser (`cbw:custom-maps:v1`) are uploaded once; the browser copies are left in place. Map Export/Import `.cbmap` stays.
- Online matches reference library items by id; the server copies the team records into the room at match start, so edits or deletes mid-match change nothing. Pictures and sounds are fetched by URL, and since files are named by content hash they never change and cache well.
- With no server reachable (`npm run dev` alone), maps fall back to today's browser storage and custom teams and countries are unavailable **(my call)**.
- Limits checked by the server **(my call, values left to the builder)**: per-item JSON size, picture and clip size, and a total cap on the data folder.

### Piece 5 — Custom teams and team size

**Team library** **(user)**: built in setup, saved in the shared library (Piece 4), picked before a match (local or online).

**A team has** **(user)**: name; team flag (uploaded picture, default = flag of its first country), shown in the team panel, lobby, victory screen and on the planted-flag grave; up to the size cap of balls; a grave style or uploaded grave picture; a victory sound and a loser sound, each either built-in or a recorded/uploaded clip trimmed to 3 s. Recording is offered only where the browser allows the microphone (the host on `localhost`); LAN players upload a clip **(user)**.

**Built-in sounds** (made in code): victory = crowd cheer, air horn, brass fanfare; loser = crowd boo, sad trombone, raspberry.

**When sounds play** **(my call)**: at match end, winner's victory sound first, then the losers' sounds. On a draw every team plays its loser sound.

**Opting out** **(my call)**: each player can switch off other players' custom pictures and sounds in their own settings and see defaults instead.

**Team colors** stay tied to the slot (red, blue, yellow, teal) so teams never clash **(my call)**.

**Team size** **(user)**: total cap of 24 balls; per-team cap = min(8, floor(24 / number of teams)) → 8 each for 2–3 teams, 6 each for 4 teams. The setup screen and lobby show the current cap; the server enforces it. A saved team over the cap plays its first balls and shows a note **(my call)**. Small map with many balls shows a crowding warning rather than blocking **(my call)**.

**Duplicate countries and ball names** **(user)**: a team can hold several balls of the same country (e.g. four Polands), each with its own name; unnamed balls default to "Poland", "Poland 2", … (already done in Piece 1). Duplicates are already allowed by setup, the lobby and the server today; the new part is per-ball names.

**Online**: a player picks a team from the shared library in the lobby; the server resolves it and everyone gets its name, flag, grave and sounds. Pictures are shrunk and clips trimmed in the uploader's browser; the server re-checks type and size.

### Piece 6 — Custom countries

Built after Piece 5 because it reuses its uploads and the shared library **(user: team flag first)**.

- Name, uploaded flag painted onto the ball, a prop picked from the game's existing props, sphere shape **(my call)**.
- Quips: the player's own lines, or a generic set if left blank.
- Stored in the shared library, usable on any team.

### Piece 7 — Editor: random levels and controls pass

**Random generation** **(my call, user OK)**: a Generate panel with island shape (or "surprise me"), size and biome; 🎲 Roll for a new island; reroll until happy, edit with brushes, Save to the shared library, where it appears as a level choice in setup and the lobby.

**Controls/UX fixes** (from the editor playtest report; user OK):
1. Strokes follow the ground as it was when the stroke started, so Add no longer ramps toward the camera and Carve no longer digs a shaft. Carve removes one layer per pass. Raise rises at a steady rate while held; its preview shows a column.
2. Orbit camera pivots on the terrain under it, zooms toward the cursor, zoom and pan speed scale with distance, and it slides smoothly over hills instead of snapping.
3. One key layout in both camera modes; number keys always pick tools.
4. (Back / tab-close / resume draft: done in Piece 1.)
5. Fly mode starts near the ground, shows an "out of reach" hint, keeps brush size.
6. Hint bar lists every key for the current mode; returning from a play-test restores the camera; no brush preview where a click would do nothing (map edge).

---

## 5. Backlog (not this batch)
- HTTPS on the LAN server, so LAN players can record clips.
- New generated terrain kinds.
- Wave 4 super weapons are in the sim only, not wired into UI, CPU, server or rendering (pre-existing).

## 6. Left to the builder
Exact visuals and timings within the agreed looks, data formats, the library's HTTP routes, module boundaries, test strategy, and the CPU's use of new items, as long as the constraints in §2 and the anti-goals in §1 hold.
