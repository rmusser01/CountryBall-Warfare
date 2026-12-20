import { describe, expect, it } from 'vitest';
import { COUNTRY_MAP_IDS, type CountryMapId, type ResolvedCountryMap } from '../../src/sim/game/Types';
import { createNoise2D, createRng } from '../../src/sim/voxel/Prng';
import { labelConnectedComponents } from '../../src/sim/voxel/PolygonRasterizer';
import {
  composeCountryTerrain,
  type CountryComposeContext,
  type CountryComposeResult,
} from '../../src/sim/voxel/CountryComposer';

function makeContext(size: 128 | 192 | 256 = 128): CountryComposeContext {
  const sizeY = size === 256 ? 80 : size === 192 ? 72 : 64;
  const waterLevel = size === 256 ? 8.0 : size === 192 ? 7.0 : 6.0;
  const scaleXZ = size / 128;
  const scaleY = sizeY / 64;
  const borderMargin = Math.max(6, Math.round(size * 0.055));
  const seabedBase = Math.max(2.2, waterLevel - 3.8);
  return {
    sizeX: size,
    sizeY,
    sizeZ: size,
    scaleXZ,
    scaleY,
    waterLevel,
    seabedBase,
    borderMargin,
  };
}

function runCompose(
  resolved: ResolvedCountryMap,
  seed: string,
  size: 128 | 192 | 256 = 128,
): { ctx: CountryComposeContext; res: CountryComposeResult } {
  const ctx = makeContext(size);
  const rng = createRng(`${seed}:${resolved.layout}:${resolved.countries.join(',')}`);
  const noise2D = createNoise2D(createRng(Math.floor(rng() * 0xffffffff)));
  const res = composeCountryTerrain(resolved, ctx, rng, noise2D);
  return { ctx, res };
}

function buildDryMask(heights: Float32Array, waterLevel: number): Uint8Array {
  const mask = new Uint8Array(heights.length);
  const dryThreshold = waterLevel + 1;
  for (let i = 0; i < heights.length; i++) {
    if (heights[i] >= dryThreshold) mask[i] = 1;
  }
  return mask;
}

function computeSlotStats(
  res: CountryComposeResult,
  ctx: CountryComposeContext,
  slotCount: number,
): {
  dryCounts: number[];
  centroidsX: number[];
  centroidsZ: number[];
  dryMask: Uint8Array;
} {
  const dryCounts = new Array<number>(slotCount).fill(0);
  const sumX = new Array<number>(slotCount).fill(0);
  const sumZ = new Array<number>(slotCount).fill(0);
  const dryMask = buildDryMask(res.heights, ctx.waterLevel);

  let invalidDryOwner = 0;
  let invalidWaterOwner = 0;
  for (let z = 0; z < ctx.sizeZ; z++) {
    const row = z * ctx.sizeX;
    for (let x = 0; x < ctx.sizeX; x++) {
      const idx = row + x;
      const owner = res.countryOwnerMask[idx];
      if (dryMask[idx] === 1) {
        if (owner < 0 || owner >= slotCount) {
          invalidDryOwner++;
        } else {
          dryCounts[owner]++;
          sumX[owner] += x;
          sumZ[owner] += z;
        }
      } else if (owner !== -1) {
        invalidWaterOwner++;
      }
    }
  }
  expect(invalidDryOwner, 'all dry cells must have valid slot owner 0..N-1').toBe(0);
  expect(invalidWaterOwner, 'all water cells must have owner -1').toBe(0);

  const centroidsX = dryCounts.map((c, i) => (c > 0 ? sumX[i] / c : 0));
  const centroidsZ = dryCounts.map((c, i) => (c > 0 ? sumZ[i] / c : 0));
  return { dryCounts, centroidsX, centroidsZ, dryMask };
}

function assertBorderSubmerged(res: CountryComposeResult, ctx: CountryComposeContext, label: string): void {
  const { sizeX, sizeZ, borderMargin, waterLevel } = ctx;
  const maxX = sizeX - 1 - borderMargin;
  const maxZ = sizeZ - 1 - borderMargin;
  const dryThreshold = waterLevel + 1;

  let dryBorderViolations = 0;
  let ownerBorderViolations = 0;
  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      if (x < borderMargin || x > maxX || z < borderMargin || z > maxZ) {
        const idx = row + x;
        if (res.heights[idx] >= dryThreshold) dryBorderViolations++;
        if (res.countryOwnerMask[idx] !== -1) ownerBorderViolations++;
      }
    }
  }
  expect(dryBorderViolations, `${label} dry cells inside borderMargin`).toBe(0);
  expect(ownerBorderViolations, `${label} non--1 owner inside borderMargin`).toBe(0);
}

