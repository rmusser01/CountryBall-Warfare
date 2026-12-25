import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { VoxelMaterial, type MatchConfig, type TeamConfig, type Vec3 } from '../../src/sim/game/Types';
import { createRng } from '../../src/sim/voxel/Prng';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const WATER = 6;
/** Far enough that one bazooka blast (about 7 blocks' reach) cannot hit two balls. */
const BLAST_APART = 10;

/** Flat ground 12 high on x0..x1 × z0..z1, sea everywhere else. */
function island(x0: number, x1: number, z0: number, z1: number): VoxelGrid {
  const grid = new VoxelGrid(96, 32, 96);
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      for (let y = 0; y < 12; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
    }
  }
  return grid;
}

/** Blocks to the nearest column with no ground above the water. */
function fromWater(grid: VoxelGrid, waterLevel: number, p: Vec3): number {
  const x = Math.floor(p.x);
  const z = Math.floor(p.z);
  for (let r = 1; r < 40; r++) {
    for (let d = -r; d <= r; d++) {
      for (const [dx, dz] of [[d, -r], [d, r], [-r, d], [r, d]]) {
        if (grid.getSurfaceY(x + dx, z + dz) < waterLevel) return r;
      }
    }
  }
  return 40;
}

const gaps = (pts: Vec3[]) => pts.flatMap((a, i) => pts.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.z - b.z)));

describe('ball starting spots and water', () => {
  it('keeps starts 10 blocks in from the sea when there is room', () => {
    const grid = island(20, 75, 20, 75);
    const pts = findSpawnPoints(grid, 8, WATER, createRng('room'), undefined, true);
    expect(pts).toHaveLength(8);
    for (const p of pts) expect(fromWater(grid, WATER, p)).toBeGreaterThanOrEqual(10);
    expect(Math.min(...gaps(pts))).toBeGreaterThanOrEqual(BLAST_APART);
  });

  it('uses other land rather than bunching balls within one blast on the broad island', () => {
    const grid = island(16, 45, 16, 45);
    for (let z = 8; z <= 87; z++) {
      for (let x = 68; x <= 75; x++) for (let y = 0; y < 12; y++) grid.set(x, y, z, VoxelMaterial.ROCK); // too thin to stand back
    }
    const pts = findSpawnPoints(grid, 8, WATER, createRng('two-islands'), undefined, true);
    expect(pts).toHaveLength(8);
    expect(Math.min(...gaps(pts))).toBeGreaterThanOrEqual(BLAST_APART);
  });

  it('goes nearer the water rather than crowding a small middle', () => {
    const grid = island(34, 61, 34, 61); // only about 8 × 8 is 10 blocks in
    const pts = findSpawnPoints(grid, 8, WATER, createRng('tight'), undefined, true);
    expect(pts).toHaveLength(8);
    expect(Math.min(...gaps(pts))).toBeGreaterThanOrEqual(8);
  });

  it('still starts everyone on land too thin to stand back from the sea', () => {
    const grid = island(16, 79, 44, 51);
    const pts = findSpawnPoints(grid, 6, WATER, createRng('thin'), undefined, true);
    expect(pts).toHaveLength(6);
  });

  it('leaves other callers, such as crate drops, as they were', () => {
    const grid = island(20, 75, 20, 75);
    const pts = findSpawnPoints(grid, 8, WATER, createRng('room'));
    expect(Math.min(...pts.map((p) => fromWater(grid, WATER, p)))).toBeLessThan(10);
  });

  it('starts the balls of a match back from the water', () => {
    const team = (name: string): TeamConfig => ({ name, color: '#f00', isCpu: false, cpuDifficulty: 'normal', nations: ['usa', 'usa', 'usa', 'usa'] });
    for (const preset of ['shattered_archipelago', 'fjord_strait', 'canyon_mesa'] as const) {
      const cfg: MatchConfig = {
        seed: 'w-0', preset, biome: 'temperate', mapSize: 'medium', turnSeconds: 45,
        suddenDeathRound: 0, suddenDeathOneHp: false, crateIntervalTurns: 0, teams: [team('A'), team('B')],
      };
      const e = new MatchEngine(cfg);
      const near = e.units.filter((u) => fromWater(e.grid, e.waterLevel, u.pos) < 6);
      expect(near.length, preset).toBe(0);
    }
  });
});
