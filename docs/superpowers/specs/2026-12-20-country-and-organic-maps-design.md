# Organic Non-Circular Terrains & Mix-and-Match Country Maps — Design Spec

**Date:** 2026-12-20
**Status:** Draft (Pending User Approval)
**Related Backlog:** `TASK-17` (New generated terrain kinds)

---

## 1. Overview & Goals

All four legacy procedural presets (`archipelago`, `twin_peaks`, `atoll`, `fortress_mesa`) in `src/sim/voxel/IslandGenerator.ts` are constructed from radial `Math.hypot(dx, dz)` circles, rings, and cones. This design replaces them entirely with:

1. **Five non-circular organic procedural landforms** built with 2D domain warping, ridged multifractal spines, curved channel polylines, and fractured mesas.
2. **Country-shaped voxel maps** covering **all 25 real nations** in `src/sim/game/Roster.ts` (excluding meme-only `reichtangle`), playable either as a **Single Country** or as a **Multi-Country Mix (2–4 countries)** laid out as **Islands** (separated across artillery-friendly straits) or **Joined** (welded into a single mashup landmass), including a **Match Team Countries** option with team homeland spawns.
3. **Geography-inspired topography & suggested biomes** layered with seeded procedural hills, valleys, and subsurface caves so the same country replays freshly across seeds while keeping its signature silhouette and landmarks.
4. **Full surface integration** across Local Match Setup (with live 3D preview), Online Multiplayer Lobby (zero-upload deterministic client/server sync), and the Level Editor procedural template generator (with full `Ctrl+Z` undo).

### Non-Negotiable Codebase Invariants
- `src/sim/` stays **100% pure TypeScript** (zero `three`, `ws`, Node, DOM, or `src/net` imports).
- `generateIsland` stays **100% deterministic** across server and clients, enforces `y = 0` `BEDROCK`, keeps outer `borderMargin` strictly submerged below `waterLevel`, guarantees ≥ 12 valid dry spawns via `SpawnValidator` across Small (`128×64×128`), Medium (`192×72×192`), and Large (`256×80×256`), and finishes Large `256×80×256` generation well under `400ms` (target `< 40ms`).
- All UI overlays use **`.textContent`-only DOM** (zero untrusted `innerHTML`) and stay compatible with the minimal Node fake-DOM test harness in `tests/ui/`.
- Saved custom maps (`CustomMapData`) store RLE voxels rather than preset strings, so replacing the 4 legacy preset IDs breaks zero saved custom maps.

---

## 2. Core Data Model, Preset Taxonomy & Wire Contract

### 2.1 Preset & Country Types (`src/sim/game/Types.ts`)

```ts
export type ProceduralPreset =
  | 'shattered_archipelago'
  | 'fjord_strait'
  | 'alpine_ridge'
  | 'canyon_mesa'
  | 'peninsula_bay';

export type IslandPreset = ProceduralPreset | 'country';

export const PROCEDURAL_PRESETS: readonly ProceduralPreset[] = [
  'shattered_archipelago',
  'fjord_strait',
  'alpine_ridge',
  'canyon_mesa',
  'peninsula_bay',
] as const;

export const DEFAULT_ISLAND_PRESET: IslandPreset = 'shattered_archipelago';

export const COUNTRY_MAP_IDS = [
  'poland', 'usa', 'uk', 'france', 'germany', 'russia', 'japan', 'italy',
  'brazil', 'canada', 'sweden', 'ukraine', 'israel', 'kazakhstan', 'nepal',
  'spain', 'mexico', 'netherlands', 'switzerland', 'greece', 'turkey',
  'egypt', 'india', 'australia', 'south_korea',
] as const;

export type CountryMapId = (typeof COUNTRY_MAP_IDS)[number];

export type CountryMapLayout = 'single' | 'islands' | 'joined';

export interface CountryMapConfig {
  /** 'single' = 1 full-size country; 'islands' = 2–4 separated across straits; 'joined' = 2–4 welded into one landmass. */
  layout: CountryMapLayout;
  /** Explicit country list (1 for 'single', 2–4 for 'islands'/'joined'). Duplicates allowed (e.g., mirror islands). */
  countries: CountryMapId[];
  /** When true (only valid for 'islands' | 'joined'), auto-derives 2–4 countries from participating teams' rosters. */
  useTeamCountries?: boolean;
}

/** Concrete, resolved form passed into generateIsland and MatchTerrainInit (never ambiguous). */
export interface ResolvedCountryMap {
  layout: CountryMapLayout;
  countries: CountryMapId[];
}
```

