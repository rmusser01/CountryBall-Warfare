import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, expect, it } from 'vitest';
import { applyDirectDamage, triggerExplosion } from '../../src/sim/game/engine/Blasts';
import { spawnParachuteCrate } from '../../src/sim/game/engine/Items';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../../src/sim/game/Types';
import { SUPER_WEAPONS } from '../../src/sim/game/Weapons';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};
const FIRE: PlayerInput = { ...IDLE, fireHeld: true };
const SURFACE_Y = 16;
const STAND_Y = SURFACE_Y + 1 + UNIT_COLLISION_RADIUS;

function makeFlatGrid(sizeX = 128, sizeY = 64, sizeZ = 128, surfaceY = SURFACE_Y): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  for (let z = 8; z < sizeZ - 8; z++) {
    for (let x = 8; x < sizeX - 8; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y <= surfaceY; y++) {
        grid.set(x, y, z, y === surfaceY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'wave4-super-weapons-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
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

function place(unit: UnitState, x: number, z: number, y = STAND_Y): void {
  unit.pos = { x, y, z };
  unit.vel = { x: 0, y: 0, z: 0 };
  unit.grounded = true;
  unit.settled = true;
  unit.fallStartY = y;
  unit.hurtTimer = 0;
}

function setupArena(overrides: Partial<MatchConfig> = {}): {
  engine: MatchEngine;
  grid: VoxelGrid;
  active: UnitState;
  enemy: UnitState;
} {
  const grid = makeFlatGrid();
  const engine = new MatchEngine(makeConfig({ superWeapons: 'sandbox', ...overrides }), grid);
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(IDLE, FIXED_DT);
  }
  const active = engine.getActiveUnit()!;
  const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
  place(active, 30.5, 64.5);
  active.aimYaw = Math.PI / 2;
  active.yaw = Math.PI / 2;
  active.aimPitch = 0;
  place(enemy, 90.5, 64.5);
  engine.wind = { x: 0, z: 0, strength: 0, angle: 0 };
  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0, engine.activeCritters);
  engine.drainEvents();
  return { engine, grid, active, enemy };
}

function stepTicks(engine: MatchEngine, ticks: number, input: PlayerInput = IDLE): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    engine.step(input, FIXED_DT);
    events.push(...engine.drainEvents());
  }
  return events;
}

function pressFire(engine: MatchEngine): SimEvent[] {
  const events = stepTicks(engine, 1, FIRE);
  events.push(...stepTicks(engine, 1, IDLE));
  return events;
}

function ammoOf(engine: MatchEngine, teamIndex: number, weapon: WeaponId): number {
  return engine.teams[teamIndex].ammo[weapon];
}

// Private hooks used for deterministic white-box checks.
type EngineInternals = {
  applySuddenDeathStep(): void;
  triggerExplosion(
    center: Vec3,
    radius: number,
    maxDamage: number,
    knockback: number,
    attackerTeamIndex: number | null,
    source: string,
    remainingDamage?: Record<string, number>,
  ): void;
  applyDirectDamage(unit: UnitState, damage: number, attackerTeamIndex: number | null, source: string): void;
  resolveIdleTimer: number;
};
const internals = (engine: MatchEngine): EngineInternals => engine as unknown as EngineInternals;

/** Small arena so the per-crate `findSpawnPoints` scan stays cheap across many rolls. */
function makeTinyGrid(): VoxelGrid {
  return makeFlatGrid(32, 24, 32, 10);
}

function rollWeaponCrates(engine: MatchEngine, rolls: number): WeaponId[] {
  const weapons: WeaponId[] = [];
  for (let i = 0; i < rolls; i++) {
    engine.crates.length = 0;
    if (!spawnParachuteCrate(engine)) continue;
    const crate = engine.crates[0];
    if (crate.kind === 'weapon' && crate.weaponId) weapons.push(crate.weaponId);
  }
  engine.crates.length = 0;
  return weapons;
}

