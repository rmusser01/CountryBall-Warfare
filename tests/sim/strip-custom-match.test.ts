import { describe, expect, it } from 'vitest';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { createRng } from '../../src/sim/voxel/Prng';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { FIXED_DT, VoxelMaterial, type MatchConfig, type TeamConfig } from '../../src/sim/game/Types';

const team = (name: string, isCpu: boolean): TeamConfig => ({
  name,
  color: '#f00',
  isCpu,
  cpuDifficulty: 'normal',
  nations: ['usa', 'usa'],
});

const cfg = (over: Partial<MatchConfig> = {}, isCpu = false): MatchConfig => ({
  seed: 'sc-1',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  gameMode: 'side',
  mapSize: 'small',
  turnSeconds: 45,
  suddenDeathRound: 0,
  suddenDeathOneHp: false,
  crateIntervalTurns: 0,
  teams: [team('A', isCpu), team('B', isCpu)],
  ...over,
});

/** A saved side view map: level ground at y = 12 with sea at both ends. */
const saved = () => new EditorSession({ mapSize: 'small', biome: 'temperate', view: 'side' }).grid;

describe('a match on a saved side view map', () => {
  it('uses the map, its water and its pins', () => {
    const grid = saved();
    const before = grid.rawData().slice();
    const pin = { id: 'spawn_1', x: 40.5, y: 13, z: 4.5, teamIndex: 0 };
    const e = new MatchEngine(cfg({ customWaterLevel: 9, customSpawns: [pin] }), grid);
    expect(e.grid).toBe(grid);
    expect(e.grid.rawData()).toEqual(before);
    expect([e.waterLevel, e.stripStyle]).toEqual([9, null]);
    const pinned = e.units.find((u) => u.teamIndex === 0)!.pos;
    expect([pinned.x, pinned.z]).toEqual([40.5, grid.planeZ]);
    expect(Math.floor(pinned.y)).toBe(13); // feet on the pin
  });

  it('spawns balls without pins on dry land on the plane', () => {
    const e = new MatchEngine(cfg(), saved());
    for (const u of e.units) {
      expect(u.pos.y).toBeGreaterThan(e.waterLevel);
      expect(u.pos.z).toBe(e.grid.planeZ);
    }
  });

  it('counts dry ground for Play: floors under a roof do, sea alone does not', () => {
    const ocean = new EditorSession({ mapSize: 'small', biome: 'temperate', view: 'side', starter: 'ocean' });
    expect(ocean.hasPlayableDryLand(2)).toBe(false);
    // two cave floors under a roof that reaches the sky limit, open at one end
    for (let x = 30; x < 170; x++) for (const y of [14, 68]) ocean.grid.set(x, y, 0, VoxelMaterial.ROCK);
    expect(ocean.hasPlayableDryLand(2)).toBe(true);
  });

  it('finds dry spots at a half-step water level, whatever stands far along the strip', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', view: 'side', starter: 'ocean' });
    // an island, and a full-height cliff half a strip width further on
    for (let x = 40; x < 90; x++) for (let y = 2; y <= 12; y++) s.grid.set(x, y, 0, VoxelMaterial.ROCK);
    for (let x = 136; x < 187; x++) for (let y = 2; y < s.grid.sizeY; y++) s.grid.set(x, y, 0, VoxelMaterial.ROCK);
    for (const water of [6, 6.5]) {
      const found = findSpawnPoints(s.grid, 2, water, createRng('half'));
      expect([water, found.length]).toEqual([water, 2]);
    }
  });

  it('plays as drawn with Rope Anchors on: the option only adds to generated strips', () => {
    const drawn = new EditorSession({ mapSize: 'small', biome: 'temperate', view: 'side', starter: 'flat' });
    const before = drawn.grid.rawData().slice();
    const config = cfg({ seed: 'anchors', ropeAnchors: true });
    expect(new MatchEngine(config, drawn.grid).grid.rawData()).toEqual(before);
  });

  it('a CPU turn runs on it', () => {
    const e = new MatchEngine(cfg({}, true), saved());
    const planner = new CpuPlanner();
    planner.resetForTurn(e);
    const first = e.turnCount;
    for (let i = 0; i < Math.ceil(60 / FIXED_DT) && e.turnCount === first; i++) {
      const cmd = planner.tick(e);
      if (cmd.triggerSkip) e.skipTurn();
      else if (cmd.triggerSuperStrike) {
        e.selectWeapon(cmd.triggerSuperStrike.weaponId);
        e.fireSuperStrike(cmd.triggerSuperStrike.target);
      } else if (cmd.triggerAirstrike) e.fireAirstrike(cmd.triggerAirstrike.target, cmd.triggerAirstrike.sweepYaw);
      e.step(cmd, FIXED_DT);
      e.drainEvents();
    }
    expect(e.turnCount).toBeGreaterThan(first);
  });
});
