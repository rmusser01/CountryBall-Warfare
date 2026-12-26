import { describe, it, expect } from 'vitest';
import {
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type FortBuildingKind,
  type MatchConfig,
  type PlayerInput,
  type WeaponId,
} from '../../src/sim/game/Types';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import type { FortSystem } from '../../src/sim/game/FortSystem';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { applyExplosion } from '../../src/sim/physics/Explosion';

const M = VoxelMaterial;
const AT = { x: 30.5, y: 20.5 };

/** A solid block of one material, deep and wide enough for the biggest crater here. */
function solid(mat: VoxelMaterial, strip = false): VoxelGrid {
  const grid = new VoxelGrid(61, 41, strip ? 8 : 61, { strip });
  for (let y = 0; y < 41; y++) for (let z = 0; z < (strip ? 1 : 61); z++) for (let x = 0; x < 61; x++) grid.set(x, y, z, mat);
  return grid;
}
const centre = (strip: boolean) => ({ ...AT, z: strip ? 4 : 30.5 });
/** Blocks whose middle lies within `r` of the crater's middle: what a crater of that reach removes. */
const within = (r: number, strip: boolean) => {
  let n = 0;
  for (let y = -20; y <= 20; y++) for (let x = -20; x <= 20; x++) {
    if (strip) n += Math.hypot(x, y) <= r ? 1 : 0;
    else for (let z = -20; z <= 20; z++) n += Math.hypot(x, y, z) <= r ? 1 : 0;
  }
  return n;
};
const holes = (grid: VoxelGrid, strip: boolean) => {
  let n = 0;
  for (let y = 0; y < grid.sizeY; y++) for (let z = 0; z < (strip ? 1 : grid.sizeZ); z++) for (let x = 0; x < grid.sizeX; x++) if (!grid.isSolid(x, y, z)) n++;
  return n;
};

const REACH: Array<[string, VoxelMaterial, number]> = [
  ['glass', M.GLASS, 1 / 0.75],
  ['sand', M.SAND, 1 / 0.85],
  ['snow', M.SNOW, 1 / 0.85],
  ['grass', M.GRASS, 1],
  ['dirt', M.DIRT, 1],
  ['wood', M.WOOD, 1],
  ['ice', M.ICE, 1],
  ['oil', M.OIL, 1],
  ['charred', M.CHARRED, 1],
  ['rock', M.ROCK, 1 / 1.3],
  ['brick', M.BRICK, 1 / 1.3],
  ['concrete', M.CONCRETE, 1 / 1.6],
  ['steel', M.STEEL, 1 / 2],
];

describe('toughness: each block has its own crater size', () => {
  for (const strip of [false, true]) {
    for (const [name, mat, reach] of REACH) {
      it(`${name}, ${strip ? 'Side View' : '3D'}: a blast reaches ${reach.toFixed(2)} times as far`, () => {
        for (const radius of [4.5, 10]) {
          const grid = solid(mat, strip);
          grid.carveCrater(centre(strip), radius);
          // the count over the whole grid also shows that nothing is cut off at the edges
          expect(holes(grid, strip)).toBe(within(radius * reach, strip));
        }
      });
    }
  }

  it('is wide in the soft block and narrow in the tough one where two meet', () => {
    const grid = solid(M.SAND);
    for (let y = 0; y < 41; y++) for (let z = 0; z < 61; z++) for (let x = 31; x < 61; x++) grid.set(x, y, z, M.STEEL);
    grid.carveCrater(centre(false), 4.5);
    let soft = 0;
    let tough = 0;
    for (let x = 0; x < 61; x++) if (!grid.isSolid(x, AT.y, 30)) x < 31 ? soft++ : tough++;
    expect([soft, tough]).toEqual([6, 2]);
  });

  it('tells the map view about every chunk a wide crater touched', () => {
    const grid = solid(M.GLASS);
    const before = grid.clone();
    grid.drainDirtyChunks();
    grid.carveCrater(centre(false), 10);
    const dirty = new Set(grid.drainDirtyChunks().map(({ cx, cz }) => `${cx},${cz}`));
    for (let y = 0; y < 41; y++) for (let z = 0; z < 61; z++) for (let x = 0; x < 61; x++) {
      if (grid.get(x, y, z) !== before.get(x, y, z)) {
        expect(dirty.has(`${Math.floor(x / grid.chunkSize)},${Math.floor(z / grid.chunkSize)}`)).toBe(true);
      }
    }
  });

  it('an SMG bullet does not mark steel in either view', () => {
    for (const strip of [false, true]) {
      const grid = solid(M.STEEL, strip);
      for (let x = 0; x < 61; x++) for (let z = 0; z < (strip ? 1 : 61); z++) for (let y = 20; y < 41; y++) grid.set(x, y, z, M.AIR);
      const before = holes(grid, strip);
      grid.carveCrater({ x: 30.5, y: 20, z: centre(strip).z }, 0.9);
      expect(holes(grid, strip)).toBe(before);
    }
  });

  it('digs wider, not deeper, on the second hit in the same spot', () => {
    const grid = solid(M.ROCK);
    for (let y = 21; y < 41; y++) for (let z = 0; z < 61; z++) for (let x = 0; x < 61; x++) grid.set(x, y, z, M.AIR);
    const hit = () => {
      const top = grid.floorBelow(30, 40, 30);
      grid.carveCrater({ x: 30.5, y: top + 1, z: 30.5 }, 4.5);
      return top - grid.floorBelow(30, 40, 30);
    };
    expect([hit(), hit()]).toEqual([3, 3]);
  });
});

