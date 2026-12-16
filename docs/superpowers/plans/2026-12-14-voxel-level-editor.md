# Interactive 3D Voxel Level Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a full interactive 3D Voxel Level Editor on top of CountryBall Warfare's multi-size `VoxelGrid` (`128 / 192 / 256`) with 7 brush/spawn tools, sparse delta + RLE Undo/Redo, compact hybrid-RLE `.cbmap` serialization, atomic `localStorage` persistence + Export/Import, and seamless 1-click **Play Map ↔ Edit Map** iteration.

**Architecture:** All voxel math, brush sculpting, sparse/RLE undo history, and `.cbmap` hybrid-RLE + pure-TS base64 serialization live in headless pure TypeScript under `src/sim/editor/`. `CustomMapStore` in `src/storage/` manages atomic `localStorage` persistence and `.cbmap` import/export. The editor shares the existing `DioramaScene`, `VoxelMesher`, and `HybridCamera` viewport via a dedicated `EditorRenderer` (ghost brush cursor + 3D Spawn Pins) and two-zone `EditorOverlay`, coordinated by a 3-mode (`'setup' | 'editor' | 'match'`) controller in `src/main.ts`.

**Tech Stack:** TypeScript, Three.js, Vite, Vitest, Browser `localStorage` / Blob download / File input.

**Spec:** `docs/superpowers/specs/2026-12-14-voxel-level-editor-design.md`

## Global Constraints

- `src/sim/` (including `src/sim/editor/`) MUST NOT import `three`, `window`, `document`, `btoa`/`atob`, `Buffer`, or Web Audio APIs.
- Fixed simulation timestep (`FIXED_DT = 1 / 60`s) and frame delta clamping (`<= 0.1s`) remain untouched.
- Zero Pointer Lock anywhere; all overlay buttons `.blur()` immediately on click; hotkeys strictly yield when an `<input>`, `<select>`, `<textarea>`, or contentEditable element has focus.
- Strict GPU resource hygiene: dispose old geometries, materials, and textures on every board/frame resize and when leaving/disposing the editor renderer.
- Single shared WebGL viewport: the Editor reuses `DioramaScene`, `VoxelMesher`, and `HybridCamera`.
- All commands execute in worktree `/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/countryball-warfare`.

---

## File Structure Map

| File | Action | Responsibility |
|---|---|---|
| `src/sim/game/Types.ts` | Modify | Add `CustomSpawnPin` and optional `customWaterLevel`, `customSpawns`, `customMapId`, `customMapName` on `MatchConfig`. |
| `src/sim/voxel/VoxelGrid.ts` | Modify | Add `clone(): VoxelGrid`. |
| `src/sim/editor/CustomMapFormat.ts` | Create | Pure-TS RFC-4648 base64 codec, hybrid 1-byte/3-byte RLE codec with zip-bomb guard, `CustomMapData`, `serializeCustomMap`, `parseCustomMapJson`. |
| `src/sim/game/MatchEngine.ts` | Modify | Apply `config.customWaterLevel` and prioritize validated `config.customSpawns` (team-specific -> Any Team -> `SpawnValidator` fallback >= 4v away). |
| `src/sim/editor/VoxelBrush.ts` | Create | 7 tools (`add`, `carve`, `tunnel`, `paint`, `raise`, `flatten`, `spawn`), 3 shapes (`sphere`, `cube`, `cylinder`), `add` drag spacing, Smart Auto-Grass + buried-grass cleanup, Level XZ vs Free 3D tunnel, board-edge clamping. |
| `src/sim/editor/EditorHistory.ts` | Create | 40-entry Undo/Redo stack supporting sparse voxel deltas, spawn deltas, water deltas, and RLE full-canvas snapshots. |
| `src/sim/editor/EditorSession.ts` | Create | Authoritative editor state, stroke lifecycle (`beginStroke`/`applyBrushDab`/`commitStroke`), starter templates (`Procedural`, `Flat Island`, `Blank Ocean`), non-destructive center-copy `resizeMapSize`, live `validateSpawnPin`, `hasPlayableDryLand`. |
| `src/storage/CustomMapStore.ts` | Create | Atomic `localStorage` library (`cbw:map:<id>` before `cbw:custom-maps:v1`), corruption recovery, `.cbmap` export/import + ID collision guard. |
| `src/render/EditorRenderer.ts` | Create | 3D ghost brush cursor (`Sphere`/`Box`/`Cylinder` + wireframe) and color-coded 3D Spawn Pin markers (valid team/gold vs pulsing red invalid) with strict `.dispose()`. |
| `src/render/DioramaScene.ts` | Modify | Dynamic walnut frame height (`Math.max(7.2, baseWaterLevel + 1.4)`) via `setBaseWaterLevel` / `resizeBoard`. |
| `src/render/HybridCamera.ts` | Modify | Add `setMinDistance`, `panWorld(dx, dz)`, `adjustTargetY(dy)`. |
| `src/ui/EditorOverlay.ts` | Create | Two-zone clutter-free editor HUD (compact Top Bar, Left Tool Rail, collapsible Right Map Panel, Bottom Status Strip, debounced Water slider, inline toasts). |
| `src/ui/SetupOverlay.ts` | Modify | Add `Level Editor` button + **Map Source** selector (`Procedural` vs Custom Maps list with live preview, `Edit`, `Import .cbmap`, `Delete`). |
| `src/ui/EndOverlay.ts` | Modify | Adaptive Custom Map Rematch/Pause labels + `Edit Map` button. |
| `src/style.css` | Modify | Styles for `EditorOverlay`, tool rail, swatches, collapsible right panel, Setup custom map list. |
| `src/main.ts` | Modify | 3-mode (`'setup' | 'editor' | 'match'`) lifecycle, Blank Ocean sea-level raycast, `flatten` plane lock, editor camera/hotkeys, X-Ray cutaway, biome repaint, dry-land guard, live `EditorSession` preservation & un-cratered rematch clone. |
| `tests/sim/custom-map-format.test.ts` | Create | Tests for base64, hybrid RLE, compression, zip-bomb rejection, `grid.clone()`, custom spawns in `MatchEngine`. |
| `tests/sim/voxel-editor.test.ts` | Create | Tests for all 7 tools, spacing, Auto-Grass buried cleanup, Level/Free tunnel, sparse + RLE Undo/Redo, center-copy resize, `hasPlayableDryLand`. |
| `tests/storage/custom-map-store.test.ts` | Create | Tests for atomic save under `QuotaExceededError`, list/load/delete, corrupt payload recovery, import ID collision guard. |
| `tests/render/editor-renderer.test.ts` | Create | Tests for `EditorRenderer` brush preview, spawn pins, disposal + `DioramaScene` frame water level scaling. |
| `tests/ui/editor-overlay.test.ts` | Create | Tests for `EditorOverlay`, debounced water slider, `.blur()` hygiene, Setup custom maps, EndOverlay custom map actions. |

---

### Task 1: `VoxelGrid.clone()`, Hybrid-RLE `.cbmap` Serialization & `MatchEngine` Custom Spawns

**Files:**
- Modify: `src/sim/game/Types.ts`
- Modify: `src/sim/voxel/VoxelGrid.ts`
- Create: `src/sim/editor/CustomMapFormat.ts`
- Modify: `src/sim/game/MatchEngine.ts`
- Test: `tests/sim/custom-map-format.test.ts`

