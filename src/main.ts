import './style.css';
import * as THREE from 'three';
import { SoundEngine } from './audio/SoundEngine';
import { CountryballMesh } from './render/CountryballMesh';
import { DioramaScene } from './render/DioramaScene';
import { EditorRenderer } from './render/EditorRenderer';
import { EffectsRenderer } from './render/EffectsRenderer';
import { HybridCamera } from './render/HybridCamera';
import { NameplateSprite } from './render/NameplateSprite';
import { CpuPlanner } from './sim/ai/CpuPlanner';
import { EditorSession } from './sim/editor/EditorSession';
import type { EditorToolId } from './sim/editor/VoxelBrush';
import { BRIDGE_SHAPE_ORDER, validateBridgePlacement } from './sim/game/BridgeBuilder';
import { MatchEngine } from './sim/game/MatchEngine';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  getMapSizePreset,
  type BridgeShape,
  type CustomSpawnPin,
  type MapSizeId,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type Vec3,
  type WeaponId,
} from './sim/game/Types';
import { QUICK_BAR_WEAPONS } from './sim/game/Weapons';
import { raycastUnits, raycastVoxels } from './sim/physics/VoxelRaycast';
import { generateIsland } from './sim/voxel/IslandGenerator';
import { hasRoofOverhead, VoxelGrid } from './sim/voxel/VoxelGrid';
import { CustomMapStore, generateMapId, slugifyMapName } from './storage/CustomMapStore';
import { EditorOverlay } from './ui/EditorOverlay';
import { EndOverlay } from './ui/EndOverlay';
import { MatchHud } from './ui/MatchHud';
import { SetupOverlay, type PreviewParams } from './ui/SetupOverlay';
import { SpeechBubbles } from './ui/SpeechBubbles';

const MAX_FRAME_DT = 0.1;
const MAX_ACCUMULATOR = FIXED_DT * 6;
const PLACEMENT_CLICK_DRAG_PX = 6;
const PLACEMENT_RAY_MAX_DIST = 420;
const EDITOR_RAY_MAX_DIST = 480;
const CREATIVE_BLOCK_REACH = 48;
const CREATIVE_BRUSH_REACH = 72;
const CREATIVE_REPEAT_INTERVAL = 0.16;
const POINTER_LOCK_SETTLE_MS = 40;
const POINTER_LOCK_MAX_DELTA = 120;
const DOUBLE_TAP_W_MS = 280;
const EDITOR_PAN_SPEED = 46;
const EDITOR_ELEV_SPEED = 24;
const EDITOR_MIN_CAMERA_DIST = 14;
const DEFAULT_MIN_CAMERA_DIST = 22;
const SPAWN_HOVER_RADIUS = 1.8;
const AIRSTRIKE_ROTATE_STEP = Math.PI / 6;
const SNIPER_RANGE_MAX_DIST = 105;
const FPS_EYE_OFFSET_Y = 0.35;

const EDITOR_TOOL_HOTKEYS: readonly EditorToolId[] = [
  'add',
  'carve',
  'tunnel',
  'paint',
  'raise',
  'flatten',
  'spawn',
];

const EDITOR_MATERIALS: readonly VoxelMaterial[] = [
  VoxelMaterial.GRASS,
  VoxelMaterial.DIRT,
  VoxelMaterial.ROCK,
  VoxelMaterial.SAND,
  VoxelMaterial.SNOW,
  VoxelMaterial.CHARRED,
];

const EDITOR_MATERIAL_NAMES: Record<number, string> = {
  [VoxelMaterial.GRASS]: 'Grass',
  [VoxelMaterial.DIRT]: 'Dirt',
  [VoxelMaterial.ROCK]: 'Rock',
  [VoxelMaterial.SAND]: 'Sand',
  [VoxelMaterial.SNOW]: 'Snow',
  [VoxelMaterial.CHARRED]: 'Charred',
};

const KEY_AIM_YAW_SPEED = 1.65;
const KEY_AIM_PITCH_SPEED = 1.25;
const HUSSAR_YAW_RATE = 2.4;
const HUSSAR_PITCH_RATE = 1.9;
const BEHIND_DRAG_YAW_SENSITIVITY = 0.0065;
const BEHIND_DRAG_PITCH_SENSITIVITY = 0.0055;
const FPS_DRAG_YAW_SENSITIVITY = 0.0045;
const FPS_DRAG_PITCH_SENSITIVITY = 0.0040;

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

const GAME_PREVENT_DEFAULT_CODES = new Set<string>([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Backspace',
]);

type AppMode = 'setup' | 'editor' | 'match';
type PlacementMode = 'airstrike' | 'napalm_strike' | 'homing' | 'teleport' | 'girder' | null;

interface PlacementRayHit {
  point: Vec3;
  normal: Vec3;
  voxel?: Vec3;
  fromSeaPlane?: boolean;
}

function isTabletopForcedWeapon(weaponId: WeaponId): boolean {
  return (
    weaponId === 'airstrike' ||
    weaponId === 'napalm_strike' ||
    weaponId === 'teleport' ||
    weaponId === 'girder'
  );
}

const RANDOM_SEED_WORDS = [
  'clay',
  'plunger',
  'island',
  'voxel',
  'bork',
  'fjord',
  'atoll',
  'mesa',
  'kurwa',
  'potassium',
] as const;

interface UnitVisual {
  mesh: CountryballMesh;
  nameplate: NameplateSprite;
}

