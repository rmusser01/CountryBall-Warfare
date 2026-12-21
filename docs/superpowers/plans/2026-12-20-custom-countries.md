# Custom Countries (Piece 6) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players create their own country: a name, an uploaded flag painted on a sphere ball, one of the game's props, and their own quips. It is saved in the shared server library and can play on any team, locally and online.

**Architecture:**
- **Storage:** a custom country is a write-once library item (kind `countries`). Its nation id is `c_<libraryId>`.
- **Snapshots:** every config that uses one carries the full definition: `MatchConfig.customNations`, `RoomTeamSlotState.customNations` and `SavedTeam.customNations`. A running match or a saved team never depends on the library item still existing.
- **Lookup:** the sim resolves custom nations from its own config only, through `resolveNation`. The client's render and UI resolve them through a small registry that `getNationDef` falls back to.
- **Online:** a custom country enters a room only by id. The server copies it from its own library (`add_library_country`, `load_library_team`), the same pattern as Piece 5b's media.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3 (node env, hand-rolled DOM fakes), Node 24 `ws` server.

**Spec:** `docs/superpowers/specs/2026-12-17-readability-teams-radar-editor-design.md`, §4 Piece 6 (and §1 anti-goals, §2 constraints; Piece 4 library and Piece 5 uploads it builds on). Backlog TASK-4.

## Rulings (decisions this plan makes; the owner reviews them with the plan)
1. **Custom nation id:** `c_` + library id, matching `CUSTOM_NATION_RE = /^c_[A-Za-z0-9_-]{1,64}$/`. No built-in id starts with `c_`.
2. **Countries are write-once.**
   - A `PUT` to an id that exists, live or in trash, gets 409.
   - "Edit" in the UI saves a new country and deletes the old one.
   - Every id therefore names exactly one definition, so caches and snapshots can never disagree.
3. **Snapshots travel with the data.**
   - A saved team keeps the version of a country it was saved with.
   - Deleting a country never breaks a saved team or a running match.
4. **Lookups.**
   - The sim never reads a global: `MatchEngine` passes `config.customNations` into `resolveNation`, `pickQuip` and `ballNames`, so concurrent server rooms are independent.
   - The client registry (`registerCustomNations`) is filled from:
     - the country library;
     - saved-team loads;
     - `room_state`;
     - `match_init`.
