import {
  BiomeId,
  CountryMapConfig,
  CustomSpawnPin,
  DEFAULT_ISLAND_PRESET,
  getMapSizePreset,
  IslandPreset,
  MapSizeId,
  Vec3,
  VoxelMaterial,
} from '../game/Types';
import { resolveCountryMap } from '../voxel/CountryShapes';
import { generateIsland } from '../voxel/IslandGenerator';
import { VoxelGrid } from '../voxel/VoxelGrid';
import {
  CUSTOM_WATER_MAX,
  CUSTOM_WATER_MIN,
  CustomMapData,
  MAX_CUSTOM_SPAWNS,
  serializeCustomMap,
} from './CustomMapFormat';
import { EditorHistory, HistoryApplyResult } from './EditorHistory';
import {
  applyBrushDab,
  BrushShape,
  EditorToolId,
  TunnelMode,
} from './VoxelBrush';

export type SpawnPinStatus = 'valid' | 'submerged' | 'blocked' | 'out_of_bounds';
export type EditorStarterId = 'flat' | 'ocean' | 'procedural';

export interface EditorSessionOptions {
  mapSize?: MapSizeId;
  biome?: BiomeId;
  starter?: EditorStarterId;
  preset?: IslandPreset;
  countryMap?: CountryMapConfig;
  seed?: string;
  name?: string;
  mapId?: string | null;
  waterLevel?: number;
  spawns?: CustomSpawnPin[];
  grid?: VoxelGrid;
}

export interface SpawnToggleResult {
  action: 'placed' | 'removed' | 'rejected';
  reason?: string;
  pin?: CustomSpawnPin;
}

const SPAWN_TOGGLE_RADIUS = 1.8;
const SPAWN_MIN_SPACING = 2.5;
const PLAYABLE_LAND_MIN_SPACING = 2.5;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fillBlankOcean(grid: VoxelGrid): void {
  const data = grid.rawData();
  data.fill(VoxelMaterial.AIR);
  const layerSize = grid.sizeX * grid.sizeZ;
  data.fill(VoxelMaterial.BEDROCK, 0, layerSize);
  if (grid.sizeY > 1) {
    data.fill(VoxelMaterial.SAND, layerSize, layerSize * 2);
  }
  grid.markAllDirty();
}

function pickFlatIslandMaterial(
  biome: BiomeId,
  y: number,
  topY: number,
  waterLevel: number,
): VoxelMaterial {
  if (y === 0) return VoxelMaterial.BEDROCK;
  const depth = topY - y;

  if (topY <= waterLevel + 2) {
    if (biome === 'alpine') return VoxelMaterial.ROCK;
    if (biome === 'volcanic') return depth === 0 ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK;
    return depth <= 2 ? VoxelMaterial.SAND : VoxelMaterial.ROCK;
  }

  switch (biome) {
    case 'temperate':
      if (depth === 0) return VoxelMaterial.GRASS;
      return depth <= 3 ? VoxelMaterial.DIRT : VoxelMaterial.ROCK;
    case 'alpine':
      if (depth === 0) return VoxelMaterial.SNOW;
      return depth <= 3 ? VoxelMaterial.DIRT : VoxelMaterial.ROCK;
    case 'desert':
      if (depth <= 2) return VoxelMaterial.SAND;
      return depth <= 5 ? VoxelMaterial.DIRT : VoxelMaterial.ROCK;
    case 'volcanic':
      if (depth === 0) return VoxelMaterial.CHARRED;
      return depth <= 2 ? VoxelMaterial.DIRT : VoxelMaterial.ROCK;
  }
}

function fillFlatIsland(grid: VoxelGrid, biome: BiomeId, waterLevel: number): void {
  const sizeX = grid.sizeX;
  const sizeY = grid.sizeY;
  const sizeZ = grid.sizeZ;
  const data = grid.rawData();
  data.fill(VoxelMaterial.AIR);

  const cx = sizeX * 0.5;
  const cz = sizeZ * 0.5;
  const minDim = Math.min(sizeX, sizeZ);
  const plateauRadius = minDim * 0.31;
  const outerRadius = minDim * 0.39;
  const seabedY = 1;
  const plateauTopY = clamp(
    Math.max(Math.floor(waterLevel) + 6, 12),
    Math.floor(waterLevel) + 3,
    sizeY - 10,
  );
  const layerSize = sizeX * sizeZ;

  for (let z = 0; z < sizeZ; z++) {
    const dz = z + 0.5 - cz;
    const rowOffset = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const dx = x + 0.5 - cx;
      const dist = Math.hypot(dx, dz);
      const t = 1 - smoothstep(plateauRadius, outerRadius, dist);
      const topY = Math.round(seabedY + (plateauTopY - seabedY) * t);
      const colBase = rowOffset + x;

      data[colBase] = VoxelMaterial.BEDROCK;
      for (let y = 1; y <= topY; y++) {
        data[y * layerSize + colBase] = pickFlatIslandMaterial(biome, y, topY, waterLevel);
      }
    }
  }

  grid.markAllDirty();
}

