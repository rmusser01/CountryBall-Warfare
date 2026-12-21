# Forts Mode — Part 2 (Level Editor Fort Authoring) Design Spec

**Date:** 2026-12-20  
**Branch:** `feat/forts-mode-editor` (stacked on `feat/forts-mode` `bdec4c2`)  
**Backlog Reference:** `TASK-3` (Part 2 of 2 — Acceptance Criterion `#5`: Level Editor support for placing Fort Stronghold / Build Slot markers in `.cbmap` files)  
**Scope:** Enable authoring, previewing, saving, sharing, playtesting, and playing custom **Forts Siege** maps (`.cbmap` v1) across the Level Editor, local `CustomMapStore`, LAN `MapLibrary`, `SetupOverlay`, `LobbyOverlay`, `MatchEngine`, and authoritative `GameRoom` online matches.

---

## 1. Goals & Non-Goals

### Goals
1. **Backward-Compatible `.cbmap` v1 Schema:** Add optional `fortSlots?: FortSlotDef[]` and optional cached `fortTeamCount?: number` to `CustomMapData` (`CUSTOM_MAP_VERSION = 1`), keeping existing `.cbmap` files byte-identical and 100% compatible.
2. **Fluid Editor Authoring (`FortSlotGraph` + `EditorSession` + `EditorHistory`):**
   - Place/remove **Keep Markers** (`8`), **Build Slot Markers** (`9`, Team 1–4 or Neutral Contested), and **Bridge Links** (`0`, two-click `Slot A → Slot B`).
   - Auto-link dry-land neighbors scaled by map size with 2-voxel line-segment water/cliff sampling.
   - Optional **Mirror X (`M`)** toggle with footprint-aware center-seam rules and shared-center bridge mirroring (`A → center_0` mirrors to `A' → center_0`).
   - Load any of the 3 **Fort Templates** (`Twin Citadels`, `Siege Causeway`, `Highland Bastion`, `2–4` teams) directly as editable Level Editor starters (bare flattened plateaus + markers, Keeps NOT baked into voxels).
   - Full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`) for Fort markers, links, Mirror-X pairs, and terrain-stroke auto-snapping.
3. **Live 3D Editor Visuals (`EditorRenderer`):** Translucent `13×13` Keep ghosts + team banners, `7×7` octagonal slot pads, land-link lines, dashed cyan bridge arcs (`computeLineDistances()`), hover + Mirror-X ghosts, red invalid warnings, and strict GPU `.dispose()`.
4. **Dual-Mode Custom Fort Maps Everywhere:** Fort-ready `.cbmap` maps (`fortTeamCount >= 2`) earn a gold `🏰 FORTS (KT)` badge in Setup, Online Lobby, and Map Library, play in **both** `Forts Siege` (`2..K` teams) and `Classic Skirmish`, preview with Keeps stamped on a cloned grid, and playtest directly from the Editor (`Playtest Forts` / `Playtest Classic`).

### Non-Goals
- Bumping `.cbmap` to `version: 2`.
- Baking destructible Keep voxels into saved `.cbmap` terrain (Keeps are always stamped fresh by `FortSystem.initializeKeeps` at match/preview start).
- Per-slot custom building restrictions or custom resource rules.

---

## 2. Hard Invariants

- **`src/sim/` stays 100% pure TypeScript:** Zero `three`, DOM, Web Audio, `btoa`/`atob`, `Buffer`, or `Math.random()`.
- **`y = 0` bedrock is never carved** and `VoxelMaterial` remains strictly `0..7`.
- **Non-overlapping Fort footprints (Part 1 parity):** Every `(keep, any)` pair has Chebyshev distance `≥ 11`, every `(nonKeep, nonKeep)` pair has Chebyshev distance `≥ 8`, Keep centers stay inside `[6 .. sizeX - 7] × [6 .. sizeZ - 7]`, and Slot centers stay inside `[3 .. sizeX - 4] × [3 .. sizeZ - 4]`.
- **No template grid mutation:** Preview Keep stamping and match/rematch launches ALWAYS clone `activeCustomGridTemplate.clone()` before stamping Keeps.
- **No Pointer Lock conflicts:** Fort tools (`8`, `9`, `0`) operate in Tabletop Orbit mode only; clicking a Fort tool button exits Creative Fly mode cleanly.
- **Strict GPU `.dispose()`:** All geometries and materials in `EditorRenderer`'s Fort markers & link lines are disposed on rebuild, `clear()`, and `dispose()`; links rebuild only when `fortSlotsVersion` changes (never per frame).
- **UI discipline:** Every button calls `.blur()` on click; hotkeys yield when `isEditableElementFocused()`.

---

## 3. Data Format, `FortSlotGraph` & `MatchEngine` Custom Fort Boot

### 3.1 `.cbmap` v1 Schema (`src/sim/editor/CustomMapFormat.ts`)
- `MAX_CUSTOM_FORT_SLOTS = 36`
- Extend `CustomMapData` (keeping `version: 1`):
  ```ts
  fortSlots?: FortSlotDef[];
  fortTeamCount?: number;
  ```
- **`serializeCustomMap`:** Omits `fortSlots` and `fortTeamCount` when `fortSlots` is empty/undefined (keeping Classic `.cbmap` output unchanged).
- **`deserializeCustomMap`:**
  1. Decodes `voxelsRleBase64` into `VoxelGrid` first.
  2. Sanitizes `fortSlots` (`≤ 36` entries, finite clamped integer `x/y/z`, `ownerTeamIndex` in `0..3 | null`, boolean `isKeep`, bounded unique `id`, valid non-self `bridgeTargetSlotId` pointing to another sanitized slot, non-Keep bridge sources).
  3. Runs `recomputeFortSlotNeighbors(slots, grid, waterLevel)` on the decoded grid so untrusted/hand-edited JSON never introduces broken or asymmetric neighbor graphs.
  4. Computes authoritative `fortTeamCount = validateCustomFortSlots(slots, grid, waterLevel).teamCount`.
- **Metadata (`CustomMapMeta`, `CustomMapSummary`):**
  - Optional `fortTeamCount?: number` (`0` = Classic-only, `2..4` = Forts-ready).
  - `CustomMapStore.extractMeta` and `MapLibrary.listMaps` use cached `map.fortTeamCount` when valid, else fast zero-decode `countStructuralFortTeams(map.fortSlots)`.

### 3.2 Pure-TS `FortSlotGraph` (`src/sim/editor/FortSlotGraph.ts`)
1. **Map-Size Scaled Radii:**
   - Land proximity radius: `Small (128) → 28v`, `Medium (192) → 36v`, `Large (256) → 44v` (`Math.round(28 + ((sizeX - 128) / 128) * 16)` clamped `[28..48]`).
   - Bridge max span: `Small → 36v`, `Medium → 54v`, `Large → 72v` (`Math.round(36 * (sizeX / 128))`).
2. **`recomputeFortSlotNeighbors(slots, grid, waterLevel)`:**
   - Resets `neighbors = []` on all slots and adds symmetric undirected edges:
     - **Explicit Bridge Links:** Whenever `A.bridgeTargetSlotId === B.id`, links `A ↔ B` (works across water/chasms).
     - **Dry-Land Proximity Links:** For any pair `(A, B)` within land proximity radius (and without an explicit bridge link between them) where either `A.ownerTeamIndex !== null && A.ownerTeamIndex === B.ownerTeamIndex` OR (`(A.ownerTeamIndex === null || B.ownerTeamIndex === null)` and `!A.isKeep && !B.isKeep`), sample every **2 voxels** along segment `A → B` verifying dry walkable land (`surfaceY >= waterLevel + 1` and no `> 8v` vertical drop between adjacent samples). Link `A ↔ B` only if the full dry-land check passes.
3. **Two-Layer Validation:**
   - **`countStructuralFortTeams(fortSlots?: readonly FortSlotDef[]): number`** (fast, zero grid decode): Returns `K ∈ [2..4]` if slots have contiguous unique Keeps for teams `0..K-1` and satisfy `(keep, any) ≥ 11` and `(slot, slot) ≥ 8` separation, else `0`.
   - **`validateCustomFortSlots(slots, grid, waterLevel): FortValidationReport`** (full terrain-aware check):
     - Returns `{ ready: boolean; teamCount: number; issues: string[]; slotStatuses: Map<string, FortSlotValidationStatus> }` where `FortSlotValidationStatus = 'valid' | 'out_of_bounds' | 'overlap' | 'invalid_pad' | 'bad_bridge' | 'duplicate_keep'`.
     - Verifies board-edge margins (`[6..sizeX-7]` Keeps, `[3..sizeX-4]` Slots), Keep/Slot non-overlap (`≥ 11` / `≥ 8`), `measurePadSupport(grid, slot, waterLevel, slot.isKeep ? 6 : 3).buildable === true`, valid bridge spans (`!isKeep`, target exists, `dist <= maxBridgeSpan`), and `2..4` contiguous valid Keeps (`0..K-1`).
4. **Mirror-X Geometry (`mirrorSlotAcrossX`):**
   - `mirroredX = gridSizeX - 1 - Math.floor(slot.x)`, team swap `0 ↔ 1`, `2 ↔ 3`, Neutral `null → null`.
   - Footprint-aware seam rules:
     - `fort_keep` requires `|x - (sizeX - 1) / 2| >= 6` under Mirror-X (prevents `< 11v` Keep overlap).
     - Team `fort_slot` requires `|x - (sizeX - 1) / 2| >= 4.5` under Mirror-X (prevents `< 8v` overlap).
     - Neutral `fort_slot` within `< 4.5v` of center places a single centered neutral slot (no duplicate mirror).
   - Mirrored Bridge Links resolve `A'` / `B'` to the nearest slot within `2.5v` of `mirrorSlotAcrossX(...)` — when `B` is centered (`B' === B`), linking `A → B` automatically links `A' → B` in one click.

### 3.3 `MatchEngine` Custom Fort Boot (`src/sim/game/MatchEngine.ts`)
- Extend `MatchConfig` with optional `customFortSlots?: FortSlotDef[]`.
- When `config.gameMode === 'forts'` and `customGrid` + `config.customFortSlots` are supplied:
  - Validate via `validateCustomFortSlots(config.customFortSlots, customGrid, customWaterLevel)`.
  - If `validation.ready && validation.teamCount >= config.teams.length`:
    - Filter `customFortSlots` to `slot.ownerTeamIndex === null || slot.ownerTeamIndex < config.teams.length` (dropping bridge links to excluded slots and recomputing neighbors), so a **4-Keep custom map works cleanly in 2-, 3-, or 4-team Forts matches**.
    - Pass active slots to `new FortSystem(activeSlots, config.teams.length)` and call `fortSystem.initializeKeeps(this.grid, this.waterLevel)` to stamp fresh destructible `13×13` Keeps.
    - **Spawns:** Use `config.customSpawns` (skipping pins inside any Keep's `< 8` exclusion box); for any team lacking sufficient custom spawns, auto-generate dry courtyard spawns around that team's authored Keep (reusing `collectTeamSpawnAnchors` exported cleanly from `FortMapGenerator.ts`).
  - Defensive fallback: if `customFortSlots` is invalid or has `< config.teams.length` Keeps, fall back cleanly to `generateFortArena` so `MatchEngine` never crashes.

---

## 4. Level Editor Session, History & 3D Rendering

### 4.1 `EditorSession` & `EditorHistory` (`VoxelBrush.ts`, `EditorSession.ts`, `EditorHistory.ts`)
- `EditorToolId` adds `'fort_keep' | 'fort_slot' | 'fort_bridge'`.
- `EditorSession` adds:
  - `fortSlots: FortSlotDef[] = []`, `fortSlotsVersion = 0`
  - `fortOwnerTeam: number | null = 0` (`0..3`, or `null` for Neutral on `fort_slot`)
  - `fortMirrorX = false`
  - `fortBridgeSourceId: string | null = null`
  - `toggleFortKeep(hitPoint)`, `toggleFortSlot(hitPoint)`, `clickFortBridge(hitPoint)`, `clearFortSlots()`, `getFortValidation()`, `previewFortPlacement(hitPoint)` (returning `{ valid, reason?, primarySlot, mirroredSlot? }` without mutating terrain!).
  - `loadFortTemplate(template: FortTemplateId, teamCount: 2 | 3 | 4, seed?: string)`: calls `generateFortArena(...)` (which already leaves Keep plateaus bare!), populates `grid`, `waterLevel`, `fortSlots`, and `spawns` (`teamSpawnAnchors`), pushes a single `'snapshot'` history entry.
  - Terrain sync: `endStroke()` AND `undo()`/`redo()` (whenever `res.gridChanged`) re-snap dry Fort slots to `surfaceY + 1` and call `recomputeFortSlotNeighbors`.
- `EditorHistory` adds `{ kind: 'fort_slots'; before: FortSlotDef[]; after: FortSlotDef[] }` and includes `fortSlots` in `EditorSnapshot` / `EditorHistoryState` (`fortSlotsChanged: boolean` on `HistoryApplyResult`).

### 4.2 3D `EditorRenderer` (`src/render/EditorRenderer.ts`)
Add `fortMarkersGroup` with strict GPU disposal:
- **Keep Markers:** Translucent `13×13×7` wireframe/tinted Keep ghost + tall team flag banner (pulsing red when invalid).
- **Build Slot Markers:** Surface-aligned `7×7` octagonal tactical pad ring (team color, gold `#facc15` for Neutral, pulsing red when invalid, cyan highlight when selected as `fort_bridge` source).
- **Territory Graph Links (rebuilt ONLY when `fortSlotsVersion` changes):**
  - Land neighbor edges: semi-transparent solid surface lines.
  - Bridge links (`bridgeTargetSlotId`): elevated curved dashed cyan arcs (`LineDashedMaterial` + `line.computeLineDistances()`), plus live rubber-band line from `fortBridgeSourceId` to hover point while using `fort_bridge`.
