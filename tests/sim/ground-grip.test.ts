import { describe, expect, it } from 'vitest';
import { FIXED_DT, getBoardPreset, UNIT_COLLISION_RADIUS, VoxelMaterial, type BiomeId, type PlayerInput, type UnitState } from '../../src/sim/game/Types';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { applyExplosion } from '../../src/sim/physics/Explosion';
import { applyKnockback, MOVE_SPEED, stepUnitMovement } from '../../src/sim/physics/PhysicsStepper';
import { generateFortArena } from '../../src/sim/voxel/FortMapGenerator';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { generateStrip } from '../../src/sim/voxel/StripGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const R = UNIT_COLLISION_RADIUS;
const { GRASS, SAND, ICE, OIL } = VoxelMaterial;
const STILL = { x: 0, z: 0 };
const RIGHT = { x: 1, z: 0 };
const LEFT = { x: -1, z: 0 };

/** Ground whose column x is `mat(x)` from y = 0 up to `top(x)`. */
function ground(mat: (x: number) => VoxelMaterial, strip = false, top: (x: number) => number = () => 9): VoxelGrid {
  const grid = strip ? new VoxelGrid(160, 40, 8, { strip: true }) : new VoxelGrid(160, 40, 14);
  for (let x = 0; x < grid.sizeX; x++) {
    for (let z = 0; z < (strip ? 1 : grid.sizeZ); z++) {
      for (let y = 0; y <= top(x); y++) grid.set(x, y, z, mat(x));
    }
  }
  return grid;
}
const flat = (mat: VoxelMaterial, strip = false) => ground(() => mat, strip);

/** A ball standing on column `x`, moving right at `speed`. */
function ballAt(grid: VoxelGrid, x: number, speed = 0): UnitState {
  const z = grid.strip ? grid.planeZ : 7.5;
  const y = grid.floorBelow(x, grid.sizeY - 1, z) + 1 + R;
  return {
    id: 'u1', teamIndex: 1, nationId: 'poland', name: 'Poland', hp: 100, maxHp: 100, alive: true,
    poisoned: false, frozen: false, pos: { x, y, z }, vel: { x: speed, y: 0, z: 0 }, yaw: 0, aimYaw: 0,
    aimPitch: 0, grounded: true, settled: false, sleepTimer: 0, fallStartY: y, eyeState: 'idle', hurtTimer: 0,
    capsuleRadius: 1.2, capsuleHeight: 2.4,
  };
}

const step = (grid: VoxelGrid, u: UnitState, move = STILL) => stepUnitMovement(grid, u, move, false, 0, FIXED_DT);

/** Steps `u` until it settles: blocks moved along x, and the seconds it took. */
function settle(grid: VoxelGrid, u: UnitState): { blocks: number; seconds: number } {
  const x0 = u.pos.x;
  let ticks = 0;
  while (!u.settled && u.alive && ticks * FIXED_DT < 20) {
    step(grid, u);
    ticks++;
  }
  expect(u.settled && u.alive).toBe(true);
  return { blocks: u.pos.x - x0, seconds: ticks * FIXED_DT };
}

function secondsTo90(mat: VoxelMaterial): number {
  const grid = flat(mat);
  const u = ballAt(grid, 20.5);
  let ticks = 0;
  while (u.vel.x < 0.9 * MOVE_SPEED && ticks < 600) {
    step(grid, u, RIGHT);
    ticks++;
  }
  return ticks * FIXED_DT;
}

const between = (v: number, lo: number, hi: number) => {
  expect(v).toBeGreaterThan(lo);
  expect(v).toBeLessThan(hi);
};

