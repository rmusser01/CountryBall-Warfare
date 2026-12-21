# Piece 8b — Online & Library Sturdiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close three backlog follow-ups:
- a tab from an older build gets a clear "new version, reload" message instead of protocol errors (TASK-7);
- the map library hardens: no stale rows after a delete, no broken list from a hand-edited file, and no leaving the editor when you edited during a save (TASK-11);
- the custom-teams part 2 minors: picture graves, a lobby media race, team delete and save, tidy-ups, accessibility and tests (TASK-13).

**Architecture:**
- **Build id.** Each `vite build` makes one build id. It is baked into the client and written next to it as `dist/build-id.txt`, which the server reads at startup.
- **Version check.** The client stamps its id on `create_room` and `join_room`. The server, which stays authoritative, refuses a different id with a new `VERSION_MISMATCH` error, and the client treats that error as terminal.
- **Everything else** is a local fix in the module that owns the bug. The one structural change moves the editor's save and leave closures out of `main.ts` into a small tested module.

**Tech Stack:** Vite 6, TypeScript, three.js 0.174, vitest 3 (node env, `FakeElement` DOM fakes), Node `ws` server.

**Spec:** backlog TASK-7, TASK-11 and TASK-13 (acceptance criteria quoted in each task), plus the owner's standing rule "the server should be the authoritative source", and the owner's plan answers of 2026-12-21: **1B** (the message plus a Reload button), **2B** (stay with a toast) and **3B** (a plain light board while the picture loads). They are recorded as R2, R5 and R6.

