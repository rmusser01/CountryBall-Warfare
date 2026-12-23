# Known Limits Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lift the limits named by 13 of the code's 15 `ponytail:` comments (12 fixes, two of which share one fix). Reword the other two as plain notes.

**Architecture:** Small, independent fixes, each in the file that owns the limit. Two of them change the lobby protocol (`TeamIdentityPatch`, `RoomTeamSlotState`), client and server together. Everything else stays local to one module plus its test.

**Tech Stack:** TypeScript, Vite 6, three.js, vitest 3 (node env, `FakeElement` fakes defined per test file), Node `ws` server.

**Spec:** `docs/superpowers/specs/2026-12-22-known-limits-design.md`

## Global Constraints

**Process**
- No new dependencies.
- Implementers don't stash and don't dispatch subagents (the controller runs this plan subagent-driven).
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Tests**
- Run vitest with `--testTimeout=60000`. The host is heavily loaded: re-run a timing-sensitive file alone before calling it a failure.
- Never use port 8787. Any manual server uses port 8791, `HOST=127.0.0.1` and a scratch `DATA_DIR`.

**Code rules**
- Remove each `ponytail:` comment once its limit is gone. A limit that remains gets an accurate plain comment.
- Protocol changes ship in client and server in the same task. The version check already refuses mixed builds, so no backward-compatibility shims.
- `VERSION_MISMATCH_MESSAGE` copy is unchanged.

**Pinned values**
- Undo history byte budget: **64 MiB** (`64 * 1024 * 1024`), on top of the existing 40-step cap.
- HUD panel-rect cache: **250 ms**.
- Radar arrows: the gap shrinks to `perimeter / n` when n arrows don't fit at the normal gap.

## Review Focus

1. **A roster patch that never lands must not leave the client showing a roster the server lacks.** A failed `send()` stores no pending copy, and a reconnect or a disconnect drops it. Without that, a socket down, a patch lost as the connection drops, or a message the server ignores (GameRoom.ts:516–518) leaves the copy forever. Task 2 pins the failed send.
2. **A player whose client counter restarted (reload, reconnect, or a slot someone else used before) still gets optimistic edits.** The next seq must be greater than the slot's `rosterSeq`. Task 2 pins it.
3. **A map file edited in place (same name, new modified time) is re-checked, not served from the cache.** Task 3 pins it.
4. **One undo step bigger than the whole budget is still undoable.** The newest step is always kept. Task 7 pins it.
5. **Previewing a clip whose load fails plays nothing and throws nothing.** Task 6 pins it.

---

### Task 1: Uploads are removed by name (`removeMedia`)

**Files:**
- Modify: `src/net/Protocol.ts`:
  - `TeamIdentityPatch` (~148): replace `media: TeamMedia` with `removeMedia: (keyof TeamMedia)[]`.
  - The `update_team_roster` parse (~983): parse `removeMedia` instead of `media`.
- Modify: `server/GameRoom.ts` `handleUpdateTeamRoster` media block (~994–1012).
- Modify: `src/ui/LobbyOverlay.ts` dropdown change (~2236–2238).
- Test: `tests/net/protocol.test.ts`, `tests/server/game-room-guards.test.ts`, `tests/server/game-room-countries.test.ts`, `tests/ui/lobby-overlay.test.ts`.

**Interfaces:**
- Produces: `TeamIdentityPatch.removeMedia: ('flag' | 'grave' | 'victory' | 'loser')[]`. `Partial<TeamIdentityPatch>` no longer has `media`.

