import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { FIXED_DT, VoxelMaterial, type MatchConfig, type PlayerInput } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };

function island(): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 12 && x <= 115 && z >= 12 && z <= 115) {
        for (let y = 1; y <= 16; y++) grid.set(x, y, z, VoxelMaterial.DIRT);
      }
    }
  }
  return grid;
}

function setup(overrides: Partial<MatchConfig> = { ballSelect: true }): MatchEngine {
  const team = (name: string, color: string) => ({
    name, color, isCpu: false, cpuDifficulty: 'normal' as const,
    nations: ['poland', 'usa', 'germany', 'japan'] as MatchConfig['teams'][number]['nations'],
  });
  const engine = new MatchEngine(
    {
      seed: 'ball-select', preset: 'shattered_archipelago', biome: 'temperate', turnSeconds: 45,
      suddenDeathRound: 0, suddenDeathOneHp: false, crateIntervalTurns: 0,
      teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')],
      ...overrides,
    },
    island(),
  );
  toActing(engine);
  return engine;
}

function toActing(engine: MatchEngine): void {
  for (let i = 0; i < 900 && engine.phase !== 'ACTING'; i++) engine.step(IDLE, FIXED_DT);
  expect(engine.phase).toBe('ACTING');
}

const teamIds = (engine: MatchEngine): string[] =>
  engine.units.filter((u) => u.teamIndex === engine.activeTeamIndex).map((u) => u.id);

describe('ball select', () => {
  it('is off unless the match turns it on', () => {
    const engine = setup({});
    const first = engine.activeUnitId;
    expect(engine.cycleUnit()).toBe(false);
    expect(engine.activeUnitId).toBe(first);
  });

  it('steps through the living balls of the team and wraps round', () => {
    const engine = setup();
    const ids = teamIds(engine);
    const dead = engine.units.find((u) => u.id === ids[2])!;
    dead.alive = false;
    const seen = [engine.activeUnitId];
    for (let i = 1; i < ids.length; i++) {
      expect(engine.cycleUnit()).toBe(true);
      seen.push(engine.activeUnitId);
    }
    expect(seen.slice(0, -1).sort()).toEqual(ids.filter((id) => id !== dead.id).sort());
    expect(seen.at(-1)).toBe(seen[0]);
  });

  it('still allows switching after aiming and choosing a weapon', () => {
    const engine = setup();
    engine.step({ ...IDLE, aimDeltaYaw: 0.3, aimDeltaPitch: 0.2 }, FIXED_DT);
    engine.selectWeapon('grenade');
    expect(engine.cycleUnit()).toBe(true);
  });

  it.each([
    ['moving', { moveX: 1 }],
    ['jumping', { jump: true }],
    ['firing', { fireHeld: true }],
    ['backflipping', { backflip: true }],
  ])('locks the choice after %s', (_, input) => {
    const engine = setup();
    engine.step({ ...IDLE, ...input }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);
    expect(engine.cycleUnit()).toBe(false);
  });

  it('moves the ball that was picked, and unlocks next turn without changing the order', () => {
    const engine = setup();
    const ids = teamIds(engine);
    const team = engine.activeTeamIndex;
    const first = ids.indexOf(engine.activeUnitId!);
    engine.cycleUnit();
    const picked = engine.getActiveUnit()!;
    const x = picked.pos.x;
    for (let i = 0; i < 30; i++) engine.step({ ...IDLE, moveX: 1 }, FIXED_DT);
    expect(picked.pos.x).toBeGreaterThan(x);
    do {
      engine.skipTurn();
      for (let i = 0; i < 30 && engine.phase === 'ACTING'; i++) engine.step(IDLE, FIXED_DT);
      toActing(engine);
    } while (engine.activeTeamIndex !== team);
    expect(engine.activeUnitId).toBe(ids[(first + 1) % ids.length]);
    expect(engine.cycleUnit()).toBe(true);
  });
});
