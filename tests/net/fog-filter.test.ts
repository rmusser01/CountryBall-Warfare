import { describe, expect, it } from 'vitest';
import {
  decodeFogGridRle,
  encodeFogGridRle,
  buildTeamSnapshot,
  filterTeamEvents,
} from '../../src/net/FogFilter';
import { parseServerMessage } from '../../src/net/Protocol';
import { encodeBase64, encodeVoxelsRle } from '../../src/sim/editor/CustomMapFormat';
import { FOG_EXPLORED, FOG_UNEXPLORED, FOG_VISIBLE, FogOfWar } from '../../src/sim/game/FogOfWar';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  VoxelMaterial,
  type DisasterState,
  type FireEmberState,
  type GasCloudState,
  type MatchConfig,
  type SimEvent,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function makeFlatIslandGrid(surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 10 && x <= 118 && z >= 10 && z <= 118) {
        for (let y = 1; y < surfaceY; y++) {
          grid.set(x, y, z, VoxelMaterial.DIRT);
        }
        grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

function makeFogEngine(fogOfWar = true): MatchEngine {
  const grid = makeFlatIslandGrid(16);
  const config: MatchConfig = {
    seed: 'fog-filter-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar,
    fogVisionRadius: 20,
    customSpawns: [
      { id: 's0', x: 25, y: 17, z: 25, teamIndex: 0 },
      { id: 's1', x: 100, y: 17, z: 100, teamIndex: 1 },
    ],
    teams: [
      {
        name: 'Red',
        color: '#e63946',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['poland'],
      },
      {
        name: 'Blue',
        color: '#3a86ff',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['uk'],
      },
    ],
  };
  return new MatchEngine(config, grid);
}

describe('FogFilter', () => {
  it('omits hidden enemies and redacts opponent activeUnitId, weapon/charge/homing state, and ammo', () => {
    const engine = makeFogEngine(true);
    const team0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;

    // Put Team 1 on active turn with secret weapon, charging, homing target, and active tool
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 1;
    engine.activeUnitId = team1Unit.id;
    engine.selectedWeapon = 'banana';
    engine.fuseSeconds = 5;
    engine.isCharging = true;
    engine.chargeRatio = 0.8;
    engine.shotgunShotsLeft = 1;
    engine.jetpackUsedThisTurn = true;
    engine.homingTarget = { x: 25, y: 17, z: 25 };
    engine.activeTool = {
      kind: 'blowtorch',
      timeLeft: 1.5,
      maxTime: 2.6,
      distSinceCarve: 0.2,
      burnCooldowns: {},
    };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const snap = buildTeamSnapshot(engine, 0);

    // Hidden enemy omitted; own unit kept
    expect(snap.units.map((u) => u.id)).toEqual([team0Unit.id]);
    expect(snap.activeTeamIndex).toBe(1);
    expect(snap.activeUnitId).toBeNull();

    // Opponent turn secrets redacted
    expect(snap.selectedWeapon).toBe('bazooka');
    expect(snap.isCharging).toBe(false);
    expect(snap.chargeRatio).toBe(0);
    expect(snap.homingTarget).toBeNull();
    expect(snap.fuseSeconds).toBe(3);
    expect(snap.shotgunShotsLeft).toBe(2);
    expect(snap.activeTool).toBeNull();

    // Own ammo preserved; opponent ammo redacted to {}; enemy totalHp hidden
    expect(snap.teams[0].ammo.bazooka).toBe(Infinity);
    expect(snap.teams[0].ammo.grenade).toBeGreaterThan(0);
    expect(snap.teams[1].ammo).toEqual({});
    expect(snap.teams[0].totalHp).toBe(engine.getTeamTotalHp(0));
    expect(snap.teams[1].totalHp).toBeNull();

    // Snapshot validates cleanly through Protocol.parseServerMessage
    const wire = JSON.stringify({
      type: 'match_tick',
      tick: 1,
      snapshot: snap,
      events: [],
    });
    const parsed = parseServerMessage(wire);
    expect(parsed.ok).toBe(true);
  });

  it('preserves own turn secrets and reveals active enemy unit/tool when visible', () => {
    const engine = makeFogEngine(true);
    const team0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;

    // Own turn for Team 0 preserves weapon/charge/homing/tool
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 0;
    engine.activeUnitId = team0Unit.id;
    engine.selectedWeapon = 'homing';
    engine.fuseSeconds = 5;
    engine.isCharging = true;
    engine.chargeRatio = 0.6;
    engine.shotgunShotsLeft = 1;
    engine.homingTarget = { x: 80, y: 17, z: 80 };
    engine.activeTool = {
      kind: 'jetpack',
      fuel: 3.1,
      maxFuel: 4.5,
      thrusting: true,
    };

    const ownSnap = buildTeamSnapshot(engine, 0);
    expect(ownSnap.activeUnitId).toBe(team0Unit.id);
    expect(ownSnap.selectedWeapon).toBe('homing');
    expect(ownSnap.isCharging).toBe(true);
    expect(ownSnap.chargeRatio).toBe(0.6);
    expect(ownSnap.homingTarget).toEqual({ x: 80, y: 17, z: 80 });
    expect(ownSnap.fuseSeconds).toBe(5);
    expect(ownSnap.shotgunShotsLeft).toBe(1);
    expect(ownSnap.activeTool).toEqual(engine.activeTool);

    // Move enemy within Team 0's vision radius and make it active
    team1Unit.pos = { x: 30, y: 17, z: 25 };
    engine.activeTeamIndex = 1;
    engine.activeUnitId = team1Unit.id;
    engine.selectedWeapon = 'drill';
    engine.activeTool = {
      kind: 'drill',
      timeLeft: 2.0,
      maxTime: 2.6,
      distSinceCarve: 0.1,
    };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const visibleEnemySnap = buildTeamSnapshot(engine, 0);
    expect(visibleEnemySnap.units.map((u) => u.id).sort()).toEqual(
      [team0Unit.id, team1Unit.id].sort(),
    );
    expect(visibleEnemySnap.activeUnitId).toBe(team1Unit.id);
    expect(visibleEnemySnap.activeTool).toEqual(engine.activeTool);
    // Turn weapon/charge/homing still redacted while opponent is active
    expect(visibleEnemySnap.selectedWeapon).toBe('bazooka');
    expect(visibleEnemySnap.isCharging).toBe(false);
    expect(visibleEnemySnap.chargeRatio).toBe(0);
    expect(visibleEnemySnap.homingTarget).toBeNull();
  });

  it('filters mines, crates, projectiles, fireEmbers, and gasClouds by visibility', () => {
    const engine = makeFogEngine(true);
    const team0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;

    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const visiblePos = { x: 27, y: 17, z: 25 };
    const hiddenPos = { x: 102, y: 17, z: 100 };

    engine.projectiles.push(
      {
        id: 'p_own_hidden_pos',
        weaponId: 'bazooka',
        ownerId: team0Unit.id,
        pos: { ...hiddenPos },
        vel: { x: 1, y: 0, z: 0 },
        fuse: 10,
        age: 0.1,
        bounces: false,
        windFactor: 1,
        blastRadius: 4,
        maxDamage: 45,
      },
      {
        id: 'p_enemy_hidden',
        weaponId: 'bazooka',
        ownerId: team1Unit.id,
        pos: { ...hiddenPos },
        vel: { x: -1, y: 0, z: 0 },
        fuse: 10,
        age: 0.1,
        bounces: false,
        windFactor: 1,
        blastRadius: 4,
        maxDamage: 45,
      },
      {
        id: 'p_enemy_visible',
        weaponId: 'grenade',
        ownerId: team1Unit.id,
        pos: { ...visiblePos },
        vel: { x: 0, y: 0, z: 0 },
        fuse: 2,
        age: 0.2,
        bounces: true,
        windFactor: 0,
        blastRadius: 4,
        maxDamage: 45,
      },
    );

    engine.mines.push(
      {
        id: 'm_visible',
        ownerId: team1Unit.id,
        pos: { ...visiblePos },
        vel: { x: 0, y: 0, z: 0 },
        armed: true,
        armTimer: 0,
        triggered: false,
        fuseTimer: 1.5,
        grounded: true,
      },
      {
        id: 'm_hidden',
        ownerId: team0Unit.id,
        pos: { ...hiddenPos },
        vel: { x: 0, y: 0, z: 0 },
        armed: true,
        armTimer: 0,
        triggered: false,
        fuseTimer: 1.5,
        grounded: true,
      },
    );

    engine.crates.push(
      {
        id: 'c_visible',
        kind: 'health',
        pos: { ...visiblePos },
        vel: { x: 0, y: 0, z: 0 },
        parachuting: false,
        grounded: true,
      },
      {
        id: 'c_hidden',
        kind: 'weapon',
        weaponId: 'banana',
        pos: { ...hiddenPos },
        vel: { x: 0, y: 0, z: 0 },
        parachuting: false,
        grounded: true,
      },
    );

    (engine.fireEmbers as FireEmberState[]).push(
      {
        id: 'f_visible',
        ownerTeamIndex: 1,
        pos: { ...visiblePos },
        vel: { x: 0, y: 0, z: 0 },
        life: 3,
        maxLife: 5,
        grounded: true,
        lastScorchedKey: null,
        burnCooldowns: {},
      },
      {
        id: 'f_hidden',
        ownerTeamIndex: 1,
        pos: { ...hiddenPos },
        vel: { x: 0, y: 0, z: 0 },
        life: 3,
        maxLife: 5,
        grounded: true,
        lastScorchedKey: null,
        burnCooldowns: {},
      },
    );

    (engine.gasClouds as GasCloudState[]).push(
      {
        id: 'g_visible',
        ownerTeamIndex: 1,
        pos: { ...visiblePos },
        radius: 5,
        life: 4,
        maxLife: 8,
        affectedUnitIds: [],
        turnEndsLeft: 4,
      },
      {
        id: 'g_hidden',
        ownerTeamIndex: 1,
        pos: { ...hiddenPos },
        radius: 5,
        life: 4,
        maxLife: 8,
        affectedUnitIds: [],
        turnEndsLeft: 4,
      },
    );

    const snap = buildTeamSnapshot(engine, 0);
    expect(snap.projectiles.map((p) => p.id)).toEqual(['p_own_hidden_pos', 'p_enemy_visible']);
    expect(snap.mines.map((m) => m.id)).toEqual(['m_visible']);
    expect(snap.crates.map((c) => c.id)).toEqual(['c_visible']);
    expect(snap.fireEmbers.map((f) => f.id)).toEqual(['f_visible']);
    expect(snap.gasClouds.map((g) => g.id)).toEqual(['g_visible']);
  });

  it('strips hidden enemy unitIds from fireEmbers, gasClouds, blowtorch, and missing-active-unit snapshots under Fog', () => {
    const engine = makeFogEngine(true);
    const team0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const visiblePos = { x: 26, y: 17, z: 25 };

    // Populate burnCooldowns / affectedUnitIds with hidden enemy unitId on visible hazards
    (engine.fireEmbers as FireEmberState[]).push({
      id: 'f_visible_leak_check',
      ownerTeamIndex: 0,
      pos: { ...visiblePos },
      vel: { x: 0, y: 0, z: 0 },
      life: 3,
      maxLife: 5,
      grounded: true,
      lastScorchedKey: null,
      burnCooldowns: { [team1Unit.id]: 0.4, [team0Unit.id]: 0.2 },
    });

    (engine.gasClouds as GasCloudState[]).push({
      id: 'g_visible_leak_check',
      ownerTeamIndex: 0,
      pos: { ...visiblePos },
      radius: 5,
      life: 4,
      maxLife: 8,
      affectedUnitIds: [team1Unit.id, team0Unit.id],
      turnEndsLeft: 4,
    });

    engine.phase = 'ACTING';
    engine.activeTeamIndex = 0;
    engine.activeUnitId = team0Unit.id;
    engine.activeTool = {
      kind: 'blowtorch',
      timeLeft: 1.8,
      maxTime: 2.6,
      distSinceCarve: 0.1,
      burnCooldowns: { [team1Unit.id]: 0.5 },
    };

    const snap = buildTeamSnapshot(engine, 0);
    expect(snap.fireEmbers).toHaveLength(1);
    expect(snap.fireEmbers[0].burnCooldowns).toEqual({});
    expect(snap.gasClouds).toHaveLength(1);
    expect(snap.gasClouds[0].affectedUnitIds).toEqual([]);
    expect(snap.activeTool?.kind).toBe('blowtorch');
    if (snap.activeTool?.kind === 'blowtorch') {
      expect(snap.activeTool.burnCooldowns).toEqual({});
    }
    // Hidden enemy unitId must not appear anywhere in serialized snapshot
    expect(JSON.stringify(snap)).not.toContain(team1Unit.id);

    // Also redact activeUnitId when activeUnit lookup returns null on an enemy turn under Fog
    engine.activeTeamIndex = 1;
    engine.activeUnitId = 'ghost_enemy_unit';
    const missingEnemySnap = buildTeamSnapshot(engine, 0);
    expect(missingEnemySnap.activeUnitId).toBeNull();
  });

  it('filters hidden enemy SimEvents, redacts TURN_STARTED.unitId when hidden, and keeps global/visible/own events', () => {
    const engine = makeFogEngine(true);
    const team0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const visiblePos = { x: 26, y: 17, z: 25 };
    const hiddenPos = { x: 100, y: 17, z: 100 };

    const events: SimEvent[] = [
      { type: 'TURN_STARTED', teamIndex: 1, unitId: team1Unit.id, roundNumber: 1 },
      { type: 'TURN_STARTED', teamIndex: 0, unitId: team0Unit.id, roundNumber: 2 },
      { type: 'JUMP', pos: { ...hiddenPos } },
      { type: 'FIRE_TICK', unitId: team1Unit.id, pos: { ...hiddenPos }, amount: 5 },
      { type: 'POISON_TICK', unitId: team1Unit.id, pos: { ...hiddenPos }, amount: 4 },
      {
        type: 'UNIT_DAMAGED',
        unitId: team1Unit.id,
        pos: { ...hiddenPos },
        damage: 30,
        killed: false,
        source: 'bazooka',
      },
      { type: 'EXPLOSION', pos: { ...hiddenPos }, radius: 4, maxDamage: 45, rubble: [] },
      { type: 'SPEECH', unitId: team1Unit.id, text: 'Secret!', teamColor: '#3a86ff' },
      { type: 'WEAPON_FIRED', unitId: team1Unit.id, weaponId: 'bazooka', pos: { ...hiddenPos } },
      { type: 'WEAPON_FIRED', unitId: team1Unit.id, weaponId: 'airstrike', pos: { ...hiddenPos } },
      { type: 'SUDDEN_DEATH', waterLevel: 8.5, firstTrigger: true },
      { type: 'MATCH_ENDED', winnerTeamIndex: 0, isDraw: false },
      { type: 'EXPLOSION', pos: { ...visiblePos }, radius: 3, maxDamage: 25, rubble: [] },
      { type: 'FIRE_TICK', unitId: team0Unit.id, pos: { ...visiblePos }, amount: 5 },
      { type: 'SPEECH', unitId: team0Unit.id, text: 'Hello!', teamColor: '#e63946' },
      { type: 'SHOTGUN_TRACE', from: { ...hiddenPos }, to: { ...visiblePos } },
      { type: 'SHOTGUN_TRACE', from: { ...hiddenPos }, to: { x: 95, y: 17, z: 95 } },
      { type: 'SPEECH', unitId: 'unknown_unit', text: 'Ghost', teamColor: '#3a86ff' },
    ];

    const filtered = filterTeamEvents(engine, events, 0);

    expect(filtered).toEqual([
      { type: 'TURN_STARTED', teamIndex: 1, unitId: '', roundNumber: 1 },
      { type: 'TURN_STARTED', teamIndex: 0, unitId: team0Unit.id, roundNumber: 2 },
      { type: 'WEAPON_FIRED', unitId: '', weaponId: 'airstrike', pos: { x: 0, y: 0, z: 0 } },
      { type: 'SUDDEN_DEATH', waterLevel: 8.5, firstTrigger: true },
      { type: 'MATCH_ENDED', winnerTeamIndex: 0, isDraw: false },
      { type: 'EXPLOSION', pos: { ...visiblePos }, radius: 3, maxDamage: 25, rubble: [] },
      { type: 'FIRE_TICK', unitId: team0Unit.id, pos: { ...visiblePos }, amount: 5 },
      { type: 'SPEECH', unitId: team0Unit.id, text: 'Hello!', teamColor: '#e63946' },
      { type: 'SHOTGUN_TRACE', from: { ...hiddenPos }, to: { ...visiblePos } },
    ]);
  });

  it('covers remaining SimEvent types, visible enemy TURN_STARTED, and napalm_strike overhead whistle', () => {
    const engine = makeFogEngine(true);
    const team0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const visiblePos = { x: 26, y: 17, z: 25 };
    const hiddenPos = { x: 100, y: 17, z: 100 };

    // While enemy is hidden, napalm_strike keeps whistle with redacted unitId/pos,
    // and hidden TELEPORT/TOOL_TICK/MELEE_STRIKE/traces/point events are stripped.
    const hiddenBatch: SimEvent[] = [
      { type: 'WEAPON_FIRED', unitId: team1Unit.id, weaponId: 'napalm_strike', pos: { ...hiddenPos } },
      { type: 'TELEPORT', unitId: team1Unit.id, from: { ...hiddenPos }, to: { x: 96, y: 17, z: 96 } },
      {
        type: 'TOOL_TICK',
        tool: 'drill',
        unitId: team1Unit.id,
        pos: { ...hiddenPos },
        dir: { x: 0, y: -1, z: 0 },
        active: true,
      },
      {
        type: 'MELEE_STRIKE',
        kind: 'uppercut',
        unitId: team1Unit.id,
        pos: { ...hiddenPos },
        dir: { x: 1, y: 0, z: 0 },
      },
      { type: 'BAT_SWING', pos: { ...hiddenPos }, dir: { x: 1, y: 0, z: 0 } },
      { type: 'SNIPER_TRACE', from: { ...hiddenPos }, to: { x: 90, y: 17, z: 90 } },
      { type: 'SMG_TRACE', from: { ...hiddenPos }, to: { x: 90, y: 17, z: 90 } },
      { type: 'UNIT_DROWNED', unitId: team1Unit.id, pos: { ...hiddenPos } },
      { type: 'SPLASH', pos: { ...hiddenPos } },
      { type: 'BOUNCE', pos: { ...hiddenPos } },
      { type: 'MINE_TRIGGERED', mineId: 'm1', pos: { ...hiddenPos } },
      { type: 'CRATE_COLLECTED', unitId: team1Unit.id, pos: { ...hiddenPos }, kind: 'health' },
      { type: 'HOLY_CHOIR', pos: { ...hiddenPos } },
      { type: 'POLAND_ROCKET_APEX', pos: { ...hiddenPos }, ownerId: team1Unit.id },
      { type: 'FIRE_SHATTER', pos: { ...hiddenPos }, count: 12 },
      { type: 'GAS_RELEASE', pos: { ...hiddenPos }, radius: 5 },
      { type: 'STICKY_ATTACH', pos: { ...hiddenPos } },
      // Own-team events always pass even if endpoint/pos were outside fog
      { type: 'TELEPORT', unitId: team0Unit.id, from: { ...hiddenPos }, to: { ...hiddenPos } },
      { type: 'SNIPER_TRACE', from: { ...hiddenPos }, to: { ...visiblePos } },
    ];

    expect(filterTeamEvents(engine, hiddenBatch, 0)).toEqual([
      { type: 'WEAPON_FIRED', unitId: '', weaponId: 'napalm_strike', pos: { x: 0, y: 0, z: 0 } },
      { type: 'TELEPORT', unitId: team0Unit.id, from: { ...hiddenPos }, to: { ...hiddenPos } },
      { type: 'SNIPER_TRACE', from: { ...hiddenPos }, to: { ...visiblePos } },
    ]);

    // Move enemy into Team 0 vision -> TURN_STARTED and WEAPON_FIRED preserve unitId/pos
    team1Unit.pos = { ...visiblePos };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const revealedBatch: SimEvent[] = [
      { type: 'TURN_STARTED', teamIndex: 1, unitId: team1Unit.id, roundNumber: 2 },
      { type: 'WEAPON_FIRED', unitId: team1Unit.id, weaponId: 'bazooka', pos: { ...visiblePos } },
      { type: 'WEAPON_FIRED', unitId: team1Unit.id, weaponId: 'airstrike', pos: { ...visiblePos } },
    ];
    expect(filterTeamEvents(engine, revealedBatch, 0)).toEqual(revealedBatch);
  });

  it('ships Wave 2-3 state: own and visible critters only, buff flags redacted on hidden enemy turns', () => {
    const engine = makeFogEngine(true);
    const team0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const critter = (id: string, ownerTeamIndex: number, pos: { x: number; y: number; z: number }) => ({
      id,
      kind: 'ram' as const,
      ownerId: ownerTeamIndex === 0 ? team0Unit.id : team1Unit.id,
      ownerTeamIndex,
      pos,
      vel: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      age: 0.5,
      fuse: 6,
      grounded: true,
      flying: false,
      flightAge: 0,
      hopCooldown: 0.2,
      wallBounceCooldown: 0,
      blastRadius: 4.5,
      maxDamage: 55,
      knockbackStrength: 20,
    });
    (engine.activeCritters as unknown as ReturnType<typeof critter>[]).push(
      critter('c_own_far', 0, { x: 102, y: 17, z: 100 }), // own, deep in fog: always shipped
      critter('c_enemy_near', 1, { x: 27, y: 17, z: 25 }), // enemy, visible: shipped
      critter('c_enemy_hidden', 1, { x: 100, y: 17, z: 102 }), // enemy, hidden: dropped
    );

    // Hidden enemy turn with active buffs
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 1;
    engine.activeUnitId = team1Unit.id;
    engine.damageMultiplier = 2;
    engine.lowGravityActive = true;
    engine.bridgeUsedThisTurn = true;

    const snap = buildTeamSnapshot(engine, 0);
    expect(snap.critters.map((c) => c.id).sort()).toEqual(['c_enemy_near', 'c_own_far']);
    expect(snap.damageMultiplier).toBe(1);
    expect(snap.lowGravityActive).toBe(false);
    expect(snap.bridgeUsedThisTurn).toBe(false);

    // The owning team sees its own buffs
    const ownSnap = buildTeamSnapshot(engine, 1);
    expect(ownSnap.damageMultiplier).toBe(2);
    expect(ownSnap.lowGravityActive).toBe(true);
    expect(ownSnap.bridgeUsedThisTurn).toBe(true);

    // Both snapshots, plus the new event types, pass wire validation
    for (const snapshot of [snap, ownSnap]) {
      const parsed = parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 1,
          snapshot,
          events: [{ type: 'CRITTER_HOP', kind: 'ram', pos: { x: 27, y: 17, z: 25 } }],
        }),
      );
      expect(parsed.ok).toBe(true);
    }
  });

  it('disables Fog redaction completely when phase === MATCH_OVER or fog is disabled', () => {
    const engine = makeFogEngine(true);
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    engine.phase = 'MATCH_OVER';
    engine.winnerTeamIndex = 0;
    engine.activeTeamIndex = 1;
    engine.activeUnitId = team1Unit.id;
    engine.selectedWeapon = 'holy_grenade';
    engine.mines.push({
      id: 'm_far',
      ownerId: team1Unit.id,
      pos: { x: 105, y: 17, z: 105 },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: false,
      fuseTimer: 1.5,
      grounded: true,
    });

    const snap = buildTeamSnapshot(engine, 0);
    expect(snap.units).toHaveLength(2);
    expect(snap.activeUnitId).toBe(team1Unit.id);
    expect(snap.selectedWeapon).toBe('holy_grenade');
    expect(snap.teams[1].ammo.bazooka).toBe(Infinity);
    expect(snap.mines.map((m) => m.id)).toEqual(['m_far']);

    const events: SimEvent[] = [
      { type: 'TURN_STARTED', teamIndex: 1, unitId: team1Unit.id, roundNumber: 3 },
      { type: 'SPEECH', unitId: team1Unit.id, text: 'GG', teamColor: '#3a86ff' },
    ];
    expect(filterTeamEvents(engine, events, 0)).toEqual(events);

    // Also verify when fogOfWar is disabled during ACTING
    const noFogEngine = makeFogEngine(false);
    const noFogEnemy = noFogEngine.units.find((u) => u.teamIndex === 1)!;
    noFogEngine.phase = 'ACTING';
    noFogEngine.activeTeamIndex = 1;
    noFogEngine.activeUnitId = noFogEnemy.id;
    noFogEngine.selectedWeapon = 'mortar';
    const noFogSnap = buildTeamSnapshot(noFogEngine, 0);
    expect(noFogSnap.units).toHaveLength(2);
    expect(noFogSnap.activeUnitId).toBe(noFogEnemy.id);
    expect(noFogSnap.selectedWeapon).toBe('mortar');
    expect(noFogSnap.teams[1].ammo.bazooka).toBe(Infinity);
  });

  it('round-trips FogOfWar grids via encodeFogGridRle and decodeFogGridRle and rejects corrupt payloads', () => {
    const fog = new FogOfWar(2, true, 12, 32, 32);
    const expectedLen = 32 * 32;
    const raw = new Uint8Array(expectedLen);
    raw.fill(FOG_UNEXPLORED);
    raw.fill(FOG_EXPLORED, 100, 300);
    raw.fill(FOG_VISIBLE, 500, 620);
    fog.replaceTeamGrid(0, raw);

    const encoded = encodeFogGridRle(fog, 0);
    expect(typeof encoded).toBe('string');
    expect(encoded!.length).toBeGreaterThan(0);

    const decoded = decodeFogGridRle(encoded!, expectedLen);
    expect(decoded).not.toBeNull();
    expect(decoded).toEqual(raw);

    // Disabled fog or out-of-range teamIndex returns null
    const disabledFog = new FogOfWar(2, false, 12, 32, 32);
    expect(encodeFogGridRle(disabledFog, 0)).toBeNull();
    expect(encodeFogGridRle(fog, -1)).toBeNull();
    expect(encodeFogGridRle(fog, 2)).toBeNull();

    // Corrupt Base64 / length mismatch / invalid fog cell states rejected
    expect(decodeFogGridRle('!not-base64!', expectedLen)).toBeNull();
    expect(decodeFogGridRle('abc', expectedLen)).toBeNull();
    expect(decodeFogGridRle(encoded!, expectedLen + 1)).toBeNull();
    expect(decodeFogGridRle(encoded!, expectedLen - 1)).toBeNull();
    expect(decodeFogGridRle(encoded!, -1)).toBeNull();
    expect(decodeFogGridRle(encoded!, 1.5)).toBeNull();

    // Reject RLE containing values > FOG_VISIBLE (e.g. voxel material 3)
    const invalidCells = new Uint8Array(expectedLen).fill(3);
    const invalidB64 = encodeBase64(encodeVoxelsRle(invalidCells));
    expect(decodeFogGridRle(invalidB64, expectedLen)).toBeNull();
  });
});

