import { describe, expect, it } from 'vitest';
import { practiceConfig } from '../../src/sim/game/Practice';
import { seaOf } from '../../src/sim/game/Types';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { getBoardPreset, stripBase, STRIP_MAP_IDS, STRIP_STYLE_GROUPS, STRIP_STYLE_LABELS, VoxelMaterial as M, type BiomeId, type MapSizeId, type SeaDepth, type StripStyleId } from '../../src/sim/core/Types';
import { createRng } from '../../src/sim/voxel/Prng';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { faultParts, stripFaults } from '../../src/sim/voxel/StripCheck';
import { drawStripTerrain, generateStrip, resolveStripStyle } from '../../src/sim/voxel/StripGenerator';
import { STRIP_SEA_MARGIN } from '../../src/sim/voxel/StripPlane';
import { reefSea } from '../../src/sim/voxel/StripLayouts';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const SIZES: MapSizeId[] = ['small', 'medium', 'large'];
const BIOMES: BiomeId[] = ['temperate', 'alpine', 'desert', 'volcanic'];
const Z = 4;

function make(style: StripStyleId, size: MapSizeId, seed: string, extra: { check?: boolean; sea?: SeaDepth; ropeAnchors?: boolean } = {}) {
  const board = getBoardPreset('side', size, extra.sea ?? 'normal');
  const water = board.initialWaterLevel;
  const grid = new VoxelGrid(board.sizeX, board.sizeY, board.sizeZ, { strip: true });
  const biome = BIOMES[Number(seed.split('-')[1]) % 4];
  generateStrip(grid, { seed, style, biome, waterLevel: water, ...extra });
  return { grid, water, biome, label: `${style} ${size} ${seed}` };
}

describe.each(STRIP_MAP_IDS)('%s', (style) => {
  const inside = stripBase(style) === 'grotto';

  it.each(SIZES)('%s: a sound map with 24 starts', (size) => {
    for (const seed of ['lay-0', 'lay-1', 'lay-2', 'lay-3']) {
      const { grid, water, label } = make(style, size, seed);
      const { sizeX: W, sizeY: H, sizeZ: D } = grid;
      const data = grid.rawData();
      expect(Buffer.compare(data, make(style, size, seed).grid.rawData()), label).toBe(0);
      expect(data.includes(255), label).toBe(false); // no ground left without a material
      for (let y = 0; y < H; y++) {
        const row = (z: number) => data.subarray((y * D + z) * W, (y * D + z + 1) * W);
        expect(Buffer.compare(row(0), row(D - 1)), `${label} y=${y}`).toBe(0);
      }
      for (let x = 0; x < W; x++) expect(grid.get(x, 0, Z), label).toBe(M.BEDROCK);
      expect(findSpawnPoints(grid, 24, water, createRng(seed)), label).toHaveLength(24);
      expect(grid.roofed, label).toBe(inside);
      if (inside) continue;
      for (let i = 0; i < STRIP_SEA_MARGIN - 1; i++) {
        for (const x of [i, W - 1 - i]) expect(grid.getSurfaceY(x, Z), label).toBeLessThan(water);
      }
      for (let x = 0; x < W; x++) expect(grid.getSurfaceY(x, Z), label).toBeLessThan(H - 2);
    }
  });

  it('works with deep and random seas and rope anchors', () => {
    for (const sea of ['deep', 'random'] as const) {
      const { grid, water, label } = make(style, 'small', 'lay-1', { sea, ropeAnchors: true });
      expect(grid.roofed, label).toBe(inside);
      expect(findSpawnPoints(grid, 24, water, createRng('s')), label).toHaveLength(24);
    }
  });

  it('is the same map with rope anchors on, plus rocks', () => {
    for (const seed of ['rope-0', 'rope-1', 'rope-2']) {
      const off = make(style, 'small', seed).grid.rawData();
      const on = make(style, 'small', seed, { ropeAnchors: true }).grid.rawData();
      expect(off.every((m, i) => m === M.AIR || on[i] === m), seed).toBe(true);
    }
  });

  it('mostly passes the check on the first draw', () => {
    for (const size of SIZES) {
      let passed = 0;
      for (let i = 0; i < 12; i++) {
        const { grid, water, biome } = make(style, size, `first-${i}`, { check: false });
        const { plane } = drawStripTerrain(grid.sizeX, grid.sizeY, { seed: `first-${i}`, style, biome, waterLevel: water });
        if (stripFaults(grid, plane, water, `first-${i}`) === 0) passed++;
      }
      expect(passed, size).toBeGreaterThanOrEqual(8);
    }
  });
});

