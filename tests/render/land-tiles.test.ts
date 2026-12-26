import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  GRASS_OVERLAY_TILE,
  GRASS_SIDE_TILE,
  TILE_COUNT,
  TILE_PX,
  landColor,
  paintTiles,
} from '../../src/render/LandTiles';
import { VoxelMesher } from '../../src/render/VoxelMesher';
import { FogTextureController } from '../../src/render/FogShader';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { VoxelMaterial, type BiomeId } from '../../src/sim/game/Types';

const BIOMES: BiomeId[] = ['temperate', 'alpine', 'desert', 'volcanic'];
const BYTES = TILE_PX * TILE_PX * 4;

const picture = (r: number, g: number, b: number, a = 255): Uint8Array => {
  const out = new Uint8Array(BYTES);
  for (let i = 0; i < BYTES; i += 4) out.set([r, g, b, a], i);
  return out;
};
const mean = (tiles: Uint8Array, tile: number, fromRow = 0, toRow = TILE_PX): number[] => {
  const sum = [0, 0, 0];
  for (let i = fromRow * TILE_PX; i < toRow * TILE_PX; i++) {
    for (let c = 0; c < 3; c++) sum[c] += tiles[tile * BYTES + i * 4 + c];
  }
  return sum.map((v) => v / ((toRow - fromRow) * TILE_PX) / 255);
};
const apart = (a: number[], b: number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

describe('paintTiles', () => {
  it('keeps every block near its own biome colour, with some pattern in it', () => {
    for (const biome of BIOMES) {
      const tiles = paintTiles(biome, {});
      expect(tiles.length).toBe(TILE_COUNT * BYTES);
      for (let mat = VoxelMaterial.GRASS; mat <= VoxelMaterial.OIL; mat++) {
        const label = `${biome} ${VoxelMaterial[mat]}`;
        expect(apart(mean(tiles, mat), landColor(biome, mat).map((v) => v / 255)), label).toBeLessThan(0.03);
        const shades = new Set<number>();
        for (let i = 0; i < BYTES; i += 4) shades.add(tiles[mat * BYTES + i + 1]);
        expect(shades.size, label).toBeGreaterThan(2);
      }
    }
  });

  it('grass sides are green at the top and dirt below', () => {
    const tiles = paintTiles('temperate', {});
    const lip = mean(tiles, GRASS_SIDE_TILE, 0, 8);
    expect(lip[1]).toBeGreaterThan(lip[0]);
    expect(apart(mean(tiles, GRASS_SIDE_TILE, 32, 64), mean(tiles, VoxelMaterial.DIRT, 32, 64))).toBeLessThan(0.01);
  });

  it('ice and oil stay apart from their look-alikes on every biome, under an all-white pack too', () => {
    const white: Record<number, Uint8Array> = {};
    for (let t = 0; t < TILE_COUNT; t++) white[t] = picture(255, 255, 255);
    for (const biome of BIOMES) {
      for (const pack of [{}, white]) {
        const tiles = paintTiles(biome, pack);
        const at = (m: VoxelMaterial) => mean(tiles, m);
        expect(apart(at(VoxelMaterial.ICE), at(VoxelMaterial.SNOW)), biome).toBeGreaterThan(0.02);
        expect(apart(at(VoxelMaterial.ICE), at(VoxelMaterial.GLASS)), biome).toBeGreaterThan(0.02);
        expect(apart(at(VoxelMaterial.OIL), at(VoxelMaterial.CHARRED)), biome).toBeGreaterThan(0.02);
      }
    }
  });

  it('tints a grey grass picture with the biome green and leaves a coloured one alone', () => {
    const grey = paintTiles('temperate', { [VoxelMaterial.GRASS]: picture(140, 140, 140) });
    expect(apart(mean(grey, VoxelMaterial.GRASS), landColor('temperate', VoxelMaterial.GRASS).map((v) => v / 255))).toBeLessThan(0.02);
    const pink = paintTiles('temperate', { [VoxelMaterial.GRASS]: picture(240, 80, 160) });
    expect(apart(mean(pink, VoxelMaterial.GRASS), [240 / 255, 80 / 255, 160 / 255])).toBeLessThan(0.01);
  });

  it('shows the block colour through see-through pixels, and lays the tinted overlay over the grass side', () => {
    const glass = paintTiles('desert', { [VoxelMaterial.GLASS]: picture(0, 0, 0, 0) });
    expect(apart(mean(glass, VoxelMaterial.GLASS), landColor('desert', VoxelMaterial.GLASS).map((v) => v / 255))).toBeLessThan(0.01);

    const overlay = picture(0, 0, 0, 0);
    for (let i = 0; i < 16 * TILE_PX * 4; i += 4) overlay.set([150, 150, 150, 255], i);
    const side = paintTiles('temperate', { [GRASS_SIDE_TILE]: picture(100, 60, 30), [GRASS_OVERLAY_TILE]: overlay });
    expect(apart(mean(side, GRASS_SIDE_TILE, 0, 16), landColor('temperate', VoxelMaterial.GRASS).map((v) => v / 255))).toBeLessThan(0.02);
    expect(apart(mean(side, GRASS_SIDE_TILE, 16, 64), [100 / 255, 60 / 255, 30 / 255])).toBeLessThan(0.01);
  });
});

describe('VoxelMesher tiles', () => {
  const tileFacing = (mesher: VoxelMesher, y: number, ny: number, nx: number): number => {
    const geom = (mesher.group.children[0] as THREE.Mesh).geometry;
    const [pos, normal, tile] = ['position', 'normal', 'tile'].map((n) => geom.getAttribute(n));
    for (let i = 0; i < pos.count; i += 4) {
      const low = Math.min(...[0, 1, 2, 3].map((k) => pos.getY(i + k)));
      if (normal.getY(i) === ny && normal.getX(i) === nx && (ny !== 0 || low === y)) {
        const ids = new Set([0, 1, 2, 3].map((k) => tile.getX(i + k)));
        expect(ids.size).toBe(1);
        return tile.getX(i);
      }
    }
    throw new Error('no such face');
  };

  it('grass is green on top, lipped at the sides, dirt underneath and under another block', () => {
    const grid = new VoxelGrid();
    const mesher = new VoxelMesher();
    grid.set(5, 5, 5, VoxelMaterial.GRASS);
    grid.set(5, 6, 5, VoxelMaterial.GRASS);
    mesher.syncDirtyChunks(grid);
    expect(tileFacing(mesher, 0, 1, 0)).toBe(VoxelMaterial.GRASS);
    expect(tileFacing(mesher, 6, 0, 1)).toBe(GRASS_SIDE_TILE);
    expect(tileFacing(mesher, 5, 0, 1)).toBe(VoxelMaterial.DIRT);
    expect(tileFacing(mesher, 0, -1, 0)).toBe(VoxelMaterial.DIRT);
    mesher.dispose();
  });

  it('a new biome or pack repaints the texture and leaves the meshes alone', () => {
    const grid = new VoxelGrid();
    const mesher = new VoxelMesher('temperate');
    grid.set(5, 5, 5, VoxelMaterial.ROCK);
    mesher.syncDirtyChunks(grid);
    const geometry = (mesher.group.children[0] as THREE.Mesh).geometry;
    const rock = () => mean(mesher.tileTexture.image.data as Uint8Array, VoxelMaterial.ROCK);
    const before = rock();
    mesher.setBiome('desert');
    expect(apart(rock(), before)).toBeGreaterThan(0.02);
    mesher.setPack({ [VoxelMaterial.ROCK]: picture(255, 0, 0) });
    expect(rock()[0]).toBeCloseTo(1, 2);
    mesher.setBiome('alpine');
    expect(rock()[0]).toBeCloseTo(1, 2);
    mesher.setPack({});
    expect(rock()[0]).toBeLessThan(0.6);
    expect((mesher.group.children[0] as THREE.Mesh).geometry).toBe(geometry);
    mesher.dispose();
  });

  it('keeps its tile shader when the fog shader is added', () => {
    const mesher = new VoxelMesher();
    const fog = new FogTextureController();
    fog.applyToMaterial(mesher.getMaterial(), 'terrain', true, true);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: 'void main() {\n#include <begin_vertex>\n}',
      fragmentShader: 'void main() {\n#include <color_fragment>\n#include <tonemapping_fragment>\n}',
    };
    mesher.getMaterial().onBeforeCompile(shader as never, {} as never);
    expect(shader.uniforms.uTiles).toBeDefined();
    expect(shader.uniforms.uFogMap).toBeDefined();
    expect(shader.fragmentShader).toContain('uTiles');
    expect(shader.fragmentShader).toContain('uFogMap');
    expect(new VoxelMesher().getMaterial().customProgramCacheKey()).not.toBe(mesher.getMaterial().customProgramCacheKey());
    mesher.dispose();
    fog.dispose();
  });
});
