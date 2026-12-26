import { describe, it, expect } from 'vitest';
import { CpuPlanner, groundYAt, isStepDirectionSafe } from '../../src/sim/ai/CpuPlanner';
import type { MatchEngine } from '../../src/sim/game/MatchEngine';
import { FIXED_DT, UNIT_COLLISION_RADIUS, VoxelMaterial, type UnitState } from '../../src/sim/game/Types';
import { MOVE_SPEED, stepUnitMovement } from '../../src/sim/physics/PhysicsStepper';
import { createRng } from '../../src/sim/voxel/Prng';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

describe('CPU ground in 3D', () => {
  const grid = new VoxelGrid(64, 40, 64);
  grid.rawData().fill(VoxelMaterial.ROCK, 0, 64 * 64 * 11);
  grid.set(10, 20, 10, VoxelMaterial.STEEL); // overhead slab
  for (let y = 11; y <= 14; y++) grid.set(30, y, 30, VoxelMaterial.ROCK); // a wall
  const engine = { grid } as MatchEngine;

  it('under a floating slab is the ground, not the slab', () => {
    expect(groundYAt(engine, 10.5, 10.5, 12)).toBe(10);
  });

  it('on the slab is the slab', () => {
    expect(groundYAt(engine, 10.5, 10.5, 21)).toBe(20);
  });

  it('inside a wall is the top of the wall', () => {
    expect(groundYAt(engine, 30.5, 30.5, 12)).toBe(14);
  });
});

describe('CPU walking towards the sea', () => {
  const WATER = 6;
  /** Ground of `mat(x)` up to y = 9 for x < shore, then sea bed. */
  const coast = (shore: number, mat: (x: number) => VoxelMaterial) => {
    const grid = new VoxelGrid(64, 40, 16);
    for (let x = 0; x < 64; x++) {
      for (let z = 0; z < 16; z++) {
        for (let y = 0; y <= (x < shore ? 9 : 2); y++) grid.set(x, y, z, mat(x));
      }
    }
    return { grid, waterLevel: WATER, mines: [] } as unknown as MatchEngine;
  };
  const at = (x: number) => ({ x, y: 10 + UNIT_COLLISION_RADIUS, z: 8 });
  const running = { x: MOVE_SPEED, y: 0, z: 0 };

  it('at full speed on ice it looks as far ahead as it would slide; on rock, no further than before', () => {
    const safe = (mat: VoxelMaterial, away: number, vel = running) =>
      isStepDirectionSafe(coast(20 + away, () => mat), at(20), 1, 0, true, vel);
    expect(safe(VoxelMaterial.ICE, 4)).toBe(false);
    expect(safe(VoxelMaterial.ICE, 8)).toBe(true);
    expect(safe(VoxelMaterial.ICE, 4, { x: 0, y: 0, z: 0 })).toBe(true);
    expect(safe(VoxelMaterial.OIL, 7)).toBe(false);
    expect(safe(VoxelMaterial.ROCK, 4)).toBe(true);
    expect(safe(VoxelMaterial.ROCK, 2)).toBe(false);
  });

  it.each([
    ['ice', VoxelMaterial.ICE, 3],
    ['oil', VoxelMaterial.OIL, 3],
    ['oil', VoxelMaterial.OIL, 12],
  ])('running over snow onto %s with the sea behind it, it stops on land', (_name, mat, width) => {
    const engine = coast(20 + width, (x) => (x < 20 ? VoxelMaterial.SNOW : mat));
    const u = {
      id: 'u1', alive: true, hp: 100, maxHp: 100, pos: at(8), vel: { x: 0, y: 0, z: 0 }, grounded: true,
      settled: false, sleepTimer: 0, fallStartY: at(8).y, moveState: 'normal',
    } as unknown as UnitState;
    for (let i = 0; i < 400; i++) {
      const go = isStepDirectionSafe(engine, u.pos, 1, 0, true, u.vel);
      stepUnitMovement(engine.grid, u, { x: go ? 1 : 0, z: 0 }, false, WATER, FIXED_DT);
    }
    expect(u.alive).toBe(true);
    expect(u.pos.x).toBeLessThan(20 + width);
  });
});

describe('CPU running from dynamite on a small island', () => {
  it.each([
    ['ice', VoxelMaterial.ICE, 'steps'], ['ice', VoxelMaterial.ICE, 'cliff'],
    ['oil', VoxelMaterial.OIL, 'steps'], ['oil', VoxelMaterial.OIL, 'cliff'],
  ] as const)('of %s (block %i) with a coast of %s, it never slides into the sea', (_name, mat, coast) => {
    const rng = createRng('retreat');
    const angle = () => rng() * Math.PI * 2;
    let drowned = 0;
    for (let k = 0; k < 100; k++) {
      const grid = new VoxelGrid(64, 24, 64);
      const [a1, a2, a3, r0] = [angle(), angle(), angle(), 7 + rng() * 8];
      for (let x = 0; x < 64; x++) {
        for (let z = 0; z < 64; z++) {
          const [dx, dz] = [x - 31.5, z - 31.5];
          const th = Math.atan2(dz, dx);
          const r = Math.max(3.5, r0 * (1 + 0.35 * Math.sin(2 * th + a1) + 0.25 * Math.sin(3 * th + a2) + 0.2 * Math.sin(5 * th + a3)));
          const out = Math.max(0, Math.ceil(Math.hypot(dx, dz) - r));
          const top = coast === 'cliff' ? (out > 0 ? 2 : 9) : Math.max(2, 9 - out);
          for (let y = 0; y <= top; y++) grid.set(x, y, z, mat);
        }
      }
      const y = 10 + UNIT_COLLISION_RADIUS;
      const u = {
        id: 'u1', teamIndex: 0, alive: true, hp: 100, maxHp: 100, pos: { x: 32.5, y, z: 32.5 }, vel: { x: 0, y: 0, z: 0 },
        grounded: true, settled: false, sleepTimer: 0, fallStartY: y, moveState: 'normal',
      } as unknown as UnitState;
      const from = angle();
      const bomb = { id: 'p', blastRadius: 6.5, pos: { x: 32.5 - Math.cos(from) * 1.5, y, z: 32.5 - Math.sin(from) * 1.5 } };
      const engine = {
        grid, waterLevel: 6, mines: [], projectiles: [bomb], units: [u], crates: [], fog: { enabled: false },
        phase: 'RETREAT', activeTool: null, activeTeamIndex: 0, getActiveUnit: () => u,
      } as unknown as MatchEngine;
      const planner = new CpuPlanner();
      for (let i = 0; i < 400 && u.alive; i++) {
        const go = i < 300 ? planner.tick(engine) : { moveX: 0, moveZ: 0 };
        stepUnitMovement(grid, u, { x: go.moveX, z: go.moveZ }, false, 6, FIXED_DT);
      }
      if (!u.alive) drowned++;
    }
    expect(drowned).toBe(0);
  });
});
