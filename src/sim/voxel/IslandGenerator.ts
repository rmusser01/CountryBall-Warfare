import {
  BiomeId,
  INITIAL_WATER_LEVEL,
  IslandPreset,
  VoxelMaterial,
} from '../game/Types';
import { createNoise2D, createNoise3D, createRng } from './Prng';
import { VoxelGrid } from './VoxelGrid';

interface IslandLobe {
  x: number;
  z: number;
  radius: number;
  height: number;
}

interface IslandGenContext {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  scaleXZ: number;
  scaleY: number;
  waterLevel: number;
  seabedBase: number;
  borderMargin: number;
  borderTaper: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fbm2D(
  noise: (x: number, y: number) => number,
  x: number,
  z: number,
  octaves = 4,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function edgeFalloffMask(x: number, z: number, ctx: IslandGenContext): number {
  const edgeDist = Math.min(x, ctx.sizeX - 1 - x, z, ctx.sizeZ - 1 - z);
  return smoothstep(ctx.borderMargin, ctx.borderMargin + ctx.borderTaper, edgeDist);
}

/** Applies mild terracing so slopes step cleanly in walkable 1-voxel increments. */
function applyMildTerracing(height: number, waterLevel: number): number {
  if (height <= waterLevel + 0.5) return height;
  const above = height - waterLevel;
  const stepSize = 3.0;
  const band = Math.floor(above / stepSize);
  const frac = (above - band * stepSize) / stepSize;
  const terracedFrac = smoothstep(0.2, 0.8, frac);
  const terraced = waterLevel + (band + terracedFrac) * stepSize;
  return height * 0.65 + terraced * 0.35;
}

function buildArchipelagoHeightFn(
  rng: () => number,
  noise: (x: number, y: number) => number,
  ctx: IslandGenContext,
): (x: number, z: number) => number {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const countMult = scaleXZ > 1.3 ? 1.45 : scaleXZ > 1.1 ? 1.2 : 1;
  const lobeCount = Math.round((3 + Math.floor(rng() * 3)) * countMult);
  const lobes: IslandLobe[] = [];
  const halfX = sizeX * 0.5;
  const halfZ = sizeZ * 0.5;
  const padX = Math.round(22 * scaleXZ);
  const padZ = Math.round(22 * scaleXZ);
  const radiusScale = Math.min(1.45, scaleXZ);
  const heightScale = 1 + (scaleY - 1) * 1.4;
  const noiseFreq = 0.028 / Math.sqrt(scaleXZ);

  for (let i = 0; i < lobeCount; i++) {
    const angle = (i / lobeCount) * Math.PI * 2 + (rng() - 0.5) * 0.5;
    const dist = (20 + rng() * 16) * scaleXZ;
    const cx = clamp(halfX + Math.cos(angle) * dist + (rng() - 0.5) * 6 * scaleXZ, padX, sizeX - padX);
    const cz = clamp(halfZ + Math.sin(angle) * dist + (rng() - 0.5) * 6 * scaleXZ, padZ, sizeZ - padZ);
    lobes.push({
      x: cx,
      z: cz,
      radius: (17 + rng() * 5) * radiusScale,
      height: (11 + rng() * 7) * heightScale,
    });
  }

  return (x: number, z: number): number => {
    let maxLobe = 0;
    let sandbarSum = 0;

    for (let i = 0; i < lobes.length; i++) {
      const lobe = lobes[i];
      const dx = x - lobe.x;
      const dz = z - lobe.z;
      const dSq = dx * dx + dz * dz;
      const d = Math.sqrt(dSq);
      const t = clamp(1 - d / lobe.radius, 0, 1);
      // Broaden island crowns so each lobe has playable flat/gentle terrain
      const plateauT = smoothstep(0, 0.72, t);
      const bump = plateauT * lobe.height;
      if (bump > maxLobe) maxLobe = bump;
      const sigma = lobe.radius * 0.95;
      sandbarSum += Math.exp(-dSq / (2 * sigma * sigma));
    }

    const detail = fbm2D(noise, x * noiseFreq, z * noiseFreq, 3);
    const sandbarBridge = sandbarSum > 0.45 ? (sandbarSum - 0.45) * 5.0 : 0;
    const raw = seabedBase + maxLobe + sandbarBridge + detail * 2.6;
    return applyMildTerracing(raw, waterLevel);
  };
}

function buildTwinPeaksHeightFn(
  rng: () => number,
  noise: (x: number, y: number) => number,
  ctx: IslandGenContext,
): (x: number, z: number) => number {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const halfX = sizeX * 0.5;
  const halfZ = sizeZ * 0.5;
  const axisAngle = (rng() - 0.5) * 1.0;
  const sep = (28 + rng() * 4) * scaleXZ;
  const dirX = Math.cos(axisAngle);
  const dirZ = Math.sin(axisAngle);
  const cx1 = halfX - dirX * sep;
  const cz1 = halfZ - dirZ * sep;
  const cx2 = halfX + dirX * sep;
  const cz2 = halfZ + dirZ * sep;
  const peakHeightScale = 1 + (scaleY - 1) * 1.65;
  const peakHeight1 = (30 + rng() * 5) * peakHeightScale;
  const peakHeight2 = (30 + rng() * 5) * peakHeightScale;
  const shelfOuter = 35 * scaleXZ;
  const shelfInner = 16 * scaleXZ;
  const spireRadius = 20 * scaleXZ;
  const shelfHeight = 11 * (1 + (scaleY - 1) * 1.3);
  const straitInner = 4 * scaleXZ;
  const straitOuter = 13 * scaleXZ;
  const straitDepth = 9.5 * (1 + (scaleY - 1) * 1.2);
  const noiseFreq = 0.026 / Math.sqrt(scaleXZ);

  return (x: number, z: number): number => {
    const d1 = Math.hypot(x - cx1, z - cz1);
    const d2 = Math.hypot(x - cx2, z - cz2);

    // Foothill shelf + upper peak so both shores and high shoulders are playable
    const shelf1 = smoothstep(shelfOuter, shelfInner, d1) * shelfHeight;
    const spire1 = smoothstep(spireRadius, 0, d1) * (peakHeight1 - shelfHeight);
    const shelf2 = smoothstep(shelfOuter, shelfInner, d2) * shelfHeight;
    const spire2 = smoothstep(spireRadius, 0, d2) * (peakHeight2 - shelfHeight);

    // Central strait perpendicular to axis separating the two peaks
    const alongAxis = Math.abs((x - halfX) * dirX + (z - halfZ) * dirZ);
    const straitCarve = (1 - smoothstep(straitInner, straitOuter, alongAxis)) * straitDepth;

    const detail = fbm2D(noise, x * noiseFreq, z * noiseFreq, 3);
    const raw = seabedBase + Math.max(shelf1 + spire1, shelf2 + spire2) + detail * 2.6 - straitCarve;
    return applyMildTerracing(raw, waterLevel);
  };
}

function buildAtollHeightFn(
  rng: () => number,
  noise: (x: number, y: number) => number,
  ctx: IslandGenContext,
): (x: number, z: number) => number {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const centerX = sizeX * 0.5 + (rng() - 0.5) * 3 * scaleXZ;
  const centerZ = sizeZ * 0.5 + (rng() - 0.5) * 3 * scaleXZ;
  const ringRadius = (36 + rng() * 4) * scaleXZ;
  const mouthAngle = rng() * Math.PI * 2;
  const ringWidth = 14.0 * scaleXZ;
  const ringInnerCrest = 3.0 * scaleXZ;
  const ringHeightScale = 13.5 * (1 + (scaleY - 1) * 1.5);
  const mouthDepth = 12.0 * (1 + (scaleY - 1) * 1.2);
  const lagoonMargin = 11 * scaleXZ;
  const radialFreq = 0.035 / Math.sqrt(scaleXZ);
  const detailFreq = 0.03 / Math.sqrt(scaleXZ);

  return (x: number, z: number): number => {
    const dx = x - centerX;
    const dz = z - centerZ;
    const dist = Math.hypot(dx, dz);
    const angle = Math.atan2(dz, dx);

    const radialNoise = noise(x * radialFreq, z * radialFreq) * 3.0 * scaleXZ;
    const ringDist = Math.abs(dist + radialNoise - ringRadius);
    // Broaden the ring crest slightly so the rim has walkable beaches and ridges
    const ringProfile = smoothstep(ringWidth, ringInnerCrest, ringDist);
    const ringHeight = ringProfile * ringHeightScale;

    // Small ocean mouth breaching the ring
    let angleDiff = Math.abs(angle - mouthAngle);
    if (angleDiff > Math.PI) angleDiff = Math.PI * 2 - angleDiff;
    const mouthCut = (1 - smoothstep(0.18, 0.42, angleDiff)) * mouthDepth;

    // Shallow inner lagoon floor
    const lagoonDepth = dist < ringRadius - lagoonMargin ? 0.5 : 0;
    const detail = fbm2D(noise, x * detailFreq, z * detailFreq, 3);
    const raw = seabedBase + ringHeight + detail * 2.2 - mouthCut - lagoonDepth;
    return applyMildTerracing(raw, waterLevel);
  };
}

function buildFortressMesaHeightFn(
  rng: () => number,
  noise: (x: number, y: number) => number,
  ctx: IslandGenContext,
): (x: number, z: number) => number {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const centerX = sizeX * 0.5 + (rng() - 0.5) * 4 * scaleXZ;
  const centerZ = sizeZ * 0.5 + (rng() - 0.5) * 4 * scaleXZ;
  const rampAngles = [rng() * Math.PI * 2];
  rampAngles.push(rampAngles[0] + Math.PI * (0.85 + rng() * 0.3));
  const heightScale = 1 + (scaleY - 1) * 1.6;
  const outerMax = 46 * scaleXZ;
  const outerMin = 32 * scaleXZ;
  const innerMax = 31 * scaleXZ;
  const innerMin = 20 * scaleXZ;
  const bandA0 = 14 * scaleXZ;
  const bandA1 = 24 * scaleXZ;
  const bandB0 = 32 * scaleXZ;
  const bandB1 = 42 * scaleXZ;
  const radialFreq = 0.032 / Math.sqrt(scaleXZ);
  const detailFreq = 0.03 / Math.sqrt(scaleXZ);

  return (x: number, z: number): number => {
    const dx = x - centerX;
    const dz = z - centerZ;
    const dist = Math.hypot(dx, dz) + noise(x * radialFreq, z * radialFreq) * 3.5 * scaleXZ;
    const angle = Math.atan2(dz, dx);

    // Coastal ledge + broad elevated mesa plateau
    const outerLedge = smoothstep(outerMax, outerMin, dist) * 8.5 * heightScale;
    const innerPlateau = smoothstep(innerMax, innerMin, dist) * 10.5 * heightScale;

    // Gentle ramp corridors cutting into the mesa rim
    let rampBlend = 0;
    for (let i = 0; i < rampAngles.length; i++) {
      let diff = Math.abs(angle - rampAngles[i]);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      const inSector = 1 - smoothstep(0.16, 0.42, diff);
      const radialBand = smoothstep(bandA0, bandA1, dist) * (1 - smoothstep(bandB0, bandB1, dist));
      const candidate = inSector * radialBand;
      if (candidate > rampBlend) rampBlend = candidate;
    }

    const detail = fbm2D(noise, x * detailFreq, z * detailFreq, 3);
    const plateauHeight =
      seabedBase + outerLedge + innerPlateau * (1 - rampBlend * 0.45) + detail * 1.8;
    return applyMildTerracing(plateauHeight, waterLevel);
  };
}

function pickVoxelMaterial(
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
        return slope >= 3 ? VoxelMaterial.ROCK : VoxelMaterial.GRASS;
      }
      return VoxelMaterial.DIRT;

    case 'alpine':
      if (topY < waterLevel + 5 || depth > 3 || slope >= 3) {
        return VoxelMaterial.ROCK;
      }
      if (depth === 0) {
        return VoxelMaterial.SNOW;
      }
      return VoxelMaterial.DIRT;

    case 'desert':
      if (depth <= 2 || topY <= waterLevel + 6) {
        return VoxelMaterial.SAND;
      }
      if (depth <= 6) {
        return VoxelMaterial.DIRT;
      }
      return VoxelMaterial.ROCK;

    case 'volcanic':
      if (depth === 0 || topY <= waterLevel + 3) {
        return slope >= 2.5 && topY > waterLevel + 4 ? VoxelMaterial.ROCK : VoxelMaterial.CHARRED;
      }
      if (depth <= 3 && pocketNoise > 0.15) {
        return VoxelMaterial.DIRT;
      }
      return VoxelMaterial.ROCK;
  }
}