describe('walking', () => {
  it('is three quarters as fast on sand, and as fast as ever on grass', () => {
    for (const [mat, speed] of [[SAND, 7.125], [GRASS, 9.5]] as const) {
      const grid = flat(mat);
      const u = ballAt(grid, 20.5);
      for (let i = 0; i < 60; i++) step(grid, u, RIGHT);
      expect(u.vel.x).toBeCloseTo(speed, 1);
    }
  });

  it('is slow to get going on ice, and slower on oil', () => {
    between(secondsTo90(GRASS), 0.05, 0.2);
    between(secondsTo90(ICE), 0.4, 0.5);
    between(secondsTo90(OIL), 0.7, 0.8);
  });

  it('slides on after letting go, and still settles soon enough for the turn to end', () => {
    for (const [mat, lo, hi] of [[SAND, 0.3, 0.8], [GRASS, 0.5, 0.8], [ICE, 2.8, 3.4], [OIL, 5.6, 6.8]] as const) {
      const grid = flat(mat);
      const { blocks, seconds } = settle(grid, ballAt(grid, 20.5, MOVE_SPEED));
      between(blocks, lo, hi);
      expect(seconds).toBeLessThan(3);
    }
  });

  it('on ice, pressing back stops sooner than letting go, but not at once', () => {
    const grid = flat(ICE);
    const u = ballAt(grid, 20.5, MOVE_SPEED);
    while (u.vel.x > 0) step(grid, u, LEFT);
    const letGo = settle(grid, ballAt(grid, 20.5, MOVE_SPEED)).blocks;
    between(u.pos.x - 20.5, 1.5, letGo - 0.3);
  });

  it('grips again as soon as the ball slides off the ice onto grass', () => {
    const grid = ground((x) => (x < 22 ? ICE : GRASS));
    between(settle(grid, ballAt(grid, 20.5, MOVE_SPEED)).blocks, 1.5, 2.4);
  });

  it('a ball at the lip of a cliff ignores the ground far below', () => {
    const overSand = ground((x) => (x < 30 ? GRASS : SAND), false, (x) => (x < 30 ? 9 : 2));
    const u = ballAt(overSand, 29.5);
    u.pos.x = 30.05; // its centre is past the lip, its edge still rests on it
    step(overSand, u, RIGHT);
    const onGrass = ballAt(flat(GRASS), 29.5);
    step(flat(GRASS), onGrass, RIGHT);
    expect(u.vel.x).toBeCloseTo(onGrass.vel.x, 6);
  });

  it.each([
    ['ice', ICE, false], ['ice', ICE, true], ['oil', OIL, false], ['oil', OIL, true],
  ] as const)('on %s (block %i, Side View %s) a ball that lets go just before a cliff slides over it', (_name, mat, strip) => {
    const grid = ground((x) => (x < 30 ? mat : GRASS), strip, (x) => (x < 30 ? 9 : 2));
    const u = ballAt(grid, 28.5, MOVE_SPEED);
    settle(grid, u);
    expect(u.pos.y).toBeLessThan(5);
  });

  it('a ball standing on an ice slope stays put', () => {
    const grid = ground(() => ICE, false, (x) => Math.max(2, 30 - Math.floor(x / 2)));
    const u = ballAt(grid, 20.5);
    for (let i = 0; i < 60; i++) step(grid, u);
    const x0 = u.pos.x;
    for (let i = 0; i < 300; i++) step(grid, u);
    expect(u.pos.x).toBeCloseTo(x0, 3);
  });
});

describe('a knocked ball', () => {
  const knocked = (mat: VoxelMaterial, strip: boolean) => {
    const grid = flat(mat, strip);
    const u = ballAt(grid, 20.5);
    applyKnockback(u, { x: 14, y: 0, z: 0 });
    return settle(grid, u).blocks;
  };

  it.each([
    [false, SAND, 1, 2], [false, ICE, 6.5, 8.5], [false, OIL, 15, 19],
    [true, SAND, 3.5, 5], [true, ICE, 12.5, 15.5], [true, OIL, 25, 30],
  ] as const)('Side View %s: a knock of 14 on block %i carries it %d to %d blocks', (strip, mat, lo, hi) => {
    between(knocked(mat, strip), lo, hi);
  });

  it.each([false, true])('Side View %s: a rocket throws it furthest on oil, then ice, grass and sand', (strip) => {
    const thrown = (mat: VoxelMaterial) => {
      const grid = flat(mat, strip);
      const u = ballAt(grid, 20.5);
      const { blastRadius, maxDamage, knockbackStrength } = WEAPONS.bazooka;
      applyExplosion(grid, [u], { x: u.pos.x - 2.2, y: u.pos.y - R, z: u.pos.z }, blastRadius, maxDamage, knockbackStrength);
      return settle(grid, u).blocks;
    };
    const [sand, grass, ice, oil] = [SAND, GRASS, ICE, OIL].map(thrown);
    expect(grass).toBeGreaterThan(sand);
    expect(ice).toBeGreaterThan(grass + 2);
    expect(oil).toBeGreaterThan(ice + 4);
  });
});