interface DragState {
  active: boolean;
  pointerId: number;
  button: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  totalDist: number;
  shift: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function cloneMatchConfig(config: MatchConfig): MatchConfig {
  return {
    ...config,
    customSpawns: config.customSpawns
      ? config.customSpawns.map((pin) => ({ ...pin }))
      : undefined,
    teams: config.teams.map((t) => ({
      ...t,
      nations: [...t.nations],
    })),
  };
}

function generateRandomSeed(): string {
  const word = RANDOM_SEED_WORDS[Math.floor(Math.random() * RANDOM_SEED_WORDS.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${word}-${num}`;
}

function isEditableElementFocused(target: EventTarget | null): boolean {
  const check = (node: unknown): boolean => {
    if (!(node instanceof HTMLElement)) return false;
    const tag = node.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      return true;
    }
    return node.isContentEditable;
  };
  return check(target) || check(document.activeElement);
}

function bootstrap(): void {
  const appRoot = document.getElementById('app') ?? document.body;

  // Core rendering, camera, audio, storage, and UI subsystems
  const diorama = new DioramaScene(appRoot);
  const effects = new EffectsRenderer();
  diorama.scene.add(effects.group);

  const editorRenderer = new EditorRenderer();
  diorama.scene.add(editorRenderer.group);

  const unitGroup = new THREE.Group();
  unitGroup.name = 'units-root';
  diorama.scene.add(unitGroup);

  const hybridCamera = new HybridCamera();
  const sound = new SoundEngine();
  const speechBubbles = new SpeechBubbles(appRoot);
  const customMapStore = new CustomMapStore();

  // Mode & world/editor/match state
  let appMode: AppMode = 'setup';
  let previewGrid = new VoxelGrid();
  let previewParams: PreviewParams = {
    seed: 'clay-1914',
    preset: 'archipelago',
    biome: 'temperate',
    mapSize: 'medium',
  };
  let previewGridDirty = false;

  let editorSession: EditorSession | null = null;
  let editorXrayEnabled = false;
  let editorHoverHit: PlacementRayHit | null = null;
  let editorFlattenY: number | null = null;
  let editorSculpting = false;
  let pointerOverCanvas = false;
  let editorCreativeFly = false;
  let editorFastFly = false;
  let wSprintActive = false;
  let lastWTapMs = 0;
  let creativeRadius = 0;
  let orbitRadius = 3;
  let pointerLockedAtMs = 0;
  let creativeHoldButton: 0 | 2 | null = null;
  let creativeRepeatTimer = 0;

  let selectedSetupCustomMapId: string | null = null;
  let activeCustomGridTemplate: VoxelGrid | null = null;
  let activeCustomSpawns: CustomSpawnPin[] | null = null;
  let activeCustomWaterLevel: number | undefined = undefined;
  let activeCustomMapId: string | undefined = undefined;
  let activeCustomMapName: string | undefined = undefined;

  let engine: MatchEngine | null = null;
  let lastMatchConfig: MatchConfig | null = null;
  let lastViewerTeamIndex: number | null = null;
  let cpuPlanner = new CpuPlanner();
  let wasCpuThinking = false;
  let paused = false;
  let matchOverShown = false;

  const unitVisuals = new Map<string, UnitVisual>();

  // Input controller state
  const heldKeys = new Set<string>();
  let pendingJump = false;
  let shiftDragged = false;
  let spaceReleaseSuppressed = false;
  let pendingAimDeltaYaw = 0;
  let pendingAimDeltaPitch = 0;

  let airstrikeSweepYaw = 0;
  let bridgeYaw = 0;
  let bridgeShapeIdx = 0;
  const getCurrentBridgeShape = (): BridgeShape => BRIDGE_SHAPE_ORDER[bridgeShapeIdx];
  let placementHoverHit: PlacementRayHit | null = null;
  let lastPointerClient: { x: number; y: number } | null = null;

  const dragState: DragState = {
    active: false,
    pointerId: -1,
    button: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    totalDist: 0,
    shift: false,
  };

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const tmpCameraDir = new THREE.Vector3();

  // Fixed-timestep clock state
  let simAccumulator = 0;
  let elapsedTime = 0;
  let lastFrameMs = performance.now();

  // Helper predicates
  const isHumanTurn = (): boolean => {
    if (!engine) return false;
    const team = engine.teams[engine.activeTeamIndex];
    return Boolean(team && !team.isCpu);
  };

  const isHumanActing = (): boolean => {
    return (
      engine !== null &&
      !paused &&
      !endOverlay.isOpen() &&
      engine.phase === 'ACTING' &&
      isHumanTurn()
    );
  };

  const isHumanControlling = (): boolean => {
    return (
      engine !== null &&
      !paused &&
      !endOverlay.isOpen() &&
      (engine.phase === 'ACTING' || engine.phase === 'RETREAT') &&
      isHumanTurn()
    );
  };

  const getPlacementMode = (): PlacementMode => {
    if (!isHumanActing() || !engine || engine.activeTool !== null) return null;
    if (engine.selectedWeapon === 'airstrike') return 'airstrike';
    if (engine.selectedWeapon === 'napalm_strike') return 'napalm_strike';
    if (engine.selectedWeapon === 'homing' || engine.selectedWeapon === 'falcon') return 'homing';
    if (engine.selectedWeapon === 'teleport') return 'teleport';
    if (engine.selectedWeapon === 'girder' && !engine.bridgeUsedThisTurn) return 'girder';
    return null;
  };

  const resetInputState = (): void => {
    heldKeys.clear();
    pendingJump = false;
    shiftDragged = false;
    spaceReleaseSuppressed = false;
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;
    placementHoverHit = null;
    dragState.active = false;
    dragState.pointerId = -1;
    dragState.button = -1;
    dragState.totalDist = 0;
  };

  const cancelActiveCharge = (): void => {
    if (!engine || !engine.isCharging) return;
    engine.cancelCharge();
    if (heldKeys.has('Space')) {
      spaceReleaseSuppressed = true;
    }
    sound.updateChargeHum(false, 0);
  };

  const disposeUnitVisuals = (): void => {
    for (const visual of unitVisuals.values()) {
      unitGroup.remove(visual.mesh.root);
      unitGroup.remove(visual.nameplate.sprite);
      visual.mesh.dispose();
      visual.nameplate.dispose();
    }
    unitVisuals.clear();
  };

  const ensureBoardSize = (mapSize?: MapSizeId, baseWaterLevel?: number) => {
    const preset = getMapSizePreset(mapSize);
    const targetWater = baseWaterLevel ?? preset.initialWaterLevel;
    const cur = diorama.getBoardSize();
    if (cur.sizeX !== preset.sizeX || cur.sizeY !== preset.sizeY || cur.sizeZ !== preset.sizeZ) {
      diorama.resizeBoard(preset.sizeX, preset.sizeY, preset.sizeZ, targetWater);
    } else {
      diorama.setBaseWaterLevel(targetWater);
    }
    hybridCamera.setBoardSize(
      preset.sizeX,
      preset.sizeY,
      preset.sizeZ,
      preset.maxOrbitDistance,
      preset.setupOrbitDistance,
    );
    return preset;
  };

  const clearCustomMapMatchTemplate = (): void => {
    activeCustomGridTemplate = null;
    activeCustomSpawns = null;
    activeCustomWaterLevel = undefined;
    activeCustomMapId = undefined;
    activeCustomMapName = undefined;
  };

  const isEditorPointerLocked = (): boolean => {
    return document.pointerLockElement === diorama.canvas;
  };

  const exitPointerLockSafe = (): void => {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore browser/headless Pointer Lock exit errors
    }
  };

  const commitActiveEditorStroke = (): void => {
    if (editorSession && (editorSculpting || creativeHoldButton !== null)) {
      editorSession.commitStroke();
    }
    editorSculpting = false;
    creativeHoldButton = null;
    creativeRepeatTimer = 0;
    editorFlattenY = null;
  };

  const setEditorCreativeMode = (enabled: boolean): void => {
    if (!editorSession || appMode !== 'editor') return;
    if (editorCreativeFly === enabled) return;

    commitActiveEditorStroke();
    editorFastFly = false;
    wSprintActive = false;

    if (enabled) {
      orbitRadius = editorSession.radius;
      editorSession.radius = creativeRadius;
      editorCreativeFly = true;
      hybridCamera.setEditorFlyMode(true, diorama.camera);
    } else {
      creativeRadius = editorSession.radius;
      editorSession.radius = orbitRadius;
      editorCreativeFly = false;
      exitPointerLockSafe();
      hybridCamera.setEditorFlyMode(false, diorama.camera);
    }
    editorHoverHit = null;
  };

  const recenterEditorCamera = (center: Vec3): void => {
    if (!editorSession) return;
    if (editorCreativeFly) {
      hybridCamera.setEditorFlyMode(false);
      hybridCamera.recenter(center);
      hybridCamera.update(diorama.camera, null, editorSession.grid, 0);
      hybridCamera.setEditorFlyMode(true, diorama.camera);
    } else {
      hybridCamera.recenter(center);
    }
  };

  const leaveEditorVisuals = (): void => {
    commitActiveEditorStroke();
    exitPointerLockSafe();
    editorCreativeFly = false;
    editorFastFly = false;
    wSprintActive = false;
    editorHoverHit = null;
    editorXrayEnabled = false;
    hybridCamera.setEditorFlyMode(false);
    editorRenderer.updateBlockCursor(false, null, null, VoxelMaterial.GRASS);
    editorRenderer.setVisible(false);
    editorOverlay.hide();
    hybridCamera.setMinDistance(DEFAULT_MIN_CAMERA_DIST);
    diorama.fogTexture.setCutaway(false);
  };

  const buildPreviewIsland = (params: PreviewParams): void => {
    const preset = ensureBoardSize(params.mapSize);
    previewParams = { ...params };
    previewGrid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ);
    diorama.mesher.setBiome(params.biome);
    generateIsland(previewGrid, {
      seed: params.seed,
      preset: params.preset,
      biome: params.biome,
      waterLevel: preset.initialWaterLevel,
    });
    diorama.mesher.syncDirtyChunks(previewGrid);
    diorama.setWaterLevel(preset.initialWaterLevel, true);
    diorama.fogTexture.setEnabled(false);
    diorama.fogTexture.setCutaway(false);
    diorama.fogTexture.resetImmediate(null);
    previewGridDirty = false;
  };

  const refreshSetupCustomMaps = (selectedId: string | null = selectedSetupCustomMapId): void => {
    const maps = customMapStore.listMaps();
    const validSelected =
      selectedId !== null && maps.some((m) => m.id === selectedId) ? selectedId : null;
    selectedSetupCustomMapId = validSelected;
    setupOverlay.setCustomMaps(maps, validSelected);
  };

  const loadSetupCustomMapPreview = (mapId: string): boolean => {
    const loaded = customMapStore.loadMap(mapId);
    if (!loaded.ok) {
      selectedSetupCustomMapId = null;
      clearCustomMapMatchTemplate();
      refreshSetupCustomMaps(null);
      buildPreviewIsland(setupOverlay.getPreviewParams());
      return false;
    }

    selectedSetupCustomMapId = loaded.map.id;
    activeCustomGridTemplate = loaded.grid;
    activeCustomSpawns = loaded.map.spawns.map((pin) => ({ ...pin }));
    activeCustomWaterLevel = loaded.map.waterLevel;
    activeCustomMapId = loaded.map.id;
    activeCustomMapName = loaded.map.name;

    previewGrid = loaded.grid;
    previewGridDirty = true;

    ensureBoardSize(loaded.map.mapSize, loaded.map.waterLevel);
    diorama.mesher.setBiome(loaded.map.biome);
    loaded.grid.markAllDirty();
    diorama.mesher.syncDirtyChunks(loaded.grid);
    diorama.setWaterLevel(loaded.map.waterLevel, true);
    diorama.fogTexture.setEnabled(false);
    diorama.fogTexture.setCutaway(false);
    diorama.fogTexture.resetImmediate(null);
    return true;
  };

  const syncAllUnitVisuals = (
    time: number,
    activeUnitOpacity: number,
    hideActiveIndicators = false,
    viewerTeam: number | null = null,
  ): void => {
    if (!engine) return;
    const activeBuffs = {
      overcharge: engine.damageMultiplier > 1,
      lowGravity: engine.lowGravityActive,
    };
    for (const unit of engine.units) {
      const visual = unitVisuals.get(unit.id);
      if (!visual) continue;

      const visibleByFog = engine.fog.isUnitVisibleToTeam(viewerTeam, unit);
      if (!unit.alive || !visibleByFog) {
        visual.mesh.root.visible = false;
        visual.nameplate.sprite.visible = false;
        continue;
      }

      const isActive = unit.id === engine.activeUnitId;
      const opacity = isActive ? activeUnitOpacity : 1.0;
      visual.mesh.sync(
        unit,
        isActive,
        time,
        opacity,
        isActive && hideActiveIndicators,
        activeBuffs,
      );

      const showNameplate = !(isActive && hideActiveIndicators);
      visual.nameplate.sprite.visible = showNameplate;
      if (showNameplate) {
        visual.nameplate.update(unit.hp, isActive);
        visual.nameplate.sprite.position.set(
          unit.pos.x,
          unit.pos.y + unit.capsuleHeight - UNIT_COLLISION_RADIUS + 1.15,
          unit.pos.z,
        );
      }
    }
  };

  const raycastPlacementSurface = (
    clientX: number,
    clientY: number,
    includeUnits: boolean,
  ): PlacementRayHit | null => {
    if (!engine) return null;
    const rect = diorama.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }

    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, diorama.camera);

    const origin: Vec3 = {
      x: raycaster.ray.origin.x,
      y: raycaster.ray.origin.y,
      z: raycaster.ray.origin.z,
    };
    const dir: Vec3 = {
      x: raycaster.ray.direction.x,
      y: raycaster.ray.direction.y,
      z: raycaster.ray.direction.z,
    };

    const voxelHit = raycastVoxels(engine.grid, origin, dir, PLACEMENT_RAY_MAX_DIST);

    if (includeUnits) {
      const viewerTeam = engine.getViewerTeamIndex();
      const visibleUnits = engine.units.filter(
        (u) => u.alive && engine!.fog.isUnitVisibleToTeam(viewerTeam, u),
      );
      const maxUnitDist = voxelHit.hit ? voxelHit.distance : PLACEMENT_RAY_MAX_DIST;
      const unitHit = raycastUnits(
        visibleUnits,
        origin,
        dir,
        maxUnitDist,
        engine.activeUnitId ?? undefined,
      );
      if (unitHit !== null) {
        return {
          point: unitHit.point,
          normal: { x: 0, y: 1, z: 0 },
        };
      }
    }

    return voxelHit.hit ? { point: voxelHit.point, normal: voxelHit.normal } : null;
  };

  const intersectHorizontalPlane = (
    origin: Vec3,
    dir: Vec3,
    planeY: number,
    grid: VoxelGrid,
    allowOuterMargin: boolean,
    maxDist: number = EDITOR_RAY_MAX_DIST,
  ): PlacementRayHit | null => {
    if (Math.abs(dir.y) < 1e-5) return null;
    const t = (planeY - origin.y) / dir.y;
    if (t <= 0 || t > maxDist) return null;

    const px = origin.x + dir.x * t;
    const pz = origin.z + dir.z * t;
    const margin = allowOuterMargin ? 12 : 0;
    if (
      px < -margin ||
      px > grid.sizeX + margin ||
      pz < -margin ||
      pz > grid.sizeZ + margin
    ) {
      return null;
    }

    return {
      point: {
        x: clamp(px, 1, grid.sizeX - 2),
        y: planeY,
        z: clamp(pz, 1, grid.sizeZ - 2),
      },
      normal: { x: 0, y: 1, z: 0 },
      fromSeaPlane: true,
    };
  };

  const raycastEditorFromNdc = (
    ndcX: number,
    ndcY: number,
    maxDist: number,
    allowSeaFallback: boolean,
  ): PlacementRayHit | null => {
    if (!editorSession) return null;
    pointerNdc.set(ndcX, ndcY);
    raycaster.setFromCamera(pointerNdc, diorama.camera);

    const origin: Vec3 = {
      x: raycaster.ray.origin.x,
      y: raycaster.ray.origin.y,
      z: raycaster.ray.origin.z,
    };
    const dir: Vec3 = {
      x: raycaster.ray.direction.x,
      y: raycaster.ray.direction.y,
      z: raycaster.ray.direction.z,
    };

    // Locked horizontal plane while actively dragging Flatten
    if (editorSession.tool === 'flatten' && editorFlattenY !== null) {
      return intersectHorizontalPlane(origin, dir, editorFlattenY, editorSession.grid, true, maxDist);
    }

    const voxelHit = raycastVoxels(editorSession.grid, origin, dir, maxDist);

    // Blank Ocean / submerged seabed fallback: project onto y = Math.floor(waterLevel)
    if (allowSeaFallback && (!voxelHit.hit || voxelHit.point.y < editorSession.waterLevel)) {
      const seaHit = intersectHorizontalPlane(
        origin,
        dir,
        Math.floor(editorSession.waterLevel),
        editorSession.grid,
        false,
        maxDist,
      );
      if (seaHit) {
        return seaHit;
      }
    }

    return voxelHit.hit
      ? { point: voxelHit.point, normal: voxelHit.normal, voxel: voxelHit.voxel }
      : null;
  };

  const raycastEditorCursor = (clientX: number, clientY: number): PlacementRayHit | null => {
    if (!editorSession) return null;
    const rect = diorama.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }

    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    const supportsSeaLevelPlane =
      editorSession.tool === 'add' ||
      editorSession.tool === 'raise' ||
      editorSession.tool === 'flatten';
    return raycastEditorFromNdc(ndcX, ndcY, EDITOR_RAY_MAX_DIST, supportsSeaLevelPlane);
  };

  const raycastEditorCenter = (): PlacementRayHit | null => {
    if (!editorSession) return null;
    const maxDist = editorSession.radius <= 0 ? CREATIVE_BLOCK_REACH : CREATIVE_BRUSH_REACH;
    const supportsSeaLevelPlane =
      editorSession.tool === 'add' ||
      editorSession.tool === 'carve' ||
      editorSession.tool === 'raise' ||
      editorSession.tool === 'flatten';
    return raycastEditorFromNdc(0, 0, maxDist, supportsSeaLevelPlane);
  };

  const computeBlockTargets = (
    hit: PlacementRayHit | null,
    grid: VoxelGrid,
    waterLevel: number,
  ): { breakVoxel: Vec3 | null; placeVoxel: Vec3 | null } => {
    if (!hit) return { breakVoxel: null, placeVoxel: null };
    if (hit.fromSeaPlane || !hit.voxel) {
      const px = clamp(Math.floor(hit.point.x), 1, grid.sizeX - 2);
      const py = clamp(Math.floor(waterLevel), 1, grid.sizeY - 3);
      const pz = clamp(Math.floor(hit.point.z), 1, grid.sizeZ - 2);
      return { breakVoxel: null, placeVoxel: { x: px, y: py, z: pz } };
    }

    const breakVoxel: Vec3 | null = hit.voxel.y > 0 ? { ...hit.voxel } : null;
    const px = hit.voxel.x + Math.round(hit.normal.x);
    const py = hit.voxel.y + Math.round(hit.normal.y);
    const pz = hit.voxel.z + Math.round(hit.normal.z);
    const placeInBounds =
      px >= 1 &&
      px <= grid.sizeX - 2 &&
      py >= 1 &&
      py <= grid.sizeY - 3 &&
      pz >= 1 &&
      pz <= grid.sizeZ - 2;
    const placeVoxel: Vec3 | null = placeInBounds ? { x: px, y: py, z: pz } : null;
    return { breakVoxel, placeVoxel };
  };

  const getEditorCameraDir = (): Vec3 => {
    diorama.camera.getWorldDirection(tmpCameraDir);
    return { x: tmpCameraDir.x, y: tmpCameraDir.y, z: tmpCameraDir.z };
  };

  const computeEditorBrushCenter = (session: EditorSession, hit: PlacementRayHit): Vec3 => {
    if (session.tool === 'add') {
      const offset = session.radius * 0.45;
      return {
        x: hit.point.x + hit.normal.x * offset,
        y: hit.point.y + hit.normal.y * offset,
        z: hit.point.z + hit.normal.z * offset,
      };
    }
    if (session.tool === 'carve') {
      const offset = session.radius * 0.35;
      return {
        x: hit.point.x - hit.normal.x * offset,
        y: hit.point.y - hit.normal.y * offset,
        z: hit.point.z - hit.normal.z * offset,
      };
    }
    return hit.point;
  };

  const computeEditorTunnelDir = (session: EditorSession, hitNormal: Vec3): Vec3 => {
    const camDir = getEditorCameraDir();
    if (session.tunnelMode === 'level') {
      const camLen = Math.hypot(camDir.x, camDir.z);
      if (camLen > 1e-5) {
        return { x: camDir.x / camLen, y: 0, z: camDir.z / camLen };
      }
      const normLen = Math.hypot(-hitNormal.x, -hitNormal.z);
      if (normLen > 1e-5) {
        return { x: -hitNormal.x / normLen, y: 0, z: -hitNormal.z / normLen };
      }
      return { x: 1, y: 0, z: 0 };
    }
    const camLen = Math.hypot(camDir.x, camDir.y, camDir.z);
    if (camLen > 1e-5) {
      return { x: camDir.x / camLen, y: camDir.y / camLen, z: camDir.z / camLen };
    }
    const normLen = Math.hypot(-hitNormal.x, -hitNormal.y, -hitNormal.z);
    if (normLen > 1e-5) {
      return { x: -hitNormal.x / normLen, y: -hitNormal.y / normLen, z: -hitNormal.z / normLen };
    }
    return { x: 0, y: -1, z: 0 };
  };

  const applyEditorDabAtHit = (
    session: EditorSession,
    hit: PlacementRayHit,
    isInitialClick: boolean,
  ): void => {
    if (session.radius <= 0 && (session.tool === 'add' || session.tool === 'carve')) {
      const { breakVoxel, placeVoxel } = computeBlockTargets(
        hit,
        session.grid,
        session.waterLevel,
      );
      if (session.tool === 'carve' && breakVoxel) {
        session.breakSingleVoxel(breakVoxel.x, breakVoxel.y, breakVoxel.z);
      } else if (session.tool === 'add' && placeVoxel) {
        session.placeSingleVoxel(placeVoxel.x, placeVoxel.y, placeVoxel.z);
      }
      return;
    }
    const center = computeEditorBrushCenter(session, hit);
    const camDir = getEditorCameraDir();
    session.applyDab(center, hit.normal, camDir, isInitialClick);
  };

  const executeCreativeAction = (button: 0 | 2, isInitialClick: boolean): void => {
    if (!editorSession) return;
    const hit = raycastEditorCenter();
    editorHoverHit = hit;
    if (!hit) return;

    if (editorSession.tool === 'spawn') {
      if (isInitialClick) {
        const res = editorSession.placeOrToggleSpawn(hit.point, hit.normal);
        if (res.action === 'rejected' && res.reason) {
          editorOverlay.showToast(res.reason, true);
        }
      }
      return;
    }

    const useMinecraftBreakPlace =
      editorSession.tool === 'add' || editorSession.tool === 'carve' || button === 2;

    if (useMinecraftBreakPlace) {
      if (editorSession.radius <= 0) {
        const { breakVoxel, placeVoxel } = computeBlockTargets(
          hit,
          editorSession.grid,
          editorSession.waterLevel,
        );
        if (button === 0 && breakVoxel) {
          editorSession.breakSingleVoxel(breakVoxel.x, breakVoxel.y, breakVoxel.z);
        } else if (button === 2 && placeVoxel) {
          editorSession.placeSingleVoxel(
            placeVoxel.x,
            placeVoxel.y,
            placeVoxel.z,
            hybridCamera.getEditorFlyPosition(),
          );
        }
      } else {
        const prevTool = editorSession.tool;
        editorSession.tool = button === 0 ? 'carve' : 'add';
        try {
          applyEditorDabAtHit(editorSession, hit, isInitialClick);
        } finally {
          editorSession.tool = prevTool;
        }
      }
    } else {
      // Special tools (tunnel / paint / raise / flatten) on LMB
      applyEditorDabAtHit(editorSession, hit, isInitialClick);
    }

    diorama.mesher.syncDirtyChunks(editorSession.grid);
  };

  const pickEditorBlockUnderCrosshair = (): void => {
    if (!editorSession) return;
    const hit = editorCreativeFly
      ? raycastEditorCenter()
      : lastPointerClient
        ? raycastEditorCursor(lastPointerClient.x, lastPointerClient.y)
        : null;
    if (!hit || !hit.voxel) return;
    const picked = editorSession.pickMaterialAt(hit.voxel.x, hit.voxel.y, hit.voxel.z);
    if (picked !== null) {
      const label = EDITOR_MATERIAL_NAMES[picked] ?? 'Block';
      editorOverlay.showToast(`Picked: ${label}`);
    }
  };

  const performEditorUndo = (): void => {
    if (!editorSession) return;
    const res = editorSession.undo();
    if (!res.applied) return;
    if (res.gridChanged) {
      diorama.mesher.setBiome(editorSession.biome);
      diorama.mesher.syncDirtyChunks(editorSession.grid);
    }
    if (res.waterChanged) {
      diorama.setBaseWaterLevel(editorSession.waterLevel);
      diorama.setWaterLevel(editorSession.waterLevel, true);
    }
  };

  const performEditorRedo = (): void => {
    if (!editorSession) return;
    const res = editorSession.redo();
    if (!res.applied) return;
    if (res.gridChanged) {
      diorama.mesher.setBiome(editorSession.biome);
      diorama.mesher.syncDirtyChunks(editorSession.grid);
    }
    if (res.waterChanged) {
      diorama.setBaseWaterLevel(editorSession.waterLevel);
      diorama.setWaterLevel(editorSession.waterLevel, true);
    }
  };

  const saveEditorMap = (): void => {
    if (!editorSession) return;
    editorSession.commitStroke();
    if (!editorSession.mapId) {
      editorSession.mapId = generateMapId();
    }
    const cleanName = editorSession.name.trim() || 'Untitled Island';
    editorSession.name = cleanName;
    const mapData = editorSession.toCustomMapData(editorSession.mapId);
    const saved = customMapStore.saveMap(mapData);
    if (saved.ok) {
      editorSession.dirty = false;
      refreshSetupCustomMaps(selectedSetupCustomMapId);
      editorOverlay.showToast('Saved!');
    } else {
      editorOverlay.showToast(saved.error, true);
    }
  };

  const applyPostWeaponSelect = (): void => {
    if (!engine) return;
    if (isTabletopForcedWeapon(engine.selectedWeapon)) {
      hybridCamera.setMode('tabletop');
      if (lastPointerClient) {
        placementHoverHit = raycastPlacementSurface(
          lastPointerClient.x,
          lastPointerClient.y,
          false,
        );
      }
    }
  };

  const isSimEventVisuallyRevealed = (ev: SimEvent, viewerTeam: number | null): boolean => {
    if (!engine || viewerTeam === null) return true;
    switch (ev.type) {
      case 'EXPLOSION':
      case 'SPLASH':
      case 'MINE_TRIGGERED':
      case 'CRATE_COLLECTED':
      case 'BOUNCE':
      case 'JUMP':
      case 'HOLY_CHOIR':
      case 'POLAND_ROCKET_APEX':
      case 'FIRE_SHATTER':
      case 'GAS_RELEASE':
      case 'STICKY_ATTACH':
      case 'CRITTER_HOP':
      case 'CRITTER_WING_DEPLOY':
      case 'CRITTER_LAUNCH':
      case 'BRIDGE_PLACED':
        return engine.fog.isPointVisible(viewerTeam, ev.pos);
      case 'BUFF_ACTIVATED': {
        if (ev.teamIndex === viewerTeam) return true;
        return engine.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'SHOTGUN_TRACE':
      case 'SNIPER_TRACE':
      case 'SMG_TRACE':
        return (
          engine.fog.isPointVisible(viewerTeam, ev.from) ||
          engine.fog.isPointVisible(viewerTeam, ev.to)
        );
      case 'TELEPORT': {
        const u = engine.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return (
          engine.fog.isPointVisible(viewerTeam, ev.from) ||
          engine.fog.isPointVisible(viewerTeam, ev.to)
        );
      }
      case 'TOOL_TICK':
      case 'MELEE_STRIKE': {
        const u = engine.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return engine.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'BAT_SWING':
        return engine.fog.isPointVisible(viewerTeam, ev.pos);
      case 'FIRE_TICK':
      case 'POISON_TICK':
      case 'CHUTE_DEPLOYED':
      case 'UNIT_THAWED': {
        const u = engine.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return u
          ? engine.fog.isUnitVisibleToTeam(viewerTeam, u)
          : engine.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'UNIT_DAMAGED':
      case 'UNIT_DROWNED':
      case 'SPEECH': {
        const u = engine.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return u
          ? engine.fog.isPointVisible(viewerTeam, u.pos)
          : ev.type !== 'SPEECH' && engine.fog.isPointVisible(viewerTeam, ev.pos);
      }
      default:
        return true;
    }
  };

  const processSimEvents = (events: readonly SimEvent[]): void => {
    if (events.length === 0) return;

    const viewerTeam = engine ? engine.getViewerTeamIndex() : null;
    const visibleEvents =
      viewerTeam === null
        ? events
        : events.filter((ev) => isSimEventVisuallyRevealed(ev, viewerTeam));

    effects.handleEvents(visibleEvents);
    sound.handleEvents(visibleEvents);

    for (const ev of events) {
      if (ev.type === 'TURN_STARTED') {
        wasCpuThinking = false;
        placementHoverHit = null;
        bridgeYaw = 0;
        bridgeShapeIdx = 0;
        pendingAimDeltaYaw = 0;
        pendingAimDeltaPitch = 0;
        continue;
      }

      if (!isSimEventVisuallyRevealed(ev, viewerTeam)) {
        continue;
      }

      switch (ev.type) {
        case 'EXPLOSION': {
          hybridCamera.focusExplosion(ev.pos);
          const shake = clamp(ev.radius * 0.16, 0.38, 1.25);
          hybridCamera.addShake(shake);
          break;
        }
        case 'SPEECH': {
          speechBubbles.push(ev.unitId, ev.text, ev.teamColor);
          break;
        }
        default:
          break;
      }
    }
  };

  const openPauseMenu = (): void => {
    if (!engine || engine.phase === 'MATCH_OVER' || endOverlay.isOpen()) return;
    paused = true;
    matchHud.closeArsenalDrawer();
    resetInputState();
    sound.updateChargeHum(false, 0);
    const isCustomMap = Boolean(
      engine.config.customMapId ||
        engine.config.customMapName ||
        activeCustomGridTemplate !== null ||
        editorSession !== null,
    );
    endOverlay.showPause(sound.getVolume(), sound.isMuted(), isCustomMap);
  };

  const resumeMatch = (): void => {
    if (!engine) return;
    paused = false;
    simAccumulator = 0;
    endOverlay.hide();
  };

  const enterEditorMode = (
    fromCustomMapId?: string | null,
    initialToast?: { msg: string; isError?: boolean },
  ): void => {
    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    speechBubbles.clear();
    matchHud.hide();
    endOverlay.hide();
    setupOverlay.hide();
    resetInputState();

    engine = null;
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;

    let toast = initialToast;

    if (fromCustomMapId === undefined && editorSession !== null) {
      // Reuse preserved live EditorSession (unsaved edits + Undo/Redo intact)
    } else if (typeof fromCustomMapId === 'string' && fromCustomMapId.length > 0) {
      if (editorSession !== null && editorSession.mapId === fromCustomMapId) {
        // Reuse preserved live EditorSession for the same map ID
      } else {
        const loaded = customMapStore.loadMap(fromCustomMapId);
        if (loaded.ok) {
          editorSession = EditorSession.fromCustomMap(loaded.map, loaded.grid);
        } else {
          const fallbackPreset = getMapSizePreset(previewParams.mapSize);
          editorSession = new EditorSession({
            mapSize: previewParams.mapSize,
            biome: previewParams.biome,
            preset: previewParams.preset,
            seed: previewParams.seed,
            starter: 'procedural',
            waterLevel: fallbackPreset.initialWaterLevel,
            name: 'Untitled Island',
          });
          toast = { msg: loaded.error, isError: true };
        }
      }
    } else {
      const preset = getMapSizePreset(previewParams.mapSize);
      const hasCleanPreview =
        !previewGridDirty &&
        previewGrid.sizeX === preset.sizeX &&
        previewGrid.sizeY === preset.sizeY &&
        previewGrid.sizeZ === preset.sizeZ;
      editorSession = new EditorSession({
        mapSize: previewParams.mapSize,
        biome: previewParams.biome,
        preset: previewParams.preset,
        seed: previewParams.seed,
        starter: 'procedural',
        waterLevel: preset.initialWaterLevel,
        name: 'Untitled Island',
        grid: hasCleanPreview ? previewGrid.clone() : undefined,
      });
    }

    const session = editorSession;
    appMode = 'editor';
    exitPointerLockSafe();
    editorHoverHit = null;
    editorFlattenY = null;
    editorSculpting = false;
    editorXrayEnabled = false;
    editorCreativeFly = false;
    editorFastFly = false;
    wSprintActive = false;
    creativeHoldButton = null;
    creativeRepeatTimer = 0;
    orbitRadius = clamp(session.radius || 3, 1, 10);
    creativeRadius = 0;

    const preset = ensureBoardSize(session.mapSize, session.waterLevel);
    diorama.mesher.setBiome(session.biome);
    session.grid.markAllDirty();
    diorama.mesher.syncDirtyChunks(session.grid);
    diorama.setWaterLevel(session.waterLevel, true);
    diorama.fogTexture.setEnabled(false);
    diorama.fogTexture.setCutaway(false);
    diorama.fogTexture.resetImmediate(null);

    hybridCamera.setSetupPreview(false);
    hybridCamera.setEditorFlyMode(false);
    hybridCamera.setMode('tabletop');
    hybridCamera.setMinDistance(EDITOR_MIN_CAMERA_DIST);
    hybridCamera.recenter({
      x: preset.sizeX * 0.5,
      y: Math.max(10, session.waterLevel + 4),
      z: preset.sizeZ * 0.5,
    });

    editorRenderer.setVisible(true);
    editorRenderer.updateBlockCursor(false, null, null, session.material);
    editorRenderer.updateBrushCursor(
      false,
      null,
      session.shape,
      session.radius,
      session.tool,
      session.material,
      null,
    );
    editorRenderer.syncSpawnPins(
      session.spawns,
      (pin) => session.validateSpawnPin(pin),
      null,
      elapsedTime,
    );

    editorOverlay.show();
    editorOverlay.sync(session, editorXrayEnabled, null, false, false, false);
    if (toast) {
      editorOverlay.showToast(toast.msg, toast.isError);
    }
  };

  const startMatch = (config: MatchConfig, customGrid?: VoxelGrid): void => {
    sound.unlock();
    leaveEditorVisuals();
    appMode = 'match';

    const safeConfig = cloneMatchConfig(config);
    lastMatchConfig = safeConfig;

    // Clean up previous match resources
    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    speechBubbles.clear();
    endOverlay.hide();
    resetInputState();

    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    airstrikeSweepYaw = 0;
    bridgeYaw = 0;
    bridgeShapeIdx = 0;
    simAccumulator = 0;

    // Board & voxel grid handoff (custom map clone vs zero-stutter Setup preview reuse)
    const preset = ensureBoardSize(safeConfig.mapSize, safeConfig.customWaterLevel);
    let matchGrid: VoxelGrid;

    if (customGrid) {
      matchGrid = customGrid;
      diorama.mesher.setBiome(safeConfig.biome);
      matchGrid.markAllDirty();
      diorama.mesher.syncDirtyChunks(matchGrid);
      previewGridDirty = true;
    } else {
      const canReusePreview =
        !previewGridDirty &&
        previewParams.seed === safeConfig.seed &&
        previewParams.preset === safeConfig.preset &&
        previewParams.biome === safeConfig.biome &&
        previewParams.mapSize === preset.id;

      if (canReusePreview) {
        matchGrid = previewGrid;
        previewGridDirty = true;
      } else {
        matchGrid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ);
        diorama.mesher.setBiome(safeConfig.biome);
        generateIsland(matchGrid, {
          seed: safeConfig.seed,
          preset: safeConfig.preset,
          biome: safeConfig.biome,
          waterLevel: preset.initialWaterLevel,
        });
        diorama.mesher.syncDirtyChunks(matchGrid);
        previewGrid = matchGrid;
        previewParams = {
          seed: safeConfig.seed,
          preset: safeConfig.preset,
          biome: safeConfig.biome,
          mapSize: preset.id,
        };
        previewGridDirty = true;
      }
    }

    engine = new MatchEngine(safeConfig, matchGrid);
    cpuPlanner = new CpuPlanner();
    diorama.fogTexture.setCutaway(false);
    matchHud.closeArsenalDrawer();

    // Build 3D countryball meshes & billboarded nameplates for all spawned units
    for (const unit of engine.units) {
      const teamColor = engine.teams[unit.teamIndex]?.color ?? '#ffffff';
      const mesh = new CountryballMesh(unit.nationId, teamColor);
      const nameplate = new NameplateSprite(unit.name, unit.hp, teamColor);
      unitGroup.add(mesh.root);
      unitGroup.add(nameplate.sprite);
      unitVisuals.set(unit.id, { mesh, nameplate });
    }

    // Drain initial turn-start event cleanly
    processSimEvents(engine.drainEvents());

    const viewerTeam = engine.getViewerTeamIndex();
    lastViewerTeamIndex = viewerTeam;
    diorama.fogTexture.setEnabled(viewerTeam !== null);
    diorama.fogTexture.resetImmediate(
      viewerTeam !== null ? engine.fog.getGrid(viewerTeam) : null,
    );

    hybridCamera.setSetupPreview(false);
    hybridCamera.setMode('tabletop');
    hybridCamera.resetOrbit();
    const active = engine.getActiveUnit();
    if (active && engine.fog.isUnitVisibleToTeam(viewerTeam, active)) {
      hybridCamera.recenter(active.pos);
    } else if (viewerTeam !== null) {
      const ownUnit = engine.units.find((u) => u.alive && u.teamIndex === viewerTeam);
      if (ownUnit) {
        hybridCamera.recenter(ownUnit.pos);
      }
    }

    diorama.setWaterLevel(engine.waterLevel, true);
    syncAllUnitVisuals(elapsedTime, 1.0, false, viewerTeam);
    effects.syncEntities(engine, elapsedTime, false, viewerTeam);

    setupOverlay.hide();
    matchHud.show();
    matchHud.update(engine, hybridCamera.mode, sound.isMuted(), false, null, getCurrentBridgeShape());
  };

  const restartSameSeed = (): void => {
    if (!lastMatchConfig) return;
    if (activeCustomGridTemplate) {
      startMatch(cloneMatchConfig(lastMatchConfig), activeCustomGridTemplate.clone());
      return;
    }
    // Mark preview dirty so a clean un-cratered island is regenerated for the same seed
    previewGridDirty = true;
    startMatch(cloneMatchConfig(lastMatchConfig));
  };

  const startNewRandomIsland = (): void => {
    if (!lastMatchConfig) return;
    clearCustomMapMatchTemplate();
    editorSession = null;
    const nextConfig = cloneMatchConfig(lastMatchConfig);
    delete nextConfig.customMapId;
    delete nextConfig.customMapName;
    delete nextConfig.customWaterLevel;
    delete nextConfig.customSpawns;
    nextConfig.seed = generateRandomSeed();
    previewGridDirty = true;
    startMatch(nextConfig);
  };

  const returnToSetup = (): void => {
    editorSession?.commitStroke();
    leaveEditorVisuals();
    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    speechBubbles.clear();
    endOverlay.hide();
    matchHud.hide();
    resetInputState();

    engine = null;
    editorSession = null;
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;
    appMode = 'setup';

    refreshSetupCustomMaps(selectedSetupCustomMapId);
    if (selectedSetupCustomMapId !== null) {
      loadSetupCustomMapPreview(selectedSetupCustomMapId);
    } else {
      clearCustomMapMatchTemplate();
      buildPreviewIsland(setupOverlay.getPreviewParams());
    }
    hybridCamera.setSetupPreview(true);
    setupOverlay.show();
  };

  // UI Overlays
  const setupOverlay = new SetupOverlay(appRoot, {
    onPreviewChange: (params) => {
      if (appMode !== 'setup' || selectedSetupCustomMapId !== null) return;
      buildPreviewIsland(params);
    },
    onStartMatch: (config) => {
      const targetCustomId = selectedSetupCustomMapId ?? config.customMapId ?? null;
      if (targetCustomId !== null) {
        if (!activeCustomGridTemplate || activeCustomMapId !== targetCustomId) {
          if (!loadSetupCustomMapPreview(targetCustomId)) {
            return;
          }
        }
        if (activeCustomGridTemplate) {
          const checkSession = new EditorSession({
            mapSize: config.mapSize,
            biome: config.biome,
            waterLevel: activeCustomWaterLevel ?? config.customWaterLevel,
            spawns: activeCustomSpawns ?? [],
            grid: activeCustomGridTemplate,
          });
          if (!checkSession.hasPlayableDryLand(2)) {
            enterEditorMode(targetCustomId, {
              msg: 'Add dry terrain above water level before playing!',
              isError: true,
            });
            return;
          }

          const customConfig = cloneMatchConfig(config);
          customConfig.customMapId = activeCustomMapId ?? targetCustomId;
          customConfig.customMapName = activeCustomMapName ?? config.customMapName;
          customConfig.customWaterLevel = activeCustomWaterLevel ?? config.customWaterLevel;
          customConfig.customSpawns = (activeCustomSpawns ?? []).map((pin) => ({ ...pin }));
          startMatch(customConfig, activeCustomGridTemplate.clone());
          return;
        }
      }

      clearCustomMapMatchTemplate();
      editorSession = null;
      startMatch(config);
    },
    onOpenEditor: () => {
      sound.unlock();
      enterEditorMode(selectedSetupCustomMapId);
    },
    onSelectCustomMap: (mapId) => {
      if (appMode !== 'setup') return;
      if (mapId === null) {
        selectedSetupCustomMapId = null;
        clearCustomMapMatchTemplate();
        buildPreviewIsland(setupOverlay.getPreviewParams());
      } else {
        loadSetupCustomMapPreview(mapId);
      }
    },
    onEditCustomMap: (mapId) => {
      sound.unlock();
      enterEditorMode(mapId);
    },
    onDeleteCustomMap: (mapId) => {
      customMapStore.deleteMap(mapId);
      if (editorSession && editorSession.mapId === mapId) {
        editorSession = null;
      }
      if (selectedSetupCustomMapId === mapId) {
        selectedSetupCustomMapId = null;
        clearCustomMapMatchTemplate();
        refreshSetupCustomMaps(null);
        buildPreviewIsland(setupOverlay.getPreviewParams());
      } else {
        refreshSetupCustomMaps(selectedSetupCustomMapId);
      }
    },
    onImportCustomMapFile: (rawJson) => {
      const imported = customMapStore.importMapJson(rawJson);
      if (!imported.ok) {
        setupOverlay.showCustomMapNotice(imported.error, true);
        return;
      }
      refreshSetupCustomMaps(imported.meta.id);
      loadSetupCustomMapPreview(imported.meta.id);
      setupOverlay.showCustomMapNotice(`Imported "${imported.meta.name}"!`);
    },
  });

  const editorOverlay = new EditorOverlay(appRoot, {
    onNameChange: (name) => {
      if (!editorSession) return;
      editorSession.name = name;
      editorSession.dirty = true;
    },
    onSelectTool: (tool) => {
      if (!editorSession) return;
      commitActiveEditorStroke();
      editorSession.tool = tool;
    },
    onSelectShape: (shape) => {
      if (!editorSession) return;
      editorSession.shape = shape;
    },
    onRadiusChange: (radius) => {
      if (!editorSession) return;
      const next = clamp(Math.round(radius), 0, 10);
      editorSession.radius = next;
      if (editorCreativeFly) {
        creativeRadius = next;
      } else {
        orbitRadius = next;
      }
    },
    onSelectMaterial: (material) => {
      if (!editorSession) return;
      editorSession.material = material;
    },
    onToggleAutoGrass: (enabled) => {
      if (!editorSession) return;
      editorSession.autoGrass = enabled;
    },
    onToggleTunnelMode: (mode) => {
      if (!editorSession) return;
      editorSession.tunnelMode = mode;
    },
    onSelectSpawnTeam: (teamIndex) => {
      if (!editorSession) return;
      editorSession.spawnTeamIndex = teamIndex;
    },
    onToggleXray: () => {
      editorXrayEnabled = !editorXrayEnabled;
      if (!editorXrayEnabled) {
        diorama.fogTexture.setCutaway(false);
      }
    },
    onToggleCreativeFly: () => {
      setEditorCreativeMode(!editorCreativeFly);
    },
    onSelectMapSize: (nextSize) => {
      if (!editorSession || editorSession.mapSize === nextSize) return;
      const cropped = editorSession.wouldCropSolidTerrain(nextSize);
      if (!editorSession.resizeMapSize(nextSize)) return;
      const preset = ensureBoardSize(nextSize, editorSession.waterLevel);
      diorama.mesher.setBiome(editorSession.biome);
      editorSession.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(editorSession.grid);
      diorama.setWaterLevel(editorSession.waterLevel, true);
      recenterEditorCamera({
        x: preset.sizeX * 0.5,
        y: Math.max(10, editorSession.waterLevel + 4),
        z: preset.sizeZ * 0.5,
      });
      editorHoverHit = null;
      editorFlattenY = null;
      editorOverlay.showToast(
        cropped
          ? `Resized to ${preset.label} (outer terrain cropped)`
          : `Resized to ${preset.label}`,
      );
    },
    onSelectBiome: (biome) => {
      if (!editorSession) return;
      editorSession.setBiome(biome);
      diorama.mesher.setBiome(biome);
      editorSession.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(editorSession.grid);
    },
    onWaterPreview: (val) => {
      if (!editorSession) return;
      editorSession.setWaterLevelPreview(val);
      diorama.setWaterLevel(editorSession.waterLevel, true);
    },
    onWaterCommit: (before, after) => {
      if (!editorSession) return;
      editorSession.commitWaterLevel(before, after);
      diorama.setBaseWaterLevel(editorSession.waterLevel);
      diorama.setWaterLevel(editorSession.waterLevel, true);
    },
    onApplyTemplate: (template) => {
      if (!editorSession) return;
      if (template === 'procedural') {
        editorSession.applyProceduralTemplate(
          previewParams.preset,
          editorSession.biome,
          generateRandomSeed(),
        );
      } else if (template === 'flat') {
        editorSession.applyFlatIslandTemplate();
      } else {
        editorSession.applyBlankOceanTemplate();
      }
      diorama.mesher.setBiome(editorSession.biome);
      editorSession.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(editorSession.grid);
      editorOverlay.showToast(
        template === 'ocean'
          ? 'Applied Blank Ocean (Ctrl+Z to undo)'
          : template === 'flat'
            ? 'Applied Flat Island (Ctrl+Z to undo)'
            : 'Generated Procedural Island (Ctrl+Z to undo)',
      );
    },
    onRemoveSpawn: (spawnId) => {
      if (!editorSession) return;
      editorSession.removeSpawnById(spawnId);
    },
    onUndo: () => performEditorUndo(),
    onRedo: () => performEditorRedo(),
    onSave: () => saveEditorMap(),
    onExport: () => {
      if (!editorSession) return;
      editorSession.commitStroke();
      const mapData = editorSession.toCustomMapData(editorSession.mapId ?? generateMapId());
      const json = customMapStore.exportMapJson(mapData);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${slugifyMapName(mapData.name)}.cbmap`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      editorOverlay.showToast(`Exported ${link.download}`);
    },
    onImportFile: (rawJson) => {
      const imported = customMapStore.importMapJson(rawJson);
      if (!imported.ok) {
        editorOverlay.showToast(imported.error, true);
        return;
      }
      editorSession = EditorSession.fromCustomMap(imported.map, imported.grid);
      editorSession.radius = editorCreativeFly ? creativeRadius : orbitRadius;
      refreshSetupCustomMaps(selectedSetupCustomMapId);
      const preset = ensureBoardSize(editorSession.mapSize, editorSession.waterLevel);
      diorama.mesher.setBiome(editorSession.biome);
      editorSession.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(editorSession.grid);
      diorama.setWaterLevel(editorSession.waterLevel, true);
      recenterEditorCamera({
        x: preset.sizeX * 0.5,
        y: Math.max(10, editorSession.waterLevel + 4),
        z: preset.sizeZ * 0.5,
      });
      editorHoverHit = null;
      editorFlattenY = null;
      editorOverlay.showToast(`Imported "${imported.map.name}"!`);
    },
    onPlayMap: () => {
      if (!editorSession) return;
      editorSession.commitStroke();
      if (!editorSession.hasPlayableDryLand(2)) {
        editorOverlay.showToast('Add dry terrain above water level before playing!', true);
        return;
      }

      const mapName = editorSession.name.trim() || 'Untitled Island';
      activeCustomGridTemplate = editorSession.grid.clone();
      activeCustomSpawns = editorSession.spawns.map((pin) => ({ ...pin }));
      activeCustomWaterLevel = editorSession.waterLevel;
      activeCustomMapId = editorSession.mapId ?? undefined;
      activeCustomMapName = mapName;

      const baseConfig = setupOverlay.getCurrentConfig();
      const matchConfig: MatchConfig = {
        ...baseConfig,
        biome: editorSession.biome,
        mapSize: editorSession.mapSize,
        customWaterLevel: editorSession.waterLevel,
        customSpawns: editorSession.spawns.map((pin) => ({ ...pin })),
        customMapId: editorSession.mapId ?? undefined,
        customMapName: mapName,
      };
      startMatch(matchConfig, editorSession.grid.clone());
    },
    onBackToSetup: () => returnToSetup(),
  });

