import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, expect, it } from 'vitest';
import { DisasterSystem, LASER_LOCK, type DisasterCallbacks } from '../../src/sim/game/DisasterSystem';
import { HazardSystem } from '../../src/sim/game/HazardSystem';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../../src/sim/game/Types';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { applyExplosion } from '../../src/sim/physics/Explosion';
import { applyKnockback, stepUnitMovement } from '../../src/sim/physics/PhysicsStepper';
import { buildTeamSnapshot } from '../../src/net/FogFilter';
import { parseServerMessage } from '../../src/net/Protocol';
import { createRng } from '../../src/sim/voxel/Prng';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const R = UNIT_COLLISION_RADIUS;
const STILL = { x: 0, z: 0 };
const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const FIRE: PlayerInput = { ...IDLE, fireHeld: true };
const ticks = (s: number) => Math.round(s / FIXED_DT);

/** A grid whose column x (at every z) is solid from y = 0 up to `top(x)`; `strip` makes it an 8-deep Side View strip. */
function terrain(top: (x: number) => number, sizeX = 256, sizeY = 100, sizeZ = 12, strip = false): VoxelGrid {
  const grid = strip ? new VoxelGrid(sizeX, sizeY, 8, { strip: true }) : new VoxelGrid(sizeX, sizeY, sizeZ);
  for (let x = 0; x < sizeX; x++) {
    for (let z = 0; z < grid.sizeZ; z++) {
      for (let y = 0; y <= top(x); y++) grid.set(x, y, z, VoxelMaterial.ROCK);
    }
  }
  return grid;
}

/** A rise:run staircase falling toward +x from height `h0`, down to a floor at `floorTop`. */
const stairs = (rise: number, run: number, h0: number, floorTop = 0) => (x: number) =>
  Math.max(floorTop, h0 - Math.floor((x * rise) / run));

function ball(pos: Vec3): UnitState {
  return {
    id: 'u1',
    teamIndex: 1,
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 100,
    alive: true,
    poisoned: false,
    frozen: false,
    pos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: false,
    settled: false,
    sleepTimer: 0,
    fallStartY: pos.y,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
  };
}

function run(grid: VoxelGrid, u: UnitState, seconds: number, move = STILL, water = 0): void {
  for (let i = 0; i < ticks(seconds); i++) stepUnitMovement(grid, u, move, false, water, FIXED_DT);
}

/** A ball dropped onto the ground of column x (mid-strip, or z = 6.5) and left to settle for 1 s. */
function standingBall(grid: VoxelGrid, x: number): UnitState {
  const z = grid.strip ? grid.planeZ : 6.5;
  const u = ball({ x, y: grid.floorBelow(x, grid.sizeY - 1, z) + 1 + R, z });
  run(grid, u, 1);
  return u;
}

/** Knocks `u` and steps it until it settles (or drowns): horizontal distance from the knock point. */
function skid(grid: VoxelGrid, u: UnitState, impulse: Vec3, water = 0): number {
  const x0 = u.pos.x;
  const z0 = u.pos.z;
  applyKnockback(u, impulse);
  expect(u.moveState).toBe('knocked');
  for (let i = 0; i < ticks(30) && u.alive && !u.settled; i++) {
    stepUnitMovement(grid, u, STILL, false, water, FIXED_DT);
  }
  return Math.hypot(u.pos.x - x0, u.pos.z - z0);
}

const flat = (strip = false) => terrain(() => 9, 128, 32, 12, strip);

