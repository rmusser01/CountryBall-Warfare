import { describe, it, expect } from 'vitest';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { VoxelMaterial, type Vec3 } from '../../src/sim/game/Types';
import { estimateSurfaceNormal } from '../../src/sim/physics/SurfaceNormal';

const UP: Vec3 = { x: 0, y: 1, z: 0 };
const DEG = 180 / Math.PI;

function fill(grid: VoxelGrid, x: number, y0: number, y1: number): void {
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let y = y0; y <= y1; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
  }
}

/** Flat floor (solid y ≤ 9) with a wall (x ≥ 40, y 10..25) standing on it. */
function floorAndWall(): VoxelGrid {
  const grid = new VoxelGrid(64, 32, 32);
  for (let x = 0; x < 64; x++) fill(grid, x, 0, x >= 40 ? 25 : 9);
  return grid;
}

/** A 1:k staircase falling toward +x: column x is solid up to `stairTop(x, k)`. */
function stairTop(x: number, k: number): number {
  return Math.max(4, 56 - Math.floor(x / k));
}

function staircase(k: number, strip = false): VoxelGrid {
  const grid = strip ? new VoxelGrid(96, 64, 8, { strip: true }) : new VoxelGrid(96, 64, 32);
  for (let x = 0; x < grid.sizeX; x++) fill(grid, x, 0, stairTop(x, k));
  return grid;
}

/** Slope angle of `n` toward +x, in degrees. */
function tiltDeg(n: Vec3): number {
  return Math.atan2(n.x, n.y) * DEG;
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

describe('estimateSurfaceNormal', () => {
  it('gives straight up on flat ground', () => {
    const grid = floorAndWall();
    for (let x = 8; x < 30; x += 0.37) {
      const n = estimateSurfaceNormal(grid, { x, y: 10, z: 16.37 }, UP);
      expect(Math.abs(n.x)).toBeLessThan(0.05);
      expect(Math.abs(n.y - 1)).toBeLessThan(0.05);
      expect(Math.abs(n.z)).toBeLessThan(0.05);
    }
  });

  it('gives the face normal on a straight wall', () => {
    const grid = floorAndWall();
    const n = estimateSurfaceNormal(grid, { x: 40, y: 18.3, z: 16.4 }, { x: -1, y: 0, z: 0 });
    expect(Math.abs(n.x + 1)).toBeLessThan(0.05);
    expect(Math.abs(n.y)).toBeLessThan(0.05);
    expect(Math.abs(n.z)).toBeLessThan(0.05);
  });

  for (const k of [1, 2, 3]) {
    it(`follows a 1:${k} staircase within 10 degrees on treads and risers`, () => {
      const grid = staircase(k);
      const expected = Math.atan(1 / k) * DEG;
      for (let x = 16; x < 40; x += 0.25) {
        const n = estimateSurfaceNormal(grid, { x, y: stairTop(x, k) + 1, z: 16.3 }, UP);
        expect(Math.abs(tiltDeg(n) - expected)).toBeLessThan(10);
      }
      // Risers face +x at every k-th column boundary (18 is a multiple of 1, 2 and 3).
      for (let x = 18; x < 40; x += k) {
        for (let fy = 0.1; fy < 1; fy += 0.2) {
          const p = { x, y: stairTop(x, k) + 1 + fy, z: 16.3 };
          const n = estimateSurfaceNormal(grid, p, { x: 1, y: 0, z: 0 });
          expect(Math.abs(tiltDeg(n) - expected)).toBeLessThan(10);
        }
      }
    });
  }

  it('never points into solid at an inside corner', () => {
    const grid = floorAndWall();
    const contacts: Array<{ p: Vec3; f: Vec3 }> = [
      ...[39.95, 39.5, 39, 38.5, 38].map((x) => ({ p: { x, y: 10, z: 16.5 }, f: UP })),
      ...[10.05, 10.5, 11, 11.5].map((y) => ({ p: { x: 40, y, z: 16.5 }, f: { x: -1, y: 0, z: 0 } })),
    ];
    for (const { p, f } of contacts) {
      const n = estimateSurfaceNormal(grid, p, f);
      expect(dot(n, f)).toBeGreaterThan(0);
      for (const t of [0.05, 0.1, 0.25, 0.5, 1]) {
        expect(grid.isSolid(p.x + n.x * t, p.y + n.y * t, p.z + n.z * t)).toBe(false);
      }
    }
  });

  it('returns a unit vector on a lone block edge', () => {
    const grid = new VoxelGrid(64, 32, 32);
    grid.set(20, 20, 20, VoxelMaterial.ROCK);
    const contacts: Array<{ p: Vec3; f: Vec3 }> = [
      { p: { x: 20.95, y: 21, z: 20.5 }, f: UP },
      { p: { x: 21, y: 21, z: 21 }, f: UP },
      { p: { x: 21, y: 20.5, z: 20.5 }, f: { x: 1, y: 0, z: 0 } },
      { p: { x: 20.02, y: 20, z: 20.98 }, f: { x: 0, y: -1, z: 0 } },
    ];
    for (const { p, f } of contacts) {
      const n = estimateSurfaceNormal(grid, p, f);
      expect(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z)).toBe(true);
      expect(Math.abs(Math.hypot(n.x, n.y, n.z) - 1)).toBeLessThan(1e-9);
      expect(dot(n, f)).toBeGreaterThan(0);
    }
  });

  it('has z = 0 on a strip, on and off the centre plane', () => {
    const grid = staircase(2, true);
    for (let x = 16; x < 40; x += 0.3) {
      for (const z of [grid.planeZ, 2.3, 6.9]) {
        const n = estimateSurfaceNormal(grid, { x, y: stairTop(x, 2) + 1, z }, UP);
        expect(Math.abs(n.z)).toBeLessThan(1e-9);
        expect(Math.abs(Math.hypot(n.x, n.y) - 1)).toBeLessThan(1e-9);
      }
    }
  });
});
