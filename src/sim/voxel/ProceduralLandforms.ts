import type { ProceduralPreset } from '../core/Types';

/** Seeded 2D gradient noise function returning values in `[-1, 1]`. */
export type Noise2D = (x: number, y: number) => number;

/**
 * Resolution and water-level parameters passed into procedural heightfield builders.
 */
export interface ProceduralLandformContext {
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

interface PolylineQueryResult {
  dist: number;
  t: number;
}

interface CompiledPolyline {
  segCount: number;
  x0: Float64Array;
  z0: Float64Array;
  dx: Float64Array;
  dz: Float64Array;
  invLenSq: Float64Array;
  t0: Float64Array;
  tSpan: Float64Array;
  totalLength: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Multi-octave 2D fractional Brownian motion returning values roughly in `[-1, 1]`.
 */
export function fbm2D(
  noise: Noise2D,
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
    freq *= 2.03;
  }
  return norm > 0 ? sum / norm : 0;
}

/**
 * Multi-octave ridged multifractal noise (`1 - |n|`) returning values in `[0, 1]`.
 */
export function ridgedFbm2D(
  noise: Noise2D,
  x: number,
  z: number,
  octaves = 4,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    let signal = 1 - Math.abs(noise(x * freq, z * freq));
    signal = signal * signal * weight;
    weight = clamp(signal * 1.6, 0.25, 1);
    sum += signal * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return norm > 0 ? clamp(sum / norm, 0, 1) : 0;
}

/**
 * Applies smooth 2D domain warping to `(x, z)` using offset noise channels.
 */
export function domainWarp2D(
  noise: Noise2D,
  x: number,
  z: number,
  freq: number,
  amp: number,
  seedOffX = 37.3,
  seedOffZ = -51.9,
): [number, number] {
  const wx = noise(x * freq + seedOffX, z * freq + seedOffZ) * amp;
  const wz = noise(x * freq - seedOffZ + 19.1, z * freq + seedOffX - 11.7) * amp;
  return [x + wx, z + wz];
}

/**
 * Computes minimum Euclidean distance from `(x, z)` to a piecewise-linear polyline.
 */
export function distToPolyline(
  x: number,
  z: number,
  pts: ReadonlyArray<readonly [number, number]>,
): number {
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) {
    const dx = x - pts[0][0];
    const dz = z - pts[0][1];
    return Math.sqrt(dx * dx + dz * dz);
  }
  let minSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const x0 = pts[i][0];
    const z0 = pts[i][1];
    const dx = pts[i + 1][0] - x0;
    const dz = pts[i + 1][1] - z0;
    const lenSq = dx * dx + dz * dz;
    let proj = 0;
    if (lenSq > 1e-9) {
      proj = clamp(((x - x0) * dx + (z - z0) * dz) / lenSq, 0, 1);
    }
    const px = x0 + dx * proj;
    const pz = z0 + dz * proj;
    const ex = x - px;
    const ez = z - pz;
    const dSq = ex * ex + ez * ez;
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

/**
 * Soft rounded-rectangle (super-ellipse, `p >= 3.5`) playable interior mask in `[0, 1]`.
 * Never circular: conforms gently to the diorama frame while fading toward the ocean border.
 */
export function superEllipseMask(
  x: number,
  z: number,
  ctx: ProceduralLandformContext,
  power = 4.4,
): number {
  const halfX = ctx.sizeX * 0.5;
  const halfZ = ctx.sizeZ * 0.5;
  const pad = ctx.borderMargin + ctx.borderTaper * 0.25;
  const rx = Math.max(8, halfX - pad);
  const rz = Math.max(8, halfZ - pad);
  const nx = Math.abs((x - halfX) / rx);
  const nz = Math.abs((z - halfZ) / rz);
  let r: number;
  if (power === 4) {
    const nx2 = nx * nx;
    const nz2 = nz * nz;
    r = Math.sqrt(Math.sqrt(nx2 * nx2 + nz2 * nz2));
  } else {
    r = Math.pow(Math.pow(nx, power) + Math.pow(nz, power), 1 / power);
  }
  return 1 - smoothstep(0.74, 1.03, r);
}

/**
 * Preset-tuned mild terracing strength consumed by `IslandGenerator`.
 */
export function getProceduralTerraceStrength(preset: ProceduralPreset): number {
  switch (preset) {
    case 'canyon_mesa':
      return 0.72;
    case 'fjord_strait':
      return 0.5;
    case 'peninsula_bay':
      return 0.35;
    case 'shattered_archipelago':
      return 0.3;
    case 'alpine_ridge':
      return 0.18;
  }
}

function compilePolyline(pts: ReadonlyArray<readonly [number, number]>): CompiledPolyline {
  const segCount = Math.max(0, pts.length - 1);
  const x0 = new Float64Array(segCount);
  const z0 = new Float64Array(segCount);
  const dx = new Float64Array(segCount);
  const dz = new Float64Array(segCount);
  const invLenSq = new Float64Array(segCount);
  const t0 = new Float64Array(segCount);
  const tSpan = new Float64Array(segCount);
  const cumLen = new Float64Array(segCount + 1);

  let total = 0;
  for (let i = 0; i < segCount; i++) {
    const sx = pts[i][0];
    const sz = pts[i][1];
    const ex = pts[i + 1][0] - sx;
    const ez = pts[i + 1][1] - sz;
    const lenSq = ex * ex + ez * ez;
    const len = Math.sqrt(lenSq);
    x0[i] = sx;
    z0[i] = sz;
    dx[i] = ex;
    dz[i] = ez;
    invLenSq[i] = lenSq > 1e-9 ? 1 / lenSq : 0;
    total += len;
    cumLen[i + 1] = total;
  }

  const invTotal = total > 1e-9 ? 1 / total : 0;
  for (let i = 0; i < segCount; i++) {
    t0[i] = cumLen[i] * invTotal;
    tSpan[i] = (cumLen[i + 1] - cumLen[i]) * invTotal;
  }

  return { segCount, x0, z0, dx, dz, invLenSq, t0, tSpan, totalLength: total };
}

function queryPolyline(
  x: number,
  z: number,
  poly: CompiledPolyline,
  out: PolylineQueryResult,
): void {
  let bestSq = Infinity;
  let bestT = 0;
  const n = poly.segCount;
  const x0Arr = poly.x0;
  const z0Arr = poly.z0;
  const dxArr = poly.dx;
  const dzArr = poly.dz;
  const invArr = poly.invLenSq;

  for (let i = 0; i < n; i++) {
    const sx = x0Arr[i];
    const sz = z0Arr[i];
    const ex = dxArr[i];
    const ez = dzArr[i];
    let proj = ((x - sx) * ex + (z - sz) * ez) * invArr[i];
    if (proj < 0) proj = 0;
    else if (proj > 1) proj = 1;
    const rx = x - (sx + ex * proj);
    const rz = z - (sz + ez * proj);
    const dSq = rx * rx + rz * rz;
    if (dSq < bestSq) {
      bestSq = dSq;
      bestT = poly.t0[i] + poly.tSpan[i] * proj;
    }
  }

  out.dist = Math.sqrt(bestSq);
  out.t = bestT;
}

/**
 * Pre-border dry-land floor guarantee for noise-thresholded landforms.
 * If fewer than `minFraction` (12%) of playable interior cells exceed `waterLevel + 2`,
 * deterministically lifts only cells above `seabedBase + 0.5` so deep ocean basins stay
 * submerged while dry land meets `>= targetFraction` (15%).
 */
function ensureDryLandFloor(
  heights: Float32Array,
  ctx: ProceduralLandformContext,
  minFraction = 0.12,
  targetFraction = 0.16,
): void {
  const { sizeX, sizeZ, borderMargin, waterLevel, seabedBase } = ctx;
  const dryThresh = waterLevel + 2;
  const liftFloor = seabedBase + 0.5;

  let playableTotal = 0;
  let dryCount = 0;
  for (let z = borderMargin; z < sizeZ - borderMargin; z++) {
    const row = z * sizeX;
    for (let x = borderMargin; x < sizeX - borderMargin; x++) {
      playableTotal++;
      if (heights[row + x] > dryThresh) dryCount++;
    }
  }

  if (playableTotal === 0 || dryCount / playableTotal >= minFraction) {
    return;
  }

  const candidates: number[] = [];
  for (let z = borderMargin; z < sizeZ - borderMargin; z++) {
    const row = z * sizeX;
    for (let x = borderMargin; x < sizeX - borderMargin; x++) {
      const h = heights[row + x];
      if (h > liftFloor && superEllipseMask(x, z, ctx, 4) >= 0.5) {
        candidates.push(h);
      }
    }
  }

  const rampSpan = 0.7;
  let lift = 4.0 * ctx.scaleY;
  const targetCount = Math.ceil(playableTotal * targetFraction);
  if (candidates.length >= targetCount) {
    candidates.sort((a, b) => b - a);
    const quantileH = candidates[targetCount - 1];
    const qWeight = Math.max(0.25, smoothstep(liftFloor, liftFloor + rampSpan, quantileH));
    lift = clamp((dryThresh + 0.75 - quantileH) / qWeight, 1.5, 11.0 * ctx.scaleY);
  } else {
    lift = 7.5 * ctx.scaleY;
  }

  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const idx = row + x;
      const h = heights[idx];
      if (h <= liftFloor) continue;
      const frame = superEllipseMask(x, z, ctx, 4);
      if (frame <= 0.01) continue;
      const basinWeight = smoothstep(liftFloor, liftFloor + rampSpan, h);
      heights[idx] = h + lift * basinWeight * frame;
    }
  }
}

