import { Vec3, VoxelMaterial } from '../core/Types';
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

/**
 * Air cells of the strip's centre plane reachable from the top row (4-neighbour), as `[y * sizeX + x]`.
 * An inside map has no sky: there it is the largest cave.
 */
function skyAir(grid: VoxelGrid, z: number): Uint8Array {
  const { sizeX, sizeY } = grid;
  if (grid.roofed) return largestCave(grid, z);
  const seen = new Uint8Array(sizeX * sizeY);
  flood(grid, z, seen, Array.from({ length: sizeX }, (_, x) => [x, sizeY - 1]));
  return seen;
}

function largestCave(grid: VoxelGrid, z: number): Uint8Array {
  const { sizeX, sizeY } = grid;
  const seen = new Uint8Array(sizeX * sizeY);
  let start = [0, 0];
  let most = 0;
  for (let y = 0; y < sizeY; y++) {
    for (let x = 0; x < sizeX; x++) {
      const size = flood(grid, z, seen, [[x, y]]);
      if (size > most) [start, most] = [[x, y], size];
    }
  }
  seen.fill(0);
  flood(grid, z, seen, [start]);
  return seen;
}

/** Marks every air cell reachable from `from` that is not marked yet, and counts them. */
function flood(grid: VoxelGrid, z: number, seen: Uint8Array, from: number[][]): number {
  const { sizeX, sizeY } = grid;
  let count = 0;
  const stack: number[] = [];
  const visit = (x: number, y: number) => {
    if (x < 0 || x >= sizeX || y < 0 || y >= sizeY) return;
    const i = y * sizeX + x;
    if (seen[i] !== 0 || grid.isSolid(x, y, z)) return;
    seen[i] = 1;
    count++;
    stack.push(i);
  };
  for (const [x, y] of from) visit(x, y);
  while (stack.length > 0) {
    const i = stack.pop()!;
    const x = i % sizeX;
    const y = (i - x) / sizeX;
    visit(x - 1, y);
    visit(x + 1, y);
    visit(x, y - 1);
    visit(x, y + 1);
  }
  return count;
}

/** Strip candidates: any floor on the centre plane (cave, deck, islet) with a 3-wide pad, head room and open sky access. */
function stripCandidates(grid: VoxelGrid, minX: number, maxX: number, waterLevel: number): SpawnCandidate[] {
  const z = Math.floor(grid.planeZ);
  const sky = skyAir(grid, z);
  const out: SpawnCandidate[] = [];
  for (let x = minX; x <= maxX; x++) {
    if (grid.structureColumns?.[z * grid.sizeX + x]) continue;
    // whole rows: the editor's water moves in half steps, and y indexes the cells below
    for (let y = Math.ceil(waterLevel) + 2; y <= grid.sizeY - 8; y++) {
      if (!grid.isSolid(x - 1, y, z) || !grid.isSolid(x, y, z) || !grid.isSolid(x + 1, y, z)) continue;
      if (sky[(y + 1) * grid.sizeX + x] === 0) continue;
      let clear = true;
      for (let hy = y + 1; hy <= y + 4 && clear; hy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (grid.isSolid(x + dx, hy, z)) { clear = false; break; }
        }
      }
      if (clear) out.push({ x, y, z: grid.planeZ - 0.5 });
    }
  }
  return out;
}

/** Every dry spot a ball can stand on, unlike `findSpawnPoints`, which picks a spread of them. */
export function standingSpots(grid: VoxelGrid, waterLevel: number): Vec3[] {
  const margin = Math.max(8, Math.round(grid.sizeX * 0.065));
  const cells = grid.strip ? stripCandidates(grid, margin, grid.sizeX - 1 - margin, waterLevel) : [];
  for (let z = margin; !grid.strip && z <= grid.sizeZ - 1 - margin; z++) {
    for (let x = margin; x <= grid.sizeX - 1 - margin; x++) {
      if (grid.structureColumns?.[z * grid.sizeX + x]) continue;
      const y = grid.getSurfaceY(x, z);
      if (y >= waterLevel + 2 && y <= grid.sizeY - 8 && hasStrictFootprint(grid, x, y, z)) cells.push({ x, y, z });
    }
  }
  return cells.map((c) => ({ x: c.x + 0.5, y: c.y + 1, z: c.z + 0.5 }));
}

/** `standingSpots` in order of preference: well in from the sea, then nearer, then any. Side View has one tier. */
export function inlandSpotTiers(grid: VoxelGrid, waterLevel: number): Vec3[][] {
  const all = standingSpots(grid, waterLevel);
  if (grid.strip) return [all];
  const dist = blocksFromWater(grid, waterLevel, INLAND_TIERS[0]);
  const from = (s: Vec3) => dist[Math.floor(s.z) * grid.sizeX + Math.floor(s.x)];
  return [...INLAND_TIERS.map((min) => all.filter((s) => from(s) >= min)), all];
}

