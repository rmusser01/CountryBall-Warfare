import { describe, it, expect } from 'vitest';
import {
  CRITTER_FOG_RADIUS,
  FOG_EXPLORED,
  FOG_UNEXPLORED,
  FOG_VISIBLE,
  FogOfWar,
  HUSSAR_FLYING_FOG_RADIUS,
  IMPACT_REVEAL_DURATION,
} from '../../src/sim/game/FogOfWar';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import {
  scaleBallSize,
  FIXED_DT,
  INITIAL_WATER_LEVEL,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type CritterState,
  type MatchConfig,
  type ProjectileState,
  type UnitState,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function makeUnit(partial: Partial<UnitState> & { id: string; teamIndex: number }): UnitState {
  const pos = partial.pos ?? { x: 40, y: 12, z: 40 };
  return {
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 150,
    alive: true,
    poisoned: false,
    frozen: false,
    pos,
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
    ...partial,
  };
}

describe('FogOfWar simulation', () => {
  it('shares vision across all alive teammates and preserves explored shroud when moving away', () => {
    const fog = new FogOfWar(2, true, 16);
    const allyA = makeUnit({ id: 'a', teamIndex: 0, pos: { x: 30, y: 12, z: 30 } });
    const allyB = makeUnit({ id: 'b', teamIndex: 0, pos: { x: 80, y: 12, z: 80 } });
    const enemyNearB = makeUnit({ id: 'e1', teamIndex: 1, pos: { x: 85, y: 12, z: 80 } });
    const enemyHidden = makeUnit({ id: 'e2', teamIndex: 1, pos: { x: 110, y: 12, z: 20 } });

    fog.update([allyA, allyB, enemyNearB, enemyHidden], [], INITIAL_WATER_LEVEL, FIXED_DT);

    // Shared allied vision: Team 0 sees both around allyA and around allyB
    expect(fog.getCellState(0, 30, 30)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(0, 85, 80)).toBe(FOG_VISIBLE);
    expect(fog.isUnitVisibleToTeam(0, enemyNearB)).toBe(true);
    expect(fog.isUnitVisibleToTeam(0, enemyHidden)).toBe(false);
    expect(fog.getCellState(0, 110, 20)).toBe(FOG_UNEXPLORED);

    // Move allyB far away -> old spot transitions VISIBLE -> EXPLORED (memory), enemyNearB becomes hidden
    allyB.pos = { x: 32, y: 12, z: 30 };
    fog.update([allyA, allyB, enemyNearB, enemyHidden], [], INITIAL_WATER_LEVEL, FIXED_DT);
    expect(fog.getCellState(0, 85, 80)).toBe(FOG_EXPLORED);
    expect(fog.isUnitVisibleToTeam(0, enemyNearB)).toBe(false);
    // Still remembered as last-known enemy position
    const mem = fog.getLastKnownEnemyPositions(0, [allyA, allyB, enemyNearB, enemyHidden]);
    expect(mem.some((m) => m.unitId === 'e1')).toBe(true);
  });

  it('grants subtle elevation vision bonus on tall terrain peaks', () => {
    const fog = new FogOfWar(2, true, 24);
    const lowUnit = makeUnit({ id: 'low', teamIndex: 0, pos: { x: 40, y: 10, z: 40 } });
    const highUnit = makeUnit({ id: 'high', teamIndex: 0, pos: { x: 40, y: 32, z: 40 } });

    const rLow = fog.getEffectiveUnitVisionRadius(lowUnit, INITIAL_WATER_LEVEL);
    const rHigh = fog.getEffectiveUnitVisionRadius(highUnit, INITIAL_WATER_LEVEL);
    expect(rLow).toBeCloseTo(24, 1);
    expect(rHigh).toBeGreaterThan(rLow + 6);
    expect(rHigh).toBeLessThanOrEqual(34);
  });

  it('reveals terrain along friendly projectile flight and temporary explosion impact pulses', () => {
    const fog = new FogOfWar(2, true, 14);
    const shooter = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 20, y: 12, z: 20 } });
    const proj: ProjectileState = {
      id: 'p1',
      weaponId: 'bazooka',
      ownerId: 'u0',
      pos: { x: 70, y: 18, z: 70 },
      vel: { x: 10, y: 0, z: 10 },
      fuse: 5,
      age: 0.5,
      bounces: false,
      windFactor: 0,
      blastRadius: 4.5,
      maxDamage: 45,
    };

    fog.update([shooter], [proj], INITIAL_WATER_LEVEL, FIXED_DT);
    expect(fog.getCellState(0, 70, 70)).toBe(FOG_VISIBLE);

    // Impact reveal persists after projectile disappears, then expires back to EXPLORED
    fog.addTemporaryReveal(0, { x: 75, y: 14, z: 75 }, 14, IMPACT_REVEAL_DURATION);
    fog.update([shooter], [], INITIAL_WATER_LEVEL, 1.0);
    expect(fog.getCellState(0, 75, 75)).toBe(FOG_VISIBLE);

    fog.update([shooter], [], INITIAL_WATER_LEVEL, IMPACT_REVEAL_DURATION + 0.5);
    expect(fog.getCellState(0, 75, 75)).toBe(FOG_EXPLORED);
  });

  it('locks viewer perspective to Human team during CPU turns in Human vs CPU matches', () => {
    const grid = new VoxelGrid();
    for (let x = 10; x < 118; x++) {
      for (let z = 10; z < 118; z++) {
        for (let y = 0; y <= 12; y++) {
          grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : VoxelMaterial.GRASS);
        }
      }
    }
    const config: MatchConfig = {
      seed: 'fog-viewer-test',
      preset: 'canyon_mesa',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 10,
      suddenDeathOneHp: false,
      crateIntervalTurns: 2,
      fogOfWar: true,
      fogVisionRadius: 24,
      teams: [
        { name: 'Allies', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Axis', color: '#3a86ff', isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    };

    const engine = new MatchEngine(config, grid);
    engine.units[0].pos = { x: 25, y: 13 + UNIT_COLLISION_RADIUS, z: 25 };
    engine.units[1].pos = { x: 95, y: 13 + UNIT_COLLISION_RADIUS, z: 95 };
    engine.fog.update(engine.units, [], engine.waterLevel, 0);

    // During Human turn -> viewer is Team 0
    expect(engine.getViewerTeamIndex()).toBe(0);
    expect(engine.fog.isUnitVisibleToTeam(0, engine.units[1])).toBe(false);

    // During CPU turn -> viewer STILL stays Team 0 (no spoiler!)
    engine.activeTeamIndex = 1;
    expect(engine.getViewerTeamIndex()).toBe(0);

    // On MATCH_OVER -> full reveal (null)
    engine.phase = 'MATCH_OVER';
    expect(engine.getViewerTeamIndex()).toBeNull();
  });

  it('CPU obeys Fog of War and fires a probing scout shot into unexplored terrain when no enemy is visible', () => {
    const grid = new VoxelGrid();
    for (let x = 10; x < 118; x++) {
      for (let z = 10; z < 118; z++) {
        for (let y = 0; y <= 14; y++) {
          grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : VoxelMaterial.GRASS);
        }
      }
    }
    const config: MatchConfig = {
      seed: 'fog-cpu-scout',
      preset: 'canyon_mesa',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 10,
      suddenDeathOneHp: false,
      crateIntervalTurns: 2,
      fogOfWar: true,
      fogVisionRadius: 18,
      teams: [
        { name: 'CPU A', color: '#e63946', isCpu: true, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'CPU B', color: '#3a86ff', isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    };

    const engine = new MatchEngine(config, grid);
    engine.units[0].pos = { x: 24, y: 15 + UNIT_COLLISION_RADIUS, z: 24 };
    engine.units[1].pos = { x: 102, y: 15 + UNIT_COLLISION_RADIUS, z: 102 };
    engine.fog.update(engine.units, [], engine.waterLevel, 0);
    expect(engine.fog.isUnitVisibleToTeam(0, engine.units[1])).toBe(false);

    const planner = new CpuPlanner();
    let firedScoutShot = false;
    for (let i = 0; i < 400 && !firedScoutShot; i++) {
      if (engine.phase === 'ACTING') {
        const cmd = planner.tick(engine);
        engine.step(cmd, FIXED_DT);
        if (engine.projectiles.length > 0) {
          firedScoutShot = true;
        }
      } else {
        engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, FIXED_DT);
      }
    }
    expect(firedScoutShot).toBe(true);
  });

  it('scouts Fog of War live around active critters (12v ground/falcon, 16v flying Winged Hussar)', () => {
    expect(CRITTER_FOG_RADIUS).toBe(12);
    expect(HUSSAR_FLYING_FOG_RADIUS).toBe(16);

    const fog = new FogOfWar(2, true, 14);
    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 16, y: 12, z: 16 } });

    const groundRam: CritterState = {
      id: 'c_ram',
      kind: 'ram',
      ownerId: 'u0',
      ownerTeamIndex: 0,
      pos: { x: 64, y: 12, z: 64 },
      vel: { x: 9, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      age: 1,
      fuse: 7,
      grounded: true,
      flying: false,
      flightAge: 0,
      hopCooldown: 0.2,
      wallBounceCooldown: 0,
      blastRadius: 6.5,
      maxDamage: 75,
      knockbackStrength: 34,
    };

    const flyingHussar: CritterState = {
      id: 'c_hussar',
      kind: 'hussar',
      ownerId: 'u0',
      ownerTeamIndex: 0,
      pos: { x: 100, y: 26, z: 100 },
      vel: { x: 0, y: 0, z: 18 },
      yaw: 0,
      pitch: 0,
      age: 1,
      fuse: 6,
      grounded: false,
      flying: true,
      flightAge: 0.5,
      hopCooldown: 0,
      wallBounceCooldown: 0,
      blastRadius: 7.0,
      maxDamage: 80,
      knockbackStrength: 36,
    };

    fog.update([owner], [], INITIAL_WATER_LEVEL, FIXED_DT, [groundRam, flyingHussar]);

    // Ground Ram scouts 12v radius for Team 0 (not Team 1)
    expect(fog.getCellState(0, 64 + 11, 64)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(0, 64 + 14, 64)).toBe(FOG_UNEXPLORED);
    expect(fog.getCellState(1, 64, 64)).toBe(FOG_UNEXPLORED);

    // Flying Winged Hussar scouts 16v radius for Team 0
    expect(fog.getCellState(0, 100 + 15, 100)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(0, 100 + 18, 100)).toBe(FOG_UNEXPLORED);

    // Grounded Hussar (wings folded) only scouts 12v
    flyingHussar.flying = false;
    fog.update([owner], [], INITIAL_WATER_LEVEL, FIXED_DT, [flyingHussar]);
    expect(fog.getCellState(0, 100 + 11, 100)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(0, 100 + 15, 100)).toBe(FOG_EXPLORED);
    // Ram spot transitioned to EXPLORED after removal
    expect(fog.getCellState(0, 64, 64)).toBe(FOG_EXPLORED);
  });

  it('supports optional extraVisionSources for team-scoped Watchtowers and global Wonders', () => {
    const fog = new FogOfWar(3, true, 16);
    expect(fog.getBaseVisionRadius()).toBe(16);

    const u0 = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 16, y: 12, z: 16 } });
    const u1 = makeUnit({ id: 'u1', teamIndex: 1, pos: { x: 112, y: 12, z: 16 } });
    const u2 = makeUnit({ id: 'u2', teamIndex: 2, pos: { x: 112, y: 12, z: 112 } });

    fog.update([u0, u1, u2], [], INITIAL_WATER_LEVEL, FIXED_DT, [], [
      // Team 0 Watchtower at (55, 22, 55) with radius 26
      { teamIndex: 0, pos: { x: 55, y: 22, z: 55 }, radius: 26 },
      // Global Wonder at (64, 15, 95) with radius 10 (teamIndex: null -> all teams)
      { teamIndex: null, pos: { x: 64, y: 15, z: 95 }, radius: 10 },
      // Zero-radius source ignored
      { teamIndex: 1, pos: { x: 40, y: 15, z: 40 }, radius: 0 },
    ]);

    // Team 0 sees around Watchtower; Teams 1 & 2 do NOT
    expect(fog.getCellState(0, 55, 55)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(0, 55 + 24, 55)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(1, 55, 55)).toBe(FOG_UNEXPLORED);
    expect(fog.getCellState(2, 55, 55)).toBe(FOG_UNEXPLORED);

    // ALL teams (0, 1, 2) see the global Wonder at (64, 95) within radius 10
    for (const t of [0, 1, 2]) {
      expect(fog.getCellState(t, 64, 95)).toBe(FOG_VISIBLE);
      expect(fog.getCellState(t, 64 + 9, 95)).toBe(FOG_VISIBLE);
      expect(fog.getCellState(t, 64 + 13, 95)).toBe(FOG_UNEXPLORED);
    }

    // Zero-radius source left unexplored
    expect(fog.getCellState(1, 40, 40)).toBe(FOG_UNEXPLORED);

    // Removing extra sources downgrades previously revealed cells to EXPLORED
    fog.update([u0, u1, u2], [], INITIAL_WATER_LEVEL, FIXED_DT, [], []);
    expect(fog.getCellState(0, 55, 55)).toBe(FOG_EXPLORED);
    for (const t of [0, 1, 2]) {
      expect(fog.getCellState(t, 64, 95)).toBe(FOG_EXPLORED);
    }

    // Projectile with explicit ownerTeamIndex: 1 and unmatched ownerId: '' scouts for Team 1 only
    const turretShell: ProjectileState = {
      id: 'turret_shell_1',
      weaponId: 'mortar',
      ownerId: '',
      ownerTeamIndex: 1,
      isTurretShell: true,
      pos: { x: 42, y: 20, z: 82 },
      vel: { x: -10, y: 0, z: 0 },
      fuse: 5,
      age: 0.2,
      bounces: false,
      windFactor: 0,
      blastRadius: 2.6,
      maxDamage: 20,
    };
    fog.update([u0, u1, u2], [turretShell], INITIAL_WATER_LEVEL, FIXED_DT, [], []);
    expect(fog.getCellState(1, 42, 82)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(0, 42, 82)).toBe(FOG_UNEXPLORED);
  });
});
