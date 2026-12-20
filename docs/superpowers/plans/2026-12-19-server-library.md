# Shared Server Library (Piece 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Saved maps live on the LAN server, so every browser on every address sees the same library. Browser storage remains the fallback when no server is reachable.

**Architecture:**
- **Server:** a small JSON library store, `server/Library.ts`, keeps one file per item under `data/<kind>/` and moves replaced or deleted versions to `data/trash/`. It is served under `/api/library/` on the game port.
- **Client:** `src/storage/MapLibrary.ts` keeps the same synchronous `listMaps` / `loadMap` reads as today's `CustomMapStore` by caching the whole library on each refresh. Only save, delete and import become async. With no server reachable, it delegates to `CustomMapStore` unchanged.

**Tech Stack:** Node `http` and `fs/promises`, TypeScript, Vite proxy, vitest (node env), global `fetch` and `Response` (Node 24).

**Spec:** `docs/superpowers/specs/2026-12-17-readability-teams-radar-editor-design.md` §4 Piece 4 (with §1 Intent and §2 Constraints).

## Decisions made in this plan (rulings; the owner can override)
1. **Kinds and assets:** `maps` is the only kind in this piece. Teams arrive in Piece 5 and custom countries in Piece 6, each with its own validator. Picture and sound uploads (content-hash files) also move to Piece 5, so the upload route ships with its first user, the in-browser shrinker and trimmer, instead of sitting unused in this PR.
2. **Online map hand-off:** this stays as today's `set_custom_map` JSON message. The room already keeps its own parsed copy, so edits or deletes mid-match change nothing. Copying library records by id into the room comes in Piece 5 with teams, which need it for flags and sounds.
3. **Item ids:**
   - The client chooses the id. The server accepts only `^[A-Za-z0-9_-]{1,64}$` and stores the item as `<id>.json` inside its kind folder. No other client text ever reaches a path.
   - `generateMapId()` ids already match.
   - The client turns older ids into safe ones with `toLibraryId`.
4. **Overwrites:** a save over an existing item copies the old version to trash first, so two players saving the same map never lose either version. Trash counts toward the 256 MB cap. When a write would go over the cap, the oldest trash files are removed first. If it is still over, the write is refused.
5. **Fetching:** a refresh fetches the whole library (maps with their data) in one GET. There is no per-item GET and no caching layer. Measured: generated maps serialize to 16–68 KB (small to large), so 50 maps is about 2–3 MB per refresh on the LAN.
6. **Saved by:** `savedBy` is the lobby player name, which is now remembered in this browser. It is "Commander" if never set.
7. **Which server:** the library is the page's own server (same origin, or Vite's proxy in dev), not the server URL typed in the lobby.
8. **No silent fallback:** once the library has answered in a page session, the server stays the source. Later failures show an error. Nothing silently falls back to browser storage.
9. **Which browser maps get uploaded:** there is no per-browser "already uploaded" list. A browser uploads each of its maps that the server has neither live nor in trash, so:
   - deleted maps stay deleted;
   - a fresh, empty library, for example after the owner starts the server from another checkout (`data/` sits next to the server), is refilled from every browser's copies.
10. **Deleting from setup asks once:** in a shared library, a misclick removes a map for everyone, and getting it back means moving a file on the server.

## Global Constraints
- Keep the existing invariants: "`src/sim/` stays pure TypeScript and deterministic", and "user-supplied text is only ever set with `textContent`".
- "Everything works both offline (one browser) and online (LAN server), with the server authoritative online."
- LAN players are not in a secure context: client code must not need `crypto.randomUUID`, `crypto.subtle` or `navigator.clipboard` (`generateMapId` already falls back).
- "Everything a browser sends the server is untrusted: the server validates JSON shape and field limits, … caps sizes, and names stored files itself …, never from a client-supplied path."
- "`npm run dev` alone has no server. `npm run dev:mp` runs both, and Vite's proxy must forward the library's HTTP routes as it does `/ws`."
- Anti-goals: never lose a player's work (saved maps, editor edits). A library failure must never break an online match.
- **Limits:**
  - one request body ≤ `MAX_CBMAP_BYTES + 16 * 1024` (2 MB map plus envelope);
  - total data folder, trash included, ≤ 256 MB (`DEFAULT_MAX_LIBRARY_BYTES = 256 * 1024 * 1024`);
  - `savedBy` goes through `sanitizeDisplayName(raw, 'Player')` (20 chars).
