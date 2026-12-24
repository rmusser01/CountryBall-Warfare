import type { Vec3 } from '../game/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';

/** Columns read on each side of the contact column when fitting the ground's slope. */
const SLOPE_REACH = 4;

/**
 * The smoothed ground normal at `point`, on a voxel face whose normal is `faceNormal`.
 *
 * It fits a slope to the ground heights of the columns around the contact: up to 4 columns each way
 * along x (and z, off strips). It stops at any column whose ground is more than one block above or
 * below its neighbour's, and reads fewer than two one-block steps as flat. So 1:k staircases read as
 * slopes, while walls, cliffs, ledge edges and lone steps read as flat ground beside them.
 *
 * A floor face fits around its own column. A riser face fits, centred on the column in front of it,
 * only if it is one block tall and the fitted ground climbs out through it (a staircase). Otherwise it
 * is a wall and keeps its face normal, as do ceilings. Strips get z = 0. Always a unit vector.
 */
export function estimateSurfaceNormal(grid: VoxelGrid, point: Vec3, faceNormal: Vec3): Vec3 {
  const fx = Math.round(faceNormal.x);
  const fy = Math.round(faceNormal.y);
  const fz = Math.round(faceNormal.z);
  if (Math.abs(fx) + Math.abs(fy) + Math.abs(fz) !== 1 || fy < 0) return { ...faceNormal };

  // The block that was hit, then the column whose ground the contact sits on and that ground's height.
  const hx = Math.floor(point.x - 0.5 * fx);
  const hy = Math.floor(point.y - 0.5 * fy);
  const hz = Math.floor(point.z - 0.5 * fz);
  if (!grid.isSolid(hx, hy, hz) || grid.isSolid(hx, hy + 1, hz)) return { ...faceNormal };
  let cx = hx;
  let cz = hz;
  let ground = hy + 1;
  if (fy === 0) {
    cx += fx;
    cz += fz;
    ground = hy;
    if (grid.isSolid(cx, hy, cz) || !grid.isSolid(cx, hy - 1, cz)) return { ...faceNormal };
  }

  const sx = slopeAlong(grid, cx, ground, cz, 1, 0);
  const sz = grid.strip ? 0 : slopeAlong(grid, cx, ground, cz, 0, 1);
  if (fy === 0 && sx * fx + sz * fz >= 0) return { ...faceNormal };
  const len = Math.hypot(sx, 1, sz);
  return { x: -sx / len, y: 1 / len, z: grid.strip ? 0 : -sz / len };
}

/**
 * Least-squares rise per block of the ground heights walked out from column (cx, cz) along (ax, az);
 * 0 unless the walk crossed at least two one-block steps.
 */
function slopeAlong(grid: VoxelGrid, cx: number, ground: number, cz: number, ax: number, az: number): number {
  let n = 1;
  let st = 0;
  let sh = 0;
  let stt = 0;
  let sth = 0;
  let steps = 0;
  for (let side = -1; side <= 1; side += 2) {
    let h = ground;
    for (let i = 1; i <= SLOPE_REACH; i++) {
      const next = groundNear(grid, cx + ax * side * i, h, cz + az * side * i);
      if (next === null) break;
      if (next !== h) steps++;
      h = next;
      const t = side * i;
      const dh = h - ground;
      n++;
      st += t;
      sh += dh;
      stt += t * t;
      sth += t * dh;
    }
  }
  const den = n * stt - st * st;
  return steps >= 2 && den > 0 ? (n * sth - st * sh) / den : 0;
}

/** The ground height (top of a solid block under air) in column (x, z) within one block of `h`. */
function groundNear(grid: VoxelGrid, x: number, h: number, z: number): number | null {
  if (grid.isSolid(x, h - 1, z) && !grid.isSolid(x, h, z)) return h;
  if (grid.isSolid(x, h, z) && !grid.isSolid(x, h + 1, z)) return h + 1;
  if (grid.isSolid(x, h - 2, z) && !grid.isSolid(x, h - 1, z)) return h - 1;
  return null;
}
