import { describe, it, expect } from 'vitest';
import { groundYAt } from '../../src/sim/ai/CpuPlanner';
import type { MatchEngine } from '../../src/sim/game/MatchEngine';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

describe('CPU ground in 3D', () => {
  const grid = new VoxelGrid(64, 40, 64);
  grid.rawData().fill(VoxelMaterial.ROCK, 0, 64 * 64 * 11);
  grid.set(10, 20, 10, VoxelMaterial.STEEL); // overhead slab
  for (let y = 11; y <= 14; y++) grid.set(30, y, 30, VoxelMaterial.ROCK); // a wall
  const engine = { grid } as MatchEngine;

  it('under a floating slab is the ground, not the slab', () => {
    expect(groundYAt(engine, 10.5, 10.5, 12)).toBe(10);
  });

  it('on the slab is the slab', () => {
    expect(groundYAt(engine, 10.5, 10.5, 21)).toBe(20);
  });

  it('inside a wall is the top of the wall', () => {
    expect(groundYAt(engine, 30.5, 30.5, 12)).toBe(14);
  });
});
