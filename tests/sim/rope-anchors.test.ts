import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { spawnParachuteCrate } from '../../src/sim/game/engine/Items';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  getBoardPreset,
  VoxelMaterial,
  type MapSizeId,
  type MatchConfig,
  type StripStyleId,
  type TeamConfig,
} from '../../src/sim/game/Types';
import { ROPE_REACH } from '../../src/sim/physics/RopePhysics';
import { createRng } from '../../src/sim/voxel/Prng';
import { addRopeAnchors, groundWithoutAnchor } from '../../src/sim/voxel/RopeAnchors';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { drawStripTerrain, generateStrip } from '../../src/sim/voxel/StripGenerator';
import { STRIP_SEA_MARGIN } from '../../src/sim/voxel/StripPlane';
import type { PlacedStructure } from '../../src/sim/voxel/Structures';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { cpuMs } from '../cpu-time';

const STYLES: StripStyleId[] = ['spires', 'construction', 'cavern'];
const SIZES: MapSizeId[] = ['small', 'medium', 'large'];
const SEEDS = Array.from({ length: 10 }, (_, i) => `anchor-${i}`);

/** `rawData()` of the generator before rope anchors existed (commit df9adc0), temperate biome. */
const BEFORE: Record<string, string> = {
  'spires small a': 'e4d425415b95be412ca740ebe4ed29126a6cdd18',
  'spires small b': '6cd992a8c5bf70318b3cdf4a5738258ba5eb0d3d',
  'spires small c': '7aa4a5776065c3939908c4ba82b46aebf7fa0218',
  'spires medium a': 'd84aa831b4b0d234150b1f00d0bcd3f9f8d48edf',
  'spires medium b': 'bba396c5bdc74929afaf3850569048d32473f8f9',
  'spires medium c': '5f0bf50583f2c089830c310c107139d43d052e7b',
  'construction small a': '36a2548e89cec45a2633804fb7e7ca556ad50edf',
  'construction small b': '980c94d52fa8e88af94fbbf2e55c046cb53abd84',
  'construction small c': 'eca2ae9ea7e6087564132b0f71461ffc3d9b8719',
  'construction medium a': 'f3b53ab1fa32a99407aff638f6ad94c2cec4635c',
  'construction medium b': 'ebd2f9b75ca2f80b1d1b6efd54ead9d2de1320c8',
  'construction medium c': '3b8d6dfa79dacf0ec2884a92ad318ba3bd05890a',
  'cavern small a': '01981606487732400863dc0a50e76e3fcb7fe2b1',
  'cavern small b': '83a1278dbd7c63968a77c3e0a9b360bb0167597b',
  'cavern small c': 'e96e5a9f6b9e757f239e3c7381e2a4f18f5880ad',
  'cavern medium a': 'a508bed1058a8e1dcd3be6b9b42212da60f20393',
  'cavern medium b': 'e75fa22466e54f4fda324c015a06a7318dd2adc9',
  'cavern medium c': '4713994b3b26f8fc37bb1278d3c1d19d2e91124f',
};

function make(style: StripStyleId, size: MapSizeId, seed: string, ropeAnchors?: boolean) {
  const preset = getBoardPreset('side', size);
  const grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ, { strip: true });
  const waterLevel = preset.initialWaterLevel;
  const opts = { seed, style, biome: 'temperate' as const, waterLevel };
  const { structures } = generateStrip(grid, { ...opts, ropeAnchors });
  const { plane } = drawStripTerrain(preset.sizeX, preset.sizeY, opts);
  const isLand = (x: number, y: number) => plane[y * preset.sizeX + x] !== 0;
  return { grid, structures, isLand, waterLevel, label: `${style} ${size} ${seed}` };
}

let cache: ReturnType<typeof make>[] | undefined;
const anchored = () =>
  (cache ??= STYLES.flatMap((style) => SIZES.flatMap((size) => SEEDS.map((seed) => make(style, size, seed, true)))));

/** 4 clear rows beneath the rock, and nothing solid beside it or on top. */
function expectClearAround(grid: VoxelGrid, r: PlacedStructure, label: string): void {
  for (let x = r.x0 - 1; x <= r.x0 + r.width; x++)
    for (let y = r.y0 - 4; y <= r.y0 + r.height; y++) {
      const inside = x >= r.x0 && x < r.x0 + r.width && y >= r.y0 && y < r.y0 + r.height;
      if (!inside) expect(grid.isSolid(x, y, 4), `${label} rock ${r.x0},${r.y0} at ${x},${y}`).toBe(false);
    }
}

