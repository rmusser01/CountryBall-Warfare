import { BiomeId, CustomSpawnPin, FortSlotDef, getBoardPreset, MapSizeId, VoxelMaterial } from '../game/Types';
import { VoxelGrid } from '../voxel/VoxelGrid';
import { decodeVoxelsRle, encodeVoxelsRle } from './CustomMapFormat';

export interface EditorSnapshot {
  voxelsRle: Uint8Array;
  spawns: CustomSpawnPin[];
  fortSlots: FortSlotDef[];
  waterLevel: number;
  biome: BiomeId;
  mapSize: MapSizeId;
  /** A side view map; `mapSize` then names a strip size. */
  strip: boolean;
  /** The saved map this was; restored only across a 3D / Side View switch. */
  mapId?: string | null;
  structureColumns: Uint8Array | null;
}

export interface EditorHistoryState {
  grid: VoxelGrid;
  mapId?: string | null;
  spawns: CustomSpawnPin[];
  fortSlots?: FortSlotDef[];
  waterLevel: number;
  biome: BiomeId;
  mapSize: MapSizeId;
}

export interface HistoryApplyResult {
  applied: boolean;
  gridChanged: boolean;
  spawnsChanged: boolean;
  fortSlotsChanged: boolean;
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
      kind: 'fort_slots';
      before: FortSlotDef[];
      after: FortSlotDef[];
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

function cloneFortSlot(slot: FortSlotDef): FortSlotDef {
  const cloned: FortSlotDef = {
    id: slot.id,
    x: slot.x,
    y: slot.y,
    z: slot.z,
    ownerTeamIndex: slot.ownerTeamIndex,
    isKeep: slot.isKeep,
    neighbors: slot.neighbors.slice(),
  };
  if (slot.bridgeTargetSlotId !== undefined) {
    cloned.bridgeTargetSlotId = slot.bridgeTargetSlotId;
  }
  return cloned;
}

function cloneFortSlots(slots?: readonly FortSlotDef[]): FortSlotDef[] {
  return slots ? slots.map(cloneFortSlot) : [];
}

function emptyResult(): HistoryApplyResult {
  return {
    applied: false,
    gridChanged: false,
    spawnsChanged: false,
    fortSlotsChanged: false,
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
  const sizeChanged = target.mapSize !== state.mapSize || target.strip !== state.grid.strip;
  const p = sizeChanged ? getBoardPreset(target.strip ? 'side' : undefined, target.mapSize) : null;
  const nextGrid = p ? new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ, { strip: target.strip }) : state.grid;
  const raw = nextGrid.rawData();
  const decoded = decodeVoxelsRle(target.voxelsRle, raw.length);
  if (decoded === null) {
    return emptyResult();
  }

  raw.set(decoded);
  raw.fill(VoxelMaterial.BEDROCK, 0, nextGrid.sizeX * nextGrid.sizeZ);
  nextGrid.structureColumns = target.structureColumns?.slice() ?? null;
  nextGrid.markAllDirty();
  // Only a view switch changes which saved map this is: a save keeps its id through any other undo
  if (target.strip !== state.grid.strip) state.mapId = target.mapId;
  state.grid = nextGrid;
  state.mapSize = target.mapSize;

  const waterChanged = state.waterLevel !== target.waterLevel;
  const biomeChanged = state.biome !== target.biome;
  const spawnsChanged = true;
  const fortSlotsChanged = true;

  state.spawns = cloneSpawns(target.spawns);
  state.fortSlots = cloneFortSlots(target.fortSlots);
  state.waterLevel = target.waterLevel;
  state.biome = target.biome;

  return {
    applied: true,
    gridChanged: true,
    spawnsChanged,
    fortSlotsChanged,
    waterChanged,
    biomeChanged,
    sizeChanged,
  };
}

export const HISTORY_BYTE_BUDGET = 64 * 1024 * 1024;

function entryBytes(e: HistoryEntry): number {
  if (e.kind === 'voxels') return e.indices.byteLength + e.before.byteLength + e.after.byteLength;
  if (e.kind === 'snapshot') return e.before.voxelsRle.byteLength + e.after.voxelsRle.byteLength;
  return 0;
}

/**
 * Bounded FIFO undo/redo history stack supporting sparse voxel deltas, spawn lists,
 * water level commits, and hybrid-RLE full-grid snapshots for undoable template wipes.
 */
export class EditorHistory {
  readonly maxEntries: number;
  private readonly undoStack: HistoryEntry[] = [];
  private readonly redoStack: HistoryEntry[] = [];

