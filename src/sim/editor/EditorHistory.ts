import { BiomeId, CustomSpawnPin, getMapSizePreset, MapSizeId, VoxelMaterial } from '../game/Types';
import { VoxelGrid } from '../voxel/VoxelGrid';
import { decodeVoxelsRle, encodeVoxelsRle } from './CustomMapFormat';

export interface EditorSnapshot {
  voxelsRle: Uint8Array;
  spawns: CustomSpawnPin[];
  waterLevel: number;
  biome: BiomeId;
  mapSize: MapSizeId;
}

export interface EditorHistoryState {
  grid: VoxelGrid;
  spawns: CustomSpawnPin[];
  waterLevel: number;
  biome: BiomeId;
  mapSize: MapSizeId;
}

export interface HistoryApplyResult {
  applied: boolean;
  gridChanged: boolean;
  spawnsChanged: boolean;
  waterChanged: boolean;
  biomeChanged: boolean;
  sizeChanged: boolean;
}

type HistoryEntry =
  | {
      kind: 'voxels';
      indices: Uint32Array;
      before: Uint8Array;
      after: Uint8Array;
    }
  | {
      kind: 'spawns';
      before: CustomSpawnPin[];
      after: CustomSpawnPin[];
    }
  | {
      kind: 'water';
      before: number;
      after: number;
    }
  | {
      kind: 'snapshot';
      before: EditorSnapshot;
      after: EditorSnapshot;
    };

function cloneSpawns(spawns: readonly CustomSpawnPin[]): CustomSpawnPin[] {
  return spawns.map((pin) => ({ ...pin }));
}

function emptyResult(): HistoryApplyResult {
  return {
    applied: false,
    gridChanged: false,
    spawnsChanged: false,
    waterChanged: false,
    biomeChanged: false,
    sizeChanged: false,
  };
}

function applyVoxelDelta(grid: VoxelGrid, indices: Uint32Array, values: Uint8Array): void {
  const sizeX = grid.sizeX;
  const sizeZ = grid.sizeZ;
  const len = indices.length;

  for (let i = 0; i < len; i++) {
    const idx = indices[i];
    const x = idx % sizeX;
    const rem = (idx - x) / sizeX;
    const z = rem % sizeZ;
    const y = (rem - z) / sizeZ;
    grid.set(x, y, z, values[i] as VoxelMaterial);
  }
}

function applySnapshot(
  state: EditorHistoryState,
  target: EditorSnapshot,
): HistoryApplyResult {
  const sizeChanged = target.mapSize !== state.mapSize;
  const p = sizeChanged ? getMapSizePreset(target.mapSize) : null;
  const nextGrid = p ? new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ) : state.grid;
  const raw = nextGrid.rawData();
  const decoded = decodeVoxelsRle(target.voxelsRle, raw.length);
  if (decoded === null) {
    return emptyResult();
  }

  raw.set(decoded);
  raw.fill(VoxelMaterial.BEDROCK, 0, nextGrid.sizeX * nextGrid.sizeZ);
  nextGrid.markAllDirty();
  state.grid = nextGrid;
  state.mapSize = target.mapSize;

  const waterChanged = state.waterLevel !== target.waterLevel;
  const biomeChanged = state.biome !== target.biome;
  const spawnsChanged = true;

  state.spawns = cloneSpawns(target.spawns);
  state.waterLevel = target.waterLevel;
  state.biome = target.biome;

  return {
    applied: true,
    gridChanged: true,
    spawnsChanged,
    waterChanged,
    biomeChanged,
    sizeChanged,
  };
}

/**
 * Bounded FIFO undo/redo history stack supporting sparse voxel deltas, spawn lists,
 * water level commits, and hybrid-RLE full-grid snapshots for undoable template wipes.
 */
export class EditorHistory {
  readonly maxEntries: number;
  private readonly undoStack: HistoryEntry[] = [];
  private readonly redoStack: HistoryEntry[] = [];

  constructor(maxEntries = 40) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoCount(): number {
    return this.undoStack.length;
  }

  get redoCount(): number {
    return this.redoStack.length;
  }

