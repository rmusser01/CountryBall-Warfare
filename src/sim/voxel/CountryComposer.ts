import type { CountryMapId, ResolvedCountryMap } from '../game/Types';
import {
  getProjectedCountryShape,
  type Point2D,
  type ProjectedCountryShape,
  type ReliefFeature,
} from './CountryShapes';
import {
  computeSignedDistanceField,
  computeTightBboxInteriorDist,
  rasterizePolygonsIntoMask,
} from './PolygonRasterizer';

export type Noise2D = (x: number, y: number) => number;

export interface CountryComposeContext {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  scaleXZ: number;
  scaleY: number;
  waterLevel: number;
  seabedBase: number;
  borderMargin: number;
}

export interface CountryComposeResult {
  heights: Float32Array;
  countryOwnerMask: Int8Array;
  coastSdf: Float32Array;
}

interface PlacedCountry {
  slotIndex: number;
  shape: ProjectedCountryShape;
  /** World-space center X (maps normalized x = 0). */
  cx: number;
  /** World-space center Z (maps normalized z = 0). */
  cz: number;
  /** Uniform voxel scale per normalized unit. */
  scale: number;
}

interface RasterizedCountry {
  slotIndex: number;
  shape: ProjectedCountryShape;
  cx: number;
  cz: number;
  scale: number;
  anchorWorldX: number;
  anchorWorldZ: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  subW: number;
  subH: number;
  interiorDist: Float32Array;
  dilate: number;
}

const COARSE_SIZE = 64;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fbm2D(noise: Noise2D, x: number, z: number, octaves = 3): number {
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

function distToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-10) {
    const dx = px - ax;
    const dz = pz - az;
    return dx * dx + dz * dz;
  }
  const t = clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1);
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

function distToPolyline(px: number, pz: number, points: ReadonlyArray<Point2D>): number {
  let minSq = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dSq = distToSegmentSq(px, pz, a[0], a[1], b[0], b[1]);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

/**
 * Cached guaranteed interior anchor point (in normalized `[-1, 1]` coordinates)
 * inside each country's primary mainland (`polygons[0]`). Prevents curved/concave
 * countries (Japan, Italy, Canada, Mexico) from placing weld anchors in bays.
 */
const mainlandAnchorCache = new Map<CountryMapId, { x: number; z: number }>();

function getMainlandAnchor(shape: ProjectedCountryShape): { x: number; z: number } {
  const cached = mainlandAnchorCache.get(shape.id);
  if (cached) return cached;

  const G = 32;
  const pad = 2;
  const span = G - pad * 2;
  const mask = new Uint8Array(G * G);
  const mapX = (lx: number) => pad + ((lx + 1) * 0.5) * span;
  const mapZ = (lz: number) => pad + ((lz + 1) * 0.5) * span;

  rasterizePolygonsIntoMask([shape.polygons[0]], G, G, mapX, mapZ, mask, 1);
  const sdf = computeSignedDistanceField(mask, G, G);

  let sumX = 0;
  let sumZ = 0;
  let count = 0;
  for (let z = 0; z < G; z++) {
    const row = z * G;
    for (let x = 0; x < G; x++) {
      if (mask[row + x] !== 0) {
        sumX += x;
        sumZ += z;
        count++;
      }
    }
  }

  let bestX = G * 0.5;
  let bestZ = G * 0.5;
  if (count > 0) {
    const cx = sumX / count;
    const cz = sumZ / count;
    let bestScore = -Infinity;
    for (let z = 0; z < G; z++) {
      const row = z * G;
      for (let x = 0; x < G; x++) {
        const idx = row + x;
        if (mask[idx] === 0) continue;
        // Prefer interior mainland cells close to the centroid.
        const distFromCentroid = Math.hypot(x - cx, z - cz);
        const interiorBonus = Math.min(sdf[idx], 3.0) * 2.5;
        const score = interiorBonus - distFromCentroid;
        if (score > bestScore) {
          bestScore = score;
          bestX = x + 0.5;
          bestZ = z + 0.5;
        }
      }
    }
  }

  const anchor = {
    x: ((bestX - pad) / span) * 2 - 1,
    z: ((bestZ - pad) / span) * 2 - 1,
  };
  mainlandAnchorCache.set(shape.id, anchor);
  return anchor;
}

function getRelativeScale(shape: ProjectedCountryShape): number {
  let totalArea = 0;
  for (let i = 0; i < shape.ringAreas.length; i++) {
    totalArea += shape.ringAreas[i];
  }
  return clamp(Math.pow(1.15 / Math.max(0.32, totalArea), 0.16), 0.88, 1.18);
}

/**
 * Returns the polygon rings to rasterize for a placed country, pruning sub-playable
 * satellite rings (`ringIndex > 0` with scaled raster area `< 24` cells on multi-country
 * layouts, or `< 12` cells on single-country layouts).
 */
function getKeptRings(
  shape: ProjectedCountryShape,
  scale: number,
  isMulti: boolean,
): ReadonlyArray<ReadonlyArray<Point2D>> {
  if (shape.polygons.length <= 1) return shape.polygons;
  const minArea = isMulti ? 24 : 12;
  const scaleSq = scale * scale;
  const kept: Array<ReadonlyArray<Point2D>> = [shape.polygons[0]];
  for (let r = 1; r < shape.polygons.length; r++) {
    if (shape.ringAreas[r] * scaleSq >= minArea) {
      kept.push(shape.polygons[r]);
    }
  }
  return kept;
}

function computeGroupBounds(
  placements: readonly PlacedCountry[],
  isMulti: boolean,
  scaleMultiplier: number | null,
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const rings =
      scaleMultiplier === null
        ? p.shape.polygons
        : getKeptRings(p.shape, p.scale * scaleMultiplier, isMulti);
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      for (let v = 0; v < ring.length; v++) {
        const wx = p.cx + ring[v][0] * p.scale;
        const wz = p.cz + ring[v][1] * p.scale;
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
    }
  }

  return { minX, maxX, minZ, maxZ };
}

