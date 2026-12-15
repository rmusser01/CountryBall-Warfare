import { describe, expect, it } from 'vitest';
import { CpuPlanner, type CpuCommand } from '../../src/sim/ai/CpuPlanner';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type CpuDifficulty,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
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
    preset: 'archipelago',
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
  if (cmd.triggerAirstrike) {
    engine.fireAirstrike(cmd.triggerAirstrike.target, cmd.triggerAirstrike.sweepYaw);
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
      let firedOrSkipped = false;
      const maxTicks = Math.ceil(12 / FIXED_DT);

      for (let i = 0; i < maxTicks; i++) {
        if (engine.phase === 'TURN_END' || engine.phase === 'MATCH_OVER') {
          break;
        }
        const wasThinking = planner.isThinking();
        const cmd = planner.tick(engine);
        if (wasThinking) thinkTicks++;

        const events = applyCpuCommand(engine, cmd);
        if (events.some((e) => e.type === 'WEAPON_FIRED') || cmd.triggerSkip) {
          firedOrSkipped = true;
        }
      }

      expect(thinkTicks).toBeLessThanOrEqual(25);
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
    engine.teams[engine.activeTeamIndex].ammo.airstrike = 0; // force Homing over Airstrike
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
