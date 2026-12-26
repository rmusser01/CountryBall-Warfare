import { describe, it, expect } from 'vitest';
import type { EditorObject } from '../../src/sim/editor/EditorObject';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';

/** Blank Ocean: bedrock at y = 0, sand at y = 1, air above; the sand's top face is y = 2. */
const ocean = () => {
  const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'ocean' });
  s.tool = 'objects';
  return s;
};

const ground = (x: number, z: number, y = 2) => ({ point: { x, y, z }, normal: { x: 0, y: 1, z: 0 } });
const down = (x: number, z: number) => [{ x, y: 50, z }, { x: 0, y: -1, z: 0 }] as const;

const shape = (w: number, h: number, d: number, fill = VoxelMaterial.BRICK): EditorObject => ({
  id: 'o',
  name: 'O',
  w,
  h,
  d,
  voxels: new Uint8Array(w * h * d).fill(fill),
});

/** A 3 × 4 × 3 hut with a hollow middle at x 20..22, y 2..5, z 20..22. */
const hut = (s: EditorSession) => {
  for (let y = 2; y <= 5; y++) {
    for (let z = 20; z <= 22; z++) {
      for (let x = 20; x <= 22; x++) {
        if (x !== 21 || z !== 21 || y === 5) s.grid.set(x, y, z, VoxelMaterial.BRICK);
      }
    }
  }
};

const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

describe('capturing an object', () => {
  it('a capture drag returns the shape and fills nothing', () => {
    const s = ocean();
    hut(s);
    const before = s.grid.rawData().slice();
    s.startObjectCapture();
    expect(s.capturingObject).toBe(true);
    s.startBox(ground(18.5, 18.5));
    s.dragBox(...down(24.5, 24.5));
    expect(s.boxPreview).toEqual({ min: { x: 18, y: 2, z: 18 }, max: { x: 24, y: 5, z: 24 } });
    expect(s.finishBox()).toBe(0);
    const res = s.finishCapture();
    expect(res?.ok).toBe(true);
    if (!res?.ok) return;
    expect([res.shape.w, res.shape.h, res.shape.d]).toEqual([3, 4, 3]);
    expect(same(s.grid.rawData(), before)).toBe(true);
    expect(s.capturingObject).toBe(false);
    expect(s.boxDragging).toBe(false);
  });

  it('a drag started on the side face of a building still covers it', () => {
    const s = ocean();
    hut(s);
    s.startObjectCapture();
    s.startBox({ point: { x: 20, y: 2.5, z: 20.5 }, normal: { x: -1, y: 0, z: 0 } });
    s.dragBox(...down(24.5, 22.5));
    const res = s.finishCapture();
    expect(res?.ok && [res.shape.w, res.shape.h, res.shape.d]).toEqual([3, 4, 3]);
  });

  it('a very wide drag previews one layer only', () => {
    const s = ocean();
    hut(s);
    s.startObjectCapture();
    s.startBox(ground(2.5, 2.5));
    s.dragBox(...down(100.5, 24.5));
    expect(s.boxPreview?.max.y).toBe(2);
  });

  it('a tool switch or undo mid-capture captures nothing', () => {
    const s = ocean();
    hut(s);
    s.startObjectCapture();
    s.startBox(ground(18.5, 18.5));
    s.undo();
    expect(s.finishCapture()).toBeNull();
    expect(s.capturingObject).toBe(true);
    s.startBox(ground(18.5, 18.5));
    s.tool = 'add';
    expect(s.capturingObject).toBe(false);
    expect(s.finishCapture()).toBeNull();
  });

  it('cancelling disarms, and arming drops the picked object', () => {
    const s = ocean();
    s.stampShape = shape(1, 1, 1);
    s.startObjectCapture();
    expect(s.stampShape).toBeNull();
    s.cancelCapture();
    expect(s.capturingObject).toBe(false);
  });
});