describe('team snapshot fog hiding', () => {
  it('hides enemy totalHp and nextUnitCursor under fog but keeps the viewer team', () => {
    const engine = makeFogEngine(true);
    engine.phase = 'ACTING';
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    const snap = buildTeamSnapshot(engine, 0);
    expect(snap.teams[0].totalHp).toBe(engine.getTeamTotalHp(0));
    expect(snap.teams[0].nextUnitCursor).toBe(engine.teams[0].nextUnitCursor);
    expect(snap.teams[1].totalHp).toBeNull();
    expect(snap.teams[1].nextUnitCursor).toBeNull();
    expect(parseServerMessage(JSON.stringify({ type: 'match_tick', tick: 1, snapshot: snap, events: [] })).ok).toBe(true);
  });

  it('sends every team total when fog is off or the match is over', () => {
    const off = makeFogEngine(false);
    expect(buildTeamSnapshot(off, 0).teams[1].totalHp).toBe(off.getTeamTotalHp(1));
    const over = makeFogEngine(true);
    over.phase = 'MATCH_OVER';
    expect(buildTeamSnapshot(over, 0).teams[1].nextUnitCursor).toBe(over.teams[1].nextUnitCursor);
  });

  it('rejects a non-number, non-null team totalHp', () => {
    const engine = makeFogEngine(false);
    const snap = buildTeamSnapshot(engine, 0) as unknown as { teams: { totalHp: unknown }[] };
    snap.teams[1].totalHp = 'lots';
    expect(parseServerMessage(JSON.stringify({ type: 'match_tick', tick: 1, snapshot: snap, events: [] })).ok).toBe(false);
  });

  it('turn-end gas damage on a hidden enemy is filtered out', () => {
    const engine = makeFogEngine(true);
    const enemy = engine.units.find((u) => u.teamIndex === 1)!;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    const pos = { x: 100, y: 17, z: 100 };
    const events: SimEvent[] = [
      { type: 'UNIT_DAMAGED', unitId: enemy.id, pos, source: 'poison', damage: 5, killed: false },
      { type: 'POISON_TICK', unitId: enemy.id, pos, amount: 5 },
    ];
    expect(filterTeamEvents(engine, events, 0)).toEqual([]);
    expect(filterTeamEvents(engine, events, 1)).toEqual(events);
  });

});