  const matchHud = new MatchHud(appRoot, {
    onSelectWeapon: (weaponId) => {
      sound.unlock();
      if (!engine || paused || endOverlay.isOpen() || !isHumanTurn()) return;
      engine.selectWeapon(weaponId);
      applyPostWeaponSelect();
    },
    onToggleCamera: () => {
      sound.unlock();
      if (!engine || paused || endOverlay.isOpen()) return;
      if (isTabletopForcedWeapon(engine.selectedWeapon)) {
        hybridCamera.setMode('tabletop');
        return;
      }
      hybridCamera.toggleMode();
    },
    onToggleFps: () => {
      sound.unlock();
      if (!engine || paused || endOverlay.isOpen()) return;
      if (isTabletopForcedWeapon(engine.selectedWeapon)) {
        hybridCamera.setMode('tabletop');
        return;
      }
      hybridCamera.toggleFps();
    },
    onSkipTurn: () => {
      sound.unlock();
      if (!engine || paused || endOverlay.isOpen() || !isHumanTurn()) return;
      engine.skipTurn();
    },
    onOpenPause: () => {
      sound.unlock();
      openPauseMenu();
    },
    onToggleMute: () => {
      sound.unlock();
      sound.setMuted(!sound.isMuted());
    },
    onDetachJetpack: () => {
      sound.unlock();
      if (!engine || !isHumanActing()) return;
      if (engine.activeTool?.kind === 'jetpack') {
        engine.detachJetpack();
        if (heldKeys.has('Space')) {
          spaceReleaseSuppressed = true;
        }
      }
    },
    onDetachParachute: () => {
      sound.unlock();
      if (!engine || !isHumanActing()) return;
      if (engine.activeTool?.kind === 'parachute') {
        engine.detachParachute();
        if (heldKeys.has('Space')) {
          spaceReleaseSuppressed = true;
        }
      }
    },
  });

