import type { Vec3 } from '../sim/game/Types';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';

type Dir = -1 | 0 | 1;

const axis = (held: ReadonlySet<string>, plus: string[], minus: string[]): Dir => {
  const has = (codes: string[]): number => (codes.some((c) => held.has(c)) ? 1 : 0);
  return (has(plus) - has(minus)) as Dir;
};

/**
 * Keyboard aim: J/L turn (yaw, left positive) and I/K tilt. The arrows aim too only where the
 * camera cannot slide (behind-the-ball and first person); elsewhere they look around.
 */
export function aimKeys(held: ReadonlySet<string>, arrowsAim: boolean): { yaw: Dir; pitch: Dir } {
  const also = (code: string): string[] => (arrowsAim ? [code] : []);
  return {
    yaw: axis(held, ['KeyJ', ...also('ArrowLeft')], ['KeyL', ...also('ArrowRight')]),
    pitch: axis(held, ['KeyI', ...also('ArrowUp')], ['KeyK', ...also('ArrowDown')]),
  };
}

/** Side View keys: A/D walk along x, W/S or I/K tilt the aim. Opposites cancel. */
export function mapSideViewKeys(held: ReadonlySet<string>): { moveX: Dir; aimPitchDir: Dir } {
  return {
    moveX: axis(held, ['KeyD'], ['KeyA']),
    aimPitchDir: axis(held, ['KeyW', 'KeyI'], ['KeyS', 'KeyK']),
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