**Interfaces:**
- Produces in `src/sim/game/Types.ts`:
  - `export interface CustomSpawnPin { id: string; x: number; y: number; z: number; teamIndex: number | null }`
  - `MatchConfig` optional fields: `customWaterLevel?: number; customSpawns?: CustomSpawnPin[]; customMapId?: string; customMapName?: string`
- Produces in `src/sim/voxel/VoxelGrid.ts`:
  - `clone(): VoxelGrid`
- Produces in `src/sim/editor/CustomMapFormat.ts`:
  - `export const CUSTOM_MAP_VERSION = 1`
  - `export const CUSTOM_WATER_MIN = 2.0; export const CUSTOM_WATER_MAX = 14.0`
  - `export const MAX_CUSTOM_SPAWNS = 20; export const MAX_CBMAP_BYTES = 2 * 1024 * 1024`
  - `export interface CustomMapData { version: 1; id: string; name: string; mapSize: MapSizeId; biome: BiomeId; waterLevel: number; spawns: CustomSpawnPin[]; voxelsRleBase64: string; updatedAt: number }`
  - `export function encodeBase64(bytes: Uint8Array): string`
  - `export function decodeBase64(b64: string): Uint8Array | null`
  - `export function encodeVoxelsRle(raw: Uint8Array): Uint8Array`
  - `export function decodeVoxelsRle(encoded: Uint8Array, expectedLength: number): Uint8Array | null`
  - `export function serializeCustomMap(params: { id: string; name: string; mapSize: MapSizeId; biome: BiomeId; waterLevel: number; spawns: readonly CustomSpawnPin[]; grid: VoxelGrid; updatedAt?: number }): CustomMapData`
  - `export function parseCustomMapJson(rawJson: string): { ok: true; map: CustomMapData; grid: VoxelGrid } | { ok: false; error: string }`

- [ ] **Step 1: Write failing tests in `tests/sim/custom-map-format.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import {
  decodeBase64,
  decodeVoxelsRle,
  encodeBase64,
  encodeVoxelsRle,
  parseCustomMapJson,
  serializeCustomMap,
} from '../../src/sim/editor/CustomMapFormat';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  MAP_SIZE_PRESETS,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type CustomSpawnPin,
  type MatchConfig,
} from '../../src/sim/game/Types';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

describe('CustomMapFormat hybrid RLE, pure-TS Base64 & VoxelGrid.clone', () => {
  it('round-trips arbitrary byte arrays through pure-TS base64 without DOM/Buffer', () => {
    const sample = new Uint8Array(259);
    for (let i = 0; i < sample.length; i++) sample[i] = (i * 37 + 13) & 0xff;
    const b64 = encodeBase64(sample);
    const decoded = decodeBase64(b64);
    expect(decoded).not.toBeNull();
    expect(Array.from(decoded!)).toEqual(Array.from(sample));
  });

  it('compresses a Large 256×80×256 procedural island under 150KB and round-trips losslessly', () => {
    const p = MAP_SIZE_PRESETS.large;
    const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
    generateIsland(grid, { seed: 'rle-large', preset: 'twin_peaks', biome: 'alpine', waterLevel: p.initialWaterLevel });

    const data = serializeCustomMap({
      id: 'map_large_1',
      name: 'Alpine Fortress',
      mapSize: 'large',
      biome: 'alpine',
      waterLevel: 9.5,
      spawns: [{ id: 'sp1', x: 120.5, y: 20, z: 120.5, teamIndex: 0 }],
      grid,
      updatedAt: 1700000000000,
    });
    const json = JSON.stringify(data);
    expect(json.length).toBeLessThan(150_000);

    const parsed = parseCustomMapJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.map.waterLevel).toBe(9.5);
    expect(parsed.grid.sizeX).toBe(256);
    expect(parsed.grid.rawData()).toEqual(grid.rawData());
  });

  it('never expands checkerboard worst-case data beyond 1.0x and rejects zip-bombs / corrupt JSON', () => {
    const checker = new Uint8Array(1024);
    for (let i = 0; i < checker.length; i++) checker[i] = i % 2 === 0 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK;
    const enc = encodeVoxelsRle(checker);
    expect(enc.length).toBe(checker.length);
    expect(decodeVoxelsRle(enc, checker.length)).toEqual(checker);

    // Zip-bomb payload: 200 long runs of 65536 bytes claiming > 13MB for a small 128×64×128 grid
    const bomb = new Uint8Array(200 * 3);
    for (let i = 0; i < 200; i++) {
      bomb[i * 3] = 0x80;
      bomb[i * 3 + 1] = 0xff;
      bomb[i * 3 + 2] = 0xff;
    }
    expect(decodeVoxelsRle(bomb, 128 * 64 * 128)).toBeNull();

    expect(parseCustomMapJson('{not json').ok).toBe(false);
    expect(parseCustomMapJson(JSON.stringify({ version: 99 })).ok).toBe(false);
  });

  it('VoxelGrid.clone produces an isolated deep copy and MatchEngine honors customWaterLevel + customSpawns', () => {
    const grid = new VoxelGrid(128, 64, 128);
    for (let z = 20; z <= 100; z++) {
      for (let x = 20; x <= 100; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, y === 14 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
    const copy = grid.clone();
    copy.carveCrater({ x: 64, y: 14, z: 64 }, 4);
    expect(grid.isSolid(64, 14, 64)).toBe(true);
    expect(copy.isSolid(64, 14, 64)).toBe(false);

    const spawns: CustomSpawnPin[] = [
      { id: 's1', x: 35.5, y: 15, z: 35.5, teamIndex: 0 },
      { id: 's2', x: 85.5, y: 15, z: 85.5, teamIndex: 1 },
      { id: 's3', x: 55.5, y: 15, z: 55.5, teamIndex: null },
      // Invalid submerged pin should be skipped gracefully
      { id: 'bad', x: 40.5, y: 5, z: 40.5, teamIndex: 0 },
    ];
    const cfg: MatchConfig = {
      seed: 'custom-1',
      preset: 'archipelago',
      biome: 'temperate',
      mapSize: 'small',
      customWaterLevel: 10.5,
      customSpawns: spawns,
      customMapId: 'map_1',
      customMapName: 'My Arena',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'uk'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany', 'france'] },
      ],
    };
    const engine = new MatchEngine(cfg, grid.clone());
    expect(engine.waterLevel).toBe(10.5);

    const t0u0 = engine.units.find((u) => u.id === 't0_u0')!;
    const t1u0 = engine.units.find((u) => u.id === 't1_u0')!;
    expect(t0u0.pos).toEqual({ x: 35.5, y: 15 + UNIT_COLLISION_RADIUS, z: 35.5 });
    expect(t1u0.pos).toEqual({ x: 85.5, y: 15 + UNIT_COLLISION_RADIUS, z: 85.5 });

    // Third unit uses the Any-Team pin; fourth falls back to SpawnValidator >= 4v away
    const t0u1 = engine.units.find((u) => u.id === 't0_u1')!;
    expect(t0u1.pos).toEqual({ x: 55.5, y: 15 + UNIT_COLLISION_RADIUS, z: 55.5 });
    const t1u1 = engine.units.find((u) => u.id === 't1_u1')!;
    expect(Math.hypot(t1u1.pos.x - 55.5, t1u1.pos.z - 55.5)).toBeGreaterThanOrEqual(4);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/sim/custom-map-format.test.ts`
