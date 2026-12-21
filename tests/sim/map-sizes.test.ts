import { describe, it, expect } from 'vitest';
import { FogOfWar, FOG_VISIBLE } from '../../src/sim/game/FogOfWar';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  MAP_SIZE_PRESETS,
  TEAM_COLORS,
  VoxelMaterial,
  type MapSizeId,
  type MatchConfig,
  type ProjectileState,
} from '../../src/sim/game/Types';
import { GRAVITY, isOutOfBoard, stepProjectile } from '../../src/sim/physics/PhysicsStepper';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { createRng } from '../../src/sim/voxel/Prng';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { VoxelGrid, hasRoofOverhead } from '../../src/sim/voxel/VoxelGrid';

function makeConfig(mapSize?: MapSizeId): MatchConfig {
  return {
    seed: 'scale-test-42',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize,
    turnSeconds: 45,
    suddenDeathRound: 10,
    suddenDeathOneHp: false,
    crateIntervalTurns: 2,
    fogOfWar: true,
    fogVisionRadius: 30,
    teams: [
      { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'uk'] },
      { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany', 'france'] },
    ],
  };
}

describe('Dynamic multi-size maps', () => {
  it('allocates Small, Medium, and Large VoxelGrids with accurate chunk dimensions', () => {
    for (const id of ['small', 'medium', 'large'] as const) {
      const p = MAP_SIZE_PRESETS[id];
      const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
      expect(grid.sizeX).toBe(p.sizeX);
      expect(grid.sizeY).toBe(p.sizeY);
      expect(grid.sizeZ).toBe(p.sizeZ);
      expect(grid.chunksX).toBe(p.sizeX / 16);
      expect(grid.chunksZ).toBe(p.sizeZ / 16);
      expect(grid.rawData().length).toBe(p.sizeX * p.sizeY * p.sizeZ);
      expect(grid.get(p.sizeX - 1, p.sizeY, p.sizeZ - 1)).toBe(VoxelMaterial.AIR);
      expect(grid.get(0, -1, 0)).toBe(VoxelMaterial.BEDROCK);
    }
  });

  // Retries + widened budget keep this stable under parallel full-suite load while still catching pathological slowness.
  it('generates Large 256×80×256 islands quickly with dry land and underwater borders for fjord_strait and 4-country joined mix', { retry: 2 }, () => {
    const p = MAP_SIZE_PRESETS.large;

    // 1. Procedural fjord_strait on Large 256x80x256
    const procGrid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
    const t0 = performance.now();
    generateIsland(procGrid, {
      seed: 'large-perf',
      preset: 'fjord_strait',
      biome: 'alpine',
      waterLevel: p.initialWaterLevel,
    });
    const procElapsedMs = performance.now() - t0;
    expect(procElapsedMs).toBeLessThan(1000);

    // Border must be submerged below waterLevel
    expect(procGrid.getSurfaceY(2, 128)).toBeLessThan(p.initialWaterLevel);
    expect(procGrid.getSurfaceY(253, 128)).toBeLessThan(p.initialWaterLevel);

    // Dry land spans into the far half (x >= 128) of the 256×256 map
    let hasFarDryLand = false;
    for (let z = 32; z < p.sizeZ - 32 && !hasFarDryLand; z += 4) {
      for (let x = 140; x < p.sizeX - 32; x += 4) {
        if (procGrid.getSurfaceY(x, z) > p.initialWaterLevel + 2) {
          hasFarDryLand = true;
          break;
        }
      }
    }
    expect(hasFarDryLand).toBe(true);

    // SpawnValidator finds well-spaced dry points within tactical spread cap
    const procSpawns = findSpawnPoints(procGrid, 12, p.initialWaterLevel, createRng('spawns'));
    expect(procSpawns).toHaveLength(12);
    for (const sp of procSpawns) {
      expect(sp.y).toBeGreaterThan(p.initialWaterLevel + 1);
      expect(sp.x).toBeGreaterThan(10);
      expect(sp.x).toBeLessThan(p.sizeX - 10);
    }
    for (let i = 1; i < procSpawns.length; i++) {
      const distToAnchor = Math.hypot(procSpawns[i].x - procSpawns[0].x, procSpawns[i].z - procSpawns[0].z);
      expect(distToAnchor).toBeLessThanOrEqual(165.5);
    }

    // 2. 4-country joined mix on Large 256x80x256
    const countryGrid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
    const t1 = performance.now();
    const countryRes = generateIsland(countryGrid, {
      seed: 'large-country-perf',
      preset: 'country',
      biome: 'temperate',
      waterLevel: p.initialWaterLevel,
      countryMap: {
        layout: 'joined',
        countries: ['italy', 'japan', 'uk', 'france'],
      },
    });
    const countryElapsedMs = performance.now() - t1;
    expect(countryElapsedMs).toBeLessThan(1000);
    expect(countryRes.countryOwnerMask).not.toBeNull();

    // Borders submerged & bedrock intact
    expect(countryGrid.get(2, 0, 128)).toBe(VoxelMaterial.BEDROCK);
    expect(countryGrid.getSurfaceY(2, 128)).toBeLessThan(p.initialWaterLevel);
    expect(countryGrid.getSurfaceY(253, 128)).toBeLessThan(p.initialWaterLevel);
    expect(countryGrid.getSurfaceY(128, 2)).toBeLessThan(p.initialWaterLevel);
    expect(countryGrid.getSurfaceY(128, 253)).toBeLessThan(p.initialWaterLevel);

    // Dry land & 12 valid spawns
    let hasCountryFarDryLand = false;
    for (let z = 32; z < p.sizeZ - 32 && !hasCountryFarDryLand; z += 4) {
      for (let x = 140; x < p.sizeX - 32; x += 4) {
        if (countryGrid.getSurfaceY(x, z) > p.initialWaterLevel + 2) {
          hasCountryFarDryLand = true;
          break;
        }
      }
    }
    expect(hasCountryFarDryLand).toBe(true);

    const countrySpawns = findSpawnPoints(countryGrid, 12, p.initialWaterLevel, createRng('country-spawns'));
    expect(countrySpawns).toHaveLength(12);
    for (const sp of countrySpawns) {
      expect(sp.y).toBeGreaterThan(p.initialWaterLevel + 1);
      expect(sp.x).toBeGreaterThan(10);
      expect(sp.x).toBeLessThan(p.sizeX - 10);
    }
  });

  it('scales isOutOfBoard, FogOfWar, and MatchEngine waterLevel to map preset', () => {
    const engine = new MatchEngine(makeConfig('large'));
    expect(engine.grid.sizeX).toBe(256);
    expect(engine.grid.sizeY).toBe(80);
    expect(engine.grid.sizeZ).toBe(256);
    expect(engine.waterLevel).toBe(8.0);
    expect(engine.fog.sizeX).toBe(256);
    expect(engine.fog.sizeZ).toBe(256);
    expect(engine.fog.baseVisionRadius).toBeCloseTo(30 * 1.3, 1);
    expect(isOutOfBoard({ x: 240, y: 15, z: 240 }, engine.grid)).toBe(false);
    expect(isOutOfBoard({ x: 270, y: 15, z: 128 }, engine.grid)).toBe(true);

    const fog = new FogOfWar(2, true, 30, 192, 192);
    expect(fog.getGrid(0)?.length).toBe(192 * 192);
    fog.addTemporaryReveal(0, { x: 180, y: 10, z: 180 }, 10, 2);
    expect(fog.getCellState(0, 180, 180)).toBe(FOG_VISIBLE);
  });

  it('defaults omitted MatchConfig.mapSize cleanly to Small 128×64×128', () => {
    const engine = new MatchEngine(makeConfig(undefined));
    expect(engine.grid.sizeX).toBe(128);
    expect(engine.grid.sizeY).toBe(64);
    expect(engine.grid.sizeZ).toBe(128);
    expect(engine.waterLevel).toBe(6.0);
    expect(engine.fog.sizeX).toBe(128);
    expect(engine.fog.sizeZ).toBe(128);
    expect(engine.fog.baseVisionRadius).toBeCloseTo(30, 1);
  });

  it('supports Medium 192×72×192 preset and projectile gravityScale', () => {
    const engine = new MatchEngine(makeConfig('medium'));
    expect(engine.grid.sizeX).toBe(192);
    expect(engine.grid.sizeY).toBe(72);
    expect(engine.grid.sizeZ).toBe(192);
    expect(engine.waterLevel).toBe(7.0);
    expect(engine.fog.sizeX).toBe(192);
    expect(engine.fog.sizeZ).toBe(192);
    expect(engine.fog.baseVisionRadius).toBeCloseTo(30 * 1.15, 1);

    const proj: ProjectileState = {
      id: 'grav_test',
      weaponId: 'bazooka',
      ownerId: 'u1',
      pos: { x: 96, y: 40, z: 96 },
      vel: { x: 10, y: 0, z: 0 },
      fuse: 5,
      age: 0.2,
      bounces: false,
      windFactor: 0,
      blastRadius: 4,
      maxDamage: 40,
      gravityScale: 0.25,
    };
    stepProjectile(engine.grid, [], proj, { x: 0, z: 0 }, engine.waterLevel, FIXED_DT);
    expect(proj.vel.y).toBeCloseTo(-GRAVITY * 0.25 * FIXED_DT, 5);
  });

  it('detects overhead solid roofs via hasRoofOverhead', () => {
    const grid = new VoxelGrid(64, 64, 64);
    grid.set(20, 10, 20, VoxelMaterial.ROCK);
    expect(hasRoofOverhead(grid, { x: 20.5, y: 12.2, z: 20.5 })).toBe(false);
    grid.set(20, 16, 20, VoxelMaterial.ROCK);
    expect(hasRoofOverhead(grid, { x: 20.5, y: 12.2, z: 20.5 })).toBe(true);
  });
});
