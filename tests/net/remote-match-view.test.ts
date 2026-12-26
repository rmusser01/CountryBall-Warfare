import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTeamSnapshot, encodeFogGridRle } from '../../src/net/FogFilter';
import { LocalMatchSession, OnlineMatchSession } from '../../src/net/MatchSession';
import {
  CLIENT_BUILD_ID,
  NET_SESSION_STORAGE_KEY,
  NetworkClient,
  type ConnectionState,
  type WebSocketLike,
} from '../../src/net/NetworkClient';
import {
  VERSION_MISMATCH_MESSAGE,
  type ClientMessage,
  type FilteredMatchSnapshot,
  type RoomStatePayload,
  type ServerMessage,
} from '../../src/net/Protocol';
import { RemoteMatchView } from '../../src/net/RemoteMatchView';
import { encodeBase64, encodeVoxelsRle } from '../../src/sim/editor/CustomMapFormat';
import { FOG_EXPLORED, FOG_UNEXPLORED, FOG_VISIBLE } from '../../src/sim/game/FogOfWar';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  AIM_PITCH_MAX,
  AIM_PITCH_MIN,
  DEFAULT_ISLAND_PRESET,
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type CrateState,
  type DisasterState,
  type FireEmberState,
  type GasCloudState,
  type MatchConfig,
  type PlayerInput,
  type ProjectileState,
  type UnitState,
} from '../../src/sim/game/Types';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { cpuMs } from '../cpu-time';

function makeFlatGrid(sizeX = 64, sizeY = 32, sizeZ = 64, surfaceY = 12): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 4 && x < sizeX - 4 && z >= 4 && z < sizeZ - 4) {
        for (let y = 1; y < surfaceY; y++) {
          grid.set(x, y, z, VoxelMaterial.DIRT);
        }
        grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

function makeTestConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'net-view-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: true,
    fogVisionRadius: 20,
    customSpawns: [
      { id: 's0', x: 20, y: 13, z: 20, teamIndex: 0 },
      { id: 's1', x: 48, y: 13, z: 48, teamIndex: 1 },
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
    ...overrides,
  };
}

