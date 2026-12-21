import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  COUNTRY_MAP_IDS,
  INITIAL_WATER_LEVEL,
  MAP_SIZE_PRESETS,
  TEAM_COLORS,
  VoxelMaterial,
  type BiomeId,
  type CountryMapConfig,
  type CountryMapId,
  type MatchConfig,
} from '../../src/sim/game/Types';
import { ROSTER } from '../../src/sim/game/Roster';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import {
  hasSelfIntersection,
  polygonSignedArea,
  rasterizePolygonsIntoMask,
} from '../../src/sim/voxel/PolygonRasterizer';
import { createRng } from '../../src/sim/voxel/Prng';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import {
  COUNTRY_SHAPES,
  countryMapKey,
  getCountryShapeDef,
  getProjectedCountryShape,
  isCountryMapId,
  resolveCountryMap,
} from '../../src/sim/voxel/CountryShapes';

const VALID_BIOMES = new Set<BiomeId>(['temperate', 'alpine', 'desert', 'volcanic']);

describe('CountryShapes catalog & geometry integrity', () => {
  it('covers all 25 real roster nations (excluding reichtangle)', () => {
    const rosterRealIds = ROSTER.map((n) => n.id).filter((id) => id !== 'reichtangle');
    expect(COUNTRY_MAP_IDS).toHaveLength(25);
    expect([...COUNTRY_MAP_IDS].sort()).toEqual([...rosterRealIds].sort());
    expect(Object.keys(COUNTRY_SHAPES)).toHaveLength(25);
    expect(isCountryMapId('reichtangle')).toBe(false);
    expect(isCountryMapId('atlantis')).toBe(false);
    for (const id of COUNTRY_MAP_IDS) {
      expect(isCountryMapId(id)).toBe(true);
    }
  });

  it('registers valid metadata, defaultBiome, geoRings, and relief features for every country', () => {
    const expectedBiomes: Record<BiomeId, readonly CountryMapId[]> = {
      alpine: ['switzerland', 'nepal', 'canada', 'sweden', 'russia'],
      desert: ['egypt', 'australia', 'mexico', 'israel', 'kazakhstan'],
      volcanic: ['japan', 'greece'],
      temperate: [
        'poland',
        'usa',
        'uk',
        'france',
        'germany',
        'italy',
        'brazil',
        'ukraine',
        'spain',
        'netherlands',
        'turkey',
        'india',
        'south_korea',
      ],
    };

    for (const id of COUNTRY_MAP_IDS) {
      const def = getCountryShapeDef(id);
      expect(def.id).toBe(id);
      expect(def.name.length).toBeGreaterThan(0);
      expect(VALID_BIOMES.has(def.defaultBiome)).toBe(true);
      expect(def.geoRings.length).toBeGreaterThanOrEqual(1);
      expect(def.relief.length).toBeGreaterThanOrEqual(1);
      expect(def.relief.length).toBeLessThanOrEqual(4);

      for (const feat of def.relief) {
        if (feat.kind === 'ridge') {
          expect(feat.points.length).toBeGreaterThanOrEqual(2);
          for (const [px, pz] of feat.points) {
            expect(Number.isFinite(px)).toBe(true);
            expect(Number.isFinite(pz)).toBe(true);
            expect(px).toBeGreaterThanOrEqual(-1.2);
            expect(px).toBeLessThanOrEqual(1.2);
            expect(pz).toBeGreaterThanOrEqual(-1.2);
            expect(pz).toBeLessThanOrEqual(1.2);
          }
          expect(feat.width).toBeGreaterThan(0);
          expect(feat.height).toBeGreaterThan(0);
        } else if (feat.kind === 'peak') {
          expect(Number.isFinite(feat.x)).toBe(true);
          expect(Number.isFinite(feat.z)).toBe(true);
          expect(feat.radius).toBeGreaterThan(0);
          expect(feat.height).toBeGreaterThan(0);
        } else if (feat.kind === 'plateau') {
          expect(feat.rx).toBeGreaterThan(0);
          expect(feat.rz).toBeGreaterThan(0);
          expect(feat.height).toBeGreaterThan(0);
        } else if (feat.kind === 'basin') {
          expect(feat.rx).toBeGreaterThan(0);
          expect(feat.rz).toBeGreaterThan(0);
          expect(feat.depth).toBeGreaterThan(0);
        }
      }
    }

    for (const [biome, ids] of Object.entries(expectedBiomes) as [BiomeId, readonly CountryMapId[]][]) {
      for (const id of ids) {
        expect(getCountryShapeDef(id).defaultBiome).toBe(biome);
      }
    }
  });

  it('includes iconic multi-island rings for multi-island nations', () => {
    expect(getCountryShapeDef('italy').geoRings.length).toBeGreaterThanOrEqual(3); // Peninsula + Sicily + Sardinia
    expect(getCountryShapeDef('japan').geoRings.length).toBeGreaterThanOrEqual(4); // Honshu + Hokkaido + Kyushu + Shikoku
    expect(getCountryShapeDef('uk').geoRings.length).toBeGreaterThanOrEqual(2); // Great Britain + Northern Ireland
    expect(getCountryShapeDef('australia').geoRings.length).toBeGreaterThanOrEqual(2); // Mainland + Tasmania
    expect(getCountryShapeDef('greece').geoRings.length).toBeGreaterThanOrEqual(2); // Mainland + Crete (+ Evia)
    expect(getCountryShapeDef('canada').geoRings.length).toBeGreaterThanOrEqual(4); // Mainland + Baffin + Newfoundland + Vancouver
    expect(getCountryShapeDef('russia').geoRings.length).toBeGreaterThanOrEqual(2); // Mainland + Sakhalin
  });

  it('projects every country cleanly into [-1, 1] with >= 6 vertices, zero self-intersections, and mainland-first ordering', () => {
    for (const id of COUNTRY_MAP_IDS) {
      const shape = getProjectedCountryShape(id);
      expect(shape.id).toBe(id);
      expect(shape.polygons.length).toBeGreaterThanOrEqual(1);
      expect(shape.aspectRatio).toBeGreaterThan(0.15);
      expect(shape.aspectRatio).toBeLessThan(6.0);

      // Cached reference should be reused on repeat lookup
      expect(getProjectedCountryShape(id)).toBe(shape);

      const areas: number[] = [];
      for (let r = 0; r < shape.polygons.length; r++) {
        const ring = shape.polygons[r];
        expect(ring.length, `${id} ring ${r} vertex count`).toBeGreaterThanOrEqual(6);

        for (let i = 0; i < ring.length; i++) {
          const [x, z] = ring[i];
          expect(Number.isFinite(x), `${id} ring ${r} v${i} x finite`).toBe(true);
          expect(Number.isFinite(z), `${id} ring ${r} v${i} z finite`).toBe(true);
          expect(x, `${id} ring ${r} v${i} x min`).toBeGreaterThanOrEqual(-1.001);
          expect(x, `${id} ring ${r} v${i} x max`).toBeLessThanOrEqual(1.001);
          expect(z, `${id} ring ${r} v${i} z min`).toBeGreaterThanOrEqual(-1.001);
          expect(z, `${id} ring ${r} v${i} z max`).toBeLessThanOrEqual(1.001);
        }

        expect(hasSelfIntersection(ring), `${id} ring ${r} must not self-intersect`).toBe(false);
        const area = Math.abs(polygonSignedArea(ring));
        expect(area, `${id} ring ${r} area`).toBeGreaterThan(0.002);
        areas.push(area);
      }

      // Mainland-first invariant: polygons[0] has healthy area and is strictly the largest ring
      expect(areas[0], `${id} mainland area`).toBeGreaterThan(0.08);
      for (let r = 1; r < areas.length; r++) {
        expect(areas[0], `${id} mainland larger than island ${r}`).toBeGreaterThan(areas[r]);
      }
    }
  });

  it('rasterizes every country at 64x64 with a healthy playable land fraction', () => {
    const size = 64;
    const pad = 2;
    const span = size - pad * 2; // 60px

    for (const id of COUNTRY_MAP_IDS) {
      const shape = getProjectedCountryShape(id);
      const mask = new Uint8Array(size * size);
      const mapX = (x: number) => pad + ((x + 1) * 0.5) * span;
      const mapZ = (z: number) => pad + ((z + 1) * 0.5) * span;

      const filled = rasterizePolygonsIntoMask(shape.polygons, size, size, mapX, mapZ, mask, 1);
      expect(filled, `${id} filled cell count`).toBeGreaterThan(0);

      // Fraction of the country's own fitted bounding box
      const bboxW = Math.max(1, (shape.bounds.maxX - shape.bounds.minX) * 0.5 * span);
      const bboxH = Math.max(1, (shape.bounds.maxZ - shape.bounds.minZ) * 0.5 * span);
      const bboxFraction = filled / (bboxW * bboxH);
      expect(bboxFraction, `${id} bbox fill fraction (${bboxFraction.toFixed(3)})`).toBeGreaterThanOrEqual(0.12);
      expect(bboxFraction, `${id} bbox fill fraction (${bboxFraction.toFixed(3)})`).toBeLessThanOrEqual(0.84);

      // Also verify fraction of the fitted 60x60 box is healthy for playability
      const canvasFraction = filled / (span * span);
      expect(canvasFraction, `${id} canvas fill fraction (${canvasFraction.toFixed(3)})`).toBeGreaterThanOrEqual(0.08);
      expect(canvasFraction, `${id} canvas fill fraction (${canvasFraction.toFixed(3)})`).toBeLessThanOrEqual(0.82);
    }
  });
});

