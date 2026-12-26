import { describe, it, expect } from 'vitest';
import { FIXED_DT, UNIT_COLLISION_RADIUS as R, VoxelMaterial, type UnitState } from '../../src/sim/game/Types';
import { climbOut, FallingSand } from '../../src/sim/physics/FallingSand';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const M = VoxelMaterial;

/** Rock up to y = 9, 40 blocks each way. */
function ground(strip = false): VoxelGrid {
  const grid = new VoxelGrid(40, 40, strip ? 8 : 40, { strip });
  for (let y = 0; y < 10; y++) fill(grid, [0, 39], [y, y], [0, 39], M.ROCK);
  return grid;
}
function fill(grid: VoxelGrid, [x0, x1]: number[], [y0, y1]: number[], [z0, z1]: number[], mat: VoxelMaterial): void {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (grid.strip) grid.set(x, y, 0, mat);
    else for (let z = z0; z <= z1; z++) grid.set(x, y, z, mat);
  }
}
const amount = (grid: VoxelGrid, mat = M.SAND) => grid.rawData().reduce((n, m) => n + (m === mat ? 1 : 0), 0);
const ball = (x: number, y: number, z: number) =>
  ({ id: 'b', alive: true, pos: { x, y: y + R, z }, vel: { x: 0, y: 0, z: 0 }, grounded: true, settled: true, sleepTimer: 0, fallStartY: y }) as unknown as UnitState;