- [ ] **Step 1: Write the failing tests**
  - `protocol.test.ts`, `update_team_roster parses removeMedia`:
    - `removeMedia: ['grave', 'grave', 'victory']` parses to `['grave', 'victory']` (deduped).
    - `removeMedia: ['nope']` and `removeMedia: 'grave'` are refused (`ok: false`).
    - A legacy `media: {...}` field is ignored (not in `msg`).
  - `game-room-guards.test.ts`:
    - Replace `update_team_roster media may only remove` and `a stale media key the server no longer has is dropped, not refused` with `removeMedia deletes exactly the named keys`. With a slot holding `{ flag: A, grave: B }`, sending `{ name: 'Kept', removeMedia: ['grave'] }` leaves `slot.media` `{ flag: A }` and the name `'Kept'`, with no error.
    - Add `removeMedia of a key the slot lacks is a no-op`: `removeMedia: ['loser']` on `{ flag: A }` leaves `{ flag: A }`.
    - Delete the pin at ~471 that expects MEDIA_NOT_ALLOWED. (A patch without `removeMedia` keeping every upload is already pinned at ~482.)
  - Update the old media tests:
    - `protocol.test.ts` ~683–689: the old `media` parse.
    - `game-room-countries.test.ts` ~166: it sends `media: {}`; keep its intent with `removeMedia: ['flag']`.
    - `lobby-overlay.test.ts` ~1147: drop its `media` expectation; ~1155 checks `removeMedia` instead.
  - `lobby-overlay.test.ts` (~1138): a grave dropdown change on a slot with `media: { grave: FLAG, victory: CLIP }` calls `onUpdateTeamRoster` with `expect.objectContaining({ graveStyle: 'cross', removeMedia: ['grave'] })`, and the patch has no `media` key.
- [ ] **Step 2: Run them and see them fail.** `npx vitest run tests/net/protocol.test.ts tests/server/game-room-guards.test.ts tests/server/game-room-countries.test.ts tests/ui/lobby-overlay.test.ts --testTimeout=60000`. Expected: the new assertions FAIL.
- [ ] **Step 3: Implement**
  - Parse: an array of at most 4 strings, each one of the four `TeamMedia` keys, deduped. Anything else gives `{ ok: false, error: 'Invalid removeMedia' }`.
  - Server: `for (const k of patch.removeMedia ?? []) delete slot.media[k]`. Delete the MEDIA_NOT_ALLOWED refusal and the `kept` rebuild, together with their comment and the `ponytail:` comment.
  - Client: send `removeMedia: [uploaded.media]` when `hasUploaded`.
  - Fix every other `patch.media` / `media:` patch use that `npx tsc --noEmit -p tsconfig.json` flags.
- [ ] **Step 4: Run the four files plus `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.server.json`.** Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `fix(lobby): uploads are removed by name, so a stale edit can't drop a just-loaded team's uploads`

### Task 2: Fast roster edits stay in order (`seq` / `rosterSeq`)

**Files:**
- Modify: `src/net/Protocol.ts`:
  - `TeamIdentityPatch` gains `seq: number`.
  - `RoomTeamSlotState` gains `rosterSeq?: number`.
  - The update parse takes `seq` via `isIntInRange(obj.seq, 0, Number.MAX_SAFE_INTEGER)`.
  - The room-state slot parse (~1130) accepts `rosterSeq` the same way and defaults it to 0 when absent.
- Modify: `server/GameRoom.ts`. `createDefaultSlot` sets `rosterSeq: 0`. `handleUpdateTeamRoster` sets `slot.rosterSeq = patch.seq` when the patch is applied and carries a `seq`.
- Modify: `src/ui/LobbyOverlay.ts`:
  - `LobbyOverlayCallbacks.onUpdateTeamRoster` returns `boolean` (whether the message was sent).
  - `buildPatch` and its comment (~590–605).
  - The chip remove (~1946), the name `change` (~2025) and the picker add (~2076).
  - `syncRoomState` (~427), including the `ballNameDrafts` loop (~476–489).
  - A new public `dropPendingRoster(): void`.
- Modify: `src/main.ts`:
  - `onUpdateTeamRoster` (~2862) returns `networkClient.send(...)`.
  - `onError` (~2537) calls `lobbyOverlay.dropPendingRoster()` first.
  - `onConnectionStateChange` (~2580) calls it on `'reconnecting'` and `'disconnected'`.
- Test: `tests/ui/lobby-overlay.test.ts`, `tests/server/game-room-guards.test.ts`, `tests/net/protocol.test.ts`.