describe('knocked balls skid on flat ground', () => {
  it('in Side View a horizontal knock of 14 slides the ball 4–9 blocks, then it settles back to normal', () => {
    const grid = flat(true);
    const u = standingBall(grid, 20.5);
    const d = skid(grid, u, { x: 14, y: 0, z: 0 });
    expect(d).toBeGreaterThan(4);
    expect(d).toBeLessThan(9);
    expect(u.settled).toBe(true);
    expect(u.moveState).toBe('normal');
  });

  it('a knock of 4 moves it less than 1.2 blocks', () => {
    const grid = flat();
    expect(skid(grid, standingBall(grid, 20.5), { x: 4, y: 0, z: 0 })).toBeLessThan(1.2);
  });

  it('applyKnockback adds the impulse and wakes the ball', () => {
    const grid = flat();
    const u = standingBall(grid, 20.5);
    expect(u.settled).toBe(true);
    u.vel = { x: 1, y: 0, z: 0 };
    applyKnockback(u, { x: 2, y: 3, z: -4 });
    expect(u.vel).toEqual({ x: 3, y: 3, z: -4 });
    expect([u.grounded, u.settled, u.sleepTimer, u.fallStartY]).toEqual([false, false, 0, u.pos.y]);
    expect(u.moveState).toBe('knocked');
  });
});

describe('jumping while knocked', () => {
  it('jump input every tick never lifts a knocked ball; it settles in the normal skid distance', () => {
    const grid = flat();
    const u = standingBall(grid, 20.5);
    const y0 = u.pos.y;
    const x0 = u.pos.x;
    applyKnockback(u, { x: 12, y: 0, z: 0 });
    for (let i = 0; i < ticks(30) && !u.settled; i++) {
      stepUnitMovement(grid, u, STILL, true, 0, FIXED_DT);
      expect(u.vel.y).toBeLessThanOrEqual(0);
      expect(u.pos.y).toBeLessThanOrEqual(y0 + 1e-6);
    }
    expect(u.settled).toBe(true);
    expect(u.moveState).toBe('normal');
    expect(u.pos.x - x0).toBeLessThan(9);
  });
});

describe('knocked balls skid further down slopes', () => {
  // The slope fit reads 1:6 staircases as flat on most treads, so 1:4 stands in for 1:6.
  it('below the friction angle (flat, 1:4, 1:3) the same downhill knock goes further, smoothly', () => {
    const d = [stairs(0, 1, 60), stairs(1, 4, 90), stairs(1, 3, 90)].map((top) => {
      const grid = terrain(top);
      return skid(grid, standingBall(grid, 20.5), { x: 14, y: 0, z: 0 });
    });
    expect(d[1]).toBeGreaterThan(d[0]);
    expect(d[2]).toBeGreaterThan(d[1]);
    expect(d[1] / d[0]).toBeLessThan(3);
    expect(d[2] / d[1]).toBeLessThan(3);
  });

  it.each([
    ['2:3', 2, 3, 90],
    ['1:1', 1, 1, 60],
  ])('in Side View above the friction angle (%s) a gentle knock slides it to the bottom', (_name, rise, run, foot) => {
    const grid = terrain(stairs(rise, run, 80, 20), 256, 100, 12, true);
    const u = standingBall(grid, 5.5);
    skid(grid, u, { x: 4, y: 0, z: 0 });
    expect(u.pos.x).toBeGreaterThan(foot);
    expect(u.alive).toBe(true);
    expect(u.moveState).toBe('normal');
  });

  it('a ball knocked down a long 1:1 slope takes no fall damage from its step edges', () => {
    const grid = terrain(stairs(1, 1, 90, 5), 256, 100, 12, true);
    const u = standingBall(grid, 5.5);
    skid(grid, u, { x: 14, y: 0, z: 0 });
    expect(u.pos.x).toBeGreaterThan(85);
    expect(u.hp).toBe(100);
  });

  it('a ball knocked off a ledge taller than the fall-damage height still takes fall damage', () => {
    const grid = terrain((x) => (x < 30 ? 40 : 15), 256, 100, 12, true);
    const u = standingBall(grid, 26.5);
    skid(grid, u, { x: 14, y: 0, z: 0 });
    expect(u.pos.x).toBeGreaterThan(30);
    expect(u.pos.y).toBeLessThan(20);
    expect(effectiveHp(u)).toBeLessThan(100);
  });

  it('in Side View a ball knocked on a 1:1 slope above the sea slides in and drowns', () => {
    const grid = terrain(stairs(1, 1, 40, 2), 64, 50, 12, true);
    const u = standingBall(grid, 5.5);
    skid(grid, u, { x: 4, y: 0, z: 0 }, 12);
    expect(u.alive).toBe(false);
  });
});