  const endOverlay = new EndOverlay(appRoot, {
    onResume: () => resumeMatch(),
    onRestartSameSeed: () => restartSameSeed(),
    onNewIsland: () => startNewRandomIsland(),
    onBackToSetup: () => returnToSetup(),
    onEditMap: () => {
      if (editorSession !== null) {
        enterEditorMode();
      } else if (lastMatchConfig?.customMapId) {
        enterEditorMode(lastMatchConfig.customMapId);
      } else if (activeCustomGridTemplate && lastMatchConfig) {
        editorSession = new EditorSession({
          name: lastMatchConfig.customMapName ?? 'Custom Map',
          mapSize: lastMatchConfig.mapSize,
          biome: lastMatchConfig.biome,
          waterLevel: lastMatchConfig.customWaterLevel,
          spawns: lastMatchConfig.customSpawns,
          grid: activeCustomGridTemplate.clone(),
        });
        enterEditorMode();
      }
    },
    onVolumeChange: (v) => {
      sound.unlock();
      sound.setVolume(v);
    },
    onMuteToggle: () => {
      sound.unlock();
      sound.setMuted(!sound.isMuted());
    },
  });

  // Boot into live 3D Setup Preview immediately
  refreshSetupCustomMaps(null);
  buildPreviewIsland(setupOverlay.getPreviewParams());
  hybridCamera.setSetupPreview(true);
  setupOverlay.show();

