import type { BiomeId, SeaDepth, StripStyleChoice, StripStyleId } from '../game/Types';
import { withDeepSea } from './DeepSea';
import { pickVoxelMaterial } from './IslandGenerator';
import { createNoise2D, createRng } from './Prng';
import { addRopeAnchors } from './RopeAnchors';
import { placeStructures, type PlacedStructure, type StructureKind } from './Structures';
import type { VoxelGrid } from './VoxelGrid';

/** Columns of open sea at each end of a strip. */
export const STRIP_SEA_MARGIN = 12;

/** What Random picks from. The Lagoon plays so differently that it is only ever picked by name. */
const STYLES: StripStyleId[] = ['spires', 'construction', 'cavern'];

// Key order is placement order (round-robin), so each style's signature kind goes first.
const MIX: Record<StripStyleId, Partial<Record<StructureKind, number>>> = {
  spires: { spire: 5, floating: 3, overhang: 2, arch: 1, girder: 1 },
  construction: { girder: 6, arch: 1, overhang: 1, floating: 1, spire: 1 },
  cavern: { overhang: 3, spire: 2, floating: 2, arch: 1, girder: 1 },
  lagoon: { arch: 2, overhang: 2, floating: 1, girder: 1, spire: 1 },
};

export function resolveStripStyle(choice: StripStyleChoice | undefined, seed: string): StripStyleId {
  if (choice && choice !== 'random') return choice;
  return STYLES[Math.floor(createRng(`${seed}:strip-style`)() * STYLES.length)];
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface StripOptions {
  seed: string;
  style: StripStyleId;
  biome: BiomeId;
  waterLevel: number;
  /** Adds floating rocks so that every stretch of walkable ground has something to rope to. */
  ropeAnchors?: boolean;
  /** Unless normal (or absent), `waterLevel` and the grid are the deeper board's: see `getBoardPreset`. */
  sea?: SeaDepth;
}

/** Lagoon: the columns of open sea in the middle. */
const lagoonSea = (W: number): [number, number] => [Math.round(W * 0.3), Math.round(W * 0.7) - 1];

/** The terrain alone (land, caves, biome materials) as an x–y plane `[y * W + x]`, plus the land top per column. */
export function drawStripTerrain(W: number, H: number, opts: StripOptions): { plane: Uint8Array; top: Int16Array } {
  const { style, biome, waterLevel: water } = opts;
  const noise = createNoise2D(createRng(`${opts.seed}:strip:${style}:${biome}`));
  const n = (x: number, f: number, lane: number) => noise(x * f, lane + 0.5); // 1D noise lanes

  const seaTop = Math.floor(water) - 1;
  const seabed = Math.max(2, water - 4);
  const taper = Math.max(14, Math.round(W * 0.08));
  const [seaFrom, seaTo] = lagoonSea(W);
  const top = new Int16Array(W);
  // Cavern only: the main tunnel's air runs from caveLo to caveHi (inclusive); caveLo > caveHi means none.
  const caveLo = new Int16Array(W);
  const caveHi = new Int16Array(W).fill(-1);

  for (let x = 0; x < W; x++) {
    let h: number;
    if (style === 'spires') {
      // Ridged peaks for the jagged look, sized in blocks (not by H) so their flanks stay walkable;
      // tall rock is left to the spire structures.
      const ridge = 1 - Math.abs(n(x, 0.03, 13));
      h = water + H * (0.2 + 0.1 * n(x, 0.02, 0) + 0.04 * n(x, 0.08, 7)) + 14 * ridge ** 2;
    } else if (style === 'construction' || style === 'lagoon') {
      h = water + H * (0.16 + 0.06 * n(x, 0.015, 0) + 0.02 * n(x, 0.06, 7));
    } else {
      h = water + H * (0.42 + 0.06 * n(x, 0.02, 0) + 0.03 * n(x, 0.07, 7));
    }
    let inland = Math.min(x, W - 1 - x) - STRIP_SEA_MARGIN; // columns from the nearest sea
    if (style === 'lagoon') inland = Math.min(inland, Math.max(seaFrom - x, x - seaTo));
    let t = Math.round(seabed + (h - seabed) * smoothstep(0, taper, inland));
    if (inland < 0) t = Math.min(t, seaTop);
    top[x] = Math.max(1, Math.min(H - 3, t));
  }
  // Walkable land: cut the profile down so no neighbouring columns differ by more than 2 (a jump).
  for (let x = 1; x < W; x++) top[x] = Math.min(top[x], top[x - 1] + 2);
  for (let x = W - 2; x >= 0; x--) top[x] = Math.min(top[x], top[x + 1] + 2);

  if (style === 'cavern')
    for (let x = 0; x < W; x++) {
      const t = top[x];
      const floor = Math.round(water + 2 + 2.5 * (1 + n(x, 0.03, 21)));
      const stalactite = Math.max(0, n(x, 0.25, 41) - 0.3) * 10;
      const ceil = Math.max(floor + 3, Math.round(floor + 7 + 3 * n(x, 0.05, 31) - stalactite));
      if (t - ceil >= 3) {
        caveLo[x] = floor + 1;
        caveHi[x] = ceil;
      } else if (t > floor) {
        top[x] = floor; // roof too thin: open the tunnel mouth to the sky
      }
    }

  // Caves and tunnels: stretched 2D noise blobs, kept 3 blocks under the surface and above the sea.
  const caveCut = style === 'cavern' ? 0.32 : 0.42;
  const plane = new Uint8Array(W * H); // [y * W + x]
  for (let x = 0; x < W; x++) {
    const t = top[x];
    const slope = Math.abs(top[Math.max(0, x - 1)] - top[Math.min(W - 1, x + 1)]) * 0.5;
    const pocket = noise(x * 0.12 + 31.7, -19.3);
    for (let y = 0; y <= t; y++) {
      if (y >= caveLo[x] && y <= caveHi[x]) continue;
      if (y > water && y <= t - 3 && noise(x * 0.045, y * 0.11 + 50.5) > caveCut) continue;
      plane[y * W + x] = pickVoxelMaterial(biome, y, t, slope, pocket, water);
    }
  }
  return { plane, top };
}

/** Fills a Side View strip: a land profile over the sea, caves, biome materials, then structures (and rope anchors if asked). */
export function generateStrip(grid: VoxelGrid, opts: StripOptions): { structures: PlacedStructure[] } {
  if (!grid.strip) throw new Error('generateStrip needs a strip grid');
  const { sea = 'normal', seed } = opts;
  if (sea !== 'normal') {
    return withDeepSea(grid, opts.waterLevel, sea === 'random' ? seed : null, (shallow, waterLevel) =>
      generateStrip(shallow, { ...opts, sea: 'normal', waterLevel }));
  }
  const { sizeX: W, sizeY: H, sizeZ: D } = grid;
  const { style, waterLevel: water } = opts;
  const { plane, top } = drawStripTerrain(W, H, opts);
  const rng = createRng(`${opts.seed}:strip-structures:${style}:${opts.biome}`);
  const mix = MIX[style];
  const complete = (s: PlacedStructure[]) =>
    (Object.keys(mix) as StructureKind[]).every((k) => s.some((q) => q.kind === k)) &&
    (style !== 'construction' || s.filter((q) => q.kind === 'girder').length >= 4);

  // Same pattern as generateIsland: write rawData() directly, every z slice identical, then mark all dirty.
  const data = grid.rawData();
  let structures: PlacedStructure[] = [];
  // ponytail: whole-set retries, because placeStructures' 15% near-ground cap fits one of each kind plus
  // 4 girders in only ~40% of draws on a small construction strip. A placement-side guarantee would replace this.
  for (let attempt = 0; attempt < 24 && !complete(structures); attempt++) {
    for (let y = 0; y < H; y++) {
      const row = plane.subarray(y * W, (y + 1) * W);
      for (let z = 0; z < D; z++) data.set(row, (y * D + z) * W);
    }
    structures = placeStructures(grid, rng, mix, {
      waterLevel: water,
      groundY: (x) => top[x],
      keepClearX: [
        [0, STRIP_SEA_MARGIN - 1],
        [W - STRIP_SEA_MARGIN, W - 1],
        ...(style === 'lagoon' ? [lagoonSea(W)] : []),
      ],
    });
  }
  if (opts.ropeAnchors) {
    // Its own random stream, drawn after everything else: with the setting off, maps are as they were.
    const anchorRng = createRng(`${opts.seed}:rope-anchors:${style}`);
    structures = [...structures, ...addRopeAnchors(grid, anchorRng, water, (x, y) => plane[y * W + x] !== 0)];
  }
  grid.markAllDirty();
  return { structures };
}