describe('groundWithoutAnchor on a hand-made strip', () => {
  const WATER = 4;
  const GROUND = 10; // first clear row over the flat floor
  const BALL_Y = GROUND + 0.9;

  /** A flat floor from x 0 to 95, nothing above it. */
  function flat(): VoxelGrid {
    const g = new VoxelGrid(96, 64, 8, { strip: true });
    fill(g, 0, 95, 0, GROUND - 1);
    return g;
  }
  function fill(g: VoxelGrid, x0: number, x1: number, y0: number, y1: number): void {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) g.set(x, y, 4, VoxelMaterial.ROCK);
  }
  const everything = () => true;
  const listed = (g: VoxelGrid, x: number, y = GROUND, isLand: (x: number, y: number) => boolean = everything) =>
    groundWithoutAnchor(g, WATER, isLand).some((s) => s.x === x && s.y === y);

  it('lists open ground, and not ground with a block overhead', () => {
    const g = flat();
    fill(g, 20, 22, 25, 25);
    expect(listed(g, 21)).toBe(false);
    expect(listed(g, 70)).toBe(true);
  });

  it('counts a block up to the rope reach away, and no farther', () => {
    const last = Math.floor(BALL_Y + ROPE_REACH);
    const near = flat();
    fill(near, 40, 40, last, last);
    expect(listed(near, 40)).toBe(false);
    const far = flat();
    fill(far, 40, 40, last + 1, last + 1);
    expect(listed(far, 40)).toBe(true);
  });

  it('wants the block at 30 degrees or more above level', () => {
    const g = flat();
    fill(g, 60, 60, GROUND + 5, GROUND + 5); // 20 blocks across, about 14 degrees up from x 40
    expect(listed(g, 40)).toBe(true);
    expect(listed(g, 55)).toBe(false);
  });

  it('exempts a tunnel too low to hold a rope, but not ground with one free ray', () => {
    const tunnel = flat();
    fill(tunnel, 40, 50, GROUND + 2, GROUND + 2);
    expect(listed(tunnel, 45)).toBe(false);
    const mouth = flat();
    fill(mouth, 40, 45, GROUND + 2, GROUND + 2);
    expect(listed(mouth, 45)).toBe(true);
  });

  it('counts the land under a structure, and not the top of the structure', () => {
    const g = flat();
    fill(g, 40, 40, GROUND, GROUND + 2); // a post
    fill(g, 40, 45, GROUND + 2, GROUND + 2); // with an arm, too low and short to hold a rope from below
    const isLand = (_x: number, y: number) => y < GROUND;
    expect(listed(g, 45, GROUND, isLand)).toBe(true);
    expect(listed(g, 43, GROUND + 3, isLand)).toBe(false);
  });

  it('skips the sea margins, water and ground near the top', () => {
    const g = flat();
    expect(listed(g, STRIP_SEA_MARGIN - 1)).toBe(false);
    expect(listed(g, STRIP_SEA_MARGIN)).toBe(true);
    expect(listed(g, 96 - STRIP_SEA_MARGIN)).toBe(false);
    expect(groundWithoutAnchor(g, GROUND + 1, everything)).toEqual([]);
    fill(g, 30, 30, GROUND, 42); // top at row 43: 21 below the top of the map
    fill(g, 80, 80, GROUND, 43); // top at row 44: 20 below
    expect(listed(g, 30, 43)).toBe(true);
    expect(listed(g, 80, 44)).toBe(false);
  });
});