/**
 * 1. `shattered_archipelago`
 * Domain-warped multi-octave continent noise inside a soft super-elliptical playable frame,
 * yielding 3-6 jagged cove-indented islands with peninsulas, rocky islets, and shallow shoals.
 */
function buildShatteredArchipelagoField(
  ctx: ProceduralLandformContext,
  rng: () => number,
  noise2D: Noise2D,
): Float32Array {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const heights = new Float32Array(sizeX * sizeZ);

  const offX = (rng() - 0.5) * 200;
  const offZ = (rng() - 0.5) * 200;
  const warpOffX = (rng() - 0.5) * 180 + 41.7;
  const warpOffZ = (rng() - 0.5) * 180 - 63.1;
  const grainAngle = rng() * Math.PI;
  const cosA = Math.cos(grainAngle);
  const sinA = Math.sin(grainAngle);
  const halfX = sizeX * 0.5;
  const halfZ = sizeZ * 0.5;

  const warpFreq = 0.019 / scaleXZ;
  const warpAmp = 14.5 * scaleXZ;
  const contFreq = 0.031 / scaleXZ;
  const coveFreq = 0.074 / scaleXZ;
  const ridgeFreq = 0.05 / scaleXZ;

  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    const rz = z - halfZ;
    for (let x = 0; x < sizeX; x++) {
      const rx = x - halfX;

      // Strong 2D domain warp for irregular coves, headlands, and jagged peninsulas
      const wX = noise2D(x * warpFreq + warpOffX, z * warpFreq + warpOffZ) * warpAmp;
      const wZ = noise2D(x * warpFreq - warpOffZ + 23.4, z * warpFreq + warpOffX - 17.8) * warpAmp;
      const wx = x + wX;
      const wz = z + wZ;

      // Anisotropic rotated tectonic coordinates so islands form fractured chains rather than round blobs
      const ax = (rx + wX) * cosA - (rz + wZ) * sinA;
      const az = (rx + wX) * sinA + (rz + wZ) * cosA;
      const sx = ax * 0.85 + offX;
      const sz = az * 1.26 + offZ;

      // Multi-octave continent + cove harmonics, centered near zero so ocean naturally separates 3-6 islands
      const continent = fbm2D(noise2D, sx * contFreq, sz * contFreq, 3);
      const cove = fbm2D(noise2D, wx * coveFreq + offX * 0.5, wz * coveFreq - offZ * 0.5, 2);

      // Soft rounded-box playable frame, gently faded near borders without biasing the center upward
      const frame = superEllipseMask(x + wX * 0.28, z + wZ * 0.28, ctx, 4);
      const rawSignal = continent * 0.8 + cove * 0.26;
      const signal = rawSignal - (1 - frame) * 0.62;

      let h: number;
      if (signal > 0.025) {
        const landT = clamp((signal - 0.025) / 0.48, 0, 1);
        const coastRise = smoothstep(0, 0.26, landT) * 4.8 * scaleY;
        const interiorHills = Math.pow(landT, 1.25) * 11.5 * scaleY;
        const ridge = ridgedFbm2D(noise2D, wx * ridgeFreq - offZ * 0.3, wz * ridgeFreq + offX * 0.3, 2);
        const crags = ridge * ridge * smoothstep(0.15, 0.8, landT) * 5.8 * scaleY;
        h = waterLevel + 0.6 + coastRise + interiorHills + crags;
      } else if (signal > -0.11) {
        // Shallow sandbar shoals weaving between neighboring islands
        const shoalT = (signal + 0.11) / 0.135;
        h = lerp(seabedBase, waterLevel - 0.35, smoothstep(0, 1, shoalT));
      } else {
        h = seabedBase;
      }

      const outerFrame = superEllipseMask(x, z, ctx, 4);
      heights[row + x] = seabedBase + Math.max(0, h - seabedBase) * smoothstep(0.0, 0.24, outerFrame);
    }
  }

  ensureDryLandFloor(heights, ctx, 0.12, 0.18);
  return heights;
}

