import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, expect, it } from 'vitest';
import { CHARGE_DURATION, CHARGE_REPORT_WINDOW_SECONDS, MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  AIM_PITCH_MAX,
  AIM_PITCH_MIN,
  DEATH_ANIM_SECONDS,
  FIXED_DT,
  INITIAL_WATER_LEVEL,
  isUnderWaterline,
  UNIT_COLLISION_RADIUS,
  UNIT_MAX_HP,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
} from '../../src/sim/game/Types';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

/** Builds a flat dry island slab (y = 0..16 across x/z = 12..115) for deterministic, fast tests. */
function makeFlatIslandGrid(surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 12 && x <= 115 && z >= 12 && z <= 115) {
        for (let y = 1; y < surfaceY; y++) {
          grid.set(x, y, z, VoxelMaterial.DIRT);
        }
        grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'test-seed-42',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    teams: [
      {
        name: 'Red',
        color: '#e63946',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['poland', 'usa'],
      },
      {
        name: 'Blue',
        color: '#3a86ff',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['uk', 'france'],
      },
    ],
    ...overrides,
  };
}

function stepSeconds(
  engine: MatchEngine,
  seconds: number,
  input: PlayerInput = IDLE_INPUT,
): SimEvent[] {
  const events: SimEvent[] = [];
  const ticks = Math.ceil(seconds / FIXED_DT);
  for (let i = 0; i < ticks; i++) {
    engine.step(input, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}

function stepUntil(
  engine: MatchEngine,
  predicate: () => boolean,
  maxSeconds = 20,
  input: PlayerInput = IDLE_INPUT,
): SimEvent[] {
  const events: SimEvent[] = [];
  const maxTicks = Math.ceil(maxSeconds / FIXED_DT);
  for (let i = 0; i < maxTicks; i++) {
    if (predicate()) return events;
    engine.step(input, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}

describe('MatchEngine', () => {
  it('initializes with generated island when existingGrid is omitted and interleaves team spawns', () => {
    const engine = new MatchEngine(makeConfig());
    expect(engine.phase).toBe('TURN_INTRO');
    expect(engine.roundNumber).toBe(1);
    expect(engine.waterLevel).toBe(INITIAL_WATER_LEVEL);
    expect(engine.units).toHaveLength(4);
    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.getActiveUnit()?.teamIndex).toBe(0);
    for (const unit of engine.units) {
      expect(unit.alive).toBe(true);
      expect(unit.pos.y).toBeGreaterThan(engine.waterLevel + UNIT_COLLISION_RADIUS);
    }
  });

  it('units are created at 0.75 size', () => {
    const engine = new MatchEngine(makeConfig());
    const poland = engine.units.find((u) => u.nationId === 'poland')!;
    expect(poland.capsuleRadius).toBe(0.9);
    expect(poland.capsuleHeight).toBe(1.8);
  });

  it('a ball standing on ground one block under the water does not drown', () => {
    const groundTop = INITIAL_WATER_LEVEL - 1;
    const engine = new MatchEngine(makeConfig(), makeFlatIslandGrid(groundTop - 1));
    expect(engine.waterLevel).toBe(INITIAL_WATER_LEVEL);
    engine.units.forEach((u, i) => {
      u.pos = { x: 30.5 + i * 8, y: groundTop + UNIT_COLLISION_RADIUS, z: 30.5 };
      u.vel = { x: 0, y: 0, z: 0 };
      u.fallStartY = u.pos.y;
    });
    stepSeconds(engine, 1);
    for (const u of engine.units) expect(u.alive, u.id).toBe(true);
    expect(isUnderWaterline({ x: 0, y: engine.waterLevel - 1.3 + UNIT_COLLISION_RADIUS, z: 0 }, engine.waterLevel)).toBe(true);
    expect(isUnderWaterline({ x: 0, y: groundTop + UNIT_COLLISION_RADIUS, z: 0 }, engine.waterLevel)).toBe(false);
  });

  it('alternates teams on skip, wraps rounds, and triggers Sudden Death with water rise and 1 HP option', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeConfig({ suddenDeathRound: 2, suddenDeathOneHp: true }),
      grid,
    );

    // Advance from TURN_INTRO to ACTING (Team 0)
    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.roundNumber).toBe(1);

    // Team 0 skips -> Team 1
    engine.skipTurn();
    expect(engine.phase).toBe('TURN_END');
    stepUntil(engine, () => engine.phase === 'ACTING', 4);
    expect(engine.activeTeamIndex).toBe(1);
    expect(engine.roundNumber).toBe(1);
    expect(engine.suddenDeathActive).toBe(false);

    // Team 1 skips -> round wraps to Round 2 -> Sudden Death activates!
    engine.skipTurn();
    const events = stepUntil(engine, () => engine.phase === 'ACTING', 4);

    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.roundNumber).toBe(2);
    expect(engine.suddenDeathActive).toBe(true);
    expect(engine.waterLevel).toBeCloseTo(INITIAL_WATER_LEVEL + 2.5, 5);
    expect(
      events.some((e) => e.type === 'SUDDEN_DEATH' && e.firstTrigger === true),
    ).toBe(true);
    for (const u of engine.units) {
      expect(u.hp).toBe(1);
    }

    // Complete Round 2 -> Round 3 rises water again by +2.5 with firstTrigger = false
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'ACTING', 4);
    engine.skipTurn();
    const round3Events = stepUntil(engine, () => engine.phase === 'ACTING', 4);
    expect(engine.roundNumber).toBe(3);
    expect(engine.waterLevel).toBeCloseTo(INITIAL_WATER_LEVEL + 5.0, 5);
    expect(
      round3Events.some((e) => e.type === 'SUDDEN_DEATH' && e.firstTrigger === false),
    ).toBe(true);
  });

  it('triggers round wrap and Sudden Death even after Team 0 is eliminated', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeConfig({
        suddenDeathRound: 2,
        teams: [
          { name: 'Red', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
          { name: 'Blue', color: '#3a86ff', isCpu: false, cpuDifficulty: 'normal', nations: ['uk'] },
          { name: 'Gold', color: '#ffb703', isCpu: false, cpuDifficulty: 'normal', nations: ['germany'] },
        ],
      }),
      grid,
    );

    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    expect(engine.activeTeamIndex).toBe(0);

    // Eliminate Team 0 before round wrap
    for (const u of engine.units) {
      if (u.teamIndex === 0) {
        u.hp = 0;
        u.alive = false;
      }
    }

    // Advance from Team 0 -> Team 1 (still round 1)
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'ACTING', 4);
    expect(engine.activeTeamIndex).toBe(1);
    expect(engine.roundNumber).toBe(1);

    // Advance Team 1 -> Team 2 (still round 1)
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'ACTING', 4);
    expect(engine.activeTeamIndex).toBe(2);
    expect(engine.roundNumber).toBe(1);

    // Advance Team 2 -> wraps to Team 1 (nextAliveTeamIndex 1 <= prevTeamIndex 2) -> Round 2 + Sudden Death!
    engine.skipTurn();
    const events = stepUntil(engine, () => engine.phase === 'ACTING', 4);
    expect(engine.activeTeamIndex).toBe(1);
    expect(engine.roundNumber).toBe(2);
    expect(engine.suddenDeathActive).toBe(true);
    expect(engine.waterLevel).toBeCloseTo(INITIAL_WATER_LEVEL + 2.5, 5);
    expect(events.some((e) => e.type === 'SUDDEN_DEATH')).toBe(true);
  });

  it('enforces Shotgun 2-shot lock, deals hitscan damage + knockback, and advances turn after shot 2', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const shooter = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex === 1)!;

    // Position enemy directly in front (+Z) of shooter
    shooter.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 50 };
    shooter.vel = { x: 0, y: 0, z: 0 };
    shooter.aimYaw = 0; // +Z direction
    shooter.yaw = 0;
    shooter.aimPitch = 0;

    enemy.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 62 };
    enemy.vel = { x: 0, y: 0, z: 0 };
    const enemyHpBefore = enemy.hp;

    engine.selectWeapon('shotgun');
    expect(engine.selectedWeapon).toBe('shotgun');
    expect(engine.shotgunShotsLeft).toBe(2);

    // Fire Shot 1 (edge trigger)
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    const shot1Events = engine.drainEvents();
    expect(shot1Events.some((e) => e.type === 'SHOTGUN_TRACE')).toBe(true);
    expect(engine.shotgunShotsLeft).toBe(1);
    expect(effectiveHp(enemy)).toBe(enemyHpBefore - 25);
    expect(enemy.vel.z).toBeGreaterThan(5);
    expect(engine.phase).toBe('RESOLVING');

    // Release fire and settle -> should return to ACTING for the SAME team & unit, locked on shotgun!
    stepUntil(engine, () => engine.phase === 'ACTING', 8, IDLE_INPUT);
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.activeUnitId).toBe(shooter.id);
    expect(engine.shotgunShotsLeft).toBe(1);
    expect(engine.selectedWeapon).toBe('shotgun');

    // Attempt to switch weapon -> must remain locked to shotgun
    engine.selectWeapon('bazooka');
    expect(engine.selectedWeapon).toBe('shotgun');
    engine.cycleWeapon(1);
    expect(engine.selectedWeapon).toBe('shotgun');

    // Fire Shot 2 -> should advance turn to Team 1 after resolving
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.shotgunShotsLeft).toBe(0);
    expect(engine.phase).toBe('RESOLVING');

    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 10, IDLE_INPUT);
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTeamIndex).toBe(1);
  });

  it('runs Dynamite 5s retreat and carves a crater on detonation', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.vel = { x: 0, y: 0, z: 0 };

    // Keep other units away from blast
    for (const u of engine.units) {
      if (u.id !== active.id) {
        u.pos = { x: 25 + u.teamIndex * 10, y: 17 + UNIT_COLLISION_RADIUS, z: 25 };
      }
    }

    const ammoBefore = engine.teams[0].ammo.dynamite;
    engine.selectWeapon('dynamite');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.drainEvents();

    expect(engine.teams[0].ammo.dynamite).toBe(ammoBefore - 1);
    expect(engine.phase).toBe('RETREAT');
    expect(engine.retreatTimer).toBeGreaterThan(4.8);
    expect(engine.projectiles).toHaveLength(1);
    const dropPos = { ...engine.projectiles[0].pos };

    // Run away during retreat (+X direction) for 2 seconds
    stepSeconds(engine, 2.0, { ...IDLE_INPUT, moveX: 1 });
    expect(active.pos.x).toBeGreaterThan(72);
    expect(engine.phase).toBe('RETREAT');
    expect(engine.projectiles).toHaveLength(1); // Has NOT exploded yet

    // Step through remaining retreat and detonation
    const events = stepUntil(engine, () => engine.phase === 'TURN_END', 8, IDLE_INPUT);
    expect(events.some((e) => e.type === 'EXPLOSION' && e.radius >= 6)).toBe(true);
    // Verify crater was carved below dropPos
    expect(grid.isSolid(Math.floor(dropPos.x), 16, Math.floor(dropPos.z))).toBe(false);
    expect(grid.isSolid(Math.floor(dropPos.x), 14, Math.floor(dropPos.z))).toBe(false);
  });

  it('immediately cancels RETREAT into RESOLVING if active unit takes damage', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.vel = { x: 0, y: 0, z: 0 };

    engine.selectWeapon('dynamite');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');
    expect(engine.retreatTimer).toBeGreaterThan(4.5);

    // Place an armed triggered mine about to blow right next to active unit
    engine.mines.push({
      id: 'trap_mine',
      ownerId: 'enemy',
      pos: { x: 66, y: 17.55, z: 64.5 },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: true,
      fuseTimer: 0.05,
      grounded: true,
    });

    stepSeconds(engine, 0.2, IDLE_INPUT);
    expect(engine.phase).toBe('RESOLVING');
    expect(effectiveHp(active)).toBeLessThan(100);
  });

  it('splits Cluster Bomb into 5 bomblets on detonation', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 50, y: 17 + UNIT_COLLISION_RADIUS, z: 50 };
    active.aimYaw = 0;
    active.aimPitch = Math.PI / 4;

    const ammoBefore = engine.teams[0].ammo.cluster;
    engine.selectWeapon('cluster');
    // Cycle fuse to 1s (default 3 -> 4 -> 5 -> 1)
    engine.cycleFuse();
    engine.cycleFuse();
    engine.cycleFuse();
    expect(engine.fuseSeconds).toBe(1);

    // Charge then release
    stepSeconds(engine, 0.4, { ...IDLE_INPUT, fireHeld: true });
    expect(engine.isCharging).toBe(true);
    engine.step({ ...IDLE_INPUT, fireHeld: false }, FIXED_DT);

    expect(engine.teams[0].ammo.cluster).toBe(ammoBefore - 1);
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.projectiles).toHaveLength(1);
    expect(engine.projectiles[0].isClusterParent).toBe(true);

    // Step until parent splits into 5 bomblets
    let observedBombletCount = 0;
    let observedBombletMeta = false;
    const maxTicks = Math.ceil(4 / FIXED_DT);
    for (let i = 0; i < maxTicks; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
      const bomblets = engine.projectiles.filter((p) => p.isBomblet);
      if (bomblets.length > observedBombletCount) {
        observedBombletCount = bomblets.length;
        observedBombletMeta = bomblets.every(
          (b) => b.blastRadius === 2.6 && b.maxDamage === 20 && b.vel.y > 0,
        );
      }
      if (observedBombletCount === 5) break;
    }

    expect(observedBombletCount).toBe(5);
    expect(observedBombletMeta).toBe(true);

    // Step until all bomblets finish and turn ends
    stepUntil(engine, () => engine.phase === 'TURN_END', 12, IDLE_INPUT);
    expect(engine.phase).toBe('TURN_END');
    expect(engine.projectiles).toHaveLength(0);
  });

  it('persists armed Proximity Mine across turns, triggers when unit approaches, and removes mines in water', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const u0 = engine.getActiveUnit()!;
    u0.pos = { x: 50, y: 17 + UNIT_COLLISION_RADIUS, z: 50 };
    u0.vel = { x: 0, y: 0, z: 0 };

    // Keep other units far away initially
    const u1 = engine.units.find((u) => u.teamIndex === 1)!;
    for (const u of engine.units) {
      if (u.id !== u0.id) {
        u.pos = { x: 90, y: 17 + UNIT_COLLISION_RADIUS, z: 90 };
      }
    }

    const ammoBefore = engine.teams[0].ammo.mine;
    engine.selectWeapon('mine');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.teams[0].ammo.mine).toBe(ammoBefore - 1);
    expect(engine.phase).toBe('RETREAT');
    expect(engine.mines).toHaveLength(1);
    expect(engine.mines[0].armed).toBe(false);

    // Retreat away from the mine so it arms without triggering on u0
    stepSeconds(engine, 2.5, { ...IDLE_INPUT, moveX: 1 });
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 8, IDLE_INPUT);

    // Mine persists across turns and is now armed!
    expect(engine.mines).toHaveLength(1);
    expect(engine.mines[0].armed).toBe(true);
    expect(engine.mines[0].triggered).toBe(false);
    const minePos = { ...engine.mines[0].pos };

    // Place Team 1's active unit near the mine and walk toward it
    const active1 = engine.getActiveUnit()!;
    expect(active1.id).toBe(u1.id);
    active1.pos = { x: minePos.x - 4.2, y: 17 + UNIT_COLLISION_RADIUS, z: minePos.z };
    active1.vel = { x: 0, y: 0, z: 0 };

    const triggerEvents = stepUntil(
      engine,
      () => engine.mines.length === 0 || engine.mines[0].triggered,
      2,
      { ...IDLE_INPUT, moveX: 1 },
    );

    expect(triggerEvents.some((e) => e.type === 'MINE_TRIGGERED')).toBe(true);
    expect(engine.phase).toBe('RETREAT'); // 1.5s scramble!
    expect(engine.retreatTimer).toBeGreaterThan(1.0);

    // Step until mine detonates and resolves
    const detEvents = stepUntil(engine, () => engine.phase === 'TURN_END', 8, IDLE_INPUT);
    expect(detEvents.some((e) => e.type === 'EXPLOSION')).toBe(true);
    expect(engine.mines).toHaveLength(0);

    // Verify water removal of a falling mine
    engine.mines.push({
      id: 'water_mine',
      ownerId: u0.id,
      pos: { x: 3, y: INITIAL_WATER_LEVEL + 1, z: 3 }, // Over ocean border
      vel: { x: 0, y: -5, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: false,
      fuseTimer: 1.5,
      grounded: false,
    });
    const splashEvents = stepSeconds(engine, 1.5, IDLE_INPUT);
    expect(engine.mines).toHaveLength(0);
    expect(splashEvents.some((e) => e.type === 'SPLASH')).toBe(true);
  });

  it('fires Airstrike with 5 bombs from y=75 spaced 3.8 voxels along sweepYaw and consumes ammo', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    // Fails when wrong weapon selected
    expect(engine.fireAirstrike({ x: 64, y: 17, z: 64 }, 0)).toBe(false);

    const ammoBefore = engine.teams[0].ammo.airstrike;
    engine.selectWeapon('airstrike');
    const fired = engine.fireAirstrike({ x: 64, y: 17, z: 64 }, Math.PI / 2); // +X sweep

    expect(fired).toBe(true);
    expect(engine.teams[0].ammo.airstrike).toBe(ammoBefore - 1);
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.projectiles).toHaveLength(5);

    for (let i = 0; i < 5; i++) {
      const p = engine.projectiles[i];
      expect(p.pos.y).toBe(75);
      expect(p.pos.x).toBeCloseTo(64 + (i - 2) * 3.8, 4);
      expect(p.pos.z).toBeCloseTo(64, 4);
    }

    // Bombs fall and detonate on terrain
    const events = stepUntil(engine, () => engine.phase === 'TURN_END', 12, IDLE_INPUT);
    const explosions = events.filter((e) => e.type === 'EXPLOSION');
    expect(explosions.length).toBe(5);
  });

  it('heals +25 HP (capped at 150) on health crate pickup and detonates crate on nearby blast', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 60 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.hp = 80;

    // Spawn health crate within pickup range
    engine.crates.push({
      id: 'crate_heal_1',
      kind: 'health',
      pos: { x: 61.5, y: 17.85, z: 60 },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });

    engine.step(IDLE_INPUT, FIXED_DT);
    const pickupEvents = engine.drainEvents();
    expect(active.hp).toBe(105);
    expect(engine.crates).toHaveLength(0);
    expect(pickupEvents.some((e) => e.type === 'CRATE_COLLECTED' && e.kind === 'health')).toBe(true);
    expect(engine.stats.cratesCollected).toBe(1);

    // Cap check at UNIT_MAX_HP (150)
    active.hp = 140;
    engine.crates.push({
      id: 'crate_heal_2',
      kind: 'health',
      pos: { x: 61, y: 17.85, z: 60 },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });
    engine.step(IDLE_INPUT, FIXED_DT);
    expect(active.hp).toBe(UNIT_MAX_HP);
    expect(engine.crates).toHaveLength(0);

    // Crate detonation on nearby blast
    engine.crates.push({
      id: 'crate_boom',
      kind: 'weapon',
      weaponId: 'dynamite',
      pos: { x: 75, y: 17.85, z: 60 },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });

    // Fire a bazooka projectile right next to the crate
    engine.projectiles.push({
      id: 'test_rocket',
      weaponId: 'bazooka',
      ownerId: active.id,
      pos: { x: 73, y: 18, z: 60 },
      vel: { x: 0, y: -20, z: 0 },
      fuse: 0.05,
      age: 0.5,
      bounces: false,
      windFactor: 0,
      blastRadius: 4.5,
      maxDamage: 45,
      knockbackStrength: 24,
    });
    engine.phase = 'RESOLVING';

    const blastEvents = stepSeconds(engine, 0.3, IDLE_INPUT);
    expect(engine.crates).toHaveLength(0);
    const explosions = blastEvents.filter((e) => e.type === 'EXPLOSION');
    // Primary bazooka explosion + secondary crate chain explosion
    expect(explosions.length).toBeGreaterThanOrEqual(2);
  });

  it('swings Baseball Bat to damage and launch nearby enemy in front cone and clamps aim pitch', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex === 1)!;

    active.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 60 };
    active.aimYaw = 0;
    active.aimPitch = 0;
    enemy.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 62.5 };
    enemy.vel = { x: 0, y: 0, z: 0 };

    // Verify aim pitch clamping
    engine.step({ ...IDLE_INPUT, aimDeltaPitch: 10 }, FIXED_DT);
    expect(active.aimPitch).toBeCloseTo(AIM_PITCH_MAX, 5);
    engine.step({ ...IDLE_INPUT, aimDeltaPitch: -10 }, FIXED_DT);
    expect(active.aimPitch).toBeCloseTo(AIM_PITCH_MIN, 5);

    // Reset aim level and swing bat
    active.aimPitch = 0;
    engine.selectWeapon('bat');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    const events = engine.drainEvents();

    expect(events.some((e) => e.type === 'BAT_SWING')).toBe(true);
    expect(effectiveHp(enemy)).toBe(70);
    expect(enemy.vel.z).toBeGreaterThan(20);
    expect(enemy.vel.y).toBeGreaterThan(10);
    expect(engine.phase).toBe('RESOLVING');
  });

  it('forces exit from RESOLVING after the 15s safety timeout so turns never soft-lock', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    // Enter RESOLVING via a high-up slow projectile that won't settle quickly on its own
    engine.phase = 'RESOLVING';
    engine.projectiles.push({
      id: 'stuck_proj',
      weaponId: 'grenade',
      ownerId: engine.activeUnitId!,
      pos: { x: 64, y: 50, z: 64 },
      vel: { x: 0, y: 0, z: 0 },
      fuse: 999, // Absurdly long fuse to verify 15s safety valve
      age: 0,
      bounces: true,
      bounceRestitution: 0.99,
      windFactor: 0,
      blastRadius: 3,
      maxDamage: 10,
      knockbackStrength: 10,
    });

    stepSeconds(engine, 15.2, IDLE_INPUT);
    expect(engine.phase).toBe('TURN_END');
    expect(engine.projectiles).toHaveLength(0);
  });

  it('spawns parachuting crates on crateIntervalTurns, descends to ground, and grants weapon ammo', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig({ crateIntervalTurns: 1 }), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'CRATE_DROP', 3);
    expect(engine.phase).toBe('CRATE_DROP');
    expect(engine.crates).toHaveLength(1);
    expect(engine.crates[0].parachuting).toBe(true);

    // Parachute descends at 12 v/s from landingY + 18 (~1.5s) and transitions to TURN_INTRO
    stepUntil(engine, () => engine.phase === 'TURN_INTRO', 3);
    expect(engine.phase).toBe('TURN_INTRO');
    expect(engine.crates[0].parachuting).toBe(false);
    expect(engine.crates[0].grounded).toBe(true);

    // Verify weapon crate grants +1 ammo
    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    const active = engine.getActiveUnit()!;
    const team = engine.teams[active.teamIndex];
    const dynBefore = team.ammo.dynamite;
    engine.crates.push({
      id: 'w_crate',
      kind: 'weapon',
      weaponId: 'dynamite',
      pos: { x: active.pos.x + 1, y: active.pos.y - 0.3, z: active.pos.z },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });
    engine.step(IDLE_INPUT, FIXED_DT);
    expect(team.ammo.dynamite).toBe(dynBefore + 1);
  });

  it('auto-releases charged shot on turn timer expiry and respects cancelCharge', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig({ turnSeconds: 2 }), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    // Charge then cancelCharge while still holding fire
    stepSeconds(engine, 0.3, { ...IDLE_INPUT, fireHeld: true });
    expect(engine.isCharging).toBe(true);
    engine.cancelCharge();
    expect(engine.isCharging).toBe(false);
    expect(engine.chargeRatio).toBe(0);
    // Holding fire after cancel does not re-start charge until released
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.isCharging).toBe(false);
    engine.step({ ...IDLE_INPUT, fireHeld: false }, FIXED_DT);

    // Start fresh charge and let turnTimer expire -> auto-releases bazooka rocket
    engine.turnTimer = 0.25;
    stepSeconds(engine, 0.3, { ...IDLE_INPUT, fireHeld: true });
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.projectiles.length + engine.stats.shotsFired).toBeGreaterThanOrEqual(1);
    expect(engine.stats.shotsFired).toBe(1);
  });

  it('detects simultaneous Sudden Death drowning as a draw and single survivor as victory', () => {
    // 1) Draw: all units standing on surfaceY = 7 (center y = 9.2) drown together at Round 3 (waterLevel = 11.0)
    const grid = makeFlatIslandGrid(7);
    const engine = new MatchEngine(makeConfig({ suddenDeathRound: 2 }), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    // Round 1 -> Round 2 (waterLevel = 8.5, units at 9.2 survive)
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'ACTING', 4);
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'ACTING', 4);
    expect(engine.waterLevel).toBeCloseTo(8.5, 5);

    // Round 2 -> Round 3 (waterLevel = 11.0 > 9.2 -> all units drown simultaneously -> Draw)
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'ACTING', 4);
    engine.skipTurn();
    const drawEvents = stepUntil(engine, () => engine.phase === 'MATCH_OVER', 4);

    expect(engine.phase).toBe('MATCH_OVER');
    expect(engine.isDraw).toBe(true);
    expect(engine.winnerTeamIndex).toBeNull();
    expect(drawEvents.some((e) => e.type === 'MATCH_ENDED' && e.isDraw === true)).toBe(true);

    // 2) Victory: Team 0 survivor standing on a high pillar while Team 1 drowns
    const grid2 = makeFlatIslandGrid(7);
    for (let y = 8; y <= 14; y++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          grid2.set(60 + dx, y, 60 + dz, VoxelMaterial.ROCK);
        }
      }
    }
    const engine2 = new MatchEngine(makeConfig({ suddenDeathRound: 2 }), grid2);
    stepUntil(engine2, () => engine2.phase === 'ACTING', 3);

    // Place Team 0 unit on high pillar (y = 16.2), Team 1 units on low ground (y = 9.2)
    for (const u of engine2.units) {
      if (u.teamIndex === 0) {
        u.pos = { x: 60.5, y: 15 + UNIT_COLLISION_RADIUS, z: 60.5 };
      } else {
        u.pos = { x: 30.5, y: 8 + UNIT_COLLISION_RADIUS, z: 30.5 };
      }
      u.vel = { x: 0, y: 0, z: 0 };
    }

    // Complete Round 1 & Round 2 -> Round 3 drowns Team 1 only -> Team 0 wins!
    for (let i = 0; i < 4; i++) {
      engine2.skipTurn();
      const ev = stepUntil(
        engine2,
        () => engine2.phase === 'ACTING' || engine2.phase === 'MATCH_OVER',
        4,
      );
      if (engine2.phase === 'MATCH_OVER') {
        expect(engine2.winnerTeamIndex).toBe(0);
        expect(engine2.isDraw).toBe(false);
        expect(ev.some((e) => e.type === 'MATCH_ENDED' && e.winnerTeamIndex === 0)).toBe(true);
        expect(ev.some((e) => e.type === 'SPEECH')).toBe(true);
        break;
      }
    }
    expect(engine2.phase).toBe('MATCH_OVER');
  });

  it('drops mines under gravity when terrain underneath is carved during RESOLVING', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    engine.mines.push({
      id: 'grav_mine',
      ownerId: engine.activeUnitId!,
      pos: { x: 80.5, y: 17.55, z: 80.5 },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: false,
      fuseTimer: 1.5,
      grounded: true,
    });

    // Carve out a deep pit directly under the mine
    for (let y = 10; y <= 16; y++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          grid.set(80 + dx, y, 80 + dz, VoxelMaterial.AIR);
        }
      }
    }

    engine.phase = 'RESOLVING';
    stepUntil(engine, () => engine.phase === 'TURN_END', 5, IDLE_INPUT);

    expect(engine.mines).toHaveLength(1);
    expect(engine.mines[0].grounded).toBe(true);
    expect(engine.mines[0].pos.y).toBeLessThan(12);
  });

  it('locks weapon switching during TURN_END and CRATE_DROP phases', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig({ crateIntervalTurns: 1 }), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    // Weapon switching allowed in ACTING
    engine.selectWeapon('grenade');
    expect(engine.selectedWeapon).toBe('grenade');

    // Enter TURN_END via skipTurn -> switching must be locked
    engine.skipTurn();
    expect(engine.phase).toBe('TURN_END');
    engine.selectWeapon('bazooka');
    expect(engine.selectedWeapon).toBe('grenade');
    engine.cycleWeapon(1);
    expect(engine.selectedWeapon).toBe('grenade');

    // Advance into CRATE_DROP -> switching must remain locked
    stepUntil(engine, () => engine.phase === 'CRATE_DROP', 3);
    expect(engine.phase).toBe('CRATE_DROP');
    const selectedInCrateDrop = engine.selectedWeapon;
    engine.selectWeapon('shotgun');
    expect(engine.selectedWeapon).toBe(selectedInCrateDrop);
    engine.cycleWeapon(-1);
    expect(engine.selectedWeapon).toBe(selectedInCrateDrop);
  });

  it('fireAirstrike rejects out-of-bounds and non-finite targets without consuming ammo', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const ammoBefore = engine.teams[0].ammo.airstrike;
    engine.selectWeapon('airstrike');

    expect(engine.fireAirstrike({ x: -5, y: 17, z: 64 }, 0)).toBe(false);
    expect(engine.fireAirstrike({ x: grid.sizeX + 1, y: 17, z: 64 }, 0)).toBe(false);
    expect(engine.fireAirstrike({ x: Number.NaN, y: 17, z: 64 }, 0)).toBe(false);
    expect(engine.teams[0].ammo.airstrike).toBe(ammoBefore);
    expect(engine.phase).toBe('ACTING');
  });

  it('deflects a bouncing grenade cleanly off a unit capsule without consecutive-frame BOUNCE spam', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    stepUntil(engine, () => engine.phase === 'ACTING', 3);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemy.pos = { x: 48.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };

    engine.phase = 'RESOLVING';
    engine.projectiles.push({
      id: 'bounce_test_grenade',
      weaponId: 'grenade',
      ownerId: active.id,
      pos: { x: 46.5, y: enemy.pos.y, z: 64.5 },
      vel: { x: 18, y: 0, z: 0 },
      fuse: 2.0,
      age: 0.25,
      bounces: true,
      bounceRestitution: 0.52,
      windFactor: 0,
      blastRadius: 4.5,
      maxDamage: 45,
      knockbackStrength: 28,
    });
    engine.drainEvents();

    // Step 10 ticks: grenade should hit enemy once and bounce away, not spam BOUNCE every frame
    let bounceEvents = 0;
    for (let i = 0; i < 10; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
      bounceEvents += engine.drainEvents().filter((e) => e.type === 'BOUNCE').length;
    }
    expect(bounceEvents).toBeGreaterThanOrEqual(1);
    expect(bounceEvents).toBeLessThanOrEqual(2);
  });

  it('strafes sideways without turning when input.strafe is set, and still turns to face movement otherwise', () => {
    const run = (strafe: boolean) => {
      const engine = new MatchEngine(
        makeConfig({ customSpawns: [{ id: 's0', x: 60, y: 17, z: 60, teamIndex: 0 }, { id: 's1', x: 100, y: 17, z: 100, teamIndex: 1 }] }),
        makeFlatIslandGrid(),
      );
      for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);
      const unit = engine.getActiveUnit()!;
      const startYaw = unit.aimYaw;
      const startPos = { ...unit.pos };
      for (let t = 0; t < 30; t++) {
        // Behind/FPS cameras define "right" relative to the unit's current aim, every tick
        const moveX = -Math.cos(unit.aimYaw);
        const moveZ = Math.sin(unit.aimYaw);
        engine.step({ ...IDLE_INPUT, moveX, moveZ, strafe }, FIXED_DT);
      }
      return {
        yawChange: Math.abs(unit.aimYaw - startYaw),
        travelled: Math.hypot(unit.pos.x - startPos.x, unit.pos.z - startPos.z),
      };
    };

    const strafing = run(true);
    expect(strafing.yawChange).toBeLessThan(1e-6);
    expect(strafing.travelled).toBeGreaterThan(2);

    // Without the flag (tabletop) the unit keeps auto-facing its movement direction
    const facing = run(false);
    expect(facing.yawChange).toBeGreaterThan(0.5);
  });
});

