import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { VoxelMesher } from '../../src/render/VoxelMesher';
import { FogTextureController } from '../../src/render/FogShader';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { BiomeId, VoxelMaterial } from '../../src/sim/game/Types';

function verifyOutwardWinding(geometry: THREE.BufferGeometry, center?: THREE.Vector3): void {
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const norm = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const index = geometry.getIndex();
  expect(index).not.toBeNull();
  if (!index) return;

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cross = new THREE.Vector3();
  const storedNormal = new THREE.Vector3();
  const triCenter = new THREE.Vector3();

  for (let i = 0; i < index.count; i += 3) {
    const i0 = index.getX(i);
    const i1 = index.getX(i + 1);
    const i2 = index.getX(i + 2);

    v0.fromBufferAttribute(pos, i0);
    v1.fromBufferAttribute(pos, i1);
    v2.fromBufferAttribute(pos, i2);

    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    cross.crossVectors(e1, e2).normalize();

    storedNormal.fromBufferAttribute(norm, i0);
    expect(cross.dot(storedNormal)).toBeCloseTo(1, 5);

    if (center) {
      triCenter.copy(v0).add(v1).add(v2).multiplyScalar(1 / 3).sub(center);
      expect(triCenter.dot(cross)).toBeGreaterThan(0);
    }
  }
}

