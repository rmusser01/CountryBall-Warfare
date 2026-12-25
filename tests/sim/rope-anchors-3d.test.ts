import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { MAP_SIZE_PRESETS, VoxelMaterial, type IslandPreset, type MapSizeId, type MatchConfig, type TeamConfig } from '../../src/sim/game/Types';
import { ROPE_REACH } from '../../src/sim/physics/RopePhysics';
import { raycastVoxels } from '../../src/sim/physics/VoxelRaycast';
import { generateFortArena } from '../../src/sim/voxel/FortMapGenerator';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { createRng } from '../../src/sim/voxel/Prng';
import { addRopeAnchors3D } from '../../src/sim/voxel/RopeAnchors';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const sha = (g: VoxelGrid) => createHash('sha1').update(g.rawData()).digest('hex');

function island(preset: IslandPreset, size: MapSizeId, seed: string, ropeAnchors?: boolean) {
  const p = MAP_SIZE_PRESETS[size];
  const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
  generateIsland(grid, { seed, preset, biome: 'temperate', waterLevel: p.initialWaterLevel, ropeAnchors });
  return { grid, waterLevel: p.initialWaterLevel };
}

/** Any aim at least 30° up, every 5°, that sticks to something at least 3 blocks away. */
function hasHold(grid: VoxelGrid, x: number, y: number, z: number): boolean {
  const from = { x: x + 0.5, y: y + 0.9, z: z + 0.5 };
  for (let pitch = 90; pitch >= 30; pitch -= 5) {
    const up = Math.sin((pitch * Math.PI) / 180);
    const out = Math.cos((pitch * Math.PI) / 180);
    for (let yaw = 0; yaw < 360; yaw += 5) {
      const dir = { x: Math.sin((yaw * Math.PI) / 180) * out, y: up, z: Math.cos((yaw * Math.PI) / 180) * out };
      const ray = raycastVoxels(grid, from, dir, ROPE_REACH);
      if (ray.hit && ray.distance >= 3) return true;
    }
  }
  return false;
}

/** Every third dry column top that is not a structure's and has room for a rock above. */
function walkable(grid: VoxelGrid, waterLevel: number): { x: number; y: number; z: number }[] {
  const out: { x: number; y: number; z: number }[] = [];
  for (let z = 0; z < grid.sizeZ; z += 3)
    for (let x = 0; x < grid.sizeX; x += 3) {
      const top = grid.getSurfaceY(x, z);
      if (top >= waterLevel && top + 1 < grid.sizeY - 20 && !grid.structureColumns?.[z * grid.sizeX + x])
        out.push({ x, y: top + 1, z });
    }
  return out;
}

const stranded = (grid: VoxelGrid, waterLevel: number) =>
  walkable(grid, waterLevel).filter((s) => !hasHold(grid, s.x, s.y, s.z));

const team = (name: string): TeamConfig => ({
  name,
  color: '#f00',
  isCpu: false,
  cpuDifficulty: 'normal',
  nations: ['usa', 'uk'],
});

const config = (over: Partial<MatchConfig> = {}): MatchConfig => ({
  seed: 'ropes-3d',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  mapSize: 'small',
  turnSeconds: 45,
  suddenDeathRound: 0,
  suddenDeathOneHp: false,
  crateIntervalTurns: 0,
  teams: [team('A'), team('B')],
  ...over,
});

const MAPS: [IslandPreset, MapSizeId, string][] = [
  ['shattered_archipelago', 'small', 'a'],
  ['alpine_ridge', 'medium', 'b'],
];