describe('death animation hold', () => {
  function batScenario(enemyHp: number, enemyZ = 62.5, fogOfWar = false) {
    const engine = new MatchEngine(makeConfig({ fogOfWar }), makeFlatIslandGrid(16));
    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    active.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 60 };
    active.aimYaw = 0;
    active.aimPitch = 0;
    enemy.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: enemyZ };
    enemy.hp = enemyHp;
    engine.selectWeapon('bat');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    let elapsed = 0;
    while (engine.phase !== 'TURN_INTRO' && elapsed < 20) {
      engine.step(IDLE_INPUT, FIXED_DT);
      elapsed += FIXED_DT;
    }
    return { engine, enemy, elapsed };
  }

  it('fog off: next turn starts no sooner than DEATH_ANIM_SECONDS after a kill', () => {
    const { engine, enemy, elapsed } = batScenario(5);
    expect(enemy.alive).toBe(false);
    expect(engine.phase).toBe('TURN_INTRO');
    expect(elapsed).toBeGreaterThanOrEqual(DEATH_ANIM_SECONDS - FIXED_DT);
  });

  it('fog off control: a non-lethal swing reaches the next turn faster than DEATH_ANIM_SECONDS', () => {
    const { engine, enemy, elapsed } = batScenario(100, 80);
    expect(enemy.alive).toBe(true);
    expect(engine.phase).toBe('TURN_INTRO');
    expect(elapsed).toBeLessThan(DEATH_ANIM_SECONDS);
  });

  function rocketKill(fogOfWar: boolean) {
    const engine = new MatchEngine(makeConfig({ fogOfWar }), makeFlatIslandGrid(16));
    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    active.pos = { x: 40, y: 17 + UNIT_COLLISION_RADIUS, z: 40 };
    enemy.pos = { x: 60, y: 17 + UNIT_COLLISION_RADIUS, z: 60 };
    enemy.hp = 5;
    engine.projectiles.push({
      id: 'test_rocket',
      weaponId: 'bazooka',
      ownerId: active.id,
      pos: { x: 60, y: 18, z: 60 },
      vel: { x: 0, y: -20, z: 0 },
      fuse: 0.05,
      age: 0.5,
      bounces: false,
      windFactor: 0,
      blastRadius: 4.5,
      maxDamage: 45,
      knockbackStrength: 24,
    });
    engine.phase = 'RESOLVING';
    return { engine, enemy };
  }

  it('fog off: an explosion kill holds the next turn for DEATH_ANIM_SECONDS', () => {
    const { engine, enemy } = rocketKill(false);
    let sinceKill = -1;
    for (let i = 0; i < 20 / FIXED_DT && engine.phase !== 'TURN_INTRO'; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
      if (sinceKill < 0 && !enemy.alive) sinceKill = 0;
      if (sinceKill >= 0) sinceKill += FIXED_DT;
    }
    expect(enemy.alive).toBe(false);
    expect(engine.phase).toBe('TURN_INTRO');
    expect(sinceKill).toBeGreaterThanOrEqual(DEATH_ANIM_SECONDS - FIXED_DT);
  });

  it('fog on: a kill does not change turn-end length', () => {
    const { engine, enemy } = rocketKill(true);
    stepUntil(engine, () => engine.phase === 'TURN_END', 20);
    expect(enemy.alive).toBe(false);
    let elapsed = 0;
    while (engine.phase === 'TURN_END') {
      engine.step(IDLE_INPUT, FIXED_DT);
      elapsed += FIXED_DT;
    }
    expect(elapsed).toBeCloseTo(DEATH_ANIM_SECONDS, 1);
  });

  it('fog on: turn end is always DEATH_ANIM_SECONDS, death or not', () => {
    const engine = new MatchEngine(makeConfig({ fogOfWar: true }), makeFlatIslandGrid(16));
    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'TURN_END', 20);
    expect(engine.phase).toBe('TURN_END');
    let elapsed = 0;
    while (engine.phase === 'TURN_END') {
      engine.step(IDLE_INPUT, FIXED_DT);
      elapsed += FIXED_DT;
    }
    expect(elapsed).toBeCloseTo(DEATH_ANIM_SECONDS, 1);
  });
});

