import { withDeepSea } from './DeepSea';
import {
  BiomeId,
  INITIAL_WATER_LEVEL,
  IslandPreset,
  ResolvedCountryMap,
  type SeaDepth,
  VoxelMaterial,
} from '../core/Types';
import { composeCountryTerrain } from './CountryComposer';
import { resolveCountryMap } from './CountryShapes';
import { createNoise2D, createNoise3D, createRng } from './Prng';
import { addRopeAnchors3D } from './RopeAnchors';
import { placeStructures3D } from './Structures3D';
import {
  buildProceduralHeightfield,
  getProceduralTerraceStrength,
  type ProceduralLandformContext,
} from './ProceduralLandforms';
import { VoxelGrid } from './VoxelGrid';

export interface IslandGenOptions {
  seed: string;
  preset: IslandPreset;
  biome: BiomeId;
  waterLevel?: number;
  countryMap?: ResolvedCountryMap;
  /** Adds floating rocks until all dry ground has something to rope to. */
  ropeAnchors?: boolean;
  /** Unless normal (or absent), `waterLevel` and the grid are the deeper board's: see `getBoardPreset`. */
  sea?: SeaDepth;
}

export interface IslandGenResult {
  /** Per-cell slot index (-1 = water, 0..3 = country slot) for country maps; null for procedural presets. */
  countryOwnerMask: Int8Array | null;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function edgeFalloffMask(x: number, z: number, ctx: ProceduralLandformContext): number {
  const edgeDist = Math.min(x, ctx.sizeX - 1 - x, z, ctx.sizeZ - 1 - z);
  return smoothstep(ctx.borderMargin, ctx.borderMargin + ctx.borderTaper, edgeDist);
}

/** Applies mild terracing so slopes step cleanly in walkable 1-voxel increments. */
function applyMildTerracing(height: number, waterLevel: number, strength: number): number {
  if (strength <= 0 || height <= waterLevel + 0.5) return height;
  const above = height - waterLevel;
  const stepSize = 3.0;
  const band = Math.floor(above / stepSize);
  const frac = (above - band * stepSize) / stepSize;
  const terracedFrac = smoothstep(0.2, 0.8, frac);
  const terraced = waterLevel + (band + terracedFrac) * stepSize;
  return height * (1 - strength) + terraced * strength;
}

/** Ice and oil lie in patches one block deep, where the column's pocket noise is above this (about 17% of it). */
export const PATCH_NOISE = 0.3;

export function pickVoxelMaterial(
  biome: BiomeId,
  y: number,
  topY: number,
  slope: number,
  pocketNoise: number,
  waterLevel: number,
): VoxelMaterial {
  if (y === 0) return VoxelMaterial.BEDROCK;
  const depth = topY - y;

  switch (biome) {
    case 'temperate':
      if (topY <= waterLevel + 2) {
        return depth <= 2 ? VoxelMaterial.SAND : VoxelMaterial.ROCK;
      }
      if (topY >= waterLevel + 20 || depth > 3) {
        return VoxelMaterial.ROCK;
      }
      if (depth === 0) {
        return slope >= 2.2 ? VoxelMaterial.ROCK : VoxelMaterial.GRASS;
      }
      return VoxelMaterial.DIRT;

    case 'alpine':
      if (topY < waterLevel + 5 || depth > 3 || slope >= 2.2) {
        return VoxelMaterial.ROCK;
      }
      if (depth === 0) {
        return pocketNoise > PATCH_NOISE ? VoxelMaterial.ICE : VoxelMaterial.SNOW;
      }
      return VoxelMaterial.DIRT;

    case 'desert':
      if (depth <= 2 && slope >= 2.2 && topY > waterLevel + 4) {
        return VoxelMaterial.ROCK;
      }
      if (depth === 0 && topY > waterLevel + 2 && pocketNoise > PATCH_NOISE) {
        return VoxelMaterial.OIL;
      }
      if (depth <= 2 || topY <= waterLevel + 6) {
        return VoxelMaterial.SAND;
      }
      if (depth <= 6) {
        return VoxelMaterial.DIRT;
      }
      return VoxelMaterial.ROCK;

    case 'volcanic':
      if (depth === 0 || topY <= waterLevel + 3) {
        if (slope >= 2.5 && topY > waterLevel + 4) return VoxelMaterial.ROCK;
        return depth === 0 && topY > waterLevel + 3 && pocketNoise > PATCH_NOISE ? VoxelMaterial.OIL : VoxelMaterial.CHARRED;
      }
      if (depth <= 3 && pocketNoise > 0.15) {
        return VoxelMaterial.DIRT;
      }
      return VoxelMaterial.ROCK;
  }
}

/**
 * Deterministically generates a voxel island inside `grid` using the specified seed,
 * island preset (organic procedural landform or country-shaped map), biome, and optional
 * waterLevel, scaling terrain to `grid.sizeX/Y/Z` while enforcing an underwater diorama
 * border and `y = 0` bedrock.
 */
export function generateIsland(
  grid: VoxelGrid,
  options: IslandGenOptions,
): IslandGenResult {
  const { sea = 'normal', seed } = options;
  if (sea !== 'normal') {
    return withDeepSea(grid, options.waterLevel ?? INITIAL_WATER_LEVEL, sea === 'random' ? seed : null, (shallow, waterLevel) =>
      generateIsland(shallow, { ...options, sea: 'normal', waterLevel }));
  }
  grid.clear();

  const sizeX = grid.sizeX;
  const sizeY = grid.sizeY;
  const sizeZ = grid.sizeZ;
  const scaleXZ = sizeX / 128;
  const scaleY = sizeY / 64;
  const waterLevel = options.waterLevel ?? INITIAL_WATER_LEVEL;
  const borderMargin = Math.max(6, Math.round(sizeX * 0.055));
  const borderTaper = Math.max(10, Math.round(sizeX * 0.085));
  const seabedBase = Math.max(2.2, waterLevel - 3.8);

  const ctx: ProceduralLandformContext = {
    sizeX,
    sizeY,
    sizeZ,
    scaleXZ,
    scaleY,
    waterLevel,
    seabedBase,
    borderMargin,
    borderTaper,
  };

  const resolvedCountry: ResolvedCountryMap | null =
    options.preset === 'country'
      ? (options.countryMap ?? resolveCountryMap(undefined, [], options.seed))
      : null;

  const countryKey = resolvedCountry
    ? `:${resolvedCountry.layout}:${resolvedCountry.countries.join(',')}`
    : '';
  const rng = createRng(`${options.seed}:${options.preset}${countryKey}:${options.biome}`);
  const noise2D = createNoise2D(createRng(Math.floor(rng() * 0xffffffff)));
  const noise3D = createNoise3D(createRng(Math.floor(rng() * 0xffffffff)));

  let rawHeights: Float32Array;
  let countryOwnerMask: Int8Array | null = null;
  let terraceStrength: number;

  if (options.preset === 'country') {
    const composed = composeCountryTerrain(resolvedCountry!, ctx, rng, noise2D);
    rawHeights = composed.heights;
    countryOwnerMask = composed.countryOwnerMask;
    terraceStrength = 0.25;
  } else {
    rawHeights = buildProceduralHeightfield(options.preset, ctx, rng, noise2D);
    terraceStrength = getProceduralTerraceStrength(options.preset);
  }

  const heights = new Int16Array(sizeX * sizeZ);
  const pocketCache = new Float32Array(sizeX * sizeZ);
  const maxWaterSubmergedY = Math.floor(waterLevel) - 1;
  const maxTerrainY = sizeY - 2;
  const maxBorderX = sizeX - 1 - borderMargin;
  const maxBorderZ = sizeZ - 1 - borderMargin;
  const isCountry = options.preset === 'country';

  for (let z = 0; z < sizeZ; z++) {
    const rowOffset = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const idx = rowOffset + x;
      const terraced = applyMildTerracing(rawHeights[idx], waterLevel, terraceStrength);
      let masked: number;

      if (isCountry) {
        // Tight 3-voxel edge taper adjacent to borderMargin so country tips stay intact
        const edgeDist = Math.min(x, sizeX - 1 - x, z, sizeZ - 1 - z);
        if (edgeDist < borderMargin + 3) {
          const tightMask = smoothstep(borderMargin, borderMargin + 3, edgeDist);
          masked = seabedBase + Math.max(0, terraced - seabedBase) * tightMask;
        } else {
          masked = terraced;
        }
      } else {
        const mask = edgeFalloffMask(x, z, ctx);
        masked = seabedBase + Math.max(0, terraced - seabedBase) * mask;
      }

      let h = Math.round(masked);
      const inBorder = x < borderMargin || x > maxBorderX || z < borderMargin || z > maxBorderZ;
      if (inBorder) {
        h = Math.min(h, maxWaterSubmergedY);
      }

      const finalH = clamp(h, 1, maxTerrainY);
      heights[idx] = finalH;

      if (countryOwnerMask !== null && (inBorder || finalH < waterLevel + 1)) {
        countryOwnerMask[idx] = -1;
      }

      pocketCache[idx] = noise2D(x * 0.12 + 31.7, z * 0.12 - 19.3);
    }
  }

