import { describe, it, expect } from 'vitest';
import {
  DEATH_EYES_SECONDS,
  GHOST_SECONDS,
  GRAVE_DROP_SECONDS,
  GraveField,
  findGraveRestY,
} from '../../src/render/GraveField';
import { DEATH_ANIM_SECONDS, VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

/** Bedrock everywhere at y=0; solid y=0..surfaceY inside x,z in [10, 118]. */
function flatGrid(surfaceY = 16): VoxelGrid {
  const grid = new VoxelGrid();
  for (let z = 0; z < grid.sizeZ; z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      if (x >= 10 && x <= 118 && z >= 10 && z <= 118) {
        for (let y = 1; y < surfaceY; y++) grid.set(x, y, z, VoxelMaterial.DIRT);
        grid.set(x, surfaceY, z, VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

describe('GraveField', () => {
  it('the death timeline fits inside the sim death hold', () => {
    expect(DEATH_EYES_SECONDS + GRAVE_DROP_SECONDS + GHOST_SECONDS).toBeLessThanOrEqual(DEATH_ANIM_SECONDS);
  });

  it('findGraveRestY returns the top of the first solid voxel below', () => {
    const grid = flatGrid(16);
    expect(findGraveRestY(grid, 40.5, 20, 40.5, 6)).toBe(17);
  });

  it('findGraveRestY returns null over the void and at or below the water', () => {
    const grid = flatGrid(16);
    expect(findGraveRestY(grid, 2.5, 20, 2.5, 6)).toBeNull();
    expect(findGraveRestY(grid, 40.5, 20, 40.5, 17)).toBeNull();
  });

  it('adds an unanimated grave at rest height and never reports it as landed', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    expect(f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, false)).toBe(true);
    expect(f.has('t1_u0')).toBe(true);
    expect(f.update(0.1, grid, 6).landed).toHaveLength(0);
    expect(f.root.children[0].position.y).toBeCloseTo(17);
    f.dispose();
  });

  it('an animated grave lands once after GRAVE_DROP_SECONDS', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, true);
    expect(f.root.children[0].position.y).toBeCloseTo(21);
    let landed = 0;
    for (let i = 0; i < 60; i++) landed += f.update(1 / 60, grid, 6).landed.length;
    expect(landed).toBe(1);
    expect(f.root.children[0].position.y).toBeCloseTo(17);
    f.dispose();
  });

  it('falls when the ground is removed and sinks away under rising water', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    f.add('t1_u0', { x: 40.5, y: 18, z: 40.5 }, grid, 6, false);
    for (let y = 14; y <= 16; y++) grid.set(40, y, 40, VoxelMaterial.AIR);
    for (let i = 0; i < 60; i++) f.update(1 / 60, grid, 6);
    expect(f.root.children[0].position.y).toBeCloseTo(14);
    expect(f.has('t1_u0')).toBe(true);

    for (let i = 0; i < 120; i++) f.update(1 / 60, grid, 30);
    expect(f.has('t1_u0')).toBe(false);
    expect(f.root.children).toHaveLength(0);
    f.dispose();
  });

  it('knock pushes nearby graves outward and leaves far ones alone', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    f.add('near', { x: 41.5, y: 18, z: 40.5 }, grid, 6, false);
    f.add('far', { x: 60.5, y: 18, z: 40.5 }, grid, 6, false);
    const [near, far] = f.root.children;
    f.knock({ x: 40.5, y: 17, z: 40.5 }, 5);
    expect(near.position.x).toBeCloseTo(41.5 + 1.6);
    expect(near.position.z).toBeCloseTo(40.5);
    expect(Math.abs(near.rotation.x) + Math.abs(near.rotation.z)).toBeLessThanOrEqual(0.5 * Math.SQRT2);
    expect(far.position.x).toBeCloseTo(60.5);
    expect(far.position.z).toBeCloseTo(40.5);
    expect(far.rotation.x).toBe(0);
    expect(far.rotation.z).toBe(0);
    f.dispose();
  });

  it('returns false and adds nothing over the void', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    expect(f.add('t1_u0', { x: 2.5, y: 20, z: 2.5 }, grid, 6, true)).toBe(false);
    expect(f.has('t1_u0')).toBe(false);
    expect(f.root.children).toHaveLength(0);
    f.dispose();
  });

  it('clear removes every grave', () => {
    const f = new GraveField();
    const grid = flatGrid(16);
    f.add('a', { x: 40.5, y: 18, z: 40.5 }, grid, 6, true);
    f.add('b', { x: 50.5, y: 18, z: 40.5 }, grid, 6, false);
    f.clear();
    expect(f.has('a')).toBe(false);
    expect(f.root.children).toHaveLength(0);
    expect(f.update(1, grid, 6).landed).toHaveLength(0);
    f.dispose();
  });
});