describe('Wave 4 super weapons — acquisition', () => {
  it('starts with 0 super ammo by default and 1 each in sandbox mode', () => {
    const def = new MatchEngine(makeConfig(), makeFlatGrid());
    const sandbox = new MatchEngine(makeConfig({ superWeapons: 'sandbox' }), makeFlatGrid());
    const off = new MatchEngine(makeConfig({ superWeapons: 'off' }), makeFlatGrid());
    for (const id of SUPER_WEAPONS) {
      for (const t of [0, 1]) {
        expect(ammoOf(def, t, id)).toBe(0);
        expect(ammoOf(sandbox, t, id)).toBe(1);
        expect(ammoOf(off, t, id)).toBe(0);
      }
    }
    expect(SUPER_WEAPONS).toHaveLength(6);
  });

  it("never drops super weapons from crates in 'off' mode", () => {
    const engine = new MatchEngine(makeConfig({ superWeapons: 'off' }), makeTinyGrid());
    const weapons = rollWeaponCrates(engine, 1200);
    expect(weapons.length).toBeGreaterThan(400);
    expect(weapons.some((w) => SUPER_WEAPONS.includes(w))).toBe(false);
  });

  it("drops super weapons in roughly 6% of weapon crates in 'crates' mode", () => {
    const engine = new MatchEngine(makeConfig({ superWeapons: 'crates' }), makeTinyGrid());
    const weapons = rollWeaponCrates(engine, 1200);
    expect(weapons.length).toBeGreaterThan(500);
    const supers = weapons.filter((w) => SUPER_WEAPONS.includes(w));
    const ratio = supers.length / weapons.length;
    expect(ratio).toBeGreaterThan(0.03);
    expect(ratio).toBeLessThan(0.1);
    // Uniform-ish: more than one distinct super shows up.
    expect(new Set(supers).size).toBeGreaterThan(1);
  });

  it('adds a collected super weapon crate to team ammo', () => {
    const { engine, active } = setupArena({ superWeapons: 'crates' });
    engine.crates.push({
      id: 'crate_test',
      kind: 'weapon',
      weaponId: 'bomb_500kg',
      pos: { ...active.pos },
      vel: { x: 0, y: 0, z: 0 },
      parachuting: false,
      grounded: true,
    });
    stepTicks(engine, 2);
    expect(ammoOf(engine, active.teamIndex, 'bomb_500kg')).toBe(1);
  });
});

