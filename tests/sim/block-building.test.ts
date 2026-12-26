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
  VoxelMaterial.ICE,
  VoxelMaterial.OIL,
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
    expect(new Set(BUILDING).size).toBe(7);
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
    for (const m of [VoxelMaterial.BRICK, VoxelMaterial.WOOD, VoxelMaterial.STEEL, VoxelMaterial.ICE, VoxelMaterial.OIL]) {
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

const UP = { x: 0, y: 1, z: 0 };
const LOOK = { x: 0, y: -1, z: 0 };

/** One click on a surface, the way the editor applies it. */
const click = (s: EditorSession, point: { x: number; y: number; z: number }, normal = UP) => {
  s.beginStroke();
  s.applyDab(s.brushCenter(point, normal), normal, LOOK, true);
  s.commitStroke();
};

/** Every cell holding `mat`, as inclusive per-axis bounds and a count. */
const cellsOf = (s: EditorSession, mat: VoxelMaterial) => {
  const { sizeX, sizeZ } = s.grid;
  const data = s.grid.rawData();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let count = 0;
  for (let i = 0; i < data.length; i++) {
    if (data[i] !== mat) continue;
    const c = [i % sizeX, Math.floor(i / (sizeX * sizeZ)), Math.floor(i / sizeX) % sizeZ];
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], c[a]);
      max[a] = Math.max(max[a], c[a]);
    }
    count++;
  }
  return { count, min, max };
};

const brush = (size: number, tool: 'add' | 'carve' | 'paint' = 'add', shape: 'cube' | 'sphere' = 'cube') => {
  const s = ocean();
  s.tool = tool;
  s.shape = shape;
  s.material = VoxelMaterial.BRICK;
  s.radius = size / 2;
  return s;
};

describe('brush sizes counted in blocks', () => {
  it.each([1, 2, 3, 6])('cube Add of size %i places exactly that many cubed, flush on the floor', (n) => {
    const s = brush(n);
    click(s, { x: 64.3, y: 2, z: 64.7 });
    const c = cellsOf(s, VoxelMaterial.BRICK);
    expect(c.count).toBe(n ** 3);
    expect(c.min[1]).toBe(2);
    expect(c.max[1]).toBe(n + 1);
    expect(c.max[0] - c.min[0]).toBe(n - 1);
    expect(c.max[2] - c.min[2]).toBe(n - 1);
  });

  it.each([
    ['-x', { x: -1, y: 0, z: 0 }, 0],
    ['-z', { x: 0, y: 0, z: -1 }, 2],
  ])('an even cube on a %s face sits flush against it', (_name, normal, axis) => {
    const s = brush(4);
    s.grid.set(64, 10, 64, VoxelMaterial.ROCK);
    const point = { x: 64.5, y: 10.5, z: 64.5 };
    point[axis === 0 ? 'x' : 'z'] = 64;
    click(s, point, normal);
    const c = cellsOf(s, VoxelMaterial.BRICK);
    expect(c.count).toBe(64);
    expect(c.max[axis]).toBe(63);
    expect(c.min[axis]).toBe(60);
  });

  it('cube Carve goes straight in from the clicked face', () => {
    const s = brush(3, 'carve');
    for (let x = 58; x < 71; x++)
      for (let y = 2; y < 10; y++) for (let z = 58; z < 71; z++) s.grid.set(x, y, z, VoxelMaterial.ROCK);
    const before = cellsOf(s, VoxelMaterial.ROCK).count;
    click(s, { x: 64.5, y: 10, z: 64.5 });
    expect(before - cellsOf(s, VoxelMaterial.ROCK).count).toBe(27);
    for (const y of [9, 8, 7]) expect(s.grid.get(64, y, 64)).toBe(VoxelMaterial.AIR);
    expect(s.grid.get(64, 6, 64)).toBe(VoxelMaterial.ROCK);
  });

  it.each(['cube', 'sphere'] as const)('Paint at size 1 changes exactly one block (%s)', (shape) => {
    const s = brush(1, 'paint', shape);
    click(s, { x: 64.3, y: 2, z: 64.7 });
    expect(cellsOf(s, VoxelMaterial.BRICK)).toEqual({ count: 1, min: [64, 1, 64], max: [64, 1, 64] });
  });
});

