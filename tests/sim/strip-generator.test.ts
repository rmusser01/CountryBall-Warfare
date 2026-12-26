import { describe, expect, it } from 'vitest';
import { STRIP_STYLE_LABELS, VoxelMaterial, type BiomeId, type StripStyleId } from '../../src/sim/game/Types';
import { drawStripTerrain, generateStrip, resolveStripStyle } from '../../src/sim/voxel/StripGenerator';
import { STRIP_SEA_MARGIN } from '../../src/sim/voxel/StripPlane';
import type { StructureKind } from '../../src/sim/voxel/Structures';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

// STRIP_SIZE_PRESETS arrives in Task 6; these are its small, medium and large strips.
const SIZES = [
  { sizeX: 192, sizeY: 72, waterLevel: 6 },
  { sizeX: 256, sizeY: 80, waterLevel: 7 },
  { sizeX: 352, sizeY: 96, waterLevel: 8 },
];
const STYLES: StripStyleId[] = ['spires', 'construction', 'cavern'];
const SEEDS = ['strip-a', 'strip-b', 'strip-c'];
const BIOMES: BiomeId[] = ['temperate', 'alpine', 'desert', 'volcanic'];
const KINDS: StructureKind[] = ['spire', 'arch', 'overhang', 'floating', 'girder'];

type Size = (typeof SIZES)[number];
const make = (size: Size, style: StripStyleId, seed: string, biome: BiomeId) => {
  const grid = new VoxelGrid(size.sizeX, size.sizeY, 8, { strip: true });
  const { structures } = generateStrip(grid, { seed, style, biome, waterLevel: size.waterLevel });
  return { grid, structures };
};

const cases = SIZES.flatMap((size) =>
  STYLES.flatMap((style) =>
    SEEDS.map((seed, i) => {
      const biome = BIOMES[i % BIOMES.length];
      return { size, style, seed, biome, label: `${size.sizeX} ${style} ${seed}`, ...make(size, style, seed, biome) };
    }),
  ),
);

const zp = (g: VoxelGrid) => Math.floor(g.planeZ);
const isLand = (g: VoxelGrid, x: number, waterLevel: number) => g.getSurfaceY(x, zp(g)) > waterLevel;

/** A dry solid floor, at least 4 air blocks, then a solid roof. */
function roofedPocket(g: VoxelGrid, x: number, waterLevel: number): boolean {
  let floor = -1;
  for (let y = 0; y < g.sizeY; y++) {
    if (!g.isSolid(x, y, zp(g))) continue;
    if (floor >= waterLevel && y - floor - 1 >= 4) return true;
    floor = y;
  }
  return false;
}