- **Hover & Mirror-X Ghost Previews:** Shows `13×13` Keep or `7×7` Slot footprint in green (valid) / red (invalid) plus simultaneous mirrored counterpart ghost when `fortMirrorX` is enabled.

---

## 5. UI, Online Rooms, Playtest & Verification

### 5.1 `EditorOverlay.ts` & `main.ts`
- Add tools `8 · Keep`, `9 · Slot`, `0 · Bridge` (Orbit-mode hotkeys `8`, `9`, `0`; clicking any Fort tool exits Creative Fly mode cleanly).
- Fort context panel: Owner pills (`Team 1–4`, plus `Neutral` for `fort_slot`), **Mirror X (`M`)** toggle, **Clear Fort Markers** button, live **Forts Readiness** badge/issues list, and hover rejection reason in the status bar.
- Add **Fort Arena** starter (`Twin Citadels` / `Siege Causeway` / `Highland Bastion` + `2/3/4 Teams`) to the New Map / Starter panel.
- **Playtest:** When `fortValidation.ready === true`, expose **Playtest Forts** (primary, launches `gameMode: 'forts'` with `validation.teamCount` teams on `editorSession.grid.clone()`) alongside **Playtest Classic**; returning restores `editorSession` untouched. `EditorDraftStore` saves/restores `fortSlots` automatically.

