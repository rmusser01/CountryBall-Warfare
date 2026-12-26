import { describe, expect, it } from 'vitest';
import {
  FIXED_DT, UNIT_COLLISION_RADIUS, VoxelMaterial,
  type MatchConfig, type PlayerInput, type SimEvent, type UnitState, type Vec3, type WeaponId,
} from '../../src/sim/game/Types';
import { crateWeaponPool } from '../../src/sim/game/engine/Items';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { isSubmerged } from '../../src/sim/physics/Shoes';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { applyKnockback, stepUnitMovement } from '../../src/sim/physics/PhysicsStepper';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { LocalMatchSession } from '../../src/net/MatchSession';

const R = UNIT_COLLISION_RADIUS;
const { GRASS, SAND, ICE, OIL, ROCK } = VoxelMaterial;
type ShoeId = NonNullable<UnitState['shoes']>['kind'];
const SHOES: ShoeId[] = ['running_shoes', 'ice_shoes', 'water_shoes', 'climbing_shoes'];

const between = (v: number, lo: number, hi: number) => {
  expect(v).toBeGreaterThan(lo);
  expect(v).toBeLessThan(hi);
};

// --- A ball on its own -------------------------------------------------------------------------

/** Ground whose top solid block in column x is `top(x)`. */
function ground(mat: VoxelMaterial, top: (x: number) => number = () => 9, strip = false): VoxelGrid {
  const grid = strip ? new VoxelGrid(160, 64, 8, { strip: true }) : new VoxelGrid(160, 64, 40);
  for (let x = 0; x < grid.sizeX; x++) {
    for (let z = 0; z < (strip ? 1 : grid.sizeZ); z++) {
      for (let y = 0; y <= top(x); y++) grid.set(x, y, z, mat);
    }
  }
  return grid;
}

function ballAt(grid: VoxelGrid, x: number, kind?: ShoeId): UnitState {
  const z = grid.strip ? grid.planeZ : 10.5;
  const y = grid.floorBelow(x, grid.sizeY - 1, z) + 1 + R;
  return {
    id: 'u1', teamIndex: 0, nationId: 'poland', name: 'Poland', hp: 100, maxHp: 100, alive: true,
    poisoned: false, frozen: false, pos: { x, y, z }, vel: { x: 0, y: 0, z: 0 }, yaw: 0, aimYaw: 0,
    aimPitch: 0, grounded: true, settled: false, sleepTimer: 0, fallStartY: y, eyeState: 'idle', hurtTimer: 0,
    capsuleRadius: 1.2, capsuleHeight: 2.4, shoes: kind && { kind, turns: 2 },
  };
}

const RIGHT = { x: 1, z: 0 };
const STILL = { x: 0, z: 0 };
const step = (grid: VoxelGrid, u: UnitState, move = STILL, water = 0) =>
  stepUnitMovement(grid, u, move, false, water, FIXED_DT, 1, true);
/** Steps until `done`, for at most `seconds`: the seconds it took. */
function walk(grid: VoxelGrid, u: UnitState, move: { x: number; z: number }, seconds: number, done = () => false, water = 0): number {
  let t = 0;
  for (; t < seconds && !done(); t += FIXED_DT) step(grid, u, move, water);
  return t;
}

describe('running shoes', () => {
  it.each([[GRASS, 14.25], [SAND, 10.69]])('walk half as fast again on block %i', (mat, speed) => {
    const grid = ground(mat);
    const u = ballAt(grid, 20.5, 'running_shoes');
    walk(grid, u, RIGHT, 1);
    expect(u.vel.x).toBeCloseTo(speed, 1);
  });
});

