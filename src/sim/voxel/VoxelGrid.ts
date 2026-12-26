import { CHUNK_SIZE, GRID_X, GRID_Y, GRID_Z, Vec3, VoxelMaterial } from '../core/Types';

const MAX_CARVE_RUBBLE = 24;
const SPECK_PRUNE_PASSES = 2;

/** How far a blast reaches into each block, next to its usual radius. Blocks not listed: 1. */
export const BLAST_REACH: Partial<Record<VoxelMaterial, number>> = {
  [VoxelMaterial.GLASS]: 1 / 0.75,
  [VoxelMaterial.SAND]: 1 / 0.85,
  [VoxelMaterial.SNOW]: 1 / 0.85,
  [VoxelMaterial.ROCK]: 1 / 1.3,
  [VoxelMaterial.BRICK]: 1 / 1.3,
  [VoxelMaterial.CONCRETE]: 1 / 1.6,
  [VoxelMaterial.STEEL]: 1 / 2,
};
const WIDEST_REACH = Math.max(...Object.values(BLAST_REACH));

/**
 * 3D voxel terrain grid (default `128 × 64 × 128`, dynamically resizable) divided into
 * chunks of `16 × sizeY × 16`. Tracks per-chunk dirty flags with border padding for incremental meshing.
 */
export class VoxelGrid {
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly chunkSize = CHUNK_SIZE;
  readonly chunksX: number;
  readonly chunksZ: number;
  /** Side View strip: every z slice is identical, so the grid behaves as a 2D x–y map. */
  readonly strip: boolean;
  /** World-space z of the strip's mid-plane (the boundary between the two middle cells). */
  readonly planeZ: number;

  /** 1 per column (`z * sizeX + x`) a generated structure is in; spawns avoid them. Not saved in maps. */
  structureColumns: Uint8Array | null = null;

  /** Blocks of Forts buildings: a blast reaches them as if they were dirt, and their sand doesn't fall. */
  isBuilding: ((x: number, y: number, z: number) => boolean) | null = null;

  /** When set, collects the index of every block that turns to air, for the falling sand. */
  emptied: number[] | null = null;

  private readonly data: Uint8Array;
  private readonly dirtyChunks: Uint8Array;
  private deltaMap: Map<number, number> | null = null;

  constructor(
    sizeX: number = GRID_X,
    sizeY: number = GRID_Y,
    sizeZ: number = GRID_Z,
    options: { strip?: boolean } = {},
  ) {
    this.strip = options.strip === true;
    this.planeZ = sizeZ / 2;
    this.sizeX = sizeX;
    this.sizeY = sizeY;
    this.sizeZ = sizeZ;
    this.chunksX = Math.ceil(sizeX / CHUNK_SIZE);
    this.chunksZ = Math.ceil(sizeZ / CHUNK_SIZE);
    this.data = new Uint8Array(sizeX * sizeY * sizeZ);
    this.dirtyChunks = new Uint8Array(this.chunksX * this.chunksZ);
  }

  private index(x: number, y: number, z: number): number {
    return (y * this.sizeZ + z) * this.sizeX + x;
  }

  private inHorizontalBounds(x: number, z: number): boolean {
    return x >= 0 && x < this.sizeX && z >= 0 && z < this.sizeZ;
  }

  private markVoxelBorderDirty(ix: number, iz: number): void {
    const cx = Math.floor(ix / this.chunkSize);
    const cz = Math.floor(iz / this.chunkSize);
    this.markChunkDirty(cx, cz);

    const lx = ix % this.chunkSize;
    const lz = iz % this.chunkSize;
    if (lx === 0) this.markChunkDirty(cx - 1, cz);
    if (lx === this.chunkSize - 1) this.markChunkDirty(cx + 1, cz);
    if (lz === 0) this.markChunkDirty(cx, cz - 1);
    if (lz === this.chunkSize - 1) this.markChunkDirty(cx, cz + 1);
  }

  /**
   * Returns the material at `(x, y, z)`.
   * `y < 0` returns `BEDROCK`; `y >= sizeY` or out-of-bounds `x/z` returns `AIR`.
   */
  get(x: number, y: number, z: number): VoxelMaterial {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);

    if (iy < 0) return VoxelMaterial.BEDROCK;
    if (iy >= this.sizeY || !this.inHorizontalBounds(ix, iz)) {
      return VoxelMaterial.AIR;
    }

