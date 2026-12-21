# Organic Non-Circular Terrains & Mix-and-Match Country Maps — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) or `executing-plans` to implement this plan task-by-task in an isolated git worktree (`using-git-worktrees`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 4 circular radial terrain presets with 5 genuinely non-circular organic procedural landforms plus recognizable voxel country-shaped maps for all 25 real roster nations — supporting Single Country and Multi-Country Mix (2–4 countries as separated Islands or Joined landmasses, including Match Team Countries with homeland spawns) across Setup, Online Multiplayer Lobby, and the Level Editor.

**Architecture:** Pure-TS vector multi-polygon silhouettes (`(lon, lat)` lazily projected into normalized `[-1, 1]` space) + linear-time $O(W \times H)$ scanline fill & Felzenszwalb–Huttenlocher exact 2D Euclidean Distance Transform + coarse `64×64` layout solver (`'single'` / `'islands'` / `'joined'`) + domain-warped non-circular procedural landforms feeding a unified `IslandGenerator` voxelization pipeline. One shared pure-DOM `MapSelectorControl` powers Setup, Multiplayer Lobby, and compact (`234px`) Editor UI.

**Tech Stack:** TypeScript, Vitest, Three.js (existing `DioramaScene`/`VoxelMesher` untouched), WebSockets (`ws`), Node.js.

