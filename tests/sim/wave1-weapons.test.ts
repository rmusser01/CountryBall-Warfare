import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, expect, it } from 'vitest';
import { GAS_CLOUD_RADIUS, isInsideGasCloud, type HazardSystem } from '../../src/sim/game/HazardSystem';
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

function makeFlatGrid(surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid(128, 64, 128);
  for (let z = 8; z < 120; z++) {
    for (let x = 8; x < 120; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y < surfaceY; y++) {
        grid.set(x, y, z, VoxelMaterial.DIRT);
      }
      grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
    }
  }
  return grid;
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'wave1-arsenal-test',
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
  surfaceY = 16,
): { engine: MatchEngine; grid: VoxelGrid } {
  const grid = makeFlatGrid(surfaceY);
  const engine = new MatchEngine(makeConfig(overrides), grid);
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.id !== active.id)!;
  const floorY = surfaceY + 1 + UNIT_COLLISION_RADIUS;

  active.pos = { x: 40.5, y: floorY, z: 64.5 };
  active.vel = { x: 0, y: 0, z: 0 };
  active.grounded = true;
  active.settled = true;
  active.fallStartY = floorY;

  enemy.pos = { x: 60.5, y: floorY, z: 64.5 };
  enemy.vel = { x: 0, y: 0, z: 0 };
  enemy.grounded = true;
  enemy.settled = true;
  enemy.fallStartY = floorY;

  engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };
  engine.drainEvents();
  return { engine, grid };
}

function stepFor(
  engine: MatchEngine,
  ticks: number,
  input: PlayerInput = IDLE,
): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    engine.step(input, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}

