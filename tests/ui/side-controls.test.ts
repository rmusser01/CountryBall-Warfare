import { describe, it, expect } from 'vitest';
import { mapSideViewKeys, clickToPlane, sideTeleportTarget } from '../../src/ui/sideControls';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { VoxelMaterial } from '../../src/sim/game/Types';

const keys = (...k: string[]) => mapSideViewKeys(new Set(k));

describe('mapSideViewKeys', () => {
  it('maps walk and pitch keys', () => {
    expect(keys('KeyA')).toEqual({ moveX: -1, aimPitchDir: 0 });
    expect(keys('ArrowLeft')).toEqual({ moveX: -1, aimPitchDir: 0 });
    expect(keys('KeyD')).toEqual({ moveX: 1, aimPitchDir: 0 });
    expect(keys('ArrowRight')).toEqual({ moveX: 1, aimPitchDir: 0 });
    expect(keys('KeyW')).toEqual({ moveX: 0, aimPitchDir: 1 });
    expect(keys('ArrowUp')).toEqual({ moveX: 0, aimPitchDir: 1 });
    expect(keys('KeyS')).toEqual({ moveX: 0, aimPitchDir: -1 });
    expect(keys('ArrowDown')).toEqual({ moveX: 0, aimPitchDir: -1 });
    expect(keys('KeyD', 'KeyW')).toEqual({ moveX: 1, aimPitchDir: 1 });
  });
  it('opposite keys cancel; unrelated keys do nothing', () => {
    expect(keys('KeyA', 'KeyD')).toEqual({ moveX: 0, aimPitchDir: 0 });
    expect(keys('KeyA', 'ArrowRight')).toEqual({ moveX: 0, aimPitchDir: 0 });
    expect(keys('KeyW', 'KeyS')).toEqual({ moveX: 0, aimPitchDir: 0 });
    expect(keys('KeyF', 'Space', 'KeyG')).toEqual({ moveX: 0, aimPitchDir: 0 });
  });
});

describe('clickToPlane', () => {
  it('hits the plane', () => {
    const p = clickToPlane({ x: 10, y: 20, z: 100 }, { x: 0, y: 0, z: -1 }, 4)!;
    expect(Math.abs(p.x - 10)).toBeLessThan(1e-9);
    expect(Math.abs(p.y - 20)).toBeLessThan(1e-9);
    expect(Math.abs(p.z - 4)).toBeLessThan(1e-9);
  });
  it('null when parallel or pointing away', () => {
    expect(clickToPlane({ x: 0, y: 0, z: 100 }, { x: 1, y: 0, z: 0 }, 4)).toBeNull();
    expect(clickToPlane({ x: 0, y: 0, z: 100 }, { x: 0, y: 0, z: 1 }, 4)).toBeNull();
  });
});

describe('sideTeleportTarget', () => {
  const grid = new VoxelGrid(8, 20, 8);
  for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) for (let y = 0; y <= 5; y++) grid.set(x, y, z, VoxelMaterial.DIRT);
  it('hit above ground drops onto the floor top', () => {
    const t = sideTeleportTarget(grid, { x: 3.5, y: 12, z: 4 })!;
    expect(t.point.y).toBe(6);
    expect(t.normal).toEqual({ x: 0, y: 1, z: 0 });
  });
  it('hit inside solid climbs to the top of the run', () => {
    expect(sideTeleportTarget(grid, { x: 3.5, y: 3.2, z: 4 })!.point.y).toBe(6);
  });
  it('null with no floor', () => {
    expect(sideTeleportTarget(new VoxelGrid(8, 20, 8), { x: 3.5, y: 12, z: 4 })).toBeNull();
  });
});