  // Input listeners (Pointer Lock is used exclusively in Level Editor Creative Fly mode; never in matches)
  document.addEventListener('pointerlockchange', () => {
    if (isEditorPointerLocked()) {
      pointerLockedAtMs = performance.now();
    } else {
      commitActiveEditorStroke();
      wSprintActive = false;
    }
  });

  diorama.canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  diorama.canvas.addEventListener('pointerenter', () => {
    pointerOverCanvas = true;
  });

  diorama.canvas.addEventListener('pointerleave', () => {
    pointerOverCanvas = false;
    if (appMode === 'editor' && !editorSculpting && !editorCreativeFly) {
      editorHoverHit = null;
    }
  });

  diorama.canvas.addEventListener('pointerdown', (e) => {
    sound.unlock();
    pointerOverCanvas = true;
    lastPointerClient = { x: e.clientX, y: e.clientY };

    if (appMode === 'editor' && editorSession) {
      if (
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== diorama.canvas
      ) {
        document.activeElement.blur();
      }

      if (editorCreativeFly) {
        // First click acquiring Pointer Lock MUST NOT break or place a block
        if (!isEditorPointerLocked()) {
          if (e.button === 0) {
            try {
              const lockPromise = diorama.canvas.requestPointerLock?.() as
                | Promise<void>
                | undefined;
              if (lockPromise && typeof lockPromise.catch === 'function') {
                void lockPromise.catch(() => {
                  // Ignore async Pointer Lock rejections (e.g., WrongDocumentError / embedded webviews)
                });
              }
            } catch {
              // Ignore if Pointer Lock is unavailable
            }
          }
          return;
        }

        if (e.button === 1) {
          e.preventDefault();
          pickEditorBlockUnderCrosshair();
          return;
        }

        if (e.button === 0 || e.button === 2) {
          const hit = raycastEditorCenter();
          editorHoverHit = hit;
          if (!hit) return;

          if (editorSession.tool === 'spawn') {
            executeCreativeAction(e.button, true);
            return;
          }

          if (editorSession.tool === 'flatten' && e.button === 0) {
            editorFlattenY = Math.round(hit.point.y);
            const flattenTargetY = hit.fromSeaPlane
              ? Math.round(hit.point.y)
              : Math.max(1, Math.floor(hit.point.y - hit.normal.y * 0.5));
            editorSession.beginStroke(flattenTargetY);
          } else {
            editorFlattenY = null;
            editorSession.beginStroke();
          }
          editorSculpting = true;
          creativeHoldButton = e.button;
          creativeRepeatTimer = CREATIVE_REPEAT_INTERVAL;
          executeCreativeAction(e.button, true);
        }
        return;
      }

      dragState.active = true;
      dragState.pointerId = e.pointerId;
      dragState.button = e.button;
      dragState.startX = e.clientX;
      dragState.startY = e.clientY;
      dragState.lastX = e.clientX;
      dragState.lastY = e.clientY;
      dragState.totalDist = 0;
      dragState.shift = e.shiftKey;

      if (e.button === 0 && !e.shiftKey) {
        const hit = raycastEditorCursor(e.clientX, e.clientY);
        editorHoverHit = hit;
        if (hit) {
          if (editorSession.tool === 'spawn') {
            const res = editorSession.placeOrToggleSpawn(hit.point, hit.normal);
            if (res.action === 'rejected' && res.reason) {
              editorOverlay.showToast(res.reason, true);
            }
          } else {
            editorSculpting = true;
            if (editorSession.tool === 'flatten') {
              editorFlattenY = Math.round(hit.point.y);
              const flattenTargetY = hit.fromSeaPlane
                ? Math.round(hit.point.y)
                : Math.max(1, Math.floor(hit.point.y - hit.normal.y * 0.5));
              editorSession.beginStroke(flattenTargetY);
            } else {
              editorFlattenY = null;
              editorSession.beginStroke();
            }
            applyEditorDabAtHit(editorSession, hit, true);
            diorama.mesher.syncDirtyChunks(editorSession.grid);
          }
        }
      }
      return;
    }

    if (!engine || paused || endOverlay.isOpen()) return;

    // Right-click while charging cancels charge safely
    if (e.button === 2 && engine.isCharging) {
      cancelActiveCharge();
    }

    dragState.active = true;
    dragState.pointerId = e.pointerId;
    dragState.button = e.button;
    dragState.startX = e.clientX;
    dragState.startY = e.clientY;
    dragState.lastX = e.clientX;
    dragState.lastY = e.clientY;
    dragState.totalDist = 0;
    dragState.shift = e.shiftKey;
    if (e.shiftKey || heldKeys.has('ShiftLeft') || heldKeys.has('ShiftRight')) {
      shiftDragged = true;
    }

    const placementMode = getPlacementMode();
    if (placementMode) {
      placementHoverHit = raycastPlacementSurface(
        e.clientX,
        e.clientY,
        placementMode === 'homing',
      );
    }
  });

