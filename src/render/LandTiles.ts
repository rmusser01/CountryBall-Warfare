import { VoxelMaterial, type BiomeId } from '../sim/game/Types';

/** Side of one block picture. A multiple of the built-in patterns' 16, and of a standard Minecraft picture. */
export const TILE_PX = 64;
export const TILE_BYTES = TILE_PX * TILE_PX * 4;
/** Every tile's number is its `VoxelMaterial`; grass sides take air's, which is never drawn. */
export const GRASS_SIDE_TILE = 0;
export const TILE_COUNT = VoxelMaterial.OIL + 1;
/** Pack only: a grey layer over the grass side, tinted with the biome's green. Never drawn on its own. */
export const GRASS_OVERLAY_TILE = TILE_COUNT;

/** Imported pictures by tile number: `TILE_PX` square, RGBA, top row first. Missing ones keep the built-in look. */
export type LandPack = Partial<Record<number, Uint8Array>>;

type Rgb = readonly [number, number, number];

/** Building materials, ice and oil look the same in every biome. */
const SHARED_COLORS = {
  [VoxelMaterial.BRICK]: '#b5543f',
  [VoxelMaterial.CONCRETE]: '#b9bcc0',
  [VoxelMaterial.GLASS]: '#9fd0e8',
  [VoxelMaterial.WOOD]: '#a9743f',
  [VoxelMaterial.ICE]: '#8bdcf8',
  [VoxelMaterial.OIL]: '#4b3288',
};

const BIOME_COLORS: Record<BiomeId, Record<Exclude<VoxelMaterial, VoxelMaterial.AIR>, string>> = {
  temperate: {
    [VoxelMaterial.GRASS]: '#5eb842',
    [VoxelMaterial.DIRT]: '#9a6b42',
    [VoxelMaterial.ROCK]: '#7b848e',
    [VoxelMaterial.SAND]: '#e6cc86',
    [VoxelMaterial.SNOW]: '#edf4fa',
    [VoxelMaterial.CHARRED]: '#3a3638',
    [VoxelMaterial.BEDROCK]: '#3d4550',
    [VoxelMaterial.STEEL]: '#8fa3b8',
    ...SHARED_COLORS,
  },
  alpine: {
    [VoxelMaterial.GRASS]: '#4f8f52',
    [VoxelMaterial.DIRT]: '#7d644d',
    [VoxelMaterial.ROCK]: '#6f7a88',
    [VoxelMaterial.SAND]: '#b7b09d',
    [VoxelMaterial.SNOW]: '#f2f7fc',
    [VoxelMaterial.CHARRED]: '#34343a',
    [VoxelMaterial.BEDROCK]: '#36404d',
    [VoxelMaterial.STEEL]: '#8da0b8',
    ...SHARED_COLORS,
  },
  desert: {
    [VoxelMaterial.GRASS]: '#8fa848',
    [VoxelMaterial.DIRT]: '#c27e49',
    [VoxelMaterial.ROCK]: '#9c6644',
    [VoxelMaterial.SAND]: '#e8c374',
    [VoxelMaterial.SNOW]: '#f2ece1',
    [VoxelMaterial.CHARRED]: '#3c302c',
    [VoxelMaterial.BEDROCK]: '#574336',
    [VoxelMaterial.STEEL]: '#93a1b0',
    ...SHARED_COLORS,
  },
  volcanic: {
    [VoxelMaterial.GRASS]: '#5f6b47',
    [VoxelMaterial.DIRT]: '#b84a27',
    [VoxelMaterial.ROCK]: '#4f535b',
    [VoxelMaterial.SAND]: '#6b6560',
    [VoxelMaterial.SNOW]: '#cfd4db',
    [VoxelMaterial.CHARRED]: '#2b272c',
    [VoxelMaterial.BEDROCK]: '#23242a',
    [VoxelMaterial.STEEL]: '#7d8ea3',
    ...SHARED_COLORS,
  },
};

const hexRgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

/** A block's plain colour in a biome, 0..255 sRGB. */
export function landColor(biome: BiomeId, mat: VoxelMaterial): Rgb {
  return hexRgb(BIOME_COLORS[biome][mat as Exclude<VoxelMaterial, VoxelMaterial.AIR>]);
}

const N = 16; // the built-in patterns are drawn 16×16

