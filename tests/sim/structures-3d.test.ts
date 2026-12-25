import { describe, it, expect } from 'vitest';
import { createRng } from '../../src/sim/voxel/Prng';
import { spireProfile } from '../../src/sim/voxel/Structures';
import { placeStructures3D, revolve, structureCount, type Structure3D } from '../../src/sim/voxel/Structures3D';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const WATER = 6;
const GROUND = 14;

const flat = (top = GROUND): VoxelGrid => {
  const grid = new VoxelGrid(128, 64, 128);
  grid.rawData().fill(VoxelMaterial.ROCK, 0, 128 * 128 * (top + 1));
  return grid;
};

const build = (seed: string, grid = flat(), keepClear?: (x: number, z: number) => boolean) => ({
  grid,
  placed: placeStructures3D(grid, createRng(seed), { waterLevel: WATER, keepClear }),
});

/** Columns of a placed structure's box that hold a block above the ground, with its lowest y. */
const columns = (grid: VoxelGrid, s: Structure3D): Array<{ x: number; z: number; low: number }> => {
  const out: Array<{ x: number; z: number; low: number }> = [];
  for (let z = s.z0; z < s.z0 + s.d; z++)
    for (let x = s.x0; x < s.x0 + s.w; x++)
      for (let y = GROUND + 1; y < grid.sizeY; y++)
        if (grid.isSolid(x, y, z)) {
          out.push({ x, z, low: y });
          break;
        }
  return out;
};

const SEEDS = ['a', 'b', 'c', 'd', 'e', 'f'];

describe('3D structures', () => {
  it('counts scale with the map', () => {
    expect(structureCount(128)).toBe(6);
    expect(structureCount(256)).toBe(12);
  });

  it('a revolved spire is round', () => {
    const s = revolve(spireProfile(createRng('s'), 18));
    const at = (x: number, y: number, z: number) => s.cells[(y * s.d + z) * s.w + x];
    expect(s.d).toBe(s.w);
    for (let y = 0; y < s.h; y++)
      for (let z = 0; z < s.d; z++)
        for (let x = 0; x < s.w; x++) {
          expect(at(x, y, z)).toBe(at(z, y, x));
          expect(at(x, y, z)).toBe(at(s.w - 1 - x, y, z));
        }
    expect(at((s.w - 1) / 2, 0, (s.w - 1) / 2)).toBe(VoxelMaterial.ROCK);
  });

  it('a small flat map gets all five kinds', () => {
    for (const seed of SEEDS) {
      const { placed } = build(seed);
      expect(placed, seed).toHaveLength(6);
      expect(new Set(placed.map((s) => s.kind)).size, seed).toBe(5);
    }
  });

  it('floating rocks leave at least 6 blocks of air underneath', () => {
    for (const seed of SEEDS) {
      const { grid, placed } = build(seed);
      for (const s of placed.filter((p) => p.kind === 'floating'))
        for (const c of columns(grid, s)) expect(c.low - GROUND - 1, seed).toBeGreaterThanOrEqual(6);
    }
  });

  it('every other structure stands on the ground', () => {
    for (const seed of SEEDS) {
      const { grid, placed } = build(seed);
      for (const s of placed.filter((p) => p.kind !== 'floating'))
        expect(columns(grid, s).some((c) => c.low === GROUND + 1), `${seed} ${s.kind}`).toBe(true);
    }
  });

  it('never overwrites terrain or reaches the top or the outer wall', () => {
    const before = flat().rawData();
    for (const seed of SEEDS) {
      const { grid } = build(seed);
      const after = grid.rawData();
      expect(before.every((m, i) => m === 0 || after[i] === m), seed).toBe(true);
      for (let z = 0; z < 128; z++)
        for (let x = 0; x < 128; x++) {
          expect(grid.getSurfaceY(x, z), seed).toBeLessThan(62);
          if (x === 0 || z === 0 || x === 127 || z === 127) expect(grid.getSurfaceY(x, z), seed).toBe(GROUND);
        }
    }
  });

  it('a map that is all water gets nothing', () => {
    expect(build('a', flat(3)).placed).toEqual([]);
  });

  it('keeps the columns it is told to clear', () => {
    const { grid, placed } = build('a', flat(), (x) => x < 64);
    expect(placed.length).toBeGreaterThan(0);
    for (let z = 0; z < 128; z++) for (let x = 0; x < 64; x++) expect(grid.getSurfaceY(x, z)).toBe(GROUND);
  });

  it('the same seed builds the same grid', () => {
    expect(Buffer.compare(build('a').grid.rawData(), build('a').grid.rawData())).toBe(0);
    expect(Buffer.compare(build('a').grid.rawData(), build('b').grid.rawData())).not.toBe(0);
  });

  it('marks exactly the columns it changed', () => {
    const { grid } = build('a');
    for (let z = 0; z < 128; z++)
      for (let x = 0; x < 128; x++)
        expect(grid.structureColumns![z * 128 + x]).toBe(grid.getSurfaceY(x, z) > GROUND ? 1 : 0);
  });
});