/**
 * Deterministically generates a voxel island inside `grid` using the specified seed,
 * island preset, biome, and optional waterLevel, scaling terrain to `grid.sizeX/Y/Z`
 * while enforcing an underwater diorama border and `y = 0` bedrock.
 */
export function generateIsland(
  grid: VoxelGrid,
  options: { seed: string; preset: IslandPreset; biome: BiomeId; waterLevel?: number },
): void {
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

  const ctx: IslandGenContext = {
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

  const rng = createRng(`${options.seed}:${options.preset}:${options.biome}`);
  const noise2D = createNoise2D(createRng(Math.floor(rng() * 0xffffffff)));
  const noise3D = createNoise3D(createRng(Math.floor(rng() * 0xffffffff)));

  let heightFn: (x: number, z: number) => number;
  switch (options.preset) {
    case 'archipelago':
      heightFn = buildArchipelagoHeightFn(rng, noise2D, ctx);
      break;
    case 'twin_peaks':
      heightFn = buildTwinPeaksHeightFn(rng, noise2D, ctx);
      break;
    case 'atoll':
      heightFn = buildAtollHeightFn(rng, noise2D, ctx);
      break;
    case 'fortress_mesa':
      heightFn = buildFortressMesaHeightFn(rng, noise2D, ctx);
      break;
  }

  const heights = new Int16Array(sizeX * sizeZ);
  const pocketCache = new Float32Array(sizeX * sizeZ);
  const maxWaterSubmergedY = Math.floor(waterLevel) - 1;
  const maxTerrainY = sizeY - 2;
  const maxBorderX = sizeX - 1 - borderMargin;
  const maxBorderZ = sizeZ - 1 - borderMargin;

  for (let z = 0; z < sizeZ; z++) {
    const rowOffset = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const idx = rowOffset + x;
      const mask = edgeFalloffMask(x, z, ctx);
      const raw = heightFn(x, z);
      const masked = seabedBase + Math.max(0, raw - seabedBase) * mask;
      let h = Math.round(masked);

      if (x < borderMargin || x > maxBorderX || z < borderMargin || z > maxBorderZ) {
        h = Math.min(h, maxWaterSubmergedY);
      }

      heights[idx] = clamp(h, 1, maxTerrainY);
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

  grid.markAllDirty();
}
