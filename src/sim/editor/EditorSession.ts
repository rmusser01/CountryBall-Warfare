import {
  BiomeId,
  CountryMapConfig,
  CustomSpawnPin,
  DEFAULT_ISLAND_PRESET,
  FortSlotDef,
  FortTemplateId,
  getBoardPreset,
  IslandPreset,
  MapSizeId,
  TEAM_COLORS,
  StripStyleChoice,
  Vec3,
  VoxelMaterial,
} from '../game/Types';
import { measurePadSupport } from '../game/FortBlueprints';
import { createRng } from '../voxel/Prng';
import { resolveCountryMap } from '../voxel/CountryShapes';
import { generateFortArena } from '../voxel/FortMapGenerator';
import { generateIsland } from '../voxel/IslandGenerator';
import { findSpawnPoints } from '../voxel/SpawnValidator';
import { generateStrip, resolveStripStyle, sealShell } from '../voxel/StripGenerator';
import { STRIP_SEA_MARGIN } from '../voxel/StripPlane';
import { VoxelGrid } from '../voxel/VoxelGrid';
import {
  CUSTOM_WATER_MAX,
  CUSTOM_WATER_MIN,
  CustomMapData,
  MAX_CUSTOM_FORT_SLOTS,
  MAX_CUSTOM_SPAWNS,
  serializeCustomMap,
} from './CustomMapFormat';
import {
  captureObject,
  flattenShape,
  flipObject,
  MAX_OBJECT_SPAN,
  turnObject,
  type EditorObject,
  type ObjectShape,
} from './EditorObject';
import { EditorHistory, HistoryApplyResult } from './EditorHistory';
import {
  type FortValidationReport,
  getFortMaxBridgeSpan,
  mirrorSlotCoordsAcrossX,
  recomputeFortSlotNeighbors,
  swapMirroredTeamIndex,
  validateCustomFortSlots,
} from '../voxel/FortSlotGraph';
import { mirrorMarkers, mirrorVoxels, type MirrorKeep } from './MapMirror';
import {
  isHillTool,
  applyBrushDab,
  BrushShape,
  EditorToolId,
  TunnelMode,
} from './VoxelBrush';

export type SpawnPinStatus = 'valid' | 'submerged' | 'blocked' | 'out_of_bounds';
export type EditorStarterId = 'flat' | 'ocean' | 'procedural' | 'fort_template';

export interface EditorSessionOptions {
  mapSize?: MapSizeId;
  biome?: BiomeId;
  starter?: EditorStarterId;
  preset?: IslandPreset;
  fortTemplate?: FortTemplateId;
  fortTeamCount?: 2 | 3 | 4;
  countryMap?: CountryMapConfig;
  seed?: string;
  name?: string;
  mapId?: string | null;
  waterLevel?: number;
  spawns?: CustomSpawnPin[];
  fortSlots?: FortSlotDef[];
  grid?: VoxelGrid;
  /** Start as a side view map (a `grid` decides for itself). */
  view?: 'side';
}

/** Integer cells a box covers, both ends included. */
export interface BoxRange {
  min: Vec3;
  max: Vec3;
}

export interface SpawnToggleResult {
  action: 'placed' | 'removed' | 'rejected';
  reason?: string;
  pin?: CustomSpawnPin;
}

export type FortPlacementAction =
  | 'place'
  | 'remove'
  | 'link'
  | 'unlink'
  | 'select_source'
  | 'reject';

export interface FortPlacementPreview {
  valid: boolean;
  reason?: string;
  primary: FortSlotDef | null;
  mirrored: FortSlotDef | null;
  action: FortPlacementAction;
}

export interface FortEditResult {
  action: 'placed' | 'removed' | 'linked' | 'unlinked' | 'selected_source' | 'cancelled' | 'rejected';
  reason?: string;
  primary?: FortSlotDef | null;
  mirrored?: FortSlotDef | null;
}

const SPAWN_TOGGLE_RADIUS = 1.8;
const SPAWN_MIN_SPACING = 2.5;
const PLAYABLE_LAND_MIN_SPACING = 2.5;

const KEEP_EDGE_MARGIN = 6;
const SLOT_EDGE_MARGIN = 3;
const KEEP_MIN_SEPARATION = 11;
const SLOT_MIN_SEPARATION = 8;
const KEEP_TOGGLE_RADIUS = 4.5;
const SLOT_TOGGLE_RADIUS = 3.5;
const BRIDGE_SNAP_RADIUS = 4.5;
const BRIDGE_MIRROR_SNAP_RADIUS = 2.5;
const KEEP_MIRROR_SEAM_HALF = 6;
const SLOT_MIRROR_SEAM_HALF = 4.5;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Tools a side view map has no use for. */
export const HIDDEN_ON_STRIPS: ReadonlySet<EditorToolId> = new Set(['tunnel', 'fort_keep', 'fort_slot', 'fort_bridge']);

const presetFor = (strip: boolean, size: MapSizeId) => getBoardPreset(strip ? 'side' : undefined, size);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

const BUILDING_MATERIALS: ReadonlySet<VoxelMaterial> = new Set([
  VoxelMaterial.STEEL,
  VoxelMaterial.BRICK,
  VoxelMaterial.CONCRETE,
  VoxelMaterial.GLASS,
  VoxelMaterial.WOOD,
]);
const GROUND_COVER: ReadonlySet<VoxelMaterial> = new Set([VoxelMaterial.GRASS, VoxelMaterial.SAND, VoxelMaterial.SNOW]);

/**
 * Whether a block belongs to something placed on the map rather than to the ground.
 * ponytail: the map does not record what was placed, so this goes by material, and by rock standing
 * 4 or more high on grass, sand or snow (a fort wall; natural caps on sand are up to 3). Rock on bare
 * rock or dirt goes unnoticed; tag cells if it matters.
 */
function isBuilt(grid: VoxelGrid, x: number, y: number, z: number): boolean {
  const material = grid.get(x, y, z);
  if (material !== VoxelMaterial.ROCK) return BUILDING_MATERIALS.has(material);
  let below = y - 1;
  while (grid.get(x, below, z) === VoxelMaterial.ROCK) below--;
  if (!GROUND_COVER.has(grid.get(x, below, z))) return false;
  let top = y;
  while (grid.get(x, top + 1, z) === VoxelMaterial.ROCK) top++;
  return top - below >= 4;
}