**Spec Reference:** [2026-12-20-country-and-organic-maps-design.md](file:///Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/docs/superpowers/specs/2026-12-20-country-and-organic-maps-design.md)

**Worktree Setup (Before Task 1):** Create an isolated worktree on a new branch `feat/country-and-organic-maps` from `main` (e.g., `.worktrees/country-and-organic-maps`). Leave `.worktrees/custom-countries` untouched. Commit the design spec and this plan onto the feature branch first.

---

## File Structure

### New Files
- `src/sim/voxel/PolygonRasterizer.ts` — scanline polygon fill, Felzenszwalb–Huttenlocher 2-pass exact 1D squared EDT, signed distance field computation, connected-component labeling, polygon self-intersection & signed-area helpers.
- `src/sim/voxel/CountryShapes.ts` — 25 real roster country definitions (`(lon, lat)` rings ordered mainland-first, optional `aspectPad`, `defaultBiome`, regional `ReliefFeature`s), lazy projection cache, `getCountryShapeDef`, `resolveCountryMap`, `countryMapKey`.
- `src/sim/voxel/CountryComposer.ts` — coarse `64×64` `'single'`/`'islands'`/`'joined'` layout solver + full-resolution rasterization, global SDF + tight-bbox per-country blend weights, strait-safe/neck-safe coastal organicness, regional relief + seeded fBm height synthesis.
- `src/sim/voxel/ProceduralLandforms.ts` — 5 non-circular procedural heightfield builders (`shattered_archipelago`, `fjord_strait`, `alpine_ridge`, `canyon_mesa`, `peninsula_bay`).
- `src/ui/MapSelectorControl.ts` — shared `.textContent`-only pure-DOM mode/preset/country picker (full mode for Setup/Lobby, compact `234px` mode for Editor).
- `tests/sim/polygon-rasterizer.test.ts` — unit tests for scanline fill, exact EDT, SDF symmetry, connected components, and large-grid speed.
- `tests/sim/country-shapes.test.ts` — geometry sanity for all 25 countries, all 25 single countries across Small/Medium/Large, multi-country `'islands'`/`'joined'` connectivity/spawns/duplicates/skinny mixes, `resolveCountryMap`, and `MatchEngine` homeland spawns.
- `tests/ui/map-selector-control.test.ts` — unit tests for `MapSelectorControl` in both full and compact modes.

### Modified Files
- `src/sim/game/Types.ts` — `ProceduralPreset`, `PROCEDURAL_PRESETS`, `IslandPreset`, `DEFAULT_ISLAND_PRESET`, `COUNTRY_MAP_IDS`, `CountryMapId`, `CountryMapLayout`, `CountryMapConfig`, `ResolvedCountryMap`, `MatchConfig.countryMap`.
- `src/sim/voxel/IslandGenerator.ts` — unified generator dispatching to `ProceduralLandforms` or `CountryComposer`, country-aware border taper, cliff slope tuning, `IslandGenOptions`, `IslandGenResult`.
- `src/sim/voxel/SpawnValidator.ts` — optional `{ ownerMask, requiredOwner }` filter in `findSpawnPoints`.
- `src/sim/game/MatchEngine.ts` — `resolvedCountryMap`, optional `existingOwnerMask` handoff, homeland spawn routing for `useTeamCountries` `'islands'` matches.
- `src/sim/editor/EditorSession.ts` — optional `countryMap` in `EditorSessionOptions` and `applyProceduralTemplate`.
- `src/net/Protocol.ts`, `server/GameRoom.ts`, `src/net/RemoteMatchView.ts` — `countryMap` wire types, strict validation, custom-map lock guard, deep-clone isolation, zero-upload `MatchTerrainInit`.
- `src/ui/SetupOverlay.ts`, `src/ui/LobbyOverlay.ts`, `src/ui/EditorOverlay.ts`, `src/main.ts`, `src/style.css` — integrate `MapSelectorControl`, preview deduplication, `canReusePreview` + `previewCountryOwnerMask` fix, stateless biome suggestion, live team-country lobby display, Editor `onGenerateTerrain`.
- Legacy preset references across existing tests (`tests/sim/`, `tests/net/`, `tests/render/`, `tests/ui/`, `tests/server/`) updated to the new presets.
- `backlog/tasks/task-17 - New-generated-terrain-kinds.md` — mark completed in Task 9.

---

## Task 1: Linear-Time Polygon Rasterizer & Exact 2D Euclidean Distance Transform

**Files:**
- Create: `src/sim/voxel/PolygonRasterizer.ts`
- Create: `tests/sim/polygon-rasterizer.test.ts`

- [ ] **Step 1: Write failing unit tests in `tests/sim/polygon-rasterizer.test.ts`**
  Cover:
  - `rasterizePolygonsIntoMask`: square `[-0.5, 0.5]` fills expected interior cells, concave L-shape fills strictly inside the L (never filling the concave notch), multi-polygon unions two disjoint boxes.
  - `computeSignedDistanceField`: known square mask produces exact positive interior distances (`sdf > 0`), exact negative exterior distances (`sdf < 0`), and `0`/near-`0` transition across the edge; runs on `256×256` in `< 50ms`.
  - `countConnectedComponents`: 2 disjoint islands return `2`; 2 overlapping islands return `1`.
  - `hasSelfIntersection` and `polygonSignedArea`: detects bowtie self-intersection (`true`), accepts clean concave polygon (`false`), computes non-zero signed area.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/sim/polygon-rasterizer.test.ts`
  Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/sim/voxel/PolygonRasterizer.ts`**
  Pure TypeScript (`src/sim/` — zero external imports):
  - `Point2D = readonly [number, number]`
  - `rasterizePolygonsIntoMask(rings, width, height, mapX, mapZ, outMask, writeValue = 1)` using scanline edge-intersection with a **single pre-allocated `Float64Array` crossing buffer** (zero per-row allocations) and even-odd pair spans.
  - `computeSignedDistanceField(mask, width, height, outSdf?)`: Felzenszwalb–Huttenlocher 2-pass exact 1D squared EDT (`edt1d` helper) with **pre-allocated 1D scratch arrays** (`f`, `v`, `z`) of length `Math.max(width, height)` — zero per-row/column heap allocations. Returns `Float32Array(width * height)` with `sdf[i] = mask[i] ? Math.sqrt(inSq[i]) : -Math.sqrt(outSq[i])`.
  - `computeTightBboxInteriorDist(mask, width, height, minX, maxX, minZ, maxZ)`: fast inside-only EDT over a sub-rectangle for smooth per-country seam blending in `CountryComposer`.
  - `countConnectedComponents(mask, width, height)` using 4-neighbor iterative BFS with a pre-allocated `Int32Array` queue.
  - `polygonSignedArea(ring)` (shoelace formula) and `hasSelfIntersection(ring)` (non-adjacent segment intersection check).

- [ ] **Step 4: Run tests and verify pass**
  Run: `npx vitest run tests/sim/polygon-rasterizer.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add src/sim/voxel/PolygonRasterizer.ts tests/sim/polygon-rasterizer.test.ts && git commit -m "feat(sim): add linear-time polygon rasterizer and exact 2D signed distance field"`

---

## Task 2: 25 Country Silhouettes, Geographic Projection, Relief Features & `resolveCountryMap`

**Files:**
- Modify: `src/sim/game/Types.ts` (add additive country-map types: `COUNTRY_MAP_IDS`, `CountryMapId`, `CountryMapLayout`, `CountryMapConfig`, `ResolvedCountryMap` — do NOT remove legacy `IslandPreset` strings yet so the repo stays green!)
- Create: `src/sim/voxel/CountryShapes.ts`
- Create: `tests/sim/country-shapes.test.ts` (Phase A: geometry sanity + `resolveCountryMap` tests)

- [ ] **Step 1: Add additive country map types to `src/sim/game/Types.ts`**
  Add `COUNTRY_MAP_IDS` (all 25 real roster nations, excluding `reichtangle`), `CountryMapId`, `CountryMapLayout`, `CountryMapConfig`, `ResolvedCountryMap`, and optional `countryMap?: CountryMapConfig` on `MatchConfig`.

- [ ] **Step 2: Write failing tests in `tests/sim/country-shapes.test.ts`**
  Cover:
  - Every `CountryMapId` in `COUNTRY_MAP_IDS` (25 total) has a registered `CountryShapeDef` with matching `id`, non-empty `name`, valid `defaultBiome`, at least 1 geographic ring, and at least 1 `ReliefFeature`.
  - Every country's projected normalized `polygons`:
    - Has `≥ 6` vertices per ring.
    - All coordinates finite and within `[-1.001, 1.001]`.
    - Zero self-intersections (`hasSelfIntersection(ring) === false`).
    - Non-degenerate area (`Math.abs(polygonSignedArea(ring)) > 0.01` for primary mainland `polygons[0]`).
    - `polygons[0]` is strictly the largest polygon by area (mainland-first invariant).
    - Rasterizing each country at `64×64` covers a healthy playable land fraction (`>= 12%` and `<= 78%` of its bounding box) with zero empty rasters.
  - `resolveCountryMap`:
    - `undefined` falls back deterministically to 1 seeded country (`layout: 'single'`).
    - `'single'` honors valid `countries[0]` and falls back if empty/invalid.
    - `useTeamCountries: true` maps distinct team lead nations (`['poland', 'germany', 'japan']`), deduplicates across a team's remaining nations when two teams share a lead nation, permits mirror match when teams only have identical nations, and deterministically picks unused real countries for an all-`reichtangle` team.
    - Manual `'islands'` / `'joined'` preserves duplicates (`['poland', 'poland']`), clamps to 4, and pads `< 2` deterministically.

- [ ] **Step 3: Run test to verify failure**
  Run: `npx vitest run tests/sim/country-shapes.test.ts`
  Expected: FAIL.

- [ ] **Step 4: Implement `src/sim/voxel/CountryShapes.ts`**
  - Author accurate, geographically verifiable `(lon, lat)` outlines (20–45 vertices per mainland, 8–20 per iconic secondary island) for all 25 real roster countries:
    - Multi-island countries: **Italy** (peninsula boot + Sicily + Sardinia), **Japan** (Honshu `[0]` + Hokkaido + Kyushu + Shikoku), **UK** (Great Britain `[0]` + Northern Ireland), **Australia** (mainland `[0]` + Tasmania), **Greece** (mainland/Peloponnese `[0]` + Crete + Evia/Aegean), **Canada** (mainland `[0]` + Baffin + Newfoundland + Vancouver), **Russia** (mainland `[0]` + Sakhalin).
    - Single-mainland iconic silhouettes: **USA** (contiguous 48), **Poland**, **France** (hexagon + Corsica optional), **Germany**, **Brazil**, **Sweden**, **Ukraine**, **Israel** (`aspectPad: [1.35, 1]` for playable thickness while staying tall & recognizable), **Kazakhstan**, **Nepal** (`aspectPad: [1, 1.3]` for playable thickness), **Spain**, **Mexico** (including Baja & Yucatan!), **Netherlands**, **Switzerland**, **Turkey**, **Egypt** (including Sinai!), **India**, **South Korea**.
  - Lazy equirectangular projection `projectCountryRings(geoRings, aspectPad)` with `+x = East`, `-z = North` (verified against `DioramaScene.ts`), caching projected `polygons` & `aspectRatio` once.
  - Author geography-inspired `ReliefFeature`s (`ridge`, `peak`, `plateau`, `basin`) and `defaultBiome` for all 25 countries (including Alps, Apennines, Rockies, Appalachians, Himalayas, Mt. Fuji, Uluru, Anatolian/Deccan/Meseta plateaus, Netherlands polders + dike rim, Nile/Po/Amazon basins, Urals, Carpathians, Kjolen, Sierra Madre, Taebaek, Pindus).
  - Export `COUNTRY_SHAPES`, `getCountryShapeDef`, `isCountryMapId`, `resolveCountryMap`, `countryMapKey`.

- [ ] **Step 5: Run tests + Visual Silhouette Contact Sheet Verification (CRITICAL CHECKPOINT!)**
  - Run: `npx vitest run tests/sim/country-shapes.test.ts`
  - Write a quick scratch script in `<appDataDir>/brain/.../scratch/render_countries.mjs` (or `.ts` via `npx tsx`) that renders all 25 rasterized country silhouettes into a 5×5 PNG/SVG contact sheet with country labels, and **inspect the image directly via `read_file`**!
  - Fix any country silhouette whose coastline looks inaccurate, lopsided, mirrored, or too skinny before moving to Task 3!

- [ ] **Step 6: Commit**
  `git add src/sim/game/Types.ts src/sim/voxel/CountryShapes.ts tests/sim/country-shapes.test.ts && git commit -m "feat(sim): add 25 geographic country silhouettes, regional relief features, and team-country resolver"`

---

## Task 3: Two-Resolution Multi-Country Composer (`CountryComposer.ts`)

**Files:**
- Create: `src/sim/voxel/CountryComposer.ts`
- Modify: `tests/sim/country-shapes.test.ts` (Phase B: composer layout, `'single'` / `'islands'` / `'joined'` connectivity, strait clearance, skinny mixes, performance)

- [ ] **Step 1: Add failing composer tests to `tests/sim/country-shapes.test.ts`**
  Cover:
  - `'single'` for all 25 countries at `128×128`: dry land stays strictly inside `[borderMargin, sizeX - borderMargin]`, fills healthy playable area, produces distinct heights across different seeds, and identical heightmaps for identical seeds.
  - `'islands'` mixes (`['poland', 'germany']`, `['russia', 'usa']` wide pair, `['italy', 'sweden']` tall pair, `['poland', 'poland']` duplicate mirror, 3-country `['italy', 'japan', 'uk']`, 4-country worst-case skinny `['israel', 'italy', 'japan', 'sweden']` at `128×128`):
    - Each country slot `0..N-1` has non-zero dry cells in `countryOwnerMask`.
    - Distinct countries' primary mainlands sit in separate connected components (`components >= N` for single-mainland countries, and zero 4-neighbor adjacency between cells of different `countryOwnerMask` slots!).
    - Minimum water gap between cells of different `countryOwnerMask` slots is `≥ 5` voxels on Small `128×128`.
  - `'joined'` mixes (`['italy', 'japan']`, `['usa', 'france', 'brazil']`, `['israel', 'italy', 'japan', 'sweden']`, `['poland', 'poland']` at `128×128`):
    - Every slot `0..N-1` has non-zero dry cells in `countryOwnerMask`.
    - All primary mainlands connect into a single connected land component (all mainland centroids belong to the same BFS component!).
    - Smooth seam transition: no extreme vertical wall artifacts right along country boundaries.
  - Performance: 4-country `'joined'` and `'islands'` compose at `256×256` completes in `< 100ms`.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/sim/country-shapes.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/sim/voxel/CountryComposer.ts`**
  Pure TS (`src/sim/`):
  - `composeCountryTerrain(resolved: ResolvedCountryMap, ctx: CountryComposeContext, rng, noise2D)` returning `{ heights: Float32Array; countryOwnerMask: Int8Array; coastSdf: Float32Array }`.
  - **Phase 1 (Coarse `64×64` solver):**
    - `'single'`: fit bounding box to `86%` of playable extent (`[borderMargin + 3, sizeX - borderMargin - 3]`), subtle seeded offset (`±2%`).
    - `'islands'`:
      - For `N = 2`: aspect-aware choice between East–West vs North–South packing (picking larger minimum scale) + seeded perpendicular stagger.
      - For `N = 3`: seeded 120° triangle slots; `N = 4`: seeded staggered `2×2` quadrants.
      - Iterative coarse-mask separation & fit-scaling guaranteeing `≥ 8 * scaleXZ` voxel strait between distinct countries (never pushing apart islands belonging to the same country!) and ~82–88% board fill.
    - `'joined'`:
      - Place Country `0` near center on coarse canvas.
      - For each Country `i = 1..N-1`: pick deterministic sector ray outward, binary-search inward checking **primary mainland (`polygons[0]`) against accumulated mainland mask** until overlap achieves solid weld contact (`≥ 5 * scaleXZ` voxel width & ~4–6% overlap area). Satellite islands translate rigidly with their parent.
      - Re-center and fit-scale assembled continent to ~84% of playable box.
  - **Phase 2 (Single full-resolution rasterization & height synthesis):**
    - Prune sub-playable satellite rings (`ringIndex > 0` with scaled raster area `< 24` cells) on small multi-country layouts.
    - Fill `combinedMask`, `countryOwnerMask` (`0..3` slot index, closest-center tiebreak on weld overlap), and per-country tight-bbox interior distances (for smooth seam relief blending).
    - Compute 1 full-grid exact SDF via `computeSignedDistanceField`.
    - Apply resolution-aware thin-neck dilation (`clamp(1.6 - scaleRatio * 1.4, 0, 1.6)` voxels) and strait-safe / neck-safe domain-warped coastline jitter (`±0.9 * scaleXZ`, clamped near other-country shores and thin necks).
    - Synthesize heights: coastal S-curve ramp + SDF-weighted transformed `ReliefFeature`s (ridge distance-to-polyline, peak radial Gaussian, plateau smoothstep, basin depression + Netherlands subtle dike rim) + seeded fBm hills/micro-ridges.

- [ ] **Step 4: Run tests + Visual Mashup Check**
  - Run: `npx vitest run tests/sim/country-shapes.test.ts`
  - Visually inspect rendered 2D heightmaps of sample `'islands'` (`['poland', 'germany']`, `['russia', 'usa']`, `['israel', 'italy', 'japan', 'sweden']`) and `'joined'` (`['italy', 'japan']`, `['usa', 'france', 'brazil']`, `['switzerland', 'netherlands']`) via scratch script + `read_file` to verify coastlines, straits, weld seams, and mountains look awesome!

- [ ] **Step 5: Commit**
  `git add src/sim/voxel/CountryComposer.ts tests/sim/country-shapes.test.ts && git commit -m "feat(sim): add two-resolution multi-country composer with islands and joined layouts"`

---

## Task 4: Five Non-Circular Procedural Landforms (`ProceduralLandforms.ts`)

**Files:**
- Create: `src/sim/voxel/ProceduralLandforms.ts`
- Create: `tests/sim/procedural-landforms.test.ts`

- [ ] **Step 1: Write failing unit tests in `tests/sim/procedural-landforms.test.ts`**
  Cover all 5 `ProceduralPreset` builders (`shattered_archipelago`, `fjord_strait`, `alpine_ridge`, `canyon_mesa`, `peninsula_bay`):
  - Produces finite heights across `128×128` and `256×256` with healthy dry land coverage (`>= 12%` of playable cells above `waterLevel + 2`).
  - Determinism (identical seed → bit-for-bit identical heightfield) and variety (different seed → different heightfield).
  - Structural sanity:
    - `fjord_strait` has a genuine water channel separating dry highland banks.
    - `alpine_ridge` reaches high peak elevation (`>= waterLevel + 18 * scaleY`).
    - `canyon_mesa` has flat terraced mesa tops (`>= waterLevel + 12 * scaleY`) cut by lower canyon floors.
    - `peninsula_bay` has dry landmass wrapping an interior water bay.
    - `shattered_archipelago` produces non-empty dry archipelago land even across 10 different random seeds (validating the dry-land floor guarantee).

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/sim/procedural-landforms.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/sim/voxel/ProceduralLandforms.ts`**
  Pure TS (`src/sim/`), ZERO circular radial distance blobs:
  - Shared primitives: `fbm2D`, `ridgedFbm2D` (`1 - |noise|`), `domainWarp2D`, `distToPolyline` (minimum distance to a curved piecewise-linear spline), `superEllipseMask` (soft rounded-box playable mask).
  - `buildShatteredArchipelagoField`: domain-warped continent noise + jagged cove harmonics + shallow shoals + pre-border dry-land floor auto-lift if `< 12%` dry (only lifting cells above `seabedBase + 0.5`).
  - `buildFjordStraitField`: sinuous S-curve main channel polyline + 2–3 branching side-fjord polylines carving deep water channels through warped highland cliffs with terraced shelves.
  - `buildAlpineRidgeField`: curved Bezier spine polyline + 2 branching spur ridges powered by ridged multifractal noise, with walkable mountain passes/saddles and broad flanking foothills.
  - `buildCanyonMesaField`: irregular domain-warped 3-tier stepped mesa plateau cut by 2–3 winding canyon polylines, preserving 1–2 narrow destructible rock causeways/saddles (3–5 voxels below mesa top) and terraced access ramps.
  - `buildPeninsulaBayField`: C/J-shaped curved peninsula polyline with uneven width (broad mainland base, winding rocky neck, elevated cliff headland) cradling a sheltered harbor bay + 1–2 bay-mouth islets.

- [ ] **Step 4: Run tests and verify pass**
  Run: `npx vitest run tests/sim/procedural-landforms.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add src/sim/voxel/ProceduralLandforms.ts tests/sim/procedural-landforms.test.ts && git commit -m "feat(sim): add 5 domain-warped non-circular procedural landform builders"`

---

## Task 5: Unified `IslandGenerator`, `SpawnValidator` Homeland Filter, `MatchEngine`, `EditorSession` & Preset Cutover

**Files:**
- Modify: `src/sim/game/Types.ts` (cut over `IslandPreset` to `ProceduralPreset | 'country'`, export `PROCEDURAL_PRESETS`, `DEFAULT_ISLAND_PRESET`)
- Modify: `src/sim/voxel/IslandGenerator.ts`
- Modify: `src/sim/voxel/SpawnValidator.ts`
- Modify: `src/sim/game/MatchEngine.ts`
- Modify: `src/sim/editor/EditorSession.ts`
- Modify: `tests/sim/island-generator.test.ts`, `tests/sim/map-sizes.test.ts`, `tests/sim/country-shapes.test.ts`, and all remaining `tests/sim/*.test.ts` & `tests/render/*.test.ts` referencing old preset strings

- [ ] **Step 1: Update `src/sim/game/Types.ts`**
  Replace `IslandPreset` with `ProceduralPreset | 'country'`, export `PROCEDURAL_PRESETS` and `DEFAULT_ISLAND_PRESET = 'shattered_archipelago'`.

- [ ] **Step 2: Update `src/sim/voxel/IslandGenerator.ts`**
  - Export `IslandGenOptions` (`seed`, `preset`, `biome`, `waterLevel?`, `countryMap?: ResolvedCountryMap`) and `IslandGenResult` (`countryOwnerMask: Int8Array | null`).
  - Include `countryKey` (`:${resolved.layout}:${resolved.countries.join(',')}`) in the RNG seed string when `preset === 'country'`.
  - Dispatch `ProceduralPreset` → `ProceduralLandforms`, `'country'` → `CountryComposer` (falling back via `resolveCountryMap(undefined, [], options.seed)` if `options.countryMap` is omitted).
  - Country-safe border taper: tight `3`-voxel edge taper adjacent to `borderMargin` + hard submerged clamp inside `borderMargin` for `'country'`; full `edgeFalloffMask` (`borderMargin + borderTaper`) for procedural presets.
  - Tune `pickVoxelMaterial` cliff-rock slope threshold (`3.0 → 2.2`, plus steep cliff `ROCK` in `desert` above `waterLevel + 4`).
  - Return `{ countryOwnerMask }` (callers ignoring return value remain valid).

- [ ] **Step 3: Update `src/sim/voxel/SpawnValidator.ts` & `src/sim/game/MatchEngine.ts`**
  - Add optional `ownerFilter?: { ownerMask: Int8Array; requiredOwner: number }` parameter to `findSpawnPoints`.
  - In `MatchEngine`:
    - Expose `readonly resolvedCountryMap: ResolvedCountryMap | null`.
    - Accept optional `existingOwnerMask?: Int8Array | null` (third arg on constructor, defaulting to `null`) so `main.ts` local preview handoff preserves Homeland Spawns!
    - When `config.preset === 'country'`: resolve `this.resolvedCountryMap = resolveCountryMap(config.countryMap, config.teams, config.seed)`. If generating fresh terrain, pass `countryMap: this.resolvedCountryMap` to `generateIsland` and capture `countryOwnerMask`.
    - In `spawnInitialUnits()`: when `config.preset === 'country' && config.countryMap?.useTeamCountries && this.resolvedCountryMap?.layout === 'islands' && ownerMask && this.resolvedCountryMap.countries.length === this.teams.length`, spawn each team `t`'s unassigned units using `findSpawnPoints(this.grid, teamUnitCount, this.waterLevel, this.rng, { ownerMask, requiredOwner: t })`, falling back to global `findSpawnPoints` only for any remaining unassigned units.

- [ ] **Step 4: Update `src/sim/editor/EditorSession.ts`**
  - Update default preset from `'archipelago'` to `DEFAULT_ISLAND_PRESET`.
  - Add optional `countryMap?: CountryMapConfig` to `EditorSessionOptions` and `applyProceduralTemplate(preset, biome, seed, countryMap?)`, resolving via `resolveCountryMap(countryMap, [], seed)` when `preset === 'country'`.

- [ ] **Step 5: Update sim/render/editor tests and add full end-to-end country + homeland spawn tests**
  - Update `tests/sim/island-generator.test.ts` to test all 5 procedural presets × 4 biomes (20 pairs) + determinism + underwater borders + 12 dry spawns.
  - Update `tests/sim/map-sizes.test.ts` to test Large `256×80×256` performance for both a procedural preset (`fjord_strait`) AND a 4-country `'joined'` mix.
  - Add end-to-end tests in `tests/sim/country-shapes.test.ts`:
    - All 25 single countries on Small `128×64×128` (and representative set on Medium & Large): underwater `borderMargin`, `y = 0` bedrock, `≥ 12` valid dry spawns.
    - Worst-case skinny 4-country mixes (`['israel', 'italy', 'japan', 'sweden']`) in `'islands'` and `'joined'` on Small `128×64×128`: `≥ 12` valid dry spawns.
    - `MatchEngine` homeland spawns test: 2-team (`poland` vs `germany`) AND mirror (`poland` vs `poland`) `useTeamCountries` `'islands'` matches place every unit on its team's assigned island slot; also works when `existingGrid` + `existingOwnerMask` are passed in (local preview handoff).
  - Update `tests/sim/voxel-editor.test.ts` (including country template generation + `Ctrl+Z` undo) and legacy preset literals across the remaining `tests/sim/*.test.ts` and `tests/render/*.test.ts` files.

- [ ] **Step 6: Run all sim & render tests**
  Run: `npx vitest run tests/sim tests/render`
  Expected: ALL PASS.

- [ ] **Step 7: Commit**
  `git add src/sim tests/sim tests/render && git commit -m "feat(sim): unify IslandGenerator for organic landforms and country maps with homeland spawns"`

---

## Task 6: Multiplayer Protocol, Authoritative `GameRoom` & `RemoteMatchView` Zero-Upload Sync

**Files:**
- Modify: `src/net/Protocol.ts`
- Modify: `server/GameRoom.ts`
- Modify: `src/net/RemoteMatchView.ts`
- Modify: `tests/net/protocol.test.ts`, `tests/net/remote-match-view.test.ts`, `tests/net/fog-filter.test.ts`, `tests/net/voxel-delta.test.ts`, `tests/server/game-room-guards.test.ts`

- [ ] **Step 1: Write failing protocol, server-guard, and parity tests**
  Add tests covering:
  - `Protocol.ts`: accepts all 5 `PROCEDURAL_PRESETS` + `'country'`; rejects old circular names (`'archipelago'`, `'atoll'`, etc.); validates `countryMap` in `update_room_config`, `room_state`, and `match_init`:
    - Accepts `'single'` with 1 valid `CountryMapId`.
    - Rejects `'single'` with `useTeamCountries: true` or `countries.length !== 1`.
    - Accepts `'islands'`/`'joined'` with 2–4 valid IDs (including duplicates like `['poland', 'poland']`) OR `useTeamCountries: true`.
    - Rejects invalid country IDs, `reichtangle`, `> 4` countries, or `< 2` countries when `!useTeamCountries`.
  - `GameRoom`:
    - Ignores `patch.countryMap` while `customMapSummary !== null`.
    - Auto-initializes `{ layout: 'single', countries: ['italy'] }` if `preset` becomes `'country'` while `countryMap` is unset; preserves `countryMap` across procedural↔country switches; deep-clones `countryMap.countries` in `buildRoomStatePayload()`.
    - Starts match & rematch with `useTeamCountries: true`, sending concrete resolved `terrain.countryMap` in `match_init`.
  - `RemoteMatchView`: bit-for-bit identical `VoxelGrid.rawData()` compared to server `MatchEngine.grid.rawData()` when initialized from `match_init` with `preset: 'country'` (`'single'`, `'islands'`, `'joined'`).

- [ ] **Step 2: Run net & server tests to verify failure**
  Run: `npx vitest run tests/net tests/server/game-room-guards.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `Protocol.ts`, `GameRoom.ts`, and `RemoteMatchView.ts` changes**
  - `Protocol.ts`: update `VALID_PRESETS` from `PROCEDURAL_PRESETS` + `'country'`; add `VALID_COUNTRY_MAP_IDS`; add `validateCountryMapConfig` and `validateResolvedCountryMap`; add `countryMap?: CountryMapConfig` to `RoomConfigPatch`/`RoomConfigSummary` and `countryMap?: ResolvedCountryMap` to `MatchTerrainInit` (`kind: 'procedural'`); wire into `parseClientMessage` and `parseServerMessage`.
  - `GameRoom.ts`: default `preset: DEFAULT_ISLAND_PRESET`; guard `patch.countryMap` inside `if (this.customMapSummary === null)`; auto-init default `countryMap` if switching to `'country'` without one; deep-clone `countryMap` in `buildRoomStatePayload()`; include `countryMap` in `matchConfig` and copy `this.engine.resolvedCountryMap` into `terrainInit.countryMap`.
  - `RemoteMatchView.ts`: default `preset: DEFAULT_ISLAND_PRESET`; pass `countryMap: init.terrain.countryMap` into `generateIsland(...)`.

- [ ] **Step 4: Run all net & server unit tests**
  Run: `npx vitest run tests/net tests/server/game-room-guards.test.ts`
  Expected: ALL PASS.

- [ ] **Step 5: Commit**
  `git add src/net server/GameRoom.ts tests/net tests/server && git commit -m "feat(net,server): sync country and organic maps deterministically with strict validation"`

---

## Task 7: Shared `MapSelectorControl` Pure-DOM Component & Styles

**Files:**
- Create: `src/ui/MapSelectorControl.ts`
- Modify: `src/style.css`
- Create: `tests/ui/map-selector-control.test.ts`

- [ ] **Step 1: Write failing fake-DOM unit tests in `tests/ui/map-selector-control.test.ts`**
  Cover:
  - Renders 3 mode buttons (`data-map-mode="procedural" | "single" | "mix"`), 5 procedural preset buttons (`data-preset`), 25 country chips (`data-country-id`) with mini-flag `<img>` + `.textContent` labels.
  - Switching modes emits clean `{ preset, countryMap, suggestedBiome? }`.
  - Single Country: clicking country emits updated `countryMap` + suggested `defaultBiome`; clicking `🎲 Random` picks a concrete country.
  - Country Mix: toggling `Islands` ↔ `Joined`, adding up to 4 countries, removing down to 2, toggling `Match Team Countries`, clicking `🎲 Random Mix` auto-unchecks `Match Team Countries` and rolls concrete countries.
  - `setDisabled(true/false)` disables/enables all interactive controls cleanly.
  - `compact: true` mode hides `Match Team Countries` and renders collapsible country picker tray cleanly for the `234px` Editor rail.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/ui/map-selector-control.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/ui/MapSelectorControl.ts` and add styles in `src/style.css`**
  - Strictly `.textContent`-only DOM using minimal `FakeElement`-compatible primitives (`createElement`, `appendChild`, `textContent = ''`, `classList`, `dataset`, `disabled`, `addEventListener`).
  - Export `PROCEDURAL_PRESET_OPTIONS` and `formatMapSummary(preset, countryMap, resolvedCountries?)` for Lobby guest summaries & toasts.
  - Add clean, cohesive CSS in `src/style.css` for `.map-selector`, `.map-mode-bar`, `.country-chip-grid` (3-column full, 2-column compact inside `234px` editor rail, `max-height: 168px`, `overflow-y: auto`), `.country-mix-chips`, and `.country-flag-chip`.

- [ ] **Step 4: Run tests and verify pass**
  Run: `npx vitest run tests/ui/map-selector-control.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add src/ui/MapSelectorControl.ts src/style.css tests/ui/map-selector-control.test.ts && git commit -m "feat(ui): add shared pure-DOM MapSelectorControl for procedural and country maps"`

---

## Task 8: Wire `SetupOverlay`, `LobbyOverlay`, `EditorOverlay` & `main.ts`

**Files:**
- Modify: `src/ui/SetupOverlay.ts`
- Modify: `src/ui/LobbyOverlay.ts`
- Modify: `src/ui/EditorOverlay.ts`
- Modify: `src/main.ts`
- Modify: `tests/ui/ui-overlays.test.ts`, `tests/ui/lobby-overlay.test.ts`, `tests/ui/team-panel.test.ts`

- [ ] **Step 1: Wire `SetupOverlay.ts`**
  - Replace hardcoded 4-preset strip with `MapSelectorControl` (`allowTeamCountries: true`).
  - Add `countryMap?: CountryMapConfig` to `PreviewParams` and `MatchConfig` emission.
  - Implement stateless suggested biome switching (Section 2.4): auto-apply `defaultBiome` on Single Country selection only when current biome matched the previous country's default or when entering Single Country from a procedural preset.
  - Deduplicate `onPreviewChange` using a serialized resolved-map key (`seed|preset|biome|mapSize|resolvedKey`) so team edits only rebuild the 3D preview when `Match Team Countries` resolved countries actually change.
  - Propagate `selectedCustomMapId !== null` into `mapSelector.setDisabled(...)`.

- [ ] **Step 2: Wire `LobbyOverlay.ts`**
  - Host view: embed `MapSelectorControl` (`allowTeamCountries: true`), emitting **one atomic `onUpdateConfig({ preset, countryMap, biome? })`** per interaction and honoring `customMapSummary !== null` disabled state.
  - Both host & guest views: compute live resolved team countries via `resolveCountryMap(room.configSummary.countryMap, room.teamSlots, room.configSummary.seed)` on every `room_state` update so guest summary & host chips refresh immediately when any teammate changes nations.

- [ ] **Step 3: Wire `EditorOverlay.ts` & `src/main.ts`**
  - `EditorOverlay.ts`: keep `Flat Island` & `Blank Ocean` quick buttons; add compact `MapSelectorControl` (`compact: true, allowTeamCountries: false`) + **`Generate`** button invoking `onGenerateTerrain({ preset, countryMap })`.
  - `src/main.ts`:
    - Update default `previewParams.preset = DEFAULT_ISLAND_PRESET` and store `previewCountryOwnerMask: Int8Array | null` alongside `previewGrid`.
    - Update `rebuildPreviewIsland` to resolve `countryMap` when `preset === 'country'` and capture `previewCountryOwnerMask`.
    - Fix `canReusePreview` (`main.ts:1904`) to compare the **resolved** country map key (`countryMapKey(resolved)`) and pass `existingOwnerMask` into `new MatchEngine(safeConfig, matchGrid, matchOwnerMask)` so local matches preserve Homeland Spawns and never reuse a stale country preview (including Quick Play!).
    - Forward `previewParams.countryMap` when opening `EditorSession` from Setup (`main.ts:1710-1735`), and wire `onGenerateTerrain` to `editorSession.applyProceduralTemplate(preset, editorSession.biome, generateRandomSeed(), countryMap)` with descriptive toast & full `Ctrl+Z` undo.

- [ ] **Step 4: Update & expand UI overlay tests**
  - Update `tests/ui/ui-overlays.test.ts`, `tests/ui/lobby-overlay.test.ts`, and `tests/ui/team-panel.test.ts` to new preset IDs + add tests for Single Country selection, stateless biome suggestion + manual override preservation, Country Mix (`Islands`/`Joined`, `Match Team Countries`, `Random Mix`), preview deduplication, custom-map disable state, and Lobby guest live team-country display.

- [ ] **Step 5: Run UI tests**
  Run: `npx vitest run tests/ui`
  Expected: ALL PASS.

- [ ] **Step 6: Commit**
  `git add src/ui src/main.ts tests/ui && git commit -m "feat(ui,app): integrate organic landforms and mix-and-match country maps into Setup, Lobby, and Editor"`

---

## Task 9: Full Verification, Live 3D Visual Check & Backlog Closure

**Files:**
- Modify: `backlog/tasks/task-17 - New-generated-terrain-kinds.md` (mark done with summary)

- [ ] **Step 1: TypeScript & production build check**
  Run: `npx tsc --noEmit && npm run build`
  Expected: 0 TypeScript errors, clean client + server build.

- [ ] **Step 2: Full Vitest suite (including multiplayer loopback integration)**
  Run: `npm test` (and `npx vitest run tests/server/multiplayer-integration.test.ts` with `BypassSandbox: true` if loopback TCP is blocked in sandbox).
  Expected: 100% test files and tests PASS with 0 failures.

- [ ] **Step 3: Live Browser 3D Visual & Interactive Playtest**
  - Start dev server (`npm run dev`) + server if testing Lobby.
  - Use the browser subagent to visually inspect:
    1. Setup 3D diorama previews of `shattered_archipelago`, `fjord_strait`, `canyon_mesa`, Single Countries (`Italy`, `Japan`, `USA`, `UK`), Country Mix `Islands` (`Match Team Countries`), and Country Mix `Joined` (`Italy + Japan`).
    2. Launching a local `Match Team Countries` (`Islands`) match and confirming teams spawn on their own country islands.
    3. Level Editor right rail (`234px`) generating a country map and undoing with `Ctrl+Z` without UI overflow.
  - Inspect screenshots via `read_file` and fix any visual or UX blemishes found.

- [ ] **Step 4: Update `TASK-17` backlog item & commit**
  Update `backlog/tasks/task-17 - New-generated-terrain-kinds.md` status to Done and commit.
