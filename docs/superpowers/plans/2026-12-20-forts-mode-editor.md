# Forts Mode — Part 2 (Level Editor Fort Authoring) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add full Level Editor authoring for **Forts Siege** custom maps (`.cbmap` v1), including Keep/Build Slot/Bridge Link tools, Mirror X symmetry, Fort Template starters, 3D ghost/graph rendering, Undo/Redo, Playtest Forts, and dual-mode Custom Fort maps across Setup, LAN Map Library, and Online Rooms — closing `TASK-3` AC `#5`.

**Architecture:** A new pure-TS `src/sim/editor/FortSlotGraph.ts` owns map-size-scaled dry-land neighbor linking, two-layer validation (`countStructuralFortTeams` for fast list indexing and full `validateCustomFortSlots` for terrain-checked play), and footprint-aware Mirror-X geometry. Optional `fortSlots` + `fortTeamCount` extend `.cbmap` v1 backward-compatibly, `EditorSession` & `EditorHistory` manage full Undo/Redo + terrain/water auto-sync, `EditorRenderer` renders translucent `13×13` Keep ghosts and dashed cyan bridge arcs (`computeLineDistances()`), `MatchEngine` boots custom-grid Forts matches with Keeps stamped fresh, and `GameRoom` serves custom Fort maps online while stripping `customFortSlots` from client-bound `match_init.config` for zero-spoiler Fog.

**Tech Stack:** TypeScript, Three.js, Vite, Vitest, Node.js WebSocket server (`ws`).

**Spec:** `docs/superpowers/specs/2026-12-20-forts-mode-editor-design.md` (Section 6 "Review Refinements" is binding).

## Global Constraints

