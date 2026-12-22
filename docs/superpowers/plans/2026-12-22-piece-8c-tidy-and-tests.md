# Piece 8c — Tidy and Tests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the five deferred-minor backlog tasks:
- custom teams part 1 (TASK-12);
- custom countries (TASK-19);
- the editor pass (TASK-20);
- the gameplay and visuals pass (TASK-21);
- online and library sturdiness (TASK-22).

This is the last piece of the 8-feature roadmap.

**Architecture:** There are no new systems. Each fix lands in the module that owns the bug. The one behaviour change worth knowing about: lobby roster edits send only the fields they change, and the server already merges partial patches. That removes the race where two quick edits undo each other.

**Tech Stack:** Vite 6, TypeScript, three.js 0.174, vitest 3 (node env, `FakeElement` DOM fakes), Node `ws` server, bash (`deploy.sh`).

**Spec:**
- The acceptance criteria of backlog TASK-12, TASK-19, TASK-20, TASK-21 and TASK-22, quoted in each task below.
- The owner's standing rule: "the server should be the authoritative source".
- The owner's plan answers, recorded as rulings R2 and R3. Until the owner answers, they hold the recommended option.

**Base:** main `3d709d8` (Piece 8b #20). Line numbers are approximate, so find the named code.

## Global Constraints
- **Working area:** work only in `/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/piece-8c`, on branch `feat/piece-8c`.
- **Git and servers:**
  - Never run `git stash`.
  - Never run `deploy.sh`, `ssh` or `rsync`.
  - Subagents start no servers except the in-process `createGameServer({ port: 0 })` that tests already use.
  - Only the controller starts real servers (Task 9), on port 8791 with a scratch `DATA_DIR`, never 8787.
- **Sim:** the match simulation's behaviour is unchanged. The only `src/sim` edits allowed are:
  - `src/sim/editor/EditorHistory.ts`: the Task 8 undo fix;
  - `src/sim/game/TeamRules.ts`: export one constant (Task 2);
  - `src/sim/ai/CpuPlanner.ts`: move one function, with no logic change (Task 8).
- **Authority:** the server decides what a roster holds (Task 4 caps ball names on the server).
- **User text:**
  - set it with `textContent` only;
  - the exact copy is fixed in the tasks.
- **Additions:**
  - no new dependencies;
  - one new file only: `tests/render/country-preview.test.ts`.
- **Ponytail:** the smallest working diff. A deliberate shortcut gets a `ponytail:` comment naming its ceiling.
- **TDD:** write the failing test, watch it fail, implement, then watch it pass. Tests that only pin existing behaviour pass at once. They are marked **(pins)**, and the report must say they passed before any change.
- **Test runs:**
  - Every task runs `npx vitest run <its test files> --testTimeout=60000` plus `npm run typecheck`.
  - Tasks 4 and 6 also run `npx vitest run tests/net tests/server --testTimeout=60000`.
  - Task 8 runs the full suite.
  - The host is heavily loaded. If a long test file (`country-shapes`, `wave4`, island generator) times out, re-run that file alone before calling it a failure.
- **Commits:** conventional messages ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Order and shared files:** tasks run one at a time, in order.
  - `src/ui/SetupOverlay.ts`: Task 2 changes one import; Task 3 makes the rest of its changes.
  - `tests/ui/ui-overlays.test.ts`: Tasks 3 and 7.
  - `tests/server/library.test.ts`: Task 4.
  - `src/main.ts`: Task 6 only.

## Review Focus
1. **A nations edit must still carry its ball names.** The server clears every ball name when `nations` arrives without `ballNames` (GameRoom ~1008). So a chip remove or add must send both, aligned. Pinned by the Task 2 test `removing a chip sends nations and the aligned ball names`.
2. **Two dropdown edits within one round trip.** The second patch must carry only its own field, so it cannot put back the first edit's old value. Pinned by the Task 2 test `two quick dropdown edits don't undo each other`.
3. **A deploy with a failing `npm ci`.**
   - The VPS must keep the old `dist/` and the old server together.
   - The smoke test must exit non-zero on any server `error` reply, including `VERSION_MISMATCH`, and still pass on a good deploy.
   - Pinned by the Task 1 read-through and `bash -n deploy.sh`. The controller also re-reads the final order.
4. **Library writes during a refresh or upload.**
   - A team saved or deleted while the team list refreshes keeps the player's change.
   - A map saved while its browser copy uploads keeps the newer save.
   - Pinned by the Task 5 tests.
5. **A version mismatch during the silent rejoin on page load.** The player sees the version message with Reload instead of nothing. This is `main.ts` wiring, so it is pinned by the Task 9 browser check.

## Rulings

**R1. Roster edits send only what they change (TASK-12 #1).**
- `LobbyOverlay.buildPatch(slot, overrides)` returns only `overrides`. The one addition: when `ballNames` is present, it is aligned to `overrides.nations ?? slot.nations` (padded with `''`, trimmed, sliced to `MAX_BALL_NAME_LEN`).
- **What each control sends:**
  - the team-name box sends `{ name }`;
  - each dropdown sends `{ [key] }`, plus `media` when it drops an upload, as today;
  - a chip remove or roster pick sends `{ nations, ballNames }`;
  - a ball-name box sends `{ ballNames: effectiveBallNames(slot) }`.
- **Why:** the wire type and the server parse and merge partial patches field by field (Protocol ~942, GameRoom ~1005). So nothing needs to be held on the client, and the server stays authoritative.
- **Ceiling (`ponytail:`):** two nations edits within one round trip are each based on the roster shown on screen, so the later one wins. That matches what the player saw.

**R2. Silent rejoin on page load hits `VERSION_MISMATCH` (TASK-22 #4). Owner question 1; recommended option A.**
- **A (default):** fall through to the terminal block. That block opens the lobby screen, then shows the version message with Reload, the same as a mid-match mismatch.
- **B:** stay on Setup and show the message in Setup's notice line, with no Reload button.

**R3. Editor hint bar below 900 px (TASK-20 #4). Owner question 2; recommended option A.**
- **A (default):** below 900 px a short key list shows in place of the full one. The full list stays in the tooltip.
  - It is done with two spans and a CSS media query, so it follows window resizes with no JS.
  - Short copy:
    - fly: `'1–7 Tools · WASD Fly · Space/Shift Up/Down · LMB Break · RMB Place · V Orbit · Esc Cursor · Ctrl+Z Undo'`
    - fort tool: `'LMB Place · 8 Keep · 9 Slot · 0 Bridge · M Mirror · RMB Orbit · Ctrl+Z Undo'`
    - default: `'1–7 Tools · LMB Sculpt · RMB Orbit · WASD Pan · Wheel Zoom · V Fly · Ctrl+Z Undo'`
- **B:** below 900 px the bar grows to three lines, CSS only. A very narrow window can still clip the tail.

**R4. Over-cap roster label (TASK-12 #4).**
- **The label:** `+ Roster (n/cap)` and `Done (n/cap)` show `Math.min(n, cap)`. This applies in both overlays. The existing over-cap note already says who sits out.
- **Chip tooltip:** it names what the chip shows, the custom ball name when one is set, else the country.
  - A removable chip reads `Click to remove <shown name>`.
  - Chips at index ≥ cap add ` (sits out: only the first <cap> play)`.

**R5. Where the new Setup messages show (TASK-19 #1, #2).**
- They use Setup's existing notice line, `showCustomMapNotice(message, isError)`, which has `role=status`.
- **Copy:**
  - a failed or rejected country delete: the library's error text if any, else `'Delete failed.'` (isError true);
  - saved while the team is full: `'Saved to your library, but the team is full.'` (isError false).

**R6. Items closed with no code change.** Each gets one line in the backlog final summary.
- **TASK-12 #4, "openNamesTeams keeps Quick-Play-replaced teams":** not real. `SetupOverlay.teams` is never reassigned, and Quick Play builds a fresh team list.
- **TASK-19 #3, "`hide()` clears the hidden-flag set":** it must not. `main.ts` calls `lobbyOverlay.hide()` at match start, after `match_init` set the hidden flags. The flags are already reset on return to Setup and at match start. Only the `c_hidden` constant is done (Task 2).
- **TASK-20 #1, shape labels:** they already live in one place, `MapSelectorControl.PROCEDURAL_PRESET_OPTIONS`. Task 8 deletes the dead `ISLAND_SHAPES` alias.
- **TASK-21 #2, nameplate depth test:** no clipping was seen at max zoom in the 8a checks. `depthTest:false` would show plates through hills, which reads as a fog leak.
- **TASK-21 #3, gas drift after a resolve timeout:**
  - This is render-only and cosmetic. Up to about 2 voxels of drift over at most 2.8 s, and only after a 15 s timeout.
  - The renderer can't tell which puffs belong to the timed-out cloud.
- **`main.ts` glue tests:** the reload wiring (TASK-22 #8), the diamond-lift and grave-viewer wiring (TASK-21 #5) and the editor wiring (TASK-20 #5).
  - Both halves of each are already unit-tested.
  - The glue lives in the `main()` closure, and extracting helpers costs more than it buys.
  - Task 9's browser check covers the reload path. The rest is covered by the playtest (TASK-15).
- **TASK-19 #5, the flag image `onerror` test:** `drawCustomFlag` sets no `onerror`. A failed image leaves the placeholder flag, which is the intended fallback, so only `onload` gets a test (Task 7).
- **TASK-21 #1, playtest by hand:** moved into TASK-15, the owner's playtest list (Task 9).

**R7. Restored status text is silent (TASK-22 #6).** A message restored after a re-render is not re-announced, because it was announced when first written. Ceiling: a re-render in the same tick as the write drops the announcement.

---

### Task 1: Deploy script order and smoke test (TASK-22 #1, #2)

**Files:**
- Modify: `deploy.sh` (steps 4–6, ~53–110)

**Interfaces:** none.

- [ ] **Step 1: Reorder steps 4–5 so `dist/` is synced last, just before the restart.** The new order:
  1. rsync `package.json` and `package-lock.json`;
  2. ssh: `npm ci --omit=dev …` and `chown` data;
  3. rsync `dist-server/`, the systemd unit and the Apache conf;
  4. rsync `dist/`;
  5. ssh: daemon-reload, enable, restart, the Apache vhost include, configtest, reload and the health loop. Keep this block unchanged.

  Keep `set -e` in both ssh blocks and keep the `=== n/6` banners, renumbering their text if needed. Add one comment line: `# dist goes last: the running server keeps its build id in memory, so new pages must not arrive before the restart.`
- [ ] **Step 2: Make the smoke test send the build id and fail on any error reply.** In the `node --input-type=module -e` block:
  - read `dist/build-id.txt`, trimmed, with `node:fs`;
  - send it as `buildId` on `create_room`;
  - on `msg.type === 'error'`, print `Live WSS refused: <code> <message>` to stderr and `process.exit(1)`.

  Before the block, add a shell guard: if `dist/build-id.txt` is missing, print an error and exit 1. A build that made no id is broken.
- [ ] **Step 3: Verify.**
  - Run `bash -n deploy.sh`. Expected: no output.
  - If `shellcheck` is installed, run `shellcheck -S warning deploy.sh`. Expected: no new warnings compared with `git show HEAD:deploy.sh | shellcheck -S warning -`.
  - Then `git diff deploy.sh` and read it: every original remote command is still present, exactly once.
- [ ] **Step 4: Commit** `fix(deploy): sync dist last so a failed install can't strand new pages; smoke test sends the build id (TASK-22)`.

### Task 2: Lobby roster patches, names, labels and tests (TASK-12 #1–#3, #5 part, #6 part; TASK-19 #3 part, #5 part; TASK-22 #8 part)

**Files:**
- Modify: `src/ui/LobbyOverlay.ts`, `src/sim/game/TeamRules.ts`, `src/ui/SetupOverlay.ts` (the import only)
- Test: `tests/ui/lobby-overlay.test.ts`

**Interfaces:**
- Produces: `export const MIN_BALLS_PER_TEAM = 1` in `src/sim/game/TeamRules.ts`. Both overlays import it and drop their local copies.
- Produces: `buildPatch` per R1. Its return type stays `Partial<TeamIdentityPatch>`.

- [ ] **Step 1: Write the failing tests.** All in `tests/ui/lobby-overlay.test.ts`, reusing `room()`, `slot()`, `setup()`, `byAria()` and `makeCallbacks()`.
  - **`two quick dropdown edits don't undo each other`:**
    - Change the grave select, then the victory select, with no `syncRoomState` between them.
    - The last patch equals `{ victorySound: <new> }`. It has no `graveStyle`, `name` or `nations` key.
  - **`removing a chip sends nations and the aligned ball names`:**
    - Use a slot with nations `['poland','usa','uk']` and ballNames `['A','','C']`, and remove chip 1.
    - The patch equals `{ nations: ['poland','uk'], ballNames: ['A','C'] }`.
  - **`a ball-name edit sends only ball names`:** the patch keys are exactly `['ballNames']`, and the names are trimmed.
  - **`a team name with control characters doesn't linger`:**
    - Type `'Te\u0001am'` and fire `change`. The patch name is `'Team'`.
    - Then type `'Alpha\t'` on a slot named `'Alpha'` and fire `change`. No patch is sent, and after the next render the box shows `'Alpha'`.
  - **`the team-name box keeps focus across re-renders`:** copy the ball-name focus test at ~809. The focus key is `team-name-<teamIndex>`. Use whatever key the code sets, and read it first.
  - **`Roster and Names toggles report aria-expanded`:** the attribute is `'false'`, then `'true'` after a click.
  - **`preview and ball-name labels name the team`:**
    - The ▶ buttons are labelled `Preview victory sound for <team>` and `Preview loser sound for <team>`.
    - The ball box is labelled `Name for <team> ball 1`.
    - Update the existing `byAria(parent, 'Name for ball …')` queries to match.
  - **`an over-cap roster label is clamped`:** 8 nations with 4 teams (cap 6) shows `+ Roster (6/6)`. Chip 7's title ends with `(sits out: only the first 6 play)`.
  - **`a deleted custom country still renders its chip`:** the slot holds `c_<id>` that is not registered. A chip renders, named by the placeholder `getNationDef` fallback.
  - **`crowding warning on a small custom map`:** model it on the preset crowding test at ~886. Set `setCustomMaps([...])` and `room.customMapSummary` to a map with fewer spawns than balls. The same warning shows.
  - **`built-in grave over an upload clears only that media` (TASK-22 #8):** at ~1035–1041, replace the `'media' in patch` check with `expect(patch.media).toEqual({})`.
- [ ] **Step 2: Run** `npx vitest run tests/ui/lobby-overlay.test.ts --testTimeout=60000`. Expected:
  - the new behaviour tests fail;
  - the crowding test, the focus test and the deleted-chip test may pass, as **(pins)**.
- [ ] **Step 3: Implement.**
  - `buildPatch` per R1, and the four call sites per R1.
  - **The team-name `change` handler:**
    - `const next = sanitizeDisplayName(input.value, slot.name, MAX_TEAM_NAME_LEN)`.
    - If `next === slot.name`, set `teamNameDraft = null`, set the box back to `slot.name`, and send nothing.
    - Otherwise store the draft as `next` and send `{ name: next }`.
  - Add `aria-expanded` on the Roster and Names toggles.
  - The label text per the tests.
  - The label and chip titles per R4.
  - `const HIDDEN_FLAG_ID = 'c_hidden'`, with the comment `// unregistered on purpose: resolves to the grey placeholder`. Use it at ~2089.
  - `MIN_BALLS_PER_TEAM` from TeamRules, in both overlays.
- [ ] **Step 4: Run** the same file, plus `npx vitest run tests/ui --testTimeout=60000` and `npm run typecheck`. Expected: PASS. Update any older test that asserted a full patch, and list those tests in the report.
- [ ] **Step 5: Commit** `fix(lobby): roster edits send only what changed, clean team names, labelled toggles and previews (TASK-12, TASK-19)`.

### Task 3: Setup overlay labels, country delete and save, library status (TASK-12 #3, #4 part, #6 part; TASK-19 #1, #2; TASK-22 #6)

**Files:**
- Modify: `src/ui/SetupOverlay.ts`
- Test: `tests/ui/ui-overlays.test.ts`

**Interfaces:** Consumes `MIN_BALLS_PER_TEAM` from Task 2.

- [ ] **Step 1: Write the failing tests** in `tests/ui/ui-overlays.test.ts`, reusing the file's Setup helpers (`mk`, `lab`, `flush`, `findAll`) and its `countryLibrary` fake.
  - **`a failed country delete re-arms the button and says why`:**
    - `remove` resolves to `{ ok: false, error: 'Nope.' }`. After two clicks and a flush:
      - the button reads `×` and is enabled;
      - the notice shows `'Nope.'`;
      - the tile is still there.
    - Then `remove` rejects. The notice shows `'Delete failed.'`.
  - **`saving a country into a full team says it wasn't added`:**
    - `save` resolves ok while the team is at its cap.
    - The notice shows `'Saved to your library, but the team is full.'`, and `team.nations` is unchanged.
  - **`a team delete failure survives a library re-render` (TASK-22 #6):**
    - Extend the existing failed-team-delete test at ~560–585.
    - After the failure, call `setup.refreshTeamLibrary()`, find the row's status again, and assert it still shows the error.
  - **`Setup Roster and Names toggles report aria-expanded`, and `Setup previews and ball names name the team`:** the same copy as Task 2.
  - **`Setup over-cap label is clamped`:** the same as Task 2, for Setup.
  - **`Setup crowding warning on a small custom map`:** model it on the preset test at ~905, as **(pins)** if it passes.
- [ ] **Step 2: Run** the file. Expected: the new behaviour tests fail.
- [ ] **Step 3: Implement.**
  - **Country delete (~1676–1698):** copy the `TeamLibraryMenu` pattern.
    - On confirm: `armTimer = null` and `del.disabled = true`.
    - Then `lib.remove(id).catch(() => ({ ok: false as const, error: 'Delete failed.' }))`.
    - On ok, `renderTeams()`. Otherwise `showCustomMapNotice(r.error || 'Delete failed.', true)`.
    - In `finally`, reset the text, aria and `disabled`.
  - **Country editor `onDone` (~1719):** when there is no room, call `showCustomMapNotice('Saved to your library, but the team is full.')`.
  - **Team library status (~1833–1912):**
    - Add `private readonly libraryStatus = new WeakMap<TeamConfig, string>()`.
    - A local `say(text)` writes both the map entry and the span, at all five write sites.
    - A new row starts with `libraryStatus.get(team) ?? ''`.
    - Add the R7 `ponytail:` note.
  - The labels per R4, and aria per Task 2.
- [ ] **Step 4: Run** the file, `npx vitest run tests/ui --testTimeout=60000` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(setup): country delete re-arms and explains, full-team save says so, library status survives re-renders (TASK-19, TASK-22)`.

### Task 4: Server and protocol tidy, server tests (TASK-12 #5 part; TASK-19 #4 part, #5 part; TASK-22 #8 part)

**Files:**
- Modify: `server/GameRoom.ts`, `src/net/Protocol.ts`
- Test: `tests/server/game-room-countries.test.ts`, `tests/server/library.test.ts`, `tests/net/protocol.test.ts`, `tests/server/game-room-guards.test.ts`

**Interfaces:** none new.

- [ ] **Step 1: Write the failing tests.**
  - **`ball names beyond the roster are dropped`** (game-room-guards, `setup(...)` at ~417):
    - A patch `{ ballNames: ['a','b','c','d'] }` on a 3-nation slot leaves `slot.ballNames.length === 3`.
    - A patch `{ nations: ['poland'], ballNames: ['a','b'] }` leaves `['a']`.
  - **`the team-full cap follows the team count`** (game-room-countries, ~73): with `setup('cpu', 3)` and `setup('cpu', 4)`, adding countries stops at `teamSizeCap(3)` and `teamSizeCap(4)`, with `TEAM_FULL`. **(pins)**
  - **`leaving resets the slot`, `claiming an empty slot resets its roster`** (game-room-countries, near ~84): cover the `removePlayerRecord` and `select_team` claim-from-empty paths. Read them and assert what they reset. **(pins)**
  - **`starting a match prunes unused custom nations`** (game-room-countries): drop a custom nation from the roster, then start. `matchConfig.customNations` no longer holds it. **(pins)**
  - **`a country with no flag is refused`** (library.test, ~474): `putCountry(base, 'country_c4', { name: 'X', accessory: 'none', quips: {} })` gives 400. **(pins)**
  - **`fmtSize 14 is caught by its own guard`** (library.test, ~460):
    - Rebuild the case so the fmt chunk really is 14 bytes: splice 2 bytes out (`Buffer.concat([b.subarray(0, 34), b.subarray(36)])`) and set the size to 14.
    - Expect `'Sound has no usable data chunk.'`.
    - **Mutation check:** comment out the `size < 16` guard in `server/Library.ts` and run the test. It must now fail. Restore the guard, and say so in the report.
  - **`ball names are cleaned and capped on the wire`** (protocol.test, `parseClientMessage`): `'  a\u0001 '` becomes `'a'`, and 9 names are refused. **(pins)**
- [ ] **Step 2: Run** those files. Expected: the first test fails; the rest pass, except fmtSize until it is rebuilt.
- [ ] **Step 3: Implement.**
  - In `GameRoom`, after the nations assignment: `slot.ballNames = patch.ballNames.slice(0, slot.nations.length)`.
  - Add a local `defaultNations(i)` returning `[...(DEFAULT_TEAM_NATIONS[i] ?? DEFAULT_TEAM_NATIONS[0])]`, used at both places (~210 and ~228).
  - In `Protocol.ts`, merge the two `../sim/game/Types` imports into one.
- [ ] **Step 4: Run** those files, plus `npx vitest run tests/net tests/server --testTimeout=60000` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(server): ball names can't outnumber the roster; one default-nations fallback; tests for country caps, slot resets, prune and sniff guards (TASK-12, TASK-19, TASK-22)`.

### Task 5: Library races (TASK-22 #3, #5)

**Files:**
- Modify: `src/storage/TeamLibrary.ts`, `src/storage/MapLibrary.ts`
- Test: `tests/storage/team-library.test.ts`, `tests/storage/map-library.test.ts`

**Interfaces:** none new. TeamLibrary copies MapLibrary's `pendingWrites` pattern (MapLibrary ~49, ~67–70, ~93–96). It leaves out the browser-upload and trash parts.

- [ ] **Step 1: Write the failing tests.**
  - **team-library.test** (add a gated GET: the list response waits on a promise you resolve, modelled on map-library's `holdGet`):
    - **`a delete during refresh stays deleted`:** after the refresh, `list()` lacks the deleted id.
    - **`a save during refresh survives it`:** after the refresh, `list()` has the saved team.
    - **`a newer copy in the refresh beats an older pending save`:** the fetched `savedAt` is greater, so the fetched copy wins.
  - **map-library.test, `a save while the browser copy uploads keeps the save`:**
    - Model it on `a delete while the browser copy is mid-upload stays deleted` (~318–334).
    - Hold only the first PUT, using a counter.
    - Seed a local `map_a`, start `refresh()`, `await saveMap(map_a 'Mine')`, then release.
    - `listMaps()` names equal `['Mine']`.
- [ ] **Step 2: Run** both files. Expected: the four new tests fail, apart from any that pass early, which are reported as such.
- [ ] **Step 3: Implement.**
  - **TeamLibrary:**
    - Add `pendingWrites: Map<string, LibraryItem<SavedTeam> | null> | null`. Set it in `doRefresh` and clear it in `refresh`'s `finally`.
    - `save` and `remove` record into it.
    - After the cache rebuild, re-apply pending writes. A pending save loses to a fetched copy with a greater `savedAt`.
  - **MapLibrary ~113:** guard with `res.ok && !this.pendingWrites?.has(sid)`.
- [ ] **Step 4: Run** both files and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(library): team writes during a refresh win; a save during a map upload isn't overwritten (TASK-22)`.

### Task 6: Online wiring in main.ts (TASK-22 #4, #8 part; TASK-19 #4 part; TASK-20 #3; TASK-12 #5 part)

**Files:**
- Modify: `src/main.ts`
- Test: `tests/net/remote-match-view.test.ts`

**Interfaces:** none new.

- [ ] **Step 1: Write the test `a reconnect to the default URL carries the build id`** in remote-match-view.test, using `FakeWebSocket`, `createMemoryStorage` and `makePlayingRoomState`:
  1. `client.connect()` with no URL, then `session_assigned`.
  2. `triggerUnexpectedClose()`, then `advanceTimersByTimeAsync(1000)`, then open `sockets[1]`.
  3. `JSON.parse(sockets[1].sent[0]).buildId === CLIENT_BUILD_ID`.

  **(pins)**
- [ ] **Step 2: Run it.** Expected: PASS.
- [ ] **Step 3: Implement the `main.ts` changes**, none of which have unit tests (R6):
  - **Silent rejoin (~2541), per R2:**
    - A: when `code === 'VERSION_MISMATCH'`, clear `silentAutoRejoinInFlight` and don't return. In the terminal block, call `openLobbyMode(null, null)` when `appMode === 'match' || code === 'VERSION_MISMATCH'`, before `setConnectionStatus(message, true, true)`.
    - B: keep the return, and call `setupOverlay.showCustomMapNotice(message, true)` before it.
    - Check that `openLobbyMode` clears the status before the message is set, not after.
  - **`refreshLibraryFor` (~937–950):** `Promise.all([countryLibrary.refresh(), teamLibrary.refresh()])`, then one `refreshTeamLibrary()` when the mode still matches.
  - **`dropEditorSession` (~1454):** add `editorReturnView = null`.
  - **`graveField.add` calls (~1729, ~1742):** hoist `const look = graveLook(...)`.
- [ ] **Step 4: Run** `npx vitest run tests/net tests/server --testTimeout=60000` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(online): a version mismatch on page-load rejoin shows the reload message; one library render; editor return view cleared (TASK-22, TASK-19, TASK-20)`.

### Task 7: Render, audio, HUD and camera (TASK-22 #7; TASK-12 #5 part, #6 part; TASK-19 #5 part; TASK-21 #4, #5 part; TASK-20 #5 part)

**Files:**
- Modify: `src/render/GraveField.ts`, `src/audio/SoundEngine.ts`, `src/ui/TeamPanel.ts`, `src/render/HybridCamera.ts`
- Test:
  - `tests/render/grave-field.test.ts`
  - `tests/audio/sound-engine.test.ts`
  - `tests/ui/team-panel.test.ts`
  - `tests/render/hybrid-camera.test.ts`
  - `tests/ui/ui-overlays.test.ts`
  - `tests/render/countryball-render.test.ts`
  - `tests/render/country-preview.test.ts` (new)

**Interfaces:** Produces `private isLocalActingOrRetreat(engine: MatchView | null): boolean` on HybridCamera.

- [ ] **Step 1: Write the failing tests.**
  - **`a grave sinking before its picture loads gets the picture`** (grave-field, near ~387):
    - Use the `pictureTexture` hook and capture `onLoad`.
    - Start the sink, call `onLoad`, then `update`.
    - Every sinking clone material that showed the board now has `map` set.
  - **`one texture gives one flag material`** (grave-field, near ~270): two flag graves with `flagTexture: () => a` share a material. **(pins)**
  - **`half-sphere geometries with different heights aren't shared`** (grave-field): two styles or sizes with the same radius and different `sy` give different geometry objects. If no built-in style has that combination, test the key helper directly. Say which in the report.
  - **`an out-of-range winner plays no victory sound`** (sound-engine, ~724): `ended(5)` and `ended(-1)` don't call `playVictorySound`, and the losers still play. **(pins)**
  - **`a flag change re-renders the team panel`** (team-panel.test): change only `flagNationId` or `flagAsset`, and the panel re-renders.
  - **`setOrbitView clamps target and distance`** (hybrid-camera, near ~359): `setOrbitView({ target: { x: -50, y: 999, z: 1e6 }, distance: 1e6, yaw: 0, pitch: 0 })`, then `getOrbitView()` is inside the board bounds and `[min, max]` distance. Pitch is not asserted, because it isn't clamped. **(pins)**
  - **`panelRects skips the banner, the reticle and empty panels`** (ui-overlays, near the `MatchHud` tests at ~1056):
    - Stub `getBoundingClientRect` on a few `hud.root` children: the banner, the reticle, one zero-size child and two real ones.
    - Only the two real rects come back.
  - **`a custom flag repaints when its image loads`** (countryball-render, ~713): stub `globalThis.Image`, fire `onload`, and the flag texture gets `needsUpdate`. **(pins)**
  - **`createCountryPreview returns null with no document`** (new `country-preview.test.ts`). **(pins)**
- [ ] **Step 2: Run** those files. Expected: the sink, half-sphere and team-panel tests fail; the rest pass.
- [ ] **Step 3: Implement.**
  - **GraveField:**
    - At sink start, keep each clone's source material.
    - In the sinking update, when `clone.map !== src.map`, copy `map` and `color` and set `needsUpdate`.
    - Change the half-sphere geometry key to `` `half${r}:${sy}` ``.
  - **SoundEngine ~875:** narrow the winner without `!`, e.g. `const w = hasWinner ? teams[winner] : undefined`.
  - **TeamPanel ~195:** add `flagNationId` and `flagAsset` to the signature.
  - **HybridCamera:** add `isLocalActingOrRetreat`, used by the re-follow block (~572) and the `isHumanActingOrRetreat` site (~758).
- [ ] **Step 4: Run** those files and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(render): sinking graves keep a late picture; tidy grave, sound, team panel and camera code; HUD and camera tests (TASK-22, TASK-12, TASK-19, TASK-20, TASK-21)`.

### Task 8: Editor history, hint bar, sim-side tidy and tests (TASK-20 #2, #4, #5 part, #1 cleanup; TASK-12 #5 part; TASK-21 #5 part)

**Files:**
- Modify:
  - `src/sim/editor/EditorHistory.ts`
  - `src/ui/editorKeys.ts`
  - `src/ui/EditorOverlay.ts`
  - `src/style.css`
  - `src/sim/ai/CpuPlanner.ts`
- Test:
  - `tests/sim/voxel-editor.test.ts`
  - `tests/ui/editor-overlay.test.ts`
  - `tests/ui/editor-keys.test.ts`
  - `tests/sim/physics.test.ts`

**Interfaces:** Produces `editorControlsHintShort(fly: boolean, isFortTool?: boolean): string` in `editorKeys.ts` (R3 A). Under R3 B there is no new function.

- [ ] **Step 1: Write the failing tests.**
  - **`a failed undo keeps its history entry`**, and the redo mirror (voxel-editor):
    - Push an entry whose snapshot can't decode (a `voxelsRle` of the wrong length) via the public `history`.
    - `undo()` returns `applied: false`, and `undoCount` is unchanged.
    - The same for redo.
  - **`the short hint keeps the main keys`** (editor-keys, R3 A): for each mode, `editorControlsHintShort` equals the R3 copy, and it is shorter than `editorControlsHint`.
  - **`the hint bar holds both lists and the full one as a tooltip`** (editor-overlay, ~333): `.editor-controls-hint` has a `title` equal to the full hint. Its `.hint-full` child shows the full text and its `.hint-short` child shows the short text.
  - **`isEditableVoxelCoord rejects the border and out-of-range coordinates`** (voxel-editor). **(pins)**
  - **`the damage budget spends the requested damage`** (physics): a unit at hp 5, a point-blank blast of 40, and `remainingDamage = { [id]: 40 }`. Then `hits[0].damage === 5` and `remainingDamage[id] === 0`. **(pins)**
  - **editor-overlay ~598–614:** wrap the `Math.random` spy test body in `try { … } finally { spy.mockRestore(); overlay.dispose(); }`.
- [ ] **Step 2: Run** those files. Expected: the undo, redo and hint tests fail.
- [ ] **Step 3: Implement.**
  - **EditorHistory undo and redo:** peek at the top entry. Pop it and push it onto the other stack only when `result.applied`.
  - **The R3 hint:**
    - add `editorControlsHintShort`;
    - `EditorOverlay` renders two spans (`.hint-full`, `.hint-short`) at both hint sites (~1164, ~1246);
    - in CSS, `.hint-short{display:none}` and `@media (max-width: 900px){.editor-controls-hint .hint-full{display:none}.editor-controls-hint .hint-short{display:inline}}`.
  - **Cleanup:**
    - delete the dead `ISLAND_SHAPES` alias (EditorOverlay ~127);
    - move `cpuRolloutsPerTick` below the constant block in CpuPlanner (~125–131), with no logic change.
- [ ] **Step 4: Run** those files, `npm run typecheck`, and the full suite `npx vitest run --testTimeout=60000`. Expected: PASS, after re-running any long file that timed out on its own.
- [ ] **Step 5: Commit** `fix(editor): undo and redo keep their entry when applying fails; short key hint on narrow screens; tidy and tests (TASK-20, TASK-12, TASK-21)`.

### Task 9 (controller): Build, browser check, backlog

- [ ] **Step 1: Build.** Run `npm run build` and `cat dist/build-id.txt`.
- [ ] **Step 2: Check in the browser.** Use headless Playwright against `HOST=127.0.0.1 PORT=8791 DATA_DIR=<scratch> node dist-server/index.js`:
  - **Lobby:** two quick dropdown changes both stick. Remove a chip and the other ball names stay.
  - **Page-load rejoin:** create a room, restart the server with a different `build-id.txt`, then reload the page. The R2 result shows, with no page errors.
  - **Editor at 800 px and 1200 px:** the short hint shows at 800 and the full hint at 1200. Check by screenshot.
  - **Setup at 4 teams with 8 balls:** the label reads `(6/6)`.
  - **Quick Play:** a match runs.
- [ ] **Step 3: Backlog.**
  - Mark TASK-12, 19, 20, 21 and 22 Done, with final summaries that list the R6 closures.
  - Copy TASK-21 #1's playtest bullets into TASK-15 as new acceptance criteria.
- [ ] **Step 4: Final review, then the finishing menu.**

**Known limits:**
- Two nations edits within one round trip: the later one wins (R1).
- A restored library status is not re-announced (R7).
- The R6 items are closed without code.
- The R6 `main.ts` glue stays untested.
