import { describe, it, expect } from 'vitest';
import { parseCustomMapJson } from '../../src/sim/editor/CustomMapFormat';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { generateStrip } from '../../src/sim/voxel/StripGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

/** Cells that differ from their column's first depth slice. */
const uneven = (g: VoxelGrid): number => {
  let n = 0;
  for (let y = 0; y < g.sizeY; y++)
    for (let z = 1; z < g.sizeZ; z++)
      for (let x = 0; x < g.sizeX; x++) if (g.get(x, y, z) !== g.get(x, y, 0)) n++;
  return n;
};

const strip = () => new EditorSession({ mapSize: 'small', biome: 'temperate', view: 'side' });
const pin = { id: 'spawn_1', x: 96.5, y: 13, z: 4, teamIndex: null };

describe('the editor session on a side view map', () => {
  it('switching view is one undo step both ways', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate' });
    const before = s.grid.rawData().slice();
    s.spawns = [{ ...pin, x: 64.5, z: 64.5 }];
    s.setView('side', 'v1');
    expect([s.grid.strip, s.grid.sizeX, s.grid.sizeZ]).toEqual([true, 192, 8]);
    expect([s.spawns.length, uneven(s.grid)]).toEqual([0, 0]);
    expect(s.undo().sizeChanged).toBe(true);
    expect(s.grid.strip).toBe(false);
    expect(s.grid.rawData()).toEqual(before);
    expect(s.spawns.length).toBe(1);
    s.redo();
    expect(s.grid.strip).toBe(true);
  });

  it('switching back makes a 3D island, and hidden tools never stay picked', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate' });
    s.setTool('tunnel');
    s.setView('side', 'v1');
    expect(s.tool).toBe('add');
    s.setTool('tunnel');
    s.setTool('fort_keep');
    expect(s.tool).toBe('add');
    s.undo();
    s.setTool('tunnel');
    s.redo();
    expect(s.tool).toBe('add');
    s.setView('3d', 'v2');
    expect([s.grid.strip, s.grid.sizeZ > 8, s.grid.getSurfaceY(64, 64) >= 0]).toEqual([false, true, true]);
  });

  it('a switched view is a new map: saving it cannot overwrite the old one, and undo gets the old one back', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', mapId: 'island' });
    s.setView('side', 'v1');
    expect(s.mapId).toBeNull();
    s.undo();
    expect(s.mapId).toBe('island');
    s.redo();
    expect(s.mapId).toBeNull();
    // undoing anything else leaves the id the map was saved under alone
    s.applyStripTemplate('spires', 'v2');
    s.mapId = 'strip';
    s.undo();
    expect(s.mapId).toBe('strip');
  });

  it('a Grotto stays closed when it is edited, resized, saved and loaded', () => {
    const s = strip();
    s.applyStripTemplate('grotto', 'g1');
    const cave = [96, 45, 4] as const; // open air in the middle
    expect([s.grid.roofed, s.grid.isSolid(...cave)]).toEqual([true, false]);
    for (const size of ['large', 'medium', 'small'] as const) {
      expect(s.resizeMapSize(size)).toBe(true);
      expect([size, s.grid.roofed, uneven(s.grid)]).toEqual([size, true, 0]);
      const { sizeX: W, sizeY: H } = s.grid;
      let shell = 0;
      for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) {
        if (s.grid.get(x, y, 4) !== VoxelMaterial.BEDROCK) continue;
        shell++;
        expect(y === H - 1 || x === 0 || x === W - 1, `${size}: old shell left at ${x},${y}`).toBe(true);
      }
      expect(shell).toBe(W + 2 * (H - 2));
    }
    expect(s.grid.isSolid(...cave)).toBe(false);
    const parsed = parseCustomMapJson(JSON.stringify(s.toCustomMapData()));
    expect(parsed.ok && parsed.grid.roofed).toBe(true);
  });

  it('resize stays a strip and keeps the middle', () => {
    const s = strip();
    s.grid.set(96, 20, 0, VoxelMaterial.STEEL);
    s.spawns = [{ ...pin }];
    expect(s.resizeMapSize('medium')).toBe(true);
    expect([s.grid.strip, s.grid.sizeX, s.grid.sizeZ, uneven(s.grid)]).toEqual([true, 256, 8, 0]);
    expect(s.grid.get(128, 20, 0)).toBe(VoxelMaterial.STEEL);
    expect(s.spawns.map((p) => [p.x, p.z])).toEqual([[128.5, 4]]);
    s.undo();
    expect([s.grid.strip, s.grid.sizeX]).toEqual([true, 192]);
  });

  it('flat and ocean are even, and flat has sea at both ends', () => {
    const s = strip();
    expect(uneven(s.grid)).toBe(0);
    expect(s.grid.getSurfaceY(5, 4)).toBeLessThan(s.waterLevel);
    expect(s.grid.getSurfaceY(96, 4)).toBe(12);
    expect(s.grid.getSurfaceY(186, 4)).toBeLessThan(s.waterLevel);
    s.applyBlankOceanTemplate();
    expect([uneven(s.grid), s.grid.getSurfaceY(96, 4) < s.waterLevel]).toEqual([0, true]);
    s.applyFlatIslandTemplate();
    expect([uneven(s.grid), s.grid.getSurfaceY(96, 4)]).toEqual([0, 12]);
  });

  it('roll generates the asked style', () => {
    const s = strip();
    s.applyStripTemplate('construction', 'r');
    const want = new VoxelGrid(192, 72, 8, { strip: true });
    generateStrip(want, { seed: 'r', style: 'construction', biome: 'temperate', waterLevel: s.waterLevel });
    expect(s.grid.rawData()).toEqual(want.rawData());
    s.undo();
    expect(s.grid.getSurfaceY(96, 4)).toBe(12);
  });

  it('a saved strip comes back as a strip', () => {
    const data = strip().toCustomMapData('a');
    const parsed = parseCustomMapJson(JSON.stringify(data));
    if (!parsed.ok) throw new Error(parsed.error);
    const back = EditorSession.fromCustomMap(parsed.map, parsed.grid);
    expect([back.grid.strip, back.mapSize, data.view]).toEqual([true, 'small', 'side']);
  });
});