- Library HTTP responses carry `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, and no CORS headers.
- **The library code must never throw out of a request.** Node 24 exits on an unhandled promise rejection, which would end every match on the server. Unexpected errors (disk full, permissions, a client hanging up mid-upload) become a 500 `{ error: 'Server library error.' }` plus a `console.error`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Dev and check servers use port 8791, never 8787 (the owner's running LAN server).

## Review Focus
1. **Edits around a save:** while a save is in flight, and after one that failed, the map stays marked unsaved. Leaving the editor and closing the tab still warn, and edits made during the save are never marked saved. (Task 3 `editCount` test; checked in Task 4 with delayed and failed PUTs.)
2. **No server:** with no server (Vite alone, or a server that answers `/api` with HTML or a 5xx), saving, listing, importing and deleting all use browser storage exactly as before. (Task 2 test 2)
3. **Uploading browser maps:** a failed upload retries without duplicates; a map deleted on the server is never brought back; a fresh, empty library is refilled. (Task 2 tests 8, 9 and 13)
4. **Errors that would crash the server:** a disk error or a client hanging up mid-upload answers 500, and the server keeps serving matches. (Task 1 test 15)
5. **Hostile ids** (`../`, encoded dots, 65 chars, non-ASCII, `a.b`) are refused, and nothing is written anywhere. (Task 1 test 6)

---

### Task 1: Server library store and HTTP routes

**Files:**
- Create: `src/net/LibraryApi.ts`
- Create: `server/Library.ts`
- Modify: `server/index.ts` (`GameServerOptions`, request routing)
- Modify: `vite.config.ts` (proxy `/api`)
- Modify: `.gitignore` (add `data/`)
- Test: `tests/server/library.test.ts`

**Interfaces:**
- Produces, from `src/net/LibraryApi.ts` (no DOM types; the server imports it):
  - `export const LIBRARY_API_BASE = '/api/library'`
  - `export const LIBRARY_ID_RE = /^[A-Za-z0-9_-]{1,64}$/`
  - `export function toLibraryId(raw: string): string`: replaces each char outside `[A-Za-z0-9_-]` with `_` and slices to 64. It returns `''` for empty input; callers then use `generateMapId()`.
  - `export interface LibraryItem<T = unknown> { id: string; savedBy: string; savedAt: number; data: T }`
- Produces, in `server/Library.ts`:
  - `export const MAX_LIBRARY_BODY_BYTES`
  - `export const DEFAULT_MAX_LIBRARY_BYTES`
  - `export type LibraryKind = 'maps'`
  - `export class LibraryStore { constructor(opts: { dataDir: string; maxTotalBytes?: number; now?: () => number }); isKind(k: string): k is LibraryKind; list(kind): Promise<LibraryItem[]>; put(kind, id: string, body: unknown): Promise<{ ok: true; item: LibraryItem } | { ok: false; status: 400 | 507; error: string }>; remove(kind, id: string): Promise<boolean> }`
  - `export function handleLibraryRequest(req: http.IncomingMessage, res: http.ServerResponse, store: LibraryStore, pathname: string): Promise<void>`
- Produces: `GameServerOptions` gains `dataDir?: string` (default `process.env.DATA_DIR ?? path.resolve(currentDir, '..', 'data')`) and `maxLibraryBytes?: number`.
- HTTP contract (Task 2 relies on it):
  - `GET /api/library/maps` → 200 `{ items: LibraryItem<CustomMapData>[]; trashedIds: string[] }`. Items are newest `savedAt` first. `trashedIds` holds the unique ids that have at least one file in `trash/maps/`; it is the text before the first `.` of each file name.
  - `PUT /api/library/maps/<id>`, with `Content-Type: application/json` and body `{ savedBy, data }` → 200 `{ item }`.
  - `DELETE /api/library/maps/<id>` → 204, or 404 if absent.
  - Errors are `{ error: string }`: 400 for a bad id, shape, map data or JSON; 404 for an unknown route or kind; 405 for any other method, OPTIONS included; 413 for a body over the limit; 415 for a PUT that isn't JSON; 500 for an unexpected error; 507 for a full library.
  - Routing uses the pathname with the query stripped. The id segment is matched raw, never percent-decoded, against `LIBRARY_ID_RE`, so any encoded character fails.

**Storage rules** (every rule is pinned by a test below):
- **Layout:**
  - live items: `<dataDir>/maps/<id>.json`, each file a `LibraryItem`;
  - trash: `<dataDir>/trash/maps/<id>.<Date.now()>-<8 hex chars from crypto.randomBytes(4)>.json`.
- **Folders:** created on the first write only. `list` on a missing folder returns `[]`.
- **Validating a map:** `parseCustomMapJson(JSON.stringify(body.data))`. Store `{ ...parsed.map, id }`, so the URL id wins. Any parse error becomes a 400 with the parser's message.
- **Writing:** write to `<id>.json.<rand>.tmp`, then `rename` it over the final name. If an old version exists, `copyFile` it to trash before the rename.
- **Order:** all mutations (put and remove) run one at a time through a single promise chain on the store.
- **Cap:** before writing, add up the sizes of every file under `dataDir` and add the new file's byte size. While the total is over the cap and trash has files, unlink the oldest trash file by mtime. If it is still over, return `{ ok: false, status: 507, error: 'Library is full (256 MB).' }`, using the configured cap in MB, and change nothing.
- **Listing:** read the `maps/<valid id>.json` files and skip any that fail to parse (`console.warn`).

- [ ] **Step 1: Write the failing tests** in `tests/server/library.test.ts`.
  - **Setup:** each test makes a temp `dataDir` (`fs.mkdtempSync`) and starts `createGameServer({ port: 0, host: '127.0.0.1', dataDir })`, or a bare `LibraryStore` where noted. It uses global `fetch`.
  - **Fixture:** `smallMap(id, name)` comes from `serializeCustomMap` on a `'small'` grid, built the same way as `tests/storage/custom-map-store.test.ts:39`.
  - **Tests:**
    1. `PUT then GET returns the item with savedBy and a server savedAt`:
       - PUT `map_a` `{ savedBy: 'Robert', data: smallMap('map_a', 'Island A') }` → 200;
       - `item.savedBy === 'Robert'`, `typeof item.savedAt === 'number'`;
       - GET → `items.length === 1`, `items[0].data.name === 'Island A'`;
       - `fs.existsSync(<dataDir>/maps/map_a.json)`.
    2. `the URL id wins over data.id`: PUT `/maps/map_b` with `data.id = 'other'` → `item.data.id === 'map_b'`.
    3. `list is newest-saved first` (bare store, `now` stub returning 1000 then 2000): put `old`, then `new` → `list()` ids are `['new', 'old']`.
    4. `saving over an item keeps the previous version in trash`:
       - PUT `map_a` by `'Ann'`, then by `'Ben'`;
       - GET → one item with `savedBy === 'Ben'`;
       - `<dataDir>/trash/maps` holds exactly one file, and its JSON has `savedBy === 'Ann'`.
    5. `DELETE moves the item to trash`: DELETE → 204; GET → `items: []` and `trashedIds: ['map_a']`; trash has 1 file; a second DELETE → 404.
    6. `hostile ids are refused and nothing is written`:
       - for each of `'..%2F..%2Fpwn'`, `'%2E%2E'`, `'a'.repeat(65)`, `'caf%C3%A9'` and `'a.b'`, PUT a valid body → status is in `[400, 404]`;
       - afterwards `fs.readdirSync(dataDir)` is empty and `fs.existsSync(path.join(dataDir, '..', 'pwn.json'))` is false.
    7. `invalid map data → 400 and nothing written`: `data: { version: 99 }` → 400, `error` contains `'Unsupported map version'`, GET → `[]`.
    8. `body over the limit → 413 and nothing written`: a body of `MAX_LIBRARY_BODY_BYTES + 1` bytes → 413, GET → `[]`.
    9. `malformed JSON → 400`: body `'{"savedBy":'` → 400.
    10. `mutations need JSON and get no CORS`: PUT with `Content-Type: text/plain` → 415; `OPTIONS /api/library/maps` → 405 with no `access-control-allow-origin` header.
    11. `unknown kinds and routes → 404`: `GET /api/library/teams` → 404; `GET /api/nope` → 404.
    12. `oldest trash is removed first at the cap, then 507` (bare store, fixed `now`, same `savedBy`):
        - put `a`, and measure the size S of `maps/a.json`;
        - make a new store on the same `dataDir` with `maxTotalBytes: Math.floor(3.5 * S)`;
        - put `a` again (old `a` goes to trash), then put `b` → ok;
        - put `c` → ok, and trash is now empty;
        - put `d` → `{ ok: false, status: 507 }`, `error` matches `/Library is full/`, and `maps/d.json` does not exist.
    13. `no data folder until the first write`: `dataDir` is a path that does not exist; GET → 200 `{ items: [] }`; `fs.existsSync(dataDir) === false`.
    14. `corrupt files are skipped`: after one valid PUT, write `maps/bad.json` containing `'{'` → GET → 200 with just the valid item.
    15. `disk errors answer 500 and the server keeps running`:
        - `dataDir` is the path of an existing regular file, so every `mkdir` fails;
        - PUT a valid map → 500 with an `error` string;
        - afterwards `fetch(\`${base}/api/library/maps\`)` still resolves (any status) and `fetch(\`${base}/\`)` still resolves.
- [ ] **Step 2: Run them to see them fail.** Run `npx vitest run tests/server/library.test.ts`. Expected: FAIL, because `server/Library.ts` does not exist.
- [ ] **Step 3: Implement** `LibraryApi.ts` and `Library.ts` to the rules above.
  - **Routing:** in `server/index.ts`, route any request whose pathname starts with `/api/` to `handleLibraryRequest`, and everything else to the existing static handler.
  - **Request body:** read it as a stream, counting bytes.
    - Over the limit: answer 413, stop keeping chunks, and let the rest drain (`req.resume()`). Never destroy the socket: fetch clients would see a connection reset instead of the 413.
    - A client that hangs up (`aborted` / `error` before `end`) rejects the read. The handler catches that like any other error.
  - **Errors:** wrap the whole handler in `try`/`catch`. Unexpected errors answer 500 `{ error: 'Server library error.' }` (when headers aren't sent yet), log with `console.error`, and best-effort unlink any `.tmp` file.
  - **Startup log:** in the CLI entry block of `server/index.ts` (not in `createGameServer`, so tests stay quiet), log `Library data: <absolute dataDir>` so the owner knows where maps live.
  - **Vite:** add `'/api': { target: \`http://127.0.0.1:${wsPort}\`, changeOrigin: true }` next to `/ws`.
  - **Git:** add `data/` to `.gitignore`.
- [ ] **Step 4: Run** `npx vitest run tests/server/` and `npm run typecheck`. Expected: all pass, 0 errors.
- [ ] **Step 5: Commit**: `git add src/net/LibraryApi.ts server/Library.ts server/index.ts vite.config.ts .gitignore tests/server/library.test.ts && git commit -m "feat(server): shared JSON library with trash and size cap"`

### Task 2: Client map library with offline fallback and browser-map upload

**Files:**
- Create: `src/storage/MapLibrary.ts`
- Create: `src/storage/PlayerName.ts`
- Modify: `src/storage/CustomMapStore.ts` (add `savedBy?: string` to `CustomMapMeta`)
- Modify: `src/ui/LobbyOverlay.ts` (remember the player name)
- Test: `tests/storage/map-library.test.ts`
- Test: `tests/ui/lobby-overlay.test.ts`

**Interfaces:**
- Consumes: `LIBRARY_API_BASE`, `LIBRARY_ID_RE`, `toLibraryId` and `LibraryItem` from Task 1, plus the HTTP contract.
- Produces, in `src/storage/PlayerName.ts`:
  - `PLAYER_NAME_KEY = 'cbw:player-name:v1'`
  - `loadPlayerName(storage: StorageLike | null = resolveDefaultStorage()): string | null`: trimmed; `null` when it is empty or missing.
  - `savePlayerName(name: string, storage = resolveDefaultStorage()): void`: never throws.
- Produces, in `src/storage/MapLibrary.ts`:
  - `export const LIBRARY_UNREACHABLE_ERROR = "Couldn't reach the server library; try again."` A timed-out write may still have landed, so the copy doesn't promise that nothing changed. Retrying is safe, because PUT and DELETE by id are repeat-safe.
  - `export class MapLibrary`, with:
    - `constructor(opts: { local: CustomMapStore; savedBy: () => string; storage?: StorageLike | null; fetchFn?: typeof fetch })`
    - `get online(): boolean`
    - `refresh(): Promise<void>`
    - `listMaps(): CustomMapMeta[]`
    - `loadMap(id: string): ReturnType<CustomMapStore['loadMap']>`
    - `saveMap(map: CustomMapData): Promise<{ ok: true; meta: CustomMapMeta } | { ok: false; error: string }>`
    - `deleteMap(id: string): Promise<{ ok: true } | { ok: false; error: string }>`
    - `importMapJson(raw: string): Promise<ReturnType<CustomMapStore['importMapJson']>>`
    - `exportMapJson(map: CustomMapData): string`

**Behaviour:**
- **`refresh()`:**
  - If a refresh is already running, return that same promise (startup and opening the lobby can overlap).
  - GET `${LIBRARY_API_BASE}/maps` with `signal: AbortSignal.timeout(4000)`.
  - It succeeds only when the response is `ok`, its `content-type` includes `application/json`, and `Array.isArray(body.items)`. Then it sets `online = true`, replaces the cache, and runs the upload pass.
  - On any failure: before the first success it stays offline; after one, it keeps `online` and the cache.
- **Upload pass** (there is no browser-side bookkeeping):
  - For each `local.listMaps()` entry, let `sid = toLibraryId(id)`. Skip entries whose `sid` is `''`, is live in the cache, or is in the response's `trashedIds`.
  - Otherwise PUT the local map under `sid`, one at a time. On 200, add it to the cache. On failure, skip it; the next refresh retries.
  - Browser copies are never removed.
- **Writes:** PUT and DELETE use `signal: AbortSignal.timeout(20000)`, so a hung server can't leave a save pending forever.
- **Reads and writes:**
  - **Offline:** every method delegates to `local`.
  - **Online reads:** `listMaps()` maps cached items to `CustomMapMeta`, with `savedBy` and `updatedAt = data.updatedAt`, in server order. `loadMap(id)` runs `parseCustomMapJson(JSON.stringify(item.data))`. If the id is missing it returns `{ ok: false, error: \`Saved map "${id}" was not found.\` }`.
  - **Online writes** never touch `local`:
    - `saveMap` PUTs `{ savedBy: savedBy(), data }` to `/maps/<toLibraryId(map.id) || generateMapId()>`, updates the cache from the response, and returns `meta` with the stored id;
    - `deleteMap` treats 204 and 404 as ok and drops the id from the cache;
    - `importMapJson` parses with `parseCustomMapJson`, gives a fresh `generateMapId()` when the id is unsafe or already cached, sets `updatedAt: Date.now()`, then saves.
  - **Errors:** a network failure returns `LIBRARY_UNREACHABLE_ERROR`. A non-OK response returns the body's `error`, or `` `Server library error (${status}).` ``.

- [ ] **Step 1: Write the failing tests** in `tests/storage/map-library.test.ts`.
  - **Fake server:** `fakeServer()` returns a `fetchFn` that backs GET, PUT and DELETE with a `Map` of items and a `Set` of trashed ids (DELETE moves the id there). It answers with real `Response` objects carrying a JSON content-type.
    - Switches: `down` (throws `TypeError`), `mode: 'html' | '500'`, `failPutOnce: Set<string>`, and `reset()`, which empties items and trash.
    - Counters: `getCount` and `putCount: Map<string, number>`.
  - **Storage:** use the `MemoryStorage` pattern from `tests/storage/custom-map-store.test.ts`; `savedBy: () => 'Robert'`.
  - **Tests:**
    1. `offline when unreachable: browser storage works as before`: `down` → after `refresh()`, `online === false`; `saveMap` → `local.listMaps()` has it; `loadMap(id).ok`; `deleteMap` removes it locally.
    2. `offline when /api answers HTML or 500`: `mode: 'html'` (200 `text/html`) → `online === false`; `mode: '500'` → `online === false`.
    3. `online lists server items with savedBy and loads them`: the server holds one item by `'Ann'` → `listMaps()[0].savedBy === 'Ann'`; `loadMap(id).ok === true`, and its grid matches the `small` preset sizes.
    4. `online save goes to the server only`: `saveMap(map)` → the server has it with `savedBy === 'Robert'`; `local.listMaps()` is `[]`; `listMaps()` includes it.
    5. `unsafe ids are stored under a safe id`: `map.id = 'my map!'` → `meta.id === 'my_map_'`, and the server key is `'my_map_'`.
    6. `after going online, failures report an error and never write locally`: refresh online, then set `down` and refresh again → `online === true` and `listMaps()` is unchanged; `saveMap` → `{ ok: false, error: LIBRARY_UNREACHABLE_ERROR }`; `local.listMaps()` is `[]`.
    7. `online refresh uploads browser maps the server lacks and keeps them`: browser maps `map_a` and `map_b` → after refresh, the server has both with `savedBy === 'Robert'`, and the browser still has both. A second refresh → `putCount` is still 1 for each.
    8. `a map deleted on the server is not re-uploaded`: after test 7's state, `deleteMap('map_a')`; then a new `MapLibrary` on the same storage and server runs `refresh()` → the server lacks `map_a`.
    9. `a failed upload retries next time without duplicates`: `failPutOnce` holds `map_b` → after the first refresh the server has only `map_a`; after the second it has exactly `['map_a', 'map_b']`.
    10. `import gets a fresh id when the id is taken`: the server has `map_a`; import JSON whose id is `map_a` → `meta.id !== 'map_a'`, and the server has 2 items.
    11. `server error text is surfaced`: PUT answers 507 `{ error: 'Library is full (256 MB).' }` → `saveMap` error is exactly that.
    12. `player name round-trip`: `savePlayerName('  Robert  ')` → `loadPlayerName() === 'Robert'`; `''` → `null`; a `null` storage → `null`.
    13. `a fresh empty library is refilled from the browser`: after test 7's state, `server.reset()`; a new `MapLibrary` runs `refresh()` → the server has `map_a` and `map_b` again.
    14. `overlapping refreshes share one request`: two `refresh()` calls with no await in between, then await both → `getCount === 1`, and each browser map has `putCount` 1.
  - **Lobby test** in `tests/ui/lobby-overlay.test.ts`: `lobby remembers the player name` stubs `globalThis.localStorage` (`vi.stubGlobal`) with `cbw:player-name:v1 = 'Ann'` → the name input's value is `'Ann'`. Typing `'Ben'` and dispatching `input` stores `'Ben'`.
- [ ] **Step 2: Run them to see them fail.** Run `npx vitest run tests/storage/map-library.test.ts tests/ui/lobby-overlay.test.ts`. Expected: FAIL, because the modules do not exist.
- [ ] **Step 3: Implement** `PlayerName.ts` and `MapLibrary.ts` to the behaviour above. In `LobbyOverlay`, the name draft starts from `loadPlayerName() ?? 'Commander'`, and its `input` handler calls `savePlayerName`.
- [ ] **Step 4: Run** `npx vitest run tests/storage tests/ui` and `npm run typecheck`. Expected: all pass, 0 errors.
- [ ] **Step 5: Commit**: `git add src/storage tests/storage/map-library.test.ts src/ui/LobbyOverlay.ts tests/ui/lobby-overlay.test.ts && git commit -m "feat(storage): map library client with offline fallback and browser-map upload"`

### Task 3: Wire the library into setup, lobby and editor; show who saved each map

**Files:**
- Modify: `src/main.ts` (every `customMapStore.` call site: lines ~240, 603, 611, 1098, 1399, 1475, 1514, 1580, 2134–2230, 2395–2408; startup at ~2577)
- Modify: `src/ui/SetupOverlay.ts:932-993` (map chip, two-step delete)
- Modify: `src/ui/LobbyOverlay.ts:837-866` (map button)
- Modify: `src/style.css` (`.custom-map-by`)
- Modify: `src/sim/editor/EditorSession.ts:177` (`dirty` becomes an accessor that counts edits)
- Test: `tests/ui/ui-overlays.test.ts`
- Test: `tests/ui/lobby-overlay.test.ts`
- Test: `tests/sim/voxel-editor.test.ts`

**Interfaces:**
- Consumes: `MapLibrary`, `LIBRARY_UNREACHABLE_ERROR` and `loadPlayerName` from Task 2.
- Produces: `EditorSession.editCount: number`. It goes up by 1 every time `dirty` is set to `true`, and setting `dirty = false` leaves it alone. Implement it as a `get dirty()` / `set dirty(v)` pair over a private field, so none of the ~15 existing `this.dirty = true` sites change.

**main.ts rules:**
1. **Construction:** `const mapLibrary = new MapLibrary({ local: customMapStore, savedBy: () => loadPlayerName() ?? 'Commander' })`. Every synchronous `customMapStore.listMaps / loadMap / exportMapJson` becomes `mapLibrary.` with the same signature. `customMapStore` is no longer used directly anywhere else.
2. **Refresh:** at startup (~2577), in `returnToSetup`, in `openLobbyMode` and in `returnToOnlineLobby`, render the list from the cache straight away, then call `void mapLibrary.refresh().then(...)`. That callback re-renders, but only if `appMode` is still the same mode (setup → `refreshSetupCustomMaps(selectedSetupCustomMapId)`; lobby → `lobbyOverlay.setCustomMaps(mapLibrary.listMaps())`).
   - In setup, if a map is selected and after the refresh it is gone or its `updatedAt` changed, call `loadSetupCustomMapPreview(selectedSetupCustomMapId)`. That reloads the newer island; if the map is gone, its existing failure branch clears the selection and rebuilds the random preview. This way nobody plays a stale or deleted map.
3. **Saving:** `saveEditorMap` becomes `(): Promise<boolean>`.
   - If a save is already in flight, return that same promise (`let editorSaveInFlight: Promise<boolean> | null`).
   - Capture `const session = editorSession`, call `commitStroke`, make sure `mapId` is set, and set the name. Note `const editsAtStart = session.editCount`, then await `mapLibrary.saveMap`.
   - **Leave `dirty` alone while the save is in flight.** Leaving the editor and the `beforeunload` warning must still see unsaved work in case the save fails.
   - **On ok:** set `session.mapId = saved.meta.id`. Only if `session.editCount === editsAtStart`, set `session.dirty = false` and call `draftStore.clear()`. Then `refreshSetupCustomMaps(...)` and the toast `'Saved!'`.
   - **On error:** show the error toast, and leave `dirty` untouched.
   - **Callers:** `confirmLeaveEditor` uses `void saveEditorMap().then((ok) => { if (ok) proceed(); })`. `onSave` and Ctrl+S use `void saveEditorMap()`.
4. **Other writes:** delete (`onDeleteCustomMap`) and import (setup, lobby and editor `onImportFile`) await the library call. They keep today's follow-up steps and show `result.error` where they show errors today: `setupOverlay.showCustomMapNotice`, `lobbyOverlay.setConnectionStatus`, `editorOverlay.showToast`. If delete fails, the selection and the editor session are left alone.
5. **Online matches:** the lobby `onSelectCustomMap` path is unchanged except that it reads through `mapLibrary`. The room still receives `set_custom_map` JSON.

- [ ] **Step 1: Write the failing tests.**
  - In `tests/ui/ui-overlays.test.ts`, `setup map chip shows who saved it`: `setCustomMaps([{ ...meta, savedBy: 'Ann' }], null)` → the chip has a `.custom-map-by` element with `textContent === 'by Ann'`. A meta without `savedBy` → no `.custom-map-by` element.
  - In `tests/ui/lobby-overlay.test.ts`, `lobby map button shows who saved it`: the same two assertions on `.lobby-custom-map-btn`.
  - In `tests/ui/ui-overlays.test.ts`, `setup delete asks once before deleting`: one click on `[data-delete-custom-map]` → `onDeleteCustomMap` is not called and the button's `textContent === 'Delete?'`. A second click on the same button → called once with the map id.
  - In `tests/sim/voxel-editor.test.ts`, `dirty = true counts an edit; dirty = false does not`: `const n = s.editCount`; `s.dirty = true` → `n + 1`; `s.dirty = false` → still `n + 1`. A brush stroke that changes the grid → `n + 2`.
- [ ] **Step 2: Run them to see them fail.** Run `npx vitest run tests/ui/ui-overlays.test.ts tests/ui/lobby-overlay.test.ts`. Expected: FAIL, because there is no `.custom-map-by`.
- [ ] **Step 3: Implement.**
  - When `savedBy` is set, both overlays append `<span class="custom-map-by">` with `textContent = \`by ${savedBy}\`` after the size tag, and add `` ` · saved by ${savedBy}` `` to the button title.
  - CSS for `.custom-map-by`: `font-size: 11px; opacity: 0.7; margin-left: 4px;`.
  - **Two-step delete** in setup: the first click on × switches the button to `textContent = 'Delete?'` with class `confirming` and `title = 'Click again to delete for everyone'`. It reverts after 3000 ms, or on any re-render. A click while confirming calls `onDeleteCustomMap`. Clear the timer when chips re-render.
  - Apply the main.ts rules 1–5.
- [ ] **Step 4: Run** `npx vitest run`, `npm run typecheck` and `npm run build`. Expected: all pass, 0 errors, build ok.
- [ ] **Step 5: Commit**: `git add src/main.ts src/ui/SetupOverlay.ts src/ui/LobbyOverlay.ts src/style.css src/sim/editor/EditorSession.ts tests/ui tests/sim/voxel-editor.test.ts && git commit -m "feat(maps): setup, lobby and editor use the shared server library"`

### Task 4: In-browser check (controller-run)

**Setup:** run `npm run build`, then `PORT=8791 DATA_DIR=<scratchpad>/lib-data node dist-server/index.js`. Use headless Playwright with two origins: A at `http://localhost:8791` and B at `http://127.0.0.1:8791`. They have separate browser storage, which is exactly the spec's case.

- [ ] **Migration:** A starts with one map in its browser storage (`cbw:custom-maps:v1` and `cbw:map:<id>`), injected before load. It shows in setup on A and on B with "by …". `lib-data/maps/<id>.json` exists, and A's browser copy is still there.
- [ ] **Save on B:** saving a new map in B's editor makes it appear on A after A returns to setup.
- [ ] **Edits during a save:** delay B's PUT by 2 s (`page.route`), and paint a stroke during the delay. After "Saved!", leaving the editor still asks Save / Discard / Cancel.
- [ ] **Failed save:** make B's PUT answer 500. The error toast shows, and leaving the editor still asks Save / Discard / Cancel.
- [ ] **Delete on A:** two clicks (the first shows "Delete?"). After B returns to setup, the map is gone there, and one file is in `lib-data/trash/maps/`.
- [ ] **Fresh library:** restart the server with a new, empty `DATA_DIR`, then reload A. A's browser map is back in the library.
- [ ] **Online lobby:** the host picks a library map, the room shows it, and the match starts on that map.
- [ ] **No server:** `WS_PORT=8799 npx vite --port 8791` (nothing on 8799). Setup lists the maps in browser storage, and editor Save works with "Saved!".
- [ ] **No page errors** in any run. Stop the 8791 processes by their own ids.