function fitGroupToPlayableBox(
  placements: PlacedCountry[],
  playMinX: number,
  playMaxX: number,
  playMinZ: number,
  playMaxZ: number,
  targetFill: number,
  offsetFracX: number,
  offsetFracZ: number,
  isMulti: boolean,
): void {
  const playW = playMaxX - playMinX;
  const playH = playMaxZ - playMinZ;
  const targetW = playW * targetFill;
  const targetH = playH * targetFill;

  // Pass 0: provisional scale using all rings so pre-fit scale never prematurely prunes
  // satellite islands (e.g. Crete, Hokkaido, Kyushu, Sicily) during bounds computation.
  let bounds = computeGroupBounds(placements, isMulti, null);
  let groupW = Math.max(1e-4, bounds.maxX - bounds.minX);
  let groupH = Math.max(1e-4, bounds.maxZ - bounds.minZ);
  let k = Math.min(targetW / groupW, targetH / groupH);

  // Passes 1-2: converge kept-ring bounds at post-fit scale (monotone-safe: never clips kept rings).
  for (let pass = 0; pass < 2; pass++) {
    const nextBounds = computeGroupBounds(placements, isMulti, k);
    const nextW = Math.max(1e-4, nextBounds.maxX - nextBounds.minX);
    const nextH = Math.max(1e-4, nextBounds.maxZ - nextBounds.minZ);
    const nextK = Math.min(targetW / nextW, targetH / nextH);
    bounds = nextBounds;
    groupW = nextW;
    groupH = nextH;
    if (Math.abs(nextK - k) <= 1e-6) {
      k = nextK;
      break;
    }
    const shrank = nextK < k;
    k = nextK;
    if (shrank) break;
  }

  const groupCx = (bounds.minX + bounds.maxX) * 0.5;
  const groupCz = (bounds.minZ + bounds.maxZ) * 0.5;
  const scaledHalfW = groupW * k * 0.5;
  const scaledHalfH = groupH * k * 0.5;

  const playCx = (playMinX + playMaxX) * 0.5;
  const playCz = (playMinZ + playMaxZ) * 0.5;
  const desiredCx = clamp(
    playCx + offsetFracX * playW,
    playMinX + scaledHalfW,
    playMaxX - scaledHalfW,
  );
  const desiredCz = clamp(
    playCz + offsetFracZ * playH,
    playMinZ + scaledHalfH,
    playMaxZ - scaledHalfH,
  );

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    p.cx = desiredCx + (p.cx - groupCx) * k;
    p.cz = desiredCz + (p.cz - groupCz) * k;
    p.scale *= k;
  }
}

function solveSingleLayout(
  shape: ProjectedCountryShape,
  playMinX: number,
  playMaxX: number,
  playMinZ: number,
  playMaxZ: number,
  rng: () => number,
): PlacedCountry[] {
  const placement: PlacedCountry = {
    slotIndex: 0,
    shape,
    cx: 0,
    cz: 0,
    scale: 1,
  };
  const offsetFracX = (rng() * 2 - 1) * 0.02;
  const offsetFracZ = (rng() * 2 - 1) * 0.02;
  fitGroupToPlayableBox(
    [placement],
    playMinX,
    playMaxX,
    playMinZ,
    playMaxZ,
    0.86,
    offsetFracX,
    offsetFracZ,
    false,
  );
  return [placement];
}