Expected: FAIL (`CustomMapFormat.ts` missing, `grid.clone` missing).

- [ ] **Step 3: Implement `Types.ts`, `VoxelGrid.clone()`, `CustomMapFormat.ts`, and `MatchEngine` custom spawns**

1. Add `CustomSpawnPin` and optional `MatchConfig` fields in `src/sim/game/Types.ts`.
2. Add `clone(): VoxelGrid` to `src/sim/voxel/VoxelGrid.ts`:
```ts
clone(): VoxelGrid {
  const copy = new VoxelGrid(this.sizeX, this.sizeY, this.sizeZ);
  copy.data.set(this.data);
  copy.markAllDirty();
  return copy;
}
```
3. Create `src/sim/editor/CustomMapFormat.ts` implementing:
   - Pure-TS RFC-4648 `encodeBase64` / `decodeBase64` using the 64-char alphabet lookup table (rejects non-base64 chars / invalid length cleanly).
   - `encodeVoxelsRle(raw)`: groups equal runs up to `65536`; `len <= 16` writes 1 byte `((len - 1) << 3) | (mat & 0x07)`, `len > 16` writes 3 bytes `[0x80 | (mat & 0x07), (len - 1) & 0xff, ((len - 1) >> 8) & 0xff]`.
   - `decodeVoxelsRle(encoded, expectedLength)`: allocates `new Uint8Array(expectedLength)`, checks `offset + runLen > expectedLength` BEFORE writing (zip-bomb abort -> `null`), requires `offset === expectedLength` and `mat <= VoxelMaterial.BEDROCK`.
   - `serializeCustomMap(...)` and `parseCustomMapJson(rawJson)`: enforces `rawJson.length <= MAX_CBMAP_BYTES`, validates `version === 1`, `mapSize`, `biome`, `waterLevel ∈ [2.0 .. 14.0]`, sanitizes `name` (`1..40`), clamps/filters up to `20` spawns, forces `y = 0` `BEDROCK`, marks all chunks dirty.
4. Update `src/sim/game/MatchEngine.ts`:
   - Set `this.waterLevel` from `config.customWaterLevel !== undefined ? clamp(config.customWaterLevel, 2.0, 14.0) : ...`.
   - In `spawnInitialUnits()`: validate each `config.customSpawns` entry against `this.grid` + `this.waterLevel` (`gx ∈ [2 .. sizeX - 3]`, `gz ∈ [2 .. sizeZ - 3]`, `gy >= waterLevel + 0.5`, `gy + 3 < sizeY`, solid at `gy - 1`, `3` `AIR` voxels at `gy..gy+2`). Assign team-matched pins first (`pin.teamIndex === entry.teamIndex`), then Any-Team pins (`pin.teamIndex === null`), then fill remaining slots from `findSpawnPoints(this.grid, totalUnits + 8, this.waterLevel, this.rng)` skipping any candidate within `4` voxels of already-assigned custom pins!

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- tests/sim/custom-map-format.test.ts tests/sim/match-engine.test.ts tests/sim/map-sizes.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/sim/game/Types.ts src/sim/voxel/VoxelGrid.ts src/sim/editor/CustomMapFormat.ts src/sim/game/MatchEngine.ts tests/sim/custom-map-format.test.ts
git commit -m "feat(sim): add VoxelGrid.clone, hybrid-RLE .cbmap codec, and MatchEngine custom spawn support"
```

---

### Task 2: Pure-TS Voxel Brushes, Sparse Delta + RLE Undo/Redo & `EditorSession`

**Files:**
- Create: `src/sim/editor/VoxelBrush.ts`
- Create: `src/sim/editor/EditorHistory.ts`
- Create: `src/sim/editor/EditorSession.ts`
- Test: `tests/sim/voxel-editor.test.ts`

**Interfaces:**
- Produces in `src/sim/editor/VoxelBrush.ts`:
  - `export type EditorToolId = 'add' | 'carve' | 'tunnel' | 'paint' | 'raise' | 'flatten' | 'spawn'`
  - `export type BrushShape = 'sphere' | 'cube' | 'cylinder'`
  - `export type TunnelMode = 'level' | 'free'`
  - `export interface BrushDabParams { tool: Exclude<EditorToolId, 'spawn'>; shape: BrushShape; material: VoxelMaterial; radius: number; center: Vec3; hitNormal: Vec3; cameraDir: Vec3; autoGrass: boolean; tunnelMode: TunnelMode; flattenTargetY?: number }`
  - `export function applyBrushDab(grid: VoxelGrid, params: BrushDabParams, record: (idx: number, before: VoxelMaterial, after: VoxelMaterial) => void): number`
- Produces in `src/sim/editor/EditorHistory.ts`:
  - `export class EditorHistory` (`maxEntries = 40`, `canUndo`, `canRedo`, `undoCount`, `redoCount`, `pushVoxels(...)`, `pushSpawns(...)`, `pushWater(...)`, `pushSnapshot(...)`, `undo(state)`, `redo(state)`, `clear()`)
- Produces in `src/sim/editor/EditorSession.ts`:
  - `export type SpawnPinStatus = 'valid' | 'submerged' | 'blocked' | 'out_of_bounds'`
  - `export class EditorSession`:
    - Fields: `grid`, `mapId: string | null`, `name`, `mapSize`, `biome`, `waterLevel`, `spawns`, `history`, `tool`, `shape`, `material`, `radius`, `autoGrass`, `tunnelMode`, `spawnTeamIndex: number | null`, `dirty: boolean`
    - Stroke lifecycle: `beginStroke(flattenY?)`, `applyDab(hitPoint, hitNormal, cameraDir, isInitialClick)`, `commitStroke()`
    - Spawn pins: `placeOrToggleSpawn(hitPoint, hitNormal): { action: 'placed' | 'removed' | 'rejected'; reason?: string }`, `removeSpawnById(id)`, `findNearestSpawn(point, maxDist)`, `validateSpawnPin(pin): SpawnPinStatus`, `getValidSpawnCount(): number`, `hasPlayableDryLand(minSpawns?: number): boolean`
    - Templates & settings: `applyProceduralTemplate(preset, biome, seed)`, `applyFlatIslandTemplate()`, `applyBlankOceanTemplate()`, `setBiome(biome)`, `setWaterLevelPreview(y)`, `commitWaterLevel(beforeY, afterY)`, `wouldCropSolidTerrain(nextSize)`, `resizeMapSize(nextSize)`, `undo()`, `redo()`, `toCustomMapData(idOverride?)`, `static fromCustomMap(map, grid)`

- [ ] **Step 1: Write failing tests in `tests/sim/voxel-editor.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';

