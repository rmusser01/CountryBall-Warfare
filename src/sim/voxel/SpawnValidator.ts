import { Vec3, VoxelMaterial } from '../game/Types';
import { VoxelGrid } from './VoxelGrid';

const SPAWN_MIN_COORD = 8;
const SPAWN_MAX_COORD = 119;
const SPAWN_MAX_SURFACE_Y = 56;

interface SpawnCandidate {
  x: number;
  y: number;
  z: number;
}

function hasStrictFootprint(grid: VoxelGrid, x: number, y: number, z: number): boolean {
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const ny = grid.getSurfaceY(x + dx, z + dz);
      if (ny < 0 || Math.abs(ny - y) > 1 || !grid.isSolid(x + dx, ny, z + dz)) {
        return false;
      }
      for (let hy = y + 1; hy <= y + 4; hy++) {
        if (grid.get(x + dx, hy, z + dz) !== VoxelMaterial.AIR) {
          return false;
        }
      }
    }
  }
  return true;
}

function hasFallbackFootprint(grid: VoxelGrid, x: number, y: number, z: number): boolean {
  if (!grid.isSolid(x, y, z)) return false;
  for (let hy = y + 1; hy <= y + 3; hy++) {
    if (grid.get(x, hy, z) !== VoxelMaterial.AIR) {
      return false;
    }
  }
  return true;
}

function selectFarthestNext(
  pool: SpawnCandidate[],
  used: Uint8Array,
  selected: SpawnCandidate[],
): number {
  let bestIdx = -1;
  let bestMinDistSq = -1;

  for (let i = 0; i < pool.length; i++) {
    if (used[i] !== 0) continue;
    const cand = pool[i];
    let minDistSq = Infinity;
    for (let j = 0; j < selected.length; j++) {
      const s = selected[j];
      const dx = cand.x - s.x;
      const dz = cand.z - s.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDistSq) {
        minDistSq = dSq;
      }
    }
    if (minDistSq > bestMinDistSq) {
      bestMinDistSq = minDistSq;
      bestIdx = i;
    }
  }

  return bestIdx;
}

/**
 * Finds `count` dry, well-spaced spawn standing points (`{ x: cx + 0.5, y: surfaceY + 1, z: cz + 0.5 }`)
 * using deterministic farthest-point sampling, with a `1×1` dry-surface fallback if strict `3×3` pads are scarce.
 */
export function findSpawnPoints(
  grid: VoxelGrid,
  count: number,
  waterLevel: number,
  rng: () => number,
): Vec3[] {
  if (count <= 0) return [];

  const strict: SpawnCandidate[] = [];
  const fallback: SpawnCandidate[] = [];

  for (let z = SPAWN_MIN_COORD; z <= SPAWN_MAX_COORD; z++) {
    for (let x = SPAWN_MIN_COORD; x <= SPAWN_MAX_COORD; x++) {
      const y = grid.getSurfaceY(x, z);
      if (y < 0 || y > SPAWN_MAX_SURFACE_Y) continue;

      if (y >= waterLevel + 2 && hasStrictFootprint(grid, x, y, z)) {
        strict.push({ x, y, z });
      } else if (y >= waterLevel + 1 && hasFallbackFootprint(grid, x, y, z)) {
        fallback.push({ x, y, z });
      }
    }
  }

  if (strict.length === 0 && fallback.length === 0) {
    return [];
  }

  const strictUsed = new Uint8Array(strict.length);
  const fallbackUsed = new Uint8Array(fallback.length);
  const selected: SpawnCandidate[] = [];

  if (strict.length > 0) {
    const first = Math.floor(rng() * strict.length);
    strictUsed[first] = 1;
    selected.push(strict[first]);
  } else {
    const first = Math.floor(rng() * fallback.length);
    fallbackUsed[first] = 1;
    selected.push(fallback[first]);
  }

  while (selected.length < count) {
    const nextStrict = selectFarthestNext(strict, strictUsed, selected);
    if (nextStrict !== -1) {
      strictUsed[nextStrict] = 1;
      selected.push(strict[nextStrict]);
      continue;
    }

    const nextFallback = selectFarthestNext(fallback, fallbackUsed, selected);
    if (nextFallback !== -1) {
      fallbackUsed[nextFallback] = 1;
      selected.push(fallback[nextFallback]);
      continue;
    }

    break;
  }

  return selected.map((c) => ({
    x: c.x + 0.5,
    y: c.y + 1,
    z: c.z + 0.5,
  }));
}
