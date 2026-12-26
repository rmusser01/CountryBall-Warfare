import { describe, expect, it } from 'vitest';
import {
  FIXED_DT,
  getBoardPreset,
  getMapSizePreset,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type UnitState,
  type Vec3,
} from '../../src/sim/game/Types';
import { overlapsSolid, stepUnitMovement } from '../../src/sim/physics/PhysicsStepper';
import {
  attachRope,
  findRopeHold,
  lineIsClear,
  ropeTotal,
  stepRope,
  type RopeLine,
} from '../../src/sim/physics/RopePhysics';
import { generateIsland, type IslandGenOptions } from '../../src/sim/voxel/IslandGenerator';
import { createRng } from '../../src/sim/voxel/Prng';
import { generateStrip } from '../../src/sim/voxel/StripGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const R = UNIT_COLLISION_RADIUS;
const Z = 4;
const SEA = -100;
const STILL = { x: 0, z: 0 };
const RIGHT = { x: 1, z: 0 };
const LEFT = { x: -1, z: 0 };
const ticks = (s: number) => Math.round(s / FIXED_DT);
const rad = (deg: number) => (deg * Math.PI) / 180;
const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const speed = (u: UnitState) => Math.hypot(u.vel.x, u.vel.y, u.vel.z);
const inRock = (g: VoxelGrid, p: Vec3) => overlapsSolid(g, p.x, p.y, p.z, R);

/** A Side View strip, solid wherever `solid(x, y)` says so. */
function strip(solid: (x: number, y: number) => boolean, sizeX = 120): VoxelGrid {
  const grid = new VoxelGrid(sizeX, 70, 8, { strip: true });
  for (let x = 0; x < sizeX; x++) {
    for (let y = 0; y < 70; y++) if (solid(x, y)) grid.set(x, y, 0, VoxelMaterial.ROCK);
  }
  return grid;
}

/** A ball at rest on the ground, or in the air, facing +x. */
function ball(x: number, y: number, grounded = false, z = Z): UnitState {
  return {
    id: 'u1', teamIndex: 0, nationId: 'poland', name: 'Poland', hp: 100, maxHp: 100,
    alive: true, poisoned: false, frozen: false,
    pos: { x, y, z }, vel: { x: 0, y: 0, z: 0 },
    yaw: 0, aimYaw: Math.PI / 2, aimPitch: 0,
    grounded, settled: grounded, sleepTimer: 0, fallStartY: y,
    eyeState: 'idle', hurtTimer: 0, capsuleRadius: 1.2, capsuleHeight: 2.4,
  };
}

/** A rope on a point in open air, straight from the ball unless a length is given. */
function rope(anchor: { x: number; y: number }, u: UnitState, length?: number): RopeLine {
  const a = { ...anchor, z: Z };
  return { pivots: [a], length: length ?? dist(a, u.pos), pull: 0, reeling: false };
}

/** Fires the ball's rope along `deg` above level (facing +x). */
function fire(g: VoxelGrid, u: UnitState, deg: number): RopeLine {
  u.aimPitch = rad(deg);
  const hold = findRopeHold(g, u);
  if (!hold) throw new Error(`no hold at ${deg} degrees`);
  return attachRope(hold, u);
}

interface Keys {
  push?: { x: number; z: number };
  reel?: number;
}

function run(g: VoxelGrid, u: UnitState, r: RopeLine, seconds: number, keys: Keys = {}, each?: () => void): void {
  for (let t = 0; t < ticks(seconds); t++) {
    stepRope(g, u, r, keys.push ?? STILL, keys.reel ?? 0, SEA, FIXED_DT);
    each?.();
  }
}

const open = strip((_x, y) => y < 3);
const flat = strip((_x, y) => y < 10);
const roofed = (height: number) => strip((_x, y) => y < 10 || (y >= 10 + height && y < 14 + height));

