import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GunLock, gunHit } from '../../src/sim/game/GunLock';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { UNIT_COLLISION_RADIUS, VoxelMaterial, type MatchConfig, type UnitState } from '../../src/sim/game/Types';
import { GUNS } from '../../src/sim/game/Weapons';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const DT = 1 / 60;
const NONE = { yaw: 0, pitch: 0 };
const RANGE = GUNS.shotgun.lockRange;

let engine: MatchEngine;
let grid: VoxelGrid;
let me: UnitState;
let mate: UnitState;
let foe: UnitState;
let foe2: UnitState;
let lock: GunLock;

/** Puts a ball `ahead` blocks along +z from the shooter, `side` blocks to +x. */
const place = (u: UnitState, ahead: number, side = 0): void => {
  u.pos = { x: 64 + side, y: 30, z: 20 + ahead };
};
/** Runs input steps as the game does: the returned change goes onto the aim. */
const run = (steps: number, steer = NONE, range = RANGE, settle = false): void => {
  for (let i = 0; i < steps; i++) {
    const d = lock.step('turn', grid, engine.units, me, range, steer, DT, settle);
    me.aimYaw += d.yaw;
    me.aimPitch += d.pitch;
  }
};
const aimedAt = (): string | null =>
  gunHit(grid, engine.units, me, { yaw: me.aimYaw, pitch: me.aimPitch }, 200).unit?.id ?? null;

beforeAll(() => {
  grid = new VoxelGrid();
  for (let x = 20; x < 108; x++) {
    for (let z = 20; z < 108; z++) for (let y = 0; y < 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
  }
  const config: MatchConfig = {
    seed: 'gun-lock-test',
    preset: 'canyon_mesa',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 8,
    suddenDeathOneHp: false,
    crateIntervalTurns: 3,
    teams: [
      { name: 'Red', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'poland'] },
      { name: 'Blue', color: '#3a86ff', isCpu: false, cpuDifficulty: 'normal', nations: ['usa', 'usa'] },
    ],
  };
  engine = new MatchEngine(config, grid);
  [me, mate] = engine.units.filter((u) => u.teamIndex === 0);
  [foe, foe2] = engine.units.filter((u) => u.teamIndex === 1);
});

beforeEach(() => {
  place(me, 0);
  me.aimYaw = 0;
  me.aimPitch = 0;
  place(foe, 15);
  mate.pos = { x: 10, y: 30, z: 100 };
  foe2.pos = { x: 12, y: 30, z: 100 };
  lock = new GunLock();
});