describe('in 3D a knocked ball grips more', () => {
  it('a horizontal knock of 14 slides it 2–4 blocks on flat ground', () => {
    const grid = flat();
    const d = skid(grid, standingBall(grid, 20.5), { x: 14, y: 0, z: 0 });
    expect(d).toBeGreaterThan(2);
    expect(d).toBeLessThan(4);
  });

  it.each([
    ['2:3', 2, 3],
    ['1:1', 1, 1],
  ])('a gentle knock on a %s slope stops within 4 blocks', (_n, rise, run) => {
    const grid = terrain(stairs(rise, run, 80, 20));
    const u = standingBall(grid, 5.5);
    expect(skid(grid, u, { x: 4, y: 0, z: 0 })).toBeLessThan(4);
    expect(u.settled).toBe(true);
    expect(u.moveState).toBe('normal');
  });

  it('a gentle knock on a 1:1 slope above the sea does not drown it', () => {
    const grid = terrain(stairs(1, 1, 40, 2), 64, 50);
    const u = standingBall(grid, 5.5);
    skid(grid, u, { x: 4, y: 0, z: 0 }, 12);
    expect(u.alive).toBe(true);
  });

  it('a hard knock off a tall ledge still takes fall damage', () => {
    const grid = terrain((x) => (x < 30 ? 40 : 15));
    const u = standingBall(grid, 26.5);
    skid(grid, u, { x: 20, y: 0, z: 0 });
    expect(u.pos.x).toBeGreaterThan(30);
    expect(effectiveHp(u)).toBeLessThan(100);
  });
});

describe('how far a blast throws a ball on flat ground', () => {
  /** Blast `off` blocks beside a standing ball: how far the ball ends up from where it stood. */
  function thrown(strip: boolean, id: 'falcon' | 'grenade', off: number): number {
    const grid = terrain(() => 20, 128, 60, 24, strip);
    const u = standingBall(grid, 40.5);
    const x0 = u.pos.x;
    const w = WEAPONS[id];
    applyExplosion(grid, [u], { x: x0 - off, y: u.pos.y - 0.4, z: u.pos.z }, w.blastRadius, w.maxDamage, w.knockbackStrength);
    for (let i = 0; i < ticks(30) && !u.settled; i++) stepUnitMovement(grid, u, STILL, false, 0, FIXED_DT);
    return u.pos.x - x0;
  }

  it('is 5–13 blocks in 3D (owner figure)', () => {
    for (const [id, off] of [['falcon', 1.6], ['falcon', 3.5], ['grenade', 1.6], ['grenade', 3.5]] as const) {
      const d = thrown(false, id, off); // measured: 13.4, 8.9, about 10, about 6
      expect(d).toBeGreaterThanOrEqual(5);
      expect(d).toBeLessThan(13.5);
    }
  });

  it('is unchanged in Side View', () => {
    expect(thrown(true, 'falcon', 1.6)).toBeCloseTo(31.9, 0);
    expect(thrown(true, 'falcon', 3.5)).toBeCloseTo(22.6, 0);
  });
});

const team = (name: string, nations: string[]) => ({
  name,
  color: '#f00',
  isCpu: false,
  cpuDifficulty: 'normal' as const,
  nations,
});

const baseConfig = (over: Partial<MatchConfig> = {}): MatchConfig => ({
  seed: 'skid-1',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  mapSize: 'small',
  turnSeconds: 45,
  suddenDeathRound: 0,
  suddenDeathOneHp: false,
  crateIntervalTurns: 0,
  fogOfWar: false,
  teams: [team('A', ['poland']), team('B', ['germany'])],
  ...over,
});

function toActing(e: MatchEngine): void {
  for (let i = 0; i < ticks(10) && e.phase !== 'ACTING'; i++) e.step(IDLE, FIXED_DT);
  expect(e.phase).toBe('ACTING');
  e.drainEvents();
}

