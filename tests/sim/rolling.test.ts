import { describe, it, expect } from 'vitest';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { FIXED_DT, VoxelMaterial, type ProjectileState, type Vec3 } from '../../src/sim/game/Types';
import { GRAVITY, stepProjectile } from '../../src/sim/physics/PhysicsStepper';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { estimateSurfaceNormal } from '../../src/sim/physics/SurfaceNormal';

/**
 * Where the flat-ground throw below came to rest before slope-aware bounces and rolling
 * (measured on 1d65649: x = 31.8855 after the 5 s fuse).
 */
const BASELINE_REST_X = 31.89;
const WATER_LEVEL = 2;
const NO_WIND = { x: 0, z: 0 };

function fill(grid: VoxelGrid, x: number, y0: number, y1: number): void {
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let y = y0; y <= y1; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
  }
}

/** A 1:k staircase falling toward +x: column x is solid up to `stairTop(x, k)`. */
function stairTop(x: number, k: number): number {
  return Math.max(4, 56 - Math.floor(x / k));
}

function staircase(k: number, strip = false): VoxelGrid {
  const grid = strip ? new VoxelGrid(96, 64, 8, { strip: true }) : new VoxelGrid(96, 64, 32);
  for (let x = 0; x < grid.sizeX; x++) fill(grid, x, 0, stairTop(x, k));
  return grid;
}

/** Flat floor (solid y ≤ 9), optionally with a wall (x ≥ 40, y 10..25) standing on it. */
function floor(withWall: boolean): VoxelGrid {
  const grid = new VoxelGrid(64, 32, 32);
  for (let x = 0; x < 64; x++) fill(grid, x, 0, withWall && x >= 40 ? 25 : 9);
  return grid;
}

/** A 64-wide grid (32 deep, or an 8-deep strip) whose column (x, z) is solid up to `top(x, z)`. */
function columns(strip: boolean, top: (x: number, z: number) => number): VoxelGrid {
  const grid = strip ? new VoxelGrid(64, 32, 8, { strip: true }) : new VoxelGrid(64, 32, 32);
  for (let x = 0; x < grid.sizeX; x++) {
    for (let z = 0; z < grid.sizeZ; z++) {
      for (let y = 0; y <= top(x, z); y++) grid.set(x, y, z, VoxelMaterial.ROCK);
    }
  }
  return grid;
}

/** Height of `pos` above the ground directly under it. */
function gapBelow(grid: VoxelGrid, pos: Vec3): number {
  return pos.y - (grid.floorBelow(pos.x, pos.y, pos.z) + 1);
}

function run(grid: VoxelGrid, proj: ProjectileState, seconds: number, each?: () => void): void {
  for (let i = 0; i < Math.round(seconds / FIXED_DT); i++) {
    stepProjectile(grid, [], proj, NO_WIND, WATER_LEVEL, FIXED_DT);
    each?.();
  }
}

/** Drops a grenade from rest 0.5 above ground height `groundY` at (x, z) and lets it settle for 3 s. */
function dropGently(grid: VoxelGrid, x: number, groundY: number, z: number): ProjectileState {
  const proj = grenade({ x, y: groundY + 0.5, z }, { x: 0, y: 0, z: 0 }, 10);
  run(grid, proj, 3);
  return proj;
}

/** A grenade already rolling on ground `n` at `pos` with velocity `vel`. */
function rollingGrenade(pos: Vec3, vel: Vec3, n: Vec3): ProjectileState {
  const proj = grenade(pos, vel, 10);
  proj.rolling = true;
  proj.contactNormal = n;
  return proj;
}

/** How far up a 1:k staircase (toward −x) a grenade rolling uphill at `speed` from mid-tread gets in 1.5 s. */
function uphillReach(k: number, strip: boolean, speed: number): number {
  const grid = staircase(k, strip);
  const x0 = 20 * k + k / 2;
  const z = strip ? grid.planeZ : 16.5;
  const n = estimateSurfaceNormal(grid, { x: x0, y: stairTop(x0, k) + 1, z }, { x: 0, y: 1, z: 0 });
  const proj = rollingGrenade({ x: x0, y: stairTop(x0, k) + 1.08, z }, { x: -n.y * speed, y: n.x * speed, z: 0 }, n);
  let minX = x0;
  run(grid, proj, 1.5, () => {
    minX = Math.min(minX, proj.pos.x);
  });
  return x0 - minX;
}