function computeNextSpawnSeq(spawns: readonly CustomSpawnPin[]): number {
  let maxId = 0;
  for (let i = 0; i < spawns.length; i++) {
    const match = /^spawn_(\d+)$/.exec(spawns[i].id);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (parsed > maxId) maxId = parsed;
    }
  }
  return maxId + 1;
}

/** Seconds between Raise steps while the button is held. */
export const RAISE_STEP_SECONDS = 0.125;

/**
 * Pure-TypeScript authoring session coordinating voxel sculpting brushes, drag spacing,
 * sparse/RLE undo-redo history, starter templates, center-copy resizing, and Spawn Pin rules.
 */
export class EditorSession {
  grid: VoxelGrid;
  mapId: string | null;
  name: string;
  mapSize: MapSizeId;
  biome: BiomeId;
  waterLevel: number;
  spawns: CustomSpawnPin[];
  history: EditorHistory;

  tool: EditorToolId = 'add';
  shape: BrushShape = 'sphere';
  material: VoxelMaterial = VoxelMaterial.GRASS;
  radius = 3;
  autoGrass = true;
  tunnelMode: TunnelMode = 'level';
  spawnTeamIndex: number | null = null;
  /** Number of edits made (each `dirty = true`); lets an async save tell if edits landed meanwhile. */
  editCount = 0;
  private dirtyFlag = false;
  get dirty(): boolean {
    return this.dirtyFlag;
  }
  set dirty(v: boolean) {
    this.dirtyFlag = v;
    if (v) this.editCount++;
  }

  private strokeActive = false;
  private readonly strokeDeltas = new Map<number, number>();
  private lastDabCenter: Vec3 | null = null;
  private strokeFlattenY: number | undefined = undefined;
  private spawnSeq = 1;

  constructor(options?: EditorSessionOptions) {
    this.mapSize = options?.mapSize ?? 'small';
    const preset = getMapSizePreset(this.mapSize);
    this.biome = options?.biome ?? 'temperate';
    this.waterLevel =
      options?.waterLevel !== undefined && Number.isFinite(options.waterLevel)
        ? clamp(options.waterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
        : preset.initialWaterLevel;
    this.name = options?.name ?? 'Untitled Island';
    this.mapId = options?.mapId ?? null;
    this.spawns = options?.spawns ? options.spawns.map((pin) => ({ ...pin })) : [];
    this.spawnSeq = computeNextSpawnSeq(this.spawns);
    this.history = new EditorHistory();

    if (options?.grid) {
      this.grid = options.grid;
    } else {
      this.grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ);
      const starter = options?.starter ?? 'flat';
      if (starter === 'ocean') {
        fillBlankOcean(this.grid);
      } else if (starter === 'procedural') {
        const seed = options?.seed ?? 'editor-island';
        const islandPreset = options?.preset ?? DEFAULT_ISLAND_PRESET;
        generateIsland(this.grid, {
          seed,
          preset: islandPreset,
          biome: this.biome,
          waterLevel: this.waterLevel,
          countryMap:
            islandPreset === 'country'
              ? resolveCountryMap(options?.countryMap, [], seed)
              : undefined,
        });
      } else {
        fillFlatIsland(this.grid, this.biome, this.waterLevel);
      }
    }
  }

  private strokeStartGrid: VoxelGrid | null = null;
  private raiseClock = 0;

  /** Grid as it was at `beginStroke` during an open stroke; otherwise the live grid. */
  get aimGrid(): VoxelGrid {
    return this.strokeActive && this.strokeStartGrid ? this.strokeStartGrid : this.grid;
  }