/**
 * 2. `fjord_strait`
 * Domain-warped highland terrain cleaved by a sinuous S-curve main fjord channel
 * plus 2-3 branching side-fjord inlets, flanked by steep terraced cliff walls and ledges.
 */
function buildFjordStraitField(
  ctx: ProceduralLandformContext,
  rng: () => number,
  noise2D: Noise2D,
): Float32Array {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const heights = new Float32Array(sizeX * sizeZ);
  const halfX = sizeX * 0.5;
  const halfZ = sizeZ * 0.5;

  // Seeded bearing for the main S-curve fjord channel
  const theta = rng() * Math.PI * 2;
  const dirX = Math.cos(theta);
  const dirZ = Math.sin(theta);
  const perpX = -dirZ;
  const perpZ = dirX;

  const sAmp1 = (13 + rng() * 9) * scaleXZ * (rng() < 0.5 ? 1 : -1);
  const sAmp2 = (4 + rng() * 5) * scaleXZ * (rng() < 0.5 ? 1 : -1);
  const sPhase = (rng() - 0.5) * 0.7;
  const centerShift = (rng() - 0.5) * 7 * scaleXZ;
  const span = Math.max(sizeX, sizeZ) * 0.62;

  const mainPts: Array<[number, number]> = [];
  const mainSamples = 14;
  for (let i = 0; i <= mainSamples; i++) {
    const u = i / mainSamples;
    const along = (u * 2 - 1) * span;
    const lateral =
      centerShift +
      Math.sin((u * 2 - 1) * Math.PI * 0.95 + sPhase) * sAmp1 +
      Math.sin((u * 2 - 1) * Math.PI * 1.9 - sPhase) * sAmp2;
    mainPts.push([
      halfX + dirX * along + perpX * lateral,
      halfZ + dirZ * along + perpZ * lateral,
    ]);
  }
  const mainPoly = compilePolyline(mainPts);

  // Build 2-3 branching side-fjord inlets off alternating banks
  const sideCount = rng() < 0.45 ? 2 : 3;
  const sideAnchors = sideCount === 2 ? [0.34, 0.66] : [0.27, 0.52, 0.76];
  const sidePolys: CompiledPolyline[] = [];
  const sideStartSide = rng() < 0.5 ? 1 : -1;

  for (let i = 0; i < sideCount; i++) {
    const tAnchor = clamp(sideAnchors[i] + (rng() - 0.5) * 0.06, 0.2, 0.8);
    const idxF = tAnchor * mainSamples;
    const i0 = Math.min(mainSamples - 1, Math.floor(idxF));
    const frac = idxF - i0;
    const ax = lerp(mainPts[i0][0], mainPts[i0 + 1][0], frac);
    const az = lerp(mainPts[i0][1], mainPts[i0 + 1][1], frac);

    const side = i % 2 === 0 ? sideStartSide : -sideStartSide;
    const branchAngle = theta + side * (0.95 + rng() * 0.45);
    const bx = Math.cos(branchAngle);
    const bz = Math.sin(branchAngle);
    const bPerpX = -bz;
    const bPerpZ = bx;
    const branchLen = (28 + rng() * 14) * scaleXZ;
    const bend = (rng() - 0.5) * 10 * scaleXZ;

    const sPts: Array<[number, number]> = [];
    for (let k = 0; k <= 6; k++) {
      const v = k / 6;
      const curve = Math.sin(v * Math.PI) * bend;
      sPts.push([
        ax + bx * (v * branchLen) + bPerpX * curve,
        az + bz * (v * branchLen) + bPerpZ * curve,
      ]);
    }
    sidePolys.push(compilePolyline(sPts));
  }

  const offX = (rng() - 0.5) * 160;
  const offZ = (rng() - 0.5) * 160;
  const widthPhase = rng() * Math.PI * 2;
  const warpFreq = 0.024 / scaleXZ;
  const landFreq = 0.032 / scaleXZ;
  const ridgeFreq = 0.048 / scaleXZ;
  const pad = ctx.borderMargin + ctx.borderTaper * 0.25;
  const invRx = 1 / Math.max(8, halfX - pad);
  const invRz = 1 / Math.max(8, halfZ - pad);

  const qMain: PolylineQueryResult = { dist: 0, t: 0 };
  const qSide: PolylineQueryResult = { dist: 0, t: 0 };

  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const wX = noise2D(x * warpFreq + offX, z * warpFreq + offZ) * 13.5 * scaleXZ;
      const wZ = noise2D(x * warpFreq - offZ + 31.1, z * warpFreq + offX - 19.3) * 13.5 * scaleXZ;
      const wx = x + wX;
      const wz = z + wZ;

      const landNoise = fbm2D(noise2D, wx * landFreq + offX * 0.4, wz * landFreq - offZ * 0.4, 3);
      const ridge = ridgedFbm2D(noise2D, wx * ridgeFreq - offZ * 0.2, wz * ridgeFreq + offX * 0.2, 3);

      // Softly-tapering warped super-ellipse distance so outer coastline has craggy capes & coves (never a rounded box!)
      const nx = Math.abs((wx - halfX) * invRx);
      const nz = Math.abs((wz - halfZ) * invRz);
      const nx2 = nx * nx;
      const nz2 = nz * nz;
      const rSuper = Math.sqrt(Math.sqrt(nx2 * nx2 + nz2 * nz2));
      const softCoast = 1 - smoothstep(0.42, 1.02, rSuper - landNoise * 0.28);

      const coastProfile = smoothstep(0.16, 0.48, softCoast + (ridge - 0.35) * 0.14);
      // Glacial highland topography: varied peaks, valleys, and steep cliff terraces (waterLevel + 10..24 * scaleY)
      const highlandH =
        seabedBase +
        coastProfile *
          (waterLevel - seabedBase + (10.0 + (landNoise * 0.5 + 0.5) * 7.8 + ridge * 8.2) * scaleY);

      // Jagged fjord cliff walls: warp channel coordinates + modulate channel half-width with noise
      const cx = x + wX * 0.55;
      const cz = z + wZ * 0.55;
      queryPolyline(cx, cz, mainPoly, qMain);

      const cliffJitter = landNoise * 2.2 * scaleXZ;
      const mainHalfW = (5.8 + 1.7 * Math.sin(qMain.t * Math.PI * 3.0 + widthPhase)) * scaleXZ + cliffJitter;
      let channelFactor = 1.0;

      if (qMain.dist < mainHalfW + 10.5 * scaleXZ) {
        const dFromWater = qMain.dist - mainHalfW;
        if (dFromWater <= 0) {
          channelFactor = 0;
        } else {
          // Steep fjord wall with a walkable glacial cliff ledge partway up
          const wallT = dFromWater / (10.5 * scaleXZ);
          const lowerCliff = smoothstep(0.0, 0.32, wallT) * 0.42;
          const upperCliff = smoothstep(0.45, 0.96, wallT) * 0.58;
          channelFactor = lowerCliff + upperCliff;
        }
      }

      // Carve branching side-fjord inlets with irregular rock headlands
      for (let i = 0; i < sidePolys.length; i++) {
        queryPolyline(cx, cz, sidePolys[i], qSide);
        const sideHalfW = (3.4 + 1.8 * (1 - qSide.t)) * scaleXZ + cliffJitter * 0.65;
        if (qSide.dist < sideHalfW + 7.5 * scaleXZ) {
          const dFromSide = qSide.dist - sideHalfW;
          let sf: number;
          if (dFromSide <= 0) {
            sf = 0;
          } else {
            const wt = dFromSide / (7.5 * scaleXZ);
            sf = smoothstep(0.0, 0.34, wt) * 0.4 + smoothstep(0.46, 0.95, wt) * 0.6;
          }
          if (sf < channelFactor) channelFactor = sf;
        }
      }

      const h =
        channelFactor <= 0.001
          ? seabedBase
          : seabedBase + (highlandH - seabedBase) * channelFactor;

      const outerMask = superEllipseMask(x, z, ctx, 4);
      heights[row + x] = seabedBase + Math.max(0, h - seabedBase) * smoothstep(0.0, 0.24, outerMask);
    }
  }

  return heights;
}

