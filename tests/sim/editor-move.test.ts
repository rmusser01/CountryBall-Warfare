import { describe, it, expect } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';

const { AIR, BRICK, GLASS, WOOD, SAND } = VoxelMaterial;

/** Blank Ocean: bedrock at y = 0, sand at y = 1, air above; the sand's top face is y = 2. */
const ocean = () => {
  const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'ocean' });
  s.tool = 'move';
  return s;
};

const ground = (x: number, z: number, y = 2) => ({ point: { x, y, z }, normal: { x: 0, y: 1, z: 0 } });
const down = (x: number, z: number) => [{ x, y: 50, z }, { x: 0, y: -1, z: 0 }] as const;
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

/** 3 wide, 2 high, 1 deep at x 20..22, y 2..3, z 20: brick, with glass at its low-x bottom corner. */
const wall = (s: EditorSession) => {
  for (let x = 20; x <= 22; x++) for (const y of [2, 3]) s.grid.set(x, y, 20, BRICK);
  s.grid.set(20, 2, 20, GLASS);
};

const lift = (s: EditorSession, x0 = 18.5, x1 = 24.5) => {
  s.startBox(ground(x0, 18.5));
  s.dragBox(...down(x1, 22.5));
  return s.finishCapture();
};

describe('Move tool', () => {
  it('lifts without changing the map, then drops as one undo step', () => {
    const s = ocean();
    wall(s);
    const before = s.grid.rawData().slice();
    expect(lift(s)?.ok).toBe(true);
    expect(same(s.grid.rawData(), before)).toBe(true);
    expect(s.dirty).toBe(false);
    expect(s.carrying).toEqual({ min: { x: 20, y: 2, z: 20 }, max: { x: 22, y: 3, z: 20 } });
    expect(s.capturingObject).toBe(false);

    expect(s.stampObject(ground(40.5, 40.5))).toBe(12);
    expect(s.grid.get(20, 2, 20)).toBe(AIR);
    expect(s.grid.get(22, 3, 20)).toBe(AIR);
    expect(s.grid.get(20, 1, 20)).toBe(SAND); // the ground below stays
    expect(s.grid.get(39, 2, 40)).toBe(GLASS);
    expect(s.grid.get(41, 3, 40)).toBe(BRICK);
    expect(s.carrying).toBeNull();
    expect(s.capturingObject).toBe(true); // ready for the next rectangle

    const after = s.grid.rawData().slice();
    s.undo();
    expect(same(s.grid.rawData(), before)).toBe(true);
    s.redo();
    expect(same(s.grid.rawData(), after)).toBe(true);
  });

  it('can move by one block, over its own old spot', () => {
    const s = ocean();
    wall(s);
    lift(s);
    // The pointer sees the map without the lifted wall
    expect(s.aimGrid.get(21, 2, 20)).toBe(AIR);
    expect(s.grid.get(21, 2, 20)).toBe(BRICK);
    s.stampObject(ground(22.5, 20.5));
    expect([20, 21, 22, 23, 24].map((x) => s.grid.get(x, 2, 20))).toEqual([AIR, GLASS, BRICK, BRICK, AIR]);
    expect(s.aimGrid).toBe(s.grid);
  });

  it('dropping it where it was adds no undo step', () => {
    const s = ocean();
    wall(s);
    lift(s);
    expect(s.stampObject(ground(21.5, 20.5))).toBe(0);
    expect(s.history.canUndo).toBe(false);
    expect(s.carrying).toBeNull();
  });

  it('takes every block from a rectangle wider than an object may be', () => {
    const s = ocean();
    wall(s);
    expect(lift(s, 2.5, 100.5)?.ok).toBe(true);
    s.stampObject(ground(40.5, 40.5));
    expect(s.grid.get(21, 3, 20)).toBe(AIR);
  });

  it('turns and flips what it carries', () => {
    const s = ocean();
    wall(s);
    lift(s);
    s.flipStamp();
    s.turnStamp();
    expect([s.placedShape?.w, s.placedShape?.h, s.placedShape?.d]).toEqual([1, 2, 3]);
    s.stampObject(ground(40.5, 40.5));
    expect([39, 40, 41].map((z) => s.grid.get(40, 2, z))).toEqual([BRICK, BRICK, GLASS]);
    expect(s.grid.get(21, 2, 20)).toBe(AIR);
  });

  it('cancel, a tool switch and an undo end the carry and change nothing', () => {
    const s = ocean();
    s.stampObject(ground(5.5, 5.5)); // nothing carried: nothing happens
    wall(s);
    const before = s.grid.rawData().slice();
    lift(s);
    s.cancelCapture();
    expect(s.carrying).toBeNull();
    lift(s);
    s.tool = 'add';
    s.tool = 'move';
    expect(s.carrying).toBeNull();
    expect(s.stampObject(ground(40.5, 40.5))).toBe(0);
    expect(same(s.grid.rawData(), before)).toBe(true);

    lift(s);
    s.stampObject(ground(40.5, 40.5));
    s.startBox(ground(38.5, 38.5));
    s.dragBox(...down(42.5, 42.5));
    s.finishCapture();
    expect(s.carrying).not.toBeNull();
    s.undo();
    expect(s.carrying).toBeNull();
    expect(s.stampObject(ground(60.5, 60.5))).toBe(0);
    expect(same(s.grid.rawData(), before)).toBe(true);
  });

  it('an empty rectangle says so and stays ready', () => {
    const s = ocean();
    expect(lift(s)).toEqual({ ok: false, error: 'Nothing solid in that rectangle.' });
    expect(s.carrying).toBeNull();
    expect(s.capturingObject).toBe(true);
  });

  it('leaves the object picked in the Objects tool alone', () => {
    const s = ocean();
    const picked = { id: 'o', name: 'O', w: 1, h: 1, d: 1, voxels: new Uint8Array([WOOD]) };
    s.tool = 'objects';
    s.stampShape = picked;
    s.tool = 'move';
    expect(s.placedShape).toBeNull();
    expect(s.stampObject(ground(40.5, 40.5))).toBe(0);
    s.turnStamp();
    s.tool = 'objects';
    expect(s.stampShape).toBe(picked);
    expect(s.placedShape).toBe(picked);
  });
});

