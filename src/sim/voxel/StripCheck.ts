/** What makes a rolled side view map worth playing. A map that fails is drawn again: see `generateStrip`. */
import { createRng } from './Prng';
import { findSpawnPoints } from './SpawnValidator';
import type { VoxelGrid } from './VoxelGrid';

const STARTS = 24;
/** Natural ground narrower than this is a ledge: no place to start most of the balls. */
const LEDGE = 10;
const MAX_ON_LEDGES = 6;
/** The starts must reach over this share of the width. The spawn finder keeps them within 165 columns on purpose. */
const MIN_SPREAD = 0.25;
/** Longest stretch of level ground, as a share of the map's width, and how level that is. */
const MAX_LEVEL = 0.22;
const LEVEL_ROWS = 3;

/** 0 for a sound map, else more for a worse one. `bare` is the terrain `[y * W + x]` before structures. */
export const stripFaults = (grid: VoxelGrid, bare: Uint8Array, waterLevel: number, seed: string): number =>
  faultParts(grid, bare, waterLevel, seed).reduce((a, b) => a + b);

/** How far a map misses each limit: number of starts, their spread, starts on ledges, level ground. */
export function faultParts(grid: VoxelGrid, bare: Uint8Array, waterLevel: number, seed: string): number[] {
  const W = grid.sizeX;
  const starts = findSpawnPoints(grid, STARTS, waterLevel, createRng(`${seed}:strip-check`));
  const xs = starts.map((s) => s.x);
  const spread = starts.length ? Math.max(...xs) - Math.min(...xs) : 0;
  const wide = walkWidths(grid, bare);
  const onLedges = starts.filter((s) => {
    const w = wide[(s.y - 1) * W + Math.floor(s.x)];
    return w > 0 && w < LEDGE; // 0: on top of a structure
  }).length;
  return [
    10 * (STARTS - starts.length),
    Math.max(0, W * MIN_SPREAD - spread),
    Math.max(0, onLedges - MAX_ON_LEDGES),
    Math.max(0, longestLevel(grid, bare, waterLevel) - W * MAX_LEVEL),
  ];
}

/** For each floor cell of the bare terrain, how many columns its piece of ground runs over in steps of 2 or less. */
function walkWidths(grid: VoxelGrid, bare: Uint8Array): Uint16Array {
  const { sizeX: W, sizeY: H } = grid;
  const width = new Uint16Array(W * H);
  const isFloor = (x: number, y: number) =>
    x >= 0 && x < W && y >= 0 && y + 3 < H && bare[y * W + x] !== 0 &&
    bare[(y + 1) * W + x] === 0 && bare[(y + 2) * W + x] === 0 && bare[(y + 3) * W + x] === 0;
  for (let start = 0; start < W * H; start++) {
    if (width[start] !== 0 || !isFloor(start % W, Math.floor(start / W))) continue;
    const piece = [start];
    width[start] = 1;
    let [lo, hi] = [start % W, start % W];
    for (const i of piece) {
      const [x, y] = [i % W, Math.floor(i / W)];
      [lo, hi] = [Math.min(lo, x), Math.max(hi, x)];
      for (const nx of [x - 1, x + 1]) {
        for (let ny = y - 2; ny <= y + 2; ny++) {
          const j = ny * W + nx;
          if (!isFloor(nx, ny) || width[j] !== 0) continue;
          width[j] = 1;
          piece.push(j);
        }
      }
    }
    for (const i of piece) width[i] = hi - lo + 1;
  }
  return width;
}

/** The longest run of columns within `LEVEL_ROWS` of each other, seen from above. Water and structures end a run. */
function longestLevel(grid: VoxelGrid, bare: Uint8Array, waterLevel: number): number {
  const W = grid.sizeX;
  const z = Math.floor(grid.planeZ);
  const tops = Array.from({ length: W }, (_, x) => {
    const y = grid.getSurfaceY(x, z);
    return y < waterLevel || bare[y * W + x] === 0 ? -1 : y;
  });
  let longest = 0;
  for (let from = 0; from < W; from++) {
    let [lo, hi, x] = [tops[from], tops[from], from];
    while (x < W && tops[x] >= 0 && hi - lo <= LEVEL_ROWS) {
      x++;
      [lo, hi] = [Math.min(lo, tops[x]), Math.max(hi, tops[x])];
    }
    longest = Math.max(longest, x - from);
  }
  return longest;
}
