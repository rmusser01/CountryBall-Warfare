import { describe, expect, it } from 'vitest';
import {
  FIXED_DT, UNIT_COLLISION_RADIUS, VoxelMaterial,
  type PlayerInput, type ProjectileState, type SimEvent, type UnitState, type WeaponId,
} from '../../src/sim/game/Types';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { SKIPPING_WEAPONS } from '../../src/sim/game/Weapons';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { stepProjectile } from '../../src/sim/physics/PhysicsStepper';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const SEA = 16;
const CALM = { x: 0, z: 0 };
const { ROCK, BEDROCK } = VoxelMaterial;

// --- One shot over water ---------------------------------------------------------------------------

/** A shot just above the sea, coming down at `deg` to it at `speed`. */
function low(deg: number, speed: number, more: Partial<ProjectileState> = {}): ProjectileState {
  const a = (deg * Math.PI) / 180;
  return {
    id: 'p', weaponId: 'bazooka', ownerId: 'u', pos: { x: 10, y: SEA + 0.001, z: 20 },
    vel: { x: Math.cos(a) * speed, y: -Math.sin(a) * speed, z: 0 }, fuse: 12, age: 1, bounces: false,
    windFactor: 0, blastRadius: 3, maxDamage: 40, gravityScale: 0, skips: 0, ...more,
  };
}
const sea = (strip = false) => (strip ? new VoxelGrid(400, 64, 8, { strip: true }) : new VoxelGrid(400, 64, 40));
const fly = (grid: VoxelGrid, p: ProjectileState, units: UnitState[] = [], water = SEA) =>
  stepProjectile(grid, units, p, CALM, water, FIXED_DT);

describe('a shot that meets the water', () => {
  it.each([[29, 30, true], [31, 30, false], [20, 18.1, true], [20, 17.9, false]])(
    'at %s degrees and %s blocks a second skips: %s', (deg, speed, skips) => {
      const p = low(deg, speed);
      expect(fly(sea(), p).drowned).toBe(!skips);
      expect(p.skips).toBe(skips ? 1 : 0);
    });

  it('keeps 85% of its forward speed and 65% of its bounce, and leaves from the surface', () => {
    const p = low(20, 30);
    const before = { ...p.vel };
    fly(sea(), p);
    expect(p.vel.x).toBeCloseTo(before.x * 0.85, 6);
    expect(p.vel.y).toBeCloseTo(-before.y * 0.65, 6);
    expect(p.pos.y).toBeGreaterThanOrEqual(SEA);
    expect(p.skips).toBe(1);
  });

  it.each([false, true])('skips 4 times and sinks on the fifth touch (Side View: %s)', (strip) => {
    const grid = sea(strip);
    const p = low(12, 60, { gravityScale: 1, pos: { x: 10, y: SEA + 3, z: strip ? grid.planeZ : 20 } });
    const z = p.pos.z;
    let sank = false;
    for (let i = 0; i < 900 && !sank; i++) sank = fly(grid, p).drowned;
    expect(sank).toBe(true);
    expect(p.skips).toBe(4);
    expect(p.pos.x).toBeLessThan(400); // in the sea, not off the board
    expect(p.pos.z).toBe(z);
  });

  it.each([[399, 1], [401, 0]])('skips up to the edge of the board and no further (from x %s)', (x, skips) => {
    const p = low(10, 40, { pos: { x, y: SEA + 0.001, z: 20 } });
    fly(sea(), p);
    expect(p.skips).toBe(skips);
  });

  it('sinks as before when it is not a shot that skips', () => {
    const p = low(10, 40, { skips: undefined });
    expect(fly(sea(), p).drowned).toBe(true);
  });

  it('hits land or a ball it meets before the water in the same step', () => {
    const grid = sea();
    for (let z = 0; z < 40; z++) for (let y = 0; y <= SEA + 2; y++) grid.set(11, y, z, ROCK);
    const p = low(10, 60, { pos: { x: 10.9, y: SEA + 0.3, z: 20 } });
    expect(fly(grid, p)).toMatchObject({ hit: true, drowned: false });

    const ball = { id: 'b', alive: true, pos: { x: 12, y: SEA + 0.6, z: 20 }, capsuleRadius: 1.2, capsuleHeight: 2.4 } as UnitState;
    const q = low(10, 60, { pos: { x: 10.5, y: SEA + 0.4, z: 20 } });
    expect(fly(sea(), q, [ball])).toMatchObject({ hit: true, hitUnitId: 'b' });
  });

  it('skips over a seabed or a ball just under the surface', () => {
    const grid = sea();
    for (let x = 0; x < 60; x++) for (let z = 0; z < 40; z++) for (let y = 0; y < SEA - 1; y++) grid.set(x, y, z, ROCK);
    const shallow = low(20, 40);
    fly(grid, shallow);
    expect(shallow.skips).toBe(1); // the seabed is one block down
    const ball = { id: 'b', alive: true, pos: { x: 10.4, y: SEA - 2, z: 20 }, capsuleRadius: 1.2, capsuleHeight: 2.4 } as UnitState;
    const over = low(20, 40);
    fly(sea(), over, [ball]);
    expect(over.skips).toBe(1);
  });

  it('bursts on a beach level with the sea, at any height of the sea', () => {
    for (let water = 6; water <= 20; water++) {
      const grid = new VoxelGrid(64, 64, 40);
      for (let x = 0; x < 64; x++) for (let z = 0; z < 40; z++) for (let y = 0; y < water; y++) grid.set(x, y, z, ROCK);
      for (let i = 0; i < 60; i++) {
        const p = low(8 + (i % 20), 25 + i * 0.37, { pos: { x: 10 + i * 0.031, y: water + 0.2 + i * 0.013, z: 20 } });
        let hit = false;
        for (let t = 0; t < 60 && !hit; t++) hit = fly(grid, p, [], water).hit;
        expect([hit, p.skips], `sea ${water}, shot ${i}`).toEqual([true, 0]);
      }
    }
  });

  it('leaves a sloping beach in the air, not rolling on under the surface', () => {
    const grid = sea(); // land at 21, then a beach dropping one block in two
    for (let x = 0; x < 60; x++) for (let z = 0; z < 40; z++) for (let y = 0; y <= (x < 30 ? 20 : Math.max(8, 20 - Math.ceil((x - 29) / 2))); y++) grid.set(x, y, z, ROCK);
    for (let deg = 5; deg <= 35; deg += 3) {
      for (let y = 21.3; y < 22.6; y += 0.1) {
        const p = low(deg, 36, { bounces: true, bounceRestitution: 0.55, gravityScale: 1, pos: { x: 29.7, y, z: 20 }, weaponId: 'grenade' });
        const at: number[] = [];
        for (let t = 0; t < 300; t++) {
          const before = p.skips!;
          const { drowned } = fly(grid, p);
          if (p.skips! > before) at.push(t);
          if (drowned) break;
        }
        at.forEach((t, n) => expect(n === 0 || t - at[n - 1] > 3, `${deg} degrees from ${y}, skips at ${at}`).toBe(true));
      }
    }
  });

  it('never ends up stuck at the surface while the sea rises', () => {
    const p = low(15, 40, { gravityScale: 1 });
    let water = SEA;
    let over = false;
    for (let i = 0; i < 900 && !over; i++) {
      water += 0.05;
      over = fly(sea(), p, [], water).drowned;
    }
    expect(over).toBe(true);
  });
});