describe('Rope Anchors on 3D maps', () => {
  it('leaves maps as they were with the setting off', () => {
    for (const off of [undefined, false]) {
      expect(sha(island('shattered_archipelago', 'small', 'a', off).grid)).toBe('9640c19c6e5cfbe2629fe09d8a11dc7b7f6a6463');
      expect(sha(island('alpine_ridge', 'medium', 'b', off).grid)).toBe('41d8c2ea47c155a31d4157993c94a79b86a6ec08');
      expect(sha(generateFortArena('a', 'twin_citadels', 'temperate', 'small', 2, off).grid)).toBe(
        '1a2693b02724a170b444c7679f4c0ee9ccfcfc2f',
      );
    }
  });

  it('leaves no walkable ground without a hold', () => {
    for (const [preset, size, seed] of MAPS) {
      const before = island(preset, size, seed);
      expect(stranded(before.grid, before.waterLevel).length).toBeGreaterThan(0); // or this proves nothing
      const after = island(preset, size, seed, true);
      expect(stranded(after.grid, after.waterLevel)).toEqual([]);
    }
  }, 120_000);

  it('only adds rock: the terrain and structures stay', () => {
    const off = island('shattered_archipelago', 'small', 'a').grid.rawData();
    const on = island('shattered_archipelago', 'small', 'a', true).grid.rawData();
    let added = 0;
    for (let i = 0; i < off.length; i++) {
      if (on[i] === off[i]) continue;
      expect(off[i]).toBe(0);
      added++;
    }
    expect(added).toBeGreaterThan(0);
  });

  it('never stands a ball or a crate on an added rock', () => {
    const off = island('shattered_archipelago', 'small', 'a').grid;
    const { grid, waterLevel } = island('shattered_archipelago', 'small', 'a', true);
    const spots = findSpawnPoints(grid, 200, waterLevel, () => 0.5);
    expect(spots.length).toBeGreaterThan(50);
    for (const s of spots) expect(off.isSolid(s.x, s.y - 1, s.z)).toBe(true);
    const engine = new MatchEngine(config({ seed: 'a', ropeAnchors: true }));
    for (const u of engine.units) expect(off.isSolid(u.pos.x, Math.floor(u.pos.y) - 1, u.pos.z)).toBe(true);
  });

  it('keeps a mirrored forts arena mirrored, and its slots and spawns untouched', () => {
    const off = generateFortArena('a', 'twin_citadels', 'temperate', 'small', 2);
    const on = generateFortArena('a', 'twin_citadels', 'temperate', 'small', 2, true);
    expect(sha(on.grid)).not.toBe(sha(off.grid));
    expect(on.teamSpawnAnchors).toEqual(off.teamSpawnAnchors);
    expect(stranded(on.grid, on.waterLevel)).toEqual([]);
    const { sizeX, sizeY, sizeZ } = on.grid;
    const added = (x: number, y: number, z: number) => on.grid.isSolid(x, y, z) && !off.grid.isSolid(x, y, z);
    for (let z = 0; z < sizeZ; z++)
      for (let y = 0; y < sizeY; y++)
        for (let x = 0; x < sizeX / 2; x++) if (added(x, y, z)) expect(added(sizeX - 1 - x, y, z)).toBe(true);
  }, 120_000);

  it('is what a match with the setting on is played on, island or forts', () => {
    const classic = new MatchEngine(config({ seed: 'a', ropeAnchors: true }));
    expect(sha(classic.grid)).toBe(sha(island('shattered_archipelago', 'small', 'a', true).grid));
    const forts = config({ seed: 'a', gameMode: 'forts', fortTemplate: 'twin_citadels' });
    expect(sha(new MatchEngine({ ...forts, ropeAnchors: true }).grid)).not.toBe(sha(new MatchEngine(forts).grid));
  });
});

describe('a rock across the middle of a mirrored arena', () => {
  it('is still its own mirror image, and marked, when only a narrow spot is free', () => {
    const grid = new VoxelGrid(64, 40, 48);
    for (let z = 0; z < 48; z++) for (let x = 0; x < 64; x++) grid.set(x, 8, z, VoxelMaterial.ROCK);
    // nothing may hang anywhere but over a 6 x 5 patch astride the middle
    addRopeAnchors3D(grid, createRng('narrow'), {
      waterLevel: 6,
      mirrorX: true,
      keepClear: (x, z) => x < 29 || x > 34 || z < 20 || z > 24,
    });
    for (let z = 0; z < 48; z++)
      for (let y = 9; y < 40; y++)
        for (let x = 0; x < 64; x++) {
          if (!grid.isSolid(x, y, z)) continue;
          expect(grid.isSolid(63 - x, y, z)).toBe(true);
          expect(grid.structureColumns![z * 64 + x]).toBe(1);
        }
  });
});