function stepEngine(e: MatchEngine, seconds: number, until: () => boolean = () => false): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks(seconds) && !until(); i++) {
    e.step(IDLE, FIXED_DT);
    events.push(...e.drainEvents());
  }
  return events;
}

describe('Side View strip ends (Review Focus 1)', () => {
  it.each([
    ['the left end', -1],
    ['the right end', 1],
  ])('a ball knocked toward %s skids off into the sea and drowns', (_name, dir) => {
    const e = new MatchEngine(baseConfig({ gameMode: 'side', stripStyle: 'construction', seed: 'plane-1' }));
    toActing(e);
    const g = e.grid;
    const groundAt = (x: number) => g.floorBelow(x, g.sizeY - 1, g.planeZ);
    // The outermost column standing 8 above the sea, then 3 columns inland from it.
    let x = dir < 0 ? 0 : g.sizeX - 1;
    while (groundAt(x) < e.waterLevel + 8) x -= dir;
    x -= 3 * dir;
    const u = e.units.find((v) => v.id !== e.activeUnitId)!;
    u.pos = { x: x + 0.5, y: groundAt(x) + 1 + R, z: g.planeZ };
    u.vel = { x: 0, y: 0, z: 0 };
    stepEngine(e, 0.5);
    expect(u.alive).toBe(true);
    expect(u.settled).toBe(true);

    applyKnockback(u, { x: 14 * dir, y: 0, z: 0 });
    const events = stepEngine(e, 8, () => !u.alive);
    expect(u.alive).toBe(false);
    expect(events.some((ev) => ev.type === 'UNIT_DROWNED' && ev.unitId === u.id)).toBe(true);
  });
});

describe('a knocked ball resting on a block edge', () => {
  it('settles instead of sinking and being lifted back every tick (3D)', () => {
    // Found by replaying real blasts (about 1 in 200 left a ball like this): the ball balances on one block's corner.
    const grid = new VoxelGrid(32, 32, 32);
    grid.set(17, 16, 17, VoxelMaterial.ROCK);
    const u = ball({ x: 16.2, y: 17.1, z: 16.6 });
    u.grounded = true;
    u.moveState = 'knocked';
    for (let i = 0; i < ticks(3) && !u.settled; i++) stepUnitMovement(grid, u, STILL, false, 0, FIXED_DT);
    expect(u.settled).toBe(true);
    expect(u.moveState).toBe('normal');
  });
});

describe('balls that were not knocked do not skid', () => {
  it('a jump landing at 9.5 sideways stops as today', () => {
    const grid = terrain(() => 9, 64, 32, 12);
    const u = standingBall(grid, 10.5);
    u.vel.x = 9.5;
    stepUnitMovement(grid, u, STILL, true, 0, FIXED_DT);
    run(grid, u, 5);
    expect(u.pos.x).toBeCloseTo(PINNED_JUMP_REST_X, 9);
    expect(u.moveState).not.toBe('knocked');
  });

  it('a still ball on a 1:1 slope does not creep over 5 s', () => {
    const grid = terrain(stairs(1, 1, 60), 64, 70);
    const u = standingBall(grid, 30.5);
    const before = { ...u.pos };
    run(grid, u, 5);
    expect(u.pos).toEqual(before);
  });

  it.each([
    ['downhill', 1, () => PINNED_WALK_DOWN],
    ['uphill', -1, () => PINNED_WALK_UP],
  ])('a ball walking %s a 1:3 slope moves as today', (_name, dir, pinned) => {
    const grid = terrain(stairs(1, 3, 60), 128, 70);
    const u = standingBall(grid, 60.5);
    run(grid, u, 1, { x: dir, z: 0 });
    const walked = [u.pos.x, u.pos.y];
    run(grid, u, 2);
    expect([...walked, u.pos.x, u.pos.y].map((v) => +v.toFixed(9))).toEqual(pinned());
  });
});