/**
 * 3. `alpine_ridge`
 * Sweeping curved mountain spine (ridged multifractal noise along a seeded Bezier polyline)
 * + 2 branching spur ridges, walkable mountain passes/saddles, and broad flanking foothills.
 */
function buildAlpineRidgeField(
  ctx: ProceduralLandformContext,
  rng: () => number,
  noise2D: Noise2D,
): Float32Array {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const heights = new Float32Array(sizeX * sizeZ);
  const halfX = sizeX * 0.5;
  const halfZ = sizeZ * 0.5;

  const theta = rng() * Math.PI * 2;
  const dirX = Math.cos(theta);
  const dirZ = Math.sin(theta);
  const perpX = -dirZ;
  const perpZ = dirX;
  const bowSign = rng() < 0.5 ? 1 : -1;

  // Keep spine endpoints comfortably inside playable bounds so coastal capes taper organically (no box clipping)
  const halfSpan = Math.min(sizeX, sizeZ) * 0.31;
  const p0x = halfX - dirX * halfSpan + perpX * (bowSign * -6 * scaleXZ);
  const p0z = halfZ - dirZ * halfSpan + perpZ * (bowSign * -6 * scaleXZ);
  const p1x = halfX + dirX * ((rng() - 0.5) * 10 * scaleXZ) + perpX * (bowSign * (15 + rng() * 6) * scaleXZ);
  const p1z = halfZ + dirZ * ((rng() - 0.5) * 10 * scaleXZ) + perpZ * (bowSign * (15 + rng() * 6) * scaleXZ);
  const p2x = halfX + dirX * halfSpan + perpX * (bowSign * (-4 + (rng() - 0.5) * 6) * scaleXZ);
  const p2z = halfZ + dirZ * halfSpan + perpZ * (bowSign * (-4 + (rng() - 0.5) * 6) * scaleXZ);

  const spinePts: Array<[number, number]> = [];
  const spineSamples = 14;
  for (let i = 0; i <= spineSamples; i++) {
    const t = i / spineSamples;
    const omt = 1 - t;
    const x = omt * omt * p0x + 2 * omt * t * p1x + t * t * p2x;
    const z = omt * omt * p0z + 2 * omt * t * p1z + t * t * p2z;
    spinePts.push([x, z]);
  }
  const spinePoly = compilePolyline(spinePts);

  // Two branching spur ridges sprouting on opposite sides of the main range
  const spurPolys: CompiledPolyline[] = [];
  const spurTs = [0.32 + (rng() - 0.5) * 0.05, 0.68 + (rng() - 0.5) * 0.05];
  for (let s = 0; s < 2; s++) {
    const tA = spurTs[s];
    const omt = 1 - tA;
    const ax = omt * omt * p0x + 2 * omt * tA * p1x + tA * tA * p2x;
    const az = omt * omt * p0z + 2 * omt * tA * p1z + tA * tA * p2z;
    const tx = 2 * omt * (p1x - p0x) + 2 * tA * (p2x - p1x);
    const tz = 2 * omt * (p1z - p0z) + 2 * tA * (p2z - p1z);
    const baseAngle = Math.atan2(tz, tx);
    const side = s === 0 ? bowSign : -bowSign;
    const spurAngle = baseAngle + side * (1.0 + rng() * 0.38);
    const sDirX = Math.cos(spurAngle);
    const sDirZ = Math.sin(spurAngle);
    const sPerpX = -sDirZ;
    const sPerpZ = sDirX;
    const spurLen = (22 + rng() * 8) * scaleXZ;
    const spurBend = (rng() - 0.5) * 8 * scaleXZ;

    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= 6; k++) {
      const v = k / 6;
      const curve = Math.sin(v * Math.PI) * spurBend;
      pts.push([
        ax + sDirX * (v * spurLen) + sPerpX * curve,
        az + sDirZ * (v * spurLen) + sPerpZ * curve,
      ]);
    }
    spurPolys.push(compilePolyline(pts));
  }

  // Two walkable mountain passes (saddles) along the spine
  const passT1 = 0.36 + (rng() - 0.5) * 0.05;
  const passT2 = 0.66 + (rng() - 0.5) * 0.05;

  const offX = (rng() - 0.5) * 160;
  const offZ = (rng() - 0.5) * 160;
  const warpFreq = 0.023 / scaleXZ;
  const ridgeFreq = 0.04 / scaleXZ;
  const detailFreq = 0.048 / scaleXZ;

  const qSpine: PolylineQueryResult = { dist: 0, t: 0 };
  const qSpur: PolylineQueryResult = { dist: 0, t: 0 };

  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const wX = noise2D(x * warpFreq + offX, z * warpFreq + offZ) * 9.5 * scaleXZ;
      const wZ = noise2D(x * warpFreq - offZ + 29.7, z * warpFreq + offX - 13.4) * 9.5 * scaleXZ;
      const wx = x + wX;
      const wz = z + wZ;

      queryPolyline(wx, wz, spinePoly, qSpine);

      const endFade = smoothstep(0.0, 0.14, qSpine.t) * smoothstep(1.0, 0.86, qSpine.t);
      const spineEnvelope = 0.42 + 0.58 * endFade;

      // Walkable mountain passes dip the high crest into traversable saddles
      const dp1 = (qSpine.t - passT1) / 0.08;
      const dp2 = (qSpine.t - passT2) / 0.08;
      const saddleDip = 0.36 * (Math.exp(-dp1 * dp1) + Math.exp(-dp2 * dp2));

      // Taper foothill apron slightly toward the spine ends so coastal capes form natural points
      const foothillWidth = (24 + 10 * endFade) * scaleXZ;
      const spineFoothill = 1 - smoothstep(8 * scaleXZ, foothillWidth, qSpine.dist);
      const spineCore = Math.pow(1 - smoothstep(0, 16.5 * scaleXZ, qSpine.dist), 1.45);

      let spurFoothill = 0;
      let spurCore = 0;
      for (let s = 0; s < spurPolys.length; s++) {
        queryPolyline(wx, wz, spurPolys[s], qSpur);
        const taper = 1 - 0.6 * qSpur.t;
        const sf = (1 - smoothstep(5 * scaleXZ, (17 + 7 * taper) * scaleXZ, qSpur.dist)) * (0.65 + 0.35 * taper);
        const sc = Math.pow(1 - smoothstep(0, 11.5 * scaleXZ, qSpur.dist), 1.45) * taper;
        if (sf > spurFoothill) spurFoothill = sf;
        if (sc > spurCore) spurCore = sc;
      }

      const ridgeNoise = ridgedFbm2D(noise2D, wx * ridgeFreq + offX * 0.3, wz * ridgeFreq - offZ * 0.3, 3);
      const detail = fbm2D(noise2D, wx * detailFreq - offZ * 0.4, wz * detailFreq + offX * 0.4, 3);

      // Jagged alpine coastline mirroring the branching spine and glacial bays between spurs
      const combinedFootprint = Math.max(spineFoothill, spurFoothill * 0.94);
      const coastSignal = combinedFootprint + detail * 0.28 + (ridgeNoise - 0.45) * 0.12;
      const landMask = smoothstep(0.24, 0.46, coastSignal);

      const foothillElevation =
        (3.2 + smoothstep(0.3, 0.85, combinedFootprint) * 5.0 + (detail * 0.5 + 0.5) * 2.6) * scaleY;

      const mainPeakElevation =
        spineCore *
        spineEnvelope *
        (1 - saddleDip) *
        (15.0 + ridgeNoise * 13.0) *
        scaleY;

      const spurPeakElevation =
        spurCore * (9.5 + ridgeNoise * 8.5) * scaleY;

      const peakElevation = Math.max(mainPeakElevation, spurPeakElevation);
      const rawH =
        seabedBase +
        landMask * (waterLevel - seabedBase + foothillElevation + peakElevation);

      const frame = superEllipseMask(x, z, ctx, 4);
      heights[row + x] = seabedBase + Math.max(0, rawH - seabedBase) * smoothstep(0.0, 0.26, frame);
    }
  }

  return heights;
}