function makeUnit(overrides: Partial<UnitState> = {}): UnitState {
  return {
    id: 't0_u0',
    teamIndex: 0,
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 150,
    alive: true,
    poisoned: false,
    frozen: false,
    pos: { x: 20.5, y: 14.2, z: 20.5 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: true,
    settled: true,
    sleepTimer: 0,
    fallStartY: 14.2,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<FilteredMatchSnapshot> = {}): FilteredMatchSnapshot {
  return {
    phase: 'ACTING',
    roundNumber: 1,
    turnCount: 1,
    waterLevel: 6.0,
    suddenDeathActive: false,
    wind: { x: 2, z: -1, strength: Math.hypot(2, -1), angle: Math.atan2(-1, 2) },
    teams: [
      {
        index: 0,
        name: 'Red',
        color: '#e63946',
        isCpu: false,
        cpuDifficulty: 'normal',
        ammo: { bazooka: Infinity, grenade: 5, teleport: 2, airstrike: 1, napalm_strike: 1, smg: 2, jetpack: 1 },
        nextUnitCursor: 1,
        totalHp: 100,
      },
      {
        index: 1,
        name: 'Blue',
        color: '#3a86ff',
        isCpu: false,
        cpuDifficulty: 'normal',
        ammo: {},
        nextUnitCursor: 0,
        totalHp: 175,
      },
    ],
    units: [makeUnit()],
    projectiles: [],
    mines: [],
    crates: [],
    fireEmbers: [],
    gasClouds: [],
    critters: [],
    disasters: [],
    forts: null,
    activeTeamIndex: 0,
    activeUnitId: 't0_u0',
    turnTimer: 40,
    retreatTimer: 0,
    selectedWeapon: 'bazooka',
    fuseSeconds: 3,
    isCharging: false,
    chargeRatio: 0,
    shotgunShotsLeft: 2,
    ropeLatchesLeft: 5,
    activeTool: null,
    jetpackUsedThisTurn: false,
    pogoUsedThisTurn: false,
    bridgeUsedThisTurn: false,
    parachuteUsedThisTurn: false,
    parachuteArmed: false,
    lowGravityActive: false,
    lowGravityUsedThisTurn: false,
    damageMultiplier: 1,
    doubleDamageUsedThisTurn: false,
    homingTarget: null,
    radarScan: null,
    winnerTeamIndex: null,
    isDraw: false,
    stats: {
      totalDamageByTeam: [0, 0],
      biggestSingleHit: { unitName: '', damage: 0 },
      drownings: 0,
      shotsFired: 0,
      cratesCollected: 0,
    },
    ...overrides,
  };
}

function makeRleMatchInit(
  grid: VoxelGrid,
  snapshot: FilteredMatchSnapshot,
  overrides: Partial<Extract<ServerMessage, { type: 'match_init' }>> = {},
): Extract<ServerMessage, { type: 'match_init' }> {
  return {
    type: 'match_init',
    snapshotTick: 10,
    localTeamIndex: 0,
    config: makeTestConfig(),
    terrain: {
      kind: 'rle',
      sizeX: grid.sizeX,
      sizeY: grid.sizeY,
      sizeZ: grid.sizeZ,
      voxelsRle: encodeBase64(encodeVoxelsRle(grid.rawData())),
    },
    snapshot,
    fogRle: null,
    ...overrides,
  };
}

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

describe('RemoteMatchView', () => {
  it('reconstructs procedural terrain identically to generateIsland on match_init', () => {
    const config = makeTestConfig({ fogOfWar: false });
    const expectedGrid = new VoxelGrid(128, 64, 128);
    generateIsland(expectedGrid, {
      seed: config.seed,
      preset: config.preset,
      biome: config.biome,
      waterLevel: 6.0,
    });

    const view = new RemoteMatchView();
    view.applyMatchInit({
      type: 'match_init',
      snapshotTick: 0,
      localTeamIndex: 0,
      config,
      terrain: {
        kind: 'procedural',
        seed: config.seed,
        preset: config.preset,
        biome: config.biome,
        mapSize: 'small',
        waterLevel: 6.0,
      },
      snapshot: makeSnapshot(),
      fogRle: null,
    });

    expect(view.grid.sizeX).toBe(128);
    expect(view.grid.sizeY).toBe(64);
    expect(view.grid.sizeZ).toBe(128);
    expect(Buffer.compare(Buffer.from(view.grid.rawData()), Buffer.from(expectedGrid.rawData()))).toBe(0);
    expect(view.getLastAppliedTick()).toBe(0);
  });

  it('defaults config.preset to DEFAULT_ISLAND_PRESET and reproduces country maps bit-for-bit vs MatchEngine', () => {
    const emptyView = new RemoteMatchView();
    expect(emptyView.config.preset).toBe(DEFAULT_ISLAND_PRESET);

    const cases: Array<{
      label: string;
      countryMap: NonNullable<MatchConfig['countryMap']>;
    }> = [
      { label: 'single', countryMap: { layout: 'single', countries: ['italy'] } },
      { label: 'islands-manual', countryMap: { layout: 'islands', countries: ['poland', 'germany'] } },
      {
        label: 'islands-team',
        countryMap: { layout: 'islands', countries: [], useTeamCountries: true },
      },
      { label: 'joined', countryMap: { layout: 'joined', countries: ['italy', 'japan', 'uk'] } },
    ];

    for (const tc of cases) {
      const config: MatchConfig = {
        seed: `country-parity-${tc.label}`,
        preset: 'country',
        countryMap: tc.countryMap,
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
            nations: ['germany', 'uk'],
          },
        ],
      };

      const engine = new MatchEngine(config);
      expect(engine.resolvedCountryMap).not.toBeNull();

      const view = new RemoteMatchView();
      view.applyMatchInit({
        type: 'match_init',
        snapshotTick: 0,
        localTeamIndex: 0,
        config,
        terrain: {
          kind: 'procedural',
          seed: config.seed,
          preset: 'country',
          biome: config.biome,
          mapSize: 'small',
          waterLevel: engine.waterLevel,
          countryMap: {
            layout: engine.resolvedCountryMap!.layout,
            countries: engine.resolvedCountryMap!.countries.slice(),
          },
        },
        snapshot: buildTeamSnapshot(engine, 0),
        fogRle: null,
      });

      expect(
        Buffer.compare(Buffer.from(view.grid.rawData()), Buffer.from(engine.grid.rawData())),
      ).toBe(0);
    }
  });

  it('decodes RLE terrain and initial Fog grid on match_init', () => {
    const sourceGrid = makeFlatGrid(64, 32, 64, 12);
    sourceGrid.carveCrater({ x: 24, y: 12, z: 24 }, 4);

    const fogCells = new Uint8Array(64 * 64);
    fogCells.fill(FOG_UNEXPLORED);
    fogCells[20 * 64 + 20] = FOG_VISIBLE;
    fogCells[25 * 64 + 25] = FOG_EXPLORED;
    const fogRle = encodeBase64(encodeVoxelsRle(fogCells));

    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(sourceGrid, makeSnapshot(), { fogRle }));

    expect(view.grid.sizeX).toBe(64);
    expect(view.grid.sizeY).toBe(32);
    expect(view.grid.sizeZ).toBe(64);
    expect(Buffer.compare(Buffer.from(view.grid.rawData()), Buffer.from(sourceGrid.rawData()))).toBe(0);
    expect(view.fog.getCellState(0, 20, 20)).toBe(FOG_VISIBLE);
    expect(view.fog.getCellState(0, 25, 25)).toBe(FOG_EXPLORED);
    expect(view.fog.getCellState(0, 50, 50)).toBe(FOG_UNEXPLORED);
  });

  it('mirrors radarScan and clears it on a later null', () => {
    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(makeFlatGrid(), makeSnapshot(), { snapshotTick: 1 }));
    const scan = { origin: { x: 1, y: 2, z: 3 }, pings: [{ bearing: 0.2, distance: 40 }] };
    view.applyTick({ type: 'match_tick', tick: 2, snapshot: makeSnapshot({ radarScan: scan }), events: [] });
    expect(view.radarScan).toEqual(scan);
    view.applyTick({ type: 'match_tick', tick: 3, snapshot: makeSnapshot(), events: [] });
    expect(view.radarScan).toBeNull();
  });

  it('drops stale match_tick frames with tick <= lastAppliedTick', () => {
    const grid = makeFlatGrid();
    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot({ turnTimer: 40 }), { snapshotTick: 10 }));

    // Stale tick (equal)
    view.applyTick({
      type: 'match_tick',
      tick: 10,
      snapshot: makeSnapshot({ turnTimer: 12 }),
      events: [{ type: 'JUMP', pos: { x: 1, y: 2, z: 3 } }],
    });
    expect(view.turnTimer).toBe(40);
    expect(view.drainEvents()).toHaveLength(0);

    // Stale tick (older)
    view.applyTick({
      type: 'match_tick',
      tick: 7,
      snapshot: makeSnapshot({ turnTimer: 5 }),
      events: [{ type: 'SPLASH', pos: { x: 1, y: 2, z: 3 } }],
    });
    expect(view.turnTimer).toBe(40);
    expect(view.drainEvents()).toHaveLength(0);

    // Newer tick applies
    view.applyTick({
      type: 'match_tick',
      tick: 13,
      snapshot: makeSnapshot({ turnTimer: 38.5 }),
      events: [{ type: 'JUMP', pos: { x: 20, y: 14, z: 20 } }],
    });
    expect(view.getLastAppliedTick()).toBe(13);
    expect(view.turnTimer).toBe(38.5);
    expect(view.drainEvents()).toHaveLength(1);
    expect(view.drainEvents()).toHaveLength(0);
  });

  it('interpolates units, projectiles, crates, fireEmbers, and gasClouds over ~0.055s without overshoot', () => {
    const grid = makeFlatGrid();
    const proj0: ProjectileState = {
      id: 'p1',
      weaponId: 'bazooka',
      ownerId: 't0_u0',
      pos: { x: 10, y: 15, z: 10 },
      vel: { x: 20, y: 0, z: 0 },
      fuse: 5,
      age: 0.1,
      bounces: false,
      windFactor: 1,
      blastRadius: 4,
      maxDamage: 45,
    };
    const crate0: CrateState = {
      id: 'c1',
      kind: 'health',
      pos: { x: 30, y: 24, z: 30 },
      vel: { x: 0, y: -12, z: 0 },
      parachuting: true,
      grounded: false,
    };
    const ember0: FireEmberState = {
      id: 'e1',
      ownerTeamIndex: 0,
      pos: { x: 15, y: 14, z: 15 },
      vel: { x: 5, y: 2, z: 0 },
      life: 2.5,
      maxLife: 3.0,
      grounded: false,
      lastScorchedKey: null,
      burnCooldowns: {},
    };
    const gas0: GasCloudState = {
      id: 'g1',
      ownerTeamIndex: 0,
      pos: { x: 25, y: 14, z: 25 },
      radius: 5.5,
      life: 3.0,
      maxLife: 3.2,
      affectedUnitIds: [],
      turnEndsLeft: 4,
    };

    const view = new RemoteMatchView();
    view.applyMatchInit(
      makeRleMatchInit(
        grid,
        makeSnapshot({
          units: [makeUnit({ pos: { x: 20, y: 14, z: 20 } })],
          projectiles: [proj0],
          crates: [crate0],
          fireEmbers: [ember0],
          gasClouds: [gas0],
        }),
        { snapshotTick: 10 },
      ),
    );

    view.applyTick({
      type: 'match_tick',
      tick: 13,
      snapshot: makeSnapshot({
        units: [makeUnit({ pos: { x: 22, y: 14, z: 20 } })],
        projectiles: [{ ...proj0, pos: { x: 14, y: 15, z: 10 } }],
        crates: [{ ...crate0, pos: { x: 30, y: 22, z: 30 } }],
        fireEmbers: [{ ...ember0, pos: { x: 17, y: 14, z: 15 } }],
        gasClouds: [{ ...gas0, pos: { x: 27, y: 14, z: 25 } }],
      }),
      events: [],
    });

    // Halfway (~0.0275s)
    view.advanceInterpolation(0.0275);
    expect(view.units[0].pos.x).toBeCloseTo(21, 2);
    expect(view.projectiles[0].pos.x).toBeCloseTo(12, 2);
    expect(view.crates[0].pos.y).toBeCloseTo(23, 2);
    expect(view.fireEmbers[0].pos.x).toBeCloseTo(16, 2);
    expect(view.gasClouds[0].pos.x).toBeCloseTo(26, 2);

    // Complete (~0.055s total) + extra dt should not overshoot
    view.advanceInterpolation(0.05);
    expect(view.units[0].pos.x).toBeCloseTo(22, 5);
    expect(view.projectiles[0].pos.x).toBeCloseTo(14, 5);
    expect(view.crates[0].pos.y).toBeCloseTo(22, 5);
    expect(view.fireEmbers[0].pos.x).toBeCloseTo(17, 5);
    expect(view.gasClouds[0].pos.x).toBeCloseTo(27, 5);

    // Hazard focus point matches centroid of embers + gas clouds
    const focus = view.getHazardFocusPoint();
    expect(focus).not.toBeNull();
    expect(focus!.x).toBeCloseTo((17 + 27) / 2, 4);
  });

  it('snaps immediately on jumps > 6.0 voxels (teleport) and newly revealed/spawned entities', () => {
    const grid = makeFlatGrid();
    const view = new RemoteMatchView();
    view.applyMatchInit(
      makeRleMatchInit(
        grid,
        makeSnapshot({
          units: [makeUnit({ id: 't0_u0', pos: { x: 20, y: 14, z: 20 } })],
        }),
        { snapshotTick: 10 },
      ),
    );

    // Teleport t0_u0 by 15 voxels (> 6.0) AND reveal hidden enemy t1_u0 for the first time
    view.applyTick({
      type: 'match_tick',
      tick: 13,
      snapshot: makeSnapshot({
        units: [
          makeUnit({ id: 't0_u0', pos: { x: 35, y: 14, z: 20 } }),
          makeUnit({ id: 't1_u0', teamIndex: 1, nationId: 'uk', name: 'UK', pos: { x: 48, y: 14, z: 48 } }),
        ],
      }),
      events: [],
    });

    // Even at small dt (or before advancing), both should already be snapped at target
    view.advanceInterpolation(0.005);
    expect(view.units.find((u) => u.id === 't0_u0')!.pos.x).toBeCloseTo(35, 5);
    expect(view.units.find((u) => u.id === 't1_u0')!.pos.x).toBeCloseTo(48, 5);
  });

  it('applies voxelDeltas and fogRle updates during match_tick', () => {
    const grid = makeFlatGrid(64, 32, 64, 12);
    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot(), { snapshotTick: 10 }));
    view.grid.drainDirtyChunks();

    const targetIdx = (12 * 64 + 20) * 64 + 20;
    const newFog = new Uint8Array(64 * 64);
    newFog.fill(FOG_EXPLORED);
    newFog[30 * 64 + 30] = FOG_VISIBLE;
    const fogRle = encodeBase64(encodeVoxelsRle(newFog));

    view.applyTick({
      type: 'match_tick',
      tick: 13,
      snapshot: makeSnapshot(),
      events: [],
      voxelDeltas: [targetIdx, VoxelMaterial.AIR],
      fogRle,
    });

    expect(view.grid.get(20, 12, 20)).toBe(VoxelMaterial.AIR);
    expect(view.grid.drainDirtyChunks().length).toBeGreaterThan(0);
    expect(view.fog.getCellState(0, 30, 30)).toBe(FOG_VISIBLE);
    expect(view.fog.getCellState(0, 10, 10)).toBe(FOG_EXPLORED);
  });

  it('uses server-computed TeamSnapshot.totalHp even when enemy units are omitted by Fog', () => {
    const grid = makeFlatGrid(128, 64, 128, 16);
    const engine = new MatchEngine(
      makeTestConfig({
        fogOfWar: true,
        fogVisionRadius: 15,
        customSpawns: [
          { id: 's0', x: 20, y: 17, z: 20, teamIndex: 0 },
          { id: 's1', x: 105, y: 17, z: 105, teamIndex: 1 },
        ],
      }),
      grid,
    );
    const snap = buildTeamSnapshot(engine, 0);
    // Enemy unit is hidden and omitted from snapshot.units
    expect(snap.units.some((u) => u.teamIndex === 1)).toBe(false);

    const view = new RemoteMatchView();
    view.applyMatchInit(
      makeRleMatchInit(grid, snap, {
        localTeamIndex: 0,
        fogRle: encodeFogGridRle(engine.fog, 0),
      }),
    );

    expect(view.getTeamTotalHp(0)).toBe(100);
    // Enemy total is hidden by fog: unknown reads as 0.
    expect(view.getTeamTotalHp(1)).toBe(0);
  });

  it('treats null team totals as unknown', () => {
    const grid = makeFlatGrid();
    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot(), { snapshotTick: 10 }));
    const base = makeSnapshot();
    view.applyTick({
      type: 'match_tick',
      tick: 11,
      snapshot: {
        ...base,
        teams: [base.teams[0], { ...base.teams[1], totalHp: null, nextUnitCursor: null }],
      },
      events: [],
    });
    expect(view.getTeamTotalHp(1)).toBe(0);
    expect(view.teams[1].nextUnitCursor).toBe(-1);
  });

  it('enforces getLocalTeamIndex, isLocalPlayerControllingTurn, and getViewerTeamIndex (including null on MATCH_OVER)', () => {
    const grid = makeFlatGrid();
    const view = new RemoteMatchView();
    view.applyMatchInit(
      makeRleMatchInit(grid, makeSnapshot({ activeTeamIndex: 0, phase: 'ACTING' }), {
        localTeamIndex: 0,
      }),
    );

    expect(view.getLocalTeamIndex()).toBe(0);
    expect(view.isLocalPlayerControllingTurn()).toBe(true);
    expect(view.getViewerTeamIndex()).toBe(0);

    // Opponent turn -> not controlling, viewer stays locked to localTeamIndex
    view.applyTick({
      type: 'match_tick',
      tick: 15,
      snapshot: makeSnapshot({ activeTeamIndex: 1, phase: 'ACTING' }),
      events: [],
    });
    expect(view.isLocalPlayerControllingTurn()).toBe(false);
    expect(view.getViewerTeamIndex()).toBe(0);

    // Own team taken over by CPU -> not controlling
    const cpuTeams = makeSnapshot().teams.map((t) => (t.index === 0 ? { ...t, isCpu: true } : t));
    view.applyTick({
      type: 'match_tick',
      tick: 16,
      snapshot: makeSnapshot({ activeTeamIndex: 0, phase: 'ACTING', teams: cpuTeams }),
      events: [],
    });
    expect(view.isLocalPlayerControllingTurn()).toBe(false);

    // MATCH_OVER -> getViewerTeamIndex() clears fog to null
    view.applyTick({
      type: 'match_tick',
      tick: 17,
      snapshot: makeSnapshot({ phase: 'MATCH_OVER', winnerTeamIndex: 0 }),
      events: [],
    });
    expect(view.getViewerTeamIndex()).toBeNull();
  });

  it('clamps setLocalAim to [AIM_PITCH_MIN, AIM_PITCH_MAX] and blocks during SMG/drill or opponent turn', () => {
    const grid = makeFlatGrid();
    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot(), { localTeamIndex: 0 }));

    view.setLocalAim(1.2, 10);
    expect(view.getActiveUnit()!.aimYaw).toBeCloseTo(1.2, 5);
    expect(view.getActiveUnit()!.aimPitch).toBeCloseTo(AIM_PITCH_MAX, 5);

    view.setLocalAim(-0.5, -10);
    expect(view.getActiveUnit()!.aimYaw).toBeCloseTo(-0.5, 5);
    expect(view.getActiveUnit()!.aimPitch).toBeCloseTo(AIM_PITCH_MIN, 5);

    // SMG lock
    view.applyTick({
      type: 'match_tick',
      tick: 15,
      snapshot: makeSnapshot({
        units: [makeUnit({ aimYaw: 0.3, aimPitch: 0.2 })],
        activeTool: { kind: 'smg', shotsRemaining: 8, shotCooldown: 0.05, shotsFired: 2 },
      }),
      events: [],
    });
    view.setLocalAim(2.0, 0.8);
    expect(view.getActiveUnit()!.aimYaw).toBeCloseTo(0.3, 5);
    expect(view.getActiveUnit()!.aimPitch).toBeCloseTo(0.2, 5);

    // Drill lock
    view.applyTick({
      type: 'match_tick',
      tick: 16,
      snapshot: makeSnapshot({
        units: [makeUnit({ aimYaw: 0.4, aimPitch: 0.1 })],
        activeTool: { kind: 'drill', timeLeft: 2.0, maxTime: 2.6, distSinceCarve: 0 },
      }),
      events: [],
    });
    view.setLocalAim(1.5, 0.5);
    expect(view.getActiveUnit()!.aimYaw).toBeCloseTo(0.4, 5);

    // Opponent turn lock
    view.applyTick({
      type: 'match_tick',
      tick: 17,
      snapshot: makeSnapshot({
        activeTeamIndex: 1,
        activeUnitId: 't1_u0',
        units: [makeUnit({ id: 't1_u0', teamIndex: 1, aimYaw: 0.7, aimPitch: 0.1 })],
      }),
      events: [],
    });
    view.setLocalAim(2.5, 0.4);
    expect(view.getActiveUnit()!.aimYaw).toBeCloseTo(0.7, 5);
  });

  it('validates teleport targets identically to MatchEngine against grid and fog', () => {
    const grid = makeFlatGrid(64, 32, 64, 12);
    const fogCells = new Uint8Array(64 * 64);
    fogCells.fill(FOG_UNEXPLORED);
    fogCells[20 * 64 + 20] = FOG_EXPLORED;
    const fogRle = encodeBase64(encodeVoxelsRle(fogCells));

    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot(), { fogRle }));

    // Valid explored flat ground (surface at y=12 -> landing y=13)
    const ok = view.validateTeleportTarget({ x: 20.3, y: 13.0, z: 20.7 }, { x: 0, y: 1, z: 0 }, 0);
    expect(ok.valid).toBe(true);
    expect(ok.landingPos).toEqual({ x: 20.5, y: 13 + UNIT_COLLISION_RADIUS, z: 20.5 });

    // Reject steep wall normal
    const steep = view.validateTeleportTarget({ x: 20.3, y: 13.0, z: 20.7 }, { x: 1, y: 0, z: 0 }, 0);
    expect(steep.valid).toBe(false);

    // Reject unexplored Fog cell
    const unexplored = view.validateTeleportTarget(
      { x: 40.3, y: 13.0, z: 40.7 },
      { x: 0, y: 1, z: 0 },
      0,
    );
    expect(unexplored.valid).toBe(false);

    // Reject blocked headroom
    view.grid.set(20, 14, 20, VoxelMaterial.ROCK);
    const blocked = view.validateTeleportTarget(
      { x: 20.3, y: 13.0, z: 20.7 },
      { x: 0, y: 1, z: 0 },
      0,
    );
    expect(blocked.valid).toBe(false);
  });

  it('returns false from isLocalPlayerControllingTurn() before applyMatchInit()', () => {
    const uninitializedView = new RemoteMatchView();
    expect(uninitializedView.isLocalPlayerControllingTurn()).toBe(false);
  });

  it('clamps preserved localAimOverride pitch to blowtorch bounds when blowtorch activates on a tick', () => {
    const grid = makeFlatGrid();
    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot(), { localTeamIndex: 0 }));

    // Aim steeply upward while holding normal weapon
    const steepPitch = (75 * Math.PI) / 180;
    view.setLocalAim(0.8, steepPitch);
    expect(view.getActiveUnit()!.aimPitch).toBeCloseTo(steepPitch, 5);

    // Server activates blowtorch on next tick (blowtorch max pitch is 60 deg)
    const blowtorchMaxPitch = (60 * Math.PI) / 180;
    view.applyTick({
      type: 'match_tick',
      tick: 15,
      snapshot: makeSnapshot({
        units: [makeUnit({ aimYaw: 0.8, aimPitch: blowtorchMaxPitch })],
        activeTool: {
          kind: 'blowtorch',
          timeLeft: 2.5,
          maxTime: 2.6,
          distSinceCarve: 0,
          burnCooldowns: {},
        },
      }),
      events: [],
    });

    expect(view.getActiveUnit()!.aimPitch).toBeCloseTo(blowtorchMaxPitch, 5);

    // Subsequent tick while still blowtorching stays clamped
    view.applyTick({
      type: 'match_tick',
      tick: 16,
      snapshot: makeSnapshot({
        units: [makeUnit({ aimYaw: 0.8, aimPitch: blowtorchMaxPitch })],
        activeTool: {
          kind: 'blowtorch',
          timeLeft: 2.4,
          maxTime: 2.6,
          distSinceCarve: 0.1,
          burnCooldowns: {},
        },
      }),
      events: [],
    });

    expect(view.getActiveUnit()!.aimPitch).toBeCloseTo(blowtorchMaxPitch, 5);
  });

  it('normalizes huge setLocalAim yaw values in O(1) without hanging', () => {
    const grid = makeFlatGrid();
    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot(), { localTeamIndex: 0 }));

    const t0 = cpuMs();
    view.setLocalAim(1e20, 0);
    view.setLocalAim(-1e20, 0.2);
    expect(cpuMs() - t0).toBeLessThan(100);
    expect(Number.isFinite(view.getActiveUnit()!.aimYaw)).toBe(true);
    expect(view.getActiveUnit()!.aimYaw).toBeGreaterThanOrEqual(-Math.PI);
    expect(view.getActiveUnit()!.aimYaw).toBeLessThanOrEqual(Math.PI);
  });
});