describe('EditorSession brushes, undo/redo, templates & spawn pins', () => {
  it('supports Add with drag spacing, Smart Auto-Grass buried cleanup, Carve, Paint, Raise, Flatten, and Tunnel', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const baseY = session.grid.getSurfaceY(64, 64);
    expect(baseY).toBeGreaterThan(session.waterLevel);

    // 1. Add with GRASS + autoGrass -> top voxel GRASS, buried old GRASS becomes DIRT
    session.tool = 'add';
    session.shape = 'sphere';
    session.material = VoxelMaterial.GRASS;
    session.radius = 3;
    session.autoGrass = true;

    session.beginStroke();
    const firstChanged = session.applyDab({ x: 64.5, y: baseY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -0.5, z: 1 }, true);
    expect(firstChanged).toBeGreaterThan(0);
    // Tiny drag move (< 0.55 * radius) should be throttled (0 changes)
    const throttled = session.applyDab({ x: 65.0, y: baseY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -0.5, z: 1 }, false);
    expect(throttled).toBe(0);
    session.commitStroke();

    const newTop = session.grid.getSurfaceY(64, 64);
    expect(newTop).toBeGreaterThan(baseY);
    expect(session.grid.get(64, newTop, 64)).toBe(VoxelMaterial.GRASS);
    expect(session.grid.get(64, baseY, 64)).toBe(VoxelMaterial.DIRT); // buried grass cleaned!

    // Undo restores exact prior surface
    expect(session.undo().gridChanged).toBe(true);
    expect(session.grid.getSurfaceY(64, 64)).toBe(baseY);
    expect(session.redo().gridChanged).toBe(true);
    expect(session.grid.getSurfaceY(64, 64)).toBe(newTop);

    // 2. Tunnel (Level XZ mode ignores steep downward camera pitch)
    session.tool = 'tunnel';
    session.tunnelMode = 'level';
    session.radius = 2;
    session.beginStroke();
    session.applyDab({ x: 64.5, y: baseY - 2, z: 64.5 }, { x: -1, y: 0, z: 0 }, { x: 0.7, y: -0.7, z: 0 }, true);
    session.commitStroke();
    // Horizontal bore carved along +X at y = baseY - 2, NOT down into seabed
    expect(session.grid.isSolid(68, baseY - 2, 64)).toBe(false);
    expect(session.grid.get(68, 0, 64)).toBe(VoxelMaterial.BEDROCK);

    // 3. Paint recolors without adding voxels
    session.tool = 'paint';
    session.material = VoxelMaterial.SNOW;
    session.beginStroke();
    session.applyDab({ x: 50.5, y: baseY + 0.5, z: 50.5 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, true);
    session.commitStroke();
    expect(session.grid.get(50, baseY, 50)).toBe(VoxelMaterial.SNOW);

    // 4. Flatten locks targetY and brings neighboring columns to targetY
    session.tool = 'flatten';
    session.radius = 3;
    session.beginStroke(baseY + 2);
    session.applyDab({ x: 40.5, y: baseY + 2, z: 40.5 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, true);
    session.commitStroke();
    expect(session.grid.getSurfaceY(40, 40)).toBe(baseY + 2);
  });

  it('makes starter template wipes undoable via RLE snapshots and preserves edits on center-copy resize', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    expect(session.hasPlayableDryLand(2)).toBe(true);

    // Blank Ocean wipe is undoable!
    session.applyBlankOceanTemplate();
    expect(session.hasPlayableDryLand(2)).toBe(false);
    expect(session.undo().gridChanged).toBe(true);
    expect(session.hasPlayableDryLand(2)).toBe(true);

    // Center-copy resize Small -> Medium preserves center island & translates spawn pin
    const topY = session.grid.getSurfaceY(64, 64);
    session.placeOrToggleSpawn({ x: 64.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 });
    expect(session.spawns).toHaveLength(1);

    session.resizeMapSize('medium');
    expect(session.grid.sizeX).toBe(192);
    expect(session.grid.getSurfaceY(96, 96)).toBe(topY);
    expect(session.spawns[0].x).toBe(96.5);
    expect(session.spawns[0].z).toBe(96.5);
  });

  it('enforces spawn pin toggle (<1.8v), minimum spacing (<2.5v), and real-time submerged validation', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = session.grid.getSurfaceY(64, 64);

    expect(session.placeOrToggleSpawn({ x: 64.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }).action).toBe('placed');
    // Too close (2.0v away -> between 1.8 and 2.5 -> rejected)
    expect(session.placeOrToggleSpawn({ x: 66.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }).action).toBe('rejected');
    // Valid second pin 5v away
    expect(session.placeOrToggleSpawn({ x: 69.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }).action).toBe('placed');
    expect(session.spawns).toHaveLength(2);

    // Raising water above pin marks it submerged
    session.setWaterLevelPreview(topY + 2);
    expect(session.validateSpawnPin(session.spawns[0])).toBe('submerged');

    // Clicking within 1.8v of existing pin removes it
    expect(session.placeOrToggleSpawn({ x: 64.8, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }).action).toBe('removed');
    expect(session.spawns).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/sim/voxel-editor.test.ts`
Expected: FAIL (`EditorSession`, `VoxelBrush`, `EditorHistory` missing).

- [ ] **Step 3: Implement `VoxelBrush.ts`, `EditorHistory.ts`, and `EditorSession.ts`**

1. **`src/sim/editor/VoxelBrush.ts`:**
   - Implement `isInsideShape(dx, dy, dz, radius, shape)` for `'sphere'`, `'cube'`, and `'cylinder'`.
   - Clamp all writes strictly to `x ∈ [1 .. sizeX - 2]`, `y ∈ [1 .. sizeY - 3]`, `z ∈ [1 .. sizeZ - 2]` (never touching `y = 0` `BEDROCK`).
   - Implement `add` (with Auto-Grass surface/subsurface material choice + bounding-box buried-`GRASS`→`DIRT` post-pass), `carve`, `tunnel` (capsule/cylinder along `level` XZ normalized `cameraDir` or `free` 3D `cameraDir` of length `radius * 2.5`), `paint`, `raise` (+1 column rise with buried-grass cleanup), and `flatten` (brings every column inside horizontal radius toward `flattenTargetY`).
   - Record every changed voxel via `record(idx, before, after)` and mark touched voxel border chunks dirty via `grid.set(x, y, z, mat)`.
2. **`src/sim/editor/EditorHistory.ts`:**
   - 40-entry ring/FIFO stack of `{ kind: 'voxels' | 'spawns' | 'water' | 'snapshot', ... }`, using `encodeVoxelsRle` / `decodeVoxelsRle` for `snapshot` entries.
3. **`src/sim/editor/EditorSession.ts`:**
   - Full session state, drag spacing (`Math.max(1.0, this.radius * 0.55)`) for `add` on non-initial drag dabs, starter generators (`Procedural`, `Flat Island`, `Blank Ocean`) pushing undoable `snapshot` entries, non-destructive center-copy `resizeMapSize` + `wouldCropSolidTerrain`, `placeOrToggleSpawn` (`<= 1.8` remove, `< 2.5` reject, max 20), `validateSpawnPin`, and `hasPlayableDryLand`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- tests/sim/voxel-editor.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/sim/editor/VoxelBrush.ts src/sim/editor/EditorHistory.ts src/sim/editor/EditorSession.ts tests/sim/voxel-editor.test.ts
git commit -m "feat(sim): implement 7 voxel editor brushes, sparse+RLE undo history, and EditorSession"
```

---

### Task 3: Atomic `localStorage` Custom Map Store & `.cbmap` Export/Import

**Files:**
- Create: `src/storage/CustomMapStore.ts`
- Test: `tests/storage/custom-map-store.test.ts`

**Interfaces:**
- Produces in `src/storage/CustomMapStore.ts`:
  - `export interface CustomMapMeta { id: string; name: string; mapSize: MapSizeId; biome: BiomeId; waterLevel: number; spawnCount: number; updatedAt: number }`
  - `export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }`
  - `export class CustomMapStore`:
    - `constructor(storage?: StorageLike | null)` (defaults cleanly to `globalThis.localStorage ?? null`)
    - `listMaps(): CustomMapMeta[]`
    - `saveMap(map: CustomMapData): { ok: true; meta: CustomMapMeta } | { ok: false; error: string }` (writes `cbw:map:<id>` BEFORE updating `cbw:custom-maps:v1`)
    - `loadMap(id: string): { ok: true; map: CustomMapData; grid: VoxelGrid } | { ok: false; error: string }`
    - `deleteMap(id: string): void`
    - `importMapJson(rawJson: string): { ok: true; map: CustomMapData; grid: VoxelGrid; meta: CustomMapMeta } | { ok: false; error: string }` (assigns fresh ID if `id` already exists in store!)
    - `exportMapJson(map: CustomMapData): string`
  - `export function generateMapId(): string`
  - `export function slugifyMapName(name: string): string`

- [ ] **Step 1: Write failing tests in `tests/storage/custom-map-store.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { CustomMapStore, type StorageLike } from '../../src/storage/CustomMapStore';

class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failNextSet = false;
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.failNextSet) {
      this.failNextSet = false;
      throw new Error('QuotaExceededError');
    }
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
}

function makeSampleMap(id: string, name: string) {
  const grid = new VoxelGrid(128, 64, 128);
  grid.set(64, 0, 64, VoxelMaterial.BEDROCK);
  grid.set(64, 10, 64, VoxelMaterial.GRASS);
  return serializeCustomMap({
    id,
    name,
    mapSize: 'small',
    biome: 'temperate',
    waterLevel: 6.0,
    spawns: [],
    grid,
    updatedAt: 1700000000000,
  });
}

describe('CustomMapStore atomic persistence & import safety', () => {
  it('saves, lists, loads, updates in place, and deletes maps cleanly', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    const map = makeSampleMap('map_a', 'Fort Poland');

    expect(store.saveMap(map).ok).toBe(true);
    expect(store.listMaps()).toHaveLength(1);
    expect(store.listMaps()[0].name).toBe('Fort Poland');

    const loaded = store.loadMap('map_a');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.grid.get(64, 10, 64)).toBe(VoxelMaterial.GRASS);
    }

    // Update in place
    expect(store.saveMap({ ...map, name: 'Fort Poland II', updatedAt: 1700000005000 }).ok).toBe(true);
    expect(store.listMaps()).toHaveLength(1);
    expect(store.listMaps()[0].name).toBe('Fort Poland II');

    store.deleteMap('map_a');
    expect(store.listMaps()).toHaveLength(0);
    expect(mem.getItem('cbw:map:map_a')).toBeNull();
  });

  it('never leaves an orphan index entry on QuotaExceededError and recovers cleanly from corrupt payloads', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    mem.failNextSet = true;
    const res = store.saveMap(makeSampleMap('map_fail', 'Too Big'));
    expect(res.ok).toBe(false);
    expect(store.listMaps()).toHaveLength(0);

    // Corrupt payload recovery
    store.saveMap(makeSampleMap('map_corrupt', 'Broken'));
    mem.setItem('cbw:map:map_corrupt', '{corrupt');
    expect(store.loadMap('map_corrupt').ok).toBe(false);
    store.deleteMap('map_corrupt');
    expect(store.listMaps()).toHaveLength(0);
  });

  it('assigns a fresh ID on import collision so existing saved maps are never overwritten', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    const original = makeSampleMap('map_shared', 'Original');
    store.saveMap(original);

    const importedJson = store.exportMapJson({ ...original, name: 'Friend Version' });
    const imported = store.importMapJson(importedJson);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.map.id).not.toBe('map_shared');
    expect(store.listMaps()).toHaveLength(2);
    expect(store.loadMap('map_shared').ok).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/storage/custom-map-store.test.ts`
Expected: FAIL (`CustomMapStore.ts` missing).

- [ ] **Step 3: Implement `src/storage/CustomMapStore.ts`**

Implement `CustomMapStore`, `generateMapId`, and `slugifyMapName` matching the exact interfaces and atomic write order above.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- tests/storage/custom-map-store.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/storage/CustomMapStore.ts tests/storage/custom-map-store.test.ts
git commit -m "feat(storage): add atomic CustomMapStore with quota safety and import collision guard"
```

---

### Task 4: 3D Editor Visuals (`EditorRenderer`), Dynamic Frame Water Height & Editor Camera Controls

**Files:**
- Create: `src/render/EditorRenderer.ts`
- Modify: `src/render/DioramaScene.ts`
- Modify: `src/render/HybridCamera.ts`
- Test: `tests/render/editor-renderer.test.ts`, `tests/render/hybrid-camera.test.ts`

**Interfaces:**
- Produces in `src/render/EditorRenderer.ts`:
  - `export class EditorRenderer`:
    - `readonly group: THREE.Group`
    - `setVisible(visible: boolean): void`
    - `updateBrushCursor(visible: boolean, pos: Vec3 | null, shape: BrushShape, radius: number, tool: EditorToolId, material: VoxelMaterial, tunnelDir?: Vec3 | null): void`
    - `syncSpawnPins(spawns: readonly CustomSpawnPin[], validate: (pin: CustomSpawnPin) => SpawnPinStatus, hoveredPinId: string | null, time: number): void`
    - `dispose(): void`
- Produces on `DioramaScene`:
  - `setBaseWaterLevel(baseWaterLevel: number): void` (rebuilds walnut frame with `frameTopY = Math.max(7.2, baseWaterLevel + 1.4)` whenever height changes, disposing old geometries/materials cleanly)
  - `resizeBoard(sizeX: number, sizeY: number, sizeZ: number, baseWaterLevel?: number): void`
- Produces on `HybridCamera`:
  - `setMinDistance(minDist: number): void`
  - `panWorld(dx: number, dz: number): void`
  - `adjustTargetY(dy: number): void`

- [ ] **Step 1: Write failing tests in `tests/render/editor-renderer.test.ts` and `tests/render/hybrid-camera.test.ts`**

1. Create `tests/render/editor-renderer.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { EditorRenderer } from '../../src/render/EditorRenderer';
import { VoxelMaterial, type CustomSpawnPin } from '../../src/sim/game/Types';

describe('EditorRenderer brush cursor & spawn pin visuals', () => {
  it('updates ghost brush cursor shapes, syncs valid/invalid spawn pins, and disposes cleanly', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);
    renderer.updateBrushCursor(true, { x: 64, y: 15, z: 64 }, 'sphere', 4, 'add', VoxelMaterial.GRASS);
    renderer.updateBrushCursor(true, { x: 64, y: 15, z: 64 }, 'cube', 3, 'carve', VoxelMaterial.ROCK);
    renderer.updateBrushCursor(true, { x: 64, y: 15, z: 64 }, 'cylinder', 2, 'tunnel', VoxelMaterial.ROCK, { x: 1, y: 0, z: 0 });

    const pins: CustomSpawnPin[] = [
      { id: 'p1', x: 50.5, y: 15, z: 50.5, teamIndex: 0 },
      { id: 'p2', x: 70.5, y: 15, z: 70.5, teamIndex: null },
      { id: 'p3', x: 80.5, y: 4, z: 80.5, teamIndex: 1 },
    ];
    renderer.syncSpawnPins(pins, (p) => (p.id === 'p3' ? 'submerged' : 'valid'), 'p2', 0.5);
    const pinGroup = renderer.group.getObjectByName('editor-spawn-pins');
    expect(pinGroup?.children).toHaveLength(3);

    // Removing a pin disposes and removes its visual
    renderer.syncSpawnPins(pins.slice(0, 1), () => 'valid', null, 1.0);
    expect(pinGroup?.children).toHaveLength(1);

    expect(() => renderer.dispose()).not.toThrow();
  });
});
```

2. Append to `tests/render/hybrid-camera.test.ts`:
```ts
it('supports editor close zoom (MIN=14), panWorld, and adjustTargetY clamping', () => {
  const cam = new HybridCamera();
  const threeCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 600);
  const grid = new VoxelGrid(192, 72, 192);
  cam.setBoardSize(192, 72, 192, 195, 132);
  cam.setMinDistance(14);
  cam.recenter({ x: 96, y: 14, z: 96 });
  cam.zoom(-200);
  cam.panWorld(10, -5);
  cam.adjustTargetY(20);
  cam.update(threeCam, null, grid, 0.016);
  const dist = threeCam.position.distanceTo(new THREE.Vector3(106, 34, 91));
  expect(dist).toBeCloseTo(14, 0);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- tests/render/editor-renderer.test.ts tests/render/hybrid-camera.test.ts`
Expected: FAIL (`EditorRenderer` missing, new `HybridCamera` methods missing).

- [ ] **Step 3: Implement `EditorRenderer.ts`, `DioramaScene.setBaseWaterLevel`, and `HybridCamera` editor methods**

1. Create `src/render/EditorRenderer.ts`:
   - Shared geometries (`SphereGeometry(1, 18, 12)`, `BoxGeometry(2, 2, 2)`, `CylinderGeometry(1, 1, 2, 18)`) with both translucent `MeshBasicMaterial` (`opacity: 0.28`, `depthWrite: false`) and crisp `WireframeGeometry` / `LineSegments` overlay, scaled cleanly to `radius` (and elongated along `tunnelDir` for `tunnel` tool!).
   - `syncSpawnPins`: builds pole + base ring + pennant flag per pin ID (reusing existing groups by pin ID, removing & disposing stale per-pin materials), coloring Team 1–4 pins with `TEAM_COLORS[teamIndex]`, Any-Team with `#fbbf24`, hovered with enlarged ring, and invalid (`status !== 'valid'`) with pulsing `#ef4444` red!
   - Strict `dispose()` releasing all shared & per-pin geometries and materials.
2. Update `src/render/DioramaScene.ts`:
   - Track `private baseWaterLevel = INITIAL_WATER_LEVEL;` and compute `frameTopY = Math.max(FRAME_TOP_Y, this.baseWaterLevel + 1.4)` inside `buildTabletopFrame()`.
   - Add `setBaseWaterLevel(level: number)` calling `resizeBoard(this.boardSizeX, this.boardSizeY, this.boardSizeZ, level)` only when `Math.abs(newFrameTop - curFrameTop) > 0.05`.
   - Also remove the unused `disposables` dead field noted during Sub-Project 1 final review.
3. Update `src/render/HybridCamera.ts`:
   - Add `private minDistance = MIN_DISTANCE;` with `setMinDistance(d: number)` (`clamp(d, 8, 40)`).
   - Add `panWorld(dx: number, dz: number)` clamping `target.x/z` to `[0 .. boardSizeX/Z]` and `adjustTargetY(dy: number)` clamping `target.y` to `[2 .. Math.max(12, boardSizeY - 4)]`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- tests/render/editor-renderer.test.ts tests/render/hybrid-camera.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/render/EditorRenderer.ts src/render/DioramaScene.ts src/render/HybridCamera.ts tests/render/editor-renderer.test.ts tests/render/hybrid-camera.test.ts
git commit -m "feat(render): add EditorRenderer, dynamic walnut frame height, and editor camera controls"
```

---

### Task 5: `EditorOverlay`, `SetupOverlay` Custom Maps & `EndOverlay` "Edit Map" UI

**Files:**
- Create: `src/ui/EditorOverlay.ts`
- Modify: `src/ui/SetupOverlay.ts`
- Modify: `src/ui/EndOverlay.ts`
- Modify: `src/style.css`
- Test: `tests/ui/editor-overlay.test.ts`, `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- Produces in `src/ui/EditorOverlay.ts`:
  - `export interface EditorOverlayCallbacks { onNameChange; onSelectTool; onSelectShape; onRadiusChange; onSelectMaterial; onToggleAutoGrass; onToggleTunnelMode; onSelectSpawnTeam; onToggleXray; onSelectMapSize; onSelectBiome; onWaterPreview; onWaterCommit; onApplyTemplate; onRemoveSpawn; onUndo; onRedo; onSave; onExport; onImportFile; onPlayMap; onBackToSetup }`
  - `export class EditorOverlay` (`show()`, `hide()`, `isOpen()`, `sync(session, xrayEnabled, cursorPos)`, `showToast(msg, isError?)`, `dispose()`)
- Produces on `SetupOverlay`:
  - `SetupOverlayCallbacks` adds optional `onOpenEditor?: () => void`, `onSelectCustomMap?: (mapId: string | null) => void`, `onEditCustomMap?: (mapId: string) => void`, `onDeleteCustomMap?: (mapId: string) => void`, `onImportCustomMapFile?: (rawJson: string) => void`
  - `setCustomMaps(maps: readonly CustomMapMeta[], selectedId: string | null): void`
- Produces on `EndOverlay`:
  - `EndOverlayCallbacks` adds optional `onEditMap?: () => void`
  - `showPause(volume: number, muted: boolean, isCustomMap?: boolean): void`
  - `showMatchOver(engine: MatchEngine): void` (automatically checks `Boolean(engine.config.customMapId || engine.config.customMapName)` to show `Rematch (Same Map)` + `Edit Map` + `Back to Setup`!)

- [ ] **Step 1: Write failing tests in `tests/ui/editor-overlay.test.ts`**

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { EditorOverlay } from '../../src/ui/EditorOverlay';

// Minimal FakeElement harness matching tests/ui/ui-overlays.test.ts
class FakeClassList {
  private readonly s = new Set<string>();
  constructor(private readonly sync: (v: string) => void) {}
  setFromString(v: string) { this.s.clear(); for (const p of v.split(/\s+/)) if (p) this.s.add(p); }
  add(...t: string[]) { for (const x of t) if (x) this.s.add(x); this.sync([...this.s].join(' ')); }
  remove(...t: string[]) { for (const x of t) this.s.delete(x); this.sync([...this.s].join(' ')); }
  toggle(t: string, f?: boolean) { const on = f ?? !this.s.has(t); on ? this.s.add(t) : this.s.delete(t); this.sync([...this.s].join(' ')); return on; }
  contains(t: string) { return this.s.has(t); }
}

class FakeEl {
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  readonly classList: FakeClassList;
  private _cls = '';
  private _text = '';
  type = ''; value = ''; checked = false; disabled = false; title = ''; placeholder = ''; min = ''; max = ''; step = ''; maxLength = 0; accept = '';
  blurCount = 0;
  private readonly listeners = new Map<string, Array<(e: unknown) => void>>();
  constructor(readonly tagName: string) { this.classList = new FakeClassList((v) => { this._cls = v; }); }
  get className() { return this._cls; }
  set className(v: string) { this._cls = v; this.classList.setFromString(v); }
  get textContent() { return this.children.length === 0 ? this._text : this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v: string) { this._text = v; this.children = []; }
  get innerHTML() { return this.textContent; }
  set innerHTML(v: string) { if (v === '') { this.children = []; this._text = ''; } }
  appendChild(c: FakeEl) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c: FakeEl) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; }
  setAttribute(k: string, v: string) { this.attributes[k] = v; }
  addEventListener(t: string, fn: (e: unknown) => void) { const l = this.listeners.get(t) ?? []; l.push(fn); this.listeners.set(t, l); }
  dispatch(t: string) { for (const fn of this.listeners.get(t) ?? []) fn({ currentTarget: this, target: this }); }
  click() { if (!this.disabled) this.dispatch('click'); }
  blur() { this.blurCount++; }
}

