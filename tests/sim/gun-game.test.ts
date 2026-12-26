import { describe, expect, it } from 'vitest';
import { LocalMatchSession } from '../../src/net/MatchSession';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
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
    expect(ammo.teleport).toBe(Infinity); // the way to an enemy you cannot walk to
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
      // well inland: the island runs from 12 to 116, and a hit throws a ball up to 13 blocks
      for (const v of [u.pos.x, u.pos.z]) {
        expect(v).toBeGreaterThan(21);
        expect(v).toBeLessThan(107);
      }
    }
    const [a, b] = balls(1);
    expect(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z)).toBeGreaterThan(9); // one blast, one ball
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

describe('gun game computer player', () => {
  /** A CPU turn on the flat island with the grenade and the enemy far out of its reach. */
  function farCpu(gunGame: boolean, moat = false, step = 1, foeX = 112.5, fog = false) {
    const s = setup(gunGame ? { fogOfWar: fog } : { gunGame: false, ammo: { bazooka: 0 } });
    const { engine } = s;
    engine.teams[0].isCpu = true;
    if (gunGame) {
      engine.teams[0].gunStep = step;
      engine.teams[0].ammo.bazooka = 0;
      engine.teams[0].ammo[GUN_LADDER[step]] = Infinity;
    }
    engine.selectWeapon(GUN_LADDER[step]);
    // a channel a step ahead: there is nowhere to walk
    for (let z = 0; moat && z < engine.grid.sizeZ; z++) {
      for (let x = 18; x <= 24; x++) for (let y = 1; y < engine.grid.sizeY; y++) engine.grid.set(x, y, z, VoxelMaterial.AIR);
    }
    // side by side, so nobody stands in a team mate's line of fire
    engine.units.forEach((u) => {
      const beside = u.id.endsWith('_u0') ? 0 : 6;
      Object.assign(u.pos, { x: u.teamIndex === 0 ? 16.5 : foeX, z: 64.5 + beside });
    });
    if (fog) engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    const session = new LocalMatchSession(engine);
    const me = engine.getActiveUnit()!;
    const from = me.pos.x;
    const turn = engine.turnCount;
    let teleports = 0;
    for (let i = 0; i < 4000 && engine.turnCount === turn && engine.phase !== 'RESOLVING'; i++) {
      teleports += session.step(FIXED_DT, null).filter((e) => e.type === 'TELEPORT').length;
    }
    const gap = Math.min(...engine.units.filter((u) => u.teamIndex === 1).map((u) => Math.hypot(u.pos.x - me.pos.x, u.pos.z - me.pos.z)));
    const others = engine.units.filter((u) => u !== me && u.alive);
    const clear = Math.min(...others.map((u) => Math.hypot(u.pos.x - me.pos.x, u.pos.z - me.pos.z)));
    return { engine, walked: me.pos.x - from, gap, clear, me, teleports };
  }

  it('walks toward an enemy it cannot hit, then teleports nearer', () => {
    const { walked, teleports } = farCpu(true);
    expect(walked).toBeGreaterThan(3);
    expect(teleports).toBe(1);
  });

  it('throws from where it stands when it cannot walk at all', () => {
    const { engine, walked } = farCpu(true, true, 1, 40.5);
    expect(Math.abs(walked)).toBeLessThan(1);
    expect(engine.stats.shotsFired).toBe(1);
  });

  it('takes a sniper shot from close up, having nothing else', () => {
    const { engine, walked } = farCpu(true, false, GUN_LADDER.indexOf('sniper'), 28.5);
    expect(Math.abs(walked)).toBeLessThan(1);
    expect(engine.stats.totalDamageByTeam[0]).toBeGreaterThan(0);
  });

  it.each(['bat', 'shotgun'] as const)('teleports to an enemy it cannot walk to with the %s', (weapon) => {
    const { teleports, gap } = farCpu(true, true, GUN_LADDER.indexOf(weapon));
    expect(gap).toBeLessThan(25);
    expect(teleports).toBe(1);
  });

  it.each(['grenade', 'shotgun'] as const)('goes looking with the %s when fog hides everyone', (weapon) => {
    const { walked } = farCpu(true, false, GUN_LADDER.indexOf(weapon), 112.5, true);
    expect(walked).toBeGreaterThan(3);
  });

  it('crosses water it has seen beyond, to search under fog', () => {
    const { me } = farCpu(true, true, GUN_LADDER.indexOf('shotgun'), 112.5, true);
    expect(me.pos.x).toBeGreaterThan(25);
  });

  it('teleports to where the weapon can be used, not on top of anyone', () => {
    const { gap, clear } = farCpu(true, true, GUN_LADDER.indexOf('bat'));
    expect(gap).toBeLessThan(4.4);
    expect(clear).toBeGreaterThan(1.5);
  });

  it('gets away when its own weapon is too close to use', () => {
    // sticky clay three blocks from an enemy would catch the thrower
    const { teleports, gap } = farCpu(true, false, GUN_LADDER.indexOf('sticky_clay'), 19.5);
    expect(teleports).toBe(1);
    expect(gap).toBeGreaterThan(6);
  });

  it('moves somewhere else rather than sit when no spot gives a shot', () => {
    const s = setup();
    const { engine } = s;
    engine.teams[0].isCpu = true;
    engine.teams[0].gunStep = GUN_LADDER.indexOf('sniper');
    engine.teams[0].ammo.sniper = Infinity;
    engine.selectWeapon('sniper');
    const me = engine.getActiveUnit()!;
    Object.assign(me.pos, { x: 16.5, z: 64.5 });
    // water ahead, so it cannot walk
    for (let z = 0; z < engine.grid.sizeZ; z++) {
      for (let x = 18; x <= 24; x++) for (let y = 1; y < engine.grid.sizeY; y++) engine.grid.set(x, y, z, VoxelMaterial.AIR);
    }
    // both enemies sealed in stone: there is no line to them from anywhere
    engine.units.filter((u) => u.teamIndex === 1).forEach((foe, i) => {
      const x = 100 + i * 8;
      Object.assign(foe.pos, { x: x + 0.5, z: 64.5 });
      const floor = Math.floor(foe.pos.y - 0.9);
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          for (let dy = 0; dy <= 5; dy++) {
            if (Math.abs(dx) < 2 && Math.abs(dz) < 2 && dy < 3) continue;
            engine.grid.set(x + dx, floor + dy, 64 + dz, VoxelMaterial.ROCK);
          }
        }
      }
    });
    const session = new LocalMatchSession(engine);
    const from = { ...me.pos };
    const turn = engine.turnCount;
    for (let i = 0; i < 4000 && engine.turnCount === turn; i++) session.step(FIXED_DT, null);
    expect(Math.hypot(me.pos.x - from.x, me.pos.z - from.z)).toBeGreaterThan(5);
  });

  it('does not teleport into a slot narrower than a ball', () => {
    const { engine } = setup();
    const me = engine.getActiveUnit()!;
    const floor = Math.floor(me.pos.y - 0.9);
    const planner = new CpuPlanner() as unknown as {
      landingAt(e: MatchEngine, u: typeof me, spot: { x: number; y: number; z: number }): unknown;
    };
    const spot = { x: 60.5, y: floor, z: 60.5 };
    expect(planner.landingAt(engine, me, spot)).not.toBeNull();
    for (let dy = 0; dy < 6; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) if (dx || dz) engine.grid.set(60 + dx, floor + dy, 60 + dz, VoxelMaterial.ROCK);
      }
    }
    expect(planner.landingAt(engine, me, spot)).toBeNull();
  });
});