  static captureSnapshot(state: EditorHistoryState): EditorSnapshot {
    return {
      voxelsRle: encodeVoxelsRle(state.grid.rawData()),
      spawns: cloneSpawns(state.spawns),
      waterLevel: state.waterLevel,
      biome: state.biome,
      mapSize: state.mapSize,
    };
  }

  private pushEntry(entry: HistoryEntry): void {
    this.redoStack.length = 0;
    this.undoStack.push(entry);
    while (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
  }

  pushVoxels(indices: Uint32Array, before: Uint8Array, after: Uint8Array): void {
    if (indices.length === 0) return;
    this.pushEntry({
      kind: 'voxels',
      indices,
      before,
      after,
    });
  }

  pushSpawns(before: readonly CustomSpawnPin[], after: readonly CustomSpawnPin[]): void {
    this.pushEntry({
      kind: 'spawns',
      before: cloneSpawns(before),
      after: cloneSpawns(after),
    });
  }

  pushWater(before: number, after: number): void {
    if (before === after) return;
    this.pushEntry({
      kind: 'water',
      before,
      after,
    });
  }

  // ponytail: one step holds two RLE grids (~0.1-0.3 MB on Large, ~25 MB worst case), no dedupe
  pushSnapshot(before: EditorSnapshot, after: EditorSnapshot): void {
    this.pushEntry({
      kind: 'snapshot',
      before: {
        voxelsRle: before.voxelsRle,
        spawns: cloneSpawns(before.spawns),
        waterLevel: before.waterLevel,
        biome: before.biome,
        mapSize: before.mapSize,
      },
      after: {
        voxelsRle: after.voxelsRle,
        spawns: cloneSpawns(after.spawns),
        waterLevel: after.waterLevel,
        biome: after.biome,
        mapSize: after.mapSize,
      },
    });
  }

  undo(state: EditorHistoryState): HistoryApplyResult {
    const entry = this.undoStack.pop();
    if (!entry) return emptyResult();

    let result: HistoryApplyResult;
    switch (entry.kind) {
      case 'voxels':
        applyVoxelDelta(state.grid, entry.indices, entry.before);
        result = {
          applied: true,
          gridChanged: true,
          spawnsChanged: false,
          waterChanged: false,
          biomeChanged: false,
          sizeChanged: false,
        };
        break;
      case 'spawns':
        state.spawns = cloneSpawns(entry.before);
        result = {
          applied: true,
          gridChanged: false,
          spawnsChanged: true,
          waterChanged: false,
          biomeChanged: false,
          sizeChanged: false,
        };
        break;
      case 'water':
        state.waterLevel = entry.before;
        result = {
          applied: true,
          gridChanged: false,
          spawnsChanged: false,
          waterChanged: true,
          biomeChanged: false,
          sizeChanged: false,
        };
        break;
      case 'snapshot':
        result = applySnapshot(state, entry.before);
        break;
    }

    if (result.applied) {
      this.redoStack.push(entry);
    }
    return result;
  }

  redo(state: EditorHistoryState): HistoryApplyResult {
    const entry = this.redoStack.pop();
    if (!entry) return emptyResult();

    let result: HistoryApplyResult;
    switch (entry.kind) {
      case 'voxels':
        applyVoxelDelta(state.grid, entry.indices, entry.after);
        result = {
          applied: true,
          gridChanged: true,
          spawnsChanged: false,
          waterChanged: false,
          biomeChanged: false,
          sizeChanged: false,
        };
        break;
      case 'spawns':
        state.spawns = cloneSpawns(entry.after);
        result = {
          applied: true,
          gridChanged: false,
          spawnsChanged: true,
          waterChanged: false,
          biomeChanged: false,
          sizeChanged: false,
        };
        break;
      case 'water':
        state.waterLevel = entry.after;
        result = {
          applied: true,
          gridChanged: false,
          spawnsChanged: false,
          waterChanged: true,
          biomeChanged: false,
          sizeChanged: false,
        };
        break;
      case 'snapshot':
        result = applySnapshot(state, entry.after);
        break;
    }

    if (result.applied) {
      this.undoStack.push(entry);
    }
    return result;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