    return this.data[this.index(ix, iy, iz)] as VoxelMaterial;
  }

  private writeVoxel(idx: number, mat: VoxelMaterial): void {
    if (this.data[idx] === mat) return;
    this.data[idx] = mat;
    if (mat === VoxelMaterial.AIR) this.emptied?.push(idx);
    if (this.deltaMap !== null) {
      this.deltaMap.set(idx, mat);
    }
  }

  /** Enables sparse voxel delta recording for networked terrain synchronization. */
  enableDeltaTracking(): void {
    if (this.deltaMap === null) {
      this.deltaMap = new Map<number, number>();
    }
  }

  /** Returns flat `[idx0, mat0, ...]` deltas recorded since last drain and clears the buffer. */
  drainVoxelDeltas(): number[] {
    if (this.deltaMap === null || this.deltaMap.size === 0) {
      return [];
    }
    const deltas: number[] = [];
    for (const [idx, mat] of this.deltaMap) {
      deltas.push(idx, mat);
    }
    this.deltaMap.clear();
    return deltas;
  }

  /** Applies flat `[idx0, mat0, ...]` terrain deltas and marks owning + border chunks dirty. */
  applyVoxelDeltas(deltas: readonly number[]): void {
    for (let i = 0; i + 1 < deltas.length; i += 2) {
      const idx = deltas[i];
      const mat = deltas[i + 1];
      if (
        !Number.isInteger(idx) ||
        idx < 0 ||
        idx >= this.data.length ||
        !Number.isInteger(mat) ||
        mat < 0 ||
        mat > 255
      ) {
        continue;
      }
      this.data[idx] = mat;
      const ix = idx % this.sizeX;
      const iz = ((idx - ix) / this.sizeX) % this.sizeZ;
      this.markVoxelBorderDirty(ix, iz);
    }
  }

  /**
   * Sets the material at `(x, y, z)`, ignoring out-of-bounds coordinates.
   * Marks the owning chunk and any adjacent border chunks dirty.
   */
  set(x: number, y: number, z: number, mat: VoxelMaterial): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);

    if (iy < 0 || iy >= this.sizeY || !this.inHorizontalBounds(ix, iz)) {
      return;
    }

    if (this.strip) {
      for (let z = 0; z < this.sizeZ; z++) {
        this.writeVoxel(this.index(ix, iy, z), mat);
        this.markVoxelBorderDirty(ix, z);
      }
      return;
    }
    this.writeVoxel(this.index(ix, iy, iz), mat);
    this.markVoxelBorderDirty(ix, iz);
  }

  /** Returns true when `(x, y, z)` contains a non-air voxel. */
  isSolid(x: number, y: number, z: number): boolean {
    return this.get(x, y, z) !== VoxelMaterial.AIR;
  }

  /** Highest solid y at or below `floor(y)` with air directly above it, or -1 if none. */
  floorBelow(x: number, y: number, z: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    for (let iy = Math.min(Math.floor(y), this.sizeY - 1); iy >= 0; iy--) {
      if (this.isSolid(ix, iy, iz) && !this.isSolid(ix, iy + 1, iz)) return iy;
    }
    return -1;
  }

  /**
   * The ground for something at height `y`: the floor below it, seeing past anything overhead;
   * when `y` is inside solid (a wall), the top of that run.
   */
  groundAt(x: number, y: number, z: number): number {
    if (!this.isSolid(x, y, z)) return this.floorBelow(x, y, z);
    let top = Math.floor(y);
    while (this.isSolid(x, top + 1, z)) top++;
    return top;
  }

  /** An inside map: a side view map with rock along its whole top row, so nothing can come from the sky. */
  get roofed(): boolean {
    if (!this.strip) return false;
    for (let x = 0; x < this.sizeX; x++) if (!this.isSolid(x, this.sizeY - 1, this.planeZ)) return false;
    return true;
  }

  /**
   * Returns the highest solid `y` in `0..sizeY-1` for column `(x, z)`, or `-1` if empty. On a side view map
   * rock that reaches the top of the board is a roof: this is then the highest floor under it, if there is one.
   */
  getSurfaceY(x: number, z: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    if (!this.inHorizontalBounds(ix, iz)) {
      return -1;
    }

    const highest = this.sizeY - 1;
    let y = highest;
    if (this.strip) while (y >= 0 && this.data[this.index(ix, y, iz)] !== VoxelMaterial.AIR) y--;
    for (; y >= 0; y--) {
      if (this.data[this.index(ix, y, iz)] !== VoxelMaterial.AIR) {
        return y;
      }
    }
    return this.strip && this.isSolid(ix, highest, iz) ? highest : -1;
  }

  private countSolidNeighbors(x: number, y: number, z: number): number {
    let count = 0;
    if (this.isSolid(x - 1, y, z)) count++;
    if (this.isSolid(x + 1, y, z)) count++;
    if (this.isSolid(x, y - 1, z)) count++;
    if (this.isSolid(x, y + 1, z)) count++;
    if (!this.strip) {
      if (this.isSolid(x, y, z - 1)) count++;
      if (this.isSolid(x, y, z + 1)) count++;
    }
    return count;
  }

  /**
   * Carves a spherical crater around `center`: `radius` in plain blocks, `BLAST_REACH` times that in the
   * others (everywhere `radius` when `breaksAsUsual`, or in a building). Chars a 1.15 rim outside it,
   * prunes isolated 1–2 voxel fragments over 2 passes, and marks affected chunks dirty
   * with `+1` voxel border padding around the charred rim.
   * When `isProtectedVoxel` returns `true` for `(x, y, z)`, that voxel is skipped from
   * carving, charring, and speck-pruning.
   */
  carveCrater(
    center: Vec3,
    radius: number,
    isProtectedVoxel?: (x: number, y: number, z: number) => boolean,
    breaksAsUsual = false,
  ): { carvedCount: number; rubble: Vec3[] } {
    const widest = breaksAsUsual ? radius : radius * WIDEST_REACH;
    const minX = Math.max(0, Math.floor(center.x - widest - 2));
    const maxX = Math.min(this.sizeX - 1, Math.ceil(center.x + widest + 2));
    const minY = Math.max(1, Math.floor(center.y - widest - 2));
    const maxY = Math.min(this.sizeY - 1, Math.ceil(center.y + widest + 2));
    const minZ = this.strip ? 0 : Math.max(0, Math.floor(center.z - widest - 2));
    const maxZ = this.strip ? this.sizeZ - 1 : Math.min(this.sizeZ - 1, Math.ceil(center.z + widest + 2));

    let carvedCount = 0;
    const carvedPositions: Vec3[] = [];

    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const idx = this.index(x, y, z);
          const mat = this.data[idx] as VoxelMaterial;
          if (mat === VoxelMaterial.AIR || mat === VoxelMaterial.BEDROCK) {
            continue;
          }
          if (isProtectedVoxel && isProtectedVoxel(x, y, z)) {
            continue;
          }

          const dx = x + 0.5 - center.x;
          const dy = y + 0.5 - center.y;
          const dz = z + 0.5 - center.z;
          const d = this.strip ? Math.hypot(dx, dy) : Math.hypot(dx, dy, dz);

          const reach = breaksAsUsual || this.isBuilding?.(x, y, z) ? radius : radius * (BLAST_REACH[mat] ?? 1);
          if (d <= reach) {
            this.writeVoxel(idx, VoxelMaterial.AIR);
            carvedCount++;
            carvedPositions.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });
          } else if (d <= reach + 1.15 && mat !== VoxelMaterial.STEEL && mat !== VoxelMaterial.SAND) {
            this.writeVoxel(idx, VoxelMaterial.CHARRED);
          }
        }
      }
    }

    const rubble: Vec3[] = [];
    if (carvedPositions.length <= MAX_CARVE_RUBBLE) {
      rubble.push(...carvedPositions);
    } else {
      const step = carvedPositions.length / MAX_CARVE_RUBBLE;
      for (let i = 0; i < MAX_CARVE_RUBBLE; i++) {
        rubble.push(carvedPositions[Math.floor(i * step)]);
      }
    }

    // Prune isolated 1–2 voxel specks in 2 synchronous passes
    const pruneMinX = Math.max(0, Math.floor(center.x - widest - 3));
    const pruneMaxX = Math.min(this.sizeX - 1, Math.ceil(center.x + widest + 3));
    const pruneMinY = Math.max(1, Math.floor(center.y - widest - 3));
    const pruneMaxY = Math.min(this.sizeY - 1, Math.ceil(center.y + widest + 3));
    const pruneMinZ = this.strip ? 0 : Math.max(0, Math.floor(center.z - widest - 3));
    const pruneMaxZ = this.strip
      ? this.sizeZ - 1
      : Math.min(this.sizeZ - 1, Math.ceil(center.z + widest + 3));

    for (let pass = 0; pass < SPECK_PRUNE_PASSES; pass++) {
      const toPrune: Array<{ x: number; y: number; z: number; idx: number }> = [];

      for (let y = pruneMinY; y <= pruneMaxY; y++) {
        for (let z = pruneMinZ; z <= pruneMaxZ; z++) {
          for (let x = pruneMinX; x <= pruneMaxX; x++) {
            const idx = this.index(x, y, z);
            const mat = this.data[idx] as VoxelMaterial;
            if (
              mat === VoxelMaterial.AIR ||
              mat === VoxelMaterial.BEDROCK ||
              mat === VoxelMaterial.STEEL
            ) {
              continue;
            }
            if (isProtectedVoxel && isProtectedVoxel(x, y, z)) {
              continue;
            }
            if (this.countSolidNeighbors(x, y, z) <= 1) {
              toPrune.push({ x, y, z, idx });
            }
          }
        }
      }

      if (toPrune.length === 0) break;

      for (const voxel of toPrune) {
        this.writeVoxel(voxel.idx, VoxelMaterial.AIR);
        this.markVoxelBorderDirty(voxel.x, voxel.z);
        carvedCount++;
        rubble.push({ x: voxel.x + 0.5, y: voxel.y + 0.5, z: voxel.z + 0.5 });
      }
    }

    // Dirty chunk invalidation padded by +1 voxel around the (radius + 1) charred rim
    const minChunkX = Math.max(0, Math.floor(minX / this.chunkSize));
    const maxChunkX = Math.min(this.chunksX - 1, Math.floor(maxX / this.chunkSize));
    const minChunkZ = Math.max(0, Math.floor(minZ / this.chunkSize));
    const maxChunkZ = Math.min(this.chunksZ - 1, Math.floor(maxZ / this.chunkSize));

    for (let cz = minChunkZ; cz <= maxChunkZ; cz++) {
      for (let cx = minChunkX; cx <= maxChunkX; cx++) {
        this.markChunkDirty(cx, cz);
      }
    }

    return { carvedCount, rubble };
  }

  /** Marks chunk `(cx, cz)` dirty if within grid chunk bounds. */
  markChunkDirty(cx: number, cz: number): void {
    if (cx < 0 || cx >= this.chunksX || cz < 0 || cz >= this.chunksZ) return;
    this.dirtyChunks[cz * this.chunksX + cx] = 1;
  }

  /** Marks all chunks dirty. */
  markAllDirty(): void {
    this.dirtyChunks.fill(1);
  }

  /** Returns all currently dirty chunk coordinates and clears their dirty flags. */
  drainDirtyChunks(): Array<{ cx: number; cz: number }> {
    const dirty: Array<{ cx: number; cz: number }> = [];
    for (let cz = 0; cz < this.chunksZ; cz++) {
      for (let cx = 0; cx < this.chunksX; cx++) {
        const idx = cz * this.chunksX + cx;
        if (this.dirtyChunks[idx] !== 0) {
          this.dirtyChunks[idx] = 0;
          dirty.push({ cx, cz });
        }
      }
    }
    return dirty;
  }

  /** Exposes the underlying flat `Uint8Array` voxel buffer. */
  rawData(): Uint8Array {
    return this.data;
  }

  /** Resets all voxels to `AIR` and marks all chunks dirty. */
  clear(): void {
    this.data.fill(VoxelMaterial.AIR);
    this.structureColumns = null;
    this.markAllDirty();
  }

  /** Returns an isolated deep copy of this grid with all chunks marked dirty. */
  clone(): VoxelGrid {
    const copy = new VoxelGrid(this.sizeX, this.sizeY, this.sizeZ, { strip: this.strip });
    copy.data.set(this.data);
    copy.structureColumns = this.structureColumns?.slice() ?? null;
    copy.markAllDirty();
    return copy;
  }
}

/**
 * Returns true if any solid voxel lies overhead within `[pos.y + 2 .. pos.y + 26]`.
 */
export function hasRoofOverhead(grid: VoxelGrid, pos: Vec3): boolean {
  const ix = Math.floor(pos.x);
  const iz = Math.floor(pos.z);
  const startY = Math.max(0, Math.floor(pos.y + 2));
  const endY = Math.min(grid.sizeY - 1, Math.floor(pos.y + 26));
  for (let y = startY; y <= endY; y++) {
    if (grid.isSolid(ix, y, iz)) {
      return true;
    }
  }
  return false;
}