/** How far in from the sea a ball would rather start: a hit throws it about 6-13 blocks. */
const INLAND_TIERS = [10, 6];
/** Balls move nearer the water rather than start closer than this, where one blast would hit two. */
const INLAND_GAP = 10;

/** Per column, how many blocks (square rings) to the nearest one with no ground above the water, up to `max`. */
function blocksFromWater(grid: VoxelGrid, waterLevel: number, max: number): Uint8Array {
  const { sizeX, sizeZ } = grid;
  const dist = new Uint8Array(sizeX * sizeZ).fill(max);
  const queue: number[] = [];
  for (let i = 0; i < dist.length; i++) {
    if (grid.getSurfaceY(i % sizeX, Math.floor(i / sizeX)) < waterLevel) {
      dist[i] = 0;
      queue.push(i);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const next = dist[i] + 1;
    const x = i % sizeX;
    const z = (i - x) / sizeX;
    for (let nz = Math.max(0, z - 1); next < max && nz <= Math.min(sizeZ - 1, z + 1); nz++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(sizeX - 1, x + 1); nx++) {
        if (dist[nz * sizeX + nx] > next) {
          dist[nz * sizeX + nx] = next;
          queue.push(nz * sizeX + nx);
        }
      }
    }
  }
  return dist;
}

export interface SpawnOwnerFilter {
  ownerMask: Int8Array;
  requiredOwner: number;
}

/**
 * Finds `count` dry, well-spaced spawn standing points (`{ x: cx + 0.5, y: surfaceY + 1, z: cz + 0.5 }`)
 * using deterministic farthest-point sampling with a tactical spread cap and a `1×1` dry-surface
 * fallback if strict `3×3` pads are scarce. When `ownerFilter` is provided, restricts candidates
 * to cells matching `ownerFilter.requiredOwner`. A strip ignores the filter: its candidates come from
 * every floor of the mid-plane, and territory (Forts Mode) never plays on a strip.
 *
 * `inland` (ball starts, not on a strip) takes spots 10, then 6, blocks in from the sea first, while
 * they can be spaced out.
 */
export function findSpawnPoints(
  grid: VoxelGrid,
  count: number,
  waterLevel: number,
  rng: () => number,
  ownerFilter?: SpawnOwnerFilter,
  inland = false,
): Vec3[] {
  if (count <= 0) return [];

  const margin = Math.max(8, Math.round(grid.sizeX * 0.065));
  const minX = margin;
  const maxX = grid.sizeX - 1 - margin;
  const minZ = margin;
  const maxZ = grid.sizeZ - 1 - margin;
  const maxSurfaceY = grid.sizeY - 8;
  const maxSpread = Math.min(grid.sizeX * 0.72, 165);

  const strict: SpawnCandidate[] = grid.strip ? stripCandidates(grid, minX, maxX, waterLevel) : [];
  const fallback: SpawnCandidate[] = [];

  const sizeX = grid.sizeX;
  for (let z = minZ; !grid.strip && z <= maxZ; z++) {
    const rowOffset = z * sizeX;
    for (let x = minX; x <= maxX; x++) {
      if (ownerFilter && ownerFilter.ownerMask[rowOffset + x] !== ownerFilter.requiredOwner) {
        continue;
      }
      if (grid.structureColumns?.[rowOffset + x]) continue;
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

  let tiers: SpawnCandidate[][] = [];
  if (inland && !grid.strip) {
    const dist = blocksFromWater(grid, waterLevel, INLAND_TIERS[0]);
    tiers = INLAND_TIERS.map((min) => strict.filter((c) => dist[c.z * sizeX + c.x] >= min));
  }

  const strictUsed = new Uint8Array(strict.length);
  const fallbackUsed = new Uint8Array(fallback.length);
  const selected: SpawnCandidate[] = [];

  if (strict.length > 0) {
    const pool = tiers.find((tier) => tier.length > 0) ?? strict;
    const first = pool[Math.floor(rng() * pool.length)];
    strictUsed[strict.indexOf(first)] = 1;
    selected.push(first);
  } else {
    const first = Math.floor(rng() * fallback.length);
    fallbackUsed[first] = 1;
    selected.push(fallback[first]);
  }

  const spaced = (c: SpawnCandidate) =>
    selected.every((s) => (c.x - s.x) ** 2 + (c.z - s.z) ** 2 >= INLAND_GAP ** 2);

  while (selected.length < count) {
    let open: SpawnCandidate[] = [];
    for (let t = 0; t < tiers.length && open.length === 0; t++) open = tiers[t].filter(spaced);
    if (open.length > 0) {
      const next = open[selectFarthestNext(open, new Uint8Array(open.length), selected, maxSpread)];
      strictUsed[strict.indexOf(next)] = 1;
      selected.push(next);
      continue;
    }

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
    z: grid.strip ? grid.planeZ : c.z + 0.5,
  }));
}