describe('Move tool on a side view map', () => {
  /** A pointer ray straight at the picture. */
  const at = (x: number, y: number) => [{ x, y, z: 50 }, { x: 0, y: 0, z: -1 }] as const;
  const side = () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'ocean', view: 'side' });
    s.tool = 'move';
    // 3 wide, 2 high in the sky, glass at its low corner, with a block of wood right above
    for (let x = 60; x <= 62; x++) for (const y of [50, 51]) s.grid.set(x, y, 0, BRICK);
    s.grid.set(60, 50, 0, GLASS);
    s.grid.set(61, 52, 0, WOOD);
    s.startBox(s.planeHit(...at(58.5, 49.5))!);
    s.dragBox(...at(64.5, 51.5));
    return s;
  };

  it('moves only what is inside the rectangle, the full depth of the map', () => {
    const s = side();
    const before = s.grid.rawData().slice();
    expect(s.finishCapture()?.ok).toBe(true);
    s.flipStamp();
    expect(s.stampObject(s.planeHit(...at(80.5, 55.5))!)).toBeGreaterThan(0);
    for (let z = 0; z < s.grid.sizeZ; z++) {
      expect([79, 80, 81].map((x) => s.grid.get(x, 55, z))).toEqual([BRICK, BRICK, GLASS]);
      expect([60, 61, 62].map((x) => s.grid.get(x, 51, z))).toEqual([AIR, AIR, AIR]);
      expect(s.grid.get(61, 52, z)).toBe(WOOD);
    }
    s.undo();
    expect(same(s.grid.rawData(), before)).toBe(true);
  });

  it('does not turn: a quarter turn would lose all but one column', () => {
    const s = side();
    s.finishCapture();
    s.turnStamp();
    expect([s.placedShape?.w, s.placedShape?.h, s.placedShape?.d]).toEqual([3, 2, s.grid.sizeZ]);
  });
});
