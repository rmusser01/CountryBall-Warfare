import { describe, expect, it } from 'vitest';
import {
  FIXED_DT, UNIT_COLLISION_RADIUS, VoxelMaterial,
  type MatchConfig, type PlayerInput, type SimEvent, type UnitState, type Vec3, type WeaponId,
} from '../../src/sim/game/Types';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { isSubmerged } from '../../src/sim/game/Shoes';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { applyKnockback } from '../../src/sim/physics/PhysicsStepper';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const R = UNIT_COLLISION_RADIUS;
const { BEDROCK, ROCK } = VoxelMaterial;
const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const WATER = 32;
const LAND = 34; // where a ball stands ashore (x < 60)
const BED = 17; // and on the bottom (x > 77), 15 under the surface

/** Two teams of two on flat land, with a shore going down one block at a time into a sea 15 deep. */
function match(more: Partial<MatchConfig> = {}): MatchEngine {
  const strip = more.gameMode === 'side';
  const grid = strip ? new VoxelGrid(192, 64, 8, { strip: true }) : new VoxelGrid(128, 64, 40);
  for (let x = 0; x < grid.sizeX; x++) {
    for (let z = 0; z < (strip ? 1 : 40); z++) {
      for (let y = 0; y < Math.max(BED, Math.min(LAND, 94 - x)); y++) grid.set(x, y, z, y === 0 ? BEDROCK : ROCK);
    }
  }
  const team = (name: string, color: string) => ({ name, color, isCpu: false, cpuDifficulty: 'normal' as const, nations: ['poland', 'usa'] });
  const engine = new MatchEngine({
    seed: 'deep', preset: 'shattered_archipelago', biome: 'temperate', turnSeconds: 45, retreatSeconds: 5, suddenDeathRound: 0,
    suddenDeathOneHp: false, crateIntervalTurns: 0, superWeapons: 'sandbox', teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')], ...more,
  }, grid);
  engine.waterLevel = WATER;
  engine.units.forEach((u, i) => place(engine, u, { x: 10.5 + i * 8, y: LAND + R, z: 10.5 + i * 5 }));
  run(engine, 900, {}, () => engine.phase === 'ACTING');
  return engine;
}

function place(engine: MatchEngine, u: UnitState, pos: Vec3): void {
  u.pos = { ...pos, z: engine.grid.strip ? engine.grid.planeZ : pos.z };
  u.vel = { x: 0, y: 0, z: 0 };
  u.fallStartY = pos.y;
  u.grounded = true;
  u.settled = true;
  u.moveState = 'normal';
}

