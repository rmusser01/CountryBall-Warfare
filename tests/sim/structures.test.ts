import { describe, expect, it } from 'vitest';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { createRng } from '../../src/sim/voxel/Prng';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import {
  archProfile,
  floatingProfile,
  girderProfile,
  overhangProfile,
  placeStructures,
  spireProfile,
  stampProfile,
  type GirderShape,
  type Profile2D,
  type StructureKind,
} from '../../src/sim/voxel/Structures';

const SEEDS = Array.from({ length: 20 }, (_, i) => `struct-${i}`);
const SHAPES: GirderShape[] = ['tower', 'crane', 'scaffold', 'bridge'];
const solid = (p: Profile2D) => p.cells.reduce((n, c) => n + (c ? 1 : 0), 0);
const sane = (p: Profile2D) => {
  expect(p.width).toBeGreaterThan(0);
  expect(p.height).toBeGreaterThan(0);
  expect(p.cells.length).toBe(p.width * p.height);
  expect(solid(p)).toBeGreaterThan(0);
};

describe('profile makers', () => {
  it('never return an empty or malformed profile', () => {
    for (const s of SEEDS) {
      sane(spireProfile(createRng(s), 14));
      sane(archProfile(createRng(s), 14, 10));
      sane(overhangProfile(createRng(s), 7, 1));
      sane(overhangProfile(createRng(s), 7, -1));
      sane(floatingProfile(createRng(s), 10));
      for (const shape of SHAPES) sane(girderProfile(createRng(s), shape, 10, 18));
    }
  });

  it('girders are steel only, one cell thick and mostly air', () => {
    for (const s of SEEDS)
      for (const shape of SHAPES) {
        const p = girderProfile(createRng(s), shape, 10, 18);
        for (const c of p.cells) expect([0, VoxelMaterial.STEEL]).toContain(c);
        for (let y = 0; y < p.height - 1; y++)
          for (let x = 0; x < p.width - 1; x++) {
            const i = y * p.width + x;
            expect(p.cells[i] && p.cells[i + 1] && p.cells[i + p.width] && p.cells[i + p.width + 1]).toBeFalsy();
          }
        expect(solid(p)).toBeLessThanOrEqual(p.width * p.height * 0.7);
      }
  });

  it('girders are one connected piece', () => {
    for (const s of SEEDS)
      for (const shape of SHAPES)
        for (const [w, h] of [
          [10, 18],
          [14, 26],
        ]) {
          const p = girderProfile(createRng(s), shape, w, h);
          const seen = new Set<number>();
          const start = p.cells.findIndex((c) => c > 0);
          const stack = [start];
          seen.add(start);
          while (stack.length) {
            const i = stack.pop()!;
            const x = i % p.width;
            const y = Math.floor(i / p.width);
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) {
                const nx = x + dx;
                const ny = y + dy;
                const j = ny * p.width + nx;
                if (nx >= 0 && nx < p.width && ny >= 0 && ny < p.height && p.cells[j] && !seen.has(j)) {
                  seen.add(j);
                  stack.push(j);
                }
              }
          }
          expect(seen.size).toBe(solid(p));
        }
  });

  it('arches leave room to walk under the middle of the span', () => {
    for (const s of SEEDS) {
      const p = archProfile(createRng(s), 14, 10);
      const x = Math.floor(p.width / 2);
      let air = 0;
      for (let y = 0; y < p.height; y++) if (!p.cells[y * p.width + x]) air++;
      expect(air).toBeGreaterThanOrEqual(5);
    }
  });
});

describe('stampProfile', () => {
  it('writes the full depth of a strip', () => {
    const grid = new VoxelGrid(20, 20, 8, { strip: true });
    const p = spireProfile(createRng('stamp'), 10);
    stampProfile(grid, p, 4, 3);
    const x = 4 + Math.floor(p.width / 2);
    for (let z = 0; z < 8; z++) expect(grid.get(x, 3, z)).toBe(VoxelMaterial.ROCK);
  });
});

describe('placeStructures', () => {
  const keepClearX: Array<[number, number]> = [
    [0, 11],
    [244, 255],
  ];

  const heavy: Partial<Record<StructureKind, number>> = {
    spire: 4,
    arch: 3,
    overhang: 4,
    floating: 3,
    girder: 4,
  };
  const flat = (seed: string, m: Partial<Record<StructureKind, number>>) => {
    const grid = new VoxelGrid(256, 80, 8, { strip: true });
    for (let x = 0; x < 256; x++) for (let y = 0; y < 20; y++) grid.set(x, y, 0, VoxelMaterial.ROCK);
    return {
      grid,
      placed: placeStructures(grid, createRng(seed), m, {
        waterLevel: 7,
        groundY: () => 20,
        keepClearX,
      }),
    };
  };

  it('places every requested kind at least once, even in a heavy mix', () => {
    for (const s of SEEDS) {
      const { placed } = flat(s, heavy);
      for (const kind of Object.keys(heavy) as StructureKind[]) expect(placed.some((q) => q.kind === kind)).toBe(true);
    }
  });

  it('still places 4 girders next to one of every other kind', () => {
    for (const s of SEEDS) {
      const { placed } = flat(s, {
        spire: 1,
        arch: 1,
        overhang: 1,
        floating: 1,
        girder: 4,
      });
      expect(placed.filter((q) => q.kind === 'girder').length).toBeGreaterThanOrEqual(4);
    }
  });

  it('places a clean, reachable set on 20 seeds', () => {
    for (const s of SEEDS) {
      const grid = new VoxelGrid(256, 80, 8, { strip: true });
      for (let x = 0; x < 256; x++) for (let y = 0; y < 20; y++) grid.set(x, y, 0, VoxelMaterial.ROCK);
      const placed = placeStructures(grid, createRng(s), heavy, {
        waterLevel: 7,
        groundY: () => 20,
        keepClearX,
      });
      for (const [i, a] of placed.entries()) {
        expect(a.x0).toBeGreaterThanOrEqual(0);
        expect(a.x0 + a.width).toBeLessThanOrEqual(256);
        expect(a.y0).toBeGreaterThan(7);
        expect(a.y0 + a.height).toBeLessThanOrEqual(80);
        for (const [lo, hi] of keepClearX) expect(a.x0 > hi || a.x0 + a.width - 1 < lo).toBe(true);
        for (const b of placed.slice(i + 1))
          expect(
            a.x0 + a.width <= b.x0 || b.x0 + b.width <= a.x0 || a.y0 + a.height <= b.y0 || b.y0 + b.height <= a.y0,
          ).toBe(true);
      }
      for (const kind of Object.keys(heavy) as StructureKind[])
        expect(placed.filter((q) => q.kind === kind).length).toBeGreaterThanOrEqual(1);
      for (let x = 0; x < 256; x++) for (let y = 78; y < 80; y++) expect(grid.get(x, y, 0)).toBe(VoxelMaterial.AIR);
      let open = 0;
      for (let x = 0; x < 256; x++) if ([20, 21, 22].every((y) => grid.get(x, y, 0) === VoxelMaterial.AIR)) open++;
      expect(open / 256).toBeGreaterThanOrEqual(0.85);
    }
  });
});