describe('cube drags stay on the first plane', () => {
  const locked = () => {
    const s = brush(2);
    s.beginStroke();
    s.lockStrokePlane({ point: { x: 64.5, y: 2, z: 64.5 }, normal: UP });
    return s;
  };

  it('returns hits on the plane of the first click until the stroke ends', () => {
    const s = locked();
    expect(s.strokePlaneLocked).toBe(true);
    const down = { x: 0, y: -1, z: 0 };
    expect(s.strokePlaneHit({ x: 70.5, y: 30, z: 70.5 }, down)).toEqual({
      point: { x: 70.5, y: 2, z: 70.5 },
      normal: UP,
      voxel: { x: 70, y: 1, z: 70 },
    });
    expect(s.strokePlaneHit({ x: 70.5, y: 30, z: 70.5 }, { x: 1, y: 0, z: 0 })).toBeNull();
    expect(s.strokePlaneHit({ x: 70.5, y: 30, z: 70.5 }, UP)).toBeNull();
    s.commitStroke();
    expect(s.strokePlaneLocked).toBe(false);
  });

  it('ignores a plane hit beyond the reach given (Fly view)', () => {
    const s = locked();
    const down = { x: 0, y: -1, z: 0 };
    expect(s.strokePlaneHit({ x: 70.5, y: 30, z: 70.5 }, down, 27)).toBeNull();
    expect(s.strokePlaneHit({ x: 70.5, y: 30, z: 70.5 }, down, 29)?.point.y).toBe(2);
    // The direction need not be a unit vector
    expect(s.strokePlaneHit({ x: 70.5, y: 30, z: 70.5 }, { x: 0, y: -10, z: 0 }, 29)?.point.y).toBe(2);
  });

  it('lays one flat layer even when the pointer crosses the blocks just placed', () => {
    const s = locked();
    const first = { x: 64.5, y: 2, z: 64.5 };
    s.applyDab(s.brushCenter(first, UP), UP, LOOK, true);
    // A slanted ray that goes through the new blocks still lands on the floor plane
    const hit = s.strokePlaneHit({ x: 58.5, y: 14, z: 64.5 }, { x: 0.5, y: -1, z: 0 })!;
    expect(hit.point.y).toBe(2);
    s.applyDab(s.brushCenter(hit.point, hit.normal), hit.normal, LOOK, false);
    s.commitStroke();
    const c = cellsOf(s, VoxelMaterial.BRICK);
    expect([c.min[1], c.max[1]]).toEqual([2, 3]);
  });

  it.each([
    ['sphere', 'add'],
    ['cube', 'paint'],
  ] as const)('does not lock for %s %s', (shape, tool) => {
    const s = brush(4, tool, shape);
    s.beginStroke();
    s.lockStrokePlane({ point: { x: 64.5, y: 2, z: 64.5 }, normal: UP });
    expect(s.strokePlaneLocked).toBe(false);
  });
});