  window.addEventListener('pointermove', (e) => {
    lastPointerClient = { x: e.clientX, y: e.clientY };

    if (appMode === 'editor' && editorSession) {
      if (editorCreativeFly) {
        if (isEditorPointerLocked()) {
          if (performance.now() - pointerLockedAtMs >= POINTER_LOCK_SETTLE_MS) {
            const dx = clamp(e.movementX, -POINTER_LOCK_MAX_DELTA, POINTER_LOCK_MAX_DELTA);
            const dy = clamp(e.movementY, -POINTER_LOCK_MAX_DELTA, POINTER_LOCK_MAX_DELTA);
            hybridCamera.lookEditorFly(dx, dy);
          }
        }
        return;
      }

      pointerOverCanvas = e.target === diorama.canvas;
      if (pointerOverCanvas || editorSculpting) {
        editorHoverHit = raycastEditorCursor(e.clientX, e.clientY);
      } else {
        editorHoverHit = null;
      }

      if (
        !dragState.active ||
        (dragState.pointerId !== -1 && e.pointerId !== dragState.pointerId)
      ) {
        return;
      }

      const dx = e.clientX - dragState.lastX;
      const dy = e.clientY - dragState.lastY;
      dragState.lastX = e.clientX;
      dragState.lastY = e.clientY;
      dragState.totalDist += Math.hypot(dx, dy);

      if (editorSculpting) {
        if (editorHoverHit) {
          applyEditorDabAtHit(editorSession, editorHoverHit, false);
          diorama.mesher.syncDirtyChunks(editorSession.grid);
        }
        return;
      }

      if (dragState.button === 1 || dragState.shift || e.shiftKey) {
        hybridCamera.pan(dx, dy);
      } else if (dragState.button === 2) {
        hybridCamera.orbit(dx, dy);
      }
      return;
    }

    if (!engine || paused || endOverlay.isOpen()) return;

    const placementMode = getPlacementMode();
    if (placementMode) {
      placementHoverHit = raycastPlacementSurface(
        e.clientX,
        e.clientY,
        placementMode === 'homing',
      );
    }

    if (!dragState.active || (dragState.pointerId !== -1 && e.pointerId !== dragState.pointerId)) {
      return;
    }

    const dx = e.clientX - dragState.lastX;
    const dy = e.clientY - dragState.lastY;
    dragState.lastX = e.clientX;
    dragState.lastY = e.clientY;
    dragState.totalDist += Math.hypot(dx, dy);

    if (dragState.shift || e.shiftKey || heldKeys.has('ShiftLeft') || heldKeys.has('ShiftRight')) {
      shiftDragged = true;
    }

    if (hybridCamera.mode === 'behind' || hybridCamera.mode === 'fps') {
      // Behind-the-Ball & FPS Aim: Left-drag or Right-drag directly steers aim yaw & pitch (no Pointer Lock)
      if ((dragState.button === 0 || dragState.button === 2) && isHumanControlling()) {
        const yawSens =
          hybridCamera.mode === 'fps' ? FPS_DRAG_YAW_SENSITIVITY : BEHIND_DRAG_YAW_SENSITIVITY;
        const pitchSens =
          hybridCamera.mode === 'fps' ? FPS_DRAG_PITCH_SENSITIVITY : BEHIND_DRAG_PITCH_SENSITIVITY;
        pendingAimDeltaYaw -= dx * yawSens;
        pendingAimDeltaPitch -= dy * pitchSens;
      }
      return;
    }

    // Tabletop Orbit mode
    if (dragState.button === 1 || dragState.shift || e.shiftKey) {
      hybridCamera.pan(dx, dy);
    } else if (dragState.button === 2) {
      hybridCamera.orbit(dx, dy);
    } else if (dragState.button === 0) {
      if (
        placementMode === null ||
        (placementMode !== 'airstrike' &&
          placementMode !== 'napalm_strike' &&
          dragState.totalDist > PLACEMENT_CLICK_DRAG_PX)
      ) {
        hybridCamera.orbit(dx, dy);
      }
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (appMode === 'editor' && editorSession) {
      if (editorCreativeFly) {
        if (creativeHoldButton === null || e.button === creativeHoldButton) {
          commitActiveEditorStroke();
        }
        return;
      }
      commitActiveEditorStroke();
      if (dragState.active && (dragState.pointerId === -1 || e.pointerId === dragState.pointerId)) {
        dragState.active = false;
        dragState.pointerId = -1;
        dragState.button = -1;
      }
      return;
    }

    if (!dragState.active || (dragState.pointerId !== -1 && e.pointerId !== dragState.pointerId)) {
      return;
    }

    const wasShortLeftClick =
      dragState.button === 0 &&
      !dragState.shift &&
      dragState.totalDist <= PLACEMENT_CLICK_DRAG_PX;

    dragState.active = false;
    dragState.pointerId = -1;
    dragState.button = -1;

    const placementMode = getPlacementMode();
    if (wasShortLeftClick && placementMode && engine) {
      const hit =
        raycastPlacementSurface(e.clientX, e.clientY, placementMode === 'homing') ??
        placementHoverHit;
      if (hit) {
        if (placementMode === 'airstrike' || placementMode === 'napalm_strike') {
          const isNapalm = placementMode === 'napalm_strike';
          const fired = isNapalm
            ? engine.fireNapalmStrike(hit.point, airstrikeSweepYaw)
            : engine.fireAirstrike(hit.point, airstrikeSweepYaw);
          if (fired) {
            placementHoverHit = null;
            effects.setAirstrikePreview(
              false,
              null,
              airstrikeSweepYaw,
              engine.grid,
              engine.waterLevel,
              isNapalm,
            );
            processSimEvents(engine.drainEvents());
          }
        } else if (placementMode === 'homing') {
          engine.setHomingTarget(hit.point);
        } else if (placementMode === 'teleport') {
          const teleported = engine.executeTeleport(hit.point, hit.normal);
          if (teleported) {
            placementHoverHit = null;
            effects.setTeleportPreview(false, null, false);
            processSimEvents(engine.drainEvents());
          }
        } else if (placementMode === 'girder') {
          const placed = engine.placeSteelBridge(hit.point, bridgeYaw, getCurrentBridgeShape());
          if (placed) {
            diorama.mesher.syncDirtyChunks(engine.grid);
            placementHoverHit = null;
            effects.setBridgePreview(false, [], false);
            processSimEvents(engine.drainEvents());
          }
        }
      }
    }
  });

  window.addEventListener('pointercancel', () => {
    if (appMode === 'editor' && editorSession) {
      commitActiveEditorStroke();
    }
    dragState.active = false;
    dragState.pointerId = -1;
    dragState.button = -1;
  });

  diorama.canvas.addEventListener(
    'wheel',
    (e) => {
      const canZoomMatch =
        appMode === 'match' && engine !== null && !paused && !endOverlay.isOpen();
      const canZoomEditor = appMode === 'editor' && editorSession !== null;
      if (!canZoomMatch && !canZoomEditor) return;
      e.preventDefault();

      if (appMode === 'editor' && editorSession && editorCreativeFly) {
        if (Math.abs(e.deltaY) >= 1) {
          const dir = e.deltaY > 0 ? 1 : -1;
          const curIdx = Math.max(0, EDITOR_MATERIALS.indexOf(editorSession.material));
          const nextIdx = (curIdx + dir + EDITOR_MATERIALS.length) % EDITOR_MATERIALS.length;
          editorSession.material = EDITOR_MATERIALS[nextIdx];
        }
        return;
      }

      const lineMult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const rawDelta = e.deltaY * lineMult;
      // Trackpad pinch emits ctrlKey=true with finer deltas; mouse wheel & 2-finger scroll use standard scale
      const zoomScale = e.ctrlKey ? 0.28 : 0.06;
      hybridCamera.zoom(clamp(rawDelta * zoomScale, -16, 16));
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    sound.unlock();

    // Never hijack or preventDefault keys while typing in <input>/<select>/<textarea>
    if (isEditableElementFocused(e.target)) {
      if (e.code === 'Escape' && !e.repeat) {
        if (engine && endOverlay.isPauseOpen()) {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          resumeMatch();
        } else if (appMode === 'editor' && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }
      return;
    }

    // Level Editor hotkeys & camera movement keys
    if (appMode === 'editor' && editorSession) {
      if (e.ctrlKey || e.metaKey) {
        if (e.code === 'KeyZ') {
          e.preventDefault();
          if (e.shiftKey) {
            performEditorRedo();
          } else {
            performEditorUndo();
          }
          return;
        }
        if (e.code === 'KeyY') {
          e.preventDefault();
          performEditorRedo();
          return;
        }
        if (e.code === 'KeyS') {
          e.preventDefault();
          saveEditorMap();
          return;
        }
        return;
      }

      if (e.code === 'Space' || e.code === 'Backspace' || e.code === 'Delete') {
        e.preventDefault();
      }

      heldKeys.add(e.code);

      if (e.code === 'BracketLeft') {
        const next = clamp(editorSession.radius - 1, 0, 10);
        editorSession.radius = next;
        if (editorCreativeFly) {
          creativeRadius = next;
        } else {
          orbitRadius = next;
        }
        return;
      }
      if (e.code === 'BracketRight') {
        const next = clamp(editorSession.radius + 1, 0, 10);
        editorSession.radius = next;
        if (editorCreativeFly) {
          creativeRadius = next;
        } else {
          orbitRadius = next;
        }
        return;
      }

      if (e.repeat) {
        return;
      }

      if (e.code === 'KeyV') {
        setEditorCreativeMode(!editorCreativeFly);
        return;
      }

      if (editorCreativeFly) {
        if (e.code === 'KeyW') {
          const now = performance.now();
          if (now - lastWTapMs <= DOUBLE_TAP_W_MS) {
            wSprintActive = true;
          }
          lastWTapMs = now;
          return;
        }
        if (e.code === 'KeyQ') {
          editorFastFly = !editorFastFly;
          return;
        }
        if (e.code === 'KeyT') {
          commitActiveEditorStroke();
          editorSession.tool = editorSession.tool === 'tunnel' ? 'add' : 'tunnel';
          return;
        }
        if (e.code === 'KeyP') {
          pickEditorBlockUnderCrosshair();
          return;
        }
        if (e.code.startsWith('Digit')) {
          const num = Number(e.code.slice(5));
          if (num >= 1 && num <= EDITOR_MATERIALS.length) {
            editorSession.material = EDITOR_MATERIALS[num - 1];
          } else if (num === 7) {
            commitActiveEditorStroke();
            editorSession.tool = editorSession.tool === 'spawn' ? 'add' : 'spawn';
          }
          return;
        }
      } else if (e.code.startsWith('Digit')) {
        const idx = Number(e.code.slice(5)) - 1;
        if (idx >= 0 && idx < EDITOR_TOOL_HOTKEYS.length) {
          commitActiveEditorStroke();
          editorSession.tool = EDITOR_TOOL_HOTKEYS[idx];
        }
        return;
      }

      if (e.code === 'KeyX') {
        editorXrayEnabled = !editorXrayEnabled;
        if (!editorXrayEnabled) {
          diorama.fogTexture.setCutaway(false);
        }
        return;
      }

      if (e.code === 'Delete' || e.code === 'Backspace') {
        if (editorHoverHit) {
          const hovered = editorSession.findNearestSpawn(
            editorHoverHit.point,
            SPAWN_HOVER_RADIUS,
          );
          if (hovered) {
            editorSession.removeSpawnById(hovered.id);
          }
        }
        return;
      }

      if (e.code === 'KeyH') {
        recenterEditorCamera({
          x: editorSession.grid.sizeX * 0.5,
          y: Math.max(10, editorSession.waterLevel + 4),
          z: editorSession.grid.sizeZ * 0.5,
        });
        return;
      }

      return;
    }

    if (!engine) {
      return;
    }

    if (GAME_PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }

    // Handle Escape: close Arsenal drawer -> cancel active charge -> toggle pause menu (NEVER detaches Jetpack)
    if (e.code === 'Escape' && !e.repeat) {
      if (matchHud.isArsenalDrawerOpen()) {
        matchHud.closeArsenalDrawer();
      } else if (engine.isCharging) {
        cancelActiveCharge();
      } else if (endOverlay.isPauseOpen()) {
        resumeMatch();
      } else if (!endOverlay.isOpen() && engine.phase !== 'MATCH_OVER') {
        openPauseMenu();
      }
      return;
    }

    if (paused || endOverlay.isOpen() || engine.phase === 'MATCH_OVER') {
      return;
    }

    heldKeys.add(e.code);

    if (e.repeat) {
      return;
    }

    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      shiftDragged = dragState.active;
    }

    // Camera controls
    if (e.code === 'KeyC') {
      if (isTabletopForcedWeapon(engine.selectedWeapon)) {
        hybridCamera.setMode('tabletop');
      } else {
        hybridCamera.toggleMode();
      }
      return;
    }
    if (e.code === 'KeyV') {
      if (isTabletopForcedWeapon(engine.selectedWeapon)) {
        hybridCamera.setMode('tabletop');
      } else {
        hybridCamera.toggleFps();
      }
      return;
    }
    if (e.code === 'KeyH') {
      const active = engine.getActiveUnit();
      if (active) {
        hybridCamera.recenter(active.pos);
      }
      return;
    }

    // Human turn discrete commands
    if (!isHumanTurn()) {
      return;
    }

    if (e.code === 'Tab') {
      matchHud.toggleArsenalDrawer();
      return;
    }
    if (e.code === 'KeyX' && isHumanActing()) {
      if (engine.activeTool?.kind === 'jetpack') {
        engine.detachJetpack();
        if (heldKeys.has('Space')) {
          spaceReleaseSuppressed = true;
        }
      } else if (engine.activeTool?.kind === 'parachute') {
        engine.detachParachute();
        if (heldKeys.has('Space')) {
          spaceReleaseSuppressed = true;
        }
      }
      return;
    }
    if (e.code === 'KeyQ') {
      engine.cycleWeapon(-1);
      applyPostWeaponSelect();
      return;
    }
    if (e.code === 'KeyE') {
      engine.cycleWeapon(1);
      applyPostWeaponSelect();
      return;
    }
    if (e.code.startsWith('Digit')) {
      const num = Number(e.code.slice(5));
      if (num >= 1 && num <= QUICK_BAR_WEAPONS.length) {
        const weaponId = QUICK_BAR_WEAPONS[num - 1];
        engine.selectWeapon(weaponId);
        applyPostWeaponSelect();
      }
      return;
    }
    if (e.code === 'KeyF') {
      if (getPlacementMode() === 'girder') {
        bridgeShapeIdx = (bridgeShapeIdx + 1) % BRIDGE_SHAPE_ORDER.length;
      } else {
        engine.cycleFuse();
      }
      return;
    }
    if (e.code === 'KeyR') {
      const mode = getPlacementMode();
      if (mode === 'airstrike' || mode === 'napalm_strike') {
        airstrikeSweepYaw += AIRSTRIKE_ROTATE_STEP;
        return;
      }
      if (mode === 'girder') {
        bridgeYaw += AIRSTRIKE_ROTATE_STEP;
        return;
      }
    }
    if (e.code === 'Backspace') {
      engine.skipTurn();
      return;
    }
    if (e.code === 'KeyJ' && isHumanControlling() && !matchHud.isArsenalDrawerOpen()) {
      pendingJump = true;
    }
  });

  window.addEventListener('keyup', (e) => {
    const wasHeld = heldKeys.delete(e.code);
    if (e.code === 'KeyW') {
      wSprintActive = false;
    }
    if (e.code === 'Space') {
      spaceReleaseSuppressed = false;
    }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (wasHeld && !shiftDragged && isHumanControlling() && !matchHud.isArsenalDrawerOpen()) {
        pendingJump = true;
      }
      shiftDragged = false;
    }
  });