describe('radar scan snapshot', () => {
  const idle = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
  it('is sent to the active team only', () => {
    const engine = makeFogEngine(true);
    for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) engine.step(idle, FIXED_DT);
    expect(engine.phase).toBe('ACTING');
    engine.selectWeapon('radar');
    engine.step({ ...idle, fireHeld: true }, FIXED_DT);
    const active = engine.activeTeamIndex;
    const other = 1 - active;
    expect(buildTeamSnapshot(engine, active).radarScan!.pings.length).toBeGreaterThanOrEqual(1);
    const hiddenSnap = buildTeamSnapshot(engine, other);
    expect(hiddenSnap.radarScan).toBeNull();
    const json = JSON.stringify(hiddenSnap);
    expect(json).not.toContain('"bearing"');
    expect(json).not.toContain('"pings"');
    expect(buildTeamSnapshot(engine, -1).radarScan).toBeNull();
  });
});

describe('Wave 4 disaster Fog filtering', () => {
  function makeDisaster(overrides: Partial<DisasterState>): DisasterState {
    return {
      id: 'd_1',
      kind: 'obelisk',
      ownerId: 't1_u0',
      ownerTeamIndex: 1,
      phase: 'falling',
      timer: 0,
      age: 0.2,
      target: { x: 100, y: 17, z: 100 },
      pos: { x: 100, y: 40, z: 100 },
      vel: { x: 0, y: -30, z: 0 },
      slamsLeft: 6,
      tickTimer: 0,
      meteorsLeft: 0,
      meteorTargets: [],
      remainingCap: {},
      burnCooldowns: {},
      carveFloorY: 0,
      ...overrides,
    };
  }

  it('filters unseen enemy disasters, keeps own/visible/earthquake/meteor_barrage, and strips remainingCap/burnCooldowns under Fog', () => {
    const engine = makeFogEngine(true);
    const team0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const team1Unit = engine.units.find((u) => u.teamIndex === 1)!;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const visiblePos = { x: 26, y: 17, z: 25 };
    const hiddenPos = { x: 100, y: 17, z: 100 };

    const mutableDisasters = engine.activeDisasters as unknown as DisasterState[];
    mutableDisasters.push(
      makeDisaster({
        id: 'd_enemy_hidden',
        kind: 'obelisk',
        ownerId: team1Unit.id,
        ownerTeamIndex: 1,
        target: { ...hiddenPos },
        pos: { x: 100, y: 42, z: 100 },
      }),
      makeDisaster({
        id: 'd_enemy_visible_target',
        kind: 'orbital_laser',
        ownerId: team1Unit.id,
        ownerTeamIndex: 1,
        phase: 'beam',
        target: { ...visiblePos },
        pos: { ...hiddenPos },
        remainingCap: { [team1Unit.id]: 73, [team0Unit.id]: 60 },
        burnCooldowns: { [team1Unit.id]: 0.2 },
      }),
      makeDisaster({
        id: 'd_own_far',
        kind: 'bomb_500kg',
        ownerId: team0Unit.id,
        ownerTeamIndex: 0,
        phase: 'beacon',
        target: { ...hiddenPos },
        pos: { ...hiddenPos },
        remainingCap: { [team1Unit.id]: 50 },
      }),
      makeDisaster({
        id: 'd_quake',
        kind: 'earthquake',
        ownerId: team1Unit.id,
        ownerTeamIndex: 1,
        phase: 'quake',
        target: { x: 64, y: 17, z: 64 },
        pos: { x: 64, y: 17, z: 64 },
      }),
      makeDisaster({
        id: 'd_meteors',
        kind: 'meteor_barrage',
        ownerId: team1Unit.id,
        ownerTeamIndex: 1,
        phase: 'barrage',
        target: { x: 64, y: 17, z: 64 },
        pos: { x: 64, y: 18, z: 64 },
        meteorsLeft: 5,
        meteorTargets: [{ x: 100, y: 17, z: 100 }],
      }),
    );

    const snap = buildTeamSnapshot(engine, 0);
    expect(snap.disasters.map((d) => d.id).sort()).toEqual([
      'd_enemy_visible_target',
      'd_meteors',
      'd_own_far',
      'd_quake',
    ]);

    const visLaser = snap.disasters.find((d) => d.id === 'd_enemy_visible_target')!;
    expect(visLaser.remainingCap).toEqual({});
    expect(visLaser.burnCooldowns).toEqual({});

    const ownBomb = snap.disasters.find((d) => d.id === 'd_own_far')!;
    expect(ownBomb.remainingCap).toEqual({});
    // Ensure hidden enemy unitId doesn't leak via remainingCap/burnCooldowns
    expect(JSON.stringify(visLaser.remainingCap)).not.toContain(team1Unit.id);
    expect(JSON.stringify(visLaser.burnCooldowns)).not.toContain(team1Unit.id);
    expect(JSON.stringify(ownBomb.remainingCap)).not.toContain(team1Unit.id);

    // Passes wire validation
    const parsed = parseServerMessage(
      JSON.stringify({ type: 'match_tick', tick: 2, snapshot: snap, events: [] }),
    );
    expect(parsed.ok).toBe(true);
  });

  it('applies exact Fog gating to all 6 Wave 4 SimEvents', () => {
    const engine = makeFogEngine(true);
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const visiblePos = { x: 26, y: 17, z: 25 };
    const hiddenPos = { x: 100, y: 17, z: 100 };

    const events: SimEvent[] = [
      { type: 'DISASTER_WARNING', kind: 'obelisk', pos: { ...hiddenPos }, ownerTeamIndex: 0 }, // own -> keep
      { type: 'DISASTER_WARNING', kind: 'obelisk', pos: { ...hiddenPos }, ownerTeamIndex: 1 }, // enemy hidden -> drop
      { type: 'DISASTER_WARNING', kind: 'bomb_500kg', pos: { ...visiblePos }, ownerTeamIndex: 1 }, // enemy visible -> keep
      { type: 'OBELISK_SLAM', pos: { ...hiddenPos } }, // hidden -> drop
      { type: 'OBELISK_SLAM', pos: { ...visiblePos } }, // visible -> keep
      { type: 'LASER_TICK', pos: { ...hiddenPos }, topY: 17 }, // hidden -> drop
      { type: 'LASER_TICK', pos: { ...visiblePos }, topY: 17 }, // visible -> keep
      { type: 'BOMB_EMBEDDED', pos: { ...hiddenPos } }, // hidden -> drop
      { type: 'BOMB_EMBEDDED', pos: { ...visiblePos } }, // visible -> keep
      { type: 'EARTHQUAKE_TICK', intensity: 1 }, // island-wide -> keep
      { type: 'NUKE_DETONATED', waterLevel: 9.5, teamIndex: 1 }, // island-wide -> keep
    ];

    const filtered = filterTeamEvents(engine, events, 0);
    expect(filtered).toEqual([
      { type: 'DISASTER_WARNING', kind: 'obelisk', pos: { ...hiddenPos }, ownerTeamIndex: 0 },
      { type: 'DISASTER_WARNING', kind: 'bomb_500kg', pos: { ...visiblePos }, ownerTeamIndex: 1 },
      { type: 'OBELISK_SLAM', pos: { ...visiblePos } },
      { type: 'LASER_TICK', pos: { ...visiblePos }, topY: 17 },
      { type: 'BOMB_EMBEDDED', pos: { ...visiblePos } },
      { type: 'EARTHQUAKE_TICK', intensity: 1 },
      { type: 'NUKE_DETONATED', waterLevel: 9.5, teamIndex: 1 },
    ]);
  });
});