function grenade(pos: Vec3, vel: Vec3, fuse = 5): ProjectileState {
  const def = WEAPONS.grenade;
  return {
    id: 'g',
    weaponId: 'grenade',
    ownerId: 'nobody',
    pos,
    vel,
    fuse,
    age: 1,
    bounces: def.bounces,
    bounceRestitution: def.bounceRestitution,
    windFactor: def.windFactor,
    blastRadius: def.blastRadius,
    maxDamage: def.maxDamage,
    knockbackStrength: def.knockbackStrength,
  };
}

/** A grenade's launch velocity at `pitchDeg` and `power` (0..1 charge), heading `yawDeg` off +x. */
function launchVel(pitchDeg: number, power: number, yawDeg = 0): Vec3 {
  const def = WEAPONS.grenade;
  const speed = def.minSpeed + (def.maxSpeed - def.minSpeed) * power;
  const p = (pitchDeg * Math.PI) / 180;
  const y = (yawDeg * Math.PI) / 180;
  return {
    x: Math.cos(p) * Math.cos(y) * speed,
    y: Math.sin(p) * speed,
    z: Math.cos(p) * Math.sin(y) * speed,
  };
}

function speedOf(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

/** Releases a grenade at rest 1 block above the staircase and returns it after `seconds`. */
function rollDown(grid: VoxelGrid, k: number, seconds: number): ProjectileState {
  const x0 = 4.5;
  const proj = grenade({ x: x0, y: stairTop(x0, k) + 2, z: grid.strip ? grid.planeZ : 16.5 }, { x: 0, y: 0, z: 0 }, 10);
  const ticks = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < ticks; i++) stepProjectile(grid, [], proj, NO_WIND, WATER_LEVEL, FIXED_DT);
  return proj;
}

describe('slope-aware bounces and rolling grenades', () => {
  it('rolls further down steeper staircases: d(1:1) > d(1:2) > d(1:3) > 0 after 2 s', () => {
    const d = [1, 2, 3].map((k) => rollDown(staircase(k), k, 2).pos.x - 4.5);
    expect(d[0]).toBeGreaterThan(d[1]);
    expect(d[1]).toBeGreaterThan(d[2]);
    expect(d[2]).toBeGreaterThan(0);
  });

  it('rests within 1.5 blocks of the old flat-ground spot (20 deg, 40% power, fuse 5)', () => {
    const grid = floor(false);
    const proj = grenade({ x: 4.5, y: 11.5, z: 16.5 }, launchVel(20, 0.4));
    for (let i = 0; i < Math.round(5 / FIXED_DT); i++) {
      stepProjectile(grid, [], proj, NO_WIND, WATER_LEVEL, FIXED_DT);
    }
    expect(Math.abs(proj.pos.x - BASELINE_REST_X)).toBeLessThanOrEqual(1.5);
    expect(speedOf(proj.vel)).toBeLessThan(0.5);
  });

  it('never boomerangs, sinks or sticks in an inside corner, from 12 angles', () => {
    const grid = floor(true);
    for (let i = 0; i < 12; i++) {
      const pitch = -40 + i * 10;
      const yaw = i % 2 === 0 ? 15 : -15;
      const proj = grenade({ x: 30.5, y: 12.5, z: 16.5 }, launchVel(pitch, 0.4, yaw));
      let anchor = { ...proj.pos };
      let movingSince = 0;
      for (let t = 0; t < Math.round(5 / FIXED_DT); t++) {
        const res = stepProjectile(grid, [], proj, NO_WIND, WATER_LEVEL, FIXED_DT);
        if (res.bounced) {
          const f = res.normal!;
          expect(proj.vel.x * f.x + proj.vel.y * f.y + proj.vel.z * f.z).toBeGreaterThan(0);
        }
        expect(grid.isSolid(proj.pos.x, proj.pos.y, proj.pos.z)).toBe(false);
        const moved = Math.hypot(proj.pos.x - anchor.x, proj.pos.y - anchor.y, proj.pos.z - anchor.z);
        if (speedOf(proj.vel) <= 1 || moved >= 0.5) {
          anchor = { ...proj.pos };
          movingSince = t;
        }
        // Stuck: faster than 1 block/s for over 3 s without getting 0.5 blocks anywhere.
        expect((t - movingSince) * FIXED_DT).toBeLessThanOrEqual(3);
      }
    }
  });

  it('emits no more bounces than real impacts while rolling down a 1:2 slope', () => {
    const grid = staircase(2);
    const proj = grenade({ x: 4.5, y: stairTop(4.5, 2) + 2, z: 16.5 }, { x: 0, y: 0, z: 0 }, 10);
    let bounces = 0;
    let impacts = 0;
    let rolledTicks = 0;
    for (let t = 0; t < Math.round(3 / FIXED_DT); t++) {
      const before = { ...proj.vel };
      const res = stepProjectile(grid, [], proj, NO_WIND, WATER_LEVEL, FIXED_DT);
      if (res.bounced) bounces++;
      if (proj.rolling) rolledTicks++;
      // A real impact changes velocity by more than 1 block/s beyond what free flight would.
      const dv = Math.hypot(
        proj.vel.x - before.x,
        proj.vel.y - (before.y - GRAVITY * FIXED_DT),
        proj.vel.z - before.z,
      );
      if (dv > 1) impacts++;
    }
    expect(rolledTicks).toBeGreaterThan(60);
    expect(bounces).toBeLessThanOrEqual(impacts);
    expect(proj.pos.x - 4.5).toBeGreaterThan(10);
  });

  it('keeps rolling normals and velocity on the strip plane (z = 0)', () => {
    const grid = staircase(2, true);
    const proj = grenade({ x: 4.5, y: stairTop(4.5, 2) + 2, z: grid.planeZ }, { x: 0, y: 0, z: 0 }, 10);
    let rolledTicks = 0;
    for (let t = 0; t < Math.round(2 / FIXED_DT); t++) {
      stepProjectile(grid, [], proj, NO_WIND, WATER_LEVEL, FIXED_DT);
      if (proj.contactNormal) expect(Math.abs(proj.contactNormal.z)).toBeLessThan(1e-9);
      if (proj.rolling) rolledTicks++;
      expect(Math.abs(proj.vel.z)).toBeLessThan(1e-9);
      expect(Math.abs(proj.pos.z - grid.planeZ)).toBeLessThan(1e-9);
    }
    expect(rolledTicks).toBeGreaterThan(30);
    expect(proj.pos.x - 4.5).toBeGreaterThan(5);
  });
});

