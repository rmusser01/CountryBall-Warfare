import { describe, expect, it, vi } from 'vitest';
import { CpuPlanner, cpuRolloutsPerTick, type CpuCommand } from '../../src/sim/ai/CpuPlanner';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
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
    // Position all units explicitly so enemy[0] is point-blank (2.2 voxels away)
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    ally.pos = { x: 28.5, y: 17 + UNIT_COLLISION_RADIUS, z: 30.5 };
    enemies[0].pos = { x: 52.7, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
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
    expect(enemy.hp).toBeLessThan(100);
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
    expect(enemies[0].hp).toBe(95 - Math.floor(95 / 2));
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
    expect(enemies[0].hp).toBeLessThan(100);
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
