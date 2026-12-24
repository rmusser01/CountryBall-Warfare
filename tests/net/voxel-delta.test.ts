import { describe, expect, it } from 'vitest';
import {
  FOG_EXPLORED,
  FOG_VISIBLE,
  FogOfWar,
} from '../../src/sim/game/FogOfWar';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  AIM_PITCH_MAX,
  AIM_PITCH_MIN,
  FIXED_DT,
  INITIAL_WATER_LEVEL,
  VoxelMaterial,
  type MatchConfig,
  type MatchView,
  type PlayerInput,
  type UnitState,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { cpuMs } from '../cpu-time';

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function makeFlatIslandGrid(surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 12 && x <= 115 && z >= 12 && z <= 115) {
        for (let y = 1; y < surfaceY; y++) {
          grid.set(x, y, z, VoxelMaterial.DIRT);
        }
        grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'voxel-delta-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    teams: [
      {
        name: 'Human Team',
        color: '#e63946',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['poland'],
      },
      {
        name: 'CPU Team',
        color: '#3a86ff',
        isCpu: true,
        cpuDifficulty: 'normal',
        nations: ['uk'],
      },
    ],
    ...overrides,
  };
}

function makeUnit(partial: Partial<UnitState> & { id: string; teamIndex: number }): UnitState {
  const pos = partial.pos ?? { x: 40, y: 12, z: 40 };
  return {
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 150,
    alive: true,
    poisoned: false,
    frozen: false,
    pos,
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: true,
    settled: true,
    sleepTimer: 0,
    fallStartY: pos.y,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    ...partial,
  };
}

describe('VoxelGrid delta tracking', () => {
  it('is disabled by default and drains empty when not enabled', () => {
    const grid = new VoxelGrid();
    grid.set(10, 5, 10, VoxelMaterial.ROCK);
    grid.carveCrater({ x: 10, y: 5, z: 10 }, 2);
    expect(grid.drainVoxelDeltas()).toEqual([]);
  });

  it('reproduces bit-identical terrain across set, no-op set, carveCrater, and speck pruning', () => {
    const serverGrid = makeFlatIslandGrid(16);

    // Add an isolated 2-voxel floating speck inside the future crater prune box
    // and a 1-voxel speck so speck-pruning writes are exercised too
    serverGrid.set(34, 22, 30, VoxelMaterial.ROCK);
    serverGrid.set(26, 22, 30, VoxelMaterial.DIRT);
    serverGrid.set(26, 23, 30, VoxelMaterial.DIRT);

    // Snapshot client grid before enabling delta tracking
    const clientGrid = serverGrid.clone();
    clientGrid.drainDirtyChunks();

    serverGrid.enableDeltaTracking();

    // No-op set (already DIRT) should produce no delta
    serverGrid.set(20, 10, 20, VoxelMaterial.DIRT);
    expect(serverGrid.drainVoxelDeltas()).toEqual([]);

    // Real set mutations
    serverGrid.set(45, 17, 45, VoxelMaterial.CHARRED);
    serverGrid.set(46, 17, 45, VoxelMaterial.ROCK);

    // Crater + rim charring + speck pruning
    serverGrid.carveCrater({ x: 30, y: 16, z: 30 }, 4);

    // Follow-up crater overlapping charred rim (exercises charred -> air & noop char)
    serverGrid.carveCrater({ x: 32, y: 15, z: 30 }, 2.5);

    const deltas = serverGrid.drainVoxelDeltas();
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.length % 2).toBe(0);

    // Draining clears buffer
    expect(serverGrid.drainVoxelDeltas()).toEqual([]);

    clientGrid.applyVoxelDeltas(deltas);

    // First differing voxel index (-1 = identical); toEqual on 1M voxels takes ~6s
    const serverData = serverGrid.rawData();
    expect(clientGrid.rawData().findIndex((v, i) => v !== serverData[i])).toBe(-1);
    expect(clientGrid.get(34, 22, 30)).toBe(VoxelMaterial.AIR);
    expect(clientGrid.get(26, 22, 30)).toBe(VoxelMaterial.AIR);
    expect(clientGrid.get(26, 23, 30)).toBe(VoxelMaterial.AIR);
  });

  it('marks owning and border chunks dirty when applying deltas', () => {
    const serverGrid = new VoxelGrid();
    const clientGrid = new VoxelGrid();
    clientGrid.drainDirtyChunks();

    serverGrid.enableDeltaTracking();
    // x = 16, z = 20 is on the left border of chunk (1, 1), bordering chunk (0, 1)
    serverGrid.set(16, 5, 20, VoxelMaterial.ROCK);
    const deltas = serverGrid.drainVoxelDeltas();

    clientGrid.applyVoxelDeltas(deltas);
    const dirty = clientGrid.drainDirtyChunks();
    expect(dirty).toContainEqual({ cx: 0, cz: 1 });
    expect(dirty).toContainEqual({ cx: 1, cz: 1 });
  });
});

