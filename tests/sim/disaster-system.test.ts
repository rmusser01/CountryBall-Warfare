import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, it, expect, vi, type Mock } from 'vitest';
import {
  scaleBallSize,
  FIXED_DT,
  VoxelMaterial,
  type SimEvent,
  type UnitState,
  type Vec3,
} from '../../src/sim/game/Types';
import {
  BOMB_DANGER_RADIUS,
  BOMB_EMBED,
  BOMB_SPEED,
  DisasterSystem,
  EARTHQUAKE_DURATION,
  LASER_BURN,
  LASER_CAP,
  LASER_LOCK,
  METEOR_COUNTS,
  METEOR_INTERVAL,
  METEOR_SPEED,
  OBELISK_CAP,
  OBELISK_MAX_SLAMS,
  type DisasterCallbacks,
} from '../../src/sim/game/DisasterSystem';
import { applyExplosion } from '../../src/sim/physics/Explosion';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { createRng } from '../../src/sim/voxel/Prng';

function makeUnit(overrides: Partial<UnitState> = {}): UnitState {
  const pos = overrides.pos ?? { x: 64.5, y: 12.2, z: 64.5 };
  return {
    id: 'u1',
    teamIndex: 1,
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 150,
    alive: true,
    poisoned: false,
    frozen: false,
    pos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: true,
    settled: true,
    sleepTimer: 0,
    fallStartY: pos.y,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: scaleBallSize(1.2),
    capsuleHeight: scaleBallSize(2.4),
    ...overrides,
  };
}

const OWNER = makeUnit({ id: 'owner', teamIndex: 0, pos: { x: 10.5, y: 12.2, z: 10.5 } });

/** Flat island: bedrock at y = 0, dirt from y = 1 up to `top` (inclusive). */
function makeFlatGrid(sizeX = 128, sizeY = 64, sizeZ = 128, top = 9): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  const data = grid.rawData();
  const layer = sizeX * sizeZ;
  data.fill(VoxelMaterial.BEDROCK, 0, layer);
  if (top >= 1) data.fill(VoxelMaterial.DIRT, layer, (top + 1) * layer);
  grid.markAllDirty();
  return grid;
}

interface Harness {
  callbacks: DisasterCallbacks;
  events: SimEvent[];
  explode: Mock<DisasterCallbacks['explode']>;
  directDamage: Mock<DisasterCallbacks['directDamage']>;
  spawnMeteor: Mock<DisasterCallbacks['spawnMeteor']>;
}

/**
 * Test callbacks mirroring MatchEngine semantics: `explode` scales maxDamage by the multiplier
 * and forwards the per-unit remaining cap into `applyExplosion`; `directDamage` multiplies too.
 */
function makeHarness(grid: VoxelGrid, units: UnitState[], damageMultiplier = 1): Harness {
  const events: SimEvent[] = [];
  const explode = vi.fn<DisasterCallbacks['explode']>(
    (
      pos: Vec3,
      radius: number,
      maxDamage: number,
      knockback: number,
      _owner: number,
      _source: string,
      remainingDamage?: Record<string, number>,
    ) => {
      applyExplosion(grid, units, pos, radius, Math.round(maxDamage * damageMultiplier), knockback, remainingDamage);
    },
  );
  const directDamage = vi.fn<DisasterCallbacks['directDamage']>((unit, amount) => {
    if (unit.frozen || !unit.alive) return;
    unit.hp = Math.max(0, unit.hp - amount * damageMultiplier);
    if (unit.hp === 0) unit.alive = false;
  });
  const spawnMeteor = vi.fn<DisasterCallbacks['spawnMeteor']>();
  const emit = (ev: SimEvent): void => {
    events.push(ev);
  };
  return {
    callbacks: { explode, directDamage, spawnMeteor, emit },
    events,
    explode,
    directDamage,
    spawnMeteor,
  };
}

function runFor(
  system: DisasterSystem,
  seconds: number,
  grid: VoxelGrid,
  units: UnitState[],
  waterLevel: number,
  rng: () => number,
  harness: Harness,
  damageMultiplier = 1,
): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    system.step(FIXED_DT, grid, units, waterLevel, rng, damageMultiplier, harness.callbacks);
  }
}

