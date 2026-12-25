import { describe, it, expect } from 'vitest';
import {
  captureObject,
  flipObject,
  parseObject,
  serializeObject,
  turnObject,
  type EditorObject,
  type ObjectShape,
} from '../../src/sim/editor/EditorObject';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';

/** Blank Ocean: bedrock at y = 0, sand at y = 1, air above. */
const ocean = () => new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'ocean' });

const rect = (x0: number, x1: number, z0: number, z1: number, y = 2) => ({
  min: { x: x0, y, z: z0 },
  max: { x: x1, y, z: z1 },
});

const at = (o: ObjectShape, x: number, y: number, z: number) => o.voxels[(y * o.d + z) * o.w + x];
const solidCount = (o: ObjectShape) => o.voxels.filter((v) => v !== VoxelMaterial.AIR).length;

/** An L on the ground, 3 wide and 2 deep, every cell a different material. */
const ell = (): ObjectShape => ({
  w: 3,
  h: 1,
  d: 2,
  // z=0: brick wood glass   z=1: steel . .
  voxels: Uint8Array.from([
    VoxelMaterial.BRICK,
    VoxelMaterial.WOOD,
    VoxelMaterial.GLASS,
    VoxelMaterial.STEEL,
    VoxelMaterial.AIR,
    VoxelMaterial.AIR,
  ]),
});

describe('captureObject', () => {
  it('captures the solid cells from the drag level up, trimmed', () => {
    const s = ocean();
    s.grid.set(20, 2, 20, VoxelMaterial.BRICK);
    s.grid.set(21, 5, 22, VoxelMaterial.BRICK);
    const res = captureObject(s.grid, rect(10, 30, 10, 30));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const o = res.shape;
    expect([o.w, o.h, o.d]).toEqual([2, 4, 3]);
    expect(at(o, 0, 0, 0)).toBe(VoxelMaterial.BRICK);
    expect(at(o, 1, 3, 2)).toBe(VoxelMaterial.BRICK);
    // the sand at y = 1 is below the drag level
    expect(solidCount(o)).toBe(2);
  });

  it('refuses an empty rectangle', () => {
    expect(captureObject(ocean().grid, rect(10, 30, 10, 30))).toEqual({
      ok: false,
      error: 'Nothing solid in that rectangle.',
    });
  });

  it('refuses more than 64 blocks across', () => {
    const s = ocean();
    s.grid.set(10, 2, 10, VoxelMaterial.BRICK);
    s.grid.set(73, 2, 10, VoxelMaterial.BRICK);
    expect(captureObject(s.grid, rect(5, 90, 5, 20)).ok).toBe(true);
    s.grid.set(74, 2, 10, VoxelMaterial.BRICK);
    expect(captureObject(s.grid, rect(5, 90, 5, 20))).toEqual({
      ok: false,
      error: 'Objects can be at most 64 × 64 blocks.',
    });
  });

  it('refuses over 200 KB', () => {
    const s = ocean();
    let seed = 1;
    for (let y = 2; y <= 61; y++) {
      for (let z = 10; z <= 73; z++) {
        for (let x = 10; x <= 73; x++) {
          seed = (seed * 48271) % 2147483647;
          s.grid.set(x, y, z, 1 + (seed % 6));
        }
      }
    }
    expect(captureObject(s.grid, rect(10, 73, 10, 73))).toEqual({
      ok: false,
      error: 'That object is too detailed to save (over 200 KB).',
    });
  });
});

describe('turning and flipping', () => {
  it('a turn maps (x,z) to (d-1-z,x)', () => {
    const o = ell();
    const t = turnObject(o);
    expect([t.w, t.h, t.d]).toEqual([2, 1, 3]);
    for (let z = 0; z < o.d; z++) {
      for (let x = 0; x < o.w; x++) expect(at(t, o.d - 1 - z, 0, x)).toBe(at(o, x, 0, z));
    }
  });

  it('a flip mirrors x', () => {
    const o = ell();
    const f = flipObject(o);
    expect([f.w, f.d]).toEqual([3, 2]);
    expect(at(f, 2, 0, 1)).toBe(VoxelMaterial.STEEL);
    expect(at(f, 0, 0, 0)).toBe(VoxelMaterial.GLASS);
  });

  it('four turns and two flips give back the original', () => {
    const o = ell();
    expect(turnObject(turnObject(turnObject(turnObject(o))))).toEqual(o);
    expect(flipObject(flipObject(o))).toEqual(o);
  });

  it('keeps the name and id', () => {
    const named: EditorObject = { ...ell(), id: 'a', name: 'House' };
    expect(turnObject(named)).toMatchObject({ id: 'a', name: 'House' });
    expect(flipObject(named)).toMatchObject({ id: 'a', name: 'House' });
  });
});

describe('the stored form', () => {
  const house: EditorObject = { ...ell(), id: 'a1', name: 'House' };

  it('survives serialize and parse', () => {
    const stored = JSON.parse(JSON.stringify(serializeObject(house)));
    expect(stored.v).toBe(1);
    expect(parseObject(stored)).toEqual(house);
  });

  it('refuses what it cannot read', () => {
    const stored = serializeObject(house);
    expect(parseObject({ ...stored, v: 2 })).toBeNull();
    expect(parseObject({ ...stored, w: 4 })).toBeNull();
    expect(parseObject({ ...stored, w: 65 })).toBeNull();
    expect(parseObject({ ...stored, rle: '!!' })).toBeNull();
    expect(parseObject('x')).toBeNull();
    expect(parseObject(null)).toBeNull();
  });
});