describe('ice shoes', () => {
  const slide = (mat: VoxelMaterial, kind: ShoeId | undefined, knock: boolean, strip: boolean) => {
    const grid = ground(mat, undefined, strip);
    const u = ballAt(grid, 20.5, kind);
    if (knock) applyKnockback(u, { x: 14, y: 5, z: 0 });
    else walk(grid, u, RIGHT, 1);
    const x0 = u.pos.x;
    walk(grid, u, STILL, 20, () => u.settled);
    expect(u.settled).toBe(true);
    return u.pos.x - x0;
  };

  it.each([[true, false], [true, true], [false, false], [false, true]])('make ice like grass (hit: %s, Side View: %s)', (knock, strip) => {
    expect(slide(ICE, 'ice_shoes', knock, strip)).toBeCloseTo(slide(GRASS, undefined, knock, strip), 5);
    expect(slide(ICE, undefined, knock, strip)).toBeGreaterThan(slide(GRASS, undefined, knock, strip) + 1);
  });

  it('do nothing on oil', () => {
    expect(slide(OIL, 'ice_shoes', true, false)).toBeCloseTo(slide(OIL, undefined, true, false), 5);
  });
});

describe('water shoes', () => {
  it('stand 6 blocks deep but not 7', () => {
    for (const [water, alive] of [[16, true], [17, false]] as const) {
      const grid = ground(ROCK); // the ball's feet are at 10
      const u = ballAt(grid, 20.5, 'water_shoes');
      walk(grid, u, STILL, 0.5, undefined, water);
      expect(u.alive).toBe(alive);
    }
    const bare = ballAt(ground(ROCK), 20.5);
    walk(ground(ROCK), bare, STILL, 0.5, undefined, 16);
    expect(bare.alive).toBe(false);
  });

  it.each([false, true])('walk down into a sea 6 deep, across and out again (Side View: %s)', (strip) => {
    // Land at 18, steps of one block down to a seabed at 10, and up again; the sea stands at 16.
    const grid = ground(ROCK, (x) => Math.max(9, 17 - Math.max(0, Math.min(x - 25, 95 - x))), strip);
    const u = ballAt(grid, 20.5, 'water_shoes');
    walk(grid, u, RIGHT, 15, () => u.pos.x > 100, 16);
    expect(u.alive).toBe(true);
    expect(u.pos.x).toBeGreaterThan(100);
  });
});