- `src/sim/` stays **100% pure TypeScript** (zero `three`, DOM, Web Audio, `btoa`/`atob`, `Buffer`, or `Math.random()`).
- `.cbmap` stays `CUSTOM_MAP_VERSION = 1`; empty `fortSlots` are omitted on serialize so Classic `.cbmap` files stay byte-identical.
- Footprint invariants: `(keep, any)` Chebyshev `≥ 11`, `(nonKeep, nonKeep)` Chebyshev `≥ 8`, Keep center inside `[6 .. sizeX - 7] × [6 .. sizeZ - 7]`, Slot center inside `[3 .. sizeX - 4] × [3 .. sizeZ - 4]`.
- `y = 0` bedrock is never carved; `VoxelMaterial` stays `0..7`.
- Never mutate `activeCustomGridTemplate` when previewing or launching matches/rematches — always `.clone()`.
- Online zero-spoiler Fog: `GameRoom` strips `customFortSlots` from client-bound `match_init.config`.
- Strict GPU `.dispose()` in `EditorRenderer`; rebuild link geometries ONLY on `fortSlotsVersion` change; call `computeLineDistances()` on dashed cyan bridge arcs.
- Every UI button calls `.blur()` on click; hotkeys yield to `isEditableElementFocused()`.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/sim/editor/FortSlotGraph.ts` *(new)* | Map-size-scaled `recomputeFortSlotNeighbors` (2v dry-land sampling + explicit bridge links), fast `countStructuralFortTeams`, full `validateCustomFortSlots`, and footprint-aware `mirrorSlotAcrossX`. |
| `src/sim/editor/CustomMapFormat.ts` | Optional `fortSlots` & `fortTeamCount` on v1 `CustomMapData`, sanitization, post-decode neighbor recompute, `MAX_CUSTOM_FORT_SLOTS = 36`. |
| `src/sim/voxel/FortMapGenerator.ts` | Export `collectTeamSpawnAnchors` for custom Fort map courtyard spawn fallback. |
| `src/sim/game/Types.ts`, `src/sim/game/MatchEngine.ts` | `MatchConfig.customFortSlots`, custom-grid + `customFortSlots` Forts boot (2..K teams, fresh Keep stamping, courtyard fallback, defensive guard). |
| `src/storage/CustomMapStore.ts`, `src/storage/MapLibrary.ts` | Optional `fortTeamCount?: number` on `CustomMapMeta`. |
| `src/sim/editor/VoxelBrush.ts`, `EditorHistory.ts`, `EditorSession.ts` | `fort_keep`/`fort_slot`/`fort_bridge` tools, `fortMirrorX`, `loadFortTemplate`, atomic Undo/Redo (`fort_slots` + snapshot), terrain & water-level auto-sync, stale `fortBridgeSourceId` cleanup. |
| `src/render/EditorRenderer.ts` | `fortMarkersGroup` (`13×13` Keep ghosts + flags, `7×7` slot pads, land links, dashed cyan bridge arcs, hover + Mirror-X ghosts, strict `.dispose()`). |
| `src/net/Protocol.ts`, `server/GameRoom.ts` | `CustomMapSummary.fortTeamCount`, optional `customFortSlots` in `validateMatchConfig`, Fort-ready custom maps preserved in `Forts Siege`, `teams <= fortTeamCount` guard, stripping `customFortSlots` from `match_init.config`. |
| `src/ui/EditorOverlay.ts`, `SetupOverlay.ts`, `LobbyOverlay.ts`, `src/style.css`, `src/main.ts` | Fort editor tools/context panel/starters/readiness badge, `🏰 FORTS (KT)` badges, dual-mode custom Fort maps, non-destructive team-count warning, cloned Keep preview, `Playtest Forts`, `cloneMatchConfig` deep-clone. |

---

### Task 1: Pure-TS `FortSlotGraph`, `.cbmap` v1 `fortSlots`, Storage Metadata & `MatchEngine` Custom Fort Boot

**Files:**
- Create: `src/sim/editor/FortSlotGraph.ts`
- Modify: `src/sim/editor/CustomMapFormat.ts`, `src/sim/voxel/FortMapGenerator.ts`, `src/sim/game/Types.ts`, `src/sim/game/MatchEngine.ts`, `src/storage/CustomMapStore.ts`, `src/storage/MapLibrary.ts`
- Test: `tests/sim/fort-slot-graph.test.ts` *(new)*, `tests/sim/custom-map-format.test.ts`, `tests/sim/forts-match-engine.test.ts`

**Interfaces:**
- Produces:
  - `FortSlotValidationStatus`, `FortValidationReport`, `getFortLandLinkRadius(sizeX)`, `getFortMaxBridgeSpan(sizeX)`, `recomputeFortSlotNeighbors(slots, grid, waterLevel)`, `countStructuralFortTeams(fortSlots)`, `validateCustomFortSlots(slots, grid, waterLevel)`, `mirrorSlotAcrossX(slot, sizeX)`, `swapMirroredTeamIndex(teamIndex)`
  - `MAX_CUSTOM_FORT_SLOTS = 36`, `CustomMapData.fortSlots?`, `CustomMapData.fortTeamCount?`, `CustomMapMeta.fortTeamCount?`
  - Exported `collectTeamSpawnAnchors` from `FortMapGenerator.ts`
  - `MatchConfig.customFortSlots?` + `MatchEngine` custom-grid Forts boot

- [ ] **Step 1: Write failing tests** (`fort-slot-graph.test.ts`, `custom-map-format.test.ts`, `forts-match-engine.test.ts`) covering scaled land/bridge radii, 2v dry-land water-trench rejection, two-layer validation, Mirror-X team swap & seam rules, v1 backward compatibility & sanitization, 3-template `.cbmap` round-trip preserving bridge links, and `MatchEngine` custom-grid + `customFortSlots` boot (including 4-Keep map in 2-team match & courtyard spawn fallback).
- [ ] **Step 2: Run targeted tests to confirm failure** (`npx vitest run tests/sim/fort-slot-graph.test.ts tests/sim/custom-map-format.test.ts tests/sim/forts-match-engine.test.ts`).
- [ ] **Step 3: Implement cleanly across all 7 files**.
- [ ] **Step 4: Run targeted tests + `tsc --noEmit` + `tsc -p tsconfig.server.json --noEmit`**.
- [ ] **Step 5: Commit** (`feat(sim,storage): add FortSlotGraph, .cbmap fortSlots support, and MatchEngine custom Fort boot`).

---

### Task 2: `EditorSession`, `EditorHistory` (Undo/Redo), Fort Starters & `EditorRenderer` 3D Fort Visuals

**Files:**
- Modify: `src/sim/editor/VoxelBrush.ts`, `src/sim/editor/EditorHistory.ts`, `src/sim/editor/EditorSession.ts`, `src/render/EditorRenderer.ts`
- Test: `tests/sim/editor-session.test.ts`, `tests/render/editor-renderer.test.ts` *(new or update)*

**Interfaces:**
- Consumes: Task 1 `FortSlotGraph`, `generateFortArena`, `serializeCustomMap` (`fortSlots` + `fortTeamCount`).
- Produces:
  - `EditorToolId` += `'fort_keep' | 'fort_slot' | 'fort_bridge'`
  - `EditorHistory` `{ kind: 'fort_slots', before, after }`, `EditorSnapshot.fortSlots`, `HistoryApplyResult.fortSlotsChanged`
  - `EditorSession`: `fortSlots`, `fortSlotsVersion`, `fortOwnerTeam`, `fortMirrorX`, `fortBridgeSourceId`, `toggleFortKeep`, `toggleFortSlot`, `clickFortBridge`, `clearFortSlots`, `getFortValidation`, `previewFortPlacement`, `loadFortTemplate`, terrain/water auto-snap on stroke/water/undo/redo, stale `fortBridgeSourceId` cleanup
  - `EditorRenderer`: `syncFortMarkers(slots, version, validation, selectedBridgeSourceId, time)`, `setFortHoverPreview(preview, gridSizeX, time)` (with Keep `13×13` ghost, Slot `7×7` pad, Mirror-X ghost, land links, dashed cyan bridge arcs with `computeLineDistances()`, rubber-band bridge aim line, strict `.dispose()`)

- [ ] **Step 1: Write failing tests** in `tests/sim/editor-session.test.ts` and `tests/render/editor-renderer.test.ts` covering `fort_keep`/`fort_slot`/`fort_bridge`, Mirror-X placement/removal + center-seam rules + shared-center bridge link, atomic Undo/Redo, terrain & water-level auto-snap + Undo sync, `loadFortTemplate` (bare Keep plateaus + undoable + `.cbmap` round-trip), stale `fortBridgeSourceId` reset, and `EditorRenderer` meshes + `computeLineDistances()` + `.dispose()` spies.
- [ ] **Step 2: Run targeted tests to confirm failure**.
- [ ] **Step 3: Implement `VoxelBrush.ts`, `EditorHistory.ts`, `EditorSession.ts`, and `EditorRenderer.ts`**.
- [ ] **Step 4: Run targeted tests + `tsc --noEmit` + `tsc -p tsconfig.server.json --noEmit`**.
- [ ] **Step 5: Commit** (`feat(editor,render): add Fort marker tools, Mirror-X, Undo/Redo, Fort starters, and 3D EditorRenderer visuals`).

---

### Task 3: Online Multiplayer Custom Fort Maps (`Protocol.ts`, `server/GameRoom.ts`)

**Files:**
- Modify: `src/net/Protocol.ts`, `server/GameRoom.ts`
- Test: `tests/net/protocol.test.ts`, `tests/server/game-room-guards.test.ts`

**Interfaces:**
- Consumes: `validateCustomFortSlots`, `CustomMapData.fortSlots`, `MatchConfig.customFortSlots`.
- Produces:
  - `CustomMapSummary.fortTeamCount?: number` (validated in `Protocol.ts`)
  - Optional `customFortSlots` validated in `Protocol.ts` `validateMatchConfig`
  - `GameRoom.handleSetCustomMap`: computes `fortTeamCount` via `validateCustomFortSlots`, keeps `gameMode: 'forts'` when `fortTeamCount >= 2` (only reverts to `'classic'` when `fortTeamCount < 2`)
  - `GameRoom.updateConfig`: preserves custom map on `patch.gameMode === 'forts'` when `(customMapSummary.fortTeamCount ?? 0) >= 2`
  - `GameRoom.startMatch`: blocks with clear error if `gameMode === 'forts'` and `customMapSummary.fortTeamCount < teamSlots.length`; passes `customFortSlots` + `customGrid` to authoritative `MatchEngine`; **strips `customFortSlots` from client-bound `match_init.config`** (Spec §6.1 zero-spoiler Fog!)

- [ ] **Step 1: Write failing tests** in `tests/net/protocol.test.ts` and `tests/server/game-room-guards.test.ts` covering `fortTeamCount` validation, Fort-ready `.cbmap` upload preserving `gameMode: 'forts'`, rejecting `start_match` when `teamSlots.length > fortTeamCount`, booting authoritative online custom Forts match with fresh Keeps, and asserting `match_init.config.customFortSlots === undefined` on the wire!
- [ ] **Step 2: Run targeted tests to confirm failure**.
- [ ] **Step 3: Implement `Protocol.ts` and `server/GameRoom.ts`**.
- [ ] **Step 4: Run `tests/net/` & `tests/server/` + both `tsc` configs**.
- [ ] **Step 5: Commit** (`feat(net,server): support custom Fort .cbmap maps in online rooms with zero-spoiler match_init`).

---

### Task 4: `EditorOverlay`, `SetupOverlay`, `LobbyOverlay`, `main.ts` Playtest/Preview/Cloning, Full Verification & `TASK-3` Closure

**Files:**
- Modify: `src/ui/EditorOverlay.ts`, `src/ui/SetupOverlay.ts`, `src/ui/LobbyOverlay.ts`, `src/style.css`, `src/main.ts`
- Test: `tests/ui/ui-overlays.test.ts`, `tests/ui/lobby-overlay.test.ts` (and `tests/ui/editor-overlay.test.ts` if present)

**Interfaces:**
- Consumes: Task 1–3 `EditorSession`, `EditorRenderer`, `CustomMapMeta.fortTeamCount`, `CustomMapSummary.fortTeamCount`, `MatchConfig.customFortSlots`.
- Produces:
  - `EditorOverlay`: tools `8 · Keep`, `9 · Slot`, `0 · Bridge`, Fort context panel (Team 1–4 / Neutral owner pills, Mirror X `M`, Clear Fort Markers, live Forts Readiness badge/issues), Fort Arena starter (`Twin Citadels`/`Siege Causeway`/`Highland Bastion` + `2/3/4 Teams`), `Playtest Forts` + `Playtest Classic` buttons, `.blur()` on all buttons.
  - `SetupOverlay` & `LobbyOverlay`: `🏰 FORTS (KT)` badges, dual-mode custom Fort maps (stay selected when toggling `Forts Siege`, preserve user teams while warning & disabling `Start Match`/`Add Team` when `teams.length > fortTeamCount`).
  - `main.ts`: `cloneMatchConfig` deep-clones `customFortSlots` (with `neighbors.slice()`), `buildPreviewIsland` & `startMatch` ALWAYS clone `activeCustomGridTemplate.clone()` before stamping Keeps, Orbit hotkeys `8`/`9`/`0`/`M` (clicking Fort tool exits Creative Fly), Fort hover/click dispatch + live hover rejection status, `Playtest Forts` round-trip preserving `editorSession` & `EditorDraftStore`.

- [ ] **Step 1: Write failing UI tests** in `tests/ui/ui-overlays.test.ts` and `tests/ui/lobby-overlay.test.ts` covering `🏰 FORTS` badge, dual-mode custom Fort map selection & non-destructive team-count warning, Editor Fort tools/Mirror X/readiness checklist/Fort starter/Playtest Forts callbacks, and `.blur()`.
- [ ] **Step 2: Run UI tests to confirm failure**.
- [ ] **Step 3: Implement `EditorOverlay.ts`, `SetupOverlay.ts`, `LobbyOverlay.ts`, `style.css`, and `main.ts`**.
- [ ] **Step 4: Run FULL verification suite (`npm test && npx tsc --noEmit && npx tsc -p tsconfig.server.json --noEmit && npm run build`)**.
- [ ] **Step 5: Commit** (`feat(editor,ui,app): wire Forts Mode Level Editor UI, Playtest Forts, and dual-mode custom Fort maps`).
- [ ] **Step 6: Final Whole-Branch Pro Review + Live Browser Playtest + Mark `TASK-3` Done (checking AC `#5`)**.
