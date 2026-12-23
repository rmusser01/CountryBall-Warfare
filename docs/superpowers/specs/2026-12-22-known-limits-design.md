# Known limits pass (short design)

**Date:** 2026-12-22. **Base:** main 6008785. **Branch:** `fix/known-limits`.

## Why

The backlog is empty apart from TASK-15, the owner's playtest. The code holds 15 `ponytail:` comments, each marking a shortcut with a known limit. The owner asked to fix all of them, then do a fresh deploy to https://rmusser.net/game/polandball/ after merge.

## Goals

The 12 fixes below, each with a test that fails without it. Each `ponytail:` comment goes once its limit is gone. One narrower limit remains under fix 1.

## Non-goals

- New features.
- Visual redesigns.
- Changing the game rules (gas wind, damage, turn flow).

## Anti-goals

- **Online rooms break for players on the same build.** Every protocol change ships in client and server together. The version check already refuses mixed builds.
- **A fix makes the lobby feel laggier.** Edits must still show at once.

## The fixes (approved 2026-12-22)

### Lobby (online)

1. **Fast roster clicks no longer overwrite each other** (`LobbyOverlay.ts:593` and `:594`).
   - The client keeps its latest roster edit (countries plus ball names) and shows it at once. Every later edit builds on it, until the server's room state says it has applied that edit.
   - Each roster patch carries a `seq`. The server echoes it back on the slot as `rosterSeq`.
   - Every roster patch carries both `nations` and `ballNames`, so each one is complete on its own.
   - The copy is kept only when the message was actually sent.
   - The local copy is dropped when the server catches up, when an error arrives, on a reconnect or a disconnect, when the player no longer holds the slot, or when the room leaves the lobby.
   - **Remaining limit** (kept as a `ponytail:` comment): adding a library country is resolved on the server asynchronously and isn't part of the local copy, so a quick pick right after one can drop it.
2. **Uploads are removed by name** (`GameRoom.ts:1006`).
   - A patch carries `removeMedia: ['grave']` instead of the client's whole media view. The server deletes exactly those keys and never infers a removal from a missing key.
   - The swap refusal (MEDIA_NOT_ALLOWED) goes, because a patch can no longer carry media values.

### Online and library

3. **A page that sends no build id is refused** with VERSION_MISMATCH, unless the server is a `dev` build (`Protocol.ts:67`). Tabs from before the check get the "reload the page" message.
4. **The map list checks each map's terrain** (`Library.ts:93`).
   - Each map is checked with `parseCustomMapJson` once per file change. The result is kept by file name, modified time and size.
   - Maps with broken terrain are skipped like any unreadable file.

### Setup

5. **Library messages reach screen readers** (`SetupOverlay.ts:1874`). One persistent, visually hidden `role="status"` announcer on the Setup root says each library message. The visible status span loses its `role`, so nothing is said twice.
6. **The country editor's preview country is unregistered when the preview closes** (`CountryPreview.ts:73`). This needs a new per-id `unregisterCustomNations(ids)` in `Roster.ts`.
7. **The game logic can't fall back to the browser-only country registry** (`Roster.ts:444`).
   - `pickQuip`'s `custom` parameter becomes required.
   - One test fails if any file under `src/sim` (other than `Roster.ts`), `src/net` or `server` calls `getNationDef`, `getCustomFlag` or `registeredCustomNations`.

### Match

8. **A ball the camera can't see from any pitch gets the existing roof cutaway** (`HybridCamera.ts:860`).
   - `sightPitch` reports "blocked at every pitch". HybridCamera exposes that as `sightBlocked`, which is only ever true for a ball the viewer can see.
   - `main.ts` enables the cutaway when `hasRoofOverhead(...) || hybridCamera.sightBlocked`.
   - TASK-15 gains a deep-shaft check.
9. **Radar arrows spread from the widest empty stretch of the screen edge** (`RadarOverlay.ts:81`).
   - Arrows that straddle the top-left corner no longer overlap.
   - When n arrows can't fit at the normal gap, the gap shrinks to perimeter ÷ n.
10. **HUD panel rects are cached for 250 ms** while a radar scan shows (`MatchHud.ts:1536`).
11. **A sound preview waits for a clip that is already loading** (`SoundEngine.ts:939`).

### Editor

12. **Undo history has a 64 MiB byte budget** (`EditorHistory.ts:235`).
    - The oldest steps are dropped first. The newest step is always kept, even when it alone exceeds the budget.
    - This sits on top of the existing 40-step cap.

### Comments reworded (no defect)

- **`HazardParticles.ts:466`:** one wind for every gas cloud. The game logic has one global wind, and separate winds would make the effect disagree with the gas damage.
- **`EditorSession.ts:435`:** the one reused stroke copy is what stops a full-map allocation on every brush stroke, and it is freed with the session.

## Approaches

Each fix had one sensible way that fits the existing code. The alternatives considered:

- **Fix 1:**
  - Server-side roster operations (add or remove by index): dropped, because indexes shift between edits and ball names follow them.
  - Blocking clicks while an edit is in flight: dropped, because it loses clicks.
- **Fix 8:** a new silhouette shader pass, dropped because the roof cutaway already exists.
- **Fix 12:** sharing identical snapshots between steps, dropped, because a budget bounds memory with less code.

## Decided by Claude (the owner can correct)

- The 250 ms rect cache and the 64 MiB undo budget.
- Refusing id-less pages outright rather than for a grace period.
- Rewording two comments instead of changing code.
- Keeping the library-country limit under fix 1, rather than routing that add through the local copy (the server resolves it asynchronously from disk).
- **Deploy:**
  - Run `deploy.sh` after both PRs (#23 and this branch) merge.
  - If only the known timing tests fail under load, re-run those files alone, then deploy with `SKIP_TESTS=1`.