describe('Forts Mode FogFilter redaction', () => {
  function makeFortsEngine(fogOfWar = true): MatchEngine {
    const config: MatchConfig = {
      seed: 'forts-fog-test',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      gameMode: 'forts',
      fortTemplate: 'siege_causeway',
      mapSize: 'small',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      fogOfWar,
      fogVisionRadius: 18,
      teams: [
        {
          name: 'Red',
          color: '#e63946',
          isCpu: false,
          cpuDifficulty: 'normal',
          nations: ['poland'],
        },
        {
          name: 'Blue',
          color: '#3a86ff',
          isCpu: false,
          cpuDifficulty: 'normal',
          nations: ['uk'],
        },
      ],
    };
    const engine = new MatchEngine(config);
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step(
        { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
        FIXED_DT,
      );
    }
    return engine;
  }

  it('returns forts: null in Classic mode and redacts hidden enemy buildings, slots, cooldowns, and tiers under Fog', () => {
    const classicEngine = makeFogEngine(true);
    expect(buildTeamSnapshot(classicEngine, 0).forts).toBeNull();

    const engine = makeFortsEngine(true);
    expect(engine.forts).not.toBeNull();

    // Let Team 1 build a Watchtower and a Depot on their own slots, and set Team 1 repair cooldown
    engine.activeTeamIndex = 1;
    engine.activeUnitId = engine.units.find((u) => u.teamIndex === 1)!.id;
    const t1Slots = engine.forts!.slots.filter(
      (s) => s.ownerTeamIndex === 1 && !s.isKeep && s.connectedTeams.includes(1),
    );
    expect(t1Slots.length).toBeGreaterThanOrEqual(2);
    expect(engine.fortActionBuild(t1Slots[0].id, 'watchtower')).toBe(true);

    // Reset fortActionUsedThisTurn via internal FortSystem to simulate a second turn build + repair cooldown
    const fortSys = (engine as unknown as {
      fortSystem: {
        onTurnStart: (t: number, r: () => number, a: Record<string, number>) => void;
      };
    }).fortSystem;
    fortSys.onTurnStart(1, () => 0.5, engine.teams[1].ammo);
    expect(engine.fortActionBuild(t1Slots[1].id, 'depot')).toBe(true);

    // Damage Team 1 Keep and repair it on a subsequent turn so Team 1 has repairCooldown > 0
    const t1KeepRef = engine.forts!.buildings.find((b) => b.teamIndex === 1 && b.kind === 'keep')!;
    const rawKeep = (engine as unknown as {
      fortSystem: { buildingMap: Map<string, { state: { hp: number } }> };
    }).fortSystem.buildingMap.get(t1KeepRef.id)!;
    rawKeep.state.hp = 200;
    fortSys.onTurnStart(1, () => 0.5, engine.teams[1].ammo);
    expect(engine.fortActionRepair(t1KeepRef.id)).toBe(true);
    expect(engine.forts!.repairCooldownByTeam[1]).toBeGreaterThan(0);

    // Build a Wonder on a 3rd connected Team 1 slot (if available) to verify global Wonder reveal!
    const t1ThirdSlot = engine.forts!.slots.find(
      (s) =>
        s.ownerTeamIndex === 1 &&
        !s.isKeep &&
        s.buildingId === null &&
        s.connectedTeams.includes(1),
    );
    expect(t1ThirdSlot).toBeDefined();
    fortSys.onTurnStart(1, () => 0.5, engine.teams[1].ammo);
    expect(engine.fortActionBuild(t1ThirdSlot!.id, 'wonder')).toBe(true);

    // Verify Team 1 has unlocked tiers and fortActionUsedThisTurn === true on Team 1's turn
    expect(engine.forts!.unlockedTiersByTeam[1].length).toBeGreaterThan(0);
    expect(engine.forts!.fortActionUsedThisTurn).toBe(true);

    // Snapshot for viewer Team 0 while Team 1 is active under Fog
    const snap0 = buildTeamSnapshot(engine, 0);
    expect(snap0.forts).not.toBeNull();
    const forts0 = snap0.forts!;

    // Team 0 sees all its own buildings
    expect(forts0.buildings.some((b) => b.teamIndex === 0 && b.kind === 'keep')).toBe(true);
    // Team 1's alive connected Wonder IS globally revealed!
    const visibleEnemyWonder = forts0.buildings.find(
      (b) => b.teamIndex === 1 && b.kind === 'wonder',
    );
    expect(visibleEnemyWonder).toBeDefined();
    // Team 1's Keep and Depot are outside Team 0's Fog vision and MUST NOT be leaked
    const t1Keep = engine.forts!.buildings.find((b) => b.teamIndex === 1 && b.kind === 'keep')!;
    expect(engine.fog.isPointVisible(0, t1Keep.pos)).toBe(false);
    expect(forts0.buildings.some((b) => b.id === t1Keep.id)).toBe(false);

    const t1Depot = engine.forts!.buildings.find((b) => b.teamIndex === 1 && b.kind === 'depot')!;
    expect(engine.fog.isPointVisible(0, t1Depot.pos)).toBe(false);
    expect(forts0.buildings.some((b) => b.id === t1Depot.id)).toBe(false);
    // Unspotted enemy home slot is omitted completely
    expect(forts0.slots.some((s) => s.id === t1Depot.slotId)).toBe(false);

    // Cooldowns, unlocked tiers, and opponent fortActionUsedThisTurn are redacted
    expect(forts0.repairCooldownByTeam[0]).toBeGreaterThanOrEqual(0);
    expect(forts0.repairCooldownByTeam[1]).toBe(-1);
    expect(forts0.unlockedTiersByTeam[1]).toEqual([]);
    expect(forts0.fortActionUsedThisTurn).toBe(false);
    // Wonder turns left IS globally revealed
    expect(forts0.wonderTurnsLeftByTeam[1]).toBe(engine.forts!.wonderTurnsLeftByTeam[1]);

    // Neutral slots are included, with unspotted enemy occupancy/connectedTeams stripped
    const neutralSlots = forts0.slots.filter((s) => s.ownerTeamIndex === null);
    expect(neutralSlots.length).toBeGreaterThan(0);
    for (const ns of neutralSlots) {
      if (ns.buildingId === null) {
        expect(ns.connectedTeams.every((t) => t === 0)).toBe(true);
      }
    }

    // Explicitly verify unspotted neutral slot redacts buildingId, connectedTeams, ruinCooldown, and destroyed
    const fortSystemInternal = (engine as unknown as {
      fortSystem: {
        slots: Array<{
          id: string;
          ownerTeamIndex: number | null;
          buildingId: string | null;
          connectedTeams: number[];
          ruinCooldown: number;
          destroyed: boolean;
          x: number;
          y: number;
          z: number;
        }>;
        buildingMap: Map<string, { state: { alive: boolean; isolated: boolean; pos: { x: number; y: number; z: number } } }>;
      };
    }).fortSystem;

    const hiddenNeutral = fortSystemInternal.slots.find(
      (s) => s.ownerTeamIndex === null && !engine.fog.isPointVisible(0, { x: s.x, y: s.y, z: s.z }),
    );
    expect(hiddenNeutral).toBeDefined();
    hiddenNeutral!.buildingId = 'b_unspotted_enemy_neutral';
    hiddenNeutral!.connectedTeams = [0, 1, 2];
    hiddenNeutral!.ruinCooldown = 2;
    hiddenNeutral!.destroyed = true;
    const neutralSnap = buildTeamSnapshot(engine, 0);
    const redactedNeutral = neutralSnap.forts!.slots.find((s) => s.id === hiddenNeutral!.id)!;
    expect(redactedNeutral.buildingId).toBeNull();
    expect(redactedNeutral.connectedTeams).toEqual([0]);
    expect(redactedNeutral.ruinCooldown).toBe(0);
    expect(redactedNeutral.destroyed).toBe(false);
    hiddenNeutral!.buildingId = null;
    hiddenNeutral!.connectedTeams = [];
    hiddenNeutral!.ruinCooldown = 0;
    hiddenNeutral!.destroyed = false;

    // Slot holding a visible building (Team 1 Wonder) MUST strip unspotted 3rd-party team indices from connectedTeams
    const wonderSlot = fortSystemInternal.slots.find((s) => s.id === visibleEnemyWonder!.slotId)!;
    const prevWonderConn = wonderSlot.connectedTeams.slice();
    wonderSlot.connectedTeams = [0, 1, 2];
    const wonderConnSnap = buildTeamSnapshot(engine, 0);
    const redactedWonderSlot = wonderConnSnap.forts!.slots.find((s) => s.id === wonderSlot.id)!;
    expect(redactedWonderSlot.buildingId).toBe(visibleEnemyWonder!.id);
    expect(redactedWonderSlot.connectedTeams).toEqual([0, 1]);
    wonderSlot.connectedTeams = prevWonderConn;

    // Isolated unspotted enemy Wonder MUST stay hidden under Fog!
    const rawWonder = fortSystemInternal.buildingMap.get(visibleEnemyWonder!.id)!;
    rawWonder.state.isolated = true;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    expect(engine.fog.isPointVisible(0, rawWonder.state.pos)).toBe(false);
    const isolatedWonderSnap = buildTeamSnapshot(engine, 0);
    expect(isolatedWonderSnap.forts!.buildings.some((b) => b.id === visibleEnemyWonder!.id)).toBe(
      false,
    );
    rawWonder.state.isolated = false;

    // Historical collapsed (!alive) enemy building MUST be excluded under Fog even if its position is visible
    const t0Unit = engine.units.find((u) => u.teamIndex === 0)!;
    const rawDepot = fortSystemInternal.buildingMap.get(t1Depot.id)!;
    const prevDepotPos = { ...rawDepot.state.pos };
    rawDepot.state.pos = { ...t0Unit.pos };
    rawDepot.state.alive = false;
    expect(engine.fog.isPointVisible(0, rawDepot.state.pos)).toBe(true);
    const deadEnemySnap = buildTeamSnapshot(engine, 0);
    expect(deadEnemySnap.forts!.buildings.some((b) => b.id === t1Depot.id)).toBe(false);
    rawDepot.state.pos = prevDepotPos;
    rawDepot.state.alive = true;

    // Passes wire validation
    expect(
      parseServerMessage(JSON.stringify({ type: 'match_tick', tick: 5, snapshot: snap0, events: [] }))
        .ok,
    ).toBe(true);

    // When MATCH_OVER, everything is revealed
    engine.phase = 'MATCH_OVER';
    const overSnap = buildTeamSnapshot(engine, 0);
    expect(overSnap.forts!.buildings).toHaveLength(engine.forts!.buildings.length);
    expect(overSnap.forts!.repairCooldownByTeam[1]).toBe(engine.forts!.repairCooldownByTeam[1]);
    expect(overSnap.forts!.unlockedTiersByTeam[1]).toEqual(engine.forts!.unlockedTiersByTeam[1]);
  });

  it('honors ProjectileState.ownerTeamIndex for turret shells and gates all 8 FORT_* events under Fog', () => {
    const engine = makeFogEngine(true);
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const visiblePos = { x: 26, y: 17, z: 25 };
    const hiddenPos = { x: 100, y: 17, z: 100 };

    // Turret shell owned by Team 0 (ownerId is a building ID, not a unit ID!) at a hidden position -> visible to Team 0
    // Turret shell owned by Team 1 at a hidden position -> hidden from Team 0
    engine.projectiles.push(
      {
        id: 'turret_shell_own',
        weaponId: 'bazooka',
        ownerId: 'b_turret_t0',
        ownerTeamIndex: 0,
        isTurretShell: true,
        pos: { ...hiddenPos },
        vel: { x: 1, y: 0, z: 0 },
        fuse: 5,
        age: 0.1,
        bounces: false,
        windFactor: 0,
        blastRadius: 2.6,
        maxDamage: 20,
      },
      {
        id: 'turret_shell_enemy_hidden',
        weaponId: 'bazooka',
        ownerId: 'b_turret_t1',
        ownerTeamIndex: 1,
        isTurretShell: true,
        pos: { ...hiddenPos },
        vel: { x: -1, y: 0, z: 0 },
        fuse: 5,
        age: 0.1,
        bounces: false,
        windFactor: 0,
        blastRadius: 2.6,
        maxDamage: 20,
      },
    );

    const snap0 = buildTeamSnapshot(engine, 0);
    expect(snap0.projectiles.map((p) => p.id)).toEqual(['turret_shell_own']);

    const events: SimEvent[] = [
      { type: 'FORT_KEEP_DESTROYED', teamIndex: 1, pos: { ...hiddenPos } }, // global -> keep
      { type: 'FORT_WONDER_TICK', teamIndex: 1, turnsLeft: 2, pos: { ...hiddenPos } }, // global -> keep
      { type: 'FORT_DEPOT_RESUPPLY', teamIndex: 0, weaponIds: ['cluster'], pos: { ...hiddenPos } }, // own -> keep
      { type: 'FORT_DEPOT_RESUPPLY', teamIndex: 1, weaponIds: ['cluster'], pos: { ...visiblePos } }, // enemy even at visible pos -> drop!
      {
        type: 'FORT_BUILDING_BUILT',
        buildingId: 'b_e1',
        slotId: 's_e1',
        kind: 'turret',
        teamIndex: 1,
        level: 1,
        pos: { ...hiddenPos },
      }, // enemy hidden -> drop
      {
        type: 'FORT_BUILDING_BUILT',
        buildingId: 'b_e2',
        slotId: 's_e2',
        kind: 'turret',
        teamIndex: 1,
        level: 1,
        pos: { ...visiblePos },
      }, // enemy visible -> keep
      {
        type: 'FORT_BUILDING_REPAIRED',
        buildingId: 'b_e1',
        teamIndex: 1,
        hpRestored: 40,
        pos: { ...hiddenPos },
      }, // enemy hidden -> drop
      {
        type: 'FORT_BUILDING_DAMAGED',
        buildingId: 'b_e1',
        teamIndex: 1,
        damage: 25,
        hp: 95,
        maxHp: 120,
        pos: { ...hiddenPos },
      }, // enemy hidden -> drop
      {
        type: 'FORT_BUILDING_COLLAPSED',
        buildingId: 'b_e1',
        slotId: 's_e1',
        kind: 'turret',
        teamIndex: 1,
        pos: { ...hiddenPos },
      }, // enemy hidden -> drop
      {
        type: 'FORT_BUILDING_REPAIRED',
        buildingId: 'b_o1',
        teamIndex: 0,
        hpRestored: 50,
        pos: { ...hiddenPos },
      }, // own -> keep
      {
        type: 'FORT_TURRET_FIRE',
        buildingId: 'b_t1',
        teamIndex: 1,
        from: { ...hiddenPos },
        targetPos: { x: 95, y: 17, z: 95 },
      }, // both endpoints hidden -> drop
      {
        type: 'FORT_TURRET_FIRE',
        buildingId: 'b_t2',
        teamIndex: 1,
        from: { ...hiddenPos },
        targetPos: { ...visiblePos },
      }, // target visible -> keep
    ];

    const filtered = filterTeamEvents(engine, events, 0);
    expect(
      filtered.map(
        (e) => `${e.type}:${'buildingId' in e ? e.buildingId : 'teamIndex' in e ? e.teamIndex : ''}`,
      ),
    ).toEqual([
      'FORT_KEEP_DESTROYED:1',
      'FORT_WONDER_TICK:1',
      'FORT_DEPOT_RESUPPLY:0',
      'FORT_BUILDING_BUILT:b_e2',
      'FORT_BUILDING_REPAIRED:b_o1',
      'FORT_TURRET_FIRE:b_t2',
    ]);
  });
});

