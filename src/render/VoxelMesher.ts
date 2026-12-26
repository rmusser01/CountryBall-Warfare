import * as THREE from 'three';
import { BiomeId, VoxelMaterial } from '../sim/game/Types';
import { VoxelGrid } from '../sim/voxel/VoxelGrid';

type RgbTriplet = readonly [number, number, number];
type BiomePalette = Record<VoxelMaterial, RgbTriplet>;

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

function hexToLinearRgb(hex: string): RgbTriplet {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

function buildPalette(colors: Record<Exclude<VoxelMaterial, VoxelMaterial.AIR>, string>): BiomePalette {
  return {
    [VoxelMaterial.AIR]: [0, 0, 0],
    [VoxelMaterial.GRASS]: hexToLinearRgb(colors[VoxelMaterial.GRASS]),
    [VoxelMaterial.DIRT]: hexToLinearRgb(colors[VoxelMaterial.DIRT]),
    [VoxelMaterial.ROCK]: hexToLinearRgb(colors[VoxelMaterial.ROCK]),
    [VoxelMaterial.SAND]: hexToLinearRgb(colors[VoxelMaterial.SAND]),
    [VoxelMaterial.SNOW]: hexToLinearRgb(colors[VoxelMaterial.SNOW]),
    [VoxelMaterial.CHARRED]: hexToLinearRgb(colors[VoxelMaterial.CHARRED]),
    [VoxelMaterial.BEDROCK]: hexToLinearRgb(colors[VoxelMaterial.BEDROCK]),
    [VoxelMaterial.STEEL]: hexToLinearRgb(colors[VoxelMaterial.STEEL]),
    [VoxelMaterial.BRICK]: hexToLinearRgb(colors[VoxelMaterial.BRICK]),
    [VoxelMaterial.CONCRETE]: hexToLinearRgb(colors[VoxelMaterial.CONCRETE]),
    [VoxelMaterial.GLASS]: hexToLinearRgb(colors[VoxelMaterial.GLASS]),
    [VoxelMaterial.WOOD]: hexToLinearRgb(colors[VoxelMaterial.WOOD]),
    [VoxelMaterial.ICE]: hexToLinearRgb(colors[VoxelMaterial.ICE]),
    [VoxelMaterial.OIL]: hexToLinearRgb(colors[VoxelMaterial.OIL]),
  };
}

/** Building materials, ice and oil look the same in every biome. */
const SHARED_COLORS = {
  [VoxelMaterial.BRICK]: '#b5543f',
  [VoxelMaterial.CONCRETE]: '#b9bcc0',
  [VoxelMaterial.GLASS]: '#9fd0e8',
  [VoxelMaterial.WOOD]: '#a9743f',
  [VoxelMaterial.ICE]: '#8bdcf8',
  [VoxelMaterial.OIL]: '#4b3288',
};

const BIOME_PALETTES: Record<BiomeId, BiomePalette> = {
  temperate: buildPalette({
    [VoxelMaterial.GRASS]: '#5eb842',
    [VoxelMaterial.DIRT]: '#9a6b42',
    [VoxelMaterial.ROCK]: '#7b848e',
    [VoxelMaterial.SAND]: '#e6cc86',
    [VoxelMaterial.SNOW]: '#edf4fa',
    [VoxelMaterial.CHARRED]: '#3a3638',
    [VoxelMaterial.BEDROCK]: '#3d4550',
    [VoxelMaterial.STEEL]: '#8fa3b8',
    ...SHARED_COLORS,
  }),
  alpine: buildPalette({
    [VoxelMaterial.GRASS]: '#4f8f52',
    [VoxelMaterial.DIRT]: '#7d644d',
    [VoxelMaterial.ROCK]: '#6f7a88',
    [VoxelMaterial.SAND]: '#b7b09d',
    [VoxelMaterial.SNOW]: '#f2f7fc',
    [VoxelMaterial.CHARRED]: '#34343a',
    [VoxelMaterial.BEDROCK]: '#36404d',
    [VoxelMaterial.STEEL]: '#8da0b8',
    ...SHARED_COLORS,
  }),
  desert: buildPalette({
    [VoxelMaterial.GRASS]: '#8fa848',
    [VoxelMaterial.DIRT]: '#c27e49',
    [VoxelMaterial.ROCK]: '#9c6644',
    [VoxelMaterial.SAND]: '#e8c374',
    [VoxelMaterial.SNOW]: '#f2ece1',
    [VoxelMaterial.CHARRED]: '#3c302c',
    [VoxelMaterial.BEDROCK]: '#574336',
    [VoxelMaterial.STEEL]: '#93a1b0',
    ...SHARED_COLORS,
  }),
  volcanic: buildPalette({
    [VoxelMaterial.GRASS]: '#5f6b47',
    [VoxelMaterial.DIRT]: '#b84a27',
    [VoxelMaterial.ROCK]: '#4f535b',
    [VoxelMaterial.SAND]: '#6b6560',
    [VoxelMaterial.SNOW]: '#cfd4db',
    [VoxelMaterial.CHARRED]: '#2b272c',
    [VoxelMaterial.BEDROCK]: '#23242a',
    [VoxelMaterial.STEEL]: '#7d8ea3',
    ...SHARED_COLORS,
  }),
};

/** Deterministic ±4% lightness variance from integer hash of `(x, y, z)`. */
function voxelVariance(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return 0.96 + (h / 0xffffffff) * 0.08;
}

/**
 * Chunked voxel mesher with per-vertex 4-corner ambient occlusion, anisotropy-free
 * quad diagonal flipping, biome palettes, and strict `BufferGeometry` disposal.
 */
export class VoxelMesher {
  readonly group = new THREE.Group();

  private biome: BiomeId;
  private palette: BiomePalette;
  private readonly material: THREE.MeshLambertMaterial;
  private readonly chunkMeshes = new Map<number, THREE.Mesh>();
  private lastChunksX = -1;
  private lastChunksZ = -1;

  constructor(biome: BiomeId = 'temperate') {
    this.biome = biome;
    this.palette = BIOME_PALETTES[biome];
    this.group.name = 'voxel-terrain';
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
  }

  /** Switches the active biome color palette for subsequent chunk rebuilds. */
  setBiome(biome: BiomeId): void {
    this.biome = biome;
    this.palette = BIOME_PALETTES[biome];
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
    const indices: number[] = [];

    const palette = this.palette;
    const occs = new Uint8Array(4);
    let vertexCount = 0;

    for (let y = 0; y < grid.sizeY; y++) {
      for (let z = zStart; z < zEnd; z++) {
        for (let x = xStart; x < xEnd; x++) {
          const mat = grid.get(x, y, z);
          if (mat === VoxelMaterial.AIR) continue;

          const baseColor = palette[mat] ?? palette[VoxelMaterial.ROCK];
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

            for (let c = 0; c < 4; c++) {
              const corner = face.corners[c];
              positions.push(x + corner[0], y + corner[1], z + corner[2]);
              normals.push(face.nx, face.ny, face.nz);

              const shade = AO_SHADE[occs[c]] * faceBaseShade;
              colors.push(
                Math.min(1, baseColor[0] * shade),
                Math.min(1, baseColor[1] * shade),
                Math.min(1, baseColor[2] * shade),
              );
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

  /** Disposes all chunk geometries and the shared chunk material. */
  dispose(): void {
    for (const mesh of this.chunkMeshes.values()) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    this.chunkMeshes.clear();
    this.lastChunksX = -1;
    this.lastChunksZ = -1;
    this.material.dispose();
  }
}
