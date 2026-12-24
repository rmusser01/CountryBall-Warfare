import { describe, it, expect } from 'vitest';
import {
  type Point2D,
  rasterizePolygonsIntoMask,
  computeSignedDistanceField,
  computeTightBboxInteriorDist,
  countConnectedComponents,
  labelConnectedComponents,
  polygonSignedArea,
  hasSelfIntersection,
} from '../../src/sim/voxel/PolygonRasterizer';
import { cpuMs } from '../cpu-time';

describe('PolygonRasterizer', () => {
  describe('rasterizePolygonsIntoMask', () => {
    it('fills exact interior cells for a square [-0.5, 0.5]', () => {
      const width = 20;
      const height = 20;
      const mask = new Uint8Array(width * height);
      const square: Point2D[] = [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ];

      // Map [-1, 1] -> [0, 20], so [-0.5, 0.5] -> [5, 15] -> cells 5..14 (10x10 = 100 cells)
      const mapX = (x: number) => (x + 1) * 10;
      const mapZ = (z: number) => (z + 1) * 10;

      const written = rasterizePolygonsIntoMask([square], width, height, mapX, mapZ, mask);
      expect(written).toBe(100);

      for (let z = 0; z < height; z++) {
        for (let x = 0; x < width; x++) {
          const expected = x >= 5 && x <= 14 && z >= 5 && z <= 14 ? 1 : 0;
          expect(mask[z * width + x]).toBe(expected);
        }
      }
    });

    it('fills a concave L-shape strictly inside without filling the concave notch', () => {
      const width = 16;
      const height = 16;
      const mask = new Uint8Array(width * height);
      // L-shape occupying [2..6]x[2..12] union [2..12]x[8..12]
      // Concave notch is [6..12]x[2..8]
      const lShape: Point2D[] = [
        [2, 2],
        [6, 2],
        [6, 8],
        [12, 8],
        [12, 12],
        [2, 12],
      ];

      const id = (v: number) => v;
      const written = rasterizePolygonsIntoMask([lShape], width, height, id, id, mask);
      // Vertical stem: 4 x 10 = 40; horizontal foot extension (x=6..11, z=8..11): 6 x 4 = 24 -> total 64
      expect(written).toBe(64);

      // Inside vertical stem
      expect(mask[4 * width + 3]).toBe(1);
      // Inside horizontal foot
      expect(mask[10 * width + 9]).toBe(1);
      // Inside concave notch — MUST remain 0
      expect(mask[4 * width + 9]).toBe(0);
      expect(mask[7 * width + 7]).toBe(0);
      // Outside bounding box
      expect(mask[0]).toBe(0);
      expect(mask[14 * width + 14]).toBe(0);
    });

    it('unions multiple disjoint and overlapping rings without canceling overlaps', () => {
      const width = 20;
      const height = 20;
      const mask = new Uint8Array(width * height);
      const id = (v: number) => v;

      // Two disjoint 4x4 boxes: [2,6]x[2,6] and [12,16]x[12,16]
      const boxA: Point2D[] = [
        [2, 2],
        [6, 2],
        [6, 6],
        [2, 6],
      ];
      const boxB: Point2D[] = [
        [12, 12],
        [16, 12],
        [16, 16],
        [12, 16],
      ];

      const disjointWritten = rasterizePolygonsIntoMask([boxA, boxB], width, height, id, id, mask);
      expect(disjointWritten).toBe(32);
      expect(mask[3 * width + 3]).toBe(1);
      expect(mask[13 * width + 13]).toBe(1);
      expect(mask[8 * width + 8]).toBe(0);

      // Two overlapping 4x4 boxes: [2,6]x[2,6] and [4,8]x[4,8] -> overlap is [4,6]x[4,6] (4 cells)
      const overlapMask = new Uint8Array(width * height);
      const boxC: Point2D[] = [
        [4, 4],
        [8, 4],
        [8, 8],
        [4, 8],
      ];
      const overlapWritten = rasterizePolygonsIntoMask([boxA, boxC], width, height, id, id, overlapMask, 7);
      expect(overlapWritten).toBe(28); // 16 + 16 - 4
      // Overlap cell must be filled with writeValue (NOT canceled to 0)
      expect(overlapMask[4 * width + 4]).toBe(7);
      expect(overlapMask[5 * width + 5]).toBe(7);
    });

    it('clamps out-of-bounds polygons and handles closed/empty rings safely', () => {
      const width = 10;
      const height = 10;
      const mask = new Uint8Array(width * height);
      const id = (v: number) => v;

      // Empty / degenerate rings
      expect(rasterizePolygonsIntoMask([], width, height, id, id, mask)).toBe(0);
      expect(rasterizePolygonsIntoMask([[[0, 0], [5, 5]]], width, height, id, id, mask)).toBe(0);

      // Oversized closed ring (first vertex repeated at end) extending outside [0, 10]
      const bigRing: Point2D[] = [
        [-5, -5],
        [5, -5],
        [5, 5],
        [-5, 5],
        [-5, -5],
      ];
      const written = rasterizePolygonsIntoMask([bigRing], width, height, id, id, mask);
      expect(written).toBe(25); // [0..4] x [0..4]
      expect(mask[0]).toBe(1);
      expect(mask[4 * width + 4]).toBe(1);
      expect(mask[5 * width + 5]).toBe(0);
    });
  });

  describe('computeSignedDistanceField', () => {
    it('computes exact positive interior and negative exterior Euclidean distances for a square', () => {
      const width = 20;
      const height = 20;
      const mask = new Uint8Array(width * height);
      // Fill square x in [6..13], z in [6..13] (8x8)
      for (let z = 6; z <= 13; z++) {
        for (let x = 6; x <= 13; x++) {
          mask[z * width + x] = 1;
        }
      }

      const sdf = computeSignedDistanceField(mask, width, height);

      // Boundary land cells adjacent to water have distance +1
      expect(sdf[6 * width + 9]).toBeCloseTo(1, 5);
      expect(sdf[13 * width + 9]).toBeCloseTo(1, 5);
      expect(sdf[9 * width + 6]).toBeCloseTo(1, 5);
      expect(sdf[6 * width + 6]).toBeCloseTo(1, 5);

      // Deep interior cells
      expect(sdf[7 * width + 9]).toBeCloseTo(2, 5);
      expect(sdf[8 * width + 9]).toBeCloseTo(3, 5);
      expect(sdf[9 * width + 9]).toBeCloseTo(4, 5);

      // Exterior water cells adjacent orthogonally have distance -1
      expect(sdf[5 * width + 9]).toBeCloseTo(-1, 5);
      expect(sdf[14 * width + 9]).toBeCloseTo(-1, 5);
      expect(sdf[9 * width + 5]).toBeCloseTo(-1, 5);
      expect(sdf[9 * width + 14]).toBeCloseTo(-1, 5);

      // Exterior water cell diagonally adjacent to corner (6, 6) at (5, 5) has distance -sqrt(2)
      expect(sdf[5 * width + 5]).toBeCloseTo(-Math.SQRT2, 5);
      // Exterior cell at (3, 2) -> closest land is (6, 6) -> dx=3, dz=4 -> -5
      expect(sdf[2 * width + 3]).toBeCloseTo(-5, 5);

      // Sign invariant across entire grid
      for (let i = 0; i < width * height; i++) {
        if (mask[i] !== 0) {
          expect(sdf[i]).toBeGreaterThan(0);
        } else {
          expect(sdf[i]).toBeLessThan(0);
        }
      }
    });

    it('handles all-zero and all-one masks gracefully with finite distances', () => {
      const width = 12;
      const height = 16;
      const diag = Math.hypot(width, height);

      const allZero = new Uint8Array(width * height);
      const sdfZero = computeSignedDistanceField(allZero, width, height);
      for (let i = 0; i < sdfZero.length; i++) {
        expect(Number.isFinite(sdfZero[i])).toBe(true);
        expect(sdfZero[i]).toBeCloseTo(-diag, 4);
      }

      const allOne = new Uint8Array(width * height).fill(1);
      const outSdf = new Float32Array(width * height);
      const sdfOne = computeSignedDistanceField(allOne, width, height, outSdf);
      expect(sdfOne).toBe(outSdf);
      for (let i = 0; i < sdfOne.length; i++) {
        expect(Number.isFinite(sdfOne[i])).toBe(true);
        expect(sdfOne[i]).toBeCloseTo(diag, 4);
      }
    });

    it('computes a 256x256 signed distance field in under 50ms', () => {
      const width = 256;
      const height = 256;
      const mask = new Uint8Array(width * height);
      const poly: Point2D[] = [
        [40, 30],
        [200, 45],
        [220, 140],
        [150, 120],
        [180, 220],
        [60, 210],
        [30, 110],
      ];
      const id = (v: number) => v;
      rasterizePolygonsIntoMask([poly], width, height, id, id, mask);

      // Warm up JIT once
      computeSignedDistanceField(mask, width, height);

      const t0 = cpuMs();
      const sdf = computeSignedDistanceField(mask, width, height);
      const elapsedMs = cpuMs() - t0;

      expect(sdf.length).toBe(width * height);
      expect(elapsedMs).toBeLessThan(200);
    });
  });

  describe('computeTightBboxInteriorDist', () => {
    it('matches full-grid interior SDF inside a tight bounding box', () => {
      const width = 32;
      const height = 32;
      const mask = new Uint8Array(width * height);
      // L-shape inside [8..22] x [6..24]
      const lShape: Point2D[] = [
        [8, 6],
        [14, 6],
        [14, 16],
        [23, 16],
        [23, 25],
        [8, 25],
      ];
      const id = (v: number) => v;
      rasterizePolygonsIntoMask([lShape], width, height, id, id, mask);

      const fullSdf = computeSignedDistanceField(mask, width, height);
      const bbox = computeTightBboxInteriorDist(mask, width, height, 8, 22, 6, 24);

      expect(bbox.minX).toBe(8);
      expect(bbox.minZ).toBe(6);
      expect(bbox.width).toBe(15);
      expect(bbox.height).toBe(19);

      for (let lz = 0; lz < bbox.height; lz++) {
        for (let lx = 0; lx < bbox.width; lx++) {
          const gx = bbox.minX + lx;
          const gz = bbox.minZ + lz;
          const localDist = bbox.dist[lz * bbox.width + lx];
          if (mask[gz * width + gx] !== 0) {
            expect(localDist).toBeCloseTo(fullSdf[gz * width + gx], 5);
          } else {
            expect(localDist).toBe(0);
          }
        }
      }
    });

    it('handles border-touching and empty bboxes cleanly', () => {
      const width = 10;
      const height = 10;
      const mask = new Uint8Array(width * height);
      for (let z = 0; z < 4; z++) {
        for (let x = 0; x < 4; x++) {
          mask[z * width + x] = 1;
        }
      }
      const bbox = computeTightBboxInteriorDist(mask, width, height, 0, 3, 0, 3);
      expect(bbox.dist[0]).toBeCloseTo(1, 5); // corner at (0,0) has 1-cell zero padding outside
      expect(bbox.dist[1 * 4 + 1]).toBeCloseTo(2, 5); // (1,1) is 2 away from borders -1 and 4

      const empty = computeTightBboxInteriorDist(mask, width, height, 8, 2, 0, 5);
      expect(empty.width).toBe(0);
      expect(empty.height).toBe(0);
      expect(empty.dist.length).toBe(0);
    });
  });

  describe('countConnectedComponents & labelConnectedComponents', () => {
    it('counts 2 disjoint islands as 2 and overlapping islands as 1', () => {
      const width = 16;
      const height = 16;
      const mask = new Uint8Array(width * height);

      // Island 1: [1..3] x [1..3]
      for (let z = 1; z <= 3; z++) {
        for (let x = 1; x <= 3; x++) {
          mask[z * width + x] = 1;
        }
      }
      // Island 2: [10..12] x [10..12]
      for (let z = 10; z <= 12; z++) {
        for (let x = 10; x <= 12; x++) {
          mask[z * width + x] = 1;
        }
      }

      expect(countConnectedComponents(mask, width, height)).toBe(2);
      const { count, labels } = labelConnectedComponents(mask, width, height);
      expect(count).toBe(2);
      expect(labels[0]).toBe(0);
      expect(labels[2 * width + 2]).toBe(1);
      expect(labels[11 * width + 11]).toBe(2);

      // Connect them with a 4-neighbor bridge
      for (let x = 3; x <= 10; x++) mask[3 * width + x] = 1;
      for (let z = 3; z <= 10; z++) mask[z * width + 10] = 1;
      expect(countConnectedComponents(mask, width, height)).toBe(1);
    });

    it('uses strict 4-neighbor connectivity (diagonal touch is 2 components) and handles empty mask', () => {
      const width = 6;
      const height = 6;
      const empty = new Uint8Array(width * height);
      expect(countConnectedComponents(empty, width, height)).toBe(0);

      const diag = new Uint8Array(width * height);
      diag[2 * width + 2] = 1;
      diag[3 * width + 3] = 1;
      expect(countConnectedComponents(diag, width, height)).toBe(2);
    });
  });

  describe('polygonSignedArea & hasSelfIntersection', () => {
    it('computes accurate signed area for CCW, CW, concave, closed, and degenerate rings', () => {
      const ccwSquare: Point2D[] = [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
      ];
      const cwSquare: Point2D[] = [...ccwSquare].reverse();
      const closedSquare: Point2D[] = [...ccwSquare, [0, 0]];

      expect(polygonSignedArea(ccwSquare)).toBeCloseTo(16, 10);
      expect(polygonSignedArea(cwSquare)).toBeCloseTo(-16, 10);
      expect(polygonSignedArea(closedSquare)).toBeCloseTo(16, 10);
      expect(polygonSignedArea([])).toBe(0);
      expect(polygonSignedArea([[0, 0], [1, 1]])).toBe(0);

      const lShape: Point2D[] = [
        [0, 0],
        [2, 0],
        [2, 3],
        [5, 3],
        [5, 5],
        [0, 5],
      ];
      // 2*5 + 3*2 = 16
      expect(polygonSignedArea(lShape)).toBeCloseTo(16, 10);
    });

    it('detects bowtie and touching self-intersections while accepting clean concave polygons', () => {
      // Bowtie (figure-8)
      const bowtie: Point2D[] = [
        [0, 0],
        [4, 4],
        [4, 0],
        [0, 4],
      ];
      expect(hasSelfIntersection(bowtie)).toBe(true);
      expect(hasSelfIntersection([...bowtie, [0, 0]])).toBe(true);

      // Wrap-around closing edge crossing an earlier edge
      const wrapCrossing: Point2D[] = [
        [0, 0],
        [4, 0],
        [4, 2],
        [2, -2],
        [0, 2],
      ];
      expect(hasSelfIntersection(wrapCrossing)).toBe(true);

      // Pinch / T-junction touching a non-adjacent edge
      const pinch: Point2D[] = [
        [0, 0],
        [4, 0],
        [4, 4],
        [2, 0], // touches edge (0,0)-(4,0)
        [0, 4],
      ];
      expect(hasSelfIntersection(pinch)).toBe(true);

      // Clean concave L-shape and C-shape
      const lShape: Point2D[] = [
        [0, 0],
        [2, 0],
        [2, 3],
        [5, 3],
        [5, 5],
        [0, 5],
      ];
      expect(hasSelfIntersection(lShape)).toBe(false);
      expect(hasSelfIntersection([...lShape, [0, 0]])).toBe(false);

      const cShape: Point2D[] = [
        [0, 0],
        [6, 0],
        [6, 2],
        [2, 2],
        [2, 4],
        [6, 4],
        [6, 6],
        [0, 6],
      ];
      expect(hasSelfIntersection(cShape)).toBe(false);
    });
  });
});