function findAll(root: FakeEl, pred: (e: FakeEl) => boolean): FakeEl[] {
  const out: FakeEl[] = [];
  const walk = (n: FakeEl) => { if (pred(n)) out.push(n); for (const c of n.children) walk(c); };
  walk(root);
  return out;
}

describe('EditorOverlay two-zone UI & debounced water slider', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeEl(tag.toUpperCase()) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders 7 tools, blurs buttons on click, and commits water level only on change', () => {
    const root = new FakeEl('DIV');
    const onSelectTool = vi.fn();
    const onWaterPreview = vi.fn();
    const onWaterCommit = vi.fn();
    const onPlayMap = vi.fn();

    const overlay = new EditorOverlay(root as unknown as HTMLElement, {
      onNameChange: vi.fn(),
      onSelectTool,
      onSelectShape: vi.fn(),
      onRadiusChange: vi.fn(),
      onSelectMaterial: vi.fn(),
      onToggleAutoGrass: vi.fn(),
      onToggleTunnelMode: vi.fn(),
      onSelectSpawnTeam: vi.fn(),
      onToggleXray: vi.fn(),
      onSelectMapSize: vi.fn(),
      onSelectBiome: vi.fn(),
      onWaterPreview,
      onWaterCommit,
      onApplyTemplate: vi.fn(),
      onRemoveSpawn: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onSave: vi.fn(),
      onExport: vi.fn(),
      onImportFile: vi.fn(),
      onPlayMap,
      onBackToSetup: vi.fn(),
    });

    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    overlay.show();
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });

    const toolBtns = findAll(root, (e) => Boolean(e.dataset.editorTool));
    expect(toolBtns).toHaveLength(7);
    toolBtns[2].click(); // tunnel
    expect(onSelectTool).toHaveBeenCalledWith('tunnel');
    expect(toolBtns[2].blurCount).toBeGreaterThan(0);

    const waterSlider = findAll(root, (e) => e.className.includes('editor-water-slider'))[0];
    waterSlider.value = '10.5';
    waterSlider.dispatch('input');
    expect(onWaterPreview).toHaveBeenCalledWith(10.5);
    expect(onWaterCommit).not.toHaveBeenCalled();
    waterSlider.dispatch('change');
    expect(onWaterCommit).toHaveBeenCalledWith(6.0, 10.5);

    const playBtn = findAll(root, (e) => e.className.includes('editor-play-btn'))[0];
    playBtn.click();
    expect(onPlayMap).toHaveBeenCalledTimes(1);
    expect(playBtn.blurCount).toBeGreaterThan(0);
    overlay.dispose();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/ui/editor-overlay.test.ts`
Expected: FAIL (`EditorOverlay.ts` missing).

- [ ] **Step 3: Implement `EditorOverlay.ts`, update `SetupOverlay.ts`, `EndOverlay.ts`, and `src/style.css`**

1. Create `src/ui/EditorOverlay.ts`:
   - Compact **Top Bar** (Map Name input, Undo/Redo buttons with counts, Save, Export, Import `.cbmap`, **Play Map** primary CTA, Back).
   - **Left Tool Rail**: 7 tools (`1 Add`, `2 Carve`, `3 Tunnel`, `4 Paint`, `5 Raise`, `6 Flatten`, `7 Spawn`), 3 Shape pills (`Sphere`, `Cube`, `Cylinder`), Radius slider (`1–10`), 6 Material swatches (`Grass`, `Dirt`, `Rock`, `Sand`, `Snow`, `Charred`), contextual toggles (`Auto-Grass`, `Tunnel: Level / Free 3D`, `Spawn Team: Any / T1–T4`, `X-Ray [X]`).
   - **Collapsible Right Map Panel**: Map Size (`Small / Medium / Large`), Biome (`Temperate / Alpine / Desert / Volcanic`), Water Level slider (`2..14`, `step = 0.5`) capturing `waterBefore` on first `input` and calling `onWaterPreview` on `input` + `onWaterCommit(before, after)` on `change`, Starter Templates (`Procedural`, `Flat Island`, `Blank Ocean`), and Spawn Pins list (`×` delete + valid/invalid badge).
   - **Bottom Status Strip**: cursor `(x, y, z)`, spawn pin count (`valid / total`), unsaved badge, inline toast message, compact controls hint.
   - Every button calls `blurTarget(e)` immediately on click!
2. Update `src/ui/SetupOverlay.ts`:
   - Add **`Level Editor`** button in header next to `Quick Play`.
   - Add compact **Custom Maps** section under Map & Rules showing `Procedural Island` pill + saved custom map chips (each selectable for live preview & match play, with `Edit` and `×` delete actions, plus `Import .cbmap` button). Disable Procedural preset/seed controls visually when a Custom Map is selected.
3. Update `src/ui/EndOverlay.ts`:
   - Add optional `onEditMap?: () => void` to `EndOverlayCallbacks`.
   - Update `showPause(volume, muted, isCustomMap = false)`: when `isCustomMap`, label `"Restart Custom Map"` and include **`Edit Map`** button.
   - Update `showMatchOver(engine)`: when `Boolean(engine.config.customMapId || engine.config.customMapName)`, primary button is **`Rematch (Same Map)`** (`onRestartSameSeed()`), plus **`Edit Map`** (`onEditMap?.()`), plus **`Back to Setup`**.
4. Update `src/style.css` with crisp, non-overlapping styles for `.editor-overlay` (`pointer-events: none`), `.editor-topbar`, `.editor-left-rail`, `.editor-right-panel`, `.editor-status-bar`, `.editor-toast`, `.material-swatch`, and Setup Custom Maps chips.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- tests/ui/editor-overlay.test.ts tests/ui/ui-overlays.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ui/EditorOverlay.ts src/ui/SetupOverlay.ts src/ui/EndOverlay.ts src/style.css tests/ui/editor-overlay.test.ts tests/ui/ui-overlays.test.ts
git commit -m "feat(ui): add EditorOverlay, Setup custom maps library, and EndOverlay Edit Map actions"
```

