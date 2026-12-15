# CountryBall Warfare — Sub-Project 2 Design Spec: Interactive 3D Voxel Level Editor

**Date:** 2026-12-14  
**Scope:** Sub-Project 2 of 2 — Full 3D Voxel Level Editor built on top of Sub-Project 1's dynamic multi-size `VoxelGrid` (`Small 128×64×128`, `Medium 192×72×192`, `Large 256×80×256`), featuring 7 sculpting/spawn tools, sparse delta + RLE snapshot Undo/Redo, hybrid-RLE `.cbmap` serialization, `localStorage` saved-map library, Export/Import, and 1-click **Play Map ↔ Edit Map** iteration.  
**Base Branch / Worktree:** `feat/countryball-warfare` (`/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/countryball-warfare`)

---

## 1. Architecture Overview & Global Constraints

All project-wide invariants remain strictly enforced:
- `src/sim/` (including `src/sim/editor/`) MUST NOT import `three`, `window`, `document`, `btoa`/`atob`, `Buffer`, or Web Audio APIs.
- Fixed simulation timestep (`FIXED_DT = 1 / 60`s) and frame delta clamping (`<= 0.1s`) remain untouched.
- Zero Pointer Lock anywhere; all overlay buttons `.blur()` immediately on click; hotkeys strictly yield when an `<input>`, `<select>`, `<textarea>`, or contentEditable element has focus.
- Strict GPU resource hygiene: dispose old geometries, materials, and textures on every board/frame resize and when leaving/disposing the editor renderer.
- Single shared WebGL viewport: the Editor reuses `DioramaScene`, `VoxelMesher` (incremental dirty-chunk remeshing at 60 FPS), and `HybridCamera` so sculpted maps are 100% WYSIWYG with live matches.

---

## 2. `.cbmap` Serialization, `localStorage` Library & Custom Spawn Pins

### Data Model (`src/sim/editor/CustomMapFormat.ts`)
```ts
export interface CustomSpawnPin {
  id: string;
  x: number;                // integer column + 0.5
  y: number;                // integer standing foot Y (surfaceY + 1)
  z: number;                // integer column + 0.5
  teamIndex: number | null; // null = Any Team, or 0..3 = Team 1..4
}

export interface CustomMapData {
  version: 1;
  id: string;
  name: string;             // trimmed, 1..40 chars
  mapSize: MapSizeId;       // 'small' | 'medium' | 'large'
  biome: BiomeId;
  waterLevel: number;       // clamped [2.0 .. 14.0]
  spawns: CustomSpawnPin[]; // max 20 pins
  voxelsRleBase64: string;  // hybrid RLE -> pure-TS RFC-4648 base64
  updatedAt: number;
}
```

### Hybrid RLE + Pure-TS Base64 Codec (`CustomMapFormat.ts`)
- **Encoding:** Iterates `grid.rawData()` linearly:
  - **Short run (`1..16` voxels):** 1 byte `((len - 1) << 3) | (mat & 0x07)` (high bit `0`). Worst-case alternating noise stays `1.0×` (zero expansion!).
  - **Long run (`17..65536` voxels):** 3 bytes `[0x80 | (mat & 0x07), (len - 1) & 0xff, ((len - 1) >> 8) & 0xff]` (high bit `1`). Compresses a `256×80×256` (`5.24MB`) voxel island to **~15–45KB** base64!
- **Pure-TS Base64:** Self-contained `Uint8Array <-> string` RFC-4648 codec with zero `btoa`/`atob`/`Buffer` calls and zero spread-call stack overflow risk.
- **Strict Validation & Zip-Bomb Protection (`parseCustomMapJson`):**
  - Rejects raw inputs `> 2MB` before `JSON.parse`.
  - Validates `version === 1`, valid `mapSize` / `biome`, finite clamped `waterLevel ∈ [2.0 .. 14.0]`, valid `VoxelMaterial ∈ [0..7]`.
  - Checks cumulative decoded length incrementally during RLE decode and aborts immediately if it exceeds `sizeX * sizeY * sizeZ` (preventing zip-bomb OOM), and requires exact final byte count `=== sizeX * sizeY * sizeZ`.
  - Forces `y = 0` to `VoxelMaterial.BEDROCK` on decode, sanitizes `name` (`1..40` chars), deduplicates/clamps up to `20` spawns, and returns `{ ok: true, map, grid } | { ok: false, error }`.