function runUntilDone(
  system: DisasterSystem,
  grid: VoxelGrid,
  units: UnitState[],
  waterLevel: number,
  rng: () => number,
  harness: Harness,
  damageMultiplier = 1,
  maxSeconds = 30,
): number {
  let t = 0;
  while (system.hasActiveDisasters() && t < maxSeconds) {
    system.step(FIXED_DT, grid, units, waterLevel, rng, damageMultiplier, harness.callbacks);
    t += FIXED_DT;
  }
  return t;
}

describe('applyExplosion per-unit remaining damage caps', () => {
  it('clamps damage to the remaining cap without the minimum floor, decrements it, and keeps knockback', () => {
    const grid = makeFlatGrid();
    const capped = makeUnit({ id: 'capped', pos: { x: 66.5, y: 12.2, z: 64.5 } });
    const exhausted = makeUnit({ id: 'exhausted', pos: { x: 62.5, y: 12.2, z: 64.5 } });
    const uncapped = makeUnit({ id: 'free', pos: { x: 64.5, y: 12.2, z: 66.5 } });
    const remaining: Record<string, number> = { capped: 7, exhausted: 0 };

    const { hits } = applyExplosion(grid, [capped, exhausted, uncapped], { x: 64.5, y: 11, z: 64.5 }, 4, 50, 20, remaining);

    expect(hits.find((h) => h.unitId === 'capped')!.damage).toBe(7);
    expect(effectiveHp(capped)).toBe(93);
    expect(remaining.capped).toBe(0);

    // Cap exhausted: 0 damage (no MIN_EXPLOSION_DAMAGE floor) but knockback still applies
    expect(hits.find((h) => h.unitId === 'exhausted')!.damage).toBe(0);
    expect(exhausted.hp).toBe(100);
    expect(Math.hypot(exhausted.vel.x, exhausted.vel.y, exhausted.vel.z)).toBeGreaterThan(1);
    expect(exhausted.grounded).toBe(false);
    expect(remaining.exhausted).toBe(0);

    // Units absent from the map behave as before
    expect(hits.find((h) => h.unitId === 'free')!.damage).toBeGreaterThan(7);
    expect('free' in remaining).toBe(false);
  });

  it('is unchanged when no cap map is provided', () => {
    const gridA = makeFlatGrid();
    const gridB = makeFlatGrid();
    const a = makeUnit({ pos: { x: 66.5, y: 12.2, z: 64.5 } });
    const b = makeUnit({ pos: { x: 66.5, y: 12.2, z: 64.5 } });
    const resA = applyExplosion(gridA, [a], { x: 64.5, y: 11, z: 64.5 }, 4, 50, 20);
    const resB = applyExplosion(gridB, [b], { x: 64.5, y: 11, z: 64.5 }, 4, 50, 20, {});
    expect(resA.hits).toEqual(resB.hits);
    expect(a.vel).toEqual(b.vel);
  });
});