---

### Task 6: 3-Mode App Wiring (`setup | editor | match`) in `src/main.ts` & Live Browser Verification

**Files:**
- Modify: `src/main.ts`

**Interfaces:**
- Consumes all Tasks 1–5 modules (`EditorSession`, `CustomMapStore`, `EditorRenderer`, `EditorOverlay`, `DioramaScene.setBaseWaterLevel`, `HybridCamera.setMinDistance/panWorld/adjustTargetY`, `SetupOverlay` custom maps, `EndOverlay.onEditMap`).

- [ ] **Step 1: Wire `'setup' | 'editor' | 'match'` mode lifecycle and full Editor controls in `src/main.ts`**

1. Add `type AppMode = 'setup' | 'editor' | 'match';` plus `customMapStore = new CustomMapStore()`, `editorRenderer = new EditorRenderer()`, `editorSession: EditorSession | null = null`, `editorXrayEnabled = false`, `editorHoverHit`, `editorFlattenY`, `selectedSetupCustomMapId: string | null = null`, `activeCustomGridTemplate: VoxelGrid | null = null`.
2. **`enterEditorMode(fromCustomMapId?: string | null)`:**
   - Cleans up any active match (`disposeUnitVisuals`, `effects.clear`, `speechBubbles.clear`, `matchHud.hide`, `endOverlay.hide`, `setupOverlay.hide`).
   - Reuses preserved `editorSession` if returning from Pause/Match Over on the same unsaved editor session; otherwise loads saved map (`customMapStore.loadMap(id)`) or creates a fresh `EditorSession` initialized from current `previewGrid.clone()` + `previewParams`.
   - Calls `ensureBoardSize(session.mapSize, session.waterLevel)`, sets `diorama.mesher.setBiome(session.biome)`, `session.grid.markAllDirty()`, `diorama.mesher.syncDirtyChunks(session.grid)`, `diorama.setWaterLevel(session.waterLevel, true)`, `diorama.fogTexture.setEnabled(false)`, `hybridCamera.setSetupPreview(false)`, `hybridCamera.setMode('tabletop')`, `hybridCamera.setMinDistance(14)`, centers camera on board center, shows `editorRenderer` + `editorOverlay`.