**Interfaces:**
- Consumes: Task 1's `TeamIdentityPatch` (without `media`).
- Produces:
  - `TeamIdentityPatch.seq`;
  - `RoomTeamSlotState.rosterSeq?: number`;
  - `LobbyOverlay.dropPendingRoster()`;
  - `onUpdateTeamRoster(patch) => boolean`.

**Client rules (from the spec):**
- **The shown roster** is `pendingRoster` when it is set for that team, else the server's slot. Chips, name boxes and every later edit read it at the moment of the click or `change`, not from the `slot` captured when the card was built.
- **Every roster edit** (pick, chip remove, ball-name `change`) sends both `nations` and `ballNames` from the shown roster, with the edit applied. That makes each patch complete on its own. It also sends `seq = max(lastSentSeq, slot.rosterSeq ?? 0) + 1`.
- **The pending copy.** When `onUpdateTeamRoster` returns `true`, the edit stores `pendingRoster = { teamIndex, seq, nations, ballNames }` and clears that team's `ballNameDrafts` (they are folded into `pending.ballNames`). When it returns `false`, nothing is stored and the shown roster stays the server's.
- **When the copy is dropped:**
  - `syncRoomState` drops it when the slot's `rosterSeq >= pending.seq`, the local player no longer holds the slot, the status isn't `LOBBY`, or the room is `null`.
  - `dropPendingRoster()` drops it, and clears that team's drafts.
  - `main.ts` calls `dropPendingRoster()` on any server error and on `'reconnecting'` / `'disconnected'`.
- **Drafts across a sync.** The `ballNameDrafts` loop compares the *shown* nations before and after the sync, not the server's. An echo that catches up with the pending copy doesn't change the shown nations, so it keeps drafts.
- **Re-renders.** A pick or a chip remove re-renders the card. A ball-name `change` does not: it fires while focus is still in the old box, and a rebuild would lose the Tab move (see the comment at ~2015).
- **Patches without roster fields** (name, grave, sounds) carry no `seq`.
- **Remaining limit** (keep as a `ponytail:` comment at the add-library-country handler):
  - `add_library_country` is resolved on the server asynchronously and isn't part of the pending copy, so a quick pick right after one can drop the added country.
  - Any server error also drops the pending copy, falling back to the server's roster.

- [ ] **Step 1: Write the failing tests**
  - `lobby-overlay.test.ts`:
    - `two quick picks both land`: own slot `['germany', 'russia']`. Pick poland, then pick france with no new room state in between. The last call is `{ nations: ['germany', 'russia', 'poland', 'france'], ballNames: ['', '', '', ''], seq: 2 }`, and the card shows 4 chips.
    - `a chip remove then a name edit keep the name on its ball`: own slot `['germany', 'russia']`. Click chip 0, then type `'Bob'` into the re-rendered box for ball 1 (russia) and fire `change`, before any room state. The last call is `{ nations: ['russia'], ballNames: ['Bob'], seq: 2 }`. Today it sends `ballNames: ['Bob', '']`, aligned to the old roster.
    - `the server's roster wins once it catches up`: after a pick (seq 1), sync a room state whose slot has `rosterSeq: 1` and `nations: ['germany', 'poland']`. The card shows germany and poland, and the next chip removal is based on that.
    - `dropPendingRoster shows the server's roster again`: after a pick, `dropPendingRoster()` leaves the card showing the server's 2 chips.
    - `a send that fails stores no pending roster` (Review Focus 1): with `onUpdateTeamRoster` returning `false`, a pick leaves 2 chips.
    - `seq starts above the slot's rosterSeq` (Review Focus 2): with the own slot at `rosterSeq: 7`, the first pick sends `seq: 8`.
    - `the echo keeps a name typed into a new ball's box`: after a pick (pending `['germany', 'russia', 'poland']`), type `'Pip'` into ball 3's box without `change`. Then sync the echo (`rosterSeq: 1`, the same nations). The box still holds `'Pip'`.
    - `a pick after a chip remove does not inherit an old draft`: with a draft `'Bob'` on ball 2, click chip 0, then pick poland. The last call's `ballNames` is `['Bob', '']`.
    - `a ball-name change does not re-render`: the name input element is the same object after its `change`.
  - Update the existing tests:
    - ~655–666 add `seq`. The chip removal after the poland pick is now based on the pending roster: `{ nations: ['russia', 'poland'], ballNames: ['', ''], seq: 2 }`.
    - ~759 is an exact patch match: add `nations` and `seq`.
    - ~771 asserts `Object.keys(patch)` is `['ballNames']`: it becomes `['ballNames', 'nations', 'seq']` in whatever order the code builds it (sort both sides).
    - Make `makeCallbacks`' `onUpdateTeamRoster` mock return `true`.
  - `game-room-guards.test.ts`: `an applied roster patch echoes its seq`: `{ nations: [...], ballNames: [...], seq: 5 }` leaves `slot.rosterSeq === 5`.
  - `protocol.test.ts`:
    - `seq` of `-1`, `1.5` or `'2'` is refused.
    - A room-state slot without `rosterSeq` parses with `rosterSeq: 0`.