/**
 * Exact minimum Euclidean distance between dry cells belonging to distinct `countryOwnerMask` slots.
 * Uses boundary dry cells of each slot so it stays O(B^2) (< 1ms at 128x128).
 */
function minInterSlotDryDistance(
  res: CountryComposeResult,
  ctx: CountryComposeContext,
  slotCount: number,
): number {
  const { sizeX, sizeZ } = ctx;
  const boundaryX: number[][] = Array.from({ length: slotCount }, () => []);
  const boundaryZ: number[][] = Array.from({ length: slotCount }, () => []);

  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const idx = row + x;
      const owner = res.countryOwnerMask[idx];
      if (owner < 0) continue;

      const isBoundary =
        x === 0 ||
        x === sizeX - 1 ||
        z === 0 ||
        z === sizeZ - 1 ||
        res.countryOwnerMask[idx - 1] !== owner ||
        res.countryOwnerMask[idx + 1] !== owner ||
        res.countryOwnerMask[idx - sizeX] !== owner ||
        res.countryOwnerMask[idx + sizeX] !== owner;

      if (isBoundary) {
        boundaryX[owner].push(x);
        boundaryZ[owner].push(z);
      }
    }
  }

  let minSq = Infinity;
  for (let a = 0; a < slotCount; a++) {
    const ax = boundaryX[a];
    const az = boundaryZ[a];
    for (let b = a + 1; b < slotCount; b++) {
      const bx = boundaryX[b];
      const bz = boundaryZ[b];
      for (let i = 0; i < ax.length; i++) {
        const x0 = ax[i];
        const z0 = az[i];
        for (let j = 0; j < bx.length; j++) {
          const dx = x0 - bx[j];
          const dz = z0 - bz[j];
          const dSq = dx * dx + dz * dz;
          if (dSq < minSq) minSq = dSq;
        }
      }
    }
  }

  return Math.sqrt(minSq);
}

