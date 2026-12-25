import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { stepUnitMovement } from '../../src/sim/physics/PhysicsStepper';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type UnitState,
  type WeaponId,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const FIRE: PlayerInput = { ...IDLE, fireHeld: true };
const GROUND = 17 + UNIT_COLLISION_RADIUS;

/** A ball high over an empty grid, flying at `vx` along +x, after `ticks` of holding `move`. */
function fly(vx: number, move: { x: number; z: number }, ticks: number): UnitState['vel'] {
  const grid = new VoxelGrid();
  const unit = {
    alive: true,
    pos: { x: 20.5, y: 60, z: 64.5 },
    vel: { x: vx, y: 0, z: 0 },
    grounded: false,
    settled: false,
    sleepTimer: 0,
    fallStartY: 60,
    moveState: 'normal',
  } as UnitState;
  for (let i = 0; i < ticks; i++) stepUnitMovement(grid, unit, move, false, 0, 1 / 60);
  return unit.vel;
}

describe('air steering', () => {
  it('a key along the flight never slows a ball faster than the keys can push', () => {
    expect(fly(20, { x: 1, z: 0 }, 30).x).toBeCloseTo(20, 6);
  });

  it('no key never slows it', () => {
    expect(fly(20, { x: 0, z: 0 }, 30).x).toBe(20);
  });

  it('a sideways key bends the flight and keeps its speed', () => {
    const vel = fly(20, { x: 0, z: 1 }, 30);
    expect(Math.hypot(vel.x, vel.z)).toBeCloseTo(20, 2);
    expect(vel.z).toBeGreaterThan(5);
  });

  it('a key against the flight brakes as strongly as today', () => {
    expect(fly(20, { x: -1, z: 0 }, 10).x).toBeCloseTo(29.5 * 0.95 ** 10 - 9.5, 2);
  });

  it('at exactly walking speed a sideways key steers and slows as ever', () => {
    // 9.5 b/s one degree off the z axis: float rounding puts its length a hair over 9.5.
    const a = Math.sin(Math.PI / 180) * 9.5;
    const b = Math.cos(Math.PI / 180) * 9.5;
    expect(Math.hypot(a, b)).toBeGreaterThan(9.5);
    const grid = new VoxelGrid();
    const unit = {
      alive: true,
      pos: { x: 20.5, y: 60, z: 64.5 },
      vel: { x: a, y: 0, z: b },
      grounded: false,
      settled: false,
      sleepTimer: 0,
      fallStartY: 60,
      moveState: 'normal',
    } as UnitState;
    stepUnitMovement(grid, unit, { x: -b, z: a }, false, 0, 1 / 60);
    expect(Math.hypot(unit.vel.x, unit.vel.z)).toBeLessThan(9.4);
  });

  it('ordinary air steering is unchanged', () => {
    expect(fly(5, { x: 0, z: 1 }, 10).x).toBeCloseTo(5 * 0.95 ** 10, 6);
  });
});

