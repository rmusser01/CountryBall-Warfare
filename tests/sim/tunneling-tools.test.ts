import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, it, expect } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function makeSolidHillGrid(): VoxelGrid {
  const grid = new VoxelGrid(128, 64, 128);
  for (let z = 20; z <= 108; z++) {
    for (let x = 20; x <= 108; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      const topY = x >= 66 && x <= 82 ? 28 : 16;
      for (let y = 1; y <= topY; y++) {
        grid.set(x, y, z, y === topY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeConfig(fogOfWar = false): MatchConfig {
  return {
    seed: 'tunnel-1',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar,
    teams: [
      { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      { name: 'Blue', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany'] },
    ],
  };
}

function advanceToActing(engine: MatchEngine): void {
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  engine.drainEvents();
}

describe('Tunneling & Mobility Tools', () => {
  it('Blowtorch carves an uphill tunnel at 32°, roasts nearby enemy on cooldown, and enters RETREAT', () => {
    const grid = makeSolidHillGrid();
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    active.pos = { x: 64.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    active.aimYaw = Math.PI / 2; // +X into the mountain wall at x=66..82
    active.aimPitch = (32 * Math.PI) / 180;

    enemy.pos = { x: 67.0, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    const enemyHpBefore = enemy.hp;

    engine.selectWeapon('blowtorch');
    // Edge-trigger ignition
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('blowtorch');

    // Weapon switching is locked while active tool is running
    engine.selectWeapon('bazooka');
    expect(engine.selectedWeapon).toBe('blowtorch');

    // Run 1.2s of tunneling
    for (let i = 0; i < 72; i++) {
      engine.step(IDLE, FIXED_DT);
    }

    expect(active.pos.x).toBeGreaterThan(68);
    expect(active.pos.y).toBeGreaterThan(17 + UNIT_COLLISION_RADIUS + 1.5);
    expect(grid.isSolid(68, Math.floor(active.pos.y), 64)).toBe(false);
    expect(effectiveHp(enemy)).toBeLessThan(enemyHpBefore);
    // Cooldown prevents insta-kill on every tick (should take 1-2 hits of 15, not 72 hits)
    expect(enemy.hp).toBeGreaterThanOrEqual(enemyHpBefore - 45);

    const events = engine.drainEvents();
    expect(events.some((e) => e.type === 'TOOL_TICK' && e.tool === 'blowtorch')).toBe(true);

    // Stop early via second edge-triggered Space press -> RETREAT
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('RETREAT');
  });

  it('Blowtorch climbs at up to 60° and the ball takes no damage sliding back down its shaft', () => {
    const grid = makeSolidHillGrid();
    for (let z = 20; z <= 108; z++) {
      for (let x = 66; x <= 108; x++) {
        for (let y = 1; y <= 50; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    active.aimYaw = Math.PI / 2;
    const hp = active.hp;

    engine.selectWeapon('blowtorch');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step({ ...IDLE, aimDeltaPitch: 10 }, FIXED_DT);
    expect(active.aimPitch).toBeCloseTo((60 * Math.PI) / 180, 6);

    let highest = active.pos.y;
    for (let i = 0; i < 480; i++) {
      engine.step(IDLE, FIXED_DT);
      highest = Math.max(highest, active.pos.y);
    }

    expect(engine.activeTool).toBeNull();
    expect(highest).toBeGreaterThan(17 + 12);
    expect(active.hp).toBe(hp);
  });

  // Plateau top y=16; from x=56 the ground is `drop` blocks lower, up to a rock wall `gap` blocks on.
  function torchOffLedge(drop: number, pitch = 0, gap = 6) {
    const grid = makeSolidHillGrid();
    for (let x = 56; x < 56 + gap; x++) {
      for (let z = 56; z <= 72; z++) {
        for (let y = 17 - drop; y <= 28; y++) grid.set(x, y, z, VoxelMaterial.AIR);
      }
    }
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);
    const active = engine.getActiveUnit()!;
    active.pos = { x: 54.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    active.aimYaw = Math.PI / 2; // +X
    active.aimPitch = pitch;
    engine.selectWeapon('blowtorch');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    return { engine, grid, active };
  }

  it('Blowtorch keeps burning after breaking into open air, until its fuel is used', () => {
    const { engine, grid, active } = torchOffLedge(5);
    let burning = 1;
    let lowest = active.pos.y;
    while (engine.activeTool !== null && burning < 600) {
      engine.step(IDLE, FIXED_DT);
      lowest = Math.min(lowest, active.pos.y);
      burning++;
    }
    expect(burning * FIXED_DT).toBeCloseTo(2.6, 1);
    expect(lowest).toBeLessThan(16); // it fell off the ledge rather than floating across
    expect(active.pos.x).toBeGreaterThan(62); // and tunnelled on into the far wall
    expect(grid.isSolid(62.5, lowest, 64.5)).toBe(false);
  });

  it('Blowtorch ends early when the ball is hurt by a long fall', () => {
    const { engine, active } = torchOffLedge(16, 0, 20); // wide enough to reach the bottom before the wall
    const hp = effectiveHp(active);
    let steps = 1;
    while (engine.activeTool !== null && steps < 600) {
      engine.step(IDLE, FIXED_DT);
      steps++;
    }
    expect(effectiveHp(active)).toBeLessThan(hp);
    expect(steps * FIXED_DT).toBeLessThan(2.6);
    expect(engine.phase).toBe('RESOLVING');
  });

  it('Blowtorch: a turn timer running out in mid-air waits for the landing', () => {
    const { engine, active } = torchOffLedge(5);
    for (let i = 0; i < 600 && active.grounded; i++) engine.step(IDLE, FIXED_DT);
    expect(active.grounded).toBe(false);
    expect(engine.activeTool).not.toBeNull();
    engine.turnTimer = FIXED_DT / 2;
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    for (let i = 0; i < 600 && engine.phase === 'RESOLVING'; i++) engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('TURN_END');
    expect(active.grounded).toBe(true);
  });

  it('Blowtorch aimed into the sky does not lift the ball off the ground', () => {
    const { engine, active } = torchOffLedge(5, Math.PI / 3);
    let highest = active.pos.y;
    for (let i = 0; i < 40; i++) {
      engine.step(IDLE, FIXED_DT);
      highest = Math.max(highest, active.pos.y);
    }
    expect(highest).toBeLessThan(17 + UNIT_COLLISION_RADIUS + 0.5);
  });

  it('Blowtorch [A/D] steers consistently relative to heading across all compass directions', () => {
    const headings = [
      { label: 'North (0)', yaw: 0 },
      { label: 'East (+π/2)', yaw: Math.PI / 2 },
      { label: 'South (π)', yaw: Math.PI },
      { label: 'West (-π/2)', yaw: -Math.PI / 2 },
    ];
    const wrapSignedDelta = (to: number, from: number): number => {
      let d = to - from;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return d;
    };

    const runSteer = (startYaw: number, rightInput: 1 | -1): number => {
      const grid = makeSolidHillGrid();
      const engine = new MatchEngine(makeConfig(), grid);
      advanceToActing(engine);

      const active = engine.getActiveUnit()!;
      active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 50.5 };
      active.vel = { x: 0, y: 0, z: 0 };
      active.grounded = true;
      active.aimYaw = startYaw;
      active.yaw = startYaw;
      active.aimPitch = 0;

      engine.selectWeapon('blowtorch');
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
      expect(engine.activeTool?.kind).toBe('blowtorch');

      const steps = 10;
      for (let i = 0; i < steps; i++) {
        // Mirror PlayerControls.buildInput camera-relative lateral input: right = (-cos(yaw), sin(yaw))
        const moveX = -Math.cos(active.aimYaw) * rightInput;
        const moveZ = Math.sin(active.aimYaw) * rightInput;
        engine.step({ ...IDLE, moveX, moveZ }, FIXED_DT);
      }

      expect(engine.activeTool?.kind).toBe('blowtorch');
      return wrapSignedDelta(active.aimYaw, startYaw);
    };

    const dDeltas = headings.map((h) => runSteer(h.yaw, 1));
    const aDeltas = headings.map((h) => runSteer(h.yaw, -1));

    // [D] turns clockwise (decreasing aimYaw) equally at all headings
    for (const delta of dDeltas) {
      expect(delta).toBeLessThan(0);
      expect(delta).toBeCloseTo(dDeltas[0], 5);
    }

    // [A] turns counterclockwise (increasing aimYaw) equally at all headings
    for (const delta of aDeltas) {
      expect(delta).toBeGreaterThan(0);
      expect(delta).toBeCloseTo(aDeltas[0], 5);
    }

    // Left and right turn magnitudes are equal and opposite
    expect(aDeltas[0]).toBeCloseTo(-dDeltas[0], 5);
  });

  it('Pneumatic Drill bores straight down with zero fall damage and stops safely before water', () => {
    const grid = makeSolidHillGrid();
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 50.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    const hpBefore = active.hp;

    engine.selectWeapon('drill');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('drill');

    for (let i = 0; i < 180 && engine.activeTool !== null; i++) {
      engine.step(IDLE, FIXED_DT);
    }

    expect(active.pos.y).toBeLessThan(14);
    expect(active.pos.y).toBeGreaterThanOrEqual(engine.waterLevel + 1.3);
    expect(active.hp).toBe(hpBefore); // zero phantom fall damage
    expect(engine.phase).toBe('RETREAT');

    // Survive the entire RETREAT phase dry without drowning
    for (let i = 0; i < 160 && engine.phase === 'RETREAT'; i++) {
      engine.step(IDLE, FIXED_DT);
    }
    expect(active.alive).toBe(true);
    expect(active.hp).toBe(hpBefore);
  });

  it('Pneumatic Drill stops safely at bedrock and supports early stop on second fire press', () => {
    const grid = makeSolidHillGrid();
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 50.5, y: 8.5, z: 50.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    engine.waterLevel = 0.0;

    engine.selectWeapon('drill');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('drill');

    for (let i = 0; i < 120 && engine.activeTool !== null; i++) {
      engine.step(IDLE, FIXED_DT);
    }
    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('RETREAT');
    expect(active.pos.y).toBeCloseTo(1 + UNIT_COLLISION_RADIUS, 2);

    // Early stop test on a fresh match
    const engine2 = new MatchEngine(makeConfig(), makeSolidHillGrid());
    advanceToActing(engine2);
    const active2 = engine2.getActiveUnit()!;
    active2.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 50.5 };
    engine2.selectWeapon('drill');
    engine2.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    for (let i = 0; i < 15; i++) {
      engine2.step(IDLE, FIXED_DT);
    }
    expect(engine2.activeTool?.kind).toBe('drill');
    engine2.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine2.activeTool).toBeNull();
    expect(engine2.phase).toBe('RETREAT');
  });

  it('Pneumatic Drill stops safely into RESOLVING on open-air arch breakout and supports early stop', () => {
    const grid = makeSolidHillGrid();
    // Create a hollow cave beneath y=15 at (50, z=50)
    for (let x = 46; x <= 54; x++) {
      for (let z = 46; z <= 54; z++) {
        for (let y = 8; y <= 14; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }

    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 50.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;

    engine.selectWeapon('drill');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('drill');

    for (let i = 0; i < 120 && engine.activeTool !== null; i++) {
      engine.step(IDLE, FIXED_DT);
    }

    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('RESOLVING');
    expect(active.grounded).toBe(false);
  });

  it('Jetpack thrusts upward, allows soft landings, and detaches back to ACTING so another weapon can fire', () => {
    const grid = makeSolidHillGrid();
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 50.5 };
    active.grounded = true;
    const startY = active.pos.y;

    engine.selectWeapon('jetpack');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('jetpack');

    // Thrust upward + steer forward for 0.8s
    for (let i = 0; i < 48; i++) {
      engine.step({ ...IDLE, fireHeld: true, moveX: 1 }, FIXED_DT);
    }
    expect(active.pos.y).toBeGreaterThan(startY + 4);
    expect(active.pos.x).toBeGreaterThan(52);

    // Detach via detachJetpack() while Space still held -> remains ACTING and suppresses accidental fire
    expect(engine.detachJetpack()).toBe(true);
    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('ACTING');
    expect(engine.jetpackUsedThisTurn).toBe(true);

    // Keeping Space held after detach does not immediately charge/fire bazooka
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.isCharging).toBe(false);

    // Cannot select or ignite a second jetpack on the same turn
    engine.selectWeapon('jetpack');
    expect(engine.selectedWeapon).toBe('bazooka');
    engine.step(IDLE, FIXED_DT);
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool).toBeNull();

    // Can now switch to bazooka and still act on the same turn
    engine.selectWeapon('bazooka');
    expect(engine.selectedWeapon).toBe('bazooka');
  });

  it('Jetpack auto-detaches back to ACTING when fuel runs out and supports soft-landing protection', () => {
    const grid = makeSolidHillGrid();
    const engine = new MatchEngine(makeConfig(), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 50.5, y: 17 + UNIT_COLLISION_RADIUS, z: 50.5 };
    active.vel = { x: 0, y: 0, z: 0 };
    active.grounded = true;
    const hpBefore = active.hp;

    engine.selectWeapon('jetpack');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('jetpack');

    // Climb > 11 voxels high using jump key thrust, then descend gently using intermittent bursts
    for (let i = 0; i < 90; i++) {
      engine.step({ ...IDLE, jump: true }, FIXED_DT);
    }
    expect(active.pos.y).toBeGreaterThan(28);

    // Freefall briefly then brake well before impact so vel.y >= -4 on touchdown (soft-landing protection)
    for (let i = 0; i < 300 && !active.grounded && engine.activeTool !== null; i++) {
      const shouldBurst = active.pos.y < 29 && active.vel.y < -2.5;
      engine.step({ ...IDLE, fireHeld: shouldBurst }, FIXED_DT);
    }
    expect(active.grounded).toBe(true);
    expect(active.hp).toBe(hpBefore);

    // Burn remaining fuel to 0 -> auto-detaches to ACTING
    for (let i = 0; i < 360 && engine.activeTool !== null; i++) {
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    }
    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('ACTING');
  });

  it('Teleport validates top-face cave floors without snapping to the roof and respects Fog of War', () => {
    const grid = makeSolidHillGrid();
    // Carve an interior cave room inside the hill at y=12..16 under roof y=17..28
    for (let x = 70; x <= 78; x++) {
      for (let z = 60; z <= 68; z++) {
        for (let y = 12; y <= 16; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }

    const engine = new MatchEngine(makeConfig(true), grid);
    advanceToActing(engine);

    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    engine.selectWeapon('teleport');

    // Valid cave floor hit (normal.y === 1, floor solid at y=11, y=12..14 AIR, inside fog radius)
    const caveCheck = engine.validateTeleportTarget(
      { x: 74.5, y: 12.0, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      active.teamIndex,
    );
    expect(caveCheck.valid).toBe(true);
    expect(caveCheck.landingPos.y).toBeCloseTo(12 + UNIT_COLLISION_RADIUS, 2);

    // Side wall hit (normal.y === 0) must be invalid
    const wallCheck = engine.validateTeleportTarget(
      { x: 70.0, y: 14.0, z: 64.5 },
      { x: 1, y: 0, z: 0 },
      active.teamIndex,
    );
    expect(wallCheck.valid).toBe(false);

    // Unexplored distant ground must be invalid under Fog of War
    const fogCheck = engine.validateTeleportTarget(
      { x: 25.5, y: 17.0, z: 25.5 },
      { x: 0, y: 1, z: 0 },
      active.teamIndex,
    );
    expect(fogCheck.valid).toBe(false);

    // Low ceiling (only 2 AIR voxels above floor) must be invalid
    grid.set(72, 14, 64, VoxelMaterial.ROCK);
    const lowCeilCheck = engine.validateTeleportTarget(
      { x: 72.5, y: 12.0, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      active.teamIndex,
    );
    expect(lowCeilCheck.valid).toBe(false);

    // Submerged floor (below waterLevel + 0.5) must be invalid
    const waterCheck = engine.validateTeleportTarget(
      { x: 74.5, y: engine.waterLevel, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      active.teamIndex,
    );
    expect(waterCheck.valid).toBe(false);

    // Floating mid-air point (no solid voxel at gy - 1) must be invalid
    const airFloorCheck = engine.validateTeleportTarget(
      { x: 74.5, y: 14.0, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      active.teamIndex,
    );
    expect(airFloorCheck.valid).toBe(false);

    // Executing valid cave teleport moves ball inside cave, emits TELEPORT event, and enters TURN_END
    const ammoBefore = engine.teams[active.teamIndex].ammo.teleport;
    expect(engine.executeTeleport({ x: 74.5, y: 12.0, z: 64.5 }, { x: 0, y: 1, z: 0 })).toBe(true);
    expect(active.pos.y).toBeCloseTo(12 + UNIT_COLLISION_RADIUS, 2);
    expect(engine.teams[active.teamIndex].ammo.teleport).toBe(ammoBefore - 1);
    expect(engine.phase).toBe('TURN_END');

    const events = engine.drainEvents();
    expect(events.some((e) => e.type === 'TELEPORT' && e.unitId === active.id)).toBe(true);
  });
});