`DEFAULT_ISLAND_PRESET` is imported as the single default across `SetupOverlay`, `LobbyOverlay`, `GameRoom`, `RemoteMatchView`, `EditorSession`, and `main.ts`.

### 2.2 Deterministic Resolution (`resolveCountryMap`)
Implemented as a pure function in `src/sim/voxel/CountryShapes.ts`:

```ts
export function resolveCountryMap(
  countryMap: CountryMapConfig | undefined,
  teams: ReadonlyArray<{ nations: readonly string[] }>,
  seed: string,
): ResolvedCountryMap
```

Rules:
1. If `countryMap` is `undefined`: deterministically pick 1 country from `COUNTRY_MAP_IDS` using `createRng(seed)` with `layout: 'single'`.
2. If `countryMap.layout === 'single'`: use `[countryMap.countries[0]]` if valid, otherwise fall back to 1 seeded country from `COUNTRY_MAP_IDS`.
3. If `countryMap.useTeamCountries === true` (and `layout === 'islands' | 'joined'`):
   - Clamp team slice to `2..4` (if `teams.length < 2`, pad to 2 using seeded fallback).
   - Iterate teams in order (`0..N-1`). Each team claims the **first** valid `CountryMapId` in `team.nations` not yet claimed by an earlier team.
   - If all valid countries in a team's roster are already claimed, allow claiming its first valid `CountryMapId` (supports mirror teams like Poland vs Poland).
   - If a team contains *only* non-country meme nations (e.g., `reichtangle`), deterministically pick an unused `CountryMapId` using `createRng(\`${seed}:team-country:${teamIndex}\`)`.
4. Otherwise (`!useTeamCountries`, `'islands' | 'joined'`): filter valid `CountryMapId`s, slice to max 4, and if fewer than 2 remain, deterministically pad to 2 from `COUNTRY_MAP_IDS` via `seed`.
5. Duplicates in `countries[]` (e.g., `['poland', 'poland']`) are explicitly supported everywhere; each array entry is treated as an independent placed country slot (`slotIndex = 0..countries.length - 1`).

### 2.3 Single Source of Truth in `MatchEngine` & Multiplayer Sync
- `MatchConfig`, `RoomConfigPatch`, `RoomConfigSummary`, and `PreviewParams` gain optional `countryMap?: CountryMapConfig`.
- `MatchTerrainInit` (`kind: 'procedural'`) gains optional `countryMap?: ResolvedCountryMap`.
- **`MatchEngine` owns resolution (including local `existingGrid` handoff):** When `config.preset === 'country'`, `MatchEngine` always computes `readonly resolvedCountryMap: ResolvedCountryMap | null` via `resolveCountryMap(config.countryMap, config.teams, config.seed)`. When `main.ts` reuses a pre-built preview grid for a local match, it caches `previewCountryOwnerMask` alongside `previewGrid`, validates `canReusePreview` against the **resolved** country map key (`layout + countries.join(',')`) in addition to `seed/preset/biome/mapSize`, and passes `existingOwnerMask` into `MatchEngine` so Homeland Spawns work identically in local matches and online server matches.
- **`GameRoom` zero-drift broadcast:** `GameRoom.startMatch()` instantiates `new MatchEngine(matchConfig)` and copies `this.engine.resolvedCountryMap` straight into `terrainInit.countryMap` (when `preset === 'country'`). Both initial start and `rematch` guarantee bit-for-bit identical `VoxelGrid` generation on server and every connected client with **zero terrain upload** (~80 bytes of JSON).
- **`GameRoom` guards & cloning:**
  - `handleUpdateConfig`: `patch.countryMap` is applied **only** inside `if (this.customMapSummary === null)` (preserving the custom-map lock invariant).
  - If `patch.preset === 'country'` arrives when `this.configSummary.countryMap` is unset, `GameRoom` auto-initializes `{ layout: 'single', countries: ['italy'] }`. Switching away from `'country'` to a procedural preset preserves `this.configSummary.countryMap` in memory so switching back restores the user's previous selection.
  - `buildRoomStatePayload()` deep-clones `countryMap` and `countryMap.countries.slice()` so room snapshots never alias mutable state.