  readonly byteBudget: number;

  constructor(maxEntries = 40, byteBudget = HISTORY_BYTE_BUDGET) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.byteBudget = byteBudget;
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
      structureColumns: state.grid.structureColumns?.slice() ?? null,
      spawns: cloneSpawns(state.spawns),
      fortSlots: cloneFortSlots(state.fortSlots),
      waterLevel: state.waterLevel,
      biome: state.biome,
      mapSize: state.mapSize,
      strip: state.grid.strip,
      mapId: state.mapId,
    };
  }

  private pushEntry(entry: HistoryEntry): void {
    this.redoStack.length = 0;
    this.undoStack.push(entry);
    while (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    // The newest step always stays undoable, even if it alone exceeds the budget.
    let total = 0;
    for (const e of this.undoStack) total += entryBytes(e);
    while (total > this.byteBudget && this.undoStack.length > 1) {
      total -= entryBytes(this.undoStack.shift()!);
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

  pushFortSlotsChange(before: readonly FortSlotDef[], after: readonly FortSlotDef[]): void {
    this.pushEntry({
      kind: 'fort_slots',
      before: cloneFortSlots(before),
      after: cloneFortSlots(after),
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

  // One step holds two RLE grids (~0.1-0.3 MB on Large, ~25 MB worst case), no dedupe; the 64 MiB byte budget and the 40-step cap bound the total.
  pushSnapshot(before: EditorSnapshot, after: EditorSnapshot): void {
    this.pushEntry({
      kind: 'snapshot',
      before: {
        voxelsRle: before.voxelsRle,
        spawns: cloneSpawns(before.spawns),
        fortSlots: cloneFortSlots(before.fortSlots),
        waterLevel: before.waterLevel,
        biome: before.biome,
        mapSize: before.mapSize,
        strip: before.strip,
        structureColumns: before.structureColumns,
        mapId: before.mapId,
      },
      after: {
        voxelsRle: after.voxelsRle,
        spawns: cloneSpawns(after.spawns),
        fortSlots: cloneFortSlots(after.fortSlots),
        waterLevel: after.waterLevel,
        biome: after.biome,
        mapSize: after.mapSize,
        strip: after.strip,
        structureColumns: after.structureColumns,
        mapId: after.mapId,
      },
    });
  }

  undo(state: EditorHistoryState): HistoryApplyResult {
    const entry = this.undoStack[this.undoStack.length - 1];
    if (!entry) return emptyResult();

    let result: HistoryApplyResult;
    switch (entry.kind) {
      case 'voxels':
        applyVoxelDelta(state.grid, entry.indices, entry.before);
        result = {
          applied: true,
          gridChanged: true,
          spawnsChanged: false,
          fortSlotsChanged: false,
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
          fortSlotsChanged: false,
          waterChanged: false,
          biomeChanged: false,
          sizeChanged: false,
        };
        break;
      case 'fort_slots':
        state.fortSlots = cloneFortSlots(entry.before);
        result = {
          applied: true,
          gridChanged: false,
          spawnsChanged: false,
          fortSlotsChanged: true,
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
          fortSlotsChanged: false,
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
      this.undoStack.pop();
      this.redoStack.push(entry);
    }
    return result;
  }

  redo(state: EditorHistoryState): HistoryApplyResult {
    const entry = this.redoStack[this.redoStack.length - 1];
    if (!entry) return emptyResult();

    let result: HistoryApplyResult;
    switch (entry.kind) {
      case 'voxels':
        applyVoxelDelta(state.grid, entry.indices, entry.after);
        result = {
          applied: true,
          gridChanged: true,
          spawnsChanged: false,
          fortSlotsChanged: false,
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
          fortSlotsChanged: false,
          waterChanged: false,
          biomeChanged: false,
          sizeChanged: false,
        };
        break;
      case 'fort_slots':
        state.fortSlots = cloneFortSlots(entry.after);
        result = {
          applied: true,
          gridChanged: false,
          spawnsChanged: false,
          fortSlotsChanged: true,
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
          fortSlotsChanged: false,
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
      this.redoStack.pop();
      this.undoStack.push(entry);
    }
    return result;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