function solveIslandsLayout(
  shapes: readonly ProjectedCountryShape[],
  playMinX: number,
  playMaxX: number,
  playMinZ: number,
  playMaxZ: number,
  scaleXZ: number,
  rng: () => number,
): PlacedCountry[] {
  const n = shapes.length;
  const relScales = shapes.map(getRelativeScale);
  const widths = shapes.map((s, i) => (s.bounds.maxX - s.bounds.minX) * relScales[i]);
  const heights = shapes.map((s, i) => (s.bounds.maxZ - s.bounds.minZ) * relScales[i]);

  const placements: PlacedCountry[] = shapes.map((shape, idx) => ({
    slotIndex: idx,
    shape,
    cx: 0,
    cz: 0,
    scale: relScales[idx],
  }));

  let twoWayAxis: 'ew' | 'ns' | null = null;

  if (n === 2) {
    const avgSpan = 0.5 * (Math.max(widths[0], heights[0]) + Math.max(widths[1], heights[1]));
    const gap = 0.28 * avgSpan;
    const scaleEW = Math.min(1 / (widths[0] + widths[1] + gap), 1 / Math.max(heights[0], heights[1]));
    const scaleNS = Math.min(1 / Math.max(widths[0], widths[1]), 1 / (heights[0] + heights[1] + gap));

    if (scaleNS > scaleEW) {
      twoWayAxis = 'ns';
      const stagger = (rng() * 2 - 1) * 0.1 * Math.max(widths[0], widths[1]);
      placements[0].cx = -stagger;
      placements[0].cz = -(heights[0] * 0.5 + gap * 0.5);
      placements[1].cx = stagger;
      placements[1].cz = heights[1] * 0.5 + gap * 0.5;
    } else {
      twoWayAxis = 'ew';
      const stagger = (rng() * 2 - 1) * 0.1 * Math.max(heights[0], heights[1]);
      placements[0].cx = -(widths[0] * 0.5 + gap * 0.5);
      placements[0].cz = -stagger;
      placements[1].cx = widths[1] * 0.5 + gap * 0.5;
      placements[1].cz = stagger;
    }
  } else if (n === 3) {
    const baseAngle = rng() * Math.PI * 2;
    const radius = 1.45;
    for (let i = 0; i < 3; i++) {
      const theta = baseAngle + (i * Math.PI * 2) / 3 + (rng() - 0.5) * 0.16;
      placements[i].cx = Math.cos(theta) * radius;
      placements[i].cz = Math.sin(theta) * radius;
    }
  } else {
    // N === 4: Seeded staggered 2x2 quadrants packed by row/column dimensions.
    const order = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }
    const [tl, tr, bl, br] = order;
    const leftW = Math.max(widths[tl], widths[bl]);
    const rightW = Math.max(widths[tr], widths[br]);
    const topH = Math.max(heights[tl], heights[tr]);
    const botH = Math.max(heights[bl], heights[br]);
    const gap = 0.42;

    const coords: Array<[number, number, number]> = [
      [tl, -(leftW * 0.5 + gap * 0.5), -(topH * 0.5 + gap * 0.5)],
      [tr, rightW * 0.5 + gap * 0.5, -(topH * 0.5 + gap * 0.5)],
      [bl, -(leftW * 0.5 + gap * 0.5), botH * 0.5 + gap * 0.5],
      [br, rightW * 0.5 + gap * 0.5, botH * 0.5 + gap * 0.5],
    ];
    for (let i = 0; i < coords.length; i++) {
      const [slot, bx, bz] = coords[i];
      placements[slot].cx = bx + (rng() - 0.5) * 0.14;
      placements[slot].cz = bz + (rng() - 0.5) * 0.14;
    }
  }

  fitGroupToPlayableBox(placements, playMinX, playMaxX, playMinZ, playMaxZ, 0.86, 0, 0, true);

  // Coarse 64x64 iterative mask separation & tightening guaranteeing >= 8*scaleXZ voxel strait
  // (target 11.2*scaleXZ on coarse grid to absorb discretization + dilation + coastal jitter).
  const playW = playMaxX - playMinX;
  const playH = playMaxZ - playMinZ;
  const voxelPerCoarse = Math.min(playW, playH) / (COARSE_SIZE - 1);
  const targetStrait = 11.2 * scaleXZ;
  const maxStrait = 15.8 * scaleXZ;

  const coarseMasks = Array.from({ length: n }, () => new Uint8Array(COARSE_SIZE * COARSE_SIZE));
  const coarseSdfs = Array.from({ length: n }, () => new Float32Array(COARSE_SIZE * COARSE_SIZE));
  const dispX = new Float64Array(n);
  const dispZ = new Float64Array(n);
  const nearestDist = new Float64Array(n);
  const nearestIdx = new Int32Array(n);

  const coarseMapX = (wx: number) => ((wx - playMinX) / playW) * (COARSE_SIZE - 1);
  const coarseMapZ = (wz: number) => ((wz - playMinZ) / playH) * (COARSE_SIZE - 1);

  for (let iter = 0; iter < 16; iter++) {
    for (let i = 0; i < n; i++) {
      const p = placements[i];
      coarseMasks[i].fill(0);
      const rings = getKeptRings(p.shape, p.scale, true);
      rasterizePolygonsIntoMask(
        rings,
        COARSE_SIZE,
        COARSE_SIZE,
        (lx) => coarseMapX(p.cx + lx * p.scale),
        (lz) => coarseMapZ(p.cz + lz * p.scale),
        coarseMasks[i],
        1,
      );
      computeSignedDistanceField(coarseMasks[i], COARSE_SIZE, COARSE_SIZE, coarseSdfs[i]);
    }

    dispX.fill(0);
    dispZ.fill(0);
    nearestDist.fill(Infinity);
    nearestIdx.fill(-1);

    let globalMinDist = Infinity;

    for (let i = 0; i < n; i++) {
      const sdfI = coarseSdfs[i];
      for (let j = i + 1; j < n; j++) {
        const maskJ = coarseMasks[j];
        let minCoarseDist = Infinity;
        for (let k = 0; k < maskJ.length; k++) {
          if (maskJ[k] !== 0) {
            const d = -sdfI[k];
            if (d < minCoarseDist) minCoarseDist = d;
          }
        }
        const distVoxels = minCoarseDist * voxelPerCoarse;
        if (distVoxels < globalMinDist) globalMinDist = distVoxels;
        if (distVoxels < nearestDist[i]) {
          nearestDist[i] = distVoxels;
          nearestIdx[i] = j;
        }
        if (distVoxels < nearestDist[j]) {
          nearestDist[j] = distVoxels;
          nearestIdx[j] = i;
        }

        if (distVoxels < targetStrait) {
          let vx = placements[j].cx - placements[i].cx;
          let vz = placements[j].cz - placements[i].cz;
          if (twoWayAxis === 'ns') {
            vx *= 0.25;
            if (Math.abs(vz) < 1e-3) vz = 1;
          } else if (twoWayAxis === 'ew') {
            vz *= 0.25;
            if (Math.abs(vx) < 1e-3) vx = 1;
          }
          const len = Math.hypot(vx, vz) || 1;
          const ux = vx / len;
          const uz = vz / len;
          const push = (targetStrait - distVoxels) * 0.65;
          dispX[i] -= ux * push * 0.5;
          dispZ[i] -= uz * push * 0.5;
          dispX[j] += ux * push * 0.5;
          dispZ[j] += uz * push * 0.5;
        }
      }
    }

    let maxNearest = 0;
    for (let i = 0; i < n; i++) {
      if (nearestDist[i] > maxNearest) maxNearest = nearestDist[i];
    }

    if (globalMinDist >= targetStrait - 0.15 && maxNearest <= maxStrait + 1.0) {
      break;
    }

    // If all pairs are safely separated, gently pull overly distant islands closer
    // so straits stay in artillery/utility reach.
    if (globalMinDist >= targetStrait) {
      for (let i = 0; i < n; i++) {
        const j = nearestIdx[i];
        if (j >= 0 && nearestDist[i] > maxStrait) {
          const vx = placements[j].cx - placements[i].cx;
          const vz = placements[j].cz - placements[i].cz;
          const len = Math.hypot(vx, vz) || 1;
          const pull = Math.min(2.5 * scaleXZ, (nearestDist[i] - maxStrait) * 0.3);
          dispX[i] += (vx / len) * pull;
          dispZ[i] += (vz / len) * pull;
        }
      }
    }

    for (let i = 0; i < n; i++) {
      placements[i].cx += dispX[i];
      placements[i].cz += dispZ[i];
    }

    fitGroupToPlayableBox(placements, playMinX, playMaxX, playMinZ, playMaxZ, 0.86, 0, 0, true);
  }

  return placements;
}

