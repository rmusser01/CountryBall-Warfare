import { describe, expect, it } from 'vitest';
import type { BiomeId, StripStyleId } from '../../src/sim/game/Types';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { createRng } from '../../src/sim/voxel/Prng';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { generateStrip } from '../../src/sim/voxel/StripGenerator';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const SIZES = [
  { sizeX: 192, sizeY: 72, waterLevel: 6 },
  { sizeX: 256, sizeY: 80, waterLevel: 7 },
  { sizeX: 352, sizeY: 96, waterLevel: 8 },
];
const STYLES: StripStyleId[] = ['spires', 'construction', 'cavern'];
const SEEDS = ['strip-a', 'strip-b', 'strip-c'];
const BIOMES: BiomeId[] = ['temperate', 'alpine', 'desert'];
const ROCK = VoxelMaterial.ROCK;

describe('VoxelGrid.floorBelow', () => {
  it('finds the nearest floor with air above, or -1', () => {
    const g = new VoxelGrid(16, 64, 8, { strip: true });
    expect(g.floorBelow(5, 30, 4)).toBe(-1);
    for (let y = 0; y <= 12; y++) g.set(5, y, 4, ROCK);
    for (let y = 38; y <= 40; y++) g.set(5, y, 4, ROCK);
    expect(g.floorBelow(5, 30, 4)).toBe(12);
    expect(g.floorBelow(5, 45, 4)).toBe(40);
  });
});

describe('strip spawns', () => {
  for (const size of SIZES) {
    for (const style of STYLES) {
      SEEDS.forEach((seed, i) => {
        it(`${size.sizeX} ${style} ${seed}: 24 valid plane spawns`, () => {
          const grid = new VoxelGrid(size.sizeX, size.sizeY, 8, { strip: true });
          generateStrip(grid, { seed, style, biome: BIOMES[i], waterLevel: size.waterLevel });
          const pts = findSpawnPoints(grid, 24, size.waterLevel, createRng(`${seed}-spawn`));
          expect(pts).toHaveLength(24);
          const margin = Math.max(8, Math.round(size.sizeX * 0.065));
          const z = Math.floor(grid.planeZ);
          for (const p of pts) {
            expect(Math.abs(p.z - grid.planeZ)).toBeLessThan(1e-9);
            const x = Math.floor(p.x);
            const floor = p.y - 1;
            expect(grid.isSolid(x, floor, z)).toBe(true);
            for (let h = 1; h <= 4; h++) expect(grid.isSolid(x, floor + h, z)).toBe(false);
            expect(floor).toBeGreaterThanOrEqual(size.waterLevel + 2);
            expect(x).toBeGreaterThanOrEqual(margin);
            expect(x).toBeLessThanOrEqual(size.sizeX - 1 - margin);
          }
        });
      });
    }
  }

  const fill = (g: VoxelGrid, x0: number, x1: number, y0: number, y1: number) => {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) g.set(x, y, 4, ROCK);
  };

  it('spawns on a roofed cave floor and a girder deck, but not in a sealed pocket', () => {
    const g = new VoxelGrid(120, 64, 8, { strip: true });
    // Mass spanning x 10..110 up to y 30, carved with an open-sided cave and a sealed pocket.
    fill(g, 10, 110, 0, 30);
    for (let x = 20; x <= 40; x++) for (let y = 14; y <= 20; y++) g.set(x, y, 4, VoxelMaterial.AIR); // cave, open at x=20 side? roof y 21..30
    for (let x = 14; x <= 20; x++) for (let y = 16; y <= 18; y++) g.set(x, y, 4, VoxelMaterial.AIR); // tunnel to the left
    for (let y = 18; y <= 30; y++) g.set(10, y, 4, VoxelMaterial.AIR);
    for (let x = 10; x <= 14; x++) g.set(x, 18, 4, VoxelMaterial.AIR);
    for (let x = 60; x <= 90; x++) g.set(x, 40, 4, VoxelMaterial.STEEL); // girder deck, open air under it
    for (let x = 70; x <= 90; x++) for (let y = 5; y <= 11; y++) g.set(x, y, 4, VoxelMaterial.AIR); // sealed
    const pts = findSpawnPoints(g, 500, 0, createRng('hand'));
    const xs = pts.map((p) => ({ x: Math.floor(p.x), y: p.y - 1 }));
    expect(xs.some((p) => p.y === 13 && p.x >= 22 && p.x <= 38)).toBe(true); // cave floor
    expect(xs.some((p) => p.y === 40 && p.x >= 60 && p.x <= 90)).toBe(true); // deck
    expect(xs.some((p) => p.y === 30 && p.x >= 60 && p.x <= 90)).toBe(true); // and the ground beneath it
    expect(xs.some((p) => p.y === 4 && p.x >= 70 && p.x <= 90)).toBe(false); // sealed pocket floor
    expect(pts.every((p) => Math.abs(p.z - g.planeZ) < 1e-9)).toBe(true);
  });
});

describe('3D spawns', () => {
  it('are unchanged for a fixed seed', () => {
    const grid = new VoxelGrid(128, 64, 128);
    generateIsland(grid, { seed: 'pin-3d', preset: 'fjord_strait', biome: 'alpine' });
    expect(findSpawnPoints(grid, 6, 6, createRng('pin-3d-spawn'))).toEqual([
      { x: 38.5, y: 27, z: 39.5 }, { x: 82.5, y: 29, z: 109.5 }, { x: 98.5, y: 12, z: 33.5 },
      { x: 27.5, y: 10, z: 99.5 }, { x: 96.5, y: 25, z: 71.5 }, { x: 69.5, y: 13, z: 44.5 },
    ]);
  });
});
