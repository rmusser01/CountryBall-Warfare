# Custom Teams, Part 2 (Piece 5b): Team Library, Uploaded Pictures and Sounds

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players build a team in setup and save it to the shared server library. A saved team can carry an uploaded flag, an uploaded grave picture and recorded or uploaded victory and loser clips. Anyone can pick a saved team before a local match or in an online lobby. Each player can hide other players' custom pictures and sounds.

**Architecture:**
- **Library (Piece 4):** the server library gains a `teams` kind with its own validator, plus content-hash asset files (PNG pictures, WAV clips). Assets are uploaded with `POST /api/library/assets` and served immutable from `GET /api/library/assets/<id>`.
- **Media on a team:** a team's media is an optional `media` object of asset ids on `TeamConfig`. The 5a built-in grave and sound choices stay on the team as fallbacks.
- **Online:** custom media enters a room only through a new `load_library_team { teamId }` message. The server resolves the id from its own library and copies the record into the sender's slot. Lobby edits can remove media but never add it.
- **Browser side:** pictures are shrunk and clips are trimmed and converted before upload. The server re-checks type, size, picture dimensions and clip length.

**Tech Stack:** TypeScript, three.js 0.174, Web Audio, MediaRecorder, canvas, Node `http` + `ws`, `node:crypto` sha256, vitest 3 (node env, hand-rolled DOM fakes).

**Spec:** `docs/superpowers/specs/2026-12-17-readability-teams-radar-editor-design.md`. Sections:
- §4 Piece 5: Team library, "A team has", Opting out, Online.
- §4 Piece 4: content-hash files, ids, by-id copies, limits.
- §1 Non-goals and Anti-goals.
- §2 Constraints.