describe('resolveCountryMap & countryMapKey', () => {
  it('resolves undefined countryMap deterministically to a single valid country', () => {
    const a = resolveCountryMap(undefined, [], 'seed-alpha');
    const b = resolveCountryMap(undefined, [], 'seed-alpha');
    expect(a).toEqual(b);
    expect(a.layout).toBe('single');
    expect(a.countries).toHaveLength(1);
    expect(isCountryMapId(a.countries[0])).toBe(true);
  });

  it('resolves single layout with valid country and deterministic fallback when empty/invalid', () => {
    const valid = resolveCountryMap({ layout: 'single', countries: ['italy'] }, [], 'seed-1');
    expect(valid).toEqual({ layout: 'single', countries: ['italy'] });

    // Ignores extra entries in single mode
    const extra = resolveCountryMap({ layout: 'single', countries: ['japan', 'france'] }, [], 'seed-1');
    expect(extra).toEqual({ layout: 'single', countries: ['japan'] });

    // Empty fallback is deterministic
    const emptyA = resolveCountryMap({ layout: 'single', countries: [] }, [], 'seed-empty');
    const emptyB = resolveCountryMap({ layout: 'single', countries: [] }, [], 'seed-empty');
    expect(emptyA).toEqual(emptyB);
    expect(emptyA.layout).toBe('single');
    expect(emptyA.countries).toHaveLength(1);
    expect(isCountryMapId(emptyA.countries[0])).toBe(true);

    // Invalid entry fallback
    const bad = resolveCountryMap(
      { layout: 'single', countries: ['reichtangle' as CountryMapId] },
      [],
      'seed-bad',
    );
    expect(bad.layout).toBe('single');
    expect(bad.countries).toHaveLength(1);
    expect(isCountryMapId(bad.countries[0])).toBe(true);
  });

  it('resolves useTeamCountries: true for distinct teams, deduplication, mirrors, all-reichtangle, and clamping', () => {
    // Distinct lead nations
    const distinct = resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      [
        { nations: ['poland', 'usa'] },
        { nations: ['germany', 'france'] },
        { nations: ['japan', 'italy'] },
      ],
      'seed-distinct',
    );
    expect(distinct).toEqual({
      layout: 'islands',
      countries: ['poland', 'germany', 'japan'],
    });

    // Deduplication across rosters when two teams share a lead nation
    const deduped = resolveCountryMap(
      { layout: 'joined', countries: [], useTeamCountries: true },
      [
        { nations: ['poland', 'usa'] },
        { nations: ['poland', 'france'] },
      ],
      'seed-dedup',
    );
    expect(deduped).toEqual({
      layout: 'joined',
      countries: ['poland', 'france'],
    });

    // Mirror teams (all valid nations already claimed) allowed
    const mirror = resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      [{ nations: ['poland', 'poland'] }, { nations: ['poland'] }],
      'seed-mirror',
    );
    expect(mirror).toEqual({
      layout: 'islands',
      countries: ['poland', 'poland'],
    });

    // All-reichtangle team gets deterministic unused valid CountryMapId
    const memeA = resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      [{ nations: ['poland'] }, { nations: ['reichtangle', 'reichtangle'] }],
      'seed-meme',
    );
    const memeB = resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      [{ nations: ['poland'] }, { nations: ['reichtangle', 'reichtangle'] }],
      'seed-meme',
    );
    expect(memeA).toEqual(memeB);
    expect(memeA.countries).toHaveLength(2);
    expect(memeA.countries[0]).toBe('poland');
    expect(isCountryMapId(memeA.countries[1])).toBe(true);
    expect(memeA.countries[1]).not.toBe('poland');

    // Both teams all-reichtangle -> two distinct deterministic valid countries
    const allMeme = resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      [{ nations: ['reichtangle'] }, { nations: ['reichtangle'] }],
      'seed-all-meme',
    );
    expect(allMeme.countries).toHaveLength(2);
    expect(isCountryMapId(allMeme.countries[0])).toBe(true);
    expect(isCountryMapId(allMeme.countries[1])).toBe(true);
    expect(allMeme.countries[0]).not.toBe(allMeme.countries[1]);

    // Clamps > 4 teams to 4
    const fiveTeams = resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      [
        { nations: ['poland'] },
        { nations: ['usa'] },
        { nations: ['uk'] },
        { nations: ['france'] },
        { nations: ['germany'] },
      ],
      'seed-five',
    );
    expect(fiveTeams.countries).toEqual(['poland', 'usa', 'uk', 'france']);

    // Pads < 2 teams (1 team or 0 teams) deterministically to 2
    const oneTeam = resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      [{ nations: ['italy'] }],
      'seed-one-team',
    );
    expect(oneTeam.countries).toHaveLength(2);
    expect(oneTeam.countries[0]).toBe('italy');
    expect(isCountryMapId(oneTeam.countries[1])).toBe(true);
    expect(oneTeam.countries[1]).not.toBe('italy');

    const zeroTeams = resolveCountryMap(
      { layout: 'joined', countries: [], useTeamCountries: true },
      [],
      'seed-zero-teams',
    );
    expect(zeroTeams.countries).toHaveLength(2);
    expect(isCountryMapId(zeroTeams.countries[0])).toBe(true);
    expect(isCountryMapId(zeroTeams.countries[1])).toBe(true);
  });

  it('resolves manual islands/joined preserving duplicates, clamping > 4, filtering invalid, and padding < 2', () => {
    const mirror = resolveCountryMap(
      { layout: 'islands', countries: ['poland', 'poland'] },
      [],
      'seed-manual-mirror',
    );
    expect(mirror).toEqual({ layout: 'islands', countries: ['poland', 'poland'] });

    const clamped = resolveCountryMap(
      { layout: 'joined', countries: ['italy', 'japan', 'uk', 'usa', 'brazil'] },
      [],
      'seed-clamp',
    );
    expect(clamped).toEqual({ layout: 'joined', countries: ['italy', 'japan', 'uk', 'usa'] });

    const paddedA = resolveCountryMap(
      { layout: 'islands', countries: ['sweden'] },
      [],
      'seed-pad',
    );
    const paddedB = resolveCountryMap(
      { layout: 'islands', countries: ['sweden'] },
      [],
      'seed-pad',
    );
    expect(paddedA).toEqual(paddedB);
    expect(paddedA.countries).toHaveLength(2);
    expect(paddedA.countries[0]).toBe('sweden');
    expect(isCountryMapId(paddedA.countries[1])).toBe(true);
    expect(paddedA.countries[1]).not.toBe('sweden');

    const filtered: CountryMapConfig = {
      layout: 'joined',
      countries: ['reichtangle' as CountryMapId, 'greece', 'bogus' as CountryMapId, 'egypt'],
    };
    expect(resolveCountryMap(filtered, [], 'seed-filter')).toEqual({
      layout: 'joined',
      countries: ['greece', 'egypt'],
    });
  });

  it('produces canonical countryMapKey strings', () => {
    expect(countryMapKey({ layout: 'single', countries: ['italy'] })).toBe('single:italy');
    expect(countryMapKey({ layout: 'islands', countries: ['poland', 'poland'] })).toBe(
      'islands:poland,poland',
    );
    expect(countryMapKey({ layout: 'joined', countries: ['usa', 'france', 'brazil'] })).toBe(
      'joined:usa,france,brazil',
    );
    expect(countryMapKey(null)).toBe('');
    expect(countryMapKey(undefined)).toBe('');
  });
});