### Atomic `localStorage` Library & File Export/Import (`src/storage/CustomMapStore.ts`)
- Metadata index key: `cbw:custom-maps:v1` (`CustomMapMeta[]` sorted by `updatedAt` desc: `{ id, name, mapSize, biome, waterLevel, spawnCount, updatedAt }`).
- Per-map payload key: `cbw:map:<id>` (serialized `CustomMapData` JSON).
- **Atomic Write Order:** Always write `cbw:map:<id>` *first* inside `try/catch`; update `cbw:custom-maps:v1` *only* after payload write succeeds so `QuotaExceededError` never leaves a broken ghost entry in the list.
- **Corruption Recovery:** `loadMap(id)` validates via `parseCustomMapJson`; if missing/corrupt, returns `{ ok: false, error }` cleanly and `deleteMap(id)` cleans both keys.
- **Export / Import & Save-In-Place:** First **Save** on a new map generates and stores a persistent `session.mapId` (`map_<timestamp>_<rand>`) so subsequent Saves update in place without duplicates. Export downloads `<slug>.cbmap` (UTF-8 JSON); Import reads `.cbmap`/`.json` (`<= 2MB`), parses via `parseCustomMapJson`, assigns a fresh `id` whenever the imported `id` collides with an existing saved map (so imports never silently overwrite existing work), and surfaces clear inline error toasts on invalid files.

### `VoxelGrid.clone()`, Walnut Frame Scaling & Match Integration
- **`VoxelGrid.clone(): VoxelGrid`:** Allocates a same-size `VoxelGrid`, copies `rawData().slice()`, and calls `markAllDirty()`.
- **Walnut Tabletop Frame Height (`DioramaScene.ts`):** Adds `setBaseWaterLevel(baseWaterLevel: number)` (and optional `baseWaterLevel` parameter on `resizeBoard`) scaling the walnut border frame lip to `Math.max(7.2, baseWaterLevel + 1.4)` so custom water levels up to `14.0` always remain cleanly framed by the wooden diorama box.
- **`MatchConfig` & `MatchEngine`:**
  - `MatchConfig` gains optional `customWaterLevel?: number`, `customSpawns?: CustomSpawnPin[]`, `customMapId?: string`, `customMapName?: string`.
  - `MatchEngine` uses `config.customWaterLevel` when provided (falling back to preset `initialWaterLevel`).
  - `spawnInitialUnits()` validates each `customSpawns` pin against current terrain + `waterLevel` (`y >= waterLevel + 0.5`, solid floor at `y - 1`, `3` clear `AIR` voxels at `y..y+2`, inside horizontal margins). Priority: (1) team-matched valid pin (`pin.teamIndex === entry.teamIndex`), (2) valid `"Any Team"` pin (`pin.teamIndex === null`), (3) `findSpawnPoints(...)` fallback (excluding spots within `4` voxels of already-used custom pins). Pins assigned to `teamIndex >= config.teams.length` are ignored.
  - **`customGridTemplate` for Rematch:** `src/main.ts` retains an un-cratered `VoxelGrid` clone when launching a custom map so **"Rematch (Same Map)"** resets craters cleanly while **"New Random Island"** clears custom map metadata and generates a fresh procedural island.

---

## 3. 3D Voxel Brush Suite, Sparse Delta Undo/Redo & `EditorSession`

