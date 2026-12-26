import type { Vec3 } from '../core/Types';
import type { VoxelGrid } from './VoxelGrid';

/** Columns of open sea at each end of a strip. */
export const STRIP_SEA_MARGIN = 12;

/** Side View: pins a moving body to the strip's centre plane. No-op off strips. */
export function holdOnPlane(grid: VoxelGrid, pos: Vec3, vel: Vec3): void {
  if (!grid.strip) return;
  pos.z = grid.planeZ;
  vel.z = 0;
}

/**
 * Side View: `dir` with z dropped, renormalised. A direction with nothing left points along ±x
 * (−x when `dir.x < 0`). Off strips `dir` is returned untouched.
 */
export function planarDir(grid: VoxelGrid, dir: Vec3): Vec3 {
  if (!grid.strip) return dir;
  const len = Math.hypot(dir.x, dir.y);
  if (len < 1e-9) return { x: dir.x < 0 ? -1 : 1, y: 0, z: 0 };
  return { x: dir.x / len, y: dir.y / len, z: 0 };
}

/** The Side View yaw (±π/2, facing ±x) on the same side as `yaw`. */
export function snapYawToPlane(yaw: number): number {
  return Math.sin(yaw) >= 0 ? Math.PI / 2 : -Math.PI / 2;
}