/** Repeatable 0..1 noise for a pattern pixel; wraps at the tile's edge so neighbours join up. */
function grain(x: number, y: number, seed: number): number {
  let h = Math.imul((x & 15) + 1, 374761393) ^ Math.imul((y & 15) + 1, 668265263) ^ Math.imul(seed + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 0xffffffff;
}

/** Soft blotches `cell` pixels wide (a divisor of 16). */
function blotch(x: number, y: number, cell: number, seed: number): number {
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  const fx = (x % cell) / cell;
  const fy = (y % cell) / cell;
  const at = (i: number, j: number): number => grain((i * cell) & 15, (j * cell) & 15, seed);
  const top = at(gx, gy) * (1 - fx) + at(gx + 1, gy) * fx;
  const low = at(gx, gy + 1) * (1 - fx) + at(gx + 1, gy + 1) * fx;
  return top * (1 - fy) + low * fy;
}

/** Brightness of a built-in pattern's pixel, about 1. */
const PATTERNS: Record<number, (x: number, y: number) => number> = {
  [VoxelMaterial.GRASS]: (x, y) => 0.84 + blotch(x, y, 4, 1) * 0.2 + grain(x, y, 2) * 0.16,
  [VoxelMaterial.DIRT]: (x, y) => {
    const pebble = grain(x >> 1, y >> 1, 3);
    return 0.86 + grain(x, y, 4) * 0.2 + (pebble > 0.86 ? 0.16 : pebble < 0.12 ? -0.14 : 0);
  },
  [VoxelMaterial.ROCK]: (x, y) => {
    const v = blotch(x, y, 4, 5);
    return (Math.abs(v - 0.5) < 0.025 ? 0.87 : 0.92 + Math.round(v * 4) * 0.035) + grain(x, y, 6) * 0.09;
  },
  [VoxelMaterial.SAND]: (x, y) =>
    0.95 + grain(x, y, 7) * 0.08 + ((y + Math.round(Math.sin((x / N) * Math.PI * 2) * 1.4) + N) % 8 === 0 ? -0.06 : 0),
  [VoxelMaterial.SNOW]: (x, y) => 0.95 + blotch(x, y, 8, 8) * 0.05 + (grain(x, y, 9) > 0.93 ? 0.05 : 0),
  [VoxelMaterial.CHARRED]: (x, y) => 0.75 + blotch(x, y, 4, 10) * 0.3 + grain(x, y, 11) * 0.28,
  [VoxelMaterial.BEDROCK]: (x, y) => 0.6 + Math.round(blotch(x, y, 4, 12) * 3) * 0.24 + grain(x, y, 13) * 0.12,
  [VoxelMaterial.STEEL]: (x, y) => {
    if (x === 0 || y === N - 1) return 0.8;
    if (y === 0 || x === N - 1) return 1.12;
    return (x === 3 || x === 12) && (y === 3 || y === 12) ? 0.74 : 0.99 + grain(0, y, 14) * 0.05;
  },
  [VoxelMaterial.BRICK]: (x, y) => {
    const row = y >> 2;
    if (y % 4 === 3 || (x + (row % 2) * 4) % 8 === 7) return 1.45; // mortar
    return 0.84 + grain((x + (row % 2) * 4) >> 3, row, 15) * 0.16 + grain(x, y, 16) * 0.08;
  },
  [VoxelMaterial.CONCRETE]: (x, y) =>
    x === 0 || y === N - 1 ? 0.88 : 0.97 + blotch(x, y, 8, 17) * 0.04 + grain(x, y, 18) * 0.04,
  [VoxelMaterial.GLASS]: (x, y) => {
    if (x === 0 || y === 0 || x === N - 1 || y === N - 1) return 1.2;
    const streak = (x + y) % N;
    return streak === 6 || streak === 7 || streak === 10 ? 1.14 : 0.95;
  },
  [VoxelMaterial.WOOD]: (x, y) => {
    const plank = y >> 2;
    if (y % 4 === 3 || x === (plank * 7 + 3) % N) return 0.7;
    return 0.95 + grain(plank, 0, 19) * 0.1 + grain(x >> 2, y, 20) * 0.12;
  },
  [VoxelMaterial.ICE]: (x, y) => {
    const crack = (x * 2 + y) % N === 3 || (x - y * 2 + 32) % N === 9;
    return crack ? 1.16 : 0.94 + blotch(x, y, 8, 21) * 0.08;
  },
  [VoxelMaterial.OIL]: (x, y) => 0.8 + Math.round(blotch(x, y, 8, 22) * 6) * 0.07 + (grain(x, y, 23) > 0.95 ? 0.5 : 0),
};

const clampByte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/** Writes the built-in picture of `mat` with an average of exactly its plain colour (bar clamping). */
function paintBuiltIn(out: Uint8Array, at: number, color: Rgb, mat: VoxelMaterial): void {
  const pattern = PATTERNS[mat];
  const shade = new Float32Array(N * N);
  let sum = 0;
  for (let i = 0; i < shade.length; i++) sum += shade[i] = pattern(i % N, Math.floor(i / N));
  const level = shade.length / sum;
  const zoom = TILE_PX / N;
  for (let i = 0; i < TILE_PX * TILE_PX; i++) {
    const s = shade[Math.floor(Math.floor(i / TILE_PX) / zoom) * N + Math.floor((i % TILE_PX) / zoom)] * level;
    for (let c = 0; c < 3; c++) out[at + i * 4 + c] = clampByte(color[c] * s);
    out[at + i * 4 + 3] = 255;
  }
}

/** Draws a picture over what is there. `tint` recolours it, keeping its light and dark; `keep` of the old stays. */
function paintOver(out: Uint8Array, at: number, picture: Uint8Array, tint: Rgb | null, keep = 0): void {
  let light = 0;
  let weight = 0;
  if (tint) {
    for (let i = 0; i < TILE_BYTES; i += 4) {
      light += ((picture[i] + picture[i + 1] + picture[i + 2]) / 3) * picture[i + 3];
      weight += picture[i + 3];
    }
  }
  const mean = weight > 0 ? Math.max(1, light / weight) : 1;
  for (let i = 0; i < TILE_BYTES; i += 4) {
    const a = (picture[i + 3] / 255) * (1 - keep);
    const lum = (picture[i] + picture[i + 1] + picture[i + 2]) / 3 / mean;
    for (let c = 0; c < 3; c++) {
      const v = tint ? tint[c] * lum : picture[i + c];
      out[at + i + c] = clampByte(out[at + i + c] * (1 - a) + v * a);
    }
  }
}

/** Minecraft ships its grass top in grey for the game to colour in. */
function isGrey(picture: Uint8Array): boolean {
  let spread = 0;
  let count = 0;
  for (let i = 0; i < TILE_BYTES; i += 4) {
    if (picture[i + 3] < 128) continue;
    spread += Math.max(picture[i], picture[i + 1], picture[i + 2]) - Math.min(picture[i], picture[i + 1], picture[i + 2]);
    count++;
  }
  return count > 0 && spread / count < 10;
}

/** Ice and oil change how a ball moves, so they keep this much of their own colour under any picture. */
const TELLTALE = 0.35;

/** Every tile's picture for a biome, one after another: `TILE_COUNT` × `TILE_BYTES`, opaque RGBA in sRGB. */
export function paintTiles(biome: BiomeId, pack: LandPack): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(TILE_COUNT * TILE_BYTES);
  const green = landColor(biome, VoxelMaterial.GRASS);

  for (let mat = VoxelMaterial.GRASS; mat < TILE_COUNT; mat++) {
    const at = mat * TILE_BYTES;
    const picture = pack[mat];
    const color = landColor(biome, mat);
    if (!picture) {
      paintBuiltIn(out, at, color, mat);
      continue;
    }
    for (let i = 0; i < TILE_BYTES; i += 4) out.set([color[0], color[1], color[2], 255], at + i);
    const telltale = mat === VoxelMaterial.ICE || mat === VoxelMaterial.OIL;
    paintOver(out, at, picture, mat === VoxelMaterial.GRASS && isGrey(picture) ? green : null, telltale ? TELLTALE : 0);
  }

  // Grass sides: dirt under a ragged green lip, or the pack's picture and its overlay
  const side = GRASS_SIDE_TILE * TILE_BYTES;
  const dirt = VoxelMaterial.DIRT * TILE_BYTES;
  const grass = VoxelMaterial.GRASS * TILE_BYTES;
  out.copyWithin(side, dirt, dirt + TILE_BYTES);
  const picture = pack[GRASS_SIDE_TILE];
  if (picture) {
    paintOver(out, side, picture, null);
  } else {
    const zoom = TILE_PX / N;
    for (let i = 0; i < TILE_PX * TILE_PX; i++) {
      const lip = 3 + Math.floor(grain(Math.floor((i % TILE_PX) / zoom), 0, 24) * 3);
      if (Math.floor(i / TILE_PX / zoom) < lip) out.copyWithin(side + i * 4, grass + i * 4, grass + i * 4 + 4);
    }
  }
  const overlay = pack[GRASS_OVERLAY_TILE];
  if (overlay) paintOver(out, side, overlay, isGrey(overlay) ? green : null);
  return out;
}