3. **Editor Raycast (`raycastEditorCursor(clientX, clientY)`):**
   - Casts `raycastVoxels(session.grid, origin, dir, 480)`.
   - If dragging `flatten` with locked `editorFlattenY !== null`: intersect ray with horizontal plane `y = editorFlattenY`.
   - Else if tool is `'add' | 'raise' | 'flatten'` and `(!hit.hit || hit.point.y < session.waterLevel)`: intersect ray with horizontal sea-level plane `y = Math.floor(session.waterLevel)` clamped to board XZ!
4. **Editor Pointer & Keyboard Controls:**
   - `Left-click / drag` on canvas: `spawn` calls `session.placeOrToggleSpawn(...)`; terrain tools call `session.beginStroke(...)` on `pointerdown`, `session.applyDab(...)` on `pointerdown` & `pointermove`, and `session.commitStroke()` on `window` `pointerup` AND `window.blur`!
   - `Right-drag`: `hybridCamera.orbit(dx, dy)`.
   - `Middle-drag` or `Shift + Left-drag`: `hybridCamera.pan(dx, dy)`.
   - `Wheel`: `hybridCamera.zoom(...)` down to `14`.
   - `frame()` continuous camera pan in Editor: `[WASD]` calls `hybridCamera.panWorld(...)` along camera forward/right; `[Q/E]` calls `hybridCamera.adjustTargetY(...)`.
   - Discrete hotkeys (yielding to `isEditableElementFocused`): `Digit1..7` select tools, `BracketLeft` / `BracketRight` adjust radius `1..10`, `(Ctrl|Meta)+KeyZ` Undo, `(Ctrl|Meta)+Shift+KeyZ` / `(Ctrl|Meta)+KeyY` Redo, `KeyX` toggle X-Ray cutaway (`diorama.fogTexture.setCutaway(editorXrayEnabled && hover !== null, hover?.point)`), `Delete`/`Backspace` remove hovered Spawn Pin.