### 7 Editor Tools (`src/sim/editor/VoxelBrush.ts`)
All voxel edits clamp to `x ∈ [1 .. sizeX - 2]`, `y ∈ [1 .. sizeY - 3]`, `z ∈ [1 .. sizeZ - 2]` (preserving `y = 0` `BEDROCK`, outer 1-voxel ocean seal, and 2 voxels of top headroom):
1. **`add`:** Stamps selected material (`GRASS`, `DIRT`, `ROCK`, `SAND`, `SNOW`, `CHARRED`) centered at `hitPoint + hitNormal * (radius * 0.45)`. Enforces minimum drag travel spacing `Math.max(1.0, radius * 0.55)` from previous dab center to prevent vertical stalagmite runaway during drags (fresh clicks stamp immediately for intentional tower building).
2. **`carve`:** Sets voxels to `AIR` centered at `hitPoint - hitNormal * (radius * 0.35)`.
3. **`tunnel`:** Carves a smooth cylindrical shaft (`radius`, length `radius * 2.5`). Defaults to **Level (Horizontal XZ)** alignment along the camera's XZ forward vector so boring walkable horizontal tunnels through mountains is effortless; includes a toggle for **Free 3D** (camera look ray) for sloped ramps and shafts.
4. **`paint`:** Recolors existing solid non-bedrock voxels inside the brush volume to the active material without altering geometry.
5. **`raise`:** Raises each terrain column inside horizontal `radius` by `+1` voxel (preserving top material and backfilling `DIRT`/`ROCK`).
6. **`flatten`:** Locks `targetY` on `pointerdown` and brings every column inside horizontal `radius` toward `targetY` (filling below, clearing above); dragging raycasts against the locked horizontal plane `y = targetY` for effortless bridges and flat plateaus.
7. **`spawn`:** Left-click dry top-facing surface (`hitNormal.y > 0.5`) to place a `CustomSpawnPin` (`teamIndex: null | 0..3`, max 20 pins; `3` clear `AIR` voxels above the floor guarantees `>= 0.6` physics headroom for `UNIT_COLLISION_RADIUS = 1.2` across all 16 nations, including inside caves), or Left-click an existing pin within `1.8` voxels (or press `[Delete]`/`[Backspace]` while hovering it, or click `×` in the Spawn list) to delete it. Reject placing a second pin within `< 2.5` voxels of an existing pin so countryballs never spawn overlapping. Right-drag stays strictly reserved for camera orbit.

- **Shapes & Radius:** `sphere`, `cube`, `cylinder`; radius `1..10` (`[` / `]` or slider).
- **Smart Surface Auto-Grass (default ON for `add`/`raise`):** When stamping `GRASS`, places `GRASS` only on exposed top voxels and `DIRT`/`ROCK` below, plus runs a local bounding-box post-pass converting any newly buried `GRASS` (solid voxel directly above) to `DIRT` so buried grass never appears inside tunnels or craters!

### Sparse Delta + RLE Snapshot Undo/Redo (`src/sim/editor/EditorHistory.ts`)
- Capped at **40 entries** (FIFO eviction), supporting three compact entry kinds:
  - `voxels`: packed `Uint32Array(indices)`, `Uint8Array(before)`, `Uint8Array(after)` for an entire drag stroke (`beginStroke` -> `applyDab*` -> `commitStroke`).
  - `spawns`: `{ before: CustomSpawnPin[]; after: CustomSpawnPin[] }`
  - `water`: `{ before: number; after: number }`
  - `snapshot`: `{ beforeRle: Uint8Array; afterRle: Uint8Array; spawnsBefore: CustomSpawnPin[]; spawnsAfter: CustomSpawnPin[]; waterBefore: number; waterAfter: number }` (~20–45KB!) so clicking **Blank Ocean**, **Flat Island**, or **Procedural Island** is **100% undoable with `Ctrl/Cmd+Z`**!
- `undo()` / `redo()` mutate `grid` directly, mark only touched chunks dirty (instant 60 FPS!), and return `{ gridChanged, spawnsChanged, waterChanged }`.

### Authoritative `EditorSession` (`src/sim/editor/EditorSession.ts`)
- Owns `grid`, `mapId`, `name`, `mapSize`, `biome`, `waterLevel`, `spawns`, `history`, tool/shape/material/radius/autoGrass/tunnelMode/spawnTeam, and `dirty` flag.
- **Starter Templates (all pushable as undoable `snapshot` entries):**
  - `applyProceduralTemplate(preset, biome, seed)`
  - `applyFlatIslandTemplate()` (clean centered rounded plateau at `waterLevel + 6`)
  - `applyBlankOceanTemplate()` (`y = 0` `BEDROCK` under `waterLevel`)