describe('a knocked ball on a slope', () => {
  it.each([['ice', ICE, 2], ['oil', OIL, 4]] as const)('%s (block %i) carries it to the bottom of a 1-in-%i slope', (_name, mat, run) => {
    const grid = ground(() => mat, false, (x) => Math.max(9, 29 - Math.floor(Math.max(0, x - 20) / run)));
    const u = ballAt(grid, 22.5);
    applyKnockback(u, { x: 6, y: 0, z: 0 });
    settle(grid, u);
    expect(u.pos.y).toBeLessThan(11);
  });
});

describe('the end of a turn on oil', () => {
  it('waits for a ball that is still sliding, so what the slide leads to counts in this turn', () => {
    const grid = new VoxelGrid();
    for (let x = 0; x < grid.sizeX; x++) for (let z = 0; z < grid.sizeZ; z++) for (let y = 0; y <= 16; y++) grid.set(x, y, z, OIL);
    const team = (name: string, color: string) => ({ name, color, isCpu: false, cpuDifficulty: 'normal' as const, nations: ['poland', 'usa'] });
    const engine = new MatchEngine({
      seed: 'slide', preset: 'shattered_archipelago', biome: 'temperate', turnSeconds: 15, suddenDeathRound: 0,
      suddenDeathOneHp: false, crateIntervalTurns: 0, teams: [team('Red', '#e63946'), team('Blue', '#3a86ff')],
    }, grid);
    const idle: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
    for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) engine.step(idle, FIXED_DT);
    const active = engine.getActiveUnit()!;
    engine.units.forEach((u, i) => {
      u.pos = { x: u === active ? 30.5 : 90.5, y: 17 + R, z: 20.5 + 12 * i };
      u.vel = { x: 0, y: 0, z: 0 };
      u.fallStartY = u.pos.y;
    });
    while (engine.phase === 'ACTING') engine.step(engine.turnTimer < 1.5 ? { ...idle, moveX: 1 } : idle, FIXED_DT);
    expect(Math.hypot(active.vel.x, active.vel.z)).toBeGreaterThan(5);
    for (let i = 0; i < 300 && engine.phase !== 'TURN_END'; i++) engine.step(idle, FIXED_DT);
    expect(engine.phase).toBe('TURN_END');
    expect(active.settled).toBe(true);
  });
});

describe('ice and oil on generated maps', () => {
  const small = getBoardPreset(undefined, 'small');
  const side = getBoardPreset('side', 'small');
  const maps: Record<string, (biome: BiomeId) => VoxelGrid> = {
    '3D island': (biome) => {
      const grid = new VoxelGrid(small.sizeX, small.sizeY, small.sizeZ);
      generateIsland(grid, { seed: 'grip', preset: 'peninsula_bay', biome, waterLevel: small.initialWaterLevel });
      return grid;
    },
    Forts: (biome) => generateFortArena('grip', 'twin_citadels', biome, 'small', 2).grid,
    'Side View': (biome) => {
      const grid = new VoxelGrid(side.sizeX, side.sizeY, side.sizeZ, { strip: true });
      generateStrip(grid, { seed: 'grip', style: 'spires', biome, waterLevel: side.initialWaterLevel });
      return grid;
    },
  };

  it.each(Object.keys(maps))('%s: ice on alpine, oil on desert and volcanic, one block deep, none on temperate', (kind) => {
    const expected = { temperate: [false, false], alpine: [true, false], desert: [false, true], volcanic: [false, true] };
    for (const [biome, has] of Object.entries(expected)) {
      const grid = maps[kind](biome as BiomeId);
      const data = grid.rawData();
      expect([data.includes(ICE), data.includes(OIL)], biome).toEqual(has);
      const layer = grid.sizeX * grid.sizeZ;
      const stacked = data.some((m, i) => (m === ICE || m === OIL) && data[i - layer] === m);
      expect(stacked, biome).toBe(false);
    }
  });

  it('ice takes a modest share of the snow', () => {
    const data = maps['3D island']('alpine').rawData();
    let ice = 0;
    let snow = 0;
    for (const m of data) {
      if (m === ICE) ice++;
      if (m === VoxelMaterial.SNOW) snow++;
    }
    between(ice / (ice + snow), 0.08, 0.28);
  });
});