describe('climbing shoes', () => {
  const wallAt30 = (h: number, strip = false) => ground(ROCK, (x) => (x < 30 ? 9 : 9 + h), strip);

  it.each([false, true])('go up a 12-block wall and over the top (Side View: %s)', (strip) => {
    const grid = wallAt30(12, strip);
    const u = ballAt(grid, 27.5, 'climbing_shoes');
    between(walk(grid, u, RIGHT, 8, () => u.grounded && u.pos.y > 21), 2, 4);
    const bare = ballAt(grid, 27.5);
    walk(grid, bare, RIGHT, 4);
    expect(bare.pos.y).toBeLessThan(12);
  });

  it('do not climb a wall the ball only brushes along', () => {
    const grid = wallAt30(12);
    const u = ballAt(grid, 27.5, 'climbing_shoes');
    walk(grid, u, { x: 0.5, z: 0.87 }, 2);
    expect(u.pos.z).toBeGreaterThan(20);
    expect(u.pos.y).toBeLessThan(11.1);
  });

  it('are stopped by an overhang', () => {
    const grid = wallAt30(30);
    for (let x = 26; x < 30; x++) for (let z = 0; z < grid.sizeZ; z++) grid.set(x, 20, z, ROCK);
    const u = ballAt(grid, 24.5, 'climbing_shoes');
    walk(grid, u, RIGHT, 6);
    between(u.pos.y, 17, 20);
  });

  it('let go when the key is let go, and the fall counts from there', () => {
    const grid = wallAt30(30);
    const u = ballAt(grid, 28.5, 'climbing_shoes');
    const y0 = u.pos.y;
    walk(grid, u, RIGHT, 8, () => u.pos.y > y0 + 19);
    let hurt = 0;
    for (let i = 0; i < 240; i++) hurt += step(grid, u).fallDamage;
    expect(u.pos.y).toBeCloseTo(y0, 1);
    between(hurt, 10, 16); // 19 to 20 blocks, of which 14 are free, at 2.5 each
  });

  it('walk up one-block steps exactly as without shoes', () => {
    const grid = ground(ROCK, (x) => 9 + Math.max(0, Math.min(20, Math.floor((x - 25) / 2))));
    const [a, b] = [ballAt(grid, 20.5), ballAt(grid, 20.5, 'climbing_shoes')];
    for (let i = 0; i < 300; i++) {
      step(grid, a, RIGHT);
      step(grid, b, RIGHT);
      expect(b.pos).toEqual(a.pos);
    }
    expect(a.pos.y).toBeGreaterThan(29);
  });

  it('walk over hills of one-block steps exactly as without shoes, in every direction', () => {
    for (const [a, b, p, q] of [[5, 4, 0, 1], [8, 6, 2, 3], [4, 8, 4, 0.5], [6, 6, 1, 5]]) {
      const grid = new VoxelGrid(100, 64, 60);
      const height = (x: number, z: number) => Math.round(24 + a * Math.sin(x / (a * 1.8) + p) + b * Math.sin(z / (b * 1.8) + q));
      for (let x = 0; x < 100; x++) for (let z = 0; z < 60; z++) for (let y = 0; y <= height(x, z); y++) grid.set(x, y, z, GRASS);
      for (let i = 0; i < 16; i++) {
        const move = { x: Math.cos((i * Math.PI) / 8 + 0.2), z: Math.sin((i * Math.PI) / 8 + 0.2) };
        const [bare, shod] = [ballAt(grid, 50.5), ballAt(grid, 50.5, 'climbing_shoes')];
        for (const u of [bare, shod]) {
          u.pos.z = 30.5;
          u.pos.y = u.fallStartY = grid.floorBelow(50.5, 63, 30.5) + 1 + R;
          walk(grid, u, move, 2);
        }
        expect(shod.pos, `hill ${a} ${b}, direction ${i}`).toEqual(bare.pos);
      }
    }
  });

  it('do not hold a ball that was knocked against the wall', () => {
    const grid = wallAt30(12);
    const u = ballAt(grid, 28.5, 'climbing_shoes');
    applyKnockback(u, { x: 12, y: 3, z: 0 });
    let top = 0;
    walk(grid, u, RIGHT, 1, () => { top = Math.max(top, u.pos.y); return u.settled; });
    expect(top).toBeLessThan(13);
  });
});

// --- In a match ----------------------------------------------------------------------------------

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const SEABED = 9; // its top block; the sea stands at 16, land at 18

/** Two teams of two on flat land (x < 80), with a sea 6 deep beyond x = 90. */
function match(more: Partial<MatchConfig> = {}, mat: VoxelMaterial = GRASS): MatchEngine {
  const grid = new VoxelGrid(128, 64, 40);
  for (let x = 0; x < 128; x++) {
    for (let z = 0; z < 40; z++) {
      for (let y = 0; y <= Math.max(SEABED, Math.min(17, 97 - x)); y++) grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : mat);
    }
  }
  const team = (name: string, color: string) => ({ name, color, isCpu: false, cpuDifficulty: 'normal' as const, nations: ['poland', 'usa'] });
  const engine = new MatchEngine({
    seed: 'shoes', preset: 'shattered_archipelago', biome: 'temperate', turnSeconds: 45, retreatSeconds: 5, suddenDeathRound: 0,
    suddenDeathOneHp: false, crateIntervalTurns: 0, superWeapons: 'sandbox', teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')], ...more,
  }, grid);
  engine.waterLevel = 16;
  engine.units.forEach((u, i) => place(u, { x: 10.5 + i * 8, y: 18 + R, z: 10.5 + i * 5 }));
  toActing(engine);
  return engine;
}

