import { describe, expect, it } from 'vitest';
import { FOG_UNEXPLORED, FOG_VISIBLE } from '../../src/sim/game/FogOfWar';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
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

function makeFlatGrid(sizeX = 128, sizeY = 64, sizeZ = 128, surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  for (let z = 8; z < sizeZ - 8; z++) {
    for (let x = 8; x < sizeX - 8; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y <= surfaceY; y++) {
        grid.set(x, y, z, y === surfaceY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'wave2-critters-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    teams: [
      {
        name: 'Red',
        color: TEAM_COLORS[0],
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['poland'],
      },
      {
        name: 'Blue',
        color: TEAM_COLORS[1],
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['germany'],
      },
    ],
    ...overrides,
  };
}

function setupArena(
  overrides: Partial<MatchConfig> = {},
  grid: VoxelGrid = makeFlatGrid(),
): { engine: MatchEngine; grid: VoxelGrid } {
  const engine = new MatchEngine(makeConfig(overrides), grid);
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.id !== active.id)!;
  active.pos = { x: 30.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
  active.vel = { x: 0, y: 0, z: 0 };
  active.grounded = true;
  active.settled = true;
  active.aimYaw = Math.PI / 2; // facing +X
  active.yaw = Math.PI / 2;
  active.aimPitch = 0;

  enemy.pos = { x: 80.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
  enemy.vel = { x: 0, y: 0, z: 0 };
  enemy.grounded = true;
  enemy.settled = true;

  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0, engine.activeCritters);
  engine.drainEvents();
  return { engine, grid };
}

function stepTicks(engine: MatchEngine, ticks: number, input: PlayerInput = IDLE): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    engine.step(input, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}

describe('Wave 2 Critters MatchEngine Integration', () => {
  it('Woolly Ram enters critter_control, pauses turnTimer, ignores held Space, and detonates on rising-edge Space', () => {
    const { engine } = setupArena();
    const active = engine.getActiveUnit()!;
    const team = engine.teams[active.teamIndex];
    const ammoBefore = team.ammo.ram;
    const startPos = { ...active.pos };

    engine.selectWeapon('ram');
    const launchEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });

    expect(team.ammo.ram).toBe(ammoBefore - 1);
    expect(engine.stats.shotsFired).toBe(1);
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTool?.kind).toBe('critter_control');
    if (engine.activeTool?.kind === 'critter_control') {
      expect(engine.activeTool.critterKind).toBe('ram');
    }
    expect(engine.activeCritters).toHaveLength(1);
    expect(engine.getControlledCritter()?.kind).toBe('ram');
    expect(engine.getCritterFocusPoint()).toEqual(engine.getControlledCritter()!.pos);
    expect(launchEvents.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'ram')).toBe(true);
    expect(launchEvents.some((e) => e.type === 'CRITTER_LAUNCH' && e.kind === 'ram')).toBe(true);

    const timerAtLaunch = engine.turnTimer;

    // Hold Space continuously for 0.6s while attempting to move thrower — must NOT detonate or move thrower or drain turnTimer
    const holdEvents = stepTicks(engine, 36, {
      ...IDLE,
      moveX: 1,
      jump: true,
      fireHeld: true,
    });

    expect(engine.turnTimer).toBeCloseTo(timerAtLaunch, 5);
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTool?.kind).toBe('critter_control');
    expect(engine.getControlledCritter()).not.toBeNull();
    expect(engine.getControlledCritter()!.age).toBeGreaterThanOrEqual(0.5);
    expect(active.pos.x).toBeCloseTo(startPos.x, 4);
    expect(holdEvents.some((e) => e.type === 'EXPLOSION')).toBe(false);
    expect(holdEvents.some((e) => e.type === 'CRITTER_HOP' && e.kind === 'ram')).toBe(true);

    // Release Space for 1 tick, then press Space (rising edge) -> detonate with R=6.5, 75 maxDamage
    stepTicks(engine, 1, IDLE);
    const detonateEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });

    const blast = detonateEvents.find((e) => e.type === 'EXPLOSION');
    expect(blast).toBeDefined();
    if (blast && blast.type === 'EXPLOSION') {
      expect(blast.radius).toBe(6.5);
      expect(blast.maxDamage).toBe(75);
    }
    expect(engine.activeTool).toBeNull();
    expect(engine.activeCritters).toHaveLength(0);
    expect(engine.getControlledCritter()).toBeNull();
    expect(engine.phase).toBe('RESOLVING');
  });

  it('Winged Hussar unfolds wings on rising-edge Space, steers in flight, scouts 16v Fog of War, and detonates on rising-edge Space', () => {
    // pinned where the arena puts them, so neither ball's first spot has already seen the target
    const { engine } = setupArena({
      fogOfWar: true,
      fogVisionRadius: 20,
      customSpawns: [
        { id: 'spawn_1', x: 30.5, y: 17, z: 64.5, teamIndex: 0 },
        { id: 'spawn_2', x: 80.5, y: 17, z: 64.5, teamIndex: 1 },
      ],
    });
    const active = engine.getActiveUnit()!;

    // Pick a cell far along +X that is initially UNEXPLORED by team 0
    const scoutTargetX = 68;
    const scoutTargetZ = 64;
    expect(engine.fog.getCellState(active.teamIndex, scoutTargetX, scoutTargetZ)).toBe(FOG_UNEXPLORED);

    engine.selectWeapon('hussar');
    stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    expect(engine.activeTool?.kind).toBe('critter_control');
    expect(engine.getControlledCritter()?.kind).toBe('hussar');
    expect(engine.getControlledCritter()?.flying).toBe(false);

    const timerAtLaunch = engine.turnTimer;

    // Release Space and let Hussar hop past 0.25s action grace
    stepTicks(engine, 20, IDLE);
    expect(engine.turnTimer).toBeCloseTo(timerAtLaunch, 5);
    expect(engine.getControlledCritter()?.flying).toBe(false);

    // Rising-edge Space -> deploys wings and enters flight
    const deployEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    expect(deployEvents.some((e) => e.type === 'CRITTER_WING_DEPLOY')).toBe(true);
    const hussar = engine.getControlledCritter()!;
    expect(hussar).not.toBeNull();
    expect(hussar.flying).toBe(true);

    // Hold Space continuously while steering yaw and pitch — must NOT detonate while held, and must steer + scout fog
    const yawBefore = hussar.yaw;
    const pitchBefore = hussar.pitch;
    stepTicks(engine, 1, {
      ...IDLE,
      fireHeld: true,
      aimDeltaYaw: 0.12,
      aimDeltaPitch: -0.25,
    });
    expect(hussar.yaw).toBeCloseTo(yawBefore + 0.12, 4);
    expect(hussar.pitch).toBeCloseTo(pitchBefore - 0.25, 4);

    // Straighten heading toward +X and fly toward the unexplored region
    stepTicks(engine, 1, {
      ...IDLE,
      fireHeld: true,
      aimDeltaYaw: -0.12,
      aimDeltaPitch: 0,
    });
    const flightEvents = stepTicks(engine, 80, { ...IDLE, fireHeld: true });
    expect(flightEvents.some((e) => e.type === 'EXPLOSION')).toBe(false);
    expect(engine.getControlledCritter()?.flying).toBe(true);
    expect(engine.getControlledCritter()!.pos.x).toBeGreaterThan(53);

    // Fog of War should now reveal cells around the flying Hussar (16v radius)
    expect(engine.fog.getCellState(active.teamIndex, scoutTargetX, scoutTargetZ)).toBe(FOG_VISIBLE);

    // Release Space and press again (rising edge) -> detonates mid-flight (R=7.0, 80 maxDamage) and enters RESOLVING
    stepTicks(engine, 1, IDLE);
    const blastEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    const blast = blastEvents.find((e) => e.type === 'EXPLOSION');
    expect(blast).toBeDefined();
    if (blast && blast.type === 'EXPLOSION') {
      expect(blast.radius).toBe(7.0);
      expect(blast.maxDamage).toBe(80);
    }
    expect(engine.activeTool).toBeNull();
    expect(engine.activeCritters).toHaveLength(0);
    expect(engine.phase).toBe('RESOLVING');
  });

  it('Winged Hussar detonates on terrain impact in flight and enters RESOLVING', () => {
    const { engine } = setupArena();
    engine.selectWeapon('hussar');
    stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    stepTicks(engine, 20, IDLE);
    // Deploy wings
    stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    // Pitch sharply downward into ground
    // The turn now ends soon after the blast, so look for it tick by tick.
    let blasted = false;
    for (let i = 0; i < 90 && !blasted; i++) {
      blasted = stepTicks(engine, 1, { ...IDLE, aimDeltaPitch: -0.15 }).some((e) => e.type === 'EXPLOSION' && e.radius === 7.0);
    }
    expect(blasted).toBe(true);
    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('RESOLVING');
  });

  it('Babushka Walker enters RESOLVING immediately, shuffles forward, and detonates on enemy contact', () => {
    const { engine } = setupArena();
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    const team = engine.teams[active.teamIndex];
    const ammoBefore = team.ammo.babushka;

    // Place enemy 8 voxels ahead of active unit
    enemy.pos = { x: active.pos.x + 8, y: active.pos.y, z: active.pos.z };

    engine.selectWeapon('babushka');
    const launchEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });

    expect(team.ammo.babushka).toBe(ammoBefore - 1);
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.activeTool).toBeNull();
    expect(launchEvents.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'babushka')).toBe(
      true,
    );
    expect(launchEvents.some((e) => e.type === 'CRITTER_LAUNCH' && e.kind === 'babushka')).toBe(
      true,
    );

    const resolveEvents = stepTicks(engine, 180, IDLE);
    const blast = resolveEvents.find((e) => e.type === 'EXPLOSION');
    expect(blast).toBeDefined();
    if (blast && blast.type === 'EXPLOSION') {
      expect(blast.radius).toBe(6.0);
      expect(blast.maxDamage).toBe(70);
    }
    expect(enemy.hp).toBeLessThan(100);
  });

  it('Babushka Walker detonates after 5.5s fuse when no enemy is contacted', () => {
    const { engine } = setupArena();
    engine.selectWeapon('babushka');
    stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    expect(engine.phase).toBe('RESOLVING');

    // Step 4.5s — should still be shuffling
    const earlyEvents = stepTicks(engine, 270, IDLE);
    expect(earlyEvents.some((e) => e.type === 'EXPLOSION')).toBe(false);
    expect(engine.activeCritters).toHaveLength(1);

    // Step another 1.5s — fuse (5.5s) expires and detonates
    const lateEvents = stepTicks(engine, 90, IDLE);
    const blast = lateEvents.find((e) => e.type === 'EXPLOSION');
    expect(blast).toBeDefined();
    if (blast && blast.type === 'EXPLOSION') {
      expect(blast.radius).toBe(6.0);
      expect(blast.maxDamage).toBe(70);
    }
  });

  it('Bison Stampede spawns 3 staggered bison, holds RESOLVING until all 3 finish, and detonates on wall hit', () => {
    const grid = makeFlatGrid();
    // Build a tall steep rock wall at x = 52 across the bison path
    for (let z = 56; z <= 72; z++) {
      for (let y = 17; y <= 26; y++) {
        for (let x = 52; x <= 56; x++) {
          grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
    }

    const { engine } = setupArena({}, grid);
    const active = engine.getActiveUnit()!;
    const team = engine.teams[active.teamIndex];
    const ammoBefore = team.ammo.bison;

    engine.selectWeapon('bison');
    const allEvents: SimEvent[] = [];
    allEvents.push(...stepTicks(engine, 1, { ...IDLE, fireHeld: true }));

    expect(team.ammo.bison).toBe(ammoBefore - 1);
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.activeTool).toBeNull();

    // Step through stagger spawns (0.55s and 1.10s) and wall impacts
    let leftResolvingEarly = false;
    for (let t = 0; t < 360; t++) {
      engine.step(IDLE, FIXED_DT);
      const evs = engine.drainEvents();
      allEvents.push(...evs);
      if (engine.phase !== 'RESOLVING') {
        if (engine.activeCritters.length > 0) {
          leftResolvingEarly = true;
        }
        break;
      }
    }

    expect(leftResolvingEarly).toBe(false);
    const launches = allEvents.filter((e) => e.type === 'CRITTER_LAUNCH' && e.kind === 'bison');
    const blasts = allEvents.filter((e) => e.type === 'EXPLOSION' && e.radius === 4.5);
    expect(launches).toHaveLength(3);
    expect(blasts).toHaveLength(3);
    expect(engine.activeCritters).toHaveLength(0);
    expect(engine.phase).toBe('TURN_END');
  });

  it('Carrier Falcon requires homingTarget lock, clears target on launch, climbs over tall wall, and explodes near target', () => {
    const grid = makeFlatGrid();
    // Build a tall blocking wall at x = 54..58 between thrower (x=30.5) and enemy (x=80.5)
    for (let z = 52; z <= 76; z++) {
      for (let y = 17; y <= 30; y++) {
        for (let x = 54; x <= 58; x++) {
          grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
    }

    const { engine } = setupArena({}, grid);
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    const team = engine.teams[active.teamIndex];
    const ammoBefore = team.ammo.falcon;

    // setHomingTarget rejects when bazooka is selected
    expect(engine.setHomingTarget({ ...enemy.pos })).toBe(false);
    expect(engine.homingTarget).toBeNull();

    // Select falcon — firing without lock must NOT spend ammo, emit events, or end turn
    engine.selectWeapon('falcon');
    const unlockedEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    expect(unlockedEvents).toHaveLength(0);
    expect(team.ammo.falcon).toBe(ammoBefore);
    expect(engine.stats.shotsFired).toBe(0);
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeCritters).toHaveLength(0);

    // Release Space, reject out-of-bounds target, then lock valid enemy target
    stepTicks(engine, 1, IDLE);
    expect(engine.setHomingTarget({ x: -5, y: 20, z: 64 })).toBe(false);
    expect(engine.setHomingTarget({ ...enemy.pos })).toBe(true);
    expect(engine.homingTarget).toEqual(enemy.pos);

    // Launch Falcon on rising-edge Space
    const launchEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    expect(engine.homingTarget).toBeNull();
    expect(team.ammo.falcon).toBe(ammoBefore - 1);
    expect(engine.stats.shotsFired).toBe(1);
    expect(engine.phase).toBe('RESOLVING');
    expect(launchEvents.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'falcon')).toBe(
      true,
    );
    expect(launchEvents.some((e) => e.type === 'CRITTER_LAUNCH' && e.kind === 'falcon')).toBe(true);

    let maxFalconY = 0;
    let blastNearEnemy = false;
    for (let t = 0; t < 480 && engine.phase === 'RESOLVING'; t++) {
      engine.step(IDLE, FIXED_DT);
      const falcon = engine.activeCritters.find((c) => c.kind === 'falcon');
      if (falcon && falcon.pos.y > maxFalconY) {
        maxFalconY = falcon.pos.y;
      }
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'EXPLOSION' && ev.radius === 5.0) {
          const d = Math.hypot(ev.pos.x - enemy.pos.x, ev.pos.z - enemy.pos.z);
          if (d < 5.0) {
            blastNearEnemy = true;
          }
        }
      }
    }

    expect(maxFalconY).toBeGreaterThan(31); // Climbed cleanly over the y=30 wall
    expect(blastNearEnemy).toBe(true);
    expect(enemy.hp).toBeLessThan(100);
  });

  it('RESOLVING_SAFETY_TIMEOUT clears active critters cleanly without hanging', () => {
    const { engine } = setupArena();
    engine.selectWeapon('babushka');
    stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.activeCritters).toHaveLength(1);

    // Artificially extend critter fuse past RESOLVING_SAFETY_TIMEOUT (15s) to simulate a stuck critter
    engine.activeCritters[0].fuse = 30.0;

    // Step 15.5 seconds — safety timeout must clear critters and finish RESOLVING cleanly
    stepTicks(engine, Math.ceil(15.5 / FIXED_DT), IDLE);

    expect(engine.activeCritters).toHaveLength(0);
    expect(engine.phase).not.toBe('RESOLVING');
  });

  it('Active critters trigger armed mines (MINE_TRIGGERED) and emit SPLASH when drowning in water', () => {
    // Narrow island slab ending at x = 37 so a critter heading +X triggers a mine then walks off into water
    const grid = new VoxelGrid(96, 48, 96);
    for (let z = 36; z <= 60; z++) {
      for (let x = 20; x <= 37; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 16; y++) {
          grid.set(x, y, z, y === 16 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
        }
      }
    }

    const { engine } = setupArena({}, grid);
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    active.pos = { x: 26.5, y: 17 + UNIT_COLLISION_RADIUS, z: 48.5 };
    active.aimYaw = Math.PI / 2;
    enemy.pos = { x: 22.5, y: 17 + UNIT_COLLISION_RADIUS, z: 48.5 };

    // Place an armed mine ahead of the active unit
    engine.mines.push({
      id: 'mine_test_1',
      ownerId: enemy.id,
      pos: { x: 31.5, y: 17.55, z: 48.5 },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: false,
      fuseTimer: 1.5,
      grounded: true,
    });

    engine.selectWeapon('babushka');
    const events = [
      ...stepTicks(engine, 1, { ...IDLE, fireHeld: true }),
      ...stepTicks(engine, 240, IDLE),
    ];

    expect(events.some((e) => e.type === 'MINE_TRIGGERED' && e.mineId === 'mine_test_1')).toBe(
      true,
    );
    expect(events.some((e) => e.type === 'SPLASH')).toBe(true);
    expect(engine.activeCritters).toHaveLength(0);
  });

  it('skipTurn() during critter_control is ignored so live critters are never orphaned, and dead thrower enters RESOLVING', () => {
    const { engine } = setupArena();
    const active = engine.getActiveUnit()!;

    engine.selectWeapon('ram');
    stepTicks(engine, 1, { ...IDLE, fireHeld: true });
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTool?.kind).toBe('critter_control');
    expect(engine.activeCritters).toHaveLength(1);

    // Calling skipTurn() while steering a live critter must NOT clear activeTool or jump to TURN_END
    engine.skipTurn();
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTool?.kind).toBe('critter_control');
    expect(engine.activeCritters).toHaveLength(1);
    expect(engine.getControlledCritter()).not.toBeNull();

    // If the active unit dies while a critter is still live, stepActing must enter RESOLVING (not TURN_END)
    active.alive = false;
    active.hp = 0;
    stepTicks(engine, 1, IDLE);
    expect(engine.activeTool).toBeNull();
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.activeCritters).toHaveLength(1);
  });
});