describe('reported release charge', () => {
  /** Charge a bazooka for `ticks`, release with `report`, return [serverCharge, shotSpeedRatio]. */
  function shoot(ticks: number, report?: number): [number, number] {
    const engine = new MatchEngine(makeConfig(), makeFlatIslandGrid(16));
    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    const active = engine.getActiveUnit()!;
    active.pos = { x: 50, y: 17 + UNIT_COLLISION_RADIUS, z: 50 };
    active.aimPitch = 0;
    engine.selectWeapon('bazooka');
    for (let i = 0; i < ticks; i++) engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    const server = engine.chargeRatio;
    engine.step({ ...IDLE_INPUT, fireHeld: false, releaseCharge: report }, FIXED_DT);
    const p = engine.projectiles[0];
    const def = WEAPONS.bazooka;
    const speed = Math.hypot(p.vel.x, p.vel.y, p.vel.z);
    return [server, (speed - def.minSpeed) / (def.maxSpeed - def.minSpeed)];
  }
  const ticks = Math.round((0.5 * CHARGE_DURATION) / FIXED_DT);

  it('uses a report within the window, ignores one outside it, and none means the server charge', () => {
    const [server] = shoot(ticks);
    expect(CHARGE_REPORT_WINDOW_SECONDS).toBe(0.08);
    expect(shoot(ticks, server + 0.03)[1]).toBeCloseTo(server + 0.03, 3);
    expect(shoot(ticks, server + 0.12)[1]).toBeCloseTo(server, 3);
    // the window is hold-seconds: 0.075 in ratio is 0.0825 s (> 0.08 s), so it is rejected
    expect(shoot(ticks, server + 0.075)[1]).toBeCloseTo(server, 3);
    expect(shoot(ticks)[1]).toBeCloseTo(server, 3);
  });
});

