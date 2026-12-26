import { DEEP_SEA_LIFT, DEEP_SEA_ROOM } from '../game/Types';
import { VoxelGrid } from './VoxelGrid';

/** How far below the surface the bottom of a deep sea is. */
const DEEP_SEA_DEPTH = 15;

/** Builds an ordinary map with `build`, then gives it a deep sea in `grid`, whose sea stands at `water`. */
export function withDeepSea<T>(grid: VoxelGrid, water: number, build: (shallow: VoxelGrid, water: number) => T): T {
  const shallow = new VoxelGrid(grid.sizeX, grid.sizeY - DEEP_SEA_ROOM, grid.sizeZ, { strip: grid.strip });
  const result = build(shallow, water - DEEP_SEA_LIFT);
  sinkSeabed(shallow, grid, water - DEEP_SEA_LIFT);
  grid.structureColumns = shallow.structureColumns; // where no ball may start
  grid.markAllDirty();
  return result;
}

/**
 * Fills `to` with the map in `from` (whose sea stands at `water`) lifted by `DEEP_SEA_LIFT`, and digs the seabed
 * down one block per column away from the shore, so a ball can walk in and out.
 */
function sinkSeabed(from: VoxelGrid, to: VoxelGrid, water: number): void {
  const { sizeX: W, sizeZ: D } = from;
  const layer = W * D;
  const src = from.rawData();
  const out = to.rawData();
  out.fill(0);
  out.set(src, DEEP_SEA_LIFT * layer);
  out.set(src.subarray(0, layer)); // the bottom layer stays at the bottom

  // How far each column of open sea is from land; land is 0.
  const surface = (Math.floor(water) - 1) * layer;
  const far = new Int32Array(layer).fill(DEEP_SEA_DEPTH + 1);
  const queue: number[] = [];
  for (let i = 0; i < layer; i++) {
    if (src[surface + i] === 0) continue;
    far[i] = 0;
    queue.push(i);
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    const x = i % W;
    const next = far[i] + 1;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
      if (j < 0 || j >= layer || far[j] <= next) continue;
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
    const ground = top - Math.min(far[i], DEEP_SEA_DEPTH);
    for (let y = 1; y <= top; y++) out[y * layer + i] = y > ground ? 0 : y > ground - 2 ? src[bed * layer + i] : rock;
  }
}