describe('generateStrip', () => {
  it('keeps every z slice identical', () => {
    for (const c of cases) {
      const data = c.grid.rawData();
      const { sizeX, sizeY, sizeZ } = c.grid;
      for (let y = 0; y < sizeY; y++) {
        const base = data.subarray(y * sizeZ * sizeX, (y * sizeZ + 1) * sizeX);
        for (let z = 1; z < sizeZ; z++) {
          const row = data.subarray((y * sizeZ + z) * sizeX, (y * sizeZ + z + 1) * sizeX);
          expect(Buffer.compare(base, row), `${c.label} y=${y} z=${z}`).toBe(0);
        }
      }
    }
  });

  it('is deterministic per seed and style, and different seeds differ', () => {
    for (const c of cases) {
      const again = make(c.size, c.style, c.seed, c.biome);
      expect(Buffer.compare(again.grid.rawData(), c.grid.rawData()), c.label).toBe(0);
      expect(again.structures).toEqual(c.structures);
    }
    for (const size of SIZES)
      for (const style of STYLES) {
        const a = make(size, style, 'strip-a', 'temperate').grid.rawData();
        const b = make(size, style, 'strip-b', 'temperate').grid.rawData();
        expect(Buffer.compare(a, b), `${size.sizeX} ${style}`).not.toBe(0);
      }
  });

  it('places every structure kind in every style, and construction has at least 4 girders', () => {
    for (const c of cases) {
      for (const kind of KINDS) expect(c.structures.some((s) => s.kind === kind), `${c.label} ${kind}`).toBe(true);
      if (c.style === 'construction') {
        expect(c.structures.filter((s) => s.kind === 'girder').length, c.label).toBeGreaterThanOrEqual(4);
        // and they are in the ground, not only in the list: nothing else is steel
        const steel = c.grid.rawData().filter((v) => v === VoxelMaterial.STEEL).length;
        expect(steel / c.grid.sizeZ, c.label).toBeGreaterThanOrEqual(4 * 4);
      }
    }
  });

  it('raises land above the water, with open sea at both ends', () => {
    for (const c of cases) {
      const { grid, size } = c;
      let land = 0;
      for (let x = 0; x < grid.sizeX; x++) if (isLand(grid, x, size.waterLevel)) land++;
      expect(land / grid.sizeX, c.label).toBeGreaterThanOrEqual(0.5);
      for (let i = 0; i < STRIP_SEA_MARGIN; i++)
        for (const x of [i, grid.sizeX - 1 - i])
          expect(grid.getSurfaceY(x, zp(grid)), `${c.label} x=${x}`).toBeLessThan(size.waterLevel);
    }
  });

  it('keeps the bare land walkable: the longest run of steps of 2 or less covers 60% of it', () => {
    for (const size of SIZES)
      for (const style of STYLES)
        for (const seed of SEEDS) {
          const { top } = drawStripTerrain(size.sizeX, size.sizeY, { seed, style, biome: 'temperate', ...size });
          let land = 0;
          let run = 0;
          let best = 0;
          for (let x = STRIP_SEA_MARGIN; x < size.sizeX - STRIP_SEA_MARGIN; x++) {
            if (top[x] <= size.waterLevel) {
              run = 0;
              continue;
            }
            land++;
            run = run > 0 && Math.abs(top[x] - top[x - 1]) <= 2 ? run + 1 : 1;
            best = Math.max(best, run);
          }
          expect(best / land, `${size.sizeX} ${style} ${seed}`).toBeGreaterThanOrEqual(0.6);
        }
  });

  it('leaves the top two rows empty', () => {
    for (const c of cases)
      for (let x = 0; x < c.grid.sizeX; x++)
        expect(c.grid.getSurfaceY(x, zp(c.grid)), `${c.label} x=${x}`).toBeLessThan(c.grid.sizeY - 2);
  });

  it('roofs a walkable cave over at least 40% of the land in a cavern', () => {
    for (const c of cases.filter((k) => k.style === 'cavern')) {
      let land = 0;
      let roofed = 0;
      let run = 0;
      let longest = 0;
      for (let x = 0; x < c.grid.sizeX; x++) {
        if (!isLand(c.grid, x, c.size.waterLevel)) {
          run = 0;
          continue;
        }
        land++;
        const under = roofedPocket(c.grid, x, c.size.waterLevel);
        if (under) roofed++;
        run = under ? run + 1 : 0;
        longest = Math.max(longest, run);
      }
      expect(roofed / land, c.label).toBeGreaterThanOrEqual(0.4);
      // one real cave to walk into, not a scatter of nooks
      expect(longest / land, c.label).toBeGreaterThanOrEqual(0.2);
    }
  });

  it('fills with the biome materials over bedrock', () => {
    const top: Record<BiomeId, VoxelMaterial> = {
      temperate: VoxelMaterial.GRASS,
      alpine: VoxelMaterial.SNOW,
      desert: VoxelMaterial.SAND,
      volcanic: VoxelMaterial.CHARRED,
    };
    for (const c of cases) {
      let biomeTop = false;
      for (let x = 0; x < c.grid.sizeX; x++) {
        expect(c.grid.get(x, 0, 0), c.label).toBe(VoxelMaterial.BEDROCK);
        if (c.grid.get(x, c.grid.getSurfaceY(x, 0), 0) === top[c.biome]) biomeTop = true;
      }
      expect(biomeTop, `${c.label} ${c.biome}`).toBe(true);
    }
  });

  it('requires a strip grid', () => {
    expect(() =>
      generateStrip(new VoxelGrid(64, 32, 64), { seed: 's', style: 'spires', biome: 'temperate', waterLevel: 6 }),
    ).toThrow();
  });
});

describe('resolveStripStyle', () => {
  it('passes explicit styles through and resolves random stably', () => {
    for (const style of STYLES) expect(resolveStripStyle(style, 'any')).toBe(style);
    for (const seed of SEEDS) {
      expect(resolveStripStyle('random', seed)).toBe(resolveStripStyle(undefined, seed));
      expect(resolveStripStyle('random', seed)).toBe(resolveStripStyle('random', seed));
    }
  });

  it('covers every style but the Lagoon over 60 seeds', () => {
    const seen = new Set(Array.from({ length: 60 }, (_, i) => resolveStripStyle('random', `style-${i}`)));
    expect([...seen].sort()).toEqual([...STYLES, 'stacks', 'islands', 'grotto', 'twin_forts'].sort());
  });

  it('labels the styles', () => {
    expect(STRIP_STYLE_LABELS).toMatchObject({
      random: 'Random',
      spires: 'Spire field',
      construction: 'Construction site',
      cavern: 'Cavern',
      stacks: 'Sea stacks',
      islands: 'Split islands',
      grotto: 'Grotto',
      twin_forts: 'Twin forts',
      lagoon: 'Lagoon',
    });
  });
});
