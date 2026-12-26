import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, it, expect } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type WeaponId,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function makeFlatGrid(): VoxelGrid {
  const grid = new VoxelGrid(192, 72, 192);
  for (let z = 12; z < 180; z++) {
    for (let x = 12; x < 180; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y <= 16; y++) {
        grid.set(x, y, z, y === 16 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'arsenal-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'medium',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    teams: [
      { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      { name: 'Blue', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany'] },
    ],
    ...overrides,
  };
}

function setupBattle(overrides: Partial<MatchConfig> = {}): { engine: MatchEngine; grid: VoxelGrid } {
  const grid = makeFlatGrid();
  const engine = new MatchEngine(makeConfig(overrides), grid);
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.id !== active.id)!;
  active.pos = { x: 40.5, y: 17 + UNIT_COLLISION_RADIUS, z: 96.5 };
  active.vel = { x: 0, y: 0, z: 0 };
  active.grounded = true;
  enemy.pos = { x: 120.5, y: 17 + UNIT_COLLISION_RADIUS, z: 96.5 };
  enemy.vel = { x: 0, y: 0, z: 0 };
  enemy.grounded = true;
  engine.drainEvents();
  return { engine, grid };
}

describe('Expanded Offensive Arsenal', () => {
  it('Sniper Rifle hits an enemy 80 voxels away with 45 dmg and emits SNIPER_TRACE', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    const team = engine.teams[active.teamIndex];
    const startAmmo = team.ammo.sniper;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = 0;

    engine.selectWeapon('sniper');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);

    const events = engine.drainEvents();
    expect(events.some((e) => e.type === 'SNIPER_TRACE')).toBe(true);
    expect(events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'sniper')).toBe(true);
    expect(effectiveHp(enemy)).toBe(55);
    expect(team.ammo.sniper).toBe(startAmmo - 1);
    expect(Math.hypot(enemy.vel.x, enemy.vel.y, enemy.vel.z)).toBeGreaterThan(10);
    expect(engine.phase).toBe('RESOLVING');
  });

  it('Sniper Rifle carves micro-crater on terrain hit when aimed into ground', () => {
    const { engine, grid } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (-25 * Math.PI) / 180;

    engine.selectWeapon('sniper');
    engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);

    const events = engine.drainEvents();
    const trace = events.find((e) => e.type === 'SNIPER_TRACE');
    const exp = events.find((e) => e.type === 'EXPLOSION');
    expect(trace).toBeDefined();
    expect(exp).toBeDefined();
    if (exp && exp.type === 'EXPLOSION') {
      expect(exp.radius).toBe(1.2);
      expect(grid.isSolid(exp.pos.x, Math.floor(exp.pos.y) - 0.1, exp.pos.z)).toBe(false);
    }
  });

  it('Mortar splits into 4 shrapnel shells on impact', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (40 * Math.PI) / 180;

    engine.selectWeapon('mortar');
    for (let i = 0; i < 20; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let sawFourShrapnel = false;
    let shrapnelBlasts = 0;
    for (let i = 0; i < 400 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE, FIXED_DT);
      const bomblets = engine.projectiles.filter((p) => p.weaponId === 'mortar' && p.isBomblet);
      if (bomblets.length === 4) {
        sawFourShrapnel = true;
        expect(bomblets.every((b) => b.blastRadius === 2.4 && b.maxDamage === 18)).toBe(true);
      }
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'EXPLOSION' && ev.radius === 2.4) shrapnelBlasts++;
      }
    }
    expect(sawFourShrapnel).toBe(true);
    expect(shrapnelBlasts).toBe(4);
  });

  it('Homing Missile climbs then steers toward locked target and detonates near it', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.id !== active.id)!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (55 * Math.PI) / 180;

    engine.selectWeapon('homing');
    engine.setHomingTarget({ ...enemy.pos });
    expect(engine.homingTarget).toEqual(enemy.pos);
    for (let i = 0; i < 30; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);
    expect(engine.homingTarget).toBeNull();

    let explosionNearEnemy = false;
    for (let i = 0; i < 420 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE, FIXED_DT);
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'EXPLOSION') {
          const d = Math.hypot(ev.pos.x - enemy.pos.x, ev.pos.z - enemy.pos.z);
          if (d < 6) explosionNearEnemy = true;
        }
      }
    }
    expect(explosionNearEnemy).toBe(true);
    expect(enemy.hp).toBeLessThan(100);
  });

  it('Homing Missile fires cleanly ballistically when homingTarget is null and clearHomingTarget works', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (25 * Math.PI) / 180;

    engine.selectWeapon('homing');
    engine.setHomingTarget({ x: 100, y: 20, z: 96.5 });
    engine.clearHomingTarget();
    expect(engine.homingTarget).toBeNull();

    for (let i = 0; i < 20; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let exploded = false;
    for (let i = 0; i < 300 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE, FIXED_DT);
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'EXPLOSION' && ev.radius === 4.5) exploded = true;
      }
    }
    expect(exploded).toBe(true);
  });

  it('Homing Missile restores gravity after 3.5s max steering cap and never orbits forever', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (75 * Math.PI) / 180;

    engine.selectWeapon('homing');
    // Unreachable sky target far above map so missile climbs and exceeds 3.5s homing cap
    engine.setHomingTarget({ x: 40.5, y: 400, z: 96.5 });
    for (let i = 0; i < 15; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let sawLowGravity = false;
    let sawRestoredGravity = false;
    for (let i = 0; i < 360 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE, FIXED_DT);
      const missile = engine.projectiles.find((p) => p.weaponId === 'homing');
      if (missile) {
        if (missile.gravityScale === 0.08) sawLowGravity = true;
        if ((missile.homingElapsed ?? 0) > 3.5 && missile.gravityScale === 1) {
          sawRestoredGravity = true;
        }
      }
    }
    expect(sawLowGravity).toBe(true);
    expect(sawRestoredGravity).toBe(true);
  });

  it('Banana Bomb spawns 6 bouncing mini-bananas with staggered fuses', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (35 * Math.PI) / 180;

    engine.selectWeapon('banana');
    engine.fuseSeconds = 1;
    for (let i = 0; i < 15; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let miniCount = 0;
    let miniFuses: number[] = [];
    for (let i = 0; i < 360 && engine.phase === 'RESOLVING'; i++) {
      engine.step(IDLE, FIXED_DT);
      const minis = engine.projectiles.filter((p) => p.weaponId === 'banana' && p.isBomblet);
      if (minis.length > miniCount) {
        miniCount = minis.length;
        miniFuses = minis.map((m) => m.fuse);
        expect(minis.every((m) => m.bounces && m.bounceRestitution === 0.78)).toBe(true);
        expect(minis.every((m) => m.blastRadius === 3.8 && m.maxDamage === 40)).toBe(true);
      }
    }
    expect(miniCount).toBe(6);
    expect(miniFuses[5]).toBeGreaterThan(miniFuses[0] + 0.5);
  });

  it('Holy Hand Grenade emits HOLY_CHOIR before exploding with R=8.5, 95 maxDamage', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = (20 * Math.PI) / 180;

    engine.selectWeapon('holy_grenade');
    engine.fuseSeconds = 1; // Holy grenade must ignore user fuseSeconds and use 4.5s defaultFuse
    for (let i = 0; i < 12; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    let choirTick = -1;
    let blastTick = -1;
    let blastRadius = 0;
    let blastDamage = 0;
    for (let t = 0; t < 480 && engine.phase === 'RESOLVING'; t++) {
      engine.step(IDLE, FIXED_DT);
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'HOLY_CHOIR' && choirTick === -1) choirTick = t;
        if (ev.type === 'EXPLOSION' && blastTick === -1) {
          blastTick = t;
          blastRadius = ev.radius;
          blastDamage = ev.maxDamage;
        }
      }
    }
    expect(choirTick).toBeGreaterThanOrEqual(0);
    expect(blastTick).toBeGreaterThan(choirTick + 60); // >= ~1.0s singing before blast
    expect(blastRadius).toBe(8.5);
    expect(blastDamage).toBe(95);
  });

  it('Poland Space Rocket corkscrews skyward, sputters at apex, and nose-dives onto aimed zone', () => {
    const { engine } = setupBattle();
    const active = engine.getActiveUnit()!;
    active.aimYaw = Math.PI / 2;
    active.aimPitch = 0;

    engine.selectWeapon('poland_rocket');
    for (let i = 0; i < 45; i++) engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    engine.step(IDLE, FIXED_DT);

    const launchEvents = engine.drainEvents();
    expect(
      launchEvents.some((e) => e.type === 'SPEECH' && e.text === 'POLAN CAN INTO SPACE?!'),
    ).toBe(true);

    let sawApex = false;
    let sawApexSpeech = false;
    let blastX = 0;
    let blastRadius = 0;
    let blastDamage = 0;
    for (let t = 0; t < 480 && engine.phase === 'RESOLVING'; t++) {
      engine.step(IDLE, FIXED_DT);
      for (const ev of engine.drainEvents()) {
        if (ev.type === 'POLAND_ROCKET_APEX') sawApex = true;
        if (ev.type === 'SPEECH' && ev.text === 'oh kurwa...') sawApexSpeech = true;
        if (ev.type === 'EXPLOSION') {
          blastX = ev.pos.x;
          blastRadius = ev.radius;
          blastDamage = ev.maxDamage;
        }
      }
    }
    expect(sawApex).toBe(true);
    expect(sawApexSpeech).toBe(true);
    expect(blastRadius).toBe(7.0);
    expect(blastDamage).toBe(80);
    expect(blastX).toBeGreaterThan(75);
  });

  it('Crate weapon pool draws from the expanded 30-weapon limited arsenal', () => {
    const seen = new Set<WeaponId>();
    const expectedNewPool = new Set<WeaponId>([
      'cluster',
      'mortar',
      'homing',
      'falcon',
      'airstrike',
      'napalm_strike',
      'sniper',
      'smg',
      'battle_axe',
      'banana',
      'holy_grenade',
      'poland_rocket',
      'molotov',
      'mustard_gas',
      'sticky_clay',
      'ram',
      'hussar',
      'babushka',
      'bison',
      'dynamite',
      'mine',
      'blowtorch',
      'drill',
      'jetpack',
      'pogo',
      'teleport',
      'girder',
      'parachute',
      'freeze',
      'low_gravity',
      'double_damage',
      // no ice_shoes: this map has no ice
      'running_shoes',
      'water_shoes',
      'climbing_shoes',
      'scuba',
      'torpedo',
      'depth_charge',
    ]);
    expect(expectedNewPool.size).toBe(37);

    const smallGrid = new VoxelGrid(64, 32, 64);
    for (let z = 8; z < 56; z++) {
      for (let x = 8; x < 56; x++) {
        smallGrid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 14; y++) {
          smallGrid.set(x, y, z, y === 14 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
        }
      }
    }

    for (let s = 0; s < 65; s++) {
      const engine = new MatchEngine(
        makeConfig({
          seed: `crate-pool-${s}`,
          mapSize: 'small',
          crateIntervalTurns: 1,
        }),
        smallGrid,
      );
      engine.skipTurn();
      for (let t = 0; t < 180; t++) {
        engine.step(IDLE, FIXED_DT);
        if (engine.crates.length > 0) {
          for (const c of engine.crates) {
            if (c.kind === 'weapon' && c.weaponId) {
              seen.add(c.weaponId);
            }
          }
          break;
        }
      }
    }

    expect(seen.size).toBeGreaterThan(4);
    const wave2Critters: WeaponId[] = ['ram', 'hussar', 'babushka', 'bison', 'falcon'];
    expect(wave2Critters.some((w) => seen.has(w))).toBe(true);
    const wave3Utilities: WeaponId[] = ['girder', 'parachute', 'freeze', 'low_gravity', 'double_damage'];
    expect(wave3Utilities.some((w) => seen.has(w))).toBe(true);
    for (const w of seen) {
      expect(expectedNewPool.has(w)).toBe(true);
    }
  });
});
