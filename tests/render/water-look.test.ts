import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FogTextureController } from '../../src/render/FogShader';
import { WaterLook, computeShore } from '../../src/render/WaterLook';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { VoxelMaterial } from '../../src/sim/game/Types';

const LEVEL = 6;
/** A 32×32 sea over sand 2 high, with a pillar of rock standing out of it at (10, 10). */
const makeSea = (): VoxelGrid => {
  const grid = new VoxelGrid(32, 32, 32);
  for (let z = 0; z < 32; z++) for (let x = 0; x < 32; x++) for (let y = 0; y < 2; y++) grid.set(x, y, z, VoxelMaterial.SAND);
  for (let y = 2; y < 9; y++) grid.set(10, y, 10, VoxelMaterial.ROCK);
  return grid;
};
const shoreOf = (grid: VoxelGrid, level = LEVEL) => {
  const out = new Uint8Array(grid.sizeX * grid.sizeZ * 2);
  computeShore(grid, level, out);
  const at = (x: number, z: number) => ({ depth: out[(z * grid.sizeX + x) * 2], shore: out[(z * grid.sizeX + x) * 2 + 1] });
  return at;
};

describe('computeShore', () => {
  it('knows how deep the open sea is, and that it is far from land', () => {
    const at = shoreOf(makeSea());
    expect(at(25, 25)).toEqual({ depth: Math.round((4 / 12) * 255), shore: 0 });
  });

  it('land at the waterline is shore, fading out over 4 blocks', () => {
    const at = shoreOf(makeSea());
    expect(at(10, 10)).toEqual({ depth: 0, shore: 255 });
    expect(at(11, 10).shore).toBeGreaterThan(at(12, 10).shore);
    expect(at(12, 10).shore).toBeGreaterThan(0);
    expect(at(10, 8).shore).toBe(at(12, 10).shore);
    expect(at(15, 10).shore).toBe(0);
  });

  it('a rock floating above the sea or lying under it is not shore', () => {
    const grid = makeSea();
    grid.set(20, 12, 20, VoxelMaterial.ROCK);
    grid.set(25, 4, 25, VoxelMaterial.ROCK);
    const at = shoreOf(grid);
    expect(at(20, 20).shore).toBe(0);
    expect(at(20, 20).depth).toBe(at(5, 28).depth);
    expect(at(25, 25)).toEqual({ depth: Math.round((1 / 12) * 255), shore: 0 });
  });

  it('works with no ground at all, and with water over the top of the map', () => {
    const empty = new VoxelGrid(16, 16, 16);
    expect(shoreOf(empty)(3, 3)).toEqual({ depth: Math.round((6 / 12) * 255), shore: 0 });
    expect(shoreOf(empty, 40)(3, 3).depth).toBe(255);
    expect(shoreOf(empty, 0)(3, 3)).toEqual({ depth: 0, shore: 255 });
  });
});

describe('WaterLook', () => {
  it('follows blown-up land and rising water, and rests when nothing changes', () => {
    const grid = makeSea();
    const water = new WaterLook();
    const shoreAt = (x: number, z: number): number =>
      (water.shoreTexture.image.data as Uint8Array)[(z * grid.sizeX + x) * 2 + 1];
    water.update(grid, 1, LEVEL, 0);
    expect(shoreAt(10, 10)).toBe(255);

    const version = water.shoreTexture.version;
    water.update(grid, 1, LEVEL, 1);
    expect(water.shoreTexture.version).toBe(version);

    for (let y = 2; y < 9; y++) grid.set(10, y, 10, VoxelMaterial.AIR);
    water.update(grid, 2, LEVEL, 2);
    expect(shoreAt(10, 10)).toBe(0);

    grid.set(10, 6, 10, VoxelMaterial.ROCK);
    water.update(grid, 3, LEVEL, 3);
    expect(shoreAt(10, 10)).toBe(0);
    water.update(grid, 3, LEVEL + 0.5, 4);
    expect(shoreAt(10, 10)).toBe(255);
    water.dispose();
  });

  it('works out the shore again at most 10 times a second, but never drops the last change', () => {
    const grid = makeSea();
    const water = new WaterLook();
    water.update(grid, 1, LEVEL, 5);
    const version = water.shoreTexture.version;
    water.update(grid, 2, LEVEL, 5.05);
    expect(water.shoreTexture.version).toBe(version);
    water.update(grid, 2, LEVEL, 5.12);
    expect(water.shoreTexture.version).toBeGreaterThan(version);
    // Another map is never made to wait
    const other = new VoxelGrid(16, 16, 48);
    water.update(other, 3, LEVEL, 5.13);
    expect([water.shoreTexture.image.width, water.shoreTexture.image.height]).toEqual([16, 48]);
    water.dispose();
  });

  it('land level with the sea is shore again after the water drains back to it', () => {
    const grid = makeSea();
    for (let y = 2; y < 6; y++) grid.set(20, y, 20, VoxelMaterial.SAND);
    // The surface eases down and never quite lands on 6
    expect(shoreOf(grid, 6.000000000000007)(20, 20)).toEqual(shoreOf(grid, 6)(20, 20));
    expect(shoreOf(grid, 6.009)(20, 20).shore).toBe(255);
    expect(shoreOf(grid, 6.3)(20, 20).shore).toBe(0);
  });

  it('is patched in after the fog, and gives nothing away where the sea is unexplored', () => {
    const water = new WaterLook();
    const fog = new FogTextureController();
    const material = new THREE.MeshPhongMaterial();
    water.applyTo(material, fog);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: 'void main() {\n#include <begin_vertex>\n}',
      fragmentShader:
        'void main() {\n#include <color_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>\n#include <tonemapping_fragment>\n}',
    };
    material.onBeforeCompile(shader as never, {} as never);
    for (const name of ['uShore', 'uRipple', 'uWaterTime', 'uWaterY', 'uFogMap']) expect(shader.uniforms[name], name).toBeDefined();
    // Sand lying level with the sea is washed over, not buried in foam
    expect(shader.fragmentShader).toContain('offShore < 0.42 ? 0.0');
    // The fog's own colour goes on last, over a sea of one fixed opacity
    expect(shader.fragmentShader).toContain('mix(OPEN_SEA_ALPHA, diffuseColor.a, seaKnown)');
    expect(shader.fragmentShader.indexOf('unexploredMist')).toBeGreaterThan(shader.fragmentShader.indexOf('seaKnown'));
    water.dispose();
    fog.dispose();
  });
});