function assertBorderAndSpawns(
  grid: VoxelGrid,
  ownerMask: Int8Array | null,
  waterLevel: number,
  spawnSeed: string,
  label: string,
): void {
  const { sizeX, sizeZ } = grid;
  const borderMargin = Math.max(6, Math.round(sizeX * 0.055));

  // Verify y = 0 bedrock, underwater borderMargin, and ownerMask === -1 in borderMargin
  for (let z = 0; z < sizeZ; z += 4) {
    for (let bx = 0; bx < borderMargin; bx++) {
      expect(grid.get(bx, 0, z), `${label} west bedrock`).toBe(VoxelMaterial.BEDROCK);
      expect(grid.getSurfaceY(bx, z), `${label} west submerged`).toBeLessThan(waterLevel);
      if (ownerMask) expect(ownerMask[z * sizeX + bx]).toBe(-1);

      const rx = sizeX - 1 - bx;
      expect(grid.get(rx, 0, z), `${label} east bedrock`).toBe(VoxelMaterial.BEDROCK);
      expect(grid.getSurfaceY(rx, z), `${label} east submerged`).toBeLessThan(waterLevel);
      if (ownerMask) expect(ownerMask[z * sizeX + rx]).toBe(-1);
    }
  }
  for (let x = 0; x < sizeX; x += 4) {
    for (let bz = 0; bz < borderMargin; bz++) {
      expect(grid.get(x, 0, bz), `${label} north bedrock`).toBe(VoxelMaterial.BEDROCK);
      expect(grid.getSurfaceY(x, bz), `${label} north submerged`).toBeLessThan(waterLevel);
      if (ownerMask) expect(ownerMask[bz * sizeX + x]).toBe(-1);

      const rz = sizeZ - 1 - bz;
      expect(grid.get(x, 0, rz), `${label} south bedrock`).toBe(VoxelMaterial.BEDROCK);
      expect(grid.getSurfaceY(x, rz), `${label} south submerged`).toBeLessThan(waterLevel);
      if (ownerMask) expect(ownerMask[rz * sizeX + x]).toBe(-1);
    }
  }

  const spawns = findSpawnPoints(grid, 12, waterLevel, createRng(spawnSeed));
  expect(spawns, `${label} 12 valid dry spawns`).toHaveLength(12);
  for (const sp of spawns) {
    const gx = Math.floor(sp.x);
    const gy = Math.floor(sp.y);
    const gz = Math.floor(sp.z);
    expect(gy - 1, `${label} dry elevation`).toBeGreaterThanOrEqual(waterLevel + 1);
    expect(grid.isSolid(gx, gy - 1, gz), `${label} solid footing`).toBe(true);
    expect(grid.get(gx, gy, gz), `${label} headroom 0`).toBe(VoxelMaterial.AIR);
    expect(grid.get(gx, gy + 1, gz), `${label} headroom 1`).toBe(VoxelMaterial.AIR);
    expect(grid.get(gx, gy + 2, gz), `${label} headroom 2`).toBe(VoxelMaterial.AIR);
  }
}

