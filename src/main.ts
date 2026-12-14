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
  INITIAL_WATER_LEVEL,
  UNIT_COLLISION_RADIUS,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type Vec3,
} from './sim/game/Types';
import { WEAPON_ORDER } from './sim/game/Weapons';
import { raycastVoxels } from './sim/physics/VoxelRaycast';
import { generateIsland } from './sim/voxel/IslandGenerator';
import { VoxelGrid } from './sim/voxel/VoxelGrid';
import { EndOverlay } from './ui/EndOverlay';
import { MatchHud } from './ui/MatchHud';
import { SetupOverlay, type PreviewParams } from './ui/SetupOverlay';
import { SpeechBubbles } from './ui/SpeechBubbles';

const MAX_FRAME_DT = 0.1;
const MAX_ACCUMULATOR = FIXED_DT * 6;
const AIRSTRIKE_CLICK_DRAG_PX = 6;
const AIRSTRIKE_RAY_MAX_DIST = 300;
const AIRSTRIKE_ROTATE_STEP = Math.PI / 6;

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
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Backspace',
]);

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
  let airstrikeHoverTarget: Vec3 | null = null;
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

  const isAirstrikePlacementActive = (): boolean => {
    return isHumanActing() && engine !== null && engine.selectedWeapon === 'airstrike';
  };

  const resetInputState = (): void => {
    heldKeys.clear();
    pendingJump = false;
    shiftDragged = false;
    spaceReleaseSuppressed = false;
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;
    airstrikeHoverTarget = null;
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

  const buildPreviewIsland = (params: PreviewParams): void => {
    previewParams = { ...params };
    previewGrid = new VoxelGrid();
    diorama.mesher.setBiome(params.biome);
    generateIsland(previewGrid, params);
    diorama.mesher.syncDirtyChunks(previewGrid);
    diorama.setWaterLevel(INITIAL_WATER_LEVEL, true);
    diorama.fogTexture.setEnabled(false);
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

  const raycastAirstrikeTarget = (clientX: number, clientY: number): Vec3 | null => {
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
    const hit = raycastVoxels(engine.grid, origin, dir, AIRSTRIKE_RAY_MAX_DIST);
    return hit.hit ? hit.point : null;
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
        return engine.fog.isPointVisible(viewerTeam, ev.pos);
      case 'SHOTGUN_TRACE':
        return (
          engine.fog.isPointVisible(viewerTeam, ev.from) ||
          engine.fog.isPointVisible(viewerTeam, ev.to)
        );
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
        airstrikeHoverTarget = null;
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

    // Zero-stutter handoff: reuse live Setup preview grid when seed/preset/biome match
    const canReusePreview =
      !previewGridDirty &&
      previewParams.seed === safeConfig.seed &&
      previewParams.preset === safeConfig.preset &&
      previewParams.biome === safeConfig.biome;

    let matchGrid: VoxelGrid;
    if (canReusePreview) {
      matchGrid = previewGrid;
      previewGridDirty = true;
    } else {
      matchGrid = new VoxelGrid();
      diorama.mesher.setBiome(safeConfig.biome);
      generateIsland(matchGrid, safeConfig);
      diorama.mesher.syncDirtyChunks(matchGrid);
      previewGrid = matchGrid;
      previewParams = {
        seed: safeConfig.seed,
        preset: safeConfig.preset,
        biome: safeConfig.biome,
      };
      previewGridDirty = true;
    }

    engine = new MatchEngine(safeConfig, matchGrid);
    cpuPlanner = new CpuPlanner();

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
      if (engine.selectedWeapon === 'airstrike') {
        hybridCamera.setMode('tabletop');
        if (lastPointerClient) {
          airstrikeHoverTarget = raycastAirstrikeTarget(lastPointerClient.x, lastPointerClient.y);
        }
      }
    },
    onToggleCamera: () => {
      sound.unlock();
      if (!engine || paused || endOverlay.isOpen()) return;
      hybridCamera.toggleMode();
      if (hybridCamera.mode === 'fps' && engine.selectedWeapon === 'airstrike') {
        hybridCamera.setMode('tabletop');
      }
    },
    onToggleFps: () => {
      sound.unlock();
      if (!engine || paused || endOverlay.isOpen()) return;
      if (engine.selectedWeapon === 'airstrike') {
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

    if (isAirstrikePlacementActive()) {
      airstrikeHoverTarget = raycastAirstrikeTarget(e.clientX, e.clientY);
    }
  });

  window.addEventListener('pointermove', (e) => {
    lastPointerClient = { x: e.clientX, y: e.clientY };
    if (!engine || paused || endOverlay.isOpen()) return;

    if (isAirstrikePlacementActive()) {
      airstrikeHoverTarget = raycastAirstrikeTarget(e.clientX, e.clientY);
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
      if (!isAirstrikePlacementActive()) {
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
      dragState.totalDist <= AIRSTRIKE_CLICK_DRAG_PX;

    dragState.active = false;
    dragState.pointerId = -1;
    dragState.button = -1;

    if (wasShortLeftClick && isAirstrikePlacementActive() && engine) {
      const hitPoint = raycastAirstrikeTarget(e.clientX, e.clientY) ?? airstrikeHoverTarget;
      if (hitPoint) {
        const fired = engine.fireAirstrike(hitPoint, airstrikeSweepYaw);
        if (fired) {
          airstrikeHoverTarget = null;
          effects.setAirstrikePreview(
            false,
            null,
            airstrikeSweepYaw,
            engine.grid,
            engine.waterLevel,
          );
          processSimEvents(engine.drainEvents());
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

    // Handle Escape: cancel active charge first, otherwise toggle pause menu
    if (e.code === 'Escape' && !e.repeat) {
      if (engine.isCharging) {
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
      if (hybridCamera.mode === 'fps' && engine.selectedWeapon === 'airstrike') {
        hybridCamera.setMode('tabletop');
      }
      return;
    }
    if (e.code === 'KeyV') {
      if (engine.selectedWeapon === 'airstrike') {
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

    if (e.code === 'KeyQ') {
      engine.cycleWeapon(-1);
      if (engine.selectedWeapon === 'airstrike') {
        hybridCamera.setMode('tabletop');
      }
      return;
    }
    if (e.code === 'KeyE') {
      engine.cycleWeapon(1);
      if (engine.selectedWeapon === 'airstrike') {
        hybridCamera.setMode('tabletop');
      }
      return;
    }
    if (e.code.startsWith('Digit')) {
      const num = Number(e.code.slice(5));
      if (num >= 1 && num <= WEAPON_ORDER.length) {
        const weaponId = WEAPON_ORDER[num - 1];
        engine.selectWeapon(weaponId);
        if (engine.selectedWeapon === 'airstrike') {
          hybridCamera.setMode('tabletop');
          if (lastPointerClient) {
            airstrikeHoverTarget = raycastAirstrikeTarget(lastPointerClient.x, lastPointerClient.y);
          }
        }
      }
      return;
    }
    if (e.code === 'KeyF') {
      engine.cycleFuse();
      return;
    }
    if (e.code === 'KeyR' && isAirstrikePlacementActive()) {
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

    const jump = pendingJump;
    pendingJump = false;

    const fireHeld =
      heldKeys.has('Space') &&
      !spaceReleaseSuppressed &&
      activeEngine.phase === 'ACTING' &&
      activeEngine.selectedWeapon !== 'airstrike';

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

      // Sync countryball meshes, nameplates, projectiles, mines, crates, aim arrow & VFX
      syncAllUnitVisuals(elapsedTime, activeUnitOpacity, hideActiveIndicators, viewerTeam);
      effects.syncEntities(engine, elapsedTime, fpsActive, viewerTeam);

      if (isAirstrikePlacementActive()) {
        airstrikeHoverTarget = lastPointerClient
          ? raycastAirstrikeTarget(lastPointerClient.x, lastPointerClient.y)
          : null;
        effects.setAirstrikePreview(
          airstrikeHoverTarget !== null,
          airstrikeHoverTarget,
          airstrikeSweepYaw,
          engine.grid,
          engine.waterLevel,
        );
      } else {
        airstrikeHoverTarget = null;
        effects.setAirstrikePreview(
          false,
          null,
          airstrikeSweepYaw,
          engine.grid,
          engine.waterLevel,
        );
      }

      effects.update(paused ? 0 : frameDt);

      // HUD & screen-projected speech bubbles
      matchHud.update(engine, hybridCamera.mode, sound.isMuted(), fpsActive);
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
      hybridCamera.update(diorama.camera, null, previewGrid, frameDt);
    }

    diorama.update(elapsedTime, frameDt);
    diorama.render();
  };

  requestAnimationFrame(frame);
}

bootstrap();
