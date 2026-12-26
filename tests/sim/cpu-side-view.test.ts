import { describe, expect, it, vi } from 'vitest';
import {
  CpuPlanner,
  getEdgeProximity,
  groundYAt,
  hasCliffOrWaterNear,
  isPathSafeForMove,
  type CpuCommand,
} from '../../src/sim/ai/CpuPlanner';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  isUnderWaterline,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type CpuDifficulty,
  type MatchConfig,
  type PlayerInput,
  type StripStyleId,
  type TeamConfig,
  type UnitState,
  type WeaponId,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const RIGHT = Math.PI / 2;
const LEFT = -Math.PI / 2;
/** Hand-built strips: solid land up to this block, so balls stand at y = LAND_TOP + 1. */
const LAND_TOP = 16;
const STAND_Y = LAND_TOP + 1 + UNIT_COLLISION_RADIUS;

const team = (name: string, cpuDifficulty: CpuDifficulty = 'normal'): TeamConfig => ({
  name,
  color: '#f00',
  isCpu: true,
  cpuDifficulty,
  nations: ['usa', 'uk'],
});

const sideCfg = (over: Partial<MatchConfig> = {}): MatchConfig => ({
  seed: 'cpu-side-1',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  gameMode: 'side',
  mapSize: 'small',
  stripStyle: 'spires',
  turnSeconds: 45,
  suddenDeathRound: 0,
  suddenDeathOneHp: false,
  crateIntervalTurns: 0,
  teams: [team('A'), team('B')],
  ...over,
});

/** Repaints a Side View strip: `mat(x, y)` for each cell, air where it returns undefined. */
function paint(e: MatchEngine, mat: (x: number, y: number) => VoxelMaterial | undefined): void {
  const g = e.grid;
  for (let x = 0; x < g.sizeX; x++) {
    for (let y = 0; y < g.sizeY; y++) g.set(x, y, g.planeZ, mat(x, y) ?? VoxelMaterial.AIR);
  }
}

/** Bedrock sea floor everywhere, solid land on x in [lo, hi). */
const flatLand = (lo: number, hi: number) => (x: number, y: number) =>
  y === 0 ? VoxelMaterial.BEDROCK : x >= lo && x < hi && y <= LAND_TOP ? VoxelMaterial.DIRT : undefined;

function place(u: UnitState, x: number, z: number, yaw = RIGHT, y = STAND_Y): void {
  u.pos = { x, y, z };
  u.vel = { x: 0, y: 0, z: 0 };
  u.grounded = true;
  u.yaw = yaw;
  u.aimYaw = yaw;
}

function kill(u: UnitState): void {
  u.alive = false;
  u.hp = 0;
}

function onlyAmmo(e: MatchEngine, teamIndex: number, weapons: Partial<Record<WeaponId, number>>): void {
  const ammo = e.teams[teamIndex].ammo;
  for (const id of Object.keys(ammo) as WeaponId[]) ammo[id] = weapons[id] ?? 0;
}

function calm(e: MatchEngine): void {
  e.wind = { x: 0, z: 0, strength: 0, angle: 0 };
}

function toActing(e: MatchEngine): void {
  for (let i = 0; i < 900 && e.phase !== 'ACTING'; i++) {
    e.step(IDLE, FIXED_DT);
    e.drainEvents();
  }
  expect(e.phase).toBe('ACTING');
}

/** Applies one CPU command the way server/GameRoom.ts does. */
function applyCpu(e: MatchEngine, cmd: CpuCommand): void {
  if (cmd.triggerSkip) {
    e.skipTurn();
  } else if (cmd.triggerAirstrike) {
    const { target, sweepYaw, weaponId } = cmd.triggerAirstrike;
    const fired =
      weaponId === 'napalm_strike' ? e.fireNapalmStrike(target, sweepYaw) : e.fireAirstrike(target, sweepYaw);
    if (!fired) e.step(IDLE, FIXED_DT);
  } else if (cmd.triggerSuperStrike) {
    e.selectWeapon(cmd.triggerSuperStrike.weaponId);
    const fired =
      e.selectedWeapon === cmd.triggerSuperStrike.weaponId && e.fireSuperStrike(cmd.triggerSuperStrike.target);
    if (!fired) e.step(IDLE, FIXED_DT);
  } else {
    e.step(cmd, FIXED_DT);
  }
}

