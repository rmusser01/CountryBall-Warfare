import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { GUN_LADDER, gunAmmo, scoreTurn } from '../../src/sim/game/GunGame';
import { practiceConfig } from '../../src/sim/game/Practice';
import { FIXED_DT, VoxelMaterial, type MatchConfig, type PlayerInput } from '../../src/sim/game/Types';
import { createInitialTeamAmmo } from '../../src/sim/game/Weapons';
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

const MINE = {
  id: 'm', ownerId: 't0_u0', pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
  armed: true, armTimer: 0, triggered: false, fuseTimer: 3, grounded: true,
};

function setup(overrides: Partial<MatchConfig> = {}) {
  const team = (name: string, color: string) => ({
    name, color, isCpu: false, cpuDifficulty: 'normal' as const,
    nations: ['poland', 'usa'] as MatchConfig['teams'][number]['nations'],
  });
  const engine = new MatchEngine(
    {
      seed: 'gun-game', preset: 'shattered_archipelago', biome: 'temperate', turnSeconds: 45,
      suddenDeathRound: 0, suddenDeathOneHp: false, crateIntervalTurns: 0, startHp: 50, gunGame: true,
      teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')],
      ...overrides,
    },
    island(),
  );
  const step = () => engine.step(IDLE, FIXED_DT);
  const untilActing = () => {
    for (let i = 0; i < 900 && engine.phase !== 'ACTING'; i++) step();
    expect(engine.phase).toBe('ACTING');
  };
  /** Ends this turn and waits for the next one. */
  const nextTurn = () => {
    const turn = engine.turnCount;
    engine.skipTurn();
    for (let i = 0; i < 3000 && engine.phase !== 'MATCH_OVER' && (engine.turnCount === turn || engine.phase !== 'ACTING'); i++) step();
  };
  const balls = (team: number) => engine.units.filter((u) => u.teamIndex === team);
  const beat = (team: number, n = 1) => {
    for (const u of balls(team).filter((u) => u.alive).slice(0, n)) Object.assign(u, { alive: false, hp: 0 });
  };
  untilActing();
  return { engine, step, nextTurn, balls, beat };
}

describe('gun game ladder', () => {
  it('hands a team only its step weapon, without limit, and the movement tools', () => {
    const usual = createInitialTeamAmmo('sandbox');
    const ammo = gunAmmo(1, usual);
    expect(ammo.grenade).toBe(Infinity);
    for (const id of ['bazooka', 'bat', 'holy_grenade', 'double_damage', 'radar', 'mine', 'nuke'] as const) {
      expect(ammo[id]).toBe(0);
    }
    expect(ammo.rope).toBe(usual.rope);
    expect(ammo.teleport).toBe(usual.teleport);
  });

  it('moves a step at a time, and wins with a ball beaten on the last step', () => {
    expect(scoreTurn(0, true, false)).toEqual({ step: 1, won: false });
    expect(scoreTurn(0, false, true)).toEqual({ step: 0, won: false });
    expect(scoreTurn(3, true, true)).toEqual({ step: 3, won: false });
    expect(scoreTurn(3, false, true)).toEqual({ step: 2, won: false });
    expect(scoreTurn(GUN_LADDER.length - 2, true, false).won).toBe(false);
    expect(scoreTurn(GUN_LADDER.length - 1, true, true).won).toBe(true);
  });
});

describe('gun game match', () => {
  it('starts both teams on the bazooka and nothing else to attack with', () => {
    const { engine } = setup({ ammo: { grenade: 5 } });
    for (const team of engine.teams) {
      expect(team.gunStep).toBe(0);
      expect(team.ammo.bazooka).toBe(Infinity);
      expect(team.ammo.grenade).toBe(0); // the match's own ammo changes are off
    }
    expect(engine.selectedWeapon).toBe('bazooka');
  });

  it('moves a team up when a turn beats an enemy, one step however many', () => {
    const { engine, nextTurn, beat } = setup();
    beat(1, 2);
    nextTurn();
    expect(engine.teams[0].gunStep).toBe(1);
    expect(engine.teams[1].gunStep).toBe(0);
    nextTurn(); // Blue does nothing
    expect(engine.activeTeamIndex).toBe(0);
    expect(engine.selectedWeapon).toBe('grenade');
    expect(engine.teams[0].ammo.grenade).toBe(Infinity);
    expect(engine.teams[0].ammo.bazooka).toBe(0);
  });

  it('keeps a rope picked earlier from replacing the ladder weapon', () => {
    const { engine, nextTurn } = setup();
    engine.selectWeapon('rope');
    nextTurn();
    nextTurn();
    expect(engine.selectedWeapon).toBe('bazooka');
  });

  it('moves a team down a step for losing its own ball, and never the enemy up for it', () => {
    const { engine, nextTurn, beat } = setup();
    beat(1);
    nextTurn();
    nextTurn();
    beat(0);
    nextTurn();
    expect(engine.teams[0].gunStep).toBe(0);
    expect(engine.teams[1].gunStep).toBe(0);
  });

  it('brings a whole beaten team back on its turn, at full health, clear of enemies and mines', () => {
    const { engine, nextTurn, beat, balls } = setup();
    engine.mines.push({ ...MINE, pos: { x: 100.5, y: 18, z: 100.5 } });
    beat(1, 2);
    nextTurn();
    expect(engine.phase).not.toBe('MATCH_OVER');
    expect(engine.activeTeamIndex).toBe(1);
    for (const u of balls(1)) {
      expect(u.alive).toBe(true);
      expect(u.hp).toBe(50);
      for (const foe of balls(0)) expect(Math.hypot(u.pos.x - foe.pos.x, u.pos.z - foe.pos.z)).toBeGreaterThan(20);
      expect(Math.hypot(u.pos.x - 100.5, u.pos.z - 100.5)).toBeGreaterThan(5);
    }
    const [a, b] = balls(1);
    expect(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z)).toBeGreaterThan(3);
  });

  it('ends with a ball beaten on the bat step', () => {
    const { engine, nextTurn, beat } = setup();
    engine.teams[0].gunStep = GUN_LADDER.length - 1;
    beat(1);
    nextTurn();
    expect(engine.phase).toBe('MATCH_OVER');
    expect(engine.winnerTeamIndex).toBe(0);
  });

  it('has no sudden death and drops only health crates', () => {
    const { engine, nextTurn } = setup({ suddenDeathRound: 1, crateIntervalTurns: 1 });
    const water = engine.waterLevel;
    for (let i = 0; i < 6; i++) nextTurn();
    expect(engine.waterLevel).toBe(water);
    expect(engine.crates.length).toBeGreaterThan(0);
    expect(engine.crates.every((c) => c.kind === 'health')).toBe(true);
  });

  it('is ignored in forts and on the practice range', () => {
    const practice = new MatchEngine({ ...practiceConfig('range', 'classic'), gunGame: true });
    expect(practice.teams[0].gunStep).toBeUndefined();
    expect(practice.teams[0].ammo.holy_grenade).toBe(Infinity);
    const forts = new MatchEngine({ ...setup().engine.config, gameMode: 'forts' });
    expect(forts.teams[0].gunStep).toBeUndefined();
  });

  it('leaves a match without the switch as it was', () => {
    const { engine } = setup({ gunGame: false });
    expect(engine.teams[0].gunStep).toBeUndefined();
    expect(engine.teams[0].ammo.grenade).toBeGreaterThan(0);
  });
});