describe('lastShotPower', () => {
  function actingEngine() {
    const engine = new MatchEngine(makeConfig(), makeFlatIslandGrid(16));
    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    const active = engine.getActiveUnit()!;
    active.pos = { x: 50, y: 17 + UNIT_COLLISION_RADIUS, z: 50 };
    active.aimPitch = 0;
    return { engine, active };
  }

  it('records the charge a bazooka actually fired at, and keeps it', () => {
    const { engine, active } = actingEngine();
    expect(active.lastShotPower).toBeUndefined();
    engine.selectWeapon('bazooka');
    const ticks = Math.round((0.6 * CHARGE_DURATION) / FIXED_DT);
    for (let i = 0; i < ticks; i++) engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    const server = engine.chargeRatio;
    engine.step({ ...IDLE_INPUT, fireHeld: false, releaseCharge: server + 0.03 }, FIXED_DT);
    expect(active.lastShotPower).toBeCloseTo(server + 0.03, 6);
  });

  it('records the server charge when the turn timer forces the release', () => {
    const { engine, active } = actingEngine();
    engine.selectWeapon('bazooka');
    for (let i = 0; i < 20; i++) engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    const charge = engine.chargeRatio;
    (engine as unknown as { turnTimer: number }).turnTimer = 0;
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(active.lastShotPower).toBeGreaterThanOrEqual(charge);
    expect(active.lastShotPower).toBeLessThanOrEqual(1);
  });

  it('is left unchanged by a non-chargeable weapon', () => {
    const { engine, active } = actingEngine();
    active.lastShotPower = 0.4;
    engine.selectWeapon('dynamite');
    const before = engine.teams[engine.activeTeamIndex].ammo.dynamite;
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.teams[engine.activeTeamIndex].ammo.dynamite).toBeLessThan(before);
    expect(active.lastShotPower).toBe(0.4);
  });
});

