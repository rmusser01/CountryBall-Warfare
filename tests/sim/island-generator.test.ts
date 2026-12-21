import { describe, it, expect } from 'vitest';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import {
  BiomeId,
  GRID_X,
  GRID_Z,
  INITIAL_WATER_LEVEL,
  PROCEDURAL_PRESETS,
  VoxelMaterial,
} from '../../src/sim/game/Types';
import { createNoise2D, createNoise3D, createRng, hashSeed } from '../../src/sim/voxel/Prng';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';

const BIOMES: BiomeId[] = ['temperate', 'alpine', 'desert', 'volcanic'];

describe('Prng & Noise', () => {
  it('hashSeed and createRng are deterministic and stay in [0, 1)', () => {
    expect(hashSeed('alpha')).toBe(hashSeed('alpha'));
    expect(hashSeed('alpha')).not.toBe(hashSeed('beta'));

    const rngA = createRng('test-seed-42');
    const rngB = createRng('test-seed-42');
    for (let i = 0; i < 64; i++) {
      const a = rngA();
      const b = rngB();
      expect(a).toBe(b);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(1);
    }
  });

  it('createNoise2D and createNoise3D are deterministic and bounded in [-1, 1]', () => {
    const n2a = createNoise2D(createRng('noise-2d'));
    const n2b = createNoise2D(createRng('noise-2d'));
    const n3a = createNoise3D(createRng('noise-3d'));
    const n3b = createNoise3D(createRng('noise-3d'));

    for (let i = 0; i < 40; i++) {
      const x = (i - 20) * 0.37;
      const y = (i - 10) * 0.53;
      const z = (i - 5) * 0.29;
      const v2a = n2a(x, y);
      const v2b = n2b(x, y);
      expect(v2a).toBe(v2b);
      expect(v2a).toBeGreaterThanOrEqual(-1);
      expect(v2a).toBeLessThanOrEqual(1);

      const v3a = n3a(x, y, z);
      const v3b = n3b(x, y, z);
      expect(v3a).toBe(v3b);
      expect(v3a).toBeGreaterThanOrEqual(-1);
      expect(v3a).toBeLessThanOrEqual(1);
    }
  });
});

function arraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

describe('IslandGenerator & SpawnValidator', () => {
  it('produces bit-for-bit identical rawData for identical seeds', () => {
    const gridA = new VoxelGrid();
    const gridB = new VoxelGrid();

    const resA = generateIsland(gridA, {
      seed: 'deterministic-island',
      preset: 'shattered_archipelago',
      biome: 'temperate',
    });
    const resB = generateIsland(gridB, {
      seed: 'deterministic-island',
      preset: 'shattered_archipelago',
      biome: 'temperate',
    });

    expect(resA.countryOwnerMask).toBeNull();
    expect(resB.countryOwnerMask).toBeNull();
    expect(arraysEqual(gridA.rawData(), gridB.rawData())).toBe(true);
    expect(gridA.drainDirtyChunks()).toHaveLength(64);
  });

  it('produces different islands for different seeds', () => {
    const gridA = new VoxelGrid();
    const gridB = new VoxelGrid();

    generateIsland(gridA, { seed: 'seed-one', preset: 'fjord_strait', biome: 'alpine' });
    generateIsland(gridB, { seed: 'seed-two', preset: 'fjord_strait', biome: 'alpine' });

    expect(arraysEqual(gridA.rawData(), gridB.rawData())).toBe(false);
  });

  it(
    'keeps border margins underwater and finds 12 valid dry well-spaced spawns across all 20 procedural preset x biome pairs',
    () => {
      expect(PROCEDURAL_PRESETS).toHaveLength(5);
      for (const preset of PROCEDURAL_PRESETS) {
        for (const biome of BIOMES) {
          const grid = new VoxelGrid();
          const seed = `combo-${preset}-${biome}`;
          const result = generateIsland(grid, { seed, preset, biome });
          expect(result.countryOwnerMask).toBeNull();

          // Check y=0 bedrock and border underwater invariant across outer rim
          const sampleCoords = [2, 5, 122, 125];
          for (const bx of sampleCoords) {
            for (let z = 0; z < GRID_Z; z += 4) {
              expect(grid.get(bx, 0, z)).toBe(VoxelMaterial.BEDROCK);
              expect(grid.getSurfaceY(bx, z)).toBeLessThan(INITIAL_WATER_LEVEL);
            }
          }
          for (const bz of sampleCoords) {
            for (let x = 0; x < GRID_X; x += 4) {
              expect(grid.get(x, 0, bz)).toBe(VoxelMaterial.BEDROCK);
              expect(grid.getSurfaceY(x, bz)).toBeLessThan(INITIAL_WATER_LEVEL);
            }
          }

          const spawns = findSpawnPoints(grid, 12, INITIAL_WATER_LEVEL, createRng(`${seed}-spawn`));
          expect(spawns).toHaveLength(12);

          for (const p of spawns) {
            const gx = Math.floor(p.x);
            const gy = Math.floor(p.y);
            const gz = Math.floor(p.z);

            expect(gy - 1).toBeGreaterThanOrEqual(INITIAL_WATER_LEVEL + 1);
            expect(grid.isSolid(gx, gy - 1, gz)).toBe(true);
            expect(grid.get(gx, gy, gz)).toBe(VoxelMaterial.AIR);
            expect(grid.get(gx, gy + 1, gz)).toBe(VoxelMaterial.AIR);
            expect(grid.get(gx, gy + 2, gz)).toBe(VoxelMaterial.AIR);
          }

          // Verify spawns are distinct & reasonably spaced apart
          let minPairDist = Infinity;
          for (let i = 0; i < spawns.length; i++) {
            for (let j = i + 1; j < spawns.length; j++) {
              const d = Math.hypot(spawns[i].x - spawns[j].x, spawns[i].z - spawns[j].z);
              if (d < minPairDist) minPairDist = d;
            }
          }
          expect(minPairDist).toBeGreaterThan(4);
        }
      }
    },
    15_000,
  );

  it('uses graceful fallback when strict 3x3 flat pads are scarce', () => {
    const grid = new VoxelGrid();
    // Create 4 isolated 1x1 dry pillars above waterLevel + 1 (not 3x3 flat)
    const pillars = [
      [20, 20],
      [100, 20],
      [20, 100],
      [100, 100],
    ];
    for (const [px, pz] of pillars) {
      for (let y = 0; y <= 10; y++) {
        grid.set(px, y, pz, y === 0 ? VoxelMaterial.BEDROCK : VoxelMaterial.ROCK);
      }
    }

    const spawns = findSpawnPoints(grid, 4, INITIAL_WATER_LEVEL, createRng('fallback'));
    expect(spawns).toHaveLength(4);
    for (const p of spawns) {
      const gx = Math.floor(p.x);
      const gy = Math.floor(p.y);
      const gz = Math.floor(p.z);
      expect(grid.isSolid(gx, gy - 1, gz)).toBe(true);
      expect(grid.get(gx, gy, gz)).toBe(VoxelMaterial.AIR);
    }
  });
});