interface MatchLog {
  turns: number;
  turnEnds: number;
  forcedSettles: number;
  /** Distinct projectiles and critters seen, and the ticks they were checked on. */
  projectiles: number;
  projectileTicks: number;
  critters: number;
  offPlane: string[];
  /** CPU ticks with walk input in MOVING or RETREAT (turn ticks in AIMING don't count). */
  walkTicks: number;
  badDrowns: string[];
  aliveUnderwater: string[];
  drownings: number;
  /** Balls drowned by a sudden-death rise itself. */
  risenDrowns: number;
  startWater: number;
  endWater: number;
  over: boolean;
}

/**
 * Plays an all-CPU match for `maxTurns` turns or until MATCH_OVER, recording what the brief checks.
 * `prepare` runs once on the new engine (loadouts, terrain).
 */
function playCpuMatch(cfg: MatchConfig, maxTurns: number, prepare?: (e: MatchEngine) => void): MatchLog {
  const e = new MatchEngine(cfg);
  prepare?.(e);
  const planner = new CpuPlanner();
  const stageOf = () => (planner as unknown as { stage: string }).stage;
  const settle = vi.spyOn(e as unknown as { forceSettleResolving(): void }, 'forceSettleResolving');
  const planeZ = e.grid.planeZ;
  const log: MatchLog = {
    turns: 0,
    turnEnds: 0,
    forcedSettles: 0,
    projectiles: 0,
    projectileTicks: 0,
    critters: 0,
    offPlane: [],
    walkTicks: 0,
    badDrowns: [],
    aliveUnderwater: [],
    drownings: 0,
    risenDrowns: 0,
    startWater: e.waterLevel,
    endWater: e.waterLevel,
    over: false,
  };
  const seen = new Set<string>();
  // Units knocked at any point in the current turn, read before each step (the drown resets moveState).
  const knocked = new Set<string>();
  const onPlane = (what: string, pos: { z: number }, vel: { z: number }) => {
    if (Math.abs(pos.z - planeZ) >= 1e-9 || Math.abs(vel.z) >= 1e-9) {
      log.offPlane.push(`${what} z=${pos.z} vz=${vel.z}`);
    }
  };

  for (let tick = 0; tick < 200_000 && e.phase !== 'MATCH_OVER'; tick++) {
    const phase = e.phase;
    const activeId = e.activeUnitId;
    for (const u of e.units) if (u.moveState === 'knocked') knocked.add(u.id);

    if (e.teams[e.activeTeamIndex]?.isCpu && (phase === 'ACTING' || phase === 'RETREAT')) {
      const stage = stageOf();
      const cmd = planner.tick(e);
      const walking = Math.abs(cmd.moveX) > 0.01 || Math.abs(cmd.moveZ) > 0.01;
      if (walking && (phase === 'RETREAT' || stage === 'MOVING')) log.walkTicks++;
      applyCpu(e, cmd);
    } else {
      e.step(IDLE, FIXED_DT);
    }

    for (const p of e.projectiles) {
      if (!seen.has(p.id)) log.projectiles++;
      seen.add(p.id);
      log.projectileTicks++;
      onPlane(p.weaponId, p.pos, p.vel);
    }
    for (const c of e.activeCritters) {
      if (!seen.has(c.id)) log.critters++;
      seen.add(c.id);
      onPlane(c.kind, c.pos, c.vel);
    }
    for (const u of e.units) {
      if (u.alive && isUnderWaterline(u.pos, e.waterLevel)) log.aliveUnderwater.push(`${u.id}@${tick}`);
    }
    if (phase !== 'TURN_END' && e.phase === 'TURN_END') log.turnEnds++;

    let nextTurn = false;
    let risen = false;
    for (const ev of e.drainEvents()) {
      if (ev.type === 'SUDDEN_DEATH') risen = true;
      if (ev.type === 'UNIT_DROWNED') {
        log.drownings++;
        if (risen) log.risenDrowns++;
        const ownTurn = ev.unitId === activeId && (phase === 'ACTING' || phase === 'RETREAT');
        if (ownTurn && !knocked.has(ev.unitId)) log.badDrowns.push(`${ev.unitId} in ${phase} at tick ${tick}`);
      }
      if (ev.type === 'TURN_STARTED') {
        log.turns++;
        knocked.clear();
        nextTurn = true;
      }
    }
    if (nextTurn && log.turns > maxTurns) break;
  }

  log.forcedSettles = settle.mock.calls.length;
  log.endWater = e.waterLevel;
  log.over = e.phase === 'MATCH_OVER';
  return log;
}

