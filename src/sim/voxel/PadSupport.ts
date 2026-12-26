import type { FortSlotDef } from '../core/Types';
import type { VoxelGrid } from './VoxelGrid';

export const MAX_PAD_DROP = 6;
export const MAX_PAD_SUBMERGED_RATIO = 0.5;
export interface PadSupportResult {
  buildable: boolean;
  maxDrop: number;
  submergedRatio: number;
}

/**
 * Evaluates terrain support beneath a slot pad footprint (`[-halfXZ .. +halfXZ]`).
 * Scans downward from `slot.y - 1` so overhead roofs or bridges cannot mask craters beneath the pad.
 * Returns `buildable: false` if more than 50% of columns are submerged (`surfaceY < waterLevel + 1`)
 * or if any column drops more than 6 voxels below `slot.y - 1`.
 */
export function measurePadSupport(
  grid: VoxelGrid,
  slot: FortSlotDef,
  waterLevel: number,
  halfXZ = 2,
): PadSupportResult {
  const cx = Math.floor(slot.x);
  const baseY = Math.floor(slot.y);
  const cz = Math.floor(slot.z);
  const r = Math.max(0, Math.floor(halfXZ));
  const expectedGroundY = Math.min(grid.sizeY - 1, baseY - 1);
  const minDrySurfaceY = waterLevel + 1;

  let totalCols = 0;
  let submergedCols = 0;
  let maxDrop = 0;

  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      totalCols++;
      const x = cx + dx;
      const z = cz + dz;
      let surfY = -1;
      if (x >= 0 && x < grid.sizeX && z >= 0 && z < grid.sizeZ && expectedGroundY >= 0) {
        for (let y = expectedGroundY; y >= 0; y--) {
          if (grid.isSolid(x, y, z)) {
            surfY = y;
            break;
          }
        }
      }
      if (surfY < minDrySurfaceY) {
        submergedCols++;
      }
      const drop = surfY < 0 ? Math.max(expectedGroundY, MAX_PAD_DROP + 1) : Math.max(0, expectedGroundY - surfY);
      if (drop > maxDrop) {
        maxDrop = drop;
      }
    }
  }

  const submergedRatio = totalCols > 0 ? submergedCols / totalCols : 1;
  const inVerticalRange = baseY >= 2 && baseY < grid.sizeY - 2;
  const buildable =
    inVerticalRange &&
    submergedRatio <= MAX_PAD_SUBMERGED_RATIO &&
    maxDrop <= MAX_PAD_DROP;

  return { buildable, maxDrop, submergedRatio };
}