describe('Wave 4 super weapons — fireSuperStrike', () => {
  it('rejects wrong weapon, missing ammo, out-of-board targets and non-ACTING phases', () => {
    const { engine, active } = setupArena();
    const target = { x: 64.5, y: 17, z: 64.5 };

    engine.selectWeapon('bazooka');
    expect(engine.fireSuperStrike(target)).toBe(false);

    engine.selectWeapon('earthquake');
    expect(engine.fireSuperStrike(target)).toBe(false);

    engine.selectWeapon('obelisk');
    expect(engine.selectedWeapon).toBe('obelisk');
    expect(engine.fireSuperStrike({ x: -1, y: 17, z: 64.5 })).toBe(false);
    expect(engine.fireSuperStrike({ x: engine.grid.sizeX, y: 17, z: 64.5 })).toBe(false);
    expect(engine.fireSuperStrike({ x: 64.5, y: 17, z: engine.grid.sizeZ })).toBe(false);
    expect(engine.fireSuperStrike({ x: 64.5, y: 17, z: engine.grid.sizeZ + 1 })).toBe(false);
    expect(engine.fireSuperStrike({ x: 64.5, y: -5, z: 64.5 })).toBe(false);
    expect(engine.fireSuperStrike({ x: 64.5, y: 1e9, z: 64.5 })).toBe(false);
    expect(engine.fireSuperStrike({ x: 64.5, y: engine.grid.sizeY + 25, z: 64.5 })).toBe(false);
    expect(engine.fireSuperStrike({ x: Number.NaN, y: 17, z: 64.5 })).toBe(false);

    engine.teams[active.teamIndex].ammo.obelisk = 0;
    expect(engine.fireSuperStrike(target)).toBe(false);
    engine.teams[active.teamIndex].ammo.obelisk = 1;

    expect(engine.fireSuperStrike(target)).toBe(true);
    expect(engine.phase).toBe('RESOLVING');
    engine.teams[active.teamIndex].ammo.obelisk = 1;
    expect(engine.fireSuperStrike(target)).toBe(false);
    expect(engine.activeDisasters).toHaveLength(1);
  });

  it('accepts unexplored targets under fog of war', () => {
    const { engine, active } = setupArena({ fogOfWar: true, fogVisionRadius: 12 });
    const target = { x: 110.5, y: 17, z: 110.5 };
    expect(engine.fog.isPointExplored(active.teamIndex, target)).toBe(false);
    engine.selectWeapon('orbital_laser');
    expect(engine.fireSuperStrike(target)).toBe(true);
  });

  it('consumes ammo, emits WEAPON_FIRED + DISASTER_WARNING and resolves until the disaster ends', () => {
    const { engine, active } = setupArena();
    engine.selectWeapon('orbital_laser');
    const shotsBefore = engine.stats.shotsFired;
    const target = { x: 64.5, y: 17, z: 64.5 };
    expect(engine.fireSuperStrike(target)).toBe(true);
    const events = engine.drainEvents();

    expect(ammoOf(engine, active.teamIndex, 'orbital_laser')).toBe(0);
    expect(engine.stats.shotsFired).toBe(shotsBefore + 1);
    expect(events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'orbital_laser')).toBe(true);
    const warning = events.find((e) => e.type === 'DISASTER_WARNING');
    expect(warning).toEqual({
      type: 'DISASTER_WARNING',
      kind: 'orbital_laser',
      pos: target,
      ownerTeamIndex: active.teamIndex,
    });
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.activeDisasters[0].kind).toBe('orbital_laser');
    expect(engine.getDisasterFocusPoint()).not.toBeNull();

    // Everything else is calm, but RESOLVING must wait for the lock + beam (3.1s).
    let ticks = 0;
    while (engine.activeDisasters.length > 0 && ticks < 600) {
      expect(engine.phase).toBe('RESOLVING');
      stepTicks(engine, 1);
      ticks++;
    }
    expect(ticks).toBeGreaterThan(Math.floor(3.0 / FIXED_DT));
    expect(engine.activeDisasters).toHaveLength(0);
    stepTicks(engine, 600);
    expect(engine.phase).not.toBe('RESOLVING');
  });

  it('500KG Bomb explodes with R10 and carves near the target without touching bedrock', () => {
    const { engine, grid } = setupArena();
    engine.selectWeapon('bomb_500kg');
    expect(engine.fireSuperStrike({ x: 64.5, y: 17, z: 64.5 })).toBe(true);
    const events = stepTicks(engine, 300);
    const blast = events.find((e) => e.type === 'EXPLOSION' && e.radius === 10);
    expect(blast).toBeDefined();
    expect(events.some((e) => e.type === 'BOMB_EMBEDDED')).toBe(true);
    expect(grid.isSolid(64, SURFACE_Y, 64)).toBe(false);
    for (let x = 54; x <= 75; x++) {
      expect(grid.get(x, 0, 64)).toBe(VoxelMaterial.BEDROCK);
    }
  });

  it('Obelisk with Overcharge caps per-unit damage at 95 × 2 and never reports zero-damage hits', () => {
    const { engine, enemy } = setupArena();
    enemy.hp = 1000;
    enemy.maxHp = 1000;
    place(enemy, 64.5, 64.5);
    engine.damageMultiplier = 2;
    engine.selectWeapon('obelisk');
    expect(engine.fireSuperStrike({ x: 64.5, y: 17, z: 64.5 })).toBe(true);

    const events: SimEvent[] = [];
    for (let i = 0; i < 900 && engine.activeDisasters.length > 0; i++) {
      events.push(...stepTicks(engine, 1));
    }
    const obeliskHits = events.filter(
      (e): e is Extract<SimEvent, { type: 'UNIT_DAMAGED' }> =>
        e.type === 'UNIT_DAMAGED' && e.source === 'obelisk' && e.unitId === enemy.id,
    );
    const total = obeliskHits.reduce((sum, e) => sum + e.damage, 0);
    expect(total).toBeGreaterThan(95);
    expect(total).toBeLessThanOrEqual(95 * 2);
    expect(events.some((e) => e.type === 'OBELISK_SLAM')).toBe(true);
    expect(events.some((e) => e.type === 'UNIT_DAMAGED' && e.damage === 0)).toBe(false);
  });

  it('triggerExplosion skips UNIT_DAMAGED for zero-damage hits but still knocks back', () => {
    const { engine, enemy } = setupArena();
    triggerExplosion(engine, { ...enemy.pos }, 3, 50, 12, 0, 'obelisk', { [enemy.id]: 0 });
    const events = engine.drainEvents();
    expect(enemy.hp).toBe(100);
    expect(Math.hypot(enemy.vel.x, enemy.vel.y, enemy.vel.z)).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'UNIT_DAMAGED')).toBe(false);
    expect(events.some((e) => e.type === 'EXPLOSION')).toBe(true);
  });

  it('UNIT_DAMAGED and damage stats count only the HP actually lost', () => {
    const { engine, active, enemy } = setupArena();
    enemy.hp = 7;
    triggerExplosion(engine, { ...enemy.pos }, 3, 50, 12, active.teamIndex, 'bazooka');
    expect(engine.drainEvents().find((e) => e.type === 'UNIT_DAMAGED' && e.unitId === enemy.id)).toMatchObject({ damage: 7, killed: false });
    expect(engine.stats.totalDamageByTeam[active.teamIndex]).toBe(7);
    expect(engine.stats.biggestSingleHit.damage).toBe(7);
    const b = setupArena();
    b.enemy.hp = 10;
    applyDirectDamage(b.engine, b.enemy, 45, b.active.teamIndex, 'sniper');
    expect(b.engine.drainEvents().find((e) => e.type === 'UNIT_DAMAGED')).toMatchObject({ damage: 10, killed: false });
  });

  it('the safety timeout clears disasters', () => {
    const { engine } = setupArena();
    engine.selectWeapon('orbital_laser');
    expect(engine.fireSuperStrike({ x: 64.5, y: 17, z: 64.5 })).toBe(true);
    stepTicks(engine, 5);
    expect(engine.activeDisasters).toHaveLength(1);
    internals(engine).resolveIdleTimer = 1000;
    stepTicks(engine, 1);
    expect(engine.activeDisasters).toHaveLength(0);
    expect(engine.phase).toBe('TURN_END');
  });
});