describe('each team keeps its own weapon', () => {
  const team = (name: string, nation: string) => ({
    name,
    color: '#ffffff',
    isCpu: false,
    cpuDifficulty: 'normal' as const,
    nations: [nation],
  });

  function started(overrides: Partial<MatchConfig> = {}) {
    const engine = new MatchEngine(makeConfig(overrides), makeFlatIslandGrid(16));
    stepUntil(engine, () => engine.phase === 'ACTING', 3);
    return engine;
  }

  // Ends the active team's turn and steps to the next team's ACTING phase.
  function skipToNextTurn(engine: MatchEngine) {
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'ACTING', 20);
  }

  it('a team never starts on the other team\'s weapon', () => {
    const engine = started();
    expect(engine.selectedWeapon).toBe('bazooka');
    engine.selectWeapon('mortar');
    skipToNextTurn(engine);
    expect(engine.activeTeamIndex).toBe(1);
    expect(engine.selectedWeapon).toBe('bazooka');
    engine.selectWeapon('hussar');
    skipToNextTurn(engine);
    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.selectedWeapon).toBe('mortar');
    skipToNextTurn(engine);
    expect(engine.selectedWeapon).toBe('hussar');
  });

  it('a weapon that ran out falls back to the bazooka', () => {
    const engine = started();
    engine.selectWeapon('mortar');
    engine.teams[0].ammo.mortar = 0;
    skipToNextTurn(engine);
    skipToNextTurn(engine);
    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.selectedWeapon).toBe('bazooka');
  });

  it('the new team\'s weapon already shows while a crate drops', () => {
    const engine = started({ crateIntervalTurns: 1 });
    engine.selectWeapon('mortar');
    engine.skipTurn();
    stepUntil(engine, () => engine.phase === 'CRATE_DROP', 20);
    expect(engine.phase).toBe('CRATE_DROP');
    expect(engine.selectedWeapon).toBe('bazooka');
  });

  it('with three teams, an eliminated team does not shift the others\' weapons', () => {
    const engine = started({
      teams: [team('Red', 'poland'), team('Blue', 'uk'), team('Gold', 'germany')],
    });
    for (const weapon of ['mortar', 'cluster', 'sniper'] as const) {
      engine.selectWeapon(weapon);
      skipToNextTurn(engine);
    }
    expect(engine.activeTeamIndex).toBe(0);
    engine.selectWeapon('mortar');
    for (const u of engine.units) {
      if (u.teamIndex === 1) {
        u.hp = 0;
        u.alive = false;
      }
    }
    skipToNextTurn(engine);
    expect(engine.activeTeamIndex).toBe(2);
    expect(engine.selectedWeapon).toBe('sniper');
    skipToNextTurn(engine);
    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.selectedWeapon).toBe('mortar');
  });
});
