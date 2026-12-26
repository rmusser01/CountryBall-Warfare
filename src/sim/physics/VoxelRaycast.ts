import { UNIT_COLLISION_RADIUS, type UnitState, type Vec3 } from '../core/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';

export interface VoxelRayHit {
  hit: boolean;
  point: Vec3;
  voxel: Vec3;
  normal: Vec3;
  distance: number;
}

export interface UnitRayHit {
  unit: UnitState;
  distance: number;
  point: Vec3;
}

/**
 * 3D Amanatides & Woo DDA traversal across the integer voxel grid.
 * Checks the starting voxel first and returns exact voxel coordinates, hit point, and face normal.
 */
export function raycastVoxels(
  grid: VoxelGrid,
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
): VoxelRayHit {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  let ix = Math.floor(origin.x);
  let iy = Math.floor(origin.y);
  let iz = Math.floor(origin.z);

  if (len <= 1e-12 || maxDist < 0 || !Number.isFinite(maxDist)) {
    return {
      hit: false,
      point: { x: origin.x, y: origin.y, z: origin.z },
      voxel: { x: ix, y: iy, z: iz },
      normal: { x: 0, y: 0, z: 0 },
      distance: Math.max(0, Number.isFinite(maxDist) ? maxDist : 0),
    };
  }

  const dx = dir.x / len;
  const dy = dir.y / len;
  const dz = dir.z / len;

  if (grid.isSolid(ix, iy, iz)) {
    return {
      hit: true,
      point: { x: origin.x, y: origin.y, z: origin.z },
      voxel: { x: ix, y: iy, z: iz },
      normal: { x: -dx, y: -dy, z: -dz },
      distance: 0,
    };
  }

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

  let tMaxX =
    stepX > 0 ? (ix + 1 - origin.x) / dx : stepX < 0 ? (origin.x - ix) / -dx : Infinity;
  let tMaxY =
    stepY > 0 ? (iy + 1 - origin.y) / dy : stepY < 0 ? (origin.y - iy) / -dy : Infinity;
  let tMaxZ =
    stepZ > 0 ? (iz + 1 - origin.z) / dz : stepZ < 0 ? (origin.z - iz) / -dz : Infinity;

  let t = 0;
  let nx = 0;
  let ny = 0;
  let nz = 0;

  while (true) {
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      t = tMaxX;
      if (t > maxDist) break;
      ix += stepX;
      tMaxX += tDeltaX;
      nx = -stepX;
      ny = 0;
      nz = 0;
    } else if (tMaxY <= tMaxZ) {
      t = tMaxY;
      if (t > maxDist) break;
      iy += stepY;
      tMaxY += tDeltaY;
      nx = 0;
      ny = -stepY;
      nz = 0;
    } else {
      t = tMaxZ;
      if (t > maxDist) break;
      iz += stepZ;
      tMaxZ += tDeltaZ;
      nx = 0;
      ny = 0;
      nz = -stepZ;
    }

    if (grid.isSolid(ix, iy, iz)) {
      return {
        hit: true,
        point: {
          x: origin.x + dx * t,
          y: origin.y + dy * t,
          z: origin.z + dz * t,
        },
        voxel: { x: ix, y: iy, z: iz },
        normal: { x: nx, y: ny, z: nz },
        distance: t,
      };
    }
  }

  return {
    hit: false,
    point: {
      x: origin.x + dx * maxDist,
      y: origin.y + dy * maxDist,
      z: origin.z + dz * maxDist,
    },
    voxel: { x: ix, y: iy, z: iz },
    normal: { x: 0, y: 0, z: 0 },
    distance: maxDist,
  };
}

function getUnitCapsuleSegment(unit: UnitState): { y0: number; y1: number; radius: number } {
  const r = unit.capsuleRadius;
  const footY = unit.pos.y - UNIT_COLLISION_RADIUS;
  const rawY0 = footY + r;
  const rawY1 = footY + unit.capsuleHeight - r;
  if (rawY1 >= rawY0) {
    return { y0: rawY0, y1: rawY1, radius: r };
  }
  const midY = footY + unit.capsuleHeight * 0.5;
  return { y0: midY, y1: midY, radius: r };
}

