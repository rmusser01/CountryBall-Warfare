import { afterEach, describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { LibraryStore } from '../../server/Library';
import { parseCustomMapJson, serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { CustomMapStore, type StorageLike } from '../../src/storage/CustomMapStore';

const strip = (): VoxelGrid => {
  const g = new VoxelGrid(192, 72, 8, { strip: true });
  for (let x = 20; x < 170; x++) for (let y = 0; y < 14; y++) g.set(x, y, 0, VoxelMaterial.ROCK);
  for (let x = 0; x < 192; x++) g.set(x, 0, 0, VoxelMaterial.BEDROCK);
  g.set(30, 14, 0, VoxelMaterial.STEEL);
  return g;
};

const save = (grid: VoxelGrid) =>
  serializeCustomMap({
    id: 'a',
    name: 'A',
    mapSize: 'small',
    biome: 'temperate',
    waterLevel: 6,
    spawns: [{ id: 'spawn_1', x: 30.5, y: 16, z: 1.5, teamIndex: 0 }],
    grid,
  });

const load = (data: unknown) => {
  const parsed = parseCustomMapJson(JSON.stringify(data));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed;
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('side view maps in the save format', () => {
  it('a side map round-trips as version 3', () => {
    const data = save(strip());
    expect([data.version, data.view]).toEqual([3, 'side']);
    const parsed = load(data);
    expect(parsed.grid.strip).toBe(true);
    expect(parsed.grid.rawData()).toEqual(strip().rawData());
    expect([parsed.map.version, parsed.map.view]).toEqual([3, 'side']);
    expect(parsed.map.spawns[0].z).toBe(parsed.grid.planeZ);
  });

  it('a 3D map is still version 2 with no view', () => {
    const data = save(new VoxelGrid(128, 64, 128));
    expect(data.version).toBe(2);
    expect('view' in data).toBe(false);
    expect(load(data).grid.strip).toBe(false);
  });

  it('uneven slices load even', () => {
    const g = strip();
    // behind the grid's back: one cell in one slice only
    g.rawData()[(40 * g.sizeZ + 1) * g.sizeX + 50] = VoxelMaterial.ROCK;
    const loaded = load(save(g)).grid;
    for (let z = 0; z < loaded.sizeZ; z++) expect(loaded.get(50, 40, z)).toBe(loaded.get(50, 40, loaded.planeZ));
  });

  it('version 3 without the side view is refused', () => {
    const { view: _, ...rest } = save(strip());
    expect(parseCustomMapJson(JSON.stringify(rest)).ok).toBe(false);
  });

  it('the map list keeps the view', () => {
    const data = new Map<string, string>();
    const mem: StorageLike = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
    expect(new CustomMapStore(mem).saveMap(save(strip())).ok).toBe(true);
    expect(new CustomMapStore(mem).listMaps()[0].view).toBe('side');
  });

  it('the server library keeps a side map', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbw-strip-'));
    dirs.push(dir);
    const store = new LibraryStore({ dataDir: dir });
    await store.put('maps', 'a', { savedBy: 'Tester', data: save(strip()) });
    const items = await store.list('maps');
    expect(items.map((i) => (i.data as { view?: string }).view)).toEqual(['side']);
  });
});