describe('FogFilter pogo', () => {
  it("only its own team, or one who sees the ball, learns of the stick", () => {
    for (const seen of [false, true]) {
      const engine = makeFogEngine(true);
      const ball = engine.units.find((u) => u.teamIndex === 1)!;
      if (seen) ball.pos = { x: 30, y: 17, z: 25 };
      engine.phase = 'ACTING';
      engine.activeTeamIndex = 1;
      engine.activeUnitId = ball.id;
      engine.selectedWeapon = 'pogo';
      engine.pogoUsedThisTurn = true;
      engine.activeTool = { kind: 'pogo', bounce: 2, topY: 24 };
      engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
      const events: SimEvent[] = [
        { type: 'WEAPON_FIRED', unitId: ball.id, weaponId: 'pogo', pos: { ...ball.pos } },
        { type: 'JUMP', pos: { ...ball.pos }, pogo: 2 },
      ];

      const foe = buildTeamSnapshot(engine, 0);
      expect(foe.activeTool).toEqual(seen ? engine.activeTool : null);
      expect(foe.pogoUsedThisTurn).toBe(false);
      expect(filterTeamEvents(engine, events, 0)).toEqual(seen ? events : []);

      const own = buildTeamSnapshot(engine, 1);
      expect(own.activeTool).toEqual(engine.activeTool);
      expect(own.pogoUsedThisTurn).toBe(true);
    }
  });
});