function typedArraysEqual(
  a: Uint8Array | Int8Array | null,
  b: Uint8Array | Int8Array | null,
): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

describe('Country maps end-to-end voxel generation & MatchEngine homeland spawns', () => {
  it(
    'generates all 25 single countries on Small 128x64x128 with underwater borders, y=0 bedrock, >=12 dry spawns, and determinism',
    () => {
      for (const id of COUNTRY_MAP_IDS) {
        const def = getCountryShapeDef(id);
        const grid = new VoxelGrid();
        const res = generateIsland(grid, {
          seed: `single-${id}`,
          preset: 'country',
          biome: def.defaultBiome,
          waterLevel: INITIAL_WATER_LEVEL,
          countryMap: { layout: 'single', countries: [id] },
        });
        expect(res.countryOwnerMask).not.toBeNull();
        assertBorderAndSpawns(grid, res.countryOwnerMask, INITIAL_WATER_LEVEL, `sp-${id}`, `small-${id}`);
      }

      // Determinism check on a representative country
      const g1 = new VoxelGrid();
      const g2 = new VoxelGrid();
      const r1 = generateIsland(g1, {
        seed: 'det-country',
        preset: 'country',
        biome: 'temperate',
        countryMap: { layout: 'single', countries: ['italy'] },
      });
      const r2 = generateIsland(g2, {
        seed: 'det-country',
        preset: 'country',
        biome: 'temperate',
        countryMap: { layout: 'single', countries: ['italy'] },
      });
      expect(typedArraysEqual(g1.rawData(), g2.rawData())).toBe(true);
      expect(typedArraysEqual(r1.countryOwnerMask, r2.countryOwnerMask)).toBe(true);
    },
    15_000,
  );

  it('generates representative single countries cleanly on Medium 192x72x192 and Large 256x80x256', () => {
    const reps: CountryMapId[] = ['italy', 'japan', 'israel'];
    for (const sizeId of ['medium', 'large'] as const) {
      const p = MAP_SIZE_PRESETS[sizeId];
      for (const id of reps) {
        const def = getCountryShapeDef(id);
        const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
        const res = generateIsland(grid, {
          seed: `${sizeId}-${id}`,
          preset: 'country',
          biome: def.defaultBiome,
          waterLevel: p.initialWaterLevel,
          countryMap: { layout: 'single', countries: [id] },
        });
        expect(res.countryOwnerMask).not.toBeNull();
        assertBorderAndSpawns(grid, res.countryOwnerMask, p.initialWaterLevel, `sp-${sizeId}-${id}`, `${sizeId}-${id}`);
      }
    }
  }, 15_000);

  it('supports worst-case skinny 4-country mixes (israel, italy, japan, sweden) in islands and joined on Small 128x64x128', () => {
    for (const layout of ['islands', 'joined'] as const) {
      const grid = new VoxelGrid();
      const res = generateIsland(grid, {
        seed: `skinny-4-${layout}`,
        preset: 'country',
        biome: 'temperate',
        waterLevel: INITIAL_WATER_LEVEL,
        countryMap: {
          layout,
          countries: ['israel', 'italy', 'japan', 'sweden'],
        },
      });
      expect(res.countryOwnerMask).not.toBeNull();
      assertBorderAndSpawns(grid, res.countryOwnerMask, INITIAL_WATER_LEVEL, `sp-skinny-${layout}`, `skinny-${layout}`);
    }
  });

  it('places every unit on its team island in useTeamCountries islands matches (distinct, mirror, and existingGrid handoff)', () => {
    const cases: Array<{
      name: string;
      seed: string;
      teams: MatchConfig['teams'];
      expectedCountries: CountryMapId[];
    }> = [
      {
        name: 'distinct poland vs germany',
        seed: 'homeland-pl-de',
        teams: [
          { name: 'Poland', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'poland', 'poland'] },
          { name: 'Germany', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany', 'germany', 'germany'] },
        ],
        expectedCountries: ['poland', 'germany'],
      },
      {
        name: 'mirror poland vs poland',
        seed: 'homeland-mirror',
        teams: [
          { name: 'Poland A', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'poland', 'poland'] },
          { name: 'Poland B', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'poland', 'poland'] },
        ],
        expectedCountries: ['poland', 'poland'],
      },
    ];

    for (const tc of cases) {
      const config: MatchConfig = {
        seed: tc.seed,
        preset: 'country',
        biome: 'temperate',
        mapSize: 'small',
        countryMap: {
          layout: 'islands',
          countries: [],
          useTeamCountries: true,
        },
        turnSeconds: 45,
        suddenDeathRound: 0,
        suddenDeathOneHp: false,
        crateIntervalTurns: 0,
        teams: tc.teams,
      };

      // Generate independent reference grid + ownerMask for verification & handoff test
      const resolved = resolveCountryMap(config.countryMap, config.teams, config.seed);
      expect(resolved).toEqual({ layout: 'islands', countries: tc.expectedCountries });

      const prebuiltGrid = new VoxelGrid();
      const prebuiltRes = generateIsland(prebuiltGrid, {
        seed: config.seed,
        preset: 'country',
        biome: config.biome,
        waterLevel: INITIAL_WATER_LEVEL,
        countryMap: resolved,
      });
      const ownerMask = prebuiltRes.countryOwnerMask!;
      expect(ownerMask).not.toBeNull();

      // 1. Fresh MatchEngine generation
      const freshEngine = new MatchEngine(config);
      expect(freshEngine.resolvedCountryMap).toEqual(resolved);
      expect(freshEngine.units).toHaveLength(6);

      for (const unit of freshEngine.units) {
        const gx = Math.floor(unit.pos.x);
        const gz = Math.floor(unit.pos.z);
        const cellOwner = ownerMask[gz * freshEngine.grid.sizeX + gx];
        expect(cellOwner, `${tc.name}: ${unit.id} on team ${unit.teamIndex} island`).toBe(unit.teamIndex);
      }

      // 2. Local preview handoff (existingGrid + existingOwnerMask) produces identical homeland spawns
      const handoffEngine = new MatchEngine(config, prebuiltGrid, ownerMask);
      expect(handoffEngine.resolvedCountryMap).toEqual(resolved);
      expect(handoffEngine.units).toHaveLength(freshEngine.units.length);
      for (let i = 0; i < freshEngine.units.length; i++) {
        expect(handoffEngine.units[i].teamIndex).toBe(freshEngine.units[i].teamIndex);
        expect(handoffEngine.units[i].pos).toEqual(freshEngine.units[i].pos);
      }
    }
  });

  it('places all 12 units on their assigned skinny team islands (israel/italy/japan/sweden) on Small 128x64x128', () => {
    const config: MatchConfig = {
      seed: 'homeland-skinny-4team',
      preset: 'country',
      biome: 'temperate',
      mapSize: 'small',
      countryMap: {
        layout: 'islands',
        countries: [],
        useTeamCountries: true,
      },
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Israel', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['israel', 'israel', 'israel'] },
        { name: 'Italy', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['italy', 'italy', 'italy'] },
        { name: 'Japan', color: TEAM_COLORS[2], isCpu: false, cpuDifficulty: 'normal', nations: ['japan', 'japan', 'japan'] },
        { name: 'Sweden', color: TEAM_COLORS[3], isCpu: false, cpuDifficulty: 'normal', nations: ['sweden', 'sweden', 'sweden'] },
      ],
    };

    const resolved = resolveCountryMap(config.countryMap, config.teams, config.seed);
    expect(resolved).toEqual({
      layout: 'islands',
      countries: ['israel', 'italy', 'japan', 'sweden'],
    });

    const refGrid = new VoxelGrid();
    const refRes = generateIsland(refGrid, {
      seed: config.seed,
      preset: 'country',
      biome: config.biome,
      waterLevel: INITIAL_WATER_LEVEL,
      countryMap: resolved,
    });
    const ownerMask = refRes.countryOwnerMask!;
    expect(ownerMask).not.toBeNull();

    const engine = new MatchEngine(config);
    expect(engine.units).toHaveLength(12);
    for (const unit of engine.units) {
      const gx = Math.floor(unit.pos.x);
      const gz = Math.floor(unit.pos.z);
      expect(
        ownerMask[gz * engine.grid.sizeX + gx],
        `skinny 4-team: ${unit.id} on team ${unit.teamIndex} island`,
      ).toBe(unit.teamIndex);
    }
  });

  it('gracefully falls back to global dry spawns when a team island has fewer dry cells than team size (and ignores mismatched ownerMask length)', () => {
    const grid = new VoxelGrid();
    for (let z = 16; z < 112; z++) {
      for (let x = 16; x < 112; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        for (let y = 1; y <= 12; y++) {
          grid.set(x, y, z, y === 12 ? VoxelMaterial.GRASS : VoxelMaterial.DIRT);
        }
      }
    }

    // Synthetic ownerMask: Team 0 owns ONLY 1 dry cell at (30, 30); Team 1 owns a wide region on the east side.
    const syntheticMask = new Int8Array(grid.sizeX * grid.sizeZ);
    syntheticMask.fill(-1);
    syntheticMask[30 * grid.sizeX + 30] = 0;
    for (let z = 40; z <= 80; z++) {
      for (let x = 70; x <= 100; x++) {
        syntheticMask[z * grid.sizeX + x] = 1;
      }
    }

    const config: MatchConfig = {
      seed: 'homeland-fallback-1cell',
      preset: 'country',
      biome: 'temperate',
      mapSize: 'small',
      countryMap: {
        layout: 'islands',
        countries: [],
        useTeamCountries: true,
      },
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Team 0', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland', 'poland', 'poland'] },
        { name: 'Team 1', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany', 'germany', 'germany'] },
      ],
    };

    const engine = new MatchEngine(config, grid, syntheticMask);
    expect(engine.units).toHaveLength(6);

    const team0Units = engine.units.filter((u) => u.teamIndex === 0);
    const team1Units = engine.units.filter((u) => u.teamIndex === 1);
    expect(team0Units).toHaveLength(3);
    expect(team1Units).toHaveLength(3);

    // Team 0's first unit gets the lone owned cell (30.5, _, 30.5); remaining 2 fall back cleanly to dry cells
    const onOwnedCell = team0Units.filter(
      (u) => Math.floor(u.pos.x) === 30 && Math.floor(u.pos.z) === 30,
    );
    expect(onOwnedCell).toHaveLength(1);
    for (const u of engine.units) {
      expect(u.pos.y).toBeGreaterThan(INITIAL_WATER_LEVEL + 1);
      expect(Number.isFinite(u.pos.x)).toBe(true);
      expect(Number.isFinite(u.pos.z)).toBe(true);
    }
    // Team 1 units all stay on Team 1's owned region
    for (const u of team1Units) {
      const gx = Math.floor(u.pos.x);
      const gz = Math.floor(u.pos.z);
      expect(syntheticMask[gz * grid.sizeX + gx]).toBe(1);
    }

    // Mismatched existingOwnerMask length is safely ignored without throwing
    const badLengthMask = new Int8Array(10);
    const safeEngine = new MatchEngine(config, grid, badLengthMask);
    expect(safeEngine.units).toHaveLength(6);
  });
});