describe('CPU in Side View', () => {
  it('turns round to shoot an enemy behind it', () => {
    const e = new MatchEngine(sideCfg({ seed: 'turn-1' }));
    paint(e, flatLand(20, 172));
    const z = e.grid.planeZ;
    const active = e.getActiveUnit()!;
    const ally = e.units.find((u) => u.teamIndex === active.teamIndex && u !== active)!;
    const [enemy, deadEnemy] = e.units.filter((u) => u.teamIndex !== active.teamIndex);
    place(active, 100.5, z, RIGHT);
    place(ally, 150.5, z);
    place(enemy, 70.5, z);
    place(deadEnemy, 160.5, z);
    kill(deadEnemy);
    toActing(e);
    expect(e.getActiveUnit()).toBe(active);
    place(active, 100.5, z, RIGHT);
    onlyAmmo(e, active.teamIndex, { bazooka: 9 });
    calm(e);

    const planner = new CpuPlanner();
    planner.resetForTurn(e);
    let velX: number | null = null;
    const x0 = active.pos.x;
    for (let i = 0; i < 2000 && e.phase === 'ACTING' && velX === null; i++) {
      applyCpu(e, planner.tick(e));
      if (e.projectiles.length > 0) velX = e.projectiles[0].vel.x;
      e.drainEvents();
    }
    expect(velX).not.toBeNull();
    expect(velX!).toBeLessThan(0);
    expect(Math.abs(active.pos.x - x0)).toBeLessThan(0.05);
  });

  it('finds the strip middle far from any edge', () => {
    const e = new MatchEngine(sideCfg({ seed: 'edge-1' }));
    paint(e, flatLand(20, 172));
    expect(getEdgeProximity(e, { x: 96.5, y: STAND_Y, z: e.grid.planeZ })).toBeGreaterThan(5);
  });

  describe('a 5-tall wall reads as ground, not a cliff', () => {
    // Flat land, plus a wall 5 high (y 17..21) on x 98..100, 3 blocks past a target at x 95.5.
    const walled = () => {
      const e = new MatchEngine(sideCfg({ seed: 'wall-1' }));
      paint(e, (x, y) =>
        flatLand(20, 172)(x, y) ?? (x >= 98 && x <= 100 && y <= LAND_TOP + 5 ? VoxelMaterial.ROCK : undefined),
      );
      return e;
    };

    it('no hazard near the target and no water-drop poke', () => {
      const e = walled();
      const z = e.grid.planeZ;
      const active = e.getActiveUnit()!;
      const target = e.units.find((u) => u.teamIndex !== active.teamIndex)!;
      place(active, 93.5, z, RIGHT);
      place(target, 95.5, z);
      expect(hasCliffOrWaterNear(e, target.pos, 5)).toBe(false);
      const poke = (new CpuPlanner() as unknown as {
        scorePokeCandidate(engine: MatchEngine, active: UnitState, aimYaw: number): number;
      }).scorePokeCandidate(e, active, RIGHT);
      expect(poke).not.toBe(82);
    });

    it('the ground under a girder is the floor, not the girder top', () => {
      const e = new MatchEngine(sideCfg({ seed: 'girder-1' }));
      // Steel girder at y 20 over x 90..110, three air blocks above the land.
      paint(e, (x, y) =>
        flatLand(20, 172)(x, y) ?? (x >= 90 && x <= 110 && y === 20 ? VoxelMaterial.STEEL : undefined),
      );
      expect(groundYAt(e, 100.5, e.grid.planeZ, LAND_TOP + 2)).toBe(LAND_TOP);
    });

    it('walking into the wall is still refused', () => {
      const e = walled();
      const z = e.grid.planeZ;
      const from = { x: 95.5, y: STAND_Y, z };
      expect(isPathSafeForMove(e, from, { x: 101.5, y: STAND_Y, z })).toBe(false);
      expect(isPathSafeForMove(e, from, { x: 90.5, y: STAND_Y, z })).toBe(true);
    });
  });

  it('gets at least 4 blocks clear of its dynamite along x', () => {
    const e = new MatchEngine(sideCfg({ seed: 'dyn-1' }));
    // Sea just past x = 100, so the only way out is back along -x.
    paint(e, flatLand(20, 101));
    const z = e.grid.planeZ;
    const active = e.getActiveUnit()!;
    const ally = e.units.find((u) => u.teamIndex === active.teamIndex && u !== active)!;
    const enemies = e.units.filter((u) => u.teamIndex !== active.teamIndex);
    place(active, 97.5, z);
    place(ally, 30.5, z);
    place(enemies[0], 95.5, z);
    place(enemies[1], 40.5, z);
    toActing(e);
    place(active, 97.5, z);

    e.selectWeapon('dynamite');
    e.step({ ...IDLE, fireHeld: true }, FIXED_DT);
    e.drainEvents();
    expect(e.phase).toBe('RETREAT');
    const dynamiteX = e.projectiles[0].pos.x;

    const planner = new CpuPlanner();
    planner.resetForTurn(e);
    for (let i = 0; i < 600 && e.phase === 'RETREAT'; i++) {
      applyCpu(e, planner.tick(e));
      e.drainEvents();
    }
    expect(e.phase).not.toBe('RETREAT');
    expect(active.alive).toBe(true);
    expect(Math.abs(active.pos.x - dynamiteX)).toBeGreaterThanOrEqual(4);
  });

  it('never walks off the end of a girder bridge over the sea', () => {
    // Different starts along the girder's end draw different picks (dynamite then a retreat, grenade, shotgun).
    const starts = [80.6, 80.2, 79.8, 79.4, 79.0];
    for (const [i, seed] of ['sea-1', 'sea-2', 'sea-3', 'sea-4', 'sea-5'].entries()) {
      const e = new MatchEngine(sideCfg({ seed }));
      // Land up to x = 60, a 1-thick steel girder out to x = 80 ending over open sea, more land from x = 84.
      paint(e, (x, y) =>
        y === 0
          ? VoxelMaterial.BEDROCK
          : (x >= 20 && x <= 60 && y <= LAND_TOP) || (x >= 84 && x < 172 && y <= LAND_TOP)
            ? VoxelMaterial.DIRT
            : x > 60 && x <= 80 && y === LAND_TOP
              ? VoxelMaterial.STEEL
              : undefined,
      );
      const z = e.grid.planeZ;
      const active = e.getActiveUnit()!;
      const ally = e.units.find((u) => u.teamIndex === active.teamIndex && u !== active)!;
      const enemies = e.units.filter((u) => u.teamIndex !== active.teamIndex);
      // Facing back to land, with both enemies and a crate across the gap.
      place(active, starts[i], z, LEFT);
      place(ally, 30.5, z);
      place(enemies[0], 84.3, z);
      place(enemies[1], 92.5, z);
      e.crates.length = 0;
      e.crates.push({
        id: 'far_crate',
        kind: 'health',
        pos: { x: 86.9, y: LAND_TOP + 1.5, z },
        vel: { x: 0, y: 0, z: 0 },
        parachuting: false,
        grounded: true,
      });
      toActing(e);
      expect(e.getActiveUnit()).toBe(active);
      place(active, starts[i], z, LEFT);

      const planner = new CpuPlanner();
      planner.resetForTurn(e);
      let knocked = false;
      let fired = false;
      for (let t = 0; t < 6000 && e.activeUnitId === active.id && e.phase !== 'TURN_END'; t++) {
        if (active.moveState === 'knocked') knocked = true;
        if (e.phase === 'ACTING' || e.phase === 'RETREAT') applyCpu(e, planner.tick(e));
        else e.step(IDLE, FIXED_DT);
        if (e.drainEvents().some((ev) => ev.type === 'WEAPON_FIRED' && ev.unitId === active.id)) fired = true;
        if (!knocked) expect(active.pos.x, seed).toBeLessThan(81);
      }
      expect(fired, seed).toBe(true);
      if (!knocked) expect(active.alive, seed).toBe(true);
    }
  });

  it('falcon and hussar critters fly on the plane', () => {
    for (const weapon of ['falcon', 'hussar'] as const) {
      const e = new MatchEngine(sideCfg({ seed: `critter-${weapon}` }));
      // The enemy stands by the sea edge at x = 103, where knocking it off is worth a critter.
      paint(e, flatLand(20, 103));
      const z = e.grid.planeZ;
      const active = e.getActiveUnit()!;
      const ally = e.units.find((u) => u.teamIndex === active.teamIndex && u !== active)!;
      const [enemy, deadEnemy] = e.units.filter((u) => u.teamIndex !== active.teamIndex);
      place(active, 60.5, z);
      place(ally, 30.5, z);
      place(enemy, 100.5, z);
      place(deadEnemy, 40.5, z);
      kill(deadEnemy);
      toActing(e);
      place(active, 60.5, z);
      onlyAmmo(e, active.teamIndex, { [weapon]: 2 });
      calm(e);

      const planner = new CpuPlanner();
      planner.resetForTurn(e);
      let samples = 0;
      for (let t = 0; t < 6000 && e.activeUnitId === active.id && e.phase !== 'TURN_END'; t++) {
        if (e.phase === 'ACTING' || e.phase === 'RETREAT') applyCpu(e, planner.tick(e));
        else e.step(IDLE, FIXED_DT);
        e.drainEvents();
        for (const c of e.activeCritters) {
          samples++;
          expect(Math.abs(c.pos.z - z), weapon).toBeLessThan(1e-9);
          expect(Math.abs(c.vel.z), weapon).toBeLessThan(1e-9);
        }
      }
      expect(samples, weapon).toBeGreaterThan(0);
    }
  });

  it('easy shots spread at least 1.3x wider in pitch and power than in 3D', () => {
    const N = 40;
    const sample = (side: boolean, seed: string) => {
      const teams = [team('A', 'easy'), team('B', 'easy')];
      const cfg = sideCfg({ seed, teams, gameMode: side ? 'side' : undefined });
      const e = side ? new MatchEngine(cfg) : new MatchEngine(cfg, flat3dGrid());
      if (side) paint(e, flatLand(20, 172));
      const z = side ? e.grid.planeZ : 64.5;
      const active = e.getActiveUnit()!;
      const ally = e.units.find((u) => u.teamIndex === active.teamIndex && u !== active)!;
      const [enemy, deadEnemy] = e.units.filter((u) => u.teamIndex !== active.teamIndex);
      place(active, 60.5, z);
      place(ally, 30.5, z);
      place(enemy, 90.5, z);
      place(deadEnemy, 110.5, z);
      kill(deadEnemy);
      toActing(e);
      place(active, 60.5, z);
      onlyAmmo(e, active.teamIndex, { bazooka: 9 });
      calm(e);

      const planner = new CpuPlanner();
      planner.resetForTurn(e);
      for (let i = 0; i < 200 && planner.isThinking(); i++) planner.tick(e);
      const p = planner as unknown as {
        chosenPlan: { weaponId: WeaponId; aimPitch: number; power: number };
        bestCandidate: { aimPitch: number; power: number };
      };
      return { plan: { ...p.chosenPlan }, base: `${p.bestCandidate.aimPitch}:${p.bestCandidate.power}` };
    };
    const std = (v: number[]) => {
      const m = v.reduce((a, b) => a + b, 0) / v.length;
      return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
    };
    const spread = (side: boolean) => {
      const shots = Array.from({ length: N }, (_, i) => sample(side, `jitter-${i}`));
      // Identical shots: one weapon and one pre-jitter aim across every seed.
      expect(new Set(shots.map((s) => s.plan.weaponId))).toEqual(new Set(['bazooka']));
      expect(new Set(shots.map((s) => s.base)).size).toBe(1);
      return { pitch: std(shots.map((s) => s.plan.aimPitch)), power: std(shots.map((s) => s.plan.power)) };
    };
    const flat = spread(false);
    const side = spread(true);
    expect(side.pitch / flat.pitch).toBeGreaterThanOrEqual(1.3);
    expect(side.power / flat.power).toBeGreaterThanOrEqual(1.3);
  });
});

