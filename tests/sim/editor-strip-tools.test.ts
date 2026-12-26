import { describe, it, expect } from 'vitest';
import type { EditorObject } from '../../src/sim/editor/EditorObject';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';

const { AIR, ROCK, BRICK, BEDROCK } = VoxelMaterial;
const ZERO = { x: 0, y: 0, z: 0 };
const AHEAD = { x: 0, y: 0, z: -1 };

const uneven = (s: EditorSession): number => {
  const g = s.grid;
  let n = 0;
  for (let y = 0; y < g.sizeY; y++)
    for (let z = 1; z < g.sizeZ; z++)
      for (let x = 0; x < g.sizeX; x++) if (g.get(x, y, z) !== g.get(x, y, 0)) n++;
  return n;
};

/** Sea only: bedrock at y = 0, sand at y = 1. */
const ocean = () => new EditorSession({ mapSize: 'small', biome: 'temperate', view: 'side', starter: 'ocean' });

const at = (x: number, y: number) => ({ x: x + 0.5, y: y + 0.5, z: 4 });
const hit = (x: number, y: number) => ({ point: at(x, y), normal: ZERO });
const rayAt = (x: number, y: number) => [{ x: x + 0.5, y: y + 0.5, z: 100 }, AHEAD] as const;

const solid = (s: EditorSession, x: number, y: number) => s.grid.get(x, y, 4) !== AIR;

const fill = (s: EditorSession, x0: number, x1: number, y0: number, y1: number, m = ROCK) => {
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) s.grid.set(x, y, 0, m);
};

/** A floor up to y = 10 and a roof at y = 20..22. */
const cave = () => {
  const s = ocean();
  fill(s, 40, 60, 2, 10);
  fill(s, 40, 60, 20, 22);
  return s;
};

const dab = (s: EditorSession, x: number, y: number) => {
  s.applyDab(s.brushCenter(at(x, y), ZERO), ZERO, AHEAD, true);
  s.commitStroke();
};

