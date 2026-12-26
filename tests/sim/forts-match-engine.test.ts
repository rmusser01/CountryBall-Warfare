import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { generateFortArena } from '../../src/sim/voxel/FortMapGenerator';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type CustomSpawnPin,
  type FortBuildingState,
  type FortSlotState,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
} from '../../src/sim/game/Types';
import { FORT_BUILDING_DEFS } from '../../src/sim/game/FortBlueprints';
import {
  FORT_REPAIR_COOLDOWN_ROUNDS,
  FORT_WONDER_ROUNDS,
} from '../../src/sim/game/FortSystem';
import { WEAPONS } from '../../src/sim/game/Weapons';

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function makeFortsConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'forts-engine-seed-1',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    gameMode: 'forts',
    fortTemplate: 'twin_citadels',
    mapSize: 'small',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    superWeapons: 'crates',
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

function makeThreeTeamFortsConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return makeFortsConfig({
    seed: 'forts-3team-seed',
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
      {
        name: 'Gold',
        color: '#ffb703',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['germany', 'japan'],
      },
    ],
    ...overrides,
  });
}

function stepUntil(
  engine: MatchEngine,
  predicate: () => boolean,
  maxSeconds = 25,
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

function advanceToActing(engine: MatchEngine): SimEvent[] {
  return stepUntil(engine, () => engine.phase === 'ACTING' || engine.phase === 'MATCH_OVER', 6);
}

function skipAndAdvanceToNextActing(engine: MatchEngine): SimEvent[] {
  const events: SimEvent[] = [];
  if (engine.phase === 'TURN_INTRO') {
    events.push(...advanceToActing(engine));
  }
  if (engine.phase === 'MATCH_OVER') return events;
  const prevTeam = engine.activeTeamIndex;
  const prevTurn = engine.turnCount;
  engine.skipTurn();
  events.push(...engine.drainEvents());
  events.push(
    ...stepUntil(
      engine,
      () =>
        engine.phase === 'MATCH_OVER' ||
        (engine.phase === 'ACTING' &&
          (engine.turnCount > prevTurn || engine.activeTeamIndex !== prevTeam)),
      10,
    ),
  );
  return events;
}

function findOpenConnectedSlot(
  engine: MatchEngine,
  teamIndex: number,
  predicate: (s: FortSlotState) => boolean = () => true,
): FortSlotState {
  const forts = engine.forts!;
  const slot = forts.slots.find(
    (s) =>
      !s.isKeep &&
      !s.destroyed &&
      s.buildingId === null &&
      s.ruinCooldown === 0 &&
      s.connectedTeams.includes(teamIndex) &&
      predicate(s),
  );
  if (!slot) {
    throw new Error(`No open connected slot found for team ${teamIndex}`);
  }
  return slot;
}

function getTeamKeep(engine: MatchEngine, teamIndex: number): FortBuildingState {
  const keep = engine.forts!.buildings.find(
    (b) => b.kind === 'keep' && b.teamIndex === teamIndex,
  );
  if (!keep) {
    throw new Error(`Keep not found for team ${teamIndex}`);
  }
  return keep;
}

/** Team 0's ball stands in the open in front of a Team 1 turret, with Team 0 to act. */
function setupTurretAmbush(overrides: Partial<MatchConfig> = {}) {
  const engine = new MatchEngine(makeFortsConfig({ fogOfWar: false, ...overrides }));
  advanceToActing(engine);

  // Skip Team 0 Turn 1 -> Team 1 builds an Artillery Turret on a connected slot
  skipAndAdvanceToNextActing(engine);
  expect(engine.activeTeamIndex).toBe(1);
  const turretSlot = findOpenConnectedSlot(engine, 1);
  expect(engine.fortActionBuild(turretSlot.id, 'turret')).toBe(true);
  const turret = engine.forts!.buildings.find((b) => b.slotId === turretSlot.id)!;

  // Move Team 1's units far away from the target area so friendly-fire check passes
  const keep1 = getTeamKeep(engine, 1);
  for (const u of engine.units.filter((u) => u.teamIndex === 1)) {
    u.pos = { x: keep1.pos.x + 8, y: keep1.pos.y + 2, z: keep1.pos.z };
  }

  // Advance to Team 0's turn
  skipAndAdvanceToNextActing(engine);
  expect(engine.activeTeamIndex).toBe(0);

  // Place Team 0's active unit on open flat ground ~16v in front of Team 1's turret (clear LOS, within 32v range, > blastRadius+2 away from turret & Team 1 units)
  const active0 = engine.getActiveUnit()!;
  const targetX = Math.max(8, Math.min(engine.grid.sizeX - 9, Math.floor(turret.pos.x) - 16));
  const targetZ = Math.floor(turret.pos.z);
  // Ensure a solid dry platform at targetX, targetZ and clear sky along the arc
  const platY = Math.max(Math.ceil(engine.waterLevel) + 4, turretSlot.y - 1);
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let y = 1; y <= platY; y++) {
        engine.grid.set(targetX + dx, y, targetZ + dz, VoxelMaterial.ROCK);
      }
      for (let y = platY + 1; y < engine.grid.sizeY; y++) {
        engine.grid.set(targetX + dx, y, targetZ + dz, VoxelMaterial.AIR);
      }
    }
  }
  // Clear any intervening voxels above platY + 1 between turret muzzle and target
  const minClearX = Math.min(targetX, turretSlot.x - 3);
  const maxClearX = Math.max(targetX, turretSlot.x - 3);
  for (let x = minClearX; x <= maxClearX; x++) {
    for (let z = targetZ - 2; z <= targetZ + 2; z++) {
      for (let y = platY + 1; y < engine.grid.sizeY; y++) {
        engine.grid.set(x, y, z, VoxelMaterial.AIR);
      }
    }
  }

  active0.pos = { x: targetX + 0.5, y: platY + 1 + UNIT_COLLISION_RADIUS, z: targetZ + 0.5 };
  active0.vel = { x: 0, y: 0, z: 0 };
  active0.grounded = true;
  active0.settled = true;
  return { engine, active0 };
}

