import { describe, expect, it } from 'vitest';
import {
  INITIAL_WATER_LEVEL,
  PROCEDURAL_PRESETS,
  ProceduralPreset,
} from '../../src/sim/game/Types';
import { createNoise2D, createRng } from '../../src/sim/voxel/Prng';
import {
  ProceduralLandformContext,
  buildProceduralHeightfield,
  distToPolyline,
  domainWarp2D,
  fbm2D,
  getProceduralTerraceStrength,
  ridgedFbm2D,
  superEllipseMask,
} from '../../src/sim/voxel/ProceduralLandforms';
import { cpuMs } from '../cpu-time';

function makeContext(sizeX: number, sizeY: number, sizeZ: number, waterLevel?: number): ProceduralLandformContext {
  const wl = waterLevel ?? (sizeX >= 256 ? 8.0 : sizeX >= 192 ? 7.0 : INITIAL_WATER_LEVEL);
  return {
    sizeX,
    sizeY,
    sizeZ,
    scaleXZ: sizeX / 128,
    scaleY: sizeY / 64,
    waterLevel: wl,
    seabedBase: Math.max(2.2, wl - 3.8),
    borderMargin: Math.max(6, Math.round(sizeX * 0.055)),
    borderTaper: Math.max(10, Math.round(sizeX * 0.085)),
  };
}

function generateField(
  preset: ProceduralPreset,
  ctx: ProceduralLandformContext,
  seed: string,
): Float32Array {
  const rng = createRng(`${seed}:${preset}`);
  const noise2D = createNoise2D(createRng(Math.floor(rng() * 0xffffffff)));
  return buildProceduralHeightfield(preset, ctx, rng, noise2D);
}

function playableDryFraction(heights: Float32Array, ctx: ProceduralLandformContext, marginAboveWater = 2): number {
  const { sizeX, sizeZ, borderMargin, waterLevel } = ctx;
  let total = 0;
  let dry = 0;
  const threshold = waterLevel + marginAboveWater;
  for (let z = borderMargin; z < sizeZ - borderMargin; z++) {
    const row = z * sizeX;
    for (let x = borderMargin; x < sizeX - borderMargin; x++) {
      total++;
      if (heights[row + x] > threshold) dry++;
    }
  }
  return total > 0 ? dry / total : 0;
}

/** Counts 4-connected dry components with at least `minCells` cells inside the playable interior. */
function countSignificantDryComponents(
  heights: Float32Array,
  ctx: ProceduralLandformContext,
  heightThreshold: number,
  minCells: number,
): number {
  const { sizeX, sizeZ, borderMargin } = ctx;
  const visited = new Uint8Array(sizeX * sizeZ);
  const queue = new Int32Array(sizeX * sizeZ);
  let components = 0;

  for (let z = borderMargin; z < sizeZ - borderMargin; z++) {
    for (let x = borderMargin; x < sizeX - borderMargin; x++) {
      const start = z * sizeX + x;
      if (visited[start] || heights[start] < heightThreshold) continue;
      visited[start] = 1;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % sizeX;
        const cz = (cur - cx) / sizeX;

        if (cx > borderMargin) {
          const n = cur - 1;
          if (!visited[n] && heights[n] >= heightThreshold) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cx < sizeX - borderMargin - 1) {
          const n = cur + 1;
          if (!visited[n] && heights[n] >= heightThreshold) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cz > borderMargin) {
          const n = cur - sizeX;
          if (!visited[n] && heights[n] >= heightThreshold) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cz < sizeZ - borderMargin - 1) {
          const n = cur + sizeX;
          if (!visited[n] && heights[n] >= heightThreshold) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      if (tail >= minCells) {
        components++;
      }
    }
  }

  return components;
}

describe('ProceduralLandforms shared primitives', () => {
  it('evaluates fbm2D, ridgedFbm2D, domainWarp2D, distToPolyline, and superEllipseMask cleanly', () => {
    const noise2D = createNoise2D(createRng('prim-seed'));
    const f = fbm2D(noise2D, 1.3, -2.7, 4);
    expect(Number.isFinite(f)).toBe(true);
    expect(f).toBeGreaterThanOrEqual(-1.001);
    expect(f).toBeLessThanOrEqual(1.001);

    const r = ridgedFbm2D(noise2D, 1.3, -2.7, 4);
    expect(Number.isFinite(r)).toBe(true);
    expect(r).toBeGreaterThanOrEqual(0);
    expect(r).toBeLessThanOrEqual(1.001);

    const [wx, wz] = domainWarp2D(noise2D, 20, 30, 0.05, 8);
    expect(Number.isFinite(wx)).toBe(true);
    expect(Number.isFinite(wz)).toBe(true);
    expect(Math.abs(wx - 20)).toBeLessThanOrEqual(8.001);
    expect(Math.abs(wz - 30)).toBeLessThanOrEqual(8.001);

    const line: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [10, 0],
      [10, 10],
    ];
    expect(distToPolyline(5, 3, line)).toBeCloseTo(3, 5);
    expect(distToPolyline(14, 5, line)).toBeCloseTo(4, 5);
    expect(distToPolyline(-3, -4, line)).toBeCloseTo(5, 5);

    const ctx = makeContext(128, 64, 128);
    expect(superEllipseMask(64, 64, ctx)).toBeGreaterThan(0.95);
    expect(superEllipseMask(0, 0, ctx)).toBeLessThan(0.05);
    expect(superEllipseMask(64, 0, ctx)).toBeLessThan(0.05);
  });

  it('returns valid terracing strengths for all 5 presets with canyon_mesa strongest', () => {
    for (const preset of PROCEDURAL_PRESETS) {
      const s = getProceduralTerraceStrength(preset);
      expect(Number.isFinite(s)).toBe(true);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
    }
    expect(getProceduralTerraceStrength('canyon_mesa')).toBeGreaterThan(
      getProceduralTerraceStrength('alpine_ridge'),
    );
  });
});