  /** Where a dab lands for a raycast hit (Add/Carve offsets, Raise on the column top). */
  brushCenter(point: Vec3, normal: Vec3): Vec3 {
    const r = this.radius;
    if (this.tool === 'add') {
      return {
        x: point.x + normal.x * 0.45 * r,
        y: point.y + normal.y * 0.45 * r,
        z: point.z + normal.z * 0.45 * r,
      };
    }
    if (this.tool === 'carve') {
      return {
        x: point.x - normal.x * 0.35 * r,
        y: point.y - normal.y * 0.35 * r,
        z: point.z - normal.z * 0.35 * r,
      };
    }
    if (this.tool === 'raise') {
      return { x: point.x, y: this.grid.getSurfaceY(point.x, point.z) + 1, z: point.z };
    }
    return point;
  }

  /** Starts a new brush stroke delta accumulator, optionally locking a `flatten` target Y. */
  beginStroke(flattenY?: number): void {
    // ponytail: one reused copy per session (≤5.2 MB on Large)
    const g = this.grid;
    const s0 = this.strokeStartGrid;
    if (s0 && s0.sizeX === g.sizeX && s0.sizeY === g.sizeY && s0.sizeZ === g.sizeZ) {
      s0.rawData().set(g.rawData());
    } else {
      this.strokeStartGrid = g.clone();
    }
    this.strokeActive = true;
    this.strokeDeltas.clear();
    this.lastDabCenter = null;
    this.strokeFlattenY = flattenY;
    this.raiseClock = 0;
  }

  /**
   * Held Raise: one dab per `RAISE_STEP_SECONDS` of (clamped) elapsed time, so the rate is
   * frame-rate independent. Returns 0 unless a Raise stroke is open.
   */
  holdRaise(dt: number, center: Vec3, normal: Vec3, cameraDir: Vec3): number {
    if (!this.strokeActive || this.tool !== 'raise') return 0;
    this.raiseClock += Math.min(dt, 0.25);
    let changed = 0;
    while (this.raiseClock >= RAISE_STEP_SECONDS) {
      this.raiseClock -= RAISE_STEP_SECONDS;
      changed += this.applyDab(center, normal, cameraDir, false);
    }
    return changed;
  }

  /**
   * Applies a brush dab at `hitPoint`. Enforces `add` drag spacing (`Math.max(1.0, radius * 0.55)`)
   * on non-initial drag dabs so dragging along a surface never stacks stalagmites toward the camera.
   */
  applyDab(
    hitPoint: Vec3,
    hitNormal: Vec3,
    cameraDir: Vec3,
    isInitialClick: boolean,
  ): number {
    if (this.tool === 'spawn') {
      return 0;
    }

    if (!this.strokeActive) {
      this.beginStroke();
    }

    if (this.radius <= 0 && (this.tool === 'add' || this.tool === 'carve')) {
      if (this.tool === 'add') {
        const gx = Math.floor(hitPoint.x + hitNormal.x * 0.5);
        const gy = Math.floor(hitPoint.y + hitNormal.y * 0.5);
        const gz = Math.floor(hitPoint.z + hitNormal.z * 0.5);
        return this.placeSingleVoxel(gx, gy, gz) ? 1 : 0;
      }
      const gx = Math.floor(hitPoint.x - hitNormal.x * 0.5);
      const gy = Math.floor(hitPoint.y - hitNormal.y * 0.5);
      const gz = Math.floor(hitPoint.z - hitNormal.z * 0.5);
      return this.breakSingleVoxel(gx, gy, gz) ? 1 : 0;
    }

    if (this.tool === 'add' && !isInitialClick && this.lastDabCenter !== null) {
      const minSpacing = Math.max(1.0, this.radius * 0.55);
      const dist = Math.hypot(
        hitPoint.x - this.lastDabCenter.x,
        hitPoint.y - this.lastDabCenter.y,
        hitPoint.z - this.lastDabCenter.z,
      );
      if (dist < minSpacing) {
        return 0;
      }
    }

    if (this.tool === 'flatten' && this.strokeFlattenY === undefined) {
      this.strokeFlattenY = Math.floor(hitPoint.y - hitNormal.y * 0.5);
    }

    const changed = applyBrushDab(
      this.grid,
      {
        tool: this.tool,
        shape: this.shape,
        material: this.material,
        radius: Math.max(1, this.radius),
        center: hitPoint,
        hitNormal,
        cameraDir,
        autoGrass: this.autoGrass,
        tunnelMode: this.tunnelMode,
        flattenTargetY: this.strokeFlattenY,
      },
      (idx, before, after) => this.recordStrokeDelta(idx, before, after),
    );

    if (changed > 0 || isInitialClick) {
      this.lastDabCenter = { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z };
    }

    return changed;
  }

