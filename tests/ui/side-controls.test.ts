import { describe, it, expect } from 'vitest';
import { aimKeys, mapSideViewKeys, clickToPlane, sideTeleportTarget } from '../../src/ui/sideControls';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { VoxelMaterial } from '../../src/sim/game/Types';

const keys = (...k: string[]) => mapSideViewKeys(new Set(k));

describe('mapSideViewKeys', () => {
  it('walks with A/D and tilts with W/S or I/K', () => {
    expect(keys('KeyA')).toEqual({ moveX: -1, aimPitchDir: 0 });
    expect(keys('KeyD')).toEqual({ moveX: 1, aimPitchDir: 0 });
    expect(keys('KeyW')).toEqual({ moveX: 0, aimPitchDir: 1 });
    expect(keys('KeyI')).toEqual({ moveX: 0, aimPitchDir: 1 });
    expect(keys('KeyS')).toEqual({ moveX: 0, aimPitchDir: -1 });
    expect(keys('KeyK')).toEqual({ moveX: 0, aimPitchDir: -1 });
    expect(keys('KeyD', 'KeyW', 'KeyI')).toEqual({ moveX: 1, aimPitchDir: 1 });
  });
  it('leaves the arrows to the camera', () => {
    expect(keys('ArrowLeft', 'ArrowUp')).toEqual({ moveX: 0, aimPitchDir: 0 });
    expect(keys('ArrowRight', 'ArrowDown')).toEqual({ moveX: 0, aimPitchDir: 0 });
  });
  it('opposite keys cancel; unrelated keys do nothing', () => {
    expect(keys('KeyA', 'KeyD')).toEqual({ moveX: 0, aimPitchDir: 0 });
    expect(keys('KeyW', 'KeyK')).toEqual({ moveX: 0, aimPitchDir: 0 });
    expect(keys('KeyF', 'Space', 'KeyG')).toEqual({ moveX: 0, aimPitchDir: 0 });
  });
});

describe('aimKeys', () => {
  const aim = (arrowsAim: boolean, ...k: string[]) => aimKeys(new Set(k), arrowsAim);
  it('turns with J/L and tilts with I/K', () => {
    expect(aim(false, 'KeyJ', 'KeyI')).toEqual({ yaw: 1, pitch: 1 });
    expect(aim(false, 'KeyL', 'KeyK')).toEqual({ yaw: -1, pitch: -1 });
    expect(aim(false, 'KeyJ', 'KeyL')).toEqual({ yaw: 0, pitch: 0 });
  });
  it('uses the arrows only where the camera cannot slide', () => {
    expect(aim(false, 'ArrowLeft', 'ArrowUp')).toEqual({ yaw: 0, pitch: 0 });
    expect(aim(true, 'ArrowLeft', 'ArrowUp')).toEqual({ yaw: 1, pitch: 1 });
    expect(aim(true, 'ArrowLeft', 'KeyJ')).toEqual({ yaw: 1, pitch: 0 });
  });
  it('uses Q/E only when turning the camera turns the aim, Q to the left', () => {
    const turn = (turnAims: boolean, ...k: string[]) => aimKeys(new Set(k), true, false, turnAims).yaw;
    expect([turn(true, 'KeyQ'), turn(true, 'KeyE'), turn(true, 'KeyQ', 'KeyE')]).toEqual([1, -1, 0]);
    expect(turn(true, 'KeyQ', 'ArrowLeft')).toBe(1); // no double speed
    expect([turn(false, 'KeyQ'), turn(false, 'KeyE')]).toEqual([0, 0]);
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