- **Non-Destructive Center-Copy Resize (`resizeMapSize(nextSize)`):** Allocates new `VoxelGrid`, center-copies existing voxels & translated Spawn Pins into the new board (padding with `BEDROCK`/water if growing, cropping cleanly if shrinking — with `wouldCropSolidTerrain(nextSize)` helper so UI can warn before cropping), and resets history.
- **Real-Time Spawn Pin Validator (`validateSpawnPin(pin)` & `hasPlayableDryLand(minSpawns)`):** Live validity check (`valid`, `'submerged'`, `'blocked'`, `'out_of_bounds'`) plus pre-flight dry-land check (`>= 2` valid spawnable dry spots) before launching **"Play Map"**.

---

## 4. 3D Viewport Interaction, `EditorRenderer`, `EditorOverlay` & Match Flow

### 3D Editor Visuals (`src/render/EditorRenderer.ts`)
- **Ghost Brush Cursor:** Translucent `Sphere` / `Box` / `Cylinder` + crisp wireframe outline tinted by active tool (`add` emerald, `carve`/`tunnel` crimson, `paint` active swatch color, `raise`/`flatten` amber), updated on hover via `raycastVoxels`. Because `y = 0` is solid `BEDROCK` across the entire board, for `add`, `raise`, and `flatten` whenever `!hit.hit || hit.point.y < waterLevel`, intersect the camera ray with the horizontal plane `y = Math.floor(waterLevel)` (or locked `y = flattenTargetY` during a `flatten` drag) so sculpting on Blank Ocean immediately builds dry land right at sea level!
- **Interior X-Ray Cutaway (`[X]`):** Reuses `diorama.fogTexture.setCutaway(true, cursorPos)` when toggled ON in the editor so players can inspect caves & underground bunkers while sculpting (strictly reset to `false` on exit).
- **3D Spawn Pin Markers:** Color-coded pole + glowing base ring + pennant flag (`TEAM_COLORS[teamIndex]` for Teams 1–4, gold/white for `"Any Team"`), turning pulsing red with warning ring whenever `validateSpawnPin(pin)` reports invalid. Strict `.dispose()` on all geometries/materials.

### Camera & Viewport Controls (`src/render/HybridCamera.ts`, `src/main.ts`)
- Clean 3-mode app lifecycle in `src/main.ts`: `'setup' | 'editor' | 'match'`.
- `HybridCamera` gains `setMinDistance(minDist)` (`14` in Editor, `22` in Match), `panWorld(dx, dz)` for smooth `[WASD]` horizontal panning, and `adjustTargetY(dy)` for `[Q/E]` vertical pivot elevation adjustment (`[2 .. boardSizeY - 4]`) so sculpting tall fortresses and deep bunkers feels effortless.
- **No Pointer Lock; Zero Conflict:**
  - `Left-click / Left-drag`: sculpt / paint / place or toggle Spawn Pin (with `commitStroke()` guaranteed on both `window` `pointerup` and `window.blur`).
  - `Right-drag`: orbit camera.
  - `Middle-drag`, `Shift + Left-drag`, or `[WASD]`: pan horizontally; `[Q/E]`: adjust pivot elevation; `Wheel / Pinch`: zoom.
  - Hotkeys: `[1–7]` tools, `[` / `]` radius `1–10`, `[Ctrl/Cmd+Z]` Undo, `[Ctrl/Cmd+Shift+Z]` / `[Ctrl/Cmd+Y]` Redo, `[X]` X-Ray Cutaway, `[Delete]`/`[Backspace]` delete hovered Spawn Pin.