describe('FogOfWar dirty tracking & replaceTeamGrid', () => {
  it('starts dirty, clears on consume, stays clean for stationary units, and flips dirty on reveal/movement/expiry', () => {
    const fog = new FogOfWar(2, true, 16);
    const unit0 = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 12, z: 40 } });
    const unit1 = makeUnit({ id: 'u1', teamIndex: 1, pos: { x: 90, y: 12, z: 90 } });

    expect(fog.consumeTeamDirty(0)).toBe(true);
    expect(fog.consumeTeamDirty(1)).toBe(true);
    expect(fog.consumeTeamDirty(0)).toBe(false);
    expect(fog.consumeTeamDirty(1)).toBe(false);
    expect(fog.consumeTeamDirty(-1)).toBe(false);
    expect(fog.consumeTeamDirty(2)).toBe(false);

    // First update stamps initial circles -> dirty
    fog.update([unit0, unit1], [], INITIAL_WATER_LEVEL, FIXED_DT);
    expect(fog.consumeTeamDirty(0)).toBe(true);
    expect(fog.consumeTeamDirty(1)).toBe(true);

    // Stationary update -> identical bytes -> stays clean
    fog.update([unit0, unit1], [], INITIAL_WATER_LEVEL, FIXED_DT);
    expect(fog.consumeTeamDirty(0)).toBe(false);
    expect(fog.consumeTeamDirty(1)).toBe(false);

    // Moving unit0 shifts visibility -> team 0 dirty, team 1 clean
    unit0.pos = { x: 46, y: 12, z: 40 };
    fog.update([unit0, unit1], [], INITIAL_WATER_LEVEL, FIXED_DT);
    expect(fog.consumeTeamDirty(0)).toBe(true);
    expect(fog.consumeTeamDirty(1)).toBe(false);

    // Temporary reveal on unexplored area -> team 1 dirty
    fog.addTemporaryReveal(1, { x: 20, y: 12, z: 20 }, 10, 1.0);
    expect(fog.consumeTeamDirty(1)).toBe(true);
    expect(fog.consumeTeamDirty(0)).toBe(false);

    // Letting temporary reveal expire back to EXPLORED -> team 1 dirty
    fog.update([unit0, unit1], [], INITIAL_WATER_LEVEL, 1.5);
    expect(fog.consumeTeamDirty(1)).toBe(true);
    expect(fog.getCellState(1, 20, 20)).toBe(FOG_EXPLORED);
  });

  it('replaceTeamGrid copies defensively', () => {
    const fog = new FogOfWar(2, true, 16);
    const size = fog.sizeX * fog.sizeZ;
    const incoming = new Uint8Array(size);
    incoming.fill(FOG_EXPLORED);
    incoming[0] = FOG_VISIBLE;

    fog.replaceTeamGrid(0, incoming);
    incoming[0] = 0; // mutate caller buffer after replaceTeamGrid

    expect(fog.getCellState(0, 0, 0)).toBe(FOG_VISIBLE);
    expect(fog.getCellState(0, 10, 10)).toBe(FOG_EXPLORED);
  });
});

