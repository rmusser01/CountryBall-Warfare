import { Vec3, VoxelMaterial } from '../game/Types';
import { VoxelGrid } from './VoxelGrid';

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
  maxSpread: number,
): number {
  const anchor = selected[0];
  const maxSpreadSq = maxSpread * maxSpread;

  let bestCappedIdx = -1;
  let bestCappedMinDistSq = -1;
  let bestUncappedIdx = -1;
  let bestUncappedMinDistSq = -1;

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

    if (minDistSq > bestUncappedMinDistSq) {
      bestUncappedMinDistSq = minDistSq;
      bestUncappedIdx = i;
    }

    const adx = cand.x - anchor.x;
    const adz = cand.z - anchor.z;
    if (adx * adx + adz * adz <= maxSpreadSq && minDistSq > bestCappedMinDistSq) {
      bestCappedMinDistSq = minDistSq;
      bestCappedIdx = i;
    }
  }

  return bestCappedIdx !== -1 ? bestCappedIdx : bestUncappedIdx;
}

export interface SpawnOwnerFilter {
  ownerMask: Int8Array;
  requiredOwner: number;
}

/**
 * Finds `count` dry, well-spaced spawn standing points (`{ x: cx + 0.5, y: surfaceY + 1, z: cz + 0.5 }`)
 * using deterministic farthest-point sampling with a tactical spread cap and a `1×1` dry-surface
 * fallback if strict `3×3` pads are scarce. When `ownerFilter` is provided, restricts candidates
 * to cells matching `ownerFilter.requiredOwner`.
 */
export function findSpawnPoints(
  grid: VoxelGrid,
  count: number,
  waterLevel: number,
  rng: () => number,
  ownerFilter?: SpawnOwnerFilter,
): Vec3[] {
  if (count <= 0) return [];

  const margin = Math.max(8, Math.round(grid.sizeX * 0.065));
  const minX = margin;
  const maxX = grid.sizeX - 1 - margin;
  const minZ = margin;
  const maxZ = grid.sizeZ - 1 - margin;
  const maxSurfaceY = grid.sizeY - 8;
  const maxSpread = Math.min(grid.sizeX * 0.72, 165);

  const strict: SpawnCandidate[] = [];
  const fallback: SpawnCandidate[] = [];

  const sizeX = grid.sizeX;
  for (let z = minZ; z <= maxZ; z++) {
    const rowOffset = z * sizeX;
    for (let x = minX; x <= maxX; x++) {
      if (ownerFilter && ownerFilter.ownerMask[rowOffset + x] !== ownerFilter.requiredOwner) {
        continue;
      }
      const y = grid.getSurfaceY(x, z);
      if (y < 0 || y > maxSurfaceY) continue;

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
    const nextStrict = selectFarthestNext(strict, strictUsed, selected, maxSpread);
    if (nextStrict !== -1) {
      strictUsed[nextStrict] = 1;
      selected.push(strict[nextStrict]);
      continue;
    }

    const nextFallback = selectFarthestNext(fallback, fallbackUsed, selected, maxSpread);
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