// --- In a match --------------------------------------------------------------------------------------

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };

/** Flat land up to x = 30, top at 18; then a sea at 16, 6 deep, to the end of the map. */
function match(): MatchEngine {
  const grid = new VoxelGrid(256, 64, 40);
  for (let x = 0; x < 256; x++) for (let z = 0; z < 40; z++) for (let y = 0; y <= (x < 30 ? 17 : 9); y++) grid.set(x, y, z, y === 0 ? BEDROCK : ROCK);
  const team = (name: string, color: string) => ({ name, color, isCpu: false, cpuDifficulty: 'normal' as const, nations: ['poland'] });
  const engine = new MatchEngine({
    seed: 'skips', preset: 'shattered_archipelago', biome: 'temperate', turnSeconds: 45, retreatSeconds: 5, suddenDeathRound: 0,
    suddenDeathOneHp: false, crateIntervalTurns: 0, superWeapons: 'sandbox', teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')],
  }, grid);
  engine.waterLevel = SEA;
  engine.units.forEach((u, i) => {
    u.pos = { x: i === 0 ? 28.5 : 5.5, y: 18 + UNIT_COLLISION_RADIUS, z: 20.5 };
    u.vel = { x: 0, y: 0, z: 0 };
    u.fallStartY = u.pos.y;
    u.grounded = u.settled = true;
  });
  run(engine, 900, {}, () => engine.phase === 'ACTING');
  const active = engine.getActiveUnit()!;
  expect(active).toBe(engine.units[0]);
  active.aimYaw = Math.PI / 2; // out to sea
  active.aimPitch = 0;
  engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };
  return engine;
}

