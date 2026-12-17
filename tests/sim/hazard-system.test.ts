import { describe, it, expect, vi } from 'vitest';
import {
  FIXED_DT,
  VoxelMaterial,
  type MineState,
  type UnitState,
} from '../../src/sim/game/Types';
import {
  FIRE_EMBER_BURN_COOLDOWN,
  FIRE_EMBER_BURN_DAMAGE,
  FIRE_EMBER_SLIDE_KNOCKBACK,
  GAS_CLOUD_LIFETIME,
  GAS_CLOUD_RADIUS,
  HazardSystem,
  MAX_ACTIVE_FIRE_EMBERS,
  POISON_TICK_DAMAGE,
  type HazardStepCallbacks,
} from '../../src/sim/game/HazardSystem';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { createRng } from '../../src/sim/voxel/Prng';

function makeUnit(overrides: Partial<UnitState> = {}): UnitState {
  const pos = overrides.pos ?? { x: 40.5, y: 11.2, z: 40.5 };
  return {
    id: 'u1',
    teamIndex: 0,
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
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    ...overrides,
  };
}

function makeMine(overrides: Partial<MineState> = {}): MineState {
  return {
    id: 'm1',
    ownerId: 'u1',
    pos: { x: 40.5, y: 10.2, z: 40.5 },
    vel: { x: 0, y: 0, z: 0 },
    armed: true,
    armTimer: 0,
    triggered: false,
    fuseTimer: 1.5,
    grounded: true,
    ...overrides,
  };
}

function makeCallbacks(): {
  callbacks: HazardStepCallbacks;
  onFireDamage: ReturnType<typeof vi.fn>;
  onGasPoison: ReturnType<typeof vi.fn>;
  onMineTriggered: ReturnType<typeof vi.fn>;
} {
  const onFireDamage = vi.fn();
  const onGasPoison = vi.fn();
  const onMineTriggered = vi.fn();
  return {
    callbacks: { onFireDamage, onGasPoison, onMineTriggered },
    onFireDamage,
    onGasPoison,
    onMineTriggered,
  };
}

function fillFlatSurface(
  grid: VoxelGrid,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  topY: number,
  mat: VoxelMaterial,
): void {
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      for (let y = 0; y <= topY; y++) {
        grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : mat);
      }
    }
  }
}