describe('toughness: damage and throw', () => {
  it('are the same whatever the blast lands on', () => {
    const run = (mat: VoxelMaterial) => {
      const grid = solid(mat);
      for (let y = 21; y < 41; y++) for (let z = 0; z < 61; z++) for (let x = 0; x < 61; x++) grid.set(x, y, z, M.AIR);
      const unit = new MatchEngine(config()).units[0];
      unit.pos = { x: 33.5, y: 21 + UNIT_COLLISION_RADIUS, z: 30.5 };
      const { hits } = applyExplosion(grid, [unit], { x: 30.5, y: 21, z: 30.5 }, 4.5, 45, 20);
      return { hits, vel: unit.vel };
    };
    const dirt = run(M.DIRT);
    expect(dirt.hits[0].damage).toBeGreaterThan(10);
    for (const [, mat] of REACH) expect(run(mat)).toEqual(dirt);
  });
});

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const config = (more: Partial<MatchConfig> = {}): MatchConfig => ({
  seed: 'tough',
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
  ...more,
});

/** Blocks a weapon removes from a world of `mat`, fired by the ball standing on it. */
function dug(weapon: WeaponId, mat: VoxelMaterial): number {
  const grid = new VoxelGrid(128, 64, 128);
  for (let y = 0; y < 30; y++) for (let z = 8; z < 120; z++) for (let x = 8; x < 120; x++) grid.set(x, y, z, y === 0 ? M.BEDROCK : mat);
  // a roof over the ball for the punch that goes up
  for (let y = 32; y < 38; y++) for (let z = 60; z < 70; z++) for (let x = 36; x < 46; x++) grid.set(x, y, z, mat);
  const engine = new MatchEngine(config(), grid);
  while (engine.phase !== 'ACTING') engine.step(IDLE, FIXED_DT);
  const active = engine.getActiveUnit()!;
  const other = engine.units.find((u) => u !== active)!;
  active.pos = { x: 40.5, y: 30 + UNIT_COLLISION_RADIUS, z: 64.5 };
  other.pos = { x: 110.5, y: 30 + UNIT_COLLISION_RADIUS, z: 110.5 };
  engine.mines.length = 0;
  const count = () => engine.grid.rawData().reduce((n, m) => n + (m === M.AIR ? 0 : 1), 0);
  const before = count();
  engine.teams[active.teamIndex].ammo[weapon] = 1;
  engine.selectWeapon(weapon);
  active.aimYaw = Math.PI / 2;
  active.aimPitch = -0.5;
  if (weapon === 'orbital_laser' || weapon === 'obelisk' || weapon === 'bomb_500kg') expect(engine.fireSuperStrike({ x: 80.5, y: 30, z: 64.5 })).toBe(true);
  else engine.step({ ...IDLE, fireHeld: true }, FIXED_DT);
  for (let i = 0; i < 900; i++) engine.step(IDLE, FIXED_DT);
  return before - count();
}

describe('toughness: what breaks everything as usual', () => {
  for (const weapon of ['blowtorch', 'drill', 'uppercut', 'orbital_laser', 'meteor_barrage', 'bomb_500kg', 'obelisk'] as WeaponId[]) {
    it(`${weapon} removes as much rock and steel as dirt`, () => {
      const dirt = dug(weapon, M.DIRT);
      expect(dirt).toBeGreaterThan(20);
      expect(dug(weapon, M.ROCK)).toBe(dirt);
      expect(dug(weapon, M.STEEL)).toBe(dirt); // never blackens, so a second bite is no easier
    });
  }

  it('a bazooka does not', () => {
    expect(dug('bazooka', M.ROCK)).toBeLessThan(dug('bazooka', M.DIRT) * 0.7);
  });
});

