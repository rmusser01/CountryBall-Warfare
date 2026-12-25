/** Spires, arches, overhangs, floating rocks and girder frames on a finished 3D map, made from the Side View's 2D shapes. */
import { VoxelMaterial } from '../game/Types';
import type { Rng } from '../game/HazardSystem';
import {
  archProfile,
  floatingProfile,
  girderProfile,
  overhangProfile,
  spireProfile,
  type GirderShape,
  type Profile2D,
  type StructureKind,
} from './Structures';
import type { VoxelGrid } from './VoxelGrid';

/** Cells indexed `(y * d + z) * w + x`, y up. 0 is air. */
export interface Shape3D {
  w: number;
  h: number;
  d: number;
  cells: Uint8Array;
}

export interface Structure3D {
  kind: StructureKind;
  x0: number;
  y0: number;
  z0: number;
  w: number;
  h: number;
  d: number;
}

function shape(w: number, h: number, d: number, at: (x: number, y: number, z: number) => number): Shape3D {
  const cells = new Uint8Array(w * h * d);
  for (let y = 0; y < h; y++)
    for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) cells[(y * d + z) * w + x] = at(x, y, z);
  return { w, h, d, cells };
}

/** Turns the profile's right half around its middle: round spires and rocks. */
export function revolve(p: Profile2D): Shape3D {
  const c = (p.width - 1) / 2;
  return shape(p.width, p.height, p.width, (x, y, z) => {
    const col = Math.round(c + Math.sqrt((x - c) * (x - c) + (z - c) * (z - c)));
    return col < p.width ? p.cells[y * p.width + col] : 0;
  });
}

export function extrude(p: Profile2D, depth: number): Shape3D {
  return shape(p.width, p.height, depth, (x, y) => p.cells[y * p.width + x]);
}

/** An open frame: the profile on both faces, beams across every fourth joint and along the whole deck row. */
export function frame(p: Profile2D, depth: number, deckRow = -1): Shape3D {
  return shape(p.width, p.height, depth, (x, y, z) => {
    const face = z === 0 || z === depth - 1;
    const beam = y === deckRow || (y % 4 === 0 && (x % 4 === 0 || x === p.width - 1));
    return face || beam ? p.cells[y * p.width + x] : 0;
  });
}

export function structureCount(sizeX: number): number {
  return Math.round((sizeX * 3) / 64);
}

const KINDS: StructureKind[] = ['spire', 'floating', 'girder', 'arch', 'overhang'];
const GIRDER_SHAPES: GirderShape[] = ['tower', 'crane', 'scaffold', 'bridge'];

const ri = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));

function makeShape(kind: StructureKind, rng: Rng): Shape3D {
  if (kind === 'spire') return revolve(spireProfile(rng, ri(rng, 10, 24)));
  if (kind === 'floating') return revolve(floatingProfile(rng, ri(rng, 6, 14)));
  if (kind === 'arch') return extrude(archProfile(rng, ri(rng, 12, 20), ri(rng, 9, 14)), 3);
  if (kind === 'overhang') return extrude(overhangProfile(rng, ri(rng, 5, 10), rng() < 0.5 ? 1 : -1), 3);
  const girder = GIRDER_SHAPES[ri(rng, 0, 3)];
  const p = girderProfile(rng, girder, ri(rng, 6, 14), ri(rng, 12, 26));
  if (girder === 'crane') return extrude(p, 1);
  return girder === 'bridge' ? frame(p, 4, Math.floor(p.height / 2)) : frame(p, 5);
}

/** The same shape with x and z swapped. */
function turned(s: Shape3D): Shape3D {
  return shape(s.d, s.h, s.w, (x, y, z) => s.cells[(y * s.d + x) * s.w + z]);
}

/**
 * Places a few structures on dry land, writing only into air and marking `grid.structureColumns`.
 * A map with no room gets fewer, or none.
 */