  // Write terrain columns directly into rawData() and carve occasional subsurface arches/caves
  const data = grid.rawData();
  const sliceStride = sizeZ * sizeX;
  const minArchY = Math.floor(waterLevel) + 1;
  const caveMinTopY = waterLevel + 6;
  const biome = options.biome;

  for (let z = 0; z < sizeZ; z++) {
    const rowOffset = z * sizeX;
    const prevRowOffset = (z > 0 ? z - 1 : 0) * sizeX;
    const nextRowOffset = (z < sizeZ - 1 ? z + 1 : sizeZ - 1) * sizeX;

    for (let x = 0; x < sizeX; x++) {
      const idx = rowOffset + x;
      const topY = heights[idx];

      const hL = heights[rowOffset + (x > 0 ? x - 1 : 0)];
      const hR = heights[rowOffset + (x < sizeX - 1 ? x + 1 : sizeX - 1)];
      const hD = heights[prevRowOffset + x];
      const hU = heights[nextRowOffset + x];
      const slope = Math.max(Math.abs(hL - hR), Math.abs(hD - hU)) * 0.5;
      const pocketNoise = pocketCache[idx];

      // y = 0 bedrock
      data[idx] = VoxelMaterial.BEDROCK;

      const canCarveCave = topY >= caveMinTopY;
      const maxCaveY = topY - 3;
      let colIdx = idx + sliceStride;

      for (let y = 1; y <= topY; y++, colIdx += sliceStride) {
        // Carve occasional small arches/caves strictly subsurface when >= 3 solid voxels remain above
        if (canCarveCave && y >= minArchY && y <= maxCaveY) {
          const caveVal = noise3D(x * 0.11, y * 0.14, z * 0.11);
          if (caveVal > 0.56) {
            continue;
          }
        }

        data[colIdx] = pickVoxelMaterial(biome, y, topY, slope, pocketNoise, waterLevel);
      }
    }
  }

  // Last, from their own stream, so a seed's terrain is what it always was
  placeStructures3D(grid, createRng(`${options.seed}:structures:${options.preset}:${options.biome}`), { waterLevel });
  if (options.ropeAnchors) {
    addRopeAnchors3D(grid, createRng(`${options.seed}:rope-anchors:${options.preset}:${options.biome}`), { waterLevel });
  }

  grid.markAllDirty();
  return { countryOwnerMask };
}