describe('OnlineMatchSession', () => {
  function createSession(snapshotOverrides: Partial<FilteredMatchSnapshot> = {}) {
    const sent: ClientMessage[] = [];
    const client = {
      send: (msg: ClientMessage) => {
        sent.push(msg);
        return true;
      },
    };
    const grid = makeFlatGrid();
    const view = new RemoteMatchView();
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot(snapshotOverrides), { localTeamIndex: 0 }));
    const session = new OnlineMatchSession(client, view);
    return { sent, view, session };
  }

  it('sends immediate input on fireHeld and jump rising & falling edges with latched pressed flags', () => {
    const { sent, session } = createSession();

    // Frame 1: fireHeld rising edge (without prior aim change -> aimMode 'delta' 0/0)
    session.step(FIXED_DT, { ...IDLE_INPUT, fireHeld: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: 'input',
      firePressed: true,
      fireHeld: true,
      jumpPressed: false,
      jumpHeld: false,
      aimMode: 'delta',
      aimYaw: 0,
      aimPitch: 0,
    });

    // Frame 2: fireHeld falling edge
    session.step(FIXED_DT, { ...IDLE_INPUT, fireHeld: false });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({
      type: 'input',
      firePressed: false,
      fireHeld: false,
    });

    // Frame 3: jump rising edge
    session.step(FIXED_DT, { ...IDLE_INPUT, jump: true });
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({
      type: 'input',
      jumpPressed: true,
      jumpHeld: true,
    });

    // Frame 4: jump falling edge
    session.step(FIXED_DT, { ...IDLE_INPUT, jump: false });
    expect(sent).toHaveLength(4);
    expect(sent[3]).toMatchObject({
      type: 'input',
      jumpPressed: false,
      jumpHeld: false,
    });
  });

  it('sends immediate input on movement edge and 20Hz steady heartbeat', () => {
    const { sent, session } = createSession();

    // Start moving -> immediate send
    session.step(FIXED_DT, { ...IDLE_INPUT, moveX: 1, moveZ: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'input', moveX: 1, moveZ: 0 });

    // Hold same direction for < 50ms -> no extra send yet
    session.step(0.02, { ...IDLE_INPUT, moveX: 1, moveZ: 0 });
    expect(sent).toHaveLength(1);

    // Cross 50ms -> 20Hz heartbeat fires
    session.step(0.035, { ...IDLE_INPUT, moveX: 1, moveZ: 0 });
    expect(sent).toHaveLength(2);

    // Stop moving -> immediate send
    session.step(FIXED_DT, { ...IDLE_INPUT, moveX: 0, moveZ: 0 });
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({ type: 'input', moveX: 0, moveZ: 0 });
  });

  it('uses aimMode "absolute" normally and "delta" during SMG burst', () => {
    const { sent, view, session } = createSession();

    // Normal aim: updates local aim and sends absolute
    session.step(0.06, { ...IDLE_INPUT, aimDeltaYaw: 0.4, aimDeltaPitch: 0.25 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: 'input',
      aimMode: 'absolute',
    });
    if (sent[0].type === 'input') {
      expect(sent[0].aimYaw).toBeCloseTo(0.4, 5);
      expect(sent[0].aimPitch).toBeCloseTo(0.25, 5);
    }

    // Switch to active SMG burst
    view.applyTick({
      type: 'match_tick',
      tick: 20,
      snapshot: makeSnapshot({
        units: [makeUnit({ aimYaw: 0.4, aimPitch: 0.35 })],
        activeTool: { kind: 'smg', shotsRemaining: 7, shotCooldown: 0.04, shotsFired: 3 },
      }),
      events: [],
    });

    // Accumulate deltas across 2 frames and flush on 20Hz heartbeat
    session.step(0.02, { ...IDLE_INPUT, aimDeltaYaw: 0.05, aimDeltaPitch: -0.02 });
    session.step(0.035, { ...IDLE_INPUT, aimDeltaYaw: 0.03, aimDeltaPitch: -0.01 });

    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({
      type: 'input',
      aimMode: 'delta',
    });
    if (sent[1].type === 'input') {
      expect(sent[1].aimYaw).toBeCloseTo(0.08, 5);
      expect(sent[1].aimPitch).toBeCloseTo(-0.03, 5);
    }
    // Local aim was NOT overwritten during SMG burst
    expect(view.getActiveUnit()!.aimPitch).toBeCloseTo(0.35, 5);
  });

  it('blocks sending inputs and discrete actions when !isLocalPlayerControllingTurn()', () => {
    const { sent, session } = createSession({ activeTeamIndex: 1 });

    session.step(0.1, { ...IDLE_INPUT, moveX: 1, fireHeld: true, jump: true });
    session.selectWeapon('grenade');
    session.cycleWeapon(1);
    session.cycleFuse();
    session.skipTurn();
    session.cancelCharge();
    session.setHomingTarget({ x: 20, y: 14, z: 20 });
    session.clearHomingTarget();
    expect(session.detachJetpack()).toBe(false);
    expect(session.detachPogo()).toBe(false);
    expect(session.executeTeleport({ x: 20, y: 13, z: 20 }, { x: 0, y: 1, z: 0 })).toBe(false);
    expect(session.fireAirstrike({ x: 20, y: 13, z: 20 }, 0)).toBe(false);
    expect(session.fireNapalmStrike({ x: 20, y: 13, z: 20 }, 0)).toBe(false);

    expect(sent).toHaveLength(0);
  });

  it('routes discrete weapon commands to action messages when local player controls the turn', () => {
    const { sent, view, session } = createSession({ selectedWeapon: 'airstrike' });

    session.selectWeapon('grenade');
    session.cycleWeapon(-1);
    session.cycleFuse();
    session.cancelCharge();
    session.setHomingTarget({ x: 10, y: 12, z: 14 });
    session.clearHomingTarget();
    expect(session.fireAirstrike({ x: 25, y: 13, z: 25 }, 0.5)).toBe(true);

    view.applyTick({
      type: 'match_tick',
      tick: 21,
      snapshot: makeSnapshot({ selectedWeapon: 'napalm_strike' }),
      events: [],
    });
    expect(session.fireNapalmStrike({ x: 25, y: 13, z: 25 }, 1.0)).toBe(true);

    view.applyTick({
      type: 'match_tick',
      tick: 22,
      snapshot: makeSnapshot({
        selectedWeapon: 'jetpack',
        activeTool: { kind: 'jetpack', fuel: 3, maxFuel: 4.5, thrusting: false },
      }),
      events: [],
    });
    expect(session.detachJetpack()).toBe(true);
    expect(session.detachPogo()).toBe(false);

    view.applyTick({
      type: 'match_tick',
      tick: 23,
      snapshot: makeSnapshot({ selectedWeapon: 'pogo', activeTool: { kind: 'pogo', bounce: 1, topY: 18 } }),
      events: [],
    });
    expect(session.detachPogo()).toBe(true);

    const fogCells = new Uint8Array(64 * 64);
    fogCells.fill(FOG_EXPLORED);
    view.applyTick({
      type: 'match_tick',
      tick: 24,
      snapshot: makeSnapshot({ selectedWeapon: 'teleport', activeTool: null }),
      events: [],
      fogRle: encodeBase64(encodeVoxelsRle(fogCells)),
    });
    expect(session.executeTeleport({ x: 20.5, y: 13, z: 20.5 }, { x: 0, y: 1, z: 0 })).toBe(true);

    session.skipTurn();

    expect(sent.map((m) => (m.type === 'action' ? m.kind : m.type))).toEqual([
      'select_weapon',
      'cycle_weapon',
      'cycle_fuse',
      'cancel_charge',
      'set_homing_target',
      'clear_homing_target',
      'fire_airstrike',
      'fire_napalm_strike',
      'detach_jetpack',
      'detach_pogo',
      'execute_teleport',
      'skip_turn',
    ]);
  });

  it('sends aimMode "absolute" once after setLocalAim(), then sends "delta" 0/0 and clears localAimOverride while walking', () => {
    const { sent, view, session } = createSession();

    // Explicit local aim -> sends aimMode 'absolute' once on next send
    session.setLocalAim(1.1, 0.3);
    session.step(0.06, IDLE_INPUT);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: 'input',
      aimMode: 'absolute',
    });
    if (sent[0].type === 'input') {
      expect(sent[0].aimYaw).toBeCloseTo(1.1, 5);
      expect(sent[0].aimPitch).toBeCloseTo(0.3, 5);
    }

    // Subsequent heartbeat with no further aiming -> sends aimMode 'delta' 0/0
    session.step(0.06, IDLE_INPUT);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({
      type: 'input',
      aimMode: 'delta',
      aimYaw: 0,
      aimPitch: 0,
    });

    // Walking horizontally without aiming -> sends 'delta' 0/0 and clears localAimOverride
    session.step(FIXED_DT, { ...IDLE_INPUT, moveX: 1, moveZ: 0 });
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({
      type: 'input',
      moveX: 1,
      moveZ: 0,
      aimMode: 'delta',
      aimYaw: 0,
      aimPitch: 0,
    });

    // Server walk heading update on next match_tick must NOT be overwritten by stale localAimOverride (1.1)
    view.applyTick({
      type: 'match_tick',
      tick: 30,
      snapshot: makeSnapshot({
        units: [makeUnit({ yaw: 1.55, aimYaw: 1.55, aimPitch: 0.3 })],
      }),
      events: [],
    });
    expect(view.getActiveUnit()!.yaw).toBeCloseTo(1.55, 5);
    expect(view.getActiveUnit()!.aimYaw).toBeCloseTo(1.55, 5);
  });

  it('does not send a pick of the shoes the ball already has on', () => {
    const { sent, view, session } = createSession();
    const snapshot = makeSnapshot({});
    const active = snapshot.units.find((u) => u.id === snapshot.activeUnitId)!;
    for (const t of snapshot.teams) Object.assign(t.ammo, { running_shoes: 1, climbing_shoes: 1 });
    active.shoes = { kind: 'running_shoes', turns: 1 };
    view.applyTick({ type: 'match_tick', tick: 31, snapshot, events: [] });
    expect(session.selectWeapon('running_shoes')).toBe(false);
    expect(sent).toHaveLength(0);
    expect(session.selectWeapon('climbing_shoes')).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it('pre-validates selectWeapon and cycleWeapon locally and rejects empty/locked weapons without sending', () => {
    const { sent, view, session } = createSession();

    // Empty weapon (banana not in test snapshot ammo -> 0) rejected locally
    expect(session.selectWeapon('banana')).toBe(false);
    expect(sent).toHaveLength(0);

    // Valid weapon with ammo > 0 succeeds and sends
    expect(session.selectWeapon('grenade')).toBe(true);
    expect(sent).toHaveLength(1);

    // Blocked while charging
    view.applyTick({
      type: 'match_tick',
      tick: 31,
      snapshot: makeSnapshot({ isCharging: true }),
      events: [],
    });
    expect(session.selectWeapon('airstrike')).toBe(false);
    expect(session.cycleWeapon(1)).toBe(false);

    // Blocked while activeTool is non-null
    view.applyTick({
      type: 'match_tick',
      tick: 32,
      snapshot: makeSnapshot({
        activeTool: { kind: 'jetpack', fuel: 3, maxFuel: 4.5, thrusting: true },
      }),
      events: [],
    });
    expect(session.selectWeapon('grenade')).toBe(false);
    expect(session.cycleWeapon(-1)).toBe(false);

    // Blocked while shotgun-locked (1/2 shots fired)
    view.applyTick({
      type: 'match_tick',
      tick: 33,
      snapshot: makeSnapshot({ selectedWeapon: 'shotgun', shotgunShotsLeft: 1 }),
      events: [],
    });
    expect(session.selectWeapon('grenade')).toBe(false);
    expect(session.cycleWeapon(1)).toBe(false);

    // Blocked for spent jetpack
    view.applyTick({
      type: 'match_tick',
      tick: 34,
      snapshot: makeSnapshot({ jetpackUsedThisTurn: true }),
      events: [],
    });
    expect(session.selectWeapon('jetpack')).toBe(false);

    // Blocked for a spent Pogo Stick
    view.applyTick({
      type: 'match_tick',
      tick: 35,
      snapshot: makeSnapshot({ pogoUsedThisTurn: true }),
      events: [],
    });
    expect(session.selectWeapon('pogo')).toBe(false);

    // Blocked during RETREAT phase
    view.applyTick({
      type: 'match_tick',
      tick: 36,
      snapshot: makeSnapshot({ phase: 'RETREAT' }),
      events: [],
    });
    expect(session.selectWeapon('grenade')).toBe(false);
    expect(session.cycleWeapon(1)).toBe(false);

    // Only the single valid selectWeapon('grenade') was ever sent
    expect(sent).toHaveLength(1);
  });
});

