import { VoxelMaterial } from '../game/Types';
import type { Rng } from '../game/HazardSystem';
import type { VoxelGrid } from './VoxelGrid';

export type StructureKind = 'spire' | 'arch' | 'overhang' | 'floating' | 'girder';
export type GirderShape = 'tower' | 'crane' | 'scaffold' | 'bridge';

/** A 2D cross-section, row-major (`cells[y * width + x]`, y up). 0 is air. No strip assumptions: 3D maps can extrude or revolve it. */
export interface Profile2D {
  width: number;
  height: number;
  cells: Uint8Array;
}

export interface PlacedStructure {
  kind: StructureKind;
  x0: number;
  y0: number;
  width: number;
  height: number;
}

const ROCK = VoxelMaterial.ROCK;
const STEEL = VoxelMaterial.STEEL;

const ri = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));

function blank(width: number, height: number) {
  const p: Profile2D = { width, height, cells: new Uint8Array(width * height) };
  const put = (x: number, y: number, m: number): void => {
    if (x >= 0 && x < width && y >= 0 && y < height) p.cells[y * width + x] = m;
  };
  return { p, put };
}

export function spireProfile(rng: Rng, height: number): Profile2D {
  const h = Math.max(6, Math.floor(height));
  const base = Math.max(2, Math.floor(h / 4));
  const { p, put } = blank(base * 2 + 1, h);
  for (let y = 0; y < h; y++) {
    const half = Math.max(0, Math.round(base * (1 - y / h) + (rng() - 0.5)));
    for (let x = -half; x <= half; x++) put(base + x, y, ROCK);
  }
  return p;
}

export function archProfile(rng: Rng, span: number, height: number): Profile2D {
  const w = Math.max(8, Math.floor(span));
  const h = Math.max(8, Math.floor(height));
  const { p, put } = blank(w, h);
  const dip = Math.min(Math.floor(h / 3), 4 + ri(rng, 0, 1));
  for (let x = 0; x < w; x++) {
    const t = Math.abs((2 * x) / (w - 1) - 1);
    const top = h - 1 - Math.round(dip * t * t);
    const pillar = x < 2 || x >= w - 2;
    for (let y = pillar ? 0 : top - 1; y <= top; y++) put(x, y, ROCK);
  }
  return p;
}

export function overhangProfile(rng: Rng, reach: number, facing: 1 | -1): Profile2D {
  const r = Math.max(2, Math.floor(reach));
  const w = r + 3;
  const h = ri(rng, 7, 10);
  const { p, put } = blank(w, h);
  const wall = (x: number) => (facing === 1 ? x : w - 1 - x);
  for (let y = 0; y < h; y++) for (let x = 0; x < 3; x++) put(wall(x), y, ROCK);
  // Ledge on top, ragged underside, tapering towards the tip.
  for (let x = 3; x < w; x++) {
    const thick = Math.max(1, 3 - Math.floor(((x - 3) * 3) / r) + ri(rng, 0, 1));
    for (let k = 0; k < thick; k++) put(wall(x), h - 1 - k, ROCK);
  }
  return p;
}

export function floatingProfile(rng: Rng, width: number): Profile2D {
  const w = Math.max(5, Math.floor(width));
  const h = Math.max(3, Math.floor(w / 2));
  const { p, put } = blank(w, h);
  const a = w / 2;
  const cx = (w - 1) / 2;
  for (let x = 0; x < w; x++) {
    const dx = (x - cx) / a;
    const depth = Math.sqrt(Math.max(0, 1 - dx * dx));
    const top = h - 1 - Math.round((1 - depth) * h * 0.2);
    const bottom = Math.min(top, Math.max(0, Math.round((1 - depth) * (h - 1) * 0.8 + (rng() - 0.5))));
    for (let y = bottom; y <= top; y++) put(x, y, ROCK);
  }
  put(Math.floor(cx), Math.floor(h / 2), ROCK);
  return p;
}

export function girderProfile(rng: Rng, shape: GirderShape, width: number, height: number): Profile2D {
  const w = Math.max(6, Math.floor(width));
  const h = Math.max(8, Math.floor(height));
  const { p, put } = blank(w, h);
  const line = (x0: number, y0: number, x1: number, y1: number): void => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= n; i++) put(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), STEEL);
  };
  if (shape === 'tower') {
    line(0, 0, 0, h - 1);
    line(w - 1, 0, w - 1, h - 1);
    const step = ri(rng, 4, 6);
    // Bracing starts 3 rows up so the foot is two bare legs (keeps the ground open).
    for (let y = 3; y + step < h; y += step) {
      line(0, y, w - 1, y + step);
      line(w - 1, y, 0, y + step);
    }
  } else if (shape === 'crane') {
    const mast = ri(rng, 0, 1);
    line(mast, 0, mast, h - 1);
    line(mast, h - 1, w - 1, h - 1);
    line(mast, h - 2 - Math.floor(w / 2), w - 1, h - 1);
  } else if (shape === 'scaffold') {
    const gap = ri(rng, 4, 5);
    for (let x = 0; x < w; x += gap) line(x, 0, x, h - 1);
    for (let y = 0; y < h; y += gap) line(0, y, w - 1, y);
  } else {
    const reach = Math.max(4, Math.floor(w * 0.75));
    const deck = Math.floor(h / 2);
    const top = Math.min(h - 1, deck + 4);
    line(0, deck, reach - 1, deck);
    line(0, 0, 0, deck);
    line(reach - 1, 0, reach - 1, deck);
    line(0, top, reach - 1, top);
    for (let x = 0; x < reach - 1; x += 4) line(x, deck, Math.min(x + 4, reach - 1), top);
  }
  // Keep beams one cell thick: knock out the top-right cell of any 2x2 block.
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      if (p.cells[i] && p.cells[i + 1] && p.cells[i + w] && p.cells[i + w + 1]) p.cells[i + w + 1] = 0;
    }
  return p;
}