It builds on Part 1 (`docs/superpowers/plans/2026-12-19-team-identity.md`, PR #10).

## Decisions made in this plan (rulings; the owner can override)
1. **Where media lives.** `TeamConfig.media?: TeamMedia`, where `TeamMedia = { flag?: string; grave?: string; victory?: string; loser?: string }` holds asset ids.
   - **Graves and sounds:** an uploaded grave picture or clip overrides the built-in choice. The built-in `graveStyle`, `victorySound` and `loserSound` stay set and are used whenever the media is hidden, missing or fails to load.
   - **Flag:** the team flag is `media.flag` if set, otherwise the first country's flag, as in 5a.
2. **Two file types only.** The browser converts everything before uploading:
   - **Pictures** become PNG, fitted within 256×256 with aspect kept.
   - **Clips** become 16-bit mono WAV at 22 050 Hz. Leading silence is trimmed, then the clip is cut to at most 3 s.
   - **Before converting,** the browser refuses picture files over 20 MB and sound files over 15 MB ("That file is too big."). Decoding a long song in full would need over 100 MB of memory.

   The server does not trust the browser. It:
   - sniffs the bytes;
   - accepts only PNG up to 1024×1024 and PCM WAV of 8–48 kHz, mono, 16-bit, up to 3.05 s;
   - caps each file at 320 KB;
   - names it `<sha256 hex>.png|.wav`.

   Asset ids match `/^[0-9a-f]{64}\.(png|wav)$/`.
3. **Assets are never deleted.** A file no team uses any more just stays, and it counts toward the 256 MB library cap.
   - Uploading the same bytes again returns the same id without writing.
   - There is no asset DELETE route. It's the owner's LAN, and a deleted file could break a team that is still in someone's lobby.
4. **By-id copies happen when the team is picked, not at match start.** `load_library_team` copies the record into the slot at once, so the lobby shows the team straight away.
   - Edits or deletes in the library after the pick never change that room. This is the same guarantee the spec asks for at match start.
   - Maps keep today's JSON hand-off (`set_custom_map`).
5. **Lobby media edits can only remove.** `update_team_roster` may carry `media`. Each field must be absent, or equal to the slot's current value. Anything else is refused with `MEDIA_NOT_ALLOWED` and the slot doesn't change.
6. **CPU slots online** still keep the server defaults and can't load a library team (5a ruling 9). Offline, any team card can.
7. **Saving a team from setup.**
   - **Save:** a card that came from the library overwrites that saved team. Any other card creates a new saved team.
   - **Delete:** takes two clicks ("Delete?" for 3 s), like maps, and moves the team to the server trash.
   - **What is saved:** name, nations, names, built-in choices and media. Colour and controller are not saved, because they belong to the slot.
8. **Without a reachable server** (`npm run dev` alone), the team library, uploads and recording are hidden. Everything from Part 1 still works, as the spec says.
9. **Recording** is offered only where the browser allows the microphone: `isSecureContext`, `navigator.mediaDevices.getUserMedia` and `MediaRecorder` must all exist. That means the host on `localhost`. LAN players only see Upload, as the spec says.
   - Recording stops by itself at 3 s.
10. **The "hide other players' pictures and sounds" setting.**
    - **Storage:** it is kept per browser in `localStorage` key `cbw:show-others-media:v1`. The value is `'0'` or `'1'`, and the default is to show.
    - **Where you change it:** a checkbox in the online lobby, "Show other players' pictures and sounds". The lobby is the only place other players' media appear before a match.
    - **What it applies to:** only online, and only to teams other than your own (`match_init.localTeamIndex`).
    - **When it takes effect:** at once in the lobby, and for the next match in play.
    - **Offline:** every team belongs to the people at this computer, so nothing is hidden.
11. **Planted-flag grave** shows the team's uploaded flag when it has one, otherwise the ball's own country flag (5a ruling 5).
12. **Picture grave:** a wooden post with a 0.8 × 0.8 board on top, showing the picture on both sides. `userData.style = 'picture'`.
13. **Clips at match end** follow 5a ruling 7's order and timing.
    - **Choice per team:** a team's clip is used when it is decoded and not hidden. Otherwise the team's built-in sound plays.
    - **Duplicates:** distinct means distinct clip URL or built-in id.
    - **Losers wait for a long winner clip:** loser sounds start at `max(1.6, winner clip duration + 0.2)` s instead of 1.6 s, so a 3 s cheer isn't drowned by the boos. Built-in-only matches keep 5a's timing.
    - **Loading:** clips are fetched and decoded when the match starts.
    - **Never-ready clips:** a clip that isn't decoded by match end is replaced by the built-in for that match. The end of the match never waits.

14. **Assets come from the page's own server.** Library calls and asset URLs are relative (`/api/library/...`), as the map library's are. A player who opened the page from one computer but typed a different server in the lobby's "Custom Server URL" sees the page's library, not the game server's. That limitation is already true for maps.
15. **Saved teams never point at missing files.** When a team is saved, the server drops any media id whose file it doesn't have.

## Global Constraints
- **Sim:** "`src/sim/` stays pure TypeScript and deterministic (`FIXED_DT`, seeded RNG, no `Math.random()`)". `media` is inert data in the sim and nothing there reads it.
- **Rendering:** "every new three.js geometry/material/texture is disposed". Textures loaded from asset URLs belong to `GraveField` and are disposed in its `dispose()`.
- **User text:** "user-supplied text is only ever set with `textContent`".
- "Everything a browser sends the server is untrusted: the server validates JSON shape and field limits, sniffs picture and sound types, caps sizes, and names stored files itself (content hash), never from a client-supplied path."
- **Insecure context:** "The LAN server is plain `http://` on an IP address, which is **not a secure context**". So no `getUserMedia`, `crypto.subtle` or `crypto.randomUUID` for LAN players, and the browser never hashes.
- "`npm run dev` alone has no server … Vite's proxy must forward the library's HTTP routes". `/api` is already proxied.
- **Anti-goals:**
  - "A player's custom team or map breaking or stalling an online match for everyone else". A missing, slow or broken asset always falls back to the built-in.
  - "Losing a player's work". Deletes go to trash.
- **Limits:** asset file ≤ 320 KB (`MAX_ASSET_BYTES = 320 * 1024`), saved team JSON body ≤ 16 KB, library total 256 MB (Piece 4).
- **Team record limits:**
  - team name ≤ `MAX_TEAM_NAME_LEN` (20), cleaned with `sanitizeDisplayName`;
  - 1–8 nations, all known ids;
  - ball names ≤ 14 characters, cleaned, and no more names than nations;
  - built-in ids from the 5a lists;
  - each media field absent or a valid asset id.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Dev and check servers** use port 8791 with `WS_PORT` set and a scratch `DATA_DIR`, never 8787 (the owner's live LAN server and library).

## Review Focus
1. **A picture or clip that fails to load:** a deleted file, a 404 or a slow server.
   - **Expected:** the country flag shows, the grave still stands, and the built-in sound plays. No errors, and the match is never held up.
   - **Tests:**
     - Task 5 `a clip that is not decoded yet falls back to the built-in sound`.
     - Task 4 `a team flag image that fails to load swaps to the country flag`.
2. **Odd uploads:** a 10 MB photo, a 5-minute song, a text file renamed `.png`, a 20 000 × 20 000 PNG.
   - **Expected:** large inputs are shrunk or trimmed in the browser before upload. Anything else is refused by the server with a clear message.
   - **Tests:**
     - Task 2 `asset upload refuses non-PNG/WAV bytes, oversized PNG dimensions and over-long WAV`.
     - Task 3 `clip prep trims leading silence and cuts to 3 s`.
3. **A saved team edited or deleted after a player picked it.**
   - **Expected:** the room keeps its copy. Picking a team that no longer exists says so and changes nothing.
   - **Test:** Task 1 `load_library_team copies the record, and a missing id leaves the slot unchanged`.
4. **A saved team bigger than the current cap, or naming a country this build doesn't know.**
   - **Expected:** the cap note shows and the first balls play. The server refuses unknown countries when the team is saved.
   - **Tests:**
     - Task 1 `parseSavedTeam refuses unknown nations and trims extra names`.
     - Task 6 `loading an 8-ball team with 4 teams shows the cap note`.
5. **Hide-others switched on.**
   - **Expected:** other players' teams show defaults everywhere: lobby flag, team panel, banner, graves and sounds. Your own team keeps its media.
   - **Tests:**
     - Task 4 `visibleMedia strips media from other teams only when hidden online`.
     - Task 7 `hide-others shows the country flag for other slots`.

---

### Task 1: Team media contract, saved-team format and the room path

**Files:**
- Create: `src/net/TeamLibraryFormat.ts`
- Modify:
  - `src/sim/game/Types.ts`: `TeamMedia` and `TeamConfig.media?`
  - `src/net/Protocol.ts`:
    - the slot state, the patch, `load_library_team` and its parse;
    - `validateMatchConfig`, and the room-state slot validation in `validateRoomStatePayload`.
  - `server/GameRoom.ts`:
    - `GameRoomOptions`, `createDefaultSlot`, `handleUpdateTeamRoster` (about :852);
    - the message switch (about :479);
    - `handleStartMatch` (about :940).
  - `server/RoomManager.ts`: options, and `new GameRoom` at about :292.
- Test:
  - `tests/net/team-library-format.test.ts`
  - `tests/net/protocol.test.ts`
  - `tests/server/game-room-guards.test.ts`

**Interfaces:**
- **Produces, from `src/sim/game/Types.ts`:** `export interface TeamMedia { flag?: string; grave?: string; victory?: string; loser?: string }`, and `TeamConfig.media?: TeamMedia`.
- **Produces, from `src/net/TeamLibraryFormat.ts`.** This module is pure and has no DOM; the server imports it.
  - `export const ASSET_ID_RE = /^[0-9a-f]{64}\.(png|wav)$/`
  - `export const MAX_ASSET_BYTES = 320 * 1024`
  - `export const MAX_TEAM_BODY_BYTES = 16 * 1024`
  - `export function assetUrl(id: string): string`, which returns `` `${LIBRARY_API_BASE}/assets/${id}` ``
  - `export interface SavedTeam { name: string; nations: string[]; ballNames: string[]; graveStyle: GraveStyle; victorySound: VictorySoundId; loserSound: LoserSoundId; media: TeamMedia }`
  - `export function parseSavedTeam(raw: unknown): { ok: true; team: SavedTeam } | { ok: false; error: string }`
  - `export function cleanMedia(raw: unknown): TeamMedia`, which keeps only fields matching `ASSET_ID_RE`, in a type that matches each field: `.png` for `flag` and `grave`, `.wav` for `victory` and `loser`.
- **Produces, from `src/net/Protocol.ts`:**
  - `RoomTeamSlotState.media: TeamMedia` (required, `{}` by default).
  - `TeamIdentityPatch.media: TeamMedia`.
  - The client message `{ type: 'load_library_team'; teamId: string }`. Its id is checked with `LIBRARY_ID_RE`.
  - The error codes `TEAM_NOT_FOUND` and `MEDIA_NOT_ALLOWED`.
- **Produces, from the server:**
  - `GameRoomOptions.loadLibraryTeam?: (id: string) => Promise<SavedTeam | null>`.
  - `RoomManagerOptions.loadLibraryTeam`, passed through unchanged. Task 2 wires it in `server/index.ts`.

- [ ] **Step 1: Write the failing tests**
  - `parseSavedTeam refuses unknown nations and trims extra names`:
    - unknown nation `'atlantis'` → `ok: false`;
    - `nations: []` and 9 nations → `ok: false`;
    - 3 nations with 5 names → `ballNames` has length 3;
    - a 40-character name → cut to 14;
    - a bad `graveStyle` → `ok: false`;
    - `media: { flag: 'x.png', victory: '<64 hex>.png' }` → `media: {}` (bad id; wrong type for victory);
    - a team name over 20 characters → cut to 20.
  - `parseClientMessage accepts load_library_team with a library id only`:
    - `'team_1'` → ok;
    - `'../x'` and `''` → refused.
  - `update_team_roster media may only remove`, in GameRoom:
    - **Setup:** the slot holds `media.flag = A`.
    - patch `media: {}` → the slot has `media: {}`;
    - patch `media: { flag: A }` → unchanged;
    - patch `media: { flag: B }` → error `MEDIA_NOT_ALLOWED`, and the slot still has `A`.
  - `load_library_team copies the record, and a missing id leaves the slot unchanged`:
    - A fake loader returns a team. After the message:
      - the slot's name, nations, names, built-in choices and media equal the record's;
      - `room_state` is broadcast.
    - The loader then changes its record: the slot does not change.
    - A loader returning `null` → error `TEAM_NOT_FOUND`, and the slot is unchanged.
    - If the player leaves the slot while the loader is pending, the slot is not touched.
  - `start_match copies media into the match config`: `match_init.config.teams[i].media` equals the slot's.
  - `validateMatchConfig keeps valid media and drops bad ids`.
- [ ] **Step 2: Run** `npx vitest run tests/net tests/server/game-room-guards.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - **The loader is asynchronous.** After the `await`, re-check that the status is `LOBBY`, that the slot is still the player's and is human, and that the room is not disposed.
  - **Without a loader**, `load_library_team` answers `TEAM_NOT_FOUND`.
  - **Media goes through the existing patch apply.** In `handleUpdateTeamRoster`, the remove-only media check runs before any field is applied.
- [ ] **Step 4: Run** the same tests, then `npm test` and `npm run typecheck`. Expected: PASS; 0 errors.
- [ ] **Step 5: Commit:** `feat(teams): team media ids, saved-team format, and load_library_team by id`

### Task 2: Server library: saved teams and content-hash assets

**Files:**
- Modify:
  - `server/Library.ts`: kinds, per-kind validation and body limit, `get`, and the asset routes
  - `server/index.ts`: pass `loadLibraryTeam` to `RoomManager`
- Test: `tests/server/library.test.ts`

**Interfaces:**
- **Consumes (Task 1):** `parseSavedTeam`, `ASSET_ID_RE`, `MAX_ASSET_BYTES`, `MAX_TEAM_BODY_BYTES`, `SavedTeam`.
- **Produces:**
  - `LibraryKind = 'maps' | 'teams'`.
  - `LibraryStore.get(kind, id): Promise<LibraryItem | null>`.
  - `LibraryStore.putAsset(bytes: Buffer): Promise<{ ok: true; id: string } | { ok: false; status: 413 | 415 | 507; error: string }>`.
  - **HTTP:**
    - `POST /api/library/assets` takes the raw body and answers `200 { id }`.
    - `GET /api/library/assets/<id>` answers `200` with `Content-Type: image/png` or `audio/wav`, `Cache-Control: public, max-age=31536000, immutable` and `nosniff`. It answers 404 when missing, and 400 for an id not matching `ASSET_ID_RE`.
    - `GET/PUT/DELETE /api/library/teams[/<id>]` behave like maps. The `data` field is a `SavedTeam`, re-built by `parseSavedTeam`. Media ids with no file in `assets/` are dropped (ruling 15).
  - `export function sniffAsset(b: Buffer): { ok: true; ext: 'png' | 'wav' } | { ok: false; error: string }`. It is exported for tests.

- [ ] **Step 1: Write the failing tests**
  - `teams kind saves, lists, trashes`: PUT a valid team → GET lists it with `savedBy`. PUT an unknown nation → 400. DELETE → trash.
  - `team body over 16 KB → 413`.
  - `saving a team drops media ids whose file is missing`: PUT with `media.flag` = an uploaded id and `media.grave` = a well-formed id never uploaded → the stored team keeps `flag` and has no `grave`.
  - `asset upload stores by content hash and dedupes`:
    - POST a minimal valid PNG (build it in the test: signature + IHDR 2×2 + IDAT + IEND; IHDR values are what matters) → `id` is `sha256(bytes).png`, and the file exists.
    - POSTing the same bytes again → the same id, and the file count is unchanged.
    - GET → the same bytes, `image/png`, `immutable`.
  - `asset upload refuses non-PNG/WAV bytes, oversized PNG dimensions and over-long WAV`:
    - text bytes → 415;
    - PNG IHDR 2000×10 → 415;
    - WAV at 22 050 Hz mono 16-bit with 3.2 s of data → 415;
    - stereo WAV → 415;
    - a body of 400 KB → 413.
  - `a valid 3 s WAV is accepted`.
  - `asset GET with a bad id → 400; unknown id → 404`.
  - `asset upload that would pass the 256 MB cap → 507`: use `maxTotalBytes` small in the test.
  - `get returns the stored team record and null for an unknown id`: `store.get('teams', id)?.data` deep-equals what `parseSavedTeam` built from the PUT; `store.get('teams', 'nope')` → `null`. The `server/index.ts` wiring (`loadLibraryTeam: async (id) => ((await library.get('teams', id))?.data as SavedTeam) ?? null`) is covered by typecheck and Task 8.
- [ ] **Step 2: Run** `npx vitest run tests/server/library.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - **Validators by kind:** a `Record<LibraryKind, { maxBody: number; parse(data): { ok: true; data } | { ok: false; error } }>`. Maps keep `parseCustomMapJson`. `readBody` takes the limit as a parameter.
  - **Asset writes:**
    - write atomically (tmp then rename) inside `serial()`;
    - check the total cap as `put` does;
    - never create an asset from a client-supplied name.
  - **WAV check:**
    - `RIFF`/`WAVE`;
    - walk the chunks: `fmt ` with format 1, channels 1, bits 16, rate 8000–48000;
    - the `data` size ≤ `ceil(3.05 × rate) × 2`.
  - **PNG check:** the 8-byte signature, then the IHDR width and height at bytes 16–23 (big-endian), each 1–1024.
  - **Serving assets:** read the whole file with `fs.promises.readFile` (≤ 320 KB) and `res.end(buf)`. Don't pipe a read stream: a stream `'error'` event escapes the route's try/catch, and an unhandled one ends the server process with every match in it.
- [ ] **Step 4: Run** the same file, then `npm test` and `npm run typecheck`. Expected: PASS; 0 errors.
- [ ] **Step 5: Commit:** `feat(library): saved teams and content-hash picture/clip assets on the server`

### Task 3: Client team library and in-browser media prep

**Files:**
- Create:
  - `src/storage/TeamLibrary.ts`
  - `src/audio/ClipPrep.ts`
  - `src/ui/PicturePrep.ts`
- Test:
  - `tests/storage/team-library.test.ts`
  - `tests/audio/clip-prep.test.ts`

**Interfaces:**
- **Consumes:** Tasks 1–2 HTTP contract; `LIBRARY_UNREACHABLE_ERROR` from `MapLibrary.ts`.
- **Produces:**
  - **`TeamLibrary`:**
    - `new TeamLibrary({ savedBy: () => string, fetchFn?: typeof fetch })`.
    - `refresh(): Promise<void>`, which is single-flight, as in `MapLibrary`.
    - `get online(): boolean`.
    - `list(): LibraryItem<SavedTeam>[]`, newest first.
    - `save(team: SavedTeam, id?: string): Promise<{ ok: true; id: string } | { ok: false; error: string }>`. With no id, the new id is `team_<base36 time>_<4 random a-z0-9>` from `Math.random`, which is fine here: this is the client, outside the sim.
    - `remove(id): Promise<{ ok: true } | { ok: false; error: string }>`.
    - `uploadAsset(bytes: Blob, type: 'image/png' | 'audio/wav'): Promise<{ ok: true; id: string } | { ok: false; error: string }>`.
  - **`ClipPrep.ts`:**
    - pure functions `trimLeadingSilence(samples: Float32Array, threshold = 0.02): Float32Array` and `encodeWavMono16(samples: Float32Array, sampleRate: number): Uint8Array`;
    - browser-only glue:
      - `export const CLIP_RATE = 22050`
      - `export const MAX_CLIP_SECONDS = 3`
      - `prepareClip(file: Blob): Promise<Blob>`: decode, mix to mono through `OfflineAudioContext(1, …, CLIP_RATE)`, trim the leading silence, cut to 3 s, then WAV;
      - `canRecord(): boolean`;
      - `recordClip(signal?: AbortSignal): Promise<Blob>`, which stops at 3 s or on abort.
  - **`PicturePrep.ts`:** `preparePicture(file: Blob): Promise<Blob>` uses `createImageBitmap` and a canvas fitted within 256×256 → PNG. It throws `Error('Not a picture.')` when the file can't be decoded.
  - **Size guard (ruling 2):** `prepareClip` throws `Error('That file is too big.')` for files over 15 MB, and `preparePicture` for files over 20 MB, before decoding. Export the two limits (`MAX_CLIP_SOURCE_BYTES`, `MAX_PICTURE_SOURCE_BYTES`) so Task 6 can show the message.

- [ ] **Step 1: Write the failing tests**
  - **Library tests, against a fake fetch:**
    - `offline when unreachable: lists nothing and online is false`.
    - `save sends savedBy and data, and lists it`.
    - `remove deletes`.
    - `uploadAsset posts the bytes with the type and returns the id`.
    - `server errors come back as messages`: a 415 body `{error:'…'}` is returned as that error text.
  - `clip prep trims leading silence and cuts to 3 s`:
    - `trimLeadingSilence` on `[0, 0.001, 0, 0.5, 0.1]` → `[0.5, 0.1]`;
    - all silence → length 0;
    - `encodeWavMono16(4 s at 22050)` is refused (it throws), so callers cut first;
    - the encode of `[0, 1, -1]` at 22050:
      - the header reads `RIFF … WAVE`, `fmt ` PCM 1 channel, 22050 Hz, 16 bit;
      - data `[0, 32767, -32768]`;
      - total length 44 + 6.
- [ ] **Step 2: Run** `npx vitest run tests/storage/team-library.test.ts tests/audio/clip-prep.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - **Request helper:** `TeamLibrary` uses the same request, timeout and error-text helper style as `MapLibrary`. A 20 s timeout applies to writes, and 15 s to the list.
  - **Browser-only glue is not unit-tested.** `prepareClip`, `recordClip` and `preparePicture` are checked in Task 8.
- [ ] **Step 4: Run** the same tests, then `npm test` and `npm run typecheck`. Expected: PASS; 0 errors.
- [ ] **Step 5: Commit:** `feat(teams): team library client and in-browser picture/clip prep`

### Task 4: Pictures in the match: flags, picture graves and the hide-others filter

**Files:**
- Create:
  - `src/ui/teamMedia.ts`
  - `src/storage/MediaPrefs.ts`
- Modify:
  - `src/render/GraveField.ts`
  - `src/ui/TeamPanel.ts`
  - `src/ui/EndOverlay.ts`
  - `src/main.ts`: the `graveField.add` calls at about :1376 and :1390, and `startOnlineMatch` at about :1858
  - `src/style.css`
- Test:
  - `tests/render/grave-field.test.ts`
  - `tests/ui/team-media.test.ts`
  - `tests/ui/team-panel.test.ts`
  - `tests/ui/ui-overlays.test.ts`, for the banner

**Interfaces:**
- **Consumes:** `TeamMedia`, `assetUrl` (Task 1).
- **Produces:**
  - **`teamMedia.ts`:**
    - `visibleMedia(teams: TeamConfig[], ownTeamIndex: number | null, showOthers: boolean): TeamConfig[]`. It returns new objects, with `media` removed from every team except `ownTeamIndex` when `!showOthers && ownTeamIndex !== null`; otherwise it returns the input unchanged.
    - `teamFlagImg(team: TeamConfig, className: string): HTMLImageElement | null`. It uses `assetUrl(media.flag)` with `onerror` → the first nation's mini flag, or null when neither exists.
  - **`MediaPrefs.ts`:** `loadShowOthersMedia(storage?): boolean` (default `true`) and `saveShowOthersMedia(v: boolean, storage?)`. Key `cbw:show-others-media:v1`.
  - **`GraveLook`** gains `flagUrl?: string` and `pictureUrl?: string`.
    - `GraveField`'s constructor option `pictureTexture?: (url: string) => THREE.Texture`. The default is a `TextureLoader` texture cached per URL, with `colorSpace = THREE.SRGBColorSpace` as `FlagCanvas` does.
    - URL textures are disposed in `dispose()`.
    - `pictureUrl` builds the picture grave (ruling 12).
    - `flagUrl` replaces the country flag on `flag`-style graves.

- [ ] **Step 1: Write the failing tests**
  - `visibleMedia strips media from other teams only when hidden online`:
    - `ownTeamIndex 1, showOthers false` → team 0 has no `media`, team 1 keeps it, and the input is not mutated;
    - `ownTeamIndex null` → unchanged;
    - `showOthers true` → unchanged.
  - `a team flag image that fails to load swaps to the country flag`: fake `img`; fire `error` → `src` becomes the mini-flag data URL, set once only (no loop).
  - `MediaPrefs defaults to show and round-trips`.
  - `picture grave builds a post and board with the picture texture, disposed with the field`: inject `pictureTexture`; `userData.style === 'picture'`; `dispose()` disposes that texture once.
  - `planted flag uses the team flag url when set`: inject `pictureTexture`; the cloth material's `map` is the URL texture, and the injected `flagTexture` is not called.
  - `team panel and victory banner show the uploaded flag`: the `img.src` ends with `/api/library/assets/<id>`.
- [ ] **Step 2: Run** `npx vitest run tests/render/grave-field.test.ts tests/ui`. Expected: FAIL.
- [ ] **Step 3: Implement it, then wire it in `main.ts`:**
  - **Online:** `startOnlineMatch` applies `visibleMedia(init.config.teams, init.localTeamIndex, loadShowOthersMedia())` to the config before `applyMatchInit`.
  - **Graves:** the grave look passes `pictureUrl` and `flagUrl` from the team's media.
- [ ] **Step 4: Run** the same tests, then `npm test` and `npm run typecheck`. Expected: PASS; 0 errors.
- [ ] **Step 5: Commit:** `feat(teams): uploaded flags and picture graves in matches, with a hide-others filter`

### Task 5: Clips at match end

**Files:**
- Modify:
  - `src/audio/SoundEngine.ts`
  - `src/main.ts`: `sound.handleEvents`, and preloading at local and online match start
- Test: `tests/audio/sound-engine.test.ts`

**Interfaces:**
- **Consumes:** `TeamMedia`, `assetUrl` (Task 1); the filtered teams from Task 4.
- **Produces:**
  - `preloadClips(urls: string[]): void` fetches and decodes into a cache; failures are remembered as failed. It needs no user gesture: decoding works on a suspended context.
  - `playClip(url: string, delaySeconds = 0): boolean` returns false unless the clip is decoded.
  - `clipDuration(url: string): number | null`.
  - `previewClip(url: string): void` loads, then plays.
  - `handleEvents(events, teams?)` uses `media.victory` / `media.loser` clips per ruling 13.

- [ ] **Step 1: Write the failing tests** (mock AudioContext and a mock `fetch`)
  - `a clip that is not decoded yet falls back to the built-in sound`: the winner team has `media.victory`, and no preload has finished → `playVictorySound` is called.
  - `decoded clips play instead of built-ins, deduped by url`: after `await` of a preload, `MATCH_ENDED` starts a buffer source for the winner's clip at 0, and one for a shared loser clip only once.
  - `losers wait for a long winner clip`: a decoded 3 s winner clip → the first loser sound starts at 3.2 s (`toBeCloseTo`). A built-in winner → 1.6 s, as in 5a.
  - `a failed clip fetch is remembered and never retried in that session`.
- [ ] **Step 2: Run** `npx vitest run tests/audio/sound-engine.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement it.** In `main.ts`, call `sound.preloadClips` with the (filtered) teams' clip URLs at local and online match start.
- [ ] **Step 4: Run** the same file, then `npm test` and `npm run typecheck`. Expected: PASS; 0 errors.
- [ ] **Step 5: Commit:** `feat(teams): recorded or uploaded victory and loser clips at match end`

### Task 6: Setup screen: save, load, upload and record

**Files:**
- Create:
  - `src/ui/TeamLibraryMenu.ts`
  - `src/ui/TeamMediaControls.ts`
- Modify:
  - `src/ui/SetupOverlay.ts`
  - `src/main.ts`, for the `SetupOverlay` callbacks at about :2100
  - `src/style.css`
- Test: `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- **Consumes:**
  - `TeamLibrary` and the media prep (Task 3);
  - `teamFlagImg` and `assetUrl` (Tasks 1 and 4);
  - `sound.previewClip` (Task 5).
- **Produces:**
  - **`TeamLibraryMenu`:**
    - `buildTeamLibraryMenu(opts: { items: LibraryItem<SavedTeam>[]; onPick(id: string): void; onDelete?(id: string): void }): HTMLElement`
    - It renders a list where each row shows the flag, the name, "· by <savedBy>" and the ball count.
    - The two-click delete appears only when `onDelete` is given. Task 7 reuses the menu without delete.
  - **`TeamMediaControls`:** `buildTeamMediaControls(team: TeamConfig, deps: { canRecord: boolean; uploadPicture(file: File): Promise<string | null>; uploadClip(fileOrRecording: Blob): Promise<string | null>; record(): Promise<Blob | null>; onChange(): void }): HTMLElement`. It contains:
    - **Flag:** a thumbnail, Upload… and ×.
    - **Grave:** Upload picture… and ×.
    - **Win and Lose clips:** Upload… (`accept="audio/*"`), ● Rec (only when `canRecord`) and ×.
    - **A status line** for errors.
    - Every button has an `aria-label` naming the team, e.g. `Upload flag picture for <team>`, `Record loser clip for <team>`, `Remove grave picture for <team>`. File inputs stay hidden behind those buttons.
  - **`SetupOverlayCallbacks` gains:**
    - `teamLibrary?: { online(): boolean; list(): LibraryItem<SavedTeam>[]; save(team: SavedTeam, id?: string): Promise<{ ok: true; id: string } | { ok: false; error: string }>; remove(id: string): Promise<…> }`
    - `media?: { canRecord: boolean; uploadPicture…; uploadClip…; record… }`
    - `onPreviewTeamSound(kind, id, clipUrl?)`
- **Behaviour:**
  - **Team card buttons:** each card gets "📚 Load" and "💾 Save" when `teamLibrary.online()` is true.
  - **Loading a team:** Load opens the menu, and picking a team copies all `SavedTeam` fields into that card. The card remembers the library id in a `WeakMap<TeamConfig, string>`.
  - **Saving a team:** Save writes the card (ruling 7) and shows "Saved ✓" or the error on the card.
  - **Uploaded media in the pickers:**
    - The grave select gains an option with value `'uploaded'`, labelled "Uploaded picture", when `media.grave` is set. The Win and Lose selects gain `'uploaded'`, labelled "Uploaded clip". Choosing a built-in removes the media field.
    - ▶ on "Uploaded clip" calls `onPreviewTeamSound(kind, builtIn, assetUrl(clip))`.
  - **Output:** `getCurrentConfig()` carries `media` when it isn't empty.

- [ ] **Step 1: Write the failing tests.** Use a fake library and fake media deps.
  - `library controls are hidden when the library is offline`.
  - `loading a saved team fills the card, and Save overwrites that id`: `save` is called with the same id.
  - `saving a new card creates a team`: `save` is called with no id.
  - `uploading a grave picture sets media.grave and selects "Uploaded picture"`; picking `Wooden cross` clears it.
  - `config carries media`.
  - `loading an 8-ball team with 4 teams shows the cap note`.
  - `two-click delete in the library menu`.
- [ ] **Step 2: Run** `npx vitest run tests/ui/ui-overlays.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - **Wiring in `main.ts`:**
    - create one `TeamLibrary`, and `refresh()` it when setup opens, as is done for maps;
    - `uploadPicture` runs `preparePicture`, then `uploadAsset`;
    - `uploadClip` runs `prepareClip`, then `uploadAsset`;
    - `record` is `recordClip`.
  - **Error text** goes to the card's status line via `textContent`.
- [ ] **Step 4: Run** the same file, then `npm test` and `npm run typecheck`. Expected: PASS; 0 errors.
- [ ] **Step 5: Commit:** `feat(setup): save and load library teams, upload flag/grave pictures, upload or record clips`

### Task 7: Lobby: pick a saved team, hide others' media

**Files:**
- Modify:
  - `src/ui/LobbyOverlay.ts`
  - `src/main.ts`, for the lobby callbacks at about :2313
  - `src/style.css`
- Test: `tests/ui/lobby-overlay.test.ts`

**Interfaces:**
- **Consumes:**
  - `buildTeamLibraryMenu` (Task 6);
  - `teamFlagImg` and `MediaPrefs` (Task 4);
  - the `load_library_team` message (Task 1).
- **Produces:**
  - **`LobbyOverlayCallbacks` gains:**
    - `onLoadLibraryTeam(teamId: string): void`, which sends `{ type: 'load_library_team', teamId }`;
    - `teamLibraryItems?(): LibraryItem<SavedTeam>[]`.
  - **`LobbyOverlay.setShowOthersMedia(v: boolean)`** and the checkbox callback `onShowOthersMediaChange(v)`. `main.ts` saves the value with `saveShowOthersMedia`.
- **Behaviour:**
  - **Own human slot:** it gets "📚 Load saved team" when items exist; picking one sends the id.
  - **Fresh list:** `main.ts` calls `teamLibrary.refresh()` when the lobby opens and redraws the lobby when it resolves, so a LAN player who never opened setup still sees the saved teams.
  - **Media options:** the slot's selects show the `'uploaded'` option ("Uploaded picture" or "Uploaded clip") when the slot has that media, as in setup. Choosing a built-in sends the patch with that media field removed. `buildPatch` always includes `media`. ▶ on "Uploaded clip" calls `onPreviewTeamSound(kind, builtIn, assetUrl(clip))`, the same signature as setup.
  - **Other slots' identity line:** "Uploaded picture" and "Uploaded clip" replace the built-in labels where that slot has media (and media isn't hidden).
  - **Slot header flag:** every header uses `teamFlagImg`.
  - **Hiding other players' media:** when hiding is on, other slots are given `media: {}`, so their headers show the country flag. Their identity line shows the built-in labels.
  - **Checkbox:** "Show other players' pictures and sounds" sits in the room bar. It is checked by default and redraws the lobby at once.

- [ ] **Step 1: Write the failing tests**
  - `own slot can load a saved team`: the callback is called with the id.
  - `choosing a built-in grave removes the uploaded picture`: the patch `media` lacks `grave` and keeps the other fields.
  - `hide-others shows the country flag for other slots`: the other slot's header `img.src` is not the asset URL, while your own slot's is.
  - `the checkbox reports changes`.
- [ ] **Step 2: Run** `npx vitest run tests/ui/lobby-overlay.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run** the same file, then `npm test` and `npm run typecheck`. Expected: PASS; 0 errors.
- [ ] **Step 5: Commit:** `feat(lobby): pick a saved team by id, and hide other players' pictures and sounds`

### Task 8: In-browser check (controller-run)

The controller runs this with Playwright against a built server on port 8791 with a scratch `DATA_DIR`. It uses two origins (`localhost` and `127.0.0.1`), and launches Chromium with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`.

- [ ] **Local**
  - **Build and save a team** with:
    - an uploaded flag: a 3000×2000 PNG made in the page, which becomes ≤256 px on disk;
    - an uploaded grave picture;
    - an uploaded 6 s WAV victory clip, which becomes ≤3.05 s on disk;
    - a recorded loser clip, made on `localhost` with the fake microphone.
  - **Check the files** in `DATA_DIR/assets` and `DATA_DIR/teams`.
  - **Reload and load** the team into another card.
  - **Play** until a ball dies: the picture grave shows in a screenshot.
  - **Team panel and victory banner** show the uploaded flag, in screenshots.
  - **Match end:** no errors; the clip URLs were fetched (network log); and an init script that wraps `AudioBufferSourceNode.prototype.start` records starts whose buffer lasts about as long as the uploaded clips. No test-only code goes into the game.
- [ ] **Online**
  - **Pick the team:** B (on `127.0.0.1`) picks the saved team in the lobby, and A sees B's flag in the slot header.
  - **Hide others:** A unchecks "Show other players' pictures and sounds", and B's header shows the country flag. A's own team (loaded too) keeps its flag.
  - **LAN player tools:** B sees no ● Rec in setup (not a secure context) but can upload.
  - **Start:** A's team panel shows B's team with the country flag, and the server answers 200 for B's assets.
- [ ] **Failure cases**
  - Delete the team's flag file from `DATA_DIR/assets` and reload. The panel shows the country flag with no page errors.
  - POST a text file to `/api/library/assets` and get 415.
- [ ] **Bugs:** each defect found goes to a fix dispatch and re-review, with a ledger entry.
