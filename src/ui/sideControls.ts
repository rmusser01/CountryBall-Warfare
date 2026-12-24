import type { Vec3 } from '../sim/game/Types';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';

/** Side View keys: A/D (or arrows) walk along x, W/S (or arrows) tilt the aim. Opposites cancel. */
export function mapSideViewKeys(held: ReadonlySet<string>): {
  moveX: -1 | 0 | 1;
  aimPitchDir: -1 | 0 | 1;
} {
  const has = (...codes: string[]): number => (codes.some((c) => held.has(c)) ? 1 : 0);
  return {
    moveX: (has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft')) as -1 | 0 | 1,
    aimPitchDir: (has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown')) as -1 | 0 | 1,
  };
}

/** Where a camera ray crosses the strip's play plane z = planeZ; null if parallel or behind. */
export function clickToPlane(origin: Vec3, dir: Vec3, planeZ: number): Vec3 | null {
  if (Math.abs(dir.z) < 1e-9) return null;
  const t = (planeZ - origin.z) / dir.z;
  if (t <= 0) return null;
  return { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: planeZ };
}

/**
 * Teleport target for a plane point: the top of the floor under it. A point inside solid climbs
 * to the top of that solid run; no floor at all gives null.
 */
export function sideTeleportTarget(
  grid: VoxelGrid,
  hit: Vec3,
): { point: Vec3; normal: Vec3 } | null {
  const ix = Math.floor(hit.x);
  const iz = Math.floor(hit.z);
  let iy = Math.floor(hit.y);
  while (iy < grid.sizeY && grid.isSolid(ix, iy, iz)) iy++;
  const floor = grid.floorBelow(hit.x, iy, hit.z);
  if (floor < 0) return null;
  return { point: { x: hit.x, y: floor + 1, z: hit.z }, normal: { x: 0, y: 1, z: 0 } };
}