- **Strict Protocol Validation (`src/net/Protocol.ts`):**
  - `VALID_PRESETS` contains the 5 `PROCEDURAL_PRESETS` + `'country'`.
  - `VALID_COUNTRY_MAP_IDS = new Set<string>(COUNTRY_MAP_IDS)`.
  - `validateCountryMapConfig(raw)` enforces:
    - `layout` in `'single' | 'islands' | 'joined'`.
    - `layout === 'single'` ⇒ `useTeamCountries` must be falsy and `countries.length === 1`, with a valid `CountryMapId`.
    - `layout === 'islands' | 'joined'` ⇒ either `useTeamCountries === true` (with `countries` array of `0..4` valid IDs), or `!useTeamCountries && countries.length >= 2 && countries.length <= 4` of valid `CountryMapId`s (duplicates permitted).
  - `parseServerMessage` validates `countryMap` in both `room_state` and `match_init` (`terrain.countryMap` must be a concrete `ResolvedCountryMap` with `1` entry for `'single'` or `2..4` for `'islands' | 'joined'`).

### 2.4 Stateless Suggested Biome Behavior
Each `CountryShapeDef` declares a `defaultBiome: BiomeId`:
- **`alpine`**: `switzerland`, `nepal`, `canada`, `sweden`, `russia`
- **`desert`**: `egypt`, `australia`, `mexico`, `israel`, `kazakhstan`
- **`volcanic`**: `japan`, `greece`
- **`temperate`**: `poland`, `usa`, `uk`, `france`, `germany`, `italy`, `brazil`, `ukraine`, `spain`, `netherlands`, `turkey`, `india`, `south_korea`

In `SetupOverlay` and `LobbyOverlay`, selecting a **Single Country** automatically switches `biome` to `nextCountry.defaultBiome` **only if** the current biome equals the previously selected country's `defaultBiome` or the user just switched into Single Country from a procedural preset. Clicking any biome pill manually immediately overrides it, and subsequent country switches preserve that manual choice without hidden sticky flags. In `LobbyOverlay`, the mode/country/biome change is sent in **one atomic `update_room_config` patch**.

---

## 3. 25 Country Silhouettes, Multi-Country Composer & Distance-Field Rasterizer

### 3.1 Country Shape Catalog (`src/sim/voxel/CountryShapes.ts`)
Each of the 25 countries is defined with:
- `id: CountryMapId`, `name: string`, `defaultBiome: BiomeId`
- `geoRings: ReadonlyArray<ReadonlyArray<readonly [number, number]>>` — simplified geographic `(lon, lat)` degree rings (~18–45 vertices for primary mainlands, ~8–20 for iconic secondary islands), ordered **largest polygon first** so `geoRings[0]` is always the primary mainland.
- `aspectPad?: [number, number]` — optional subtle horizontal/vertical broadening multiplier (e.g., `1.15–1.25` for extreme narrow nations like `israel`, `nepal`, `sweden`, `russia`) so thin shapes remain instantly recognizable *and* comfortably walkable.
- `relief: ReadonlyArray<ReliefFeature>` — 1–4 geography-inspired features defined in normalized `[-1, 1] × [-1, 1]` local country space:
  - `{ kind: 'ridge'; points: readonly [number, number][]; width: number; height: number }` (e.g., Alps in Italy/Switzerland, Apennines in Italy, Rockies & Appalachians in USA, Himalayas in Nepal/India, Urals in Russia, Kjolen in Sweden, Pindus in Greece, Pyrenees in Spain, Sierra Madre in Mexico, Carpathians in Poland/Ukraine, Taebaek in South Korea, Brazilian Highlands)
  - `{ kind: 'peak'; x: number; z: number; radius: number; height: number }` (e.g., Mt. Fuji in Japan, Uluru in Australia, Mt. Ararat in Turkey, Ben Nevis/Highlands in UK, Mont Blanc/Massif Central in France, Sinai peaks in Egypt)
  - `{ kind: 'plateau'; x: number; z: number; rx: number; rz: number; height: number }` (e.g., Anatolian Plateau in Turkey, Deccan Plateau in India, Meseta in Spain, Kazakh Steppe, Canadian Shield)
  - `{ kind: 'basin'; x: number; z: number; rx: number; rz: number; depth: number }` (e.g., Netherlands flat polders with subtle coastal dike rim, Po Valley in Italy, Nile Valley in Egypt, Great Plains/Mississippi in USA, Amazon Basin in Brazil)