/**
 * 4. `canyon_mesa`
 * Irregular domain-warped 3-tier stepped mesa plateau sliced by 2-3 winding canyon gorges
 * down to near-water level, with 1-2 narrow destructible rock causeways/saddles bridging the
 * main gorge (3-5 voxels below mesa top) plus terraced access ramps.
 */
function buildCanyonMesaField(
  ctx: ProceduralLandformContext,
  rng: () => number,
  noise2D: Noise2D,
): Float32Array {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const heights = new Float32Array(sizeX * sizeZ);
  const halfX = sizeX * 0.5;
  const halfZ = sizeZ * 0.5;

  // Primary winding canyon gorge slicing across the mesa
  const theta = rng() * Math.PI * 2;
  const dirX = Math.cos(theta);
  const dirZ = Math.sin(theta);
  const perpX = -dirZ;
  const perpZ = dirX;
  const span = Math.max(sizeX, sizeZ) * 0.58;
  const bendAmp = (11 + rng() * 9) * scaleXZ * (rng() < 0.5 ? 1 : -1);
  const bendPhase = (rng() - 0.5) * 0.9;
  const canyonShift = (rng() - 0.5) * 6 * scaleXZ;

  const mainCanyonPts: Array<[number, number]> = [];
  const canyonSamples = 14;
  for (let i = 0; i <= canyonSamples; i++) {
    const u = i / canyonSamples;
    const along = (u * 2 - 1) * span;
    const lateral =
      canyonShift +
      Math.sin((u * 2 - 1) * Math.PI * 1.15 + bendPhase) * bendAmp +
      Math.cos((u * 2 - 1) * Math.PI * 2.1) * (3.5 * scaleXZ);
    mainCanyonPts.push([
      halfX + dirX * along + perpX * lateral,
      halfZ + dirZ * along + perpZ * lateral,
    ]);
  }
  const mainCanyon = compilePolyline(mainCanyonPts);

  // 1-2 tributary canyons branching off at sharp geological angles, coordinated with
  // 1-2 destructible rock causeways so every causeway maintains >= 0.14 clearance from tributaries
  const tribCount = rng() < 0.4 ? 1 : 2;
  const causewayCount = rng() < 0.35 ? 1 : 2;
  const tribEarly = rng() < 0.5;
  const tribAnchors =
    tribCount === 1
      ? [tribEarly ? 0.34 : 0.66]
      : [0.27, 0.73];
  const tribPolys: CompiledPolyline[] = [];
  const tribSide0 = rng() < 0.5 ? 1 : -1;

  for (let i = 0; i < tribCount; i++) {
    const jitter = tribCount === 1 ? 0.04 : 0.03;
    const tA = clamp(tribAnchors[i] + (rng() - 0.5) * jitter, 0.24, 0.76);
    const idxF = tA * canyonSamples;
    const i0 = Math.min(canyonSamples - 1, Math.floor(idxF));
    const frac = idxF - i0;
    const ax = lerp(mainCanyonPts[i0][0], mainCanyonPts[i0 + 1][0], frac);
    const az = lerp(mainCanyonPts[i0][1], mainCanyonPts[i0 + 1][1], frac);

    const side = i % 2 === 0 ? tribSide0 : -tribSide0;
    const branchAngle = theta + side * (1.05 + rng() * 0.42);
    const bx = Math.cos(branchAngle);
    const bz = Math.sin(branchAngle);
    const bPerpX = -bz;
    const bPerpZ = bx;
    const branchLen = (26 + rng() * 14) * scaleXZ;
    const bend = (rng() - 0.5) * 8 * scaleXZ;

    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= 6; k++) {
      const v = k / 6;
      pts.push([
        ax + bx * (v * branchLen) + bPerpX * Math.sin(v * Math.PI) * bend,
        az + bz * (v * branchLen) + bPerpZ * Math.sin(v * Math.PI) * bend,
      ]);
    }
    tribPolys.push(compilePolyline(pts));
  }

  // 1-2 narrow destructible rock causeways/saddles bridging across the main canyon gorge
  // Guaranteed >= 0.14 parametric clearance from every tributary junction along mainCanyon
  let causewayTs: number[];
  if (tribCount === 1) {
    if (causewayCount === 1) {
      causewayTs = [(tribEarly ? 0.6 : 0.4) + (rng() - 0.5) * 0.04];
    } else {
      causewayTs = tribEarly
        ? [0.52 + (rng() - 0.5) * 0.02, 0.68 + (rng() - 0.5) * 0.02]
        : [0.32 + (rng() - 0.5) * 0.02, 0.48 + (rng() - 0.5) * 0.02];
    }
  } else {
    if (causewayCount === 1) {
      causewayTs = [0.5 + (rng() - 0.5) * 0.06];
    } else {
      causewayTs = [0.44 + (rng() - 0.5) * 0.02, 0.56 + (rng() - 0.5) * 0.02];
    }
  }

  // Terraced access ramp positions along the main canyon rim (offset from tributaries and causeways)
  const rampTs = [0.18 + (rng() - 0.5) * 0.02, 0.82 + (rng() - 0.5) * 0.02];

  const offX = (rng() - 0.5) * 160;
  const offZ = (rng() - 0.5) * 160;
  const warpFreq = 0.023 / scaleXZ;
  const mesaFreq = 0.03 / scaleXZ;
  const detailFreq = 0.068 / scaleXZ;

  // 3 stepped geological mesa strata heights
  const tier1H = waterLevel + 5.5 * scaleY;
  const tier2H = waterLevel + 11.5 * scaleY;
  const tier3H = waterLevel + 17.5 * scaleY;
  // Causeway saddle sits 3-5 voxels below the upper mesa top (100% heightmap-native, destructible!)
  const causewayTopH = tier3H - 4.0 * scaleY;

  const qMain: PolylineQueryResult = { dist: 0, t: 0 };
  const qTrib: PolylineQueryResult = { dist: 0, t: 0 };
  const causewayHalfT = (3.0 * scaleXZ) / Math.max(1, mainCanyon.totalLength);
  const rampHalfT = (7.5 * scaleXZ) / Math.max(1, mainCanyon.totalLength);

  // Anisotropic rotated envelope so the outer mesa contour is fractured and asymmetric
  const mesaAngle = theta + 0.55;
  const cosM = Math.cos(mesaAngle);
  const sinM = Math.sin(mesaAngle);
  const pad = ctx.borderMargin + ctx.borderTaper * 0.25;
  const invRx = 1 / Math.max(8, halfX - pad);
  const invRz = 1 / Math.max(8, halfZ - pad);

  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    const rz = z - halfZ;
    for (let x = 0; x < sizeX; x++) {
      const rx = x - halfX;

      const wX = noise2D(x * warpFreq + offX, z * warpFreq + offZ) * 14.0 * scaleXZ;
      const wZ = noise2D(x * warpFreq - offZ + 17.9, z * warpFreq + offX - 27.3) * 14.0 * scaleXZ;
      const wx = x + wX;
      const wz = z + wZ;

      const broadNoise = fbm2D(noise2D, wx * mesaFreq + offX * 0.3, wz * mesaFreq - offZ * 0.3, 3);
      const microNoise = noise2D(x * detailFreq - offZ, z * detailFreq + offX);

      // Softly-tapering rotated super-ellipse radial coordinate reveals all 3 wide stepped mesa tiers organically!
      const ax = (rx + wX * 0.85) * cosM - (rz + wZ * 0.85) * sinM;
      const az = (rx + wX * 0.85) * sinM + (rz + wZ * 0.85) * cosM;
      const nx = Math.abs(ax * 0.9 * invRx);
      const nz = Math.abs(az * 1.12 * invRz);
      const nx2 = nx * nx;
      const nz2 = nz * nz;
      const rMesa = Math.sqrt(Math.sqrt(nx2 * nx2 + nz2 * nz2));
      const softMesa = 1 - smoothstep(0.24, 1.04, rMesa - broadNoise * 0.26);

      // Quantize into 3 wide, distinct flat-topped geological mesa strata
      const plateauSignal = clamp(softMesa * 0.96 + broadNoise * 0.24, 0, 1.25);

      let mesaH: number;
      if (plateauSignal < 0.2) {
        mesaH = lerp(seabedBase, waterLevel - 0.4, smoothstep(0.05, 0.2, plateauSignal));
      } else {
        const s1 = smoothstep(0.2, 0.26, plateauSignal);
        const s2 = smoothstep(0.42, 0.49, plateauSignal);
        const s3 = smoothstep(0.66, 0.73, plateauSignal);
        mesaH =
          seabedBase +
          s1 * (tier1H - seabedBase) +
          s2 * (tier2H - tier1H) +
          s3 * (tier3H - tier2H) +
          microNoise * 0.42 * scaleY;
      }

      // Carve winding canyon gorges with natural jagged rock erosion
      const cx = x + wX * 0.38;
      const cz = z + wZ * 0.38;
      queryPolyline(cx, cz, mainCanyon, qMain);

      const mainHalfW = (4.3 + broadNoise * 1.4) * scaleXZ;
      let rampStrength = 0;
      for (let r = 0; r < rampTs.length; r++) {
        const dtR = Math.abs(qMain.t - rampTs[r]);
        if (dtR < rampHalfT) {
          const rs = 1 - smoothstep(rampHalfT * 0.3, rampHalfT, dtR);
          if (rs > rampStrength) rampStrength = rs;
        }
      }

      const wallWidth = (3.8 + rampStrength * 7.5) * scaleXZ;
      let canyonCarve = 0;
      if (qMain.dist < mainHalfW + wallWidth) {
        canyonCarve = 1 - smoothstep(mainHalfW, mainHalfW + wallWidth, qMain.dist);
      }

      // Preserve 1-2 narrow destructible rock causeways/saddles bridging across the main gorge
      let causewayBlend = 0;
      if (canyonCarve > 0.01) {
        for (let c = 0; c < causewayTs.length; c++) {
          const dtC = Math.abs(qMain.t - causewayTs[c]);
          if (dtC < causewayHalfT) {
            const cb = 1 - smoothstep(causewayHalfT * 0.28, causewayHalfT, dtC);
            if (cb > causewayBlend) causewayBlend = cb;
          }
        }
      }

      // Carve tributary canyons
      for (let i = 0; i < tribPolys.length; i++) {
        queryPolyline(cx, cz, tribPolys[i], qTrib);
        const tribHalfW = (3.0 + 1.1 * (1 - qTrib.t) + broadNoise * 0.9) * scaleXZ;
        const tribWall = 3.5 * scaleXZ;
        if (qTrib.dist < tribHalfW + tribWall) {
          const tc = 1 - smoothstep(tribHalfW, tribHalfW + tribWall, qTrib.dist);
          if (tc > canyonCarve) {
            canyonCarve = tc;
            causewayBlend *= 0.2;
          }
        }
      }

      // Canyon floor hovers near water level (shallow river channel + rocky canyon floor)
      const floorH = waterLevel - 0.35 + broadNoise * 1.65;
      let finalH = mesaH;
      if (canyonCarve > 0.001 && mesaH > floorH) {
        const carvedH = lerp(mesaH, floorH, canyonCarve);
        if (causewayBlend > 0.01 && mesaH > waterLevel + 5 * scaleY) {
          const saddleTarget = Math.min(mesaH, causewayTopH + microNoise * 0.35 * scaleY);
          const bridgedH = lerp(carvedH, saddleTarget, causewayBlend * smoothstep(0.15, 0.55, canyonCarve));
          finalH = Math.max(carvedH, bridgedH);
        } else {
          finalH = carvedH;
        }
      }

      const outerFrame = superEllipseMask(x, z, ctx, 4);
      heights[row + x] = seabedBase + Math.max(0, finalH - seabedBase) * smoothstep(0.0, 0.22, outerFrame);
    }
  }

  return heights;
}

