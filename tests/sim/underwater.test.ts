import { describe, expect, it } from 'vitest';
import {
  FIXED_DT, UNIT_COLLISION_RADIUS, VoxelMaterial,
  type MatchConfig, type PlayerInput, type SimEvent, type UnitState, type Vec3, type WeaponId,
} from '../../src/sim/game/Types';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { isSubmerged } from '../../src/sim/physics/Shoes';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { applyKnockback } from '../../src/sim/physics/PhysicsStepper';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { LocalMatchSession } from '../../src/net/MatchSession';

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

  it.each(['classic', 'side'] as const)('climbs out where the land is level with the water and deep right up to it (%s)', (gameMode) => {
    const { engine, u } = diver({ gameMode });
    for (let x = 0; x < 90; x++) for (let z = 0; z < (gameMode === 'side' ? 1 : 40); z++) for (let y = 1; y < 63; y++) engine.grid.set(x, y, z, y < WATER ? ROCK : VoxelMaterial.AIR);
    run(engine, seconds(3), { moveX: -1, reel: 1 });
    expect([isSubmerged(u, WATER), u.pos.x < 88, u.pos.y]).toEqual([false, true, expect.closeTo(WATER + R, 1)]);
  });

  it.each([['classic', 'scuba'], ['classic', 'water_shoes'], ['side', 'scuba'], ['side', 'water_shoes']] as const)(
    'climbs out onto land one block above the water without a hop (%s, %s)', (gameMode, kind) => {
      for (const land of [WATER + 1, WATER + 2]) {
        const { engine, u } = diver({ gameMode });
        for (let x = 0; x < 80; x++) for (let z = 0; z < (gameMode === 'side' ? 1 : 40); z++) for (let y = 1; y < 63; y++) engine.grid.set(x, y, z, y < (x < 62 ? land : 93 - x) ? ROCK : VoxelMaterial.AIR);
        u.shoes = { kind, turns: 3 };
        place(engine, u, { x: 65.5, y: 28 + R, z: 20.5 });
        run(engine, seconds(3), { moveX: -1, reel: 1 });
        expect([land, u.alive, u.pos.x < 61, isSubmerged(u, WATER)]).toEqual([land, true, land === WATER + 1, false]);
      }
    });

  it('water shoes take a step under water from the edge of the one below', () => {
    const { engine, u } = diver();
    for (let x = 60; x < 80; x++) for (let z = 0; z < 40; z++) for (let y = 1; y < WATER; y++) engine.grid.set(x, y, z, y < (x < 65 ? 29 : x < 66 && z < 20 ? 28 : 27) ? ROCK : VoxelMaterial.AIR);
    u.shoes = { kind: 'water_shoes', turns: 2 };
    // against the high step, its side on the corner of the low one
    place(engine, u, { x: 65.01 + R, y: 28.75, z: 20.5 });
    run(engine, 10);
    run(engine, seconds(2), { moveX: -1 });
    expect(u.pos.x).toBeLessThan(64);
  });

  it.each(['classic', 'side'] as const)('is kept in the sea by the edge of the board when a blast throws it (%s)', (gameMode) => {
    const { engine, u } = diver({ gameMode });
    place(engine, u, { x: engine.grid.sizeX - 2, y: 26, z: 20.5 });
    applyKnockback(u, { x: 40, y: 3, z: 0 });
    run(engine, seconds(4));
    expect([u.alive, u.settled]).toEqual([true, true]);
    expect(u.pos.x).toBeLessThanOrEqual(engine.grid.sizeX - R);
  });

  it('does not save a ball that comes down past the edge, where there is no sea', () => {
    const { engine, u } = diver();
    place(engine, u, { x: engine.grid.sizeX + 3, y: WATER + 6, z: 20.5 });
    u.grounded = u.settled = false;
    run(engine, seconds(3));
    expect(u.alive).toBe(false);
  });

  it('turns with the move keys after a rope flight that ends in the sea', () => {
    const { engine, u } = diver();
    const slab = (y: number, mat: VoxelMaterial) => { for (let x = 90; x < 102; x++) for (let z = 15; z < 27; z++) engine.grid.set(x, y, z, mat); };
    slab(40, ROCK);
    slab(54, ROCK);
    place(engine, u, { x: 95.5, y: 41 + R, z: 20.5 });
    u.yaw = u.aimYaw = 0;
    u.aimPitch = 1.4;
    use(engine, 'rope');
    expect(engine.activeTool?.kind).toBe('rope');
    slab(40, VoxelMaterial.AIR);
    run(engine, 5);
    run(engine, 1, { jump: true });
    expect(engine.activeTool).toBeNull();
    run(engine, seconds(3));
    expect(isSubmerged(u, WATER)).toBe(true);
    run(engine, seconds(1), { moveX: 1 });
    expect(u.aimYaw).toBeCloseTo(Math.PI / 2, 1);
  });

  it('Ball Select onto a diver picks a weapon that works there, and keeps one that does', () => {
    for (const [held, then] of [['bazooka', 'torpedo'], ['bat', 'bat']] as const) {
      const engine = match({ ballSelect: true });
      const next = engine.units.filter((o) => o.teamIndex === 0)[1];
      next.shoes = { kind: 'scuba', turns: 3 };
      place(engine, next, { x: 95.5, y: 25, z: 20.5 });
      engine.selectWeapon(held);
      expect(engine.cycleUnit()).toBe(true);
      expect([engine.activeUnitId, engine.selectedWeapon]).toEqual([next.id, then]);
    }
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
    // a rock in the air, nearer than the shore
    for (let x = 100; x < 108; x++) for (let z = 16; z < 26; z++) for (let y = 38; y < 41; y++) engine.grid.set(x, y, z, ROCK);
    engine.teams[0].isCpu = true;
    const cpu = new CpuPlanner();
    cpu.resetForTurn(engine);
    const session = new LocalMatchSession(engine, cpu);
    const drive = (ticks: number, done: () => boolean) => {
      for (let i = 0; i < ticks && !done(); i++) session.step(FIXED_DT, null);
    };
    drive(seconds(20), () => !isSubmerged(u, WATER));
    expect([isSubmerged(u, WATER), u.alive, engine.phase]).toEqual([false, true, 'ACTING']);
    drive(seconds(20), () => engine.stats.shotsFired > 0 || engine.phase !== 'ACTING');
    expect(engine.stats.shotsFired).toBeGreaterThan(0);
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

/** Follows the one shot in the air until it is gone: where it went, and what happened on the way. */
function follow(engine: MatchEngine, input: Partial<PlayerInput> = {}): { path: Vec3[]; events: SimEvent[] } {
  const path: Vec3[] = [];
  const events: SimEvent[] = [];
  for (let i = 0; i < seconds(20) && engine.projectiles.length > 0; i++) {
    path.push({ ...engine.projectiles[0].pos });
    engine.step({ ...IDLE, ...input }, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  expect(engine.projectiles).toHaveLength(0);
  return { path, events };
}
const boom = (events: SimEvent[]) => {
  const e = events.find((x) => x.type === 'EXPLOSION');
  return e?.type === 'EXPLOSION' ? e.pos : undefined;
};
/** The active ball on a cliff of `h` above the sea's edge, looking out over deep water. */
function cliff(h: number, pitch: number, more: Partial<MatchConfig> = {}): MatchEngine {
  const engine = match({ turnSeconds: 60, ...more });
  const u = engine.getActiveUnit()!;
  const zs = engine.grid.strip ? [0] : Array.from({ length: 12 }, (_, i) => i + 15);
  for (let x = 74; x < 82; x++) for (const z of zs) for (let y = 1; y < WATER + h; y++) engine.grid.set(x, y, z, ROCK);
  place(engine, u, { x: 81.7, y: WATER + h + R, z: 20.5 }); // at the very edge
  u.yaw = u.aimYaw = Math.PI / 2;
  u.aimPitch = pitch;
  return engine;
}

describe('the Torpedo', () => {
  it('is 2 each team, has the Bazooka\'s blast, and is in crates', () => {
    const engine = match();
    expect(engine.teams.map((t) => t.ammo.torpedo)).toEqual([2, 2]);
    const { blastRadius, maxDamage } = WEAPONS.bazooka;
    expect(WEAPONS.torpedo).toMatchObject({ blastRadius, maxDamage });
    expect((engine as unknown as { crateWeaponPool(): WeaponId[] }).crateWeaponPool()).toContain('torpedo');
  });

  it.each(['classic', 'side'] as const)('fired under water it runs dead straight at one speed, whatever the wind (%s)', (gameMode) => {
    for (const pitch of [-0.5, 0, 0.35]) {
      const { engine, u } = diver({ gameMode }, 8);
      for (let y = 1; y < 40; y++) for (let z = 0; z < (gameMode === 'side' ? 1 : 40); z++) engine.grid.set(122, y, z, ROCK); // something to hit
      engine.wind = { x: 12, z: 5, strength: 1, angle: 0 } as typeof engine.wind;
      u.yaw = u.aimYaw = Math.PI / 2;
      u.aimPitch = pitch;
      use(engine, 'torpedo');
      expect(engine.teams[0].ammo.torpedo).toBe(1);
      const a = { ...engine.projectiles[0].pos };
      run(engine, 18);
      const b = engine.projectiles[0].pos;
      expect(Math.atan2(b.y - a.y, b.x - a.x)).toBeCloseTo(pitch, 2);
      expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / (18 * FIXED_DT)).toBeCloseTo(20, 1);
      expect(boom(follow(engine).events)).toBeDefined();
      expect(u.hp).toBe(100);
    }
  });

  it('never leaves the water: aimed up it runs on just under the surface', () => {
    for (const depth of [0.5, 5]) {
      const { engine, u } = diver({}, depth);
      u.yaw = u.aimYaw = -Math.PI / 2; // at the shore
      u.aimPitch = 1.2;
      use(engine, 'torpedo');
      const { path, events } = follow(engine);
      expect(Math.max(...path.map((p) => p.y))).toBeLessThan(WATER);
      expect(boom(events)!.x).toBeLessThan(70); // it ran into the beach
    }
  });

  it.each(['classic', 'side'] as const)('fired from land it splashes, levels out and runs on, deeper after a steeper dive (%s)', (gameMode) => {
    const depths = [0, -0.3, -0.6].map((pitch) => {
      const engine = cliff(2, pitch, { gameMode });
      use(engine, 'torpedo');
      const wet = () => engine.projectiles[0].pos.y < WATER;
      const events = run(engine, seconds(2), {}, () => wet() && Math.abs(engine.projectiles[0].vel.y) < 2);
      expect(count(events, 'SPLASH')).toBe(1);
      const { pos, vel } = engine.projectiles[0];
      expect(Math.abs(vel.y)).toBeLessThan(2);
      expect(Math.abs(vel.x - 20)).toBeLessThan(3);
      return WATER - pos.y;
    });
    expect(depths[0]).toBeGreaterThan(3);
    expect(depths[1]).toBeGreaterThan(depths[0] + 1.2);
    expect(depths[2]).toBeGreaterThan(depths[1] + 1.2);
    expect(depths[2]).toBeLessThan(15);
  });

  it('from a low shore reaches a ball on the bottom', () => {
    const engine = cliff(1, -Math.PI / 4);
    const u = engine.getActiveUnit()!;
    // the shore goes down one block at a time from under its feet
    for (let x = 82; x < 100; x++) for (let z = 0; z < 40; z++) for (let y = 1; y < WATER; y++) engine.grid.set(x, y, z, y < Math.max(BED, WATER - (x - 81)) ? ROCK : VoxelMaterial.AIR);
    const foe = engine.units.find((o) => o.teamIndex === 1)!;
    foe.shoes = { kind: 'scuba', turns: 3 };
    place(engine, foe, { x: 115.5, y: BED + R, z: 20.5 });
    use(engine, 'torpedo');
    expect(boom(follow(engine).events)!.x).toBeGreaterThan(113);
    run(engine, seconds(8), {}, () => engine.getActiveUnit() !== u);
    expect(foe.hp).toBeLessThan(70);
  });

  it('hits a diver it runs into', () => {
    const { engine, u } = diver();
    const foe = engine.units.find((o) => o.teamIndex === 1)!;
    foe.shoes = { kind: 'scuba', turns: 3 };
    place(engine, foe, { x: 110.5, y: u.pos.y, z: 20.5 });
    u.yaw = u.aimYaw = Math.PI / 2;
    u.aimPitch = 0;
    use(engine, 'torpedo');
    expect(boom(follow(engine).events)!.x).toBeLessThan(111);
    run(engine, seconds(8), {}, () => engine.getActiveUnit() !== u);
    expect(foe.hp).toBeLessThan(70);
    expect(u.hp).toBe(100);
  });

  it('bursts on land like any missile', () => {
    const engine = match();
    const u = engine.getActiveUnit()!;
    u.yaw = u.aimYaw = Math.PI / 2;
    u.aimPitch = 0;
    use(engine, 'torpedo');
    expect(boom(follow(engine).events)!.y).toBeCloseTo(LAND, 0);
  });
});

describe('the Depth Charge', () => {
  it('is 2 each team, stronger and wider than a Grenade, and is in crates', () => {
    const engine = match();
    expect(engine.teams.map((t) => t.ammo.depth_charge)).toEqual([2, 2]);
    expect(WEAPONS.depth_charge).toMatchObject({ blastRadius: 5.5, maxDamage: 50 });
    expect((engine as unknown as { crateWeaponPool(): WeaponId[] }).crateWeaponPool()).toContain('depth_charge');
  });

  it.each(['classic', 'side'] as const)('thrown from land it splashes, sinks slowly and bursts on the bottom (%s)', (gameMode) => {
    const engine = cliff(4, 0, { gameMode });
    engine.selectWeapon('depth_charge');
    run(engine, 30, { fireHeld: true });
    expect(engine.isCharging).toBe(true);
    run(engine, 1);
    expect(engine.phase).toBe('RETREAT'); // it takes its time: the ball can walk off
    const { path, events } = follow(engine);
    expect(count(events, 'SPLASH')).toBe(1);
    const end = path.slice(-31);
    expect((end[0].y - end[30].y) / (30 * FIXED_DT)).toBeCloseTo(4, 0);
    expect(boom(events)!.y).toBeCloseTo(BED, 0);
  });

  it('let go while swimming it drops from under the ball with one press, and the ball can swim off', () => {
    const { engine, u } = diver({}, 6);
    use(engine, 'depth_charge');
    expect([engine.phase, engine.teams[0].ammo.depth_charge, engine.projectiles.length]).toEqual(['RETREAT', 1, 1]);
    const x = u.pos.x;
    const { path, events } = follow(engine, { moveX: 1 });
    expect(Math.abs(path[path.length - 1].x - x)).toBeLessThan(0.1);
    expect(boom(events)!.y).toBeCloseTo(BED, 0);
    expect(u.pos.x).toBeGreaterThan(x + 7);
    expect(u.hp).toBe(100);
  });

  it('let go just above the bottom, it lies there until the ball has had its 3 seconds to get away', () => {
    for (const [kind, h] of [['scuba', 0], ['scuba', 1], ['water_shoes', 0]] as const) {
      const { engine, u } = diver();
      u.shoes = { kind, turns: 2 };
      if (kind === 'water_shoes') for (let x = 70; x < 128; x++) for (let z = 0; z < 40; z++) for (let y = BED; y < WATER - 5; y++) engine.grid.set(x, y, z, ROCK);
      place(engine, u, { x: 95.5, y: (kind === 'scuba' ? BED : WATER - 5) + R + h, z: 20.5 });
      use(engine, 'depth_charge');
      let at = 0;
      for (let i = 1; !at && i < seconds(6); i++) if (count(run(engine, 1, { moveX: 1, reel: kind === 'scuba' ? 1 : 0 }), 'EXPLOSION')) at = i * FIXED_DT;
      expect(at, `${kind} ${h}`).toBeCloseTo(3, 1);
      expect([u.alive, u.hp], `${kind} ${h}`).toEqual([true, 100]);
    }
  });

  it('a throw being charged as the ball falls into the sea is called off', () => {
    const { engine, u } = diver();
    engine.selectWeapon('depth_charge');
    place(engine, u, { x: 95.5, y: WATER + 4, z: 20.5 });
    u.grounded = false;
    run(engine, 5, { fireHeld: true });
    expect(engine.isCharging).toBe(true);
    run(engine, seconds(1.5), { fireHeld: true });
    expect([engine.isCharging, engine.projectiles.length, isSubmerged(u, WATER)]).toEqual([false, 0, true]);
    const x = u.pos.x;
    run(engine, seconds(1), { moveX: 1 });
    expect(u.pos.x).toBeGreaterThan(x + 5);
    use(engine, 'depth_charge');
    expect(engine.projectiles).toHaveLength(1);
  });

  it('bursts on a diver below, not on the ball that lets it go', () => {
    const { engine, u } = diver({}, 2);
    const foe = engine.units.find((o) => o.teamIndex === 1)!;
    foe.shoes = { kind: 'scuba', turns: 3 };
    place(engine, foe, { x: u.pos.x, y: WATER - 11, z: 20.5 });
    use(engine, 'depth_charge');
    const at = boom(follow(engine, { reel: 1 }).events)!;
    expect(at.y).toBeGreaterThan(WATER - 11);
    run(engine, seconds(12), {}, () => engine.getActiveUnit() !== u);
    expect(foe.hp).toBeLessThan(65);
    expect(u.hp).toBe(100);
  });
});

describe('a turn that starts under water', () => {
  it('starts with a weapon that works there', () => {
    const { engine, u } = diver();
    engine.selectWeapon('bazooka');
    do endTurn(engine); while (engine.getActiveUnit() !== u);
    expect(engine.selectedWeapon).toBe('torpedo');
    engine.teams[0].ammo.torpedo = engine.teams[0].ammo.depth_charge = 0;
    do endTurn(engine); while (engine.getActiveUnit() !== u);
    expect(engine.selectedWeapon).toBe('bat');
  });
});

describe('computer players against divers', () => {
  /** One turn of a computer player on a cliff by the sea, holding only `ammo`, against two balls at `foes`. */
  function cpuTurn(more: Partial<MatchConfig>, ammo: WeaponId[], foes: Vec3[], geared = true): { fired: WeaponId[]; hurt: number; engine: MatchEngine } {
    const engine = cliff(3, 0, more);
    const u = engine.getActiveUnit()!;
    const team = engine.teams[0];
    team.isCpu = true;
    team.cpuDifficulty = 'hard';
    for (const id of Object.keys(team.ammo) as WeaponId[]) team.ammo[id] = ammo.includes(id) ? 2 : 0;
    const enemies = engine.units.filter((o) => o.teamIndex === 1);
    enemies.forEach((o, i) => {
      if (geared) o.shoes = { kind: 'scuba', turns: 3 };
      place(engine, o, foes[i]);
    });
    const cpu = new CpuPlanner();
    cpu.resetForTurn(engine);
    const fired: WeaponId[] = [];
    for (let i = 0; i < seconds(60) && engine.getActiveUnit() === u; i++) {
      const cmd = cpu.tick(engine);
      if (cmd.triggerSkip) engine.skipTurn();
      engine.step(cmd, FIXED_DT);
      for (const e of engine.drainEvents()) if (e.type === 'WEAPON_FIRED') fired.push(e.weaponId);
    }
    expect(engine.getActiveUnit()).not.toBe(u); // the turn ended
    expect(u.hp).toBe(100);
    return { fired, hurt: enemies.reduce((sum, o) => sum + 100 - o.hp, 0), engine };
  }
  const spots = (weapon: WeaponId) => (weapon === 'torpedo' ? [[96, 8], [104, 4], [106, 13], [98, 6]] : [[96, 8], [104, 4], [100, 12], [90, 10]]).map(([x, deep]) => [
    { x, y: WATER - deep, z: 20.5 }, { x: x + 14, y: WATER - deep - 1, z: 26.5 },
  ]);

  it.each([['classic', 'torpedo'], ['side', 'torpedo'], ['classic', 'depth_charge'], ['side', 'depth_charge']] as const)(
    'hit them from the shore (%s, %s)',
    (gameMode, weapon) => {
      const turns = spots(weapon).map((foes) => cpuTurn({ gameMode }, ['bazooka', 'grenade', weapon], foes));
      expect(turns.map((t) => t.fired)).toEqual(turns.map(() => [weapon]));
      expect(turns.filter((t) => t.hurt > 30).length).toBeGreaterThanOrEqual(3);
    },
  );

  it('with neither left, end the turn, and send no missile that would only sink', () => {
    for (const weapon of ['homing', 'falcon', 'hussar'] as const) {
      const { fired } = cpuTurn({}, [weapon], spots(weapon)[0]);
      expect(fired).toEqual([]);
    }
  });

  it('never use them on balls ashore', () => {
    const ashore = [{ x: 30, y: LAND + R, z: 20.5 }, { x: 44, y: LAND + R, z: 24.5 }];
    for (const gameMode of ['classic', 'side'] as const) {
      const { fired } = cpuTurn({ gameMode }, ['bazooka', 'torpedo', 'depth_charge'], ashore, false);
      expect(fired).toEqual(['bazooka']);
    }
  });
});