**Base:** main `77e1c2c` (Piece 8a #18, Forts Mode #17/#19, VPS deploy with subpath hosting and a read-only public library). Line numbers are approximate; find the named code.

## Global Constraints
- **Working area:** work only in `/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/piece-8`, on branch `feat/piece-8b`.
- **Git and servers:** never run `git stash`. Subagents start no servers except the in-process `createGameServer({ port: 0 })` that tests already use. Only the controller starts real servers (Task 8), on port 8791 with a scratch `DATA_DIR`, never 8787.
- **Sim:** `src/sim` is untouched.
- **Authority:** the server decides who may join, and which library files are listed.
- **User text:**
  - user-facing text is set with `textContent` only;
  - the exact copy is fixed in the tasks (`VERSION_MISMATCH_MESSAGE`, the `'Reload'` button, `KEPT_EDITING_TOAST`, `'Delete failed.'`).
- **Additions:**
  - no new dependencies;
  - new source files only where named: `src/ui/editorSaveFlow.ts`, `src/net/DisplayName.ts` and `tests/ui/editor-save-flow.test.ts`.
- **Ponytail:** the smallest working diff. A deliberate shortcut gets a `ponytail:` comment naming its ceiling.
- **TDD:** write the failing test, watch it fail, implement, watch it pass. Exception: tests that pin existing behaviour (Task 7's sniff cases, R12's hide test) pass at once; say so in the report.
- **Test runs:**
  - Every task runs `npx vitest run <files> --testTimeout=60000` plus `npm run typecheck`.
  - Tasks 1 and 7 touch the protocol, so they also run `npx vitest run tests/net tests/server --testTimeout=60000`.
  - Task 7 also runs the full suite.
- **Commits:** conventional messages ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Order:** tasks run one at a time, in order. Shared files:
  - `src/main.ts`: Tasks 1 and 3.
  - `src/net/Protocol.ts`: Tasks 1 and 7.
  - `server/Library.ts` and `tests/server/library.test.ts`: Tasks 2 and 7.
  - `src/ui/LobbyOverlay.ts` and `tests/ui/lobby-overlay.test.ts`: Tasks 1 and 5.
  - `src/ui/SetupOverlay.ts`: Task 6.

## Review Focus
1. **Dev and test setups must still connect.**
   - A Vite dev client (`'dev'`) against a server whose `dist/` holds an old `build-id.txt` connects.
   - So do test clients and `deploy.sh`'s smoke test, which send no build id.
   - Pinned by the Task 1 `isBuildMismatch` table and the test `a client that sends no build id still gets in`.
2. **A deploy restarts the server mid-match.** The open tab's auto-reconnect gets `VERSION_MISMATCH`, stops retrying, and shows the message. Pinned by the Task 1 test `VERSION_MISMATCH stops auto-reconnect`.
3. **A save races a refresh.** A map saved while a list refresh is in flight must not vanish when the older response lands. Pinned by the Task 2 test `a save during a refresh survives it`.
4. **A hand-edited file has a valid `id` and `savedAt` but broken `data`, or an `id` that doesn't match its file name.** It is skipped, and every other map still lists. Pinned by the Task 2 test `hand-edited files with bad data or a mismatched id are skipped`.
5. **A grave starts sinking before its picture fails.** It is not rebuilt mid-sink, so there is no crash and no stray meshes. Pinned by the Task 4 test `a sinking grave is not rebuilt when its picture fails`.

## Rulings

**R1 — The build id comes from the build.**
- **Where it comes from:**
  - `vite.config.ts` computes `const buildId = Date.now().toString(36)` once.
  - On `vite build` it defines `__BUILD_ID__` as that id and emits it as the asset `build-id.txt`.
  - On dev and vitest (`command === 'serve'`) it defines `__BUILD_ID__` as `'dev'`.
- **Server:** at startup, `readBuildId(distDir)` returns the trimmed file content. If the file is missing or empty it returns `'dev'`.
- **Why this works:** the server serves its own `dist/`, so `deploy.sh`, Docker and `npm start` keep the client and the file in step with no script changes.
- **Ceiling (`ponytail:`):** a client that sends no build id is let in. That covers tabs from before this change, test clients and `deploy.sh`'s smoke test. So a tab opened before 8b shipped isn't caught, once.
- **Restart needed:** rebuilding `dist/` under a running server shows the message to new tabs until the server restarts. That is correct, because the server's code is the old build.

**R2 — What the player sees (owner: 1B).**
- **The message:** it shows in the lobby's connection status line, where connection errors already show. A player who is mid-match is taken back to the lobby first.
- **The button:** a `Reload` button follows the message in that status line and reloads the page.
- **How long it lasts:** it is part of the status state, so it survives re-renders. The next `setConnectionStatus` call without the flag, such as `'Connecting...'`, clears it.
- **Copy:**
  - `VERSION_MISMATCH_MESSAGE = 'A new version of CountryBall Warfare is available. Reload the page to play online.'`
  - the button text is `'Reload'`, and its aria-label is `'Reload the page'`.

**R3 — Writes made during a refresh win.**
- While a map refresh is in flight, `MapLibrary` records each save and delete it completes.
- When the older list lands, those writes are re-applied over it.
- A re-applied save never replaces a newer copy, judged by `savedAt`, that another player saved meanwhile.
- This covers the delete race in AC #1, and the same race for saves.

**R4 — The server lists only files a list row can show.**
- **Rule:** `LibraryStore.list` skips a file unless its `id` equals its file name, and its `data` passes the check for its kind:
  - **teams and countries:** the parser PUT uses (`parseSavedTeam`, `parseCustomCountry`). Both are cheap.
  - **maps:** a cheap check of exactly the fields `MapLibrary.listMaps` reads:
    - `name`, `mapSize` and `biome` are strings;
    - `waterLevel` and `updatedAt` are numbers;
    - `spawns` is an array;
    - `fortSlots` is undefined or an array.
- **Why not `parseCustomMapJson` for maps:** it decodes the whole voxel grid (`new VoxelGrid`), and doing that for every map on every list request is too heavy for the host.
- **Ceiling (`ponytail:`):** a map whose voxels are broken still lists. Opening it already shows the parse error (`main.ts` ~2876), so the list itself can't break.

**R5 — Save on leave, then edit during the save (owner: 2B).**
- If edits landed during the save, you stay in the editor and see a toast.
- The copy is `KEPT_EDITING_TOAST = 'Saved, but you edited during the save, so you are still in the editor.'`
- The unsaved edits stay marked dirty, so the next leave asks again as usual.

**R6 — Picture graves (owner: 3B).**
- **While loading:** the picture board, or the cloth of an uploaded-flag grave, shows a plain light colour, `PICTURE_LOADING_COLOR = '#d9d4c7'`, until the picture loads.
- **On load:** the material shared by that url turns white and gets its map, so every grave using it updates at once.
- **On a broken picture:**
  - every grave using that url is rebuilt in the team's built-in style;
  - an uploaded-flag grave falls back to the country flag;
  - later graves with that url build the fallback straight away.
- **Cropping:** pictures are centre-cropped to the square board.
- **Sinking graves:** a grave that is already sinking is not rebuilt.

**R7 — Lobby patches send `media` only when the edit is about media.** Other stale fields in a full patch (name, nations and so on) are TASK-12 #1, which belongs to Piece 8c.

**R8 — Team delete.**
- The menu disables its button during the delete, and always resets it afterwards.
- Setup re-renders on success, and on failure shows the error in that row's status line.

**R9 — Double save.** The team's library id is assigned before the first request, so a second save overwrites it instead of adding a copy.

**R10 — Status lines get `role="status"`.** It implies `aria-live="polite"`, and the rest of the UI already uses it.

**R11 — Breaking the import cycle.**
- **The leaf:** `MAX_PLAYER_NAME_LEN`, `MAX_TEAM_NAME_LEN` and `sanitizeDisplayName` move to the new leaf `src/net/DisplayName.ts`.
- **Protocol:** `Protocol.ts` re-exports them, so its other importers don't change.
- **The other side:** `TeamLibraryFormat.ts` and `CountryLibraryFormat.ts` import from the leaf. `CountryLibraryFormat.ts` has the same cycle.
- **A third cycle, found in review:** `TeamLibraryFormat` ↔ `CountryLibraryFormat`, through `ASSET_ID_RE`. That pattern moves to `LibraryApi.ts`, next to `LIBRARY_ID_RE` and `COUNTRY_ID_RE`; `LibraryApi.ts` imports nothing. `TeamLibraryFormat` re-exports it, so `src/storage/TeamLibrary.ts` doesn't change.

**R12 — The "lobby hide path" in AC #7 is `LobbyOverlay.hide()`.** It drops a pending seed edit, which is its `clearTimers` path. The hide-others path already has three tests.

**R13 — Offline after a failed refresh.**
- A failed `TeamLibrary` refresh sets it offline (AC #5).
- `MapLibrary` has the same shape, but its offline mode silently switches saves to the browser store. That is a bigger behaviour change, so it is left alone and noted in Known limits.

---

### Task 1: Build-id check (TASK-7)

AC #1: client and server exchange a build id on connect. AC #2: a mismatched client gets a clear 'new version, reload' prompt instead of errors.

**Files:**
- Modify: `vite.config.ts`
- Modify: `src/net/Protocol.ts`: the `create_room` and `join_room` types (~281) and their parse branches (~869–908); new exports.
- Modify: `server/RoomManager.ts`: the `RoomManagerOptions` option and the check in `handleRawMessage` (~218).
- Modify: `server/index.ts`: add `readBuildId`, and pass it into `new RoomManager` (~227).
- Modify: `src/net/NetworkClient.ts`: `CLIENT_BUILD_ID`, stamping in `send()` (~200), and `TERMINAL_RECONNECT_ERROR_CODES` (~18).
- Modify: `src/main.ts`:
  - `isTerminalExitError` in `onError` (~2598), and its `setConnectionStatus` call (~2617);
  - the `LobbyOverlay` callbacks, which gain `onReload: () => location.reload()`.
- Modify: `src/ui/LobbyOverlay.ts`:
  - `setConnectionStatus` (~389), which gains a third parameter;
  - `syncStatusElement` (~519);
  - the callbacks interface (~61).
- Test: `tests/net/protocol.test.ts`, `tests/server/multiplayer-integration.test.ts`, `tests/net/remote-match-view.test.ts` (the `NetworkClient` block), `tests/ui/lobby-overlay.test.ts`.

**Interfaces:**
- Produces, in `Protocol.ts`:
  - `export const VERSION_MISMATCH_MESSAGE: string` (the R2 copy);
  - `export function isBuildMismatch(clientBuildId: string | undefined, serverBuildId: string): boolean`, which is true only when the client id is defined, neither side is `'dev'`, and the two differ;
  - `buildId?: string` on both `create_room` and `join_room`.
- Produces, in `server/index.ts`: `export function readBuildId(distDir: string): string`.
- Produces: the option `RoomManagerOptions.buildId?: string`, default `'dev'`. `GameServerOptions` inherits it, and `createGameServer` passes `options.buildId ?? readBuildId(distDir)`.
- Produces, in `NetworkClient.ts`: `export const CLIENT_BUILD_ID: string`. It is `__BUILD_ID__` when that is a string, else `'dev'`, and comes with `declare const __BUILD_ID__: string | undefined;`.
- Produces, in `LobbyOverlay.ts`:
  - `setConnectionStatus(text: string, isError = false, reload = false): void`;
  - the callback `onReload?: () => void`.
  - When `reload` is set, `syncStatusElement` appends, after the text, a `<button type="button" class="btn btn-sm lobby-status-reload">` with text `'Reload'` and aria-label `'Reload the page'`, which calls `onReload`.

- [ ] **Step 1: Write the failing protocol tests** in `tests/net/protocol.test.ts`:
  - `isBuildMismatch only flags two real, different ids`:
    - `(undefined,'b1')` → false;
    - `('dev','b1')` → false;
    - `('b1','dev')` → false;
    - `('b1','b1')` → false;
    - `('b0','b1')` → true.
  - `create_room and join_room keep a valid buildId`:
    - `parseClientMessage(JSON.stringify({type:'create_room',playerName:'A',buildId:'abc123'}))` gives `msg.buildId === 'abc123'`;
    - the same holds for `join_room` with and without `reconnectToken`.
  - `a bad buildId is rejected`: `buildId: 5`, `''` and `'x'.repeat(65)` each give `{ ok: false, error: 'Invalid buildId' }`.

- [ ] **Step 2: Write the failing server tests** in `tests/server/multiplayer-integration.test.ts`, using `startServer({ buildId: 'b1' })` and the raw `TestWsClient`:
  - `a client from another build is refused with VERSION_MISMATCH`: `create_room` with `buildId:'old'` gets `{type:'error', code:'VERSION_MISMATCH', message: VERSION_MISMATCH_MESSAGE}` and no `session_assigned`. The same holds for `join_room` with `buildId:'old'` (any valid room code).
  - `a client that sends no build id still gets in`: `create_room` without `buildId` gets `session_assigned`.
  - `a matching build id gets in`: `create_room` with `buildId:'b1'` gets `session_assigned`.
  - `readBuildId reads dist/build-id.txt, else dev`:
    - a temp dir with `build-id.txt` = `' k3x9\n'` gives `'k3x9'`;
    - a missing file gives `'dev'`;
    - an empty file gives `'dev'`.

- [ ] **Step 3: Write the failing client tests** in `tests/net/remote-match-view.test.ts` (`NetworkClient` block, `FakeWebSocket`):
  - `create_room and join_room carry the client build id`: after `send({type:'create_room',playerName:'A'})` and `send({type:'join_room',roomCode:'ABCDEF',playerName:'A'})`, both sent frames parse with `buildId === CLIENT_BUILD_ID`, and a sent `ping` has no `buildId`.
  - `VERSION_MISMATCH stops auto-reconnect`: mirror the existing terminal-code test (~1462). After the error frame, the saved session is cleared, no reconnect timer fires, and `onError` gets `('VERSION_MISMATCH', VERSION_MISMATCH_MESSAGE)`.

- [ ] **Step 3b: Write the failing lobby tests** in `tests/ui/lobby-overlay.test.ts`:
  - `a reload status shows a Reload button that survives re-render`:
    - `setConnectionStatus(VERSION_MISMATCH_MESSAGE, true, true)` shows the text and a `.lobby-status-reload` button with text `'Reload'`;
    - clicking it calls `onReload` once;
    - after a re-render (for example `syncRoomState(null, null)`), the button is still there.
  - `a later status clears the Reload button`: after `setConnectionStatus('Connecting...')`, there is no `.lobby-status-reload`.

- [ ] **Step 4: Run them and watch them fail**
  - Run: `npx vitest run tests/net/protocol.test.ts tests/server/multiplayer-integration.test.ts tests/net/remote-match-view.test.ts tests/ui/lobby-overlay.test.ts --testTimeout=60000`
  - Expected: the new tests FAIL (missing exports, or the field is dropped).

- [ ] **Step 5: Implement.**
  - **Protocol.ts.** Add the two exports and the optional `buildId` to both types. Validate it in both parse branches: if present, it must be a string of length 1–64, else `'Invalid buildId'`. Keep it in `msg` only when present.
  - **RoomManager.ts.** Add `private readonly buildId`. In `handleRawMessage`, right after the `ping` branch and before the `create_room` and `join_room` branches: if the message is one of those two and `isBuildMismatch(msg.buildId, this.buildId)`, send the `VERSION_MISMATCH` error and return. Doing it before any room lookup is what makes a reconnect after a deploy see this error rather than `ROOM_NOT_FOUND`.
  - **server/index.ts.** Add `readBuildId` (sync read in a try; it runs once at startup) and wire it in.
  - **NetworkClient.ts.** Add `CLIENT_BUILD_ID`. In `send()`, stamp `buildId: CLIENT_BUILD_ID` on `create_room` and `join_room` only, so all five call sites, including the reconnect at ~466, are covered. Add `'VERSION_MISMATCH'` to `TERMINAL_RECONNECT_ERROR_CODES`.
  - **main.ts.**
    - Add `code === 'VERSION_MISMATCH' ||` to `isTerminalExitError`. Its existing branch moves a match back to the lobby.
    - That branch's `setConnectionStatus(message, true)` becomes `setConnectionStatus(message, true, code === 'VERSION_MISMATCH')`.
    - Pass `onReload: () => location.reload()`.
  - **LobbyOverlay.ts.** Store the flag next to `statusText`. In `syncStatusElement`, after setting the text, append the button when the flag is set.
  - **vite.config.ts.**
    - Switch to `defineConfig(({ command }) => ({ ... }))`.
    - Add `define: { __BUILD_ID__: JSON.stringify(command === 'build' ? buildId : 'dev') }`.
    - Add one inline plugin `{ name: 'build-id', apply: 'build', generateBundle() { this.emitFile({ type: 'asset', fileName: 'build-id.txt', source: buildId }); } }`.
    - Keep `base`, `server` and `test` unchanged.

- [ ] **Step 6: Run the tests and watch them pass.**
  - Run Step 4's command, then `npx vitest run tests/net tests/server --testTimeout=60000` and `npm run typecheck`.
  - Expected: PASS, typecheck clean.

- [ ] **Step 7: Check the build output.**
  - Run: `npm run build && cat dist/build-id.txt && grep -l "$(cat dist/build-id.txt)" dist/assets/*.js`
  - Expected: a non-empty id, and at least one JS file that contains it.

- [ ] **Step 8: Commit.** `feat(net,server): client/server build-id check with a 'new version' message and Reload button (TASK-7)`

### Task 2: Map list — writes during a refresh, malformed files (TASK-11 #1, #2)

AC #1: the map list doesn't briefly look stale when a delete lands mid-refresh. AC #2: a malformed hand-edited file in the data folder can't break the map list.

**Files:**
- Modify: `src/storage/MapLibrary.ts`: `doRefresh` (~71), `saveMap` (~159) and `deleteMap` (~169).
- Modify: `server/Library.ts`: `LibraryStore.list` (~127).
- Test: `tests/storage/map-library.test.ts` (add a held-GET knob to `fakeServer`), `tests/server/library.test.ts`.

**Interfaces:**
- Produces, in `MapLibrary`: `private pendingWrites: Map<string, LibraryItem<CustomMapData> | null> | null`. It is non-null only while `doRefresh` is in flight, and is cleared on every exit, including failures.
- Produces, in `server/Library.ts`: `function validLibraryData(kind: LibraryKind, data: unknown): boolean`.
  - `maps`: the R4 field check. Do not call `parseCustomMapJson` here.
  - `teams`: `parseSavedTeam(data).ok`.
  - `countries`: `parseCustomCountry(data).ok`.

- [ ] **Step 1: Write the failing client tests.**
  - First, give `fakeServer()` a way to hold a GET: the body is snapshotted when the request arrives, and the response is sent only when the test releases it.
  - `a delete during a refresh stays deleted`:
    - online with map `m_a`;
    - start `refresh()` with the GET held;
    - `await deleteMap('m_a')` returns ok;
    - release the GET and await the refresh;
    - `listMaps()` has no `m_a`.
  - `a save during a refresh survives it`: the same, but `await saveMap(newMap)` during the held GET. After release, `listMaps()` includes the new map's id.
  - `a newer copy in the refresh beats an older pending save`: save `m_a` during the held GET, and make the held response carry `m_a` with a larger `savedAt` and the name `'Theirs'`. After release, `m_a` is named `'Theirs'`.

- [ ] **Step 2: Write the failing server test** `hand-edited files with bad data or a mismatched id are skipped`, in `tests/server/library.test.ts`:
  - PUT a valid map `m_good`.
  - Write straight into `dir/maps/` two files:
    - `m_bad.json` = `{id:'m_bad', savedAt:1, savedBy:'x', data:{name:'x'}}`;
    - `m_twin.json` = a copy of `m_good`'s file with `id` left as `'m_good'`.
  - Write `dir/teams/team_bad.json` with `data:{name:'Reds'}` (no nations).
  - GET maps lists exactly `['m_good']`. GET teams lists `[]`. Both answer 200.

- [ ] **Step 3: Run them and watch them fail**
  - Run: `npx vitest run tests/storage/map-library.test.ts tests/server/library.test.ts --testTimeout=60000`
  - Expected: the three race and skip tests FAIL. The newer-copy test may pass; it guards the `savedAt` rule.

- [ ] **Step 4: Implement.**
  - **doRefresh.** Set `pendingWrites = new Map()` at the start. After the cache is rebuilt from the response and before `uploadBrowserMaps`, re-apply each entry:
    - `null` means `cache.delete`;
    - an item means `cache.set`, unless the fetched copy has a larger `savedAt`.

    Set `pendingWrites = null` in a `finally`.
  - **saveMap and deleteMap.** After their existing cache update, add `this.pendingWrites?.set(id, item)` or `this.pendingWrites?.set(id, null)`. `importMapJson` goes through `saveMap`, so it is covered.
  - **list.** In `list`, after the existing shape check, require `item.id === name.slice(0, -5) && validLibraryData(kind, item.data)`. Otherwise skip the file with the existing warning. Add the R4 `ponytail:` comment.

- [ ] **Step 5: Run the tests and watch them pass.** Run Step 3's command plus `npm run typecheck`. Expected: PASS.

- [ ] **Step 6: Commit.** `fix(library): writes during a refresh win; the server skips malformed library files (TASK-11)`

### Task 3: Editor save flow module; Save-on-leave respects edits made during the save (TASK-11 #3, #4)

AC #3: choosing Save when leaving, then editing during the save, doesn't still leave. AC #4: more tests around the `main.ts` save flow.

**Files:**
- Create: `src/ui/editorSaveFlow.ts`
- Modify: `src/main.ts`. Replace `saveEditorMap`, `doSaveEditorMap` and `confirmLeaveEditor` (~1432–1500) with the module. Keep those two names as local consts, so their call sites (~3104, ~3129, ~3225, ~3985) don't change.
- Test: create `tests/ui/editor-save-flow.test.ts`

**Interfaces:**
- Produces:
```ts
export type SaveFlowSession = Pick<EditorSession, 'mapId' | 'name' | 'editCount' | 'dirty' | 'commitStroke' | 'toCustomMapData'>;
export interface EditorSaveFlowDeps {
  session(): SaveFlowSession | null;
  saveMap(map: CustomMapData): Promise<{ ok: true; meta: { id: string } } | { ok: false; error: string }>;
  newMapId(): string;
  clearDraft(): void;
  toast(msg: string, isError?: boolean): void;
  askChoice(message: string, choices: readonly { id: string; label: string; primary?: boolean }[], onChoice: (id: string) => void): void;
  onSaved(): void;
}
export function createEditorSaveFlow(deps: EditorSaveFlowDeps): { save(): Promise<boolean>; confirmLeave(proceed: () => void): void };
```
- **`main.ts` wiring:**
  - Create the flow where the closures were (~1432). `editorOverlay` is declared much later (~2959), so pass arrow wrappers, never bound methods:
    - `toast: (m, e) => editorOverlay.showToast(m, e)`
    - `askChoice: (m, c, cb) => editorOverlay.askChoice(m, c, cb)`
  - The flow returns plain closures, not methods that use `this`, so `const { save: saveEditorMap, confirmLeave: confirmLeaveEditor } = createEditorSaveFlow({ … })` works.
  - `session: () => editorSession`
  - `saveMap: (m) => mapLibrary.saveMap(m)`
  - `newMapId: generateMapId`
  - `clearDraft: () => draftStore.clear()`
  - `onSaved: () => { if (appMode === 'setup') refreshSetupCustomMaps(selectedSetupCustomMapId); }`
- Produces: `export const KEPT_EDITING_TOAST = 'Saved, but you edited during the save, so you are still in the editor.'`
- **Behaviour:** identical to today's closures, with one change. In the leave prompt's Save branch, after a successful save:
  - if `deps.session()?.dirty` is true, call `deps.toast(KEPT_EDITING_TOAST)` and do not proceed;
  - otherwise call `proceed()` (R5).

- [ ] **Step 1: Write the failing tests** in `tests/ui/editor-save-flow.test.ts`.
  - **The fake session:** a small class whose `dirty` setter bumps `editCount` on `true`, matching `EditorSession`. `toCustomMapData(id)` returns `{ id, name }`.
  - **The fake `saveMap`:** returns a promise that the test resolves.
  - **Tests:**
    - `save names an unnamed map, clears dirty and the draft, and toasts Saved!`:
      - start with `mapId: null` and `name: '  '`;
      - `saveMap` is called with `id === newMapId()` and `name === 'Untitled Island'`;
      - after it resolves: `dirty === false`, `clearDraft` called once, `toast('Saved!')`, `onSaved` called, and `save()` resolves true.
    - `edits made during a save stay unsaved`: set `dirty = true` while `saveMap` is pending. Afterwards `dirty === true` and `clearDraft` is not called.
    - `a failed save toasts the error and keeps dirty`: `saveMap` returns `{ok:false,error:'Disk full'}`. Then `toast('Disk full', true)`, `dirty` stays true, and the result is false.
    - `two saves in flight share one request`: `saveMap` is called once, and both promises resolve to the same value.
    - `the draft is kept when the session changed during the save`: `deps.session()` returns another object by the time the save resolves, so `clearDraft` is not called.
    - `leaving a clean editor proceeds without asking`
    - `Save then leave proceeds after the save`
    - `Save then leave stays, with a toast, when you edited during the save`:
      - the last toast is `KEPT_EDITING_TOAST` (not an error);
      - `proceed` is not called;
      - `askChoice` is called once;
      - `dirty` is still true.
    - `a failed Save does not leave`
    - `Discard clears the draft, marks clean, and leaves`
    - `Cancel does nothing`

- [ ] **Step 2: Run them and watch them fail**
  - Run: `npx vitest run tests/ui/editor-save-flow.test.ts --testTimeout=60000`
  - Expected: FAIL (the module is missing).

- [ ] **Step 3: Implement** `createEditorSaveFlow` by moving the three closures, then wire it into `main.ts` as described under Interfaces.

- [ ] **Step 4: Run the tests and watch them pass.** Run Step 2's command, then `npm run typecheck`. Expected: PASS, and `main.ts` compiles with no other call-site changes.

- [ ] **Step 5: Commit.** `fix(editor): Save on leave stays when you edited during the save; save flow moves to a tested module (TASK-11)`

### Task 4: Picture graves — light board while loading, broken falls back to built-in, centre crop (TASK-13 #1, part of #7)

AC #1: a broken picture falls back to the built-in grave style, not a plain board. There is no dark board while loading. Non-square pictures crop instead of stretching.

**Files:**
- Modify: `src/render/GraveField.ts`: `defaultPictureTexture` (~56), the `pictureTexture` option type (~79 and ~98), `pictureMat` (~107), `build` (~162), the `Grave` interface (~35) and `add` (~266).
- Test: `tests/render/grave-field.test.ts`. Update the picture test at ~244 and the uploaded-flag test at ~282 so their fakes call `onLoad` before checking `map === t`.

**Interfaces:**
- Changes: the option becomes `pictureTexture?: (url: string, onLoad: () => void, onError: () => void) => THREE.Texture`. The default passes `onLoad` to `TextureLoader.load`'s second argument. `main.ts` uses the default (`new GraveField()`, ~371), so it doesn't change.
- Produces: `export function squareCrop(w: number, h: number): { repeat: [number, number]; offset: [number, number] }`, which crops the centre square:
  - `squareCrop(200,100)` gives repeat `[0.5,1]` and offset `[0.25,0]`;
  - `squareCrop(100,200)` gives repeat `[1,0.5]` and offset `[0,0.25]`;
  - `squareCrop(64,64)` gives repeat `[1,1]` and offset `[0,0]`.
- Produces: `Grave.look: GraveLook`, stored by `add`.
- Produces: `export const PICTURE_LOADING_COLOR = '#d9d4c7'`.

- [ ] **Step 1: Write the failing tests.** The injected fake captures `onLoad` and `onError` per url, and returns a `THREE.Texture` whose `image` is `{ width, height }`.
  - `a picture grave shows a light board until its picture loads`:
    - before `onLoad`: `userData.style === 'picture'`, and the board material has `map === null` and colour `PICTURE_LOADING_COLOR`;
    - after `onLoad`: the same material has `map === t` and colour `#ffffff`.
  - `a broken picture falls back to the team's built-in style and is not fetched again`:
    - for a grave with style `'cross'`, after `onError` its `userData.style === 'cross'` and it no longer uses the picture material;
    - a second grave with the same url builds `'cross'` straight away, and the fake was called once.
  - `a broken uploaded flag falls back to the country flag`:
    - a `'flag'` grave with `flagUrl` shows the light cloth before `onLoad`;
    - after `onError` it uses the country-flag material.
  - `a non-square picture is centre-cropped`:
    - with image 200×100, after `onLoad` `t.repeat.x === 0.5` and `t.offset.x === 0.25`;
    - plus the three `squareCrop` cases above.
  - `a sinking grave is not rebuilt when its picture fails`: start the sink by calling `update` where the grave has nothing to rest on (void or water; the path at ~355 sets `sinkT = 0`), then call `onError`. The grave keeps its children and nothing throws.
  - The updated test at ~244 still asserts one `dispose` call for two graves sharing a url.

- [ ] **Step 2: Run them and watch them fail**
  - Run: `npx vitest run tests/render/grave-field.test.ts --testTimeout=60000`
  - Expected: the new tests FAIL.

- [ ] **Step 3: Implement.**
  - **Material.** `pictureMat` creates its material with `map: null` and `color: PICTURE_LOADING_COLOR`.
  - **On load:**
    - Apply `squareCrop` to the texture's `repeat` and `offset`.
    - Add the url to `private readonly loadedUrls = new Set<string>()`.
    - For every material of that url (`urlMats`), set `color` to `#ffffff` and `map` to the texture, and mark it `needsUpdate`.
    - A material created after the load, when `loadedUrls` has the url, starts out white with the map.
  - **On error:**
    - Add the url to `private readonly failedUrls = new Set<string>()`.
    - Rebuild every live, non-sinking grave whose `look.pictureUrl` or `look.flagUrl` is that url. A rebuild is `obj.clear()` then `obj.userData.style = this.build(obj, grave.look)`.
    - Meshes share geometry and materials, so clearing disposes nothing.
  - **`build`:**
    - use the picture only when `look.pictureUrl && !this.failedUrls.has(look.pictureUrl)`;
    - on flag graves, use the uploaded flag only when `look.flagUrl && !this.failedUrls.has(look.flagUrl)`; otherwise use the country flag.
  - **Remove** `pictureMat`'s old `onError` map-clearing.

- [ ] **Step 4: Run the tests and watch them pass.** Run Step 2's command plus `npm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit.** `fix(render): picture graves show a light board while loading, fall back to the built-in style if broken, and centre-crop (TASK-13)`

### Task 5: Lobby — media only in media edits; show-others focus; hide path test (TASK-13 #2, part of #6, part of #7)

AC #2: a full-roster patch in flight can't remove a just-loaded team's media. AC #6, part: the show-others checkbox gets `data-focus-key`. AC #7, part: the lobby hide path.

**Files:**
- Modify: `src/ui/LobbyOverlay.ts`:
  - `buildPatch` (~577);
  - the `onUpdateTeamRoster` callback type (~61), which becomes `Partial<TeamIdentityPatch>`;
  - the show-others checkbox (~869).
- Test: `tests/ui/lobby-overlay.test.ts`, `tests/server/game-room-guards.test.ts`.

**Interfaces:**
- **Patch contents.** `buildPatch` now returns `Partial<TeamIdentityPatch>`. It includes `media` only when `overrides.media !== undefined`.
- **Server side.** The wire type is already `Partial`. The server applies media only when it is present (`GameRoom.ts` ~982–1003).
- **`main.ts`.** It spreads the patch into `update_team_roster` and compiles unchanged (verify with typecheck).

- [ ] **Step 1: Write the failing tests.**
  - **Lobby, name edit:** `a name edit's patch carries no media`. A slot with `media: { grave: 'g.png' }` gets a team-name edit, and the patch sent to `onUpdateTeamRoster` has no `media` key.
  - **Lobby, uploaded option:** `choosing a built-in grave over the uploaded picture still sends media`. The existing identity-select path with the uploaded option sends a patch where `'media' in patch` is true.
  - **Lobby, show-others focus:** `the show-others checkbox keeps focus across re-render`. Its `dataset.focusKey === 'show-others'`, and after toggling (which re-renders) the focused element is the new checkbox. Follow the existing focus-key tests.
  - **Lobby, hide (R12):** `hide() drops a pending seed edit`. Type a seed, which starts the debounce; call `hide()`; advance fake timers past the debounce. The seed callback was not called and `isOpen()` is false.
  - **Server:** `a roster patch without media keeps the slot's media`, in `game-room-guards.test.ts`. Load or seed a slot with media, send `update_team_roster` with only `name`, and the slot's `media` is unchanged.

- [ ] **Step 2: Run them and watch them fail**
  - Run: `npx vitest run tests/ui/lobby-overlay.test.ts tests/server/game-room-guards.test.ts --testTimeout=60000`
  - Expected:
    - The first and third tests FAIL.
    - The second, fourth and fifth may already pass. They are guards; say so in the report.

- [ ] **Step 3: Implement.**
  - `buildPatch`: `...(overrides.media !== undefined ? { media: overrides.media } : {})`.
  - Widen the callback type.
  - `showOthersBox.dataset.focusKey = 'show-others'`.

- [ ] **Step 4: Run the tests and watch them pass.** Run Step 2's command plus `npm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit.** `fix(lobby): roster edits only send media when changing it; show-others keeps focus (TASK-13)`

### Task 6: Setup team library — delete resets, no duplicate saves, live status, offline after a failed refresh, record states (TASK-13 #3, #4, #5c, part of #6, part of #7)

Acceptance criteria covered:
- **#3:** a failed delete resets the button.
- **#4:** a quick double save can't store a duplicate team.
- **#5c:** a failed refresh no longer leaves the library online.
- **#6, part:** status lines get aria-live.
- **#7, part:** tests for the record, busy and offline UI states.

**Files:**
- Modify: `src/ui/TeamLibraryMenu.ts`: the `onDelete` type and the delete click handler (~36–58).
- Modify: `src/ui/SetupOverlay.ts`: in `buildLibraryRow` (~1827), the status `role`, the save handler (~1846) and `onDelete` (~1897).
- Modify: `src/ui/TeamMediaControls.ts`: the status element (~18) gets `role="status"`.
- Modify: `src/storage/TeamLibrary.ts`: `doRefresh` (~35), and export `newTeamId`, extracted from `save`'s inline id at ~63.
- Test: `tests/ui/ui-overlays.test.ts`, `tests/storage/team-library.test.ts`.

**Interfaces:**
- Changes: `buildTeamLibraryMenu`'s option becomes `onDelete?(id: string): Promise<unknown>`.
- Produces: `export function newTeamId(): string`. Its format, `team_${Date.now().toString(36)}_${randomSuffix()}`, is unchanged. `save(team, id?)` uses it when `id` is absent.
- **Setup save handler:**
  - `const id = this.libraryIds.get(team) ?? newTeamId(); this.libraryIds.set(team, id);` runs before `lib.save(saved, id)`.
  - The existing `.then` keeps setting the id on success.
- **Setup delete handler:**
  - `onDelete: (id) => lib.remove(id).then((r) => { if (r.ok) this.renderTeams(); else status.textContent = r.error; }, (e) => { status.textContent = e instanceof Error ? e.message : 'Delete failed.'; })`.
  - `status` is the row's `.team-library-status`.
- **Menu delete handler:**
  - The second click does `del.disabled = true`, then `void onDelete(it.id).catch(() => undefined).finally(reset)`.
  - `reset` restores the `×` text, the `Delete saved team …` aria-label and `disabled = false`.

- [ ] **Step 1: Write the failing tests.**
  - **Delete fails** (ui-overlays): `a failed team delete resets the button and shows why`.
    - Set up a fake `lib.remove` that resolves `{ok:false, error:'Server library is read-only.'}`.
    - After the second click the button is disabled.
    - After flushing promises, the button text is `'×'`, it is enabled, and the row status reads `'Server library is read-only.'`.
  - **Double save** (ui-overlays): `saving twice before the first save answers stores one team`.
    - Click Save while the fake `lib.save` is pending, re-render the teams so a fresh Save button exists, then click it.
    - Both `save` calls get the same id.
  - **Status roles** (ui-overlays): `library and media status lines are live regions`. `.team-library-status` and `.team-media-status` have `role="status"`.
  - **Rec missing** (ui-overlays): `Rec is absent when recording is unavailable`. With `canRecord: false`, no button's text is `'● Rec'`.
  - **Record flow** (ui-overlays): `recording shows Recording…, then Uploading…, then sets the clip`.
    - While `record()` is pending: status `'Recording…'` and every media button disabled.
    - After it resolves a Blob: status `'Uploading…'`.
    - After `uploadClip` resolves `'v.wav'`: `team.media.victory === 'v.wav'`, `onChange` called, and the buttons enabled.
  - **Record cancelled** (ui-overlays): `a cancelled recording changes nothing`. `record()` resolves `null`; `team.media.victory` is unchanged and nothing is busy.
  - **Failed refresh** (team-library): `a failed refresh after a good one goes offline`. Refresh OK means `online === true`; the next refresh answers 500, and then `online === false`. The same holds for a thrown fetch.

- [ ] **Step 2: Run them and watch them fail**
  - Run: `npx vitest run tests/ui/ui-overlays.test.ts tests/storage/team-library.test.ts --testTimeout=60000`
  - Expected:
    - The delete, double-save, status and offline tests FAIL.
    - The three record tests may pass already. They are guards; say so in the report.

- [ ] **Step 3: Implement** as described under Interfaces. In `TeamLibrary.doRefresh`, set `this.isOnline = false` on every early return and in the `catch`.

- [ ] **Step 4: Run the tests and watch them pass.** Run Step 2's command plus `npm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit.** `fix(teams): delete resets and explains, no duplicate saves, live status lines, offline after a failed refresh (TASK-13)`

### Task 7: Tidy — break the import cycle, async file checks, sniff edge cases (TASK-13 #5a, #5b, part of #7)

AC #5a: the Protocol ↔ TeamLibraryFormat import cycle. AC #5b: `existsSync` in async library code. AC #7, part: WAV and PNG sniff edge cases.

**Files:**
- Create: `src/net/DisplayName.ts`. It gets `MAX_PLAYER_NAME_LEN`, `MAX_TEAM_NAME_LEN` and `sanitizeDisplayName`, moved from `Protocol.ts` (~62, ~63, ~606) unchanged.
- Modify:
  - `src/net/Protocol.ts`: import the three, and re-export them.
  - `src/net/TeamLibraryFormat.ts` (~16–17) and `src/net/CountryLibraryFormat.ts` (~4): import from `./DisplayName`, and remove the "deliberate cycle" comment.
  - `src/net/LibraryApi.ts`: gains `export const ASSET_ID_RE = /^[0-9a-f]{64}\.(png|wav)$/;`, moved unchanged from `TeamLibraryFormat.ts` (~19).
    - `TeamLibraryFormat.ts` imports it and re-exports it.
    - `CountryLibraryFormat.ts` (~5) imports it from `./LibraryApi`.
  - `server/Library.ts`: replace the seven `fs.existsSync` calls (~187, 216, 221, 230, 233, 257, 272) with `await exists(p)`.
- Test: `tests/server/library.test.ts`. Extend the `png()` and `wav()` helpers as needed, for example `format?: number`, `fmtSize?: number`, `extraChunk?: { type: string; size: number }` and `wave?: string`.

**Interfaces:**
- Produces, in `server/Library.ts`: `const exists = (p: string): Promise<boolean> => fs.promises.access(p).then(() => true, () => false);`
- Keeps: every existing import of the three names from `./Protocol` keeps working.

- [ ] **Step 1: Write the sniff tests** `sniffAsset edge cases`, calling `sniffAsset` directly:
  - A PNG with `IHDX` in place of `IHDR` → `{ok:false, error:'Bad PNG header.'}`.
  - `png(0,10)` → `{ok:false, error:'Picture must be 1-1024 px per side.'}`.
  - `png(1024,1024)` → `{ok:true, ext:'png'}`.
  - `png(1025,1)` → `{ok:false, error:'Picture must be 1-1024 px per side.'}`.
  - `wav({rate:8000})` and `wav({rate:48000})` → `{ok:true, ext:'wav'}`.
  - `wav({rate:7999})`, `wav({rate:48001})`, `wav({bits:8})` and `wav({format:3})` → `{ok:false, error:'Sound must be PCM mono 16-bit, 8-48 kHz.'}`.
  - `wav({fmtSize:14})` → `{ok:false, error:'Sound has no usable data chunk.'}`.
  - A WAV with an odd-sized `LIST` chunk (size 3, plus a pad byte) between `fmt ` and `data` → `{ok:true, ext:'wav'}`.
  - `RIFF…WAVX` → `{ok:false, error:'Only PNG pictures and WAV sounds are accepted.'}`.
  - A WAV with `fmt ` but no `data` chunk → `{ok:false, error:'Sound has no usable data chunk.'}`.

- [ ] **Step 2: Run the sniff tests.**
  - Run: `npx vitest run tests/server/library.test.ts --testTimeout=60000`
  - Expected: PASS at once. They pin existing behaviour; say so in the report. If any fails, stop and report it as a found bug; don't change `sniffAsset` without a ruling.

- [ ] **Step 3: Move the names** into `src/net/DisplayName.ts`, and add the imports and re-exports.

- [ ] **Step 4: Check that the cycle is gone.**
  - Run: `grep -n "from './Protocol'\|from './TeamLibraryFormat'" src/net/TeamLibraryFormat.ts src/net/CountryLibraryFormat.ts`
  - Expected: no output.

- [ ] **Step 5: Replace `existsSync`** with `exists`. The loops at ~230 and ~233 become `for … of` with `await`.
  - Run: `grep -n "existsSync" server/Library.ts`
  - Expected: no output.

- [ ] **Step 6: Run everything.**
  - Run: `npm run typecheck && npx vitest run --testTimeout=60000`
  - Expected:
    - all tests pass;
    - typecheck clean, including `tsconfig.server.json`, which `npm run typecheck` covers.
    - Under heavy host load, the known long tests (country shapes, wave4, island generator) can time out. Re-run any such file alone and report both runs.

- [ ] **Step 7: Commit.** `refactor(net,server): break the Protocol/library-format import cycles, async file checks, sniff edge-case tests (TASK-13)`

### Task 8: Controller check in a real browser, then backlog

The controller runs this, not a subagent. Use the built server on port 8791 with `HOST=127.0.0.1` and a scratch `DATA_DIR`, and headless Chromium via playwright-core.

- [ ] **Step 1: Build and serve.**
  - Run `npm run build`.
  - Confirm `dist/build-id.txt` is non-empty and that its id appears in a `dist/assets/*.js` file.
  - Start the server.

- [ ] **Step 2: Version mismatch.**
  - Open the page.
  - Stop the server, write a different id into `dist/build-id.txt`, and restart it.
  - In the still-open page, go online and create a room.
  - Expected: the lobby status shows `VERSION_MISMATCH_MESSAGE` and a `Reload` button, with no page errors.
  - Click `Reload`. Expected: the page reloads.
  - Create a room from the reloaded page. Expected: it is refused again, because the reloaded page carries the real build id. Then put the real id back and restart. Expected: a reloaded page now creates a room.

- [ ] **Step 3: A malformed library file.**
  - Write `DATA_DIR/maps/m_bad.json` (bad data) and `DATA_DIR/maps/m_junk.json` (`{`) next to one valid saved map.
  - Open setup's map list. Expected: the valid map lists, nothing breaks, and there are no page errors.

- [ ] **Step 4: Sanity check.** A Quick Play match starts and an online lobby opens, with no page errors.

- [ ] **Step 5: Backlog.**
  - Mark TASK-7, TASK-11 and TASK-13 Done, with a final summary.
  - Add any deferred minors to TASK-21, or to a new task.
  - Commit `chore(backlog): …`.

## Known limits (accepted)
- **One-time gap:** a tab opened before this ships sends no build id, so it isn't caught that one time (R1).
- **Stale running server:** rebuilding `dist/` under a running server shows the message to fresh tabs until the server restarts (R1).
- **Old tabs and the HTTP library API:** an old tab's library calls are not version-checked. The shared format validators already make them fail cleanly.
- **Map library refresh failure:** a failed `MapLibrary` refresh still leaves it online (R13).
- **Other stale lobby fields:** other fields in a full lobby patch can still revert a just-loaded team's name or nations. That is TASK-12 #1, in Piece 8c.
- **Custom server URL:** a player using a custom server URL is not version-checked.
- **Mid-match refresh after a rebuild:** after a rebuild under a running server, a mid-match page refresh loses the seat silently (the silent rejoin swallows the mismatch message). Restart the server after every build.