describe('rope anchors', () => {
  it('off, or not given, is exactly today\'s map', () => {
    for (const [label, hash] of Object.entries(BEFORE)) {
      const [style, size, seed] = label.split(' ') as [StripStyleId, MapSizeId, string];
      for (const off of [undefined, false]) {
        const { grid } = make(style, size, seed, off);
        expect(createHash('sha1').update(grid.rawData()).digest('hex'), `${label} ${off}`).toBe(hash);
      }
    }
  });

  it('with anchors on, no walkable ground is out of reach', () => {
    for (const c of anchored()) expect(groundWithoutAnchor(c.grid, c.waterLevel, c.isLand), c.label).toEqual([]);
  });

  it('the same seed gives the same map', () => {
    for (const style of STYLES) {
      const a = make(style, 'medium', 'same', true);
      const b = make(style, 'medium', 'same', true);
      expect(Buffer.compare(a.grid.rawData(), b.grid.rawData()), style).toBe(0);
      expect(a.structures).toEqual(b.structures);
    }
  });

  it('only adds rocks to the map: at most 7 wide, covering at most 20% of the strip, clear all round', () => {
    let total = 0;
    for (const c of anchored()) {
      const [style, size, seed] = c.label.split(' ') as [StripStyleId, MapSizeId, string];
      const off = make(style, size, seed);
      expect(c.structures.slice(0, off.structures.length), c.label).toEqual(off.structures);
      const rocks = c.structures.slice(off.structures.length);
      total += rocks.length;

      const columns = new Set<number>();
      for (const r of rocks) {
        expect(r.width, c.label).toBeGreaterThanOrEqual(5);
        expect(r.width, c.label).toBeLessThanOrEqual(7);
        for (let x = r.x0; x < r.x0 + r.width; x++) columns.add(x);
        expect(r.x0, c.label).toBeGreaterThanOrEqual(0);
        expect(r.x0 + r.width, c.label).toBeLessThanOrEqual(c.grid.sizeX);
        // The top 3 rows of the map stay empty.
        expect(r.y0 + r.height, c.label).toBeLessThanOrEqual(c.grid.sizeY - 3);
        expectClearAround(c.grid, r, c.label);
      }
      expect(columns.size, c.label).toBeLessThanOrEqual(c.grid.sizeX * 0.2);

      // Outside the rocks, nothing differs from the map without anchors, in any z slice.
      const a = c.grid.rawData();
      const b = off.grid.rawData();
      const { sizeX, sizeZ } = c.grid;
      let stray = 0;
      for (let i = 0; i < a.length; i++) {
        if (a[i] === b[i]) continue;
        const x = i % sizeX;
        const y = Math.floor(i / (sizeX * sizeZ));
        if (!rocks.some((r) => x >= r.x0 && x < r.x0 + r.width && y >= r.y0 && y < r.y0 + r.height)) stray++;
      }
      expect(stray, c.label).toBe(0);
    }
    expect(total).toBeGreaterThan(0);
  });

  /** A map with anchors on, and the rocks they added. */
  const withRocks = (style: StripStyleId, size: MapSizeId, seed: string) => {
    const on = make(style, size, seed, true);
    const rocks = on.structures.slice(make(style, size, seed).structures.length);
    expect(rocks.length, on.label).toBeGreaterThan(0);
    const overSea = rocks.filter((r) => r.x0 < STRIP_SEA_MARGIN || r.x0 + r.width > on.grid.sizeX - STRIP_SEA_MARGIN);
    return { ...on, rocks, overSea };
  };

  it('hangs a rock over the sea where nothing over land can serve', () => {
    // Land at the left end of this map has nothing else in reach.
    const { overSea } = withRocks('spires', 'small', 'anchor-0');
    expect(overSea.length).toBeGreaterThan(0);
    for (const r of overSea) expect(r.x0).toBeGreaterThanOrEqual(0);
  });

  it('keeps the sea clear where a rock over land can serve', () => {
    // On the first map a random try, and on the second the fallback scan, would reach over the sea if allowed to.
    expect(withRocks('spires', 'small', 's0').overSea).toEqual([]);
    expect(withRocks('cavern', 'medium', 's1').overSea).toEqual([]);
  });

  it('judges the fallback rock by the real rays, not by its centre', () => {
    // On this map a spot is only held by a rock whose centre no rope from there would meet.
    const on = withRocks('spires', 'large', 's69');
    expect(groundWithoutAnchor(on.grid, on.waterLevel, on.isLand)).toEqual([]);
  });

  it('never puts a later rock close under an earlier one', () => {
    // On this map the best rock for a later spot would sit right under one already placed.
    const on = withRocks('construction', 'small', 's1');
    for (const r of on.rocks) expectClearAround(on.grid, r, on.label);
  });

  it('stops at the cover limit, even when a wider rock would fit', () => {
    // 34 columns: 10 between the margins, and 20% of the strip is 6.
    for (let seed = 0; seed < 20; seed++) {
      const grid = new VoxelGrid(34, 64, 8, { strip: true });
      for (let x = 0; x < 34; x++) for (let y = 0; y < 10; y++) grid.set(x, y, 4, VoxelMaterial.ROCK);
      const rocks = addRopeAnchors(grid, createRng(seed), 4, (_x, y) => y < 10);
      const columns = new Set(rocks.flatMap((r) => Array.from({ length: r.width }, (_, i) => r.x0 + i)));
      expect(rocks.length, `seed ${seed}`).toBeGreaterThan(0);
      expect(columns.size, `seed ${seed}`).toBeLessThanOrEqual(6);
    }
  });

  it('spawns still work', () => {
    for (const c of anchored()) {
      const pts = findSpawnPoints(c.grid, 24, c.waterLevel, createRng(`${c.label}-spawn`));
      expect(pts, c.label).toHaveLength(24);
      for (const p of pts) {
        const x = Math.floor(p.x);
        expect(c.grid.isSolid(x, p.y - 1, 4), c.label).toBe(true);
        for (let h = 0; h < 4; h++) expect(c.grid.isSolid(x, p.y + h, 4), c.label).toBe(false);
        expect(p.y - 1, c.label).toBeGreaterThanOrEqual(c.waterLevel + 2);
      }
    }
  });

  const team = (name: string): TeamConfig => ({
    name,
    color: '#f00',
    isCpu: false,
    cpuDifficulty: 'normal',
    nations: ['poland', 'usa', 'uk', 'italy', 'france', 'germany'],
  });
  const match = (style: StripStyleId, size: MapSizeId, seed: string) =>
    new MatchEngine({
      seed,
      preset: 'shattered_archipelago',
      biome: 'temperate',
      gameMode: 'side',
      stripStyle: style,
      ropeAnchors: true,
      mapSize: size,
      turnSeconds: 45,
      retreatSeconds: 5,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [team('A'), team('B'), team('C'), team('D')],
    } satisfies MatchConfig);
  const dropCrate = (engine: MatchEngine) => {
    (engine.crates as unknown[]).length = 0;
    expect(spawnParachuteCrate(engine)).toBe(true);
    return engine.crates[0];
  };

  it('no ball or crate of a match starts on an added rock', () => {
    const onRock: string[] = [];
    for (const style of STYLES)
      for (const size of SIZES)
        for (const seed of SEEDS.slice(0, 4)) {
          const { rocks, label } = withRocks(style, size, seed);
          const engine = match(style, size, seed);
          const check = (what: string, pos: { x: number; y: number }) => {
            const x = Math.floor(pos.x);
            let y = Math.floor(pos.y);
            while (y > 0 && !engine.grid.isSolid(x, y, 4)) y--;
            if (rocks.some((r) => x >= r.x0 && x < r.x0 + r.width && y >= r.y0 && y < r.y0 + r.height))
              onRock.push(`${label} ${what} ${x},${y}`);
          };
          expect(engine.units, label).toHaveLength(24);
          for (const u of engine.units) check('ball', u.pos);
          for (let i = 0; i < 20; i++) check('crate', dropCrate(engine).pos);
        }
    expect(onRock).toEqual([]);
  });

  it('a crate with no open spot drops on the highest column that is not a rock', () => {
    const engine = match('spires', 'small', 'anchor-0');
    const { grid, waterLevel } = engine;
    grid.rawData().fill(VoxelMaterial.AIR);
    // Floor under a stepped roof (no pad on top of it), and a marked rock over the left end, highest of all.
    for (let x = 0; x < grid.sizeX; x++) {
      for (let y = 0; y < waterLevel + 5; y++) grid.set(x, y, 4, VoxelMaterial.ROCK);
      if (x >= 8 && x < grid.sizeX - 8) grid.set(x, waterLevel + 15 + (x % 2), 4, VoxelMaterial.ROCK);
    }
    grid.structureColumns = new Uint8Array(grid.sizeX * grid.sizeZ);
    for (let x = 0; x < 7; x++) {
      grid.set(x, waterLevel + 30, 4, VoxelMaterial.ROCK);
      for (let z = 0; z < grid.sizeZ; z++) grid.structureColumns[z * grid.sizeX + x] = 1;
    }
    const x = Math.floor(dropCrate(engine).pos.x);
    expect(x).toBeGreaterThanOrEqual(7);
    expect(grid.getSurfaceY(x, grid.planeZ)).toBe(waterLevel + 16);
  });

  it('the largest strip takes under 1 s of CPU time', () => {
    for (const style of STYLES) {
      const start = cpuMs();
      make(style, 'large', 'speed', true);
      expect(cpuMs() - start, style).toBeLessThan(1000);
    }
  });
});