### 5.2 `SetupOverlay.ts`, `LobbyOverlay.ts`, `GameRoom.ts` & `main.ts`
- Custom maps with `fortTeamCount >= 2` display a gold `🏰 FORTS (${fortTeamCount}T)` badge across Setup, Online Lobby, and Map Library.
- **Dual-Mode Support:**
  - Selecting a Fort-ready custom map allows **both** `Classic Skirmish` and `Forts Siege`.
  - Toggling `Forts Siege` preserves a Fort-ready custom map (only clears Classic-only maps with `fortTeamCount < 2`).
  - Never silently deletes user teams: disables `Add Team` above `fortTeamCount` and displays an inline warning + disables `Start Match` while `teams.length > fortTeamCount` (mirrored in `LobbyOverlay` & `GameRoom.startMatch`).
  - `buildPreviewIsland` and `startMatch` ALWAYS clone `activeCustomGridTemplate.clone()` before stamping preview/match Keeps.
- **Online Rooms (`GameRoom.ts`):**
  - `handleSetCustomMap` sets `customMapSummary.fortTeamCount`, preserves `gameMode: 'forts'` when `fortTeamCount >= 2`, enforces `teamSlots.length <= fortTeamCount` on `start_match`, and passes `customFortSlots` + `customGrid` into `MatchEngine`.