function fillBlankOcean(grid: VoxelGrid): void {
  grid.structureColumns = null;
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

/** The strip's flat start: level ground with sea at both ends. */
function fillFlatStrip(grid: VoxelGrid, biome: BiomeId, waterLevel: number): void {
  fillBlankOcean(grid);
  const topY = Math.min(Math.floor(waterLevel) + 6, grid.sizeY - 10);
  for (let x = STRIP_SEA_MARGIN; x < grid.sizeX - STRIP_SEA_MARGIN; x++) {
    for (let y = 1; y <= topY; y++) grid.set(x, y, 0, pickFlatIslandMaterial(biome, y, topY, waterLevel));
  }
}

function fillFlatIsland(grid: VoxelGrid, biome: BiomeId, waterLevel: number): void {
  if (grid.strip) return fillFlatStrip(grid, biome, waterLevel);
  const sizeX = grid.sizeX;
  const sizeY = grid.sizeY;
  const sizeZ = grid.sizeZ;
  grid.structureColumns = null;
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

function cloneFortSlot(slot: FortSlotDef): FortSlotDef {
  const cloned: FortSlotDef = {
    id: slot.id,
    x: slot.x,
    y: slot.y,
    z: slot.z,
    ownerTeamIndex: slot.ownerTeamIndex,
    isKeep: slot.isKeep,
    neighbors: slot.neighbors.slice(),
  };
  if (slot.bridgeTargetSlotId !== undefined) {
    cloned.bridgeTargetSlotId = slot.bridgeTargetSlotId;
  }
  return cloned;
}

function cloneFortSlots(slots?: readonly FortSlotDef[]): FortSlotDef[] {
  return slots ? slots.map(cloneFortSlot) : [];
}

function computeNextFortSlotSeq(slots: readonly FortSlotDef[]): number {
  let maxId = 0;
  for (let i = 0; i < slots.length; i++) {
    const match = /(\d+)$/.exec(slots[i].id);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (parsed > maxId) maxId = parsed;
    }
  }
  return maxId + 1;
}

function buildSpawnsFromFortAnchors(teamSpawnAnchors: readonly (readonly Vec3[])[]): CustomSpawnPin[] {
  const teamCount = Math.max(1, teamSpawnAnchors.length);
  const perTeamLimit = Math.max(1, Math.min(5, Math.floor(MAX_CUSTOM_SPAWNS / teamCount)));
  const pins: CustomSpawnPin[] = [];
  let seq = 1;

  for (let t = 0; t < teamSpawnAnchors.length; t++) {
    const anchors = teamSpawnAnchors[t];
    const limit = Math.min(perTeamLimit, anchors.length);
    for (let i = 0; i < limit && pins.length < MAX_CUSTOM_SPAWNS; i++) {
      const pt = anchors[i];
      pins.push({
        id: `spawn_${seq++}`,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        teamIndex: t,
      });
    }
  }
  return pins;
}

/** Seconds between Raise steps while the button is held. */
export const RAISE_STEP_SECONDS = 0.125;

/**
 * Pure-TypeScript authoring session coordinating voxel sculpting brushes, drag spacing,
 * sparse/RLE undo-redo history, starter templates, center-copy resizing, Spawn Pins,
 * and Forts Siege Keep / Build Slot / Bridge Link authoring.
 */
export class EditorSession {
  grid: VoxelGrid;
  mapId: string | null;
  name: string;
  mapSize: MapSizeId;
  biome: BiomeId;
  waterLevel: number;
  spawns: CustomSpawnPin[];
  fortSlots: FortSlotDef[] = [];
  fortSlotsVersion = 0;
  fortOwnerTeam: number | null = 0;
  fortMirrorX = false;
  fortBridgeSourceId: string | null = null;
  history: EditorHistory;

  private _tool: EditorToolId = 'add';
  get tool(): EditorToolId {
    return this._tool;
  }
  set tool(nextTool: EditorToolId) {
    this.setTool(nextTool);
  }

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
  private fortSlotSeq = 1;
  private cachedFortValidation: FortValidationReport | null = null;
  private cachedFortValidationVersion = -1;
  private cachedFortValidationWater = Number.NaN;

  constructor(options?: EditorSessionOptions) {
    this.mapSize = options?.mapSize ?? 'small';
    const strip = options?.grid?.strip ?? options?.view === 'side';
    const preset = presetFor(strip, this.mapSize);
    this.biome = options?.biome ?? 'temperate';
    this.waterLevel =
      options?.waterLevel !== undefined && Number.isFinite(options.waterLevel)
        ? clamp(options.waterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
        : preset.initialWaterLevel;
    this.name = options?.name ?? 'Untitled Island';
    this.mapId = options?.mapId ?? null;
    this.spawns = options?.spawns ? options.spawns.map((pin) => ({ ...pin })) : [];
    this.fortSlots = cloneFortSlots(options?.fortSlots);
    this.spawnSeq = computeNextSpawnSeq(this.spawns);
    this.fortSlotSeq = computeNextFortSlotSeq(this.fortSlots);
    this.history = new EditorHistory();

    if (options?.grid) {
      this.grid = options.grid;
      if (this.fortSlots.length > 0) {
        recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
      }
    } else {
      const starter = options?.starter ?? 'flat';
      if (starter === 'fort_template') {
        const template = options?.fortTemplate ?? 'twin_citadels';
        const teamCount = options?.fortTeamCount ?? 2;
        const arena = generateFortArena(
          options?.seed ?? `editor-fort-${template}-${teamCount}`,
          template,
          this.biome,
          this.mapSize,
          teamCount,
        );
        this.grid = arena.grid;
        this.waterLevel = clamp(arena.waterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX);
        this.fortSlots = cloneFortSlots(arena.slots);
        recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
        this.fortSlotSeq = computeNextFortSlotSeq(this.fortSlots);
        if (!options?.spawns) {
          this.spawns = buildSpawnsFromFortAnchors(arena.teamSpawnAnchors);
          this.spawnSeq = computeNextSpawnSeq(this.spawns);
        }
      } else {
        this.grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ, { strip });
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
        if (this.fortSlots.length > 0) {
          recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
        }
      }
    }
  }

  /** Box tool: height in blocks, and whether to fill only the four walls. */
  boxHeight = 5;
  boxHollow = false;
  // a, b: corner cells. plane: height the pointer is read at. face: the normal pressed on.
  private boxDrag: { a: Vec3; b: Vec3; plane: number; face: Vec3 } | null = null;

  /** The one block a box pressed here would start with; null outside the editable area. */
  boxHover(hit: { point: Vec3; normal: Vec3 }): BoxRange | null {
    const c = this.boxCorner(hit);
    const inside = (v: number, last: number): boolean => v >= 1 && v <= last;
    if (!inside(c.x, this.grid.sizeX - 2) || !inside(c.y, this.grid.sizeY - 3)) return null;
    if (this.grid.strip) return { min: { ...c, z: 0 }, max: { ...c, z: this.grid.sizeZ - 1 } };
    if (!inside(c.z, this.grid.sizeZ - 2)) return null;
    if (this.capturingObject) return { min: c, max: c };
    return { min: c, max: { ...c, y: Math.min(this.grid.sizeY - 3, c.y + this.boxHeight - 1) } };
  }

  /** The empty block next to the clicked face. */
  private boxCorner(hit: { point: Vec3; normal: Vec3 }): Vec3 {
    return {
      x: Math.floor(hit.point.x + 0.5 * hit.normal.x),
      y: Math.floor(hit.point.y + 0.5 * hit.normal.y),
      z: Math.floor(hit.point.z + 0.5 * hit.normal.z),
    };
  }

  startBox(hit: { point: Vec3; normal: Vec3 }): void {
    const a = this.boxCorner(hit);
    // A capture may cover the building it starts beside, so it grows any way
    const face = this.capturingObject ? { x: 0, y: 0, z: 0 } : hit.normal;
    this.boxDrag = { a, b: { ...a }, plane: hit.point.y, face };
  }

  /**
   * Second corner, read on the plane at the pressed height. A box begun on a side face never grows
   * back into it. A ray that misses the plane keeps the last corner. `reach` caps how far off the
   * corner may be: from close by the plane is seen edge on, and a small turn would cross the map.
   */
  dragBox(origin: Vec3, dir: Vec3, reach = Infinity): void {
    const drag = this.boxDrag;
    if (!drag) return;
    if (this.grid.strip) {
      // Side on, the two corners are read on the middle plane
      const hit = this.planeHit(origin, dir);
      if (hit) drag.b = { x: hit.voxel.x, y: hit.voxel.y, z: drag.a.z };
      return;
    }
    if (Math.abs(dir.y) < 1e-6) return;
    const t = Math.min((drag.plane - origin.y) / dir.y, reach);
    if (t <= 0) return;
    const outside = (cell: number, first: number, normal: number): number =>
      normal > 0 ? Math.max(cell, first) : normal < 0 ? Math.min(cell, first) : cell;
    drag.b = {
      x: outside(Math.floor(origin.x + dir.x * t), drag.a.x, drag.face.x),
      y: drag.a.y,
      z: outside(Math.floor(origin.z + dir.z * t), drag.a.z, drag.face.z),
    };
  }

  get boxDragging(): boolean {
    return this.boxDrag !== null;
  }

  /** The cells a release would fill, cut to the editable area. */
  get boxPreview(): BoxRange | null {
    const drag = this.boxDrag;
    if (!drag) return null;
    const { a, b } = drag;
    if (this.grid.strip) {
      // A rectangle in the picture, the full depth of the strip
      const min = { x: Math.max(1, Math.min(a.x, b.x)), y: Math.max(1, Math.min(a.y, b.y)), z: 0 };
      const max = {
        x: Math.min(this.grid.sizeX - 2, Math.max(a.x, b.x)),
        y: Math.min(this.grid.sizeY - 3, Math.max(a.y, b.y)),
        z: this.grid.sizeZ - 1,
      };
      return min.x <= max.x && min.y <= max.y ? { min, max } : null;
    }
    const min = { x: Math.max(1, Math.min(a.x, b.x)), y: Math.max(1, a.y), z: Math.max(1, Math.min(a.z, b.z)) };
    const max = {
      x: Math.min(this.grid.sizeX - 2, Math.max(a.x, b.x)),
      y: Math.min(this.grid.sizeY - 3, a.y + this.boxHeight - 1),
      z: Math.min(this.grid.sizeZ - 2, Math.max(a.z, b.z)),
    };
    if (this.capturingObject) max.y = Math.min(this.grid.sizeY - 3, this.captureTop(min, max));
    return min.x <= max.x && min.y <= max.y && min.z <= max.z ? { min, max } : null;
  }

  cancelBox(): void {
    this.boxDrag = null;
  }

  /** Fills the dragged box with the selected material as one undo step; returns the cells changed. */
  finishBox(): number {
    if (this.capturingObject) return 0; // the drag belongs to finishCapture
    const drag = this.boxDrag;
    const range = this.boxPreview;
    this.boxDrag = null;
    if (!drag || !range) return 0;
    // Walls come from the uncut corners, so a box past the edge gets no extra wall there
    const { a, b } = drag;
    const { strip } = this.grid;
    const isWall = (x: number, y: number, z: number): boolean =>
      x === a.x || x === b.x || (strip ? y === a.y || y === b.y : z === a.z || z === b.z);

    const { material } = this;
    return this.editAsOneStep((set) => {
      for (let y = range.min.y; y <= range.max.y; y++) {
        for (let z = range.min.z; z <= range.max.z; z++) {
          for (let x = range.min.x; x <= range.max.x; x++) {
            if (!this.boxHollow || isWall(x, y, z)) set(x, y, z, material);
          }
        }
      }
    });
  }

  /** Runs `write` as one undo step; returns the cells changed. Bedrock is never replaced. */
  private editAsOneStep(
    write: (set: (x: number, y: number, z: number, material: VoxelMaterial) => void) => void,
  ): number {
    this.commitStroke();
    this.beginStroke();
    const { grid } = this;
    write((x, y, z, material) => {
      const before = grid.get(x, y, z);
      if (before === material || before === VoxelMaterial.BEDROCK) return;
      grid.set(x, y, z, material);
      this.recordStrokeDelta((y * grid.sizeZ + z) * grid.sizeX + x, before, material);
    });
    const changed = this.strokeDeltas.size;
    this.cachedFortValidation = null;
    this.commitStroke();
    return changed;
  }

  /** Whether the next click picks the half of the map to keep. */
  mirrorPicking = false;

  /** Copies the kept half of the map over the other as one undo step, or changes nothing and says why. */
  mirrorMap(keep: MirrorKeep): { ok: true } | { ok: false; reason: string } {
    this.cancelBox();
    this.commitStroke();
    const markers = mirrorMarkers({
      keep,
      sizeX: this.grid.sizeX,
      spawns: this.spawns,
      fortSlots: this.fortSlots,
      nextSpawnId: () => `spawn_${this.spawnSeq++}`,
    });
    if (!markers.ok) return markers;

    const before = EditorHistory.captureSnapshot(this);
    mirrorVoxels(this.grid, keep);
    this.spawns = markers.spawns;
    this.fortSlots = markers.fortSlots;
    this.fortBridgeSourceId = null;
    this.mirrorPicking = false;
    if (this.fortSlots.length > 0) this.syncFortSlotsToTerrain();
    else this.fortSlotsVersion++;
    this.history.pushSnapshot(before, EditorHistory.captureSnapshot(this));
    this.dirty = true;
    return { ok: true };
  }

  /** The picked object, as turned and flipped so far. */
  stampShape: EditorObject | null = null;
  private capture = false;

  /** Whether the next drag captures what is inside it instead of filling a box: New object, or Move with its hands free. */
  get capturingObject(): boolean {
    return this.capture || (this._tool === 'move' && !this.carried);
  }

  /** What the Move tool lifted from `at`, as turned so far, and the map without it for the pointer to aim at. */
  private carry: { shape: ObjectShape; lifted: ObjectShape; at: Vec3; without: VoxelGrid; editCount: number } | null = null;

  /** The carry, unless the map changed under it (undo, a template, a resize...). */
  private get carried() {
    return this.carry?.editCount === this.editCount ? this.carry : null;
  }

  /** Where the carried thing still stands; null when nothing is carried. */
  get carrying(): BoxRange | null {
    if (!this.carried) return null;
    const { at, lifted } = this.carried;
    return { min: at, max: { x: at.x + lifted.w - 1, y: at.y + lifted.h - 1, z: at.z + lifted.d - 1 } };
  }

  startObjectCapture(): void {
    this.boxDrag = null;
    this.stampShape = null;
    this.capture = true;
  }

  /** Drops a capture or a carry; neither has changed the map yet. */
  cancelCapture(): void {
    this.boxDrag = null;
    this.capture = false;
    this.carry = null;
  }

  /** Ends a capture drag, and lifts what it caught with the Move tool; null when nothing was being dragged. */
  finishCapture(): ReturnType<typeof captureObject> | null {
    if (!this.capturingObject || !this.boxDrag) return null;
    const range = this.boxPreview;
    this.cancelCapture();
    // A strip's rectangle bounds the height too: there is no "everything above it" side on
    const res: ReturnType<typeof captureObject> = range
      ? captureObject(this.grid, range, this.grid.strip ? range.max.y : undefined)
      : { ok: false, error: 'Nothing solid in that rectangle.' };
    if (this._tool === 'move' && res.ok) {
      const { shape, at } = res;
      const without = this.grid.clone();
      this.eachBlock(shape, at, (x, y, z) => without.set(x, y, z, VoxelMaterial.AIR));
      this.carry = { shape, lifted: shape, at, without, editCount: this.editCount };
    }
    return res;
  }

  /** Highest solid cell in the rectangle, at least `min.y`; one layer when it is too wide to save. */
  private captureTop(min: Vec3, max: Vec3): number {
    let top = min.y;
    if (max.x - min.x >= MAX_OBJECT_SPAN || max.z - min.z >= MAX_OBJECT_SPAN) return top;
    for (let z = min.z; z <= max.z; z++) {
      for (let x = min.x; x <= max.x; x++) top = Math.max(top, this.grid.getSurfaceY(x, z));
    }
    return top;
  }

  /** A thing carried on a side view map does not turn: seen from its side it is one column of blocks. */
  turnStamp(): void {
    if (this._tool !== 'move') {
      if (this.stampShape) this.stampShape = turnObject(this.stampShape);
    } else if (this.carry && !this.grid.strip) this.carry.shape = turnObject(this.carry.shape);
  }

  flipStamp(): void {
    if (this._tool !== 'move') {
      if (this.stampShape) this.stampShape = flipObject(this.stampShape);
    } else if (this.carry) this.carry.shape = flipObject(this.carry.shape);
  }

  private flatStamp: { from: ObjectShape; to: ObjectShape } | null = null;

  /** The picked object, or the carried thing, as it will be placed: pressed flat on a side view map. */
  get placedShape(): ObjectShape | null {
    const from = this._tool === 'move' ? (this.carried?.shape ?? null) : this.stampShape;
    if (!from || !this.grid.strip) return from;
    // Kept so the preview is not rebuilt every frame
    if (this.flatStamp?.from !== from) this.flatStamp = { from, to: flattenShape(from, this.grid.sizeZ) };
    return this.flatStamp.to;
  }

  /** Lowest corner of a stamp: centred on the pointed block, sitting on it. */
  stampOrigin(hit: { point: Vec3; normal: Vec3 }): Vec3 {
    const c = this.boxCorner(hit);
    const shape = this.placedShape;
    if (!shape) return c;
    return { x: c.x - Math.floor(shape.w / 2), y: c.y, z: this.grid.strip ? 0 : c.z - Math.floor(shape.d / 2) };
  }

  /** Whether a stamp here would run into something already built. The thing being moved does not count. */
  stampOverlaps(hit: { point: Vec3; normal: Vec3 }): boolean {
    const shape = this.placedShape;
    if (!shape) return false;
    const { aimGrid } = this;
    let overlaps = false;
    this.eachBlock(shape, this.stampOrigin(hit), (x, y, z) => {
      overlaps ||= isBuilt(aimGrid, x, y, z);
    });
    return overlaps;
  }

  /** Every solid block of `shape` standing at `at`, cut to the editable area. */
  private eachBlock(shape: ObjectShape, at: Vec3, visit: (x: number, y: number, z: number, m: VoxelMaterial) => void): void {
    for (let y = 0; y < shape.h; y++) {
      for (let z = 0; z < shape.d; z++) {
        for (let x = 0; x < shape.w; x++) {
          const material = shape.voxels[(y * shape.d + z) * shape.w + x] as VoxelMaterial;
          if (material === VoxelMaterial.AIR || !this.isEditableVoxelCoord(at.x + x, at.y + y, at.z + z)) continue;
          visit(at.x + x, at.y + y, at.z + z, material);
        }
      }
    }
  }

  /**
   * Places the picked object as one undo step; empty cells leave the map alone. A carried thing
   * leaves its old spot in the same step.
   */
  stampObject(hit: { point: Vec3; normal: Vec3 }): number {
    const shape = this.placedShape;
    if (!shape) return 0;
    const o = this.stampOrigin(hit);
    const { carry } = this;
    this.carry = null;
    return this.editAsOneStep((set) => {
      if (carry) this.eachBlock(carry.lifted, carry.at, (x, y, z) => set(x, y, z, VoxelMaterial.AIR));
      this.eachBlock(shape, o, set);
    });
  }

  /** Switches the active editor tool, clearing any stale bridge-link source selection. */
  setTool(nextTool: EditorToolId): void {
    if (this._tool === nextTool || (this.grid.strip && HIDDEN_ON_STRIPS.has(nextTool))) return;
    this.cancelCapture();
    this.mirrorPicking = false;
    if (this._tool === 'fort_bridge' && nextTool !== 'fort_bridge') {
      this.fortBridgeSourceId = null;
    }
    this._tool = nextTool;
  }

  private strokeStartGrid: VoxelGrid | null = null;
  private raiseClock = 0;
  /** Part blocks each column has risen or sunk this stroke. */
  private readonly strokeLift = new Map<number, number>();

  /** Grid as it was at `beginStroke` during an open stroke, or without what is being moved; otherwise the live grid. */
  get aimGrid(): VoxelGrid {
    if (this.carried) return this.carried.without;
    return this.strokeActive && this.strokeStartGrid ? this.strokeStartGrid : this.grid;
  }

  /** Size is `radius * 2` blocks across; at Size 1 the tools work on single blocks. */
  get singleBlock(): boolean {
    return this.radius <= 0.5;
  }

  /** The radius a dab uses (and the cursor shows): tunnel, raise and flatten need a footprint. */
  get dabRadius(): number {
    const fine = this.tool === 'add' || this.tool === 'carve' || this.tool === 'paint';
    return Math.max(fine ? 0.5 : 1, this.radius);
  }

  /** Where a dab lands for a raycast hit (Add/Carve offsets, Raise, Lower and Smooth on the column top). */
  brushCenter(point: Vec3, normal: Vec3): Vec3 {
    const r = this.radius;
    const t = this.tool;
    if (this.singleBlock && (t === 'add' || t === 'carve')) return point; // the single-block path wants the surface
    if ((this.shape === 'cube' && (t === 'add' || t === 'carve')) || (t === 'paint' && (this.shape === 'cube' || this.singleBlock))) {
      return this.cubeCenter(point, normal);
    }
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
    if (isHillTool(this.tool) && !this.grid.strip) {
      return { x: point.x, y: this.grid.getSurfaceY(point.x, point.z) + 1, z: point.z };
    }
    return point;
  }

  /**
   * The cell of a side view map under a pointer ray, in empty sky too. The ray is read on the front
   * face, which is what the camera (+z, in perspective) shows; the point is reported on the middle
   * plane. There is no face to build on, so the normal is zero. Null off the map.
   */
  planeHit(origin: Vec3, dir: Vec3): { point: Vec3; normal: Vec3; voxel: Vec3 } | null {
    const { planeZ, sizeX, sizeY } = this.grid;
    if (Math.abs(dir.z) < 1e-6) return null;
    const t = (this.grid.sizeZ - origin.z) / dir.z;
    const point = { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: planeZ };
    if (t <= 0 || point.x < 0 || point.x >= sizeX || point.y < 0 || point.y >= sizeY) return null;
    const voxel = { x: Math.floor(point.x), y: Math.floor(point.y), z: Math.floor(planeZ) };
    return { point, normal: { x: 0, y: 0, z: 0 }, voxel };
  }

  /** Axis plane of the current cube stroke's first click. */
  private strokePlane: { axis: 'x' | 'y' | 'z'; value: number; normal: Vec3 } | null = null;

  /** Call after `beginStroke`: a cube Add/Carve drag then stays on the clicked face's plane. */
  lockStrokePlane(hit: { point: Vec3; normal: Vec3 }): void {
    if (this.shape !== 'cube' || (this.tool !== 'add' && this.tool !== 'carve')) return;
    const axis = hit.normal.x !== 0 ? 'x' : hit.normal.y !== 0 ? 'y' : 'z';
    this.strokePlane = { axis, value: hit.point[axis], normal: { ...hit.normal } };
  }

  get strokePlaneLocked(): boolean {
    return this.strokePlane !== null;
  }

  /**
   * Where a pointer ray meets the locked plane; null when it runs along it, points away, or meets
   * it beyond `maxDist`.
   */
  strokePlaneHit(
    origin: Vec3,
    dir: Vec3,
    maxDist = Infinity,
  ): { point: Vec3; normal: Vec3; voxel: Vec3 } | null {
    const plane = this.strokePlane;
    if (!plane || Math.abs(dir[plane.axis]) < 1e-6) return null;
    const t = (plane.value - origin[plane.axis]) / dir[plane.axis];
    if (t <= 0 || t * Math.hypot(dir.x, dir.y, dir.z) > maxDist) return null;
    const point = { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t };
    point[plane.axis] = plane.value;
    const normal = { ...plane.normal };
    const voxel = {
      x: Math.floor(point.x - 0.5 * normal.x),
      y: Math.floor(point.y - 0.5 * normal.y),
      z: Math.floor(point.z - 0.5 * normal.z),
    };
    return { point, normal, voxel };
  }

  /**
   * Centre of a cube of exactly Size blocks a side, lined up with the grid: flush on the clicked
   * face for Add, straight into it for Carve and Paint.
   */
  private cubeCenter(point: Vec3, normal: Vec3): Vec3 {
    const n = Math.max(1, Math.round(this.radius * 2));
    const out = this.tool === 'add' ? 1 : -1;
    const axis = (p: number, nrm: number): number => {
      const anchor = Math.floor(p + nrm * 0.5 * out);
      const dir = Math.round(nrm) * out;
      const min = dir > 0 ? anchor : dir < 0 ? anchor - n + 1 : anchor - Math.floor((n - 1) / 2);
      return min + n / 2;
    };
    return { x: axis(point.x, normal.x), y: axis(point.y, normal.y), z: axis(point.z, normal.z) };
  }

  /** Starts a new brush stroke delta accumulator, optionally locking a `flatten` target Y. */
  beginStroke(flattenY?: number): void {
    // One stroke-start copy is reused per session so a brush stroke does not allocate a full map; it is freed with the session.
    const g = this.grid;
    const s0 = this.strokeStartGrid;
    if (s0 && s0.sizeX === g.sizeX && s0.sizeY === g.sizeY && s0.sizeZ === g.sizeZ) {
      s0.rawData().set(g.rawData());
    } else {
      this.strokeStartGrid = g.clone();
    }
    this.strokeActive = true;
    this.strokeDeltas.clear();
    this.strokePlane = null;
    this.lastDabCenter = null;
    this.strokeFlattenY = flattenY;
    this.raiseClock = 0;
    this.strokeLift.clear();
  }

  /**
   * Held Raise, Lower or Smooth: one dab per `RAISE_STEP_SECONDS` of (clamped) elapsed time, so the rate is
   * frame-rate independent. Returns 0 unless such a stroke is open.
   */
  holdRaise(dt: number, center: Vec3, normal: Vec3, cameraDir: Vec3): number {
    if (!this.strokeActive || !isHillTool(this.tool)) return 0;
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
    if (
      this.tool === 'spawn' ||
      this.tool === 'fort_keep' ||
      this.tool === 'fort_slot' ||
      this.tool === 'fort_bridge' ||
      this.tool === 'box' ||
      this.tool === 'objects' ||
      this.tool === 'move'
    ) {
      return 0;
    }

    if (!this.strokeActive) {
      this.beginStroke();
    }

    if (this.singleBlock && (this.tool === 'add' || this.tool === 'carve')) {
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
        radius: this.dabRadius,
        center: hitPoint,
        hitNormal,
        cameraDir,
        autoGrass: this.autoGrass,
        tunnelMode: this.tunnelMode,
        flattenTargetY: this.strokeFlattenY,
        lift: this.strokeLift,
      },
      (idx, before, after) => this.recordStrokeDelta(idx, before, after),
    );

    if (changed > 0) {
      this.cachedFortValidation = null;
    }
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

    if (changed) {
      this.cachedFortValidation = null;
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
    this.cachedFortValidation = null;
    return true;
  }

  /**
   * Minecraft Pick-Block eyedropper: samples the material at `(gx, gy, gz)` and selects it
   * unless it is air or bedrock.
   */
  pickMaterialAt(gx: number, gy: number, gz: number): VoxelMaterial | null {
    const mat = this.grid.get(Math.floor(gx), Math.floor(gy), Math.floor(gz));
    if (mat !== VoxelMaterial.AIR && mat !== VoxelMaterial.BEDROCK) {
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
    this.strokePlane = null;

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
    if (this.fortSlots.length > 0) {
      this.syncFortSlotsToTerrain();
    }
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
   * on ceilings (a side click snaps up its column instead), underwater, or without 3 clear `AIR` voxels of headroom.
   */
  placeOrToggleSpawn(hitPoint: Vec3, hitNormal: Vec3): SpawnToggleResult {
    if (this.grid.strip) {
      // Side on there is no top face to click: the pin goes on the ground under the pointer
      const x = Math.floor(hitPoint.x);
      const ground = this.grid.groundAt(x, hitPoint.y, Math.floor(this.grid.planeZ));
      if (ground < 0) return { action: 'rejected', reason: 'No ground under that point.' };
      hitPoint = { x: hitPoint.x, y: ground + 1, z: this.grid.planeZ };
      hitNormal = { x: 0, y: 1, z: 0 };
    }
    const existing = this.findNearestSpawn(hitPoint, SPAWN_TOGGLE_RADIUS);
    if (existing !== null) {
      const before = this.spawns.map((pin) => ({ ...pin }));
      this.spawns = this.spawns.filter((pin) => pin.id !== existing.id);
      this.history.pushSpawns(before, this.spawns);
      this.dirty = true;
      return { action: 'removed', pin: existing };
    }

    // A side click lands elsewhere, so only the landing spot (checked below) counts for it
    if (hitNormal.y > 0.5 && this.hasPinCloserThan(hitPoint, SPAWN_MIN_SPACING)) {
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

    let gx = Math.floor(hitPoint.x);
    let gy = Math.round(hitPoint.y);
    let gz = Math.floor(hitPoint.z);
    if (hitNormal.y <= 0.5) {
      // A side click snaps up the clicked block's column; ceilings and thin air are refused
      gx = Math.floor(hitPoint.x - hitNormal.x * 0.5);
      gz = Math.floor(hitPoint.z - hitNormal.z * 0.5);
      const clicked = Math.floor(hitPoint.y - hitNormal.y * 0.5);
      if (hitNormal.y < -0.5 || !this.grid.isSolid(gx, clicked, gz)) {
        return {
          action: 'rejected',
          reason: 'Spawn pins must be placed on a top surface.',
        };
      }
      const above = this.firstSpawnHeightAbove(gx, clicked, gz);
      if (above === null) {
        return { action: 'rejected', reason: 'No room for a spawn pin above that block.' };
      }
      gy = above;
    }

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

  /** Lowest valid spawn height above block `y` in this column, or null. */
  private firstSpawnHeightAbove(x: number, y: number, z: number): number | null {
    for (let gy = y + 1; gy < this.grid.sizeY; gy++) {
      const pin = { id: '', x: x + 0.5, y: gy, z: z + 0.5, teamIndex: null };
      if (this.validateSpawnPin(pin) === 'valid') return gy;
    }
    return null;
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

  /** How many balls of each team would start without a pin, with the pins given out as a match does it. */
  ballsWithoutPin(teamSizes: readonly number[]): number[] {
    const valid = this.spawns.filter((pin) => this.validateSpawnPin(pin) === 'valid');
    const own = teamSizes.map((_, t) => valid.filter((pin) => pin.teamIndex === t).length);
    let anyTeam = valid.filter((pin) => pin.teamIndex === null).length;
    const without = teamSizes.map(() => 0);
    for (let slot = 0; slot < Math.max(0, ...teamSizes); slot++) {
      for (let t = 0; t < teamSizes.length; t++) {
        if (slot >= teamSizes[t] || slot < own[t]) continue;
        if (anyTeam > 0) anyTeam--;
        else without[t]++;
      }
    }
    return without;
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
    // A side view map's floors can lie under roofs: ask the search the match itself uses
    if (this.grid.strip) {
      return findSpawnPoints(this.grid, minSpawns, this.waterLevel, createRng('playable')).length >= minSpawns;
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

  /**
   * Re-snaps dry Fort slots to `surfaceY + 1`, recomputes deterministic territory graph neighbors,
   * clears stale `fortBridgeSourceId` if its slot is gone, and increments `fortSlotsVersion`.
   */
  syncFortSlotsToTerrain(): void {
    const minDryY = this.waterLevel + 1;
    const maxSurfY = this.grid.sizeY - 2;
    for (let i = 0; i < this.fortSlots.length; i++) {
      const s = this.fortSlots[i];
      const ix = clamp(Math.floor(s.x), 0, this.grid.sizeX - 1);
      const iz = clamp(Math.floor(s.z), 0, this.grid.sizeZ - 1);
      const surfY = this.grid.getSurfaceY(ix, iz);
      if (surfY >= minDryY && surfY <= maxSurfY) {
        s.y = surfY + 1;
      }
    }
    if (
      this.fortBridgeSourceId !== null &&
      !this.fortSlots.some((s) => s.id === this.fortBridgeSourceId)
    ) {
      this.fortBridgeSourceId = null;
    }
    recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
    this.fortSlotsVersion++;
  }

  /** Evaluates full terrain-aware Fort readiness and per-slot status flags (cached by version & water level). */
  getFortValidation(): FortValidationReport {
    if (
      this.cachedFortValidation !== null &&
      this.cachedFortValidationVersion === this.fortSlotsVersion &&
      this.cachedFortValidationWater === this.waterLevel
    ) {
      return this.cachedFortValidation;
    }
    const report = validateCustomFortSlots(this.fortSlots, this.grid, this.waterLevel);
    this.cachedFortValidation = report;
    this.cachedFortValidationVersion = this.fortSlotsVersion;
    this.cachedFortValidationWater = this.waterLevel;
    return report;
  }

  private getSelectedKeepTeam(): number {
    if (this.fortOwnerTeam === null || !Number.isFinite(this.fortOwnerTeam)) {
      return 0;
    }
    return clamp(Math.floor(this.fortOwnerTeam), 0, TEAM_COLORS.length - 1);
  }

  private getSelectedSlotTeam(): number | null {
    if (this.fortOwnerTeam === null) return null;
    if (!Number.isFinite(this.fortOwnerTeam)) return 0;
    return clamp(Math.floor(this.fortOwnerTeam), 0, TEAM_COLORS.length - 1);
  }

  private findNearestFortSlot(
    point: Vec3,
    maxDist: number,
    filter?: (slot: FortSlotDef) => boolean,
  ): FortSlotDef | null {
    let best: FortSlotDef | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < this.fortSlots.length; i++) {
      const slot = this.fortSlots[i];
      if (filter && !filter(slot)) continue;
      const d = Math.hypot(slot.x - point.x, slot.z - point.z);
      if (d <= bestDist) {
        bestDist = d;
        best = slot;
      }
    }
    return best;
  }

  private findMirroredFortSlot(
    slot: FortSlotDef,
    maxDist: number,
    allowSame: boolean,
    filter?: (candidate: FortSlotDef) => boolean,
  ): FortSlotDef | null {
    const mx = mirrorSlotCoordsAcrossX(slot.x, this.grid.sizeX);
    let best: FortSlotDef | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < this.fortSlots.length; i++) {
      const candidate = this.fortSlots[i];
      if (!allowSame && candidate.id === slot.id) continue;
      if (filter && !filter(candidate)) continue;
      const d = Math.hypot(candidate.x - mx, candidate.z - slot.z);
      if (d <= bestDist) {
        bestDist = d;
        best = candidate;
      }
    }
    return best;
  }

  private allocateFortSlotId(ownerTeamIndex: number | null, usedIds: Set<string>): string {
    const prefix = ownerTeamIndex === null ? 'neutral_' : `t${ownerTeamIndex}_s`;
    while (true) {
      const candidate = `${prefix}${this.fortSlotSeq++}`;
      if (!usedIds.has(candidate)) {
        usedIds.add(candidate);
        return candidate;
      }
    }
  }

  private buildCandidateSlot(
    id: string,
    ix: number,
    iz: number,
    fallbackY: number,
    ownerTeamIndex: number | null,
    isKeep: boolean,
  ): { slot: FortSlotDef; surfY: number } {
    const clampedX = clamp(ix, 0, this.grid.sizeX - 1);
    const clampedZ = clamp(iz, 0, this.grid.sizeZ - 1);
    const surfY = this.grid.getSurfaceY(clampedX, clampedZ);
    const y = surfY >= 1 ? surfY + 1 : clamp(Math.floor(fallbackY), 2, this.grid.sizeY - 2);
    return {
      surfY,
      slot: {
        id,
        x: ix,
        y,
        z: iz,
        ownerTeamIndex,
        isKeep,
        neighbors: [],
      },
    };
  }

  private isWithinFortMargins(slot: FortSlotDef): boolean {
    const margin = slot.isKeep ? KEEP_EDGE_MARGIN : SLOT_EDGE_MARGIN;
    return (
      slot.x >= margin &&
      slot.x <= this.grid.sizeX - 1 - margin &&
      slot.z >= margin &&
      slot.z <= this.grid.sizeZ - 1 - margin &&
      slot.y >= 2 &&
      slot.y <= this.grid.sizeY - 2
    );
  }

  private findOverlap(
    candidate: FortSlotDef,
    others: readonly FortSlotDef[],
  ): FortSlotDef | null {
    for (let i = 0; i < others.length; i++) {
      const other = others[i];
      const cheb = Math.max(Math.abs(candidate.x - other.x), Math.abs(candidate.z - other.z));
      const minSep = candidate.isKeep || other.isKeep ? KEEP_MIN_SEPARATION : SLOT_MIN_SEPARATION;
      if (cheb < minSep) {
        return other;
      }
    }
    return null;
  }

  private previewKeepAction(hitPoint: Vec3): FortPlacementPreview {
    const existing = this.findNearestFortSlot(hitPoint, KEEP_TOGGLE_RADIUS, (s) => s.isKeep);
    if (existing !== null) {
      const mirrored = this.fortMirrorX
        ? this.findMirroredFortSlot(existing, KEEP_TOGGLE_RADIUS, false, (s) => s.isKeep)
        : null;
      return {
        valid: true,
        action: 'remove',
        primary: cloneFortSlot(existing),
        mirrored: mirrored ? cloneFortSlot(mirrored) : null,
      };
    }

    const team = this.getSelectedKeepTeam();
    const ix = Math.floor(hitPoint.x);
    const iz = Math.floor(hitPoint.z);
    const midX = (this.grid.sizeX - 1) * 0.5;

    const primaryCand = this.buildCandidateSlot(`t${team}_keep`, ix, iz, hitPoint.y, team, true);
    let mirroredCand: { slot: FortSlotDef; surfY: number } | null = null;
    if (this.fortMirrorX) {
      const mx = mirrorSlotCoordsAcrossX(ix, this.grid.sizeX);
      const mTeam = (swapMirroredTeamIndex(team) ?? 1) as number;
      mirroredCand = this.buildCandidateSlot(
        `t${mTeam}_keep`,
        mx,
        iz,
        primaryCand.slot.y,
        mTeam,
        true,
      );
    }

    const primary = primaryCand.slot;
    const mirrored = mirroredCand ? mirroredCand.slot : null;

    if (this.fortMirrorX && Math.abs(ix - midX) < KEEP_MIRROR_SEAM_HALF) {
      return {
        valid: false,
        reason: 'Too close to center to mirror',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    if (!this.isWithinFortMargins(primary) || (mirrored && !this.isWithinFortMargins(mirrored))) {
      return {
        valid: false,
        reason: 'Keep must be at least 6 voxels from map edge',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    if (
      primaryCand.surfY < this.waterLevel + 1 ||
      !measurePadSupport(this.grid, primary, this.waterLevel, KEEP_EDGE_MARGIN).buildable
    ) {
      return {
        valid: false,
        reason: 'Pad too steep/submerged — use Flatten (6)',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    if (
      mirroredCand &&
      mirrored &&
      (mirroredCand.surfY < this.waterLevel + 1 ||
        !measurePadSupport(this.grid, mirrored, this.waterLevel, KEEP_EDGE_MARGIN).buildable)
    ) {
      return {
        valid: false,
        reason: 'Mirrored pad too steep/submerged — use Flatten (6)',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    const replacedTeams = new Set<number>([team]);
    if (mirrored && mirrored.ownerTeamIndex !== null) {
      replacedTeams.add(mirrored.ownerTeamIndex);
    }
    const remaining = this.fortSlots.filter(
      (s) => !(s.isKeep && s.ownerTeamIndex !== null && replacedTeams.has(s.ownerTeamIndex)),
    );

    const addedCount = mirrored ? 2 : 1;
    if (remaining.length + addedCount > MAX_CUSTOM_FORT_SLOTS) {
      return {
        valid: false,
        reason: `Max ${MAX_CUSTOM_FORT_SLOTS} slots`,
        primary,
        mirrored,
        action: 'reject',
      };
    }

    const primaryOverlap = this.findOverlap(primary, remaining);
    if (primaryOverlap) {
      return {
        valid: false,
        reason: primaryOverlap.isKeep ? 'Overlaps Keep' : 'Overlaps Build Slot',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    if (mirrored) {
      const pairCheb = Math.max(Math.abs(primary.x - mirrored.x), Math.abs(primary.z - mirrored.z));
      if (pairCheb < KEEP_MIN_SEPARATION) {
        return {
          valid: false,
          reason: 'Too close to center to mirror',
          primary,
          mirrored,
          action: 'reject',
        };
      }
      const mirrorOverlap = this.findOverlap(mirrored, remaining);
      if (mirrorOverlap) {
        return {
          valid: false,
          reason: mirrorOverlap.isKeep ? 'Overlaps Keep' : 'Overlaps Build Slot',
          primary,
          mirrored,
          action: 'reject',
        };
      }
    }

    return {
      valid: true,
      primary,
      mirrored,
      action: 'place',
    };
  }

  private previewSlotAction(hitPoint: Vec3): FortPlacementPreview {
    const existing = this.findNearestFortSlot(hitPoint, SLOT_TOGGLE_RADIUS, (s) => !s.isKeep);
    if (existing !== null) {
      const mirrored = this.fortMirrorX
        ? this.findMirroredFortSlot(existing, SLOT_TOGGLE_RADIUS, false, (s) => !s.isKeep)
        : null;
      return {
        valid: true,
        action: 'remove',
        primary: cloneFortSlot(existing),
        mirrored: mirrored ? cloneFortSlot(mirrored) : null,
      };
    }

    const team = this.getSelectedSlotTeam();
    const rawIx = Math.floor(hitPoint.x);
    const iz = Math.floor(hitPoint.z);
    const midX = (this.grid.sizeX - 1) * 0.5;
    const nearCenter = this.fortMirrorX && Math.abs(rawIx - midX) < SLOT_MIRROR_SEAM_HALF;
    const isSharedCenterNeutral = nearCenter && team === null;
    const ix = isSharedCenterNeutral ? Math.floor(this.grid.sizeX / 2) : rawIx;

    const primaryCand = this.buildCandidateSlot('preview_primary', ix, iz, hitPoint.y, team, false);
    let mirroredCand: { slot: FortSlotDef; surfY: number } | null = null;
    if (this.fortMirrorX && !isSharedCenterNeutral) {
      const mx = mirrorSlotCoordsAcrossX(ix, this.grid.sizeX);
      const mTeam = swapMirroredTeamIndex(team);
      mirroredCand = this.buildCandidateSlot(
        'preview_mirror',
        mx,
        iz,
        primaryCand.slot.y,
        mTeam,
        false,
      );
    }

    const primary = primaryCand.slot;
    const mirrored = mirroredCand ? mirroredCand.slot : null;

    if (nearCenter && team !== null) {
      return {
        valid: false,
        reason: 'Too close to center to mirror',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    if (!this.isWithinFortMargins(primary) || (mirrored && !this.isWithinFortMargins(mirrored))) {
      return {
        valid: false,
        reason: 'Slot must be at least 3 voxels from map edge',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    if (
      primaryCand.surfY < this.waterLevel + 1 ||
      !measurePadSupport(this.grid, primary, this.waterLevel, SLOT_EDGE_MARGIN).buildable
    ) {
      return {
        valid: false,
        reason: 'Pad too steep/submerged — use Flatten (3)',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    if (
      mirroredCand &&
      mirrored &&
      (mirroredCand.surfY < this.waterLevel + 1 ||
        !measurePadSupport(this.grid, mirrored, this.waterLevel, SLOT_EDGE_MARGIN).buildable)
    ) {
      return {
        valid: false,
        reason: 'Mirrored pad too steep/submerged — use Flatten (3)',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    const addedCount = mirrored ? 2 : 1;
    if (this.fortSlots.length + addedCount > MAX_CUSTOM_FORT_SLOTS) {
      return {
        valid: false,
        reason: `Max ${MAX_CUSTOM_FORT_SLOTS} slots`,
        primary,
        mirrored,
        action: 'reject',
      };
    }

    const primaryOverlap = this.findOverlap(primary, this.fortSlots);
    if (primaryOverlap) {
      return {
        valid: false,
        reason: primaryOverlap.isKeep ? 'Overlaps Keep' : 'Overlaps Build Slot',
        primary,
        mirrored,
        action: 'reject',
      };
    }

    if (mirrored) {
      const pairCheb = Math.max(Math.abs(primary.x - mirrored.x), Math.abs(primary.z - mirrored.z));
      if (pairCheb < SLOT_MIN_SEPARATION) {
        return {
          valid: false,
          reason: 'Too close to center to mirror',
          primary,
          mirrored,
          action: 'reject',
        };
      }
      const mirrorOverlap = this.findOverlap(mirrored, this.fortSlots);
      if (mirrorOverlap) {
        return {
          valid: false,
          reason: mirrorOverlap.isKeep ? 'Overlaps Keep' : 'Overlaps Build Slot',
          primary,
          mirrored,
          action: 'reject',
        };
      }
    }

    return {
      valid: true,
      primary,
      mirrored,
      action: 'place',
    };
  }

  private previewBridgeAction(hitPoint: Vec3): FortPlacementPreview {
    const hitSlot = this.findNearestFortSlot(hitPoint, BRIDGE_SNAP_RADIUS);

    if (this.fortBridgeSourceId === null) {
      if (!hitSlot) {
        return {
          valid: false,
          reason: 'Click a Build Slot to start a bridge link',
          primary: null,
          mirrored: null,
          action: 'reject',
        };
      }
      if (hitSlot.isKeep) {
        return {
          valid: false,
          reason: 'Bridge links must start from a Build Slot',
          primary: cloneFortSlot(hitSlot),
          mirrored: null,
          action: 'reject',
        };
      }
      return {
        valid: true,
        primary: cloneFortSlot(hitSlot),
        mirrored: null,
        action: 'select_source',
      };
    }

    const source = this.fortSlots.find((s) => s.id === this.fortBridgeSourceId);
    if (!source) {
      return {
        valid: false,
        reason: 'Click a Build Slot to start a bridge link',
        primary: null,
        mirrored: null,
        action: 'reject',
      };
    }

    if (!hitSlot) {
      return {
        valid: false,
        reason: 'Click a target slot to link',
        primary: null,
        mirrored: null,
        action: 'reject',
      };
    }

    if (hitSlot.id === source.id) {
      return {
        valid: true,
        primary: cloneFortSlot(source),
        mirrored: null,
        action: 'select_source',
      };
    }

    const isUnlink =
      source.bridgeTargetSlotId === hitSlot.id ||
      (!hitSlot.isKeep && hitSlot.bridgeTargetSlotId === source.id);
    const dist = Math.hypot(source.x - hitSlot.x, source.z - hitSlot.z);
    const maxSpan = getFortMaxBridgeSpan(this.grid.sizeX);
    if (!isUnlink && dist > maxSpan) {
      return {
        valid: false,
        reason: `Bridge span too long (${Math.round(dist)}v > max ${maxSpan}v)`,
        primary: cloneFortSlot(hitSlot),
        mirrored: null,
        action: 'reject',
      };
    }

    let mirroredTarget: FortSlotDef | null = null;
    if (this.fortMirrorX) {
      const mSource = this.findMirroredFortSlot(
        source,
        BRIDGE_MIRROR_SNAP_RADIUS,
        isUnlink,
        (s) => !s.isKeep,
      );
      const mTarget = this.findMirroredFortSlot(hitSlot, BRIDGE_MIRROR_SNAP_RADIUS, true);
      const isDistinctMirrorPair =
        mSource !== null &&
        mTarget !== null &&
        mSource.id !== mTarget.id &&
        !(mSource.id === source.id && mTarget.id === hitSlot.id) &&
        !(mSource.id === hitSlot.id && mTarget.id === source.id);
      if (isDistinctMirrorPair) {
        const mDist = Math.hypot(mSource.x - mTarget.x, mSource.z - mTarget.z);
        if (isUnlink || mDist <= maxSpan) {
          mirroredTarget = cloneFortSlot(mTarget);
        }
      }
    }

    return {
      valid: true,
      primary: cloneFortSlot(hitSlot),
      mirrored: mirroredTarget,
      action: isUnlink ? 'unlink' : 'link',
    };
  }

  /**
   * Pure non-mutating hover preview for Fort authoring tools (`fort_keep`, `fort_slot`, `fort_bridge`).
   */
  previewFortPlacement(hitPoint: Vec3): FortPlacementPreview {
    if (this._tool === 'fort_keep') {
      return this.previewKeepAction(hitPoint);
    }
    if (this._tool === 'fort_slot') {
      return this.previewSlotAction(hitPoint);
    }
    if (this._tool === 'fort_bridge') {
      return this.previewBridgeAction(hitPoint);
    }
    return { valid: false, primary: null, mirrored: null, action: 'reject' };
  }

  private removeFortSlotsByIds(idsToRemove: ReadonlySet<string>): void {
    this.fortSlots = this.fortSlots.filter((s) => !idsToRemove.has(s.id));
    for (let i = 0; i < this.fortSlots.length; i++) {
      const s = this.fortSlots[i];
      if (s.bridgeTargetSlotId !== undefined && idsToRemove.has(s.bridgeTargetSlotId)) {
        delete s.bridgeTargetSlotId;
      }
    }
    if (this.fortBridgeSourceId !== null && idsToRemove.has(this.fortBridgeSourceId)) {
      this.fortBridgeSourceId = null;
    }
  }

  /**
   * Places/relocates the selected team's Keep (and mirrored counterpart when `fortMirrorX` is on),
   * or removes an existing Keep clicked within `4.5v`, as one atomic undoable history entry.
   */
  toggleFortKeep(hitPoint: Vec3): FortEditResult {
    const preview = this.previewKeepAction(hitPoint);
    if (!preview.valid || !preview.primary) {
      return { action: 'rejected', reason: preview.reason };
    }

    this.commitStroke();
    const before = cloneFortSlots(this.fortSlots);

    if (preview.action === 'remove') {
      const removeIds = new Set<string>([preview.primary.id]);
      if (preview.mirrored) removeIds.add(preview.mirrored.id);
      this.removeFortSlotsByIds(removeIds);
      recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
      this.fortSlotsVersion++;
      this.history.pushFortSlotsChange(before, this.fortSlots);
      this.dirty = true;
      return {
        action: 'removed',
        primary: preview.primary,
        mirrored: preview.mirrored,
      };
    }

    const replacedTeams = new Set<number>();
    if (preview.primary.ownerTeamIndex !== null) replacedTeams.add(preview.primary.ownerTeamIndex);
    if (preview.mirrored && preview.mirrored.ownerTeamIndex !== null) {
      replacedTeams.add(preview.mirrored.ownerTeamIndex);
    }

    const removedKeepIds = new Set<string>();
    const kept: FortSlotDef[] = [];
    for (let i = 0; i < this.fortSlots.length; i++) {
      const s = this.fortSlots[i];
      if (s.isKeep && s.ownerTeamIndex !== null && replacedTeams.has(s.ownerTeamIndex)) {
        removedKeepIds.add(s.id);
      } else {
        kept.push(s);
      }
    }

    const primary = cloneFortSlot(preview.primary);
    const mirrored = preview.mirrored ? cloneFortSlot(preview.mirrored) : null;
    const newKeepIds = new Set<string>([primary.id]);
    if (mirrored) newKeepIds.add(mirrored.id);

    // Clear dangling bridge links pointing to replaced Keep IDs that are no longer present
    for (let i = 0; i < kept.length; i++) {
      const targetId = kept[i].bridgeTargetSlotId;
      if (targetId && removedKeepIds.has(targetId) && !newKeepIds.has(targetId)) {
        delete kept[i].bridgeTargetSlotId;
      }
    }

    kept.push(primary);
    if (mirrored) kept.push(mirrored);
    this.fortSlots = kept;

    recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
    this.fortSlotsVersion++;
    this.history.pushFortSlotsChange(before, this.fortSlots);
    this.dirty = true;
    return {
      action: 'placed',
      primary: cloneFortSlot(primary),
      mirrored: mirrored ? cloneFortSlot(mirrored) : null,
    };
  }

  /**
   * Places a Build Slot (Team 1–4 or Neutral, plus mirrored counterpart or single centered Neutral
   * slot under `fortMirrorX`), or removes an existing non-Keep slot clicked within `3.5v`.
   */
  toggleFortSlot(hitPoint: Vec3): FortEditResult {
    const preview = this.previewSlotAction(hitPoint);
    if (!preview.valid || !preview.primary) {
      return { action: 'rejected', reason: preview.reason };
    }

    this.commitStroke();
    const before = cloneFortSlots(this.fortSlots);

    if (preview.action === 'remove') {
      const removeIds = new Set<string>([preview.primary.id]);
      if (preview.mirrored) removeIds.add(preview.mirrored.id);
      this.removeFortSlotsByIds(removeIds);
      recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
      this.fortSlotsVersion++;
      this.history.pushFortSlotsChange(before, this.fortSlots);
      this.dirty = true;
      return {
        action: 'removed',
        primary: preview.primary,
        mirrored: preview.mirrored,
      };
    }

    const usedIds = new Set<string>(this.fortSlots.map((s) => s.id));
    const primary = cloneFortSlot(preview.primary);
    primary.id = this.allocateFortSlotId(primary.ownerTeamIndex, usedIds);
    this.fortSlots.push(primary);

    let mirrored: FortSlotDef | null = null;
    if (preview.mirrored) {
      mirrored = cloneFortSlot(preview.mirrored);
      mirrored.id = this.allocateFortSlotId(mirrored.ownerTeamIndex, usedIds);
      this.fortSlots.push(mirrored);
    }

    recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
    this.fortSlotsVersion++;
    this.history.pushFortSlotsChange(before, this.fortSlots);
    this.dirty = true;
    return {
      action: 'placed',
      primary: cloneFortSlot(primary),
      mirrored: mirrored ? cloneFortSlot(mirrored) : null,
    };
  }

  /**
   * Two-click Bridge Link authoring:
   * 1. First click selects a non-Keep Build Slot as `fortBridgeSourceId`.
   * 2. Second click on the same slot cancels; clicking another slot within max bridge span toggles
   *    `source.bridgeTargetSlotId = target.id` (and mirrors `source' -> target'` atomically when
   *    `fortMirrorX` is enabled, supporting shared center islands where `target' === target`).
   */
  clickFortBridge(hitPoint: Vec3): FortEditResult {
    const hitSlot = this.findNearestFortSlot(hitPoint, BRIDGE_SNAP_RADIUS);

    if (this.fortBridgeSourceId === null) {
      if (!hitSlot) {
        return { action: 'rejected', reason: 'Click a Build Slot to start a bridge link' };
      }
      if (hitSlot.isKeep) {
        return { action: 'rejected', reason: 'Bridge links must start from a Build Slot' };
      }
      this.fortBridgeSourceId = hitSlot.id;
      return { action: 'selected_source', primary: cloneFortSlot(hitSlot) };
    }

    const source = this.fortSlots.find((s) => s.id === this.fortBridgeSourceId);
    if (!source) {
      this.fortBridgeSourceId = null;
      return { action: 'rejected', reason: 'Selected bridge source no longer exists' };
    }

    if (!hitSlot) {
      return { action: 'rejected', reason: 'Click a target slot to link' };
    }

    if (hitSlot.id === source.id) {
      this.fortBridgeSourceId = null;
      return { action: 'cancelled', primary: cloneFortSlot(source) };
    }

    const isUnlink =
      source.bridgeTargetSlotId === hitSlot.id ||
      (!hitSlot.isKeep && hitSlot.bridgeTargetSlotId === source.id);
    const dist = Math.hypot(source.x - hitSlot.x, source.z - hitSlot.z);
    const maxSpan = getFortMaxBridgeSpan(this.grid.sizeX);
    if (!isUnlink && dist > maxSpan) {
      return {
        action: 'rejected',
        reason: `Bridge span too long (${Math.round(dist)}v > max ${maxSpan}v)`,
      };
    }

    this.commitStroke();
    const before = cloneFortSlots(this.fortSlots);

    let mirroredSource: FortSlotDef | null = null;
    if (this.fortMirrorX) {
      const mSource = this.findMirroredFortSlot(
        source,
        BRIDGE_MIRROR_SNAP_RADIUS,
        isUnlink,
        (s) => !s.isKeep,
      );
      const mTarget = this.findMirroredFortSlot(hitSlot, BRIDGE_MIRROR_SNAP_RADIUS, true);
      const isDistinctMirrorPair =
        mSource !== null &&
        mTarget !== null &&
        mSource.id !== mTarget.id &&
        !(mSource.id === source.id && mTarget.id === hitSlot.id) &&
        !(mSource.id === hitSlot.id && mTarget.id === source.id);
      if (isDistinctMirrorPair) {
        const mDist = Math.hypot(mSource.x - mTarget.x, mSource.z - mTarget.z);
        if (isUnlink) {
          let mirrorCleared = false;
          if (mSource.bridgeTargetSlotId === mTarget.id) {
            delete mSource.bridgeTargetSlotId;
            mirrorCleared = true;
          }
          if (!mTarget.isKeep && mTarget.bridgeTargetSlotId === mSource.id) {
            delete mTarget.bridgeTargetSlotId;
            mirrorCleared = true;
          }
          if (mirrorCleared) {
            mirroredSource = mSource;
          }
        } else if (mDist <= maxSpan) {
          mSource.bridgeTargetSlotId = mTarget.id;
          mirroredSource = mSource;
        }
      }
    }

    if (isUnlink) {
      if (source.bridgeTargetSlotId === hitSlot.id) {
        delete source.bridgeTargetSlotId;
      }
      if (!hitSlot.isKeep && hitSlot.bridgeTargetSlotId === source.id) {
        delete hitSlot.bridgeTargetSlotId;
      }
    } else {
      source.bridgeTargetSlotId = hitSlot.id;
    }

    this.fortBridgeSourceId = null;
    recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
    this.fortSlotsVersion++;
    this.history.pushFortSlotsChange(before, this.fortSlots);
    this.dirty = true;
    return {
      action: isUnlink ? 'unlinked' : 'linked',
      primary: cloneFortSlot(source),
      mirrored: mirroredSource ? cloneFortSlot(mirroredSource) : null,
    };
  }

  /** Clears all Fort markers atomically (undoable via Ctrl+Z) and resets `fortBridgeSourceId`. */
  clearFortSlots(): boolean {
    this.fortBridgeSourceId = null;
    if (this.fortSlots.length === 0) return false;

    this.commitStroke();
    const before = cloneFortSlots(this.fortSlots);
    this.fortSlots = [];
    this.fortSlotsVersion++;
    this.history.pushFortSlotsChange(before, this.fortSlots);
    this.dirty = true;
    return true;
  }

  /**
   * Loads one of the 3 Fort Arena templates (`twin_citadels`, `siege_causeway`, `highland_bastion`)
   * with bare Keep plateaus, populated markers & spawns, as a single undoable RLE snapshot.
   */
  loadFortTemplate(template: FortTemplateId, teamCount: 2 | 3 | 4 = 2, seed?: string): void {
    if (this.grid.strip) return;
    this.commitStroke();
    const before = EditorHistory.captureSnapshot(this);

    const arena = generateFortArena(
      seed ?? `fort-${template}-${teamCount}`,
      template,
      this.biome,
      this.mapSize,
      teamCount,
    );
    this.grid.rawData().set(arena.grid.rawData());
    this.grid.structureColumns = arena.grid.structureColumns;
    this.grid.markAllDirty();

    this.waterLevel = clamp(arena.waterLevel, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX);
    this.fortSlots = cloneFortSlots(arena.slots);
    recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
    this.fortSlotSeq = computeNextFortSlotSeq(this.fortSlots);
    this.spawns = buildSpawnsFromFortAnchors(arena.teamSpawnAnchors);
    this.spawnSeq = computeNextSpawnSeq(this.spawns);
    this.fortBridgeSourceId = null;
    this.fortSlotsVersion++;

    const after = EditorHistory.captureSnapshot(this);
    this.history.pushSnapshot(before, after);
    this.dirty = true;
  }

  /** One undo step that drops every pin and Fort marker and lets `fill` lay new terrain. */
  private replaceTerrain(fill: () => void): void {
    this.commitStroke();
    const before = EditorHistory.captureSnapshot(this);
    this.spawns = [];
    this.fortSlots = [];
    this.fortBridgeSourceId = null;
    this.fortSlotsVersion++;
    fill();
    this.history.pushSnapshot(before, EditorHistory.captureSnapshot(this));
    this.dirty = true;
  }

  private dropHiddenTool(): void {
    if (this.grid.strip && HIDDEN_ON_STRIPS.has(this._tool)) this.setTool('add');
  }

  /** Swaps between a 3D island and a side view strip of the same size and biome: a new map, one undo step. */
  setView(view: 'side' | '3d', seed: string): void {
    const strip = view === 'side';
    if (strip === this.grid.strip) return;
    this.cancelBox();
    this.cancelCapture();
    this.mirrorPicking = false;
    this.replaceTerrain(() => {
      this.mapId = null; // saving must not overwrite the map of the other kind
      const preset = presetFor(strip, this.mapSize);
      this.grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ, { strip });
      this.waterLevel = preset.initialWaterLevel;
      if (strip) this.generateStripTerrain('random', seed);
      else generateIsland(this.grid, { seed, preset: DEFAULT_ISLAND_PRESET, biome: this.biome, waterLevel: this.waterLevel });
    });
    this.dropHiddenTool();
  }

  private generateStripTerrain(style: StripStyleChoice, seed: string): void {
    generateStrip(this.grid, {
      seed,
      style: resolveStripStyle(style, seed),
      biome: this.biome,
      waterLevel: this.waterLevel,
    });
  }

  /** Roll on a side view map, one undo step. */
  applyStripTemplate(style: StripStyleChoice, seed: string): void {
    if (!this.grid.strip) return;
    this.replaceTerrain(() => this.generateStripTerrain(style, seed));
  }

  /** Replaces the island with a procedural or country preset as an undoable RLE snapshot. */
  applyProceduralTemplate(
    preset: IslandPreset,
    biome: BiomeId,
    seed: string,
    countryMap?: CountryMapConfig,
  ): void {
    if (this.grid.strip) return;
    this.commitStroke();
    const before = EditorHistory.captureSnapshot(this);
    this.biome = biome;
    this.spawns = [];
    this.fortSlots = [];
    this.fortBridgeSourceId = null;
    this.fortSlotsVersion++;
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
    this.fortSlots = [];
    this.fortBridgeSourceId = null;
    this.fortSlotsVersion++;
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
    this.fortSlots = [];
    this.fortBridgeSourceId = null;
    this.fortSlotsVersion++;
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
    const next = clamp(y, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX);
    if (next === this.waterLevel) return;
    this.waterLevel = next;
    if (this.fortSlots.length > 0) {
      this.syncFortSlotsToTerrain();
    }
  }

  /** Commits a water level change into `EditorHistory` when `beforeY !== afterY`. */
  commitWaterLevel(beforeY: number, afterY: number): void {
    const clampedBefore = Number.isFinite(beforeY)
      ? clamp(beforeY, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
      : this.waterLevel;
    const clampedAfter = Number.isFinite(afterY)
      ? clamp(afterY, CUSTOM_WATER_MIN, CUSTOM_WATER_MAX)
      : this.waterLevel;

    const prevWater = this.waterLevel;
    this.waterLevel = clampedAfter;
    if (clampedBefore !== clampedAfter) {
      this.history.pushWater(clampedBefore, clampedAfter);
      this.dirty = true;
    }
    if (this.fortSlots.length > 0 && (prevWater !== clampedAfter || clampedBefore !== clampedAfter)) {
      this.syncFortSlotsToTerrain();
    }
  }

  /**
   * Returns true if center-copying into `nextSize` would crop any solid terrain above `waterLevel`
   * outside the target editable interior (`nx ∈ [1 .. sizeX - 2]`, `nz ∈ [1 .. sizeZ - 2]`, `y <= sizeY - 3`).
   */
  wouldCropSolidTerrain(nextSize: MapSizeId): boolean {
    const nextPreset = presetFor(this.grid.strip, nextSize);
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
    const offsetZ = this.grid.strip ? 0 : Math.floor((nextPreset.sizeZ - oldZ) / 2);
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
        const zCropped = !this.grid.strip && (nz < 1 || nz > maxInteriorZ);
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
   * never produces uncarvable edge or ceiling walls), translates Spawn Pins & Fort slots by the
   * center offset (dropping any out-of-bounds markers), and pushes one undoable snapshot step.
   */
  resizeMapSize(nextSize: MapSizeId): boolean {
    if (nextSize === this.mapSize) {
      return false;
    }

    this.commitStroke();
    const before = EditorHistory.captureSnapshot(this);
    const oldGrid = this.grid;
    const strip = oldGrid.strip;
    const nextPreset = presetFor(strip, nextSize);
    const newGrid = new VoxelGrid(nextPreset.sizeX, nextPreset.sizeY, nextPreset.sizeZ, { strip });
    fillBlankOcean(newGrid);
    // An inside map stays closed: solid rock around what is kept, in a new shell. The old shell stays behind.
    const roofed = oldGrid.roofed;
    const shell = roofed ? 1 : 0;
    if (roofed) newGrid.rawData().fill(VoxelMaterial.ROCK, nextPreset.sizeX * nextPreset.sizeZ);

    const offsetX = Math.floor((nextPreset.sizeX - oldGrid.sizeX) / 2);
    // A strip is the same at every depth: all of its slices move as they are
    const offsetZ = strip ? 0 : Math.floor((nextPreset.sizeZ - oldGrid.sizeZ) / 2);
    const copyY = Math.min(oldGrid.sizeY - shell, nextPreset.sizeY - 2);
    const srcStartX = Math.max(shell, 1 - offsetX);
    const srcEndX = Math.min(oldGrid.sizeX - shell, nextPreset.sizeX - 1 - offsetX);
    const srcStartZ = strip ? 0 : Math.max(0, 1 - offsetZ);
    const srcEndZ = strip ? oldGrid.sizeZ : Math.min(oldGrid.sizeZ, nextPreset.sizeZ - 1 - offsetZ);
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

    if (roofed) sealShell(newGrid);

    const marks = oldGrid.structureColumns;
    if (marks && rowLen > 0) {
      const moved = new Uint8Array(newGrid.sizeX * newGrid.sizeZ);
      for (let sz = srcStartZ; sz < srcEndZ; sz++) {
        const from = sz * oldGrid.sizeX + srcStartX;
        moved.set(marks.subarray(from, from + rowLen), (sz + offsetZ) * newGrid.sizeX + srcStartX + offsetX);
      }
      newGrid.structureColumns = moved;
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

    const translatedFortSlots: FortSlotDef[] = [];
    const survivingFortIds = new Set<string>();
    for (let i = 0; i < this.fortSlots.length; i++) {
      const s = this.fortSlots[i];
      const nx = Math.floor(s.x) + offsetX;
      const nz = Math.floor(s.z) + offsetZ;
      const margin = s.isKeep ? KEEP_EDGE_MARGIN : SLOT_EDGE_MARGIN;
      const ny = clamp(Math.floor(s.y), 2, nextPreset.sizeY - 2);
      if (
        nx >= margin &&
        nx <= nextPreset.sizeX - 1 - margin &&
        nz >= margin &&
        nz <= nextPreset.sizeZ - 1 - margin
      ) {
        const cloned = cloneFortSlot(s);
        cloned.x = nx;
        cloned.y = ny;
        cloned.z = nz;
        translatedFortSlots.push(cloned);
        survivingFortIds.add(cloned.id);
      }
    }
    for (let i = 0; i < translatedFortSlots.length; i++) {
      const targetId = translatedFortSlots[i].bridgeTargetSlotId;
      if (targetId && !survivingFortIds.has(targetId)) {
        delete translatedFortSlots[i].bridgeTargetSlotId;
      }
    }

    this.grid = newGrid;
    this.mapSize = nextSize;
    this.spawns = translatedSpawns;
    this.fortSlots = translatedFortSlots;
    this.fortBridgeSourceId = null;
    if (this.fortSlots.length > 0) {
      this.syncFortSlotsToTerrain();
    } else {
      this.fortSlotsVersion++;
    }
    this.history.pushSnapshot(before, EditorHistory.captureSnapshot(this));
    this.dirty = true;
    return true;
  }

  private applyPostHistorySync(result: HistoryApplyResult): void {
    if (!result.applied) return;
    this.fortBridgeSourceId = null;
    if (result.gridChanged || result.waterChanged) {
      if (this.fortSlots.length > 0 || result.fortSlotsChanged) {
        this.syncFortSlotsToTerrain();
      }
    } else if (result.fortSlotsChanged) {
      recomputeFortSlotNeighbors(this.fortSlots, this.grid, this.waterLevel);
      this.fortSlotsVersion++;
    }
    this.dirty = true;
  }

  /** Undoes the most recent history entry, syncs Fort slots/links, and marks the session dirty. */
  undo(): HistoryApplyResult {
    this.cancelBox();
    this.commitStroke();
    const result = this.history.undo(this);
    this.applyPostHistorySync(result);
    this.dropHiddenTool();
    return result;
  }

  /** Redoes the most recently undone history entry, syncs Fort slots/links, and marks dirty. */
  redo(): HistoryApplyResult {
    this.cancelBox();
    this.commitStroke();
    const result = this.history.redo(this);
    this.applyPostHistorySync(result);
    this.dropHiddenTool();
    return result;
  }

  /** Serializes the current session and voxel grid into a `.cbmap` `CustomMapData` object. */
  toCustomMapData(idOverride?: string): CustomMapData {
    const id = idOverride ?? this.mapId ?? `custom_${Date.now().toString(36)}`;
    const hasFortSlots = this.fortSlots.length > 0;
    return serializeCustomMap({
      id,
      name: this.name,
      mapSize: this.mapSize,
      biome: this.biome,
      waterLevel: this.waterLevel,
      spawns: this.spawns,
      grid: this.grid,
      fortSlots: hasFortSlots ? this.fortSlots : undefined,
      fortTeamCount: hasFortSlots ? this.getFortValidation().teamCount : undefined,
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
      fortSlots: map.fortSlots,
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