describe('rolling grenades follow the ground', () => {
  const carvings: Array<[string, (grid: VoxelGrid, at: Vec3) => void]> = [
    ['its contact block removed', (grid, at) => grid.set(at.x, 9, at.z, VoxelMaterial.AIR)],
    [
      'a wide 1-deep dig',
      (grid) => {
        for (let x = 10; x <= 40; x++) for (let z = 6; z <= 26; z++) grid.set(x, 9, z, VoxelMaterial.AIR);
      },
    ],
    ['an r=2.6 crater 1 blocks away', (grid, at) => grid.carveCrater({ x: at.x + 1, y: 10, z: at.z }, 2.6)],
    ['an r=2.6 crater 1.5 blocks away', (grid, at) => grid.carveCrater({ x: at.x + 1.5, y: 10, z: at.z }, 2.6)],
    ['an r=2.6 crater 2 blocks away', (grid, at) => grid.carveCrater({ x: at.x + 2, y: 10, z: at.z }, 2.6)],
  ];
  for (const [label, carve] of carvings) {
    it(`falls onto the new floor within 1 s after ${label}`, () => {
      const grid = columns(false, () => 9);
      const proj = dropGently(grid, 20.5, 10, 16.5);
      expect(proj.rolling).toBe(true);
      expect(gapBelow(grid, proj.pos)).toBeLessThanOrEqual(0.1);

      carve(grid, { ...proj.pos });
      expect(gapBelow(grid, proj.pos)).toBeGreaterThan(1);
      let landed = false;
      run(grid, proj, 1, () => {
        if (gapBelow(grid, proj.pos) <= 0.1) landed = true;
      });
      expect(landed).toBe(true);
      run(grid, proj, 3);
      expect(gapBelow(grid, proj.pos)).toBeLessThanOrEqual(0.1);
    });
  }

  for (const strip of [false, true]) {
    const view = strip ? 'strip' : '3D';
    it(`rests on the lower floor after rolling off a 1-block step (${view})`, () => {
      const grid = columns(strip, (x) => (x < 30 ? 10 : 9));
      const z = strip ? grid.planeZ : 16.5;
      const proj = grenade({ x: 28.5, y: 11.08, z }, { x: 6, y: 0, z: 0 }, 10);
      run(grid, proj, 3);
      expect(proj.pos.x).toBeGreaterThan(30);
      expect(gapBelow(grid, proj.pos)).toBeLessThanOrEqual(0.1);
      expect(speedOf(proj.vel)).toBeLessThan(0.5);
    });
  }
});