describe('Wave 1 Arsenal MatchEngine Simulation', () => {
  describe('Submachine Gun (smg)', () => {
    it('fires 10-round burst, pauses turnTimer, allows aim steering, kicks recoil upward, and locks movement', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.smg;

      enemy.pos = { x: 52.5, y: active.pos.y, z: 64.5 };
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0;
      const startPosX = active.pos.x;

      engine.selectWeapon('smg');
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);

      expect(team.ammo.smg).toBe(startAmmo - 1);
      expect(engine.activeTool?.kind).toBe('smg');
      const timerAtBurstStart = engine.turnTimer;

      const allEvents: SimEvent[] = [...engine.drainEvents()];
      let sawPausedTimer = false;
      let steeredYaw = false;
      const startPitch = active.aimPitch;

      for (let i = 0; i < 80 && engine.activeTool?.kind === 'smg'; i++) {
        // Try to move + jump (should be locked) while steering yaw slightly
        engine.step(
          {
            ...IDLE,
            moveX: 1,
            jump: true,
            aimDeltaYaw: i === 2 ? 0.02 : 0,
          },
          FIXED_DT,
        );
        if (i === 2 && Math.abs(active.aimYaw - Math.PI / 2) > 0.01) {
          steeredYaw = true;
        }
        if (engine.turnTimer === timerAtBurstStart) {
          sawPausedTimer = true;
        }
        allEvents.push(...engine.drainEvents());
      }

      const traces = allEvents.filter((e) => e.type === 'SMG_TRACE');
      expect(traces).toHaveLength(10);
      expect(allEvents.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'smg')).toBe(true);
      expect(sawPausedTimer).toBe(true);
      expect(engine.turnTimer).toBeCloseTo(timerAtBurstStart, 5);
      expect(steeredYaw).toBe(true);
      expect(active.aimPitch).toBeGreaterThan(startPitch + 0.1);
      expect(Math.abs(active.pos.x - startPosX)).toBeLessThan(0.05);
      expect(active.grounded).toBe(true);
      expect(engine.activeTool).toBeNull();
      expect(engine.phase).toBe('RESOLVING');
      expect(effectiveHp(enemy)).toBeLessThan(100);
    });

    it('carves terrain voxels when SMG rounds strike solid ground', () => {
      const { engine, grid } = setupArena();
      const active = engine.getActiveUnit()!;
      active.aimYaw = Math.PI / 2;
      active.aimPitch = -0.35;

      engine.selectWeapon('smg');
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);

      const events: SimEvent[] = [...engine.drainEvents()];
      for (let i = 0; i < 80 && engine.activeTool?.kind === 'smg'; i++) {
        engine.step(IDLE, FIXED_DT);
        events.push(...engine.drainEvents());
      }

      const traces = events.filter((e) => e.type === 'SMG_TRACE');
      expect(traces).toHaveLength(10);
      // Verify at least one hit ground cell was carved to AIR
      let carvedAny = false;
      for (const tr of traces) {
        if (tr.type === 'SMG_TRACE') {
          if (!grid.isSolid(Math.floor(tr.to.x), 16, Math.floor(tr.to.z))) {
            carvedAny = true;
          }
        }
      }
      expect(carvedAny).toBe(true);
    });

    it('aborts remaining SMG burst cleanly if active unit takes damage mid-burst', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0;

      // Place a mine right next to active unit already about to detonate mid-burst
      engine.mines.push({
        id: 'mine_midburst',
        ownerId: 'enemy',
        pos: { x: active.pos.x + 1.0, y: active.pos.y - 0.5, z: active.pos.z },
        vel: { x: 0, y: 0, z: 0 },
        armed: true,
        armTimer: 0,
        triggered: true,
        fuseTimer: 0.12,
        grounded: true,
      });

      engine.selectWeapon('smg');
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);

      const events: SimEvent[] = [...engine.drainEvents()];
      for (let i = 0; i < 60 && engine.activeTool?.kind === 'smg'; i++) {
        engine.step(IDLE, FIXED_DT);
        events.push(...engine.drainEvents());
      }

      const traces = events.filter((e) => e.type === 'SMG_TRACE');
      expect(traces.length).toBeGreaterThan(0);
      expect(traces.length).toBeLessThan(10);
      expect(engine.activeTool).toBeNull();
      expect(engine.phase).toBe('RESOLVING');
      expect(effectiveHp(active)).toBeLessThan(100);
    });
  });

  describe('Melee Weapons (uppercut, poke, battle_axe)', () => {
    it('Dragon Uppercut deals 30 dmg, launches foe skyward, carves overhang without bedrock damage, and deals 0 self-fall-damage on flat ground', () => {
      const { engine, grid } = setupArena({}, 16);
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;

      // Place overhead block above attacker to verify clearance carve
      const ox = Math.floor(active.pos.x + 0.6);
      const oy = Math.floor(active.pos.y + 2.0);
      const oz = Math.floor(active.pos.z);
      grid.set(ox, oy, oz, VoxelMaterial.DIRT);
      expect(grid.isSolid(ox, oy, oz)).toBe(true);

      // Position enemy right in front within 2.8v
      active.aimYaw = Math.PI / 2;
      enemy.pos = { x: active.pos.x + 2.0, y: active.pos.y, z: active.pos.z };

      engine.selectWeapon('uppercut');
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
      const events = engine.drainEvents();

      expect(events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'uppercut')).toBe(true);
      const strike = events.find((e) => e.type === 'MELEE_STRIKE');
      expect(strike).toBeDefined();
      if (strike && strike.type === 'MELEE_STRIKE') {
        expect(strike.kind).toBe('uppercut');
        expect(strike.hitUnitId).toBe(enemy.id);
      }

      expect(effectiveHp(enemy)).toBe(70);
      expect(enemy.vel.y).toBeGreaterThan(20);
      expect(active.vel.y).toBeCloseTo(13.0, 5);
      expect(grid.isSolid(ox, oy, oz)).toBe(false);
      expect(grid.get(ox, 0, oz)).toBe(VoxelMaterial.BEDROCK);
      expect(engine.phase).toBe('RESOLVING');

      // Resolve until attacker lands on flat ground — must take 0 fall damage
      const resolveEvents = stepFor(engine, 180, IDLE);
      expect(active.hp).toBe(100);
      expect(
        resolveEvents.some((e) => e.type === 'UNIT_DAMAGED' && e.unitId === active.id),
      ).toBe(false);
    });

    it('Dragon Uppercut preserves y=0 bedrock even when standing right above bedrock', () => {
      const { engine, grid } = setupArena({}, 1);
      const active = engine.getActiveUnit()!;
      active.pos = { x: 40.5, y: 1 + UNIT_COLLISION_RADIUS, z: 64.5 };
      active.aimYaw = Math.PI / 2;
      engine.waterLevel = 0.2;

      engine.selectWeapon('uppercut');
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);

      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          expect(grid.get(40 + dx, 0, 64 + dz)).toBe(VoxelMaterial.BEDROCK);
        }
      }
    });

    it('Diplomatic Poke deals 0 damage and shoves the nearest front enemy', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;

      active.aimYaw = Math.PI / 2;
      enemy.pos = { x: active.pos.x + 2.0, y: active.pos.y, z: active.pos.z };

      engine.selectWeapon('poke');
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
      const events = engine.drainEvents();

      expect(enemy.hp).toBe(100);
      expect(events.some((e) => e.type === 'UNIT_DAMAGED')).toBe(false);
      const strike = events.find((e) => e.type === 'MELEE_STRIKE');
      expect(strike).toBeDefined();
      if (strike && strike.type === 'MELEE_STRIKE') {
        expect(strike.kind).toBe('poke');
        expect(strike.hitUnitId).toBe(enemy.id);
      }
      expect(enemy.vel.x).toBeGreaterThan(14);
      expect(enemy.vel.y).toBeGreaterThan(3);
      expect(enemy.grounded).toBe(false);
      expect(engine.phase).toBe('RESOLVING');
    });

    it('Diplomatic Poke ignores an enemy behind the attacker outside near radius', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;

      active.aimYaw = Math.PI / 2; // facing +X
      enemy.pos = { x: active.pos.x - 2.0, y: active.pos.y, z: active.pos.z }; // behind (-X)

      engine.selectWeapon('poke');
      engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
      const events = engine.drainEvents();

      const strike = events.find((e) => e.type === 'MELEE_STRIKE');
      expect(strike?.type === 'MELEE_STRIKE' && strike.hitUnitId).toBeUndefined();
      expect(enemy.vel).toEqual({ x: 0, y: 0, z: 0 });
    });

    it('Nordic Battle Axe halves target HP (100 -> 50, 51 -> 26, 1 -> 0) and consumes ammo', () => {
      const cases: Array<{ startHp: number; expectedHp: number; expectedAlive: boolean }> = [
        { startHp: 100, expectedHp: 50, expectedAlive: true },
        { startHp: 51, expectedHp: 26, expectedAlive: true },
        { startHp: 1, expectedHp: 0, expectedAlive: false },
      ];

      for (const tc of cases) {
        const { engine } = setupArena();
        const active = engine.getActiveUnit()!;
        const enemy = engine.units.find((u) => u.id !== active.id)!;
        const team = engine.teams[active.teamIndex];
        const startAmmo = team.ammo.battle_axe;

        active.aimYaw = Math.PI / 2;
        enemy.hp = tc.startHp;
        enemy.pos = { x: active.pos.x + 2.0, y: active.pos.y, z: active.pos.z };

        engine.selectWeapon('battle_axe');
        engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
        const events = engine.drainEvents();

        expect(team.ammo.battle_axe).toBe(startAmmo - 1);
        expect(effectiveHp(enemy)).toBe(tc.expectedHp);
        expect(effectiveHp(enemy) > 0).toBe(tc.expectedAlive);
        const strike = events.find((e) => e.type === 'MELEE_STRIKE');
        expect(strike?.type === 'MELEE_STRIKE' && strike.kind === 'battle_axe').toBe(true);
        expect(engine.phase).toBe('RESOLVING');
      }
    });
  });

  describe('Fire Weapons (molotov, napalm_strike)', () => {
    it('Molotov shatters into 12 embers, scorches GRASS to CHARRED, burns foes, and holds RESOLVING until embers expire', () => {
      const { engine, grid } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.molotov;

      enemy.pos = { x: 54.5, y: active.pos.y, z: 64.5 };
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.25;

      engine.selectWeapon('molotov');
      stepFor(engine, 22, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);

      expect(team.ammo.molotov).toBe(startAmmo - 1);
      expect(engine.phase).toBe('RESOLVING');

      const events: SimEvent[] = [...engine.drainEvents()];
      let sawActiveEmbersHoldResolving = false;
      let sawFocusPoint = false;

      for (let i = 0; i < 600 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
        events.push(...engine.drainEvents());
        if (engine.projectiles.length === 0 && engine.fireEmbers.length > 0) {
          sawActiveEmbersHoldResolving = true;
          if (engine.getHazardFocusPoint() !== null) {
            sawFocusPoint = true;
          }
        }
      }

      const shatter = events.find((e) => e.type === 'FIRE_SHATTER');
      expect(shatter).toBeDefined();
      if (shatter && shatter.type === 'FIRE_SHATTER') {
        expect(shatter.count).toBe(12);
      }
      expect(sawActiveEmbersHoldResolving).toBe(true);
      expect(sawFocusPoint).toBe(true);
      expect(engine.fireEmbers).toHaveLength(0);
      expect(engine.phase).toBe('TURN_END');

      let charredCount = 0;
      for (let x = 35; x < 90; x++) {
        for (let z = 50; z < 80; z++) {
          if (grid.get(x, 16, z) === VoxelMaterial.CHARRED) charredCount++;
        }
      }
      expect(charredCount).toBeGreaterThan(0);
    });

    it('Molotov direct hit on an enemy does not stack all 12 embers in a single tick', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;

      // Place enemy right in front of active unit so the Molotov hits directly
      enemy.pos = { x: active.pos.x + 5.0, y: active.pos.y, z: active.pos.z };
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.05;

      engine.selectWeapon('molotov');
      stepFor(engine, 12, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);
      engine.drainEvents();

      let sawShatter = false;
      let maxShatterTickFireEvents = 0;
      let peakVy = 0;
      let hpRightAfterShatter = enemy.hp;

      for (let i = 0; i < 420 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
        const tickEvents = engine.drainEvents();
        const fireTicksThisFrame = tickEvents.filter(
          (e) => e.type === 'FIRE_TICK' && e.unitId === enemy.id,
        ).length;
        maxShatterTickFireEvents = Math.max(maxShatterTickFireEvents, fireTicksThisFrame);
        peakVy = Math.max(peakVy, enemy.vel.y);
        if (tickEvents.some((e) => e.type === 'FIRE_SHATTER')) {
          sawShatter = true;
          hpRightAfterShatter = enemy.hp;
        }
      }

      expect(sawShatter).toBe(true);
      // At most 1 burn tick per frame per unit (never 12 stacked ticks)
      expect(maxShatterTickFireEvents).toBeLessThanOrEqual(1);
      // Bounded shatter-tick damage: <= 10 splash + 4 single ember burn = 14 (not 58+)
      expect(100 - hpRightAfterShatter).toBeLessThanOrEqual(16);
      // Bounded vertical impulse (not a ~58 v/s skyward launch)
      expect(peakVy).toBeLessThan(20);
    });

    it('Napalm Strike drops 5 wind-drifted fire canisters, shatters into 6 embers each, and scorches downwind', () => {
      const { engine, grid } = setupArena();
      const active = engine.getActiveUnit()!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.napalm_strike;

      // Strong +X wind
      engine.wind = { x: 10, z: 0, strength: 10, angle: 0 };

      engine.selectWeapon('napalm_strike');
      // Out-of-bounds target rejected
      expect(engine.fireNapalmStrike({ x: -5, y: 17, z: 64 }, 0)).toBe(false);
      expect(team.ammo.napalm_strike).toBe(startAmmo);

      const target = { x: 64, y: 17, z: 64 };
      expect(engine.fireNapalmStrike(target, 0)).toBe(true);
      expect(team.ammo.napalm_strike).toBe(startAmmo - 1);
      expect(engine.projectiles).toHaveLength(5);
      expect(engine.projectiles.every((p) => p.isNapalmCanister && p.windFactor === 0.75)).toBe(true);
      expect(engine.projectiles.every((p) => p.pos.y === grid.sizeY - 2)).toBe(true);
      expect(engine.phase).toBe('RESOLVING');

      const events: SimEvent[] = [...engine.drainEvents()];
      for (let i = 0; i < 600 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
        events.push(...engine.drainEvents());
      }

      const shatters = events.filter((e) => e.type === 'FIRE_SHATTER');
      expect(shatters).toHaveLength(5);
      for (const sh of shatters) {
        if (sh.type === 'FIRE_SHATTER') {
          expect(sh.count).toBe(6);
          // Strong +X wind should have drifted canisters well past x = 64
          expect(sh.pos.x).toBeGreaterThan(68);
        }
      }

      let charredDownwind = 0;
      for (let x = 66; x < 115; x++) {
        for (let z = 45; z < 85; z++) {
          if (grid.get(x, 16, z) === VoxelMaterial.CHARRED) charredDownwind++;
        }
      }
      expect(charredDownwind).toBeGreaterThan(0);
      expect(engine.phase).toBe('TURN_END');
    });
  });

  describe('Mustard Canister (mustard_gas), Poison Ticks, & Health Crate Cure', () => {
    it('bounces, releases gas cloud without carving crater, poisons foe, ticks -5 HP at TURN_END floored at 1 HP, and Health Crate cures poison', () => {
      const { engine, grid } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;

      // Place enemy close so bouncing gas canister lands right next to enemy
      enemy.pos = { x: 52.5, y: active.pos.y, z: 64.5 };
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.25;

      engine.selectWeapon('mustard_gas');
      engine.fuseSeconds = 1;
      stepFor(engine, 12, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);

      expect(engine.phase).toBe('RESOLVING');

      const events: SimEvent[] = [...engine.drainEvents()];
      let sawGasCloud = false;
      for (let i = 0; i < 400 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
        events.push(...engine.drainEvents());
        if (engine.gasClouds.length > 0) {
          sawGasCloud = true;
          if (engine.gasClouds.some((c) => c.life > 0)) {
            expect(engine.getHazardFocusPoint()).not.toBeNull();
          }
        }
      }

      const release = events.find((e) => e.type === 'GAS_RELEASE');
      expect(release).toBeDefined();
      if (release && release.type === 'GAS_RELEASE') {
        expect(release.radius).toBe(GAS_CLOUD_RADIUS);
      }
      expect(sawGasCloud).toBe(true);
      // Mustard gas must NOT emit EXPLOSION or carve craters
      expect(events.some((e) => e.type === 'EXPLOSION')).toBe(false);
      expect(grid.isSolid(Math.floor(enemy.pos.x), 16, Math.floor(enemy.pos.z))).toBe(true);

      // Enemy poisoned: both 5s (cloud + poison) land at TURN_END = 90 HP
      expect(enemy.poisoned).toBe(true);
      expect(enemy.hp).toBe(90);
      expect(engine.stats.totalDamageByTeam[active.teamIndex]).toBe(5);
      expect(events.some((e) => e.type === 'POISON_TICK' && e.unitId === enemy.id)).toBe(true);
      expect(
        events.some(
          (e) =>
            e.type === 'UNIT_DAMAGED' &&
            e.unitId === enemy.id &&
            e.source === 'poison' &&
            e.killed === false,
        ),
      ).toBe(true);

      // Advance into next turn ACTING, drop enemy HP to 3, skip turn -> TURN_END poison must floor at 1 HP
      for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) {
        engine.step(IDLE, FIXED_DT);
      }
      enemy.hp = 3;
      engine.drainEvents();
      engine.skipTurn();
      const floorEvents = engine.drainEvents();
      expect(enemy.hp).toBe(1);
      expect(enemy.alive).toBe(true);
      expect(
        floorEvents.some(
          (e) =>
            e.type === 'POISON_TICK' && e.unitId === enemy.id && e.amount === 2,
        ),
      ).toBe(true);

      // Advance again and skip at 1 HP -> must remain alive at 1 HP (never directly kills)
      for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) {
        engine.step(IDLE, FIXED_DT);
      }
      engine.drainEvents();
      engine.skipTurn();
      expect(enemy.hp).toBe(1);
      expect(enemy.alive).toBe(true);

      // Advance to ACTING and place a Health Crate directly on poisoned enemy -> cures poison
      for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) {
        engine.step(IDLE, FIXED_DT);
      }
      engine.crates.push({
        id: 'med_cure',
        kind: 'health',
        pos: { ...enemy.pos },
        vel: { x: 0, y: 0, z: 0 },
        parachuting: false,
        grounded: true,
      });
      engine.step(IDLE, FIXED_DT);
      expect(enemy.poisoned).toBe(false);
      expect(enemy.hp).toBe(26);
      // The same cloud never re-poisons
      engine.step(IDLE, FIXED_DT);
      expect(enemy.poisoned).toBe(false);

      // Cured but still inside a cloud with turns left: the cloud itself still hurts (-5), poison does not return
      const insideCloud = engine.gasClouds.find((c) => c.turnEndsLeft > 0);
      expect(insideCloud).toBeDefined();
      expect(isInsideGasCloud(insideCloud!, enemy.pos)).toBe(true);
      const hpInside = enemy.hp;
      engine.skipTurn();
      expect(enemy.hp).toBe(hpInside - 5);
      expect(enemy.poisoned).toBe(false);
      for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) {
        engine.step(IDLE, FIXED_DT);
      }

      // Next TURN_END must NOT tick poison damage (move out of the cloud: poison-only check)
      const hpAfterCure = enemy.hp;
      enemy.pos = { ...enemy.pos, x: enemy.pos.x + 20 };
      engine.skipTurn();
      expect(enemy.hp).toBe(hpAfterCure);
    });

    it('Mustard gas on a unit already at 1 HP poisons it, emits POISON_TICK amount 0, and never kills it', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;

      enemy.hp = 1;
      enemy.pos = { x: 52.5, y: active.pos.y, z: 64.5 };
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.25;

      engine.selectWeapon('mustard_gas');
      engine.fuseSeconds = 1;
      stepFor(engine, 12, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);

      const events: SimEvent[] = [...engine.drainEvents()];
      for (let i = 0; i < 400 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
        events.push(...engine.drainEvents());
      }

      expect(enemy.poisoned).toBe(true);
      expect(enemy.hp).toBe(1);
      expect(enemy.alive).toBe(true);
      expect(
        events.some(
          (e) => e.type === 'POISON_TICK' && e.unitId === enemy.id && e.amount === 0,
        ),
      ).toBe(true);
      expect(
        events.some(
          (e) => e.type === 'UNIT_DAMAGED' && e.unitId === enemy.id && e.source === 'poison',
        ),
      ).toBe(false);
    });
  });

  describe('Sticky Clay (sticky_clay)', () => {
    it('clings to vertical wall on contact, holds until fuse expires, and detonates with R=5.0, 55 dmg', () => {
      const { engine, grid } = setupArena();
      const active = engine.getActiveUnit()!;

      // Build a vertical wall at x = 50, y = 17..26, z = 60..69
      for (let y = 17; y <= 26; y++) {
        for (let z = 60; z <= 69; z++) {
          grid.set(50, y, z, VoxelMaterial.ROCK);
        }
      }

      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.25;
      engine.selectWeapon('sticky_clay');
      engine.fuseSeconds = 2;

      stepFor(engine, 25, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);

      const events: SimEvent[] = [...engine.drainEvents()];
      let attachedPos: { x: number; y: number; z: number } | null = null;
      let stuckFrames = 0;

      for (let i = 0; i < 240 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
        events.push(...engine.drainEvents());
        const proj = engine.projectiles.find((p) => p.isStickyClay);
        if (proj?.stuck) {
          stuckFrames++;
          if (!attachedPos) {
            attachedPos = { ...proj.pos };
          } else {
            expect(proj.pos.x).toBeCloseTo(attachedPos.x, 4);
            expect(proj.pos.y).toBeCloseTo(attachedPos.y, 4);
            expect(proj.pos.z).toBeCloseTo(attachedPos.z, 4);
          }
          expect(proj.vel).toEqual({ x: 0, y: 0, z: 0 });
        }
      }

      expect(events.some((e) => e.type === 'STICKY_ATTACH')).toBe(true);
      expect(stuckFrames).toBeGreaterThan(30);
      const exp = events.find((e) => e.type === 'EXPLOSION');
      expect(exp).toBeDefined();
      if (exp && exp.type === 'EXPLOSION') {
        expect(exp.radius).toBe(5.0);
        expect(exp.maxDamage).toBe(55);
      }
    });

    it('detaches and falls under gravity if its stuckVoxel is destroyed before fuse expires', () => {
      const { engine, grid } = setupArena();
      const active = engine.getActiveUnit()!;

      // Build a high wall at x = 50, y = 21..26 (leaving air below y = 21)
      for (let y = 21; y <= 26; y++) {
        for (let z = 62; z <= 66; z++) {
          grid.set(50, y, z, VoxelMaterial.DIRT);
        }
      }

      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.55;
      engine.selectWeapon('sticky_clay');
      engine.fuseSeconds = 4;

      stepFor(engine, 25, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);

      // Step until stuck to wall
      let stuckProj = engine.projectiles.find((p) => p.isStickyClay && p.stuck);
      for (let i = 0; i < 120 && !stuckProj; i++) {
        engine.step(IDLE, FIXED_DT);
        stuckProj = engine.projectiles.find((p) => p.isStickyClay && p.stuck);
      }

      expect(stuckProj).toBeDefined();
      expect(stuckProj!.stuckVoxel).toBeDefined();
      const anchor = { ...stuckProj!.stuckVoxel! };
      const yBeforeDetach = stuckProj!.pos.y;

      // Destroy the anchor voxel
      grid.set(anchor.x, anchor.y, anchor.z, VoxelMaterial.AIR);

      // Step several frames — projectile must detach and fall
      stepFor(engine, 15, IDLE);
      const afterProj = engine.projectiles.find((p) => p.isStickyClay);
      expect(afterProj).toBeDefined();
      expect(afterProj!.stuck).toBe(false);
      expect(afterProj!.pos.y).toBeLessThan(yBeforeDetach - 0.5);
    });

    it('detonates immediately if flying Sticky Clay hits an alive unit directly', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;

      enemy.pos = { x: 48.5, y: active.pos.y, z: 64.5 };
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.08;

      engine.selectWeapon('sticky_clay');
      engine.fuseSeconds = 5;
      stepFor(engine, 30, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);

      const events = stepFor(engine, 30, IDLE);
      expect(events.some((e) => e.type === 'EXPLOSION')).toBe(true);
      expect(events.some((e) => e.type === 'STICKY_ATTACH')).toBe(false);
      expect(effectiveHp(enemy)).toBeLessThan(100);
    });
  });

  describe('RESOLVING safety timeout clears HazardSystem', () => {
    it('clears active hazards alongside projectiles when RESOLVING_SAFETY_TIMEOUT (15s) expires', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.2;

      engine.selectWeapon('molotov');
      stepFor(engine, 15, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);

      // Wait until fire embers spawn
      for (let i = 0; i < 120 && engine.fireEmbers.length === 0; i++) {
        engine.step(IDLE, FIXED_DT);
      }
      expect(engine.fireEmbers.length).toBeGreaterThan(0);

      // Artificially extend ember lifetimes past 15s to trigger RESOLVING_SAFETY_TIMEOUT
      for (const e of engine.fireEmbers) {
        (e as { life: number }).life = 99;
      }

      for (let i = 0; i < 1000 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
      }

      expect(engine.fireEmbers).toHaveLength(0);
      expect(engine.gasClouds).toHaveLength(0);
      expect(engine.phase).toBe('TURN_END');
    });

    it('keeps a settled gas cloud through the timeout', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.2;

      engine.selectWeapon('molotov');
      stepFor(engine, 15, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);
      for (let i = 0; i < 120 && engine.fireEmbers.length === 0; i++) {
        engine.step(IDLE, FIXED_DT);
      }
      for (const e of engine.fireEmbers) {
        (e as { life: number }).life = 99;
      }
      (engine as unknown as { hazards: HazardSystem }).hazards.gasClouds.push({
        id: 'gas_keep',
        ownerTeamIndex: 1,
        pos: { x: 100, y: 20, z: 100 },
        radius: GAS_CLOUD_RADIUS,
        life: 0,
        maxLife: 3.2,
        affectedUnitIds: [],
        turnEndsLeft: 3,
      });
      for (let i = 0; i < 1000 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
      }
      expect(engine.fireEmbers).toHaveLength(0);
      expect(engine.gasClouds.some((c) => c.id === 'gas_keep')).toBe(true);
    });
  });

  describe('Gas cloud lingering', () => {
    it('a settled gas cloud never stalls the resolve phase', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.id !== active.id)!;
      enemy.pos = { x: 52.5, y: active.pos.y, z: 64.5 };
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0.25;
      engine.selectWeapon('mustard_gas');
      engine.fuseSeconds = 1;
      stepFor(engine, 12, { ...IDLE, fireHeld: true });
      engine.step(IDLE, FIXED_DT);

      for (let i = 0; i < 400 && engine.gasClouds.length === 0; i++) {
        engine.step(IDLE, FIXED_DT);
      }
      expect(engine.gasClouds).toHaveLength(1);
      for (let i = 0; i < Math.round(6 / FIXED_DT) && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
      }
      expect(engine.phase).not.toBe('RESOLVING');
      expect(engine.gasClouds).toHaveLength(1);
    });

    it('walking into a cloud on your own turn poisons without ending the turn', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const hp = active.hp;
      (engine as unknown as { hazards: HazardSystem }).hazards.spawnGasCloud(active.pos, 1);
      engine.step(IDLE, FIXED_DT);
      expect(active.poisoned).toBe(true);
      expect(active.hp).toBe(hp);
      expect(engine.phase).toBe('ACTING');
    });
  });
});
