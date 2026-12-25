import { effectiveHp } from '../../src/sim/game/Damage';
import { describe, expect, it, vi } from 'vitest';
import {
  CpuPlanner,
  computeBuildingExteriorAimPoint,
  cpuRolloutsPerTick,
  type CpuCommand,
} from '../../src/sim/ai/CpuPlanner';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  BALL_SCALE,
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type CpuDifficulty,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type WeaponId,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function makeFlatIslandGrid(
  surfaceY = 16,
  minX = 12,
  maxX = 115,
  minZ = 12,
  maxZ = 115,
): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) {
        for (let y = 1; y < surfaceY; y++) {
          grid.set(x, y, z, VoxelMaterial.DIRT);
        }
        grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

function makeCpuConfig(
  difficulty: CpuDifficulty = 'normal',
  overrides: Partial<MatchConfig> = {},
): MatchConfig {
  return {
    seed: `cpu-test-${difficulty}`,
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    teams: [
      {
        name: 'CPU Alpha',
        color: '#e63946',
        isCpu: true,
        cpuDifficulty: difficulty,
        nations: ['poland', 'usa'],
      },
      {
        name: 'Target Beta',
        color: '#3a86ff',
        isCpu: true,
        cpuDifficulty: difficulty,
        nations: ['uk', 'france'],
      },
    ],
    ...overrides,
  };
}

function advanceToActing(engine: MatchEngine, maxSeconds = 5): void {
  const maxTicks = Math.ceil(maxSeconds / FIXED_DT);
  for (let i = 0; i < maxTicks; i++) {
    if (engine.phase === 'ACTING') return;
    engine.step(IDLE_INPUT, FIXED_DT);
    engine.drainEvents();
  }
}

function applyCpuCommand(engine: MatchEngine, cmd: CpuCommand): SimEvent[] {
  if (cmd.triggerSkip) {
    engine.skipTurn();
    return engine.drainEvents();
  }
  if (cmd.triggerSuperStrike) {
    engine.selectWeapon(cmd.triggerSuperStrike.weaponId);
    engine.fireSuperStrike(cmd.triggerSuperStrike.target);
    return engine.drainEvents();
  }
  if (cmd.triggerAirstrike) {
    if (cmd.triggerAirstrike.weaponId === 'napalm_strike') {
      engine.fireNapalmStrike(cmd.triggerAirstrike.target, cmd.triggerAirstrike.sweepYaw);
    } else {
      engine.fireAirstrike(cmd.triggerAirstrike.target, cmd.triggerAirstrike.sweepYaw);
    }
    return engine.drainEvents();
  }
  engine.step(cmd, FIXED_DT);
  return engine.drainEvents();
}

describe('CpuPlanner', () => {
  it('completes time-sliced planning within 25 ticks and fires a valid shot on a CPU turn', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeCpuConfig('normal'), grid);
    advanceToActing(engine);
    expect(engine.phase).toBe('ACTING');

    const active = engine.getActiveUnit()!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);
    // Position active unit and enemies at realistic mid-range combat distances
    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].pos = { x: 58.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 66.5, y: 17 + UNIT_COLLISION_RADIUS, z: 72.5 };

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);
    expect(planner.isThinking()).toBe(true);

    let thinkTicks = 0;
    const allEvents: SimEvent[] = [];

    // Step through thinking phase and verify time-slicing (multiple ticks, <= 25)
    while (planner.isThinking() && thinkTicks < 40) {
      const projCountBefore = engine.projectiles.length;
      const cmd = planner.tick(engine);
      expect(engine.projectiles.length).toBe(projCountBefore);
      allEvents.push(...applyCpuCommand(engine, cmd));
      thinkTicks++;
    }

    expect(planner.isThinking()).toBe(false);
    expect(thinkTicks).toBeGreaterThanOrEqual(2);
    expect(thinkTicks).toBeLessThanOrEqual(25);

    // Continue stepping until weapon is fired (max 5 seconds)
    let fired = allEvents.some((e) => e.type === 'WEAPON_FIRED');
    const maxActionTicks = Math.ceil(5 / FIXED_DT);
    for (let i = 0; i < maxActionTicks && !fired; i++) {
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      allEvents.push(...events);
      if (events.some((e) => e.type === 'WEAPON_FIRED')) {
        fired = true;
      }
    }

    expect(fired).toBe(true);
    expect(engine.stats.shotsFired).toBeGreaterThanOrEqual(1);
  });

  it('runs away safely during RETREAT after dropping Dynamite near a cliff/water edge without drowning', () => {
    // Island ends at x = 44 (x >= 45 is open ocean at y = 0!)
    const grid = makeFlatIslandGrid(16, 12, 44, 12, 115);
    const engine = new MatchEngine(makeCpuConfig('normal'), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    // Place active unit right next to the eastern cliff/water drop at x = 42.5
    active.pos = { x: 42.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;

    // Place an enemy slightly inland (x = 41.0) so direct vector away from dynamite could tempt cliff side
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    enemy.pos = { x: 40.8, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };

    // Drop Dynamite to immediately enter RETREAT
    engine.selectWeapon('dynamite');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.drainEvents();
    expect(engine.phase).toBe('RETREAT');
    expect(engine.projectiles.length).toBe(1);

    const dynamitePos = { ...engine.projectiles[0].pos };
    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    // Step through the entire RETREAT phase
    const maxRetreatTicks = Math.ceil(6 / FIXED_DT);
    for (let i = 0; i < maxRetreatTicks && engine.phase === 'RETREAT'; i++) {
      const cmd = planner.tick(engine);
      engine.step(cmd, FIXED_DT);
      engine.drainEvents();
    }

    expect(active.alive).toBe(true);
    expect(active.pos.y).toBeGreaterThan(engine.waterLevel);
    // CPU should have moved safely inland (x < 42.5) and gained distance from the dynamite
    const finalDist = Math.hypot(active.pos.x - dynamitePos.x, active.pos.z - dynamitePos.z);
    expect(finalDist).toBeGreaterThan(6.5);
  });

  it('runs away safely during RETREAT after dropping a Proximity Mine without walking into water', () => {
    // Narrow strip: dry land on x in [20..36], z in [58..70]; water outside
    const grid = makeFlatIslandGrid(14, 20, 36, 58, 70);
    const engine = new MatchEngine(makeCpuConfig('hard'), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 34.5, y: 15 + UNIT_COLLISION_RADIUS, z: 68.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;

    engine.selectWeapon('mine');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.drainEvents();
    expect(engine.phase).toBe('RETREAT');
    expect(engine.mines.length).toBe(1);

    const minePos = { ...engine.mines[0].pos };
    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    const maxTicks = Math.ceil(4 / FIXED_DT);
    for (let i = 0; i < maxTicks && engine.phase === 'RETREAT'; i++) {
      const cmd = planner.tick(engine);
      engine.step(cmd, FIXED_DT);
      engine.drainEvents();
    }

    expect(active.alive).toBe(true);
    expect(active.pos.y).toBeGreaterThan(engine.waterLevel);
    const distFromMine = Math.hypot(active.pos.x - minePos.x, active.pos.z - minePos.z);
    expect(distFromMine).toBeGreaterThan(4.5);
  });

  it('works cleanly across easy, normal, and hard difficulties on generated islands without throwing', () => {
    const difficulties: CpuDifficulty[] = ['easy', 'normal', 'hard'];

    for (const diff of difficulties) {
      const engine = new MatchEngine(makeCpuConfig(diff));
      const planner = new CpuPlanner();

      // Advance into ACTING
      advanceToActing(engine);
      expect(engine.phase).toBe('ACTING');

      planner.resetForTurn(engine);
      let thinkTicks = 0;
      let currentThinkBurst = 0;
      let maxThinkBurst = 0;
      let firedOrSkipped = false;
      const maxTicks = Math.ceil(12 / FIXED_DT);

      for (let i = 0; i < maxTicks; i++) {
        if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') {
          break;
        }
        const wasThinking = planner.isThinking();
        const cmd = planner.tick(engine);
        if (wasThinking) {
          thinkTicks++;
          currentThinkBurst++;
          if (currentThinkBurst > maxThinkBurst) maxThinkBurst = currentThinkBurst;
        } else {
          currentThinkBurst = 0;
        }

        const events = applyCpuCommand(engine, cmd);
        if (events.some((e) => e.type === 'WEAPON_FIRED') || cmd.triggerSkip) {
          firedOrSkipped = true;
        }
      }

      // Each time-sliced thinking pass stays <= 25 ticks; buff-chained turns (Overcharge -> Attack) stay <= 50 total
      expect(maxThinkBurst).toBeLessThanOrEqual(25);
      expect(thinkTicks).toBeLessThanOrEqual(50);
      expect(firedOrSkipped).toBe(true);
    }
  });

  it('handles Shotgun Shot 2 by re-aiming and firing the second shot', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeCpuConfig('hard'), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);
    // Clear line of sight at medium range; disable limited weapons so shotgun is clearly favored
    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].pos = { x: 54.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 90.5, y: 17 + UNIT_COLLISION_RADIUS, z: 90.5 };
    engine.teams[active.teamIndex].ammo.airstrike = 0;
    engine.teams[active.teamIndex].ammo.cluster = 0;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let shotgunFires = 0;
    const maxTicks = Math.ceil(14 / FIXED_DT);
    for (let i = 0; i < maxTicks; i++) {
      if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') break;
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      for (const ev of events) {
        if (ev.type === 'WEAPON_FIRED' && ev.weaponId === 'shotgun') {
          shotgunFires++;
        }
      }
    }

    expect(shotgunFires).toBe(2);
  });

  it('uses Baseball Bat or Dynamite at point-blank range and avoids walking into armed mines near crates', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeCpuConfig('hard'), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);
    // Position all units explicitly so enemy[0] is point-blank (2.2 voxels away at full ball size)
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 28.5, y: 17 + UNIT_COLLISION_RADIUS, z: 30.5 };
    enemies[0].pos = { x: 50.5 + 2.2 * BALL_SCALE, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 88.5, y: 17 + UNIT_COLLISION_RADIUS, z: 88.5 };
    engine.teams[active.teamIndex].ammo.double_damage = 0;

    // Place a tempting crate nearby, guarded by an armed mine
    engine.crates.push({
      id: 'crate_bait',
      kind: 'health',
      pos: { x: 45.5, y: 17 + 0.85, z: 64.5 },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });
    engine.mines.push({
      id: 'mine_guard',
      ownerId: enemies[0].id,
      pos: { x: 47.0, y: 17 + 0.55, z: 64.5 },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: false,
      fuseTimer: 1.5,
      grounded: true,
    });

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedWeapon: string | null = null;
    let mineTriggered = false;
    const maxTicks = Math.ceil(6 / FIXED_DT);

    for (let i = 0; i < maxTicks; i++) {
      if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') break;
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      for (const ev of events) {
        if (ev.type === 'WEAPON_FIRED' && !firedWeapon) {
          firedWeapon = ev.weaponId;
        }
        if (ev.type === 'MINE_TRIGGERED') {
          mineTriggered = true;
        }
      }
      if (firedWeapon) break;
    }

    expect(mineTriggered).toBe(false);
    expect(['bat', 'dynamite']).toContain(firedWeapon);
  });

  it('moves to collect a safe nearby crate during MOVING before aiming and firing', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeCpuConfig('normal'), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 45.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 25.5, y: 17 + UNIT_COLLISION_RADIUS, z: 30.5 };
    enemies[0].pos = { x: 70.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 85.5, y: 17 + UNIT_COLLISION_RADIUS, z: 80.5 };

    // Place a safe grounded health crate 4.5 voxels away
    engine.crates.push({
      id: 'crate_safe',
      kind: 'health',
      pos: { x: 50.0, y: 17 + 0.85, z: 64.5 },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let collectedCrate = false;
    let fired = false;
    const maxTicks = Math.ceil(8 / FIXED_DT);

    for (let i = 0; i < maxTicks && !fired; i++) {
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      if (events.some((e) => e.type === 'CRATE_COLLECTED')) collectedCrate = true;
      if (events.some((e) => e.type === 'WEAPON_FIRED')) fired = true;
    }

    expect(collectedCrate).toBe(true);
    expect(fired).toBe(true);
  });

  it('re-plans after collecting a crate when moving puts a rock wall between the unit and its target', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeCpuConfig('hard'), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    // Clear initial LOS at z = 64.5 so initial plan favors direct Shotgun / low Bazooka
    active.pos = { x: 45.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 25.5, y: 17 + UNIT_COLLISION_RADIUS, z: 30.5 };
    enemies[0].pos = { x: 58.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 95.5, y: 17 + UNIT_COLLISION_RADIUS, z: 95.5 };
    engine.teams[active.teamIndex].ammo.airstrike = 0;

    // Build a tall rock wall directly east of the crate (x = 48..49, z = 54..62, y = 17..23).
    // Does not obstruct the initial position (z = 64.5), but blocks LOS & low shots once CPU moves to the crate (z = 59.5).
    for (let y = 17; y <= 23; y++) {
      for (let z = 54; z <= 62; z++) {
        grid.set(48, y, z, VoxelMaterial.ROCK);
        grid.set(49, y, z, VoxelMaterial.ROCK);
      }
    }

    // Place a safe grounded crate 5 voxels north (behind the rock wall relative to enemy[0])
    engine.crates.push({
      id: 'crate_behind_wall',
      kind: 'weapon',
      weaponId: 'cluster',
      pos: { x: 45.5, y: 17 + 0.85, z: 59.5 },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });

    const initialHp = active.hp;
    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let collectedCrate = false;
    let firedWeapon: string | null = null;
    let skipped = false;
    const maxTicks = Math.ceil(12 / FIXED_DT);

    for (let i = 0; i < maxTicks; i++) {
      if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') break;
      const cmd = planner.tick(engine);
      if (cmd.triggerSkip) skipped = true;
      const events = applyCpuCommand(engine, cmd);
      for (const ev of events) {
        if (ev.type === 'CRATE_COLLECTED') collectedCrate = true;
        if (ev.type === 'WEAPON_FIRED' && !firedWeapon) firedWeapon = ev.weaponId;
      }
    }

    expect(collectedCrate).toBe(true);
    expect(firedWeapon !== null || skipped).toBe(true);
    // Must not blindly fire Shotgun or a low explosive into the wall 2.5 voxels away and hurt itself
    expect(firedWeapon).not.toBe('shotgun');
    expect(active.hp).toBe(initialHp);
  });

  it('returns triggerSkip when no enemies remain or unit is sealed inside solid rock with zero safe options', () => {
    // Case 1: no alive enemies
    const grid1 = makeFlatIslandGrid(16);
    const engine1 = new MatchEngine(makeCpuConfig('normal'), grid1);
    advanceToActing(engine1);

    const active1 = engine1.getActiveUnit()!;
    for (const u of engine1.units) {
      if (u.teamIndex !== active1.teamIndex) {
        u.alive = false;
        u.hp = 0;
      }
    }

    const planner1 = new CpuPlanner();
    planner1.resetForTurn(engine1);

    let skippedNoEnemies = false;
    for (let i = 0; i < 30; i++) {
      const cmd = planner1.tick(engine1);
      if (cmd.triggerSkip) {
        skippedNoEnemies = true;
        break;
      }
    }
    expect(skippedNoEnemies).toBe(true);

    // Case 2: completely enclosed inside a thick rock box with no airstrike ammo
    const grid2 = makeFlatIslandGrid(16);
    const engine2 = new MatchEngine(makeCpuConfig('normal'), grid2);
    advanceToActing(engine2);

    const active2 = engine2.getActiveUnit()!;
    const enemies2 = engine2.units.filter((u) => u.alive && u.teamIndex !== active2.teamIndex);
    active2.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies2[0].pos = { x: 75.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies2[1].pos = { x: 85.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    engine2.teams[active2.teamIndex].ammo.airstrike = 0;

    // Seal active unit in a solid rock shell (2 voxels away on every side and roof)
    for (let y = 17; y <= 23; y++) {
      for (let z = 62; z <= 67; z++) {
        for (let x = 48; x <= 53; x++) {
          const isBoundary =
            x === 48 || x === 53 || z === 62 || z === 67 || y === 22 || y === 23;
          if (isBoundary) {
            grid2.set(x, y, z, VoxelMaterial.ROCK);
          }
        }
      }
    }

    const planner2 = new CpuPlanner();
    planner2.resetForTurn(engine2);

    let skippedTrapped = false;
    for (let i = 0; i < 80; i++) {
      const cmd = planner2.tick(engine2);
      if (cmd.triggerSkip) {
        skippedTrapped = true;
        break;
      }
      applyCpuCommand(engine2, cmd);
    }
    expect(skippedTrapped).toBe(true);
  });

  it('consistently registers real damage across normal-difficulty Quick Play turns', () => {
    const engine = new MatchEngine(makeCpuConfig('normal', { seed: 'clay-123' }));
    const planner = new CpuPlanner();
    let damageEvents = 0;
    let totalDamage = 0;
    let turns = 0;
    let lastPhase = engine.phase;

    for (let tick = 0; tick < 12000 && turns < 8 && engine.phase !== 'MATCH_OVER'; tick++) {
      if (engine.phase === 'ACTING' || engine.phase === 'RETREAT') {
        const cmd = planner.tick(engine);
        applyCpuCommand(engine, cmd);
      } else {
        engine.step(IDLE_INPUT, FIXED_DT);
      }
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'UNIT_DAMAGED') {
          damageEvents++;
          totalDamage += ev.damage;
        }
      }
      if (lastPhase === 'TURN_END' && engine.phase !== 'TURN_END') {
        turns++;
      }
      lastPhase = engine.phase;
    }

    expect(damageEvents).toBeGreaterThanOrEqual(3);
    expect(totalDamage).toBeGreaterThanOrEqual(75);
  });
});