  private recordStrokeDelta(idx: number, before: VoxelMaterial, after: VoxelMaterial): void {
    const existing = this.strokeDeltas.get(idx);
    if (existing === undefined) {
      if (before !== after) {
        this.strokeDeltas.set(idx, ((before & 0x0f) << 4) | (after & 0x0f));
      }
    } else {
      const origBefore = (existing >> 4) & 0x0f;
      if (origBefore === after) {
        this.strokeDeltas.delete(idx);
      } else {
        this.strokeDeltas.set(idx, (origBefore << 4) | (after & 0x0f));
      }
    }
  }

  isEditableVoxelCoord(x: number, y: number, z: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    const gz = Math.floor(z);
    return (
      gx >= 1 &&
      gx <= this.grid.sizeX - 2 &&
      gy >= 1 &&
      gy <= this.grid.sizeY - 3 &&
      gz >= 1 &&
      gz <= this.grid.sizeZ - 2
    );
  }

  /**
   * Places a single 1×1 voxel at integer `(gx, gy, gz)` within editable interior bounds.
   * Guards against placing inside the camera eye (`< 0.85` voxels) and cleans buried GRASS -> DIRT
   * when Smart Auto-Grass is enabled.
   */
  placeSingleVoxel(gx: number, gy: number, gz: number, eyePos?: Vec3): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = Math.floor(gz);
    if (!this.isEditableVoxelCoord(ix, iy, iz)) {
      return false;
    }

    if (eyePos) {
      const dist = Math.hypot(ix + 0.5 - eyePos.x, iy + 0.5 - eyePos.y, iz + 0.5 - eyePos.z);
      if (dist < 0.85) {
        return false;
      }
    }

    if (!this.strokeActive) {
      this.beginStroke();
    }

    const before = this.grid.get(ix, iy, iz);
    if (before === VoxelMaterial.BEDROCK) {
      return false;
    }

    let nextMat = this.material;
    if (nextMat === VoxelMaterial.AIR || nextMat === VoxelMaterial.BEDROCK) {
      nextMat = VoxelMaterial.GRASS;
    }
    if (this.autoGrass && nextMat === VoxelMaterial.GRASS && this.grid.isSolid(ix, iy + 1, iz)) {
      nextMat = VoxelMaterial.DIRT;
    }

    let changed = false;
    if (before !== nextMat) {
      this.grid.set(ix, iy, iz, nextMat);
      const idx = (iy * this.grid.sizeZ + iz) * this.grid.sizeX + ix;
      this.recordStrokeDelta(idx, before, nextMat);
      changed = true;
    }

    // Smart Auto-Grass: turn newly buried GRASS directly beneath into DIRT
    if (this.autoGrass && iy > 1 && this.grid.get(ix, iy - 1, iz) === VoxelMaterial.GRASS) {
      this.grid.set(ix, iy - 1, iz, VoxelMaterial.DIRT);
      const belowIdx = ((iy - 1) * this.grid.sizeZ + iz) * this.grid.sizeX + ix;
      this.recordStrokeDelta(belowIdx, VoxelMaterial.GRASS, VoxelMaterial.DIRT);
      changed = true;
    }