describe('ProceduralLandforms core invariants across all 5 presets', () => {
  const ctx128 = makeContext(128, 64, 128);
  const ctx192 = makeContext(192, 72, 192);
  const ctx256 = makeContext(256, 80, 256);

  for (const preset of PROCEDURAL_PRESETS) {
    it(`${preset}: produces finite heights, >= 12% dry playable land, and submerged borderMargin on 128x128, 192x192, and 256x256`, () => {
      for (const ctx of [ctx128, ctx192, ctx256]) {
        const heights = generateField(preset, ctx, 'alpha-seed');
        expect(heights).toBeInstanceOf(Float32Array);
        expect(heights.length).toBe(ctx.sizeX * ctx.sizeZ);

        let allFinite = true;
        let maxBorderHeight = -Infinity;
        const { sizeX, sizeZ, borderMargin } = ctx;
        for (let z = 0; z < sizeZ; z++) {
          const row = z * sizeX;
          const zBorder = z < borderMargin || z >= sizeZ - borderMargin;
          for (let x = 0; x < sizeX; x++) {
            const h = heights[row + x];
            if (!Number.isFinite(h)) {
              allFinite = false;
              break;
            }
            if (zBorder || x < borderMargin || x >= sizeX - borderMargin) {
              if (h > maxBorderHeight) maxBorderHeight = h;
            }
          }
          if (!allFinite) break;
        }
        expect(allFinite).toBe(true);
        expect(maxBorderHeight).toBeLessThan(ctx.waterLevel);

        const dryFrac = playableDryFraction(heights, ctx, 2);
        expect(dryFrac).toBeGreaterThanOrEqual(0.12);
        expect(dryFrac).toBeLessThanOrEqual(0.92);
      }
    });

    it(`${preset}: is bit-for-bit deterministic for identical seed and varies across different seeds`, () => {
      const a1 = generateField(preset, ctx128, 'det-seed-1');
      const a2 = generateField(preset, ctx128, 'det-seed-1');
      const b = generateField(preset, ctx128, 'det-seed-2');

      expect(a1.length).toBe(a2.length);
      let identical = true;
      let diffs = 0;
      for (let i = 0; i < a1.length; i++) {
        if (a1[i] !== a2[i]) identical = false;
        if (Math.abs(a1[i] - b[i]) > 0.5) diffs++;
      }
      expect(identical).toBe(true);
      expect(diffs).toBeGreaterThan(500);
    });
  }
});