### Two-Zone Clutter-Free `EditorOverlay` & Setup/Match Integration (`src/ui/EditorOverlay.ts`, `SetupOverlay.ts`, `EndOverlay.ts`)
- **`EditorOverlay` Layout (`pointer-events: none` backdrop, `pointer-events: auto` panels):**
  - **Compact Top Bar (fits cleanly down to `1024px`):** Map Name input, Undo / Redo, **Save**, **Export**, **Import**, **Play Map** (primary CTA), **Back**.
  - **Left Tool Rail:** 7 tools (`Add`, `Carve`, `Tunnel`, `Paint`, `Raise`, `Flatten`, `Spawn`), Shape pills (`Sphere / Cube / Cylinder`), Radius slider (`1–10`), Material swatches (`Grass / Dirt / Rock / Sand / Snow / Charred`), context toggles (`Auto-Grass`, `Tunnel: Level / Free 3D`, `Spawn Team: Any / T1–T4`, `X-Ray [X]`).
  - **Collapsible Right Map Panel:** Map Size (`Small / Medium / Large`), Biome (`Temperate / Alpine / Desert / Volcanic` — changing Biome calls `diorama.mesher.setBiome(biome)` AND `session.grid.markAllDirty()` so baked chunk vertex colors repaint immediately and marks `session.dirty = true`), Water Level slider (`2..14` — live ocean preview on `input`, single undo entry + walnut frame height rebuild on `change`), Starter Templates (`Procedural`, `Flat Island`, `Blank Ocean`), and Spawn Pins list (`×` delete + validity badges).
  - **Bottom Status Strip:** Live cursor `(x, y, z)`, Spawn Pin count (`valid / total`), unsaved badge, inline toast feedback, and compact controls hint.
- **Setup & Match Integration:**
  - `SetupOverlay` adds a **`Level Editor`** button in the header and a **Map Source** section (`Procedural Island` vs. **Custom Maps** list with live 3D diorama preview, `Edit`, `Import .cbmap`, and `Delete`).
  - Clicking **"Play Map"** checks `hasPlayableDryLand(2)` (showing an inline toast if empty ocean), keeps the live `EditorSession` in memory, and launches `MatchEngine` with `editorSession.grid.clone()`.
  - `EndOverlay` (Pause & Match Over) adapts cleanly when playing a custom map (`isCustomMap`): Match Over shows **`Rematch (Same Map)`** (`onRestartSameSeed()`, reloading the un-cratered custom grid clone) + **`Edit Map`** + **`Back to Setup`**; Pause renames `"Restart Same Seed"` → `"Restart Custom Map"` and adds **`Edit Map`** — returning straight to the preserved `EditorSession` (with unsaved edits + Undo history intact!) or loading the saved custom map if launched from Setup.

---

## 5. Verification Strategy
1. **Vitest Suites:**
   - `tests/sim/custom-map-format.test.ts`: pure-TS base64, hybrid RLE round-trip across all 3 sizes, `< 150KB` compression on `256×80×256` island, zip-bomb & malformed JSON rejection, `y = 0` `BEDROCK` enforcement.
   - `tests/sim/voxel-editor.test.ts`: all 7 tools, `add` drag spacing, Auto-Grass buried-layer cleanup, Level vs. Free 3D tunnel, `flatten` plane lock, sparse delta + RLE template Undo/Redo (40-entry cap), non-destructive center-copy resize, `hasPlayableDryLand`, and custom Spawn Pin priority + `SpawnValidator` fallback in `MatchEngine`.
   - `tests/storage/custom-map-store.test.ts`: atomic write order under `QuotaExceededError`, list/load/delete, missing/corrupt payload recovery.
   - `tests/render/editor-renderer.test.ts` & `tests/ui/editor-overlay.test.ts`: brush preview, spawn pin validity colors, debounced water slider undo, `.blur()` hygiene, and Setup custom-map switching.
2. **Build & Live Browser Verification:**
   - `npm test && npm run build` (0 TS errors, all suites green).
   - Live browser verification on Vite (`--port 5179 --strictPort`): open Level Editor from Setup, sculpt a hill, bore a horizontal tunnel with X-Ray cutaway, place Spawn Pins, adjust Water Level (verifying walnut frame scales), Save map, click **Play Map**, verify custom terrain + spawn pins in live match, open Pause → **Edit Map**, and verify 0 console/WebGL errors.
