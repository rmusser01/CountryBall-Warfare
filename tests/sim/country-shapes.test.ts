import { describe, expect, it } from 'vitest';
import {
  COUNTRY_MAP_IDS,
  type BiomeId,
  type CountryMapConfig,
  type CountryMapId,
} from '../../src/sim/game/Types';
import { ROSTER } from '../../src/sim/game/Roster';
import {
  hasSelfIntersection,
  polygonSignedArea,
  rasterizePolygonsIntoMask,
} from '../../src/sim/voxel/PolygonRasterizer';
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
