import * as THREE from 'three';
import { BiomeId, VoxelMaterial } from '../sim/game/Types';
import { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { chainShaderPatch } from './FogShader';
import { GRASS_SIDE_TILE, TILE_COUNT, TILE_PX, paintTiles, type LandPack } from './LandTiles';

interface FaceDef {
  /** Outward unit normal. */
  nx: number;
  ny: number;
  nz: number;
  /** Directional brightness multiplier. */
  shade: number;
  /** Four CCW quad vertices relative to `(x, y, z)` (so `(v1 - v0) × (v2 - v0) === n`). */
  corners: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ];
  /**
   * AO neighbor offsets in the adjacent face plane for each of the 4 vertices:
   * `[side1, side2, diagonalCorner]` relative to `(x, y, z)`.
   */
  aoOffsets: readonly [
    readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]],
    readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]],
    readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]],
    readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]],
  ];
}

const AO_SHADE: readonly [number, number, number, number] = [1.0, 0.85, 0.70, 0.56];

const TOP_SHADE = 1.04;
const SIDE_SHADE = 0.94;
const BOTTOM_SHADE = 0.72;

/**
 * Six cardinal voxel faces with verified right-handed CCW outward winding (`u × v = n`)
 * and exact 4-corner ambient occlusion neighbor lookup triplets.
 */
const FACES: readonly FaceDef[] = [
  // +Y (Top): u = (0,0,1), v = (1,0,0), u × v = (0,1,0)
  {
    nx: 0,
    ny: 1,
    nz: 0,
    shade: TOP_SHADE,
    corners: [
      [0, 1, 0],
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
    ],
    aoOffsets: [
      [[0, 1, -1], [-1, 1, 0], [-1, 1, -1]],
      [[0, 1, 1], [-1, 1, 0], [-1, 1, 1]],
      [[0, 1, 1], [1, 1, 0], [1, 1, 1]],
      [[0, 1, -1], [1, 1, 0], [1, 1, -1]],
    ],
  },
  // -Y (Bottom): u = (1,0,0), v = (0,0,1), u × v = (0,-1,0)
  {
    nx: 0,
    ny: -1,
    nz: 0,
    shade: BOTTOM_SHADE,
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    aoOffsets: [
      [[-1, -1, 0], [0, -1, -1], [-1, -1, -1]],
      [[1, -1, 0], [0, -1, -1], [1, -1, -1]],
      [[1, -1, 0], [0, -1, 1], [1, -1, 1]],
      [[-1, -1, 0], [0, -1, 1], [-1, -1, 1]],
    ],
  },
  // +X (Right): u = (0,1,0), v = (0,0,1), u × v = (1,0,0)
  {
    nx: 1,
    ny: 0,
    nz: 0,
    shade: SIDE_SHADE,
    corners: [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
    ],
    aoOffsets: [
      [[1, -1, 0], [1, 0, -1], [1, -1, -1]],
      [[1, 1, 0], [1, 0, -1], [1, 1, -1]],
      [[1, 1, 0], [1, 0, 1], [1, 1, 1]],
      [[1, -1, 0], [1, 0, 1], [1, -1, 1]],
    ],
  },
  // -X (Left): u = (0,0,1), v = (0,1,0), u × v = (-1,0,0)
  {
    nx: -1,
    ny: 0,
    nz: 0,
    shade: SIDE_SHADE,
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    aoOffsets: [
      [[-1, 0, -1], [-1, -1, 0], [-1, -1, -1]],
      [[-1, 0, 1], [-1, -1, 0], [-1, -1, 1]],
      [[-1, 0, 1], [-1, 1, 0], [-1, 1, 1]],
      [[-1, 0, -1], [-1, 1, 0], [-1, 1, -1]],
    ],
  },
  // +Z (Front): u = (1,0,0), v = (0,1,0), u × v = (0,0,1)
  {
    nx: 0,
    ny: 0,
    nz: 1,
    shade: SIDE_SHADE,
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    aoOffsets: [
      [[-1, 0, 1], [0, -1, 1], [-1, -1, 1]],
      [[1, 0, 1], [0, -1, 1], [1, -1, 1]],
      [[1, 0, 1], [0, 1, 1], [1, 1, 1]],
      [[-1, 0, 1], [0, 1, 1], [-1, 1, 1]],
    ],
  },
  // -Z (Back): u = (0,1,0), v = (1,0,0), u × v = (0,0,-1)
  {
    nx: 0,
    ny: 0,
    nz: -1,
    shade: SIDE_SHADE,
    corners: [
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
      [1, 0, 0],
    ],
    aoOffsets: [
      [[0, -1, -1], [-1, 0, -1], [-1, -1, -1]],
      [[0, 1, -1], [-1, 0, -1], [-1, 1, -1]],
      [[0, 1, -1], [1, 0, -1], [1, 1, -1]],
      [[0, -1, -1], [1, 0, -1], [1, -1, -1]],
    ],
  },
];