    return changed;
  }

  /**
   * Breaks a single 1×1 voxel at integer `(gx, gy, gz)`, protecting `y = 0` bedrock and outer border.
   */
  breakSingleVoxel(gx: number, gy: number, gz: number): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = Math.floor(gz);
    if (!this.isEditableVoxelCoord(ix, iy, iz)) {
      return false;
    }

    const before = this.grid.get(ix, iy, iz);
    if (before === VoxelMaterial.AIR || before === VoxelMaterial.BEDROCK) {
      return false;
    }

    if (!this.strokeActive) {
      this.beginStroke();
    }

    this.grid.set(ix, iy, iz, VoxelMaterial.AIR);
    const idx = (iy * this.grid.sizeZ + iz) * this.grid.sizeX + ix;
    this.recordStrokeDelta(idx, before, VoxelMaterial.AIR);
    return true;
  }

  /**
   * Minecraft Pick-Block eyedropper: samples the material at `(gx, gy, gz)` and selects it
   * if it is a paintable material (`GRASS..CHARRED`).
   */
  pickMaterialAt(gx: number, gy: number, gz: number): VoxelMaterial | null {
    const mat = this.grid.get(Math.floor(gx), Math.floor(gy), Math.floor(gz));
    if (mat >= VoxelMaterial.GRASS && mat <= VoxelMaterial.CHARRED) {
      this.material = mat;
      return mat;
    }
    return null;
  }

  /** Commits the accumulated stroke delta into `EditorHistory` as a single undoable step. */
  commitStroke(): number {
    if (!this.strokeActive) {
      return 0;
    }

    this.strokeActive = false;
    this.lastDabCenter = null;
    this.strokeFlattenY = undefined;

    const count = this.strokeDeltas.size;
    if (count === 0) {
      return 0;
    }

    const indices = new Uint32Array(count);
    const before = new Uint8Array(count);
    const after = new Uint8Array(count);
    let i = 0;

    for (const [idx, packed] of this.strokeDeltas) {
      indices[i] = idx;
      before[i] = (packed >> 4) & 0x0f;
      after[i] = packed & 0x0f;
      i++;
    }

    this.strokeDeltas.clear();
    this.history.pushVoxels(indices, before, after);
    this.dirty = true;
    return count;
  }

  /** Finds the nearest Spawn Pin within `<= maxDist` voxels (3D Euclidean distance), or `null`. */
  findNearestSpawn(point: Vec3, maxDist: number): CustomSpawnPin | null {
    let best: CustomSpawnPin | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < this.spawns.length; i++) {
      const pin = this.spawns[i];
      const d = Math.hypot(pin.x - point.x, pin.y - point.y, pin.z - point.z);
      if (d <= bestDist) {
        bestDist = d;
        best = pin;
      }
    }

    return best;
  }

  /**
   * Validates a Spawn Pin against current map bounds, water level, solid footing,
   * and 3-voxel clear `AIR` headroom (matching `MatchEngine.validateCustomSpawnPin`).
   */
  validateSpawnPin(pin: CustomSpawnPin): SpawnPinStatus {
    if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y) || !Number.isFinite(pin.z)) {
      return 'out_of_bounds';
    }

    const gx = Math.floor(pin.x);
    const gy = Math.round(pin.y);
    const gz = Math.floor(pin.z);

    if (
      gx < 2 ||
      gx > this.grid.sizeX - 3 ||
      gz < 2 ||
      gz > this.grid.sizeZ - 3 ||
      gy < 1 ||
      gy + 3 >= this.grid.sizeY
    ) {
      return 'out_of_bounds';
    }

    if (gy < this.waterLevel + 0.5) {
      return 'submerged';
    }

    if (!this.grid.isSolid(gx, gy - 1, gz)) {
      return 'blocked';
    }

    for (let dy = 0; dy < 3; dy++) {
      if (this.grid.get(gx, gy + dy, gz) !== VoxelMaterial.AIR) {
        return 'blocked';
      }
    }

    return 'valid';
  }

  /**
   * Places a Spawn Pin on a valid dry top surface, or removes an existing pin within `<= 1.8` voxels.
   * Rejects placements within `< 2.5` voxels of another pin, above `MAX_CUSTOM_SPAWNS` (20),
   * on non-top faces (`hitNormal.y <= 0.5`), underwater, or without 3 clear `AIR` voxels of headroom.
   */
  placeOrToggleSpawn(hitPoint: Vec3, hitNormal: Vec3): SpawnToggleResult {
    const existing = this.findNearestSpawn(hitPoint, SPAWN_TOGGLE_RADIUS);
    if (existing !== null) {
      const before = this.spawns.map((pin) => ({ ...pin }));
      this.spawns = this.spawns.filter((pin) => pin.id !== existing.id);
      this.history.pushSpawns(before, this.spawns);
      this.dirty = true;
      return { action: 'removed', pin: existing };
    }

    if (this.hasPinCloserThan(hitPoint, SPAWN_MIN_SPACING)) {
      return {
        action: 'rejected',
        reason: 'Too close to another spawn pin (minimum 2.5 voxels).',
      };
    }

    if (this.spawns.length >= MAX_CUSTOM_SPAWNS) {
      return {
        action: 'rejected',
        reason: `Maximum ${MAX_CUSTOM_SPAWNS} spawn pins reached.`,
      };
    }

    if (hitNormal.y <= 0.5) {
      return {
        action: 'rejected',
        reason: 'Spawn pins must be placed on a top surface.',
      };
    }

    const gx = Math.floor(hitPoint.x);
    const gy = Math.round(hitPoint.y);
    const gz = Math.floor(hitPoint.z);
    const candidate: CustomSpawnPin = {
      id: `spawn_${this.spawnSeq}`,
      x: gx + 0.5,
      y: gy,
      z: gz + 0.5,
      teamIndex: this.spawnTeamIndex,
    };

    if (this.hasPinCloserThan(candidate, SPAWN_MIN_SPACING)) {
      return {
        action: 'rejected',
        reason: 'Too close to another spawn pin (minimum 2.5 voxels).',
      };
    }

    const status = this.validateSpawnPin(candidate);
    if (status === 'out_of_bounds') {
      return { action: 'rejected', reason: 'Spawn pin is outside playable map bounds.' };
    }
    if (status === 'submerged') {
      return { action: 'rejected', reason: 'Cannot place a spawn pin underwater.' };
    }
    if (status === 'blocked') {
      return {
        action: 'rejected',
        reason: 'Spawn pin requires solid footing and 3 clear air voxels of headroom.',
      };
    }

    this.spawnSeq++;
    const before = this.spawns.map((pin) => ({ ...pin }));
    this.spawns.push(candidate);
    this.history.pushSpawns(before, this.spawns);
    this.dirty = true;
    return { action: 'placed', pin: candidate };
  }

  /** Removes a Spawn Pin by ID and pushes an undoable spawn history entry. */
  removeSpawnById(id: string): boolean {
    const idx = this.spawns.findIndex((pin) => pin.id === id);
    if (idx === -1) return false;

    const before = this.spawns.map((pin) => ({ ...pin }));
    this.spawns.splice(idx, 1);
    this.history.pushSpawns(before, this.spawns);
    this.dirty = true;
    return true;
  }

  /** Counts how many placed Spawn Pins currently pass `validateSpawnPin(...) === 'valid'`. */
  getValidSpawnCount(): number {
    let valid = 0;
    for (let i = 0; i < this.spawns.length; i++) {
      if (this.validateSpawnPin(this.spawns[i]) === 'valid') {
        valid++;
      }
    }
    return valid;
  }

  /**
   * Returns true when the map can support at least `minSpawns` valid dry spawns
   * (either via valid placed Spawn Pins or spaced dry terrain columns with 3v headroom).
   */
  hasPlayableDryLand(minSpawns = 2): boolean {
    if (minSpawns <= 0) return true;
    if (this.getValidSpawnCount() >= minSpawns) {
      return true;
    }

    const margin = Math.max(8, Math.round(this.grid.sizeX * 0.065));
    const minX = Math.min(margin, this.grid.sizeX - 3);
    const maxX = Math.max(minX, this.grid.sizeX - 1 - margin);
    const minZ = Math.min(margin, this.grid.sizeZ - 3);
    const maxZ = Math.max(minZ, this.grid.sizeZ - 1 - margin);
    const minSurfaceY = this.waterLevel + 1;
    const maxSurfaceY = this.grid.sizeY - 8;
    const minDistSq = PLAYABLE_LAND_MIN_SPACING * PLAYABLE_LAND_MIN_SPACING;

    const found: Array<{ x: number; z: number }> = [];

    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const y = this.grid.getSurfaceY(x, z);
        if (y < minSurfaceY || y > maxSurfaceY || y < 1) continue;
        if (
          this.grid.get(x, y + 1, z) !== VoxelMaterial.AIR ||
          this.grid.get(x, y + 2, z) !== VoxelMaterial.AIR ||
          this.grid.get(x, y + 3, z) !== VoxelMaterial.AIR
        ) {
          continue;
        }

        let wellSpaced = true;
        for (let i = 0; i < found.length; i++) {
          const dx = x - found[i].x;
          const dz = z - found[i].z;
          if (dx * dx + dz * dz < minDistSq) {
            wellSpaced = false;
            break;
          }
        }
        if (!wellSpaced) continue;

        found.push({ x, z });
        if (found.length >= minSpawns) {
          return true;
        }
      }
    }

    return false;
  }

  /** Replaces the island with a procedural or country preset as an undoable RLE snapshot. */
  applyProceduralTemplate(
    preset: IslandPreset,
    biome: BiomeId,
    seed: string,
    countryMap?: CountryMapConfig,
  ): void {
    this.commitStroke();
    const before = EditorHistory.captureSnapshot(this);
    this.biome = biome;
    this.spawns = [];
    generateIsland(this.grid, {
      seed,
      preset,
      biome,
      waterLevel: this.waterLevel,
      countryMap: preset === 'country' ? resolveCountryMap(countryMap, [], seed) : undefined,
    });
    const after = EditorHistory.captureSnapshot(this);
    this.history.pushSnapshot(before, after);
    this.dirty = true;
  }

  /** Replaces the island with a flat playable plateau as an undoable RLE snapshot. */
  applyFlatIslandTemplate(): void {
    this.commitStroke();
    const before = EditorHistory.captureSnapshot(this);
    this.spawns = [];
    fillFlatIsland(this.grid, this.biome, this.waterLevel);
    const after = EditorHistory.captureSnapshot(this);
    this.history.pushSnapshot(before, after);
    this.dirty = true;
  }

  /** Clears the island to an underwater blank ocean as an undoable RLE snapshot. */
  applyBlankOceanTemplate(): void {
    this.commitStroke();
    const before = EditorHistory.captureSnapshot(this);
    this.spawns = [];
    fillBlankOcean(this.grid);
    const after = EditorHistory.captureSnapshot(this);
    this.history.pushSnapshot(before, after);
    this.dirty = true;
  }

  /** Updates the active biome palette without altering existing voxels. */
  setBiome(biome: BiomeId): void {
    if (this.biome === biome) return;
    this.biome = biome;
    this.dirty = true;
  }

  /** Live water level preview (clamped to `[2.0 .. 14.0]`) without pushing history. */
  setWaterLevelPreview(y: number): void {
    if (!Number.isFinite(y)) return;
    this.waterLevel = clamp(y, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX);
  }

  /** Commits a water level change into `EditorHistory` when `beforeY !== afterY`. */
  commitWaterLevel(beforeY: number, afterY: number): void {
    const clampedBefore = Number.isFinite(beforeY)
      ? clamp(beforeY, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
      : this.waterLevel;
    const clampedAfter = Number.isFinite(afterY)
      ? clamp(afterY, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
      : this.waterLevel;

    this.waterLevel = clampedAfter;
    if (clampedBefore !== clampedAfter) {
      this.history.pushWater(clampedBefore, clampedAfter);
      this.dirty = true;
    }
  }

  /**
   * Returns true if center-copying into `nextSize` would crop any solid terrain above `waterLevel`
   * outside the target editable interior (`nx ∈ [1 .. sizeX - 2]`, `nz ∈ [1 .. sizeZ - 2]`, `y <= sizeY - 3`).
   */
  wouldCropSolidTerrain(nextSize: MapSizeId): boolean {
    const nextPreset = getMapSizePreset(nextSize);
    const oldX = this.grid.sizeX;
    const oldY = this.grid.sizeY;
    const oldZ = this.grid.sizeZ;

    if (
      nextPreset.sizeX >= oldX &&
      nextPreset.sizeY >= oldY &&
      nextPreset.sizeZ >= oldZ
    ) {
      return false;
    }

    const offsetX = Math.floor((nextPreset.sizeX - oldX) / 2);
    const offsetZ = Math.floor((nextPreset.sizeZ - oldZ) / 2);
    const minCheckY = Math.max(2, Math.floor(this.waterLevel) + 1);
    const maxInteriorY = nextPreset.sizeY - 3;
    const maxInteriorX = nextPreset.sizeX - 2;
    const maxInteriorZ = nextPreset.sizeZ - 2;
    const data = this.grid.rawData();
    const layerSize = oldX * oldZ;

    for (let y = minCheckY; y < oldY; y++) {
      const yCropped = y > maxInteriorY;
      const yOffset = y * layerSize;
      for (let z = 0; z < oldZ; z++) {
        const nz = z + offsetZ;
        const zCropped = nz < 1 || nz > maxInteriorZ;
        const rowOffset = yOffset + z * oldX;
        for (let x = 0; x < oldX; x++) {
          if (!yCropped && !zCropped) {
            const nx = x + offsetX;
            if (nx >= 1 && nx <= maxInteriorX) continue;
          }
          if (data[rowOffset + x] !== VoxelMaterial.AIR) {
            return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Non-destructively resizes the grid to `nextSize` via center-copy of voxels
   * (restricting copied terrain strictly to the target editable interior so shrinking
   * never produces uncarvable edge or ceiling walls), translates Spawn Pins by the
   * center offset (dropping any out-of-bounds pins), and pushes one undoable snapshot step.
   */
  resizeMapSize(nextSize: MapSizeId): boolean {
    if (nextSize === this.mapSize) {
      return false;
    }

    this.commitStroke();
    const before = EditorHistory.captureSnapshot(this);
    const oldGrid = this.grid;
    const nextPreset = getMapSizePreset(nextSize);
    const newGrid = new VoxelGrid(nextPreset.sizeX, nextPreset.sizeY, nextPreset.sizeZ);
    fillBlankOcean(newGrid);

    const offsetX = Math.floor((nextPreset.sizeX - oldGrid.sizeX) / 2);
    const offsetZ = Math.floor((nextPreset.sizeZ - oldGrid.sizeZ) / 2);
    const copyY = Math.min(oldGrid.sizeY, nextPreset.sizeY - 2);
    const srcStartX = Math.max(0, 1 - offsetX);
    const srcEndX = Math.min(oldGrid.sizeX, nextPreset.sizeX - 1 - offsetX);
    const srcStartZ = Math.max(0, 1 - offsetZ);
    const srcEndZ = Math.min(oldGrid.sizeZ, nextPreset.sizeZ - 1 - offsetZ);
    const rowLen = srcEndX - srcStartX;

    if (rowLen > 0 && srcEndZ > srcStartZ && copyY > 1) {
      const srcData = oldGrid.rawData();
      const dstData = newGrid.rawData();
      const srcLayer = oldGrid.sizeX * oldGrid.sizeZ;
      const dstLayer = newGrid.sizeX * newGrid.sizeZ;
      const dstStartX = srcStartX + offsetX;

      for (let y = 1; y < copyY; y++) {
        const srcYOff = y * srcLayer;
        const dstYOff = y * dstLayer;
        for (let sz = srcStartZ; sz < srcEndZ; sz++) {
          const nz = sz + offsetZ;
          const srcIdx = srcYOff + sz * oldGrid.sizeX + srcStartX;
          const dstIdx = dstYOff + nz * newGrid.sizeX + dstStartX;
          dstData.set(srcData.subarray(srcIdx, srcIdx + rowLen), dstIdx);
        }
      }

      dstData.fill(VoxelMaterial.BEDROCK, 0, dstLayer);
    }

    newGrid.markAllDirty();

    const translatedSpawns: CustomSpawnPin[] = [];
    for (let i = 0; i < this.spawns.length; i++) {
      const pin = this.spawns[i];
      const nx = pin.x + offsetX;
      const nz = pin.z + offsetZ;
      const gx = Math.floor(nx);
      const gz = Math.floor(nz);
      const gy = Math.round(pin.y);
      if (
        gx >= 2 &&
        gx <= nextPreset.sizeX - 3 &&
        gz >= 2 &&
        gz <= nextPreset.sizeZ - 3 &&
        gy >= 1 &&
        gy + 3 < nextPreset.sizeY
      ) {
        translatedSpawns.push({ ...pin, x: nx, z: nz });
      }
    }

    this.grid = newGrid;
    this.mapSize = nextSize;
    this.spawns = translatedSpawns;
    this.history.pushSnapshot(before, EditorHistory.captureSnapshot(this));
    this.dirty = true;
    return true;
  }

  /** Undoes the most recent history entry and marks the session dirty when applied. */
  undo(): HistoryApplyResult {
    this.commitStroke();
    const result = this.history.undo(this);
    if (result.applied) {
      this.dirty = true;
    }
    return result;
  }

  /** Redoes the most recently undone history entry and marks the session dirty when applied. */
  redo(): HistoryApplyResult {
    this.commitStroke();
    const result = this.history.redo(this);
    if (result.applied) {
      this.dirty = true;
    }
    return result;
  }

  /** Serializes the current session and voxel grid into a `.cbmap` `CustomMapData` object. */
  toCustomMapData(idOverride?: string): CustomMapData {
    const id = idOverride ?? this.mapId ?? `custom_${Date.now().toString(36)}`;
    return serializeCustomMap({
      id,
      name: this.name,
      mapSize: this.mapSize,
      biome: this.biome,
      waterLevel: this.waterLevel,
      spawns: this.spawns,
      grid: this.grid,
    });
  }

  /** Creates a clean `EditorSession` hydrated from a parsed `CustomMapData` and `VoxelGrid`. */
  static fromCustomMap(map: CustomMapData, grid: VoxelGrid): EditorSession {
    return new EditorSession({
      mapId: map.id,
      name: map.name,
      mapSize: map.mapSize,
      biome: map.biome,
      waterLevel: map.waterLevel,
      spawns: map.spawns,
      grid,
    });
  }

  private hasPinCloserThan(point: Vec3, minDist: number): boolean {
    for (let i = 0; i < this.spawns.length; i++) {
      const pin = this.spawns[i];
      const d = Math.hypot(pin.x - point.x, pin.y - point.y, pin.z - point.z);
      if (d < minDist) {
        return true;
      }
    }
    return false;
  }
}