function findInteriorPointOfMask(mask: Uint8Array, size: number): { x: number; z: number } {
  let sumX = 0;
  let sumZ = 0;
  let count = 0;
  for (let z = 0; z < size; z++) {
    const row = z * size;
    for (let x = 0; x < size; x++) {
      if (mask[row + x] !== 0) {
        sumX += x;
        sumZ += z;
        count++;
      }
    }
  }
  if (count === 0) return { x: size * 0.5, z: size * 0.5 };
  const cx = sumX / count;
  const cz = sumZ / count;
  let bestX = cx;
  let bestZ = cz;
  let bestDistSq = Infinity;
  for (let z = 0; z < size; z++) {
    const row = z * size;
    for (let x = 0; x < size; x++) {
      if (mask[row + x] === 0) continue;
      const dx = x + 0.5 - cx;
      const dz = z + 0.5 - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestX = x + 0.5;
        bestZ = z + 0.5;
      }
    }
  }
  return { x: bestX, z: bestZ };
}

function solveJoinedLayout(
  shapes: readonly ProjectedCountryShape[],
  playMinX: number,
  playMaxX: number,
  playMinZ: number,
  playMaxZ: number,
  rng: () => number,
): PlacedCountry[] {
  const n = shapes.length;
  const relScales = shapes.map(getRelativeScale);
  const workScale = n >= 4 ? 8.5 : n === 3 ? 10.2 : 12.2;
  const halfC = COARSE_SIZE * 0.5;

  const accMainland = new Uint8Array(COARSE_SIZE * COARSE_SIZE);
  const candMask = new Uint8Array(COARSE_SIZE * COARSE_SIZE);

  // Place Country 0 with its guaranteed mainland interior anchor at canvas center.
  const anchor0 = getMainlandAnchor(shapes[0]);
  const s0 = workScale * relScales[0];
  const placements: PlacedCountry[] = [
    {
      slotIndex: 0,
      shape: shapes[0],
      cx: halfC - anchor0.x * s0,
      cz: halfC - anchor0.z * s0,
      scale: s0,
    },
  ];

  let accArea = rasterizePolygonsIntoMask(
    [shapes[0].polygons[0]],
    COARSE_SIZE,
    COARSE_SIZE,
    (lx) => placements[0].cx + lx * s0,
    (lz) => placements[0].cz + lz * s0,
    accMainland,
    1,
  );

  const seedBaseAngle = rng() * Math.PI * 2;

  for (let i = 1; i < n; i++) {
    const shapeI = shapes[i];
    const scaleI = workScale * relScales[i];
    const anchorI = getMainlandAnchor(shapeI);
    const accAnchor = findInteriorPointOfMask(accMainland, COARSE_SIZE);

    let baseTheta: number;
    if (n === 2) {
      const a0 = shapes[0].aspectRatio;
      const a1 = shapeI.aspectRatio;
      if (a0 > 1.35 && a1 > 1.35) {
        baseTheta = (rng() < 0.5 ? -1 : 1) * Math.PI * 0.5 + (rng() - 0.5) * 0.45;
      } else if (a0 < 0.78 && a1 < 0.78) {
        baseTheta = (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.45;
      } else {
        baseTheta = seedBaseAngle;
      }
    } else if (n === 3) {
      baseTheta = i === 1 ? seedBaseAngle : seedBaseAngle + 2.35 + (rng() - 0.5) * 0.35;
    } else {
      baseTheta = seedBaseAngle + (i - 1) * ((Math.PI * 2) / 3) + (rng() - 0.5) * 0.28;
    }

    const candidateAngles = [baseTheta, baseTheta + 0.38, baseTheta - 0.38];

    // Measure Country i's own mainland coarse cell count once.
    candMask.fill(0);
    const candFullArea = rasterizePolygonsIntoMask(
      [shapeI.polygons[0]],
      COARSE_SIZE,
      COARSE_SIZE,
      (lx) => halfC + (lx - anchorI.x) * scaleI,
      (lz) => halfC + (lz - anchorI.z) * scaleI,
      candMask,
      1,
    );
    const minMainlandArea = Math.min(Math.max(1, candFullArea), Math.max(1, accArea));
    const targetOverlapCells = Math.max(10, Math.round(minMainlandArea * 0.065));
    const targetOverlapSpan = 3.2; // >= ~5.5-7 voxels after fit-scaling

    let bestCx = accAnchor.x - anchorI.x * scaleI;
    let bestCz = accAnchor.z - anchorI.z * scaleI;
    let bestScore = Infinity;

    for (let aIdx = 0; aIdx < candidateAngles.length; aIdx++) {
      const theta = candidateAngles[aIdx];
      const dirX = Math.cos(theta);
      const dirZ = Math.sin(theta);

      const evaluateAt = (dist: number): { valid: boolean; overlapArea: number; cx: number; cz: number } => {
        const cx = accAnchor.x + dirX * dist - anchorI.x * scaleI;
        const cz = accAnchor.z + dirZ * dist - anchorI.z * scaleI;
        candMask.fill(0);
        rasterizePolygonsIntoMask(
          [shapeI.polygons[0]],
          COARSE_SIZE,
          COARSE_SIZE,
          (lx) => cx + lx * scaleI,
          (lz) => cz + lz * scaleI,
          candMask,
          1,
        );

        let overlapArea = 0;
        let ovMinX = COARSE_SIZE;
        let ovMaxX = -1;
        let ovMinZ = COARSE_SIZE;
        let ovMaxZ = -1;
        for (let z = 0; z < COARSE_SIZE; z++) {
          const row = z * COARSE_SIZE;
          for (let x = 0; x < COARSE_SIZE; x++) {
            const idx = row + x;
            if (candMask[idx] !== 0 && accMainland[idx] !== 0) {
              overlapArea++;
              if (x < ovMinX) ovMinX = x;
              if (x > ovMaxX) ovMaxX = x;
              if (z < ovMinZ) ovMinZ = z;
              if (z > ovMaxZ) ovMaxZ = z;
            }
          }
        }

        const span = overlapArea > 0 ? Math.hypot(ovMaxX - ovMinX + 1, ovMaxZ - ovMinZ + 1) : 0;
        const valid = overlapArea >= targetOverlapCells && span >= targetOverlapSpan;
        return { valid, overlapArea, cx, cz };
      };

      let lo = 0;
      let hi = COARSE_SIZE * 0.6;
      let bestEval = evaluateAt(0);

      for (let iter = 0; iter < 10; iter++) {
        const mid = (lo + hi) * 0.5;
        const ev = evaluateAt(mid);
        if (ev.valid) {
          lo = mid;
          bestEval = ev;
        } else {
          hi = mid;
        }
      }

      // Score prefers solid weld closest to ideal ~7% overlap (maximizing exposed coastline).
      const overlapRatio = bestEval.overlapArea / Math.max(1, candFullArea);
      const score = Math.abs(overlapRatio - 0.08) + (bestEval.valid ? 0 : 10);
      if (score < bestScore) {
        bestScore = score;
        bestCx = bestEval.cx;
        bestCz = bestEval.cz;
      }
    }

    placements.push({
      slotIndex: i,
      shape: shapeI,
      cx: bestCx,
      cz: bestCz,
      scale: scaleI,
    });

    accArea += rasterizePolygonsIntoMask(
      [shapeI.polygons[0]],
      COARSE_SIZE,
      COARSE_SIZE,
      (lx) => bestCx + lx * scaleI,
      (lz) => bestCz + lz * scaleI,
      accMainland,
      1,
    );
  }

  const offsetFracX = (rng() * 2 - 1) * 0.015;
  const offsetFracZ = (rng() * 2 - 1) * 0.015;
  fitGroupToPlayableBox(
    placements,
    playMinX,
    playMaxX,
    playMinZ,
    playMaxZ,
    0.84,
    offsetFracX,
    offsetFracZ,
    true,
  );
  return placements;
}

function evaluateCountryRelief(
  shape: ProjectedCountryShape,
  lx: number,
  lz: number,
  effSdf: number,
  scaleXZ: number,
  heightScale: number,
  ridgeDetail: number,
): number {
  const relief = shape.relief;
  let maxPositive = 0;
  let extraPositive = 0;
  let negativeSum = 0;

  const ridgeMaxH = 15.5 * heightScale;
  const peakMaxH = 18.0 * heightScale;
  const plateauMaxH = 11.5 * heightScale;
  const basinMaxD = 5.2 * heightScale;

  for (let i = 0; i < relief.length; i++) {
    const feat: ReliefFeature = relief[i];
    if (feat.kind === 'ridge') {
      const d = distToPolyline(lx, lz, feat.points);
      if (d < feat.width) {
        const t = 1 - d / feat.width;
        const profile = t * Math.sqrt(t);
        const h = profile * feat.height * ridgeMaxH * (0.85 + 0.3 * ridgeDetail);
        if (h > maxPositive) {
          extraPositive += maxPositive * 0.15;
          maxPositive = h;
        } else {
          extraPositive += h * 0.15;
        }
      }
    } else if (feat.kind === 'peak') {
      const dx = lx - feat.x;
      const dz = lz - feat.z;
      const dSq = dx * dx + dz * dz;
      const rSq = feat.radius * feat.radius;
      if (dSq < rSq * 3.24) {
        const uSq = dSq / rSq;
        const h = Math.exp(-uSq * 2.15) * feat.height * peakMaxH * (0.88 + 0.24 * ridgeDetail);
        if (h > maxPositive) {
          extraPositive += maxPositive * 0.15;
          maxPositive = h;
        } else {
          extraPositive += h * 0.15;
        }
      }
    } else if (feat.kind === 'plateau') {
      const nx = (lx - feat.x) / feat.rx;
      const nz = (lz - feat.z) / feat.rz;
      const u = Math.hypot(nx, nz);
      if (u < 1.15) {
        const h = smoothstep(1.15, 0.55, u) * feat.height * plateauMaxH;
        if (h > maxPositive) {
          extraPositive += maxPositive * 0.2;
          maxPositive = h;
        } else {
          extraPositive += h * 0.2;
        }
      }
    } else {
      // basin
      const nx = (lx - feat.x) / feat.rx;
      const nz = (lz - feat.z) / feat.rz;
      const u = Math.hypot(nx, nz);
      if (u < 1.1) {
        negativeSum += smoothstep(1.1, 0.25, u) * feat.depth * basinMaxD;
      }
    }
  }

  let delta = maxPositive + extraPositive - negativeSum;

  // Netherlands signature geography: subtle coastal dike rim protecting flat walkable polders.
  if (shape.id === 'netherlands') {
    const dikeDist = (effSdf - 2.6 * scaleXZ) / (1.8 * scaleXZ);
    const dikeRim = Math.exp(-dikeDist * dikeDist) * 1.45 * heightScale;
    delta = delta * 0.45 + dikeRim;
  }

  return delta;
}

/**
 * Two-resolution country map terrain composer:
 * - Phase 1: Coarse `64×64` layout solver (`'single'`, `'islands'`, or `'joined'`) keeping North strictly up.
 * - Phase 2: Single full-resolution rasterization, exact global SDF, strait/neck-safe coastal organicness,
 *   per-country tight-bbox interior weights for seamless `'joined'` relief blending, and seeded fBm hills.
 */
export function composeCountryTerrain(
  resolved: ResolvedCountryMap,
  ctx: CountryComposeContext,
  rng: () => number,
  noise2D: Noise2D,
): CountryComposeResult {
  const { sizeX, sizeY, sizeZ, scaleXZ, scaleY, waterLevel, seabedBase, borderMargin } = ctx;
  const totalCells = sizeX * sizeZ;
  const heights = new Float32Array(totalCells);
  const countryOwnerMask = new Int8Array(totalCells);
  countryOwnerMask.fill(-1);

  const playMinX = borderMargin + 3;
  const playMaxX = sizeX - 1 - borderMargin - 3;
  const playMinZ = borderMargin + 3;
  const playMaxZ = sizeZ - 1 - borderMargin - 3;

  const countries = resolved.countries;
  const shapes = countries.map(getProjectedCountryShape);
  const isMulti = resolved.layout !== 'single' && shapes.length > 1;

  // Phase 1: Coarse 64x64 layout solver
  let placements: PlacedCountry[];
  if (!isMulti) {
    placements = solveSingleLayout(shapes[0], playMinX, playMaxX, playMinZ, playMaxZ, rng);
  } else if (resolved.layout === 'islands') {
    placements = solveIslandsLayout(shapes, playMinX, playMaxX, playMinZ, playMaxZ, scaleXZ, rng);
  } else {
    placements = solveJoinedLayout(shapes, playMinX, playMaxX, playMinZ, playMaxZ, rng);
  }

  // Phase 2.1: Per-country tight-bbox rasterization & interior distance fields
  const combinedMask = new Uint8Array(totalCells);
  const rawOwnerMask = new Int8Array(totalCells);
  rawOwnerMask.fill(-1);
  const ownerDistSq = new Float32Array(totalCells);
  ownerDistSq.fill(Infinity);

  const rasterized: RasterizedCountry[] = [];

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const rings = getKeptRings(p.shape, p.scale, isMulti);
    const anchor = getMainlandAnchor(p.shape);
    const anchorWorldX = p.cx + anchor.x * p.scale;
    const anchorWorldZ = p.cz + anchor.z * p.scale;

    let minX = sizeX - 1;
    let maxX = 0;
    let minZ = sizeZ - 1;
    let maxZ = 0;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      for (let v = 0; v < ring.length; v++) {
        const wx = p.cx + ring[v][0] * p.scale;
        const wz = p.cz + ring[v][1] * p.scale;
        const ix = Math.floor(wx);
        const iz = Math.floor(wz);
        if (ix < minX) minX = ix;
        if (ix + 1 > maxX) maxX = ix + 1;
        if (iz < minZ) minZ = iz;
        if (iz + 1 > maxZ) maxZ = iz + 1;
      }
    }

    minX = clamp(minX - 1, 0, sizeX - 1);
    maxX = clamp(maxX + 1, 0, sizeX - 1);
    minZ = clamp(minZ - 1, 0, sizeZ - 1);
    maxZ = clamp(maxZ + 1, 0, sizeZ - 1);

    const subW = Math.max(1, maxX - minX + 1);
    const subH = Math.max(1, maxZ - minZ + 1);
    const localMask = new Uint8Array(subW * subH);

    rasterizePolygonsIntoMask(
      rings,
      subW,
      subH,
      (lx) => p.cx + lx * p.scale - minX,
      (lz) => p.cz + lz * p.scale - minZ,
      localMask,
      1,
    );

    // Strictly pass THIS country's own per-country mask into computeTightBboxInteriorDist.
    const interior = computeTightBboxInteriorDist(
      localMask,
      subW,
      subH,
      0,
      subW - 1,
      0,
      subH - 1,
    );

    // Resolution-aware dilation only on thin/small-scaled countries.
    const scaleRatio = p.scale / 48;
    const rawDilate = clamp(1.6 - scaleRatio * 1.4, 0, 1.6);
    const dilate = resolved.layout === 'islands' ? Math.min(rawDilate, 1.05) : rawDilate;

    for (let lz = 0; lz < subH; lz++) {
      const gz = minZ + lz;
      const gRow = gz * sizeX;
      const lRow = lz * subW;
      for (let lx = 0; lx < subW; lx++) {
        if (localMask[lRow + lx] === 0) continue;
        const gx = minX + lx;
        const gIdx = gRow + gx;
        combinedMask[gIdx] = 1;

        const dx = gx - anchorWorldX;
        const dz = gz - anchorWorldZ;
        const dSq = dx * dx + dz * dz;
        if (rawOwnerMask[gIdx] === -1 || dSq < ownerDistSq[gIdx]) {
          rawOwnerMask[gIdx] = p.slotIndex;
          ownerDistSq[gIdx] = dSq;
        }
      }
    }

    rasterized.push({
      slotIndex: p.slotIndex,
      shape: p.shape,
      cx: p.cx,
      cz: p.cz,
      scale: p.scale,
      anchorWorldX,
      anchorWorldZ,
      minX,
      maxX,
      minZ,
      maxZ,
      subW,
      subH,
      interiorDist: interior.dist,
      dilate,
    });
  }

  // Phase 2.2: Single full-grid exact SDF
  const rawSdf = computeSignedDistanceField(combinedMask, sizeX, sizeZ);
  const coastSdf = new Float32Array(totalCells);

  // Average/uniform dilation for smooth shoreline dilation on joined mixes;
  // per-country closest dilation for islands.
  let joinedDilate = 0;
  for (let i = 0; i < rasterized.length; i++) {
    if (rasterized[i].dilate > joinedDilate) joinedDilate = rasterized[i].dilate;
  }
  joinedDilate = Math.min(joinedDilate, 1.35);

  const heightScale = 1 + (scaleY - 1) * 1.4;
  const coastFreq = 0.062 / Math.sqrt(scaleXZ);
  const hillFreq = 0.032 / Math.sqrt(scaleXZ);
  const maxTerrainY = sizeY - 2;
  const maxWaterSubmergedY = Math.floor(waterLevel) - 1;
  const maxBorderX = sizeX - 1 - borderMargin;
  const maxBorderZ = sizeZ - 1 - borderMargin;
  const dryThreshold = waterLevel + 1;
  const isIslands = resolved.layout === 'islands';

  // Helper to resolve nearest raw owner for shoreline cells promoted by dilation/coastal noise.
  const findNearbyOwner = (x: number, z: number): number => {
    const direct = rawOwnerMask[z * sizeX + x];
    if (direct >= 0) return direct;

    for (let rad = 1; rad <= 3; rad++) {
      let bestOwner = -1;
      let bestDistSq = Infinity;
      const z0 = Math.max(0, z - rad);
      const z1 = Math.min(sizeZ - 1, z + rad);
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(sizeX - 1, x + rad);
      for (let nz = z0; nz <= z1; nz++) {
        const nRow = nz * sizeX;
        for (let nx = x0; nx <= x1; nx++) {
          const own = rawOwnerMask[nRow + nx];
          if (own >= 0) {
            const dSq = (nx - x) * (nx - x) + (nz - z) * (nz - z);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestOwner = own;
            }
          }
        }
      }
      if (bestOwner >= 0) return bestOwner;
    }

    // Fallback to closest placed country anchor.
    let bestOwner = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < rasterized.length; i++) {
      const r = rasterized[i];
      const dx = x - r.anchorWorldX;
      const dz = z - r.anchorWorldZ;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestOwner = r.slotIndex;
      }
    }
    return bestOwner;
  };

  // Phase 2.3 & 2.4: Coastal perturbation + smooth seam-blended height synthesis
  for (let z = 0; z < sizeZ; z++) {
    const rowOffset = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const idx = rowOffset + x;
      const rSdf = rawSdf[idx];

      // Domain-warped coastal organicness (±0.9 * scaleXZ), strait-safe & neck-safe.
      const wx =
        x * coastFreq + noise2D(x * coastFreq * 0.55 + 17.3, z * coastFreq * 0.55 - 11.7) * 0.55;
      const wz =
        z * coastFreq + noise2D(x * coastFreq * 0.55 - 23.1, z * coastFreq * 0.55 + 29.4) * 0.55;
      const rawCoastNoise =
        (noise2D(wx, wz) * 0.72 + noise2D(wx * 2.1 + 5.3, wz * 2.1 - 8.7) * 0.28) * 0.9 * scaleXZ;
      const coastNoise = clamp(rawCoastNoise, -0.65 * scaleXZ, 0.85 * scaleXZ);

      let localDilate = joinedDilate;
      if (isIslands) {
        const own = rawOwnerMask[idx];
        if (own >= 0) {
          localDilate = rasterized[own].dilate;
        } else if (rSdf > -2.5 * scaleXZ) {
          localDilate = rasterized[findNearbyOwner(x, z)].dilate;
        } else {
          localDilate = 0;
        }
      }

      let effSdf = rSdf + localDilate + coastNoise;

      // Neck-safe inward clamp: interior corridors with rawSdf > 1.5 never erode below +1.05,
      // and thin peninsula/island cores (rawSdf > 1.35) stay above +0.85 to avoid detached specks.
      if (rSdf > 1.5 && effSdf < 1.05) {
        effSdf = 1.05;
      } else if (rSdf > 1.35 && effSdf < 0.85) {
        effSdf = 0.85;
      }

      // Strait-safe outward clamp on 'islands': prevent outward promotion beyond 1.5*scaleXZ
      // from the raw mask so >= 9*scaleXZ raw straits strictly preserve >= 6*scaleXZ open water.
      if (isIslands && rSdf < -1.5 * scaleXZ && effSdf > -0.1) {
        effSdf = -0.1;
      }

      coastSdf[idx] = effSdf;

      // Hard submerged border margin invariant
      if (x < borderMargin || x > maxBorderX || z < borderMargin || z > maxBorderZ) {
        const waterT = smoothstep(-4.5 * scaleXZ, 0.0, Math.min(effSdf, -1.0));
        heights[idx] = Math.min(
          seabedBase + (waterLevel - 0.5 - seabedBase) * waterT,
          maxWaterSubmergedY,
        );
        countryOwnerMask[idx] = -1;
        continue;
      }

      let height: number;
      if (effSdf <= 0) {
        const waterT = smoothstep(-4.5 * scaleXZ, 0.0, effSdf);
        height = seabedBase + (waterLevel - 0.45 - seabedBase) * waterT;
      } else {
        // Smooth coastal S-curve rise from beach through lowland shelf (waterLevel + 3..6)
        const coastRamp = smoothstep(0.0, 5.5 * scaleXZ, effSdf);
        const beachVar = 0.5 + 0.5 * noise2D(x * 0.045 + 7.1, z * 0.045 - 3.9);
        const shelf = (3.0 + beachVar * 1.7) * heightScale;
        const baseLand = waterLevel + 1.85 + coastRamp * shelf;

        const coastFade = smoothstep(0.4, 5.2 * scaleXZ, effSdf);
        const ridgeDetail = 1 - Math.abs(noise2D(x * hillFreq * 1.9 + 9.2, z * hillFreq * 1.9 - 14.5));

        // Smooth per-country relief blending using each country's tight-bbox interior distance.
        // Normalizing by max(1, weightSum) guarantees C1-smooth seam transitions even where
        // one country's mask ends or two dilated shorelines kiss without deep raw overlap.
        let reliefWeightedSum = 0;
        let weightSum = 0;
        let nlWeight = 0;
        const blendSpan = 3.8 * scaleXZ;

        for (let i = 0; i < rasterized.length; i++) {
          const r = rasterized[i];
          if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) continue;
          const idist = r.interiorDist[(z - r.minZ) * r.subW + (x - r.minX)];
          if (idist <= 0) continue;

          const w = smoothstep(0.0, blendSpan, idist);
          if (w <= 0) continue;
          const lx = (x - r.cx) / r.scale;
          const lz = (z - r.cz) / r.scale;
          const countryRelief = evaluateCountryRelief(
            r.shape,
            lx,
            lz,
            effSdf,
            scaleXZ,
            heightScale,
            ridgeDetail,
          );
          reliefWeightedSum += countryRelief * w;
          weightSum += w;
          if (r.shape.id === 'netherlands') nlWeight += w;
        }

        const weightDenom = weightSum > 1.0 ? weightSum : 1.0;
        const blendedRelief = reliefWeightedSum / weightDenom;
        const nlFraction = nlWeight / weightDenom;

        // Seeded fBm hills & micro-ridges (damped on flat Dutch polders)
        const hillNoise = fbm2D(noise2D, x * hillFreq + 41.3, z * hillFreq - 27.9, 3);
        const microRidge = 1 - Math.abs(noise2D(x * hillFreq * 2.2 - 13.7, z * hillFreq * 2.2 + 19.1));
        const hillAmp = 1 - nlFraction * 0.58;
        const seedHills =
          (hillNoise * 2.7 + (microRidge - 0.5) * 1.35) * heightScale * coastFade * hillAmp;

        height = baseLand + blendedRelief * coastFade + seedHills;

        // Smooth polder floor for Netherlands & dry land floor so basins never flood interior land
        const polderBlend = nlFraction * smoothstep(0.8, 2.0, effSdf);
        const minDryFloor = waterLevel + 1.25 + polderBlend * 1.35;
        if (height < minDryFloor) height = minDryFloor;
      }

      // Tight 3-voxel edge taper immediately inside borderMargin
      const edgeDist = Math.min(x, sizeX - 1 - x, z, sizeZ - 1 - z);
      if (edgeDist < borderMargin + 3) {
        const edgeMask = smoothstep(borderMargin, borderMargin + 3, edgeDist);
        height = seabedBase + Math.max(0, height - seabedBase) * edgeMask;
      }

      height = clamp(height, 1, maxTerrainY);
      heights[idx] = height;

      if (height >= dryThreshold) {
        countryOwnerMask[idx] = findNearbyOwner(x, z);
      } else {
        countryOwnerMask[idx] = -1;
      }
    }
  }

  return { heights, countryOwnerMask, coastSdf };
}