describe('grenades rest by walls and on ledges', () => {
  for (const strip of [false, true]) {
    const view = strip ? 'strip' : '3D';

    it(`rests where dropped at a wall foot (${view})`, () => {
      const grid = columns(strip, (x) => (x >= 40 ? 25 : 9));
      const z = strip ? grid.planeZ : 16.5;
      for (const d of [0.2, 0.5, 1.0]) {
        const proj = dropGently(grid, 40 - d, 10, z);
        expect(Math.abs(proj.pos.x - (40 - d))).toBeLessThanOrEqual(0.6);
        expect(Math.abs(proj.pos.z - z)).toBeLessThanOrEqual(0.6);
      }
    });

    it(`stays on a 5-high plateau when dropped near its edge (${view})`, () => {
      const grid = columns(strip, (x) => (x < 30 ? 14 : 9));
      const z = strip ? grid.planeZ : 16.5;
      for (const d of [0.5, 1.0]) {
        const proj = dropGently(grid, 30 - d, 15, z);
        expect(proj.pos.x).toBeLessThan(30);
        expect(proj.pos.y).toBeGreaterThan(15);
      }
    });

    it(`settles in a 1-wide pit beside a 1-block riser instead of pressing into it (${view})`, () => {
      // Ground reads as a slope down into the riser at x = 42; found by fuzzing the spire strips.
      const top = (x: number) => (x <= 38 ? 21 : x <= 40 ? 20 : x === 41 ? 19 : x === 42 ? 20 : 25);
      const grid = columns(strip, top);
      const proj = dropGently(grid, 41.5, 20, strip ? grid.planeZ : 16.5);
      expect(speedOf(proj.vel)).toBeLessThan(1);
      expect(Math.floor(proj.pos.x)).toBe(41);
    });

    it(`stays on a 3-wide pillar when dropped 0.5 off-centre (${view})`, () => {
      const onPillar = (x: number, z: number) => x >= 30 && x <= 32 && (strip || (z >= 15 && z <= 17));
      const grid = columns(strip, (x, z) => (onPillar(x, z) ? 20 : 9));
      const z = strip ? grid.planeZ : 16.5;
      const proj = dropGently(grid, 32, 21, z);
      expect(onPillar(Math.floor(proj.pos.x), Math.floor(proj.pos.z))).toBe(true);
      expect(proj.pos.y).toBeGreaterThan(21);
    });
  }
});

describe('grenades meet risers', () => {
  for (const strip of [false, true]) {
    const view = strip ? 'strip' : '3D';

    it(`rolls up a 1:2 slope past its risers (${view})`, () => {
      expect(uphillReach(2, strip, 15)).toBeGreaterThan(2);
      expect(uphillReach(2, strip, 25)).toBeGreaterThan(5);
    });

    // Flat ground (top 9) meeting a 1-block riser at x = 36 that faces −x.
    const risers: Array<[string, (x: number) => number]> = [
      ['a lone step', (x) => (x >= 36 ? 10 : 9)],
      ['a 1-wide bump', (x) => (x === 36 ? 10 : 9)],
      ['the far side of a 2-wide trench', (x) => (x === 34 || x === 35 ? 8 : 9)],
      ['the foot of a 1:2 staircase', (x) => (x >= 36 ? 10 + Math.floor((x - 36) / 2) : 9)],
    ];
    for (const [label, top] of risers) {
      it(`climbs or rebounds when rolled fast into ${label} (${view})`, () => {
        for (const speed of [15, 20, 25]) {
          const grid = columns(strip, top);
          const z = strip ? grid.planeZ : 16.5;
          const proj = rollingGrenade({ x: 33, y: top(33) + 1.08, z }, { x: speed, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
          let climbed = false;
          let awaySpeed: number | null = null;
          run(grid, proj, 3, () => {
            if (proj.pos.x >= 36.5 && proj.pos.y > top(36) + 1) climbed = true;
            if (awaySpeed === null && proj.vel.x < 0) awaySpeed = speedOf(proj.vel);
          });
          if (!climbed) expect(awaySpeed ?? 0).toBeGreaterThan(3);
          // It never dies at the riser foot. (A 2-wide trench is a pit: after rebounding it may settle against either wall.)
          if (!label.includes('trench')) expect(proj.pos.x <= 35.8 || proj.pos.x >= 36).toBe(true);
        }
      });
    }

    it(`stops against a lone step when rolled into it slowly (${view})`, () => {
      const grid = columns(strip, (x) => (x >= 36 ? 10 : 9));
      const z = strip ? grid.planeZ : 16.5;
      const proj = rollingGrenade({ x: 33, y: 10.08, z }, { x: 10, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
      run(grid, proj, 3);
      expect(proj.pos.x).toBeGreaterThanOrEqual(35.8);
      expect(proj.pos.x).toBeLessThan(36);
      expect(speedOf(proj.vel)).toBeLessThan(0.5);
    });
  }
});