### 5.3 Verification & `TASK-3` Completion
- **Tests:** `fort-slot-graph.test.ts` (new), `custom-map-format.test.ts`, `editor-session.test.ts`, `forts-match-engine.test.ts`, `editor-renderer.test.ts`, `game-room-guards.test.ts`, `ui-overlays.test.ts`, `lobby-overlay.test.ts`, `editor-overlay.test.ts`.
- **Full Gate:** `npm test`, `tsc --noEmit`, `tsc -p tsconfig.server.json --noEmit`, `npm run build` (0 errors, 0 failures).
- **Live Browser Playtest:** Open Level Editor → load Fort starter / place mirrored Team 1 & Team 2 Keeps + Build Slots + Bridge link → verify 3D ghosts, dashed cyan bridge arcs, Undo/Redo → Save & **Playtest Forts** → verify Keeps stamp fresh, Build Tray works, and `0` JS/WebGL console errors.
- **Backlog:** Check `TASK-3` AC `#5` and mark `TASK-3` **Done**.

---

## 6. Review Refinements (Binding)

1. **Online Fog-of-War Zero-Spoiler `match_init.config`:** `GameRoom.startMatch()` MUST strip `customFortSlots` from the client-bound `match_init.config` (online clients receive all Fog-redacted fort slots/buildings exclusively through `FilteredMatchSnapshot.forts`), while `Protocol.ts` `validateMatchConfig` validates optional `customFortSlots` cleanly if present.
2. **Live Water-Level Re-Link & Pad Validation:** `EditorSession.setWaterLevel()` (and `undo()`/`redo()` when `res.waterChanged` is `true`) MUST re-run `recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel)` and increment `fortSlotsVersion` so 3D link lines and submerged-pad warnings update live.
3. **Fort Template Round-Trip Verification:** Loading all 3 Fort Templates (`Twin Citadels`, `Siege Causeway`, `Highland Bastion`) into `EditorSession` and round-tripping via `serializeCustomMap` → `deserializeCustomMap` MUST preserve `validation.ready === true`, `teamCount`, and every `bridgeTargetSlotId` (never downgrading explicit bridge links into plain land links).
4. **Deep-Clone `customFortSlots` in `cloneMatchConfig` (`src/main.ts`):** Clone every slot and its `neighbors.slice()` inside `cloneMatchConfig` so Setup, Match, and Rematch never share mutable arrays.
5. **Clear Stale `fortBridgeSourceId` (`EditorSession.ts`):** Reset `fortBridgeSourceId = null` whenever switching away from `fort_bridge`, removing the referenced slot, executing `undo()`/`redo()`, clearing fort slots, or loading a template/starter.