5. **Save / Export / Import / Play Map / Rematch / Edit Map:**
   - **Save:** Generates `session.mapId` if null, serializes `session.toCustomMapData()`, calls `customMapStore.saveMap(...)`, refreshes `setupOverlay.setCustomMaps(...)`, shows toast (`"Saved!"` or quota error).
   - **Export:** Downloads `<slug>.cbmap` via `Blob` + temporary `<a download>`.
   - **Import:** Calls `customMapStore.importMapJson(rawJson)` and loads the imported map directly into `editorSession` (or Setup preview), showing inline toast on success or validation error.
   - **Play Map:** Runs `session.hasPlayableDryLand(2)` pre-flight check (shows toast `"Add dry terrain above water level before playing!"` if failed); preserves live `editorSession` in memory; stores `activeCustomGridTemplate = session.grid.clone()`; launches `startMatch` with `customWaterLevel`, `customSpawns`, `customMapId`, `customMapName`, and `editorSession.grid.clone()`!
   - **Rematch (`restartSameSeed`):** If `activeCustomGridTemplate` is present, launches a clean clone of `activeCustomGridTemplate` (preserving custom water level & spawns!).
   - **New Random Island (`startNewRandomIsland`):** Clears `activeCustomGridTemplate`, `customMapId`, `customMapName`, `customWaterLevel`, `customSpawns` and rolls a fresh procedural seed.
   - **Edit Map (`onEditMap`):** Transitions straight back into `'editor'` mode (reusing live `editorSession` with unsaved edits & Undo history intact, or loading `lastMatchConfig.customMapId` from `customMapStore`).
   - Always resets `hybridCamera.setMinDistance(22)` and `editorRenderer.setVisible(false)` and `diorama.fogTexture.setCutaway(false)` when leaving `'editor'` mode!

- [ ] **Step 2: Run full test suite & production build**

Run: `npm test && npm run build`
Expected: ALL Vitest suites pass with 0 errors, `tsc --noEmit && vite build` exits 0.

- [ ] **Step 3: Live Browser Verification (Controller)**

Start Vite (`npx vite --port 5179 --strictPort`) and verify via `browser` subagent (`Model: "flash"`):
1. Open `http://localhost:5179/`, click **Level Editor** in Setup Overlay.
2. Sculpt terrain with **Add**, bore a horizontal tunnel with **Tunnel** + toggle **X-Ray [X]**, place 2 **Spawn Pins**, adjust **Water Level** slider (confirming walnut frame updates), click **Save**, then click **Play Map**.
3. Confirm match starts on the sculpted custom map with countryballs spawned at custom pins, open Pause (`[Esc]`) → **Edit Map**, confirm returning cleanly to the editor with edits & Undo intact, and confirm **0 console / page / WebGL errors**.

- [ ] **Step 4: Commit**

```bash
git add src/main.ts
git commit -m "feat(app): wire 3-mode Setup/Editor/Match lifecycle, Blank Ocean sculpting, and Play/Edit Map flow"
```
