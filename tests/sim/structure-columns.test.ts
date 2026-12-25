import { describe, it, expect } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { generateFortArena } from '../../src/sim/voxel/FortMapGenerator';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { createRng } from '../../src/sim/voxel/Prng';

const flat = (): VoxelGrid => {
  const grid = new VoxelGrid(128, 64, 128);
  grid.rawData().fill(VoxelMaterial.ROCK, 0, 128 * 128 * 15);
  return grid;
};

/** Marks every column with x below `limit`. */
const mark = (grid: VoxelGrid, limit: number): void => {
  grid.structureColumns = new Uint8Array(grid.sizeX * grid.sizeZ);
  for (let z = 0; z < grid.sizeZ; z++) grid.structureColumns.fill(1, z * grid.sizeX, z * grid.sizeX + limit);
};

describe('structure columns', () => {
  it('spawn points avoid them', () => {
    const grid = flat();
    mark(grid, 64);
    const spots = findSpawnPoints(grid, 8, 6, createRng('a'));
    expect(spots).toHaveLength(8);
    expect(spots.every((s) => s.x >= 64)).toBe(true);
  });

  it('a clone keeps them and clear drops them', () => {
    const grid = flat();
    mark(grid, 3);
    const copy = grid.clone();
    expect(copy.structureColumns).toEqual(grid.structureColumns);
    expect(copy.structureColumns).not.toBe(grid.structureColumns);
    grid.clear();
    expect(grid.structureColumns).toBeNull();
  });

  it('a new starter map in the editor has none', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'ocean' });
    mark(s.grid, 3);
    s.applyFlatIslandTemplate();
    expect(s.grid.structureColumns).toBeNull();
    mark(s.grid, 3);
    s.applyBlankOceanTemplate();
    expect(s.grid.structureColumns).toBeNull();
  });

  it('follow the map through undo and redo', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'ocean' });
    mark(s.grid, 3);
    const marks = s.grid.structureColumns!.slice();
    s.applyFlatIslandTemplate();
    s.undo();
    expect(s.grid.structureColumns).toEqual(marks);
    s.redo();
    expect(s.grid.structureColumns).toBeNull();
  });

  it('a Fort starter brings its own', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'ocean' });
    mark(s.grid, 3);
    s.loadFortTemplate('twin_citadels', 2, 'f1');
    expect(s.grid.structureColumns).toEqual(
      generateFortArena('f1', 'twin_citadels', 'temperate', 'small', 2).grid.structureColumns,
    );
  });
});