describe('rope', () => {
  it('a hanging ball swings and keeps its height', () => {
    const u = ball(60 - 15 * Math.SQRT1_2, 40 - 15 * Math.SQRT1_2);
    const r = rope({ x: 60, y: 40 }, u);
    const released = u.pos.y;
    let farSide = -Infinity;
    run(open, u, r, 3, {}, () => {
      if (u.pos.x > 60) farSide = Math.max(farSide, u.pos.y);
    });
    expect(farSide).toBeGreaterThan(released - 0.6);
    expect(farSide).toBeLessThan(released + 0.1);
  });

  it('pushing with the swing builds it up, and speed never passes 30', () => {
    const u = ball(60, 25);
    const r = rope({ x: 60, y: 45 }, u);
    let widest = 0;
    let top = 0;
    for (let t = 0; t < ticks(20); t++) {
      const before = { ...u.pos };
      stepRope(open, u, r, u.vel.x >= 0 ? RIGHT : LEFT, 0, SEA, FIXED_DT);
      widest = Math.max(widest, Math.abs(u.pos.x - 60));
      top = Math.max(top, speed(u), dist(before, u.pos) / FIXED_DT);
    }
    expect(widest).toBeGreaterThan(12);
    expect(top).toBeLessThanOrEqual(30 + 1e-6);

    u.vel.x = 100;
    const before = { ...u.pos };
    stepRope(open, u, r, STILL, 0, SEA, FIXED_DT);
    expect(speed(u)).toBeLessThanOrEqual(30 + 1e-6);
    expect(dist(before, u.pos)).toBeLessThanOrEqual(30 * FIXED_DT + 1e-6);
  });

  it('reels 10 blocks a second, no shorter than 1.5 and no longer than 30 in total', () => {
    const u = ball(60, 30);
    const r = rope({ x: 60, y: 50 }, u);
    run(open, u, r, 1, { reel: 1 });
    expect(r.length).toBeCloseTo(10, 6);
    expect(r.reeling).toBe(true);
    run(open, u, r, 2, { reel: 1 });
    expect(r.length).toBeCloseTo(1.5, 6);
    run(open, u, r, 5, { reel: -1 });
    expect(ropeTotal(r, u.pos)).toBeCloseTo(30, 6);
    expect(r.reeling).toBe(false);
  });

  it('climbing out of a swing does not whip it up', () => {
    const a = { x: 60, y: 50 };
    const u = ball(60 - 20 * Math.sin(rad(30)), 50 - 20 * Math.cos(rad(30)));
    const r = rope(a, u);
    run(open, u, r, 1.4, { reel: 1 });
    expect(r.length).toBeLessThan(8);
    let widest = 0;
    run(open, u, r, 4, {}, () => {
      widest = Math.max(widest, Math.abs(Math.atan2(u.pos.x - a.x, a.y - u.pos.y)));
    });
    expect(widest).toBeGreaterThan(rad(20));
    expect(widest).toBeLessThan(rad(62));
  });

  it('going down is steady from the start, keeps the rope tight and stops when you do', () => {
    const u = ball(60, 40);
    const r = rope({ x: 60, y: 50 }, u);
    run(open, u, r, 1, { reel: -1 }, () => {
      expect(-u.vel.y).toBeCloseTo(10, 0);
      expect(r.length - dist(r.pivots[0], u.pos)).toBeLessThan(0.05);
    });
    expect(u.pos.y).toBeCloseTo(30, 0);
    const low = u.pos.y;
    run(open, u, r, 0.5);
    expect(u.pos.y).toBeCloseTo(low, 1);
  });

  it('going down onto the ground sets the ball down without bouncing it about', () => {
    const u = ball(60, 10 + R + 4);
    const r = rope({ x: 60, y: 30 }, u);
    run(flat, u, r, 0.8, { reel: -1 });
    let high = 0;
    run(flat, u, r, 1, { reel: -1 }, () => { high = Math.max(high, u.pos.y); });
    expect(high).toBeLessThan(10 + R + 0.1);
  });

  it('"up" works at once after the ball was set down with "down" still held', () => {
    const u = ball(60, 10 + R + 4);
    const r = rope({ x: 60, y: 30 }, u);
    run(flat, u, r, 1.5, { reel: -1 });
    expect(r.length - dist(r.pivots[0], u.pos)).toBeLessThan(0.3);
    const low = u.pos.y;
    run(flat, u, r, 0.25, { reel: 1 });
    expect(u.pos.y).toBeGreaterThan(low + 1.5);
  });

  it('"up" takes in slack at once, without slowing the ball down', () => {
    const u = ball(60, 40);
    u.vel.x = 8;
    const r = rope({ x: 60, y: 50 }, u, 18);
    run(open, u, r, FIXED_DT, { reel: 1 });
    expect(r.length).toBeLessThan(10);
    expect(u.vel.x).toBeGreaterThan(7.5);
  });

  it('climbing goes out from under a ledge and up past its corner', () => {
    const g = strip((x, y) => y >= 30 && y < 34 && x < 60);
    const u = ball(58.5, 26);
    const r: RopeLine = { pivots: [{ x: 60.05, y: 40, z: Z }, { x: 60.05, y: 29.95, z: Z }], length: 0, pull: 0, reeling: false };
    r.length = dist(r.pivots[1], u.pos);
    run(g, u, r, 2, { reel: 1 }, () => expect(inRock(g, u.pos)).toBe(false));
    expect(r.pivots).toHaveLength(1);
    expect(u.pos.y).toBeGreaterThan(36);
  });

  it('stopping a reel stops the ball', () => {
    const u = ball(60, 30);
    const r = rope({ x: 60, y: 50 }, u);
    run(open, u, r, 0.5, { reel: 1 });
    const stoppedAt = u.pos.y;
    let highest = stoppedAt;
    run(open, u, r, 1, {}, () => {
      highest = Math.max(highest, u.pos.y);
    });
    expect(highest - stoppedAt).toBeLessThan(0.1);
  });

  it('a shot straight up lifts the ball 1.4–1.6 blocks', () => {
    const g = strip((_x, y) => y < 10 || y === 25);
    const u = ball(40, 10.9, true);
    const r = fire(g, u, 90);
    let highest = u.pos.y;
    run(g, u, r, 3, {}, () => {
      highest = Math.max(highest, u.pos.y);
    });
    for (const lift of [highest - 10.9, u.pos.y - 10.9]) {
      expect(lift).toBeGreaterThanOrEqual(1.4);
      expect(lift).toBeLessThanOrEqual(1.6);
    }
  });

  it('under a low roof a shot straight up lifts only as far as there is room', () => {
    // A roof 3 up: it is only 2.05 above the ball's centre, so the shortest rope (1.5) stops the lift.
    // A lip beside the ball, clear of the rope: the ball's shoulder meets its corner 1.35 up.
    const lip = strip((x, y) => y < 10 || y === 25 || (x === 41 && y === 13));
    for (const { g, x, room, rest } of [
      { g: roofed(3), x: 40, room: 1.2, rest: 0.55 },
      { g: lip, x: 40.5, room: 1.35, rest: 1.35 },
    ]) {
      const u = ball(x, 10.9, true);
      const r = fire(g, u, 90);
      let rock = 0;
      let highest = u.pos.y;
      run(g, u, r, 3, {}, () => {
        if (inRock(g, u.pos)) rock++;
        highest = Math.max(highest, u.pos.y);
      });
      expect(rock).toBe(0);
      expect(highest - 10.9).toBeLessThanOrEqual(room + 0.01);
      expect(u.pos.y - 10.9).toBeCloseTo(rest, 1);
      expect(speed(u)).toBeLessThan(1);
    }
  });

  it.each([8, 15, 22].flatMap((h) => [45, 60].flatMap((deg) => [false, true].map((pump) => ({ h, deg, pump })))))(
    'a shot at $deg° at a roof $h up lifts the ball into a swing (pumping: $pump)',
    ({ h, deg, pump }) => {
      const g = strip((_x, y) => y < 10 || y === 10 + h, 160);
      const u = ball(80, 10.9, true);
      const r = fire(g, u, deg);
      let t = 0;
      let grounded = 0;
      for (; t < ticks(6); t++) {
        stepRope(g, u, r, pump ? (u.vel.x >= 0 ? RIGHT : LEFT) : STILL, 0, SEA, FIXED_DT);
        if (t >= ticks(1) && u.grounded) grounded++;
      }
      expect(grounded).toBe(0);
    },
  );

  it('a reel key stops the pull', () => {
    const g = roofed(15);
    const u = ball(40, 10.9, true);
    const r = fire(g, u, 60);
    expect(r.pull).toBeGreaterThan(0);
    stepRope(g, u, r, STILL, -1, SEA, FIXED_DT);
    expect(r.pull).toBe(0);
  });

  it('a new latch forgets the fall so far, and pulls only a standing ball that aims 30° up or more', () => {
    const g = roofed(8);
    const falling = ball(40, 12);
    falling.fallStartY = 40;
    expect(fire(g, falling, 90).pull).toBe(0);
    expect(falling.fallStartY).toBe(12);

    const wall = strip((x, y) => y < 10 || x >= 60);
    expect(fire(wall, ball(40, 10.9, true), 20).pull).toBe(0);
    expect(fire(wall, ball(40, 10.9, true), 35).pull).toBeGreaterThan(0);
  });

  it('finds no hold past 30 blocks', () => {
    const u = ball(40, 10.9, true);
    u.aimPitch = Math.PI / 2;
    expect(findRopeHold(strip((_x, y) => y === 41), u)).toBeNull();
    expect(findRopeHold(strip((_x, y) => y === 40), u)?.distance).toBeCloseTo(29.1, 6);
  });

  describe('a level hold', () => {
    // A ledge with its edge at x = 40, a gap, and a taller ledge to fire at.
    const gap = strip((x, y) => (x < 40 && y < 30) || (x >= 60 && y < 40) || y < 3);
    const latch = () => {
      const u = ball(35, 30.9, true);
      return { u, r: fire(gap, u, 5) };
    };

    it('leaves the ball standing', () => {
      const { u, r } = latch();
      run(gap, u, r, 2);
      expect(u.pos.x).toBeCloseTo(35, 6);
      expect(u.grounded).toBe(true);
    });

    it('lets it walk to the end of the rope and no further', () => {
      const { u, r } = latch();
      run(gap, u, r, 0.3, { reel: -1 }); // 3 blocks of slack
      run(gap, u, r, 3, { push: LEFT });
      expect(u.pos.x).toBeLessThan(33);
      expect(dist(u.pos, r.pivots[0])).toBeLessThanOrEqual(r.length + 1e-6);
      expect(dist(u.pos, r.pivots[0])).toBeGreaterThan(r.length - 0.3);
      expect(u.grounded).toBe(true);
    });

    it('builds up no speed while the walk key holds it on the lip at the end of the rope', () => {
      const bad: string[] = [];
      // The rope ends from the edge to a ball's radius past it.
      for (let past = 0; past <= 0.9; past += 0.02) {
        const u = ball(38, 30.9, true);
        const r = rope({ x: 30, y: 40 }, u, Math.hypot(10 + past, 9.1));
        run(gap, u, r, 2, { push: RIGHT });
        if (!u.grounded) continue;
        const { x, y } = u.pos;
        const vy = u.vel.y;
        stepUnitMovement(gap, u, STILL, false, SEA, FIXED_DT);
        if (Math.abs(vy) >= 1 || Math.hypot(u.pos.x - x, u.pos.y - y) > 0.05) {
          bad.push(`${past.toFixed(2)}: vel.y ${vy.toFixed(1)}, moved ${(u.pos.y - y).toFixed(2)}`);
        }
      }
      expect(bad).toEqual([]);
    });

    it('swings it once it walks off the edge', () => {
      const { u, r } = latch();
      run(gap, u, r, 1.5, { push: RIGHT });
      expect(u.pos.x).toBeGreaterThan(40);
      expect(u.pos.y).toBeLessThan(29);
      expect(u.grounded).toBe(false);
    });
  });

  it('bends around a ledge corner and straightens again on the way back', () => {
    const ledge = strip((x, y) => y < 3 || (x >= 50 && x < 60 && y >= 40 && y < 43));
    const u = ball(60.5 + 15 * Math.sin(rad(60)), 50 - 15 * Math.cos(rad(60)));
    const r = rope({ x: 60.5, y: 50 }, u);
    const counts = [1];
    run(ledge, u, r, 4, {}, () => {
      if (r.pivots.length !== counts[counts.length - 1]) counts.push(r.pivots.length);
      expect(lineIsClear(ledge, r.pivots[r.pivots.length - 1], u.pos)).toBe(true);
    });
    expect(counts).toEqual([1, 2, 1]);
    expect(r.length).toBeCloseTo(15, 1);
  });

  it('bends around a ledge edge in 3D, at an angle to the grid', () => {
    const g = new VoxelGrid(80, 70, 80);
    for (let x = 30; x < 40; x++) {
      for (let y = 40; y < 43; y++) for (let z = 10; z < 70; z++) g.set(x, y, z, VoxelMaterial.ROCK);
    }
    // Released 60° out, towards +x and +z, so the swing crosses the edge (which runs along z) at a slant.
    const out = 15 * Math.sin(rad(60));
    const u = ball(40.5 + out * Math.cos(rad(30)), 50 - 15 * Math.cos(rad(60)), false, 40 + out * Math.sin(rad(30)));
    const anchor = { x: 40.5, y: 50, z: 40 };
    const r: RopeLine = { pivots: [anchor], length: dist(anchor, u.pos), pull: 0, reeling: false };
    const counts = [1];
    let bend: Vec3 | undefined;
    run(g, u, r, 4, {}, () => {
      if (r.pivots.length !== counts[counts.length - 1]) counts.push(r.pivots.length);
      bend ??= r.pivots[1];
    });
    expect(counts).toEqual([1, 2, 1]);
    expect(r.length).toBeCloseTo(15, 1);
    // Just outside the ledge's lower edge, at the point along it on the shortest way (between anchor and ball).
    expect(bend?.x).toBeCloseTo(40.05, 6);
    expect(bend?.y).toBeCloseTo(39.95, 6);
    expect(bend?.z).toBeGreaterThan(39.5);
    expect(bend?.z).toBeLessThan(39.9);
  });

  it('counts bends in the 30 blocks', () => {
    const peg = strip((x, y) => y < 3 || (x === 59 && y === 42));
    const u = ball(60 + 15 * Math.sin(rad(60)), 50 - 15 * Math.cos(rad(60)));
    const r = rope({ x: 60, y: 50 }, u);
    for (let t = 0; t < ticks(3) && r.pivots.length < 2; t++) stepRope(peg, u, r, STILL, 0, SEA, FIXED_DT);
    expect(r.pivots).toHaveLength(2);
    let longest = 0;
    run(peg, u, r, 3, { reel: -1 }, () => {
      if (r.pivots.length > 1) longest = Math.max(longest, ropeTotal(r, u.pos));
    });
    expect(longest).toBeLessThanOrEqual(30 + 1e-6);
    expect(longest).toBeGreaterThan(29.5);
  });

  it('a wall gives back 35% of the speed and no damage', () => {
    const g = strip((x, y) => y < 3 || x >= 50);
    const u = ball(45, 30);
    const r = rope({ x: 45, y: 40 }, u, 30); // slack
    u.vel.x = 20;
    for (let t = 0; t < ticks(1) && u.vel.x > 0; t++) stepRope(g, u, r, STILL, 0, SEA, FIXED_DT);
    expect(u.vel.x).toBeCloseTo(-7, 6);
    expect(u.hp).toBe(100);
    expect(inRock(g, u.pos)).toBe(false);
  });

  it('skimming flat ground at speed keeps swinging', () => {
    const g = strip((x, y) => y < 10 || (y === 35 && x > 50 && x < 60));
    const u = ball(35, 14);
    const r = fire(g, u, 45);
    let left = Infinity;
    let right = -Infinity;
    let touched = 0;
    let t = 0;
    for (; t < ticks(10); t++) {
      stepRope(g, u, r, u.vel.x >= 0 ? RIGHT : LEFT, 0, SEA, FIXED_DT);
      if (u.grounded) touched++;
      if (t < ticks(5)) continue;
      left = Math.min(left, u.pos.x);
      right = Math.max(right, u.pos.x);
    }
    expect(touched).toBeGreaterThan(0);
    expect(right - left).toBeGreaterThan(10);
  });

  it.each([
    { name: 'the ground underfoot', g: flat, deg: -90, keys: {} },
    { name: 'the ground ahead, reeling and walking', g: flat, deg: -45, keys: { push: RIGHT, reel: 1 } },
    { name: 'a roof one ball high', g: roofed(2), deg: 90, keys: { reel: 1 } },
    { name: 'a tunnel roof ahead, walking', g: roofed(2), deg: 30, keys: { push: RIGHT } },
  ])('fired at $name, nothing launches the ball', ({ g, deg, keys }) => {
    const u = ball(40, 10.9, true);
    const r = fire(g, u, deg);
    let top = 0;
    let rock = 0;
    run(g, u, r, 2, keys, () => {
      top = Math.max(top, speed(u));
      if (inRock(g, u.pos)) rock++;
    });
    expect(top).toBeLessThan(12);
    expect(rock).toBe(0);
  });

  it('touching the sea drowns the ball, hanging or standing', () => {
    const u = ball(60, 12);
    const r = rope({ x: 60, y: 25 }, u);
    let drowned = false;
    for (let t = 0; t < ticks(2) && !drowned; t++) drowned = stepRope(open, u, r, STILL, -1, 6, FIXED_DT).drowned;
    expect(drowned).toBe(true);
    expect(u.pos.y).toBeLessThan(6);

    const wading = ball(40, 10.9, true);
    const slack = rope({ x: 40, y: 25 }, wading, 20);
    expect(stepRope(flat, wading, slack, STILL, 0, 12, FIXED_DT)).toEqual({ drowned: true, standing: true });
  });
});