/**
 * 5. `peninsula_bay`
 * Curved C/J-shaped peninsula polyline with uneven width (broad mainland base,
 * winding rocky neck, elevated cliff headland) cradling a sheltered harbor bay
 * with 1-2 small bay-mouth islets.
 */
function buildPeninsulaBayField(
  ctx: ProceduralLandformContext,
  rng: () => number,
  noise2D: Noise2D,
): Float32Array {
  const { sizeX, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase } = ctx;
  const heights = new Float32Array(sizeX * sizeZ);
  const halfX = sizeX * 0.5;
  const halfZ = sizeZ * 0.5;

  // Bay mouth orientation and C vs J handedness
  const mouthAngle = rng() * Math.PI * 2;
  const flip = rng() < 0.5 ? 1 : -1;
  const cosM = Math.cos(mouthAngle);
  const sinM = Math.sin(mouthAngle);
  const perpX = -sinM * flip;
  const perpZ = cosM * flip;

  // Offset the sheltered harbor bay slightly toward the mouth so the mainland base is broad and deep
  const bayX = halfX + cosM * (5.0 * scaleXZ) + perpX * (-1.5 * scaleXZ);
  const bayZ = halfZ + sinM * (5.0 * scaleXZ) + perpZ * (-1.5 * scaleXZ);

  // Build asymmetric J/C-shaped peninsula spine polyline wrapping ~225-245 deg around the harbor bay
  // Opening is centered along local +u (mouthAngle), wrapping from +v mainland around -u back to -v cliff headland
  const penSamples = 16;
  const penPts: Array<[number, number]> = [];
  const arcSweep = (224 + rng() * 20) * (Math.PI / 180);
  const startAngle = 0.68;
  const neckWiggle = (3.4 + rng() * 2.4) * scaleXZ;
  const jStretchU = 1.06 + rng() * 0.12;
  const jStretchV = 0.92 + rng() * 0.12;

  for (let i = 0; i <= penSamples; i++) {
    const t = i / penSamples;
    const wrappedAng = startAngle + t * arcSweep;
    const rAsym = (30.0 - 3.2 * t + 3.4 * Math.sin(wrappedAng * 2.0)) * scaleXZ;
    const uLocal =
      Math.cos(wrappedAng) * rAsym * jStretchU +
      (t < 0.35 ? -3.0 * (1 - t / 0.35) * scaleXZ : 0);
    const vLocal =
      Math.sin(wrappedAng) * rAsym * jStretchV +
      Math.sin(t * Math.PI * 2.5) * neckWiggle * (t > 0.28 && t < 0.78 ? 1 : 0.2);

    penPts.push([
      bayX + cosM * uLocal + perpX * vLocal,
      bayZ + sinM * uLocal + perpZ * vLocal,
    ]);
  }
  const penPoly = compilePolyline(penPts);

  // 1-2 small irregular bay-mouth islets guarding the open harbor entrance (+u direction, near v = 0)
  // Defined as short 2-point rocky mini-ridges (NOT circles), cleanly separated from peninsula tips
  const isletCount = rng() < 0.35 ? 1 : 2;
  const isletPolys: CompiledPolyline[] = [];
  const isletWidths: number[] = [];
  const isletHeights: number[] = [];

  for (let i = 0; i < isletCount; i++) {
    const uOff = (isletCount === 1 ? 21.0 : i === 0 ? 18.5 : 27.5) * scaleXZ;
    const vOff = (isletCount === 1 ? (rng() - 0.5) * 4.0 : (i === 0 ? -4.2 : 4.5) + (rng() - 0.5) * 2.5) * scaleXZ;
    const icx = bayX + cosM * uOff + perpX * vOff;
    const icz = bayZ + sinM * uOff + perpZ * vOff;
    const iAngle = mouthAngle + (0.65 + rng() * 1.4) * flip;
    const halfLen = (3.8 + rng() * 2.2) * scaleXZ;
    const dx = Math.cos(iAngle) * halfLen;
    const dz = Math.sin(iAngle) * halfLen;
    isletPolys.push(
      compilePolyline([
        [icx - dx, icz - dz],
        [icx + dx, icz + dz],
      ]),
    );
    isletWidths.push((4.2 + rng() * 1.2) * scaleXZ);
    isletHeights.push((7.0 + rng() * 3.5) * scaleY);
  }

  const offX = (rng() - 0.5) * 160;
  const offZ = (rng() - 0.5) * 160;
  const warpFreq = 0.028 / scaleXZ;
  const hillFreq = 0.038 / scaleXZ;
  const ridgeFreq = 0.056 / scaleXZ;

  const qPen: PolylineQueryResult = { dist: 0, t: 0 };
  const qIsl: PolylineQueryResult = { dist: 0, t: 0 };

  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const wX = noise2D(x * warpFreq + offX, z * warpFreq + offZ) * 7.2 * scaleXZ;
      const wZ = noise2D(x * warpFreq - offZ + 43.2, z * warpFreq + offX - 21.7) * 7.2 * scaleXZ;
      const wx = x + wX;
      const wz = z + wZ;

      queryPolyline(wx, wz, penPoly, qPen);

      // Smooth C1 profile along the C/J peninsula (no transition seams!):
      // Broad mainland base (t ~ 0..0.35) -> winding rocky neck (t ~ 0.4..0.72) -> flared cliff headland (t ~ 0.78..1.0)
      const t = qPen.t;
      const baseWeight = 1 - smoothstep(0.08, 0.44, t);
      const headlandWeight = smoothstep(0.68, 0.9, t) * (1 - smoothstep(0.92, 1.0, t) * 0.45);
      const neckMeander = Math.sin(t * Math.PI * 5.0) * 1.4 * (1 - baseWeight);

      const halfW = (9.6 + baseWeight * 10.8 + headlandWeight * 4.4 + neckMeander) * scaleXZ;
      const zoneElev = (7.8 + baseWeight * 4.8 + headlandWeight * 10.5) * scaleY;

      const hillNoise = fbm2D(noise2D, wx * hillFreq + offX * 0.3, wz * hillFreq - offZ * 0.3, 3);
      const ridge = ridgedFbm2D(noise2D, wx * ridgeFreq - offZ * 0.2, wz * ridgeFreq + offX * 0.2, 2);

      // Craggy coastline jitter for organic sea cliffs & harbor coves
      const effHalfW = halfW + hillNoise * 4.2 * scaleXZ;
      const penProfile = 1 - smoothstep(effHalfW * 0.38, effHalfW + 3.2 * scaleXZ, qPen.dist);

      let h = seabedBase;
      if (penProfile > 0.001) {
        const cliffBoost = smoothstep(0.62, 0.92, t) * 4.5 * scaleY;
        h =
          seabedBase +
          smoothstep(0.02, 0.34, penProfile) * (waterLevel - seabedBase + 2.2 * scaleY) +
          Math.pow(penProfile, 0.88) * (zoneElev + hillNoise * 3.4 * scaleY + ridge * cliffBoost);
      }

      // Add 1-2 bay-mouth rocky islets (keeping a clear water channel away from the peninsula shoreline)
      if (qPen.dist > effHalfW + 4.5 * scaleXZ) {
        for (let i = 0; i < isletPolys.length; i++) {
          queryPolyline(wx, wz, isletPolys[i], qIsl);
          const iw = isletWidths[i] + hillNoise * 1.4 * scaleXZ;
          if (qIsl.dist < iw + 2.4 * scaleXZ) {
            const ip = 1 - smoothstep(iw * 0.32, iw + 2.2 * scaleXZ, qIsl.dist);
            const islH =
              seabedBase +
              smoothstep(0.04, 0.34, ip) * (waterLevel - seabedBase + 1.8 * scaleY) +
              ip * (isletHeights[i] + ridge * 2.8 * scaleY);
            if (islH > h) h = islH;
          }
        }
      }

      const frame = superEllipseMask(x, z, ctx, 4);
      heights[row + x] = seabedBase + Math.max(0, h - seabedBase) * smoothstep(0.0, 0.22, frame);
    }
  }

  return heights;
}

/**
 * Generates a continuous, non-circular procedural heightfield (`Float32Array` of length `sizeX * sizeZ`)
 * for the requested organic `ProceduralPreset`.
 */
export function buildProceduralHeightfield(
  preset: ProceduralPreset,
  ctx: ProceduralLandformContext,
  rng: () => number,
  noise2D: Noise2D,
): Float32Array {
  switch (preset) {
    case 'shattered_archipelago':
      return buildShatteredArchipelagoField(ctx, rng, noise2D);
    case 'fjord_strait':
      return buildFjordStraitField(ctx, rng, noise2D);
    case 'alpine_ridge':
      return buildAlpineRidgeField(ctx, rng, noise2D);
    case 'canyon_mesa':
      return buildCanyonMesaField(ctx, rng, noise2D);
    case 'peninsula_bay':
      return buildPeninsulaBayField(ctx, rng, noise2D);
  }
}