/** Writes the profile's solid cells with its bottom-left at (originX, originY). In a strip, `z` is ignored. */
export function stampProfile(grid: VoxelGrid, p: Profile2D, originX: number, originY: number, z?: number): void {
  const zz = grid.strip ? Math.floor(grid.planeZ) : (z ?? Math.floor(grid.sizeZ / 2));
  for (let y = 0; y < p.height; y++)
    for (let x = 0; x < p.width; x++) {
      const m = p.cells[y * p.width + x];
      if (m) grid.set(originX + x, originY + y, zz, m);
    }
}

const GIRDER_SHAPES: GirderShape[] = ['tower', 'crane', 'scaffold', 'bridge'];

export function placeStructures(
  grid: VoxelGrid,
  rng: Rng,
  mix: Partial<Record<StructureKind, number>>,
  opts: {
    waterLevel: number;
    groundY: (x: number) => number;
    keepClearX?: Array<[number, number]>;
  },
): PlacedStructure[] {
  const placed: PlacedStructure[] = [];
  const clear = opts.keepClearX ?? [];
  const maxTop = grid.sizeY - 3; // exclusive: nothing solid at y >= sizeY - 2
  // Columns with a structure in the 3 rows above the ground; capped so the land stays walkable.
  const blocked = new Set<number>();
  let land = 0;
  for (let x = 0; x < grid.sizeX; x++)
    if (opts.groundY(x) > opts.waterLevel && !clear.some(([a, b]) => x >= a && x <= b)) land++;
  const blockedCap = Math.floor(land * 0.15);

  const tryPlace = (kind: StructureKind): boolean => {
    for (let attempt = 0; attempt < 60; attempt++) {
      let p: Profile2D;
      if (kind === 'spire') p = spireProfile(rng, ri(rng, 10, 24));
      else if (kind === 'arch') p = archProfile(rng, ri(rng, 12, 20), ri(rng, 9, 14));
      else if (kind === 'overhang') p = overhangProfile(rng, ri(rng, 5, 10), rng() < 0.5 ? 1 : -1);
      else if (kind === 'floating') p = floatingProfile(rng, ri(rng, 6, 14));
      else p = girderProfile(rng, GIRDER_SHAPES[ri(rng, 0, 3)], ri(rng, 6, 14), ri(rng, 12, 26));

      const x0 = ri(rng, 0, grid.sizeX - p.width);
      const x1 = x0 + p.width - 1;
      if (clear.some(([a, b]) => x0 <= b && x1 >= a)) continue;
      let lo = Infinity;
      let hi = -Infinity;
      for (let x = x0; x <= x1; x++) {
        const g = opts.groundY(x);
        lo = Math.min(lo, g);
        hi = Math.max(hi, g);
      }
      if (lo <= opts.waterLevel) continue; // every column must be dry land
      // Grounded kinds sink one row into the lowest column; floating rocks hover well clear of the highest.
      const y0 = kind === 'floating' ? hi + 6 + ri(rng, 0, 12) : lo - 1;
      if (y0 + p.height > maxTop) continue;
      if (
        placed.some(
          (o) => x0 <= o.x0 + o.width - 1 && x1 >= o.x0 && y0 <= o.y0 + o.height - 1 && y0 + p.height - 1 >= o.y0,
        )
      )
        continue;
      const newlyBlocked: number[] = [];
      for (let x = x0; x <= x1; x++) {
        const g = opts.groundY(x);
        for (let y = Math.max(g, y0); y <= Math.min(g + 2, y0 + p.height - 1); y++)
          if (p.cells[(y - y0) * p.width + (x - x0)] && !blocked.has(x)) {
            newlyBlocked.push(x);
            break;
          }
      }
      if (blocked.size + newlyBlocked.length > blockedCap) continue;
      for (const x of newlyBlocked) blocked.add(x);
      stampProfile(grid, p, x0, y0);
      placed.push({ kind, x0, y0, width: p.width, height: p.height });
      return true;
    }
    return false;
  };

  // Round-robin so early kinds can't use up the shared near-ground budget: one of each first, then extras.
  const left = { ...mix };
  const kinds = Object.keys(mix) as StructureKind[];
  while (kinds.some((k) => (left[k] ?? 0) > 0)) {
    for (const k of kinds) {
      if ((left[k] ?? 0) <= 0) continue;
      left[k] = tryPlace(k) ? (left[k] ?? 0) - 1 : 0; // out of attempts: give this kind up
    }
  }
  return placed;
}