describe('CountryComposer', () => {
  describe('single country layout', () => {
    it('composes all 25 countries at 128x128 inside borderMargin with healthy dry land', () => {
      for (const id of COUNTRY_MAP_IDS) {
        const resolved: ResolvedCountryMap = { layout: 'single', countries: [id] };
        const { ctx, res } = runCompose(resolved, `single-${id}`, 128);

        expect(res.heights.length).toBe(ctx.sizeX * ctx.sizeZ);
        expect(res.countryOwnerMask.length).toBe(ctx.sizeX * ctx.sizeZ);
        expect(res.coastSdf.length).toBe(ctx.sizeX * ctx.sizeZ);

        assertBorderSubmerged(res, ctx, `single:${id}`);
        const { dryCounts, dryMask } = computeSlotStats(res, ctx, 1);
        expect(dryCounts[0], `single:${id} dry cells`).toBeGreaterThanOrEqual(450);

        // Verify dry land stays strictly clear of borderMargin (no flat clipping against border edge)
        let clippedAgainstBorder = 0;
        const innerMinX = ctx.borderMargin + 1;
        const innerMaxX = ctx.sizeX - 2 - ctx.borderMargin;
        const innerMinZ = ctx.borderMargin + 1;
        const innerMaxZ = ctx.sizeZ - 2 - ctx.borderMargin;
        for (let z = 0; z < ctx.sizeZ; z++) {
          const row = z * ctx.sizeX;
          for (let x = 0; x < ctx.sizeX; x++) {
            if (
              dryMask[row + x] === 1 &&
              (x < innerMinX || x > innerMaxX || z < innerMinZ || z > innerMaxZ)
            ) {
              clippedAgainstBorder++;
            }
          }
        }
        expect(
          clippedAgainstBorder,
          `single:${id} dry land must stay strictly inside [borderMargin+1, size-2-borderMargin]`,
        ).toBe(0);

        let nonFinite = 0;
        for (let i = 0; i < res.heights.length; i++) {
          if (!Number.isFinite(res.heights[i]) || !Number.isFinite(res.coastSdf[i])) {
            nonFinite++;
          }
        }
        expect(nonFinite, `single:${id} finite heights & coastSdf`).toBe(0);
      }
    });

    it('is bit-for-bit deterministic for identical seeds and varies heights across different seeds', () => {
      const resolved: ResolvedCountryMap = { layout: 'single', countries: ['italy'] };
      const runA = runCompose(resolved, 'det-seed-42', 128);
      const runB = runCompose(resolved, 'det-seed-42', 128);
      const runC = runCompose(resolved, 'det-seed-99', 128);

      expect(runA.res.heights).toEqual(runB.res.heights);
      expect(runA.res.countryOwnerMask).toEqual(runB.res.countryOwnerMask);
      expect(runA.res.coastSdf).toEqual(runB.res.coastSdf);

      let diffCells = 0;
      for (let i = 0; i < runA.res.heights.length; i++) {
        if (Math.abs(runA.res.heights[i] - runC.res.heights[i]) > 0.25) {
          diffCells++;
        }
      }
      expect(diffCells).toBeGreaterThan(200);
    });

    it('gives Netherlands safe flat interior polders >= waterLevel + 2.5', () => {
      const resolved: ResolvedCountryMap = { layout: 'single', countries: ['netherlands'] };
      const { ctx, res } = runCompose(resolved, 'nl-polders', 128);

      let interiorCount = 0;
      let minInteriorHeight = Infinity;
      let maxInteriorHeight = -Infinity;
      for (let i = 0; i < res.heights.length; i++) {
        if (res.countryOwnerMask[i] === 0 && res.coastSdf[i] >= 3.0) {
          interiorCount++;
          if (res.heights[i] < minInteriorHeight) minInteriorHeight = res.heights[i];
          if (res.heights[i] > maxInteriorHeight) maxInteriorHeight = res.heights[i];
        }
      }

      expect(interiorCount).toBeGreaterThan(400);
      expect(minInteriorHeight).toBeGreaterThanOrEqual(ctx.waterLevel + 2.5);
      // Flat polders shouldn't spike into huge alpine peaks
      expect(maxInteriorHeight).toBeLessThan(ctx.waterLevel + 16);
    });

    it('preserves iconic secondary islands inside playable bounds on single 128x128 maps', () => {
      const checks: ReadonlyArray<{ id: CountryMapId; minComps: number }> = [
        { id: 'greece', minComps: 2 },
        { id: 'japan', minComps: 3 },
        { id: 'italy', minComps: 3 },
        { id: 'australia', minComps: 2 },
        { id: 'uk', minComps: 2 },
      ];

      for (const { id, minComps } of checks) {
        const { ctx, res } = runCompose({ layout: 'single', countries: [id] }, `multi-isl-${id}`, 128);
        const dryMask = buildDryMask(res.heights, ctx.waterLevel);
        const { count } = labelConnectedComponents(dryMask, ctx.sizeX, ctx.sizeZ);
        expect(count, `single:${id} dry island components`).toBeGreaterThanOrEqual(minComps);

        if (id === 'greece') {
          let creteDryCells = 0;
          const creteStartZ = Math.floor(ctx.sizeZ * 0.7);
          for (let z = creteStartZ; z < ctx.sizeZ; z++) {
            const row = z * ctx.sizeX;
            for (let x = 0; x < ctx.sizeX; x++) {
              if (dryMask[row + x] === 1) creteDryCells++;
            }
          }
          expect(creteDryCells, 'single:greece must preserve Crete dry land at z > sizeZ * 0.70').toBeGreaterThanOrEqual(
            20,
          );
        }
      }
    });
  });

  describe('islands multi-country layout', () => {
    const islandCases: ReadonlyArray<{ label: string; countries: CountryMapId[]; seed: string }> = [
      { label: 'poland+germany', countries: ['poland', 'germany'], seed: 'isl-pl-de' },
      { label: 'russia+usa (wide)', countries: ['russia', 'usa'], seed: 'isl-ru-us' },
      { label: 'italy+sweden (tall)', countries: ['italy', 'sweden'], seed: 'isl-it-se' },
      { label: 'poland+poland (mirror)', countries: ['poland', 'poland'], seed: 'isl-mirror' },
      { label: 'italy+japan+uk (3-way)', countries: ['italy', 'japan', 'uk'], seed: 'isl-3way' },
      {
        label: 'israel+italy+japan+sweden (4-way skinny)',
        countries: ['israel', 'italy', 'japan', 'sweden'],
        seed: 'isl-4skinny',
      },
    ];

    it('separates every country slot across clear >= 5 voxel straits with zero adjacency and >= 60 dry cells per slot', () => {
      for (const tc of islandCases) {
        const resolved: ResolvedCountryMap = { layout: 'islands', countries: tc.countries };
        const { ctx, res } = runCompose(resolved, tc.seed, 128);
        const n = tc.countries.length;

        assertBorderSubmerged(res, ctx, `islands:${tc.label}`);
        const { dryCounts } = computeSlotStats(res, ctx, n);

        for (let s = 0; s < n; s++) {
          expect(dryCounts[s], `islands:${tc.label} slot ${s} (${tc.countries[s]}) dry cells`).toBeGreaterThanOrEqual(
            60,
          );
        }

        // Zero 4-neighbor adjacency between dry cells of different countryOwnerMask slots
        let adjacentCrossPairs = 0;
        for (let z = 0; z < ctx.sizeZ; z++) {
          const row = z * ctx.sizeX;
          for (let x = 0; x < ctx.sizeX; x++) {
            const idx = row + x;
            const owner = res.countryOwnerMask[idx];
            if (owner < 0) continue;
            if (x + 1 < ctx.sizeX) {
              const rightOwner = res.countryOwnerMask[idx + 1];
              if (rightOwner >= 0 && rightOwner !== owner) adjacentCrossPairs++;
            }
            if (z + 1 < ctx.sizeZ) {
              const downOwner = res.countryOwnerMask[idx + ctx.sizeX];
              if (downOwner >= 0 && downOwner !== owner) adjacentCrossPairs++;
            }
          }
        }
        expect(adjacentCrossPairs, `islands:${tc.label} cross-slot 4-adjacency`).toBe(0);

        // Minimum Euclidean water distance between dry cells of different slots >= 5 voxels
        const minDist = minInterSlotDryDistance(res, ctx, n);
        expect(minDist, `islands:${tc.label} min strait Euclidean distance (${minDist.toFixed(2)})`).toBeGreaterThanOrEqual(
          5.0,
        );
      }
    });

    it('uses aspect-aware North-South stacking for wide pairs (russia+usa) and East-West placement for tall pairs (italy+sweden)', () => {
      const wide = runCompose({ layout: 'islands', countries: ['russia', 'usa'] }, 'aspect-wide', 128);
      const wideStats = computeSlotStats(wide.res, wide.ctx, 2);
      const wideDx = Math.abs(wideStats.centroidsX[1] - wideStats.centroidsX[0]);
      const wideDz = Math.abs(wideStats.centroidsZ[1] - wideStats.centroidsZ[0]);
      expect(wideDz, `wide pair should stack N-S (dz=${wideDz.toFixed(1)}, dx=${wideDx.toFixed(1)})`).toBeGreaterThan(
        wideDx,
      );

      const tall = runCompose({ layout: 'islands', countries: ['italy', 'sweden'] }, 'aspect-tall', 128);
      const tallStats = computeSlotStats(tall.res, tall.ctx, 2);
      const tallDx = Math.abs(tallStats.centroidsX[1] - tallStats.centroidsX[0]);
      const tallDz = Math.abs(tallStats.centroidsZ[1] - tallStats.centroidsZ[0]);
      expect(tallDx, `tall pair should sit E-W (dx=${tallDx.toFixed(1)}, dz=${tallDz.toFixed(1)})`).toBeGreaterThan(
        tallDz,
      );
    });
  });

  describe('joined multi-country layout', () => {
    const joinedCases: ReadonlyArray<{ label: string; countries: CountryMapId[]; seed: string }> = [
      { label: 'italy+japan', countries: ['italy', 'japan'], seed: 'join-it-jp' },
      { label: 'usa+france+brazil', countries: ['usa', 'france', 'brazil'], seed: 'join-us-fr-br' },
      {
        label: 'israel+italy+japan+sweden',
        countries: ['israel', 'italy', 'japan', 'sweden'],
        seed: 'join-4skinny',
      },
      { label: 'poland+poland (mirror)', countries: ['poland', 'poland'], seed: 'join-mirror' },
      { label: 'switzerland+netherlands', countries: ['switzerland', 'netherlands'], seed: 'join-ch-nl' },
    ];

    it('welds all primary mainlands into one 4-neighbor connected dry component with smooth seams', () => {
      for (const tc of joinedCases) {
        const resolved: ResolvedCountryMap = { layout: 'joined', countries: tc.countries };
        const { ctx, res } = runCompose(resolved, tc.seed, 128);
        const n = tc.countries.length;

        assertBorderSubmerged(res, ctx, `joined:${tc.label}`);
        const { dryCounts, dryMask } = computeSlotStats(res, ctx, n);

        for (let s = 0; s < n; s++) {
          expect(dryCounts[s], `joined:${tc.label} slot ${s} (${tc.countries[s]}) dry cells`).toBeGreaterThanOrEqual(
            60,
          );
        }

        // Verify all N slots' largest dry components share the exact same BFS component ID
        const { labels } = labelConnectedComponents(dryMask, ctx.sizeX, ctx.sizeZ);
        const slotCompCounts: Array<Map<number, number>> = Array.from({ length: n }, () => new Map());

        for (let i = 0; i < dryMask.length; i++) {
          if (dryMask[i] === 0) continue;
          const owner = res.countryOwnerMask[i];
          const comp = labels[i];
          if (owner >= 0 && comp > 0) {
            slotCompCounts[owner].set(comp, (slotCompCounts[owner].get(comp) ?? 0) + 1);
          }
        }

        const primaryCompIds: number[] = [];
        for (let s = 0; s < n; s++) {
          let bestComp = -1;
          let bestCount = -1;
          for (const [comp, cnt] of slotCompCounts[s].entries()) {
            if (cnt > bestCount) {
              bestCount = cnt;
              bestComp = comp;
            }
          }
          expect(bestComp, `joined:${tc.label} slot ${s} primary component`).toBeGreaterThan(0);
          primaryCompIds.push(bestComp);
        }

        for (let s = 1; s < n; s++) {
          expect(
            primaryCompIds[s],
            `joined:${tc.label} slot ${s} (${tc.countries[s]}) must weld to slot 0 (${tc.countries[0]})`,
          ).toBe(primaryCompIds[0]);
        }

        // Verify smooth seam transitions: no sheer cliff wall along country boundaries
        let seamEdges = 0;
        let seamDiffSum = 0;
        let maxSeamDiff = 0;
        for (let z = 0; z < ctx.sizeZ; z++) {
          const row = z * ctx.sizeX;
          for (let x = 0; x < ctx.sizeX; x++) {
            const idx = row + x;
            const owner = res.countryOwnerMask[idx];
            if (owner < 0) continue;

            if (x + 1 < ctx.sizeX) {
              const rOwner = res.countryOwnerMask[idx + 1];
              if (rOwner >= 0 && rOwner !== owner) {
                const diff = Math.abs(res.heights[idx] - res.heights[idx + 1]);
                seamEdges++;
                seamDiffSum += diff;
                if (diff > maxSeamDiff) maxSeamDiff = diff;
              }
            }
            if (z + 1 < ctx.sizeZ) {
              const dOwner = res.countryOwnerMask[idx + ctx.sizeX];
              if (dOwner >= 0 && dOwner !== owner) {
                const diff = Math.abs(res.heights[idx] - res.heights[idx + ctx.sizeX]);
                seamEdges++;
                seamDiffSum += diff;
                if (diff > maxSeamDiff) maxSeamDiff = diff;
              }
            }
          }
        }

        expect(seamEdges, `joined:${tc.label} must have real welded seam edges`).toBeGreaterThanOrEqual(4);
        const meanSeamDiff = seamDiffSum / seamEdges;
        expect(meanSeamDiff, `joined:${tc.label} mean seam diff (${meanSeamDiff.toFixed(2)})`).toBeLessThan(2.5);
        expect(maxSeamDiff, `joined:${tc.label} max seam diff (${maxSeamDiff.toFixed(2)})`).toBeLessThan(6.5);
      }
    });
  });

  describe('performance at 256x256', () => {
    // Retries + parallel-safe ceiling keep this stable under full-suite worker load while still catching slowness.
    it('composes 4-country joined and islands mixes at 256x256 within budget', { retry: 2 }, () => {
      const countries: CountryMapId[] = ['israel', 'italy', 'japan', 'sweden'];

      // Warm up projected shapes & JIT
      runCompose({ layout: 'islands', countries }, 'perf-warmup', 128);

      const t0 = performance.now();
      const isl = runCompose({ layout: 'islands', countries }, 'perf-islands-256', 256);
      const islMs = performance.now() - t0;

      const t1 = performance.now();
      const join = runCompose({ layout: 'joined', countries }, 'perf-joined-256', 256);
      const joinMs = performance.now() - t1;

      expect(isl.res.heights.length).toBe(256 * 256);
      expect(join.res.heights.length).toBe(256 * 256);
      expect(islMs, `256x256 4-country islands took ${islMs.toFixed(1)}ms`).toBeLessThan(400);
      expect(joinMs, `256x256 4-country joined took ${joinMs.toFixed(1)}ms`).toBeLessThan(400);
    });
  });
});