const STRIP_STYLES = ['spires', 'construction', 'cavern'] as const;
const ISLANDS = ['alpine_ridge', 'canyon_mesa', 'shattered_archipelago'] as const;

function generated(name: (typeof STRIP_STYLES)[number] | (typeof ISLANDS)[number]): { g: VoxelGrid; water: number } {
  const isStrip = (STRIP_STYLES as readonly string[]).includes(name);
  const size = isStrip ? getBoardPreset('side', 'medium') : getMapSizePreset('medium');
  const water = size.initialWaterLevel;
  const g = new VoxelGrid(size.sizeX, size.sizeY, size.sizeZ, { strip: isStrip });
  const base = { seed: 'rope-fuzz', biome: 'temperate' as const, waterLevel: water };
  if (isStrip) generateStrip(g, { ...base, style: name as (typeof STRIP_STYLES)[number] });
  else generateIsland(g, { ...base, preset: name as IslandGenOptions['preset'] });
  return { g, water };
}

describe('random swings', () => {
  it.each([...STRIP_STYLES, ...ISLANDS])('never put the ball or the rope inside rock (%s)', (name) => {
    const { g, water } = generated(name);
    const rng = createRng(`rope-swings:${name}`);
    const faults = { ballInRock: 0, ropeInRock: 0, tooLong: 0, notFinite: 0 };
    let ropes = 0;
    let bentTicks = 0;
    for (let tries = 0; ropes < 40 && tries < 20_000; tries++) {
      // A random spot on top of dry land, standing on it or somewhere above it.
      const x = 13 + rng() * (g.sizeX - 26);
      const z = g.strip ? g.planeZ : 13 + rng() * (g.sizeZ - 26);
      let y = g.sizeY - 2;
      while (y > 0 && !g.isSolid(x, y, z)) y--;
      if (y + 1 < water) continue;
      const lift = rng() < 0.4 ? 1 + rng() * 6 : 0;
      const u = ball(x, y + 1.9 + lift, lift === 0, z);
      if (inRock(g, u.pos)) continue;
      u.aimYaw = g.strip ? (rng() < 0.5 ? 1 : -1) * (Math.PI / 2) : rng() * 2 * Math.PI;
      u.aimPitch = rad(-60 + rng() * 145);
      const hold = findRopeHold(g, u);
      if (!hold) continue;
      ropes++;
      const r = attachRope(hold, u);
      let push = STILL;
      let reel = 0;
      for (let t = 0; t < 300; t++) {
        if (t % 40 === 0) {
          const a = rng() * 2 * Math.PI;
          push = g.strip ? (Math.cos(a) > 0 ? RIGHT : LEFT) : { x: Math.cos(a), z: Math.sin(a) };
          reel = Math.floor(rng() * 3) - 1;
        }
        const { drowned } = stepRope(g, u, r, push, reel, water, FIXED_DT);
        if (![u.pos.x, u.pos.y, u.pos.z, u.vel.x, u.vel.y, u.vel.z, r.length].every(Number.isFinite)) faults.notFinite++;
        if (inRock(g, u.pos)) faults.ballInRock++;
        if (r.pivots.length > 1) bentTicks++;
        const line = [...r.pivots, u.pos];
        if (line.some((p, i) => i > 0 && !lineIsClear(g, line[i - 1], p))) faults.ropeInRock++;
        if (ropeTotal(r, u.pos) > 30.5) faults.tooLong++;
        if (drowned) break;
      }
    }
    expect(ropes).toBe(40);
    expect(bentTicks).toBeGreaterThan(0);
    expect(faults).toEqual({ ballInRock: 0, ropeInRock: 0, tooLong: 0, notFinite: 0 });
  });
});
