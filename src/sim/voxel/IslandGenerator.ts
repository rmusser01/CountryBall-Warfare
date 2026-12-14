import {
  BiomeId,
  GRID_X,
  GRID_Y,
  GRID_Z,
  INITIAL_WATER_LEVEL,
  IslandPreset,
  VoxelMaterial,
} from '../game/Types';
import { createNoise2D, createNoise3D, createRng } from './Prng';
import { VoxelGrid } from './VoxelGrid';

const BORDER_MARGIN = 6;
const BORDER_TAPER = 10;
const SEABED_BASE = 2.2;

interface IslandLobe {
  x: number;
  z: number;
  radius: number;
  height: number;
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

function edgeFalloffMask(x: number, z: number): number {
  const edgeDist = Math.min(x, GRID_X - 1 - x, z, GRID_Z - 1 - z);
  return smoothstep(BORDER_MARGIN, BORDER_MARGIN + BORDER_TAPER, edgeDist);
}

/** Applies mild terracing so slopes step cleanly in walkable 1-voxel increments. */
function applyMildTerracing(height: number): number {
  if (height <= INITIAL_WATER_LEVEL + 0.5) return height;
  const above = height - INITIAL_WATER_LEVEL;
  const stepSize = 3.0;
  const band = Math.floor(above / stepSize);
  const frac = (above - band * stepSize) / stepSize;
  const terracedFrac = smoothstep(0.2, 0.8, frac);
  const terraced = INITIAL_WATER_LEVEL + (band + terracedFrac) * stepSize;
  return height * 0.65 + terraced * 0.35;
}

function buildArchipelagoHeightFn(
  rng: () => number,
  noise: (x: number, y: number) => number,
): (x: number, z: number) => number {
  const lobeCount = 3 + Math.floor(rng() * 3); // 3..5 lobes
  const lobes: IslandLobe[] = [];

  for (let i = 0; i < lobeCount; i++) {
    const angle = (i / lobeCount) * Math.PI * 2 + (rng() - 0.5) * 0.5;
    const dist = 20 + rng() * 16;
    const cx = clamp(64 + Math.cos(angle) * dist + (rng() - 0.5) * 6, 22, 106);
    const cz = clamp(64 + Math.sin(angle) * dist + (rng() - 0.5) * 6, 22, 106);
    lobes.push({
      x: cx,
      z: cz,
      radius: 17 + rng() * 5,
      height: 11 + rng() * 7,
    });
  }

  return (x: number, z: number): number => {
    let maxLobe = 0;
    let sandbarSum = 0;

    for (const lobe of lobes) {
      const d = Math.hypot(x - lobe.x, z - lobe.z);
      const t = clamp(1 - d / lobe.radius, 0, 1);
      // Broaden island crowns so each lobe has playable flat/gentle terrain
      const plateauT = smoothstep(0, 0.72, t);
      const bump = plateauT * lobe.height;
      if (bump > maxLobe) maxLobe = bump;
      sandbarSum += Math.exp(-(d * d) / (2 * (lobe.radius * 0.95) ** 2));
    }

    const detail = fbm2D(noise, x * 0.028, z * 0.028, 3);
    const sandbarBridge = sandbarSum > 0.45 ? (sandbarSum - 0.45) * 5.0 : 0;
    const raw = SEABED_BASE + maxLobe + sandbarBridge + detail * 2.6;
    return applyMildTerracing(raw);
  };
}

function buildTwinPeaksHeightFn(
  rng: () => number,
  noise: (x: number, y: number) => number,
): (x: number, z: number) => number {
  const axisAngle = (rng() - 0.5) * 1.0;
  const sep = 28 + rng() * 4;
  const cx1 = 64 - Math.cos(axisAngle) * sep;
  const cz1 = 64 - Math.sin(axisAngle) * sep;
  const cx2 = 64 + Math.cos(axisAngle) * sep;
  const cz2 = 64 + Math.sin(axisAngle) * sep;
  const peakHeight1 = 30 + rng() * 5;
  const peakHeight2 = 30 + rng() * 5;
  const dirX = Math.cos(axisAngle);
  const dirZ = Math.sin(axisAngle);

  return (x: number, z: number): number => {
    const d1 = Math.hypot(x - cx1, z - cz1);
    const d2 = Math.hypot(x - cx2, z - cz2);

    // Foothill shelf + upper peak so both shores and high shoulders are playable
    const shelf1 = smoothstep(35, 16, d1) * 11;
    const spire1 = smoothstep(20, 0, d1) * (peakHeight1 - 11);
    const shelf2 = smoothstep(35, 16, d2) * 11;
    const spire2 = smoothstep(20, 0, d2) * (peakHeight2 - 11);

    // Central strait perpendicular to axis separating the two peaks
    const alongAxis = Math.abs((x - 64) * dirX + (z - 64) * dirZ);
    const straitCarve = (1 - smoothstep(4, 13, alongAxis)) * 9.5;

    const detail = fbm2D(noise, x * 0.026, z * 0.026, 3);
    const raw = SEABED_BASE + Math.max(shelf1 + spire1, shelf2 + spire2) + detail * 2.6 - straitCarve;
    return applyMildTerracing(raw);
  };
}

function buildAtollHeightFn(
  rng: () => number,
  noise: (x: number, y: number) => number,
): (x: number, z: number) => number {
  const centerX = 64 + (rng() - 0.5) * 3;
  const centerZ = 64 + (rng() - 0.5) * 3;
  const ringRadius = 36 + rng() * 4; // 36..40
  const mouthAngle = rng() * Math.PI * 2;
  const ringWidth = 14.0;

  return (x: number, z: number): number => {
    const dx = x - centerX;
    const dz = z - centerZ;
    const dist = Math.hypot(dx, dz);
    const angle = Math.atan2(dz, dx);

    const radialNoise = noise(x * 0.035, z * 0.035) * 3.0;
    const ringDist = Math.abs(dist + radialNoise - ringRadius);
    // Broaden the ring crest slightly so the rim has walkable beaches and ridges
    const ringProfile = smoothstep(ringWidth, 3.0, ringDist);
    const ringHeight = ringProfile * 13.5;

    // Small ocean mouth breaching the ring
    let angleDiff = Math.abs(angle - mouthAngle);
    if (angleDiff > Math.PI) angleDiff = Math.PI * 2 - angleDiff;
    const mouthCut = (1 - smoothstep(0.18, 0.42, angleDiff)) * 12.0;

    // Shallow inner lagoon floor
    const lagoonDepth = dist < ringRadius - 11 ? 0.5 : 0;
    const detail = fbm2D(noise, x * 0.03, z * 0.03, 3);
    const raw = SEABED_BASE + ringHeight + detail * 2.2 - mouthCut - lagoonDepth;
    return applyMildTerracing(raw);
  };
}

function buildFortressMesaHeightFn(
  rng: () => number,
  noise: (x: number, y: number) => number,
): (x: number, z: number) => number {
  const centerX = 64 + (rng() - 0.5) * 4;
  const centerZ = 64 + (rng() - 0.5) * 4;
  const rampAngles = [rng() * Math.PI * 2];
  rampAngles.push(rampAngles[0] + Math.PI * (0.85 + rng() * 0.3));

  return (x: number, z: number): number => {
    const dx = x - centerX;
    const dz = z - centerZ;
    const dist = Math.hypot(dx, dz) + noise(x * 0.032, z * 0.032) * 3.5;
    const angle = Math.atan2(dz, dx);

    // Coastal ledge + broad elevated mesa plateau
    const outerLedge = smoothstep(46, 32, dist) * 8.5;
    const innerPlateau = smoothstep(31, 20, dist) * 10.5;

    // Gentle ramp corridors cutting into the mesa rim
    let rampBlend = 0;
    for (const ra of rampAngles) {
      let diff = Math.abs(angle - ra);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      const inSector = 1 - smoothstep(0.16, 0.42, diff);
      const radialBand = smoothstep(14, 24, dist) * (1 - smoothstep(32, 42, dist));
      rampBlend = Math.max(rampBlend, inSector * radialBand);
    }

    const detail = fbm2D(noise, x * 0.03, z * 0.03, 3);
    const plateauHeight = SEABED_BASE + outerLedge + innerPlateau * (1 - rampBlend * 0.45) + detail * 1.8;
    return applyMildTerracing(plateauHeight);
  };
}

function pickVoxelMaterial(
  biome: BiomeId,
  y: number,
  topY: number,
  slope: number,
  pocketNoise: number,
): VoxelMaterial {
  if (y === 0) return VoxelMaterial.BEDROCK;
  const depth = topY - y;

  switch (biome) {
    case 'temperate':
      if (topY <= 8) {
        return depth <= 2 ? VoxelMaterial.SAND : VoxelMaterial.ROCK;
      }
      if (topY >= 26 || depth > 3) {
        return VoxelMaterial.ROCK;
      }
      if (depth === 0) {
        return slope >= 3 ? VoxelMaterial.ROCK : VoxelMaterial.GRASS;
      }
      return VoxelMaterial.DIRT;

    case 'alpine':
      if (topY < 11 || depth > 3 || slope >= 3) {
        return VoxelMaterial.ROCK;
      }
      if (depth === 0) {
        return VoxelMaterial.SNOW;
      }
      return VoxelMaterial.DIRT;

    case 'desert':
      if (depth <= 2 || topY <= 12) {
        return VoxelMaterial.SAND;
      }
      if (depth <= 6) {
        return VoxelMaterial.DIRT;
      }
      return VoxelMaterial.ROCK;

    case 'volcanic':
      if (depth === 0 || topY <= 9) {
        return slope >= 2.5 && topY > 10 ? VoxelMaterial.ROCK : VoxelMaterial.CHARRED;
      }
      if (depth <= 3 && pocketNoise > 0.15) {
        return VoxelMaterial.DIRT;
      }
      return VoxelMaterial.ROCK;
  }
}

/**
 * Deterministically generates a voxel island inside `grid` using the specified seed,
 * island preset, and biome, enforcing an underwater diorama border and `y = 0` bedrock.
 */
export function generateIsland(
  grid: VoxelGrid,
  options: { seed: string; preset: IslandPreset; biome: BiomeId },
): void {
  grid.clear();

  const rng = createRng(`${options.seed}:${options.preset}:${options.biome}`);
  const noise2D = createNoise2D(createRng(Math.floor(rng() * 0xffffffff)));
  const noise3D = createNoise3D(createRng(Math.floor(rng() * 0xffffffff)));

  let heightFn: (x: number, z: number) => number;
  switch (options.preset) {
    case 'archipelago':
      heightFn = buildArchipelagoHeightFn(rng, noise2D);
      break;
    case 'twin_peaks':
      heightFn = buildTwinPeaksHeightFn(rng, noise2D);
      break;
    case 'atoll':
      heightFn = buildAtollHeightFn(rng, noise2D);
      break;
    case 'fortress_mesa':
      heightFn = buildFortressMesaHeightFn(rng, noise2D);
      break;
  }

  const heights = new Int16Array(GRID_X * GRID_Z);
  const pocketCache = new Float32Array(GRID_X * GRID_Z);

  for (let z = 0; z < GRID_Z; z++) {
    for (let x = 0; x < GRID_X; x++) {
      const idx = z * GRID_X + x;
      const mask = edgeFalloffMask(x, z);
      const raw = heightFn(x, z);
      const masked = SEABED_BASE + Math.max(0, raw - SEABED_BASE) * mask;
      let h = Math.round(masked);

      if (x < BORDER_MARGIN || x > GRID_X - 1 - BORDER_MARGIN || z < BORDER_MARGIN || z > GRID_Z - 1 - BORDER_MARGIN) {
        h = Math.min(h, Math.floor(INITIAL_WATER_LEVEL) - 1);
      }

      heights[idx] = clamp(h, 1, GRID_Y - 2);
      pocketCache[idx] = noise2D(x * 0.12 + 31.7, z * 0.12 - 19.3);
    }
  }

  // Write terrain columns & carve occasional mid-elevation arches/caves
  const minArchY = Math.floor(INITIAL_WATER_LEVEL) + 1;
  for (let z = 0; z < GRID_Z; z++) {
    for (let x = 0; x < GRID_X; x++) {
      const idx = z * GRID_X + x;
      const topY = heights[idx];

      const hL = heights[z * GRID_X + Math.max(0, x - 1)];
      const hR = heights[z * GRID_X + Math.min(GRID_X - 1, x + 1)];
      const hD = heights[Math.max(0, z - 1) * GRID_X + x];
      const hU = heights[Math.min(GRID_Z - 1, z + 1) * GRID_X + x];
      const slope = Math.max(Math.abs(hL - hR), Math.abs(hD - hU)) * 0.5;
      const pocketNoise = pocketCache[idx];

      grid.set(x, 0, z, VoxelMaterial.BEDROCK);

      for (let y = 1; y <= topY; y++) {
        // Carve occasional small arches/caves only when >= 3 solid voxels remain above
        if (topY >= 12 && y >= minArchY && y <= topY - 3) {
          const caveVal = noise3D(x * 0.11, y * 0.14, z * 0.11);
          if (caveVal > 0.56) {
            continue;
          }
        }

        const mat = pickVoxelMaterial(options.biome, y, topY, slope, pocketNoise);
        grid.set(x, y, z, mat);
      }
    }
  }

  grid.markAllDirty();
}