/** Deterministic ±4% lightness variance from integer hash of `(x, y, z)`. */
function voxelVariance(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return 0.96 + (h / 0xffffffff) * 0.08;
}

/** Draws each face's `tile` layer, placed by world position so pictures stand upright and line up between blocks. */
function applyTileShader(material: THREE.Material, texture: THREE.DataArrayTexture): void {
  chainShaderPatch(material, 'land-tiles', (shader) => {
    shader.uniforms.uTiles = { value: texture };
    shader.vertexShader =
      `attribute float tile;\nvarying float vTile;\nvarying vec3 vTilePos;\nvarying vec3 vTileNormal;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTile = tile;
        vTilePos = (modelMatrix * vec4(position, 1.0)).xyz;
        vTileNormal = normal;`,
      );
    shader.fragmentShader =
      `uniform highp sampler2DArray uTiles;\nvarying float vTile;\nvarying vec3 vTilePos;\nvarying vec3 vTileNormal;\n${shader.fragmentShader}`.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 tileUv = abs(vTileNormal.y) > 0.5
          ? vTilePos.xz
          : vec2(abs(vTileNormal.x) > 0.5 ? -sign(vTileNormal.x) * vTilePos.z : sign(vTileNormal.z) * vTilePos.x, -vTilePos.y);
        diffuseColor.rgb *= texture(uTiles, vec3(tileUv, floor(vTile + 0.5))).rgb;`,
      );
  });
}

/**
 * Chunked voxel mesher with per-vertex 4-corner ambient occlusion, anisotropy-free
 * quad diagonal flipping, and strict `BufferGeometry` disposal. Vertex colours hold only light and shade;
 * a block's colour comes from its picture in `tileTexture`, repainted for each biome and imported pack.
 */
export class VoxelMesher {
  readonly group = new THREE.Group();

  private biome: BiomeId;
  private pack: LandPack = {};
  readonly tileTexture: THREE.DataArrayTexture;
  private readonly material: THREE.MeshLambertMaterial;
  private readonly chunkMeshes = new Map<number, THREE.Mesh>();
  /** The land last meshed, and a count that goes up whenever it is meshed again. */
  grid: VoxelGrid | null = null;
  revision = 0;
  private lastChunksX = -1;
  private lastChunksZ = -1;

  constructor(biome: BiomeId = 'temperate') {
    this.biome = biome;
    this.group.name = 'voxel-terrain';
    this.tileTexture = new THREE.DataArrayTexture(paintTiles(biome, this.pack), TILE_PX, TILE_PX, TILE_COUNT);
    this.tileTexture.colorSpace = THREE.SRGBColorSpace;
    this.tileTexture.wrapS = this.tileTexture.wrapT = THREE.RepeatWrapping;
    this.tileTexture.magFilter = THREE.NearestFilter;
    this.tileTexture.minFilter = THREE.LinearMipmapLinearFilter;
    this.tileTexture.generateMipmaps = true;
    this.tileTexture.anisotropy = 4;
    this.tileTexture.needsUpdate = true;
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    applyTileShader(this.material, this.tileTexture);
  }

  /** Repaints the land in another biome's colours; the meshes stay. */
  setBiome(biome: BiomeId): void {
    if (biome === this.biome) return;
    this.biome = biome;
    this.repaint();
  }

  /** Lays imported pictures over the built-in ones; `{}` goes back to those. */
  setPack(pack: LandPack): void {
    this.pack = pack;
    this.repaint();
  }

  private repaint(): void {
    (this.tileTexture.image.data as Uint8Array).set(paintTiles(this.biome, this.pack));
    this.tileTexture.needsUpdate = true;
  }

  /** Returns the currently configured biome id. */
  getBiome(): BiomeId {
    return this.biome;
  }

  getMaterial(): THREE.MeshLambertMaterial {
    return this.material;
  }

  /**
   * Re-meshes all dirty chunks in `grid`, disposes any replaced `BufferGeometry`,
   * removes chunks that became empty, and returns the number of dirty chunks processed.
   */
  syncDirtyChunks(grid: VoxelGrid): number {
    if (grid.chunksX !== this.lastChunksX || grid.chunksZ !== this.lastChunksZ) {
      if (this.lastChunksX !== -1) {
        for (const mesh of this.chunkMeshes.values()) {
          this.group.remove(mesh);
          mesh.geometry.dispose();
        }
        this.chunkMeshes.clear();
        grid.markAllDirty();
      }
      this.lastChunksX = grid.chunksX;
      this.lastChunksZ = grid.chunksZ;
    }

    const dirty = grid.drainDirtyChunks();
    if (dirty.length > 0 || grid !== this.grid) this.revision++;
    this.grid = grid;
    for (const { cx, cz } of dirty) {
      this.rebuildChunk(grid, cx, cz);
    }
    return dirty.length;
  }

  private rebuildChunk(grid: VoxelGrid, cx: number, cz: number): void {
    const slot = cx + cz * grid.chunksX;
    const xStart = cx * grid.chunkSize;
    const zStart = cz * grid.chunkSize;
    const xEnd = Math.min(xStart + grid.chunkSize, grid.sizeX);
    const zEnd = Math.min(zStart + grid.chunkSize, grid.sizeZ);

    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const tiles: number[] = [];
    const indices: number[] = [];

    const occs = new Uint8Array(4);
    let vertexCount = 0;

    for (let y = 0; y < grid.sizeY; y++) {
      for (let z = zStart; z < zEnd; z++) {
        for (let x = xStart; x < xEnd; x++) {
          const mat = grid.get(x, y, z);
          if (mat === VoxelMaterial.AIR) continue;

          const known = mat < TILE_COUNT ? mat : VoxelMaterial.ROCK;
          const grass = mat === VoxelMaterial.GRASS;
          const lipped = grass && !grid.isSolid(x, y + 1, z);
          const variance = voxelVariance(x, y, z);

          for (let f = 0; f < FACES.length; f++) {
            const face = FACES[f];

            // Skip -Y bottom face at y === 0
            if (face.ny === -1 && y === 0) continue;

            // Emit face only when adjacent voxel is AIR
            if (grid.isSolid(x + face.nx, y + face.ny, z + face.nz)) continue;

            const baseVertex = vertexCount;
            const occ0 = this.computeCornerOcclusion(grid, x, y, z, face.aoOffsets[0]);
            const occ1 = this.computeCornerOcclusion(grid, x, y, z, face.aoOffsets[1]);
            const occ2 = this.computeCornerOcclusion(grid, x, y, z, face.aoOffsets[2]);
            const occ3 = this.computeCornerOcclusion(grid, x, y, z, face.aoOffsets[3]);
            occs[0] = occ0;
            occs[1] = occ1;
            occs[2] = occ2;
            occs[3] = occ3;

            const faceBaseShade = face.shade * variance;
            // Grass is green on top, dirt below, and shows its lip only under open air
            const tile = !grass || face.ny === 1 ? known : lipped && face.ny === 0 ? GRASS_SIDE_TILE : VoxelMaterial.DIRT;

            for (let c = 0; c < 4; c++) {
              const corner = face.corners[c];
              positions.push(x + corner[0], y + corner[1], z + corner[2]);
              normals.push(face.nx, face.ny, face.nz);

              const shade = AO_SHADE[occs[c]] * faceBaseShade;
              colors.push(shade, shade, shade);
              tiles.push(tile);
            }

            // Flip quad diagonal when occ0 + occ2 > occ1 + occ3 so AO gradients avoid diagonal streaks
            if (occ0 + occ2 > occ1 + occ3) {
              indices.push(
                baseVertex + 1,
                baseVertex + 2,
                baseVertex + 3,
                baseVertex + 1,
                baseVertex + 3,
                baseVertex,
              );
            } else {
              indices.push(
                baseVertex,
                baseVertex + 1,
                baseVertex + 2,
                baseVertex,
                baseVertex + 2,
                baseVertex + 3,
              );
            }

            vertexCount += 4;
          }
        }
      }
    }

    const existing = this.chunkMeshes.get(slot);

    if (vertexCount === 0) {
      if (existing) {
        this.group.remove(existing);
        existing.geometry.dispose();
        this.chunkMeshes.delete(slot);
      }
      return;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('tile', new THREE.Uint8BufferAttribute(tiles, 1));

    const indexArray = vertexCount < 65535 ? new Uint16Array(indices) : new Uint32Array(indices);
    geometry.setIndex(new THREE.BufferAttribute(indexArray, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    if (existing) {
      existing.geometry.dispose();
      existing.geometry = geometry;
    } else {
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `voxel-chunk-${cx}-${cz}`;
      this.group.add(mesh);
      this.chunkMeshes.set(slot, mesh);
    }
  }

  private computeCornerOcclusion(
    grid: VoxelGrid,
    x: number,
    y: number,
    z: number,
    offsets: readonly [
      readonly [number, number, number],
      readonly [number, number, number],
      readonly [number, number, number],
    ],
  ): 0 | 1 | 2 | 3 {
    const o1 = offsets[0];
    const o2 = offsets[1];
    const oc = offsets[2];
    const s1 = grid.isSolid(x + o1[0], y + o1[1], z + o1[2]) ? 1 : 0;
    const s2 = grid.isSolid(x + o2[0], y + o2[1], z + o2[2]) ? 1 : 0;
    if (s1 && s2) return 3;
    const corner = grid.isSolid(x + oc[0], y + oc[1], z + oc[2]) ? 1 : 0;
    return (s1 + s2 + corner) as 0 | 1 | 2 | 3;
  }

  /** Disposes all chunk geometries, the shared chunk material and its texture. */
  dispose(): void {
    for (const mesh of this.chunkMeshes.values()) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    this.chunkMeshes.clear();
    this.lastChunksX = -1;
    this.lastChunksZ = -1;
    this.material.dispose();
    this.tileTexture.dispose();
  }
}