/**
 * Shortest distance from `point` to a unit's vertical capsule surface (clamped >= 0).
 */
export function distanceToUnitCapsule(point: Vec3, unit: UnitState): number {
  const { y0, y1, radius } = getUnitCapsuleSegment(unit);
  const clampedY = Math.max(y0, Math.min(y1, point.y));
  const dist = Math.hypot(point.x - unit.pos.x, point.y - clampedY, point.z - unit.pos.z) - radius;
  return Math.max(0, dist);
}

function intersectRaySphere(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  maxDist: number,
): number | null {
  const mx = ox - cx;
  const my = oy - cy;
  const mz = oz - cz;
  const c = mx * mx + my * my + mz * mz - radius * radius;
  if (c <= 0) return 0;

  const b = mx * dx + my * dy + mz * dz;
  if (b > 0) return null;

  const disc = b * b - c;
  if (disc < 0) return null;

  const t = -b - Math.sqrt(disc);
  return t >= 0 && t <= maxDist ? t : null;
}

function intersectRayUnitCapsule(
  origin: Vec3,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  unit: UnitState,
): number | null {
  const { y0, y1, radius } = getUnitCapsuleSegment(unit);
  const cx = unit.pos.x;
  const cz = unit.pos.z;

  let bestT: number | null = null;

  const consider = (t: number | null): void => {
    if (t !== null && t >= 0 && t <= maxDist && (bestT === null || t < bestT)) {
      bestT = t;
    }
  };

  // Bottom and top hemisphere caps
  consider(intersectRaySphere(origin.x, origin.y, origin.z, dx, dy, dz, cx, y0, cz, radius, maxDist));
  if (y1 > y0) {
    consider(intersectRaySphere(origin.x, origin.y, origin.z, dx, dy, dz, cx, y1, cz, radius, maxDist));

    // Finite vertical cylinder body between y0 and y1
    const mx = origin.x - cx;
    const mz = origin.z - cz;
    const c = mx * mx + mz * mz - radius * radius;
    if (c <= 0 && origin.y >= y0 && origin.y <= y1) {
      return 0;
    }

    const a = dx * dx + dz * dz;
    if (a > 1e-12) {
      const b = mx * dx + mz * dz;
      const disc = b * b - a * c;
      if (disc >= 0) {
        const sqrtDisc = Math.sqrt(disc);
        const t1 = (-b - sqrtDisc) / a;
        if (t1 >= 0 && t1 <= maxDist) {
          const hitY = origin.y + dy * t1;
          if (hitY >= y0 && hitY <= y1) consider(t1);
        }
        const t2 = (-b + sqrtDisc) / a;
        if (t2 >= 0 && t2 <= maxDist) {
          const hitY = origin.y + dy * t2;
          if (hitY >= y0 && hitY <= y1) consider(t2);
        }
      }
    }
  }

  return bestT;
}

/**
 * Raycasts against all alive units' vertical capsules, excluding `ignoreUnitId`,
 * returning the closest hit within `maxDist` or `null`.
 */
export function raycastUnits(
  units: readonly UnitState[],
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  ignoreUnitId?: string,
): UnitRayHit | null {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (len <= 1e-12 || maxDist < 0 || !Number.isFinite(maxDist)) {
    return null;
  }

  const dx = dir.x / len;
  const dy = dir.y / len;
  const dz = dir.z / len;

  let closestUnit: UnitState | null = null;
  let closestDist = maxDist;

  for (const unit of units) {
    if (!unit.alive || unit.id === ignoreUnitId) continue;
    const t = intersectRayUnitCapsule(origin, dx, dy, dz, closestDist, unit);
    if (t !== null && (closestUnit === null || t < closestDist)) {
      closestUnit = unit;
      closestDist = t;
    }
  }

  if (!closestUnit) return null;

  return {
    unit: closestUnit,
    distance: closestDist,
    point: {
      x: origin.x + dx * closestDist,
      y: origin.y + dy * closestDist,
      z: origin.z + dz * closestDist,
    },
  };
}