function run(engine: MatchEngine, ticks: number, input: Partial<PlayerInput> = {}, done = () => false): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks && !done(); i++) {
    engine.step({ ...IDLE, ...input }, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}
const seconds = (s: number) => Math.round(s / FIXED_DT);
function endTurn(engine: MatchEngine): SimEvent[] {
  engine.skipTurn();
  return [...run(engine, 1), ...run(engine, 900, {}, () => engine.phase === 'ACTING' || engine.phase === 'MATCH_OVER')];
}
function use(engine: MatchEngine, weapon: WeaponId): void {
  engine.selectWeapon(weapon);
  expect(engine.selectedWeapon).toBe(weapon);
  run(engine, 1, { fireHeld: true });
  run(engine, 1);
}
/** The first ball in scuba gear, hanging in open water `depth` below the surface. */
function diver(more: Partial<MatchConfig> = {}, depth = 8): { engine: MatchEngine; u: UnitState } {
  const engine = match(more);
  const u = engine.getActiveUnit()!;
  use(engine, 'scuba');
  place(engine, u, { x: 95.5, y: WATER - depth, z: 20.5 });
  run(engine, seconds(0.5));
  return { engine, u };
}
const count = (events: SimEvent[], type: SimEvent['type']) => events.filter((e) => e.type === type).length;

describe('scuba gear', () => {
  it('goes on with Fire, one each team, for 3 of the ball\'s turns, and is in crates', () => {
    const engine = match();
    expect(engine.teams.map((t) => t.ammo.scuba)).toEqual([1, 1]);
    expect((engine as unknown as { crateWeaponPool(): WeaponId[] }).crateWeaponPool()).toContain('scuba');
    use(engine, 'water_shoes');
    use(engine, 'scuba');
    expect(engine.getActiveUnit()!.shoes).toEqual({ kind: 'scuba', turns: 3 });
    expect([engine.teams[0].ammo.scuba, engine.phase]).toEqual([0, 'ACTING']);
  });

  it.each<[string, Partial<PlayerInput>, Vec3]>([
    ['across', { moveX: 1 }, { x: 7, y: 0, z: 0 }],
    ['up', { reel: 1 }, { x: 0, y: 7, z: 0 }],
    ['down', { reel: -1 }, { x: 0, y: -7, z: 0 }],
    ['up at a slant', { moveX: -1, reel: 1 }, { x: -4.95, y: 4.95, z: 0 }],
  ])('swims %s at 7 blocks a second', (_way, input, vel) => {
    for (const gameMode of ['classic', 'side'] as const) {
      const { engine, u } = diver({ gameMode });
      run(engine, seconds(0.8), input);
      expect(u.vel.x).toBeCloseTo(vel.x, 1);
      expect(u.vel.y).toBeCloseTo(vel.y, 1);
      expect(u.vel.z).toBeCloseTo(vel.z, 1);
    }
  });

  it('hangs still when the keys are let go', () => {
    const { engine, u } = diver();
    run(engine, seconds(1), { moveX: 1, reel: -1 });
    const from = { ...u.pos };
    run(engine, seconds(1));
    expect(Math.hypot(u.pos.x - from.x, u.pos.y - from.y)).toBeLessThan(1.5);
    const at = { ...u.pos };
    run(engine, seconds(10));
    expect(u.pos).toEqual(at);
    expect([u.settled, u.alive]).toEqual([true, true]);
  });

  it('stops at the surface, the bottom, a roof and the edge of the board', () => {
    const { engine, u } = diver();
    run(engine, seconds(3), { reel: 1 });
    expect(isSubmerged(u, WATER)).toBe(true);
    expect(u.pos.y).toBeGreaterThan(WATER - 0.5);
    run(engine, seconds(5), { reel: -1 });
    expect(u.pos.y).toBeCloseTo(BED + R, 1);
    for (let x = 90; x < 100; x++) for (let z = 15; z < 25; z++) engine.grid.set(x, 24, z, ROCK);
    run(engine, seconds(3), { reel: 1 });
    expect(u.pos.y).toBeLessThan(24 - R + 0.1);
    place(engine, u, { x: 120.5, y: 26, z: 20.5 });
    run(engine, seconds(5), { moveX: 1 });
    expect(u.alive).toBe(true);
    expect(u.pos.x).toBeLessThanOrEqual(engine.grid.sizeX);
  });

  it.each(['classic', 'side'] as const)('swims ashore over a one-block shore, from the bottom or the surface (%s)', (gameMode) => {
    for (const input of [{ moveX: -1 }, { moveX: -1, reel: 1 }]) {
      const { engine, u } = diver({ gameMode }, 14);
      run(engine, seconds(15), input, () => u.pos.x < 55);
      expect(u.pos.x).toBeLessThan(55);
      expect([u.alive, isSubmerged(u, WATER)]).toEqual([true, false]);
      expect(u.pos.y).toBeCloseTo(LAND + R, 1);
    }
  });

  it('walks in from the shore and swims', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, 'scuba');
    place(engine, u, { x: 55.5, y: LAND + R, z: 20.5 });
    run(engine, seconds(10), { moveX: 1 }, () => u.pos.x > 90);
    expect(u.alive).toBe(true);
    expect(u.pos.x).toBeGreaterThan(90);
    expect(isSubmerged(u, WATER)).toBe(true);
  });

  it('does not hop with Space, under water or on the way out', () => {
    const { engine, u } = diver();
    const events = run(engine, seconds(1), { jump: true, reel: 1 });
    expect(count(events, 'JUMP')).toBe(0);
    expect(u.alive).toBe(true);
  });

  it('makes a hit throw a ball less far, and never hurts it by falling', () => {
    const thrown = (under: boolean, vel: Vec3) => {
      const { engine, u } = diver();
      if (!under) {
        u.shoes = undefined;
        place(engine, u, { x: 20.5, y: LAND + R, z: 30.5 });
      }
      const from = u.pos.x;
      const hp = u.hp;
      applyKnockback(u, vel);
      run(engine, seconds(6), {}, () => u.settled);
      expect([u.alive, u.settled, u.hp]).toEqual([true, true, hp]);
      return u.pos.x - from;
    };
    const wet = thrown(true, { x: 14, y: 6, z: 0 });
    expect(wet).toBeGreaterThan(2);
    expect(wet).toBeLessThan(0.6 * thrown(false, { x: 14, y: 6, z: 0 }));
    thrown(true, { x: 0, y: -40, z: 0 });
  });
});