function place(u: UnitState, pos: Vec3): void {
  u.pos = { ...pos };
  u.vel = { x: 0, y: 0, z: 0 };
  u.fallStartY = pos.y;
  u.grounded = true;
  u.settled = true;
  u.moveState = 'normal';
}
const intoTheSea = (u: UnitState) => place(u, { x: 110.5, y: SEABED + 1 + R, z: 20.5 });

function run(engine: MatchEngine, ticks: number, input: Partial<PlayerInput> = {}, done = () => false): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks && !done(); i++) {
    engine.step({ ...IDLE, ...input }, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}
const toActing = (engine: MatchEngine) => run(engine, 900, {}, () => engine.phase === 'ACTING');
/** Ends the turn and goes on to the next one's play. */
function endTurn(engine: MatchEngine): SimEvent[] {
  engine.skipTurn();
  return [...run(engine, 1, {}), ...run(engine, 900, {}, () => engine.phase === 'ACTING' || engine.phase === 'MATCH_OVER')];
}
function use(engine: MatchEngine, weapon: WeaponId): void {
  engine.selectWeapon(weapon);
  expect(engine.selectedWeapon).toBe(weapon);
  run(engine, 1, { fireHeld: true });
  run(engine, 1);
}
const stock = (engine: MatchEngine, team = 0) => SHOES.map((id) => engine.teams[team].ammo[id]);

describe('putting shoes on', () => {
  it.each(SHOES)('%s: Fire puts them on, costs one, and leaves the shot', (kind) => {
    const engine = match({}, ICE);
    const u = engine.getActiveUnit()!;
    const before = engine.teams[0].ammo[kind];
    use(engine, kind);
    expect(u.shoes).toEqual({ kind, turns: 2 });
    expect(engine.teams[0].ammo[kind]).toBe(before - 1);
    expect(engine.phase).toBe('ACTING');
    use(engine, 'shotgun');
    expect(engine.shotgunShotsLeft).toBe(1);
  });

  it('stay on through the other turns and come off after the ball\'s next own turn', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'running_shoes');
    endTurn(engine);
    let others = 0;
    for (; engine.getActiveUnit() !== u; others++) {
      expect(u.shoes).toEqual({ kind: 'running_shoes', turns: 1 });
      endTurn(engine);
    }
    expect(others).toBe(3);
    expect(u.shoes).toEqual({ kind: 'running_shoes', turns: 1 });
    endTurn(engine);
    expect(u.shoes).toBeUndefined();
  });

  it('gear is not counted as a shot, but does settle which ball plays the turn', () => {
    for (const gear of ['running_shoes', 'low_gravity', 'double_damage', 'radar'] as const) {
      const engine = match({ ballSelect: true });
      engine.teams[0].ammo[gear] = 1;
      use(engine, gear);
      expect([gear, engine.stats.shotsFired, engine.cycleUnit()]).toEqual([gear, 0, false]);
      use(engine, 'shotgun');
      expect(engine.stats.shotsFired).toBe(1);
    }
  });

  it('a new pair replaces the old one, and the worn pair cannot be picked again', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'running_shoes');
    engine.selectWeapon('running_shoes');
    expect(engine.selectedWeapon).not.toBe('running_shoes');
    expect(engine.teams[0].ammo.running_shoes).toBe(1);
    use(engine, 'climbing_shoes');
    expect(u.shoes).toEqual({ kind: 'climbing_shoes', turns: 2 });
    expect(engine.teams[0].ammo.running_shoes).toBe(1);
  });

  it('commits the ball: no switching to another one afterwards', () => {
    const engine = match({ ballSelect: true });
    use(engine, 'climbing_shoes');
    expect(engine.cycleUnit()).toBe(false);
  });
});