describe('ProceduralLandforms structural invariants', () => {
  const ctx128 = makeContext(128, 64, 128);

  it('shattered_archipelago: guarantees >= 12% dry land across 10 diverse seeds', () => {
    const seeds = [
      'arch-0',
      'arch-1',
      'arch-2',
      'arch-3',
      'arch-4',
      'arch-5',
      'arch-6',
      'arch-7',
      'arch-8',
      'arch-9',
    ];
    let multiIslandCount = 0;
    for (const seed of seeds) {
      const heights = generateField('shattered_archipelago', ctx128, seed);
      const dryFrac = playableDryFraction(heights, ctx128, 2);
      expect(dryFrac).toBeGreaterThanOrEqual(0.12);
      const comps = countSignificantDryComponents(heights, ctx128, ctx128.waterLevel + 1.5, 40);
      if (comps >= 2) multiIslandCount++;
    }
    expect(multiIslandCount).toBeGreaterThanOrEqual(7);
  });

  it('shattered_archipelago: dry-land floor lift rescues low-biased noise without raising deep ocean basins', () => {
    const rng = createRng('low-bias-archipelago');
    const baseNoise = createNoise2D(createRng(Math.floor(rng() * 0xffffffff)));
    // Bias noise negative so raw land coverage falls well below 12%, forcing ensureDryLandFloor to trigger
    const lowBiasedNoise = (x: number, y: number): number => Math.max(-1, baseNoise(x, y) - 0.11);

    const heights = buildProceduralHeightfield('shattered_archipelago', ctx128, rng, lowBiasedNoise);
    const dryFrac = playableDryFraction(heights, ctx128, 2);
    expect(dryFrac).toBeGreaterThanOrEqual(0.12);

    // Deep ocean basins (cells at seabedBase) must remain strictly untouched at seabedBase
    const { sizeX, sizeZ, borderMargin, seabedBase } = ctx128;
    let deepOceanAtSeabed = 0;
    let maxBorderH = -Infinity;
    for (let z = 0; z < sizeZ; z++) {
      const row = z * sizeX;
      const zBorder = z < borderMargin || z >= sizeZ - borderMargin;
      for (let x = 0; x < sizeX; x++) {
        const h = heights[row + x];
        if (zBorder || x < borderMargin || x >= sizeX - borderMargin) {
          if (h > maxBorderH) maxBorderH = h;
        } else if (Math.abs(h - seabedBase) < 1e-4) {
          deepOceanAtSeabed++;
        }
      }
    }
    expect(deepOceanAtSeabed).toBeGreaterThan(2500);
    expect(maxBorderH).toBeCloseTo(seabedBase, 4);
  });

  it('fjord_strait: carves a genuine water channel bisecting dry highland banks', () => {
    for (const seed of ['fjord-a', 'fjord-b', 'fjord-c']) {
      const heights = generateField('fjord_strait', ctx128, seed);
      const highlandThreshold = ctx128.waterLevel + 10 * ctx128.scaleY;

      let highlandCells = 0;
      let interiorWaterCells = 0;
      const { sizeX, sizeZ, borderMargin, waterLevel } = ctx128;
      const innerPad = borderMargin + 14;

      for (let z = innerPad; z < sizeZ - innerPad; z++) {
        const row = z * sizeX;
        for (let x = innerPad; x < sizeX - innerPad; x++) {
          const h = heights[row + x];
          if (h >= highlandThreshold) highlandCells++;
          if (h < waterLevel) interiorWaterCells++;
        }
      }

      expect(highlandCells).toBeGreaterThan(600);
      expect(interiorWaterCells).toBeGreaterThan(400);

      // The fjord channel must genuinely bisect the dry terrain into at least 2 major highland banks
      const majorBanks = countSignificantDryComponents(heights, ctx128, waterLevel + 1, 250);
      expect(majorBanks).toBeGreaterThanOrEqual(2);
    }
  });

  it('alpine_ridge: reaches high peak elevation (>= waterLevel + 18 * scaleY) with walkable foothills', () => {
    for (const seed of ['alpine-1', 'alpine-2', 'alpine-3']) {
      const heights = generateField('alpine_ridge', ctx128, seed);
      const peakMin = ctx128.waterLevel + 18 * ctx128.scaleY;
      const foothillLow = ctx128.waterLevel + 2;
      const foothillHigh = ctx128.waterLevel + 11 * ctx128.scaleY;

      let maxH = -Infinity;
      let peakCells = 0;
      let foothillCells = 0;
      const { sizeX, sizeZ, borderMargin } = ctx128;

      for (let z = borderMargin; z < sizeZ - borderMargin; z++) {
        const row = z * sizeX;
        for (let x = borderMargin; x < sizeX - borderMargin; x++) {
          const h = heights[row + x];
          if (h > maxH) maxH = h;
          if (h >= peakMin) peakCells++;
          if (h >= foothillLow && h <= foothillHigh) foothillCells++;
        }
      }

      expect(maxH).toBeGreaterThanOrEqual(peakMin);
      expect(peakCells).toBeGreaterThan(40);
      expect(foothillCells).toBeGreaterThan(800);
    }
  });

  it('canyon_mesa: produces flat stepped mesa tops (>= waterLevel + 12 * scaleY) sliced by lower canyon floors', () => {
    for (const seed of ['mesa-1', 'mesa-2', 'mesa-3']) {
      const heights = generateField('canyon_mesa', ctx128, seed);
      const mesaTopMin = ctx128.waterLevel + 12 * ctx128.scaleY;
      const canyonFloorMax = ctx128.waterLevel + 3.5;

      const { sizeX, sizeZ, borderMargin } = ctx128;
      let flatMesaTopCells = 0;
      let interiorCanyonCells = 0;
      const innerPad = borderMargin + 16;

      for (let z = borderMargin + 1; z < sizeZ - borderMargin - 1; z++) {
        const row = z * sizeX;
        for (let x = borderMargin + 1; x < sizeX - borderMargin - 1; x++) {
          const h = heights[row + x];
          if (h >= mesaTopMin) {
            const slope = Math.max(
              Math.abs(heights[row + x - 1] - heights[row + x + 1]),
              Math.abs(heights[row - sizeX + x] - heights[row + sizeX + x]),
            ) * 0.5;
            if (slope < 0.75) flatMesaTopCells++;
          }
          if (
            x >= innerPad &&
            x < sizeX - innerPad &&
            z >= innerPad &&
            z < sizeZ - innerPad &&
            h <= canyonFloorMax
          ) {
            // Confirm this low canyon cell is flanked by high mesa walls on opposite sides
            let hasMesaA = false;
            let hasMesaB = false;
            for (let step = 4; step <= 26; step += 2) {
              if (x - step >= borderMargin && heights[row + x - step] >= mesaTopMin) hasMesaA = true;
              if (x + step < sizeX - borderMargin && heights[row + x + step] >= mesaTopMin) hasMesaB = true;
            }
            let hasMesaC = false;
            let hasMesaD = false;
            for (let step = 4; step <= 26; step += 2) {
              if (z - step >= borderMargin && heights[(z - step) * sizeX + x] >= mesaTopMin) hasMesaC = true;
              if (z + step < sizeZ - borderMargin && heights[(z + step) * sizeX + x] >= mesaTopMin) hasMesaD = true;
            }
            if ((hasMesaA && hasMesaB) || (hasMesaC && hasMesaD)) {
              interiorCanyonCells++;
            }
          }
        }
      }

      expect(flatMesaTopCells).toBeGreaterThan(350);
      expect(interiorCanyonCells).toBeGreaterThan(80);
    }
  });

  it('canyon_mesa: preserves 3 stepped mesa tiers and at least 1 intact rock causeway bridging the gorge across 12 diverse seeds', () => {
    const seeds = [
      'mesa-bridge-0',
      'mesa-bridge-1',
      'mesa-bridge-2',
      'mesa-bridge-3',
      'mesa-bridge-4',
      'mesa-bridge-5',
      'mesa-bridge-6',
      'mesa-bridge-7',
      'mesa-bridge-8',
      'mesa-bridge-9',
      'mesa-bridge-10',
      'mesa-bridge-11',
    ];
    const { sizeX, sizeZ, borderMargin, waterLevel, scaleY } = ctx128;
    const axisPairs: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]> = [
      [[1, 0], [0, 1]],
      [[0, 1], [1, 0]],
      [[1, 1], [1, -1]],
      [[1, -1], [1, 1]],
    ];

    for (const seed of seeds) {
      const heights = generateField('canyon_mesa', ctx128, seed);

      let tier1Cells = 0;
      let tier2Cells = 0;
      let tier3Cells = 0;
      let causewayBridgeCells = 0;
      const innerPad = borderMargin + 14;

      for (let z = borderMargin; z < sizeZ - borderMargin; z++) {
        const row = z * sizeX;
        for (let x = borderMargin; x < sizeX - borderMargin; x++) {
          const h = heights[row + x];
          if (h >= waterLevel + 3.5 * scaleY && h <= waterLevel + 7.5 * scaleY) tier1Cells++;
          if (h >= waterLevel + 9.5 * scaleY && h <= waterLevel + 13.5 * scaleY) tier2Cells++;
          if (h >= waterLevel + 15.5 * scaleY) tier3Cells++;

          // Detect an intact rock causeway saddle bridging between high mesa banks across low canyon floor
          if (
            x >= innerPad &&
            x < sizeX - innerPad &&
            z >= innerPad &&
            z < sizeZ - innerPad &&
            h >= waterLevel + 8.0 * scaleY &&
            h <= waterLevel + 15.5 * scaleY
          ) {
            let isBridge = false;
            for (const [[ax, az], [px, pz]] of axisPairs) {
              let lowPos = false;
              let lowNeg = false;
              for (let s = 3; s <= 12; s++) {
                const x1 = x + ax * s;
                const z1 = z + az * s;
                const x2 = x - ax * s;
                const z2 = z - az * s;
                if (x1 >= borderMargin && x1 < sizeX - borderMargin && z1 >= borderMargin && z1 < sizeZ - borderMargin) {
                  if (heights[z1 * sizeX + x1] <= waterLevel + 4.0) lowPos = true;
                }
                if (x2 >= borderMargin && x2 < sizeX - borderMargin && z2 >= borderMargin && z2 < sizeZ - borderMargin) {
                  if (heights[z2 * sizeX + x2] <= waterLevel + 4.0) lowNeg = true;
                }
              }
              if (!lowPos || !lowNeg) continue;

              let highPos = false;
              let highNeg = false;
              for (let s = 3; s <= 16; s++) {
                const x1 = x + px * s;
                const z1 = z + pz * s;
                const x2 = x - px * s;
                const z2 = z - pz * s;
                if (x1 >= borderMargin && x1 < sizeX - borderMargin && z1 >= borderMargin && z1 < sizeZ - borderMargin) {
                  if (heights[z1 * sizeX + x1] >= waterLevel + 14.0 * scaleY) highPos = true;
                }
                if (x2 >= borderMargin && x2 < sizeX - borderMargin && z2 >= borderMargin && z2 < sizeZ - borderMargin) {
                  if (heights[z2 * sizeX + x2] >= waterLevel + 14.0 * scaleY) highNeg = true;
                }
              }
              if (highPos && highNeg) {
                isBridge = true;
                break;
              }
            }
            if (isBridge) causewayBridgeCells++;
          }
        }
      }

      expect(tier1Cells).toBeGreaterThan(200);
      expect(tier2Cells).toBeGreaterThan(200);
      expect(tier3Cells).toBeGreaterThan(300);
      expect(causewayBridgeCells).toBeGreaterThan(0);
    }
  });

  it('peninsula_bay: forms a dry landmass wrapping a sheltered interior water bay', () => {
    for (const seed of ['bay-1', 'bay-2', 'bay-3']) {
      const heights = generateField('peninsula_bay', ctx128, seed);
      const { sizeX, sizeZ, borderMargin, waterLevel } = ctx128;
      const dryThresh = waterLevel + 2;
      const dirs: ReadonlyArray<readonly [number, number]> = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ];

      let shelteredBayWaterCells = 0;
      const innerPad = borderMargin + 16;

      for (let z = innerPad; z < sizeZ - innerPad; z += 2) {
        const row = z * sizeX;
        for (let x = innerPad; x < sizeX - innerPad; x += 2) {
          if (heights[row + x] >= waterLevel - 0.2) continue;
          let wrappedDirs = 0;
          let openDirs = 0;
          for (const [dx, dz] of dirs) {
            let hitLand = false;
            for (let s = 3; s <= 44; s += 2) {
              const nx = x + dx * s;
              const nz = z + dz * s;
              if (nx < borderMargin || nx >= sizeX - borderMargin || nz < borderMargin || nz >= sizeZ - borderMargin) {
                break;
              }
              if (heights[nz * sizeX + nx] >= dryThresh) {
                hitLand = true;
                break;
              }
            }
            if (hitLand) wrappedDirs++;
            else openDirs++;
          }
          // Sheltered bay water is surrounded by the C/J peninsula on >= 5 of 8 rays, while still having an open harbor mouth (>= 1 open ray)
          if (wrappedDirs >= 5 && openDirs >= 1) {
            shelteredBayWaterCells++;
          }
        }
      }

      expect(shelteredBayWaterCells).toBeGreaterThan(25);
    }
  });
});

describe('ProceduralLandforms 256x256 performance budget', () => {
  const ctx256 = makeContext(256, 80, 256);

  for (const preset of PROCEDURAL_PRESETS) {
    // Retries + parallel-safe ceiling keep this stable under full-suite worker load while still catching slowness.
    it(`${preset}: generates 256x256 heightfield within budget`, { retry: 2 }, () => {
      // Warm up JIT once
      generateField(preset, ctx256, 'perf-warmup');

      const t0 = cpuMs();
      const heights = generateField(preset, ctx256, 'perf-bench');
      const elapsedMs = cpuMs() - t0;

      expect(heights.length).toBe(256 * 256);
      expect(elapsedMs).toBeLessThan(600);
    });
  }
});
