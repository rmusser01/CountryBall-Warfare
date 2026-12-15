import './style.css';
import * as THREE from 'three';
import { SoundEngine } from './audio/SoundEngine';
import { CountryballMesh } from './render/CountryballMesh';
import { DioramaScene } from './render/DioramaScene';
import { EffectsRenderer } from './render/EffectsRenderer';
import { HybridCamera } from './render/HybridCamera';
import { NameplateSprite } from './render/NameplateSprite';
import { CpuPlanner } from './sim/ai/CpuPlanner';
import { MatchEngine } from './sim/game/MatchEngine';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  getMapSizePreset,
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
import { EndOverlay } from './ui/EndOverlay';
import { MatchHud } from './ui/MatchHud';
import { SetupOverlay, type PreviewParams } from './ui/SetupOverlay';
import { SpeechBubbles } from './ui/SpeechBubbles';

const MAX_FRAME_DT = 0.1;
const MAX_ACCUMULATOR = FIXED_DT * 6;
const PLACEMENT_CLICK_DRAG_PX = 6;
const PLACEMENT_RAY_MAX_DIST = 420;
const AIRSTRIKE_ROTATE_STEP = Math.PI / 6;
const SNIPER_RANGE_MAX_DIST = 105;
const FPS_EYE_OFFSET_Y = 0.35;

const KEY_AIM_YAW_SPEED = 1.65;
const KEY_AIM_PITCH_SPEED = 1.25;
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

type PlacementMode = 'airstrike' | 'homing' | 'teleport' | null;

interface PlacementRayHit {
  point: Vec3;
  normal: Vec3;
}