describe('named maps', () => {
  it('are in the menu list once each, under names of their own', () => {
    const ids = STRIP_STYLE_GROUPS.flatMap((g) => g.ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(STRIP_MAP_IDS));
    expect(new Set(ids.map((id) => STRIP_STYLE_LABELS[id])).size).toBe(ids.length);
  });

  it('are never what Random picks, but are what their name picks', () => {
    for (let i = 0; i < 300; i++) expect(STRIP_MAP_IDS).not.toContain(resolveStripStyle('random', `n${i}`));
    for (const id of STRIP_MAP_IDS) expect(resolveStripStyle(id, 'n')).toBe(id);
  });

  it('keep the rules of the style they are built from: inside without sky weapons, or a deep sea', () => {
    for (const id of STRIP_MAP_IDS) {
      const cfg = { ...practiceConfig('rules-1', 'side'), practice: undefined, stripStyle: id };
      expect(seaOf(cfg), id).toBe(stripBase(id) === 'lagoon' ? 'deep' : 'normal');
      if (stripBase(id) !== 'grotto') continue;
      const engine = new MatchEngine(cfg);
      expect(engine.grid.roofed, id).toBe(true);
      expect(engine.teams.every((t) => t.ammo.airstrike === 0), id).toBe(true);
    }
  });
});

describe('the map check', () => {
  const W = 192;
  const H = 72;
  const WATER = 6;
  /** A map of ground tops, as a grid and as its bare plane. */
  function map(top: (x: number) => number) {
    const grid = new VoxelGrid(W, H, 8, { strip: true });
    const bare = new Uint8Array(W * H);
    for (let x = 0; x < W; x++) for (let y = 0; y <= top(x); y++) {
      grid.set(x, y, Z, M.ROCK);
      bare[y * W + x] = M.ROCK;
    }
    return faultParts(grid, bare, WATER, 'check').map((v) => v > 0);
  }
  const sea = (x: number) => x < 12 || x > W - 13;

  it('passes rolling hills', () => {
    expect(map((x) => (sea(x) ? 2 : Math.round(20 + 8 * Math.sin(x / 9))))).toEqual([false, false, false, false]);
  });
  it('fails a long level slab', () => {
    expect(map((x) => (sea(x) ? 2 : 20))).toEqual([false, false, false, true]);
  });
  it('fails when every ball would start in one corner, or has nowhere to start', () => {
    expect(map((x) => (x > 20 && x < 55 ? 14 + (x % 6) : 2))[1]).toBe(true);
    expect(map(() => 2)[0]).toBe(true);
  });
  it('fails a map of ledges', () => {
    expect(map((x) => (sea(x) ? 2 : Math.floor(x / 7) % 2 ? 14 : 26))[2]).toBe(true);
  });
});

it('the Reef ends below the surface, in every sea', () => {
  for (const sea of ['normal', 'deep'] as const) {
    const { grid, water } = make('reef', 'small', 'reef-1', { sea });
    const [a, b] = reefSea(grid.sizeX);
    const tops = new Set<number>();
    for (let x = a + 6; x < b - 6; x++) {
      const y = grid.getSurfaceY(x, Z);
      expect(y).toBeLessThan(water - 2);
      tops.add(y);
    }
    expect(tops.size).toBeGreaterThan(1); // pillars, and sea between them
  }
});
