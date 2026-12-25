import { describe, expect, it } from 'vitest';
import { mapSizeError, serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { flattenShape, MAX_OBJECT_SPAN } from '../../src/sim/editor/EditorObject';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { READY_MADE, type ReadyObject } from '../../src/sim/editor/ReadyMadeObjects';
import { VoxelMaterial } from '../../src/sim/game/Types';

const piece = (name: string): ReadyObject => READY_MADE.find((o) => o.id === `ready_${name}`)!;
const at = (o: ReadyObject, x: number, y: number, z: number) => o.voxels[(y * o.d + z) * o.w + x];

/** Whether the front wall (the two layers nearest +z) has a 4 wide, 6 high way in at ground level. */
function hasDoor(o: ReadyObject): boolean {
  const open = (x: number, y: number) => at(o, x, y, o.d - 1) === 0 && at(o, x, y, o.d - 2) === 0;
  return Array.from({ length: o.w - 3 }, (_, x0) => x0).some((x0) =>
    [0, 1, 2, 3].every((i) => [0, 1, 2, 3, 4, 5].every((y) => open(x0 + i, y))),
  );
}

describe('ready-made objects', () => {
  it('are twelve pieces in three groups, each with its own id and name', () => {
    const count = (g: string) => READY_MADE.filter((o) => o.group === g).length;
    expect([count('City'), count('Suburb'), count('Fort')]).toEqual([3, 5, 4]);
    expect(new Set(READY_MADE.map((o) => o.id)).size).toBe(12);
    expect(new Set(READY_MADE.map((o) => o.name)).size).toBe(12);
  });

  it.each(READY_MADE.map((o) => [o.name, o] as const))('%s fits the object limits and fills its own box', (_n, o) => {
    expect(o.voxels).toHaveLength(o.w * o.h * o.d);
    expect(o.w).toBeLessThanOrEqual(MAX_OBJECT_SPAN);
    expect(o.d).toBeLessThanOrEqual(MAX_OBJECT_SPAN);
    const faces = new Set<string>();
    for (let y = 0; y < o.h; y++) {
      for (let z = 0; z < o.d; z++) {
        for (let x = 0; x < o.w; x++) {
          if (at(o, x, y, z) === VoxelMaterial.AIR) continue;
          expect(at(o, x, y, z)).not.toBe(VoxelMaterial.BEDROCK);
          if (x === 0) faces.add('left');
          if (x === o.w - 1) faces.add('right');
          if (y === 0) faces.add('bottom');
          if (y === o.h - 1) faces.add('top');
          if (z === 0) faces.add('back');
          if (z === o.d - 1) faces.add('front');
        }
      }
    }
    expect(faces.size).toBe(6); // no empty margin, so it stamps onto the ground
  });

  it('are built at the sizes the owner asked for', () => {
    expect(piece('skyscraper').h).toBe(60);
    for (const name of ['skyscraper', 'office', 'apartments', 'house', 'two_storey', 'garage', 'tower', 'gatehouse', 'keep']) {
      expect(hasDoor(piece(name)), name).toBe(true);
    }
  });

  it('show their windows when pressed flat for a side view map', () => {
    for (const name of ['skyscraper', 'office', 'apartments', 'house', 'two_storey']) {
      expect(flattenShape(piece(name), 8).voxels, name).toContain(VoxelMaterial.GLASS);
    }
  });

  it('show their way in and slits when pressed flat too', () => {
    const flatAt = (name: string, x: number, y: number) => {
      const o = flattenShape(piece(name), 8);
      return o.voxels[y * o.d * o.w + x];
    };
    for (const name of ['skyscraper', 'office', 'apartments', 'house', 'two_storey', 'garage', 'tower', 'keep']) {
      expect(flatAt(name, piece(name).w / 2, 0), name).toBe(VoxelMaterial.WOOD);
    }
    expect(flatAt('gatehouse', 14, 0)).toBe(VoxelMaterial.AIR); // right through
    for (const [name, x, y] of [['tower', 7, 10], ['tower', 7, 18], ['keep', 13, 12], ['keep', 25, 12], ['gatehouse', 3, 10]] as const) {
      expect(flatAt(name, x, y), `${name} slit`).toBe(VoxelMaterial.WOOD);
    }
  });

  it('gives the gatehouse towers battlements with gaps', () => {
    const o = piece('gatehouse');
    const front = (x: number) => at(o, x, o.h - 1, o.d - 1) !== VoxelMaterial.AIR;
    expect([0, 3, 4, 7].map(front)).toEqual([true, false, false, true]);
    expect([20, 23, 24, 27].map(front)).toEqual([true, false, false, true]);
  });

  it('can cover a Large map and still save', () => {
    const s = new EditorSession({ mapSize: 'large', biome: 'temperate', starter: 'ocean' });
    s.tool = 'objects';
    const big = ['keep', 'skyscraper', 'apartments', 'office'].map(piece);
    for (let i = 0; i < 36; i++) {
      s.stampShape = big[i % big.length];
      const point = { x: 22 + (i % 6) * 42, y: 2, z: 22 + Math.floor(i / 6) * 42 };
      expect(s.stampObject({ point, normal: { x: 0, y: 1, z: 0 } })).toBeGreaterThan(0);
    }
    const map = serializeCustomMap({
      id: 'city', name: 'City', mapSize: 'large', biome: 'temperate', waterLevel: s.waterLevel, spawns: [], grid: s.grid,
    });
    expect(mapSizeError(JSON.stringify(map))).toBeNull();
  });
});
