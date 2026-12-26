import { describe, expect, it } from 'vitest';
import { getBoardPreset, isUnderWaterline, seaOf, UNIT_COLLISION_RADIUS, type FortTemplateId, type MapSizeId, type MatchConfig, type ProceduralPreset, type SeaDepth } from '../../src/sim/game/Types';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { generateFortArena } from '../../src/sim/voxel/FortMapGenerator';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { generateStrip, resolveStripStyle } from '../../src/sim/voxel/StripGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const LIFT = 12;

function island(preset: ProceduralPreset, size: MapSizeId, sea: SeaDepth, seed = 'deep') {
  const p = getBoardPreset('classic', size, sea);
  const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
  generateIsland(grid, { seed, preset, biome: 'temperate', waterLevel: p.initialWaterLevel, sea });
  return { grid, water: p.initialWaterLevel };
}
function strip(style: 'spires' | 'construction' | 'cavern' | 'lagoon', size: MapSizeId, sea: SeaDepth, seed = 'deep') {
  const p = getBoardPreset('side', size, sea);
  const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ, { strip: true });
  generateStrip(grid, { seed, style, biome: 'temperate', waterLevel: p.initialWaterLevel, sea });
  return { grid, water: p.initialWaterLevel };
}

/** The top of the ground under the sea in a column, or null where land breaks the surface. */
function bed(grid: VoxelGrid, water: number, x: number, z: number): number | null {
  if (grid.isSolid(x, water - 1, z)) return null;
  let y = water - 1;
  while (y > 0 && !grid.isSolid(x, y - 1, z)) y--;
  return y;
}
/** How deep every column is, after checking that no slope under water is steeper than one block a column. */
function depths({ grid, water }: { grid: VoxelGrid; water: number }): Int16Array[] {
  const depth = Array.from({ length: grid.sizeZ }, () => new Int16Array(grid.sizeX));
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      const b = bed(grid, water, x, z);
      depth[z][x] = b === null ? 0 : water - b;
    }
  }
  let steepest = 0;
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      if (x) steepest = Math.max(steepest, Math.abs(depth[z][x] - depth[z][x - 1]));
      if (z) steepest = Math.max(steepest, Math.abs(depth[z][x] - depth[z - 1][x]));
    }
  }
  expect(steepest).toBe(1); // a ball can walk in and out anywhere the shore itself lets it
  return depth;
}
const deepest = (depth: Int16Array[]) => Math.max(...depth.map((row) => Math.max(...row)));

describe('a deep sea', () => {
  it.each<[ProceduralPreset, MapSizeId]>([['shattered_archipelago', 'small'], ['fjord_strait', 'medium'], ['alpine_ridge', 'large']])(
    'keeps the island of %s (%s), 12 higher', (preset, size) => {
      const flat = island(preset, size, 'normal');
      const deep = island(preset, size, 'deep');
      expect(deep.water).toBe(flat.water + LIFT);
      let differ = 0;
      for (let y = flat.water; y < flat.grid.sizeY; y++) {
        for (let z = 0; z < flat.grid.sizeZ; z++) {
          for (let x = 0; x < flat.grid.sizeX; x++) if (flat.grid.get(x, y, z) !== deep.grid.get(x, y + LIFT, z)) differ++;
        }
      }
      expect(differ).toBe(0);
      expect(deepest(depths(deep))).toBe(15);
    });

  it.each<['spires' | 'construction' | 'cavern' | 'lagoon', MapSizeId]>([['spires', 'small'], ['construction', 'medium'], ['cavern', 'large'], ['lagoon', 'small']])(
    'works in Side View: %s (%s)', (style, size) => {
      const map = strip(style, size, 'deep');
      if (style !== 'lagoon') {
        // The board's end is only 12 columns away, so the sea there isn't at its deepest yet.
        expect(map.water - bed(map.grid, map.water, 0, 0)!).toBeGreaterThanOrEqual(12);
        return;
      }
      expect(deepest(depths(map))).toBe(15);
    });

  it('has no holes under the land', () => {
    const { grid } = island('shattered_archipelago', 'small', 'deep');
    for (let z = 0; z < grid.sizeZ; z++) for (let x = 0; x < grid.sizeX; x++) for (let y = 0; y <= 2; y++) expect(grid.isSolid(x, y, z)).toBe(true);
  });
});

describe('the Lagoon', () => {
  it.each<MapSizeId>(['small', 'medium', 'large'])('has two shores and a deep sea between them (%s)', (size) => {
    const { grid, water } = strip('lagoon', size, 'deep');
    const W = grid.sizeX;
    const land = Array.from({ length: W }, (_, x) => bed(grid, water, x, 0) === null);
    expect(land.slice(0, W * 0.35).filter(Boolean).length).toBeGreaterThan(W * 0.12);
    expect(land.slice(W * 0.65).filter(Boolean).length).toBeGreaterThan(W * 0.12);
    const middle = land.slice(W * 0.35, W * 0.65);
    expect(middle.filter(Boolean).length).toBe(0);
    expect(water - bed(grid, water, W / 2, 0)!).toBe(15);
  });

  it('is only ever picked by name', () => {
    for (let i = 0; i < 60; i++) expect(resolveStripStyle('random', `s${i}`)).not.toBe('lagoon');
    expect(resolveStripStyle('lagoon', 's')).toBe('lagoon');
  });
});