describe('walk input while knocked', () => {
  it('moveX does not change velocity until the ball settles; then walking works', () => {
    const grid = flat();
    const pushed = standingBall(grid, 20.5);
    const twin = standingBall(grid, 20.5);
    applyKnockback(pushed, { x: 10, y: 5, z: 0 });
    applyKnockback(twin, { x: 10, y: 5, z: 0 });
    let knockedTicks = 0;
    while (pushed.moveState === 'knocked' && knockedTicks < ticks(10)) {
      stepUnitMovement(grid, pushed, { x: -1, z: 0.5 }, false, 0, FIXED_DT);
      stepUnitMovement(grid, twin, STILL, false, 0, FIXED_DT);
      expect(pushed.vel).toEqual(twin.vel);
      knockedTicks++;
    }
    expect(knockedTicks).toBeGreaterThan(ticks(0.5));
    expect(pushed.settled).toBe(true);
    const x = pushed.pos.x;
    run(grid, pushed, 0.5, { x: -1, z: 0 });
    expect(x - pushed.pos.x).toBeGreaterThan(3);
  });
});

function makeFlatArena(): VoxelGrid {
  const grid = new VoxelGrid(128, 64, 128);
  for (let z = 8; z < 120; z++) {
    for (let x = 8; x < 120; x++) {
      for (let y = 0; y <= 16; y++) grid.set(x, y, z, VoxelMaterial.DIRT);
    }
  }
  return grid;
}

/** A flat classic arena in ACTING: the active ball at x 40.5 facing +x, the enemy `gap` blocks ahead. */
function arena(gap: number): { e: MatchEngine; active: UnitState; enemy: UnitState } {
  const e = new MatchEngine(baseConfig(), makeFlatArena());
  toActing(e);
  const active = e.getActiveUnit()!;
  const enemy = e.units.find((u) => u.id !== active.id)!;
  const y = 17 + R;
  for (const [u, x] of [
    [active, 40.5],
    [enemy, 40.5 + gap],
  ] as const) {
    u.pos = { x, y, z: 64.5 };
    u.vel = { x: 0, y: 0, z: 0 };
    u.grounded = true;
    u.settled = true;
    u.fallStartY = y;
  }
  active.aimYaw = Math.PI / 2;
  active.yaw = Math.PI / 2;
  active.aimPitch = 0;
  e.wind = { x: 0, z: 0, strength: 0, angle: 0 };
  return { e, active, enemy };
}

describe('the turn waits for skidding balls', () => {
  it('RESOLVING does not finish while any unit is knocked and moving', () => {
    const { e, enemy } = arena(2);
    e.selectWeapon('poke');
    e.step(FIRE, FIXED_DT);
    expect(e.phase).toBe('RESOLVING');
    expect(enemy.moveState).toBe('knocked');
    let skiddingTicks = 0;
    for (let i = 0; i < ticks(10) && e.phase === 'RESOLVING'; i++) {
      e.step(IDLE, FIXED_DT);
      const moving = e.units.some(
        (u) => u.alive && u.moveState === 'knocked' && Math.hypot(u.vel.x, u.vel.y, u.vel.z) > 0.08,
      );
      if (moving) {
        skiddingTicks++;
        expect(e.phase).toBe('RESOLVING');
      }
    }
    expect(skiddingTicks).toBeGreaterThan(ticks(0.5));
    expect(e.phase).not.toBe('RESOLVING');
    expect(enemy.moveState).toBe('normal');
    expect(enemy.pos.x - 42.5).toBeGreaterThan(4);
  });
});