5. **Shape and prop:** a custom country is always a sphere (capsule 1.2 / 2.4) with one of the 20 existing props, or none.
6. **Flag picture.**
   - The flag is required when a country is created.
   - It is prepared with the existing `preparePicture` (fits 256 px, PNG) and uploaded through the existing asset route.
   - On the ball it is stretched over the whole sphere texture, the way built-in flags wrap the ball.
   - The mini flag is the asset URL.
   - A missing, broken or hidden flag shows the plain grey placeholder (`drawFlagArt`'s default) and never blocks a match.
7. **Texture caches:** caches for custom nations key on `<nationId>|<flagId or ''>`. A flag hidden in one match and shown in the next never shares a texture.
8. **Quips.**
   - Up to 3 lines per category, each ≤ 60 characters, cleaned with `sanitizeDisplayName`.
   - A blank category uses the new `GENERIC_QUIPS[category]` (2–3 lines each), so the sim RNG stream never depends on blank versus filled.
9. **Name:** 1–14 characters (`MAX_BALL_NAME_LEN`), sanitised. Duplicate names are allowed.
10. **Online entry: new message `add_library_country {countryId}`.**
    - The server loads the country from its library and validates it.
    - It appends `c_<id>` to the player's own slot, together with a `''` name if `ballNames` is set, and stores the definition in `slot.customNations`.
    - **Errors:** `TEAM_FULL` (at the roster cap) and `COUNTRY_NOT_FOUND`.
    - **`update_team_roster`** may keep, remove or reorder custom ids already in the slot, but may not add new ones (`CUSTOM_NATION_NOT_ALLOWED`). The server prunes `customNations` to the ids still in use.
    - **`load_library_team`** copies the saved team's `customNations`.
11. **Slot changes:** when a slot changes hands (vacated, or claimed from empty) or changes kind:
    - its custom ids leave `nations`, along with their `ballNames` entries;
    - `customNations` is cleared;
    - if no nations remain, the slot gets its default nations.

    This extends the 5b media reset.
12. **"Show other players' pictures and sounds" off.**
    - **Online match:** countries used only by other teams lose their `flag` in the filtered view, so they show the placeholder.
    - **Lobby:** library country tiles show placeholders, the same as 5b's load menu.
    - Your own teams' countries always show.
13. **Creating a country (setup only).**
    - Setup's nation picker lists the library's countries after the 26 built-ins. Each tile has a ★ marker, and an × delete that arms for 3 s as "Delete?".
    - A "＋ New country" tile opens an inline editor with:
      - name;
      - flag upload;
      - prop picker with readable labels;
      - five quip boxes, one line per row;
      - Save and Cancel.
    - Saving adds the new country to the team whose picker is open, if that team isn't full.
    - **Without a server library:** the tile is disabled with the hint "Needs the game server's library".
    - **Lobby:** its picker shows the same library countries, for picking only.
14. **3D preview (the owner asked for it on 2026-12-20):** the editor shows a small, slowly turning 3D ball wearing the draft's uploaded flag and prop. Without WebGL, it falls back to the flag thumbnail.
15. **Fog:** nation ids and country definitions are public in configs, as built-in nations are today.
16. **Library limits.**
    - **`countries` body cap:** 4 KB.
    - **A country whose flag asset file is missing** is rejected with 400, since the flag is required.
    - **A team `PUT`** drops the `flag` from embedded `customNations` definitions whose asset is missing; the ball then shows the placeholder.
17. **Unknown or older data.**
    - Data from an older tab or server: a `room_state` or `match_init` without `customNations` counts as none.
    - A custom-syntax id with no definition resolves to a placeholder nation (name "Unknown", sphere, no prop, generic quips) instead of throwing. Built-in unknown ids such as `'atlantis'` still throw, as the tests pin.

## Global Constraints
- `src/sim` stays pure and deterministic. There is no module-global state for custom nations in the sim: the engine reads them from `config.customNations`.
- `ROSTER` stays the 26 canon nations. Tests pin its length and order.
- **The server is the authority.** A client can never bring a country definition into a room. Definitions enter only from the server's own library, through `add_library_country` or `load_library_team`. The server builds `MatchConfig.customNations` from slots.
- **Anti-goals:**
  - no fog leak beyond today's;
  - a custom country must never stall or crash a match, setup, the lobby or the victory screen;
  - nothing loses a player's work: the country editor keeps its fields when an upload or save fails.
- LAN http is not a secure context, so don't use `crypto.subtle` or `randomUUID`. Generate ids with time plus `Math.random`, like `generateMapId`.
- **Reuse, don't duplicate:**
  - `preparePicture`;
  - the asset upload (`TeamLibrary.uploadAsset` / `main.ts` `uploadAsset`);
  - `libraryRequest` / `libraryHttpError`;
  - `sanitizeDisplayName`;
  - `ASSET_ID_RE` / `assetUrl`;
  - the 5b re-check-after-await pattern in `handleLoadLibraryTeam`.
- Never start anything on port 8787 (the live LAN game). Check servers use 8791 with a scratch `DATA_DIR`.

## Review Focus
1. **Hostile or oversized country JSON** (a 500-character name, 1000 quips, control characters, an unknown prop, a non-asset flag, extra keys): the server rejects or cleans it, and the client re-validates. Owned by Task 2 parser tests and Task 3 route tests.
2. **A config or saved team that names a custom id with no definition:** the placeholder ball appears with no crash in setup chips, lobby chips, `CountryballMesh`, `EndOverlay` and the team panel. Owned by Task 1 (`resolveNation` placeholder) and Tasks 4, 6 and 7 render tests.
3. **The same country on your team and an opponent's, with hiding on:** your balls show the flag, and hiding never blanks your own. Owned by Task 4 `visibleCustomNations` tests.
4. **A country deleted after it was saved into a team:** the team still loads and plays with its snapshot. Owned by Task 3 (server copy) and the Task 8 browser check.
5. **`add_library_country` racing a slot change during the library read:** the country lands only on the slot that asked, or nowhere. Owned by Task 3 race test.

---

### Task 1: Custom nations in the sim (pure)

**Files:**
- Modify: `src/sim/game/Types.ts`: `CustomCountry` and `MatchConfig.customNations`.
- Modify: `src/sim/game/Roster.ts`: `GENERIC_QUIPS`, the id helpers, `resolveNation`, the registry, and the `pickQuip` / `ballNames` params.
- Modify: `src/sim/game/MatchEngine.ts` at about :621, :625 and :4372.
- Test: `tests/sim/custom-nations.test.ts` (new).

**Interfaces (produces):**
- `interface CustomCountry { name: string; flag?: string; accessory: AccessoryId; quips: Partial<Record<QuipCategory, string[]>> }`, in `Types.ts`.
- `MatchConfig.customNations?: Record<string, CustomCountry>`.
- From `Roster.ts`:
  - `CUSTOM_NATION_RE`;
  - `isCustomNationId(id: string): boolean`;
  - `customNationId(libraryId: string): string`, which returns `'c_' + libraryId`;
  - `GENERIC_QUIPS: Record<QuipCategory, readonly string[]>`;
  - `resolveNation(id: string, custom?: Readonly<Record<string, CustomCountry>>): NationDef`;
  - `registerCustomNations(defs: Readonly<Record<string, CustomCountry>>): void`;
  - `getNationDef(id)`, which becomes `resolveNation(id, registry)`;
  - `pickQuip(nationId, category, rng, custom?)`;
  - `ballNames(nationIds, names?, custom?)`.

- [ ] **Step 1: Write the failing tests** in `tests/sim/custom-nations.test.ts`. Use `const atl: CustomCountry = { name: 'Atlantis', flag: 'a'.repeat(64) + '.png', accessory: 'fez', quips: { fire: ['Glub!'] } }`.
  - `resolveNation('c_atl', { c_atl: atl })` returns:
    - `name 'Atlantis'`;
    - `shape 'sphere'`;
    - `accessory 'fez'`;
    - `capsuleRadius 1.2` and `capsuleHeight 2.4`;
    - `quips.fire` equal to `['Glub!']`;
    - `quips.hurt` equal to `GENERIC_QUIPS.hurt`.
  - `resolveNation('poland')` returns the built-in definition.
  - `resolveNation('c_missing', {})` returns `{ name: 'Unknown', shape: 'sphere', accessory: 'none' }`, with generic quips.
  - `expect(() => resolveNation('atlantis')).toThrow()`.
  - `expect(ROSTER).toHaveLength(26)`.
  - `ballNames(['c_atl', 'c_atl'], undefined, { c_atl: atl })` returns `['Atlantis', 'Atlantis 2']`.
  - **Blank categories:** `pickQuip('c_atl', 'hurt', rng, { c_atl: atl })` returns one of `GENERIC_QUIPS.hurt`, and consumes exactly one `rng()` call. Use a counting rng.
  - **Registry:** after `registerCustomNations({ c_atl: atl })`, `getNationDef('c_atl').name === 'Atlantis'`. Reset it with `registerCustomNations({})` in `afterEach`.
  - **Engine:**
    - A `MatchEngine` whose config has `teams[0].nations = ['c_atl', 'poland']` and `customNations: { c_atl: atl }` constructs without throwing.
    - Its first unit has `nationId 'c_atl'` and `name 'Atlantis'`.
    - An engine with the same config but **no** registry entries behaves the same, which proves the engine reads its config rather than the registry.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/sim/custom-nations.test.ts`. They should FAIL, because the exports are missing.
- [ ] **Step 3: Implement.**
  - **`GENERIC_QUIPS`:** two or three short, original, family-friendly lines per category, in the game's comic tone.
  - **`resolveNation` order:** built-in, then `custom[id]` turned into a `NationDef` with generic quips filling blank or empty categories, then the placeholder for custom-syntax ids. Anything else throws `Unknown nation ID`.
  - **Registry:** a module-level `Map` used only by `getNationDef`. Add a `// ponytail:` comment saying that it is client-only and that the sim must pass its config instead.
  - **`MatchEngine`:** pass `this.config.customNations ?? {}` at the three call sites. It must never fall back to the registry.
  - **Missing `custom` map:** when `pickQuip` and `ballNames` are called with no `custom` map, they fall back to `getNationDef`, which is the client registry. Only client UI calls them that way.
- [ ] **Step 4: Run the tests.** Run the file, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(countries): custom nations resolved from the match config in the sim`.

### Task 2: Country format, saved teams and protocol

**Files:**
- Create: `src/net/CountryLibraryFormat.ts`.
- Modify:
  - `src/net/TeamLibraryFormat.ts`: `SavedTeam.customNations` and `parseSavedTeam`.
  - `src/net/Protocol.ts`:
    - `RoomTeamSlotState.customNations`;
    - the `update_team_roster` nation check;
    - a new `add_library_country` message;
    - three new error codes;
    - `validateRoomState`;
    - `validateMatchConfig`.
- Test:
  - `tests/net/country-library-format.test.ts` (new);
  - `tests/net/team-library-format.test.ts`;
  - `tests/net/protocol.test.ts`.

**Interfaces:**
- Consumes `CustomCountry`, `CUSTOM_NATION_RE` and `isCustomNationId` from Task 1.
- Produces:
  - `MAX_COUNTRY_BODY_BYTES = 4096`;
  - `MAX_QUIPS_PER_CATEGORY = 3`;
  - `MAX_QUIP_LEN = 60`;
  - `ACCESSORY_IDS: readonly AccessoryId[]`, all 21 including `'none'`, exported from `CountryLibraryFormat.ts`;
  - `parseCustomCountry(raw: unknown, opts?: { requireFlag?: boolean }): { ok: true; country: CustomCountry } | { ok: false; error: string }`;
  - `cleanCustomNations(raw: unknown, usedIds?: readonly string[]): Record<string, CustomCountry>`. This is lenient: it drops invalid keys and entries, and drops ids not in `usedIds` when that is given.
  - `SavedTeam.customNations?: Record<string, CustomCountry>`;
  - `RoomTeamSlotState.customNations: Record<string, CustomCountry>`, which is required;
  - message `{ type: 'add_library_country'; countryId: string }`;
  - error codes `'COUNTRY_NOT_FOUND' | 'TEAM_FULL' | 'CUSTOM_NATION_NOT_ALLOWED'`.

- [ ] **Step 1: Write the failing tests.**
  - **`parseCustomCountry`:**
    - **Name:** trimmed, control characters stripped, and cut to 14 characters. An empty name gives `ok: false`.
    - **Accessory:** an unknown value gives `ok: false`.
    - **Flag:**
      - With `requireFlag`, a missing flag gives `ok: false`.
      - A flag that is not a `.png` asset id, such as `'x.wav'` or `'../a.png'`, gives `ok: false`.
      - Without `requireFlag`, a missing flag gives `ok: true` with `flag` undefined.
    - **Quips:** more than 3 lines in a category are cut to 3. A line over 60 characters is cut to 60. Blank lines are dropped. Unknown categories are dropped. Non-string lines are dropped.
    - **Extra keys** are dropped.
  - **`cleanCustomNations`:**
    - With `{ c_ok: valid, bad: valid, c_x: { name: '' } }`, only `c_ok` is kept.
    - `usedIds: []` empties the result.
  - **`parseSavedTeam`:**
    - It accepts `nations: ['c_ok', 'poland']` when `customNations.c_ok` is valid.
    - It rejects `['c_missing']` that has no definition.
    - It drops definitions for ids the team doesn't use.
    - Built-in-only teams parse exactly as before.
  - **Protocol:**
    - `update_team_roster` with `nations: ['c_abc', 'poland']` passes validation. Whether it's allowed is the server's decision, in Task 3.
    - `['atlantis']` still fails, and so does `['c_']`.
    - `add_library_country` with a valid id passes, and fails with `'../x'`.
    - A `room_state` slot missing `customNations` validates with `{}`.
    - A `match_init` config with a dirty `customNations` is cleaned.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/net`. They should FAIL.
- [ ] **Step 3: Implement.**
  - **Name cleaning:** use `sanitizeDisplayName(raw, '', MAX_BALL_NAME_LEN)`.
  - **Quip lines:** use `sanitizeDisplayName(line, '', MAX_QUIP_LEN)`.
  - **Flag check:** `ASSET_ID_RE` plus `.png`.
  - **`validateRoomState` and `validateMatchConfig`:** use `cleanCustomNations` with the slot's or teams' nations as `usedIds`, never rejecting the whole message.
  - **Fixtures:** add `customNations: {}` to every `RoomTeamSlotState` fixture and default so typecheck passes.
- [ ] **Step 4: Run the tests.** Run `npx vitest run tests/net`, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(countries): country format, custom nations in saved teams and protocol`.

### Task 3: Server library kind and room handling

**Files:**
- Modify:
  - `server/Library.ts`:
    - kind `countries`;
    - `MAX_BODY`;
    - write-once;
    - the flag-asset check;
    - dropping missing flags in teams' `customNations`.
  - `server/GameRoom.ts`:
    - option `loadLibraryCountry`;
    - `handleAddLibraryCountry`;
    - the roster gate and prune;
    - `load_library_team` copying;
    - slot resets;
    - room-state payload;
    - match config.
  - `server/RoomManager.ts`: pass the option through.
  - `server/index.ts`: `loadValidCountry` and its wiring.
- Test:
  - `tests/server/library.test.ts`;
  - `tests/server/game-room-guards.test.ts` (or a new `tests/server/game-room-countries.test.ts`).

**Interfaces:**
- Consumes Tasks 1–2.
- Produces:
  - `GameRoomOptions.loadLibraryCountry?: (id: string) => Promise<CustomCountry | null>`;
  - the same option on `RoomManager`;
  - `loadValidCountry(library, id)` exported from `server/index.ts`, mirroring `loadValidTeam`.

- [ ] **Step 1: Write the failing tests.**
  - **Library:**
    - `PUT /api/library/countries/<id>` with a valid body whose flag asset exists gives 200.
    - The same id again gives 409.
    - After `DELETE`, the same id still gives 409, because it is in trash.
    - A flag whose asset file is missing gives 400.
    - A body over 4 KB gives 413, or the existing too-large status.
    - `GET /api/library/countries` lists the country.
    - A team `PUT` whose `customNations` definition points at a missing flag is stored with that `flag` removed.
  - **`loadValidCountry`:** returns null for a malformed stored file and the parsed country for a good one.
  - **Room:**
    - `add_library_country` on your own human slot appends `c_<id>` and stores the definition. The next `room_state` carries it.
    - At the cap it sends `TEAM_FULL`.
    - An unknown id sends `COUNTRY_NOT_FOUND`.
    - **Race:** the player switches slots during the loader's await, so the country lands nowhere.
    - `update_team_roster` adding `c_new` that isn't in the slot sends `CUSTOM_NATION_NOT_ALLOWED`, and the slot is unchanged. Removing or reordering existing custom ids works and prunes `customNations`.
    - `load_library_team` with a saved team using `c_ok` copies its definition into the slot.
    - **Slot changes:**
      - When a slot's owner leaves, its custom ids and their names are removed and `customNations` is `{}`.
      - If only custom nations were left, the slot falls back to its default nations.
      - Kind changes behave the same.
    - **Match start:** with two slots using `c_ok` and `c_b`, `MatchConfig.customNations` has exactly those two keys, and the server engine constructs.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/server`. They should FAIL.
- [ ] **Step 3: Implement**, following `handleLoadLibraryTeam` for the await and re-check: lobby status, not closed, same owner, same slot object, human. The roster cap is `teamSizeCap(teamCount)` from `TeamRules`. Put the slot reset in one helper used at the four existing media-reset sites.
- [ ] **Step 4: Run the tests.** Run `npx vitest run tests/server`, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(countries): countries library kind and copy-by-id into rooms`.

### Task 4: Flags on balls, graves and mini flags; hiding others' flags

**Files:**
- Modify:
  - `src/render/FlagCanvas.ts`: the custom path in the sphere, flat, mini and palette getters, and the cache key.
  - `src/render/CountryballMesh.ts`, only if needed: custom ids must not hit id-specific branches.
  - `src/ui/teamMedia.ts`: `visibleCustomNations`.
  - `src/main.ts`: apply `visibleCustomNations` alongside `visibleMedia` in `startOnlineMatch`.
- Test:
  - `tests/render/countryball-render.test.ts`;
  - `tests/render/flag-canvas-custom.test.ts` (new, if cleaner);
  - `tests/ui/team-media.test.ts`.

**Interfaces:**
- Consumes the Task 1 registry and `assetUrl`.
- Produces `visibleCustomNations(teams: readonly TeamConfig[], custom: Record<string, CustomCountry> | undefined, ownTeamIndex: number | null, showOthers: boolean): Record<string, CustomCountry> | undefined`. When `showOthers` is false, ids not used by your own team lose `flag`. When `ownTeamIndex` is null, or `showOthers` is true, the input is returned unchanged.

- [ ] **Step 1: Write the failing tests.** Register `c_atl` with a flag before each.
  - **Getters:** `getSphereFlagTexture('c_atl')`, `getFlatFlagTexture('c_atl')` and `getFlagPalette('c_atl')` don't throw in node, where there is no `Image`.
    - `getMiniFlagDataUrl('c_atl')` returns `assetUrl(flag)`.
    - With the flag removed (registered again without `flag`), the mini URL is a `data:` URL and the sphere texture is a different object from the flagged one, so the cache key includes the flag.
    - `'c_missing'` doesn't throw: it gets the placeholder.
  - **Mesh:** `new CountryballMesh('c_atl', '#e63946')` builds a sphere with the fez prop and disposes cleanly. `new CountryballMesh('c_missing', ...)` doesn't throw.
  - **`visibleCustomNations`:**
    - Teams `[['c_a'], ['c_b', 'c_a']]`, with own team 0 and hiding on, give `c_a` with its flag and `c_b` without.
    - With own team 1, which uses both `c_b` and `c_a`, both keep their flags.
    - With hiding off, the input is unchanged.
- [ ] **Step 2: Run the tests.** Run the files. They should FAIL.
- [ ] **Step 3: Implement.**
  - **Flag images:** in the browser, load the flag with `new Image()` (`crossOrigin` not needed; same origin). Draw the grey placeholder first. On load, draw the picture stretched to the full canvas and set `texture.needsUpdate = true`. On error, keep the placeholder.
  - **Guard:** use `typeof Image !== 'undefined'` so node tests skip loading.
  - **Box materials:** custom ids never use `getBoxFlagMaterials`.
- [ ] **Step 4: Run the tests.** Run the files, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(countries): uploaded flags on custom balls, graves and mini flags, hidden on request`.

### Task 5: Client country library and wiring

**Files:**
- Create: `src/storage/CountryLibrary.ts`.
- Modify: `src/main.ts`:
  - one `CountryLibrary`;
  - refresh it alongside the team library;
  - register custom nations at each entry point;
  - add `customNations` to the local match config;
  - embed `customNations` when saving a team;
  - the lobby's `onAddLibraryCountry`, which sends `add_library_country`.
- Test: `tests/storage/country-library.test.ts` (new).

**Interfaces:**
- Consumes Tasks 1–3 and `libraryRequest` / `libraryHttpError` from `MapLibrary.ts`.
- Produces a `CountryLibrary` class with a constructor taking `{ savedBy: () => string; fetchFn?: typeof fetch }`, like `TeamLibrary`, and these members:
  - `refresh(): Promise<void>`. It registers every listed country as `c_<id>`.
  - `online: boolean`;
  - `list(): { id: string; nationId: string; country: CustomCountry }[]`, valid only, newest first;
  - `save(country: CustomCountry): Promise<{ ok: true; id: string } | { ok: false; error: string }>`. It always uses a new id, `country_<time36>_<seq>_<rand>`.
  - `remove(id: string): Promise<{ ok: boolean }>`;
  - `customNationsFor(nationIds: readonly string[]): Record<string, CustomCountry>`, which reads from the registry.

- [ ] **Step 1: Write the failing tests** with a fake fetch.
  - **`refresh` and `list`:** `refresh` then `list` returns only valid countries, newest first, and `getNationDef('c_<id>')` resolves afterwards.
  - **`save`:** it PUTs to `/api/library/countries/country_…` with the cleaned body. Two saves use two different ids.
  - **`remove`:** it DELETEs.
  - **Offline:** a failed `refresh` leaves `list()` empty and `online` false.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/storage/country-library.test.ts`. They should FAIL.
- [ ] **Step 3: Implement**, then wire `main.ts`. Register custom nations:
  - from `room_state` slots, before the lobby renders;
  - from the filtered `match_init` config, before `applyMatchInit`;
  - from a saved team's `customNations` when it is loaded in setup.

  `startLocalMatch` sets `config.customNations = countryLibrary.customNationsFor(allNations)`, and so does saving a team from setup.
- [ ] **Step 4: Run the tests.** Run the file, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(countries): country library client and custom-nation wiring`.

### Task 6: Setup: country tiles and the country editor

**Files:**
- Create: `src/ui/CountryEditor.ts`.
- Modify:
  - `src/ui/SetupOverlay.ts`: custom tiles, the "＋ New country" tile, and delete;
  - `src/main.ts`: adapter for the setup dependency;
  - `src/style.css` (or the setup stylesheet in use): editor and tile styles in the existing toy-box kit.
- Test:
  - `tests/ui/country-editor.test.ts` (new);
  - `tests/ui/setup-overlay*.test.ts`.

**Interfaces:**
- Consumes the Task 5 `CountryLibrary`, through an adapter like 5b's `teamLibrary` dependency, and the existing `uploadPicture` dependency.
- Produces:
  - `buildCountryEditor(deps: { uploadPicture: (f: File) => Promise<string>; save: (c: CustomCountry) => Promise<{ ok: true; id: string } | { ok: false; error: string }>; onDone: (savedId: string | null) => void }): HTMLElement`;
  - `ACCESSORY_LABELS: Record<AccessoryId, string>`, readable names such as `tophat_monocle` → "Top hat & monocle" and `none` → "No prop";
  - a new setup callback, `countryLibrary?: { online(): boolean; list(): …; save(c): …; remove(id): … }`.

- [ ] **Step 1: Write the failing tests.**
  - **Editor:**
    - Save is disabled until the name is non-blank and a flag has uploaded.
    - Uploading calls `uploadPicture` and shows a thumbnail (`.country-flag-thumb`) whose `src` is `assetUrl(id)`.
    - The prop `<select>` lists 21 options with readable labels.
    - The quip boxes are labelled Fire, Hurt, Drown, Victory and Crate, and their placeholders show the generic lines.
    - Saving sends a cleaned `CustomCountry` with quips split by line, blank lines dropped.
    - A failed save keeps every field and shows the error in `.country-editor-status`.
    - Cancel calls `onDone(null)`.
  - **Setup:**
    - With two library countries, the picker shows 26 + 2 tiles plus a "＋ New country" tile.
    - Clicking a custom tile adds `c_<id>` to the team.
    - The chip shows the custom name and the asset flag.
    - The × delete arms for 3 s as "Delete?" with `aria-label` `Confirm delete country <name>`, and a second click calls `remove`.
    - **Offline:** the New country tile is disabled with the title `Needs the game server's library`.
    - **After saving:** the country appears and is added to the open team when it isn't full.
- [ ] **Step 2: Run the tests.** Run the files. They should FAIL.
- [ ] **Step 3: Implement.** Use the existing button, input and select classes and the toy-box styles. Every control needs an accessible name. Keep the editor's state while the setup re-renders, using a `WeakMap` keyed by team as 5b's `mediaJobs` does.
- [ ] **Step 4: Run the tests.** Run the files, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(setup): create, pick and delete custom countries`.

### Task 7: Country editor 3D preview

**Files:**
- Create: `src/render/CountryPreview.ts`.
- Modify:
  - `src/ui/CountryEditor.ts`: the preview slot and update calls;
  - `src/main.ts`: pass the real preview factory;
  - the stylesheet: preview size.
- Test: `tests/ui/country-editor.test.ts`.

**Interfaces:**
- Consumes the Task 1 registry, the Task 4 custom flag textures, `CountryballMesh`, and the Task 6 `buildCountryEditor`.
- Produces:
  - `interface CountryPreview { readonly element: HTMLElement; update(draft: { flag?: string; accessory: AccessoryId }): void; dispose(): void }`;
  - `createCountryPreview(): CountryPreview | null`. It returns null when WebGL is unavailable.
  - `buildCountryEditor` deps gain an optional `createPreview?: () => CountryPreview | null`.

- [ ] **Step 1: Write the failing tests** with a fake preview `{ element, update: vi.fn(), dispose: vi.fn() }`:
  - The editor mounts `preview.element` in `.country-preview`.
  - `update` is called with `{ accessory: 'none' }` on open, again with the new flag after an upload, and again with the new accessory when the prop changes.
  - Save, Cancel and removing the editor all call `dispose` exactly once.
  - **Fallback:** when `createPreview` returns null or is absent, no `.country-preview` exists and the flag thumbnail still works.
- [ ] **Step 2: Run the tests.** Run `npx vitest run tests/ui/country-editor.test.ts`. They should FAIL.
- [ ] **Step 3: Implement `createCountryPreview`.**
  - **Renderer:** a 160×160 `WebGLRenderer` (`alpha: true`, `antialias: true`), a small scene with ambient and directional light, and a camera framing a ball of radius 1.2. Return null if the renderer can't be created.
  - **`update`:** register the draft as `c__draft` (`{ name: 'Preview', flag, accessory, quips: {} }`), dispose any previous mesh, and build `new CountryballMesh('c__draft', '#ffffff')`. The cache key includes the flag id, so each new upload shows.
  - **Animation:** a `requestAnimationFrame` loop turns the ball slowly, about 0.6 rad/s.
  - **`dispose`:**
    - stop the loop;
    - dispose the mesh;
    - call `renderer.dispose()` and `renderer.forceContextLoss()`;
    - remove the canvas;
    - unregister `c__draft`.
  - **Editor:** wire `buildCountryEditor` to call `update` on open, after each upload and on each prop change, and to call `dispose` on Save and Cancel and when the editor is removed.
- [ ] **Step 4: Run the tests.** Run the file, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(countries): live 3D preview of the ball in the country editor`.

### Task 8: Lobby: pick library countries

**Files:**
- Modify:
  - `src/ui/LobbyOverlay.ts`: custom tiles in the picker, the `onAddLibraryCountry` callback, custom chips, and placeholder flags while hiding is on;
  - `src/main.ts`: send `add_library_country`.
- Test: `tests/ui/lobby-overlay.test.ts`.

**Interfaces:**
- Consumes the Task 5 `CountryLibrary` (list) and the Task 2 message.
- Produces `LobbyCallbacks.onAddLibraryCountry?: (countryId: string) => void`.

- [ ] **Step 1: Write the failing tests.**
  - **Picker:** your own slot's picker shows the library countries after the built-ins, and clicking one calls `onAddLibraryCountry(id)`. It does not call `onUpdateTeamRoster`.
  - **Chips:** a slot holding `c_x`, with its definition in `customNations`, renders the custom name chip.
  - **Hiding on:** library tiles use the placeholder flag rather than the asset URL, and other slots' custom chips use the placeholder.
  - **Missing definition:** a slot naming `c_missing` with no definition renders an "Unknown" chip without throwing.
- [ ] **Step 2: Run the tests.** Run the file. They should FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Run the file, then `npm run typecheck && npm test`. Everything should PASS.
- [ ] **Step 5: Commit** with the message `feat(lobby): add saved countries to your slot by id`.

### Task 9: Controller-run browser check

The controller runs this itself; it is not dispatched. Run `npm run build`, then start `PORT=8791 HOST=127.0.0.1 DATA_DIR=<scratch> node dist-server/index.js`. Use headless Playwright, with `lan.test` mapped to 127.0.0.1 for a second, insecure-origin player.

- [ ] **Local:**
  1. Create a country: name, flag PNG, prop "Fez", and a fire quip.
  2. Expected: the 3D preview shows the ball with the uploaded flag and fez. The country appears as a tile and is added to the open team.
  3. Start a match.
  4. Expected: a screenshot shows the ball wearing the uploaded flag and the fez. When it fires, the bubble shows the custom fire line (or a generic one if the category was blank).
- [ ] **Saved team:**
  1. Save the team.
  2. Delete the country.
  3. Load the team.
  4. Expected: it still plays with the flag.
- [ ] **Online:**
  1. Expected: A adds the library country to its slot from the lobby, and B sees the custom chip.
  2. Turn hiding on for B and start.
  3. Expected: B sees A's custom ball with the placeholder flag, while A sees its own flag.
- [ ] **Failure cases:**
  - Expected: a country `PUT` whose flag file is missing gets 400.
  - Expected: a repeat `PUT` to the same id gets 409.
  - Expected: a saved team hand-edited to name `c_missing` with no definition is left out of the list, because `parseSavedTeam` refuses it, and there are no page errors.
- [ ] Stop the check server by its id.