describe('stamping an object', () => {
  it('stamp centres on the pointed block and sits on it', () => {
    const s = ocean();
    s.stampShape = shape(3, 2, 3);
    expect(s.stampOrigin(ground(20.5, 20.5))).toEqual({ x: 19, y: 2, z: 19 });
    expect(s.stampObject(ground(20.5, 20.5))).toBe(18);
    expect(s.grid.get(19, 2, 19)).toBe(VoxelMaterial.BRICK);
    expect(s.grid.get(21, 3, 21)).toBe(VoxelMaterial.BRICK);
    expect(s.grid.get(22, 2, 20)).toBe(VoxelMaterial.AIR);
    expect(s.grid.get(20, 4, 20)).toBe(VoxelMaterial.AIR);
  });

  it('empty cells never dig and bedrock is never replaced', () => {
    const s = ocean();
    s.grid.set(20, 2, 20, VoxelMaterial.ROCK);
    s.grid.set(21, 2, 20, VoxelMaterial.BEDROCK);
    const ring = shape(3, 1, 3);
    ring.voxels[4] = VoxelMaterial.AIR;
    s.stampShape = ring;
    s.stampObject(ground(20.5, 20.5));
    expect(s.grid.get(20, 2, 20)).toBe(VoxelMaterial.ROCK);
    expect(s.grid.get(21, 2, 20)).toBe(VoxelMaterial.BEDROCK);
    expect(s.grid.get(19, 2, 20)).toBe(VoxelMaterial.BRICK);
  });

  it('one undo removes a whole stamp, redo restores it', () => {
    const s = ocean();
    const before = s.grid.rawData().slice();
    s.stampShape = shape(3, 2, 3);
    s.stampObject(ground(20.5, 20.5));
    const after = s.grid.rawData().slice();
    s.undo();
    expect(same(s.grid.rawData(), before)).toBe(true);
    s.redo();
    expect(same(s.grid.rawData(), after)).toBe(true);
    expect(s.dirty).toBe(true);
  });

  it('a stamp at the map edge or under the ceiling is cut, not wrapped', () => {
    const s = ocean();
    s.stampShape = shape(3, 2, 3);
    expect(s.stampObject(ground(1.5, 1.5))).toBe(8);
    expect(s.grid.get(0, 2, 1)).toBe(VoxelMaterial.AIR);
    expect(s.stampObject(ground(126.5, 126.5))).toBe(8);
    expect(s.grid.get(127, 2, 126)).toBe(VoxelMaterial.AIR);
    expect(s.stampObject(ground(60.5, 60.5, 61))).toBe(9);
    expect(s.grid.get(60, 62, 60)).toBe(VoxelMaterial.AIR);
  });

  it('nothing to place leaves no undo step', () => {
    const s = ocean();
    expect(s.stampObject(ground(20.5, 20.5))).toBe(0);
    s.stampShape = shape(1, 1, 1);
    expect(s.stampObject(ground(20.5, 20.5, 63))).toBe(0);
    expect(s.history.canUndo).toBe(false);
  });

  it('turn and flip change the picked object', () => {
    const s = ocean();
    s.turnStamp();
    s.flipStamp();
    expect(s.stampShape).toBeNull();
    const row = shape(3, 1, 1);
    row.voxels[0] = VoxelMaterial.STEEL;
    s.stampShape = row;
    s.flipStamp();
    expect(s.stampShape.voxels[2]).toBe(VoxelMaterial.STEEL);
    s.turnStamp();
    expect([s.stampShape.w, s.stampShape.d]).toEqual([1, 3]);
    expect(s.stampShape.id).toBe('o');
  });

  it('a brush dab with the objects tool changes nothing', () => {
    const s = ocean();
    const before = s.grid.rawData().slice();
    expect(s.applyDab({ x: 20, y: 2, z: 20 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, true)).toBe(0);
    expect(same(s.grid.rawData(), before)).toBe(true);
  });
});

describe('stampOverlaps', () => {
  const { ROCK, GRASS, DIRT, SAND } = VoxelMaterial;
  const column = (s: EditorSession, x: number, blocks: VoxelMaterial[]) => blocks.forEach((m, i) => s.grid.set(x, 2 + i, 40, m));

  it('warns over a building or a rock wall, not over plain ground', () => {
    const s = ocean();
    s.stampShape = shape(3, 4, 3);
    expect(s.stampOverlaps(ground(30.5, 30.5))).toBe(false);
    expect(s.stampObject(ground(30.5, 30.5))).toBeGreaterThan(0);
    expect(s.stampOverlaps(ground(32.5, 30.5))).toBe(true);
    expect(s.stampOverlaps(ground(33.5, 30.5))).toBe(false); // side by side
    expect(s.stampOverlaps(ground(30.5, 30.5, 6))).toBe(false); // on its roof

    column(s, 50, [DIRT, DIRT, DIRT, GRASS]); // a slope beside the spot
    column(s, 60, [SAND, ROCK, ROCK, ROCK]); // the rock cap of a desert hill
    column(s, 70, [GRASS, ROCK, ROCK, ROCK, ROCK]); // a fort wall
    expect([50.5, 60.5, 70.5].map((x) => s.stampOverlaps(ground(x, 40.5)))).toEqual([false, false, true]);
  });

  it('does not count the old spot of what the Move tool carries', () => {
    const s = ocean();
    hut(s);
    s.tool = 'move';
    s.startBox(ground(18.5, 18.5));
    s.dragBox(...down(24.5, 24.5));
    s.finishCapture();
    expect(s.carrying).not.toBeNull();
    expect(s.stampOverlaps(ground(22.5, 21.5))).toBe(false);
  });
});

describe('ballsWithoutPin', () => {
  it('counts team pins first, then shares any-team pins out as a match does', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const y = s.grid.getSurfaceY(64, 64) + 1;
    const pins = (...teams: Array<number | null>) => {
      s.spawns = teams.map((teamIndex, i) => ({ id: `p${i}`, x: 50.5 + i * 3, y, z: 64.5, teamIndex }));
      return s.ballsWithoutPin([4, 4]);
    };
    expect(pins()).toEqual([4, 4]);
    expect(pins(0, 0, 0, 0, 1, 1, 1)).toEqual([0, 1]);
    expect(pins(0, 0, 0, 0, 0, 1)).toEqual([0, 3]); // a fifth pin helps nobody else
    expect(pins(0, 0, null, null, null)).toEqual([1, 2]);
    s.spawns = s.spawns.map((pin) => ({ ...pin, y: 1 }));
    expect(s.ballsWithoutPin([4, 4])).toEqual([4, 4]); // under water
  });
});