describe('CpuPlanner expanded arsenal (Sniper, Mortar, Homing, Holy/Banana, Fog compliance)', () => {
  it('selects Sniper Rifle for a visible enemy 65 voxels away with clear LOS', () => {
    const grid = new VoxelGrid(192, 72, 192);
    for (let z = 20; z < 170; z++) {
      for (let x = 20; x < 170; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const cfg = makeCpuConfig('hard', { seed: 'cpu-sniper-1', mapSize: 'medium', fogOfWar: false });
    const engine = new MatchEngine(cfg, grid);
    const planner = new CpuPlanner();
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

    const active = engine.getActiveUnit()!;
    const enemies = engine.units.filter((u) => u.teamIndex !== active.teamIndex);
    const enemy = enemies[0];
    active.pos = { x: 40.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    enemy.pos = { x: 105.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    if (enemies[1]) {
      enemies[1].pos = { x: 155.5, y: 15 + UNIT_COLLISION_RADIUS, z: 155.5 };
      enemies[1].grounded = true;
      enemies[1].vel = { x: 0, y: 0, z: 0 };
    }
    active.grounded = enemy.grounded = true;
    active.vel = { x: 0, y: 0, z: 0 };
    enemy.vel = { x: 0, y: 0, z: 0 };

    let usedSniper = false;
    for (let i = 0; i < 240 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      if (engine.selectedWeapon === 'sniper') usedSniper = true;
      engine.step(cmd, FIXED_DT);
    }
    expect(usedSniper).toBe(true);
    expect(effectiveHp(enemy)).toBeLessThan(100);
  });

  it('uses Homing Missile when visible enemy is behind a tall cover wall with clear sky', () => {
    const grid = new VoxelGrid(128, 64, 128);
    for (let z = 20; z < 108; z++) {
      for (let x = 20; x < 108; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        const topY = x >= 60 && x <= 68 ? 38 : 14;
        for (let y = 1; y <= topY; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const cfg = makeCpuConfig('hard', { seed: 'cpu-homing-1', fogOfWar: false });
    const engine = new MatchEngine(cfg, grid);
    engine.teams[engine.activeTeamIndex].ammo.airstrike = 0; // force Homing over Airstrike & Wave 2 flyers
    engine.teams[engine.activeTeamIndex].ammo.falcon = 0;
    engine.teams[engine.activeTeamIndex].ammo.hussar = 0;
    const planner = new CpuPlanner();
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

    const active = engine.getActiveUnit()!;
    const enemies = engine.units.filter((u) => u.teamIndex !== active.teamIndex);
    const enemy = enemies[0];
    active.pos = { x: 48.5, y: 15 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemy.pos = { x: 80.5, y: 15 + UNIT_COLLISION_RADIUS, z: 64.5 };
    if (enemies[1]) {
      enemies[1].pos = { x: 74.5, y: 15 + UNIT_COLLISION_RADIUS, z: 54.5 };
      enemies[1].grounded = true;
      enemies[1].vel = { x: 0, y: 0, z: 0 };
    }
    active.grounded = enemy.grounded = true;

    let selectedHoming = false;
    for (let i = 0; i < 260 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      if (engine.selectedWeapon === 'homing' && engine.homingTarget !== null) {
        selectedHoming = true;
      }
      engine.step(cmd, FIXED_DT);
    }
    expect(selectedHoming).toBe(true);
  });

  it('uses Mortar for a long-range visible enemy (~92 voxels away, beyond Bazooka/Grenade range) when Sniper and Airstrike are unavailable', () => {
    const grid = new VoxelGrid(192, 72, 192);
    for (let z = 20; z < 170; z++) {
      for (let x = 20; x < 170; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const cfg = makeCpuConfig('hard', {
      seed: 'cpu-mortar-1',
      mapSize: 'medium',
      fogOfWar: false,
      teams: [
        { name: 'CPU Alpha', color: '#e63946', isCpu: true, cpuDifficulty: 'hard', nations: ['poland'] },
        { name: 'Target Beta', color: '#3a86ff', isCpu: true, cpuDifficulty: 'hard', nations: ['uk'] },
      ],
    });
    const engine = new MatchEngine(cfg, grid);
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    const team = engine.teams[active.teamIndex];
    team.ammo.sniper = 0;
    team.ammo.airstrike = 0;
    team.ammo.homing = 0;
    engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    active.pos = { x: 40.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    enemy.pos = { x: 132.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    active.grounded = enemy.grounded = true;
    active.vel = { x: 0, y: 0, z: 0 };
    enemy.vel = { x: 0, y: 0, z: 0 };

    const planner = new CpuPlanner();
    let firedMortar = false;
    for (let i = 0; i < 420 && engine.phase !== 'TURN_END' && engine.phase !== 'MATCH_OVER'; i++) {
      if (engine.phase === 'ACTING') {
        const cmd = planner.tick(engine);
        const events = applyCpuCommand(engine, cmd);
        if (events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'mortar')) {
          firedMortar = true;
        }
      } else {
        engine.step(IDLE_INPUT, FIXED_DT);
        engine.drainEvents();
      }
    }

    expect(firedMortar).toBe(true);
    expect(enemy.hp).toBeLessThan(100);
  });

  it('uses Holy Hand Grenade or Banana Bomb against clustered visible enemies', () => {
    const grid = makeFlatIslandGrid(16);
    const cfg = makeCpuConfig('hard', { seed: 'cpu-holy-banana-1', fogOfWar: false });
    const engine = new MatchEngine(cfg, grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.teamIndex !== active.teamIndex);

    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 25.5 };
    enemies[0].pos = { x: 64.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 68.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.grounded = ally.grounded = enemies[0].grounded = enemies[1].grounded = true;

    const team = engine.teams[active.teamIndex];
    team.ammo.airstrike = 0;
    team.ammo.cluster = 0;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedWeapon: string | null = null;
    for (let i = 0; i < 300 && !firedWeapon; i++) {
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      for (const ev of events) {
        if (ev.type === 'WEAPON_FIRED') {
          firedWeapon = ev.weaponId;
        }
      }
    }

    expect(['holy_grenade', 'banana']).toContain(firedWeapon);
  });

  it('strictly obeys Fog of War: never snipes or locks Homing Missile onto hidden enemies', () => {
    const grid = new VoxelGrid(192, 72, 192);
    for (let z = 20; z < 170; z++) {
      for (let x = 20; x < 170; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const cfg = makeCpuConfig('hard', {
      seed: 'cpu-fog-strict-1',
      mapSize: 'medium',
      fogOfWar: true,
      fogVisionRadius: 24,
      teams: [
        { name: 'CPU Alpha', color: '#e63946', isCpu: true, cpuDifficulty: 'hard', nations: ['poland'] },
        { name: 'Target Beta', color: '#3a86ff', isCpu: true, cpuDifficulty: 'hard', nations: ['uk'] },
      ],
    });
    const engine = new MatchEngine(cfg, grid);
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    // Place enemy 70 voxels away with clear LOS, well outside vision radius (~24-30)
    active.pos = { x: 40.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    enemy.pos = { x: 110.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    active.grounded = enemy.grounded = true;
    active.vel = { x: 0, y: 0, z: 0 };
    enemy.vel = { x: 0, y: 0, z: 0 };

    // Re-sync fog grid after repositioning units
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    expect(engine.fog.isUnitVisibleToTeam(active.teamIndex, enemy)).toBe(false);

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let lockedHoming = false;
    let selectedSniper = false;
    let selectedMortar = false;
    for (let i = 0; i < 240 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      if (engine.selectedWeapon === 'sniper') selectedSniper = true;
      if (engine.selectedWeapon === 'mortar') selectedMortar = true;
      if (engine.selectedWeapon === 'homing' || engine.homingTarget !== null) lockedHoming = true;
      applyCpuCommand(engine, cmd);
    }

    expect(selectedSniper).toBe(false);
    expect(selectedMortar).toBe(false);
    expect(lockedHoming).toBe(false);
  });

  it('ignores hidden fog enemies even when another enemy is visible (no Homing/Holy/Banana leak)', () => {
    const grid = new VoxelGrid(128, 64, 128);
    for (let z = 12; z < 116; z++) {
      for (let x = 12; x < 116; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const cfg = makeCpuConfig('hard', {
      seed: 'cpu-fog-partial-1',
      fogOfWar: true,
      fogVisionRadius: 20,
    });
    const engine = new MatchEngine(cfg, grid);
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.teamIndex !== active.teamIndex);

    // Place active + ally together so vision radius around x=40 is ~22 voxels
    active.pos = { x: 40.5, y: 15 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 38.5, y: 15 + UNIT_COLLISION_RADIUS, z: 64.5 };
    // Enemy 0 is JUST inside vision (~18 voxels away); Enemy 1 is 6 voxels further (24 voxels away -> in Fog!)
    enemies[0].pos = { x: 58.5, y: 15 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 64.5, y: 15 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.grounded = ally.grounded = enemies[0].grounded = enemies[1].grounded = true;

    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    expect(engine.fog.isUnitVisibleToTeam(active.teamIndex, enemies[0])).toBe(true);
    expect(engine.fog.isUnitVisibleToTeam(active.teamIndex, enemies[1])).toBe(false);

    const team = engine.teams[active.teamIndex];
    team.ammo.airstrike = 0;
    team.ammo.cluster = 0;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let usedClusterSuper = false;
    for (let i = 0; i < 240 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      if (engine.selectedWeapon === 'holy_grenade' || engine.selectedWeapon === 'banana') {
        usedClusterSuper = true;
      }
      applyCpuCommand(engine, cmd);
    }

    // Because enemies[1] is hidden in fog, CPU must NOT treat enemies[0] as clustered for Holy/Banana
    expect(usedClusterSuper).toBe(false);
  });

  /** CPU with homing + bazooka only, a rock wall (x0..x1, up to topY) east of it, target behind the wall; true if it fires homing. */
  function cpuFiresHomingBehindWall(seed: string, x0: number, x1: number, topY: number): boolean {
    const grid = makeFlatIslandGrid(16);
    for (let x = x0; x <= x1; x++) {
      for (let z = 54; z <= 74; z++) {
        for (let y = 17; y <= topY; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const engine = new MatchEngine(makeCpuConfig('hard', { seed, fogOfWar: false }), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);
    active.pos = { x: 45.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 24.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 60.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].alive = false;
    enemies[1].hp = 0;

    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as Array<keyof typeof team.ammo>) team.ammo[key] = 0;
    team.ammo.bazooka = Infinity;
    team.ammo.homing = 2;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);
    let firedHoming = false;
    for (let i = 0; i < Math.ceil(12 / FIXED_DT); i++) {
      if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') break;
      const events = applyCpuCommand(engine, planner.tick(engine));
      if (events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'homing')) firedHoming = true;
    }
    return firedHoming;
  }

  it('skips the homing missile when a wall right in front blocks its launch climb', () => {
    // 7-high rock wall 2.5 voxels east of the CPU ball, hiding the target behind it
    expect(cpuFiresHomingBehindWall('cpu-homing-wall-1', 48, 49, 23)).toBe(false);
  });

  it('skips the homing missile when the wall top is under the straight launch ray but in the sagging arc', () => {
    // Wall top y=28 sits between the arc (~27.05 there) and the straight ray (~28.6) 5.5 voxels out.
    expect(cpuFiresHomingBehindWall('cpu-homing-wall-arc', 51, 52, 27)).toBe(false);
  });
});

describe('CpuPlanner reads only what its team can see', () => {
  /** Fog on: one enemy in vision, one never-seen enemy 70 away and its armed mine 60 away, `pos` reads counted. */
  function setupHiddenReads() {
    const grid = new VoxelGrid(128, 64, 128);
    for (let z = 12; z < 116; z++) {
      for (let x = 12; x < 116; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-fog-reads-1', fogOfWar: true, fogVisionRadius: 20 }),
      grid,
    );
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.teamIndex !== active.teamIndex);
    const y = 15 + UNIT_COLLISION_RADIUS;
    active.pos = { x: 40.5, y, z: 64.5 };
    ally.pos = { x: 38.5, y, z: 64.5 };
    enemies[0].pos = { x: 58.5, y, z: 64.5 };
    enemies[1].pos = { x: 110.5, y, z: 64.5 };
    for (const u of engine.units) {
      u.grounded = true;
      u.vel = { x: 0, y: 0, z: 0 };
    }
    const mine = {
      id: 'hidden-mine',
      ownerId: enemies[1].id,
      pos: { x: 100.5, y: 15.2, z: 64.5 },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: false,
      fuseTimer: 0,
      grounded: true,
    };
    engine.mines.push(mine);
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    (engine.fog as any).lastKnownByTeam[active.teamIndex].clear();
    expect(engine.fog.isUnitVisibleToTeam(active.teamIndex, enemies[0])).toBe(true);
    expect(engine.fog.isUnitVisibleToTeam(active.teamIndex, enemies[1])).toBe(false);
    expect(engine.fog.isPointVisible(active.teamIndex, mine.pos)).toBe(false);

    // Only reads made inside planner calls count; the view's own fog filtering (cpuViewOf, FogOfWar) is the referee.
    let counting = false;
    const reads = { enemy: 0, mine: 0 };
    const countPosReads = (obj: { pos: unknown }, key: keyof typeof reads) => {
      let pos = obj.pos;
      Object.defineProperty(obj, 'pos', {
        configurable: true,
        enumerable: true,
        get() {
          if (counting && !/cpuViewOf|FogOfWar/.test(new Error().stack ?? '')) reads[key]++;
          return pos;
        },
        set(v) {
          pos = v;
        },
      });
    };
    countPosReads(enemies[1], 'enemy');
    countPosReads(mine, 'mine');
    const counted = <T>(fn: () => T): T => {
      counting = true;
      try {
        return fn();
      } finally {
        counting = false;
      }
    };
    return { engine, active, hiddenEnemy: enemies[1], reads, counted };
  }

  it('the CPU never reads a hidden, never-seen enemy or mine', () => {
    const { engine, active, hiddenEnemy, reads, counted } = setupHiddenReads();
    const planner = new CpuPlanner();
    const startTurn = engine.turnCount;
    const shots = engine.stats.shotsFired;
    counted(() => planner.resetForTurn(engine));
    for (let i = 0; i < 240 && engine.turnCount === startTurn; i++) {
      applyCpuCommand(engine, counted(() => planner.tick(engine)));
    }

    expect(engine.stats.shotsFired).toBeGreaterThan(shots);
    expect(engine.fog.isUnitVisibleToTeam(active.teamIndex, hiddenEnemy)).toBe(false);
    expect(reads).toEqual({ enemy: 0, mine: 0 });
  });

  it('the CPU never reads a hidden mine while running from its dynamite', () => {
    const { engine, reads, counted } = setupHiddenReads();
    engine.selectWeapon('dynamite');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.drainEvents();
    expect(engine.phase).toBe('RETREAT');

    const planner = new CpuPlanner();
    counted(() => planner.resetForTurn(engine));
    for (let i = 0; i < Math.ceil(6 / FIXED_DT) && engine.phase === 'RETREAT'; i++) {
      applyCpuCommand(engine, counted(() => planner.tick(engine)));
    }

    expect(reads).toEqual({ enemy: 0, mine: 0 });
  });
});

describe('CpuPlanner radar', () => {
  function setup(fog: boolean, radarAmmo: number) {
    const grid = new VoxelGrid(192, 72, 192);
    for (let z = 20; z < 170; z++) {
      for (let x = 20; x < 170; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const engine = new MatchEngine(
      makeCpuConfig('hard', {
        seed: 'cpu-radar-1',
        mapSize: 'medium',
        fogOfWar: fog,
        fogVisionRadius: 24,
      }),
      grid,
    );
    advanceToActing(engine);
    const active = engine.getActiveUnit()!;
    active.pos = { x: 40.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    engine.units
      .filter((u) => u.teamIndex !== active.teamIndex)
      .forEach((e, i) => {
        e.pos = { x: 110.5, y: 15 + UNIT_COLLISION_RADIUS, z: 90.5 + i * 8 };
        e.grounded = true;
      });
    active.grounded = true;
    active.vel = { x: 0, y: 0, z: 0 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    const team = engine.teams[active.teamIndex];
    team.ammo.radar = radarAmmo;
    return { engine, team };
  }

  function play(engine: MatchEngine) {
    const planner = new CpuPlanner();
    planner.resetForTurn(engine);
    const startKey = engine.turnCount;
    let scanSeen = false;
    let radarSelected = false;
    let secondShotYaw: number | null = null;
    const shots0 = engine.stats.shotsFired;
    for (let i = 0; i < 400 && engine.turnCount === startKey; i++) {
      const before = engine.stats.shotsFired;
      const unit = engine.getActiveUnit();
      applyCpuCommand(engine, planner.tick(engine));
      if (before - shots0 === 1 && engine.stats.shotsFired - shots0 === 2 && unit) secondShotYaw = unit.aimYaw;
      if (engine.radarScan) scanSeen = true;
      if (engine.selectedWeapon === 'radar') radarSelected = true;
    }
    return { scanSeen, radarSelected, secondShotYaw };
  }

  it('scans once with radar when no enemy is visible, then still fires a scout bazooka', () => {
    const { engine, team } = setup(true, 2);
    const shots = engine.stats.shotsFired;
    const { scanSeen, secondShotYaw } = play(engine);
    expect(scanSeen).toBe(true);
    // Enemies sit due +x of the shooter; engine yaw maps to (sin yaw, cos yaw) in (x, z), so ~PI/2.
    expect(secondShotYaw).not.toBeNull();
    expect(Math.abs(secondShotYaw! - Math.PI / 2)).toBeLessThan(Math.PI / 6);
    expect(team.ammo.radar).toBe(1);
    expect(engine.stats.shotsFired - shots).toBe(2);
  });

  it('still scans when every living enemy is hidden and frozen (frozen status of unseen enemies is not public)', () => {
    const { engine, team } = setup(true, 2);
    const active = engine.getActiveUnit()!;
    for (const e of engine.units) if (e.teamIndex !== active.teamIndex) e.frozen = true;
    expect(play(engine).scanSeen).toBe(true);
    expect(team.ammo.radar).toBe(1);
  });

  it('skips radar when out of radar ammo', () => {
    const { engine, team } = setup(true, 0);
    const shots = engine.stats.shotsFired;
    const { scanSeen, radarSelected } = play(engine);
    expect(scanSeen).toBe(false);
    expect(radarSelected).toBe(false);
    expect(team.ammo.radar).toBe(0);
    expect(engine.stats.shotsFired - shots).toBe(1);
  });

  it('never selects radar with fog off', () => {
    const { engine } = setup(false, 2);
    expect(play(engine).radarSelected).toBe(false);
  });
});

describe('CpuPlanner Wave 1 arsenal heuristics', () => {
  it('holds steady aim with downward recoil counter during an active SMG burst without re-thinking or pressing fire', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeCpuConfig('hard', { seed: 'cpu-smg-hold-1' }), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);
    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].pos = { x: 56.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 92.5, y: 17 + UNIT_COLLISION_RADIUS, z: 92.5 };

    // Start an SMG burst on the active unit
    engine.selectWeapon('smg');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.drainEvents();
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTool?.kind).toBe('smg');

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let burstTicks = 0;
    while (engine.phase === 'ACTING' && engine.activeTool?.kind === 'smg' && burstTicks < 120) {
      const cmd = planner.tick(engine);
      expect(planner.isThinking()).toBe(false);
      expect(cmd.fireHeld).toBe(false);
      expect(cmd.moveX).toBe(0);
      expect(cmd.moveZ).toBe(0);
      expect(cmd.jump).toBe(false);
      expect(cmd.aimDeltaPitch).toBeLessThan(0);

      engine.step(cmd, FIXED_DT);
      engine.drainEvents();
      burstTicks++;
    }

    expect(burstTicks).toBeGreaterThanOrEqual(5);
    expect(engine.activeTool).toBeNull();
  });

  it('selects battle_axe against an adjacent >= 80 HP enemy when battle_axe ammo is available', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeCpuConfig('hard', { seed: 'cpu-axe-1', fogOfWar: false }), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 24.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 52.7, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].hp = 95;
    enemies[1].pos = { x: 95.5, y: 17 + UNIT_COLLISION_RADIUS, z: 95.5 };
    active.grounded = ally.grounded = enemies[0].grounded = enemies[1].grounded = true;

    const team = engine.teams[active.teamIndex];
    team.ammo.dynamite = 0;
    team.ammo.double_damage = 0;
    team.ammo.battle_axe = 2;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedWeapon: string | null = null;
    for (let i = 0; i < 240 && !firedWeapon; i++) {
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      for (const ev of events) {
        if (ev.type === 'WEAPON_FIRED') {
          firedWeapon = ev.weaponId;
        }
      }
    }

    expect(firedWeapon).toBe('battle_axe');
    expect(effectiveHp(enemies[0])).toBe(95 - Math.floor(95 / 2));
  });

  it('selects poke (or bat/uppercut) when an adjacent enemy is perched at a cliff/water edge with no battle_axe', () => {
    // Island ends abruptly at x = 53 (x >= 54 is open ocean!)
    const grid = makeFlatIslandGrid(16, 12, 53, 12, 115);
    const engine = new MatchEngine(makeCpuConfig('hard', { seed: 'cpu-poke-cliff-1', fogOfWar: false }), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    // Enemy is perched right at the eastern cliff edge; active unit stands 2.2v inland facing east
    active.pos = { x: 50.3, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 24.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 52.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].hp = 100;
    enemies[1].pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 105.5 };
    active.grounded = ally.grounded = enemies[0].grounded = enemies[1].grounded = true;

    const team = engine.teams[active.teamIndex];
    team.ammo.battle_axe = 0;
    team.ammo.dynamite = 0;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedWeapon: string | null = null;
    for (let i = 0; i < 240 && !firedWeapon; i++) {
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      for (const ev of events) {
        if (ev.type === 'WEAPON_FIRED') {
          firedWeapon = ev.weaponId;
        }
      }
    }

    expect(['poke', 'bat', 'uppercut']).toContain(firedWeapon);
  });

  it('never chooses molotov or mustard_gas when the only visible enemy is < 9v away (self-safety)', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', {
        seed: 'cpu-hazard-safe-1',
        fogOfWar: false,
        teams: [
          { name: 'CPU Alpha', color: '#e63946', isCpu: true, cpuDifficulty: 'hard', nations: ['poland'] },
          { name: 'Target Beta', color: '#3a86ff', isCpu: true, cpuDifficulty: 'hard', nations: ['uk'] },
        ],
      }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.alive && u.teamIndex !== active.teamIndex)!;

    // Place enemy 6.5 voxels away (outside melee range, inside < 9v hazard self-harm zone)
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemy.pos = { x: 57.0, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.grounded = enemy.grounded = true;

    // Strip all other weapons except molotov & mustard_gas
    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as Array<keyof typeof team.ammo>) {
      team.ammo[key] = 0;
    }
    team.ammo.molotov = 3;
    team.ammo.mustard_gas = 2;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedHazard = false;
    let skipped = false;
    let selectedZeroAmmo = false;
    for (let i = 0; i < 240; i++) {
      if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') break;
      const cmd = planner.tick(engine);
      if (cmd.triggerSkip) {
        skipped = true;
      }
      if (engine.selectedWeapon === 'molotov' || engine.selectedWeapon === 'mustard_gas') {
        firedHazard = true;
      }
      if (engine.selectedWeapon === 'shotgun' || engine.selectedWeapon === 'bat') {
        selectedZeroAmmo = true;
      }
      const events = applyCpuCommand(engine, cmd);
      if (
        events.some(
          (e) =>
            e.type === 'WEAPON_FIRED' &&
            (e.weaponId === 'molotov' || e.weaponId === 'mustard_gas'),
        )
      ) {
        firedHazard = true;
      }
      if (skipped || firedHazard) break;
    }

    expect(firedHazard).toBe(false);
    expect(selectedZeroAmmo).toBe(false);
    expect(skipped).toBe(true);
  });

  it('selects napalm_strike with triggerAirstrike.weaponId === "napalm_strike" against clustered visible enemies when airstrike is 0', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-napalm-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    // Put a rock wall between active and the clustered enemies so direct LOS weapons are blocked,
    // and place enemies at mid-long range (~36v) with open sky above them.
    active.pos = { x: 30.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 68.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 72.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.grounded = ally.grounded = enemies[0].grounded = enemies[1].grounded = true;

    for (let y = 17; y <= 34; y++) {
      for (let z = 54; z <= 74; z++) {
        grid.set(48, y, z, VoxelMaterial.ROCK);
        grid.set(49, y, z, VoxelMaterial.ROCK);
      }
    }

    const team = engine.teams[active.teamIndex];
    team.ammo.airstrike = 0;
    team.ammo.holy_grenade = 0;
    team.ammo.banana = 0;
    team.ammo.napalm_strike = 1;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let napalmCmdWeaponId: string | undefined;
    let firedNapalm = false;
    for (let i = 0; i < 300 && !firedNapalm; i++) {
      const cmd = planner.tick(engine);
      if (cmd.triggerAirstrike?.weaponId) {
        napalmCmdWeaponId = cmd.triggerAirstrike.weaponId;
      }
      const events = applyCpuCommand(engine, cmd);
      if (events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'napalm_strike')) {
        firedNapalm = true;
      }
    }

    expect(napalmCmdWeaponId).toBe('napalm_strike');
    expect(firedNapalm).toBe(true);
  });

  it('selects smg at mid-range clear LOS (42v) when sniper is out of ammo and completes the burst cleanly', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-smg-select-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    // 42v away across an ocean channel: beyond Shotgun LOS (40v), inside SMG LOS (45v).
    // Low stone overhang above the channel blocks high-arc explosives; grenades drown in the gap.
    active.pos = { x: 30.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 72.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].hp = 30;
    enemies[1].pos = { x: 105.5, y: 17 + UNIT_COLLISION_RADIUS, z: 105.5 };
    active.grounded = ally.grounded = enemies[0].grounded = enemies[1].grounded = true;

    // Carve ocean channel between x = 35..67 so bouncing grenades drown, and add tall rock arch at y = 20..45
    for (let x = 35; x <= 67; x++) {
      for (let z = 54; z <= 74; z++) {
        for (let y = 1; y <= 16; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
        for (let y = 20; y <= 45; y++) {
          grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
    }

    const team = engine.teams[active.teamIndex];
    team.ammo.sniper = 0;
    team.ammo.airstrike = 0;
    team.ammo.napalm_strike = 0;
    team.ammo.mortar = 0;
    team.ammo.double_damage = 0;
    team.ammo.smg = 3;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedWeapon: string | null = null;
    let sawRecoilCounter = false;
    for (let i = 0; i < 320 && engine.phase !== 'TURN_END' && engine.phase !== 'MATCH_OVER'; i++) {
      if (engine.phase === 'ACTING') {
        const wasSmgActive = engine.activeTool?.kind === 'smg';
        const cmd = planner.tick(engine);
        if (wasSmgActive && cmd.aimDeltaPitch < 0 && !cmd.fireHeld) {
          sawRecoilCounter = true;
        }
        const events = applyCpuCommand(engine, cmd);
        for (const ev of events) {
          if (ev.type === 'WEAPON_FIRED' && !firedWeapon) {
            firedWeapon = ev.weaponId;
          }
        }
      } else {
        engine.step(IDLE_INPUT, FIXED_DT);
        engine.drainEvents();
      }
    }

    expect(firedWeapon).toBe('smg');
    expect(sawRecoilCounter).toBe(true);
    expect(enemies[0].hp).toBeLessThan(30);
  });

  it('refuses molotov and mustard_gas when an ally stands within 5.5v of the landing target', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-hazard-ally-safe-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    // Enemy is at safe distance from active (20v), but an ally stands right beside the enemy (1.5v away)
    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].pos = { x: 60.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 60.5, y: 17 + UNIT_COLLISION_RADIUS, z: 66.0 };
    enemies[1].alive = false;
    enemies[1].hp = 0;
    active.grounded = ally.grounded = enemies[0].grounded = true;

    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as Array<keyof typeof team.ammo>) {
      team.ammo[key] = 0;
    }
    team.ammo.molotov = 3;
    team.ammo.mustard_gas = 2;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedHazard = false;
    let skipped = false;
    let selectedZeroAmmo = false;
    for (let i = 0; i < 200; i++) {
      if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') break;
      const cmd = planner.tick(engine);
      if (cmd.triggerSkip) {
        skipped = true;
      }
      if (engine.selectedWeapon === 'molotov' || engine.selectedWeapon === 'mustard_gas') {
        firedHazard = true;
      }
      if (engine.selectedWeapon === 'shotgun') {
        selectedZeroAmmo = true;
      }
      const events = applyCpuCommand(engine, cmd);
      if (
        events.some(
          (e) =>
            e.type === 'WEAPON_FIRED' &&
            (e.weaponId === 'molotov' || e.weaponId === 'mustard_gas'),
        )
      ) {
        firedHazard = true;
      }
      if (skipped || firedHazard) break;
    }

    expect(firedHazard).toBe(false);
    expect(selectedZeroAmmo).toBe(false);
    expect(skipped).toBe(true);
  });

  it('chooses and fires molotov or mustard_gas at safe mid-range (20v) when only hazard throwables have ammo', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-hazard-positive-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    // Enemy is at safe mid-range (20v), ally is far away
    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 60.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].alive = false;
    enemies[1].hp = 0;
    active.grounded = ally.grounded = enemies[0].grounded = true;
    engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as Array<keyof typeof team.ammo>) {
      team.ammo[key] = 0;
    }
    team.ammo.molotov = 3;
    team.ammo.mustard_gas = 2;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedWeapon: string | null = null;
    for (let i = 0; i < 240 && !firedWeapon; i++) {
      if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') break;
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      for (const ev of events) {
        if (ev.type === 'WEAPON_FIRED') {
          firedWeapon = ev.weaponId;
        }
      }
    }

    expect(['molotov', 'mustard_gas']).toContain(firedWeapon);
  });
});

describe('CpuPlanner Wave 2 critters (live control, Falcon, ground safety)', () => {
  it('remote-detonates a live Woolly Ram after age >= 0.3s when within 3.5v of a visible enemy away from allies', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-ram-detonate-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.aimYaw = Math.PI / 2; // facing +X
    ally.pos = { x: 24.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 56.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].pos = { x: 96.5, y: 17 + UNIT_COLLISION_RADIUS, z: 96.5 };
    active.grounded = ally.grounded = enemies[0].grounded = enemies[1].grounded = true;

    // Launch Woolly Ram into live critter_control
    engine.selectWeapon('ram');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.drainEvents();
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTool?.kind).toBe('critter_control');

    const ram = engine.getControlledCritter()!;
    expect(ram).not.toBeNull();
    expect(ram.kind).toBe('ram');

    // Position the live Ram 2.8v from enemies[0] (well away from active & ally)
    ram.pos = { x: 53.7, y: 17 + 0.85, z: 64.5 };
    ram.age = 0.1;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    // Release prevFireHeld & verify CPU does NOT detonate while age < 0.3s
    const earlyCmd = planner.tick(engine);
    expect(earlyCmd.fireHeld).toBe(false);
    engine.step(earlyCmd, FIXED_DT);
    engine.drainEvents();
    expect(engine.getControlledCritter()).not.toBeNull();

    // Advance Ram past age >= 0.3s while within 3.5v of enemies[0]
    ram.pos = { x: 54.0, y: 17 + 0.85, z: 64.5 };
    ram.age = 0.35;

    let emittedFire = false;
    let exploded = false;
    for (let i = 0; i < 6 && !exploded; i++) {
      const cmd = planner.tick(engine);
      if (cmd.fireHeld) emittedFire = true;
      engine.step(cmd, FIXED_DT);
      const events = engine.drainEvents();
      if (events.some((e) => e.type === 'EXPLOSION')) {
        exploded = true;
      }
    }

    expect(emittedFire).toBe(true);
    expect(exploded).toBe(true);
    expect(engine.getControlledCritter()).toBeNull();
    expect(effectiveHp(enemies[0])).toBeLessThan(100);
  });

  it('unfolds Winged Hussar wings after age >= 0.4s and steers yaw & pitch toward an offset visible enemy', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-hussar-steer-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    // Active faces +X (yaw = +PI/2); target enemy sits offset in -Z (left of +X -> +aimDeltaYaw) and higher Y (+aimDeltaPitch)
    active.pos = { x: 36.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.aimYaw = Math.PI / 2;
    ally.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };

    // Build an elevated hill platform for enemies[0] so target is clearly above flight launch altitude
    for (let x = 66; x <= 74; x++) {
      for (let z = 44; z <= 52; z++) {
        for (let y = 17; y <= 28; y++) {
          grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
    }
    enemies[0].pos = { x: 70.5, y: 29 + UNIT_COLLISION_RADIUS, z: 48.5 };
    enemies[1].pos = { x: 105.5, y: 17 + UNIT_COLLISION_RADIUS, z: 105.5 };
    active.grounded = ally.grounded = enemies[0].grounded = enemies[1].grounded = true;

    // Launch Winged Hussar into live critter_control
    engine.selectWeapon('hussar');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.drainEvents();
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTool?.kind).toBe('critter_control');

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let wingDeployed = false;
    let sawPositiveYawSteer = false;
    let sawPitchSteer = false;

    for (let i = 0; i < 120 && engine.activeTool?.kind === 'critter_control'; i++) {
      const critterBefore = engine.getControlledCritter();
      const wasFlying = Boolean(critterBefore?.flying);
      const cmd = planner.tick(engine);
      if (wasFlying) {
        if (cmd.aimDeltaYaw > 0.005) sawPositiveYawSteer = true;
        if (Math.abs(cmd.aimDeltaPitch) > 0.005) sawPitchSteer = true;
      }
      engine.step(cmd, FIXED_DT);
      const events = engine.drainEvents();
      if (events.some((e) => e.type === 'CRITTER_WING_DEPLOY')) {
        wingDeployed = true;
      }
      if (wingDeployed && sawPositiveYawSteer && sawPitchSteer) {
        break;
      }
    }

    expect(wingDeployed).toBe(true);
    expect(sawPositiveYawSteer).toBe(true);
    expect(sawPitchSteer).toBe(true);
  });

  it('locks homingTarget, selects Carrier Falcon, and fires it over a tall blocking wall when only falcon and bazooka have ammo', () => {
    const grid = makeFlatIslandGrid(16);
    // Tall solid rock wall at x = 56..60 rising to y = 30 completely blocking straight-line LOS
    for (let x = 56; x <= 60; x++) {
      for (let z = 44; z <= 84; z++) {
        for (let y = 17; y <= 30; y++) {
          grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
    }

    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-falcon-wall-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 24.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 78.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[1].alive = false;
    enemies[1].hp = 0;
    active.grounded = ally.grounded = enemies[0].grounded = true;

    // Strip all weapons except falcon and bazooka
    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as Array<keyof typeof team.ammo>) {
      team.ammo[key] = 0;
    }
    team.ammo.bazooka = Infinity;
    team.ammo.falcon = 2;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let lockedHomingTarget = false;
    let firedFalcon = false;
    let launchedFalcon = false;

    for (let i = 0; i < 480 && engine.phase !== 'TURN_END' && engine.phase !== 'MATCH_OVER'; i++) {
      if (engine.phase === 'ACTING') {
        const cmd = planner.tick(engine);
        if (engine.selectedWeapon === 'falcon' && engine.homingTarget !== null) {
          lockedHomingTarget = true;
        }
        const events = applyCpuCommand(engine, cmd);
        for (const ev of events) {
          if (ev.type === 'WEAPON_FIRED' && ev.weaponId === 'falcon') firedFalcon = true;
          if (ev.type === 'CRITTER_LAUNCH' && ev.kind === 'falcon') launchedFalcon = true;
        }
      } else {
        engine.step(IDLE_INPUT, FIXED_DT);
        engine.drainEvents();
      }
    }

    expect(lockedHomingTarget).toBe(true);
    expect(firedFalcon).toBe(true);
    expect(launchedFalcon).toBe(true);
    expect(enemies[0].hp).toBeLessThan(100);
  });

  it('refuses to walk ground critters into an immediate water pit and fires ram/babushka/bison cleanly across flat land', () => {
    // Part A: Immediate water pit 3..8v ahead of active unit -> CPU must NOT walk critters into water
    const waterGrid = makeFlatIslandGrid(16);
    for (let x = 43; x <= 50; x++) {
      for (let z = 48; z <= 80; z++) {
        for (let y = 1; y <= 16; y++) {
          waterGrid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }
    const waterEngine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-critter-water-1', fogOfWar: false }),
      waterGrid,
    );
    advanceToActing(waterEngine);

    const wActive = waterEngine.getActiveUnit()!;
    const wAlly = waterEngine.units.find(
      (u) => u.id !== wActive.id && u.teamIndex === wActive.teamIndex,
    )!;
    const wEnemies = waterEngine.units.filter((u) => u.alive && u.teamIndex !== wActive.teamIndex);

    wActive.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    wAlly.pos = { x: 22.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    wEnemies[0].pos = { x: 58.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    wEnemies[1].alive = false;
    wEnemies[1].hp = 0;
    wActive.grounded = wAlly.grounded = wEnemies[0].grounded = true;

    const wTeam = waterEngine.teams[wActive.teamIndex];
    for (const key of Object.keys(wTeam.ammo) as Array<keyof typeof wTeam.ammo>) {
      wTeam.ammo[key] = 0;
    }
    wTeam.ammo.ram = 2;
    wTeam.ammo.babushka = 2;
    wTeam.ammo.bison = 1;

    const waterPlanner = new CpuPlanner();
    waterPlanner.resetForTurn(waterEngine);

    let firedIntoWater = false;
    let skippedWater = false;
    for (let i = 0; i < 200; i++) {
      if (waterEngine.phase === 'TURN_END' || waterEngine.phase === 'MATCH_OVER') break;
      const cmd = waterPlanner.tick(waterEngine);
      if (cmd.triggerSkip) skippedWater = true;
      const events = applyCpuCommand(waterEngine, cmd);
      if (events.some((e) => e.type === 'WEAPON_FIRED')) {
        firedIntoWater = true;
      }
      if (skippedWater || firedIntoWater) break;
    }

    expect(firedIntoWater).toBe(false);
    expect(skippedWater).toBe(true);

    // Part B: Continuous flat land with only ram/babushka/bison ammo -> CPU fires one of them
    const flatGrid = makeFlatIslandGrid(16);
    const flatEngine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-critter-flat-1', fogOfWar: false }),
      flatGrid,
    );
    advanceToActing(flatEngine);

    const fActive = flatEngine.getActiveUnit()!;
    const fAlly = flatEngine.units.find(
      (u) => u.id !== fActive.id && u.teamIndex === fActive.teamIndex,
    )!;
    const fEnemies = flatEngine.units.filter((u) => u.alive && u.teamIndex !== fActive.teamIndex);

    fActive.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    fAlly.pos = { x: 22.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    fEnemies[0].pos = { x: 58.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    fEnemies[1].alive = false;
    fEnemies[1].hp = 0;
    fActive.grounded = fAlly.grounded = fEnemies[0].grounded = true;

    const fTeam = flatEngine.teams[fActive.teamIndex];
    for (const key of Object.keys(fTeam.ammo) as Array<keyof typeof fTeam.ammo>) {
      fTeam.ammo[key] = 0;
    }
    fTeam.ammo.ram = 2;
    fTeam.ammo.babushka = 2;
    fTeam.ammo.bison = 1;

    const flatPlanner = new CpuPlanner();
    flatPlanner.resetForTurn(flatEngine);

    let firedFlatWeapon: string | null = null;
    for (let i = 0; i < 240 && !firedFlatWeapon; i++) {
      if (flatEngine.phase === 'TURN_END' || flatEngine.phase === 'MATCH_OVER') break;
      const cmd = flatPlanner.tick(flatEngine);
      const events = applyCpuCommand(flatEngine, cmd);
      for (const ev of events) {
        if (ev.type === 'WEAPON_FIRED') {
          firedFlatWeapon = ev.weaponId;
        }
      }
    }

    expect(['ram', 'babushka', 'bison']).toContain(firedFlatWeapon);
  });
});

describe('CpuPlanner Wave 3 tactical utilities & buffs (Overcharge, Lunar Boots, Freeze, frozen awareness)', () => {
  it('chains Overcharge -> Attack in a single turn without looping', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-wave3-overcharge-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 22.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemies[0].pos = { x: 58.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].hp = 100;
    enemies[0].frozen = false;
    enemies[1].alive = false;
    enemies[1].hp = 0;
    active.grounded = ally.grounded = enemies[0].grounded = true;
    engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as Array<keyof typeof team.ammo>) {
      team.ammo[key] = 0;
    }
    team.ammo.double_damage = 1;
    team.ammo.bazooka = Infinity;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    const startTurn = engine.turnCount;
    let doubleDamageCount = 0;
    let sawBuffActive = false;
    let reEnteredThinking = false;
    let firedOffensiveWeapon: string | null = null;
    let firedInSameTurn = false;

    for (let i = 0; i < 480 && engine.phase !== 'TURN_END' && engine.phase !== 'MATCH_OVER'; i++) {
      if (engine.phase === 'ACTING') {
        if (sawBuffActive && planner.isThinking()) {
          reEnteredThinking = true;
        }
        const cmd = planner.tick(engine);
        const events = applyCpuCommand(engine, cmd);
        if (engine.damageMultiplier === 2 && engine.doubleDamageUsedThisTurn) {
          sawBuffActive = true;
        }
        for (const ev of events) {
          if (ev.type === 'WEAPON_FIRED') {
            if (ev.weaponId === 'double_damage') {
              doubleDamageCount++;
            } else {
              firedOffensiveWeapon = ev.weaponId;
              if (engine.turnCount === startTurn) {
                firedInSameTurn = true;
              }
            }
          }
        }
      } else {
        engine.step(IDLE_INPUT, FIXED_DT);
        engine.drainEvents();
      }
    }

    expect(doubleDamageCount).toBe(1);
    expect(sawBuffActive).toBe(true);
    expect(reEnteredThinking).toBe(true);
    expect(firedOffensiveWeapon).toBe('bazooka');
    expect(firedInSameTurn).toBe(true);
    expect(enemies[0].hp).toBeLessThan(100);
  });

  it('skips immune frozen enemies and skips turn when the only visible enemy is frozen with no freeze ammo', () => {
    // Part A: 1 frozen enemy (close, low HP) + 1 unfrozen enemy (offset) -> CPU targets unfrozen enemy
    const gridA = makeFlatIslandGrid(16);
    const engineA = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-wave3-frozen-skip-a', fogOfWar: false }),
      gridA,
    );
    advanceToActing(engineA);

    const activeA = engineA.getActiveUnit()!;
    const allyA = engineA.units.find(
      (u) => u.id !== activeA.id && u.teamIndex === activeA.teamIndex,
    )!;
    const enemiesA = engineA.units.filter((u) => u.alive && u.teamIndex !== activeA.teamIndex);

    activeA.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    allyA.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    // Frozen enemy is very tempting (12v east, 20 HP), unfrozen enemy is 14v south
    enemiesA[0].pos = { x: 52.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemiesA[0].hp = 20;
    enemiesA[0].frozen = true;
    enemiesA[1].pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 78.5 };
    enemiesA[1].hp = 100;
    enemiesA[1].frozen = false;
    activeA.grounded = allyA.grounded = enemiesA[0].grounded = enemiesA[1].grounded = true;

    const teamA = engineA.teams[activeA.teamIndex];
    for (const key of Object.keys(teamA.ammo) as Array<keyof typeof teamA.ammo>) {
      teamA.ammo[key] = 0;
    }
    teamA.ammo.shotgun = Infinity;

    const plannerA = new CpuPlanner();
    plannerA.resetForTurn(engineA);

    for (let i = 0; i < 360 && engineA.phase !== 'TURN_END' && engineA.phase !== 'MATCH_OVER'; i++) {
      if (engineA.phase === 'ACTING') {
        const cmd = plannerA.tick(engineA);
        applyCpuCommand(engineA, cmd);
      } else {
        engineA.step(IDLE_INPUT, FIXED_DT);
        engineA.drainEvents();
      }
    }

    expect(enemiesA[1].hp).toBeLessThan(100);
    expect(enemiesA[0].hp).toBe(20);

    // Part B: ONLY visible enemy is frozen and freeze ammo is 0 -> CPU skips without wasting ammo
    const gridB = makeFlatIslandGrid(16);
    const engineB = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-wave3-frozen-skip-b', fogOfWar: false }),
      gridB,
    );
    advanceToActing(engineB);

    const activeB = engineB.getActiveUnit()!;
    const allyB = engineB.units.find(
      (u) => u.id !== activeB.id && u.teamIndex === activeB.teamIndex,
    )!;
    const enemiesB = engineB.units.filter((u) => u.alive && u.teamIndex !== activeB.teamIndex);

    activeB.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    allyB.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    enemiesB[0].pos = { x: 54.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemiesB[0].frozen = true;
    enemiesB[1].alive = false;
    enemiesB[1].hp = 0;
    activeB.grounded = allyB.grounded = enemiesB[0].grounded = true;

    const teamB = engineB.teams[activeB.teamIndex];
    teamB.ammo.freeze = 0;

    const plannerB = new CpuPlanner();
    plannerB.resetForTurn(engineB);

    let skippedB = false;
    let firedAnyB = false;
    for (let i = 0; i < 120; i++) {
      if (engineB.phase === 'TURN_END' || engineB.phase === 'MATCH_OVER') break;
      const cmd = plannerB.tick(engineB);
      if (cmd.triggerSkip) skippedB = true;
      const events = applyCpuCommand(engineB, cmd);
      if (events.some((e) => e.type === 'WEAPON_FIRED')) {
        firedAnyB = true;
      }
      if (skippedB || firedAnyB) break;
    }

    expect(firedAnyB).toBe(false);
    expect(skippedB).toBe(true);
  });

  it('uses Permafrost Shell (freeze) defensively at low HP when no high-value offensive shot exists', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-wave3-freeze-def-1', fogOfWar: false }),
      grid,
    );
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.hp = 30;
    ally.pos = { x: 24.5, y: 17 + UNIT_COLLISION_RADIUS, z: 24.5 };
    ally.hp = 80;
    // Only enemy is frozen (no offensive shot >= 55)
    enemies[0].pos = { x: 60.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    enemies[0].frozen = true;
    enemies[1].alive = false;
    enemies[1].hp = 0;
    active.grounded = ally.grounded = enemies[0].grounded = true;

    const team = engine.teams[active.teamIndex];
    team.ammo.freeze = 1;
    team.ammo.double_damage = 1;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let firedFreeze = false;
    for (let i = 0; i < 120 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      const events = applyCpuCommand(engine, cmd);
      if (events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'freeze')) {
        firedFreeze = true;
      }
    }

    expect(firedFreeze).toBe(true);
    expect(active.frozen).toBe(true);
    expect(ally.frozen).toBe(true);
    expect(engine.phase).toBe('TURN_END');
    expect(team.ammo.freeze).toBe(0);
    expect(engine.doubleDamageUsedThisTurn).toBe(false);
  });

  it('chains Lunar Boots (low_gravity) on a distant 60v target and fires a lofted shot in the same turn', () => {
    const grid = new VoxelGrid(192, 72, 192);
    for (let z = 20; z < 170; z++) {
      for (let x = 20; x < 170; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const cfg = makeCpuConfig('hard', {
      seed: 'cpu-wave3-lowg-1',
      mapSize: 'medium',
      fogOfWar: false,
    });
    const engine = new MatchEngine(cfg, grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 40.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    ally.pos = { x: 25.5, y: 15 + UNIT_COLLISION_RADIUS, z: 30.5 };
    enemies[0].pos = { x: 100.5, y: 15 + UNIT_COLLISION_RADIUS, z: 96.5 };
    enemies[0].hp = 100;
    enemies[0].frozen = false;
    enemies[1].alive = false;
    enemies[1].hp = 0;
    active.grounded = ally.grounded = enemies[0].grounded = true;
    active.vel = { x: 0, y: 0, z: 0 };
    enemies[0].vel = { x: 0, y: 0, z: 0 };
    engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as Array<keyof typeof team.ammo>) {
      team.ammo[key] = 0;
    }
    team.ammo.low_gravity = 1;
    team.ammo.bazooka = Infinity;

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    const startTurn = engine.turnCount;
    let lowGravCount = 0;
    let sawLowGravActive = false;
    let firedLoftedShotSameTurn = false;

    for (let i = 0; i < 600 && engine.phase !== 'TURN_END' && engine.phase !== 'MATCH_OVER'; i++) {
      if (engine.phase === 'ACTING') {
        const cmd = planner.tick(engine);
        const events = applyCpuCommand(engine, cmd);
        if (engine.lowGravityActive && engine.lowGravityUsedThisTurn) {
          sawLowGravActive = true;
        }
        for (const ev of events) {
          if (ev.type === 'WEAPON_FIRED') {
            if (ev.weaponId === 'low_gravity') {
              lowGravCount++;
            } else if (
              ev.weaponId === 'bazooka' &&
              engine.turnCount === startTurn &&
              engine.lowGravityActive
            ) {
              firedLoftedShotSameTurn = true;
            }
          }
        }
      } else {
        engine.step(IDLE_INPUT, FIXED_DT);
        engine.drainEvents();
      }
    }

    expect(lowGravCount).toBe(1);
    expect(sawLowGravActive).toBe(true);
    expect(firedLoftedShotSameTurn).toBe(true);
    expect(enemies[0].hp).toBeLessThan(100);
  });
});

describe('CpuPlanner Wave 4 super weapons (placement safety, Fallout Surge, Tremor, Meteors, throttle)', () => {
  const UNIT_Y = 17 + UNIT_COLLISION_RADIUS;

  function makeSuperScenario(
    seed: string,
    ammo: Partial<Record<WeaponId, number>>,
    grid: VoxelGrid = makeFlatIslandGrid(16),
    roundNumber = 1,
  ) {
    const engine = new MatchEngine(makeCpuConfig('hard', { seed, fogOfWar: false }), grid);
    advanceToActing(engine);
    engine.roundNumber = roundNumber;
    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 30.5, y: UNIT_Y, z: 64.5 };
    ally.pos = { x: 22.5, y: UNIT_Y, z: 24.5 };
    enemies[0].pos = { x: 62.5, y: UNIT_Y, z: 64.5 };
    enemies[1].pos = { x: 66.5, y: UNIT_Y, z: 64.5 };
    for (const u of [active, ally, ...enemies]) {
      u.grounded = true;
      u.frozen = false;
      u.vel = { x: 0, y: 0, z: 0 };
    }
    engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as WeaponId[]) {
      team.ammo[key] = 0;
    }
    Object.assign(team.ammo, ammo);
    return { engine, active, ally, enemies, team };
  }

  interface TurnResult {
    fired: WeaponId[];
    superStrikes: NonNullable<CpuCommand['triggerSuperStrike']>[];
    strikeAccepted: boolean[];
    skipped: boolean;
  }

  function runCpuTurn(engine: MatchEngine, planner: CpuPlanner, maxTicks = 240): TurnResult {
    const result: TurnResult = { fired: [], superStrikes: [], strikeAccepted: [], skipped: false };
    planner.resetForTurn(engine);
    for (let i = 0; i < maxTicks && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      let events: SimEvent[];
      if (cmd.triggerSuperStrike) {
        result.superStrikes.push(cmd.triggerSuperStrike);
        engine.selectWeapon(cmd.triggerSuperStrike.weaponId);
        result.strikeAccepted.push(engine.fireSuperStrike(cmd.triggerSuperStrike.target));
        events = engine.drainEvents();
      } else {
        if (cmd.triggerSkip) result.skipped = true;
        events = applyCpuCommand(engine, cmd);
      }
      for (const ev of events) {
        if (ev.type === 'WEAPON_FIRED') result.fired.push(ev.weaponId);
      }
      if (result.fired.length > 0 || result.skipped) break;
    }
    return result;
  }

  it('calls in a 500KG Bomb on a distant visible enemy cluster and the strike is accepted', () => {
    const { engine, enemies, team } = makeSuperScenario('cpu-wave4-500kg-cluster', { bomb_500kg: 1 });
    const planner = new CpuPlanner();
    const res = runCpuTurn(engine, planner);

    expect(res.superStrikes.length).toBe(1);
    const strike = res.superStrikes[0];
    expect(strike.weaponId).toBe('bomb_500kg');
    for (const enemy of enemies) {
      expect(Math.hypot(strike.target.x - enemy.pos.x, strike.target.z - enemy.pos.z)).toBeLessThan(14.3);
    }
    expect(res.strikeAccepted).toEqual([true]);
    expect(res.fired).toContain('bomb_500kg');
    expect(team.ammo.bomb_500kg).toBe(0);
  });

  it('never fires the 500KG Bomb within 18v of itself or within 14.3v of an ally', () => {
    // A: only visible enemy is 15v away from the active unit
    const a = makeSuperScenario('cpu-wave4-500kg-self', { bomb_500kg: 1, bazooka: Infinity });
    a.enemies[0].pos = { x: 45.5, y: UNIT_Y, z: 64.5 };
    a.enemies[1].alive = false;
    a.enemies[1].hp = 0;
    const resA = runCpuTurn(a.engine, new CpuPlanner());
    expect(resA.superStrikes.some((s) => s.weaponId === 'bomb_500kg')).toBe(false);
    expect(resA.fired).not.toContain('bomb_500kg');
    expect(a.team.ammo.bomb_500kg).toBe(1);

    // B: enemy is far away, but an ally stands 12v from it
    const b = makeSuperScenario('cpu-wave4-500kg-ally', { bomb_500kg: 1, bazooka: Infinity });
    b.ally.pos = { x: 62.5, y: UNIT_Y, z: 76.5 };
    b.enemies[1].alive = false;
    b.enemies[1].hp = 0;
    const resB = runCpuTurn(b.engine, new CpuPlanner());
    expect(resB.superStrikes.some((s) => s.weaponId === 'bomb_500kg')).toBe(false);
    expect(resB.fired).not.toContain('bomb_500kg');
    expect(b.team.ammo.bomb_500kg).toBe(1);
  });

  it('refuses Fallout Surge when an ally stands near the waterline and uses it when all allies are high', () => {
    // A: ally on a low shelf at ~waterLevel + 4.5
    const grid = makeFlatIslandGrid(16);
    const shelfTop = 9; // INITIAL_WATER_LEVEL (6) + 3
    for (let z = 88; z <= 102; z++) {
      for (let x = 88; x <= 102; x++) {
        for (let y = shelfTop + 1; y <= 16; y++) grid.set(x, y, z, VoxelMaterial.AIR);
      }
    }
    const a = makeSuperScenario('cpu-wave4-nuke-low', { nuke: 1, bazooka: Infinity }, grid);
    a.ally.pos = { x: 95.5, y: shelfTop + 1 + UNIT_COLLISION_RADIUS, z: 95.5 };
    expect(a.ally.pos.y).toBeLessThan(a.engine.waterLevel + 3.5 + 5);
    const waterBefore = a.engine.waterLevel;
    const resA = runCpuTurn(a.engine, new CpuPlanner());
    expect(resA.fired).not.toContain('nuke');
    expect(a.team.ammo.nuke).toBe(1);
    expect(a.engine.waterLevel).toBe(waterBefore);

    // B: all allies high, 2 visible enemies
    const b = makeSuperScenario('cpu-wave4-nuke-high', { nuke: 1 });
    const waterBeforeB = b.engine.waterLevel;
    const resB = runCpuTurn(b.engine, new CpuPlanner());
    expect(resB.fired).toContain('nuke');
    expect(b.team.ammo.nuke).toBe(0);
    expect(b.engine.waterLevel).toBeCloseTo(waterBeforeB + 3.5, 5);
  });

  it('uses Tectonic Tremor only when enemies stand closer to edges than allies', () => {
    // A: enemies perched at the island's east edge, allies in the middle -> tremor
    const a = makeSuperScenario('cpu-wave4-quake-yes', { earthquake: 1 });
    a.active.pos = { x: 50.5, y: UNIT_Y, z: 64.5 };
    a.ally.pos = { x: 50.5, y: UNIT_Y, z: 50.5 };
    a.enemies[0].pos = { x: 114.5, y: UNIT_Y, z: 60.5 };
    a.enemies[1].pos = { x: 114.5, y: UNIT_Y, z: 70.5 };
    const resA = runCpuTurn(a.engine, new CpuPlanner());
    expect(resA.fired).toContain('earthquake');

    // B: allies at the edge, enemies in the middle -> no tremor
    const b = makeSuperScenario('cpu-wave4-quake-no', { earthquake: 1 });
    b.active.pos = { x: 114.5, y: UNIT_Y, z: 60.5 };
    b.ally.pos = { x: 114.5, y: UNIT_Y, z: 70.5 };
    b.enemies[0].pos = { x: 60.5, y: UNIT_Y, z: 60.5 };
    b.enemies[1].pos = { x: 60.5, y: UNIT_Y, z: 70.5 };
    const resB = runCpuTurn(b.engine, new CpuPlanner());
    expect(resB.fired).not.toContain('earthquake');
    expect(b.team.ammo.earthquake).toBe(1);
  });

  it('uses Meteor Barrage against 2+ enemies when not outnumbering them', () => {
    const { engine, team } = makeSuperScenario('cpu-wave4-meteor', { meteor_barrage: 1 });
    const res = runCpuTurn(engine, new CpuPlanner());
    expect(res.fired).toContain('meteor_barrage');
    expect(team.ammo.meteor_barrage).toBe(0);
  });

  it('throttles supers to one every 2 rounds per CPU team', () => {
    const planner = new CpuPlanner();

    const r1 = makeSuperScenario('cpu-wave4-throttle', { bomb_500kg: 1 }, makeFlatIslandGrid(16), 1);
    const res1 = runCpuTurn(r1.engine, planner);
    expect(res1.fired).toContain('bomb_500kg');

    // Same round and next round: no super even with fresh ammo
    for (const round of [1, 2]) {
      const r = makeSuperScenario('cpu-wave4-throttle', { bomb_500kg: 1, meteor_barrage: 1 }, makeFlatIslandGrid(16), round);
      const res = runCpuTurn(r.engine, planner);
      expect(res.superStrikes.length).toBe(0);
      expect(res.fired).not.toContain('bomb_500kg');
      expect(res.fired).not.toContain('meteor_barrage');
      expect(r.team.ammo.bomb_500kg).toBe(1);
    }

    // Two rounds later: allowed again
    const r3 = makeSuperScenario('cpu-wave4-throttle', { bomb_500kg: 1 }, makeFlatIslandGrid(16), 3);
    const res3 = runCpuTurn(r3.engine, planner);
    expect(res3.fired).toContain('bomb_500kg');
  });

  it('never picks a super weapon with default (zero) super ammo', () => {
    const { engine, team } = makeSuperScenario('cpu-wave4-default', {});
    const defaults = new MatchEngine(makeCpuConfig('normal'), makeFlatIslandGrid(16)).teams[0].ammo;
    Object.assign(team.ammo, defaults);
    for (const id of ['obelisk', 'earthquake', 'nuke', 'meteor_barrage', 'orbital_laser', 'bomb_500kg'] as const) {
      expect(team.ammo[id]).toBe(0);
    }
    const res = runCpuTurn(engine, new CpuPlanner());
    expect(res.superStrikes.length).toBe(0);
    expect(res.fired.some((w) => ['obelisk', 'earthquake', 'nuke', 'meteor_barrage', 'orbital_laser', 'bomb_500kg'].includes(w))).toBe(false);
  });

  it('strictly obeys Fog of War: hidden enemies are ignored by super selection', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(
      makeCpuConfig('hard', { seed: 'cpu-wave4-fow', fogOfWar: true, fogVisionRadius: 20 }),
      grid,
    );
    advanceToActing(engine);
    const active = engine.getActiveUnit()!;
    const ally = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex)!;
    const enemies = engine.units.filter((u) => u.alive && u.teamIndex !== active.teamIndex);

    active.pos = { x: 26.5, y: UNIT_Y, z: 64.5 };
    ally.pos = { x: 24.5, y: UNIT_Y, z: 60.5 };
    enemies[0].pos = { x: 86.5, y: UNIT_Y, z: 64.5 };
    enemies[1].pos = { x: 90.5, y: UNIT_Y, z: 64.5 };
    for (const u of [active, ally, ...enemies]) {
      u.grounded = true;
      u.frozen = false;
      u.vel = { x: 0, y: 0, z: 0 };
    }
    engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    expect(engine.fog.isUnitVisibleToTeam(active.teamIndex, enemies[0])).toBe(false);
    expect(engine.fog.isUnitVisibleToTeam(active.teamIndex, enemies[1])).toBe(false);

    const team = engine.teams[active.teamIndex];
    for (const key of Object.keys(team.ammo) as WeaponId[]) team.ammo[key] = 0;
    const supers: WeaponId[] = ['obelisk', 'earthquake', 'nuke', 'meteor_barrage', 'orbital_laser', 'bomb_500kg'];
    for (const id of supers) team.ammo[id] = 1;

    const res = runCpuTurn(engine, new CpuPlanner());
    expect(res.superStrikes.length).toBe(0);
    expect(res.fired.some((w) => supers.includes(w))).toBe(false);
    for (const id of supers) expect(team.ammo[id]).toBe(1);
  });

  it('excludes frozen enemies from super targeting and multi-enemy counts', () => {
    // A: all enemies frozen -> no super fired
    const a = makeSuperScenario('cpu-wave4-frozen-all', {
      bomb_500kg: 1,
      obelisk: 1,
      orbital_laser: 1,
      nuke: 1,
      meteor_barrage: 1,
    });
    a.enemies[0].frozen = true;
    a.enemies[1].frozen = true;
    const resA = runCpuTurn(a.engine, new CpuPlanner());
    expect(resA.superStrikes.length).toBe(0);
    expect(resA.fired).toEqual([]);
    expect(a.team.ammo.bomb_500kg).toBe(1);
    expect(a.team.ammo.meteor_barrage).toBe(1);

    // B: 1 frozen + 1 unfrozen -> Meteor Barrage requires 2+ unfrozen enemies, so it is refused
    const b = makeSuperScenario('cpu-wave4-frozen-half', { meteor_barrage: 1 });
    b.enemies[0].frozen = true;
    b.enemies[1].frozen = false;
    const resB = runCpuTurn(b.engine, new CpuPlanner());
    expect(resB.fired).not.toContain('meteor_barrage');
    expect(b.team.ammo.meteor_barrage).toBe(1);
  });

  it('isolates the 2-round super throttle per team (Team 0 firing does not throttle Team 1)', () => {
    const planner = new CpuPlanner();

    // Team 0 fires a super in Round 1
    const r0 = makeSuperScenario('cpu-wave4-iso-t0', { bomb_500kg: 1 }, makeFlatIslandGrid(16), 1);
    const team0Index = r0.active.teamIndex;
    const res0 = runCpuTurn(r0.engine, planner);
    expect(res0.fired).toContain('bomb_500kg');

    // Team 1 acts in the very same Round 1 on the same planner -> NOT throttled
    const r1 = makeSuperScenario('cpu-wave4-iso-t1', {}, makeFlatIslandGrid(16), 1);
    r1.engine.skipTurn();
    r1.engine.drainEvents();
    advanceToActing(r1.engine, 10);
    r1.engine.roundNumber = 1;
    const t1Active = r1.engine.getActiveUnit()!;
    expect(t1Active.teamIndex).not.toBe(team0Index);
    const t1Ally = r1.engine.units.find((u) => u.id !== t1Active.id && u.teamIndex === t1Active.teamIndex)!;
    const t1Enemies = r1.engine.units.filter((u) => u.alive && u.teamIndex !== t1Active.teamIndex);
    t1Active.pos = { x: 30.5, y: UNIT_Y, z: 64.5 };
    t1Ally.pos = { x: 22.5, y: UNIT_Y, z: 24.5 };
    t1Enemies[0].pos = { x: 62.5, y: UNIT_Y, z: 64.5 };
    t1Enemies[1].pos = { x: 66.5, y: UNIT_Y, z: 64.5 };
    for (const u of [t1Active, t1Ally, ...t1Enemies]) {
      u.grounded = true;
      u.frozen = false;
      u.vel = { x: 0, y: 0, z: 0 };
    }
    const t1Team = r1.engine.teams[t1Active.teamIndex];
    for (const key of Object.keys(t1Team.ammo) as WeaponId[]) t1Team.ammo[key] = 0;
    t1Team.ammo.bomb_500kg = 1;

    const res1 = runCpuTurn(r1.engine, planner);
    expect(res1.fired).toContain('bomb_500kg');
    expect(t1Team.ammo.bomb_500kg).toBe(0);
  });

  it('rejects placement targets whose snapped column is over water', () => {
    // Carve an open-water channel at x = 61..68 (only bedrock at y=0 < waterLevel=6)
    const grid = makeFlatIslandGrid(16);
    for (let z = 12; z <= 115; z++) {
      for (let x = 61; x <= 68; x++) {
        for (let y = 1; y <= 16; y++) grid.set(x, y, z, VoxelMaterial.AIR);
      }
    }

    // A: two enemies on opposite shores of the water channel (14v apart -> Obelisk midpoint is over water)
    const a = makeSuperScenario('cpu-wave4-water-centroid', { obelisk: 1 }, grid);
    a.enemies[0].pos = { x: 57.5, y: UNIT_Y, z: 64.5 };
    a.enemies[1].pos = { x: 71.5, y: UNIT_Y, z: 64.5 };
    expect(grid.getSurfaceY(64.5, 64.5)).toBeLessThan(a.engine.waterLevel);
    const resA = runCpuTurn(a.engine, new CpuPlanner());
    expect(resA.superStrikes.length).toBe(1);
    const strikeA = resA.superStrikes[0];
    expect(grid.getSurfaceY(strikeA.target.x, strikeA.target.z)).toBeGreaterThanOrEqual(a.engine.waterLevel);

    // B: only enemy is directly over the water channel -> refuses to drop 500KG/Obelisk into ocean
    const b = makeSuperScenario('cpu-wave4-water-only', { bomb_500kg: 1, obelisk: 1 }, grid);
    b.enemies[0].pos = { x: 64.5, y: UNIT_Y, z: 64.5 };
    b.enemies[0].grounded = false;
    b.enemies[1].alive = false;
    b.enemies[1].hp = 0;
    const resB = runCpuTurn(b.engine, new CpuPlanner());
    expect(resB.superStrikes.length).toBe(0);
    expect(b.team.ammo.bomb_500kg).toBe(1);
    expect(b.team.ammo.obelisk).toBe(1);
  });

  it('targets the midpoint of two enemies spaced between R and 2R apart (16v for 500KG) to hit both', () => {
    const { engine, enemies } = makeSuperScenario('cpu-wave4-2r-midpoint', { bomb_500kg: 1 });
    // 16v apart: > 14.3v (R) so neither enemy's own position hits the other, but <= 28.6v (2R)
    enemies[0].pos = { x: 60.5, y: UNIT_Y, z: 64.5 };
    enemies[1].pos = { x: 76.5, y: UNIT_Y, z: 64.5 };

    const res = runCpuTurn(engine, new CpuPlanner());
    expect(res.superStrikes.length).toBe(1);
    const strike = res.superStrikes[0];
    expect(strike.weaponId).toBe('bomb_500kg');
    expect(strike.target.x).toBeCloseTo(68.5, 1);
    expect(strike.target.z).toBeCloseTo(64.5, 1);
    for (const enemy of enemies) {
      expect(Math.hypot(strike.target.x - enemy.pos.x, strike.target.z - enemy.pos.z)).toBeLessThan(14.3);
    }
  });

  it('protects allies in the Obelisk vertical column even when 3D distance exceeds 8.85v', () => {
    // A: enemy on high overhang (y=27), ally directly underneath in cave (y=11) -> 3D dist 16v > 8.85v, horiz 0v
    const gridA = makeFlatIslandGrid(10);
    for (let z = 58; z <= 70; z++) {
      for (let x = 58; x <= 70; x++) {
        gridA.set(x, 25, z, VoxelMaterial.ROCK);
        gridA.set(x, 26, z, VoxelMaterial.ROCK);
      }
    }
    const a = makeSuperScenario('cpu-wave4-obelisk-below', { obelisk: 1, bazooka: Infinity }, gridA);
    a.active.pos = { x: 30.5, y: 11 + UNIT_COLLISION_RADIUS, z: 64.5 };
    a.ally.pos = { x: 62.5, y: 11 + UNIT_COLLISION_RADIUS, z: 64.5 };
    a.enemies[0].pos = { x: 62.5, y: 27 + UNIT_COLLISION_RADIUS, z: 64.5 };
    a.enemies[1].alive = false;
    a.enemies[1].hp = 0;
    const resA = runCpuTurn(a.engine, new CpuPlanner());
    expect(resA.superStrikes.some((s) => s.weaponId === 'obelisk')).toBe(false);
    expect(resA.fired).not.toContain('obelisk');
    expect(a.team.ammo.obelisk).toBe(1);

    // B: enemy on low ground (y=11), ally on adjacent tall cliff (x+4, y=27) -> 3D dist ~16.5v > 8.85v, horiz 4v
    const gridB = makeFlatIslandGrid(10);
    for (let z = 60; z <= 68; z++) {
      for (let x = 65; x <= 72; x++) {
        for (let y = 11; y <= 26; y++) gridB.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const b = makeSuperScenario('cpu-wave4-obelisk-above', { obelisk: 1, bazooka: Infinity }, gridB);
    b.active.pos = { x: 30.5, y: 11 + UNIT_COLLISION_RADIUS, z: 64.5 };
    b.ally.pos = { x: 66.5, y: 27 + UNIT_COLLISION_RADIUS, z: 64.5 };
    b.enemies[0].pos = { x: 62.5, y: 11 + UNIT_COLLISION_RADIUS, z: 64.5 };
    b.enemies[1].alive = false;
    b.enemies[1].hp = 0;
    const resB = runCpuTurn(b.engine, new CpuPlanner());
    expect(resB.superStrikes.some((s) => s.weaponId === 'obelisk')).toBe(false);
    expect(resB.fired).not.toContain('obelisk');
    expect(b.team.ammo.obelisk).toBe(1);
  });

  it('does not waste Overcharge (double_damage) before Tectonic Tremor (earthquake)', () => {
    // Tall wall blocks bazooka LOS so earthquake (score 70) is the best offensive move while double_damage scores 85
    const grid = makeFlatIslandGrid(16);
    for (let z = 12; z <= 115; z++) {
      for (let y = 17; y <= 45; y++) {
        grid.set(82, y, z, VoxelMaterial.ROCK);
        grid.set(83, y, z, VoxelMaterial.ROCK);
      }
    }
    const { engine, active, ally, enemies, team } = makeSuperScenario(
      'cpu-wave4-no-overcharge-quake',
      { double_damage: 1, earthquake: 1, bazooka: Infinity },
      grid,
    );
    active.pos = { x: 50.5, y: UNIT_Y, z: 64.5 };
    ally.pos = { x: 50.5, y: UNIT_Y, z: 50.5 };
    enemies[0].pos = { x: 114.5, y: UNIT_Y, z: 60.5 };
    enemies[1].pos = { x: 114.5, y: UNIT_Y, z: 70.5 };

    const res = runCpuTurn(engine, new CpuPlanner());
    expect(res.fired).toContain('earthquake');
    expect(res.fired).not.toContain('double_damage');
    expect(team.ammo.double_damage).toBe(1);
    expect(engine.doubleDamageUsedThisTurn).toBe(false);
  });
});

describe('CpuPlanner think budget with many balls', () => {
  it('cpuRolloutsPerTick shrinks as living balls grow', () => {
    expect(cpuRolloutsPerTick(4)).toBe(8);
    expect(cpuRolloutsPerTick(8)).toBe(8);
    expect(cpuRolloutsPerTick(16)).toBe(4);
    expect(cpuRolloutsPerTick(24)).toBe(3);
  });

  it('24 living balls think in 3-rollout steps and still decide', () => {
    const nations = Array.from({ length: 8 }, () => 'poland');
    const team = (name: string, color: string) => ({
      name,
      color,
      isCpu: true,
      cpuDifficulty: 'normal' as CpuDifficulty,
      nations,
    });
    const engine = new MatchEngine(
      makeCpuConfig('normal', {
        teams: [team('A', '#e63946'), team('B', '#3a86ff'), team('C', '#2a9d8f')],
      }),
      makeFlatIslandGrid(16),
    );
    advanceToActing(engine);
    expect(engine.phase).toBe('ACTING');
    expect(engine.units.filter((u) => u.alive).length).toBe(24);

    const planner = new CpuPlanner();
    const spy = vi.spyOn(
      planner as unknown as { evaluateCandidate: () => number },
      'evaluateCandidate',
    );
    planner.resetForTurn(engine);

    let steps = 0;
    while (planner.isThinking() && steps < 100) {
      spy.mockClear();
      planner.tick(engine);
      expect(spy.mock.calls.length).toBeLessThanOrEqual(3);
      steps++;
    }
    expect(planner.isThinking()).toBe(false);
    expect(steps).toBeLessThanOrEqual(54);
    expect(planner.tick(engine)).toBeDefined();
  });
});

function makeFortsCpuConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return makeCpuConfig('hard', {
    seed: 'cpu-forts-seed-1',
    gameMode: 'forts',
    fortTemplate: 'twin_citadels',
    mapSize: 'small',
    fogOfWar: false,
    superWeapons: 'crates',
    ...overrides,
  });
}

function applyFortsCpuCommand(engine: MatchEngine, cmd: CpuCommand): SimEvent[] {
  if (cmd.fortAction) {
    const fa = cmd.fortAction;
    if (fa.action === 'build') {
      engine.fortActionBuild(fa.slotId, fa.building);
    } else if (fa.action === 'upgrade') {
      engine.fortActionUpgrade(fa.buildingId);
    } else if (fa.action === 'repair') {
      engine.fortActionRepair(fa.buildingId);
    }
    return engine.drainEvents();
  }
  return applyCpuCommand(engine, cmd);
}

function advanceTurnToTeam(engine: MatchEngine, targetTeamIndex: number, maxSkips = 8): void {
  advanceToActing(engine);
  const startTurn = engine.turnCount;
  for (let s = 0; s < maxSkips; s++) {
    if (
      engine.phase === 'ACTING' &&
      engine.activeTeamIndex === targetTeamIndex &&
      engine.turnCount > startTurn
    ) {
      return;
    }
    if (engine.phase === 'ACTING') {
      engine.skipTurn();
      engine.drainEvents();
    }
    for (let i = 0; i < 600; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
      engine.drainEvents();
      if (engine.phase === 'ACTING' || engine.phase === 'MATCH_OVER') break;
    }
  }
}

describe('CpuPlanner — Forts Mode', () => {
  it('never emits fortAction in Classic Skirmish', () => {
    const engine = new MatchEngine(makeCpuConfig('normal'), makeFlatIslandGrid(16));
    advanceToActing(engine);
    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    for (let i = 0; i < 30 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      expect(cmd.fortAction).toBeUndefined();
      applyCpuCommand(engine, cmd);
    }
  });

  it('emits repair fortAction for own Keep when HP is below 65%, and skips repair during Sudden Death or cooldown', () => {
    const engine = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-repair-keep' }));
    advanceToActing(engine);
    expect(engine.forts).not.toBeNull();

    const teamIdx = engine.activeTeamIndex;
    const ownKeep = engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex === teamIdx)!;

    // Damage own Keep below 65% HP (350 * 0.65 = 227.5) by hitting its outer parapet with explosions
    // Use internal fortSystem via high-damage blasts on Keep parapet while keeping friendly units safe
    const enemyUnits = engine.units.filter((u) => u.teamIndex !== teamIdx);
    const ownUnits = engine.units.filter((u) => u.teamIndex === teamIdx);
    for (const u of ownUnits) {
      u.pos = { x: ownKeep.pos.x + 15, y: ownKeep.bounds.minY + 2, z: ownKeep.pos.z };
    }
    for (const u of enemyUnits) {
      u.pos = { x: engine.grid.sizeX - 24, y: ownKeep.bounds.minY + 2, z: ownKeep.pos.z };
    }

    // Apply controlled damage directly through MatchEngine's fortSystem so Keep is at ~50% HP (< 65%)
    const fortSys = (engine as unknown as { fortSystem: { onExplosion: (c: { x: number; y: number; z: number }, r: number, d: number, s: string, g: VoxelGrid) => void } }).fortSystem;
    fortSys.onExplosion(
      { x: ownKeep.bounds.minX, y: ownKeep.bounds.minY + 3, z: ownKeep.pos.z },
      4,
      160,
      'bazooka',
      engine.grid,
    );
    const damagedKeep = engine.forts!.buildings.find((b) => b.id === ownKeep.id)!;
    expect(damagedKeep.alive).toBe(true);
    expect(damagedKeep.hp / damagedKeep.maxHp).toBeLessThan(0.65);

    const planner = new CpuPlanner();
    const cmd = planner.tick(engine);
    expect(cmd.fortAction).toEqual({ action: 'repair', buildingId: ownKeep.id });

    // Apply repair, advance to team's next turn while repair cooldown is active, re-damage Keep < 65%,
    // and verify repair cooldown prevents emitting another repair action
    const events = applyFortsCpuCommand(engine, cmd);
    expect(events.some((e) => e.type === 'FORT_BUILDING_REPAIRED')).toBe(true);
    expect(engine.forts!.fortActionUsedThisTurn).toBe(true);

    advanceTurnToTeam(engine, teamIdx);
    expect(engine.forts!.repairCooldownByTeam[teamIdx]).toBeGreaterThan(0);
    fortSys.onExplosion(
      { x: ownKeep.bounds.minX, y: ownKeep.bounds.minY + 3, z: ownKeep.pos.z },
      4,
      160,
      'bazooka',
      engine.grid,
    );
    const redamagedKeep = engine.forts!.buildings.find((b) => b.id === ownKeep.id)!;
    expect(redamagedKeep.hp / redamagedKeep.maxHp).toBeLessThan(0.65);
    const cdCmd = planner.tick(engine);
    expect(cdCmd.fortAction?.action).not.toBe('repair');

    // Sudden Death active check on a fresh engine
    const sdEngine = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-repair-sd' }));
    advanceToActing(sdEngine);
    const sdKeep = sdEngine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex === sdEngine.activeTeamIndex)!;
    const sdFortSys = (sdEngine as unknown as { fortSystem: { onExplosion: (c: { x: number; y: number; z: number }, r: number, d: number, s: string, g: VoxelGrid) => void } }).fortSystem;
    sdFortSys.onExplosion(
      { x: sdKeep.bounds.minX, y: sdKeep.bounds.minY + 3, z: sdKeep.pos.z },
      4,
      160,
      'bazooka',
      sdEngine.grid,
    );
    sdEngine.suddenDeathActive = true;
    const sdPlanner = new CpuPlanner();
    const sdCmd = sdPlanner.tick(sdEngine);
    expect(sdCmd.fortAction?.action).not.toBe('repair');
  });

  it('builds a Watchtower early when Fog of War is enabled and team has 0 Watchtowers, then attacks in the same turn', () => {
    const engine = new MatchEngine(
      makeFortsCpuConfig({
        seed: 'cpu-forts-watchtower-fog',
        fogOfWar: true,
        fogVisionRadius: 24,
      }),
    );
    advanceToActing(engine);

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);
    const firstCmd = planner.tick(engine);
    expect(firstCmd.fortAction).toBeDefined();
    expect(firstCmd.fortAction!.action).toBe('build');
    if (firstCmd.fortAction!.action === 'build') {
      expect(firstCmd.fortAction!.building).toBe('watchtower');
    }

    const buildEvents = applyFortsCpuCommand(engine, firstCmd);
    expect(buildEvents.some((e) => e.type === 'FORT_BUILDING_BUILT' && e.kind === 'watchtower')).toBe(true);
    expect(engine.forts!.fortActionUsedThisTurn).toBe(true);
    // Watchtower Lv.1 unlocks sniper + homing + radar!
    expect(engine.teams[engine.activeTeamIndex].ammo.sniper).toBeGreaterThan(0);

    // CPU proceeds to plan & act (fire or skip) on the very same turn without emitting a second fortAction
    let acted = false;
    for (let i = 0; i < 240 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      expect(cmd.fortAction).toBeUndefined();
      const evs = applyFortsCpuCommand(engine, cmd);
      if (evs.some((e) => e.type === 'WEAPON_FIRED') || cmd.triggerSkip) {
        acted = true;
        break;
      }
    }
    expect(acted).toBe(true);
  });

  it('builds a Wonder on the closest non-bridgehead inner slot to own Keep once >= 2 connected buildings exist', () => {
    const engine = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-wonder-build', fogOfWar: false }));
    advanceToActing(engine);
    const teamIdx = engine.activeTeamIndex;

    // Build 2 connected buildings across 2 turns (e.g. on s1 and s3, leaving s2 closest to Keep and s4 farther!)
    expect(engine.fortActionBuild(`t${teamIdx}_s1`, 'depot')).toBe(true);
    advanceTurnToTeam(engine, teamIdx);
    expect(engine.fortActionBuild(`t${teamIdx}_s3`, 'turret')).toBe(true);
    advanceTurnToTeam(engine, teamIdx);

    const ownKeep = engine.forts!.buildings.find((b) => b.kind === 'keep' && b.teamIndex === teamIdx)!;
    const s2 = engine.forts!.slots.find((s) => s.id === `t${teamIdx}_s2`)!;
    const s4 = engine.forts!.slots.find((s) => s.id === `t${teamIdx}_s4`)!;
    const distS2 = Math.hypot(s2.x - ownKeep.pos.x, s2.z - ownKeep.pos.z);
    const distS4 = Math.hypot(s4.x - ownKeep.pos.x, s4.z - ownKeep.pos.z);
    expect(distS2).toBeLessThan(distS4);

    const planner = new CpuPlanner();
    const cmd = planner.tick(engine);
    expect(cmd.fortAction).toEqual({
      action: 'build',
      slotId: `t${teamIdx}_s2`,
      building: 'wonder',
    });

    const events = applyFortsCpuCommand(engine, cmd);
    expect(events.some((e) => e.type === 'FORT_BUILDING_BUILT' && e.kind === 'wonder')).toBe(true);
  });

  it('upgrades highest-priority Lv.1 building (turret -> depot -> watchtower -> bunker) when at building cap', () => {
    const engine = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-upgrade-cap', fogOfWar: false }));
    advanceToActing(engine);
    const teamIdx = engine.activeTeamIndex;

    // Fill all 5 home slots (building cap = 5) with Lv.1 buildings including turret, depot, watchtower, bunker
    expect(engine.fortActionBuild(`t${teamIdx}_s1`, 'bunker')).toBe(true);
    advanceTurnToTeam(engine, teamIdx);
    expect(engine.fortActionBuild(`t${teamIdx}_s2`, 'depot')).toBe(true);
    advanceTurnToTeam(engine, teamIdx);
    expect(engine.fortActionBuild(`t${teamIdx}_s3`, 'watchtower')).toBe(true);
    advanceTurnToTeam(engine, teamIdx);
    expect(engine.fortActionBuild(`t${teamIdx}_s4`, 'turret')).toBe(true);
    advanceTurnToTeam(engine, teamIdx);
    expect(engine.fortActionBuild(`t${teamIdx}_s5`, 'watchtower')).toBe(true);
    advanceTurnToTeam(engine, teamIdx);

    const turret = engine.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === teamIdx && b.kind === 'turret',
    )!;
    expect(turret.level).toBe(1);

    const planner = new CpuPlanner();
    const cmd = planner.tick(engine);
    expect(cmd.fortAction).toEqual({ action: 'upgrade', buildingId: turret.id });

    const events = applyFortsCpuCommand(engine, cmd);
    expect(events.some((e) => e.type === 'FORT_BUILDING_BUILT' && e.buildingId === turret.id && e.level === 2)).toBe(
      true,
    );

    // Next turn: turret is already Lv.2, so next priority is depot!
    advanceTurnToTeam(engine, teamIdx);
    const depot = engine.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === teamIdx && b.kind === 'depot',
    )!;
    const cmd2 = planner.tick(engine);
    expect(cmd2.fortAction).toEqual({ action: 'upgrade', buildingId: depot.id });
  });

  it('enforces single-attempt guard: if fortAction is ignored, CPU never loops and proceeds to normal weapon firing', () => {
    const engine = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-single-attempt', fogOfWar: false }));
    advanceToActing(engine);

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let fortActionCount = 0;
    let firedOrSkipped = false;

    for (let i = 0; i < 280 && engine.phase === 'ACTING'; i++) {
      const cmd = planner.tick(engine);
      if (cmd.fortAction) {
        fortActionCount++;
        // Deliberately IGNORE cmd.fortAction (do NOT apply it to engine!)
        engine.step(IDLE_INPUT, FIXED_DT);
        engine.drainEvents();
        continue;
      }
      const evs = applyCpuCommand(engine, cmd);
      if (evs.some((e) => e.type === 'WEAPON_FIRED') || cmd.triggerSkip) {
        firedOrSkipped = true;
        break;
      }
    }

    expect(fortActionCount).toBe(1);
    expect(engine.forts!.fortActionUsedThisTurn).toBe(false);
    expect(firedOrSkipped).toBe(true);
  });

  it('prioritizes a visible enemy Wonder over a distant full-HP ball and hits its exposed exterior masonry', () => {
    const engine = new MatchEngine(
      makeFortsCpuConfig({
        seed: 'cpu-forts-siege-wonder',
        fogOfWar: false,
      }),
    );
    advanceToActing(engine);
    const team0 = engine.activeTeamIndex;
    const team1 = 1 - team0;

    // Build 2 connected buildings + Wonder for Team 1
    advanceTurnToTeam(engine, team1);
    expect(engine.fortActionBuild(`t${team1}_s1`, 'depot')).toBe(true);
    advanceTurnToTeam(engine, team1);
    expect(engine.fortActionBuild(`t${team1}_s2`, 'turret')).toBe(true);
    advanceTurnToTeam(engine, team1);
    expect(engine.fortActionBuild(`t${team1}_s3`, 'wonder')).toBe(true);

    // Return to Team 0's turn
    advanceTurnToTeam(engine, team0);
    // Mark Team 0's fort action used so we test pure target selection
    expect(engine.fortActionBuild(`t${team0}_s1`, 'watchtower')).toBe(true);
    engine.drainEvents();

    const wonder = engine.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === team1 && b.kind === 'wonder',
    )!;
    const wonderHpBefore = wonder.hp;

    const active = engine.getActiveUnit()!;
    // Place active unit with clear LOS ~38v away from the enemy Wonder, and put enemy balls further away at full HP
    const standX = Math.max(10, wonder.bounds.minX - 34);
    const standZ = wonder.pos.z;
    // Build a small solid perch at standX, standZ at Wonder's mid height so LOS to Wonder exterior is unobstructed
    const perchY = Math.max(engine.waterLevel + 4, wonder.bounds.minY + 2);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let y = 1; y <= perchY; y++) {
          engine.grid.set(Math.floor(standX) + dx, y, Math.floor(standZ) + dz, VoxelMaterial.ROCK);
        }
        for (let y = perchY + 1; y < engine.grid.sizeY; y++) {
          engine.grid.set(Math.floor(standX) + dx, y, Math.floor(standZ) + dz, VoxelMaterial.AIR);
        }
      }
    }
    active.pos = { x: Math.floor(standX) + 0.5, y: perchY + 1 + UNIT_COLLISION_RADIUS, z: Math.floor(standZ) + 0.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;

    // Place enemy balls on an isolated dry pad away from enemy buildings so we cleanly pit Wonder vs full-HP ball
    const enemyUnits = engine.units.filter((u) => u.alive && u.teamIndex === team1);
    for (let i = 0; i < enemyUnits.length; i++) {
      const ex = 30 + i * 8;
      const ez = 98;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          for (let y = 1; y <= perchY; y++) {
            engine.grid.set(ex + dx, y, ez + dz, VoxelMaterial.ROCK);
          }
          for (let y = perchY + 1; y < engine.grid.sizeY; y++) {
            engine.grid.set(ex + dx, y, ez + dz, VoxelMaterial.AIR);
          }
        }
      }
      const eu = enemyUnits[i];
      eu.pos = { x: ex + 0.5, y: perchY + 1 + UNIT_COLLISION_RADIUS, z: ez + 0.5 };
      eu.hp = 100;
      eu.vel = { x: 0, y: 0, z: 0 };
      eu.grounded = true;
    }

    // Give Sniper so hitscan LOS against exposed exterior vs buried center is directly verified
    engine.teams[team0].ammo.sniper = 2;
    engine.teams[team0].ammo.airstrike = 0;
    engine.teams[team0].ammo.homing = 0;
    engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    const allEvents: SimEvent[] = [];
    for (let i = 0; i < 420 && engine.phase !== 'TURN_END' && engine.phase !== 'MATCH_OVER'; i++) {
      if (engine.phase === 'ACTING') {
        const cmd = planner.tick(engine);
        allEvents.push(...applyFortsCpuCommand(engine, cmd));
      } else {
        engine.step(IDLE_INPUT, FIXED_DT);
        allEvents.push(...engine.drainEvents());
      }
    }

    const wonderAfter = engine.forts!.buildings.find((b) => b.id === wonder.id)!;
    expect(wonderAfter.hp).toBeLessThan(wonderHpBefore);
    // Verify enemy balls were untouched (CPU prioritized Wonder over distant full-HP balls)
    expect(enemyUnits.every((u) => u.hp === 100)).toBe(true);
    // If Sniper trace was fired, confirm it aimed above the buried floor center (wonder.pos.y)
    const sniperTrace = allEvents.find((e) => e.type === 'SNIPER_TRACE');
    if (sniperTrace && sniperTrace.type === 'SNIPER_TRACE') {
      expect(sniperTrace.to.y).toBeGreaterThan(wonder.pos.y + 1);
    }
  });

  it('targets a Fog-visible enemy Keep when enemy balls are hidden in Fog, and strictly ignores a Fog-hidden enemy Keep', () => {
    // Part A: Enemy Keep IS visible in Fog, while enemy balls are hidden in Fog
    const engineVis = new MatchEngine(
      makeFortsCpuConfig({
        seed: 'cpu-forts-fog-keep-vis',
        fogOfWar: true,
        fogVisionRadius: 34,
      }),
    );
    advanceToActing(engineVis);
    const team0 = engineVis.activeTeamIndex;
    const team1 = 1 - team0;
    // Mark fort action used
    expect(engineVis.fortActionBuild(`t${team0}_s1`, 'depot')).toBe(true);
    engineVis.drainEvents();

    const enemyKeep = engineVis.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === team1 && b.kind === 'keep',
    )!;
    const keepHpBefore = enemyKeep.hp;
    const activeVis = engineVis.getActiveUnit()!;

    // Place active unit 24v away from enemy Keep (inside 34v Fog vision) with clear sightline
    const standX = Math.max(10, enemyKeep.bounds.minX - 20);
    const standZ = enemyKeep.pos.z;
    const perchY = Math.max(engineVis.waterLevel + 4, enemyKeep.bounds.minY + 2);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let y = 1; y <= perchY; y++) {
          engineVis.grid.set(Math.floor(standX) + dx, y, Math.floor(standZ) + dz, VoxelMaterial.ROCK);
        }
        for (let y = perchY + 1; y < engineVis.grid.sizeY; y++) {
          engineVis.grid.set(Math.floor(standX) + dx, y, Math.floor(standZ) + dz, VoxelMaterial.AIR);
        }
      }
    }
    activeVis.pos = { x: Math.floor(standX) + 0.5, y: perchY + 1 + UNIT_COLLISION_RADIUS, z: Math.floor(standZ) + 0.5 };
    activeVis.vel = { x: 0, y: 0, z: 0 };
    activeVis.grounded = true;

    // Hide all enemy balls far away outside Fog vision
    for (const eu of engineVis.units.filter((u) => u.teamIndex === team1)) {
      eu.pos = { x: 14, y: perchY + 1 + UNIT_COLLISION_RADIUS, z: 14 };
      eu.vel = { x: 0, y: 0, z: 0 };
      eu.grounded = true;
    }
    // Keep other own units near active unit so they don't spot enemy balls at (14, 14)
    for (const ou of engineVis.units.filter((u) => u.teamIndex === team0 && u.id !== activeVis.id)) {
      ou.pos = { x: activeVis.pos.x - 1, y: activeVis.pos.y, z: activeVis.pos.z };
      ou.vel = { x: 0, y: 0, z: 0 };
      ou.grounded = true;
    }

    engineVis.fog.update(engineVis.units, engineVis.projectiles, engineVis.waterLevel, 0);
    expect(engineVis.fog.isPointVisible(team0, enemyKeep.pos)).toBe(true);
    expect(
      engineVis.units
        .filter((u) => u.teamIndex === team1)
        .every((u) => !engineVis.fog.isUnitVisibleToTeam(team0, u)),
    ).toBe(true);

    engineVis.wind = { x: 0, z: 0, strength: 0, angle: 0 };
    const plannerVis = new CpuPlanner();
    plannerVis.resetForTurn(engineVis);

    for (let i = 0; i < 420 && engineVis.phase !== 'TURN_END' && engineVis.phase !== 'MATCH_OVER'; i++) {
      if (engineVis.phase === 'ACTING') {
        const cmd = plannerVis.tick(engineVis);
        applyFortsCpuCommand(engineVis, cmd);
      } else {
        engineVis.step(IDLE_INPUT, FIXED_DT);
        engineVis.drainEvents();
      }
    }

    const keepAfter = engineVis.forts!.buildings.find((b) => b.id === enemyKeep.id)!;
    expect(keepAfter.hp).toBeLessThan(keepHpBefore);

    // Part B: Enemy Keep AND enemy balls are BOTH hidden in Fog — CPU must strictly ignore the hidden Keep!
    const engineHid = new MatchEngine(
      makeFortsCpuConfig({
        seed: 'cpu-forts-fog-keep-hidden',
        fogOfWar: true,
        fogVisionRadius: 18,
      }),
    );
    advanceToActing(engineHid);
    const hTeam0 = engineHid.activeTeamIndex;
    const hTeam1 = 1 - hTeam0;
    expect(engineHid.fortActionBuild(`t${hTeam0}_s1`, 'depot')).toBe(true);
    engineHid.drainEvents();

    const hiddenKeep = engineHid.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === hTeam1 && b.kind === 'keep',
    )!;
    const hiddenKeepHpBefore = hiddenKeep.hp;
    engineHid.fog.update(engineHid.units, engineHid.projectiles, engineHid.waterLevel, 0);
    expect(engineHid.fog.isPointVisible(hTeam0, hiddenKeep.pos)).toBe(false);
    expect(
      engineHid.units
        .filter((u) => u.teamIndex === hTeam1)
        .every((u) => !engineHid.fog.isUnitVisibleToTeam(hTeam0, u)),
    ).toBe(true);

    // Give precision/lock weapons (sniper, homing, airstrike, mortar) and zero bazooka so if CPU peeked at the hidden Keep it would fire them; otherwise it must skip cleanly!
    const hAmmo = engineHid.teams[hTeam0].ammo;
    hAmmo.bazooka = 0;
    hAmmo.sniper = 2;
    hAmmo.homing = 2;
    hAmmo.airstrike = 2;
    hAmmo.mortar = 2;
    hAmmo.radar = 0;

    const plannerHid = new CpuPlanner();
    plannerHid.resetForTurn(engineHid);

    let firedAtHidden = false;
    let skipped = false;
    for (let i = 0; i < 240 && engineHid.phase === 'ACTING'; i++) {
      const cmd = plannerHid.tick(engineHid);
      if (cmd.triggerSkip) skipped = true;
      if (cmd.triggerAirstrike || cmd.triggerSuperStrike) firedAtHidden = true;
      const evs = applyFortsCpuCommand(engineHid, cmd);
      if (evs.some((e) => e.type === 'WEAPON_FIRED')) firedAtHidden = true;
    }

    expect(firedAtHidden).toBe(false);
    expect(skipped).toBe(true);
    expect(engineHid.forts!.buildings.find((b) => b.id === hiddenKeep.id)!.hp).toBe(hiddenKeepHpBefore);
  });

  it('computes exposed exterior parapet aim points (distinct from buried center) and targets a globally revealed Wonder even in Fog', () => {
    const engine = new MatchEngine(
      makeFortsCpuConfig({
        seed: 'cpu-forts-fog-wonder-global',
        fogOfWar: true,
        fogVisionRadius: 18,
      }),
    );
    advanceToActing(engine);
    const team0 = engine.activeTeamIndex;
    const team1 = 1 - team0;

    // Build 2 connected buildings + Wonder for Team 1
    advanceTurnToTeam(engine, team1);
    expect(engine.fortActionBuild(`t${team1}_s1`, 'depot')).toBe(true);
    advanceTurnToTeam(engine, team1);
    expect(engine.fortActionBuild(`t${team1}_s2`, 'turret')).toBe(true);
    advanceTurnToTeam(engine, team1);
    expect(engine.fortActionBuild(`t${team1}_s3`, 'wonder')).toBe(true);

    // Back to Team 0
    advanceTurnToTeam(engine, team0);
    expect(engine.fortActionBuild(`t${team0}_s1`, 'depot')).toBe(true);
    engine.drainEvents();

    const active = engine.getActiveUnit()!;
    const wonder = engine.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === team1 && b.kind === 'wonder',
    )!;
    const enemyKeep = engine.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === team1 && b.kind === 'keep',
    )!;

    // Exterior aim point must be solid exterior masonry well above buried floor center b.pos
    const keepAim = computeBuildingExteriorAimPoint(enemyKeep, active.pos, engine.grid);
    expect(keepAim.y).toBeGreaterThan(enemyKeep.pos.y + 1);
    expect(Math.hypot(keepAim.x - enemyKeep.pos.x, keepAim.z - enemyKeep.pos.z)).toBeGreaterThan(4);

    const wonderAim = computeBuildingExteriorAimPoint(wonder, active.pos, engine.grid);
    expect(wonderAim.y).toBeGreaterThan(wonder.pos.y + 1);
    expect(engine.grid.isSolid(wonderAim.x, Math.floor(wonderAim.y), wonderAim.z)).toBe(true);

    // Hide enemy balls outside Fog vision; Wonder is globally revealed even though enemy Keep is hidden!
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    expect(engine.fog.isPointVisible(team0, enemyKeep.pos)).toBe(false);
    expect(
      engine.units
        .filter((u) => u.teamIndex === team1)
        .every((u) => !engine.fog.isUnitVisibleToTeam(team0, u)),
    ).toBe(true);

    // Give Airstrike so CPU can immediately strike the globally revealed Wonder across the map
    engine.teams[team0].ammo.airstrike = 1;
    engine.teams[team0].ammo.bazooka = 0;
    engine.teams[team0].ammo.grenade = 0;
    engine.teams[team0].ammo.mortar = 0;
    engine.teams[team0].ammo.shotgun = 0;
    engine.teams[team0].ammo.smg = 0;
    engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    const wonderHpBefore = wonder.hp;
    const planner = new CpuPlanner();
    planner.resetForTurn(engine);

    let struckWithAirstrike = false;
    for (let i = 0; i < 420 && engine.phase !== 'TURN_END' && engine.phase !== 'MATCH_OVER'; i++) {
      if (engine.phase === 'ACTING') {
        const cmd = planner.tick(engine);
        if (cmd.triggerAirstrike) struckWithAirstrike = true;
        applyFortsCpuCommand(engine, cmd);
      } else {
        engine.step(IDLE_INPUT, FIXED_DT);
        engine.drainEvents();
      }
    }

    expect(struckWithAirstrike).toBe(true);
    expect(engine.forts!.buildings.find((b) => b.id === wonder.id)!.hp).toBeLessThan(wonderHpBefore);
  });

  it('repairs a damaged connected non-Keep building (< 55% HP) as fallback when at cap and all buildings are Lv.2, and resets fortAction guard on the next turn', () => {
    const engine = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-fallback-repair', fogOfWar: false }));
    advanceToActing(engine);
    const teamIdx = engine.activeTeamIndex;

    // Build 5 non-Wonder buildings to hit cap (so Wonder countdown doesn't win early) and upgrade all to Lv.2
    const slotsAndKinds: Array<[string, 'bunker' | 'depot' | 'watchtower' | 'turret']> = [
      [`t${teamIdx}_s1`, 'depot'],
      [`t${teamIdx}_s2`, 'turret'],
      [`t${teamIdx}_s3`, 'watchtower'],
      [`t${teamIdx}_s4`, 'bunker'],
      [`t${teamIdx}_s5`, 'depot'],
    ];
    for (let i = 0; i < slotsAndKinds.length; i++) {
      if (i > 0) advanceTurnToTeam(engine, teamIdx);
      expect(engine.fortActionBuild(slotsAndKinds[i][0], slotsAndKinds[i][1])).toBe(true);
    }
    const upgradableIds = engine.forts!.buildings
      .filter((b) => b.alive && b.teamIndex === teamIdx && b.kind !== 'keep' && b.kind !== 'wonder')
      .map((b) => b.id);
    for (const id of upgradableIds) {
      advanceTurnToTeam(engine, teamIdx);
      expect(engine.fortActionUpgrade(id)).toBe(true);
    }

    advanceTurnToTeam(engine, teamIdx);
    const turret = engine.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === teamIdx && b.kind === 'turret',
    )!;
    // Damage turret below 55% HP (225 * 0.55 = 123.75) without destroying it
    const fortSys = (engine as unknown as {
      fortSystem: {
        onExplosion: (c: { x: number; y: number; z: number }, r: number, d: number, s: string, g: VoxelGrid) => void;
      };
    }).fortSystem;
    fortSys.onExplosion(
      { x: turret.bounds.minX, y: turret.bounds.maxY, z: turret.pos.z },
      3,
      120,
      'bazooka',
      engine.grid,
    );
    const damagedTurret = engine.forts!.buildings.find((b) => b.id === turret.id)!;
    expect(damagedTurret.alive).toBe(true);
    expect(damagedTurret.hp / damagedTurret.maxHp).toBeLessThan(0.55);

    const planner = new CpuPlanner();
    const cmd1 = planner.tick(engine);
    expect(cmd1.fortAction).toEqual({ action: 'repair', buildingId: turret.id });

    // Ignore cmd1 on this turn -> second tick must NOT retry; advancing to next turn resets guard
    const cmd1Next = planner.tick(engine);
    expect(cmd1Next.fortAction).toBeUndefined();

    advanceTurnToTeam(engine, teamIdx);
    const cmdNextTurn = planner.tick(engine);
    expect(cmdNextTurn.fortAction).toEqual({ action: 'repair', buildingId: turret.id });
  });

  it('builds core siege infrastructure (depot -> turret -> bridgehead bridge) in priority order when Fog is off', () => {
    const engine = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-core-order', fogOfWar: false }));
    advanceToActing(engine);
    const teamIdx = engine.activeTeamIndex;
    const planner = new CpuPlanner();

    // Turn 1: 0 buildings -> builds Depot
    const cmd1 = planner.tick(engine);
    expect(cmd1.fortAction?.action).toBe('build');
    if (cmd1.fortAction?.action === 'build') {
      expect(cmd1.fortAction.building).toBe('depot');
    }
    applyFortsCpuCommand(engine, cmd1);

    // Turn 2: 1 Depot, 0 Turrets -> builds Turret
    advanceTurnToTeam(engine, teamIdx);
    const cmd2 = planner.tick(engine);
    expect(cmd2.fortAction?.action).toBe('build');
    if (cmd2.fortAction?.action === 'build') {
      expect(cmd2.fortAction.building).toBe('turret');
    }
    applyFortsCpuCommand(engine, cmd2);

    // Turn 3: 2 connected buildings -> builds Wonder
    advanceTurnToTeam(engine, teamIdx);
    const cmd3 = planner.tick(engine);
    expect(cmd3.fortAction?.action).toBe('build');
    if (cmd3.fortAction?.action === 'build') {
      expect(cmd3.fortAction.building).toBe('wonder');
    }
    applyFortsCpuCommand(engine, cmd3);

    // Ensure s5 bridgehead is connected (build a building on s3 or s4 if needed) and verify Bridge build
    if (!engine.forts!.slots.find((s) => s.id === `t${teamIdx}_s5`)!.connectedTeams.includes(teamIdx)) {
      advanceTurnToTeam(engine, teamIdx);
      const s3 = engine.forts!.slots.find((s) => s.id === `t${teamIdx}_s3`)!;
      const s4 = engine.forts!.slots.find((s) => s.id === `t${teamIdx}_s4`)!;
      const openFront = s3.buildingId === null && s3.connectedTeams.includes(teamIdx) ? s3 : s4;
      expect(engine.fortActionBuild(openFront.id, 'bunker')).toBe(true);
    }
    // Reset wonder timer so match doesn't end before testing bridgehead
    const fortSys = (engine as unknown as { fortSystem: { wonderTurnsLeftByTeam: Array<number | null> } }).fortSystem;
    fortSys.wonderTurnsLeftByTeam[teamIdx] = 5;

    advanceTurnToTeam(engine, teamIdx);
    const cmdBridge = planner.tick(engine);
    expect(cmdBridge.fortAction).toEqual({
      action: 'build',
      slotId: `t${teamIdx}_s5`,
      building: 'bridge',
    });
  });

  it('prefers a high-value enemy ball kill shot near cliff over a full-HP Keep, but focuses a critical < 40% HP Keep', () => {
    // Part 1: Full-HP Keep (score ~67.5) vs cliff-edge ball kill shot (score ~93) -> CPU takes the ball kill!
    const engineFull = new MatchEngine(
      makeFortsCpuConfig({ seed: 'cpu-forts-full-keep', fogOfWar: false }),
    );
    advanceToActing(engineFull);
    const team0 = engineFull.activeTeamIndex;
    const team1 = 1 - team0;
    expect(engineFull.fortActionBuild(`t${team0}_s1`, 'depot')).toBe(true);
    engineFull.drainEvents();

    const enemyKeep = engineFull.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === team1 && b.kind === 'keep',
    )!;
    const active = engineFull.getActiveUnit()!;
    const standX = Math.max(12, enemyKeep.bounds.minX - 24);
    const standZ = enemyKeep.pos.z;
    const perchY = Math.max(engineFull.waterLevel + 4, enemyKeep.bounds.minY + 2);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let y = 1; y <= perchY; y++) {
          engineFull.grid.set(Math.floor(standX) + dx, y, Math.floor(standZ) + dz, VoxelMaterial.ROCK);
        }
        for (let y = perchY + 1; y < engineFull.grid.sizeY; y++) {
          engineFull.grid.set(Math.floor(standX) + dx, y, Math.floor(standZ) + dz, VoxelMaterial.AIR);
        }
      }
    }
    active.pos = { x: Math.floor(standX) + 0.5, y: perchY + 1 + UNIT_COLLISION_RADIUS, z: Math.floor(standZ) + 0.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;

    // Place one low-HP enemy ball (30 HP) on a narrow cliff pillar 42v away (>= SNIPER_MIN_DIST = 36)
    const enemies = engineFull.units.filter((u) => u.alive && u.teamIndex === team1);
    const bx = Math.floor(standX);
    const bz = Math.max(12, Math.floor(standZ) - 42);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let y = 1; y <= perchY; y++) {
          engineFull.grid.set(bx + dx, y, bz + dz, VoxelMaterial.ROCK);
        }
        for (let y = perchY + 1; y < engineFull.grid.sizeY; y++) {
          engineFull.grid.set(bx + dx, y, bz + dz, VoxelMaterial.AIR);
        }
      }
    }
    enemies[0].pos = { x: bx + 0.5, y: perchY + 1 + UNIT_COLLISION_RADIUS, z: bz + 0.5 };
    enemies[0].hp = 30;
    enemies[0].vel = { x: 0, y: 0, z: 0 };
    enemies[0].grounded = true;
    if (enemies[1]) {
      enemies[1].alive = false;
      enemies[1].hp = 0;
    }

    const ammo = engineFull.teams[team0].ammo;
    ammo.sniper = 2;
    ammo.bazooka = 0;
    ammo.grenade = 0;
    ammo.mortar = 0;
    ammo.shotgun = 0;
    ammo.smg = 0;
    ammo.airstrike = 0;
    ammo.homing = 0;
    engineFull.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    const plannerFull = new CpuPlanner();
    plannerFull.resetForTurn(engineFull);
    for (let i = 0; i < 300 && engineFull.phase !== 'TURN_END' && engineFull.phase !== 'MATCH_OVER'; i++) {
      if (engineFull.phase === 'ACTING') {
        const cmd = plannerFull.tick(engineFull);
        applyFortsCpuCommand(engineFull, cmd);
      } else {
        engineFull.step(IDLE_INPUT, FIXED_DT);
        engineFull.drainEvents();
      }
    }
    expect(enemies[0].alive).toBe(false);

    // Part 2: Critical < 40% HP Keep (+70 bonus -> 92.5) beats flat-ground Sniper kill (75)
    const engineLow = new MatchEngine(
      makeFortsCpuConfig({ seed: 'cpu-forts-critical-keep', fogOfWar: false }),
    );
    advanceToActing(engineLow);
    const t0 = engineLow.activeTeamIndex;
    const t1 = 1 - t0;
    expect(engineLow.fortActionBuild(`t${t0}_s1`, 'depot')).toBe(true);
    engineLow.drainEvents();

    const critKeep = engineLow.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === t1 && b.kind === 'keep',
    )!;
    const fortSysLow = (engineLow as unknown as {
      fortSystem: {
        onExplosion: (c: { x: number; y: number; z: number }, r: number, d: number, s: string, g: VoxelGrid) => void;
      };
    }).fortSystem;
    fortSysLow.onExplosion(
      { x: critKeep.bounds.minX, y: critKeep.bounds.minY + 3, z: critKeep.pos.z },
      4,
      230,
      'bazooka',
      engineLow.grid,
    );
    const critKeepAfterDmg = engineLow.forts!.buildings.find((b) => b.id === critKeep.id)!;
    expect(critKeepAfterDmg.hp / critKeepAfterDmg.maxHp).toBeLessThan(0.4);

    const activeLow = engineLow.getActiveUnit()!;
    const sx = Math.max(12, critKeep.bounds.minX - 24);
    const sz = critKeep.pos.z;
    const py = Math.max(engineLow.waterLevel + 4, critKeep.bounds.minY + 2);
    // Wide flat terrace around both active unit and low-HP enemy ball 40v north (>= SNIPER_MIN_DIST, no cliff bonus)
    for (let dz = -46; dz <= 6; dz++) {
      for (let dx = -8; dx <= 8; dx++) {
        const gx = Math.floor(sx) + dx;
        const gz = Math.floor(sz) + dz;
        if (gx < 2 || gx >= engineLow.grid.sizeX - 2 || gz < 2 || gz >= engineLow.grid.sizeZ - 2) continue;
        for (let y = 1; y <= py; y++) engineLow.grid.set(gx, y, gz, VoxelMaterial.ROCK);
        for (let y = py + 1; y < engineLow.grid.sizeY; y++) engineLow.grid.set(gx, y, gz, VoxelMaterial.AIR);
      }
    }
    activeLow.pos = { x: Math.floor(sx) + 0.5, y: py + 1 + UNIT_COLLISION_RADIUS, z: Math.floor(sz) + 0.5 };
    activeLow.vel = { x: 0, y: 0, z: 0 };
    activeLow.grounded = true;

    const enemiesLow = engineLow.units.filter((u) => u.alive && u.teamIndex === t1);
    enemiesLow[0].pos = { x: Math.floor(sx) + 0.5, y: py + 1 + UNIT_COLLISION_RADIUS, z: Math.floor(sz) - 40 + 0.5 };
    enemiesLow[0].hp = 30;
    enemiesLow[0].vel = { x: 0, y: 0, z: 0 };
    enemiesLow[0].grounded = true;
    if (enemiesLow[1]) {
      enemiesLow[1].alive = false;
      enemiesLow[1].hp = 0;
    }

    const ammoLow = engineLow.teams[t0].ammo;
    ammoLow.sniper = 2;
    ammoLow.bazooka = 0;
    ammoLow.grenade = 0;
    ammoLow.mortar = 0;
    ammoLow.shotgun = 0;
    ammoLow.smg = 0;
    ammoLow.airstrike = 0;
    ammoLow.homing = 0;

    const critHpBefore = critKeepAfterDmg.hp;
    const plannerLow = new CpuPlanner();
    plannerLow.resetForTurn(engineLow);
    for (let i = 0; i < 300 && engineLow.phase !== 'TURN_END' && engineLow.phase !== 'MATCH_OVER'; i++) {
      if (engineLow.phase === 'ACTING') {
        const cmd = plannerLow.tick(engineLow);
        applyFortsCpuCommand(engineLow, cmd);
      } else {
        engineLow.step(IDLE_INPUT, FIXED_DT);
        engineLow.drainEvents();
      }
    }

    // Critical < 40% HP Keep (+70 bonus -> 92.5) beats flat-ground Sniper kill (75)!
    expect(engineLow.forts!.buildings.find((b) => b.id === critKeep.id)!.hp).toBeLessThan(critHpBefore);
    expect(enemiesLow[0].alive).toBe(true);
  });

  it('suppresses building shots (ballistic, homing, and splash hitscan) that would harm allies, and protects own Keep from point-blank Dynamite', () => {
    // Part A: Ally perched right against an enemy Turret (only visible enemy building) —
    // CPU must NOT blast ally with Shotgun, Sniper, Homing, or Bazooka!
    const engineFf = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-ff-guard', fogOfWar: false }));
    advanceToActing(engineFf);
    const team0 = engineFf.activeTeamIndex;
    const team1 = 1 - team0;

    advanceTurnToTeam(engineFf, team1);
    expect(engineFf.fortActionBuild(`t${team1}_s1`, 'turret')).toBe(true);
    advanceTurnToTeam(engineFf, team0);
    expect(engineFf.fortActionBuild(`t${team0}_s1`, 'depot')).toBe(true);
    engineFf.drainEvents();

    const enemyTurret = engineFf.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === team1 && b.kind === 'turret',
    )!;
    const enemyKeepFf = engineFf.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === team1 && b.kind === 'keep',
    )!;
    // Isolate the enemy Turret as the sole attackable building target
    const ffFortSys = (engineFf as unknown as {
      fortSystem: { buildingMap: Map<string, { state: { alive: boolean } }> };
    }).fortSystem;
    ffFortSys.buildingMap.get(enemyKeepFf.id)!.state.alive = false;

    const active = engineFf.getActiveUnit()!;
    const ally = engineFf.units.find((u) => u.alive && u.teamIndex === team0 && u.id !== active.id)!;

    // Position active unit with direct sightline to the enemy Turret exterior face
    const standX = Math.max(12, enemyTurret.bounds.minX - 20);
    const standZ = enemyTurret.pos.z;
    const perchY = Math.max(engineFf.waterLevel + 4, enemyTurret.bounds.minY + 1);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let y = 1; y <= perchY; y++) {
          engineFf.grid.set(Math.floor(standX) + dx, y, Math.floor(standZ) + dz, VoxelMaterial.ROCK);
        }
        for (let y = perchY + 1; y < engineFf.grid.sizeY; y++) {
          engineFf.grid.set(Math.floor(standX) + dx, y, Math.floor(standZ) + dz, VoxelMaterial.AIR);
        }
      }
    }
    active.pos = { x: Math.floor(standX) + 0.5, y: perchY + 1 + UNIT_COLLISION_RADIUS, z: Math.floor(standZ) + 0.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;

    // Place ally directly on the Turret parapet (inside Shotgun, Sniper, Homing, and Bazooka splash!)
    const turretAim = computeBuildingExteriorAimPoint(enemyTurret, active.pos, engineFf.grid);
    ally.pos = { x: turretAim.x - 1.0, y: turretAim.y, z: turretAim.z };
    ally.vel = { x: 0, y: 0, z: 0 };
    ally.grounded = true;

    // Freeze enemy units so Turret is the only attackable target
    for (const eu of engineFf.units.filter((u) => u.teamIndex === team1)) {
      eu.frozen = true;
    }

    const ffAmmo = engineFf.teams[team0].ammo;
    for (const k of Object.keys(ffAmmo) as WeaponId[]) ffAmmo[k] = 0;
    ffAmmo.shotgun = 2;
    ffAmmo.sniper = 2;
    ffAmmo.homing = 2;
    engineFf.wind = { x: 0, z: 0, strength: 0, angle: 0 };

    const allyHpBefore = ally.hp;
    const plannerFf = new CpuPlanner();
    plannerFf.resetForTurn(engineFf);
    let skippedFf = false;
    for (let i = 0; i < 240 && engineFf.phase === 'ACTING'; i++) {
      const cmd = plannerFf.tick(engineFf);
      if (cmd.triggerSkip) skippedFf = true;
      applyFortsCpuCommand(engineFf, cmd);
    }
    expect(ally.hp).toBe(allyHpBefore);
    expect(skippedFf).toBe(true);

    // Sub-case A2: With explosive ballistic weapons (bazooka/mortar/grenade) and ally right on the Turret parapet,
    // siege bonuses are suppressed whenever selfOrAllyPenalty > 0, so CPU never harms the ally!
    advanceTurnToTeam(engineFf, team0);
    expect(engineFf.fortActionBuild(`t${team0}_s2`, 'turret')).toBe(true);
    engineFf.drainEvents();
    const activeA2 = engineFf.getActiveUnit()!;
    const allyA2 = engineFf.units.find((u) => u.alive && u.teamIndex === team0 && u.id !== activeA2.id)!;
    activeA2.pos = { x: Math.floor(standX) + 0.5, y: perchY + 1 + UNIT_COLLISION_RADIUS, z: Math.floor(standZ) + 0.5 };
    activeA2.vel = { x: 0, y: 0, z: 0 };
    activeA2.grounded = true;
    allyA2.pos = { x: turretAim.x - 1.0, y: turretAim.y, z: turretAim.z };
    allyA2.vel = { x: 0, y: 0, z: 0 };
    allyA2.grounded = true;
    const a2Ammo = engineFf.teams[team0].ammo;
    for (const k of Object.keys(a2Ammo) as WeaponId[]) a2Ammo[k] = 0;
    a2Ammo.bazooka = Infinity;
    a2Ammo.mortar = 2;
    a2Ammo.grenade = Infinity;

    const allyA2HpBefore = allyA2.hp;
    const plannerA2 = new CpuPlanner();
    plannerA2.resetForTurn(engineFf);
    for (let i = 0; i < 360 && engineFf.phase !== 'TURN_END' && engineFf.phase !== 'MATCH_OVER'; i++) {
      if (engineFf.phase === 'ACTING') {
        const cmd = plannerA2.tick(engineFf);
        applyFortsCpuCommand(engineFf, cmd);
      } else {
        engineFf.step(IDLE_INPUT, FIXED_DT);
        engineFf.drainEvents();
      }
    }
    expect(allyA2.hp).toBe(allyA2HpBefore);

    // Part B: Own-Keep Dynamite protection — enemy invader stands right next to CPU's own Keep
    const engineDyn = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-own-keep-dyn', fogOfWar: false }));
    advanceToActing(engineDyn);
    const dTeam0 = engineDyn.activeTeamIndex;
    const dTeam1 = 1 - dTeam0;
    expect(engineDyn.fortActionBuild(`t${dTeam0}_s1`, 'depot')).toBe(true);
    engineDyn.drainEvents();

    const ownKeep = engineDyn.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === dTeam0 && b.kind === 'keep',
    )!;
    const dActive = engineDyn.getActiveUnit()!;
    const invader = engineDyn.units.find((u) => u.alive && u.teamIndex === dTeam1)!;
    // Place active unit and invader right outside own Keep's wall (within Dynamite blast reach of own Keep)
    const wallX = ownKeep.bounds.maxX + 2;
    const wallZ = Math.floor(ownKeep.pos.z);
    const groundY = ownKeep.bounds.minY - 1;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = 0; dx <= 10; dx++) {
        for (let y = 1; y <= groundY; y++) {
          engineDyn.grid.set(wallX + dx, y, wallZ + dz, VoxelMaterial.ROCK);
        }
        for (let y = groundY + 1; y < engineDyn.grid.sizeY; y++) {
          engineDyn.grid.set(wallX + dx, y, wallZ + dz, VoxelMaterial.AIR);
        }
      }
    }
    dActive.pos = { x: wallX + 0.5, y: groundY + 1 + UNIT_COLLISION_RADIUS, z: wallZ + 0.5 };
    dActive.vel = { x: 0, y: 0, z: 0 };
    dActive.grounded = true;
    invader.pos = { x: wallX + 2.5, y: groundY + 1 + UNIT_COLLISION_RADIUS, z: wallZ + 0.5 };
    invader.vel = { x: 0, y: 0, z: 0 };
    invader.grounded = true;

    // Give ONLY Dynamite & Bat; Dynamite would hit own Keep (heavy penalty) so CPU must pick Bat instead!
    const dAmmo = engineDyn.teams[dTeam0].ammo;
    for (const k of Object.keys(dAmmo) as WeaponId[]) dAmmo[k] = 0;
    dAmmo.dynamite = 2;
    dAmmo.bat = Infinity;

    const ownKeepHpBefore = ownKeep.hp;
    const plannerDyn = new CpuPlanner();
    plannerDyn.resetForTurn(engineDyn);
    let firedWeapon: string | null = null;
    for (let i = 0; i < 240 && engineDyn.phase === 'ACTING'; i++) {
      const cmd = plannerDyn.tick(engineDyn);
      const evs = applyFortsCpuCommand(engineDyn, cmd);
      const fired = evs.find((e) => e.type === 'WEAPON_FIRED');
      if (fired && fired.type === 'WEAPON_FIRED') {
        firedWeapon = fired.weaponId;
        break;
      }
    }
    expect(firedWeapon).toBe('bat');
    expect(engineDyn.forts!.buildings.find((b) => b.id === ownKeep.id)!.hp).toBe(ownKeepHpBefore);
  });

  it('builds a Fort Bridge even when at FORT_BUILDING_CAP = 5, and falls through from 7x7 depot to 5x5 turret when outer pad rims are cratered', () => {
    // Part A: At FORT_BUILDING_CAP (5 normal buildings), CPU still builds a Fort Bridge on open bridgehead s5!
    const engineCap = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-bridge-at-cap', fogOfWar: false }));
    advanceToActing(engineCap);
    const teamIdx = engineCap.activeTeamIndex;

    // Build 4 home normal buildings + bridge on s5 -> build 5th normal building on center_0 -> demolish s5 bridge
    expect(engineCap.fortActionBuild(`t${teamIdx}_s1`, 'depot')).toBe(true);
    advanceTurnToTeam(engineCap, teamIdx);
    expect(engineCap.fortActionBuild(`t${teamIdx}_s2`, 'turret')).toBe(true);
    advanceTurnToTeam(engineCap, teamIdx);
    expect(engineCap.fortActionBuild(`t${teamIdx}_s3`, 'watchtower')).toBe(true);
    advanceTurnToTeam(engineCap, teamIdx);
    expect(engineCap.fortActionBuild(`t${teamIdx}_s4`, 'bunker')).toBe(true);
    advanceTurnToTeam(engineCap, teamIdx);
    expect(engineCap.fortActionBuild(`t${teamIdx}_s5`, 'bridge')).toBe(true);
    advanceTurnToTeam(engineCap, teamIdx);
    const centerSlot = engineCap.forts!.slots.find((s) => s.ownerTeamIndex === null)!;
    expect(engineCap.fortActionBuild(centerSlot.id, 'watchtower')).toBe(true);

    // Demolish the bridge on s5 and clear its ruinCooldown so s5 is open/connected while 5 normal buildings remain alive
    const bridgeBld = engineCap.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === teamIdx && b.kind === 'bridge',
    )!;
    const fortSysCap = (engineCap as unknown as {
      fortSystem: {
        onExplosion: (c: { x: number; y: number; z: number }, r: number, d: number, s: string, g: VoxelGrid) => void;
        slotMap: Map<string, { ruinCooldown: number }>;
      };
    }).fortSystem;
    fortSysCap.onExplosion(bridgeBld.pos, 4, 200, 'dynamite', engineCap.grid);
    fortSysCap.slotMap.get(`t${teamIdx}_s5`)!.ruinCooldown = 0;

    advanceTurnToTeam(engineCap, teamIdx);
    const aliveNormal = engineCap.forts!.buildings.filter(
      (b) => b.alive && b.teamIndex === teamIdx && b.kind !== 'keep' && b.kind !== 'bridge',
    );
    expect(aliveNormal.length).toBe(5);
    expect(engineCap.forts!.slots.find((s) => s.id === `t${teamIdx}_s5`)!.buildingId).toBeNull();

    const plannerCap = new CpuPlanner();
    const bridgeCmd = plannerCap.tick(engineCap);
    expect(bridgeCmd.fortAction).toEqual({
      action: 'build',
      slotId: `t${teamIdx}_s5`,
      building: 'bridge',
    });

    // Part B: Crater ONLY the outer 7x7 rim (|dx|===3) of s1 & s2 (>6v deep) so 7x7 depot fails support
    // while 5x5 turret (halfXZ=2) remains buildable -> CPU falls through from depot to turret!
    const engineFall = new MatchEngine(makeFortsCpuConfig({ seed: 'cpu-forts-pad-fallthrough', fogOfWar: false }));
    advanceToActing(engineFall);
    const fTeam = engineFall.activeTeamIndex;
    for (const sid of [`t${fTeam}_s1`, `t${fTeam}_s2`]) {
      const s = engineFall.forts!.slots.find((sl) => sl.id === sid)!;
      const cx = Math.floor(s.x);
      const cz = Math.floor(s.z);
      const topY = Math.floor(s.y) - 1;
      for (let y = Math.max(1, topY - 7); y <= topY; y++) {
        engineFall.grid.set(cx + 3, y, cz, VoxelMaterial.AIR);
      }
    }

    const plannerFall = new CpuPlanner();
    const fallCmd = plannerFall.tick(engineFall);
    expect(fallCmd.fortAction).toBeDefined();
    expect(fallCmd.fortAction!.action).toBe('build');
    if (fallCmd.fortAction!.action === 'build') {
      expect(fallCmd.fortAction!.building).toBe('turret');
    }
  });

  it('targets a visible enemy Keep with placement super strike (500KG) and respects horizontal column safety for Orbital Laser near friendly buildings', () => {
    // Part A: 500KG Bomb strikes visible enemy Keep when enemy balls are frozen
    const engineSuper = new MatchEngine(
      makeFortsCpuConfig({ seed: 'cpu-forts-super-keep', fogOfWar: false, superWeapons: 'sandbox' }),
    );
    advanceToActing(engineSuper);
    const team0 = engineSuper.activeTeamIndex;
    const team1 = 1 - team0;
    expect(engineSuper.fortActionBuild(`t${team0}_s1`, 'depot')).toBe(true);
    engineSuper.drainEvents();

    for (const eu of engineSuper.units.filter((u) => u.teamIndex === team1)) {
      eu.frozen = true;
    }
    const enemyKeep = engineSuper.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === team1 && b.kind === 'keep',
    )!;
    const sAmmo = engineSuper.teams[team0].ammo;
    for (const k of Object.keys(sAmmo) as WeaponId[]) sAmmo[k] = 0;
    sAmmo.bomb_500kg = 1;

    const plannerSuper = new CpuPlanner();
    plannerSuper.resetForTurn(engineSuper);
    let superTarget: { x: number; y: number; z: number } | null = null;
    for (let i = 0; i < 120 && engineSuper.phase === 'ACTING'; i++) {
      const cmd = plannerSuper.tick(engineSuper);
      if (cmd.triggerSuperStrike?.weaponId === 'bomb_500kg') {
        superTarget = cmd.triggerSuperStrike.target;
        break;
      }
      applyFortsCpuCommand(engineSuper, cmd);
    }
    expect(superTarget).not.toBeNull();
    expect(
      Math.hypot(superTarget!.x - enemyKeep.pos.x, superTarget!.z - enemyKeep.pos.z),
    ).toBeLessThan(12);

    // Part B: Orbital Laser horizontal column safety rejects hitting enemy perched vertically above own Keep!
    const engineLaser = new MatchEngine(
      makeFortsCpuConfig({ seed: 'cpu-forts-laser-horiz-safety', fogOfWar: false, superWeapons: 'sandbox' }),
    );
    advanceToActing(engineLaser);
    const lTeam0 = engineLaser.activeTeamIndex;
    const lTeam1 = 1 - lTeam0;
    expect(engineLaser.fortActionBuild(`t${lTeam0}_s1`, 'depot')).toBe(true);
    engineLaser.drainEvents();

    const ownKeep = engineLaser.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === lTeam0 && b.kind === 'keep',
    )!;
    const lActive = engineLaser.getActiveUnit()!;
    // Move own units far from own Keep so unit safety wouldn't reject on its own — ONLY own Keep horizontal column safety rejects!
    for (const ou of engineLaser.units.filter((u) => u.teamIndex === lTeam0)) {
      ou.pos = { x: ownKeep.pos.x + 25, y: ownKeep.bounds.minY + 2, z: ownKeep.pos.z };
      ou.vel = { x: 0, y: 0, z: 0 };
      ou.grounded = true;
    }
    // Build a high rock ledge 20v ABOVE own Keep (3D dist > laser reach, XZ dist = 0!) and perch enemy units on it
    const highY = Math.min(engineLaser.grid.sizeY - 6, ownKeep.bounds.maxY + 20);
    const kx = Math.floor(ownKeep.pos.x);
    const kz = Math.floor(ownKeep.pos.z);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        engineLaser.grid.set(kx + dx, highY, kz + dz, VoxelMaterial.ROCK);
      }
    }
    const lEnemies = engineLaser.units.filter((u) => u.teamIndex === lTeam1);
    lEnemies[0].pos = { x: kx + 0.5, y: highY + 1 + UNIT_COLLISION_RADIUS, z: kz + 0.5 };
    lEnemies[0].vel = { x: 0, y: 0, z: 0 };
    lEnemies[0].grounded = true;
    if (lEnemies[1]) {
      lEnemies[1].alive = false;
      lEnemies[1].hp = 0;
    }
    // Hide enemy Keep so only the enemy above own Keep is a candidate for orbital_laser
    const lEnemyKeep = engineLaser.forts!.buildings.find(
      (b) => b.alive && b.teamIndex === lTeam1 && b.kind === 'keep',
    )!;
    const lFortSys = (engineLaser as unknown as {
      fortSystem: { buildingMap: Map<string, { state: { alive: boolean } }> };
    }).fortSystem;
    lFortSys.buildingMap.get(lEnemyKeep.id)!.state.alive = false;

    const lAmmo = engineLaser.teams[lTeam0].ammo;
    for (const k of Object.keys(lAmmo) as WeaponId[]) lAmmo[k] = 0;
    lAmmo.orbital_laser = 1;
    void lActive;

    const plannerLaser = new CpuPlanner();
    plannerLaser.resetForTurn(engineLaser);
    let firedLaser = false;
    for (let i = 0; i < 120 && engineLaser.phase === 'ACTING'; i++) {
      const cmd = plannerLaser.tick(engineLaser);
      if (cmd.triggerSuperStrike?.weaponId === 'orbital_laser') {
        firedLaser = true;
        break;
      }
      applyFortsCpuCommand(engineLaser, cmd);
    }
    expect(firedLaser).toBe(false);
  });
});