describe('GunLock', () => {
  it('in a scope it catches less far out and lets go after as much less steering', () => {
    const step = (yaw: number) => lock.step('turn', grid, engine.units, me, RANGE, { yaw, pitch: 0 }, DT, false, 1 / 8);
    const edge = Math.asin(foe.capsuleRadius / 15);
    me.aimYaw = edge + 0.03; // well inside the plain catch zone
    step(0);
    expect(lock.targetId).toBeNull();
    me.aimYaw = edge + 0.003;
    step(0);
    expect(lock.targetId).toBe(foe.id);
    me.aimYaw = 0;
    lock.reset();
    step(0);
    step((edge + 0.052 / 8) * 1.3 + 0.001);
    expect(lock.targetId).toBeNull();
  });

  it('snaps onto an enemy near the aim, over a few steps, and settles', () => {
    me.aimYaw = 0.09;
    run(1);
    expect(lock.targetId).toBe(foe.id);
    expect(me.aimYaw).toBeGreaterThan(0);
    run(15);
    expect(me.aimYaw).toBeCloseTo(0, 3);
    expect(lock.step('turn', grid, engine.units, me, RANGE, NONE, DT, false)).toEqual(NONE);
  });

  it('finishes the snap at once when the shot goes off', () => {
    me.aimYaw = 0.09;
    run(1, NONE, RANGE, true);
    expect(aimedAt()).toBe(foe.id);
    expect(me.aimYaw).toBeCloseTo(0, 6);
  });

  it('leaves an aim that is not near an enemy alone', () => {
    me.aimYaw = 0.3;
    run(10);
    expect(lock.targetId).toBeNull();
    expect(me.aimYaw).toBe(0.3);
  });

  it.each([
    ['shotgun', 20],
    ['smg', 30],
    ['sniper', 60],
  ] as const)('%s locks within %i blocks and no further', (gun, blocks) => {
    expect(GUNS[gun].lockRange).toBe(blocks);
    place(foe, blocks - 0.5);
    run(1, NONE, GUNS[gun].lockRange);
    expect(lock.targetId).toBe(foe.id);
    place(foe, blocks + 0.5);
    run(1, NONE, GUNS[gun].lockRange);
    expect(lock.targetId).toBeNull();
  });

  it('follows when the enemy or the shooter moves', () => {
    run(5);
    for (let i = 0; i < 60; i++) {
      foe.pos.x += 0.1;
      me.pos.x -= 0.05;
      run(1);
    }
    expect(lock.targetId).toBe(foe.id);
    expect(aimedAt()).toBe(foe.id);
  });

  it('steering away breaks it, and it does not catch again by itself', () => {
    run(5);
    run(12, { yaw: 0.02, pitch: 0 });
    expect(lock.targetId).toBeNull();
    expect(me.aimYaw).toBeCloseTo(0.24, 1);
    run(30);
    expect(lock.targetId).toBeNull();
  });

  it('a small nudge does not break it', () => {
    run(5);
    for (let i = 0; i < 20; i++) {
      run(1, { yaw: 0.02, pitch: 0 });
      run(30);
    }
    expect(lock.targetId).toBe(foe.id);
    expect(me.aimYaw).toBeCloseTo(0, 2);
  });

  it('swinging past an enemy comes out where it would have without the lock', () => {
    me.aimYaw = -0.5;
    run(50, { yaw: 0.02, pitch: 0 });
    expect(lock.targetId).toBeNull();
    expect(me.aimYaw).toBeCloseTo(0.5, 6);
  });

  it('needs a clear line, but the top of a ball over a ridge is enough', () => {
    const wall = (top: number): void => {
      for (let x = 50; x < 80; x++) for (let y = 14; y < top; y++) grid.set(x, y, 28, VoxelMaterial.ROCK);
    };
    wall(30);
    run(5);
    expect(lock.targetId).toBe(foe.id);
    wall(36);
    run(1);
    expect(lock.targetId).toBeNull();
    for (let x = 50; x < 80; x++) for (let y = 14; y < 36; y++) grid.set(x, y, 28, VoxelMaterial.AIR);
  });

  it('never locks a teammate, or an enemy behind one', () => {
    place(mate, 8);
    run(5);
    expect(lock.targetId).toBeNull();
    place(foe, 100);
    run(5);
    expect(lock.targetId).toBeNull();
  });

  it('takes the enemy closest to the aim', () => {
    place(foe2, 15, 2.2);
    me.aimYaw = 0.13;
    run(5);
    expect(lock.targetId).toBe(foe2.id);
  });

  it('lets go of a dead enemy and at a new turn', () => {
    run(5);
    foe.alive = false;
    run(1);
    expect(lock.targetId).toBeNull();
    foe.alive = true;
    run(5);
    me.aimYaw = 1;
    lock.step('next turn', grid, engine.units, me, RANGE, NONE, DT, false);
    expect(lock.targetId).toBeNull();
  });

  it('holds the submachine gun level through a burst, only while locked', () => {
    const burst = (locked: boolean): number => {
      engine.phase = 'ACTING';
      engine.activeUnitId = me.id;
      engine.activeTeamIndex = me.teamIndex;
      engine.selectedWeapon = 'smg';
      engine.teams[me.teamIndex].ammo.smg = 1;
      place(foe, 100); // nothing to hit: only the recoil moves the aim
      me.pos.y = 14 + UNIT_COLLISION_RADIUS;
      me.vel = { x: 0, y: 0, z: 0 };
      me.aimPitch = 0;
      lock.targetId = locked ? foe.id : null;
      let steps = 0;
      const input = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
      engine.step({ ...input, fireHeld: true }, DT);
      expect(engine.activeTool?.kind).toBe('smg');
      let climbed = 0;
      let rounds = 0;
      while (engine.activeTool?.kind === 'smg' && steps++ < 200) {
        climbed = me.aimPitch;
        rounds = engine.activeTool.shotsFired;
        engine.step({ ...input, aimDeltaPitch: lock.steady(engine.activeTool.shotsFired) }, DT);
      }
      expect(rounds).toBeGreaterThanOrEqual(9);
      return climbed;
    };
    expect(burst(true)).toBeLessThan(0.02);
    lock.reset();
    engine.activeTool = null;
    expect(burst(false)).toBeGreaterThan(0.1);
  });
});