**Lazy geographic projection (cached once at module load, `< 0.1ms`):**
- Project `(lon, lat)` with local equirectangular scaling: `x = (lon - lonCenter) * cos(latCenter * π / 180)`, `z = -(lat - latCenter)` (`+x` = East, `-z` = North, matching Three.js right-handed diorama orientation in `DioramaScene.ts` with zero mirroring).
- Normalize all rings together so the country's combined bounding box fits inside `[-1, 1] × [-1, 1]` centered on `(0, 0)`, preserving true aspect ratio (`aspectRatio = width / height`, lightly clamped via `aspectPad` where configured).

**Multi-island coverage:**
- **Italy**: Peninsula + Sicily + Sardinia
- **Japan**: Honshu (`[0]`) + Hokkaido + Kyushu + Shikoku
- **UK**: Great Britain (`[0]`) + Northern Ireland
- **Australia**: Mainland (`[0]`) + Tasmania
- **Greece**: Mainland/Peloponnese (`[0]`) + Crete + Evia/Aegean cluster
- **Canada**: Mainland (`[0]`) + Baffin Island + Newfoundland + Vancouver Island (pruning tiny arctic specks)
- **USA**: Contiguous 48 states (clean scale and instant recognition)
- **Russia**: Mainland (`[0]`) + Sakhalin

### 3.2 Linear-Time `O(W × H)` Scanline + Exact 2D Euclidean Distance Transform (`src/sim/voxel/PolygonRasterizer.ts`)
1. **Scanline polygon fill (`O(H × V + W × H)`):** For each row `z`, compute active edge X intersections, sort pairs, and mark interior cells into a `Uint8Array(W × H)` mask (`< 1ms` at `256×256`).
2. **Felzenszwalb–Huttenlocher 2-pass exact 1D Squared EDT (`O(W × H)`):**
   - Pass 1 (inside mask): squared distance from every land cell to nearest water cell.
   - Pass 2 (outside mask): squared distance from every water cell to nearest land cell.
   - Exact signed distance in voxel units: `sdf[i] = mask[i] ? Math.sqrt(inDistSq[i]) : -Math.sqrt(outDistSq[i])` (~3–5ms total at `256×256`).
   - Zero per-row/per-column heap allocations: pre-allocate the 1D EDT scratch buffers (`f`, `v`, `z`) and scanline X-crossing array once per rasterization call to avoid GC pauses on Large `256×256` maps.
3. **Sub-playable speck pruning:** When a multi-island country is scaled down in a 3–4 country mix, omit any satellite ring (`ringIndex > 0`) whose scaled rasterized cell count would fall below `24` voxels so tiny islands never turn into 1-voxel spikes.

### 3.3 Two-Resolution Multi-Country Composer (`src/sim/voxel/CountryComposer.ts`)
All placements keep **North strictly up (`0°` rotation)** and target the playable region `[borderMargin + 3, sizeX - borderMargin - 3]`.

**Phase 1 — Coarse `64×64` Layout Solver (`< 0.5ms`):**
- **`'single'` (1 country):** Fit bounding box to `86%` of playable extent, centered with subtle seeded offset (`±2%`).
- **`'islands'` (2–4 countries separated across straits):**
  - **Aspect-aware slot arrangement:**
    - `N = 2`: Compare packing fill area for East–West vs North–South based on the two countries' true aspect ratios (so two wide countries like Russia + USA stack North–South, while two tall countries like Italy + Sweden sit East–West) with a subtle seeded stagger (`±12%` perpendicular offset).
    - `N = 3`: Seeded triangle sectors (`120°` apart + seeded angle offset).
    - `N = 4`: Staggered `2×2` quadrant slots (seeded permutation/stagger).
  - Using coarse `64×64` per-country occupancy masks, iteratively adjust slot positions/scales so:
    - Every distinct pair of countries (`i !== j`) maintains a strict minimum open-water strait of **`≥ 8 * scaleXZ` voxels** (and capped below `~16 * scaleXZ` so islands stay within artillery/utility reach).
    - Internal straits within a single multi-island nation (e.g., Honshu–Hokkaido, Italy–Sicily) are never artificially pushed apart.
    - The combined group scales cleanly to fill ~82–88% of the playable box.