function isTabletopForcedWeapon(weaponId: WeaponId): boolean {
  return weaponId === 'airstrike' || weaponId === 'teleport';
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

  // Core rendering, camera, audio, and UI subsystems
  const diorama = new DioramaScene(appRoot);
  const effects = new EffectsRenderer();
  diorama.scene.add(effects.group);

  const unitGroup = new THREE.Group();
  unitGroup.name = 'units-root';
  diorama.scene.add(unitGroup);

  const hybridCamera = new HybridCamera();
  const sound = new SoundEngine();
  const speechBubbles = new SpeechBubbles(appRoot);

  // World & match state
  let previewGrid = new VoxelGrid();
  let previewParams: PreviewParams = {
    seed: 'clay-1914',
    preset: 'archipelago',
    biome: 'temperate',
    mapSize: 'medium',
  };
  let previewGridDirty = false;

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
    if (engine.selectedWeapon === 'homing') return 'homing';
    if (engine.selectedWeapon === 'teleport') return 'teleport';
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

  const ensureBoardSize = (mapSize?: MapSizeId) => {
    const preset = getMapSizePreset(mapSize);
    const cur = diorama.getBoardSize();
    if (cur.sizeX !== preset.sizeX || cur.sizeY !== preset.sizeY || cur.sizeZ !== preset.sizeZ) {
      diorama.resizeBoard(preset.sizeX, preset.sizeY, preset.sizeZ);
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

  const syncAllUnitVisuals = (
    time: number,
    activeUnitOpacity: number,
    hideActiveIndicators = false,
    viewerTeam: number | null = null,
  ): void => {
    if (!engine) return;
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
      visual.mesh.sync(unit, isActive, time, opacity, isActive && hideActiveIndicators);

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
        return engine.fog.isPointVisible(viewerTeam, ev.pos);
      case 'SHOTGUN_TRACE':
      case 'SNIPER_TRACE':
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
      case 'TOOL_TICK': {
        const u = engine.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return engine.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'BAT_SWING':
        return engine.fog.isPointVisible(viewerTeam, ev.pos);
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
    sound.handleEvents(events);

    for (const ev of events) {
      if (ev.type === 'TURN_STARTED') {
        wasCpuThinking = false;
        placementHoverHit = null;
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
    endOverlay.showPause(sound.getVolume(), sound.isMuted());
  };

  const resumeMatch = (): void => {
    if (!engine) return;
    paused = false;
    simAccumulator = 0;
    endOverlay.hide();
  };

  const startMatch = (config: MatchConfig): void => {
    sound.unlock();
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
    simAccumulator = 0;

    // Zero-stutter handoff: reuse live Setup preview grid when seed/preset/biome/mapSize match
    const preset = ensureBoardSize(safeConfig.mapSize);
    const canReusePreview =
      !previewGridDirty &&
      previewParams.seed === safeConfig.seed &&
      previewParams.preset === safeConfig.preset &&
      previewParams.biome === safeConfig.biome &&
      previewParams.mapSize === preset.id;

    let matchGrid: VoxelGrid;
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
    matchHud.update(engine, hybridCamera.mode, sound.isMuted(), false);
  };

  const restartSameSeed = (): void => {
    if (!lastMatchConfig) return;
    // Mark preview dirty so a clean un-cratered island is regenerated for the same seed
    previewGridDirty = true;
    startMatch(cloneMatchConfig(lastMatchConfig));
  };

  const startNewRandomIsland = (): void => {
    if (!lastMatchConfig) return;
    const nextConfig = cloneMatchConfig(lastMatchConfig);
    nextConfig.seed = generateRandomSeed();
    previewGridDirty = true;
    startMatch(nextConfig);
  };

  const returnToSetup = (): void => {
    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    speechBubbles.clear();
    endOverlay.hide();
    matchHud.hide();
    resetInputState();

    engine = null;
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;

    // Always regenerate a clean preview island matching SetupOverlay params
    buildPreviewIsland(setupOverlay.getPreviewParams());
    hybridCamera.setSetupPreview(true);
    setupOverlay.show();
  };

  // UI Overlays
  const setupOverlay = new SetupOverlay(appRoot, {
    onPreviewChange: (params) => {
      if (engine !== null) return;
      buildPreviewIsland(params);
    },
    onStartMatch: (config) => {
      startMatch(config);
    },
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
      hybridCamera.toggleMode();
      if (hybridCamera.mode === 'fps' && isTabletopForcedWeapon(engine.selectedWeapon)) {
        hybridCamera.setMode('tabletop');
      }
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
  });

  const endOverlay = new EndOverlay(appRoot, {
    onResume: () => resumeMatch(),
    onRestartSameSeed: () => restartSameSeed(),
    onNewIsland: () => startNewRandomIsland(),
    onBackToSetup: () => returnToSetup(),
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
  buildPreviewIsland(setupOverlay.getPreviewParams());
  hybridCamera.setSetupPreview(true);
  setupOverlay.show();

  // Input listeners (NO Pointer Lock anywhere)
  diorama.canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  diorama.canvas.addEventListener('pointerdown', (e) => {
    sound.unlock();
    lastPointerClient = { x: e.clientX, y: e.clientY };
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
        (placementMode !== 'airstrike' && dragState.totalDist > PLACEMENT_CLICK_DRAG_PX)
      ) {
        hybridCamera.orbit(dx, dy);
      }
    }
  });

  window.addEventListener('pointerup', (e) => {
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
        if (placementMode === 'airstrike') {
          const fired = engine.fireAirstrike(hit.point, airstrikeSweepYaw);
          if (fired) {
            placementHoverHit = null;
            effects.setAirstrikePreview(
              false,
              null,
              airstrikeSweepYaw,
              engine.grid,
              engine.waterLevel,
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
        }
      }
    }
  });

  window.addEventListener('pointercancel', () => {
    dragState.active = false;
    dragState.pointerId = -1;
    dragState.button = -1;
  });

  diorama.canvas.addEventListener(
    'wheel',
    (e) => {
      if (!engine || paused || endOverlay.isOpen()) return;
      e.preventDefault();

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
      if (e.code === 'Escape' && !e.repeat && engine && endOverlay.isPauseOpen()) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        resumeMatch();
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
      hybridCamera.toggleMode();
      if (hybridCamera.mode === 'fps' && isTabletopForcedWeapon(engine.selectedWeapon)) {
        hybridCamera.setMode('tabletop');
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
      engine.cycleFuse();
      return;
    }
    if (e.code === 'KeyR' && getPlacementMode() === 'airstrike') {
      airstrikeSweepYaw += AIRSTRIKE_ROTATE_STEP;
      return;
    }
    if (e.code === 'Backspace') {
      engine.skipTurn();
      return;
    }
    if (e.code === 'KeyJ' && isHumanControlling()) {
      pendingJump = true;
    }
  });

  window.addEventListener('keyup', (e) => {
    const wasHeld = heldKeys.delete(e.code);
    if (e.code === 'Space') {
      spaceReleaseSuppressed = false;
    }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (wasHeld && !shiftDragged && isHumanControlling()) {
        pendingJump = true;
      }
      shiftDragged = false;
    }
  });

  window.addEventListener('blur', () => {
    if (engine?.isCharging) {
      engine.cancelCharge();
    }
    resetInputState();
    sound.updateChargeHum(false, 0);
  });

  // Build per-tick PlayerInput for a human-controlled turn
  const buildHumanTickInput = (activeEngine: MatchEngine): PlayerInput => {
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
      activeEngine.selectedWeapon !== 'teleport';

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
              const fired = engine.fireAirstrike(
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
      if (placementMode === 'airstrike') {
        placementHoverHit = lastPointerClient
          ? raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false)
          : null;
        effects.setAirstrikePreview(
          placementHoverHit !== null,
          placementHoverHit?.point ?? null,
          airstrikeSweepYaw,
          engine.grid,
          engine.waterLevel,
        );
      } else {
        effects.setAirstrikePreview(
          false,
          null,
          airstrikeSweepYaw,
          engine.grid,
          engine.waterLevel,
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

      if (placementMode === null) {
        placementHoverHit = null;
      }

      let homingBeaconPos: Vec3 | null = null;
      if (isHumanActing() && engine.selectedWeapon === 'homing' && engine.homingTarget) {
        homingBeaconPos = engine.homingTarget;
      } else if (engine.phase === 'RESOLVING') {
        const homingProj = engine.projectiles.find((p) => p.homingTarget);
        if (
          homingProj?.homingTarget &&
          (viewerTeam === null || engine.fog.isPointVisible(viewerTeam, homingProj.homingTarget))
        ) {
          homingBeaconPos = homingProj.homingTarget;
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
      matchHud.update(engine, hybridCamera.mode, sound.isMuted(), fpsActive, fpsTargetDistance);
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