describe('Wave 4 super weapons — instant fire-key supers', () => {
  it('placement supers do not fire from the fire key', () => {
    const { engine, active } = setupArena();
    for (const id of ['obelisk', 'orbital_laser', 'bomb_500kg'] as const) {
      engine.selectWeapon(id);
      const events = pressFire(engine);
      expect(engine.phase).toBe('ACTING');
      expect(ammoOf(engine, active.teamIndex, id)).toBe(1);
      expect(events.some((e) => e.type === 'WEAPON_FIRED')).toBe(false);
      expect(engine.activeDisasters).toHaveLength(0);
    }
  });

  it('Tectonic Tremor fires from the fire key, shakes for ~3s and then resolves', () => {
    const { engine, active } = setupArena();
    engine.selectWeapon('earthquake');
    const events = stepTicks(engine, 1, FIRE);
    expect(ammoOf(engine, active.teamIndex, 'earthquake')).toBe(0);
    expect(engine.phase).toBe('RESOLVING');
    const warning = events.find((e) => e.type === 'DISASTER_WARNING');
    expect(warning).toMatchObject({ kind: 'earthquake', ownerTeamIndex: active.teamIndex });
    expect(events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'earthquake')).toBe(true);

    const later = stepTicks(engine, Math.ceil(3.2 / FIXED_DT));
    expect(later.filter((e) => e.type === 'EARTHQUAKE_TICK').length).toBeGreaterThan(10);
    expect(engine.activeDisasters).toHaveLength(0);
  });

  it('Meteor Barrage fires from the fire key; meteors are isMeteor projectiles that detonate with embers', () => {
    const { engine, active } = setupArena();
    engine.selectWeapon('meteor_barrage');
    const events = stepTicks(engine, 1, FIRE);
    expect(ammoOf(engine, active.teamIndex, 'meteor_barrage')).toBe(0);
    expect(engine.phase).toBe('RESOLVING');
    expect(events.find((e) => e.type === 'DISASTER_WARNING')).toMatchObject({
      kind: 'meteor_barrage',
      pos: { x: 64, y: engine.waterLevel, z: 64 },
    });

    let sawMeteor = false;
    let blastWithEmbers = false;
    const targets = engine.activeDisasters[0].meteorTargets.map((t) => ({ ...t }));
    expect(targets.length).toBe(10);
    let firstBlast: Vec3 | null = null;
    for (let i = 0; i < 900 && !blastWithEmbers; i++) {
      const tickEvents = stepTicks(engine, 1);
      const meteors = engine.projectiles.filter((p) => p.isMeteor);
      if (meteors.length > 0) {
        sawMeteor = true;
        expect(meteors.every((m) => m.weaponId === 'meteor_barrage')).toBe(true);
      }
      const blast = tickEvents.find((e) => e.type === 'EXPLOSION' && e.radius === 4.5);
      if (blast && blast.type === 'EXPLOSION') {
        firstBlast ??= { ...blast.pos };
        blastWithEmbers = engine.fireEmbers.length > 0;
      }
    }
    expect(sawMeteor).toBe(true);
    expect(blastWithEmbers).toBe(true);
    // Meteors fly straight (no gravity) and land on one of the chosen dry-land targets.
    expect(firstBlast).not.toBeNull();
    const nearest = Math.min(
      ...targets.map((t) => Math.hypot(t.x - firstBlast!.x, t.z - firstBlast!.z)),
    );
    expect(nearest).toBeLessThanOrEqual(1.5);
  });

  it('Fallout Surge poisons non-frozen enemies, floors at 1 HP, raises the water 3.5 and drowns anyone below', () => {
    const { engine, active } = setupArena({
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'italy'] },
        {
          name: 'Blue',
          color: TEAM_COLORS[1],
          isCpu: false,
          cpuDifficulty: 'normal',
          nations: ['germany', 'france', 'uk'],
        },
      ],
    });
    const ally = engine.units.find((u) => u.teamIndex === active.teamIndex && u.id !== active.id)!;
    const enemies = engine.units.filter((u) => u.teamIndex !== active.teamIndex);
    const [healthy, weak, iced] = enemies;
    place(healthy, 80.5, 40.5);
    place(weak, 80.5, 64.5);
    place(iced, 80.5, 90.5);
    weak.hp = 3;
    iced.frozen = true;
    // Ally hovers off-island just above the current water line.
    ally.pos = { x: 3.5, y: engine.waterLevel + 1.5, z: 3.5 };
    ally.vel = { x: 0, y: 0, z: 0 };
    const waterBefore = engine.waterLevel;

    engine.selectWeapon('nuke');
    const events = stepTicks(engine, 1, FIRE);

    expect(ammoOf(engine, active.teamIndex, 'nuke')).toBe(0);
    expect(healthy.poisoned).toBe(true);
    expect(effectiveHp(healthy)).toBe(95);
    expect(weak.poisoned).toBe(true);
    expect(effectiveHp(weak)).toBe(1);
    expect(iced.poisoned).toBe(false);
    expect(iced.hp).toBe(100);
    expect(active.poisoned).toBe(false);
    expect(active.hp).toBe(100);
    expect(engine.waterLevel).toBeCloseTo(waterBefore + 3.5, 6);
    expect(ally.alive).toBe(false);
    expect(events.some((e) => e.type === 'UNIT_DROWNED' && e.unitId === ally.id)).toBe(true);
    expect(events.find((e) => e.type === 'NUKE_DETONATED')).toEqual({
      type: 'NUKE_DETONATED',
      waterLevel: engine.waterLevel,
      teamIndex: active.teamIndex,
    });
    const radiation = events.filter((e) => e.type === 'UNIT_DAMAGED');
    expect(radiation.every((e) => e.type === 'UNIT_DAMAGED' && e.source === 'poison' && !e.killed && e.damage > 0)).toBe(
      true,
    );
    expect(events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === 'nuke')).toBe(true);
    expect(engine.phase).toBe('RESOLVING');
  });

  it('Fallout Surge clamps the water rise at 60% of the grid height; raiseWaterLevel is uncapped without a cap', () => {
    const { engine, active, enemy } = setupArena();
    const cap = engine.grid.sizeY * 0.6;
    engine.waterLevel = cap - 1;
    // Keep both units above the raised line so nobody drowns before the trigger.
    active.pos = { ...active.pos, y: cap + 3 };
    enemy.pos = { ...enemy.pos, y: cap + 3 };
    engine.selectWeapon('nuke');
    stepTicks(engine, 1, FIRE);
    expect(engine.waterLevel).toBeCloseTo(cap, 6);

    engine.raiseWaterLevel(10, cap);
    expect(engine.waterLevel).toBeCloseTo(cap, 6);
    engine.raiseWaterLevel(5);
    expect(engine.waterLevel).toBeCloseTo(cap + 5, 6);
  });

  it('sudden death still raises the water by 2.5 (uncapped) and announces before drownings', () => {
    const { engine, enemy } = setupArena();
    const before = engine.waterLevel;
    internals(engine).applySuddenDeathStep();
    expect(engine.waterLevel).toBeCloseTo(before + 2.5, 6);
    const ev = engine.drainEvents().find((e) => e.type === 'SUDDEN_DEATH');
    expect(ev).toEqual({ type: 'SUDDEN_DEATH', waterLevel: engine.waterLevel, firstTrigger: true });

    // Above the Fallout Surge cap, sudden death keeps rising.
    const cap = engine.grid.sizeY * 0.6;
    engine.waterLevel = cap;
    enemy.pos = { ...enemy.pos, y: cap + 1 };
    internals(engine).applySuddenDeathStep();
    expect(engine.waterLevel).toBeCloseTo(cap + 2.5, 6);
    const events = engine.drainEvents();
    const sdIdx = events.findIndex((e) => e.type === 'SUDDEN_DEATH');
    const drownIdx = events.findIndex((e) => e.type === 'UNIT_DROWNED' && e.unitId === enemy.id);
    expect(events[sdIdx]).toMatchObject({ waterLevel: cap + 2.5, firstTrigger: false });
    expect(drownIdx).toBeGreaterThan(sdIdx);
  });
});

describe('Wave 4 super weapons — panic eyes', () => {
  it('units near an embedded 500KG bomb panic; units well beyond 14v do not', () => {
    const { engine, enemy, active } = setupArena();
    place(enemy, 74.5, 64.5);
    engine.selectWeapon('bomb_500kg');
    expect(engine.fireSuperStrike({ x: 64.5, y: 17, z: 64.5 })).toBe(true);
    let embedded = false;
    for (let i = 0; i < 300 && !embedded; i++) {
      embedded = stepTicks(engine, 1).some((e) => e.type === 'BOMB_EMBEDDED');
    }
    expect(embedded).toBe(true);
    expect(engine.activeDisasters[0].phase).toBe('embedded');
    expect(enemy.eyeState).toBe('panic');
    // Active unit stands 34v away from the bomb.
    expect(Math.hypot(active.pos.x - 64.5, active.pos.z - 64.5)).toBeGreaterThan(20);
    expect(active.eyeState).not.toBe('panic');
  });
});