  window.addEventListener('blur', () => {
    if (editorSession) {
      commitActiveEditorStroke();
    }
    wSprintActive = false;
    if (engine?.isCharging) {
      engine.cancelCharge();
    }
    resetInputState();
    sound.updateChargeHum(false, 0);
  });

  // Build per-tick PlayerInput for a human-controlled turn
  const buildHumanTickInput = (activeEngine: MatchEngine): PlayerInput => {
    if (matchHud.isArsenalDrawerOpen()) {
      pendingJump = false;
      pendingAimDeltaYaw = 0;
      pendingAimDeltaPitch = 0;
      return IDLE_INPUT;
    }

    if (activeEngine.activeTool?.kind === 'critter_control') {
      const steerYawInput =
        (heldKeys.has('KeyA') || heldKeys.has('ArrowLeft') ? 1 : 0) -
        (heldKeys.has('KeyD') || heldKeys.has('ArrowRight') ? 1 : 0);
      const steerPitchInput =
        (heldKeys.has('KeyW') || heldKeys.has('ArrowUp') ? 1 : 0) -
        (heldKeys.has('KeyS') || heldKeys.has('ArrowDown') ? 1 : 0);
      const aimDeltaYaw = steerYawInput * HUSSAR_YAW_RATE * FIXED_DT + pendingAimDeltaYaw;
      const aimDeltaPitch = steerPitchInput * HUSSAR_PITCH_RATE * FIXED_DT + pendingAimDeltaPitch;
      pendingAimDeltaYaw = 0;
      pendingAimDeltaPitch = 0;
      pendingJump = false;
      const fireHeld = heldKeys.has('Space') && !spaceReleaseSuppressed;
      return { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw, aimDeltaPitch, fireHeld };
    }

    const active = activeEngine.getActiveUnit();
    const refYaw =
      (hybridCamera.mode === 'behind' || hybridCamera.mode === 'fps') && active
        ? active.aimYaw
        : hybridCamera.getCameraYaw();

    const forwardInput = (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0);
    const rightInput = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);

    // forward = (sin(yaw), 0, cos(yaw)), right = forward × up = (-cos(yaw), 0, sin(yaw))
    const sinY = Math.sin(refYaw);
    const cosY = Math.cos(refYaw);
    let moveX = sinY * forwardInput - cosY * rightInput;
    let moveZ = cosY * forwardInput + sinY * rightInput;
    const moveLen = Math.hypot(moveX, moveZ);
    if (moveLen > 1) {
      moveX /= moveLen;
      moveZ /= moveLen;
    }

    const keyYawDelta =
      ((heldKeys.has('ArrowLeft') ? 1 : 0) - (heldKeys.has('ArrowRight') ? 1 : 0)) *
      KEY_AIM_YAW_SPEED *
      FIXED_DT;
    const keyPitchDelta =
      ((heldKeys.has('ArrowUp') ? 1 : 0) - (heldKeys.has('ArrowDown') ? 1 : 0)) *
      KEY_AIM_PITCH_SPEED *
      FIXED_DT;

    const aimDeltaYaw = keyYawDelta + pendingAimDeltaYaw;
    const aimDeltaPitch = keyPitchDelta + pendingAimDeltaPitch;
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;

    const jump =
      pendingJump || (activeEngine.activeTool?.kind === 'jetpack' && heldKeys.has('KeyJ'));
    pendingJump = false;

    const fireHeld =
      heldKeys.has('Space') &&
      !spaceReleaseSuppressed &&
      activeEngine.phase === 'ACTING' &&
      activeEngine.selectedWeapon !== 'airstrike' &&
      activeEngine.selectedWeapon !== 'napalm_strike' &&
      activeEngine.selectedWeapon !== 'teleport' &&
      activeEngine.selectedWeapon !== 'girder';

