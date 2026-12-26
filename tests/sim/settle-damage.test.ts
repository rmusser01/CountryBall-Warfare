import { effectiveHp } from '../../src/sim/physics/Damage';
import { buildTeamSnapshot } from '../../src/net/FogFilter';
import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type WeaponId,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const FIRE: PlayerInput = { ...IDLE, fireHeld: true };
const GROUND = 17 + UNIT_COLLISION_RADIUS;

function island(): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 12 && x <= 115 && z >= 12 && z <= 115) {
        for (let y = 1; y < 16; y++) grid.set(x, y, z, VoxelMaterial.DIRT);
        grid.set(x, 16, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

/** Active ball at x=30 aiming +x (flat), everyone else far out of the way. */
function setup(weapon: WeaponId, overrides: Partial<MatchConfig> = {}, cpu = false): MatchEngine {
  const team = (name: string, color: string) => ({
    name,
    color,
    isCpu: cpu,
    cpuDifficulty: 'normal' as const,
    nations: ['poland', 'usa'] as ['poland', 'usa'],
  });
  const engine = new MatchEngine(
    {
      seed: 'retreat-seed',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      retreatSeconds: 5,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')],
      ...overrides,
    },
    island(),
  );
  for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) engine.step(IDLE, FIXED_DT);
  const active = engine.getActiveUnit()!;
  let n = 0;
  for (const u of engine.units) {
    u.pos = u === active ? { x: 30.5, y: GROUND, z: 64.5 } : { x: 100.5, y: GROUND, z: 20.5 + 8 * n++ };
    u.vel = { x: 0, y: 0, z: 0 };
    u.fallStartY = u.pos.y;
    u.grounded = true;
    u.settled = true;
  }
  active.aimYaw = Math.PI / 2;
  active.aimPitch = 0;
  engine.teams[engine.activeTeamIndex].ammo[weapon] = 5;
  engine.selectWeapon(weapon);
  expect(engine.selectedWeapon).toBe(weapon);
  return engine;
}

function until(engine: MatchEngine, done: () => boolean, seconds = 30): void {
  for (let i = 0; i < seconds / FIXED_DT && !done(); i++) engine.step(IDLE, FIXED_DT);
}

/** Sniper shot at an enemy standing 10 blocks ahead with 20 HP. */
function shootWeakEnemy(others: 'alive' | 'dead') {
  const engine = setup('sniper');
  const enemies = engine.units.filter((u) => u.teamIndex !== engine.activeTeamIndex);
  const [victim, other] = enemies;
  victim.pos = { x: 40.5, y: GROUND, z: 64.5 };
  victim.hp = 20;
  if (others === 'dead') {
    other.alive = false;
    other.hp = 0;
  }
  engine.drainEvents();
  engine.step(FIRE, FIXED_DT);
  return { engine, victim };
}

const damageEvents = (engine: MatchEngine) => engine.drainEvents().filter((e) => e.type === 'UNIT_DAMAGED');

describe('damage lands when the turn settles', () => {
  it('keeps a beaten ball in play until then', () => {
    const { engine, victim } = shootWeakEnemy('alive');
    expect(engine.phase).toBe('RETREAT');
    expect(victim).toMatchObject({ hp: 20, pendingDamage: 20, alive: true });
    expect(damageEvents(engine)).toMatchObject([{ damage: 20, killed: false, source: 'sniper' }]);

    until(engine, () => engine.phase === 'TURN_END', 12);
    expect(victim).toMatchObject({ hp: 0, pendingDamage: 0, alive: false });
    expect(damageEvents(engine)).toMatchObject([{ damage: 0, killed: true, source: 'settle' }]);
  });

  it('ends the match without a retreat once the last enemy is beaten', () => {
    const { engine, victim } = shootWeakEnemy('dead');
    expect(victim.alive).toBe(true);
    expect(engine.phase).not.toBe('RETREAT'); // the shot above would otherwise open the window
    until(engine, () => engine.phase === 'MATCH_OVER', 20);
    expect(engine.winnerTeamIndex).toBe(engine.activeTeamIndex);
  });

  it('sends the pending damage to clients, so a reconnect has it too', () => {
    const { engine, victim } = shootWeakEnemy('alive');
    const snapshot = buildTeamSnapshot(engine, engine.activeTeamIndex);
    const sent = snapshot.units.find((u) => u.id === victim.id)!;
    expect(sent).toMatchObject({ hp: 20, pendingDamage: 20 });
    expect(effectiveHp(sent)).toBe(0);
  });
});
