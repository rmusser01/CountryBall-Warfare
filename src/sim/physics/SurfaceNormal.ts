import type { Vec3 } from '../game/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';

/** Radius, in blocks, of the neighbourhood the ground normal is read from (≤ 6³ cells). */
const NORMAL_RADIUS = 2.5;

/**
 * The smoothed ground normal at `point` (on a voxel face whose normal is `faceNormal`), read from
 * which blocks around it are solid: the gradient of solidity under a cone kernel, so a staircase
 * reads as its slope while flat ground and straight walls read as their face. Strips are the same
 * at every z, so z is dropped there. Falls back to `faceNormal` when the blocks don't say clearly
 * (no gradient, or it would point into the face that was hit). Always a unit vector.
 */
export function estimateSurfaceNormal(grid: VoxelGrid, point: Vec3, faceNormal: Vec3): Vec3 {
  const r2 = NORMAL_RADIUS * NORMAL_RADIUS;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const x1 = Math.floor(point.x + NORMAL_RADIUS);
  const y1 = Math.floor(point.y + NORMAL_RADIUS);
  const z1 = Math.floor(point.z + NORMAL_RADIUS);
  for (let y = Math.floor(point.y - NORMAL_RADIUS); y <= y1; y++) {
    const dy = y + 0.5 - point.y;
    for (let z = Math.floor(point.z - NORMAL_RADIUS); z <= z1; z++) {
      const dz = z + 0.5 - point.z;
      for (let x = Math.floor(point.x - NORMAL_RADIUS); x <= x1; x++) {
        const dx = x + 0.5 - point.x;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r2) continue;
        const w = NORMAL_RADIUS - Math.sqrt(d2);
        const s = grid.isSolid(x, y, z) ? -w : w;
        nx += s * dx;
        ny += s * dy;
        nz += s * dz;
      }
    }
  }
  if (grid.strip) nz = 0;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-9) return { ...faceNormal };
  const n = { x: nx / len, y: ny / len, z: nz / len };
  if (n.x * faceNormal.x + n.y * faceNormal.y + n.z * faceNormal.z <= 0) return { ...faceNormal };
  return n;
}