describe('DisasterSystem — Marble Obelisk', () => {
  it('slams at most 6 times with strictly descending impacts and never carves bedrock', () => {
    const grid = makeFlatGrid(128, 64, 128, 50);
    const units: UnitState[] = [];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('obelisk');

    const d = system.start('obelisk', OWNER, { x: 64.5, y: 51, z: 64.5 }, grid, 6, rng);
    expect(d.phase).toBe('falling');
    expect(d.pos.y).toBe(grid.sizeY - 2);
    expect(d.vel.y).toBe(-30);
    expect(d.slamsLeft).toBe(OBELISK_MAX_SLAMS);

    runUntilDone(system, grid, units, 6, rng, h);

    const slams = h.events.filter((e): e is Extract<SimEvent, { type: 'OBELISK_SLAM' }> => e.type === 'OBELISK_SLAM');
    expect(slams).toHaveLength(OBELISK_MAX_SLAMS);
    for (let i = 1; i < slams.length; i++) {
      expect(slams[i].pos.y).toBeLessThan(slams[i - 1].pos.y);
    }
    expect(h.explode).toHaveBeenCalledTimes(OBELISK_MAX_SLAMS);
    expect(h.explode.mock.calls[0].slice(1, 6)).toEqual([6.0, 75, 30, 0, 'obelisk']);
    expect(system.hasActiveDisasters()).toBe(false);
    expect(grid.get(64, 0, 64)).toBe(VoxelMaterial.BEDROCK);
  });

  it('ends once an impact lands at y <= 2 and keeps bedrock intact', () => {
    const grid = makeFlatGrid(128, 64, 128, 9);
    const units: UnitState[] = [];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('obelisk-low');

    system.start('obelisk', OWNER, { x: 64.5, y: 10, z: 64.5 }, grid, 0, rng);
    runUntilDone(system, grid, units, 0, rng, h);

    const slams = h.events.filter((e) => e.type === 'OBELISK_SLAM');
    expect(slams.length).toBeGreaterThan(1);
    expect(slams.length).toBeLessThan(OBELISK_MAX_SLAMS);
    expect(system.hasActiveDisasters()).toBe(false);
    for (let x = 56; x <= 72; x++) {
      for (let z = 56; z <= 72; z++) {
        expect(grid.get(x, 0, z)).toBe(VoxelMaterial.BEDROCK);
      }
    }
  });

  it('splashes and ends without slamming when the impact point is below the water line', () => {
    const grid = makeFlatGrid(128, 64, 128, 3);
    const units: UnitState[] = [];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('obelisk-water');

    system.start('obelisk', OWNER, { x: 64.5, y: 4, z: 64.5 }, grid, 6, rng);
    runUntilDone(system, grid, units, 6, rng, h);

    expect(h.events.some((e) => e.type === 'SPLASH')).toBe(true);
    expect(h.events.some((e) => e.type === 'OBELISK_SLAM')).toBe(false);
    expect(h.explode).not.toHaveBeenCalled();
    expect(system.hasActiveDisasters()).toBe(false);
  });

  it('respects the 95 per-unit cap across multiple slams and scales it by the damage multiplier', () => {
    for (const mult of [1, 2]) {
      const grid = makeFlatGrid(128, 64, 128, 9);
      const victim = makeUnit({ id: 'victim', hp: 1000, pos: { x: 64.5, y: 12.2, z: 64.5 } });
      const units = [victim];
      const h = makeHarness(grid, units, mult);
      const system = new DisasterSystem();
      const rng = createRng(`obelisk-cap-${mult}`);

      system.start('obelisk', OWNER, { x: 64.5, y: 10, z: 64.5 }, grid, 0, rng);
      runUntilDone(system, grid, units, 0, rng, h, mult);

      expect(h.explode.mock.calls.length).toBeGreaterThan(1);
      expect(1000 - effectiveHp(victim)).toBe(OBELISK_CAP * mult);
    }
  });
});

describe('DisasterSystem — Tectonic Tremor', () => {
  it('jolts unfrozen units, leaves frozen units untouched, wakes settled units, and ends after 3.0s', () => {
    const grid = makeFlatGrid();
    const awake = makeUnit({ id: 'awake', settled: true, sleepTimer: 2, grounded: true, pos: { x: 40.5, y: 12.2, z: 40.5 } });
    const frozen = makeUnit({ id: 'frozen', frozen: true, pos: { x: 80.5, y: 12.2, z: 80.5 } });
    const dead = makeUnit({ id: 'dead', alive: false, hp: 0, pos: { x: 90.5, y: 12.2, z: 90.5 } });
    const units = [awake, frozen, dead];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('quake');

    const d = system.start('earthquake', OWNER, { x: 64, y: 10, z: 64 }, grid, 6, rng);
    expect(d.phase).toBe('quake');
    expect(d.timer).toBe(EARTHQUAKE_DURATION);

    system.step(FIXED_DT, grid, units, 6, rng, 1, h.callbacks);
    const horiz = Math.hypot(awake.vel.x, awake.vel.z);
    expect(horiz).toBeGreaterThanOrEqual(5 - 1e-9);
    expect(horiz).toBeLessThanOrEqual(9 + 1e-9);
    expect(awake.vel.y).toBeCloseTo(3.5, 6);
    expect(awake.settled).toBe(false);
    expect(awake.grounded).toBe(false);
    expect(awake.sleepTimer).toBe(0);
    expect(awake.fallStartY).toBe(awake.pos.y);
    expect(frozen.vel).toEqual({ x: 0, y: 0, z: 0 });
    expect(frozen.settled).toBe(true);
    expect(dead.vel).toEqual({ x: 0, y: 0, z: 0 });
    expect(h.events.filter((e) => e.type === 'EARTHQUAKE_TICK')).toEqual([{ type: 'EARTHQUAKE_TICK', intensity: 1 }]);

    runFor(system, 2.9 - FIXED_DT, grid, units, 6, rng, h);
    expect(system.hasActiveDisasters()).toBe(true);
    const ticks = h.events.filter((e) => e.type === 'EARTHQUAKE_TICK').length;
    expect(ticks).toBeGreaterThanOrEqual(19);
    expect(ticks).toBeLessThanOrEqual(21);

    runFor(system, 0.12, grid, units, 6, rng, h);
    expect(system.hasActiveDisasters()).toBe(false);
    expect(system.getFocusPoint(grid)).toBeNull();
  });
});

