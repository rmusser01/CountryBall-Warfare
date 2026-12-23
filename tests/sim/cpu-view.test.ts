import { describe, expect, it } from 'vitest';
import { cpuViewOf, engineOf } from '../../src/sim/ai/CpuView';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type PlayerInput,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

const Y = 15 + UNIT_COLLISION_RADIUS;

/** Flat rock plain; the CPU team stands near x=40, one enemy in vision at x=58, one hidden at x=110. */
function setup(fogOfWar = true) {
  const grid = new VoxelGrid(128, 64, 128);
  for (let z = 12; z < 116; z++) {
    for (let x = 12; x < 116; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
    }
  }
  const engine = new MatchEngine(
    {
      seed: 'cpu-view-1',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      fogOfWar,
      fogVisionRadius: 20,
      teams: [
        { name: 'CPU Alpha', color: '#e63946', isCpu: true, cpuDifficulty: 'hard', nations: ['poland', 'usa'] },
        { name: 'Target Beta', color: '#3a86ff', isCpu: true, cpuDifficulty: 'hard', nations: ['uk', 'france'] },
      ],
    },
    grid,
  );
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) engine.step(IDLE_INPUT, FIXED_DT);

  const t = engine.activeTeamIndex;
  const allies = engine.units.filter((u) => u.teamIndex === t);
  const enemies = engine.units.filter((u) => u.teamIndex !== t);
  allies[0].pos = { x: 40.5, y: Y, z: 64.5 };
  allies[1].pos = { x: 38.5, y: Y, z: 64.5 };
  enemies[0].pos = { x: 58.5, y: Y, z: 64.5 };
  enemies[1].pos = { x: 110.5, y: Y, z: 64.5 };
  for (const u of engine.units) {
    u.grounded = true;
    u.vel = { x: 0, y: 0, z: 0 };
  }
  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
  (engine.fog as any).lastKnownByTeam[t].clear();
  return { engine, t, allies, enemies, enemyTeam: enemies[0].teamIndex };
}

describe('cpuViewOf', () => {
  it('with fog off the view is the match itself', () => {
    const { engine, t } = setup(false);
    expect(cpuViewOf(engine, t)).toBe(engine);
  });

  it('a never-seen hidden enemy is not in the view; the match still has it', () => {
    const { engine, t, enemies } = setup();
    expect(engine.fog.isUnitVisibleToTeam(t, enemies[1])).toBe(false);
    const view = cpuViewOf(engine, t);
    expect(view.units.some((u) => u.id === enemies[1].id)).toBe(false);
    expect(engine.units).toContain(enemies[1]);
  });

  it('an enemy in view is the real object', () => {
    const { engine, t, allies, enemies } = setup();
    expect(engine.fog.isUnitVisibleToTeam(t, enemies[0])).toBe(true);
    const view = cpuViewOf(engine, t);
    expect(view.units).toContain(enemies[0]);
    expect(view.units).toContain(allies[0]);
    expect(view.units).toContain(allies[1]);
  });

  it('a remembered enemy appears where it was last seen, never frozen or poisoned', () => {
    const { engine, t, allies, enemies } = setup();
    const enemy = enemies[1];
    enemy.pos = { x: 58.5, y: Y, z: 70.5 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    expect(engine.fog.isUnitVisibleToTeam(t, enemy)).toBe(true);

    enemy.pos = { x: 110.5, y: Y, z: 64.5 };
    allies[0].pos = { x: 40.5, y: Y, z: 110.5 };
    allies[1].pos = { x: 38.5, y: Y, z: 110.5 };
    enemy.frozen = true;
    enemy.poisoned = true;
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
    expect(engine.fog.isPointVisible(t, { x: 58.5, y: Y, z: 70.5 })).toBe(false);
    expect(engine.fog.isUnitVisibleToTeam(t, enemy)).toBe(false);

    const ghost = cpuViewOf(engine, t).units.find((u) => u.id === enemy.id)!;
    expect(ghost).toBeDefined();
    expect(ghost).not.toBe(enemy);
    expect(ghost.pos).toEqual({ x: 58.5, y: Y, z: 70.5 });
    expect(ghost.vel).toEqual({ x: 0, y: 0, z: 0 });
    expect(ghost.frozen).toBe(false);
    expect(ghost.poisoned).toBe(false);
    expect(enemy.pos).toEqual({ x: 110.5, y: Y, z: 64.5 });
    expect(enemy.frozen).toBe(true);
    expect(enemy.poisoned).toBe(true);
  });

  it('mines and crates out of view are not in the view', () => {
    const { engine, t, enemies } = setup();
    const mine = (id: string, x: number) => ({
      id,
      ownerId: enemies[0].id,
      pos: { x, y: 15.2, z: 64.5 },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: false,
      fuseTimer: 0,
      grounded: true,
    });
    const crate = (id: string, x: number) => ({
      id,
      kind: 'health' as const,
      pos: { x, y: 15.5, z: 60.5 },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });
    engine.mines.push(mine('seen-mine', 50.5), mine('hidden-mine', 100.5));
    engine.crates.push(crate('seen-crate', 48.5), crate('hidden-crate', 104.5));

    const view = cpuViewOf(engine, t);
    expect(view.mines.map((m) => m.id)).toEqual(['seen-mine']);
    expect(view.crates.map((c) => c.id)).toEqual(['seen-crate']);
    expect(engine.mines).toHaveLength(2);
    expect(engine.crates).toHaveLength(2);
  });

  it('writes through the view reach the match', () => {
    const { engine, t } = setup();
    const view = cpuViewOf(engine, t);
    view.fuseSeconds = 4;
    expect(engine.fuseSeconds).toBe(4);
  });

  it('methods on the view see the view', () => {
    const { engine, t, enemies, enemyTeam } = setup();
    const view = cpuViewOf(engine, t);
    expect(engine.getTeamTotalHp(enemyTeam)).toBe(enemies[0].hp + enemies[1].hp);
    expect(view.getTeamTotalHp(enemyTeam)).toBe(enemies[0].hp);
  });

  it('a view is not wrapped twice', () => {
    const { engine, t } = setup();
    const view = cpuViewOf(engine, t);
    expect(view).not.toBe(engine);
    expect(cpuViewOf(view, t)).toBe(view);
    expect(engineOf(view)).toBe(engine);
    expect(engineOf(engine)).toBe(engine);
  });
});