describe('MatchEngine — Forts Mode Integration', () => {
  it('keeps Classic Skirmish completely unaffected (engine.forts === null and classic starter ammo)', () => {
    const classicDefault = new MatchEngine(
      makeFortsConfig({ gameMode: undefined, fortTemplate: undefined }),
    );
    const classicExplicit = new MatchEngine(
      makeFortsConfig({ gameMode: 'classic', fortTemplate: undefined }),
    );

    for (const engine of [classicDefault, classicExplicit]) {
      expect(engine.forts).toBeNull();
      expect(engine.getFortFocusPoint()).toBeNull();
      advanceToActing(engine);
      expect(engine.fortActionBuild('t0_s1', 'watchtower')).toBe(false);
      expect(engine.fortActionUpgrade('fort_keep_t0')).toBe(false);
      expect(engine.fortActionRepair('fort_keep_t0')).toBe(false);
      // Classic ammo: shotgun is unlimited, cluster & dynamite are positive
      expect(engine.teams[0].ammo.shotgun).toBe(Infinity);
      expect(engine.teams[0].ammo.cluster).toBeGreaterThan(0);
      expect(engine.teams[0].ammo.dynamite).toBeGreaterThan(0);
    }
  });

  it('boots Forts Siege with procedural Fort arena, stamped Keeps, courtyard spawns, Forts starter kit, and Watchtower/Wonder Fog vision', () => {
    const engine = new MatchEngine(
      makeFortsConfig({
        fogOfWar: true,
        fogVisionRadius: 20,
      }),
    );

    expect(engine.forts).not.toBeNull();
    const forts = engine.forts!;
    const keeps = forts.buildings.filter((b) => b.kind === 'keep');
    expect(keeps).toHaveLength(2);
    for (const keep of keeps) {
      expect(keep.alive).toBe(true);
      expect(keep.hp).toBe(FORT_BUILDING_DEFS.keep.hpByLevel[1]);
      expect(keep.maxHp).toBe(350);
    }

    // Courtyard spawns: all units alive, dry, and near their home Keep (not on enemy island)
    for (const unit of engine.units) {
      expect(unit.alive).toBe(true);
      expect(unit.pos.y).toBeGreaterThan(engine.waterLevel + UNIT_COLLISION_RADIUS);
      const ownKeep = getTeamKeep(engine, unit.teamIndex);
      const enemyKeep = getTeamKeep(engine, 1 - unit.teamIndex);
      const distOwn = Math.hypot(unit.pos.x - ownKeep.pos.x, unit.pos.z - ownKeep.pos.z);
      const distEnemy = Math.hypot(unit.pos.x - enemyKeep.pos.x, unit.pos.z - enemyKeep.pos.z);
      expect(distOwn).toBeLessThan(distEnemy);
    }

    // Forts starter kit
    const ammo = engine.teams[0].ammo;
    expect(ammo.bazooka).toBe(Infinity);
    expect(ammo.grenade).toBe(Infinity);
    expect(ammo.blowtorch).toBe(Infinity);
    expect(ammo.drill).toBe(Infinity);
    expect(ammo.shotgun).toBe(3);
    expect(ammo.mortar).toBe(1);
    expect(ammo.cluster).toBe(0);
    expect(ammo.sniper).toBe(0);
    expect(ammo.radar).toBe(0);

    // Move Team 0 units back behind their Keep so a forward Watchtower demonstrably expands Fog of War
    advanceToActing(engine);
    const keep0 = getTeamKeep(engine, 0);
    const s1 = findOpenConnectedSlot(engine, 0);
    const dirX = Math.sign(engine.grid.sizeX * 0.5 - keep0.pos.x) || 1;
    const rearX = Math.max(4, Math.min(engine.grid.sizeX - 5, keep0.pos.x - dirX * 10));
    const rearSurfY = engine.grid.getSurfaceY(rearX, keep0.pos.z);
    for (const u of engine.units.filter((u) => u.teamIndex === 0)) {
      u.pos = { x: rearX, y: Math.max(engine.waterLevel + 4, rearSurfY + 2), z: keep0.pos.z };
      u.vel = { x: 0, y: 0, z: 0 };
      u.grounded = true;
      u.settled = true;
    }
    engine.step(IDLE_INPUT, FIXED_DT);

    // Probe a point 25v further toward map center from s1 (beyond rear units' ~23v radius, inside Watchtower's 26+elev radius)
    const probePos = { x: s1.x + dirX * 25, y: s1.y, z: s1.z };

    // Verify Watchtower expands Fog of War on the exact same tick
    expect(engine.fog.isPointVisible(0, probePos)).toBe(false);
    expect(engine.fortActionBuild(s1.id, 'watchtower')).toBe(true);
    expect(engine.fog.isPointVisible(0, probePos)).toBe(true);
    expect(engine.teams[0].ammo.sniper).toBe(2);
    expect(engine.teams[0].ammo.radar).toBe(1);

    // Build a 2nd building on next Team 0 turn, then a Wonder on the turn after -> globally revealed to Team 1!
    skipAndAdvanceToNextActing(engine); // Team 1
    skipAndAdvanceToNextActing(engine); // Team 0
    const s2 = findOpenConnectedSlot(engine, 0);
    expect(engine.fortActionBuild(s2.id, 'depot')).toBe(true);

    skipAndAdvanceToNextActing(engine); // Team 1
    skipAndAdvanceToNextActing(engine); // Team 0
    const s3 = findOpenConnectedSlot(engine, 0);
    expect(engine.fog.isPointVisible(1, { x: s3.x + 0.5, y: s3.y, z: s3.z + 0.5 })).toBe(false);
    expect(engine.fortActionBuild(s3.id, 'wonder')).toBe(true);
    // Wonder is immediately revealed globally to Team 1 on the exact same tick!
    expect(engine.fog.isPointVisible(1, { x: s3.x + 0.5, y: s3.y, z: s3.z + 0.5 })).toBe(true);
  });

  it('defaults Forts mapSize to medium when omitted', () => {
    const engine = new MatchEngine(makeFortsConfig({ mapSize: undefined }));
    expect(engine.grid.sizeX).toBe(192);
    expect(engine.grid.sizeZ).toBe(192);
  });

  it('enforces free-action Build/Upgrade/Repair rules during ACTING and blocks invalid phases/states', () => {
    const engine = new MatchEngine(makeFortsConfig());
    const slotA = findOpenConnectedSlot(engine, 0);

    // Rejected during TURN_INTRO
    expect(engine.phase).toBe('TURN_INTRO');
    expect(engine.fortActionBuild(slotA.id, 'watchtower')).toBe(false);

    advanceToActing(engine);
    expect(engine.phase).toBe('ACTING');

    // Rejected while charging a chargeable weapon
    engine.selectWeapon('bazooka');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.isCharging).toBe(true);
    expect(engine.fortActionBuild(slotA.id, 'watchtower')).toBe(false);
    engine.cancelCharge();
    engine.step(IDLE_INPUT, FIXED_DT);

    // Rejected while activeTool !== null (e.g. jetpack active)
    engine.selectWeapon('jetpack');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('jetpack');
    expect(engine.fortActionBuild(slotA.id, 'watchtower')).toBe(false);
    engine.detachJetpack();
    engine.step(IDLE_INPUT, FIXED_DT);

    // Succeeds once during ACTING, emits FORT_BUILDING_BUILT, stays in ACTING
    engine.drainEvents();
    expect(engine.fortActionBuild(slotA.id, 'watchtower')).toBe(true);
    const buildEvents = engine.drainEvents();
    const builtEvent = buildEvents.find((e) => e.type === 'FORT_BUILDING_BUILT');
    expect(builtEvent).toBeDefined();
    expect(engine.phase).toBe('ACTING');
    expect(engine.forts!.fortActionUsedThisTurn).toBe(true);

    // Second fort action on the same turn is rejected
    const slotB = findOpenConnectedSlot(engine, 0);
    expect(engine.fortActionBuild(slotB.id, 'depot')).toBe(false);

    // Player can STILL fire a weapon on the exact same turn!
    engine.selectWeapon('bazooka');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.step({ ...IDLE_INPUT, fireHeld: false }, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');

    // Rejected during RESOLVING
    expect(engine.fortActionBuild(slotB.id, 'depot')).toBe(false);

    // Let turn resolve and cycle back to Team 0 -> test shotgun mid-burst rejection & Upgrade
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 15);
    skipAndAdvanceToNextActing(engine);
    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.forts!.fortActionUsedThisTurn).toBe(false);

    // Upgrade the watchtower built on Turn 1 -> Lv.2, stays in ACTING
    const tower = engine.forts!.buildings.find(
      (b) => b.kind === 'watchtower' && b.teamIndex === 0,
    )!;
    engine.drainEvents();
    expect(engine.fortActionUpgrade(tower.id)).toBe(true);
    const upgradeEvents = engine.drainEvents();
    expect(
      upgradeEvents.some((e) => e.type === 'FORT_BUILDING_BUILT' && e.level === 2),
    ).toBe(true);
    expect(engine.phase).toBe('ACTING');
    expect(engine.forts!.buildings.find((b) => b.id === tower.id)!.level).toBe(2);

    // Next Team 0 turn: test shotgun mid-burst lock blocks fort actions
    skipAndAdvanceToNextActing(engine); // Team 1
    skipAndAdvanceToNextActing(engine); // Team 0
    expect(engine.activeTeamIndex).toBe(0);
    engine.selectWeapon('shotgun');
    const active = engine.getActiveUnit()!;
    active.aimPitch = 1.2; // fire harmlessly into sky
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    stepUntil(engine, () => engine.phase === 'ACTING', 5);
    expect(engine.shotgunShotsLeft).toBe(WEAPONS.shotgun.shotsPerTurn - 1);
    const slotC = findOpenConnectedSlot(engine, 0);
    expect(engine.fortActionBuild(slotC.id, 'bunker')).toBe(false);

    // Damage Keep and repair on next Team 0 turn
    skipAndAdvanceToNextActing(engine); // Team 1
    skipAndAdvanceToNextActing(engine); // Team 0
    const keep0 = getTeamKeep(engine, 0);
    // Fire mortar/bazooka at own keep? Simpler: drop a grenade/sniper shot or fire bazooka at keep wall
    engine.selectWeapon('sniper');
    const u0 = engine.getActiveUnit()!;
    const dx = keep0.pos.x - u0.pos.x;
    const dy = keep0.pos.y + 2 - (u0.pos.y + 0.35);
    const dz = keep0.pos.z - u0.pos.z;
    u0.aimYaw = Math.atan2(dx, dz);
    u0.aimPitch = Math.atan2(dy, Math.hypot(dx, dz));
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 15);
    expect(getTeamKeep(engine, 0).hp).toBeLessThan(350);

    skipAndAdvanceToNextActing(engine); // back to Team 0
    const hpBeforeRepair = getTeamKeep(engine, 0).hp;
    engine.drainEvents();
    expect(engine.fortActionRepair(keep0.id)).toBe(true);
    const repairEvents = engine.drainEvents();
    expect(repairEvents.some((e) => e.type === 'FORT_BUILDING_REPAIRED')).toBe(true);
    expect(getTeamKeep(engine, 0).hp).toBeGreaterThan(hpBeforeRepair);
    expect(engine.forts!.repairCooldownByTeam[0]).toBe(FORT_REPAIR_COOLDOWN_ROUNDS);
    expect(engine.phase).toBe('ACTING');
  });

  it('destroying enemy Keep in 2-team match eliminates enemy units and wins immediately', () => {
    const engine = new MatchEngine(makeFortsConfig({ superWeapons: 'sandbox' }));
    advanceToActing(engine);

    const enemyKeep = getTeamKeep(engine, 1);
    const target = { x: enemyKeep.pos.x, y: enemyKeep.pos.y + 3, z: enemyKeep.pos.z };

    // 3x 500KG bombs (125 siege dmg each -> 375 > 350 HP) destroys the Keep
    const allEvents: SimEvent[] = [];
    for (let strike = 0; strike < 3; strike++) {
      if (engine.phase === 'MATCH_OVER') break;
      if (engine.activeTeamIndex !== 0) {
        allEvents.push(...skipAndAdvanceToNextActing(engine));
      }
      if (engine.winnerTeamIndex !== null) break;
      engine.teams[0].ammo.bomb_500kg = 1;
      engine.selectWeapon('bomb_500kg');
      expect(engine.fireSuperStrike(target)).toBe(true);
      allEvents.push(
        ...stepUntil(
          engine,
          () => engine.phase === 'MATCH_OVER' || engine.phase === 'ACTING',
          20,
        ),
      );
    }

    expect(engine.phase).toBe('MATCH_OVER');
    expect(engine.winnerTeamIndex).toBe(0);
    expect(engine.isDraw).toBe(false);
    expect(allEvents.some((e) => e.type === 'FORT_KEEP_DESTROYED' && e.teamIndex === 1)).toBe(
      true,
    );
    expect(
      allEvents.some(
        (e) =>
          e.type === 'UNIT_DAMAGED' &&
          e.killed === true &&
          e.source === 'fort_keep_collapse',
      ),
    ).toBe(true);
    for (const u of engine.units.filter((u) => u.teamIndex === 1)) {
      expect(u.alive).toBe(false);
      expect(u.hp).toBe(0);
    }
  });

  it('Keep 7x7x2 reinforced core plinth resists Turn-1 500KG Bomb carving while hp > 50%, then cracks and collapses below 50%', () => {
    const engine = new MatchEngine(makeFortsConfig({ superWeapons: 'sandbox' }));
    advanceToActing(engine);

    const enemyKeep = getTeamKeep(engine, 1);
    const keepSlot = engine.forts!.slots.find((s) => s.id === enemyKeep.slotId)!;
    const target = { x: enemyKeep.pos.x, y: enemyKeep.pos.y + 2, z: enemyKeep.pos.z };

    // Strike 1: 500KG Bomb on fresh 350 HP Keep -> drops to 225 HP (> 50%), core plinth survives intact
    engine.selectWeapon('bomb_500kg');
    expect(engine.fireSuperStrike(target)).toBe(true);
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 20);

    const afterStrike1 = getTeamKeep(engine, 1);
    expect(afterStrike1.alive).toBe(true);
    expect(afterStrike1.hp).toBeGreaterThan(afterStrike1.maxHp * 0.5);

    // Core plinth center (keepSlot.x, keepSlot.y, keepSlot.z) must still be solid!
    let solidCoreCount = 0;
    for (let dy = 0; dy <= 1; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (engine.grid.isSolid(keepSlot.x + dx, keepSlot.y + dy, keepSlot.z + dz)) {
            solidCoreCount++;
          }
        }
      }
    }
    expect(solidCoreCount).toBe(7 * 7 * 2);

    // Strike 2: drops Keep below 50% HP (~100/350), still above 0 (core was protected during strike 2 carve, now unprotected)
    skipAndAdvanceToNextActing(engine); // back to Team 0
    engine.teams[0].ammo.bomb_500kg = 1;
    engine.selectWeapon('bomb_500kg');
    expect(engine.fireSuperStrike(target)).toBe(true);
    stepUntil(
      engine,
      () =>
        engine.phase === 'MATCH_OVER' ||
        (engine.phase === 'ACTING' && engine.activeTeamIndex === 1),
      20,
    );

    const afterStrike2 = getTeamKeep(engine, 1);
    expect(afterStrike2.hp).toBeLessThanOrEqual(afterStrike2.maxHp * 0.5);

    // Strike 3 (if still alive): core plinth is no longer protected and Keep collapses cleanly
    if (afterStrike2.alive) {
      skipAndAdvanceToNextActing(engine);
      engine.teams[0].ammo.bomb_500kg = 1;
      engine.selectWeapon('bomb_500kg');
      expect(engine.fireSuperStrike(target)).toBe(true);
      stepUntil(engine, () => engine.phase === 'MATCH_OVER', 20);
    }

    expect(getTeamKeep(engine, 1).alive).toBe(false);
    expect(engine.phase).toBe('MATCH_OVER');
    expect(engine.winnerTeamIndex).toBe(0);
  });

  it('destroying one enemy Keep in a 3-team match eliminates only that team and continues cleanly', () => {
    const engine = new MatchEngine(makeThreeTeamFortsConfig({ superWeapons: 'sandbox' }));
    advanceToActing(engine);

    const team1Keep = getTeamKeep(engine, 1);
    const target = { x: team1Keep.pos.x, y: team1Keep.pos.y + 3, z: team1Keep.pos.z };

    for (let i = 0; i < 3; i++) {
      while (engine.activeTeamIndex !== 0 && engine.phase !== 'MATCH_OVER') {
        skipAndAdvanceToNextActing(engine);
      }
      engine.teams[0].ammo.bomb_500kg = 1;
      engine.selectWeapon('bomb_500kg');
      expect(engine.fireSuperStrike(target)).toBe(true);
      stepUntil(engine, () => engine.phase === 'ACTING' || engine.phase === 'MATCH_OVER', 20);
    }

    expect(getTeamKeep(engine, 1).alive).toBe(false);
    expect(engine.phase).toBe('ACTING');
    expect(engine.winnerTeamIndex).toBeNull();
    expect(engine.getAliveTeamIndices()).toEqual([0, 2]);
    // Turn advanced cleanly to Team 2 (skipping eliminated Team 1)
    expect(engine.activeTeamIndex).toBe(2);
  });

  it('self-Keep destruction during own turn in a 3-team match advances cleanly without soft-lock', () => {
    const engine = new MatchEngine(makeThreeTeamFortsConfig({ superWeapons: 'sandbox' }));
    advanceToActing(engine);

    const ownKeep = getTeamKeep(engine, 0);
    const target = { x: ownKeep.pos.x, y: ownKeep.pos.y + 2, z: ownKeep.pos.z };

    // Soften own Keep first with 2 strikes from Team 0 so it sits at 100 HP (< 125)
    for (let i = 0; i < 2; i++) {
      while (engine.activeTeamIndex !== 0) {
        skipAndAdvanceToNextActing(engine);
      }
      engine.teams[0].ammo.bomb_500kg = 1;
      engine.selectWeapon('bomb_500kg');
      engine.fireSuperStrike(target);
      stepUntil(engine, () => engine.phase === 'ACTING', 20);
    }
    while (engine.activeTeamIndex !== 0) {
      skipAndAdvanceToNextActing(engine);
    }
    expect(getTeamKeep(engine, 0).alive).toBe(true);

    // Move active Team 0 unit next to own Keep and drop Dynamite during ACTING -> enters RETREAT -> blows up own Keep mid-RETREAT!
    const u0 = engine.getActiveUnit()!;
    u0.pos = { x: ownKeep.pos.x, y: ownKeep.bounds.maxY + 2.5, z: ownKeep.pos.z };
    u0.vel = { x: 0, y: 0, z: 0 };
    engine.teams[0].ammo.dynamite = 1;
    engine.teams[0].ammo.double_damage = 1;
    engine.selectWeapon('double_damage');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.step(IDLE_INPUT, FIXED_DT);

    engine.selectWeapon('dynamite');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');

    // Step forward — Dynamite detonates during RETREAT/RESOLVING, destroys own Keep, eliminates Team 0, and cleanly reaches Team 1's ACTING turn
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 20);
    expect(getTeamKeep(engine, 0).alive).toBe(false);
    expect(engine.getAliveTeamIndices()).toEqual([1, 2]);
    expect(engine.phase).toBe('ACTING');
    expect(engine.activeTeamIndex).toBe(1);
  });

  it('Wonder 3-round countdown short-circuits directly to MATCH_OVER (never enters TURN_INTRO) and pauses when isolated', () => {
    const engine = new MatchEngine(makeFortsConfig({ superWeapons: 'sandbox' }));
    advanceToActing(engine);

    // Team 0 builds 2 prerequisite buildings on slots connected to Keep: t0_s1 and t0_s2
    expect(engine.fortActionBuild('t0_s1', 'depot')).toBe(true);
    skipAndAdvanceToNextActing(engine); // Team 1
    skipAndAdvanceToNextActing(engine); // Team 0
    expect(engine.fortActionBuild('t0_s2', 'watchtower')).toBe(true);

    // Build Wonder on t0_s3 (connected through t0_s1!)
    skipAndAdvanceToNextActing(engine); // Team 1
    skipAndAdvanceToNextActing(engine); // Team 0
    engine.drainEvents();
    expect(engine.fortActionBuild('t0_s3', 'wonder')).toBe(true);
    const buildEvs = engine.drainEvents();
    expect(
      buildEvs.some(
        (e) =>
          e.type === 'FORT_WONDER_TICK' &&
          e.teamIndex === 0 &&
          e.turnsLeft === FORT_WONDER_ROUNDS,
      ),
    ).toBe(true);
    expect(engine.forts!.wonderTurnsLeftByTeam[0]).toBe(3);

    // Round +1: Team 0 turn start ticks 3 -> 2
    skipAndAdvanceToNextActing(engine); // Team 1
    const tick2Evs = skipAndAdvanceToNextActing(engine); // Team 0
    expect(
      tick2Evs.some((e) => e.type === 'FORT_WONDER_TICK' && e.teamIndex === 0 && e.turnsLeft === 2),
    ).toBe(true);
    expect(engine.forts!.wonderTurnsLeftByTeam[0]).toBe(2);

    // Isolate the Wonder by destroying t0_s1 depot AND ensure t0_s4 has no building (t0_s3 neighbors are t0_s1, t0_s4, t0_s5)
    skipAndAdvanceToNextActing(engine); // Team 1's turn
    const depot = engine.forts!.buildings.find((b) => b.slotId === 't0_s1')!;
    engine.teams[1].ammo.bomb_500kg = 2;
    engine.selectWeapon('bomb_500kg');
    engine.fireSuperStrike({ x: depot.pos.x, y: depot.pos.y + 1, z: depot.pos.z });
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 0, 20);

    // Depot collapsed -> Wonder on t0_s3 is now isolated -> countdown PAUSED at 2!
    const wonderAfterIso = engine.forts!.buildings.find((b) => b.kind === 'wonder')!;
    expect(wonderAfterIso.alive).toBe(true);
    expect(wonderAfterIso.isolated).toBe(true);
    expect(engine.forts!.wonderTurnsLeftByTeam[0]).toBe(2);

    // Reconnect Wonder by building on t0_s4 (connected to t0_s2 watchtower -> links to t0_s3!)
    expect(engine.fortActionBuild('t0_s4', 'bunker')).toBe(true);
    expect(engine.forts!.buildings.find((b) => b.kind === 'wonder')!.isolated).toBe(false);

    // Next Team 0 turn: ticks 2 -> 1
    skipAndAdvanceToNextActing(engine); // Team 1
    const tick1Evs = skipAndAdvanceToNextActing(engine); // Team 0
    expect(
      tick1Evs.some((e) => e.type === 'FORT_WONDER_TICK' && e.teamIndex === 0 && e.turnsLeft === 1),
    ).toBe(true);
    expect(engine.forts!.wonderTurnsLeftByTeam[0]).toBe(1);

    // Final Team 0 turn start: ticks 1 -> 0 and SHORT-CIRCUITS directly to MATCH_OVER!
    skipAndAdvanceToNextActing(engine); // Team 1
    engine.drainEvents();
    engine.skipTurn(); // end Team 1's turn -> triggers Team 0's turn start
    const finalEvs = stepUntil(engine, () => engine.phase === 'MATCH_OVER', 10);

    expect(engine.phase).toBe('MATCH_OVER');
    expect(engine.winnerTeamIndex).toBe(0);
    expect(engine.isDraw).toBe(false);
    expect(
      finalEvs.some((e) => e.type === 'FORT_WONDER_TICK' && e.teamIndex === 0 && e.turnsLeft === 0),
    ).toBe(true);
    expect(
      finalEvs.some((e) => e.type === 'MATCH_ENDED' && e.winnerTeamIndex === 0 && !e.isDraw),
    ).toBe(true);
    // Short-circuit: NEVER emitted TURN_STARTED for Team 0's final turn!
    expect(finalEvs.some((e) => e.type === 'TURN_STARTED' && e.teamIndex === 0)).toBe(false);
  });

  it('Bunker overhead shelter reduces real triggerExplosion and direct damage, and blasting roof removes the bonus', () => {
    // Run two identical scenarios: intact Bunker roof vs roof voxels removed
    const runBlastInBunker = (stripRoof: boolean): { blastDmg: number; directDmg: number } => {
      const engine = new MatchEngine(makeFortsConfig());
      advanceToActing(engine);

      const slot = findOpenConnectedSlot(engine, 0);
      expect(engine.fortActionBuild(slot.id, 'bunker')).toBe(true);
      const bunker = engine.forts!.buildings.find((b) => b.slotId === slot.id)!;

      // Place a Team 1 unit safely inside the Bunker's interior AABB
      const victim = engine.units.find((u) => u.teamIndex === 1)!;
      victim.pos = { x: slot.x + 0.5, y: slot.y + 1.2, z: slot.z + 0.5 };
      victim.vel = { x: 0, y: 0, z: 0 };
      victim.grounded = true;
      victim.settled = true;

      if (stripRoof) {
        // Blast/remove the overhead roof column above the victim
        const ux = Math.floor(victim.pos.x);
        const uz = Math.floor(victim.pos.z);
        for (let y = Math.ceil(victim.pos.y); y <= bunker.bounds.maxY + 1; y++) {
          engine.grid.set(ux, y, uz, VoxelMaterial.AIR);
        }
      }

      const hpBeforeBlast = victim.hp;
      // Spawn a small-radius explosive at doorway (radius 2.2 won't collapse the 200 HP bunker,
      // but damageRadius = 2.2 * 1.35 + 0.75 = 3.72 cleanly hits the victim inside)
      engine.projectiles.push({
        id: 'test_blast',
        weaponId: 'grenade',
        ownerId: engine.getActiveUnit()!.id,
        pos: { x: slot.x + 0.5, y: slot.y + 1.2, z: slot.z + 2.4 },
        vel: { x: 0, y: 0, z: 0 },
        fuse: 0.05,
        age: 0,
        bounces: false,
        windFactor: 0,
        blastRadius: 2.2,
        maxDamage: 50,
        knockbackStrength: 0,
      });
      const active = engine.getActiveUnit()!;
      active.aimPitch = 1.45;
      engine.selectWeapon('bazooka');
      engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
      engine.step({ ...IDLE_INPUT, fireHeld: false }, FIXED_DT);

      stepUntil(engine, () => !engine.projectiles.some((p) => p.id === 'test_blast'), 2);
      // Confirm bunker stayed standing so we measure pure explosion reduction
      expect(engine.forts!.buildings.find((b) => b.id === bunker.id)!.alive).toBe(true);
      const blastDmg = hpBeforeBlast - effectiveHp(victim);

      // Also test direct hitscan damage (shotgun) on next Team 0 turn with victim still in bunker
      stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 15);
      skipAndAdvanceToNextActing(engine); // Team 0
      victim.pos = { x: slot.x + 0.5, y: slot.y + 1.2, z: slot.z + 0.5 };
      victim.vel = { x: 0, y: 0, z: 0 };
      const shooter = engine.getActiveUnit()!;
      shooter.pos = { x: slot.x + 0.5, y: slot.y + 1.2, z: slot.z + 3.2 };
      shooter.vel = { x: 0, y: 0, z: 0 };
      shooter.aimYaw = Math.PI; // -Z straight through open front doorway into victim
      shooter.aimPitch = 0;

      const hpBeforeDirect = victim.hp;
      engine.selectWeapon('shotgun');
      engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
      const directDmg = hpBeforeDirect - effectiveHp(victim);

      return { blastDmg, directDmg };
    };

    const sheltered = runBlastInBunker(false);
    const exposed = runBlastInBunker(true);

    expect(sheltered.blastDmg).toBeGreaterThan(0);
    expect(exposed.blastDmg).toBeGreaterThan(sheltered.blastDmg);
    expect(sheltered.blastDmg).toBe(Math.round(exposed.blastDmg * 0.65));

    expect(sheltered.directDmg).toBeGreaterThan(0);
    expect(exposed.directDmg).toBeGreaterThan(sheltered.directDmg);
    expect(sheltered.directDmg).toBe(Math.round(exposed.directDmg * 0.65));
  });

  it('applies voxel damage to Fort buildings from hitscan SMG and Blowtorch excavates Keep core plinth', () => {
    const engine = new MatchEngine(makeFortsConfig());
    advanceToActing(engine);

    const slot = findOpenConnectedSlot(engine, 0);
    expect(engine.fortActionBuild(slot.id, 'depot')).toBe(true);
    const depot = engine.forts!.buildings.find((b) => b.slotId === slot.id)!;
    const hpBefore = depot.hp;

    // Position Team 0 active unit facing the Depot wall and fire SMG
    const u0 = engine.getActiveUnit()!;
    u0.pos = { x: depot.bounds.maxX + 4.5, y: depot.bounds.minY + 2.0, z: depot.pos.z };
    u0.vel = { x: 0, y: 0, z: 0 };
    u0.aimYaw = Math.atan2(depot.pos.x - u0.pos.x, depot.pos.z - u0.pos.z);
    u0.aimPitch = 0;

    engine.selectWeapon('smg');
    engine.drainEvents();
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    const evs = stepUntil(engine, () => engine.phase !== 'ACTING', 3);

    const hpAfter = engine.forts!.buildings.find((b) => b.id === depot.id)!.hp;
    expect(hpAfter).toBeLessThan(hpBefore);
    expect(evs.some((e) => e.type === 'FORT_BUILDING_DAMAGED' && e.buildingId === depot.id)).toBe(
      true,
    );

    // Also test Battle Axe melee cleave against a Fort wall on Team 1's turn
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 15);
    const keep1 = getTeamKeep(engine, 1);
    const keep1Slot = engine.forts!.slots.find((s) => s.id === keep1.slotId)!;
    const keep1HpBefore = keep1.hp;
    expect(keep1HpBefore).toBe(350);

    // First verify Battle Axe cleave damages the Keep wall
    const u1 = engine.getActiveUnit()!;
    u1.pos = { x: keep1.bounds.minX - 1.5, y: keep1Slot.y + 1.5, z: keep1.pos.z };
    u1.vel = { x: 0, y: 0, z: 0 };
    u1.aimYaw = Math.PI * 0.5; // +X into Keep outer wall
    u1.aimPitch = 0;
    engine.selectWeapon('battle_axe');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(getTeamKeep(engine, 1).hp).toBeLessThan(keep1HpBefore);

    // Next Team 1 turn: verify Blowtorch excavates Keep core plinth even while Keep hp > 50%
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 0, 15);
    skipAndAdvanceToNextActing(engine); // back to Team 1
    expect(getTeamKeep(engine, 1).hp).toBeGreaterThan(350 * 0.5);

    const u1Torch = engine.getActiveUnit()!;
    // Place u1 right outside core plinth edge at plinth y level, facing directly into core plinth
    u1Torch.pos = { x: keep1Slot.x - 4.0, y: keep1Slot.y + 0.8, z: keep1Slot.z + 0.5 };
    u1Torch.vel = { x: 0, y: 0, z: 0 };
    u1Torch.aimYaw = Math.PI * 0.5; // +X into core plinth
    u1Torch.aimPitch = 0;

    let coreBefore = 0;
    for (let dy = 0; dy <= 1; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (engine.grid.isSolid(keep1Slot.x + dx, keep1Slot.y + dy, keep1Slot.z + dz)) {
            coreBefore++;
          }
        }
      }
    }

    engine.selectWeapon('blowtorch');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    for (let i = 0; i < 40; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
    }

    let coreAfter = 0;
    for (let dy = 0; dy <= 1; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (engine.grid.isSolid(keep1Slot.x + dx, keep1Slot.y + dy, keep1Slot.z + dz)) {
            coreAfter++;
          }
        }
      }
    }
    expect(coreAfter).toBeLessThan(coreBefore);
  });

  it('holds Turret overwatch until the retreat window is over', () => {
    const { engine } = setupTurretAmbush({ retreatSeconds: 5 });
    engine.selectWeapon('airstrike');
    engine.teams[0].ammo.airstrike = 1;
    engine.selectWeapon('airstrike');
    engine.drainEvents();
    expect(engine.fireAirstrike({ x: 8, y: engine.waterLevel, z: 8 }, 0)).toBe(true);

    let turretFiredBeforeWindow = false;
    for (let i = 0; i < 900 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
      turretFiredBeforeWindow ||= engine.drainEvents().some((e) => e.type === 'FORT_TURRET_FIRE');
    }
    expect(engine.phase).toBe('RETREAT');
    expect(turretFiredBeforeWindow).toBe(false);

    const events: SimEvent[] = [];
    for (let i = 0; i < 900 && engine.phase !== 'TURN_END'; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
      events.push(...engine.drainEvents());
    }
    expect(events.some((e) => e.type === 'FORT_TURRET_FIRE')).toBe(true);
  });

  it.each(['jump', 'jetpack'])(
    'a turret does not fire at a ball that ran out of time in the air: %s',
    (how) => {
      const { engine, active0 } = setupTurretAmbush();
      if (how === 'jump') {
        engine.step({ ...IDLE_INPUT, jump: true }, FIXED_DT);
      } else {
        engine.teams[0].ammo.jetpack = 1;
        engine.selectWeapon('jetpack');
        engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
        expect(engine.activeTool?.kind).toBe('jetpack');
        active0.pos.y += 3;
        active0.grounded = false;
        active0.settled = false;
      }
      expect(active0.grounded).toBe(false);
      engine.drainEvents();
      engine.turnTimer = FIXED_DT;
      const events = stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 15);
      expect(engine.activeTeamIndex).toBe(1);
      expect(events.some((e) => e.type === 'FORT_TURRET_FIRE')).toBe(false);
    },
  );

  it('fires real Turret overwatch shell with isTurretShell and ownerTeamIndex during RESOLVING and credits totalDamageByTeam', () => {
    const { engine, active0 } = setupTurretAmbush();

    const hpBefore = active0.hp;
    const dmgStatBefore = engine.stats.totalDamageByTeam[1];

    // Team 0 fires a harmless Sniper shot straight up into the sky -> enters RESOLVING with 0 projectiles
    engine.teams[0].ammo.sniper = 1;
    engine.selectWeapon('sniper');
    active0.aimPitch = 1.45;
    engine.drainEvents();
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');

    let sawTelegraphFocus = false;
    let sawTurretProjectile = false;
    let observedOwnerTeam: number | undefined;
    const resolveEvents: SimEvent[] = [];

    for (let i = 0; i < 600; i++) {
      if (engine.phase !== 'RESOLVING') break;
      engine.step(IDLE_INPUT, FIXED_DT);
      resolveEvents.push(...engine.drainEvents());

      if (engine.getFortFocusPoint() !== null) {
        sawTelegraphFocus = true;
      }
      const turretProj = engine.projectiles.find((p) => p.isTurretShell);
      if (turretProj) {
        sawTurretProjectile = true;
        observedOwnerTeam = turretProj.ownerTeamIndex;
      }
    }

    expect(resolveEvents.some((e) => e.type === 'FORT_TURRET_FIRE' && e.teamIndex === 1)).toBe(
      true,
    );
    expect(sawTelegraphFocus).toBe(true);
    expect(sawTurretProjectile).toBe(true);
    expect(observedOwnerTeam).toBe(1);
    expect(active0.hp).toBeLessThan(hpBefore);
    // The knocked ball skids off its small platform into the sea afterwards; only the shell's hit is credited.
    const turretHits = resolveEvents.filter(
      (e): e is Extract<SimEvent, { type: 'UNIT_DAMAGED' }> =>
        e.type === 'UNIT_DAMAGED' && e.unitId === active0.id && e.source === 'fort_turret',
    );
    expect(turretHits.length).toBeGreaterThan(0);
    const dealt = turretHits.reduce((sum, e) => sum + e.damage, 0);
    expect(engine.stats.totalDamageByTeam[1]).toBe(dmgStatBefore + dealt);
  });

  it('Sudden Death -15% degradation runs BEFORE Wonder tick so a collapsing Wonder on Turn 3 does not win', () => {
    // Round 1: build depot (t0_s1); Round 2: build watchtower (t0_s2); Round 3: build wonder (t0_s3, turns=3);
    // Round 4: wonder ticks 3->2; Round 5: wonder ticks 2->1; Round 6: Sudden Death triggers BEFORE wonder ticks 1->0!
    const engine = new MatchEngine(
      makeFortsConfig({
        suddenDeathRound: 6,
        superWeapons: 'sandbox',
      }),
    );
    advanceToActing(engine);

    // Round 1 Team 0
    expect(engine.roundNumber).toBe(1);
    expect(engine.fortActionBuild('t0_s1', 'depot')).toBe(true);
    skipAndAdvanceToNextActing(engine); // R1 T1
    skipAndAdvanceToNextActing(engine); // R2 T0

    // Round 2 Team 0
    expect(engine.roundNumber).toBe(2);
    expect(engine.fortActionBuild('t0_s2', 'watchtower')).toBe(true);
    skipAndAdvanceToNextActing(engine); // R2 T1
    skipAndAdvanceToNextActing(engine); // R3 T0

    // Round 3 Team 0: build Wonder (3 turns left)
    expect(engine.roundNumber).toBe(3);
    expect(engine.fortActionBuild('t0_s3', 'wonder')).toBe(true);
    expect(engine.forts!.wonderTurnsLeftByTeam[0]).toBe(3);

    skipAndAdvanceToNextActing(engine); // R3 T1
    skipAndAdvanceToNextActing(engine); // R4 T0 -> Wonder ticks 3 -> 2
    expect(engine.roundNumber).toBe(4);
    expect(engine.forts!.wonderTurnsLeftByTeam[0]).toBe(2);

    skipAndAdvanceToNextActing(engine); // R4 T1
    skipAndAdvanceToNextActing(engine); // R5 T0 -> Wonder ticks 2 -> 1
    expect(engine.roundNumber).toBe(5);
    expect(engine.forts!.wonderTurnsLeftByTeam[0]).toBe(1);

    // Round 5 Team 1 damages Team 0's Wonder down to <= 42 HP (15% of 280) using 2x 500KG (Wait: 125 each -> 280 - 250 = 30 HP!)
    skipAndAdvanceToNextActing(engine); // R5 T1
    expect(engine.activeTeamIndex).toBe(1);
    const wonder = engine.forts!.buildings.find((b) => b.kind === 'wonder')!;
    // Apply 250 damage via two direct bombs? We only get 1 shot in R5 T1!
    // Use double_damage (2x) + bomb_500kg (100 * 2 * 1.25 = 250 dmg!) -> leaves Wonder at EXACTLY 30 / 280 HP!
    engine.teams[1].ammo.double_damage = 1;
    engine.teams[1].ammo.bomb_500kg = 1;
    engine.selectWeapon('double_damage');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    engine.step(IDLE_INPUT, FIXED_DT);

    engine.selectWeapon('bomb_500kg');
    expect(engine.fireSuperStrike({ x: wonder.pos.x, y: wonder.pos.y + 1, z: wonder.pos.z })).toBe(
      true,
    );

    engine.drainEvents();
    const transitionEvs = stepUntil(
      engine,
      () => engine.phase === 'MATCH_OVER' || (engine.phase === 'ACTING' && engine.roundNumber === 6),
      25,
    );

    // Sudden Death Round 6 fired BEFORE Team 0's Wonder tick:
    // -15% of 280 = 42 dmg >= remaining 30 HP -> Wonder collapsed instead of winning!
    expect(engine.suddenDeathActive).toBe(true);
    expect(engine.roundNumber).toBe(6);
    expect(
      transitionEvs.some((e) => e.type === 'FORT_BUILDING_COLLAPSED' && e.kind === 'wonder'),
    ).toBe(true);
    expect(
      transitionEvs.some((e) => e.type === 'FORT_WONDER_TICK' && e.turnsLeft === 0),
    ).toBe(false);
    expect(engine.winnerTeamIndex).not.toBe(0);
    expect(engine.phase).toBe('ACTING');
    expect(engine.forts!.wonderTurnsLeftByTeam[0]).toBeNull();
    // Repair is also disabled once Sudden Death is active
    expect(engine.fortActionRepair(getTeamKeep(engine, 0).id)).toBe(false);
  });

  it('decrements finite shotgun (once per burst, allowing Shot #2 at 0 ammo) and uppercut ammo in Forts mode', () => {
    const engine = new MatchEngine(makeFortsConfig());
    advanceToActing(engine);

    // Set finite shotgun ammo to 1 to verify 1 -> 0 still grants Shot #2 of the paid burst
    engine.teams[0].ammo.shotgun = 1;
    engine.selectWeapon('shotgun');
    const active0 = engine.getActiveUnit()!;
    active0.aimPitch = 1.4; // harmlessly into sky

    // Shot #1 decrements 1 -> 0 and returns to ACTING for Shot #2
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.teams[0].ammo.shotgun).toBe(0);
    expect(engine.shotgunShotsLeft).toBe(1);
    stepUntil(engine, () => engine.phase === 'ACTING', 5);
    expect(engine.phase).toBe('ACTING');
    expect(engine.selectedWeapon).toBe('shotgun');

    // Release trigger then fire Shot #2 despite ammo === 0 -> allowed and does NOT go negative!
    engine.step(IDLE_INPUT, FIXED_DT);
    const shotsBefore = engine.stats.shotsFired;
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.stats.shotsFired).toBe(shotsBefore + 1);
    expect(engine.teams[0].ammo.shotgun).toBe(0);
    expect(engine.shotgunShotsLeft).toBe(0);
    expect(engine.phase).toBe('RESOLVING');

    // Advance to Team 1's turn and verify finite uppercut decrements per use (2 -> 1 -> 0)
    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 1, 15);
    expect(engine.teams[1].ammo.uppercut).toBe(2);
    engine.selectWeapon('uppercut');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.teams[1].ammo.uppercut).toBe(1);

    stepUntil(engine, () => engine.phase === 'ACTING' && engine.activeTeamIndex === 0, 15);
    skipAndAdvanceToNextActing(engine); // back to Team 1
    engine.selectWeapon('uppercut');
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.teams[1].ammo.uppercut).toBe(0);
  });

  it('defers Turret overwatch past Shotgun Shot #1 and fires properly after Shot #2', () => {
    const engine = new MatchEngine(makeFortsConfig({ fogOfWar: false }));
    advanceToActing(engine);

    // Team 1 builds a Turret
    skipAndAdvanceToNextActing(engine);
    expect(engine.activeTeamIndex).toBe(1);
    const turretSlot = findOpenConnectedSlot(engine, 1);
    expect(engine.fortActionBuild(turretSlot.id, 'turret')).toBe(true);
    const turret = engine.forts!.buildings.find((b) => b.slotId === turretSlot.id)!;

    // Keep Team 1 units away from target platform for FF safety
    const keep1 = getTeamKeep(engine, 1);
    for (const u of engine.units.filter((u) => u.teamIndex === 1)) {
      u.pos = { x: keep1.pos.x + 8, y: keep1.pos.y + 2, z: keep1.pos.z };
    }

    // Team 0 turn: place active unit in unobstructed turret range
    skipAndAdvanceToNextActing(engine);
    expect(engine.activeTeamIndex).toBe(0);
    const active0 = engine.getActiveUnit()!;
    const targetX = Math.max(8, Math.min(engine.grid.sizeX - 9, Math.floor(turret.pos.x) - 16));
    const targetZ = Math.floor(turret.pos.z);
    const platY = Math.max(Math.ceil(engine.waterLevel) + 4, turretSlot.y - 1);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let y = 1; y <= platY; y++) {
          engine.grid.set(targetX + dx, y, targetZ + dz, VoxelMaterial.ROCK);
        }
        for (let y = platY + 1; y < engine.grid.sizeY; y++) {
          engine.grid.set(targetX + dx, y, targetZ + dz, VoxelMaterial.AIR);
        }
      }
    }
    const minClearX = Math.min(targetX, turretSlot.x - 3);
    const maxClearX = Math.max(targetX, turretSlot.x - 3);
    for (let x = minClearX; x <= maxClearX; x++) {
      for (let z = targetZ - 2; z <= targetZ + 2; z++) {
        for (let y = platY + 1; y < engine.grid.sizeY; y++) {
          engine.grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }
    active0.pos = { x: targetX + 0.5, y: platY + 1 + UNIT_COLLISION_RADIUS, z: targetZ + 0.5 };
    active0.vel = { x: 0, y: 0, z: 0 };
    active0.grounded = true;
    active0.settled = true;

    // Fire Shotgun Shot #1 into the sky -> must return to ACTING WITHOUT firing or exhausting Turret overwatch!
    engine.selectWeapon('shotgun');
    active0.aimPitch = 1.45;
    engine.drainEvents();
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    const shot1Events = stepUntil(engine, () => engine.phase === 'ACTING', 5);
    expect(engine.phase).toBe('ACTING');
    expect(engine.shotgunShotsLeft).toBe(1);
    expect(shot1Events.some((e) => e.type === 'FORT_TURRET_FIRE')).toBe(false);

    // Release trigger and fire Shotgun Shot #2 -> now Turret overwatch MUST fire during RESOLVING!
    engine.step(IDLE_INPUT, FIXED_DT);
    engine.drainEvents();
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');

    let sawTurretShell = false;
    const shot2Events: SimEvent[] = [];
    for (let i = 0; i < 600; i++) {
      if (engine.phase !== 'RESOLVING') break;
      engine.step(IDLE_INPUT, FIXED_DT);
      shot2Events.push(...engine.drainEvents());
      if (engine.projectiles.some((p) => p.isTurretShell)) {
        sawTurretShell = true;
      }
    }

    expect(shot2Events.some((e) => e.type === 'FORT_TURRET_FIRE' && e.teamIndex === 1)).toBe(true);
    expect(sawTurretShell).toBe(true);
  });

  it('interrupts active Blowtorch/Drill tool cleanly on non-lethal building collapse damage and preserves knockback', () => {
    const engine = new MatchEngine(makeFortsConfig());
    advanceToActing(engine);

    // Build a Depot on t0_s1
    const slot = findOpenConnectedSlot(engine, 0);
    expect(engine.fortActionBuild(slot.id, 'depot')).toBe(true);
    const depot = engine.forts!.buildings.find((b) => b.slotId === slot.id)!;

    // Pre-weaken the Depot's foundation so a single Blowtorch carve triggers collapse (< 35% foundation)
    for (let z = depot.bounds.minZ; z <= depot.bounds.maxZ; z++) {
      for (let x = depot.bounds.minX; x <= depot.bounds.maxX; x++) {
        // Leave a small strip of foundation near maxX for the Blowtorch to finish off
        if (x < depot.bounds.maxX - 1) {
          engine.grid.set(x, depot.bounds.minY, z, VoxelMaterial.AIR);
          engine.grid.set(x, depot.bounds.minY + 1, z, VoxelMaterial.AIR);
        }
      }
    }

    // Position Team 0 active unit right next to the remaining Depot foundation, facing into it
    const active0 = engine.getActiveUnit()!;
    active0.hp = 100; // survives the 35-dmg building collapse blast (non-lethal!)
    active0.pos = { x: depot.bounds.maxX + 1.4, y: depot.bounds.minY + 1.2, z: depot.pos.z };
    active0.vel = { x: 0, y: 0, z: 0 };
    active0.aimYaw = -Math.PI * 0.5; // -X into remaining foundation
    active0.aimPitch = 0;

    engine.selectWeapon('blowtorch');
    engine.drainEvents();
    engine.step({ ...IDLE_INPUT, fireHeld: true }, FIXED_DT);
    expect(engine.activeTool?.kind).toBe('blowtorch');

    // Step until the Depot collapses under the Blowtorch
    let interruptedTick = false;
    let knockbackMag = 0;
    const events: SimEvent[] = [];
    for (let i = 0; i < 60; i++) {
      engine.step(IDLE_INPUT, FIXED_DT);
      events.push(...engine.drainEvents());
      if (engine.phase === 'RESOLVING') {
        interruptedTick = true;
        knockbackMag = Math.hypot(active0.vel.x, active0.vel.y, active0.vel.z);
        break;
      }
    }

    expect(events.some((e) => e.type === 'FORT_BUILDING_COLLAPSED' && e.buildingId === depot.id)).toBe(
      true,
    );
    expect(interruptedTick).toBe(true);
    expect(engine.activeTool).toBeNull();
    expect(active0.alive).toBe(true);
    expect(effectiveHp(active0)).toBeLessThan(100);
    // Knockback from collapse blast was preserved (not zeroed by Blowtorch continuing to run!)
    expect(knockbackMag).toBeGreaterThan(2);
  });

  it('boots a 2-team Forts match on a 4-Keep custom Fort map, filtering teams 2–3, stamping fresh Keeps, and using courtyard spawn fallback', () => {
    const arena4 = generateFortArena('custom-4keep-seed', 'twin_citadels', 'temperate', 'small', 4);
    const customGrid = arena4.grid.clone();

    // Template Keep plateaus start bare (air above keep.y)
    const keep0Slot = arena4.slots.find((s) => s.ownerTeamIndex === 0 && s.isKeep)!;
    expect(customGrid.isSolid(keep0Slot.x, keep0Slot.y, keep0Slot.z)).toBe(false);

    const engine = new MatchEngine(
      makeFortsConfig({
        seed: 'custom-fort-boot-2t',
        mapSize: 'small',
        customWaterLevel: arena4.waterLevel,
        customFortSlots: arena4.slots,
        customSpawns: [],
      }),
      customGrid,
    );

    expect(engine.forts).not.toBeNull();
    const forts = engine.forts!;

    // Only Teams 0 & 1 Keeps are stamped, and Teams 2 & 3 slots are filtered out
    const keeps = forts.buildings.filter((b) => b.kind === 'keep');
    expect(keeps).toHaveLength(2);
    expect(keeps.map((k) => k.teamIndex).sort()).toEqual([0, 1]);
    expect(forts.slots.every((s) => s.ownerTeamIndex === null || s.ownerTeamIndex < 2)).toBe(true);

    // No neighbor or bridgeTargetSlotId points to a filtered-out slot
    const activeIds = new Set(forts.slots.map((s) => s.id));
    for (const s of forts.slots) {
      for (const nId of s.neighbors) {
        expect(activeIds.has(nId)).toBe(true);
      }
      if (s.bridgeTargetSlotId) {
        expect(activeIds.has(s.bridgeTargetSlotId)).toBe(true);
      }
    }

    // Fresh 13x13 Keep voxels stamped onto engine.grid (original arena4.grid untouched!)
    expect(engine.grid.isSolid(keep0Slot.x, keep0Slot.y, keep0Slot.z)).toBe(true);
    expect(engine.grid.isSolid(keep0Slot.x, keep0Slot.y + 8, keep0Slot.z)).toBe(true);
    expect(arena4.grid.isSolid(keep0Slot.x, keep0Slot.y, keep0Slot.z)).toBe(false);

    // Courtyard spawn fallback placed every unit dry, near its authored Keep, outside all Keeps (>= 8 Chebyshev)
    for (const unit of engine.units) {
      expect(unit.alive).toBe(true);
      expect(unit.pos.y).toBeGreaterThan(engine.waterLevel + UNIT_COLLISION_RADIUS);
      const ownKeep = getTeamKeep(engine, unit.teamIndex);
      const enemyKeep = getTeamKeep(engine, 1 - unit.teamIndex);
      expect(Math.hypot(unit.pos.x - ownKeep.pos.x, unit.pos.z - ownKeep.pos.z)).toBeLessThan(
        Math.hypot(unit.pos.x - enemyKeep.pos.x, unit.pos.z - enemyKeep.pos.z),
      );
      for (const k of forts.slots.filter((s) => s.isKeep)) {
        const cheb = Math.max(Math.abs(Math.floor(unit.pos.x) - k.x), Math.abs(Math.floor(unit.pos.z) - k.z));
        expect(cheb).toBeGreaterThanOrEqual(8);
      }
    }
  });

  it('honors valid customSpawns on a custom Fort map while skipping pins inside a Keep Chebyshev < 8 exclusion box', () => {
    const arena2 = generateFortArena('custom-spawns-seed', 'twin_citadels', 'temperate', 'small', 2);
    const keep0 = arena2.slots.find((s) => s.ownerTeamIndex === 0 && s.isKeep)!;
    const anchor0 = arena2.teamSpawnAnchors[0][0];
    const anchor1 = arena2.teamSpawnAnchors[1][0];

    const customSpawns: CustomSpawnPin[] = [
      // Inside Keep0 exclusion box (Chebyshev 3 < 8) -> MUST be skipped!
      { id: 'bad_inside_keep', x: keep0.x + 3, y: keep0.y, z: keep0.z, teamIndex: 0 },
      // Valid dry pin for Team 0 outside Keep -> MUST be honored!
      { id: 'good_t0', x: anchor0.x, y: anchor0.y, z: anchor0.z, teamIndex: 0 },
      // Valid dry pin for Team 1 outside Keep -> MUST be honored!
      { id: 'good_t1', x: anchor1.x, y: anchor1.y, z: anchor1.z, teamIndex: 1 },
    ];

    const engine = new MatchEngine(
      makeFortsConfig({
        seed: 'custom-fort-spawns',
        mapSize: 'small',
        customWaterLevel: arena2.waterLevel,
        customFortSlots: arena2.slots,
        customSpawns,
      }),
      arena2.grid.clone(),
    );

    const t0u0 = engine.units.find((u) => u.id === 't0_u0')!;
    const t0u1 = engine.units.find((u) => u.id === 't0_u1')!;
    const t1u0 = engine.units.find((u) => u.id === 't1_u0')!;

    expect(Math.floor(t0u0.pos.x)).toBe(Math.floor(anchor0.x));
    expect(Math.floor(t0u0.pos.z)).toBe(Math.floor(anchor0.z));
    expect(Math.floor(t1u0.pos.x)).toBe(Math.floor(anchor1.x));
    expect(Math.floor(t1u0.pos.z)).toBe(Math.floor(anchor1.z));

    // Second Team 0 unit did NOT spawn inside Keep0 exclusion box; got courtyard fallback
    const chebT0U1 = Math.max(Math.abs(Math.floor(t0u1.pos.x) - keep0.x), Math.abs(Math.floor(t0u1.pos.z) - keep0.z));
    expect(chebT0U1).toBeGreaterThanOrEqual(8);
    expect(t0u1.pos.y).toBeGreaterThan(engine.waterLevel + UNIT_COLLISION_RADIUS);
  });

  it('defensively falls back to procedural Fort arena when teams.length > fortTeamCount or customFortSlots are invalid', () => {
    const arena2 = generateFortArena('fallback-2keep', 'twin_citadels', 'temperate', 'small', 2);

    // 3 teams requested on a 2-Keep custom map -> must fall back cleanly to 3-team procedural arena
    const engine3 = new MatchEngine(
      makeThreeTeamFortsConfig({
        seed: 'fallback-3t',
        mapSize: 'small',
        customWaterLevel: arena2.waterLevel,
        customFortSlots: arena2.slots,
      }),
      arena2.grid.clone(),
    );
    expect(engine3.forts).not.toBeNull();
    expect(engine3.forts!.buildings.filter((b) => b.kind === 'keep')).toHaveLength(3);
    expect(engine3.units.every((u) => u.alive)).toBe(true);

    // Invalid customFortSlots (only 1 Keep) -> must fall back cleanly to 2-team procedural arena
    const onlyOneKeep = arena2.slots.filter((s) => s.ownerTeamIndex === 0);
    const engineInvalid = new MatchEngine(
      makeFortsConfig({
        seed: 'fallback-invalid',
        mapSize: 'small',
        customWaterLevel: arena2.waterLevel,
        customFortSlots: onlyOneKeep,
      }),
      arena2.grid.clone(),
    );
    expect(engineInvalid.forts).not.toBeNull();
    expect(engineInvalid.forts!.buildings.filter((b) => b.kind === 'keep')).toHaveLength(2);
    expect(engineInvalid.units.every((u) => u.alive)).toBe(true);
  });
});
