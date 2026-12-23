import { describe, it, expect } from 'vitest';
import { createRng } from '../../src/sim/voxel/Prng';
import { HazardSystem } from '../../src/sim/game/HazardSystem';
import { computeBridgeVoxels, stampBridgeVoxels } from '../../src/sim/game/BridgeBuilder';
import { FIXED_DT } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { CHUNK_SIZE, GRID_X, GRID_Y, GRID_Z, VoxelMaterial } from '../../src/sim/game/Types';

describe('VoxelGrid', () => {
  it('exposes spec dimensions and raw backing buffer', () => {
    const grid = new VoxelGrid();
    expect(grid.sizeX).toBe(GRID_X);
    expect(grid.sizeY).toBe(GRID_Y);
    expect(grid.sizeZ).toBe(GRID_Z);
    expect(grid.chunkSize).toBe(CHUNK_SIZE);
    expect(grid.chunksX).toBe(8);
    expect(grid.chunksZ).toBe(8);
    expect(grid.rawData()).toHaveLength(128 * 64 * 128);
    expect(grid.drainDirtyChunks()).toEqual([]);
  });

  it('handles out-of-bounds y >= 64 as AIR, y < 0 as BEDROCK, and out-of-bounds x/z as AIR', () => {
    const grid = new VoxelGrid();

    expect(grid.get(10, 64, 10)).toBe(VoxelMaterial.AIR);
    expect(grid.get(10, 100, 10)).toBe(VoxelMaterial.AIR);
    expect(grid.isSolid(10, 64, 10)).toBe(false);

    expect(grid.get(10, -1, 10)).toBe(VoxelMaterial.BEDROCK);
    expect(grid.get(10, -5, 10)).toBe(VoxelMaterial.BEDROCK);
    expect(grid.isSolid(10, -1, 10)).toBe(true);

    expect(grid.get(-1, 5, 10)).toBe(VoxelMaterial.AIR);
    expect(grid.get(128, 5, 10)).toBe(VoxelMaterial.AIR);
    expect(grid.get(10, 5, -1)).toBe(VoxelMaterial.AIR);
    expect(grid.get(10, 5, 128)).toBe(VoxelMaterial.AIR);

    // Out-of-bounds set should be a no-op and not mark chunks dirty
    grid.set(-1, 5, 10, VoxelMaterial.ROCK);
    grid.set(10, 64, 10, VoxelMaterial.ROCK);
    grid.set(10, -1, 10, VoxelMaterial.ROCK);
    grid.set(10, 5, 128, VoxelMaterial.ROCK);
    expect(grid.drainDirtyChunks()).toEqual([]);
  });

  it('marks chunk and neighbor border chunks dirty on set and drains cleanly', () => {
    const grid = new VoxelGrid();

    grid.set(5, 5, 5, VoxelMaterial.ROCK);
    expect(grid.drainDirtyChunks()).toEqual([{ cx: 0, cz: 0 }]);
    expect(grid.drainDirtyChunks()).toEqual([]);

    // x = 16 is on the left edge of chunk (1, 1), so chunk (0, 1) must also be dirty
    grid.set(16, 5, 20, VoxelMaterial.DIRT);
    expect(grid.drainDirtyChunks()).toEqual([
      { cx: 0, cz: 1 },
      { cx: 1, cz: 1 },
    ]);

    // x = 15, z = 15 is on the far corner of chunk (0, 0), bordering (1, 0) and (0, 1)
    grid.set(15, 5, 15, VoxelMaterial.GRASS);
    const cornerDirty = grid.drainDirtyChunks();
    expect(cornerDirty).toContainEqual({ cx: 0, cz: 0 });
    expect(cornerDirty).toContainEqual({ cx: 1, cz: 0 });
    expect(cornerDirty).toContainEqual({ cx: 0, cz: 1 });

    grid.markAllDirty();
    expect(grid.drainDirtyChunks()).toHaveLength(64);
  });

  it('preserves y = 0 BEDROCK during carving while carving y = 1, 2 and charring the rim', () => {
    const grid = new VoxelGrid();
    for (let x = 10; x <= 30; x++) {
      for (let z = 10; z <= 30; z++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 6; y++) {
          grid.set(x, y, z, VoxelMaterial.DIRT);
        }
      }
    }
    grid.drainDirtyChunks();

    const result = grid.carveCrater({ x: 20.5, y: 1.5, z: 20.5 }, 3);
    expect(result.carvedCount).toBeGreaterThan(0);
    expect(result.rubble.length).toBeGreaterThan(0);
    expect(result.rubble.length).toBeLessThanOrEqual(40);

    // Bedrock at y = 0 survives intact
    for (let x = 17; x <= 23; x++) {
      for (let z = 17; z <= 23; z++) {
        expect(grid.get(x, 0, z)).toBe(VoxelMaterial.BEDROCK);
      }
    }

    // y = 1 and y = 2 at center are carved to AIR
    expect(grid.get(20, 1, 20)).toBe(VoxelMaterial.AIR);
    expect(grid.get(20, 2, 20)).toBe(VoxelMaterial.AIR);

    // Voxel on the rim (d = 4.0 <= 3 + 1.15) is CHARRED
    expect(grid.get(24, 1, 20)).toBe(VoxelMaterial.CHARRED);
  });

  it('flags neighboring chunks 0,0, 1,0, 0,1 dirty when carving near x=16 / z=16 with +1 padding', () => {
    const grid = new VoxelGrid();
    for (let x = 12; x <= 26; x++) {
      for (let z = 12; z <= 26; z++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 12; y++) {
          grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
    }
    grid.drainDirtyChunks();

    // center = (19, 10, 19), radius = 2:
    // carved/charred voxels stay in x >= 16, z >= 16 (chunk 1,1),
    // while +1 border padding [floor(19 - 2 - 2) = 15] reaches chunk 0 on both axes.
    grid.carveCrater({ x: 19, y: 10, z: 19 }, 2);
    const dirty = grid.drainDirtyChunks();

    expect(dirty).toContainEqual({ cx: 0, cz: 0 });
    expect(dirty).toContainEqual({ cx: 1, cz: 0 });
    expect(dirty).toContainEqual({ cx: 0, cz: 1 });
    expect(dirty).toContainEqual({ cx: 1, cz: 1 });
  });

  it('prunes isolated 1-voxel and 2-voxel floating specks inside crater box and reports them in rubble', () => {
    const grid = new VoxelGrid();

    // 1-voxel isolated speck inside [floor(30 - 2 - 3)..ceil(30 + 2 + 3)] = [25..35]
    grid.set(34, 10, 30, VoxelMaterial.ROCK);

    // 2-voxel floating pair inside the speck-pruning box
    grid.set(26, 10, 30, VoxelMaterial.DIRT);
    grid.set(26, 11, 30, VoxelMaterial.DIRT);

    // 3-voxel floating bar (requires 2 passes: ends pruned in pass 1, center in pass 2)
    grid.set(30, 14, 26, VoxelMaterial.ROCK);
    grid.set(31, 14, 26, VoxelMaterial.ROCK);
    grid.set(32, 14, 26, VoxelMaterial.ROCK);

    // 2x2x2 solid block should survive (every voxel has 3 neighbors)
    for (let dx = 0; dx <= 1; dx++) {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dz = 0; dz <= 1; dz++) {
          grid.set(34 + dx, 14 + dy, 34 + dz, VoxelMaterial.ROCK);
        }
      }
    }
    grid.drainDirtyChunks();

    const { rubble } = grid.carveCrater({ x: 30, y: 10, z: 30 }, 2);

    expect(grid.get(34, 10, 30)).toBe(VoxelMaterial.AIR);
    expect(grid.get(26, 10, 30)).toBe(VoxelMaterial.AIR);
    expect(grid.get(26, 11, 30)).toBe(VoxelMaterial.AIR);
    expect(grid.get(30, 14, 26)).toBe(VoxelMaterial.AIR);
    expect(grid.get(31, 14, 26)).toBe(VoxelMaterial.AIR);
    expect(grid.get(32, 14, 26)).toBe(VoxelMaterial.AIR);

    // Surviving 2x2x2 block
    expect(grid.get(34, 14, 34)).toBe(VoxelMaterial.ROCK);
    expect(grid.get(35, 15, 35)).toBe(VoxelMaterial.ROCK);

    expect(rubble).toContainEqual({ x: 34.5, y: 10.5, z: 30.5 });
    expect(rubble).toContainEqual({ x: 26.5, y: 10.5, z: 30.5 });
    expect(rubble).toContainEqual({ x: 26.5, y: 11.5, z: 30.5 });
  });

  it('computes getSurfaceY accurately and resets on clear()', () => {
    const grid = new VoxelGrid();
    expect(grid.getSurfaceY(12, 18)).toBe(-1);
    expect(grid.getSurfaceY(-1, 18)).toBe(-1);

    grid.set(12, 0, 18, VoxelMaterial.BEDROCK);
    expect(grid.getSurfaceY(12, 18)).toBe(0);

    grid.set(12, 15, 18, VoxelMaterial.GRASS);
    expect(grid.getSurfaceY(12, 18)).toBe(15);

    grid.set(12, 63, 18, VoxelMaterial.SNOW);
    expect(grid.getSurfaceY(12, 18)).toBe(63);

    grid.clear();
    expect(grid.get(12, 0, 18)).toBe(VoxelMaterial.AIR);
    expect(grid.get(12, 63, 18)).toBe(VoxelMaterial.AIR);
    expect(grid.getSurfaceY(12, 18)).toBe(-1);
  });

  it('carveCrater never chars or prunes steel', () => {
    const run = (mat: VoxelMaterial) => {
      const g = new VoxelGrid();
      for (let x = 10; x <= 30; x++) for (let z = 10; z <= 30; z++) g.set(x, 0, z, VoxelMaterial.BEDROCK);
      // beam on the char rim (d=4.0 from centre, radius 3), and a lone block with one neighbour
      for (let y = 4; y <= 6; y++) for (let z = 19; z <= 21; z++) g.set(24, y, z, mat);
      g.set(20, 9, 20, mat);
      g.set(20, 10, 20, mat);
      g.carveCrater({ x: 20.5, y: 5.5, z: 20.5 }, 3);
      return [g.get(24, 5, 20), g.get(20, 10, 20)];
    };
    expect(run(VoxelMaterial.STEEL)).toEqual([VoxelMaterial.STEEL, VoxelMaterial.STEEL]);
    expect(run(VoxelMaterial.ROCK)[0]).toBe(VoxelMaterial.CHARRED);
    expect(run(VoxelMaterial.ROCK)[1]).toBe(VoxelMaterial.AIR);
  });

  describe('strip grids', () => {
    const makeStrip = () => new VoxelGrid(32, 16, 8, { strip: true });
    const fillRock = (g: VoxelGrid) => {
      for (let x = 0; x < 32; x++) for (let y = 1; y < 14; y++) g.set(x, y, 0, VoxelMaterial.ROCK);
    };
    const slice = (g: VoxelGrid, z: number) => {
      const out: number[] = [];
      for (let y = 0; y < 16; y++) for (let x = 0; x < 32; x++) out.push(g.get(x, y, z));
      return out;
    };

    it('set() writes the whole depth', () => {
      const g = makeStrip();
      g.set(5, 3, 0, VoxelMaterial.ROCK);
      for (let z = 0; z < 8; z++) expect(g.get(5, 3, z)).toBe(VoxelMaterial.ROCK);
      expect(g.planeZ).toBe(4);
    });

    it('carveCrater carves a circle through the full depth', () => {
      const g = makeStrip();
      fillRock(g);
      g.carveCrater({ x: 16, y: 8, z: g.planeZ }, 2);
      for (let z = 1; z < 8; z++) expect(slice(g, z)).toEqual(slice(g, 0));
      expect(g.get(17.9, 8, 0)).toBe(VoxelMaterial.AIR);

      const flat = new VoxelGrid(32, 16, 8);
      for (let x = 0; x < 32; x++) for (let y = 1; y < 14; y++) for (let z = 0; z < 8; z++) flat.set(x, y, z, VoxelMaterial.ROCK);
      flat.carveCrater({ x: 16, y: 8, z: 4 }, 2);
      expect(flat.get(17.9, 8, 0)).toBe(VoxelMaterial.ROCK);
    });

    it('stays the same at every z after blasts, fire and a girder', () => {
      const g = makeStrip();
      fillRock(g);
      const rng = createRng('strip-grid-seed');
      for (let i = 0; i < 30; i++) {
        g.carveCrater({ x: 2 + rng() * 28, y: 2 + rng() * 11, z: rng() * 8 }, 1 + Math.floor(rng() * 5));
      }
      const hs = new HazardSystem();
      const cb = { onFireDamage: () => {}, onGasPoison: () => {}, onMineTriggered: () => {} };
      hs.spawnFireBurst({ x: 16.5, y: 14, z: 4.5 }, 12, 0, createRng('strip-fire'));
      for (let i = 0; i < 120; i++) hs.step(FIXED_DT, g, [], [], 2, { x: 0, z: 0 }, cb);
      stampBridgeVoxels(g, computeBridgeVoxels({ x: 10.5, y: 12, z: 4 }, 0, 'flat'));
      for (let z = 1; z < 8; z++) expect(slice(g, z)).toEqual(slice(g, 0));
    });

    it('clone keeps the strip flag', () => {
      const c = makeStrip().clone();
      expect(c.strip).toBe(true);
      expect(c.planeZ).toBe(4);
      expect(new VoxelGrid().clone().strip).toBe(false);
    });
  });
});