describe('toughness: craters', () => {
  for (const [name, mat] of REACH) {
    it(`a ball gets out of a crater in ${name}`, () => {
      for (const strip of [false, true]) {
        const grid = strip ? new VoxelGrid(192, 64, 8, { strip }) : new VoxelGrid(96, 64, 96);
        for (let y = 0; y < 30; y++) for (let z = 0; z < (strip ? 1 : 96); z++) for (let x = 0; x < grid.sizeX; x++) grid.set(x, y, z, y === 0 ? M.BEDROCK : mat);
        const engine = new MatchEngine(config(strip ? { gameMode: 'side' } : {}), grid);
        while (engine.phase !== 'ACTING') engine.step(IDLE, FIXED_DT);
        engine.mines.length = 0;
        const active = engine.getActiveUnit()!;
        const z = strip ? 4 : 48.5;
        engine.units.find((u) => u !== active)!.pos = { x: 80.5, y: 30 + UNIT_COLLISION_RADIUS, z };
        grid.carveCrater({ x: 40.5, y: 30, z }, 4.5);
        active.pos = { x: 40.5, y: grid.floorBelow(40.5, 40, z) + 1 + UNIT_COLLISION_RADIUS, z };
        expect(active.pos.y).toBeLessThan(30);
        for (let i = 0; i < 600 && active.pos.x < 50; i++) engine.step({ ...IDLE, moveX: 1, jump: i % 40 === 0 }, FIXED_DT);
        expect([strip, active.pos.x > 49.9]).toEqual([strip, true]);
      }
    });
  }
});

describe('toughness: Forts buildings', () => {
  const WEAPONS: Array<[string, number, number]> = [['bazooka', 4.5, 45], ['mortar', 3.5, 35], ['shotgun', 1.6, 25], ['dynamite', 6.5, 70]];

  /** Hits from side `side` until the building falls. */
  function hits(kind: FortBuildingKind, [weapon, radius, damage]: (typeof WEAPONS)[number], side: number, plain: boolean): number {
    const engine = new MatchEngine(config({ gameMode: 'forts' }));
    const { grid } = engine;
    const forts = (engine as unknown as { fortSystem: FortSystem }).fortSystem;
    const slots = forts.getSnapshot().slots;
    const build = (k: Exclude<FortBuildingKind, 'keep'>) => {
      for (const { id } of slots) {
        forts.resetTurnAction();
        if (forts.getSlot(id)!.buildingId) continue;
        if (forts.buildOnSlot(id, k, 0, grid, [], engine.waterLevel, () => 0.5, engine.teams[0].ammo, 'off', false).ok) return forts.getBuilding(forts.getSlot(id)!.buildingId!)!;
      }
      throw new Error(`no room for ${k}`);
    };
    if (kind === 'wonder') for (let i = 0; i < 2; i++) build('depot');
    const b = kind === 'keep' ? forts.getKeepForTeam(0)! : build(kind);
    const { minX, maxX, minY, maxY, minZ, maxZ } = b.bounds;
    const [dx, dz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][side];
    let n = 0;
    while (forts.getBuilding(b.id)?.alive && n < 40) {
      const y = minY + (maxY - minY) * (0.3 + 0.2 * (n % 3));
      let d = 14;
      while (d > 0 && !grid.isSolid((minX + maxX) / 2 + dx * d, y, (minZ + maxZ) / 2 + dz * d)) d -= 0.25;
      const at = { x: (minX + maxX) / 2 + dx * d, y, z: (minZ + maxZ) / 2 + dz * d };
      grid.carveCrater(at, radius, (x, yy, z) => forts.isProtectedKeepVoxel(x, yy, z), plain);
      forts.onExplosion(at, radius, damage, weapon, grid);
      n++;
    }
    return n;
  }

  for (const kind of ['keep', 'watchtower', 'turret', 'depot', 'bunker', 'wonder'] as FortBuildingKind[]) {
    it(`a ${kind} falls after as many hits as when every block broke alike`, () => {
      const run = (plain: boolean) => WEAPONS.map((w) => [0, 1, 2, 3].map((side) => hits(kind, w, side, plain)));
      expect(run(false)).toEqual(run(true));
    }, 60000);
  }
});
