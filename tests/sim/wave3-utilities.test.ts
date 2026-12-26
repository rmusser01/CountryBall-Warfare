import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, expect, it } from 'vitest';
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

function makeCliffGrid(): VoxelGrid {
  const grid = new VoxelGrid(128, 64, 128);
  for (let z = 8; z < 120; z++) {
    for (let x = 8; x < 120; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      const topY = x < 40 ? 34 : 14;
      for (let y = 1; y <= topY; y++) {
        grid.set(x, y, z, y === topY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'wave3-utilities-test',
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
  surfaceY = 16,
): { engine: MatchEngine; grid: VoxelGrid } {
  const engine = new MatchEngine(makeConfig(overrides), grid);
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
  active.pos = { x: 30.5, y: surfaceY + 1 + UNIT_COLLISION_RADIUS, z: 64.5 };
  active.vel = { x: 0, y: 0, z: 0 };
  active.grounded = true;
  active.settled = true;
  active.fallStartY = active.pos.y;
  active.aimYaw = Math.PI / 2; // facing +X
  active.yaw = Math.PI / 2;
  active.aimPitch = 0;

  enemy.pos = { x: 60.5, y: surfaceY + 1 + UNIT_COLLISION_RADIUS, z: 64.5 };
  enemy.vel = { x: 0, y: 0, z: 0 };
  enemy.grounded = true;
  enemy.settled = true;
  enemy.fallStartY = enemy.pos.y;

  engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };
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

function advanceToNextActing(engine: MatchEngine, maxTicks = 300): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < maxTicks && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}

describe('Wave 3 Tactical Utilities & Buffs', () => {
  describe('1. Steel Bridge (girder)', () => {
    it('stamps destructible ROCK voxels without ending turn, sets bridgeUsedThisTurn, auto-selects bazooka, and blocks re-select', () => {
      const { engine, grid } = setupArena();
      const active = engine.getActiveUnit()!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.girder;

      engine.selectWeapon('girder');
      expect(engine.selectedWeapon).toBe('girder');

      const placePos = { x: 45, y: 20, z: 64 };
      const ok = engine.placeSteelBridge(placePos, 0, 'flat');
      expect(ok).toBe(true);
      expect(engine.phase).toBe('ACTING');
      expect(engine.bridgeUsedThisTurn).toBe(true);
      expect(team.ammo.girder).toBe(startAmmo - 1);
      expect(engine.selectedWeapon).toBe('bazooka');

      // Stamped voxels are destructible ROCK
      expect(grid.get(45, 20, 64)).toBe(VoxelMaterial.ROCK);
      expect(grid.get(41, 20, 64)).toBe(VoxelMaterial.ROCK);
      expect(grid.get(49, 20, 64)).toBe(VoxelMaterial.ROCK);

      // Events emitted
      const events = engine.drainEvents();
      expect(events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'girder')).toBe(true);
      const placed = events.find((e) => e.type === 'BRIDGE_PLACED');
      expect(placed).toBeDefined();
      if (placed && placed.type === 'BRIDGE_PLACED') {
        expect(placed.shape).toBe('flat');
        expect(placed.voxelCount).toBe(27);
      }

      // Reject re-selecting girder in same turn
      engine.selectWeapon('girder');
      expect(engine.selectedWeapon).toBe('bazooka');

      // Also verify stamped bridge ROCK voxels are destructible by crater carving
      const { carvedCount } = grid.carveCrater({ x: 45, y: 20, z: 64 }, 3.0);
      expect(carvedCount).toBeGreaterThan(0);
      expect(grid.isSolid(45, 20, 64)).toBe(false);
    });

    it('rejects burying an alive unit or placing in unexplored Fog of War', () => {
      const { engine } = setupArena({
        fogOfWar: true,
        fogVisionRadius: 16,
        customSpawns: [
          { id: 's0', x: 30.5, y: 17, z: 64.5, teamIndex: 0 },
          { id: 's1', x: 105.5, y: 17, z: 105.5, teamIndex: 1 },
        ],
      });
      const active = engine.getActiveUnit()!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.girder;

      const unexploredPos = { x: 105, y: 20, z: 105 };
      expect(engine.fog.isPointExplored(active.teamIndex, unexploredPos)).toBe(false);

      engine.selectWeapon('girder');

      // Attempt to bury active unit
      expect(
        engine.placeSteelBridge(
          { x: active.pos.x, y: Math.floor(active.pos.y), z: active.pos.z },
          0,
          'flat',
        ),
      ).toBe(false);
      // Attempt to place in unexplored fog
      expect(engine.placeSteelBridge(unexploredPos, 0, 'flat')).toBe(false);

      expect(engine.bridgeUsedThisTurn).toBe(false);
      expect(team.ammo.girder).toBe(startAmmo);
      expect(engine.selectedWeapon).toBe('girder');
    });
  });

  describe('2. Glide Chute (parachute)', () => {
    it('arms on ground with 0 ammo spent, auto-deploys off a high cliff, lands with 0 fall damage, and stays in ACTING', () => {
      const grid = makeCliffGrid();
      const { engine } = setupArena({}, grid, 34);
      const active = engine.getActiveUnit()!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.parachute;

      // Place near cliff edge at x=38.5 (cliff drops from y=34 to y=14 at x=40)
      active.pos = { x: 38.5, y: 35 + UNIT_COLLISION_RADIUS, z: 64.5 };
      active.fallStartY = active.pos.y;
      active.grounded = true;

      engine.selectWeapon('parachute');
      // Press fire while grounded -> arms chute without consuming ammo
      stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      stepTicks(engine, 1, IDLE);

      expect(engine.parachuteArmed).toBe(true);
      expect(engine.activeTool).toBeNull();
      expect(team.ammo.parachute).toBe(startAmmo);

      // Walk off the cliff (+X)
      const allEvents: SimEvent[] = [];
      let deployed = false;
      let maxAbsFallSpeed = 0;

      for (let i = 0; i < 600; i++) {
        const moveInput = !deployed ? { ...IDLE, moveX: 1 } : IDLE;
        engine.step(moveInput, FIXED_DT);
        allEvents.push(...engine.drainEvents());

        if (engine.activeTool?.kind === 'parachute') {
          deployed = true;
          maxAbsFallSpeed = Math.max(maxAbsFallSpeed, -active.vel.y);
        }
        if (deployed && engine.activeTool === null && active.grounded) {
          break;
        }
      }

      expect(deployed).toBe(true);
      expect(allEvents.some((e) => e.type === 'CHUTE_DEPLOYED' && e.unitId === active.id)).toBe(true);
      expect(maxAbsFallSpeed).toBeLessThanOrEqual(2.51);
      expect(maxAbsFallSpeed).toBeGreaterThan(2.4);
      expect(active.hp).toBe(100); // 0 fall damage from 20-voxel drop!
      expect(active.pos.y).toBeLessThan(20); // Landed at bottom of cliff
      expect(engine.phase).toBe('ACTING'); // Still ACTING so player can fire!
      expect(engine.parachuteUsedThisTurn).toBe(true);
      expect(team.ammo.parachute).toBe(startAmmo - 1);
      expect(engine.selectedWeapon).toBe('bazooka');

      // Reject re-selecting parachute same turn
      engine.selectWeapon('parachute');
      expect(engine.selectedWeapon).toBe('bazooka');
    });

    it('opens immediately on mid-air Space, ignores skipTurn while gliding, and detachParachute() detaches cleanly without ending turn', () => {
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.parachute;

      // Put active unit high in mid-air
      active.pos = { x: 30.5, y: 42, z: 64.5 };
      active.vel = { x: 0, y: -10, z: 0 };
      active.grounded = false;
      active.settled = false;
      active.fallStartY = 42;

      engine.selectWeapon('parachute');
      const events = stepTicks(engine, 1, { ...IDLE, fireHeld: true });

      expect(engine.activeTool).toEqual({ kind: 'parachute' });
      expect(team.ammo.parachute).toBe(startAmmo - 1);
      expect(active.vel.y).toBeGreaterThanOrEqual(-2.51);
      expect(events.some((e) => e.type === 'CHUTE_DEPLOYED')).toBe(true);

      // skipTurn() MUST be ignored during active glide
      engine.skipTurn();
      expect(engine.phase).toBe('ACTING');
      expect(engine.activeTool).toEqual({ kind: 'parachute' });

      // detachParachute() detaches cleanly without ending turn
      expect(engine.detachParachute()).toBe(true);
      expect(engine.activeTool).toBeNull();
      expect(engine.parachuteUsedThisTurn).toBe(true);
      expect(engine.phase).toBe('ACTING');
      expect(engine.selectedWeapon).toBe('bazooka');
    });

    it('clears parachuteArmed when switching away from parachute', () => {
      const { engine } = setupArena();
      engine.selectWeapon('parachute');
      stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      stepTicks(engine, 1, IDLE);
      expect(engine.parachuteArmed).toBe(true);

      engine.selectWeapon('bazooka');
      expect(engine.parachuteArmed).toBe(false);
    });
  });

  describe('3. Permafrost Shell (freeze)', () => {
    it('freezes all alive teammates, ends turn immediately, and thaws automatically on team next turn', () => {
      const { engine } = setupArena({
        teams: [
          { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'france'] },
          { name: 'Blue', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany'] },
        ],
      });
      const redTeamIndex = engine.activeTeamIndex;
      const redUnits = engine.units.filter((u) => u.teamIndex === redTeamIndex);
      const blueUnits = engine.units.filter((u) => u.teamIndex !== redTeamIndex);
      expect(redUnits.length).toBe(2);

      const startAmmo = engine.teams[redTeamIndex].ammo.freeze;
      engine.selectWeapon('freeze');
      const events = stepTicks(engine, 1, { ...IDLE, fireHeld: true });

      expect(engine.teams[redTeamIndex].ammo.freeze).toBe(startAmmo - 1);
      expect(engine.phase).toBe('TURN_END');
      expect(redUnits.every((u) => u.frozen)).toBe(true);
      expect(blueUnits.every((u) => !u.frozen)).toBe(true);
      expect(
        events.some(
          (e) => e.type === 'BUFF_ACTIVATED' && e.kind === 'freeze' && e.teamIndex === redTeamIndex,
        ),
      ).toBe(true);

      // Advance to Blue's turn: Red should STILL be frozen
      advanceToNextActing(engine);
      expect(engine.activeTeamIndex).not.toBe(redTeamIndex);
      expect(redUnits.every((u) => u.frozen)).toBe(true);

      // Blue skips -> advance back to Red's turn: Red thaws automatically with UNIT_THAWED
      engine.skipTurn();
      const thawEvents = advanceToNextActing(engine);
      expect(engine.activeTeamIndex).toBe(redTeamIndex);
      expect(redUnits.every((u) => !u.frozen)).toBe(true);
      for (const ru of redUnits) {
        expect(thawEvents.some((e) => e.type === 'UNIT_THAWED' && e.unitId === ru.id)).toBe(true);
      }
    });

    it('grants 0 damage AND 0 knockback against Bazooka, Shotgun, Sniper, SMG, Bat, Poke, Uppercut, Battle Axe, Blowtorch, Molotov, and Mustard Gas', () => {
      const testWeaponAgainstFrozen = (
        weaponName: string,
        attack: (engine: MatchEngine, attacker: ReturnType<MatchEngine['getActiveUnit']>, target: MatchEngine['units'][0]) => void,
      ) => {
        const { engine } = setupArena();
        // Team 0 activates freeze -> Team 1 gets to attack frozen Team 0
        engine.selectWeapon('freeze');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
        advanceToNextActing(engine);

        const attacker = engine.getActiveUnit()!;
        const frozenTarget = engine.units.find((u) => u.teamIndex !== attacker.teamIndex)!;
        expect(frozenTarget.frozen).toBe(true);

        // Place target cleanly in front of attacker
        attacker.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
        attacker.vel = { x: 0, y: 0, z: 0 };
        attacker.grounded = true;
        attacker.aimYaw = Math.PI / 2;
        attacker.yaw = Math.PI / 2;
        attacker.aimPitch = 0;

        frozenTarget.pos = { x: 42.3, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
        frozenTarget.vel = { x: 0, y: 0, z: 0 };
        frozenTarget.grounded = true;
        frozenTarget.settled = true;
        frozenTarget.hp = 100;
        engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };
        engine.drainEvents();

        attack(engine, attacker, frozenTarget);

        expect(frozenTarget.hp, `${weaponName} should deal 0 damage to frozen unit`).toBe(100);
        expect(frozenTarget.poisoned, `${weaponName} should not poison frozen unit`).toBe(false);
        expect(frozenTarget.vel.x, `${weaponName} vel.x knockback must be 0`).toBe(0);
        expect(frozenTarget.vel.z, `${weaponName} vel.z knockback must be 0`).toBe(0);
        expect(frozenTarget.vel.y, `${weaponName} vel.y knockback must be <= 0`).toBeLessThanOrEqual(0);
      };

      // Bazooka explosion
      testWeaponAgainstFrozen('bazooka', (engine, _attacker, target) => {
        target.pos.x = 48.5;
        engine.selectWeapon('bazooka');
        stepTicks(engine, 10, { ...IDLE, fireHeld: true });
        stepTicks(engine, 1, IDLE);
        for (let i = 0; i < 120 && engine.projectiles.length > 0; i++) {
          engine.step(IDLE, FIXED_DT);
        }
      });

      // Shotgun
      testWeaponAgainstFrozen('shotgun', (engine, _attacker, target) => {
        target.pos.x = 48.5;
        engine.selectWeapon('shotgun');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      });

      // Sniper
      testWeaponAgainstFrozen('sniper', (engine, _attacker, target) => {
        target.pos.x = 55.5;
        engine.selectWeapon('sniper');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      });

      // SMG
      testWeaponAgainstFrozen('smg', (engine, _attacker, target) => {
        target.pos.x = 46.5;
        engine.selectWeapon('smg');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
        stepTicks(engine, 60, IDLE);
      });

      // Baseball Bat
      testWeaponAgainstFrozen('bat', (engine) => {
        engine.selectWeapon('bat');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      });

      // Diplomatic Poke
      testWeaponAgainstFrozen('poke', (engine) => {
        engine.selectWeapon('poke');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      });

      // Dragon Uppercut
      testWeaponAgainstFrozen('uppercut', (engine) => {
        engine.selectWeapon('uppercut');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      });

      // Nordic Battle Axe
      testWeaponAgainstFrozen('battle_axe', (engine) => {
        engine.selectWeapon('battle_axe');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      });

      // Blowtorch
      testWeaponAgainstFrozen('blowtorch', (engine) => {
        engine.selectWeapon('blowtorch');
        stepTicks(engine, 1, { ...IDLE, fireHeld: true });
        stepTicks(engine, 15, IDLE);
      });

      // Molotov fire embers
      testWeaponAgainstFrozen('molotov', (engine, _attacker, target) => {
        target.pos.x = 46.5;
        engine.selectWeapon('molotov');
        stepTicks(engine, 6, { ...IDLE, fireHeld: true });
        stepTicks(engine, 1, IDLE);
        for (let i = 0; i < 240 && engine.phase === 'RESOLVING'; i++) {
          engine.step(IDLE, FIXED_DT);
        }
      });

      // Mustard Gas cloud + turn-end poison tick
      testWeaponAgainstFrozen('mustard_gas', (engine, _attacker, target) => {
        target.pos.x = 45.5;
        engine.selectWeapon('mustard_gas');
        engine.fuseSeconds = 1;
        stepTicks(engine, 4, { ...IDLE, fireHeld: true });
        stepTicks(engine, 1, IDLE);
        for (let i = 0; i < 300 && engine.phase === 'RESOLVING'; i++) {
          engine.step(IDLE, FIXED_DT);
        }
      });
    });

    it('still drowns a frozen unit when dropped below water', () => {
      const { engine } = setupArena();
      engine.selectWeapon('freeze');
      stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      advanceToNextActing(engine);

      const frozenUnit = engine.units.find((u) => u.frozen)!;
      expect(frozenUnit).toBeDefined();

      // Drop frozen unit below water level
      frozenUnit.pos = { x: 4, y: engine.waterLevel - 1, z: 4 };
      frozenUnit.grounded = false;
      const events = stepTicks(engine, 2, IDLE);

      expect(frozenUnit.alive).toBe(false);
      expect(frozenUnit.hp).toBe(0);
      expect(events.some((e) => e.type === 'UNIT_DROWNED' && e.unitId === frozenUnit.id)).toBe(true);
    });
  });

  describe('4. Lunar Boots (low_gravity)', () => {
    it('does not end turn, boosts jump height (> 4.5v), lofts Bazooka shot farther, and resets at TURN_END', () => {
      // Measure normal jump & bazooka range first
      const normalSetup = setupArena();
      const normalActive = normalSetup.engine.getActiveUnit()!;
      const normalStartY = normalActive.pos.y;
      let normalPeakY = normalStartY;
      stepTicks(normalSetup.engine, 1, { ...IDLE, jump: true });
      for (let i = 0; i < 90; i++) {
        normalSetup.engine.step(IDLE, FIXED_DT);
        if (normalActive.pos.y > normalPeakY) normalPeakY = normalActive.pos.y;
      }

      normalActive.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
      normalActive.vel = { x: 0, y: 0, z: 0 };
      normalActive.grounded = true;
      normalActive.aimYaw = Math.PI / 2;
      normalActive.aimPitch = (40 * Math.PI) / 180;
      normalSetup.engine.selectWeapon('bazooka');
      stepTicks(normalSetup.engine, 25, { ...IDLE, fireHeld: true });
      stepTicks(normalSetup.engine, 1, IDLE);
      let normalBlastX = 0;
      for (let i = 0; i < 300 && normalSetup.engine.phase === 'RESOLVING'; i++) {
        normalSetup.engine.step(IDLE, FIXED_DT);
        for (const ev of normalSetup.engine.drainEvents()) {
          if (ev.type === 'EXPLOSION') normalBlastX = ev.pos.x;
        }
      }

      // Now test with Lunar Boots active
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.low_gravity;

      engine.selectWeapon('low_gravity');
      const buffEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      stepTicks(engine, 1, IDLE);

      expect(engine.phase).toBe('ACTING');
      expect(engine.lowGravityActive).toBe(true);
      expect(engine.lowGravityUsedThisTurn).toBe(true);
      expect(team.ammo.low_gravity).toBe(startAmmo - 1);
      expect(engine.selectedWeapon).toBe('bazooka');
      expect(
        buffEvents.some((e) => e.type === 'BUFF_ACTIVATED' && e.kind === 'low_gravity'),
      ).toBe(true);

      // Reject re-selecting low_gravity in same turn
      engine.selectWeapon('low_gravity');
      expect(engine.selectedWeapon).toBe('bazooka');

      // Jump height under low gravity (> 4.5v)
      const lowGStartY = active.pos.y;
      let lowGPeakY = lowGStartY;
      stepTicks(engine, 1, { ...IDLE, jump: true });
      for (let i = 0; i < 120; i++) {
        engine.step(IDLE, FIXED_DT);
        if (active.pos.y > lowGPeakY) lowGPeakY = active.pos.y;
      }
      expect(lowGPeakY - lowGStartY).toBeGreaterThan(4.5);
      expect(lowGPeakY - lowGStartY).toBeGreaterThan((normalPeakY - normalStartY) * 1.5);

      // Fire identical Bazooka shot -> lands significantly farther
      active.pos = { x: 20.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
      active.vel = { x: 0, y: 0, z: 0 };
      active.grounded = true;
      active.aimYaw = Math.PI / 2;
      active.aimPitch = (40 * Math.PI) / 180;
      stepTicks(engine, 25, { ...IDLE, fireHeld: true });
      stepTicks(engine, 1, IDLE);

      let lowGBlastX = 0;
      for (let i = 0; i < 400 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
        for (const ev of engine.drainEvents()) {
          if (ev.type === 'EXPLOSION') lowGBlastX = ev.pos.x;
        }
      }
      expect(lowGBlastX).toBeGreaterThan(normalBlastX + 12);

      // Once TURN_END is reached, lowGravityActive resets to false
      expect(engine.phase).toBe('TURN_END');
      expect(engine.lowGravityActive).toBe(false);
    });
  });

  describe('5. Overcharge (double_damage)', () => {
    it('does not end turn, deals EXACT 2x damage (never 4x!) on Bazooka explosion, and resets at TURN_END', () => {
      // Control shot without Overcharge
      const normalSetup = setupArena();
      const nActive = normalSetup.engine.getActiveUnit()!;
      const nEnemy = normalSetup.engine.units.find((u) => u.teamIndex !== nActive.teamIndex)!;
      nEnemy.hp = 150;
      nEnemy.pos = { x: 38.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
      nActive.aimYaw = Math.PI / 2;
      nActive.aimPitch = (4 * Math.PI) / 180;
      normalSetup.engine.selectWeapon('bazooka');
      stepTicks(normalSetup.engine, 30, { ...IDLE, fireHeld: true });
      stepTicks(normalSetup.engine, 1, IDLE);

      let normalDamage = 0;
      for (let i = 0; i < 300 && normalSetup.engine.phase === 'RESOLVING'; i++) {
        normalSetup.engine.step(IDLE, FIXED_DT);
        for (const ev of normalSetup.engine.drainEvents()) {
          if (ev.type === 'UNIT_DAMAGED' && ev.unitId === nEnemy.id && ev.source === 'bazooka') {
            normalDamage = ev.damage;
          }
        }
      }
      expect(normalDamage).toBe(45);

      // Identical shot WITH Overcharge
      const { engine } = setupArena();
      const active = engine.getActiveUnit()!;
      const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
      const team = engine.teams[active.teamIndex];
      const startAmmo = team.ammo.double_damage;

      // Give enemy 150 HP so 90 dmg (2x) vs 180 dmg (4x) is unambiguous
      enemy.hp = 150;
      enemy.pos = { x: 38.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };

      engine.selectWeapon('double_damage');
      const buffEvents = stepTicks(engine, 1, { ...IDLE, fireHeld: true });
      stepTicks(engine, 1, IDLE);

      expect(engine.phase).toBe('ACTING');
      expect(engine.damageMultiplier).toBe(2);
      expect(engine.doubleDamageUsedThisTurn).toBe(true);
      expect(team.ammo.double_damage).toBe(startAmmo - 1);
      expect(engine.selectedWeapon).toBe('bazooka');
      expect(
        buffEvents.some((e) => e.type === 'BUFF_ACTIVATED' && e.kind === 'double_damage'),
      ).toBe(true);

      // Reject re-selecting double_damage in same turn
      engine.selectWeapon('double_damage');
      expect(engine.selectedWeapon).toBe('bazooka');

      // Fire identical Bazooka shot directly into enemy
      active.aimYaw = Math.PI / 2;
      active.aimPitch = (4 * Math.PI) / 180;
      stepTicks(engine, 30, { ...IDLE, fireHeld: true });
      stepTicks(engine, 1, IDLE);

      // CRITICAL: proj.maxDamage must NOT be pre-multiplied at spawn!
      expect(engine.projectiles.length).toBe(1);
      expect(engine.projectiles[0].maxDamage).toBe(45);

      let enemyDamage = 0;
      for (let i = 0; i < 300 && engine.phase === 'RESOLVING'; i++) {
        engine.step(IDLE, FIXED_DT);
        for (const ev of engine.drainEvents()) {
          if (ev.type === 'UNIT_DAMAGED' && ev.unitId === enemy.id && ev.source === 'bazooka') {
            enemyDamage = ev.damage;
          }
        }
      }

      // Direct hit on Bazooka (45 base -> exact 90 with 2x, NOT 180!)
      expect(enemyDamage).toBe(normalDamage * 2);
      expect(enemyDamage).toBe(90);
      expect(enemy.hp).toBe(60);
      expect(engine.phase).toBe('TURN_END');
      expect(engine.damageMultiplier).toBe(1);
    });

    it('deals exact 2x damage on Shotgun (25 -> 50) and Sniper (45 -> 90)', () => {
      // Shotgun 2x test
      const shotSetup = setupArena();
      const sActive = shotSetup.engine.getActiveUnit()!;
      const sEnemy = shotSetup.engine.units.find((u) => u.teamIndex !== sActive.teamIndex)!;
      sEnemy.pos = { x: 45.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
      sActive.aimYaw = Math.PI / 2;
      sActive.aimPitch = 0;

      shotSetup.engine.selectWeapon('double_damage');
      stepTicks(shotSetup.engine, 1, { ...IDLE, fireHeld: true });
      stepTicks(shotSetup.engine, 1, IDLE);
      shotSetup.engine.selectWeapon('shotgun');
      stepTicks(shotSetup.engine, 1, { ...IDLE, fireHeld: true });
      expect(effectiveHp(sEnemy)).toBe(50); // 100 - (25 * 2)

      // Sniper 2x test
      const snipSetup = setupArena();
      const nActive = snipSetup.engine.getActiveUnit()!;
      const nEnemy = snipSetup.engine.units.find((u) => u.teamIndex !== nActive.teamIndex)!;
      nEnemy.pos = { x: 75.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
      nActive.aimYaw = Math.PI / 2;
      nActive.aimPitch = 0;

      snipSetup.engine.selectWeapon('double_damage');
      stepTicks(snipSetup.engine, 1, { ...IDLE, fireHeld: true });
      stepTicks(snipSetup.engine, 1, IDLE);
      snipSetup.engine.selectWeapon('sniper');
      stepTicks(snipSetup.engine, 1, { ...IDLE, fireHeld: true });
      expect(effectiveHp(nEnemy)).toBe(10); // 100 - (45 * 2)
    });

    it('does NOT double fall damage or poison damage', () => {
      // 1. Fall damage test: compare identical 20-voxel drop with vs without Overcharge
      const normalFall = setupArena({}, makeCliffGrid(), 34);
      const nfActive = normalFall.engine.getActiveUnit()!;
      nfActive.pos = { x: 50.5, y: 35 + UNIT_COLLISION_RADIUS, z: 64.5 };
      nfActive.grounded = false;
      nfActive.fallStartY = nfActive.pos.y;
      stepTicks(normalFall.engine, 120, IDLE);
      const normalFallDmg = 100 - nfActive.hp;
      expect(normalFallDmg).toBeGreaterThan(0);

      const overchargeFall = setupArena({}, makeCliffGrid(), 34);
      const ofActive = overchargeFall.engine.getActiveUnit()!;
      overchargeFall.engine.selectWeapon('double_damage');
      stepTicks(overchargeFall.engine, 1, { ...IDLE, fireHeld: true });
      stepTicks(overchargeFall.engine, 1, IDLE);
      expect(overchargeFall.engine.damageMultiplier).toBe(2);

      ofActive.pos = { x: 50.5, y: 35 + UNIT_COLLISION_RADIUS, z: 64.5 };
      ofActive.grounded = false;
      ofActive.fallStartY = ofActive.pos.y;
      stepTicks(overchargeFall.engine, 120, IDLE);
      const overchargeFallDmg = 100 - ofActive.hp;
      expect(overchargeFallDmg).toBe(normalFallDmg);

      // 2. Mustard Gas poison damage test: cloud entry is status-only; the single turn-end tick is cloud 5 + poison 5 = 10 (not doubled to 20)
      const gasSetup = setupArena();
      const gActive = gasSetup.engine.getActiveUnit()!;
      const gEnemy = gasSetup.engine.units.find((u) => u.teamIndex !== gActive.teamIndex)!;
      gEnemy.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 64.5 };
      gActive.aimYaw = Math.PI / 2;
      gActive.aimPitch = 0;

      gasSetup.engine.selectWeapon('double_damage');
      stepTicks(gasSetup.engine, 1, { ...IDLE, fireHeld: true });
      stepTicks(gasSetup.engine, 1, IDLE);

      gasSetup.engine.selectWeapon('mustard_gas');
      gasSetup.engine.fuseSeconds = 1;
      stepTicks(gasSetup.engine, 4, { ...IDLE, fireHeld: true });
      stepTicks(gasSetup.engine, 1, IDLE);

      const poisonDamages: number[] = [];
      for (let i = 0; i < 360 && gasSetup.engine.phase === 'RESOLVING'; i++) {
        gasSetup.engine.step(IDLE, FIXED_DT);
        for (const ev of gasSetup.engine.drainEvents()) {
          if (ev.type === 'UNIT_DAMAGED' && ev.unitId === gEnemy.id && ev.source === 'poison') {
            poisonDamages.push(ev.damage);
          }
        }
      }
      // Also capture TURN_END poison tick
      for (const ev of gasSetup.engine.drainEvents()) {
        if (ev.type === 'UNIT_DAMAGED' && ev.unitId === gEnemy.id && ev.source === 'poison') {
          poisonDamages.push(ev.damage);
        }
      }
      expect(poisonDamages).toEqual([10]);
    });
  });
});