describe('NetworkClient', () => {
  class FakeWebSocket implements WebSocketLike {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    readyState = FakeWebSocket.CONNECTING;
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;

    constructor(public readonly url: string) {}

    send(data: string): void {
      this.sent.push(data);
    }

    close(): void {
      if (this.readyState === FakeWebSocket.CLOSED) return;
      this.readyState = FakeWebSocket.CLOSED;
      this.onclose?.({ code: 1000, reason: '' });
    }

    triggerOpen(): void {
      this.readyState = FakeWebSocket.OPEN;
      this.onopen?.();
    }

    triggerMessage(msg: ServerMessage): void {
      this.onmessage?.({ data: JSON.stringify(msg) });
    }

    triggerUnexpectedClose(): void {
      this.readyState = FakeWebSocket.CLOSED;
      this.onclose?.({ code: 1006, reason: 'drop' });
    }
  }

  function createMemoryStorage() {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
  }

  function makePlayingRoomState(): RoomStatePayload {
    return {
      roomCode: 'ABC234',
      status: 'PLAYING',
      hostPlayerId: 'p1',
      configSummary: {
        gameMode: 'classic',
        stripStyle: 'random',
        ropeAnchors: false,
        sea: 'normal',
        fortTemplate: 'twin_citadels',
        preset: 'shattered_archipelago',
        biome: 'temperate',
        mapSize: 'small',
        seed: 'seed',
        turnSeconds: 45,
        retreatSeconds: 5,
        ballSelect: true,
        gunGame: false,
        startHp: 100,
        ammo: {},
        suddenDeathRound: 0,
        suddenDeathOneHp: false,
        crateIntervalTurns: 0,
        fogOfWar: true,
        fogVisionRadius: 30,
        superWeapons: 'crates',
      },
      customMapSummary: null,
      teamSlots: [
        {
          teamIndex: 0,
          kind: 'human',
          cpuDifficulty: 'normal',
          name: 'Red',
          color: '#e63946',
          nations: ['poland'],
          ballNames: [],
          graveStyle: 'headstone',
          victorySound: 'fanfare',
          loserSound: 'trombone',
          media: {},
          customNations: {},
          playerId: 'p1',
        },
        {
          teamIndex: 1,
          kind: 'cpu',
          cpuDifficulty: 'normal',
          name: 'Blue',
          color: '#3a86ff',
          nations: ['uk'],
          ballNames: [],
          graveStyle: 'headstone',
          victorySound: 'fanfare',
          loserSound: 'trombone',
          media: {},
          customNations: {},
          playerId: null,
        },
      ],
      players: [
        {
          playerId: 'p1',
          name: 'Alice',
          teamIndex: 0,
          isHost: true,
          ready: true,
          connected: true,
          graceEndsAt: null,
          cpuTakeover: false,
          pendingHumanReclaim: false,
        },
      ],
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects after 5s connect timeout with actionable error message', async () => {
    const sockets: FakeWebSocket[] = [];
    const errors: Array<{ code: string; message: string }> = [];
    const client = new NetworkClient(
      {
        onError: (code, message) => errors.push({ code, message }),
      },
      {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage: createMemoryStorage(),
      },
    );

    const promise = client.connect('ws://localhost:8787/ws');
    const rejection = expect(promise).rejects.toThrow(
      "Could not reach multiplayer server. Start with 'npm run dev:mp' or 'npm start'.",
    );
    await vi.advanceTimersByTimeAsync(5000);
    await rejection;

    expect(client.getConnectionState()).toBe('disconnected');
    expect(errors[0]?.message).toBe(
      "Could not reach multiplayer server. Start with 'npm run dev:mp' or 'npm start'.",
    );
  });

  it('persists reconnect session in sessionStorage and retries with 1s -> 2s -> 4s -> 5s backoff during PLAYING', async () => {
    const sockets: FakeWebSocket[] = [];
    const storage = createMemoryStorage();
    const states: ConnectionState[] = [];

    const client = new NetworkClient(
      {
        onConnectionStateChange: (s) => states.push(s),
      },
      {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage,
      },
    );

    const connectPromise = client.connect('ws://localhost:8787/ws');
    sockets[0].triggerOpen();
    await connectPromise;

    client.send({ type: 'create_room', playerName: 'Alice' });
    sockets[0].triggerMessage({
      type: 'session_assigned',
      roomCode: 'ABC234',
      playerId: 'p1',
      reconnectToken: 'tok_secret_123',
      localTeamIndex: 0,
    });
    sockets[0].triggerMessage({ type: 'room_state', ...makePlayingRoomState() });

    expect(storage.getItem(NET_SESSION_STORAGE_KEY)).toContain('tok_secret_123');
    expect(client.getSavedSession()).toEqual({
      roomCode: 'ABC234',
      reconnectToken: 'tok_secret_123',
      playerName: 'Alice',
      serverUrl: 'ws://localhost:8787/ws',
    });

    // Unexpected drop during PLAYING -> enters reconnecting and retries at 1s, 2s, 4s, 5s
    sockets[0].triggerUnexpectedClose();
    expect(client.getConnectionState()).toBe('reconnecting');
    expect(sockets).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1); // 1s
    expect(sockets).toHaveLength(2);
    sockets[1].triggerUnexpectedClose();

    await vi.advanceTimersByTimeAsync(1999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1); // 2s
    expect(sockets).toHaveLength(3);
    sockets[2].triggerUnexpectedClose();

    await vi.advanceTimersByTimeAsync(3999);
    expect(sockets).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1); // 4s
    expect(sockets).toHaveLength(4);
    sockets[3].triggerUnexpectedClose();

    await vi.advanceTimersByTimeAsync(4999);
    expect(sockets).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1); // 5s (capped)
    expect(sockets).toHaveLength(5);

    // Succeed on 5th socket -> automatically sends join_room with reconnectToken
    sockets[4].triggerOpen();
    expect(client.getConnectionState()).toBe('connected');
    const lastSent = JSON.parse(sockets[4].sent[0]) as ClientMessage;
    expect(lastSent).toEqual({
      type: 'join_room',
      roomCode: 'ABC234',
      playerName: 'Alice',
      reconnectToken: 'tok_secret_123',
      buildId: 'dev',
    });

    // Explicit leave_room clears session and suppresses reconnect
    client.send({ type: 'leave_room' });
    expect(client.getSavedSession()).toBeNull();
    sockets[4].triggerUnexpectedClose();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sockets).toHaveLength(5);
    expect(client.getConnectionState()).toBe('disconnected');

    client.dispose();
  });

  it('create_room and join_room carry the client build id', async () => {
    const sockets: FakeWebSocket[] = [];
    const client = new NetworkClient(
      {},
      {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage: createMemoryStorage(),
      },
    );
    const p = client.connect();
    sockets[0].triggerOpen();
    await p;
    sockets[0].sent.length = 0;

    client.send({ type: 'create_room', playerName: 'A' });
    client.send({ type: 'join_room', roomCode: 'ABCDEF', playerName: 'A' });
    client.send({ type: 'ping', clientTime: 1 });

    const frames = sockets[0].sent.map((raw) => JSON.parse(raw));
    expect(CLIENT_BUILD_ID).toBe('dev');
    expect(frames.map((f) => f.buildId)).toEqual([CLIENT_BUILD_ID, CLIENT_BUILD_ID, undefined]);
    client.dispose();
  });

  it('leaves a seat in a running match behind when its tab closes, for that player only', async () => {
    const seatStorage = createMemoryStorage();
    const sockets: FakeWebSocket[] = [];
    const tab = async (join?: { name: string; token: string }) => {
      const client = new NetworkClient({}, {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage: createMemoryStorage(),
        seatStorage,
      });
      const p = client.connect('ws://localhost:8787/ws');
      const ws = sockets.at(-1)!;
      ws.triggerOpen();
      await p;
      const seated = (token: string) =>
        ws.triggerMessage({ type: 'session_assigned', roomCode: 'ABC234', playerId: 'p1', reconnectToken: token, localTeamIndex: 0 });
      const room = (status: 'LOBBY' | 'PLAYING' | 'MATCH_OVER') =>
        ws.triggerMessage({ type: 'room_state', ...makePlayingRoomState(), status });
      if (join) {
        client.send({ type: 'join_room', roomCode: 'ABC234', playerName: join.name });
        seated(join.token);
        room('PLAYING');
      }
      return { client, ws, seated, room };
    };
    const host = await tab({ name: 'Alice', token: 'tok_host' });
    const guest = await tab({ name: 'Bob', token: 'tok_guest' }); // a second player in the same browser
    const next = await tab();
    expect(next.client.getLastSeat()).toBeNull(); // both tabs are open: nothing to take over
    for (const status of ['LOBBY', 'MATCH_OVER'] as const) {
      host.room(status);
      host.client.keepSeat();
      expect(next.client.getLastSeat()).toBeNull();
    }
    host.room('PLAYING');
    host.client.keepSeat();
    guest.room('PLAYING');
    expect(next.client.getSavedSession()).toBeNull(); // so a new tab does not rejoin by itself
    const seat = { roomCode: 'ABC234', reconnectToken: 'tok_host', playerName: 'Alice', serverUrl: 'ws://localhost:8787/ws' };
    expect(next.client.getLastSeat()).toEqual(seat);

    // Neither a mistyped code nor leaving another room gives it up
    next.client.send({ type: 'join_room', roomCode: 'ZZZZZZ', playerName: 'Alice' });
    next.ws.triggerMessage({ type: 'error', code: 'ROOM_NOT_FOUND', message: 'No such room' });
    expect(next.client.getLastSeat()).toEqual(seat);
    guest.client.send({ type: 'leave_room' });
    expect(next.client.getLastSeat()).toEqual(seat);

    // Taking it back does, and so does being told that it is gone
    const again = await tab();
    again.seated('tok_host');
    expect(next.client.getLastSeat()).toBeNull();
    again.room('PLAYING');
    again.client.keepSeat();
    const late = await tab();
    late.client.send({ type: 'join_room', roomCode: 'ABC234', playerName: 'Alice', reconnectToken: 'tok_host' });
    late.ws.triggerMessage({ type: 'error', code: 'INVALID_TOKEN', message: 'Expired' });
    expect(late.client.getLastSeat()).toBeNull();

    again.client.keepSeat();
    expect(next.client.getLastSeat()?.reconnectToken).toBe('tok_host');
    vi.setSystemTime(Date.now() + 3 * 3600_000);
    expect(next.client.getLastSeat()).toBeNull();
    for (const t of [host, guest, next, again, late]) t.client.dispose();
  });

  it('leaves the seat to the tab that took it over, and comes back from a drop on the end screen', async () => {
    const seatStorage = createMemoryStorage();
    const sockets: FakeWebSocket[] = [];
    const client = new NetworkClient({}, {
      webSocketFactory: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      storage: createMemoryStorage(),
      seatStorage,
    });
    const p = client.connect('ws://localhost:8787/ws');
    sockets[0].triggerOpen();
    await p;
    const seat = { type: 'session_assigned', roomCode: 'ABC234', playerId: 'p1', reconnectToken: 'tok_two', localTeamIndex: 0 } as const;
    sockets[0].triggerMessage(seat);
    sockets[0].triggerMessage({ type: 'room_state', ...makePlayingRoomState(), status: 'MATCH_OVER' });
    sockets[0].triggerUnexpectedClose();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    sockets[1].triggerOpen();
    sockets[1].triggerMessage(seat);
    sockets[1].triggerMessage({ type: 'room_state', ...makePlayingRoomState() });

    sockets[1].readyState = FakeWebSocket.CLOSED;
    sockets[1].onclose?.({ code: 1000, reason: 'replaced by reconnect' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sockets).toHaveLength(2);
    expect(client.getConnectionState()).toBe('disconnected');
    client.keepSeat(); // the other tab has it
    expect(client.getLastSeat()).toEqual(client.getSavedSession());
    expect(seatStorage.getItem('cbw_net_seat_v1')).toBeNull();
    client.dispose();
  });

  it('a reconnect to the default URL carries the build id', async () => {
    const sockets: FakeWebSocket[] = [];
    const client = new NetworkClient(
      {},
      {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage: createMemoryStorage(),
      },
    );
    const p = client.connect();
    sockets[0].triggerOpen();
    await p;
    client.send({ type: 'create_room', playerName: 'Alice' });
    sockets[0].triggerMessage({
      type: 'session_assigned',
      roomCode: 'ABC234',
      playerId: 'p1',
      reconnectToken: 'tok_secret_123',
      localTeamIndex: 0,
    });
    sockets[0].triggerMessage({ type: 'room_state', ...makePlayingRoomState() });

    sockets[0].triggerUnexpectedClose();
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1].triggerOpen();

    expect(JSON.parse(sockets[1].sent[0]).buildId).toBe(CLIENT_BUILD_ID);
    client.dispose();
  });

  it("a custom server URL sends the 'dev' wildcard build id", async () => {
    const sockets: FakeWebSocket[] = [];
    const client = new NetworkClient(
      {},
      {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage: createMemoryStorage(),
      },
    );
    const p = client.connect('192.168.1.20:8787');
    sockets[0].triggerOpen();
    await p;
    sockets[0].sent.length = 0;

    client.send({ type: 'create_room', playerName: 'A' });
    client.send({ type: 'join_room', roomCode: 'ABCDEF', playerName: 'A' });

    const frames = sockets[0].sent.map((raw) => JSON.parse(raw));
    expect(frames.map((f) => f.buildId)).toEqual(['dev', 'dev']);
    client.dispose();
  });

  it('VERSION_MISMATCH stops auto-reconnect', async () => {
    const sockets: FakeWebSocket[] = [];
    const errors: Array<{ code: string; message: string }> = [];
    const client = new NetworkClient(
      { onError: (code, message) => errors.push({ code, message }) },
      {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage: createMemoryStorage(),
      },
    );
    const p = client.connect('ws://localhost:8787/ws');
    sockets[0].triggerOpen();
    await p;
    sockets[0].triggerMessage({
      type: 'session_assigned',
      roomCode: 'ABC234',
      playerId: 'p1',
      reconnectToken: 'tok_version_test',
      localTeamIndex: 0,
    });
    sockets[0].triggerMessage({ type: 'room_state', ...makePlayingRoomState() });

    // Drop (server redeployed) -> reconnect -> the new build refuses the old client
    sockets[0].triggerUnexpectedClose();
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1].triggerOpen();
    sockets[1].triggerMessage({
      type: 'error',
      code: 'VERSION_MISMATCH',
      message: VERSION_MISMATCH_MESSAGE,
    });

    expect(client.getConnectionState()).toBe('disconnected');
    expect(client.getSavedSession()).toBeNull();
    expect(errors).toEqual([{ code: 'VERSION_MISMATCH', message: VERSION_MISMATCH_MESSAGE }]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sockets).toHaveLength(2);
    client.dispose();
  });

  it('does not auto-reconnect after KICKED/expired errors and tracks RTT ping via pong', async () => {
    let fakeNow = 1000;
    const sockets: FakeWebSocket[] = [];
    const storage = createMemoryStorage();
    const client = new NetworkClient(
      {},
      {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage,
        now: () => fakeNow,
      },
    );

    const p = client.connect('ws://localhost:8787/ws');
    sockets[0].triggerOpen();
    await p;

    fakeNow = 1042;
    sockets[0].triggerMessage({ type: 'pong', clientTime: 1000 });
    expect(client.getPingMs()).toBe(42);

    sockets[0].triggerMessage({
      type: 'session_assigned',
      roomCode: 'ABC234',
      playerId: 'p1',
      reconnectToken: 'tok_kick_test',
      localTeamIndex: 0,
    });
    sockets[0].triggerMessage({ type: 'room_state', ...makePlayingRoomState() });
    expect(client.getSavedSession()).not.toBeNull();

    // KICKED error clears saved session and blocks auto-reconnect on close
    sockets[0].triggerMessage({ type: 'error', code: 'KICKED', message: 'Removed by host' });
    expect(client.getSavedSession()).toBeNull();

    sockets[0].triggerUnexpectedClose();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sockets).toHaveLength(1);
    expect(client.getConnectionState()).toBe('disconnected');
    client.dispose();
  });

  it('rejects in-flight connect() promise cleanly on disconnect(), dispose(), or a second connect()', async () => {
    const sockets: FakeWebSocket[] = [];
    const client = new NetworkClient(
      {},
      {
        webSocketFactory: (url) => {
          const ws = new FakeWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        storage: createMemoryStorage(),
      },
    );

    // 1. Cancelled by disconnect()
    const firstPromise = client.connect('ws://localhost:8787/ws');
    client.disconnect(true);
    await expect(firstPromise).rejects.toThrow(/cancel/i);

    // 2. Superseded by a second connect()
    const secondPromise = client.connect('ws://localhost:8787/ws');
    const thirdPromise = client.connect('ws://localhost:8787/ws');
    await expect(secondPromise).rejects.toThrow(/supersed/i);

    // 3. Cancelled by dispose()
    client.dispose();
    await expect(thirdPromise).rejects.toThrow(/cancel/i);
  });

  it('closes socket, clears session, and stops pinging when INVALID_TOKEN or ROOM_NOT_FOUND arrives after reconnect onopen', async () => {
    for (const terminalCode of ['INVALID_TOKEN', 'ROOM_NOT_FOUND'] as const) {
      const sockets: FakeWebSocket[] = [];
      const errors: Array<{ code: string; message: string }> = [];
      const storage = createMemoryStorage();
      const client = new NetworkClient(
        {
          onError: (code, message) => errors.push({ code, message }),
        },
        {
          webSocketFactory: (url) => {
            const ws = new FakeWebSocket(url);
            sockets.push(ws);
            return ws;
          },
          storage,
        },
      );

      const p = client.connect('ws://localhost:8787/ws');
      sockets[0].triggerOpen();
      await p;

      sockets[0].triggerMessage({
        type: 'session_assigned',
        roomCode: 'ABC234',
        playerId: 'p1',
        reconnectToken: 'tok_terminal_test',
        localTeamIndex: 0,
      });
      sockets[0].triggerMessage({ type: 'room_state', ...makePlayingRoomState() });

      // Drop mid-match -> reconnect opens second socket -> becomes 'connected' awaiting join_room ack
      sockets[0].triggerUnexpectedClose();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sockets).toHaveLength(2);
      sockets[1].triggerOpen();
      expect(client.getConnectionState()).toBe('connected');

      const sentBeforeError = sockets[1].sent.length;
      // Server rejects join_room with terminal error while connectionState === 'connected'
      sockets[1].triggerMessage({
        type: 'error',
        code: terminalCode,
        message: `Rejected: ${terminalCode}`,
      });

      expect(sockets[1].readyState).toBe(FakeWebSocket.CLOSED);
      expect(client.getConnectionState()).toBe('disconnected');
      expect(client.getSavedSession()).toBeNull();
      expect(errors).toEqual([{ code: terminalCode, message: `Rejected: ${terminalCode}` }]);

      // Advance 15s: no further pings sent and no further reconnect sockets created
      await vi.advanceTimersByTimeAsync(15_000);
      expect(sockets[1].sent.length).toBe(sentBeforeError);
      expect(sockets).toHaveLength(2);

      client.dispose();
    }
  });
});