describe('drawing on a side view map', () => {
  it('reads the pointer on the middle plane, in empty sky too', () => {
    const s = ocean();
    const h = s.planeHit({ x: 50.5, y: 40.5, z: 100 }, AHEAD);
    expect(h).toEqual({ point: { x: 50.5, y: 40.5, z: 4 }, normal: ZERO, voxel: { x: 50, y: 40, z: 4 } });
    expect(s.planeHit({ x: -5, y: 40, z: 100 }, AHEAD)).toBeNull();
    expect(s.planeHit({ x: 50, y: 40, z: 100 }, { x: 1, y: 0, z: 0 })).toBeNull();
    // Seen at a slant it is the front face the eye lines up with, not the middle
    expect(s.planeHit({ x: 50.5, y: 40.5, z: 108 }, { x: 0.1, y: 0, z: -1 })!.point.x).toBeCloseTo(60.5);
    s.radius = 3;
    dab(s, 50, 40);
    expect([solid(s, 50, 40), uneven(s)]).toEqual([true, 0]);
  });

  it('a single block and a cube sit on the pointer', () => {
    const s = ocean();
    s.radius = 0.5;
    dab(s, 50, 40);
    expect([solid(s, 50, 40), solid(s, 51, 40), solid(s, 50, 41), uneven(s)]).toEqual([true, false, false, 0]);
    s.shape = 'cube';
    s.radius = 1.5;
    dab(s, 80, 40);
    const cells: string[] = [];
    for (let x = 76; x <= 84; x++) for (let y = 36; y <= 44; y++) if (solid(s, x, y)) cells.push(`${x},${y}`);
    expect(cells).toEqual(['79,39', '79,40', '79,41', '80,39', '80,40', '80,41', '81,39', '81,40', '81,41']);
  });

  it('raise works on a cave floor and leaves the roof', () => {
    const s = cave();
    s.tool = 'raise';
    s.radius = 2;
    dab(s, 50, 14);
    expect([solid(s, 50, 11), solid(s, 50, 12)]).toEqual([true, false]);
    expect([solid(s, 50, 19), solid(s, 50, 22), solid(s, 50, 23), uneven(s)]).toEqual([false, true, false, 0]);
  });

  it('lower and smooth work on a cave floor and leave the roof', () => {
    const s = cave();
    s.radius = 4;
    s.tool = 'lower';
    dab(s, 50, 14);
    expect([solid(s, 50, 10), solid(s, 50, 9), solid(s, 50, 20)]).toEqual([false, true, true]);
    fill(s, 49, 51, 10, 15);
    s.tool = 'smooth';
    dab(s, 50, 17);
    expect([solid(s, 50, 15), solid(s, 50, 20), solid(s, 50, 22), uneven(s)]).toEqual([false, true, true, 0]);
  });

  it('flatten removes only what stands on the ground, and fills up to it', () => {
    const s = cave();
    fill(s, 48, 52, 11, 13);
    s.tool = 'flatten';
    s.radius = 6;
    dab(s, 50, 10);
    expect([solid(s, 50, 11), solid(s, 50, 13), solid(s, 50, 10)]).toEqual([false, false, true]);
    expect([solid(s, 50, 20), solid(s, 50, 22)]).toEqual([true, true]);
    dab(s, 50, 12);
    expect([solid(s, 50, 12), solid(s, 50, 13), solid(s, 50, 20), uneven(s)]).toEqual([true, false, true, 0]);
  });

  it('box is a rectangle in the picture, and hollow is its outline', () => {
    const s = ocean();
    s.tool = 'box';
    const draw = () => {
      s.startBox(hit(50, 30));
      s.dragBox(...rayAt(55, 34));
      expect(s.boxPreview).toEqual({ min: { x: 50, y: 30, z: 0 }, max: { x: 55, y: 34, z: 7 } });
      return s.finishBox();
    };
    expect(draw()).toBe(30);
    expect([solid(s, 50, 30), solid(s, 53, 32), solid(s, 56, 30), solid(s, 50, 35), uneven(s)]).toEqual([true, true, false, false, 0]);
    s.undo();
    expect(solid(s, 53, 32)).toBe(false);
    s.boxHollow = true;
    draw();
    expect([solid(s, 50, 32), solid(s, 53, 30), solid(s, 53, 34), solid(s, 53, 32), uneven(s)]).toEqual([true, true, true, false, 0]);
  });

  it('capture saves exactly the rectangle', () => {
    const s = ocean();
    fill(s, 50, 52, 30, 31, BRICK);
    fill(s, 50, 52, 40, 40, BRICK);
    s.tool = 'objects';
    s.startObjectCapture();
    s.startBox(hit(49, 29));
    s.dragBox(...rayAt(53, 33));
    const res = s.finishCapture();
    if (!res?.ok) throw new Error('no capture');
    expect([res.shape.w, res.shape.h, res.shape.d]).toEqual([3, 2, 8]);
  });

  it('a stamp is pressed flat and undoes cleanly', () => {
    const s = ocean();
    const object: EditorObject = { id: 'o', name: 'O', w: 1, h: 2, d: 2, voxels: new Uint8Array([ROCK, BRICK, ROCK, AIR]) };
    s.tool = 'objects';
    s.stampShape = object;
    const flat = s.placedShape!;
    expect([flat.w, flat.h, flat.d]).toEqual([1, 2, 8]);
    expect(s.placedShape).toBe(flat);
    const before = s.grid.rawData().slice();
    s.stampObject(hit(50, 30));
    expect([s.grid.get(50, 30, 0), s.grid.get(50, 31, 7), uneven(s)]).toEqual([BRICK, ROCK, 0]);
    s.undo();
    expect(s.grid.rawData()).toEqual(before);
  });

  it('a spawn pin clicked in the sky lands on the ground below', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', view: 'side' });
    s.tool = 'spawn';
    const placed = s.placeOrToggleSpawn(at(96, 40), ZERO);
    expect(placed).toMatchObject({ action: 'placed', pin: { x: 96.5, y: 13, z: 4.5 } });
    expect(s.placeOrToggleSpawn(at(96, 30), ZERO).action).toBe('removed');
    expect(s.placeOrToggleSpawn(at(3, 30), ZERO)).toMatchObject({ action: 'rejected', reason: expect.stringMatching(/underwater/) });
  });

  it('every tool stays even at the ends, in the sky and in the sea', () => {
    const s = ocean();
    const { sizeX, sizeY } = s.grid;
    const corners = [
      [0, 0],
      [sizeX - 1, 0],
      [0, sizeY - 1],
      [sizeX - 1, sizeY - 1],
    ];
    s.radius = 3;
    for (const tool of ['add', 'carve', 'paint', 'raise', 'lower', 'smooth', 'flatten'] as const) {
      s.tool = tool;
      for (const [x, y] of corners) dab(s, x, y);
    }
    s.tool = 'box';
    s.startBox(hit(0, 0));
    s.dragBox(...rayAt(sizeX - 1, sizeY - 1));
    s.finishBox();
    s.tool = 'objects';
    s.stampShape = { id: 'o', name: 'O', w: 5, h: 5, d: 5, voxels: new Uint8Array(125).fill(BRICK) };
    for (const [x, y] of corners) s.stampObject(hit(x, y));
    expect(uneven(s)).toBe(0);
    for (let x = 0; x < sizeX; x++) expect(s.grid.get(x, 0, 4)).toBe(BEDROCK);
  });
});

describe('brush strokes on a side view map undo cleanly', () => {
  it('add, carve and paint, with every shape, leave the map as it was', () => {
    for (const tool of ['add', 'carve', 'paint'] as const) {
      for (const shape of ['sphere', 'cube', 'cylinder'] as const) {
        const s = cave();
        const before = Uint8Array.from(s.grid.rawData());
        Object.assign(s, { tool, shape, radius: 3, material: tool === 'paint' ? BRICK : VoxelMaterial.GRASS });
        // a dragged stroke on the floor's surface, so buried grass is cleaned too
        for (let x = 45; x <= 50; x++) s.applyDab(s.brushCenter(at(x, 11), ZERO), ZERO, AHEAD, x === 45);
        s.commitStroke();
        expect(uneven(s)).toBe(0);
        s.undo();
        expect([tool, shape, s.grid.rawData().filter((v, i) => v !== before[i]).length]).toEqual([tool, shape, 0]);
      }
    }
  });

  it('a round brush is as wide on the pointer row as its size says', () => {
    const s = ocean();
    s.radius = 3;
    dab(s, 50, 40);
    let across = 0;
    for (let x = 40; x <= 60; x++) if (solid(s, x, 40)) across++;
    expect(across).toBe(7);
  });
});
