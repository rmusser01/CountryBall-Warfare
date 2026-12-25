import { describe, it, expect, vi } from 'vitest';
import { recomputeFortSlotNeighbors, validateCustomFortSlots } from '../../src/sim/editor/FortSlotGraph';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  PROCEDURAL_PRESETS,
  type FortTemplateId,
  type IslandPreset,
  type MapSizeId,
  type MatchConfig,
} from '../../src/sim/game/Types';
import { generateFortArena, type GeneratedFortArena } from '../../src/sim/voxel/FortMapGenerator';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { createRng } from '../../src/sim/voxel/Prng';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

// `bare.on` builds the same map without structures, to compare against
const bare = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/sim/voxel/Structures3D', async (original) => {
  const real = await original<typeof import('../../src/sim/voxel/Structures3D')>();
  return {
    ...real,
    placeStructures3D: (...args: Parameters<typeof real.placeStructures3D>) =>
      bare.on ? [] : real.placeStructures3D(...args),
  };
});
const without = <T>(build: () => T): T => {
  bare.on = true;
  try {
    return build();
  } finally {
    bare.on = false;
  }
};

const marked = (grid: VoxelGrid): number => grid.structureColumns?.reduce((n, v) => n + v, 0) ?? 0;

/** True if every block of `terrain` is still there, unchanged, in `grid`. */
const keeps = (grid: VoxelGrid, terrain: VoxelGrid): boolean => {
  const now = grid.rawData();
  return terrain.rawData().every((m, i) => m === 0 || now[i] === m);
};

const island = (preset: IslandPreset, seed: string): VoxelGrid => {
  const grid = new VoxelGrid(128, 64, 128);
  generateIsland(grid, { seed, preset, biome: 'temperate', waterLevel: 6 });
  return grid;
};

describe('structures on generated islands', () => {
  it('every preset and country map has them, on untouched terrain', () => {
    for (const preset of [...PROCEDURAL_PRESETS, 'country' as const]) {
      const grid = island(preset, 'seed-1');
      expect(marked(grid), preset).toBeGreaterThan(0);
      expect(keeps(grid, without(() => island(preset, 'seed-1'))), preset).toBe(true);
    }
  });

  it('a map with little land still has room for everyone', () => {
    for (const seed of ['p1', 'p2', 'p3']) {
      const grid = island('peninsula_bay', seed);
      expect(findSpawnPoints(grid, 8, 6, createRng(seed)), seed).toHaveLength(8);
    }
  });

  it('a 4-a-side match starts every ball dry and clear of structures', () => {
    const team = (name: string, color: string, nations: MatchConfig['teams'][number]['nations']) => ({
      name,
      color,
      isCpu: false,
      cpuDifficulty: 'normal' as const,
      nations,
    });
    for (const seed of ['m1', 'm2', 'm3']) {
      const engine = new MatchEngine({
        seed,
        preset: 'shattered_archipelago',
        biome: 'temperate',
        turnSeconds: 45,
        suddenDeathRound: 0,
        suddenDeathOneHp: false,
        crateIntervalTurns: 0,
        teams: [
          team('A', '#e63946', ['poland', 'usa', 'uk', 'france']),
          team('B', '#3a86ff', ['germany', 'russia', 'nepal', 'israel']),
        ],
      });
      expect(engine.units).toHaveLength(8);
      for (const u of engine.units) {
        const i = Math.floor(u.pos.z) * engine.grid.sizeX + Math.floor(u.pos.x);
        expect(engine.grid.structureColumns![i], seed).toBe(0);
        expect(u.pos.y, seed).toBeGreaterThan(engine.waterLevel);
      }
    }
  });
});

/** Square distance from a slot or spawn anchor within which no structure column may be. */
function crowded(arena: GeneratedFortArena): string[] {
  const { grid, slots, teamSpawnAnchors } = arena;
  const spots = [
    ...slots.map((s) => ({ name: s.id, x: s.x, z: s.z, r: s.isKeep ? 14 : 8 })),
    ...teamSpawnAnchors.flat().map((a) => ({ name: 'anchor', x: Math.floor(a.x), z: Math.floor(a.z), r: 4 })),
  ];
  const found: string[] = [];
  for (const spot of spots)
    for (let z = spot.z - spot.r; z <= spot.z + spot.r; z++)
      for (let x = spot.x - spot.r; x <= spot.x + spot.r; x++)
        if (x >= 0 && z >= 0 && x < grid.sizeX && z < grid.sizeZ && grid.structureColumns?.[z * grid.sizeX + x])
          found.push(spot.name);
  return found;
}

const walkways = (arena: GeneratedFortArena, grid: VoxelGrid): string[] => {
  const slots = arena.slots.map((s) => ({ ...s }));
  recomputeFortSlotNeighbors(slots, grid, arena.waterLevel);
  return slots.map((s) => `${s.id}:${s.neighbors.join(',')}`);
};

describe('structures on Forts arenas', () => {
  const templates: FortTemplateId[] = ['twin_citadels', 'siege_causeway', 'highland_bastion'];
  const sizes: MapSizeId[] = ['small', 'medium', 'large'];

  it('mirrored 2-team arenas get mirrored structures, so neither side is favoured', () => {
    for (const template of ['twin_citadels', 'siege_causeway'] as const)
      for (const size of sizes) {
        const { grid } = generateFortArena('s1', template, 'temperate', size, 2);
        const uneven: string[] = [];
        for (let z = 0; z < grid.sizeZ; z++)
          for (let x = 0; x < grid.sizeX; x++) {
            if (!grid.structureColumns![z * grid.sizeX + x]) continue;
            const m = grid.sizeX - 1 - x;
            for (let y = 0; y < grid.sizeY; y++)
              if (grid.get(x, y, z) !== grid.get(m, y, z)) uneven.push(`${x},${y},${z}`);
          }
        expect(uneven.slice(0, 3), `${template} ${size}`).toEqual([]);
        expect(marked(grid), `${template} ${size}`).toBeGreaterThan(0);
      }
  }, 120_000);

  for (const template of templates) {
    it(`${template} keeps its slots, anchors and walkways clear`, () => {
      for (const size of sizes)
        for (const teams of [2, 3, 4]) {
          const name = `${size} ${teams}`;
          const arena = generateFortArena('s1', template, 'temperate', size, teams);
          const plain = without(() => generateFortArena('s1', template, 'temperate', size, teams));
          expect(marked(arena.grid), name).toBeGreaterThan(0);
          expect(keeps(arena.grid, plain.grid), name).toBe(true);
          expect(crowded(arena), name).toEqual([]);
          expect(walkways(arena, arena.grid), name).toEqual(walkways(arena, plain.grid));
          expect(validateCustomFortSlots(arena.slots, arena.grid, arena.waterLevel).ready, name).toBe(true);
          expect(Math.min(...arena.teamSpawnAnchors.map((a) => a.length)), name).toBeGreaterThanOrEqual(6);
        }
    }, 120_000);
  }
});