    return {
      moveX,
      moveZ,
      jump,
      aimDeltaYaw,
      aimDeltaPitch,
      fireHeld,
    };
  };

  // Fixed-timestep simulation + render loop
  const frame = (now: number): void => {
    requestAnimationFrame(frame);

    const rawDt = Math.max(0, (now - lastFrameMs) / 1000);
    lastFrameMs = now;
    const frameDt = Math.min(rawDt, MAX_FRAME_DT);
    elapsedTime += frameDt;

    if (engine !== null) {
      const simRunning = !paused && !endOverlay.isOpen() && engine.phase !== 'MATCH_OVER';

      if (simRunning) {
        simAccumulator = Math.min(simAccumulator + frameDt, MAX_ACCUMULATOR);

        while (simAccumulator >= FIXED_DT) {
          simAccumulator -= FIXED_DT;

          const activeTeam = engine.teams[engine.activeTeamIndex];
          const isCpu = Boolean(activeTeam?.isCpu);

          if (isCpu && (engine.phase === 'ACTING' || engine.phase === 'RETREAT')) {
            const cmd = cpuPlanner.tick(engine);
            const nowThinking = cpuPlanner.isThinking();
            if (nowThinking && !wasCpuThinking && engine.activeUnitId && activeTeam) {
              const activeCpuUnit = engine.getActiveUnit();
              const viewer = engine.getViewerTeamIndex();
              if (activeCpuUnit && engine.fog.isUnitVisibleToTeam(viewer, activeCpuUnit)) {
                speechBubbles.push(engine.activeUnitId, '...', activeTeam.color);
              }
            }
            wasCpuThinking = nowThinking;

            if (cmd.triggerSkip) {
              engine.skipTurn();
            } else if (cmd.triggerAirstrike) {
              const fired =
                cmd.triggerAirstrike.weaponId === 'napalm_strike'
                  ? engine.fireNapalmStrike(
                      cmd.triggerAirstrike.target,
                      cmd.triggerAirstrike.sweepYaw,
                    )
                  : engine.fireAirstrike(
                      cmd.triggerAirstrike.target,
                      cmd.triggerAirstrike.sweepYaw,
                    );
              if (!fired) {
                engine.step(IDLE_INPUT, FIXED_DT);
              }
            } else {
              engine.step(cmd, FIXED_DT);
            }
          } else if (!isCpu && (engine.phase === 'ACTING' || engine.phase === 'RETREAT')) {
            wasCpuThinking = false;
            const humanInput = buildHumanTickInput(engine);
            engine.step(humanInput, FIXED_DT);
          } else {
            wasCpuThinking = false;
            pendingJump = false;
            pendingAimDeltaYaw = 0;
            pendingAimDeltaPitch = 0;
            engine.step(IDLE_INPUT, FIXED_DT);
          }

          processSimEvents(engine.drainEvents());

          if (engine.phase === 'MATCH_OVER') {
            break;
          }
        }
      }

      // Incremental dirty chunk meshing after explosions
      diorama.mesher.syncDirtyChunks(engine.grid);

      // Continuous charge hum audio
      const humActive =
        !paused && !endOverlay.isOpen() && engine.phase === 'ACTING' && engine.isCharging;
      sound.updateChargeHum(humActive, engine.chargeRatio);

      // Water level, Fog of War GPU texture & hybrid camera update
      diorama.setWaterLevel(engine.waterLevel);
      const viewerTeam = engine.getViewerTeamIndex();
      const fogGrid = viewerTeam !== null ? engine.fog.getGrid(viewerTeam) : null;
      if (viewerTeam !== lastViewerTeamIndex) {
        lastViewerTeamIndex = viewerTeam;
        diorama.fogTexture.setEnabled(viewerTeam !== null);
        diorama.fogTexture.resetImmediate(fogGrid);
      } else {
        diorama.fogTexture.setEnabled(viewerTeam !== null);
        diorama.fogTexture.update(fogGrid, frameDt);
      }

      const { activeUnitOpacity, hideActiveIndicators, fpsActive } = hybridCamera.update(
        diorama.camera,
        engine,
        engine.grid,
        frameDt,
      );

      // Strict Tabletop-only Roof-Cutaway (MUST be false in FPS, Behind-the-Ball, and Setup)
      const active = engine.getActiveUnit();
      const cutawayAllowed =
        hybridCamera.mode === 'tabletop' &&
        !fpsActive &&
        active !== null &&
        active.alive &&
        engine.fog.isUnitVisibleToTeam(viewerTeam, active) &&
        hasRoofOverhead(engine.grid, active.pos);
      diorama.fogTexture.setCutaway(cutawayAllowed, active?.pos);

      // Sync countryball meshes, nameplates, projectiles, mines, crates, aim arrow & VFX
      syncAllUnitVisuals(elapsedTime, activeUnitOpacity, hideActiveIndicators, viewerTeam);
      effects.syncEntities(engine, elapsedTime, fpsActive, viewerTeam);

      // Unified placement previews (Airstrike / Homing Beacon / Teleport Beam)
      const placementMode = getPlacementMode();
      if (placementMode === 'airstrike' || placementMode === 'napalm_strike') {
        placementHoverHit = lastPointerClient
          ? raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false)
          : null;
        effects.setAirstrikePreview(
          placementHoverHit !== null,
          placementHoverHit?.point ?? null,
          airstrikeSweepYaw,
          engine.grid,
          engine.waterLevel,
          placementMode === 'napalm_strike',
        );
      } else {
        effects.setAirstrikePreview(
          false,
          null,
          airstrikeSweepYaw,
          engine.grid,
          engine.waterLevel,
          false,
        );
      }

      if (placementMode === 'teleport') {
        placementHoverHit = lastPointerClient
          ? raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false)
          : null;
        if (placementHoverHit) {
          const check = engine.validateTeleportTarget(
            placementHoverHit.point,
            placementHoverHit.normal,
            viewerTeam,
          );
          const previewPos = check.valid
            ? {
                x: check.landingPos.x,
                y: check.landingPos.y - UNIT_COLLISION_RADIUS,
                z: check.landingPos.z,
              }
            : placementHoverHit.point;
          effects.setTeleportPreview(true, previewPos, check.valid);
        } else {
          effects.setTeleportPreview(false, null, false);
        }
      } else {
        effects.setTeleportPreview(false, null, false);
      }

      if (placementMode === 'girder') {
        placementHoverHit = lastPointerClient
          ? raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false)
          : null;
        if (placementHoverHit) {
          const check = validateBridgePlacement(
            placementHoverHit.point,
            bridgeYaw,
            getCurrentBridgeShape(),
            engine.grid,
            engine.waterLevel,
            engine.units,
            engine.fog,
            engine.getActiveUnit()?.teamIndex ?? null,
          );
          effects.setBridgePreview(true, check.voxels, check.valid);
        } else {
          effects.setBridgePreview(false, [], false);
        }
      } else {
        effects.setBridgePreview(false, [], false);
      }

      if (placementMode === null) {
        placementHoverHit = null;
      }

      let homingBeaconPos: Vec3 | null = null;
      if (
        isHumanActing() &&
        engine.activeTool === null &&
        (engine.selectedWeapon === 'homing' || engine.selectedWeapon === 'falcon') &&
        engine.homingTarget
      ) {
        homingBeaconPos = engine.homingTarget;
      } else if (engine.phase === 'RESOLVING') {
        const homingProj = engine.projectiles.find((p) => p.homingTarget);
        if (
          homingProj?.homingTarget &&
          (viewerTeam === null || engine.fog.isPointVisible(viewerTeam, homingProj.homingTarget))
        ) {
          homingBeaconPos = homingProj.homingTarget;
        }
        if (!homingBeaconPos) {
          const falconCritter = engine.activeCritters.find(
            (c) => c.kind === 'falcon' && c.targetPos,
          );
          if (
            falconCritter?.targetPos &&
            (viewerTeam === null ||
              falconCritter.ownerTeamIndex === viewerTeam ||
              engine.fog.isPointVisible(viewerTeam, falconCritter.targetPos))
          ) {
            homingBeaconPos = falconCritter.targetPos;
          }
        }
      }
      effects.setHomingBeacon(homingBeaconPos !== null, homingBeaconPos);

      effects.update(paused ? 0 : frameDt);

      // Live FPS Sniper target distance raycast (up to 105 voxels)
      let fpsTargetDistance: number | null = null;
      if (fpsActive && engine.selectedWeapon === 'sniper' && active && active.alive) {
        const eyeOrigin: Vec3 = {
          x: active.pos.x,
          y: active.pos.y + FPS_EYE_OFFSET_Y,
          z: active.pos.z,
        };
        const cosPitch = Math.cos(active.aimPitch);
        const aimDir: Vec3 = {
          x: Math.sin(active.aimYaw) * cosPitch,
          y: Math.sin(active.aimPitch),
          z: Math.cos(active.aimYaw) * cosPitch,
        };
        const voxelHit = raycastVoxels(engine.grid, eyeOrigin, aimDir, SNIPER_RANGE_MAX_DIST);
        const visibleUnits = engine.units.filter(
          (u) => u.alive && engine!.fog.isUnitVisibleToTeam(viewerTeam, u),
        );
        const maxUnitDist = voxelHit.hit ? voxelHit.distance : SNIPER_RANGE_MAX_DIST;
        const unitHit = raycastUnits(visibleUnits, eyeOrigin, aimDir, maxUnitDist, active.id);
        if (unitHit !== null) {
          fpsTargetDistance = unitHit.distance;
        } else if (voxelHit.hit) {
          fpsTargetDistance = voxelHit.distance;
        }
      }

      // HUD & screen-projected speech bubbles
      matchHud.update(
        engine,
        hybridCamera.mode,
        sound.isMuted(),
        fpsActive,
        fpsTargetDistance,
        getCurrentBridgeShape(),
      );
      const viewW = diorama.canvas.clientWidth || window.innerWidth || 1;
      const viewH = diorama.canvas.clientHeight || window.innerHeight || 1;
      const activeEngineRef = engine;
      speechBubbles.update(
        paused ? 0 : frameDt,
        activeEngineRef.units,
        diorama.camera,
        viewW,
        viewH,
        (u) => activeEngineRef.fog.isUnitVisibleToTeam(viewerTeam, u),
      );

      // Match over modal trigger
      if (engine.phase === 'MATCH_OVER' && !matchOverShown) {
        matchOverShown = true;
        sound.updateChargeHum(false, 0);
        endOverlay.showMatchOver(engine);
      }
    } else if (appMode === 'editor' && editorSession !== null) {
      const pointerLocked = isEditorPointerLocked();
      const fastFlyActive = editorFastFly || wSprintActive;

      if (editorCreativeFly) {
        // Minecraft Creative Fly movement: WASD relative to yaw, Space up, Shift down
        if (!isEditableElementFocused(null)) {
          const forwardInput = (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0);
          const rightInput = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);
          const verticalInput =
            (heldKeys.has('Space') ? 1 : 0) -
            (heldKeys.has('ShiftLeft') || heldKeys.has('ShiftRight') ? 1 : 0);
          if (forwardInput !== 0 || rightInput !== 0 || verticalInput !== 0) {
            hybridCamera.moveEditorFly(
              forwardInput,
              rightInput,
              verticalInput,
              fastFlyActive,
              frameDt,
            );
          }
        }

        hybridCamera.update(diorama.camera, null, editorSession.grid, frameDt);

        // Repeat held LMB / RMB while flying inside one stroke transaction
        if (pointerLocked && creativeHoldButton !== null) {
          creativeRepeatTimer -= frameDt;
          if (creativeRepeatTimer <= 0) {
            creativeRepeatTimer += CREATIVE_REPEAT_INTERVAL;
            executeCreativeAction(creativeHoldButton, false);
          }
        } else if (!pointerLocked && creativeHoldButton !== null) {
          commitActiveEditorStroke();
        }

        diorama.mesher.syncDirtyChunks(editorSession.grid);
        editorHoverHit = pointerLocked ? raycastEditorCenter() : null;
      } else {
        // Continuous WASD world pan & Q/E target elevation in Tabletop Orbit
        if (!isEditableElementFocused(null)) {
          const forwardInput = (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0);
          const rightInput = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);
          if (forwardInput !== 0 || rightInput !== 0) {
            const camYaw = hybridCamera.getCameraYaw();
            const sinY = Math.sin(camYaw);
            const cosY = Math.cos(camYaw);
            let dx = sinY * forwardInput - cosY * rightInput;
            let dz = cosY * forwardInput + sinY * rightInput;
            const len = Math.hypot(dx, dz);
            if (len > 1) {
              dx /= len;
              dz /= len;
            }
            const step = EDITOR_PAN_SPEED * frameDt;
            hybridCamera.panWorld(dx * step, dz * step);
          }

          const elevInput = (heldKeys.has('KeyE') ? 1 : 0) - (heldKeys.has('KeyQ') ? 1 : 0);
          if (elevInput !== 0) {
            hybridCamera.adjustTargetY(elevInput * EDITOR_ELEV_SPEED * frameDt);
          }
        }

        diorama.mesher.syncDirtyChunks(editorSession.grid);
        hybridCamera.update(diorama.camera, null, editorSession.grid, frameDt);

        if (lastPointerClient && (pointerOverCanvas || editorSculpting)) {
          editorHoverHit = raycastEditorCursor(lastPointerClient.x, lastPointerClient.y);
        } else if (!editorSculpting) {
          editorHoverHit = null;
        }
      }

      diorama.fogTexture.setCutaway(
        editorXrayEnabled && editorHoverHit !== null,
        editorHoverHit?.point,
      );

      const useBlockCursor =
        editorSession.radius <= 0 &&
        (editorSession.tool === 'add' || editorSession.tool === 'carve');
      if (useBlockCursor) {
        const { breakVoxel, placeVoxel } = computeBlockTargets(
          editorHoverHit,
          editorSession.grid,
          editorSession.waterLevel,
        );
        editorRenderer.updateBlockCursor(
          breakVoxel !== null || placeVoxel !== null,
          breakVoxel,
          placeVoxel,
          editorSession.material,
        );
      } else {
        const brushPos = editorHoverHit
          ? computeEditorBrushCenter(editorSession, editorHoverHit)
          : null;
        const tunnelDir =
          editorSession.tool === 'tunnel' && editorHoverHit
            ? computeEditorTunnelDir(editorSession, editorHoverHit.normal)
            : null;
        editorRenderer.updateBrushCursor(
          brushPos !== null,
          brushPos,
          editorSession.shape,
          Math.max(1, editorSession.radius),
          editorSession.tool,
          editorSession.material,
          tunnelDir,
        );
      }

      const hoveredPin =
        editorHoverHit !== null
          ? editorSession.findNearestSpawn(editorHoverHit.point, SPAWN_HOVER_RADIUS)
          : null;
      const sessionRef = editorSession;
      editorRenderer.syncSpawnPins(
        sessionRef.spawns,
        (pin) => sessionRef.validateSpawnPin(pin),
        hoveredPin?.id ?? null,
        elapsedTime,
      );

      editorOverlay.sync(
        sessionRef,
        editorXrayEnabled,
        editorHoverHit?.point ?? null,
        editorCreativeFly,
        pointerLocked,
        fastFlyActive,
      );
    } else {
      // Live 3D Setup Preview turntable
      diorama.fogTexture.setCutaway(false);
      hybridCamera.update(diorama.camera, null, previewGrid, frameDt);
    }

    diorama.update(elapsedTime, frameDt);
    diorama.render();
  };

  requestAnimationFrame(frame);
}

bootstrap();