- [ ] **Step 2: Run them and see them fail.** Same three files. Expected: the new tests FAIL. The last three lobby tests may pass on the old code as pins; say which in the report.
- [ ] **Step 3: Implement** to the client rules above. Replace both `ponytail:` lines in the `buildPatch` comment with the remaining-limit comment where the add happens.
- [ ] **Step 4: Run the three files, `tests/server/multiplayer-integration.test.ts`, `tests/server/game-room-countries.test.ts`, and both `tsc` checks.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(lobby): fast roster edits build on the last one sent, not the roster on screen`

### Task 3: Id-less pages refused; map list checks terrain

**Files:**
- Modify: `src/net/Protocol.ts` `isBuildMismatch` (~66).
- Modify: `server/Library.ts`. Map checking moves into `LibraryStore` (`list`, ~145), and the `ponytail:` comment in `validLibraryData` (~93) goes.
- Test: `tests/net/protocol.test.ts`, `tests/server/multiplayer-integration.test.ts`, `tests/server/library.test.ts`.

**Interfaces:**
- Produces: `isBuildMismatch(undefined, serverBuildId)` returns `serverBuildId !== 'dev'`. The other cases are unchanged.

- [ ] **Step 1: Write the failing tests**
  - `protocol.test.ts` (~2046 asserts the old `false`): `isBuildMismatch(undefined, 'b1')` is `true`, and `isBuildMismatch(undefined, 'dev')` is `false`.
  - `multiplayer-integration.test.ts`:
    - Change `a client that sends no build id still gets in` to `a client that sends no build id is refused with VERSION_MISMATCH`, with the same assertions as the other-build test.
    - Add `a dev server lets a client with no build id in` (`buildId: 'dev'`).
  - `library.test.ts`:
    - `a map whose terrain does not parse is not listed`: `put` a valid map. Then rewrite its stored file with `data.voxelsRleBase64 = 'not-rle'` and bump its mtime with `fs.utimesSync`. `list('maps')` omits it.
    - `a fixed map lists again after its file changes` (Review Focus 3): restore the valid JSON and bump the mtime again. It is listed.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement**
  - `isBuildMismatch`: refuse `undefined` unless the server is `'dev'`, and delete the `ponytail:` comment.
  - Library: `list` keeps a `Map<string, { mtimeMs: number; size: number; ok: boolean }>` for maps, keyed by file name. On a miss or a changed mtime or size, it runs `parseCustomMapJson(JSON.stringify(item.data)).ok` together with the existing shape check. It drops entries for files no longer listed.
  - Test servers: any test server whose clients send no build id must say `buildId: 'dev'`. Otherwise `readBuildId(dist)` returns a real id once the worktree has been built, and those tests break. Grep `createGameServer(` and `startServer(` under `tests/`. Default the `startServer` helper to `buildId: 'dev'` unless the caller passes one.
- [ ] **Step 4: Run the three files, then run `npm run build` and run `tests/server/` again** (so a real `dist/build-id.txt` exists). Expected: PASS both times.
- [ ] **Step 5: Commit** `fix(server): refuse pages with no build id; the map list checks each map's terrain once per file change`

### Task 4: Setup announcer, preview cleanup, quips need the match's countries

**Files:**
- Modify: `src/ui/SetupOverlay.ts`:
  - `buildLibraryRow` (~1867–1882) and the `Saved ✓` write (~1922);
  - one new announcer element on `this.root` (~343).
- Modify: `src/style.css`: add `.sr-only` (the standard visually-hidden rule).
- Modify: `src/sim/game/Roster.ts`:
  - new `unregisterCustomNations(ids: Iterable<string>): void`;
  - `pickQuip`'s `custom` becomes required;
  - the registry `ponytail:` comment becomes a plain note.
- Modify: `src/render/CountryPreview.ts` `dispose()` (~79): call `unregisterCustomNations([DRAFT_ID])`, and delete the `ponytail:` comment (~73).
- Test:
  - `tests/ui/ui-overlays.test.ts`;
  - `tests/sim/custom-nations.test.ts`;
  - new `tests/sim/registry-boundary.test.ts`.

**Interfaces:**
- Produces: `unregisterCustomNations(ids: Iterable<string>): void`. `pickQuip(nationId, category, rng, custom: Readonly<Record<string, CustomCountry>>)`.

- [ ] **Step 1: Write the failing tests**
  - `ui-overlays.test.ts`:
    - `library messages are said by one persistent announcer`: after a team-library action writes a status, the Setup root's single `.sr-only[role=status]` element holds that text. That element is the same object after `refreshTeamLibrary()`.
    - The visible `.team-library-status` span has no `role` attribute.
    - A message written in the same tick as a re-render is still in the announcer.
    - The same message written twice changes the announcer's text both times, so it is said again. Alternate a trailing `'\u00a0'`.
  - `custom-nations.test.ts`: `unregisterCustomNations removes only the named ids`. Register `c__a` and `c__b`, then unregister `['c__a']`. `getCustomFlag('c__a')` is `undefined`, and `c__b` keeps its flag.
  - No preview test: `createCountryPreview()` returns null without a document and WebGL (CountryPreview.ts:20–24). The `unregisterCustomNations` unit test above plus review of the one-line `dispose` call covers it.
  - `registry-boundary.test.ts`: `game logic never reads the client country registry`. Read every `.ts` file under `src/sim` (except `src/sim/game/Roster.ts`), `src/net` and `server` with `fs`. No file matches `/\b(getNationDef|getCustomFlag|registeredCustomNations)\(/`.
- [ ] **Step 2: Run and see them fail** (the boundary test may already pass: it's a pin; say so in the report).
- [ ] **Step 3: Implement**
  - The announcer is created once in the constructor. `say` and the `Saved ✓` write set both the visible span and the announcer.
  - Delete the SetupOverlay `ponytail:` comment.
  - Fix the `pickQuip` callers that `tsc` flags. The only one is `tests/sim/roster-weapons.test.ts:50`, which passes `{}` or its defs.
- [ ] **Step 4: Run the three files, `tests/sim/roster-weapons.test.ts` and both `tsc` checks.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(setup): one announcer for library messages; the preview country is unregistered; quips take the match's countries`

### Task 5: Deep-shaft ball gets the roof cutaway

**Files:**
- Modify: `src/render/HybridCamera.ts`:
  - `sightPitch` (~39–59) returns `number | null`, with `null` when no pitch up to `MAX_PITCH` clears.
  - The orbit block (~860) sets a new public `sightBlocked: boolean` and deletes the `ponytail:` comment.
- Modify: `src/main.ts` `cutawayAllowed` (~4445): `... && (hasRoofOverhead(view.grid, active.pos) || hybridCamera.sightBlocked)`.
- Test: `tests/render/hybrid-camera.test.ts`.

**Interfaces:**
- Produces: `HybridCamera.sightBlocked: boolean`. It is true only in Tabletop orbit, for an active ball the viewer can see, when no pitch clears. It is false in every other mode and in the editor.

- [ ] **Step 1: Write the failing tests** in the existing sight-lift `describe`:
  - `a ball at the bottom of a deep roofless shaft is sightBlocked`: carve a 1×1 shaft deeper than any pitch can see down. The ball at the bottom gives `sightBlocked === true`, and `sightLift` stays 0 (no lift toward a pitch that never clears).
  - `an open-field ball is not sightBlocked`.
  - `a hidden ball is never sightBlocked` (fog: same shaft, ball not visible to the viewer). This mirrors the existing `never holds the sight lift when the active ball is hidden` test.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** A `null` from `sightPitch` means `want = 0` and `sightBlocked = true`. While the player has panned (`userControlledThisTurn`), `sightPitch` isn't called and `sightBlocked` is held, like the lift. It is still cleared for a ball the viewer can't see. Reset `sightBlocked = false` at the top of `update` for the non-orbit branches.
- [ ] **Step 4: Run `tests/render/hybrid-camera.test.ts` and `npx tsc --noEmit -p tsconfig.json`.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(camera): a ball no camera pitch can see gets the roof cutaway`

### Task 6: Radar corner spread, HUD rect cache, preview waits for loading clips

**Files:**
- Modify: `src/ui/RadarOverlay.ts` `spreadAlongEdge` (~52–88).
- Modify: `src/ui/MatchHud.ts` `panelRects` (~1535).
- Modify: `src/audio/SoundEngine.ts` `loadClip` / `previewClip` (~899–941).
- Test: `tests/ui/radar-overlay.test.ts`, `tests/ui/ui-overlays.test.ts`, `tests/audio/sound-engine.test.ts`.

**Interfaces:**
- Produces:
  - `panelRects(now: number = performance.now()): DOMRect[]`, cached for 250 ms;
  - `spreadAlongEdge` keeps its signature and input-order result.

- [ ] **Step 1: Write the failing tests**
  - `radar-overlay.test.ts`:
    - `arrows straddling the top-left corner keep the gap`: one anchor just right of the corner on the top edge and one just below it on the left edge. The two outputs are at least `gap` apart along the perimeter, measured both ways round.
    - `the wrap gap holds too`: on a ring whose perimeter is 300 with gap 99 and anchors at 0, 103 and 104, every gap is at least 99 measured round the ring (the forward pass alone leaves 98 at the wrap).
    - `too many arrows shrink the gap evenly`: with `n * gap > perimeter`, consecutive outputs are about `perimeter / n` apart.
    - `zero and one anchor return as given` (a pin).
  - `ui-overlays.test.ts`, next to `panelRects skips the banner...` (~1539):
    - `panelRects measures at most every 250 ms`: count `getBoundingClientRect` calls on the fakes. Calls at `now = 0` and `now = 200` measure once, and `now = 260` measures again.
  - `sound-engine.test.ts`, next to `previewClip plays once the clip is ready` (~891):
    - `previewClip during a preload plays once that load lands`: `preloadClips([url])` with a held fetch, then `previewClip(url)`, then resolve the fetch. One buffer source starts.
    - `previewClip of a clip whose load fails plays nothing and does not throw` (Review Focus 5; a pin).
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement**
  - **Radar:** start the forward pass just after the widest gap between consecutive sorted anchors, including the wrap gap. Unwrap the positions after the start by adding `total`. Use `gap = Math.min(gap, total / n)`. Then clamp the last arrow to `first + total - gap` and run a backward pass (`s[k] = min(s[k], s[k+1] - gap)` for k = n−2 … 1). Delete the `ponytail:` comment.
  - **HUD:** cache `{ at, rects }` and recompute when `now - at >= 250`. Delete the `ponytail:` comment.
  - **Sound:** keep a `Map<string, Promise<void>>` of in-flight loads. `loadClip` returns the in-flight promise for a URL already loading. Delete the `ponytail:` comment.
- [ ] **Step 4: Run the three files.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(match): radar arrows clear the corner; HUD rects cached 250 ms; previews wait for loading clips`

### Task 7: Undo history byte budget; two comments reworded

**Files:**
- Modify: `src/sim/editor/EditorHistory.ts`:
  - `pushEntry` (~192);
  - the snapshot `ponytail:` comment (~235);
  - new `export const HISTORY_BYTE_BUDGET = 64 * 1024 * 1024`;
  - the constructor gains `byteBudget = HISTORY_BYTE_BUDGET` after `maxEntries`.
- Modify: `src/sim/editor/EditorSession.ts:435` and `src/render/HazardParticles.ts:466`: comment only.
- Test: `tests/sim/voxel-editor.test.ts`.

**Interfaces:**
- Produces: `new EditorHistory(maxEntries = 40, byteBudget = HISTORY_BYTE_BUDGET)`. An entry's size is the sum of its typed arrays' `byteLength` (snapshots: both `voxelsRle`; voxels: `indices`, `before` and `after`). Other kinds count 0.

- [ ] **Step 1: Write the failing tests**
  - `history drops the oldest steps past the byte budget`: `new EditorHistory(40, 1000)`. Push three 400-byte voxel steps with `pushVoxels(new Uint32Array(50), new Uint8Array(100), new Uint8Array(100))`, on an `EditorSession`'s history or with real indices, so undo applies. Made-up snapshots don't decode: EditorHistory.ts:115–120. `undoCount` is 2, and undo applies the newest two.
  - `one step bigger than the budget is still undoable` (Review Focus 4; a pin): with a budget of 100, push one 400-byte voxel step. `undoCount` is 1, and undo applies.
  - The 40-step cap is already pinned at voxel-editor.test.ts:385.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement**
  - Sum the undo stack's bytes inside `pushEntry` (at most 40 entries, so no running total to keep in step across undo, redo and `clear()`). After the step-cap trim, drop the oldest entries while `total > byteBudget && undoStack.length > 1`. The redo stack (cleared on push) adds nothing.
  - Replace the snapshot `ponytail:` comment with a plain note naming the budget.
  - Reword the two comments without the `ponytail:` tag:
    - **EditorSession:** one stroke-start copy is reused per session, to avoid a full-map allocation on every stroke. It is freed with the session.
    - **HazardParticles:** every cloud drifts with the one global wind, as the game logic does.
- [ ] **Step 4: Run `tests/sim/voxel-editor.test.ts` and `npx tsc --noEmit -p tsconfig.json`.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(editor): undo history keeps a 64 MiB byte budget; reword two no-limit comments`

### Task 8 (controller): backlog, full suite, build, browser check

- [ ] **Shortcut comments:** `grep -rnE '(//|\*) ?ponytail:' src server` prints only Task 2's remaining-limit comment.
- [ ] **Backlog:**
  - Add TASK-24, "Known limits pass" (Done), with a summary of the 12 fixes. Edit the file by hand: the `backlog` CLI rewrites `config.yml`.
  - Add a TASK-15 check: "a ball at the bottom of a deep roofless shaft shows through the roof cutaway in Tabletop".
- [ ] **Suite and build:** `npm test -- --testTimeout=60000` and `npm run build`. Re-run any timing failure's file alone.
- [ ] **Headless browser check** on a scratch server (8791, scratch `DATA_DIR`):
  - two quick lobby picks both land;
  - the grave dropdown on a loaded team keeps its other uploads;
  - Quick Play starts with no page errors.
- [ ] **Commit:** `chore(backlog): TASK-24 known limits pass; TASK-15 deep-shaft check`.

### After merge (controller, with the owner's yes to merge)

- [ ] Merge PR #23 and this branch's PR with merge commits. Then run `./deploy.sh` from an up-to-date main checkout.
  - If its test step fails only on the known timing files, re-run those alone, then run `SKIP_TESTS=1 ./deploy.sh`.
  - Report the script's smoke-test lines.