describe('the stock of shoes', () => {
  it('is 2 running, 1 ice, 1 water, 2 climbing, with ice shoes only where there is ice', () => {
    expect(stock(match({}, ICE))).toEqual([2, 1, 1, 2]);
    expect(stock(match({}, GRASS))).toEqual([2, 0, 1, 2]);
    expect(stock(match({ ammo: { ice_shoes: 3 } }, GRASS))).toEqual([2, 3, 1, 2]);
  });

  it('has all four in crates, ice shoes only where there is ice', () => {
    for (const mat of [ICE, GRASS]) {
      const engine = match({}, mat);
      const pool = crateWeaponPool(engine);
      expect(SHOES.filter((id) => pool.includes(id))).toEqual(SHOES.filter((id) => mat === ICE || id !== 'ice_shoes'));
    }
  });
});

describe('jumping in running shoes', () => {
  /** Blocks from take-off to landing after walking a second. */
  const jump = (shoes: boolean, longJump: boolean) => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    if (shoes) use(engine, 'running_shoes');
    place(u, { x: 10.5, y: 18 + R, z: 20.5 });
    run(engine, 40, { moveX: 1 });
    const x0 = u.pos.x;
    run(engine, 1, { moveX: 1, jump: true, longJump });
    expect(u.grounded).toBe(false);
    run(engine, 200, { moveX: 1 }, () => u.grounded);
    return u.pos.x - x0;
  };

  it('goes half as far again, walking jump or long jump', () => {
    between(jump(false, false), 7, 9);
    between(jump(true, false), 11, 13);
    between(jump(false, true), 11, 13);
    between(jump(true, true), 17, 19);
  });
});

