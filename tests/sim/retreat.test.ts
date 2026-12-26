import { effectiveHp } from '../../src/sim/physics/Damage';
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

function step(engine: MatchEngine, seconds: number, input: PlayerInput = IDLE): void {
  for (let i = 0; i < Math.ceil(seconds / FIXED_DT); i++) engine.step(input, FIXED_DT);
}

function until(engine: MatchEngine, done: () => boolean, seconds = 30): void {
  for (let i = 0; i < seconds / FIXED_DT && !done(); i++) engine.step(IDLE, FIXED_DT);
}

/** Press fire (holding for `charge` seconds first on chargeable weapons), then let go. */
function fire(engine: MatchEngine, charge = 0.4): void {
  step(engine, charge, FIRE);
  engine.step(IDLE, FIXED_DT);
}

/** Runs until the window opens or the turn is over without one. */
function outcome(engine: MatchEngine): 'RETREAT' | 'NONE' {
  until(engine, () => ['RETREAT', 'TURN_END', 'MATCH_OVER'].includes(engine.phase));
  return engine.phase === 'RETREAT' ? 'RETREAT' : 'NONE';
}

describe('retreat: guns and melee move at once', () => {
  it.each(['sniper', 'bat', 'poke', 'uppercut', 'battle_axe'] as WeaponId[])('%s', (weapon) => {
    const engine = setup(weapon);
    const active = engine.getActiveUnit()!;
    engine.step(FIRE, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');
    expect(engine.retreatTimer).toBeCloseTo(5, 1);
    const x = active.pos.x;
    step(engine, 1, { ...IDLE, moveX: -1 });
    expect(active.pos.x).toBeLessThan(x - 2);
    expect(outcome(engine)).toBe('RETREAT');
    until(engine, () => engine.phase === 'TURN_END', 12);
    expect(engine.phase).toBe('TURN_END');
  });

  it('smg: after the burst', () => {
    const engine = setup('smg');
    engine.step(FIRE, FIXED_DT);
    expect(engine.phase).toBe('ACTING');
    expect(outcome(engine)).toBe('RETREAT');
  });

  it('shotgun: only after the second shell', () => {
    const engine = setup('shotgun');
    engine.step(FIRE, FIXED_DT);
    until(engine, () => engine.phase !== 'RESOLVING');
    expect(engine.phase).toBe('ACTING');
    step(engine, 0.1);
    engine.step(FIRE, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');
  });
});

describe('retreat: thrown and launched shots move on landing', () => {
  it('bazooka: waits for the shell to hit', () => {
    const engine = setup('bazooka');
    fire(engine);
    expect(engine.phase).toBe('RESOLVING');
    expect(outcome(engine)).toBe('RETREAT');
    expect(engine.projectiles).toHaveLength(0);
  });

  it.each(['grenade', 'holy_grenade', 'sticky_clay'] as WeaponId[])('%s: while the fuse still burns', (weapon) => {
    const engine = setup(weapon);
    fire(engine);
    expect(engine.phase).toBe('RESOLVING');
    expect(outcome(engine)).toBe('RETREAT');
    expect(engine.projectiles.length).toBeGreaterThan(0);
  });

  it('molotov: while the fire still burns', () => {
    const engine = setup('molotov');
    fire(engine);
    expect(outcome(engine)).toBe('RETREAT');
    expect(engine.fireEmbers.length).toBeGreaterThan(0);
    const fuel = engine.fireEmbers[0].life;
    step(engine, 0.5);
    expect(engine.fireEmbers[0]?.life ?? 0).toBeLessThan(fuel);
  });

  it('a shot that only hits water still gives the window', () => {
    const engine = setup('grenade');
    engine.getActiveUnit()!.aimYaw = -Math.PI / 2;
    engine.getActiveUnit()!.pos.x = 13.5;
    fire(engine, 1);
    expect(outcome(engine)).toBe('RETREAT');
  });
});

describe('retreat: watched weapons move after they finish', () => {
  it('air strike', () => {
    const engine = setup('airstrike');
    expect(engine.fireAirstrike({ x: 80, y: GROUND, z: 90 }, 0)).toBe(true);
    step(engine, 0.5);
    expect(engine.phase).toBe('RESOLVING');
    expect(outcome(engine)).toBe('RETREAT');
    expect(engine.projectiles).toHaveLength(0);
  });

  it('homing missile', () => {
    const engine = setup('homing');
    engine.setHomingTarget({ x: 80, y: 17, z: 90 });
    engine.getActiveUnit()!.aimPitch = 0.8;
    fire(engine);
    step(engine, 0.3);
    expect(engine.phase).toBe('RESOLVING');
    expect(outcome(engine)).toBe('RETREAT');
    expect(engine.projectiles).toHaveLength(0);
  });

  it('earthquake', () => {
    const engine = setup('earthquake');
    engine.getActiveUnit()!.frozen = true; // the quake can't hurt its caster, so the window must open
    engine.step(FIRE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    until(engine, () => engine.phase !== 'RESOLVING');
    expect(engine.phase).toBe('RETREAT');
  });

  it('ram: steered first, then the window', () => {
    const engine = setup('ram');
    engine.step(FIRE, FIXED_DT);
    expect(engine.phase).toBe('ACTING');
    expect(outcome(engine)).toBe('RETREAT');
  });
});

describe('retreat: rules', () => {
  it('setting Off: a gun ends the turn as before', () => {
    const engine = setup('sniper', { retreatSeconds: 0 });
    engine.step(FIRE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    expect(outcome(engine)).toBe('NONE');
  });

  it.each([[0, 5], [3, 5], [10, 10]])('dynamite with setting %is waits %is', (setting, expected) => {
    const engine = setup('dynamite', { retreatSeconds: setting });
    engine.step(FIRE, FIXED_DT);
    expect(engine.retreatTimer).toBeCloseTo(expected, 1);
  });

  it('skipping ends the window at once, and the next team is up', () => {
    const engine = setup('sniper');
    const team = engine.activeTeamIndex;
    engine.step(FIRE, FIXED_DT);
    step(engine, 1);
    expect(engine.phase).toBe('RETREAT');
    engine.skipTurn();
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    engine.skipTurn(); // a second press does nothing more
    until(engine, () => engine.phase === 'ACTING');
    expect(engine.activeTeamIndex).not.toBe(team);
  });

  it('skipping with a grenade still live: it goes off before the turn changes', () => {
    const engine = setup('grenade');
    engine.getActiveUnit()!.aimPitch = 0.8;
    engine.fuseSeconds = 5;
    step(engine, 0.5, FIRE);
    until(engine, () => engine.phase === 'RETREAT');
    expect(engine.projectiles.length).toBe(1);
    engine.skipTurn();
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.projectiles.length).toBe(1);
    until(engine, () => engine.phase !== 'RETREAT' && engine.phase !== 'RESOLVING');
    expect(engine.phase).toBe('TURN_END');
    expect(engine.projectiles.length).toBe(0);
  });

  it('skipping in mid-air: the ball lands first, and the fall still counts', () => {
    const engine = setup('sniper');
    const active = engine.getActiveUnit()!;
    engine.step(FIRE, FIXED_DT);
    active.pos.y = GROUND + 20;
    active.fallStartY = active.pos.y;
    active.grounded = false;
    engine.skipTurn();
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    expect(active.grounded).toBe(false);
    until(engine, () => engine.phase === 'TURN_END');
    expect(active.grounded).toBe(true);
    expect(effectiveHp(active)).toBeLessThan(100);
  });

  it('own shot that hurts you gives no window', () => {
    const engine = setup('bazooka');
    const active = engine.getActiveUnit()!;
    active.aimPitch = -1.2;
    fire(engine);
    expect(outcome(engine)).toBe('NONE');
    expect(active.hp).toBeLessThan(100);
  });

  it('damage during the window ends it', () => {
    const engine = setup('sniper');
    const active = engine.getActiveUnit()!;
    engine.step(FIRE, FIXED_DT);
    engine.mines.push({
      id: 'trap',
      ownerId: 'enemy',
      pos: { x: active.pos.x + 1.5, y: 17.55, z: active.pos.z },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: true,
      fuseTimer: 0.05,
      grounded: true,
    });
    step(engine, 0.2);
    expect(engine.phase).not.toBe('RETREAT');
    expect(outcome(engine)).toBe('NONE');
  });

  it('a shot released as the turn timer runs out still gives the full window', () => {
    const engine = setup('bazooka');
    step(engine, 0.5, FIRE);
    engine.turnTimer = FIXED_DT / 2;
    engine.step(FIRE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
    expect(outcome(engine)).toBe('RETREAT');
    expect(engine.retreatTimer).toBeCloseTo(5, 1);
  });

  it.each(['blowtorch', 'drill'] as WeaponId[])('%s cut off by the turn timer still retreats', (weapon) => {
    const engine = setup(weapon);
    engine.step(FIRE, FIXED_DT);
    engine.turnTimer = FIXED_DT / 2;
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');
  });

  it('timer running out with one shotgun shell left still retreats', () => {
    const engine = setup('shotgun');
    engine.step(FIRE, FIXED_DT);
    until(engine, () => engine.phase === 'ACTING');
    engine.turnTimer = FIXED_DT / 2;
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');
  });

  it('killing the last enemy ends the match without a window', () => {
    const engine = setup('sniper');
    const active = engine.getActiveUnit()!;
    const enemies = engine.units.filter((u) => u.teamIndex !== active.teamIndex);
    enemies.slice(1).forEach((u) => (u.alive = false));
    enemies[0].hp = 1;
    enemies[0].pos = { x: active.pos.x + 8, y: GROUND, z: active.pos.z };
    engine.step(FIRE, FIXED_DT);
    expect(effectiveHp(enemies[0])).toBe(0);
    expect(engine.phase).toBe('RESOLVING');
    expect(outcome(engine)).toBe('NONE');
  });

  it('jetpack is not an attack', () => {
    const engine = setup('jetpack');
    engine.step(FIRE, FIXED_DT);
    expect(outcome(engine)).toBe('NONE');
  });

  it('CPU skips the window after a gun but keeps it when its grenade is live', () => {
    const gun = setup('sniper', {}, true);
    gun.step(FIRE, FIXED_DT);
    expect(gun.phase).toBe('RESOLVING');
    expect(outcome(gun)).toBe('NONE');

    const lob = setup('grenade', {}, true);
    fire(lob);
    expect(outcome(lob)).toBe('RETREAT');
  });
});

describe('retreat: when the window has to close', () => {
  const ticking = (engine: MatchEngine) => engine.phase === 'RETREAT';

  it('the last enemy dying during the window ends it', () => {
    const engine = setup('sniper', { retreatSeconds: 10 });
    engine.step(FIRE, FIXED_DT);
    expect(ticking(engine)).toBe(true);
    const mine = engine.getActiveUnit()!.teamIndex;
    for (const u of engine.units) if (u.teamIndex !== mine) u.alive = false;
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).not.toBe('RETREAT');
  });

  it('CPU does not run from a turret shell', () => {
    const engine = setup('sniper', {}, true);
    const active = engine.getActiveUnit()!;
    engine.projectiles.push({
      id: 'turret_1',
      weaponId: 'mortar',
      ownerId: '',
      ownerTeamIndex: 1,
      isTurretShell: true,
      pos: { x: active.pos.x, y: active.pos.y + 6, z: active.pos.z },
      vel: { x: 0, y: 0, z: 0 },
      fuse: 8,
      age: 0,
      bounces: false,
      windFactor: 0,
      blastRadius: 3,
      maxDamage: 30,
    });
    engine.step(FIRE, FIXED_DT);
    expect(engine.phase).toBe('RESOLVING');
  });

  it('CPU skips the window when its grenade lands far away', () => {
    const engine = setup('grenade', {}, true);
    engine.getActiveUnit()!.aimPitch = 0.6;
    fire(engine, 1.2);
    expect(outcome(engine)).toBe('NONE');
  });

  it('CPU stops retreating once it is out of danger', () => {
    const engine = setup('grenade', { retreatSeconds: 10 }, true);
    fire(engine);
    expect(outcome(engine)).toBe('RETREAT');
    const active = engine.getActiveUnit()!;
    active.pos.x -= 12;
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).not.toBe('RETREAT');
  });

  it('setting Off: fall damage between shotgun shells still allows the second shell', () => {
    const engine = setup('shotgun', { retreatSeconds: 0 });
    const active = engine.getActiveUnit()!;
    active.pos.y += 19;
    active.fallStartY = active.pos.y;
    active.grounded = false;
    active.settled = false;
    active.aimPitch = 0.3;
    engine.step(FIRE, FIXED_DT);
    until(engine, () => engine.phase !== 'RESOLVING');
    expect(effectiveHp(active)).toBeLessThan(100);
    expect(engine.phase).toBe('ACTING');
  });
});

describe('retreat: tripping a mine', () => {
  /** An armed mine right beside the active ball; the next step trips it. */
  const mineBeside = (engine: MatchEngine) => {
    const { pos } = engine.getActiveUnit()!;
    engine.mines.push({
      id: 'trap',
      ownerId: 'enemy',
      pos: { x: pos.x + 1.2, y: 17.55, z: pos.z },
      vel: { x: 0, y: 0, z: 0 },
      armed: true,
      armTimer: 0,
      triggered: false,
      fuseTimer: 1.5,
      grounded: true,
    });
    engine.step(IDLE, FIXED_DT);
    expect(engine.phase).toBe('RETREAT');
  };

  it.each(['blowtorch', 'drill'] as WeaponId[])('while using the %s keeps the full window', (weapon) => {
    const engine = setup(weapon, { retreatSeconds: 10 });
    engine.step(FIRE, FIXED_DT);
    mineBeside(engine);
    expect(engine.retreatTimer).toBeCloseTo(10, 1);
  });

  it('between shotgun shells keeps the full window', () => {
    const engine = setup('shotgun');
    engine.step(FIRE, FIXED_DT);
    until(engine, () => engine.phase === 'ACTING');
    mineBeside(engine);
    expect(engine.retreatTimer).toBeCloseTo(5, 1);
  });

  it('before attacking is still only the fuse', () => {
    const engine = setup('drill');
    mineBeside(engine);
    expect(engine.retreatTimer).toBeCloseTo(1.5, 1);
  });

  it('with the setting Off is only the fuse, as before', () => {
    const engine = setup('drill', { retreatSeconds: 0 });
    engine.step(FIRE, FIXED_DT);
    mineBeside(engine);
    expect(engine.retreatTimer).toBeCloseTo(1.5, 1);
  });
});