describe('VoxelMesher', () => {
  it('emits 6 outward CCW faces for a floating voxel and skips -Y at y === 0', () => {
    const grid = new VoxelGrid();
    const mesher = new VoxelMesher('temperate');

    // Floating single voxel at (5, 5, 5) -> 6 faces = 24 vertices, 36 indices
    grid.set(5, 5, 5, VoxelMaterial.GRASS);
    expect(mesher.syncDirtyChunks(grid)).toBe(1);
    expect(mesher.group.children).toHaveLength(1);

    const mesh = mesher.group.children[0] as THREE.Mesh;
    const geom = mesh.geometry;
    expect(geom.getAttribute('position').count).toBe(24);
    expect(geom.getIndex()?.count).toBe(36);
    expect(geom.getIndex()?.array).toBeInstanceOf(Uint16Array);
    verifyOutwardWinding(geom, new THREE.Vector3(5.5, 5.5, 5.5));

    // Single voxel at y === 0 -> skips -Y face -> 5 faces = 20 vertices, 30 indices
    grid.clear();
    grid.set(5, 0, 5, VoxelMaterial.BEDROCK);
    mesher.syncDirtyChunks(grid);
    expect(mesher.group.children).toHaveLength(1);
    const bedrockMesh = mesher.group.children[0] as THREE.Mesh;
    expect(bedrockMesh.geometry.getAttribute('position').count).toBe(20);
    expect(bedrockMesh.geometry.getIndex()?.count).toBe(30);
    verifyOutwardWinding(bedrockMesh.geometry, new THREE.Vector3(5.5, 0.5, 5.5));

    mesher.dispose();
  });

  it('ice and oil have their own colours on every biome', () => {
    const topColor = (biome: BiomeId, mat: VoxelMaterial): number[] => {
      const grid = new VoxelGrid();
      const mesher = new VoxelMesher(biome);
      grid.set(5, 5, 5, mat);
      mesher.syncDirtyChunks(grid);
      const geom = (mesher.group.children[0] as THREE.Mesh).geometry;
      const normal = geom.getAttribute('normal');
      const color = geom.getAttribute('color');
      for (let i = 0; i < normal.count; i++) {
        if (normal.getY(i) > 0.5) {
          const rgb = [color.getX(i), color.getY(i), color.getZ(i)];
          mesher.dispose();
          return rgb;
        }
      }
      throw new Error('no top face');
    };
    const apart = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    for (const biome of ['temperate', 'alpine', 'desert', 'volcanic'] as const) {
      const ice = topColor(biome, VoxelMaterial.ICE);
      expect(apart(ice, topColor(biome, VoxelMaterial.SNOW)), biome).toBeGreaterThan(0.02);
      expect(apart(ice, topColor(biome, VoxelMaterial.GLASS)), biome).toBeGreaterThan(0.02);
      expect(apart(topColor(biome, VoxelMaterial.OIL), topColor(biome, VoxelMaterial.CHARRED)), biome).toBeGreaterThan(0.02);
    }
  });

  it('culls internal faces between adjacent solid voxels', () => {
    const grid = new VoxelGrid();
    const mesher = new VoxelMesher('temperate');

    grid.set(4, 4, 4, VoxelMaterial.ROCK);
    grid.set(5, 4, 4, VoxelMaterial.ROCK);
    mesher.syncDirtyChunks(grid);

    const mesh = mesher.group.children[0] as THREE.Mesh;
    // 2 voxels = 12 faces minus 2 shared internal faces = 10 faces = 40 vertices
    expect(mesh.geometry.getAttribute('position').count).toBe(40);
    verifyOutwardWinding(mesh.geometry);

    mesher.dispose();
  });

  it('applies 4-corner AO darkening and flips quad diagonal cleanly while preserving CCW winding', () => {
    const grid = new VoxelGrid();
    const mesher = new VoxelMesher('temperate');

    // Floor voxel at (8, 5, 8)
    grid.set(8, 5, 8, VoxelMaterial.GRASS);
    // Place two wall blocks adjacent to corner v0 = (8, 6, 8) in the y = 6 plane:
    // side1 = (8, 6, 7), side2 = (7, 6, 8) -> occ0 = 3 while occ2 = 0, occ1 = 1, occ3 = 1
    // occ0 + occ2 = 3 > occ1 + occ3 = 2 -> triggers diagonal flip on +Y face!
    grid.set(8, 6, 7, VoxelMaterial.ROCK);
    grid.set(7, 6, 8, VoxelMaterial.ROCK);

    mesher.syncDirtyChunks(grid);
    const mesh = mesher.group.children[0] as THREE.Mesh;
    const geom = mesh.geometry;
    verifyOutwardWinding(geom);

    // Find the +Y face of voxel (8, 5, 8) and verify corner (8, 6, 8) is darker than corner (9, 6, 9)
    const pos = geom.getAttribute('position') as THREE.BufferAttribute;
    const norm = geom.getAttribute('normal') as THREE.BufferAttribute;
    const col = geom.getAttribute('color') as THREE.BufferAttribute;
    const index = geom.getIndex()!;

    let darkCornerLum = -1;
    let brightCornerLum = -1;
    let topFaceStart = -1;

    for (let v = 0; v < pos.count; v++) {
      if (norm.getY(v) === 1 && pos.getY(v) === 6) {
        const x = pos.getX(v);
        const z = pos.getZ(v);
        if (x === 8 && z === 8) {
          topFaceStart = v;
          darkCornerLum = col.getX(v) + col.getY(v) + col.getZ(v);
        }
        if (x === 9 && z === 9) {
          brightCornerLum = col.getX(v) + col.getY(v) + col.getZ(v);
        }
      }
    }

    expect(topFaceStart).toBeGreaterThanOrEqual(0);
    expect(darkCornerLum).toBeGreaterThan(0);
    expect(brightCornerLum).toBeGreaterThan(darkCornerLum);

    // Verify flipped diagonal (1,2,3 / 1,3,0) was emitted for this quad
    let foundFlipped = false;
    for (let i = 0; i < index.count; i += 6) {
      if (
        index.getX(i) === topFaceStart + 1 &&
        index.getX(i + 1) === topFaceStart + 2 &&
        index.getX(i + 2) === topFaceStart + 3 &&
        index.getX(i + 3) === topFaceStart + 1 &&
        index.getX(i + 4) === topFaceStart + 3 &&
        index.getX(i + 5) === topFaceStart
      ) {
        foundFlipped = true;
        break;
      }
    }
    expect(foundFlipped).toBe(true);

    mesher.dispose();
  });

  it('shares one MeshLambertMaterial across chunks, skips empty chunks, and disposes replaced geometries', () => {
    const grid = new VoxelGrid();
    const mesher = new VoxelMesher('temperate');

    grid.set(2, 2, 2, VoxelMaterial.SAND);
    grid.set(20, 2, 20, VoxelMaterial.DIRT);
    expect(mesher.syncDirtyChunks(grid)).toBe(2);
    expect(mesher.group.children).toHaveLength(2);

    const meshA = mesher.group.children[0] as THREE.Mesh;
    const meshB = mesher.group.children[1] as THREE.Mesh;
    expect(meshA.material).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect((meshA.material as THREE.MeshLambertMaterial).vertexColors).toBe(true);
    expect(meshA.material).toBe(meshB.material);
    expect(meshA.castShadow).toBe(true);
    expect(meshA.receiveShadow).toBe(true);

    // Spy on old geometry dispose when chunk (0, 0) is modified
    const firstGeom = meshA.geometry;
    const disposeSpy = vi.spyOn(firstGeom, 'dispose');

    grid.set(3, 2, 2, VoxelMaterial.ROCK);
    expect(mesher.syncDirtyChunks(grid)).toBe(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(meshA.geometry).not.toBe(firstGeom);

    // Clearing all voxels in chunk (0, 0) disposes geometry and removes mesh from group
    const secondGeom = meshA.geometry;
    const secondDisposeSpy = vi.spyOn(secondGeom, 'dispose');
    grid.set(2, 2, 2, VoxelMaterial.AIR);
    grid.set(3, 2, 2, VoxelMaterial.AIR);
    mesher.syncDirtyChunks(grid);
    expect(secondDisposeSpy).toHaveBeenCalledTimes(1);
    expect(mesher.group.children).toHaveLength(1);

    // Disposing mesher disposes remaining chunk geometry and shared material
    const remainingGeomSpy = vi.spyOn(meshB.geometry, 'dispose');
    const materialSpy = vi.spyOn(meshB.material as THREE.Material, 'dispose');
    mesher.dispose();
    expect(remainingGeomSpy).toHaveBeenCalledTimes(1);
    expect(materialSpy).toHaveBeenCalledTimes(1);
    expect(mesher.group.children).toHaveLength(0);
  });

  it('supports switching palettes across all biomes and meshes a full generated island cleanly', () => {
    const grid = new VoxelGrid();
    const mesher = new VoxelMesher('temperate');
    const biomes: BiomeId[] = ['temperate', 'alpine', 'desert', 'volcanic'];

    const sampleColors: number[][] = [];
    for (const biome of biomes) {
      mesher.setBiome(biome);
      grid.clear();
      grid.set(5, 5, 5, VoxelMaterial.GRASS);
      mesher.syncDirtyChunks(grid);
      const mesh = mesher.group.children[0] as THREE.Mesh;
      const col = mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
      sampleColors.push([col.getX(0), col.getY(0), col.getZ(0)]);
    }

    // Temperate and volcanic grass colors must clearly differ
    expect(sampleColors[0]).not.toEqual(sampleColors[3]);

    // Full generated island meshes all 64 chunks with valid outward normals
    mesher.setBiome('temperate');
    generateIsland(grid, { seed: 'mesher-test', preset: 'shattered_archipelago', biome: 'temperate' });
    expect(mesher.syncDirtyChunks(grid)).toBe(64);
    expect(mesher.group.children).toHaveLength(64);

    for (const child of mesher.group.children) {
      const mesh = child as THREE.Mesh;
      expect(mesh.geometry.boundingSphere).not.toBeNull();
      expect(mesh.geometry.getAttribute('position').count).toBeGreaterThan(0);
    }

    mesher.dispose();
  });

  it('clears and disposes chunk meshes when switching VoxelGrid dimensions', () => {
    const mesher = new VoxelMesher('temperate');
    const small = new VoxelGrid(128, 64, 128);
    small.set(10, 5, 10, VoxelMaterial.GRASS);
    mesher.syncDirtyChunks(small);
    expect(mesher.group.children.length).toBe(1);

    const oldMesh = mesher.group.children[0] as THREE.Mesh;
    const oldDisposeSpy = vi.spyOn(oldMesh.geometry, 'dispose');

    const medium = new VoxelGrid(192, 72, 192);
    medium.set(180, 5, 180, VoxelMaterial.ROCK);
    mesher.syncDirtyChunks(medium);
    expect(oldDisposeSpy).toHaveBeenCalledTimes(1);
    expect(mesher.group.children.length).toBe(1);
    expect(mesher.group.children[0].name).toBe('voxel-chunk-11-11');
    mesher.dispose();
  });

  it('resizes FogTextureController and toggles Tabletop roof cutaway cleanly', () => {
    const fogTex = new FogTextureController();
    const initialTex = fogTex.texture;
    const disposeSpy = vi.spyOn(initialTex, 'dispose');

    fogTex.resize(192, 192);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(fogTex.texture).not.toBe(initialTex);
    expect(fogTex.texture.image.width).toBe(192);
    expect(fogTex.texture.image.height).toBe(192);
    expect(fogTex.isCutawayEnabled()).toBe(false);

    // Same-size resize is a no-op
    const resizedTex = fogTex.texture;
    const resizedDisposeSpy = vi.spyOn(resizedTex, 'dispose');
    fogTex.resize(192, 192);
    expect(resizedDisposeSpy).not.toHaveBeenCalled();

    fogTex.setCutaway(true, { x: 50, y: 12, z: 50 });
    expect(fogTex.isCutawayEnabled()).toBe(true);
    fogTex.setCutaway(false);
    expect(fogTex.isCutawayEnabled()).toBe(false);

    // Distinct customProgramCacheKey & GLSL ES 1.00 safe Bayer cutaway hook
    const terrainMat = new THREE.MeshLambertMaterial();
    const oceanMat = new THREE.MeshPhongMaterial();
    fogTex.applyToMaterial(terrainMat, 'terrain', true);
    fogTex.applyToMaterial(oceanMat, 'ocean', false);
    expect(terrainMat.customProgramCacheKey()).not.toBe(oceanMat.customProgramCacheKey());
    expect(terrainMat.customProgramCacheKey()).toContain('cutaway');

    const mockShader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <begin_vertex>\nvoid main() {}',
      fragmentShader: 'void main() {\n#include <tonemapping_fragment>\n}',
    };
    terrainMat.onBeforeCompile(mockShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(mockShader.uniforms.uCutawayEnabled).toBeDefined();
    expect(mockShader.uniforms.uCutawayPos).toBeDefined();
    expect(mockShader.fragmentShader).toContain('uCutawayEnabled');
    expect(mockShader.fragmentShader).toContain('mod(floor(gl_FragCoord.xy), 4.0)');
    expect(mockShader.fragmentShader).not.toContain('%');

    // Outline: terrain only; ocean keeps plain mist.
    const outlineMat = new THREE.MeshLambertMaterial();
    const plainMat = new THREE.MeshPhongMaterial();
    fogTex.applyToMaterial(outlineMat, 'terrain', true, true);
    fogTex.applyToMaterial(plainMat, 'ocean', false);
    expect(outlineMat.customProgramCacheKey()).toContain('outline');
    expect(plainMat.customProgramCacheKey()).not.toContain('outline');
    const mk = () => ({
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <begin_vertex>\nvoid main() {}',
      fragmentShader: 'void main() {\n#include <tonemapping_fragment>\n}',
    });
    const outShader = mk();
    outlineMat.onBeforeCompile(outShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(outShader.fragmentShader).toContain('vFogWorldNormal');
    expect(outShader.fragmentShader).toContain('0.9 * faceShade');
    expect(outShader.fragmentShader).toContain('uFogOutline');
    expect(outShader.fragmentShader).toContain('uCutawayEnabled');
    expect(outShader.vertexShader).toContain('objectNormal');
    expect(outShader.uniforms.uFogOutline).toBeDefined();
    const plainShader = mk();
    plainMat.onBeforeCompile(plainShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(plainShader.fragmentShader).not.toContain('vFogWorldNormal');
    expect(plainShader.fragmentShader).toContain('vec3(0.11, 0.14, 0.19)');

    fogTex.setTerrainOutline(false);
    expect(fogTex.isTerrainOutlineEnabled()).toBe(false);
    expect((outShader.uniforms.uFogOutline as { value: number }).value).toBe(0);
    fogTex.setTerrainOutline(true);
    expect(fogTex.isTerrainOutlineEnabled()).toBe(true);
    expect((outShader.uniforms.uFogOutline as { value: number }).value).toBe(1);
    outlineMat.dispose();
    plainMat.dispose();

    terrainMat.dispose();
    oceanMat.dispose();
    fogTex.dispose();
  });
});
