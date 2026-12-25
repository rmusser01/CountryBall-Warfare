import { describe, it, expect } from 'vitest';
import { parseCustomMapJson, serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';

/** Blank Ocean: bedrock at y = 0, sand at y = 1, air above; the sand's top face is y = 2. */
const ocean = () => new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'ocean' });

const save = (s: EditorSession) =>
  serializeCustomMap({
    id: 'blocks',
    name: 'Blocks',
    mapSize: s.mapSize,
    biome: s.biome,
    waterLevel: s.waterLevel,
    spawns: [],
    grid: s.grid,
  });

const BUILDING = [
  VoxelMaterial.BRICK,
  VoxelMaterial.CONCRETE,
  VoxelMaterial.GLASS,
  VoxelMaterial.WOOD,
  VoxelMaterial.STEEL,
];

describe('building materials', () => {
  it('new materials survive save and load', () => {
    const s = ocean();
    BUILDING.forEach((m, i) => s.grid.set(10 + i, 5, 10, m));
    const data = save(s);
    expect(data.version).toBe(2);
    const parsed = parseCustomMapJson(JSON.stringify(data));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    BUILDING.forEach((m, i) => expect(parsed.grid.get(10 + i, 5, 10)).toBe(m));
    expect(new Set(BUILDING).size).toBe(5);
    expect(BUILDING.every((m) => Number.isInteger(m) && m < 16)).toBe(true);
  });

  it('a version 1 map still loads, version 3 is refused', () => {
    const data = save(ocean());
    expect(parseCustomMapJson(JSON.stringify({ ...data, version: 1 })).ok).toBe(true);
    const newer = parseCustomMapJson(JSON.stringify({ ...data, version: 3 }));
    expect(newer).toEqual({ ok: false, error: 'Unsupported map version: 3.' });
  });

  it('pick block takes every buildable material', () => {
    const s = ocean();
    for (const m of [VoxelMaterial.BRICK, VoxelMaterial.WOOD, VoxelMaterial.STEEL]) {
      s.grid.set(10, 5, 10, m);
      expect(s.pickMaterialAt(10, 5, 10)).toBe(m);
    }
    expect(s.pickMaterialAt(10, 0, 10)).toBeNull();
    expect(s.pickMaterialAt(10, 20, 10)).toBeNull();
  });

  it('a blast treats brick like rock', () => {
    const s = ocean();
    for (let x = 30; x < 50; x++) for (let y = 2; y < 8; y++) s.grid.set(x, y, 40, VoxelMaterial.BRICK);
    s.grid.carveCrater({ x: 40, y: 5, z: 40.5 }, 2);
    expect(s.grid.get(40, 5, 40)).toBe(VoxelMaterial.AIR);
    expect(s.grid.get(42, 5, 40)).toBe(VoxelMaterial.CHARRED);
    expect(s.grid.get(48, 5, 40)).toBe(VoxelMaterial.BRICK);
  });
});