describe('every knock site sets knocked', () => {
  /** Fires `weapon` at the enemy `gap` blocks ahead, stepping up to 2 s until the enemy is knocked; its speed then. */
  function speedWhenKnockedBy(weapon: WeaponId, gap: number): number | null {
    const { e, enemy } = arena(gap);
    e.teams[e.activeTeamIndex].ammo[weapon] = 5;
    e.selectWeapon(weapon);
    expect(e.selectedWeapon).toBe(weapon);
    e.step(FIRE, FIXED_DT);
    for (let i = 0; i < ticks(2) && enemy.moveState !== 'knocked'; i++) e.step(IDLE, FIXED_DT);
    return enemy.moveState === 'knocked' ? Math.hypot(enemy.vel.x, enemy.vel.y, enemy.vel.z) : null;
  }
  const knockedBy = (weapon: WeaponId, gap: number) => speedWhenKnockedBy(weapon, gap) !== null;

  it.each([
    ['smg', 12],
    ['blowtorch', 2.5],
    ['sniper', 20],
    ['shotgun', 12],
    ['bat', 2],
    ['uppercut', 2],
    ['poke', 2],
    ['battle_axe', 2],
  ] as const)('%s', (weapon, gap) => {
    expect(knockedBy(weapon, gap)).toBe(true);
  });

  it('guns push at 0.76 in 3D, melee at full strength', () => {
    expect(speedWhenKnockedBy('sniper', 12)).toBeCloseTo(WEAPONS.sniper.knockbackStrength * 0.76, 0);
    expect(speedWhenKnockedBy('poke', 2)).toBeCloseTo(WEAPONS.poke.knockbackStrength, 0);
  });

  it('explosions', () => {
    const grid = flat();
    const u = standingBall(grid, 20.5);
    applyExplosion(grid, [u], { x: 18.5, y: 10.5, z: 6.5 }, 2, 20, 12);
    expect(u.moveState).toBe('knocked');
  });

  it('fire embers', () => {
    const grid = flat();
    const u = standingBall(grid, 20.5);
    const hazards = new HazardSystem();
    hazards.fireEmbers.push({
      id: 'ember',
      ownerTeamIndex: 0,
      pos: { x: 20.2, y: 10.1, z: 6.5 },
      vel: { x: 0, y: 0, z: 0 },
      life: 3,
      maxLife: 3,
      grounded: true,
      lastScorchedKey: null,
      burnCooldowns: {},
    });
    const none = () => {};
    hazards.step(FIXED_DT, grid, [u], [], 0, { x: 0, z: 0 }, {
      onFireDamage: none,
      onGasPoison: none,
      onMineTriggered: none,
    });
    expect(u.moveState).toBe('knocked');
  });

  const disasterCallbacks: DisasterCallbacks = {
    explode: () => {},
    directDamage: () => {},
    spawnMeteor: () => {},
    emit: () => {},
  };

  it('the orbital laser', () => {
    const grid = flat();
    const u = standingBall(grid, 20.5);
    const rng = createRng('laser');
    const laser = new DisasterSystem();
    laser.start('orbital_laser', u, { x: 19.5, y: 10, z: 6.5 }, grid, 0, rng);
    for (let i = 0; i < ticks(LASER_LOCK + 0.1); i++) laser.step(FIXED_DT, grid, [u], 0, rng, 1, disasterCallbacks);
    expect(u.moveState).toBe('knocked');
  });
});