describe('HazardSystem', () => {
  it('enforces MAX_ACTIVE_FIRE_EMBERS (36) via FIFO eviction and is deterministic', () => {
    const hsA = new HazardSystem();
    const hsB = new HazardSystem();
    const rngA = createRng('ember-cap-seed');
    const rngB = createRng('ember-cap-seed');

    hsA.spawnFireBurst({ x: 30, y: 15, z: 30 }, 24, 0, rngA);
    const firstOldestId = hsA.fireEmbers[0].id;
    hsA.spawnFireBurst({ x: 32, y: 15, z: 32 }, 24, 1, rngA);

    hsB.spawnFireBurst({ x: 30, y: 15, z: 30 }, 24, 0, rngB);
    hsB.spawnFireBurst({ x: 32, y: 15, z: 32 }, 24, 1, rngB);

    expect(MAX_ACTIVE_FIRE_EMBERS).toBe(36);
    expect(hsA.fireEmbers).toHaveLength(36);
    expect(hsA.fireEmbers.some((e) => e.id === firstOldestId)).toBe(false);
    expect(hsA.fireEmbers).toEqual(hsB.fireEmbers);
    expect(hsA.hasActiveHazards()).toBe(true);
    expect(hsA.getFocusCentroid()).not.toBeNull();

    hsA.clear();
    expect(hsA.hasActiveHazards()).toBe(false);
    expect(hsA.getFocusCentroid()).toBeNull();
  });

  it('scorches surface GRASS/DIRT/SAND/SNOW to CHARRED once per cell without carving or modifying BEDROCK/AIR', () => {
    const grid = new VoxelGrid();
    fillFlatSurface(grid, 20, 60, 20, 60, 9, VoxelMaterial.GRASS);
    grid.set(42, 9, 40, VoxelMaterial.BEDROCK);
    grid.set(43, 9, 40, VoxelMaterial.SAND);
    grid.set(44, 9, 40, VoxelMaterial.SNOW);
    grid.set(45, 9, 40, VoxelMaterial.DIRT);
    grid.set(46, 9, 40, VoxelMaterial.ROCK);
    grid.drainDirtyChunks();

    const hs = new HazardSystem();
    const { callbacks } = makeCallbacks();

    // Manually place grounded/landing embers over each test voxel
    const testCoords: Array<{ x: number; z: number }> = [
      { x: 40.5, z: 40.5 }, // GRASS
      { x: 42.5, z: 40.5 }, // BEDROCK
      { x: 43.5, z: 40.5 }, // SAND
      { x: 44.5, z: 40.5 }, // SNOW
      { x: 45.5, z: 40.5 }, // DIRT
      { x: 46.5, z: 40.5 }, // ROCK
    ];

    for (const [idx, c] of testCoords.entries()) {
      hs.fireEmbers.push({
        id: `e_${idx}`,
        ownerTeamIndex: 0,
        pos: { x: c.x, y: 10.1, z: c.z },
        vel: { x: 0, y: 0, z: 0 },
        life: 3.0,
        maxLife: 3.0,
        grounded: true,
        lastScorchedKey: null,
        burnCooldowns: {},
      });
    }

    hs.step(FIXED_DT, grid, [], [], 2, { x: 0, z: 0 }, callbacks);

    // GRASS, SAND, SNOW, DIRT become CHARRED (still solid, zero carving)
    expect(grid.get(40, 9, 40)).toBe(VoxelMaterial.CHARRED);
    expect(grid.get(43, 9, 40)).toBe(VoxelMaterial.CHARRED);
    expect(grid.get(44, 9, 40)).toBe(VoxelMaterial.CHARRED);
    expect(grid.get(45, 9, 40)).toBe(VoxelMaterial.CHARRED);
    // BEDROCK and ROCK are untouched
    expect(grid.get(42, 9, 40)).toBe(VoxelMaterial.BEDROCK);
    expect(grid.get(46, 9, 40)).toBe(VoxelMaterial.ROCK);
    // AIR above remains AIR
    expect(grid.get(40, 10, 40)).toBe(VoxelMaterial.AIR);

    // Subsequent step on the same cell must NOT re-mark chunks dirty (single scorch per cell)
    grid.drainDirtyChunks();
    hs.step(FIXED_DT, grid, [], [], 2, { x: 0, z: 0 }, callbacks);
    expect(grid.drainDirtyChunks()).toHaveLength(0);
  });

  it('applies gravity and wind to airborne embers, lands on solid terrain, scorches, and expires cleanly', () => {
    const grid = new VoxelGrid();
    fillFlatSurface(grid, 10, 80, 10, 80, 9, VoxelMaterial.GRASS);

    const hs = new HazardSystem();
    const { callbacks } = makeCallbacks();
    const rng = createRng('airborne-ember-seed');

    hs.spawnFireBurst({ x: 40.5, y: 12.0, z: 40.5 }, 6, 0, rng);
    expect(hs.fireEmbers).toHaveLength(6);
    expect(hs.fireEmbers.every((e) => !e.grounded)).toBe(true);

    // Step 1.5 seconds — embers should arc, drift, land, and scorch grass
    for (let i = 0; i < 90; i++) {
      hs.step(FIXED_DT, grid, [], [], 2, { x: 8, z: 0 }, callbacks);
    }

    expect(hs.fireEmbers.length).toBeGreaterThan(0);
    expect(hs.fireEmbers.some((e) => e.grounded)).toBe(true);
    let charredCount = 0;
    for (let x = 10; x <= 80; x++) {
      for (let z = 10; z <= 80; z++) {
        if (grid.get(x, 9, z) === VoxelMaterial.CHARRED) charredCount++;
      }
    }
    expect(charredCount).toBeGreaterThan(0);

    // Step another 3 seconds — all embers should expire
    for (let i = 0; i < 180; i++) {
      hs.step(FIXED_DT, grid, [], [], 2, { x: 8, z: 0 }, callbacks);
    }
    expect(hs.fireEmbers).toHaveLength(0);
    expect(hs.hasActiveHazards()).toBe(false);
  });

  it('burns nearby units on cooldown with slide knockback and triggers armed mines within radius', () => {
    const grid = new VoxelGrid();
    fillFlatSurface(grid, 20, 60, 20, 60, 9, VoxelMaterial.DIRT);

    const hs = new HazardSystem();
    const { callbacks, onFireDamage, onMineTriggered } = makeCallbacks();

    const target = makeUnit({
      id: 'enemy',
      teamIndex: 1,
      pos: { x: 40.8, y: 11.2, z: 40.5 },
      grounded: true,
      settled: true,
      sleepTimer: 0.2,
    });
    const armedMine = makeMine({
      id: 'mine-armed',
      pos: { x: 40.5, y: 10.2, z: 40.9 },
      armed: true,
      triggered: false,
    });
    const unarmedMine = makeMine({
      id: 'mine-unarmed',
      pos: { x: 40.5, y: 10.2, z: 40.7 },
      armed: false,
      triggered: false,
    });

    hs.fireEmbers.push({
      id: 'ember_burn',
      ownerTeamIndex: 0,
      pos: { x: 40.5, y: 10.1, z: 40.5 },
      vel: { x: 0, y: 0, z: 0 },
      life: 3.0,
      maxLife: 3.0,
      grounded: true,
      lastScorchedKey: null,
      burnCooldowns: {},
    });

    hs.step(FIXED_DT, grid, [target], [armedMine, unarmedMine], 2, { x: 0, z: 0 }, callbacks);

    expect(onFireDamage).toHaveBeenCalledTimes(1);
    expect(onFireDamage).toHaveBeenCalledWith(
      target,
      FIRE_EMBER_BURN_DAMAGE,
      expect.objectContaining({ x: 40.5, z: 40.5 }),
      0,
    );
    expect(target.vel.y).toBeCloseTo(4.0, 5);
    expect(Math.hypot(target.vel.x, target.vel.z)).toBeCloseTo(FIRE_EMBER_SLIDE_KNOCKBACK, 5);
    expect(target.grounded).toBe(false);
    expect(target.settled).toBe(false);
    expect(target.sleepTimer).toBe(0);

    // Armed mine triggered, unarmed mine untouched
    expect(armedMine.triggered).toBe(true);
    expect(unarmedMine.triggered).toBe(false);
    expect(onMineTriggered).toHaveBeenCalledTimes(1);
    expect(onMineTriggered).toHaveBeenCalledWith(armedMine);

    // Immediate next tick respects burn cooldown
    hs.step(FIXED_DT, grid, [target], [armedMine, unarmedMine], 2, { x: 0, z: 0 }, callbacks);
    expect(onFireDamage).toHaveBeenCalledTimes(1);
    expect(onMineTriggered).toHaveBeenCalledTimes(1);

    // After burn cooldown elapses, unit burns again
    const stepsForCooldown = Math.ceil(FIRE_EMBER_BURN_COOLDOWN / FIXED_DT) + 1;
    for (let i = 0; i < stepsForCooldown; i++) {
      hs.step(FIXED_DT, grid, [target], [armedMine, unarmedMine], 2, { x: 0, z: 0 }, callbacks);
    }
    expect(onFireDamage.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('enforces burn cooldown per unit across overlapping embers from a single burst', () => {
    const grid = new VoxelGrid();
    fillFlatSurface(grid, 20, 60, 20, 60, 9, VoxelMaterial.DIRT);

    const hs = new HazardSystem();
    const { callbacks, onFireDamage } = makeCallbacks();
    const rng = createRng('direct-hit-burst-seed');

    const target = makeUnit({
      id: 'victim',
      teamIndex: 1,
      pos: { x: 40.5, y: 11.2, z: 40.5 },
      grounded: true,
      settled: true,
    });

    // Spawn 12 overlapping embers directly at the unit (Molotov direct-hit scenario)
    hs.spawnFireBurst({ x: 40.5, y: 11.2, z: 40.5 }, 12, 0, rng);
    hs.step(FIXED_DT, grid, [target], [], 2, { x: 0, z: 0 }, callbacks);

    // Must trigger at most ONCE on the burst tick, not 12x simultaneously
    expect(onFireDamage).toHaveBeenCalledTimes(1);
    expect(target.vel.y).toBeCloseTo(4.0, 5);
    expect(Math.hypot(target.vel.x, target.vel.z)).toBeCloseTo(FIRE_EMBER_SLIDE_KNOCKBACK, 5);

    // Once cooldown elapses, a nearby ember can burn the unit again
    const cooldownTicks = Math.ceil(FIRE_EMBER_BURN_COOLDOWN / FIXED_DT) + 1;
    // Keep target near a grounded ember so it remains in range after cooldown
    hs.fireEmbers[0].pos = { x: 40.5, y: 10.1, z: 40.5 };
    hs.fireEmbers[0].vel = { x: 0, y: 0, z: 0 };
    hs.fireEmbers[0].grounded = true;
    for (let i = 0; i < cooldownTicks; i++) {
      hs.step(FIXED_DT, grid, [target], [], 2, { x: 0, z: 0 }, callbacks);
    }
    expect(onFireDamage.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(onFireDamage.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('extinguishes fire embers immediately on water contact or board exit', () => {
    const grid = new VoxelGrid();
    const hs = new HazardSystem();
    const { callbacks } = makeCallbacks();
    const waterLevel = 6.0;

    hs.fireEmbers.push(
      {
        id: 'wet',
        ownerTeamIndex: 0,
        pos: { x: 30, y: waterLevel + 0.1, z: 30 },
        vel: { x: 0, y: -1, z: 0 },
        life: 3.0,
        maxLife: 3.0,
        grounded: false,
        lastScorchedKey: null,
        burnCooldowns: {},
      },
      {
        id: 'oob',
        ownerTeamIndex: 0,
        pos: { x: -20, y: 20, z: 30 },
        vel: { x: -5, y: 0, z: 0 },
        life: 3.0,
        maxLife: 3.0,
        grounded: false,
        lastScorchedKey: null,
        burnCooldowns: {},
      },
    );

    hs.step(FIXED_DT, grid, [], [], waterLevel, { x: 0, z: 0 }, callbacks);
    expect(hs.fireEmbers).toHaveLength(0);
    expect(hs.hasActiveHazards()).toBe(false);
  });

  it('applies gas cloud poison only once per unit per cloud, drifts with wind, and floors initial poison damage at 1 HP', () => {
    const grid = new VoxelGrid();
    const hs = new HazardSystem();
    const { callbacks, onGasPoison } = makeCallbacks();

    const healthy = makeUnit({ id: 'healthy', hp: 50, pos: { x: 40, y: 11, z: 40 } });
    const lowHp = makeUnit({ id: 'low', hp: 3, pos: { x: 42, y: 11, z: 40 } });
    const oneHp = makeUnit({ id: 'one', hp: 1, pos: { x: 41, y: 11, z: 41 } });
    const farUnit = makeUnit({ id: 'far', hp: 100, pos: { x: 80, y: 11, z: 80 } });

    hs.spawnGasCloud({ x: 40, y: 11, z: 40 }, 1);
    expect(hs.gasClouds).toHaveLength(1);
    expect(hs.gasClouds[0].radius).toBe(GAS_CLOUD_RADIUS);
    expect(hs.gasClouds[0].life).toBe(GAS_CLOUD_LIFETIME);

    const startX = hs.gasClouds[0].pos.x;
    hs.step(FIXED_DT, grid, [healthy, lowHp, oneHp, farUnit], [], 6, { x: 10, z: 0 }, callbacks);

    // Drifts gently with wind
    expect(hs.gasClouds[0].pos.x).toBeGreaterThan(startX);

    expect(healthy.poisoned).toBe(true);
    expect(lowHp.poisoned).toBe(true);
    expect(oneHp.poisoned).toBe(true);
    expect(farUnit.poisoned).toBe(false);

    expect(onGasPoison).toHaveBeenCalledTimes(3);
    expect(onGasPoison).toHaveBeenCalledWith(healthy, POISON_TICK_DAMAGE, expect.any(Object), 1);
    expect(onGasPoison).toHaveBeenCalledWith(lowHp, 2, expect.any(Object), 1);
    expect(onGasPoison).toHaveBeenCalledWith(oneHp, 0, expect.any(Object), 1);

    // Stepping again does NOT re-apply poison from the same cloud
    hs.step(FIXED_DT, grid, [healthy, lowHp, oneHp, farUnit], [], 6, { x: 10, z: 0 }, callbacks);
    expect(onGasPoison).toHaveBeenCalledTimes(3);
  });

  it('applies TURN_END poison ticks of -5 HP and strictly floors at 1 HP (never directly kills)', () => {
    const hs = new HazardSystem();
    const onTick = vi.fn();

    const normal = makeUnit({ id: 'normal', hp: 30, poisoned: true });
    const nearFloor = makeUnit({ id: 'near', hp: 4, poisoned: true });
    const suddenDeathOneHp = makeUnit({ id: 'sd1', hp: 1, poisoned: true });
    const unpoisoned = makeUnit({ id: 'clean', hp: 50, poisoned: false });
    const dead = makeUnit({ id: 'dead', hp: 0, alive: false, poisoned: true });

    hs.applyTurnEndPoisonTicks([normal, nearFloor, suddenDeathOneHp, unpoisoned, dead], onTick);

    expect(normal.hp).toBe(25);
    expect(normal.hurtTimer).toBeCloseTo(0.6, 5);
    expect(normal.alive).toBe(true);

    expect(nearFloor.hp).toBe(1);
    expect(nearFloor.hurtTimer).toBeCloseTo(0.6, 5);
    expect(nearFloor.alive).toBe(true);

    expect(suddenDeathOneHp.hp).toBe(1);
    expect(suddenDeathOneHp.alive).toBe(true);

    expect(unpoisoned.hp).toBe(50);
    expect(dead.hp).toBe(0);

    expect(onTick).toHaveBeenCalledTimes(2);
    expect(onTick).toHaveBeenCalledWith(normal, 5);
    expect(onTick).toHaveBeenCalledWith(nearFloor, 3);
  });
});