describe('DisasterSystem — Meteor Barrage', () => {
  it('uses the per-map-size meteor counts with targets above the water line', () => {
    const cases: Array<[number, number, number]> = [
      [128, 64, METEOR_COUNTS.small],
      [192, 72, METEOR_COUNTS.medium],
      [256, 80, METEOR_COUNTS.large],
    ];
    expect(METEOR_COUNTS).toEqual({ small: 10, medium: 13, large: 16 });
    for (const [size, height, count] of cases) {
      const grid = makeFlatGrid(size, height, size, 9);
      const system = new DisasterSystem();
      const d = system.start('meteor_barrage', OWNER, { x: size / 2, y: 10, z: size / 2 }, grid, 6, createRng(`m-${size}`));
      expect(d.phase).toBe('barrage');
      expect(d.meteorTargets).toHaveLength(count);
      expect(d.meteorsLeft).toBe(count);
      for (const t of d.meteorTargets) {
        expect(grid.getSurfaceY(t.x, t.z)).toBeGreaterThanOrEqual(6 + 1);
      }
    }
  });

  it('fills missing targets only from dry columns and skips when no land exists', () => {
    // Tiny island: findSpawnPoints yields few points; remaining fills must still be dry land.
    const grid = makeFlatGrid(128, 64, 128, 3);
    for (let x = 60; x <= 63; x++) {
      for (let z = 60; z <= 63; z++) {
        for (let y = 4; y <= 12; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const system = new DisasterSystem();
    const d = system.start('meteor_barrage', OWNER, { x: 64, y: 10, z: 64 }, grid, 6, createRng('islet'));
    expect(d.meteorTargets.length).toBeGreaterThan(0);
    expect(d.meteorTargets.length).toBeLessThanOrEqual(METEOR_COUNTS.small);
    for (const t of d.meteorTargets) {
      expect(grid.getSurfaceY(t.x, t.z)).toBeGreaterThanOrEqual(7);
    }

    const ocean = makeFlatGrid(128, 64, 128, 2);
    const oceanSystem = new DisasterSystem();
    const od = oceanSystem.start('meteor_barrage', OWNER, { x: 64, y: 3, z: 64 }, ocean, 6, createRng('ocean'));
    expect(od.meteorTargets).toHaveLength(0);
    const h = makeHarness(ocean, []);
    oceanSystem.step(FIXED_DT, ocean, [], 6, createRng('ocean'), 1, h.callbacks);
    expect(h.spawnMeteor).not.toHaveBeenCalled();
    expect(oceanSystem.hasActiveDisasters()).toBe(false);
  });

  it('launches meteors over time through spawnMeteor and finishes after the last launch', () => {
    const grid = makeFlatGrid();
    const units: UnitState[] = [];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('barrage');
    const d = system.start('meteor_barrage', OWNER, { x: 64, y: 10, z: 64 }, grid, 6, rng);
    const targets = d.meteorTargets.map((t) => ({ ...t }));

    system.step(FIXED_DT, grid, units, 6, rng, 1, h.callbacks);
    expect(h.spawnMeteor).toHaveBeenCalledTimes(1);

    runFor(system, METEOR_INTERVAL * 3, grid, units, 6, rng, h);
    expect(h.spawnMeteor.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(h.spawnMeteor.mock.calls.length).toBeLessThanOrEqual(5);
    expect(system.hasActiveDisasters()).toBe(true);

    runUntilDone(system, grid, units, 6, rng, h);
    expect(h.spawnMeteor).toHaveBeenCalledTimes(METEOR_COUNTS.small);
    expect(system.hasActiveDisasters()).toBe(false);

    h.spawnMeteor.mock.calls.forEach(([origin, vel, ownerId], i) => {
      expect(ownerId).toBe('owner');
      expect(origin.y).toBe(grid.sizeY + 18);
      expect(origin.x).toBeGreaterThanOrEqual(0);
      expect(origin.x).toBeLessThanOrEqual(grid.sizeX);
      expect(origin.z).toBeGreaterThanOrEqual(0);
      expect(origin.z).toBeLessThanOrEqual(grid.sizeZ);
      expect(Math.hypot(vel.x, vel.y, vel.z)).toBeCloseTo(METEOR_SPEED, 6);
      expect(vel.y).toBeLessThan(0);
      // Aimed at its target
      const t = targets[i];
      const toT = { x: t.x - origin.x, y: t.y - origin.y, z: t.z - origin.z };
      const len = Math.hypot(toT.x, toT.y, toT.z);
      expect(vel.x / METEOR_SPEED).toBeCloseTo(toT.x / len, 6);
      expect(vel.y / METEOR_SPEED).toBeCloseTo(toT.y / len, 6);
      expect(vel.z / METEOR_SPEED).toBeCloseTo(toT.z / len, 6);
    });
  });

  it('focuses on the island center while active', () => {
    const grid = makeFlatGrid();
    const system = new DisasterSystem();
    system.start('meteor_barrage', OWNER, { x: 20, y: 10, z: 30 }, grid, 6, createRng('focus'));
    const focus = system.getFocusPoint(grid)!;
    expect(focus.x).toBe(64);
    expect(focus.z).toBe(64);
    expect(focus.y).toBeGreaterThan(6);
  });
});

describe('DisasterSystem — Orbital Laser', () => {
  it('does no damage during the 1.1s lock, then carves stepwise down to the water floor', () => {
    const grid = makeFlatGrid(128, 64, 128, 20);
    const victim = makeUnit({ id: 'victim', pos: { x: 66.5, y: 22.2, z: 64.5 } });
    const units = [victim];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('laser');

    const d = system.start('orbital_laser', OWNER, { x: 64.5, y: 21, z: 64.5 }, grid, 6, rng);
    expect(d.phase).toBe('lock');
    runFor(system, LASER_LOCK - 0.05, grid, units, 6, rng, h);
    expect(d.phase).toBe('lock');
    expect(h.directDamage).not.toHaveBeenCalled();
    expect(grid.isSolid(64, 20, 64)).toBe(true);
    expect(victim.hp).toBe(100);

    runFor(system, 0.1, grid, units, 6, rng, h);
    expect(d.phase).toBe('beam');
    expect(d.carveFloorY).toBe(5);

    runFor(system, 1.5, grid, units, 6, rng, h);
    const ticks = h.events.filter((e): e is Extract<SimEvent, { type: 'LASER_TICK' }> => e.type === 'LASER_TICK');
    // Carves at 20.5, 18.5, ... 6.5 then stops above the floor
    expect(ticks).toHaveLength(8);
    for (let i = 1; i < ticks.length; i++) {
      expect(ticks[i].pos.y).toBeCloseTo(ticks[i - 1].pos.y - 2, 6);
    }
    expect(ticks[0].topY).toBeCloseTo(20.5, 6);
    expect(d.pos.y).toBeLessThanOrEqual(d.carveFloorY);
    expect(grid.isSolid(64, 15, 64)).toBe(false);
    expect(grid.isSolid(64, 8, 64)).toBe(false);
    expect(grid.isSolid(64, 1, 64)).toBe(true);
    expect(grid.get(64, 0, 64)).toBe(VoxelMaterial.BEDROCK);

    runUntilDone(system, grid, units, 6, rng, h);
    expect(system.hasActiveDisasters()).toBe(false);
    expect(h.events.filter((e) => e.type === 'LASER_TICK')).toHaveLength(8);
  });

  it('burns units in the column with a 0.3s cooldown, outward knockback, and the 85 cap; skips frozen units', () => {
    const grid = makeFlatGrid(128, 64, 128, 20);
    const victim = makeUnit({ id: 'victim', hp: 500, pos: { x: 66.5, y: 22.2, z: 64.5 } });
    const iced = makeUnit({ id: 'iced', frozen: true, pos: { x: 64.5, y: 22.2, z: 62.5 } });
    const far = makeUnit({ id: 'far', pos: { x: 72.5, y: 22.2, z: 64.5 } });
    const units = [victim, iced, far];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('laser-burn');

    system.start('orbital_laser', OWNER, { x: 64.5, y: 21, z: 64.5 }, grid, 6, rng);
    runFor(system, LASER_LOCK + 0.05, grid, units, 6, rng, h);

    const victimCalls = h.directDamage.mock.calls.filter(([u]) => u.id === 'victim');
    expect(victimCalls).toHaveLength(1);
    expect(victimCalls[0].slice(1)).toEqual([LASER_BURN, 0, 'orbital_laser']);
    expect(victim.vel.x).toBeGreaterThan(0);
    expect(victim.grounded).toBe(false);

    // Cooldown: no second tick within 0.3s
    runFor(system, 0.2, grid, units, 6, rng, h);
    expect(h.directDamage.mock.calls.filter(([u]) => u.id === 'victim')).toHaveLength(1);

    runUntilDone(system, grid, units, 6, rng, h);
    const total = h.directDamage.mock.calls
      .filter(([u]) => u.id === 'victim')
      .reduce((sum, [, amount]) => sum + amount, 0);
    const count = h.directDamage.mock.calls.filter(([u]) => u.id === 'victim').length;
    expect(count).toBeGreaterThanOrEqual(6);
    expect(count).toBeLessThanOrEqual(7);
    expect(total).toBeLessThanOrEqual(LASER_CAP);

    expect(h.directDamage.mock.calls.some(([u]) => u.id === 'iced')).toBe(false);
    expect(iced.vel).toEqual({ x: 0, y: 0, z: 0 });
    expect(h.directDamage.mock.calls.some(([u]) => u.id === 'far')).toBe(false);
  });

  it('clamps burn damage against the remaining cap (post-multiplier)', () => {
    const grid = makeFlatGrid(128, 64, 128, 20);
    const victim = makeUnit({ id: 'victim', hp: 500, pos: { x: 65.5, y: 22.2, z: 64.5 } });
    const units = [victim];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('laser-cap');

    const d = system.start('orbital_laser', OWNER, { x: 64.5, y: 21, z: 64.5 }, grid, 6, rng);
    d.remainingCap.victim = 30;
    runUntilDone(system, grid, units, 6, rng, h);
    const amounts = h.directDamage.mock.calls.map(([, amount]) => amount);
    expect(amounts).toEqual([12, 12, 6]);
    expect(victim.hp).toBe(470);

    // Multiplier 2: cap initializes lazily to 85 × 2 and decrements by post-multiplier damage
    const grid2 = makeFlatGrid(128, 64, 128, 20);
    const v2 = makeUnit({ id: 'v2', hp: 500, pos: { x: 65.5, y: 22.2, z: 64.5 } });
    const h2 = makeHarness(grid2, [v2], 2);
    const system2 = new DisasterSystem();
    const d2 = system2.start('orbital_laser', OWNER, { x: 64.5, y: 21, z: 64.5 }, grid2, 6, rng);
    runFor(system2, LASER_LOCK + 0.05, grid2, [v2], 6, rng, h2, 2);
    expect(d2.remainingCap.v2).toBe(LASER_CAP * 2 - LASER_BURN * 2);
  });
});

describe('DisasterSystem — 500KG Bomb', () => {
  function stepThroughBeacon(system: DisasterSystem, grid: VoxelGrid, units: UnitState[], water: number, rng: () => number, h: Harness): void {
    let guard = 0;
    while (system.disasters[0]?.phase === 'beacon' && guard++ < 120) {
      system.step(FIXED_DT, grid, units, water, rng, 1, h.callbacks);
    }
  }

  it('starts the dive inside the board, aimed at the target at 55 v/s', () => {
    const grid = makeFlatGrid();
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      for (const target of [{ x: 3.5, y: 10, z: 3.5 }, { x: 124.5, y: 10, z: 124.5 }, { x: 64.5, y: 10, z: 64.5 }]) {
        const system = new DisasterSystem();
        const h = makeHarness(grid, []);
        const rng = createRng(seed);
        const d = system.start('bomb_500kg', OWNER, target, grid, 6, rng);
        expect(d.phase).toBe('beacon');
        stepThroughBeacon(system, grid, [], 6, rng, h);
        expect(d.phase).toBe('falling');
        expect(d.pos.y).toBe(grid.sizeY + 20);
        expect(d.pos.x).toBeGreaterThanOrEqual(2);
        expect(d.pos.x).toBeLessThanOrEqual(grid.sizeX - 3);
        expect(d.pos.z).toBeGreaterThanOrEqual(2);
        expect(d.pos.z).toBeLessThanOrEqual(grid.sizeZ - 3);
        const speed = Math.hypot(d.vel.x, d.vel.y, d.vel.z);
        expect(speed).toBeCloseTo(BOMB_SPEED, 6);
        const to = { x: target.x - d.pos.x, y: target.y - d.pos.y, z: target.z - d.pos.z };
        const len = Math.hypot(to.x, to.y, to.z);
        expect(d.vel.x / speed).toBeCloseTo(to.x / len, 6);
        expect(d.vel.y / speed).toBeCloseTo(to.y / len, 6);
        expect(d.vel.z / speed).toBeCloseTo(to.z / len, 6);
      }
    }
  });

  it('embeds on a roof above the target, waits 0.75s, then detonates with R10', () => {
    const grid = makeFlatGrid();
    for (let x = 44; x <= 84; x++) {
      for (let z = 44; z <= 84; z++) {
        grid.set(x, 30, z, VoxelMaterial.ROCK);
        grid.set(x, 31, z, VoxelMaterial.ROCK);
      }
    }
    const units: UnitState[] = [];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('roof');
    const d = system.start('bomb_500kg', OWNER, { x: 64.5, y: 10, z: 64.5 }, grid, 6, rng);

    let guard = 0;
    while (d.phase !== 'embedded' && system.hasActiveDisasters() && guard++ < 600) {
      system.step(FIXED_DT, grid, units, 6, rng, 1, h.callbacks);
    }
    expect(d.phase).toBe('embedded');
    expect(d.pos.y).toBeGreaterThanOrEqual(30);
    expect(d.pos.y).toBeLessThanOrEqual(32.01);
    expect(h.events.filter((e) => e.type === 'BOMB_EMBEDDED')).toHaveLength(1);
    expect(system.getDangerZones()).toEqual([{ pos: d.pos, radius: BOMB_DANGER_RADIUS }]);

    runFor(system, BOMB_EMBED - 0.05, grid, units, 6, rng, h);
    expect(h.explode).not.toHaveBeenCalled();
    expect(system.hasActiveDisasters()).toBe(true);

    runFor(system, 0.1, grid, units, 6, rng, h);
    expect(h.explode).toHaveBeenCalledTimes(1);
    const [pos, radius, maxDamage, knockback, owner, source] = h.explode.mock.calls[0];
    expect(pos.y).toBeGreaterThanOrEqual(30);
    expect([radius, maxDamage, knockback, owner, source]).toEqual([10.0, 100, 48, 0, 'bomb_500kg']);
    expect(system.hasActiveDisasters()).toBe(false);
  });

  it('embeds at the target on open ground and its detonation preserves bedrock', () => {
    const grid = makeFlatGrid();
    const units: UnitState[] = [];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('open');
    const d = system.start('bomb_500kg', OWNER, { x: 64.5, y: 10, z: 64.5 }, grid, 6, rng);
    let guard = 0;
    while (d.phase !== 'embedded' && system.hasActiveDisasters() && guard++ < 600) {
      system.step(FIXED_DT, grid, units, 6, rng, 1, h.callbacks);
    }
    expect(d.phase).toBe('embedded');
    expect(Math.hypot(d.pos.x - 64.5, d.pos.y - 10, d.pos.z - 64.5)).toBeLessThan(1.5);

    runUntilDone(system, grid, units, 6, rng, h);
    expect(h.explode).toHaveBeenCalledTimes(1);
    expect(grid.isSolid(64, 5, 64)).toBe(false);
    for (let x = 54; x <= 75; x++) {
      for (let z = 54; z <= 75; z++) {
        expect(grid.get(x, 0, z)).toBe(VoxelMaterial.BEDROCK);
      }
    }
  });

  it('embeds on the first unit in its path', () => {
    const grid = makeFlatGrid();
    const victim = makeUnit({ id: 'victim', pos: { x: 64.5, y: 12.2, z: 64.5 } });
    const units = [victim];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('unit-hit');
    const d = system.start('bomb_500kg', OWNER, { x: 64.5, y: 12.2, z: 64.5 }, grid, 6, rng);
    let guard = 0;
    while (d.phase !== 'embedded' && system.hasActiveDisasters() && guard++ < 600) {
      system.step(FIXED_DT, grid, units, 6, rng, 1, h.callbacks);
    }
    expect(d.phase).toBe('embedded');
    expect(d.pos.y).toBeGreaterThan(11);
  });

  it('splashes without detonating when aimed into water', () => {
    const grid = makeFlatGrid(128, 64, 128, 2);
    const units: UnitState[] = [];
    const h = makeHarness(grid, units);
    const system = new DisasterSystem();
    const rng = createRng('splash');
    system.start('bomb_500kg', OWNER, { x: 64.5, y: 3, z: 64.5 }, grid, 6, rng);
    runUntilDone(system, grid, units, 6, rng, h);
    expect(h.events.some((e) => e.type === 'SPLASH')).toBe(true);
    expect(h.events.some((e) => e.type === 'BOMB_EMBEDDED')).toBe(false);
    expect(h.explode).not.toHaveBeenCalled();
    expect(system.hasActiveDisasters()).toBe(false);
  });
});

describe('DisasterSystem — queries & lifecycle', () => {
  it('reports focus points, danger zones, activity, and clears', () => {
    const grid = makeFlatGrid();
    const system = new DisasterSystem();
    const rng = createRng('queries');
    expect(system.hasActiveDisasters()).toBe(false);
    expect(system.getFocusPoint(grid)).toBeNull();
    expect(system.getDangerZones()).toEqual([]);

    const laser = system.start('orbital_laser', OWNER, { x: 30.5, y: 10, z: 40.5 }, grid, 6, rng);
    expect(system.hasActiveDisasters()).toBe(true);
    expect(system.getFocusPoint(grid)).toEqual(laser.pos);
    expect(system.getDangerZones()).toEqual([{ pos: laser.pos, radius: 8, horizontal: true }]);

    system.clear();
    expect(system.hasActiveDisasters()).toBe(false);
    expect(system.disasters).toHaveLength(0);

    const obelisk = system.start('obelisk', OWNER, { x: 50.5, y: 10, z: 50.5 }, grid, 6, rng);
    expect(system.getFocusPoint(grid)).toEqual(obelisk.pos);
    expect(system.getDangerZones()).toEqual([{ pos: obelisk.pos, radius: 8 }]);
    system.clear();

    const bomb = system.start('bomb_500kg', OWNER, { x: 70.5, y: 10, z: 70.5 }, grid, 6, rng);
    expect(system.getFocusPoint(grid)).toEqual(bomb.pos);
    // Beacon phase is not a danger zone yet
    expect(system.getDangerZones()).toEqual([]);
    const h = makeHarness(grid, []);
    while (bomb.phase === 'beacon') system.step(FIXED_DT, grid, [], 6, rng, 1, h.callbacks);
    // Falling bomb's danger zone is centred on its aim point
    expect(system.getDangerZones()).toEqual([{ pos: bomb.target, radius: BOMB_DANGER_RADIUS }]);
    system.clear();

    system.start('earthquake', OWNER, { x: 64, y: 10, z: 64 }, grid, 6, rng);
    expect(system.getFocusPoint(grid)).toBeNull();
    expect(system.getDangerZones()).toEqual([]);
  });

  it('is deterministic for identical seeds', () => {
    const run = (): Vec3[] => {
      const grid = makeFlatGrid();
      const h = makeHarness(grid, []);
      const system = new DisasterSystem();
      const rng = createRng('det');
      system.start('meteor_barrage', OWNER, { x: 64, y: 10, z: 64 }, grid, 6, rng);
      runUntilDone(system, grid, [], 6, rng, h);
      return h.spawnMeteor.mock.calls.map(([origin]) => origin);
    };
    expect(run()).toEqual(run());
  });
});