function run(engine: MatchEngine, ticks: number, input: Partial<PlayerInput> = {}, done = () => false): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks && !done(); i++) {
    engine.step({ ...IDLE, ...input }, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}
/** Fires `weapon` out to sea, level and at full power: what happened up to the shot leaving. */
function launch(engine: MatchEngine, weapon: WeaponId): SimEvent[] {
  engine.teams[engine.activeTeamIndex].ammo[weapon] = 3;
  engine.selectWeapon(weapon);
  expect(engine.selectedWeapon).toBe(weapon);
  if (weapon === 'homing') engine.homingTarget = { x: 240, y: 20, z: 20.5 };
  const events = [...run(engine, 240, { fireHeld: true }, () => engine.chargeRatio >= 1), ...run(engine, 5, {}, () => engine.projectiles.length > 0)];
  expect(engine.projectiles.length).toBe(1);
  return events;
}
/** The same, played on until every shot is gone. */
const fireLow = (engine: MatchEngine, weapon: WeaponId): SimEvent[] =>
  [...launch(engine, weapon), ...run(engine, 1200, {}, () => engine.projectiles.length === 0)];
const skipsOf = (events: SimEvent[]) => events.flatMap((e) => (e.type === 'SPLASH' && e.skip ? [e.skip] : []));

describe('fired low over the sea in a match', () => {
  it('nine weapons can skip', () => {
    expect([...SKIPPING_WEAPONS].sort()).toEqual(
      ['banana', 'bazooka', 'cluster', 'grenade', 'holy_grenade', 'homing', 'mortar', 'mustard_gas', 'poland_rocket']);
  });

  it.each<WeaponId>(['bazooka', 'mortar', 'grenade', 'cluster', 'banana', 'holy_grenade', 'mustard_gas'])(
    '%s skips, and each skip says its number', (weapon) => {
      const skips = skipsOf(fireLow(match(), weapon));
      expect(skips.length).toBeGreaterThan(0);
      expect(skips).toEqual(skips.map((_, i) => i + 1));
      expect(skips.length).toBeLessThanOrEqual(4);
    });

  it.each<WeaponId>(['molotov', 'sticky_clay'])('%s sinks', (weapon) => {
    const events = fireLow(match(), weapon);
    expect(skipsOf(events)).toEqual([]);
    expect(events.some((e) => e.type === 'SPLASH')).toBe(true);
  });

  it('homing skips when it is aimed a little down at the sea', () => {
    const engine = match();
    engine.getActiveUnit()!.aimPitch = -0.17;
    expect(skipsOf(fireLow(engine, 'homing')).length).toBeGreaterThan(0);
  });

  it('poland_rocket may skip, though its steep dive all but never does', () => {
    const engine = match();
    launch(engine, 'poland_rocket');
    expect(engine.projectiles[0].skips).toBe(0);
  });

  it('the pieces of a burst shot do not skip', () => {
    for (const weapon of ['cluster', 'banana', 'mortar'] as const) {
      const engine = match();
      launch(engine, weapon);
      engine.projectiles[0].fuse = 0.05; // bursts on land's side of the sea
      run(engine, 60, {}, () => engine.projectiles.some((p) => p.isBomblet));
      const pieces = engine.projectiles.filter((p) => p.isBomblet);
      expect(pieces.length).toBeGreaterThan(0);
      expect(pieces.every((p) => p.skips === undefined)).toBe(true);
    }
  });

  it('a grenade bursts when its fuse ends between skips', () => {
    const engine = match();
    engine.fuseSeconds = 1;
    const events = fireLow(engine, 'grenade');
    const first = events.findIndex((e) => e.type === 'SPLASH' && e.skip === 1);
    const burst = events.findIndex((e) => e.type === 'EXPLOSION');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(burst).toBeGreaterThan(first);
  });

  it('a skip does not count as the landing that starts the retreat', () => {
    const engine = match();
    launch(engine, 'bazooka');
    const events: SimEvent[] = [];
    for (let i = 0; i < 300 && skipsOf(events).length === 0; i++) events.push(...run(engine, 1));
    expect(skipsOf(events)).toEqual([1]);
    run(engine, 3);
    expect(engine.projectiles.length).toBe(1);
    expect(engine.phase).not.toBe('RETREAT');
  });
});

describe('computer players', () => {
  it.each<WeaponId>(['bazooka', 'mortar'])('plan a skipping %s to where it really lands', (weaponId) => {
    const engine = match();
    // An island far out, only within reach of a shot that skips.
    for (let x = 95; x < 256; x++) for (let z = 0; z < 40; z++) for (let y = 0; y <= 24; y++) engine.grid.set(x, y, z, ROCK);
    const active = engine.getActiveUnit()!;
    const planner = new CpuPlanner() as unknown as {
      rolloutProjectileImpact(e: MatchEngine, a: UnitState, c: object): { x: number; y: number; z: number } | null;
    };
    const planned = planner.rolloutProjectileImpact(engine, active, {
      weaponId, aimYaw: active.aimYaw, aimPitch: active.aimPitch, power: 1, fuseSeconds: 3,
    });
    const events = fireLow(engine, weaponId);
    expect(skipsOf(events).length).toBeGreaterThan(0);
    const real = events.find((e) => e.type === 'EXPLOSION');
    expect(real && 'pos' in real && real.pos.x).toBeGreaterThan(80);
    expect(planned).not.toBeNull();
    if (real?.type === 'EXPLOSION') expect(Math.hypot(planned!.x - real.pos.x, planned!.y - real.pos.y)).toBeLessThan(1);
  });

  it('do not score a shot that is still skipping as a burst in the air', () => {
    const engine = match();
    engine.lowGravityActive = true;
    const active = engine.getActiveUnit()!;
    const planner = new CpuPlanner() as unknown as {
      rolloutProjectileImpact(e: MatchEngine, a: UnitState, c: object): unknown;
    };
    for (const weaponId of ['bazooka', 'mortar'] as const) {
      const cand = { weaponId, aimYaw: active.aimYaw, aimPitch: 0, power: 1, fuseSeconds: 3 };
      expect(planner.rolloutProjectileImpact(engine, active, cand)).toBeNull(); // open sea: it sinks
    }
  });
});