describe('MatchEngine MatchView & setActiveAim', () => {
  it('implements MatchView ownership methods for local human and CPU teams', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    const view: MatchView = engine;

    expect(view.getLocalTeamIndex()).toBeNull();
    expect(view.isLocalPlayerControllingTurn()).toBe(true);

    // Advance to ACTING and skip to CPU turn (Team 1)
    while (engine.phase === 'TURN_INTRO') {
      engine.step(IDLE_INPUT, FIXED_DT);
    }
    engine.skipTurn();
    while (engine.phase !== 'ACTING') {
      engine.step(IDLE_INPUT, FIXED_DT);
    }

    expect(engine.activeTeamIndex).toBe(1);
    expect(view.isLocalPlayerControllingTurn()).toBe(false);
  });

  it('setActiveAim clamps pitch, rejects non-finite, and ignores locked phases and tools', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    const unit = engine.getActiveUnit()!;
    const initialYaw = unit.aimYaw;
    const initialPitch = unit.aimPitch;

    // Ignored during TURN_INTRO
    expect(engine.phase).toBe('TURN_INTRO');
    engine.setActiveAim(1.1, 0.4);
    expect(unit.aimYaw).toBe(initialYaw);
    expect(unit.aimPitch).toBe(initialPitch);

    // Advance to ACTING
    while (engine.phase === 'TURN_INTRO') {
      engine.step(IDLE_INPUT, FIXED_DT);
    }
    expect(engine.phase).toBe('ACTING');

    // Valid aim + pitch clamping
    engine.setActiveAim(0.75, 10);
    expect(unit.aimYaw).toBeCloseTo(0.75, 6);
    expect(unit.yaw).toBeCloseTo(0.75, 6);
    expect(unit.aimPitch).toBeCloseTo(AIM_PITCH_MAX, 6);

    engine.setActiveAim(-1.25, -10);
    expect(unit.aimYaw).toBeCloseTo(-1.25, 6);
    expect(unit.aimPitch).toBeCloseTo(AIM_PITCH_MIN, 6);

    // Rejects NaN / Infinity
    engine.setActiveAim(Number.NaN, 0.2);
    expect(unit.aimYaw).toBeCloseTo(-1.25, 6);
    expect(unit.aimPitch).toBeCloseTo(AIM_PITCH_MIN, 6);

    engine.setActiveAim(0.5, Number.POSITIVE_INFINITY);
    expect(unit.aimYaw).toBeCloseTo(-1.25, 6);
    expect(unit.aimPitch).toBeCloseTo(AIM_PITCH_MIN, 6);

    // Ignored during smg
    engine.activeTool = {
      kind: 'smg',
      shotsRemaining: 5,
      shotCooldown: 0,
      shotsFired: 5,
    };
    engine.setActiveAim(0.1, 0.1);
    expect(unit.aimYaw).toBeCloseTo(-1.25, 6);
    expect(unit.aimPitch).toBeCloseTo(AIM_PITCH_MIN, 6);

    // Ignored during drill
    engine.activeTool = {
      kind: 'drill',
      timeLeft: 1.5,
      maxTime: 2.6,
      distSinceCarve: 0,
    };
    engine.setActiveAim(0.2, 0.2);
    expect(unit.aimYaw).toBeCloseTo(-1.25, 6);
    expect(unit.aimPitch).toBeCloseTo(AIM_PITCH_MIN, 6);

    // Allowed during RETREAT
    engine.activeTool = null;
    engine.phase = 'RETREAT';
    engine.retreatTimer = 2;
    engine.setActiveAim(0.9, 0.3);
    expect(unit.aimYaw).toBeCloseTo(0.9, 6);
    expect(unit.aimPitch).toBeCloseTo(0.3, 6);

    // Ignored during RESOLVING
    engine.phase = 'RESOLVING';
    engine.setActiveAim(0.1, 0.1);
    expect(unit.aimYaw).toBeCloseTo(0.9, 6);
    expect(unit.aimPitch).toBeCloseTo(0.3, 6);
  });

  it('normalizes huge aimYaw values in O(1) without hanging and rejects non-finite napalm sweepYaw', () => {
    const grid = makeFlatIslandGrid(16);
    const engine = new MatchEngine(makeConfig(), grid);
    while (engine.phase === 'TURN_INTRO') {
      engine.step(IDLE_INPUT, FIXED_DT);
    }
    const unit = engine.getActiveUnit()!;

    const t0 = cpuMs();
    engine.setActiveAim(1e20, 0);
    engine.setActiveAim(-1e20, 0.25);
    const elapsedMs = cpuMs() - t0;

    expect(elapsedMs).toBeLessThan(100);
    expect(Number.isFinite(unit.aimYaw)).toBe(true);
    expect(unit.aimYaw).toBeGreaterThanOrEqual(-Math.PI);
    expect(unit.aimYaw).toBeLessThanOrEqual(Math.PI);
    expect(unit.aimPitch).toBeCloseTo(0.25, 6);

    // fireNapalmStrike rejects NaN and Infinity sweepYaw
    engine.selectWeapon('napalm_strike');
    const ammoBefore = engine.teams[0].ammo.napalm_strike;
    expect(engine.fireNapalmStrike({ x: 40, y: 16, z: 40 }, Number.NaN)).toBe(false);
    expect(engine.fireNapalmStrike({ x: 40, y: 16, z: 40 }, Number.POSITIVE_INFINITY)).toBe(false);
    expect(engine.teams[0].ammo.napalm_strike).toBe(ammoBefore);
    expect(engine.phase).toBe('ACTING');
  });
});