describe('box tool', () => {
  const DOWN = { x: 0, y: -1, z: 0 };
  /** Drags a box on the sand floor between two cells, pointer straight above each. */
  const box = (s: EditorSession, ax: number, az: number, bx: number, bz: number) => {
    s.startBox({ point: { x: ax + 0.5, y: 2, z: az + 0.5 }, normal: UP });
    s.dragBox({ x: bx + 0.5, y: 60, z: bz + 0.5 }, DOWN);
  };
  const boxSession = (height = 5, hollow = false) => {
    const s = ocean();
    s.tool = 'box';
    s.material = VoxelMaterial.BRICK;
    s.boxHeight = height;
    s.boxHollow = hollow;
    return s;
  };

  it('fills a solid box, dragged in either direction', () => {
    for (const [ax, az, bx, bz] of [[20, 30, 23, 32], [23, 32, 20, 30]]) {
      const s = boxSession();
      box(s, ax, az, bx, bz);
      expect(s.boxPreview).toEqual({ min: { x: 20, y: 2, z: 30 }, max: { x: 23, y: 6, z: 32 } });
      expect(s.finishBox()).toBe(60);
      expect(cellsOf(s, VoxelMaterial.BRICK)).toEqual({ count: 60, min: [20, 2, 30], max: [23, 6, 32] });
      expect(s.boxDragging).toBe(false);
    }
  });

  it('from up close, looking level reaches no further than `reach`', () => {
    const s = boxSession();
    s.startBox({ point: { x: 40.5, y: 2, z: 40.5 }, normal: UP });
    s.dragBox({ x: 30.5, y: 4, z: 40.5 }, { x: 1, y: -0.001, z: 0 }, 20);
    expect(s.boxPreview).toMatchObject({ min: { x: 40, z: 40 }, max: { x: 50, z: 40 } });
  });

  it('hollow makes four walls with no floor or roof', () => {
    const s = boxSession(3, true);
    box(s, 20, 30, 24, 34);
    expect(s.finishBox()).toBe(48);
    expect(s.grid.get(22, 2, 32)).toBe(VoxelMaterial.AIR);
    expect(s.grid.get(20, 4, 32)).toBe(VoxelMaterial.BRICK);
    const thin = boxSession(3, true);
    box(thin, 20, 30, 21, 35);
    expect(thin.finishBox()).toBe(36);
  });

  it('cuts off what is past the edge, without adding a wall there', () => {
    const s = boxSession(3, true);
    box(s, 4, 30, -6, 34);
    expect(s.finishBox()).toBeGreaterThan(0);
    const c = cellsOf(s, VoxelMaterial.BRICK);
    expect([c.min[0], c.max[0]]).toEqual([1, 4]);
    expect(s.grid.get(1, 3, 32)).toBe(VoxelMaterial.AIR);

    const high = boxSession(40);
    high.startBox({ point: { x: 40.5, y: 60, z: 40.5 }, normal: UP });
    high.finishBox();
    expect(cellsOf(high, VoxelMaterial.BRICK).max[1]).toBe(high.grid.sizeY - 3);
  });

  it('replaces blocks with the chosen material only, and never bedrock', () => {
    const s = boxSession(2);
    s.material = VoxelMaterial.GRASS;
    s.startBox({ point: { x: 20.5, y: 1, z: 30.5 }, normal: { x: 0, y: -1, z: 0 } });
    s.finishBox();
    expect(s.grid.get(20, 0, 30)).toBe(VoxelMaterial.BEDROCK);
    expect(s.grid.get(20, 1, 30)).toBe(VoxelMaterial.GRASS);
  });

  it('is one undo step, even over the whole map', () => {
    const s = boxSession(40);
    const before = s.grid.rawData().slice();
    const undos = s.history.undoCount;
    box(s, 0, 0, 127, 127);
    expect(s.finishBox()).toBe(126 * 126 * 40);
    expect(s.history.undoCount).toBe(undos + 1);
    s.undo();
    // Buffer.compare: toEqual takes a minute on a whole grid
    expect(Buffer.compare(s.grid.rawData(), before)).toBe(0);
    s.redo();
    expect(cellsOf(s, VoxelMaterial.BRICK).count).toBe(126 * 126 * 40);
  });

  it('previews the column it would start with, and none outside the editable area', () => {
    const s = boxSession();
    const at = (x: number, z: number, normal = UP) => s.boxHover({ point: { x, y: 2, z }, normal });
    s.boxHeight = 8;
    expect(at(20.5, 30.5)).toEqual({ min: { x: 20, y: 2, z: 30 }, max: { x: 20, y: 9, z: 30 } });
    expect(at(0.5, 30.5)).toBeNull(); // the map's outer column
    expect(at(128, 30.5, { x: 1, y: 0, z: 0 })).toBeNull(); // past the far edge
    expect(s.boxDragging).toBe(false);
  });

  it('keeps the last corner when the pointer ray misses the level', () => {
    const s = boxSession(1);
    box(s, 20, 30, 24, 34);
    s.dragBox({ x: 90, y: 60, z: 90 }, { x: 1, y: 0, z: 0 });
    s.dragBox({ x: 90, y: 60, z: 90 }, UP);
    expect(s.boxPreview?.max).toEqual({ x: 24, y: 2, z: 34 });
  });

  it.each(['undo', 'redo'] as const)('is dropped by %s, writing nothing on release', (step) => {
    const s = boxSession(1);
    box(s, 50, 50, 52, 52);
    s.finishBox();
    if (step === 'redo') s.undo();
    box(s, 20, 30, 24, 34);
    s[step]();
    expect(s.boxDragging).toBe(false);
    expect(s.finishBox()).toBe(0);
  });

  // A box begun on the side of a wall, pressed near the top of that block
  it.each([
    ['+x', 1, 0],
    ['-x', -1, 0],
    ['+z', 0, 1],
    ['-z', 0, -1],
  ])('never grows back into the %s face it started on', (_face, nx, nz) => {
    const s = boxSession(3);
    const press = { x: nx ? 60 : 64.5, y: 5.9, z: nz ? 60 : 64.5 };
    const eye = { x: press.x + 30 * nx, y: press.y + 24, z: press.z + 30 * nz };
    const aim = (x: number, y: number, z: number) => s.dragBox(eye, { x: x - eye.x, y: y - eye.y, z: z - eye.z });
    s.startBox({ point: press, normal: { x: nx, y: 0, z: nz } });
    const first = s.boxPreview!;
    aim(press.x, press.y, press.z); // the pointer has not moved
    expect(s.boxPreview).toEqual(first);
    aim(press.x, 9, press.z); // drifting up the wall
    expect(s.boxPreview).toEqual(first);
    // Out from the face and along it, at the pressed height
    aim(press.x + 3.5 * nx + 6 * Math.abs(nz), press.y, press.z + 3.5 * nz + 6 * Math.abs(nx));
    const out = s.boxPreview!;
    expect([out.max.x - out.min.x, out.max.z - out.min.z]).toEqual(nx ? [3, 6] : [6, 3]);
    expect([Math.min(first.min.x, out.min.x), Math.min(first.min.z, out.min.z)]).toEqual(
      [nx < 0 ? out.min.x : first.min.x, nz < 0 ? out.min.z : first.min.z],
    );
  });

  it('shows the cursor the size a dab really covers', () => {
    const s = brush(1);
    s.tool = 'flatten';
    expect(s.dabRadius).toBe(1);
    s.tool = 'raise';
    expect(s.dabRadius).toBe(1);
    s.tool = 'paint';
    expect(s.dabRadius).toBe(0.5);
  });

  it('is dropped by cancel or by switching tool, writing nothing', () => {
    const drop = [(s: EditorSession) => s.cancelBox(), (s: EditorSession) => s.setTool('add')];
    for (const stop of drop) {
      const s = boxSession();
      const before = s.grid.rawData().slice();
      box(s, 20, 30, 24, 34);
      stop(s);
      expect(s.boxPreview).toBeNull();
      expect(s.finishBox()).toBe(0);
      expect(Buffer.compare(s.grid.rawData(), before)).toBe(0);
    }
  });
});