describe('a turn under water', () => {
  const drowned = (events: SimEvent[]) => events.filter((e) => e.type === 'UNIT_DROWNED').length;

  it('must end ashore the last time: time up or skipped, the ball drowns once and the match goes on', () => {
    for (const timeUp of [true, false]) {
      const engine = match();
      const u = engine.getActiveUnit()!;
      use(engine, 'water_shoes');
      u.shoes!.turns = 1;
      intoTheSea(u);
      expect(drowned(run(engine, 60))).toBe(0);
      if (timeUp) engine.turnTimer = 0.01;
      const events = timeUp ? run(engine, 900, {}, () => engine.getActiveUnit() !== u && engine.phase === 'ACTING') : endTurn(engine);
      expect(drowned(events)).toBe(1);
      expect(u.alive).toBe(false);
      expect(engine.phase).toBe('ACTING');
      expect(engine.activeTeamIndex).toBe(1);
    }
  });

  it('must end ashore after a shot too, retreat included', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'water_shoes');
    use(engine, 'bat');
    expect(engine.phase).toBe('RETREAT');
    u.shoes!.turns = 1;
    intoTheSea(u);
    const events = run(engine, 900, {}, () => engine.phase === 'ACTING');
    expect(drowned(events)).toBe(1);
    expect(engine.activeTeamIndex).toBe(1);
  });

  it('a ball knocked in on another turn has until the end of its own next one', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'water_shoes');
    endTurn(engine);
    intoTheSea(u);
    while (engine.getActiveUnit() !== u) expect(drowned(endTurn(engine))).toBe(0);
    expect(u.alive).toBe(true);
    run(engine, 600, { moveX: -1 }, () => u.pos.x < 75);
    expect(drowned(endTurn(engine))).toBe(0);
    expect(u.alive).toBe(true);
    expect(u.shoes).toBeUndefined();
  });

  it('is survived when the sea rises over the ball, up to 6 blocks', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'water_shoes');
    engine.raiseWaterLevel(8); // 24: land at 18 is 6 under
    expect(u.alive).toBe(true);
    expect(engine.units.filter((o) => o.alive)).toEqual([u]);
  });

  const target = { x: 30.5, y: 18, z: 20.5 };
  const UP = { x: 0, y: 1, z: 0 };
  it.each<[WeaponId, (e: MatchEngine) => unknown]>([
    ['shotgun', (e) => { run(e, 1, { fireHeld: true }); return e.shotgunShotsLeft < 2; }],
    ['bazooka', (e) => { run(e, 20, { fireHeld: true }); return e.isCharging; }],
    ['dynamite', (e) => { run(e, 1, { fireHeld: true }); return e.projectiles.length > 0; }],
    ['jetpack', (e) => { run(e, 1, { fireHeld: true }); return e.activeTool !== null; }],
    ['running_shoes', (e) => { run(e, 1, { fireHeld: true }); return e.getActiveUnit()!.shoes?.kind === 'running_shoes'; }],
    ['airstrike', (e) => e.fireAirstrike(target, 0)],
    ['napalm_strike', (e) => e.fireNapalmStrike(target, 0)],
    ['obelisk', (e) => e.fireSuperStrike(target)],
    ['teleport', (e) => e.executeTeleport(target, UP)],
    ['girder', (e) => e.placeSteelBridge({ x: 40.5, y: 24, z: 20.5 }, 0, 'flat')],
  ])('%s works ashore but not under water', (weapon, fire) => {
    for (const under of [false, true]) {
      const engine = match();
      const u = engine.getActiveUnit()!;
      use(engine, 'water_shoes');
      if (under) intoTheSea(u);
      engine.selectWeapon(weapon);
      expect(engine.selectedWeapon).toBe(weapon);
      const { shotsFired } = engine.stats;
      expect(Boolean(fire(engine))).toBe(!under);
      if (under) expect(engine.stats.shotsFired).toBe(shotsFired);
      expect(u.alive).toBe(true);
    }
  });

  it('gear that is running when the ball goes under switches off', () => {
    for (const tool of ['jetpack', 'parachute', 'rope', 'blowtorch', 'drill'] as const) {
      const engine = match();
      const u = engine.getActiveUnit()!;
      use(engine, 'water_shoes');
      if (tool === 'parachute') engine.activeTool = { kind: 'parachute' };
      else if (tool === 'rope') {
        engine.activeTool = { kind: 'rope', pivots: [{ x: 110.5, y: 30, z: 20.5 }], length: 25, swung: true, standing: false, restTime: 0, pull: 0, reeling: false };
      } else use(engine, tool);
      expect(engine.activeTool?.kind).toBe(tool);
      intoTheSea(u);
      run(engine, 2);
      expect(engine.activeTool).toBeNull();
      // A blowtorch or drill was this turn's attack.
      expect(engine.phase).toBe(tool === 'blowtorch' || tool === 'drill' ? 'RETREAT' : 'ACTING');
      expect(u.alive).toBe(true);
    }
  });
});