/** Steps until the sand rests; returns what it did to the balls, and how long it took. */
function rest(sand: FallingSand, units: UnitState[] = []) {
  const hurt: Array<[UnitState, number]> = [];
  let ticks = 0;
  do {
    for (const h of sand.step(FIXED_DT, units)) hurt.push([h.unit, h.damage]);
    ticks++;
  } while (!sand.quiet && ticks < 3000);
  expect(sand.quiet).toBe(true);
  return { hurt, seconds: ticks * FIXED_DT };
}
/** Whether any sand block could still drop, or slide down a slope steeper than one in one. */
function unstable(grid: VoxelGrid): string[] {
  const bad: string[] = [];
  const open = (x: number, y: number, z: number) => x >= 0 && x < grid.sizeX && z >= 0 && z < grid.sizeZ && y >= 0 && !grid.isSolid(x, y, z);
  for (let y = 1; y < grid.sizeY; y++) for (let z = 0; z < (grid.strip ? 1 : grid.sizeZ); z++) for (let x = 0; x < grid.sizeX; x++) {
    if (grid.get(x, y, z) !== M.SAND) continue;
    const dirs = grid.strip ? [[1, 0], [-1, 0]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    if (open(x, y - 1, z) || dirs.some(([dx, dz]) => open(x + dx, y, z + dz) && open(x + dx, y - 1, z + dz))) bad.push(`${x},${y},${z}`);
  }
  return bad;
}

for (const strip of [false, true]) {
  describe(`falling sand, ${strip ? 'Side View' : '3D'}`, () => {
    const Z = strip ? 0 : 15;

    it('leaves sand alone until a block next to it goes', () => {
      const grid = ground(strip);
      fill(grid, [10, 20], [20, 22], [10, 20], M.SAND); // hangs in the air
      const sand = new FallingSand(grid);
      expect(sand.quiet).toBe(true);
      grid.set(30, 9, Z, M.AIR); // far away
      const before = grid.rawData().slice();
      rest(sand);
      expect(grid.rawData()).toEqual(before);
    });

    it('drops straight down 20 blocks a second when its support goes, and none is lost', () => {
      const grid = ground(strip);
      fill(grid, [15, 15], [20, 20], [15, 15], M.WOOD);
      fill(grid, [15, 15], [21, 22], [15, 15], M.SAND);
      const before = amount(grid);
      const sand = new FallingSand(grid);
      grid.set(15, 20, Z, M.AIR);
      const { seconds } = rest(sand);
      expect(amount(grid)).toBe(before);
      expect(grid.get(15, 10, Z)).toBe(M.SAND);
      expect(grid.get(15, 21, Z)).toBe(M.AIR);
      expect(seconds).toBeGreaterThan(0.5);
      expect(seconds).toBeLessThan(0.75);
    });

    it('slides down into a crater until no slope is steeper than one in one', () => {
      const grid = ground(strip);
      fill(grid, [0, 39], [10, 24], [0, 39], M.SAND);
      const sand = new FallingSand(grid);
      grid.carveCrater({ x: 20.5, y: 25, z: strip ? grid.planeZ : 20.5 }, 6);
      const left = amount(grid);
      const crater = grid.rawData().slice();
      expect(unstable(grid).length).toBeGreaterThan(0);
      rest(sand);
      expect(unstable(grid)).toEqual([]);
      expect(amount(grid)).toBe(left);
      expect(grid.rawData().reduce((n, m, i) => n + (m === M.SAND && crater[i] === M.AIR ? 1 : 0), 0)).toBeGreaterThan(20); // its walls came down into it
    });

    it('fills a cave dug under it', () => {
      const grid = ground(strip);
      fill(grid, [0, 39], [10, 24], [0, 39], M.SAND);
      const sand = new FallingSand(grid);
      const at = { x: 20.5, y: 14, z: strip ? grid.planeZ : 20.5 };
      grid.carveCrater(at, 3);
      expect(grid.isSolid(at.x, at.y, at.z)).toBe(false);
      rest(sand);
      expect(grid.get(at.x, at.y, at.z)).toBe(M.SAND);
      expect(unstable(grid)).toEqual([]);
    });

    it('other blocks stay up, and sand stays inside the board', () => {
      const grid = ground(strip);
      fill(grid, [0, 5], [10, 20], [0, 5], M.SAND);
      fill(grid, [0, 5], [21, 21], [0, 5], M.DIRT);
      const sand = new FallingSand(grid);
      const before = amount(grid);
      grid.set(5, 10, strip ? 0 : 5, M.AIR);
      rest(sand);
      expect(amount(grid)).toBe(before - (strip ? 8 : 1));
      expect(amount(grid, M.DIRT)).toBe(strip ? 6 * 8 : 36);
    });

    it('leaves the sand of a building alone, and keeps out of its holes', () => {
      const grid = ground(strip);
      fill(grid, [14, 16], [10, 10], [14, 16], M.ROCK);
      fill(grid, [14, 16], [11, 11], [14, 16], M.SAND);
      fill(grid, [14, 16], [12, 12], [14, 16], M.SAND); // loose, on top
      grid.isBuilding = (x, y) => x >= 14 && x <= 16 && (y === 10 || y === 11);
      const sand = new FallingSand(grid);
      grid.set(15, 10, Z, M.AIR);
      grid.set(15, 11, Z, M.AIR);
      rest(sand);
      expect(grid.get(14, 11, Z)).toBe(M.SAND);
      expect([grid.isSolid(15, 10, Z), grid.isSolid(15, 11, Z)]).toEqual([false, false]);
    });

    it('lands on a ball, not in it, and hurts by its amount from a fall of 3 blocks', () => {
      const drop = (height: number, layers: number) => {
        const grid = ground(strip);
        const z = strip ? grid.planeZ : 20;
        const unit = ball(20, 10, z); // on the corner of four blocks: two across in each direction
        fill(grid, [10, 30], [11 + height, 11 + height], [10, 30], M.WOOD);
        fill(grid, [10, 30], [12 + height, 11 + height + layers], [10, 30], M.SAND);
        const sand = new FallingSand(grid);
        fill(grid, [10, 30], [11 + height, 11 + height], [10, 30], M.AIR);
        const { hurt } = rest(sand, [unit]);
        expect([grid.isSolid(19, 10, z), grid.isSolid(20, 11, z)]).toEqual([false, false]);
        expect(grid.get(20, 12, z)).toBe(M.SAND);
        return hurt.map(([u, damage]) => [u.id, damage]);
      };
      expect(drop(3, 2)).toEqual([['b', 8]]); // 2 layers, 4 blocks (Side View: 2 blocks that count double)
      expect(drop(3, 5)).toEqual([['b', 20]]);
      expect(drop(3, 12)).toEqual([['b', 35]]);
      expect(drop(2, 5)).toEqual([]);
    });

    it('an avalanche hurts too: sliding down counts as falling', () => {
      const grid = ground(strip);
      const z = strip ? grid.planeZ : 20;
      // a steep bank of sand behind a board, right beside the ball
      fill(grid, [22, 39], [10, 24], [0, 39], M.SAND);
      fill(grid, [21, 21], [10, 24], [0, 39], M.WOOD);
      const unit = ball(19.5, 10, z);
      const sand = new FallingSand(grid);
      fill(grid, [21, 21], [10, 24], [0, 39], M.AIR);
      const { hurt } = rest(sand, [unit]);
      expect(hurt).toHaveLength(1);
      expect(hurt[0][1]).toBeGreaterThan(3);
    });

    it('a slide that would run on and on stops after 3 seconds, and leaves nothing hanging', () => {
      const grid = new VoxelGrid(80, 128, strip ? 8 : 4, { strip });
      // a bank two blocks up for each block along: far too steep, but nothing has touched it yet
      for (let x = 0; x < 80; x++) fill(grid, [x, x], [0, Math.min(120, 2 * x)], [0, 3], M.SAND);
      const sand = new FallingSand(grid);
      grid.set(4, 7, 0, M.AIR);
      grid.set(4, 8, 0, M.AIR);
      const { seconds } = rest(sand);
      expect(seconds).toBeGreaterThan(3);
      expect(seconds).toBeLessThan(6);
      for (let x = 0; x < 80; x++) for (let y = 1; y < 128; y++) if (grid.isSolid(x, y, 0)) expect(grid.isSolid(x, y - 1, 0)).toBe(true);
    });

    it('its 3 seconds start again only when something other than sand goes', () => {
      const grid = new VoxelGrid(80, 128, strip ? 8 : 4, { strip });
      for (let x = 0; x < 80; x++) fill(grid, [x, x], [0, Math.min(120, 2 * x)], [0, 3], M.SAND);
      const sand = new FallingSand(grid);
      // a ball in a pocket at the foot of the bank, with sand leaning against it
      const unit = ball(30.5, 40, strip ? grid.planeZ : 1.5);
      fill(grid, [28, 32], [40, 64], [0, 3], M.AIR);
      rest(sand, [unit]);
      const left = unstable(grid).length;
      expect(left).toBeGreaterThan(10); // the 3 seconds are over, and much is still too steep
      const held = grid.rawData().slice();
      unit.pos = { x: 4.5, y: 125, z: unit.pos.z }; // the ball climbs out: whatever leant on it moves on
      for (let i = 0; i < 5; i++) sand.step(FIXED_DT, [unit]);
      expect(rest(sand, [unit]).seconds).toBeLessThan(2);
      expect(grid.rawData()).not.toEqual(held);
      const before = grid.rawData().slice();
      fill(grid, [28, 32], [40, 64], [0, 3], M.AIR); // a new hit
      expect(rest(sand, [unit]).seconds).toBeGreaterThan(1);
      expect(grid.rawData()).not.toEqual(before);
    });

    it('a column that drops in one piece changes only its two ends', () => {
      const grid = ground(strip);
      const z: [number, number] = strip ? [0, 0] : [15, 15];
      fill(grid, [15, 15], [20, 20], z, M.WOOD);
      fill(grid, [15, 15], [21, 35], z, M.SAND);
      const sand = new FallingSand(grid);
      grid.enableDeltaTracking();
      fill(grid, [15, 15], [20, 20], z, M.AIR);
      grid.drainVoxelDeltas();
      for (let i = 0; i < 3; i++) sand.step(FIXED_DT, []);
      expect(grid.get(15, 20, z[0])).toBe(M.SAND);
      expect(grid.get(15, 35, z[0])).toBe(M.AIR);
      expect(grid.drainVoxelDeltas().length / 2).toBe(2 * (strip ? 8 : 1));
    });

    it('a thick floating layer comes down within a few seconds', () => {
      const grid = ground(strip);
      fill(grid, [0, 39], [20, 34], [0, 39], M.SAND);
      const sand = new FallingSand(grid);
      fill(grid, [18, 21], [20, 23], [18, 21], M.AIR);
      expect(rest(sand).seconds).toBeLessThan(4);
      expect(grid.get(0, 10, 0)).toBe(M.SAND);
      expect(grid.get(39, 10, 0)).toBe(M.SAND);
    });

    it('falls on when the ball under it leaves', () => {
      const grid = ground(strip);
      const z = strip ? grid.planeZ : 20;
      const unit = ball(20, 10, z);
      fill(grid, [16, 23], [12, 12], [16, 23], M.WOOD);
      fill(grid, [16, 23], [13, 14], [16, 23], M.SAND);
      const sand = new FallingSand(grid);
      fill(grid, [16, 23], [12, 12], [16, 23], M.AIR);
      rest(sand, [unit]);
      expect(grid.isSolid(20, 11, z)).toBe(false);
      unit.pos.x = 35;
      for (let i = 0; i < 60; i++) sand.step(FIXED_DT, [unit]);
      expect(grid.get(20, 10, z)).toBe(M.SAND);
      expect(unstable(grid)).toEqual([]);
    });
  });

  describe(`a buried ball, ${strip ? 'Side View' : '3D'}`, () => {
    const bury = (roof: VoxelMaterial | null) => {
      const grid = ground(strip);
      const z = strip ? grid.planeZ : 20;
      const unit = ball(20, 10, z);
      fill(grid, [10, 30], [10, 15], [10, 30], M.SAND);
      if (roof) fill(grid, [10, 30], [15, 15], [10, 30], roof);
      fill(grid, [19, 20], [10, 11], [z - 1, z], M.AIR);
      return { grid, unit };
    };

    it('climbs out on top of the sand', () => {
      const { grid, unit } = bury(null);
      expect(climbOut(grid, unit)).toBe(true);
      expect(unit.pos.y).toBeCloseTo(16 + R);
      expect(climbOut(grid, unit)).toBe(false); // and is out
    });

    it('climbs out wherever it stood on its block when the sand came down', () => {
      for (const off of [0, 0.2, 0.5, 0.8]) {
        const grid = ground(strip);
        const unit = ball(20 + off, 10, strip ? grid.planeZ : 20 + off);
        fill(grid, [12, 28], [15, 15], [12, 28], M.WOOD);
        fill(grid, [12, 28], [16, 24], [12, 28], M.SAND);
        const sand = new FallingSand(grid);
        fill(grid, [12, 28], [15, 15], [12, 28], M.AIR);
        rest(sand, [unit]);
        expect([off, climbOut(grid, unit)]).toEqual([off, true]);
        expect(unit.pos.y).toBeGreaterThan(14);
      }
    });

    it('climbs out from an uneven floor too, where it rests between two block heights', () => {
      for (const up of [0, 0.1, 0.4, 0.6, 0.9]) {
        const grid = ground(strip);
        const unit = ball(20.5, 10 + up, strip ? grid.planeZ : 20.5);
        fill(grid, [12, 28], [10, 18], [12, 28], M.SAND);
        fill(grid, [19, 21], [10, 12], [19, 21], M.AIR); // the pocket it lies in
        fill(grid, [19, 21], [Math.ceil(11.8 + up), 12], [19, 21], M.SAND);
        expect([up, climbOut(grid, unit)]).toEqual([up, true]);
        expect(unit.pos.y).toBeCloseTo(19 + R);
        expect(climbOut(grid, unit)).toBe(false); // out for good
      }
    });

    it('stays when something other than sand is in the way', () => {
      const { grid, unit } = bury(M.ROCK);
      const { y } = unit.pos;
      expect(climbOut(grid, unit)).toBe(false);
      expect(unit.pos.y).toBe(y);
    });

    it('stays under a sand roof when it can walk out', () => {
      const { grid, unit } = bury(null);
      fill(grid, [21, 30], [10, 11], [10, 30], M.AIR);
      expect(climbOut(grid, unit)).toBe(false);
    });
  });
}