/** 3D twin of `flatLand(20, 172)`, 128 deep, for the jitter comparison. */
function flat3dGrid(): VoxelGrid {
  const g = new VoxelGrid(192, 72, 128);
  for (let z = 0; z < g.sizeZ; z++) {
    for (let x = 0; x < g.sizeX; x++) {
      g.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 20 && x < 172 && z >= 12 && z < 116) {
        for (let y = 1; y <= LAND_TOP; y++) g.set(x, y, z, VoxelMaterial.DIRT);
      }
    }
  }
  return g;
}

const STYLES: StripStyleId[] = ['spires', 'construction', 'cavern'];

/**
 * Long-match setup: no super weapons (not even from crates), and a crate every turn so the CPU has
 * something to walk to. `NO_OPENERS` takes away the openers that end a 2v2 within a few turns.
 */
const longMatch = (over: Partial<MatchConfig>) => sideCfg({ superWeapons: 'off', crateIntervalTurns: 1, ...over });
const OPENERS: WeaponId[] = ['double_damage', 'falcon', 'hussar', 'airstrike', 'napalm_strike'];
const NO_OPENERS = (e: MatchEngine) => {
  for (const t of e.teams) for (const id of OPENERS) t.ammo[id] = 0;
};

describe('all-CPU Side View matches', () => {
  // Summed over the six matches below, which run first (tests in a file run in order).
  let walkTicks = 0;

  for (const style of STYLES) {
    for (const seed of ['m1', 'm6']) {
      it(`${style} ${seed}: 16 turns on plane, settled, no self-drowning`, () => {
        const log = playCpuMatch(longMatch({ seed: `${style}-${seed}`, stripStyle: style }), 16, NO_OPENERS);
        walkTicks += log.walkTicks;
        expect(log.turns > 16 || log.over).toBe(true);
        expect(log.projectiles).toBeGreaterThan(0);
        expect(log.offPlane).toEqual([]);
        expect(log.forcedSettles).toBe(0);
        expect(log.turnEnds).toBeGreaterThanOrEqual(log.over ? log.turns - 1 : 16);
        expect(log.badDrowns).toEqual([]);
      });
    }
  }

  it('the CPU walks in MOVING or RETREAT in those matches, not just turn ticks', () => {
    expect(walkTicks).toBeGreaterThan(0);
  });

  it('sudden death from round 1: the water rises and drowns the balls under it', () => {
    const cfg = longMatch({ seed: 'sd-1', stripStyle: 'construction', suddenDeathRound: 1 });
    const log = playCpuMatch(cfg, 12, NO_OPENERS);
    expect(log.turns > 12 || log.over).toBe(true);
    expect(log.endWater).toBeGreaterThan(log.startWater);
    expect(log.risenDrowns).toBeGreaterThan(0);
    expect(log.aliveUnderwater).toEqual([]);
    expect(log.projectiles).toBeGreaterThan(0);
    expect(log.offPlane).toEqual([]);
    expect(log.forcedSettles).toBe(0);
    expect(log.badDrowns).toEqual([]);
  });
});