describe('LocalMatchSession', () => {
  it('advances MatchEngine with fixed-dt accumulator and drains events', () => {
    const grid = makeFlatGrid(128, 64, 128, 16);
    const engine = new MatchEngine(makeTestConfig({ fogOfWar: false }), grid);
    const session = new LocalMatchSession(engine);

    expect(session.mode).toBe('local');
    expect(session.view).toBe(engine);
    expect(session.view.isLocalPlayerControllingTurn()).toBe(true);

    // Step past TURN_INTRO (1.2s) into ACTING
    let eventsCount = 0;
    for (let i = 0; i < 20; i++) {
      eventsCount += session.step(0.08, IDLE_INPUT).length;
    }
    expect(engine.phase).toBe('ACTING');
    expect(eventsCount).toBeGreaterThanOrEqual(1);

    expect(session.selectWeapon('grenade')).toBe(true);
    expect(engine.selectedWeapon).toBe('grenade');
    engine.teams[0].ammo.banana = 0;
    expect(session.selectWeapon('banana')).toBe(false);
    expect(engine.selectedWeapon).toBe('grenade');
    session.cycleFuse();
    expect(engine.fuseSeconds).toBe(4);
    session.dispose();
  });

  it('a Pogo Stick landing in the middle of a slow frame still sees Space held', () => {
    const engine = new MatchEngine(makeTestConfig({ fogOfWar: false }), makeFlatGrid(128, 64, 128, 16));
    const session = new LocalMatchSession(engine);
    for (let i = 0; i < 20; i++) session.step(0.08, IDLE_INPUT);
    expect(engine.phase).toBe('ACTING');
    session.selectWeapon('pogo');
    session.step(FIXED_DT, { ...IDLE_INPUT, fireHeld: true });

    const bounces: number[] = [];
    for (let i = 0; i < 80; i++) {
      session.step(FIXED_DT * 3, { ...IDLE_INPUT, jump: true });
      if (engine.activeTool?.kind === 'pogo' && bounces.at(-1) !== engine.activeTool.bounce) {
        bounces.push(engine.activeTool.bounce);
      }
    }
    expect(bounces).toEqual([0, 1, 2, 3]);
    expect(session.detachPogo()).toBe(true);
    session.dispose();
  });

  it('preserves held jetpack thrust across multi-substep frames', () => {
    const grid = makeFlatGrid(128, 64, 128, 16);
    const engine = new MatchEngine(makeTestConfig({ fogOfWar: false }), grid);
    const session = new LocalMatchSession(engine);

    // Advance out of TURN_INTRO into ACTING
    for (let i = 0; i < 20; i++) {
      session.step(0.08, IDLE_INPUT);
    }
    expect(engine.phase).toBe('ACTING');

    // Equip and activate jetpack
    session.selectWeapon('jetpack');
    session.step(FIXED_DT, { ...IDLE_INPUT, fireHeld: true });
    expect(engine.activeTool?.kind).toBe('jetpack');

    const startFuel = engine.activeTool?.kind === 'jetpack' ? engine.activeTool.fuel : 0;

    // Simulate a slow frame (~30fps = 3 fixed substeps) with jump held for jetpack thrust
    session.step(FIXED_DT * 3, { ...IDLE_INPUT, jump: true });

    expect(engine.activeTool?.kind).toBe('jetpack');
    if (engine.activeTool?.kind === 'jetpack') {
      // All 3 substeps must have been thrusting (thrusting stays true & fuel consumed for all 3 ticks)
      expect(engine.activeTool.thrusting).toBe(true);
      expect(startFuel - engine.activeTool.fuel).toBeCloseTo(FIXED_DT * 3, 5);
    }

    session.dispose();
  });

  it('hazard focus ignores settled gas clouds', () => {
    const settled: GasCloudState = {
      id: 'g1',
      ownerTeamIndex: 0,
      pos: { x: 25, y: 14, z: 25 },
      radius: 5.5,
      life: 0,
      maxLife: 3.2,
      affectedUnitIds: [],
      turnEndsLeft: 2,
    };
    const view = new RemoteMatchView();
    view.applyMatchInit(
      makeRleMatchInit(makeFlatGrid(), makeSnapshot({ gasClouds: [settled] }), { snapshotTick: 10 }),
    );
    expect(view.getHazardFocusPoint()).toBeNull();
    view.applyTick({
      type: 'match_tick',
      tick: 11,
      snapshot: makeSnapshot({
        gasClouds: [settled],
        fireEmbers: [
          {
            id: 'e1',
            ownerTeamIndex: 0,
            pos: { x: 17, y: 14, z: 20 },
            vel: { x: 0, y: 0, z: 0 },
            life: 2,
            maxLife: 3,
            grounded: true,
            lastScorchedKey: null,
            burnCooldowns: {},
          },
        ],
      }),
      events: [],
    });
    expect(view.getHazardFocusPoint()!.x).toBe(17);
  });

  it('syncs activeDisasters with cloned vectors, clears on reset, and resolves getDisasterFocusPoint() priority', () => {
    const makeD = (overrides: Partial<DisasterState>): DisasterState => ({
      id: 'd1',
      kind: 'obelisk',
      ownerId: 't0_u0',
      ownerTeamIndex: 0,
      phase: 'falling',
      timer: 0,
      age: 0.1,
      target: { x: 20, y: 12, z: 20 },
      pos: { x: 20, y: 28, z: 20 },
      vel: { x: 0, y: -30, z: 0 },
      slamsLeft: 6,
      tickTimer: 0,
      meteorsLeft: 0,
      meteorTargets: [],
      remainingCap: {},
      burnCooldowns: {},
      carveFloorY: 0,
      ...overrides,
    });

    const grid = makeFlatGrid(64, 32, 64, 12);
    const view = new RemoteMatchView();
    const obelisk = makeD({ id: 'd_ob', kind: 'obelisk', pos: { x: 22, y: 26, z: 22 } });
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot({ disasters: [obelisk] }), { snapshotTick: 10 }));

    expect(view.activeDisasters).toHaveLength(1);
    // Cloned vectors — mutating input must not mutate view state
    obelisk.pos.x = 999;
    expect(view.activeDisasters[0].pos.x).toBe(22);
    expect(view.getDisasterFocusPoint()).toEqual({ x: 22, y: 26, z: 22 });

    // Priority: bomb_500kg > orbital_laser > obelisk > meteor_barrage > earthquake (null)
    view.applyTick({
      type: 'match_tick',
      tick: 11,
      snapshot: makeSnapshot({
        disasters: [
          makeD({ id: 'd_eq', kind: 'earthquake', phase: 'quake', pos: { x: 10, y: 12, z: 10 } }),
          makeD({ id: 'd_mb', kind: 'meteor_barrage', phase: 'barrage', pos: { x: 32, y: 18, z: 32 } }),
          makeD({ id: 'd_ob', kind: 'obelisk', pos: { x: 22, y: 20, z: 22 } }),
          makeD({ id: 'd_ls', kind: 'orbital_laser', phase: 'beam', pos: { x: 30, y: 15, z: 30 } }),
          makeD({ id: 'd_bm', kind: 'bomb_500kg', phase: 'embedded', pos: { x: 44, y: 13, z: 44 } }),
        ],
      }),
      events: [],
    });
    expect(view.getDisasterFocusPoint()).toEqual({ x: 44, y: 13, z: 44 });

    // Without bomb -> orbital_laser wins
    view.applyTick({
      type: 'match_tick',
      tick: 12,
      snapshot: makeSnapshot({
        disasters: [
          makeD({ id: 'd_ob', kind: 'obelisk', pos: { x: 22, y: 20, z: 22 } }),
          makeD({ id: 'd_ls', kind: 'orbital_laser', phase: 'beam', pos: { x: 30, y: 15, z: 30 } }),
        ],
      }),
      events: [],
    });
    expect(view.getDisasterFocusPoint()).toEqual({ x: 30, y: 15, z: 30 });

    // Only meteor_barrage -> island center
    view.applyTick({
      type: 'match_tick',
      tick: 13,
      snapshot: makeSnapshot({
        disasters: [
          makeD({ id: 'd_mb', kind: 'meteor_barrage', phase: 'barrage', pos: { x: 5, y: 18, z: 5 } }),
        ],
      }),
      events: [],
    });
    expect(view.getDisasterFocusPoint()).toEqual({ x: 32, y: 18, z: 32 });

    // Only earthquake -> null
    view.applyTick({
      type: 'match_tick',
      tick: 14,
      snapshot: makeSnapshot({
        disasters: [
          makeD({ id: 'd_eq', kind: 'earthquake', phase: 'quake', pos: { x: 32, y: 12, z: 32 } }),
        ],
      }),
      events: [],
    });
    expect(view.getDisasterFocusPoint()).toBeNull();

    // Reset via applyMatchInit clears disasters
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot({ disasters: [] }), { snapshotTick: 0 }));
    expect(view.activeDisasters).toHaveLength(0);
    expect(view.getDisasterFocusPoint()).toBeNull();
  });

  it('clones and syncs snapshot.forts, resets on match_init, and tracks FORT_TURRET_FIRE focus during RESOLVING', () => {
    const grid = makeFlatGrid(64, 32, 64, 12);
    const view = new RemoteMatchView();
    const fortsInput = {
      slots: [
        {
          id: 't0_keep',
          x: 20,
          y: 12,
          z: 20,
          ownerTeamIndex: 0,
          isKeep: true,
          neighbors: ['t0_s1'],
          ruinCooldown: 0,
          destroyed: false,
          buildingId: 'b_keep_0',
          connectedTeams: [0],
        },
      ],
      buildings: [
        {
          id: 'b_keep_0',
          slotId: 't0_keep',
          kind: 'keep' as const,
          teamIndex: 0,
          level: 1 as const,
          hp: 350,
          maxHp: 350,
          pos: { x: 20, y: 12, z: 20 },
          bounds: { minX: 14, minY: 12, minZ: 14, maxX: 26, maxY: 22, maxZ: 26 },
          foundationRatio: 1,
          structureRatio: 1,
          isolated: false,
          alive: true,
        },
      ],
      fortActionUsedThisTurn: false,
      repairCooldownByTeam: [0, -1],
      wonderTurnsLeftByTeam: [null, null],
      unlockedTiersByTeam: [['watchtower:1'], []],
    };

    view.applyMatchInit(
      makeRleMatchInit(grid, makeSnapshot({ forts: fortsInput } as never), { snapshotTick: 10 }),
    );
    expect(view.forts).not.toBeNull();
    expect(view.forts!.buildings[0].hp).toBe(350);

    // External mutation must not mutate RemoteMatchView.forts
    fortsInput.buildings[0].pos.x = 999;
    fortsInput.slots[0].connectedTeams.push(1);
    expect(view.forts!.buildings[0].pos.x).toBe(20);
    expect(view.forts!.slots[0].connectedTeams).toEqual([0]);
    expect(view.getFortFocusPoint()).toBeNull();

    // During RESOLVING, FORT_TURRET_FIRE sets fort focus briefly
    view.applyTick({
      type: 'match_tick',
      tick: 11,
      snapshot: makeSnapshot({ phase: 'RESOLVING', forts: fortsInput } as never),
      events: [
        {
          type: 'FORT_TURRET_FIRE',
          buildingId: 'b_turret_1',
          teamIndex: 1,
          from: { x: 48, y: 18, z: 48 },
          targetPos: { x: 20, y: 14, z: 20 },
        },
      ],
    });
    expect(view.getFortFocusPoint()).toEqual({ x: 20, y: 14, z: 20 });

    // Decays back to null once telegraph window elapses
    view.advanceInterpolation(0.6);
    expect(view.getFortFocusPoint()).toBeNull();

    // Clears immediately when an isTurretShell projectile arrives during RESOLVING
    view.applyTick({
      type: 'match_tick',
      tick: 12,
      snapshot: makeSnapshot({ phase: 'RESOLVING', forts: fortsInput }),
      events: [
        {
          type: 'FORT_TURRET_FIRE',
          buildingId: 'b_turret_1',
          teamIndex: 1,
          from: { x: 48, y: 18, z: 48 },
          targetPos: { x: 24, y: 14, z: 24 },
        },
      ],
    });
    expect(view.getFortFocusPoint()).toEqual({ x: 24, y: 14, z: 24 });

    view.applyTick({
      type: 'match_tick',
      tick: 13,
      snapshot: makeSnapshot({
        phase: 'RESOLVING',
        forts: fortsInput,
        projectiles: [
          {
            id: 'p_turret_1',
            weaponId: 'bazooka',
            ownerId: 'b_turret_1',
            ownerTeamIndex: 1,
            isTurretShell: true,
            pos: { x: 40, y: 20, z: 40 },
            vel: { x: -12, y: 2, z: -12 },
            fuse: 5,
            age: 0.05,
            bounces: false,
            windFactor: 0,
            blastRadius: 2.6,
            maxDamage: 20,
          },
        ],
      }),
      events: [],
    });
    expect(view.getFortFocusPoint()).toBeNull();

    // Clears immediately when phase transitions out of RESOLVING
    view.applyTick({
      type: 'match_tick',
      tick: 14,
      snapshot: makeSnapshot({ phase: 'RESOLVING', forts: fortsInput }),
      events: [
        {
          type: 'FORT_TURRET_FIRE',
          buildingId: 'b_turret_1',
          teamIndex: 1,
          from: { x: 48, y: 18, z: 48 },
          targetPos: { x: 26, y: 14, z: 26 },
        },
      ],
    });
    expect(view.getFortFocusPoint()).toEqual({ x: 26, y: 14, z: 26 });

    view.applyTick({
      type: 'match_tick',
      tick: 15,
      snapshot: makeSnapshot({ phase: 'TURN_END', forts: fortsInput }),
      events: [],
    });
    expect(view.getFortFocusPoint()).toBeNull();

    // Re-init with forts: null resets cleanly
    view.applyMatchInit(makeRleMatchInit(grid, makeSnapshot({ forts: null } as never), { snapshotTick: 0 }));
    expect(view.forts).toBeNull();
    expect(view.getFortFocusPoint()).toBeNull();
  });

  it('builds a strip grid from RLE terrain for a Side View match, steel intact', () => {
    const grid = new VoxelGrid(192, 72, 8, { strip: true });
    grid.set(10, 5, 4, VoxelMaterial.STEEL);
    grid.set(11, 5, 4, VoxelMaterial.DIRT);
    const view = new RemoteMatchView();
    view.applyMatchInit(
      makeRleMatchInit(grid, makeSnapshot(), {
        config: makeTestConfig({ gameMode: 'side', mapSize: 'small', fogOfWar: false }),
      }),
    );
    expect(view.grid.strip).toBeTruthy();
    expect(view.grid.get(10, 5, 4)).toBe(VoxelMaterial.STEEL);
    expect(Buffer.compare(Buffer.from(view.grid.rawData()), Buffer.from(grid.rawData()))).toBe(0);
  });

});