describe('a turn under water', () => {
  it.each([['scuba', 3], ['water_shoes', 2]] as const)('%s: stays under between turns, and drowns when its last one ends down there', (kind, turns) => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    use(engine, kind);
    place(engine, u, { x: 66.5, y: 28 + R, z: 20.5 }); // on the shore, 4 under
    for (let left = turns - 1; left >= 0; left--) {
      while (engine.getActiveUnit() !== u) expect(count(endTurn(engine), 'UNIT_DROWNED')).toBe(0);
      expect(u.shoes).toEqual({ kind, turns: left + 1 });
      const events = endTurn(engine);
      expect([left, u.alive, count(events, 'UNIT_DROWNED')]).toEqual([left, left > 0, left > 0 ? 0 : 1]);
    }
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTeamIndex).toBe(1);
  });

  it('a ball that is ashore when its gear runs out just takes it off', () => {
    const { engine, u } = diver();
    u.shoes!.turns = 1;
    place(engine, u, { x: 30.5, y: LAND + R, z: 30.5 });
    endTurn(engine);
    expect([u.alive, u.shoes]).toEqual([true, undefined]);
  });

  it('ends as fast as one ashore, although a ball hangs in mid-water', () => {
    const { engine, u } = diver();
    endTurn(engine);
    expect(u.alive).toBe(true);
    const start = engine.getActiveUnit();
    use(engine, 'bat');
    const t = run(engine, seconds(30), {}, () => engine.phase === 'ACTING' && engine.getActiveUnit() !== start);
    expect(t).toBeDefined();
    expect(engine.getActiveUnit()).not.toBe(start);
    let ticks = 0;
    engine.skipTurn();
    run(engine, seconds(30), {}, () => (ticks++, engine.phase === 'ACTING'));
    expect(ticks * FIXED_DT).toBeLessThan(8);
  });

  it('a match left to divers alone still ends', () => {
    const { engine, u } = diver();
    const other = engine.units.find((o) => o.teamIndex === 1)!;
    other.shoes = { kind: 'scuba', turns: 3 };
    place(engine, other, { x: 105.5, y: 25, z: 20.5 });
    for (const o of engine.units) if (o !== u && o !== other) { o.alive = false; o.hp = 0; }
    for (let i = 0; i < 12 && engine.phase !== 'MATCH_OVER'; i++) endTurn(engine);
    expect(engine.phase).toBe('MATCH_OVER');
  });

  it('the sea may rise over a diver', () => {
    const { engine, u } = diver();
    engine.raiseWaterLevel(6);
    run(engine, seconds(2));
    expect(u.alive).toBe(true);
    expect(engine.units.filter((o) => o.alive)).toEqual([u]);
  });

  it('Ball Select cannot leave a diver out of its turn', () => {
    const engine = match({ ballSelect: true });
    const u = engine.getActiveUnit()!;
    u.shoes = { kind: 'scuba', turns: 3 };
    place(engine, u, { x: 95.5, y: 25, z: 20.5 });
    run(engine, 2);
    expect(engine.cycleUnit()).toBe(false);
  });

  it('a computer player that takes over a diver swims it ashore and plays on', () => {
    const { engine, u } = diver({}, 13);
    engine.teams[0].isCpu = true;
    const cpu = new CpuPlanner();
    cpu.resetForTurn(engine);
    const drive = (ticks: number, done: () => boolean) => {
      for (let i = 0; i < ticks && !done(); i++) engine.step(cpu.tick(engine), FIXED_DT);
    };
    drive(seconds(20), () => !isSubmerged(u, WATER));
    expect([isSubmerged(u, WATER), u.alive, engine.phase]).toEqual([false, true, 'ACTING']);
    drive(seconds(20), () => engine.stats.shotsFired > 1 || engine.phase !== 'ACTING');
    expect(engine.stats.shotsFired).toBeGreaterThan(1);
  });
});

describe('weapons under water', () => {
  it.each<WeaponId>(['bat', 'uppercut', 'poke', 'battle_axe'])('%s hits a ball down there', (weapon) => {
    for (const kind of ['scuba', 'water_shoes'] as const) {
      const { engine, u } = diver();
      const foe = engine.units.find((o) => o.teamIndex === 1)!;
      foe.shoes = { kind, turns: 2 };
      u.shoes = { kind, turns: 2 };
      for (let x = 66; x < 76; x++) for (let z = 12; z < 28; z++) for (let y = 17; y < 31; y++) engine.grid.set(x, y, z, y < 28 ? ROCK : VoxelMaterial.AIR);
      place(engine, u, { x: 68.5, y: 28 + R, z: 20.5 }); // a ledge 4 under
      place(engine, foe, { x: 70.4, y: 28 + R, z: 20.5 });
      u.yaw = u.aimYaw = Math.PI / 2;
      u.aimPitch = 0;
      use(engine, weapon);
      run(engine, seconds(2));
      expect(Math.hypot(foe.pos.x - 70.4, foe.pos.y - 28 - R), kind).toBeGreaterThan(1);
      expect(engine.phase).not.toBe('ACTING');
    }
  });

  it.each<WeaponId>(['bazooka', 'shotgun', 'grenade', 'dynamite', 'mine', 'jetpack', 'running_shoes', 'molotov'])(
    '%s does not',
    (weapon) => {
      const { engine, u } = diver();
      engine.selectWeapon(weapon);
      expect(engine.selectedWeapon).toBe(weapon);
      const { shotsFired } = engine.stats;
      run(engine, 30, { fireHeld: true });
      run(engine, 5);
      expect([engine.stats.shotsFired, engine.phase, engine.isCharging, u.shoes?.kind]).toEqual([shotsFired, 'ACTING', false, 'scuba']);
    },
  );
});