- **`'joined'` (2–4 countries welded into a single connected landmass):**
  - Place Country `0` near center on the coarse `64×64` canvas.
  - For each Country `i = 1..N-1`: pick its deterministic sector ray outward from the current mainland centroid, start outside the landmass, and **binary-search inward** along the ray checking **primary mainland (`polygons[0]`) against accumulated mainland mask** until achieving a solid weld contact (`≥ 5 * scaleXZ` voxel overlap width and ~4–6% overlap of the smaller mainland's area) while keeping the majority of each country's outer coastline exposed.
  - Satellite islands (`polygons[1..]`) translate rigidly with their parent mainland (merging naturally if they overlap a neighbor, staying offshore otherwise).
  - Re-center and fit-scale the assembled continent to ~84% of the playable box.

**Phase 2 — Single Full-Resolution Rasterization & Blending (`~5–10ms` at `256×256`):**
1. Rasterize each placed country `i` into:
   - Combined land mask `combinedMask: Uint8Array(sizeX * sizeZ)`.
   - Slot ownership mask `countryOwnerMask: Int8Array(sizeX * sizeZ)` (`-1` water, `0..3` slot index; on weld overlap cells, assign the closer country center).
   - Tight-bounding-box per-country local weight / interior distance (only over each country's own bbox; total area across 4 countries ≈ 1 grid).
2. Run **one** full-grid 2-pass EDT on `combinedMask` to get exact global coastal `sdf[i]`.
3. **Playability dilation & strait/neck-safe coastal organicness:**
   - Apply a small resolution-aware dilation only on thin countries scaled small (`dilate = clamp(1.6 - countryScaleRatio * 1.4, 0, 1.6)` voxels) so narrow corridors never collapse on Small `128×128`.
   - Perturb coastline with modest domain-warped noise (`±0.9 * scaleXZ` voxels), clamped so outward noise never bridges an `'islands'` strait (`≥ 8 * scaleXZ` gap guarantees `≥ 6 * scaleXZ` clear water) and inward noise never severs thin necks (`sdf_raw > 1.5` stays `> 1.0`).
4. **Height synthesis per land cell:**
   - Smooth coastal S-curve rise from seabed (`waterLevel - 4`) through beach/cliff shelves (`waterLevel + 3..6`).
   - Evaluate each country's `ReliefFeature`s in local country coordinates, blended smoothly across `'joined'` weld seams via soft per-country weights (no vertical step cliffs at country borders) and faded gracefully near coastlines (`smoothstep(0, inlandFade, sdf)`).
   - Layer seeded fBm hills and micro-ridges for per-seed tactical variety.

---

## 4. Overhauled Procedural Landforms & Shared Voxel Pipeline

### 4.1 Five Non-Circular Procedural Landforms (`src/sim/voxel/ProceduralLandforms.ts`)
Zero radial `Math.hypot(dx, dz)` circles or rings. Every landform uses **2D domain warping**, **ridged multifractal noise** (`1 - |noise|`), and **curved polyline SDFs**:

1. **`shattered_archipelago`** *(default)*: Domain-warped multi-octave continent noise inside a soft super-elliptical playable frame, thresholded into 3–6 irregular cove-indented islands with peninsulas, jagged rocky islets, and shallow sandbar shoals.
2. **`fjord_strait`**: Domain-warped highland terrain cleaved by a sinuous S-curve deep-water fjord channel (curved 3-point spline at a seeded diagonal bearing) plus 2–3 branching side-fjord inlets, flanked by steep terraced cliff shelves (`waterLevel + 10..24 * scaleY`).
3. **`alpine_ridge`**: Sweeping curved mountain backbone (ridged multifractal spine along a seeded Bezier polyline) with 2 branching spur ridges, walkable mountain saddles/passes, and broad flanking foothills/valleys.
4. **`canyon_mesa`**: Irregular domain-warped multi-tier plateau quantized into 3 distinct flat-topped mesa strata, fractured by 2–3 winding deep canyon gorges down to near-water level with **1–2 narrow destructible rock causeways/saddles** bridging the gorge (3–5 voxels below mesa top, 100% heightmap-native and blowable with explosives) plus terraced access ramps.
5. **`peninsula_bay`**: Curved C/J-shaped peninsula defined by a warped arc polyline (broad mainland base, winding rocky neck, elevated cliff headland) cradling a sheltered harbor bay with 1–2 small bay-mouth islets.

### 4.2 Unified Voxelization Pipeline (`src/sim/voxel/IslandGenerator.ts`)
`generateIsland(grid, options)` accepts:
```ts
export interface IslandGenOptions {
  seed: string;
  preset: IslandPreset;
  biome: BiomeId;
  waterLevel?: number;
  countryMap?: ResolvedCountryMap;
}

export interface IslandGenResult {
  /** Per-cell slot index (-1 = water, 0..3 = country slot) for country maps; null for procedural presets. */
  countryOwnerMask: Int8Array | null;
}
```
(Return value is optional to inspect—existing callers that ignore the return value continue working untouched.)

Pipeline steps:
1. **RNG seed key:** `${options.seed}:${options.preset}${countryKey}:${options.biome}` where `countryKey = preset === 'country' ? :${resolved.layout}:${resolved.countries.join(',')}` so every country/layout combination gets independent seeded noise.
2. **Heightfield generation:** Dispatch to `ProceduralLandforms` or `CountryComposer`.
3. **Dry-land floor guarantee (procedural):** For `shattered_archipelago` (and any noise-thresholded procedural field), if fewer than `12%` of playable cells are above `waterLevel + 2`, apply a deterministic height lift (`+2..+5` voxels) strictly **before** `edgeFalloffMask` and only on cells above `seabedBase + 0.5` so deep ocean stays submerged while dry spawns are guaranteed.
4. **Border safety:**
   - **Procedural presets:** Full `edgeFalloffMask` (`borderMargin + borderTaper`) smoothly fades unbounded noise into ocean.
   - **Country maps:** Tight `3`-voxel edge taper adjacent to `borderMargin` + hard submerged clamp inside `borderMargin` (`h <= floor(waterLevel) - 1`) — preserving 100% of every country's northern/southern/eastern/western tips and outer islands while enforcing the exact underwater border invariant.
5. **Terracing, clamp, caves & cliff materials:**
   - Preset-tuned `applyMildTerracing` (stronger on `canyon_mesa`, subtle on `country`/`alpine_ridge`), clamped to `[1, sizeY - 2]`.
   - Write `y = 0` `BEDROCK`, preserve existing 3D subsurface cave carving (`noise3D > 0.56` when `topY >= waterLevel + 6` with ≥ 3 solid roof voxels), and tune `pickVoxelMaterial` cliff-rock slope threshold (`3.0 → 2.2`, plus steep cliff `ROCK` in `desert` above `waterLevel + 4`) so fjords, canyons, and coastal cliffs render crisply across all 4 biomes.

### 4.3 Team Homeland Spawns (`SpawnValidator.ts` & `MatchEngine.ts`)
- Add optional `ownerMask?: Int8Array` and `requiredOwner?: number` filter to `findSpawnPoints` in `src/sim/voxel/SpawnValidator.ts`.
- In `MatchEngine.spawnInitialUnits()`:
  - When `config.preset === 'country' && config.countryMap?.useTeamCountries && resolvedCountryMap?.layout === 'islands' && countryOwnerMask && resolvedCountryMap.countries.length === this.teams.length`:
    - Spawn each team `t`'s units inside cells where `countryOwnerMask[idx] === t` (strict `3×3` pads first → `1×1` fallback on that island → global `findSpawnPoints` fallback only if that island runs out of dry cells).
    - Because `countryOwnerMask` stores **slot index `0..3`** (not `CountryMapId`), mirror teams (e.g., Poland vs Poland) still spawn cleanly on their own separate islands.
  - All other modes (Procedural, Single Country, manual Country Mix, Joined Country Mix) use classic Worms interleaved farthest-point spawns across the entire landmass.
  - Because `MatchEngine` runs authoritatively on server/local and broadcasts unit positions in `match_init`, `RemoteMatchView` needs zero extra spawn/mask wire data.

---

## 5. UI/UX Integration

### 5.1 Shared Pure-DOM Control (`src/ui/MapSelectorControl.ts`)
One reusable pure-DOM control (`.textContent`-only, zero `innerHTML`, strictly using minimal DOM primitives compatible with the Node `FakeElement` harness) supporting `compact?: boolean` and `allowTeamCountries?: boolean`:

- **3-way Mode Bar** (`data-map-mode="procedural" | "single" | "mix"`): `Procedural` | `Single Country` | `Country Mix`.
- **`Procedural` view:** 5 preset buttons (`data-preset="<id>"`).
- **`Single Country` view:**
  - Active country pill (mini-flag via `getMiniFlagDataUrl`, country name) + **`🎲 Random`** button.
  - Full mode (Setup & Lobby): scrollable **3-column** mini-flag chip grid (`max-height: 168px`, `data-country-id="<id>"`).
  - Compact mode (Editor `234px` right rail): collapsible **2-column** country picker tray so Spawn Pins stay visible.
- **`Country Mix` view:**
  - Layout pills (`data-country-layout="islands" | "joined"`): `Islands` | `Joined`.
  - Controls row: `Match Team Countries` checkbox (when `allowTeamCountries` is true) + **`🎲 Random Mix`** button (automatically unchecks `Match Team Countries` if active and immediately rolls `clamp(teamCount, 2, 4)` distinct concrete countries, or 2–3 in Editor).
  - Active country chips (`2..4` items): mini-flag + name + `×` remove button (when `> 2` and manual) and `+ Add` toggle opening the 25-country chip picker (when `< 4` and manual). When `Match Team Countries` is checked, displays live auto-resolved team countries as read-only flag chips.
- **`setDisabled(disabled: boolean)`:** Propagates disabled state across every mode tab, preset button, country chip, layout pill, checkbox, and random button when a custom map is active.

### 5.2 Overlay Wiring
- **`SetupOverlay.ts` & `main.ts`:**
  - Embeds `MapSelectorControl` (`allowTeamCountries: true`) inside `proceduralFieldsEl`.
  - Deduplicates `onPreviewChange` using a serialized resolved-map key (`seed|preset|biome|mapSize|resolvedLayout|resolvedCountries`) so unrelated team edits (custom ball names, grave styles, sound clips) never trigger redundant `256×80×256` terrain rebuilds, while team nation changes under `Match Team Countries` immediately refresh the 3D preview.
  - Applies stateless Single Country biome suggestions (Section 2.4).
- **`LobbyOverlay.ts`:**
  - **Host:** Embeds `MapSelectorControl` (`allowTeamCountries: true`), emitting **one** atomic `onUpdateConfig({ preset, countryMap, biome? })` patch per change.
  - **Guests & Host live team sync:** Both host and guest views compute displayed resolved country chips via `resolveCountryMap(room.configSummary.countryMap, room.teamSlots, room.configSummary.seed)` on every `room_state` update, so when any player edits their team's nation under `Match Team Countries`, all players immediately see the updated country flags.
- **`EditorOverlay.ts`, `EditorSession.ts` & `main.ts`:**
  - Keeps `Flat Island` and `Blank Ocean` quick template buttons in the right rail (`234px` wide).
  - Opening the Editor from Setup forwards `previewParams.countryMap` into `EditorSessionOptions` cleanly when starting from a procedural starter.
  - Upgrades the procedural starter into a compact `MapSelectorControl` (`compact: true, allowTeamCountries: false`) + **`Generate`** button invoking `onGenerateTerrain({ preset, countryMap })` → `editorSession.applyProceduralTemplate(preset, biome, seed, countryMap)` (resolving via `resolveCountryMap(countryMap, [], seed)` and remaining 100% undoable via `Ctrl+Z`).

---

## 6. File Architecture & Module Map

### New Files
- `src/sim/voxel/CountryShapes.ts` — 25 verified `(lon, lat)` country definitions, lazy projection cache, regional `ReliefFeature`s, `defaultBiome` map, `resolveCountryMap`, `getCountryShapeDef`.
- `src/sim/voxel/PolygonRasterizer.ts` — scanline polygon fill + Felzenszwalb–Huttenlocher 2-pass exact 1D squared EDT + connected-component helper (for tests/verification).
- `src/sim/voxel/CountryComposer.ts` — coarse `64×64` `'single'`/`'islands'`/`'joined'` layout solver + full-res rasterizer, SDF coastal profile, seam-blended regional topography.
- `src/sim/voxel/ProceduralLandforms.ts` — the 5 non-circular organic landform heightfield builders (`shattered_archipelago`, `fjord_strait`, `alpine_ridge`, `canyon_mesa`, `peninsula_bay`).
- `src/ui/MapSelectorControl.ts` — shared pure-DOM mode/preset/country picker component.
- `tests/sim/country-shapes.test.ts` — geometry sanity, all 25 single countries, multi-country `'islands'`/`'joined'` connectivity & spawns, `resolveCountryMap`, homeland spawns.

### Modified Files
- `src/sim/game/Types.ts` — `ProceduralPreset`, `IslandPreset`, `DEFAULT_ISLAND_PRESET`, `COUNTRY_MAP_IDS`, `CountryMapId`, `CountryMapLayout`, `CountryMapConfig`, `ResolvedCountryMap`, optional `countryMap` on `MatchConfig`.
- `src/sim/voxel/IslandGenerator.ts` — unified pipeline dispatching to `ProceduralLandforms` or `CountryComposer`, country-aware border taper, cliff slope tuning, `IslandGenResult`.
- `src/sim/voxel/SpawnValidator.ts` — optional `ownerMask`/`requiredOwner` filter for homeland spawns.
- `src/sim/game/MatchEngine.ts` — `resolvedCountryMap`, homeland spawn routing on `useTeamCountries` `'islands'` matches.
- `src/sim/editor/EditorSession.ts` — `applyProceduralTemplate` accepts optional `countryMap?: CountryMapConfig`.
- `src/net/Protocol.ts`, `server/GameRoom.ts`, `src/net/RemoteMatchView.ts` — `countryMap` wire types, strict validation, custom-map lock guard, deep-clone isolation, zero-upload terrain init.
- `src/ui/SetupOverlay.ts`, `src/ui/LobbyOverlay.ts`, `src/ui/EditorOverlay.ts`, `src/main.ts`, `src/style.css` — integrate `MapSelectorControl`, preview key deduplication, compact editor generator.
- Existing test files referencing legacy preset strings (~22 files) updated to new presets + expanded test assertions.

---

## 7. Verification Strategy

1. **Automated Vitest Suite:**
   - **Country polygon integrity (`tests/sim/country-shapes.test.ts`):** All 25 countries verified for finite coords, `≥ 6` vertices per ring, positive non-degenerate area, zero self-intersections, normalized bounds within `[-1, 1]`.
   - **Country gameplay invariants:** All 25 single countries across Small/Medium/Large (`≥ 12` dry spawns, strict underwater `borderMargin`, `y = 0` `BEDROCK`, deterministic parity, distinct seed variation); `'islands'` and `'joined'` mixes (2, 3, and 4 countries, mirror duplicates `['poland', 'poland']`, worst-case skinny mix `['israel', 'italy', 'japan', 'sweden']` on Small `128×128`) verified for `≥ 12` spawns, `'joined'` single-mainland connectivity, `'islands'` multi-component water separation, `resolveCountryMap` edge cases (all-Reichtangle), and `MatchEngine` homeland spawn placement.
   - **Procedural landforms & performance (`tests/sim/island-generator.test.ts`, `tests/sim/map-sizes.test.ts`):** All 5 procedural presets × 4 biomes (20 pairs) pass underwater border + 12-spawn + determinism checks; Large `256×80×256` generation completes well within budget for both procedural presets and 4-country mixes.
   - **Multiplayer & UI (`tests/net/protocol.test.ts`, `tests/server/game-room-guards.test.ts`, `tests/net/remote-match-view.test.ts`, `tests/ui/ui-overlays.test.ts`, `tests/ui/lobby-overlay.test.ts`, `tests/sim/voxel-editor.test.ts`):** Strict protocol validation, custom-map lock, bit-for-bit server/client `VoxelGrid` parity, mode/country UI flows, stateless biome suggestion, live team-country updates, and Editor `Ctrl+Z` undo.
2. **Visual Silhouette & 3D Verification:**
   - Render a 2D contact sheet (PNG/SVG) of all 25 country rasterizations + sample `'islands'`/`'joined'` mashups + all 5 procedural heightmaps and visually inspect every silhouette before declaring shapes done.
   - Live browser 3D check across Setup, Multiplayer Lobby, and Level Editor to verify voxel coastline readability, regional mountain relief, and panel layout (especially the `234px` editor rail).