function island(): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 12 && x <= 115 && z >= 12 && z <= 115) {
        for (let y = 1; y < 16; y++) grid.set(x, y, z, VoxelMaterial.DIRT);
        grid.set(x, 16, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

/** ACTING, active ball standing alone at x=30, everyone else far out of the way. */
function setup(weapon: WeaponId = 'bazooka', overrides: Partial<MatchConfig> = {}): MatchEngine {
  const team = (name: string, color: string) => ({
    name,
    color,
    isCpu: false,
    cpuDifficulty: 'normal' as const,
    nations: ['poland', 'usa'] as ['poland', 'usa'],
  });
  const engine = new MatchEngine(
    {
      seed: 'air-seed',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      retreatSeconds: 5,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')],
      ...overrides,
    },
    island(),
  );
  for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) engine.step(IDLE, FIXED_DT);
  const active = engine.getActiveUnit()!;
  let n = 0;
  for (const u of engine.units) {
    u.pos = u === active ? { x: 30.5, y: GROUND, z: 64.5 } : { x: 100.5, y: GROUND, z: 20.5 + 8 * n++ };
    u.vel = { x: 0, y: 0, z: 0 };
    u.fallStartY = u.pos.y;
    u.grounded = true;
    u.settled = true;
  }
  engine.teams[engine.activeTeamIndex].ammo[weapon] = 5;
  engine.selectWeapon(weapon);
  expect(engine.selectedWeapon).toBe(weapon);
  return engine;
}

/** Puts the active ball `height` blocks up, falling from there. */
function lift(engine: MatchEngine, height: number): UnitState {
  const active = engine.getActiveUnit()!;
  active.pos.y = GROUND + height;
  active.fallStartY = active.pos.y;
  active.grounded = false;
  active.settled = false;
  return active;
}

function jump(engine: MatchEngine): UnitState {
  const active = engine.getActiveUnit()!;
  engine.step({ ...IDLE, jump: true }, FIXED_DT);
  expect(active.grounded).toBe(false);
  return active;
}

function expire(engine: MatchEngine): void {
  engine.turnTimer = FIXED_DT;
  engine.step(IDLE, FIXED_DT);
}

/** RESOLVING on every tick until the ball lands, then TURN_END within 5 s. */
function expectWaitsForLanding(engine: MatchEngine, active: UnitState): void {
  expect(active.grounded).toBe(false);
  for (let i = 0; i < 600 && !active.grounded; i++) {
    expect(engine.phase).toBe('RESOLVING');
    engine.step(IDLE, FIXED_DT);
  }
  expect(active.grounded).toBe(true);
  for (let i = 0; i < 5 / FIXED_DT && engine.phase === 'RESOLVING'; i++) engine.step(IDLE, FIXED_DT);
  expect(engine.phase).toBe('TURN_END');
}

describe('jump pressed just before landing', () => {
  /** Hops, presses again `early` seconds before touching down, and says whether that made a second hop. */
  function hopsAgain(early: number, before: (engine: MatchEngine, active: UnitState) => void = () => {}): boolean {
    let airTicks = 0;
    const dry = setup();
    for (const active = jump(dry); !active.grounded; airTicks++) dry.step(IDLE, FIXED_DT);
    const engine = setup();
    const active = jump(engine);
    for (let i = 0; i < airTicks - Math.round(early / FIXED_DT); i++) engine.step(IDLE, FIXED_DT);
    before(engine, active);
    engine.step({ ...IDLE, jump: true }, FIXED_DT);
    engine.drainEvents();
    for (let i = 0; i < 30; i++) engine.step(IDLE, FIXED_DT);
    return engine.drainEvents().some((e) => e.type === 'JUMP');
  }

  it('hops on landing if it was at most 0.15 s early', () => {
    expect(hopsAgain(0.1)).toBe(true);
    expect(hopsAgain(0.25)).toBe(false);
  });

  it('not for a knocked ball', () => {
    expect(hopsAgain(0.1, (_engine, active) => (active.moveState = 'knocked'))).toBe(false);
  });

  it('is forgotten while a shot resolves', () => {
    const engine = setup('bazooka');
    const active = jump(engine);
    for (let i = 0; i < 20; i++) engine.step(IDLE, FIXED_DT);
    engine.step({ ...IDLE, jump: true }, FIXED_DT);
    active.aimPitch = 0.9;
    engine.step(FIRE, FIXED_DT);
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    engine.drainEvents();
    for (let i = 0; i < 900 && engine.phase !== 'TURN_END'; i++) engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('TURN_END');
    expect(engine.drainEvents().some((e) => e.type === 'JUMP')).toBe(false);
  });

  it("never carries over to the next ball's turn", () => {
    const engine = setup();
    jump(engine);
    for (let i = 0; i < 20; i++) engine.step(IDLE, FIXED_DT);
    engine.turnTimer = FIXED_DT;
    engine.step({ ...IDLE, jump: true }, FIXED_DT); // the turn ends on this very press
    engine.drainEvents();
    const events: SimEvent[] = [];
    for (let i = 0; i < 1200 && !(engine.phase === 'ACTING' && events.some((e) => e.type === 'TURN_STARTED')); i++) {
      engine.step(IDLE, FIXED_DT);
      events.push(...engine.drainEvents());
    }
    expect(engine.phase).toBe('ACTING');
    for (let i = 0; i < 30; i++) engine.step(IDLE, FIXED_DT);
    expect([...events, ...engine.drainEvents()].some((e) => e.type === 'JUMP')).toBe(false);
  });
});

describe('a turn that runs out in the air waits for the landing', () => {
  it('time running out mid-jump waits for the landing', () => {
    const engine = setup();
    const active = jump(engine);
    expire(engine);
    expectWaitsForLanding(engine, active);
  });

  it('skipping mid-jump waits too', () => {
    const engine = setup();
    const active = jump(engine);
    engine.skipTurn();
    expectWaitsForLanding(engine, active);
  });

  it('so does Freeze', () => {
    const engine = setup('freeze');
    const active = lift(engine, 6);
    engine.step(FIRE, FIXED_DT);
    expectWaitsForLanding(engine, active);
  });

  it('so does the jetpack', () => {
    const engine = setup('jetpack');
    engine.step(FIRE, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('jetpack');
    const active = lift(engine, 6);
    expire(engine);
    expectWaitsForLanding(engine, active);
  });

  it('so does the glide chute', () => {
    const engine = setup('parachute');
    const active = lift(engine, 6);
    engine.step(FIRE, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('parachute');
    expire(engine);
    expectWaitsForLanding(engine, active);
  });

  it("a long fall hurts during the jumper's own turn", () => {
    const engine = setup();
    const active = lift(engine, 26);
    engine.drainEvents();
    const events: SimEvent[] = [];
    engine.turnTimer = FIXED_DT;
    for (let i = 0; i < 1200 && !events.some((e) => e.type === 'TURN_STARTED'); i++) {
      engine.step(IDLE, FIXED_DT);
      events.push(...engine.drainEvents());
    }
    const hurt = events.findIndex((e) => e.type === 'UNIT_DAMAGED' && e.unitId === active.id && e.source === 'fall');
    const next = events.findIndex((e) => e.type === 'TURN_STARTED');
    expect(hurt).toBeGreaterThanOrEqual(0);
    expect(next).toBeGreaterThan(hurt);
  });

  it.each(['bazooka', 'shotgun'] as WeaponId[])('waiting gives no retreat window: %s', (weapon) => {
    const engine = setup(weapon);
    jump(engine);
    expire(engine);
    for (let i = 0; i < 600 && engine.phase !== 'TURN_END'; i++) {
      expect(engine.phase).not.toBe('RETREAT');
      engine.step(IDLE, FIXED_DT);
    }
    expect(engine.phase).toBe('TURN_END');
  });
});