describe('a sea of random depth', () => {
  it('is 3 to 15 deep, another depth for another seed and the same for the same one', () => {
    const seen = Array.from({ length: 12 }, (_, i) => deepest(depths(island('shattered_archipelago', 'small', 'random', `s${i}`))));
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...seen)).toBeLessThanOrEqual(15);
    expect(new Set(seen).size).toBeGreaterThan(5);
    const twice = [0, 1].map(() => island('shattered_archipelago', 'small', 'random', 's3').grid.rawData());
    expect(twice[0]).toEqual(twice[1]);
  });

  it('gives each body of water its own depth: the two ends of a strip', () => {
    let differ = 0;
    for (let i = 0; i < 12; i++) {
      const [row] = depths(strip('construction', 'small', 'random', `s${i}`));
      if (row[0] !== row[row.length - 1]) differ++;
    }
    expect(differ).toBeGreaterThan(6);
  });

  it.each<[FortTemplateId, SeaDepth]>([['twin_citadels', 'random'], ['siege_causeway', 'random'], ['highland_bastion', 'deep']])(
    'lifts a whole Forts map with it (%s, %s)', (template, sea) => {
      const make = (depth: SeaDepth) => generateFortArena('fort', template, 'temperate', 'small', 2, false, depth);
      const flat = make('normal');
      const deep = make(sea);
      expect(deep.waterLevel).toBe(flat.waterLevel + LIFT);
      expect(deep.slots).toEqual(flat.slots.map((s) => ({ ...s, y: s.y + LIFT })));
      expect(deep.teamSpawnAnchors).toEqual(flat.teamSpawnAnchors.map((a) => a.map((p) => ({ ...p, y: p.y + LIFT }))));
      for (const s of flat.slots) expect(deep.grid.getSurfaceY(s.x, s.z)).toBe(flat.grid.getSurfaceY(s.x, s.z) + LIFT);
      const depth = depths({ grid: deep.grid, water: deep.waterLevel });
      expect(deepest(depth)).toBeGreaterThanOrEqual(3);
      // both teams of a mirrored map get the same water
      if (template !== 'highland_bastion') expect(depth.map((row) => [...row].reverse())).toEqual(depth.map((row) => [...row]));
    });
});

const team = (name: string) => ({ name, color: '#e63946', isCpu: false, cpuDifficulty: 'normal' as const, nations: ['poland', 'usa'] as MatchConfig['teams'][0]['nations'] });
const config = (more: Partial<MatchConfig>): MatchConfig => ({
  seed: 'deep', preset: 'shattered_archipelago', biome: 'temperate', turnSeconds: 45, suddenDeathRound: 0, suddenDeathOneHp: false,
  crateIntervalTurns: 0, mapSize: 'small', teams: [team('Red'), team('Blue')], ...more,
});

describe('a match with a deep sea', () => {
  it.each<Partial<MatchConfig>>([
    { sea: 'deep' }, { sea: 'deep', preset: 'country' }, { sea: 'deep', gameMode: 'side', stripStyle: 'spires' }, { gameMode: 'side', stripStyle: 'lagoon' },
    { sea: 'random' }, { sea: 'random', gameMode: 'side' }, { sea: 'random', gameMode: 'forts' }, { sea: 'deep', gameMode: 'forts', fortTemplate: 'siege_causeway' },
  ])('starts with every ball dry: %j', (more) => {
    const engine = new MatchEngine(config(more));
    expect(engine.waterLevel).toBe(18);
    expect(engine.units.length).toBe(4);
    for (const u of engine.units) {
      const ground = engine.grid.floorBelow(u.pos.x, engine.grid.sizeY - 1, u.pos.z) + 1 + UNIT_COLLISION_RADIUS;
      expect(isUnderWaterline({ ...u.pos, y: ground }, engine.waterLevel)).toBe(false);
    }
  });

  it.each<Partial<MatchConfig>>([{}, { ropeAnchors: true }, { ropeAnchors: true, gameMode: 'side', stripStyle: 'lagoon' }])(
    'starts no ball on a floating rock or a structure: %j',
    (more) => {
      let marked = 0;
      for (let i = 0; i < 8; i++) {
        const { grid, units } = new MatchEngine(config({ sea: 'deep', seed: `seed${i}`, ...more }));
        const marks = grid.structureColumns;
        marked += marks?.reduce((n, m) => n + m, 0) ?? 0;
        expect(units.filter((u) => marks?.[Math.floor(u.pos.z) * grid.sizeX + Math.floor(u.pos.x)])).toEqual([]);
      }
      expect(marked).toBeGreaterThan(0); // the marks came along
    },
  );

  it('leaves saved maps alone, and a match that does not say has a normal sea', () => {
    const saved = new VoxelGrid(128, 64, 128);
    for (let z = 0; z < 128; z++) for (let x = 0; x < 128; x++) for (let y = 0; y < 20; y++) saved.set(x, y, z, 1);
    for (const sea of ['random', 'deep'] as const) {
      expect(new MatchEngine(config({ sea, customWaterLevel: 9 }), saved).waterLevel).toBe(9);
      expect(seaOf(config({ sea, customWaterLevel: 9 }))).toBe('normal');
      expect(seaOf(config({ sea, gameMode: 'forts' }))).toBe(sea);
      expect(seaOf(config({ sea, gameMode: 'side', stripStyle: 'lagoon' }))).toBe('deep');
    }
    expect(seaOf(config({ gameMode: 'side', stripStyle: 'lagoon', customWaterLevel: 9 }))).toBe('normal');
    expect(seaOf(config({}))).toBe('normal');
  });
});