describe('getting into the water, and out', () => {
  it('water breaks a fall, so a ball can walk off a cliff into the sea', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'water_shoes');
    for (let x = 60; x < 80; x++) for (let z = 0; z < 40; z++) for (let y = 18; y < 24; y++) engine.grid.set(x, y, z, ROCK);
    for (let x = 80; x < 98; x++) for (let z = 0; z < 40; z++) for (let y = SEABED + 1; y < 24; y++) engine.grid.set(x, y, z, VoxelMaterial.AIR);
    place(u, { x: 75.5, y: 24 + R, z: 20.5 }); // 8 above the sea, 14 above its bed
    run(engine, 180, { moveX: 1 }, () => u.grounded && u.pos.y < 12);
    run(engine, 30);
    expect(u.pos.y).toBeLessThan(12);
    expect(engine.phase).toBe('ACTING');
    expect(u.alive).toBe(true);
    expect(u.pendingDamage || 0).toBe(0);
  });

  it('an armed Glide Chute stays packed under water', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'water_shoes');
    use(engine, 'parachute');
    expect(engine.parachuteArmed).toBe(true);
    const left = engine.teams[0].ammo.parachute;
    intoTheSea(u);
    run(engine, 1, { jump: true });
    run(engine, 90);
    expect(engine.teams[0].ammo.parachute).toBe(left);
    expect(engine.parachuteUsedThisTurn).toBe(false);
  });

  it('Ball Select cannot leave a ball behind on the seabed', () => {
    const engine = match({ ballSelect: true });
    const u = engine.getActiveUnit()!;
    u.shoes = { kind: 'water_shoes', turns: 2 };
    intoTheSea(u);
    run(engine, 2);
    expect(engine.cycleUnit()).toBe(false);
    place(u, { x: 30.5, y: 18 + R, z: 20.5 });
    run(engine, 2);
    expect(engine.cycleUnit()).toBe(true);
  });

  it('a computer player that takes over a ball under water walks it ashore and plays on', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'water_shoes');
    intoTheSea(u);
    engine.teams[0].isCpu = true;
    const cpu = new CpuPlanner();
    cpu.resetForTurn(engine);
    const session = new LocalMatchSession(engine, cpu);
    const drive = (ticks: number, done: () => boolean) => {
      for (let i = 0; i < ticks && !done(); i++) session.step(FIXED_DT, null);
    };
    drive(600, () => !isSubmerged(u, engine.waterLevel));
    expect(isSubmerged(u, engine.waterLevel)).toBe(false);
    expect(u.alive).toBe(true);
    expect(engine.phase).toBe('ACTING');
    expect(engine.stats.shotsFired).toBe(0);
    drive(1200, () => engine.stats.shotsFired > 0 || engine.phase !== 'ACTING');
    expect(engine.stats.shotsFired).toBeGreaterThan(0);
    drive(1800, () => engine.getActiveUnit() !== u);
    expect(u.alive).toBe(true);
  });
});

describe('a long jump in climbing shoes', () => {
  it.each([false, true])('catches the wall it runs into (long jump: %s)', (longJump) => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'climbing_shoes');
    for (let x = 38; x < 60; x++) for (let z = 0; z < 40; z++) for (let y = 1; y < 34; y++) engine.grid.set(x, y, z, x < 45 ? VoxelMaterial.AIR : ROCK);
    place(u, { x: 30.5, y: 18 + R, z: 20.5 });
    run(engine, 120, { moveX: 1 }, () => u.pos.x > 36.8);
    run(engine, 1, { moveX: 1, jump: true, longJump });
    run(engine, 360, { moveX: 1 }, () => !u.alive || (u.grounded && u.pos.y > 34));
    expect(u.alive).toBe(true);
    expect(u.pos.y).toBeGreaterThan(34);
  });

  it('without them the wall still ends in a fall', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    for (let x = 38; x < 60; x++) for (let z = 0; z < 40; z++) for (let y = 1; y < 34; y++) engine.grid.set(x, y, z, x < 45 ? VoxelMaterial.AIR : ROCK);
    place(u, { x: 30.5, y: 18 + R, z: 20.5 });
    run(engine, 120, { moveX: 1 }, () => u.pos.x > 36.8);
    run(engine, 1, { moveX: 1, jump: true, longJump: true });
    run(engine, 360, { moveX: 1 }, () => !u.alive);
    expect(u.alive).toBe(false);
  });
});

describe('climbing with a tool out', () => {
  it('a ball on the jetpack or a rope does not climb', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'climbing_shoes');
    for (let y = 18; y < 40; y++) for (let z = 0; z < 40; z++) engine.grid.set(40, y, z, ROCK);
    place(u, { x: 38, y: 18 + R, z: 20.5 });
    engine.activeTool = { kind: 'rope', pivots: [{ x: 38, y: 30, z: 20.5 }], length: 14, swung: false, standing: true, restTime: 0, pull: 0, reeling: false };
    run(engine, 60, { moveX: 1 });
    expect(u.pos.y).toBeLessThan(18 + R + 0.5);
    engine.activeTool = null;
    run(engine, 60, { moveX: 1 });
    expect(u.pos.y).toBeGreaterThan(21);
  });
});
