import { DEEP_SEA_LIFT, DEEP_SEA_ROOM } from '../core/Types';
import { createRng } from './Prng';
import { VoxelGrid } from './VoxelGrid';

/** How far below the surface the bottom of a deep sea is, and the least a random one can be. */
const DEEP_SEA_DEPTH = 15;
const SHALLOWEST = 3;

/**
 * Builds an ordinary map with `build`, then gives it a deep sea in `grid`, whose sea stands at `water`.
 * With a `seed`, each sea and lake gets a random depth of its own.
 */
export function withDeepSea<T>(grid: VoxelGrid, water: number, seed: string | null, build: (shallow: VoxelGrid, water: number) => T): T {
  const shallow = new VoxelGrid(grid.sizeX, grid.sizeY - DEEP_SEA_ROOM, grid.sizeZ, { strip: grid.strip });
  const result = build(shallow, water - DEEP_SEA_LIFT);
  sinkSeabed(shallow, grid, water - DEEP_SEA_LIFT, seed);
  return result;
}

/**
 * Fills `to` with the map in `from` (whose sea stands at `water`) lifted by `DEEP_SEA_LIFT`, and digs the seabed
 * down one block per column away from the shore, so a ball can walk in and out.
 */
export function sinkSeabed(from: VoxelGrid, to: VoxelGrid, water: number, seed: string | null): void {
  const { sizeX: W, sizeZ: D } = from;
  const layer = W * D;
  const src = from.rawData();
  const out = to.rawData();
  out.fill(0);
  out.set(src, DEEP_SEA_LIFT * layer);
  out.set(src.subarray(0, layer)); // the bottom layer stays at the bottom

  const surface = (Math.floor(water) - 1) * layer;
  const beside = (i: number): number[] => {
    const x = i % W;
    return [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W].filter((j) => j >= 0 && j < layer);
  };

  // How deep each body of water is. Two of one size share a depth, so a mirrored Forts map stays fair;
  // the ends of a strip are nearly always one size, so there it goes by place.
  const depth = new Uint8Array(layer).fill(seed === null ? DEEP_SEA_DEPTH : 0);
  for (let i = 0; i < layer; i++) {
    if (depth[i] !== 0 || src[surface + i] !== 0) continue;
    const body = [i];
    depth[i] = 1;
    for (let q = 0; q < body.length; q++) {
      for (const j of beside(body[q])) {
        if (depth[j] !== 0 || src[surface + j] !== 0) continue;
        depth[j] = 1;
        body.push(j);
      }
    }
    const pick = SHALLOWEST + Math.floor(createRng(`${seed}:sea:${from.strip ? i : body.length}`)() * (DEEP_SEA_DEPTH - SHALLOWEST + 1));
    for (const j of body) depth[j] = pick;
  }

  // How far each column of open sea is from land; land is 0.
  const far = new Int32Array(layer).fill(DEEP_SEA_DEPTH + 1);
  const queue: number[] = [];
  for (let i = 0; i < layer; i++) {
    if (src[surface + i] === 0) continue;
    far[i] = 0;
    queue.push(i);
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    const next = far[i] + 1;
    for (const j of beside(i)) {
      if (far[j] <= next) continue;
      far[j] = next;
      queue.push(j);
    }
  }

  const top = Math.floor(water) - 1 + DEEP_SEA_LIFT; // the highest block of water
  for (let i = 0; i < layer; i++) {
    const rock = src[layer + i];
    if (far[i] === 0) {
      for (let y = 1; y <= DEEP_SEA_LIFT; y++) out[y * layer + i] = rock;
      continue;
    }
    let bed = Math.floor(water) - 1;
    while (bed > 1 && src[bed * layer + i] === 0) bed--;
    const ground = top - Math.min(far[i], depth[i]);
    for (let y = 1; y <= top; y++) out[y * layer + i] = y > ground ? 0 : y > ground - 2 ? src[bed * layer + i] : rock;
  }
  to.structureColumns = from.structureColumns; // where no ball may start
  to.markAllDirty();
}
