import {
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type BridgeShape,
  type UnitState,
  type Vec3,
} from './Types';
import type { FogOfWar } from './FogOfWar';
import type { VoxelGrid } from '../voxel/VoxelGrid';

export const BRIDGE_SHAPE_ORDER: readonly BridgeShape[] = ['flat', 'ramp', 'wall'];

export const BRIDGE_SHAPE_LABELS: Record<BridgeShape, string> = {
  flat: 'Flat Bridge',
  ramp: '30° Ramp',
  wall: 'Blast Wall',
};

export const BRIDGE_UNIT_CLEARANCE = UNIT_COLLISION_RADIUS + 0.6;

/**
 * Computes deduplicated integer voxel coordinates for a destructible steel bridge,
 * 30° ramp, or blast wall rotated around `(center, yaw)`.
 */
export function computeBridgeVoxels(center: Vec3, yaw: number, shape: BridgeShape): Vec3[] {
  const bx = Math.round(center.x);
  const by = Math.floor(center.y);
  const bz = Math.round(center.z);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  const seen = new Set<string>();
  const voxels: Vec3[] = [];

  const emit = (lx: number, ly: number, lz: number): void => {
    const rx = lx * cosY + lz * sinY;
    const rz = -lx * sinY + lz * cosY;
    const gx = bx + Math.round(rx);
    const gy = by + ly;
    const gz = bz + Math.round(rz);
    const key = `${gx},${gy},${gz}`;
    if (!seen.has(key)) {
      seen.add(key);
      voxels.push({ x: gx, y: gy, z: gz });
    }
  };

  if (shape === 'flat') {
    for (let lx = -4; lx <= 4; lx++) {
      for (let lz = -1; lz <= 1; lz++) {
        emit(lx, 0, lz);
      }
    }
  } else if (shape === 'ramp') {
    for (let lx = -4; lx <= 4; lx++) {
      const topY = Math.floor((lx + 4) * 0.5);
      for (let lz = -1; lz <= 1; lz++) {
        emit(lx, topY, lz);
        if (topY > 0) {
          emit(lx, topY - 1, lz);
        }
      }
    }
  } else {
    for (let lx = 0; lx <= 1; lx++) {
      for (let ly = 0; ly <= 4; ly++) {
        for (let lz = -3; lz <= 3; lz++) {
          emit(lx, ly, lz);
        }
      }
    }
  }

  return voxels;
}

/**
 * Validates whether a bridge/ramp/wall placement is legal:
 * - Allows partial cliffside overlap (`emptyCount >= 1`), rejects 100%-solid burial (`emptyCount === 0`)
 * - Protects board borders, `y = 0` bedrock, ceiling margin, and submerged water cells
 * - Enforces Fog of War exploration and `BRIDGE_UNIT_CLEARANCE` around alive countryballs
 */
export function validateBridgePlacement(
  center: Vec3,
  yaw: number,
  shape: BridgeShape,
  grid: VoxelGrid,
  waterLevel: number,
  units: readonly UnitState[],
  fog: FogOfWar,
  viewerTeam: number | null,
): { valid: boolean; voxels: Vec3[]; emptyCount: number } {
  const voxels = computeBridgeVoxels(center, yaw, shape);
  if (voxels.length === 0) {
    return { valid: false, voxels, emptyCount: 0 };
  }

  const minWaterY = Math.floor(waterLevel);
  const clearanceSq = BRIDGE_UNIT_CLEARANCE * BRIDGE_UNIT_CLEARANCE;
  let emptyCount = 0;
  let valid = true;

  if (fog.enabled && viewerTeam !== null && !fog.isPointExplored(viewerTeam, center)) {
    valid = false;
  }

  for (const v of voxels) {
    const gx = v.x;
    const gy = v.y;
    const gz = v.z;

    if (!grid.isSolid(gx, gy, gz)) {
      emptyCount++;
    }

    if (!valid) continue;

    if (
      gx < 1 ||
      gx >= grid.sizeX - 1 ||
      // A strip has no z border: every slice is the same and stamps fill them all.
      (!grid.strip && (gz < 1 || gz >= grid.sizeZ - 1)) ||
      gy < 1 ||
      gy >= grid.sizeY - 2 ||
      gy < minWaterY
    ) {
      valid = false;
      continue;
    }

    const vcx = gx + 0.5;
    const vcy = gy + 0.5;
    const vcz = gz + 0.5;
    for (const unit of units) {
      if (!unit.alive) continue;
      const dx = unit.pos.x - vcx;
      const dy = unit.pos.y - vcy;
      const dz = unit.pos.z - vcz;
      if (dx * dx + dy * dy + dz * dz < clearanceSq) {
        valid = false;
        break;
      }
    }
  }

  if (emptyCount === 0) {
    valid = false;
  }

  return { valid, voxels, emptyCount };
}

/**
 * Stamps empty bridge voxels into `grid` as destructible `VoxelMaterial.ROCK`,
 * preserving `y = 0` bedrock and any pre-existing solid voxels.
 */
export function stampBridgeVoxels(grid: VoxelGrid, voxels: readonly Vec3[]): number {
  let placed = 0;
  for (const { x, y, z } of voxels) {
    if (
      x >= 0 &&
      x < grid.sizeX &&
      y >= 1 &&
      y < grid.sizeY &&
      z >= 0 &&
      z < grid.sizeZ &&
      !grid.isSolid(x, y, z)
    ) {
      grid.set(x, y, z, VoxelMaterial.ROCK);
      placed++;
    }
  }
  return placed;
}