export function placeStructures3D(
  grid: VoxelGrid,
  rng: Rng,
  opts: {
    waterLevel: number;
    keepClear?: (x: number, z: number) => boolean;
    /** Build on the low x half and copy each one across, for mirrored arenas. */
    mirrorX?: boolean;
  },
): Structure3D[] {
  const { sizeX, sizeY, sizeZ } = grid;
  const { waterLevel, keepClear, mirrorX } = opts;
  const covered = (grid.structureColumns ??= new Uint8Array(sizeX * sizeZ));
  const placed: Structure3D[] = [];
  let hasLand = false;
  for (let z = 0; z < sizeZ && !hasLand; z++)
    for (let x = 0; x < sizeX && !hasLand; x++) hasLand = grid.getSurfaceY(x, z) > waterLevel;

  /** Where the shape's floor goes with its corner at (x0, z0), or null if it does not fit there. */
  const floorFor = (kind: StructureKind, s: Shape3D, x0: number, z0: number, overSea: boolean): number | null => {
    let lowestFoot = Infinity;
    let highest = 0;
    for (let z = 0; z < s.d; z++) {
      for (let x = 0; x < s.w; x++) {
        let used = false;
        for (let y = 0; y < s.h && !used; y++) used = s.cells[(y * s.d + z) * s.w + x] !== 0;
        if (!used) continue;
        if (keepClear?.(x0 + x, z0 + z) || (mirrorX && keepClear?.(sizeX - 1 - x0 - x, z0 + z))) return null;
        const ground = grid.getSurfaceY(x0 + x, z0 + z);
        highest = Math.max(highest, ground);
        if (kind !== 'floating' && s.cells[z * s.w + x] !== 0) {
          if (ground <= waterLevel) return null; // feet stand on dry land
          lowestFoot = Math.min(lowestFoot, ground);
        }
      }
    }
    if (kind !== 'floating') return lowestFoot === Infinity ? null : lowestFoot - 1;
    // A rock looks for land under it first; on a crowded map it may hang over the sea
    if (!overSea && grid.getSurfaceY(x0 + (s.w >> 1), z0 + (s.d >> 1)) <= waterLevel) return null;
    return Math.max(highest, Math.ceil(waterLevel)) + 7 + ri(rng, 0, 12);
  };

  const write = (x: number, y: number, z: number, m: number): void => {
    if (grid.get(x, y, z) !== VoxelMaterial.AIR) return;
    grid.set(x, y, z, m);
    covered[z * sizeX + x] = 1;
  };

  const tryPlace = (kind: StructureKind): void => {
    for (let attempt = 0; attempt < 60; attempt++) {
      let s = makeShape(kind, rng);
      if (rng() < 0.5) s = turned(s);
      // Mirrored: stay a block short of the middle, so a structure never meets its own copy
      const x0 = ri(rng, 1, (mirrorX ? sizeX / 2 : sizeX) - 1 - s.w);
      const z0 = ri(rng, 1, sizeZ - 1 - s.d);
      const overlaps = placed.some(
        (o) => x0 < o.x0 + o.w + 2 && x0 + s.w + 2 > o.x0 && z0 < o.z0 + o.d + 2 && z0 + s.d + 2 > o.z0,
      );
      if (overlaps) continue;
      const y0 = floorFor(kind, s, x0, z0, hasLand && attempt >= 30);
      if (y0 === null || y0 + s.h > sizeY - 2) continue;

      for (let y = 0; y < s.h; y++)
        for (let z = 0; z < s.d; z++)
          for (let x = 0; x < s.w; x++) {
            const m = s.cells[(y * s.d + z) * s.w + x];
            if (!m) continue;
            write(x0 + x, y0 + y, z0 + z, m);
            if (mirrorX) write(sizeX - 1 - x0 - x, y0 + y, z0 + z, m);
          }
      placed.push({ kind, x0, y0, z0, w: s.w, h: s.h, d: s.d });
      if (mirrorX) placed.push({ kind, x0: sizeX - x0 - s.w, y0, z0, w: s.w, h: s.h, d: s.d });
      return;
    }
  };

  const tries = mirrorX ? Math.ceil(structureCount(sizeX) / 2) : structureCount(sizeX);
  for (let i = 0; i < tries; i++) tryPlace(KINDS[i % KINDS.length]);
  return placed;
}