describe('earthquake jolts push as before and never start a skid', () => {
  const none = () => {};
  const callbacks: DisasterCallbacks = { explode: none, directDamage: none, spawnMeteor: none, emit: none };

  /** Open flat ground, solid up to y = 9: a 3D board or an 8-deep strip. */
  function openGround(strip: boolean): VoxelGrid {
    const grid = strip ? new VoxelGrid(256, 32, 8, { strip: true }) : new VoxelGrid(256, 32, 256);
    for (let x = 0; x < grid.sizeX; x++) {
      for (let z = 0; z < grid.sizeZ; z++) {
        for (let y = 0; y <= 9; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    return grid;
  }

  it.each([
    ['3D', false],
    ['a strip', true],
  ])('in %s a whole quake leaves no ball knocked and pushes it as far as today', (_name, strip) => {
    const grid = openGround(strip);
    const z = strip ? grid.planeZ : 128.5;
    const pushes: number[] = [];
    for (let seed = 0; seed < 20; seed++) {
      const u = ball({ x: 128.5, y: 10 + R, z });
      run(grid, u, 1);
      const start = { ...u.pos };
      const rng = createRng(`quake-${seed}`);
      const quake = new DisasterSystem();
      quake.start('earthquake', u, { x: 0, y: 0, z: 0 }, grid, 0, rng);
      for (let i = 0; i < ticks(4); i++) {
        quake.step(FIXED_DT, grid, [u], 0, rng, 1, callbacks);
        stepUnitMovement(grid, u, STILL, false, 0, FIXED_DT);
        expect(u.moveState).not.toBe('knocked');
      }
      expect(quake.hasActiveDisasters()).toBe(false);
      run(grid, u, 3);
      expect(u.settled).toBe(true);
      pushes.push(Math.hypot(u.pos.x - start.x, u.pos.z - start.z));
    }
    pushes.sort((a, b) => a - b);
    // About 20 blocks before skidding existed; with a skid on every jolt it was about 122.
    expect(pushes[10]).toBeLessThan(30);
  });

  it('leaves a ball that something else knocked still knocked', () => {
    const grid = flat();
    const u = standingBall(grid, 20.5);
    applyKnockback(u, { x: 5, y: 0, z: 0 });
    const rng = createRng('quake');
    const quake = new DisasterSystem();
    quake.start('earthquake', u, { x: 0, y: 0, z: 0 }, grid, 0, rng);
    quake.step(FIXED_DT, grid, [u], 0, rng, 1, callbacks);
    expect(u.moveState).toBe('knocked');
  });
});

describe('Forts skids the same (owner choice B)', () => {
  it('a Forts engine slides a knocked ball as far as plain flat ground does', () => {
    const e = new MatchEngine(
      baseConfig({
        gameMode: 'forts',
        fortTemplate: 'twin_citadels',
        superWeapons: 'crates',
        teams: [team('A', ['poland', 'usa']), team('B', ['uk', 'france'])],
      }),
    );
    toActing(e);
    // A clear platform high above the forts: solid at y = 50, x 30..90, z 60..68.
    for (let x = 30; x <= 90; x++) for (let z = 60; z <= 68; z++) e.grid.set(x, 50, z, VoxelMaterial.ROCK);
    const u = e.units.find((v) => v.id !== e.activeUnitId)!;
    u.pos = { x: 40.5, y: 51 + R, z: 64.5 };
    u.vel = { x: 0, y: 0, z: 0 };
    stepEngine(e, 1);
    expect(u.settled).toBe(true);

    applyKnockback(u, { x: 14, y: 0, z: 0 });
    stepEngine(e, 5, () => u.settled);
    const forts = u.pos.x - 40.5;

    const grid = flat();
    const plain = skid(grid, standingBall(grid, 40.5), { x: 14, y: 0, z: 0 });
    expect(forts).toBeGreaterThan(2);
    expect(forts).toBeCloseTo(plain, 3);
    expect(u.moveState).toBe('normal');
  });
});

describe('moveState in snapshots', () => {
  it('is sent to clients, and a snapshot without it still parses', () => {
    const { e, enemy } = arena(2);
    applyKnockback(enemy, { x: 5, y: 0, z: 0 });
    const tick = (snapshot: unknown) => JSON.stringify({ type: 'match_tick', tick: 1, snapshot, events: [] });

    const snap = buildTeamSnapshot(e, 0);
    const parsed = parseServerMessage(tick(snap));
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.msg.type === 'match_tick') {
      expect(parsed.msg.snapshot.units.find((u) => u.id === enemy.id)?.moveState).toBe('knocked');
    }

    const without = { ...snap, units: snap.units.map(({ moveState: _m, ...u }) => u) };
    expect(parseServerMessage(tick(without)).ok).toBe(true);
    const bad = { ...snap, units: snap.units.map((u) => ({ ...u, moveState: 'flying' })) };
    expect(parseServerMessage(tick(bad)).ok).toBe(false);
  });
});

// Baselines for balls that were never knocked, measured with these helpers on 4a8814d, before skidding existed.
const PINNED_JUMP_REST_X = 17.246088416198514;
/** [x, y] after walking 1 s, then [x, y] after standing 2 s. */
const PINNED_WALK_DOWN = [69.233285946, 39.887984334, 70.700484535, 38.9];
const PINNED_WALK_UP = [51.369444444, 45.820677039, 50.767099247, 45.9];
