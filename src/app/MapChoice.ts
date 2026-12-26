import type { BiomeId, CustomSpawnPin, FortSlotDef, MapSizeId } from '../sim/game/Types';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';

/** A custom map as the next match would use it. */
export interface CustomMapChoice {
  grid: VoxelGrid;
  spawns: CustomSpawnPin[] | null;
  fortSlots: FortSlotDef[] | null;
  waterLevel?: number;
  id?: string;
  name?: string;
  biome?: BiomeId;
  mapSize?: MapSizeId;
}

export class MapChoice {
  /** The map picked in setup. */
  selectedId: string | null = null;
  /** The template of the custom map being previewed or played. */
  active: CustomMapChoice | null = null;

  /** Drops the template; the picked id stays. */
  clear(): void {
    this.active = null;
  }
}

export function cloneFortSlotDefs(slots: readonly FortSlotDef[]): FortSlotDef[] {
  return slots.map((slot) => ({
    ...slot,
    neighbors: slot.neighbors.slice(),
  }));
}