describe('FogFilter rope', () => {
  /** Team 1 on its turn, swinging; its ball is out of team 0's sight unless `seen`. */
  function ropeOut(seen = false) {
    const engine = makeFogEngine(true);
    const ball = engine.units.find((u) => u.teamIndex === 1)!;
    if (seen) ball.pos = { x: 30, y: 17, z: 25 };
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 1;
    engine.activeUnitId = ball.id;
    engine.selectedWeapon = 'rope';
    engine.ropeLatchesLeft = 3;
    engine.activeTool = {
      kind: 'rope', swung: true, standing: false, restTime: 0, length: 4, pull: 0, reeling: false,
      pivots: [{ ...ball.pos, y: 30 }, { ...ball.pos, y: 24 }],
    };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    const events: SimEvent[] = [{ type: 'WEAPON_FIRED', unitId: ball.id, weaponId: 'rope', pos: { ...ball.pos } }];
    return { engine, ball, events };
  }

  it("an opponent who can't see the ball gets no rope tool and no WEAPON_FIRED", () => {
    const { engine, events } = ropeOut();
    expect(buildTeamSnapshot(engine, 0).activeTool).toBeNull();
    expect(filterTeamEvents(engine, events, 0)).toEqual([]);
    expect(buildTeamSnapshot(engine, 1).activeTool?.kind).toBe('rope');
    expect(filterTeamEvents(engine, events, 1)).toEqual(events);
  });

  it('ropeLatchesLeft is 5 for every opponent under fog', () => {
    for (const seen of [false, true]) {
      const { engine } = ropeOut(seen);
      expect(buildTeamSnapshot(engine, 0).ropeLatchesLeft).toBe(5);
      expect(buildTeamSnapshot(engine, 1).ropeLatchesLeft).toBe(3);
    }
  });

  it('one who sees the ball gets every pivot', () => {
    const { engine, events } = ropeOut(true);
    const snap = buildTeamSnapshot(engine, 0);
    expect(snap.activeTool).toEqual(engine.activeTool);
    expect(filterTeamEvents(engine, events, 0)).toEqual(events);
  });

  it("changing the engine's pivots doesn't change a snapshot already made", () => {
    const { engine } = ropeOut(true);
    const snap = buildTeamSnapshot(engine, 1);
    const tool = engine.activeTool;
    if (tool?.kind !== 'rope' || snap.activeTool?.kind !== 'rope') throw new Error('no rope');
    tool.pivots[0].x += 7;
    tool.pivots.push({ x: 0, y: 0, z: 0 });
    expect(snap.activeTool.pivots).toHaveLength(2);
    expect(snap.activeTool.pivots[0].x).not.toBe(tool.pivots[0].x);
  });

  it("a backflip never names a ball the viewer can't see", () => {
    const { engine, ball } = ropeOut();
    // Taken off where team 0 can see, and out of its sight by the time the event is sent.
    const lit = { ...engine.units.find((u) => u.teamIndex === 0)!.pos };
    const jump: SimEvent = { type: 'JUMP', pos: lit, flipUnitId: ball.id };
    expect(filterTeamEvents(engine, [jump], 0)).toEqual([{ type: 'JUMP', pos: lit }]);
    expect(filterTeamEvents(engine, [jump], 1)).toEqual([]);
    expect(filterTeamEvents(engine, [{ ...jump, pos: { ...ball.pos } }], 0)).toEqual([]);
  });
});
